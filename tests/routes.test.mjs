import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
process.env.JWT_SECRET = 'routes-test-secret-at-least-32-characters-long';
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
const { publicRoutes, protectedRoutes } = await import('../dist/routes/index.js');
const expected = JSON.parse(await readFile(new URL('./route-manifest.json', import.meta.url), 'utf8'));
function collect(router) {
  return router.stack.flatMap(layer => {
    if (layer.route) return Object.keys(layer.route.methods).filter(method => layer.route.methods[method]).map(method => `${method.toUpperCase()} ${layer.route.path}`);
    return layer.handle?.stack ? collect(layer.handle) : [];
  });
}
test('all existing routes are registered once in feature routers', () => {
  const routes = [...collect(publicRoutes), ...collect(protectedRoutes)].sort();
  assert.deepEqual(routes, expected);
  assert.equal(new Set(routes).size, routes.length);
});
test('only health and login routes are public', () => {
  assert.deepEqual(collect(publicRoutes).sort(), ['GET /health/live', 'GET /health/ready', 'POST /api/auth/login']);
});
test('every protected route rejects unauthenticated requests through both API prefixes', async () => {
  const { app } = await import('../dist/app.js');
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const entry of collect(protectedRoutes)) {
      const [method, route] = entry.split(' ');
      const concrete = route.replace(/:[A-Za-z][A-Za-z0-9]*/g, 'aaaaaaaaaaaaaaaaaaaaaaaa');
      for (const prefix of ['/api', '/api/v1']) {
        const response = await fetch(base + concrete.replace(/^\/api/, prefix), { method });
        assert.equal(response.status, 401, `${method} ${concrete} through ${prefix}`);
      }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});
