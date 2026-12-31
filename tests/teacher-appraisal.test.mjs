// Teacher Appraisal add-on: rules and routes (with an in-memory stand-in for the database).   Run:  node tests/teacher-appraisal.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as A from '../addons/teacher-appraisal.js';
import { test, done } from './helpers.mjs';

/* ---------- pure rules ---------- */
test('settings: minimum answers can never be set below 5, weights are kept sane', () => {
  assert.equal(A.normalizeSettings({ minResponses: 1 }).minResponses, 10, 'out of range falls back to the default');
  assert.equal(A.normalizeSettings({ minResponses: 5 }).minResponses, 5);
  assert.equal(A.normalizeSettings({ minResponses: 80 }).minResponses, 10);
  const w = A.normalizeSettings({ weights: { results: 50, visits: 'x', survey: -4, record: 500 } }).weights;
  assert.deepEqual(w, { ...A.DEFAULT_WEIGHTS, results: 50 }, 'bad values fall back to each default; new factors keep theirs');
  const zero = {}; Object.keys(A.DEFAULT_WEIGHTS).forEach((k) => { zero[k] = 0; });
  assert.deepEqual(A.normalizeSettings({ weights: zero }).weights, A.DEFAULT_WEIGHTS);
  assert.deepEqual(A.normalizeSettings({ weights: A.OLD_WEIGHTS }).weights, A.DEFAULT_WEIGHTS, 'an untouched first-version copy is upgraded');
  assert.equal(A.normalizeSettings({ weights: { ...A.OLD_WEIGHTS, results: 40 } }).weights.results, 40, 'a customised copy is kept');
  assert.equal(Object.values(A.DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0), 100);
  assert.equal(A.normalizeSettings({}).ranking, false, 'ranked list is off unless switched on');
});
const goodVisit = () => ({ staffId: 't1', date: '2026-12-01', className: '8th', section: 'A', subject: 'Maths', ratings: { planning: 3, explain: 4, engage: 3, manage: 3, notebooks: 2, aids: 3 }, strengths: 'Clear board work', improve: 'Ask more students' });
test('visit form: every rating, a strength and an improvement are required; no future dates', () => {
  assert.ok(A.validateVisit(goodVisit(), '2026-12-10').ok);
  const noRating = goodVisit(); delete noRating.ratings.aids; assert.ok(A.validateVisit(noRating, '2026-12-10').error);
  const bad = goodVisit(); bad.ratings.aids = 5; assert.ok(A.validateVisit(bad, '2026-12-10').error);
  const noText = goodVisit(); noText.improve = ' '; assert.ok(A.validateVisit(noText, '2026-12-10').error);
  const future = goodVisit(); future.date = '2026-12-31'; assert.ok(/future/.test(A.validateVisit(future, '2026-12-10').error));
});
test('visit average counts every observer equally and ignores cancelled forms', () => {
  const r = (obs, v, voided) => ({ observerId: obs, voided, ratings: { planning: v, explain: v, engage: v, manage: v, notebooks: v, aids: v } });
  const g = A.aggregateVisits([r('p', 4), r('p', 4), r('p', 4), r('h', 2), r('x', 1, true)]);
  assert.equal(g.visits, 4); assert.equal(g.observers, 2); assert.equal(g.avg, 3, 'principal 4.0 and head 2.0 weigh the same, not 3 visits to 1');
  assert.equal(A.aggregateVisits([r('p', 3)]).needsSecondObserver, true);
  assert.equal(A.aggregateVisits([]).avg, null);
});
test('student feedback: averages appear only when enough students answered', () => {
  const rows = (n) => Array.from({ length: n }, () => ({ answers: [4, 3, 4, 3, 4, 3, 4, 3] }));
  const few = A.aggregateSurvey(rows(9), 10); assert.equal(few.hidden, true); assert.equal(few.avg, undefined); assert.equal(few.perQ, undefined);
  const ok = A.aggregateSurvey(rows(10), 10); assert.equal(ok.hidden, false); assert.equal(ok.avg, 3.5);
  assert.equal(A.validateSurveyAnswers([1, 2, 3, 4, 1, 2, 3, 4]).join(''), '12341234');
  assert.equal(A.validateSurveyAnswers([1, 2, 3, 4, 1, 2, 3]), null); assert.equal(A.validateSurveyAnswers([1, 2, 3, 4, 1, 2, 3, 9]), null);
});
test('which teachers a student can rate, and from which class', () => {
  const subjects = [{ name: 'Maths', className: '8th Class', sections: ['A', 'B'], sectionStaff: { A: ['t1'], B: ['t2'] } }, { name: 'Telugu', className: '8th Class', sections: ['A'], staffIds: ['t3'] }, { name: 'Art', className: '8th Class', sections: ['A'], sectionStaff: { A: ['t4'] }, countable: false }, { name: 'Maths', className: '9th Class', sections: ['A'], sectionStaff: { A: ['t9'] } }];
  assert.deepEqual(A.teachersOfStudent(subjects, '8th Class', 'A').map(t => t.teacherId + ':' + t.subject), ['t1:Maths', 't3:Telugu', 't4:Art'].filter(x => !x.endsWith('Art')));
  assert.equal(A.classNumber('10th Class'), 10); assert.equal(A.classNumber('LKG'), 0); assert.equal(A.classNumber('Class 6'), 6);
});
test('who may do what by default: Admin and Principal; a teacher only their own', () => {
  assert.equal(A.canRecordVisit('Principal'), true); assert.equal(A.canRecordVisit('Teacher'), false); assert.equal(A.canManage('Accountant'), false);
  assert.equal(A.canSeeAll('Principal'), true); assert.equal(A.canSeeAll('Teacher'), false);
  assert.equal(A.canSeeAll('Teacher', { staff_appraisal_all: { view: true } }), true, 'a school can grant it in Roles & Permissions');
  assert.equal(A.canRecordVisit('Principal', { staff_appraisal: { create: false } }), false, 'and can take it away');
  assert.equal(A.canSeeRanking('Principal'), true); assert.equal(A.canSeeRanking('Teacher'), false);
  assert.equal(A.canSeeRanking('Accountant'), false, 'the ranked list is for Admin and Principal only, even with the all-teachers permission');
});

/* ---------- routes against an in-memory database ---------- */
function makeDb() {
  const t = {};
  const rows = (n) => (t[n] = t[n] || []);
  const run = async (strings, ...vals) => {
    let q = strings[0]; for (let i = 0; i < vals.length; i++) q += '?' + strings[i + 1];
    q = q.replace(/\s+/g, ' ').trim();
    let m;
    if (/^(CREATE TABLE|ALTER TABLE)/i.test(q)) return [];
    const upsert = /ON DUPLICATE KEY UPDATE/i.test(q); q = q.replace(/ ON DUPLICATE KEY UPDATE.*$/i, '');
    if ((m = /^INSERT INTO (\w+) \(([^)]+)\) VALUES \((.+)\)$/i.exec(q))) {
      const cols = m[2].split(',').map(s => s.trim()); const tokens = m[3].split(',').map(s => s.trim()); let vi = 0; const row = {};
      cols.forEach((c, i) => { row[c] = tokens[i] === '?' ? vals[vi++] : tokens[i]; });
      const pk = { appraisal_survey_done: ['term', 'student_id', 'teacher_id', 'subject'], appraisal_settings: ['k'] }[m[1]] || ['id'];
      const ex = rows(m1(q)).find(r => pk.every(k => String(r[k]) === String(row[k])));
      if (ex) { if (upsert) { Object.assign(ex, row); return []; } const e = new Error('Duplicate entry'); e.code = 'ER_DUP_ENTRY'; throw e; }
      if (!/^appraisal_(survey|settings)/.test(m1(q))) { row.created_at = row.created_at || new Date(); if (row.voided === undefined) row.voided = 0; } rows(m1(q)).push(row); return [];
    }
    if ((m = /^UPDATE (\w+) SET (.+) WHERE (\w+) = \?$/i.exec(q))) {
      const sets = m[2].split(',').map(s => s.trim()); let vi = 0; const patch = {};
      sets.forEach(s => { const [c, v] = s.split('=').map(x => x.trim()); patch[c] = v === '?' ? vals[vi++] : (v === 'NOW()' ? new Date() : v); });
      const key = vals[vi]; rows(m[1]).filter(r => String(r[m[3]]) === String(key)).forEach(r => Object.assign(r, patch)); return [];
    }
    if ((m = /^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY .+?)?(?: LIMIT \d+)?$/i.exec(q))) {
      let out = rows(m[2]).slice(); let vi = 0;
      (m[3] ? m[3].split(/ AND /i) : []).forEach(c => {
        c = c.trim(); let mm;
        if ((mm = /^\((\w+) = \? OR \w+ IS NULL\)$/.exec(c))) { const val = vals[vi++]; out = out.filter(r => r[mm[1]] == null || String(r[mm[1]]) === String(val)); return; }
        if ((mm = /^(\w+) >= \?$/.exec(c))) { const val = vals[vi++]; out = out.filter(r => String(r[mm[1]]).slice(0, 10) >= String(val)); return; }
        mm = /^(\w+) = (\?|0)$/.exec(c); const col = mm[1]; const val = mm[2] === '?' ? vals[vi++] : 0;
        out = out.filter(r => String(r[col]) === String(val));
      });
      return out;
    }
    throw new Error('fake db cannot run: ' + q);
  };
  const m1 = (q) => /(?:INTO|UPDATE|FROM) (\w+)/i.exec(q)[1];
  run.t = t; return run;
}
function makeApp() {
  const routes = {};
  const app = {}; ['get', 'post', 'put'].forEach(v => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; });
  return { app, routes };
}
const call = async (routes, key, { user, params = {}, query = {}, body = {} }) => {
  const h = routes[key.replace(/:\w+/g, (x) => x)] || routes[Object.keys(routes).find(k => k.split(' ')[0] === key.split(' ')[0] && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(key.split(' ')[1]))];
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await h({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
const U = {
  admin: { id: 'u-admin', role: 'Admin', name: 'Venu' }, principal: { id: 'u-pr', role: 'Principal', name: 'Principal' },
  t1: { id: 'u-t1', role: 'Teacher', name: 'Anil' }, t2: { id: 'u-t2', role: 'Teacher', name: 'Bhavani' },
  s1: { id: 'u-s1', role: 'Student', name: 'Child 1' }, p2: { id: 'u-p2', role: 'Parent', name: 'Parent 2' },
};
function boot({ on = true, override, flags } = {}) {
  const sql = makeDb(); const { app, routes } = makeApp();
  sql.t.staff = [{ id: 't1', first_name: 'Anil', last_name: 'Rao' }, { id: 't2', first_name: 'Bhavani', last_name: 'Reddy' }];
  sql.t.students = [{ id: 'k1', class_name: '8th Class', section: 'A' }, { id: 'k2', class_name: '3rd Class', section: 'A' }];
  const audits = [];
  const links = { 'u-s1': ['k1'], 'u-p2': ['k2'] };
  const staffOf = { 'u-t1': 't1', 'u-t2': 't2' };
  const subjects = [{ name: 'Maths', className: '8th Class', sections: ['A'], sectionStaff: { A: ['t1'] } }, { name: 'Science', className: '8th Class', sections: ['A'], sectionStaff: { A: ['t2'] } }, { name: 'Maths', className: '3rd Class', sections: ['A'], sectionStaff: { A: ['t1'] } }];
  A.installRoutes(app, {
    sql, addonOn: () => on, portalFlag: flags ? async (a, k) => flags[k] === true : undefined, crypto, log() {}, today: () => '2026-12-10',
    myStudents: async (req) => (links[req.authUser.id] || []).map(id => ({ id, name: id })),
    getRoleOverride: async () => override, getMyStaffRow: async (uid) => (staffOf[uid] ? { id: staffOf[uid] } : null),
    auditNote: async (...a) => { audits.push(a); }, kvGet: async (k, d) => (k === 'master-subjects' ? subjects : d),
  });
  return { sql, routes, audits };
}
const visitBody = (extra) => Object.assign({ staffId: 't1', date: '2026-12-01', className: '8th Class', section: 'A', subject: 'Maths', ratings: { planning: 3, explain: 4, engage: 3, manage: 3, notebooks: 2, aids: 3 }, strengths: 'Clear board work', improve: 'Ask more students' }, extra);

const run = async () => {
  const results = [];
  const t = (name, fn) => results.push([name, fn]);
  t('a school without the add-on is refused everywhere', async () => {
    const e = boot({ on: false });
    for (const k of ['GET /api/appraisal/settings', 'GET /api/appraisal/visits', 'GET /api/appraisal/summary']) { const r = await call(e.routes, k, { user: U.admin }); assert.equal(r.code, 403); assert.equal(r.body.planRestricted, true); }
  });
  t('visits: principal records; a teacher cannot; nobody records one about themselves; duplicates and future dates are refused', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits', { user: U.t2, body: visitBody() })).code, 403);
    const ok = await call(e.routes, 'POST /api/appraisal/visits', { user: U.principal, body: visitBody() }); assert.equal(ok.code, 200);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits', { user: U.principal, body: visitBody() })).code, 409);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits', { user: U.principal, body: visitBody({ date: '2026-12-31' }) })).code, 400);
    const self = await call(e.routes, 'POST /api/appraisal/visits', { user: Object.assign({}, U.admin), body: visitBody({ staffId: 'none' }) }); assert.equal(self.code, 400, 'unknown teacher');
    assert.ok(e.audits.some(a => a[3] === 'teacher-appraisal-visit'), 'every visit is written to the audit log');
  });
  t('visits: a teacher sees only their own; managers see everyone; no edit route exists', async () => {
    const e = boot();
    await call(e.routes, 'POST /api/appraisal/visits', { user: U.principal, body: visitBody() });
    await call(e.routes, 'POST /api/appraisal/visits', { user: U.principal, body: visitBody({ staffId: 't2' }) });
    assert.equal((await call(e.routes, 'GET /api/appraisal/visits', { user: U.t1 })).body.visits.length, 1);
    assert.equal((await call(e.routes, 'GET /api/appraisal/visits', { user: U.t1, query: { staffId: 't2' } })).code, 403);
    assert.equal((await call(e.routes, 'GET /api/appraisal/visits', { user: U.principal })).body.visits.length, 2);
    assert.ok(!Object.keys(e.routes).some(k => k.startsWith('PUT /api/appraisal/visits') || k.startsWith('DELETE')), 'a saved form cannot be edited or deleted');
  });
  t('visits: the teacher replies once; others cannot reply; cancelling needs a reason and removes it from the score', async () => {
    const e = boot();
    await call(e.routes, 'POST /api/appraisal/visits', { user: U.principal, body: visitBody() });
    const id = e.sql.t.appraisal_visits[0].id;
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits/:id/reply', { user: U.t2, params: { id }, body: { text: 'Thank you' } })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits/:id/reply', { user: U.t1, params: { id }, body: { text: 'Thank you, noted' } })).code, 200);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits/:id/reply', { user: U.t1, params: { id }, body: { text: 'Again' } })).code, 409);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits/:id/void', { user: U.t1, params: { id }, body: { reason: 'I do not like it' } })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits/:id/void', { user: U.principal, params: { id }, body: { reason: 'x' } })).code, 400);
    assert.equal((await call(e.routes, 'POST /api/appraisal/visits/:id/void', { user: U.principal, params: { id }, body: { reason: 'Wrong teacher selected' } })).code, 200);
    const s = await call(e.routes, 'GET /api/appraisal/summary', { user: U.principal });
    assert.equal(s.body.people.t1.visits.visits, 0); assert.equal(s.body.people.t1.visits.avg, null);
  });
  const openSurvey = async (e) => { assert.equal((await call(e.routes, 'PUT /api/appraisal/settings', { user: U.principal, body: { surveyOpen: true, term: 'Term 1' } })).code, 200); };
  t('feedback: closed until opened; a child sees only their own class teachers; younger classes are left out', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'GET /api/appraisal/survey/open', { user: U.s1 })).body.open, false);
    await openSurvey(e);
    const o = await call(e.routes, 'GET /api/appraisal/survey/open', { user: U.s1 });
    assert.deepEqual(o.body.items.map(i => i.teacherId + ':' + i.subject), ['t1:Maths', 't2:Science']);
    assert.equal((await call(e.routes, 'GET /api/appraisal/survey/open', { user: U.p2 })).body.items.length, 0, 'class 3 is below the minimum class');
  });
  t('feedback: one answer per child per teacher, only for a linked child, impersonation refused', async () => {
    const e = boot(); await openSurvey(e);
    const body = { studentId: 'k1', teacherId: 't1', subject: 'Maths', answers: [4, 4, 3, 3, 4, 4, 3, 3] };
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: Object.assign({}, U.s1, { impersonatedBy: 'u-admin' }), body })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.s1, body })).code, 200);
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.s1, body })).code, 409);
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.p2, body: Object.assign({}, body, { teacherId: 't2', subject: 'Science' }) })).code, 403, "someone else's child");
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.s1, body: Object.assign({}, body, { teacherId: 't2', subject: 'Maths' }) })).code, 400, 'that teacher does not teach that subject to this child');
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.s1, body: Object.assign({}, body, { teacherId: 't2', subject: 'Science', answers: [4, 4] }) })).code, 400);
    assert.equal((await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.t1, body })).code, 403, 'a teacher cannot rate');
  });
  t('feedback is anonymous: the answer rows hold no student, no time and no class', async () => {
    const e = boot(); await openSurvey(e);
    await call(e.routes, 'POST /api/appraisal/survey/submit', { user: U.s1, body: { studentId: 'k1', teacherId: 't1', subject: 'Maths', answers: [4, 4, 3, 3, 4, 4, 3, 3] } });
    const a = e.sql.t.appraisal_survey_answers[0];
    assert.deepEqual(Object.keys(a).sort(), ['answers', 'id', 'subject', 'teacher_id', 'term', 'year_label']);
    assert.equal(a.year_label, '2026-27', 'only the school year is kept, never a date');
    assert.ok(!JSON.stringify(a).includes('k1') && !JSON.stringify(a).includes('u-s1'), 'no student identity in the answer row');
    assert.equal(typeof e.sql.t.appraisal_survey_done[0].day, 'string', 'the "done" row keeps a date only');
  });
  t('feedback results: hidden below the minimum, averages at the minimum, and a teacher sees only their own', async () => {
    const e = boot(); await openSurvey(e);
    const rows = e.sql.t.appraisal_survey_answers = [];
    for (let i = 0; i < 9; i++) rows.push({ id: 'a' + i, term: 'Term 1', teacher_id: 't1', subject: 'Maths', answers: '43434343' });
    let s = await call(e.routes, 'GET /api/appraisal/summary', { user: U.t1 });
    assert.equal(s.body.people.t1.survey.hidden, true); assert.equal(s.body.people.t1.survey.avg, undefined);
    rows.push({ id: 'a9', term: 'Term 1', teacher_id: 't1', subject: 'Maths', answers: '43434343' });
    s = await call(e.routes, 'GET /api/appraisal/summary', { user: U.t1 });
    assert.equal(s.body.people.t1.survey.hidden, false); assert.equal(s.body.people.t1.survey.avg, 3.5);
    assert.deepEqual(Object.keys(s.body.people), ['t1'], "a teacher's summary holds nobody else");
    const m = await call(e.routes, 'GET /api/appraisal/summary', { user: U.principal }); assert.deepEqual(Object.keys(m.body.people).sort(), ['t1', 't2']);
    assert.equal((await call(e.routes, 'GET /api/appraisal/summary', { user: U.s1 })).code, 403, 'students and parents never see appraisal results');
  });
  t('the ranked list: off by default; when on, only Admin and Principal get the flag', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'GET /api/appraisal/summary', { user: U.principal })).body.ranking, false);
    await call(e.routes, 'PUT /api/appraisal/settings', { user: U.admin, body: { ranking: true } });
    assert.equal((await call(e.routes, 'GET /api/appraisal/summary', { user: U.principal })).body.ranking, true);
    assert.equal((await call(e.routes, 'GET /api/appraisal/summary', { user: U.t1 })).body.ranking, false);
  });
  t('settings: only a manager changes them, within safe limits, and every change is audited', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'PUT /api/appraisal/settings', { user: U.t1, body: { minResponses: 5 } })).code, 403);
    const r = await call(e.routes, 'PUT /api/appraisal/settings', { user: U.principal, body: { minResponses: 2, weights: { results: 40 } } });
    assert.equal(r.body.settings.minResponses, 10, 'a value below 5 is not accepted'); assert.equal(r.body.settings.weights.results, 40); assert.equal(r.body.settings.weights.visits, 13);
    assert.ok(e.audits.some(a => a[3] === 'teacher-appraisal-settings'));
  });
  t('training and growth plan: manager writes, teacher reads and acknowledges their own', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'POST /api/appraisal/training', { user: U.t1, body: { staffId: 't1', title: 'CPD course', hours: 6, date: '2026-11-20' } })).code, 403, 'a teacher cannot add their own hours');
    assert.equal((await call(e.routes, 'POST /api/appraisal/training', { user: U.principal, body: { staffId: 't1', title: 'CPD course', hours: 6, date: '2026-11-20' } })).code, 200);
    assert.equal((await call(e.routes, 'POST /api/appraisal/training', { user: U.principal, body: { staffId: 't1', title: 'CPD course', hours: 0, date: '2026-11-20' } })).code, 400);
    assert.equal((await call(e.routes, 'POST /api/appraisal/plans', { user: U.principal, body: { staffId: 't1', year: '2026-27', strengths: 'Patient', focus: 'Use of activities', actions: 'Attend workshop in Term 2' } })).code, 200);
    const mine = (await call(e.routes, 'GET /api/appraisal/summary', { user: U.t1 })).body.people.t1;
    assert.equal(mine.trainingHours, 6); assert.equal(mine.plan.year, '2026-27'); assert.ok(!mine.plan.acknowledgedAt);
    assert.equal((await call(e.routes, 'POST /api/appraisal/plans/:id/acknowledge', { user: U.t2, params: { id: mine.plan.id } })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/appraisal/plans/:id/acknowledge', { user: U.t1, params: { id: mine.plan.id } })).code, 200);
    assert.ok((await call(e.routes, 'GET /api/appraisal/summary', { user: U.t1 })).body.people.t1.plan.acknowledgedAt);
    assert.equal((await call(e.routes, 'GET /api/appraisal/training', { user: U.t1, query: { staffId: 't2' } })).code, 403);
  });
  t('Roles & Permissions: a role switched off for teacher profiles is refused, Admin never locked out', async () => {
    const e = boot({ override: { staff_appraisal: { view: false } } });
    assert.equal((await call(e.routes, 'GET /api/appraisal/summary', { user: U.t1 })).code, 403);
    assert.equal((await call(e.routes, 'GET /api/appraisal/summary', { user: U.admin })).code, 200);
  });
  t('appraisal year: last year\'s visits, training and feedback do not count in this year\'s profile', async () => {
    const e = boot();
    assert.deepEqual(A.appraisalYear({}, '2026-12-10'), { start: '2026-06-01', label: '2026-27' });
    assert.deepEqual(A.appraisalYear({}, '2027-03-05'), { start: '2026-06-01', label: '2026-27' });
    assert.deepEqual(A.appraisalYear({ yearStart: '2026-04-01', yearLabel: 'AY 26' }, '2026-12-10'), { start: '2026-04-01', label: 'AY 26' });
    const t = e.sql.t;
    t.appraisal_visits = [{ id: 'old', staff_id: 't1', observer_id: 'o1', visit_date: '2025-09-01', ratings: JSON.stringify({ planning: 1, explain: 1, engage: 1, manage: 1, notebooks: 1, aids: 1 }), voided: 0 }];
    t.appraisal_training = [{ id: 'x', staff_id: 't1', hours: 30, attended_on: '2025-10-01', voided: 0 }, { id: 'y', staff_id: 't1', hours: 6, attended_on: '2026-09-01', voided: 0 }];
    t.appraisal_survey_answers = [];
    for (let i = 0; i < 10; i++) t.appraisal_survey_answers.push({ id: 'o' + i, term: 'Term 1', teacher_id: 't1', subject: 'Maths', answers: '11111111', year_label: '2025-26' });
    const p = (await call(e.routes, 'GET /api/appraisal/summary', { user: U.principal })).body;
    assert.equal(p.year.label, '2026-27');
    assert.equal(p.people.t1.visits.visits, 0, 'last year\'s visit is not counted');
    assert.equal(p.people.t1.trainingHours, 6, 'only this year\'s hours');
    assert.equal(p.people.t1.survey.n, 0, 'last year\'s feedback is not counted');
  });
  t('My Growth and the feedback card stay closed until the school switches them on (Admin Tools); managers are never blocked', async () => {
    const off = boot({ flags: {} });
    assert.equal((await call(off.routes, 'GET /api/appraisal/summary', { user: U.t1 })).code, 403, 'a plain teacher cannot open their own profile while it is off');
    assert.equal((await call(off.routes, 'GET /api/appraisal/summary', { user: U.principal })).code, 200);
    const fb = await call(off.routes, 'GET /api/appraisal/survey/open', { user: U.p2 }); assert.equal(fb.body.open, false);
    assert.equal((await call(off.routes, 'POST /api/appraisal/survey/submit', { user: U.p2, body: {} })).code, 403);
    const on = boot({ flags: { myGrowth: true, teacherFeedback: true } });
    assert.equal((await call(on.routes, 'GET /api/appraisal/summary', { user: U.t1 })).code, 200);
  });
  for (const [name, fn] of results) { try { await fn(); console.log('  ok   ' + name); } catch (e) { console.error('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; } }
};
await run();
done();

// deploy-sync 2026-12-31
