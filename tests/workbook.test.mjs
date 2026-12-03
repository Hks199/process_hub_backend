import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { googleDriveLink, readWorkbook } from '../dist/services/workbook.js';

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
