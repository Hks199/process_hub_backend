import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters-long';
process.env.NODE_ENV = 'test';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.LOG_LEVEL = 'silent';
const { app } = await import('../dist/app.js');
const server = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
const address = server.address();
const base = `http://127.0.0.1:${address.port}`;

test('liveness is available without a database and readiness reports unavailable', async () => {
  assert.equal((await fetch(`${base}/health/live`)).status, 200);
  assert.equal((await fetch(`${base}/health/ready`)).status, 503);
});

test('missing or malformed credentials are rejected without a database lookup', async () => {
  assert.equal((await fetch(`${base}/api/me`)).status, 401);
  assert.equal((await fetch(`${base}/api/v1/me`)).status, 401);
  assert.equal((await fetch(`${base}/api/me`, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
});

test('request tracing, cache control and error responses avoid exposing request data', async () => {
  const response = await fetch(`${base}/api/v1/me`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('x-request-id'), /^[a-f0-9-]{36}$/);
  assert.equal((await response.json()).requestId, response.headers.get('x-request-id'));
  const malformed = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"private-sentinel' });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.text()).includes('private-sentinel'), false);
  const missing = await fetch(`${base}/not-found`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'NOT_FOUND');
});

test('CORS allows configured browser origins only', async () => {
  const allowed = await fetch(`${base}/health/live`, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const denied = await fetch(`${base}/health/live`, { headers: { Origin: 'https://untrusted.example' } });
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('login rate limit applies before malformed JSON is parsed on versioned routes', async () => {
  let limited = false;
  for (let i = 0; i < 25; i++) {
    const response = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    if (response.status === 429) { limited = true; assert.match(response.headers.get('retry-after') || '', /^\d+$/); assert.match(response.headers.get('access-control-expose-headers') || '', /Retry-After/i); assert.equal((await response.json()).code, 'RATE_LIMITED'); break; }
    assert.equal(response.status, 400);
  }
  assert.equal(limited, true);
});

test.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
