import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as F from '../addons/followup-hub.js';

const NOW = Date.parse('2026-12-10T06:00:00Z'), TODAY = '2026-12-10';
const row = (o = {}) => Object.assign({ id: 'a', staff_id: 's1', staff_name: 'T One', status: 'sent', created_at: '2026-12-01 05:00:00', due_date: '2026-12-08' }, o);

test('derive: overdue, due soon, unseen, assumed due date for old cases', () => {
  assert.equal(F.derive(row(), TODAY, NOW).overdueBy, 2);
  assert.equal(F.derive(row({ due_date: '2026-12-11' }), TODAY, NOW).dueSoon, true);
  assert.equal(F.derive(row({ due_date: null }), TODAY, NOW).due, '2026-12-08');
  assert.equal(F.derive(row({ due_date: null }), TODAY, NOW).dueAssumed, true);
  assert.equal(F.derive(row({ status: 'done', done_at: '2026-12-05 05:00:00' }), TODAY, NOW).awaitingReview, true);
  assert.equal(F.derive(row({ status: 'done', done_at: '2026-12-05 05:00:00' }), TODAY, NOW).overdue, false);
  assert.equal(F.derive(row({ status: 'done', done_at: '2026-12-05 05:00:00' }), TODAY, NOW).doneOnTime, true);
});
test('nudgePlan: one nudge a day, escalate once at 3+ days late', () => {
  assert.equal(F.nudgePlan(row({ due_date: '2026-12-09' }), TODAY, NOW).teacher, 'overdue');
  assert.equal(F.nudgePlan(row({ due_date: '2026-12-09', nudged_at: '2026-12-10 04:00:00' }), TODAY, NOW).teacher, null);
  assert.equal(F.nudgePlan(row({ due_date: '2026-12-07' }), TODAY, NOW).escalate, true);
  assert.equal(F.nudgePlan(row({ due_date: '2026-12-07', escalated_at: '2026-12-09 05:00:00' }), TODAY, NOW).escalate, false);
  assert.equal(F.nudgePlan(row({ due_date: '2026-12-09' }), TODAY, NOW).escalate, false);
  assert.deepEqual(F.nudgePlan(row({ status: 'done', done_at: '2026-12-05 05:00:00' }), TODAY, NOW), { teacher: null, escalate: false });
});
test('old cases without a due date are shown but never nudged or escalated', () => {
  assert.deepEqual(F.nudgePlan(row({ due_date: null, created_at: '2026-10-01 05:00:00' }), TODAY, NOW), { teacher: null, escalate: false });
});
test('teacher cannot finish with a bare tick or act on closed cases', () => {
  assert.ok(F.validateAct(row(), { action: 'done', note: 'ok' }, 'N').error);
  assert.ok(F.validateAct(row(), { action: 'done', note: 'Spoke to parent and set extra practice' }, 'N').set.status === 'done');
  assert.ok(F.validateAct(row(), { action: 'working', note: '' }, 'N').error);
  assert.ok(F.validateAct(row({ status: 'withdrawn' }), { action: 'seen' }, 'N').error);
  assert.ok(F.validateAct(row({ status: 'closed' }), { action: 'done', note: 'long enough note' }, 'N').error);
  assert.ok(F.validateAct(row({ status: 'done' }), { action: 'done', note: 'long enough note' }, 'N').error);
});
test('review: only done cases; needs-more needs a note and reopens with a new date', () => {
  assert.ok(F.validateReview(row(), { verdict: 'worked' }, TODAY).error);
  const d = row({ status: 'done' });
  assert.ok(F.validateReview(d, { verdict: 'needs_more', note: '' }, TODAY).error);
  const r = F.validateReview(d, { verdict: 'needs_more', note: 'Try again', newDue: '2026-12-20' }, TODAY);
  assert.equal(r.set.status, 'seen'); assert.equal(r.set.due_date, '2026-12-20'); assert.equal(r.reopen, true);
  assert.equal(F.validateReview(d, { verdict: 'worked', recheckOn: '2027-01-10' }, TODAY).set.recheck_on, '2027-01-10');
  assert.equal(F.validateReview(d, { verdict: 'worked', recheckOn: '2026-01-10' }, TODAY).set.recheck_on, null);
  assert.ok(F.validateReview(d, { verdict: 'bogus' }, TODAY).error);
});
test('scorecards count per teacher and skip withdrawn', () => {
  const c = F.scorecards([row(), row({ id: 'b', status: 'withdrawn' }), row({ id: 'c', status: 'done', done_at: '2026-12-07 05:00:00', seen_at: '2026-12-02 05:00:00' })], TODAY, NOW);
  assert.equal(c.length, 1); assert.equal(c[0].total, 2); assert.equal(c[0].overdue, 1); assert.equal(c[0].onTimePct, 100); assert.equal(c[0].awaitingReview, 1);
});
test('attendance suggestions: streak and low percentage, leave not counted', () => {
  const mk = (n, f) => Array.from({ length: n }, (_, i) => ({ date: F.addDays(TODAY, -i - 1), status: f(i) }));
  const m = new Map([['x', mk(4, () => 'Absent')], ['y', mk(20, i => (i % 2 ? 'Absent' : 'Present'))], ['z', mk(20, () => 'Present')], ['w', mk(20, () => 'Leave')]]);
  const out = F.suggestFromAttendance(m, TODAY);
  assert.deepEqual(out.map(o => o.studentId).sort(), ['x', 'y']);
  assert.equal(out.find(o => o.studentId === 'x').reason, 'absent_streak');
});
test('server: every route is behind the add-on and the Parent Desk permission; teachers only see their own', () => {
  const src = fs.readFileSync(new URL('../addons/followup-hub.js', import.meta.url), 'utf8');
  assert.ok(/addonOn\(ADDON\.id\)/.test(src));
  const mgrRoutes = src.match(/app\.(get|post|put)\('\/api\/followup\/[^']*',\s*async \(req, res\) => \{\s*try \{\s*if \(!\(await mgr\(/g) || [];
  assert.ok(mgrRoutes.length >= 8, 'management routes use mgr(): ' + mgrRoutes.length);
  assert.ok(/WHERE staff_id = \$\{me\.id\}/.test(src) && /rows\[0\]\.staff_id !== me\.id/.test(src));
  assert.ok(/holdMessage\(req, res, 'input'/.test(src));
});
test('wiring: server, page tag, hook and Admin key', () => {
  const srv = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(srv.includes('followupAddon.ADDON') && srv.includes('followupAddon.installRoutes(app'));
  const idx = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(idx.indexOf('98-followup-hub.js') < idx.indexOf('99-parent-desk.js'));
  assert.ok(fs.readFileSync(new URL('../public/modules/99-parent-desk.js', import.meta.url), 'utf8').includes('window.FU_HUB'));
});
test('the cached home page is keyed by which add-ons are closed, so switching one on shows it without a restart', () => {
  const srv = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(srv.includes("sendGzipped(req, res, 'index.html', APP_BUILD + '|' + ADDONS.filter(ad => !addonOn(ad.id))"));
});
test('one sidebar entry: the Hub is a tab inside Parent Desk, not a second menu item', () => {
  const hub = fs.readFileSync(new URL('../public/modules/98-followup-hub.js', import.meta.url), 'utf8');
  const pd = fs.readFileSync(new URL('../public/modules/99-parent-desk.js', import.meta.url), 'utf8');
  assert.ok(!hub.includes("id = 'navFollowup'") && hub.includes('window.fuTabs'));
  assert.ok(pd.includes("window.fuTabs('desk')") && pd.includes('window.FU_HUB'));
});
