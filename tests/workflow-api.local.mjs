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
const { app } = await import('../dist/app.js');
await connectDatabase();
let server;
try {
  const passwordHash = await bcrypt.hash('password-test-123', 4);
  const ae = await ProcessUserModel.create({ name: 'Assigned AE', email: 'ae@example.test', role: 'AE', passwordHash });
  await ProcessUserModel.create({ name: 'Other AE', email: 'other@example.test', role: 'AE', passwordHash });
  const customer = new Types.ObjectId();
  const item = await ProcessCaseModel.create({ customer, customerSource: 'PROCESS', assignedAE: ae._id });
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
  const options = { token, key: 'transition-1', body: { targetStatus: 'LOGIN_DONE', expectedVersion: actions.data.version } };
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
  console.log('Workflow action, concurrency, idempotency, history and scope checks passed');
} finally { if (server) await new Promise(resolve => server.close(resolve)); await disconnectDatabase(); }
