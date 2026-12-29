// Fee Day Book closing: the rules the server enforces (fee-refund-rules.js).   Run: node tests/fee-day-close.test.mjs
import assert from 'node:assert/strict';
import { test, done } from './helpers.mjs';
import { expectedCashFor, activeClosedDates, checkDayClosingsWrite, checkClosedDayPayment } from '../fee-refund-rules.js';

const NOW = new Date('2026-12-30T06:00:00Z');            // 30 Dec 2026, 11:30 IST
const cashier = { name: 'Office', role: 'Accountant' }, admin = { name: 'Admin', role: 'Admin' };
const closing = (o = {}) => ({ date: '2026-12-29', expectedCash: 1500, countedCash: 1500, variance: 0, note: '', closedBy: 'x', closedAt: 'x', reopened: false, ...o });
const ctx = { now: NOW, expected: { '2026-12-29': 1500, '2026-12-30': 200 } };

test('expected cash = cash receipts of the day minus cash refunds paid out that day', () => {
  const pays = [
    { date: '2026-12-29', mode: 'Cash', amount: 1000 }, { date: '2026-12-29', mode: 'Cash', amount: 800 },
    { date: '2026-12-29', mode: 'UPI', amount: 5000 }, { date: '2026-12-29', mode: 'Cash', amount: 700, voided: 1, voidType: 'void' },
    { date: '2026-12-29', mode: 'Cash', amount: 100, voided: 1, voidType: 'refund' }, { date: '2026-12-28', mode: 'Cash', amount: 999 },
  ];
  const refunds = [{ status: 'processed', method: 'Cash', total: 400, processedAt: '2026-12-29T05:00:00Z' }, { status: 'processed', method: 'credit', total: 50, processedAt: '2026-12-29T05:00:00Z' }, { status: 'pending', method: 'Cash', total: 9, processedAt: '2026-12-29' }];
  assert.equal(expectedCashFor('2026-12-29', pays, refunds), 1500);
});
test('a day can be closed later (late), and the server stamps who, when and late', () => {
  const next = [closing({ closedBy: 'someone else', late: false })]; next[0].closedAt = 'fake';
  assert.equal(checkDayClosingsWrite(cashier, [], next, ctx), null);
  assert.equal(next[0].closedBy, 'Office'); assert.equal(next[0].late, true); assert.equal(next[0].closedAt, NOW.toISOString());
  const same = [closing({ date: '2026-12-30', expectedCash: 200, countedCash: 200 })];
  assert.equal(checkDayClosingsWrite(cashier, [], same, ctx), null); assert.equal(same[0].late, false);
});
test('the expected cash is checked against the receipts, not trusted from the browser', () => {
  const r = checkDayClosingsWrite(cashier, [], [closing({ expectedCash: 100, countedCash: 100 })], ctx);
  assert.equal(r.status, 409); assert.match(r.error, /1500/);
});
test('short or excess cash needs a note; the variance is worked out by the server', () => {
  assert.match(checkDayClosingsWrite(cashier, [], [closing({ countedCash: 1400 })], ctx).error, /note/);
  const n = [closing({ countedCash: 1400, note: 'Rs 100 given as change', variance: 0 })];
  assert.equal(checkDayClosingsWrite(cashier, [], n, ctx), null); assert.equal(n[0].variance, -100);
});
test('future days, bad dates, negative cash and double closing are refused', () => {
  assert.equal(checkDayClosingsWrite(cashier, [], [closing({ date: '2026-12-31' })], ctx).status, 400);
  assert.equal(checkDayClosingsWrite(cashier, [], [closing({ date: 'tomorrow' })], ctx).status, 400);
  assert.equal(checkDayClosingsWrite(cashier, [], [closing({ countedCash: -1 })], ctx).status, 400);
  const first = checkDayClosingsWrite(cashier, [], [closing()], ctx); assert.equal(first, null);
  const saved = [closing({ closedBy: 'Office' })];
  assert.equal(checkDayClosingsWrite(cashier, saved, saved.concat([closing()]), ctx).status, 409);
});
test('a saved closing can never be deleted or edited; only the Admin can reopen it, and it can be closed again after', () => {
  const saved = [closing({ closedBy: 'Office', closedAt: 'T1' })];
  assert.match(checkDayClosingsWrite(admin, saved, [], ctx).error, /never be deleted/);
  assert.match(checkDayClosingsWrite(admin, saved, [{ ...saved[0], countedCash: 1 }], ctx).error, /cannot be edited/);
  assert.match(checkDayClosingsWrite(cashier, saved, [{ ...saved[0], reopened: true }], ctx).error, /Only an Admin/);
  const re = [{ ...saved[0], reopened: true }];
  assert.equal(checkDayClosingsWrite(admin, saved, re, ctx), null); assert.equal(re[0].reopenedBy, 'Admin');
  assert.match(checkDayClosingsWrite(admin, re, [{ ...re[0], reopened: false }], ctx).error, /cannot be changed/);
  const again = re.concat([closing()]);
  assert.equal(checkDayClosingsWrite(cashier, re, again, ctx), null);
  assert.equal(activeClosedDates(again).has('2026-12-29'), true); assert.equal(activeClosedDates(re).size, 0);
});
test('receipts of a closed day: only the Admin can change money, mode, date, student or void them; notes and cheque status stay open', () => {
  const closed = new Set(['2026-12-29']);
  const before = { date: '2026-12-29', amount: 1000, discount: 0, mode: 'Cash', student_id: 's1', category: 'tuition', receipt_no: 'R1', voided: 0 };
  const body = { date: '2026-12-29', amount: 1000, discount: 0, mode: 'Cash', studentId: 's1', category: 'tuition', receiptNo: 'R1', voided: false };
  assert.equal(checkClosedDayPayment('Accountant', closed, before, { ...body, note: 'x', chequeStatus: 'Cleared' }), null);
  for (const change of [{ amount: 900 }, { mode: 'UPI' }, { date: '2026-12-28' }, { studentId: 's2' }, { voided: true, voidType: 'void' }]) assert.equal(checkClosedDayPayment('Accountant', closed, before, { ...body, ...change }).status, 423);
  assert.equal(checkClosedDayPayment('Accountant', closed, before, { ...body, voided: true, voidType: 'refund' }), null);   // refunds have their own rules
  assert.equal(checkClosedDayPayment('Admin', closed, before, { ...body, amount: 900 }), null);
  assert.equal(checkClosedDayPayment('Accountant', closed, null, { ...body, date: '2026-12-29' }).status, 423);
  assert.equal(checkClosedDayPayment('Accountant', closed, null, { ...body, date: '2026-12-30' }), null);
  assert.equal(checkClosedDayPayment('Accountant', new Set(), before, { ...body, amount: 1 }), null);
});
done();
