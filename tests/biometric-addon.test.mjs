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
  assert.deepEqual(B.istParts(new Date('2026-12-03T20:00:00Z')), { date: '2026-12-04', hour: 1 });
  assert.deepEqual(B.istParts(new Date('2026-12-03T03:00:00+05:30')), { date: '2026-12-03', hour: 3 });
});
await t('punches before the start date, in the future, or invalid never mark attendance', () => {
  const now = new Date('2026-12-03T10:00:00Z');
  assert.equal(B.punchCountsForAttendance(new Date('2026-12-03T03:30:00Z'), '2026-12-03', now), true);
  assert.equal(B.punchCountsForAttendance(new Date('2026-11-30T03:30:00Z'), '2026-12-03', now), false);
  assert.equal(B.punchCountsForAttendance(new Date('2026-12-05T03:30:00Z'), '2026-12-03', now), false);
  assert.equal(B.punchCountsForAttendance(new Date('x'), '2026-12-03', now), false);
  assert.equal(B.punchCountsForAttendance(new Date('2026-12-03T03:30:00Z'), '', now), false);
});
await t('wired into the server, the screen, and the page', () => {
  const srv = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(srv.includes("import * as biometricAddon from './addons/biometric.js'") && srv.includes('biometricAddon.ADDON]') && srv.includes('biometricAddon.installRoutes(app'));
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
