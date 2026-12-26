import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as B from '../addons/biometric.js';
const t = async (n, f) => { try { await f(); console.log('  ok  ' + n); } catch (e) { console.error('FAIL ' + n + '\n', e); process.exitCode = 1; } };

await t('names on the device match staff names, with initials', () => {
  assert.equal(B.nameScore('LAVANYA D', 'Lavanya Devi') >= 0.7, true);
  assert.equal(B.nameScore('KAVITHA', 'Kavitha'), 1);
  assert.equal(B.nameScore('USHA', 'Lavanya Devi'), 0);
  assert.equal(B.nameScore('', 'Lavanya'), 0);
});
await t('suggestions skip staff who already have a device ID and rank the best first', () => {
  const staff = [{ id: 's1', name: 'Lavanya Devi', biometricId: '' }, { id: 's2', name: 'Lavanya Reddy', biometricId: '' }, { id: 's3', name: 'Lavanya D', biometricId: '12' }];
  const out = B.suggest([{ deviceUserId: '99', name: 'LAVANYA D' }], staff);
  assert.equal(out[0].suggestions.some(x => x.id === 's3'), false);
  assert.equal(out[0].suggestions[0].id, 's1');
});
await t('IST date and hour', () => {
  assert.deepEqual(B.istParts(new Date('2026-12-03T20:00:00Z')), { date: '2026-12-04', hour: 1, minute: 30 });
  assert.deepEqual(B.istParts(new Date('2026-12-03T03:00:00+05:30')), { date: '2026-12-03', hour: 3, minute: 0 });
});
await t('punches before the start date, in the future, or invalid never mark attendance', () => {
  const now = new Date('2026-12-03T10:00:00Z');
  assert.equal(B.punchCountsForAttendance(new Date('2026-12-03T03:30:00Z'), '2026-12-03', now), true);
  assert.equal(B.punchCountsForAttendance(new Date('2026-11-30T03:30:00Z'), '2026-12-03', now), false);
  assert.equal(B.punchCountsForAttendance(new Date('2026-12-05T03:30:00Z'), '2026-12-03', now), false);
  assert.equal(B.punchCountsForAttendance(new Date('x'), '2026-12-03', now), false);
  assert.equal(B.punchCountsForAttendance(new Date('2026-12-03T03:30:00Z'), '', now), false);
});
await t('day logic: teachers (morning, lunch out, back, leave) and drivers (one punch per session)', () => {
  const D = (hm) => new Date('2026-12-04T' + hm + ':00+05:30');
  const R = B.DEFAULT_RULES;
  let v = B.dayVerdict([D('08:50'), D('12:35'), D('13:15'), D('16:35')], 'staff', R, false);
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check], [true, true, false, false]);
  v = B.dayVerdict([D('09:25'), D('12:40')], 'staff', R, false);
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check], [true, false, true, false]);
  v = B.dayVerdict([D('08:55'), D('12:40'), D('13:40')], 'staff', R, false);
  assert.deepEqual([v.morning, v.afternoon, v.check], [true, true, true]);
  v = B.dayVerdict([D('08:55')], 'staff', R, false);
  assert.deepEqual([v.morning, v.afternoon, v.check], [true, false, true]);
  v = B.dayVerdict([D('09:08'), D('15:32')], 'driver', R, false);
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check], [true, true, false, false]);
  v = B.dayVerdict([D('15:45')], 'driver', R, false);
  assert.deepEqual([v.morning, v.afternoon, v.check], [false, true, false]);
  v = B.dayVerdict([D('09:20')], 'driver', R, false);
  assert.equal(v.late, true);
  v = B.dayVerdict([D('08:50'), new Date(D('08:50').getTime() + 60000)], 'staff', R, false);
  assert.equal(v.count, 1);
  v = B.dayVerdict([D('08:00')], 'staff', R, true);
  assert.deepEqual([v.morning, v.afternoon], [true, false]);
  assert.equal(B.dayVerdict([], 'staff', R, false).count, 0);
  assert.deepEqual(B.dayVerdict([D('08:50'), D('16:35')], 'exempt', R, false).morning, false);
  assert.equal(B.patternFor('exempt', 'Principal'), 'exempt');
  assert.equal(B.patternFor('', 'School Bus Driver'), 'driver');
  assert.equal(B.patternFor('staff', 'Driver'), 'staff');
  assert.equal(B.cleanRules({ lateAfter: '9:15', lunchFrom: 'x' }).lateAfter, '09:15');
  assert.equal(B.cleanRules({ lunchFrom: 'x' }).lunchFrom, '12:30');
});
await t('wired into the server, the screen, and the page', () => {
  const srv = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(srv.includes("import * as biometricAddon from './addons/biometric.js'") && srv.includes('biometricAddon.ADDON') && srv.includes('biometricAddon.installRoutes(app'));
  assert.ok(srv.includes("{ path: '/api/biometric/users', methods: ['POST'] }") && srv.includes("{ path: '/api/biometric/punches', methods: ['POST'] }"));
  assert.ok(!srv.includes('function biometricConfigured'), 'old env-only routes are gone');
  assert.ok(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').includes('modules/91-biometric.js'));
  assert.ok(fs.readFileSync(new URL('../public/modules/09-fees-subtabs.js', import.meta.url), 'utf8').includes('window.bioRender'));
  assert.deepEqual(B.ADDON.scripts, ['91-biometric.js']);
});
await t('add-on routes refuse when the add-on is off, and the bridge key is checked', async () => {
  const routes = {}; const app = { get: (p, f) => routes['GET ' + p] = f, post: (p, f) => routes['POST ' + p] = f };
  const sql = Object.assign(async () => [], {});
  B.installRoutes(app, { sql, addonOn: () => false, checkModuleAccess: async () => true, attendanceIsSingle: async () => true, crypto: (await import('node:crypto')).default, log() {} });
  const mk = () => { const r = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; return r; };
  for (const k of ['POST /api/biometric/punches', 'POST /api/biometric/users', 'GET /api/biometric/settings', 'POST /api/biometric/key', 'GET /api/biometric/unmapped', 'POST /api/biometric/map']) {
    const r = mk(); await routes[k]({ headers: {}, body: {}, authUser: { role: 'Admin' }, query: {} }, r);
    assert.equal(r.code, 403, k); assert.equal(r.body.planRestricted, true, k);
  }
  const r = mk(); await routes['GET /api/biometric/status']({}, r); assert.equal(r.body.enabled, false);
});

// ---- In/Out per session, single-session days, missing-punch flags ----
const ist = (hhmm) => new Date('2026-12-03T' + hhmm + ':00+05:30');
const H = (arr) => arr.map(ist);
const hmOf = (d) => d ? new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(11, 16) : null;
const T = (v) => ({ mIn: hmOf(v.times.mIn), mOut: hmOf(v.times.mOut), aIn: hmOf(v.times.aIn), aOut: hmOf(v.times.aOut) });
await t('teacher with 4 punches: morning in/out and afternoon in/out', () => {
  const v = B.dayVerdict(H(['08:40', '12:35', '13:15', '16:35']), 'staff', {}, false, { past: true });
  assert.deepEqual(T(v), { mIn: '08:40', mOut: '12:35', aIn: '13:15', aOut: '16:35' }); assert.equal(v.check, false); assert.deepEqual(v.flags, []);
  const w = B.dayVerdict(H(['08:40', '12:35', '13:30', '16:35']), 'staff', {}, false, { past: true });
  assert.deepEqual(T(w), { mIn: '08:40', mOut: '12:35', aIn: '13:30', aOut: '16:35' });
});
await t('teacher who stays through lunch: in and evening out only', () => {
  const v = B.dayVerdict(H(['08:40', '16:35']), 'staff', {}, false, { past: true });
  assert.deepEqual(T(v), { mIn: '08:40', mOut: null, aIn: null, aOut: '16:35' }); assert.equal(v.afternoon, true); assert.equal(v.check, false);
});
await t('missing evening out is flagged only once the day is over', () => {
  const p = H(['08:40', '12:35', '13:15']);
  assert.deepEqual(B.dayVerdict(p, 'staff', {}, false, { nowMin: 14 * 60 }).flags, []);
  assert.deepEqual(B.dayVerdict(p, 'staff', {}, false, { nowMin: 17 * 60 }).flags, ['Evening out not punched']);
  assert.deepEqual(B.dayVerdict(p, 'staff', {}, false, { past: true }).flags, ['Evening out not punched']);
  assert.deepEqual(B.dayVerdict(H(['08:40', '12:40']), 'staff', {}, false, { past: true }).flags, ['No afternoon punch']);
});
await t('single-session day: one punch is enough, a second is an optional out, nothing flagged', () => {
  const one = B.dayVerdict(H(['08:50']), 'staff', {}, true, { past: true });
  assert.equal(one.morning, true); assert.equal(one.afternoon, false); assert.equal(one.check, false); assert.deepEqual(one.flags, []);
  assert.deepEqual(T(one), { mIn: '08:50', mOut: null, aIn: null, aOut: null });
  const two = B.dayVerdict(H(['08:50', '13:05']), 'staff', {}, true, { past: true });
  assert.deepEqual(T(two), { mIn: '08:50', mOut: '13:05', aIn: null, aOut: null }); assert.equal(two.check, false);
  assert.equal(B.dayVerdict(H(['09:30']), 'driver', {}, true, { past: true }).late, true);
  assert.equal(B.dayVerdict(H(['09:05']), 'driver', {}, true, { past: true }).late, false);
});
await t('driver: one punch per session gives that session in-time; no out needed', () => {
  const v = B.dayVerdict(H(['09:05', '15:45']), 'driver', {}, false, { past: true });
  assert.deepEqual(T(v), { mIn: '09:05', mOut: null, aIn: '15:45', aOut: null }); assert.equal(v.morning && v.afternoon, true); assert.deepEqual(v.flags, []);
});
await t('exempt staff and empty days produce nothing', () => {
  assert.equal(B.dayVerdict(H(['08:40']), 'exempt', {}, false).morning, false);
  assert.equal(B.dayVerdict([], 'staff', {}, false).count, 0);
});
await t('Day ends timing can be changed and defaults to 16:30', () => {
  assert.equal(B.cleanRules({}).dutyTo, '16:30'); assert.equal(B.cleanRules({ dutyTo: '17:00' }).dutyTo, '17:00');
});

// ---- early/late punches, repeat presses, strays, wrong device In/Out button ----
await t('early arrival then a second press at duty time: one In, the repeat is ignored', () => {
  const v = B.dayVerdict(H(['07:50', '07:55', '12:35', '13:10', '16:35']), 'staff', {}, false, { past: true });
  assert.deepEqual(T(v), { mIn: '07:50', mOut: '12:35', aIn: '13:10', aOut: '16:35' }); assert.equal(v.late, false); assert.equal(v.count, 4);
  const w = B.dayVerdict(H(['08:35', '08:50', '16:40']), 'staff', {}, false, { past: true });   // 15 min apart: still a repeat? no - 15 > 10
  assert.equal(w.times.mIn.getTime(), ist('08:35').getTime());
});
await t('a punch before "In opens" is a stray and ignored', () => {
  const v = B.dayVerdict(H(['05:10', '08:40', '16:35']), 'staff', {}, false, { past: true });
  assert.equal(hmOf(v.times.mIn), '08:40'); assert.equal(v.count, 2);
});
await t('lone evening punch after a lunch-out is an Out when it is late enough, an In when it is early', () => {
  const a = B.dayVerdict(H(['08:40', '12:35', '15:50']), 'staff', {}, false, { past: true });
  assert.deepEqual(T(a), { mIn: '08:40', mOut: '12:35', aIn: null, aOut: '15:50' }); assert.ok(a.flags.includes('Afternoon in not punched')); assert.ok(a.flags.includes('Left early'));
  const b = B.dayVerdict(H(['08:40', '12:35', '13:25']), 'staff', {}, false, { past: true });
  assert.equal(hmOf(b.times.aIn), '13:25'); assert.equal(b.times.aOut, null);
});
await t('left early / late back are flagged only for finished days', () => {
  assert.ok(B.dayVerdict(H(['08:40', '12:35', '13:40', '16:00']), 'staff', {}, false, { past: true }).flags.includes('Late back after lunch'));
  assert.ok(B.dayVerdict(H(['08:40', '12:35', '13:15', '16:00']), 'staff', {}, false, { past: true }).flags.includes('Left early'));
  assert.deepEqual(B.dayVerdict(H(['08:40', '12:35', '13:15', '16:00']), 'staff', {}, false, { nowMin: 16 * 60 + 5 }).flags, []);
  assert.ok(!B.dayVerdict(H(['08:40', '16:20']), 'staff', {}, false, { past: true }).flags.includes('Left early'));
});
await t('half day: left before lunch is Morning Out; short repeat is not', () => {
  const v = B.dayVerdict(H(['08:40', '12:05']), 'staff', {}, false, { past: true });
  assert.equal(hmOf(v.times.mOut), '12:05'); assert.equal(v.afternoon, false);
});
await t('the rules are all editable and have sensible defaults', () => {
  const r = B.cleanRules({ outFrom: '15:45', repeat: '00:05' });
  assert.equal(r.outFrom, '15:45'); assert.equal(r.repeat, '00:05'); assert.equal(r.inOpens, '07:00'); assert.equal(r.earlyOutBefore, '16:15'); assert.equal(r.afterLateAfter, '13:30');
});

// ---- part-time staff (one session only) and settling-in days ----
await t('part-time afternoon-only teacher: one punch = present for the Afternoon, never late, no morning expected', () => {
  const v = B.dayVerdict(H(['14:20', '15:15']), 'afternoon', {}, false, { past: true });
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check, v.flags.length], [false, true, false, false, 0]);
  assert.deepEqual(T(v), { mIn: null, mOut: null, aIn: '14:20', aOut: '15:15' });
  const one = B.dayVerdict(H(['14:20']), 'afternoon', {}, false, { past: true });
  assert.equal(one.afternoon, true); assert.equal(one.check, false);
});
await t('part-time morning-only teacher (1st period): present for the Morning, late rule applies, no afternoon expected', () => {
  const v = B.dayVerdict(H(['08:55', '09:50']), 'morning', {}, false, { past: true });
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check, v.flags.length], [true, false, false, false, 0]);
  assert.equal(B.dayVerdict(H(['09:30']), 'morning', {}, false, { past: true }).late, true);
});
await t('part-time staff on a single-session day behave like everyone else', () => {
  assert.equal(B.dayVerdict(H(['09:00']), 'afternoon', {}, true, { past: true }).morning, true);
});
await t('settling-in days: no Late and no flags, presence still counts', () => {
  const v = B.dayVerdict(H(['09:40', '12:35', '13:50', '15:00']), 'staff', {}, false, { past: true, learning: true });
  assert.deepEqual([v.late, v.flags.length, v.morning, v.afternoon], [false, 0, true, true]);
  const w = B.dayVerdict(H(['09:40', '12:35', '13:50', '15:00']), 'staff', {}, false, { past: true });
  assert.equal(w.late, true); assert.ok(w.flags.length >= 1);
});
await t('a "stays" helper who punches all four times (in, lunch out, back in, out) shows every time correctly', () => {
  const D = (hm) => new Date('2026-12-26T' + hm + ':00+05:30');
  const R = B.DEFAULT_RULES;
  const four = ['08:33', '12:33', '13:11', '16:17'].map(D);   // the real punches of the two Aya staff on 26 Dec 2026
  const v = B.dayVerdict(four, 'stays', R, false, { past: true });
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check, v.flags.length], [true, true, false, false, 0]);
  assert.equal(v.times.mIn.getTime(), D('08:33').getTime()); assert.equal(v.times.mOut.getTime(), D('12:33').getTime());
  assert.equal(v.times.aIn.getTime(), D('13:11').getTime()); assert.equal(v.times.aOut.getTime(), D('16:17').getTime());
  // the same four punches under the regular pattern give the same answer
  const reg = B.dayVerdict(four, 'staff', R, false, { past: true });
  assert.deepEqual([reg.times.mOut.getTime(), reg.times.aIn.getTime()], [v.times.mOut.getTime(), v.times.aIn.getTime()]);
  // a real "stays" person with fewer punches is unchanged (one punch, or in + evening out)
  const one = B.dayVerdict([D('08:45')], 'stays', R, false, { past: true });
  assert.equal(one.times.mOut, null); assert.equal(one.times.aIn, null);
  const two = B.dayVerdict([D('08:45'), D('16:35')], 'stays', R, false, { past: true });
  assert.equal(two.times.mOut, null); assert.equal(two.times.aOut.getTime(), D('16:35').getTime());
  // four punches that are not a lunch round trip (all in the morning) are not turned into one
  const odd = B.dayVerdict(['08:30', '08:50', '09:30', '10:30'].map(D), 'stays', R, false, { past: true });
  assert.equal(odd.times.aIn, null);
});
await t('part-time patterns are accepted and kept', () => {
  assert.equal(B.patternFor('afternoon', 'Teacher'), 'afternoon'); assert.equal(B.patternFor('morning', 'Teacher'), 'morning'); assert.ok(B.PATTERNS.includes('morning') && B.PATTERNS.includes('afternoon'));
});
await t('stays-at-school pattern: one punch is enough, afternoon counts only once lunch is over', () => {
  const D = (hm) => new Date('2026-12-04T' + hm + ':00+05:30');
  const R = B.DEFAULT_RULES;
  assert.ok(B.PATTERNS.includes('stays')); assert.equal(B.patternFor('stays', 'Teacher'), 'stays');
  // a finished day with ONE morning punch = present for both sessions, nothing to check, nothing flagged
  let v = B.dayVerdict([D('08:45')], 'stays', R, false, { past: true });
  assert.deepEqual([v.morning, v.afternoon, v.late, v.check, v.flags.length], [true, true, false, false, 0]);
  assert.equal(v.times.aOut, null);
  // the same punch while the morning is still on: Morning only (the afternoon has not started)
  v = B.dayVerdict([D('08:45')], 'stays', R, false, { nowMin: 10 * 60 });
  assert.deepEqual([v.morning, v.afternoon], [true, false]);
  // once lunch is over the same single punch also marks the afternoon
  v = B.dayVerdict([D('08:45')], 'stays', R, false, { nowMin: 13 * 60 + 30 });
  assert.deepEqual([v.morning, v.afternoon], [true, true]);
  // late in the morning is still flagged late
  v = B.dayVerdict([D('09:30')], 'stays', R, false, { past: true });
  assert.equal(v.late, true);
  // a punch in the lunch break is NOT an out; an evening punch is the Out
  v = B.dayVerdict([D('08:45'), D('12:50'), D('16:35')], 'stays', R, false, { past: true });
  assert.equal(v.times.aOut.getTime(), D('16:35').getTime()); assert.equal(v.flags.length, 0); assert.equal(v.check, false);
  v = B.dayVerdict([D('08:45'), D('12:50')], 'stays', R, false, { past: true });
  assert.equal(v.times.aOut, null); assert.equal(v.afternoon, true);
  // leaving early in the afternoon is flagged
  v = B.dayVerdict([D('08:45'), D('14:10')], 'stays', R, false, { past: true });
  assert.ok(v.flags.includes('Left early'));
  // someone who first punches in the afternoon is present for the afternoon only
  v = B.dayVerdict([D('13:40')], 'stays', R, false, { past: true });
  assert.deepEqual([v.morning, v.afternoon], [false, true]);
  // a single-session day behaves as for everyone: one punch = present
  v = B.dayVerdict([D('08:45')], 'stays', R, true, { past: true });
  assert.equal(v.morning, true);
  // other patterns are unchanged: a teaching staff member with one punch is still flagged for the office
  v = B.dayVerdict([D('08:45')], 'staff', R, false, { past: true });
  assert.equal(v.check, true);
});

// ---- Staff Types ----
{
  const { BUILTIN_TYPES, suggestType, mergeTypes, verdictWords, dayVerdict: dv, cleanRules: cr } = await import('../addons/biometric.js');
  const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exitCode = 1; } else console.log('ok -', m); };
  ok(BUILTIN_TYPES.length === 7, '7 ready-made types');
  ok(suggestType('Mathematics Teacher') === 'regular' && suggestType('Assistant Teacher') === 'regular', 'teacher designations -> regular');
  ok(suggestType('Bus Driver') === 'driver' && suggestType('Principal') === 'management' && suggestType('Clerk') === 'office' && suggestType('') === 'regular', 'driver / principal / clerk / empty');
  const g = cr({ lateAfter: '09:15' });
  const t = mergeTypes({ rules: { office: { lateAfter: '09:30', dutyTo: '17:00' } }, custom: [{ id: 'c_x', name: 'Night watchman', pattern: 'driver' }] }, g);
  ok(t.length === 8 && t.find(x => x.id === 'c_x').custom, 'custom type listed');
  ok(t.find(x => x.id === 'office').rules.lateAfter === '09:30' && t.find(x => x.id === 'regular').rules.lateAfter === '09:15', 'own timings override only that type');
  const at = (h) => new Date(`2026-01-05T${h}:00+05:30`);
  const off = t.find(x => x.id === 'office'), reg = t.find(x => x.id === 'regular');
  ok(dv([at('09:20')], 'staff', off.rules, false, { past: true }).late === false && dv([at('09:20')], 'staff', reg.rules, false, { past: true }).late === true, '09:20 is on time for office, late for regular');
  const stays = t.find(x => x.id === 'stays');
  ok(/Present for the full day/.test(verdictWords(dv([at('08:45')], stays.pattern, stays.rules, false, { past: true }), stays.pattern)), 'stays: one punch = full day in words');
  ok(/Not tracked/.test(verdictWords(dv([at('08:45')], 'exempt', g, false, {}), 'exempt')), 'management not tracked');
  ok(mergeTypes({}, g).every(x => Object.keys(x.overrides).length === 0), 'empty store = school timings everywhere');
}
