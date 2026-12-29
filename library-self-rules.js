// Library self-service: a Student/Parent login sees the books their OWN child has, can look through the catalogue, and can ask the library
// to keep a book aside ("reserve"). The library then marks it Ready; the child collects it and the librarian issues it the usual way
// (Library > Issue & Return). Pure rules, no database, so they can be tested on their own.
// Nothing here issues or returns a book, changes stock, or touches fees: the books, issues and fines stay exactly as the library keeps them.

export const DEFAULT_SETTINGS = { enabled: false, maxOpen: 2, holdDays: 3, showFines: true };   // OFF until the Admin switches it on

export function settingsFrom(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const mo = Number(s.maxOpen), hd = Number(s.holdDays);
  return {
    enabled: s.enabled === true,
    maxOpen: Number.isInteger(mo) && mo >= 1 && mo <= 5 ? mo : DEFAULT_SETTINGS.maxOpen,
    holdDays: Number.isInteger(hd) && hd >= 1 && hd <= 14 ? hd : DEFAULT_SETTINGS.holdDays,
    showFines: s.showFines !== false,
  };
}

const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {   // whole days from a to b (b later = positive)
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

// The books this child currently holds, and the ones they brought back, from the library's own issue list.
// fine = what the library's rule would charge today (days late x fine per day); it is only shown, it is charged by the library when the book is returned.
export function loansFor(issues, studentId, finePerDay, today, showFines) {
  const mine = (Array.isArray(issues) ? issues : []).filter(i => i && i.borrowerType === 'Student' && String(i.borrowerId) === String(studentId));
  const rate = Number(finePerDay) > 0 ? Number(finePerDay) : 0;
  const current = mine.filter(i => i.status === 'Issued').map(i => {
    const late = isDate(i.dueDate) ? Math.max(0, daysBetween(i.dueDate, today)) : 0;
    return { id: i.id, bookId: i.bookId, bookTitle: i.bookTitle, issueDate: i.issueDate, dueDate: i.dueDate, daysLate: late, fineSoFar: showFines ? late * rate : 0 };
  }).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const past = mine.filter(i => i.status === 'Returned').map(i => ({
    id: i.id, bookTitle: i.bookTitle, issueDate: i.issueDate, returnDate: i.returnDate, fineAmount: showFines ? Number(i.fineAmount) || 0 : 0,
  })).sort((a, b) => String(b.returnDate).localeCompare(String(a.returnDate))).slice(0, 20);
  return { current, past };
}

// What a family may see about a book: no stock counts beyond "available or not", no purchase details.
export function publicBook(b) {
  return { id: b.id, title: b.title, author: b.author || '', category: b.category || '', shelfLocation: b.shelfLocation || '', available: Number(b.availableCopies) > 0 };
}
export function searchBooks(books, q, limit = 30) {
  const t = String(q || '').trim().toLowerCase();
  if (t.length < 2) return [];
  return (Array.isArray(books) ? books : []).filter(b => b && [b.title, b.author, b.category].some(x => String(x || '').toLowerCase().includes(t))).slice(0, limit).map(publicBook);
}

// openNow = this child's requests still open [{bookId, status}] (Requested or Ready); holding = book ids the child already has issued.
export function checkReserve({ settings, book, openNow, holding }) {
  const set = settingsFrom(settings);
  if (!set.enabled) return { status: 403, error: 'Library requests are switched off by the school. Please contact the school office.' };
  if (!book) return { status: 404, error: 'That book was not found in the library.' };
  if ((holding || []).includes(book.id)) return { status: 409, error: 'This book is already issued to your child.' };
  const live = (openNow || []).filter(r => r && (r.status === 'Requested' || r.status === 'Ready'));
  if (live.some(r => r.bookId === book.id)) return { status: 409, error: 'You have already asked for this book. Please wait for the library to reply.' };
  if (live.length >= set.maxOpen) return { status: 429, error: 'You can have ' + set.maxOpen + ' book request' + (set.maxOpen === 1 ? '' : 's') + ' open at a time. Please collect or cancel one first.' };
  return { ok: true };
}
// A parent may take back their own request while it is still waiting or ready.
export function checkCancel(item, userId) {
  if (!item || item.requestedBy !== userId) return { status: 403, error: 'You can only cancel your own request.' };
  if (item.status !== 'Requested' && item.status !== 'Ready') return { status: 409, error: 'This request is already ' + String(item.status).toLowerCase() + '.' };
  return { ok: true };
}
// Library staff: Admin and Principal by default; any other role only if the Admin ticks 'inbox_library' (View to see, Approve to answer requests).
export function libAccess({ role, override }) {
  if (role === 'Admin') return { scope: 'all', canProcess: true };
  if (role === 'Student' || role === 'Parent') return { scope: 'none', canProcess: false };
  const hasOv = override && typeof override === 'object';
  const view = hasOv ? !!override.view : role === 'Principal';
  const proc = hasOv ? !!override.approve : role === 'Principal';
  return view ? { scope: 'all', canProcess: proc } : { scope: 'none', canProcess: false };
}
// decision: 'Ready' | 'Declined' | 'Collected'.
// Ready needs a copy on the shelf right now; Declined needs a reason; Collected only after Ready AND only when the library has really issued
// that book to that child since the request was made (so a request cannot be closed as collected when nothing was handed over).
export function checkDecision(access, item, decision, { reason, availableNow, issuedSince } = {}) {
  if (!access || !access.canProcess) return { status: 403, error: 'Your login is not allowed to answer library requests. The Admin can allow it in Roles & Permissions.' };
  if (!item) return { status: 404, error: 'Request not found.' };
  if (decision === 'Ready') {
    if (item.status !== 'Requested') return { status: 409, error: 'This request is already ' + String(item.status).toLowerCase() + '.' };
    if (!availableNow) return { status: 409, error: 'No copy of this book is on the shelf right now. Mark it ready once a copy is back.' };
    return { status: 'Ready' };
  }
  if (decision === 'Declined') {
    if (item.status !== 'Requested' && item.status !== 'Ready') return { status: 409, error: 'This request is already ' + String(item.status).toLowerCase() + '.' };
    if (String(reason || '').trim().length < 3) return { status: 400, error: 'Please write the reason, so the parent understands.' };
    return { status: 'Declined' };
  }
  if (decision === 'Collected') {
    if (item.status !== 'Ready') return { status: 409, error: 'Mark the request Ready first.' };
    if (!issuedSince) return { status: 409, error: 'This book has not been issued to the child yet. Issue it in Library > Issue & Return first.' };
    return { status: 'Collected' };
  }
  return { status: 400, error: 'Nothing to change.' };
}
