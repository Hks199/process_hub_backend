import type { ProcessRole } from './roles.js';

export const STATUSES = [
  'ADMIN_REVIEW', 'QUOTATION_SENT', 'CUSTOMER_VERIFICATION_DONE', 'LOGIN_DONE', 'BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED', 'NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'NAME_CHANGE_IN_PROCESS', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE',
  'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SEND_TO_VENDOR',
  'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED', 'INSTALLATION_HOLD',
  'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'DCR_DONE',
  'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER', 'GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE', 'INVERTER_ON', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH',
  'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON',
  'SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'
] as const;
export type ProcessStatus = typeof STATUSES[number];

type Rule = { from: ProcessStatus[]; to: ProcessStatus; roles: ProcessRole[] };
const rules: Rule[] = [
  { from: ['ADMIN_REVIEW'], to: 'QUOTATION_SENT', roles: ['AH'] },
  { from: ['QUOTATION_SENT'], to: 'CUSTOMER_VERIFICATION_DONE', roles: ['AH'] },
  { from: ['CUSTOMER_VERIFICATION_DONE'], to: 'LOGIN_DONE', roles: ['AH', 'AE'] },
  { from: ['NAME_MODIFICATION_DONE'], to: 'NAME_CHANGE', roles: ['AH', 'AE', 'BH', 'DISCOM'] },
  { from: ['NAME_CORRECTION_DONE'], to: 'NAME_CORRECTION', roles: ['AH', 'AE', 'BH', 'DISCOM'] },
  { from: ['NAME_CHANGE', 'NAME_DOCUMENT_PROVIDED'], to: 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', roles: ['CP', 'BE'] },
  { from: ['NAME_DOCUMENT_SUBMITTED_TO_DISCOM'], to: 'NAME_CHANGE_IN_PROCESS', roles: ['CP', 'BE'] },
  { from: ['NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_CHANGE_IN_PROCESS', 'NAME_DOCUMENT_PROVIDED'], to: 'NAME_DOCUMENT_REQUIRED', roles: ['CP', 'BE'] },
  { from: ['NAME_DOCUMENT_REQUIRED'], to: 'NAME_DOCUMENT_PROVIDED', roles: ['BH', 'DISCOM'] },
  { from: ['NAME_CORRECTION', 'BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_PROVIDED'], to: 'NAME_CORRECTION_IN_PROCESS', roles: ['CP', 'BE'] },
  { from: ['BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'CORRECTION_DOCUMENT_PROVIDED'], to: 'CORRECTION_DOCUMENT_REQUIRED', roles: ['CP', 'BE'] },
  { from: ['CORRECTION_DOCUMENT_REQUIRED'], to: 'CORRECTION_DOCUMENT_PROVIDED', roles: ['BH', 'DISCOM'] },
  { from: ['NAME_CHANGE_IN_PROCESS'], to: 'NAME_MODIFICATION_DONE', roles: ['CP', 'BE'] },
  { from: ['NAME_CORRECTION'], to: 'NAME_CORRECTION_DONE', roles: ['DISCOM', 'BH'] },
  { from: ['NAME_CORRECTION_IN_PROCESS'], to: 'NAME_CORRECTION_DONE', roles: ['CP', 'BE', 'DISCOM', 'BH'] },
  { from: ['LOGIN_DONE', 'NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'BANK_LOAN'], to: 'BANK_LOAN_DONE', roles: ['AH', 'AE'] },
  { from: ['LOGIN_DONE'], to: 'NAME_CHANGE', roles: ['AH', 'AE'] },
  { from: ['LOGIN_DONE'], to: 'BANK_LOAN_DONE_WITH_NAME_CORRECTION', roles: ['AH', 'AE'] },
  { from: ['BANK_LOAN_DONE'], to: 'DOCUMENT_SUBMITTED_TO_BANK', roles: ['CP', 'BE'] },
  { from: ['DOCUMENT_SUBMITTED_TO_BANK'], to: 'PHS_DONE', roles: ['CP', 'BE'] },
  { from: ['PHS_DONE'], to: 'LOAN_SANCTION_DONE', roles: ['CP', 'BE'] },
  { from: ['LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'], to: 'DISBURSEMENT_SUBMITTED', roles: ['CP', 'BE'] },
  { from: ['DISBURSEMENT_SUBMITTED'], to: 'DISBURSEMENT_DONE', roles: ['BH', 'DISCOM'] },
  { from: ['DISBURSEMENT_SUBMITTED'], to: 'DISBURSEMENT_REJECTED', roles: ['BH', 'DISCOM'] },
  { from: ['DISBURSEMENT_DONE'], to: 'SEND_TO_VENDOR', roles: ['OH'] },
  { from: ['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'], to: 'MATERIAL_DISPATCHED', roles: ['VDR'] },
  { from: ['MATERIAL_DISPATCHED'], to: 'MATERIAL_UNLOADED', roles: ['VDR'] },
  { from: ['MATERIAL_UNLOADED', 'INSTALLATION_IN_PROCESS'], to: 'INSTALLATION_HOLD', roles: ['OE', 'OH'] },
  { from: ['MATERIAL_UNLOADED', 'INSTALLATION_HOLD'], to: 'INSTALLATION_IN_PROCESS', roles: ['OE', 'OH'] },
  { from: ['INSTALLATION_DONE'], to: 'DCR_DONE', roles: ['VDR'] },
  { from: ['DCR_DONE'], to: 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER', roles: ['CP', 'BE'] },
  { from: ['FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER'], to: 'INSPECTION_DONE', roles: ['CP', 'BE'] },
  { from: ['INSPECTION_DONE'], to: 'GENERATION_METER_ISSUED', roles: ['CP', 'BE'] },
  { from: ['GENERATION_METER_ISSUED'], to: 'GENERATION_METER_INSTALLATION_DONE', roles: ['OE'] },
  { from: ['GENERATION_METER_INSTALLATION_DONE'], to: 'INVERTER_ON', roles: ['OE'] },
  { from: ['INSPECTION_DONE'], to: 'GENERATION_METER_INSTALLATION_DONE', roles: ['CP', 'BE'] },
  { from: ['NET_METERING_IN_PROCESS'], to: 'NET_METERING_DONE', roles: ['DISCOM', 'BH', 'BE'] },
  { from: ['NET_METERING_DONE'], to: 'GENERATION_METER_INSTALLED', roles: ['DISCOM', 'BH', 'BE'] },
  { from: ['GENERATION_METER_SENT_TO_OH'], to: 'GENERATION_METER_INSTALLED', roles: ['OH'] },
  { from: ['GENERATION_METER_INSTALLED'], to: 'INSPECTION_DONE', roles: ['DISCOM', 'BH', 'BE'] },
  { from: ['INSPECTION_DONE'], to: 'GENERATION_METER_ON', roles: ['DISCOM', 'BH', 'BE'] },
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
  if (['AE', 'BE', 'OE', 'VDR', 'CP'].includes(role) && !assigned) return [];
  if (['GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE'].includes(from) && role !== 'OE' && role !== 'MD') return [];
  if (from === 'SUBSIDY_DONE' && !hasOutstandingLoan) return [];
  return [...new Set(rules.filter(rule => (rule.to !== 'SEND_TO_VENDOR' || role === 'OH' || role === 'MD') && (rule.to !== 'DCR_DONE' || role === 'VDR' || role === 'MD') && rule.from.includes(from) && (rule.roles.includes(role === 'ABDH' ? 'BH' : role === 'AOH' ? 'OH' : role) || role === 'MD' || role === 'PC')).map(rule => rule.to))];
}

/** This validates the transition only. Callers must authenticate and authorize access to the case. */
export function validateTransition(input: TransitionInput): void {
  if (input.from === 'GENERATION_METER_INSTALLATION_DONE' && input.role !== 'OE' && input.role !== 'MD') throw new Error('Only the assigned Operation Executive can mark the inverter on');
  if (input.from === 'GENERATION_METER_ISSUED' && input.role !== 'OE' && input.role !== 'MD') throw new Error('Only the assigned Operation Executive can complete generation meter installation');
  if (input.to === 'DCR_DONE' && input.role !== 'VDR' && input.role !== 'MD') throw new Error('Only the assigned vendor can complete DCR');
  if (input.to === 'SEND_TO_VENDOR' && input.role !== 'OH' && input.role !== 'MD') throw new Error('Only the Operation Head can process dispatch');
  const rule = rules.find(item => item.to === input.to && item.from.includes(input.from));
  if (!rule || (!rule.roles.includes(input.role === 'ABDH' ? 'BH' : input.role === 'AOH' ? 'OH' : input.role) && input.role !== 'MD' && input.role !== 'PC')) {
    throw new Error('Transition is not permitted for this role or status');
  }
  if (['AE', 'BE', 'OE', 'VDR', 'CP'].includes(input.role) && !input.assigned) {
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
  if (((input.from === 'NAME_MODIFICATION_DONE' && input.to === 'NAME_CHANGE') || (input.from === 'NAME_CORRECTION_DONE' && input.to === 'NAME_CORRECTION')) && !input.remark?.trim()) throw new Error('A remark is required when returning a name request');
  if (['NAME_CHANGE_IN_PROCESS', 'NAME_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_REQUIRED'].includes(input.to) && !input.remark?.trim()) throw new Error('A remark is required for this name change stage');
  if (['DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_SUBMITTED'].includes(input.to) && !input.remark?.trim()) throw new Error('A remark is required for this bank stage');
  if (input.to === 'INSTALLATION_HOLD' && !input.remark?.trim()) throw new Error('A hold reason is required');
  if (input.to === 'DISBURSEMENT_REJECTED' && !input.remark?.trim()) throw new Error('A rejection reason is required');
  const photoMinimum = input.minimumInstallationPhotos ?? 20;
  if (input.to === 'INSTALLATION_DONE' && (input.attachmentKeys?.length ?? 0) < photoMinimum) throw new Error(`At least ${photoMinimum} installation photos are required`);
  if (['INSTALLATION_DONE', 'DCR_DONE'].includes(input.to) && !input.attachmentKeys?.length) {
    throw new Error('An attachment is required');
  }
}
