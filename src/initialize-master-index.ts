import { connectDatabase, disconnectDatabase } from './database/connection.js';
import { MasterDataModel } from './models/master-data.model.js';

await connectDatabase();
try {
  await MasterDataModel.collection.createIndex({ category: 1, code: 1 }, { name: 'unique_master_category_code', unique: true });
  console.log('Process Hub master-data index initialized');
} finally { await disconnectDatabase(); }
