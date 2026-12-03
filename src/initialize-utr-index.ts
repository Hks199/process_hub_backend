import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { ProcessCaseModel } from './process/process-case.model.js';

// Run while all application instances are stopped. Never rewrite legacy payments automatically.
await connectDatabase();
try {
  const cursor = ProcessCaseModel.find({}, { utrKeys: 1, pendingDisbursement: 1, disbursements: 1, rejectedDisbursements: 1 }).lean().cursor();
  for await (const item of cursor) {
    const active = [...item.disbursements.map(payment => payment.utr), ...(item.pendingDisbursement?.utr ? [item.pendingDisbursement.utr] : [])]
      .map(utr => utr.toUpperCase().replace(/\s+/g, ''));
    const expected = [...new Set([...active, ...(item.rejectedDisbursements ?? []).map(payment => payment.utr.toUpperCase().replace(/\s+/g, ''))])];
    const actual = item.utrKeys ?? [];
    if (expected.some(utr => !/^[A-Z0-9-]{1,100}$/.test(utr)) || active.length !== new Set(active).size || expected.length !== actual.length || expected.some(utr => !actual.includes(utr))) {
      throw new Error(`Case ${item._id.toString()} has legacy or inconsistent UTR records; review and migrate it before creating the index`);
    }
  }
  await ProcessCaseModel.collection.createIndex({ utrKeys: 1 }, { name: 'unique_process_utr', unique: true, partialFilterExpression: { 'utrKeys.0': { $exists: true } } });
  console.log('UTR uniqueness index initialized');
} finally { await disconnectDatabase(); }
