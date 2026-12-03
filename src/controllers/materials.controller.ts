import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { MasterDataModel } from '../models/master-data.model.js';
import { ProcessSettingModel } from '../process/process-setting.model.js';
import { actor,caseResponse,fail,getCase,notifyCase,requireRole,text } from './api.shared.js';

export const putApiCasesByidMaterials: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'OH'); const item = await getCase(req);
  if (!['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status)) fail(400, 'Materials cannot be edited at this stage');
  if (!Array.isArray(req.body?.materials) || !req.body.materials.length || req.body.materials.length > 100) fail(400, 'Provide between 1 and 100 materials');
  if (req.body.expectedVersion !== undefined && (!Number.isSafeInteger(req.body.expectedVersion) || req.body.expectedVersion < 0)) fail(400, 'Invalid expected version');
  if (req.body.expectedVersion !== undefined && req.body.expectedVersion !== (item.__v ?? 0)) fail(409, 'The case changed; reload and try again');
  const reason = text(req.body?.reason, 1000);
  if (['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status) && !reason) fail(400, 'A reason is required when changing materials after vendor handoff');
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
  const lists = await ProcessSettingModel.find({ key: { $in: ['material_names', 'material_units'] } }).lean();
  const masters = await MasterDataModel.find({ category: { $in: ['MATERIAL_NAME', 'MATERIAL_UNIT'] } }).select('category label isActive').lean();
  const names = [...(lists.find(list => list.key === 'material_names')?.values ?? []), ...masters.filter(m => m.category === 'MATERIAL_NAME' && m.isActive).map(m => m.label)];
  const units = [...(lists.find(list => list.key === 'material_units')?.values ?? []), ...masters.filter(m => m.category === 'MATERIAL_UNIT' && m.isActive).map(m => m.label)];
  const restrictNames = names.length > 0 || masters.some(m => m.category === 'MATERIAL_NAME');
  const restrictUnits = units.length > 0 || masters.some(m => m.category === 'MATERIAL_UNIT');
  if (materials.some((m: { name: string; unit: string }) => (restrictNames && !names.includes(m.name) && !item.materials.some(old => old.name === m.name)) || (restrictUnits && !units.includes(m.unit) && !item.materials.some(old => old.unit === m.unit)))) fail(400, 'Material name or unit is not in the configured list');
  const before = item.materials.toObject(); item.set('materials', materials);
  item.materialRevision = (item.materialRevision ?? 0) + 1;
  item.history.push({ kind: 'MATERIAL', actor: new Types.ObjectId(actor(req).id), actorName: actor(req).name, actorRole: actor(req).role, requestId: res.locals.requestId, at: new Date(), remark: reason, before, after: { revision: item.materialRevision, materials } });
  if (['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status) && item.assignedVendor) notifyCase(item, `Material requirements updated (revision ${item.materialRevision})`, undefined, item.assignedVendor);
  await item.save(); res.json(caseResponse(item, actor(req)));
};
