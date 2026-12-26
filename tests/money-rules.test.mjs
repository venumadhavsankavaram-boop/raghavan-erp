// Money safety batch 3: refund rules, payroll rules, receipt trail.   Run:  node tests/money-rules.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
import { checkRefundsWrite, refundPaymentIds } from '../fee-refund-rules.js';
import { checkPayrollWrite, checkPayrollRemove } from '../payroll-rules.js';
const server = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.js'), 'utf8');

const P = { p1: { amount: 10000, voided: false }, p2: { amount: 5000, voided: true } };
const ctx = (o = {}) => ({ payments: P, canApprove: false, principalLimit: 10000, ...o });
const ref = (o = {}) => ({ id: 'r1', status: 'pending', total: 4000, method: 'cash', studentId: 's1', requestedBy: 'Clerk', lines: [{ paymentId: 'p1', amount: 4000 }], ...o });
const admin = { name: 'Venu', role: 'Admin' }, prin = { name: 'Prin', role: 'Principal' }, clerk = { name: 'Clerk', role: 'Accountant' };

console.log('Refunds');
test('a normal request is accepted', () => assert.equal(checkRefundsWrite(clerk, [], [ref()], ctx()), null));
test('a request above the receipt is refused', () => assert.match(checkRefundsWrite(clerk, [], [ref({ total: 12000, lines: [{ paymentId: 'p1', amount: 12000 }] })], ctx()).error, /more than the receipt/));
test('two requests together above the receipt are refused', () => {
  const a = ref({ id: 'a', total: 6000, lines: [{ paymentId: 'p1', amount: 6000 }] }), b = ref({ id: 'b', total: 5000, lines: [{ paymentId: 'p1', amount: 5000 }] });
  assert.ok(checkRefundsWrite(clerk, [a], [a, b], ctx()));
});
test('a cancelled receipt or an unknown receipt cannot be refunded', () => {
  assert.match(checkRefundsWrite(clerk, [], [ref({ lines: [{ paymentId: 'p2', amount: 4000 }] })], ctx()).error, /voided/);
  assert.match(checkRefundsWrite(clerk, [], [ref({ lines: [{ paymentId: 'zz', amount: 4000 }] })], ctx()).error, /does not exist/);
});
test('total must equal its lines and lines must be positive', () => {
  assert.ok(checkRefundsWrite(clerk, [], [ref({ total: 5000 })], ctx()));
  assert.ok(checkRefundsWrite(clerk, [], [ref({ total: 0, lines: [{ paymentId: 'p1', amount: 0 }] })], ctx()));
});
test('an accountant cannot approve; the server stamps the approver for an Admin', () => {
  const old = ref(), ok = ref({ status: 'processed', approvedBy: 'someone else' });
  assert.match(checkRefundsWrite(clerk, [old], [ok], ctx()).error, /Only the Admin or Principal/);
  const r2 = ref({ status: 'processed', approvedBy: 'someone else' });
  assert.equal(checkRefundsWrite(admin, [old], [r2], ctx()), null);
  assert.equal(r2.approvedBy, 'Venu'); assert.equal(r2.approvedByRole, 'Admin');
});
test('a Principal cannot approve their own request or go above the limit; an Admin may approve their own', () => {
  assert.match(checkRefundsWrite(prin, [ref({ requestedBy: 'Prin' })], [ref({ requestedBy: 'Prin', status: 'processed' })], ctx({ canApprove: true })).error, /yourself/);
  const big = { total: 20000, lines: [{ paymentId: 'p1', amount: 20000 }] };
  assert.ok(checkRefundsWrite(prin, [ref(big)], [ref({ ...big, status: 'processed' })], ctx({ canApprove: true, payments: { p1: { amount: 30000 } } })));
  assert.equal(checkRefundsWrite(admin, [ref({ requestedBy: 'Venu' })], [ref({ requestedBy: 'Venu', status: 'processed' })], ctx()), null);
});
test('a Principal can approve someone else\'s refund within the limit', () => assert.equal(checkRefundsWrite(prin, [ref()], [ref({ status: 'processed' })], ctx({ canApprove: true })), null));
test('a paid-out refund can never be edited, re-statused or removed - even by the Admin', () => {
  const done1 = ref({ status: 'processed', approvedBy: 'Venu' });
  assert.match(checkRefundsWrite(admin, [done1], [], ctx()).error, /cannot be removed/);
  assert.match(checkRefundsWrite(admin, [done1], [{ ...done1, total: 100, lines: [{ paymentId: 'p1', amount: 100 }] }], ctx()).error, /cannot be changed/);
  assert.match(checkRefundsWrite(admin, [done1], [{ ...done1, status: 'cancelled' }], ctx()).error, /cannot be changed/);
  assert.equal(checkRefundsWrite(admin, [done1], [{ ...done1, stopTransport: false, audit: [{ a: 1 }] }], ctx()), null);
});
test('older records that already break the rules do not block saving other refunds', () => {
  const bad = ref({ id: 'old', status: 'processed', total: 99999, lines: [{ paymentId: 'p1', amount: 99999 }] });
  assert.equal(checkRefundsWrite(clerk, [bad], [bad, ref({ id: 'new', total: 100, lines: [{ paymentId: 'p1', amount: 100 }] })], ctx({ payments: { p1: { amount: 200000 } } })), null);
});
test('refundPaymentIds lists the receipts involved', () => assert.deepEqual(refundPaymentIds([ref(), ref({ id: 'x', lines: [{ paymentId: 'p9', amount: 1 }] })]).sort(), ['p1', 'p9']));

console.log('\nPayroll');
const rec = (o = {}) => ({ id: 'pay1', staffId: 't1', month: '2026-12', status: 'Draft', basic: 20000, bonus: 0, grossSalary: 20000, totalDeductions: 1000, netSalary: 19000, ...o });
const approver = { role: 'Principal' }, office = { role: 'Office Assistant' };
test('a normal draft is saved', () => assert.equal(checkPayrollWrite(office, null, rec(), {}), null));
test('figures that do not add up are refused', () => assert.match(checkPayrollWrite(office, rec(), rec({ netSalary: 25000 }), {}).error, /do not add up/));
test('only an approver can approve or reopen', () => {
  assert.match(checkPayrollWrite(office, rec(), rec({ status: 'Approved' }), {}).error, /Only the Admin or Principal/);
  assert.equal(checkPayrollWrite(approver, rec(), rec({ status: 'Approved' }), {}), null);
  assert.ok(checkPayrollWrite(office, rec({ status: 'Approved' }), rec({ status: 'Draft' }), {}));
  assert.equal(checkPayrollWrite(office, rec({ status: 'Draft' }), rec(), { canApprove: true }), null);
});
test('an approved month is locked until it is reopened', () => {
  const ap = rec({ status: 'Approved' });
  assert.match(checkPayrollWrite(approver, ap, { ...ap, bonus: 500, grossSalary: 20500, netSalary: 19500 }, {}).error, /locked/);
  assert.equal(checkPayrollWrite(approver, ap, { ...ap, advanceJvNo: 'JV-1' }, {}), null);
});
test('marking paid needs Approved and cannot change the amount', () => {
  assert.match(checkPayrollWrite(approver, rec(), rec({ payStatus: 'Paid' }), {}).error, /Approved/);
  const ap = rec({ status: 'Approved' });
  assert.equal(checkPayrollWrite(approver, ap, { ...ap, payStatus: 'Paid', paidDate: '2026-12-31', paidBy: 'X' }, {}), null);
  assert.ok(checkPayrollWrite(approver, ap, { ...ap, payStatus: 'Paid', netSalary: 100, totalDeductions: 19900 }, {}));
});
test('a paid month is frozen for everyone, including the Admin', () => {
  const paid = rec({ status: 'Approved', payStatus: 'Paid', paidDate: '2026-12-31', paidBy: 'X' });
  assert.match(checkPayrollWrite({ role: 'Admin' }, paid, { ...paid, netSalary: 1, totalDeductions: 19999 }, {}).error, /already been paid/);
  assert.match(checkPayrollWrite({ role: 'Admin' }, paid, { ...paid, status: 'Draft' }, {}).error, /already been paid/);
  assert.equal(checkPayrollWrite({ role: 'Admin' }, paid, { ...paid }, {}), null);
  assert.match(checkPayrollRemove(paid).error, /never be removed/);
});
test('drafts can be removed; approved months cannot', () => { assert.equal(checkPayrollRemove(rec()), null); assert.ok(checkPayrollRemove(rec({ status: 'Approved' }))); });
test('an old approved record with missing totals can still be marked paid', () => {
  const old = { id: 'o', status: 'Approved', netSalary: 15000, basic: 15000 };
  assert.equal(checkPayrollWrite(approver, old, { ...old, payStatus: 'Paid', paidDate: 'x' }, {}), null);
});

console.log('\nWired into the server');
test('refund, payroll and receipt rules are hooked in', () => {
  assert.match(server, /key === 'fee-refunds' && req\.authUser/); assert.match(server, /refundRules\.checkRefundsWrite/);
  assert.match(server, /payrollRules\.checkPayrollWrite/); assert.match(server, /payrollRules\.checkPayrollRemove/);
  assert.match(server, /'PAYMENT_CHANGE'/); assert.match(server, /'PAYMENT_REMOVED'/); assert.match(server, /BELOW_REFUNDED/);
});
done('money rules');
