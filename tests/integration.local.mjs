// Run only with a disposable local MongoDB and an API pointed at it.
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';

// This test uploads and removes its own temporary objects. Require an explicitly
// selected test bucket instead of silently using the app's configured bucket.
if (process.env.PROCESS_HUB_INTEGRATION_ALLOW_S3 !== '1' || !process.env.PROCESS_HUB_TEST_BUCKET || process.env.PROCESS_HUB_TEST_BUCKET !== process.env.PROCESS_S3_BUCKET) {
  throw new Error('Set PROCESS_HUB_INTEGRATION_ALLOW_S3=1 and PROCESS_HUB_TEST_BUCKET to the API test bucket before running this test');
}
const base = 'http://127.0.0.1:5019/api';
const password = 'test-password-12345';
async function request(path, { token, method = 'GET', body, expected = 200 } = {}) {
  const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = response.status === 204 ? null : await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(data)}`);
  return data;
}
await mongoose.connect('mongodb://127.0.0.1:27029/process_hub_test');
const uploaded = [];
try {
  const customer = await mongoose.connection.db.collection('customers').insertOne({ customerName: 'Integration Customer', customerCode: 'TEST001', mobileNumber: '9999999999', siteAddress: 'Test address' });
  assert.equal((await fetch('http://127.0.0.1:5019/health/live')).status, 200);
  assert.equal((await fetch('http://127.0.0.1:5019/health/ready')).status, 200);
  const md = (await request('/auth/login', { method: 'POST', body: { email: 'md@example.test', password } })).token;
  await request('/cases/aaaaaaaaaaaaaaaaaaaaaaaaextra', { token: md, expected: 400 });
  await request('/users', { token: md, method: 'POST', body: { name: 'Invalid', email: 'long@example.test', role: 'AE', password: 'a'.repeat(73) }, expected: 400 });
  await request('/cases', { expected: 401 });
  const users = {};
  for (const role of ['AH','AE','BH','BE','OH','OE','VDR','DISCOM']) {
    const email = `${role.toLowerCase()}@example.test`;
    users[role] = await request('/users', { token: md, method: 'POST', body: { name: `Test ${role}`, email, role, password }, expected: 201 });
    users[role].token = (await request('/auth/login', { method: 'POST', body: { email, password } })).token;
  }
  await request('/settings/material_units', { token: users.AH.token, method: 'PUT', body: { values: ['pieces'] }, expected: 403 });
  await request('/settings/material_units', { token: md, method: 'PUT', body: { values: ['pieces'] } });
  const item = await request('/cases', { token: users.AH.token, method: 'POST', body: { customerId: customer.insertedId.toString() }, expected: 201 });
  const path = `/cases/${item._id}`;
  const ahCase = await request(path, { token: users.AH.token });
  assert.deepEqual(ahCase.availableTransitions, ['LOGIN_DONE', 'NAME_CHANGE', 'NAME_CORRECTION']);
  await request(path, { token: users.AE.token, expected: 404 });
  await request(`${path}/review`, { token: users.AH.token, method: 'POST', body: { customerVerified: true } });
  await request(`${path}/assign`, { token: users.AH.token, method: 'POST', body: { role: 'AE', userId: users.AE.id } });
  const assignedCase = await request(path, { token: users.AH.token });
  assert.equal(assignedCase.assignedAE?.name, 'Test AE');
  await request(`${path}/transition`, { token: users.AE.token, method: 'POST', body: { status: 'LOGIN_DONE' } });
  for (const type of ['AADHAAR_FRONT', 'AADHAAR_BACK', 'PAN', 'BANK_PASSBOOK', 'ELECTRICITY_BILL', 'ROOF_PHOTO']) await request(`${path}/documents/${type}/link`, { token: users.AH.token, method: 'PUT', body: { url: `https://drive.google.com/open?id=${type}` } });
  for (const doc of await request(`${path}/documents`, { token: users.AH.token })) await request(`${path}/review`, { token: users.AH.token, method: 'POST', body: { documentId: doc._id, decision: 'VERIFIED' } });
  await request(`${path}/transition`, { token: users.AE.token, method: 'POST', body: { status: 'BANK_LOAN' } });
  await request(`${path}/assign`, { token: users.BH.token, method: 'POST', body: { role: 'BE', userId: users.BE.id } });
  const beCase = await request(path, { token: users.BE.token });
  assert.deepEqual(beCase.availableTransitions, ['DISBURSEMENT_SUBMITTED']);
  await request(`${path}/notes`, { token: users.BE.token, method: 'POST', body: { remark: 'Bank follow-up recorded' }, expected: 201 });
  await request(`${path}/transition`, { token: users.BE.token, method: 'POST', body: { status: 'DISBURSEMENT_SUBMITTED', utr: 'UTR-1', loanAmount: 100, disbursementAmount: 40 } });
  await request(`${path}/transition`, { token: users.BE.token, method: 'POST', body: { status: 'DISBURSEMENT_DONE' }, expected: 400 });
  await request(`${path}/transition`, { token: users.BH.token, method: 'POST', body: { status: 'DISBURSEMENT_DONE' } });
  await request(`${path}/materials`, { token: users.OH.token, method: 'PUT', body: { materials: [{ name: 'Panel', quantity: 2, unit: 'wrong' }], reason: 'Initial' }, expected: 400 });
  await request(`${path}/materials`, { token: users.OH.token, method: 'PUT', body: { materials: [{ name: 'Panel', quantity: 2, unit: 'pieces' }], reason: 'Initial' } });
  await request(`${path}/assign`, { token: users.OH.token, method: 'POST', body: { role: 'VDR', userId: users.VDR.id } });
  await request(`${path}/transition`, { token: users.OH.token, method: 'POST', body: { status: 'SEND_TO_VENDOR' } });
  await request(`${path}/transition`, { token: users.VDR.token, method: 'POST', body: { status: 'MATERIAL_DISPATCHED' } });
  await request(`${path}/assign`, { token: users.OH.token, method: 'POST', body: { role: 'OE', userId: users.OE.id } });
  await request(`${path}/transition`, { token: users.OE.token, method: 'POST', body: { status: 'INSTALLATION_IN_PROCESS' } });
  await request(`${path}/transition`, { token: users.OE.token, method: 'POST', body: { status: 'INSTALLATION_DONE' }, expected: 400 });
  async function upload(token, kind, contentType, payload) {
    const reservation = await request(`${path}/uploads`, { token, method: 'POST', body: { kind, contentType } });
    assert.ok(reservation.key.startsWith(`process-hub/${item._id}/`));
    const response = await fetch(`${base}${path}/uploads/${reservation.uploadId}/content`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': contentType }, body: payload });
    assert.equal(response.status, 204);
    uploaded.push(reservation.key);
    return reservation.key;
  }
  const photos = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII=', 'base64');
  for (let i = 0; i < 20; i++) photos.push(await upload(users.OE.token, 'INSTALLATION_PHOTO', 'image/png', png));
  await request(`${path}/transition`, { token: users.OE.token, method: 'POST', body: { status: 'INSTALLATION_DONE', attachmentKeys: photos } });
  const dcr = await upload(users.VDR.token, 'DCR_CERTIFICATE', 'application/pdf', Buffer.from('%PDF-1.4\n% Integration certificate\n%%EOF'));
  const invoice = await upload(users.VDR.token, 'VENDOR_INVOICE', 'application/pdf', Buffer.from('%PDF-test-invoice'));
  await request(`${path}/transition`, { token: users.VDR.token, method: 'POST', body: { status: 'DCR_DONE', attachmentKeys: [dcr, invoice] } });
  for (const status of ['NET_METERING_IN_PROCESS','NET_METERING_DONE','GENERATION_METER_SENT_TO_OH']) await request(`${path}/transition`, { token: users.DISCOM.token, method: 'POST', body: { status } });
  await request(`${path}/transition`, { token: users.OH.token, method: 'POST', body: { status: 'GENERATION_METER_INSTALLED' } });
  for (const status of ['INSPECTION_DONE','GENERATION_METER_ON']) await request(`${path}/transition`, { token: users.DISCOM.token, method: 'POST', body: { status } });
  for (const status of ['SENT_FOR_SUBSIDY','SUBSIDY_DONE']) await request(`${path}/transition`, { token: users.AH.token, method: 'POST', body: { status } });
  await request(`${path}/transition`, { token: users.BE.token, method: 'POST', body: { status: 'DISBURSEMENT_SUBMITTED', utr: 'UTR-2', loanAmount: 100, disbursementAmount: 60 } });
  await request(`${path}/transition`, { token: users.BH.token, method: 'POST', body: { status: 'DISBURSEMENT_DONE' } });
  const result = await request(path, { token: users.AH.token });
  assert.equal(result.status, 'SUBSIDY_DONE');
  assert.equal(result.disbursements[0].amount, 40);
  assert.equal(result.disbursements[1].amount, 60);
  const download = await request(`${path}/attachments/${result.attachments[0]._id}`, { token: users.AH.token });
  assert.equal((await fetch(download.url)).status, 200);
  assert.ok(result.history.some(entry => entry.kind === 'MATERIAL'));
  assert.ok(result.history.some(entry => entry.kind === 'ASSIGNMENT'));
  assert.ok(result.history.some(entry => entry.kind === 'NOTE' && entry.remark === 'Bank follow-up recorded' && entry.actor?.role === 'BE'));
  console.log('Integration: login, role restrictions, full workflow, partial disbursement, S3 uploads/download, and history passed.');
} finally {
  const s3 = new S3Client({ region: process.env.AWS_REGION });
  for (const key of uploaded) await s3.send(new DeleteObjectCommand({ Bucket: process.env.PROCESS_S3_BUCKET, Key: key }));
  await mongoose.disconnect();
}
