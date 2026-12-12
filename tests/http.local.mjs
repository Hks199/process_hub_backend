// Run against a disposable local database and an API configured for it.
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const base = 'http://127.0.0.1:5019';
async function request(path, { token, method = 'GET', body, expected = 200 } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = response.status === 204 ? null : await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
  return result;
}

await mongoose.connect('mongodb://127.0.0.1:27029/process_hub_test');
try {
  await request('/health/live');
  await request('/health/ready');
  await request('/api/cases', { expected: 401 });
  const password = 'test-password-12345';
  const md = (await request('/api/auth/login', { method: 'POST', body: { email: 'md@example.test', password } })).token;
  await request('/api/cases/aaaaaaaaaaaaaaaaaaaaaaaaextra', { token: md, expected: 400 });
  await request('/api/users', { token: md, method: 'POST', body: { name: 'Test', email: 'long@example.test', role: 'AE', password: 'a'.repeat(73) }, expected: 400 });
  const ae = await request('/api/users', { token: md, method: 'POST', body: { name: 'Test AE', email: 'ae@example.test', role: 'AE', password }, expected: 201 });
  const aeToken = (await request('/api/auth/login', { method: 'POST', body: { email: 'ae@example.test', password } })).token;
  const customer = await mongoose.connection.db.collection('customers').insertOne({ customerName: 'Integration Customer', customerCode: 'TEST001', mobileNumber: '9999999999', siteAddress: 'Test address' });
  const item = await request('/api/cases', { token: md, method: 'POST', body: { customerId: customer.insertedId.toString() }, expected: 201 });
  const customer2 = await mongoose.connection.db.collection('customers').insertOne({ customerName: 'Second Customer', customerCode: 'TEST002', mobileNumber: '9999999998', siteAddress: 'Test address' });
  await request('/api/cases', { token: md, method: 'POST', body: { customerId: customer2.insertedId.toString() }, expected: 201 });
  const firstPage = await request('/api/cases/page?limit=1', { token: md });
  assert.equal(firstPage.items.length, 1);
  assert.ok(firstPage.nextCursor);
  const secondPage = await request(`/api/cases/page?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor)}`, { token: md });
  assert.equal(secondPage.items.length, 1);
  assert.notEqual(firstPage.items[0]._id, secondPage.items[0]._id);
  assert.equal(secondPage.nextCursor, null);
  await request('/api/cases/page?cursor=bad!', { token: md, expected: 400 });
  await request('/api/cases/page?limit=201', { token: md, expected: 400 });
  const path = `/api/cases/${item._id}`;
  await request(path, { token: aeToken, expected: 404 });
  await request(`${path}/assign`, { token: md, method: 'POST', body: { role: 'AE', userId: ae.id }, expected: 400 });
  await request(`${path}/review`, { token: md, method: 'POST', body: { customerVerified: true } });
  await request(`${path}/assign`, { token: md, method: 'POST', body: { role: 'AE', userId: ae.id } });
  const executivePage = await request('/api/cases/page?limit=1', { token: aeToken });
  assert.equal(executivePage.items.length, 1);
  assert.equal(executivePage.items[0]._id, item._id);
  const assigned = await request(path, { token: aeToken });
  assert.deepEqual(assigned.availableTransitions, ['LOGIN_DONE', 'NAME_CHANGE', 'NAME_CORRECTION']);
  await request(`${path}/transition`, { token: aeToken, method: 'POST', body: { status: 'BANK_LOAN' }, expected: 400 });
  await request(`${path}/transition`, { token: aeToken, method: 'POST', body: { status: 'LOGIN_DONE' } });
  await request('/api/logout', { token: aeToken, method: 'POST', expected: 204 });
  await request('/api/me', { token: aeToken, expected: 401 });
  console.log('Local HTTP integration: health, authentication, validation, visibility and transitions passed.');
} finally { await mongoose.disconnect(); }
