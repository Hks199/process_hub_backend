import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { equivalentRoles } from '../process/roles.js';
import { caseReadVisibility } from '../process/access.js';
import { CustomerQueryModel } from '../models/customer-query.model.js';
import { queryScope } from './queries.controller.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { actor,fail,getCase,id } from './api.shared.js';

export const getApiNotifications: RequestHandler = async (req, res) => {
  const user = actor(req);
  const scope = caseReadVisibility(user.role, user.id);
  for (const key of ['assignedAE', 'assignedBE', 'assignedOE', 'assignedVendor', 'assignedCP', 'assignedRM']) if (typeof scope[key] === 'string') scope[key] = new Types.ObjectId(scope[key] as string);
  const userId = new Types.ObjectId(user.id);
  // A selected vendor can receive this alert before the case is handed over.
  const notificationScope = user.role === 'VDR' ? { $or: [scope, { status: 'DISBURSEMENT_DONE', $or: [{ selectedVendor: userId }, { assignedVendor: userId }], 'notifications.targetUser': userId }] } : scope;
  const rows = await ProcessCaseModel.aggregate([
    { $match: notificationScope }, { $unwind: '$notifications' },
    { $match: { $or: [{ 'notifications.targetRole': { $in: equivalentRoles(user.role) } }, { 'notifications.targetUser': userId }] } },
    { $facet: {
      items: [{ $project: { _id: 0, id: '$notifications._id', caseId: '$_id', message: '$notifications.message', createdAt: '$notifications.createdAt', read: { $in: [userId, { $ifNull: ['$notifications.readBy', []] }] } } },
        { $sort: { read: 1, createdAt: -1, id: -1 } }, { $limit: 101 }],
      unread: [{ $match: { 'notifications.readBy': { $ne: userId } } }, { $count: 'count' }]
    } }
  ]).option({ maxTimeMS: 10000 });
  const result = rows[0];
  const queryRows = await CustomerQueryModel.aggregate([
    { $match: await queryScope(user) }, { $unwind: '$messages' },
    { $match: { 'messages.recipient': userId } },
    { $facet: {
      items: [{ $project: { _id: 0, id: '$messages._id', kind: { $literal: 'query' }, queryId: '$_id', caseId: '$caseId', message: { $concat: ['Customer query: ', '$subject'] }, createdAt: '$messages.createdAt', read: { $ne: [{ $ifNull: ['$messages.readAt', null] }, null] } } }, { $sort: { read: 1, createdAt: -1, id: -1 } }, { $limit: 101 }],
      unread: [{ $match: { 'messages.readAt': { $exists: false } } }, { $count: 'count' }]
    } }
  ]).option({ maxTimeMS: 10000 });
  const queryResult = queryRows[0];
  const items = [...result.items, ...queryResult.items].sort((a,b) => Number(a.read)-Number(b.read) || new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime() || String(b.id).localeCompare(String(a.id)));
  res.json({ items: items.slice(0, 100), hasMore: items.length > 100, unreadCount: (result.unread[0]?.count ?? 0) + (queryResult.unread[0]?.count ?? 0) });
};

export const postApiCasesByidNotificationsBynotificationIdRead: RequestHandler = async (req, res) => {
  const user = actor(req);
  const userId = new Types.ObjectId(user.id);
  const scope = caseReadVisibility(user.role, user.id);
  const notificationScope = user.role === 'VDR' ? { $or: [scope, { status: 'DISBURSEMENT_DONE', $or: [{ selectedVendor: userId }, { assignedVendor: userId }], 'notifications.targetUser': userId }] } : scope;
  const item = await ProcessCaseModel.findOne({ _id: id(req.params.id), ...notificationScope });
  if (!item) fail(404, 'Case not found');
  const notification = item.notifications.id(id(req.params.notificationId));
  if (!notification || ((!notification.targetRole || !equivalentRoles(user.role).includes(notification.targetRole)) && notification.targetUser?.toString() !== user.id)) fail(404, 'Notification not found');
  if (!notification.readBy.some(reader => reader.toString() === user.id)) { notification.readBy.push(new Types.ObjectId(user.id)); await item.save(); }
  res.status(204).end();
};
