// Parent leave notes: the rules, kept apart from the server so they can be tested on their own.
// A parent sends a leave note for their own child; the class teacher, Principal or Admin approves or declines it.
// Nothing here touches attendance or fees - a note is only a record the school can see and answer.

export const DEFAULT_SETTINGS = { enabled: true, maxDays: 15 };
export const MAX_REASON = 500;
export const BACKDATE_DAYS = 7;       // a parent may report a leave that began up to a week ago (a child fell ill)
export const FUTURE_DAYS = 120;       // ... or plan one up to ~4 months ahead
export const MAX_PENDING = 5;         // at most 5 notes waiting at once per child, so the inbox cannot be flooded

export function settingsFrom(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const maxDays = Number(s.maxDays);
  return { enabled: s.enabled !== false, maxDays: Number.isInteger(maxDays) && maxDays >= 1 && maxDays <= 60 ? maxDays : DEFAULT_SETTINGS.maxDays };
}

// Today's date in India (the school's clock), as YYYY-MM-DD.
export function istToday(now = Date.now()) { return new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10); }
function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}
function dayDiff(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3); }

// existing = this child's notes [{status, fromDate, toDate}]. Returns { error, status } or { note }.
export function checkNewNote(body, today, settings, existing) {
  const set = settingsFrom(settings);
  if (!set.enabled) return { status: 403, error: 'Leave notes are switched off by the school. Please contact the school office.' };
  const b = body || {};
  const fromDate = String(b.fromDate || '').trim();
  const toDate = String(b.toDate || b.fromDate || '').trim();
  if (!isDate(fromDate) || !isDate(toDate)) return { status: 400, error: 'Please pick valid dates.' };
  if (toDate < fromDate) return { status: 400, error: 'The last day cannot be before the first day.' };
  if (dayDiff(fromDate, today) > BACKDATE_DAYS) return { status: 400, error: 'A leave note can only be sent for dates in the last ' + BACKDATE_DAYS + ' days or later. Please contact the school office.' };
  if (dayDiff(today, fromDate) > FUTURE_DAYS) return { status: 400, error: 'That date is too far ahead.' };
  const days = dayDiff(fromDate, toDate) + 1;
  if (days > set.maxDays) return { status: 400, error: 'A leave note can cover at most ' + set.maxDays + ' days. For a longer absence please contact the school office.' };
  const reason = String(b.reason || '').trim();
  if (reason.length < 3) return { status: 400, error: 'Please write the reason for the leave.' };
  if (reason.length > MAX_REASON) return { status: 400, error: 'Please keep the reason under ' + MAX_REASON + ' letters.' };
  const live = (existing || []).filter(n => n && (n.status === 'Pending' || n.status === 'Approved'));
  if (live.some(n => !(toDate < n.fromDate || fromDate > n.toDate))) return { status: 409, error: 'There is already a leave note for some of these dates.' };
  if (live.filter(n => n.status === 'Pending').length >= MAX_PENDING) return { status: 429, error: 'Too many leave notes are waiting for an answer. Please wait for the school to reply.' };
  return { note: { fromDate, toDate, reason, days } };
}

// Who may see which notes, and who may answer them.
//   role: the login's role; override: the role's Roles & Permissions ticks for 'studentleave' (undefined = never customised);
//   classTeacherOf: { className, section } when this login is a class teacher, else null.
// Returns { scope: 'all' | 'class' | 'none', canApprove }.
export function leaveAccess({ role, override, classTeacherOf }) {
  if (role === 'Admin') return { scope: 'all', canApprove: true };
  if (role === 'Student' || role === 'Parent') return { scope: 'none', canApprove: false };
  const hasOv = override && typeof override === 'object';
  const view = hasOv ? !!override.view : (role === 'Principal' || role === 'Teacher');
  const approve = hasOv ? !!override.approve : (role === 'Principal' || role === 'Teacher');
  if (!view) return { scope: 'none', canApprove: false };
  if (role === 'Principal') return { scope: 'all', canApprove: approve };
  if (role === 'Teacher') return classTeacherOf ? { scope: 'class', canApprove: approve } : { scope: 'none', canApprove: false };
  // any other staff role the Admin has ticked (e.g. an office clerk): sees every note
  return { scope: 'all', canApprove: approve };
}

export function noteInScope(access, note, classTeacherOf) {
  if (access.scope === 'all') return true;
  if (access.scope === 'class') return !!classTeacherOf && note.className === classTeacherOf.className && note.section === classTeacherOf.section;
  return false;
}

// decision: 'Approve' | 'Decline'. Returns { error, status } or { status: 'Approved' | 'Declined' }.
export function checkDecision(access, note, classTeacherOf, decision, text) {
  if (!access.canApprove) return { status: 403, error: 'Your login is not allowed to answer leave notes. The Admin can allow it in Roles & Permissions.' };
  if (!noteInScope(access, note, classTeacherOf)) return { status: 403, error: 'This note belongs to another class.' };
  if (decision !== 'Approve' && decision !== 'Decline') return { status: 400, error: 'Choose Approve or Decline.' };
  if (note.status !== 'Pending') return { status: 409, error: 'This note was already ' + String(note.status).toLowerCase() + '.' };
  if (decision === 'Decline' && String(text || '').trim().length < 3) return { status: 400, error: 'Please write a short reason for declining, so the parent knows why.' };
  return { status: decision === 'Approve' ? 'Approved' : 'Declined' };
}

// A parent may only withdraw their own note, and only while it is still waiting.
export function checkCancel(note, userId) {
  if (!note || note.requestedBy !== userId) return { status: 403, error: 'You can only withdraw your own leave notes.' };
  if (note.status !== 'Pending') return { status: 409, error: 'This note was already ' + String(note.status).toLowerCase() + ', so it cannot be withdrawn.' };
  return { ok: true };
}
