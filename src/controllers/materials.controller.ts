import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { MasterDataModel } from '../models/master-data.model.js';
import { migrateLegacyMaterialSettings } from '../services/material-master-migration.js';
import { actor,caseResponse,fail,getCase,notifyCase,requireRole,text } from './api.shared.js';

export const putApiCasesByidDispatchReview: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'AOH', 'MD'); const item = await getCase(req);
  if (item.status !== 'DISBURSEMENT_DONE') fail(400, 'Dispatch review is available after disbursement');
  if (!Number.isSafeInteger(req.body?.expectedVersion) || req.body.expectedVersion !== (item.__v ?? 0)) fail(409, 'The case changed; reload and review it');
  const solar = req.body?.solar;
  const fields = ['requiredCapacityKW', 'panelBrand', 'panelQuantity', 'panelCapacity', 'panelTechnology', 'batteryInverter', 'directInverter', 'systemType', 'phase'] as const;
  if (!solar || typeof solar !== 'object' || Array.isArray(solar) || Object.keys(solar).some(key => !fields.includes(key as typeof fields[number]))) fail(400, 'Invalid solar system fields');
  const values: Record<string, string> = {};
  for (const field of fields) { const value = solar[field] ?? ''; if (typeof value !== 'string' || value.trim().length > 120) fail(400, `Invalid ${field}`); values[field] = value.trim(); }
  if (values.panelQuantity && !/^[1-9]\d{0,8}$/.test(values.panelQuantity)) fail(400, 'Panel quantity must be a positive whole number');
  if (values.requiredCapacityKW && (!/^\d+(?:\.\d+)?$/.test(values.requiredCapacityKW) || Number(values.requiredCapacityKW) <= 0)) fail(400, 'System capacity must be positive');
  if (values.panelCapacity && (!/^\d+(?:\.\d+)?$/.test(values.panelCapacity) || Number(values.panelCapacity) <= 0)) fail(400, 'Panel capacity must be positive');
  for (const field of ['batteryInverter', 'directInverter']) if (values[field] && !['Yes', 'No'].includes(values[field])) fail(400, `Invalid ${field}`);
  const customerVerified = req.body?.customerVerified, vendorVerified = req.body?.vendorVerified;
  if (!['', 'YES', 'NO'].includes(customerVerified) || !['', 'YES', 'NO'].includes(vendorVerified)) fail(400, 'Choose yes or no for each verification');
  if (typeof req.body?.conversationNotes !== 'string' || req.body.conversationNotes.trim().length > 1000) fail(400, 'Invalid conversation notes');
  const before = item.dispatchReview ? { solar: item.dispatchReview.solar, customerVerified: item.dispatchReview.customerVerified, vendorVerified: item.dispatchReview.vendorVerified } : undefined;
  item.set('dispatchReview', { solar: values, customerVerified, vendorVerified, conversationNotes: req.body.conversationNotes.trim(), updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() });
  item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: 'Dispatch review updated', before, after: { solar: values, customerVerified, vendorVerified } });
  if (customerVerified === 'YES' && vendorVerified === 'YES') notifyCase(item, user.role === 'AOH' ? 'Assistant Operation Head completed the dispatch review' : 'Managing Director completed the dispatch review', 'OH');
  await item.save(); res.json(caseResponse(item, user));
};

export const putApiCasesByidMaterials: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'OH'); const item = await getCase(req);
  if (!['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status)) fail(400, 'Materials cannot be edited at this stage');
  if (!Array.isArray(req.body?.materials) || !req.body.materials.length || req.body.materials.length > 100) fail(400, 'Provide between 1 and 100 materials');
  if (req.body.expectedVersion !== undefined && (!Number.isSafeInteger(req.body.expectedVersion) || req.body.expectedVersion < 0)) fail(400, 'Invalid expected version');
  if (req.body.expectedVersion !== undefined && req.body.expectedVersion !== (item.__v ?? 0)) fail(409, 'The case changed; reload and try again');
  const reason = text(req.body?.reason, 1000);
  if (!reason) fail(400, 'A remark is required when adding or changing materials');
  const materials = req.body.materials.map((m: unknown) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return fail(400, 'Invalid material');
    const entry = m as Record<string, unknown>;
    if (Object.keys(entry).some(key => !['name', 'quantity', 'unit', 'specification', 'brand', 'remarks'].includes(key))) fail(400, 'Invalid material fields');
    for (const [field, max] of [['name', 120], ['unit', 30], ['specification', 300], ['brand', 120], ['remarks', 500]] as const) {
      if (entry[field] !== undefined && (typeof entry[field] !== 'string' || entry[field].trim().length > max)) fail(400, `Invalid material ${field}`);
    }
    return { name: text(entry.name, 120), quantity: typeof entry.quantity === 'number' ? entry.quantity : Number.NaN, unit: text(entry.unit, 30), specification: text(entry.specification, 300), brand: text(entry.brand, 120), remarks: text(entry.remarks, 500) };
  });
  if (materials.some((m: { name: string; quantity: number }) => !m.name || !Number.isFinite(m.quantity) || m.quantity <= 0)) fail(400, 'Valid material names and quantities are required');
  await migrateLegacyMaterialSettings();
  const masters = await MasterDataModel.find({ category: { $in: ['MATERIAL_NAME', 'MATERIAL_UNIT'] } }).select('category label isActive').lean();
  const names = masters.filter(m => m.category === 'MATERIAL_NAME' && m.isActive).map(m => m.label);
  const units = masters.filter(m => m.category === 'MATERIAL_UNIT' && m.isActive).map(m => m.label);
  const restrictNames = names.length > 0 || masters.some(m => m.category === 'MATERIAL_NAME');
  const restrictUnits = units.length > 0 || masters.some(m => m.category === 'MATERIAL_UNIT');
  if (materials.some((m: { name: string; unit: string }) => (restrictNames && !names.includes(m.name) && !item.materials.some(old => old.name === m.name)) || (restrictUnits && !units.includes(m.unit) && !item.materials.some(old => old.unit === m.unit)))) fail(400, 'Material name or unit is not in the configured list');
  const before = item.materials.toObject(); item.set('materials', materials);
  item.materialRevision = (item.materialRevision ?? 0) + 1;
  item.history.push({ kind: 'MATERIAL', actor: new Types.ObjectId(actor(req).id), actorName: actor(req).name, actorRole: actor(req).role, requestId: res.locals.requestId, at: new Date(), remark: reason, before, after: { revision: item.materialRevision, materials } });
  if (['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status) && item.assignedVendor) notifyCase(item, `Material requirements updated (revision ${item.materialRevision})`, undefined, item.assignedVendor);
  await item.save(); res.json(caseResponse(item, actor(req)));
};
