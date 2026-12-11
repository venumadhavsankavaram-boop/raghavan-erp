// Messaging: students, teachers and drivers can be ticked together ("Pick groups").   Run:  node tests/comms-groups.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const src = rd('public/modules/20-communications-module-intro.js');
const grab = (a, b) => { const i = src.indexOf(a); assert.ok(i > -1, a); const j = src.indexOf(b, i); assert.ok(j > i, b); return src.slice(i, j); };
function make(scope, groups) {
  const students = [{ id: 's1', status: 'Active' }, { id: 's2', status: 'Active' }];
  const staffList = [{ id: 't1', designation: 'Teacher' }, { id: 'd1', designation: 'Driver' }, { id: 'd2', designation: 'bus driver' }, { id: 'o1', designation: 'Peon' }, { id: 'x1', designation: 'Driver', gone: true }, { id: 'ct', designation: 'Accountant', classTeacherClass: '5th' }];
  const body = grab('function commsGroupMembers', '  function toggleCommsGroup') + grab('function commsAudienceTargets', '  function ') ;
  const code = body.replace(/function commsAudienceTargets\(\)\{[\s\S]*$/, m => m);
  const fn = new Function('students', 'staffList', 'isActive', 'staffIsActive', 'commsAudienceScope', 'commsAudienceGroups', code + '; return { commsGroupMembers, commsAudienceTargets };');
  return fn(students, staffList, s => s.status === 'Active', st => !st.gone, scope, groups);
}
test('each group lists the right people: teachers (incl. class teachers), drivers, other staff, students', () => {
  const k = make('groups', []);
  assert.deepEqual(k.commsGroupMembers('teachers').map(t => t.staff.id).sort(), ['ct', 't1']);
  assert.deepEqual(k.commsGroupMembers('drivers').map(t => t.staff.id).sort(), ['d1', 'd2']);
  assert.deepEqual(k.commsGroupMembers('otherstaff').map(t => t.staff.id), ['o1']);
  assert.equal(k.commsGroupMembers('students').length, 2);
});
test('several groups can be ticked together and nobody is counted twice', () => {
  const t = make('groups', ['students', 'teachers', 'drivers']).commsAudienceTargets();
  assert.equal(t.length, 2 + 2 + 2);
  const dup = make('groups', ['teachers', 'teachers', 'students']).commsAudienceTargets();
  assert.equal(dup.length, 4);
  assert.equal(make('groups', []).commsAudienceTargets().length, 0);
});
test('the parent and staff notice lists understand the new audience', () => {
  const rdf = f => rd(f);
  assert.ok(rdf('public/modules/20d-notice-targeting-ui.js').includes("sc === 'groups'"));
  assert.ok(rdf('public/modules/25-student-parent-portal-intro.js').includes("case 'groups'"));
  assert.ok(rdf('server.js').includes("sc === 'groups'") && rdf('server.js').includes("m.audienceScope === 'groups'"));
  assert.ok(rdf('public/modules/99-teacher-notice-scope.js').includes("'groups'"));
});
done();
