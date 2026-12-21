// Scouts & Guides - an OPTIONAL add-on, not part of the standard ERP modules.
//
// A school gets it only when the SVM EdTech Admin ticks "Scouts & Guides" under that school's add-ons (the school's own
// server learns this through the heartbeat; see addonOn() in vendor-reporting.js). Without it, the server refuses the data
// (403 "not included in your plan"), the menu item is hidden, the script is not even sent, and the school website shows no card.
//
// Everything the server needs for this add-on lives in this one file, so the standard modules in server.js only carry
// a few generic "add-on" hooks. The screen itself is public/modules/90-scouts-guides.js.
export const ADDON = {
  id: 'scouts',
  moduleKey: 'scouts',                      // the key used by roles/permissions and the plan check
  kvKeys: ['scouts-guides'],                // data stored for this add-on
  scripts: ['90-scouts-guides.js'],         // screen files that are sent only to schools that have the add-on
};

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
const byId = (arr) => { const m = new Map(); (Array.isArray(arr) ? arr : []).forEach(x => { if (x && x.id) m.set(x.id, x); }); return m; };
// "Unit leaders may pick students from any class" - ON unless the Admin switched it off (so existing schools get it automatically).
// The Admin's permission switches for this add-on (Roles & Permissions -> "Scouts & Guides: who can do what"). Every one is ON unless the Admin
// switches it off, so existing schools get the full, safe behaviour automatically. Only the Admin can change them (see checkWrite).
export const PERM_KEYS = ['leaderPickAll', 'portalShow', 'portalMeetings', 'portalBadges', 'principalMessageDirect', 'leaderMessageApproval'];
export const permOn = (d, k) => !(d && d[k] === false);
const pickAllOn = (d) => permOn(d, 'leaderPickAll');
const isOn = (d) => typeof d.enabled === 'boolean' ? d.enabled : (Array.isArray(d.units) && d.units.length > 0);

/**
 * Who may change what, enforced on the server (a browser can never be trusted to enforce approvals).
 * Only the Admin approves. Everyone else (Principal, unit-leader teachers) may add entries, but only as "pending"; they cannot
 * approve, change approved records, the leaders / registrations / badge list / BSG numbers, or switch the facility on or off.
 * `prev` is what is saved now, `next` is what the browser sent. Returns null when allowed, or { status, error } when refused.
 */
export function checkWrite(role, prev, next) {
  if (role === 'Admin') return null;
  prev = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
  if (!next || typeof next !== 'object' || Array.isArray(next)) return { status: 400, error: 'Invalid data.' };
  const deny = (error) => ({ status: 403, error });
  if (isOn(prev) !== isOn(next)) return deny('Only the Admin can switch Scouts & Guides on or off.');
  for (const k of PERM_KEYS) if (permOn(prev, k) !== permOn(next, k)) return deny('Only the Admin can change the Scouts & Guides permissions.');
  for (const f of ['ids', 'levels', 'leaders', 'registrations']) {
    const dflt = f === 'ids' ? {} : [];
    if (!same(prev[f] === undefined ? dflt : prev[f], next[f] === undefined ? dflt : next[f])) {
      return deny('Only the Admin can change ' + (f === 'ids' ? 'approved BSG numbers' : f === 'levels' ? 'the badge list' : f) + '.');
    }
  }
  for (const col of ['activities', 'awards', 'idRequests']) {
    const a = byId(prev[col]), b = byId(next[col]);
    for (const [id, x] of b) {
      if (!a.has(id)) { if (x.status !== 'pending') return deny('New entries must wait for the Admin to approve them.'); }
      else if (!same(a.get(id), x)) {
        const was = a.get(id).status;
        if (x.status !== 'pending' || (was && was !== 'pending' && was !== 'rejected')) return deny('Only the Admin can change an approved record.');
      }
    }
    for (const [id, x] of a) { if (!b.has(id) && (!x.status || x.status === 'approved')) return deny('Only the Admin can delete an approved record.'); }
  }
  if (role === 'Teacher' || role === 'Staff') {
    // A leader may change who is in a unit, but not the unit itself (name, kind, leader, registration number...).
    const strip = (u) => { const c = Object.assign({}, u); delete c.members; return c; };
    const pu = byId(prev.units), nu = byId(next.units);
    if (pu.size !== nu.size) return deny('Only the Admin or Principal can add or delete units.');
    for (const [id, u] of nu) { if (!pu.has(id) || !same(strip(pu.get(id)), strip(u))) return deny('Only the Admin or Principal can change unit details.'); }
  }
  return null;
}

/**
 * The public-safe summary for the school website: unit names, the unit's registration number and head-counts only.
 * Never student names, personal BSG IDs, leaders or fees. Only approved activities and badges are counted.
 * Returns null when the facility is switched off.
 */
export function websiteSummary(d) {
  d = d && typeof d === 'object' ? d : {};
  const units = Array.isArray(d.units) ? d.units : [];
  if (!isOn(d)) return null;
  const members = new Set(); units.forEach(u => (Array.isArray(u.members) ? u.members : []).forEach(m => members.add(m)));
  const ok = (a) => a && (!a.status || a.status === 'approved');
  return {
    units: units.slice(0, 12).map(u => ({ kind: String(u.kind || '').slice(0, 20), name: String(u.name || '').slice(0, 80), regNo: String(u.regNo || '').slice(0, 40), assoc: String(u.assoc || '').slice(0, 80), regYear: String(u.regYear || '').slice(0, 10) })),
    members: members.size,
    activities: Array.isArray(d.activities) ? d.activities.filter(ok).length : 0,
    badges: Array.isArray(d.awards) ? d.awards.filter(ok).length : 0,
  };
}

/**
 * Who may fetch the Scouts-only student list (name, class, section only).
 * A Teacher/Staff member only sees the students of the classes they teach, so a unit leader (e.g. Cubs master) could not add
 * children of other classes. This opens a *minimal* list for people who lead or assist a unit, and nobody else:
 * Scouts & Guides must be on, the Admin's switch "leaderPickAll" must not be off, and the person must be a leader/assistant.
 * Admin and Principal already see every student, so they do not need it.
 */
export function directoryAllowed(role, staffId, d) {
  d = d && typeof d === 'object' ? d : {};
  if (role !== 'Teacher' && role !== 'Staff') return false;
  if (!isOn(d) || !pickAllOn(d) || !staffId) return false;
  return (Array.isArray(d.units) ? d.units : []).some(u => u && (u.leaderStaffId === staffId || (Array.isArray(u.assistStaffIds) && u.assistStaffIds.indexOf(staffId) >= 0)));
}
/** Only these fields ever leave the server in that list: no phone numbers, parents, health, fees or photos. */
export function directoryRow(r) {
  return { id: r.id, firstName: r.first_name || '', lastName: r.last_name || '', className: r.class_name || '', section: r.section || '', status: r.status || 'Active' };
}

/* ---------- Bridge to the Student / Parent login and to the leaders' messages ---------- */
const ok = (a) => a && (!a.status || a.status === 'approved');
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);

/**
 * What a Student / Parent login sees about ONE child who is in a unit: the unit, the leader's name, the meetings with
 * whether the child was present, and the badges. Only approved entries; never other children, notes, BSG numbers of others, or fees.
 * Returns null when Scouts & Guides is off or the child is in no unit.
 */
export function childView(d, studentId, leaderName) {
  d = d && typeof d === 'object' ? d : {};
  if (!isOn(d) || !studentId || !permOn(d, 'portalShow')) return null;
  const unit = (Array.isArray(d.units) ? d.units : []).find(u => u && Array.isArray(u.members) && u.members.indexOf(studentId) >= 0);
  if (!unit) return null;
  const acts = (Array.isArray(d.activities) ? d.activities : []).filter(a => a && a.unitId === unit.id && ok(a))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const present = acts.filter(a => Array.isArray(a.present) && a.present.indexOf(studentId) >= 0).length;
  const badges = (Array.isArray(d.awards) ? d.awards : []).filter(a => a && a.studentId === studentId && ok(a))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const bsg = d.ids && d.ids[studentId] ? clip(d.ids[studentId], 40) : '';
  return {
    unit: { kind: clip(unit.kind, 20), name: clip(unit.name, 80), leader: clip(leaderName, 80) },
    bsgId: bsg,
    attendance: permOn(d, 'portalMeetings') ? { present: present, total: acts.length, pct: acts.length ? Math.round(present / acts.length * 100) : 0 } : { present: 0, total: 0, pct: 0, hidden: true },
    activities: (!permOn(d, 'portalMeetings') ? [] : acts).slice(0, 8).map(a => ({ id: a.id, date: clip(a.date, 10), toDate: clip(a.toDate, 10), type: clip(a.type, 30), title: clip(a.title, 120), place: clip(a.place, 120), level: clip(a.level, 30), present: Array.isArray(a.present) && a.present.indexOf(studentId) >= 0 })),
    badges: (!permOn(d, 'portalBadges') ? [] : badges).slice(0, 20).map(a => ({ date: clip(a.date, 10), level: clip(a.level, 80), stage: clip(a.stage, 40), certNo: clip(a.certNo, 40) })),
  };
}

/** Who may message the parents of a unit's members: Admin, Principal, and the unit's own leader or assistant (never other teachers). */
export function mayMessageUnit(role, staffId, d, unitId) {
  d = d && typeof d === 'object' ? d : {};
  if (!isOn(d)) return false;
  if (role === 'Admin' || role === 'Principal') return true;
  if (role !== 'Teacher' && role !== 'Staff') return false;
  const u = (Array.isArray(d.units) ? d.units : []).find(x => x && x.id === unitId);
  return !!(u && staffId && (u.leaderStaffId === staffId || (Array.isArray(u.assistStaffIds) && u.assistStaffIds.indexOf(staffId) >= 0)));
}
/** The members of a unit as the server knows them (never a list sent by the browser). */
export function unitMemberIds(d, unitId) {
  const u = (Array.isArray(d && d.units) ? d.units : []).find(x => x && x.id === unitId);
  return u && Array.isArray(u.members) ? u.members.filter(Boolean).map(String).slice(0, 500) : [];
}
export function messageText(title, body, unitName) {
  return { title: clip('⚜️ ' + (unitName ? unitName + ': ' : '') + String(title || '').trim(), 200), body: clip(String(body || '').trim(), 2000) };
}

/** Does this sender's message wait for the Admin / Principal first? The Admin decides (matrix); a leader's message waits unless the Admin switched that off. */
export function messageNeedsApproval(role, d) {
  if (role === 'Admin') return false;
  if (role === 'Principal') return !permOn(d, 'principalMessageDirect');
  return permOn(d, 'leaderMessageApproval');
}
