import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { logger } from '../config/logger.js';
import { matchesFileSignature } from '../process/file-signature.js';
import { MalwareScanError, scanUpload } from '../services/malware-scan.js';
import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { validNewPassword } from '../process/password.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { actor,bucket,fail,id,s3,text } from './api.shared.js';

export const getApiMe: RequestHandler = (req, res) => { const { id, name, role } = actor(req); res.json({ id, name, role }); };

export const postApiLogout: RequestHandler = async (req, res) => { await ProcessSessionModel.updateOne({ _id: actor(req).sessionId, user: actor(req).id, revokedAt: null }, { $set: { revokedAt: new Date() } }); res.clearCookie('process_hub_session', { path: '/api' }); res.status(204).end(); };

export const postApiLogoutAll: RequestHandler = async (req, res) => {
  await ProcessUserModel.updateOne({ _id: actor(req).id }, { $inc: { tokenVersion: 1 } });
  await ProcessSessionModel.updateMany({ user: actor(req).id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.clearCookie('process_hub_session', { path: '/api' });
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
  res.clearCookie('process_hub_session', { path: '/api' });
  res.status(204).end();
};

const profileFields = { name: 160, jobTitle: 120, department: 120, location: 120, contactPhone: 40, bio: 1000 } as const;
function profileView(user: any) {
  return { name: user.name, email: user.email, mobile: user.mobile || '', employeeId: user.employeeId || '', role: user.role,
    jobTitle: user.jobTitle || '', department: user.department || '', location: user.location || '', contactPhone: user.contactPhone || '', bio: user.bio || '', photoAvailable: !!user.profilePhotoKey, createdAt: user.createdAt };
}
async function self(userId: string) {
  const user = await ProcessUserModel.findOne({ _id: userId, isActive: true }).select('+profilePhotoKey').lean();
  if (!user) return fail(404, 'Account not found');
  return user;
}
export const getProfile: RequestHandler = async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(profileView(await self(actor(req).id)));
};
export const updateProfile: RequestHandler = async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length || Object.keys(body).some(key => !Object.hasOwn(profileFields, key))) return fail(400, 'Invalid profile fields');
  const updates: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    const limit = profileFields[key as keyof typeof profileFields];
    if (typeof value !== 'string' || value.length > limit || (key === 'name' && !value.trim())) return fail(400, `Invalid ${key}`);
    updates[key] = value.trim();
  }
  const user = await ProcessUserModel.findOneAndUpdate({ _id: actor(req).id, isActive: true }, { $set: updates }, { new: true, runValidators: true }).select('+profilePhotoKey').lean();
  if (!user) return fail(404, 'Account not found');
  res.set('Cache-Control', 'private, no-store').json(profileView(user));
};
async function removePhoto(key?: string | null): Promise<boolean> {
  if (!key) return false;
  try { if (!bucket) throw new Error('Storage unavailable'); await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); return false; }
  catch { logger.error({ event: 'profile_photo_cleanup_failed' }, 'Could not remove a profile picture'); return true; }
}
export const getProfilePhoto: RequestHandler = async (req, res) => {
  const user = await self(actor(req).id);
  if (!user.profilePhotoKey) return fail(404, 'Profile picture not found');
  if (!bucket) return fail(503, 'File storage is not configured');
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: user.profilePhotoKey }));
  if (!object.Body || !['image/jpeg', 'image/png', 'image/webp'].includes(object.ContentType || '') || (object.ContentLength ?? 0) > 2 * 1024 * 1024) return fail(500, 'Profile picture is unavailable');
  const bytes = await object.Body.transformToByteArray();
  if (bytes.length > 2 * 1024 * 1024) return fail(500, 'Profile picture is unavailable');
  res.set('Cache-Control', 'private, no-store').json({ contentType: object.ContentType, data: Buffer.from(bytes).toString('base64') });
};
export const putProfilePhoto: RequestHandler = async (req, res) => {
  const type = req.get('content-type') || '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || !Buffer.isBuffer(req.body) || !req.body.length || req.body.length > 2 * 1024 * 1024 || !matchesFileSignature(req.body, type)) return fail(400, 'Choose a valid JPEG, PNG or WebP picture up to 2 MB');
  if (!bucket) return fail(503, 'File storage is not configured');
  await self(actor(req).id);
  try { await scanUpload(req.body); } catch (error) { if (error instanceof MalwareScanError && error.reason === 'INFECTED') return fail(422, 'File failed malware screening'); return fail(503, 'Malware scanner is unavailable'); }
  const key = `process-hub/profiles/${actor(req).id}/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: req.body, ContentType: type }));
  let previous;
  try { previous = await ProcessUserModel.findOneAndUpdate({ _id: actor(req).id, isActive: true }, { $set: { profilePhotoKey: key } }, { new: false }).select('+profilePhotoKey').lean(); if (!previous) return fail(404, 'Account not found'); }
  catch (error) { await removePhoto(key); throw error; }
  const cleanupPending = await removePhoto(previous.profilePhotoKey);
  res.json({ cleanupPending });
};
export const deleteProfilePhoto: RequestHandler = async (req, res) => {
  const previous = await ProcessUserModel.findOneAndUpdate({ _id: actor(req).id, isActive: true }, { $unset: { profilePhotoKey: 1 } }, { new: false }).select('+profilePhotoKey').lean();
  if (!previous) return fail(404, 'Account not found');
  res.json({ cleanupPending: await removePhoto(previous.profilePhotoKey) });
};

