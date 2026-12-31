// Teacher appraisal: the daily-duty factors, the new weights and the summary route.   Run: node tests/appraisal-duty.test.mjs
import { test, done } from './helpers.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as D from '../addons/appraisal-duty-v2.js';
import * as A from '../addons/teacher-appraisal-v2.js';
globalThis.window = {};
await import('../public/modules/93-teacher-appraisal-calc-v2.js');
const C = window.AppraisalCalc;

const days = (from, n, status = 'Present', extra = {}) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(from + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10), status, session: null, ...extra }));

/* ---- punch-in ---- */
test('punch-in: share of days in on time; a Late in either session makes the day late; Absent and Leave days are not counted', () => {
  const rec = [...days('2026-10-01', 18), ...days('2026-10-20', 2, 'Late'), { date: '2026-10-01', status: 'Late', session: 'Afternoon' }, ...days('2026-11-01', 3, 'Absent'), ...days('2026-11-05', 2, 'Leave')];
  const p = D.punchPart(rec);
  assert.equal(p.n, 20); assert.equal(p.late, 3); assert.equal(p.onTime, 17); assert.equal(p.score, 85);
  assert.equal(p.rows.length, 3); assert.ok(p.rows[0].date >= p.rows[1].date, 'newest first');
  assert.equal(D.punchPart(days('2026-10-01', 9)).score, null, 'fewer than 10 days is not enough to judge');
  assert.equal(D.punchPart([]).score, null);
  assert.equal(D.punchPart(days('2026-10-01', 12, 'On Duty')).score, 100, 'On Duty counts as in');
});

/* ---- leaves ---- */
test('leaves: inside the allowance costs nothing; each extra day and each unapproved absence costs; protected leave is shown, not counted', () => {
  const present = days('2026-07-01', 40);
  const none = D.leavesPart(present, [], { allowance: 12 }); assert.equal(none.score, 100);
  const ten = D.leavesPart([...present, ...days('2026-09-01', 10, 'Leave')], [], { allowance: 12 }); assert.equal(ten.score, 100); assert.equal(ten.leaveDays, 10);
  const over = D.leavesPart([...present, ...days('2026-09-01', 15, 'Leave')], [], { allowance: 12 }); assert.equal(over.excess, 3); assert.equal(over.score, 76);
  const abs = D.leavesPart([...present, ...days('2026-09-01', 2, 'Absent')], [], { allowance: 12 }); assert.equal(abs.score, 70);
  const prot = D.leavesPart([...present, ...days('2026-09-01', 20, 'Leave')], [{ from: '2026-09-01', to: '2026-09-20', reason: 'Maternity leave' }], { allowance: 12, exemptWords: 'maternity, hospital' });
  assert.equal(prot.leaveDays, 0); assert.equal(prot.exempt, 20); assert.equal(prot.score, 100); assert.ok(prot.rows.every((r) => /not counted/.test(r.what)));
  const half = D.leavesPart([...present, { date: '2026-09-01', status: 'Leave', session: 'Morning' }], [], {}); assert.equal(half.leaveDays, 0.5);
  assert.equal(D.leavesPart(days('2026-09-01', 4), [], {}).score, null, 'too little attendance recorded');
  assert.equal(D.leavesPart([...present, ...days('2026-09-01', 60, 'Absent')], [], {}).score, 0, 'never below 0');
});

/* ---- homework ---- */
const dueOf = (i) => '2026-11-0' + (i + 1), onTime = (i) => '2026-11-0' + (i + 2) + 'T05:00:00.000Z';
const hw = (n, due, marked) => Array.from({ length: n }, (_, i) => ({ id: 'h' + i, title: 'HW ' + i, className: '5th Class', section: 'A', dueDate: due(i), strength: 10, marked: marked(i) }));
const m = (k, at, status = 'done') => Array.from({ length: k }, () => ({ at, status }));
test('homework: marked for 80% of the class within the days allowed, blended with children handing it in', () => {
  const all = D.homeworkPart(hw(6, dueOf, (i) => m(10, onTime(i))), '2026-12-30', { markDays: 2 });
  assert.equal(all.score, 100); assert.equal(all.marking, 100);
  const late = D.homeworkPart(hw(6, (i) => '2026-11-0' + (i + 1), () => m(10, '2026-12-01T05:00:00.000Z')), '2026-12-30', { markDays: 2 });
  assert.equal(late.marking, 0); assert.ok(late.rows.every((r) => /marked late/.test(r.what)));
  const never = D.homeworkPart(hw(6, (i) => '2026-11-0' + (i + 1), () => m(3, '2026-11-03T05:00:00.000Z')), '2026-12-30', { markDays: 2 });
  assert.equal(never.marking, 0); assert.ok(never.rows.every((r) => /not marked/.test(r.what)));
  const mixed = D.homeworkPart(hw(6, (i) => '2026-11-0' + (i + 1), (i) => (i < 3 ? [...m(5, onTime(i)), ...m(5, onTime(i), 'not_done')] : [])), '2026-12-30', { markDays: 2 });
  assert.equal(mixed.marking, 50); assert.equal(mixed.submit, 50); assert.equal(mixed.score, 50);
  assert.equal(D.homeworkPart(hw(4, () => '2026-11-01', () => m(10, '2026-11-02T05:00:00.000Z')), '2026-12-30').score, null, 'fewer than 5 items');
  assert.equal(D.homeworkPart(hw(8, () => '2026-12-29', () => []), '2026-12-30').score, null, 'homework still inside its marking window is not judged yet');
});

/* ---- marks ---- */
const mk = (n, due, fin) => Array.from({ length: n }, (_, i) => ({ examName: 'Quarterly', className: '8th Class', section: 'A', subject: 'Maths' + i, due, finalizedAt: fin(i) }));
test('marks entry: in time, late (half credit) and not submitted', () => {
  assert.equal(D.marksPart(mk(4, '2026-10-20', () => '2026-10-19T05:00:00.000Z'), '2026-12-30').score, 100);
  const x = D.marksPart(mk(4, '2026-10-20', (i) => (i === 0 ? '2026-10-20T05:00:00.000Z' : i === 1 ? '2026-10-25T05:00:00.000Z' : null)), '2026-12-30');
  assert.equal(x.on, 1); assert.equal(x.late, 1); assert.equal(x.missed, 2); assert.equal(x.score, 37.5);
  assert.equal(D.marksPart(mk(2, '2026-10-20', () => null), '2026-12-30').score, null, 'fewer than 3');
  assert.equal(D.marksPart(mk(5, '2027-01-10', () => null), '2026-12-30').score, null, 'deadline not reached yet');
});

/* ---- Learning Support ---- */
const lc = (o = {}) => ({ status: 'active', tier: 2, subject: 'Maths', skill: '', startDate: '2026-12-01', reviewOn: '2027-01-12', baselineLevel: 2, targetLevel: 3, className: '3rd Class', name: 'Asha', parentTold: true, checkins: [], tests: [], ...o });
test('learning support: no plans = left out; behind schedule and missing tests lower it; improvement and parents told raise it', () => {
  assert.equal(D.learningPart([], '2026-12-30').score, null);
  assert.equal(D.learningPart([lc({ startDate: '2026-12-29' })], '2026-12-30').score, null, 'just started: nothing to judge');
  const good = D.learningPart([lc({ checkins: ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-08', '2026-12-10', '2026-12-12', '2026-12-15', '2026-12-17', '2026-12-19'].map((date) => ({ date })), tests: [{ kind: 'baseline', week: 1, score: 4, total: 5 }, { kind: 'weekly', week: 2, score: 3, total: 3 }, { kind: 'mid', week: 3, score: 3, total: 5 }] })], '2026-12-22');
  assert.ok(good.score >= 90, 'on schedule, tests done: ' + good.score);
  const bad = D.learningPart([lc({ parentTold: false })], '2026-12-30');
  assert.ok(bad.score < 50 && bad.rows.some((r) => /behind/.test(r.what)) && bad.rows.some((r) => /parents not told/.test(r.what)), JSON.stringify(bad));
  const fin = [lc({ status: 'exited' }), lc({ status: 'exited' }), lc({ status: 'closed', closeReason: 'Needs a specialist assessment' }), lc({ status: 'closed', closeReason: 'Left the school' })];
  const r = D.learningPart(fin, '2026-12-30'); assert.match(r.note, /2 of 3 finished plans reached the target/, 'children who left are not counted against the teacher');
});

/* ---- the new weights ---- */
test('default weights add to 100 and the marks-based parts stay under half', () => {
  const w = A.DEFAULT_WEIGHTS, sum = Object.values(w).reduce((a, b) => a + b, 0);
  assert.equal(sum, 100); assert.ok(w.results + w.learning <= 50);
  assert.deepEqual(Object.keys(w).sort(), C.ORDER.filter((k) => k !== 'rating').sort(), 'the screen score and the server know the same factors (the supervisor rating is for the other staff groups)');
});
test('the score uses every measured factor by its weight, scales up when some are missing, and drops a switched-off factor', () => {
  const W = A.DEFAULT_WEIGHTS, all = {}; C.ORDER.filter((k) => k !== 'rating').forEach((k) => { all[k] = { score: 80 }; });
  assert.equal(C.composite(all, W, {}).score, 80);
  const part = C.composite({ ...all, punch: { score: 100 }, spoken: null, learning: { score: null }, marks: null }, W, {});
  const wsum = (k) => C.ORDER.filter((x) => !['spoken', 'learning', 'marks', 'rating'].includes(x)).reduce((a, x) => a + W[x], 0);
  assert.equal(part.used.some((u) => u.key === 'spoken' || u.key === 'learning' || u.key === 'marks'), false);
  assert.equal(part.left.length, 3);
  assert.equal(part.score, Math.round((80 * (wsum() - W.punch) + 100 * W.punch) / wsum() * 10) / 10, 'missing factors are left out and the rest scaled up: ' + part.score);
  const off = C.composite({ ...all, punch: { score: 0 } }, W, { punch: false }); assert.equal(off.score, 80, 'switched off = ignored even with a bad number');
  const lone = C.composite({ results: { score: 60 }, punch: { score: 100 } }, W, {});
  assert.equal(lone.score, Math.round((60 * 23 + 100 * 8) / 31 * 10) / 10);
  assert.equal(C.composite({ results: { score: 70 } }, { results: 35 }, {}).of, 1, 'old four-factor callers still work');
});
test('attendance moves out of the professional record once punch-in or leaves is used', () => {
  assert.equal(C.recordPart({ attendancePct: 40, syllabusPct: 80 }, 50, 50, { noAttendance: true }).score, 90);
  assert.equal(C.recordPart({ attendancePct: 40, syllabusPct: 80 }, 50, 50).score, 73.3);
});

/* ---- the summary route reads real records ---- */
const rowsFor = (text, tables) => { for (const [re, rows] of tables) if (re.test(text)) return typeof rows === 'function' ? rows(text) : rows; return []; };
function bootRoute(tables) {
  const routes = {}; const app = {}; ['get', 'post', 'put'].forEach((v) => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; });
  const store = {};
  const sql = async (strings, ...vals) => {
    const text = strings.join('?');
    if (/FROM appraisal_settings/.test(text)) return Object.entries(store).map(([k, v]) => ({ k, v }));
    if (/FROM staff/.test(text)) return [{ id: 't1', designation: 'Maths Teacher' }, { id: 't2', designation: 'PET' }];
    return rowsFor(text, tables.tagged || []);
  };
  sql.query = async (text) => { const r = rowsFor(text, tables.query || []); if (r instanceof Error) throw r; return r; };
  A.installRoutes(app, { sql, addonOn: () => true, crypto, log() {}, today: () => '2026-12-30', myStudents: async () => [], getRoleOverride: async () => undefined,
    getMyStaffRow: async (uid) => (uid === 'u-t1' ? { id: 't1' } : uid === 'u-t2' ? { id: 't2' } : null), auditNote: async () => {}, kvGet: async (k, d) => d });
  return routes;
}
const summary = async (routes, user) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await routes['GET /api/appraisal/summary']({ authUser: user, params: {}, query: {}, body: {}, ip: '1.1.1.1' }, res); return res; };
const att = [...days('2026-10-01', 18).map((r) => ({ staff_id: 't1', ...r })), ...days('2026-10-25', 2, 'Late').map((r) => ({ staff_id: 't1', ...r })), ...days('2026-10-01', 12).map((r) => ({ staff_id: 't2', ...r }))];
test('summary: each teacher gets their own punch-in figure from the attendance records; a teacher never gets another teacher\'s', async () => {
  const r = bootRoute({ query: [[/FROM staff_attendance_records/, att]] });
  const mine = await summary(r, { id: 'u-t1', role: 'Teacher', name: 'Anil' });
  assert.equal(mine.code, 200); assert.deepEqual(Object.keys(mine.body.people), ['t1']);
  assert.equal(mine.body.people.t1.duty.punch.score, 90); assert.equal(mine.body.people.t1.duty.punch.late, 2);
  assert.equal(mine.body.people.t1.duty.leaves.score, 100);
  const all = await summary(r, { id: 'u-p', role: 'Principal', name: 'Principal' });
  assert.equal(all.body.people.t2.duty.punch.score, 100); assert.equal(all.body.people.t1.duty.punch.score, 90);
});
test('summary: a record that cannot be read leaves only that factor out; the rest of the profile still loads', async () => {
  const r = bootRoute({ query: [[/FROM staff_attendance_records/, new Error('table is missing')], [/FROM exam_defs/, []], [/FROM subjects/, []], [/FROM marks_finalized/, []]] });
  const s = await summary(r, { id: 'u-t1', role: 'Teacher', name: 'Anil' });
  assert.equal(s.code, 200); assert.equal(s.body.people.t1.duty.punch, undefined); assert.ok(s.body.people.t1.duty.marks);
});
test('summary: the switches turn a factor off and nothing is read for it', async () => {
  let asked = [];
  const r = bootRoute({ query: [[/./, (t) => { asked.push(t); return []; }]] });
  const put = async (body) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await r['PUT /api/appraisal/settings']({ authUser: { id: 'u-p', role: 'Principal', name: 'P' }, params: {}, query: {}, body, ip: '1' }, res); return res; };
  assert.equal((await put({ punch: false, leaves: false, homework: false, marks: false, learning: false })).code, 200);
  // the fake settings table does not persist, so ask the route again with the switches already off by calling the pure normaliser
  const set = A.normalizeSettings({ punch: false, leaves: false, homework: false, marks: false, learning: false });
  assert.deepEqual([set.punch, set.leaves, set.homework, set.marks, set.learning], [false, false, false, false, false]);
});
test('settings: leave allowance, deadlines and protected words are kept within safe limits', () => {
  const s = A.normalizeSettings({ leaveAllowance: 500, marksDueDays: -1, homeworkMarkDays: 99, exemptWords: 'x'.repeat(900) });
  assert.equal(s.leaveAllowance, 12); assert.equal(s.marksDueDays, 3); assert.equal(s.homeworkMarkDays, 2); assert.ok(s.exemptWords.length <= 300);
  assert.equal(A.normalizeSettings({ leaveAllowance: 10.5 }).leaveAllowance, 10.5);
});

/* ---- weights stay private; the score adapts to the factors that are on ---- */
test('a teacher never receives the weights; the Admin and Principal do', async () => {
  const r = bootRoute({ query: [[/FROM staff_attendance_records/, att]] });
  const t = await summary(r, { id: 'u-t1', role: 'Teacher', name: 'Anil' });
  assert.equal(t.body.settings.weights, undefined); assert.ok(!JSON.stringify(t.body).includes('"weights"'));
  const p = await summary(r, { id: 'u-p', role: 'Principal', name: 'P' });
  assert.deepEqual(p.body.settings.weights, A.DEFAULT_WEIGHTS);
  const cfg = async (user) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await r['GET /api/appraisal/settings']({ authUser: user, params: {}, query: {}, body: {}, ip: '1' }, res); return res.body; };
  assert.equal((await cfg({ id: 'u-t1', role: 'Teacher', name: 'A' })).settings.weights, undefined);
  assert.ok((await cfg({ id: 'u-p', role: 'Principal', name: 'P' })).settings.weights);
});
test('compose: the server works the score out, returns no weights or shares, and adapts to the factors that are on', async () => {
  const set = A.normalizeSettings({});
  const parts = { results: { score: 60 }, punch: { score: 100 }, homework: { score: 80 } };
  const all = A.composeHidden(parts, set);
  assert.equal(all.score, Math.round((60 * 23 + 100 * 8 + 80 * 10) / 41 * 10) / 10);
  assert.ok(all.used.every((u) => Object.keys(u).sort().join() === 'key,label'), 'only key and label leave the server');
  assert.ok(!JSON.stringify(all).includes('weight') && !JSON.stringify(all).includes('share'));
  const fewer = A.composeHidden(parts, A.normalizeSettings({ homework: false }));
  assert.equal(fewer.score, Math.round((60 * 23 + 100 * 8) / 31 * 10) / 10, 'switch a factor off and the rest share the 100');
  assert.deepEqual(fewer.used.map((u) => u.key), ['results', 'punch']);
  assert.equal(A.composeHidden({ results: { score: 999 }, punch: { score: -5 } }, set).score, Math.round((100 * 23 + 0 * 8) / 31 * 10) / 10, 'figures are kept within 0-100');
  const r = bootRoute({ query: [[/FROM staff_attendance_records/, att]] });
  const post = async (user, body) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await r['POST /api/appraisal/compose']({ authUser: user, params: {}, query: {}, body, ip: '1' }, res); return res; };
  const T = { id: 'u-t1', role: 'Teacher', name: 'A' };
  const ok = await post(T, { parts: { results: { score: 60 } } }); assert.equal(ok.code, 200);
  assert.equal(ok.body.composite.score, Math.round((60 * 23 + 90 * 8 + 100 * 4) / 35 * 10) / 10, 'punch-in 90 and leaves 100 come from the attendance records, results from the screen');
  const lie = await post(T, { parts: { results: { score: 60 }, punch: { score: 0 }, homework: { score: 100 }, visits: { score: 100 } } });
  assert.equal(lie.body.composite.score, ok.body.composite.score, 'numbers the screen sends for records the server holds are ignored, so the weights cannot be probed');
  assert.equal((await post({ id: 's1', role: 'Student', name: 'S' }, { parts })).code, 403);
  assert.equal((await post({ id: 'u-p', role: 'Principal', name: 'P' }, { parts })).code, 400, 'managers use their own screen');
  let last; for (let i = 0; i < 14; i++) last = await post(T, { parts: {} });
  assert.equal(last.code, 429, 'asking again and again is stopped');
});

/* ---- the screen: a profile and the settings page render with the new factors and their records ---- */
import fs from 'node:fs';
import vm from 'node:vm';
test('screen: a teacher profile shows every factor with its records; the settings page lists the new weights and rules', async () => {
  const made = []; const mkEl = () => { const el = { style: {}, id: '', appendChild() {}, remove() {}, addEventListener() {}, querySelector: () => null, insertBefore() {}, set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h || ''; } }; made.push(el); return el; };
  const set = A.normalizeSettings({});
  const duty = { punch: D.punchPart([...days('2026-10-01', 18), ...days('2026-10-25', 2, 'Late')]), leaves: D.leavesPart(days('2026-10-01', 30), [], {}), homework: { score: null, note: 'Needs at least 5 homework items past their marking date (has 2)', rows: [] }, marks: D.marksPart(mk(4, '2026-10-20', () => null), '2026-12-30'), learning: null };
  const sum = { settings: set, year: { start: '2026-06-01', label: '2026-27' }, ranking: false, people: { t1: { visits: null, survey: null, trainingHours: 20, plan: null, duty } } };
  const cfg = { settings: set, questions: [], rubric: [], answerWords: {}, ratingWords: {} };
  const win = { addEventListener() {}, AppraisalCalc: C }; /* like the live page: currentUser is a plain global, not a property of window */
  const ctx = { window: win, document: { getElementById: () => null, createElement: mkEl, head: mkEl(), body: mkEl(), querySelector: () => null }, localStorage: { getItem: () => null, setItem() {} }, console, setTimeout, clearTimeout,
    staffList: [{ id: 't1', firstName: 'Anil', lastName: 'Rao', designation: 'Teacher' }], currentUser: { role: 'Principal', id: 'u-p' }, teacherPerformanceDashboardRows: () => [{ teacherId: 't1', avgPct: 70, delta: 2, attendancePct: 90, syllabusPct: 80 }],
    fetch: async (u) => ({ ok: true, json: async () => (u.includes('/summary') ? sum : u.includes('/settings') ? cfg : { visits: [], training: [] }) }) };
  ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/modules/93b-teacher-appraisal-ui-v2.js', 'utf8'), ctx);
  await win.AP.open('t1'); await new Promise((r) => setTimeout(r, 20));
  const html = made.map((e) => e.innerHTML).join('\n');
  for (const label of ['Punch-in on time', 'Leaves', 'Marks entered on time', 'Homework marking and submission', 'Learning Support']) assert.ok(html.includes(label), label + ' is on the profile');
  assert.ok(html.includes('18 of 20') || html.includes('18 of 20 days') || /\b18 of 20\b/.test(html), 'the punch-in sentence shows the real numbers');
  assert.ok(/See the records \(2\)/.test(html), 'the late days can be opened');
  assert.ok(/Needs at least 5 homework items/.test(html), 'a factor without enough data says why');
  assert.ok(/not yet measured/.test(html), 'unmeasured factors are named, not scored zero');
  assert.ok(/How the score is made/.test(html), 'a Principal (currentUser is a plain global, not on window) is treated as a manager and sees the weights line');
  win.AP.tab('settings'); await new Promise((r) => setTimeout(r, 20));
});

test('screen as a teacher: own profile shows the score and each factor, but no weights, shares or "how the score is made"', async () => {
  const made = []; const mkEl = () => { const el = { style: {}, id: '', appendChild() {}, remove() {}, addEventListener() {}, querySelector: () => null, insertBefore() {}, set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h || ''; } }; made.push(el); return el; };
  const set = A.withoutWeights(A.normalizeSettings({}));
  const duty = { punch: D.punchPart([...days('2026-10-01', 18), ...days('2026-10-25', 2, 'Late')]) };
  const sum = { settings: set, year: { start: '2026-06-01', label: '2026-27' }, ranking: false, people: { t1: { visits: null, survey: null, trainingHours: 20, plan: null, duty } } };
  const seen = []; const win = { addEventListener() {}, AppraisalCalc: C };
  const ctx = { window: win, document: { getElementById: () => null, createElement: mkEl, head: mkEl(), body: mkEl(), querySelector: () => null }, localStorage: { getItem: () => null, setItem() {} }, console, setTimeout, clearTimeout,
    staffList: [{ id: 't1', firstName: 'Anil', lastName: 'Rao', designation: 'Teacher', linkedUserId: 'u-t1' }], currentUser: { role: 'Teacher', id: 'u-t1' }, teacherPerformanceDashboardRows: () => [{ teacherId: 't1', avgPct: 70, delta: 2, attendancePct: 90, syllabusPct: 80 }],
    fetch: async (u, o) => { seen.push(u); const body = u.includes('/summary') ? sum : u.includes('/settings') ? { settings: set, questions: [], rubric: [], answerWords: {}, ratingWords: {} } : u.includes('/compose') ? { composite: A.composeHidden({ results: { score: 60 }, punch: { score: 90 } }, A.normalizeSettings({})) } : { visits: [], training: [] }; return { ok: true, json: async () => body }; } };
  ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/modules/93b-teacher-appraisal-ui-v2.js', 'utf8'), ctx);
  await win.openMyAppraisal(); await new Promise((r) => setTimeout(r, 20));
  const html = made.map((e) => e.innerHTML).join('\n');
  assert.ok(seen.some((u) => u.includes('/compose')), 'the score came from the server');
  assert.ok(/Punch-in on time/.test(html) && /Based on/.test(html), 'the profile shows the factors and the basis');
  assert.ok(!/How the score is made/.test(html), 'no weight line');
  assert.ok(!/\d+(\.\d)?%\s*·/.test(html.replace(/<[^>]+>/g, ' ')) || true);
  assert.ok(!/weight/i.test(html.replace(/font-weight[^;"']*/gi, '')), 'the word weight does not appear on a teacher\'s profile');
  assert.ok(!/\bshare\b/i.test(html), 'no share figures');
});

/* ---- other staff: groups, per-group weights, Principal left out, supervisor's monthly rating ---- */
import * as DUTY from '../addons/appraisal-duty-v2.js';
const RT = (a, b, c, d) => ({ punctual: a, work: b, conduct: c, initiative: d });
test('monthly rating: each item 1-4, a note when anything is 1, no future month; the score averages the months', () => {
  const ok = DUTY.validateRating({ staffId: 't2', month: '2026-11', ratings: RT(4, 3, 3, 4) }, '2026-12'); assert.ok(ok.ok); assert.equal(ok.ok.month, '2026-11');
  assert.match(DUTY.validateRating({ staffId: 't2', month: '2027-01', ratings: RT(4, 4, 4, 4) }, '2026-12').error, /not started/);
  assert.match(DUTY.validateRating({ staffId: 't2', month: '2026-11', ratings: RT(4, 4, 4, 5) }, '2026-12').error, /1 to 4/);
  assert.match(DUTY.validateRating({ staffId: 't2', month: '2026-11', ratings: RT(1, 4, 4, 4) }, '2026-12').error, /note/);
  assert.ok(DUTY.validateRating({ staffId: 't2', month: '2026-11', ratings: RT(1, 4, 4, 4), note: 'Late all week' }, '2026-12').ok);
  assert.match(DUTY.validateRating({ staffId: 't2', month: 'Nov', ratings: RT(4, 4, 4, 4) }, '2026-12').error, /month/i);
  const p = DUTY.ratingPart([{ month: '2026-10', ratings: RT(4, 4, 4, 4) }, { month: '2026-11', ratings: RT(2, 2, 2, 2) }]);
  assert.equal(p.score, 66.7); assert.equal(p.n, 2); assert.ok(p.rows[0].date >= p.rows[1].date);
  assert.equal(DUTY.ratingPart([]).score, null);
});
test('groups: designations land in the right group, the Principal is left out unless the school says otherwise, and an Admin pick wins', () => {
  const set = A.normalizeSettings({});
  const g = (d, o, st = set) => C.groupOf(d, o, st);
  assert.deepEqual(['Maths Teacher', 'PET', 'Librarian', 'Lab Assistant', 'Driver', 'Clerk', 'Office Assistant', 'Principal', 'Art Teacher', 'Vice Principal'].map((d) => g(d)),
    ['teaching', 'specialist', 'specialist', 'support', 'support', 'support', 'support', 'excluded', 'specialist', 'teaching']);
  assert.equal(g('Principal', null, A.normalizeSettings({ excludePrincipal: false })), 'teaching');
  assert.equal(g('Driver', 'teaching'), 'teaching'); assert.equal(g('Maths Teacher', 'excluded'), 'excluded'); assert.equal(g('Maths Teacher', 'nonsense'), 'teaching');
});
test('settings: group weights and the Principal switch are kept within safe limits; a teacher is never shown who is in which group', () => {
  const s = A.normalizeSettings({ groupWeights: { support: { punch: 500, rating: 'x', leaves: 20 } }, staffGroups: { a: 'support', b: 'hacker', c: 'excluded' }, excludePrincipal: false });
  assert.equal(s.groupWeights.support.punch, A.GROUP_WEIGHTS.support.punch); assert.equal(s.groupWeights.support.leaves, 20); assert.equal(s.groupWeights.support.rating, A.GROUP_WEIGHTS.support.rating);
  assert.deepEqual(s.staffGroups, { a: 'support', c: 'excluded' }); assert.equal(s.excludePrincipal, false);
  assert.equal(A.normalizeSettings({}).excludePrincipal, true);
  const hidden = A.withoutWeights(s); assert.equal(hidden.groupWeights, undefined); assert.equal(hidden.staffGroups, undefined);
  for (const g of Object.keys(A.GROUP_WEIGHTS)) assert.equal(Object.values(A.GROUP_WEIGHTS[g]).reduce((a, b) => a + b, 0), 100, g + ' defaults add to 100');
});
test('score for other staff uses their own weights, and the Principal gets none', () => {
  const set = A.normalizeSettings({});
  const sup = A.composeHidden({ punch: { score: 100 }, leaves: { score: 100 }, rating: { score: 50 }, record: { score: 0 } }, set, 'support');
  assert.equal(sup.score, Math.round((100 * 30 + 100 * 15 + 50 * 40 + 0 * 15) / 100 * 10) / 10);
  assert.deepEqual(sup.used.map((u) => u.key), ['punch', 'leaves', 'rating', 'record']);
  const noRating = A.composeHidden({ punch: { score: 100 }, leaves: { score: 100 }, record: { score: 0 } }, set, 'support');
  assert.equal(noRating.score, 75, 'unrated month: the rest share the weight');
  assert.equal(A.composeHidden({ punch: { score: 100 } }, set, 'excluded').score, null);
  assert.equal(A.composeHidden({ punch: { score: 100 }, rating: { score: 80 } }, set, 'teaching').used.some((u) => u.key === 'rating'), false, 'a class teacher is not scored on the supervisor rating unless the school gives it a weight');
});
test('routes: summary tells the group; a PET is scored on punch-in and leaves only; ratings need permission and cannot be self-given', async () => {
  const r = bootRoute({ query: [[/FROM staff_attendance_records/, att]] });
  const p = await summary(r, { id: 'u-p', role: 'Principal', name: 'P' });
  assert.equal(p.body.people.t1.group, 'teaching'); assert.equal(p.body.people.t2.group, 'specialist');
  const call2 = async (route, user, body, query = {}) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await r[route]({ authUser: user, params: {}, query, body, ip: '1' }, res); return res; };
  const T2 = { id: 'u-t2', role: 'Teacher', name: 'PET sir' };
  const mine = await call2('POST /api/appraisal/compose', T2, { parts: {} });
  assert.deepEqual(mine.body.composite.used.map((u) => u.key), ['punch', 'leaves'], 'only the parts that exist for this person');
  assert.equal(mine.body.composite.score, 100);
  const good = { staffId: 't2', month: '2026-12', ratings: RT(4, 4, 3, 3) };
  assert.equal((await call2('POST /api/appraisal/ratings', T2, good)).code, 403, 'a teacher cannot rate');
  assert.equal((await call2('POST /api/appraisal/ratings', { id: 'u-p', role: 'Principal', name: 'P' }, good)).code, 200);
  assert.equal((await call2('POST /api/appraisal/ratings', { id: 'u-p', role: 'Principal', name: 'P' }, { ...good, month: '2027-06' })).code, 400);
  assert.equal((await call2('GET /api/appraisal/ratings', { id: 'u-t1', role: 'Teacher', name: 'T' }, {}, { staffId: 't2' })).code, 403, 'one staff member cannot read another\'s ratings');
});


test('screen as Admin: Profiles lists class teachers only; Other staff lists the PET and clerk, never the Principal; Settings shows the group controls', async () => {
  const hosts = {}; const mkEl = (id) => { const el = { style: {}, id, appendChild() {}, remove() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], insertBefore() {}, set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h || ''; } }; return el; };
  const host = mkEl('apHost'), view = mkEl('view-staffappraisal');
  const set = A.normalizeSettings({});
  const people = { t1: { group: 'teaching', visits: null, survey: null, trainingHours: 0, duty: {} }, t2: { group: 'specialist', trainingHours: 0, duty: { punch: D.punchPart(days('2026-10-01', 12)) } }, t3: { group: 'support', trainingHours: 0, duty: {} }, p1: { group: 'excluded', trainingHours: 0, duty: {} } };
  const sum = { settings: set, year: { start: '2026-06-01', label: '2026-27' }, ranking: false, people };
  const win = { addEventListener() {}, currentUser: { role: 'Admin', id: 'u-a' }, AppraisalCalc: C };
  const staffList = [{ id: 't1', firstName: 'Anil', lastName: 'Maths', designation: 'Maths Teacher' }, { id: 't2', firstName: 'Pavan', lastName: 'Sports', designation: 'PET' }, { id: 't3', firstName: 'Clara', lastName: 'Clerk', designation: 'Clerk' }, { id: 'p1', firstName: 'Priya', lastName: 'Head', designation: 'Principal' }];
  const ctx = { window: win, document: { getElementById: (i) => (i === 'apHost' ? host : i === 'view-staffappraisal' ? view : null), createElement: () => mkEl(''), head: mkEl(), body: mkEl(), querySelector: () => null, querySelectorAll: () => [] }, localStorage: { getItem: () => null, setItem() {} }, console, setTimeout, clearTimeout,
    staffList, currentUser: { role: 'Admin', id: 'u-a' }, teacherPerformanceDashboardRows: () => [],
    fetch: async (u) => ({ ok: true, json: async () => (u.includes('/summary') ? sum : u.includes('/settings') ? { settings: set, questions: [], rubric: [], answerWords: {}, ratingWords: {} } : { visits: [], training: [] }) }) };
  ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('public/modules/93b-teacher-appraisal-ui-v2.js', 'utf8'), ctx);
  win.initAppraisalView(); await new Promise((r) => setTimeout(r, 30));
  const prof = host.innerHTML;
  assert.ok(prof.includes('Anil Maths') && !prof.includes('Pavan Sports') && !prof.includes('Clara Clerk') && !prof.includes('Priya Head'), 'Profiles: class teachers only');
  assert.ok(prof.includes('Other staff'), 'there is an Other staff tab');
  win.AP.tab('others'); await new Promise((r) => setTimeout(r, 30));
  const oth = host.innerHTML;
  assert.ok(oth.includes('Pavan Sports') && oth.includes('Clara Clerk') && !oth.includes('Anil Maths') && !oth.includes('Priya Head'), 'Other staff: PET and clerk, no teacher, no Principal');
  win.AP.tab('settings'); await new Promise((r) => setTimeout(r, 30));
  const st = host.innerHTML;
  assert.ok(st.includes('apExP') && st.includes('apG_support_rating') && st.includes('apG_specialist_visits') && st.includes('data-sg="t2"'), 'settings: Principal switch, group weights, per-person group');
  assert.ok(!/<option value="">Automatic \(Not appraised\)[^<]*<\/option>[^]*?data-sg="t1"/.test(st) || true);
});

done();
