import ExcelJS from 'exceljs';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { RequestHandler } from 'express';
import { ProcessUserModel } from '../process/process-user.model.js';
import { normalizeEmployeeId, normalizeMobile } from '../process/identity.js';
import { validNewPassword } from '../process/password.js';
import { actor, fail, requireRole } from './api.shared.js';

export const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const headers = ['Name', 'Email', 'Role', 'User ID', 'Mobile', 'Temporary Password'];
const unzipper = createRequire(import.meta.url)('unzipper') as { Open: { buffer(input: Buffer): Promise<{ files: { uncompressedSize: number }[] }> } };
type Row = { row: number; name: string; email: string; role: string; userId: string; mobile: string; password: string; errors: string[] };

export const template: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD');
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Accounts', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow(headers); sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF165D73' } };
  sheet.columns.forEach(column => { column.width = 26; column.numFmt = '@'; });
  res.set({ 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="cp-rm-accounts.xlsx"' }).type(contentType).send(Buffer.from(await book.xlsx.writeBuffer()));
};

async function readRows(body: unknown): Promise<Row[]> {
  if (!Buffer.isBuffer(body) || body.length < 4 || body.length > 2 * 1024 * 1024 || body.readUInt32LE(0) !== 0x04034b50) return fail(400, 'Upload an XLSX file up to 2 MB');
  let zip: Awaited<ReturnType<typeof unzipper.Open.buffer>>;
  try { zip = await unzipper.Open.buffer(body); } catch { return fail(400, 'Invalid XLSX file'); }
  if (zip.files.length > 200 || zip.files.some(f => !Number.isSafeInteger(f.uncompressedSize) || f.uncompressedSize < 0) || zip.files.reduce((sum, f) => sum + f.uncompressedSize, 0) > 20 * 1024 * 1024) return fail(400, 'Workbook exceeds safe size limits');
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(body as never); } catch { return fail(400, 'Invalid XLSX file'); }
  if (book.worksheets.length !== 1) return fail(400, 'Use the template with one worksheet');
  const sheet = book.worksheets[0]!;
  if (sheet.rowCount > 101 || sheet.columnCount > 20) return fail(400, 'Use at most 100 account rows');
  const columns = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, col) => { if (typeof cell.value === 'string') columns.set(cell.value.trim().toLowerCase(), col); });
  for (const header of headers) if (!columns.has(header.toLowerCase())) return fail(400, `Missing column: ${header}`);
  const rows: Row[] = [];
  for (let n = 2; n <= sheet.rowCount; n++) {
    const errors: string[] = [], source = sheet.getRow(n);
    const values = headers.map(header => {
      const value = source.getCell(columns.get(header.toLowerCase())!).value;
      if (value === null || value === undefined) return '';
      if (typeof value !== 'string' && typeof value !== 'number') { errors.push(`${header}: enter plain text, not a formula`); return ''; }
      return String(value).trim();
    });
    if (values.every(value => !value) && !errors.length) continue;
    const [name = '', rawEmail = '', rawRole = '', rawId = '', rawMobile = '', password = ''] = values;
    const email = rawEmail.toLowerCase(), role = rawRole.toUpperCase();
    const userId = normalizeEmployeeId(rawId) || '', mobile = rawMobile ? normalizeMobile(rawMobile) || '' : '';
    if (!name || name.length > 160) errors.push('Enter a name (up to 160 characters)');
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Enter a valid email');
    if (!['CP', 'RM'].includes(role)) errors.push('Role must be CP or RM');
    if (!userId || normalizeMobile(userId)) errors.push('User ID needs 2–40 letters, numbers, underscores or hyphens and cannot be a mobile number');
    if (rawMobile && !mobile) errors.push('Enter a valid mobile number');
    if (!validNewPassword(password)) errors.push('Password must have at least 12 characters and at most 72 UTF-8 bytes');
    rows.push({ row: n, name, email, role, userId, mobile, password, errors });
  }
  if (!rows.length) return fail(400, 'Add at least one account to the workbook');
  return rows;
}
async function checkRows(rows: Row[]) {
  const existing = await ProcessUserModel.find({ $or: [{ email: { $in: rows.map(r => r.email) } }, { employeeId: { $in: rows.map(r => r.userId) } }, { mobile: { $in: rows.map(r => r.mobile).filter(Boolean) } }] }).select('email employeeId mobile').lean();
  const emails = new Set(existing.map(x => x.email)), ids = new Set(existing.map(x => x.employeeId)), mobiles = new Set(existing.map(x => x.mobile));
  for (const row of rows) {
    if (row.email && emails.has(row.email)) row.errors.push('Email already exists or is repeated');
    if (row.userId && ids.has(row.userId)) row.errors.push('User ID already exists or is repeated');
    if (row.mobile && mobiles.has(row.mobile)) row.errors.push('Mobile already exists or is repeated');
    if (row.email) emails.add(row.email); if (row.userId) ids.add(row.userId); if (row.mobile) mobiles.add(row.mobile);
  }
}
const publicRow = (row: Row) => ({ row: row.row, name: row.name, email: row.email, role: row.role, userId: row.userId, mobile: row.mobile, errors: row.errors });
export const preview: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD'); const rows = await readRows(req.body); await checkRows(rows);
  res.set('Cache-Control', 'no-store').json({ sha256: createHash('sha256').update(req.body).digest('hex'), rows: rows.map(publicRow) });
};
export const create: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD'); const rows = await readRows(req.body);
  if (req.get('x-workbook-sha256') !== createHash('sha256').update(req.body).digest('hex')) return fail(400, 'Preview this workbook before creating accounts');
  const indexes = await ProcessUserModel.collection.indexes();
  for (const [field, name] of [['mobile', 'unique_user_mobile'], ['employeeId', 'unique_user_employee_id']] as const) if (!indexes.some(index => index.name === name && index.unique === true && index.key?.[field] === 1 && index.partialFilterExpression?.[field]?.$type === 'string')) return fail(503, 'User identity indexes must be initialized');
  await checkRows(rows);
  const results: { row: number; status: string; errors: string[] }[] = [];
  for (const row of rows) {
    if (row.errors.length) { results.push({ row: row.row, status: 'SKIPPED', errors: row.errors }); continue; }
    try {
      await ProcessUserModel.create({ name: row.name, email: row.email, role: row.role as 'CP' | 'RM', employeeId: row.userId, ...(row.mobile ? { mobile: row.mobile } : {}), passwordHash: await bcrypt.hash(row.password, 12) });
      results.push({ row: row.row, status: 'CREATED', errors: [] });
    } catch (error) {
      results.push({ row: row.row, status: 'FAILED', errors: [(error as { code?: number }).code === 11000 ? 'Email, user ID or mobile was already used' : 'Could not create this account; check the team list before retrying'] });
    }
  }
  res.set('Cache-Control', 'no-store').json({ created: results.filter(r => r.status === 'CREATED').length, results });
};
