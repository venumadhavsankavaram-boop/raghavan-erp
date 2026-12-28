// A staff salary advance is paid against a numbered Payment Voucher, debits the Staff Advances account and never counts as an expense.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('Staff advance Payment Voucher');
test('saving an advance issues a payment_voucher number and saves an acct-expenses record flagged staff_advance', () => {
  const s = rd('65-staff-advances.js');
  assert.match(s, /issueDocNumber\('payment_voucher'\)/); assert.match(s, /kind: 'staff_advance'/); assert.match(s, /debitAccountKey: BOOK_KEY/);
  assert.match(s, /acctSaveVoucherSafely\(ACCT_EXPENSES_KEY/);
  assert.doesNotMatch(s.slice(s.indexOf('async function postGive'), s.indexOf('async function voidAdvanceVoucher')), /postJv\(/);
});
test('the ledger debits the Staff Advances account for it, not an expense account', () => {
  assert.match(rd('19-salary-idcards-settings-config-misc.js'), /e\.debitAccountKey \|\| \('expense:'\+e\.category\)/);
});
test('it is left out of every expense total, cost centre and category figure', () => {
  assert.match(rd('18-payroll-payslip-salary.js'), /e\.kind !== 'staff_advance'/);
  const c = rd('20c-accounting-ui.js');
  assert.ok(c.match(/kind !== 'staff_advance'/g).length >= 2);
});
test('it cannot be voided from the Expense list; cancelling the advance voids its voucher', () => {
  assert.match(rd('20-communications-module-intro.js'), /v\.kind === 'staff_advance'/);
  const s = rd('65-staff-advances.js'); assert.match(s, /voidAdvanceVoucher\(a, 'Advance cancelled/);
});
test('the server keeps the new voucher fields', () => {
  const srv = rd('server.js');
  assert.match(srv, /app: 'kind', col: 'kind' \}, \{ app: 'debitAccountKey', col: 'debit_account_key' \}, \{ app: 'refId', col: 'ref_id'/);
  assert.match(srv, /addColumnIfMissing\('acct_expenses', 'debit_account_key/);
});
done();
