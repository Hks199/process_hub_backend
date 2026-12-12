import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { normalizeEmployeeId,normalizeMobile } from '../process/identity.js';
import { validNewPassword } from '../process/password.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { PROCESS_ROLES,type ProcessRole } from '../process/roles.js';
import { actor,fail,id,requireRole,text } from './api.shared.js';

export const getApiUsers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'BH', 'OH');
  const roles: ProcessRole[] = actor(req).role === 'AH' ? ['AE'] : ['BH', 'DISCOM'].includes(actor(req).role) ? ['BE'] : actor(req).role === 'OH' ? ['OE', 'VDR'] : [...PROCESS_ROLES];
  const fields = actor(req).role === 'MD' ? 'name email role isActive isRoot mobile employeeId' : 'name email role isActive isRoot';
  res.json(await ProcessUserModel.find({ role: { $in: roles }, ...(actor(req).role === 'MD' ? {} : { isActive: true }) }).select(fields).sort({ name: 1 }).lean());
};

export const postApiUsers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD');
  const name = text(req.body?.name, 160), email = text(req.body?.email, 254).toLowerCase(), role = text(req.body?.role, 20);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validNewPassword(req.body?.password) || !PROCESS_ROLES.includes(role as ProcessRole)) fail(400, 'Valid name, email, role and password of at least 12 characters and at most 72 UTF-8 bytes are required');
  const password = req.body.password.trim() as string;
  const identities = await identityFields(req.body ?? {});
  const user = await ProcessUserModel.create({ name, email, passwordHash: await bcrypt.hash(password, 12), role: role as ProcessRole, ...identities });
  res.status(201).json({ id: user.id, name, email, role, ...identities });
};

export const patchApiUsersByid: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD');
  const user = await ProcessUserModel.findById(id(req.params.id)).select('+tokenVersion');
  if (!user) fail(404, 'User not found');
  if (user.isRoot) fail(403, 'The root MD account cannot be changed here; use Profile to change its password');
  if (user.role === 'MD' && !await ProcessUserModel.exists({ role: 'MD', isRoot: true, isActive: true })) fail(403, 'Initialize the root MD account before changing other MD accounts');
  const identities = await identityFields(req.body ?? {});
  if (req.body?.mobile !== undefined) user.set('mobile', identities.mobile);
  if (req.body?.employeeId !== undefined) user.set('employeeId', identities.employeeId);
  if (req.body?.isActive !== undefined) {
    if (typeof req.body.isActive !== 'boolean' || user.id === actor(req).id && !req.body.isActive) fail(400, 'Invalid account status');
    user.isActive = req.body.isActive;
  }
  if (req.body?.role !== undefined) {
    if (!PROCESS_ROLES.includes(req.body.role) || user.id === actor(req).id && req.body.role !== 'MD') fail(400, 'Invalid role');
    user.role = req.body.role;
  }
  if (req.body?.password !== undefined) {
    if (!validNewPassword(req.body.password)) fail(400, 'Password must be at least 12 characters and at most 72 UTF-8 bytes');
    const password = req.body.password.trim() as string;
    user.passwordHash = await bcrypt.hash(password, 12);
    user.set('failedLoginAttempts', 0); user.set('lockedUntil', undefined);
  }
  user.tokenVersion += 1; await user.save();
  await ProcessSessionModel.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.json({ id: user.id, name: user.name, role: user.role, isActive: user.isActive });
};

export const postApiUsersByidUnlock: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD');
  const result = await ProcessUserModel.updateOne({ _id: id(req.params.id) }, { $set: { failedLoginAttempts: 0 }, $unset: { lockedUntil: 1 } });
  if (!result.matchedCount) fail(404, 'User not found');
  res.status(204).end();
};

async function identityFields(body: Record<string, unknown>): Promise<{ mobile?: string; employeeId?: string }> {
  const fields: { mobile?: string; employeeId?: string } = {};
  if (body.mobile !== undefined && body.mobile !== null && body.mobile !== '') {
    const mobile = normalizeMobile(body.mobile); if (!mobile) fail(400, 'Invalid mobile number'); fields.mobile = mobile;
  }
  if (body.employeeId !== undefined && body.employeeId !== null && body.employeeId !== '') {
    const employeeId = normalizeEmployeeId(body.employeeId); if (!employeeId || normalizeMobile(employeeId)) fail(400, 'Employee ID must be unique and contain letters, underscores or hyphens'); fields.employeeId = employeeId;
  }
  if (fields.mobile || fields.employeeId) {
    const indexes = await ProcessUserModel.collection.indexes();
    for (const [field, name] of [['mobile', 'unique_user_mobile'], ['employeeId', 'unique_user_employee_id']] as const) {
      if (fields[field] && !indexes.some(index => index.name === name && index.unique === true && index.key?.[field] === 1 && index.partialFilterExpression?.[field]?.$type === 'string')) fail(503, 'User identity indexes must be initialized');
    }
  }
  return fields;
}
