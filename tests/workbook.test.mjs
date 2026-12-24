import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { customerTemplate, googleDriveLink, readWorkbook } from '../dist/services/workbook.js';

async function workbookWith(values) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Customers');
  sheet.addRow(['Customer Name', 'Customer Mobile No.', 'Capacity', 'AADHAR CARD FRONT']);
  sheet.addRow(values);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('reads customer data and stores the actual hyperlink target', async () => {
  const rows = await readWorkbook(await workbookWith(['Example Customer', '9999999999', '2 Kw', { text: 'Open', hyperlink: 'https://drive.google.com/open?id=test' }]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].customer.requiredCapacityKW, 2);
  assert.equal(rows[0].documents[0].documentType, 'AADHAAR_FRONT');
  assert.equal(rows[0].documents[0].url, 'https://drive.google.com/open?id=test');
  assert.deepEqual(rows[0].errors, []);
});

test('rejects formulas, invalid capacity, and external hosts', async () => {
  const rows = await readWorkbook(await workbookWith([{ formula: '1+1', result: 2 }, '123', '-1', 'https://example.com/a']));
  assert.ok(rows[0].errors.some(e => e.includes('formulas')));
  assert.ok(rows[0].errors.some(e => e.includes('Capacity')));
  assert.ok(rows[0].errors.some(e => e.includes('invalid Google Drive')));
  assert.throws(() => googleDriveLink('https://drive.google.com.evil.example/file'), /Google Drive/);
  await assert.rejects(readWorkbook(Buffer.from('not an xlsx')), /XLSX/);
});


test('template and parser cover customer form fields and account emails', async () => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await customerTemplate());
  const sheet = book.getWorksheet('Customers');
  const headers = sheet.getRow(1).values;
  for (const header of ['SITE ADDRESS', 'PAYMENT MODE', 'SYSTEM TYPE', 'PHASE', 'CATEGORY', 'SALES PERSON NAME', 'SALES PERSON MOBILE NO.', 'CHANNEL PARTNER EMAIL', 'RELATIONSHIP MANAGER EMAIL', 'PANEL BRAND', 'PANEL QUANTITY', 'PANEL CAPACITY', 'PANEL TYPE', 'RATE', 'BATTERY INVERTER', 'RHINO SOLAR DIRECT INVERTER']) assert.ok(headers.includes(header), header);
  const row = sheet.getRow(2);
  for (const [header, value] of Object.entries({ 'CUSTOMER NAME': 'Test', 'CUSTOMER MOBILE NO.': '9999999999', 'SITE ADDRESS': 'Example', 'PAYMENT MODE': 'Bank Loan', 'SYSTEM TYPE': 'On Grid', 'PHASE': 'Single', 'CATEGORY': 'Residential', 'SALES PERSON NAME': 'Advisor', 'SALES PERSON MOBILE NO.': '9999999998', 'CHANNEL PARTNER EMAIL': 'CP@example.com', 'RELATIONSHIP MANAGER EMAIL': 'rm@example.com', 'PANEL QUANTITY': '4', 'PANEL CAPACITY': '550', RATE: '12000', 'BATTERY INVERTER': 'Yes' })) row.getCell(headers.indexOf(header)).value = value;
  const [parsed] = await readWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.customer.siteAddress, 'Example');
  assert.equal(parsed.customer.paymentMode, 'Bank Loan');
  assert.equal(parsed.customer.systemType, 'On Grid');
  assert.equal(parsed.customer.phase, 'Single');
  assert.equal(parsed.customer.category, 'Residential');
  assert.equal(parsed.customer.rate, '12000');
  assert.equal(parsed.customer.salesPersonName, 'Advisor');
  assert.equal(parsed.customer.salesPersonMobile, '9999999998');
  assert.deepEqual(parsed.assigneeEmails, { CP: 'cp@example.com', RM: 'rm@example.com' });
});

test('invalid form values are rejected during workbook preview', async () => {
  const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet('Customers');
  sheet.addRow(['CUSTOMER NAME', 'CUSTOMER MOBILE NO.', 'PAYMENT MODE', 'PANEL QUANTITY', 'BATTERY INVERTER', 'CHANNEL PARTNER EMAIL']);
  sheet.addRow(['Test', '9999999999', 'Card', '-1', 'Maybe', 'not-an-email']);
  const [row] = await readWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
  assert.equal(row.errors.length, 4);
});

test('advanced stages are rejected instead of silently importing as Admin Review', async () => {
  const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet('Customers');
  sheet.addRow(['CUSTOMER NAME', 'CUSTOMER MOBILE NO.', 'CASE STAGE']);
  sheet.addRow(['Example', '9999999999', 'PHS Done']);
  const [row] = await readWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
  assert.ok(row.errors.some(error => error.includes('not yet supported')));
});


test('workbook rejects a system price with fractional paise', async () => {
  const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet('Customers');
  sheet.addRow(['CUSTOMER NAME', 'CUSTOMER MOBILE NO.', 'RATE']);
  sheet.addRow(['Test', '9999999999', '12000.001']);
  const [row] = await readWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
  assert.ok(row.errors.some(error => error.includes('at most two decimal places')));
});
