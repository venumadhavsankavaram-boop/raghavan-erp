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
  assert.ok(d.includes('MANAGEMENT_ROLES.includes(req.authUser.role)') && d.includes("status = 'sending', claim") && d.includes("status = 'pending', claim = NULL, error"));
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

// ---- Approving can never repeat: one winner, a notice is posted once, nobody is notified twice, an unknown outcome is not guessed again ----
function decideHarness(row, comms = new Set()) {
  const calls = [];
  const sql = async (strings, ...v) => {
    const t = strings.join('?').replace(/\s+/g, ' ');
    if (/^SELECT \* FROM held_messages WHERE id/.test(t)) return row.id ? [{ ...row }] : [];
    if (/^UPDATE held_messages SET status = 'sending'/.test(t)) { if (row.status === 'pending') { row.status = 'sending'; row.claim = v[0]; row.claimed_at = new Date(); } return []; }
    if (/^SELECT status, claim FROM held_messages/.test(t)) return [{ status: row.status, claim: row.claim }];
    if (/^SELECT id FROM comms_messages/.test(t)) return comms.has(v[0]) ? [{ id: v[0] }] : [];
    if (/^UPDATE held_messages SET status = 'pending'/.test(t)) { row.status = 'pending'; row.claim = null; row.error = v[0]; return []; }
    if (/^UPDATE held_messages SET status = 'approved'/.test(t)) { row.status = 'approved'; row.claim = null; return []; }
    if (/^UPDATE held_messages SET status = 'unsure'/.test(t)) { row.status = 'unsure'; row.error = v[0]; return []; }
    if (/^UPDATE held_messages SET status = 'rejected'/.test(t)) { row.status = 'rejected'; return []; }
    throw new Error('unexpected sql: ' + t);
  };
  const src = route('put', '/api/held-messages/:id/decide');
  const handler = new Function('app', 'sql', 'crypto', 'MANAGEMENT_ROLES', 'noteReplayBase', 'heldEnsureTable', 'auditNote', 'clientIp', 'sendPushToUser', 'shapeHeld', 'replayAs', 'console',
    src.replace("app.put('/api/held-messages/:id/decide', ", 'return (') + '\n})');
  return { calls, comms, sql, handler };
}
const mkRes = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };
function setup(row, replay, comms) {
  const H = decideHarness(row, comms);
  const replayAs = async (u, m, p, b) => { H.calls.push({ p, b }); return replay(p, b, H); };
  const fn = H.handler({}, H.sql, { randomBytes: () => ({ toString: () => Math.random().toString(16).slice(2) }) }, ['Admin', 'Principal'], () => {}, async () => {}, () => {}, () => '1.1.1.1', async () => {}, r => ({ status: r.status }), replayAs, { error() {} });
  const call = () => { const r = mkRes(); return fn({ params: { id: 'hm1' }, body: { decision: 'approve' }, authUser: { id: 'a1', name: 'Admin', role: 'Admin' } }, r).then(() => r); };
  return { H, call };
}
const commsRow = () => ({ id: 'hm1', kind: 'comms', status: 'pending', summary: 's', payload: JSON.stringify({ record: { id: 'msg_1', title: 'T', body: 'B', channels: ['In-App', 'Push'] }, studentIds: ['s1'], staffIds: [], push: true }), requested_by: 'u9' });
test('two approvals at once: only one runs, the notice is posted once', async () => {
  const row = commsRow(); const comms = new Set();
  const { H, call } = setup(row, async (p, b, h) => { if (p === '/api/comms-messages') comms.add(b.id); await new Promise(r => setTimeout(r, 20)); return { ok: true, status: 200, json: {} }; }, comms);
  const [a, b] = await Promise.all([call(), call()]);
  assert.deepEqual([a.code, b.code].sort(), [200, 400]);
  assert.equal(H.calls.filter(c => c.p === '/api/comms-messages').length, 1);
  assert.equal(row.status, 'approved');
});
test('a retry after the send step failed does not post the notice again, and the send carries a once-only key', async () => {
  const row = commsRow(); const comms = new Set(); let failBroadcast = true;
  const { H, call } = setup(row, async (p, b) => { if (p === '/api/comms-messages') { comms.add(b.id); return { ok: true, status: 200, json: {} }; } if (failBroadcast) return { ok: false, status: 500, json: { error: 'push down' } }; return { ok: true, status: 200, json: {} }; }, comms);
  let r = await call(); assert.equal(r.code, 502); assert.equal(row.status, 'pending');
  failBroadcast = false; r = await call(); assert.equal(r.code, 200); assert.equal(row.status, 'approved');
  assert.equal(H.calls.filter(c => c.p === '/api/comms-messages').length, 1, 'posted once');
  const sends = H.calls.filter(c => c.p === '/api/notifications/broadcast'); assert.equal(sends.length, 2);
  assert.ok(sends.every(c => c.b.dedupeKey === 'held:hm1'));
});
test('when the answer never came back for a non-notice, it is marked unsure and never sent again by guesswork', async () => {
  const row = { id: 'hm1', kind: 'fee', status: 'pending', summary: 'Fee reminder', payload: JSON.stringify({ method: 'POST', path: '/api/fee-reminders/send-now', body: { items: [1] } }), requested_by: 'u9' };
  const { H, call } = setup(row, async () => { const e = new Error('timed out'); e.ambiguous = true; throw e; });
  let r = await call(); assert.equal(r.code, 502); assert.equal(row.status, 'unsure');
  r = await call(); assert.equal(r.code, 400); assert.equal(H.calls.length, 1);
});
test('a slow answer is never retried through the other address (that is how a job ran twice)', () => {
  const body = grab('async function replayAs', 'function noteReplayBase');
  assert.ok(body.includes("e.name === 'TimeoutError'") && body.includes('e.ambiguous = true; throw e'));
  assert.ok(server.includes("claimed_at < DATE_SUB(now(), INTERVAL 3 MINUTE)") && server.includes("status = 'sending', claim = ${claim}"));
});
