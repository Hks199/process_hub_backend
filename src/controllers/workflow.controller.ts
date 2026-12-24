import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { CustomerModel } from '../models/customer.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { isChhattisgarh } from '../process/ppa.js';
import type { RequestHandler } from 'express';
import { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { isAssigned } from '../process/access.js';
import { BANK_PDF_CHECKLIST } from '../process/bank-pdf-checklist.js';
import { describeBankDocumentReadiness } from '../process/document-readiness.js';
import { parseMeteringDetails } from '../process/metering.js';
import { canVerifyDisbursement,toPaise,verifiedPaise } from '../process/money.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessSettingModel } from '../process/process-setting.model.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { parseSubsidyDetails } from '../process/subsidy.js';
import { STATUSES,validateTransition,type ProcessStatus } from '../process/workflow.js';
import { actor,availableCaseActions,assistantDispatchReviewReady,bankApprovalVerified,vendorQuotationVerified,disbursementProofVerified,bucket,caseResponse,dateOnly,documentReadiness,fail,getCase,getCustomerCase,notifyTransition,resolveActivityNames,s3,text } from './api.shared.js';

export const getApiCasesByidAvailableActions: RequestHandler = async (req, res) => { res.json(await availableCaseActions(await getCase(req), actor(req))); };

export const getApiCustomersBycustomerIdAvailableActions: RequestHandler = async (req, res) => { res.json(await availableCaseActions(await getCustomerCase(req), actor(req))); };

export const getApiCasesByidTimeline: RequestHandler = async (req, res) => {
  const item = await getCase(req);
  await item.populate('history.actor', 'name role');
  const result = await resolveActivityNames(caseResponse(item, actor(req)));
  res.json({ caseId: item.id, items: result.history });
};

export const getApiCustomersBycustomerIdTimeline: RequestHandler = async (req, res) => {
  const item = await getCustomerCase(req);
  await item.populate('history.actor', 'name role');
  const result = await resolveActivityNames(caseResponse(item, actor(req)));
  res.json({ caseId: item.id, items: result.history });
};

export const transitionCase: RequestHandler = async (req, res) => {
  const item = await getCase(req), user = actor(req), to = text(req.body?.status, 50) as ProcessStatus;
  const key = req.get('Idempotency-Key');
  if (key !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) fail(400, 'Invalid idempotency key');
  const keyHash = key ? createHash('sha256').update(`${user.id}\0${key}`).digest('hex') : undefined;
  const commandHash = keyHash ? createHash('sha256').update(stableJson(req.body)).digest('hex') : undefined;
  const previous = keyHash ? item.history.find(entry => entry.idempotencyKeyHash === keyHash) : undefined;
  if (previous) {
    if (previous.commandHash !== commandHash) fail(409, 'Idempotency key was already used for a different transition');
    return res.json(caseResponse(item, user));
  }
  const expectedVersion: unknown = req.body?.expectedVersion;
  if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0)) fail(400, 'Invalid expected version');
  if (expectedVersion !== undefined && expectedVersion !== (item.__v ?? 0)) fail(409, 'The case changed; reload and try again');
  if (!STATUSES.includes(to)) fail(400, 'Invalid status');
  const keys: string[] = Array.isArray(req.body?.attachmentKeys) ? req.body.attachmentKeys.map((k: unknown) => text(k, 300)) : [];
  if (keys.length > 100 || new Set(keys).size !== keys.length) fail(400, 'Invalid attachments');
  const totalPaidPaise = verifiedPaise(item.disbursements);
  const storedLoanPaise = item.loanAmountPaise ?? toPaise(item.loanAmount ?? 0);
  const amount = Number(req.body?.disbursementAmount), loanAmount = Number(req.body?.loanAmount);
  const assigned = isAssigned(user.role, user.id, item);
  if (to === 'BANK_LOAN_DONE' && item.status !== 'BANK_LOAN') {
    const readiness = await documentReadiness(item);
    if (!readiness.ready) fail(400, describeBankDocumentReadiness(readiness));
  }
  let minimumInstallationPhotos = 20;
  if (to === 'INSTALLATION_DONE') {
    const configured = await ProcessSettingModel.findOne({ key: 'min_installation_photos' }).lean();
    if (configured) {
      const value = configured.values?.[0];
      if (configured.values?.length !== 1 || typeof value !== 'string' || !/^(?:[1-9]\d?|100)$/.test(value)) fail(503, 'The configured installation photo minimum is invalid');
      minimumInstallationPhotos = Number(value);
    }
  }
  if ((item.status === 'DCR_DONE' || item.status === 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER' || item.status === 'INSPECTION_DONE') && !(await availableCaseActions(item, user)).availableTransitions.includes(to)) fail(400, 'This transition is unavailable for the assigned user, case stage or customer state');
  try { validateTransition({ from: item.status as ProcessStatus, to, role: user.role, assigned, remark: text(req.body?.remark, 1000), utr: text(req.body?.utr, 100), loanAmount, disbursementAmount: amount, attachmentKeys: keys, minimumInstallationPhotos, hasOutstandingLoan: storedLoanPaise > totalPaidPaise }); }
  catch (error) { return fail(400, (error as Error).message); }
  if (item.status === 'DCR_DONE' && to === 'FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER') {
    const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
    if (!customer) fail(400, 'Customer details are unavailable');
    const state = (customer.state ?? '').toLowerCase().replace(/[^a-z]/g, '');
    const required = isChhattisgarh(customer.state) ? 'PPA_AGREEMENT' : ['odisha', 'orissa'].includes(state) ? 'ODISHA_INSPECTION_REPORT' : undefined;
    if (required && !item.documents.some(d => d.documentType === required && d.source === 'S3' && d.key && (required !== 'ODISHA_INSPECTION_REPORT' || d.mimeType === 'application/pdf'))) fail(400, 'Generate the required state document before continuing');
    if (!item.discomAssignee) fail(400, 'Assign a Channel Partner or Bank and DISCOM Executive before continuing');
  }
  if (to === 'QUOTATION_SENT' && !item.documents.some(d => d.documentType === 'CUSTOMER_QUOTATION' && d.source === 'S3' && d.key)) fail(400, 'Generate a customer quotation before marking it sent');
  if (item.status === 'CUSTOMER_VERIFICATION_DONE' && ['LOGIN_DONE', 'NAME_CHANGE', 'NAME_CORRECTION'].includes(to) && (!item.adminReview?.customerVerified || !item.assignedAE)) fail(400, 'Verify customer details and assign an admin executive before continuing');
  if (to === 'CUSTOMER_VERIFICATION_DONE') item.set('adminReview.customerVerified', true);
  let loginReference = '';
  let electricityArrearsPaise: number | undefined;
  if (to === 'LOGIN_DONE') {
    try { electricityArrearsPaise = toPaise(req.body?.electricityArrears); } catch { return fail(400, 'Enter electricity bill arrears as a non-negative amount with up to two decimal places'); }
    const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
    if (!customer) fail(400, 'Customer details are unavailable');
    const odisha = ['odisha', 'orissa'].includes((customer.state || '').trim().toLowerCase().replace(/[^a-z]/g, ''));
    if (odisha && (typeof req.body?.loginReference !== 'string' || !req.body.loginReference.trim() || req.body.loginReference.trim().length > 120)) fail(400, 'Enter an Odisha reference number of up to 120 characters');
    loginReference = odisha ? req.body.loginReference.trim() : '';
    const certificates = item.pendingUploads.filter(p => keys.includes(p.key) && p.kind === 'LOGIN_CERTIFICATE' && p.uploadedBy.toString() === user.id && p.uploadedAt && p.sha256 && p.size);
    if (odisha && certificates.length !== 1) fail(400, 'Upload one login certificate for this Odisha customer');
    if (!odisha && keys.length) fail(400, 'A login certificate is only required for Odisha customers');
    if (odisha && keys.length !== 1) fail(400, 'Select exactly one login certificate');
    item.set('loginDetails', { referenceNumber: loginReference, electricityArrearsPaise, recordedBy: new Types.ObjectId(user.id), recordedAt: new Date() });
  }
  if (to === 'DOCUMENT_SUBMITTED_TO_BANK' && !bankApprovalVerified(item)) fail(400, 'BDH must verify the current Digital Approval Letter before bank submission');
  if (to === 'DOCUMENT_SUBMITTED_TO_BANK' && !vendorQuotationVerified(item)) fail(400, 'BDH or ABDH must verify the current Vendor Quotation before bank submission');
  if (to === 'DOCUMENT_SUBMITTED_TO_BANK' && user.role === 'BE' && !item.bankAssignee) fail(400, 'Assign a BANK and DISCOM Executive before submitting documents to the bank');
  if (to === 'DOCUMENT_SUBMITTED_TO_BANK' && (!item.bankProgress?.status || ['NOT_STARTED', 'DOCUMENT_PREPARATION'].includes(item.bankProgress.status))) item.set('bankProgress.status', 'DOCUMENT_SENT_TO_BANK');
  let selectedBankVendor: { _id: Types.ObjectId; name: string } | null = null;
  if (to === 'BANK_LOAN_DONE') {
    if (typeof req.body?.bankName !== 'string' || !req.body.bankName.trim() || req.body.bankName.trim().length > 120) fail(400, 'Enter the bank name (up to 120 characters)');
    if (typeof req.body?.bankIfscCode !== 'string' || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(req.body.bankIfscCode.trim().toUpperCase())) fail(400, 'Enter a valid 11-character bank IFSC code');
    item.set('bankProgress.bankName', req.body.bankName.trim());
    item.set('bankProgress.ifscCode', req.body.bankIfscCode.trim().toUpperCase());
    const document = item.documents.find(d => d.documentType === 'DIGITAL_APPROVAL_LETTER_AND_QUOTATION' && d.source === 'S3' && d.mimeType === 'application/pdf' && ['CLEAN', 'NOT_SCANNED'].includes(d.scanStatus ?? '') && d.key);
    if (!document) fail(400, 'Upload the Digital Approval Letter PDF before marking Bank Loan Online Done');
    const vendorQuotation = item.documents.find(d => d.documentType === 'VENDOR_QUOTATION' && d.source === 'S3' && d.mimeType === 'application/pdf' && ['CLEAN', 'NOT_SCANNED'].includes(d.scanStatus ?? '') && d.key);
    if (!vendorQuotation) fail(400, 'Upload the Vendor Quotation PDF before marking Bank Loan Online Done');
    const checked: unknown = req.body?.bankPdfChecklist;
    if (req.body?.bankPdfChecklistReviewed !== true || !Array.isArray(checked) || checked.some(value => typeof value !== 'string' || !BANK_PDF_CHECKLIST.includes(value as typeof BANK_PDF_CHECKLIST[number])) || new Set(checked).size !== checked.length) fail(400, 'Review the approval PDF checklist before continuing');
    const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
    if (!customer) fail(400, 'Customer details are unavailable');
    const includesOdisha = ['odisha', 'orissa'].includes((customer.state || '').trim().toLowerCase().replace(/[^a-z]/g, ''));
    if (!includesOdisha && checked.includes('ODISHA_METER_REFERENCE_ELECTRIC_BILL')) fail(400, 'The Odisha checklist item only applies to Odisha customers');
    item.set('bankApprovalChecklist', { document: document._id, checked, includesOdisha, reviewedBy: new Types.ObjectId(user.id), reviewedAt: new Date() });
  }
  if (['BANK_LOAN_DONE', 'BANK_LOAN_DONE_WITH_NAME_CORRECTION'].includes(to)) {
    if (!Types.ObjectId.isValid(req.body?.vendorId)) fail(400, 'Choose an active vendor');
    selectedBankVendor = await ProcessUserModel.findOne({ _id: req.body.vendorId, role: 'VDR', isActive: true }).select('name').lean();
    if (!selectedBankVendor) fail(400, 'Choose an active vendor');
    item.selectedVendor = selectedBankVendor._id;
  }
  let stageDetails: Record<string, string | Date>;
  try { stageDetails = parseMeteringDetails(to, req.body?.stageDetails); }
  catch (error) { return fail(400, (error as Error).message); }
  for (const [field, value] of Object.entries(stageDetails)) item.set(`metering.${field}`, value);
  let subsidyDetails: Record<string, string | number | Date>;
  try { subsidyDetails = parseSubsidyDetails(to, req.body?.subsidyDetails); }
  catch (error) { return fail(400, (error as Error).message); }
  if (to === 'SUBSIDY_DONE' && subsidyDetails.completionDate instanceof Date && item.subsidy?.submittedDate && subsidyDetails.completionDate < item.subsidy.submittedDate) fail(400, 'Subsidy completion date cannot be before the submission date');
  for (const [field, value] of Object.entries(subsidyDetails)) item.set(`subsidy.${field}`, value);
  if (to === 'SENT_FOR_SUBSIDY' || to === 'SUBSIDY_IN_PROCESS' || to === 'SUBSIDY_DONE') {
    item.set('subsidy.status', to === 'SENT_FOR_SUBSIDY' ? 'SENT' : to === 'SUBSIDY_IN_PROCESS' ? 'IN_PROCESS' : 'DONE');
    item.set('subsidy.updatedAt', new Date());
    if (to === 'SENT_FOR_SUBSIDY') item.set('subsidy.submittedBy', new Types.ObjectId(user.id));
    if (to === 'SUBSIDY_DONE') item.set('subsidy.completedBy', new Types.ObjectId(user.id));
  }
  if (['INSTALLATION_HOLD', 'INSTALLATION_IN_PROCESS', 'INSTALLATION_DONE'].includes(to) && !item.assignedOE) fail(400, 'Assign an operation executive before updating installation');
  let vendorHandoff: { vendor: string } | undefined;
  if (to === 'SEND_TO_VENDOR') {
    if (!assistantDispatchReviewReady(item)) fail(400, 'The Assistant Operation Head must save the dispatch review with customer and vendor verification set to Yes before processing dispatch');
    if (totalPaidPaise <= 0) fail(400, 'A verified disbursement is required before sending to the vendor');
    // New cases use the vendor selected during loan processing. Legacy cases may already have a vendor assignment.
    const vendorId = item.selectedVendor ?? item.assignedVendor;
    if (!vendorId) fail(400, 'Select or assign a vendor before sending the case');
    const vendor = await ProcessUserModel.findOne({ _id: vendorId, role: 'VDR', isActive: true }).select('name').lean();
    if (!vendor) fail(400, 'The selected vendor is inactive or unavailable; contact an administrator');
    vendorHandoff = { vendor: vendor.name };
    const previousId = item.assignedVendor?.toString();
    if (previousId !== vendor._id.toString()) {
      const previous = previousId ? await ProcessUserModel.findById(previousId).select('name').lean() : null;
      item.assignedVendor = vendor._id;
      item.history.push({ kind: 'ASSIGNMENT', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, at: new Date(), remark: 'Vendor assigned automatically when the case was sent', before: { role: 'VDR', userId: previousId, userName: previousId ? previous?.name || 'Unknown user' : 'Unassigned' }, after: { role: 'VDR', userId: vendor._id.toString(), userName: vendor.name } });
    }
  }
  let dispatchUpdate: { expectedDispatchDate?: Date; remark: string; updatedBy: Types.ObjectId; updatedAt: Date; dispatchedAt?: Date } | undefined;
  if (to === 'MATERIAL_DISPATCHED') {
    dispatchUpdate = { ...(item.vendorDispatch?.expectedDispatchDate ? { expectedDispatchDate: item.vendorDispatch.expectedDispatchDate } : {}), remark: text(req.body?.remark, 1000), updatedBy: new Types.ObjectId(user.id), updatedAt: new Date(), dispatchedAt: new Date() };
    item.set('vendorDispatch', dispatchUpdate);
  }
  if (to === 'DISBURSEMENT_SUBMITTED') {
    item.set('disbursementProofReview', undefined);
    if (item.bankProgress?.status === 'LOAN_REJECTED') fail(400, 'Resolve the rejected loan before submitting a disbursement');
    let loanPaise: number, amountPaise: number;
    try { loanPaise = toPaise(req.body?.loanAmount); amountPaise = toPaise(req.body?.disbursementAmount); }
    catch (error) { return fail(400, (error as Error).message); }
    if (storedLoanPaise && storedLoanPaise !== loanPaise) fail(400, 'Loan amount does not match the existing loan');
    if (amountPaise + totalPaidPaise > loanPaise) fail(400, 'Disbursement exceeds the outstanding loan');
    if (typeof req.body?.utr !== 'string' || req.body.utr.trim().length > 100) fail(400, 'UTR must be at most 100 characters');
    const utr = req.body.utr.trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9-]{1,100}$/.test(utr)) fail(400, 'UTR must contain only letters, numbers, spaces or hyphens');
    const indexes = await ProcessCaseModel.collection.indexes();
    if (!indexes.some(index => index.name === 'unique_process_utr' && index.unique === true && Object.keys(index.key ?? {}).length === 1 && index.key?.utrKeys === 1 && Object.keys(index.partialFilterExpression ?? {}).length === 1 && index.partialFilterExpression?.['utrKeys.0']?.$exists === true && Object.keys(index.partialFilterExpression['utrKeys.0']).length === 1)) fail(503, 'The UTR uniqueness index must be initialized before submitting disbursements');
    if (await ProcessCaseModel.exists({ $or: [{ 'pendingDisbursement.utr': { $exists: true, $ne: null } }, { 'disbursements.0': { $exists: true } }], 'utrKeys.0': { $exists: false } })) fail(503, 'Existing disbursements require UTR index migration before submitting payments');
    if (item.disbursements.some(payment => payment.utr.toUpperCase().replace(/\s+/g, '') === utr) || item.utrKeys.includes(utr) && !item.rejectedDisbursements.some(payment => payment.utr === utr)) fail(409, 'This UTR is already recorded for the case');
    if (!item.utrKeys.includes(utr)) item.utrKeys.push(utr);
    item.loanAmount = loanPaise / 100; item.loanAmountPaise = loanPaise;
    const disbursementDate = req.body?.disbursementDate === undefined || req.body.disbursementDate === '' ? undefined : dateOnly(req.body.disbursementDate);
    item.pendingDisbursement = { amount: amountPaise / 100, amountPaise, utr, submittedBy: new Types.ObjectId(user.id), submittedAt: new Date(), ...(disbursementDate ? { disbursementDate } : {}) };
  }
  if (to === 'DISBURSEMENT_DONE') {
    if (!disbursementProofVerified(item)) fail(400, 'MD, BDH or ABDH must verify the current disbursement proof before marking disbursement done');
    if (!item.pendingDisbursement?.amount || !item.pendingDisbursement.utr) fail(400, 'No disbursement awaits verification');
    if (!item.pendingDisbursement.submittedBy) fail(400, 'Disbursement submitter is missing; review the record');
    if (!canVerifyDisbursement(user.role, item.pendingDisbursement.submittedBy.toString(), user.id)) fail(403, 'A different user must verify the disbursement');
    const pendingPaise = item.pendingDisbursement.amountPaise ?? toPaise(item.pendingDisbursement.amount);
    if (pendingPaise <= 0 || pendingPaise + totalPaidPaise > storedLoanPaise) fail(400, 'Disbursement exceeds the outstanding loan');
    item.disbursements.push({ amount: pendingPaise / 100, amountPaise: pendingPaise, utr: item.pendingDisbursement.utr, submittedBy: item.pendingDisbursement.submittedBy, ...(item.pendingDisbursement.submittedAt ? { submittedAt: item.pendingDisbursement.submittedAt } : {}), ...(item.pendingDisbursement.disbursementDate ? { disbursementDate: item.pendingDisbursement.disbursementDate } : {}), verifiedBy: new Types.ObjectId(user.id), verifiedAt: new Date() });
    item.set('pendingDisbursement', undefined);
  }
  let rejected: { amount: number; utr: string; submittedBy: string } | undefined;
  if (to === 'DISBURSEMENT_REJECTED') {
    if (!item.pendingDisbursement?.utr || !item.pendingDisbursement.amount || !item.pendingDisbursement.submittedBy) fail(400, 'No disbursement awaits review');
    rejected = { amount: item.pendingDisbursement.amount, utr: item.pendingDisbursement.utr, submittedBy: item.pendingDisbursement.submittedBy.toString() };
    item.rejectedDisbursements.push({ amount: item.pendingDisbursement.amount, amountPaise: item.pendingDisbursement.amountPaise ?? toPaise(item.pendingDisbursement.amount), utr: item.pendingDisbursement.utr, submittedBy: item.pendingDisbursement.submittedBy, ...(item.pendingDisbursement.submittedAt ? { submittedAt: item.pendingDisbursement.submittedAt } : {}), ...(item.pendingDisbursement.disbursementDate ? { disbursementDate: item.pendingDisbursement.disbursementDate } : {}), rejectedBy: new Types.ObjectId(user.id), rejectedAt: new Date(), reason: text(req.body?.remark, 1000) });
    item.set('pendingDisbursement', undefined);
  }
  if (to === 'MATERIAL_DISPATCHED') {
    const uploads = item.pendingUploads.filter(p => keys.includes(p.key) && p.uploadedBy.toString() === user.id && p.uploadedAt && p.sha256 && p.size);
    if (keys.length !== 2 || uploads.filter(p => p.kind === 'PANEL_SERIAL_PROOF').length !== 1 || uploads.filter(p => p.kind === 'INVERTER_SERIAL_PROOF').length !== 1) fail(400, 'Upload one panel serial number file and one inverter serial number file before dispatch');
  }
  if (to === 'MATERIAL_UNLOADED') {
    const uploads = item.pendingUploads.filter(p => keys.includes(p.key) && p.uploadedBy.toString() === user.id && p.uploadedAt && p.sha256 && p.size);
    if (keys.length !== 3 || ['UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'].some(kind => uploads.filter(p => p.kind === kind).length !== 1)) fail(400, 'Upload one material photo, one site photo and one unloading video');
  }
  if (to === 'DCR_DONE') {
    const uploads = item.pendingUploads.filter(p => keys.includes(p.key) && p.uploadedBy.toString() === user.id && p.uploadedAt && p.sha256 && p.size);
    if (keys.length !== 3 || ['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT'].some(kind => uploads.filter(p => p.kind === kind).length !== 1)) fail(400, 'Upload one DCR certificate, one vendor invoice and one meter payment receipt before completing DCR');
  }
  if (['NAME_MODIFICATION_DONE', 'NAME_DOCUMENT_PROVIDED', 'CORRECTION_DOCUMENT_PROVIDED', 'DISBURSEMENT_SUBMITTED'].includes(to) && keys.length !== 1) fail(400, 'Upload exactly one required document before updating the stage');
  let disbursementProofId: Types.ObjectId | undefined;
  for (const key of keys) {
    const pending = item.pendingUploads.find(p => p.key === key && p.uploadedBy.toString() === user.id);
    const expected = to === 'MATERIAL_UNLOADED' ? ['UNLOADED_MATERIAL_PHOTO', 'UNLOADED_SITE_PHOTO', 'UNLOADING_VIDEO'] : to === 'MATERIAL_DISPATCHED' ? ['PANEL_SERIAL_PROOF', 'INVERTER_SERIAL_PROOF'] : to === 'INSTALLATION_DONE' ? ['INSTALLATION_PHOTO'] : to === 'DCR_DONE' ? ['DCR_CERTIFICATE', 'VENDOR_INVOICE', 'METER_PAYMENT_RECEIPT'] : to === 'DISBURSEMENT_SUBMITTED' ? ['DISBURSEMENT_PROOF'] : to === 'LOGIN_DONE' ? ['LOGIN_CERTIFICATE'] : to === 'NAME_MODIFICATION_DONE' ? ['NAME_CHANGE_PROOF'] : ['NAME_DOCUMENT_PROVIDED', 'CORRECTION_DOCUMENT_PROVIDED'].includes(to) ? ['NAME_REQUESTED_DOCUMENT'] : [];
    if (!pending || !expected.includes(pending.kind) || !pending.uploadedAt || !pending.sha256 || !pending.size || !bucket) fail(400, 'Upload every attachment before completing the stage');
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    if (!head.ContentLength || head.ContentLength > (pending.kind === 'UNLOADING_VIDEO' ? 50 : 10) * 1024 * 1024 || head.ContentLength !== pending.size || head.ContentType !== pending.contentType || head.Metadata?.sha256 !== pending.sha256) fail(400, 'Uploaded file does not match the validated attachment');
    if (['LOGIN_CERTIFICATE', 'NAME_CHANGE_PROOF', 'NAME_REQUESTED_DOCUMENT', 'DISBURSEMENT_PROOF'].includes(pending.kind)) { if (pending.kind === 'DISBURSEMENT_PROOF') disbursementProofId = new Types.ObjectId(); item.documents.push({ ...(disbursementProofId && pending.kind === 'DISBURSEMENT_PROOF' ? { _id: disbursementProofId } : {}), documentType: pending.kind, source: 'S3', key, fileName: `${pending.kind === 'LOGIN_CERTIFICATE' ? 'Login certificate' : pending.kind === 'NAME_CHANGE_PROOF' ? 'Name change proof' : pending.kind === 'DISBURSEMENT_PROOF' ? 'Disbursement proof' : 'Requested document'}.${pending.contentType === 'application/pdf' ? 'pdf' : pending.contentType === 'image/png' ? 'png' : pending.contentType === 'image/webp' ? 'webp' : 'jpg'}`, mimeType: pending.contentType, scanStatus: pending.scanStatus === 'CLEAN' ? 'CLEAN' : 'NOT_SCANNED', updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() }); continue; }
    item.attachments.push({ key, kind: pending.kind, ...(pending.category ? { category: pending.category } : {}), scanStatus: pending.scanStatus === 'CLEAN' ? 'CLEAN' : 'NOT_SCANNED', uploadedAt: pending.uploadedAt, uploadedBy: new Types.ObjectId(user.id) });
  }
  item.set('pendingUploads', item.pendingUploads.filter(p => !keys.includes(p.key)));
  const from = item.status;
  // A subsequent disbursement after subsidy must not restart installation.
  const finalStatus = to === 'DISBURSEMENT_DONE' && item.history.some(h => h.toStatus === 'SUBSIDY_DONE') ? 'SUBSIDY_DONE' : to;
  item.status = finalStatus;
  item.history.push({ kind: 'STATUS', actor: new Types.ObjectId(user.id), actorName: user.name, actorRole: user.role, requestId: res.locals.requestId, ...(keyHash && commandHash ? { idempotencyKeyHash: keyHash, commandHash } : {}), at: new Date(), fromStatus: from, toStatus: finalStatus, remark: text(req.body?.remark, 1000), after: (to === 'LOGIN_DONE' ? { ...(loginReference ? { loginReference } : {}), electricityArrearsPaise } : undefined) ?? (to === 'DISBURSEMENT_SUBMITTED' ? { utr: item.pendingDisbursement?.utr, proofDocumentId: disbursementProofId?.toString() } : undefined) ?? rejected ?? dispatchUpdate ?? vendorHandoff ?? (selectedBankVendor ? { selectedVendor: selectedBankVendor.name, ...(to === 'BANK_LOAN_DONE' ? { bankName: item.bankProgress?.bankName, ifscCode: item.bankProgress?.ifscCode, bankPdfChecklist: item.bankApprovalChecklist?.checked, checklistDocument: item.bankApprovalChecklist?.document?.toString() } : {}) } : undefined) ?? (Object.keys(subsidyDetails).length ? { subsidyDetails } : Object.keys(stageDetails).length ? { stageDetails } : to === 'DISBURSEMENT_DONE' ? { verification: 'DISBURSEMENT_DONE' } : undefined) });
  notifyTransition(item, to, from as ProcessStatus, text(req.body?.remark, 1000));
  if (to === 'DCR_DONE') {
    const customer = item.customerSource === 'PROCESS' ? await ProcessCustomerModel.findById(item.customer).select('state').lean() : await CustomerModel.findById(item.customer).select('state').lean();
    if (isChhattisgarh(customer?.state)) {
      item.notifications.push({ targetRole: 'PC', message: 'DCR complete: create the Chhattisgarh PPA', createdAt: new Date(), readBy: [] });
      item.notifications.push({ targetRole: 'PC', message: 'DCR complete: create the CSPDCL application', createdAt: new Date(), readBy: [] });
      if (item.notifications.length > 300) item.set('notifications', item.notifications.slice(-300));
    }
  }
  try { await item.save(); }
  catch (error) {
    if (keyHash && (error as Error).name === 'VersionError') {
      const current = await getCase(req);
      const committed = current.history.find(entry => entry.idempotencyKeyHash === keyHash);
      if (committed && committed.commandHash === commandHash) return res.json(caseResponse(current, user));
      if (committed) fail(409, 'Idempotency key was already used for a different transition');
    }
    throw error;
  }
  res.json(caseResponse(item, user));
};

export const postApiCustomersBycustomerIdWorkflowTransition: RequestHandler = async (req, res, next) => {
  if (req.body?.expectedVersion === undefined || !req.get('Idempotency-Key')) fail(400, 'Expected version and Idempotency-Key are required');
  const item = await getCustomerCase(req);
  (req.params as Record<string, string>).id = item.id;
  if (req.body?.targetStatus !== undefined) req.body.status = req.body.targetStatus;
  return transitionCase(req, res, next);
};

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
