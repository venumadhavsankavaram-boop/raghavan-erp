// Parent-teacher meeting (PTM) booking: the rules, kept apart from the server so they can be tested on their own.
// The Admin creates a meeting day for some classes and opens it; a parent books ONE slot with their child's class teacher;
// the class teacher marks who came. Nothing here touches attendance, marks or fees.

export const DEFAULT_SETTINGS = { enabled: false, cancelHours: 2 };   // OFF until the Admin switches it on
export const MAX_SLOTS = 120;

export function settingsFrom(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const ch = Number(s.cancelHours);
  return { enabled: s.enabled === true, cancelHours: Number.isInteger(ch) && ch >= 0 && ch <= 48 ? ch : DEFAULT_SETTINGS.cancelHours };
}

// Today's date and time in India (the school's clock).
export function istNow(now = Date.now()) {
  const iso = new Date(now + 5.5 * 3600e3).toISOString();
  return { date: iso.slice(0, 10), hm: iso.slice(11, 16) };
}
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const toMin = t => { const m = /^(\d{2}):(\d{2})$/.exec(String(t || '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const fmt = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');

// The slot start times of a meeting day: start, start+len, ... while a whole slot still fits before the end.
export function slotsFor(ev) {
  const a = toMin(ev && ev.startTime), b = toMin(ev && ev.endTime), len = Number(ev && ev.slotMinutes);
  if (a == null || b == null || !Number.isInteger(len) || len < 5 || len > 60 || b <= a) return [];
  const out = []; for (let t = a; t + len <= b; t += len) out.push(fmt(t));
  return out;
}
// Validates the Admin's form. Returns { error } or { event }.
export function checkEvent(body) {
  const b = body || {};
  const title = String(b.title || '').trim();
  if (title.length < 3) return { error: 'Please give the meeting a name (for example "PTM - Term 1").' };
  if (title.length > 120) return { error: 'Please keep the name under 120 letters.' };
  const date = String(b.eventDate || '').trim();
  if (!isDate(date)) return { error: 'Please pick the date of the meeting.' };
  const startTime = String(b.startTime || '').trim(), endTime = String(b.endTime || '').trim();
  if (toMin(startTime) == null || toMin(endTime) == null) return { error: 'Please set the start and end time.' };
  if (toMin(endTime) <= toMin(startTime)) return { error: 'The end time must be after the start time.' };
  const slotMinutes = Number(b.slotMinutes);
  if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 60) return { error: 'Each parent slot must be between 5 and 60 minutes.' };
  const slots = slotsFor({ startTime, endTime, slotMinutes });
  if (!slots.length) return { error: 'The time window is shorter than one slot.' };
  if (slots.length > MAX_SLOTS) return { error: 'That makes more than ' + MAX_SLOTS + ' slots. Use longer slots or a shorter window.' };
  const classes = Array.isArray(b.classes) ? [...new Set(b.classes.map(c => String(c).trim()).filter(Boolean))].slice(0, 40) : [];
  return { event: { title, eventDate: date, startTime, endTime, slotMinutes, venue: String(b.venue || '').trim().slice(0, 120), note: String(b.note || '').trim().slice(0, 300), classes } };
}
// A meeting is for a child when it is Open and its class list is empty (everyone) or contains the child's class.
export function eventForStudent(ev, className) {
  if (!ev || ev.status !== 'Open') return false;
  return !ev.classes || !ev.classes.length || ev.classes.includes(className);
}
// slot "HH:MM" of the meeting date has already begun (or the whole day is past)?
export function slotStarted(ev, slot, now) {
  const n = now || istNow();
  if (n.date !== ev.eventDate) return n.date > ev.eventDate;
  return toMin(n.hm) >= toMin(slot);
}
// mine = this child's active booking for this meeting (or null); taken = Set of slots already booked in this class-section.
export function checkBooking({ settings, event, className, slot, mine, taken, hasTeacher, now }) {
  if (!settingsFrom(settings).enabled) return { status: 403, error: 'Meeting booking is not open right now. Please contact the school office.' };
  if (!eventForStudent(event, className)) return { status: 403, error: 'This meeting is not open for your child\'s class.' };
  if (!hasTeacher) return { status: 409, error: 'No class teacher is assigned to your child\'s class yet. Please contact the school office.' };
  if (!slotsFor(event).includes(slot)) return { status: 400, error: 'Please choose one of the listed times.' };
  if (slotStarted(event, slot, now)) return { status: 409, error: 'That time has already passed. Please choose a later slot.' };
  if (mine) return { status: 409, error: 'You already have a slot for this meeting (' + mine.slotStart + '). Cancel it first if you want a different time.' };
  if (taken && taken.has(slot)) return { status: 409, error: 'That slot was just taken by another parent. Please choose another.' };
  return { ok: true };
}
// A parent may cancel their own booking until `cancelHours` before the slot.
export function checkCancel({ settings, booking, event, userId, now }) {
  if (!booking || booking.bookedBy !== userId) return { status: 403, error: 'You can only cancel your own booking.' };
  if (booking.status !== 'Booked') return { status: 409, error: 'This booking is already ' + String(booking.status).toLowerCase() + '.' };
  const n = now || istNow(), hrs = settingsFrom(settings).cancelHours;
  const slotMin = toMin(booking.slotStart);
  const nowMin = Math.round((Date.parse(n.date + 'T00:00:00Z') - Date.parse(event.eventDate + 'T00:00:00Z')) / 60000) + toMin(n.hm);
  if (nowMin >= slotMin - hrs * 60) return { status: 409, error: 'Bookings can be cancelled until ' + hrs + ' hour' + (hrs === 1 ? '' : 's') + ' before the slot. Please call the school office.' };
  return { ok: true };
}
// Staff: Admin and Principal see and manage everything; a class teacher sees (and marks) their own class; others only if the Admin ticks.
// override = the role's Roles & Permissions ticks for 'inbox_ptm' (undefined = never customised).
export function ptmAccess({ role, override, classTeacherOf }) {
  if (role === 'Admin') return { scope: 'all', canManage: true, canMark: true };
  if (role === 'Student' || role === 'Parent') return { scope: 'none', canManage: false, canMark: false };
  const hasOv = override && typeof override === 'object';
  const view = hasOv ? !!override.view : (role === 'Principal' || role === 'Teacher');
  const act = hasOv ? !!override.approve : (role === 'Principal' || role === 'Teacher');
  if (!view) return { scope: 'none', canManage: false, canMark: false };
  if (role === 'Principal') return { scope: 'all', canManage: hasOv ? !!override.edit : true, canMark: act };
  if (role === 'Teacher') return classTeacherOf ? { scope: 'class', canManage: false, canMark: act } : { scope: 'none', canManage: false, canMark: false };
  return { scope: 'all', canManage: hasOv ? !!override.edit : false, canMark: act };
}
export function bookingInScope(access, b, classTeacherOf) {
  if (access.scope === 'all') return true;
  if (access.scope === 'class') return !!classTeacherOf && b.className === classTeacherOf.className && b.section === classTeacherOf.section;
  return false;
}
// decision: 'Attended' | 'Missed'; only for a Booked slot, only once the meeting day has come.
export function checkMark(access, b, classTeacherOf, decision, event, now) {
  if (!access.canMark) return { status: 403, error: 'Your login is not allowed to mark meetings. The Admin can allow it in Roles & Permissions.' };
  if (!bookingInScope(access, b, classTeacherOf)) return { status: 403, error: 'This booking belongs to another class.' };
  if (decision !== 'Attended' && decision !== 'Missed') return { status: 400, error: 'Choose Attended or Missed.' };
  if (b.status !== 'Booked' && b.status !== 'Attended' && b.status !== 'Missed') return { status: 409, error: 'This booking was cancelled.' };
  if ((now || istNow()).date < event.eventDate) return { status: 409, error: 'The meeting day has not come yet.' };
  return { status: decision };
}
