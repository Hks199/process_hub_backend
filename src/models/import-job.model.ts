import { Schema, model } from 'mongoose';

const schema = new Schema({
  workbookSha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  workbookStorageKey: { type: String, select: false },
  workbookStorageStatus: { type: String, enum: ['PENDING', 'STORED', 'FAILED'] },
  createdBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  status: { type: String, enum: ['IN_PROGRESS', 'COMPLETED', 'FAILED'], required: true },
  imported: { type: Number, default: 0 }, duplicate: { type: Number, default: 0 }, invalid: { type: Number, default: 0 },
  results: [{ row: Number, status: { type: String, enum: ['IMPORTED', 'DUPLICATE', 'INVALID'] }, messages: [String] }]
}, { timestamps: true, strict: 'throw' });

export const ImportJobModel = model('ProcessImportJob', schema, 'process_import_jobs');
