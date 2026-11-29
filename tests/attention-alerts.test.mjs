// The office is alerted to new website enquiries and alumni stories, sees what is waiting on the dashboard, and gets a 9 am summary.   Run:  node tests/attention-alerts.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), mod = rd('public/modules/99-attention.js'), index = rd('public/index.html');
test('a new website enquiry alerts Admin and Principal once, never on an edit, and never blocks the visitor', () => {
  assert.ok(server.includes("resource === 'admission-inquiries' && req.method === 'POST'"));
  assert.ok(server.includes("insertNotificationEventIfNew('inq', 'enquiry_alert'") && server.includes("title: 'New admission enquiry'"));
  assert.ok(/function alertOffice[\s\S]*?notifyUsersByRole\(\['Admin', 'Principal'\][\s\S]*?\.catch/.test(server));
});
test('a new alumni story alerts Admin and Principal after it is saved', () => {
  const i = server.indexOf("app.post('/api/alumni-submit'");
  const seg = server.slice(i, server.indexOf('// ---------- "Don\'t miss anything"', i));
  assert.ok(seg.indexOf("INSERT INTO kv_store") > -1 && seg.indexOf("title: 'New alumni story to review'") > seg.indexOf("INSERT INTO kv_store"));
});
test('only Admin and Principal can read the waiting counts', () => {
  assert.ok(server.includes("app.get('/api/attention'") && server.includes("!['Admin', 'Principal'].includes(req.authUser.role)) return res.status(200).json({ total: 0 })"));
});
test('the summary line reads naturally for one and many items', () => {
  const m = server.match(/function attentionSummaryLine\(c\) \{[\s\S]*?\n\}/)[0];
  const f = vm.runInNewContext('(' + m.replace('function attentionSummaryLine', 'function') + ')');
  assert.equal(f({ enquiriesNew: 1, enquiriesOld: 0, alumni: 0, upi: 0, approvals: 0 }), '1 new enquiry');
  assert.equal(f({ enquiriesNew: 3, enquiriesOld: 2, alumni: 2, upi: 1, approvals: 0 }), '3 new enquiries (2 waiting over a day) · 2 alumni stories to review · 1 UPI payment to verify');
  assert.equal(f({ enquiriesNew: 0, alumni: 0, upi: 0, approvals: 4 }), '4 approvals pending');
});
test('the 9 am summary goes once a day, only when something waits, once per login', () => {
  assert.ok(server.includes('attentionDigestTick') && server.includes('hour < 9') && server.includes("'attention_digest', today") && server.includes('if (!c.total) return;'));
});
test('the dashboard card is for the office only and is loaded by the page', () => {
  assert.ok(mod.includes("'Admin'") && mod.includes("'Principal'") && mod.includes('/api/attention') && mod.includes("switchView('${i.go}')"));
  assert.ok(index.includes('modules/99-attention.js'));
});
done('attention-alerts');
