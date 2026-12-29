// Fee Day Book closing: the rules the server enforces (fee-refund-rules.js).   Run: node tests/fee-day-close.test.mjs
import assert from 'node:assert/strict';
import { test, done } from './helpers.mjs';
import { expectedCashFor, activeClosedDates, checkDayClosingsWrite, checkClosedDayPayment, cashFiguresFor, nextSubmissionStart, cashCarry, checkCashSubmissionsWrite, checkCashSettingsWrite } from '../fee-refund-rules.js';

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

/* ---------------- Cash submission (cash kept with the accountant between handovers) ---------------- */
const SET = { enabled: true, startDate: '2026-12-21', requireReceipt: true, maxRetain: 0 };
const pays = [{ date: '2026-12-21', mode: 'Cash', amount: 1000 }, { date: '2026-12-22', mode: 'Cash', amount: 500 }, { date: '2026-12-22', mode: 'UPI', amount: 9000 }, { date: '2026-12-23', mode: 'Cash', amount: 300 }, { date: '2026-12-24', mode: 'Cash', amount: 200 }];
const refunds = [{ status: 'processed', method: 'Cash', total: 100, processedAt: '2026-12-23T04:00:00Z' }];
const figs = (from, to) => ({ [from + '|' + to]: cashFiguresFor(from, to, pays, refunds) });
const sub = (o = {}) => ({ id: 'cs1', fromDate: '2026-12-21', toDate: '2026-12-23', openingCarry: 0, collected: 1800, refunds: 100, countedCash: 1700, handedOver: 1200, ...o });
const sctx = (o = {}) => ({ now: NOW, settings: SET, figures: figs('2026-12-21', '2026-12-23'), closedDays: new Set(), canCreate: true, canApprove: false, ...o });

test('cash figures for a range: cash receipts minus cash refunds, other modes ignored', () => {
  assert.deepEqual(cashFiguresFor('2026-12-21', '2026-12-23', pays, refunds), { collected: 1800, refunds: 100 });
});
test('a submission covers many days, keeps some cash with the accountant, and the server fills in the rest', () => {
  const n = [sub()]; assert.equal(checkCashSubmissionsWrite(cashier, [], n, sctx()), null);
  assert.equal(n[0].expectedCash, 1700); assert.equal(n[0].variance, 0); assert.equal(n[0].retained, 500);
  assert.equal(n[0].status, 'submitted'); assert.equal(n[0].submittedBy, 'Office'); assert.equal(n[0].lateDays, 7);
  assert.equal(cashCarry(n), 500);
});
test('the next submission must start the day after the last and carry forward what was kept', () => {
  const first = [sub()]; checkCashSubmissionsWrite(cashier, [], first, sctx());
  assert.equal(nextSubmissionStart(SET, first, new Set()), '2026-12-24');
  const second = (o) => first.concat([sub({ id: 'cs2', fromDate: '2026-12-24', toDate: '2026-12-24', openingCarry: 500, collected: 200, refunds: 0, countedCash: 700, handedOver: 700, ...o })]);
  const c2 = sctx({ figures: figs('2026-12-24', '2026-12-24') });
  assert.equal(checkCashSubmissionsWrite(cashier, first, second(), c2), null);
  assert.equal(checkCashSubmissionsWrite(cashier, first, second({ fromDate: '2026-12-25', toDate: '2026-12-25' }), sctx({ figures: figs('2026-12-25', '2026-12-25') })).status, 409);   // a day skipped
  assert.match(checkCashSubmissionsWrite(cashier, first, second({ openingCarry: 0 }), c2).error, /brought forward is 500/);
  assert.match(checkCashSubmissionsWrite(cashier, first, second({ collected: 999 }), c2).error, /receipts changed/);
  const sk = sctx({ figures: figs('2026-12-24', '2026-12-24'), closedDays: new Set(['2026-12-24']) });
  assert.equal(nextSubmissionStart(SET, first, new Set(['2026-12-24'])), '2026-12-25');
});
test('shortage or excess needs a note; handing over more than counted is refused; the first day must be the Admin\'s start day', () => {
  assert.match(checkCashSubmissionsWrite(cashier, [], [sub({ countedCash: 1600 })], sctx()).error, /note/);
  const n = [sub({ countedCash: 1600, handedOver: 1000, note: 'Rs 100 spent on repairs' })]; assert.equal(checkCashSubmissionsWrite(cashier, [], n, sctx()), null); assert.equal(n[0].variance, -100);
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub({ handedOver: 1800 })], sctx()).status, 400);
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub({ fromDate: '2026-12-22', figures: 0 })], sctx({ figures: figs('2026-12-22', '2026-12-23') })).status, 409);
});
test('refused: switch OFF, no permission, future day, too long, a day closed on its own inside the range', () => {
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub()], sctx({ settings: { ...SET, enabled: false } })).status, 409);
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub()], sctx({ canCreate: false })).status, 403);
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub({ toDate: '2026-12-31' })], sctx()).status, 400);
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub({ toDate: '2027-03-30' })], sctx({ settings: { ...SET, startDate: '2026-12-21' } })).status, 400);
  assert.match(checkCashSubmissionsWrite(cashier, [], [sub()], sctx({ closedDays: new Set(['2026-12-22']) })).error, /closed on its own/);
});
test('limit on cash kept with the accountant (Admin can override)', () => {
  const lim = sctx({ settings: { ...SET, maxRetain: 300 } });
  assert.equal(checkCashSubmissionsWrite(cashier, [], [sub()], lim).status, 409);
  assert.equal(checkCashSubmissionsWrite(admin, [], [sub()], lim), null);
});
test('management confirms receipt; the submitter cannot (unless Admin); nothing can be edited or deleted; only the Admin reopens the last one', () => {
  const saved = [sub()]; checkCashSubmissionsWrite(cashier, [], saved, sctx());
  const copy = () => JSON.parse(JSON.stringify(saved));
  const recv = (extra) => { const n = copy(); n[0].status = 'received'; return Object.assign(n, extra); };
  assert.match(checkCashSubmissionsWrite({ name: 'Raju', role: 'Accountant' }, saved, recv(), sctx({ canApprove: false })).error, /Only management/);
  assert.match(checkCashSubmissionsWrite(cashier, saved, recv(), sctx({ canApprove: true })).error, /cannot confirm/);
  const ok = recv(); assert.equal(checkCashSubmissionsWrite({ name: 'Principal', role: 'Principal' }, saved, ok, sctx({ canApprove: true })), null);
  assert.equal(ok[0].receivedBy, 'Principal'); assert.equal(ok[0].selfReceived, false);
  assert.match(checkCashSubmissionsWrite(admin, saved, [], sctx()).error, /never be deleted/);
  const edit = copy(); edit[0].countedCash = 5; assert.match(checkCashSubmissionsWrite(admin, saved, edit, sctx()).error, /cannot be edited/);
  const re = copy(); re[0].reopened = true;
  assert.match(checkCashSubmissionsWrite(cashier, saved, re, sctx()).error, /Only an Admin/);
  assert.equal(checkCashSubmissionsWrite(admin, saved, re, sctx()), null); assert.equal(re[0].reopenedBy, 'Admin');
  assert.equal(activeClosedDates([], saved).has('2026-12-22'), true); assert.equal(activeClosedDates([], re).size, 0);
  const two = saved.concat([sub({ id: 'cs2', fromDate: '2026-12-24', toDate: '2026-12-24', openingCarry: 500, collected: 200, refunds: 0, countedCash: 700, handedOver: 700 })]);
  checkCashSubmissionsWrite(cashier, saved, two, sctx({ figures: figs('2026-12-24', '2026-12-24') }));
  const bad = JSON.parse(JSON.stringify(two)); bad[0].reopened = true; assert.match(checkCashSubmissionsWrite(admin, two, bad, sctx()).error, /LAST/);
});
test('nothing handed over: saved as received automatically (nothing to confirm); Day Close is refused while the mode is ON', () => {
  const n = [sub({ handedOver: 0 })]; assert.equal(checkCashSubmissionsWrite(cashier, [], n, sctx()), null); assert.equal(n[0].status, 'received'); assert.equal(n[0].retained, 1700);
  assert.equal(checkDayClosingsWrite(cashier, [], [closing()], { ...ctx, cashMode: true }).status, 409);
});
test('the Admin\'s settings: Admin only, a start day is needed to switch ON, and it never moves once submissions exist', () => {
  assert.match(checkCashSettingsWrite(cashier, {}, { enabled: true, startDate: '2026-12-21' }, false, NOW).error, /Only the Admin/);
  assert.match(checkCashSettingsWrite(admin, {}, { enabled: true }, false, NOW).error, /start tracking/);
  assert.match(checkCashSettingsWrite(admin, {}, { enabled: true, startDate: '2027-01-05' }, false, NOW).error, /future/);
  const s = { enabled: true, startDate: '2026-12-25', maxRetain: '5000', junk: 1 }; assert.equal(checkCashSettingsWrite(admin, {}, s, false, NOW), null);
  assert.deepEqual(s, { enabled: true, startDate: '2026-12-25', requireReceipt: true, maxRetain: 5000, maxUnsubmittedDays: 7 });
  const s2 = { enabled: true, startDate: '2026-12-01' }; checkCashSettingsWrite(admin, { startDate: '2026-12-21' }, s2, true, NOW); assert.equal(s2.startDate, '2026-12-21');
  const off = { enabled: false }; assert.equal(checkCashSettingsWrite(admin, {}, off, false, NOW), null);
});
test('a role without Create on Reports & Day Book cannot close a day', () => {
  const r = checkDayClosingsWrite(cashier, [], [closing()], { ...ctx, canCreate: false });
  assert.equal(r.status, 403); assert.match(r.error, /Create under Reports/);
  assert.equal(checkDayClosingsWrite(cashier, [], [closing()], { ...ctx, canCreate: true }), null);
});
done();
