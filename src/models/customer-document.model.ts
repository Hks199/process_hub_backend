import { Schema } from 'mongoose';
import { managementDatabase } from '../database/connection.js';

// Read-only mapping; document verification in management is never changed here.
const schema = new Schema({
  customer: { type: Schema.Types.ObjectId, required: true }, documentType: String,
  fileName: String, mimeType: String, verificationStatus: String, uploadedAt: Date,
  s3Key: { type: String, required: true }
}, { strict: false, autoIndex: false, autoCreate: false });

export const CustomerDocumentModel = managementDatabase().model('CustomerDocument', schema, 'customerdocuments');
