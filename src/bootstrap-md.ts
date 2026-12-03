import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { ProcessUserModel } from './process/process-user.model.js';
import { validNewPassword } from './process/password.js';

const { BOOTSTRAP_MD_EMAIL: email, BOOTSTRAP_MD_PASSWORD: password, BOOTSTRAP_MD_NAME: name } = process.env;
if (!email || !validNewPassword(password) || !name) throw new Error('Set BOOTSTRAP_MD_EMAIL, BOOTSTRAP_MD_NAME and BOOTSTRAP_MD_PASSWORD (at least 12 characters, at most 72 UTF-8 bytes)');
await connectDatabase();
try {
  // The unique indexes are required before provisioning or starting the service.
  await ProcessUserModel.createIndexes();
  const { ProcessCaseModel } = await import('./process/process-case.model.js');
  await ProcessCaseModel.createIndexes();
  const { ProcessSettingModel } = await import('./process/process-setting.model.js');
  await ProcessSettingModel.createIndexes();
  const { ProcessCustomerModel } = await import('./models/process-customer.model.js');
  await ProcessCustomerModel.createIndexes();
  const { ProcessSessionModel } = await import('./models/process-session.model.js');
  await ProcessSessionModel.createIndexes();
  const { MasterDataModel } = await import('./models/master-data.model.js');
  await MasterDataModel.createIndexes();
  if (await ProcessUserModel.exists({ role: 'MD' })) throw new Error('An MD account already exists');
  await ProcessUserModel.create({ name, email, passwordHash: await bcrypt.hash(password.trim(), 12), role: 'MD', isRoot: true });
  console.log('Process Hub MD created');
} finally { await disconnectDatabase(); }
