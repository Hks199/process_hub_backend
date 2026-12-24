import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { ProcessUserModel } from '../process/process-user.model.js';
import { PROCESS_ROLE_LABELS } from '../process/roles.js';
import { newCustomerCode } from '../process/customer-code.js';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { MasterDataModel } from '../models/master-data.model.js';
import { normalizeMobile } from '../process/identity.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { customerImportKey, DOCUMENT_COLUMNS, googleDriveLink } from '../services/workbook.js';
import { actor,fail,getCase,id,notifyCase,requireRole,text } from './api.shared.js';

export const getApiCustomers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const query = text(req.query.q, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filter = query ? { $or: [{ customerName: { $regex: query, $options: 'i' } }, { customerCode: { $regex: query, $options: 'i' } }, { mobileNumber: { $regex: query, $options: 'i' } }] } : {};
  const fields = 'customerName customerCode mobileNumber siteAddress';
  const [management, process] = await Promise.all([
    CustomerModel.find(filter).select(fields).sort({ customerName: 1, _id: 1 }).limit(50).lean(),
    ProcessCustomerModel.find(filter).select(fields).sort({ customerName: 1, _id: 1 }).limit(50).lean()
  ]);
  const combined = [...management.map(customer => ({ ...customer, customerSource: 'MANAGEMENT' as const })), ...process.map(customer => ({ ...customer, customerSource: 'PROCESS' as const }))]
    .sort((a, b) => (a.customerName || '').localeCompare(b.customerName || '') || a._id.toString().localeCompare(b._id.toString())).slice(0, 50);
  const cases = await ProcessCaseModel.find({ customer: { $in: combined.map(customer => customer._id) } }).select('customer customerSource updatedAt').sort({ updatedAt: -1, _id: -1 }).lean();
  const caseIds = new Map<string, string>();
  for (const item of cases) {
    const key = `${item.customerSource || 'MANAGEMENT'}:${item.customer.toString()}`;
    if (!caseIds.has(key)) caseIds.set(key, item._id.toString());
  }
  res.json(combined.map(customer => ({ ...customer, caseId: caseIds.get(`${customer.customerSource}:${customer._id}`) || null })));
};

export const postApiProcessCustomers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const name = req.body?.customerName, mobile = req.body?.mobileNumber;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 160 || typeof mobile !== 'string' || mobile.trim().length > 30 || !normalizeMobile(mobile)) fail(400, 'A valid customer name and mobile number are required');
  const capacity = req.body?.requiredCapacityKW;
  if (capacity !== undefined && (typeof capacity !== 'number' || !Number.isFinite(capacity) || capacity <= 0)) fail(400, 'Capacity must be a positive number');
  const optional: Record<string, string> = {};
  for (const [field, max] of [['siteAddress', 1000], ['district', 120], ['state', 120], ['email', 254], ['remark', 1000]] as const) {
    const value: unknown = req.body?.[field];
    if (value !== undefined) {
      if (typeof value !== 'string' || value.trim().length > max) fail(400, `Invalid ${field}`);
      optional[field] = value.trim();
    }
  }
  if (optional.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(optional.email)) fail(400, 'Invalid email');
  for (const field of ['panelBrand', 'panelQuantity', 'panelCapacity', 'panelTechnology', 'rate', 'batteryInverter', 'directInverter', 'paymentMode', 'systemType', 'phase', 'category'] as const) {
    const value: unknown = req.body?.[field];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || value.trim().length > 120) fail(400, `Invalid ${field}`);
    const trimmed = value.trim();
    if (field === 'panelQuantity' && (!/^[1-9]\d{0,8}$/.test(trimmed))) fail(400, 'Panel quantity must be a positive whole number');
    if (field === 'panelCapacity' && (!/^\d+(?:\.\d+)?$/.test(trimmed) || !Number.isFinite(Number(trimmed)) || Number(trimmed) <= 0)) fail(400, 'Panel capacity must be a positive number');
    if (field === 'rate' && (!/^\d{1,13}(?:\.\d{1,2})?$/.test(trimmed) || Number(trimmed) <= 0)) fail(400, 'System price must be positive with at most two decimal places');
    if ((field === 'batteryInverter' || field === 'directInverter') && !['Yes','No'].includes(trimmed)) fail(400, `Invalid ${field}`);
    if (field === 'paymentMode' && !['Cash', 'Bank Loan'].includes(trimmed)) fail(400, 'Payment mode must be Cash or Bank Loan');
    optional[field] = trimmed;
  }

  for (const [field, category] of [['panelBrand', 'PANEL_BRAND'], ['panelCapacity', 'PANEL_CAPACITY'], ['panelTechnology', 'PANEL_TYPE']] as const) {
    if (optional[field] && !await MasterDataModel.exists({ category, label: optional[field], isActive: true })) fail(400, `Select an active ${field === 'panelBrand' ? 'panel brand' : field === 'panelCapacity' ? 'panel capacity' : 'panel type'} from master data`);
  }

  const submittedDocuments: unknown = req.body?.documents ?? [];
  if (!Array.isArray(submittedDocuments) || submittedDocuments.length > Object.keys(DOCUMENT_COLUMNS).length) fail(400, 'Invalid documents');
  const seen = new Set<string>();
  const documents = submittedDocuments.map((value: unknown) => {
    if (!value || typeof value !== 'object') fail(400, 'Invalid document');
    const { documentType, url } = value as { documentType?: unknown; url?: unknown };
    if (typeof documentType !== 'string' || !Object.values(DOCUMENT_COLUMNS).includes(documentType) || seen.has(documentType)) fail(400, 'Invalid or duplicate document type');
    seen.add(documentType);
    let link: string;
    try { link = googleDriveLink(url); } catch { fail(400, `Invalid Google Drive link for ${documentType}`); }
    return { documentType, url: link!, source: 'LINK' as const, fileName: documentType, updatedBy: actor(req).id };
  });
  const assignees: { role: 'CP' | 'RM'; userId: string; name: string }[] = [];
  for (const [field, role] of [['assignedCP', 'CP'], ['assignedRM', 'RM']] as const) {
    const input: unknown = req.body?.[field];
    if (input === undefined || input === null || input === '') continue;
    const userId = id(input);
    const person = await ProcessUserModel.findOne({ _id: userId, role, isActive: true }).select('name').lean();
    if (!person) fail(400, `Select an active ${PROCESS_ROLE_LABELS[role]}`);
    assignees.push({ role, userId, name: person.name });
  }
  await ProcessCustomerModel.createIndexes();
  const importKey = customerImportKey(name, mobile);
  const result = await ProcessCustomerModel.findOneAndUpdate({ importKey }, { $setOnInsert: { customerName: name.trim(), mobileNumber: mobile.trim(), ...optional, ...(capacity === undefined ? {} : { requiredCapacityKW: capacity }), importKey, customerCode: newCustomerCode(), createdBy: actor(req).id } }, { upsert: true, new: true, runValidators: true, includeResultMetadata: true });
  const customer = result.value;
  if (!customer) throw new Error('Could not create customer');
  if (await ProcessCaseModel.exists({ customer: customer._id })) fail(409, 'A customer with this name and mobile number already exists');
  const item = new ProcessCaseModel({ customer: customer._id, customerSource: 'PROCESS', documents, history: [{ kind: 'STATUS', actor: actor(req).id, toStatus: 'ADMIN_REVIEW', remark: 'Customer created' }] });
  for (const person of assignees) {
    item.set(person.role === 'CP' ? 'assignedCP' : 'assignedRM', new Types.ObjectId(person.userId));
    item.history.push({ kind: 'ASSIGNMENT', actor: new Types.ObjectId(actor(req).id), actorName: actor(req).name, actorRole: actor(req).role, at: new Date(), before: { role: person.role, userName: 'Unassigned' }, after: { role: person.role, userId: person.userId, userName: person.name } });
    notifyCase(item, `Case assigned to ${PROCESS_ROLE_LABELS[person.role]}`, undefined, new Types.ObjectId(person.userId));
  }
  await item.save();
  res.status(201).json({ customer: { id: customer.id, customerName: customer.customerName, customerCode: customer.customerCode, mobileNumber: customer.mobileNumber }, caseId: item.id });
};

export const patchApiCasesByidCustomer: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH');
  const item = await getCase(req);
  if (item.customerSource !== 'PROCESS') fail(400, 'Management customers are read-only');
  const version = req.body?.expectedVersion;
  if (!Number.isSafeInteger(version) || version < 0) fail(400, 'Customer version is required');
  const customer = await ProcessCustomerModel.findById(item.customer);
  if (!customer) fail(404, 'Customer not found');
  if (customer.__v !== version) fail(409, 'Customer details changed. Reload and review them.');
  const fields = [['customerName',160],['mobileNumber',30],['siteAddress',1000],['district',120],['state',120],['email',254],['remark',1000]] as const;
  const next: Record<string, string | number> = {};
  for (const [field,max] of fields) {
    const value: unknown = req.body?.[field];
    if (typeof value !== 'string' || value.trim().length > max) fail(400, `Invalid ${field}`);
    next[field] = value.trim();
  }
  for (const field of ['systemType', 'phase', 'category', 'rate'] as const) {
    const value: unknown = req.body?.[field];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.trim().length > 120) fail(400, `Invalid ${field}`);
    const trimmed = value.trim();
    if (field === 'rate' && trimmed && (!/^\d{1,13}(?:\.\d{1,2})?$/.test(trimmed) || Number(trimmed) <= 0)) fail(400, 'System price must be positive with at most two decimal places');
    next[field] = trimmed;
  }
  if (!next.customerName || !normalizeMobile(next.mobileNumber as string)) fail(400, 'A valid customer name and mobile number are required');
  if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email as string)) fail(400, 'Invalid email');
  const capacity: unknown = req.body?.requiredCapacityKW;
  if (capacity !== null && (typeof capacity !== 'number' || !Number.isFinite(capacity) || capacity <= 0)) fail(400, 'Capacity must be a positive number');
  const previous = customer.toObject() as unknown as Record<string, unknown>;
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
  for (const field of [...fields.map(([name])=>name), ...(['systemType','phase','category','rate'] as const).filter(field => field in next), 'requiredCapacityKW']) {
    const value = field === 'requiredCapacityKW' ? capacity : next[field];
    if ((previous[field] ?? '') !== (value ?? '')) { before[field]=previous[field] ?? null; after[field]=value; }
  }
  if (!Object.keys(after).length) return res.json({ updated: false });
  if (item.adminReview?.customerVerified) { item.set('adminReview.customerVerified', false); await item.save(); }
  const importKey = customerImportKey(next.customerName as string, next.mobileNumber as string);
  try {
    const updated = await ProcessCustomerModel.findOneAndUpdate({ _id: customer._id, __v: version }, { $set: { ...next, ...(capacity === null ? {} : { requiredCapacityKW: capacity }), importKey }, ...(capacity === null ? { $unset: { requiredCapacityKW: 1 } } : {}), $inc: { __v: 1 }, $push: { editHistory: { actor: user.id, actorName: user.name, actorRole: user.role, at: new Date(), changedFields: Object.keys(after), before, after } } }, { new: true, runValidators: true });
    if (!updated) fail(409, 'Customer details changed. Reload and review them.');
  } catch (error) { if ((error as { code?: number }).code === 11000) fail(409, 'A customer with this name and mobile number already exists'); throw error; }
  res.json({ updated: true });
};
