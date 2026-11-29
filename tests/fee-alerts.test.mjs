// Fee reminders: each family gets its own balance, the app shows it on opening, fee notices reach the families they were sent to.   Run:  node tests/fee-alerts.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), comms = rd('public/modules/20-communications-module-intro.js'), nbx = rd('public/modules/20d-notice-targeting-ui.js');
const fees = rd('public/modules/08-fees-ledger-refunds.js'), banner = rd('public/modules/99-fee-alerts.js'), index = rd('public/index.html');

test('a fee notice reaches exactly the families it was sent to (server and screen agree), and ids never leak', () => {
  assert.ok(server.includes("if (sc === 'defaulters') return Array.isArray(m.recipientIds) && m.recipientIds.includes(s.id);"));
  assert.ok(nbx.includes("if(sc === 'defaulters') return Array.isArray(n.recipientIds) && n.recipientIds.includes(s.id);"));
  assert.ok(server.includes('.map(stripRecipients)') && /function stripRecipients[\s\S]*?delete c\.recipientIds/.test(server));
  const m = vm.runInNewContext(server.slice(server.indexOf('function noticeForStudent'), server.indexOf('// Posting a notice to the PUBLIC website')) + ';noticeForStudent', {});
  const msg = { channels: ['In-App'], audienceScope: 'defaulters', recipientIds: ['a'] };
  assert.equal(m(msg, { id: 'a', class_name: '5', section: 'A' }), true);
  assert.equal(m(msg, { id: 'b', class_name: '5', section: 'A' }), false);
});
test('one push sends every family its own balance, once a day, and says who could not be reached', () => {
  const r = server.slice(server.indexOf("app.post('/api/fee-reminders/send-now'"), server.indexOf('// Fans a Communications'));
  assert.ok(r.includes("checkModuleAccess(req, res, ['managefee'])") && r.includes("insertNotificationEventIfNew(id, 'fee_manual', today)"));
  assert.ok(r.includes('sendPushToStudent(id, payload)') && r.includes('recordNotification(u, payload)') && r.includes('noLogin.push(name)'));
  assert.ok(r.includes('fmtMoneyServer(amount)') && r.includes('alreadyToday') && r.includes('phoneAlerts'));
  assert.ok(server.includes('async function studentsWithLogin') && server.includes('studentsWithoutLogin: noLoginN'));
});
test('Communications: fee defaulters turn on app and phone alert, always keep the notice in the app, and report honestly', () => {
  assert.ok(comms.includes("if(k === 'defaulters'){ if(!commsInApp) toggleCommsChannel('inapp'); if(!commsPush) toggleCommsChannel('push'); }"));
  assert.ok(!comms.includes("getElementById('commsAudienceScope')"));
  assert.ok(comms.includes("const inApp = commsInApp || isFee") && comms.includes('recipientIds: isFee'));
  assert.ok(comms.includes("fetch('/api/fee-reminders/send-now'") && comms.includes('ITS OWN amount'));
  assert.ok(comms.includes('commsReachNote') && comms.includes('reachFailed'));
});
test('Manage Fee: Notify sends app + phone alerts with each family\'s own balance, not only WhatsApp links', () => {
  assert.ok(fees.includes('async function sendFeeAlerts') && fees.includes("fetch('/api/fee-reminders/send-now'"));
  assert.ok(fees.includes('feeAlertItem') && fees.includes('amount: d.total') && fees.includes('overdueAmount'));
  assert.ok(fees.includes("onclick=\"sendFeeAlerts()\"") && fees.includes('Send WhatsApp'));
});
test('the app shows the family its balance as soon as it opens, from the live ledger', () => {
  assert.ok(banner.includes('computePendingFeeRows') && banner.includes('sessionStorage') && banner.includes('renderMyProfileBody = async function'));
  assert.ok(banner.includes("currentUser.role === 'Student' || currentUser.role === 'Parent'") && banner.includes("loadPaymentsData"));
  assert.ok(index.includes('modules/99-fee-alerts.js'));
});
test('the family alert is amber before the due date, red after it, deep red after 30 days (worked from the real ledger rows)', () => {
  const run = (rows, today) => {
    const ctx = { window: {}, document: { getElementById: () => null, body: {} }, setInterval: () => 0, clearInterval() {}, sessionStorage: {},
      localISODate: () => today, isValidISODate: d => /^\d{4}-\d{2}-\d{2}$/.test(d || ''), fmtMoney: n => '₹' + n, currentUser: null, console };
    ctx.computePendingFeeRows = () => rows;
    vm.runInNewContext(banner, ctx);
    return ctx.window.feeDueSnapshot({ id: 's1' });
  };
  const cat = (insts, dueTillToday, late = 0) => ({ type: 'category', outstanding: insts.reduce((a, i) => a + i.outstanding, 0), dueTillToday, lateFee: late, installments: insts });
  const soon = run({ totalPendingOutstanding: 5000, pendingRows: [cat([{ due: '2026-12-05', outstanding: 5000 }], 0)] }, '2026-12-01');
  assert.equal(soon.tier, 'soon'); assert.equal(soon.next, '2026-12-05'); assert.equal(soon.overdue, 0);
  const late = run({ totalPendingOutstanding: 8000, pendingRows: [cat([{ due: '2026-11-20', outstanding: 3000 }, { due: '2026-12-20', outstanding: 5000 }], 3000, 150)] }, '2026-12-01');
  assert.equal(late.tier, 'overdue'); assert.equal(late.days, 11); assert.equal(late.oldest, '2026-11-20'); assert.equal(late.overdue, 3000); assert.equal(late.late, 150);
  const urgent = run({ totalPendingOutstanding: 3000, pendingRows: [cat([{ due: '2026-10-01', outstanding: 3000 }], 3000)] }, '2026-12-01');
  assert.equal(urgent.tier, 'urgent'); assert.equal(urgent.days, 61);
  assert.equal(run({ totalPendingOutstanding: 0, pendingRows: [] }, '2026-12-01'), null);
});
test('the office can check delivery per family: login, alert received, opened, phone ready (read-only, office roles only)', () => {
  const r = server.slice(server.indexOf("app.post('/api/comms-delivery'"), server.indexOf('// Fans a Communications'));
  assert.ok(r.includes("['Admin', 'Principal', 'Accountant'].includes(req.authUser.role)") && r.includes('user_notifications') && r.includes('push_subscriptions'));
  assert.ok(r.includes('loginButNoAlert') && r.includes('noLogin') && r.includes('opened') && r.includes('phoneReady'));
  assert.ok(!/INSERT|UPDATE|DELETE/.test(r));
});
test('Message Log has a Delivery report for fee and student notices, for the office only', () => {
  const ui = rd('public/modules/20b-communications-ui.js');
  assert.ok(ui.includes('function cmDeliveryReport') && ui.includes("fetch('/api/comms-delivery'") && ui.includes('<th>Delivery</th>'));
  assert.ok(ui.includes("['Admin', 'Principal', 'Accountant'].includes(currentUser.role)") && ui.includes("titles.push('Fee due', 'Fee overdue')"));
});
test('a parent who has paid no longer sees the old Fee due / Fee overdue alert in the bell', () => {
  const m = rd('public/modules/99-fee-alerts.js');
  assert.ok(m.includes('__feeBellClean') && m.includes('Fee (due|overdue)') && m.includes('window.feeDueSnapshot(s)) return res'));
  assert.ok(!rd('public/index.html').includes('Opens a WhatsApp message pre-filled with a fee reminder'));
});
done('fee-alerts');
