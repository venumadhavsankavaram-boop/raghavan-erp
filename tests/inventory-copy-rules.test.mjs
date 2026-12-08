// Teacher copies: server approval rules + write-off and stock effects.   Run:  node tests/inventory-copy-rules.test.mjs
import assert from 'node:assert/strict';
import { load, test, done } from './helpers.mjs';
import { checkSalesWrite, checkReturnsWrite, checkCollectionsWrite, checkClosingsWrite, describeItemChanges, limitsFor, checkTeacherIssuesWrite as chk, checkAdminOnlyWrite, checkAppendOnlyWrite, copiesForStaff, acknowledgeCopy } from '../inventory-copy-rules.js';

const R2 = n => Math.round((Number(n) || 0) * 100) / 100;
const issue = (o = {}) => ({ id: 'i1', itemId: 'p1', itemName: 'Maths', qty: 1, staffId: 't1', staffName: 'Ravi', date: '2026-12-01', status: 'approved', returns: [], ...o });
const refused = r => assert.ok(r && r.status === 403, 'expected refusal, got ' + JSON.stringify(r));

console.log('Server rules');
test('Admin may do anything', () => assert.equal(chk('Admin', [], [issue()]), null));
test('others can add a request only as pending', () => {
  assert.equal(chk('Accountant', [], [issue({ status: 'pending' })]), null);
  refused(chk('Accountant', [], [issue({ status: 'approved' })]));
  refused(chk('Accountant', [], [issue({ status: 'pending', approvedBy: 'me' })]));
});
test('others cannot approve a waiting request', () => {
  refused(chk('Accountant', [issue({ status: 'pending' })], [issue({ status: 'approved' })]));
});
test('others cannot change qty or teacher of any record', () => {
  refused(chk('Accountant', [issue({ status: 'pending' })], [issue({ status: 'pending', qty: 9 })]));
});
test('others can add a pending return to an approved issue, not an approved one', () => {
  const p = [issue()];
  assert.equal(chk('Accountant', p, [issue({ returns: [{ id: 'r1', qty: 1, condition: 'Good', status: 'pending' }] })]), null);
  refused(chk('Accountant', p, [issue({ returns: [{ id: 'r1', qty: 1, condition: 'Good', status: 'approved' }] })]));
});
test('others cannot change or remove an existing return', () => {
  const p = [issue({ returns: [{ id: 'r1', qty: 1, condition: 'Lost', status: 'pending' }] })];
  refused(chk('Accountant', p, [issue({ returns: [{ id: 'r1', qty: 1, condition: 'Lost', status: 'approved' }] })]));
  refused(chk('Accountant', p, [issue({ returns: [] })]));
});
test('others can withdraw a pending request but not delete a decided one', () => {
  assert.equal(chk('Accountant', [issue({ status: 'pending' })], []), null);
  refused(chk('Accountant', [issue()], []));
});
test('editions and baseline are Admin only; adjustments are append-only for others', () => {
  assert.equal(checkAdminOnlyWrite('Admin'), null); refused(checkAdminOnlyWrite('Principal'));
  const a = [{ id: 'a1', qty: -1 }];
  assert.equal(checkAppendOnlyWrite('Accountant', a, [...a, { id: 'a2', qty: 5 }]), null);
  refused(checkAppendOnlyWrite('Accountant', a, [{ id: 'a1', qty: 0 }]));
  refused(checkAppendOnlyWrite('Accountant', a, []));
});
test('teacher sees only their own copies; acknowledge touches only their own record, once', () => {
  const L = [issue(), issue({ id: 'i2', staffId: 't2' })];
  assert.deepEqual(copiesForStaff(L, 't1').map(c => c.id), ['i1']);
  assert.equal(acknowledgeCopy(L, 't1', 'i2', 'Ravi', 'x').changed, false);
  const r = acknowledgeCopy(L, 't1', 'i1', 'Ravi', '2026-12-08T00:00:00Z');
  assert.equal(r.changed, true); assert.ok(r.issues[0].ack); assert.equal(r.issues[1].ack, undefined);
  assert.equal(acknowledgeCopy(r.issues, 't1', 'i1', 'Ravi', 'y').changed, false);
});

console.log('Stock and write-offs');
const MV = ['ivTcIsApproved', 'ivSumBy', 'ivReceivedQty', 'ivMovements'];
const WO = ['ivTcIsApproved', 'ivWriteOffs'];
const base = (o = {}) => ({ inventoryItems: [{ id: 'p1', costPrice: 100 }], inventorySales: [], inventoryReturns: [], inventoryVendorReturns: [], inventoryPurchases: [], inventoryAdjustments: [], inventoryTeacherIssues: [], ivR2: R2, IV_WRITEOFF_KINDS: ['Damaged', 'Lost / missing', 'Expired'], ...o });
test('waiting and rejected issues do not move stock', () => {
  const b = load('22m-inventory-integrity.js', MV, base({ inventoryTeacherIssues: [issue({ qty: 2 }), issue({ id: 'x', status: 'pending', qty: 5 }), issue({ id: 'y', status: 'rejected', qty: 7 })] }));
  assert.equal(b.ivMovements('p1').teacherOut, 2);
});
test('only approved Good returns go back to stock', () => {
  const b = load('22m-inventory-integrity.js', MV, base({ inventoryTeacherIssues: [issue({ qty: 3, returns: [
    { id: 'a', qty: 1, condition: 'Good', status: 'approved' }, { id: 'b', qty: 1, condition: 'Good', status: 'pending' }, { id: 'c', qty: 1, condition: 'Lost', status: 'approved' }] })] }));
  assert.equal(b.ivMovements('p1').teacherBack, 1);
});
test('older records with no status still count as approved', () => {
  const o = issue({ qty: 2 }); delete o.status;
  const b = load('22m-inventory-integrity.js', MV, base({ inventoryTeacherIssues: [o] }));
  assert.equal(b.ivMovements('p1').teacherOut, 2);
});
test('write-off = approved lost / damaged / kept at the cost saved on the issue', () => {
  const b = load('22m-inventory-integrity.js', WO, base({ inventoryTeacherIssues: [issue({ qty: 5, unitCost: 80, returns: [
    { id: 'a', qty: 1, condition: 'Lost', status: 'approved' }, { id: 'b', qty: 1, condition: 'Kept', status: 'approved' }, { id: 'c', qty: 1, condition: 'Damaged', status: 'pending' }, { id: 'd', qty: 1, condition: 'Good', status: 'approved' }] })] }));
  const w = b.ivWriteOffs(); assert.equal(w.copies, 160); assert.equal(w.total, 160);
});
test('stock adjustments of damaged / lost / expired add to write-offs; found-extra does not', () => {
  const b = load('22m-inventory-integrity.js', WO, base({ inventoryAdjustments: [
    { id: '1', itemId: 'p1', itemName: 'M', kind: 'Damaged', qty: -2, unitCost: 50 }, { id: '2', itemId: 'p1', itemName: 'M', kind: 'Found extra', qty: 3 }, { id: '3', itemId: 'p1', itemName: 'M', kind: 'Lost / missing', qty: -1 }] }));
  const w = b.ivWriteOffs(); assert.equal(w.adjustments, 200); assert.equal(w.total, 200);
});

console.log('Discount, refund and damaged-return rules');
const sl = (id, d, total) => ({ id, discount: d, totalAmount: total });
test('discount: within limit passes, above limit needs Admin, Admin unlimited', () => {
  assert.equal(checkSalesWrite('Accountant', [], [sl('a', 100, 900)], {}), null);          // 10% of 1000
  refused(checkSalesWrite('Accountant', [], [sl('a', 101, 899)], {}));
  assert.equal(checkSalesWrite('Admin', [], [sl('a', 500, 500)], {}), null);
});
test('discount limit follows the Admin policy for that role', () => {
  const pol = { roles: { Accountant: { discountPct: 20, refundLimit: 100 } } };
  assert.equal(checkSalesWrite('Accountant', [], [sl('a', 200, 800)], pol), null);
  refused(checkSalesWrite('Principal', [], [sl('a', 200, 800)], pol));                     // Principal keeps the 10% default
  assert.deepEqual(limitsFor(pol, 'Accountant'), { discountPct: 20, refundLimit: 100 });
});
test('a discount cannot be changed after the sale by anyone but the Admin', () => {
  refused(checkSalesWrite('Accountant', [sl('a', 100, 900)], [sl('a', 0, 1000)], {}));
  assert.equal(checkSalesWrite('Accountant', [sl('a', 100, 900)], [sl('a', 100, 900)], {}), null);
});
test('returns: reason required, refund above limit needs Admin, history cannot be edited', () => {
  const r = (o = {}) => ({ id: 'r1', reason: 'wrong size', cashRefunded: 500, ...o });
  assert.equal(checkReturnsWrite('Accountant', [], [r()], {}), null);
  refused(checkReturnsWrite('Accountant', [], [r({ cashRefunded: 501 })], {}));
  refused(checkReturnsWrite('Accountant', [], [r({ reason: ' ' })], {}));
  refused(checkReturnsWrite('Accountant', [r()], [r({ cashRefunded: 0 })], {}));
  assert.equal(checkReturnsWrite('Admin', [], [r({ cashRefunded: 9000, reason: '' })], {}), null);
});
test('a damaged buyer return is not restocked and its cost is written off', () => {
  const b = load('22m-inventory-integrity.js', ['ivTcIsApproved', 'ivSumBy', 'ivReceivedQty', 'ivMovements', 'ivWriteOffs'], base({ inventoryReturns: [
    { id: 'a', itemId: 'p1', qty: 2, condition: 'Damaged', costReversed: 200, date: 'd', itemName: 'M' }, { id: 'b', itemId: 'p1', qty: 3 }] }));
  assert.equal(b.ivMovements('p1').returned, 3);
  assert.equal(b.ivWriteOffs().total, 200);
});
console.log('Bills, balances, day close');
const DC = ['ivNextBillNo', 'ivIdTime', 'ivDayFigures', 'ivLatestClosing', 'ivAfterClose'];
const dcBox = (o = {}) => load('22o-inventory-day-close.js', DC, { inventorySales: [], inventoryCollections: [], inventoryReturns: [], inventoryClosings: [], ivR2: R2, ...o });
test('bill numbers count up per year from the highest existing one', () => {
  const b = dcBox({ inventorySales: [{ billNo: 'B2026-000007' }, { billNo: 'B2025-000099' }, {}] });
  assert.equal(b.ivNextBillNo('2026-12-08'), 'B2026-000008'); assert.equal(b.ivNextBillNo('2027-01-02'), 'B2027-000001');
});
test('expected cash = cash sales + cash balances - cash refunds; other modes listed apart', () => {
  const b = dcBox({ inventorySales: [{ date: 'd', mode: 'Cash', paidAmount: 500 }, { date: 'd', mode: 'UPI', paidAmount: 300 }, { date: 'x', mode: 'Cash', paidAmount: 999 }],
    inventoryCollections: [{ date: 'd', mode: 'Cash', amount: 200 }], inventoryReturns: [{ date: 'd', cashRefunded: 150, refundMode: 'Cash' }, { date: 'd', cashRefunded: 80, refundMode: 'UPI' }] });
  const f = b.ivDayFigures('d'); assert.equal(f.expectedCash, 550); assert.equal(f.other.UPI, 300);
});
test('entries made after a day was closed are flagged', () => {
  const t = 1790000000000, b = dcBox({ inventoryClosings: [{ date: 'd', at: new Date(t).toISOString() }], inventorySales: [{ id: 'isale_' + (t - 5000) + '_a', date: 'd', itemName: 'Old' }, { id: 'isale_' + (t + 5000) + '_b', date: 'd', itemName: 'Late' }] });
  assert.deepEqual([...b.ivAfterClose('d')], ['Sale: Late']);
});
test('a balance collected later reduces what a staff buyer owes', () => {
  const m = load('22m-inventory-integrity.js', ['ivTcIsApproved', 'ivCalcMoney'], { inventoryItems: [], inventoryReturns: [], studentExtraFees: [], ivR2: R2,
    inventorySales: [{ id: 's', itemId: 'p', qty: 1, totalAmount: 1000, totalCost: 600, paidAmount: 400, buyerType: 'Staff' }], inventoryCollections: [{ saleId: 's', amount: 250 }] }).ivCalcMoney();
  assert.equal(m.due, 350); assert.equal(m.collected, 650);
});
test('server: collections and closings are add-only, with amount, mode, and a note for any difference', () => {
  assert.equal(checkCollectionsWrite('Accountant', [], [{ id: 'c', amount: 10, mode: 'Cash' }]), null);
  refused(checkCollectionsWrite('Accountant', [], [{ id: 'c', amount: 0, mode: 'Cash' }]));
  refused(checkCollectionsWrite('Accountant', [{ id: 'c', amount: 10, mode: 'Cash' }], [{ id: 'c', amount: 1, mode: 'Cash' }]));
  assert.equal(checkClosingsWrite('Accountant', [], [{ id: 'k', expectedCash: 100, countedCash: 100 }]), null);
  refused(checkClosingsWrite('Accountant', [], [{ id: 'k', expectedCash: 100, countedCash: 90 }]));
  assert.equal(checkClosingsWrite('Accountant', [], [{ id: 'k', expectedCash: 100, countedCash: 90, note: 'change given' }]), null);
});
test('audit text shows price and cost changes before -> after', () => {
  const d = describeItemChanges([{ id: 'a', name: 'Book', sellingPrice: 100, costPrice: 70 }], [{ id: 'a', name: 'Book', sellingPrice: 90, costPrice: 70 }]);
  assert.equal(d, 'Book: selling price 100 -> 90');
});
done();
