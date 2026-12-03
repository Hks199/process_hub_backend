import type { ProcessStatus } from './workflow.js';

const fields: Partial<Record<ProcessStatus, readonly string[]>> = {
  DCR_DONE: ['dcrCertificateNumber', 'dcrCertificateDate'],
  NET_METERING_IN_PROCESS: ['netMeteringReference'],
  NET_METERING_DONE: ['netMeterSerialNumber'],
  GENERATION_METER_SENT_TO_OH: ['meterHandoverReference'],
  GENERATION_METER_INSTALLED: ['generationMeterSerialNumber'],
  INSPECTION_DONE: ['inspectionReference', 'inspectionDate'],
  GENERATION_METER_ON: ['meterOnDate']
};
const dateFields = new Set(['dcrCertificateDate', 'inspectionDate', 'meterOnDate']);

/** Validate optional, stage-specific details without accepting arbitrary fields. */
export function parseMeteringDetails(status: ProcessStatus, input: unknown): Record<string, string | Date> {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid stage details');
  const allowed = fields[status] ?? [];
  const result: Record<string, string | Date> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key) || typeof value !== 'string') throw new Error('Invalid stage detail field');
    const text = value.trim();
    if (!text) continue;
    if (text.length > 120) throw new Error('Stage detail is too long');
    if (dateFields.has(key)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('Use a valid date in YYYY-MM-DD format');
      const date = new Date(`${text}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new Error('Use a valid date in YYYY-MM-DD format');
      result[key] = date;
    } else result[key] = text;
  }
  return result;
}
