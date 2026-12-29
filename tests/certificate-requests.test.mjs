// Parent certificate requests: who may ask, who may answer, and "Ready" only for a certificate that was really issued.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as R from '../certificate-request-rules.js';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') || f.startsWith('certificate') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('Certificate requests');
const all = R.settingsFrom({ enabled: true });
test('settings default to OFF with every type ready; unknown types are dropped', () => {
  assert.equal(R.settingsFrom(undefined).enabled, false); assert.deepEqual(R.settingsFrom(undefined).types, R.CERT_TYPES);
  assert.deepEqual(R.settingsFrom({ types: ['Study', 'Bogus'] }).types, ['Study']);
  assert.equal(R.settingsFrom({ enabled: false }).enabled, false); assert.equal(R.settingsFrom({ enabled: true }).enabled, true);
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'Bank account' }, undefined, []).status, 403);   // never switched on
});
test('a new request needs a known, allowed type and a purpose', () => {
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'Bank account' }, all, []).request.type, 'Study');
  assert.equal(R.checkNewRequest({ type: 'Nope', purpose: 'Bank account' }, all, []).status, 400);
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'a' }, all, []).status, 400);
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'x'.repeat(301) }, all, []).status, 400);
  assert.equal(R.checkNewRequest({ type: 'Transfer', purpose: 'New school' }, { types: ['Study'] }, []).status, 403);
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'Bank account' }, { enabled: false }, []).status, 403);
});
test('no second open request of the same type; no flood', () => {
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'Bank' }, all, [{ type: 'Study', status: 'Pending' }]).status, 409);
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'Bank' }, all, [{ type: 'Study', status: 'Ready' }]).status, 409);
  assert.ok(R.checkNewRequest({ type: 'Study', purpose: 'Bank' }, all, [{ type: 'Study', status: 'Collected' }, { type: 'Study', status: 'Declined' }]).request);
  const five = ['Transfer', 'Character', 'Migration', 'Study', 'X'].map(t => ({ type: t, status: 'Pending' }));
  assert.equal(R.checkNewRequest({ type: 'Study', purpose: 'Bank' }, all, five.slice(0, 5).map((r, i) => i === 3 ? { type: 'Q', status: 'Pending' } : r)).status, 429);
});
test('access: Admin and Principal handle by default; teachers and parents do not; roles can be ticked', () => {
  assert.deepEqual(R.certAccess({ role: 'Admin' }), { scope: 'all', canProcess: true });
  assert.deepEqual(R.certAccess({ role: 'Principal' }), { scope: 'all', canProcess: true });
  assert.equal(R.certAccess({ role: 'Teacher' }).scope, 'none');
  assert.equal(R.certAccess({ role: 'Parent' }).scope, 'none'); assert.equal(R.certAccess({ role: 'Student' }).scope, 'none');
  assert.deepEqual(R.certAccess({ role: 'Accountant', override: { view: true, approve: false } }), { scope: 'all', canProcess: false });
  assert.deepEqual(R.certAccess({ role: 'Principal', override: { view: false } }), { scope: 'none', canProcess: false });
});
const A = { scope: 'all', canProcess: true };
test('Ready needs a really issued certificate; Decline needs a reason; no double answers', () => {
  assert.equal(R.checkDecision(A, { status: 'Pending' }, 'Ready', '', false).status, 409);
  assert.equal(R.checkDecision(A, { status: 'Pending' }, 'Ready', '', true).status, 'Ready');
  assert.equal(R.checkDecision(A, { status: 'Pending' }, 'Decline', '', true).status, 400);
  assert.equal(R.checkDecision(A, { status: 'Pending' }, 'Decline', 'Fees pending', false).status, 'Declined');
  assert.equal(R.checkDecision(A, { status: 'Ready' }, 'Ready', '', true).status, 409);
  assert.equal(R.checkDecision(A, { status: 'Declined' }, 'Decline', 'again', true).status, 409);
  assert.equal(R.checkDecision({ scope: 'all', canProcess: false }, { status: 'Pending' }, 'Ready', '', true).status, 403);
});
test('Collected only after Ready', () => {
  assert.equal(R.checkDecision(A, { status: 'Ready' }, 'Collected').status, 'Collected');
  assert.equal(R.checkDecision(A, { status: 'Pending' }, 'Collected').status, 409);
});
test('a parent can withdraw only their own waiting request', () => {
  assert.ok(R.checkCancel({ requestedBy: 'u1', status: 'Pending' }, 'u1').ok);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Pending' }, 'u2').status, 403);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Ready' }, 'u1').status, 409);
});
test('server: own child only, certificate must exist in the issued register, settings Admin-only, audit logged', () => {
  const s = rd('server.js');
  assert.match(s, /app\.post\('\/api\/certificate-requests'[\s\S]{0,400}getLinkedStudent\(req\.authUser\.id\)/);
  assert.match(s, /FROM certificates_issued WHERE resource = 'students' AND record_id = \$\{String\(studentId\)\} AND type = \$\{type\}/);
  assert.match(s, /key === 'certificate-request-settings'[\s\S]{0,200}role !== 'Admin'/);
  assert.match(s, /CERT_REQUEST_SENT/); assert.match(s, /'CERT_REQUEST_' \+ d\.status\.toUpperCase\(\)/);
  assert.match(s, /AND status = \$\{from\}/);
});
test('pages: tabs, permission row and script are wired', () => {
  assert.match(rd('02-roles-permissions.js'), /key:'inbox_certificates'/);
  assert.match(rd('99b-certificate-requests.js'), /mptab-certs/); assert.match(rd('99b-certificate-requests.js'), /inboxtab-certs/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /99b-certificate-requests\.js/);
});
done();
