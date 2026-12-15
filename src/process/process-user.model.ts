import { Schema, model } from 'mongoose';
import { PROCESS_ROLES } from './roles.js';

// Process Hub credentials and role assignments are separate from management employees.
const processUserSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  mobile: { type: String, trim: true },
  employeeId: { type: String, uppercase: true, trim: true },
  jobTitle: { type: String, trim: true, maxlength: 120, default: '' },
  department: { type: String, trim: true, maxlength: 120, default: '' },
  location: { type: String, trim: true, maxlength: 120, default: '' },
  contactPhone: { type: String, trim: true, maxlength: 40, default: '' },
  bio: { type: String, trim: true, maxlength: 1000, default: '' },
  profilePhotoKey: { type: String, select: false },
  identityDetailsKey: { type: String, select: false },
  identityDocuments: { type: [{ kind: { type: String, enum: ['AADHAAR', 'PAN', 'OTHER'], required: true }, key: { type: String, required: true }, contentType: { type: String, required: true }, fileName: { type: String, required: true }, uploadedAt: { type: Date, default: Date.now }, uploadedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true } }], default: [], select: false },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: PROCESS_ROLES, required: true },
  customerAccount: { type: Schema.Types.ObjectId, ref: 'ProcessCustomer' },
  mustChangePassword: { type: Boolean, default: false },
  isRoot: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
  tokenVersion: { type: Number, default: 0, select: false },
  failedLoginAttempts: { type: Number, default: 0, select: false },
  lockedUntil: { type: Date, select: false }
}, { timestamps: true, strict: 'throw' });

processUserSchema.index({ customerAccount: 1 }, { name: 'unique_customer_account', unique: true, partialFilterExpression: { customerAccount: { $type: 'objectId' } } });
processUserSchema.index({ isRoot: 1 }, { name: 'unique_root_md', unique: true, partialFilterExpression: { isRoot: true } });
processUserSchema.index({ mobile: 1 }, { name: 'unique_user_mobile', unique: true, partialFilterExpression: { mobile: { $type: 'string' } } });
processUserSchema.index({ employeeId: 1 }, { name: 'unique_user_employee_id', unique: true, partialFilterExpression: { employeeId: { $type: 'string' } } });
export const ProcessUserModel = model('ProcessUser', processUserSchema, 'process_users');
