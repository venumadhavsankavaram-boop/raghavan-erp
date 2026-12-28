// Plain text only from parents, students and the public website forms.   Run:  node tests/plain-text-input.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const a = server.indexOf('// CLEAN-INPUT-START'), b = server.indexOf('// CLEAN-INPUT-END');
const ctx = vm.createContext({ WEBSITE_CORS_RULES: { '/api/admission-inquiries': 'POST', '/api/alumni-submit': 'POST' } });
vm.runInContext(server.slice(a, b) + '\nthis.clean = neutralizeAngles; this.needs = needsPlainText;', ctx);
const needs = (method, path, role) => ctx.needs({ method, path, authUser: role ? { role } : undefined });
console.log('Plain text only from outside people');
test('angle brackets become look-alike symbols, everything else is left exactly as typed', () => {
  const o = ctx.clean({ notes: 'Hi <script>alert(1)</script> & "quotes" O\'Brien', n: 5, list: [{ reason: '<img src=x onerror=alert(1)>' }], ok: 'plain' }, 0);
  assert.ok(!/[<>]/.test(JSON.stringify(o)));
  assert.equal(o.ok, 'plain'); assert.equal(o.n, 5); assert.ok(o.notes.includes('& "quotes" O\'Brien'));
  assert.ok(o.list[0].reason.includes('＜img'));
});
test('passwords, codes and tokens are never changed, even if they contain < or >', () => {
  const o = ctx.clean({ password: 'a<b>c', current: 'x<y', next: 'p>q', otp: '<1>', note: '<b>' }, 0);
  assert.equal(o.password, 'a<b>c'); assert.equal(o.current, 'x<y'); assert.equal(o.next, 'p>q'); assert.equal(o.otp, '<1>'); assert.ok(!o.note.includes('<'));
});
test('applies to parents, students and the public website forms only', () => {
  assert.equal(needs('POST', '/api/student-leave-notes', 'Parent'), true);
  assert.equal(needs('POST', '/api/upi/claims', 'Student'), true);
  assert.equal(needs('POST', '/api/admission-inquiries', null), true);
  assert.equal(needs('POST', '/api/alumni-submit', null), true);
  for (const r of ['Admin', 'Principal', 'Accountant', 'Office Assistant', 'Teacher']) assert.equal(needs('POST', '/api/students', r), false, r);
  assert.equal(needs('POST', '/api/anything-else', null), false);
});
test('sign-in and account calls are never touched; reading is never touched', () => {
  assert.equal(needs('POST', '/api/login', null), false); assert.equal(needs('POST', '/api/account/password', 'Parent'), false);
  assert.equal(needs('POST', '/api/login/2fa', null), false); assert.equal(needs('GET', '/api/student-leave-notes', 'Parent'), false);
});
test('the filter runs after sign-in is known and before the first API route', () => {
  const i = server.indexOf("app.use('/api', (req, res, next) => {\n  try { if (req.body"); assert.ok(i > server.indexOf("console.error('auth check error:'"));
  const first = Math.min(...["app.get('/api/", "app.post('/api/", "app.put('/api/", "app.delete('/api/"].map(x => server.indexOf(x, server.indexOf("console.error('auth check error:'"))));
  assert.ok(i < first);
});
test('screens that show outside people\'s words escape them', () => {
  const rd = f => fs.readFileSync(new URL('../public/modules/' + f, import.meta.url), 'utf8');
  const leave = rd('99-student-leave.js'); assert.ok(!/\$\{\s*n\.(reason|studentName)\s*\}/.test(leave));
  const comm = rd('20b-communications-ui.js'); for (const f of ['parentName', 'parentPhone', 'parentEmail', 'notes']) assert.ok(comm.includes('cmEsc(q.' + f + ')'), f);
  assert.ok(!/\$\{\s*q\.(parentName|notes|parentEmail)\s*\}/.test(comm));
  const upi = rd('79-upi-pay.js'); assert.ok(!/\$\{\s*c\.(studentName|utr|label)\s*\}/.test(upi));
  const web = rd('20f-website-content.js'); assert.ok(!/\$\{\s*a\.(name|quote|contact|batch)\s*\}/.test(web));
});
done();
