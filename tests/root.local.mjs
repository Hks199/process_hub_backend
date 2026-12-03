// Requires a disposable mongod on 127.0.0.1:27092; no real data is touched.
if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicitly opt in with PROCESS_HUB_ALLOW_LOCAL_TEST=1');
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose from 'mongoose';

const run = promisify(execFile);
const uri = 'mongodb://127.0.0.1:27092';
const database = `process_hub_root_test_${process.pid}`;
const env = { ...process.env, MONGODB_URI: uri, PROCESS_DATABASE_NAME: database, MANAGEMENT_DATABASE_NAME: 'management_root_test' };
await mongoose.connect(uri, { dbName: database, autoIndex: false, autoCreate: false });
try {
  const collection = mongoose.connection.db.collection('process_users');
  await collection.insertOne({ name: 'Test root', email: 'root@example.test', role: 'MD', isActive: true, passwordHash: 'test-only' });
  const result = await run(process.execPath, ['dist/initialize-root-md.js'], { env });
  assert.match(result.stdout, /Root MD initialized/);
  assert.equal(await collection.countDocuments({ isRoot: true, role: 'MD' }), 1);
  const repeat = await run(process.execPath, ['dist/initialize-root-md.js'], { env });
  assert.match(repeat.stdout, /already initialized/);
  await assert.rejects(collection.insertOne({ name: 'Second root', role: 'MD', isActive: true, isRoot: true }), error => error.code === 11000);
  console.log('Root initialization, idempotent retry and uniqueness checks passed.');
} finally { await mongoose.disconnect(); }
