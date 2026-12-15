if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `process_hub_material_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_material_test';
process.env.JWT_SECRET = 'local-material-test-secret-at-least-32-characters';
process.env.LOG_LEVEL = 'silent';
process.env.AWS_REGION='ap-southeast-2';process.env.PROCESS_S3_BUCKET='local-test-bucket';process.env.AWS_ACCESS_KEY_ID='LOCALTEST';process.env.AWS_SECRET_ACCESS_KEY='LOCALTESTSECRET';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { ProcessCaseModel } = await import('../dist/process/process-case.model.js');
const { app } = await import('../dist/app.js');
const { s3 } = await import('../dist/controllers/api.shared.js');
const files=new Map();s3.send=async command=>{const input=command.input;if(command.constructor.name==='PutObjectCommand'){files.set(input.Key,input);return {}}if(command.constructor.name==='HeadObjectCommand'){const file=files.get(input.Key);return {ContentLength:file.Body.length,ContentType:file.ContentType,Metadata:file.Metadata}}return {}};
await connectDatabase();
let server;
try {
  const passwordHash = await bcrypt.hash('password-test-123', 4);
  const users = {};
  for (const role of ['MD', 'OH', 'AOH', 'VDR', 'OE']) users[role] = await ProcessUserModel.create({ name: role, email: `${role.toLowerCase()}@example.test`, role, passwordHash });
  await ProcessUserModel.create({ name: 'Other vendor', email: 'other@example.test', role: 'VDR', passwordHash });
  const item = await ProcessCaseModel.create({ customer: new Types.ObjectId(), status: 'DISBURSEMENT_DONE', dispatchReview: { customerVerified: 'YES', vendorVerified: 'YES', updatedBy: users.AOH.id }, history: [{ kind: 'REVIEW', actor: users.AOH.id, actorRole: 'AOH', remark: 'Dispatch review updated' }], loanAmount: 100, loanAmountPaise: 10000, disbursements: [{ amount: 10, amountPaise: 1000, utr: 'MATERIAL-1' }] });
  const unpaid = await ProcessCaseModel.create({ customer: new Types.ObjectId(), status: 'BANK_LOAN' });
  server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, token, body, method = body ? 'POST' : 'GET') {
    const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, data: await response.json() };
  }
  async function login(email) { const r = await request('/api/auth/login', null, { email, password: 'password-test-123' }); assert.equal(r.status, 200); return r.data.token; }
  const md = await login('md@example.test'), oh = await login('oh@example.test'), vendor = await login('vdr@example.test'), other = await login('other@example.test');
  const root = `/api/cases/${item.id}`;
  assert.equal((await request(`/api/cases/${unpaid.id}/assign`, md, { role: 'VDR', userId: users.VDR.id })).status, 400);
  assert.equal((await request(`${root}/assign`, oh, { role: 'VDR', userId: users.VDR.id })).status, 200);
  assert.equal((await request(root, vendor)).status, 200);
  assert.equal((await request(`${root}/materials`, oh, { materials: [{ name: 'Panel', quantity: 4, unit: 'pcs' }] }, 'PUT')).status, 400);
  const first = await request(`${root}/materials`, oh, { materials: [{ name: 'Panel', quantity: 4, unit: 'pcs', specification: '500W', brand: 'Brand A', remarks: 'Roof' }], reason: 'Initial materials' }, 'PUT');
  assert.equal(first.status, 200); assert.equal(first.data.materialRevision, 1);
  assert.equal(first.data.materials[0].specification, '500W');
  assert.ok(first.data.history.some(entry=>entry.kind==='MATERIAL'&&entry.remark==='Initial materials'));
  assert.equal((await request(`${root}/transition`, oh, { status: 'SEND_TO_VENDOR' })).status, 200);
  assert.equal((await request(root, other)).status, 404);
  assert.equal((await request(root, vendor)).status, 200);
  assert.equal((await request(`${root}/materials`, oh, { materials: [{ name: 'Panel', quantity: 5 }] }, 'PUT')).status, 400);
  assert.equal((await request(`${root}/materials`, oh, { materials: [{ name: 'Panel', quantity: 5 }], reason: 'Change', expectedVersion: 999 }, 'PUT')).status, 409);
  const revised = await request(`${root}/materials`, oh, { materials: [{ name: 'Panel', quantity: 5 }], reason: 'Capacity updated' }, 'PUT');
  assert.equal(revised.status, 200); assert.equal(revised.data.materialRevision, 2);
  assert.ok(revised.data.history.some(entry=>entry.kind==='MATERIAL'&&entry.remark==='Capacity updated'));
  const alerts = await request('/api/notifications', vendor);
  assert.ok(alerts.data.items.some(notification => notification.message.includes('revision 2')));
  assert.equal((await request(`${root}/transition`, vendor, { status: 'MATERIAL_NOT_AVAILABLE', remark: 'Awaiting stock' })).status, 400);
  assert.equal((await request(`${root}/transition`, vendor, { status: 'MATERIAL_NOT_AVAILABLE', remark: 'Awaiting stock', expectedDispatchDate: '2026-12-31' })).status, 400);
  assert.equal((await request(`${root}/assign`, oh, { role: 'OE', userId: users.OE.id })).status, 400);
  assert.equal((await request(`${root}/transition`, vendor, { status: 'MATERIAL_DISPATCHED', remark: 'Sent to site' })).status, 400);
  const keys=[];
  for (const kind of ['PANEL_SERIAL_PROOF','INVERTER_SERIAL_PROOF']) {
    const registration=await request(`${root}/uploads`,vendor,{kind,contentType:'application/pdf'});assert.equal(registration.status,200);
    const response=await fetch(base+`${root}/uploads/${registration.data.uploadId}/content`,{method:'PUT',headers:{Authorization:`Bearer ${vendor}`,'Content-Type':'application/pdf'},body:Buffer.from('%PDF-1.4\nSerial test\n%%EOF')});assert.equal(response.status,204);keys.push(registration.data.key);
  }
  const dispatched = await request(`${root}/transition`, vendor, { status: 'MATERIAL_DISPATCHED', remark: 'Sent to site', attachmentKeys:keys });
  assert.equal(dispatched.status, 200); assert.ok(dispatched.data.vendorDispatch.dispatchedAt);
  assert.equal((await request(`${root}/assign`, oh, { role: 'OE', userId: users.OE.id })).status, 200);
  assert.equal((await request(`${root}/materials`, oh, { materials: [{ name: 'Panel', quantity: 6 }], reason: 'Late change' }, 'PUT')).status, 400);
  console.log('Material revisions, vendor access, dispatch and OE assignment checks passed');
} finally { if (server) await new Promise(resolve => server.close(resolve)); await disconnectDatabase(); }
