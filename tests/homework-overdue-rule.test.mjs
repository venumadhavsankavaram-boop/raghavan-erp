import fs from 'node:fs'; import assert from 'node:assert/strict'; import { test } from 'node:test';
const r = f => fs.readFileSync(f, 'utf8');
test('teacher list no longer paints every old homework red', () => {
  const s = r('public/modules/22-facilities-rooms-library-transport-timetable-part1.js');
  assert.ok(!s.includes("' (overdue)'") && !s.includes('(overdue)'));
  assert.ok(s.includes('data-hwdue'));
});
test('red only while not marked; green once checked', () => {
  const s = r('public/modules/97-homework-marks.js');
  assert.ok(s.includes('✔ Checked') && s.includes('(not marked)'));
  assert.ok(s.includes('Marking is due on the due date'));
});
test('parent overdue = due in last 7 days and not closed', () => {
  const s = r('public/modules/97-homework-marks.js');
  assert.ok(s.includes('hwIsOverdue') && s.includes('hwParentClosed') && s.includes('setDate(lim.getDate() - 7)'));
  for (const f of ['public/modules/25b-portal-modern-ui.js', 'public/modules/25-student-parent-portal-intro.js']) assert.ok(r(f).includes('hwIsOverdue'));
  assert.ok(r('public/modules/25b-portal-modern-ui.js').includes('Earlier homework'));
});
test('summary route sends the teacher id for each unmarked homework', () => {
  assert.ok(r('homework-marks.js').includes("staffId: h.staff_id || ''"));
});
test('Staff Command Centre has a Homework marking tracker with remind buttons', () => {
  const c = r('public/modules/15c-teacher-activity-ui.js'), d = r('public/modules/15d-homework-tracking-ui.js');
  assert.ok(c.includes("'hwtrack'") && c.includes('tacHwtHtml'));
  assert.ok(r('public/index.html').includes('15d-homework-tracking-ui.js'));
  for (const f of ['tacHwtRemind(', 'tacHwtRemindAll(', 'tacHwtWhatsApp(', 'tacHwtOpenMark(', 'tacHwtCsv(']) assert.ok(d.includes(f));
  assert.ok(d.includes('/api/notifications/broadcast') && d.includes('/api/homework-marks-summary'));
  assert.ok(r('homework-marks.js').includes('items = scope ? undefined'));
});
