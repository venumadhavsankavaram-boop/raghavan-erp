// Spoken English add-on: marking, placement, path, assignments, permissions and wiring.   Run:  node tests/spoken-english.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../addons/spoken-english.js';
import { test, done } from './helpers.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/* ---------- settings and who-can-do-what ---------- */
test('settings: every default Venu approved is a per-school setting, kept within sane limits', () => {
  const d = S.normalizeSettings({});
  assert.equal(d.studentsOpen, false, 'teachers go first'); assert.equal(d.dailyMinutes, 20); assert.equal(d.dailyLimitOn, false);
  assert.equal(d.retentionDays, 60); assert.equal(d.leaderboard, false); assert.equal(d.labPeriodsPerWeek, 1); assert.equal(d.onlyReviewed, true);
  const s = S.normalizeSettings({ retentionDays: 2, dailyMinutes: 999, leaderboard: true, minScore: { F: 10, L1: 85 }, englishTeacherIds: ['7', '7', ''], termStart: 'soon', slotPeriod: 'Period 1 '.repeat(20) });
  assert.equal(s.retentionDays, 60); assert.equal(s.dailyMinutes, 20); assert.equal(s.leaderboard, true);
  assert.equal(s.minScore.F, 60); assert.equal(s.minScore.L1, 85); assert.deepEqual(s.englishTeacherIds, ['7']); assert.equal(s.termStart, ''); assert.ok(s.slotPeriod.length <= 60);
});
test('matrix: Admin always has everything; unknown keys dropped; defaults fill gaps', () => {
  const m = S.normalizeMatrix({ admin: { settings: false }, student: { seeAll: true, hack: true }, teacher: { learn: 'yes' } });
  assert.equal(m.admin.settings, true); assert.equal(m.student.seeAll, true); assert.equal(m.student.hack, undefined); assert.equal(m.teacher.learn, true);
  assert.equal(S.normalizeMatrix({}).student.seeAll, false);
});
test('audiences: a teacher can also be class teacher and English teacher; caps add up', () => {
  assert.deepEqual(S.audiencesOf('Teacher', { classTeacherOf: { className: '5th Class', section: 'A' }, english: true }), ['teacher', 'classTeacher', 'englishTeacher']);
  assert.deepEqual(S.audiencesOf('Teacher', {}), ['teacher']);
  const plain = S.capsFor(['teacher'], {}), ct = S.capsFor(['teacher', 'classTeacher'], {});
  assert.equal(plain.seeClass, false); assert.equal(ct.seeClass, true); assert.equal(ct.seeAll, false);
  assert.equal(S.capsFor(['principal'], {}).reviewContent, true); assert.equal(S.capsFor(['student'], {}).seeClass, false);
});
test('class to starting level', () => {
  assert.equal(S.levelForClass('1st Class'), 'F'); assert.equal(S.levelForClass('3rd Class'), 'L1'); assert.equal(S.levelForClass('7th Class'), 'L2'); assert.equal(S.levelForClass('10th Class'), 'L3'); assert.equal(S.levelForClass('LKG'), 'F');
});

test('teachers who skip Spoken English: Telugu, Hindi, PET, non-teaching staff; English keeps them in; the school decides', () => {
  const d = S.normalizeSettings({}); const tk = (p, st) => S.teacherTakesCourse(p, st || d).takes;
  assert.equal(tk({ id: '1', subjects: ['Telugu'] }), false); assert.equal(tk({ id: '2', subjects: ['Hindi', 'Second Language Hindi'] }), false);
  assert.equal(tk({ id: '3', designation: 'PET', subjects: [] }), false); assert.equal(tk({ id: '4', subjects: ['Physical Education'] }), false);
  assert.equal(tk({ id: '5', subjects: ['Telugu', 'English'] }), true, 'also teaches English'); assert.equal(tk({ id: '6', subjects: ['Maths', 'Hindi'] }), true, 'Maths still counts');
  assert.equal(tk({ id: '7', designation: 'Driver' }), false, 'non-teaching staff'); assert.equal(tk({ id: '8', loginRole: 'Teacher' }), true, 'a Teacher sign-in counts even before subjects are set');
  assert.equal(tk({ id: '9', designation: 'Teacher' }), true); assert.equal(tk({ id: '10', classTeacher: true }), true);
  assert.equal(tk({ id: '11', designation: 'Driver' }, S.normalizeSettings({ teachingStaffOnly: false })), true);
  assert.equal(tk({ id: '1', subjects: ['Telugu'] }, S.normalizeSettings({ includeStaffIds: ['1'] })), true, 'the Principal can include anyone');
  assert.equal(tk({ id: '9', designation: 'Teacher', subjects: ['Maths'] }, S.normalizeSettings({ skipStaffIds: ['9'] })), false, 'the Principal can skip anyone');
  assert.equal(tk({ id: '1', subjects: ['Telugu'] }, S.normalizeSettings({ skipSubjects: ['Hindi'] })), true, 'the subject list is the school\'s own');
  assert.ok(d.skipSubjects.includes('Telugu') && d.skipSubjects.includes('Hindi') && d.skipSubjects.includes('PET'));
  assert.equal(S.normalizeSettings({ skipSubjects: 'x' }).skipSubjects.length, d.skipSubjects.length, 'bad value keeps the default list');
});

/* ---------- content files ---------- */
test('every written exercise is valid and its own answer key marks as right', () => {
  const courses = S.loadCourseFiles(); let n = 0;
  assert.deepEqual(Object.keys(courses).sort(), S.COURSE_KEYS.slice().sort());
  for (const c of Object.values(courses)) for (const u of c.units) {
    for (const l of u.lessons) for (const it of (l.ready === false ? [] : l.exercises || [])) {
      n++; assert.equal(S.validateItem(it), null, it.id);
      const key = it.type === 'pick' || it.type === 'truefalse' ? it.answer : it.type === 'match' ? it.pairs.map(p => p[1]) : (it.answers || it.accept || [it.answer])[0];
      assert.equal(S.markItem(it, key).correct, true, it.id);
    }
  }
  assert.ok(n >= 100, 'at least 100 ready exercises, got ' + n);
  const ids = new Set(); for (const c of Object.values(courses)) for (const u of c.units) for (const l of u.lessons) { assert.ok(!ids.has(l.id), 'duplicate ' + l.id); ids.add(l.id); }
  assert.ok(courses['S-F'].units.every(u => u.lessons.every(l => l.ready !== false) && (u.testOut || []).length >= 5), 'every Foundation unit is written, with its unit check');
  assert.ok(courses['T-L1'].units.every(u => u.lessons.every(l => l.ready !== false) && (u.testOut || []).length >= 5), 'every teacher Level 1 unit is written, with its unit check');
  for (const k of ['T-F', 'T-L2', 'T-L3', 'S-L1', 'S-L2', 'S-L3']) assert.ok(courses[k].units.every(u => u.lessons.every(l => l.ready !== false) && (u.testOut || []).length >= 5), 'every ' + k + ' unit is written, with its unit check');
  // every unit-check question is valid, marks its own key as right, and points at a lesson of its own unit
  for (const c of Object.values(courses)) for (const u of c.units) for (const it of u.testOut || []) {
    assert.equal(S.validateItem(it), null, it.id);
    const key = it.type === 'pick' || it.type === 'truefalse' ? it.answer : it.type === 'match' ? it.pairs.map(p => p[1]) : (it.answers || [it.answer])[0];
    assert.equal(S.markItem(it, key).correct, true, it.id);
    assert.ok(u.lessons.some(l => l.id === it.lesson), it.id + ' points at ' + it.lesson);
  }
});
test('placement test: 2 questions per skill per level, all valid', () => {
  const p = S.loadPlacement(); const count = {};
  p.items.forEach(it => { assert.equal(S.validateItem(it), null, it.id); const k = it.skill + '|' + it.level; count[k] = (count[k] || 0) + 1; });
  Object.values(count).forEach(v => assert.equal(v, 2)); assert.ok(Object.keys(count).length >= 32);
});
test('public lesson never carries answers', () => {
  const l = S.loadCourseFiles()['S-F'].units[0].lessons[0];
  const pub = JSON.stringify(S.publicLesson(l));
  assert.ok(!/"answer"|"accept"|"why"/.test(pub));
});

/* ---------- marking ---------- */
test('typing: contractions, capitals and full stops do not matter', () => {
  const it = { id: 'x', type: 'type', prompt: 'p', answer: 'I am fine.', skill: 'grammar' };
  assert.equal(S.markItem(it, "i'm fine").correct, true); assert.equal(S.markItem(it, 'I AM FINE').correct, true);
  assert.equal(S.markItem(it, 'I is fine').correct, false); assert.ok(S.markItem(it, 'I is fine').words.some(w => !w.ok));
});
test('a one-letter slip is accepted with a hint, but never in spelling or dictation', () => {
  const it = { id: 'x', type: 'type', prompt: 'p', answer: 'beautiful', skill: 'vocabulary' };
  const r = S.markItem(it, 'beautifull'); assert.equal(r.correct, true); assert.ok(r.hint);
  assert.equal(S.markItem(Object.assign({}, it, { skill: 'spelling' }), 'beautifull').correct, false);
  assert.ok(S.markItem(Object.assign({}, it, { skill: 'spelling' }), 'beautifel').letters.some(x => !x.ok));
  assert.equal(S.markItem({ id: 'd', type: 'dictation', prompt: 'p', answer: 'beautiful', skill: 'listening' }, 'beautifull').correct, false);
  assert.equal(S.markItem(Object.assign({}, it, { allowSlip: false }), 'beautifull').correct, false);
});
test('pick, true/false, match and order', () => {
  assert.equal(S.markItem({ type: 'pick', options: ['a', 'b'], answer: 1 }, 1).correct, true);
  assert.equal(S.markItem({ type: 'pick', options: ['a', 'b'], answer: 1 }, '0').correct, false);
  assert.equal(S.markItem({ type: 'truefalse', answer: false }, 'false').correct, true);
  const m = S.markItem({ type: 'match', pairs: [['cat', 'పిల్లి'], ['dog', 'కుక్క']] }, ['పిల్లి', 'x']); assert.equal(m.correct, false); assert.equal(m.points, 1);
  assert.equal(S.markItem({ type: 'order', answer: 'She goes to school' }, ['she', 'goes', 'to', 'school']).correct, true);
});
test('score card: out of 10, one strength, one thing to fix', () => {
  const items = [{ id: 'a', type: 'pick', options: ['x', 'y'], answer: 0, skill: 'grammar' }, { id: 'b', type: 'pick', options: ['x', 'y'], answer: 0, skill: 'vocabulary', topic: 'plurals', rule: 'Add -s' }];
  const c = S.markSet(items, { a: 0, b: 1 });
  assert.equal(c.pct, 50); assert.equal(c.outOf10, 5); assert.equal(c.strength, 'grammar'); assert.equal(c.fix.topic, 'plurals');
});

/* ---------- placement, test-out, path ---------- */
test('placement: each skill lands at the first level not fully passed; overall is the most common level', () => {
  const items = []; const ans = {};
  for (const sk of ['grammar', 'vocabulary', 'reading']) for (const lv of S.LEVELS) for (const n of [1, 2]) {
    const id = `${sk}-${lv}-${n}`; items.push({ id, type: 'pick', options: ['r', 'w'], answer: 0, skill: sk, level: lv, topic: sk });
    const pass = sk === 'grammar' ? lv !== 'L2' : lv === 'F'; ans[id] = pass ? 0 : 1;
  }
  const r = S.placementResult(items, ans, 'student');
  assert.equal(r.skills.grammar.level, 'L2'); assert.equal(r.skills.vocabulary.level, 'L1'); assert.equal(r.skills.reading.level, 'L1'); assert.equal(r.suggested, 'L1');
});
test('unit check: 80% masters the unit, below that only weak lessons stay', () => {
  const unit = { id: 'U1', lessons: [{ id: 'L1' }, { id: 'L2' }], testOut: [
    { id: 'c1', lesson: 'L1', type: 'pick', options: ['a', 'b'], answer: 0 }, { id: 'c2', lesson: 'L2', type: 'pick', options: ['a', 'b'], answer: 0 }] };
  assert.equal(S.testOutResult(unit, { c1: 0, c2: 0 }, 80).mastered, true);
  const r = S.testOutResult(unit, { c1: 0, c2: 1 }, 80); assert.equal(r.mastered, false); assert.deepEqual(r.weakLessons, ['L2']);
});
test('path order: compulsory first, then gaps, then teacher extras, then the next unit', () => {
  const course = { key: 'S-F', units: [{ id: 'U1', no: 1, title: 'One', testOut: [], lessons: [{ id: 'A', title: 'A', topics: [] }, { id: 'B', title: 'B', topics: ['plurals'] }, { id: 'C', title: 'C', topics: [] }, { id: 'D', title: 'D', topics: [] }] }] };
  const p = S.buildPath({ course, gaps: [{ topic: 'plurals', skill: 'grammar', misses: 2 }, { topic: 'nothing', misses: 3 }], assignments: [{ title: 'HW', due: '2026-12-20', lessonIds: ['D'], compulsory: true }], extras: [{ lessonId: 'C', reason: 'needs it' }], limit: 6 });
  assert.equal(p[0].key, 'D'); assert.ok(p[0].compulsory);
  assert.ok(p.findIndex(x => x.key === 'B') < p.findIndex(x => x.key === 'C'), 'gap before teacher extra');
  assert.ok(p.some(x => x.kind === 'revision'), 'a gap with no lesson gets a revision, never a dead end');
  assert.ok(p.findIndex(x => x.key === 'C') < p.findIndex(x => x.key === 'A'), 'teacher extra before the next lesson');
  const first = S.buildPath({ course: { key: 'S-F', units: [Object.assign({}, course.units[0], { testOut: [{ id: 'q' }] })] } });
  assert.equal(first[0].kind, 'testout', 'an untouched unit starts with its 5-minute check');
});
test('mistakes: missed twice is a gap; three right in a row clears it', () => {
  let s = S.nextMistakeState(null, false); s = S.nextMistakeState(s, false); assert.equal(s.misses, 2);
  assert.equal(S.gapsFrom([{ topic: 'plurals', misses: 2 }]).length, 1); assert.equal(S.gapsFrom([{ topic: 'plurals', misses: 1 }]).length, 0);
  s = S.nextMistakeState(s, true); s = S.nextMistakeState(s, true); assert.equal(s.resolved, false); s = S.nextMistakeState(s, true); assert.equal(s.resolved, true);
});

/* ---------- assignments ---------- */
test('assignment state: done, done late, late, in progress, not started', () => {
  const a = { lessonIds: ['A', 'B'], due: '2026-12-10', minPct: 70 }; const u = () => 'U';
  assert.equal(S.assignmentState(a, {}, {}, u, '2026-12-05').state, 'not started');
  assert.equal(S.assignmentState(a, { A: { completed: true, bestPct: 80, completedAt: '2026-12-04' } }, {}, u, '2026-12-05').state, 'in progress');
  assert.equal(S.assignmentState(a, {}, {}, u, '2026-12-11').state, 'late');
  const both = { A: { completed: true, bestPct: 80, completedAt: '2026-12-04' }, B: { completed: true, bestPct: 90, completedAt: '2026-12-09' } };
  assert.equal(S.assignmentState(a, both, {}, u, '2026-12-11').state, 'done');
  assert.equal(S.assignmentState(a, Object.assign({}, both, { B: { completed: true, bestPct: 90, completedAt: '2026-12-12' } }), {}, u, '2026-12-13').state, 'done late');
  assert.equal(S.assignmentState(a, Object.assign({}, both, { B: { completed: true, bestPct: 50 } }), {}, u, '2026-12-05').state, 'in progress', 'below the minimum score is not done');
  assert.equal(S.assignmentState(a, {}, { U: { status: 'mastered', at: '2026-12-01' } }, u, '2026-12-05').state, 'done', 'a mastered unit counts');
});
test('assignment form: title, due date not in the past, lessons, and who it is for', () => {
  const t = '2026-12-14';
  assert.ok(S.validateAssignment({ title: 'HW', due: '2026-12-01', lessonIds: ['A'], target: { kind: 'class', classes: [{ className: '5th Class', section: 'A' }] } }, t).error);
  assert.ok(S.validateAssignment({ title: 'HW', due: '2026-12-20', lessonIds: [], target: { kind: 'class', classes: [{ className: '5th Class' }] } }, t).error);
  assert.ok(S.validateAssignment({ title: 'HW', due: '2026-12-20', lessonIds: ['A'], target: { kind: 'nobody' } }, t).error);
  const ok = S.validateAssignment({ title: 'Teachers: sounds', due: '2026-12-20', lessonIds: ['A'], target: { kind: 'teachers', all: true } }, t).ok;
  assert.equal(ok.compulsory, true); assert.equal(ok.minPct, 70);
});
test('weekly streak and level-up check', () => {
  assert.equal(S.weekStart('2026-12-14'), '2026-12-14'); assert.equal(S.weekStart('2026-12-20'), '2026-12-14');
  assert.equal(S.weeksStreak(['2026-12-01', '2026-12-02', '2026-12-08', '2026-12-09'], 2, '2026-12-14'), 2);
  const course = { key: 'S-F', units: [{ id: 'U1', lessons: [{ id: 'A' }] }] };
  assert.equal(S.levelUpCheck(course, { A: { completed: true, bestPct: 80, course: 'S-F' } }, {}).ready, true);
  assert.equal(S.levelUpCheck(course, { A: { completed: true, bestPct: 60, course: 'S-F' } }, {}).ready, false);
});

/* ---------- routes (scripted stand-in for the database) ---------- */
function makeApp() { const routes = {}; const app = {}; ['get', 'post', 'put'].forEach(v => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; }); return { app, routes }; }
const call = async (routes, key, { user, params = {}, query = {}, body = {} }) => {
  const [verb, p] = key.split(' ');
  const h = routes[key] || routes[Object.keys(routes).find(k => k.split(' ')[0] === verb && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(p))];
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await h({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
const U = { admin: { id: 'u-a', role: 'Admin', name: 'Venu' }, principal: { id: 'u-p', role: 'Principal', name: 'Principal' }, teacher: { id: 'u-t', role: 'Teacher', name: 'Teacher' },
  student: { id: 'u-s', role: 'Student', name: 'Kid' }, parent: { id: 'u-par', role: 'Parent', name: 'Parent' }, imp: { id: 'u-a', role: 'Admin', name: 'Venu', impersonatedBy: 'x' } };
function boot({ on = true, override, answers = [], kids = [{ id: 'k1', name: 'Kid' }], scope, staff = { id: 's1' }, teachersOpen = true } = {}) {
  const log = [];
  answers = answers.concat([[/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen }) }]]]);
  const sql = async (strings, ...vals) => { const text = strings.join('?'); log.push({ text, vals }); const hit = answers.find(([re]) => re.test(text)); const v = hit ? hit[1] : []; return typeof v === 'function' ? v(vals) : v; };
  const { app, routes } = makeApp(); const audits = [];
  S.installRoutes(app, { sql, addonOn: () => on, crypto, log() {}, today: () => '2026-12-14', myStudents: async () => kids, getRoleOverride: async () => override,
    getMyStaffRow: async () => staff, auditNote: async (...a) => { audits.push(a); }, teacherScope: async () => scope || { classTeacherOf: null, subjectSections: [] } });
  return { routes, log, audits };
}
const KID = [/FROM students WHERE id/, [{ id: 'k1', first_name: 'Sai', last_name: 'K', class_name: '5th Class', section: 'A' }]];
const STAFF = [/FROM staff WHERE id/, [{ id: 's1', first_name: 'Rani', last_name: 'T', designation: 'Teacher' }]];
const OPEN = [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ studentsOpen: true, onlyReviewed: false }) }]];
const lessonF = S.loadCourseFiles()['S-F'].units[0].lessons[0];

let routeFails = 0;
async function routeTest(name, fn) { try { await fn(); console.log('  ok   ' + name); } catch (e) { routeFails++; console.error(e.stack.split('\n').find(l => l.includes('spoken-english.test')));console.error('  FAIL ' + name + '\n       ' + e.message), e.stack.split('\n').slice(1,3).join(' '); process.exitCode = 1; } }
await routeTest('routes: add-on off, sign-in, matrix, settings, Log in as, students closed, server marking, daily limit, review lock, who sees whom, assignments, content', async () => {
  { const e = boot({ on: false }); for (const k of ['GET /api/spoken/settings', 'GET /api/spoken/me', 'POST /api/spoken/attempt']) { const r = await call(e.routes, k, { user: U.admin }); assert.equal(r.code, 403, k); assert.equal(r.body.planRestricted, true); } }
  { const e = boot(); assert.equal((await call(e.routes, 'GET /api/spoken/me', { user: null })).code, 401); }
  { const e = boot({ override: { spoken_english: { view: false } } }); assert.equal((await call(e.routes, 'GET /api/spoken/me', { user: U.teacher })).code, 403, 'Roles & Permissions can switch it off for a role'); }
  // only the Admin changes the matrix; the Principal can change settings; a teacher can do neither
  { const e = boot();
    assert.equal((await call(e.routes, 'PUT /api/spoken/matrix', { user: U.principal, body: { matrix: {} } })).code, 403);
    assert.equal((await call(e.routes, 'PUT /api/spoken/matrix', { user: U.admin, body: { matrix: { student: { seeAll: false } } } })).code, 200);
    assert.equal((await call(e.routes, 'PUT /api/spoken/settings', { user: U.teacher, body: { leaderboard: true } })).code, 403);
    const r = await call(e.routes, 'PUT /api/spoken/settings', { user: U.principal, body: { retentionDays: 90, minScore: { F: 65 } } });
    assert.equal(r.code, 200); assert.equal(r.body.settings.retentionDays, 90); assert.equal(r.body.settings.minScore.L1, 70, 'per-level values not sent are kept');
    assert.ok(e.audits.some(a => /retentionDays/.test(a[5])), 'settings changes are logged'); }
  // "Log in as" cannot write anything
  { const e = boot(); assert.equal((await call(e.routes, 'PUT /api/spoken/settings', { user: U.imp, body: {} })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/spoken/attempt', { user: U.imp, body: {} })).code, 403); }
  // teachers go first: a student cannot practise until the school opens the student course
  { const e = boot({ answers: [KID], staff: null });
    const r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.student, body: { learner: 'S:k1', lessonId: lessonF.id, answers: {} } });
    assert.equal(r.code, 403); assert.ok(/not open/.test(r.body.error)); assert.equal(r.body.notOpen, true); }
  // a student cannot practise as another child
  { const e = boot({ answers: [KID, OPEN], staff: null, kids: [{ id: 'k9' }] });
    assert.equal((await call(e.routes, 'POST /api/spoken/attempt', { user: U.student, body: { learner: 'S:k1', lessonId: lessonF.id, answers: {} } })).code, 403); }
  // the server marks the answers itself; the browser's own score is ignored
  { const e = boot({ answers: [KID, OPEN], staff: null });
    const answers = {}; lessonF.exercises.forEach(it => { answers[it.id] = it.type === 'pick' || it.type === 'truefalse' ? it.answer : it.type === 'match' ? it.pairs.map(p => p[1]) : (it.answers || it.accept || [it.answer])[0]; });
    const r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.student, body: { learner: 'S:k1', lessonId: lessonF.id, answers, pct: 5 } });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(r.body.card.pct, 100); assert.equal(r.body.card.passed, true);
    assert.ok(e.log.some(q => /INSERT INTO se_attempts/.test(q.text)));
    const bad = await call(e.routes, 'POST /api/spoken/attempt', { user: U.student, body: { learner: 'S:k1', lessonId: lessonF.id, answers: {}, pct: 100 } });
    assert.equal(bad.body.card.pct, 0); assert.equal(bad.body.card.passed, false); }
  // the daily limit only applies when the school switches it on
  { const lim = [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ studentsOpen: true, onlyReviewed: false, dailyLimitOn: true, maxLessonsPerDay: 2 }) }]];
    const e = boot({ answers: [KID, lim, [/COUNT\(\*\) AS n FROM se_attempts/, [{ n: 2 }]]], staff: null });
    const r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.student, body: { learner: 'S:k1', lessonId: lessonF.id, answers: {} } });
    assert.equal(r.code, 429); assert.equal(r.body.code, 'DAILY_LIMIT'); }
  // levels stay locked until the Principal marks them Reviewed
  { const e = boot({ answers: [KID, [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ studentsOpen: true }) }]]], staff: null });
    assert.equal((await call(e.routes, 'GET /api/spoken/lesson/x', { user: U.student, params: { id: lessonF.id } })).code, 403);
    assert.equal((await call(e.routes, 'GET /api/spoken/lesson/x', { user: U.admin, params: { id: lessonF.id } })).code, 200, 'the Admin can preview'); }
  // lesson sent to the browser has no answers
  { const e = boot({ answers: [OPEN] }); const r = await call(e.routes, 'GET /api/spoken/lesson/x', { user: U.admin, params: { id: lessonF.id } });
    assert.ok(!/"answer"/.test(JSON.stringify(r.body.lesson))); }
  // a teacher who is not class teacher of 5A cannot see a 5A student; the class teacher can
  { const e = boot({ answers: [KID] }); assert.equal((await call(e.routes, 'GET /api/spoken/learner/x', { user: U.teacher, params: { key: 'S:k1' } })).code, 403);
    const g = boot({ answers: [KID], scope: { classTeacherOf: { className: '5th Class', section: 'A' }, subjectSections: [] } });
    assert.equal((await call(g.routes, 'GET /api/spoken/learner/x', { user: U.teacher, params: { key: 'S:k1' } })).code, 200); }
  // teachers never see another teacher's work
  { const e = boot({ answers: [STAFF], staff: { id: 's2' } }); assert.equal((await call(e.routes, 'GET /api/spoken/learner/x', { user: U.teacher, params: { key: 'T:s1' } })).code, 403); }
  // only the Principal/Admin set compulsory modules for teachers, and only from Reviewed content
  { const body = { title: 'Sounds', due: '2026-12-30', lessonIds: [lessonF.id], target: { kind: 'teachers', all: true } };
    const e = boot(); assert.equal((await call(e.routes, 'POST /api/spoken/assignments', { user: U.teacher, body })).code, 400, 'not reviewed yet');
    const g = boot({ answers: [[/FROM se_reviews/, [{ course: 'S-F', by_name: 'P', at: '2026-12-14' }]]] });
    { const r = await call(g.routes, 'POST /api/spoken/assignments', { user: U.teacher, body }); assert.equal(r.code, 403, JSON.stringify(r.body)); }
    assert.equal((await call(g.routes, 'POST /api/spoken/assignments', { user: U.principal, body })).code, 200); }
  // a class teacher can assign only to their own class
  { const scope = { classTeacherOf: { className: '5th Class', section: 'A' }, subjectSections: [] }; const e = boot({ scope });
    const mk = (sec) => ({ title: 'Homework 1', due: '2026-12-30', lessonIds: [lessonF.id], target: { kind: 'class', classes: [{ className: '5th Class', section: sec }] } });
    assert.equal((await call(e.routes, 'POST /api/spoken/assignments', { user: U.teacher, body: mk('B') })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/spoken/assignments', { user: U.teacher, body: mk('A') })).code, 200); }
  // until the school opens it, teachers, students and parents do not see the add-on at all; Admin and Principal always do
  { const e = boot({ teachersOpen: false, scope: { classTeacherOf: { className: '5th Class', section: 'A' }, subjectSections: [] } });
    const s = await call(e.routes, 'GET /api/spoken/settings', { user: U.teacher }); assert.equal(s.code, 200); assert.deepEqual(s.body, { hidden: true });
    const m = await call(e.routes, 'GET /api/spoken/me', { user: U.teacher }); assert.equal(m.code, 403); assert.equal(m.body.notOpen, true);
    assert.equal((await call(e.routes, 'GET /api/spoken/classes', { user: U.teacher })).code, 403, 'a class teacher is hidden too');
    const a = await call(e.routes, 'GET /api/spoken/settings', { user: U.admin }); assert.equal(a.code, 200); assert.ok(a.body.settings);
    const p = await call(e.routes, 'GET /api/spoken/settings', { user: U.principal }); assert.ok(p.body.settings);
    const st = boot({ staff: null }); assert.deepEqual((await call(st.routes, 'GET /api/spoken/settings', { user: U.parent })).body, { hidden: true }, 'students closed by default');
    assert.equal(S.DEFAULT_SETTINGS.teachersOpen, false, 'a new school starts hidden from teachers');
    assert.equal(S.isHiddenFor('Teacher', { reviewContent: true }, {}), false, 'a content reviewer still sees it'); }
  // only the Principal edits content, with a note; a teacher cannot
  { const e = boot(); const lesson = JSON.parse(JSON.stringify(lessonF));
    assert.equal((await call(e.routes, 'PUT /api/spoken/content/lesson/x', { user: U.teacher, params: { id: lessonF.id }, body: { lesson, note: 'fix' } })).code, 403);
    assert.equal((await call(e.routes, 'PUT /api/spoken/content/lesson/x', { user: U.principal, params: { id: lessonF.id }, body: { lesson, note: '' } })).code, 400);
    assert.equal((await call(e.routes, 'PUT /api/spoken/content/lesson/x', { user: U.principal, params: { id: lessonF.id }, body: { lesson, note: 'Fixed a typo' } })).code, 200); }
});

/* ---------- wiring ---------- */
await routeTest('routes: skipped teachers are not shown, counted or given work; Admin and Principal open every lesson', async () => {
  const TEL = { classTeacherOf: null, subjectSections: [{ subject: 'Telugu', className: '5th Class', section: 'A' }] };
  { const e = boot({ scope: TEL, answers: [[/SELECT designation, department FROM staff/, [{ designation: 'Teacher' }]]] });
    assert.deepEqual((await call(e.routes, 'GET /api/spoken/settings', { user: U.teacher })).body, { hidden: true }, 'a Telugu-only teacher never sees it');
    assert.equal((await call(e.routes, 'GET /api/spoken/me', { user: U.teacher })).code, 403); }
  { const e = boot({ answers: [[/SELECT designation, department FROM staff/, [{ designation: 'PET' }]]] });
    assert.deepEqual((await call(e.routes, 'GET /api/spoken/settings', { user: U.teacher })).body, { hidden: true }, 'PET teacher'); }
  { const e = boot({ scope: TEL, answers: [[/SELECT designation, department FROM staff WHERE id/, [{ designation: 'Teacher' }]]] });
    const ok = boot({ scope: { classTeacherOf: null, subjectSections: [{ subject: 'English', className: '5th Class', section: 'A' }] } });
    assert.equal((await call(ok.routes, 'GET /api/spoken/settings', { user: U.teacher })).code, 200); assert.ok((await call(ok.routes, 'GET /api/spoken/settings', { user: U.teacher })).body.settings, 'an English teacher sees it'); }
  // a Telugu teacher who is class teacher still sees the class, but has no course of their own
  { const e = boot({ scope: { classTeacherOf: { className: '5th Class', section: 'A' }, subjectSections: [{ subject: 'Telugu', className: '5th Class', section: 'A' }] }, answers: [STAFF] });
    const m = await call(e.routes, 'GET /api/spoken/me', { user: U.teacher }); assert.equal(m.code, 200); assert.equal(m.body.learners.length, 0); }
  // school figures and lists leave skipped staff out; the Principal sees them apart, with the reason
  { const staff = [{ id: 'a', first_name: 'Anu', designation: 'Teacher', extra: '{}' }, { id: 'b', first_name: 'Bala', designation: 'Teacher', extra: '{}' }, { id: 'c', first_name: 'Chandra', designation: 'PET', extra: '{}' }, { id: 'd', first_name: 'Driver', designation: 'Driver', extra: '{}' }];
    const subj = [{ name: 'Telugu', section_staff: JSON.stringify({ A: ['b'] }) }, { name: 'Maths', section_staff: { A: ['a'] } }];
    const e = boot({ answers: [[/FROM staff WHERE \(status/, staff], [/FROM subjects/, subj], [/FROM se_learners/, [{ id: 'T:a', kind: 'T', level: 'F' }, { id: 'T:b', kind: 'T', level: 'F' }]]] });
    const sc = await call(e.routes, 'GET /api/spoken/school', { user: U.principal }); assert.equal(sc.code, 200);
    assert.equal(sc.body.teachers.total, 1); assert.equal(sc.body.teachers.started, 1, 'the Telugu teacher who once started is not counted'); assert.equal(sc.body.teachers.skipped, 3);
    const tl = await call(e.routes, 'GET /api/spoken/teachers', { user: U.principal });
    assert.deepEqual(tl.body.rows.map(r => r.staffId), ['a']); assert.deepEqual(tl.body.skippedTeachers.map(r => r.why), ['Teaches only Telugu', 'PET teacher', 'Not teaching staff']);
    const ns = await call(e.routes, 'GET /api/spoken/people', { user: U.principal, query: { f: 'teachers:notstarted' } }); assert.equal(ns.body.rows.length, 0); }
  // Admin and Principal can open every written lesson of every level, closed and not yet Reviewed, answers included in the content view
  { const all = S.loadCourseFiles(); let n = 0;
    for (const who of [U.admin, U.principal]) { const e = boot({ staff: null, teachersOpen: false });
      for (const co of Object.values(all)) for (const u of co.units) for (const l of u.lessons) { if (l.ready === false) continue; n++;
        assert.equal((await call(e.routes, 'GET /api/spoken/lesson/x', { user: who, params: { id: l.id } })).code, 200, who.role + ' ' + l.id);
        const full = await call(e.routes, 'GET /api/spoken/content/lesson/x', { user: who, params: { id: l.id } }); assert.equal(full.code, 200); } }
    const ready = Object.values(all).reduce((a, co) => a + co.units.reduce((b, u) => b + u.lessons.filter(l => l.ready !== false).length, 0), 0); assert.ok(ready >= 20); assert.equal(n, 2 * ready); }
});
test('wiring: server, menu, permissions, view switching, teacher portal and the screen file', () => {
  const server = read('server.js');
  assert.ok(/import \* as spokenAddon from '\.\/addons\/spoken-english\.js'/.test(server));
  assert.ok(/spokenAddon\.ADDON\]/.test(server) || /spokenAddon\.ADDON,/.test(server)); assert.ok(/spokenAddon\.installRoutes\(app/.test(server));
  assert.deepEqual(S.ADDON.scripts, ['95-spoken-english-ui.js']); assert.equal(S.ADDON.id, 'spoken'); assert.equal(S.ADDON.moduleKey, 'spoken_english');
  const html = read('public/index.html');
  assert.ok(html.includes('id="navSpoken"')); assert.ok(html.includes('id="view-spoken"')); assert.ok(html.includes('src="modules/95-spoken-english-ui.js"'));
  assert.ok(read('public/modules/00-core-ui-shell.js').includes("spoken:'academics'"));
  assert.ok(/Teacher: \[[^\]]*'spoken_english'/.test(read('public/modules/01-sidebar-search-validation-auth.js')));
  const perm = read('public/modules/02-roles-permissions.js');
  assert.ok(perm.includes("key:'spoken_english'")); assert.ok(perm.includes("isAddonOn('spoken')"));
  const vs = read('public/modules/03-view-switching.js');
  assert.ok(vs.includes("view === 'spoken'")); assert.ok(vs.includes('window.initSpokenView()'));
  assert.ok(read('public/modules/52-teacher-portal.js').includes("'addonSpoken'")); assert.ok(read('public/modules/52-teacher-portal.js').includes('window.seVisible()'), 'teacher tile hidden until open');
  assert.ok(perm.includes('window.seVisible()'), 'menu hidden until open'); assert.ok(vs.includes('window.seVisible()'));
  const ui = read('public/modules/95-spoken-english-ui.js'); new Function(ui);
  assert.ok(ui.includes('window.initSpokenView')); assert.ok(!/window\.currentUser/.test(ui), 'currentUser is a top-level let, never on window'); assert.ok(/speechSynthesis/.test(ui)); assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(ui), 'no outside services');
});

done('Spoken English' + (routeFails ? ' (route tests failed)' : ''));
