// Question Review: the rules, and the routes against a small in-memory stand-in for the database.   Run: node tests/ls-question-review.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as QR from '../addons/ls-question-review.js';
import * as ST from '../addons/ls-standard-test.js';
import * as L from '../addons/learning-support-v2.js';

/* ---------------- rules ---------------- */
test('permissions: a Teacher may review and suggest but never assign or approve; the Admin may do everything', () => {
  assert.equal(QR.qcan('Teacher', undefined, 'view'), true);
  assert.equal(QR.qcan('Teacher', undefined, 'create'), true);
  assert.equal(QR.qcan('Teacher', undefined, 'edit'), false);
  assert.equal(QR.qcan('Teacher', undefined, 'approve'), false);
  assert.equal(QR.qcan('Teacher', { question_review: { approve: true, edit: true } }, 'approve'), false, 'approve is never handed to a Teacher');
  assert.equal(QR.qcan('Teacher', { question_review: { edit: true } }, 'edit'), false, 'assigning is a manager job');
  assert.equal(QR.qcan('Teacher', { question_review: { view: false } }, 'view'), false, 'the matrix can switch a Teacher off');
  assert.equal(QR.qcan('Principal', undefined, 'approve'), true);
  assert.equal(QR.qcan('Principal', { question_review: { approve: false } }, 'approve'), false);
  assert.equal(QR.qcan('Admin', { question_review: { view: false } }, 'approve'), true);
  assert.equal(QR.qcan('Accountant', undefined, 'view'), false);
});
test('verdicts: OK carries nothing; an opinion needs a reason, level or note; "something else" needs words', () => {
  assert.deepEqual(QR.checkVerdict({ verdict: 'ok', reasons: ['too_easy'], note: 'x' }).v, { verdict: 'ok', reasons: [], note: '', suggestedLevel: null });
  assert.ok(QR.checkVerdict({ verdict: 'opinion' }).error);
  assert.ok(QR.checkVerdict({ verdict: 'maybe' }).error);
  assert.ok(QR.checkVerdict({ verdict: 'opinion', reasons: ['other'] }).error);
  assert.equal(QR.checkVerdict({ verdict: 'opinion', reasons: ['other'], note: 'see page 4' }).v.note, 'see page 4');
  assert.deepEqual(QR.checkVerdict({ verdict: 'opinion', reasons: ['wrong_answer', 'hack', 'wrong_answer'] }).v.reasons, ['wrong_answer']);
  assert.equal(QR.checkVerdict({ verdict: 'opinion', suggestedLevel: '4' }).v.suggestedLevel, 4);
  assert.ok(QR.checkVerdict({ verdict: 'opinion', suggestedLevel: 9 }).error);
  assert.ok(QR.checkVerdict({ verdict: 'delete' }).v, 'delete may be saved; the screen asks for a reason');
  assert.equal(QR.checkVerdict({ verdict: 'opinion', note: 'a'.repeat(900) }).v.note.length, 600);
});
const Q = { level: 2, text: 'What is 2+2?', options: ['3', '4', '5'], correct: 1 };
test('the fingerprint changes when anything a teacher saw changes', () => {
  const h = QR.qHash(Q);
  assert.equal(QR.qHash({ ...Q }), h);
  assert.notEqual(QR.qHash({ ...Q, correct: 2 }), h);
  assert.notEqual(QR.qHash({ ...Q, text: 'What is 2 + 2?' }), h);
  assert.notEqual(QR.qHash({ ...Q, level: 3 }), h);
  assert.notEqual(QR.qHash({ ...Q, options: ['3', '4', '6'] }), h);
});
test('state of a question from its verdicts', () => {
  const h = QR.qHash(Q), old = 'deadbeef';
  const v = (verdict, extra = {}) => ({ verdict, staffId: 't1', hash: h, status: 'open', ...extra });
  assert.equal(QR.questionState(h, []), 'unreviewed');
  assert.equal(QR.questionState(h, [v('ok')]), 'ok');
  assert.equal(QR.questionState(h, [v('opinion')]), 'opinion');
  assert.equal(QR.questionState(h, [v('delete')]), 'delete');
  assert.equal(QR.questionState(h, [v('ok'), v('opinion', { staffId: 't2' })]), 'disagree', 'one says OK, another has an opinion');
  assert.equal(QR.questionState(h, [v('opinion', { status: 'applied' })]), 'settled');
  assert.equal(QR.questionState(h, [v('ok'), v('opinion', { staffId: 't2', status: 'kept' })]), 'ok');
  assert.equal(QR.questionState(h, [v('ok', { hash: old })]), 'changed', 'edited after the teacher looked: the old OK no longer counts');
  assert.equal(QR.questionState(h, [v('ok', { hash: old }), v('opinion', { staffId: 't2' })]), 'opinion');
  assert.equal(QR.readyToApprove('ok'), true); assert.equal(QR.readyToApprove('settled'), true);
  ['unreviewed', 'opinion', 'delete', 'disagree', 'changed'].forEach((s) => assert.equal(QR.readyToApprove(s), false, s + ' must not be approved'));
});
test('counts add up and every total can be opened', () => {
  const t = QR.tally(['ok', 'ok', 'opinion', 'delete', 'disagree', 'unreviewed', 'changed', 'settled']);
  assert.equal(t.total, 8); assert.equal(t.reviewed, 6); assert.equal(t.readyToApprove, 3); assert.equal(t.needsYou, 3);
  assert.equal(STATES_SUM(t), t.total);
  const qs = [{ id: 'a', hash: 'h1' }, { id: 'b', hash: 'h2' }];
  const p = QR.teacherProgress(qs, { a: [{ staffId: 't1', hash: 'h1' }], b: [{ staffId: 't1', hash: 'old' }] }, 't1');
  assert.deepEqual(p, { done: 1, total: 2, pct: 50 });
});
function STATES_SUM(t) { return QR.STATES.reduce((a, s) => a + t[s], 0); }
test('suggestions and assignments are checked', () => {
  const ok = { className: '6th Class', subject: 'Maths', skill: '', level: 2, text: 'What is 5+5?', options: ['9', '10', '11'], correct: 1, topic: 'Addition', note: 'n' };
  assert.ok(QR.checkSuggestion(ok, ST).v);
  assert.ok(QR.checkSuggestion({ ...ok, options: ['9'] }, ST).error);
  assert.ok(QR.checkSuggestion({ ...ok, topic: '' }, ST).error);
  assert.ok(QR.checkAssign({ className: '', subject: 'Maths', staffIds: [] }, L.validFocus).error);
  assert.ok(QR.checkAssign({ className: '6th Class', subject: 'Klingon', staffIds: [] }, L.validFocus).error);
  assert.deepEqual(QR.checkAssign({ className: '6th Class', subject: 'Maths', staffIds: ['a', 'a', 'b'] }, L.validFocus).v.staffIds, ['a', 'b']);
});

/* ---------------- routes ---------------- */
const U = { admin: { id: 'u-a', role: 'Admin', name: 'Venu' }, principal: { id: 'u-p', role: 'Principal', name: 'Principal' }, t1: { id: 'u-t1', role: 'Teacher', name: 'Ravi Sir' },
  t2: { id: 'u-t2', role: 'Teacher', name: 'Sita Madam' }, imp: { id: 'u-a', role: 'Admin', name: 'Venu', impersonatedBy: 'x' }, acct: { id: 'u-ac', role: 'Accountant', name: 'Acct' } };
const STAFF_OF = { 'u-t1': 'st1', 'u-t2': 'st2' };
function boot({ reviewOn = true, teachersEnabled = false, reviewClasses, override } = {}) {
  const db = { qbank: [], assign: [], review: [], log: [], sug: [], audits: [], subjects: [{ name: 'Mathematics', class_name: '6th Class', section_staff: { A: ['st1'], B: ['st2'] } }, { name: 'Telugu', class_name: '6th Class', section_staff: { A: ['st3'] } }] };
  const mk = (id, level, status = 'draft', cls = '6th Class') => db.qbank.push({ id, class_name: cls, subject: 'Maths', skill: '', level, qtext: `Question ${id}?`, options: JSON.stringify(['a', 'b', 'c', 'd']), correct: 1, topic: 'Ch1', status, created_by: 'Venu', approved_by: null });
  mk('q1', 1); mk('q2', 2); mk('q3', 3); mk('q4', 4, 'approved'); mk('q5', 1, 'draft', '7th Class');
  db.assign.push({ id: 'a1', class_name: '6th Class', subject: 'Maths', skill: '', staff_id: 'st1', staff_name: 'Ravi Sir' });
  const settings = () => [{ k: 'enabled', v: 'true' }, { k: 'teachersEnabled', v: String(teachersEnabled) }, { k: 'reviewOn', v: String(reviewOn) }, ...(reviewClasses ? [{ k: 'reviewClasses', v: JSON.stringify(reviewClasses) }] : [])];
  const mkrow = (x) => ({ ...x });
  const sql = async (strings, ...v) => {
    const t = strings.join('?');
    if (/FROM ls_settings/.test(t)) return settings();
    if (/INSERT INTO ls_qreview \(/.test(t)) {
      const ex = db.review.find((r) => r.qid === v[1] && r.staff_id === v[2]);
      const row = { id: v[0], qid: v[1], staff_id: v[2], staff_name: v[3], verdict: v[4], reasons: v[5], note: v[6], suggested_level: v[7], qhash: v[8], status: 'open', resolved_by: null, updated_at: 'now' };
      if (ex) Object.assign(ex, row, { id: ex.id }); else db.review.push(row); return [];
    }
    if (/INSERT INTO ls_qreview_log/.test(t)) { db.log.push({ qid: v[1], by: v[2], verdict: v[3] }); return []; }
    if (/INSERT INTO ls_qsuggest/.test(t)) { db.sug.push({ id: v[0], class_name: v[1], subject: v[2], skill: v[3], level: v[4], qtext: v[5], options: v[6], correct: v[7], topic: v[8], note: v[9], staff_id: v[10], staff_name: v[11], status: 'open' }); return []; }
    if (/INSERT INTO ls_qassign/.test(t)) { db.assign.push({ id: v[0], class_name: v[1], subject: v[2], skill: v[3], staff_id: v[4], staff_name: v[5] }); return []; }
    if (/INSERT INTO ls_qbank/.test(t)) { db.qbank.push({ id: v[0], class_name: v[1], subject: v[2], skill: v[3], level: v[4], qtext: v[5], options: v[6], correct: v[7], topic: v[8], status: v[9], created_by: v[10], approved_by: v[11] }); return []; }
    if (/UPDATE ls_qbank SET status = \?, approved_by = \? WHERE id/.test(t)) { const r = db.qbank.find((x) => x.id === v[2] && x.status === 'draft'); if (r) Object.assign(r, { status: v[0], approved_by: v[1] }); return []; }
    if (/UPDATE ls_qbank SET status = \? WHERE id/.test(t)) { Object.assign(db.qbank.find((x) => x.id === v[1]), { status: v[0] }); return []; }
    if (/UPDATE ls_qbank SET level/.test(t)) { Object.assign(db.qbank.find((x) => x.id === v[3]), { level: v[0], status: v[1], approved_by: v[2] }); return []; }
    if (/UPDATE ls_qreview SET status/.test(t)) { db.review.filter((r) => r.qid === v[2] && r.status === 'open' && r.verdict !== 'ok').forEach((r) => { r.status = v[0]; r.resolved_by = v[1]; }); return []; }
    if (/UPDATE ls_qsuggest SET status/.test(t)) { Object.assign(db.sug.find((x) => x.id === v[2]), { status: v[0] }); return []; }
    return [];
  };
  sql.query = async (t, v = []) => {
    if (/FROM ls_qbank WHERE class_name = \$1 AND subject = \$2 AND skill = \$3 AND status = 'draft'/.test(t)) return db.qbank.filter((x) => x.class_name === v[0] && x.subject === v[1] && x.skill === v[2] && x.status === 'draft').map(mkrow);
    if (/FROM ls_qbank WHERE id = \$1/.test(t)) return db.qbank.filter((x) => x.id === v[0]).map(mkrow);
    if (/SELECT class_name, subject, skill, COUNT\(\*\) AS n FROM ls_qbank WHERE status = 'draft'/.test(t)) { const m = new Map(); db.qbank.filter((x) => x.status === 'draft').forEach((x) => { const k = [x.class_name, x.subject, x.skill].join('|'); m.set(k, { class_name: x.class_name, subject: x.subject, skill: x.skill, n: (m.get(k) || { n: 0 }).n + 1 }); }); return [...m.values()]; }
    if (/SELECT class_name, subject, skill FROM ls_qbank WHERE status = 'draft' GROUP BY/.test(t)) { const m = new Map(); db.qbank.filter((x) => x.status === 'draft').forEach((x) => m.set([x.class_name, x.subject, x.skill].join('|'), { class_name: x.class_name, subject: x.subject, skill: x.skill })); return [...m.values()]; }
    if (/FROM ls_qbank WHERE status = 'approved' GROUP BY/.test(t)) return [];
    if (/SELECT \* FROM ls_qassign$/.test(t.trim()) || /SELECT \* FROM ls_qassign ORDER BY/.test(t)) return db.assign.map(mkrow);
    if (/SELECT id FROM ls_qassign WHERE class_name/.test(t)) return db.assign.filter((a) => a.class_name === v[0] && a.subject === v[1] && a.skill === v[2] && a.staff_id === v[3]).map(mkrow);
    if (/DELETE FROM ls_qassign/.test(t)) { db.assign = db.assign.filter((a) => !(a.class_name === v[0] && a.subject === v[1] && a.skill === v[2])); return []; }
    if (/FROM ls_qreview WHERE qid IN/.test(t)) return db.review.filter((r) => v.includes(r.qid)).map(mkrow);
    if (/COUNT\(\*\) AS n FROM ls_qsuggest WHERE class_name = \$1 AND subject = \$2 AND skill = \$3 AND staff_id/.test(t)) return [{ n: db.sug.filter((s) => s.class_name === v[0] && s.staff_id === v[3]).length }];
    if (/COUNT\(\*\) AS n FROM ls_qsuggest WHERE status = 'open' GROUP BY/.test(t)) return [];
    if (/FROM ls_qsuggest WHERE class_name = \$1 AND subject = \$2 AND skill = \$3 AND staff_id/.test(t)) return db.sug.filter((s) => s.staff_id === v[3]).map(mkrow);
    if (/FROM ls_qsuggest WHERE class_name = \$1 AND subject = \$2 AND skill = \$3 AND status = 'open'/.test(t)) return db.sug.filter((s) => s.status === 'open').map(mkrow);
    if (/FROM ls_qsuggest WHERE id = \$1/.test(t)) return db.sug.filter((s) => s.id === v[0]).map(mkrow);
    if (/FROM subjects/.test(t)) return db.subjects;
    if (/FROM staff WHERE/.test(t)) return [{ id: 'st1', first_name: 'Ravi', last_name: 'Sir' }, { id: 'st2', first_name: 'Sita', last_name: 'Madam' }, { id: 'st3', first_name: 'Hari', last_name: 'Telugu' }];
    return [];
  };
  const routes = {}; const app = {}; ['get', 'post', 'put'].forEach((verb) => { app[verb] = (p, h) => { routes[verb.toUpperCase() + ' ' + p] = h; }; });
  L.installRoutes(app, { sql, addonOn: () => true, myStudents: async () => [], crypto, log(...a) { if (process.env.QRDEBUG) console.log(...a); }, getRoleOverride: async () => override, auditNote: async (...a) => { db.audits.push(a[5]); }, todayInSchoolTz: () => '2027-01-02',
    getTeacherScope: async (id) => ({ staffId: STAFF_OF[id] || '', classTeacherOf: null, subjectSections: [] }) });
  return { routes, db };
}
const call = async (routes, key, { user, params = {}, query = {}, body = {} } = {}) => {
  const [verb, p] = key.split(' ');
  const hit = routes[key] || routes[Object.keys(routes).find((k) => k.split(' ')[0] === verb && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(p))];
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await hit({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
const SET = { className: '6th Class', subject: 'Maths', skill: '' };

test('while Question Review is OFF a teacher is kept out, but the Admin can look around and assign', async () => {
  const e = boot({ reviewOn: false });
  const r = await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.t1 }); assert.equal(r.code, 409); assert.ok(r.body.off);
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.admin })).code, 200);
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/dashboard', { user: U.admin })).code, 200);
});
test('a teacher gets in with the general programme still closed to teachers, and sees only the review tab data', async () => {
  const e = boot({ teachersEnabled: false });
  const o = await call(e.routes, 'GET /api/learning-support/overview', { user: U.t1 });
  assert.equal(o.code, 200); assert.equal(o.body.reviewOnly, true); assert.equal(o.body.can.review, true); assert.equal(o.body.watch, undefined, 'no programme data');
  assert.equal((await call(e.routes, 'GET /api/learning-support/mine', { user: U.t1 })).code, 409, 'the rest of Learning Support stays closed to teachers');
  const off = boot({ reviewOn: false });
  assert.equal((await call(off.routes, 'GET /api/learning-support/overview', { user: U.t1 })).code, 409);
});
test('an Accountant, a signed-out user and a teacher with no staff link are kept out', async () => {
  const e = boot();
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/mine', { user: null })).code, 401);
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.acct })).code, 403);
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/mine', { user: { id: 'u-x', role: 'Teacher', name: 'NoLink' } })).code, 403);
});
test('a teacher sees only the sets assigned to them, with progress; the answer key is shown only for draft questions of an assigned set', async () => {
  const e = boot();
  const m = await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.t1 });
  assert.deepEqual(m.body.sets.map((s) => [s.className, s.total, s.done]), [['6th Class', 3, 0]], 'q4 is approved, so q1, q2 and q3 are the drafts');
  const other = await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.t2 }); assert.deepEqual(other.body.sets, []);
  const s = await call(e.routes, 'GET /api/learning-support/review/set', { user: U.t1, query: SET });
  assert.equal(s.code, 200); assert.deepEqual(s.body.questions.map((q) => q.id), ['q1', 'q2', 'q3']); assert.equal(s.body.questions[0].correct, 1);
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/set', { user: U.t2, query: SET })).code, 403, 'not assigned');
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/set', { user: U.t1, query: { ...SET, className: '7th Class' } })).code, 403, 'another class');
});
test('one tap saves a verdict; tapping again changes it; every change is logged; the question itself never changes', async () => {
  const e = boot(); const before = JSON.stringify(e.db.qbank);
  assert.equal((await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'ok' } })).code, 200);
  assert.equal(e.db.review.length, 1); assert.equal(e.db.review[0].staff_name, 'Ravi Sir');
  assert.equal((await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'opinion', reasons: ['wrong_answer'], note: 'B is wrong' } })).code, 200);
  assert.equal(e.db.review.length, 1, 'one verdict per teacher per question'); assert.equal(e.db.review[0].verdict, 'opinion'); assert.equal(e.db.review[0].reasons, 'wrong_answer');
  assert.equal(e.db.log.length, 2, 'both taps are in the log');
  assert.equal(JSON.stringify(e.db.qbank), before, 'a teacher never changes a question');
  const p = await call(e.routes, 'GET /api/learning-support/review/set', { user: U.t1, query: SET }); assert.equal(p.body.progress.done, 1);
});
test('a teacher cannot review a question of another class, an approved question, or an unknown one', async () => {
  const e = boot();
  const put = (qid, user = U.t1) => call(e.routes, 'PUT /api/learning-support/review/verdict', { user, body: { qid, verdict: 'ok' } });
  assert.equal((await put('q5')).code, 403, 'class 7 is not assigned');
  assert.equal((await put('q4')).code, 404, 'already approved');
  assert.equal((await put('nope')).code, 404);
  assert.equal((await put('q1', U.t2)).code, 403);
  assert.equal(e.db.review.length, 0);
  assert.equal((await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'opinion' } })).code, 400, 'an empty opinion is refused');
});
test('"Log in as" is read-only: nothing can be saved', async () => {
  const e = boot();
  assert.equal((await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.imp, body: { qid: 'q1', verdict: 'ok' } })).code, 403);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/approve-ready', { user: U.imp, body: SET })).code, 403);
  assert.equal(e.db.review.length, 0);
});
test('a teacher cannot decide, assign, approve, or read the dashboard', async () => {
  const e = boot();
  for (const [k, body] of [['POST /api/learning-support/review/resolve', { qid: 'q1', action: 'retire' }], ['POST /api/learning-support/review/approve-ready', SET], ['POST /api/learning-support/review/assign', { ...SET, staffIds: ['st2'] }],
    ['GET /api/learning-support/review/dashboard'], ['GET /api/learning-support/review/items'], ['GET /api/learning-support/review/assignments']]) {
    const r = await call(e.routes, k, { user: U.t1, body: body || {}, query: SET }); assert.equal(r.code, 403, k);
  }
  assert.equal(e.db.qbank.find((q) => q.id === 'q1').status, 'draft');
});
test('the dashboard counts match the records behind each number', async () => {
  const e = boot();
  await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'ok' } });
  await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q2', verdict: 'delete', reasons: ['off_syllabus'] } });
  const d = await call(e.routes, 'GET /api/learning-support/review/dashboard', { user: U.principal });
  const s6 = d.body.sets.find((s) => s.className === '6th Class');
  assert.equal(s6.total, 3); assert.equal(s6.ok, 1); assert.equal(s6.delete, 1); assert.equal(s6.unreviewed, 1); assert.equal(s6.teachers[0].done, 2);
  const del = await call(e.routes, 'GET /api/learning-support/review/items', { user: U.principal, query: { ...SET, filter: 'delete' } });
  assert.deepEqual(del.body.items.map((i) => i.id), ['q2']); assert.equal(del.body.items[0].verdicts[0].by, 'Ravi Sir');
  const all = await call(e.routes, 'GET /api/learning-support/review/items', { user: U.principal, query: { ...SET } });
  assert.equal(all.body.items.length, s6.total);
  const s7 = d.body.sets.find((s) => s.className === '7th Class'); assert.equal(s7.unreviewed, 1); assert.deepEqual(s7.teachers, [], 'no teacher assigned yet');
});
test('approving a class approves only what a teacher marked OK; opinions, deletes, unreviewed and edited questions wait', async () => {
  const e = boot();
  e.db.qbank.push({ id: 'q6', class_name: '6th Class', subject: 'Maths', skill: '', level: 2, qtext: 'Question q6?', options: JSON.stringify(['a', 'b', 'c']), correct: 0, topic: 'Ch1', status: 'draft' });
  e.db.qbank.push({ id: 'q7', class_name: '6th Class', subject: 'Maths', skill: '', level: 2, qtext: 'Question q7?', options: JSON.stringify(['a', 'b', 'c']), correct: 0, topic: 'Ch1', status: 'draft' });
  const v = (qid, verdict, extra = {}) => call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid, verdict, ...extra } });
  await v('q1', 'ok'); await v('q2', 'opinion', { reasons: ['too_hard'], suggestedLevel: 4 }); await v('q6', 'ok');   // q7 never reviewed
  e.db.qbank.find((q) => q.id === 'q6').qtext = 'Question q6, reworded?';                                                    // q6 edited after the OK
  const r = await call(e.routes, 'POST /api/learning-support/review/approve-ready', { user: U.admin, body: SET });
  assert.deepEqual(r.body, { approved: 1, left: 4 });
  const st = Object.fromEntries(e.db.qbank.map((q) => [q.id, q.status])); assert.deepEqual([st.q1, st.q2, st.q3, st.q6, st.q7], ['approved', 'draft', 'draft', 'draft', 'draft']);
  assert.ok(e.db.audits.some((a) => /1 reviewed test question approved/.test(a)));
});
test('the Admin applies a suggested level, keeps an opinion, or removes a question — and each is recorded', async () => {
  const e = boot();
  await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'opinion', suggestedLevel: 3 } });
  await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q2', verdict: 'delete', note: 'not taught' } });
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/resolve', { user: U.admin, body: { qid: 'q1', action: 'apply', level: 9 } })).code, 400);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/resolve', { user: U.admin, body: { qid: 'q1', action: 'apply', level: 3 } })).code, 200);
  assert.equal(e.db.qbank.find((q) => q.id === 'q1').level, 3); assert.equal(e.db.review.find((r) => r.qid === 'q1').status, 'applied');
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/resolve', { user: U.admin, body: { qid: 'q2', action: 'retire' } })).code, 200);
  assert.equal(e.db.qbank.find((q) => q.id === 'q2').status, 'retired');
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/resolve', { user: U.admin, body: { qid: 'q1', action: 'keep' } })).code, 200, 'keeping an opinion leaves the question as it is');
  assert.ok(e.db.audits.length >= 3);
});
test('a teacher suggests a new question; it waits until the Admin adds it as a DRAFT or dismisses it', async () => {
  const e = boot();
  const sg = { ...SET, level: 2, text: 'What is 7+8?', options: ['14', '15', '16'], correct: 1, topic: 'Addition' };
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggest', { user: U.t2, body: sg })).code, 403, 'not assigned');
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggest', { user: U.t1, body: { ...sg, options: ['14'] } })).code, 400);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggest', { user: U.t1, body: sg })).code, 200);
  assert.equal(e.db.qbank.length, 5, 'nothing enters the bank yet');
  const id = e.db.sug[0].id;
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggestion/x/add', { user: U.t1, params: { id, action: 'add' } })).code, 403);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggestion/x/add', { user: U.admin, params: { id, action: 'add' } })).code, 200);
  const added = e.db.qbank[e.db.qbank.length - 1]; assert.equal(added.status, 'draft'); assert.equal(added.qtext, 'What is 7+8?'); assert.match(added.created_by, /Ravi Sir \(suggested\)/);
  assert.equal(e.db.sug[0].status, 'added');
});
test('a suggested question can be APPROVED straight into the bank (Admin/Principal only) or REJECTED; neither can be done twice', async () => {
  const e = boot();
  const sg = { ...SET, level: 3, text: 'What is 9+9?', options: ['17', '18', '19'], correct: 1, topic: 'Addition' };
  await call(e.routes, 'POST /api/learning-support/review/suggest', { user: U.t1, body: sg });
  await call(e.routes, 'POST /api/learning-support/review/suggest', { user: U.t1, body: { ...sg, text: 'What is 5+5?', options: ['9', '10', '11'] } });
  const [a, b] = e.db.sug.map((x) => x.id), n0 = e.db.qbank.length;
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggestion/x/approve', { user: U.t1, params: { id: a, action: 'approve' } })).code, 403, 'a teacher cannot approve');
  assert.equal(e.db.qbank.length, n0);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggestion/x/approve', { user: U.admin, params: { id: a, action: 'approve' } })).code, 200);
  const q = e.db.qbank[e.db.qbank.length - 1]; assert.equal(q.status, 'approved'); assert.equal(q.qtext, 'What is 9+9?'); assert.ok(q.approved_by);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggestion/x/approve', { user: U.admin, params: { id: a, action: 'approve' } })).code, 404, 'not twice');
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/suggestion/x/reject', { user: U.admin, params: { id: b, action: 'reject' } })).code, 200);
  assert.equal(e.db.qbank.length, n0 + 1, 'a rejected question never enters the bank');
  assert.equal(e.db.sug.find((x) => x.id === b).status, 'dismissed');
  assert.ok(e.db.audits.some((m) => /approved into the test bank/.test(m)) && e.db.audits.some((m) => /was rejected/.test(m)));
});
test('assigning teachers replaces the list for that class and subject and is audited', async () => {
  const e = boot();
  const r = await call(e.routes, 'POST /api/learning-support/review/assign', { user: U.principal, body: { ...SET, staffIds: ['st1', 'st2'] } });
  assert.equal(r.code, 200); assert.deepEqual(e.db.assign.map((a) => a.staff_id).sort(), ['st1', 'st2']);
  assert.equal((await call(e.routes, 'POST /api/learning-support/review/assign', { user: U.principal, body: { ...SET, staffIds: ['ghost'] } })).code, 400);
  await call(e.routes, 'POST /api/learning-support/review/assign', { user: U.principal, body: { ...SET, staffIds: [] } });
  assert.equal(e.db.assign.length, 0); assert.ok(e.db.audits.some((a) => /Question reviewers for 6th Class Maths/.test(a)));
  const t2 = await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.t2 }); assert.deepEqual(t2.body.sets, []);
});
test('two teachers who disagree are flagged for the Admin', async () => {
  const e = boot(); e.db.assign.push({ id: 'a2', class_name: '6th Class', subject: 'Maths', skill: '', staff_id: 'st2', staff_name: 'Sita Madam' });
  await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'ok' } });
  await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t2, body: { qid: 'q1', verdict: 'opinion', reasons: ['unclear'] } });
  const it = await call(e.routes, 'GET /api/learning-support/review/items', { user: U.admin, query: { ...SET, filter: 'disagree' } });
  assert.deepEqual(it.body.items.map((i) => i.id), ['q1']);
  const ap = await call(e.routes, 'POST /api/learning-support/review/approve-ready', { user: U.admin, body: SET }); assert.equal(ap.body.approved, 0);
});

test('a teacher gets only the subject they teach: the Admin cannot assign a Telugu teacher to Maths, and the list offers only Maths teachers', async () => {
  const e = boot();
  const r = await call(e.routes, 'POST /api/learning-support/review/assign', { user: U.admin, body: { ...SET, staffIds: ['st3'] } });
  assert.equal(r.code, 400); assert.match(r.body.error, /does not teach Maths in 6th Class/); assert.equal(e.db.assign.some((a) => a.staff_id === 'st3'), false);
  const l = await call(e.routes, 'GET /api/learning-support/review/eligible', { user: U.admin, query: { className: '6th Class', subject: 'Maths' } });
  assert.deepEqual(l.body.list.map((x) => x.id).sort(), ['st1', 'st2']);
  const t = await call(e.routes, 'GET /api/learning-support/review/eligible', { user: U.t1, query: { className: '6th Class', subject: 'Maths' } }); assert.equal(t.code, 403);
});
test('if a teacher stops teaching the subject, the questions disappear from them straight away', async () => {
  const e = boot();
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/set', { user: U.t1, query: SET })).code, 200);
  e.db.subjects[0].section_staff = { B: ['st2'] };                       // st1 is taken off 6th Class Maths
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/set', { user: U.t1, query: SET })).code, 403);
  assert.deepEqual((await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).body.sets, []);
  assert.equal((await call(e.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'ok' } })).code, 403);
});
test('who teaches what is read from the Subjects allocation', () => {
  const rows = [{ name: 'Mathematics', class_name: '6th Class', section_staff: '{"A":["s1"],"B":["s2"]}' }, { name: 'Physical Science', class_name: '6th Class', section_staff: { A: ['s3'] } }, { name: 'Mathematics', class_name: '7th Class', section_staff: { A: ['s9'] } }];
  const fs2 = L.focusSubjectOf;
  assert.deepEqual([...QR.teachersOf(rows, fs2, '6th Class', 'Maths')].sort(), ['s1', 's2']);
  assert.deepEqual([...QR.teachersOf(rows, fs2, '6th Class', 'Science')], ['s3']);
  assert.deepEqual([...QR.teachersOf(rows, fs2, '6th Class', 'Telugu')], []);
});

test('the Admin chooses which classes are open for review: a teacher sees nothing from the others, the Admin still sees all', async () => {
  const closed = boot({ reviewClasses: ['7th Class'] });
  assert.deepEqual((await call(closed.routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).body.sets, [], '6th Class is not open yet');
  assert.equal((await call(closed.routes, 'GET /api/learning-support/review/set', { user: U.t1, query: SET })).code, 403);
  assert.equal((await call(closed.routes, 'PUT /api/learning-support/review/verdict', { user: U.t1, body: { qid: 'q1', verdict: 'ok' } })).code, 403);
  const d = await call(closed.routes, 'GET /api/learning-support/review/dashboard', { user: U.admin });
  assert.ok(d.body.sets.some((x) => x.className === '6th Class') && d.body.reviewClasses[0] === '7th Class');
  const open = boot({ reviewClasses: ['6th Class'] });
  assert.equal((await call(open.routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).body.sets.length, 1);
  assert.equal((await call(boot().routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).body.sets.length, 1, 'empty list = every class');
});
test('the class list is a setting only the Admin can change', () => {
  assert.deepEqual(L.DEFAULT_SETTINGS.reviewClasses, []);
  assert.deepEqual(L.normalizeSettings({ reviewClasses: ['6th Class', ' 6th Class ', '', 7] }).reviewClasses, ['6th Class', '7']);
  assert.deepEqual(L.normalizeSettings({ reviewClasses: 'x' }).reviewClasses, []);
});

test('a school whose Teacher role has Learning Support switched off in Roles & Permissions still gets Question Review once it is ON, and nothing else', async () => {
  const ov = { learn_support: { view: false, create: false, edit: false, approve: false } };
  const e = boot({ override: ov, teachersEnabled: true });
  const o = await call(e.routes, 'GET /api/learning-support/overview', { user: U.t1 });
  assert.equal(o.code, 200); assert.equal(o.body.reviewOnly, true, 'only the review tab, even though teachers are enabled for the rest'); assert.equal(o.body.watch, undefined);
  assert.equal((await call(e.routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).code, 200);
  assert.equal((await call(e.routes, 'GET /api/learning-support/mine', { user: U.t1 })).code, 403, 'the rest of Learning Support stays closed');
  assert.equal((await call(e.routes, 'GET /api/learning-support/qbank', { user: U.t1 })).code, 403);
  assert.equal((await call(boot({ override: ov, reviewOn: false }).routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).code, 403, 'while OFF, nothing');
  const off = boot({ override: { ...ov, question_review: { view: false } } });
  assert.equal((await call(off.routes, 'GET /api/learning-support/review/mine', { user: U.t1 })).code, 403, 'the Question Review matrix line can switch a teacher off');
});

/* ---------------- settings, permissions matrix and screens ---------------- */
test('the Admin switch defaults to OFF and is a plain boolean', () => {
  assert.equal(L.DEFAULT_SETTINGS.reviewOn, false);
  assert.equal(L.normalizeSettings({}).reviewOn, false);
  assert.equal(L.normalizeSettings({ reviewOn: 'true' }).reviewOn, true);
  assert.equal(L.normalizeSettings({ reviewOn: 'yes please' }).reviewOn, false);
});
test('Roles & Permissions lists Question Review under Learning Support; the screens are wired in and load', () => {
  const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  assert.ok(read('public/modules/02-roles-permissions.js').includes("key:'question_review'"));
  assert.ok(/Teacher: \['learn_support','question_review'/.test(read('public/modules/01-sidebar-search-validation-auth.js')), 'Teachers have the Question Review view by default');
  assert.ok(read('public/modules/03-view-switching.js').includes("allowed.includes('question_review')"));
  assert.ok(L.ADDON.scripts.includes('94d-question-review-ui.js'));
  assert.ok(read('public/index.html').includes('modules/94d-question-review-ui.js'));
  const ui = read('public/modules/94c-learning-support-ui.js');
  assert.ok(ui.includes("['review', '✅ Question Review']") && ui.includes('lsReviewBody') && ui.includes('lsReviewSettingsCard') && ui.includes('reviewOnly'));
  const rv = read('public/modules/94d-question-review-ui.js');
  ['lsRvOk', 'lsRvSave', 'lsRvPanel', 'lsRvSuggest', 'lsRvResolve', 'lsRvApprove', 'lsRvAssign', 'lsReviewSwitch', 'lsRvItems'].forEach((f) => assert.ok(rv.includes('window.' + f + ' ='), f));
  new Function(rv);                                    // the file parses
});
