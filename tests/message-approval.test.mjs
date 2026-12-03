// Messages from some roles (default Office Assistant) wait for the Admin or Principal.   Run:  node tests/message-approval.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), ui = rd('public/modules/99-message-approval.js'), comms = rd('public/modules/20-communications-module-intro.js'), idx = rd('public/index.html');
const grab = (a, b) => { const i = server.indexOf(a); assert.ok(i > -1, a); const j = server.indexOf(b, i); assert.ok(j > i, b); return server.slice(i, j); };
const route = (verb, p) => { const i = server.indexOf(`app.${verb}('${p}'`); assert.ok(i > -1, p); return server.slice(i, server.indexOf('\n});\n', i)); };

function harness(roles) {
  const held = [];
  const src = grab('async function needsMessageApproval', 'let _heldReady') + grab('async function holdMessage', "app.get('/api/message-approval'");
  const f = new Function('messageApprovalRoles', 'MA_NEVER', 'storeHeld', src + '; return { needsMessageApproval, holdMessage };')(async () => roles, ['Admin', 'Principal', 'Student', 'Parent'], async (...a) => { held.push(a); return 'hm_1'; });
  const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
  return { f, held, res };
}
test('a held role gets 202 and nothing is sent; Admin, Principal and the approver replay are never held', async () => {
  const h = harness(['Office Assistant']);
  const mk = (role, extra = {}) => Object.assign({ authUser: { id: 'u1', name: 'Asha', role }, path: '/api/notifications/broadcast', method: 'POST', body: { title: 'Holiday', body: 'School closed', studentIds: ['a', 'b'] } }, extra);
  let r = h.res(); assert.equal(await h.f.holdMessage(mk('Office Assistant'), r, 'notice', 'Notice: Holiday', 2), true);
  assert.equal(r.code, 202); assert.equal(r.body.held, true); assert.equal(h.held.length, 1); assert.equal(h.held[0][1], 'notice');
  for (const role of ['Admin', 'Principal', 'Teacher']) { r = h.res(); assert.equal(await h.f.holdMessage(mk(role), r, 'notice', 'x', 1), false, role); assert.equal(r.body, null); }
  r = h.res(); assert.equal(await h.f.holdMessage(mk('Office Assistant', { __approvedReplay: true }), r, 'notice', 'x', 1), false);
  assert.equal(h.held.length, 1);
});
test('the Admin can add more roles, but Admin, Principal, Student and Parent can never be held', async () => {
  const h = harness(['Teacher', 'Accountant']);
  assert.equal(await h.f.needsMessageApproval({ authUser: { role: 'Teacher' } }), true);
  assert.equal(await h.f.needsMessageApproval({ authUser: { role: 'Principal' } }), false);
  assert.ok(server.includes("const MA_NEVER = ['Admin', 'Principal', 'Student', 'Parent']"));
  assert.ok(route('put', '/api/message-approval').includes("req.authUser.role !== 'Admin'"));
});
test('every way a role can message families is held: notices, fee reminders, parent reminders, teacher inputs, the message log', () => {
  for (const [v, p, k] of [['post', '/api/notifications/broadcast', 'notice'], ['post', '/api/fee-reminders/send-now', 'fee'], ['post', '/api/parent-reminders', 'reminder'], ['post', '/api/teacher-inputs', 'input']])
    assert.ok(route(v, p).includes(`holdMessage(req, res, '${k}'`), p);
  assert.ok(/resource === 'comms-messages' && req\.method !== 'GET' && req\.authUser && await needsMessageApproval\(req\)/.test(server));
  assert.ok(route('post', '/api/held-messages').includes('needsMessageApproval(req)'));
});
test('only Admin or Principal decide; an approval is sent once by the server through the normal route; a failed send stays waiting', () => {
  const d = route('put', '/api/held-messages/:id/decide');
  assert.ok(d.includes('MANAGEMENT_ROLES.includes(req.authUser.role)') && d.includes('_heldInFlight') && d.includes("status = 'pending', error"));
  assert.ok(d.includes('replayAs(me') && d.includes("'/api/comms-messages'") && d.includes("'/api/notifications/broadcast'"));
  assert.ok(d.includes("decision === 'approve'") && d.includes("status = 'rejected'") && d.includes('sendPushToUser(h.requested_by'));
});
test('the server only believes the replay header when it carries this process\'s secret token; the send falls back to the public address when the host blocks self-connections', () => {
  assert.ok(server.includes("const REPLAY_TOKEN = crypto.randomBytes(24)"));
  const m = grab('// An approved held message is sent by the server itself', 'try {\n    const token = parseCookies(req).sid;');
  assert.ok(m.includes('=== REPLAY_TOKEN') && m.includes('req.__approvedReplay = true'));
  assert.ok(server.includes('_replayBase') && server.includes("'/api/replay-selftest'") && server.includes('AbortSignal.timeout'));
  assert.ok(!/REPLAY_TOKEN[^;]*res\.(json|send)/.test(server));
});
test('the screens: Compose holds instead of sending, the approver sees a waiting list, WhatsApp is off for held roles, Admin office is alerted', () => {
  assert.ok(comms.includes('commsHoldIfNeeded(record, targets'));
  assert.ok(ui.includes("/api/held-messages") && ui.includes("data-ma=\"approve\"") && ui.includes('ma-nowa') && ui.includes('Whose messages need approval?'));
  assert.ok(idx.includes('modules/99-message-approval.js'));
  assert.ok(server.includes("title: 'A message is waiting for your approval'") && server.includes('heldMessages'));
});
done();
