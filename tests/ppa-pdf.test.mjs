import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { renderPpaPdf } from '../dist/process/ppa.js';

test('PPA PDF contains the supplied customer details and agreement text across pages', async () => {
  const bytes = await renderPpaPdf({city:'Raipur',agreementDate:'2026-12-16',name:'Example Customer',address:'42 Test Road',bpNumber:'BP123456',capacity:'3 KW',tariff:'2.75'});
  assert.equal(Buffer.from(bytes).subarray(0,5).toString(), '%PDF-');
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.getPageCount() >= 2);
  let text = '';
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? Array.from({length:contents.size()}, (_, i) => contents.lookup(i)) : [contents];
    for (const stream of streams) if (stream instanceof PDFRawStream) {
      const commands = Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii');
      for (const match of commands.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) text += Buffer.from(match[1], 'hex').toString('latin1') + ' ';
    }
  }
  for (const value of ['POWER PURCHASE AGREEMENT', 'Example Customer', 'Raipur', '42 Test Road', 'BP123456', '3 KW', '2.75', 'CSPDCL', 'WITNESSES']) assert.ok(text.includes(value), value);
  assert.ok(!text.includes('Another Customer'));
});
