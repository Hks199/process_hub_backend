import { Types } from 'mongoose';
import { canonicalRole, type ProcessRole } from './roles.js';
import { STATUSES, availableTransitions, type ProcessStatus } from './workflow.js';
import { currentResponsibleRoles } from './tasks.js';

/** Database filter applied before returning or changing a case. */
export function caseVisibility(role: ProcessRole, userId: string): Record<string, unknown> {
  if (['MD', 'PC', 'AH'].includes(role)) return {};
  if (role === 'BH' || role === 'ABDH' || role === 'DISCOM') return { status: { $in: ['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SUBSIDY_DONE', 'BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED', 'NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'NAME_CHANGE_IN_PROCESS', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'DCR_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON'] } };
  if (role === 'AE') return { assignedAE: userId };
  if (role === 'CP') return { $and: [{ $or: [{ assignedCP: new Types.ObjectId(userId) }, { bankAssignee: new Types.ObjectId(userId), bankAssigneeRole: 'CP' }, { discomAssignee: new Types.ObjectId(userId), discomAssigneeRole: 'CP' }] }] };
  if (role === 'RM') return { assignedRM: userId };
  if (role === 'BE') return { $and: [{ $or: [{ assignedBE: new Types.ObjectId(userId) }, { bankAssignee: new Types.ObjectId(userId), bankAssigneeRole: 'BE' }, { discomAssignee: new Types.ObjectId(userId), discomAssigneeRole: 'BE' }] }], status: { $in: ['BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED', 'NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'NAME_CHANGE_IN_PROCESS', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SUBSIDY_DONE', 'DCR_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON'] } };
  if (role === 'OE') return { assignedOE: userId, status: { $in: ['MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE'] } };
  if (role === 'VDR') return { $and: [{ $or: [{ assignedVendor: new Types.ObjectId(userId) }, { assignedVendor: null, selectedVendor: new Types.ObjectId(userId), status: 'DISBURSEMENT_DONE' }] }], status: { $in: ['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'DCR_DONE'] } };
  const stages: Partial<Record<ProcessRole, ProcessStatus[]>> = {
    OH: ['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED']
  };
  return { status: { $in: stages[role === 'AOH' ? 'OH' : role] ?? [] } };
}

/** BH and DISCOM may view cases across the pipeline without gaining new write access. */
export function caseReadVisibility(role: ProcessRole, userId: string): Record<string, unknown> {
  return role === 'BH' || role === 'ABDH' || role === 'DISCOM' || role === 'ACCOUNTANT' ? {} : caseVisibility(role, userId);
}

/** Stage options follow the case-read scope. */
export function visibleCaseStages(role: ProcessRole, userId: string): ProcessStatus[] {
  const scope = caseReadVisibility(role, userId);
  const status = scope.status as { $in?: ProcessStatus[] } | undefined;
  return STATUSES.filter(stage => !['BANK_LOAN', 'MATERIAL_NOT_AVAILABLE', 'SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'].includes(stage) && (!status?.$in || status.$in.includes(stage)));
}

/** Workflow overview shows stages owned by the role or where the role can act. */
export function overviewCaseStages(role: ProcessRole, userId: string): ProcessStatus[] {
  const visible = visibleCaseStages(role, userId).filter(stage => !['SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'].includes(stage));
  if (role === 'MD' || role === 'PC' || role === 'CP' || role === 'RM' || role === 'ACCOUNTANT') return visible;
  return visible.filter(stage => (stage === 'DCR_DONE' && role === 'VDR') || (['MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED'].includes(stage) && ['VDR', 'OH', 'AOH'].includes(role)) || (stage === 'SEND_TO_VENDOR' && ['OH', 'AOH'].includes(role)) || (stage === 'DISBURSEMENT_DONE' && ['BH', 'ABDH', 'DISCOM', 'BE', 'VDR'].includes(role)) || (['BH', 'ABDH', 'DISCOM'].includes(role) && ['DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE'].includes(stage)) || (['AH', 'AE', 'BH', 'ABDH', 'DISCOM', 'BE'].includes(role) && ['BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'NAME_CHANGE_IN_PROCESS', 'NAME_MODIFICATION_DONE'].includes(stage)) || (stage === 'BANK_LOAN_DONE' && (role === 'AH' || role === 'AE')) || currentResponsibleRoles(stage, true).includes(canonicalRole(role === 'ABDH' ? 'BH' : role === 'AOH' ? 'OH' : role)) || availableTransitions(stage, role, true, true).length > 0);
}

type Reference = { toString(): string } | null | undefined;
export interface Assignments {
  status?: string;
  bankAssignee?: Reference;
  bankAssigneeRole?: string | null | undefined;
  assignedAE?: Reference;
  discomAssignee?: Reference;
  discomAssigneeRole?: string | null;
  assignedCP?: Reference;
  assignedRM?: Reference;
  assignedBE?: Reference;
  assignedOE?: Reference;
  assignedVendor?: Reference;
}

/** Executives and vendors may act only on their own assignments. */
export function isAssigned(role: ProcessRole, userId: string, item: Assignments): boolean {
  if ((role === 'CP' || role === 'BE') && ['BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status || '')) {
    return item.bankAssigneeRole === role && item.bankAssignee?.toString() === userId;
  }
  if ((role === 'CP' || role === 'BE') && item.discomAssignee && ['DCR_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON'].includes(item.status || '')) return item.discomAssigneeRole === role && item.discomAssignee.toString() === userId;
  const field = role === 'CP' ? 'assignedCP' : role === 'RM' ? 'assignedRM' : role === 'AE' ? 'assignedAE' : role === 'BE' ? 'assignedBE' : role === 'OE' ? 'assignedOE' : role === 'VDR' ? 'assignedVendor' : null;
  return field === null || item[field]?.toString() === userId;
}
