import { Schema } from 'mongoose';
import { managementDatabase } from '../database/connection.js';

// Management owns this collection. Process Hub only reads these fields.
const schema = new Schema({
  customerName: String, customerCode: String, mobileNumber: String, alternateNumber: String,
  siteAddress: String, district: String, state: String, requiredCapacityKW: Number, panelBrand: String, panelTechnology: String,
  systemType: String, phase: String, category: String, paymentMode: String, rate: String, panelQuantity: String, panelCapacity: String, batteryInverter: String, directInverter: String, salesPersonName: String, salesPersonMobile: String, remark: String
}, { strict: false, autoIndex: false, autoCreate: false });

export const CustomerModel = managementDatabase().model('Customer', schema, 'customers');
