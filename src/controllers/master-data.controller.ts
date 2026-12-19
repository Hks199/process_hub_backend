import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { MASTER_CATEGORIES,MasterDataModel } from '../models/master-data.model.js';
import { migrateLegacyMaterialSettings } from '../services/material-master-migration.js';
import { actor,fail,id,requireRole } from './api.shared.js';

export const getApiMasterDataCategories: RequestHandler = (_req, res) => { res.json(MASTER_CATEGORIES); };

export const getApiMasterData: RequestHandler = async (req, res) => {
  const includeInactive = req.query.includeInactive === '1';
  if (includeInactive) requireRole(actor(req), 'MD', 'PC');
  const category = req.query.category;
  if (category !== undefined && (typeof category !== 'string' || !MASTER_CATEGORIES.includes(category as typeof MASTER_CATEGORIES[number]))) fail(400, 'Invalid master category');
  await migrateLegacyMaterialSettings();
  const filter = { ...(category ? { category: category as typeof MASTER_CATEGORIES[number] } : {}), ...(includeInactive ? {} : { isActive: true }) };
  res.json(await MasterDataModel.find(filter).select('-history').sort({ category: 1, sortOrder: 1, label: 1 }).limit(1000).lean());
};

export const postApiMasterData: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD');
  const body = req.body as Record<string, unknown>;
  if (!body || Object.keys(body).some(key => !['category', 'code', 'label', 'description', 'sortOrder', 'isActive', 'metadata'].includes(key))) fail(400, 'Invalid master data');
  const category = body.category, code = body.code;
  if (typeof category !== 'string' || !MASTER_CATEGORIES.includes(category as typeof MASTER_CATEGORIES[number]) || typeof code !== 'string' || !/^[A-Z][A-Z0-9_-]{0,59}$/.test(code)) fail(400, 'Invalid category or code');
  const values = masterValues(body, false);
  if (category === 'PANEL_CAPACITY' && !validPanelCapacity(values.label)) fail(400, 'Panel capacity must be a positive number');
  let indexes: Awaited<ReturnType<typeof MasterDataModel.collection.indexes>> = [];
  try { indexes = await MasterDataModel.collection.indexes(); } catch { /* collection/index not initialized */ }
  if (!indexes.some(index => index.name === 'unique_master_category_code' && index.unique && index.key?.category === 1 && index.key?.code === 1 && Object.keys(index.key).length === 2 && !index.sparse && !index.partialFilterExpression)) fail(503, 'Master data index is not initialized');
  const item = await MasterDataModel.create({ category: category as typeof MASTER_CATEGORIES[number], code, ...values, createdBy: user.id, updatedBy: user.id, history: [{ actor: user.id, requestId: res.locals.requestId, after: values }] });
  res.status(201).json(item);
};

export const patchApiMasterDataByid: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD');
  const body = req.body as Record<string, unknown>;
  if (!body || Object.keys(body).some(key => !['label', 'description', 'sortOrder', 'isActive', 'metadata', 'expectedVersion'].includes(key))) fail(400, 'Invalid master data');
  const values = masterValues(body, true);
  const item = await MasterDataModel.findById(id(req.params.id));
  if (!item) return fail(404, 'Master value not found');
  if (item.category === 'PANEL_CAPACITY' && values.label !== undefined && !validPanelCapacity(values.label)) fail(400, 'Panel capacity must be a positive number');
  if (body.expectedVersion !== undefined && (!Number.isInteger(body.expectedVersion) || body.expectedVersion !== item.__v)) fail(409, 'Master value changed; reload and retry');
  const before = { label: item.label, description: item.description, sortOrder: item.sortOrder, isActive: item.isActive, metadata: item.metadata };
  item.set(values); item.updatedBy = new Types.ObjectId(user.id);
  item.history.push({ actor: new Types.ObjectId(user.id), requestId: res.locals.requestId, before, after: values });
  await item.save(); res.json(item);
};

function masterValues(body: Record<string, unknown>, partial: boolean) {
  const fields = ['label', 'description', 'sortOrder', 'isActive', 'metadata'];
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const value = body[field];
    if (value === undefined) continue;
    if (field === 'label' || field === 'description') {
      const max = field === 'label' ? 120 : 500;
      if (typeof value !== 'string' || value.length > max || (field === 'label' && !value.trim())) fail(400, `Invalid ${field}`);
      result[field] = value.trim();
    } else if (field === 'sortOrder') {
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 100000) fail(400, 'Invalid sort order');
      result[field] = value;
    } else if (field === 'metadata') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 20 || Object.entries(value).some(([key, entry]) => !/^[a-zA-Z][a-zA-Z0-9_]{0,49}$/.test(key) || !['string', 'boolean', 'number'].includes(typeof entry) || (typeof entry === 'number' && !Number.isFinite(entry)) || (typeof entry === 'string' && entry.length > 200))) fail(400, 'Invalid metadata');
      result[field] = value;
    } else {
      if (typeof value !== 'boolean') fail(400, 'Invalid active state');
      result[field] = value;
    }
  }
  if (!partial && !result.label) fail(400, 'Label is required');
  if (partial && !Object.keys(result).length) fail(400, 'No changes provided');
  return result;
}

function validPanelCapacity(value: unknown): boolean { return typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0; }
