import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { ppaTemplate } from './ppa-template.js';
import { ppaLetterhead } from './ppa-logo.js';

export function isChhattisgarh(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.toLowerCase().replace(/[^a-z]/g, '');
  return ['chhattisgarh','chattisgarh','chhattishgarh','chhattisgargh','chhattisghar','chattisghar','chhattishghar','cg'].includes(normalized);
}

export type PpaFields = { city: string; agreementDate: string; name: string; address: string; bpNumber: string; capacity: string; tariff?: string };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

/** Render only the printable worksheet's master cells; no example data is copied. */
export function renderPpa(fields: PpaFields): string {
  const replacements: Record<string, string> = { P8: fields.city, P9: fields.agreementDate, P10: fields.name, P11: fields.address, P12: fields.bpNumber, P13: fields.capacity };
  const content = ppaTemplate.map(row => {
    const cells = row.cells.map(cell => {
      const value = typeof cell.value === 'string' ? cell.value : replacements[cell.value.formula.replace(/^\+/, '')];
      if (value === undefined) throw new Error('Unsupported PPA template field');
      const displayed = cell.address === 'A58' && fields.tariff ? value.replace('Rs.  per kWh', `Rs. ${fields.tariff} per kWh`) : value;
      return `<span>${escapeHtml(displayed)}</span>`;
    }).join(' ');
    const css = row.row === 8 ? 'title' : row.row >= 123 ? 'signature' : 'paragraph';
    return `<div class="${css}">${cells}</div>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Power Purchase Agreement</title><style>img.letterhead{display:block;width:100%;height:auto;margin:0 0 18px}body{font-family:Arial,sans-serif;line-height:1.45;color:#111;max-width:190mm;margin:20px auto;padding:12mm}.title{text-align:center;font-size:18px;font-weight:bold;margin-bottom:24px}.paragraph{white-space:pre-wrap;margin:12px 0;text-align:justify}.signature{white-space:pre-wrap;margin:18px 0}@media print{body{margin:0;padding:0}}</style></head><body><img class="letterhead" alt="Chhattisgarh State Power Distribution Company letterhead" src="data:image/png;base64,${ppaLetterhead}">${content}</body></html>`;
}

/** Create a paginated, printable agreement from the supplied worksheet text. */
export async function renderPpaPdf(fields: PpaFields): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const letterhead = await pdf.embedPng(Buffer.from(ppaLetterhead, 'base64'));
  const left = 54, right = 541, bottom = 57, width = right - left, fontSize = 10, leading = 14.5;
  const black = rgb(.08,.10,.14), muted = rgb(.35,.39,.45), accent = rgb(.13,.25,.41);
  const replacements: Record<string, string> = { P8: fields.city, P9: fields.agreementDate, P10: fields.name, P11: fields.address, P12: fields.bpNumber, P13: fields.capacity };
  let page: PDFPage = pdf.addPage([595,842]); let y = 790;
  const headerHeight = Math.min(72, width * letterhead.height / letterhead.width);
  page.drawImage(letterhead, { x:left, y:y-headerHeight, width:width, height:headerHeight }); y -= headerHeight + 26;
  function nextPage() { page = pdf.addPage([595,842]); y = 785; }
  function wrap(value: string, font: PDFFont, size: number): string[] {
    const lines: string[] = [];
    for (const paragraph of value.replace(/\r/g,'').split('\n')) {
      const words = paragraph.trim().split(/\s+/).filter(Boolean); let line = '';
      for (const word of words) {
        let remaining = word;
        while (remaining && font.widthOfTextAtSize(remaining,size) > width) {
          if (line) { lines.push(line); line=''; }
          let i=1; while (i<remaining.length && font.widthOfTextAtSize(remaining.slice(0,i+1),size)<=width) i++;
          lines.push(remaining.slice(0,i)); remaining=remaining.slice(i);
        }
        if (!remaining) continue;
        const candidate=line ? `${line} ${remaining}` : remaining;
        if (font.widthOfTextAtSize(candidate,size)>width && line) { lines.push(line); line=remaining; } else line=candidate;
      }
      if (line) lines.push(line); else if (!words.length) lines.push('');
    }
    return lines;
  }
  for (const row of ppaTemplate) {
    const value = row.cells.map(cell => {
      const v = typeof cell.value === 'string' ? cell.value : replacements[cell.value.formula.replace(/^\+/, '')];
      if (v === undefined) throw new Error('Unsupported PPA template field');
      return cell.address === 'A58' && fields.tariff ? v.replace('Rs.  per kWh', `Rs. ${fields.tariff} per kWh`) : v;
    }).join(' ').trim();
    if (!value) continue;
    const title = row.row === 8, size = title ? 14 : fontSize, font = title ? bold : regular;
    const lines = wrap(value, font, size);
    if (y - Math.min(lines.length, 3) * leading < bottom) nextPage();
    for (const line of lines) {
      if (y < bottom) nextPage();
      const x = title ? Math.max(left,(595-font.widthOfTextAtSize(line,size))/2) : left;
      if (line) page.drawText(line, { x, y, size, font, color: title ? accent : black });
      y -= leading;
    }
    y -= title ? 16 : 7;
  }
  const pages = pdf.getPages();
  pages.forEach((p,i) => { p.drawLine({start:{x:left,y:39},end:{x:right,y:39},thickness:.5,color:rgb(.78,.80,.83)}); const number=`Page ${i+1} of ${pages.length}`;p.drawText(number,{x:right-regular.widthOfTextAtSize(number,8),y:26,size:8,font:regular,color:muted}); });
  return pdf.save();
}
