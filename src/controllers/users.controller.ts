import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { matchesFileSignature } from '../process/file-signature.js';
import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { normalizeEmployeeId,normalizeMobile } from '../process/identity.js';
import { validNewPassword } from '../process/password.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { PROCESS_ROLES,canonicalRole,isSelectableRole,type ProcessRole } from '../process/roles.js';
import { actor,bucket,fail,id,requireRole,s3,text } from './api.shared.js';

export const getApiUsers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'BH', 'OH');
  const roles: ProcessRole[] = actor(req).role === 'AH' ? ['AE', 'CP', 'RM'] : ['BH', 'ABDH', 'DISCOM'].includes(actor(req).role) ? ['BE', 'ABDH', 'CP'] : ['OH', 'AOH'].includes(actor(req).role) ? ['OE', 'VDR', 'AOH'] : [...PROCESS_ROLES];
  const fields = actor(req).role === 'MD' ? 'name email role isActive isRoot mobile employeeId' : 'name email role isActive isRoot';
  const people = await ProcessUserModel.find({ role: { $in: roles }, ...(actor(req).role === 'MD' ? {} : { isActive: true }) }).select(fields).sort({ name: 1 }).lean();
  res.json(people.map(person => ({ ...person, role: canonicalRole(person.role) })));
};

function accountConflict(error: unknown): never {
  const duplicate = error as { code?: number; keyPattern?: Record<string, unknown> };
  if (duplicate?.code === 11000) {
    if (duplicate.keyPattern?.email) return fail(409, 'This email address is already used by another team account. Use a different email or manage the existing account.');
    if (duplicate.keyPattern?.mobile) return fail(409, 'This mobile number is already used by another team account. Use a different number or manage the existing account.');
    if (duplicate.keyPattern?.employeeId) return fail(409, 'This user ID is already used by another team account. Use a different user ID or manage the existing account.');
    return fail(409, 'This account conflicts with an existing record. Check the team directory before trying again.');
  }
  throw error;
}

export const postApiUsers: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD');
  const name = text(req.body?.name, 160), email = text(req.body?.email, 254).toLowerCase(), role = text(req.body?.role, 20);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validNewPassword(req.body?.password) || !isSelectableRole(role)) fail(400, 'Valid name, email, role and password of at least 12 characters and at most 72 UTF-8 bytes are required');
  const password = req.body.password.trim() as string;
  const identities = await identityFields(req.body ?? {});
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await ProcessUserModel.create({ name, email, passwordHash, role: role as ProcessRole, ...identities }).catch(accountConflict);
  res.status(201).json({ id: user.id, name, email, role, ...identities });
};

export const patchApiUsersByid: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD');
  const user = await ProcessUserModel.findById(id(req.params.id)).select('+tokenVersion');
  if (!user) fail(404, 'User not found');
  if (user.role === 'CUSTOMER' && (req.body?.role !== undefined || req.body?.employeeId !== undefined || req.body?.mobile !== undefined)) fail(403, 'Customer account identity and role are managed from the customer record');
  if (user.isRoot) fail(403, 'The root MD account cannot be changed here; use Profile to change its password');
  if (user.role === 'MD' && !await ProcessUserModel.exists({ role: 'MD', isRoot: true, isActive: true })) fail(403, 'Initialize the root MD account before changing other MD accounts');
  if (req.body?.name !== undefined || req.body?.email !== undefined) {
    if (!['CP', 'RM'].includes(user.role)) fail(400, 'Profile editing is available for Channel Partners and Relationship Managers');
    if (req.body.name !== undefined) {
      if (typeof req.body.name !== 'string' || !req.body.name.trim() || req.body.name.trim().length > 160) fail(400, 'Enter a valid name');
      user.name = req.body.name.trim();
    }
    if (req.body.email !== undefined) {
      if (typeof req.body.email !== 'string') fail(400, 'Enter a valid email address');
      const email = req.body.email.trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address');
      user.email = email;
    }
  }
  const identities = await identityFields(req.body ?? {});
  if (req.body?.mobile !== undefined) user.set('mobile', identities.mobile);
  if (req.body?.employeeId !== undefined) user.set('employeeId', identities.employeeId);
  if (req.body?.isActive !== undefined) {
    if (typeof req.body.isActive !== 'boolean' || user.id === actor(req).id && !req.body.isActive) fail(400, 'Invalid account status');
    user.isActive = req.body.isActive;
  }
  if (req.body?.role !== undefined) {
    if (!isSelectableRole(req.body.role) || user.id === actor(req).id && req.body.role !== 'MD') fail(400, 'Invalid role');
    user.role = req.body.role;
  }
  if (req.body?.password !== undefined) {
    if (!validNewPassword(req.body.password)) fail(400, 'Password must be at least 12 characters and at most 72 UTF-8 bytes');
    const password = req.body.password.trim() as string;
    user.passwordHash = await bcrypt.hash(password, 12);
    if (user.role === 'CUSTOMER') user.mustChangePassword = true;
    user.set('failedLoginAttempts', 0); user.set('lockedUntil', undefined);
  }
  user.tokenVersion += 1; await user.save().catch(accountConflict);
  await ProcessSessionModel.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  res.json({ id: user.id, name: user.name, role: canonicalRole(user.role), isActive: user.isActive });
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

const identityKinds = ['AADHAAR', 'PAN', 'OTHER'] as const;
function identityKind(value: unknown): typeof identityKinds[number] {
  const kind = text(value, 20);
  if (!identityKinds.includes(kind as typeof identityKinds[number])) return fail(400, 'Invalid document type');
  return kind as typeof identityKinds[number];
}
async function identityUser(req: Parameters<RequestHandler>[0]) {
  requireRole(actor(req), 'MD');
  const user = await ProcessUserModel.findOne({ _id: id(req.params.id), role: { $in: ['CP', 'RM'] } }).select('+identityDocuments +identityDetailsKey');
  if (!user) return fail(404, 'Partner or relationship manager not found');
  return user;
}
export const getIdentityDocuments: RequestHandler = async (req, res) => {
  const user = await identityUser(req);
  res.json(user.identityDocuments.map(doc => ({ kind: doc.kind, fileName: doc.fileName, contentType: doc.contentType, uploadedAt: doc.uploadedAt })));
};
export const getIdentityDocument: RequestHandler = async (req, res) => {
  const user = await identityUser(req), kind = identityKind(req.params.kind);
  const doc = user.identityDocuments.find(item => item.kind === kind);
  if (!doc) return fail(404, 'Document not found');
  if (!bucket) return fail(503, 'File storage is not configured');
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: doc.key }));
  if (!object.Body || (object.ContentLength ?? 0) > 10 * 1024 * 1024) return fail(500, 'Document is unavailable');
  const data = Buffer.from(await object.Body.transformToByteArray());
  if (data.length > 10 * 1024 * 1024) return fail(500, 'Document is unavailable');
  res.set({ 'Cache-Control': 'private, no-store', 'Content-Type': doc.contentType, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' }).send(data);
};
export const putIdentityDocument: RequestHandler = async (req, res) => {
  const user = await identityUser(req), kind = identityKind(req.params.kind), type = req.get('content-type') || '';
  if (!['application/pdf','image/jpeg','image/png','image/webp'].includes(type) || !Buffer.isBuffer(req.body) || !req.body.length || req.body.length > 10 * 1024 * 1024 || !matchesFileSignature(req.body, type)) return fail(400, 'Choose a valid PDF, JPEG, PNG or WebP file up to 10 MB');
  if (!bucket) return fail(503, 'File storage is not configured');
  const fileName = text(req.query.fileName, 160) || `${kind} document`;
  const key = `process-hub/user-documents/${user.id}/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: req.body, ContentType: type, CacheControl: 'private, no-store', ServerSideEncryption: 'AES256', IfNoneMatch: '*' }));
  const previous = user.identityDocuments.find(doc => doc.kind === kind);
  const oldKey = previous?.key;
  user.set('identityDocuments', [...user.identityDocuments.filter(doc => doc.kind !== kind), { kind, key, contentType: type, fileName, uploadedBy: actor(req).id, uploadedAt: new Date() }]);
  try { await user.save(); } catch (error) { try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); } catch {} throw error; }
  let cleanupPending = false;
  if (oldKey) { try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: oldKey })); } catch { cleanupPending = true; } }
  res.json({ kind, fileName, cleanupPending });
};

async function readIdentityDetails(key?: string | null) {
  if (!key) return { aadhaar: '', pan: '' };
  if (!bucket) return fail(503, 'File storage is not configured');
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!object.Body || (object.ContentLength ?? 0) > 1024) return fail(500, 'Identity details are unavailable');
  const bytes = Buffer.from(await object.Body.transformToByteArray());
  if (bytes.length > 1024) return fail(500, 'Identity details are unavailable');
  const data = JSON.parse(bytes.toString('utf8')) as { aadhaar?: string; pan?: string };
  return { aadhaar: data.aadhaar || '', pan: data.pan || '' };
}
const maskIdentity = (data: { aadhaar: string; pan: string }) => ({ aadhaar: data.aadhaar ? `XXXXXXXX${data.aadhaar.slice(-4)}` : '', pan: data.pan ? `XXXXXX${data.pan.slice(-4)}` : '' });
export const getIdentityDetails: RequestHandler = async (req, res) => {
  const user = await identityUser(req);
  res.set('Cache-Control', 'private, no-store').json(maskIdentity(await readIdentityDetails(user.identityDetailsKey)));
};
export const putIdentityDetails: RequestHandler = async (req, res) => {
  const user = await identityUser(req);
  const aadhaarInput = req.body?.aadhaar, panInput = req.body?.pan;
  if ((aadhaarInput !== undefined && typeof aadhaarInput !== 'string') || (panInput !== undefined && typeof panInput !== 'string')) fail(400, 'Invalid identity details');
  const aadhaar = typeof aadhaarInput === 'string' ? aadhaarInput.trim().replace(/[ -]/g, '') : '';
  const pan = typeof panInput === 'string' ? panInput.trim().toUpperCase() : '';
  if (aadhaar && !/^\d{12}$/.test(aadhaar)) fail(400, 'Aadhaar number must contain 12 digits');
  if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) fail(400, 'Enter a valid PAN number');
  if (!aadhaar && !pan) fail(400, 'Enter an Aadhaar or PAN number');
  if (!bucket) return fail(503, 'File storage is not configured');
  const previous = await readIdentityDetails(user.identityDetailsKey);
  const next = { aadhaar: aadhaar || previous.aadhaar, pan: pan || previous.pan };
  const key = `process-hub/user-identity/${user.id}/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: Buffer.from(JSON.stringify(next)), ContentType: 'application/json', CacheControl: 'private, no-store', ServerSideEncryption: 'AES256', IfNoneMatch: '*' }));
  const oldKey = user.identityDetailsKey; user.identityDetailsKey = key;
  try { await user.save(); } catch (error) { try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); } catch {} throw error; }
  let cleanupPending = false;
  if (oldKey) { try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: oldKey })); } catch { cleanupPending = true; } }
  res.set('Cache-Control', 'private, no-store').json({ ...maskIdentity(next), cleanupPending });
};
