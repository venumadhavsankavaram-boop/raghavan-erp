// Ready-made plans: class group x subject x skill x level -> weekly programme.   Run: node tests/learning-support-plans.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as L from '../addons/learning-support-v2.js';

const CLASSES = ['LKG', 'Class 2', 'Class 5', 'Class 7', 'Class 10'];
test('every class group, subject, skill, level and tier gives a complete plan that fits the plan box', () => {
  let n = 0;
  for (const f of L.FOCUS) for (const skill of f.skills) for (const className of CLASSES) for (const level of [1, 2, 3, 4]) for (const tier of [2, 3]) {
    const t = L.buildPlanTemplate({ subject: f.subject, skill, className, level, tier });
    assert.ok(!t.error, `${f.subject} ${skill} ${className} L${level}`);
    assert.ok(t.plan.length >= 10 && t.plan.length <= 2000, `plan length ${t.plan.length}`);
    assert.ok(t.goal.length >= 8 && t.goal.length <= 300 && t.gap.length <= 300 && t.parentNote.length > 10 && t.parentNote.length <= 300);
    assert.equal(t.weeksPlan.length, t.weeks); assert.equal(t.weeksPlan[0].week, 1); assert.equal(t.weeksPlan.at(-1).week, t.weeks);
    assert.ok(t.weeksPlan.every((w) => w.activities.length >= 3), 'three activities a week');
    assert.ok(t.target > level && t.target <= 5);
    assert.equal(t.sessionsPerWeek, tier === 3 ? 5 : 3);
    // the plan can be saved exactly as written
    const ok = L.checkCaseWrite({ studentId: 's1', subject: f.subject, skill, tier, goal: t.goal, plan: t.plan, gap: t.gap, baselineLevel: level, targetLevel: t.target, parentNote: t.parentNote }, { today: '2026-12-30', settings: {} });
    assert.ok(ok.v, ok.error); n++;
  }
  assert.ok(n > 400);
});

test('the plan steps up halfway, uses the child\'s own textbook for older classes, and is the same every time', () => {
  const young = L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 2', level: 2, tier: 2 });
  const old = L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 7', level: 2, tier: 2 });
  assert.equal(young.weeks, 6);
  assert.match(young.weeksPlan[1].title, /Build Level 2/); assert.match(young.weeksPlan[4].title, /Step up towards Level 3/);
  assert.ok(young.weeksPlan[1].activities.some((a) => L.ACTIVITY_BANK['Maths|'][2].includes(a)));
  assert.ok(young.weeksPlan[4].activities.every((a) => L.ACTIVITY_BANK['Maths|'][3].includes(a)), 'the second half uses the next level\'s activities');
  assert.ok(!young.materials.some((m) => /textbook/.test(m)) && old.materials.some((m) => /textbook/.test(m)));
  assert.ok(old.weeksPlan.slice(1, -1).every((w) => w.activities.includes(L.TEXTBOOK_TASK['Maths|'])), 'an older child gets class-book work every teaching week');
  assert.match(old.bandNote, /own class books/);
  assert.deepEqual(L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 7', level: 2, tier: 2 }), old);
  assert.equal(L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 2', level: 2, tier: 3 }).sessionsPerWeek, 5);
});

test('missing level is flagged, level 5 and a wrong subject are refused, weeks and target are kept sensible', () => {
  const a = L.buildPlanTemplate({ subject: 'English', skill: 'Reading', className: 'Class 4' });
  assert.equal(a.assumedLevel, true); assert.ok(a.level >= 1 && a.level <= 4);
  assert.ok(L.buildPlanTemplate({ subject: 'English', skill: 'Reading', className: 'Class 4', level: 5 }).error);
  assert.ok(L.buildPlanTemplate({ subject: 'Dance', skill: '', className: 'Class 4', level: 2 }).error);
  assert.ok(L.buildPlanTemplate({ subject: 'English', skill: 'Dancing', className: 'Class 4', level: 2 }).error);
  assert.equal(L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 4', level: 1, weeks: 99 }).weeks, 8);
  assert.equal(L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 4', level: 1, weeks: 1 }).weeks, 4);
  assert.equal(L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 4', level: 1, targetLevel: 3 }).target, 3);
  assert.equal(L.buildPlanTemplate({ subject: 'Maths', skill: '', className: 'Class 4', level: 3, targetLevel: 2 }).target, 4, 'a target below the start is replaced');
});

test('the parent note is plain: no scores, levels or labels', () => {
  for (const [k, v] of Object.entries(L.HOME_TASKS)) v.forEach((x) => { assert.ok(x.length <= 300, k); assert.ok(!/level|tier|score|weak|backward|slow|remedial/i.test(x), x); });
});

test('this-week guide: before, week number, behind, and re-test time', () => {
  const c = { startDate: '2026-12-01', reviewOn: '2027-01-12', tier: 2, subject: 'English', skill: 'Reading', baselineLevel: 2, targetLevel: 3, className: 'Class 3' };
  assert.equal(L.weekGuide(c, [], '2026-11-25').state, 'before');
  const w1 = L.weekGuide(c, [], '2026-12-03'); assert.equal(w1.weekNo, 1); assert.equal(w1.state, 'ok'); assert.ok(w1.activities.length >= 3);
  const w3 = L.weekGuide(c, [{ date: '2026-12-02' }, { date: '2026-12-04' }, { date: '2026-12-08' }], '2026-12-16');
  assert.equal(w3.weekNo, 3); assert.equal(w3.expectedSoFar, 6); assert.equal(w3.behind, 3); assert.equal(w3.state, 'behind');
  const good = L.weekGuide(c, ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-08', '2026-12-10', '2026-12-12'].map((date) => ({ date })), '2026-12-16'); assert.equal(good.state, 'ok');
  assert.equal(L.weekGuide(c, [], '2027-01-13').state, 'retest');
  assert.equal(L.weekGuide({ ...c, startDate: '' }, [], '2026-12-16'), null);
});

test('programme advice warns about plans that are behind the weekly schedule', () => {
  const adv = L.programmeAdvice({ today: '2026-12-30', settings: {}, mgr: true, studentsTotal: 100, watchTotal: 5, active: [{ ownerStaffId: 'a', ownerName: 'A', guide: { state: 'behind' }, parentTold: true, groupId: 'g', tier: 2 }], groups: [], teachers: [] });
  assert.ok(adv.some((a) => a.id === 'pace' && a.level === 'high'));
  const none = L.programmeAdvice({ today: '2026-12-30', settings: {}, mgr: true, studentsTotal: 100, watchTotal: 5, active: [{ ownerStaffId: 'a', guide: { state: 'ok' }, parentTold: true, groupId: 'g', tier: 2 }], groups: [], teachers: [] });
  assert.ok(!none.some((a) => a.id === 'pace'));
});

/* ---- the route ---- */
const STU1 = { id: 's1', class_name: 'Class 3', section: 'A' };
function boot(answers = []) {
  const routes = {}; const app = {}; ['get', 'post', 'put'].forEach((v) => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; });
  const find = (text, vals) => { const h = answers.find(([re]) => re.test(text)); return h ? (typeof h[1] === 'function' ? h[1](text, vals) : h[1]) : []; };
  const sql = async (strings) => (/FROM ls_settings/.test(strings.join('?')) ? [{ k: 'enabled', v: 'true' }, { k: 'teachersEnabled', v: 'true' }] : []);
  sql.query = async (text, vals = []) => find(text, vals);
  L.installRoutes(app, { sql, addonOn: () => true, myStudents: async () => [], crypto, log() {}, getRoleOverride: async () => undefined, auditNote: async () => {}, todayInSchoolTz: () => '2026-12-30',
    getTeacherScope: async () => ({ staffId: 'st1', classTeacherOf: { className: 'Class 3', section: 'A' }, subjectSections: [] }) });
  return routes;
}
const call = async (routes, user, query) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await routes['GET /api/learning-support/plan-template']({ authUser: user, params: {}, query, body: {}, ip: '1.1.1.1' }, res); return res; };
const teacher = { id: 'u-t', role: 'Teacher', name: 'Ravi Sir' }, parent = { id: 'u-p', role: 'Parent', name: 'P' };
const stuQ = [/FROM students WHERE id = \$1 AND deleted_at/, [STU1]];

test('plan-template route: uses the recorded level, the child\'s own class, and respects who may start plans', async () => {
  const r = boot([stuQ, [/FROM ls_levels WHERE student_id/, [{ level: 2 }]]]);
  const ok = await call(r, teacher, { studentId: 's1', subject: 'English', skill: 'Reading' });
  assert.equal(ok.code, 200); assert.equal(ok.body.levelFrom, 'level check'); assert.equal(ok.body.template.level, 2); assert.equal(ok.body.template.band, 'foundation');
  assert.equal(ok.body.startDate, '2026-12-30'); assert.equal(ok.body.reviewOn, '2027-02-10', '6 weeks later');
  const typed = await call(r, teacher, { studentId: 's1', subject: 'English', skill: 'Reading', level: '1', tier: '3' });
  assert.equal(typed.body.levelFrom, 'you'); assert.equal(typed.body.template.level, 1); assert.equal(typed.body.template.tier, 3);
  const none = await call(boot([stuQ]), teacher, { studentId: 's1', subject: 'Maths', skill: '' });
  assert.equal(none.body.levelFrom, 'none'); assert.equal(none.body.template.assumedLevel, true);
  assert.equal((await call(r, teacher, { subject: 'Maths' })).code, 400);
  assert.equal((await call(r, teacher, { studentId: 's1', subject: 'Dance' })).code, 400);
  assert.equal((await call(r, parent, { studentId: 's1', subject: 'Maths' })).code, 403);
  assert.equal((await call(boot([[/FROM students WHERE id/, [{ id: 's9', class_name: 'Class 8', section: 'C' }]]]), teacher, { studentId: 's9', subject: 'Maths' })).code, 403, 'a teacher cannot build a plan for a child they do not teach');
});

test('screen wiring: the form fills itself from the template and running plans show this week', () => {
  const ui = fs.readFileSync(new URL('../public/modules/94c-learning-support-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /plan-template\?/); assert.match(ui, /lsPlanFill/); assert.match(ui, /function weekBox/); assert.match(ui, /maxlength="2000"/);
});

/* ---- planned tests ---- */
test('every plan has a start test, a check for each teaching week, a mid-point test and a final test, with real questions', () => {
  for (const f of L.FOCUS) for (const skill of f.skills) {
    const key = L.focusKey(f.subject, skill);
    for (let lv = 1; lv <= 5; lv++) assert.ok((L.TEST_BANK[key] || {})[lv] && L.TEST_BANK[key][lv].length > 20, `${key} level ${lv} has test questions`);
    for (const weeks of [4, 5, 6, 7, 8]) for (const lv of [1, 2, 3, 4]) {
      const t = L.buildPlanTemplate({ subject: f.subject, skill, className: 'Class 4', level: lv, weeks });
      assert.equal(t.tests.length, weeks, 'one test slot per week');
      assert.deepEqual(t.tests.map((x) => x.week), Array.from({ length: weeks }, (_, i) => i + 1));
      assert.equal(t.tests[0].kind, 'baseline'); assert.equal(t.tests.at(-1).kind, 'final');
      assert.equal(t.tests.filter((x) => x.kind === 'mid').length, 1);
      assert.ok(t.tests.every((x) => x.items && x.pass <= x.total && x.pass >= 1));
      assert.equal(t.tests[0].level, lv); assert.equal(t.tests.at(-1).level, t.target);
      assert.ok(t.plan.length <= 2000 && /Tests: start test Week 1/.test(t.plan));
    }
  }
});

test('test scores are validated: kind, week, whole-number score within the total, date', () => {
  const ok = (b, w = 6) => L.checkTestWrite(b, '2026-12-30', w);
  assert.equal(ok({ kind: 'final', week: 6, score: 4 }).v.total, 5); assert.equal(ok({ kind: 'weekly', week: 2, score: 3 }).v.total, 3);
  assert.ok(ok({ kind: 'weekly', week: 2, score: 4 }).error, 'weekly check is out of 3');
  assert.ok(ok({ kind: 'final', week: 6, score: 6 }).error); assert.ok(ok({ kind: 'final', week: 6, score: -1 }).error); assert.ok(ok({ kind: 'final', week: 6, score: 2.5 }).error);
  assert.ok(ok({ kind: 'final', week: 6, score: 'x' }).error); assert.ok(ok({ kind: 'exam', week: 6, score: 1 }).error);
  assert.ok(ok({ kind: 'final', week: 9, score: 3 }).error, 'week beyond the plan'); assert.ok(ok({ kind: 'final', week: 0, score: 3 }).error);
  assert.ok(ok({ kind: 'final', week: 6, score: 3, date: '2027-01-02' }).error, 'future'); assert.ok(ok({ kind: 'final', week: 6, score: 3, date: '2026-01-01' }).error, 'too old');
});

test('every score gives the teacher a clear next step', () => {
  const d = L.testDecision;
  assert.equal(d('baseline', 4, 5, 2).status, 'ok'); assert.equal(d('baseline', 3, 5, 2).status, 'ok');
  assert.equal(d('baseline', 2, 5, 3).status, 'low'); assert.match(d('baseline', 2, 5, 3).message, /Level 2 check/);
  assert.match(d('baseline', 1, 5, 1).message, /Tier 3/);
  assert.equal(d('weekly', 2, 3).status, 'ok'); assert.equal(d('weekly', 1, 3).status, 'low'); assert.match(d('weekly', 0, 3).message, /repeat/);
  assert.equal(d('mid', 3, 5).status, 'ok'); assert.equal(d('mid', 2, 5).status, 'ok'); assert.equal(d('mid', 1, 5).status, 'low'); assert.equal(d('mid', 0, 5).status, 'fail');
  assert.equal(d('final', 5, 5).status, 'pass'); assert.equal(d('final', 4, 5).status, 'pass'); assert.equal(d('final', 3, 5).status, 'low'); assert.equal(d('final', 2, 5).status, 'fail');
  assert.match(d('final', 4, 5).message, /Complete/); assert.match(d('final', 3, 5).message, /Extend/);
});

test('the weekly guide lists due and missed tests and attaches the decision to done ones', () => {
  const c = { startDate: '2026-12-01', reviewOn: '2027-01-12', tier: 2, subject: 'Maths', skill: '', baselineLevel: 2, targetLevel: 3, className: 'Class 3' };
  const w1 = L.weekGuide(c, [], '2026-12-03', []); assert.deepEqual(w1.testsDue.map((x) => x.kind), ['baseline']); assert.equal(w1.testsMissed, 0);
  const w2 = L.weekGuide(c, [], '2026-12-10', [{ kind: 'baseline', week: 1, score: 4, total: 5 }]);
  assert.deepEqual(w2.testsDue.map((x) => x.kind), ['weekly']); assert.equal(w2.tests[0].done.decision.status, 'ok'); assert.equal(w2.testsMissed, 0);
  const w4 = L.weekGuide(c, [], '2026-12-24', [{ kind: 'baseline', week: 1, score: 1, total: 5 }]);
  assert.equal(w4.testsMissed, 1, 'the mid-point test (week 3) was skipped'); assert.equal(w4.tests[0].done.decision.status, 'low');
  const end = L.weekGuide(c, [], '2027-01-14', []); assert.equal(end.state, 'retest'); assert.ok(end.testsDue.some((x) => x.kind === 'final'));
});

test('advice flags skipped tests and badly failed tests', () => {
  const mk = (g) => L.programmeAdvice({ today: '2026-12-30', settings: {}, mgr: true, studentsTotal: 100, watchTotal: 5, active: [{ ownerStaffId: 'a', ownerName: 'A', parentTold: true, groupId: 'g', tier: 2, guide: g }], groups: [], teachers: [] });
  assert.ok(mk({ state: 'ok', testsMissed: 1, tests: [] }).some((a) => a.id === 'testsmissed'));
  assert.ok(mk({ state: 'ok', testsMissed: 0, tests: [{ done: { decision: { status: 'fail' } } }] }).some((a) => a.id === 'testfail'));
  const quiet = mk({ state: 'ok', testsMissed: 0, tests: [{ done: { decision: { status: 'ok' } } }] }); assert.ok(!quiet.some((a) => a.id === 'testsmissed' || a.id === 'testfail'));
});

test('test route: records a score, gives the next step, and refuses bad scores, finished plans and other teachers\' children', async () => {
  const caseRow = { id: 'c1', student_id: 's1', subject: 'Maths', skill: '', status: 'active', tier: 2, owner_staff_id: 'st1', owner_name: 'Ravi Sir', start_date: '2026-12-01', review_on: '2027-01-12', baseline_level: 2, target_level: 3 };
  const logq = []; const mk = (row, stu = STU1) => { const routes = {}; const app = {}; ['get', 'post', 'put'].forEach((v) => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; });
    const sql = async (strings, ...vals) => { const text = strings.join('?'); logq.push({ text, vals }); return /FROM ls_settings/.test(text) ? [{ k: 'enabled', v: 'true' }, { k: 'teachersEnabled', v: 'true' }] : []; };
    sql.query = async (text) => (/FROM ls_cases WHERE id/.test(text) ? [row] : /FROM students WHERE id/.test(text) ? [stu] : []);
    L.installRoutes(app, { sql, addonOn: () => true, myStudents: async () => [], crypto, log() {}, getRoleOverride: async () => undefined, auditNote: async () => {}, todayInSchoolTz: () => '2026-12-30',
      getTeacherScope: async () => ({ staffId: 'st1', classTeacherOf: { className: 'Class 3', section: 'A' }, subjectSections: [] }) }); return routes; };
  const post = async (routes, user, body) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes['POST /api/learning-support/cases/:id/test']({ authUser: user, params: { id: 'c1' }, query: {}, body, ip: '1.1.1.1' }, res); return res; };
  const r = mk(caseRow);
  const ok = await post(r, teacher, { kind: 'baseline', week: 1, score: 1, date: '2026-12-29' });
  assert.equal(ok.code, 200); assert.equal(ok.body.decision.status, 'low'); assert.match(ok.body.decision.message, /Level 1 check/);
  const ins = logq.find((q) => /INSERT INTO ls_tests/.test(q.text)); assert.ok(ins && ins.vals.includes(1) && ins.vals.includes(5) && ins.vals.includes('2026-12-29'));
  assert.ok(logq.some((q) => /INSERT INTO ls_log/.test(q.text) && q.vals.includes('test')), 'the test is written to the plan history');
  const fin = await post(r, teacher, { kind: 'final', week: 6, score: 4 }); assert.equal(fin.body.decision.status, 'pass');
  assert.equal((await post(r, teacher, { kind: 'final', week: 6, score: 9 })).code, 400);
  assert.equal((await post(r, parent, { kind: 'final', week: 6, score: 3 })).code, 403);
  assert.equal((await post(mk({ ...caseRow, status: 'exited' }), teacher, { kind: 'final', week: 6, score: 3 })).code, 409);
  assert.equal((await post(mk({ ...caseRow, owner_staff_id: 'other' }, { id: 's9', class_name: 'Class 8', section: 'C' }), teacher, { kind: 'final', week: 6, score: 3 })).code, 403);
});

test('screen wiring: planned tests can be recorded from the plan', () => {
  const ui = fs.readFileSync(new URL('../public/modules/94c-learning-support-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /window\.lsTest/); assert.match(ui, /Record test/); assert.match(ui, /cases\/\$\{id\}\/test/); assert.match(ui, /What to ask/);
});
