// WhatsApp fee reminders (click-to-send): phone cleaning, message, and the server guarantees.   Run:  node tests/fee-whatsapp.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const client = read('../public/modules/99-fee-whatsapp.js'), server = read('../server.js');
const ctx = { window: {}, document: { readyState: 'complete', getElementById: () => null, querySelector: () => null }, console, fetch: async () => ({}), encodeURIComponent };
ctx.window = ctx; vm.runInNewContext(client, ctx);
const { waPhone, waMessage, waLink } = ctx.__feeWhatsApp;
console.log('WhatsApp fee reminders');

test('Indian mobiles are cleaned to 91XXXXXXXXXX', () => {
  ['9876543210', '+91 98765 43210', '91-9876543210', '(98765) 43210'].forEach(x => assert.equal(waPhone(x), '919876543210', x));
});
test('landlines, short, long and non-mobile numbers get no button', () => {
  ['', null, '12345', '08572 245678', '09876543210', '5876543210', '98765432101234', 'abc'].forEach(x => assert.equal(waPhone(x), '', String(x)));
});
test('the message fills school, student, class and the rupee amount', () => {
  const m = waMessage('Hi from {school}: {amount} due for {student} ({class}).', { school: 'Raghavan School', amount: 12500, student: 'Ravi K', className: '10th Class-A' });
  assert.equal(m, 'Hi from Raghavan School: ₹12,500 due for Ravi K (10th Class-A).');
});
test('an unknown {word} is left alone and amounts are whole rupees', () => {
  assert.equal(waMessage('{amount} {other}', { amount: 999.6 }), '₹1,000 {other}');
});
test('the link is wa.me with the text encoded', () => {
  const l = waLink('919876543210', 'a b&c ₹1');
  assert.equal(l, 'https://wa.me/919876543210?text=a%20b%26c%20%E2%82%B91');
});
test('the client sends nothing by itself: it only opens WhatsApp', () => assert.ok(!/api\.whatsapp|graph\.facebook|Authorization/i.test(client)));

const block = server.slice(server.indexOf("// ---------- Fee reminders (WhatsApp click-to-send)"), server.indexOf("// ---------- Parent downloads"));
test('parents and students are refused by the server', () => assert.equal((block.match(/PARENT_LOGIN_ROLES\.includes\(req\.authUser\.role\)\) return res\.status\(403\)/g) || []).length, 2, 'count'));
test('reading needs Manage Fee view; logging needs Manage Fee create', () => {
  assert.match(block, /checkModuleAccess\(req, res, \['managefee'\], true\)/);
  assert.match(block, /checkModuleAccess\(req, res, \['managefee'\], false\)/);
});
test('a switched-off school cannot log reminders', () => assert.match(block, /settings\.enabled\)\s*return res\.status\(403\)/));
test('the amount must be a real positive number and the student must exist', () => {
  assert.match(block, /amount <= 0 \|\| amount > 10000000/); assert.match(block, /Student not found/);
});
test('only the real Admin can change the switch or wording; {amount} is mandatory', () => {
  assert.match(block, /settings'[\s\S]{0,200}role !== 'Admin' \|\| req\.authUser\.impersonatedBy/);
  assert.match(block, /includes\('\{amount\}'\)/);
});
test('opening a reminder and changing the setting are both in the audit trail', () => { assert.match(block, /FEE_REMINDER_OPENED/); assert.match(block, /FEE_REMINDER_SETTING/); });
test('the screen is loaded and the button only shows with the Create tick', () => {
  assert.match(read('../public/index.html'), /99-fee-whatsapp\.js/);
  assert.match(client, /canSub\('managefee_defaulters', 'managefee', 'create'\)/);
});
done('whatsapp fee reminders');
