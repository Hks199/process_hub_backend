import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { ProcessUserModel } from './process/process-user.model.js';
import { ProcessSessionModel } from './models/process-session.model.js';

// Run after stopping older API instances. Never guess between multiple MD accounts.
await connectDatabase();
try {
  await ProcessUserModel.collection.createIndex({ isRoot: 1 }, { name: 'unique_root_md', unique: true, partialFilterExpression: { isRoot: true } });
  await ProcessSessionModel.createIndexes();
  const existing = await ProcessUserModel.findOne({ isRoot: true });
  if (existing) {
    if (existing.role !== 'MD' || !existing.isActive) throw new Error('The root account is not an active MD; resolve it before continuing');
    console.log('Root MD already initialized');
  } else {
    const active = await ProcessUserModel.find({ role: 'MD', isActive: true }).select('_id').limit(2).lean();
    if (active.length !== 1) throw new Error('Root MD initialization requires exactly one active MD account; review accounts before continuing');
    const result = await ProcessUserModel.updateOne({ _id: active[0]!._id, role: 'MD', isActive: true, isRoot: { $ne: true } }, { $set: { isRoot: true } });
    if (result.modifiedCount !== 1) throw new Error('MD account changed during initialization; try again');
    console.log('Root MD initialized');
  }
} finally { await disconnectDatabase(); }
