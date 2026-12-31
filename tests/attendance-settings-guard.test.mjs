// Attendance Settings: Admin / Principal only unless the Admin gives it to a role; the server refuses everyone else.   Run: node tests/attendance-settings-guard.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log('  ok   ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + '\n       ' + e.message); } };
const roles = fs.readFileSync('public/modules/02-roles-permissions.js', 'utf8');
const server = fs.readFileSync('server.js', 'utf8');

t('the Settings tab permission has its own Admin/Principal-only default', () => {
  assert.ok(/MANAGER_ONLY_SUBS\s*=\s*\[\s*'attendance_settings'\s*\]/.test(roles));
  assert.ok(/MANAGER_ONLY_SUBS\.indexOf\(subKey\) >= 0\) return role === 'Admin' \|\| role === 'Principal'/.test(roles));
});
t('a saved choice in Roles & Permissions still wins over the default', () => {
  const i = roles.indexOf('function getSubModuleAccess'); const body = roles.slice(i, i + 900);
  assert.ok(body.indexOf('ov.permissions[subKey] !== undefined') < body.indexOf('MANAGER_ONLY_SUBS.indexOf'));
});
t('the server refuses saving the attendance settings for anyone else', () => {
  const i = server.indexOf('async function handleAttendanceSettings'); const body = server.slice(i, i + 1800);
  assert.ok(/subPagePerm\(req, 'attendance_settings', 'edit'/.test(body) && /status\(403\)/.test(body));
  assert.ok(body.indexOf('subPagePerm') < body.indexOf('INSERT INTO attendance_settings'), 'the check comes before the save');
});
// behave like the page: run the real function with a stubbed role list
t('behaviour: Teacher no, Principal yes, Admin yes, a role the Admin ticked yes', () => {
  const i = roles.indexOf('const MANAGER_ONLY_SUBS'); const j = roles.indexOf('// Thin, named wrappers');
  const code = roles.slice(i, j);
  let overrides = {};
  const findRoleOverride = (r) => overrides[r];
  const getRolePermission = () => true;
  const f = new Function('findRoleOverride', 'getRolePermission', code + '; return getSubModuleAccess;')(findRoleOverride, getRolePermission);
  assert.equal(f('Teacher', 'attendance_settings', 'attendance', 'view'), false);
  assert.equal(f('Teacher', 'attendance_settings', 'attendance', 'edit'), false);
  assert.equal(f('Principal', 'attendance_settings', 'attendance', 'view'), true);
  assert.equal(f('Admin', 'attendance_settings', 'attendance', 'edit'), true);
  overrides = { Clerk: { permissions: { attendance_settings: { view: true, edit: true } } } };
  assert.equal(f('Clerk', 'attendance_settings', 'attendance', 'view'), true);
  assert.equal(f('Teacher', 'attendance_reports', 'attendance', 'view'), true, 'other sub-pages still follow Attendance');
});
console.log(`attendance-settings-guard: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
