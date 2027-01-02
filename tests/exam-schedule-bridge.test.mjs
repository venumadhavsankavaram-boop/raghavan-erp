// Exam schedule bridge: draft/published, who is told, what a class teacher / subject teacher sees.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as R from '../exam-schedule-rules.js';
import { load } from './helpers.mjs';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('Exam schedule bridge');

test('exams with no stored status count as published; draft stays draft', () => {
  assert.equal(R.scheduleStatusOf({}), 'published'); assert.equal(R.scheduleStatusOf({ schedule_status: null }), 'published');
  assert.equal(R.scheduleStatusOf({ schedule_status: 'draft' }), 'draft'); assert.equal(R.scheduleStatusOf({ scheduleStatus: 'draft' }), 'draft');
});
test('only Admin or Principal may change the status', () => {
  assert.ok(R.mayChangeScheduleStatus('Admin')); assert.ok(R.mayChangeScheduleStatus('Principal'));
  ['Teacher', 'Accountant', 'Parent', 'Student', undefined].forEach(r => assert.ok(!R.mayChangeScheduleStatus(r)));
});
const cs = { '1st Class||A': [{ name: 'MATHS', date: '2027-01-05', startTime: '09:00', endTime: '11:00' }, { name: 'EVS', date: '' }, { name: 'TELUGU', date: '2027-01-06' }], '2nd Class||A': [{ name: 'MATHS', date: '' }] };
test('signatures count only dated papers; a class with no dates is left out', () => {
  const m = R.scheduleSigMap(cs); assert.deepEqual(Object.keys(m), ['1st Class||A']);
});
test('changed keys: new class, changed date, unchanged', () => {
  const a = R.scheduleSigMap(cs);
  assert.deepEqual(R.changedScheduleKeys(a, a), []);
  const cs2 = JSON.parse(JSON.stringify(cs)); cs2['1st Class||A'][0].date = '2027-01-07';
  assert.deepEqual(R.changedScheduleKeys(a, R.scheduleSigMap(cs2)), ['1st Class||A']);
  cs2['2nd Class||A'][0].date = '2027-01-08';
  assert.deepEqual(R.changedScheduleKeys(a, R.scheduleSigMap(cs2)).sort(), ['1st Class||A', '2nd Class||A']);
  assert.deepEqual(R.changedScheduleKeys(a, {}), []);
});
test('teachers told: class teacher always, subject teachers only for dated subjects of that class-section', () => {
  const scopes = [
    { userId: 'ct', classTeacherOf: { className: '1st Class', section: 'A' }, subjectSections: [] },
    { userId: 'maths', classTeacherOf: null, subjectSections: [{ subject: 'MATHS', className: '1st Class', section: 'A' }, { subject: 'MATHS', className: '2nd Class', section: 'A' }] },
    { userId: 'evs', classTeacherOf: null, subjectSections: [{ subject: 'EVS', className: '1st Class', section: 'A' }] },
    { userId: 'other', classTeacherOf: { className: '3rd Class', section: 'A' }, subjectSections: [{ subject: 'MATHS', className: '3rd Class', section: 'A' }] },
  ];
  const r = R.teachersForKey('1st Class||A', ['MATHS', 'TELUGU'], scopes);
  assert.deepEqual(Object.keys(r).sort(), ['ct', 'maths']);
  assert.equal(r.ct.classTeacher, true); assert.deepEqual(r.maths.subjects, ['MATHS']);
});
test('alert text: published vs updated', () => {
  const t = R.scheduleAlertText({ name: 'FA1', startDate: '2027-01-05', endDate: '2027-01-09' }, 'published');
  assert.equal(t.title, 'Exam schedule published'); assert.match(t.body, /2027-01-05 to 2027-01-09/);
  assert.equal(R.scheduleAlertText({ name: 'FA1' }, 'updated').title, 'Exam schedule updated');
});

// ---- the page side
const F = ['esbIsPublished', 'esbDay', 'esbDaysLeft', 'esbToMin', 'esbClashes', 'esbPapers', 'esbRow', 'esbTeacherBlocks', 'esbUpcomingForMe', 'esbExamState'];
const ctx = load('70-exam-schedule-bridge.js', F, { getExamSubjects: (ex, c, s) => (ex.classSubjects || {})[c + '||' + s] || [], acTimeText: p => p.startTime || '' });
const J = v => JSON.parse(JSON.stringify(v)); // results come from another realm
const exam = { id: 'e1', name: 'FA1', classSubjects: {
  '1st Class||A': [{ name: 'MATHS', date: '2027-01-05', startTime: '09:00', endTime: '11:00' }, { name: 'EVS', date: '2027-01-06', startTime: '09:00', endTime: '11:00' }],
  '2nd Class||A': [{ name: 'MATHS', date: '2027-01-05', startTime: '10:00', endTime: '12:00' }, { name: 'GK', date: '2027-01-09' }],
  '3rd Class||B': [{ name: 'MATHS', date: '2027-01-08' }] } };
test('class teacher sees all papers of the class; subject rows I teach are highlighted', () => {
  const sc = { classTeacherOf: { className: '1st Class', section: 'A' }, subjectSections: [{ subject: 'MATHS', className: '1st Class', section: 'A' }] };
  const b = ctx.esbTeacherBlocks(exam, sc);
  assert.equal(b.length, 1); assert.equal(b[0].kind, 'class'); assert.equal(b[0].rows.length, 2);
  assert.deepEqual(J(b[0].rows.map(r => r.mine)), [true, false]);
});
test('subject teacher sees only own subject papers in other classes, sorted, and not other subjects', () => {
  const sc = { classTeacherOf: null, subjectSections: [{ subject: 'MATHS', className: '2nd Class', section: 'A' }, { subject: 'MATHS', className: '3rd Class', section: 'B' }] };
  const b = ctx.esbTeacherBlocks(exam, sc);
  assert.equal(b.length, 1); assert.equal(b[0].kind, 'subject');
  assert.deepEqual(J(b[0].rows.map(r => r.className + ' ' + r.subject)), ['2nd Class MATHS', '3rd Class MATHS']);
});
test('a teacher with nothing in this exam sees nothing', () => {
  assert.deepEqual(J(ctx.esbTeacherBlocks(exam, { classTeacherOf: null, subjectSections: [{ subject: 'MATHS', className: '9th Class', section: 'A' }] })), []);
});
test('clash: same date with overlapping times is flagged; different times or unknown times are not', () => {
  const sc = { classTeacherOf: null, subjectSections: [{ subject: 'MATHS', className: '1st Class', section: 'A' }, { subject: 'MATHS', className: '2nd Class', section: 'A' }] };
  const rows = ctx.esbTeacherBlocks(exam, sc)[0].rows;
  assert.equal(ctx.esbClashes(rows).length, 1);
  assert.equal(ctx.esbClashes([{ date: 'd', startTime: '09:00', endTime: '10:00' }, { date: 'd', startTime: '10:00', endTime: '11:00' }]).length, 0);
  assert.equal(ctx.esbClashes([{ date: 'd' }, { date: 'd' }]).length, 0);
});
test('My Day: papers in the next 7 days only, my own subjects, with days left', () => {
  const sc = { classTeacherOf: { className: '1st Class', section: 'A' }, subjectSections: [{ subject: 'MATHS', className: '1st Class', section: 'A' }, { subject: 'MATHS', className: '3rd Class', section: 'B' }] };
  const l = ctx.esbUpcomingForMe([exam], sc, '2027-01-04', 7);
  assert.deepEqual(J(l.map(r => r.className + ' ' + r.subject + ' ' + r.left)), ['1st Class MATHS 1', '3rd Class MATHS 4']);
  assert.equal(ctx.esbUpcomingForMe([exam], sc, '2027-01-20', 7).length, 0);
});
test('exam state and days left', () => {
  assert.equal(ctx.esbDaysLeft('2027-01-06', '2027-01-04'), 2);
  const rows = [{ date: '2027-01-05' }, { date: '2027-01-09' }];
  assert.equal(ctx.esbExamState(rows, '2027-01-01'), 'Upcoming'); assert.equal(ctx.esbExamState(rows, '2027-01-06'), 'Running now'); assert.equal(ctx.esbExamState(rows, '2027-02-01'), 'Finished');
});
test('students and parents: drafts hidden on the server and on the pages; old exams stay visible', () => {
  const srv = rd('server.js');
  assert.match(srv, /hideDrafts && examSchedRules\.scheduleStatusOf\(r\) === 'draft'/);
  assert.match(srv, /addColumnIfMissing\('exam_defs', 'schedule_status/);
  assert.match(rd('25-student-parent-portal-intro.js'), /ex\.scheduleStatus === 'draft'/);
  assert.match(rd('46-student-home.js'), /ex\.scheduleStatus === 'draft'/);
  assert.ok(ctx.esbIsPublished({}) && ctx.esbIsPublished({ scheduleStatus: 'published' }) && !ctx.esbIsPublished({ scheduleStatus: 'draft' }));
});
test('server: status only changes for Admin/Principal; creating an exam alerts nobody; publishing alerts once; edits are gathered', () => {
  const srv = rd('server.js');
  assert.doesNotMatch(srv, /notifyExamScheduled\(/);
  assert.match(srv, /mayChangeScheduleStatus\(req\.authUser && req\.authUser\.role\)/);
  assert.match(srv, /publishedNow/); assert.match(srv, /90 \* 1000/);
  assert.match(srv, /scheduleExamUpdateAlert\(e\.id\)/);
});
test('new exams are created as drafts; the new tab, permission row and My Day row are wired', () => {
  assert.match(rd('10-attendance-exams-part2.js'), /data\.scheduleStatus = 'draft'/);
  assert.match(rd('10-attendance-exams-part1.js'), /schedule:'exams_schedule'/);
  assert.match(rd('10-attendance-exams-part1.js'), /renderExamScheduleTab\(body\)/);
  assert.match(rd('02-roles-permissions.js'), /key:'exams_schedule'/);
  assert.match(rd('43-teacher-my-day.js'), /esbMyDayRows\(scope\)/);
});
// ---- share a class's schedule (WhatsApp / copy / print)
const F2 = ['esbIsPublished', 'esbDay', 'esbPapers', 'esbRow', 'esbFmtDate', 'esbShareText', 'esbShareRows', 'esbShareBarHtml', 'esbBoardHtml'];
const pub = { id: 'e1', name: 'Half Yearly', classSubjects: { '6th Class||A': [{ name: 'TELUGU', date: '2027-01-12', startTime: '09:30', endTime: '12:00' }, { name: 'MATHS', date: '2027-01-14', startTime: '09:30', endTime: '12:00' }, { name: 'EVS', date: '' }] } };
const drf = Object.assign({}, pub, { id: 'e2', scheduleStatus: 'draft' });
const ctx2 = load('70-exam-schedule-bridge.js', F2, { esbEsc: v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), examDefs: [pub, drf], getExamSubjects: (ex, c, s2) => (ex.classSubjects || {})[c + '||' + s2] || [], acTimeText: p => p.startTime ? p.startTime + ' – ' + p.endTime : '' });
test('share text: exam, school, class, one line per dated paper, no undated paper', () => {
  const rows = ctx2.esbShareRows('e1', '6th Class', 'A').rows;
  const t = ctx2.esbShareText('Half Yearly', '6th Class', 'A', rows, 'Raghavan School');
  assert.match(t, /\*Half Yearly – Time Table\*/); assert.match(t, /Raghavan School/); assert.match(t, /\*6th Class – Section A\*/);
  assert.match(t, /\*TELUGU\*/); assert.match(t, /\*MATHS\*/); assert.doesNotMatch(t, /EVS/);
  assert.match(t, /09:30 – 12:00/); assert.ok(t.indexOf('TELUGU') < t.indexOf('MATHS'));
});
test('a draft schedule can never be shared; a published one can', () => {
  assert.equal(ctx2.esbShareRows('e2', '6th Class', 'A').rows.length, 0);
  assert.equal(ctx2.esbShareRows('e1', '6th Class', 'A').rows.length, 2);
  assert.equal(ctx2.esbShareRows('missing', '6th Class', 'A').rows.length, 0);
  assert.match(ctx2.esbShareBarHtml(drf, { className: '6th Class', section: 'A' }), /Not published yet/);
  const bar = ctx2.esbShareBarHtml(pub, { className: '6th Class', section: 'A' });
  assert.match(bar, /esbShare\('wa'/); assert.match(bar, /esbShare\('copy'/); assert.match(bar, /esbShare\('print'/);
});
test('board/diary print page lists each paper and escapes names', () => {
  const rows = [{ date: '2027-01-12', subject: '<b>X</b>', time: '09:30' }];
  const h = ctx2.esbBoardHtml({ name: 'FA1' }, '6th Class', 'A', rows, 'S&S');
  assert.match(h, /&lt;b&gt;X&lt;\/b&gt;/); assert.match(h, /S&amp;S/); assert.doesNotMatch(h, /<b>X<\/b>/);
});
test('share buttons are shown only on class blocks and use the existing Exam Schedule permission tab', () => {
  const f = rd('70-exam-schedule-bridge.js');
  assert.match(f, /b\.kind === 'class' \? esbShareBarHtml\(c\.ex, b\)/);
  assert.match(rd('10-attendance-exams-part1.js'), /schedule:'exams_schedule'/);
});

// ---- class teacher's own card on My Day (no Exams-module permission needed)
const F3 = ['esbIsPublished', 'esbDay', 'esbPapers', 'esbRow', 'esbExamState', 'esbMyClassExams'];
const ctx3 = load('70-exam-schedule-bridge.js', F3, { getExamSubjects: (ex, c, s3) => (ex.classSubjects || {})[c + '||' + s3] || [], acTimeText: p => p.startTime || '' });
const E1 = { id: 'a', name: 'FA3', classSubjects: { '6th Class||A': [{ name: 'TELUGU', date: '2027-01-12' }], '7th Class||A': [{ name: 'MATHS', date: '2027-01-12' }] } };
const E2 = { id: 'b', name: 'Draft exam', scheduleStatus: 'draft', classSubjects: { '6th Class||A': [{ name: 'EVS', date: '2027-01-13' }] } };
const E3 = { id: 'c', name: 'Old exam', classSubjects: { '6th Class||A': [{ name: 'GK', date: '2026-10-01' }] } };
test('My Day card: only the class teacher, only own class, only published and not finished', () => {
  const sc = { classTeacherOf: { className: '6th Class', section: 'A' }, subjectSections: [] };
  const r = ctx3.esbMyClassExams([E1, E2, E3], sc, '2027-01-05');
  assert.equal(r.length, 1); assert.equal(r[0].ex.id, 'a'); assert.equal(r[0].rows.length, 1); assert.equal(r[0].rows[0].className, '6th Class');
  assert.equal(ctx3.esbMyClassExams([E1], { classTeacherOf: null, subjectSections: [{ subject: 'TELUGU', className: '6th Class', section: 'A' }] }, '2027-01-05').length, 0);
  assert.equal(ctx3.esbMyClassExams([E1], null, '2027-01-05').length, 0);
});
test('My Day card is wired into the teacher page and loads the exam list', () => {
  const md = rd('43-teacher-my-day.js');
  assert.match(md, /esbMyClassCardHtml\(scope\)/); assert.match(md, /\['md_exams'/);
});

done();
