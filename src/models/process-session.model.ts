import { Schema, model } from 'mongoose';

const schema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true, index: true },
  userAgent: { type: String, maxlength: 200 },
  expiresAt: { type: Date, required: true },
  revokedAt: Date
}, { timestamps: true, strict: 'throw' });

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const ProcessSessionModel = model('ProcessSession', schema, 'process_sessions');
