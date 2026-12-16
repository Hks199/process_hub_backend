import { Schema, model } from 'mongoose';
import { STATUSES } from './workflow.js';
import { BANK_PROGRESS } from './bank-progress.js';

// Kept separate from Customer so the management backend's schema is unchanged.
const processCaseSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, unique: true },
  customerSource: { type: String, enum: ['MANAGEMENT', 'PROCESS'], default: 'MANAGEMENT', required: true },
  documents: [{
    documentType: { type: String, required: true },
    source: { type: String, enum: ['LINK', 'S3'], required: true },
    url: String, key: String, fileName: String, mimeType: String, scanStatus: { type: String, enum: ['CLEAN', 'NOT_SCANNED'] },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
    updatedAt: { type: Date, required: true, default: Date.now }
  }],
  loginDetails: { referenceNumber: { type: String, maxlength: 120 }, electricityArrearsPaise: { type: Number, min: 0 }, recordedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, recordedAt: Date },
  status: { type: String, enum: STATUSES, required: true, default: 'ADMIN_REVIEW', index: true },
  assignedAE: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  assignedCP: { type: Schema.Types.ObjectId, ref: 'ProcessUser', index: true },
  assignedRM: { type: Schema.Types.ObjectId, ref: 'ProcessUser', index: true },
  assignedABDH: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  assignedBE: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  bankAssignee: { type: Schema.Types.ObjectId, ref: 'ProcessUser', index: true },
  bankAssigneeRole: { type: String, enum: ['CP', 'BE'] },
  discomAssignee: { type: Schema.Types.ObjectId, ref: 'ProcessUser', index: true },
  discomAssigneeRole: { type: String, enum: ['CP', 'BE'] },
  assignedAOH: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  assignedOE: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  generationMeterAssignee: { type: Schema.Types.ObjectId, ref: 'ProcessUser', index: true },
  selectedVendor: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  assignedVendor: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
  materials: [{ name: { type: String, required: true }, quantity: { type: Number, required: true, min: 0 }, unit: String, specification: { type: String, maxlength: 300 }, brand: { type: String, maxlength: 120 }, remarks: { type: String, maxlength: 500 } }],
  materialRevision: { type: Number, default: 0, min: 0 },
  dispatchReview: { solar: { requiredCapacityKW: String, panelBrand: String, panelQuantity: String, panelCapacity: String, panelTechnology: String, batteryInverter: String, directInverter: String, systemType: String, phase: String }, customerVerified: { type: String, enum: ['YES', 'NO', ''] }, vendorVerified: { type: String, enum: ['YES', 'NO', ''] }, conversationNotes: { type: String, maxlength: 1000 }, updatedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, updatedAt: Date },
  vendorDispatch: { expectedDispatchDate: Date, remark: { type: String, maxlength: 1000 }, updatedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, updatedAt: Date, dispatchedAt: Date },
  metering: { dcrCertificateNumber: String, dcrCertificateDate: Date, netMeteringReference: String, netMeterSerialNumber: String, meterHandoverReference: String, generationMeterSerialNumber: String, inspectionReference: String, inspectionDate: Date, meterOnDate: Date },
  subsidy: { status: { type: String, enum: ['SENT', 'IN_PROCESS', 'DONE'] }, applicationReference: { type: String, maxlength: 120 }, submittedDate: Date, expectedAmountPaise: { type: Number, min: 0 }, completionDate: Date, actualAmountPaise: { type: Number, min: 0 }, submittedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, completedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, updatedAt: Date },
  adminReview: { customerVerified: { type: Boolean, default: false }, documentReviews: [{ document: { type: Schema.Types.ObjectId, ref: 'CustomerDocument', required: true }, decision: { type: String, enum: ['VERIFIED', 'REJECTED'], required: true }, remark: String, reviewedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, reviewedAt: { type: Date, default: Date.now } }] },
  bankApprovalChecklist: { document: { type: Schema.Types.ObjectId }, checked: [{ type: String }], includesOdisha: Boolean, reviewedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, reviewedAt: Date },
  bankApprovalReview: { document: { type: Schema.Types.ObjectId }, decision: { type: String, enum: ['VERIFIED', 'REJECTED'] }, reviewedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, reviewedAt: Date, remark: String },
  vendorQuotationReview: { document: { type: Schema.Types.ObjectId }, decision: { type: String, enum: ['VERIFIED', 'REJECTED'] }, reviewedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, reviewedAt: Date, remark: String },
  disbursementProofReview: { document: { type: Schema.Types.ObjectId }, decision: { type: String, enum: ['VERIFIED', 'REJECTED'] }, reviewedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, reviewedAt: Date, remark: String },
  bankProgress: { status: { type: String, enum: BANK_PROGRESS, default: 'NOT_STARTED' }, bankName: { type: String, maxlength: 120 }, ifscCode: { type: String, maxlength: 11 }, branch: { type: String, maxlength: 120 }, loanReference: { type: String, maxlength: 100 }, expectedDisbursementDate: Date },
  followUps: [{ kind: { type: String, enum: ['ADMIN', 'BANK'], required: true }, note: { type: String, required: true, maxlength: 1000 }, dueAt: { type: Date, required: true }, status: { type: String, enum: ['OPEN', 'COMPLETED'], default: 'OPEN', required: true }, overdueNotifiedAt: Date, createdBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, createdAt: { type: Date, default: Date.now }, completedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, completedAt: Date }],
  loanAmount: { type: Number, min: 0 },
  loanAmountPaise: { type: Number, min: 0 },
  utrKeys: [{ type: String }],
  pendingDisbursement: { amount: Number, amountPaise: Number, utr: String, disbursementDate: Date, submittedAt: Date, submittedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' } },
  disbursements: [{ amount: { type: Number, required: true, min: 0 }, amountPaise: { type: Number, min: 0 }, utr: { type: String, required: true }, disbursementDate: Date, submittedAt: Date, submittedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, verifiedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser' }, verifiedAt: Date }],
  rejectedDisbursements: [{ amount: { type: Number, required: true, min: 0 }, amountPaise: { type: Number, min: 0 }, utr: { type: String, required: true }, disbursementDate: Date, submittedAt: Date, submittedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, rejectedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, rejectedAt: { type: Date, required: true }, reason: { type: String, required: true, maxlength: 1000 } }],
  attachments: [{ key: { type: String, required: true }, kind: { type: String, enum: ['INSTALLATION_PHOTO', 'DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT', 'PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF', 'UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'], required: true }, category: { type: String, enum: ['PANELS', 'INVERTER', 'MOUNTING', 'WIRING', 'EARTHING', 'SITE_OVERVIEW', 'METER', 'OTHER'] }, scanStatus: { type: String, enum: ['CLEAN', 'NOT_SCANNED'] }, uploadedAt: Date, uploadedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true } }],
  pendingUploads: [{ key: { type: String, required: true }, kind: { type: String, enum: ['INSTALLATION_PHOTO', 'DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT', 'LOGIN_CERTIFICATE', 'NAME_CHANGE_PROOF', 'NAME_REQUESTED_DOCUMENT', 'DISBURSEMENT_PROOF', 'PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF', 'UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'], required: true }, category: { type: String, enum: ['PANELS', 'INVERTER', 'MOUNTING', 'WIRING', 'EARTHING', 'SITE_OVERVIEW', 'METER', 'OTHER'] }, contentType: { type: String, required: true }, uploadedBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, createdAt: { type: Date, default: Date.now }, uploadedAt: Date, sha256: String, size: Number, scanStatus: { type: String, enum: ['CLEAN', 'NOT_SCANNED'] } }],
  notifications: [{
    targetRole: { type: String, enum: ['MD', 'PC', 'AH', 'AE', 'BH', 'ABDH', 'BE', 'OH', 'AOH', 'OE', 'VDR', 'DISCOM', 'ACCOUNTANT'] },
    targetUser: { type: Schema.Types.ObjectId, ref: 'ProcessUser' },
    targetCustomer: { type: Schema.Types.ObjectId, ref: 'ProcessCustomer' },
    message: { type: String, required: true, maxlength: 160 },
    createdAt: { type: Date, required: true, default: Date.now },
    readBy: [{ type: Schema.Types.ObjectId, ref: 'ProcessUser' }]
  }],
  history: [{
    kind: { type: String, enum: ['STATUS', 'MATERIAL', 'ASSIGNMENT', 'REVIEW', 'NOTE', 'BANK_PROGRESS', 'FOLLOW_UP'], required: true },
    actor: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
    actorName: { type: String, maxlength: 160 },
    actorRole: { type: String },
    requestId: { type: String, maxlength: 36 },
    idempotencyKeyHash: String,
    commandHash: String,
    at: { type: Date, required: true, default: Date.now },
    fromStatus: { type: String, enum: STATUSES },
    toStatus: { type: String, enum: STATUSES },
    remark: String,
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed
  }]
}, { timestamps: true, strict: 'throw', optimisticConcurrency: true });

// A single multikey index reserves UTRs for both pending and verified payments.
processCaseSchema.index({ utrKeys: 1 }, { name: 'unique_process_utr', unique: true, partialFilterExpression: { 'utrKeys.0': { $exists: true } } });

export const ProcessCaseModel = model('ProcessCase', processCaseSchema, 'process_cases');
