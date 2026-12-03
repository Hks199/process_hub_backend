import { Schema, model } from 'mongoose';

const settingSchema = new Schema({
  key: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  values: { type: [String], default: [] },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }
}, { timestamps: true, strict: 'throw', optimisticConcurrency: true });
export const ProcessSettingModel = model('ProcessSetting', settingSchema, 'process_settings');
