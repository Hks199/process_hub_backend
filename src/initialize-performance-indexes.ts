import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { CustomerQueryModel } from './models/customer-query.model.js';
import { ProcessCaseModel } from './process/process-case.model.js';

// Explicit opt-in only. This connects exclusively to the configured Process Hub database.
await connectDatabase();
try {
  const collection = ProcessCaseModel.collection;
  await collection.createIndex({ updatedAt: -1, _id: -1 }, { name: 'cases_recent_page' });
  await collection.createIndex({ status: 1, updatedAt: -1, _id: -1 }, { name: 'cases_status_recent_page' });
  for (const field of ['assignedAE', 'assignedBE', 'assignedOE', 'assignedVendor', 'assignedCP', 'assignedRM'] as const) {
    await collection.createIndex({ [field]: 1, updatedAt: -1, _id: -1 }, { name: `cases_${field}_recent_page` });
  }
  await collection.createIndex({ 'followUps.status': 1, 'followUps.dueAt': 1 }, { name: 'cases_followup_due' });
  await CustomerQueryModel.collection.createIndex({ creator: 1, lastMessageAt: -1, _id: -1 }, { name: 'queries_creator_recent' });
  await CustomerQueryModel.collection.createIndex({ recipient: 1, lastMessageAt: -1, _id: -1 }, { name: 'queries_recipient_recent' });
  console.log('Process Hub performance indexes initialized');
} finally { await disconnectDatabase(); }
