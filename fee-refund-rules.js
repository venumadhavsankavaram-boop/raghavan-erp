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
