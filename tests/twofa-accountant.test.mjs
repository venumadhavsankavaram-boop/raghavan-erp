// Optional two-step sign-in for the Accountant (ships OFF, never forced).   Run:  node tests/twofa-accountant.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const rd = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const server = rd('server.js'), p3 = rd('public/modules/22-facilities-rooms-library-transport-timetable-part3.js'), p1 = rd('public/modules/22-facilities-rooms-library-transport-timetable-part1.js');
console.log('Accountant two-step sign-in');
test('ships OFF: only an explicit ON allows it', () => {
  assert.ok(server.includes('let twofaAccountantOn = false;'));
  assert.ok(server.includes('twofaAccountantOn = !!(v && v.on === true)'));
  assert.ok(server.includes("const twofaRolesNow = () => twofaAccountantOn ? [...TWOFA_ROLES, ...TWOFA_OPTIONAL_ROLES] : TWOFA_ROLES;"));
});
test('Admin and Principal rules are unchanged; the Accountant is never forced to set it up', () => {
  assert.ok(server.includes("const TWOFA_ROLES = ['Admin', 'Principal'];"));
  assert.ok(server.includes("['Admin', 'Principal'].includes(session.role)") && server.includes("['Admin', 'Principal'].includes(rows[0].role) && await userNeeds2faSetup"));
  assert.ok(server.includes("shaped.mustSetup2fa = ['Admin', 'Principal'].includes(user.role)"));
});
test('sign-in only asks for a code from roles the school has allowed; set-up and status follow the same list', () => {
  assert.ok(server.includes('if (twofaRolesNow().includes(user.role) && user.twofa_method) {'));
  assert.ok(server.includes('if (!twofaRolesNow().includes(req.authUser.role)) { res.status(403)'));
  assert.ok(server.includes("if (!twofaRolesNow().includes(req.authUser.role)) return res.status(200).json({ allowed: false });"));
});
test('the Accountant can turn their own off; only Admin / Principal are held by the "require" rule', () => {
  assert.ok(server.includes("if (TWOFA_ROLES.includes(req.authUser.role) && await require2faOn())"));
});
test('Admin can reset an Accountant who lost their phone', () => {
  assert.ok(server.includes("![...TWOFA_ROLES, ...TWOFA_OPTIONAL_ROLES].includes(rows[0].role)"));
});
test('switch route: Admin only, not vendor support or "view as", audited, protected key', () => {
  const i = server.indexOf("app.post('/api/account/2fa/accountant'"); const blk = server.slice(i, server.indexOf("app.post('/api/account/2fa/reset'", i));
  assert.ok(blk.includes("role !== 'Admin'") && blk.includes("'vendor-support'") && blk.includes('impersonatedBy') && blk.includes('twofa_accountant_allowed') && blk.includes('twofa_accountant_stopped'));
  assert.ok(/PROTECTED_KV_WRITE_KEYS = \[[^\]]*'twofa-accountant'/.test(server));
});
test('screens: Admin tick, and the Accountant gets the My Account card (which hides itself when not allowed)', () => {
  assert.ok(p3.includes('twofaAcctChk') && p3.includes('setTwofaAccountant') && p3.includes('/api/account/2fa/accountant'));
  assert.ok(p1.includes("u.role === 'Accountant'") && p1.includes("if(!st || !st.allowed){ box.style.display = 'none'; return; }"));
});
done();
