import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { ProcessUserModel } from './process/process-user.model.js';

// Explicit maintenance operation: unique indexes fail if existing identities conflict.
await connectDatabase();
try {
  await ProcessUserModel.collection.createIndex({ mobile: 1 }, { name: 'unique_user_mobile', unique: true, partialFilterExpression: { mobile: { $type: 'string' } } });
  await ProcessUserModel.collection.createIndex({ employeeId: 1 }, { name: 'unique_user_employee_id', unique: true, partialFilterExpression: { employeeId: { $type: 'string' } } });
  console.log('Process Hub identity indexes initialized');
} catch (error) {
  const code = (error as { code?: number }).code;
  console.error(code === 11000 ? 'Identity indexes could not be created because existing mobile numbers or user IDs conflict. Resolve the duplicate identities and retry.' : 'Identity indexes could not be initialized. Check database access and index permissions.');
  process.exitCode = 1;
} finally { await disconnectDatabase(); }
