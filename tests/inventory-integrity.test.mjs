// Inventory numbers must add up: money (later payments, returns) and stock (baseline, teacher copies, adjustments).   Run:  node tests/inventory-integrity.test.mjs
import assert from 'node:assert/strict';
import { load, test, done } from './helpers.mjs';

const R2 = n => Math.round((Number(n) || 0) * 100) / 100;
const NAMES = ['ivTcIsApproved', 'ivCalcMoney', 'ivNetSold', 'inventoryNetTotals', 'ivSumBy', 'ivReceivedQty', 'ivMovements', 'ivStockProof'];
function box(o = {}) {
  return load('22m-inventory-integrity.js', NAMES, {
    inventoryItems: [], inventorySales: [], inventoryReturns: [], inventoryVendorReturns: [], inventoryPurchases: [],
    inventoryAdjustments: [], inventoryTeacherIssues: [], inventoryCollections: [], inventoryBaseline: null, studentExtraFees: [], ivR2: R2, ...o,
  });
}
const sale = (id, o = {}) => ({ id, itemId: 'i1', itemName: 'Shirt', qty: 2, totalAmount: 1000, totalCost: 600, discount: 0, paidAmount: 600, buyerType: 'Student', studentId: 's1', sefId: 'e_' + id, ...o });

console.log('Money');
test('balance paid later through Manage Fee is counted as collected', () => {
  const b = box({ inventorySales: [sale('a')], studentExtraFees: [{ id: 'e_a', amount: 1000, paidAmount: 1000 }] });
  const m = b.ivCalcMoney(); assert.equal(m.collected, 1000); assert.equal(m.due, 0);
});
test('part-paid sale still shows the real due', () => {
  const b = box({ inventorySales: [sale('a')], studentExtraFees: [{ id: 'e_a', amount: 1000, paidAmount: 600 }] });
  assert.equal(b.ivCalcMoney().due, 400);
});
test('return reduces net sales and stock units; billed - returns - collected = due', () => {
  const b = box({
    inventorySales: [sale('a', { sefId: '', buyerType: 'Staff', studentId: '', paidAmount: 500 })],
    inventoryReturns: [{ id: 'r1', saleId: 'a', itemId: 'i1', qty: 1, refundAmount: 500, costReversed: 300, cashRefunded: 250 }],
  });
  const m = b.ivCalcMoney();
  assert.equal(m.net, 500); assert.equal(m.collected, 250); assert.equal(m.due, 250); assert.equal(m.units, 1);
  assert.equal(R2(m.gross - m.returned - m.net), 0);
  assert.equal(R2(m.net - m.collected - m.due + m.credit), 0);
});
test('overpayment is shown as credit, never hidden', () => {
  const b = box({ inventorySales: [sale('a')], studentExtraFees: [{ id: 'e_a', amount: 1000, paidAmount: 1200 }] });
  const m = b.ivCalcMoney(); assert.equal(m.credit, 200); assert.equal(m.due, 0);
});
test('"Sold" on product cards is net of returns', () => {
  const b = box({ inventorySales: [sale('a'), sale('b')], inventoryReturns: [{ id: 'r', saleId: 'a', itemId: 'i1', qty: 1, refundAmount: 500, costReversed: 300 }] });
  assert.equal(b.ivNetSold('i1'), 3);
});

console.log('Stock proof');
const it = q => ({ id: 'i1', name: 'Shirt', quantity: q });
const snap = (o = {}) => ({ items: { i1: { qty: 10, received: 0, sold: 0, returned: 0, vendorReturned: 0, teacherOut: 0, teacherBack: 0, ...o } } });
test('before the stock check starts nothing is claimed', () => { assert.equal(box().ivStockProof(it(10)).started, false); });
test('sales, buyer returns, vendor returns and receipts all reconcile', () => {
  const b = box({
    inventoryBaseline: snap(),
    inventorySales: [sale('a', { qty: 3 })], inventoryReturns: [{ id: 'r', saleId: 'a', itemId: 'i1', qty: 1 }],
    inventoryVendorReturns: [{ id: 'v', itemId: 'i1', qty: 2 }],
    inventoryPurchases: [{ id: 'p', itemId: 'i1', receipts: [{ qty: 5 }] }],
  });
  const p = b.ivStockProof(it(10 - 3 + 1 - 2 + 5)); assert.equal(p.expected, 11); assert.equal(p.diff, 0);
});
test('stock that changed without a record shows a difference', () => {
  const p = box({ inventoryBaseline: snap() }).ivStockProof(it(7)); assert.equal(p.diff, -3);
});
test('teacher copies: out when issued, back only if returned in good condition', () => {
  const issue = { id: 't', itemId: 'i1', qty: 4, returns: [{ qty: 1, condition: 'Good' }, { qty: 1, condition: 'Damaged' }] };
  const p = box({ inventoryBaseline: snap(), inventoryTeacherIssues: [issue] }).ivStockProof(it(10 - 4 + 1));
  assert.equal(p.expected, 7); assert.equal(p.diff, 0);
});
test('recorded adjustments close a difference; a new product is flagged', () => {
  const b = box({ inventoryBaseline: snap(), inventoryAdjustments: [{ itemId: 'i1', qty: -3 }] });
  assert.equal(b.ivStockProof(it(7)).diff, 0);
  const n = box({ inventoryBaseline: { items: {} } }).ivStockProof(it(0)); assert.equal(n.isNew, true);
});
done('inventory integrity');
