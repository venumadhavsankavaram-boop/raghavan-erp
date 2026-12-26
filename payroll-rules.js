// Staff payroll - the rules the SERVER enforces (a browser can never be trusted with salary figures).
// Runs in server.js before a payroll record is saved or removed.
//
//  - The numbers must add up: gross salary minus total deductions equals net salary.
//  - An Approved month is locked: its money figures cannot change unless it is first reopened to Draft.
//  - A month that has been PAID is frozen for everyone, the Admin included: amounts, status and payment details never change,
//    and the record can never be removed. (A mistake is fixed in the next month's payroll, not by rewriting a paid one.)
//  - Only the Admin, the Principal, or a role ticked "approve" for Staff can approve or reopen a month.
//  - A month can only be marked Paid once it is Approved, and marking it Paid cannot change the amount.
//
// Pure functions, no database: tests/payroll-rules.test.mjs runs them directly.

const MONEY = ['netSalary', 'grossSalary', 'totalDeductions', 'basic', 'bonus', 'epfEmployee', 'esiEmployee', 'otherDeductions', 'advanceDeduction', 'lopDeduction'];
const PAID_FIELDS = ['status', 'payStatus', 'paidDate', 'paidBy', 'paidAt', 'payMode'];
const n = (v) => { const x = Number(v); return isFinite(x) ? x : 0; };
const r2 = (v) => Math.round(v * 100) / 100;
const deny = (error, status = 409) => ({ status, error });
const moneyChanged = (a, b) => MONEY.some(k => r2(n(a && a[k])) !== r2(n(b && b[k])));
const isPaid = (r) => !!r && r.payStatus === 'Paid';

/** prev = the saved record (or null for a new one), next = what the browser sent. ctx = { canApprove }. Null = allowed. */
export function checkPayrollWrite(user, prev, next, ctx) {
  const role = (user && user.role) || '';
  const mgmt = role === 'Admin' || role === 'Principal' || !!(ctx && ctx.canApprove);
  if (!next || typeof next !== 'object') return deny('Invalid payroll data.', 400);
  if (isPaid(prev)) {
    const frozen = moneyChanged(prev, next) || PAID_FIELDS.some(k => String(prev[k] == null ? '' : prev[k]) !== String(next[k] == null ? '' : next[k]));
    return frozen ? deny('This month has already been paid. A paid payroll cannot be changed. Correct it in the next month.') : null;
  }
  const hasNums = next.netSalary !== undefined || next.grossSalary !== undefined;
  if (hasNums && (!prev || moneyChanged(prev, next)) && Math.abs(n(next.grossSalary) - n(next.totalDeductions) - n(next.netSalary)) > 0.02) {
    return deny('The payroll figures do not add up (gross - deductions must equal net salary).', 400);
  }
  if (n(next.netSalary) < 0) return deny('Net salary cannot be negative.', 400);
  const was = prev ? prev.status : null;
  if (next.status === 'Approved' && was !== 'Approved' && !mgmt) return deny('Only the Admin or Principal can approve payroll.', 403);
  if (was === 'Approved' && next.status !== 'Approved' && !mgmt) return deny('Only the Admin or Principal can reopen an approved payroll.', 403);
  if (was === 'Approved' && next.status === 'Approved' && moneyChanged(prev, next)) return deny('This month is Approved and locked. Reopen it first to change the figures.');
  if (!prev && (next.status === 'Approved' || next.payStatus === 'Paid') && !mgmt) return deny('A new payroll record must start as a draft.', 403);
  if (next.payStatus === 'Paid') {
    if (!prev || prev.status !== 'Approved' || next.status !== 'Approved') return deny('Only an Approved month can be marked as paid.');
    if (moneyChanged(prev, next)) return deny('The amount cannot be changed while marking a month as paid.');
  }
  return null;
}
export function checkPayrollRemove(prev) {
  if (isPaid(prev)) return deny('A paid payroll record can never be removed.');
  if (prev && prev.status === 'Approved') return deny('An approved payroll record cannot be removed. Reopen it first.');
  return null;
}
