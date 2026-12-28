// "Today at a glance" (Admin / Principal dashboard): pure summaries + route / permission guards.   Run:  node tests/today-glance.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as g from '../today-glance-rules.js';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../public/modules/99-today-glance.js', import.meta.url), 'utf8');
const roles = fs.readFileSync(new URL('../public/modules/02-roles-permissions.js', import.meta.url), 'utf8');
console.log('Today at a glance');
test('who can see it: Admin always, Principal unless unticked, nobody else', () => {
  assert.equal(g.canSeeGlance({ role: 'Admin' }), true);
  assert.equal(g.canSeeGlance({ role: 'Principal' }), true);
  assert.equal(g.canSeeGlance({ role: 'Principal', override: { dashboard_today: { view: false } } }), false);
  assert.equal(g.canSeeGlance({ role: 'Principal', override: { dashboard: { view: true } } }), true);
  for (const r of ['Teacher', 'Accountant', 'Parent', 'Student', 'Office Assistant']) assert.equal(g.canSeeGlance({ role: r }), false);
});
test('school day: working days, holidays', () => {
  assert.equal(g.schoolDay('2026-12-28', [1, 2, 3, 4, 5, 6], []).open, true);          // Monday
  assert.equal(g.schoolDay('2026-12-27', [1, 2, 3, 4, 5, 6], []).open, false);         // Sunday
  const h = g.schoolDay('2026-12-28', [1, 2, 3, 4, 5, 6], [{ date: '2026-12-28', name: 'Strike' }]); assert.equal(h.open, false); assert.match(h.reason, /Strike/);
  assert.equal(g.schoolDay('2026-12-28', undefined, null).open, true);
});
const studs = [1, 2, 3, 4].map(i => ({ id: 's' + i, class_name: '10th', section: 'A' })).concat([{ id: 's5', class_name: '9th', section: 'B' }, { id: 's6', class_name: '9th', section: 'B' }]);
test('students: only marked classes count; unmarked classes are named', () => {
  const r = g.studentsToday(studs, [{ student_id: 's1', status: 'Present' }, { student_id: 's2', status: 'Late' }, { student_id: 's3', status: 'Absent' }]);
  assert.equal(r.classesTotal, 2); assert.equal(r.classesMarked, 1); assert.equal(r.strengthMarked, 4); assert.equal(r.present, 2); assert.equal(r.absent, 1); assert.equal(r.pct, 50);
  assert.deepEqual(r.unmarked, ['9th-B']); assert.equal(r.unmarkedCount, 1);
});
test('students: nothing marked gives no percentage, not a fake 0%', () => { const r = g.studentsToday(studs, []); assert.equal(r.pct, null); assert.equal(r.classesMarked, 0); assert.equal(r.unmarkedCount, 2); });
const staff = [{ id: 't1', name: 'Anil' }, { id: 't2', name: 'Bala' }, { id: 't3', name: 'Chitra' }, { id: 't4', name: 'Deepa' }];
test('staff: present, on approved leave, absent and not marked are kept apart', () => {
  const r = g.staffToday(staff, [{ staff_id: 't1', status: 'Present' }, { staff_id: 't3', status: 'Absent' }], [{ staff_id: 't2' }]);
  assert.equal(r.total, 4); assert.equal(r.present, 1); assert.equal(r.onLeave, 1); assert.equal(r.absent, 1); assert.equal(r.notMarkedCount, 1); assert.deepEqual(r.notMarked, ['Deepa']);
});
test('staff: a morning + afternoon record for one person counts the person once', () => {
  const r = g.staffToday(staff, [{ staff_id: 't1', status: 'Present' }, { staff_id: 't1', status: 'Present' }], []); assert.equal(r.present, 1);
});
test('staff: the Principal (not tracked) is left out of every count and listed on his own', () => {
  const st = [{ id: 'p', name: 'Principal', exempt: true }, { id: 't1', name: 'Anil' }, { id: 't2', name: 'Bala' }];
  const r = g.staffToday(st, [{ staff_id: 't1', status: 'Present' }, { staff_id: 't2', status: 'Present' }], [], { single: false, afternoonStarted: false });
  assert.equal(r.total, 3); assert.equal(r.tracked, 2); assert.equal(r.expected, 2); assert.equal(r.present, 2);
  assert.equal(r.notMarkedCount, 0); assert.deepEqual(r.notTracked, ['Principal']);
});
test('staff: an afternoon-only teacher is "due later" in the morning, not "not marked"; after lunch she is expected', () => {
  const st = [{ id: 't1', name: 'Anil' }, { id: 'a', name: 'Afternoon Teacher', session: 'Afternoon' }, { id: 'm', name: 'Morning Teacher', session: 'Morning' }];
  const recs = [{ staff_id: 't1', status: 'Present' }, { staff_id: 'm', status: 'Present' }];
  let r = g.staffToday(st, recs, [], { single: false, afternoonStarted: false });
  assert.equal(r.notMarkedCount, 0); assert.deepEqual(r.later, ['Afternoon Teacher']); assert.equal(r.expected, 2); assert.equal(r.present, 2);
  r = g.staffToday(st, recs, [], { single: false, afternoonStarted: true });
  assert.equal(r.notMarkedCount, 1); assert.deepEqual(r.notMarked, ['Afternoon Teacher']); assert.equal(r.expected, 3); assert.deepEqual(r.later, []);
});
test('staff: a morning-only teacher who is missing in the morning IS flagged; part-time makes no difference on a one-session day', () => {
  const st = [{ id: 'm', name: 'Morning Teacher', session: 'Morning' }, { id: 'a', name: 'Afternoon Teacher', session: 'Afternoon' }];
  let r = g.staffToday(st, [], [], { single: false, afternoonStarted: false });
  assert.deepEqual(r.notMarked, ['Morning Teacher']); assert.deepEqual(r.later, ['Afternoon Teacher']);
  r = g.staffToday(st, [], [], { single: true, afternoonStarted: false });   // one session: everyone is in the one register
  assert.deepEqual(r.notMarked, ['Afternoon Teacher', 'Morning Teacher']); assert.deepEqual(r.later, []); assert.deepEqual(r.partTime, []);
});
test('staff: part-time staff are listed, an approved leave still counts as leave, and a record marked for a not-tracked person changes nothing', () => {
  const st = [{ id: 'p', name: 'Principal', exempt: true }, { id: 'a', name: 'Afternoon Teacher', session: 'Afternoon' }, { id: 'l', name: 'Leave Person' }];
  const r = g.staffToday(st, [{ staff_id: 'p', status: 'Present' }], [{ staff_id: 'l' }], { single: false, afternoonStarted: false });
  assert.equal(r.present, 0); assert.equal(r.onLeave, 1); assert.deepEqual(r.partTime, ['Afternoon Teacher (afternoon only)']); assert.equal(r.expected, 1);
});
test('staff: the afternoon starts when lunch ends (1:20 pm)', () => {
  assert.equal(g.afternoonStarted(10 * 60 + 30), false); assert.equal(g.afternoonStarted(13 * 60 + 19), false); assert.equal(g.afternoonStarted(13 * 60 + 20), true); assert.equal(g.afternoonStarted(undefined), false);
});
test('server + screen: the route sends each person\'s not-tracked / session flags and the tile names the people left out', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const i = server.indexOf("app.get('/api/today-glance'"); const blk = server.slice(i, i + 5200);
  assert.ok(blk.includes("pat === 'exempt'") && blk.includes('ex.workSession') && blk.includes('attendanceIsSingle(day)') && blk.includes('afternoonStarted(nowIstMin)'));
  const ui = fs.readFileSync(new URL('../public/modules/99-today-glance.js', import.meta.url), 'utf8');
  assert.ok(ui.includes('not tracked') && ui.includes('afternoon-only') && ui.includes('f.expected'));
});
test('fees: cancelled receipts and other days are left out; lines of one receipt are one receipt', () => {
  const pays = [
    { receipt_no: 'R1', student_name: 'A', amount: 1000, mode: 'Cash', voided: 0, date: '2026-12-28' },
    { receipt_no: 'R1', student_name: 'A', amount: 500, mode: 'Cash', voided: 0, date: '2026-12-28' },
    { receipt_no: 'R2', student_name: 'B', amount: 700, mode: 'UPI', voided: 1, date: '2026-12-28' },
    { receipt_no: 'R3', student_name: 'C', amount: 300, mode: 'Cash', voided: 0, date: '2026-12-27' },
    { receipt_no: 'R4', student_name: 'D', amount: 200, mode: 'UPI', voided: false, date: '2026-12-28' }];
  const r = g.feesToday(pays, '2026-12-28'); assert.equal(r.total, 1700); assert.equal(r.receipts, 2); assert.equal(r.list[0].receiptNo, 'R1'); assert.equal(r.list[0].amount, 1500);
});
test('lists are capped', () => { const many = Array.from({ length: 100 }, (_, i) => ({ receipt_no: 'R' + i, amount: 1, voided: 0, date: '2026-12-28' })); const r = g.feesToday(many, '2026-12-28'); assert.equal(r.receipts, 100); assert.equal(r.list.length, g.MAX_LIST); });
test('server: route is read-only, signed-in, and uses the role rule', () => {
  const i = server.indexOf("app.get('/api/today-glance'"); const blk = server.slice(i, server.indexOf("// ---------- Parent downloads (receipt copy", i));
  assert.ok(blk.includes('canSeeGlance') && blk.includes("getRoleOverride('Principal')"));
  assert.ok(!/INSERT|UPDATE|DELETE/.test(blk.replace(/UPDATE_/g, '')), 'a summary must never write');
});
test('screen: card hides itself for roles without the dashboard tick, and the tick exists in Roles & Permissions', () => {
  assert.ok(ui.includes("canDashboardSection('dashboard_today')"));
  assert.ok(roles.includes("key:'dashboard_today'") && roles.includes("'dashboard_today','dashboard_office_today','dashboard_headcount'"));
});
console.log('Today at the office (Office Assistant / Accountant)');
const office = fs.readFileSync(new URL('../public/modules/99-office-today.js', import.meta.url), 'utf8');
test('office panel: Office Assistant and Accountant, each switchable per school; nobody else', () => {
  assert.equal(g.canSeeOfficeToday({ role: 'Office Assistant' }), true);
  assert.equal(g.canSeeOfficeToday({ role: 'Accountant' }), true);
  assert.equal(g.canSeeOfficeToday({ role: 'Accountant', override: { dashboard_office_today: { view: false } } }), false);
  assert.equal(g.canSeeOfficeToday({ role: 'Office Assistant', override: { dashboard_office_today: { view: false } } }), false);
  assert.equal(g.canSeeOfficeToday({ role: 'Office Assistant', override: { dashboard: { view: true } } }), true);
  for (const r of ['Admin', 'Principal', 'Teacher', 'Parent', 'Student', 'Staff']) assert.equal(g.canSeeOfficeToday({ role: r }), false);
});
test('office panel: money and staff names are left out unless the role may see them', () => {
  const base = { day: '2026-12-28', school: { open: true, reason: '' }, students: { classesTotal: 3, classesMarked: 1, unmarked: ['9th-A', '9th-B'], unmarkedCount: 2 },
    staff: { notMarkedCount: 1, notMarked: ['A B'] }, fees: { total: 500, receipts: 1, list: [{ receiptNo: 'R1', amount: 500 }] }, notices: { awaitingApproval: 2, parentLeaveNotes: 3 } };
  const none = g.officeTodayFrom({ ...base, canFees: false, canStaff: false });
  assert.equal(none.fees, null); assert.equal(none.staff, null); assert.equal(none.attendance.unmarkedCount, 2); assert.equal(none.notices.awaitingApproval, 2);
  const all = g.officeTodayFrom({ ...base, canFees: true, canStaff: true });
  assert.equal(all.fees.total, 500); assert.deepEqual(all.staff.notMarked, ['A B']);
});
test('office panel: route is read-only, guarded, and only counts the signed-in role\'s own held notices', () => {
  const i = server.indexOf("app.get('/api/office-today'"); const blk = server.slice(i, server.indexOf('// ---------- Parent downloads', i));
  assert.ok(blk.includes('canSeeOfficeToday') && blk.includes('requested_by = ${req.authUser.id}') && blk.includes("biometricCheckPerm(req, 'view')"));
  assert.ok(!/INSERT|UPDATE|DELETE/.test(blk.replace(/UPDATE_/g, '')));
});
test('office panel: screen, permission row and dashboard mapping exist', () => {
  assert.ok(office.includes("canDashboardSection('dashboard_office_today')") && office.includes("'Office Assistant'") && office.includes("'Accountant'"));
  assert.ok(roles.includes("key:'dashboard_office_today'") && roles.includes("'dashboard_today','dashboard_office_today'"));
  assert.ok(fs.readFileSync(new URL('../public/modules/05b-dashboard-access.js', import.meta.url), 'utf8').includes("'dashboard_office_today'"));
  assert.ok(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').includes('modules/99-office-today.js'));
});
done();
