import type { ProcessRole } from './roles.js';

export const STATUSES = [
  'ADMIN_REVIEW', 'LOGIN_DONE', 'NAME_CHANGE', 'NAME_MODIFICATION_DONE', 'BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK',
  'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SEND_TO_VENDOR',
  'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'INSTALLATION_HOLD',
  'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'DCR_DONE',
  'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH',
  'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON',
  'SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'
] as const;
export type ProcessStatus = typeof STATUSES[number];

type Rule = { from: ProcessStatus[]; to: ProcessStatus; roles: ProcessRole[] };
const rules: Rule[] = [
  { from: ['ADMIN_REVIEW'], to: 'LOGIN_DONE', roles: ['AH', 'AE'] },
  { from: ['ADMIN_REVIEW', 'LOGIN_DONE'], to: 'NAME_CHANGE', roles: ['AH', 'AE'] },
  { from: ['NAME_CHANGE'], to: 'NAME_MODIFICATION_DONE', roles: ['DISCOM'] },
  { from: ['LOGIN_DONE', 'NAME_MODIFICATION_DONE'], to: 'BANK_LOAN', roles: ['AH', 'AE'] },
  { from: ['BANK_LOAN'], to: 'BANK_LOAN_DONE', roles: ['AH', 'AE'] },
  { from: ['BANK_LOAN_DONE'], to: 'DOCUMENT_SUBMITTED_TO_BANK', roles: ['BE'] },
  { from: ['DOCUMENT_SUBMITTED_TO_BANK', 'SUBSIDY_DONE', 'DISBURSEMENT_REJECTED'], to: 'DISBURSEMENT_SUBMITTED', roles: ['BE'] },
  { from: ['DISBURSEMENT_SUBMITTED'], to: 'DISBURSEMENT_DONE', roles: ['BH'] },
  { from: ['DISBURSEMENT_SUBMITTED'], to: 'DISBURSEMENT_REJECTED', roles: ['BH'] },
  { from: ['DISBURSEMENT_DONE'], to: 'SEND_TO_VENDOR', roles: ['OH'] },
  { from: ['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'], to: 'MATERIAL_NOT_AVAILABLE', roles: ['VDR'] },
  { from: ['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'], to: 'MATERIAL_DISPATCHED', roles: ['VDR'] },
  { from: ['MATERIAL_DISPATCHED', 'INSTALLATION_IN_PROCESS'], to: 'INSTALLATION_HOLD', roles: ['OE'] },
  { from: ['MATERIAL_DISPATCHED', 'INSTALLATION_HOLD'], to: 'INSTALLATION_IN_PROCESS', roles: ['OE'] },
  { from: ['MATERIAL_DISPATCHED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS'], to: 'INSTALLATION_DONE', roles: ['OE'] },
  { from: ['INSTALLATION_DONE'], to: 'DCR_DONE', roles: ['VDR'] },
  { from: ['DCR_DONE'], to: 'NET_METERING_IN_PROCESS', roles: ['DISCOM'] },
  { from: ['NET_METERING_IN_PROCESS'], to: 'NET_METERING_DONE', roles: ['DISCOM'] },
  { from: ['NET_METERING_DONE'], to: 'GENERATION_METER_SENT_TO_OH', roles: ['DISCOM'] },
  { from: ['GENERATION_METER_SENT_TO_OH'], to: 'GENERATION_METER_INSTALLED', roles: ['OH'] },
  { from: ['GENERATION_METER_INSTALLED'], to: 'INSPECTION_DONE', roles: ['DISCOM'] },
  { from: ['INSPECTION_DONE'], to: 'GENERATION_METER_ON', roles: ['DISCOM'] },
  { from: ['GENERATION_METER_ON'], to: 'SENT_FOR_SUBSIDY', roles: ['AH'] },
  { from: ['SENT_FOR_SUBSIDY'], to: 'SUBSIDY_IN_PROCESS', roles: ['AH'] },
  { from: ['SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS'], to: 'SUBSIDY_DONE', roles: ['AH'] }
];

export interface TransitionInput {
  from: ProcessStatus;
  to: ProcessStatus;
  role: ProcessRole;
  assigned: boolean;
  remark?: string;
  utr?: string;
  loanAmount?: number;
  disbursementAmount?: number;
  attachmentKeys?: string[];
  minimumInstallationPhotos?: number;
  hasOutstandingLoan?: boolean;
}

export function availableTransitions(from: ProcessStatus, role: ProcessRole, assigned: boolean, hasOutstandingLoan: boolean): ProcessStatus[] {
  if (['AE', 'BE', 'OE', 'VDR'].includes(role) && !assigned) return [];
  if (from === 'SUBSIDY_DONE' && !hasOutstandingLoan) return [];
  return [...new Set(rules.filter(rule => rule.from.includes(from) && (rule.roles.includes(role) || role === 'MD' || role === 'PC')).map(rule => rule.to))];
}

/** This validates the transition only. Callers must authenticate and authorize access to the case. */
export function validateTransition(input: TransitionInput): void {
  const rule = rules.find(item => item.to === input.to && item.from.includes(input.from));
  if (!rule || (!rule.roles.includes(input.role) && input.role !== 'MD' && input.role !== 'PC')) {
    throw new Error('Transition is not permitted for this role or status');
  }
  if (['AE', 'BE', 'OE', 'VDR'].includes(input.role) && !input.assigned) {
    throw new Error('This case must be assigned to the acting user');
  }
  if (input.from === 'SUBSIDY_DONE' && !input.hasOutstandingLoan) {
    throw new Error('No outstanding loan remains');
  }
  if (input.to === 'DISBURSEMENT_SUBMITTED') {
    if (!input.utr?.trim() || !Number.isFinite(input.loanAmount) || !Number.isFinite(input.disbursementAmount) ||
      input.loanAmount! <= 0 || input.disbursementAmount! <= 0 || input.disbursementAmount! > input.loanAmount!) {
      throw new Error('A UTR, loan amount and valid disbursement amount are required');
    }
  }
  if (input.to === 'MATERIAL_NOT_AVAILABLE' && !input.remark?.trim()) throw new Error('A dispatch remark is required');
  if (input.to === 'INSTALLATION_HOLD' && !input.remark?.trim()) throw new Error('A hold reason is required');
  if (input.to === 'DISBURSEMENT_REJECTED' && !input.remark?.trim()) throw new Error('A rejection reason is required');
  const photoMinimum = input.minimumInstallationPhotos ?? 20;
  if (input.to === 'INSTALLATION_DONE' && (input.attachmentKeys?.length ?? 0) < photoMinimum) throw new Error(`At least ${photoMinimum} installation photos are required`);
  if (['INSTALLATION_DONE', 'DCR_DONE'].includes(input.to) && !input.attachmentKeys?.length) {
    throw new Error('An attachment is required');
  }
}
