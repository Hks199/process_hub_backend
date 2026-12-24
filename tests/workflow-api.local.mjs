// Use only an explicitly opted-in disposable MongoDB instance.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `process_hub_workflow_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_workflow_test';
process.env.JWT_SECRET = 'local-workflow-test-secret-at-least-32-characters';
process.env.LOG_LEVEL = 'silent';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { ProcessCustomerModel } = await import('../dist/models/process-customer.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase();
let server;
try {
  const passwordHash = await bcrypt.hash('password-test-123', 4);
  const ae = await ProcessUserModel.create({ name: 'Assigned AE', email: 'ae@example.test', role: 'AE', passwordHash });
  const md = await ProcessUserModel.create({ name: 'Director', email: 'md@example.test', role: 'MD', passwordHash });
  await ProcessUserModel.create({ name: 'Other AE', email: 'other@example.test', role: 'AE', passwordHash });
  const customer = new Types.ObjectId();
  await ProcessCustomerModel.create({ _id: customer, customerName: 'Workflow test', mobileNumber: '9999999999', customerCode: `WF-${process.pid}`, importKey: `WF-${process.pid}`, createdBy: ae._id, state: 'Chhattisgarh' });
  const item = await ProcessCaseModel.create({ customer, customerSource: 'PROCESS', status: 'CUSTOMER_VERIFICATION_DONE', assignedAE: ae._id, adminReview: { customerVerified: true } });
  server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { token, body, key } = {}) {
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  async function login(email) { const result = await request('/api/auth/login', { body: { email, password: 'password-test-123' } }); assert.equal(result.status, 200); return result.data.token; }
  const token = await login('ae@example.test'), other = await login('other@example.test');
  const path = `/api/customers/${customer}/workflow/transition`;
  const actions = await request(`/api/customers/${customer}/available-actions`, { token });
  assert.equal(actions.status, 200);
  assert.ok(actions.data.availableTransitions.includes('LOGIN_DONE'));
  assert.equal((await request(`/api/customers/${customer}/available-actions`, { token: other })).status, 404);
  assert.equal((await request(path, { token, body: { targetStatus: 'LOGIN_DONE' } })).status, 400);
  assert.equal((await request(path, { token, key: 'stale', body: { targetStatus: 'LOGIN_DONE', expectedVersion: 999 } })).status, 409);
  const options = { token, key: 'transition-1', body: { targetStatus: 'LOGIN_DONE', electricityArrears: '0', expectedVersion: actions.data.version } };
  const responses = await Promise.all([request(path, options), request(path, options)]);
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  assert.equal((await request(path, options)).status, 200);
  assert.equal((await request(path, { ...options, body: { ...options.body, targetStatus: 'NAME_CHANGE' } })).status, 409);
  const timeline = await request(`/api/cases/${item.id}/timeline`, { token });
  assert.equal(timeline.status, 200);
  assert.equal(timeline.data.items.length, 1);
  assert.equal(timeline.data.items[0].actorRole, 'AE');
  assert.equal(timeline.data.items[0].idempotencyKeyHash, undefined);
  assert.equal((await request(`/api/cases/${item.id}/timeline`, { token: other })).status, 404);
  const mdToken = await login('md@example.test');
  const mdCustomer = await ProcessCustomerModel.create({ customerName: 'MD assignment test', mobileNumber: '9999999998', customerCode: `MD-AE-${process.pid}`, importKey: `MD-AE-${process.pid}`, createdBy: md._id, state: 'Chhattisgarh' });
  const unassigned = await ProcessCaseModel.create({ customer: mdCustomer._id, customerSource: 'PROCESS', status: 'CUSTOMER_VERIFICATION_DONE', adminReview: { customerVerified: true } });
  const before = await request(`/api/cases/${unassigned.id}/available-actions`, { token: mdToken });
  assert.ok(!before.data.availableTransitions.includes('LOGIN_DONE'));
  const assigned = await request(`/api/cases/${unassigned.id}/assign`, { token: mdToken, body: { role: 'AE', userId: ae.id } });
  assert.equal(assigned.status, 200);
  const persisted = await ProcessCaseModel.findById(unassigned.id);
  assert.equal(persisted.assignedAE.toString(), ae.id);
  assert.ok(persisted.history.some(entry => entry.kind === 'ASSIGNMENT' && entry.actorRole === 'MD'));
  const after = await request(`/api/cases/${unassigned.id}/available-actions`, { token: mdToken });
  assert.ok(after.data.availableTransitions.includes('LOGIN_DONE'));
  const be = await ProcessUserModel.create({ name: 'Bank executive', email: 'be@example.test', role: 'BE', passwordHash });
  const docIds = [new Types.ObjectId(), new Types.ObjectId()];
  await ProcessCaseModel.updateOne({ _id: unassigned._id }, { $set: { status: 'BANK_LOAN_DONE', documents: [
    { _id: docIds[0], documentType: 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION', source: 'S3', key: 'test/approval.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: md._id },
    { _id: docIds[1], documentType: 'VENDOR_QUOTATION', source: 'S3', key: 'test/quotation.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: md._id }
  ] } });
  const assignBank = () => request(`/api/cases/${unassigned.id}/assign`, { token: mdToken, body: { role: 'BE', userId: be.id } });
  assert.equal((await assignBank()).status, 400);
  for (const docId of docIds) assert.equal((await request(`/api/cases/${unassigned.id}/review`, { token: mdToken, body: { documentId: docId.toString(), decision: 'VERIFIED' } })).status, 200);
  assert.equal((await assignBank()).status, 200);
  const assignedBank = await ProcessCaseModel.findById(unassigned.id);
  assert.equal(assignedBank.bankAssignee.toString(), be.id);
  assert.equal(assignedBank.bankAssigneeRole, 'BE');
  assert.ok(assignedBank.history.some(entry => entry.kind === 'ASSIGNMENT' && entry.actorRole === 'MD' && entry.after?.role === 'BE'));
  const beToken = await login('be@example.test');
  const beActions = await request(`/api/cases/${unassigned.id}/available-actions`, { token: beToken });
  assert.equal(beActions.status, 200);
  assert.ok(beActions.data.availableTransitions.includes('DOCUMENT_SUBMITTED_TO_BANK'));
  const proofId = new Types.ObjectId();
  const paymentCase = await ProcessCaseModel.findById(unassigned.id);
  paymentCase.status = 'DISBURSEMENT_SUBMITTED';
  paymentCase.loanAmount = 100;
  paymentCase.loanAmountPaise = 10000;
  paymentCase.pendingDisbursement = { amount: 50, amountPaise: 5000, utr: 'MD-TEST-UTR', submittedBy: md._id, submittedAt: new Date() };
  paymentCase.documents.push({ _id: proofId, documentType: 'DISBURSEMENT_PROOF', source: 'S3', key: 'test/disbursement.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: md._id });
  paymentCase.history.push({ kind: 'STATUS', actor: md._id, actorName: md.name, actorRole: 'MD', fromStatus: 'LOAN_SANCTION_DONE', toStatus: 'DISBURSEMENT_SUBMITTED', after: { proofDocumentId: proofId.toString() } });
  await paymentCase.save();
  const paymentActionsBefore = await request(`/api/cases/${unassigned.id}/available-actions`, { token: mdToken });
  assert.ok(!paymentActionsBefore.data.availableTransitions.includes('DISBURSEMENT_DONE'));
  assert.equal((await request(`/api/cases/${unassigned.id}/review`, { token: mdToken, body: { documentId: proofId.toString(), decision: 'VERIFIED' } })).status, 200);
  const paymentActionsAfter = await request(`/api/cases/${unassigned.id}/available-actions`, { token: mdToken });
  assert.ok(paymentActionsAfter.data.availableTransitions.includes('DISBURSEMENT_DONE'));
  const done = await request(`/api/cases/${unassigned.id}/transition`, { token: mdToken, body: { status: 'DISBURSEMENT_DONE', expectedVersion: paymentActionsAfter.data.version } });
  assert.equal(done.status, 200);
  const paid = await ProcessCaseModel.findById(unassigned.id);
  assert.equal(paid.status, 'DISBURSEMENT_DONE');
  assert.equal(paid.disbursements[0].verifiedBy.toString(), md.id);
  assert.equal(paid.disbursements[0].utr, 'MD-TEST-UTR');
  assert.ok(!paid.pendingDisbursement?.utr);
  const olderPpa = new Types.ObjectId(), newerPpa = new Types.ObjectId();
  await ProcessCaseModel.updateOne({ _id: unassigned._id }, { $push: { documents: { $each: [
    { _id: olderPpa, documentType: 'PPA_AGREEMENT', source: 'S3', key: 'test/old.pdf', fileName: 'old.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: md._id, updatedAt: new Date('2026-01-01') },
    { _id: newerPpa, documentType: 'PPA_AGREEMENT', source: 'S3', key: 'test/new.pdf', fileName: 'new.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: md._id, updatedAt: new Date('2026-02-01') }
  ] } } });
  const listed = await request(`/api/cases/${unassigned.id}/documents`, { token: mdToken });
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.data.filter(doc => doc.documentType === 'PPA_AGREEMENT').map(doc => doc._id), [newerPpa.toString()]);
  const retained = await ProcessCaseModel.findById(unassigned.id);
  assert.equal(retained.documents.filter(doc => doc.documentType === 'PPA_AGREEMENT').length, 2);
  console.log('Workflow actions, MD assignments, disbursement verification and current PPA listing checks passed');
} finally { if (server) await new Promise(resolve => server.close(resolve)); await disconnectDatabase(); }
