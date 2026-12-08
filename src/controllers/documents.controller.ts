import { DeleteObjectCommand,GetObjectCommand,HeadObjectCommand,PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { createHash,randomUUID } from 'node:crypto';
import { logger } from '../config/logger.js';
import { CustomerDocumentModel } from '../models/customer-document.model.js';
import { matchesFileSignature } from '../process/file-signature.js';
import { MalwareScanError,scanUpload } from '../services/malware-scan.js';
import { DOCUMENT_TYPES,googleDriveLink } from '../services/workbook.js';
import { Actor,actor,bucket,fail,getCase,id,requireRole,s3,text } from './api.shared.js';

export const getApiCasesByidDocuments: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'AE', 'BH', 'BE');
  const item = await getCase(req);
  const management = item.customerSource === 'MANAGEMENT' ? await CustomerDocumentModel.find({ customer: item.customer }).select('documentType fileName mimeType verificationStatus uploadedAt').lean() : [];
  const decisions = new Map((item.adminReview?.documentReviews ?? []).map(review => [review.document.toString(), review.decision]));
  res.json([...management.map(d => ({ ...d, verificationStatus: decisions.get(d._id.toString()) ?? 'PENDING' })), ...item.documents.map(d => ({ _id: d._id, documentType: d.documentType, fileName: d.fileName, mimeType: d.mimeType, verificationStatus: d.documentType === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' ? (item.bankApprovalReview?.document?.toString() === d._id.toString() ? item.bankApprovalReview?.decision ?? 'PENDING' : 'PENDING') : decisions.get(d._id.toString()) ?? 'PENDING', uploadedAt: d.updatedAt, source: d.source }))]);
};

export const getApiCasesByidDocumentsBydocumentId: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'AE', 'BH', 'BE');
  const item = await getCase(req);
  const documentId = id(req.params.documentId);
  const own = item.documents.find(d => d._id.toString() === documentId);
  if (own) {
    if (own.source === 'LINK') return res.json({ url: googleDriveLink(own.url) });
    if (!bucket || !own.key) return fail(503, 'File storage is not configured');
    return res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: own.key }), { expiresIn: 300 }) });
  }
  const document = item.customerSource === 'MANAGEMENT' ? await CustomerDocumentModel.findOne({ _id: documentId, customer: item.customer }).select('s3Key') : null;
  const documentBucket = process.env.CUSTOMER_DOCUMENT_S3_BUCKET;
  if (!document) fail(404, 'Document not found');
  if (!documentBucket || !process.env.AWS_REGION) fail(503, 'Customer document storage is not configured');
  res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: documentBucket, Key: document.s3Key }), { expiresIn: 300 }) });
};

export const putApiCasesByidDocumentsBytypeLink: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH', 'AE');
  const item = await getCase(req), type = documentType(req.params.type);
  if (type === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION') fail(400, 'Upload a PDF for the digital approval letter and quotation');
  let url: string; try { url = googleDriveLink(req.body?.url); } catch (error) { return fail(400, (error as Error).message); }
  res.json(await replaceDocument(item, user, type, { source: 'LINK', url, fileName: type }));
};

export const putApiCasesByidDocumentsBytypeContent: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH', 'AE');
  const item = await getCase(req), type = documentType(req.params.type), mimeType = req.get('content-type') ?? '', data = req.body;
  if (type === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' && (!['LOGIN_DONE', 'NAME_MODIFICATION_DONE', 'BANK_LOAN', 'BANK_LOAN_DONE'].includes(item.status) || mimeType !== 'application/pdf')) fail(400, 'Upload a PDF before or at Online Bank Loan Form Filled');
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  if (!Buffer.isBuffer(data) || !data.length) fail(400, 'A file is required');
  if (!matchesFileSignature(data, mimeType)) fail(400, 'File content does not match its declared type');
  await requireCleanUpload(data);
  const key = `process-hub/${item.id}/documents/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentType: mimeType, Metadata: { sha256: createHash('sha256').update(data).digest('hex'), scan: 'clean' }, IfNoneMatch: '*' }));
  try { res.json(await replaceDocument(item, user, type, { source: 'S3', key, fileName: type, mimeType, scanStatus: 'CLEAN' })); }
  catch (error) { try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); } catch { logger.error({ event: 'document_cleanup_failed' }, 'Could not remove an incomplete upload'); } throw error; }
};

export const getApiCasesByidUploadsPending: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'OE', 'VDR', 'MD', 'PC');
  const item = await getCase(req);
  res.json(item.pendingUploads.filter(upload => upload.uploadedBy.toString() === user.id && !!upload.uploadedAt && !!upload.sha256 && upload.scanStatus === 'CLEAN' && (user.role === 'MD' || user.role === 'PC' || user.role === 'OE' && upload.kind === 'INSTALLATION_PHOTO' || user.role === 'VDR' && upload.kind === 'DCR_CERTIFICATE')).map(upload => ({ uploadId: upload._id, key: upload.key, kind: upload.kind, category: upload.category, contentType: upload.contentType, uploadedAt: upload.uploadedAt })));
};

export const postApiCasesByidUploads: RequestHandler = async (req, res) => {
  const user = actor(req), item = await getCase(req), kind = text(req.body?.kind, 40), contentType = text(req.body?.contentType, 100);
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  if (!['image/jpeg', 'image/png', 'image/webp', ...(kind === 'DCR_CERTIFICATE' ? ['application/pdf'] : [])].includes(contentType)) fail(400, 'Unsupported file type');
  if (kind === 'INSTALLATION_PHOTO') { requireRole(user, 'OE', 'MD', 'PC'); if (!['MATERIAL_DISPATCHED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS'].includes(item.status)) fail(400, 'Upload is unavailable at this stage'); }
  else if (kind === 'DCR_CERTIFICATE') { requireRole(user, 'VDR', 'MD', 'PC'); if (item.status !== 'INSTALLATION_DONE') fail(400, 'Upload is unavailable at this stage'); }
  else fail(400, 'Invalid document type');
  const category = kind === 'INSTALLATION_PHOTO' ? text(req.body?.category, 30) || 'OTHER' : undefined;
  if (category && !installationCategories.includes(category as typeof installationCategories[number])) fail(400, 'Invalid installation photo category');
  if (item.pendingUploads.length >= 200) fail(400, 'Too many pending uploads');
  const key = `process-hub/${item.id}/${randomUUID()}`;
  item.pendingUploads.push({ key, kind: kind as 'INSTALLATION_PHOTO' | 'DCR_CERTIFICATE', ...(category ? { category: category as typeof installationCategories[number] } : {}), contentType, uploadedBy: new Types.ObjectId(user.id), createdAt: new Date() });
  await item.save();
  const pending = item.pendingUploads.find(p => p.key === key)!;
  res.json({ key, uploadId: pending._id.toString(), contentType });
};

export const deleteApiCasesByidUploadsByuploadId: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req);
  const pending = item.pendingUploads.find(p => p._id.toString() === id(req.params.uploadId) && p.uploadedBy.toString() === user.id);
  if (!pending) fail(404, 'Upload not found');
  const key = pending.key, uploaded = !!pending.uploadedAt;
  item.set('pendingUploads', item.pendingUploads.filter(p => p._id.toString() !== pending._id.toString()));
  await item.save();
  let cleanupPending = false;
  if (uploaded && bucket) {
    try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); }
    catch { cleanupPending = true; logger.error({ event: 'upload_cleanup_failed' }, 'Could not remove a cancelled upload'); }
  }
  res.json({ cleanupPending });
};

export const putApiCasesByidUploadsByuploadIdContent: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req);
  const pending = item.pendingUploads.find(p => p._id.toString() === id(req.params.uploadId) && p.uploadedBy.toString() === user.id);
  if (!pending || !bucket) fail(404, 'Upload not found');
  if (!Buffer.isBuffer(req.body) || !req.body.length || req.get('content-type') !== pending.contentType) fail(400, 'Invalid upload content');
  if (!matchesFileSignature(req.body, pending.contentType)) fail(400, 'File content does not match its declared type');
  const sha256 = createHash('sha256').update(req.body).digest('hex');
  if (pending.uploadedAt) {
    if (pending.scanStatus === 'CLEAN' && pending.sha256 === sha256 && pending.size === req.body.length) return res.status(204).end();
    fail(409, 'Upload is already complete with different content');
  }
  if (pending.kind === 'INSTALLATION_PHOTO' && !['MATERIAL_DISPATCHED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS'].includes(item.status) || pending.kind === 'DCR_CERTIFICATE' && item.status !== 'INSTALLATION_DONE') fail(400, 'Upload is unavailable at this stage');
  await requireCleanUpload(req.body);
  try {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: pending.key, Body: req.body, ContentType: pending.contentType, Metadata: { sha256, scan: 'clean' }, IfNoneMatch: '*' }));
  } catch (error) {
    const code = (error as { name?: string; $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (code !== 412 && (error as { name?: string }).name !== 'PreconditionFailed') throw error;
    const existing = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: pending.key }));
    if (existing.Metadata?.sha256 !== sha256 || existing.Metadata?.scan !== 'clean' || existing.ContentLength !== req.body.length || existing.ContentType !== pending.contentType) fail(409, 'Upload already exists with different content');
  }
  pending.uploadedAt = new Date(); pending.sha256 = sha256; pending.size = req.body.length; pending.scanStatus = 'CLEAN';
  await item.save();
  res.status(204).end();
};

export const getApiCasesByidAttachmentsByattachmentId: RequestHandler = async (req, res) => {
  const item = await getCase(req); requireRole(actor(req), 'MD', 'PC', 'AH', 'OH', 'OE', 'VDR', 'DISCOM'); if (!bucket) fail(503, 'File storage is not configured');
  const attachment = item.attachments.find(a => a._id.toString() === id(req.params.attachmentId));
  if (!attachment) fail(404, 'Attachment not found');
  res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: attachment.key }), { expiresIn: 300 }) });
};

async function requireCleanUpload(data: Buffer): Promise<void> {
  try { await scanUpload(data); }
  catch (error) {
    if (error instanceof MalwareScanError && error.reason === 'INFECTED') return fail(422, 'File failed malware screening');
    return fail(503, 'Malware scanner is unavailable');
  }
}

function documentType(value: unknown): string {
  const type = text(value, 60);
  if (!DOCUMENT_TYPES.includes(type)) return fail(400, 'Invalid document type');
  return type;
}

async function replaceDocument(item: Awaited<ReturnType<typeof getCase>>, user: Actor, type: string, next: { source: 'LINK' | 'S3'; url?: string; key?: string; fileName: string; mimeType?: string; scanStatus?: 'CLEAN' }) {
  const oldKeys = item.documents.filter(d => d.documentType === type && d.source === 'S3' && d.key).map(d => d.key!);
  item.set('documents', item.documents.filter(d => d.documentType !== type));
  item.documents.push({ documentType: type, ...next, updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() });
  item.history.push({ kind: 'NOTE', actor: new Types.ObjectId(user.id), at: new Date(), remark: `Document updated: ${type}` });
  await item.save();
  let cleanupPending = false;
  for (const key of oldKeys) {
    try { if (!bucket) throw new Error('Bucket unavailable'); await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); }
    catch { cleanupPending = true; logger.error({ event: 'document_cleanup_failed' }, 'Could not remove a replaced document'); }
  }
  return { cleanupPending };
}

const installationCategories = ['PANELS', 'INVERTER', 'MOUNTING', 'WIRING', 'EARTHING', 'SITE_OVERVIEW', 'METER', 'OTHER'] as const;
