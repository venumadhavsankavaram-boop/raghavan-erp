// Admissions & Retention add-on: rules, permissions, anonymity and wiring.   Run:  node tests/admissions-retention.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as A from '../addons/admissions-retention.js';
import { test, done } from './helpers.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/* ---------- pure rules ---------- */
test('school year: June starts a new year', () => {
  assert.equal(A.yearLabel('2026-12-11'), '2026-27'); assert.equal(A.yearLabel('2027-03-01'), '2026-27'); assert.equal(A.yearLabel('2027-06-01'), '2027-28');
  assert.equal(A.yearStartOf('2027-03-01'), '2026-06-01'); assert.equal(A.previousYearLabel('2026-27'), '2025-26');
});
test('settings are kept sane', () => {
  const s = A.normalizeSettings({ followUpHours: 0, minResponses: 2, rewardMax: -5, capacity: { '5th Class': 40, bad: 'x', '6th': -1 }, surveyOpen: 'yes' });
  assert.equal(s.followUpHours, 1); assert.equal(s.minResponses, 5); assert.equal(s.rewardMax, 0); assert.deepEqual(s.capacity, { '5th Class': 40 }); assert.equal(s.surveyOpen, true);
  assert.equal(A.normalizeSettings({}).followUpHours, 24);
});
test('enquiry stage and the older status always agree', () => {
  assert.equal(A.statusFromStage('New'), 'New'); ['Contacted', 'Visited', 'Interaction', 'Offered'].forEach(s => assert.equal(A.statusFromStage(s), 'Contacted'));
  assert.equal(A.statusFromStage('Admitted'), 'Converted'); assert.equal(A.statusFromStage('Lost'), 'Declined');
  assert.equal(A.stageFromStatus('Converted'), 'Admitted'); assert.equal(A.stageFromStatus('Declined'), 'Lost'); assert.equal(A.stageFromStatus(undefined), 'New');
});
test('an enquiry is late when unanswered too long or its follow-up date passed', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  assert.equal(A.enquiryLate({ stage: 'New', createdAt: '2026-12-10T08:00:00Z' }, now, 24, '2026-12-11').late, true);
  assert.equal(A.enquiryLate({ stage: 'New', createdAt: '2026-12-11T08:00:00Z' }, now, 24, '2026-12-11').late, false);
  assert.equal(A.enquiryLate({ stage: 'Visited', nextFollowUp: '2026-12-10' }, now, 24, '2026-12-11').late, true);
  assert.equal(A.enquiryLate({ stage: 'Visited', nextFollowUp: '2026-12-12' }, now, 24, '2026-12-11').late, false);
  assert.equal(A.enquiryLate({ stage: 'Lost', nextFollowUp: '2026-01-01' }, now, 24, '2026-12-11').late, false, 'closed enquiries are never late');
  assert.equal(A.enquiryLate({ stage: 'Admitted', createdAt: '2020-01-01T00:00:00Z' }, now, 24, '2026-12-11').late, false);
});
test('tracker form: Admitted only through linking a student; Lost needs a reason; no past follow-up dates', () => {
  const t = '2026-12-11';
  assert.ok(/link/i.test(A.validateTrack({ stage: 'Admitted' }, t).error));
  assert.ok(A.validateTrack({ stage: 'Lost' }, t).error); assert.ok(A.validateTrack({ stage: 'Lost', lostReason: 'Made up' }, t).error);
  assert.equal(A.validateTrack({ stage: 'Lost', lostReason: 'Fee is too high' }, t).ok.lostReason, 'Fee is too high');
  assert.ok(A.validateTrack({ stage: 'Visited', nextFollowUp: '2026-12-01' }, t).error); assert.ok(A.validateTrack({ nextFollowUp: '31-12-2026' }, t).error);
  assert.equal(A.validateTrack({ stage: 'Visited', nextFollowUp: '2026-12-15', source: 'Walk-in' }, t).ok.source, 'Walk-in');
  assert.ok(A.validateTrack({ source: 'Telepathy' }, t).error); assert.ok(A.validateTrack({ referralCode: 'hello' }, t).error);
  assert.equal(A.validateTrack({ referralCode: 'ref-abc123' }, t).ok.referralCode, 'REF-ABC123');
});
test('a new walk-in enquiry needs name, a real phone, child, and a source', () => {
  const ok = { parentName: 'Ravi', parentPhone: '98765 43210', studentName: 'Sai', applyingGrade: '1st Class', source: 'Walk-in' };
  assert.ok(A.validateNewEnquiry(ok).ok);
  assert.ok(A.validateNewEnquiry(Object.assign({}, ok, { parentPhone: '12345' })).error); assert.ok(A.validateNewEnquiry(Object.assign({}, ok, { source: '' })).error);
  assert.ok(A.validateNewEnquiry(Object.assign({}, ok, { parentName: ' ' })).error);
});
test('funnel counts each enquiry once, by source, with conversion and reasons for loss', () => {
  const rows = [{ stage: 'Admitted', source: 'Walk-in', applyingGrade: '1st', firstReplyHours: 2 }, { stage: 'Lost', source: 'Walk-in', lostReason: 'Fee is too high', firstReplyHours: 30 }, { stage: 'Visited', source: '' }, { stage: 'New', source: 'Website' }];
  const f = A.funnel(rows);
  assert.equal(f.total, 4); assert.equal(f.admitted, 1); assert.equal(f.open, 2); assert.equal(f.conversionPct, 25);
  assert.equal(f.bySource['Walk-in'].total, 2); assert.equal(f.bySource['Not recorded'].total, 1); assert.deepEqual(f.lostReasons, { 'Fee is too high': 1 });
  assert.equal(f.medianFirstReplyHours, 30); assert.equal(A.funnel([]).conversionPct, 0);
});
test('reason for leaving: required, from the list, Other needs words, no future date', () => {
  const t = '2026-12-11';
  assert.ok(A.validateLeaving({ studentId: 's1', reason: 'Because' }, t).error); assert.ok(A.validateLeaving({ reason: 'Fee / cost' }, t).error);
  assert.ok(A.validateLeaving({ studentId: 's1', reason: 'Other', detail: 'x' }, t).error);
  assert.equal(A.validateLeaving({ studentId: 's1', reason: 'Fee / cost' }, t).ok.leftOn, t);
  assert.ok(A.validateLeaving({ studentId: 's1', reason: 'Fee / cost', leftOn: '2027-01-01' }, t).error);
});
test('parent call: result needed, and a few words when the family is unsure or may leave', () => {
  const t = '2026-12-11';
  assert.ok(A.validateCall({ studentId: 's1', outcome: 'May leave' }, t).error); assert.ok(A.validateCall({ studentId: 's1' }, t).error);
  assert.ok(A.validateCall({ studentId: 's1', outcome: 'Will stay' }, t).ok); assert.ok(A.validateCall({ studentId: 's1', outcome: 'Will stay', followUp: '2026-01-01' }, t).error);
  assert.equal(A.callStatus(null, t).state, 'none'); assert.equal(A.callStatus({ outcome: 'Not sure', followUp: '2026-12-10' }, t).state, 'due');
  assert.equal(A.callStatus({ outcome: 'May leave', followUp: '' }, t).state, 'risk'); assert.equal(A.callStatus({ outcome: 'Will stay', followUp: '' }, t).state, 'ok');
});
test('referral codes are stable, readable and accepted by the form rule', () => {
  const c = A.referralCodeFor('stu-1'); assert.equal(c, A.referralCodeFor('stu-1')); assert.match(c, /^REF-[A-Z0-9]{6}$/); assert.notEqual(c, A.referralCodeFor('stu-2'));
  assert.ok(A.validateTrack({ referralCode: c }, '2026-12-11').ok); assert.ok(!/[01OIl]/.test(c.slice(4)), 'no look-alike characters');
});
test('reward steps: approve, then apply with an amount under the limit and a reference; rejected needs a reason; nothing skips a step', () => {
  const set = A.normalizeSettings({ rewardMax: 3000 });
  assert.ok(A.rewardStep({ status: 'Pending' }, 'apply', { amount: 1000, reference: 'CC-1' }, set).error, 'cannot apply before approval');
  assert.equal(A.rewardStep({ status: 'Pending' }, 'approve', {}, set).ok.status, 'Approved');
  assert.ok(A.rewardStep({ status: 'Approved' }, 'approve', {}, set).error);
  assert.ok(A.rewardStep({ status: 'Approved' }, 'apply', { amount: 0, reference: 'CC-1' }, set).error);
  assert.ok(A.rewardStep({ status: 'Approved' }, 'apply', { amount: 3001, reference: 'CC-1' }, set).error, 'over the limit');
  assert.ok(A.rewardStep({ status: 'Approved' }, 'apply', { amount: 1000, reference: 'x' }, set).error, 'reference needed');
  assert.deepEqual(A.rewardStep({ status: 'Approved' }, 'apply', { amount: 1000.456, reference: 'CC-1' }, set).ok, { status: 'Applied', amount: 1000.46, reference: 'CC-1' });
  assert.ok(A.rewardStep({ status: 'Applied' }, 'reject', { note: 'long enough' }, set).error, 'an applied reward cannot be rejected');
  assert.ok(A.rewardStep({ status: 'Pending' }, 'reject', { note: 'no' }, set).error);
});
test('parent survey: results appear only with enough answers; comments and averages stay hidden before that', () => {
  const rows = (n) => Array.from({ length: n }, () => ({ answers: [4, 3, 4, 3, 4, 3, 4, 3] }));
  const few = A.aggregateSurvey(rows(9), 10, ['secret']); assert.equal(few.hidden, true); assert.equal(few.averages, undefined); assert.equal(few.comments, undefined);
  const ok = A.aggregateSurvey(rows(10), 10, ['good school']); assert.equal(ok.hidden, false); assert.equal(ok.averages[0], 4); assert.equal(ok.recommendPct, 100); assert.deepEqual(ok.comments, ['good school']);
  assert.equal(A.validateSurveyAnswers([1, 2, 3, 4, 1, 2, 3, 4]).length, 8); assert.equal(A.validateSurveyAnswers([1, 2, 3, 4, 1, 2, 3]), null); assert.equal(A.validateSurveyAnswers([1, 2, 3, 4, 1, 2, 3, 5]), null);
});
test('permissions: Admin always; Principal view/create/edit; Office Assistant view/create; others only if the matrix says so', () => {
  const k = 'adm_retention';
  assert.equal(A.can('Admin', undefined, k, 'edit'), true);
  assert.equal(A.can('Principal', undefined, k, 'edit'), true);
  assert.equal(A.can('Office Assistant', undefined, k, 'create'), true); assert.equal(A.can('Office Assistant', undefined, k, 'edit'), false);
  assert.equal(A.can('Teacher', undefined, k, 'view'), false);
  assert.equal(A.can('Teacher', { [k]: { view: true } }, k, 'view'), true);
  assert.equal(A.can('Principal', { [k]: { edit: false } }, k, 'edit'), false, 'a saved choice beats the default');
});

/* ---------- routes (with a scripted stand-in for the database) ---------- */
function makeApp() {
  const routes = {}; const app = {}; ['get', 'post', 'put'].forEach(v => { app[v] = (p, h) => { routes[v.toUpperCase() + ' ' + p] = h; }; }); return { app, routes };
}
const call = async (routes, key, { user, params = {}, query = {}, body = {} }) => {
  const [verb, p] = key.split(' ');
  const h = routes[key] || routes[Object.keys(routes).find(k => k.split(' ')[0] === verb && new RegExp('^' + k.split(' ')[1].replace(/:\w+/g, '[^/]+') + '$').test(p)) ];
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await h({ authUser: user, params, query, body, ip: '1.1.1.1' }, res); return res;
};
const U = { admin: { id: 'u-a', role: 'Admin', name: 'Venu' }, principal: { id: 'u-p', role: 'Principal', name: 'Principal' }, clerk: { id: 'u-c', role: 'Office Assistant', name: 'Clerk' },
  teacher: { id: 'u-t', role: 'Teacher', name: 'Teacher' }, parent: { id: 'u-par', role: 'Parent', name: 'Parent' }, imp: { id: 'u-a', role: 'Admin', name: 'Venu', impersonatedBy: 'x' } };
/* `answers` maps a regex to the rows a query returns; every query is recorded */
function boot({ on = true, override, answers = [], kids = [{ id: 'k1', name: 'Kid' }], flags } = {}) {
  const log = [];
  const sql = async (strings, ...vals) => { const text = strings.join('?'); log.push({ text, vals }); const hit = answers.find(([re]) => re.test(text)); const v = hit ? hit[1] : []; return typeof v === 'function' ? v(vals) : v; };
  const { app, routes } = makeApp(); const audits = [];
  A.installRoutes(app, { sql, addonOn: () => on, portalFlag: flags ? async (a, k) => flags[k] === true : undefined, crypto, log() {}, today: () => '2026-12-11', myStudents: async () => kids, getRoleOverride: async () => override, auditNote: async (...a) => { audits.push(a); } });
  return { routes, log, audits };
}
const run = async () => {
  const results = []; const t = (n, f) => results.push([n, f]);
  t('a school without the add-on is refused', async () => {
    const e = boot({ on: false });
    for (const k of ['GET /api/retention/settings', 'GET /api/retention/enquiries', 'GET /api/retention/strength']) { const r = await call(e.routes, k, { user: U.admin }); assert.equal(r.code, 403); assert.equal(r.body.planRestricted, true); }
  });
  t('signed-out, parents and unprivileged staff are kept out of the staff screens', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'GET /api/retention/enquiries', { user: null })).code, 401);
    assert.equal((await call(e.routes, 'GET /api/retention/enquiries', { user: U.parent })).code, 403);
    assert.equal((await call(e.routes, 'GET /api/retention/enquiries', { user: U.teacher })).code, 403, 'a teacher has no access unless Roles & Permissions gives it');
    const g = boot({ override: { adm_retention: { view: true } } });
    assert.equal((await call(g.routes, 'GET /api/retention/settings', { user: U.teacher })).code, 200);
  });
  t('office assistant can enter an enquiry but cannot change settings, approve rewards or admit-edit', async () => {
    const e = boot();
    const add = await call(e.routes, 'POST /api/retention/enquiries', { user: U.clerk, body: { parentName: 'Ravi', parentPhone: '9876543210', studentName: 'Sai', applyingGrade: '1st Class', source: 'Walk-in' } });
    assert.equal(add.code, 200); assert.ok(e.log.some(q => /INSERT INTO admission_inquiries/.test(q.text)));
    assert.equal((await call(e.routes, 'PUT /api/retention/settings', { user: U.clerk, body: { followUpHours: 5 } })).code, 403);
    assert.equal((await call(e.routes, 'POST /api/retention/rewards/rw1/approve', { user: U.clerk })).code, 403);
  });
  t('a new enquiry without a source is refused; a duplicate on the same day is refused', async () => {
    const e = boot({ answers: [[/SELECT id FROM admission_inquiries WHERE parent_phone/, [{ id: 'x' }]]] });
    assert.equal((await call(e.routes, 'POST /api/retention/enquiries', { user: U.admin, body: { parentName: 'R', parentPhone: '9876543210', studentName: 'S' } })).code, 400);
    assert.equal((await call(e.routes, 'POST /api/retention/enquiries', { user: U.admin, body: { parentName: 'R', parentPhone: '9876543210', studentName: 'S', source: 'Walk-in' } })).code, 409);
  });
  t('"Log in as" cannot write', async () => {
    const e = boot();
    assert.equal((await call(e.routes, 'POST /api/retention/enquiries', { user: U.imp, body: {} })).code, 403);
    assert.equal((await call(e.routes, 'PUT /api/retention/settings', { user: U.imp, body: {} })).code, 403);
  });
  t('stage change mirrors the older status and is logged and audited', async () => {
    const e = boot({ answers: [[/SELECT id, status FROM admission_inquiries/, [{ id: 'q1', status: 'New' }]], [/SELECT \* FROM adr_enquiry_track/, []]] });
    const r = await call(e.routes, 'POST /api/retention/enquiries/q1/track', { user: U.principal, params: { id: 'q1' }, body: { stage: 'Visited', source: 'Walk-in', nextFollowUp: '2026-12-15', note: 'came with father' } });
    assert.equal(r.code, 200);
    const upd = e.log.find(q => /UPDATE admission_inquiries SET status/.test(q.text)); assert.ok(upd); assert.ok(upd.vals.includes('Contacted'), 'Visited shows as Contacted in the old list');
    assert.ok(e.log.some(q => /INSERT INTO adr_log/.test(q.text))); assert.ok(e.audits.some(a => a[3] === 'retention-enquiry'));
  });
  t('an unknown referral code is refused; an admitted enquiry cannot be changed again', async () => {
    const e = boot({ answers: [[/SELECT id, status FROM admission_inquiries/, [{ id: 'q1', status: 'New' }]], [/SELECT \* FROM adr_enquiry_track/, []]] });
    assert.equal((await call(e.routes, 'POST /api/retention/enquiries/q1/track', { user: U.admin, params: { id: 'q1' }, body: { referralCode: 'REF-ZZZZZZ' } })).code, 400);
    const f = boot({ answers: [[/SELECT id, status FROM admission_inquiries/, [{ id: 'q1', status: 'Converted' }]], [/SELECT \* FROM adr_enquiry_track/, [{ stage: 'Admitted' }]]] });
    assert.equal((await call(f.routes, 'POST /api/retention/enquiries/q1/track', { user: U.admin, params: { id: 'q1' }, body: { stage: 'Lost', lostReason: 'Other' } })).code, 409);
  });
  t('admitting needs a real student, once; a referred child creates one pending reward and never rewards the family itself', async () => {
    const none = boot({ answers: [[/SELECT id FROM admission_inquiries WHERE id/, [{ id: 'q1' }]]] });
    assert.equal((await call(none.routes, 'POST /api/retention/enquiries/q1/admit', { user: U.admin, params: { id: 'q1' }, body: { studentId: 'zz' } })).code, 400);
    const ok = boot({ answers: [[/SELECT id FROM admission_inquiries WHERE id/, [{ id: 'q1' }]], [/SELECT id, class_name FROM students/, [{ id: 's9', class_name: '1st' }]],
      [/SELECT \* FROM adr_enquiry_track/, [{ stage: 'Visited', referral_code: 'REF-AAAAAA' }]], [/SELECT student_id FROM adr_referral_codes/, [{ student_id: 's1' }]]] });
    assert.equal((await call(ok.routes, 'POST /api/retention/enquiries/q1/admit', { user: U.admin, params: { id: 'q1' }, body: { studentId: 's9' } })).code, 200);
    const rw = ok.log.find(q => /INSERT INTO adr_rewards/.test(q.text)); assert.ok(rw); assert.ok(rw.vals.includes('Pending'));
    const self = boot({ answers: [[/SELECT id FROM admission_inquiries WHERE id/, [{ id: 'q1' }]], [/SELECT id, class_name FROM students/, [{ id: 's1', class_name: '1st' }]],
      [/SELECT \* FROM adr_enquiry_track/, [{ stage: 'Visited', referral_code: 'REF-AAAAAA' }]], [/SELECT student_id FROM adr_referral_codes/, [{ student_id: 's1' }]]] });
    await call(self.routes, 'POST /api/retention/enquiries/q1/admit', { user: U.admin, params: { id: 'q1' }, body: { studentId: 's1' } });
    assert.ok(!self.log.some(q => /INSERT INTO adr_rewards/.test(q.text)), 'a family cannot refer itself');
    const dup = boot({ answers: [[/SELECT id FROM admission_inquiries WHERE id/, [{ id: 'q1' }]], [/SELECT id, class_name FROM students/, [{ id: 's9' }]], [/SELECT \* FROM adr_enquiry_track/, [{ stage: 'Visited' }]],
      [/UPDATE adr_enquiry_track SET stage = 'Admitted'/, () => { const e = new Error('Duplicate entry'); e.code = 'ER_DUP_ENTRY'; throw e; }]] });
    assert.equal((await call(dup.routes, 'POST /api/retention/enquiries/q1/admit', { user: U.admin, params: { id: 'q1' }, body: { studentId: 's9' } })).code, 409, 'one student, one enquiry');
  });
  t('reason for leaving only for a student who has left; changing it needs Edit permission', async () => {
    const body = { studentId: 's1', reason: 'Fee / cost' };
    const active = boot({ answers: [[/SELECT id, status FROM students/, [{ id: 's1', status: 'Active' }]]] });
    assert.equal((await call(active.routes, 'POST /api/retention/leaving', { user: U.principal, body })).code, 400);
    const left = boot({ answers: [[/SELECT id, status FROM students/, [{ id: 's1', status: 'Transferred' }]]] });
    assert.equal((await call(left.routes, 'POST /api/retention/leaving', { user: U.clerk, body })).code, 200);
    const had = boot({ answers: [[/SELECT id, status FROM students/, [{ id: 's1', status: 'Transferred' }]], [/SELECT student_id FROM adr_leaving/, [{ student_id: 's1' }]]] });
    assert.equal((await call(had.routes, 'POST /api/retention/leaving', { user: U.clerk, body })).code, 403, 'the clerk cannot rewrite a recorded reason');
    assert.equal((await call(had.routes, 'POST /api/retention/leaving', { user: U.principal, body })).code, 200);
  });
  t('reward apply: different person from the approver unless Admin; concurrent change is refused', async () => {
    const mk = (decidedBy, afterStatus) => boot({ answers: [[/SELECT \* FROM adr_rewards/, [{ id: 'rw1', status: 'Approved', decided_by: decidedBy }]], [/SELECT status, decided_by FROM adr_rewards/, [{ status: afterStatus }]]] });
    const body = { amount: 1000, reference: 'CC-12' };
    assert.equal((await call(mk('Principal', 'Applied').routes, 'POST /api/retention/rewards/rw1/apply', { user: U.principal, params: { id: 'rw1', action: 'apply' }, body })).code, 403);
    assert.equal((await call(mk('Principal', 'Applied').routes, 'POST /api/retention/rewards/rw1/apply', { user: U.admin, params: { id: 'rw1', action: 'apply' }, body })).code, 200);
    assert.equal((await call(mk('Someone', 'Rejected').routes, 'POST /api/retention/rewards/rw1/apply', { user: U.principal, params: { id: 'rw1', action: 'apply' }, body })).code, 409);
    assert.equal((await call(mk('Someone', 'Applied').routes, 'POST /api/retention/rewards/rw1/apply', { user: U.principal, params: { id: 'rw1', action: 'apply' }, body: { amount: 999999, reference: 'CC-12' } })).code, 400);
  });
  t('parent survey is anonymous: the answers row carries no login; the done row carries no answers; answering twice is refused', async () => {
    const e = boot({ answers: [[/SELECT class_name FROM students/, [{ class_name: '5th Class' }]]] });
    await call(e.routes, 'GET /api/retention/settings', { user: U.admin });
    await call(e.routes, 'PUT /api/retention/settings', { user: U.admin, body: { surveyOpen: true } });
    const open = boot({ answers: [[/SELECT k, v FROM adr_settings/, [{ k: 'surveyOpen', v: 'true' }]], [/SELECT class_name FROM students/, [{ class_name: '5th Class' }]]] });
    const r = await call(open.routes, 'POST /api/retention/survey/submit', { user: U.parent, body: { answers: [4, 3, 4, 3, 4, 3, 4, 3], comment: 'Nice' } });
    assert.equal(r.code, 200);
    const done_ = open.log.find(q => /INSERT INTO adr_survey_done/.test(q.text)), ans = open.log.find(q => /INSERT INTO adr_survey_answers/.test(q.text));
    assert.ok(done_.vals.includes('u-par')); assert.ok(!ans.vals.includes('u-par'), 'the answers row must not hold the login'); assert.ok(!/user_id|at\b|time/i.test(ans.text.replace(/INSERT INTO adr_survey_answers \(id, term, class_name, answers, comment\)/, '')));
    assert.equal((await call(open.routes, 'POST /api/retention/survey/submit', { user: U.admin, body: { answers: [4, 3, 4, 3, 4, 3, 4, 3] } })).code, 403, 'only a parent login can answer');
    assert.equal((await call(open.routes, 'POST /api/retention/survey/submit', { user: U.parent, body: { answers: [4, 3] } })).code, 400);
    assert.equal((await call(open.routes, 'POST /api/retention/survey/submit', { user: U.imp, body: { answers: [4, 3, 4, 3, 4, 3, 4, 3] } })).code, 403);
    const dup = boot({ answers: [[/SELECT k, v FROM adr_settings/, [{ k: 'surveyOpen', v: 'true' }]], [/INSERT INTO adr_survey_done/, () => { const x = new Error('Duplicate entry'); x.code = 'ER_DUP_ENTRY'; throw x; }]] });
    assert.equal((await call(dup.routes, 'POST /api/retention/survey/submit', { user: U.parent, body: { answers: [4, 3, 4, 3, 4, 3, 4, 3] } })).code, 409);
    const closed = boot();
    assert.equal((await call(closed.routes, 'POST /api/retention/survey/submit', { user: U.parent, body: { answers: [4, 3, 4, 3, 4, 3, 4, 3] } })).code, 400, 'closed survey');
  });
  t('survey results are for managers and hide small groups', async () => {
    const rows = Array.from({ length: 4 }, () => ({ class_name: '5th', answers: '43434343', comment: 'secret' }));
    const e = boot({ answers: [[/FROM adr_survey_answers/, rows], [/SELECT COUNT\(\*\) AS n FROM users/, [{ n: 30 }]]] });
    const r = await call(e.routes, 'GET /api/retention/survey/results', { user: U.principal });
    assert.equal(r.body.overall.hidden, true); assert.equal(r.body.overall.comments, undefined); assert.equal(r.body.perClass['5th'].hidden, true);
    assert.equal((await call(e.routes, 'GET /api/retention/survey/results', { user: U.clerk })).code, 403);
  });
  t('strength reports seats left, change from last year and enquiries per class', async () => {
    const e = boot({ answers: [[/SELECT k, v FROM adr_settings/, [{ k: 'capacity', v: '{"5th":40}' }, { k: 'lastYear', v: '{"5th":35}' }]], [/GROUP BY class_name/, [{ class_name: '5th', n: 38 }]], [/FROM adr_strength WHERE year_label/, []]] });
    const r = await call(e.routes, 'GET /api/retention/strength', { user: U.principal }); const row = r.body.rows.find(x => x.className === '5th');
    assert.equal(row.current, 38); assert.equal(row.seatsLeft, 2); assert.equal(row.lastYear, 35); assert.equal(row.change, 3); assert.equal(r.body.year, '2026-27');
  });
  t('parent cards stay closed until the school switches them on in Admin Tools, and the server enforces it', async () => {
    const off = boot({ flags: {}, answers: [[/SELECT k, v FROM adr_settings/, [{ k: 'surveyOpen', v: 'true' }]], [/SELECT id, status FROM students/, [{ id: 'k1', status: 'Active' }]]] });
    assert.deepEqual((await call(off.routes, 'GET /api/retention/my-referral', { user: U.parent })).body.items, []);
    assert.equal((await call(off.routes, 'GET /api/retention/survey/open', { user: U.parent })).body.open, false);
    assert.equal((await call(off.routes, 'POST /api/retention/survey/submit', { user: U.parent, body: { answers: [4, 3, 4, 3, 4, 3, 4, 3] } })).code, 403);
    const on = boot({ flags: { referral: true, survey: true }, answers: [[/SELECT k, v FROM adr_settings/, [{ k: 'surveyOpen', v: 'true' }]], [/SELECT id, status FROM students/, [{ id: 'k1', status: 'Active' }]], [/SELECT code FROM adr_referral_codes/, [{ code: 'REF-ABCDEF' }]]] });
    assert.equal((await call(on.routes, 'GET /api/retention/my-referral', { user: U.parent })).body.items[0].code, 'REF-ABCDEF');
    assert.equal((await call(on.routes, 'GET /api/retention/survey/open', { user: U.parent })).body.open, true);
  });
  for (const [name, fn] of results) { try { await fn(); console.log('  ok   ' + name); } catch (e) { console.error('  FAIL ' + name + '\n       ' + e.stack.split('\n').slice(0, 3).join('\n       ')); process.exitCode = 1; } }
};
await run();

/* ---------- wiring ---------- */
test('the add-on is wired everywhere a new add-on must be', () => {
  const server = read('server.js');
  assert.ok(/import \* as retentionAddon from '\.\/addons\/admissions-retention\.js'/.test(server)); assert.ok(server.includes('retentionAddon.ADDON')); assert.ok(server.includes('retentionAddon.installRoutes'));
  assert.ok(read('public/modules/02-roles-permissions.js').includes("key:'adm_retention'"), 'appears in Roles & Permissions');
  assert.ok(read('public/modules/01-sidebar-search-validation-auth.js').includes("'adm_retention'"));
  assert.ok(read('public/modules/03-view-switching.js').includes("initAdmRetentionView"));
  const idx = read('public/index.html'); assert.ok(idx.includes('navAdmRetention') && idx.includes('view-admretention') && idx.includes('94b-admissions-retention-ui.js'));
  assert.ok(fs.existsSync(path.join(root, 'public/modules', A.ADDON.scripts[0])));
  assert.equal(A.ADDON.id, 'retention');
});
test('the UI file is plain browser script that parses', () => { new Function(read('public/modules/94b-admissions-retention-ui.js')); });
done('Admissions & Retention');
