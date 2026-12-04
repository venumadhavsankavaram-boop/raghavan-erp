// Teacher phone alerts: a fresh punch sends "Punch recorded ... - Morning In"; off by default; old punches never alert; once per punch.
import assert from 'node:assert/strict';
import * as B from '../addons/biometric.js';
process.env.BIOMETRIC_API_KEY = 'k';
const run = async (alertOn, minutesAgo, learning) => {
  const routes = {}; const app = { get: (p, f) => routes['GET ' + p] = f, post: (p, f) => routes['POST ' + p] = f };
  const punches = []; const sent = []; const seen = new Set();
  const staffRow = { id: 's1', first_name: 'Asha', last_name: 'T', status: 'Active', designation: 'Teacher', extra: JSON.stringify({ biometricId: '7' }) };
  const sql = async (strs, ...v) => { const q = strs.join('?');
    if (/FROM staff_attendance_records/.test(q)) return [];
    if (/FROM staff/.test(q)) return [staffRow];
    if (/INSERT IGNORE INTO biometric_punches/.test(q)) { punches.push({ punched_at: new Date(v[3]) }); return []; }
    if (/FROM biometric_punches WHERE staff_id/.test(q)) return punches;
    if (/SELECT v FROM biometric_settings/.test(q)) return v[0] === 'alert_staff' ? (alertOn ? [{ v: '1' }] : []) : v[0] === 'flags_from' ? (learning ? [{ v: '2099-01-01' }] : []) : [];
    return []; };
  B.installRoutes(app, { sql, addonOn: () => true, checkModuleAccess: async () => true, checkPerm: async () => true, attendanceIsSingle: async () => false, crypto: (await import('node:crypto')).default, log() {},
    sendPush: async (uid, p) => { sent.push([uid, p]); }, staffUserId: async () => 'u9', once: async (u, k, id) => { const key = u + k + id; if (seen.has(key)) return false; seen.add(key); return true; } });
  const at = new Date(Date.now() - minutesAgo * 60000).toISOString();
  const post = async () => { const r = { status() { return this; }, json() { return this; } }; await routes['POST /api/biometric/punches']({ headers: { 'x-biometric-api-key': 'k' }, body: { deviceSerial: 'D', punches: [{ deviceUserId: '7', timestamp: at }] } }, r); };
  await post(); await post();
  return sent;
};
const s1 = await run(true, 2); assert.equal(s1.length, 1, 'one alert, not two'); assert.equal(s1[0][0], 'u9'); assert.match(s1[0][1].body, /Punch recorded at .*(AM|PM)/);
assert.equal((await run(false, 2)).length, 0, 'off by default');
assert.equal((await run(true, 300)).length, 0, 'old punch (catch-up) never alerts');
console.log('  ok  teacher phone alerts:', s1[0][1].body);
