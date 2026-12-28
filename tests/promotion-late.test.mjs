// Year-end promotion and per-day late fees.   Run:  node tests/promotion-late.test.mjs
import assert from 'node:assert/strict';
import { loadMany, test as syncTest, done } from './helpers.mjs';
// executePromotions is async, so each test waits for its result (the shared helper does not wait).
const pending = [];
const test = (name, fn) => { const r = (() => { try { return fn(); } catch (e) { return Promise.reject(e); } })(); if (r && typeof r.then === 'function') pending.push(r.then(() => syncTest(name, () => {}), e => syncTest(name, () => { throw e; }))); else syncTest(name, () => {}); };

function sandbox(o = {}) {
  const saved = [];
  const ctx = loadMany([
    ['04-finance-data-layer.js', ['classStruct', 'studentBusFare', 'studentBusExpected', 'studentHostelFee', 'computeStudentFinance']],
    ['04a-fee-schedule.js', ['round2', 'isPastCutoff']],
    ['08c-fee-refunds.js', ['rfMaps', 'payRefunded', 'payPendingRefund', 'payNet', 'payRefundable']],
    ['08e-fee-pro-rules.js', ['fpLateAmount']],
    ['23-inventory-sales-admin-tools.js', ['executePromotions']],
  ], {
    joinFeeAdjust: (s, h, a) => a,
    CATS: { fee: 'Tuition Fee', bus: 'Bus Fee', stock: 'Stock', hostel: 'Hostel' },
    classFeeStructure: { 'Class 5': { fee: 30000, bus: 0, stock: 0 }, 'Class 6': { fee: 35000, bus: 0, stock: 0 } },
    students: [], payments: [], studentDiscounts: [], studentExtraFees: [], feeRefunds: [], transportRoutes: [], hostelRooms: [],
    financeSettings: { hostel: 0 }, _rfCache: null, lateFeeSettings: {},
    CARRYFORWARD_LABELS: { fee: 'Fee (Carried Forward)', previous: 'Previous Year Dues' },
    STUDENT_EXTRA_FEES_KEY: 'sef', PAYMENTS_KEY: 'pay',
    ensureDataLoaded: async () => {}, loadPaymentsData: () => {}, persist: async () => {}, renderDashboard: () => {}, renderPromoTransferBody: () => {},
    autoAcademicYear: () => '2026-27',
    storageSet: async (k, v) => { saved.push(k); }, ...o,
  });
  ctx.__saved = saved; return ctx;
}
const stu = (id, cls = 'Class 5') => ({ id, className: cls, status: 'Active', needsTransport: 'No', isBoarder: 'No' });
const pay = (id, sid, amount, extra = {}) => ({ id, studentId: sid, category: 'fee', amount, discount: 0, ...extra });

console.log('Promotion');
test('a promoted student changes class and the old year payments stay with the old class', async () => {
  const s = stu('s1'), E = sandbox({ students: [s], payments: [pay('p1', 's1', 30000)] });
  await E.executePromotions([{ studentId: 's1', target: 'Class 6' }]);
  assert.equal(s.className, 'Class 6');
  assert.equal(E.payments[0].classAtPayment, 'Class 5');
  const f = E.computeStudentFinance(s);
  assert.equal(f.perCat.fee.collected, 0, 'last year\'s money must not count against the new class');
  assert.equal(f.perCat.fee.receivable, 35000);
});
test('payments already tagged with a class are never re-tagged', async () => {
  const s = stu('s1'), E = sandbox({ students: [s], payments: [pay('p1', 's1', 100, { classAtPayment: 'Class 4' })] });
  await E.executePromotions([{ studentId: 's1', target: 'Class 6' }]);
  assert.equal(E.payments[0].classAtPayment, 'Class 4');
});
test('another student\'s payments are left alone', async () => {
  const E = sandbox({ students: [stu('s1'), stu('s2')], payments: [pay('p1', 's2', 500)] });
  await E.executePromotions([{ studentId: 's1', target: 'Class 6' }]);
  assert.ok(!E.payments[0].classAtPayment);
});
test('graduating takes the student off the active list and does not change the class', async () => {
  const s = stu('s1', 'Class 10'), E = sandbox({ students: [s] });
  const r = await E.executePromotions([{ studentId: 's1', target: '__graduate__' }]);
  assert.ok(['Inactive', 'Passed Out'].includes(s.status)); assert.equal(s.className, 'Class 10'); assert.equal(r.graduatedCount, 1);
});
test('unpaid dues carried forward become a fee the student must still pay', async () => {
  const E = sandbox({ students: [stu('s1')] });
  const r = await E.executePromotions([{ studentId: 's1', target: 'Class 6', carryForwardType: 'previous', carryForwardDue: 4200 }]);
  assert.equal(r.carriedCount, 1);
  assert.equal(E.studentExtraFees.length, 1);
  assert.equal(E.studentExtraFees[0].amount, 4200); assert.equal(E.studentExtraFees[0].paid, false);
  assert.ok(E.__saved.includes('sef'));
});
test('a zero or missing carry-forward adds nothing', async () => {
  const E = sandbox({ students: [stu('s1')] });
  await E.executePromotions([{ studentId: 's1', target: 'Class 6', carryForwardType: 'previous', carryForwardDue: 0 }, { studentId: 's1', target: 'Class 6' }]);
  assert.equal(E.studentExtraFees.length, 0);
});
test('an unknown student id is skipped without breaking the others', async () => {
  const s = stu('s2'), E = sandbox({ students: [s] });
  const r = await E.executePromotions([{ studentId: 'ghost', target: 'Class 6' }, { studentId: 's2', target: 'Class 6' }]);
  assert.equal(r.promotedCount, 1); assert.equal(s.className, 'Class 6');
});

console.log('\nLate fees');
const inst = (due, outstanding) => ({ due, outstanding });
const at = (y, m, d) => new Date(y, m - 1, d, 12);
test('no rule means no late fee', () => assert.equal(sandbox().fpLateAmount([inst('2026-06-30', 100)], at(2026, 12, 1)), 0));
test('flat rule: one fee once past the due date plus grace', () => {
  const E = sandbox({ lateFeeSettings: { amount: 200, graceDays: 5, mode: 'flat' } });
  assert.equal(E.fpLateAmount([inst('2026-06-30', 100)], at(2026, 7, 4)), 0);
  assert.equal(E.fpLateAmount([inst('2026-06-30', 100)], at(2026, 7, 10)), 200);
});
test('nothing outstanding means no late fee', () => {
  assert.equal(sandbox({ lateFeeSettings: { amount: 200, graceDays: 0 } }).fpLateAmount([inst('2026-01-01', 0)], at(2026, 12, 1)), 0);
});
test('per-day rule grows with the days late and stops at the cap', () => {
  const E = sandbox({ lateFeeSettings: { amount: 10, graceDays: 0, mode: 'perday', cap: 100 } });
  const a = E.fpLateAmount([inst('2026-06-30', 100)], at(2026, 7, 5));
  const b = E.fpLateAmount([inst('2026-06-30', 100)], at(2026, 7, 8));
  assert.ok(b > a && a >= 10);
  assert.equal(E.fpLateAmount([inst('2026-06-30', 100)], at(2026, 12, 25)), 100);
});
test('per-day rule counts from the most overdue instalment only', () => {
  const E = sandbox({ lateFeeSettings: { amount: 10, graceDays: 0, mode: 'perday' } });
  const one = E.fpLateAmount([inst('2026-06-30', 100)], at(2026, 7, 20));
  const two = E.fpLateAmount([inst('2026-06-30', 100), inst('2026-07-10', 100)], at(2026, 7, 20));
  assert.equal(one, two);
});
await Promise.all(pending);
done('promotion and late fees');
