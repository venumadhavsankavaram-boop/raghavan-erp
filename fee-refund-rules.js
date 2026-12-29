// Fee refunds - the rules the SERVER enforces (a browser can never be trusted with money).
// Runs in server.js before a save of the 'fee-refunds' list is accepted.
//
//  - A refund line can never be more than what the receipt was for, and all live (pending or paid-out) refunds on one
//    receipt together can never be more than that receipt. A voided or unknown receipt cannot be refunded.
//  - A refund's total must equal its lines.
//  - Only the Admin, the Principal (up to the school's Principal limit) or a role with a ticked "approve" can approve a refund.
//    Anyone but the Admin is stopped from approving a refund they asked for themselves.
//  - Once paid out ("processed") a refund can never be changed in amount, lines, method or student, and can never be removed.
//  - The approver's name and role are stamped by the server, not trusted from the browser.
//
// Pure functions, no database: tests/fee-refund-rules.test.mjs runs them directly.

const list = (v) => (Array.isArray(v) ? v : []);
const num = (v) => { const n = Number(v); return isFinite(n) ? n : NaN; };
const money = (v) => Math.round(v * 100) / 100;
const deny = (error, status = 403) => ({ status, error });
const sameLines = (a, b) => {
  const f = (x) => list(x).map(l => [String(l && l.paymentId), money(num(l && l.amount))].join(':')).sort().join('|');
  return f(a) === f(b);
};

/**
 * user = { name, role }.  ctx = { payments: { [id]: { amount, voided } }, canApprove: boolean, principalLimit: number }
 * Returns null when allowed, or { status, error } when refused. May stamp approvedBy/approvedByRole on `next` entries.
 */
export function checkRefundsWrite(user, prev, next, ctx) {
  if (!Array.isArray(next)) return deny('Invalid refund data.', 400);
  const role = (user && user.role) || '', name = (user && user.name) || '';
  const before = new Map(); list(prev).forEach(r => { if (r && r.id) before.set(r.id, r); });
  const after = new Map();
  for (const r of next) {
    if (!r || typeof r !== 'object' || !r.id) return deny('Invalid refund data.', 400);
    if (after.has(r.id)) return deny('Invalid refund data (duplicate).', 400);
    after.set(r.id, r);
  }
  // Nothing already paid out can disappear.
  for (const [id, old] of before) if (old.status === 'processed' && !after.has(id)) return deny('A refund that was already paid out cannot be removed.');
  const touchedPayments = new Set();
  for (const [id, r] of after) {
    const old = before.get(id);
    if (old && old.status === 'processed') {
      if (r.status !== 'processed' || money(num(r.total)) !== money(num(old.total)) || r.method !== old.method || r.studentId !== old.studentId || !sameLines(r.lines, old.lines)) {
        return deny('A refund that was already paid out cannot be changed.');
      }
      continue;
    }
    const unchanged = old && JSON.stringify(old.lines) === JSON.stringify(r.lines) && old.status === r.status && money(num(old.total)) === money(num(r.total));
    if (unchanged) continue;
    const live = r.status === 'pending' || r.status === 'processed';
    if (live) {
      const lines = list(r.lines);
      if (!lines.length) return deny('A refund needs at least one line.', 400);
      let sum = 0;
      for (const l of lines) {
        const a = num(l && l.amount);
        if (!(a > 0)) return deny('Every refund line needs an amount above zero.', 400);
        sum += a; touchedPayments.add(String(l.paymentId));
      }
      if (Math.abs(sum - num(r.total)) > 0.01) return deny('The refund total does not match its lines.', 400);
    }
    // Moving on from pending: only an allowed approver can pay out or reject; a requester may cancel their own.
    const was = old ? old.status : null;
    if (r.status === 'processed' && was !== 'processed') {
      if (role !== 'Admin' && !(ctx && ctx.canApprove)) return deny('Only the Admin or Principal can approve a refund.');
      if (role !== 'Admin') {
        if (r.requestedBy && r.requestedBy === name) return deny('You cannot approve a refund you asked for yourself. Ask the Admin or Principal.');
        const lim = num(ctx && ctx.principalLimit);
        if (isFinite(lim) && num(r.total) > lim) return deny('This refund is above your approval limit. Only the Admin can approve it.');
      }
      r.approvedBy = name; r.approvedByRole = role;
    }
    if (r.status === 'rejected' && was !== 'rejected' && role !== 'Admin' && !(ctx && ctx.canApprove)) return deny('Only the Admin or Principal can reject a refund.');
    if (was && was !== 'pending' && r.status !== was) return deny('This refund is already ' + was + ' and cannot be changed.');
  }
  // Receipts: live refunds together may not exceed the receipt, and the receipt must exist and be valid.
  const pays = (ctx && ctx.payments) || {};
  const total = {};
  for (const r of after.values()) if (r.status === 'pending' || r.status === 'processed') for (const l of list(r.lines)) { const k = String(l.paymentId); total[k] = (total[k] || 0) + num(l.amount); }
  for (const k of touchedPayments) {
    const p = pays[k];
    if (!p) return deny('A refund line points to a receipt that does not exist.', 400);
    if (p.voided) return deny('A cancelled (voided) receipt cannot be refunded.');
    if (money(total[k]) > money(num(p.amount)) + 0.001) return deny('Refunds on one receipt cannot add up to more than the receipt (' + num(p.amount) + ').');
  }
  return null;
}
export function refundPaymentIds(next) {
  const s = new Set(); list(next).forEach(r => list(r && r.lines).forEach(l => { if (l && l.paymentId) s.add(String(l.paymentId)); })); return [...s];
}

/* ===================== Day-end closing (fee Day Book) - the rules the SERVER enforces =====================
 *  - A day can be closed on the day or LATER (when management is not around in the evening). A day closed after its own date is stamped "late".
 *  - Expected cash is worked out here from the receipts and cash refunds of that day, never trusted from the browser.
 *  - Counted cash may differ from expected, but then a note is required. The variance is worked out here.
 *  - Who closed it and when are stamped here. A future day can never be closed. A day cannot be closed twice at once.
 *  - A closing can never be deleted or edited. Only the Admin can REOPEN it (reopened = true, stamped), and a reopened day can be closed again.
 *  - After a day is closed, only the Admin can change a receipt of that day in money, mode, date, student or void/restore it.
 * Pure functions, no database: tests/fee-day-close.test.mjs runs them directly.
 */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const istDay = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const FROZEN = ['date', 'expectedCash', 'countedCash', 'variance', 'note', 'closedBy', 'closedAt', 'late'];

/** payments: [{ date, mode, amount, voided, voidType }] of ONE day.  refunds: the whole fee-refunds list. */
export function expectedCashFor(date, payments, refunds) {
  let cashIn = 0;
  for (const p of list(payments)) {
    if (!p || String(p.date) !== date || p.mode !== 'Cash') continue;
    const voided = p.voided === true || Number(p.voided) === 1;
    if (voided && p.voidType !== 'refund') continue;
    cashIn += num(p.amount) || 0;
  }
  let cashOut = 0;
  for (const r of list(refunds)) {
    if (r && r.status === 'processed' && r.method === 'Cash' && String(r.processedAt || '').slice(0, 10) === date) cashOut += num(r.total) || 0;
  }
  return money(cashIn - cashOut);
}

export function activeClosedDates(closings) {
  return new Set(list(closings).filter(c => c && c.date && !c.reopened).map(c => String(c.date)));
}

/** user = { name, role }.  ctx = { now: Date, expected: { [date]: number } }.  Returns null if allowed, else { status, error }. May stamp `next` entries. */
export function checkDayClosingsWrite(user, prev, next, ctx) {
  if (!Array.isArray(next)) return deny('Invalid day-closing data.', 400);
  const role = (user && user.role) || '', name = (user && user.name) || '';
  const now = (ctx && ctx.now) || new Date();
  const today = istDay(now);
  const old = list(prev);
  // Entries are matched by position: the saved list only ever grows at the end, or has a `reopened` flag switched on.
  if (next.length < old.length) return deny('A day closing can never be deleted. An Admin can reopen the day instead.');
  for (let i = 0; i < old.length; i++) {
    const o = old[i], n = next[i];
    if (!n || typeof n !== 'object') return deny('Invalid day-closing data.', 400);
    for (const k of FROZEN) if (JSON.stringify(o[k] === undefined ? null : o[k]) !== JSON.stringify(n[k] === undefined ? null : n[k])) return deny('A day closing cannot be edited after it is saved.');
    if (o.reopened) {
      if (!n.reopened || n.reopenedBy !== o.reopenedBy || n.reopenedAt !== o.reopenedAt) return deny('A reopened day closing cannot be changed.');
    } else if (n.reopened) {
      if (role !== 'Admin') return deny('Only an Admin can reopen a closed day.');
      n.reopenedBy = name; n.reopenedAt = now.toISOString();
    }
  }
  const active = new Set(next.slice(0, old.length).filter(c => !c.reopened).map(c => String(c.date)));
  for (let i = old.length; i < next.length; i++) {
    const c = next[i];
    if (!c || typeof c !== 'object') return deny('Invalid day-closing data.', 400);
    const date = String(c.date || '');
    if (!ISO_DAY.test(date) || isNaN(new Date(date + 'T00:00:00Z').getTime())) return deny('Invalid date in the day closing.', 400);
    if (date > today) return deny('A day that has not happened yet cannot be closed.', 400);
    if (c.reopened) return deny('A new day closing cannot start as reopened.', 400);
    if (active.has(date)) return deny(date + ' is already closed.', 409);
    const counted = num(c.countedCash);
    if (!(counted >= 0)) return deny('Enter the cash counted.', 400);
    const exp = ctx && ctx.expected ? ctx.expected[date] : undefined;
    if (exp === undefined) return deny('Could not check the cash for ' + date + '. Try again.', 500);
    if (Math.abs(num(c.expectedCash) - exp) > 0.01) return deny('The expected cash for ' + date + ' is now ' + exp + ' (receipts changed, or a filter was on). Refresh the Day Book and close again.', 409);
    const variance = money(counted - exp);
    if (variance !== 0 && !String(c.note || '').trim()) return deny('The cash does not match - add a note explaining the difference.', 400);
    c.expectedCash = exp; c.countedCash = money(counted); c.variance = variance;
    c.note = String(c.note || '').slice(0, 500);
    c.closedBy = name; c.closedAt = now.toISOString(); c.late = today > date; c.reopened = false;
    delete c.reopenedBy; delete c.reopenedAt;
    active.add(date);
  }
  return null;
}

const same = (a, b) => (a == null || a === '') && (b == null || b === '') ? true : String(a) === String(b);
/** For a receipt change (PUT) or a new receipt (before = null). closed = Set of closed dates. Returns null when allowed. */
export function checkClosedDayPayment(role, closed, before, body) {
  if (role === 'Admin' || !closed || !closed.size) return null;
  if (!before) return body && closed.has(String(body.date)) ? deny('The day ' + body.date + ' is closed. New receipts cannot be dated on a closed day. Use today\'s date or ask an Admin.', 423) : null;
  if (!closed.has(String(before.date)) && !closed.has(String(body.date))) return null;
  const wasVoid = before.voided === true || Number(before.voided) === 1, nowVoid = body.voided === true || Number(body.voided) === 1;
  const refundVoid = nowVoid && body.voidType === 'refund';   // a refund has its own approval rules and its cash leaves on the day it is paid out
  const changed = Math.abs(num(before.amount) - num(body.amount)) > 0.001 || Math.abs((num(before.discount) || 0) - (num(body.discount) || 0)) > 0.001
    || !same(before.mode, body.mode) || !same(before.date, body.date) || !same(before.student_id, body.studentId) || !same(before.category, body.category)
    || !same(before.receipt_no, body.receiptNo) || (wasVoid !== nowVoid && !refundVoid);
  return changed ? deny('The day of this receipt (' + before.date + ') is closed in the Day Book. Ask an Admin to change it.', 423) : null;
}
