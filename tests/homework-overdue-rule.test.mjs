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
test('automatic daily reminder: school days only, once a day per teacher, settings for management only', () => {
  const sv = r('server.js');
  assert.ok(sv.includes('hwMarkingReminderTick') && sv.includes("insertNotificationEventIfNew('u:' + uid, 'hw-marking', today)"));
  assert.ok(sv.includes('getUTCDay() === 0') && sv.includes('FROM holidays WHERE date = ${today}'));
  assert.ok(sv.includes("'/api/homework-marking-reminder'") && sv.includes('MANAGEMENT_ROLES.includes(req.authUser.role)'));
  assert.ok(r('homework-marks.js').includes('export async function unmarkedByStaff'));
  assert.ok(r('public/modules/15d-homework-tracking-ui.js').includes('tacHwtSaveCfg'));
});
test('unmarkedByStaff groups by teacher and skips marked or empty classes', async () => {
  const { unmarkedByStaff } = await import('../homework-marks.js');
  const today = '2026-12-19';
  const calls = [];
  const sql = async (strings) => { const q = strings.join('?'); calls.push(q);
    if (q.includes('FROM homework_items')) return [
      { id: 'a', staff_id: 's1', class_name: '1', section: 'A', subject: 'Eng', title: 'x', due_date: '2026-12-17', assigned_date: '2026-12-10' },
      { id: 'b', staff_id: 's1', class_name: '1', section: 'A', subject: 'Mat', title: 'y', due_date: '2026-12-19', assigned_date: '2026-12-18' },
      { id: 'c', staff_id: 's2', class_name: '2', section: 'B', subject: 'Tel', title: 'z', due_date: '2026-12-18', assigned_date: '2026-12-10' },
      { id: 'd', staff_id: 's3', class_name: '9', section: 'Z', subject: 'Sci', title: 'w', due_date: '2026-12-18', assigned_date: '2026-12-10' }];
    if (q.includes('FROM homework_marks')) return [{ homework_id: 'c', n: 5 }];
    if (q.includes('FROM students')) return [{ class_name: '1', section: 'A', n: 20 }, { class_name: '2', section: 'B', n: 20 }];
    return []; };
  const out = await unmarkedByStaff(sql, today);
  assert.equal(out.length, 1); assert.equal(out[0].staffId, 's1');
  assert.deepEqual(out[0].items.map(i => [i.id, i.late]), [['a', 2], ['b', 0]]);
});
