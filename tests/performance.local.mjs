if (process.env.PROCESS_HUB_ALLOW_LOCAL_TEST !== '1') throw new Error('Explicit local test opt-in required');
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
const uri = 'mongodb://127.0.0.1:27092', db = `process_hub_performance_test_${process.pid}`;
const env = { ...process.env, MONGODB_URI: uri, PROCESS_DATABASE_NAME: db, MANAGEMENT_DATABASE_NAME: 'management_performance_test' };
await promisify(execFile)(process.execPath, ['dist/initialize-performance-indexes.js'], { env });
await mongoose.connect(uri, { dbName: db });
try {
  const cases = mongoose.connection.db.collection('process_cases');
  const indexes = await cases.indexes();
  for (const name of ['cases_recent_page','cases_status_recent_page','cases_assignedAE_recent_page','cases_assignedBE_recent_page','cases_assignedOE_recent_page','cases_assignedVendor_recent_page','cases_assignedCP_recent_page','cases_assignedRM_recent_page','cases_followup_due']) assert.ok(indexes.some(index=>index.name===name),name);
  const plan = await cases.find({ assignedAE: new mongoose.Types.ObjectId() }).sort({ updatedAt:-1, _id:-1 }).hint('cases_assignedAE_recent_page').explain('executionStats');
  assert.match(JSON.stringify(plan.queryPlanner.winningPlan), /cases_assignedAE_recent_page/);
  console.log('Opt-in performance index creation and paginated query plan passed');
} finally { await mongoose.disconnect(); }
