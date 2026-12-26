// Parent leave notes: the rules and the wiring.   Run:  node tests/student-leave.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as R from '../student-leave-rules.js';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const T = '2026-12-26';
const set = { enabled: true, maxDays: 15 };
console.log('Parent leave notes');

test('a normal note passes and counts the days', () => {
  const o = R.checkNewNote({ fromDate: '2026-12-28', toDate: '2026-12-30', reason: 'Fever' }, T, set, []);
  assert.equal(o.error, undefined); assert.equal(o.note.days, 3);
});
test('one day: toDate may be left out', () => assert.equal(R.checkNewNote({ fromDate: T, reason: 'Fever' }, T, set, []).note.days, 1));
test('switched off by the school: refused with 403', () => {
  const o = R.checkNewNote({ fromDate: T, reason: 'Fever' }, T, { enabled: false }, []); assert.equal(o.status, 403);
});
test('bad or impossible dates are refused', () => {
  ['', '2026-13-01', '2026-02-30', 'tomorrow', '26/12/2026'].forEach(d => assert.equal(R.checkNewNote({ fromDate: d, reason: 'Fever' }, T, set, []).status, 400, d));
});
test('last day before first day is refused', () => assert.equal(R.checkNewNote({ fromDate: '2026-12-30', toDate: '2026-12-28', reason: 'Fever' }, T, set, []).status, 400));
test('only the last 7 days may be reported after the fact', () => {
  assert.equal(R.checkNewNote({ fromDate: '2026-12-19', reason: 'Fever' }, T, set, []).error, undefined);
  assert.equal(R.checkNewNote({ fromDate: '2026-12-18', reason: 'Fever' }, T, set, []).status, 400);
});
test('too far ahead is refused', () => assert.equal(R.checkNewNote({ fromDate: '2027-06-01', reason: 'Fever' }, T, set, []).status, 400));
test('longer than the school limit is refused; the limit is the school\'s to change', () => {
  assert.equal(R.checkNewNote({ fromDate: '2026-12-28', toDate: '2027-01-15', reason: 'Trip' }, T, set, []).status, 400);
  assert.equal(R.checkNewNote({ fromDate: '2026-12-28', toDate: '2027-01-15', reason: 'Trip' }, T, { enabled: true, maxDays: 30 }, []).error, undefined);
});
test('a reason is required and has a ceiling', () => {
  assert.equal(R.checkNewNote({ fromDate: T, reason: '  ' }, T, set, []).status, 400);
  assert.equal(R.checkNewNote({ fromDate: T, reason: 'x'.repeat(501) }, T, set, []).status, 400);
});
test('dates that overlap a waiting or approved note are refused; a declined or withdrawn one does not block', () => {
  const ex = s => [{ status: s, fromDate: '2026-12-28', toDate: '2026-12-30' }];
  assert.equal(R.checkNewNote({ fromDate: '2026-12-30', toDate: '2027-01-01', reason: 'Fever' }, T, set, ex('Pending')).status, 409);
  assert.equal(R.checkNewNote({ fromDate: '2026-12-29', reason: 'Fever' }, T, set, ex('Approved')).status, 409);
  assert.equal(R.checkNewNote({ fromDate: '2026-12-29', reason: 'Fever' }, T, set, ex('Declined')).error, undefined);
  assert.equal(R.checkNewNote({ fromDate: '2026-12-29', reason: 'Fever' }, T, set, ex('Withdrawn')).error, undefined);
  assert.equal(R.checkNewNote({ fromDate: '2026-12-31', reason: 'Fever' }, T, set, ex('Pending')).error, undefined);
});
test('no more than 5 notes waiting at once', () => {
  const five = [1, 2, 3, 4, 5].map(i => ({ status: 'Pending', fromDate: '2026-11-0' + i, toDate: '2026-11-0' + i }));
  assert.equal(R.checkNewNote({ fromDate: '2026-12-28', reason: 'Fever' }, T, set, five).status, 429);
});
test('settings: defaults, and nonsense falls back safely', () => {
  assert.deepEqual(R.settingsFrom(undefined), { enabled: true, maxDays: 15 });
  assert.deepEqual(R.settingsFrom({ enabled: false, maxDays: 999 }), { enabled: false, maxDays: 15 });
  assert.equal(R.settingsFrom({ maxDays: 7 }).maxDays, 7);
});

// ---- who sees and answers
const ct = { className: '5th', section: 'A' };
test('Admin sees everything and can answer', () => assert.deepEqual(R.leaveAccess({ role: 'Admin' }), { scope: 'all', canApprove: true }));
test('Principal sees everything by default; a custom tick can take approving away', () => {
  assert.deepEqual(R.leaveAccess({ role: 'Principal' }), { scope: 'all', canApprove: true });
  assert.deepEqual(R.leaveAccess({ role: 'Principal', override: { view: true, approve: false } }), { scope: 'all', canApprove: false });
});
test('a class teacher sees only their class; a teacher with no class sees nothing', () => {
  assert.equal(R.leaveAccess({ role: 'Teacher', classTeacherOf: ct }).scope, 'class');
  assert.equal(R.leaveAccess({ role: 'Teacher', classTeacherOf: null }).scope, 'none');
});
test('a parent or student login never gets staff access, whatever is ticked', () => {
  assert.equal(R.leaveAccess({ role: 'Parent', override: { view: true, approve: true } }).scope, 'none');
  assert.equal(R.leaveAccess({ role: 'Student' }).canApprove, false);
});
test('other staff roles see nothing until the Admin ticks it', () => {
  assert.equal(R.leaveAccess({ role: 'Accountant' }).scope, 'none');
  assert.deepEqual(R.leaveAccess({ role: 'Office Assistant', override: { view: true, approve: false } }), { scope: 'all', canApprove: false });
});
test('a teacher cannot answer another class\'s note', () => {
  const acc = R.leaveAccess({ role: 'Teacher', classTeacherOf: ct });
  const other = { status: 'Pending', className: '6th', section: 'B' };
  assert.equal(R.checkDecision(acc, other, ct, 'Approve', '').status, 403);
  assert.equal(R.checkDecision(acc, { status: 'Pending', className: '5th', section: 'A' }, ct, 'Approve', '').status, 'Approved');
});
test('declining needs a reason; approving does not', () => {
  const acc = R.leaveAccess({ role: 'Admin' }), n = { status: 'Pending', className: '5th', section: 'A' };
  assert.equal(R.checkDecision(acc, n, null, 'Decline', ' ').status, 400);
  assert.equal(R.checkDecision(acc, n, null, 'Decline', 'Exam day').status, 'Declined');
  assert.equal(R.checkDecision(acc, n, null, 'Approve', '').status, 'Approved');
});
test('an answered note cannot be answered again', () => {
  const acc = R.leaveAccess({ role: 'Admin' });
  ['Approved', 'Declined', 'Withdrawn'].forEach(s => assert.equal(R.checkDecision(acc, { status: s }, null, 'Approve', '').status, 409));
});
test('a role without Approve cannot answer', () => assert.equal(R.checkDecision({ scope: 'all', canApprove: false }, { status: 'Pending' }, null, 'Approve', '').status, 403));
test('a bad decision word is refused', () => assert.equal(R.checkDecision(R.leaveAccess({ role: 'Admin' }), { status: 'Pending' }, null, 'Maybe', '').status, 400));
test('a parent may withdraw only their own waiting note', () => {
  assert.ok(R.checkCancel({ requestedBy: 'u1', status: 'Pending' }, 'u1').ok);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Pending' }, 'u2').status, 403);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Approved' }, 'u1').status, 409);
});

// ---- wiring (static: the server file must keep these guarantees)
const block = server.slice(server.indexOf("app.get('/api/student-leave-notes'"), server.indexOf("// ---------- Fee reminders (WhatsApp click-to-send)"));
test('the child always comes from the login, never from the request body', () => {
  assert.match(block, /getLinkedStudent\(req\.authUser\.id\)/);
  assert.ok(!/req\.body\.studentId|b\.studentId/.test(block));
});
test('only Student/Parent logins may send; only the Admin may flip the switch', () => {
  assert.match(block, /PARENT_LOGIN_ROLES\.includes\(req\.authUser\.role\)\)\s*return res\.status\(403\)/);
  assert.match(block, /settings'[\s\S]{0,200}role !== 'Admin'[\s\S]{0,80}403/);
});
test('a parent can only withdraw a note of their own child', () => assert.match(block, /me\.id !== row\.student_id/));
test('every send, answer and setting change is written to the audit trail', () => {
  ['LEAVE_NOTE_SENT', 'LEAVE_NOTE_WITHDRAWN', 'LEAVE_NOTES_SETTING'].forEach(k => assert.ok(block.includes(k), k));
  assert.match(block, /'LEAVE_NOTE_' \+ d\.status\.toUpperCase\(\)/);
});
test('the answer is applied only while the note is still waiting', () => assert.match(block, /WHERE id = \$\{row\.id\} AND status = 'Pending'/));
test('the permission row exists in Roles & Permissions', () => {
  const p = fs.readFileSync(new URL('../public/modules/02-roles-permissions.js', import.meta.url), 'utf8');
  assert.match(p, /key:'inbox_leave'/); assert.match(p, /inbox: \['inbox_leave'\]/);
  assert.ok(server.includes('ov.inbox_leave'));
});
test('the screens are loaded', () => assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /99-student-leave\.js/));
done('student leave');
