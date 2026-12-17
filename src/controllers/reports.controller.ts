import ExcelJS from 'exceljs';
import type { Request,RequestHandler } from 'express';
import { Types } from 'mongoose';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { caseReadVisibility, caseVisibility } from '../process/access.js';
import { BANK_PROGRESS,type BankProgressStatus } from '../process/bank-progress.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { currentDepartments } from '../process/tasks.js';
import { STATUSES,type ProcessStatus } from '../process/workflow.js';
import { actor,dateOnly,fail,id,populateCustomers,requireRole,text } from './api.shared.js';

export const getApiDashboard: RequestHandler = async (req, res) => {
  const user = actor(req), match = await reportingFilter(req, true);
  const byStatus = await ProcessCaseModel.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }, { $sort: { _id: 1 } }]).option({ maxTimeMS: 10000 });
  const kinds = [...(['MD', 'PC', 'AH', 'AE'].includes(user.role) ? ['ADMIN'] : []), ...(['MD', 'PC', 'AH', 'BH', 'ABDH', 'DISCOM', 'BE', 'ACCOUNTANT'].includes(user.role) ? ['BANK'] : [])];
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const followUpCounts = kinds.length ? await ProcessCaseModel.aggregate([{ $match: match }, { $unwind: '$followUps' }, { $match: { 'followUps.kind': { $in: kinds }, 'followUps.status': 'OPEN' } }, { $group: { _id: null, pending: { $sum: 1 }, overdue: { $sum: { $cond: [{ $lt: ['$followUps.dueAt', today] }, 1, 0] } } } }]).option({ maxTimeMS: 10000 }) : [];
  const result: Record<string, unknown> = { total: byStatus.reduce((sum, row) => sum + row.count, 0), byStatus: byStatus.map(row => ({ status: row._id, count: row.count })), pendingFollowUps: followUpCounts[0]?.pending ?? 0, overdueFollowUps: followUpCounts[0]?.overdue ?? 0, generatedAt: new Date() };
  const aging = await ProcessCaseModel.aggregate([
    { $match: match },
    { $project: { status: 1, statusHistory: { $filter: { input: { $ifNull: ['$history', []] }, as: 'entry', cond: { $and: [{ $eq: ['$$entry.kind', 'STATUS'] }, { $eq: ['$$entry.toStatus', '$status'] }] } } }, updatedAt: 1 } },
    { $project: { status: 1, since: { $ifNull: [{ $arrayElemAt: ['$statusHistory.at', -1] }, '$updatedAt'] } } },
    { $group: { _id: '$status', count: { $sum: 1 }, averageDays: { $avg: { $divide: [{ $subtract: [new Date(), '$since'] }, 86400000] } }, oldestDays: { $max: { $divide: [{ $subtract: [new Date(), '$since'] }, 86400000] } } } },
    { $sort: { oldestDays: -1 } }
  ]).option({ maxTimeMS: 10000 });
  result.stageAging = aging.map(row => ({ status: row._id, count: row.count, averageDays: Math.max(0, Math.floor(row.averageDays ?? 0)), oldestDays: Math.max(0, Math.floor(row.oldestDays ?? 0)) }));
  if (['MD', 'PC', 'AH'].includes(user.role)) {
    const workload = await ProcessCaseModel.aggregate([
      { $match: match }, { $project: { assignments: ['$assignedAE', '$assignedBE', '$assignedOE', '$assignedVendor'] } },
      { $unwind: '$assignments' }, { $match: { assignments: { $type: 'objectId' } } },
      { $group: { _id: '$assignments', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 100 }
    ]).option({ maxTimeMS: 10000 });
    const people = await ProcessUserModel.find({ _id: { $in: workload.map(row => row._id) } }).select('name role').lean();
    const byId = new Map(people.map(person => [person._id.toString(), person]));
    result.assignedWorkload = workload.map(row => ({ userId: row._id, name: byId.get(row._id.toString())?.name ?? 'Unknown', role: byId.get(row._id.toString())?.role ?? '', count: row.count }));
  }
  if (['MD', 'PC', 'AH', 'BH', 'ABDH', 'DISCOM', 'BE', 'ACCOUNTANT'].includes(user.role)) {
    const amount = (paise: string, rupees: string) => ({ $ifNull: [paise, { $round: [{ $multiply: [{ $ifNull: [rupees, 0] }, 100] }, 0] }] });
    const totals = await ProcessCaseModel.aggregate([{ $match: match }, { $project: { sanctioned: amount('$loanAmountPaise', '$loanAmount'), pending: amount('$pendingDisbursement.amountPaise', '$pendingDisbursement.amount'), paid: { $sum: { $map: { input: { $ifNull: ['$disbursements', []] }, as: 'p', in: amount('$$p.amountPaise', '$$p.amount') } } } } }, { $group: { _id: null, sanctionedPaise: { $sum: '$sanctioned' }, verifiedPaise: { $sum: '$paid' }, pendingPaise: { $sum: '$pending' } } }]).option({ maxTimeMS: 10000 });
    const financial = totals[0] ?? { sanctionedPaise: 0, verifiedPaise: 0, pendingPaise: 0 };
    const { sanctionedPaise, verifiedPaise, pendingPaise } = financial;
    if (![sanctionedPaise, verifiedPaise, pendingPaise].every(n => Number.isSafeInteger(n) && n >= 0) || verifiedPaise + pendingPaise > sanctionedPaise) fail(503, 'Financial totals require reconciliation');
    result.financialSummary = { sanctionedPaise, verifiedPaise, pendingPaise, remainingPaise: sanctionedPaise - verifiedPaise };
  }
  res.json(result);
};

export const getApiReportsCasesXlsx: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const rows = await ProcessCaseModel.find(await reportingFilter(req)).select('customer customerSource status createdAt updatedAt').sort({ _id: 1 }).limit(5001).lean();
  if (rows.length > 5000) fail(400, 'Report exceeds 5000 cases; narrow the date range');
  await populateCustomers(rows);
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Cases');
  sheet.columns = [{ header: 'Customer code', key: 'code', width: 25 }, { header: 'Customer name', key: 'name', width: 35 }, { header: 'Status', key: 'status', width: 30 }, { header: 'Created', key: 'created', width: 25 }, { header: 'Updated', key: 'updated', width: 25 }];
  const safe = (value: unknown) => { const s = typeof value === 'string' ? value : ''; return /^[\s]*[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
  for (const row of rows) { const customer = row.customer as unknown as { customerName?: string; customerCode?: string } | null; sheet.addRow({ code: safe(customer?.customerCode), name: safe(customer?.customerName), status: row.status === 'BANK_LOAN_DONE' ? 'Bank Loan Online Done' : row.status, created: row.createdAt?.toISOString(), updated: row.updatedAt?.toISOString() }); }
  const bytes = await book.xlsx.writeBuffer();
  res.set('Content-Disposition', 'attachment; filename="process-hub-cases.xlsx"').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(bytes));
};

async function reportingFilter(req: Request, aggregate = false): Promise<Record<string, unknown>> {
  const user = actor(req), scope = user.role === 'ACCOUNTANT' ? caseReadVisibility(user.role, user.id) : caseVisibility(user.role, user.id);
  if (aggregate) for (const key of ['assignedAE', 'assignedBE', 'assignedOE', 'assignedVendor', 'assignedCP', 'assignedRM']) if (typeof scope[key] === 'string') scope[key] = new Types.ObjectId(scope[key] as string);
  const filters: Record<string, unknown>[] = [scope];
  if (req.query.status !== undefined) {
    if (typeof req.query.status !== 'string' || !STATUSES.includes(req.query.status as ProcessStatus)) fail(400, 'Invalid status');
    filters.push({ status: req.query.status });
  }
  const from = req.query.from === undefined ? undefined : dateOnly(req.query.from);
  const to = req.query.to === undefined ? undefined : dateOnly(req.query.to);
  if (from && to && from > to) fail(400, 'Invalid date range');
  if (from || to) filters.push({ createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lt: new Date(to.getTime() + 86400000) } : {}) } });
  for (const name of ['employee', 'vendor'] as const) if (req.query[name] !== undefined) {
    const value = new Types.ObjectId(id(req.query[name]));
    filters.push(name === 'vendor' ? { assignedVendor: value } : { $or: [{ assignedAE: value }, { assignedBE: value }, { assignedOE: value }] });
  }
  if (req.query.bank !== undefined) {
    requireRole(user, 'MD', 'PC', 'AH', 'BH', 'BE', 'ACCOUNTANT');
    const bank = text(req.query.bank, 120);
    if (!bank || bank !== req.query.bank) fail(400, 'Invalid bank');
    filters.push({ 'bankProgress.bankName': { $regex: `^${bank.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } });
  }
  if (req.query.department !== undefined) {
    const department = req.query.department;
    if (typeof department !== 'string' || !['ADMIN', 'BANK', 'OPERATIONS', 'VENDOR', 'DISCOM'].includes(department)) fail(400, 'Invalid department');
    if (department === 'BANK') requireRole(user, 'MD', 'PC', 'AH', 'BH', 'BE', 'ACCOUNTANT');
    const stages = STATUSES.filter(status => status !== 'SUBSIDY_DONE' && currentDepartments(status, false).includes(department));
    // A subsidy-complete case belongs to the bank only while a loan remains outstanding.
    const outstanding = { $lt: [{ $sum: { $map: { input: { $ifNull: ['$disbursements', []] }, as: 'p', in: { $ifNull: ['$$p.amountPaise', { $multiply: [{ $ifNull: ['$$p.amount', 0] }, 100] }] } } } }, { $ifNull: ['$loanAmountPaise', { $multiply: [{ $ifNull: ['$loanAmount', 0] }, 100] }] }] };
    filters.push(department === 'BANK' ? { $or: [{ status: { $in: stages } }, { status: 'SUBSIDY_DONE', $expr: outstanding }] } : { status: { $in: stages } });
  }
  if (req.query.subsidy !== undefined) {
    requireRole(user, 'MD', 'PC', 'AH', 'BH', 'BE', 'ACCOUNTANT');
    if (typeof req.query.subsidy !== 'string' || !['SENT', 'IN_PROCESS', 'DONE'].includes(req.query.subsidy)) fail(400, 'Invalid subsidy status');
    filters.push({ 'subsidy.status': req.query.subsidy });
  }
  if (req.query.loan !== undefined) {
    requireRole(user, 'MD', 'PC', 'AH', 'BH', 'BE', 'ACCOUNTANT');
    if (typeof req.query.loan !== 'string' || !BANK_PROGRESS.includes(req.query.loan as BankProgressStatus)) fail(400, 'Invalid loan status');
    filters.push({ 'bankProgress.status': req.query.loan });
  }
  if (req.query.installation !== undefined) {
    const stages: Record<string, string[]> = { HOLD: ['INSTALLATION_HOLD'], IN_PROCESS: ['INSTALLATION_IN_PROCESS'], DONE: ['INSTALLATION_DONE','DCR_DONE','FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER','GENERATION_METER_ISSUED','GENERATION_METER_INSTALLATION_DONE','INVERTER_ON','NET_METERING_IN_PROCESS','NET_METERING_DONE','GENERATION_METER_SENT_TO_OH','GENERATION_METER_INSTALLED','INSPECTION_DONE','GENERATION_METER_ON','SENT_FOR_SUBSIDY','SUBSIDY_IN_PROCESS','SUBSIDY_DONE'] };
    if (typeof req.query.installation !== 'string' || !Object.hasOwn(stages, req.query.installation)) fail(400, 'Invalid installation status');
    filters.push(req.query.installation === 'DONE' ? { $or: [{ status: { $in: stages.DONE } }, { history: { $elemMatch: { kind: 'STATUS', toStatus: 'INSTALLATION_DONE' } } }] } : { status: { $in: stages[req.query.installation] } });
  }
  if (req.query.disbursement !== undefined) {
    requireRole(user, 'MD', 'PC', 'AH', 'BH', 'BE', 'ACCOUNTANT');
    if (typeof req.query.disbursement !== 'string' || !['NONE', 'PARTIAL', 'FULL', 'PENDING'].includes(req.query.disbursement)) fail(400, 'Invalid disbursement status');
    const sanctioned = { $ifNull: ['$loanAmountPaise', { $multiply: [{ $ifNull: ['$loanAmount', 0] }, 100] }] };
    const paid = { $sum: { $map: { input: { $ifNull: ['$disbursements', []] }, as: 'p', in: { $ifNull: ['$$p.amountPaise', { $multiply: [{ $ifNull: ['$$p.amount', 0] }, 100] }] } } } };
    const expressions: Record<string, unknown> = { NONE: { $eq: [paid, 0] }, PARTIAL: { $and: [{ $gt: [paid, 0] }, { $lt: [paid, sanctioned] }] }, FULL: { $and: [{ $gt: [sanctioned, 0] }, { $gte: [paid, sanctioned] }] }, PENDING: { $gt: [{ $ifNull: ['$pendingDisbursement.amountPaise', { $multiply: [{ $ifNull: ['$pendingDisbursement.amount', 0] }, 100] }] }, 0] } };
    filters.push({ $expr: expressions[req.query.disbursement] });
  }
  if (req.query.district !== undefined || req.query.minCapacity !== undefined || req.query.maxCapacity !== undefined) {
    const customerFilter: Record<string, unknown> = {};
    if (req.query.district !== undefined) {
      const district = text(req.query.district, 120);
      if (!district || district !== req.query.district) fail(400, 'Invalid district');
      customerFilter.district = { $regex: `^${district.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' };
    }
    const capacity = (value: unknown) => {
      if (typeof value !== 'string' || !/^\d+(?:\.\d{1,3})?$/.test(value) || Number(value) > 100000) fail(400, 'Invalid capacity');
      return Number(value);
    };
    const min = req.query.minCapacity === undefined ? undefined : capacity(req.query.minCapacity);
    const max = req.query.maxCapacity === undefined ? undefined : capacity(req.query.maxCapacity);
    if (min !== undefined && max !== undefined && min > max) fail(400, 'Invalid capacity range');
    if (min !== undefined || max !== undefined) customerFilter.requiredCapacityKW = { ...(min !== undefined ? { $gte: min } : {}), ...(max !== undefined ? { $lte: max } : {}) };
    const [processCustomers, managementCustomers] = await Promise.all([
      ProcessCustomerModel.find(customerFilter).select('_id').limit(10001).lean(),
      CustomerModel.find(customerFilter).select('_id').limit(10001).lean()
    ]);
    if (processCustomers.length > 10000 || managementCustomers.length > 10000) fail(400, 'Customer filter is too broad; narrow district or capacity');
    filters.push({ $or: [{ customerSource: 'PROCESS', customer: { $in: processCustomers.map(c => c._id) } }, { customerSource: { $ne: 'PROCESS' }, customer: { $in: managementCustomers.map(c => c._id) } }] });
  }
  return { $and: filters };
}
