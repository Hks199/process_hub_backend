import test from 'node:test';
import assert from 'node:assert/strict';
import { STATUSES, availableTransitions, validateTransition } from '../dist/process/workflow.js';
import { caseVisibility, caseReadVisibility, overviewCaseStages } from '../dist/process/access.js';
import { canonicalRole, equivalentRoles, isSelectableRole } from '../dist/process/roles.js';

test('AOH keeps its identity and has the Operation Head case and workflow permissions', () => {
  assert.equal(canonicalRole('AOH'), 'AOH');
  assert(isSelectableRole('AOH'));
  assert(equivalentRoles('AOH').includes('OH'));
  assert.deepEqual(caseVisibility('AOH', 'user'), caseVisibility('OH', 'user'));
  assert.deepEqual(caseReadVisibility('AOH', 'user'), caseReadVisibility('OH', 'user'));
  assert.deepEqual(overviewCaseStages('AOH', 'user'), overviewCaseStages('OH', 'user'));
  for (const status of STATUSES) assert.deepEqual(availableTransitions(status, 'AOH', true, true), availableTransitions(status, 'OH', true, true));
  assert.doesNotThrow(() => validateTransition({ from: 'GENERATION_METER_SENT_TO_OH', to: 'GENERATION_METER_INSTALLED', role: 'AOH', assigned: true }));
});
