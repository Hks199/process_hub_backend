import test from 'node:test';
import assert from 'node:assert/strict';
import { loginSelector, normalizeMobile, normalizeEmployeeId } from '../dist/process/identity.js';
import { currentDepartments, currentResponsibleRoles } from '../dist/process/tasks.js';
import { canVerifyDisbursement, loanSummary } from '../dist/process/money.js';
import { matchesFileSignature } from '../dist/process/file-signature.js';
import { parseMeteringDetails } from '../dist/process/metering.js';
import { parseSubsidyDetails } from '../dist/process/subsidy.js';

test('removed meter handover stage is not offered, while historical cases remain actionable', () => {
  assert.ok(!availableTransitions('NET_METERING_DONE', 'BH', true, false).includes('GENERATION_METER_SENT_TO_OH'));
  assert.ok(availableTransitions('NET_METERING_DONE', 'BH', true, false).includes('GENERATION_METER_INSTALLED'));
  assert.ok(availableTransitions('GENERATION_METER_SENT_TO_OH', 'OH', true, false).includes('GENERATION_METER_INSTALLED'));
});

test('subsidy details are stage-bound and amounts use exact paise', () => {
  assert.equal(parseSubsidyDetails('SENT_FOR_SUBSIDY', { expectedAmount: '45.50' }).expectedAmountPaise, 4550);
  assert.throws(() => parseSubsidyDetails('SUBSIDY_DONE', { expectedAmount: '10' }));
  assert.throws(() => parseSubsidyDetails('SUBSIDY_DONE', { actualAmount: '1.001' }));
  assert.throws(() => parseSubsidyDetails('SUBSIDY_DONE', { completionDate: '2026-02-30' }));
});

test('metering details accept only fields for the selected stage and valid dates', () => {
  assert.equal(parseMeteringDetails('DCR_DONE', { dcrCertificateNumber: ' DCR-1 ' }).dcrCertificateNumber, 'DCR-1');
  assert.throws(() => parseMeteringDetails('DCR_DONE', { inspectionReference: 'wrong-stage' }));
  assert.throws(() => parseMeteringDetails('INSPECTION_DONE', { inspectionDate: '2026-02-30' }));
});

test('installation uploads reject files that do not match their declared type', () => {
  const png = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
  assert.equal(matchesFileSignature(png, 'image/png'), true);
  assert.equal(matchesFileSignature(png, 'image/jpeg'), false);
  assert.equal(matchesFileSignature(Buffer.from('not an image'), 'image/png'), false);
});

test('Operation Head and Managing Director can process dispatch', () => {
  for (const role of ['AOH', 'PC']) {
    assert.ok(!availableTransitions('DISBURSEMENT_DONE', role, true, false).includes('SEND_TO_VENDOR'));
    assert.throws(() => validateTransition({from:'DISBURSEMENT_DONE',to:'SEND_TO_VENDOR',role,assigned:true}));
  }
  assert.ok(availableTransitions('DISBURSEMENT_DONE', 'MD', true, false).includes('SEND_TO_VENDOR'));
  assert.doesNotThrow(() => validateTransition({from:'DISBURSEMENT_DONE',to:'SEND_TO_VENDOR',role:'MD',assigned:true}));
  assert.ok(availableTransitions('DISBURSEMENT_DONE', 'OH', true, false).includes('SEND_TO_VENDOR'));
  assert.doesNotThrow(() => validateTransition({from:'DISBURSEMENT_DONE',to:'SEND_TO_VENDOR',role:'OH',assigned:true}));
});

test('installation hold requires a reason', () => {
  const hold = { from: 'INSTALLATION_IN_PROCESS', to: 'INSTALLATION_HOLD', role: 'OE', assigned: true };
  assert.throws(() => validateTransition(hold), /hold reason/i);
  assert.doesNotThrow(() => validateTransition({ ...hold, remark: 'Waiting for access' }));
});

test('loan summary distinguishes pending and verified disbursements', () => {
  assert.equal(loanSummary(300, 0, 100).disbursementStatus, 'NOT_DISBURSED');
  assert.equal(loanSummary(300, 100, 100).remainingPaise, 200);
  assert.equal(loanSummary(300, 300, 0).disbursementStatus, 'FULLY_DISBURSED');
  assert.throws(() => loanSummary(300, 250, 100));
});

test('current departments reflect stage and outstanding loan', () => {
  assert.deepEqual(currentDepartments('BANK_LOAN', true), ['ADMIN', 'BANK']);
  assert.deepEqual(currentDepartments('BANK_LOAN_DONE', true), ['BANK']);
  assert.deepEqual(currentResponsibleRoles('GENERATION_METER_ON', false), ['AH', 'AE']);
  assert.deepEqual(currentResponsibleRoles('SUBSIDY_IN_PROCESS', false), ['AH', 'AE']);
  assert.deepEqual(currentResponsibleRoles('SUBSIDY_DONE', true), ['BH', 'BE']);
  assert.deepEqual(currentDepartments('SUBSIDY_DONE', false), []);
});

test('login identifiers are normalized and invalid selectors are rejected', () => {
  assert.deepEqual(loginSelector(' Person@Example.COM '), { email: 'person@example.com' });
  assert.deepEqual(loginSelector('+91 98765 43210'), { mobile: '+919876543210' });
  assert.deepEqual(loginSelector('emp-123'), { employeeId: 'EMP-123' });
  assert.equal(loginSelector({ $ne: null }), null);
  assert.equal(normalizeMobile('bad number'), null);
  assert.equal(normalizeEmployeeId('bad/id'), null);
});
import { availableTransitions, validateTransition } from '../dist/process/workflow.js';
import { canManageDynamicValues } from '../dist/process/roles.js';
import { caseReadVisibility, caseVisibility, isAssigned, visibleCaseStages, overviewCaseStages } from '../dist/process/access.js';
import { validNewPassword } from '../dist/process/password.js';
import { decodeCaseCursor, encodeCaseCursor } from '../dist/process/pagination.js';
import { toPaise, verifiedPaise } from '../dist/process/money.js';
import { bankDocumentReadiness, REQUIRED_BANK_DOCUMENTS } from '../dist/process/document-readiness.js';
import { Types } from 'mongoose';

test('only MD controls dynamic values', () => {
  assert.equal(canManageDynamicValues('MD'), true);
  assert.equal(canManageDynamicValues('PC'), false);
});

test('new passwords cannot be silently truncated by bcrypt', () => {
  assert.equal(validNewPassword('short'), false);
  assert.equal(validNewPassword('a'.repeat(72)), true);
  assert.equal(validNewPassword('a'.repeat(73)), false);
  assert.equal(validNewPassword('password-' + '\u00e9'.repeat(32)), false);
});

test('case pagination cursors round-trip and reject malformed values', () => {
  const date = new Date('2026-01-02T03:04:05.000Z');
  const id = new Types.ObjectId('aaaaaaaaaaaaaaaaaaaaaaaa');
  const cursor = decodeCaseCursor(encodeCaseCursor(date, id));
  assert.equal(cursor.updatedAt.toISOString(), date.toISOString());
  assert.equal(cursor.id.toString(), id.toString());
  assert.equal(decodeCaseCursor(undefined), undefined);
  assert.throws(() => decodeCaseCursor('bad!'));
  assert.throws(() => decodeCaseCursor(Buffer.from('{"updatedAt":"bad","id":"aaaaaaaaaaaaaaaaaaaaaaaa"}').toString('base64url')));
});

test('case visibility restricts executives to their own assignments and relevant stages', () => {
  assert.deepEqual(caseVisibility('AE', 'aaaaaaaaaaaaaaaaaaaaaaaa'), { assignedAE: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
  const bankScope = caseVisibility('BE', 'bbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(String(bankScope.$and[0].$or[0].assignedBE), 'bbbbbbbbbbbbbbbbbbbbbbbb');
  assert.equal(String(bankScope.$and[0].$or[1].bankAssignee), 'bbbbbbbbbbbbbbbbbbbbbbbb');
  assert.ok(bankScope.status.$in.includes('BANK_LOAN'));
  assert.ok(!bankScope.status.$in.includes('ADMIN_REVIEW'));
  assert.deepEqual(caseVisibility('MD', 'user-3'), {});
  assert.deepEqual(caseVisibility('AH', 'user-4'), {});
});

test('visible stages follow role-based case visibility', () => {
  for (const role of ['BE', 'OH', 'OE', 'VDR']) {
    const scope = caseVisibility(role, 'aaaaaaaaaaaaaaaaaaaaaaaa');
    assert.deepEqual(visibleCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').slice().sort(), (scope.status?.$in ?? scope.$and[0].$or.flatMap(branch => branch.status.$in)).filter(stage => !['BANK_LOAN', 'MATERIAL_NOT_AVAILABLE', 'GENERATION_METER_SENT_TO_OH', 'SENT_FOR_SUBSIDY', 'SUBSIDY_IN_PROCESS', 'SUBSIDY_DONE'].includes(stage)).slice().sort());
  }
  assert.ok(visibleCaseStages('AE', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('INSTALLATION_DONE'));
  assert.ok(visibleCaseStages('MD', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('ADMIN_REVIEW'));
  assert.deepEqual(visibleCaseStages('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa'), visibleCaseStages('MD', 'aaaaaaaaaaaaaaaaaaaaaaaa'));
  assert.deepEqual(caseReadVisibility('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa'), {});
  assert.ok(!caseVisibility('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa').status.$in.includes('INSTALLATION_DONE'));
  assert.deepEqual(caseReadVisibility('BE', 'aaaaaaaaaaaaaaaaaaaaaaaa'), caseVisibility('BE', 'aaaaaaaaaaaaaaaaaaaaaaaa'));
  assert.ok(!visibleCaseStages('OH', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('BANK_LOAN_DONE'));
  assert.ok(!visibleCaseStages('BE', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('INSTALLATION_DONE'));
});

test('workflow overview stages follow role responsibilities while preserving case visibility', () => {
  for (const role of ['MD', 'PC', 'BH', 'ABDH', 'BE', 'OH', 'AOH', 'CP', 'VDR']) {
    assert.ok(!overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('NET_METERING_IN_PROCESS'));
    assert.ok(!overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('NET_METERING_DONE'));
  }
  for (const role of ['MD', 'PC']) assert.deepEqual(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa'), visibleCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').filter(stage => !['NET_METERING_IN_PROCESS', 'NET_METERING_DONE'].includes(stage)));
  assert.ok(overviewCaseStages('AH', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('ADMIN_REVIEW'));
  assert.ok(!overviewCaseStages('AH', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('MATERIAL_DISPATCHED'));
  assert.ok(overviewCaseStages('AE', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('NAME_MODIFICATION_DONE'));
  for (const role of ['AH', 'AE']) {
    assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('BANK_LOAN_DONE'));
    assert.deepEqual(availableTransitions('CUSTOMER_VERIFICATION_DONE', role, true, false), ['LOGIN_DONE']);
    assert.deepEqual(availableTransitions('LOGIN_DONE', role, true, false), ['BANK_LOAN_DONE', 'NAME_CHANGE', 'BANK_LOAN_DONE_WITH_NAME_CORRECTION']);
  }
  assert.ok(!overviewCaseStages('AE', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('DCR_DONE'));
  assert.deepEqual(overviewCaseStages('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa'), overviewCaseStages('DISCOM', 'aaaaaaaaaaaaaaaaaaaaaaaa'));
  assert.ok(overviewCaseStages('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('NAME_CORRECTION'));
  assert.ok(overviewCaseStages('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('DISBURSEMENT_SUBMITTED'));
  for (const role of ['BH', 'ABDH', 'CP', 'BE', 'VDR']) assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('DISBURSEMENT_DONE'), role);
  assert.ok(!overviewCaseStages('BH', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('ADMIN_REVIEW'));
  assert.ok(overviewCaseStages('BE', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('NAME_CORRECTION_IN_PROCESS'));
  assert.ok(overviewCaseStages('BE', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('DCR_DONE'));
  assert.ok(overviewCaseStages('VDR', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('DCR_DONE'));
  assert.ok(availableTransitions('INSTALLATION_DONE', 'MD', true, true).includes('DCR_DONE'));
  assert.ok(availableTransitions('GENERATION_METER_ISSUED', 'MD', true, true).includes('GENERATION_METER_INSTALLATION_DONE'));
  assert.ok(availableTransitions('GENERATION_METER_INSTALLATION_DONE', 'MD', true, true).includes('INVERTER_ON'));
  assert.doesNotThrow(() => validateTransition({from:'GENERATION_METER_ISSUED',to:'GENERATION_METER_INSTALLATION_DONE',role:'MD',assigned:true}));
  assert.doesNotThrow(() => validateTransition({from:'GENERATION_METER_INSTALLATION_DONE',to:'INVERTER_ON',role:'MD',assigned:true}));
  assert.throws(() => validateTransition({from:'INSTALLATION_DONE',to:'DCR_DONE',role:'MD',assigned:true}));
  assert.doesNotThrow(() => validateTransition({from:'INSTALLATION_DONE',to:'DCR_DONE',role:'MD',assigned:true,attachmentKeys:['dcr']}));
  assert.throws(() => validateTransition({from:'ADMIN_REVIEW',to:'INVERTER_ON',role:'MD',assigned:true}));
  assert.ok(availableTransitions('INSTALLATION_DONE', 'VDR', true, true).includes('DCR_DONE'));
  for (const role of ['OH', 'AOH']) assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('SEND_TO_VENDOR'), role);
  for (const role of ['VDR', 'OH', 'AOH']) assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('MATERIAL_DISPATCHED'), role);
  for (const role of ['VDR', 'OH', 'AOH']) assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('MATERIAL_UNLOADED'), role);
  assert.ok(availableTransitions('MATERIAL_DISPATCHED', 'VDR', true, false).includes('MATERIAL_UNLOADED'));
  assert.ok(!availableTransitions('MATERIAL_DISPATCHED', 'OH', true, false).includes('INSTALLATION_IN_PROCESS'));
  assert.ok(availableTransitions('MATERIAL_UNLOADED', 'OH', true, false).includes('INSTALLATION_IN_PROCESS'));
  for (const role of ['AH', 'AE', 'BH', 'DISCOM', 'BE', 'OH', 'OE', 'VDR']) {
    assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').every(stage => visibleCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').includes(stage)));
    assert.ok(overviewCaseStages(role, 'aaaaaaaaaaaaaaaaaaaaaaaa').length > 0);
  }
});

test('assignment checks use the specific role and acting user', () => {
  const assignments = { assignedAE: 'ae-1', assignedBE: 'be-1', assignedOE: 'oe-1', assignedVendor: 'vendor-1' };
  assert.equal(isAssigned('AE', 'ae-1', assignments), true);
  assert.equal(isAssigned('BE', 'ae-1', assignments), false);
  assert.equal(isAssigned('VDR', 'vendor-1', assignments), true);
  assert.equal(isAssigned('OE', 'missing', assignments), false);
  assert.equal(isAssigned('OH', 'head-1', assignments), true);
});

test('available next stages respect role, assignment and outstanding loan', () => {
  assert.deepEqual(availableTransitions('ADMIN_REVIEW', 'AH', true, false), ['QUOTATION_SENT']);
  assert.deepEqual(availableTransitions('QUOTATION_SENT', 'AH', true, false), ['CUSTOMER_VERIFICATION_DONE']);
  assert.deepEqual(availableTransitions('CUSTOMER_VERIFICATION_DONE', 'AE', false, false), []);
  assert.deepEqual(availableTransitions('CUSTOMER_VERIFICATION_DONE', 'AE', true, false), ['LOGIN_DONE']);
  assert.deepEqual(availableTransitions('SUBSIDY_DONE', 'BE', true, false), []);
  assert.deepEqual(availableTransitions('SUBSIDY_DONE', 'BE', true, true), []);
  for (const role of ['MD', 'PC', 'AH', 'AE']) assert.deepEqual(availableTransitions('GENERATION_METER_ON', role, true, true), []);
});

test('name change after login respects admin assignment', () => {
  assert.deepEqual(availableTransitions('LOGIN_DONE', 'AE', false, false), []);
  assert.doesNotThrow(() => validateTransition({ from: 'LOGIN_DONE', to: 'NAME_CHANGE', role: 'AH', assigned: false }));
  assert.doesNotThrow(() => validateTransition({ from: 'LOGIN_DONE', to: 'NAME_CHANGE', role: 'AE', assigned: true }));
  assert.throws(() => validateTransition({ from: 'LOGIN_DONE', to: 'NAME_CHANGE', role: 'AE', assigned: false }));
  assert.throws(() => validateTransition({ from: 'LOGIN_DONE', to: 'NAME_CHANGE', role: 'CP', assigned: true }));
});

test('executive must be assigned and cannot skip a stage', () => {
  assert.throws(() => validateTransition({ from: 'CUSTOMER_VERIFICATION_DONE', to: 'LOGIN_DONE', role: 'AE', assigned: false }));
  assert.throws(() => validateTransition({ from: 'ADMIN_REVIEW', to: 'BANK_LOAN', role: 'AE', assigned: true }));
  assert.doesNotThrow(() => validateTransition({ from: 'CUSTOMER_VERIFICATION_DONE', to: 'LOGIN_DONE', role: 'AE', assigned: true }));
});

test('combined bank and name correction routes through assigned DISCOM staff', () => {
 for (const role of ['AH','AE']) assert.doesNotThrow(()=>validateTransition({from:'LOGIN_DONE',to:'BANK_LOAN_DONE_WITH_NAME_CORRECTION',role,assigned:true}));
 for (const role of ['CP','BE']) {
  assert.throws(()=>validateTransition({from:'BANK_LOAN_DONE_WITH_NAME_CORRECTION',to:'NAME_CORRECTION_IN_PROCESS',role,assigned:false}));
  assert.doesNotThrow(()=>validateTransition({from:'BANK_LOAN_DONE_WITH_NAME_CORRECTION',to:'NAME_CORRECTION_IN_PROCESS',role,assigned:true}));
  assert.throws(()=>validateTransition({from:'NAME_CORRECTION_IN_PROCESS',to:'CORRECTION_DOCUMENT_REQUIRED',role,assigned:true}));
  assert.doesNotThrow(()=>validateTransition({from:'NAME_CORRECTION_IN_PROCESS',to:'CORRECTION_DOCUMENT_REQUIRED',role,assigned:true,remark:'Please provide the document'}));
  assert.doesNotThrow(()=>validateTransition({from:'CORRECTION_DOCUMENT_PROVIDED',to:'NAME_CORRECTION_IN_PROCESS',role,assigned:true}));
  assert.doesNotThrow(()=>validateTransition({from:'NAME_CORRECTION_IN_PROCESS',to:'NAME_CORRECTION_DONE',role,assigned:true}));
 }
 assert.doesNotThrow(()=>validateTransition({from:'CORRECTION_DOCUMENT_REQUIRED',to:'CORRECTION_DOCUMENT_PROVIDED',role:'ABDH',assigned:true}));
});

test('assigned CP or executive advances name change and can request documents', () => {
  for (const role of ['CP', 'BE']) {
    assert.throws(() => validateTransition({from:'NAME_CHANGE',to:'NAME_DOCUMENT_SUBMITTED_TO_DISCOM',role,assigned:false}));
    assert.throws(() => validateTransition({from:'NAME_CHANGE',to:'NAME_MODIFICATION_DONE',role,assigned:true}));
    assert.doesNotThrow(() => validateTransition({from:'NAME_CHANGE',to:'NAME_DOCUMENT_SUBMITTED_TO_DISCOM',role,assigned:true}));
    assert.throws(() => validateTransition({from:'NAME_DOCUMENT_SUBMITTED_TO_DISCOM',to:'NAME_CHANGE_IN_PROCESS',role,assigned:true}));
    assert.doesNotThrow(() => validateTransition({from:'NAME_DOCUMENT_SUBMITTED_TO_DISCOM',to:'NAME_CHANGE_IN_PROCESS',role,assigned:true,remark:'Submitted'}));
    assert.throws(() => validateTransition({from:'NAME_CHANGE_IN_PROCESS',to:'NAME_DOCUMENT_REQUIRED',role,assigned:true}));
    assert.doesNotThrow(() => validateTransition({from:'NAME_CHANGE_IN_PROCESS',to:'NAME_DOCUMENT_REQUIRED',role,assigned:true,remark:'Need proof'}));
    assert.doesNotThrow(() => validateTransition({from:'NAME_CHANGE_IN_PROCESS',to:'NAME_MODIFICATION_DONE',role,assigned:true}));
  }
  for (const role of ['BH','ABDH']) assert.doesNotThrow(() => validateTransition({from:'NAME_DOCUMENT_REQUIRED',to:'NAME_DOCUMENT_PROVIDED',role,assigned:true}));
  assert.doesNotThrow(() => validateTransition({from:'NAME_MODIFICATION_DONE',to:'BANK_LOAN_DONE',role:'AH',assigned:false}));
});

test('assigned bank staff follow the survey and sanction stages with remarks', () => {
 for (const role of ['CP','BE']) for(const [from,to] of [['BANK_LOAN_DONE','DOCUMENT_SUBMITTED_TO_BANK'],['DOCUMENT_SUBMITTED_TO_BANK','PHS_DONE'],['PHS_DONE','LOAN_SANCTION_DONE']]) {
  assert.throws(()=>validateTransition({from,to,role,assigned:false,remark:'Done'}));
  assert.throws(()=>validateTransition({from,to,role,assigned:true}));
  assert.doesNotThrow(()=>validateTransition({from,to,role,assigned:true,remark:'Done'}));
 }
 assert.throws(()=>validateTransition({from:'DOCUMENT_SUBMITTED_TO_BANK',to:'DISBURSEMENT_SUBMITTED',role:'BE',assigned:true,utr:'U1',loanAmount:100,disbursementAmount:100}));
});

test('bank submission requires a UTR and valid amounts; BH verifies', () => {
  const submission = { from: 'LOAN_SANCTION_DONE', to: 'DISBURSEMENT_SUBMITTED', role: 'BE', assigned: true };
  assert.throws(() => validateTransition({ ...submission, from: 'BANK_LOAN_DONE', utr: 'UTR-1', loanAmount: 100, disbursementAmount: 50 }));
  assert.throws(() => validateTransition({ from: 'BANK_LOAN_DONE', to: 'DOCUMENT_SUBMITTED_TO_BANK', role: 'BE', assigned: false }));
  assert.doesNotThrow(() => validateTransition({ from: 'BANK_LOAN_DONE', to: 'DOCUMENT_SUBMITTED_TO_BANK', role: 'BE', assigned: true, remark: 'Sent' }));
  assert.throws(() => validateTransition(submission));
  assert.throws(() => validateTransition({ ...submission, utr: 'UTR-1', loanAmount: 100, disbursementAmount: 101 }));
  assert.throws(() => validateTransition({ ...submission, utr: 'UTR-1', loanAmount: 100, disbursementAmount: 50 }), /remark/i);
  assert.doesNotThrow(() => validateTransition({ ...submission, utr: 'UTR-1', loanAmount: 100, disbursementAmount: 50, remark: 'Payment submitted' }));
  assert.throws(() => validateTransition({ from: 'DISBURSEMENT_SUBMITTED', to: 'DISBURSEMENT_DONE', role: 'BE', assigned: true }));
  assert.doesNotThrow(() => validateTransition({ from: 'DISBURSEMENT_SUBMITTED', to: 'DISBURSEMENT_DONE', role: 'BH', assigned: true }));
});

test('rupee values use exact paise and reject fractional paise or unsafe amounts', () => {
  assert.equal(toPaise('0.10') + toPaise('0.20'), toPaise('0.30'));
  assert.equal(toPaise('200000'), 20_000_000);
  assert.equal(verifiedPaise([{ amount: 0.1 }, { amount: 0.2, amountPaise: 20 }]), 30);
  for (const invalid of ['0.001', '-1', '', '1e3', '90071992547410', null, true]) assert.throws(() => toPaise(invalid));
});

test('bank routing requires all six current documents to be verified', () => {
  const docs = REQUIRED_BANK_DOCUMENTS.map((documentType, i) => ({ _id: `doc-${i}`, documentType }));
  const reviews = docs.map(d => ({ document: d._id, decision: 'VERIFIED' }));
  assert.equal(bankDocumentReadiness([], docs, reviews).ready, true);
  assert.deepEqual(bankDocumentReadiness([], docs.slice(1), reviews).missing, ['AADHAAR_FRONT']);
  const replacement = { _id: 'new-pan', documentType: 'PAN' };
  assert.deepEqual(bankDocumentReadiness(docs, [replacement], reviews).unverified, ['PAN']);
  assert.equal(bankDocumentReadiness(docs, [replacement], [...reviews, { document: 'new-pan', decision: 'VERIFIED' }]).ready, true);
  assert.equal(bankDocumentReadiness([], docs, [...reviews, { document: 'doc-0', decision: 'REJECTED' }]).ready, false);
});

test('installation and DCR require attachments and material shortage requires a remark', () => {
  assert.throws(() => validateTransition({ from: 'INSTALLATION_IN_PROCESS', to: 'INSTALLATION_DONE', role: 'OE', assigned: true }));
  assert.throws(() => validateTransition({ from: 'INSTALLATION_IN_PROCESS', to: 'INSTALLATION_DONE', role: 'OE', assigned: true, attachmentKeys: Array.from({ length: 19 }, (_, i) => `photo-${i}`) }));
  assert.throws(() => validateTransition({ from: 'INSTALLATION_IN_PROCESS', to: 'INSTALLATION_DONE', role: 'OE', assigned: true, attachmentKeys: Array.from({ length: 20 }, (_, i) => `photo-${i}`) }));
  for (const role of ['OH', 'AOH', 'MD', 'PC']) assert.throws(() => validateTransition({ from: 'MATERIAL_UNLOADED', to: 'INSTALLATION_DONE', role, assigned: true, attachmentKeys: Array.from({ length: 20 }, (_, i) => `photo-${i}`) }));
  assert.throws(() => validateTransition({ from: 'INSTALLATION_IN_PROCESS', to: 'INSTALLATION_DONE', role: 'OE', assigned: true, minimumInstallationPhotos: 25, attachmentKeys: Array.from({ length: 20 }, (_, i) => `photo-${i}`) }));
  assert.throws(() => validateTransition({ from: 'INSTALLATION_DONE', to: 'DCR_DONE', role: 'VDR', assigned: true }));
  assert.throws(() => validateTransition({ from: 'SEND_TO_VENDOR', to: 'MATERIAL_NOT_AVAILABLE', role: 'VDR', assigned: true }));
  assert.throws(() => validateTransition({ from: 'SEND_TO_VENDOR', to: 'MATERIAL_NOT_AVAILABLE', role: 'VDR', assigned: true, remark: 'No stock' }));
  assert.ok(!visibleCaseStages('VDR', 'aaaaaaaaaaaaaaaaaaaaaaaa').includes('MATERIAL_NOT_AVAILABLE'));
  assert.doesNotThrow(() => validateTransition({ from: 'MATERIAL_NOT_AVAILABLE', to: 'MATERIAL_DISPATCHED', role: 'VDR', assigned: true }));
});

test('bank rejection requires a reason and returns the payment for resubmission', () => {
  const rejection = { from: 'DISBURSEMENT_SUBMITTED', to: 'DISBURSEMENT_REJECTED', role: 'BH', assigned: true };
  assert.throws(() => validateTransition(rejection));
  assert.doesNotThrow(() => validateTransition({ ...rejection, remark: 'Incorrect UTR' }));
  assert.doesNotThrow(() => validateTransition({ from: 'DISBURSEMENT_REJECTED', to: 'DISBURSEMENT_SUBMITTED', role: 'BE', assigned: true, utr: 'UTR-1', loanAmount: 100, disbursementAmount: 50, remark: 'Resubmitted' }));
});

test('historical subsidy cases cannot enter the removed workflow', () => {
  const submission = { from: 'SUBSIDY_DONE', to: 'DISBURSEMENT_SUBMITTED', role: 'BE', assigned: true, utr: 'UTR-2', loanAmount: 100, disbursementAmount: 50 };
  assert.throws(() => validateTransition({ ...submission, from: 'BANK_LOAN_DONE', utr: 'UTR-1', loanAmount: 100, disbursementAmount: 50 }));
  assert.throws(() => validateTransition({ from: 'BANK_LOAN_DONE', to: 'DOCUMENT_SUBMITTED_TO_BANK', role: 'BE', assigned: false }));
  assert.doesNotThrow(() => validateTransition({ from: 'BANK_LOAN_DONE', to: 'DOCUMENT_SUBMITTED_TO_BANK', role: 'BE', assigned: true, remark: 'Sent' }));
  assert.throws(() => validateTransition(submission));
  assert.throws(() => validateTransition({ ...submission, hasOutstandingLoan: true }));
});

test('BH and DISCOM have equivalent case visibility and workflow transitions', () => {
  assert.deepEqual(caseVisibility('BH', 'one'), caseVisibility('DISCOM', 'two'));
  assert.deepEqual(caseReadVisibility('BH', 'one'), caseReadVisibility('DISCOM', 'two'));
  assert.deepEqual(visibleCaseStages('BH', 'one'), visibleCaseStages('DISCOM', 'two'));
  for (const status of ['NAME_CHANGE', 'DCR_DONE', 'NET_METERING_IN_PROCESS', 'NET_METERING_DONE', 'GENERATION_METER_INSTALLED', 'INSPECTION_DONE', 'DISBURSEMENT_SUBMITTED', 'SUBSIDY_DONE']) {
    assert.deepEqual(availableTransitions(status, 'BH', true, true), availableTransitions(status, 'DISCOM', true, true));
  }
  assert.doesNotThrow(() => validateTransition({from: 'NAME_DOCUMENT_REQUIRED', to: 'NAME_DOCUMENT_PROVIDED', role: 'BH', assigned: false}));
  assert.doesNotThrow(() => validateTransition({from: 'DISBURSEMENT_SUBMITTED', to: 'DISBURSEMENT_DONE', role: 'DISCOM', assigned: false}));
});


test('MD can verify their own disbursement while other verifiers remain separate', () => {
  assert.equal(canVerifyDisbursement('MD', 'user1', 'user1'), true);
  assert.equal(canVerifyDisbursement('BH', 'user1', 'user1'), false);
  assert.equal(canVerifyDisbursement('ABDH', 'user1', 'user1'), false);
  assert.equal(canVerifyDisbursement('BH', 'user1', 'user2'), true);
  assert.equal(canVerifyDisbursement('MD', '', 'user1'), false);
});

test('MD assigns DISCOM and meter work to the correct task with state document checks', async () => {
  const { assignmentRouting } = await import('../dist/process/assignment-routing.js');
  for (const role of ['MD', 'BH', 'ABDH']) {
    assert.deepEqual(assignmentRouting('DCR_DONE', 'CP', role, true), { dcrAssignment: true, discomTaskAssignment: true, meterAssignment: false, canAssignMeter: true });
  }
  assert.equal(assignmentRouting('NAME_CHANGE', 'BE', 'MD', true).discomTaskAssignment, true);
  assert.equal(assignmentRouting('GENERATION_METER_ISSUED', 'OE', 'MD', true).canAssignMeter, true);
  assert.equal(assignmentRouting('GENERATION_METER_ISSUED', 'OE', 'AH', true).canAssignMeter, false);
  assert.equal(assignmentRouting('BANK_LOAN_DONE', 'CP', 'MD', false).discomTaskAssignment, false);
});

test('MD can advance each ordinary step without assuming another role', () => {
  const edges = [
    ['ADMIN_REVIEW','QUOTATION_SENT'], ['QUOTATION_SENT','CUSTOMER_VERIFICATION_DONE'],
    ['CUSTOMER_VERIFICATION_DONE','LOGIN_DONE'], ['LOGIN_DONE','BANK_LOAN_DONE'],
    ['LOGIN_DONE','NAME_CHANGE'], ['NAME_CHANGE','NAME_DOCUMENT_SUBMITTED_TO_DISCOM'],
    ['NAME_DOCUMENT_SUBMITTED_TO_DISCOM','NAME_CHANGE_IN_PROCESS'], ['NAME_CHANGE_IN_PROCESS','NAME_MODIFICATION_DONE'],
    ['LOGIN_DONE','BANK_LOAN_DONE_WITH_NAME_CORRECTION'], ['BANK_LOAN_DONE_WITH_NAME_CORRECTION','NAME_CORRECTION_IN_PROCESS'],
    ['NAME_CORRECTION_IN_PROCESS','NAME_CORRECTION_DONE'], ['NAME_CORRECTION_DONE','BANK_LOAN_DONE'],
    ['BANK_LOAN_DONE','DOCUMENT_SUBMITTED_TO_BANK'], ['DOCUMENT_SUBMITTED_TO_BANK','PHS_DONE'],
    ['PHS_DONE','LOAN_SANCTION_DONE'], ['LOAN_SANCTION_DONE','DISBURSEMENT_SUBMITTED'],
    ['DISBURSEMENT_SUBMITTED','DISBURSEMENT_DONE'], ['DISBURSEMENT_DONE','SEND_TO_VENDOR'],
    ['SEND_TO_VENDOR','MATERIAL_DISPATCHED'], ['MATERIAL_DISPATCHED','MATERIAL_UNLOADED'],
    ['MATERIAL_UNLOADED','INSTALLATION_IN_PROCESS'], ['INSTALLATION_DONE','DCR_DONE'],
    ['DCR_DONE','FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER'],
    ['FILE_SUBMITTED_TO_DISCOM_FOR_GENERATION_METER','INSPECTION_DONE'],
    ['INSPECTION_DONE','GENERATION_METER_ISSUED'], ['INSPECTION_DONE','GENERATION_METER_INSTALLATION_DONE'],
    ['GENERATION_METER_ISSUED','GENERATION_METER_INSTALLATION_DONE'], ['GENERATION_METER_INSTALLATION_DONE','INVERTER_ON']
  ];
  for (const [from,to] of edges) {
    assert.ok(availableTransitions(from,'MD',false,false).includes(to), `${from} -> ${to}`);
    assert.doesNotThrow(() => validateTransition({from,to,role:'MD',assigned:false,remark:'Completed',utr:'UTR123',loanAmount:100,disbursementAmount:100,attachmentKeys:['proof']}), `${from} -> ${to}`);
  }
  assert.throws(() => validateTransition({from:'ADMIN_REVIEW',to:'DCR_DONE',role:'MD',assigned:true,attachmentKeys:['proof']}));
});

test('bank readiness explains missing and unverified documents separately', async () => {
  const { describeBankDocumentReadiness } = await import('../dist/process/document-readiness.js');
  assert.equal(describeBankDocumentReadiness({missing:['AADHAAR_BACK','BANK_PASSBOOK'],unverified:['PAN']}), 'Missing documents: Aadhaar back, bank passbook. Documents awaiting verification: PAN.');
  assert.equal(describeBankDocumentReadiness({missing:[],unverified:['ROOF_PHOTO']}), 'Documents awaiting verification: roof photo.');
});
