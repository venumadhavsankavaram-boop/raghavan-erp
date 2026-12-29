// Cash submission screen: the browser's figures must equal the server's (cashFiguresFor / nextSubmissionStart / cashCarry).   Run: node tests/cash-submission-ui.test.mjs
import assert from 'node:assert/strict';
import { test, done, load, plain } from './helpers.mjs';
import { cashFiguresFor, nextSubmissionStart, cashCarry } from '../fee-refund-rules.js';

const payments = [
  { date: '2026-12-21', mode: 'Cash', amount: 1000 }, { date: '2026-12-22', mode: 'Cash', amount: 500 }, { date: '2026-12-22', mode: 'UPI', amount: 9000 },
  { date: '2026-12-22', mode: 'Cash', amount: 70, voided: true, voidType: 'void' }, { date: '2026-12-23', mode: 'Cash', amount: 300, voided: true, voidType: 'refund' },
  { date: '2026-12-23', mode: 'Account Credit', amount: 50 },
];
const feeRefunds = [{ status: 'processed', method: 'Cash', total: 100, processedAt: '2026-12-23T04:00:00Z' }, { status: 'processed', method: 'credit', total: 40, processedAt: '2026-12-23T04:00:00Z' }];
const subs = [{ id: 'a', fromDate: '2026-12-21', toDate: '2026-12-22', retained: 500, reopened: false }, { id: 'b', fromDate: '2026-12-23', toDate: '2026-12-23', retained: 900, reopened: true }];
const g = { payments, feeRefunds, fpCashSubs: subs, fpCashSet: { enabled: true, startDate: '2026-12-21' }, fpClosings: [{ date: '2026-12-24', reopened: false }],
  fpBooked: p => (!p.voided || p.voidType === 'refund') && p.mode !== 'Account Credit', fpRefundsOut: (a, b) => feeRefunds.filter(r => r.status === 'processed' && r.method !== 'credit' && r.processedAt.slice(0, 10) >= a && r.processedAt.slice(0, 10) <= b) };
const f = load('08d-fee-pro.js', ['fpAddDay', 'fpCashLive', 'fpCashCarry', 'fpCashStart', 'fpCashFigures', 'feeDayClosed'], g);

test('browser figures equal the server figures', () => {
  for (const [a, b] of [['2026-12-21', '2026-12-23'], ['2026-12-22', '2026-12-22'], ['2026-12-21', '2026-12-31']]) assert.deepEqual(plain(f.fpCashFigures(a, b)), cashFiguresFor(a, b, payments, feeRefunds));
});
test('next start day and carry equal the server rules (reopened ones ignored, single-day closed days skipped)', () => {
  assert.equal(f.fpCashCarry(), cashCarry(subs)); assert.equal(f.fpCashCarry(), 500);
  assert.equal(f.fpCashStart(), '2026-12-23');
  assert.equal(f.fpCashStart(), nextSubmissionStart(g.fpCashSet, subs, new Set(['2026-12-24'])));
});
test('days inside a submission count as closed on the screen too', () => {
  assert.equal(f.feeDayClosed('2026-12-22'), true); assert.equal(f.feeDayClosed('2026-12-23'), false); assert.equal(f.feeDayClosed('2026-12-24'), true);
});
done();
