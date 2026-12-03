import type { ProcessStatus } from './workflow.js';
import { toPaise } from './money.js';

type SubsidyValue = string | number | Date;
const fields: Partial<Record<ProcessStatus, readonly string[]>> = {
  SENT_FOR_SUBSIDY: ['applicationReference', 'submittedDate', 'expectedAmount'],
  SUBSIDY_DONE: ['completionDate', 'actualAmount']
};
export function parseSubsidyDetails(status: ProcessStatus, input: unknown): Record<string, SubsidyValue> {
  if (input === undefined) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid subsidy details');
  const allowed = fields[status] ?? [], output: Record<string, SubsidyValue> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key) || typeof value !== 'string') throw new Error('Invalid subsidy detail field');
    const trimmed = value.trim(); if (!trimmed) continue;
    if (key === 'expectedAmount' || key === 'actualAmount') { output[`${key}Paise`] = toPaise(trimmed); continue; }
    if (key.endsWith('Date')) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) throw new Error('Use a valid date in YYYY-MM-DD format');
      const date = new Date(`${trimmed}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed) throw new Error('Use a valid date in YYYY-MM-DD format');
      output[key] = date;
    } else {
      if (trimmed.length > 120) throw new Error('Subsidy reference is too long');
      output[key] = trimmed;
    }
  }
  return output;
}
