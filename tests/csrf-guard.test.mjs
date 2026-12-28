// Cross-site request guard.   Run:  node tests/csrf-guard.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../public/modules/22-facilities-rooms-library-transport-timetable-part3.js', import.meta.url), 'utf8');
const a = server.indexOf('// CSRF-GUARD-START'), b = server.indexOf('// CSRF-GUARD-END');
const ctx = vm.createContext({ URL, WEBSITE_CORS_RULES: { '/api/admission-inquiries': 'POST, OPTIONS' } });
vm.runInContext(server.slice(a, b) + '\nthis.blocked = csrfBlocked;', ctx);
const blocked = (method, path, headers, noCookie) => ctx.blocked({ method, path, headers: Object.assign(noCookie ? {} : { cookie: 'theme=1; sid=abc123' }, headers || {}) });
const H = 'erp.school.in';
console.log('Cross-site request guard');
test('a change made from this very site is allowed (modern browsers say same-origin)', () => {
  assert.equal(blocked('POST', '/api/payments', { 'sec-fetch-site': 'same-origin', origin: 'https://' + H, host: H }), false);
  assert.equal(blocked('DELETE', '/api/students/1', { 'sec-fetch-site': 'same-origin', host: H }), false);
});
test('a change made from another website is refused', () => {
  assert.equal(blocked('POST', '/api/payments', { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example', host: H }), true);
  assert.equal(blocked('PUT', '/api/kv/x', { 'sec-fetch-site': 'cross-site' }), true);
});
test('same-site other subdomain is refused (Origin must be this site); an older browser is judged by Origin', () => {
  assert.equal(blocked('POST', '/api/x', { 'sec-fetch-site': 'same-site', origin: 'https://other.school.in', host: H }), true);
  assert.equal(blocked('POST', '/api/x', { origin: 'https://evil.example', host: H }), true);
  assert.equal(blocked('POST', '/api/x', { origin: 'https://' + H, host: H }), false);
  assert.equal(blocked('POST', '/api/x', { origin: 'https://' + H, host: 'internal:3000', 'x-forwarded-host': H }), false);
  assert.equal(blocked('POST', '/api/x', { origin: 'null' }), true);
});
test('no browser involved (biometric bridge, Razorpay, scripts) is allowed', () => {
  assert.equal(blocked('POST', '/api/biometric/punches', { host: H }), false);
  assert.equal(blocked('POST', '/api/payments/webhook', { host: H, 'user-agent': 'Razorpay' }), false);
});
test('a request that carries no sign-in cookie has nothing to forge, so key-based vendor calls from another site still work', () => {
  assert.equal(blocked('POST', '/api/vendor/wipe-data', { 'sec-fetch-site': 'cross-site', origin: 'https://admin.svm.in' }, true), false);
  assert.equal(blocked('POST', '/api/payments', { 'sec-fetch-site': 'cross-site' }, true), false);
  assert.equal(blocked('POST', '/api/payments', { 'sec-fetch-site': 'cross-site', cookie: 'xsid=1; other=2' }, true), false);
});
test('reading is never blocked, non-API paths are never blocked, and the website forms are exempt', () => {
  assert.equal(blocked('GET', '/api/students', { 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(blocked('POST', '/login-page', { 'sec-fetch-site': 'cross-site' }), false);
  assert.equal(blocked('POST', '/api/admission-inquiries', { 'sec-fetch-site': 'cross-site', origin: 'https://school-site.in' }), false);
});
test('ON unless the Admin turns it off; a read error keeps it ON; switch is Admin only and audited', () => {
  assert.ok(server.includes('let csrfGuardEnabled = true;') && server.includes('!(v && v.on === false)'));
  const i = server.indexOf("app.post('/api/account/csrf-guard/policy'"); const blk = server.slice(i, server.indexOf("app.post('/api/account/2fa/reset'", i));
  assert.ok(blk.includes("role !== 'Admin'") && blk.includes("'vendor-support'") && blk.includes('impersonatedBy') && blk.includes('csrf_guard_on') && blk.includes('csrf_guard_off'));
  assert.ok(/PROTECTED_KV_WRITE_KEYS = \[[^\]]*'csrf-guard'/.test(server));
});
test('the guard runs before any route and the screen has the tick', () => {
  const first = Math.min(...['app.get(\'/api/', 'app.post(\'/api/', 'app.put(\'/api/', 'app.delete(\'/api/'].map(x => server.indexOf(x)));
  assert.ok(server.indexOf('csrfBlockSeen') < first, 'must be registered before the first API route');
  assert.ok(ui.includes('csrfGuardChk') && ui.includes('setCsrfGuard'));
});
done();
