import { Schema, model } from 'mongoose';

const schema = new Schema({
  customerName: { type: String, required: true, trim: true, maxlength: 160 },
  mobileNumber: { type: String, required: true, trim: true, maxlength: 30 },
  customerCode: { type: String, required: true, unique: true },
  siteAddress: { type: String, default: '' },
  requiredCapacityKW: Number,
  district: String, state: String, email: String, remark: String,
  salesPersonName: String, salesPersonMobile: String, channelPartnerName: String, channelPartnerMobile: String,
  batteryInverter: String, directInverter: String, panelBrand: String, panelCapacity: String,
  panelQuantity: String, panelTechnology: String, rate: String, paymentMode: String, systemType: String, phase: String, category: String,
  coApplicantName: String, coApplicantRelation: String,
  editHistory: [{ actor: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }, actorName: { type: String, required: true }, actorRole: { type: String, required: true }, at: { type: Date, default: Date.now }, changedFields: [String], before: Schema.Types.Mixed, after: Schema.Types.Mixed }],
  importKey: { type: String, required: true, unique: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true }
}, { timestamps: true, strict: 'throw' });

export const ProcessCustomerModel = model('ProcessCustomer', schema, 'process_customers');
