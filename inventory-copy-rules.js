// Teacher copies (free copies of books given to teachers) - the rules the SERVER enforces.
// A browser can never be trusted to enforce an approval, so these checks run in server.js before a save is accepted.
//
//  - Only the Admin approves an issue or a return, and only the Admin can reject, edit or delete a decided record.
//  - Anyone else with Inventory access may only ADD a request (status "pending") or add a "pending" return to an approved issue.
//  - The Admin alone sets the current edition of a product and starts the stock check (baseline).
//  - Stock adjustments are append-only for everyone except the Admin.
//
// Pure functions, no database: tests/inventory-copy-rules.test.mjs runs them directly.

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
const list = (v) => (Array.isArray(v) ? v : []);
const byId = (arr) => { const m = new Map(); list(arr).forEach(x => { if (x && x.id) m.set(x.id, x); }); return m; };
const deny = (error) => ({ status: 403, error });

/** Returns null when the save is allowed, or { status, error } when refused. `prev` = saved now, `next` = what the browser sent. */
export function checkTeacherIssuesWrite(role, prev, next) {
  if (role === 'Admin') return null;
  if (!Array.isArray(next)) return { status: 400, error: 'Invalid data.' };
  const a = byId(prev), b = byId(next);
  if (b.size !== next.filter(x => x && x.id).length) return { status: 400, error: 'Invalid data.' };
  for (const [id, x] of b) {
    if (!a.has(id)) {
      if (x.status !== 'pending') return deny('A new teacher copy must wait for the Admin to approve it.');
      if (x.approvedBy || x.approvedAt || x.ack || list(x.returns).length) return deny('A new request cannot arrive already approved or returned.');
      continue;
    }
    const old = a.get(id);
    // Everything except the returns list must be exactly as saved.
    const strip = (r) => { const c = Object.assign({}, r); delete c.returns; return c; };
    if (!same(strip(old), strip(x))) return deny('Only the Admin can change a teacher copy record.');
    if ((old.status || 'approved') !== 'approved' && list(x.returns).length !== list(old.returns).length) return deny('Returns can only be added to an approved issue.');
    const ra = byId(old.returns), rb = byId(x.returns);
    if (rb.size !== list(x.returns).length) return { status: 400, error: 'Invalid data.' };
    for (const [rid, r] of ra) { if (!rb.has(rid) || !same(r, rb.get(rid))) return deny('Only the Admin can change or remove a return.'); }
    for (const [rid, r] of rb) {
      if (ra.has(rid)) continue;
      if (r.status !== 'pending' || r.approvedBy || r.approvedAt) return deny('A new return must wait for the Admin to approve it.');
    }
  }
  for (const [id, old] of a) {
    if (!b.has(id) && old.status !== 'pending') return deny('Only the Admin can delete a decided teacher copy record.');
  }
  return null;
}

/** Edition list and the stock-check baseline: Admin only. */
export function checkAdminOnlyWrite(role) {
  return role === 'Admin' ? null : deny('Only the Admin can change this.');
}

/** Stock adjustments: everyone may add a line, nobody but the Admin may change or delete one. */
export function checkAppendOnlyWrite(role, prev, next) {
  if (role === 'Admin') return null;
  if (!Array.isArray(next)) return { status: 400, error: 'Invalid data.' };
  const a = list(prev), b = list(next);
  if (b.length < a.length) return deny('Only the Admin can remove a stock record.');
  for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return deny('Only the Admin can change a stock record.');
  return null;
}

/** What a teacher may see about their own copies. Pending or rejected requests are shown too, so they know where things stand. */
export function copiesForStaff(issues, staffId) {
  if (!staffId) return [];
  return list(issues).filter(i => i && i.staffId === staffId).map(i => ({
    id: i.id, itemName: i.itemName, qty: i.qty, date: i.date, edition: i.edition || '', status: i.status || 'approved',
    ackAt: i.ack && i.ack.at || null,
    returns: list(i.returns).map(r => ({ date: r.date, qty: r.qty, condition: r.condition, status: r.status || 'approved' })),
  }));
}

/** The teacher confirms "I received this". Returns { issues, changed } and never touches anyone else's record. */
export function acknowledgeCopy(issues, staffId, issueId, byName, atISO) {
  let changed = false;
  const out = list(issues).map(i => {
    if (!i || i.id !== issueId || i.staffId !== staffId || (i.status || 'approved') !== 'approved' || i.ack) return i;
    changed = true;
    return Object.assign({}, i, { ack: { at: atISO, by: byName || '' } });
  });
  return { issues: out, changed };
}

/* ---------- Step B: discount limit, refund limit, vendor returns ---------- */
// The Admin sets these in Inventory > Reconcile > Rules ("inventory-policy"). Admin itself has no limit.
export const DEFAULT_LIMITS = { discountPct: 10, refundLimit: 500 };
export function limitsFor(policy, role) {
  const r = policy && policy.roles && policy.roles[role];
  const num = (v, d) => (v === '' || v == null || !(Number(v) >= 0)) ? d : Number(v);
  return { discountPct: num(r && r.discountPct, DEFAULT_LIMITS.discountPct), refundLimit: num(r && r.refundLimit, DEFAULT_LIMITS.refundLimit) };
}
/** New sales: a discount above the role's limit is refused. Existing sales may not have their discount changed. */
export function checkSalesWrite(role, prev, next, policy) {
  if (role === 'Admin') return null;
  if (!Array.isArray(next)) return { status: 400, error: 'Invalid data.' };
  const a = byId(prev), lim = limitsFor(policy, role);
  for (const s of next) {
    if (!s || !s.id) continue;
    const d = Number(s.discount) || 0;
    if (a.has(s.id)) { if ((Number(a.get(s.id).discount) || 0) !== d) return deny('Only the Admin can change a discount after the sale.'); continue; }
    if (d < 0) return deny('A discount cannot be negative.');
    const gross = (Number(s.totalAmount) || 0) + d;
    if (d > 0 && (d > gross || d * 100 > lim.discountPct * gross + 0.0001)) return deny(`A discount above ${lim.discountPct}% needs the Admin.`);
  }
  return null;
}
/** Buyer returns: add-only, every new return needs a reason, and a cash refund above the role's limit needs the Admin. */
export function checkReturnsWrite(role, prev, next, policy) {
  if (role === 'Admin') return null;
  const r = checkAppendOnlyWrite(role, prev, next);
  if (r) return r;
  const a = byId(prev), lim = limitsFor(policy, role);
  for (const x of next) {
    if (!x || a.has(x.id)) continue;
    if (!String(x.reason || '').trim()) return deny('A return needs a reason.');
    if ((Number(x.cashRefunded) || 0) > lim.refundLimit + 0.0001) return deny(`A refund above ₹${lim.refundLimit} needs the Admin.`);
  }
  return null;
}

/* ---------- Step C: balance collections, day closings, change history ---------- */
/** Collections of a balance: add-only; every new one needs a positive amount and a payment mode. */
export function checkCollectionsWrite(role, prev, next) {
  if (role === 'Admin') return null;
  const r = checkAppendOnlyWrite(role, prev, next);
  if (r) return r;
  const a = byId(prev);
  for (const x of next) {
    if (!x || a.has(x.id)) continue;
    if (!(Number(x.amount) > 0)) return deny('The amount collected must be more than zero.');
    if (!String(x.mode || '').trim()) return deny('Choose how the money was paid.');
  }
  return null;
}
/** Day closings: add-only; a difference between counted and expected cash needs a note. */
export function checkClosingsWrite(role, prev, next) {
  if (role === 'Admin') return null;
  const r = checkAppendOnlyWrite(role, prev, next);
  if (r) return r;
  const a = byId(prev);
  for (const x of next) {
    if (!x || a.has(x.id)) continue;
    if (!(Number(x.countedCash) >= 0)) return deny('Enter the cash counted.');
    if (Math.abs((Number(x.countedCash) || 0) - (Number(x.expectedCash) || 0)) > 0.005 && !String(x.note || '').trim()) return deny('Explain the difference before closing the day.');
  }
  return null;
}
/** Year-end stock count: Admin only, add-only (a closed year is never edited or removed), one closing per academic year,
 *  every product counted with a whole number, and every difference explained. */
export function checkYearClosingsWrite(role, prev, next) {
  if (role !== 'Admin') return deny('Only the Admin can close the year.');
  if (!Array.isArray(next)) return { status: 400, error: 'Invalid data.' };
  const a = list(prev), b = list(next);
  if (b.length < a.length) return deny('A closed year cannot be removed.');
  for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return deny('A closed year cannot be changed.');
  const years = new Set(a.map(x => x && x.academicYear));
  for (const x of b.slice(a.length)) {
    if (!x || !x.id || !/^\d{4}-\d{2}$/.test(String(x.academicYear || ''))) return { status: 400, error: 'Invalid year closing.' };
    if (years.has(x.academicYear)) return deny('This year is already closed.');
    years.add(x.academicYear);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.closeDate || ''))) return { status: 400, error: 'Invalid closing date.' };
    const lines = list(x.lines);
    if (!lines.length) return { status: 400, error: 'Count at least one product.' };
    const seen = new Set();
    for (const l of lines) {
      if (!l || !l.itemId || seen.has(l.itemId)) return { status: 400, error: 'Invalid count line.' };
      seen.add(l.itemId);
      const c = Number(l.counted), s = Number(l.system);
      if (!Number.isInteger(c) || c < 0 || !Number.isFinite(s)) return { status: 400, error: 'Counted quantity must be a whole number, 0 or more.' };
      if (Number(l.diff) !== c - s) return { status: 400, error: 'A difference does not match the count.' };
      if (c !== s && String(l.reason || '').trim().length < 3) return deny('Explain every difference before closing the year.');
    }
  }
  return null;
}
/** Plain-words before -> after for product price, cost and name changes (goes into the audit trail). */
export function describeItemChanges(before, after) {
  const a = byId(before), out = [];
  for (const [id, n] of byId(after)) {
    const o = a.get(id);
    if (!o) { out.push(`new product ${n.name}`); continue; }
    for (const [f, label] of [['sellingPrice', 'selling price'], ['costPrice', 'cost price'], ['name', 'name'], ['quantity', 'quantity']]) {
      if (!same(o[f], n[f])) out.push(`${n.name || id}: ${label} ${o[f]} -> ${n[f]}`);
    }
  }
  return out.slice(0, 12).join('; ');
}

// ---- Removing a TEST bill ------------------------------------------------------------------------------------------------------
// A bill that was sold and then fully returned in the same breath (a test) nets to nothing: no cash, no stock, no fee. Only then may the Admin
// remove it, so no figure anywhere changes. The bill NUMBER stays reserved (never reused) and a full copy is kept. Pure function, no database.
export function checkRemoveTestBill({ role, impersonated, billNo, sales, returns, collections, closings, reason }) {
  if (role !== 'Admin' || impersonated) return { status: 403, error: 'Only the Admin can remove a test bill.' };
  const no = String(billNo || '').trim();
  if (!/^B\d{4}-\d{6}$/.test(no)) return { status: 400, error: 'That is not a bill number.' };
  if (String(reason || '').trim().length < 5) return { status: 400, error: 'Please write a short reason (at least 5 letters).' };
  const mine = list(sales).filter(s => s && s.billNo === no);
  if (!mine.length) return { status: 404, error: 'Bill not found.' };
  const saleIds = mine.map(s => s.id);
  const rets = list(returns).filter(r => saleIds.includes(r.saleId));
  for (const s of mine) {
    if (s.studentId) return { status: 409, error: 'This bill is linked to a student\'s fees, so it cannot be removed here.' };
    const mr = rets.filter(r => r.saleId === s.id);
    const qty = mr.reduce((a, r) => a + (Number(r.qty) || 0), 0);
    const refunded = mr.reduce((a, r) => a + (Number(r.refundAmount) || 0), 0);
    if (qty !== Number(s.qty)) return { status: 409, error: 'This bill has not been fully returned, so it is a real sale and cannot be removed.' };
    if (Math.abs(refunded - (Number(s.paidAmount) || 0)) > 0.005) return { status: 409, error: 'The refund does not match the amount paid, so it cannot be removed.' };
    if (mr.some(r => r.condition !== 'Resellable')) return { status: 409, error: 'A returned item was not resellable, so stock would change. It cannot be removed.' };
    if (list(collections).some(c => c.saleId === s.id)) return { status: 409, error: 'A balance was collected on this bill, so it cannot be removed.' };
    if (list(closings).some(c => c.date >= s.date)) return { status: 409, error: 'The day was already closed, so this bill cannot be removed.' };
  }
  return { saleIds, returnIds: rets.map(r => r.id), sales: mine, returns: rets };
}
