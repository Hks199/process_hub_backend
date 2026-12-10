import { Schema, model } from 'mongoose';
import { PROCESS_ROLES } from '../process/roles.js';

const messageSchema = new Schema({
  sender: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  senderName: { type: String, required: true, maxlength: 160 },
  senderRole: { type: String, enum: PROCESS_ROLES, required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  text: { type: String, required: true, maxlength: 2000 },
  createdAt: { type: Date, required: true, default: Date.now },
  readAt: Date
});
const schema = new Schema({
  caseId: { type: Schema.Types.ObjectId, ref: 'ProcessCase', required: true },
  customerName: { type: String, required: true, maxlength: 160 },
  customerCode: { type: String, maxlength: 160, default: '' },
  subject: { type: String, required: true, maxlength: 160 },
  creator: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  creatorName: { type: String, required: true, maxlength: 160 },
  creatorRole: { type: String, enum: PROCESS_ROLES, required: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'ProcessUser', required: true },
  recipientName: { type: String, required: true, maxlength: 160 },
  recipientRole: { type: String, enum: PROCESS_ROLES, required: true },
  messages: { type: [messageSchema], default: [] },
  lastMessageAt: { type: Date, required: true },
  lastMessage: { type: String, required: true, maxlength: 2000 }
}, { timestamps: true, strict: 'throw' });
schema.index({ creator: 1, lastMessageAt: -1, _id: -1 });
schema.index({ recipient: 1, lastMessageAt: -1, _id: -1 });
export const CustomerQueryModel = model('CustomerQuery', schema, 'customer_queries');
