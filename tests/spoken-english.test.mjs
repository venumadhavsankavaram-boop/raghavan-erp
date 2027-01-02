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
  assert.deepEqual(d.partNames, { listen: '', read: '', speak: '', write: '' }, 'built-in part names unless the school sets its own');
  assert.equal(S.normalizeSettings({ partNames: { listen: '  Ears Open  ', write: 'x'.repeat(50), bad: 'no' } }).partNames.listen, 'Ears Open');
  assert.equal(S.normalizeSettings({ partNames: { write: 'x'.repeat(50) } }).partNames.write.length, 30);
  assert.equal(d.board, 'CBSE', 'CBSE unless the school picks its board'); assert.equal(S.normalizeSettings({ board: 'TS' }).board, 'TS'); assert.equal(S.normalizeSettings({ board: 'XX' }).board, 'CBSE', 'only known boards');
  for (const [k, b] of Object.entries(S.BOARDS.boards)) { assert.ok(b.name && b.books && b.exam, k); for (const lv of S.LEVELS) assert.ok(b.levels[lv] && b.levels[lv].classes && b.levels[lv].focus.length >= 3, k + ' ' + lv); }
  assert.ok(['CBSE', 'AP', 'TS'].every(k => S.BOARDS.boards[k]), 'CBSE, Andhra Pradesh and Telangana first');
  assert.ok(['MH', 'TN', 'KA', 'KL', 'UP', 'WB'].every(k => S.BOARDS.boards[k]), 'then the six big state boards');
  assert.equal(S.LEVEL_NAMES.F, 'Starter'); assert.equal(S.levelNamesFor(d).en.L3, 'Leader');
  assert.equal(S.levelNamesFor(S.normalizeSettings({ levelNames: { L1: 'Silver' } })).en.L1, 'Silver', 'a school can name its own levels');
  assert.equal(S.PART_NAMES.listen.en, 'Tune In', 'our own part names, not another programme\'s');
  assert.equal(d.retentionDays, 60); assert.equal(d.leaderboard, false); assert.equal(d.labPeriodsPerWeek, 1); assert.equal(d.onlyReviewed, true, 'Raghavan is the reviewing school: the Principal approves each lesson');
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
test('placement test: 2 questions per skill per level for students AND for teachers, all valid, at least three choices', () => {
  const p = S.loadPlacement(); const count = {};
  p.items.forEach(it => { assert.equal(S.validateItem(it), null, it.id); assert.ok(['student', 'teacher'].includes(it.track), it.id + ' has its own track');
    if (it.type === 'pick') assert.ok(it.options.length >= 3, it.id + ' has at least three choices');
    const k = it.track + '|' + it.skill + '|' + it.level; count[k] = (count[k] || 0) + 1; });
  Object.values(count).forEach(v => assert.equal(v, 2)); assert.equal(Object.keys(count).length, 64, '8 skills x 4 levels x 2 tracks');
  assert.equal(p.items[0].id, 'P-1'); assert.equal(p.items[63].track, 'student', 'student questions keep their old numbers');
});
test('placement: one slip is forgiven once per skill, not twice', () => {
  const items = []; const ans = {};
  for (const lv of S.LEVELS) for (const n of [1, 2]) { const id = `g-${lv}-${n}`; items.push({ id, type: 'pick', options: ['r', 'w', 'x'], answer: 0, skill: 'grammar', level: lv }); }
  // F both right, L1 one wrong (forgiven), L2 one wrong (not forgiven again)
  Object.assign(ans, { 'g-F-1': 0, 'g-F-2': 0, 'g-L1-1': 0, 'g-L1-2': 1, 'g-L2-1': 1, 'g-L2-2': 0, 'g-L3-1': 0, 'g-L3-2': 0 });
  assert.equal(S.placementResult(items, ans, 'student').skills.grammar.level, 'L2');
  ans['g-L1-2'] = 0; assert.equal(S.placementResult(items, ans, 'student').skills.grammar.level, 'L3', 'the slip moves to L2');
});
test('content: every unit has its own voice note task, every multiple-choice question has at least three choices', () => {
  for (const co of Object.values(S.loadCourseFiles())) for (const un of co.units) {
    assert.ok(un.voicePrompt && un.voicePrompt.length > 30 && un.voicePromptTe, un.id + ' voice prompt');
    for (const it of [...(un.testOut || []), ...un.lessons.flatMap(l => S.lessonItems(l))]) if (it.type === 'pick') assert.ok(it.options.length >= 3, it.id + ' has three choices');
  }
});
test('starter: letter tiles instead of typing, only when asked, and still marked as typed text', () => {
  const word = { id: 'S-F-U1-L1-5', type: 'dictation', say: 'cat', answers: ['cat'] };
  const t = S.tilesFor(word); assert.equal(t.kind, 'letters'); assert.equal(t.tiles.length, 6); assert.deepEqual(t.tiles.filter(x => 'cat'.includes(x)).sort(), ['a', 'c', 't']);
  assert.equal(JSON.stringify(S.tilesFor(word)), JSON.stringify(t), 'the same tiles every time');
  assert.equal(S.tilesFor({ id: 'p', type: 'type', answers: ['I am six'] }).kind, 'words');
  assert.equal(S.publicItem(word).tiles, undefined); assert.ok(S.publicItem(word, { tiles: true }).tiles);
  assert.equal(S.markItem(word, t.tiles.filter(x => 'cat'.includes(x)).length ? 'cat' : '').correct, true);
});
test('settings: recommended setup keeps the school\'s own choices; pre-primary is left out unless included', () => {
  const r = S.recommendedSettings({ teachersOpen: true, board: 'TS', dailyMinutes: 90, leaderboard: true, speakToComplete: false });
  assert.equal(r.teachersOpen, true); assert.equal(r.board, 'TS'); assert.equal(r.dailyMinutes, 20); assert.equal(r.leaderboard, false); assert.equal(r.speakToComplete, true);
  const d = S.normalizeSettings({}); assert.equal(d.speakToComplete, true); assert.equal(d.starterNoTyping, true); assert.equal(d.includePrePrimary, false);
  for (const n of ['LKG A', 'UKG', 'Nursery', 'Baby Class', 'Pre-KG']) assert.ok(S.isPrePrimary(n), n);
  for (const n of ['1st Class', '10th Class A', 'Class 5']) assert.ok(!S.isPrePrimary(n), n);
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
function makeApp() { const routes = {}; const app = {}; ['get', 'post', 'put', 'delete'].forEach(v => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; }); return { app, routes }; }
const call = async (routes, key, { user, params = {}, query = {}, body = {} }) => {
  const [verb, p] = key.split(' ');
  const h = routes[key] || routes[Object.keys(routes).find(k => k.split(' ')[0] === verb && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(p))];
  const res = { code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; return this; }, send(b) { this.body = b; return this; } };
  await h({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
const U = { admin: { id: 'u-a', role: 'Admin', name: 'Venu' }, principal: { id: 'u-p', role: 'Principal', name: 'Principal' }, teacher: { id: 'u-t', role: 'Teacher', name: 'Teacher' },
  student: { id: 'u-s', role: 'Student', name: 'Kid' }, parent: { id: 'u-par', role: 'Parent', name: 'Parent' }, imp: { id: 'u-a', role: 'Admin', name: 'Venu', impersonatedBy: 'x' } };
function boot({ on = true, override, answers = [], kids = [{ id: 'k1', name: 'Kid' }], scope, staff = { id: 's1' }, teachersOpen = true, courses } = {}) {
  const log = [];
  answers = answers.concat([[/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen, onlyReviewed: true }) }]]]);
  const sql = async (strings, ...vals) => { const text = strings.join('?'); log.push({ text, vals }); const hit = answers.find(([re]) => re.test(text)); const v = hit ? hit[1] : []; return typeof v === 'function' ? v(vals) : v; };
  const { app, routes } = makeApp(); const audits = [];
  S.installRoutes(app, { courses, sql, addonOn: () => on, crypto, log() {}, today: () => '2026-12-14', myStudents: async () => kids, getRoleOverride: async () => override,
    getMyStaffRow: async () => staff, auditNote: async (...a) => { audits.push(a); }, teacherScope: async () => scope || { classTeacherOf: null, subjectSections: [] } });
  return { routes, log, audits };
}
const KID = [/FROM students WHERE id/, [{ id: 'k1', first_name: 'Sai', last_name: 'K', class_name: '5th Class', section: 'A' }]];
const STAFF = [/FROM staff WHERE id/, [{ id: 's1', first_name: 'Rani', last_name: 'T', designation: 'Teacher' }]];
const OPEN = [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ studentsOpen: true, onlyReviewed: false }) }]];
const lessonF = S.loadCourseFiles()['S-F'].units[0].lessons[0];

test('board packs: one file per board, a school ERP may hold only its own', () => {
  const fs2 = fs, path2 = path;
  const tmp = fs2.mkdtempSync(path2.join(root, '.tmp-seb-')); fs2.mkdirSync(path2.join(tmp, 'boards'));
  fs2.copyFileSync(path2.join(root, 'addons/spoken-english/boards/AP.json'), path2.join(tmp, 'boards', 'AP.json'));
  const only = S.loadBoards(tmp); assert.deepEqual(Object.keys(only.boards), ['AP']);
  assert.deepEqual(S.loadBoards(path2.join(tmp, 'none')).boards, {}, 'no packs: no boards, the ERP still starts');
  fs2.rmSync(tmp, { recursive: true, force: true });
  assert.ok(!fs2.existsSync(path2.join(root, 'addons/spoken-english/boards.json')), 'the old single file is gone');
});
test('Principal review: answer words, summary sheet, sample lessons', () => {
  assert.equal(S.answerText({ type: 'pick', options: ['a', 'b'], answer: 1 }), 'b');
  assert.equal(S.answerText({ type: 'truefalse', answer: false }), 'False');
  assert.equal(S.answerText({ type: 'match', pairs: [['x', 'y']] }), 'x = y');
  assert.equal(S.answerText({ type: 'order', answers: ['I am here'] }), 'I am here');
  const cs = S.loadCourseFiles();
  for (const k of S.COURSE_KEYS) {
    const m = S.levelSummary(cs[k]); const n = m.units.reduce((s, u) => s + u.lessons.length, 0); assert.ok(n >= 20, k);
    m.units.forEach(u => u.lessons.forEach(l => { assert.ok(l.title && l.answers.length, l.id); l.answers.forEach(a => assert.ok(a.a !== '', l.id + ' ' + a.q)); }));
    const sm = S.reviewSample(cs[k]); assert.ok(sm.lessons.length >= 3 && sm.lessons.length <= 4, k); assert.ok(sm.check, k);
  }
});
test('Principal edits come back to the master course: edits/<level>.json lays whole lessons over the files', () => {
  const c = JSON.parse(JSON.stringify(S.loadCourseFiles()['T-F'])); const l = c.units[0].lessons[0];
  const e = JSON.parse(JSON.stringify(l)); e.title = 'Edited title'; delete e.write;
  S.applyEdits(c, { [l.id]: e, 'T-F-U1-L2': { title: '' } });
  assert.equal(c.units[0].lessons[0].title, 'Edited title'); assert.ok(!c.units[0].lessons[0].write, 'a part the Principal removed stays removed');
  assert.equal(c.units[0].lessons[0].no, l.no); assert.ok(c.units[0].lessons[1].title, 'an edit that fails the checks is ignored');
  assert.ok(read('tools/apply-spoken-edits.mjs').includes('approved'), 'only approved lessons come back unless --all');
  const raw = Object.assign({ key: 'S-F' }, JSON.parse(read('addons/spoken-english/S-F.json'))); const one = JSON.parse(JSON.stringify(S.loadCourseFiles()['S-F'].units[0].lessons[0])); one.title = 'From Raghavan';
  assert.equal(S.prepareCourse(S.applyEdits(raw, { 'S-F-U1-L1': one })).units[0].lessons[0].title, 'From Raghavan', 'works on the raw files too (ids made the same way)');
});
test('every Pen It Down model answer is at least as long as the words it asks for', () => {
  for (const k of S.COURSE_KEYS) { let parts = {}; try { parts = JSON.parse(read('addons/spoken-english/parts/' + k + '.json')); } catch (_) { continue; }
    for (const [id, p] of Object.entries(parts)) if (p.write && p.write.model && p.write.minWords) assert.ok(p.write.model.trim().split(/\s+/).length >= p.write.minWords, id); }
});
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
    const answers = {}; S.lessonItems(lessonF).forEach(it => { answers[it.id] = it.type === 'pick' || it.type === 'truefalse' ? it.answer : it.type === 'match' ? it.pairs.map(p => p[1]) : (it.answers || it.accept || [it.answer])[0]; });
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
  { const e = boot({ answers: [KID, [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ studentsOpen: true, onlyReviewed: true }) }]]], staff: null });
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
await routeTest('routes: each lesson has its own Approved mark; approving all lessons reviews the level; an edit puts a lesson back to Draft', async () => {
  const id = lessonF.id;
  { const e = boot(); assert.equal((await call(e.routes, 'POST /api/spoken/content/approve/x', { user: U.teacher, params: { id } })).code, 403, 'only the Principal approves');
    assert.equal((await call(e.routes, 'POST /api/spoken/content/approve/x', { user: U.imp, params: { id } })).code, 403, 'not during Log in as');
    const r = await call(e.routes, 'POST /api/spoken/content/approve/x', { user: U.principal, params: { id } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(e.log.some(q => /INSERT INTO se_lesson_ok/.test(q.text) && q.vals[0] === id), 'saved'); assert.ok(e.log.some(q => /INSERT INTO se_changes/.test(q.text) && q.vals.includes('approve')), 'logged');
    const d = await call(e.routes, 'DELETE /api/spoken/content/approve/x', { user: U.principal, params: { id } }); assert.equal(d.code, 200); assert.ok(e.log.some(q => /DELETE FROM se_lesson_ok/.test(q.text)));
    assert.equal((await call(e.routes, 'POST /api/spoken/content/approve/x', { user: U.principal, params: { id: 'nope' } })).code, 404); }
  // the list shows each lesson's mark and the count to the Principal, never to a student
  { const all = []; S.loadCourseFiles()['S-F'].units.forEach(u => u.lessons.forEach(l => { if (l.ready !== false) all.push(l.id); }));
    const ok = [/FROM se_lesson_ok/, all.map(x => ({ lesson_id: x, by_name: 'Principal', at: '2026-12-18 10:00:00' }))];
    const e = boot({ answers: [ok] }); const r = await call(e.routes, 'GET /api/spoken/courses', { user: U.principal });
    const sf = r.body.courses.find(c => c.key === 'S-F'); assert.equal(sf.approvedN, sf.readyN); assert.ok(sf.units[0].lessons[0].approved);
    assert.ok(sf.reviewed && /Every lesson approved/.test(sf.reviewed.note), 'all lessons approved = the level counts as Reviewed');
    assert.ok(!r.body.courses.find(c => c.key === 'T-F').reviewed, 'other levels are not');
    const k = boot({ answers: [ok, KID, OPEN], staff: null }); const kr = await call(k.routes, 'GET /api/spoken/courses', { user: U.student });
    if (kr.code === 200) assert.ok(kr.body.courses.every(c => c.approvedN == null), 'learners do not see approval details'); }
  // a school without the approval step (demo, new schools) sees no Draft/Approved marks and nothing is locked
  { const e = boot({ answers: [OPEN] }); const r = await call(e.routes, 'GET /api/spoken/courses', { user: U.principal });
    assert.ok(r.body.courses.every(c => c.approvedN == null && c.released), 'finished content, no approval step'); }
  // the whole-level button approves every Draft lesson one by one
  { const e = boot(); const r = await call(e.routes, 'POST /api/spoken/content/review/x', { user: U.principal, params: { course: 'S-F' }, body: {} }); assert.equal(r.code, 200);
    assert.ok(e.log.filter(q => /INSERT INTO se_lesson_ok/.test(q.text)).length >= 20, 'every lesson gets its own mark'); }
  // editing an approved lesson takes its mark off
  { const e = boot({ answers: [[/FROM se_lesson_ok/, [{ lesson_id: id, by_name: 'Principal', at: '2026-12-18' }]]] });
    const lesson = JSON.parse(JSON.stringify(lessonF)); lesson.title = lesson.title + ' (edited)';
    const r = await call(e.routes, 'PUT /api/spoken/content/lesson/x', { user: U.principal, params: { id }, body: { lesson, note: 'fixed a word' } });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.ok(e.log.some(q => /DELETE FROM se_lesson_ok/.test(q.text) && q.vals[0] === id), 'back to Draft'); }
  // the changed lessons can be downloaded by the Admin, not by a teacher
  { const e = boot({ answers: [[/SELECT lesson_id, course, updated_by, updated_at FROM se_content/, [{ lesson_id: id, course: 'S-F', updated_by: 'Principal', updated_at: '2026-12-18' }]]] });
    const r = await call(e.routes, 'GET /api/spoken/content/edits', { user: U.admin }); assert.equal(r.code, 200); assert.equal(r.body.kind, 'spoken-english-edits'); assert.ok(r.body.lessons[id].lesson.title);
    assert.equal((await call(e.routes, 'GET /api/spoken/content/edits', { user: U.teacher })).code, 403); }
  // the summary sheet has answers, so learners cannot open it
  { const e = boot({ answers: [KID], staff: null }); assert.equal((await call(e.routes, 'GET /api/spoken/content/summary/x', { user: U.student, params: { course: 'S-F' } })).code, 403);
    const p = boot(); const r = await call(p.routes, 'GET /api/spoken/content/summary/x', { user: U.principal, params: { course: 'S-F' } }); assert.equal(r.code, 200); assert.ok(r.body.sample.lessons.length >= 3); }
});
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
/* ---------- voice notes (Phase 2) ---------- */
test('voice notes: rubric, scores, level-up rule, audio checks, settings and badge', () => {
  assert.equal(S.normalizeRubric(null).length, 4);
  assert.deepEqual(S.normalizeRubric(null).map(k => k.key), ['pronunciation', 'fluency', 'grammar', 'vocabulary']);
  assert.equal(S.normalizeRubric([{ en: 'Only one', levels: ['a', 'b', 'c', 'd'] }]).length, 4, 'fewer than 2 skills falls back to the standard rubric');
  const own = S.normalizeRubric([{ en: 'Clarity', levels: ['a', 'b', 'c', 'd'] }, { en: 'Confidence', levels: ['a', 'b', 'c', 'd'] }, { en: 'Broken', levels: ['a', 'b'] }, { en: 'Clarity', levels: ['a', 'b', 'c', 'd'] }]);
  assert.deepEqual(own.map(k => k.key), ['clarity', 'confidence'], 'a skill needs four descriptors; names are not repeated');
  assert.equal(S.voiceScore({ pronunciation: 3, fluency: 3, grammar: 4 }, null).ok, false, 'every skill needs a score');
  assert.equal(S.voiceScore({ pronunciation: 3, fluency: 3, grammar: 4, vocabulary: 5 }, null).ok, false, 'scores are 1 to 4');
  assert.equal(S.voiceScore({ pronunciation: 3, fluency: 3, grammar: 4, vocabulary: 2.5 }, null).ok, false);
  const sc = S.voiceScore({ pronunciation: 3, fluency: 3, grammar: 4, vocabulary: 4 }, null); assert.equal(sc.ok, true); assert.equal(sc.avg, 3.5);
  assert.equal(S.voiceLevelUp([4, 4], 3, 3).ok, false, 'needs 3 marked notes');
  assert.equal(S.voiceLevelUp([3, 3, 3, 1], 3, 3).ok, true, 'only the last 3 count');
  assert.equal(S.voiceLevelUp([3, 2.5, 3], 3, 3).ok, false);
  const course = { key: 'S-F', units: [{ id: 'u', lessons: [{ id: 'A' }] }] }, prog = { A: { completed: true, bestPct: 90, course: 'S-F' } };
  assert.equal(S.levelUpCheck(course, prog, {}, { on: true, count: 3, min: 3, avgs: [4, 3] }).ready, false, 'voice notes are part of level-up when on');
  assert.equal(S.levelUpCheck(course, prog, {}, { on: true, count: 3, min: 3, avgs: [4, 3, 3] }).ready, true);
  assert.equal(S.levelUpCheck(course, prog, {}, { on: false, count: 3, min: 3, avgs: [] }).ready, true, 'a school with voice notes off is not blocked');
  const b64 = Buffer.alloc(2000, 7).toString('base64');
  assert.equal(S.checkAudio(b64, 'audio/webm;codecs=opus', 3e6).ok, true);
  assert.equal(S.checkAudio(b64, 'audio/webm;codecs=opus', 3e6).mime, 'audio/webm');
  assert.equal(S.checkAudio(b64, 'video/mp4', 3e6).ok, false, 'audio only');
  assert.equal(S.checkAudio(b64, 'text/html', 3e6).ok, false);
  assert.equal(S.checkAudio('<script>', 'audio/webm', 3e6).ok, false, 'base64 only');
  assert.equal(S.checkAudio(Buffer.alloc(100).toString('base64'), 'audio/webm', 3e6).ok, false, 'not empty');
  assert.equal(S.checkAudio(b64, 'audio/webm', 1000).ok, false, 'size cap');
  const st = S.normalizeSettings({});
  assert.equal(st.voiceOn, true); assert.equal(st.retentionDays, 60); assert.equal(st.voiceMinSeconds, 20); assert.equal(st.voiceMaxSeconds, 60); assert.equal(st.voicePerWeek, 1);
  assert.equal(st.voiceLevelUpCount, 3); assert.equal(st.voiceLevelUpAvg, 3); assert.equal(st.rubric.length, 4);
  assert.equal(S.normalizeSettings({ voiceMinSeconds: 60, voiceMaxSeconds: 30 }).voiceMaxSeconds, 70, 'the longest is always above the shortest');
  assert.equal(S.normalizeSettings({ voiceOn: 'no' }).voiceOn, true, 'only a real true/false changes a switch');
  assert.ok(S.badgesFor({ voiceNotes: 1 }).some(b => b.en === 'First voice note'));
  const u = S.loadCourseFiles()['S-L2'].units[0]; const p = S.voicePromptFor(u, 'student');
  assert.ok(/where you live/.test(p.en) && p.examples.length > 0, 'the unit\'s own prompt, with example sentences from its speaking lesson');
  for (const co of Object.values(S.loadCourseFiles())) for (const un of co.units) assert.ok(S.voicePromptFor(un, co.track).en.length > 20, 'every unit has a voice prompt');
});

await routeTest('routes: voice notes need consent, who can listen (logged), marking, re-marking, deleting, withdrawing and the 60-day delete', async () => {
  const unitF = S.loadCourseFiles()['S-F'].units[0];
  const audio = Buffer.alloc(3000, 5).toString('base64');
  const send = { learner: 'S:k1', unitId: unitF.id, seconds: 30, mime: 'audio/webm;codecs=opus', audio };
  const GIVEN = [/FROM se_consent WHERE student_id/, [{ status: 'given', parent_name: 'Lakshmi', relation: 'Mother', method: 'app', at: '2026-12-14 10:00:00' }]];
  const ENG5A = { classTeacherOf: null, subjectSections: [{ className: '5th Class', section: 'A', subject: 'English' }] };
  const ENG6B = { classTeacherOf: null, subjectSections: [{ className: '6th Class', section: 'B', subject: 'English' }] };
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const NOTE = (extra) => [/FROM se_voice WHERE id/, [Object.assign({ id: 'svn_1', learner_id: 'S:k1', mime: 'audio/webm', status: 'waiting', created_at: now, audio_deleted_at: null, scores: null, avg10: null }, extra || {})]];
  const AUDIO = [/FROM se_voice_audio WHERE voice_id/, [{ data: audio }]];
  const logged = (e, action) => e.log.some(q => /INSERT INTO se_voice_log/.test(q.text) && q.vals.includes(action));
  // no consent: no recording (every other lesson still works)
  { const e = boot({ answers: [KID, OPEN], staff: null });
    const r = await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: send }); assert.equal(r.code, 403); assert.equal(r.body.needConsent, true); }
  // consent given: the note is saved, too short or not audio is refused, "Log in as" cannot record
  { const e = boot({ answers: [KID, OPEN, GIVEN], staff: null });
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: Object.assign({}, send, { seconds: 8 }) })).code, 400, 'too short');
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: Object.assign({}, send, { mime: 'text/html' }) })).code, 400, 'audio only');
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: Object.assign({}, send, { unitId: S.loadCourseFiles()['T-F'].units[0].id }) })).code, 400, 'a student records for a student unit');
    const r = await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: send }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(e.log.some(q => /INSERT INTO se_voice_audio/.test(q.text))); assert.ok(logged(e, 'recorded'));
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.imp, body: send })).code, 403); }
  // another child's family cannot record for k1; the student course must be open
  { const e = boot({ answers: [KID, OPEN, GIVEN], staff: null, kids: [{ id: 'k9' }] }); assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.parent, body: send })).code, 403); }
  { const e = boot({ answers: [KID, GIVEN], staff: null }); assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: send })).code, 403, 'student course closed'); }
  { const e = boot({ on: false }); assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.student, body: send })).code, 403, 'add-on off'); }
  // who can listen: the child's English teacher yes, another class's teacher no, the family yes, Principal yes; each listen logged
  { const e = boot({ answers: [KID, STAFF, NOTE(), AUDIO], scope: ENG5A });
    const r = await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.teacher, params: { id: 'svn_1' } });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.ok(Buffer.isBuffer(r.body) && r.body.length === 3000); assert.equal(r.headers['Cache-Control'], 'no-store'); assert.ok(logged(e, 'listen')); }
  { const e = boot({ answers: [KID, STAFF, NOTE(), AUDIO], scope: ENG6B });
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.teacher, params: { id: 'svn_1' } })).code, 403); assert.ok(!logged(e, 'listen')); }
  { const e = boot({ answers: [KID, STAFF, NOTE(), AUDIO], scope: { classTeacherOf: { className: '5th Class', section: 'A' }, subjectSections: [{ className: '5th Class', section: 'A', subject: 'Maths' }] } });
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.teacher, params: { id: 'svn_1' } })).code, 403, 'a class teacher who does not teach English does not listen (unless the matrix allows)'); }
  { const e = boot({ answers: [KID, OPEN, NOTE(), AUDIO], staff: null });
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.parent, params: { id: 'svn_1' } })).code, 200, 'the family hears its own child');
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.principal, params: { id: 'svn_1' } })).code, 200);
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.imp, params: { id: 'svn_1' } })).code, 403, 'no listening while using Log in as'); }
  { const e = boot({ answers: [KID, OPEN, NOTE(), AUDIO], staff: null, kids: [{ id: 'k9' }] }); assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.parent, params: { id: 'svn_1' } })).code, 403, 'not another family\'s child'); }
  // older than the retention period: not played, the sound is deleted
  { const old = new Date(Date.now() - 90 * 86400e3);
    const e = boot({ answers: [KID, NOTE({ created_at: old }), AUDIO], staff: null });
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/svn_1/audio', { user: U.principal, params: { id: 'svn_1' } })).code, 410); }
  // the 60-day delete runs on its own: the sound goes, the scores stay, and it is logged
  { const e = boot({ answers: [[/WHERE audio_deleted_at IS NULL AND created_at </, [{ id: 'svn_old', learner_id: 'S:k1' }]]], staff: null });
    await call(e.routes, 'GET /api/spoken/me', { user: U.principal });
    const q = e.log.find(x => /WHERE audio_deleted_at IS NULL AND created_at </.test(x.text)); const cutoff = Date.parse(q.vals[0]);
    assert.ok(Math.abs(Date.now() - 60 * 86400e3 - cutoff) < 60e3, 'cutoff is 60 days ago');
    assert.ok(e.log.some(x => /DELETE FROM se_voice_audio/.test(x.text) && x.vals[0] === 'svn_old'));
    assert.ok(!e.log.some(x => /DELETE FROM se_voice\b(?!_)/.test(x.text)), 'the note itself (scores, comments) is kept'); assert.ok(logged(e, 'expired')); }
  // marking: every skill on the rubric, by the child's English teacher only
  { const full = { pronunciation: 3, fluency: 3, grammar: 2, vocabulary: 4 };
    const e = boot({ answers: [KID, STAFF, NOTE()], scope: ENG5A });
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.teacher, params: { id: 'svn_1' }, body: { scores: { pronunciation: 3 } } })).code, 400);
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.teacher, params: { id: 'svn_1' }, body: { returnForRetry: true } })).code, 400, 'sending back needs a comment');
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.teacher, params: { id: 'svn_1' }, body: { returnForRetry: true, comment: 'Say "three", not "tree".' } })).code, 200);
    assert.ok(logged(e, 'returned'));
    const r = await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.teacher, params: { id: 'svn_1' }, body: { scores: full, comment: 'Good' } }); assert.equal(r.code, 200);
    const upd = e.log.filter(x => /UPDATE se_voice SET status/.test(x.text)).pop(); assert.ok(upd.vals.includes('marked') && upd.vals.includes(30), 'average 3.0 saved'); assert.ok(logged(e, 'marked')); }
  { const e = boot({ answers: [KID, STAFF, NOTE()], scope: ENG6B });
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.teacher, params: { id: 'svn_1' }, body: { scores: { pronunciation: 3, fluency: 3, grammar: 3, vocabulary: 3 } } })).code, 403); }
  // a changed score keeps the old one and the reason
  { const marked = NOTE({ status: 'marked', scores: JSON.stringify({ pronunciation: 2, fluency: 2, grammar: 2, vocabulary: 2 }), avg10: 20, marked_by: 'Teacher' });
    const e = boot({ answers: [KID, marked], staff: null }); const sc = { pronunciation: 3, fluency: 3, grammar: 3, vocabulary: 3 };
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.principal, params: { id: 'svn_1' }, body: { scores: sc } })).code, 400, 'reason needed');
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.principal, params: { id: 'svn_1' }, body: { scores: sc, reason: 'Spot-check: clearer than marked', spot: true } })).code, 200);
    const ch = e.log.find(x => /INSERT INTO se_changes/.test(x.text)); assert.ok(ch && ch.vals.includes('voice-mark') && ch.vals.some(v => /average 2/.test(String(v))) && ch.vals.some(v => /average 3/.test(String(v))));
    assert.ok(logged(e, 'spotcheck')); assert.ok(e.audits.some(a => /Voice-note score changed/.test(a[5]))); }
  // teachers' own notes: nobody marks their own; the Principal does
  { const tnote = NOTE({ learner_id: 'T:s1' }); const sc = { pronunciation: 3, fluency: 3, grammar: 3, vocabulary: 3 };
    { const e = boot({ answers: [STAFF, tnote], scope: ENG5A }); assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.teacher, params: { id: 'svn_1' }, body: { scores: sc } })).code, 403); }
    { const e = boot({ answers: [STAFF, tnote], staff: null }); assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/mark', { user: U.principal, params: { id: 'svn_1' }, body: { scores: sc } })).code, 200); }
    { const e = boot({ answers: [STAFF, tnote, AUDIO], staff: { id: 's2' }, scope: ENG5A }); assert.equal((await call(e.routes, 'GET /api/spoken/voice/x/audio', { user: U.teacher, params: { id: 'svn_1' } })).code, 403, 'teachers do not hear other teachers'); } }
  // deleting on request: Principal or Admin only, with a reason; the deletion is logged
  { const e = boot({ answers: [KID, STAFF, NOTE()], scope: ENG5A });
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/delete', { user: U.teacher, params: { id: 'svn_1' }, body: { reason: 'Parent asked' } })).code, 403); }
  { const e = boot({ answers: [KID, NOTE()], staff: null });
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/delete', { user: U.principal, params: { id: 'svn_1' }, body: {} })).code, 400);
    assert.equal((await call(e.routes, 'POST /api/spoken/voice/x/delete', { user: U.principal, params: { id: 'svn_1' }, body: { reason: 'Parent asked' } })).code, 200);
    assert.ok(e.log.some(x => /DELETE FROM se_voice_audio/.test(x.text))); assert.ok(logged(e, 'deleted')); assert.ok(e.audits.some(a => /deleted/.test(a[5]))); }
  // consent: the family ticks "I am the parent"; withdrawing deletes the recordings; a teacher cannot give it
  { const e = boot({ answers: [KID, OPEN, [/SELECT id, learner_id FROM se_voice WHERE learner_id/, [{ id: 'svn_1', learner_id: 'S:k1' }, { id: 'svn_2', learner_id: 'S:k1' }]]], staff: null });
    assert.equal((await call(e.routes, 'POST /api/spoken/consent', { user: U.parent, body: { learner: 'S:k1', give: true, parentName: 'Lakshmi' } })).code, 400, 'tick needed');
    assert.equal((await call(e.routes, 'POST /api/spoken/consent', { user: U.parent, body: { learner: 'S:k1', give: true, parentName: 'Lakshmi', iAmParent: true } })).code, 200);
    assert.ok(e.log.some(x => /INSERT INTO se_consent/.test(x.text) && x.vals.includes('given') && x.vals.includes('app')));
    const w = await call(e.routes, 'POST /api/spoken/consent', { user: U.parent, body: { learner: 'S:k1', give: false } }); assert.equal(w.code, 200); assert.equal(w.body.deleted, 2);
    assert.equal(e.log.filter(x => /DELETE FROM se_voice_audio/.test(x.text)).length, 2); assert.ok(logged(e, 'withdraw'));
    assert.equal((await call(e.routes, 'POST /api/spoken/consent', { user: U.imp, body: { learner: 'S:k1', give: true } })).code, 403); }
  { const e = boot({ answers: [KID, STAFF], scope: ENG5A }); assert.equal((await call(e.routes, 'POST /api/spoken/consent', { user: U.teacher, body: { learner: 'S:k1', give: true, parentName: 'X', iAmParent: true } })).code, 403); }
  { const e = boot({ answers: [KID], staff: null });
    assert.equal((await call(e.routes, 'POST /api/spoken/consent', { user: U.principal, body: { learner: 'S:k1', give: true, parentName: 'Lakshmi' } })).code, 400, 'a paper form needs where it is kept');
    assert.equal((await call(e.routes, 'POST /api/spoken/consent', { user: U.principal, body: { learner: 'S:k1', give: true, parentName: 'Lakshmi', note: 'Signed form in the class file' } })).code, 200);
    assert.ok(e.log.some(x => /INSERT INTO se_consent/.test(x.text) && x.vals.includes('paper'))); }
  // the marking queue: only the teacher's own classes, oldest first
  { const rows = [{ id: 'a', learner_id: 'S:k1', status: 'waiting', created_at: '2026-12-01 09:00:00' }, { id: 'b', learner_id: 'S:k2', status: 'waiting', created_at: '2026-12-02 09:00:00' }, { id: 'c', learner_id: 'S:k1', status: 'waiting', created_at: '2026-12-03 09:00:00' }];
    const studs = [/FROM students WHERE id/, (vals) => [{ id: vals[0], first_name: vals[0], last_name: '', class_name: vals[0] === 'k1' ? '5th Class' : '7th Class', section: 'A' }]];
    const e = boot({ answers: [studs, STAFF, [/FROM se_voice WHERE status = 'waiting'/, rows]], scope: ENG5A });
    const r = await call(e.routes, 'GET /api/spoken/voice/queue', { user: U.teacher }); assert.equal(r.code, 200); assert.deepEqual(r.body.rows.map(x => x.id), ['a', 'c']);
    assert.equal((await call(e.routes, 'GET /api/spoken/voice/queue', { user: U.teacher, query: { spot: '1' } })).code, 403, 'spot-check is the Principal\'s');
    const e2 = boot({ answers: [KID, STAFF], scope: { classTeacherOf: null, subjectSections: [] } });
    assert.equal((await call(e2.routes, 'GET /api/spoken/voice/queue', { user: U.teacher })).code, 403, 'an ordinary teacher has no marking queue'); }
  // the log: Principal and the family see it, a teacher does not
  { const e = boot({ answers: [KID, STAFF], scope: ENG5A }); assert.equal((await call(e.routes, 'GET /api/spoken/voice-log/x', { user: U.teacher, params: { key: 'S:k1' } })).code, 403); }
  { const e = boot({ answers: [KID, OPEN], staff: null });
    assert.equal((await call(e.routes, 'GET /api/spoken/voice-log/x', { user: U.parent, params: { key: 'S:k1' } })).code, 200);
    assert.equal((await call(e.routes, 'GET /api/spoken/voice-log/x', { user: U.principal, params: { key: 'S:k1' } })).code, 200); }
  // the learner's own summary shows consent, the prompts and the level-up voice part
  { const e = boot({ answers: [KID, OPEN, GIVEN, [/FROM se_voice WHERE learner_id = \? ORDER BY created_at DESC/, [{ id: 'm1', status: 'marked', avg10: 35, scores: '{"pronunciation":4}', created_at: new Date(), audio_deleted_at: null }]]], staff: null });
    const r = await call(e.routes, 'GET /api/spoken/me', { user: U.student }); assert.equal(r.code, 200, JSON.stringify(r.body));
    const v = r.body.learners[0].voice; assert.equal(v.consent.given, true); assert.equal(v.canRecord, true); assert.ok(v.prompts.length === 8); assert.equal(v.notes[0].canHear, true);
    assert.deepEqual(v.markedAvgs, [3.5]); assert.equal(r.body.learners[0].levelUp.voice.n, 1); assert.ok(r.body.learners[0].badges.some(b => b.key === 'voice')); }
});

/* ---------- Phase 3: Teacher Growth link (add-only), parent report, admissions figures ---------- */
test('Phase 3 rules: growth part, add-only, moved up, fair percentages, can-do words', () => {
  assert.equal(S.growthPart({}, null).score, null, 'nothing measured, no part');
  const own = S.growthPart({ lessonsAvg: 80, lessonsDone: 4, voiceAvg: 3.4 }, null); assert.equal(own.own, 80); assert.equal(own.score, 80);
  assert.equal(S.growthPart({ lessonsAvg: 90, lessonsDone: 0 }, null).score, null, 'no lessons done, no own figure');
  assert.equal(S.growthPart({}, { students: 4, started: 4, avg: 90 }).score, null, 'fewer than 5 students never decide a figure');
  const cls = S.growthPart({}, { students: 10, started: 5, avg: 70 }); assert.equal(cls.classes, 60);
  assert.equal(S.addOnly(70, 100, 90, 10).added, true); assert.ok(S.addOnly(70, 100, 90, 10).score > 70);
  assert.deepEqual(S.addOnly(70, 100, 40, 10), { score: 70, added: false }, 'never lowers');
  assert.deepEqual(S.addOnly(null, 100, 90, 10), { score: null, added: false }, 'never makes a score on its own');
  assert.equal(S.movedUp([{ learner: 'S:a', what: 'level', before: 'F (not confirmed)', after: 'L1' }, { learner: 'S:a', what: 'level', before: 'L1', after: 'L2' },
    { learner: 'S:b', what: 'level', before: 'L2', after: 'L1' }, { learner: 'S:c', what: 'level', before: 'L1 (not confirmed)', after: 'L1' }]), 1, 'only real moves up, each child once');
  assert.equal(S.fairPct(5, 10, 20), null, 'too few children: no percentage'); assert.equal(S.fairPct(10, 40, 20), 25);
  for (const k of S.LEVELS) assert.ok(S.CAN_DO[k].en.length > 30 && S.CAN_DO[k].te.length > 10);
  const st = S.normalizeSettings({}); assert.equal(st.growthOn, true); assert.equal(st.growthWeight, 10); assert.equal(st.reportMinStudents, 20);
});
await routeTest('routes: Teacher Growth link only for teachers who take the course and only once open; admissions figures are honest', async () => {
  const OPEN_T = [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen: true, studentsOpen: true }) }]];
  const staffList = [/FROM staff WHERE \(status/, [{ id: 'a', first_name: 'Eng', last_name: 'T', designation: 'Teacher' }, { id: 'b', first_name: 'Tel', last_name: 'T', designation: 'Teacher' }]];
  const subjects = [/SELECT name, section_staff FROM subjects|SELECT name, class_name, section_staff FROM subjects/, [{ name: 'English', class_name: '5th Class', section_staff: JSON.stringify({ A: ['a'] }) }, { name: 'Telugu', class_name: '5th Class', section_staff: JSON.stringify({ A: ['b'] }) }]];
  const prog = [/SELECT learner_id, AVG\(best_pct\) AS a, SUM\(completed\) AS n FROM se_progress GROUP BY/, [{ learner_id: 'T:a', a: 80, n: 3 }, { learner_id: 'T:b', a: 99, n: 9 }].concat([1, 2, 3, 4, 5, 6].map(i => ({ learner_id: 'S:s' + i, a: 70, n: i % 2 })))];
  const studs = [/SELECT id, class_name, section FROM students WHERE deleted_at/, [1, 2, 3, 4, 5, 6].map(i => ({ id: 's' + i, class_name: '5th Class', section: 'A' }))];
  { const e = boot({ answers: [OPEN_T, staffList, subjects, prog, studs], staff: null });
    const r = await call(e.routes, 'GET /api/spoken/growth-link', { user: U.principal }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body.people), ['a'], 'the Telugu-only teacher gets no line at all'); assert.equal(r.body.people.a.students, 6); assert.equal(r.body.people.a.practising, 3); assert.equal(r.body.weight, 10); }
  { const e = boot({ answers: [staffList, subjects, prog, studs], staff: null, teachersOpen: false });
    const r = await call(e.routes, 'GET /api/spoken/growth-link', { user: U.principal }); assert.equal(r.body.on, false, 'nothing until the teachers\' course is open'); assert.deepEqual(r.body.people, {}); }
  { const e = boot({ answers: [[/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen: true, growthOn: false }) }]]], staff: null });
    assert.equal((await call(e.routes, 'GET /api/spoken/growth-link', { user: U.principal })).body.on, false, 'the school can switch it off'); }
  { const e = boot({ answers: [OPEN_T, STAFF, prog], staff: { id: 'a' }, scope: { classTeacherOf: null, subjectSections: [{ className: '5th Class', section: 'A', subject: 'English' }] } });
    const r = await call(e.routes, 'GET /api/spoken/growth-link', { user: U.teacher }); assert.deepEqual(Object.keys(r.body.people), ['a'], 'a teacher sees only their own'); }
  { const e = boot({ answers: [OPEN_T, [/FROM staff WHERE id/, [{ id: 'b', first_name: 'Tel', last_name: 'T', designation: 'Telugu Teacher' }]], prog], staff: { id: 'b' }, scope: { classTeacherOf: { className: '5th Class', section: 'A' }, subjectSections: [{ className: '5th Class', section: 'A', subject: 'Telugu' }] } });
    const r = await call(e.routes, 'GET /api/spoken/growth-link', { user: U.teacher }); assert.deepEqual(r.body.people, {}, 'a skipped class teacher gets no line'); }
  // admissions figures: Principal/Admin only; no percentage until enough children
  { const e = boot({ answers: [KID, STAFF], scope: { classTeacherOf: null, subjectSections: [{ className: '5th Class', section: 'A', subject: 'English' }] } });
    assert.equal((await call(e.routes, 'GET /api/spoken/admissions-report', { user: U.teacher })).code, 403); }
  { const e = boot({ answers: [[/SELECT COUNT\(\*\) AS n FROM students/, [{ n: 300 }]], [/FROM se_learners WHERE kind = 'S'/, [{ id: 'S:1', level: 'L1', confirmed: 1, placed_at: '2026-12-01' }, { id: 'S:2', level: 'F', confirmed: 0, placed_at: '2026-12-01' }]],
      [/FROM se_progress WHERE learner_id LIKE 'S:%'/, [{ learner_id: 'S:1', n: 4, a: 80 }, { learner_id: 'S:2', n: 0, a: 0 }]], [/FROM se_changes WHERE what = 'level'/, [{ learner_id: 'S:1', what: 'level', before_v: 'F', after_v: 'L1' }]]], staff: null });
    const r = await call(e.routes, 'GET /api/spoken/admissions-report', { user: U.principal }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.ready, false); assert.equal(r.body.placed, 2); assert.equal(r.body.practising, 1); assert.equal(r.body.lessons, 4); assert.equal(r.body.movedUp, 1);
    assert.equal(r.body.movedUpPct, null, 'no percentage from 2 children'); assert.equal(r.body.confirmedLevels.L1, 1); assert.ok(/Not enough results/.test(r.body.note)); }
});

test('four-part lessons: which parts, their state, writing check, video links and lesson checks', () => {
  const l = { title: 'x', listen: { lines: [{ who: 'A', text: 'Hi.' }], items: [{ type: 'pick', prompt: 'q', options: ['a', 'b'], answer: 0 }] }, readAloud: { text: 'Read this.' }, speak: { task: 'Talk.' }, write: { task: 'Write.' }, exercises: [{ type: 'truefalse', prompt: 'p', answer: true }] };
  assert.deepEqual(S.lessonParts(l), ['listen', 'read', 'speak', 'write']); assert.deepEqual(S.lessonParts({ title: 'old' }), []);
  assert.equal(S.lessonItems(l).length, 2, 'listen questions and practice are marked together');
  assert.deepEqual(S.parsePartRef(S.partRef('T-F-U1-L1', 'speak')), { lessonId: 'T-F-U1-L1', part: 'speak' }); assert.equal(S.parsePartRef('T-F-U1'), null, 'a unit note is not a part');
  let st = S.lessonPartState(l, {}); assert.equal(st.all, 'todo'); assert.equal(st.listen, 'todo');
  st = S.lessonPartState(l, { listenDone: true, voice: { read: { status: 'marked' }, speak: { status: 'waiting' } }, writing: { status: 'approved' } });
  assert.equal(st.listen, 'approved'); assert.equal(st.read, 'approved'); assert.equal(st.speak, 'waiting'); assert.equal(st.write, 'approved'); assert.equal(st.all, 'waiting');
  assert.equal(S.lessonPartState(l, { listenDone: true, voice: { read: { status: 'marked' }, speak: { status: 'returned' } }, writing: { status: 'approved' } }).all, 'returned');
  assert.equal(S.lessonPartState(l, { listenDone: true, voice: { read: { status: 'marked' }, speak: { status: 'marked' } }, writing: { status: 'approved' } }).all, 'approved');
  assert.equal(S.lessonPartState(l, { listenDone: true, readAloudReview: false }).read, 'approved', 'practice-only Read Out counts once the lesson is done');
  assert.equal(S.wordCount("I don't like it, really."), 5);
  assert.equal(S.checkWriting('Too short.', 5).ok, false); assert.equal(S.checkWriting('one two three four five six', 5).ok, true); assert.equal(S.checkWriting('తెలుగు లో రాసిన వాక్యం ఇది ఐదు పదాలు a b c d e', 5).ok, false, 'English only');
  assert.equal(S.videoEmbed('https://youtu.be/abcDEF12345').src, 'https://www.youtube-nocookie.com/embed/abcDEF12345');
  assert.equal(S.videoEmbed('https://www.youtube.com/watch?v=abcDEF12345').kind, 'youtube'); assert.equal(S.videoEmbed('https://school.in/v/intro.mp4').kind, 'file');
  assert.equal(S.videoEmbed('http://youtu.be/abcDEF12345'), null, 'https only'); assert.equal(S.videoEmbed('javascript:alert(1)'), null); assert.equal(S.videoEmbed('https://evil.example/page'), null); assert.equal(S.videoEmbed('https://youtu.be/<script>'), null);
  assert.ok(S.validateLesson(l).ok); assert.ok(S.validateLesson(Object.assign({}, l, { speak: { task: '' } })).error); assert.ok(S.validateLesson(Object.assign({}, l, { listen: { lines: [] } })).error);
  assert.ok(S.validateLesson(Object.assign({}, l, { listen: { lines: [{ who: 'A', text: 'x' }], items: [{ type: 'pick', options: ['a'], answer: 0 }] } })).error, 'listen questions are checked');
  assert.ok(S.validateLesson(Object.assign({}, l, { video: 'http://x.com/a.mp4' })).error); assert.ok(S.validateLesson(Object.assign({}, l, { picture: { scene: 'Bad Scene!' } })).error);
  const pc = S.prepareCourse({ key: 'T-F', units: [{ lessons: [l] }] }); const pl = pc.units[0].lessons[0];
  assert.equal(pl.listen.items[0].id, 'T-F-U1-L1-K1'); assert.equal(pl.exercises[0].id, 'T-F-U1-L1-1', 'practice ids unchanged');
  const pub = S.publicLesson(pl); assert.deepEqual(pub.parts, ['listen', 'read', 'speak', 'write']); assert.equal(pub.listen.items[0].answer, undefined, 'no answers'); assert.equal(pub.write.task, 'Write.');
  const st0 = S.normalizeSettings({}); assert.equal(st0.fourParts, true); assert.equal(st0.readAloudReview, true); assert.equal(st0.approvalBeforeNext, false); assert.deepEqual(st0.writeMinWords, { T: 40, S: 15 }); assert.equal(st0.introVideo, '');
  assert.equal(S.normalizeSettings({ introVideo: 'https://evil.example/x' }).introVideo, '', 'only a real video link is kept');
});

test('four-part content: every parts file points at a real lesson, every part is valid, its questions mark right, and finished levels have all four parts', () => {
  const dir = path.join(root, 'addons', 'spoken-english', 'parts');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')) : [];
  const all = S.loadCourseFiles(); const DONE = ['T-F', 'T-L1', 'T-L2', 'T-L3', 'S-F', 'S-L1', 'S-L2', 'S-L3'];
  // every level as served: pick answers spread over the positions (mixPick), and still marked right
  for (const key of Object.keys(all)) {
    const its = all[key].units.flatMap(u => (u.testOut || []).concat(u.lessons.flatMap(l => S.lessonItems(l)))).filter(it => it.type === 'pick');
    if (its.length < 10) continue;
    const most = Math.max(...[0, 1, 2, 3].map(n => its.filter(it => it.answer === n).length));
    assert.ok(most / its.length <= 0.6, key + ': the right answer is not usually in the same place');
  }
  const once = S.mixPick({ id: 'x-1', type: 'pick', options: ['a', 'b', 'c'], answer: 0 }); assert.equal(once.options[once.answer], 'a', 'mixing keeps the right answer');
  assert.deepEqual(S.mixPick(JSON.parse(JSON.stringify(once))).options, once.options, 'mixed only once');
  for (const f of files) {
    const key = f.replace('.json', ''); assert.ok(all[key], 'parts file for a real level: ' + f);
    const parts = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); const ids = new Set(all[key].units.flatMap(u => u.lessons.map(l => l.id)));
    for (const id of Object.keys(parts)) assert.ok(ids.has(id), 'no such lesson: ' + id);
    // the right answer must not always sit in the same place (learners would learn the position, not the English)
    const pos = Object.values(parts).flatMap(p => ((p.listen || {}).items || []).filter(it => it.type === 'pick').map(it => it.answer));
    if (pos.length >= 10) { const most = Math.max(...[0, 1, 2, 3].map(n => pos.filter(x => x === n).length)); assert.ok(most / pos.length <= 0.6, f + ': right answers are mixed across positions'); }
  }
  for (const key of Object.keys(all)) for (const u of all[key].units) for (const l of u.lessons) {
    if (!S.lessonParts(l).length) { assert.ok(!DONE.includes(key), 'all four parts written for ' + l.id); continue; }
    assert.equal(S.validateParts(l), null, l.id);
    if (DONE.includes(key)) assert.deepEqual(S.lessonParts(l), ['listen', 'read', 'speak', 'write'], l.id);
    for (const it of l.listen.items || []) assert.ok(S.markItem(it, it.answer).correct, 'answer key marks right: ' + it.id);
    assert.ok(['classroom', 'staffroom', 'office', 'home', 'kitchen', 'market', 'street', 'park', 'library', 'clinic', 'phone', 'assembly', 'meeting', 'lab', 'festival', 'station', 'restaurant', 'playground'].includes(l.picture.scene), 'a scene the pictures know: ' + l.id);
  }
});

await routeTest('routes: four-part lessons - Read Out and Talk Time recordings, Pen It Down answers, mentor checks, approval before the next lesson', async () => {
  const parts = { listen: { lines: [{ who: 'Ravi', text: 'Good morning.' }, { who: 'Asha', text: 'Good morning, Ravi.' }], items: [{ type: 'pick', prompt: 'Who speaks first?', options: ['Ravi', 'Asha'], answer: 0 }] },
    readAloud: { text: 'Good morning, everyone.' }, speak: { task: 'Greet your class.' }, write: { task: 'Write a greeting.', minWords: 5 }, picture: { scene: 'classroom' } };
  const base = S.loadCourseFiles(); const courses = JSON.parse(JSON.stringify(base));
  const L1 = courses['T-F'].units[0].lessons[0], L2 = courses['T-F'].units[0].lessons[1]; Object.assign(L1, parts); for (const k of ['picture', 'listen', 'readAloud', 'speak', 'write']) delete L2[k];   // lesson 2 stays an older, one-part lesson
  courses['T-F'] = S.prepareCourse(courses['T-F']);
  const audio = Buffer.alloc(3000, 5).toString('base64');
  const T_OPEN = [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen: true, onlyReviewed: false }) }]];
  const T_WAIT = [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen: true, onlyReviewed: false, approvalBeforeNext: true }) }]];
  // the lesson carries its parts (no answers) and the questions are marked with the practice
  { const e = boot({ courses, answers: [STAFF, T_OPEN] });
    const r = await call(e.routes, 'GET /api/spoken/lesson/:id', { user: U.teacher, params: { id: L1.id } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.lesson.parts, ['listen', 'read', 'speak', 'write']); assert.equal(r.body.lesson.listen.items[0].answer, undefined); assert.equal(r.body.lesson.picture.scene, 'classroom');
    const ck = await call(e.routes, 'POST /api/spoken/check', { user: U.teacher, body: { itemId: L1.id + '-K1', answer: courses['T-F'].units[0].lessons[0].listen.items[0].answer } }); assert.equal(ck.body.result.correct, true, 'a Tune In question is checked like any other'); }
  // a teacher records Read Out (5 s is enough) and Talk Time; filed under the lesson part, logged
  { const e = boot({ courses, answers: [STAFF, T_OPEN] });
    const r = await call(e.routes, 'POST /api/spoken/voice', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, part: 'read', seconds: 8, mime: 'audio/webm', audio } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    const ins = e.log.find(q => /INSERT INTO se_voice \(/.test(q.text)); assert.ok(ins.vals.includes(L1.id + '#read')); assert.ok(ins.vals.includes('waiting')); assert.ok(String(ins.vals.find(v => /^Read Out:/.test(String(v))) || '').length > 0);
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, part: 'speak', seconds: 8, mime: 'audio/webm', audio } })).code, 400, 'Talk Time needs the usual length');
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.teacher, body: { learner: 'T:s1', lessonId: L2.id, part: 'speak', seconds: 30, mime: 'audio/webm', audio } })).code, 400, 'a lesson without that part');
    assert.equal((await call(e.routes, 'POST /api/spoken/voice', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, part: 'speak', seconds: 30, mime: 'audio/webm', audio } })).code, 200); }
  // Read Out as practice only: saved as done, nobody else is asked to listen
  { const e = boot({ courses, answers: [STAFF, [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen: true, onlyReviewed: false, readAloudReview: false }) }]]] });
    await call(e.routes, 'POST /api/spoken/voice', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, part: 'read', seconds: 8, mime: 'audio/webm', audio } });
    assert.ok(e.log.find(q => /INSERT INTO se_voice \(/.test(q.text)).vals.includes('marked')); }
  // a passed quiz finishes the lesson only once Talk Time is sent (speakToComplete, on by default)
  { const right = {}; for (const it of S.lessonItems(L1)) right[it.id] = it.type === 'pick' || it.type === 'truefalse' ? it.answer : it.type === 'match' ? it.pairs.map(p => p[1]) : it.type === 'order' ? it.answers[0].split(' ') : (it.answers || [it.answer])[0];
    let e = boot({ courses, answers: [STAFF, T_OPEN] });
    let r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, answers: right } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.equal(r.body.card.quizPassed, true); assert.equal(r.body.card.needSpeak, true); assert.equal(r.body.card.passed, false, 'not done without Talk Time');
    e = boot({ courses, answers: [STAFF, T_OPEN, [/FROM se_voice WHERE learner_id = \? AND unit_id = \? LIMIT 1/, [{ id: 'svn_1' }]]] });
    r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, answers: right } });
    assert.equal(r.body.card.passed, true, 'done once Talk Time was sent'); assert.equal(r.body.card.needSpeak, false);
    e = boot({ courses, answers: [STAFF, [/SELECT k, v FROM se_settings/, [{ k: 'settings', v: JSON.stringify({ teachersOpen: true, onlyReviewed: false, speakToComplete: false }) }]]] });
    r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, answers: right } });
    assert.equal(r.body.card.passed, true, 'the school can switch the rule off');
    e = boot({ courses, answers: [STAFF, T_OPEN] });
    await call(e.routes, 'POST /api/spoken/voice', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, part: 'speak', seconds: 30, mime: 'audio/webm', audio } });
    assert.ok(e.log.some(q => /UPDATE se_progress SET completed = 1/.test(q.text)), 'sending Talk Time later finishes a passed lesson'); }
  // Pen It Down: too short refused, a good answer saved, one at a time, "Log in as" cannot send
  { const e = boot({ courses, answers: [STAFF, T_OPEN] });
    assert.equal((await call(e.routes, 'POST /api/spoken/writing', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, text: 'Hello all.' } })).code, 400);
    const r = await call(e.routes, 'POST /api/spoken/writing', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, text: 'Good morning, dear students. Welcome back.' } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(e.log.some(q => /INSERT INTO se_writing/.test(q.text)));
    assert.equal((await call(e.routes, 'POST /api/spoken/writing', { user: U.imp, body: { learner: 'T:s1', lessonId: L1.id, text: 'Good morning, dear students. Welcome back.' } })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/spoken/writing', { user: U.teacher, body: { learner: 'T:s1', lessonId: L2.id, text: 'Good morning, dear students. Welcome back.' } })).code, 400, 'no Pen It Down part'); }
  { const e = boot({ courses, answers: [STAFF, T_OPEN, [/FROM se_writing WHERE learner_id = \? AND lesson_id = \? ORDER BY/, [{ id: 'swr_1', status: 'waiting' }]]] });
    assert.equal((await call(e.routes, 'POST /api/spoken/writing', { user: U.teacher, body: { learner: 'T:s1', lessonId: L1.id, text: 'Good morning, dear students. Welcome back.' } })).code, 400, 'already with the mentor'); }
  // the mentor: the Principal approves or sends back with a comment; nobody checks their own; the queue shows it
  const W = (extra) => [/FROM se_writing WHERE id/, [Object.assign({ id: 'swr_1', learner_id: 'T:s1', lesson_id: L1.id, course: 'T-F', task: 'Write a greeting.', body: 'Good morning all of you.', words: 5, status: 'waiting', created_at: '2026-12-14 10:00:00' }, extra || {})]];
  { const e = boot({ courses, answers: [STAFF, T_OPEN, W()], staff: { id: 'p1' } });
    assert.equal((await call(e.routes, 'POST /api/spoken/writing/:id/mark', { user: U.principal, params: { id: 'swr_1' }, body: { approve: false, comment: '' } })).code, 400, 'sending back needs a comment');
    const r = await call(e.routes, 'POST /api/spoken/writing/:id/mark', { user: U.principal, params: { id: 'swr_1' }, body: { approve: true, comment: 'Well written.' } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.ok(e.log.some(q => /UPDATE se_writing SET status/.test(q.text) && q.vals.includes('approved'))); }
  { const e = boot({ courses, answers: [STAFF, T_OPEN, W()], staff: { id: 's1' } });
    assert.equal((await call(e.routes, 'POST /api/spoken/writing/:id/mark', { user: U.teacher, params: { id: 'swr_1' }, body: { approve: true } })).code, 403, 'a teacher never checks their own writing'); }
  { const e = boot({ courses, answers: [STAFF, T_OPEN, [/FROM se_writing WHERE status = 'waiting'/, W()[1]]], staff: { id: 'p1' } });
    const q = await call(e.routes, 'GET /api/spoken/writing/queue', { user: U.principal }); assert.equal(q.code, 200); assert.equal(q.body.rows.length, 1); assert.equal(q.body.rows[0].learner.key, 'T:s1'); }
  // the learner sees each part's state and the comment
  { const e = boot({ courses, answers: [STAFF, T_OPEN, [/FROM se_progress WHERE learner_id = \? AND lesson_id/, [{ completed: 1 }]],
      [/FROM se_voice WHERE learner_id = \? AND unit_id LIKE/, [{ id: 'svn_r', unit_id: L1.id + '#read', status: 'marked' }, { id: 'svn_s', unit_id: L1.id + '#speak', status: 'returned', comment: 'Slower, please.' }]],
      [/FROM se_writing WHERE learner_id = \? ORDER BY/, [{ id: 'swr_1', lesson_id: L1.id, status: 'approved', words: 6 }]], W({ status: 'approved' })] });
    const r = await call(e.routes, 'GET /api/spoken/lesson/:id/parts', { user: U.teacher, params: { id: L1.id }, query: { learner: 'T:s1' } }); assert.equal(r.code, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.state, { listen: 'approved', read: 'approved', speak: 'returned', write: 'approved', all: 'returned' }); assert.equal(r.body.speak.comment, 'Slower, please.'); assert.equal(r.body.minWords, 5); }
  // approval before the next lesson (school setting): lesson 2 waits until every part of lesson 1 is approved
  { const e = boot({ courses, answers: [STAFF, T_WAIT, [/FROM se_progress WHERE learner_id = \? AND lesson_id/, [{ completed: 1 }]], [/FROM se_voice WHERE learner_id = \? AND unit_id LIKE/, [{ id: 'svn_r', unit_id: L1.id + '#read', status: 'waiting' }]]] });
    const r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.teacher, body: { learner: 'T:s1', lessonId: L2.id, answers: {} } }); assert.equal(r.code, 409); assert.equal(r.body.code, 'WAIT_APPROVAL'); }
  { const e = boot({ courses, answers: [STAFF, T_OPEN] });
    const r = await call(e.routes, 'POST /api/spoken/attempt', { user: U.teacher, body: { learner: 'T:s1', lessonId: L2.id, answers: {} } }); assert.notEqual(r.code, 409, 'off by default: nobody waits'); }
});

test('wiring: server, menu, permissions, view switching, teacher portal and the screen file', () => {
  const server = read('server.js');
  assert.ok(/import \* as spokenAddon from '\.\/addons\/spoken-english\.js'/.test(server));
  assert.ok(/spokenAddon\.ADDON\]/.test(server) || /spokenAddon\.ADDON,/.test(server)); assert.ok(/spokenAddon\.installRoutes\(app/.test(server));
  assert.deepEqual(S.ADDON.scripts, ['95-spoken-english-ui.js', '96-spoken-english-media.js', '97-spoken-english-voice.js']); assert.equal(S.ADDON.id, 'spoken'); assert.equal(S.ADDON.moduleKey, 'spoken_english');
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
  const media = read('public/modules/96-spoken-english-media.js'); new Function(media);
  assert.ok(html.includes('src="modules/96-spoken-english-media.js"')); assert.ok(html.indexOf('96-spoken-english-media.js') > html.indexOf('95-spoken-english-ui.js'), 'the media file loads after the screens');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(media), 'pictures and guides are drawn here: no outside services'); assert.ok(media.includes('/api/spoken/writing') && media.includes("part: R.part"), 'parts send to the server');
  assert.ok(ui.includes('SE._h') && ui.includes('SEM.partStep') && ui.includes('SEM.writingQueue'), 'the screens use the media file');
  assert.ok(ui.includes('window.initSpokenView')); assert.ok(!/extra FROM staff[^`]*ORDER BY/.test(read('addons/spoken-english.js')), 'never sort staff rows (with their photo) in MySQL'); assert.ok(!/window\.currentUser/.test(ui), 'currentUser is a top-level let, never on window'); assert.ok(ui.includes('SEV.play') && media.includes('SEV.play') && !/speechSynthesis/.test(ui + media), 'all reading aloud goes through the voice file'); assert.ok(/MediaRecorder/.test(ui) && ui.includes('/api/spoken/voice') && ui.includes('/api/spoken/consent'), 'voice-note screens'); assert.ok(ui.includes('SE.report') && ui.includes('window.seAdmissionsCard'), 'parent report and admissions page'); assert.ok(read('public/modules/94b-admissions-retention-ui.js').includes('window.seAdmissionsCard')); assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(ui), 'no outside services');
});

done('Spoken English' + (routeFails ? ' (route tests failed)' : ''));
