if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';

// Intercept every S3 call. No real bucket or external network is used by this test.
const objects = new Map();
S3Client.prototype.send = async function(command) {
  const input = command.input;
  if (command instanceof PutObjectCommand) {
    if (objects.has(input.Key)) throw Object.assign(new Error('exists'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
    objects.set(input.Key, { ContentLength: input.Body.length, ContentType: input.ContentType, Metadata: input.Metadata });
    return {};
  }
  if (command instanceof HeadObjectCommand) {
    const result = objects.get(input.Key); if (!result) throw new Error('Missing test object'); return result;
  }
  throw new Error('Unexpected S3 operation in test');
};
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `process_hub_installation_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_installation_test';
process.env.JWT_SECRET = 'local-installation-test-secret-at-least-32-characters';
process.env.PROCESS_S3_BUCKET = 'fake-test-bucket';
process.env.CUSTOMER_DOCUMENT_S3_BUCKET = 'fake-customer-bucket';
process.env.AWS_REGION = 'us-east-1';
process.env.AWS_ACCESS_KEY_ID = 'local-test-key'; process.env.AWS_SECRET_ACCESS_KEY = 'local-test-secret';
process.env.LOG_LEVEL = 'silent';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { CustomerDocumentModel } = await import('../dist/models/customer-document.model.js');
const { CustomerModel } = await import('../dist/models/customer.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase();
let server;
try {
  const passwordHash = await bcrypt.hash('password-test-123', 4);
  const users = {};
  for (const role of ['MD', 'OH', 'OE', 'VDR', 'DISCOM', 'AH', 'AE', 'PC']) users[role] = await ProcessUserModel.create({ name: role, email: `${role.toLowerCase()}@example.test`, role, passwordHash });
  await ProcessUserModel.create({ name: 'Other AE', email: 'other-ae@example.test', role: 'AE', passwordHash });
  await ProcessUserModel.create({ name: 'Other OE', email: 'other@example.test', role: 'OE', passwordHash });
  const customer = new Types.ObjectId();
  await CustomerModel.create({ _id: customer, state: 'Chhattisgarh' });
  const item = await ProcessCaseModel.create({ customer, status: 'MATERIAL_DISPATCHED', assignedAE: users.AE._id, assignedVendor: users.VDR._id, documents: [
    { documentType: 'AADHAAR_FRONT', source: 'LINK', url: 'https://drive.google.com/file/d/test-document/view', fileName: 'Aadhaar', updatedBy: users.MD._id },
    { documentType: 'PAN', source: 'S3', key: 'test/pan.pdf', fileName: 'PAN', mimeType: 'application/pdf', updatedBy: users.MD._id }
  ] });
  await CustomerDocumentModel.create({ customer, documentType: 'PHOTO', fileName: 'Photo', s3Key: 'test/photo.pdf' });
  const unrelatedDocument = await CustomerDocumentModel.create({ customer: new Types.ObjectId(), documentType: 'PHOTO', s3Key: 'test/other.pdf' });
  server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, token, body, method = body ? 'POST' : 'GET', contentType = 'application/json') {
    const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': contentType } : {}) }, ...(body ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {}) });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }
  async function login(email) { const r = await request('/api/auth/login', null, { email, password: 'password-test-123' }); assert.equal(r.status, 200); return r.data.token; }
  const md = await login('md@example.test'), oh = await login('oh@example.test'), oe = await login('oe@example.test'), other = await login('other@example.test'), vendor = await login('vdr@example.test'), discom = await login('discom@example.test'), ah = await login('ah@example.test'), ae = await login('ae@example.test'), otherAE = await login('other-ae@example.test'), pc = await login('pc@example.test');
  const root = `/api/cases/${item.id}`;
  assert.equal((await request(`${root}/transition`, oh, { status: 'INSTALLATION_IN_PROCESS' })).status, 400);
  assert.equal((await request(`${root}/assign`, oh, { role: 'OE', userId: users.OE.id })).status, 200);
  assert.equal((await request(root, other)).status, 404);
  assert.equal((await request(`${root}/transition`, oe, { status: 'INSTALLATION_HOLD' })).status, 400);
  assert.ok((await request(`${root}/available-actions`,oh)).data.availableTransitions.includes('INSTALLATION_HOLD'));
  assert.equal((await request(`${root}/transition`, oh, { status: 'INSTALLATION_HOLD', remark: 'Waiting for site access' })).status, 200);
  assert.equal((await request(`${root}/assign`, oh, { role: 'OE', userId: users.OE.id })).status, 200);
  assert.equal((await request(`${root}/transition`, oe, { status: 'INSTALLATION_IN_PROCESS' })).status, 200);
  const invalid = await request(`${root}/uploads`, oh, { kind: 'INSTALLATION_PHOTO', contentType: 'image/png', category: 'PANELS' });
  assert.equal(invalid.status, 200);
  assert.equal((await request(`${root}/uploads/${invalid.data.uploadId}/content`, oh, Buffer.from('not an image'), 'PUT', 'image/png')).status, 400);
  assert.equal(objects.size, 0);
  const keys = [];
  for (let i = 0; i < 20; i++) {
    const created = await request(`${root}/uploads`, oh, { kind: 'INSTALLATION_PHOTO', contentType: 'image/png', category: 'PANELS' });
    assert.equal(created.status, 200);
    const data = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,i]);
    const path = `${root}/uploads/${created.data.uploadId}/content`;
    assert.equal((await request(path, oh, data, 'PUT', 'image/png')).status, 204);
    if (i === 0) {
      assert.equal((await request(path, oh, data, 'PUT', 'image/png')).status, 204);
      assert.equal((await request(path, oh, Buffer.from([137,80,78,71,13,10,26,10,1,1,1,1]), 'PUT', 'image/png')).status, 409);
    }
    keys.push(created.data.key);
  }
  const pending = await request(`${root}/uploads/pending`, oh);
  assert.equal(pending.status, 200); assert.equal(pending.data.length, 20);
  assert.equal((await request(`${root}/uploads/pending`, other)).status, 404);
  assert.equal((await request(`${root}/transition`, oh, { status: 'INSTALLATION_DONE', attachmentKeys: keys.slice(0, 19) })).status, 400);
  assert.equal((await request('/api/settings/min_installation_photos', oh, {values:['1']}, 'PUT')).status,403);
  for (const value of ['0','101','1.5']) assert.equal((await request('/api/settings/min_installation_photos', md, {values:[value]}, 'PUT')).status,400);
  assert.equal((await request('/api/settings/min_installation_photos', md, {values:['1']}, 'PUT')).status,200);
  const done = await request(`${root}/transition`, oh, { status: 'INSTALLATION_DONE', attachmentKeys: keys.slice(0,1) });
  assert.equal(done.status, 200); assert.equal(done.data.attachments.length, 1);
  assert.equal(done.data.attachments[0].category, 'PANELS');assert.equal(done.data.attachments[0].scanStatus, 'NOT_SCANNED');
  const photoId=done.data.attachments[0]._id;const ohCase=await request(root,oh);assert.equal(ohCase.status,200);assert.ok(ohCase.data.attachments.some(photo=>photo._id===photoId&&photo.kind==='INSTALLATION_PHOTO'));
  const photo=await request(`${root}/attachments/${photoId}`,oh);assert.equal(photo.status,200);assert.match(photo.data.url,/^https:\/\//);
  assert.equal((await request(`${root}/attachments/${photoId}`,other)).status,404);
  const alerts = await request('/api/notifications', vendor);
  assert.ok(alerts.data.items.some(notification => notification.caseId === item.id && notification.message.includes('installation done')));
  assert.equal((await request(root, discom)).status, 200);
  assert.equal((await request(`${root}/documents`, discom)).status, 200);
  assert.equal((await request(`${root}/transition`, vendor, { status: 'DCR_DONE' })).status, 400);
  assert.equal((await request(`${root}/uploads`, oh, { kind: 'DCR_CERTIFICATE', contentType: 'application/pdf' })).status, 403);
  const certificate = await request(`${root}/uploads`, vendor, { kind: 'DCR_CERTIFICATE', contentType: 'application/pdf' });
  assert.equal(certificate.status, 200);
  assert.equal((await request(`${root}/uploads/${certificate.data.uploadId}/content`, vendor, Buffer.from('not a certificate'), 'PUT', 'application/pdf')).status, 400);
  assert.equal((await request(`${root}/uploads/${certificate.data.uploadId}/content`, vendor, Buffer.from('%PDF-test-certificate'), 'PUT', 'application/pdf')).status, 204);
  assert.equal((await request(`${root}/transition`, vendor, { status: 'DCR_DONE', attachmentKeys: [certificate.data.key], stageDetails: { inspectionReference: 'unexpected' } })).status, 400);
  assert.equal((await request(`${root}/transition`, vendor, { status: 'DCR_DONE', attachmentKeys: [certificate.data.key] })).status,400);
  assert.equal((await request(`${root}/uploads`, oh, { kind: 'VENDOR_INVOICE', contentType: 'application/pdf' })).status,403);
  const invoice=await request(`${root}/uploads`,vendor,{kind:'VENDOR_INVOICE',contentType:'application/pdf'});assert.equal(invoice.status,200);
  assert.equal((await request(`${root}/uploads/${invoice.data.uploadId}/content`,vendor,Buffer.from('not a pdf'),'PUT','application/pdf')).status,400);
  assert.equal((await request(`${root}/uploads/${invoice.data.uploadId}/content`,vendor,Buffer.from('%PDF-test-invoice'),'PUT','application/pdf')).status,204);
  assert.equal((await request(`${root}/uploads`,oh,{kind:'METER_PAYMENT_RECEIPT',contentType:'application/pdf'})).status,403);
  const receipt=await request(`${root}/uploads`,vendor,{kind:'METER_PAYMENT_RECEIPT',contentType:'application/pdf'});assert.equal(receipt.status,200);
  assert.equal((await request(`${root}/uploads/${receipt.data.uploadId}/content`,vendor,Buffer.from('not a pdf'),'PUT','application/pdf')).status,400);
  assert.equal((await request(`${root}/uploads/${receipt.data.uploadId}/content`,vendor,Buffer.from('%PDF-test-receipt'),'PUT','application/pdf')).status,204);
  const dcrPending=await request(`${root}/uploads/pending`,vendor);assert.ok(dcrPending.data.some(x=>x.kind==='DCR_CERTIFICATE'));assert.ok(dcrPending.data.some(x=>x.kind==='VENDOR_INVOICE'));assert.ok(dcrPending.data.some(x=>x.kind==='METER_PAYMENT_RECEIPT'));
  assert.equal((await request(`${root}/transition`,vendor,{status:'DCR_DONE',attachmentKeys:[invoice.data.key]})).status,400);
  const dcr = await request(`${root}/transition`, vendor, { status: 'DCR_DONE', attachmentKeys: [certificate.data.key,invoice.data.key,receipt.data.key], stageDetails: { dcrCertificateNumber: 'DCR-123', dcrCertificateDate: '2026-12-01' } });
  assert.equal(dcr.status, 200); assert.equal(dcr.data.metering.dcrCertificateNumber, 'DCR-123');assert.ok(dcr.data.attachments.some(x=>x.kind==='DCR_CERTIFICATE'));assert.ok(dcr.data.attachments.some(x=>x.kind==='VENDOR_INVOICE'));assert.ok(dcr.data.attachments.some(x=>x.kind==='METER_PAYMENT_RECEIPT'));
  assert.equal(dcr.data.attachments[0].key, undefined);
  assert.ok((await request('/api/notifications', pc)).data.items.some(notification => notification.caseId === item.id && notification.message.includes('create the Chhattisgarh PPA')));
  assert.ok((await request('/api/notifications', pc)).data.items.some(notification => notification.caseId === item.id && notification.message.includes('create the CSPDCL application')));
  assert.equal((await request(root, discom)).status, 200);
  const documents = await request(`${root}/documents`, discom);
  assert.equal(documents.status, 200);
  assert.deepEqual(new Set(documents.data.map(document => document.documentType)), new Set(['AADHAAR_FRONT', 'PAN', 'PHOTO']));
  for (const document of documents.data) {
    const opened = await request(`${root}/documents/${document._id}`, discom);
    assert.equal(opened.status, 200); assert.match(opened.data.url, /^https:\/\//);
  }
  assert.equal((await request(`${root}/documents/${unrelatedDocument.id}`, discom)).status, 404);
  assert.equal((await request(`${root}/documents/PAN/link`, discom, { url: 'https://drive.google.com/file/d/test/view' }, 'PUT')).status, 403);
  assert.equal((await request(`${root}/documents`, vendor)).status, 403);

  assert.equal((await request(`${root}/transition`, discom, { status: 'NET_METERING_DONE' })).status, 400);
  assert.equal((await request(`${root}/transition`, discom, { status: 'NET_METERING_IN_PROCESS', stageDetails: { netMeteringReference: 'NM-45' } })).status, 200);
  assert.equal((await request(`${root}/transition`, discom, { status: 'NET_METERING_DONE', stageDetails: { netMeterSerialNumber: 'NMETER-1' } })).status, 200);
  assert.equal((await request(`${root}/transition`, discom, { status: 'GENERATION_METER_SENT_TO_OH' })).status, 200);
  assert.equal((await request(`${root}/transition`, discom, { status: 'GENERATION_METER_INSTALLED' })).status, 400);
  assert.equal((await request(`${root}/transition`, oh, { status: 'GENERATION_METER_INSTALLED', stageDetails: { generationMeterSerialNumber: 'GM-1' } })).status, 200);
  assert.equal((await request(`${root}/transition`, discom, { status: 'INSPECTION_DONE', stageDetails: { inspectionDate: '2026-02-30' } })).status, 400);
  assert.equal((await request(`${root}/transition`, discom, { status: 'INSPECTION_DONE', stageDetails: { inspectionReference: 'INSP-1', inspectionDate: '2026-12-02' } })).status, 200);
  const enabled = await request(`${root}/transition`, discom, { status: 'GENERATION_METER_ON', stageDetails: { meterOnDate: '2026-12-03' } });
  assert.equal(enabled.status, 200); assert.equal(enabled.data.metering.generationMeterSerialNumber, 'GM-1');
  const adminAlerts = await request('/api/notifications', ah);
  assert.ok(adminAlerts.data.items.some(notification => notification.caseId === item.id && notification.message.includes('generation meter on')));
  const aeAlerts = await request('/api/notifications', ae);
  assert.ok(aeAlerts.data.items.some(notification => notification.caseId === item.id && notification.message.includes('generation meter on')));
  assert.equal((await request('/api/notifications', otherAE)).data.items.some(notification => notification.caseId === item.id), false);
  assert.equal((await request(root, ae)).status, 200);
  assert.equal((await request(root, otherAE)).status, 404);
  assert.ok((await request(`${root}/available-actions`, ae)).data.availableTransitions.includes('SENT_FOR_SUBSIDY'));
  assert.ok((await request(`${root}/available-actions`, ah)).data.availableTransitions.includes('SENT_FOR_SUBSIDY'));
  console.log('Installation, DCR, metering, inspection, authorization and handoff checks passed');
} finally { if (server) await new Promise(resolve => server.close(resolve)); await disconnectDatabase();  }
