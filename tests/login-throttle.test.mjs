// Wrong-password limit on/off switch + show-password eye.   Run:  node tests/login-throttle.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const rd = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const server = rd('server.js'), ui = rd('public/modules/22-facilities-rooms-library-transport-timetable-part3.js'), eye = rd('public/modules/99-password-eye.js'), html = rd('public/index.html');
const fn = (name) => { const i = server.indexOf('function ' + name + '('); return server.slice(i, server.indexOf('\n}\n', i)); };
console.log('Wrong-password limit switch');
test('limit is ON by default and every check and counter honours the switch', () => {
  assert.ok(server.includes('let loginThrottleEnabled = true;'));
  for (const f of ['checkLoginRateLimit', 'recordLoginFailure', 'userBlockSeconds', 'userFailure']) assert.ok(fn(f).includes('if (!loginThrottleEnabled)'), f);
});
test('only an explicit OFF turns it off; a read error keeps it ON', () => {
  const b = server.slice(server.indexOf('async function refreshLoginThrottle'), server.indexOf('setInterval(refreshLoginThrottle'));
  assert.ok(b.includes('!(v && v.on === false)') && b.includes('keep the safe default: ON'));
});
test('switch route: Admin only, not vendor support or "view as", audited, protected key, clean slate when switched on', () => {
  const i = server.indexOf("app.post('/api/account/login-throttle/policy'"); const blk = server.slice(i, server.indexOf("app.post('/api/account/2fa/reset'", i));
  assert.ok(blk.includes("role !== 'Admin'") && blk.includes("'vendor-support'") && blk.includes('impersonatedBy'));
  assert.ok(blk.includes('login_throttle_on') && blk.includes('login_throttle_off') && blk.includes('loginAttempts.clear()') && blk.includes('userFailures.clear()'));
  assert.ok(/PROTECTED_KV_WRITE_KEYS = \[[^\]]*'login-throttle'/.test(server), 'generic store cannot write the switch');
  const j = server.indexOf("app.get('/api/account/login-throttle/policy'"); assert.ok(server.slice(j, i).includes("role !== 'Admin'"));
});
test('screen: Admin sees the tick next to two-step sign-in', () => {
  assert.ok(ui.includes('loginThrottleChk') && ui.includes('setLoginThrottle') && ui.includes('/api/account/login-throttle/policy'));
});
console.log('Show-password eye');
test('eye module: loaded, starts hidden, toggles, hides again on leaving the box, has labels', () => {
  assert.ok(html.includes('modules/99-password-eye.js'));
  assert.ok(eye.includes("input.type = show ? 'text' : 'password'") && eye.includes("addEventListener('blur'") && eye.includes('Show password') && eye.includes('Hide password'));
  assert.ok(eye.includes("type = 'button'"), 'must never submit the form');
  assert.ok(eye.includes('MutationObserver'), 'covers password boxes that appear later');
});
done();
