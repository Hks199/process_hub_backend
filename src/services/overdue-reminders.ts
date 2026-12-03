import { ProcessCaseModel } from '../process/process-case.model.js';
import { Types } from 'mongoose';

/** Writes the deduplication marker and notification in one atomic case update. */
export async function createOverdueReminders(now = new Date()): Promise<number> {
  const today = new Date(now); today.setUTCHours(0, 0, 0, 0);
  const due = { status: 'OPEN', dueAt: { $lt: today }, overdueNotifiedAt: { $exists: false } };
  const cases = await ProcessCaseModel.find({ followUps: { $elemMatch: due } }).select('followUps assignedAE assignedBE').sort({ _id: 1 }).limit(100).lean();
  let created = 0;
  for (const item of cases) {
    for (const followUp of item.followUps.filter(f => f.status === 'OPEN' && f.dueAt < today && !f.overdueNotifiedAt)) {
      const entries: { _id: Types.ObjectId; targetRole?: string; targetUser?: Types.ObjectId; message: string; createdAt: Date; readBy: Types.ObjectId[] }[] = [];
      const message = `${followUp.kind === 'BANK' ? 'Bank' : 'Admin'} follow-up is overdue`;
      for (const targetRole of ['MD', 'PC', 'AH', ...(followUp.kind === 'BANK' ? ['BH'] : [])]) entries.push({ _id: new Types.ObjectId(), targetRole, message, createdAt: now, readBy: [] });
      const targetUser = followUp.kind === 'BANK' ? item.assignedBE : item.assignedAE;
      if (targetUser) entries.push({ _id: new Types.ObjectId(), targetUser, message, createdAt: now, readBy: [] });
      const result = await ProcessCaseModel.collection.updateOne(
        { _id: item._id, followUps: { $elemMatch: { _id: followUp._id, ...due } } },
        { $set: { 'followUps.$.overdueNotifiedAt': now }, $push: { notifications: { $each: entries, $slice: -300 } }, $inc: { __v: 1 } } as never
      );
      created += result.modifiedCount;
    }
  }
  return created;
}
