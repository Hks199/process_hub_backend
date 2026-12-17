import { newCustomerCode } from '../process/customer-code.js';
import type { RequestHandler } from 'express';
import { createHash,randomUUID } from 'node:crypto';
import { GetObjectCommand,PutObjectCommand } from '@aws-sdk/client-s3';
import { ImportJobModel } from '../models/import-job.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { PROCESS_ROLE_LABELS } from '../process/roles.js';
import { Types } from 'mongoose';
import { customerTemplate,readWorkbook } from '../services/workbook.js';
import { decodeCaseCursor,encodeCaseCursor } from '../process/pagination.js';
import { actor,bucket,dateOnly,fail,id,notifyCase,requireRole,s3 } from './api.shared.js';


export const getApiImportsCustomersTemplate: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const bytes = await customerTemplate();
  res.set('Content-Disposition', 'attachment; filename="process-hub-customers.xlsx"').type(workbookContentType).send(bytes);
};

export const getApiImportsCustomersJobs: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const filter = actor(req).role === 'MD' ? {} : { createdBy: actor(req).id };
  res.json(await ImportJobModel.find(filter).select('-results').sort({ createdAt: -1 }).limit(50).lean());
};

export const getApiImportsCustomersJobsPage: RequestHandler = async (req, res) => {
  const user=actor(req); requireRole(user,'MD','PC','AH');
  const raw=req.query.limit;
  if (raw !== undefined && (typeof raw !== 'string' || !/^\d+$/.test(raw))) fail(400,'Invalid page size');
  const limit=raw === undefined ? 25 : Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail(400,'Page size must be between 1 and 100');
  const from=req.query.from === undefined ? undefined : dateOnly(req.query.from);
  const to=req.query.to === undefined ? undefined : dateOnly(req.query.to);
  if (from && to && from > to) fail(400,'From date must not be after to date');
  let cursor: ReturnType<typeof decodeCaseCursor>;
  try { cursor=decodeCaseCursor(req.query.cursor); } catch { return fail(400,'Invalid cursor'); }
  const dates: { $gte?:Date; $lt?:Date }={};
  if(from) dates.$gte=from;
  if(to) dates.$lt=new Date(to.getTime()+86400000);
  const filter={ ...(user.role === 'MD' ? {} : {createdBy:user.id}), ...(from||to ? {createdAt:dates} : {}), ...(cursor ? { $or:[{createdAt:{$lt:cursor.updatedAt}},{createdAt:cursor.updatedAt,_id:{$lt:cursor.id}}] } : {}) };
  const rows=await ImportJobModel.find(filter).select('-results').sort({createdAt:-1,_id:-1}).limit(limit+1).lean();
  const hasMore=rows.length>limit, items=rows.slice(0,limit), last=items[items.length-1];
  res.json({items,nextCursor:hasMore && last?.createdAt ? encodeCaseCursor(last.createdAt,last._id) : null});
};

export const getApiImportsCustomersJobsByid: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const filter = { _id: id(req.params.id), ...(actor(req).role === 'MD' ? {} : { createdBy: actor(req).id }) };
  const job = await ImportJobModel.findOne(filter).lean();
  if (!job) fail(404, 'Import job not found');
  res.json(job);
};

export const getApiImportsCustomersJobsByidPreview: RequestHandler = async (req, res) => {
  const user=actor(req);requireRole(user,'MD','PC','AH');
  const job=await ImportJobModel.findOne({ _id:id(req.params.id), ...(user.role==='MD'?{}:{createdBy:user.id}) }).select('+workbookStorageKey').lean();
  if(!job) fail(404,'Import job not found');
  if(!job.workbookStorageKey || job.workbookStorageStatus!=='STORED') fail(404,'The original workbook is not available for this import');
  if(!bucket) fail(503,'Workbook storage is not configured');
  let bytes:Buffer;
  try {
    const object=await s3.send(new GetObjectCommand({Bucket:bucket,Key:job.workbookStorageKey}));
    if(!object.Body || (object.ContentLength!==undefined && object.ContentLength>2*1024*1024)) throw new Error('Invalid workbook');
    const parts:Buffer[]=[];let size=0;
    for await (const chunk of object.Body as AsyncIterable<Uint8Array>) { size+=chunk.length;if(size>2*1024*1024)throw new Error('Workbook too large');parts.push(Buffer.from(chunk)); }
    bytes=Buffer.concat(parts);
  } catch { return fail(503,'The archived workbook could not be retrieved'); }
  if(createHash('sha256').update(bytes).digest('hex')!==job.workbookSha256) fail(503,'The archived workbook failed its integrity check');
  const rows=await workbookRows(bytes);
  const outcomes=new Map(job.results.map(result=>[result.row,result]));
  res.json({rows:rows.map(row=>({row:row.row,customer:row.customer,documentTypes:row.documents.map(document=>document.documentType),errors:outcomes.get(row.row)?.messages?.length ? outcomes.get(row.row)!.messages : row.errors,status:outcomes.get(row.row)?.status??'NOT_PROCESSED'}))});
};

export const getApiImportsCustomersJobsByidErrorsCsv: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const filter = { _id: id(req.params.id), ...(actor(req).role === 'MD' ? {} : { createdBy: actor(req).id }) };
  const job = await ImportJobModel.findOne(filter).lean();
  if (!job) fail(404, 'Import job not found');
  const csv = (value: unknown) => {
    let safe = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(safe)) safe = `'${safe}`;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = ['row,status,messages', ...job.results.filter(result => result.status !== 'IMPORTED').map(result => [result.row, result.status, result.messages.join('; ')].map(csv).join(','))];
  res.set('Content-Disposition', 'attachment; filename="import-errors.csv"').type('text/csv').send(lines.join('\r\n'));
};

export const postApiImportsCustomersPreview: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const rows = await workbookRows(req.body);
  await validateAssignees(rows);
  const existing = await ProcessCustomerModel.find({ importKey: { $in: rows.map(row => row.importKey) } }).select('importKey').lean();
  const known = new Set(existing.map(row => row.importKey));
  const seen = new Set<string>();
  res.json({ sha256: createHash('sha256').update(req.body).digest('hex'), rows: rows.map(row => {
    const duplicate = known.has(row.importKey) || seen.has(row.importKey);
    if (!row.errors.length) seen.add(row.importKey);
    return { row: row.row, customer: row.customer, documentTypes: row.documents.map(d => d.documentType), errors: row.errors, duplicate };
  }) });
};

export const postApiImportsCustomersConfirm: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const rows = await workbookRows(req.body);
  await validateAssignees(rows);
  const digest = createHash('sha256').update(req.body).digest('hex');
  if (req.get('x-workbook-sha256') !== digest) fail(400, 'Preview this workbook before confirming');
  if (!bucket || !process.env.AWS_REGION) fail(503, 'Workbook storage is not configured');
  await ProcessCustomerModel.createIndexes();
  const key = `process-hub/imports/${randomUUID()}.xlsx`;
  const job = await ImportJobModel.create({ workbookSha256: digest, workbookStorageKey: key, workbookStorageStatus: 'PENDING', createdBy: actor(req).id, status: 'IN_PROGRESS' });
  const results: { row: number; status: string; errors?: string[] }[] = [];
  try {
  try {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: req.body, ContentType: workbookContentType, Metadata: { sha256: digest }, IfNoneMatch: '*' }));
  } catch {
    await ImportJobModel.updateOne({ _id: job._id }, { $set: { workbookStorageStatus: 'FAILED' } });
    fail(503, 'Could not archive workbook; no customers were imported');
  }
  await ImportJobModel.updateOne({ _id: job._id }, { $set: { workbookStorageStatus: 'STORED' } });
  for (const row of rows) {
    if (row.errors.length) { results.push({ row: row.row, status: 'INVALID', errors: row.errors }); continue; }
    const update = await ProcessCustomerModel.findOneAndUpdate({ importKey: row.importKey }, { $setOnInsert: { ...row.customer, importKey: row.importKey, customerCode: newCustomerCode(), createdBy: actor(req).id } }, { upsert: true, new: true, runValidators: true, includeResultMetadata: true });
    const customer = update.value;
    if (!customer) throw new Error('Could not create imported customer');
    const existingCase = await ProcessCaseModel.exists({ customer: customer._id });
    if (existingCase) { results.push({ row: row.row, status: 'DUPLICATE' }); continue; }
    try {
      const item = new ProcessCaseModel({ customer: customer._id, customerSource: 'PROCESS', documents: row.documents.map(doc => ({ ...doc, source: 'LINK', fileName: doc.documentType, updatedBy: actor(req).id })), history: [{ kind: 'STATUS', actor: actor(req).id, toStatus: 'ADMIN_REVIEW', remark: 'Imported from workbook' }] });
      for (const role of ['CP', 'RM'] as const) {
        const email = row.assigneeEmails[role];
        if (!email) continue;
        const person = await ProcessUserModel.findOne({ email, role, isActive: true }).select('name').lean();
        if (!person) throw new Error(`Assigned ${role} is no longer active; preview the workbook again`);
        item.set(role === 'CP' ? 'assignedCP' : 'assignedRM', person._id);
        item.history.push({ kind: 'ASSIGNMENT', actor: new Types.ObjectId(actor(req).id), actorName: actor(req).name, actorRole: actor(req).role, at: new Date(), before: { role, userName: 'Unassigned' }, after: { role, userId: person._id.toString(), userName: person.name } });
        notifyCase(item, `Case assigned to ${PROCESS_ROLE_LABELS[role]}`, undefined, person._id);
      }
      await item.save();
      results.push({ row: row.row, status: 'IMPORTED' });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) results.push({ row: row.row, status: 'DUPLICATE' });
      else throw error;
    }
  }
  const imported = results.filter(result => result.status === 'IMPORTED').length;
  const duplicate = results.filter(result => result.status === 'DUPLICATE').length;
  const invalid = results.filter(result => result.status === 'INVALID').length;
  const recordedResults = results.map(result => ({ row: result.row, status: result.status, messages: result.errors ?? [] }));
  await ImportJobModel.updateOne({ _id: job._id }, { $set: { status: 'COMPLETED', imported, duplicate, invalid, results: recordedResults } });
  res.json({ results, jobId: job.id, imported, duplicate, invalid });
  } catch (error) {
    const recordedResults = results.map(result => ({ row: result.row, status: result.status, messages: result.errors ?? [] }));
    await ImportJobModel.updateOne({ _id: job._id }, { $set: { status: 'FAILED', results: recordedResults, imported: results.filter(result => result.status === 'IMPORTED').length, duplicate: results.filter(result => result.status === 'DUPLICATE').length, invalid: results.filter(result => result.status === 'INVALID').length } });
    throw error;
  }
};

export const workbookContentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function workbookRows(body: unknown) {
  if (!Buffer.isBuffer(body)) return fail(400, 'Upload an XLSX workbook');
  try { return await readWorkbook(body); } catch (error) { return fail(400, (error as Error).message); }
}

async function validateAssignees(rows: Awaited<ReturnType<typeof readWorkbook>>) {
  const emails = [...new Set(rows.flatMap(row => Object.values(row.assigneeEmails)))];
  if (!emails.length) return;
  const users = await ProcessUserModel.find({ email: { $in: emails }, role: { $in: ['CP', 'RM'] }, isActive: true }).select('email role').lean();
  for (const row of rows) for (const role of ['CP', 'RM'] as const) {
    const email = row.assigneeEmails[role];
    if (email && !users.some(user => user.email === email && user.role === role)) row.errors.push(`${role === 'CP' ? 'Channel Partner' : 'Relationship Manager'} email must belong to an active account with that role`);
  }
}
