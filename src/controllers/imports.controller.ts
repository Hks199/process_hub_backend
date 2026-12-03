import type { RequestHandler } from 'express';
import { createHash,randomUUID } from 'node:crypto';
import { ImportJobModel } from '../models/import-job.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { customerTemplate,readWorkbook } from '../services/workbook.js';
import { actor,fail,id,requireRole } from './api.shared.js';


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

export const getApiImportsCustomersJobsByid: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const filter = { _id: id(req.params.id), ...(actor(req).role === 'MD' ? {} : { createdBy: actor(req).id }) };
  const job = await ImportJobModel.findOne(filter).lean();
  if (!job) fail(404, 'Import job not found');
  res.json(job);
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
  const digest = createHash('sha256').update(req.body).digest('hex');
  if (req.get('x-workbook-sha256') !== digest) fail(400, 'Preview this workbook before confirming');
  await ProcessCustomerModel.createIndexes();
  const job = await ImportJobModel.create({ workbookSha256: digest, createdBy: actor(req).id, status: 'IN_PROGRESS' });
  const results: { row: number; status: string; errors?: string[] }[] = [];
  try {
  for (const row of rows) {
    if (row.errors.length) { results.push({ row: row.row, status: 'INVALID', errors: row.errors }); continue; }
    const update = await ProcessCustomerModel.findOneAndUpdate({ importKey: row.importKey }, { $setOnInsert: { ...row.customer, importKey: row.importKey, customerCode: `PH-${randomUUID()}`, createdBy: actor(req).id } }, { upsert: true, new: true, runValidators: true, includeResultMetadata: true });
    const customer = update.value;
    if (!customer) throw new Error('Could not create imported customer');
    const existingCase = await ProcessCaseModel.exists({ customer: customer._id });
    if (existingCase) { results.push({ row: row.row, status: 'DUPLICATE' }); continue; }
    try {
      await ProcessCaseModel.create({ customer: customer._id, customerSource: 'PROCESS', documents: row.documents.map(doc => ({ ...doc, source: 'LINK', fileName: doc.documentType, updatedBy: actor(req).id })), history: [{ kind: 'STATUS', actor: actor(req).id, toStatus: 'ADMIN_REVIEW', remark: 'Imported from workbook' }] });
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
