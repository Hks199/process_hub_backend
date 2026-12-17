import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import type { RequestHandler } from 'express';
import { actor, fail, getCase, id, requireRole } from './api.shared.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { currentResponsibleRoles } from '../process/tasks.js';
import { PROCESS_ROLE_LABELS, type ProcessRole } from '../process/roles.js';
import { normalizeMobile } from '../process/identity.js';

export const createCustomerAccount: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'AH');
  const item = await getCase(req);
  await ProcessUserModel.createIndexes();
  if (item.customerSource !== 'PROCESS') fail(400, 'Customer portal is currently available for Process Hub customer records only');
  const customer = await ProcessCustomerModel.findById(item.customer).select('customerName mobileNumber').lean();
  if (!customer) return fail(404, 'Customer not found');
  const identifier = `CUST${customer._id.toString().toUpperCase()}`;
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    await ProcessUserModel.create({ name: customer.customerName, email: `${identifier.toLowerCase()}@customer.invalid`, employeeId: identifier, role: 'CUSTOMER', customerAccount: customer._id, mustChangePassword: true, passwordHash });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail(409, 'A login already exists for this customer');
    throw error;
  }
  res.status(201).json({ identifier, temporaryPassword: password, customerName: customer.customerName, mobileNumber: customer.mobileNumber });
};

export const resetCustomerAccount: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'AH');
  const item = await getCase(req);
  if (item.customerSource !== 'PROCESS') return fail(404, 'Customer account not found');
  const customer = await ProcessCustomerModel.findById(item.customer).select('customerName mobileNumber').lean();
  if (!customer) return fail(404, 'Customer not found');
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await bcrypt.hash(password, 12);
  const account = await ProcessUserModel.findOneAndUpdate({ customerAccount: customer._id, role: 'CUSTOMER', isActive: true }, { $set: { passwordHash, mustChangePassword: true, failedLoginAttempts: 0 }, $unset: { lockedUntil: 1 }, $inc: { tokenVersion: 1 } }, { new: true });
  if (!account) return fail(404, 'Active customer login not found');
  await ProcessSessionModel.updateMany({ user: account._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.json({ identifier: account.employeeId, temporaryPassword: password, customerName: customer.customerName, mobileNumber: customer.mobileNumber });
};

export const getCustomerPortal: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'CUSTOMER');
  const account = await ProcessUserModel.findById(actor(req).id).select('customerAccount mustChangePassword').lean();
  if (!account?.customerAccount || account.mustChangePassword) return fail(403, 'Password change required');
  const customer = await ProcessCustomerModel.findById(account.customerAccount).select('customerName customerCode').lean();
  if (!customer) return fail(404, 'Customer not found');
  const item = await ProcessCaseModel.findOne({ customer: customer._id, customerSource: 'PROCESS' }).select('status history.kind history.toStatus history.at notifications bankAssignee bankAssigneeRole assignedAE assignedABDH assignedBE assignedAOH assignedOE generationMeterAssignee assignedCP assignedVendor updatedAt').lean();
  if (!item) return fail(404, 'Case not found');
  const bankStage = ['BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status);
  const roles = currentResponsibleRoles(item.status, false).filter(role => !bankStage || (role !== 'CP' && role !== 'BE') || role === item.bankAssigneeRole);
  const assignments: Partial<Record<ProcessRole, unknown>> = { AE: item.assignedAE, BH: item.assignedABDH, BE: item.assignedBE, OH: item.assignedAOH, OE: ['GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE', 'INVERTER_ON'].includes(item.status) ? item.generationMeterAssignee : item.assignedOE, CP: item.assignedCP, VDR: item.assignedVendor };
  if (bankStage && item.bankAssignee && (item.bankAssigneeRole === 'CP' || item.bankAssigneeRole === 'BE')) assignments[item.bankAssigneeRole] = item.bankAssignee;
  // Heads are team-level contacts when no individual head was assigned to the case.
  const teamRoles: Partial<Record<ProcessRole, ProcessRole[]>> = { AH: ['AH'], BH: ['BH', 'ABDH'], OH: ['OH', 'AOH'] };
  const ids = roles.flatMap(role => assignments[role] ? [String(assignments[role])] : []);
  const fallbackRoles = roles.flatMap(role => assignments[role] ? [] : teamRoles[role] ?? []);
  const people = await ProcessUserModel.find({ isActive: true, $or: [{ _id: { $in: ids } }, { role: { $in: fallbackRoles } }] }).select('name role contactPhone mobile').sort({ name: 1, _id: 1 }).lean();
  const responsible = roles.flatMap<{ role: string; name: string | null; contact: string | null; scope: string }>(role => {
    const assignedId = assignments[role];
    const matching = assignedId ? people.filter(person => person._id.toString() === String(assignedId)) : people.filter(person => (teamRoles[role] ?? []).includes(person.role));
    if (!matching.length) return [{ role: PROCESS_ROLE_LABELS[role], name: null, contact: null, scope: 'pending' }];
    return matching.map(person => ({ role: PROCESS_ROLE_LABELS[person.role], name: person.name, contact: normalizeMobile(person.contactPhone) || normalizeMobile(person.mobile) || null, scope: assignedId ? 'assigned' : 'team' }));
  });
  // Only status and time are customer-visible; internal remarks, actors and bank data stay private.
  const timeline: { status: typeof item.status; at: Date | null; current: boolean }[] = item.history.filter(entry => entry.kind === 'STATUS' && entry.toStatus).map(entry => ({ status: entry.toStatus!, at: entry.at ?? null, current: false }));
  if (timeline.length && timeline[timeline.length - 1]!.status === item.status) timeline[timeline.length - 1]!.current = true;
  else timeline.push({ status: item.status, at: null, current: true });
  const notifications = item.notifications.filter(n => n.targetCustomer?.toString() === customer._id.toString()).map(n => ({ id: n._id.toString(), message: n.message, createdAt: n.createdAt, read: n.readBy.some(reader => reader.toString() === actor(req).id) })).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  res.json({ customer: { name: customer.customerName, code: customer.customerCode }, status: item.status, updatedAt: item.updatedAt, responsible, timeline, notifications, unreadCount: notifications.filter(n => !n.read).length });
};

export const markCustomerNotificationRead: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'CUSTOMER');
  const account = await ProcessUserModel.findById(user.id).select('customerAccount mustChangePassword').lean();
  if (!account?.customerAccount || account.mustChangePassword) return fail(403, 'Password change required');
  const notificationId = new Types.ObjectId(id(req.params.notificationId));
  const result = await ProcessCaseModel.updateOne({ customer: account.customerAccount, customerSource: 'PROCESS', notifications: { $elemMatch: { _id: notificationId, targetCustomer: account.customerAccount } } }, { $addToSet: { 'notifications.$.readBy': new Types.ObjectId(user.id) } });
  if (!result.matchedCount) return fail(404, 'Notification not found');
  res.status(204).end();
};
