// Accounting controls: petty cash, bank deposits, expense approvals, month lock.   Run: node tests/acct-controls.test.mjs
import assert from 'node:assert/strict';
import { test, done } from './helpers.mjs';
import { checkControlsSettingsWrite, pettyBalance, checkPettyCashWrite, cashAvailableToDeposit, checkBankDepositsWrite, checkExpenseRequestsWrite, checkExpensePost, activeLockedMonths, checkMonthLocksWrite } from '../fee-refund-rules.js';

const NOW = new Date('2026-12-30T06:00:00Z');
const admin = { name: 'Admin', role: 'Admin' }, clerk = { name: 'Asha', role: 'Accountant' }, boss = { name: 'Rao', role: 'Principal' };
const S = { pettyCash: { enabled: true, float: 5000, maxVoucher: 500 }, deposits: { enabled: true }, expenseLimit: { enabled: true, limit: 2000 }, monthLock: { enabled: true } };

test('only Admin saves settings; float and limit are required when ON', () => {
  assert.equal(checkControlsSettingsWrite(clerk, {}, S).status, 403);
  assert.match(checkControlsSettingsWrite(admin, {}, { pettyCash: { enabled: true } }).error, /float/);
  const n = JSON.parse(JSON.stringify(S)); assert.equal(checkControlsSettingsWrite(admin, {}, n), null); assert.equal(n.pettyCash.float, 5000);
});
const topup = (o = {}) => ({ id: 't1', type: 'topup', date: '2026-12-29', amount: 3000, ...o });
const vch = (o = {}) => ({ id: 'v1', type: 'voucher', date: '2026-12-29', amount: 200, payee: 'Shop', purpose: 'Chalk', ...o });
const c = (o = {}) => ({ now: NOW, settings: S, canCreate: true, canApprove: false, ...o });
test('petty cash: top-up needs Approve and cannot pass the float; voucher cannot pass the box or the limit', () => {
  assert.equal(checkPettyCashWrite(clerk, [], [topup()], c()).status, 403);
  assert.equal(checkPettyCashWrite(boss, [], [topup()], c({ canApprove: true })), null);
  assert.match(checkPettyCashWrite(boss, [], [topup({ amount: 6000 })], c({ canApprove: true })).error, /at most/);
  const book = [topup()]; checkPettyCashWrite(boss, [], book, c({ canApprove: true }));
  assert.match(checkPettyCashWrite(clerk, book, [...book, vch({ amount: 600 })], c()).error, /cannot be more than 500/);
  const ok = [...book, vch()]; assert.equal(checkPettyCashWrite(clerk, book, ok, c()), null); assert.equal(pettyBalance(ok), 2800);
  assert.match(checkPettyCashWrite(clerk, book, [...book, vch({ payee: '' })], c()).error, /who was paid/);
});
test('petty cash: lines are frozen; void needs Approve + reason; count records the variance', () => {
  const book = [topup(), vch()]; checkPettyCashWrite(boss, [], book, c({ canApprove: true }));
  const edit = JSON.parse(JSON.stringify(book)); edit[1].amount = 1;
  assert.match(checkPettyCashWrite(clerk, book, edit, c()).error, /cannot be changed/);
  const v = JSON.parse(JSON.stringify(book)); v[1].voided = true;
  assert.equal(checkPettyCashWrite(clerk, book, v, c()).status, 403);
  assert.match(checkPettyCashWrite(boss, book, v, c({ canApprove: true })).error, /reason/);
  v[1].voidReason = 'wrong'; assert.equal(checkPettyCashWrite(boss, book, v, c({ canApprove: true })), null); assert.equal(pettyBalance(v), 3000);
  const cnt = [...book, { id: 'c1', type: 'count', date: '2026-12-30', countedCash: 2700 }];
  assert.match(checkPettyCashWrite(boss, book, cnt, c({ canApprove: true })).error, /reason/);
  cnt[2].note = 'lost coin'; assert.equal(checkPettyCashWrite(boss, book, cnt, c({ canApprove: true })), null); assert.equal(cnt[2].variance, -100);
  assert.equal(checkPettyCashWrite(clerk, book, [...book, { id: 'c2', type: 'count', date: '2026-12-30', countedCash: 2800 }], c()).status, 403);
});
test('petty cash: switch OFF refuses; locked month refuses non-Admin', () => {
  assert.equal(checkPettyCashWrite(boss, [], [topup()], c({ settings: {}, canApprove: true })).status, 409);
  assert.equal(checkPettyCashWrite(boss, [], [topup({ date: '2026-11-10' })], c({ canApprove: true, lockedMonths: new Set(['2026-11']) })).status, 423);
  assert.equal(checkPettyCashWrite(admin, [], [topup({ date: '2026-11-10' })], c({ canApprove: true, lockedMonths: new Set(['2026-11']) })), null);
});
test('cash available to deposit = closed days + received handovers - banked - petty top-ups', () => {
  const closings = [{ date: '2026-12-20', countedCash: 1000 }, { date: '2026-12-21', countedCash: 500 }, { date: '2026-12-22', countedCash: 700, reopened: true }];
  const subs = [{ fromDate: '2026-12-21', toDate: '2026-12-21', handedOver: 300, status: 'received' }, { fromDate: '2026-12-23', toDate: '2026-12-24', handedOver: 900, status: 'submitted' }];
  assert.equal(cashAvailableToDeposit(closings, subs, [], 0), 1300);
  assert.equal(cashAvailableToDeposit(closings, subs, [{ amount: 400 }, { amount: 50, voided: true }], 100), 800);
});
const dep = (o = {}) => ({ id: 'd1', date: '2026-12-29', amount: 1000, bankName: 'SBI', slipNo: 'S-1', ...o });
test('bank deposit: cannot exceed counted cash, slip no unique, confirm by someone else', () => {
  const k = { now: NOW, settings: S, canCreate: true, canApprove: false, available: 1500 };
  assert.match(checkBankDepositsWrite(clerk, [], [dep({ amount: 2000 })], k).error, /waiting to be banked/);
  const list = [dep()]; assert.equal(checkBankDepositsWrite(clerk, [], list, k), null); assert.equal(list[0].status, 'recorded');
  assert.match(checkBankDepositsWrite(clerk, list, [...list, dep({ id: 'd2', amount: 100 })], { ...k, available: 500 }).error, /already recorded/);
  const v = JSON.parse(JSON.stringify(list)); v[0].status = 'verified';
  assert.equal(checkBankDepositsWrite(clerk, list, v, { ...k, canApprove: true }).status, 403);
  assert.equal(checkBankDepositsWrite(boss, list, v, { ...k, canApprove: true }), null); assert.equal(v[0].verifiedBy, 'Rao');
  const w = JSON.parse(JSON.stringify(v)); w[0].amount = 1; assert.match(checkBankDepositsWrite(admin, v, w, k).error, /cannot be changed/);
  const x = JSON.parse(JSON.stringify(v)); x[0].voided = true; x[0].voidReason = 'typo';
  assert.equal(checkBankDepositsWrite(boss, v, x, { ...k, canApprove: true }).status, 403);
});
test('expense approvals: request, someone else approves, then the expense posts against it', () => {
  const k = { now: NOW, settings: S, canCreate: true, canApprove: false };
  const reqs = [{ id: 'r1', amount: 5000, payee: 'Vendor', purpose: 'Fans' }];
  assert.equal(checkExpenseRequestsWrite(clerk, [], reqs, k), null); assert.equal(reqs[0].status, 'pending');
  const a = JSON.parse(JSON.stringify(reqs)); a[0].status = 'approved';
  assert.equal(checkExpenseRequestsWrite(clerk, reqs, a, k).status, 403);
  assert.match(checkExpenseRequestsWrite(clerk, reqs, a, { ...k, canApprove: true }).error, /own request/);
  assert.equal(checkExpenseRequestsWrite(boss, reqs, a, { ...k, canApprove: true }), null);
  assert.match(checkExpensePost(clerk, S, [], { amount: 5000 }, false).error, /needs approval/);
  assert.equal(checkExpensePost(clerk, S, a, { amount: 1999 }, false).ok, true);
  assert.equal(checkExpensePost(clerk, S, a, { amount: 5000, approvalRef: 'r1' }, false).useRequestId, 'r1');
  assert.match(checkExpensePost(clerk, S, a, { amount: 5001, approvalRef: 'r1' }, false).error, /approved amount/);
  assert.equal(checkExpensePost({ name: 'Other', role: 'Accountant' }, S, a, { amount: 5000, approvalRef: 'r1' }, false).status, 403);
  a[0].status = 'used'; assert.match(checkExpensePost(clerk, S, a, { amount: 5000, approvalRef: 'r1' }, false).error, /not approved/);
  assert.equal(checkExpensePost(boss, S, [], { amount: 9000 }, true).direct, true);
  assert.equal(checkExpensePost(clerk, { expenseLimit: { enabled: false } }, [], { amount: 9000 }, false).ok, true);
});
test('month lock: finished month only, unclosed days block, Admin-only reopen', () => {
  const k = { now: NOW, settings: S, unclosed: { '2026-10': ['2026-10-05'] } };
  assert.equal(checkMonthLocksWrite(clerk, [], [{ month: '2026-11' }], k).status, 403);
  assert.match(checkMonthLocksWrite(boss, [], [{ month: '2026-12' }], k).error, /finished month/);
  assert.match(checkMonthLocksWrite(boss, [], [{ month: '2026-10' }], k).error, /Close these days/);
  const L = [{ month: '2026-11' }]; assert.equal(checkMonthLocksWrite(boss, [], L, k), null);
  assert.deepEqual([...activeLockedMonths(L)], ['2026-11']);
  assert.match(checkMonthLocksWrite(boss, L, [...L, { month: '2026-11' }], k).error, /already locked/);
  const r = JSON.parse(JSON.stringify(L)); r[0].reopened = true;
  assert.equal(checkMonthLocksWrite(boss, L, r, k).status, 403);
  assert.match(checkMonthLocksWrite(admin, L, r, k).error, /reason/);
  r[0].reopenReason = 'fix'; assert.equal(checkMonthLocksWrite(admin, L, r, k), null); assert.equal(activeLockedMonths(r).size, 0);
});
done();
