// Year-end stock count: academic-year dates, the per-product proof, and the server rule.   Run:  node tests/inventory-year-end.test.mjs
import assert from 'node:assert/strict';
import { loadMany, test, done } from './helpers.mjs';
import { checkYearClosingsWrite as chk } from '../inventory-copy-rules.js';

const R2 = n => Math.round((Number(n) || 0) * 100) / 100;
const MV = ['ivTcIsApproved', 'ivSumBy', 'ivReceivedQty', 'ivMovements'];
const YE = ['ivYeYearFor', 'ivYeCloseDate', 'ivYeNextStart', 'ivYeBuildLine', 'ivYeTotals'];
const box = (o = {}) => loadMany([['22m-inventory-integrity.js', MV], ['22p-inventory-year-end.js', YE]],
  { inventoryItems: [], inventorySales: [], inventoryReturns: [], inventoryVendorReturns: [], inventoryPurchases: [], inventoryAdjustments: [], inventoryTeacherIssues: [], ivR2: R2, ...o });
const refused = r => assert.ok(r && r.status === 403, 'expected refusal, got ' + JSON.stringify(r));

console.log('Academic year dates (year ends 30 May, next starts 1 June)');
test('the year in force: June to May', () => {
  const b = box();
  assert.equal(b.ivYeYearFor('2027-05-30'), '2026-27'); assert.equal(b.ivYeYearFor('2027-06-01'), '2027-28');
  assert.equal(b.ivYeYearFor('2026-12-18'), '2026-27'); assert.equal(b.ivYeYearFor('2099-12-01'), '2099-00');
});
test('close date is 30 May, new year opens 1 June', () => {
  const b = box(); assert.equal(b.ivYeCloseDate('2026-27'), '2027-05-30'); assert.equal(b.ivYeNextStart('2026-27'), '2027-06-01');
});

console.log('The year proof for a product');
const item = (o = {}) => ({ id: 'p1', name: 'Tie', costPrice: 100, quantity: 50, ...o });
test('first year: opening is worked out from the records and the equation balances', () => {
  const it = item({ quantity: 50 });
  const b = box({ inventoryItems: [it], inventoryPurchases: [{ itemId: 'p1', receipts: [{ qty: 100 }] }], inventorySales: [{ itemId: 'p1', qty: 60 }], inventoryReturns: [{ itemId: 'p1', qty: 10 }] });
  const l = b.ivYeBuildLine(it, 48, 'Lost / missing', '2 ties missing', null);
  assert.equal(l.received, 100); assert.equal(l.sold, 60); assert.equal(l.returned, 10);
  assert.equal(l.opening + l.received - l.sold + l.returned - l.vendorReturned - l.teacherNet + l.adjusted, l.system);
  assert.equal(l.unrecorded, 0); assert.equal(l.diff, -2); assert.equal(l.diffValue, -200); assert.equal(l.closingValue, 4800);
});
test('next year: opening is last year counted, only this year movements are shown', () => {
  const it = item({ quantity: 48 });
  const b = box({ inventoryItems: [it], inventoryPurchases: [{ itemId: 'p1', receipts: [{ qty: 100 }, { qty: 40 }] }], inventorySales: [{ itemId: 'p1', qty: 60 }, { itemId: 'p1', qty: 30 }], inventoryReturns: [{ itemId: 'p1', qty: 10 }],
    inventoryAdjustments: [{ itemId: 'p1', qty: -2 }] });
  const prev = { lines: [{ itemId: 'p1', counted: 48, snap: { received: 100, sold: 60, returned: 10, vendorReturned: 0, teacherOut: 0, teacherBack: 0, adjusted: -2 } }] };
  const l = b.ivYeBuildLine(it, 58, 'Found extra', 'found a carton', prev);
  assert.equal(l.opening, 48); assert.equal(l.received, 40); assert.equal(l.sold, 30); assert.equal(l.returned, 0);
  assert.equal(l.system, 48);
  assert.equal(l.unrecorded, -10); assert.equal(l.diff, 10);   // records say 58 (48 + 40 - 30) but the system holds 48
});
test('stock that moved without a record shows as an unrecorded change', () => {
  const it = item({ quantity: 40 });
  const b = box({ inventoryItems: [it] });
  const prev = { lines: [{ itemId: 'p1', counted: 50, snap: { received: 0, sold: 0, returned: 0, vendorReturned: 0, teacherOut: 0, teacherBack: 0, adjusted: 0 } }] };
  const l = b.ivYeBuildLine(it, 40, '', '', prev);
  assert.equal(l.opening, 50); assert.equal(l.unrecorded, -10); assert.equal(l.diff, 0);
});
test('totals: units short and extra with their cost, and the counted value', () => {
  const b = box();
  const t = b.ivYeTotals([{ system: 10, counted: 8, diff: -2, diffValue: -200, closingValue: 800 }, { system: 5, counted: 6, diff: 1, diffValue: 50, closingValue: 300 }]);
  assert.equal(t.short, 2); assert.equal(t.shortValue, 200); assert.equal(t.excess, 1); assert.equal(t.excessValue, 50); assert.equal(t.value, 1100); assert.equal(t.counted, 14);
});

console.log('Server rule');
const line = (o = {}) => ({ itemId: 'p1', system: 10, counted: 10, diff: 0, ...o });
const closing = (o = {}) => ({ id: 'iyc_1', academicYear: '2026-27', closeDate: '2027-05-30', lines: [line()], ...o });
test('only the Admin may close a year', () => {
  assert.equal(chk('Admin', [], [closing()]), null);
  refused(chk('Accountant', [], [closing()])); refused(chk('Principal', [], [closing()]));
});
test('a closed year cannot be changed or removed, even by the Admin', () => {
  const p = [closing()];
  refused(chk('Admin', p, [closing({ closeDate: '2027-05-31' })])); refused(chk('Admin', p, []));
});
test('only one closing per academic year', () => { refused(chk('Admin', [closing()], [closing(), closing({ id: 'iyc_2' })])); });
test('counts must be whole numbers, 0 or more, and every difference needs a reason', () => {
  assert.equal(chk('Admin', [], [closing({ lines: [line({ counted: 8, diff: -2, reason: '2 torn' })] })]), null);
  refused(chk('Admin', [], [closing({ lines: [line({ counted: 8, diff: -2, reason: '' })] })]));
  assert.equal(chk('Admin', [], [closing({ lines: [line({ counted: -1, diff: -11, reason: 'xx' })] })]).status, 400);
  assert.equal(chk('Admin', [], [closing({ lines: [line({ counted: 8.5, diff: -1.5, reason: 'xx' })] })]).status, 400);
  assert.equal(chk('Admin', [], [closing({ lines: [line({ counted: 8, diff: 0, reason: 'xx' })] })]).status, 400);
});
test('bad shapes are refused', () => {
  assert.equal(chk('Admin', [], [closing({ academicYear: '2026' })]).status, 400);
  assert.equal(chk('Admin', [], [closing({ lines: [] })]).status, 400);
  assert.equal(chk('Admin', [], [closing({ lines: [line(), line()] })]).status, 400);
  assert.equal(chk('Admin', [], 'x').status, 400);
});
done('Inventory year-end');
