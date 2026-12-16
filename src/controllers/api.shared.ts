import { S3Client } from '@aws-sdk/client-s3';
import 'dotenv/config';
import type { Request } from 'express';
import { Types } from 'mongoose';
import { appConfig } from '../config/env.config.js';
import { CustomerDocumentModel } from '../models/customer-document.model.js';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { caseReadVisibility,caseVisibility,isAssigned } from '../process/access.js';
import { isChhattisgarh } from '../process/ppa.js';
import { bankDocumentReadiness } from '../process/document-readiness.js';
import { loanSummary,toPaise,verifiedPaise } from '../process/money.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { equivalentRoles, type ProcessRole } from '../process/roles.js';
import { currentDepartments,currentResponsibleRoles } from '../process/tasks.js';
import { availableTransitions,type ProcessStatus } from '../process/workflow.js';

export const config = appConfig();

export const jwtSecret = config.jwtSecret;

export type Actor = { id: string; role: ProcessRole; name: string; sessionId: string };

export type AuthedRequest = Request & { actor?: Actor };

export function actor(req: Request): Actor { return (req as AuthedRequest).actor!; }

export function fail(status: number, message: string): never { throw Object.assign(new Error(message), { status, safeMessage: true }); }

export function text(value: unknown, max = 500): string { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }

export function id(value: unknown): string { if (typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)) fail(400, 'Invalid identifier'); return value; }

export function requireRole(user: Actor, ...roles: ProcessRole[]): void { if (!equivalentRoles(user.role).some(role => roles.includes(role))) fail(403, 'Not permitted'); }





export async function getCase(req: Request) {
  const item = await ProcessCaseModel.findOne({ _id: id(req.params.id), ...(req.method === 'GET' ? caseReadVisibility(actor(req).role, actor(req).id) : caseVisibility(actor(req).role, actor(req).id)) });
  if (!item) return fail(404, 'Case not found');
  return item;
}

export function caseResponse(item: Awaited<ReturnType<typeof getCase>>, user: Actor) {
  const result = item.toObject();
  result.__v ??= 0;
  delete (result as { documents?: unknown }).documents;
  delete (result as { pendingUploads?: unknown }).pendingUploads;
  delete (result as { notifications?: unknown }).notifications;
  if (!['MD', 'PC', 'AH', 'AE', 'BH', 'ABDH', 'DISCOM', 'BE', 'CP'].includes(user.role)) delete (result as { bankApprovalChecklist?: unknown }).bankApprovalChecklist;
  if (!['MD', 'PC', 'AH', 'AE', 'BH', 'ABDH', 'DISCOM', 'BE', 'CP'].includes(user.role)) delete (result as { vendorQuotationReview?: unknown }).vendorQuotationReview;
  if (user.role === 'VDR' && result.dispatchReview) delete (result.dispatchReview as { conversationNotes?: string }).conversationNotes;
  // Bank and admin executives do not need installation photographs or DCR files.
  if (user.role === 'VDR') result.attachments = result.attachments.filter(attachment => ['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT'].includes(attachment.kind)) as typeof result.attachments;
  else if (!['MD', 'PC', 'AH', 'OH', 'AOH', 'OE', 'DISCOM', 'BH', 'ABDH'].includes(user.role)) result.attachments.splice(0);
  for (const attachment of result.attachments) delete (attachment as { key?: string }).key;
  const canViewBank = ['MD', 'PC', 'AH', 'BH', 'ABDH', 'DISCOM', 'BE', 'CP', 'ACCOUNTANT'].includes(user.role);
  const canViewAdmin = ['MD', 'PC', 'AH', 'AE'].includes(user.role);
  if ((!canViewBank || user.role === 'AH') && user.role !== 'VDR') delete (result as { bankProgress?: unknown }).bankProgress;
  result.followUps = result.followUps.filter(followUp => followUp.kind === 'BANK' ? canViewBank : canViewAdmin) as typeof result.followUps;
  result.history = result.history.filter(entry => entry.kind !== 'BANK_PROGRESS' || (canViewBank && user.role !== 'AH')).filter(entry => entry.kind !== 'FOLLOW_UP' || ((entry.after as { kind?: string } | undefined)?.kind === 'BANK' ? canViewBank : canViewAdmin)) as typeof result.history;
  for (const entry of result.history) {
    if (!['MD', 'PC', 'AH', 'AE', 'BH', 'ABDH', 'DISCOM', 'BE', 'CP'].includes(user.role)) {
      if (entry.kind === 'REVIEW' && entry.remark === 'Approval PDF checklist reviewed') delete entry.after;
      if (entry.kind === 'REVIEW' && entry.remark?.startsWith('Vendor quotation ')) { delete entry.after; delete entry.remark; }
      if (entry.toStatus === 'BANK_LOAN_DONE' && entry.after && typeof entry.after === 'object') { delete (entry.after as Record<string, unknown>).bankPdfChecklist; delete (entry.after as Record<string, unknown>).checklistDocument; }
    }
    delete (entry as { idempotencyKeyHash?: string }).idempotencyKeyHash;
    delete (entry as { commandHash?: string }).commandHash;
  }
  if (!['MD', 'PC', 'AH', 'AE'].includes(user.role)) delete (result as { adminReview?: unknown }).adminReview;
  if (!['MD', 'PC', 'BH', 'ABDH', 'DISCOM', 'BE', 'CP', 'VDR', 'ACCOUNTANT'].includes(user.role)) {
    delete (result as { loanAmount?: unknown }).loanAmount;
    delete (result as { loanAmountPaise?: unknown }).loanAmountPaise;
    delete (result as { utrKeys?: unknown }).utrKeys;
    delete (result as { pendingDisbursement?: unknown }).pendingDisbursement;
    delete (result as { disbursements?: unknown }).disbursements;
    delete (result as { rejectedDisbursements?: unknown }).rejectedDisbursements;
    if (!['AH', 'AE'].includes(user.role)) delete (result as { subsidy?: unknown }).subsidy;
    for (const entry of result.history) if (entry.fromStatus === 'DISBURSEMENT_SUBMITTED' || entry.toStatus === 'DISBURSEMENT_SUBMITTED') { delete entry.before; delete entry.after; }
    if (!['AH', 'AE'].includes(user.role)) for (const entry of result.history) if (['SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'].includes(entry.toStatus ?? '')) { delete entry.before; delete entry.after; }
  } else {
    if (user.role !== 'VDR') {
      const sanctioned = item.loanAmountPaise ?? toPaise(item.loanAmount ?? 0);
      const paid = verifiedPaise(item.disbursements);
      const pending = item.pendingDisbursement?.amountPaise ?? (item.pendingDisbursement?.amount ? toPaise(item.pendingDisbursement.amount) : 0);
      (result as typeof result & { financialSummary?: ReturnType<typeof loanSummary> }).financialSummary = loanSummary(sanctioned, paid, pending);
    }
    if (user.role === 'VDR') {
      (result as typeof result & { vendorDisbursements?: { amountPaise: number; utr: string; disbursementDate?: Date; verifiedAt?: Date }[] }).vendorDisbursements = item.disbursements.filter(payment => !!payment.verifiedAt).map(payment => ({ amountPaise: payment.amountPaise ?? toPaise(payment.amount), utr: payment.utr, ...(payment.disbursementDate ? { disbursementDate: payment.disbursementDate } : {}), ...(payment.verifiedAt ? { verifiedAt: payment.verifiedAt } : {}) }));
      delete (result as { loanAmount?: unknown }).loanAmount;
      delete (result as { loanAmountPaise?: unknown }).loanAmountPaise;
      delete (result as { bankApprovalReview?: unknown }).bankApprovalReview;
      delete (result as { disbursementProofReview?: unknown }).disbursementProofReview;
      result.history = result.history.filter(entry => !entry.remark?.startsWith('Disbursement proof ')) as typeof result.history;
      delete (result as { loginDetails?: unknown }).loginDetails;
      delete (result as { bankProgress?: unknown }).bankProgress;
      delete (result as { financialSummary?: unknown }).financialSummary;
      delete (result as { pendingDisbursement?: unknown }).pendingDisbursement;
      delete (result as { disbursements?: unknown }).disbursements;
      delete (result as { rejectedDisbursements?: unknown }).rejectedDisbursements;
      const bankStages = ['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE'];
      result.history = result.history.filter(entry => entry.kind !== 'STATUS' || !bankStages.includes(entry.toStatus ?? '')) as typeof result.history;
      delete (result as { utrKeys?: unknown }).utrKeys;
      delete (result as { subsidy?: unknown }).subsidy;
      for (const entry of result.history) if (['SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'].includes(entry.toStatus ?? '')) { delete entry.before; delete entry.after; }
    } else if (!item.subsidy?.status) {
      const completed = item.status === 'SUBSIDY_DONE' || item.history.some(entry => entry.toStatus === 'SUBSIDY_DONE');
      const status: 'DONE' | 'IN_PROCESS' | 'SENT' | undefined = completed ? 'DONE' : item.status === 'SUBSIDY_IN_PROCESS' ? 'IN_PROCESS' : item.status === 'SENT_FOR_SUBSIDY' ? 'SENT' : undefined;
      if (status) (result as typeof result & { subsidy?: { status: string } }).subsidy = { ...(result.subsidy ?? {}), status };
    }
  }
  return result;
}

/** Resolve legacy assignment references after case visibility and history redaction. */
export async function resolveActivityNames<T extends { history: { kind: string; before?: unknown; after?: unknown }[] }>(result: T): Promise<T> {
  const entries = result.history.filter(entry => entry.kind === 'ASSIGNMENT');
  const ids = new Set<string>();
  for (const entry of entries) for (const value of [entry.before, entry.after]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const data = value as Record<string, unknown>;
    if (typeof data.userName === 'string' && data.userName.trim()) continue;
    const id = data.userId == null ? '' : String(data.userId);
    if (/^[a-fA-F0-9]{24}$/.test(id)) ids.add(id);
  }
  const users = ids.size ? await ProcessUserModel.find({ _id: { $in: [...ids] } }).select('name').lean() : [];
  const names = new Map(users.map(user => [user._id.toString(), user.name]));
  for (const entry of entries) for (const value of [entry.before, entry.after]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const data = value as Record<string, unknown>;
    if (typeof data.userName === 'string' && data.userName.trim()) continue;
    const id = data.userId == null ? '' : String(data.userId);
    data.userName = id ? names.get(id.toLowerCase()) || 'Unknown user' : 'Unassigned';
  }
  return result;
}

export function notifyCase(item: Awaited<ReturnType<typeof getCase>>, message: string, extraRole?: ProcessRole, targetUser?: Types.ObjectId) {
  const roles = new Set<ProcessRole>(['MD', 'PC', 'AH']);
  if (extraRole) roles.add(extraRole);
  for (const targetRole of roles) item.notifications.push({ targetRole, message, createdAt: new Date(), readBy: [] });
  if (targetUser) item.notifications.push({ targetUser, message, createdAt: new Date(), readBy: [] });
  if (item.notifications.length > 300) item.set('notifications', item.notifications.slice(-300));
}

export function notifyTransition(item: Awaited<ReturnType<typeof getCase>>, status: ProcessStatus, from?: ProcessStatus, remark?: string) {
  if (status === 'GENERATION_METER_INSTALLATION_DONE' && from === 'GENERATION_METER_ISSUED') {
    notifyCase(item, 'Generation meter installation completed', 'OH');
    return;
  }
  if (status === 'GENERATION_METER_ISSUED') {
    notifyCase(item, 'Generation meter issued; vendor and operations follow-up required', 'OH', item.assignedVendor ?? item.selectedVendor ?? undefined);
    return;
  }
  const returningName = (from === 'NAME_MODIFICATION_DONE' && status === 'NAME_CHANGE') || (from === 'NAME_CORRECTION_DONE' && status === 'NAME_CORRECTION');
  if (returningName) {
    const kind = status === 'NAME_CHANGE' ? 'Name change' : 'Name correction';
    const message = `${kind} returned for rework: ${remark ?? ''}`.slice(0, 160);
    notifyCase(item, message, 'DISCOM', item.assignedBE ?? undefined);
    if (item.assignedCP) item.notifications.push({ targetUser: item.assignedCP, message, createdAt: new Date(), readBy: [] });
    return;
  }
  if (['NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED'].includes(status)) {
    const correction = status.startsWith('CORRECTION_'); const required = status.endsWith('_REQUIRED');
    const message = required ? `${correction ? 'Name correction' : 'Name change'}: document required: ${remark ?? ''}`.slice(0, 160) : `${correction ? 'Name correction' : 'Name change'}: requested document provided`;
    notifyCase(item, message, 'DISCOM');
    if (status === 'NAME_DOCUMENT_PROVIDED' || status === 'CORRECTION_DOCUMENT_PROVIDED') for (const targetUser of [item.discomAssignee ?? item.assignedCP, ...(item.discomAssignee ? [] : [item.assignedBE])]) if (targetUser) item.notifications.push({ targetUser, message, createdAt: new Date(), readBy: [] });
    return;
  }
  if (status === 'DISBURSEMENT_DONE' && item.status === 'DISBURSEMENT_DONE') {
    const message = 'Disbursement verified and marked done';
    notifyCase(item, message, 'OH');
    item.notifications.push({ targetRole: 'ACCOUNTANT', message, createdAt: new Date(), readBy: [] });
    const recipients = new Set([item.assignedCP, item.bankAssignee, item.selectedVendor ?? item.assignedVendor].filter((value): value is Types.ObjectId => !!value).map(value => value.toString()));
    for (const recipient of recipients) item.notifications.push({ targetUser: new Types.ObjectId(recipient), message, createdAt: new Date(), readBy: [] });
    if (item.notifications.length > 300) item.set('notifications', item.notifications.slice(-300));
    return;
  }
  if (status === 'INSTALLATION_DONE') {
    const message = 'Installation verified: vendor must upload DCR certificate, invoice and meter payment receipt';
    notifyCase(item, message, 'OH', item.assignedVendor ?? undefined);
    item.notifications.push({ targetRole: 'BH', message, createdAt: new Date(), readBy: [] });
    item.notifications.push({ targetRole: 'ACCOUNTANT', message, createdAt: new Date(), readBy: [] });
    if (item.notifications.length > 300) item.set('notifications', item.notifications.slice(-300));
    return;
  }
  if (status === 'SEND_TO_VENDOR') {
    const message = 'Your application is being processed for dispatch';
    notifyCase(item, message);
    const recipients = new Set([item.assignedVendor, item.assignedCP, item.assignedRM].filter((value): value is Types.ObjectId => !!value).map(value => value.toString()));
    for (const recipient of recipients) item.notifications.push({ targetUser: new Types.ObjectId(recipient), message, createdAt: new Date(), readBy: [] });
    if (item.customerSource === 'PROCESS') item.notifications.push({ targetCustomer: item.customer, message, createdAt: new Date(), readBy: [] });
    if (item.notifications.length > 300) item.set('notifications', item.notifications.slice(-300));
    return;
  }
  const roleTargets: Partial<Record<ProcessStatus, ProcessRole>> = {
    BANK_LOAN_DONE_WITH_NAME_CORRECTION: 'DISCOM', NAME_CHANGE: 'DISCOM', NAME_CORRECTION: 'DISCOM', NAME_CHANGE_IN_PROCESS: 'DISCOM', NAME_CORRECTION_IN_PROCESS: 'DISCOM', NAME_MODIFICATION_DONE: 'DISCOM', NAME_CORRECTION_DONE: 'DISCOM', BANK_LOAN: 'BH', BANK_LOAN_DONE: 'BH', DOCUMENT_SUBMITTED_TO_BANK: 'BH', PHS_DONE: 'BH', LOAN_SANCTION_DONE: 'BH', DISBURSEMENT_SUBMITTED: 'BH', DISBURSEMENT_DONE: 'OH',
    MATERIAL_NOT_AVAILABLE: 'OH', MATERIAL_DISPATCHED: 'OH', MATERIAL_UNLOADED: 'OH', INSTALLATION_HOLD: 'OH', INSTALLATION_IN_PROCESS: 'OH', INSTALLATION_DONE: 'OH', DCR_DONE: 'DISCOM',
    GENERATION_METER_SENT_TO_OH: 'OH', GENERATION_METER_INSTALLED: 'DISCOM', GENERATION_METER_ON: 'AH', SUBSIDY_DONE: 'BH'
  };
  const targetUser = status === 'DISBURSEMENT_REJECTED' ? item.bankAssignee : ['NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'GENERATION_METER_ON'].includes(status) ? item.assignedAE :
    undefined;
  if (status === 'SUBSIDY_DONE' && (item.loanAmountPaise ?? toPaise(item.loanAmount ?? 0)) <= verifiedPaise(item.disbursements)) delete roleTargets.SUBSIDY_DONE;
  if (status === 'DISBURSEMENT_DONE' && item.status === 'SUBSIDY_DONE') delete roleTargets.DISBURSEMENT_DONE;
  notifyCase(item, `Case status: ${status === 'BANK_LOAN_DONE' ? 'bank loan online done' : status.replaceAll('_', ' ').toLowerCase()}`, roleTargets[status], targetUser ?? undefined);
}





export async function documentReadiness(item: Awaited<ReturnType<typeof getCase>>) {
  const management = item.customerSource === 'MANAGEMENT'
    ? await CustomerDocumentModel.find({ customer: item.customer }).select('documentType uploadedAt').sort({ uploadedAt: -1, _id: -1 }).lean()
    : [];
  return bankDocumentReadiness(management, [...item.documents].reverse(), item.adminReview?.documentReviews ?? []);
}





export const customerSummary = 'customerName customerCode mobileNumber siteAddress requiredCapacityKW';

export async function populateCustomers<T extends { customerSource?: string | null }>(rows: T[]): Promise<void> {
  await Promise.all([
    ProcessCaseModel.populate(rows.filter(row => row.customerSource !== 'PROCESS'), { path: 'customer', model: CustomerModel, select: customerSummary }),
    ProcessCaseModel.populate(rows.filter(row => row.customerSource === 'PROCESS'), { path: 'customer', model: ProcessCustomerModel, select: customerSummary })
  ]);
}

/** Only the proof linked to the current pending submission is reviewable. */
export function currentDisbursementProof(item: Awaited<ReturnType<typeof getCase>>) {
  if (item.status !== 'DISBURSEMENT_SUBMITTED' || !item.pendingDisbursement) return undefined;
  const submission = [...item.history].reverse().find(entry => entry.kind === 'STATUS' && entry.toStatus === 'DISBURSEMENT_SUBMITTED');
  const proofId = (submission?.after as { proofDocumentId?: unknown } | undefined)?.proofDocumentId;
  return typeof proofId === 'string' ? item.documents.find(document => document._id.toString() === proofId && document.documentType === 'DISBURSEMENT_PROOF' && document.source === 'S3' && !!document.key) : undefined;
}
export function disbursementProofVerified(item: Awaited<ReturnType<typeof getCase>>): boolean {
  const proof = currentDisbursementProof(item);
  return !!proof && item.disbursementProofReview?.document?.toString() === proof._id.toString() && item.disbursementProofReview.decision === 'VERIFIED' && !!item.disbursementProofReview.reviewedBy;
}

export function assistantDispatchReviewReady(item: Awaited<ReturnType<typeof getCase>>): boolean {
  const review = item.dispatchReview;
  if (review?.customerVerified !== 'YES' || review.vendorVerified !== 'YES' || !review.updatedBy) return false;
  const lastReview = [...item.history].reverse().find(entry => entry.kind === 'REVIEW' && entry.remark === 'Dispatch review updated');
  const actorId = (lastReview?.actor as { _id?: Types.ObjectId } | undefined)?._id ?? lastReview?.actor;
  return lastReview?.actorRole === 'AOH' && actorId?.toString() === review.updatedBy.toString();
}

export async function availableCaseActions(item: Awaited<ReturnType<typeof getCase>>, user: Actor) {
  const outstanding = (item.loanAmountPaise ?? toPaise(item.loanAmount ?? 0)) > verifiedPaise(item.disbursements);
  let actions = (item.status === 'CUSTOMER_VERIFICATION_DONE' && (!item.assignedAE || !item.adminReview?.customerVerified) ? [] : availableTransitions(item.status as ProcessStatus, user.role, isAssigned(user.role, user.id, item), outstanding)).filter(to => (to !== 'SEND_TO_VENDOR' || assistantDispatchReviewReady(item)) && (to !== 'DISBURSEMENT_DONE' || disbursementProofVerified(item)));
  const newInspection = item.status === 'INSPECTION_DONE' && item.history.some(h => h.kind === 'STATUS' && h.toStatus === 'INSPECTION_DONE' && h.fromStatus === 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER');
  const newFlow = item.status === 'DCR_DONE' || item.status === 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER' || newInspection;
  if (newFlow) {
    if (!['CP', 'BE'].includes(user.role) || !item.discomAssignee || item.discomAssigneeRole !== user.role || item.discomAssignee.toString() !== user.id) actions = [];
    if (newInspection && actions.length) {
      const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
      const state = customer?.state?.trim();
      actions = actions.filter(to => !!state && to === (isChhattisgarh(state) ? 'GENERATION_METER_ISSUED' : 'GENERATION_METER_INSTALLATION_DONE'));
    }
  } else if (item.status === 'INSPECTION_DONE') actions = actions.filter(to => !['GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE'].includes(to));
  const bankStage = ['BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status);
  const assignmentIssue = bankStage && ['CP', 'BE'].includes(user.role) && !isAssigned(user.role, user.id, item) ? (!item.bankAssignee ? 'BANK_ASSIGNMENT_REQUIRED' : 'BANK_ASSIGNED_TO_OTHER') : undefined;
  return { caseId: item.id, status: item.status, version: item.__v ?? 0, availableTransitions: actions, ...(assignmentIssue ? { assignmentIssue } : {}), currentDepartments: currentDepartments(item.status as ProcessStatus, outstanding), responsibleRoles: currentResponsibleRoles(item.status as ProcessStatus, outstanding) };
}

export async function getCustomerCase(req: Request) {
  const item = await ProcessCaseModel.findOne({ customer: id(req.params.customerId), ...(req.method === 'GET' ? caseReadVisibility(actor(req).role, actor(req).id) : caseVisibility(actor(req).role, actor(req).id)) });
  if (!item) return fail(404, 'Case not found');
  return item;
}

export function dateOnly(value: unknown): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fail(400, 'Use a valid date in YYYY-MM-DD format');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return fail(400, 'Use a valid date in YYYY-MM-DD format');
  return date;
}



export const bucket = process.env.PROCESS_S3_BUCKET;

export const s3 = new S3Client(process.env.AWS_REGION ? { region: process.env.AWS_REGION } : {});











/** The review is valid only for the current uploaded approval PDF. */
export function bankApprovalVerified(item: Awaited<ReturnType<typeof getCase>>): boolean {
  const doc = item.documents.find(d => d.documentType === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' && d.source === 'S3' && d.mimeType === 'application/pdf' && ['CLEAN', 'NOT_SCANNED'].includes(d.scanStatus ?? '') && d.key);
  return !!doc && item.bankApprovalReview?.decision === 'VERIFIED' && item.bankApprovalReview.document?.toString() === doc._id.toString() && !!item.bankApprovalReview.reviewedBy;
}

export function vendorQuotationVerified(item: Awaited<ReturnType<typeof getCase>>): boolean {
  const doc = item.documents.find(d => d.documentType === 'VENDOR_QUOTATION' && d.source === 'S3' && d.mimeType === 'application/pdf' && ['CLEAN', 'NOT_SCANNED'].includes(d.scanStatus ?? '') && d.key);
  return !!doc && item.vendorQuotationReview?.decision === 'VERIFIED' && item.vendorQuotationReview.document?.toString() === doc._id.toString() && !!item.vendorQuotationReview.reviewedBy;
}

