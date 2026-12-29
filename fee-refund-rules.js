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
const addDay = (iso, n) => new Date(new Date(iso + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const daysIn = (from, to) => { const out = []; for (let d = from, i = 0; d <= to && i < 400; d = addDay(d, 1), i++) out.push(d); return out; };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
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

export function activeClosedDates(closings, submissions) {
  const out = new Set(list(closings).filter(c => c && c.date && !c.reopened).map(c => String(c.date)));
  for (const c of list(submissions)) if (c && !c.reopened && ISO_DAY.test(String(c.fromDate)) && ISO_DAY.test(String(c.toDate))) for (const d of daysIn(c.fromDate, c.toDate)) out.add(d);
  return out;
}

/** user = { name, role }.  ctx = { now: Date, expected: { [date]: number } }.  Returns null if allowed, else { status, error }. May stamp `next` entries. */
export function checkDayClosingsWrite(user, prev, next, ctx) {
  if (!Array.isArray(next)) return deny('Invalid day-closing data.', 400);
  const role = (user && user.role) || '', name = (user && user.name) || '';
  const now = (ctx && ctx.now) || new Date();
  const today = istDay(now);
  const old = list(prev);
  if (ctx && ctx.canCreate === false && next.length > old.length) return deny('You do not have permission to close the day. Ask the Admin to tick Create under Reports & Day Book.');
  if (ctx && ctx.cashMode && next.length > old.length) return deny('Cash Submission mode is ON. Submit the cash to management instead of closing a single day.', 409);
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


/* ===================== Cash submission (money kept with the accountant between handovers) =====================
 * Switch ON/OFF by the Admin (default OFF). When ON, the accountant submits the cash for a RANGE of days whenever management is available:
 *   expected = cash brought forward (kept with the accountant after the last submission) + cash collected in the range - cash refunds paid in the range
 *   counted  = cash physically counted now.   variance = counted - expected (a note is required if not zero)
 *   handed   = cash given to management now.  retained = counted - handed = kept with the accountant and carried forward to the next submission.
 * The server works out collected/refunds itself, forces the chain to be unbroken (next starts the day after the last ended, carry = last retained),
 * stamps who and when, never lets a submission be edited or removed, lets management confirm receipt (not the person who submitted, unless Admin),
 * and only the Admin can reopen the LAST submission. Days inside a submission are closed for receipts exactly like a closed day.
 */
export function cashFiguresFor(from, to, payments, refunds) {
  let collected = 0, out = 0;
  for (const p of list(payments)) {
    if (!p || p.mode !== 'Cash') continue; const d = String(p.date); if (d < from || d > to) continue;
    const voided = p.voided === true || Number(p.voided) === 1; if (voided && p.voidType !== 'refund') continue;
    collected += num(p.amount) || 0;
  }
  for (const r of list(refunds)) { const d = String((r && r.processedAt) || '').slice(0, 10); if (r && r.status === 'processed' && r.method === 'Cash' && d >= from && d <= to) out += num(r.total) || 0; }
  return { collected: money(collected), refunds: money(out) };
}
/** First day a new submission must start on: the day after the last submission, skipping days already closed one by one. */
export function nextSubmissionStart(settings, submissions, closedDays) {
  const live = list(submissions).filter(c => c && !c.reopened);
  let d = live.length ? addDay(live[live.length - 1].toDate, 1) : String((settings && settings.startDate) || '');
  if (!ISO_DAY.test(d)) return '';
  for (let i = 0; i < 400 && closedDays && closedDays.has(d); i++) d = addDay(d, 1);
  return d;
}
export function cashCarry(submissions) { const live = list(submissions).filter(c => c && !c.reopened); return live.length ? money(num(live[live.length - 1].retained) || 0) : 0; }
const SUB_FROZEN = ['id', 'fromDate', 'toDate', 'openingCarry', 'collected', 'refunds', 'expectedCash', 'countedCash', 'variance', 'handedOver', 'retained', 'note', 'submittedBy', 'submittedAt', 'lateDays'];
export const CASH_MAX_DAYS = 62;

/** user = { name, role }.  ctx = { now, settings, figures: { 'from|to': { collected, refunds } }, closedDays: Set, canCreate, canApprove }. null = allowed. May stamp `next`. */
export function checkCashSubmissionsWrite(user, prev, next, ctx) {
  if (!Array.isArray(next)) return deny('Invalid cash submission data.', 400);
  const role = (user && user.role) || '', name = (user && user.name) || '';
  const now = (ctx && ctx.now) || new Date(), today = istDay(now);
  const settings = (ctx && ctx.settings) || {};
  const old = list(prev);
  if (next.length < old.length) return deny('A cash submission can never be deleted. An Admin can reopen the last one instead.');
  for (let i = 0; i < old.length; i++) {
    const o = old[i], n = next[i];
    if (!n || typeof n !== 'object') return deny('Invalid cash submission data.', 400);
    for (const k of SUB_FROZEN) if (JSON.stringify(o[k] === undefined ? null : o[k]) !== JSON.stringify(n[k] === undefined ? null : n[k])) return deny('A cash submission cannot be edited after it is saved.');
    if (o.reopened) { if (!n.reopened || n.reopenedBy !== o.reopenedBy || n.reopenedAt !== o.reopenedAt || n.status !== o.status) return deny('A reopened submission cannot be changed.'); continue; }
    if (n.reopened) {
      if (role !== 'Admin') return deny('Only an Admin can reopen a cash submission.');
      if (next.slice(i + 1).some(x => x && !x.reopened) ) return deny('Only the LAST submission can be reopened. Reopen the later ones first.');
      n.reopenedBy = name; n.reopenedAt = now.toISOString();
    }
    if (o.status !== n.status || o.receivedBy !== n.receivedBy) {
      if (o.status === 'submitted' && n.status === 'received' && !n.reopened) {
        if (!(ctx && ctx.canApprove)) return deny('Only management (Approve permission) can confirm that the cash was received.');
        if (name === o.submittedBy && role !== 'Admin') return deny('The person who submitted the cash cannot confirm receiving it. Ask management.');
        n.receivedBy = name; n.receivedAt = now.toISOString(); n.selfReceived = name === o.submittedBy;
      } else return deny('The receipt status of this submission cannot be changed that way.');
    } else if (JSON.stringify(o.receivedAt || null) !== JSON.stringify(n.receivedAt || null)) return deny('The receipt status of this submission cannot be changed that way.');
  }
  const live = next.slice(0, old.length).filter(c => !c.reopened);
  for (let i = old.length; i < next.length; i++) {
    const c = next[i];
    if (!c || typeof c !== 'object') return deny('Invalid cash submission data.', 400);
    if (!settings.enabled) return deny('Cash Submission is switched OFF.', 409);
    if (!(ctx && ctx.canCreate)) return deny('You do not have permission to submit cash.');
    const from = String(c.fromDate || ''), to = String(c.toDate || '');
    if (!ISO_DAY.test(from) || !ISO_DAY.test(to) || isNaN(new Date(from + 'T00:00:00Z').getTime()) || isNaN(new Date(to + 'T00:00:00Z').getTime())) return deny('Invalid dates in the cash submission.', 400);
    if (from > to) return deny('The "from" day cannot be after the "to" day.', 400);
    if (to > today) return deny('A day that has not happened yet cannot be submitted.', 400);
    if (daysBetween(from, to) + 1 > CASH_MAX_DAYS) return deny('A submission can cover at most ' + CASH_MAX_DAYS + ' days. Submit in parts.', 400);
    if (!c.id || typeof c.id !== 'string' || [...old, ...next.slice(old.length, i)].some(x => x && x.id === c.id)) return deny('Invalid cash submission data (id).', 400);
    if (c.reopened) return deny('A new submission cannot start as reopened.', 400);
    const want = nextSubmissionStart(settings, live, ctx && ctx.closedDays);
    if (!want) return deny('The Admin must set the "start tracking from" date first.', 409);
    if (from !== want) return deny('The next submission must start on ' + want + (live.length ? ' (the day after the last submission)' : ' (the start date set by the Admin)') + '. No day can be skipped.', 409);
    const closed = (ctx && ctx.closedDays) || new Set();
    const clash = daysIn(from, to).find(d => closed.has(d));
    if (clash) return deny(clash + ' was closed on its own earlier, so it cannot be inside this range. Submit up to the day before it.', 409);
    const fig = ctx && ctx.figures ? ctx.figures[from + '|' + to] : undefined;
    if (!fig) return deny('Could not check the cash for these days. Try again.', 500);
    const carry = cashCarry(live);
    if (Math.abs(num(c.openingCarry) - carry) > 0.01) return deny('The cash brought forward is ' + carry + ' (kept after the last submission). Refresh and try again.', 409);
    if (Math.abs(num(c.collected) - fig.collected) > 0.01 || Math.abs(num(c.refunds) - fig.refunds) > 0.01) return deny('The cash collected for these days is now ' + fig.collected + ' with refunds ' + fig.refunds + ' (receipts changed). Refresh and submit again.', 409);
    const expected = money(carry + fig.collected - fig.refunds);
    const counted = num(c.countedCash), handed = num(c.handedOver);
    if (!(counted >= 0)) return deny('Enter the cash counted.', 400);
    if (!(handed >= 0) || handed > counted + 0.001) return deny('The cash handed over cannot be more than the cash counted.', 400);
    const variance = money(counted - expected);
    if (variance !== 0 && !String(c.note || '').trim()) return deny('The cash does not match - add a note explaining the difference.', 400);
    const retained = money(counted - handed);
    const cap = num(settings.maxRetain);
    if (cap > 0 && retained > cap + 0.001 && role !== 'Admin') return deny('The cash kept with the accountant (' + retained + ') is above the limit of ' + cap + ' set by the Admin. Hand more over to management.', 409);
    Object.assign(c, { openingCarry: carry, collected: fig.collected, refunds: fig.refunds, expectedCash: expected, countedCash: money(counted), handedOver: money(handed), retained, variance,
      note: String(c.note || '').slice(0, 500), submittedBy: name, submittedAt: now.toISOString(), lateDays: Math.max(0, daysBetween(to, today)), reopened: false });
    delete c.reopenedBy; delete c.reopenedAt;
    if (!settings.requireReceipt || handed === 0) { c.status = 'received'; c.receivedBy = handed === 0 ? '(nothing handed over)' : name; c.receivedAt = now.toISOString(); c.selfReceived = handed > 0; }
    else { c.status = 'submitted'; delete c.receivedBy; delete c.receivedAt; delete c.selfReceived; }
    live.push(c);
  }
  return null;
}

/** The Admin's switch and limits for cash submission. Normalises `next` in place. */
export function checkCashSettingsWrite(user, prev, next, hasSubmissions, now) {
  if (!user || user.role !== 'Admin') return deny('Only the Admin can change the Cash Submission settings.');
  if (!next || typeof next !== 'object' || Array.isArray(next)) return deny('Invalid setting.', 400);
  const today = istDay(now || new Date());
  const p = prev && typeof prev === 'object' ? prev : {};
  const n = { enabled: next.enabled === true, startDate: String(next.startDate || ''), requireReceipt: next.requireReceipt !== false, maxRetain: Math.max(0, money(num(next.maxRetain) || 0)), maxUnsubmittedDays: Math.min(60, Math.max(1, Math.round(num(next.maxUnsubmittedDays) || 7))) };
  if (hasSubmissions) n.startDate = String(p.startDate || n.startDate);   // the starting day never moves once the chain has begun
  if (n.enabled) {
    if (!ISO_DAY.test(n.startDate) || isNaN(new Date(n.startDate + 'T00:00:00Z').getTime())) return deny('Choose the day to start tracking cash from.', 400);
    if (n.startDate > today) return deny('The start day cannot be in the future.', 400);
  }
  Object.keys(next).forEach(k => delete next[k]); Object.assign(next, n);
  return null;
}
