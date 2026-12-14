import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { BANK_PROGRESS,validBankProgress,type BankProgressStatus } from '../process/bank-progress.js';
import { actor,caseResponse,dateOnly,fail,getCase,requireRole,text } from './api.shared.js';

export const putApiCasesByidBankProgress: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'BH', 'BE');
  const item = await getCase(req);
  if (!['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'SUBSIDY_DONE'].includes(item.status)) fail(400, 'Bank processing is unavailable at this stage');
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).some(key => !['status', 'bankName', 'branch', 'loanReference', 'expectedDisbursementDate', 'remark'].includes(key))) fail(400, 'Invalid bank progress fields');
  const status: unknown = req.body.status;
  if (typeof status !== 'string' || !BANK_PROGRESS.includes(status as BankProgressStatus)) fail(400, 'Invalid bank progress status');
  const from = item.bankProgress?.status ?? 'NOT_STARTED';
  if (!validBankProgress(from as BankProgressStatus, status as BankProgressStatus)) fail(400, 'Bank progress change is not permitted');
  const remark = text(req.body.remark, 1000);
  if (status === 'LOAN_REJECTED' && !remark) fail(400, 'A rejection reason is required');
  const before = { status: from, bankName: item.bankProgress?.bankName, ifscCode: item.bankProgress?.ifscCode, branch: item.bankProgress?.branch, loanReference: item.bankProgress?.loanReference, expectedDisbursementDate: item.bankProgress?.expectedDisbursementDate };
  const update: Record<string, unknown> = { ...before, status };
  for (const [field, max] of [['bankName', 120], ['branch', 120], ['loanReference', 100]] as const) {
    if (req.body[field] !== undefined) {
      if (typeof req.body[field] !== 'string' || req.body[field].trim().length > max) fail(400, `Invalid ${field}`);
      update[field] = req.body[field].trim();
    }
  }
  if (req.body.expectedDisbursementDate !== undefined) update.expectedDisbursementDate = req.body.expectedDisbursementDate === '' ? undefined : dateOnly(req.body.expectedDisbursementDate);
  item.set('bankProgress', update);
  item.history.push({ kind: 'BANK_PROGRESS', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, requestId: res.locals.requestId, at: new Date(), remark, before, after: update });
  await item.save(); res.json(caseResponse(item, user));
};
