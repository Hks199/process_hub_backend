import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const unzipper = createRequire(import.meta.url)('unzipper') as { Open: { buffer(input: Buffer): Promise<{ files: { path: string; uncompressedSize: number }[] }> } };

export const DOCUMENT_COLUMNS: Record<string, string> = {
  'AADHAR CARD FRONT': 'AADHAAR_FRONT', 'AADHAR CARD BACK': 'AADHAAR_BACK', 'PAN CARD': 'PAN',
  'BANK PASSBOOK': 'BANK_PASSBOOK', 'ELECTRICITY BILL': 'ELECTRICITY_BILL',
  'ROOF PHOTO GEOTAG PHOTO': 'ROOF_PHOTO', 'BANK PASSBOOK (CO-APPLICANT)': 'CO_BANK_PASSBOOK',
  'ADHAR CARD FRONT (CO-APPLICANT)': 'CO_AADHAAR_FRONT', 'PAN CARD (CO-APPLICANT)': 'CO_PAN',
  'ADHAR CARD BACK (CO-APPLICANT)': 'CO_AADHAAR_BACK', 'PHOTO (CO-APPLICANT)': 'CO_PHOTO',
  'CUSTOMER SIGN PHOTO': 'CUSTOMER_SIGNATURE'
};
export const DOCUMENT_TYPES = [...Object.values(DOCUMENT_COLUMNS), 'SUBSIDY_ACKNOWLEDGEMENT', 'SUBSIDY_PROOF', 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION'];

export function googleDriveLink(input: unknown): string {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('A valid Google Drive document link is required');
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error('A valid Google Drive document link is required'); }
  if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' || url.username || url.password || url.port) throw new Error('Only HTTPS Google Drive links are supported');
  return url.toString();
}

type ImportedDocument = { documentType: string; url: string };
export type WorkbookRow = { row: number; customer: Record<string, string | number>; documents: ImportedDocument[]; assigneeEmails: { CP?: string; RM?: string }; importKey: string; errors: string[] };

export function customerImportKey(name: string, mobile: string): string {
  return createHash('sha256').update(`${name.trim().toLowerCase()}\0${mobile.replace(/\D/g, '')}`).digest('hex');
}

export async function customerTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Customers');
  sheet.addRow(['CUSTOMER NAME', 'CUSTOMER MOBILE NO.', 'SITE ADDRESS', 'DISTRICT', 'STATE', 'CAPACITY', 'EMAIL ID', 'REMARK', 'PAYMENT MODE', 'SYSTEM TYPE', 'PHASE', 'CATEGORY', 'SALES PERSON NAME', 'SALES PERSON MOBILE NO.', 'CHANNEL PARTNER EMAIL', 'RELATIONSHIP MANAGER EMAIL', 'PANEL BRAND', 'PANEL CAPACITY', 'PANEL QUANTITY', 'PANEL TYPE', 'RATE', 'BATTERY INVERTER', 'RHINO SOLAR DIRECT INVERTER', 'CASE STAGE', ...Object.keys(DOCUMENT_COLUMNS)]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach(column => { column.width = 25; });
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  for (const [title, choices] of [['PAYMENT MODE', ['Cash', 'Bank Loan']], ['BATTERY INVERTER', ['Yes', 'No']], ['RHINO SOLAR DIRECT INVERTER', ['Yes', 'No']]] as const) {
    const column = (sheet.getRow(1).values as string[]).indexOf(title);
    for (let row = 2; row <= 501; row++) sheet.getCell(row, column).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${choices.join(',')}"`], showErrorMessage: true, error: 'Select a value from the list' };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v && typeof v === 'object') {
    if ('formula' in v || 'sharedFormula' in v) throw new Error('Formula cells are not allowed');
    if ('hyperlink' in v) return String(v.hyperlink ?? '').trim();
    if ('richText' in v) return v.richText.map(p => p.text).join('').trim();
    if (v instanceof Date) return v.toISOString();
    return '';
  }
  return v == null ? '' : String(v).trim();
}

export async function readWorkbook(buffer: Buffer): Promise<WorkbookRow[]> {
  if (!Buffer.isBuffer(buffer) || buffer.length > 2 * 1024 * 1024 || buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw new Error('Upload an XLSX file of at most 2 MB');
  let zip: Awaited<ReturnType<typeof unzipper.Open.buffer>>;
  try { zip = await unzipper.Open.buffer(buffer); } catch { throw new Error('Invalid XLSX file'); }
  if (zip.files.length > 200 || zip.files.reduce((sum, f) => sum + f.uncompressedSize, 0) > 20 * 1024 * 1024 || zip.files.some(f => !Number.isSafeInteger(f.uncompressedSize) || f.uncompressedSize < 0)) throw new Error('Workbook exceeds safe size limits');
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer as never); } catch { throw new Error('Invalid XLSX file'); }
  if (workbook.worksheets.length !== 1) throw new Error('Workbook must contain one worksheet');
  const sheet = workbook.worksheets[0]!;
  if (sheet.rowCount > 501 || sheet.columnCount > 100) throw new Error('Workbook exceeds 500 rows or 100 columns');
  const headers = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, col) => { const header = cellText(cell).replace(/\s+/g, ' ').trim().toUpperCase(); if (header && headers.has(header)) throw new Error(`Duplicate column: ${header}`); if (header) headers.set(header, col); });
  for (const required of ['CUSTOMER NAME', 'CUSTOMER MOBILE NO.']) if (!headers.has(required)) throw new Error(`Missing column: ${required}`);
  const mapping: Record<string, string> = {
    'CUSTOMER NAME': 'customerName', 'CUSTOMER MOBILE NO.': 'mobileNumber', 'CUSTOMER VILLAGE': 'siteAddress', 'SITE ADDRESS': 'siteAddress',
    DISTRICT: 'district', STATE: 'state', CAPACITY: 'capacity', 'EMAIL ID': 'email', REMARK: 'remark',
    'SALES PERSON NAME': 'salesPersonName', 'SALES PERSON MOBILE NO.': 'salesPersonMobile',
    'CHANNEL PARTNER NAME': 'channelPartnerName', 'CHANNEL PARTNER MOBILE NO.': 'channelPartnerMobile',
    'BATTERY INVERTER': 'batteryInverter', 'RHINO SOLAR DIRECT INVERTER': 'directInverter',
    'PANEL BRAND': 'panelBrand', 'PANEL CAPACITY': 'panelCapacity', 'PANEL QUANTITY': 'panelQuantity',
    'PANEL TYPE': 'panelTechnology', RATE: 'rate', 'PAYMENT MODE': 'paymentMode', 'SYSTEM TYPE': 'systemType', PHASE: 'phase', CATEGORY: 'category', 'RELATION WITH CUSTOMER (CO-APPLICANT)': 'coApplicantRelation'
  };
  const result: WorkbookRow[] = [];
  for (let n = 2; n <= sheet.rowCount; n++) {
    const row = sheet.getRow(n), errors: string[] = [], customer: Record<string, string | number> = {}, documents: ImportedDocument[] = [], assigneeEmails: WorkbookRow['assigneeEmails'] = {};
    for (const [header, col] of headers) {
      let value = '';
      try { value = cellText(row.getCell(col)); } catch { errors.push(`${header}: formulas are not supported`); continue; }
      if (!value) continue;
      if (value.length > 1000) { errors.push(`${header}: value is too long`); continue; }
      if (['CASE STAGE', 'CURRENT STAGE', 'CASE STATUS', 'CURRENT STATUS', 'CUSTOMER STAGE', 'STAGE', 'STATUS'].includes(header)) {
        if (!['ADMIN_REVIEW', 'ADMIN REVIEW'].includes(value.toUpperCase().replace(/\s+/g, ' '))) errors.push('CASE STAGE: importing existing workflow stages is not yet supported; no case will be created for this row');
      } else if (header === 'CHANNEL PARTNER EMAIL' || header === 'RELATIONSHIP MANAGER EMAIL') {
        const role = header === 'CHANNEL PARTNER EMAIL' ? 'CP' : 'RM';
        assigneeEmails[role] = value.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 254) errors.push(`${header}: enter a valid account email`);
      } else if (DOCUMENT_COLUMNS[header]) {
        try { documents.push({ documentType: DOCUMENT_COLUMNS[header]!, url: googleDriveLink(value) }); }
        catch { errors.push(`${header}: invalid Google Drive link`); }
      } else if (mapping[header]) {
        const field = mapping[header]!;
        if (customer[field] && customer[field] !== value) errors.push(`${header}: conflicts with another column for the same field`);
        else customer[field] = value;
      }
      else if (header.startsWith('IF ANY CO-APPLICANT NAME')) customer.coApplicantName = value;
    }
    if (!Object.keys(customer).length && !documents.length && !errors.length) continue;
    if (!customer.customerName || !customer.mobileNumber) errors.push('Customer name and mobile number are required');
    if (String(customer.customerName ?? '').length > 160 || String(customer.mobileNumber ?? '').length > 30) errors.push('Name or mobile number is too long');
    if (customer.mobileNumber && (!/^\+?[0-9 ()-]+$/.test(String(customer.mobileNumber)) || !/^\d{8,15}$/.test(String(customer.mobileNumber).replace(/\D/g, '')))) errors.push('Mobile number must contain 8 to 15 digits');
    if (customer.capacity) {
      const match = String(customer.capacity).match(/^\s*(\d+(?:\.\d+)?)\s*(?:kw)?\s*$/i);
      if (!match || Number(match[1]) <= 0) errors.push('Capacity must be a positive number in kW');
      else customer.requiredCapacityKW = Number(match[1]);
      delete customer.capacity;
    }
    if (customer.email && (String(customer.email).length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(customer.email)))) errors.push('Email address is invalid');
    for (const field of ['district', 'state']) if (String(customer[field] ?? '').length > 120) errors.push(`${field}: value is too long`);
    for (const field of ['panelBrand', 'panelQuantity', 'panelCapacity', 'panelTechnology', 'rate', 'batteryInverter', 'directInverter', 'paymentMode', 'systemType', 'phase', 'category']) if (String(customer[field] ?? '').length > 120) errors.push(`${field}: value is too long`);
    if (customer.panelQuantity && !/^[1-9]\d{0,8}$/.test(String(customer.panelQuantity))) errors.push('Panel quantity must be a positive whole number');
    if (customer.panelCapacity && (!/^\d+(?:\.\d+)?$/.test(String(customer.panelCapacity)) || !Number.isFinite(Number(customer.panelCapacity)) || Number(customer.panelCapacity) <= 0)) errors.push('panelCapacity must be a positive number');
    if (customer.rate && (!/^\d{1,13}(?:\.\d{1,2})?$/.test(String(customer.rate)) || Number(customer.rate) <= 0)) errors.push('rate must be a positive system price with at most two decimal places');
    for (const field of ['batteryInverter', 'directInverter']) if (customer[field] && !['Yes', 'No'].includes(String(customer[field]))) errors.push(`${field} must be Yes or No`);
    if (customer.paymentMode && !['Cash', 'Bank Loan'].includes(String(customer.paymentMode))) errors.push('Payment mode must be Cash or Bank Loan');
    const importKey = customerImportKey(String(customer.customerName ?? ''), String(customer.mobileNumber ?? ''));
    result.push({ row: n, customer, documents, assigneeEmails, importKey, errors });
  }
  return result;
}
