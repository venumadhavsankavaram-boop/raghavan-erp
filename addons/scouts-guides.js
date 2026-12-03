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
