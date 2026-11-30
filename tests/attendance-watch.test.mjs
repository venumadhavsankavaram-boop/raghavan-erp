// Attendance watch: reminder to the class teacher, one alert to the Principal for classes still unmarked, a morning summary.   Run:  node tests/attendance-watch.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8'), ui = fs.readFileSync(path.join(root, 'public/modules/09-fees-subtabs.js'), 'utf8');
const grab = (a, b) => { const i = server.indexOf(a); assert.ok(i > -1, a); const j = server.indexOf(b, i); assert.ok(j > i, b); return server.slice(i, j); };
const fns = new Function(grab('const ATT_WATCH_DEFAULTS', 'app.get(\'/api/attendance-watch\'') + grab('// Pure: who has and has not', 'async function attendanceWatchTick') + '; return { sanitizeAttWatch, attendanceDayReport, attendanceWatchStage, hhmmOk };')();
const cfg = { nudge: '09:15', escalate: '09:45', summary: '10:00' };

test('a class is unmarked until one of its students has a record today; totals count only marked classes', () => {
  const st = [{ id: 1, class_name: '6th', section: 'A' }, { id: 2, class_name: '6th', section: 'A' }, { id: 3, class_name: '6th', section: 'B' }, { id: 4, class_name: '7th', section: 'A' }];
  const rep = fns.attendanceDayReport(st, [{ student_id: 1, status: 'Present' }, { student_id: 2, status: 'Absent' }]);
  assert.deepEqual(rep.unmarked.map(c => c.className + c.section), ['6thB', '7thA']);
  assert.equal(rep.markedClasses, 1); assert.equal(rep.total, 2); assert.equal(rep.present, 1); assert.equal(rep.absent, 1);
  assert.equal(fns.attendanceDayReport(st, []).unmarked.length, 3);
  assert.equal(fns.attendanceDayReport(st, st.map(s => ({ student_id: s.id, status: 'Late' }))).unmarked.length, 0);
});
test('the three steps happen in order and stop after 1 pm', () => {
  const g = t => fns.attendanceWatchStage(t, cfg);
  assert.equal(g('09:00'), null); assert.equal(g('09:15'), 'nudge'); assert.equal(g('09:44'), 'nudge');
  assert.equal(g('09:45'), 'escalate'); assert.equal(g('09:59'), 'escalate'); assert.equal(g('10:00'), 'summary'); assert.equal(g('12:59'), 'summary'); assert.equal(g('13:00'), null);
});
test('settings are sanitised: bad times fall back to the defaults and the switch is a real boolean', () => {
  assert.deepEqual(fns.sanitizeAttWatch({ nudge: '9:15', escalate: '25:00', summary: 'x', enabled: 'no' }), { enabled: true, nudge: '09:15', escalate: '09:45', summary: '10:00' });
  assert.deepEqual(fns.sanitizeAttWatch({ enabled: false, nudge: '08:50', escalate: '09:20', summary: '09:40' }), { enabled: false, nudge: '08:50', escalate: '09:20', summary: '09:40' });
});
test('the job skips non-working days and holidays, sends each step once a day, and never marks anything', () => {
  const t = grab('async function attendanceWatchTick', 'setInterval(attendanceWatchTick');
  assert.ok(t.includes('working_days') && t.includes('FROM holidays WHERE date = ${day}'));
  for (const k of ["'att_nudge'", "'att_escalate'", "'att_summary'"]) assert.ok(t.includes(`insertNotificationEventIfNew(`) && t.includes(k), k);
  assert.ok(!/INSERT INTO attendance_records|UPDATE attendance_records/.test(t));
  assert.ok(t.includes("alertOffice(") && t.includes('teacherOf'));
});
test('only the Admin can change the times; Admin and Principal can read them; the screen shows a card for both', () => {
  const put = grab("app.put('/api/attendance-watch'", 'function attendanceDayReport');
  assert.ok(put.includes("req.authUser.role !== 'Admin'") && put.includes('nudge < o.escalate'));
  assert.ok(grab("app.get('/api/attendance-watch'", "app.put('/api/attendance-watch'").includes("['Admin', 'Principal']"));
  assert.ok(ui.includes('attWatchCard(body)') && ui.includes("/api/attendance-watch"));
});
done();
