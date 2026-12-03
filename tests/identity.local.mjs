// Run only against the disposable local MongoDB used by the test harness.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27092';
process.env.PROCESS_DATABASE_NAME = `process_hub_identity_test_${process.pid}`;
process.env.MANAGEMENT_DATABASE_NAME = 'management_identity_test';
process.env.JWT_SECRET = 'local-identity-test-secret-at-least-32-characters';
process.env.LOG_LEVEL = 'silent';
const { connectDatabase, disconnectDatabase } = await import('../dist/database/connection.js');
const { ProcessUserModel } = await import('../dist/process/process-user.model.js');
const { app } = await import('../dist/app.js');
await connectDatabase();
let server;
try {
  await ProcessUserModel.createIndexes();
  await ProcessUserModel.create({ name: 'Root', email: 'root@example.test', passwordHash: await bcrypt.hash('password-test-123', 4), role: 'MD', isRoot: true });
  server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, body, token, method = 'POST') {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, data: response.status === 204 ? null : await response.json() };
  }
  const root = await request('/api/auth/login', { email: 'root@example.test', password: 'password-test-123' });
  assert.equal(root.status, 200);
  const created = await request('/api/users', { name: 'Executive', email: 'exec@example.test', role: 'AE', password: 'password-test-123', mobile: '+91 98765 43210', employeeId: 'emp-01' }, root.data.token);
  assert.equal(created.status, 201);
  assert.equal((await request('/api/auth/login', { identifier: '+91 98765 43210', password: 'password-test-123' })).status, 200);
  assert.equal((await request('/api/auth/login', { identifier: 'emp-01', password: 'password-test-123' })).status, 200);
  assert.equal((await request('/api/auth/login', { identifier: 'emp-01', password: 'password-test-123' + 'x'.repeat(80) })).status, 401);
  assert.equal((await request('/api/users', { name: 'Duplicate', email: 'other@example.test', role: 'AE', password: 'password-test-123', mobile: '+919876543210' }, root.data.token)).status, 409);
  console.log('Identity login and uniqueness integration checks passed');
} finally { if (server) await new Promise(resolve => server.close(resolve)); await disconnectDatabase(); }
