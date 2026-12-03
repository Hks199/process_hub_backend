import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { validNewPassword } from '../process/password.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { actor,fail,id,text } from './api.shared.js';

export const getApiMe: RequestHandler = (req, res) => { const { id, name, role } = actor(req); res.json({ id, name, role }); };

export const postApiLogout: RequestHandler = async (req, res) => { await ProcessSessionModel.updateOne({ _id: actor(req).sessionId, user: actor(req).id, revokedAt: null }, { $set: { revokedAt: new Date() } }); res.status(204).end(); };

export const postApiLogoutAll: RequestHandler = async (req, res) => {
  await ProcessUserModel.updateOne({ _id: actor(req).id }, { $inc: { tokenVersion: 1 } });
  await ProcessSessionModel.updateMany({ user: actor(req).id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.status(204).end();
};

export const getApiSessions: RequestHandler = async (req, res) => {
  const sessions = await ProcessSessionModel.find({ user: actor(req).id, revokedAt: null, expiresAt: { $gt: new Date() } }).select('userAgent createdAt expiresAt').sort({ createdAt: -1 }).limit(50).lean();
  res.json(sessions.map(session => ({ ...session, current: session._id.toString() === actor(req).sessionId })));
};

export const deleteApiSessionsBysessionId: RequestHandler = async (req, res) => {
  const result = await ProcessSessionModel.updateOne({ _id: id(req.params.sessionId), user: actor(req).id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (!result.matchedCount) fail(404, 'Session not found');
  res.status(204).end();
};

export const postApiAuthChangePassword: RequestHandler = async (req, res) => {
  const current = text(req.body?.currentPassword, 256);
  if (!current || Buffer.byteLength(current, 'utf8') > 72 || !validNewPassword(req.body?.newPassword)) fail(400, 'A current password and a valid new password are required');
  const user = await ProcessUserModel.findById(actor(req).id).select('+passwordHash +tokenVersion');
  if (!user || !await bcrypt.compare(current, user.passwordHash)) fail(403, 'Current password is incorrect');
  if (await bcrypt.compare(req.body.newPassword.trim(), user.passwordHash)) fail(400, 'Choose a different password');
  const passwordHash = await bcrypt.hash(req.body.newPassword.trim(), 12);
  const changed = await ProcessUserModel.updateOne({ _id: user._id, passwordHash: user.passwordHash, tokenVersion: user.tokenVersion, isActive: true }, { $set: { passwordHash }, $inc: { tokenVersion: 1 } });
  if (changed.modifiedCount !== 1) fail(409, 'Account changed; sign in again');
  await ProcessSessionModel.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.status(204).end();
};
