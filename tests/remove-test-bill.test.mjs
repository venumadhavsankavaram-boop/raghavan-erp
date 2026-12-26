// Removing a test bill: only a fully-returned, net-zero, unlinked, unclosed bill, by the real Admin.   Run:  node tests/remove-test-bill.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import { checkRemoveTestBill as chk } from '../inventory-copy-rules.js';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
console.log('Remove test bill');
const sale = { id: 's1', billNo: 'B2026-000001', date: '2026-12-26', qty: 1, paidAmount: 60, studentId: '' };
const ret = { id: 'r1', saleId: 's1', qty: 1, refundAmount: 60, condition: 'Resellable' };
const base = { role: 'Admin', impersonated: false, billNo: 'B2026-000001', reason: 'Test sale by Venu', sales: [sale], returns: [ret], collections: [], closings: [] };
test('a fully returned, net-zero test bill can be removed', () => { const o = chk(base); assert.equal(o.error, undefined); assert.deepEqual(o.saleIds, ['s1']); assert.deepEqual(o.returnIds, ['r1']); });
test('only the real Admin', () => { assert.equal(chk({ ...base, role: 'Principal' }).status, 403); assert.equal(chk({ ...base, impersonated: true }).status, 403); });
test('bad bill number or missing reason is refused', () => { assert.equal(chk({ ...base, billNo: 'x' }).status, 400); assert.equal(chk({ ...base, reason: 'no' }).status, 400); assert.equal(chk({ ...base, billNo: 'B2026-000009' }).status, 404); });
test('a real sale (not returned, or only partly) is never removable', () => {
  assert.equal(chk({ ...base, returns: [] }).status, 409);
  assert.equal(chk({ ...base, sales: [{ ...sale, qty: 2 }] }).status, 409);
});
test('the refund must equal what was paid', () => assert.equal(chk({ ...base, returns: [{ ...ret, refundAmount: 50 }] }).status, 409));
test('a damaged return would change stock, so it stays', () => assert.equal(chk({ ...base, returns: [{ ...ret, condition: 'Damaged' }] }).status, 409));
test('a bill tied to a student\'s fees, or with a balance collected, stays', () => {
  assert.equal(chk({ ...base, sales: [{ ...sale, studentId: 'stu1' }] }).status, 409);
  assert.equal(chk({ ...base, collections: [{ saleId: 's1' }] }).status, 409);
});
test('a day that was already closed stays', () => assert.equal(chk({ ...base, closings: [{ date: '2026-12-26' }] }).status, 409));
test('other bills are untouched', () => { const o = chk({ ...base, sales: [sale, { ...sale, id: 's2', billNo: 'B2026-000002' }], returns: [ret, { ...ret, id: 'r2', saleId: 's2' }] }); assert.deepEqual(o.saleIds, ['s1']); assert.deepEqual(o.returnIds, ['r1']); });
const block = server.slice(server.indexOf("app.post('/api/inventory/remove-test-bill'"), server.indexOf("app.post('/api/concerns'"));
test('the server saves a full copy FIRST, then removes, then audits', () => {
  const a = block.indexOf("kvWrite('inventory-reserved-bills'"), b = block.indexOf("kvWrite('inventory-sales'");
  assert.ok(a > 0 && b > a); assert.match(block, /INVENTORY_TEST_BILL_REMOVED/);
});
test('the reserved list is Admin-write only and counts in the next bill number', () => {
  assert.match(server, /'inventory-vendor-returns', 'inventory-reserved-bills'\]\.includes\(key\)\) refused = copyRules\.checkAdminOnlyWrite/);
  assert.match(fs.readFileSync(new URL('../public/modules/22o-inventory-day-close.js', import.meta.url), 'utf8'), /inventoryReservedBills/);
});
done('remove test bill');
