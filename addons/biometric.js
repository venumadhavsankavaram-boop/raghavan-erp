// Biometric Attendance - an OPTIONAL add-on, not part of the standard ERP modules.
//
// A school gets it only when the SVM EdTech Admin ticks "Biometric Attendance" under that school's add-ons (the school's own server
// learns this through the heartbeat; see addonOn() in vendor-reporting.js). Without it every route below answers 403 and the
// Staff form / Staff Attendance screens show nothing about biometrics.
//
// How the data gets here: the school's devices live on the school's own network, so a small "bridge" program on the office PC
// reads them and PUSHES punches to /api/biometric/punches with a connection key (made by the Admin on the Biometric Sync tab).
// Punches are always logged. They change Staff Attendance only when the Admin has switched "mark attendance automatically" on,
// only for days from the chosen start date, and never over a record the office already made by hand.
export const ADDON = {
  id: 'biometric',
  moduleKey: 'biometric',
  kvKeys: [],
  scripts: ['91-biometric.js'],
};

/* ---------- small pure helpers (unit-tested) ---------- */
export const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s) => normName(s).split(' ').filter(Boolean);

/** 0..1: how well a name on the device matches a staff member's name. Initials count ("LAVANYA D" ~ "Lavanya Devi"). */
export function nameScore(deviceName, staffName) {
  const a = tokens(deviceName), b = tokens(staffName);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 1;
  let hit = 0;
  for (const x of a) {
    if (b.includes(x)) { hit += 1; continue; }
    if (x.length === 1 && b.some(y => y.startsWith(x))) { hit += 0.6; continue; }
    if (x.length >= 4 && b.some(y => y.length >= 4 && (y.startsWith(x) || x.startsWith(y)))) { hit += 0.7; continue; }
  }
  return Math.min(1, hit / Math.max(a.length, b.length));
}

/** For each unmapped device user, the best staff matches (score >= 0.5), never a staff member who already has an ID. */
export function suggest(deviceUsers, staff, limit = 3) {
  const free = staff.filter(s => !s.biometricId);
  return deviceUsers.map(u => ({
    deviceUserId: u.deviceUserId, name: u.name || '',
    suggestions: free.map(s => ({ id: s.id, name: s.name, score: nameScore(u.name, s.name) })).filter(x => x.score >= 0.5)
      .sort((p, q) => q.score - p.score).slice(0, limit),
  }));
}

/** IST calendar date and hour of a punch (fixed +5:30, no DST). */
export function istParts(d) {
  const t = new Date(d.getTime() + 5.5 * 3600 * 1000);
  return { date: t.toISOString().slice(0, 10), hour: t.getUTCHours(), minute: t.getUTCMinutes() };
}

/** Should this punch be allowed to change attendance? Not before the start date, not in the future (a wrong device clock). */
export function punchCountsForAttendance(punchedAt, startDate, now = new Date()) {
  if (!(punchedAt instanceof Date) || isNaN(punchedAt.getTime())) return false;
  if (punchedAt.getTime() > now.getTime() + 10 * 60 * 1000) return false;
  const { date } = istParts(punchedAt);
  return !!startDate && date >= startDate;
}

// ---- Who was present when: the day's punches + the person's duty pattern -> Morning / Afternoon verdict ----
export const DEFAULT_RULES = {
  dutyFrom: '08:30', lateAfter: '09:10', lunchFrom: '12:30', lunchTo: '13:20', dutyTo: '16:30',
  inOpens: '07:00',          // a punch before this is a stray (ignored); from here on a punch is the Morning In - early arrivals are fine
  afterLateAfter: '13:30',   // back from lunch / coming for the afternoon after this = flagged "Late back"
  outFrom: '15:30',          // a lone punch after lunch at/after this time is an Out (leaving), before it an In (coming back)
  earlyOutBefore: '16:15',   // the last punch before this (once the day is over) = flagged "Left early"
  repeat: '00:10',           // punches within this many minutes of the previous one are repeat presses (kept in the list, not counted)
};   // dutyTo = when the day's work ends (a missing evening punch-out is only flagged after it)
export const PATTERNS = ['staff', 'driver', 'exempt', 'morning', 'afternoon', 'stays'];   // stays = lunch at school: ONE punch is enough, no lunch-time out is expected   // morning / afternoon = part-time: comes for ONE session only   // exempt = management/partner: never tracked or marked by the device
const toMin = (hhmm, fb) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '')); return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : toMin(fb, '00:00'); };
export function cleanRules(r) {
  const o = Object.assign({}, DEFAULT_RULES);
  for (const k of Object.keys(DEFAULT_RULES)) if (r && /^\d{1,2}:\d{2}$/.test(String(r[k] || ''))) o[k] = String(r[k]).padStart(5, '0');
  return o;
}
/** Staff whose designation says driver default to the driver pattern; an explicit choice always wins. */
export function patternFor(extraPattern, designation) {
  if (PATTERNS.includes(extraPattern)) return extraPattern;
  return /driver/i.test(String(designation || '')) ? 'driver' : 'staff';
}
/* ---------- Staff Types: ready-made groups (a duty pattern + optional own timings) the Admin assigns people to ---------- */
export const BUILTIN_TYPES = [
  { id: 'regular',    name: 'Regular teacher',              pattern: 'staff',     desc: 'Punches in the morning, at lunch and in the evening.' },
  { id: 'stays',      name: 'Teacher who stays for lunch',  pattern: 'stays',     desc: 'Eats lunch at school, so ONE punch is enough for the whole day.' },
  { id: 'morning',    name: 'Morning-only teacher',         pattern: 'morning',   desc: 'Part-time. Comes for the morning only; any punch = present.' },
  { id: 'afternoon',  name: 'Afternoon-only teacher',       pattern: 'afternoon', desc: 'Part-time. Comes for the afternoon only; any punch = present.' },
  { id: 'driver',     name: 'Driver or helper',             pattern: 'driver',    desc: 'One punch per session is enough.' },
  { id: 'office',     name: 'Office staff',                 pattern: 'staff',     desc: 'Punches in the morning, at lunch and in the evening (own timings if you wish).' },
  { id: 'management', name: 'Principal / management',       pattern: 'exempt',    desc: 'Not tracked: no marks, no flags.' },
];
export const TYPE_RULE_KEYS = ['dutyFrom', 'lateAfter', 'lunchFrom', 'lunchTo', 'dutyTo', 'inOpens', 'afterLateAfter', 'outFrom', 'earlyOutBefore', 'repeat'];
/** A suggestion only - the Admin confirms it. Looks at the designation in the Staff Directory. */
export function suggestType(designation) {
  const d = String(designation || '').toLowerCase();
  if (/driver|conductor|attender|peon|helper|cleaner|watchman|security|ayah/.test(d)) return 'driver';
  if (/principal|director|correspondent|chairman|chairperson|trustee|partner|secretary|manager/.test(d)) return 'management';
  if (/teacher|lecturer|tgt|pgt|prt|faculty|pet\b|instructor|coordinator|hod/.test(d)) return 'regular';
  if (/office|clerk|account|admin|receptionist|assistant|librarian|operator|data entry/.test(d)) return 'office';
  return 'regular';
}
/** Built-in types + the school's own, with each one's own timing overrides merged over the school timings. */
export function mergeTypes(store, globalRules) {
  const st = store && typeof store === 'object' ? store : {};
  const ov = st.rules && typeof st.rules === 'object' ? st.rules : {};
  const list = BUILTIN_TYPES.map(t => ({ ...t, custom: false })).concat((Array.isArray(st.custom) ? st.custom : []).filter(t => t && t.id && PATTERNS.includes(t.pattern)).map(t => ({ id: String(t.id), name: String(t.name || 'Custom type').slice(0, 60), pattern: t.pattern, desc: String(t.desc || '').slice(0, 200), custom: true })));
  return list.map(t => { const o = {}; for (const k of TYPE_RULE_KEYS) if (ov[t.id] && /^\d{1,2}:\d{2}$/.test(String(ov[t.id][k] || ''))) o[k] = String(ov[t.id][k]).padStart(5, '0'); return { ...t, overrides: o, rules: cleanRules({ ...(globalRules || {}), ...o }) }; });
}
/** Plain-words summary of a verdict, for the "Test it" box. */
export function verdictWords(v, pattern) {
  if (pattern === 'exempt') return 'Not tracked - nothing is marked for this type.';
  const bits = [];
  bits.push(v.morning && v.afternoon ? 'Present for the full day' : v.morning ? 'Present for the morning' : v.afternoon ? 'Present for the afternoon' : 'Not marked present');
  if (v.late) bits.push('Late');
  for (const f of v.flags || []) bits.push(f);
  if (v.check) bits.push(v.note || 'Office should check the punches');
  return bits.join(' · ');
}
/**
 * punches: Date[] of ONE IST day. opts: { past: the day is over, nowMin: minutes since midnight IST when it is today }.
 * Returns { morning, afternoon, late, check, note, flags, times:{mIn,mOut,aIn,aOut}, count }.
 * Two-session day, teaching/office staff: before lunch = morning; after lunch = afternoon; a lunch-time punch is "went out" when they
 *   came in the morning (a second lunch-time punch means they came back). Odd number of punches => "check" for the office.
 *   Morning In/Out and Afternoon In/Out are worked out from the order of the punches (the device cannot tell in from out).
 * Driver: ONE punch is enough per session (before the lunch break end = morning duty done, after = afternoon duty started).
 * Single-session day (school runs one session, e.g. 15 Mar - 31 May): ONE punch = present for the day (it is the In). A later punch is the Out
 *   but is optional - nothing is flagged when it is missing.
 */
export function dayVerdict(punches, pattern, rules, single, opts) {
  const v = dayVerdictCore(punches, pattern, rules, single, opts);
  // "Settling-in" days (before the Admin's "show Late and flags from" date): presence only - nobody is marked Late, no flags are shown.
  if (opts && opts.learning) { v.late = false; v.flags = []; }
  return v;
}
function dayVerdictCore(punches, pattern, rules, single, opts) {
  const r = cleanRules(rules), lf = toMin(r.lunchFrom), lt = toMin(r.lunchTo), late = toMin(r.lateAfter), end = toMin(r.dutyTo);
  const opens = toMin(r.inOpens), aLate = toMin(r.afterLateAfter), outFrom = toMin(r.outFrom), earlyOut = toMin(r.earlyOutBefore), rep = Math.max(1, toMin(r.repeat));
  const o = opts || {};
  const sorted = (punches || []).map(x => new Date(x)).filter(x => !isNaN(x.getTime())).sort((a, b) => a - b);
  const kept = [];
  const minOf = (t) => { const p = new Date(t.getTime() + 5.5 * 3600e3); return p.getUTCHours() * 60 + p.getUTCMinutes(); };
  // The device's own In/Out button is never used (people press it wrongly). Only the TIME of each punch counts: strays before "In opens"
  // are ignored, and a repeat press within a few minutes of the previous one is not a new punch.
  for (const t of sorted) { if (minOf(t) < opens) continue; if (!kept.length || t - kept[kept.length - 1] > rep * 60 * 1000) kept.push(t); }
  const mins = kept.map(minOf);
  const out = { morning: false, afternoon: false, late: false, check: false, note: '', flags: [], times: { mIn: null, mOut: null, aIn: null, aOut: null }, count: kept.length };
  if (pattern === 'exempt' || !kept.length) return out;
  const over = !!o.past || (typeof o.nowMin === 'number' && o.nowMin >= end);
  if (single) {
    out.morning = true; out.late = mins[0] > late;
    out.times.mIn = kept[0]; out.times.mOut = kept.length > 1 ? kept[kept.length - 1] : null;
    return out;
  }
  if (pattern === 'morning') {   // part-time, morning only (e.g. just the 1st period): any punch = present for the Morning; no afternoon expected
    out.morning = true; out.late = mins[0] > late;
    out.times.mIn = kept[0]; out.times.mOut = kept.length > 1 ? kept[kept.length - 1] : null;
    return out;
  }
  if (pattern === 'afternoon') {   // part-time, afternoon only (e.g. one afternoon period): any punch = present for the Afternoon; never late / early
    out.afternoon = true;
    out.times.aIn = kept[0]; out.times.aOut = kept.length > 1 ? kept[kept.length - 1] : null;
    return out;
  }
  // A "stays" person who really punches the whole round (in, out for lunch, back in, out = 4 or more punches, some of them in the lunch break)
  // is judged like a regular person, so the lunch Out / Afternoon In show instead of being thrown away.
  const staysButPunchesAll = pattern === 'stays' && kept.length >= 4 && mins.some(m => m >= lf && m < lt);
  if (pattern === 'stays' && !staysButPunchesAll) {   // eats lunch at school and often punches only ONCE: one punch before lunch ends = present for the whole day
    // (the Afternoon only counts once lunch is over, so nobody is marked for an afternoon that has not started). A later punch after lunch is the Out.
    const fm = mins[0], came = fm < lt;
    const afternoonStarted = !!o.past || (typeof o.nowMin === 'number' && o.nowMin >= lt);
    out.morning = came; out.afternoon = !came || afternoonStarted;
    out.late = came && fm > late;
    if (came) out.times.mIn = kept[0]; else out.times.aIn = kept[0];
    const lastI = kept.length - 1;
    if (lastI > 0 && mins[lastI] >= lt) out.times.aOut = kept[lastI];   // punches in the lunch break are not an Out (they are not "going out")
    if (o.past || (typeof o.nowMin === 'number' && o.nowMin >= end)) { if (out.times.aOut && mins[lastI] < earlyOut) out.flags.push('Left early'); }
    return out;
  }
  const idx = (f) => kept.map((t, i) => f(mins[i]) ? i : -1).filter(i => i >= 0);
  if (pattern === 'driver') {
    const mi = idx(m => m < lt), ai = idx(m => m >= lt);
    out.morning = mi.length > 0; out.afternoon = ai.length > 0;
    if (mi.length) { out.times.mIn = kept[mi[0]]; if (mi.length > 1) out.times.mOut = kept[mi[mi.length - 1]]; }
    if (ai.length) { out.times.aIn = kept[ai[0]]; if (ai.length > 1) out.times.aOut = kept[ai[ai.length - 1]]; }
    out.late = mi.length > 0 && mins[mi[0]] > late;
    return out;
  }
  const bi = idx(m => m < lf), li = idx(m => m >= lf && m < lt), ai = idx(m => m >= lt);
  out.morning = bi.length > 0;
  out.afternoon = ai.length > 0 || (bi.length ? li.length >= 2 : li.length >= 1);
  out.late = bi.length > 0 && mins[bi[0]] > late;
  let rest = li.concat(ai);   // punches that belong to the afternoon once the morning's out-punch is taken
  let mOutFromLunch = false;
  if (bi.length) {
    out.times.mIn = kept[bi[0]];
    if (li.length) { out.times.mOut = kept[li[0]]; rest = li.slice(1).concat(ai); mOutFromLunch = true; }
    else if (bi.length > 1 && mins[bi[bi.length - 1]] - mins[bi[0]] >= 120) { out.times.mOut = kept[bi[bi.length - 1]]; }   // left before lunch (half day)
    // other extra morning punches are repeat presses (a teacher who punched early and again at duty time) - ignored
    if (!mOutFromLunch && rest.length === 1 && ai.length === 1) { out.times.aOut = kept[rest[0]]; rest = []; }   // stayed through lunch, punched out in the evening
  }
  if (rest.length === 1 && mOutFromLunch && mins[rest[0]] >= outFrom) {
    out.times.aOut = kept[rest[0]];   // went out at lunch, never punched back in, punched out in the evening
    if (over) out.flags.push('Afternoon in not punched');
  } else if (rest.length) { out.times.aIn = kept[rest[0]]; if (rest.length > 1) out.times.aOut = kept[rest[rest.length - 1]]; }
  if (out.times.aIn && !(li.length >= 2) && mins[kept.indexOf(out.times.aIn)] > aLate) out.flags.push('Late back after lunch');
  if (over && out.times.aOut && minOf(out.times.aOut) < earlyOut) out.flags.push('Left early');
  if (kept.length === 1) { out.check = true; out.note = 'Only one punch'; }
  else if (kept.length % 2 === 1) { out.check = true; out.note = 'Odd number of punches'; }
  if (over && out.afternoon && !out.times.aOut) out.flags.push('Evening out not punched');
  if (over && out.morning && !out.afternoon) out.flags.push('No afternoon punch');
  return out;
}

const sha = (crypto, s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

export function installRoutes(app, d) {
  const { sql, addonOn, checkModuleAccess, attendanceIsSingle, crypto, log } = d;
  // Who may do what (Roles & Permissions > Staff > Biometric Sync). Falls back to the old role list when the server gives no checker (tests).
  const can = async (req, action) => d.checkPerm ? !!(await d.checkPerm(req, action)) : (action === 'view' ? true : !!(req.authUser && ['Admin', 'Principal', 'Office Assistant'].includes(req.authUser.role)));
  const need = async (req, res, action) => { if (await can(req, action)) return true; res.status(403).json({ error: 'You do not have permission to do this.' }); return false; };
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS biometric_settings (k VARCHAR(40) PRIMARY KEY, v TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS biometric_users (device_serial VARCHAR(100) NOT NULL, device_user_id VARCHAR(100) NOT NULL, name TEXT, seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (device_serial, device_user_id))`;
    await sql`CREATE TABLE IF NOT EXISTS biometric_manual (punch_id VARCHAR(300) PRIMARY KEY, staff_id VARCHAR(191), note TEXT, added_by VARCHAR(191), added_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    await sql`CREATE TABLE IF NOT EXISTS biometric_ignored (device_user_id VARCHAR(100) PRIMARY KEY, name TEXT, hidden_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    ready = true;
  }
  const getSet = async (k) => { const r = await sql`SELECT v FROM biometric_settings WHERE k = ${k}`; return r.length ? r[0].v : null; };
  const putSet = async (k, v) => { await sql`INSERT INTO biometric_settings (k, v) VALUES (${k}, ${String(v)}) ON DUPLICATE KEY UPDATE v = VALUES(v)`; };
  const closed = (res) => { res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true }); };
  const fail = (res, e, what) => { (log || console.error)(`biometric ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const adminOnly = (req, res) => { if (!req.authUser || req.authUser.role !== 'Admin') { res.status(403).json({ error: 'Only the Admin can do this.' }); return false; } return true; };
  const viewer = async (req, res) => { if (!addonOn(ADDON.id)) { closed(res); return false; } await ensure(); if (d.checkPerm) { if (await can(req, 'view')) return true; res.status(403).json({ error: 'You do not have permission to access this.' }); return false; } return await checkModuleAccess(req, res, ['staff', 'attendance']); };
  const getStore = async () => { try { return JSON.parse((await getSet('types')) || '{}') || {}; } catch (e) { return {}; } };
  const getTypes = async () => mergeTypes(await getStore(), await getRules());
  const staffRows = async () => {
    const types = await getTypes();
    return (await sql`SELECT id, first_name, last_name, status, designation, extra FROM staff`).map(r => {
      let ex = r.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (e) { ex = {}; } } ex = ex || {};
      const ty = types.find(t => t.id === ex.staffType) || null;
      return { id: r.id, name: `${r.first_name || ''} ${r.last_name || ''}`.trim(), active: !r.status || r.status === 'Active', biometricId: ex.biometricId ? String(ex.biometricId) : '', designation: r.designation || '', typeId: ty ? ty.id : '', typeName: ty ? ty.name : '', typeRules: ty ? ty.rules : null, pattern: ty ? ty.pattern : patternFor(ex.dutyPattern, r.designation), patternSet: !!ty || PATTERNS.includes(ex.dutyPattern) };
    });
  };
  async function keyOk(headerValue) {
    const k = String(headerValue || '');
    if (!k) return false;
    if (process.env.BIOMETRIC_API_KEY && k === process.env.BIOMETRIC_API_KEY) return true;
    const h = await getSet('key_hash');
    return !!h && sha(crypto, k) === h;
  }
  async function keyIsSet() { return !!process.env.BIOMETRIC_API_KEY || !!(await getSet('key_hash')); }

  const getRules = async () => { try { return cleanRules(JSON.parse((await getSet('rules')) || '{}')); } catch (e) { return cleanRules({}); } };
  async function dayPunches(staffId, date) {
    const base = new Date(date + 'T00:00:00+05:30').getTime();
    const rows = await sql`SELECT punched_at FROM biometric_punches WHERE staff_id = ${staffId} AND punched_at >= ${new Date(base - 3600e3)} AND punched_at < ${new Date(base + 25 * 3600e3)} ORDER BY punched_at ASC`;
    return rows.map(r => new Date(r.punched_at)).filter(t => istParts(t).date === date);
  }
  const dayOpts = (date, flagsFrom) => { const n = istParts(new Date()); return { past: date < n.date, nowMin: n.date === date ? n.hour * 60 + n.minute : undefined, learning: !!flagsFrom && date < flagsFrom }; };
  // Mark Present for the sessions the day's punches prove. Insert-only: a record the office already made is never changed.
  async function markDay(st, date) {
    const single = !!(await attendanceIsSingle(date));
    // An approved full-day leave (a record with no session) or any record the office made is never touched or doubled up.
    const have = await sql`SELECT session FROM staff_attendance_records WHERE staff_id = ${st.id} AND date = ${date}`;
    if (have.some(h => !h.session)) return 0;
    const v = dayVerdict(await dayPunches(st.id, date), st.pattern, st.typeRules || await getRules(), single, dayOpts(date, await getSet('flags_from')));
    const sessions = [v.morning && 'Morning', v.afternoon && !single && 'Afternoon'].filter(Boolean);
    for (const session of sessions) {
      const status = (session === 'Morning' && v.late) ? 'Late' : 'Present';   // Late still counts as present everywhere
      await sql`INSERT IGNORE INTO staff_attendance_records (id, staff_id, date, session, status) VALUES (${'statt_' + st.id + '_' + date + '_' + session}, ${st.id}, ${date}, ${session}, ${status})`;
    }
    return sessions.length;
  }

  // ---- Is the feature on for the app? (the Staff form and Staff Attendance read this once at boot) ----
  app.get('/api/biometric/status', async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return res.status(200).json({ enabled: false });
      await ensure();
      return res.status(200).json({ enabled: true });
    } catch (e) { return res.status(200).json({ enabled: false }); }
  });

  // ---- Settings (key set? auto-mark? start date?) ----
  app.get('/api/biometric/settings', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const last = await sql`SELECT MAX(punched_at) AS m, COUNT(*) AS c FROM biometric_punches`;
      return res.json({ keySet: await keyIsSet(), autoMark: (await getSet('auto_mark')) === '1', startDate: (await getSet('start_date')) || '', flagsFrom: (await getSet('flags_from')) || '', alertStaff: (await getSet('alert_staff')) === '1', lastPunchAt: last[0].m || null, punchCount: Number(last[0].c) || 0, isAdmin: req.authUser && req.authUser.role === 'Admin', can: { view: true, create: await can(req, 'create'), edit: await can(req, 'edit'), delete: await can(req, 'delete') } });
    } catch (e) { return fail(res, e, 'settings'); }
  });
  app.post('/api/biometric/settings', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!adminOnly(req, res)) return;
      const b = req.body || {};
      if (b.autoMark !== undefined) {
        const start = b.startDate !== undefined ? b.startDate : await getSet('start_date');
        if (b.autoMark && !isYmd(start)) return res.status(400).json({ error: 'Choose the start date first. Attendance is only marked from that day on.' });
        await putSet('auto_mark', b.autoMark ? '1' : '0');
      }
      if (b.alertStaff !== undefined) await putSet('alert_staff', b.alertStaff ? '1' : '0');
      if (b.flagsFrom !== undefined) { if (b.flagsFrom && !isYmd(b.flagsFrom)) return res.status(400).json({ error: 'Invalid date.' }); await putSet('flags_from', b.flagsFrom || ''); }
      if (b.startDate !== undefined) { if (b.startDate && !isYmd(b.startDate)) return res.status(400).json({ error: 'Invalid date.' }); await putSet('start_date', b.startDate || ''); }
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'settings save'); }
  });

  // ---- The connection key: shown once, only its fingerprint is stored ----
  app.post('/api/biometric/key', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!adminOnly(req, res)) return;
      const key = 'bio_' + crypto.randomBytes(18).toString('hex');
      await putSet('key_hash', sha(crypto, key));
      return res.json({ key });
    } catch (e) { return fail(res, e, 'key'); }
  });

  // ---- Recent punches ----
  app.get('/api/biometric/punches', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
      const rows = await sql`SELECT * FROM biometric_punches ORDER BY punched_at DESC LIMIT ${limit}`;
      return res.status(200).json(rows.map(r => ({ id: r.id, deviceSerial: r.device_serial, deviceUserId: r.device_user_id, punchedAt: r.punched_at, staffId: r.staff_id, staffName: r.staff_name, matched: r.matched })));
    } catch (e) { return fail(res, e, 'punches list'); }
  });

  // ---- Timings (lunch break, late time) and each person's duty pattern ----
  app.get('/api/biometric/rules', async (req, res) => {
    try { if (!(await viewer(req, res))) return; return res.json({ rules: await getRules(), defaults: DEFAULT_RULES }); } catch (e) { return fail(res, e, 'rules'); }
  });
  app.post('/api/biometric/rules', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!adminOnly(req, res)) return;
      const r = cleanRules(req.body && req.body.rules);
      if (toMin(r.lunchFrom) >= toMin(r.lunchTo)) return res.status(400).json({ error: 'The lunch break must end after it starts.' });
      await putSet('rules', JSON.stringify(r));
      return res.json({ ok: true, rules: r });
    } catch (e) { return fail(res, e, 'rules save'); }
  });
  app.post('/api/biometric/pattern', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'edit'))) return;
      const staffId = String((req.body && req.body.staffId) || '').trim(), pattern = String((req.body && req.body.pattern) || '');
      if (!staffId || !PATTERNS.includes(pattern)) return res.status(400).json({ error: 'Choose the staff member and the duty pattern.' });
      if (!(await staffRows()).some(s => s.id === staffId)) return res.status(404).json({ error: 'Staff member not found.' });
      await sql`UPDATE staff SET extra = JSON_REMOVE(JSON_SET(COALESCE(extra, JSON_OBJECT()), '$.dutyPattern', ${pattern}), '$.staffType') WHERE id = ${staffId}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'pattern'); }
  });


  // ---- Staff Types: ready-made groups. Each has a duty pattern and (optionally) its own timings; the Admin assigns people to them ----
  const typeLog = async (req, text) => { let l = []; try { l = JSON.parse((await getSet('types_log')) || '[]'); } catch (e) { l = []; } l.unshift({ at: new Date().toISOString(), by: (req.authUser && (req.authUser.name || req.authUser.username)) || '', text }); await putSet('types_log', JSON.stringify(l.slice(0, 100))); };
  app.get('/api/biometric/types', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const types = await getTypes(), staff = (await staffRows()).filter(s => s.active);
      let log = []; try { log = JSON.parse((await getSet('types_log')) || '[]').slice(0, 30); } catch (e) { log = []; }
      return res.json({
        types: types.map(t => ({ ...t, count: staff.filter(s => s.typeId === t.id).length })),
        people: staff.map(s => ({ id: s.id, name: s.name, designation: s.designation, typeId: s.typeId, suggested: suggestType(s.designation), linked: !!s.biometricId })),
        notSet: staff.filter(s => !s.typeId).length, log, defaults: DEFAULT_RULES, isAdmin: !!(req.authUser && req.authUser.role === 'Admin'),
      });
    } catch (e) { return fail(res, e, 'types'); }
  });
  app.post('/api/biometric/types/save', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!adminOnly(req, res)) return;
      const b = req.body || {}, store = await getStore(); store.rules = store.rules || {}; store.custom = Array.isArray(store.custom) ? store.custom : [];
      const types = await getTypes();
      let id = String(b.id || '');
      if (!id) {   // a new type = a copy of an existing one
        const from = types.find(t => t.id === String(b.copyFrom || ''));
        const name = String(b.name || '').trim().slice(0, 60);
        if (!from || !name) return res.status(400).json({ error: 'Give the new type a name and choose which type to copy.' });
        if (types.some(t => t.name.toLowerCase() === name.toLowerCase())) return res.status(400).json({ error: 'A type with this name already exists.' });
        id = 'c_' + Date.now().toString(36);
        store.custom.push({ id, name, pattern: from.pattern, desc: String(b.desc || from.desc || '').slice(0, 200) });
        store.rules[id] = { ...from.overrides };
        await putSet('types', JSON.stringify(store)); await typeLog(req, `Added type "${name}" (copy of "${from.name}")`);
        return res.json({ ok: true, id });
      }
      const t = types.find(x => x.id === id);
      if (!t) return res.status(404).json({ error: 'Type not found.' });
      if (b.rules && typeof b.rules === 'object') {
        const merged = cleanRules({ ...(await getRules()), ...b.rules });
        if (toMin(merged.lunchFrom) >= toMin(merged.lunchTo)) return res.status(400).json({ error: 'The lunch break must end after it starts.' });
        const o = {}, g = await getRules();
        for (const k of TYPE_RULE_KEYS) if (b.rules[k] && /^\d{1,2}:\d{2}$/.test(String(b.rules[k])) && merged[k] !== g[k]) o[k] = merged[k];   // only what differs from the school timings is stored
        store.rules[id] = o;
      }
      if (t.custom) { const c = store.custom.find(x => x.id === id); if (c) { if (b.name) c.name = String(b.name).trim().slice(0, 60) || c.name; if (typeof b.desc === 'string') c.desc = b.desc.slice(0, 200); } }
      await putSet('types', JSON.stringify(store)); await typeLog(req, `Changed timings/details of "${t.name}"`);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'types save'); }
  });
  app.post('/api/biometric/types/delete', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!adminOnly(req, res)) return;
      const id = String((req.body && req.body.id) || ''), store = await getStore();
      const t = (store.custom || []).find(x => x.id === id);
      if (!t) return res.status(400).json({ error: 'Only types you added can be deleted.' });
      if ((await staffRows()).some(s => s.typeId === id)) return res.status(400).json({ error: 'Move the people in this type to another type first.' });
      store.custom = store.custom.filter(x => x.id !== id); if (store.rules) delete store.rules[id];
      await putSet('types', JSON.stringify(store)); await typeLog(req, `Deleted type "${t.name}"`);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'types delete'); }
  });
  app.post('/api/biometric/types/assign', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!adminOnly(req, res)) return;
      const list = Array.isArray(req.body && req.body.assignments) ? req.body.assignments.slice(0, 500) : [];
      const types = await getTypes(), staff = await staffRows(); let n = 0; const names = new Set();
      for (const a of list) {
        const t = types.find(x => x.id === String(a && a.typeId || '')), s = staff.find(x => x.id === String(a && a.staffId || ''));
        if (!t || !s || (s.typeId === t.id)) continue;
        await sql`UPDATE staff SET extra = JSON_SET(COALESCE(extra, JSON_OBJECT()), '$.staffType', ${t.id}, '$.dutyPattern', ${t.pattern}) WHERE id = ${s.id}`;
        n++; names.add(`${s.name} -> ${t.name}`);
      }
      if (n) await typeLog(req, `Set type for ${n} ${n === 1 ? 'person' : 'people'}: ${Array.from(names).slice(0, 6).join('; ')}${names.size > 6 ? '; ...' : ''}`);
      return res.json({ ok: true, changed: n });
    } catch (e) { return fail(res, e, 'types assign'); }
  });
  // "Test it": type the punch times, see what would happen. Nothing is saved.
  app.post('/api/biometric/types/test', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const b = req.body || {}, t = (await getTypes()).find(x => x.id === String(b.typeId || ''));
      if (!t) return res.status(404).json({ error: 'Choose a type.' });
      const times = (Array.isArray(b.times) ? b.times : String(b.times || '').split(/[\s,;]+/)).map(x => String(x).trim()).filter(x => /^\d{1,2}:\d{2}$/.test(x)).slice(0, 12);
      if (!times.length) return res.json({ result: 'No punches - not marked present.', verdict: null });
      const punches = times.map(x => new Date(`2026-01-05T${x.padStart(5, '0')}:00+05:30`));
      const v = dayVerdict(punches, t.pattern, t.rules, false, { past: true });
      return res.json({ result: verdictWords(v, t.pattern), verdict: v, type: t.name });
    } catch (e) { return fail(res, e, 'types test'); }
  });

  // ---- One day at a glance: first punch (In), last punch (Out), hours and every punch time, per staff member ----
  app.get('/api/biometric/daily', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const today = istParts(new Date()).date;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : today;
      const base = new Date(date + 'T00:00:00+05:30').getTime();
      const from = new Date(base - 3600e3), to = new Date(base + 25 * 3600e3);
      const rows = await sql`SELECT p.id, p.device_user_id, p.punched_at, p.staff_id, m.note AS manual_note, (m.punch_id IS NOT NULL) AS is_manual FROM biometric_punches p LEFT JOIN biometric_manual m ON m.punch_id = p.id WHERE p.punched_at >= ${from} AND p.punched_at < ${to} ORDER BY p.punched_at ASC`;
      const manualBy = new Map();
      const staff = (await staffRows()).filter(s => s.active);
      const byStaff = new Map(); const unknown = new Map();
      for (const r of rows) {
        const t = new Date(r.punched_at);
        if (istParts(t).date !== date) continue;
        const target = r.staff_id ? byStaff : unknown; const k = r.staff_id || String(r.device_user_id);
        if (!target.has(k)) target.set(k, []);
        target.get(k).push(t.toISOString());
        if (r.staff_id && Number(r.is_manual)) { if (!manualBy.has(k)) manualBy.set(k, []); manualBy.get(k).push({ id: r.id, at: t.toISOString(), note: r.manual_note || '' }); }
      }
      const rules = await getRules(); const single = !!(await attendanceIsSingle(date)); const dOpts = dayOpts(date, await getSet('flags_from'));
      const dutyBy = new Map(); for (const r of await sql`SELECT staff_id, session, duty_note FROM staff_attendance_records WHERE date = ${date} AND duty_note IS NOT NULL AND duty_note <> ''`) { const k = r.staff_id; dutyBy.set(k, (dutyBy.get(k) ? dutyBy.get(k) + '; ' : '') + String(r.duty_note) + (r.session ? ' (' + r.session + ')' : '')); }
      const list = staff.map(s => { const p = byStaff.get(s.id) || []; const v = dayVerdict(p, s.pattern, s.typeRules || rules, single, dOpts); return { staffId: s.id, name: s.name, linked: !!s.biometricId, pattern: s.pattern, typeName: s.typeName, punches: p, firstIn: p[0] || null, lastOut: p.length > 1 ? p[p.length - 1] : null, count: p.length, manual: manualBy.get(s.id) || [], morning: v.morning, afternoon: v.afternoon, late: v.late, check: v.check, note: v.note, flags: v.flags, times: v.times, onDuty: dutyBy.get(s.id) || '' }; });
      return res.json({ date, today, single, rules, staff: list, unmatchedPunches: Array.from(unknown.entries()).map(([id, p]) => ({ deviceUserId: id, punches: p })) });
    } catch (e) { return fail(res, e, 'daily'); }
  });

  // ---- Device users not yet linked to a staff member, with suggested matches ----
  app.get('/api/biometric/unmapped', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const staff = (await staffRows()).filter(s => s.active || s.biometricId);
      const mapped = new Set(staff.map(s => s.biometricId).filter(Boolean));
      const users = await sql`SELECT device_user_id, MAX(name) AS name, MAX(device_serial) AS serial FROM biometric_users GROUP BY device_user_id`;
      const ign = new Set((await sql`SELECT device_user_id FROM biometric_ignored`).map(r => String(r.device_user_id)));
      const un = users.filter(u => !mapped.has(String(u.device_user_id)) && !ign.has(String(u.device_user_id))).map(u => ({ deviceUserId: String(u.device_user_id), name: u.name || '', deviceSerial: u.serial }));
      const out = suggest(un, staff.filter(s => s.active));
      const devName = new Map(users.map(u => [String(u.device_user_id), u.name || '']));
      const matched = staff.filter(s => s.biometricId).map(s => ({ staffId: s.id, staffName: s.name, pattern: s.pattern, typeId: s.typeId, deviceUserId: String(s.biometricId), deviceName: devName.get(String(s.biometricId)) || '' }));
      return res.json({ unmapped: out, hidden: ign.size, matched, staff: staff.filter(s => s.active).map(s => ({ id: s.id, name: s.name, biometricId: s.biometricId })) });
    } catch (e) { return fail(res, e, 'unmapped'); }
  });

  // ---- Link a device user to a staff member (the office clicks "Match") ----
  app.post('/api/biometric/map', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'edit'))) return;
      const deviceUserId = String((req.body && req.body.deviceUserId) || '').trim();
      const staffId = String((req.body && req.body.staffId) || '').trim();
      if (!deviceUserId || !staffId) return res.status(400).json({ error: 'Choose the device user and the staff member.' });
      const all = await staffRows();
      const st = all.find(s => s.id === staffId);
      if (!st) return res.status(404).json({ error: 'Staff member not found.' });
      if (all.some(s => s.id !== staffId && s.biometricId === deviceUserId)) return res.status(409).json({ error: 'That device ID is already linked to another staff member.' });
      await sql`UPDATE staff SET extra = JSON_SET(COALESCE(extra, JSON_OBJECT()), '$.biometricId', ${deviceUserId}) WHERE id = ${staffId}`;
      await sql`UPDATE biometric_punches SET staff_id = ${staffId}, staff_name = ${st.name}, matched = true WHERE device_user_id = ${deviceUserId} AND (staff_id IS NULL OR matched = false)`;
      let marked = 0;
      if ((await getSet('auto_mark')) === '1') {
        const start = await getSet('start_date');
        const ps = await sql`SELECT punched_at FROM biometric_punches WHERE staff_id = ${staffId}`;
        const days = new Set();
        for (const p of ps) { const t = new Date(p.punched_at); if (punchCountsForAttendance(t, start)) days.add(istParts(t).date); }
        for (const day of days) marked += await markDay(st, day);
      }
      return res.json({ ok: true, marked });
    } catch (e) { return fail(res, e, 'map'); }
  });

  // ---- A punch the office adds by hand (fingerprint not read, e.g. mehandi on the finger). Kept apart from device punches and removable. ----
  const manualRoles = ['Admin', 'Principal', 'Office Assistant'];
  app.post('/api/biometric/manual', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'create'))) return;
      const b = req.body || {};
      const staffId = String(b.staffId || '').trim(), date = String(b.date || ''), time = String(b.time || ''), note = String(b.note || '').trim().slice(0, 200);
      if (!staffId || !isYmd(date) || !/^\d{1,2}:\d{2}$/.test(time)) return res.status(400).json({ error: 'Choose the staff member, the date and the time.' });
      if (!note) return res.status(400).json({ error: 'Write a short reason (for example: fingerprint not read).' });
      const st = (await staffRows()).find(x => x.id === staffId);
      if (!st) return res.status(404).json({ error: 'Staff member not found.' });
      const at = new Date(date + 'T' + time.padStart(5, '0') + ':00+05:30');
      if (isNaN(at.getTime())) return res.status(400).json({ error: 'Invalid time.' });
      if (at.getTime() > Date.now() + 5 * 60 * 1000) return res.status(400).json({ error: 'That time is in the future.' });
      const pid = 'biom_manual_' + staffId + '_' + at.toISOString();
      await sql`INSERT IGNORE INTO biometric_punches (id, device_serial, device_user_id, punched_at, staff_id, staff_name, matched) VALUES (${pid}, 'manual', ${st.biometricId || 'manual'}, ${at.toISOString()}, ${st.id}, ${st.name}, true)`;
      await sql`INSERT IGNORE INTO biometric_manual (punch_id, staff_id, note, added_by) VALUES (${pid}, ${st.id}, ${note}, ${String(req.authUser.username || req.authUser.name || req.authUser.id || '')})`;
      let marked = 0;
      if ((await getSet('auto_mark')) === '1' && punchCountsForAttendance(at, await getSet('start_date'))) marked = await markDay(st, date);
      return res.json({ ok: true, marked });
    } catch (e) { return fail(res, e, 'manual add'); }
  });
  app.post('/api/biometric/manual/remove', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'delete'))) return;
      const pid = String((req.body && req.body.punchId) || '');
      const m = await sql`SELECT punch_id FROM biometric_manual WHERE punch_id = ${pid}`;
      if (!m.length) return res.status(404).json({ error: 'Only punches added by hand can be removed.' });
      await sql`DELETE FROM biometric_punches WHERE id = ${pid}`;
      await sql`DELETE FROM biometric_manual WHERE punch_id = ${pid}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'manual remove'); }
  });

  // ---- Hide device users the school does not need (old/test entries). Nothing is deleted from the device. ----
  app.post('/api/biometric/ignore', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'edit'))) return;
      const b = req.body || {};
      const ids = Array.isArray(b.deviceUserIds) ? b.deviceUserIds.map(x => String(x).trim()).filter(Boolean).slice(0, 2000) : [];
      let n = 0;
      for (const id of ids) {
        if ((await staffRows()).some(s => s.biometricId === id)) continue;  // a matched person is never hidden
        const nm = await sql`SELECT MAX(name) AS n FROM biometric_users WHERE device_user_id = ${id}`;
        await sql`INSERT IGNORE INTO biometric_ignored (device_user_id, name) VALUES (${id}, ${(nm[0] && nm[0].n) || ''})`; n++;
      }
      return res.json({ ok: true, hidden: n });
    } catch (e) { return fail(res, e, 'ignore'); }
  });
  app.post('/api/biometric/unignore', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'edit'))) return;
      await sql`DELETE FROM biometric_ignored`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'unignore'); }
  });

  // ---- Undo a link made by mistake: the staff member goes back to "not matched" and can be matched again ----
  app.post('/api/biometric/unmap', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      if (!(await need(req, res, 'edit'))) return;
      const staffId = String((req.body && req.body.staffId) || '').trim();
      if (!staffId) return res.status(400).json({ error: 'Choose the staff member.' });
      const st = (await staffRows()).find(s => s.id === staffId);
      if (!st) return res.status(404).json({ error: 'Staff member not found.' });
      await sql`UPDATE staff SET extra = JSON_REMOVE(COALESCE(extra, JSON_OBJECT()), '$.biometricId') WHERE id = ${staffId}`;
      await sql`UPDATE biometric_punches SET staff_id = NULL, staff_name = NULL, matched = false WHERE staff_id = ${staffId}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'unmap'); }
  });

  // ---- The bridge: users on the device (names), machine-to-machine with the connection key ----
  app.post('/api/biometric/users', async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return closed(res);
      await ensure();
      if (!(await keyOk(req.headers['x-biometric-api-key']))) return res.status(401).json({ error: 'Invalid or missing biometric API key.' });
      const serial = String((req.body && req.body.deviceSerial) || 'unknown').slice(0, 100);
      const users = Array.isArray(req.body && req.body.users) ? req.body.users.slice(0, 5000) : [];
      let n = 0;
      for (const u of users) {
        const id = u && u.deviceUserId !== undefined && u.deviceUserId !== null ? String(u.deviceUserId).trim().slice(0, 100) : '';
        if (!id) continue;
        await sql`INSERT INTO biometric_users (device_serial, device_user_id, name, seen_at) VALUES (${serial}, ${id}, ${String(u.name || '').slice(0, 200)}, NOW()) ON DUPLICATE KEY UPDATE name = VALUES(name), seen_at = NOW()`;
        n++;
      }
      return res.json({ ok: true, received: n });
    } catch (e) { return fail(res, e, 'users ingest'); }
  });

  // Phone alert to the teacher's own login for a fresh punch ("Punch recorded 9:02 AM - Morning In"). Off unless the Admin turns it on;
  // only for punches from the last 20 minutes (a catch-up after an outage never floods phones); once per punch; never blocks the ingest.
  async function alertTeacher(st, punchedAt, punchId) {
    try {
      if (!d.sendPush || !d.staffUserId || st.pattern === 'exempt') return;
      if (Date.now() - punchedAt.getTime() > 20 * 60 * 1000 || punchedAt.getTime() - Date.now() > 5 * 60 * 1000) return;
      if ((await getSet('alert_staff')) !== '1') return;
      const uid = await d.staffUserId(st.id); if (!uid) return;
      if (d.once && !(await d.once('u:' + uid, 'bio_punch', punchId))) return;
      const date = istParts(punchedAt).date, single = !!(await attendanceIsSingle(date));
      const v = dayVerdict(await dayPunches(st.id, date), st.pattern, st.typeRules || await getRules(), single, dayOpts(date, await getSet('flags_from')));
      const same = (x) => !!x && Math.abs(new Date(x).getTime() - punchedAt.getTime()) < 1000;
      const T = v.times || {};
      const label = same(T.mIn) ? (single ? 'In' : 'Morning In') : same(T.mOut) ? (single ? 'Out' : 'Morning Out') : same(T.aIn) ? 'Afternoon In' : same(T.aOut) ? 'Afternoon Out' : '';
      const hm = new Date(punchedAt.getTime() + 5.5 * 3600e3), h = hm.getUTCHours(), m = String(hm.getUTCMinutes()).padStart(2, '0');
      const time = `${((h + 11) % 12) + 1}:${m} ${h < 12 ? 'AM' : 'PM'}`;
      const lateNote = same(T.mIn) && v.late ? ` You are marked Late (after ${cleanRules(st.typeRules || await getRules()).lateAfter}).` : '';
      await d.sendPush(uid, { title: 'Attendance punch', body: `Punch recorded at ${time}${label ? ' — ' + label : ''}.${lateNote}`, tag: 'bio-punch', url: '/?view=myday' });
    } catch (e) { (log || console.error)('biometric teacher alert error:', e && e.message); }
  }

  // ---- The bridge: punches ----
  app.post('/api/biometric/punches', async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return closed(res);
      await ensure();
      if (!(await keyOk(req.headers['x-biometric-api-key']))) return res.status(401).json({ error: 'Invalid or missing biometric API key.' });
      const deviceSerial = String((req.body && req.body.deviceSerial) || 'unknown').slice(0, 100);
      const punches = Array.isArray(req.body && req.body.punches) ? req.body.punches.slice(0, 2000) : [];
      const auto = (await getSet('auto_mark')) === '1';
      const start = await getSet('start_date');
      const staff = await staffRows();
      const byDev = new Map(staff.filter(s => s.biometricId).map(s => [s.biometricId, s]));
      let matchedCount = 0, marked = 0, skipped = 0;
      const touched = new Map(), toAlert = [];
      for (const p of punches) {
        const deviceUserId = p && p.deviceUserId !== undefined && p.deviceUserId !== null ? String(p.deviceUserId).trim() : '';
        const punchedAt = p && p.timestamp ? new Date(p.timestamp) : null;
        if (!deviceUserId || !punchedAt || isNaN(punchedAt.getTime())) { skipped++; continue; }
        const st = byDev.get(deviceUserId) || null;
        if (st) matchedCount++;
        const punchId = 'biop_' + deviceSerial + '_' + deviceUserId + '_' + punchedAt.toISOString();
        await sql`INSERT IGNORE INTO biometric_punches (id, device_serial, device_user_id, punched_at, staff_id, staff_name, matched) VALUES (${punchId}, ${deviceSerial}, ${deviceUserId}, ${punchedAt.toISOString()}, ${st ? st.id : null}, ${st ? st.name : null}, ${!!st})`;
        if (st) toAlert.push([st, punchedAt, punchId]);
        if (st && auto && punchCountsForAttendance(punchedAt, start)) touched.set(st.id + '|' + istParts(punchedAt).date, [st, istParts(punchedAt).date]);
      }
      for (const [st, day] of touched.values()) marked += await markDay(st, day);
      for (const [st, at, id] of toAlert) await alertTeacher(st, at, id);
      return res.status(200).json({ ok: true, received: punches.length, matched: matchedCount, unmatched: punches.length - matchedCount - skipped, skipped, marked });
    } catch (e) { return fail(res, e, 'ingest'); }
  });
}
