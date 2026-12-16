import { canonicalRole, type ProcessRole } from './roles.js';
import type { ProcessStatus } from './workflow.js';

/** Current responsibility only; historical tasks remain in case history. */
const owners: Record<ProcessStatus, ProcessRole[]> = {
  ADMIN_REVIEW: ['AH'], QUOTATION_SENT: ['AH'], CUSTOMER_VERIFICATION_DONE: ['AH', 'AE'], LOGIN_DONE: ['AH', 'AE'], BANK_LOAN_DONE_WITH_NAME_CORRECTION: ['DISCOM', 'CP', 'BE'], CORRECTION_DOCUMENT_REQUIRED: ['DISCOM'], CORRECTION_DOCUMENT_PROVIDED: ['CP', 'BE'], NAME_CHANGE: ['DISCOM', 'CP', 'BE'], NAME_DOCUMENT_SUBMITTED_TO_DISCOM: ['CP', 'BE'], NAME_DOCUMENT_REQUIRED: ['DISCOM'], NAME_DOCUMENT_PROVIDED: ['CP', 'BE'], NAME_CORRECTION: ['DISCOM'], NAME_CHANGE_IN_PROCESS: ['CP', 'BE'], NAME_CORRECTION_IN_PROCESS: ['CP', 'BE'], NAME_MODIFICATION_DONE: ['AH', 'AE'], NAME_CORRECTION_DONE: ['AH', 'AE'],
  BANK_LOAN: ['AH', 'AE', 'BH', 'BE'], BANK_LOAN_DONE: ['BH', 'CP', 'BE'], DOCUMENT_SUBMITTED_TO_BANK: ['CP', 'BE'], PHS_DONE: ['CP', 'BE'], LOAN_SANCTION_DONE: ['CP', 'BE'], DISBURSEMENT_SUBMITTED: ['BH'], DISBURSEMENT_REJECTED: ['CP', 'BE'], DISBURSEMENT_DONE: ['OH'],
  SEND_TO_VENDOR: ['VDR'], MATERIAL_NOT_AVAILABLE: ['VDR'], MATERIAL_DISPATCHED: ['OH', 'OE'], MATERIAL_UNLOADED: ['OH', 'OE'], INSTALLATION_HOLD: ['OH', 'OE'],
  INSTALLATION_IN_PROCESS: ['OH', 'OE'], INSTALLATION_DONE: ['VDR'], DCR_DONE: ['DISCOM'], FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER: ['CP', 'BE'], GENERATION_METER_ISSUED: ['OH', 'OE', 'VDR'], GENERATION_METER_INSTALLATION_DONE: ['DISCOM'], NET_METERING_IN_PROCESS: ['DISCOM'],
  NET_METERING_DONE: ['DISCOM'], GENERATION_METER_SENT_TO_OH: ['OH'], GENERATION_METER_INSTALLED: ['DISCOM'],
  INSPECTION_DONE: ['DISCOM'], GENERATION_METER_ON: ['AH', 'AE'], SENT_FOR_SUBSIDY: ['AH', 'AE'], SUBSIDY_IN_PROCESS: ['AH', 'AE'], SUBSIDY_DONE: []
};

export function currentResponsibleRoles(status: ProcessStatus, outstanding: boolean): ProcessRole[] {
  if (status === 'SUBSIDY_DONE' && outstanding) return ['BH', 'BE'];
  return [...new Set((owners[status] ?? []).map(canonicalRole))];
}

export function currentDepartments(status: ProcessStatus, outstanding: boolean): string[] {
  if (['FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER', 'GENERATION_METER_INSTALLATION_DONE', 'INSPECTION_DONE'].includes(status)) return ['DISCOM'];
  if (['BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'NAME_CHANGE_IN_PROCESS'].includes(status)) return ['DISCOM'];
  const departments: Partial<Record<ProcessRole, string>> = { AH: 'ADMIN', AE: 'ADMIN', BH: 'BANK', BE: 'BANK', OH: 'OPERATIONS', OE: 'OPERATIONS', VDR: 'VENDOR', DISCOM: 'DISCOM' };
  const ownersForStage: ProcessRole[] = status === 'SUBSIDY_DONE' && outstanding ? ['BH', 'BE'] : owners[status] ?? [];
  return [...new Set(ownersForStage.map(role => departments[role]).filter((value): value is string => !!value))];
}
