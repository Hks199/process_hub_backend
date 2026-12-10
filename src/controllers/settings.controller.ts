import type { RequestHandler } from 'express';
import { ProcessSettingModel } from '../process/process-setting.model.js';
import { actor,fail,requireRole,text } from './api.shared.js';

export const getApiSettings: RequestHandler = async (_req, res) => { res.json(await ProcessSettingModel.find({key:{$nin:['material_names','material_units']}}).sort({ key: 1 }).lean()); };

export const putApiSettingsBykey: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD'); const key = text(req.params.key, 80);
  if (['material_names','material_units'].includes(key)) fail(400, 'Manage material names and units in Master data');
  if (!/^[a-z][a-z0-9_-]*$/.test(key) || !Array.isArray(req.body?.values) || req.body.values.length > 100 || req.body.values.some((v: unknown) => typeof v !== 'string' || !v.trim() || v.length > 120)) fail(400, 'Invalid setting');
  if (key === 'min_installation_photos' && (req.body.values.length !== 1 || !/^(?:[1-9]\d?|100)$/.test(req.body.values[0].trim()))) fail(400, 'Photo minimum must be one whole number from 1 to 100');
  const setting = await ProcessSettingModel.findOneAndUpdate({ key }, { $set: { values: req.body.values.map((v: string) => v.trim()), updatedBy: actor(req).id } }, { upsert: true, new: true, runValidators: true });
  res.json(setting);
};
