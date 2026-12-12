import type { ProcessRole } from './roles.js';
import type { ProcessStatus } from './workflow.js';

/** Current responsibility only; historical tasks remain in case history. */
const owners: Record<ProcessStatus, ProcessRole[]> = {
  ADMIN_REVIEW: ['AH', 'AE'], LOGIN_DONE: ['AH', 'AE'], NAME_CHANGE: ['DISCOM'], NAME_CORRECTION: ['DISCOM'], NAME_CHANGE_IN_PROCESS: ['BE'], NAME_CORRECTION_IN_PROCESS: ['BE'], NAME_MODIFICATION_DONE: ['AH', 'AE'], NAME_CORRECTION_DONE: ['AH', 'AE'],
  BANK_LOAN: ['AH', 'AE', 'BH', 'BE'], BANK_LOAN_DONE: ['BH', 'BE'], DOCUMENT_SUBMITTED_TO_BANK: ['BH', 'BE'], DISBURSEMENT_SUBMITTED: ['BH'], DISBURSEMENT_REJECTED: ['BE'], DISBURSEMENT_DONE: ['OH'],
  SEND_TO_VENDOR: ['VDR'], MATERIAL_NOT_AVAILABLE: ['VDR'], MATERIAL_DISPATCHED: ['OH', 'OE'], INSTALLATION_HOLD: ['OH', 'OE'],
  INSTALLATION_IN_PROCESS: ['OH', 'OE'], INSTALLATION_DONE: ['VDR'], DCR_DONE: ['DISCOM'], NET_METERING_IN_PROCESS: ['DISCOM'],
  NET_METERING_DONE: ['DISCOM'], GENERATION_METER_SENT_TO_OH: ['OH'], GENERATION_METER_INSTALLED: ['DISCOM'],
  INSPECTION_DONE: ['DISCOM'], GENERATION_METER_ON: ['AH', 'AE'], SENT_FOR_SUBSIDY: ['AH', 'AE'], SUBSIDY_IN_PROCESS: ['AH', 'AE'], SUBSIDY_DONE: []
};

export function currentResponsibleRoles(status: ProcessStatus, outstanding: boolean): ProcessRole[] {
  if (status === 'SUBSIDY_DONE' && outstanding) return ['BH', 'DISCOM', 'BE'];
  const roles = new Set(owners[status] ?? []);
  if (roles.has('BH') || roles.has('DISCOM')) { roles.add('BH'); roles.add('DISCOM'); }
  return [...roles];
}

export function currentDepartments(status: ProcessStatus, outstanding: boolean): string[] {
  const departments: Partial<Record<ProcessRole, string>> = { AH: 'ADMIN', AE: 'ADMIN', BH: 'BANK', BE: 'BANK', OH: 'OPERATIONS', OE: 'OPERATIONS', VDR: 'VENDOR', DISCOM: 'DISCOM' };
  const ownersForStage: ProcessRole[] = status === 'SUBSIDY_DONE' && outstanding ? ['BH', 'BE'] : owners[status] ?? [];
  return [...new Set(ownersForStage.map(role => departments[role]).filter((value): value is string => !!value))];
}
