import { Schema, model } from 'mongoose';

const installerSessionSchema = new Schema({
  caseId: { type: Schema.Types.ObjectId, ref: 'ProcessCase', required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  active: { type: Boolean, required: true, default: true },
  state: { type: String, enum: ['OPEN', 'SUBMITTED', 'APPROVED', 'REVOKED'], required: true, default: 'OPEN' },
  issuedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  issuedByName: { type: String, required: true },
  issuedByRole: { type: String, required: true },
  files: [{ key: { type: String, required: true }, kind: { type: String, enum: ['PHOTO', 'VIDEO'], required: true }, contentType: { type: String, required: true }, size: { type: Number, required: true } }],
  submittedAt: Date, reviewedAt: Date, reviewedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }
}, { timestamps: true, optimisticConcurrency: true, strict: 'throw' });
installerSessionSchema.index({ caseId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active_installer_link_per_case' });
export const InstallerSession = model('InstallerSession', installerSessionSchema, 'installer_sessions');
