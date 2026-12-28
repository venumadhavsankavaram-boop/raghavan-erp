// "Today at a glance" for the Admin / Principal dashboard - pure rules, no database.
// Everything here only SUMMARISES records that already exist; it never writes anything.

export const MAX_LIST = 40;   // names / receipts sent back per tile (the full records stay on their own screens)

export function isoDay(v) { const s = String(v == null ? '' : v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }

// Can the signed-in role see this card? Admin always; Principal unless the Admin unticked "Today at a glance" for the role.
export function canSeeGlance({ role, impersonated, override }) {
  if (role === 'Admin') return true;
  if (role !== 'Principal') return false;
  if (override && typeof override === 'object' && override.dashboard_today !== undefined) return !!override.dashboard_today.view;
  return true;
}

// Is `day` a school day? workingDays are JS getDay() numbers (0 = Sunday); holidays = [{date, name}]
export function schoolDay(day, workingDays, holidays) {
  const wd = Array.isArray(workingDays) && workingDays.length ? workingDays.map(Number) : [1, 2, 3, 4, 5, 6];
  const dow = new Date(day + 'T12:00:00Z').getUTCDay();
  const hol = (holidays || []).find(h => isoDay(h.date) === day);
  if (hol) return { open: false, reason: 'Holiday' + (hol.name ? ': ' + hol.name : '') };
  if (!wd.includes(dow)) return { open: false, reason: 'Not a working day' };
  return { open: true, reason: '' };
}

// students: active students [{id, class_name, section}], recs: today's attendance rows [{student_id, status}]
export function studentsToday(students, recs) {
  const by = new Map(); (recs || []).forEach(r => by.set(r.student_id, String(r.status || '')));
  const classes = new Map();
  (students || []).forEach(st => {
    const k = st.class_name + '|' + st.section;
    const c = classes.get(k) || { label: st.class_name + '-' + st.section, total: 0, marked: 0, present: 0, absent: 0 };
    c.total++;
    if (by.has(st.id)) { c.marked++; const v = by.get(st.id); if (v === 'Present' || v === 'Late') c.present++; else if (v === 'Absent') c.absent++; }
    classes.set(k, c);
  });
  const all = [...classes.values()];
  const done = all.filter(c => c.marked > 0);
  const present = done.reduce((a, c) => a + c.present, 0), absent = done.reduce((a, c) => a + c.absent, 0);
  const counted = done.reduce((a, c) => a + c.total, 0);
  return {
    classesTotal: all.length, classesMarked: done.length, strengthMarked: counted, present, absent,
    pct: counted ? Math.round(present * 100 / counted) : null,
    unmarked: all.filter(c => c.marked === 0).map(c => c.label).sort().slice(0, MAX_LIST),
    unmarkedCount: all.filter(c => c.marked === 0).length,
  };
}

// staff: active staff [{id, name, exempt?, session?}]  exempt = "Not tracked" (Principal / management: nobody marks them, so they are never "missing");
//        session = 'Morning' | 'Afternoon' for part-time staff who work one session only (anything else = the whole day).
// recs: today's rows [{staff_id, status}], leaves: approved leave rows covering today [{staff_id}]
// ctx: { single: the school runs ONE session today (then part-time makes no difference), afternoonStarted: lunch is over }
// A part-time afternoon person is not "not marked" before the afternoon has begun; a morning-only person is simply expected in the morning.
export const AFTERNOON_FROM_MIN = 13 * 60 + 20;   // lunch ends 1:20 pm (the school's lunch break is 12:30 - 1:20)
export function afternoonStarted(nowMin) { return typeof nowMin === 'number' && nowMin >= AFTERNOON_FROM_MIN; }
export function staffToday(staff, recs, leaves, ctx) {
  const c = ctx || {};
  const present = new Set(), absent = new Set(), onLeave = new Set((leaves || []).map(l => String(l.staff_id)));
  (recs || []).forEach(r => { const id = String(r.staff_id); const s = String(r.status || ''); if (s === 'Present' || s === 'Late' || s === 'Half Day') present.add(id); else if (s === 'Absent') absent.add(id); });
  let p = 0, a = 0, l = 0; const notMarked = [], notTracked = [], later = [], partTime = [];
  (staff || []).forEach(s => {
    const id = String(s.id), name = s.name || id;
    if (s.exempt) { notTracked.push(name); return; }                       // not tracked: left out of every count
    const part = !c.single && (s.session === 'Morning' || s.session === 'Afternoon') ? s.session : '';
    if (part) partTime.push(name + ' (' + part.toLowerCase() + ' only)');
    if (present.has(id)) p++;
    else if (onLeave.has(id)) l++;
    else if (absent.has(id)) a++;
    else if (part === 'Afternoon' && !c.afternoonStarted) later.push(name);   // not due yet - not missing
    else notMarked.push(name);
  });
  const total = (staff || []).length;
  const tracked = total - notTracked.length;
  return {
    total, tracked, expected: tracked - later.length,
    present: p, absent: a, onLeave: l, notMarkedCount: notMarked.length, notMarked: notMarked.sort().slice(0, MAX_LIST),
    notTracked: notTracked.sort(), later: later.sort(), partTime: partTime.sort(),
  };
}

// payments: rows {receipt_no, student_name, amount, mode, voided, date}
export function feesToday(payments, day) {
  const by = new Map(); let total = 0;
  (payments || []).forEach(p => {
    if (isoDay(p.date) !== day) return;
    if (p.voided && Number(p.voided) !== 0) return;
    const amt = Number(p.amount) || 0; total += amt;
    const k = p.receipt_no || ('id:' + (p.id || by.size));
    const e = by.get(k) || { receiptNo: p.receipt_no || '', student: p.student_name || '', amount: 0, mode: p.mode || '' };
    e.amount += amt; by.set(k, e);
  });
  const list = [...by.values()].sort((a, b) => b.amount - a.amount);
  return { total: Math.round(total * 100) / 100, receipts: list.length, list: list.slice(0, MAX_LIST) };
}

export function glanceFrom({ day, school, students, staff, fees, waiting }) {
  return { day, school, students, staff, fees, waiting };
}

// ---------- "Today at the office" (Office Assistant dashboard) ----------
// Which roles can get this panel. A school keeps it for the Office Assistant, the Accountant, or both: the Admin unticks "Today at the office" for the
// role that should not see it (Roles & Permissions > Overview > Dashboard). With no choice saved, both roles see it.
export const OFFICE_TODAY_ROLES = ['Office Assistant', 'Accountant'];
export function canSeeOfficeToday({ role, override }) {
  if (!OFFICE_TODAY_ROLES.includes(role)) return false;
  if (override && typeof override === 'object' && override.dashboard_office_today !== undefined) return !!override.dashboard_office_today.view;
  return true;
}

// Builds the small summary from the same pieces the Admin card uses. Money and staff names only go out when the caller says the role may see them
// (canFees = Manage Fee view, canStaff = Staff Attendance view) - otherwise those fields are simply left out of the answer.
export function officeTodayFrom({ day, school, students, staff, fees, notices, canFees, canStaff }) {
  const st = students || {};
  return {
    day, school,
    attendance: { classesTotal: st.classesTotal || 0, classesMarked: st.classesMarked || 0, unmarked: st.unmarked || [], unmarkedCount: st.unmarkedCount || 0 },
    staff: canStaff && staff ? { notMarkedCount: staff.notMarkedCount, notMarked: staff.notMarked || [] } : null,
    fees: canFees && fees ? { total: fees.total, receipts: fees.receipts, list: fees.list || [] } : null,
    notices: { awaitingApproval: Number(notices && notices.awaitingApproval) || 0, parentLeaveNotes: Number(notices && notices.parentLeaveNotes) || 0 },
  };
}
