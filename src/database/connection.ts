import mongoose from 'mongoose';
import { databaseConfig, managementDatabaseName } from '../config/env.config.js';

export async function connectDatabase(): Promise<void> {
  const { uri, maxPoolSize, processDatabase } = databaseConfig();
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    maxPoolSize,
    dbName: processDatabase,
    serverSelectionTimeoutMS: 10_000,
    autoIndex: false,
    autoCreate: false
  });
}

export function managementDatabase() {
  return mongoose.connection.useDb(managementDatabaseName(), { useCache: true });
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
