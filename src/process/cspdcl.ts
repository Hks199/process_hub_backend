import { cspdclTemplate } from './cspdcl-template.js';

export type CspdclFields = { date:string; division:string; district:string; pin:string; state:string; reference:string; name:string; bp:string; address:string; capacity:string };
const escapeHtml = (value:string) => value.replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]!));
export function renderCspdcl(fields:CspdclFields):string {
  const values:Record<string,string> = { M4:fields.date, M5:fields.division, M6:fields.district, M7:fields.pin, M8:fields.state, M9:fields.reference, M10:fields.name, M11:fields.bp, M12:fields.address, M13:fields.capacity };
  const content = cspdclTemplate.map(row => {
    const cells = row.cells.map(cell => {
      let value:string;
      if (typeof cell.value === 'string') value=cell.value;
      else {
        const formula=cell.value.formula.replace(/^\+/, '');
        if (formula==='LEFT(M12,23)') value=fields.address.slice(0,23);
        else if (formula==='RIGHT(M12,30)') value=fields.address.slice(23);
        else { const found=values[formula]; if (found===undefined) throw new Error('Unsupported CSPDCL template field'); value=found; }
      }
      return `<span>${escapeHtml(value)}</span>`;
    }).join(' ');
    const css=row.row===2?'title':row.row===6?'date-row':row.row>=27&&row.row<=32?'attachment':'paragraph';
    return `<div class="${css}">${cells}</div>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Application for CSPDCL</title><style>body{font-family:Arial,sans-serif;line-height:1.5;color:#111;max-width:190mm;margin:20px auto;padding:12mm}.title{text-align:center;font-size:17px;font-weight:bold;margin-bottom:28px}.date-row{display:flex;gap:4px;margin:14px 0}.date-row span:first-child{margin-right:auto}.paragraph{white-space:pre-wrap;margin:8px 0}.attachment{white-space:pre-wrap;margin:5px 0 5px 24px}@media print{body{margin:0;padding:0}}</style></head><body>${content}</body></html>`;
}
