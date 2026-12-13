import test from 'node:test';
import assert from 'node:assert/strict';
import { STATUSES, availableTransitions, validateTransition } from '../dist/process/workflow.js';
import { caseVisibility, caseReadVisibility, overviewCaseStages } from '../dist/process/access.js';
import { canonicalRole, equivalentRoles, isSelectableRole } from '../dist/process/roles.js';

test('ABDH has its own identity and the same case and workflow permissions as BDH', () => {
  assert.equal(canonicalRole('ABDH'), 'ABDH');
  assert.equal(isSelectableRole('ABDH'), true);
  assert(equivalentRoles('ABDH').includes('BH'));
  assert.deepEqual(caseVisibility('ABDH', 'user'), caseVisibility('BH', 'user'));
  assert.deepEqual(caseReadVisibility('ABDH', 'user'), caseReadVisibility('BH', 'user'));
  assert.deepEqual(overviewCaseStages('ABDH', 'user'), overviewCaseStages('BH', 'user'));
  for (const status of STATUSES) {
    assert.deepEqual(availableTransitions(status, 'ABDH', true, true), availableTransitions(status, 'BH', true, true));
  }
  assert.doesNotThrow(() => validateTransition({ from: 'DISBURSEMENT_SUBMITTED', to: 'DISBURSEMENT_DONE', role: 'ABDH', assigned: true }));
});
