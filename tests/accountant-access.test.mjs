import test from 'node:test';
import assert from 'node:assert/strict';
import { caseVisibility, caseReadVisibility } from '../dist/process/access.js';
import { STATUSES, availableTransitions, validateTransition } from '../dist/process/workflow.js';
import { equivalentRoles, isSelectableRole } from '../dist/process/roles.js';

test('Accountant is selectable, can read cases, and cannot change workflow', () => {
  assert(isSelectableRole('ACCOUNTANT'));
  assert.deepEqual(equivalentRoles('ACCOUNTANT'), ['ACCOUNTANT']);
  assert.deepEqual(caseReadVisibility('ACCOUNTANT', 'user'), {});
  assert.deepEqual(caseVisibility('ACCOUNTANT', 'user'), { status: { $in: [] } });
  for (const status of STATUSES) assert.deepEqual(availableTransitions(status, 'ACCOUNTANT', true, true), []);
  assert.throws(() => validateTransition({ from: 'DISBURSEMENT_SUBMITTED', to: 'DISBURSEMENT_DONE', role: 'ACCOUNTANT', assigned: true }), /not permitted/i);
});
