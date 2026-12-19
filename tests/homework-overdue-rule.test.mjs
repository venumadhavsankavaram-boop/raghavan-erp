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
