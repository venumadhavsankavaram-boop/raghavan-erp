// Scouts & Guides is an optional add-on: closed unless the school has it, and it must not change any standard module.
// Run:  node tests/scouts-addon.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const { ADDON, checkWrite, websiteSummary, directoryAllowed, directoryRow, childView, mayMessageUnit, unitMemberIds, messageText, messageNeedsApproval, permOn, PERM_KEYS } = await import(path.join(root, 'addons/scouts-guides.js'));
const srv = rd('server.js');

console.log('The add-on file');
test('it declares its key, data key and screen file', () => {
  assert.equal(ADDON.id, 'scouts'); assert.equal(ADDON.moduleKey, 'scouts');
  assert.deepEqual(ADDON.kvKeys, ['scouts-guides']); assert.deepEqual(ADDON.scripts, ['90-scouts-guides.js']);
  assert.ok(fs.existsSync(path.join(root, 'public/modules/90-scouts-guides.js')));
});
const P = () => ({ enabled: true, units: [{ id: 'u1', name: 'A', leaderStaffId: 's1', members: ['x'] }], activities: [{ id: 'a1', status: 'approved' }, { id: 'a2', status: 'pending' }], awards: [], ids: { x: '1' }, levels: ['L'], leaders: [], registrations: [], idRequests: [] });
const t = (role, mut) => { const prev = P(), next = P(); mut(next); return checkWrite(role, prev, next); };
const refused = (r, msg) => { assert.ok(r, 'should be refused'); assert.equal(r.status, 403); if (msg) assert.ok(r.error.includes(msg), r.error); };
test('Admin may do anything', () => { assert.equal(t('Admin', n => { n.activities[1].status = 'approved'; n.enabled = false; n.ids.x = '9'; }), null); });
test('a leader may add a pending entry, delete a pending one, and add a member', () => {
  assert.equal(t('Teacher', n => n.activities.push({ id: 'a3', status: 'pending' })), null);
  assert.equal(t('Teacher', n => { n.activities = n.activities.filter(x => x.id !== 'a2'); }), null);
  assert.equal(t('Teacher', n => n.units[0].members.push('y')), null);
});
test('a leader cannot add an approved entry, approve their own, or edit/delete an approved one', () => {
  refused(t('Teacher', n => n.activities.push({ id: 'a3', status: 'approved' })), 'must wait');
  refused(t('Teacher', n => { n.activities[1].status = 'approved'; }), 'approved record');
  refused(t('Teacher', n => { n.activities = n.activities.filter(x => x.id !== 'a1'); }), 'delete an approved');
  refused(t('Teacher', n => { n.activities[0].title = 'x'; }), 'approved record');
});
test('a non-Admin cannot change approved BSG numbers, leaders, registrations, the badge list, or the on/off switch', () => {
  refused(t('Teacher', n => { n.ids.x = '9'; }), 'BSG numbers');
  refused(t('Principal', n => n.leaders.push({ id: 'l' })), 'leaders');
  refused(t('Principal', n => n.registrations.push({ id: 'r' })), 'registrations');
  refused(t('Principal', n => { n.levels = ['Z']; }), 'badge list');
  refused(t('Principal', n => { n.enabled = false; }), 'on or off');
});
test('a Teacher cannot change a unit itself; a Principal can', () => {
  refused(t('Teacher', n => { n.units[0].name = 'B'; }), 'unit details');
  refused(t('Teacher', n => { n.units = []; }), 'add or delete units');
  assert.equal(t('Principal', n => { n.units[0].name = 'B'; }), null);
});
test('garbage input is refused, not crashed on', () => { assert.equal(checkWrite('Teacher', P(), null).status, 400); assert.equal(checkWrite('Teacher', undefined, []).status, 400); });

console.log('The website summary');
test('nothing is sent when the school switched it off', () => assert.equal(websiteSummary({ enabled: false, units: [{ id: 'u' }] }), null));
test('only unit names, registration numbers and approved head-counts are sent - never names, leaders, fees or BSG IDs', () => {
  const s = websiteSummary({ enabled: true, units: [{ id: 'u', kind: 'Cubs', name: 'N', regNo: 'R1', members: ['s1', 's2'], leaderStaffId: 'secret' }], activities: [{ status: 'approved' }, {}, { status: 'pending' }, { status: 'rejected' }], awards: [{ status: 'pending' }, { status: 'approved' }], ids: { s1: 'BSG-1' }, leaders: [{ bsgNo: 'L-9' }], registrations: [{ amount: 5000 }] });
  assert.equal(s.members, 2); assert.equal(s.activities, 2); assert.equal(s.badges, 1);
  const j = JSON.stringify(s); for (const bad of ['secret', 'BSG-1', 'L-9', '5000', 's1']) assert.ok(!j.includes(bad), bad);
});

console.log('Plan add-on rule (vendor-reporting.js)');
const addonOnWith = (env, key = 'scouts') => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import('${path.join(root, 'vendor-reporting.js').replace(/\\/g, '/')}').then(m => console.log(JSON.stringify({ on: m.addonOn(${JSON.stringify(key)}), acc: m.getModuleAccess() })))`], { env: Object.assign({}, process.env, { SCHOOL_PLAN: '', SCHOOL_ADDONS: '', VENDOR_DASHBOARD_URL: '', ...env }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
};
test('a school with no plan known keeps every add-on open (how older schools behaved)', () => { const r = addonOnWith({}); assert.equal(r.on, true); assert.equal(r.acc.addons.confirmed, false); });
const addonRaw = (envSet, key = 'scouts') => {   // like addonOnWith, but SCHOOL_ADDONS can be left truly unset
  const env = Object.assign({}, process.env, { VENDOR_DASHBOARD_URL: '' }); delete env.SCHOOL_ADDONS; Object.assign(env, envSet);
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import('${path.join(root, 'vendor-reporting.js').replace(/\\/g, '/')}').then(m => console.log(JSON.stringify({ on: m.addonOn(${JSON.stringify(key)}), acc: m.getModuleAccess() })))`], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
};
test('Raghavan has Scouts & Guides ON by default, whatever the dashboard says, so its units can never be locked away', () => {
  const r = addonRaw({}); assert.equal(r.on, true); assert.deepEqual(r.acc.addons.list, ['scouts']);
});
const withDashboard = (answer, envSet = {}) => {   // pretend the SVM EdTech Admin answered the heartbeat with this
  const env = Object.assign({}, process.env, { VENDOR_DASHBOARD_URL: 'http://dash.test', VENDOR_SCHOOL_ID: 's', VENDOR_API_KEY: 'k' }); delete env.SCHOOL_ADDONS; Object.assign(env, envSet);
  const code = `globalThis.fetch = async () => ({ json: async () => (${JSON.stringify(answer)}) });
    const m = await import('${path.join(root, 'vendor-reporting.js').replace(/\\/g, '/')}'); m.startVendorReporting(); await new Promise(r => setTimeout(r, 300));
    console.log(JSON.stringify({ scouts: m.addonOn('scouts'), followup: m.addonOn('followup') })); process.exit(0);`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
};
test('Raghavan: once the Admin has answered, its Scouts tick decides (on when ticked, off when not)', () => {
  assert.deepEqual(withDashboard({ planType: 'complete', planAddons: ['scouts'] }), { scouts: true, followup: false });
  assert.deepEqual(withDashboard({ planType: 'complete', planAddons: ['scouts', 'followup'] }), { scouts: true, followup: true });
  assert.deepEqual(withDashboard({ planType: 'complete', planAddons: [] }), { scouts: false, followup: false });
});
test('Raghavan: no plan answer or an unreachable Admin keeps Scouts ON, and an explicit SCHOOL_ADDONS is still added', () => {
  assert.equal(withDashboard({}).scouts, true);
  assert.equal(withDashboard(null).scouts, true);
  assert.equal(withDashboard({ planType: 'complete', planAddons: [] }, { SCHOOL_ADDONS: 'scouts' }).scouts, true);
});
test('another add-on is not opened by that default, and SCHOOL_ADDONS can override it', () => {
  assert.equal(addonRaw({}, 'hostel2').on, false);
  assert.equal(addonRaw({ SCHOOL_ADDONS: 'hostel2' }).on, false);
  assert.equal(addonRaw({ SCHOOL_ADDONS: 'scouts' }).on, true);
});
test('the standard plan tables are unchanged: Scouts & Guides is in no plan bucket', () => {
  const vr = rd('vendor-reporting.js');
  assert.ok(!/TIER_BUCKETS[\s\S]{0,800}scouts/.test(vr.slice(vr.indexOf('const TIER_BUCKETS'), vr.indexOf('const TIER_FEATURES'))));
  const pm = vr.indexOf('const PLAN_MODULE_TO_ERP_KEYS'); assert.ok(pm > 0);
  assert.ok(!vr.slice(pm, vr.indexOf('\n};', pm)).includes('scouts'));
  assert.ok(!/PLAN_GATED_MODULE_KEYS = \[[^\]]*scouts/.test(srv));
});
test('the add-on state only changes from a real dashboard answer', () => { const vr = rd('vendor-reporting.js'); assert.ok(vr.includes("addonState = result.planType") && vr.includes('planAddons')); });

console.log('Server hooks do not change standard modules');
// Run the REAL checkPlanModuleAccess from server.js (and the one from before the add-on existed) on a matrix of schools and modules.
function grabFn(code) { const a = code.indexOf('async function checkPlanModuleAccess'); const b = code.indexOf('// ---------- Generic helpers for "simple" resources'); return code.slice(a, b); }
// "Before the add-on existed" = the same function with the add-on block cut out.
const withoutAddon = (code) => grabFn(code).replace(/\n  \/\/ Optional add-ons[^\n]*\n  for \(const k of moduleKeys\) \{[\s\S]*?\n  \}\n/, '\n');
const build = (code, addonOpen) => new Function('getModuleAccess', 'PLAN_GATED_MODULE_KEYS', 'addonForModule', 'addonOn', grabFn(code) + '; return checkPlanModuleAccess;');
const GATED = ['managefee', 'attendance', 'exams', 'result', 'transport', 'library', 'accounting', 'staff', 'staffpay', 'inventory', 'hostel', 'timetable', 'syllabus', 'announcements', 'inbox', 'noticeboard'];
const run = async (fn, mods, user) => { let out = null; const res = { status: c => ({ json: j => { out = { c, j }; } }) }; const ok = await fn({ authUser: user }, res, mods); return { ok, out }; };
const access = [{ restricted: false, enabledKeys: [] }, { restricted: true, enabledKeys: ['attendance', 'exams'] }, { restricted: true, enabledKeys: [] }];
test('the add-on block really is cut out of the "before" copy', () => { assert.ok(grabFn(srv).includes('addonForModule') && !withoutAddon(srv).includes('addonForModule')); });
test('for every standard module, school plan and role, the plan check answers exactly as before the add-on existed', async () => {
  const user = [{ id: 'u1', role: 'Admin' }, { id: 'u2', role: 'Teacher' }, { id: 'vendor-support', role: 'Admin' }, null];
  for (const acc of access) for (const u of user) for (const mods of [...GATED.map(k => [k]), ['dashboard'], ['subjects'], ['fees', 'attendance'], []]) for (const open of [true, false]) {
    const now = build(srv)(() => acc, GATED, (k) => (k === 'scouts' ? ADDON : undefined), () => open);
    const was = new Function('getModuleAccess', 'PLAN_GATED_MODULE_KEYS', withoutAddon(srv) + '; return checkPlanModuleAccess;')(() => acc, GATED);
    assert.deepEqual(await run(now, mods, u), await run(was, mods, u), JSON.stringify({ acc, u, mods, open }));
  }
});
test('the add-on module is refused for every role and plan when the school does not have it, and allowed when it does', async () => {
  for (const acc of access) for (const u of [{ id: 'u1', role: 'Admin' }, { id: 'u2', role: 'Teacher' }]) {
    const closed = await run(build(srv)(() => acc, GATED, (k) => (k === 'scouts' ? ADDON : undefined), () => false), ['scouts'], u);
    assert.equal(closed.ok, false); assert.equal(closed.out.c, 403); assert.equal(closed.out.j.planRestricted, true);
    const open = await run(build(srv)(() => acc, GATED, (k) => (k === 'scouts' ? ADDON : undefined), () => true), ['scouts'], u);
    assert.equal(open.ok, true);
  }
});
test('the vendor-support login is never blocked', async () => { const r = await run(build(srv)(() => access[1], GATED, () => ADDON, () => false), ['scouts'], { id: 'vendor-support', role: 'Admin' }); assert.equal(r.ok, true); });
test('the add-on screen file is refused (and never cached) for a school without the add-on; other module files are untouched', () => {
  assert.ok(srv.includes('addonForScript(req.params[0])') && srv.includes("res.setHeader('Cache-Control', 'no-store'); return res.status(404)"));
  const g = srv.indexOf('addonForScript(req.params[0])'); assert.ok(g > 0);
  assert.ok(g < srv.indexOf("const file = path.join(__dirname, 'public', 'modules', req.params[0])", g));
});
test('the data key, kv guard and website feed all go through the add-on', () => {
  assert.ok(srv.includes("'scouts-guides': ['scouts']"));
  assert.ok(srv.includes('scoutsAddon.checkWrite(') && srv.includes('scoutsAddon.websiteSummary('));
  assert.ok(srv.includes("if (!addonOn(scoutsAddon.ADDON.id)) { delete out.scouts;"));
});
test('the menu shows only when the add-on is on', () => {
  const rp = rd('public/modules/02-roles-permissions.js');
  assert.ok(rp.includes("function isAddonOn(key)") && rp.includes("allowed.includes('scouts') && isAddonOn('scouts')"));
});
test('the page leaves the add-on script tag out when the school does not have it, and keeps every other tag', () => {
  const f = srv.slice(srv.indexOf('function renderIndexHtml'), srv.indexOf('// gzip for the big static files'));
  const fn = new Function('fs', 'INDEX_HTML_PATH', 'ADDONS', 'addonOn', 'APP_BUILD', f.replace("fs.readFileSync(INDEX_HTML_PATH, 'utf8')", 'INDEX_HTML_PATH') + '; return renderIndexHtml;');
  const html = '<script src="modules/01-a.js"></script>\n<script src="modules/90-scouts-guides.js"></script>\n<script src="modules/91-b.js"></script>\n';
  const off = fn(null, html, [ADDON], () => false, 'B1')(), on = fn(null, html, [ADDON], () => true, 'B1')();
  assert.ok(!off.includes('scouts') && off.includes('modules/01-a.js?v=B1') && off.includes('modules/91-b.js?v=B1'));
  assert.ok(on.includes('modules/90-scouts-guides.js?v=B1') && on.split('\n').length === 4);
});

console.log('Unit leaders may pick students from any class (minimal list)');
const LD = (x) => Object.assign({ enabled: true, units: [{ id: 'u1', leaderStaffId: 'st1', assistStaffIds: ['st2'], members: [] }] }, x || {});
test('a leader and an assistant may fetch the list; another teacher may not', () => {
  assert.equal(directoryAllowed('Teacher', 'st1', LD()), true);
  assert.equal(directoryAllowed('Teacher', 'st2', LD()), true);
  assert.equal(directoryAllowed('Teacher', 'st9', LD()), false);
  assert.equal(directoryAllowed('Teacher', null, LD()), false);
});
test('Parent, Student, Accountant never get it; Admin/Principal do not need it', () => { ['Parent', 'Student', 'Accountant', 'Office Assistant', 'Admin', 'Principal'].forEach(r => assert.equal(directoryAllowed(r, 'st1', LD()), false, r)); });
test('closed when Scouts & Guides is off or the Admin switched the option off; ON by default', () => {
  assert.equal(directoryAllowed('Teacher', 'st1', LD({ enabled: false })), false);
  assert.equal(directoryAllowed('Teacher', 'st1', LD({ leaderPickAll: false })), false);
  assert.equal(directoryAllowed('Teacher', 'st1', LD({ leaderPickAll: true })), true);
});
test('only name, class, section, id and status leave the server', () => {
  const row = directoryRow({ id: 'a', first_name: 'A', last_name: 'B', class_name: '2', section: 'A', status: 'Active', extra: { fatherPhone: '1' }, phone: '9', admission_no: '5' });
  assert.deepEqual(Object.keys(row).sort(), ['className', 'firstName', 'id', 'lastName', 'section', 'status']);
});
test('only the Admin can switch the option; leaders still add members normally', () => {
  const prev = LD(); const next = JSON.parse(JSON.stringify(prev)); next.leaderPickAll = false;
  refused(checkWrite('Teacher', prev, next), 'Only the Admin');
  assert.equal(checkWrite('Admin', prev, next), null);
  const n2 = JSON.parse(JSON.stringify(prev)); n2.units[0].members = ['s1', 's2'];
  assert.equal(checkWrite('Teacher', prev, n2), null);
  const off = LD({ leaderPickAll: false }); const same = JSON.parse(JSON.stringify(off)); same.units[0].members = ['s1'];
  assert.equal(checkWrite('Teacher', off, same), null);
});
test('the route is wired, outside sign-in, and selects only the minimal columns', () => {
  assert.ok(srv.includes("app.get('/api/scouts/students'") && srv.includes('scoutsAddon.directoryAllowed') && srv.includes('SELECT id, first_name, last_name, class_name, section, status FROM students'));
  assert.ok(!/api\/scouts\/students/.test(rd('public/modules/01-sidebar-search-validation-auth.js')));
});

console.log('Bridge to the Student / Parent login and the leaders\' messages');
const BD = () => ({ enabled: true, ids: { s1: 'BSG1', s2: 'BSG2' }, units: [{ id: 'u1', kind: 'Cubs', name: 'Cubs A', leaderStaffId: 'st1', members: ['s1', 's3'] }, { id: 'u2', kind: 'Scouts', name: 'Scouts B', leaderStaffId: 'st2', members: ['s2'] }],
  activities: [{ id: 'a1', unitId: 'u1', date: '2026-12-01', title: 'Meet', status: 'approved', present: ['s1'], notes: 'private note' }, { id: 'a2', unitId: 'u1', date: '2026-12-08', title: 'Pending one', status: 'pending', present: ['s1'] }, { id: 'a3', unitId: 'u1', date: '2026-12-09', title: 'Old', present: [] }, { id: 'a4', unitId: 'u2', date: '2026-12-09', title: 'Other unit', status: 'approved', present: ['s2'] }],
  awards: [{ id: 'w1', studentId: 's1', level: 'Pravesh', date: '2026-12-02', status: 'approved' }, { id: 'w2', studentId: 's1', level: 'Not yet', date: '2026-12-03', status: 'pending' }, { id: 'w3', studentId: 's3', level: 'Other child', status: 'approved' }] });
test('a family sees only their own child: approved meetings and badges, with presence, never pending entries or other children', () => {
  const v = childView(BD(), 's1', 'Paul');
  assert.equal(v.unit.name, 'Cubs A'); assert.equal(v.unit.leader, 'Paul'); assert.equal(v.bsgId, 'BSG1');
  assert.deepEqual(v.activities.map(a => a.id), ['a3', 'a1']);
  assert.equal(v.attendance.present, 1); assert.equal(v.attendance.total, 2);
  assert.deepEqual(v.badges.map(b => b.level), ['Pravesh']);
  const txt = JSON.stringify(v); assert.ok(!txt.includes('private note') && !txt.includes('Other child') && !txt.includes('s3') && !txt.includes('Other unit'));
});
test('no card when the child is in no unit or Scouts & Guides is off', () => { assert.equal(childView(BD(), 'zz', ''), null); const d = BD(); d.enabled = false; assert.equal(childView(d, 's1', ''), null); });
test('only the unit\'s own leader, Admin or Principal may message a unit; other teachers and families never', () => {
  assert.equal(mayMessageUnit('Teacher', 'st1', BD(), 'u1'), true);
  assert.equal(mayMessageUnit('Teacher', 'st1', BD(), 'u2'), false);
  assert.equal(mayMessageUnit('Teacher', 'st9', BD(), 'u1'), false);
  assert.equal(mayMessageUnit('Admin', '', BD(), 'u1'), true); assert.equal(mayMessageUnit('Principal', '', BD(), 'u2'), true);
  ['Parent', 'Student', 'Accountant'].forEach(r => assert.equal(mayMessageUnit(r, 'st1', BD(), 'u1'), false));
  const off = BD(); off.enabled = false; assert.equal(mayMessageUnit('Admin', '', off, 'u1'), false);
});
test('recipients are the unit\'s members as the server holds them', () => { assert.deepEqual(unitMemberIds(BD(), 'u1'), ['s1', 's3']); assert.deepEqual(unitMemberIds(BD(), 'nope'), []); });
test('message text is capped and carries the unit name', () => { const m = messageText('Hi', 'x'.repeat(5000), 'Cubs A'); assert.ok(m.title.includes('Cubs A: Hi') && m.body.length === 2000); });
test('a leader\'s message waits for approval; the routes are wired and read-only for families', () => {
  const i = srv.indexOf("app.post('/api/scouts/notify'"); const blk = srv.slice(i, i + 4200);
  assert.ok(blk.includes('!req.__approvedReplay && scoutsAddon.messageNeedsApproval(req.authUser.role, d)') && blk.includes('storeHeld(') && blk.includes('res.status(202)'));
  assert.ok(blk.indexOf('storeHeld(') < blk.indexOf('sendPushToUser('), 'approval comes before any family is notified');
  assert.ok(blk.includes('mayMessageUnit') && blk.includes('unitMemberIds'));
  assert.ok(srv.includes("app.get('/api/scouts/my-child'") && srv.includes('PARENT_LOGIN_ROLES.includes(req.authUser.role)'));
});

console.log('Admin\'s permission matrix');
test('every switch is ON unless the Admin turns it OFF', () => { PERM_KEYS.forEach(k => { assert.equal(permOn({}, k), true); assert.equal(permOn({ [k]: false }, k), false); assert.equal(permOn({ [k]: true }, k), true); }); });
test('only the Admin can change any switch', () => {
  PERM_KEYS.forEach(k => { const prev = BD(); const next = JSON.parse(JSON.stringify(prev)); next[k] = false; refused(checkWrite('Teacher', prev, next), 'Only the Admin'); refused(checkWrite('Principal', prev, next), 'Only the Admin'); assert.equal(checkWrite('Admin', prev, next), null); });
});
test('messages: leader waits by default, Principal goes straight, Admin always; the Admin can change both', () => {
  assert.equal(messageNeedsApproval('Teacher', {}), true); assert.equal(messageNeedsApproval('Principal', {}), false); assert.equal(messageNeedsApproval('Admin', { leaderMessageApproval: false }), false);
  assert.equal(messageNeedsApproval('Teacher', { leaderMessageApproval: false }), false);
  assert.equal(messageNeedsApproval('Principal', { principalMessageDirect: false }), true);
});
test('parent card switches hide the whole card, the meetings or the badges', () => {
  assert.equal(childView(Object.assign(BD(), { portalShow: false }), 's1', ''), null);
  const m = childView(Object.assign(BD(), { portalMeetings: false }), 's1', ''); assert.equal(m.activities.length, 0); assert.equal(m.attendance.total, 0); assert.equal(m.badges.length, 1);
  const b = childView(Object.assign(BD(), { portalBadges: false }), 's1', ''); assert.equal(b.badges.length, 0); assert.equal(b.activities.length, 2);
});
test('the notify route follows the matrix', () => { assert.ok(srv.includes('scoutsAddon.messageNeedsApproval(req.authUser.role, d)')); });

done('scouts-addon');
