import type { RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { normalizeMobile } from '../process/identity.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { customerImportKey } from '../services/workbook.js';
import { actor,fail,requireRole,text } from './api.shared.js';

export const getApiCustomers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const query = text(req.query.q, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  res.json(await CustomerModel.find(query ? { $or: [{ customerName: { $regex: query, $options: 'i' } }, { customerCode: { $regex: query, $options: 'i' } }] } : {}).select('customerName customerCode mobileNumber siteAddress').limit(50).lean());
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
  await ProcessCustomerModel.createIndexes();
  const importKey = customerImportKey(name, mobile);
  const result = await ProcessCustomerModel.findOneAndUpdate({ importKey }, { $setOnInsert: { customerName: name.trim(), mobileNumber: mobile.trim(), ...optional, ...(capacity === undefined ? {} : { requiredCapacityKW: capacity }), importKey, customerCode: `PH-${randomUUID()}`, createdBy: actor(req).id } }, { upsert: true, new: true, runValidators: true, includeResultMetadata: true });
  const customer = result.value;
  if (!customer) throw new Error('Could not create customer');
  if (await ProcessCaseModel.exists({ customer: customer._id })) fail(409, 'A customer with this name and mobile number already exists');
  const item = await ProcessCaseModel.create({ customer: customer._id, customerSource: 'PROCESS', history: [{ kind: 'STATUS', actor: actor(req).id, toStatus: 'ADMIN_REVIEW', remark: 'Customer created' }] });
  res.status(201).json({ customer: { id: customer.id, customerName: customer.customerName, customerCode: customer.customerCode, mobileNumber: customer.mobileNumber }, caseId: item.id });
};
