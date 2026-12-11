/* Admissions & Retention add-on (optional, plan-gated): enquiry tracker, reasons for leaving, parent referrals,
   "may leave" calls, school strength and a parent feedback survey.

   Why it is an add-on
   - Not every school wants it, and it must never change the standard admissions or enquiry records. It keeps its own side
     tables and only mirrors the enquiry STATUS (New / Contacted / Converted / Declined) into the standard enquiry list, so
     every existing screen (Smart Insights, dashboard card, Website > Enquiries) keeps working.
   - Money: the add-on never moves money. A referral reward is only a record that Admin approves and then applies through the
     normal Concession Center; the add-on stores the amount and the reference so the two can be matched.
   - Parent survey is anonymous in the same way as the teacher feedback: one table only remembers THAT a login has answered, the
     answers table has no login and no time. Results show only when enough parents have answered.
   The screens are public/modules/94b-admissions-retention-ui.js. The decisions are plain functions below (unit-tested). */

export const ADDON = {
  id: 'retention',
  moduleKey: 'adm_retention',
  kvKeys: [],
  scripts: ['94b-admissions-retention-ui.js'],
};

export const STAGES = ['New', 'Contacted', 'Visited', 'Interaction', 'Offered', 'Admitted', 'Lost'];
export const OPEN_STAGES = ['New', 'Contacted', 'Visited', 'Interaction', 'Offered'];
export const SOURCES = ['Website', 'Phone call', 'Walk-in', 'Referral by parent', 'WhatsApp / Social media', 'Banner / Pamphlet', 'Event / Camp', 'Other'];
export const LOST_REASONS = ['Fee is too high', 'Chose another school', 'Too far / no transport', 'Class not available', 'No response from parent', 'Other'];
export const LEAVING_REASONS = ['Fee / cost', 'Moved to another place', 'Chose another school', 'Not happy with studies', 'Not happy with teachers or management', 'Transport problem', 'Health or family reason', 'Safety or discipline concern', 'Other'];
export const CALL_OUTCOMES = ['Will stay', 'Not sure', 'May leave', 'Left', 'No answer'];
export const REWARD_STATUS = ['Pending', 'Approved', 'Applied', 'Rejected'];
export const SURVEY_QUESTIONS = [
  { k: 'teaching', en: 'Quality of teaching and learning', te: 'బోధన మరియు అభ్యాస నాణ్యత' },
  { k: 'safety', en: 'Safety and care of my child', te: 'నా పిల్లల భద్రత మరియు సంరక్షణ' },
  { k: 'comm', en: 'Communication from the school (updates, replies)', te: 'పాఠశాల నుండి సమాచారం' },
  { k: 'clean', en: 'Cleanliness and facilities', te: 'పరిశుభ్రత మరియు సౌకర్యాలు' },
  { k: 'transport', en: 'Transport (if used)', te: 'రవాణా' },
  { k: 'fees', en: 'Value for the fees we pay', te: 'చెల్లించే ఫీజుకు తగిన విలువ' },
  { k: 'activities', en: 'Sports, arts and activities', te: 'క్రీడలు, కళలు, కార్యక్రమాలు' },
  { k: 'recommend', en: 'I would recommend this school to a friend', te: 'ఈ పాఠశాలను స్నేహితునికి సిఫార్సు చేస్తాను' },
];
export const ANSWER_WORDS = { 1: 'Poor', 2: 'Fair', 3: 'Good', 4: 'Excellent' };
export const MANAGERS = ['Admin', 'Principal'];
const DEFAULT_ROLE = { Principal: ['view', 'create', 'edit'], 'Office Assistant': ['view', 'create'] };

export const DEFAULT_SETTINGS = { followUpHours: 24, term: 'Term 1', surveyOpen: false, minResponses: 10, rewardMax: 5000, capacity: {}, lastYear: {} };

/* ---------- permissions ---------- */
/** Does `role` hold `action` on `key`? A saved choice wins, otherwise the built-in default (Admin all, Principal view/create/edit). */
export function can(role, override, key, action, defaults) {
  if (role === 'Admin') return true;
  const o = override && override[key];
  if (o && o[action] !== undefined) return !!o[action];
  return ((defaults || DEFAULT_ROLE)[role] || []).includes(action);
}

/* ---------- small helpers ---------- */
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(String(s) + 'T00:00:00Z'));
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
const dayNo = (iso) => Math.floor(Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') / 86400000);

/** School year label for a date: June starts a new year, so 2026-12-11 is "2026-27" and 2027-03-01 is also "2026-27". */
export function yearLabel(today) {
  const y = Number(String(today).slice(0, 4)), m = Number(String(today).slice(5, 7));
  const s = m >= 6 ? y : y - 1;
  return `${s}-${String((s + 1) % 100).padStart(2, '0')}`;
}
export function yearStartOf(today) {
  const y = Number(String(today).slice(0, 4)), m = Number(String(today).slice(5, 7));
  return `${m >= 6 ? y : y - 1}-06-01`;
}
export function previousYearLabel(label) {
  const s = Number(String(label).slice(0, 4)) - 1;
  return `${s}-${String((s + 1) % 100).padStart(2, '0')}`;
}

export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
  const map = (o) => { const out = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 60).forEach(k => { const n = Number(o[k]); if (Number.isFinite(n) && n >= 0 && n <= 5000) out[clip(k, 40)] = Math.round(n); }); return out; };
  return {
    followUpHours: num(r.followUpHours, 1, 168, DEFAULT_SETTINGS.followUpHours),
    term: clip(r.term, 40) || DEFAULT_SETTINGS.term,
    surveyOpen: !!r.surveyOpen,
    minResponses: num(r.minResponses, 5, 50, DEFAULT_SETTINGS.minResponses),
    rewardMax: num(r.rewardMax, 0, 100000, DEFAULT_SETTINGS.rewardMax),
    capacity: map(r.capacity),
    lastYear: map(r.lastYear),
  };
}

/* ---------- enquiry tracker ---------- */
/** The tracker stage for an enquiry that has no tracker row yet comes from the standard status. */
export function stageFromStatus(status) {
  const s = String(status || 'New');
  if (s === 'Converted') return 'Admitted';
  if (s === 'Declined') return 'Lost';
  if (s === 'Contacted') return 'Contacted';
  return 'New';
}
/** The standard enquiry status that mirrors a tracker stage (so every older screen stays right). */
export function statusFromStage(stage) {
  if (stage === 'Admitted') return 'Converted';
  if (stage === 'Lost') return 'Declined';
  if (stage === 'New') return 'New';
  return 'Contacted';
}
/** Is an open enquiry late? New and unanswered for longer than the agreed hours, or a promised follow-up date that has passed. */
export function enquiryLate(e, nowMs, hours, today) {
  if (!OPEN_STAGES.includes(e.stage)) return { late: false, why: '' };
  if (e.nextFollowUp && e.nextFollowUp < today) return { late: true, why: 'Follow-up date passed' };
  if (e.stage === 'New') {
    const t = Date.parse(String(e.createdAt || '').replace(' ', 'T') + (String(e.createdAt || '').endsWith('Z') ? '' : 'Z'));
    if (Number.isFinite(t) && nowMs - t > hours * 3600000) return { late: true, why: `Not answered for more than ${hours} hours` };
  }
  return { late: false, why: '' };
}
export function validateTrack(b, today) {
  const x = b && typeof b === 'object' ? b : {};
  const out = {};
  if (x.stage !== undefined) {
    if (!STAGES.includes(x.stage)) return { error: 'Choose a valid stage.' };
    if (x.stage === 'Admitted') return { error: 'To mark a child as admitted, link the admitted student (Link student).' };
    out.stage = x.stage;
  }
  if (x.source !== undefined) { if (x.source !== '' && !SOURCES.includes(x.source)) return { error: 'Choose a valid source.' }; out.source = x.source; }
  if (x.owner !== undefined) out.owner = clip(x.owner, 120);
  if (x.nextFollowUp !== undefined) {
    if (x.nextFollowUp !== '' && !isIso(x.nextFollowUp)) return { error: 'The follow-up date is not valid.' };
    if (x.nextFollowUp && x.nextFollowUp < today && x.stage !== 'Lost') return { error: 'The follow-up date cannot be in the past.' };
    out.nextFollowUp = x.nextFollowUp;
  }
  if (x.stage === 'Lost') {
    if (!LOST_REASONS.includes(x.lostReason)) return { error: 'Choose why this enquiry was lost.' };
    out.lostReason = x.lostReason;
  } else if (x.lostReason !== undefined) out.lostReason = '';
  if (x.referralCode !== undefined) {
    const c = clip(x.referralCode, 20).toUpperCase();
    if (c && !/^REF-[A-Z0-9]{5,10}$/.test(c)) return { error: 'That referral code does not look right.' };
    out.referralCode = c;
  }
  out.note = clip(x.note, 400);
  return { ok: out };
}
export function validateNewEnquiry(b) {
  const x = b && typeof b === 'object' ? b : {};
  const parent = clip(x.parentName, 120), phone = clip(x.parentPhone, 20).replace(/[^0-9+ ]/g, ''), kid = clip(x.studentName, 120), grade = clip(x.applyingGrade, 40);
  if (!parent) return { error: "Enter the parent's name." };
  if (phone.replace(/\D/g, '').length < 10) return { error: 'Enter a phone number with at least 10 digits.' };
  if (!kid) return { error: "Enter the child's name." };
  if (!SOURCES.includes(x.source)) return { error: 'Choose how they came to us (source).' };
  return { ok: { parentName: parent, parentPhone: phone, studentName: kid, applyingGrade: grade, notes: clip(x.notes, 500), source: x.source } };
}
/** Funnel numbers: each open or closed enquiry counted once, plus how fast the school first replied. */
export function funnel(rows) {
  const count = (st) => rows.filter(r => r.stage === st).length;
  const by = (key, list) => { const m = {}; rows.forEach(r => { const k = r[key] || (key === 'source' ? 'Not recorded' : 'Not recorded'); (m[k] = m[k] || { total: 0, admitted: 0, lost: 0 }); m[k].total++; if (r.stage === 'Admitted') m[k].admitted++; if (r.stage === 'Lost') m[k].lost++; }); return m; };
  const lost = {}; rows.filter(r => r.stage === 'Lost').forEach(r => { const k = r.lostReason || 'Not recorded'; lost[k] = (lost[k] || 0) + 1; });
  const hrs = rows.map(r => r.firstReplyHours).filter(h => Number.isFinite(h)).sort((a, b) => a - b);
  const median = hrs.length ? hrs[Math.floor(hrs.length / 2)] : null;
  const total = rows.length, admitted = count('Admitted');
  return {
    total, byStage: Object.fromEntries(STAGES.map(s => [s, count(s)])), admitted, open: rows.filter(r => OPEN_STAGES.includes(r.stage)).length,
    conversionPct: total ? Math.round((admitted / total) * 1000) / 10 : 0,
    bySource: by('source'), byGrade: by('applyingGrade'), lostReasons: lost, medianFirstReplyHours: median,
  };
}

/* ---------- reasons for leaving and "may leave" calls ---------- */
export function validateLeaving(b, today) {
  const x = b && typeof b === 'object' ? b : {};
  if (!x.studentId) return { error: 'Choose the student.' };
  if (!LEAVING_REASONS.includes(x.reason)) return { error: 'Choose the main reason for leaving.' };
  if (x.reason === 'Other' && clip(x.detail, 300).length < 5) return { error: 'Please write a few words about the reason.' };
  const leftOn = x.leftOn ? String(x.leftOn).slice(0, 10) : today;
  if (!isIso(leftOn) || leftOn > today) return { error: 'The leaving date is not valid.' };
  return { ok: { studentId: String(x.studentId), reason: x.reason, detail: clip(x.detail, 300), leftOn } };
}
export function validateCall(b, today) {
  const x = b && typeof b === 'object' ? b : {};
  if (!x.studentId) return { error: 'Choose the student.' };
  if (!CALL_OUTCOMES.includes(x.outcome)) return { error: 'Choose the result of the call.' };
  if (['May leave', 'Not sure'].includes(x.outcome) && clip(x.note, 300).length < 5) return { error: 'Write what the parent said (a few words).' };
  if (x.followUp && (!isIso(x.followUp) || x.followUp < today)) return { error: 'The next call date is not valid.' };
  return { ok: { studentId: String(x.studentId), outcome: x.outcome, note: clip(x.note, 300), followUp: x.followUp || '' } };
}

/* ---------- referrals ---------- */
export function referralCodeFor(studentId, salt) {
  let h = 2166136261;
  const s = `${studentId}|${salt || ''}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '', n = h;
  for (let i = 0; i < 6; i++) { out += A[n % A.length]; n = Math.floor(n / A.length) || (h ^ (i * 7919)) >>> 0; }
  return 'REF-' + out;
}
/** May this reward move to the next step? Pure rules so the server and tests agree. */
export function rewardStep(reward, action, input, set) {
  const st = reward.status;
  if (action === 'approve') return st === 'Pending' ? { ok: { status: 'Approved' } } : { error: 'Only a pending reward can be approved.' };
  if (action === 'reject') {
    if (st !== 'Pending' && st !== 'Approved') return { error: 'This reward is already closed.' };
    if (clip(input && input.note, 300).length < 5) return { error: 'Write the reason for rejecting.' };
    return { ok: { status: 'Rejected', note: clip(input.note, 300) } };
  }
  if (action === 'apply') {
    if (st !== 'Approved') return { error: 'Approve the reward before applying it.' };
    const amt = Number(input && input.amount), ref = clip(input && input.reference, 60);
    if (!Number.isFinite(amt) || amt <= 0) return { error: 'Enter the discount amount that was given.' };
    if (amt > set.rewardMax) return { error: `The discount cannot be more than ${set.rewardMax} (the limit in Settings).` };
    if (ref.length < 3) return { error: 'Write the Concession Center reference or voucher number.' };
    return { ok: { status: 'Applied', amount: Math.round(amt * 100) / 100, reference: ref } };
  }
  return { error: 'Unknown action.' };
}

/* ---------- parent survey ---------- */
export function validateSurveyAnswers(a) {
  if (!Array.isArray(a) || a.length !== SURVEY_QUESTIONS.length) return null;
  const out = a.map(Number);
  return out.every(n => Number.isInteger(n) && n >= 1 && n <= 4) ? out : null;
}
export function aggregateSurvey(rows, minResponses, comments) {
  const n = rows.length;
  if (n < minResponses) return { hidden: true, responses: n, needed: minResponses };
  const avg = SURVEY_QUESTIONS.map((q, i) => Math.round((rows.reduce((s, r) => s + Number(r.answers[i] || 0), 0) / n) * 100) / 100);
  const recommend = rows.filter(r => Number(r.answers[SURVEY_QUESTIONS.length - 1]) >= 3).length;
  return { hidden: false, responses: n, averages: avg, recommendPct: Math.round((recommend / n) * 100), comments: (comments || []).slice(0, 100) };
}

/* ---------- early warning: join the risk list with the latest call ---------- */
export function callStatus(latest, today) {
  if (!latest) return { state: 'none', label: 'Not called yet' };
  if (latest.followUp && latest.followUp <= today) return { state: 'due', label: 'Call again (date reached)' };
  return { state: latest.outcome === 'May leave' ? 'risk' : 'ok', label: latest.outcome };
}

/* =================================================================================================================== */
export function installRoutes(app, d) {
  const { sql, addonOn, crypto, log, myStudents, getRoleOverride, auditNote, today } = d;
  /* Admin Tools > Parent portal switches (referral card, survey card). Off by default; callers that pass nothing keep everything on. */
  const portalFlag = d.portalFlag || (async () => true);
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS adr_settings (k VARCHAR(40) PRIMARY KEY, v TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS adr_enquiry_track (enquiry_id VARCHAR(191) PRIMARY KEY, source VARCHAR(40), owner_name VARCHAR(120), stage VARCHAR(20) NOT NULL, next_follow_up DATE NULL,
      lost_reason VARCHAR(60), referral_code VARCHAR(20), student_id VARCHAR(191) NULL, first_reply_at DATETIME NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_by VARCHAR(200), UNIQUE KEY uq_adr_track_student (student_id))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_log (id VARCHAR(40) PRIMARY KEY, kind VARCHAR(20) NOT NULL, ref_id VARCHAR(191) NOT NULL, action VARCHAR(40), note TEXT, by_name VARCHAR(200), by_role VARCHAR(40),
      at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_adr_log_ref (kind, ref_id))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_leaving (student_id VARCHAR(191) PRIMARY KEY, reason VARCHAR(60) NOT NULL, detail TEXT, left_on DATE NOT NULL, recorded_by VARCHAR(200), recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    await sql`CREATE TABLE IF NOT EXISTS adr_calls (id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, outcome VARCHAR(20) NOT NULL, note TEXT, follow_up DATE NULL, by_name VARCHAR(200),
      at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_adr_calls_stu (student_id))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_referral_codes (code VARCHAR(20) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_adr_ref_student (student_id))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_rewards (id VARCHAR(40) PRIMARY KEY, code VARCHAR(20) NOT NULL, referrer_student_id VARCHAR(191) NOT NULL, enquiry_id VARCHAR(191), new_student_id VARCHAR(191) NOT NULL,
      status VARCHAR(12) NOT NULL, note TEXT, amount DECIMAL(12,2) NULL, reference VARCHAR(60), decided_by VARCHAR(200), decided_at DATETIME NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_adr_reward_new (new_student_id))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_strength (year_label VARCHAR(12) NOT NULL, class_name VARCHAR(60) NOT NULL, cnt INT NOT NULL, PRIMARY KEY (year_label, class_name))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_survey_done (term VARCHAR(40) NOT NULL, user_id VARCHAR(191) NOT NULL, PRIMARY KEY (term, user_id))`;
    await sql`CREATE TABLE IF NOT EXISTS adr_survey_answers (id VARCHAR(40) PRIMARY KEY, term VARCHAR(40) NOT NULL, class_name VARCHAR(60), answers VARCHAR(20) NOT NULL, comment TEXT, INDEX idx_adr_sa_term (term))`;
    ready = true;
  }
  const rnd = (n) => crypto.randomBytes(n).toString('hex');
  const closed = (res) => res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true });
  const fail = (res, e, what) => { (log || console.error)(`retention ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const todayStr = () => (today ? today() : new Date().toISOString().slice(0, 10));
  const noImpersonation = (req, res) => {
    if (req.authUser && req.authUser.impersonatedBy) { res.status(403).json({ error: 'This cannot be done while using "Log in as" another person.' }); return false; }
    return true;
  };
  const dup = (e) => e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062 || /Duplicate entry/i.test(String(e.message || '')));
  const settings = async () => {
    const rows = await sql`SELECT k, v FROM adr_settings`; const m = {};
    rows.forEach(r => { try { m[r.k] = JSON.parse(r.v); } catch (_) { m[r.k] = r.v; } });
    return normalizeSettings(m);
  };
  const note = async (req, kind, refId, action, text) => {
    await sql`INSERT INTO adr_log (id, kind, ref_id, action, note, by_name, by_role) VALUES (${'lg_' + rnd(8)}, ${kind}, ${String(refId)}, ${action}, ${text || ''}, ${req.authUser.name || ''}, ${req.authUser.role || ''})`;
  };
  /* staff roles only; each of view / create / edit is checked against Roles & Permissions */
  const ctx = async (req, res, need) => {
    if (!req.authUser) { res.status(401).json({ error: 'Please sign in.' }); return null; }
    if (!addonOn(ADDON.id)) { closed(res); return null; }
    await ensure();
    const role = req.authUser.role;
    if (role === 'Student' || role === 'Parent') { res.status(403).json({ error: 'This is for school staff.' }); return null; }
    const ov = role === 'Admin' ? undefined : await getRoleOverride(role);
    const key = ADDON.moduleKey;
    if (need && !can(role, ov, key, need)) { res.status(403).json({ error: need === 'view' ? 'Your role does not have access to Admissions & Retention.' : 'Your role does not have permission to do this.' }); return null; }
    return { role, ov };
  };
  const isMgr = (c) => MANAGERS.includes(c.role);

  /* ---- settings ---- */
  app.get('/api/retention/settings', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      return res.json({ settings: await settings(), lists: { STAGES, OPEN_STAGES, SOURCES, LOST_REASONS, LEAVING_REASONS, CALL_OUTCOMES }, year: yearLabel(todayStr()), can: { create: can(c.role, c.ov, ADDON.moduleKey, 'create'), edit: can(c.role, c.ov, ADDON.moduleKey, 'edit') } });
    } catch (e) { return fail(res, e, 'settings'); }
  });
  app.put('/api/retention/settings', async (req, res) => {
    try {
      const c = await ctx(req, res, 'edit'); if (!c) return; if (!noImpersonation(req, res)) return;
      const before = await settings(), next = normalizeSettings(Object.assign({}, before, req.body || {}));
      for (const k of Object.keys(next)) await sql`INSERT INTO adr_settings (k, v) VALUES (${k}, ${JSON.stringify(next[k])}) ON DUPLICATE KEY UPDATE v = VALUES(v)`;
      if (JSON.stringify(before) !== JSON.stringify(next)) await auditNote(req.authUser.name, c.role, 'PUT', 'retention-settings', null, 'Admissions & Retention settings changed', req.ip);
      return res.json({ settings: next });
    } catch (e) { return fail(res, e, 'settings save'); }
  });

  /* ---- enquiries ---- */
  const loadEnquiries = async () => {
    const rows = await sql`SELECT q.id, q.parent_name, q.parent_phone, q.parent_email, q.student_name, q.applying_grade, q.notes, q.submitted_date, q.status, q.created_at,
      t.source, t.owner_name, t.stage, t.next_follow_up, t.lost_reason, t.referral_code, t.student_id, t.first_reply_at, t.updated_at
      FROM admission_inquiries q LEFT JOIN adr_enquiry_track t ON t.enquiry_id = q.id ORDER BY q.created_at DESC LIMIT 1500`;
    const set = await settings(), now = Date.now(), t0 = todayStr();
    return rows.map(r => {
      const e = {
        id: r.id, parentName: r.parent_name, parentPhone: r.parent_phone, studentName: r.student_name, applyingGrade: r.applying_grade, notes: r.notes,
        submittedDate: r.submitted_date, status: r.status || 'New', createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
        stage: r.stage || stageFromStatus(r.status), source: r.source || '', owner: r.owner_name || '', nextFollowUp: r.next_follow_up ? String(r.next_follow_up).slice(0, 10) : '',
        lostReason: r.lost_reason || '', referralCode: r.referral_code || '', studentId: r.student_id || '', tracked: !!r.stage,
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : '',
      };
      if (r.first_reply_at && r.created_at) e.firstReplyHours = Math.max(0, Math.round((new Date(r.first_reply_at) - new Date(r.created_at)) / 360000) / 10);
      const l = enquiryLate(e, now, set.followUpHours, t0); e.late = l.late; e.lateWhy = l.why;
      return e;
    });
  };
  app.get('/api/retention/enquiries', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return; return res.json({ enquiries: await loadEnquiries() }); }
    catch (e) { return fail(res, e, 'enquiries'); }
  });
  app.get('/api/retention/funnel', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      const from = isIso(req.query.from) ? req.query.from : yearStartOf(todayStr());
      const rows = (await loadEnquiries()).filter(e => String(e.createdAt).slice(0, 10) >= from);
      return res.json({ from, funnel: funnel(rows) });
    } catch (e) { return fail(res, e, 'funnel'); }
  });
  /* a walk-in or phone enquiry typed in by the office */
  app.post('/api/retention/enquiries', async (req, res) => {
    try {
      const c = await ctx(req, res, 'create'); if (!c) return; if (!noImpersonation(req, res)) return;
      const v = validateNewEnquiry(req.body); if (v.error) return res.status(400).json({ error: v.error });
      const o = v.ok, id = 'inq_' + rnd(8), t0 = todayStr();
      const same = await sql`SELECT id FROM admission_inquiries WHERE parent_phone = ${o.parentPhone} AND student_name = ${o.studentName} AND submitted_date = ${t0}`;
      if (same.length) return res.status(409).json({ error: 'This enquiry was already entered today.' });
      await sql`INSERT INTO admission_inquiries (id, parent_name, parent_email, parent_phone, student_name, applying_grade, notes, submitted_date, status) VALUES (${id}, ${o.parentName}, ${''}, ${o.parentPhone}, ${o.studentName}, ${o.applyingGrade}, ${o.notes}, ${t0}, ${'New'})`;
      await sql`INSERT INTO adr_enquiry_track (enquiry_id, source, owner_name, stage, updated_by) VALUES (${id}, ${o.source}, ${''}, ${'New'}, ${req.authUser.name || ''})`;
      await note(req, 'enquiry', id, 'created', `Entered by the office (${o.source})`);
      await auditNote(req.authUser.name, c.role, 'POST', 'retention-enquiry', id, 'Enquiry entered', req.ip);
      return res.json({ id });
    } catch (e) { return fail(res, e, 'enquiry add'); }
  });
  app.post('/api/retention/enquiries/:id/track', async (req, res) => {
    try {
      const c = await ctx(req, res, 'create'); if (!c) return; if (!noImpersonation(req, res)) return;
      const id = String(req.params.id);
      const q = (await sql`SELECT id, status FROM admission_inquiries WHERE id = ${id}`)[0];
      if (!q) return res.status(404).json({ error: 'That enquiry was not found.' });
      const cur = (await sql`SELECT * FROM adr_enquiry_track WHERE enquiry_id = ${id}`)[0];
      if (cur && cur.stage === 'Admitted') return res.status(409).json({ error: 'This child is already admitted. Nothing more to change here.' });
      const v = validateTrack(req.body, todayStr()); if (v.error) return res.status(400).json({ error: v.error });
      const o = v.ok, stage = o.stage || (cur ? cur.stage : stageFromStatus(q.status));
      const source = o.source !== undefined ? o.source : (cur ? cur.source : ''), owner = o.owner !== undefined ? o.owner : (cur ? cur.owner_name : '');
      const nf = o.nextFollowUp !== undefined ? (o.nextFollowUp || null) : (cur && cur.next_follow_up ? String(cur.next_follow_up).slice(0, 10) : null);
      const lost = stage === 'Lost' ? (o.lostReason || (cur ? cur.lost_reason : '')) : '';
      const ref = o.referralCode !== undefined ? o.referralCode : (cur ? cur.referral_code : '');
      if (ref) { const rc = (await sql`SELECT student_id FROM adr_referral_codes WHERE code = ${ref}`)[0]; if (!rc) return res.status(400).json({ error: 'That referral code does not exist.' }); }
      const firstReply = cur ? cur.first_reply_at : null;
      const movedOn = stage !== 'New' && !firstReply;
      if (cur) {
        await sql`UPDATE adr_enquiry_track SET stage = ${stage}, source = ${source}, owner_name = ${owner}, next_follow_up = ${nf}, lost_reason = ${lost}, referral_code = ${ref}, updated_by = ${req.authUser.name || ''}, updated_at = NOW(),
          first_reply_at = ${movedOn ? new Date() : firstReply} WHERE enquiry_id = ${id}`;
      } else {
        await sql`INSERT INTO adr_enquiry_track (enquiry_id, source, owner_name, stage, next_follow_up, lost_reason, referral_code, first_reply_at, updated_by) VALUES (${id}, ${source}, ${owner}, ${stage}, ${nf}, ${lost}, ${ref}, ${movedOn ? new Date() : null}, ${req.authUser.name || ''})`;
      }
      await sql`UPDATE admission_inquiries SET status = ${statusFromStage(stage)} WHERE id = ${id}`;
      await note(req, 'enquiry', id, (cur && cur.stage !== stage) || (!cur && stage !== 'New') ? 'stage: ' + stage : 'updated', o.note || (lost ? 'Lost: ' + lost : ''));
      await auditNote(req.authUser.name, c.role, 'POST', 'retention-enquiry', id, `Enquiry ${stage}`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'enquiry track'); }
  });
  app.get('/api/retention/enquiries/:id/log', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const rows = await sql`SELECT action, note, by_name, at FROM adr_log WHERE kind = 'enquiry' AND ref_id = ${String(req.params.id)} ORDER BY at DESC LIMIT 100`;
      return res.json({ log: rows.map(r => ({ action: r.action, note: r.note, by: r.by_name, at: r.at })) });
    } catch (e) { return fail(res, e, 'enquiry log'); }
  });
  /* link the admitted student: the only way an enquiry becomes Admitted */
  app.post('/api/retention/enquiries/:id/admit', async (req, res) => {
    try {
      const c = await ctx(req, res, 'create'); if (!c) return; if (!noImpersonation(req, res)) return;
      const id = String(req.params.id), sid = String((req.body || {}).studentId || '');
      const q = (await sql`SELECT id FROM admission_inquiries WHERE id = ${id}`)[0];
      if (!q) return res.status(404).json({ error: 'That enquiry was not found.' });
      const stu = (await sql`SELECT id, class_name FROM students WHERE id = ${sid} AND deleted_at IS NULL`)[0];
      if (!stu) return res.status(400).json({ error: 'That student was not found.' });
      const cur = (await sql`SELECT * FROM adr_enquiry_track WHERE enquiry_id = ${id}`)[0];
      if (cur && cur.stage === 'Admitted') return res.status(409).json({ error: 'This enquiry is already linked to a student.' });
      try {
        if (cur) await sql`UPDATE adr_enquiry_track SET stage = 'Admitted', student_id = ${sid}, next_follow_up = NULL, lost_reason = '', first_reply_at = COALESCE(first_reply_at, NOW()), updated_by = ${req.authUser.name || ''}, updated_at = NOW() WHERE enquiry_id = ${id}`;
        else await sql`INSERT INTO adr_enquiry_track (enquiry_id, source, owner_name, stage, student_id, first_reply_at, updated_by) VALUES (${id}, ${''}, ${''}, ${'Admitted'}, ${sid}, ${new Date()}, ${req.authUser.name || ''})`;
      } catch (e) { if (dup(e)) return res.status(409).json({ error: 'That student is already linked to another enquiry.' }); throw e; }
      await sql`UPDATE admission_inquiries SET status = 'Converted' WHERE id = ${id}`;
      await note(req, 'enquiry', id, 'admitted', `Linked to student ${sid}`);
      // a referred child brings a pending reward for the referring family (one per new student)
      const code = cur && cur.referral_code;
      if (code) {
        const rc = (await sql`SELECT student_id FROM adr_referral_codes WHERE code = ${code}`)[0];
        if (rc && String(rc.student_id) !== sid) {
          try { await sql`INSERT INTO adr_rewards (id, code, referrer_student_id, enquiry_id, new_student_id, status) VALUES (${'rw_' + rnd(8)}, ${code}, ${String(rc.student_id)}, ${id}, ${sid}, ${'Pending'})`; }
          catch (e) { if (!dup(e)) throw e; }
        }
      }
      await auditNote(req.authUser.name, c.role, 'POST', 'retention-enquiry', id, 'Enquiry admitted (student linked)', req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'enquiry admit'); }
  });
  app.get('/api/retention/students', async (req, res) => {   // short list for the "link student" picker
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const rows = await sql`SELECT id, first_name, last_name, class_name, admission_no FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = 'Active') ORDER BY created_at DESC LIMIT 400`;
      return res.json({ students: rows.map(r => ({ id: r.id, name: `${r.first_name || ''} ${r.last_name || ''}`.trim(), className: r.class_name, admissionNo: r.admission_no })) });
    } catch (e) { return fail(res, e, 'students'); }
  });

  /* ---- reasons for leaving ---- */
  app.post('/api/retention/leaving', async (req, res) => {
    try {
      const c = await ctx(req, res, 'create'); if (!c) return; if (!noImpersonation(req, res)) return;
      const v = validateLeaving(req.body, todayStr()); if (v.error) return res.status(400).json({ error: v.error });
      const o = v.ok, s = (await sql`SELECT id, status FROM students WHERE id = ${o.studentId}`)[0];
      if (!s) return res.status(400).json({ error: 'That student was not found.' });
      if (!['Transferred', 'Inactive'].includes(String(s.status || ''))) return res.status(400).json({ error: 'A reason is recorded only for a student who has left (Transferred or Inactive).' });
      const had = (await sql`SELECT student_id FROM adr_leaving WHERE student_id = ${o.studentId}`).length > 0;
      if (had && !can(c.role, c.ov, ADDON.moduleKey, 'edit')) return res.status(403).json({ error: 'A reason was already recorded. Only someone with Edit permission can change it.' });
      await sql`INSERT INTO adr_leaving (student_id, reason, detail, left_on, recorded_by) VALUES (${o.studentId}, ${o.reason}, ${o.detail}, ${o.leftOn}, ${req.authUser.name || ''})
        ON DUPLICATE KEY UPDATE reason = VALUES(reason), detail = VALUES(detail), left_on = VALUES(left_on), recorded_by = VALUES(recorded_by), recorded_at = NOW()`;
      await note(req, 'leaving', o.studentId, had ? 'changed' : 'recorded', o.reason + (o.detail ? ': ' + o.detail : ''));
      await auditNote(req.authUser.name, c.role, 'POST', 'retention-leaving', o.studentId, 'Reason for leaving ' + (had ? 'changed' : 'recorded'), req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'leaving'); }
  });
  app.get('/api/retention/leaving', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      const from = isIso(req.query.from) ? req.query.from : yearStartOf(todayStr()), to = isIso(req.query.to) ? req.query.to : todayStr();
      const rows = await sql`SELECT l.student_id, l.reason, l.detail, l.left_on, s.first_name, s.last_name, s.class_name, s.admission_no FROM adr_leaving l LEFT JOIN students s ON s.id = l.student_id
        WHERE l.left_on >= ${from} AND l.left_on <= ${to} ORDER BY l.left_on DESC LIMIT 1000`;
      const miss = await sql`SELECT s.id, s.first_name, s.last_name, s.class_name, s.admission_no, s.status FROM students s LEFT JOIN adr_leaving l ON l.student_id = s.id
        WHERE s.deleted_at IS NULL AND s.status IN ('Transferred', 'Inactive') AND l.student_id IS NULL ORDER BY s.created_at DESC LIMIT 300`;
      const byReason = {}, byClass = {};
      rows.forEach(r => { byReason[r.reason] = (byReason[r.reason] || 0) + 1; byClass[r.class_name || '-'] = (byClass[r.class_name || '-'] || 0) + 1; });
      return res.json({
        from, to, total: rows.length, byReason, byClass,
        rows: rows.map(r => ({ studentId: r.student_id, name: `${r.first_name || ''} ${r.last_name || ''}`.trim(), className: r.class_name, admissionNo: r.admission_no, reason: r.reason, detail: r.detail, leftOn: String(r.left_on).slice(0, 10) })),
        missing: miss.map(r => ({ studentId: r.id, name: `${r.first_name || ''} ${r.last_name || ''}`.trim(), className: r.class_name, admissionNo: r.admission_no, status: r.status })),
      });
    } catch (e) { return fail(res, e, 'leaving report'); }
  });

  /* ---- "may leave" calls ---- */
  app.get('/api/retention/calls', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const rows = await sql`SELECT c.student_id, c.outcome, c.note, c.follow_up, c.by_name, c.at FROM adr_calls c
        JOIN (SELECT student_id, MAX(at) AS mx FROM adr_calls GROUP BY student_id) m ON m.student_id = c.student_id AND m.mx = c.at LIMIT 2000`;
      const t0 = todayStr();
      return res.json({ calls: rows.map(r => { const latest = { outcome: r.outcome, note: r.note, followUp: r.follow_up ? String(r.follow_up).slice(0, 10) : '', by: r.by_name, at: r.at };
        return Object.assign({ studentId: r.student_id }, latest, { status: callStatus(latest, t0) }); }) });
    } catch (e) { return fail(res, e, 'calls'); }
  });
  app.post('/api/retention/calls', async (req, res) => {
    try {
      const c = await ctx(req, res, 'create'); if (!c) return; if (!noImpersonation(req, res)) return;
      const v = validateCall(req.body, todayStr()); if (v.error) return res.status(400).json({ error: v.error });
      const o = v.ok, s = (await sql`SELECT id FROM students WHERE id = ${o.studentId} AND deleted_at IS NULL`)[0];
      if (!s) return res.status(400).json({ error: 'That student was not found.' });
      await sql`INSERT INTO adr_calls (id, student_id, outcome, note, follow_up, by_name) VALUES (${'cl_' + rnd(8)}, ${o.studentId}, ${o.outcome}, ${o.note}, ${o.followUp || null}, ${req.authUser.name || ''})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'retention-call', o.studentId, 'Parent call recorded: ' + o.outcome, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'call'); }
  });
  app.get('/api/retention/calls/:studentId', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const rows = await sql`SELECT outcome, note, follow_up, by_name, at FROM adr_calls WHERE student_id = ${String(req.params.studentId)} ORDER BY at DESC LIMIT 50`;
      return res.json({ calls: rows.map(r => ({ outcome: r.outcome, note: r.note, followUp: r.follow_up ? String(r.follow_up).slice(0, 10) : '', by: r.by_name, at: r.at })) });
    } catch (e) { return fail(res, e, 'call history'); }
  });

  /* ---- referrals ---- */
  const codeFor = async (studentId) => {
    const have = (await sql`SELECT code FROM adr_referral_codes WHERE student_id = ${String(studentId)}`)[0];
    if (have) return have.code;
    for (let i = 0; i < 6; i++) {
      const code = referralCodeFor(studentId, i ? rnd(2) : '');
      try { await sql`INSERT INTO adr_referral_codes (code, student_id) VALUES (${code}, ${String(studentId)})`; return code; }
      catch (e) { if (!dup(e)) throw e; const again = (await sql`SELECT code FROM adr_referral_codes WHERE student_id = ${String(studentId)}`)[0]; if (again) return again.code; }
    }
    throw new Error('could not make a referral code');
  };
  app.get('/api/retention/referral/code', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      const s = (await sql`SELECT id, first_name, last_name, class_name, status FROM students WHERE id = ${String(req.query.studentId || '')} AND deleted_at IS NULL`)[0];
      if (!s) return res.status(404).json({ error: 'That student was not found.' });
      if (String(s.status || 'Active') !== 'Active') return res.status(400).json({ error: 'Only a current student can have a referral code.' });
      return res.json({ code: await codeFor(s.id), name: `${s.first_name || ''} ${s.last_name || ''}`.trim(), className: s.class_name });
    } catch (e) { return fail(res, e, 'referral code'); }
  });
  app.get('/api/retention/referral/check', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      const code = clip(req.query.code, 20).toUpperCase();
      const r = (await sql`SELECT rc.student_id, s.first_name, s.last_name, s.class_name, s.status FROM adr_referral_codes rc LEFT JOIN students s ON s.id = rc.student_id WHERE rc.code = ${code}`)[0];
      if (!r) return res.json({ valid: false });
      return res.json({ valid: String(r.status || 'Active') === 'Active', referrer: `${r.first_name || ''} ${r.last_name || ''}`.trim(), className: r.class_name });
    } catch (e) { return fail(res, e, 'referral check'); }
  });
  app.get('/api/retention/rewards', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      const rows = await sql`SELECT w.*, a.first_name AS af, a.last_name AS al, a.class_name AS ac, b.first_name AS bf, b.last_name AS bl, b.class_name AS bc FROM adr_rewards w
        LEFT JOIN students a ON a.id = w.referrer_student_id LEFT JOIN students b ON b.id = w.new_student_id ORDER BY w.created_at DESC LIMIT 500`;
      const topRows = await sql`SELECT referrer_student_id, COUNT(*) AS n FROM adr_rewards WHERE status <> 'Rejected' GROUP BY referrer_student_id ORDER BY n DESC LIMIT 10`;
      return res.json({ rewards: rows.map(r => ({ id: r.id, code: r.code, referrerId: r.referrer_student_id, referrer: `${r.af || ''} ${r.al || ''}`.trim(), referrerClass: r.ac, newId: r.new_student_id, newName: `${r.bf || ''} ${r.bl || ''}`.trim(), newClass: r.bc,
        status: r.status, note: r.note, amount: r.amount == null ? null : Number(r.amount), reference: r.reference, decidedBy: r.decided_by, createdAt: r.created_at })), counts: topRows.map(t => ({ studentId: t.referrer_student_id, n: Number(t.n) })), rewardMax: (await settings()).rewardMax });
    } catch (e) { return fail(res, e, 'rewards'); }
  });
  app.post('/api/retention/rewards/:id/:action', async (req, res) => {
    try {
      const c = await ctx(req, res, 'edit'); if (!c) return; if (!noImpersonation(req, res)) return;
      const action = String(req.params.action), w = (await sql`SELECT * FROM adr_rewards WHERE id = ${String(req.params.id)}`)[0];
      if (!w) return res.status(404).json({ error: 'That reward was not found.' });
      const set = await settings(), step = rewardStep({ status: w.status }, action, req.body || {}, set);
      if (step.error) return res.status(400).json({ error: step.error });
      const o = step.ok;
      // a second pair of eyes: the person who approves is not the person who records the discount as applied
      if (action === 'apply' && w.decided_by && w.decided_by === (req.authUser.name || '') && c.role !== 'Admin') return res.status(403).json({ error: 'A different person must record the discount as applied.' });
      await sql`UPDATE adr_rewards SET status = ${o.status}, note = ${o.note || w.note}, amount = ${o.amount == null ? w.amount : o.amount}, reference = ${o.reference || w.reference},
        decided_by = ${req.authUser.name || ''}, decided_at = NOW() WHERE id = ${w.id} AND status = ${w.status}`;
      const after = (await sql`SELECT status, decided_by FROM adr_rewards WHERE id = ${w.id}`)[0];
      if (!after || after.status !== o.status) return res.status(409).json({ error: 'Someone just changed this reward. Reload and try again.' });
      await note(req, 'reward', w.id, action, o.note || o.reference || '');
      await auditNote(req.authUser.name, c.role, 'POST', 'retention-reward', w.id, 'Referral reward ' + o.status, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'reward'); }
  });
  /* a parent sees the code for their own child */
  app.get('/api/retention/my-referral', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
      if (!addonOn(ADDON.id)) return closed(res);
      await ensure();
      if (req.authUser.role !== 'Parent' || !(await portalFlag('parent', 'referral'))) return res.json({ items: [] });
      const kids = await myStudents(req), out = [];
      for (const k of kids.slice(0, 1)) { const s = (await sql`SELECT id, status FROM students WHERE id = ${k.id}`)[0]; if (s && String(s.status || 'Active') === 'Active') out.push({ name: k.name, code: await codeFor(k.id) }); }
      return res.json({ items: out });
    } catch (e) { return fail(res, e, 'my referral'); }
  });

  /* ---- strength ---- */
  app.get('/api/retention/strength', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      const set = await settings(), t0 = todayStr(), label = yearLabel(t0), prev = previousYearLabel(label), from = yearStartOf(t0);
      const now = await sql`SELECT class_name, COUNT(*) AS n FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = 'Active') GROUP BY class_name`;
      for (const r of now) await sql`INSERT INTO adr_strength (year_label, class_name, cnt) VALUES (${label}, ${String(r.class_name || '-')}, ${Number(r.n)}) ON DUPLICATE KEY UPDATE cnt = VALUES(cnt)`;
      const snap = await sql`SELECT class_name, cnt FROM adr_strength WHERE year_label = ${prev}`;
      const prevMap = Object.assign({}, set.lastYear); snap.forEach(r => { prevMap[r.class_name] = Number(r.cnt); });
      const enq = (await loadEnquiries()).filter(e => String(e.createdAt).slice(0, 10) >= from);
      const classes = new Set([...now.map(r => String(r.class_name || '-')), ...Object.keys(set.capacity), ...Object.keys(prevMap), ...enq.map(e => e.applyingGrade).filter(Boolean)]);
      const rows = [...classes].map(cn => {
        const cur = Number((now.find(r => String(r.class_name || '-') === cn) || {}).n || 0), cap = set.capacity[cn] || 0;
        const e = enq.filter(x => x.applyingGrade === cn);
        return { className: cn, current: cur, capacity: cap, seatsLeft: cap ? Math.max(0, cap - cur) : null, lastYear: prevMap[cn] == null ? null : prevMap[cn], change: prevMap[cn] == null ? null : cur - prevMap[cn],
          enquiries: e.length, openEnquiries: e.filter(x => OPEN_STAGES.includes(x.stage)).length, admitted: e.filter(x => x.stage === 'Admitted').length };
      }).sort((a, b) => a.className.localeCompare(b.className, undefined, { numeric: true }));
      const tot = rows.reduce((s, r) => ({ current: s.current + r.current, capacity: s.capacity + r.capacity, lastYear: s.lastYear + (r.lastYear || 0), enquiries: s.enquiries + r.enquiries, admitted: s.admitted + r.admitted }), { current: 0, capacity: 0, lastYear: 0, enquiries: 0, admitted: 0 });
      return res.json({ year: label, previousYear: prev, rows, total: tot, hasLastYear: rows.some(r => r.lastYear != null) });
    } catch (e) { return fail(res, e, 'strength'); }
  });

  /* ---- parent survey ---- */
  app.get('/api/retention/survey/open', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
      if (!addonOn(ADDON.id)) return res.json({ open: false });
      await ensure();
      if (req.authUser.role !== 'Parent' || !(await portalFlag('parent', 'survey'))) return res.json({ open: false });
      const set = await settings(); if (!set.surveyOpen) return res.json({ open: false });
      const done = await sql`SELECT 1 AS x FROM adr_survey_done WHERE term = ${set.term} AND user_id = ${String(req.authUser.id)}`;
      return res.json({ open: true, term: set.term, answered: done.length > 0, questions: SURVEY_QUESTIONS, answerWords: ANSWER_WORDS });
    } catch (e) { return fail(res, e, 'survey open'); }
  });
  app.post('/api/retention/survey/submit', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
      if (!addonOn(ADDON.id)) return closed(res);
      await ensure();
      if (req.authUser.role !== 'Parent') return res.status(403).json({ error: 'Only a parent login can answer this survey.' });
      if (!(await portalFlag('parent', 'survey'))) return res.status(403).json({ error: 'The survey is not switched on for the parent portal.' });
      if (!noImpersonation(req, res)) return;
      const set = await settings(); if (!set.surveyOpen) return res.status(400).json({ error: 'The survey is not open now.' });
      const answers = validateSurveyAnswers((req.body || {}).answers); if (!answers) return res.status(400).json({ error: 'Please answer every question.' });
      const kids = await myStudents(req), cls = kids.length ? ((await sql`SELECT class_name FROM students WHERE id = ${kids[0].id}`)[0] || {}).class_name || '' : '';
      try { await sql`INSERT INTO adr_survey_done (term, user_id) VALUES (${set.term}, ${String(req.authUser.id)})`; }
      catch (e) { if (dup(e)) return res.status(409).json({ error: 'You have already answered this survey. Thank you.' }); throw e; }
      // the answers row has no login and no time, so it cannot be matched to the "done" row
      await sql`INSERT INTO adr_survey_answers (id, term, class_name, answers, comment) VALUES (${'sv_' + rnd(8)}, ${set.term}, ${cls}, ${answers.join('')}, ${clip((req.body || {}).comment, 300)})`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'survey submit'); }
  });
  app.get('/api/retention/survey/results', async (req, res) => {
    try {
      const c = await ctx(req, res, 'view'); if (!c) return;
      if (!isMgr(c) && !can(c.role, c.ov, ADDON.moduleKey, 'edit')) return res.status(403).json({ error: 'Only the Admin, Principal or someone with Edit permission sees the survey results.' });
      const set = await settings();
      const rows = await sql`SELECT class_name, answers, comment FROM adr_survey_answers WHERE term = ${set.term}`;
      const mk = (list) => ({ answers: list.map(r => String(r.answers).split('')) });
      const all = list => aggregateSurvey(list.map(r => ({ answers: String(r.answers).split('') })), set.minResponses,
        list.map(r => r.comment).filter(Boolean).sort(() => crypto.randomInt(3) - 1));
      const classes = {}; rows.forEach(r => { (classes[r.class_name || '-'] = classes[r.class_name || '-'] || []).push(r); });
      const perClass = {}; Object.keys(classes).forEach(k => { const a = aggregateSurvey(classes[k].map(r => ({ answers: String(r.answers).split('') })), set.minResponses); perClass[k] = a.hidden ? { hidden: true, responses: a.responses } : { hidden: false, responses: a.responses, averages: a.averages, recommendPct: a.recommendPct }; });
      const parents = (await sql`SELECT COUNT(*) AS n FROM users WHERE role = 'Parent'`)[0];
      void mk;
      return res.json({ term: set.term, open: set.surveyOpen, overall: all(rows), perClass, questions: SURVEY_QUESTIONS, parentLogins: Number((parents || {}).n || 0), answered: rows.length });
    } catch (e) { return fail(res, e, 'survey results'); }
  });
}
