import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { Actor,actor,caseResponse,dateOnly,fail,getCase,id,requireRole,text } from './api.shared.js';

export const postApiCasesByidNotes: RequestHandler = async (req, res) => {
  const item = await getCase(req), remark = text(req.body?.remark, 1000);
  if (!remark) fail(400, 'A note is required');
  item.history.push({ kind: 'NOTE', actor: new Types.ObjectId(actor(req).id), at: new Date(), remark });
  await item.save(); res.status(201).json(caseResponse(item, actor(req)));
};

export const postApiCasesByidFollowUps: RequestHandler = async (req, res) => {
  const user = actor(req), item = await getCase(req), kind: unknown = req.body?.kind;
  requireFollowUpAccess(user, kind);
  if (kind === 'BANK' && !['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_SUBMITTED', 'DISBURSEMENT_REJECTED', 'DISBURSEMENT_DONE', 'SUBSIDY_DONE'].includes(item.status)) fail(400, 'Bank follow-up is unavailable at this stage');
  const note = text(req.body?.note, 1000), dueAt = dateOnly(req.body?.dueDate);
  if (!note) fail(400, 'A follow-up note is required');
  if (item.followUps.length >= 500) fail(400, 'Follow-up limit reached for this case');
  item.followUps.push({ kind, note, dueAt, status: 'OPEN', createdBy: new Types.ObjectId(user.id), createdAt: new Date() });
  const followUp = item.followUps[item.followUps.length - 1]!;
  item.history.push({ kind: 'FOLLOW_UP', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, requestId: res.locals.requestId, at: new Date(), remark: note, after: { kind, action: 'CREATED', followUpId: followUp._id, dueAt } });
  await item.save(); res.status(201).json(caseResponse(item, user));
};

export const postApiCasesByidFollowUpsByfollowUpIdComplete: RequestHandler = async (req, res) => {
  const user = actor(req), item = await getCase(req), followUp = item.followUps.id(id(req.params.followUpId));
  if (!followUp) fail(404, 'Follow-up not found');
  requireFollowUpAccess(user, followUp.kind);
  if (followUp.status === 'COMPLETED') return res.json(caseResponse(item, user));
  followUp.status = 'COMPLETED'; followUp.completedBy = new Types.ObjectId(user.id); followUp.completedAt = new Date();
  item.history.push({ kind: 'FOLLOW_UP', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, requestId: res.locals.requestId, at: new Date(), after: { kind: followUp.kind, action: 'COMPLETED', followUpId: followUp._id } });
  await item.save(); res.json(caseResponse(item, user));
};

function requireFollowUpAccess(user: Actor, kind: unknown): asserts kind is 'ADMIN' | 'BANK' {
  if (kind === 'ADMIN') requireRole(user, 'MD', 'PC', 'AH', 'AE');
  else if (kind === 'BANK') requireRole(user, 'MD', 'PC', 'AH', 'BH', 'BE');
  else fail(400, 'Invalid follow-up type');
}
