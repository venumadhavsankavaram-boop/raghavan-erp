/* Teacher Appraisal add-on (optional, plan-gated): class visits, anonymous student feedback, training record, growth plan.

   Why it is an add-on with its own server rules
   - A teacher's evaluation is sensitive. The browser can never be trusted to hide it, so who may see or change what is decided
     here on the server, and the decisions are plain functions below that are unit-tested without a database.
   - Class visit forms are written once and never edited. A mistake is "voided" by the Admin/Principal with a reason, and the
     void stays visible. The teacher can add one reply to each visit.
   - Student feedback is anonymous by design: one table only remembers THAT a student has answered (so nobody answers twice),
     a second table keeps the answers WITHOUT any student, and neither holds a time of day, so the two cannot be matched up.
     A teacher's result is shown only when enough students have answered (default 10), and only as averages.
   - Teachers see their own visits, feedback, training and plan. The Admin and Principal see everyone. Another role sees
     everyone only if Roles & Permissions gives it "Staff appraisal - see every teacher".
   The matching screens are public/modules/93b-teacher-appraisal-ui.js (and 93-teacher-appraisal-calc.js for the score). */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { punchPart, leavesPart, homeworkPart, marksPart, learningPart, ratingPart, validateRating, RATING_ITEMS } from './appraisal-duty.js';

export const ADDON = {
  id: 'appraisal',
  moduleKey: 'staff_appraisal',
  kvKeys: [],
  scripts: ['93-teacher-appraisal-calc.js', '93b-teacher-appraisal-ui.js'],
};

/* ---------- fixed content (a school edits weights and switches, not the questions) ---------- */
export const RUBRIC = [
  { key: 'planning', label: 'Lesson planning and preparation' },
  { key: 'explain', label: 'Explains clearly and checks understanding' },
  { key: 'engage', label: 'Involves every student' },
  { key: 'manage', label: 'Class discipline and use of time' },
  { key: 'notebooks', label: 'Notebooks and homework checked' },
  { key: 'aids', label: 'Uses board, examples or learning aids well' },
];
export const RATING_WORDS = { 1: 'Needs support', 2: 'Developing', 3: 'Good', 4: 'Excellent' };

export const QUESTIONS = [
  { key: 'q1', en: 'My teacher explains lessons so that I understand.', te: 'మా టీచర్ పాఠాలను నాకు అర్థమయ్యేలా చెబుతారు.' },
  { key: 'q2', en: 'If I do not understand, my teacher explains it again in another way.', te: 'నాకు అర్థం కాకపోతే, టీచర్ మళ్లీ వేరే విధంగా చెబుతారు.' },
  { key: 'q3', en: 'My teacher is kind and respectful to me.', te: 'టీచర్ నాతో దయగా, గౌరవంగా ఉంటారు.' },
  { key: 'q4', en: 'My teacher keeps the class calm so that I can learn.', te: 'నేను నేర్చుకునేలా టీచర్ తరగతిని ప్రశాంతంగా ఉంచుతారు.' },
  { key: 'q5', en: 'My teacher gives me work that makes me think.', te: 'టీచర్ నన్ను ఆలోచింపజేసే పని ఇస్తారు.' },
  { key: 'q6', en: 'My teacher checks my notebook and homework.', te: 'టీచర్ నా నోట్‌బుక్, హోంవర్క్ చూస్తారు.' },
  { key: 'q7', en: 'I can ask my teacher a question without fear.', te: 'నేను భయం లేకుండా టీచర్‌ను ప్రశ్న అడగగలను.' },
  { key: 'q8', en: 'My teacher helps me to do better.', te: 'బాగా చేయడానికి టీచర్ నాకు సహాయం చేస్తారు.' },
];
export const ANSWER_WORDS = { 1: 'Never', 2: 'Sometimes', 3: 'Mostly', 4: 'Always' };

export const OLD_WEIGHTS = { results: 35, visits: 25, survey: 20, record: 20 };   // the first version; an untouched saved copy is upgraded to the new defaults
export const DEFAULT_WEIGHTS = { results: 23, visits: 13, learning: 10, survey: 8, homework: 10, punch: 8, marks: 6, leaves: 4, record: 8, spoken: 10 };
export const DUTY_KEYS = ['learning', 'homework', 'punch', 'marks', 'leaves', 'spoken'];
/* Staff who are not class teachers are scored on the factors that fit their work. A factor with no weight here is simply not used for that group. */
export const GROUP_WEIGHTS = {
  specialist: { visits: 15, survey: 10, punch: 20, leaves: 10, rating: 20, record: 15, spoken: 10 },
  support: { punch: 30, leaves: 15, rating: 40, record: 15 },
};
export const GROUP_KEYS = Object.keys(GROUP_WEIGHTS);
const GROUPS = ['teaching', 'specialist', 'support', 'excluded'];
export const DEFAULT_SETTINGS = {
  rating: true, excludePrincipal: true, groupWeights: GROUP_WEIGHTS, staffGroups: {},
  visits: true, survey: true, record: true, ranking: false, learning: true, homework: true, punch: true, marks: true, leaves: true, spoken: true,
  leaveAllowance: 12, marksDueDays: 3, homeworkMarkDays: 2, exemptWords: 'maternity, paternity, bereavement, hospital, surgery, medical certificate',
  weights: DEFAULT_WEIGHTS, minResponses: 10, minClassNo: 6,
  term: 'Term 1', surveyOpen: false, trainingTarget: 50, yearStart: '', yearLabel: '',
};
const MAX = { text: 600, title: 160, label: 40 };

/* ---------- small helpers ---------- */
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const rating = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 4 ? n : null; };
export const MANAGERS = ['Admin', 'Principal'];

/** "7th Class" / "Class 10" / "10th" -> 7 / 10 / 10. LKG, UKG, Nursery -> 0. */
export function classNumber(name) {
  const m = /(\d{1,2})/.exec(String(name || ''));
  return m ? Number(m[1]) : 0;
}

/** Does `role` hold `action` on `key`? An explicit saved choice wins, otherwise the built-in default (Admin and Principal). */
export function can(role, override, key, action, defaults) {
  if (role === 'Admin') return true;
  const o = override && override[key];
  if (o && o[action] !== undefined) return !!o[action];
  const d = defaults || { Principal: ['view', 'create', 'edit', 'all'] };
  return (d[role] || []).includes(action);
}

/* ---------- settings ---------- */
const mergeGW = (a, b) => { const o = {}; for (const g of GROUP_KEYS) o[g] = Object.assign({}, a && a[g], b && b[g]); return o; };
function normGroupWeights(raw) {
  const out = {};
  for (const g of GROUP_KEYS) {
    const src = raw && typeof raw === 'object' && raw[g] && typeof raw[g] === 'object' ? raw[g] : {};
    const o = {}; let sum = 0;
    for (const k of Object.keys(GROUP_WEIGHTS[g])) { const n = Number(src[k]); o[k] = Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : GROUP_WEIGHTS[g][k]; sum += o[k]; }
    out[g] = sum > 0 ? o : { ...GROUP_WEIGHTS[g] };
  }
  return out;
}
function normStaffGroups(raw) {
  const out = {};
  if (raw && typeof raw === 'object') for (const [id, g] of Object.entries(raw).slice(0, 2000)) if (GROUPS.includes(g) && String(id).length <= 191) out[String(id)] = g;
  return out;
}
export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const w = {};
  let sum = 0;
  const saved = s.weights && typeof s.weights === 'object' ? s.weights : null;
  const untouchedOld = saved && Object.keys(OLD_WEIGHTS).every((k) => Number(saved[k]) === OLD_WEIGHTS[k]) && !DUTY_KEYS.some((k) => k in saved);
  for (const k of Object.keys(DEFAULT_WEIGHTS)) {
    const n = untouchedOld ? NaN : Number(s.weights && s.weights[k]);
    w[k] = Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : DEFAULT_WEIGHTS[k];
    sum += w[k];
  }
  const weights = sum > 0 ? w : Object.assign({}, DEFAULT_WEIGHTS);
  const min = Number(s.minResponses);
  const minC = Number(s.minClassNo);
  return {
    visits: s.visits !== false, survey: s.survey !== false, record: s.record !== false, ranking: s.ranking === true,
    learning: s.learning !== false, homework: s.homework !== false, punch: s.punch !== false, marks: s.marks !== false, leaves: s.leaves !== false, spoken: s.spoken !== false,
    leaveAllowance: Number.isFinite(Number(s.leaveAllowance)) && Number(s.leaveAllowance) >= 0 && Number(s.leaveAllowance) <= 60 ? Math.round(Number(s.leaveAllowance) * 2) / 2 : DEFAULT_SETTINGS.leaveAllowance,
    marksDueDays: Number.isInteger(Number(s.marksDueDays)) && Number(s.marksDueDays) >= 0 && Number(s.marksDueDays) <= 30 ? Number(s.marksDueDays) : DEFAULT_SETTINGS.marksDueDays,
    homeworkMarkDays: Number.isInteger(Number(s.homeworkMarkDays)) && Number(s.homeworkMarkDays) >= 0 && Number(s.homeworkMarkDays) <= 14 ? Number(s.homeworkMarkDays) : DEFAULT_SETTINGS.homeworkMarkDays,
    exemptWords: s.exemptWords === undefined ? DEFAULT_SETTINGS.exemptWords : clean(s.exemptWords, 300),
    weights,
    rating: s.rating !== false, excludePrincipal: s.excludePrincipal !== false,
    groupWeights: normGroupWeights(s.groupWeights),
    staffGroups: normStaffGroups(s.staffGroups),
    minResponses: Number.isInteger(min) && min >= 5 && min <= 50 ? min : DEFAULT_SETTINGS.minResponses,   // never below 5, so a result cannot point at one child
    minClassNo: Number.isInteger(minC) && minC >= 0 && minC <= 12 ? minC : DEFAULT_SETTINGS.minClassNo,
    term: clean(s.term, MAX.label) || DEFAULT_SETTINGS.term,
    surveyOpen: s.surveyOpen === true,
    yearStart: isIsoDate(s.yearStart) ? s.yearStart : '', yearLabel: clean(s.yearLabel, MAX.label),
    trainingTarget: Number.isInteger(Number(s.trainingTarget)) && Number(s.trainingTarget) >= 5 && Number(s.trainingTarget) <= 200 ? Number(s.trainingTarget) : DEFAULT_SETTINGS.trainingTarget,
  };
}

/** The appraisal year a profile counts: visits, training and feedback from this window only, so last year's figures never leak in.
 *  Set in Settings; until then it is the school year starting 1 June (the usual Indian school year). */
export function appraisalYear(set, today) {
  const t = isIsoDate(today) ? today : new Date().toISOString().slice(0, 10);
  const y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
  const sy = m >= 6 ? y : y - 1;
  const start = set && set.yearStart ? set.yearStart : `${sy}-06-01`;
  const sY = Number(start.slice(0, 4));
  const label = (set && set.yearLabel) || `${sY}-${String((sY + 1) % 100).padStart(2, '0')}`;
  return { start, label };
}

/* ---------- class visits ---------- */
export function validateVisit(b, today) {
  if (!b || typeof b !== 'object') return { error: 'Invalid form.' };
  const staffId = clean(b.staffId, 191);
  if (!staffId) return { error: 'Choose the teacher.' };
  const date = clean(b.date, 10);
  if (!isIsoDate(date)) return { error: 'Enter the visit date.' };
  if (today && date > today) return { error: 'The visit date cannot be in the future.' };
  const ratings = {};
  for (const r of RUBRIC) {
    const v = rating(b.ratings && b.ratings[r.key]);
    if (v === null) return { error: `Give a rating from 1 to 4 for "${r.label}".` };
    ratings[r.key] = v;
  }
  const strengths = clean(b.strengths, MAX.text), improve = clean(b.improve, MAX.text);
  if (strengths.length < 5) return { error: 'Write at least one thing that went well.' };
  if (improve.length < 5) return { error: 'Write at least one thing to improve.' };
  return {
    ok: { staffId, date, className: clean(b.className, MAX.label), section: clean(b.section, 10), subject: clean(b.subject, MAX.label), ratings, strengths, improve },
  };
}
export const visitScore = (ratings) => {
  const v = RUBRIC.map(r => Number(ratings && ratings[r.key])).filter(n => n >= 1 && n <= 4);
  return v.length === RUBRIC.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) / 100 : null;
};

/** Average of valid (not voided) visits, each observer counted equally so one strict or generous observer cannot decide alone. */
export function aggregateVisits(rows) {
  const live = (rows || []).filter(r => !r.voided);
  const by = new Map();
  live.forEach(r => { const s = visitScore(r.ratings); if (s !== null) { const a = by.get(r.observerId) || []; a.push(s); by.set(r.observerId, a); } });
  const per = Array.from(by.values()).map(a => a.reduce((x, y) => x + y, 0) / a.length);
  return {
    visits: live.length, observers: by.size,
    avg: per.length ? Math.round(per.reduce((x, y) => x + y, 0) / per.length * 100) / 100 : null,
    needsSecondObserver: live.length > 0 && by.size < 2,
  };
}

/* ---------- student feedback ---------- */
export function validateSurveyAnswers(answers) {
  if (!Array.isArray(answers) || answers.length !== QUESTIONS.length) return null;
  const out = answers.map(rating);
  return out.some(v => v === null) ? null : out;
}
/** Teachers (with subject) that a student of `className`/`section` may rate, from the saved subject list. */
export function teachersOfStudent(subjects, className, section) {
  const out = [], seen = new Set();
  (Array.isArray(subjects) ? subjects : []).forEach(s => {
    if (!s || s.className !== className || !(s.sections || []).includes(section) || s.countable === false) return;
    const ids = (s.sectionStaff && s.sectionStaff[section]) || s.staffIds || [];
    ids.forEach(id => { const k = id + '|' + s.name; if (id && !seen.has(k)) { seen.add(k); out.push({ teacherId: String(id), subject: String(s.name) }); } });
  });
  return out;
}
/** Averages only when enough different students answered; below that the number is withheld, not rounded away. */
export function aggregateSurvey(rows, minResponses) {
  const list = rows || [];
  const n = list.length;
  if (n < minResponses) return { n, hidden: true, need: minResponses };
  const perQ = QUESTIONS.map((_, i) => Math.round(list.reduce((a, r) => a + Number(r.answers[i]), 0) / n * 100) / 100);
  return { n, hidden: false, perQ, avg: Math.round(perQ.reduce((a, b) => a + b, 0) / perQ.length * 100) / 100 };
}

/* ---------- who sees what ---------- */
export const canSeeAll = (role, override) => can(role, override, 'staff_appraisal_all', 'view', { Principal: ['view'] });
export const canRecordVisit = (role, override) => can(role, override, 'staff_appraisal', 'create');
export const canManage = (role, override) => can(role, override, 'staff_appraisal', 'edit');
export const canSeeRanking = (role) => MANAGERS.includes(role);

/* ---------- training and growth plan ---------- */
export function validateTraining(b, today) {
  if (!b || typeof b !== 'object') return { error: 'Invalid entry.' };
  const staffId = clean(b.staffId, 191), title = clean(b.title, MAX.title), date = clean(b.date, 10);
  const hours = Number(b.hours);
  if (!staffId) return { error: 'Choose the teacher.' };
  if (title.length < 3) return { error: 'Write the name of the training.' };
  if (!isIsoDate(date) || (today && date > today)) return { error: 'Enter the date the training was attended.' };
  if (!Number.isFinite(hours) || hours <= 0 || hours > 100) return { error: 'Hours must be between 0.5 and 100.' };
  return { ok: { staffId, title, date, hours: Math.round(hours * 2) / 2 } };
}
export function validatePlan(b) {
  if (!b || typeof b !== 'object') return { error: 'Invalid plan.' };
  const staffId = clean(b.staffId, 191), year = clean(b.year, MAX.label);
  const strengths = clean(b.strengths, MAX.text), focus = clean(b.focus, MAX.text), actions = clean(b.actions, MAX.text);
  if (!staffId) return { error: 'Choose the teacher.' };
  if (!year) return { error: 'Write the school year.' };
  if (focus.length < 5 || actions.length < 5) return { error: 'Write what to improve and what will be done about it.' };
  return { ok: { staffId, year, strengths, focus, actions } };
}

/* ======================================================================================================
   Routes
   ====================================================================================================== */
/* The score formula lives in the screen file (so the Admin's screen can show it), but a teacher's weights must never reach the teacher's
   browser. So for a teacher the SERVER puts the parts together, using the same file, and sends back only the score and the band. */
let _calc = null;
function calcLib() {
  if (_calc) return _calc;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(here, '..', 'public', 'modules', '93-teacher-appraisal-calc.js'), 'utf8');
  const w = {}; new Function('window', src)(w); _calc = w.AppraisalCalc; return _calc;
}
const SWITCHES = ['visits', 'survey', 'record', 'learning', 'homework', 'punch', 'marks', 'leaves', 'rating', 'spoken'];
/** Only the figures a teacher already sees on their own profile go in; weights and shares never come out. */
export const weightsFor = (set, group) => group === 'excluded' ? {} : (group && group !== 'teaching' && set.groupWeights && set.groupWeights[group]) || set.weights;
export function composeHidden(parts, set, group) {
  const clean = {};
  for (const k of calcLib().ORDER) { const p = parts && parts[k]; const n = p && p.score !== null && p.score !== undefined ? Number(p.score) : NaN; clean[k] = Number.isFinite(n) ? { score: Math.max(0, Math.min(100, n)) } : null; }
  const on = {}; SWITCHES.forEach((k) => { on[k] = set[k] !== false; });
  const c = calcLib().composite(clean, weightsFor(set, group), on);
  return { score: c.score, band: c.band, left: c.left, of: c.of, basis: c.basis, used: c.used.map((u) => ({ key: u.key, label: u.label })) };
}
/** A teacher never receives the weights. */
export const withoutWeights = (set) => { const o = { ...set }; delete o.weights; delete o.groupWeights; delete o.staffGroups; return o; };

export function installRoutes(app, d) {
  const { sql, addonOn, crypto, log, myStudents, getRoleOverride, getMyStaffRow, auditNote, today, kvGet } = d;
  /* Admin Tools > Teacher portal / Parent portal switches. Off by default for a school; tests and old callers that pass nothing keep today's behaviour. */
  const portalFlag = d.portalFlag || (async () => true);
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_settings (k VARCHAR(40) PRIMARY KEY, v TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_visits (id VARCHAR(40) PRIMARY KEY, staff_id VARCHAR(191) NOT NULL, observer_id VARCHAR(191) NOT NULL, observer_name VARCHAR(200), observer_role VARCHAR(60),
      visit_date DATE NOT NULL, term VARCHAR(40), class_name VARCHAR(40), section VARCHAR(10), subject VARCHAR(40), ratings TEXT NOT NULL, strengths TEXT, improve TEXT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, voided TINYINT(1) NOT NULL DEFAULT 0, void_reason TEXT, voided_by VARCHAR(200), voided_at DATETIME,
      reply TEXT, reply_at DATETIME, INDEX idx_apv_staff (staff_id))`;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_survey_done (term VARCHAR(40) NOT NULL, student_id VARCHAR(191) NOT NULL, teacher_id VARCHAR(191) NOT NULL, subject VARCHAR(40) NOT NULL, day DATE NOT NULL,
      PRIMARY KEY (term, student_id, teacher_id, subject))`;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_survey_answers (id VARCHAR(40) PRIMARY KEY, term VARCHAR(40) NOT NULL, teacher_id VARCHAR(191) NOT NULL, subject VARCHAR(40) NOT NULL, answers VARCHAR(40) NOT NULL,
      INDEX idx_apa_teacher (teacher_id, term))`;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_ratings (id VARCHAR(40) PRIMARY KEY, staff_id VARCHAR(191) NOT NULL, rating_month CHAR(7) NOT NULL, ratings TEXT NOT NULL, note TEXT,
      rated_by VARCHAR(200), rated_by_id VARCHAR(191), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_apr (staff_id, rating_month))`;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_training (id VARCHAR(40) PRIMARY KEY, staff_id VARCHAR(191) NOT NULL, title VARCHAR(200), hours DOUBLE, attended_on DATE, entered_by VARCHAR(200),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, voided TINYINT(1) NOT NULL DEFAULT 0, INDEX idx_apt_staff (staff_id))`;
    await sql`CREATE TABLE IF NOT EXISTS appraisal_plans (id VARCHAR(40) PRIMARY KEY, staff_id VARCHAR(191) NOT NULL, year_label VARCHAR(40), strengths TEXT, focus TEXT, actions TEXT, written_by VARCHAR(200),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, acknowledged_at DATETIME, INDEX idx_app_staff (staff_id))`;
    try { await sql`ALTER TABLE appraisal_survey_answers ADD COLUMN year_label VARCHAR(40) NULL`; } catch (_) { /* column already there */ }
    ready = true;
  }
  const rnd = (n) => crypto.randomBytes(n).toString('hex');
  const closed = (res) => res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true });
  const fail = (res, e, what) => { (log || console.error)(`appraisal ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const todayStr = () => (today ? today() : new Date().toISOString().slice(0, 10));
  const noImpersonation = (req, res) => {
    if (req.authUser && req.authUser.impersonatedBy) { res.status(403).json({ error: 'This cannot be done while using "Log in as" another person.' }); return false; }
    return true;
  };
  const settings = async () => {
    const rows = await sql`SELECT k, v FROM appraisal_settings`; const m = {};
    rows.forEach(r => { try { m[r.k] = JSON.parse(r.v); } catch (_) { m[r.k] = r.v; } });
    return normalizeSettings(m);
  };
  const ctx = async (req, res) => {
    if (!req.authUser) { res.status(401).json({ error: 'Please sign in.' }); return null; }
    if (!addonOn(ADDON.id)) { closed(res); return null; }
    await ensure();
    const role = req.authUser.role;
    const ov = (role === 'Student' || role === 'Parent') ? undefined : await getRoleOverride(role);
    if (ov && role !== 'Admin' && ov.staff_appraisal && ov.staff_appraisal.view === false) { res.status(403).json({ error: 'Your role does not have access to teacher profiles.' }); return null; }
    const me = (role === 'Student' || role === 'Parent') ? null : await getMyStaffRow(req.authUser.id);
    const all = !['Student', 'Parent'].includes(role) && canSeeAll(role, ov);
    /* a teacher's own "My Growth" is closed unless the school has switched it on (someone who records visits is a reviewer, not just a teacher) */
    const ownOff = !all && !['Student', 'Parent'].includes(role) && !canRecordVisit(role, ov) && !(await portalFlag('teacher', 'myGrowth'));
    return { role, ov, staffId: me ? String(me.id) : '', all, ownOff };
  };
  const growthOff = (c, res) => { if (c.ownOff) { res.status(403).json({ error: 'My Growth is not switched on for teachers yet. Please ask the Admin or Principal.', code: 'TEACHER_FEATURE_OFF' }); return true; } return false; };
  const visitRow = (r) => ({
    id: r.id, staffId: r.staff_id, observer: r.observer_name, observerRole: r.observer_role, date: String(r.visit_date).slice(0, 10), term: r.term,
    className: r.class_name, section: r.section, subject: r.subject, ratings: JSON.parse(r.ratings || '{}'), score: visitScore(JSON.parse(r.ratings || '{}')),
    strengths: r.strengths, improve: r.improve, voided: !!r.voided, voidReason: r.voided ? r.void_reason : '', reply: r.reply || '', replyAt: r.reply_at || null,
  });

  /* settings: everyone signed in may read the switches (the screen needs them); only a manager changes them */
  app.get('/api/appraisal/settings', async (req, res) => {
    try { const c = await ctx(req, res); if (!c) return; return res.json({ settings: c.all ? await settings() : withoutWeights(await settings()), questions: QUESTIONS, rubric: RUBRIC, answerWords: ANSWER_WORDS, ratingWords: RATING_WORDS }); }
    catch (e) { return fail(res, e, 'settings'); }
  });
  app.put('/api/appraisal/settings', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!canManage(c.role, c.ov)) return res.status(403).json({ error: 'Only the Admin or Principal can change these settings.' });
      const before = await settings();
      const next = normalizeSettings(Object.assign({}, before, req.body || {}, { weights: Object.assign({}, before.weights, (req.body || {}).weights || {}), groupWeights: mergeGW(before.groupWeights, (req.body || {}).groupWeights) }));
      for (const k of Object.keys(next)) await sql`INSERT INTO appraisal_settings (k, v) VALUES (${k}, ${JSON.stringify(next[k])}) ON DUPLICATE KEY UPDATE v = VALUES(v)`;
      if (JSON.stringify(before) !== JSON.stringify(next)) await auditNote(req.authUser.name, c.role, 'PUT', 'teacher-appraisal-settings', null, 'Appraisal settings changed', req.ip);
      return res.json({ settings: next });
    } catch (e) { return fail(res, e, 'settings save'); }
  });

  /* ---- class visits ---- */
  app.get('/api/appraisal/visits', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      const staffId = String(req.query.staffId || '');
      if (!c.all && staffId && staffId !== c.staffId) return res.status(403).json({ error: 'You can see only your own class visits.' });
      const who = c.all ? staffId : c.staffId;
      if (!c.all && !who) return res.json({ visits: [] });
      const rows = who ? await sql`SELECT * FROM appraisal_visits WHERE staff_id = ${who} ORDER BY visit_date DESC, created_at DESC`
        : await sql`SELECT * FROM appraisal_visits ORDER BY visit_date DESC, created_at DESC LIMIT 500`;
      return res.json({ visits: rows.map(r => visitRow(r)) });
    } catch (e) { return fail(res, e, 'visits'); }
  });
  app.post('/api/appraisal/visits', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!(await settings()).visits) return res.status(400).json({ error: 'Class visits are switched off.' });
      if (!canRecordVisit(c.role, c.ov)) return res.status(403).json({ error: 'You do not have permission to record class visits.' });
      const v = validateVisit(req.body, todayStr());
      if (v.error) return res.status(400).json({ error: v.error });
      if (v.ok.staffId === c.staffId) return res.status(403).json({ error: 'You cannot record a visit for yourself.' });
      const st = await sql`SELECT id FROM staff WHERE id = ${v.ok.staffId}`;
      if (!st.length) return res.status(400).json({ error: 'That teacher was not found.' });
      const dup = await sql`SELECT id FROM appraisal_visits WHERE staff_id = ${v.ok.staffId} AND observer_id = ${String(req.authUser.id)} AND visit_date = ${v.ok.date} AND subject = ${v.ok.subject} AND class_name = ${v.ok.className} AND voided = 0`;
      if (dup.length) return res.status(409).json({ error: 'You have already recorded this visit.' });
      const id = 'vis_' + rnd(8), term = (await settings()).term, o = v.ok;
      await sql`INSERT INTO appraisal_visits (id, staff_id, observer_id, observer_name, observer_role, visit_date, term, class_name, section, subject, ratings, strengths, improve)
        VALUES (${id}, ${o.staffId}, ${String(req.authUser.id)}, ${String(req.authUser.name || '').slice(0, 200)}, ${c.role}, ${o.date}, ${term}, ${o.className}, ${o.section}, ${o.subject}, ${JSON.stringify(o.ratings)}, ${o.strengths}, ${o.improve})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'teacher-appraisal-visit', id, `Class visit recorded for staff ${o.staffId}`, req.ip);
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'visit save'); }
  });
  app.post('/api/appraisal/visits/:id/void', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!canManage(c.role, c.ov)) return res.status(403).json({ error: 'Only the Admin or Principal can cancel a visit form.' });
      const reason = clean(req.body && req.body.reason, MAX.text);
      if (reason.length < 8) return res.status(400).json({ error: 'Write why this form is being cancelled.' });
      const r = (await sql`SELECT id, voided FROM appraisal_visits WHERE id = ${req.params.id}`)[0];
      if (!r) return res.status(404).json({ error: 'Not found.' });
      if (r.voided) return res.status(409).json({ error: 'Already cancelled.' });
      await sql`UPDATE appraisal_visits SET voided = 1, void_reason = ${reason}, voided_by = ${String(req.authUser.name || '').slice(0, 200)}, voided_at = NOW() WHERE id = ${req.params.id}`;
      await auditNote(req.authUser.name, c.role, 'POST', 'teacher-appraisal-visit-void', req.params.id, reason, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'visit void'); }
  });
  app.post('/api/appraisal/visits/:id/reply', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      if (!noImpersonation(req, res)) return;
      const r = (await sql`SELECT id, staff_id, reply FROM appraisal_visits WHERE id = ${req.params.id}`)[0];
      if (!r || !c.staffId || String(r.staff_id) !== c.staffId) return res.status(403).json({ error: 'You can reply only to a visit about you.' });
      if (r.reply) return res.status(409).json({ error: 'You have already replied to this visit.' });
      const text = clean(req.body && req.body.text, MAX.text);
      if (text.length < 3) return res.status(400).json({ error: 'Write your reply.' });
      await sql`UPDATE appraisal_visits SET reply = ${text}, reply_at = NOW() WHERE id = ${req.params.id}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'visit reply'); }
  });

  /* ---- student feedback ---- */
  // What this student (or parent) can rate now.
  app.get('/api/appraisal/survey/open', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!['Student', 'Parent'].includes(c.role)) return res.json({ open: false, items: [] });
      if (!(await portalFlag('parent', 'teacherFeedback'))) return res.json({ open: false, items: [] });
      const set = await settings();
      if (!set.survey || !set.surveyOpen) return res.json({ open: false, items: [] });
      const kids = await myStudents(req);
      const subjects = await kvGet('master-subjects', []);
      const staff = await sql`SELECT id, first_name, last_name FROM staff`;
      const nm = new Map(staff.map(s => [String(s.id), `${s.first_name || ''} ${s.last_name || ''}`.trim()]));
      const out = [];
      for (const k of kids) {
        const row = (await sql`SELECT class_name, section FROM students WHERE id = ${k.id}`)[0];
        if (!row || classNumber(row.class_name) < set.minClassNo) continue;
        for (const t of teachersOfStudent(subjects, row.class_name, row.section)) {
          const done = await sql`SELECT 1 AS x FROM appraisal_survey_done WHERE term = ${set.term} AND student_id = ${String(k.id)} AND teacher_id = ${t.teacherId} AND subject = ${t.subject}`;
          out.push({ studentId: String(k.id), studentName: k.name, teacherId: t.teacherId, teacherName: nm.get(t.teacherId) || 'Teacher', subject: t.subject, answered: done.length > 0 });
        }
      }
      return res.json({ open: true, term: set.term, items: out, questions: QUESTIONS, answerWords: ANSWER_WORDS });
    } catch (e) { return fail(res, e, 'survey open'); }
  });
  app.post('/api/appraisal/survey/submit', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!['Student', 'Parent'].includes(c.role)) return res.status(403).json({ error: 'Only a student or parent login can give feedback.' });
      if (!(await portalFlag('parent', 'teacherFeedback'))) return res.status(403).json({ error: 'Feedback is not switched on for the parent portal.' });
      if (!noImpersonation(req, res)) return;     // an Admin using "Log in as" must never answer for a child
      const set = await settings();
      if (!set.survey || !set.surveyOpen) return res.status(400).json({ error: 'Feedback is not open now.' });
      const b = req.body || {};
      const answers = validateSurveyAnswers(b.answers);
      if (!answers) return res.status(400).json({ error: 'Please answer every question.' });
      const kids = await myStudents(req);
      const kid = kids.find(k => String(k.id) === String(b.studentId));
      if (!kid) return res.status(403).json({ error: 'This child is not linked to your login.' });
      const row = (await sql`SELECT class_name, section FROM students WHERE id = ${kid.id}`)[0];
      if (!row || classNumber(row.class_name) < set.minClassNo) return res.status(403).json({ error: 'Feedback is not open for this class.' });
      const okT = teachersOfStudent(await kvGet('master-subjects', []), row.class_name, row.section).some(t => t.teacherId === String(b.teacherId) && t.subject === String(b.subject));
      if (!okT) return res.status(400).json({ error: 'That teacher does not teach this child.' });
      try {
        await sql`INSERT INTO appraisal_survey_done (term, student_id, teacher_id, subject, day) VALUES (${set.term}, ${String(kid.id)}, ${String(b.teacherId)}, ${String(b.subject)}, ${todayStr()})`;
      } catch (e) {
        if (e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062 || /Duplicate entry/i.test(String(e.message || '')))) return res.status(409).json({ error: 'Feedback for this teacher has already been given.' });
        throw e;
      }
      // the answer row carries NO student, NO time and NO class - it cannot be matched back to the "done" row above
      await sql`INSERT INTO appraisal_survey_answers (id, term, teacher_id, subject, answers, year_label) VALUES (${'sa_' + rnd(8)}, ${set.term}, ${String(b.teacherId)}, ${String(b.subject)}, ${answers.join('')}, ${appraisalYear(set, todayStr()).label})`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'survey submit'); }
  });
  const surveyFor = async (teacherId, label, set) => {
    // rows saved before the year label existed (NULL) count as the current year
    const rows = await sql`SELECT answers FROM appraisal_survey_answers WHERE teacher_id = ${teacherId} AND (year_label = ${label} OR year_label IS NULL)`;
    return aggregateSurvey(rows.map(r => ({ answers: String(r.answers).split('') })), set.minResponses);
  };

  /* ---- training and growth plan ---- */
  app.post('/api/appraisal/training', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!canManage(c.role, c.ov)) return res.status(403).json({ error: 'Only the Admin or Principal can record training.' });
      const v = validateTraining(req.body, todayStr());
      if (v.error) return res.status(400).json({ error: v.error });
      const id = 'trn_' + rnd(8);
      await sql`INSERT INTO appraisal_training (id, staff_id, title, hours, attended_on, entered_by) VALUES (${id}, ${v.ok.staffId}, ${v.ok.title}, ${v.ok.hours}, ${v.ok.date}, ${String(req.authUser.name || '').slice(0, 200)})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'teacher-appraisal-training', id, `${v.ok.hours} h: ${v.ok.title}`, req.ip);
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'training save'); }
  });
  app.post('/api/appraisal/training/:id/void', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!canManage(c.role, c.ov)) return res.status(403).json({ error: 'Only the Admin or Principal can cancel a training entry.' });
      await sql`UPDATE appraisal_training SET voided = 1 WHERE id = ${req.params.id}`;
      await auditNote(req.authUser.name, c.role, 'POST', 'teacher-appraisal-training-void', req.params.id, 'Training entry cancelled', req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'training void'); }
  });
  app.post('/api/appraisal/plans', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!canManage(c.role, c.ov)) return res.status(403).json({ error: 'Only the Admin or Principal can write a growth plan.' });
      const v = validatePlan(req.body);
      if (v.error) return res.status(400).json({ error: v.error });
      const id = 'pln_' + rnd(8), o = v.ok;
      await sql`INSERT INTO appraisal_plans (id, staff_id, year_label, strengths, focus, actions, written_by) VALUES (${id}, ${o.staffId}, ${o.year}, ${o.strengths}, ${o.focus}, ${o.actions}, ${String(req.authUser.name || '').slice(0, 200)})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'teacher-appraisal-plan', id, `Growth plan for staff ${o.staffId}`, req.ip);
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'plan save'); }
  });
  app.post('/api/appraisal/plans/:id/acknowledge', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      if (!noImpersonation(req, res)) return;
      const r = (await sql`SELECT staff_id, acknowledged_at FROM appraisal_plans WHERE id = ${req.params.id}`)[0];
      if (!r || !c.staffId || String(r.staff_id) !== c.staffId) return res.status(403).json({ error: 'This plan is not yours to acknowledge.' });
      if (r.acknowledged_at) return res.json({ ok: true });
      await sql`UPDATE appraisal_plans SET acknowledged_at = NOW() WHERE id = ${req.params.id}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'plan ack'); }
  });


  /* ---- the daily-duty factors: worked out here from the school's own records, so the browser cannot change them ---- */
  async function dutyData(ids, yr, set, t) {
    const out = {}; ids.forEach((id) => { out[id] = {}; });
    const want = new Set(ids.map(String));
    const safe = async (fn) => { try { return await fn(); } catch (e) { try { log('appraisal duty', e && e.message); } catch (_) { /* ignore */ } return null; } };
    const group = (rows, key) => { const m = new Map(); (rows || []).forEach((r) => { const k = String(r[key]); if (!want.has(k)) return; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); return m; };
    const json = (v, d) => { if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return d; } } return v == null ? d : v; };
    if (set.punch || set.leaves) {
      const att = await safe(() => sql.query(`SELECT staff_id, date, status, session FROM staff_attendance_records WHERE date >= $1 AND date <= $2`, [yr.start, t]));
      const reqs = set.leaves ? await safe(() => sql.query(`SELECT staff_id, from_date, to_date, reason FROM staff_leave_requests WHERE status = 'Approved'`, [])) : null;
      const ab = group(att, 'staff_id'), rb = group(reqs, 'staff_id');
      for (const id of ids) {
        const a = (ab.get(String(id)) || []).map((r) => ({ date: String(r.date).slice(0, 10), status: r.status, session: r.session }));
        if (att && set.punch) out[id].punch = punchPart(a);
        if (att && set.leaves) out[id].leaves = leavesPart(a, (rb.get(String(id)) || []).map((r) => ({ from: r.from_date, to: r.to_date, reason: r.reason })), { allowance: set.leaveAllowance, exemptWords: set.exemptWords });
      }
    }
    if (set.homework) {
      const cond = `COALESCE(NULLIF(h.due_date, ''), NULLIF(h.assigned_date, '')) >= $1 AND COALESCE(NULLIF(h.due_date, ''), NULLIF(h.assigned_date, '')) <= $2`;
      const items = await safe(() => sql.query(`SELECT h.id, h.staff_id, h.class_name, h.section, h.title, COALESCE(NULLIF(h.due_date, ''), NULLIF(h.assigned_date, '')) AS due FROM homework_items h WHERE ${cond}`, [yr.start, t]));
      const marks = items && await safe(() => sql.query(`SELECT m.homework_id, m.status, m.marked_at FROM homework_marks m JOIN homework_items h ON h.id = m.homework_id WHERE m.status IS NOT NULL AND ${cond}`, [yr.start, t]));
      const size = items && await safe(() => sql.query(`SELECT class_name, section, COUNT(*) AS c FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active') GROUP BY class_name, section`, []));
      if (items && marks && size) {
        const sz = new Map(size.map((r) => [r.class_name + '|' + r.section, Number(r.c)]));
        const mk = new Map(); marks.forEach((m) => { if (!mk.has(m.homework_id)) mk.set(m.homework_id, []); mk.get(m.homework_id).push({ status: m.status, at: m.marked_at ? new Date(m.marked_at).toISOString() : '' }); });
        const by = group(items, 'staff_id');
        for (const id of ids) out[id].homework = homeworkPart((by.get(String(id)) || []).map((h) => ({ id: h.id, title: h.title, className: h.class_name, section: h.section, dueDate: h.due, strength: sz.get(h.class_name + '|' + h.section) || 0, marked: mk.get(h.id) || [] })).filter((h) => h.strength > 0), t, { markDays: set.homeworkMarkDays });
      }
    }
    if (set.marks) {
      const exams = await safe(() => sql.query(`SELECT id, name, end_date, class_subjects FROM exam_defs`, []));
      const subs = exams && await safe(() => sql.query(`SELECT name, class_name, section_staff FROM subjects`, []));
      const fin = exams && await safe(() => sql.query(`SELECT exam_id, class_name, section, subject, finalized_at FROM marks_finalized`, []));
      if (exams && subs && fin) {
        const fm = new Map(fin.map((f) => [[f.exam_id, f.class_name, f.section, String(f.subject).toLowerCase()].join('|'), f.finalized_at]));
        const teach = new Map();   // class|section|subject -> staff ids
        subs.forEach((r) => { const ss = json(r.section_staff, {}) || {}; for (const [sec, list] of Object.entries(ss)) teach.set([r.class_name, sec, String(r.name).toLowerCase()].join('|'), Array.isArray(list) ? list.map(String) : []); });
        const per = new Map(ids.map((id) => [String(id), []]));
        for (const ex of exams) {
          const end = String(ex.end_date || '').slice(0, 10); if (!isIsoDate(end) || end < yr.start) continue;
          const due = new Date(Date.parse(end + 'T00:00:00Z') + set.marksDueDays * 86400000).toISOString().slice(0, 10);
          const cs = json(ex.class_subjects, {}) || {};
          for (const [key, list] of Object.entries(cs)) {
            const [cn, sec] = key.split('||'); if (!cn || !sec || !Array.isArray(list)) continue;
            for (const sub of list) {
              const nm = String(sub && sub.name || ''); if (!nm) continue;
              const fa = fm.get([ex.id, cn, sec, nm.toLowerCase()].join('|'));
              for (const sid of teach.get([cn, sec, nm.toLowerCase()].join('|')) || []) if (per.has(sid)) per.get(sid).push({ examName: ex.name, className: cn, section: sec, subject: nm, due, finalizedAt: fa ? new Date(fa).toISOString() : null });
            }
          }
        }
        for (const id of ids) out[id].marks = marksPart(per.get(String(id)) || [], t);
      }
    }
    if (set.learning) {
      const cases = await safe(() => sql.query(`SELECT c.*, s.class_name AS stu_class, s.first_name, s.last_name FROM ls_cases c LEFT JOIN students s ON s.id = c.student_id WHERE c.start_date >= $1 AND c.status <> 'watch'`, [yr.start]));
      if (cases) {
        const ck = (await safe(() => sql.query(`SELECT case_id, sess_date FROM ls_checkins`, []))) || [], ts = (await safe(() => sql.query(`SELECT case_id, kind, week_no AS week, score, total, taken_on FROM ls_tests`, []))) || [];
        const ckBy = new Map(), tsBy = new Map();
        ck.forEach((x) => { if (!ckBy.has(x.case_id)) ckBy.set(x.case_id, []); ckBy.get(x.case_id).push({ date: x.sess_date }); });
        ts.forEach((x) => { if (!tsBy.has(x.case_id)) tsBy.set(x.case_id, []); tsBy.get(x.case_id).push({ kind: x.kind, week: Number(x.week), score: x.score, total: x.total, taken_on: x.taken_on }); });
        const by = group(cases, 'owner_staff_id');
        for (const id of ids) out[id].learning = learningPart((by.get(String(id)) || []).map((c) => ({ status: c.status, tier: Number(c.tier), subject: c.subject, skill: c.skill || '', startDate: c.start_date, reviewOn: c.review_on, baselineLevel: c.baseline_level == null ? null : Number(c.baseline_level), targetLevel: c.target_level == null ? null : Number(c.target_level),
          className: c.stu_class || '', name: [c.first_name, c.last_name].filter(Boolean).join(' ') || 'A child', parentTold: !!Number(c.parent_told), closeReason: c.close_reason || '', checkins: ckBy.get(c.id) || [], tests: tsBy.get(c.id) || [] })), t);
      }
    }
    if (set.rating) {
      const rr = await safe(() => sql.query(`SELECT staff_id, rating_month, ratings, note FROM appraisal_ratings WHERE rating_month >= $1`, [String(yr.start).slice(0, 7)]));
      const rb = group(rr, 'staff_id');
      for (const id of ids) { const rows = (rb.get(String(id)) || []).map((r) => ({ month: r.rating_month, ratings: json(r.ratings, {}), note: r.note || '' })); if (rows.length) out[id].rating = ratingPart(rows); }
    }
    return out;
  }

  async function personFor(id, set, yr, duty, designation) {
    const visits = (await sql`SELECT * FROM appraisal_visits WHERE staff_id = ${id} AND visit_date >= ${yr.start}`).map(r => ({ observerId: r.observer_id, voided: !!r.voided, ratings: JSON.parse(r.ratings || '{}') }));
    const training = await sql`SELECT hours FROM appraisal_training WHERE staff_id = ${id} AND voided = 0 AND attended_on >= ${yr.start}`;
    const plan = (await sql`SELECT id, year_label, strengths, focus, actions, written_by, created_at, acknowledged_at FROM appraisal_plans WHERE staff_id = ${id} ORDER BY created_at DESC LIMIT 1`)[0] || null;
    return {
      group: calcLib().groupOf(designation, set.staffGroups && set.staffGroups[id], set),
      visits: set.visits ? aggregateVisits(visits) : null,
      survey: set.survey ? await surveyFor(id, yr.label, set) : null,
      trainingHours: training.reduce((a, r) => a + Number(r.hours || 0), 0),
      duty: duty[id] || {},
      plan: plan ? { id: plan.id, year: plan.year_label, strengths: plan.strengths, focus: plan.focus, actions: plan.actions, by: plan.written_by, at: plan.created_at, acknowledgedAt: plan.acknowledged_at || null } : null,
    };
  }

  /* A teacher's score is put together here so the weights never leave the server. Everything the server itself holds (visits, feedback,
     punch-in, leaves, homework, marks entry, Learning Support) is taken from the records, never from the browser, so asking again with
     made-up numbers cannot be used to work the weights out. Only what the server cannot see (marks results, syllabus, Spoken English) is
     accepted from the screen, and a teacher can ask only a few times a minute. */
  const askLog = new Map();
  const tooMany = (uid) => { const now = Date.now(), r = (askLog.get(uid) || []).filter(t => now - t < 60000); r.push(now); askLog.set(uid, r); return r.length > 12; };
  app.post('/api/appraisal/compose', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      if (['Student', 'Parent'].includes(c.role)) return res.status(403).json({ error: 'Not available.' });
      if (c.all) return res.status(400).json({ error: 'Managers work the score out on their own screen.' });
      if (!c.staffId) return res.json({ composite: composeHidden({}, await settings()) });
      if (tooMany(String(req.authUser.id))) return res.status(429).json({ error: 'Please wait a minute and try again.' });
      const set = await settings(), yr = appraisalYear(set, todayStr());
      const duty = await dutyData([c.staffId], yr, set, todayStr());
      const dz = (await sql`SELECT designation FROM staff WHERE id = ${c.staffId}`)[0];
      const p = await personFor(c.staffId, set, yr, duty, dz && dz.designation);
      if (p.group === 'excluded') return res.json({ composite: composeHidden({}, set, 'excluded') });
      const given = (req.body && req.body.parts) || {};
      const fromScreen = (k) => (given[k] && given[k].score !== null && given[k].score !== undefined ? { score: given[k].score } : null);
      const dd = p.duty || {}, sc = (x) => (x && x.score !== null && x.score !== undefined ? { score: x.score } : null);
      const lib = calcLib();
      const parts = {
        results: fromScreen('results'), record: fromScreen('record'), spoken: fromScreen('spoken'),
        visits: p.visits && p.visits.avg != null ? { score: lib.fromFour(p.visits.avg) } : null,
        survey: p.survey && !p.survey.hidden && p.survey.avg != null ? { score: lib.fromFour(p.survey.avg) } : null,
        learning: sc(dd.learning), rating: sc(dd.rating), homework: sc(dd.homework), punch: sc(dd.punch), marks: sc(dd.marks), leaves: sc(dd.leaves),
      };
      return res.json({ composite: composeHidden(parts, set, p.group), group: p.group });
    } catch (e) { return fail(res, e, 'compose'); }
  });

  /* ---- monthly rating of non-teaching staff and specialists by their supervisor ---- */
  app.get('/api/appraisal/ratings', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      if (['Student', 'Parent'].includes(c.role)) return res.status(403).json({ error: 'Not available.' });
      const staffId = c.all ? String(req.query.staffId || '') : c.staffId;
      if (!c.all && req.query.staffId && String(req.query.staffId) !== c.staffId) return res.status(403).json({ error: 'You can see only your own ratings.' });
      if (!staffId) return res.json({ ratings: [], items: RATING_ITEMS });
      const rows = await sql`SELECT id, staff_id, rating_month, ratings, note, rated_by, created_at FROM appraisal_ratings WHERE staff_id = ${staffId} ORDER BY rating_month DESC`;
      return res.json({ items: RATING_ITEMS, ratings: rows.map(r => ({ id: r.id, month: r.rating_month, ratings: typeof r.ratings === 'string' ? JSON.parse(r.ratings || '{}') : (r.ratings || {}), note: r.note || '', by: r.rated_by || '', at: r.created_at })) });
    } catch (e) { return fail(res, e, 'ratings'); }
  });
  app.post('/api/appraisal/ratings', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!(await settings()).rating) return res.status(400).json({ error: 'Monthly ratings are switched off.' });
      if (!canRecordVisit(c.role, c.ov)) return res.status(403).json({ error: 'You do not have permission to record staff ratings.' });
      const v = validateRating(req.body, todayStr().slice(0, 7));
      if (v.error) return res.status(400).json({ error: v.error });
      const o = v.ok;
      if (o.staffId && o.staffId === c.staffId) return res.status(403).json({ error: 'You cannot rate yourself.' });
      const st = (await sql`SELECT id, designation FROM staff WHERE id = ${o.staffId}`)[0];
      if (!st) return res.status(400).json({ error: 'That staff member was not found.' });
      const set = await settings();
      if (calcLib().groupOf(st.designation, set.staffGroups && set.staffGroups[o.staffId], set) === 'excluded') return res.status(400).json({ error: 'This person is not part of the appraisal.' });
      const dup = await sql`SELECT id FROM appraisal_ratings WHERE staff_id = ${o.staffId} AND rating_month = ${o.month}`;
      if (dup.length) return res.status(409).json({ error: 'This month is already rated. A rating is written once and cannot be edited.' });
      const id = 'rat_' + rnd(8);
      await sql`INSERT INTO appraisal_ratings (id, staff_id, rating_month, ratings, note, rated_by, rated_by_id) VALUES (${id}, ${o.staffId}, ${o.month}, ${JSON.stringify(o.ratings)}, ${o.note}, ${String(req.authUser.name || '').slice(0, 200)}, ${String(req.authUser.id)})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'teacher-appraisal-rating', id, `Monthly rating ${o.month} recorded for staff ${o.staffId}`, req.ip);
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'rating save'); }
  });

  /* ---- one summary the screen turns into profiles. A teacher gets only their own row; managers get everyone. ---- */
  app.get('/api/appraisal/summary', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      if (['Student', 'Parent'].includes(c.role)) return res.status(403).json({ error: 'Not available.' });
      const set = await settings();
      const wanted = c.all ? null : (c.staffId ? [c.staffId] : []);
      if (wanted && !wanted.length) return res.json({ settings: c.all ? set : withoutWeights(set), people: {}, ranking: false });
      const yr = appraisalYear(set, todayStr());
      const staff = await sql`SELECT id, designation FROM staff`;
      const desig = new Map(staff.map(s => [String(s.id), s.designation]));
      const ids = (wanted || staff.map(s => String(s.id)));
      const duty = await dutyData(ids, yr, set, todayStr());
      const people = {};
      for (const id of ids) people[id] = await personFor(id, set, yr, duty, desig.get(String(id)));
      return res.json({ settings: c.all ? set : withoutWeights(set), year: yr, people, ranking: set.ranking && canSeeRanking(c.role) });
    } catch (e) { return fail(res, e, 'summary'); }
  });
  app.get('/api/appraisal/training', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return; if (growthOff(c, res)) return;
      const staffId = c.all ? String(req.query.staffId || '') : c.staffId;
      if (!c.all && req.query.staffId && String(req.query.staffId) !== c.staffId) return res.status(403).json({ error: 'You can see only your own training.' });
      if (!staffId) return res.json({ training: [] });
      const rows = await sql`SELECT id, title, hours, attended_on, entered_by FROM appraisal_training WHERE staff_id = ${staffId} AND voided = 0 ORDER BY attended_on DESC`;
      return res.json({ training: rows.map(r => ({ id: r.id, title: r.title, hours: Number(r.hours), date: String(r.attended_on).slice(0, 10), by: r.entered_by })) });
    } catch (e) { return fail(res, e, 'training list'); }
  });
}

// deploy-sync 2026-12-31
