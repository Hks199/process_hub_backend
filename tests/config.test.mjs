import test from 'node:test';
import assert from 'node:assert/strict';
import { appConfig, databaseConfig } from '../dist/config/env.config.js';
import { safeErrorFields } from '../dist/config/logger.js';

const secret = 'a-secure-test-secret-with-more-than-32-characters';
test('configuration validates origins, environment and secrets without disclosing values', () => {
  assert.equal(appConfig({ JWT_SECRET: secret }).port, 5001);
  assert.deepEqual(appConfig({ JWT_SECRET: secret, NODE_ENV: 'production', CORS_ORIGINS: 'https://example.com' }).corsOrigins, ['https://example.com']);
  for (const origin of ['*', 'http://example.com', 'https://example.com/path', 'https://example.com,']) {
    assert.throws(() => appConfig({ JWT_SECRET: secret, NODE_ENV: 'production', CORS_ORIGINS: origin }), /CORS_ORIGINS/);
  }
  assert.throws(() => appConfig({ JWT_SECRET: 'secret' }), error => !error.message.includes('secret') && error.message.includes('JWT_SECRET'));
  assert.throws(() => appConfig({ JWT_SECRET: ' '.repeat(32) }), /JWT_SECRET/);
  assert.throws(() => appConfig({ JWT_SECRET: secret, PORT: '90000' }), /PORT/);
});
test('database configuration separates Process Hub and management databases', () => {
  const env = { MONGODB_URI: 'mongodb://localhost:27017' };
  assert.equal(databaseConfig(env).processDatabase, 'process_hub');
  assert.equal(databaseConfig({ MONGODB_URI: 'mongodb://localhost:27017/my_database?authSource=admin' }).processDatabase, 'my_database');
  assert.equal(databaseConfig({ MONGODB_URI: 'mongodb://localhost:27017/my_database', PROCESS_DATABASE_NAME: 'override' }).processDatabase, 'override');
  assert.equal(databaseConfig({ ...env, PROCESS_DATABASE_NAME: 'same', MANAGEMENT_DATABASE_NAME: 'same' }).managementDatabase, 'same');
  assert.throws(() => databaseConfig({ ...env, MONGODB_MAX_POOL_SIZE: '0' }), /MONGODB_MAX_POOL_SIZE/);
});
test('safe error fields never include exception messages', () => {
  const error = Object.assign(new Error('private credential'), { code: 'ECONNREFUSED' });
  assert.equal(JSON.stringify(safeErrorFields(error)).includes('private credential'), false);
});
