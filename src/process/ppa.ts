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
