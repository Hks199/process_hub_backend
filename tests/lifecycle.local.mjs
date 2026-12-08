// This test uses only an explicitly started disposable localhost MongoDB and mocked S3.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { startFakeClamd } from './helpers/fake-clamd.mjs';
const objects = new Map();
S3Client.prototype.send = async function(command) {
  const input = command.input;
  if (command instanceof PutObjectCommand) { objects.set(input.Key, { ContentLength: input.Body.length, ContentType: input.ContentType, Metadata: input.Metadata }); return {}; }
  if (command instanceof HeadObjectCommand) { const value = objects.get(input.Key); if (!value) throw new Error('Missing test object'); return value; }
  throw new Error('Unexpected S3 operation');
};
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `process_hub_lifecycle_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_lifecycle_test';
process.env.JWT_SECRET = 'local-lifecycle-secret-at-least-32-characters';
process.env.PROCESS_S3_BUCKET = 'fake-lifecycle-bucket';
process.env.AWS_REGION = 'us-east-1';
process.env.LOG_LEVEL = 'silent';
const scanner = await startFakeClamd();
process.env.MALWARE_SCAN_HOST = '127.0.0.1'; process.env.MALWARE_SCAN_PORT = String(scanner.port);
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { ProcessCustomerModel } = await import('../dist/models/process-customer.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase();
let server;
try {
  await ProcessCaseModel.createIndexes();
  const users = {}, hash = await bcrypt.hash('password-test-123', 4);
  for (const role of ['AH','AE','BH','BE','OH','OE','VDR','DISCOM']) users[role] = await ProcessUserModel.create({ name: role, email: `${role.toLowerCase()}@example.test`, role, passwordHash: hash });
  const customer = await ProcessCustomerModel.create({ customerName: 'Lifecycle Test', customerCode: 'LIFE-1', mobileNumber: '9999999999', importKey: 'life-test', createdBy: users.AH._id });
  const item = await ProcessCaseModel.create({ customer: customer._id, customerSource: 'PROCESS' });
  server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`, root = `/api/cases/${item.id}`;
  async function call(path, token, body, method = body ? 'POST' : 'GET', contentType = 'application/json') {
    const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': contentType } : {}) }, ...(body ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {}) });
    const result = response.status === 204 ? null : await response.json();
    return { status: response.status, data: result };
  }
  async function ok(path, token, body, method, type, expected = 200) { const result = await call(path, token, body, method, type); assert.equal(result.status, expected, `${method ?? 'POST'} ${path}: ${result.data?.error ?? ''}`); return result.data; }
  const tokens = {};
  for (const role of Object.keys(users)) tokens[role] = (await ok('/api/auth/login', null, { email: `${role.toLowerCase()}@example.test`, password: 'password-test-123' })).token;
  const transition = (role, status, extra = {}) => ok(`${root}/transition`, tokens[role], { status, ...extra });
  await ok(`${root}/review`, tokens.AH, { customerVerified: true });
  for (const type of ['AADHAAR_FRONT','AADHAAR_BACK','PAN','BANK_PASSBOOK','ELECTRICITY_BILL','ROOF_PHOTO']) await ok(`${root}/documents/${type}/link`, tokens.AH, { url: `https://drive.google.com/open?id=${type}` }, 'PUT');
  const documents = await ok(`${root}/documents`, tokens.AH);
  for (const document of documents) await ok(`${root}/review`, tokens.AH, { documentId: document._id, decision: 'VERIFIED' });
  await ok(`${root}/assign`, tokens.AH, { role: 'AE', userId: users.AE.id });
  await transition('AE','LOGIN_DONE'); await transition('AE','NAME_CHANGE'); await transition('DISCOM','NAME_MODIFICATION_DONE');
  await ok(`${root}/documents/DIGITAL_APPROVAL_LETTER_AND_QUOTATION/content`, tokens.AE, Buffer.from('%PDF-lifecycle'), 'PUT', 'application/pdf');
  await transition('AE','BANK_LOAN_DONE',{vendorId:users.VDR.id});
  const bankDocs=await ok(`${root}/documents`, tokens.BH);
  const approval=bankDocs.find(d=>d.documentType==='DIGITAL_APPROVAL_LETTER_AND_QUOTATION');
  await ok(`${root}/review`, tokens.BH, {documentId:approval._id,decision:'VERIFIED'});
  await ok(`${root}/assign`, tokens.BH, { role: 'BE', userId: users.BE.id });
  await transition('BE','DOCUMENT_SUBMITTED_TO_BANK');
  await transition('BE','DISBURSEMENT_SUBMITTED',{ utr:'LIFE-FIRST',loanAmount:100,disbursementAmount:40 });
  const partial = await transition('BH','DISBURSEMENT_DONE'); assert.equal(partial.financialSummary.remainingPaise,6000);
  await ok(`${root}/assign`, tokens.OH, { role: 'VDR', userId: users.VDR.id });
  await ok(`${root}/materials`, tokens.OH, { materials:[{name:'Panel',quantity:4,unit:'pcs'}] }, 'PUT');
  await transition('OH','SEND_TO_VENDOR'); await transition('VDR','MATERIAL_DISPATCHED');
  await ok(`${root}/assign`, tokens.OH, { role:'OE',userId:users.OE.id }); await transition('OE','INSTALLATION_IN_PROCESS');
  async function upload(role, kind, mime, content) { const entry = await ok(`${root}/uploads`,tokens[role],{kind,contentType:mime}); await ok(`${root}/uploads/${entry.uploadId}/content`,tokens[role],content,'PUT',mime,204); return entry.key; }
  const photos=[]; for(let i=0;i<20;i++) photos.push(await upload('OE','INSTALLATION_PHOTO','image/png',Buffer.from([137,80,78,71,13,10,26,10,0,0,0,i])));
  await transition('OE','INSTALLATION_DONE',{attachmentKeys:photos});
  const certificate=await upload('VDR','DCR_CERTIFICATE','application/pdf',Buffer.from('%PDF-test-certificate'));
  await transition('VDR','DCR_DONE',{attachmentKeys:[certificate]});
  for(const stage of ['NET_METERING_IN_PROCESS','NET_METERING_DONE','GENERATION_METER_SENT_TO_OH']) await transition('DISCOM',stage);
  await transition('OH','GENERATION_METER_INSTALLED');
  await transition('DISCOM','INSPECTION_DONE'); await transition('DISCOM','GENERATION_METER_ON');
  await transition('AH','SENT_FOR_SUBSIDY'); await transition('AH','SUBSIDY_DONE');
  await transition('BE','DISBURSEMENT_SUBMITTED',{utr:'LIFE-FINAL',loanAmount:100,disbursementAmount:60});
  const completed=await transition('BH','DISBURSEMENT_DONE');
  assert.equal(completed.status,'SUBSIDY_DONE'); assert.equal(completed.financialSummary.remainingPaise,0);
  assert.equal(completed.attachments.length,0);
  const stored=await ProcessCaseModel.findById(item._id); assert.equal(stored.attachments.length,21);
  assert.equal((await call(`${root}/attachments/${stored.attachments[0]._id}`,tokens.BH)).status,403);
  assert.equal(completed.history.filter(entry=>entry.toStatus==='INSTALLATION_DONE').length,1);
  console.log('Full partial-loan lifecycle passed without restarting installation');
} finally { if(server) await new Promise(resolve=>server.close(resolve)); await disconnectDatabase(); await scanner.close(); }
