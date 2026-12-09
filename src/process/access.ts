import type { ProcessRole } from './roles.js';
import { STATUSES, type ProcessStatus } from './workflow.js';

/** Database filter applied before returning or changing a case. */
export function caseVisibility(role: ProcessRole, userId: string): Record<string, unknown> {
  if (['MD', 'PC', 'AH'].includes(role)) return {};
  if (role === 'AE') return { assignedAE: userId };
  if (role === 'BE') return { assignedBE: userId, status: { $in: ['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SUBSIDY_DONE'] } };
  if (role === 'OE') return { assignedOE: userId, status: { $in: ['MATERIAL_DISPATCHED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE'] } };
  if (role === 'VDR') return { assignedVendor: userId, status: { $in: ['SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'DCR_DONE'] } };
  const stages: Partial<Record<ProcessRole, ProcessStatus[]>> = {
    BH: ['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SUBSIDY_DONE'],
    OH: ['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED'],
    DISCOM: ['NAME_CHANGE', 'NAME_MODIFICATION_DONE', 'DCR_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON']
  };
  return { status: { $in: stages[role] ?? [] } };
}

/** BH may view cases across the pipeline without gaining new write access. */
export function caseReadVisibility(role: ProcessRole, userId: string): Record<string, unknown> {
  return role === 'BH' ? {} : caseVisibility(role, userId);
}

/** Stage options follow the case-read scope. */
export function visibleCaseStages(role: ProcessRole, userId: string): ProcessStatus[] {
  const scope = caseReadVisibility(role, userId);
  const status = scope.status as { $in?: ProcessStatus[] } | undefined;
  return STATUSES.filter(stage => stage !== 'BANK_LOAN' && (!status?.$in || status.$in.includes(stage)));
}

type Reference = { toString(): string } | null | undefined;
export interface Assignments {
  assignedAE?: Reference;
  assignedBE?: Reference;
  assignedOE?: Reference;
  assignedVendor?: Reference;
}

/** Executives and vendors may act only on their own assignments. */
export function isAssigned(role: ProcessRole, userId: string, item: Assignments): boolean {
  const field = role === 'AE' ? 'assignedAE' : role === 'BE' ? 'assignedBE' : role === 'OE' ? 'assignedOE' : role === 'VDR' ? 'assignedVendor' : null;
  return field === null || item[field]?.toString() === userId;
}
