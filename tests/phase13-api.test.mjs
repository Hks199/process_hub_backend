import assert from 'node:assert/strict';
import test from 'node:test';
const { request, ApiError } = await import('../../process_hub_mobileApp/src/api.ts');
const { nextTransitionAttempt } = await import('../../process_hub_mobileApp/src/transition.ts');

test('mobile status retry keeps the key only for the same command', () => {
  let sequence = 0;
  const generate = () => `key-${++sequence}`;
  const command = { status: 'LOGIN_DONE', expectedVersion: 4 };
  const first = nextTransitionAttempt(null, command, generate);
  assert.equal(nextTransitionAttempt(first, { ...command }, generate).key, first.key);
  assert.notEqual(nextTransitionAttempt(first, { ...command, expectedVersion: 5 }, generate).key, first.key);
  assert.equal(sequence, 2);
});

test('mobile API sends authorization, version and idempotency header', async () => {
  const original = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => { captured = { url, options }; return new Response('{}', { status: 200 }); };
  try {
    await request('/cases/case/transition', 'POST', { status: 'LOGIN_DONE', expectedVersion: 4 }, 'test-token', { 'Idempotency-Key': 'test-key' });
    assert.match(captured.url, /\/cases\/case\/transition$/);
    assert.equal(captured.options.headers.Authorization, 'Bearer test-token');
    assert.equal(captured.options.headers['Idempotency-Key'], 'test-key');
    assert.equal(JSON.parse(captured.options.body).expectedVersion, 4);
  } finally { globalThis.fetch = original; }
});

test('mobile API reports expired sessions and accepts empty successful responses', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Session expired' }), { status: 401 });
    await assert.rejects(request('/cases', 'GET', undefined, 'test-token'), error => error instanceof ApiError && error.status === 401 && error.message === 'Session expired');
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await request('/logout', 'POST', undefined, 'test-token'), null);
  } finally { globalThis.fetch = original; }
});
