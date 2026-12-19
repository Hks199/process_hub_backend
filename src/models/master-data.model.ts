import { Schema, model } from 'mongoose';

export const MASTER_CATEGORIES = ['DEPARTMENT', 'BANK', 'BANK_BRANCH', 'VENDOR', 'MATERIAL_CATEGORY', 'MATERIAL_NAME', 'MATERIAL_BRAND', 'MATERIAL_UNIT', 'PANEL_BRAND', 'PANEL_CAPACITY', 'PANEL_TYPE', 'SOLAR_CAPACITY', 'CUSTOMER_CATEGORY', 'DOCUMENT_TYPE', 'FOLLOW_UP_TYPE', 'HOLD_REASON', 'REJECTION_REASON', 'DISTRICT', 'CITY', 'DISCOM_ORGANIZATION'] as const;
const schema = new Schema({
  category: { type: String, enum: MASTER_CATEGORIES, required: true, immutable: true },
  code: { type: String, required: true, immutable: true, maxlength: 60 },
  label: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, default: '', maxlength: 500 },
  sortOrder: { type: Number, default: 0, min: 0, max: 100000 },
  isActive: { type: Boolean, default: true },
  metadata: { type: Schema.Types.Mixed, default: {} },
  createdBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  history: [{ actor: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, at: { type: Date, default: Date.now }, requestId: String, before: Schema.Types.Mixed, after: Schema.Types.Mixed }]
}, { timestamps: true, strict: 'throw', optimisticConcurrency: true });
schema.index({ category: 1, code: 1 }, { name: 'unique_master_category_code', unique: true });
export const MasterDataModel = model('ProcessMasterData', schema, 'process_master_data');
