import { isChhattisgarh } from '../process/ppa.js';
import { PROCESS_ROLE_LABELS } from '../process/roles.js';
import { BANK_PDF_CHECKLIST } from '../process/bank-pdf-checklist.js';
import { panelStages, panelRoles, type DepartmentPanel } from '../process/department-panels.js';
import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { CustomerDocumentModel } from '../models/customer-document.model.js';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { caseReadVisibility,isAssigned,visibleCaseStages,overviewCaseStages } from '../process/access.js';
import { toPaise,verifiedPaise } from '../process/money.js';
import { decodeCaseCursor,encodeCaseCursor } from '../process/pagination.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { type ProcessRole } from '../process/roles.js';
import { currentResponsibleRoles } from '../process/tasks.js';
import { availableTransitions,type ProcessStatus } from '../process/workflow.js';
import { availableCaseActions,actor,assistantDispatchReviewReady,bankApprovalVerified,vendorQuotationVerified,currentDisbursementProof,disbursementProofVerified,caseResponse,dateOnly,documentReadiness,fail,getCase,id,notifyCase,populateCustomers,requireRole,resolveActivityNames,text } from './api.shared.js';

export const getApiCases: RequestHandler = async (req, res) => {
  const rows = await ProcessCaseModel.find(caseReadVisibility(actor(req).role, actor(req).id)).select(actor(req).role === 'VDR' ? 'customer customerSource status updatedAt assignedAE' : 'customer customerSource status subsidy.status updatedAt assignedAE').sort({ updatedAt: -1 }).limit(200).lean();
  await Promise.all([populateCustomers(rows), ProcessCaseModel.populate(rows, { path: 'assignedAE', select: 'name' })]); res.json(rows);
};

export const getApiCasesPage: RequestHandler = async (req, res) => {
  const rawLimit = req.query.limit;
  if (rawLimit !== undefined && (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit))) fail(400, 'Invalid page size');
  const limit = rawLimit === undefined ? 100 : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) fail(400, 'Page size must be between 1 and 200');
  let cursor: ReturnType<typeof decodeCaseCursor>;
  try { cursor = decodeCaseCursor(req.query.cursor); } catch { return fail(400, 'Invalid cursor'); }
  const filter = caseReadVisibility(actor(req).role, actor(req).id);
  if (req.query.vendor !== undefined) {
    const vendor = new Types.ObjectId(id(req.query.vendor));
    filter.$and = [...((filter.$and as Record<string, unknown>[] | undefined) ?? []), { $or: [{ assignedVendor: vendor }, { assignedVendor: null, selectedVendor: vendor }] }];
  }
  if (req.query.state !== undefined) {
    if (typeof req.query.state !== 'string' || !req.query.state.trim() || req.query.state.trim().length > 120) fail(400, 'Invalid customer state');
    const escaped = req.query.state.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const state = new RegExp(`^\\s*${escaped}\\s*$`, 'i');
    const [management, process] = await Promise.all([
      CustomerModel.find({ state }).select('_id').lean(),
      ProcessCustomerModel.find({ state }).select('_id').lean()
    ]);
    filter.$and = [...((filter.$and as Record<string, unknown>[] | undefined) ?? []), { $or: [
      { customerSource: { $ne: 'PROCESS' }, customer: { $in: management.map(item => item._id) } },
      { customerSource: 'PROCESS', customer: { $in: process.map(item => item._id) } }
    ] }];
  }
  if (req.query.district !== undefined) {
    if (typeof req.query.district !== 'string' || !req.query.district.trim() || req.query.district.trim().length > 120) fail(400, 'Invalid customer district');
    const escaped = req.query.district.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const district = new RegExp(`^\\s*${escaped}\\s*$`, 'i');
    const [management, process] = await Promise.all([
      CustomerModel.find({ district }).select('_id').lean(),
      ProcessCustomerModel.find({ district }).select('_id').lean()
    ]);
    filter.$and = [...((filter.$and as Record<string, unknown>[] | undefined) ?? []), { $or: [
      { customerSource: { $ne: 'PROCESS' }, customer: { $in: management.map(item => item._id) } },
      { customerSource: 'PROCESS', customer: { $in: process.map(item => item._id) } }
    ] }];
  }
  const panel = req.query.panel;
  if (panel !== undefined && (!panelRoles.includes(actor(req).role as typeof panelRoles[number]) || (panel !== 'BANK' && panel !== 'DISCOM'))) fail(400, 'Invalid department panel');
  const allowedStages = panel ? panelStages[panel as DepartmentPanel] : undefined;
  if (allowedStages) filter.$and = [...((filter.$and as Record<string, unknown>[] | undefined) ?? []), { status: { $in: allowedStages } }];
  const from = req.query.from === undefined ? undefined : dateOnly(req.query.from);
  const to = req.query.to === undefined ? undefined : dateOnly(req.query.to);
  if (from && to && from > to) fail(400, 'From date must not be after to date');
  if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: new Date(to.getTime() + 86400000) } : {}) };
  if (req.query.search !== undefined) {
    if (typeof req.query.search !== 'string' || req.query.search.trim().length > 120) fail(400, 'Invalid search');
    const term = (req.query.search as string).trim();
    if (term) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(escaped, 'i');
      const criteria = { $or: [{ customerName: match }, { customerCode: match }, { mobileNumber: match }] };
      const [management, process] = await Promise.all([CustomerModel.find(criteria).select('_id').lean(), ProcessCustomerModel.find(criteria).select('_id').lean()]);
      filter.$and = [...((filter.$and as Record<string, unknown>[] | undefined) ?? []), { $or: [
        { customerSource: { $ne: 'PROCESS' }, customer: { $in: management.map(item => item._id) } },
        { customerSource: 'PROCESS', customer: { $in: process.map(item => item._id) } }
      ] }];
    }
  }
  const stage = req.query.stage;
  if (stage !== undefined && (typeof stage !== 'string' || (!visibleCaseStages(actor(req).role, actor(req).id).includes(stage as ProcessStatus) || (!!allowedStages && !allowedStages.includes(stage as ProcessStatus))))) fail(400, 'Invalid stage');
  // Aggregation does not perform Mongoose's normal ObjectId casting.
  const countFilter = { ...filter };
  for (const field of ['assignedAE', 'assignedABDH', 'assignedBE', 'assignedAOH', 'assignedOE', 'assignedVendor', 'assignedCP', 'assignedRM']) {
    if (typeof countFilter[field] === 'string') countFilter[field] = new Types.ObjectId(countFilter[field] as string);
  }
  const counts = await ProcessCaseModel.aggregate<{ _id: string; count: number }>([
    { $match: countFilter }, { $group: { _id: '$status', count: { $sum: 1 } } }
  ]);
  const stageCounts = counts.map(row => ({ status: row._id, count: row.count }));
  const total = stage ? stageCounts.find(row => row.status === stage)?.count ?? 0 : stageCounts.reduce((sum, row) => sum + row.count, 0);
  if (stage) filter.$and = [...((filter.$and as Record<string, unknown>[] | undefined) ?? []), { status: stage }];
  if (cursor) filter.$or = [{ updatedAt: { $lt: cursor.updatedAt } }, { updatedAt: cursor.updatedAt, _id: { $lt: cursor.id } }];
  const showAssignments = ['BH', 'ABDH', 'DISCOM'].includes(actor(req).role);
  const showMeterAssignee = ['OH', 'AOH'].includes(actor(req).role);
  const fields = 'customer customerSource status subsidy.status updatedAt assignedAE assignedABDH assignedAOH assignedOE generationMeterAssignee assignedVendor selectedVendor bankAssignee bankAssigneeRole discomAssignee discomAssigneeRole';
  const rows = await ProcessCaseModel.find(filter).select(fields).sort({ updatedAt: -1, _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  await Promise.all([populateCustomers(items), ProcessCaseModel.populate(items, [{ path: 'assignedAE', select: 'name' }, ...(showAssignments ? [{ path: 'bankAssignee', select: 'name role' }, { path: 'discomAssignee', select: 'name role' }] : []), ...(showMeterAssignee ? [{ path: 'generationMeterAssignee', select: 'name' }] : [])])]);
  const ownerFields = ['assignedAE','assignedABDH','assignedAOH','assignedOE','generationMeterAssignee','assignedVendor','selectedVendor','bankAssignee','discomAssignee'] as const;
  const ownerIds = items.flatMap(item => ownerFields.map(field => { const value = item[field] as unknown; return value && typeof value === 'object' && '_id' in value ? String(value._id) : value ? String(value) : ''; }).filter(Boolean));
  const ownerUsers = await ProcessUserModel.find({ isActive: true, $or: [{ _id: { $in: ownerIds } }, { role: { $in: ['AH','BH','ABDH','OH','AOH'] } }] }).select('name role').sort({name:1,_id:1}).lean();
  const findUser = (value: unknown) => { const key = value && typeof value === 'object' && '_id' in value ? String(value._id) : String(value ?? ''); return ownerUsers.find(user => String(user._id) === key); };
  const stageItems = items.map(item => {
    const status = item.status as ProcessStatus;
    const isBank = ['BANK_LOAN','BANK_LOAN_DONE','DOCUMENT_SUBMITTED_TO_BANK','PHS_DONE','LOAN_SANCTION_DONE','DISBURSEMENT_REJECTED'].includes(status);
    const person = isBank ? item.bankAssignee : item.discomAssignee;
    const personRole = isBank ? item.bankAssigneeRole : item.discomAssigneeRole;
    const ownerRoles = currentResponsibleRoles(status, false);
    const owners = ownerRoles.flatMap<{role:ProcessRole;name:string|null;scope:string}>(role => {
      if ((role === 'CP' || role === 'BE') && personRole && personRole !== role) return [];
      const value = role === 'AE' ? item.assignedAE : role === 'BH' ? item.assignedABDH : role === 'OH' ? item.assignedAOH : role === 'OE' ? (['GENERATION_METER_ISSUED','GENERATION_METER_INSTALLATION_DONE','INVERTER_ON'].includes(status) ? item.generationMeterAssignee : item.assignedOE) : role === 'VDR' ? (item.assignedVendor || item.selectedVendor) : role === 'CP' || role === 'BE' ? person : undefined;
      const assigned = findUser(value);
      if (assigned) return [{ role: assigned.role, name: assigned.name, scope: 'assigned' }];
      const teamRoles = role === 'AH' ? ['AH'] : role === 'BH' ? ['BH','ABDH'] : role === 'OH' ? ['OH','AOH'] : [];
      const team = ownerUsers.filter(user => teamRoles.includes(user.role));
      return team.length ? team.map(user => ({role:user.role,name:user.name,scope:'team'})) : [{role,name:null,scope:teamRoles.length?'team':'unassigned'}];
    });
    const response = {...item, stageOwners: owners};
    if (actor(req).role === 'VDR') delete (response as Record<string,unknown>).subsidy;
    if (!showAssignments) { delete (response as Record<string,unknown>).bankAssignee; delete (response as Record<string,unknown>).bankAssigneeRole; delete (response as Record<string,unknown>).discomAssignee; delete (response as Record<string,unknown>).discomAssigneeRole; }
    if (!showMeterAssignee) delete (response as Record<string,unknown>).generationMeterAssignee;
    for (const field of ['assignedABDH','assignedAOH','assignedOE','assignedVendor','selectedVendor']) delete (response as Record<string,unknown>)[field];
    return response;
  });
  const last = items[items.length - 1];
  const nextCursor = hasMore && last?.updatedAt ? encodeCaseCursor(last.updatedAt, last._id) : null;
  res.json({ items: stageItems, nextCursor, total, stageCounts, visibleStages: visibleCaseStages(actor(req).role, actor(req).id).filter(s=>!allowedStages||allowedStages.includes(s)), overviewStages: overviewCaseStages(actor(req).role, actor(req).id).filter(s=>!allowedStages||allowedStages.includes(s)) });
};

export const getCaseStates: RequestHandler = async (req, res) => {
  const user = actor(req);
  const references = await ProcessCaseModel.find(caseReadVisibility(user.role, user.id)).select('customer customerSource').lean();
  const managementIds = references.filter(item => item.customerSource !== 'PROCESS').map(item => item.customer);
  const processIds = references.filter(item => item.customerSource === 'PROCESS').map(item => item.customer);
  const [management, process] = await Promise.all([
    CustomerModel.distinct('state', { _id: { $in: managementIds } }),
    ProcessCustomerModel.distinct('state', { _id: { $in: processIds } })
  ]);
  const values = [...management, ...process].filter((state): state is string => typeof state === 'string').map(state => state.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
  const unique = new Map<string, string>();
  for (const state of values) if (!unique.has(state.toLocaleLowerCase())) unique.set(state.toLocaleLowerCase(), state);
  res.json([...unique.values()]);
};

export const getCaseDistricts: RequestHandler = async (req, res) => {
  const user = actor(req);
  const state = req.query.state;
  if (state !== undefined && (typeof state !== 'string' || !state.trim() || state.trim().length > 120)) fail(400, 'Invalid customer state');
  const references = await ProcessCaseModel.find(caseReadVisibility(user.role, user.id)).select('customer customerSource').lean();
  const managementIds = references.filter(item => item.customerSource !== 'PROCESS').map(item => item.customer);
  const processIds = references.filter(item => item.customerSource === 'PROCESS').map(item => item.customer);
  const [management, process] = await Promise.all([
    CustomerModel.find({ _id: { $in: managementIds } }).select('state district').lean(),
    ProcessCustomerModel.find({ _id: { $in: processIds } }).select('state district').lean()
  ]);
  const wanted = typeof state === 'string' ? state.trim().toLocaleLowerCase() : '';
  const values = [...management, ...process].filter(customer => !wanted || (customer.state || '').trim().toLocaleLowerCase() === wanted).map(customer => (customer.district || '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
  const unique = new Map<string, string>();
  for (const district of values) if (!unique.has(district.toLocaleLowerCase())) unique.set(district.toLocaleLowerCase(), district);
  res.json([...unique.values()]);
};

export const getCaseVendors: RequestHandler = async (req, res) => {
  const user = actor(req);
  const scope = caseReadVisibility(user.role, user.id);
  // Aggregation does not cast assignment IDs as normal Mongoose queries do.
  for (const field of ['assignedAE', 'assignedABDH', 'assignedBE', 'assignedAOH', 'assignedOE', 'assignedVendor', 'assignedCP', 'assignedRM']) {
    if (typeof scope[field] === 'string') scope[field] = new Types.ObjectId(scope[field] as string);
  }
  const references = await ProcessCaseModel.aggregate([
    { $match: scope },
    { $project: { vendor: { $ifNull: ['$assignedVendor', '$selectedVendor'] } } },
    { $match: { vendor: { $ne: null } } },
    { $group: { _id: '$vendor' } }
  ]);
  const vendors = await ProcessUserModel.find({ _id: { $in: references.map(row => row._id) } }).select('name').sort({ name: 1, _id: 1 }).lean();
  res.json(vendors);
};

export const postApiCases: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH');
  const customer = id(req.body?.customerId);
  if (!await CustomerModel.exists({ _id: customer })) fail(404, 'Customer not found');
  const item = await ProcessCaseModel.create({ customer, history: [{ kind: 'STATUS', actor: actor(req).id, toStatus: 'ADMIN_REVIEW', remark: 'Case created' }] });
  res.status(201).json(item);
};

export const getApiCasesByid: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req);
  const adminView = ['MD', 'PC', 'AH', 'AE'].includes(user.role);
  // Both computations read the unpopulated case. Do them before population, concurrently.
  const [actions, readiness] = await Promise.all([availableCaseActions(item, user), adminView ? documentReadiness(item) : Promise.resolve(undefined)]);
  const customerFields = (adminView || user.role === 'ACCOUNTANT')
    ? 'customerName customerCode mobileNumber alternateNumber siteAddress requiredCapacityKW panelBrand panelQuantity panelCapacity panelTechnology rate batteryInverter directInverter systemType phase category paymentMode district state email remark coApplicantName coApplicantRelation editHistory __v'
    : 'customerName customerCode mobileNumber siteAddress requiredCapacityKW panelBrand panelQuantity panelCapacity panelTechnology batteryInverter directInverter systemType phase district state';
  const peoplePaths = ['assignedAE', 'assignedABDH', 'assignedBE', 'assignedAOH', 'assignedOE', 'generationMeterAssignee', 'assignedVendor', 'selectedVendor', 'assignedCP', 'assignedRM', 'bankAssignee', 'discomAssignee'].map(path => ({ path, select: path === 'selectedVendor' && ['OH', 'AOH', 'MD', 'PC'].includes(user.role) ? 'name role mobile' : 'name role' }));
  const paymentPaths = ['MD', 'PC', 'BH', 'ABDH', 'DISCOM', 'BE', 'VDR', 'ACCOUNTANT'].includes(user.role) ? ['pendingDisbursement.submittedBy', 'disbursements.submittedBy', 'disbursements.verifiedBy', 'rejectedDisbursements.submittedBy', 'rejectedDisbursements.rejectedBy'].map(path => ({ path, select: 'name role' })) : [];
  await item.populate([{ path: 'customer', model: item.customerSource === 'PROCESS' ? ProcessCustomerModel : CustomerModel, select: customerFields }, ...peoplePaths, { path: 'history.actor', select: 'name role' }, ...paymentPaths]);
  const result = await resolveActivityNames(caseResponse(item, user));
  res.json({ ...result, ...(readiness ? { documentReadiness: readiness } : {}), availableTransitions: actions.availableTransitions, caseActions: actions });
};

export const putApiCasesByidBankChecklist: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH', 'AE'); const item = await getCase(req);
  if (item.status !== 'BANK_LOAN_DONE') fail(400, 'The checklist can be updated at Bank Loan Online Done');
  if (!Number.isSafeInteger(req.body?.expectedVersion) || req.body.expectedVersion !== (item.__v ?? 0)) fail(409, 'The case changed; reload before updating the checklist');
  const document = item.documents.find(d => d.documentType === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' && d.source === 'S3' && d.mimeType === 'application/pdf' && ['CLEAN', 'NOT_SCANNED'].includes(d.scanStatus ?? '') && d.key);
  if (!document) fail(400, 'Upload the approval PDF first');
  const checked: unknown = req.body?.checked;
  if (req.body?.reviewed !== true || !Array.isArray(checked) || checked.some(value => typeof value !== 'string' || !BANK_PDF_CHECKLIST.includes(value as typeof BANK_PDF_CHECKLIST[number])) || new Set(checked).size !== checked.length) fail(400, 'Review the approval PDF checklist before saving');
  const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
  if (!customer) fail(400, 'Customer details are unavailable');
  const includesOdisha = ['odisha', 'orissa'].includes((customer.state || '').trim().toLowerCase().replace(/[^a-z]/g, ''));
  if (!includesOdisha && checked.includes('ODISHA_METER_REFERENCE_ELECTRIC_BILL')) fail(400, 'The Odisha checklist item only applies to Odisha customers');
  item.set('bankApprovalChecklist', { document: document._id, checked, includesOdisha, reviewedBy: new Types.ObjectId(user.id), reviewedAt: new Date() });
  item.set('bankApprovalReview', undefined);
  item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: 'Approval PDF checklist reviewed', after: { documentId: document._id.toString(), checked } });
  notifyCase(item, 'Approval PDF checklist updated; review the approval letter', 'BH');
  await item.save(); res.json(caseResponse(item, user));
};

export const postApiCasesByidReview: RequestHandler = async (req, res) => {
  const reviewer = actor(req); requireRole(reviewer, 'MD', 'PC', 'AH', 'BH'); const item = await getCase(req);
  const documentId = req.body?.documentId ? id(req.body.documentId) : undefined;
  if (reviewer.role === 'BH' || reviewer.role === 'ABDH' || reviewer.role === 'DISCOM') {
    if (documentId && item.status === 'DISBURSEMENT_SUBMITTED') {
      const proof = currentDisbursementProof(item);
      if (!proof || proof._id.toString() !== documentId) fail(404, 'Current disbursement proof not found');
      const decision = text(req.body?.decision, 20);
      if (!['VERIFIED', 'REJECTED'].includes(decision)) fail(400, 'Choose VERIFIED or REJECTED');
      const review = { document: proof._id, decision: decision as 'VERIFIED' | 'REJECTED', remark: text(req.body?.remark, 1000), reviewedBy: new Types.ObjectId(reviewer.id), reviewedAt: new Date() };
      item.set('disbursementProofReview', review);
      item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(reviewer.id), actorName: reviewer.name, actorRole: reviewer.role, at: new Date(), remark: `Disbursement proof ${decision.toLowerCase()}`, after: { decision, remark: review.remark, documentId: proof._id.toString() } });
      await item.save(); return res.json(caseResponse(item, reviewer));
    }
    if (!documentId || item.status !== 'BANK_LOAN_DONE') fail(400, 'Bank approval review is available at Bank Loan Online Done');
    const document = item.documents.find(d => d._id.toString() === documentId && ['DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION'].includes(d.documentType) && d.source === 'S3' && d.mimeType === 'application/pdf' && ['CLEAN', 'NOT_SCANNED'].includes(d.scanStatus ?? '') && d.key);
    if (!document) fail(404, 'Current approval letter or vendor quotation PDF not found');
    const decision = text(req.body?.decision, 20);
    if (!['VERIFIED', 'REJECTED'].includes(decision)) fail(400, 'Choose VERIFIED or REJECTED');
    const review = { document: document._id, decision: decision as 'VERIFIED' | 'REJECTED', remark: text(req.body?.remark, 1000), reviewedBy: new Types.ObjectId(reviewer.id), reviewedAt: new Date() };
    const quotation = document.documentType === 'VENDOR_QUOTATION';
    item.set(quotation ? 'vendorQuotationReview' : 'bankApprovalReview', review);
    item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(reviewer.id), actorName: reviewer.name, actorRole: reviewer.role, at: new Date(), remark: `${quotation ? 'Vendor quotation' : 'Bank approval letter'} ${decision.toLowerCase()}`, after: { decision, remark: review.remark, documentId: document._id.toString() } });
    if (quotation) notifyCase(item, `Vendor quotation ${decision.toLowerCase()}${decision === 'REJECTED' && review.remark ? `: ${review.remark}` : ''}`.slice(0, 160), undefined, item.assignedAE ?? undefined);
    await item.save(); return res.json(caseResponse(item, reviewer));
  }
  if (documentId) {
    if (item.documents.some(d => d._id.toString() === documentId && ['DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION', 'DISBURSEMENT_PROOF'].includes(d.documentType))) fail(403, 'This document must be reviewed by BDH or ABDH');
    const decision = text(req.body?.decision, 20);
    if (!['VERIFIED', 'REJECTED'].includes(decision)) fail(400, 'Choose VERIFIED or REJECTED');
    if (!item.documents.some(d => d._id.toString() === documentId) && !(item.customerSource === 'MANAGEMENT' && await CustomerDocumentModel.exists({ _id: documentId, customer: item.customer }))) fail(404, 'Document not found');
    const review = { document: new Types.ObjectId(documentId), decision: decision as 'VERIFIED' | 'REJECTED', remark: text(req.body?.remark, 1000), reviewedBy: new Types.ObjectId(actor(req).id), reviewedAt: new Date() };
    item.set('adminReview.documentReviews', [...(item.adminReview?.documentReviews ?? []), review]);
    item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(actor(req).id), at: new Date(), after: review });
  } else {
    if (typeof req.body?.customerVerified !== 'boolean') fail(400, 'Customer verification is required');
    if (['ADMIN_REVIEW', 'QUOTATION_SENT'].includes(item.status) && req.body.customerVerified) fail(400, 'Mark Customer Verification Done after the quotation has been sent');
    const before = item.adminReview?.customerVerified ?? false;
    item.set('adminReview.customerVerified', req.body.customerVerified);
    item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(actor(req).id), at: new Date(), before: { customerVerified: before }, after: { customerVerified: req.body.customerVerified } });
  }
  await item.save(); res.json(caseResponse(item, actor(req)));
};

/** Verify an explicit snapshot of pending documents in one case write. */
export const postApiCasesByidVerifyDocuments: RequestHandler = async (req, res) => {
  const user = actor(req); requireRole(user, 'MD', 'PC', 'AH', 'BH');
  const item = await getCase(req);
  if (!Number.isSafeInteger(req.body?.expectedVersion) || req.body.expectedVersion !== (item.__v ?? 0)) fail(409, 'The case changed; reload before verifying documents');
  const input: unknown = req.body?.documentIds;
  if (!Array.isArray(input) || input.length < 1 || input.length > 200 || input.some(value => typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value))) fail(400, 'Select between 1 and 200 valid documents');
  const ids = input.map(value => String(value).toLowerCase());
  if (new Set(ids).size !== ids.length) fail(400, 'Duplicate documents are not allowed');
  const rawRemark: unknown = req.body?.remark;
  if (rawRemark !== undefined && (typeof rawRemark !== 'string' || rawRemark.trim().length > 1000)) fail(400, 'Review note must be at most 1000 characters');
  const remark = typeof rawRemark === 'string' ? rawRemark.trim() : '';
  const bankReviewer = ['BH', 'ABDH', 'DISCOM'].includes(user.role);
  const special = ['DIGITAL_APPROVAL_LETTER_AND_QUOTATION', 'VENDOR_QUOTATION', 'DISBURSEMENT_PROOF'];
  const excluded = ['PPA_AGREEMENT', 'CSPDCL_APPLICATION', 'ODISHA_INSPECTION_REPORT'];
  const management = !bankReviewer && item.customerSource === 'MANAGEMENT' ? await CustomerDocumentModel.find({ _id: { $in: ids }, customer: item.customer }).select('_id documentType').lean() : [];
  const managedById = new Map(management.map(document => [document._id.toString(), document]));
  const latest = new Map((item.adminReview?.documentReviews ?? []).map(review => [review.document.toString(), review.decision]));
  const reviews: { id: string; type: string; bank: boolean }[] = [];
  for (const documentId of ids) {
    const document = item.documents.find(doc => doc._id.toString() === documentId);
    const managed = managedById.get(documentId);
    if (!document && !managed) fail(404, 'A selected document is no longer available');
    const type = document?.documentType ?? managed?.documentType ?? '';
    if (excluded.includes(type)) fail(403, 'A selected document cannot be verified');
    if (bankReviewer) {
      if (!document || !special.includes(type)) fail(403, 'A selected document cannot be verified by your role');
      if (type === 'DISBURSEMENT_PROOF') {
        if (item.status !== 'DISBURSEMENT_SUBMITTED' || currentDisbursementProof(item)?._id.toString() !== documentId) fail(409, 'The disbursement proof is no longer current');
        if (item.disbursementProofReview?.document?.toString() === documentId && item.disbursementProofReview.decision) fail(409, 'A selected document has already been reviewed');
      } else {
        if (item.status !== 'BANK_LOAN_DONE' || document.source !== 'S3' || document.mimeType !== 'application/pdf' || !['CLEAN', 'NOT_SCANNED'].includes(document.scanStatus ?? '') || !document.key) fail(409, 'A selected bank document is no longer available for review');
        const existing = type === 'VENDOR_QUOTATION' ? item.vendorQuotationReview : item.bankApprovalReview;
        if (existing?.document?.toString() === documentId && existing.decision) fail(409, 'A selected document has already been reviewed');
      }
    } else {
      if (special.includes(type)) fail(403, 'A selected document must be reviewed by Bank and DISCOM Head');
      if (latest.has(documentId)) fail(409, 'A selected document has already been reviewed');
    }
    reviews.push({ id: documentId, type, bank: bankReviewer });
  }
  for (const document of reviews) {
    const review = { document: new Types.ObjectId(document.id), decision: 'VERIFIED' as const, remark, reviewedBy: new Types.ObjectId(user.id), reviewedAt: new Date() };
    if (document.bank) {
      const field = document.type === 'VENDOR_QUOTATION' ? 'vendorQuotationReview' : document.type === 'DISBURSEMENT_PROOF' ? 'disbursementProofReview' : 'bankApprovalReview';
      item.set(field, review);
      item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: `${document.type === 'VENDOR_QUOTATION' ? 'Vendor quotation' : document.type === 'DISBURSEMENT_PROOF' ? 'Disbursement proof' : 'Bank approval letter'} verified`, after: { decision: 'VERIFIED', remark, documentId: document.id } });
      if (document.type === 'VENDOR_QUOTATION') notifyCase(item, 'Vendor quotation verified', undefined, item.assignedAE ?? undefined);
    } else {
      item.set('adminReview.documentReviews', [...(item.adminReview?.documentReviews ?? []), review]);
      item.history.push({ kind: 'REVIEW', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), after: review });
    }
  }
  await item.save();
  res.json({ verified: reviews.length, version: item.__v ?? 0 });
};

export const postApiCasesByidAssign: RequestHandler = async (req, res) => {
  const user = actor(req), target = text(req.body?.role, 10), userId = id(req.body?.userId);
  const item = target === 'ABDH' && ['BH', 'ABDH', 'DISCOM'].includes(user.role)
    ? await ProcessCaseModel.findOne({ _id: id(req.params.id), ...caseReadVisibility(user.role, user.id) })
    : await getCase(req);
  if (!item) fail(404, 'Case not found');
  const targetRoles: Record<string, { field: 'assignedAE' | 'assignedABDH' | 'assignedBE' | 'assignedAOH' | 'assignedOE' | 'assignedVendor' | 'assignedCP' | 'assignedRM'; roles: ProcessRole[] }> = {
    AOH: { field: 'assignedAOH', roles: ['OH'] }, ABDH: { field: 'assignedABDH', roles: ['BH', 'ABDH'] }, CP: { field: 'assignedCP', roles: ['AH', 'BH', 'ABDH'] }, RM: { field: 'assignedRM', roles: ['AH'] }, AE: { field: 'assignedAE', roles: ['AH'] }, BE: { field: 'assignedBE', roles: ['BH', 'ABDH'] }, OE: { field: 'assignedOE', roles: ['OH'] }, VDR: { field: 'assignedVendor', roles: ['OH'] }
  };
  const rule = targetRoles[target]; if (!rule) return fail(400, 'Invalid assignment role');
  requireRole(user, 'MD', 'PC', ...rule.roles);
  if (target === 'CP' && ['BH', 'ABDH', 'DISCOM'].includes(user.role) && !['BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED', 'BANK_LOAN_DONE_WITH_NAME_CORRECTION', 'CORRECTION_DOCUMENT_REQUIRED', 'CORRECTION_DOCUMENT_PROVIDED', 'NAME_CORRECTION', 'NAME_CORRECTION_IN_PROCESS', 'NAME_CHANGE', 'NAME_DOCUMENT_SUBMITTED_TO_DISCOM', 'NAME_DOCUMENT_REQUIRED', 'NAME_DOCUMENT_PROVIDED', 'NAME_CHANGE_IN_PROCESS', 'DCR_DONE', 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER', 'GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON'].includes(item.status)) fail(400, 'Channel Partner assignment by BDH is available at Bank Loan Online Done and for name requests');
  if (user.role === 'AH' && ['QUOTATION_SENT', 'CUSTOMER_VERIFICATION_DONE'].includes(item.status) && target !== 'AE') fail(400, 'Assign an Admin Executive at this stage');
  if (target === 'AE' && item.status === 'ADMIN_REVIEW') fail(400, 'Send the quotation before assigning an Admin Executive');
  if (target === 'AE' && item.status !== 'QUOTATION_SENT' && !item.adminReview?.customerVerified) fail(400, 'Verify the customer details before assigning an Admin Executive');
  const discomAssignment = panelStages.DISCOM.includes(item.status as ProcessStatus);
  if (item.status === 'BANK_LOAN_DONE' && ['MD', 'PC', 'BH', 'ABDH', 'DISCOM'].includes(user.role) && ['CP', 'BE'].includes(target) && (!bankApprovalVerified(item) || !vendorQuotationVerified(item))) fail(400, 'BDH or ABDH must verify both the current Digital Approval Letter and Vendor Quotation before assigning a Channel Partner or Bank and DISCOM Executive');
  if (target === 'BE' && !discomAssignment && !bankApprovalVerified(item)) fail(400, 'BDH must verify the current Digital Approval Letter before assigning a BANK and DISCOM Executive');
  if (target === 'BE' && !discomAssignment && !['BANK_LOAN', 'BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'SUBSIDY_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status)) fail(400, 'Bank assignment is not available at this stage');
  if (target === 'AOH' && !['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE', 'MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED'].includes(item.status)) fail(400, 'Assistant Operation Head assignment is unavailable at this stage');
  if (target === 'OE' && !['MATERIAL_DISPATCHED', 'MATERIAL_UNLOADED', 'INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE'].includes(item.status)) fail(400, 'Assign an operation executive after material dispatch');
  if (target === 'VDR' && (!['DISBURSEMENT_DONE', 'SEND_TO_VENDOR', 'MATERIAL_NOT_AVAILABLE'].includes(item.status) || verifiedPaise(item.disbursements) <= 0)) fail(400, 'Vendor assignment requires a verified disbursement');
  const dcrAssignment = ['DCR_DONE', 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER', 'GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_SENT_TO_OH', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'GENERATION_METER_ON'].includes(item.status) && ['CP', 'BE'].includes(target) && ['BH', 'ABDH', 'DISCOM'].includes(user.role);
  const meterAssignment = target === 'OE' && ['GENERATION_METER_ISSUED', 'GENERATION_METER_INSTALLATION_DONE'].includes(item.status);
  if (meterAssignment && !['OH', 'AOH'].includes(user.role)) fail(403, 'Only OH or AOH can assign generation meter installation');
  const discomTaskAssignment = discomAssignment && ['CP', 'BE'].includes(target) && ['BH', 'ABDH', 'DISCOM'].includes(user.role);
  if (dcrAssignment) {
    const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
    if (!customer) fail(400, 'Customer details are unavailable');
    const state = (customer.state ?? '').toLowerCase().replace(/[^a-z]/g, '');
    const required = isChhattisgarh(customer.state) ? 'PPA_AGREEMENT' : ['odisha', 'orissa'].includes(state) ? 'ODISHA_INSPECTION_REPORT' : undefined;
    if (required && !item.documents.some(d => d.documentType === required && d.source === 'S3' && d.key && (required !== 'ODISHA_INSPECTION_REPORT' || d.mimeType === 'application/pdf'))) fail(400, required === 'PPA_AGREEMENT' ? 'Generate the Chhattisgarh PPA before assigning the DISCOM task' : 'Upload the Odisha inspection report PDF before assigning the DISCOM task');
  }
  const assignee = await ProcessUserModel.findOne({ _id: userId, role: target as ProcessRole, isActive: true }).select('name').lean();
  if (!assignee) fail(400, 'An active user with the selected role is required');
  const bankAssignment = ['BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED'].includes(item.status) && ['CP', 'BE'].includes(target) && ['MD', 'PC', 'BH', 'ABDH', 'DISCOM'].includes(user.role);
  const before = (bankAssignment ? item.bankAssignee : discomTaskAssignment ? item.discomAssignee : meterAssignment ? item.generationMeterAssignee : item[rule.field])?.toString();
  const previousRole = bankAssignment ? item.bankAssigneeRole : discomTaskAssignment ? item.discomAssigneeRole : target;
  const reason = text(req.body?.reason, 1000);
  if (before && before !== userId && !reason) fail(400, 'A reason is required when reassigning');
  if (before === userId) return res.json(caseResponse(item, user));
  const previousUser = before ? await ProcessUserModel.findById(before).select('name').lean() : null;
  if (bankAssignment) {
    item.set('bankAssignee', new Types.ObjectId(userId));
    item.set('bankAssigneeRole', target);
  } else if (meterAssignment) item.set('generationMeterAssignee', new Types.ObjectId(userId));
  else if (discomTaskAssignment) { item.set('discomAssignee', new Types.ObjectId(userId)); item.set('discomAssigneeRole', target); }
  else item.set(rule.field, new Types.ObjectId(userId));
  item.history.push({ kind: 'ASSIGNMENT', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: reason, before: { role: previousRole, userId: before, userName: before ? previousUser?.name || 'Unknown user' : 'Unassigned' }, after: { role: target, userId, userName: assignee.name } });
  notifyCase(item, `Case assigned to ${PROCESS_ROLE_LABELS[target as ProcessRole]}`, undefined, new Types.ObjectId(userId));
  await item.save(); res.json(caseResponse(item, actor(req)));
};

export const getBankLoanVendors: RequestHandler = async (req, res) => {
  requireRole(actor(req), 'MD', 'PC', 'AH', 'AE');
  const item = await getCase(req);
  if (!['LOGIN_DONE', 'NAME_MODIFICATION_DONE', 'NAME_CORRECTION_DONE', 'BANK_LOAN'].includes(item.status)) fail(400, 'Vendor selection is unavailable at this stage');
  res.json(await ProcessUserModel.find({ role: 'VDR', isActive: true }).select('name').sort({ name: 1 }).lean());
};
