import { DeleteObjectCommand,GetObjectCommand,HeadObjectCommand,PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { createHash,randomUUID } from 'node:crypto';
import { logger } from '../config/logger.js';
import { CustomerDocumentModel } from '../models/customer-document.model.js';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { isAssigned } from '../process/access.js';
import { isChhattisgarh, renderPpaPdf } from '../process/ppa.js';
import { renderCspdcl } from '../process/cspdcl.js';
import { dateOnly,notifyCase } from './api.shared.js';
import { matchesFileSignature } from '../process/file-signature.js';
import { DOCUMENT_TYPES,googleDriveLink } from '../services/workbook.js';
import { Actor,actor,bucket,currentDisbursementProof,fail,getCase,id,requireRole,s3,text } from './api.shared.js';

/** Respect the current DISCOM task; recognise legacy task assignments recorded after DCR. */
function canViewDiscomTaskDocument(item: Awaited<ReturnType<typeof getCase>>, user: Actor): boolean {
  if (!['CP', 'BE'].includes(user.role)) return false;
  if (item.discomAssignee) return item.discomAssigneeRole === user.role && item.discomAssignee.toString() === user.id;
  const history = item.history;
  let dcrIndex = -1;
  for (let i = 0; i < history.length; i++) if (history[i]?.kind === 'STATUS' && history[i]?.toStatus === 'DCR_DONE') dcrIndex = i;
  if (dcrIndex < 0) return item.bankAssigneeRole === user.role && item.bankAssignee?.toString() === user.id;
  for (let i = history.length - 1; i > dcrIndex; i--) {
    const entry = history[i]!;
    const after = entry.after as { role?: unknown; userId?: unknown } | undefined;
    if (entry.kind !== 'ASSIGNMENT' || !after || !['CP', 'BE'].includes(String(after.role)) || !['BH', 'ABDH', 'DISCOM'].includes(entry.actorRole ?? '')) continue;
    const current = after.role === 'CP' ? item.assignedCP : item.assignedBE;
    return after.role === user.role && String(after.userId) === user.id && current?.toString() === user.id;
  }
  return item.bankAssigneeRole === user.role && item.bankAssignee?.toString() === user.id;
}

export const getApiCasesByidDocuments: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'AE', 'BH', 'BE', 'DISCOM', 'CP', 'VDR');
  const item = await getCase(req);
  const management = !['CP', 'VDR'].includes(actor(req).role) && item.customerSource === 'MANAGEMENT' ? await CustomerDocumentModel.find({ customer: item.customer }).select('documentType fileName mimeType verificationStatus uploadedAt').lean() : [];
  const decisions = new Map((item.adminReview?.documentReviews ?? []).map(review => [review.document.toString(), review.decision]));
  const documents = [...management.map(d => ({ ...d, verificationStatus: decisions.get(d._id.toString()) ?? 'PENDING' })), ...item.documents.filter(d => actor(req).role !== 'VDR' || d.documentType === 'VENDOR_QUOTATION').filter(d => actor(req).role !== 'CP' || ['NAME_CHANGE_PROOF', 'NAME_REQUESTED_DOCUMENT', 'DISBURSEMENT_PROOF', 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION', ...(canViewDiscomTaskDocument(item, actor(req)) ? ['PPA_AGREEMENT','ODISHA_INSPECTION_REPORT'] : [])].includes(d.documentType)).filter(d => d.documentType !== 'DISBURSEMENT_PROOF' || ['MD', 'PC', 'BH', 'ABDH', 'DISCOM', 'BE', 'CP'].includes(actor(req).role)).filter(d => !['PPA_AGREEMENT', 'CSPDCL_APPLICATION', 'ODISHA_INSPECTION_REPORT'].includes(d.documentType) || ['MD', 'PC', 'AH', 'AE', 'DISCOM', 'BH', 'ABDH'].includes(actor(req).role) || (['CP', 'BE'].includes(actor(req).role) && d.documentType !== 'CSPDCL_APPLICATION' && canViewDiscomTaskDocument(item, actor(req)))).map(d => ({ _id: d._id, documentType: d.documentType, fileName: d.fileName, mimeType: d.mimeType, isCurrentDisbursementProof: d.documentType === 'DISBURSEMENT_PROOF' && currentDisbursementProof(item)?._id.toString() === d._id.toString(), verificationStatus: d.documentType === 'DISBURSEMENT_PROOF' ? (item.disbursementProofReview?.document?.toString() === d._id.toString() ? item.disbursementProofReview?.decision ?? 'PENDING' : 'PENDING') : d.documentType === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' ? (item.bankApprovalReview?.document?.toString() === d._id.toString() ? item.bankApprovalReview?.decision ?? 'PENDING' : 'PENDING') : d.documentType === 'VENDOR_QUOTATION' ? (item.vendorQuotationReview?.document?.toString() === d._id.toString() ? item.vendorQuotationReview?.decision ?? 'PENDING' : 'PENDING') : decisions.get(d._id.toString()) ?? 'PENDING', uploadedAt: d.updatedAt, source: d.source }))];
  // Keep the original records for audit; assigned executives see one current PPA.
  if (['CP', 'BE'].includes(actor(req).role)) {
    const agreements = documents.filter(document => document.documentType === 'PPA_AGREEMENT');
    if (agreements.length > 1) {
      const score = (document: typeof agreements[number]) => ({ pdf: document.mimeType === 'application/pdf' || /\.pdf$/i.test(document.fileName ?? '') ? 1 : 0, time: document.uploadedAt ? new Date(document.uploadedAt).getTime() : 0 });
      const best = agreements.reduce((chosen, candidate) => { const a = score(chosen), b = score(candidate); return b.pdf > a.pdf || (b.pdf === a.pdf && b.time >= a.time) ? candidate : chosen; });
      return res.json(documents.filter(document => document.documentType !== 'PPA_AGREEMENT' || document._id.toString() === best._id.toString()));
    }
  }
  res.json(documents);
};

export const getApiCasesByidDocumentsBydocumentId: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'AE', 'BH', 'BE', 'DISCOM', 'CP', 'VDR');
  const item = await getCase(req);
  const documentId = id(req.params.documentId);
  const own = item.documents.find(d => d._id.toString() === documentId);
  if (own) {
    if (actor(req).role === 'VDR' && own.documentType !== 'VENDOR_QUOTATION') fail(404, 'Document not found');
    if (actor(req).role === 'CP' && !['NAME_CHANGE_PROOF', 'NAME_REQUESTED_DOCUMENT', 'DISBURSEMENT_PROOF', 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION', ...(canViewDiscomTaskDocument(item, actor(req)) ? ['PPA_AGREEMENT','ODISHA_INSPECTION_REPORT'] : [])].includes(own.documentType)) fail(404, 'Document not found');
    if (own.documentType === 'DISBURSEMENT_PROOF') requireRole(actor(req), 'MD', 'PC', 'BH', 'BE', 'CP');
    if (['PPA_AGREEMENT', 'CSPDCL_APPLICATION', 'ODISHA_INSPECTION_REPORT'].includes(own.documentType) && !(['CP', 'BE'].includes(actor(req).role) && own.documentType !== 'CSPDCL_APPLICATION' && canViewDiscomTaskDocument(item, actor(req)))) requireRole(actor(req), 'MD', 'PC', 'AH', 'AE', 'DISCOM');
    if (own.source === 'LINK') return res.json({ url: googleDriveLink(own.url) });
    if (!bucket || !own.key) return fail(503, 'File storage is not configured');
    return res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: own.key, ...(req.query.download === '1' && own.documentType === 'PPA_AGREEMENT' ? { ResponseContentDisposition: `attachment; filename="Power Purchase Agreement.${own.mimeType === 'application/pdf' ? 'pdf' : 'html'}"` } : {}) }), { expiresIn: 300 }) });
  }
  if (['CP', 'VDR'].includes(actor(req).role)) fail(404, 'Document not found');
  const document = item.customerSource === 'MANAGEMENT' ? await CustomerDocumentModel.findOne({ _id: documentId, customer: item.customer }).select('s3Key') : null;
  const documentBucket = process.env.CUSTOMER_DOCUMENT_S3_BUCKET;
  if (!document) fail(404, 'Document not found');
  if (!documentBucket || !process.env.AWS_REGION) fail(503, 'Customer document storage is not configured');
  res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: documentBucket, Key: document.s3Key }), { expiresIn: 300 }) });
};

export const postApiCasesByidPpa: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'PC', 'BH');
  const item = await getCase(req);
  if (item.status !== 'DCR_DONE' && !item.history.some(entry => entry.toStatus === 'DCR_DONE')) fail(400, 'PPA is available after DCR is completed');
  const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).lean() : await CustomerModel.findById(item.customer).lean();
  if (!customer || !isChhattisgarh(customer.state)) fail(400, 'PPA is only available for customers in Chhattisgarh');
  const name = text(customer.customerName, 160), address = text(customer.siteAddress, 1000);
  const capacity = customer.requiredCapacityKW;
  const city = text(req.body?.city, 120), bpNumber = text(req.body?.bpNumber, 100), tariff = text(req.body?.tariff, 20);
  if (tariff && !/^\d{1,8}(?:\.\d{1,2})?$/.test(tariff)) fail(400, 'Enter a valid tariff');
  if (!name || !address || typeof capacity !== 'number' || !Number.isFinite(capacity) || capacity <= 0) fail(400, 'Customer name, address and plant capacity are required in customer details');
  if (!city || !bpNumber || !/^[a-zA-Z0-9 /-]{1,100}$/.test(bpNumber)) fail(400, 'Enter the city and a valid BP number');
  const agreementDate = dateOnly(req.body?.agreementDate).toISOString().slice(0, 10);
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  let body: Buffer;
  try { body = Buffer.from(await renderPpaPdf({ city, agreementDate, name, address, bpNumber, capacity: `${capacity} KW`, tariff })); } catch (error) { if (error instanceof Error && /cannot encode/i.test(error.message)) fail(400, 'Some customer details contain characters not supported by the agreement font'); throw error; }
  const key = `process-hub/${item.id}/documents/${randomUUID()}.pdf`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'application/pdf', ContentDisposition: 'inline', CacheControl: 'private, no-store', IfNoneMatch: '*' }));
  const docId = new Types.ObjectId();
  item.documents.push({ _id: docId, documentType: 'PPA_AGREEMENT', source: 'S3', key, fileName: 'Power Purchase Agreement.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() });
  item.history.push({ kind: 'NOTE', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: 'Power Purchase Agreement created' });
  notifyCase(item, 'Power Purchase Agreement created', 'DISCOM');
  try { await item.save(); } catch (error) {
    try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); } catch { logger.error({ event: 'ppa_cleanup_failed' }, 'Could not remove an unreferenced PPA'); }
    throw error;
  }
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 });
  res.status(201).json({ documentId: docId, url });
};

export const postApiCasesByidCspdclApplication: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'PC');
  const item = await getCase(req);
  if (item.status !== 'DCR_DONE' && !item.history.some(entry => entry.toStatus === 'DCR_DONE')) fail(400, 'Application is available after DCR is completed');
  const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).lean() : await CustomerModel.findById(item.customer).lean();
  if (!customer || !isChhattisgarh(customer.state)) fail(400, 'Application is only available for customers in Chhattisgarh');
  const name = text(customer.customerName, 160), address = text(customer.siteAddress, 1000), district = text(customer.district, 120), state = text(customer.state, 120), capacity = customer.requiredCapacityKW;
  const division = text(req.body?.division, 160), pin = text(req.body?.pin, 10), reference = text(req.body?.reference, 120), bp = text(req.body?.bpNumber, 100);
  if (!name || !address || !district || typeof capacity !== 'number' || !Number.isFinite(capacity) || capacity <= 0) fail(400, 'Customer name, address, district and plant capacity are required in customer details');
  if (!division || !/^\d{6}$/.test(pin) || !/^[a-zA-Z0-9 /-]{1,120}$/.test(reference) || !/^[a-zA-Z0-9 /-]{1,100}$/.test(bp)) fail(400, 'Enter the division, six-digit PIN, application reference and BP number');
  const date = dateOnly(req.body?.applicationDate).toISOString().slice(0, 10);
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  const body = Buffer.from(renderCspdcl({ date, division, district, pin, state, reference, name, bp, address, capacity:`${capacity} KW` }), 'utf8');
  const key = `process-hub/${item.id}/documents/${randomUUID()}.html`;
  await s3.send(new PutObjectCommand({ Bucket:bucket, Key:key, Body:body, ContentType:'text/html; charset=utf-8', ContentDisposition:'inline', CacheControl:'private, no-store', IfNoneMatch:'*' }));
  const docId = new Types.ObjectId();
  item.documents.push({ _id:docId, documentType:'CSPDCL_APPLICATION', source:'S3', key, fileName:'Application for CSPDCL.html', mimeType:'text/html', scanStatus:'NOT_SCANNED', updatedBy:new Types.ObjectId(user.id), updatedAt:new Date() });
  item.history.push({ kind:'NOTE', actor:new Types.ObjectId(user.id), actorName:user.name, actorRole:user.role, at:new Date(), remark:'CSPDCL application created' });
  notifyCase(item, 'CSPDCL application created', 'DISCOM');
  try { await item.save(); } catch (error) {
    try { await s3.send(new DeleteObjectCommand({ Bucket:bucket, Key:key })); } catch { logger.error({ event:'cspdcl_cleanup_failed' }, 'Could not remove an unreferenced CSPDCL application'); }
    throw error;
  }
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket:bucket, Key:key }), { expiresIn:300 });
  res.status(201).json({ documentId:docId, url });
};

export const putApiCasesByidDocumentsBytypeLink: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH', 'AE');
  const item = await getCase(req), type = documentType(req.params.type);
  if (['DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION'].includes(type)) fail(400, 'Upload a PDF for this document');
  let url: string; try { url = googleDriveLink(req.body?.url); } catch (error) { return fail(400, (error as Error).message); }
  res.json(await replaceDocument(item, user, type, { source: 'LINK', url, fileName: type }));
};

export const putApiCasesByidDocumentsBytypeContent: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH', 'AE');
  const item = await getCase(req), type = documentType(req.params.type), mimeType = req.get('content-type') ?? '', data = req.body;
  if (['DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION'].includes(type) && (!['LOGIN_DONE', 'NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'BANK_LOAN', 'BANK_LOAN_DONE'].includes(item.status) || mimeType !== 'application/pdf')) fail(400, 'Upload a PDF before or at Bank Loan Online Done');
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  if (!Buffer.isBuffer(data) || !data.length) fail(400, 'A file is required');
  if (!matchesFileSignature(data, mimeType)) fail(400, 'File content does not match its declared type');
  const key = `process-hub/${item.id}/documents/${randomUUID()}`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentType: mimeType, Metadata: { sha256: createHash('sha256').update(data).digest('hex') }, IfNoneMatch: '*' }));
  try { res.json(await replaceDocument(item, user, type, { source: 'S3', key, fileName: type, mimeType, scanStatus: 'NOT_SCANNED' })); }
  catch (error) { try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); } catch { logger.error({ event: 'document_cleanup_failed' }, 'Could not remove an incomplete upload'); } throw error; }
};

export const getApiCasesByidUploadsPending: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'OE', 'OH', 'VDR', 'MD', 'PC', 'AH', 'AE', 'CP', 'BE', 'BH');
  const item = await getCase(req);
  res.json(item.pendingUploads.filter(upload => upload.uploadedBy.toString() === user.id && !!upload.uploadedAt && !!upload.sha256 && (user.role === 'MD' || user.role === 'PC' || ['OE', 'OH', 'AOH'].includes(user.role) && upload.kind === 'INSTALLATION_PHOTO' || user.role === 'VDR' && ['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT', 'PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF', 'UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'].includes(upload.kind) || ['AH', 'AE'].includes(user.role) && upload.kind === 'LOGIN_CERTIFICATE' || ['CP', 'BE'].includes(user.role) && ['NAME_CHANGE_PROOF', 'DISBURSEMENT_PROOF'].includes(upload.kind) || ['BH', 'ABDH', 'DISCOM'].includes(user.role) && upload.kind === 'NAME_REQUESTED_DOCUMENT')).map(upload => ({ uploadId: upload._id, key: upload.key, kind: upload.kind, category: upload.category, contentType: upload.contentType, uploadedAt: upload.uploadedAt })));
};

export const postApiCasesByidUploads: RequestHandler = async (req, res) => {
  const user = actor(req), item = await getCase(req), kind = text(req.body?.kind, 40), contentType = text(req.body?.contentType, 100);
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  if (!['image/jpeg', 'image/png', 'image/webp', ...(kind === 'UNLOADING_VIDEO' ? ['video/mp4', 'video/quicktime'] : []), ...(['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT', 'LOGIN_CERTIFICATE', 'NAME_CHANGE_PROOF', 'NAME_REQUESTED_DOCUMENT', 'DISBURSEMENT_PROOF', 'PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF'].includes(kind) ? ['application/pdf'] : [])].includes(contentType)) fail(400, 'Unsupported file type');
  if (kind === 'UNLOADING_VIDEO' && !['video/mp4', 'video/quicktime'].includes(contentType)) fail(400, 'Choose an MP4 or MOV video');
  if (['UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO'].includes(kind) && !['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) fail(400, 'Choose a JPEG, PNG or WebP photo');
  if (['UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'].includes(kind)) { requireRole(user, 'VDR'); if (item.status !== 'MATERIAL_DISPATCHED') fail(400, 'Unloading upload is unavailable at this stage'); }
  else if (kind === 'INSTALLATION_PHOTO') { requireRole(user, 'OE', 'OH', 'MD', 'PC'); if (!['MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS'].includes(item.status)) fail(400, 'Upload is unavailable at this stage'); }
  else if (['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT'].includes(kind)) { requireRole(user, 'VDR', 'MD', 'PC'); if (item.status !== 'INSTALLATION_DONE') fail(400, 'Upload is unavailable at this stage'); }
  else if (['PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF'].includes(kind)) { requireRole(user, 'VDR'); if (!['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status)) fail(400, 'Serial number upload is unavailable at this stage'); }
  else if (kind === 'LOGIN_CERTIFICATE') { requireRole(user, 'AH', 'AE', 'MD', 'PC'); if (item.status !== 'CUSTOMER_VERIFICATION_DONE') fail(400, 'Upload is unavailable at this stage'); }
  else if (kind === 'NAME_CHANGE_PROOF') { requireRole(user, 'CP', 'BE', 'MD', 'PC'); if (item.status !== 'NAME_CHANGE_IN_PROCESS') fail(400, 'Upload is unavailable at this stage'); }
  else if (kind === 'DISBURSEMENT_PROOF') { requireRole(user, 'CP', 'BE', 'MD', 'PC'); if (!isAssigned(user.role, user.id, item)) fail(403, 'Only the assigned bank team member can upload the disbursement proof'); if (!['LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status)) fail(400, 'Upload is unavailable at this stage'); }
  else if (kind === 'NAME_REQUESTED_DOCUMENT') { requireRole(user, 'BH', 'MD', 'PC'); if (!['NAME_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_REQUIRED'].includes(item.status)) fail(400, 'Upload is unavailable at this stage'); }
  else fail(400, 'Invalid document type');
  const category = kind === 'INSTALLATION_PHOTO' ? text(req.body?.category, 30) || 'OTHER' : undefined;
  if (category && !installationCategories.includes(category as typeof installationCategories[number])) fail(400, 'Invalid installation photo category');
  if (item.pendingUploads.length >= 200) fail(400, 'Too many pending uploads');
  const key = `process-hub/${item.id}/${randomUUID()}`;
  item.pendingUploads.push({ key, kind: kind as 'INSTALLATION_PHOTO' | 'DCR_CERTIFICATE' | 'VENDOR_INVOICE' | 'METER_PAYMENT_RECEIPT' | 'LOGIN_CERTIFICATE' | 'NAME_CHANGE_PROOF' | 'NAME_REQUESTED_DOCUMENT' | 'DISBURSEMENT_PROOF' | 'PANEL_SERIAL_PROOF' | 'INVERTER_SERIAL_PROOF' | 'UNLOADED_MATERIAL_PHOTO' | 'UNLOADED_SITE_PHOTO' | 'UNLOADING_VIDEO', ...(category ? { category: category as typeof installationCategories[number] } : {}), contentType, uploadedBy: new Types.ObjectId(user.id), createdAt: new Date() });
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
  if (req.body.length > (pending.kind === 'UNLOADING_VIDEO' ? 50 : 10) * 1024 * 1024) fail(400, 'File exceeds the allowed size');
  if (!matchesFileSignature(req.body, pending.contentType)) fail(400, 'File content does not match its declared type');
  const sha256 = createHash('sha256').update(req.body).digest('hex');
  if (pending.uploadedAt) {
    if (pending.sha256 === sha256 && pending.size === req.body.length) return res.status(204).end();
    fail(409, 'Upload is already complete with different content');
  }
  if (['UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'].includes(pending.kind) && item.status !== 'MATERIAL_DISPATCHED' || ['PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF'].includes(pending.kind) && !['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status) || pending.kind === 'INSTALLATION_PHOTO' && !['MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS'].includes(item.status) || ['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT'].includes(pending.kind) && item.status !== 'INSTALLATION_DONE' || pending.kind === 'LOGIN_CERTIFICATE' && item.status !== 'CUSTOMER_VERIFICATION_DONE' || pending.kind === 'NAME_CHANGE_PROOF' && item.status !== 'NAME_CHANGE_IN_PROCESS' || pending.kind === 'NAME_REQUESTED_DOCUMENT' && !['NAME_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_REQUIRED'].includes(item.status) || pending.kind === 'DISBURSEMENT_PROOF' && !['LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status)) fail(400, 'Upload is unavailable at this stage');
  try {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: pending.key, Body: req.body, ContentType: pending.contentType, Metadata: { sha256 }, IfNoneMatch: '*' }));
  } catch (error) {
    const code = (error as { name?: string; $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (code !== 412 && (error as { name?: string }).name !== 'PreconditionFailed') throw error;
    const existing = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: pending.key }));
    if (existing.Metadata?.sha256 !== sha256 || existing.ContentLength !== req.body.length || existing.ContentType !== pending.contentType) fail(409, 'Upload already exists with different content');
  }
  pending.uploadedAt = new Date(); pending.sha256 = sha256; pending.size = req.body.length; pending.scanStatus = 'NOT_SCANNED';
  await item.save();
  res.status(204).end();
};

export const getApiCasesByidAttachmentsByattachmentId: RequestHandler = async (req, res) => {
  const item = await getCase(req); requireRole(actor(req), 'MD', 'PC', 'AH', 'AE', 'OH', 'OE', 'DISCOM', 'VDR'); if (!bucket) fail(503, 'File storage is not configured');
  const attachment = item.attachments.find(a => a._id.toString() === id(req.params.attachmentId));
  if (!attachment || actor(req).role === 'VDR' && !['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT'].includes(attachment.kind)) fail(404, 'Attachment not found');
  res.json({ url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: attachment.key }), { expiresIn: 300 }) });
};

function documentType(value: unknown): string {
  const type = text(value, 60);
  if (!DOCUMENT_TYPES.includes(type)) return fail(400, 'Invalid document type');
  return type;
}

async function replaceDocument(item: Awaited<ReturnType<typeof getCase>>, user: Actor, type: string, next: { source: 'LINK' | 'S3'; url?: string; key?: string; fileName: string; mimeType?: string; scanStatus?: 'CLEAN' | 'NOT_SCANNED' }) {
  if (type === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION') item.set('bankApprovalChecklist', undefined);
  if (type === 'VENDOR_QUOTATION') item.set('vendorQuotationReview', undefined);
  const oldKeys = item.documents.filter(d => d.documentType === type && d.source === 'S3' && d.key).map(d => d.key!);
  item.set('documents', item.documents.filter(d => d.documentType !== type));
  item.documents.push({ documentType: type, ...next, updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() });
  item.history.push({ kind: 'NOTE', actor: new Types.ObjectId(user.id), at: new Date(), remark: `Document updated: ${type === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' ? 'Digital Approval Letter' : type}` });
  await item.save();
  let cleanupPending = false;
  for (const key of oldKeys) {
    try { if (!bucket) throw new Error('Bucket unavailable'); await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); }
    catch { cleanupPending = true; logger.error({ event: 'document_cleanup_failed' }, 'Could not remove a replaced document'); }
  }
  return { cleanupPending };
}

const installationCategories = ['PANELS', 'INVERTER', 'MOUNTING', 'WIRING', 'EARTHING', 'SITE_OVERVIEW', 'METER', 'OTHER'] as const;

/** Store the inspection report supplied by the operations team. */
export const putApiCasesByidOdishaInspection: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'BH');
  const item = await getCase(req);
  if (item.status !== 'DCR_DONE') fail(400, 'Inspection report is available at DCR Done');
  const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).lean() : await CustomerModel.findById(item.customer).lean();
  if (!customer || !['odisha','orissa'].includes((customer.state ?? '').toLowerCase().replace(/[^a-z]/g,''))) fail(400, 'This report is only available for Odisha customers');
  if (!Buffer.isBuffer(req.body) || req.body.length > 10 * 1024 * 1024 || !matchesFileSignature(req.body, 'application/pdf')) fail(400, 'Choose a valid PDF up to 10 MB');
  if (!bucket || !process.env.AWS_REGION) fail(503, 'File storage is not configured');
  const key = `process-hub/${item.id}/documents/${randomUUID()}.pdf`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: req.body, ContentType: 'application/pdf', ContentDisposition: 'inline', CacheControl: 'private, no-store', IfNoneMatch: '*' }));
  const docId = new Types.ObjectId();
  item.documents.push({ _id: docId, documentType: 'ODISHA_INSPECTION_REPORT', source: 'S3', key, fileName: 'Odisha inspection report.pdf', mimeType: 'application/pdf', scanStatus: 'NOT_SCANNED', updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() });
  item.history.push({ kind: 'NOTE', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: 'Odisha inspection report PDF uploaded' });
  try { await item.save(); } catch (error) { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => undefined); throw error; }
  res.status(201).json({ documentId: docId, url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300 }) });
};
