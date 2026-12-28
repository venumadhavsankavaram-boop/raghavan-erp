// Attendance kept on the phone when the signal drops, sent later without double-saving or overwriting. Run: node tests/attendance-offline.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const src = fs.readFileSync(new URL('../public/modules/99-attendance-offline.js', import.meta.url), 'utf8');
const ctx = vm.createContext({}); vm.runInContext(src, ctx);
const { planReplay, rowsFor } = ctx.__attOfflineRules;
const q = (studentId, status, session = 'Morning', date = '2026-12-28', at = 1000) => ({ id: `att_${studentId}_${date}_${session}`, studentId, date, session, status, user: 'u1', at });
console.log('Attendance offline queue');
test('a Save press becomes one row per child per session, with the same id the normal save uses', () => {
  const r = rowsFor({ s1: 'Present', s2: 'Absent' }, '2026-12-28', ['Morning', 'Afternoon'], 'u1', 5);
  assert.equal(r.length, 4); assert.equal(r[0].id, 'att_s1_2026-12-28_Morning'); assert.equal(r[3].status, 'Absent'); assert.equal(r[0].user, 'u1');
});
test('marks the server does not have yet are sent', () => {
  const p = planReplay([q('s1', 'Present'), q('s2', 'Absent')], [], 2000);
  assert.equal(p.toAdd.length, 2); assert.equal(p.clash.length, 0);
});
test('a mark already saved the same way is not sent twice', () => {
  const p = planReplay([q('s1', 'Present')], [{ studentId: 's1', date: '2026-12-28', session: 'Morning', status: 'Present' }], 2000);
  assert.equal(p.toAdd.length, 0); assert.equal(p.already.length, 1);
});
test('someone else\'s different mark is never overwritten, it is reported', () => {
  const p = planReplay([q('s1', 'Present')], [{ studentId: 's1', date: '2026-12-28', session: 'Morning', status: 'Absent' }], 2000);
  assert.equal(p.toAdd.length, 0); assert.equal(p.clash.length, 1);
});
test('another session or another day does not count as a clash', () => {
  const p = planReplay([q('s1', 'Present', 'Afternoon')], [{ studentId: 's1', date: '2026-12-28', session: 'Morning', status: 'Absent' }, { studentId: 's1', date: '2026-12-27', session: 'Afternoon', status: 'Absent' }], 2000);
  assert.equal(p.toAdd.length, 1);
});
test('the same child twice in the waiting list is sent once', () => {
  const p = planReplay([q('s1', 'Present'), q('s1', 'Present')], [], 2000);
  assert.equal(p.toAdd.length, 1); assert.equal(p.already.length, 1);
});
test('marks older than 7 days are dropped, not sent', () => {
  const p = planReplay([q('s1', 'Present', 'Morning', '2026-12-01', 1000)], [], 1000 + 8 * 24 * 3600 * 1000);
  assert.equal(p.toAdd.length, 0); assert.equal(p.expired.length, 1);
});
test('it is wired in: wraps the Save button, retries when the signal returns, belongs to the signed-in user only', () => {
  assert.ok(src.includes('saveAttendance = wrapped')); assert.ok(src.includes("addEventListener('online'")); assert.ok(src.includes('x.user === uid()'));
  assert.ok(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').includes('modules/99-attendance-offline.js'));
});
done();
