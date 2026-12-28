// Stronger staff password rule (letter + number) with an Admin switch.   Run:  node tests/password-policy.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../public/modules/22-facilities-rooms-library-transport-timetable-part3.js', import.meta.url), 'utf8');
const a = server.indexOf('const COMMON_PASSWORDS'), b = server.indexOf('const LOGIN_MAX_ATTEMPTS');
const ctx = vm.createContext({}); vm.runInContext(server.slice(a, b) + '\nthis.pp = passwordProblem; this.set = v => { strictStaffPasswords = v; };', ctx);
const pp = (p, r) => ctx.pp(p, r);
console.log('Stronger staff passwords');
test('ON: Admin, Principal, Accountant and Office Assistant need 8+ with a letter and a number', () => {
  ctx.set(true);
  for (const r of ['Admin', 'Principal', 'Accountant', 'Office Assistant']) {
    assert.ok(pp('Sunrise2027', r) === '', r); assert.ok(pp('sunriseschool', r), r + ' letters only'); assert.ok(pp('83920174', r), r + ' numbers only'); assert.ok(pp('Sun2', r), r + ' short');
  }
  assert.match(pp('sunriseschool', 'Accountant'), /letter and one number/);
});
test('ON: parents, students, teachers and other staff keep the lighter rule (6+, no obvious passwords)', () => {
  ctx.set(true);
  for (const r of ['Parent', 'Student', 'Teacher', 'Staff']) { assert.equal(pp('sunrise', r), '', r); assert.equal(pp('918273', r), '', r); assert.ok(pp('abc12', r), r); assert.ok(pp('password', r), r); }
});
test('OFF: the older rule applies again (Admin / Principal 8+, others 6+)', () => {
  ctx.set(false);
  assert.equal(pp('sunriseschool', 'Accountant'), ''); assert.equal(pp('abcdef', 'Office Assistant'), ''); assert.ok(pp('abcdefg', 'Admin')); assert.equal(pp('sunriseschool', 'Admin'), '');
  ctx.set(true);
});
test('the stricter rule is ON unless the Admin turned it off, and a read error keeps it ON', () => {
  assert.ok(server.includes('let strictStaffPasswords = true;'));
  const blk = server.slice(server.indexOf('async function refreshPasswordPolicy'), server.indexOf('setInterval(refreshPasswordPolicy'));
  assert.ok(blk.includes('!(v && v.strict === false)') && blk.includes('keep the safe default'));
});
test('switch route: Admin only, not vendor support or "view as", audited, protected key', () => {
  const i = server.indexOf("app.post('/api/account/password-policy'"); const blk = server.slice(i, server.indexOf("app.post('/api/account/2fa/reset'", i));
  assert.ok(blk.includes("role !== 'Admin'") && blk.includes("'vendor-support'") && blk.includes('impersonatedBy') && blk.includes('password_policy_strict_on') && blk.includes('password_policy_strict_off'));
  assert.ok(/PROTECTED_KV_WRITE_KEYS = \[[^\]]*'password-policy'/.test(server));
});
test('signing in is never checked against the password rule', () => {
  const i = server.indexOf("app.post('/api/login'"); const blk = server.slice(i, server.indexOf("app.post('/api/login/2fa'", i));
  assert.ok(!blk.includes('passwordProblem('));
});
test('passwords the app makes itself always satisfy the stricter rule', () => {
  ctx.set(true);
  const gen = ui.slice(ui.indexOf('function generateLoginPassword'), ui.indexOf('function slugifyForUsername'));
  assert.ok(gen.includes('[0-9]') && gen.includes('[A-Za-z]'));
  const tmp = server.slice(server.indexOf('function makeTempPassword'), server.indexOf("app.post('/api/admin/users/reset-password'"));
  assert.ok(tmp.includes('digits') && tmp.includes('letters'));
  const g = vm.createContext({ window: { crypto: globalThis.crypto } }); vm.runInContext(gen + '\nthis.gen = generateLoginPassword;', g);
  for (let i = 0; i < 2000; i++) { const pw = g.gen(); assert.equal(pp(pw, 'Admin'), '', pw); assert.equal(pw.length >= 10, true); }
});
test('screen: Admin sees the tick', () => { assert.ok(ui.includes('strictPwChk') && ui.includes('setStrictPassword') && ui.includes('/api/account/password-policy')); });
done();
