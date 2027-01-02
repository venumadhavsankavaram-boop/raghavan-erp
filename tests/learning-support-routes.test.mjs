// Learning Support routes against a scripted stand-in for the database.   Run: node tests/learning-support-routes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as L from '../addons/learning-support-v2.js';

const U = { admin: { id: 'u-a', role: 'Admin', name: 'Venu' }, principal: { id: 'u-p', role: 'Principal', name: 'Principal' }, teacher: { id: 'u-t', role: 'Teacher', name: 'Ravi Sir' },
  other: { id: 'u-o', role: 'Teacher', name: 'Other Sir' }, parent: { id: 'u-par', role: 'Parent', name: 'Parent' }, acct: { id: 'u-ac', role: 'Accountant', name: 'Acct' },
  imp: { id: 'u-a', role: 'Admin', name: 'Venu', impersonatedBy: 'x' } };
const STU = [
  { id: 's1', first_name: 'Asha', last_name: 'K', class_name: 'Class 3', section: 'A', extra: '{"rollNo":"4"}' },
  { id: 's2', first_name: 'Bala', last_name: 'M', class_name: 'Class 6', section: 'B', extra: '{}' },
];
function makeApp() { const routes = {}; const app = {}; ['get', 'post', 'put'].forEach((v) => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; }); return { app, routes }; }
const call = async (routes, key, { user, params = {}, query = {}, body = {} } = {}) => {
  const [verb, p] = key.split(' ');
  const hit = routes[key] || routes[Object.keys(routes).find((k) => k.split(' ')[0] === verb && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(p))];
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await hit({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
/** answers: [[regex, rows | (text, vals) => rows]] ; first match wins; every query is recorded */
function boot({ on = true, enabled = true, teachersOn = true, parentOn = false, pilot, override, scopeOf, answers = [] } = {}) {
  const log = []; const audits = [];
  const find = (text, vals) => { const h = answers.find(([re]) => re.test(text)); const v = h ? h[1] : []; return typeof v === 'function' ? v(text, vals) : v; };
  const sql = async (strings, ...vals) => { const text = strings.join('?'); log.push({ text, vals }); if (/FROM ls_settings/.test(text)) return enabled ? [{ k: 'enabled', v: 'true' }, ...(teachersOn ? [{ k: 'teachersEnabled', v: 'true' }] : []), ...(parentOn ? [{ k: 'parentVisible', v: 'true' }] : []), ...(pilot ? [{ k: 'pilotClasses', v: JSON.stringify(pilot) }] : [])] : (teachersOn ? [{ k: 'teachersEnabled', v: 'true' }] : []); return find(text, vals); };
  sql.query = async (text, vals = []) => { log.push({ text, vals }); return find(text, vals); };
  const { app, routes } = makeApp();
  L.installRoutes(app, { sql, addonOn: () => on, myStudents: async () => [{ id: 's1', name: 'Asha K' }], crypto, log() {}, getRoleOverride: async () => override, auditNote: async (...a) => { audits.push(a); }, todayInSchoolTz: () => '2026-12-30',
    getTeacherScope: async (id) => (scopeOf ? scopeOf(id) : { staffId: 'st1', classTeacherOf: { className: 'Class 3', section: 'A' }, subjectSections: [] }) });
  return { routes, log, audits };
}
const studentsQ = [/FROM students WHERE deleted_at IS NULL AND \(status/, STU];

test('a school without the add-on, signed-out users, parents and unprivileged staff are all kept out', async () => {
  assert.equal((await call(boot({ on: false }).routes, 'GET /api/learning-support/overview', { user: U.admin })).code, 403);
  const e = boot();
  assert.equal((await call(e.routes, 'GET /api/learning-support/overview', { user: null })).code, 401);
  assert.equal((await call(e.routes, 'GET /api/learning-support/overview', { user: U.parent })).code, 403);
  assert.equal((await call(e.routes, 'GET /api/learning-support/overview', { user: U.acct })).code, 403, 'an Accountant has no access unless the matrix gives it');
  assert.equal((await call(boot({ override: { learn_support: { view: true } } }).routes, 'GET /api/learning-support/settings', { user: U.acct })).code, 200);
});

test('switched OFF: overview says so (and the Admin can switch it on); every other screen is refused', async () => {
  const e = boot({ enabled: false });
  const o = await call(e.routes, 'GET /api/learning-support/overview', { user: U.teacher });
  assert.equal(o.code, 200); assert.equal(o.body.enabled, false); assert.equal(o.body.can.settings, false);
  const a = await call(e.routes, 'GET /api/learning-support/overview', { user: U.admin });
  assert.equal(a.body.can.settings, true);
  const r = await call(e.routes, 'GET /api/learning-support/roster', { user: U.teacher });
  assert.equal(r.code, 409); assert.equal(r.body.off, true);
  const w = await call(e.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', level: 2 } });
  assert.equal(w.code, 409);
});

test('settings: only the Admin can change them, never while "logged in as", and the change is audited', async () => {
  const e = boot({ enabled: false });
  assert.equal((await call(e.routes, 'PUT /api/learning-support/settings', { user: U.principal, body: { enabled: true } })).code, 403);
  assert.equal((await call(e.routes, 'PUT /api/learning-support/settings', { user: U.teacher, body: { enabled: true } })).code, 403);
  assert.equal((await call(e.routes, 'PUT /api/learning-support/settings', { user: U.imp, body: { enabled: true } })).code, 403);
  const ok = await call(e.routes, 'PUT /api/learning-support/settings', { user: U.admin, body: { enabled: true, passPct: 40 } });
  assert.equal(ok.code, 200); assert.equal(ok.body.settings.enabled, true); assert.equal(ok.body.settings.passPct, 40);
  assert.ok(e.log.some((q) => /INSERT INTO ls_settings/.test(q.text)));
  assert.match(e.audits[0][5], /switched ON/);
});

test('a Teacher sees only the classes they teach; the Principal sees everyone', async () => {
  const e = boot({ answers: [studentsQ] });
  const t = await call(e.routes, 'GET /api/learning-support/roster', { user: U.teacher });
  assert.deepEqual(t.body.classes.map((c) => c.className), ['Class 3']);
  const p = await call(e.routes, 'GET /api/learning-support/roster', { user: U.principal });
  assert.deepEqual(p.body.classes.map((c) => c.className), ['Class 3', 'Class 6']);
  const cls = await call(e.routes, 'GET /api/learning-support/roster', { user: U.teacher, query: { className: 'Class 6' } });
  assert.equal(cls.body.students.length, 0, 'asking for another class returns nothing');
});

test('level checks: a Teacher cannot record for a child outside their classes; bad levels are refused', async () => {
  const e = boot({ answers: [[/FROM students WHERE id IN/, (t, v) => STU.filter((s) => v.includes(s.id))]] });
  const bad = await call(e.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { studentId: 's2', subject: 'Maths', level: 2 } });
  assert.equal(bad.code, 403);
  const six = await call(e.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', level: 6 } });
  assert.equal(six.code, 400);
  const ok = await call(e.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { entries: [{ studentId: 's1', subject: 'English', skill: 'Reading', level: 2 }] } });
  assert.equal(ok.code, 200); assert.equal(ok.body.saved, 1);
  assert.ok(e.log.some((q) => /INSERT INTO ls_levels/.test(q.text)));
});

const goodCase = { studentId: 's1', subject: 'English', skill: 'Reading', tier: 2, goal: 'Reads 5 simple sentences', plan: 'Group reading three times a week', baselineLevel: 2, targetLevel: 3 };
const caseAnswers = (extra = []) => [...extra, [/FROM students WHERE id = \$1 AND deleted_at/, [STU[0]]], [/FROM ls_cases WHERE student_id = \$1 AND subject/, []]];
test('starting a plan: needs a goal and plan, one open plan per child+skill, Teacher owns their own plans', async () => {
  const e = boot({ answers: caseAnswers() });
  const ok = await call(e.routes, 'POST /api/learning-support/cases', { user: U.teacher, body: goodCase });
  assert.equal(ok.code, 200, JSON.stringify(ok.body));
  const ins = e.log.find((q) => /INSERT INTO ls_cases/.test(q.text)); assert.ok(ins);
  assert.ok(ins.vals.includes('st1'), 'owner = the teacher (staff id st1)');
  assert.equal((await call(e.routes, 'POST /api/learning-support/cases', { user: U.teacher, body: { ...goodCase, goal: '' } })).code, 400);
  const dup = boot({ answers: caseAnswers([[/FROM ls_cases WHERE student_id = \$1 AND subject/, [{ id: 'x' }]]]) });
  assert.equal((await call(dup.routes, 'POST /api/learning-support/cases', { user: U.teacher, body: goodCase })).code, 409);
  const out = boot({ answers: [[/FROM students WHERE id = \$1 AND deleted_at/, [STU[1]]]] });
  assert.equal((await call(out.routes, 'POST /api/learning-support/cases', { user: U.teacher, body: { ...goodCase, studentId: 's2' } })).code, 403, 'a child from another class');
  const mgr = boot({ answers: caseAnswers() });
  assert.equal((await call(mgr.routes, 'POST /api/learning-support/cases', { user: U.principal, body: goodCase })).code, 400, 'a manager must choose who runs the plan');
});

const row = (o = {}) => ({ id: 'c1', student_id: 's1', subject: 'English', skill: 'Reading', status: 'active', tier: 2, owner_staff_id: 'st1', owner_name: 'Ravi Sir', start_date: '2026-11-01', review_on: '2026-12-13', baseline_level: 2, target_level: 3, ...o });
const sess = (n, present = 1) => Array.from({ length: n }, (_, i) => ({ present, progress: 'better' }));
test('a child cannot leave the programme without the evidence; with it, the plan is completed and recorded', async () => {
  const base = (checks, levels) => [[/FROM ls_cases WHERE id = \$1/, [row()]], [/FROM students WHERE id = \$1/, [STU[0]]], [/FROM ls_checkins WHERE|SELECT present, progress FROM ls_checkins/, checks], [/FROM ls_levels WHERE student_id/, levels]];
  const no = boot({ answers: base(sess(3), []) });
  const r1 = await call(no.routes, 'POST /api/learning-support/cases/:id/exit', { user: U.teacher, params: { id: 'c1' }, body: {} });
  assert.equal(r1.code, 409); assert.ok(r1.body.problems.length >= 2);
  assert.ok(!no.log.some((q) => /UPDATE ls_cases SET status = 'exited'/.test(q.text)), 'nothing was changed');
  const yes = boot({ answers: base(sess(8), [{ subject: 'English', skill: 'Reading', level: 3, assessed_on: '2026-12-20' }]) });
  const r2 = await call(yes.routes, 'POST /api/learning-support/cases/:id/exit', { user: U.teacher, params: { id: 'c1' }, body: { note: 'Reads well now' } });
  assert.equal(r2.code, 200); assert.equal(r2.body.level, 3);
  assert.ok(yes.log.some((q) => /UPDATE ls_cases SET status = 'exited'/.test(q.text)));
  assert.ok(yes.log.some((q) => /INSERT INTO ls_log/.test(q.text)));
});

test("another teacher's plan cannot be changed; closing a plan needs 'approve' and a reason + note", async () => {
  const ans = [[/FROM ls_cases WHERE id = \$1/, [row()]], [/FROM students WHERE id = \$1/, [STU[0]]]];
  const other = boot({ answers: ans, scopeOf: () => ({ staffId: 'st9', classTeacherOf: { className: 'Class 6', section: 'B' }, subjectSections: [] }) });
  assert.equal((await call(other.routes, 'POST /api/learning-support/cases/:id/pause', { user: U.other, params: { id: 'c1' }, body: { note: 'long illness' } })).code, 403);
  const e = boot({ answers: ans });
  assert.equal((await call(e.routes, 'POST /api/learning-support/cases/:id/close', { user: U.teacher, params: { id: 'c1' }, body: { reason: 'Left the school', note: 'moved away' } })).code, 403, 'a Teacher cannot close');
  assert.equal((await call(e.routes, 'POST /api/learning-support/cases/:id/close', { user: U.principal, params: { id: 'c1' }, body: { reason: 'made up', note: 'moved away from town' } })).code, 400);
  assert.equal((await call(e.routes, 'POST /api/learning-support/cases/:id/close', { user: U.principal, params: { id: 'c1' }, body: { reason: 'Left the school', note: 'x' } })).code, 400);
  const ok = await call(e.routes, 'POST /api/learning-support/cases/:id/close', { user: U.principal, params: { id: 'c1' }, body: { reason: 'Left the school', note: 'moved to another town' } });
  assert.equal(ok.code, 200);
  assert.ok(e.log.some((q) => /status = 'closed'/.test(q.text)));
  assert.ok(e.audits.some((a) => /Plan closed/.test(a[5])));
});

test('"log in as" (view-only) cannot change anything', async () => {
  const e = boot({ answers: caseAnswers() });
  assert.equal((await call(e.routes, 'POST /api/learning-support/cases', { user: { ...U.admin, impersonatedBy: 'x' }, body: goodCase })).code, 403);
  assert.equal((await call(e.routes, 'POST /api/learning-support/levels', { user: U.imp, body: { studentId: 's1', subject: 'Maths', level: 2 } })).code, 403);
});

test('group roll call: only the group owner (or a manager), only its own children, results required', async () => {
  const g = { id: 'g1', name: 'C3 Reading', subject: 'English', skill: 'Reading', tier: 2, owner_staff_id: 'st1', active: 1 };
  const ans = [[/FROM ls_groups WHERE id = \$1/, [g]], [/SELECT id FROM ls_cases WHERE group_id = \$1/, [{ id: 'c1' }, { id: 'c2' }]]];
  const e = boot({ answers: ans });
  const body = { date: '2026-12-29', topic: 'Blending', rows: [{ caseId: 'c1', present: true, progress: 'better' }, { caseId: 'c2', present: false }] };
  const ok = await call(e.routes, 'POST /api/learning-support/groups/:id/session', { user: U.teacher, params: { id: 'g1' }, body });
  assert.equal(ok.code, 200); assert.equal(ok.body.saved, 2);
  assert.equal(e.log.filter((q) => /INSERT INTO ls_checkins/.test(q.text)).length, 2);
  const notMine = boot({ answers: ans, scopeOf: () => ({ staffId: 'st9', classTeacherOf: null, subjectSections: [] }) });
  assert.equal((await call(notMine.routes, 'POST /api/learning-support/groups/:id/session', { user: U.other, params: { id: 'g1' }, body })).code, 403);
  assert.equal((await call(e.routes, 'POST /api/learning-support/groups/:id/session', { user: U.teacher, params: { id: 'g1' }, body: { rows: [{ caseId: 'zz', present: false }] } })).code, 400);
  assert.equal((await call(e.routes, 'POST /api/learning-support/groups/:id/session', { user: U.teacher, params: { id: 'g1' }, body: { rows: [{ caseId: 'c1', present: true }] } })).code, 400);
  assert.equal((await call(e.routes, 'POST /api/learning-support/groups/:id/session', { user: U.principal, params: { id: 'g1' }, body })).code, 200);
});

test('group members must match the group\'s subject/skill and stay under the size limit', async () => {
  const g = { id: 'g1', name: 'C3 Reading', subject: 'English', skill: 'Reading', tier: 2, owner_staff_id: 'st1', active: 1 };
  const cases = [row({ id: 'c1' }), row({ id: 'c2', subject: 'Maths', skill: '' })];
  const e = boot({ answers: [[/FROM ls_groups WHERE id = \$1/, [g]], [/FROM ls_cases WHERE id IN/, (t, v) => cases.filter((c) => v.includes(c.id))], [/COUNT\(\*\) AS n FROM ls_cases WHERE group_id/, [{ n: 9 }]]] });
  assert.equal((await call(e.routes, 'POST /api/learning-support/groups/:id/members', { user: U.teacher, params: { id: 'g1' }, body: { add: ['c2'] } })).code, 409, 'Maths child in a reading group');
  assert.equal((await call(e.routes, 'POST /api/learning-support/groups/:id/members', { user: U.teacher, params: { id: 'g1' }, body: { add: ['c1'] } })).code, 200);
  const e2 = boot({ answers: [[/FROM ls_groups WHERE id = \$1/, [g]], [/FROM ls_cases WHERE id IN/, (t, v) => cases.filter((c) => v.includes(c.id))], [/COUNT\(\*\) AS n FROM ls_cases WHERE group_id/, [{ n: 10 }]]] });
  assert.equal((await call(e2.routes, 'POST /api/learning-support/groups/:id/members', { user: U.teacher, params: { id: 'g1' }, body: { add: ['c1'] } })).code, 409, 'group is full');
});

test('"not an issue" needs a reason and is recorded in the audit trail', async () => {
  const e = boot({ answers: [[/FROM students WHERE id = \$1/, [STU[0]]]] });
  assert.equal((await call(e.routes, 'POST /api/learning-support/dismiss', { user: U.teacher, body: { studentId: 's1', reason: 'x' } })).code, 400);
  const ok = await call(e.routes, 'POST /api/learning-support/dismiss', { user: U.teacher, body: { studentId: 's1', subject: '*', days: 30, reason: 'Was ill during the exam' } });
  assert.equal(ok.code, 200); assert.equal(ok.body.until, '2027-01-29');
  assert.ok(e.audits.some((a) => /hidden from the watch list/.test(a[5])));
});

test('dashboard is for the Principal / Admin only', async () => {
  const e = boot({ answers: [studentsQ] });
  assert.equal((await call(e.routes, 'GET /api/learning-support/dashboard', { user: U.teacher })).code, 403);
  const p = await call(e.routes, 'GET /api/learning-support/dashboard', { user: U.principal });
  assert.equal(p.code, 200); assert.equal(p.body.studentsTotal, 2); assert.equal(p.body.stats.active, 0);
});

test('wiring: menu entry, view, permissions row, role lists, script tag and server hook all exist', () => {
  const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  const idx = read('public/index.html');
  assert.ok(idx.includes('id="navLearnSupport"') && idx.includes('id="view-learnsupport"') && idx.includes('modules/94c-learning-support-ui.js'));
  assert.ok(read('public/modules/02-roles-permissions.js').includes("key:'learn_support'"));
  assert.ok(read('public/modules/03-view-switching.js').includes("view === 'learnsupport'"));
  const roles = read('public/modules/01-sidebar-search-validation-auth.js');
  assert.ok(/Admin: \[[^\]]*'learn_support'/.test(roles) && /Principal: \[[^\]]*'learn_support'/.test(roles) && /Teacher: \['learn_support'/.test(roles));
  const srv = read('server.js');
  assert.ok(srv.includes("addons/learning-support-v2.js") && srv.includes('learnAddon.ADDON') && srv.includes('learnAddon.installRoutes'));
  assert.deepEqual(L.ADDON.scripts, ['94c-learning-support-ui.js', '94d-question-review-ui.js']);
  assert.ok(fs.existsSync(new URL('../public/modules/' + L.ADDON.scripts[0], import.meta.url)));
});

test('parents: nothing until the Admin switches the parent card on; then only the safe fields, only for their own child', async () => {
  const pc = { id: 'c1', student_id: 's1', subject: 'English', skill: 'Reading', status: 'active', tier: 3, gap: 'cannot decode words', goal: 'Level 2 to 3', plan: 'secret plan', owner_name: 'Ravi Kumar', parent_told: 1, parent_note: 'Read together for 10 minutes', group_id: 'g1', reasons: '["fail"]' };
  const ans = [[/FROM ls_cases WHERE student_id IN/, [pc]], [/FROM ls_checkins WHERE case_id/, [{ sess_date: '2026-12-29', present: 1, progress: 'better' }, { sess_date: '2026-12-28', present: 1, progress: 'better' }, { sess_date: '2026-12-26', present: 1, progress: 'better' }]], [/FROM ls_groups WHERE id = \$1/, [{ days: 'Mon, Wed', slot: 'Period 6' }]]];
  const off = boot({ answers: ans });
  assert.deepEqual((await call(off.routes, 'GET /api/learning-support/parent', { user: U.parent })).body.items, [], 'switch is OFF by default');
  const on = boot({ parentOn: true, answers: ans });
  const r = await call(on.routes, 'GET /api/learning-support/parent', { user: U.parent });
  assert.equal(r.body.items.length, 1);
  const it = r.body.items[0]; assert.equal(it.label, 'Extra help with English reading'); assert.equal(it.progress, 'Doing well'); assert.equal(it.when, 'Mon, Wed · Period 6'); assert.equal(it.teacher, 'Ravi');
  assert.ok(!/Tier|tier|Level|decode|secret|fail|reasons|goal|gap/.test(JSON.stringify(r.body)), 'no tier, level, gap, goal, plan or watch reasons reach a parent');
  const q = on.log.find((x) => /FROM ls_cases WHERE student_id IN/.test(x.text)); assert.deepEqual(q.vals, ['s1'], 'only the parent\'s own child is asked for');
  assert.equal((await call(on.routes, 'GET /api/learning-support/parent', { user: U.teacher })).code, 403);
  assert.equal((await call(on.routes, 'GET /api/learning-support/parent', { user: null })).code, 401);
  assert.equal((await call(on.routes, 'GET /api/learning-support/overview', { user: U.parent })).code, 403, 'staff screens stay closed to parents');
});

test('a plan for a child who has left is flagged and not counted; the overview carries goals and suggestions', async () => {
  const e = boot({ answers: [studentsQ, [/FROM ls_cases WHERE status IN/, [row({ id: 'cL', student_id: 's9', status: 'active' }), row({ id: 'cK', student_id: 's1', status: 'active' })]],
    [/FROM students WHERE id IN/, [{ ...STU[0], stu_status: 'Active' }, { id: 's9', first_name: 'Gone', last_name: 'Kid', class_name: 'Class 3', section: 'A', extra: '{}', stu_status: 'Left', deleted_at: null }]]] });
  const r = await call(e.routes, 'GET /api/learning-support/overview', { user: U.principal });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.kpis.active, 1, 'only the child still in school is counted');
  assert.deepEqual(r.body.left, ['cL']); assert.ok(r.body.advice.some((a) => a.id === 'left'));
  assert.ok(Array.isArray(r.body.goals) && Array.isArray(r.body.advice));
});

test('first phase: only the chosen classes appear for everyone; empty means the whole school', async () => {
  const all = boot({ answers: [studentsQ] });
  assert.deepEqual((await call(all.routes, 'GET /api/learning-support/roster', { user: U.principal })).body.classes.map((c) => c.className), ['Class 3', 'Class 6']);
  const ph = boot({ pilot: ['Class 6'], answers: [studentsQ] });
  assert.deepEqual((await call(ph.routes, 'GET /api/learning-support/roster', { user: U.principal })).body.classes.map((c) => c.className), ['Class 6']);
  assert.deepEqual((await call(ph.routes, 'GET /api/learning-support/roster', { user: U.teacher })).body.classes, [], 'a teacher whose class is not in the first phase sees nothing yet');
  const ov = await call(ph.routes, 'GET /api/learning-support/overview', { user: U.admin });
  assert.deepEqual(ov.body.pilot, ['Class 6']); assert.ok(Array.isArray(ov.body.allClasses));
  const st = await call(ph.routes, 'GET /api/learning-support/student/:id', { user: U.principal, params: { id: 's1' }, answers: [] });
  assert.equal(st.code, 404, 'a child outside the first phase is not opened');
});

test('teachers switch: with it OFF a Teacher is kept out (and cannot see the sidebar entry) while Admin and Principal can still try everything', async () => {
  const e = boot({ teachersOn: false });
  const t = await call(e.routes, 'GET /api/learning-support/overview', { user: U.teacher });
  assert.equal(t.code, 409); assert.equal(t.body.teachersOff, true);
  assert.equal((await call(e.routes, 'GET /api/learning-support/settings', { user: U.teacher })).code, 409);
  assert.equal((await call(e.routes, 'GET /api/learning-support/overview', { user: U.admin })).code, 200);
  assert.equal((await call(e.routes, 'GET /api/learning-support/overview', { user: U.principal })).code, 200);
  const ok = await call(e.routes, 'PUT /api/learning-support/settings', { user: U.admin, body: { teachersEnabled: true } });
  assert.equal(ok.code, 200); assert.equal(ok.body.settings.teachersEnabled, true);
  assert.equal((await call(e.routes, 'PUT /api/learning-support/settings', { user: U.teacher, body: { teachersEnabled: true } })).code, 409);
  assert.equal(L.DEFAULT_SETTINGS.teachersEnabled, false);
  const ui = fs.readFileSync(new URL('../public/modules/94c-learning-support-ui.js', import.meta.url), 'utf8');
  assert.ok(ui.includes('lsTeacherSwitch') && ui.includes('settings.enabled && (j.settings.teachersEnabled || j.settings.reviewOn)'));
});
