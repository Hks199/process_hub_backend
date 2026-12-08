import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { CustomerDocumentModel } from '../models/customer-document.model.js';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { caseVisibility,isAssigned } from '../process/access.js';
import { toPaise,verifiedPaise } from '../process/money.js';
import { decodeCaseCursor,encodeCaseCursor } from '../process/pagination.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { type ProcessRole } from '../process/roles.js';
import { availableTransitions,type ProcessStatus } from '../process/workflow.js';
import { actor,caseResponse,dateOnly,documentReadiness,fail,getCase,id,notifyCase,populateCustomers,requireRole,text } from './api.shared.js';

export const getApiCases: RequestHandler = async (req, res) => {
  const rows = await ProcessCaseModel.find(caseVisibility(actor(req).role, actor(req).id)).select('customer customerSource status subsidy.status updatedAt').sort({ updatedAt: -1 }).limit(200).lean();
  await populateCustomers(rows); res.json(rows);
};

export const getApiCasesPage: RequestHandler = async (req, res) => {
  const rawLimit = req.query.limit;
  if (rawLimit !== undefined && (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit))) fail(400, 'Invalid page size');
  const limit = rawLimit === undefined ? 100 : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) fail(400, 'Page size must be between 1 and 200');
  let cursor: ReturnType<typeof decodeCaseCursor>;
  try { cursor = decodeCaseCursor(req.query.cursor); } catch { return fail(400, 'Invalid cursor'); }
  const filter = caseVisibility(actor(req).role, actor(req).id);
  const from = req.query.from === undefined ? undefined : dateOnly(req.query.from);
  const to = req.query.to === undefined ? undefined : dateOnly(req.query.to);
  if (from && to && from > to) fail(400, 'From date must not be after to date');
  if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: new Date(to.getTime() + 86400000) } : {}) };
  if (cursor) filter.$or = [{ updatedAt: { $lt: cursor.updatedAt } }, { updatedAt: cursor.updatedAt, _id: { $lt: cursor.id } }];
  const rows = await ProcessCaseModel.find(filter).select('customer customerSource status subsidy.status updatedAt').sort({ updatedAt: -1, _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  await populateCustomers(items);
  const last = items[items.length - 1];
  const nextCursor = hasMore && last?.updatedAt ? encodeCaseCursor(last.updatedAt, last._id) : null;
  res.json({ items, nextCursor });
};

export const postApiCases: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const customer = id(req.body?.customerId);
  if (!await CustomerModel.exists({ _id: customer })) fail(404, 'Customer not found');
  const item = await ProcessCaseModel.create({ customer, history: [{ kind: 'STATUS', actor: actor(req).id, toStatus: 'ADMIN_REVIEW', remark: 'Case created' }] });
  res.status(201).json(item);
};

export const getApiCasesByid: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req);
  const assigned = isAssigned(user.role, user.id, item);
  const outstanding = (item.loanAmountPaise ?? toPaise(item.loanAmount ?? 0)) > verifiedPaise(item.disbursements);
  const adminView = ['MD', 'PC', 'AH', 'AE'].includes(user.role);
  const readiness = adminView ? await documentReadiness(item) : undefined;
  const customerFields = adminView
    ? 'customerName customerCode mobileNumber alternateNumber siteAddress requiredCapacityKW panelBrand panelTechnology systemType phase category paymentMode district state email remark coApplicantName coApplicantRelation editHistory __v'
    : 'customerName customerCode mobileNumber siteAddress requiredCapacityKW panelBrand panelTechnology systemType phase district state';
  await item.populate({ path: 'customer', model: item.customerSource === 'PROCESS' ? ProcessCustomerModel : CustomerModel, select: customerFields });
  await item.populate(['assignedAE', 'assignedBE', 'assignedOE', 'assignedVendor'].map(path => ({ path, select: 'name role' })));
  await item.populate('history.actor', 'name role');
  const result = caseResponse(item, user);
  res.json({ ...result, ...(readiness ? { documentReadiness: readiness } : {}), availableTransitions: availableTransitions(item.status as ProcessStatus, user.role, assigned, outstanding).filter(status => status !== 'BANK_LOAN' || readiness?.ready) });
};

export const postApiCasesByidReview: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH'); const item = await getCase(req);
  const documentId = req.body?.documentId ? id(req.body.documentId) : undefined;
  if (documentId) {
    const decision = text(req.body?.decision, 20);
    if (!['VERIFIED', 'REJECTED'].includes(decision)) fail(400, 'Choose VERIFIED or REJECTED');
    if (!item.documents.some(d => d._id.toString() === documentId) && !(item.customerSource === 'MANAGEMENT' && await CustomerDocumentModel.exists({ _id: documentId, customer: item.customer }))) fail(404, 'Document not found');
    const review = { document: new Types.ObjectId(documentId), decision: decision as 'VERIFIED' | 'REJECTED', remark: text(req.body?.remark, 1000), reviewedBy: new Types.ObjectId(actor(req).id), reviewedAt: new Date() };
    item.set('adminReview.documentReviews', [...(item.adminReview?.documentReviews ?? []), review]);
    item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(actor(req).id), at: new Date(), after: review });
  } else {
    if (typeof req.body?.customerVerified !== 'boolean') fail(400, 'Customer verification is required');
    const before = item.adminReview?.customerVerified ?? false;
    item.set('adminReview.customerVerified', req.body.customerVerified);
    item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(actor(req).id), at: new Date(), before: { customerVerified: before }, after: { customerVerified: req.body.customerVerified } });
  }
  await item.save(); res.json(caseResponse(item, actor(req)));
};

export const postApiCasesByidAssign: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req), target = text(req.body?.role, 10), userId = id(req.body?.userId);
  const targetRoles: Record<string, { field: 'assignedAE' | 'assignedBE' | 'assignedOE' | 'assignedVendor'; roles: ProcessRole[] }> = {
    AE: { field: 'assignedAE', roles: ['AH'] }, BE: { field: 'assignedBE', roles: ['BH'] }, OE: { field: 'assignedOE', roles: ['OH'] }, VDR: { field: 'assignedVendor', roles: ['OH'] }
  };
  const rule = targetRoles[target]; if (!rule) return fail(400, 'Invalid assignment role');
  requireRole(user, 'MD', 'PC', ...rule.roles);
  if (target === 'AE' && !item.adminReview?.customerVerified) fail(400, 'Verify the customer details before assigning an admin executive');
  if (target === 'BE' && !['BANK_LOAN', 'SUBSIDY_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status)) fail(400, 'Bank assignment is not available at this stage');
  if (target === 'OE' && item.status !== 'MATERIAL_DISPATCHED') fail(400, 'Assign an operation executive after material dispatch');
  if (target === 'VDR' && (!['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status) || verifiedPaise(item.disbursements) <= 0)) fail(400, 'Vendor assignment requires a verified disbursement');
  if (!await ProcessUserModel.exists({ _id: userId, role: target, isActive: true })) fail(400, 'An active user with the selected role is required');
  const before = item[rule.field]?.toString();
  const reason = text(req.body?.reason, 1000);
  if (before && before !== userId && !reason) fail(400, 'A reason is required when reassigning');
  if (before === userId) return res.json(caseResponse(item, user));
  item.set(rule.field, new Types.ObjectId(userId));
  item.history.push({ kind: 'ASSIGNMENT', actor: new Types.ObjectId(user.id), at: new Date(), remark: reason, before: { role: target, userId: before }, after: { role: target, userId } });
  notifyCase(item, `Case assigned to ${target}`, undefined, new Types.ObjectId(userId));
  await item.save(); res.json(caseResponse(item, actor(req)));
};
