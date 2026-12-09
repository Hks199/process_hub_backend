import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { caseVisibility } from '../process/access.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { actor,fail,getCase,id } from './api.shared.js';

export const getApiNotifications: RequestHandler = async (req, res) => {
  const user = actor(req);
  const scope = caseVisibility(user.role, user.id);
  for (const key of ['assignedAE', 'assignedBE', 'assignedOE', 'assignedVendor']) if (typeof scope[key] === 'string') scope[key] = new Types.ObjectId(scope[key] as string);
  const userId = new Types.ObjectId(user.id);
  const rows = await ProcessCaseModel.aggregate([
    { $match: scope }, { $unwind: '$notifications' },
    { $match: { $or: [{ 'notifications.targetRole': user.role }, { 'notifications.targetUser': userId }] } },
    { $facet: {
      items: [{ $project: { _id: 0, id: '$notifications._id', caseId: '$_id', message: '$notifications.message', createdAt: '$notifications.createdAt', read: { $in: [userId, { $ifNull: ['$notifications.readBy', []] }] } } },
        { $sort: { read: 1, createdAt: -1, id: -1 } }, { $limit: 101 }],
      unread: [{ $match: { 'notifications.readBy': { $ne: userId } } }, { $count: 'count' }]
    } }
  ]).option({ maxTimeMS: 10000 });
  const result = rows[0];
  res.json({ items: result.items.slice(0, 100), hasMore: result.items.length > 100, unreadCount: result.unread[0]?.count ?? 0 });
};

export const postApiCasesByidNotificationsBynotificationIdRead: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req);
  const notification = item.notifications.id(id(req.params.notificationId));
  if (!notification || (notification.targetRole !== user.role && notification.targetUser?.toString() !== user.id)) fail(404, 'Notification not found');
  if (!notification.readBy.some(reader => reader.toString() === user.id)) { notification.readBy.push(new Types.ObjectId(user.id)); await item.save(); }
  res.status(204).end();
};
