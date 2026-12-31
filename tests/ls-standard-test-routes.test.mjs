// Standard level test routes against a small in-memory stand-in for the database.   Run: node tests/ls-standard-test-routes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as L from '../addons/learning-support-v2.js';

const U = { admin: { id: 'u-a', role: 'Admin', name: 'Venu' }, principal: { id: 'u-p', role: 'Principal', name: 'Principal' }, teacher: { id: 'u-t', role: 'Teacher', name: 'Ravi Sir' }, other: { id: 'u-o', role: 'Teacher', name: 'Other Sir' } };
const STU = [{ id: 's1', first_name: 'Asha', last_name: 'K', class_name: '8th', section: 'A', extra: '{}' }, { id: 's2', first_name: 'Bala', last_name: 'M', class_name: '8th', section: 'A', extra: '{}' }, { id: 's9', first_name: 'Far', last_name: 'Away', class_name: '9th', section: 'A', extra: '{}' }];

function boot({ standardTest = true, bank = true } = {}) {
  const db = { qbank: [], tests: [], levels: [], audits: [] };
  if (bank) for (let l = 1; l <= 5; l++) for (let i = 0; i < 5; i++) db.qbank.push({ id: `q${l}${i}`, class_name: '8th', subject: 'Maths', skill: '', level: l, qtext: `Question ${l}.${i}?`, options: JSON.stringify(['w1', 'w2', 'right', 'w3']), correct: 2, topic: 'Ch1', status: 'approved', created_by: 'Venu', approved_by: 'Principal' });
  const settings = [{ k: 'enabled', v: 'true' }, { k: 'teachersEnabled', v: 'true' }, { k: 'standardTest', v: standardTest ? 'true' : 'false' }];
  const byId = (a, id) => a.find((x) => x.id === id);
  const sql = async (strings, ...v) => {
    const t = strings.join('?');
    if (/FROM ls_settings/.test(t)) return settings;
    if (/INSERT INTO ls_qbank/.test(t)) { db.qbank.push({ id: v[0], class_name: v[1], subject: v[2], skill: v[3], level: v[4], qtext: v[5], options: v[6], correct: v[7], topic: v[8], status: v[9], created_by: v[10], approved_by: null }); return []; }
    if (/UPDATE ls_qbank SET level/.test(t)) { Object.assign(byId(db.qbank, v[7]), { level: v[0], qtext: v[1], options: v[2], correct: v[3], topic: v[4], status: v[5], approved_by: v[6] }); return []; }
    if (/UPDATE ls_qbank SET status = \?, approved_by/.test(t)) { Object.assign(byId(db.qbank, v[2]), { status: v[0], approved_by: v[1] }); return []; }
    if (/UPDATE ls_qbank SET status/.test(t)) { Object.assign(byId(db.qbank, v[1]), { status: v[0] }); return []; }
    if (/INSERT INTO ls_stdtests/.test(t)) { db.tests.push({ id: v[0], student_id: v[1], class_name: v[2], section: v[3], subject: v[4], skill: v[5], paper: v[6], answers: v[7], status: v[8], by_name: v[9], by_staff_id: v[10], started_ms: v[11], started_at: '2026-12-30 10:00:00' }); return []; }
    if (/INSERT INTO ls_levels/.test(t)) { db.levels.push({ id: v[0], student_id: v[1], subject: v[2], skill: v[3], level: v[4], assessed_on: v[5], note: v[6], by_name: v[7] }); return []; }
    if (/UPDATE ls_stdtests SET status = \?, void_reason/.test(t)) { Object.assign(byId(db.tests, v[3]), { status: v[0], void_reason: v[1], void_by: v[2] }); return []; }
    if (/DELETE FROM ls_levels/.test(t)) { db.levels = db.levels.filter((x) => x.id !== v[0]); return []; }
    return [];
  };
  sql.query = async (t, v = []) => {
    if (/FROM students WHERE id IN/.test(t)) return STU.filter((x) => v.includes(x.id));
    if (/INSERT INTO ls_levels/.test(t)) return [];
    if (/FROM students WHERE id = \$1/.test(t)) return STU.filter((s) => s.id === v[0]);
    if (/SELECT DISTINCT class_name FROM students/.test(t)) return [{ class_name: '8th' }, { class_name: '9th' }];
    if (/FROM students WHERE deleted_at/.test(t)) return STU;
    if (/FROM ls_qbank WHERE status IN|GROUP BY class_name/.test(t)) { const m = new Map(); db.qbank.filter((q) => ['approved', 'draft'].includes(q.status)).forEach((q) => { const k = [q.class_name, q.subject, q.skill, q.level, q.status].join('|'); m.set(k, { class_name: q.class_name, subject: q.subject, skill: q.skill, level: q.level, status: q.status, n: (m.get(k) ? m.get(k).n : 0) + 1 }); }); return [...m.values()]; }
    if (/FROM ls_qbank WHERE class_name = \$1 AND subject = \$2 AND skill = \$3 AND status = 'approved'/.test(t)) return db.qbank.filter((q) => q.class_name === v[0] && q.subject === v[1] && q.skill === v[2] && q.status === 'approved');
    if (/FROM ls_qbank WHERE class_name = \$1/.test(t)) return db.qbank.filter((q) => q.class_name === v[0] && q.subject === v[1] && q.skill === v[2]);
    if (/FROM ls_qbank WHERE id IN/.test(t)) return db.qbank.filter((q) => v.includes(q.id));
    if (/FROM ls_qbank WHERE id = \$1/.test(t)) return db.qbank.filter((q) => q.id === v[0]);
    if (/FROM ls_stdtests WHERE student_id = \$1 AND subject = \$2 AND skill = \$3 AND status = 'open'/.test(t)) return db.tests.filter((x) => x.student_id === v[0] && x.subject === v[1] && x.skill === v[2] && x.status === 'open');
    if (/SELECT paper FROM ls_stdtests/.test(t)) return db.tests.filter((x) => x.student_id === v[0] && x.subject === v[1] && x.skill === v[2] && x.status !== 'void');
    if (/UPDATE ls_stdtests SET answers/.test(t)) { const x = byId(db.tests, v[1]); if (x && x.status === 'open' && (x.answers === v[2] || x.answers == null)) x.answers = v[0]; return []; }
    if (/UPDATE ls_stdtests SET status = 'done'/.test(t)) { const x = byId(db.tests, v[7]); if (x && x.status === 'open') Object.assign(x, { status: 'done', right_count: v[0], total: v[1], level: v[2], per_level: v[3], flags: v[4], secs: v[5], level_row_id: v[6], finished_at: '2026-12-30 10:05:00' }); return []; }
    if (/SELECT answers FROM ls_stdtests/.test(t)) return db.tests.filter((x) => x.id === v[0]);
    if (/SELECT level_row_id FROM ls_stdtests/.test(t)) return db.tests.filter((x) => x.id === v[0]);
    if (/FROM ls_stdtests WHERE id = \$1/.test(t)) return db.tests.filter((x) => x.id === v[0]);
    if (/FROM ls_levels WHERE student_id = \$1 AND subject/.test(t)) return db.levels.filter((x) => x.student_id === v[0]).slice(-1);
    if (/FROM ls_stdtests t LEFT JOIN students/.test(t)) return db.tests.filter((x) => ['done', 'void'].includes(x.status)).map((x) => ({ ...x, first_name: 'A', last_name: 'K' }));
    return [];
  };
  const routes = {}; const app = {}; ['get', 'post', 'put'].forEach((m) => { app[m] = (p, h) => { routes[m.toUpperCase() + ' ' + p] = h; }; });
  L.installRoutes(app, { sql, addonOn: () => true, myStudents: async () => [], crypto, log() {}, getRoleOverride: async () => undefined, auditNote: async (...a) => { db.audits.push(a); }, todayInSchoolTz: () => '2026-12-30',
    getTeacherScope: async (id) => (id === 'u-o' ? { staffId: 'st2', classTeacherOf: null, subjectSections: [{ className: '9th', section: 'A' }] } : { staffId: 'st1', classTeacherOf: { className: '8th', section: 'A' }, subjectSections: [] }) });
  return { routes, db };
}
const call = async (routes, key, { user, params = {}, query = {}, body = {} } = {}) => {
  const [verb, p] = key.split(' ');
  const hit = routes[key] || routes[Object.keys(routes).find((k) => k.split(' ')[0] === verb && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(p))];
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await hit({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
/** Answer the way a child would: tap the position where the right option is shown (or a wrong one). */
async function runTest(e, user, sid, rightFor) {
  const s = await call(e.routes, 'POST /api/learning-support/tests/start', { user, body: { studentId: sid, subject: 'Maths', skill: '' } });
  assert.equal(s.code, 200, JSON.stringify(s.body));
  const id = s.body.test.id, paper = JSON.parse(e.db.tests.find((x) => x.id === id).paper);
  for (const it of paper) { const q = e.db.qbank.find((x) => x.id === it.q), want = it.o.indexOf(q.correct), shown = rightFor(q.level) ? want : (want + 1) % it.o.length;
    const a = await call(e.routes, 'POST /api/learning-support/tests/' + id + '/answer', { user, params: { id }, body: { qid: it.q, shown } }); assert.equal(a.code, 200, JSON.stringify(a.body)); }
  return id;
}

test('the test is refused while the switch is OFF', async () => {
  const e = boot({ standardTest: false });
  const r = await call(e.routes, 'POST /api/learning-support/tests/start', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '' } });
  assert.equal(r.code, 409); assert.equal(r.body.stdOff, true);
});

test('a teacher gets a paper with no answer key and no levels; options are the child-facing text only', async () => {
  const e = boot();
  const r = await call(e.routes, 'POST /api/learning-support/tests/start', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '' } });
  assert.equal(r.code, 200); assert.equal(r.body.test.items.length, 10);
  const txt = JSON.stringify(r.body); assert.ok(!/"correct"|"level"|topic/.test(txt));
  assert.deepEqual([...r.body.test.items[0].options].sort(), ['right', 'w1', 'w2', 'w3']);
});

test('each child gets a different paper; the same child resumes the open one; another teacher cannot take it over', async () => {
  const e = boot(); const go = (sid, user = U.teacher) => call(e.routes, 'POST /api/learning-support/tests/start', { user, body: { studentId: sid, subject: 'Maths', skill: '' } });
  const a = await go('s1'), b = await go('s2');
  assert.notDeepEqual(a.body.test.items.map((x) => x.qid), b.body.test.items.map((x) => x.qid));
  const again = await go('s1'); assert.equal(again.body.test.resumed, true); assert.equal(again.body.test.id, a.body.test.id);
  assert.equal((await go('s9', U.teacher)).code, 403);                       // a child the teacher does not teach
  assert.equal((await go('s1', U.other)).code, 403);                         // not in the other teacher's classes
});

test('answers lock: no change, no skipping, no finishing early; then the ERP works out the level and saves it', async () => {
  const e = boot(); const s = await call(e.routes, 'POST /api/learning-support/tests/start', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '' } });
  const id = s.body.test.id, q0 = s.body.test.items[0].qid;
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/finish', { user: U.teacher, params: { id } })).code, 409);   // nothing answered yet
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/answer', { user: U.teacher, params: { id }, body: { qid: q0, shown: 1 } })).code, 200);
  const again = await call(e.routes, 'POST /api/learning-support/tests/' + id + '/answer', { user: U.teacher, params: { id }, body: { qid: q0, shown: 2 } });
  assert.equal(again.code, 409); assert.match(again.body.error, /locked/);
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/answer', { user: U.teacher, params: { id }, body: { qid: 'nope', shown: 0 } })).code, 400);
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/answer', { user: U.other, params: { id }, body: { qid: q0, shown: 0 } })).code, 403);
});

test('a finished test saves the level, is locked for good, and a teacher cannot cancel it', async () => {
  const e = boot(); const id = await runTest(e, U.teacher, 's1', (l) => l <= 3);
  const f = await call(e.routes, 'POST /api/learning-support/tests/' + id + '/finish', { user: U.teacher, params: { id } });
  assert.equal(f.code, 200); assert.equal(f.body.result.level, 3); assert.equal(f.body.result.right, 6); assert.deepEqual(f.body.result.flags, []);
  assert.equal(e.db.levels.length, 1); assert.equal(e.db.levels[0].level, 3); assert.match(e.db.levels[0].note, /6 of 10/);
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/finish', { user: U.teacher, params: { id } })).code, 409);
  const q0 = JSON.parse(e.db.tests[0].paper)[0].q;
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/answer', { user: U.teacher, params: { id }, body: { qid: q0, shown: 0 } })).code, 409);
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/void', { user: U.teacher, params: { id }, body: { reason: 'I want to change it' } })).code, 403);
  assert.equal((await call(e.routes, 'POST /api/learning-support/tests/' + id + '/void', { user: U.principal, params: { id }, body: { reason: 'no' } })).code, 400);
  const v = await call(e.routes, 'POST /api/learning-support/tests/' + id + '/void', { user: U.principal, params: { id }, body: { reason: 'Child was unwell during the test' } });
  assert.equal(v.code, 200); assert.equal(e.db.levels.length, 0);                      // the level is removed; a fresh paper can be given
  const n = await call(e.routes, 'POST /api/learning-support/tests/start', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '' } });
  assert.equal(n.code, 200); assert.ok(e.db.audits.some((a) => /cancelled/.test(a[5])));
});

test('a re-test never repeats the earlier questions while new ones remain', async () => {
  const e = boot(); const id1 = await runTest(e, U.teacher, 's1', () => true);
  await call(e.routes, 'POST /api/learning-support/tests/' + id1 + '/finish', { user: U.teacher, params: { id: id1 } });
  const id2 = await runTest(e, U.teacher, 's1', () => true);
  const a = JSON.parse(e.db.tests.find((x) => x.id === id1).paper).map((x) => x.q), b = JSON.parse(e.db.tests.find((x) => x.id === id2).paper).map((x) => x.q);
  assert.equal(b.filter((q) => a.includes(q)).length, 0);
});

test('without an approved bank a teacher can still record a level; with one, the typed level is refused', async () => {
  const none = boot({ bank: false });
  assert.equal((await call(none.routes, 'POST /api/learning-support/tests/start', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '' } })).code, 409);
  assert.equal((await call(none.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '', level: 3 } })).code, 200);
  const e = boot(); const typed = await call(e.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { studentId: 's1', subject: 'Maths', skill: '', level: 5 } });
  assert.equal(typed.code, 409); assert.equal(typed.body.useTest, true);
  assert.equal((await call(e.routes, 'POST /api/learning-support/levels', { user: U.principal, body: { studentId: 's1', subject: 'Maths', skill: '', level: 4 } })).code, 200);   // Admin / Principal may still record by hand
  assert.equal((await call(e.routes, 'POST /api/learning-support/levels', { user: U.teacher, body: { studentId: 's1', subject: 'English', skill: 'Speaking', level: 4 } })).code, 200);   // Speaking has no bank, so the 1-5 rubric stays
});

test('the question bank: only Admin / Principal; new questions are drafts; approving puts them in use; a teacher never sees the key', async () => {
  const e = boot({ bank: false });
  const q = { className: '8th', subject: 'Maths', skill: '', level: 2, text: 'What is 9 x 6?', options: ['54', '45', '56', '63'], correct: 0, topic: 'Ch 1 Multiplication' };
  assert.equal((await call(e.routes, 'POST /api/learning-support/qbank', { user: U.teacher, body: q })).code, 403);
  assert.equal((await call(e.routes, 'GET /api/learning-support/qbank', { user: U.teacher })).code, 403);
  const add = await call(e.routes, 'POST /api/learning-support/qbank', { user: U.admin, body: q }); assert.equal(add.code, 200); assert.equal(e.db.qbank[0].status, 'draft');
  assert.equal((await call(e.routes, 'POST /api/learning-support/qbank', { user: U.admin, body: { ...q, topic: '' } })).code, 400);
  const bulk = await call(e.routes, 'POST /api/learning-support/qbank', { user: U.admin, body: { className: '8th', subject: 'Maths', skill: '', bulk: '3 | What is 2 + 2 ? | 3 | 4 | 5 | 6 | B | Ch1\nbad line' } });
  assert.equal(bulk.body.saved, 1); assert.equal(bulk.body.errors.length, 1);
  const id = e.db.qbank[0].id;
  assert.equal((await call(e.routes, 'POST /api/learning-support/qbank/' + id + '/approve', { user: U.teacher, params: { id, action: 'approve' } })).code, 403);
  { const ap = await call(e.routes, 'POST /api/learning-support/qbank/' + id + '/approve', { user: U.principal, params: { id, action: 'approve' } }); assert.equal(ap.body.done, 1, JSON.stringify(ap.body)); }
  assert.equal(e.db.qbank[0].status, 'approved'); assert.equal(e.db.qbank[0].approved_by, 'Principal');
  const ed = await call(e.routes, 'PUT /api/learning-support/qbank/' + id, { user: U.principal, params: { id }, body: { level: 2, text: 'What is 9 x 6 equal to?', options: ['54', '45', '56'], correct: 0, topic: 'Ch 1' } });
  assert.equal(ed.code, 200); assert.equal(e.db.qbank[0].status, 'draft');                       // an edited question must be approved again
  const list = await call(e.routes, 'GET /api/learning-support/qbank', { user: U.principal, query: { className: '8th', subject: 'Maths', skill: '' } });
  assert.equal(list.code, 200); assert.ok(list.body.list.every((x) => x.correct !== undefined)); assert.ok(list.body.coverage.length >= 1);
  const rdy = await call(e.routes, 'GET /api/learning-support/tests/ready', { user: U.teacher, query: { className: '8th', subject: 'Maths', skill: '' } });
  assert.equal(rdy.body.ready, false); assert.ok(!('counts' in rdy.body));
});

test('review: a rushed test and an identical-scores class are flagged for the Principal; teachers cannot open it', async () => {
  const e = boot(); const id = await runTest(e, U.teacher, 's1', () => true);
  e.db.tests[0].started_ms = Date.now() - 20000;                                                  // 20 seconds for 10 questions
  const f = await call(e.routes, 'POST /api/learning-support/tests/' + id + '/finish', { user: U.teacher, params: { id } });
  assert.deepEqual(f.body.result.flags, []);                                                      // the teacher is not shown the warning
  const rv = await call(e.routes, 'GET /api/learning-support/tests/review', { user: U.principal });
  assert.equal(rv.code, 200); assert.ok(rv.body.tests[0].flags.some((x) => /fast/.test(x)));
  assert.equal((await call(e.routes, 'GET /api/learning-support/tests/review', { user: U.teacher })).code, 403);
});
