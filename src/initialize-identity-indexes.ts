import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { ProcessUserModel } from './process/process-user.model.js';

// Explicit maintenance operation: unique indexes fail if existing identities conflict.
await connectDatabase();
try {
  await ProcessUserModel.collection.createIndex({ mobile: 1 }, { name: 'unique_user_mobile', unique: true, partialFilterExpression: { mobile: { $type: 'string' } } });
  await ProcessUserModel.collection.createIndex({ employeeId: 1 }, { name: 'unique_user_employee_id', unique: true, partialFilterExpression: { employeeId: { $type: 'string' } } });
  console.log('Process Hub identity indexes initialized');
} finally { await disconnectDatabase(); }
