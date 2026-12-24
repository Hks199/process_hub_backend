import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { Types } from 'mongoose';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { InstallerSession } from '../process/installer-session.model.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessSettingModel } from '../process/process-setting.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { CustomerModel } from '../models/customer.model.js';
import { actor, bucket, fail, getCase, id, notifyTransition, s3 } from './api.shared.js';

let indexReady: Promise<unknown> | undefined;
function ensureIndex() { return indexReady ??= InstallerSession.createIndexes().catch(error => { indexReady = undefined; throw error; }); }
const permitted = ['MATERIAL_UNLOADED', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_HOLD'];
function staff(req: Request) { const user = actor(req); if (!['OH', 'AOH', 'MD'].includes(user.role)) fail(403, 'Only the operations team can manage installer links'); return user; }
async function minimum() {
  const setting = await ProcessSettingModel.findOne({ key: 'min_installation_photos' }).lean();
  if (!setting) return 20;
  if (setting.values.length !== 1 || !/^(?:[1-9]\d?|100)$/.test(setting.values[0] ?? '')) fail(503, 'Installation photo settings are invalid');
  return Number(setting.values[0]);
}
async function session(req: Request) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') ?? '')?.[1];
  if (!token) fail(401, 'This installation link is invalid');
  const hash = createHash('sha256').update(token).digest('hex');
  const record = await InstallerSession.findOne({ tokenHash: hash, state: 'OPEN', expiresAt: { $gt: new Date() } });
  if (!record) fail(401, 'This installation link has expired or has already been submitted');
  const item = await ProcessCaseModel.findById(record.caseId);
  if (!item || !permitted.includes(item.status)) fail(409, 'This case is no longer accepting installation evidence');
  return { record, item };
}
function summary(record: Awaited<ReturnType<typeof session>>['record']) {
  return { state: record.state, expiresAt: record.expiresAt, submittedAt: record.submittedAt, files: record.files.map(f => ({ id: f._id, kind: f.kind, size: f.size })) };
}
export const createLink: RequestHandler = async (req, res) => {
  const user = staff(req), item = await getCase(req);
  if (!permitted.includes(item.status)) fail(400, 'A link can be created after material is unloaded');
  if (await InstallerSession.exists({ caseId: item._id, state: 'SUBMITTED' })) fail(409, 'Review the submitted installation first');
  await ensureIndex();
  await InstallerSession.updateMany({ caseId: item._id, state: 'OPEN', active: true }, { $set: { state: 'REVOKED', active: false }, $inc: { __v: 1 } });
  const token = randomBytes(32).toString('base64url');
  const record = await InstallerSession.create({ caseId: item._id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 7 * 86400000), issuedBy: user.id, issuedByName: user.name, issuedByRole: user.role });
  res.status(201).json({ token, expiresAt: record.expiresAt });
};
export const getPublic: RequestHandler = async (req, res) => {
  const { record, item } = await session(req);
  const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('customerName').lean() : await CustomerModel.findById(item.customer).select('customerName').lean();
  res.json({ customerName: customer?.customerName ?? 'Customer', minimumPhotos: await minimum(), ...summary(record) });
};
export const upload: RequestHandler = async (req, res) => {
  const { record } = await session(req); const data: unknown = req.body; const type = req.get('content-type') ?? '';
  const image = type === 'image/jpeg' && Buffer.isBuffer(data) && data.subarray(0, 3).equals(Buffer.from([255,216,255])) || type === 'image/png' && Buffer.isBuffer(data) && data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || type === 'image/webp' && Buffer.isBuffer(data) && data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP';
  const video = ['video/mp4','video/quicktime'].includes(type) && Buffer.isBuffer(data) && data.toString('ascii',4,8) === 'ftyp';
  if (!Buffer.isBuffer(data) || (!image && !video) || data.length === 0 || data.length > (image ? 10 : 50) * 1024 * 1024) fail(400, 'Choose a valid image (up to 10 MB) or MP4/MOV video (up to 50 MB)');
  if (record.files.length >= 103 || record.files.filter(f => f.kind === (image ? 'PHOTO' : 'VIDEO')).length >= (image ? 100 : 3)) fail(400, 'Upload limit reached');
  if (!bucket) fail(503, 'File storage is not configured');
  const key = `process-hub/${record.caseId}/installation/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentType: type, ContentDisposition: 'inline', CacheControl: 'private, no-store', IfNoneMatch: '*' }));
  try { record.files.push({ key, kind: image ? 'PHOTO' : 'VIDEO', contentType: type, size: data.length }); await record.save(); }
  catch (error) { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined); throw error; }
  res.status(201).json(summary(record));
};
export const submit: RequestHandler = async (req, res) => {
  const { record, item } = await session(req); const required = await minimum();
  if (record.files.filter(f => f.kind === 'PHOTO').length < required || !record.files.some(f => f.kind === 'VIDEO')) fail(400, `Upload at least ${required} photos and one video`);
  record.state = 'SUBMITTED'; record.submittedAt = new Date(); await record.save();
  item.notifications.push({ targetRole: 'OH', message: 'Installation evidence submitted for verification', createdAt: new Date(), readBy: [] });
  item.history.push({ kind: 'NOTE', actor: record.issuedBy, actorName: record.issuedByName, actorRole: record.issuedByRole, remark: 'Installer submitted installation evidence using the issued link', at: new Date() });
  try { await item.save(); } catch (error) { await InstallerSession.updateOne({ _id: record._id, state: 'SUBMITTED' }, { $set: { state: 'OPEN' }, $unset: { submittedAt: 1 }, $inc: { __v: 1 } }); throw error; }
  res.json({ submitted: true });
};
export const getReview: RequestHandler = async (req, res) => {
  staff(req); const item = await getCase(req);
  const record = await InstallerSession.findOne({ caseId: item._id, state: { $in: ['SUBMITTED','APPROVED'] } }).sort({ createdAt: -1 });
  res.json(record ? summary(record) : null);
};
export const getFile: RequestHandler = async (req, res) => {
  staff(req); const item = await getCase(req); const fileId = id(req.params.fileId);
  const record = await InstallerSession.findOne({ caseId: item._id, state: { $in: ['SUBMITTED','APPROVED'] }, 'files._id': fileId });
  const file = record?.files.find(f => f._id.toString() === fileId);
  if (!file) fail(404, 'Installation file not found');
  if (!bucket) fail(503, 'File storage is not configured');
  res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: file.key }), { expiresIn: 300 }) });
};
export const verify: RequestHandler = async (req, res) => {
  const user = staff(req), item = await getCase(req);
  if (!permitted.includes(item.status)) fail(409, 'The case is no longer awaiting installation verification');
  const record = await InstallerSession.findOne({ caseId: item._id, state: 'SUBMITTED' }).sort({ createdAt: -1 });
  if (!record) fail(400, 'No installation evidence has been submitted');
  const required = await minimum();
  if (record.files.filter(f => f.kind === 'PHOTO').length < required || !record.files.some(f => f.kind === 'VIDEO')) fail(400, `At least ${required} photos and one video are required`);
  const from = item.status; item.status = 'INSTALLATION_DONE';
  item.history.push({ kind: 'STATUS', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, fromStatus: from, toStatus: 'INSTALLATION_DONE', remark: 'Installation evidence verified', at: new Date() });
  notifyTransition(item, 'INSTALLATION_DONE', from); await item.save();
  record.state = 'APPROVED'; record.active = false; record.reviewedAt = new Date(); record.reviewedBy = new Types.ObjectId(user.id); await record.save();
  res.json({ verified: true });
};

export const reject: RequestHandler = async (req, res) => {
  const user = staff(req), item = await getCase(req);
  if (!permitted.includes(item.status)) fail(409, 'The case is no longer awaiting installation verification');
  const remark = typeof req.body?.remark === 'string' ? req.body.remark.trim().slice(0, 1000) : '';
  if (!remark) fail(400, 'Enter a reason before requesting new evidence');
  const record = await InstallerSession.findOne({ caseId: item._id, state: 'SUBMITTED', active: true });
  if (!record) fail(400, 'No installation evidence is awaiting review');
  item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, remark: `Installation evidence returned: ${remark}`, at: new Date() });
  await item.save();
  record.state = 'REVOKED'; record.active = false; record.reviewedAt = new Date(); record.reviewedBy = new Types.ObjectId(user.id); await record.save();
  res.json({ returned: true });
};
