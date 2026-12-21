// Scouts & Guides: unit rules, attendance, badges, and that the module is wired in.   Run:  node tests/scouts-guides.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done, plain } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const win = {}; const ctx = vm.createContext({ window: win, document: { readyState: 'complete', getElementById: () => null, addEventListener() {}, createElement: () => ({}), head: { appendChild() {} } }, console });
vm.runInContext(rd('public/modules/90-scouts-guides.js'), ctx, { filename: '90-scouts-guides.js' });
const SG = win.SG;

console.log('Who may change a unit');
const unit = { id: 'u1', leaderStaffId: 'st1', members: [] };
test('Admin and Principal can change any unit', () => { assert.ok(SG.canEditUnit('Admin', '', unit)); assert.ok(SG.canEditUnit('Principal', '', unit)); });
test('a Teacher can change only the unit they lead', () => {
  assert.ok(SG.canEditUnit('Teacher', 'st1', unit));
  assert.ok(!SG.canEditUnit('Teacher', 'st2', unit));
  assert.ok(!SG.canEditUnit('Teacher', '', unit));
});
test('Parent, Student and Accountant roles can never change a unit', () => { ['Parent', 'Student', 'Accountant', 'Office Assistant'].forEach(r => assert.ok(!SG.canEditUnit(r, 'st1', unit))); });
test('a role given Create or Edit in Roles & Permissions can manage any unit (Office Assistant fix)', () => {
  assert.ok(SG.canEditUnit('Office Assistant', '', unit, { view: true, create: true, edit: true }));
  assert.ok(SG.canEditUnit('Office Assistant', '', unit, { view: true, edit: true }));
  assert.ok(SG.isManager('Office Assistant', { create: true }));
});
test('view-only or no saved grant stays read-only', () => {
  assert.ok(!SG.canEditUnit('Office Assistant', '', unit, { view: true }));
  assert.ok(!SG.canEditUnit('Office Assistant', '', unit, null));
  assert.ok(!SG.canEditUnit('Teacher', 'st2', unit, null));
});
test('a missing unit is never editable', () => assert.ok(!SG.canEditUnit('Admin', '', null)));

console.log('Members');
test('a student is in one unit only: adding moves them', () => {
  const d = SG.newData(); d.units.push({ id: 'a', members: ['s1', 's2'] }, { id: 'b', members: [] });
  SG.addMembers(d, 'b', ['s2', 's3']);
  assert.deepEqual(plain(d.units[0].members), ['s1']); assert.deepEqual(plain(d.units[1].members), ['s2', 's3']);
  assert.equal(SG.unitOfStudent(d, 's2').id, 'b');
});
test('adding the same student twice does not duplicate', () => {
  const d = SG.newData(); d.units.push({ id: 'a', members: [] });
  SG.addMembers(d, 'a', ['s1']); SG.addMembers(d, 'a', ['s1']);
  assert.deepEqual(plain(d.units[0].members), ['s1']);
});
test('removing a member', () => {
  const d = SG.newData(); d.units.push({ id: 'a', members: ['s1', 's2'] }); SG.removeMember(d, 'a', 's1');
  assert.deepEqual(plain(d.units[0].members), ['s2']);
});

console.log('Attendance and badges');
test('attendance counts and percentage', () => {
  const d = SG.newData();
  d.activities.push({ id: '1', unitId: 'a', date: '2026-08-01', present: ['s1', 's2'] }, { id: '2', unitId: 'a', date: '2026-08-08', present: ['s1'] }, { id: '3', unitId: 'b', date: '2026-08-08', present: ['s1'] });
  assert.deepEqual({ ...SG.attendanceOf(d, 'a', 's1') }, { present: 2, total: 2, pct: 100 });
  assert.deepEqual({ ...SG.attendanceOf(d, 'a', 's2') }, { present: 1, total: 2, pct: 50 });
  assert.deepEqual({ ...SG.attendanceOf(d, 'z', 's1') }, { present: 0, total: 0, pct: 0 });
});
test('activities list newest first', () => {
  const d = SG.newData(); d.activities.push({ unitId: 'a', date: '2026-01-01' }, { unitId: 'a', date: '2026-03-01' });
  assert.equal(SG.unitActivities(d, 'a')[0].date, '2026-03-01');
});
test('badges for a student come oldest first', () => {
  const d = SG.newData(); d.awards.push({ studentId: 's1', level: 'B', date: '2026-05-01' }, { studentId: 's1', level: 'A', date: '2026-02-01' }, { studentId: 's2', level: 'C', date: '2026-01-01' });
  assert.deepEqual(plain(SG.awardsOf(d, 's1').map(a => a.level)), ['A', 'B']);
});
test('bad saved data falls back to safe defaults', () => {
  const d = SG.normalise({ units: 'x', levels: [] });
  assert.deepEqual(plain(d.units), []); assert.ok(d.levels.length >= 5); assert.deepEqual(plain(SG.normalise(null).awards), []);
});

console.log('Wired into the ERP');
test('sidebar button, screen and script tag exist', () => {
  const h = rd('public/index.html'); assert.ok(h.includes('id="navScouts"')); assert.ok(h.includes('id="view-scouts"')); assert.ok(h.includes('modules/90-scouts-guides.js'));
});
test('Admin, Principal and Teacher can open it; Parent and Student cannot', () => {
  const c = rd('public/modules/01-sidebar-search-validation-auth.js'), s = rd('server.js');
  for (const src of [c, s]) {
    for (const r of ['Admin', 'Principal', 'Teacher']) assert.match(src, new RegExp(r + ": \\[[^\\]]*'scouts'"));
    for (const r of ['Student', 'Parent', 'Accountant']) assert.doesNotMatch(src, new RegExp(r + ": \\[[^\\]]*'scouts'"));
  }
});
test('saved data is guarded by the scouts permission on the server', () => assert.match(rd('server.js'), /'scouts-guides': \['scouts'\]/));
test('switchView and the permission list know the screen', () => {
  assert.match(rd('public/modules/03-view-switching.js'), /initScoutsView/); assert.match(rd('public/modules/02-roles-permissions.js'), /key:'scouts'/); assert.match(rd('public/modules/00-core-ui-shell.js'), /scouts:'facilities'/);
});

console.log('BSG IDs');
test('normalise keeps BSG ids and bsgIdOf trims them', () => {
  const d = SG.normalise({ ids: { s1: '  AP-123  ' } });
  assert.equal(SG.bsgIdOf(d, 's1'), 'AP-123');
  assert.equal(SG.bsgIdOf(d, 's2'), '');
  assert.equal(JSON.stringify(SG.normalise({ ids: [1, 2] }).ids), '{}');
  assert.equal(JSON.stringify(SG.newData().ids), '{}');
});

console.log('On / off switch');
test('a new school has Scouts & Guides off; a school with units keeps it on; an explicit choice wins', () => {
  assert.equal(SG.isOn(SG.normalise({})), false);
  assert.equal(SG.isOn(SG.normalise({ units: [{ id: 'u1' }] })), true);
  assert.equal(SG.isOn(SG.normalise({ units: [{ id: 'u1' }], enabled: false })), false);
  assert.equal(SG.isOn(SG.normalise({ enabled: true })), true);
  assert.equal(SG.isOn(SG.newData()), false);
});
console.log('Leaders, registration and approvals');
test('older entries without a status count as approved; waiting and rejected ones do not count', () => {
  const d = SG.normalise({ units: [{ id: 'u1', members: ['s1'] }], activities: [{ id: 'a1', unitId: 'u1', date: '2026-01-01', present: ['s1'] }, { id: 'a2', unitId: 'u1', date: '2026-01-02', present: ['s1'], status: 'pending' }, { id: 'a3', unitId: 'u1', date: '2026-01-03', present: [], status: 'rejected' }], awards: [{ id: 'w1', studentId: 's1', level: 'Pravesh', date: '2026-01-01' }, { id: 'w2', studentId: 's1', level: 'Dwitiya', date: '2026-01-02', status: 'pending' }] });
  assert.equal(SG.attendanceOf(d, 'u1', 's1').total, 1);
  assert.equal(SG.unitActivities(d, 'u1', true).length, 3);
  assert.equal(SG.awardsOf(d, 's1').length, 1);
  assert.equal(SG.statusOf({}), 'approved'); assert.equal(SG.isApproved({ status: 'pending' }), false);
});
test('normalise adds the new lists', () => { const d = SG.normalise({}); assert.deepEqual(plain(d.leaders), []); assert.deepEqual(plain(d.registrations), []); assert.deepEqual(plain(d.idRequests), []); });
test('an assistant leader added by the Admin can work on that unit, and nobody else', () => {
  const u = { id: 'u1', leaderStaffId: 'st1', assistStaffIds: ['st9'], members: [] };
  assert.ok(SG.canEditUnit('Teacher', 'st9', u)); assert.ok(SG.canEditUnit('Teacher', 'st1', u)); assert.ok(!SG.canEditUnit('Teacher', 'st5', u));
});
const js = rd('public/modules/90-scouts-guides.js'), srv = rd('server.js');
test('only unit leaders get the menu item; Admin approves; teachers send entries as pending', () => {
  assert.ok(js.includes("(D.enabled && (isMgr() || myUnits().length))"));
  assert.ok(js.includes("const newStatus = () => isAdmin() ? 'approved' : 'pending'"));
  assert.ok(js.includes('window.sgDecide') && js.includes("if(!isAdmin()) return;"));
});
test('the server refuses a non-Admin who approves, edits approved records, or changes leaders, registrations or ID numbers', () => {
  assert.ok(srv.includes("addonForKv(key) === scoutsAddon.ADDON && req.authUser && req.authUser.role !== 'Admin'") && srv.includes('scoutsAddon.checkWrite('));
  const ad = fs.readFileSync(new URL('../addons/scouts-guides.js', import.meta.url), 'utf8');
  for (const t of ['New entries must wait for the Admin to approve them.', 'Only the Admin can change an approved record.', 'Only the Admin can delete an approved record.', "['ids', 'levels', 'leaders', 'registrations']", 'Only the Admin can switch Scouts & Guides on or off.']) assert.ok(ad.includes(t), t);
});
test('the website counts only approved activities and badges', () => { assert.ok(fs.readFileSync(new URL('../addons/scouts-guides.js', import.meta.url), 'utf8').includes("(!a.status || a.status === 'approved')"));  });
console.log('Leaders picking students from any class');
test('the option is ON by default and only an explicit OFF turns it off', () => {
  assert.equal(SG.normalise({}).leaderPickAll, true);
  assert.equal(SG.normalise({ units: [{ id: 'u' }] }).leaderPickAll, true);
  assert.equal(SG.normalise({ leaderPickAll: false }).leaderPickAll, false);
  assert.equal(SG.normalise({ leaderPickAll: true }).leaderPickAll, true);
});
test('the screen asks the server for the minimal list only after it is drawn, and only for leaders', () => {
  const src = rd('public/modules/90-scouts-guides.js');
  assert.ok(/render\(\);\s*await loadDir\(\);/.test(src));
  assert.ok(src.includes("fetch('/api/scouts/students'") && src.includes('isMgr() || !myUnits().length'));
});
test('only leaders see the action buttons and message box; only children in a unit get the portal card', () => {
  const src = rd('public/modules/90-scouts-guides.js');
  assert.ok(src.includes("function messageCard(u){\n    if(!canEdit(u)) return '';"));
  assert.ok(src.includes('if(ed) h += `<div class="sg-act">'));
  assert.ok(src.includes("['Student', 'Parent'].indexOf(role()) < 0) return;") && src.includes('if(!kids.length) return;'));
  assert.ok(src.includes("(isMgr() || myUnits().length)"), 'menu button only for managers and unit leaders');
});
done('scouts-guides');
