import assert from 'node:assert/strict';
import { Types } from 'mongoose';
import { caseVisibility, isAssigned } from '../src/process/access.js';
import { availableTransitions } from '../src/process/workflow.js';

const cp = new Types.ObjectId();
const otherCp = new Types.ObjectId();
const be = new Types.ObjectId();
const base = { status: 'BANK_LOAN_DONE', assignedCP: cp, assignedBE: be };
for (const status of ['BANK_LOAN_DONE', 'DOCUMENT_SUBMITTED_TO_BANK', 'PHS_DONE', 'LOAN_SANCTION_DONE', 'DISBURSEMENT_REJECTED']) {
  const assignedToBe = { ...base, status, bankAssignee: be, bankAssigneeRole: 'BE' };
  assert.equal(isAssigned('BE', String(be), assignedToBe), true);
  assert.equal(isAssigned('CP', String(cp), assignedToBe), false);
  const assignedToCp = { ...base, status, bankAssignee: otherCp, bankAssigneeRole: 'CP' };
  assert.equal(isAssigned('CP', String(otherCp), assignedToCp), true);
  assert.equal(isAssigned('CP', String(cp), assignedToCp), false);
  assert.equal(isAssigned('BE', String(be), assignedToCp), false);
}
assert.equal(isAssigned('CP', String(cp), base), false);
assert.deepEqual(availableTransitions('BANK_LOAN_DONE', 'CP', isAssigned('CP', String(cp), base), true), []);
assert.ok(availableTransitions('BANK_LOAN_DONE', 'BE', isAssigned('BE', String(be), { ...base, bankAssignee: be, bankAssigneeRole: 'BE' }), true).includes('DOCUMENT_SUBMITTED_TO_BANK'));
assert.equal(isAssigned('CP', String(cp), { ...base, status: 'NAME_CHANGE' }), true);
assert.equal(isAssigned('BE', String(be), { ...base, status: 'NAME_CHANGE' }), true);
assert.ok(JSON.stringify(caseVisibility('CP', String(cp))).includes('bankAssignee'));
assert.ok(JSON.stringify(caseVisibility('BE', String(be))).includes('bankAssignee'));
console.log('Bank assignee regression checks passed');
