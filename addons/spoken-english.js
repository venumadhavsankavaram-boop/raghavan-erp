/* Spoken English add-on (optional, plan-gated): one standard spoken-English and grammar course for students (Classes 1-10)
   and teachers. Four levels (Starter, Explorer, Achiever, Leader on the CEFR scale), 8 units x 4 lessons per level, nine skills.

   Why it is built this way
   - No AI. Content is fixed (JSON files in ./spoken-english/, edited by the Principal on screen), and every exercise the
     system marks is marked here, on the server, by plain rules that are unit-tested (tests/spoken-english.test.mjs).
     The browser gets a lesson WITHOUT its answers and sends the learner's answers back; it never decides a mark.
   - Teachers go first: the student course stays closed until the school switches it on (Settings).
   - Who may do what is a small permission matrix of its own (student, parent, teacher, class teacher, English teacher,
     Principal, Admin), saved per school and enforced here. Roles & Permissions can also hide the whole module from a role.
   - Every number on a dashboard can be opened to the people behind it (/api/spoken/people).
   - Changes that matter (a level confirmed or changed, a mark overridden, a lesson edited, a level marked Reviewed) are
     saved with who, when, the old value and the reason.
   - Every setting is per school, because each school decides its own limits, targets and timings.
   The screens are public/modules/95-spoken-english-ui.js.
   Voice notes (Phase 2): a learner records a 20-60 second answer to the unit's speaking prompt; the teacher listens and marks it
   on the rubric (1-4 on four skills, descriptor beside every score). Children's recordings need a parent's consent first (this
   purpose only, can be withdrawn, and withdrawing deletes the recordings). Recordings are kept for the school's retention period
   (default 60 days) and then deleted; scores and comments stay. Every listen, mark, change and deletion is logged. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ADDON = {
  id: 'spoken',
  moduleKey: 'spoken_english',
  kvKeys: [],
  scripts: ['95-spoken-english-ui.js', '96-spoken-english-media.js', '97-spoken-english-voice.js'],
};

/* ---------- fixed lists ---------- */
export const LEVELS = ['F', 'L1', 'L2', 'L3'];
// Our own level names (Venu 2026-12-18: nothing should look borrowed). A school can set its own in Settings (levelNames).
export const LEVEL_NAMES = { F: 'Starter', L1: 'Explorer', L2: 'Achiever', L3: 'Leader' };
export const LEVEL_NAMES_TE = { F: 'ఆరంభం', L1: 'అన్వేషి', L2: 'సాధకులు', L3: 'నాయకులు' };
/** The level names a school shows: its own where it set one, else ours. */
export function levelNamesFor(settings) {
  const own = (settings && settings.levelNames) || {};
  return { en: Object.fromEntries(LEVELS.map(k => [k, own[k] || LEVEL_NAMES[k]])), te: Object.fromEntries(LEVELS.map(k => [k, own[k] || LEVEL_NAMES_TE[k]])) };
}
export const CEFR = { student: { F: 'Pre-A1', L1: 'A1', L2: 'A2', L3: 'A2+ to B1' }, teacher: { F: 'A1', L1: 'A2', L2: 'B1', L3: 'B2' } };
export const SKILLS = [
  { key: 'pronunciation', en: 'Pronunciation', te: 'ఉచ్చారణ' },
  { key: 'stress', en: 'Word stress', te: 'పదంలో ఒత్తిడి' },
  { key: 'intonation', en: 'Intonation', te: 'స్వర హెచ్చుతగ్గులు' },
  { key: 'grammar', en: 'Grammar', te: 'వ్యాకరణం' },
  { key: 'vocabulary', en: 'Vocabulary', te: 'పదజాలం' },
  { key: 'spelling', en: 'Spelling', te: 'స్పెల్లింగ్' },
  { key: 'listening', en: 'Listening', te: 'వినడం' },
  { key: 'reading', en: 'Reading', te: 'చదవడం' },
  { key: 'fluency', en: 'Fluency', te: 'ధారాళంగా మాట్లాడటం' },
];
const SKILL_KEYS = SKILLS.map(s => s.key);
export const ITEM_TYPES = ['pick', 'truefalse', 'match', 'type', 'order', 'dictation'];
const DEFAULT_POINTS = { pick: 1, truefalse: 1, match: 1 /* per pair */, type: 2, order: 2, dictation: 3 };

/* The permission matrix. Rows are what someone can do, columns are who. Admin always has everything. */
export const AUDIENCES = [
  { key: 'student', en: 'Student' }, { key: 'parent', en: 'Parent' }, { key: 'teacher', en: 'Teacher' },
  { key: 'classTeacher', en: 'Class teacher' }, { key: 'englishTeacher', en: 'English teacher' },
  { key: 'principal', en: 'Principal' }, { key: 'admin', en: 'Admin' },
];
export const CAPS = [
  { key: 'learn', en: 'Take lessons and the placement test (a parent login: the child practises on the parent\'s phone)' },
  { key: 'seeOwn', en: 'See own progress, score cards and mistakes library' },
  { key: 'seeChild', en: 'See own child\'s progress (parent)' },
  { key: 'seeClass', en: 'See the students of own classes by name, with their skill profile and gaps' },
  { key: 'assign', en: 'Give class assignments with a due date and minimum score' },
  { key: 'confirmLevel', en: 'Confirm or change a student\'s level (reason saved)' },
  { key: 'editPlan', en: 'Add or remove a lesson in a learner\'s personal plan (reason saved)' },
  { key: 'markVoice', en: 'Listen to and mark voice notes on the rubric (own classes; teachers\' notes: Principal, Admin and named assessors)' },
  { key: 'seeAll', en: 'See every student and teacher by name, school summary and reports' },
  { key: 'compulsory', en: 'Set compulsory modules for teachers with due dates' },
  { key: 'overrideMarks', en: 'Change a mark (old mark and reason saved, learner sees both)' },
  { key: 'editContent', en: 'Edit lesson content' },
  { key: 'reviewContent', en: 'Mark a level "Reviewed" before learners see it' },
  { key: 'settings', en: 'Change the Spoken English settings for the school' },
];
const T = true;
export const DEFAULT_MATRIX = {
  student: { learn: T, seeOwn: T },
  parent: { learn: T, seeChild: T },
  teacher: { learn: T, seeOwn: T },
  classTeacher: { learn: T, seeOwn: T, seeClass: T, assign: T, confirmLevel: T, editPlan: T },
  englishTeacher: { learn: T, seeOwn: T, seeClass: T, assign: T, confirmLevel: T, editPlan: T, markVoice: T },
  principal: { learn: T, seeOwn: T, seeClass: T, assign: T, confirmLevel: T, editPlan: T, markVoice: T, seeAll: T, compulsory: T, overrideMarks: T, editContent: T, reviewContent: T, settings: T },
  admin: Object.fromEntries(CAPS.map(c => [c.key, true])),
};

/* Per-school settings. Every value here can be changed by the school (Venu: "provide options to customise them"). */
export const DEFAULT_SETTINGS = {
  studentsOpen: false,          // teachers go first: students start only when the school opens the student course
  teachersOpen: false,          // hidden from teachers too until the school opens it (Venu: nobody but Admin/Principal sees it until the course is complete and tested)
  onlyReviewed: true,           // RAGHAVAN: true (the reviewing school). on: the Principal approves each lesson and learners see a level once it is Reviewed (Raghavan reviews; other schools get finished content, Venu 18 Dec 2026)
  dailyMinutes: 20,             // the daily plan: about 20 minutes, then "done for today"
  dailyLimitOn: false,          // no hard limit by default; the school can switch one on
  maxLessonsPerDay: 3,          // used only when dailyLimitOn is on
  retentionDays: 60,            // voice recordings: kept this many days, then the sound is deleted (the scores and comments stay)
  voiceOn: true,                // voice notes switched on (children still need a parent's consent first)
  voicePerWeek: 1,              // target: voice notes a week
  voiceMinSeconds: 20,          // shortest and longest recording
  voiceMaxSeconds: 60,
  voiceLevelUpCount: 3,         // level-up needs the last N marked voice notes...
  voiceLevelUpAvg: 3,           // ...to average at least this (out of 4)
  spotCheckPerMonth: 5,         // the Principal re-listens to this many marked notes a month (fair marking)
  voiceAssessorIds: [],         // staff who may mark teachers' voice notes (besides the Principal and Admin)
  rubric: null,                 // null = the standard rubric below; the Principal can change the words (CBSE alignment is the Principal's call)
  growthOn: true,               // Teacher Growth: a Spoken English part for teachers who take the course. It only ever ADDS (Venu): it is counted only when it raises the score
  growthWeight: 10,             // its weight next to the other Teacher Growth parts
  reportMinStudents: 20,        // admissions figures: a percentage is shown only when at least this many children are counted
  leaderboard: false,           // no class ranking unless the school switches it on
  slotMinutesPerDay: 15,        // the daily English slot in the timetable
  slotPeriod: '',               // which period, in the school's own words (for example "Period 1, after assembly")
  labPeriodsPerWeek: 1,
  reviewHoursPerWeek: 2,        // Principal's review time, used to pace the content packs
  lessonsPerWeek: { F: 3, L1: 3, L2: 3, L3: 3, T: 2 },
  minScore: { F: 60, L1: 70, L2: 70, L3: 75, T: 75 },
  termPoints: { F: 400, L1: 600, L2: 700, L3: 800, T: 500 },
  unitsPerTerm: 3,
  testOutPct: 80,               // a unit check at or above this marks the unit as mastered
  levelSkipAfter: 3,            // units passed in a row on the unit check before a level-skip test is offered
  teluguHints: true,
  reminders: false,             // no automatic messages unless the school switches reminders on
  termLabel: 'Term 1',
  termStart: '',
  englishTeacherIds: [],        // staff the school names as English teachers (as well as anyone teaching an English subject)
  // Teachers who skip Spoken English (Venu: Telugu, Hindi and PET teachers must not be affected). A skipped teacher does not see
  // the teachers' course, is not counted in any figure or list, gets no compulsory work, and never gets a Spoken English line in Teacher Growth.
  skipSubjects: ['Telugu', 'Hindi', 'Sanskrit', 'Urdu', 'Physical Education', 'PET', 'PT', 'Games', 'Sports', 'Yoga', 'Drawing', 'Art', 'Music', 'Dance'],
  skipStaffIds: [],             // the Principal skips these teachers by name
  includeStaffIds: [],          // ...and always includes these (for example a Telugu teacher who also teaches English)
  teachingStaffOnly: true,      // drivers, helpers, office staff (no subject, no class, not called Teacher) are never counted
  // Four-part lessons: Tune In, Read Out, Talk Time, Pen It Down. Talk Time and Pen It Down go to a mentor to approve.
  fourParts: true,              // show the four parts in lessons that have them
  readAloudReview: true,        // Read Out recordings also go to the mentor (off = the learner only practises and listens back)
  partsForStudents: true,       // students get the Talk Time and Pen It Down parts too (children still need a parent's consent to record)
  approvalBeforeNext: false,    // off = the learner can go on while the mentor checks; on = the next lesson waits for approval
  includePrePrimary: false,     // off: Nursery, LKG, UKG and Baby Class are not part of the student course (not shown, not counted)
  starterNoTyping: true,        // Starter level (Classes 1-2): tap letter or word tiles instead of typing, and write Pen It Down in the notebook
  speakToComplete: true,        // a lesson with Talk Time counts as done only after the Talk Time recording is SENT (not yet approved).
                                // Children without a parent's consent (or with voice notes or student parts off) finish on the quiz alone.
  writeMinWords: { T: 40, S: 15 },  // shortest Pen It Down answer (a lesson can ask for more)
  partNames: { listen: '', read: '', speak: '', write: '' },
  board: 'CBSE',                // the school's board for the student course links (CBSE, AP, TS ...); a per-school setting
  levelNames: { F: '', L1: '', L2: '', L3: '' },  // a school's own names for the four levels (empty = Starter, Explorer, Achiever, Leader)  // a school's own names for the four parts (empty = the built-in names)
  clearVoice: true,             // lessons are read by the recorded clear voice (addons/spoken-english-voice); off = the phone's own voice
  readPace: 100,                // reading speed in per cent of the recorded (steady) speed
  introVideo: '',               // a school's own welcome video for the course (YouTube or an https video link)
};

const MAX = { text: 600, label: 60, reason: 400 };
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const intIn = (v, lo, hi, d) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : d; };
const pick = (o, k) => (o && typeof o === 'object' ? o[k] : undefined);

/** "7th Class" / "Class 10" -> 7 / 10. LKG, UKG, Nursery -> 0. */
export function classNumber(name) { const m = /(\d{1,2})/.exec(String(name || '')); return m ? Number(m[1]) : 0; }
/** The usual starting level for a class, before the placement test (class is only a guide). */
/** Nursery, LKG, UKG, Baby Class, Pre-KG, Play school: no class number. They skip the course unless the school includes them. */
export function isPrePrimary(name) { const n = String(name || ''); return classNumber(n) === 0 && /(nursery|lkg|ukg|\bkg\b|baby|pre[-\s]?k|pre[-\s]?primary|play)/i.test(n); }
export function levelForClass(name) { const n = classNumber(name); return n >= 9 ? 'L3' : n >= 6 ? 'L2' : n >= 3 ? 'L1' : 'F'; }

const idList = (v) => (Array.isArray(v) ? Array.from(new Set(v.map(x => clean(x, 191)).filter(Boolean))).slice(0, 500) : []);
const wordIn = (text, word) => { const w = String(word || '').trim().toLowerCase(); if (!w) return false; const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp('(^|[^a-z])' + esc + '($|[^a-z])', 'i').test(String(text || '')); };

/** Does this staff member take the teachers' Spoken English course (and count in its figures)?
 *  person = { id, designation, department, subjects: [subject names they teach], classTeacher: bool, loginRole: their ERP sign-in role }. Returns { takes, reason }. */
export function teacherTakesCourse(person, settings) {
  const s = settings || {}; const p = person || {}; const id = String(p.id || '');
  const subjects = (p.subjects || []).map(String).filter(Boolean);
  const skipWords = Array.isArray(s.skipSubjects) ? s.skipSubjects : DEFAULT_SETTINGS.skipSubjects;
  const isSkipSubject = (name) => skipWords.some(w => wordIn(name, w));
  if ((s.includeStaffIds || []).includes(id)) return { takes: true, reason: 'Included by the school' };
  if ((s.skipStaffIds || []).includes(id)) return { takes: false, reason: 'Skipped by the school' };
  if ((s.englishTeacherIds || []).includes(id) || subjects.some(n => /english/i.test(n))) return { takes: true, reason: 'Teaches English' };
  const role = (p.designation || '') + ' ' + (p.department || '');
  const roleSkip = skipWords.find(w => wordIn(role, w));
  if (roleSkip) return { takes: false, reason: roleSkip + ' teacher' };
  if (subjects.length && subjects.every(isSkipSubject)) return { takes: false, reason: 'Teaches only ' + Array.from(new Set(subjects)).join(', ') };
  if (!subjects.length && !p.classTeacher && p.loginRole !== 'Teacher' && s.teachingStaffOnly !== false && !/teach|faculty|lecturer|tutor/i.test(role)) return { takes: false, reason: 'Not teaching staff' };
  return { takes: true, reason: '' };
}

/** "Use the recommended setup": every setting back to its recommended value, but the school's own choices stay
    (open or not, approval, board, names, video, people lists, rubric and term dates). */
export const KEEP_ON_RECOMMENDED = ['teachersOpen', 'studentsOpen', 'onlyReviewed', 'board', 'levelNames', 'partNames', 'introVideo', 'englishTeacherIds', 'skipSubjects',
  'skipStaffIds', 'includeStaffIds', 'voiceAssessorIds', 'rubric', 'termLabel', 'termStart', 'slotPeriod', 'includePrePrimary'];
export function recommendedSettings(current) {
  const cur = normalizeSettings(current || {}); const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const k of KEEP_ON_RECOMMENDED) if (k in cur) out[k] = cur[k];
  return normalizeSettings(out);
}
export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_SETTINGS;
  const perLevel = (obj, dflt, lo, hi) => { const o = {}; for (const k of Object.keys(dflt)) o[k] = intIn(pick(obj, k), lo, hi, dflt[k]); return o; };
  const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : d[k]);
  return {
    studentsOpen: bool('studentsOpen'), teachersOpen: bool('teachersOpen'), onlyReviewed: bool('onlyReviewed'),
    dailyMinutes: intIn(s.dailyMinutes, 5, 120, d.dailyMinutes), dailyLimitOn: bool('dailyLimitOn'), maxLessonsPerDay: intIn(s.maxLessonsPerDay, 1, 20, d.maxLessonsPerDay),
    retentionDays: intIn(s.retentionDays, 7, 365, d.retentionDays), leaderboard: bool('leaderboard'),
    slotMinutesPerDay: intIn(s.slotMinutesPerDay, 0, 90, d.slotMinutesPerDay), slotPeriod: clean(s.slotPeriod, MAX.label), labPeriodsPerWeek: intIn(s.labPeriodsPerWeek, 0, 10, d.labPeriodsPerWeek),
    reviewHoursPerWeek: intIn(s.reviewHoursPerWeek, 0, 40, d.reviewHoursPerWeek),
    lessonsPerWeek: perLevel(s.lessonsPerWeek, d.lessonsPerWeek, 0, 14),
    minScore: perLevel(s.minScore, d.minScore, 30, 100),
    termPoints: perLevel(s.termPoints, d.termPoints, 0, 5000),
    unitsPerTerm: intIn(s.unitsPerTerm, 1, 8, d.unitsPerTerm),
    testOutPct: intIn(s.testOutPct, 50, 100, d.testOutPct), levelSkipAfter: intIn(s.levelSkipAfter, 2, 8, d.levelSkipAfter),
    teluguHints: bool('teluguHints'), reminders: bool('reminders'),
    termLabel: clean(s.termLabel, MAX.label) || d.termLabel, termStart: isIsoDate(s.termStart) ? s.termStart : '',
    englishTeacherIds: idList(s.englishTeacherIds),
    skipSubjects: Array.isArray(s.skipSubjects) ? Array.from(new Set(s.skipSubjects.map(x => clean(x, 40)).filter(Boolean))).slice(0, 60) : d.skipSubjects.slice(),
    skipStaffIds: idList(s.skipStaffIds), includeStaffIds: idList(s.includeStaffIds),
    teachingStaffOnly: bool('teachingStaffOnly'),
    voiceOn: bool('voiceOn'), voicePerWeek: intIn(s.voicePerWeek, 0, 7, d.voicePerWeek),
    voiceMinSeconds: intIn(s.voiceMinSeconds, 5, 120, d.voiceMinSeconds),
    voiceMaxSeconds: Math.max(intIn(s.voiceMaxSeconds, 20, 300, d.voiceMaxSeconds), intIn(s.voiceMinSeconds, 5, 120, d.voiceMinSeconds) + 10),
    voiceLevelUpCount: intIn(s.voiceLevelUpCount, 1, 10, d.voiceLevelUpCount), voiceLevelUpAvg: intIn(s.voiceLevelUpAvg, 1, 4, d.voiceLevelUpAvg),
    spotCheckPerMonth: intIn(s.spotCheckPerMonth, 0, 50, d.spotCheckPerMonth),
    voiceAssessorIds: idList(s.voiceAssessorIds),
    rubric: normalizeRubric(s.rubric),
    growthOn: bool('growthOn'), growthWeight: intIn(s.growthWeight, 1, 50, d.growthWeight),
    reportMinStudents: intIn(s.reportMinStudents, 5, 500, d.reportMinStudents),
    clearVoice: bool('clearVoice'), readPace: intIn(s.readPace, 70, 110, d.readPace),
    fourParts: bool('fourParts'), readAloudReview: bool('readAloudReview'), partsForStudents: bool('partsForStudents'), approvalBeforeNext: bool('approvalBeforeNext'), speakToComplete: bool('speakToComplete'), starterNoTyping: bool('starterNoTyping'), includePrePrimary: bool('includePrePrimary'),
    writeMinWords: perLevel(s.writeMinWords, d.writeMinWords, 1, 400),
    board: Object.keys(BOARDS.boards).includes(String(s.board || '')) ? String(s.board) : (Object.keys(BOARDS.boards)[0] || 'CBSE'),
    levelNames: Object.fromEntries(['F', 'L1', 'L2', 'L3'].map(k => [k, clean((s.levelNames || {})[k], 30)])),
    partNames: Object.fromEntries(['listen', 'read', 'speak', 'write'].map(k => [k, clean((s.partNames || {})[k], 30)])),
    introVideo: videoEmbed(s.introVideo) ? clean(s.introVideo, 300) : '',
  };
}

/* ---------- voice notes: rubric and marking rules ---------- */
export const DEFAULT_RUBRIC = [
  { key: 'pronunciation', en: 'Pronunciation', te: 'ఉచ్చారణ', levels: ['Mostly hard to follow', 'Understood with effort', 'Clear, a few slips', 'Clear and natural'] },
  { key: 'fluency', en: 'Fluency', te: 'ధారాళత', levels: ['Single words, long pauses', 'Short phrases, many pauses', 'Mostly smooth', 'Smooth, steady pace'] },
  { key: 'grammar', en: 'Grammar', te: 'వ్యాకరణం', levels: ['Mostly wrong', 'Some right, many errors', 'Mostly right', 'Right, with variety'] },
  { key: 'vocabulary', en: 'Vocabulary', te: 'పదజాలం', levels: ['Very few words', 'Basic words only', 'Suitable words', 'Rich, accurate words'] },
];
/** The school's rubric, cleaned: 2 to 6 skills, each with a name and four descriptors (scores 1 to 4). Anything broken falls back to the standard rubric. */
export function normalizeRubric(r) {
  if (!Array.isArray(r)) return JSON.parse(JSON.stringify(DEFAULT_RUBRIC));
  const out = [], seen = new Set();
  for (const x of r.slice(0, 6)) {
    if (!x || typeof x !== 'object') continue;
    const en = clean(x.en, 40); if (!en) continue;
    let key = clean(x.key, 30).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!key || seen.has(key)) continue; seen.add(key);
    const levels = Array.isArray(x.levels) ? x.levels.slice(0, 4).map(v => clean(v, 120)) : [];
    if (levels.length !== 4 || levels.some(v => !v)) continue;
    out.push({ key, en, te: clean(x.te, 40), levels });
  }
  return out.length >= 2 ? out : JSON.parse(JSON.stringify(DEFAULT_RUBRIC));
}
/** Check a teacher's scores against the rubric: every skill needs a whole number from 1 to 4. Returns { ok, scores, avg } or { ok: false, error }. */
export function voiceScore(scores, rubric) {
  const r = normalizeRubric(rubric); const s = scores && typeof scores === 'object' ? scores : {}; const out = {};
  for (const k of r) { const n = Number(s[k.key]); if (!Number.isInteger(n) || n < 1 || n > 4) return { ok: false, error: 'Give a score from 1 to 4 for ' + k.en + '.' }; out[k.key] = n; }
  const vals = Object.values(out);
  return { ok: true, scores: out, avg: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 };
}
/** Level-up, voice part: the last `count` marked notes (newest first) must average at least `min` out of 4. */
export function voiceLevelUp(markedAvgs, count, min) {
  const last = (markedAvgs || []).filter(x => x != null && !isNaN(x)).slice(0, count);
  const avg = last.length ? Math.round(last.reduce((a, b) => a + Number(b), 0) / last.length * 10) / 10 : 0;
  return { n: last.length, need: count, avg, min, ok: last.length >= count && avg >= min };
}
/** The speaking task for a unit: the unit's own voicePrompt if the content has one, otherwise one made from the unit and its speaking lesson. */
export function voicePromptFor(unit, track) {
  const u = unit || {};
  const ls = u.lessons || [];
  const speakL = ls.slice().reverse().find(l => /^speak/i.test(String(l.title || '')) || l.skill === 'fluency') || ls[ls.length - 1] || {};
  const examples = (speakL.say || []).slice(0, 3);
  if (u.voicePrompt) return { en: String(u.voicePrompt), te: String(u.voicePromptTe || ''), examples };
  const topic = String(speakL.title || u.title || '').replace(/^speak:\s*/i, '');
  return track === 'teacher'
    ? { en: `Record yourself speaking as you would in class about "${topic}". Say 4 to 6 sentences, clearly and at a steady pace.`, te: `"${topic}" గురించి తరగతిలో మాట్లాడినట్టు 4 నుండి 6 వాక్యాలు స్పష్టంగా రికార్డ్ చేయండి.`, examples }
    : { en: `Talk about "${topic}". Say 4 or 5 sentences. You can use the sentences from this unit.`, te: `"${topic}" గురించి 4 లేదా 5 వాక్యాలు మాట్లాడండి. ఈ యూనిట్ వాక్యాలను వాడవచ్చు.`, examples };
}
/* ---------- four-part lessons: Tune In, Read Out, Talk Time, Pen It Down ---------- */
export const PARTS = ['listen', 'read', 'speak', 'write'];
export const PART_NAMES = { listen: { en: 'Tune In', te: 'విని అర్థం చేసుకోండి' }, read: { en: 'Read Out', te: 'పైకి చదవండి' }, speak: { en: 'Talk Time', te: 'మాట్లాడే సమయం' }, write: { en: 'Pen It Down', te: 'రాసి చూపండి' } };
/** Which of the four parts this lesson has. */
export function lessonParts(l) {
  const o = l || {}; const out = [];
  if (o.listen && Array.isArray(o.listen.lines) && o.listen.lines.length) out.push('listen');
  if (o.readAloud && clean(o.readAloud.text, 4000)) out.push('read');
  if (o.speak && clean(o.speak.task, 1000)) out.push('speak');
  if (o.write && clean(o.write.task, 1000)) out.push('write');
  return out;
}
/** The id a part's recording is filed under (in se_voice.unit_id): "T-F-U1-L1#speak". */
export const partRef = (lessonId, part) => String(lessonId) + '#' + part;
export function parsePartRef(ref) { const m = /^(.+)#(read|speak)$/.exec(String(ref || '')); return m ? { lessonId: m[1], part: m[2] } : null; }
/** One part's state from the newest submission: todo, waiting (with the mentor), returned (try again), approved. */
export function partStatus(latest) {
  if (!latest) return 'todo';
  const st = String(latest.status || '');
  return st === 'marked' || st === 'approved' ? 'approved' : st === 'returned' ? 'returned' : st === 'waiting' ? 'waiting' : 'todo';
}
/** All four parts of one lesson for one learner. listenDone = the lesson's questions passed. */
export function lessonPartState(l, { listenDone = false, voice = {}, writing = null, readAloudReview = true } = {}) {
  const has = lessonParts(l); const out = {};
  for (const p of has) {
    if (p === 'listen') out.listen = listenDone ? 'approved' : 'todo';
    else if (p === 'read') out.read = readAloudReview ? partStatus(voice.read) : (listenDone || voice.read ? 'approved' : 'todo');
    else if (p === 'speak') out.speak = partStatus(voice.speak);
    else if (p === 'write') out.write = partStatus(writing);
  }
  const vals = Object.values(out);
  out.all = !vals.length ? (listenDone ? 'approved' : 'todo') : vals.every(v => v === 'approved') ? 'approved' : vals.some(v => v === 'returned') ? 'returned' : vals.every(v => v === 'approved' || v === 'waiting') ? 'waiting' : 'todo';
  return out;
}
export const NOTEBOOK_TEXT = '📓 Written in the notebook. Please check the notebook, then approve.';
export const wordCount = (t) => (String(t || '').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
/** A Pen It Down answer: long enough, not too long, mostly English letters. */
export function checkWriting(text, minWords) {
  const t = clean(text, 6000);
  const n = wordCount(t);
  if (n < minWords) return { ok: false, error: `Please write at least ${minWords} words. You have ${n}.` };
  if (n > 800) return { ok: false, error: 'Please keep it under 800 words.' };
  const letters = (t.match(/[A-Za-z]/g) || []).length, all = (t.match(/\S/g) || []).length;
  if (all && letters / all < 0.6) return { ok: false, error: 'Please write in English.' };
  return { ok: true, text: t, words: n };
}
/** A school's own video: a YouTube link (shown through youtube-nocookie) or an https video file. Anything else is refused. */
export function videoEmbed(url) {
  const u = String(url || '').trim(); if (!u || u.length > 300) return null;
  let x; try { x = new URL(u); } catch (_) { return null; }
  if (x.protocol !== 'https:') return null;
  const h = x.hostname.replace(/^www\.|^m\./, '');
  let id = '';
  if (h === 'youtu.be') id = x.pathname.slice(1);
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = x.searchParams.get('v') || (/^\/(embed|shorts|live)\/([^/?#]+)/.exec(x.pathname) || [])[2] || '';
  if (id) return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? { kind: 'youtube', id, src: 'https://www.youtube-nocookie.com/embed/' + id } : null;
  if (/\.(mp4|webm|ogg)$/i.test(x.pathname)) return { kind: 'file', src: x.href };
  return null;
}
/** Checks the four-part fields of a lesson. Returns an error message or null. */
export function validateParts(l) {
  if (l.listen != null) {
    if (typeof l.listen !== 'object' || !Array.isArray(l.listen.lines) || !l.listen.lines.length) return 'Tune In needs "lines": a list like {"who": "Ravi", "text": "Good morning."}.';
    if (l.listen.lines.some(x => !x || !clean(x.text, 600))) return 'Every Tune In line needs "text".';
    const its = Array.isArray(l.listen.items) ? l.listen.items : [];
    for (let i = 0; i < its.length; i++) { const e = validateItem(its[i]); if (e) return `Tune In question ${i + 1}: ${e}`; }
  }
  if (l.readAloud != null && (typeof l.readAloud !== 'object' || !clean(l.readAloud.text, 4000))) return 'Read Out needs "text".';
  if (l.speak != null && (typeof l.speak !== 'object' || !clean(l.speak.task, 1000))) return 'Talk Time needs "task".';
  if (l.write != null && (typeof l.write !== 'object' || !clean(l.write.task, 1000))) return 'Pen It Down needs "task".';
  if (l.picture != null && (typeof l.picture !== 'object' || !/^[a-z-]{2,30}$/.test(String(l.picture.scene || '')))) return 'The picture needs a "scene" name such as "staffroom".';
  if (l.video != null && l.video !== '' && !videoEmbed(l.video)) return 'The video must be a YouTube link or an https link to an .mp4 file.';
  return null;
}
/** Every marked question of a lesson: the Tune In questions first, then the practice. */
export const lessonItems = (l) => [...((l && l.listen && Array.isArray(l.listen.items)) ? l.listen.items : []), ...((l && l.exercises) || [])];
/** The right answer of a question as plain words, for the Principal's summary sheet. */
export function answerText(it) {
  if (!it) return '';
  if (it.type === 'pick') return String((it.options || [])[it.answer] ?? '');
  if (it.type === 'truefalse') return it.answer ? 'True' : 'False';
  if (it.type === 'match') return (it.pairs || []).map(p => p[0] + ' = ' + p[1]).join('; ');
  return String((it.answers || [])[0] ?? '');
}
/** Lessons the Principal should open before marking a level Reviewed: the first, two from the middle and the last, plus unit 1's check. */
export function reviewSample(course) {
  const all = []; (course && course.units || []).forEach(u => (u.lessons || []).forEach(l => { if (l.ready !== false && (l.title || l.goal)) all.push({ id: l.id, unit: u.no, no: l.no, title: l.title }); }));
  if (!all.length) return { lessons: [], check: null };
  const picks = [...new Set([0, Math.floor(all.length / 3), Math.floor(2 * all.length / 3), all.length - 1])].map(i => all[i]);
  const u1 = (course.units || [])[0];
  return { lessons: picks, check: u1 && (u1.testOut || []).length ? { unit: u1.no, title: u1.title, n: u1.testOut.length } : null };
}
/** A short sheet of a whole level: every lesson's aim, key sentences and quiz answers, and each unit check's answers. */
export function levelSummary(course) {
  const q = it => ({ q: String(it.prompt || '') + (it.say && it.type !== 'dictation' && it.type !== 'type' ? ' (hears: ' + it.say + ')' : ''), a: answerText(it) });
  return {
    key: course.key, title: course.title, cefr: course.level || '',
    units: (course.units || []).map(u => ({
      no: u.no, title: u.title,
      lessons: (u.lessons || []).filter(l => l.ready !== false && (l.title || l.goal)).map(l => ({
        id: l.id, no: l.no, title: l.title, skill: l.skill || '', goal: l.goal || '',
        say: (l.say || []).slice(0, 4),
        parts: { read: !!l.readAloud, speak: l.speak ? String(l.speak.task || '') : '', write: l.write ? String(l.write.task || '') : '' },
        answers: lessonItems(l).map(q),
      })),
      check: (u.testOut || []).map(q),
    })),
  };
}

/** Is this a recording we accept? Base64 text, an audio type, and a sensible size. */
export function checkAudio(b64, mime, maxBytes) {
  const m = clean(mime, 80).toLowerCase();
  if (!/^audio\/(webm|ogg|mp4|mpeg|aac|wav|x-m4a|m4a)(;\s*codecs=[a-z0-9.,"' -]+)?$/.test(m)) return { ok: false, error: 'This kind of recording is not supported. Please try another browser.' };
  const s = String(b64 || '');
  if (!s || s.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return { ok: false, error: 'The recording did not arrive. Please try again.' };
  const bytes = Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);
  if (bytes < 800) return { ok: false, error: 'The recording is empty. Please check the microphone and try again.' };
  if (bytes > maxBytes) return { ok: false, error: 'The recording is too large. Please keep it under the time limit.' };
  return { ok: true, mime: m.split(';')[0], bytes };
}

/** A saved matrix, cleaned: only known audiences and capabilities, true/false only, Admin always all. */
export function normalizeMatrix(raw) {
  const out = {};
  for (const a of AUDIENCES) {
    out[a.key] = {};
    for (const c of CAPS) {
      const v = pick(pick(raw, a.key), c.key);
      out[a.key][c.key] = a.key === 'admin' ? true : (typeof v === 'boolean' ? v : !!(DEFAULT_MATRIX[a.key] || {})[c.key]);
    }
  }
  return out;
}

/** Which columns of the matrix a signed-in person belongs to. A teacher can be a class teacher and an English teacher too. */
export function audiencesOf(role, scope) {
  if (role === 'Admin') return ['admin'];
  if (role === 'Principal') return ['principal'];
  if (role === 'Student') return ['student'];
  if (role === 'Parent') return ['parent'];
  const a = ['teacher'];
  if (scope && scope.classTeacherOf) a.push('classTeacher');
  if (scope && scope.english) a.push('englishTeacher');
  return a;
}
export function capsFor(audiences, matrix) {
  const m = normalizeMatrix(matrix);
  const caps = {};
  for (const c of CAPS) caps[c.key] = audiences.includes('admin') || audiences.some(a => m[a] && m[a][c.key]);
  return caps;
}

/** Is the add-on invisible to this person? Admin, Principal and anyone allowed to manage it always see it;
 *  teachers see it only once the teachers' course is open, students and parents once the student course is open. */
export function isHiddenFor(role, caps, settings) {
  if (role === 'Admin' || role === 'Principal') return false;
  if (caps && (caps.seeAll || caps.settings || caps.editContent || caps.reviewContent)) return false;
  const s = settings || {};
  return (role === 'Student' || role === 'Parent') ? !s.studentsOpen : !s.teachersOpen;
}

/* ---------- content ---------- */
const CONTENT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'spoken-english');
export const COURSE_KEYS = ['S-F', 'S-L1', 'S-L2', 'S-L3', 'T-F', 'T-L1', 'T-L2', 'T-L3'];
export const courseKey = (track, level) => (track === 'teacher' ? 'T-' : 'S-') + level;

/** Checks one lesson as the Principal saves it. Returns { error } or { ok: cleaned lesson }. */
export function validateLesson(l) {
  if (!l || typeof l !== 'object' || Array.isArray(l)) return { error: 'The lesson must be one JSON object.' };
  if (!clean(l.title, 200)) return { error: 'The lesson needs a title.' };
  const pe = validateParts(l); if (pe) return { error: pe };
  const items = Array.isArray(l.exercises) ? l.exercises : [];
  if (l.ready !== false && !items.length) return { error: 'A lesson that is ready needs at least one exercise (or set "ready": false).' };
  for (let i = 0; i < items.length; i++) {
    const e = validateItem(items[i]);
    if (e) return { error: `Exercise ${i + 1}: ${e}` };
  }
  return { ok: l };
}
export function validateItem(it) {
  if (!it || typeof it !== 'object') return 'must be an object.';
  if (!ITEM_TYPES.includes(it.type)) return `type must be one of ${ITEM_TYPES.join(', ')}.`;
  if (it.skill && !SKILL_KEYS.includes(it.skill)) return `skill "${it.skill}" is not one of the nine skills.`;
  if (it.type === 'pick') {
    if (!Array.isArray(it.options) || it.options.length < 2) return 'a pick question needs at least two options.';
    if (!Number.isInteger(it.answer) || it.answer < 0 || it.answer >= it.options.length) return '"answer" must be the number of the right option, counting from 0.';
  }
  if (it.type === 'truefalse' && typeof it.answer !== 'boolean') return '"answer" must be true or false.';
  if (it.type === 'match') {
    if (!Array.isArray(it.pairs) || it.pairs.length < 2 || it.pairs.some(p => !Array.isArray(p) || p.length !== 2)) return 'a match needs at least two pairs like ["cow", "moo"].';
    if (new Set(it.pairs.map(p => String(p[1]))).size !== it.pairs.length) return 'the right-hand side of each pair must be different.';
  }
  if (['type', 'order', 'dictation'].includes(it.type)) {
    const acc = acceptedOf(it);
    if (!acc.length) return 'give the right answer in "answers" (a list of accepted answers).';
    if (it.type === 'order' && (!Array.isArray(it.words) || it.words.length < 2)) return 'a put-in-order question needs "words".';
    if (it.type === 'order' && normalizeAnswer(it.words.join(' ')).split(' ').sort().join(' ') !== normalizeAnswer(acc[0]).split(' ').sort().join(' ')) return 'the words do not make the first accepted answer.';
    if (it.type === 'dictation' && !clean(it.say || acc[0], 400)) return 'a dictation needs the sentence to say.';
  }
  return null;
}
const acceptedOf = (it) => (Array.isArray(it.answers) ? it.answers : (it.answer != null && typeof it.answer === 'string' ? [it.answer] : [])).map(a => String(a)).filter(Boolean);

/** Gives every exercise a stable id (lesson id + its number) so mistakes and score cards can point at it. */
/** Mixes the choices of a pick question (fixed per question id) so the right answer is not always first in the list. */
export function mixPick(it) {
  if (!it || it.type !== 'pick' || it.mixed || !Array.isArray(it.options) || it.options.length < 2 || !Number.isInteger(it.answer)) return it;
  // a plain seeded shuffle (unlike seededShuffle it may leave the order as it is, so two-choice questions are not always swapped)
  let h = 2166136261; for (const ch of 'mix:' + it.id) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const order = it.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 13), 2654435761) >>> 0; const j = (h >>> 8) % (i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  const right = it.answer; it.options = order.map(i => it.options[i]); it.answer = order.indexOf(right); it.mixed = true;
  return it;
}
export function prepareCourse(c) {
  const course = JSON.parse(JSON.stringify(c || {}));
  (course.units || []).forEach((u, ui) => {
    u.no = u.no || ui + 1;
    u.id = u.id || `${course.key}-U${u.no}`;
    (u.testOut || []).forEach((it, i) => { it.id = it.id || `${u.id}-C${i + 1}`; mixPick(it); });
    (u.lessons || []).forEach((l, li) => {
      l.no = l.no || li + 1;
      l.id = l.id || `${u.id}-L${l.no}`;
      l.unitId = u.id; l.course = course.key;
      (l.exercises || []).forEach((it, i) => { it.id = it.id || `${l.id}-${i + 1}`; it.lesson = l.id; if (!it.skill) it.skill = l.skill || 'grammar'; if (!it.topic) it.topic = (l.topics || [])[0] || ''; });
      (l.exercises || []).forEach(mixPick);
      if (l.listen && Array.isArray(l.listen.items)) l.listen.items.forEach((it, i) => { it.id = it.id || `${l.id}-K${i + 1}`; it.lesson = l.id; if (!it.skill) it.skill = 'listening'; if (!it.topic) it.topic = (l.topics || [])[0] || ''; });
      if (l.listen && Array.isArray(l.listen.items)) l.listen.items.forEach(mixPick);
    });
  });
  return course;
}
/* ---------- the recorded voice ----------
   addons/spoken-english-voice holds every sentence of the lessons, recorded once by tools/make-spoken-voice.py. The sounds sit in a few
   .pack files; index.json says where each one starts. A school without the folder simply hears the phone's own voice. */
const VOICE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'spoken-english-voice');
let _voiceIx;
export function voiceIndex(dir = VOICE_DIR) {
  if (dir === VOICE_DIR && _voiceIx !== undefined) return _voiceIx;
  let ix = null; try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')); if (j && j.version && j.sounds && Array.isArray(j.packs)) ix = j; } catch (_) { /* not installed */ }
  if (dir === VOICE_DIR) _voiceIx = ix;
  return ix;
}
/** One recorded sound (mp3) by its key, or null. */
export async function voiceSound(key, dir = VOICE_DIR) {
  const ix = voiceIndex(dir); if (!ix || !Object.prototype.hasOwnProperty.call(ix.sounds, key)) return null;
  const [pack, at, size] = ix.sounds[key]; const buf = Buffer.alloc(size);
  const f = await fs.promises.open(path.join(dir, path.basename(ix.packs[pack])), 'r');
  try { const { bytesRead } = await f.read(buf, 0, size, at); return bytesRead === size ? buf : null; } finally { await f.close(); }
}

export function loadCourseFiles(dir) {
  const out = {};
  for (const k of COURSE_KEYS) {
    try { out[k] = prepareCourse(applyEdits(mergeParts(Object.assign({ key: k }, JSON.parse(fs.readFileSync(path.join(dir || CONTENT_DIR, k + '.json'), 'utf8'))), readParts(dir, k)), readEdits(dir, k))); }
    catch (_) { out[k] = prepareCourse({ key: k, title: k, units: [] }); }
  }
  return out;
}
/** The four-part material of a level lives beside it in parts/<key>.json, keyed by lesson id ("T-F-U1-L1"). */
/** Board links (CBSE, AP, Telangana ...): which classes and speaking goals each student level supports. Our own words; no textbook text. */
export function loadBoards(dir) {
  // Each board is its own pack, boards/<KEY>.json. The vendor project keeps every pack; a school's ERP is built with only its own board.
  const out = { boards: {} };
  const bdir = path.join(dir || CONTENT_DIR, 'boards');
  let files = []; try { files = fs.readdirSync(bdir).filter(f => /^[A-Z0-9_-]{2,12}\.json$/.test(f)).sort(); } catch (_) {}
  const order = ['CBSE', 'AP', 'TS'];
  files.sort((a, b) => ((order.indexOf(a.slice(0, -5)) + 1 || 99) - (order.indexOf(b.slice(0, -5)) + 1 || 99)) || a.localeCompare(b));
  for (const f of files) {
    try { const b = JSON.parse(fs.readFileSync(path.join(bdir, f), 'utf8')); const k = f.slice(0, -5); if (b && b.name && b.levels) { const { key, ...rest } = b; out.boards[k] = rest; } } catch (_) {}
  }
  return out;
}
export const BOARDS = loadBoards();
/** Lessons the Principal finished on Raghavan, brought back for every school (edits/<key>.json, keyed by lesson id; whole lessons). */
export function readEdits(dir, k) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || CONTENT_DIR, 'edits', k + '.json'), 'utf8')); } catch (_) { return {}; }
}
export function applyEdits(course, edits) {
  if (!edits || typeof edits !== 'object') return course;
  (course.units || []).forEach((u, ui) => (u.lessons || []).forEach((l, i) => {
    const id = l.id || `${course.key}-U${u.no || ui + 1}-L${l.no || i + 1}`;
    const e = edits[id]; if (!e || typeof e !== 'object' || validateLesson(e).error) return;
    const body = JSON.parse(JSON.stringify(e)); body.id = id; if (l.no != null) body.no = l.no; else delete body.no; u.lessons[i] = body;
  }));
  return course;
}
export function readParts(dir, k) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || CONTENT_DIR, 'parts', k + '.json'), 'utf8')); } catch (_) { return {}; }
}
export function mergeParts(course, parts) {
  if (!parts || typeof parts !== 'object') return course;
  (course.units || []).forEach((u, ui) => (u.lessons || []).forEach((l, li) => {
    const id = l.id || `${course.key}-U${u.no || ui + 1}-L${l.no || li + 1}`;
    const p = parts[id]; if (!p || typeof p !== 'object') return;
    for (const f of ['picture', 'listen', 'readAloud', 'speak', 'write', 'video']) if (p[f] != null && l[f] == null) l[f] = p[f];
  }));
  return course;
}
export function loadPlacement(dir) {
  try { const p = JSON.parse(fs.readFileSync(path.join(dir || CONTENT_DIR, 'placement.json'), 'utf8')); (p.items || []).forEach((it, i) => { it.id = it.id || `P-${i + 1}`; }); return p; }
  catch (_) { return { items: [] }; }
}

/** What the browser may see of an exercise: no answers, match pairs split and shuffled, order words shuffled. */
/** Tiles for small children who cannot type yet: the letters of a one-word answer plus three extra letters, or the words of a phrase,
    shuffled the same way every time. The answer is still marked on the server as typed text. */
export function tilesFor(it) {
  if (!it || (it.type !== 'type' && it.type !== 'dictation')) return null;
  const ans = acceptedOf(it)[0]; if (!ans) return null;
  if (/\s/.test(ans.trim())) return { kind: 'words', tiles: seededShuffle(ans.trim().split(/\s+/), 'tiles:' + it.id) };
  if (ans.length > 14) return null;
  const extra = []; let h = 2166136261; for (const ch of 'x:' + it.id) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const abc = 'abcdefghijklmnopqrstuvwxyz';
  while (extra.length < 3) { h = Math.imul(h ^ (h >>> 13), 2654435761) >>> 0; const ch = abc[(h >>> 8) % 26]; if (!ans.toLowerCase().includes(ch) && !extra.includes(ch)) extra.push(ch); }
  return { kind: 'letters', tiles: seededShuffle([...ans.split(''), ...extra], 'tiles:' + it.id) };
}
export function publicItem(it, opts) {
  const o = { id: it.id, type: it.type, skill: it.skill, prompt: it.prompt || '', promptTe: it.promptTe || '', say: it.say || '', passage: it.passage || '', image: it.image || '', points: maxPoints(it) };
  if (it.type === 'pick') o.options = it.options.slice();
  if (it.type === 'truefalse') o.options = ['True', 'False'];
  if (it.type === 'match') { o.left = it.pairs.map(p => String(p[0])); o.right = seededShuffle(it.pairs.map(p => String(p[1])), it.id); }
  if (it.type === 'order') o.words = seededShuffle(it.words.slice(), it.id);
  if (it.type === 'dictation') o.say = it.say || acceptedOf(it)[0];
  if (it.hint) o.hint = it.hint;
  if (opts && opts.tiles) { const t = tilesFor(it); if (t) o.tiles = t; }
  return o;
}
export function seededShuffle(arr, seed) {
  let h = 2166136261; for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; const j = h % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  // never hand back the answer already in order
  if (a.length > 1 && a.every((x, i) => x === arr[i])) a.push(a.shift());
  return a;
}
export function publicLesson(l, opts) {
  const pi = (it) => publicItem(it, opts);
  return {
    id: l.id, unitId: l.unitId, course: l.course, no: l.no, title: l.title, titleTe: l.titleTe || '', skill: l.skill || '', topics: l.topics || [],
    goal: l.goal || '', goalTe: l.goalTe || '', explain: l.explain || '', explainTe: l.explainTe || '', examples: l.examples || [],
    words: l.words || [], passage: l.passage || '', passageTe: l.passageTe || '', say: l.say || [], recap: l.recap || [], recapTe: l.recapTe || [],
    ready: l.ready !== false, exercises: (l.exercises || []).map(pi),
    parts: lessonParts(l),
    listen: l.listen && Array.isArray(l.listen.lines) ? { intro: l.listen.intro || '', introTe: l.listen.introTe || '', lines: l.listen.lines.map(x => ({ who: clean(x.who, 40), text: clean(x.text, 600), te: clean(x.te, 600) })), items: (l.listen.items || []).map(pi) } : null,
    readAloud: l.readAloud ? { text: String(l.readAloud.text || ''), tips: l.readAloud.tips || [], tipsTe: l.readAloud.tipsTe || [] } : null,
    speak: l.speak ? { task: String(l.speak.task || ''), taskTe: l.speak.taskTe || '', hints: l.speak.hints || [], seconds: l.speak.seconds || null } : null,
    write: l.write ? { task: String(l.write.task || ''), taskTe: l.write.taskTe || '', hints: l.write.hints || [], minWords: l.write.minWords || null, model: l.write.model || '' } : null,
    picture: l.picture || null, video: videoEmbed(l.video),
  };
}

/* ---------- marking: plain rules, no AI ---------- */
const CONTRACTIONS = [
  [/\bcan'?t\b/g, 'cannot'], [/\bcan not\b/g, 'cannot'], [/\bwon't\b/g, 'will not'], [/\bshan't\b/g, 'shall not'], [/\bain't\b/g, 'is not'],
  [/\b(\w+)n't\b/g, '$1 not'], [/\bi'm\b/g, 'i am'], [/\b(he|she|it|that|what|there|where|who|here)'s\b/g, '$1 is'], [/\blet's\b/g, 'let us'],
  [/\b(\w+)'re\b/g, '$1 are'], [/\b(\w+)'ve\b/g, '$1 have'], [/\b(\w+)'ll\b/g, '$1 will'], [/\b(i|you|he|she|we|they)'d\b/g, '$1 would'],
];
/** Lower case (unless the task is about capitals), straight apostrophes, contractions written out, no end punctuation, single spaces. */
export function normalizeAnswer(s, opts) {
  let t = String(s == null ? '' : s).normalize('NFC').replace(/[‘’ʼ`´]/g, "'").replace(/[“”]/g, '"');
  if (!(opts && opts.caseSensitive)) t = t.toLowerCase();
  t = t.replace(/\s+/g, ' ').trim();
  if (!(opts && opts.caseSensitive)) for (const [re, to] of CONTRACTIONS) t = t.replace(re, to);
  t = t.replace(/[.,!?;:"()\[\]]/g, ' ').replace(/(^|\s)'|'(\s|$)/g, '$1$2').replace(/\s+/g, ' ').trim();
  return t;
}
export function levenshtein(a, b) {
  a = String(a); b = String(b);
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Word-by-word comparison of a typed sentence with the right one: which expected words were missed or wrong. */
export function wordDiff(expected, given) {
  const e = expected.split(' ').filter(Boolean), g = given.split(' ').filter(Boolean);
  const L = Array.from({ length: e.length + 1 }, () => new Array(g.length + 1).fill(0));
  for (let i = e.length - 1; i >= 0; i--) for (let j = g.length - 1; j >= 0; j--) L[i][j] = e[i] === g[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const words = []; let i = 0, j = 0;
  while (i < e.length) {
    if (j < g.length && e[i] === g[j]) { words.push({ w: e[i], ok: true }); i++; j++; }
    else if (j < g.length && L[i][j + 1] >= L[i + 1][j]) j++;
    else { words.push({ w: e[i], ok: false }); i++; }
  }
  return { words, extra: Math.max(0, g.length - L[0][0]) };
}
/** For a spelling task: which letters of the right word were wrong (shown to the learner). */
export function letterDiff(expected, given) {
  const e = String(expected), g = String(given);
  return Array.from(e).map((ch, i) => ({ ch, ok: g[i] === ch }));
}
export const maxPoints = (it) => (Number.isInteger(it.points) && it.points > 0 ? it.points : it.type === 'match' ? (it.pairs || []).length : (DEFAULT_POINTS[it.type] || 1));

/**
 * Marks one answer. Returns { correct, points, max, expected, given, why, whyTe, hint?, words?, letters?, pairs? }.
 * Typing tasks accept reasonable variants ("I'm" = "I am"), ignore capitals unless the task is about capitals, and accept a one-letter
 * slip in a longer word with a hint, except where spelling or dictation is the point of the task.
 */
export function markItem(it, answer) {
  const max = maxPoints(it);
  const base = { max, why: it.why || '', whyTe: it.whyTe || '', rule: it.rule || '', topic: it.topic || '', skill: it.skill || '' };
  if (it.type === 'pick') {
    const a = Number(answer), ok = Number.isInteger(a) && a === it.answer;
    return Object.assign(base, { correct: ok, points: ok ? max : 0, expected: it.options[it.answer], given: Number.isInteger(a) && it.options[a] != null ? it.options[a] : '' });
  }
  if (it.type === 'truefalse') {
    const a = answer === true || answer === 'true' || answer === 0 || answer === '0' ? true : answer === false || answer === 'false' || answer === 1 || answer === '1' ? false : null;
    const ok = a === it.answer;
    return Object.assign(base, { correct: ok, points: ok ? max : 0, expected: it.answer ? 'True' : 'False', given: a === null ? '' : a ? 'True' : 'False' });
  }
  if (it.type === 'match') {
    const given = Array.isArray(answer) ? answer.map(x => String(x == null ? '' : x)) : [];
    const pairs = it.pairs.map((p, i) => ({ left: String(p[0]), right: String(p[1]), given: given[i] || '', ok: given[i] === String(p[1]) }));
    const n = pairs.filter(p => p.ok).length;
    return Object.assign(base, { correct: n === pairs.length, points: Math.round(n / pairs.length * max), expected: pairs.map(p => `${p.left} = ${p.right}`).join(', '), given: '', pairs });
  }
  const opts = { caseSensitive: !!it.caseSensitive };
  const raw = it.type === 'order' ? (Array.isArray(answer) ? answer.join(' ') : String(answer == null ? '' : answer)) : String(answer == null ? '' : answer);
  const g = normalizeAnswer(raw, opts);
  const acc = acceptedOf(it);
  const shown = acc[0];
  if (!g) return Object.assign(base, { correct: false, points: 0, expected: shown, given: '' });
  if (acc.some(a => normalizeAnswer(a, opts) === g)) return Object.assign(base, { correct: true, points: max, expected: shown, given: raw });
  // a small slip in a long word is accepted with a hint, but never where spelling or dictation is the point
  const slipOk = it.type === 'type' && it.allowSlip !== false && it.skill !== 'spelling';
  if (slipOk) {
    for (const a of acc) {
      const n = normalizeAnswer(a, opts);
      if (n.length >= 4 && levenshtein(n, g) === 1) return Object.assign(base, { correct: true, points: max, expected: shown, given: raw, hint: `Small spelling slip. The right spelling is "${a}".` });
    }
  }
  const out = Object.assign(base, { correct: false, points: 0, expected: shown, given: raw });
  if (it.type === 'dictation' || (it.type === 'type' && normalizeAnswer(shown, opts).includes(' '))) out.words = wordDiff(normalizeAnswer(shown, opts), g).words;
  if (it.skill === 'spelling' && !normalizeAnswer(shown, opts).includes(' ')) out.letters = letterDiff(normalizeAnswer(shown, opts), g);
  return out;
}

/** Marks a whole set and builds the score card: out of 10, points, skill practised, one strength, one thing to fix. */
export function markSet(items, answers) {
  const a = answers && typeof answers === 'object' ? answers : {};
  const results = items.map(it => Object.assign({ id: it.id }, markItem(it, a[it.id])));
  const max = results.reduce((s, r) => s + r.max, 0), got = results.reduce((s, r) => s + r.points, 0);
  const pct = max ? Math.round(got / max * 100) : 0;
  const bySkill = {};
  results.forEach(r => { const k = r.skill || 'grammar'; const b = bySkill[k] || (bySkill[k] = { right: 0, total: 0 }); b.total++; if (r.correct) b.right++; });
  const ranked = Object.entries(bySkill).map(([k, v]) => ({ k, p: v.right / v.total, n: v.total })).sort((x, y) => y.p - x.p || y.n - x.n);
  const firstWrong = results.find(r => !r.correct);
  return {
    results, max, points: got, pct, outOf10: Math.round(pct / 10), bySkill,
    strength: ranked.length && ranked[0].p >= 0.6 ? ranked[0].k : '',
    fix: firstWrong ? { topic: firstWrong.topic, rule: firstWrong.rule || firstWrong.why, expected: firstWrong.expected, itemId: firstWrong.id } : null,
  };
}

/* ---------- placement test by skill ---------- */
/**
 * Every skill is tested level by level (two questions a level). A skill's starting level is the first level the learner did not
 * pass: passing Foundation and Level 1 grammar starts grammar at Level 2. One slip (1 of 2 wrong at one level) is forgiven once per
 * skill. Fluency is judged from voice notes and Talk Time, so it is left out here.
 * The suggested overall level is the level most skills landed on (the lower one on a tie). The teacher confirms it.
 */
export function placementResult(items, answers, track) {
  const marks = markSet(items, answers);
  const by = {};
  marks.results.forEach((r, i) => {
    const it = items[i]; const sk = it.skill; const lv = it.level;
    if (!SKILL_KEYS.includes(sk) || !LEVELS.includes(lv)) return;
    const s = by[sk] || (by[sk] = {}); const b = s[lv] || (s[lv] = { right: 0, total: 0, answered: 0 });
    b.total++; if (r.correct) b.right++; if (answers && answers[it.id] !== undefined && answers[it.id] !== '') b.answered++;
  });
  const skills = {};
  for (const sk of Object.keys(by)) {
    let passed = 0, slip = false;   // one slip is forgiven once per skill: 1 of 2 wrong at a level still passes it the first time
    for (const lv of LEVELS) {
      const b = by[sk][lv]; if (!b || !b.total) break;
      if (b.right === b.total) passed++;
      else if (!slip && b.total >= 2 && b.right === b.total - 1) { slip = true; passed++; }
      else break;
    }
    const level = LEVELS[Math.min(passed, LEVELS.length - 1)];
    const tried = LEVELS.reduce((s, lv) => s + ((by[sk][lv] || {}).answered || 0), 0);
    const right = LEVELS.reduce((s, lv) => s + ((by[sk][lv] || {}).right || 0), 0);
    skills[sk] = { level, passedLevels: passed, right, tried };
  }
  const count = {};
  Object.values(skills).forEach(s => { count[s.level] = (count[s.level] || 0) + 1; });
  let suggested = 'F', best = -1;
  for (const lv of LEVELS) if ((count[lv] || 0) > best) { best = count[lv] || 0; suggested = lv; }
  const missedTopics = marks.results.filter(r => !r.correct && r.topic && answers && answers[r.id] !== undefined && answers[r.id] !== '').map(r => ({ topic: r.topic, skill: r.skill, itemId: r.id }));
  return { track, skills, suggested, missedTopics, pct: marks.pct };
}

/* ---------- unit check (test-out) ---------- */
export function testOutResult(unit, answers, passPct) {
  const items = unit.testOut || [];
  const m = markSet(items, answers);
  const mastered = items.length > 0 && m.pct >= passPct;
  const lessonIds = new Set((unit.lessons || []).map(l => l.id));
  const weak = mastered ? [] : Array.from(new Set(m.results.filter(r => !r.correct).map((r, i) => items.find(it => it.id === r.id).lesson).filter(id => lessonIds.has(id))));
  return { pct: m.pct, mastered, weakLessons: weak.length || mastered ? weak : Array.from(lessonIds), marks: m };
}

/* ---------- personal learning path ---------- */
/**
 * The next lessons, each with a reason, in this order:
 *   1. unfinished compulsory modules and assignments, earliest due date first;
 *   2. gaps (a topic missed twice and not yet answered right three times in a row), weakest skill first;
 *   3. lessons a teacher added;
 *   4. the next unit of the current level (a unit check first, so known units can be skipped; mastered units skipped;
 *      after a partly passed unit check, only its weak lessons).
 * Never a dead end: when a gap has no lesson, a short revision from the mistakes library is offered instead.
 */
export function buildPath(p) {
  const { course, progress = {}, units = {}, gaps = [], assignments = [], extras = [], removed = [], skillScores = {}, limit = 5 } = p;
  const out = [], seen = new Set();
  const lessons = new Map();
  (course && course.units || []).forEach(u => (u.lessons || []).forEach(l => lessons.set(l.id, { l, u })));
  const allLessons = p.allLessons || lessons;
  const done = (id) => progress[id] && progress[id].completed;
  const unitDone = (u) => units[u.id] && units[u.id].status === 'mastered';
  const ready = (l) => l && l.ready !== false;
  const push = (x) => { if (out.length < limit && !seen.has(x.key)) { seen.add(x.key); out.push(x); } };
  const removedSet = new Set(removed);

  for (const a of assignments.slice().sort((x, y) => String(x.due).localeCompare(String(y.due)))) {
    for (const id of a.lessonIds || []) {
      const hit = allLessons.get(id); if (!hit || !ready(hit.l) || done(id) || unitDone(hit.u)) continue;
      push({ key: id, kind: 'lesson', lessonId: id, title: hit.l.title, titleTe: hit.l.titleTe || '', compulsory: !!a.compulsory, due: a.due,
        reason: `${a.compulsory ? 'Compulsory' : 'Assignment'}: ${a.title}, due ${a.due}.`, reasonTe: `${a.compulsory ? 'తప్పనిసరి' : 'అసైన్‌మెంట్'}: ${a.title}, గడువు ${a.due}.` });
    }
  }
  const weakOrder = (sk) => { const s = skillScores[sk]; return s && s.total ? s.right / s.total : 1; };
  for (const g of gaps.slice().sort((x, y) => weakOrder(x.skill) - weakOrder(y.skill) || y.misses - x.misses)) {
    let found = false;
    for (const [id, { l, u }] of lessons) {
      if (!ready(l) || done(id) || removedSet.has(id) || unitDone(u)) continue;
      if ((l.topics || []).includes(g.topic)) { push({ key: id, kind: 'lesson', lessonId: id, title: l.title, titleTe: l.titleTe || '', reason: `Needed because "${g.topic}" was missed ${g.misses} times.`, reasonTe: `"${g.topic}" ${g.misses} సార్లు తప్పినందున అవసరం.` }); found = true; break; }
    }
    if (!found) push({ key: 'rev:' + g.topic, kind: 'revision', topic: g.topic, title: `Revision: ${g.topic}`, titleTe: `పునశ్చరణ: ${g.topic}`, reason: `A short revision from your mistakes library ("${g.topic}" missed ${g.misses} times).`, reasonTe: 'మీ తప్పుల జాబితా నుండి చిన్న పునశ్చరణ.' });
  }
  for (const x of extras) {
    const hit = allLessons.get(x.lessonId); if (!hit || !ready(hit.l) || done(x.lessonId)) continue;
    push({ key: x.lessonId, kind: 'lesson', lessonId: x.lessonId, title: hit.l.title, titleTe: hit.l.titleTe || '', reason: `Added by ${x.by || 'your teacher'}: ${x.reason}`, reasonTe: `${x.by || 'మీ టీచర్'} జోడించారు: ${x.reason}` });
  }
  for (const u of (course && course.units) || []) {
    if (unitDone(u)) continue;
    const st = units[u.id];
    const readyLessons = (u.lessons || []).filter(ready);
    if (!readyLessons.length) continue;
    const started = readyLessons.some(l => progress[l.id]);
    if (!st && !started && (u.testOut || []).length) push({ key: 'check:' + u.id, kind: 'testout', unitId: u.id, title: `Unit ${u.no} check: ${u.title}`, titleTe: `యూనిట్ ${u.no} పరీక్ష: ${u.titleTe || u.title}`, reason: 'A 5-minute check. Pass it and you skip what you already know.', reasonTe: '5 నిమిషాల పరీక్ష. పాస్ అయితే తెలిసినది దాటవేయవచ్చు.' });
    const only = st && st.status === 'partial' && Array.isArray(st.weakLessons) ? new Set(st.weakLessons) : null;
    for (const l of readyLessons) {
      if (done(l.id) || removedSet.has(l.id) || (only && !only.has(l.id))) continue;
      push({ key: l.id, kind: 'lesson', lessonId: l.id, title: l.title, titleTe: l.titleTe || '', reason: only ? `Unit ${u.no}: the check showed this needs practice.` : `Next in Unit ${u.no}: ${u.title}.`, reasonTe: only ? `యూనిట్ ${u.no}: పరీక్షలో దీనికి అభ్యాసం అవసరమని తేలింది.` : `యూనిట్ ${u.no}లో తర్వాతిది.` });
    }
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------- mistakes: a topic missed twice is a gap; three right in a row clears it ---------- */
export function nextMistakeState(prev, correct) {
  const p = prev || { misses: 0, streak: 0, resolved: false };
  if (correct) { const streak = (p.streak || 0) + 1; return { misses: p.misses || 0, streak, resolved: streak >= 3 }; }
  return { misses: (p.misses || 0) + 1, streak: 0, resolved: false };
}
export function gapsFrom(mistakeRows) {
  const by = {};
  (mistakeRows || []).forEach(m => { if (m.resolved || !m.topic) return; const g = by[m.topic] || (by[m.topic] = { topic: m.topic, skill: m.skill, misses: 0 }); g.misses += Number(m.misses) || 0; });
  return Object.values(by).filter(g => g.misses >= 2);
}

/* ---------- assignments ---------- */
/** One learner's state on an assignment: done, done late, late, in progress or not started. */
export function assignmentState(a, progress, units, unitOf, today) {
  const ids = a.lessonIds || [];
  let done = 0, touched = false, last = '';
  for (const id of ids) {
    const p = progress[id]; const u = units[unitOf(id)];
    const ok = (p && p.completed && (p.bestPct >= (a.minPct || 0))) || (u && u.status === 'mastered');
    if (p) touched = true;
    if (ok) { done++; const at = String((p && p.completedAt) || (u && u.at) || '').slice(0, 10); if (at > last) last = at; }
  }
  if (ids.length && done === ids.length) return { state: last && a.due && last > a.due ? 'done late' : 'done', done, total: ids.length };
  if (a.due && today > a.due) return { state: 'late', done, total: ids.length };
  return { state: touched ? 'in progress' : 'not started', done, total: ids.length };
}
export function validateAssignment(b, today) {
  if (!b || typeof b !== 'object') return { error: 'Invalid assignment.' };
  const title = clean(b.title, 120); if (title.length < 3) return { error: 'Give the assignment a short title.' };
  const due = clean(b.due, 10); if (!isIsoDate(due)) return { error: 'Choose the due date.' };
  if (today && due < today) return { error: 'The due date cannot be in the past.' };
  const lessonIds = Array.isArray(b.lessonIds) ? Array.from(new Set(b.lessonIds.map(x => clean(x, 60)).filter(Boolean))).slice(0, 64) : [];
  if (!lessonIds.length) return { error: 'Pick at least one lesson.' };
  const minPct = intIn(b.minPct, 0, 100, 70);
  const target = b.target && typeof b.target === 'object' ? b.target : {};
  const kind = ['class', 'students', 'teachers'].includes(target.kind) ? target.kind : '';
  if (!kind) return { error: 'Choose who the assignment is for.' };
  const classes = kind === 'class' ? (Array.isArray(target.classes) ? target.classes : []).map(c => ({ className: clean(c && c.className, 40), section: clean(c && c.section, 10) })).filter(c => c.className) : [];
  const ids = kind !== 'class' ? (Array.isArray(target.ids) ? Array.from(new Set(target.ids.map(x => clean(x, 191)).filter(Boolean))) : []) : [];
  const allTeachers = kind === 'teachers' && target.all === true;
  if (kind === 'class' && !classes.length) return { error: 'Choose the class.' };
  if (kind !== 'class' && !ids.length && !allTeachers) return { error: 'Choose the people.' };
  return { ok: { title, due, lessonIds, minPct, compulsory: kind === 'teachers', target: { kind, classes, ids, all: allTeachers } } };
}

/* ---------- Phase 3: Teacher Growth link, parent report, admissions figures ---------- */
/** What each student level lets a child do (parent report and admissions page). Plain words, CEFR-based. */
export const CAN_DO = {
  F: { en: 'Greets people, says their name and age, names colours, body parts and things at home, and follows simple classroom instructions.', te: 'పలకరించడం, తన పేరు, వయస్సు చెప్పడం, రంగులు, శరీర భాగాలు, ఇంట్లోని వస్తువుల పేర్లు చెప్పడం, తరగతిలో చిన్న సూచనలు పాటించడం.' },
  L1: { en: 'Talks about family, school, food and daily routine in short sentences, asks simple questions and reads short stories aloud.', te: 'కుటుంబం, పాఠశాల, ఆహారం, రోజువారీ పనుల గురించి చిన్న వాక్యాలలో మాట్లాడటం, సరళమైన ప్రశ్నలు అడగడం, చిన్న కథలు బిగ్గరగా చదవడం.' },
  L2: { en: 'Describes places and past events, gives simple directions, compares things and speaks for about a minute on a familiar topic.', te: 'ప్రదేశాలు, జరిగిన సంఘటనలు వివరించడం, దారి చెప్పడం, పోల్చడం, తెలిసిన అంశంపై సుమారు ఒక నిమిషం మాట్లాడటం.' },
  L3: { en: 'Gives opinions with reasons, tells a story in order, takes part in a short discussion and speaks clearly in front of the class.', te: 'కారణాలతో అభిప్రాయం చెప్పడం, కథను క్రమంగా చెప్పడం, చిన్న చర్చలో పాల్గొనడం, తరగతి ముందు స్పష్టంగా మాట్లాడటం.' },
};
const mean = (a) => { const v = a.filter(x => x != null && !isNaN(x)).map(Number); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
/** The Spoken English part of a teacher's Teacher Growth profile, 0-100, from two sides:
 *  own = { lessonsAvg (0-100), lessonsDone, voiceAvg (1-4, last 3 marked) }; classes = { students, started, avg (0-100) } for the sections the teacher teaches English.
 *  A side with no data is left out. A class side needs at least 5 students, so one child never decides a teacher's figure. */
export function growthPart(own, classes) {
  const o = own || {}, k = classes || {};
  const ownParts = [];
  if (Number(o.lessonsDone) > 0 && o.lessonsAvg != null) ownParts.push(Number(o.lessonsAvg));
  if (o.voiceAvg != null) ownParts.push((Number(o.voiceAvg) - 1) / 3 * 100);
  const ownScore = mean(ownParts);
  let classScore = null;
  if (Number(k.students) >= 5 && Number(k.started) > 0) classScore = mean([Number(k.started) / Number(k.students) * 100, k.avg]);
  const lines = [];
  if (ownScore != null) lines.push({ label: 'Own course', value: r1(ownScore) });
  if (classScore != null) lines.push({ label: 'Classes taught (students practising and their scores)', value: r1(classScore) });
  return { score: r1(mean([ownScore, classScore])), own: r1(ownScore), classes: r1(classScore), lines };
}
/** Add-only: the Spoken English part joins the teacher's overall score only when it raises it. Returns the new score and whether it was added. */
export function addOnly(baseScore, baseWeight, extraScore, extraWeight) {
  if (baseScore == null || extraScore == null || !(extraWeight > 0) || !(baseWeight > 0)) return { score: baseScore, added: false };
  const blended = (baseScore * baseWeight + extraScore * extraWeight) / (baseWeight + extraWeight);
  return blended > baseScore ? { score: r1(blended), added: true } : { score: baseScore, added: false };
}
const LV_ORDER = { F: 0, L1: 1, L2: 2, L3: 3 };
/** "L1 (not confirmed)" -> "L1" */
const lvOf = (s) => { const m = /\b(F|L1|L2|L3)\b/.exec(String(s || '')); return m ? m[1] : ''; };
/** Learners who moved UP a level (a teacher's confirmed change from a lower level), each counted once. */
export function movedUp(changes) {
  const set = new Set();
  for (const c of changes || []) {
    if (c.what !== 'level') continue;
    const a = lvOf(c.before), b = lvOf(c.after);
    if (a && b && LV_ORDER[b] > LV_ORDER[a]) set.add(c.learner);
  }
  return set.size;
}
/** Honest percentage: only when enough children are counted, otherwise null (the screen then shows the plain count). */
export const fairPct = (n, of, minN) => (of >= minN && of > 0 ? Math.round(n / of * 100) : null);

/* ---------- badges and targets ---------- */
export function badgesFor({ lessonsDone = 0, unitsDone = 0, levelDone = false, weeksStreak = 0, voiceNotes = 0 }) {
  const b = [];
  if (lessonsDone >= 1) b.push({ key: 'first', en: 'First lesson', te: 'మొదటి పాఠం' });
  if (voiceNotes >= 1) b.push({ key: 'voice', en: 'First voice note', te: 'మొదటి వాయిస్ నోట్' });
  if (lessonsDone >= 5) b.push({ key: 'five', en: '5 lessons done', te: '5 పాఠాలు పూర్తి' });
  if (unitsDone >= 1) b.push({ key: 'unit', en: 'Unit complete', te: 'యూనిట్ పూర్తి' });
  if (levelDone) b.push({ key: 'level', en: 'Level complete', te: 'స్థాయి పూర్తి' });
  if (weeksStreak >= 4) b.push({ key: 'streak', en: '4-week regular practice', te: '4 వారాల క్రమమైన అభ్యాసం' });
  return b;
}
/** Monday of the week a date falls in (weeks run Monday to Sunday). */
export function weekStart(iso) { const d = new Date(iso + 'T00:00:00Z'); const wd = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - wd); return d.toISOString().slice(0, 10); }
/** Weeks in a row (ending this week or last week) in which the weekly lesson target was met. */
export function weeksStreak(completedDates, perWeek, today) {
  if (!perWeek) return 0;
  const count = {}; (completedDates || []).forEach(d => { const w = weekStart(String(d).slice(0, 10)); count[w] = (count[w] || 0) + 1; });
  let w = weekStart(today), n = 0;
  if ((count[w] || 0) < perWeek) { const d = new Date(w + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 7); w = d.toISOString().slice(0, 10); }
  for (;;) { if ((count[w] || 0) >= perWeek) { n++; const d = new Date(w + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 7); w = d.toISOString().slice(0, 10); } else break; }
  return n;
}
/** Level-up check: 80% of units, an average select/type score of 75%, and (when voice notes are on) the last 3 marked voice notes
 *  averaging 3 of 4. The term test comes later; the teacher always confirms. voice = { on, count, min, avgs (newest first) }. */
export function levelUpCheck(course, progress, units, voice) {
  const us = (course && course.units) || [];
  const ready = us.filter(u => (u.lessons || []).some(l => l.ready !== false));
  const doneUnits = ready.filter(u => (units[u.id] && units[u.id].status === 'mastered') || (u.lessons || []).filter(l => l.ready !== false).every(l => progress[l.id] && progress[l.id].completed));
  const scores = Object.values(progress).filter(p => p && p.course === course.key && p.bestPct != null).map(p => p.bestPct);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
  const unitsPct = us.length ? Math.round(doneUnits.length / us.length * 100) : 0;
  const v = voice && voice.on ? voiceLevelUp(voice.avgs, voice.count, voice.min) : null;
  const base = unitsPct >= 80 && avg >= 75;
  return { unitsPct, avg, unitsOk: unitsPct >= 80, avgOk: avg >= 75, voice: v, voiceOk: v ? v.ok : null, ready: base && (!v || v.ok),
    pending: ['term test at 70% (later phase)', 'teacher confirms'] };
}

/* ======================================================================================================
   Routes
   ====================================================================================================== */
export function installRoutes(app, d) {
  const { sql, addonOn, crypto, log, myStudents, getRoleOverride, getMyStaffRow, auditNote, today } = d;
  const teacherScope = d.teacherScope || (async () => ({ staffId: null, classTeacherOf: null, subjectSections: [] }));
  const baseCourses = d.courses || loadCourseFiles();
  const placement = d.placement || loadPlacement();
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS se_settings (k VARCHAR(40) PRIMARY KEY, v MEDIUMTEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS se_learners (id VARCHAR(200) PRIMARY KEY, kind CHAR(1) NOT NULL, ref_id VARCHAR(191) NOT NULL, level VARCHAR(4) NOT NULL DEFAULT 'F',
      confirmed TINYINT(1) NOT NULL DEFAULT 0, confirmed_by VARCHAR(200), confirmed_at DATETIME, placement TEXT, placed_at DATETIME, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    await sql`CREATE TABLE IF NOT EXISTS se_attempts (id VARCHAR(40) PRIMARY KEY, learner_id VARCHAR(200) NOT NULL, kind VARCHAR(12) NOT NULL, ref VARCHAR(80) NOT NULL, course VARCHAR(8),
      points INT NOT NULL DEFAULT 0, max_points INT NOT NULL DEFAULT 0, pct INT NOT NULL DEFAULT 0, seconds INT NOT NULL DEFAULT 0, detail MEDIUMTEXT, by_user VARCHAR(200),
      override_pct INT NULL, override_reason TEXT, override_by VARCHAR(200), override_at DATETIME, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_sea_l (learner_id, ref))`;
    await sql`CREATE TABLE IF NOT EXISTS se_progress (learner_id VARCHAR(200) NOT NULL, lesson_id VARCHAR(80) NOT NULL, course VARCHAR(8), best_pct INT NOT NULL DEFAULT 0, best_points INT NOT NULL DEFAULT 0,
      completed TINYINT(1) NOT NULL DEFAULT 0, completed_at DATETIME NULL, attempts INT NOT NULL DEFAULT 0, last_at DATETIME, PRIMARY KEY (learner_id, lesson_id))`;
    await sql`CREATE TABLE IF NOT EXISTS se_units (learner_id VARCHAR(200) NOT NULL, unit_id VARCHAR(60) NOT NULL, status VARCHAR(12) NOT NULL, pct INT, weak_lessons TEXT, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (learner_id, unit_id))`;
    await sql`CREATE TABLE IF NOT EXISTS se_skills (learner_id VARCHAR(200) NOT NULL, skill VARCHAR(20) NOT NULL, right_n INT NOT NULL DEFAULT 0, total_n INT NOT NULL DEFAULT 0, PRIMARY KEY (learner_id, skill))`;
    await sql`CREATE TABLE IF NOT EXISTS se_mistakes (learner_id VARCHAR(200) NOT NULL, item_id VARCHAR(80) NOT NULL, topic VARCHAR(80), skill VARCHAR(20), wrong TEXT, expected TEXT, why TEXT,
      misses INT NOT NULL DEFAULT 0, streak INT NOT NULL DEFAULT 0, resolved TINYINT(1) NOT NULL DEFAULT 0, last_at DATETIME, PRIMARY KEY (learner_id, item_id))`;
    await sql`CREATE TABLE IF NOT EXISTS se_assignments (id VARCHAR(40) PRIMARY KEY, title VARCHAR(160), target TEXT NOT NULL, lesson_ids TEXT NOT NULL, due DATE NOT NULL, min_pct INT NOT NULL DEFAULT 70,
      compulsory TINYINT(1) NOT NULL DEFAULT 0, created_by VARCHAR(200), created_by_id VARCHAR(191), created_role VARCHAR(60), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      cancelled TINYINT(1) NOT NULL DEFAULT 0, cancel_reason TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS se_plan (id VARCHAR(40) PRIMARY KEY, learner_id VARCHAR(200) NOT NULL, lesson_id VARCHAR(80) NOT NULL, action VARCHAR(8) NOT NULL, reason TEXT, by_name VARCHAR(200),
      at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_sep_l (learner_id))`;
    await sql`CREATE TABLE IF NOT EXISTS se_changes (id VARCHAR(40) PRIMARY KEY, learner_id VARCHAR(200), what VARCHAR(40) NOT NULL, ref VARCHAR(80), before_v TEXT, after_v TEXT, reason TEXT,
      by_name VARCHAR(200), by_role VARCHAR(60), at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_sec_l (learner_id))`;
    await sql`CREATE TABLE IF NOT EXISTS se_content (lesson_id VARCHAR(80) PRIMARY KEY, course VARCHAR(8) NOT NULL, body MEDIUMTEXT NOT NULL, updated_by VARCHAR(200), updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    await sql`CREATE TABLE IF NOT EXISTS se_lesson_ok (lesson_id VARCHAR(80) PRIMARY KEY, course VARCHAR(8) NOT NULL, by_name VARCHAR(200), at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    await sql`CREATE TABLE IF NOT EXISTS se_reviews (id VARCHAR(40) PRIMARY KEY, course VARCHAR(8) NOT NULL, note TEXT, by_name VARCHAR(200), at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    // voice notes. Consent rows are only ever added (the newest row for a child decides), so the history is never lost.
    await sql`CREATE TABLE IF NOT EXISTS se_consent (id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, status VARCHAR(12) NOT NULL, parent_name VARCHAR(200), relation VARCHAR(40),
      method VARCHAR(12) NOT NULL, note TEXT, by_name VARCHAR(200), by_role VARCHAR(60), at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_secs (student_id, at))`;
    await sql`CREATE TABLE IF NOT EXISTS se_voice (id VARCHAR(40) PRIMARY KEY, learner_id VARCHAR(200) NOT NULL, unit_id VARCHAR(60), course VARCHAR(8), prompt TEXT, mime VARCHAR(40), bytes INT NOT NULL DEFAULT 0,
      seconds INT NOT NULL DEFAULT 0, status VARCHAR(12) NOT NULL DEFAULT 'waiting', scores TEXT, avg10 INT NULL, comment TEXT, marked_by VARCHAR(200), marked_role VARCHAR(60), marked_at DATETIME NULL,
      spot_checked TINYINT(1) NOT NULL DEFAULT 0, retry_of VARCHAR(40), by_user VARCHAR(200), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, audio_deleted_at DATETIME NULL, deleted_reason TEXT,
      INDEX idx_sev_l (learner_id, created_at), INDEX idx_sev_s (status, created_at))`;
    await sql`CREATE TABLE IF NOT EXISTS se_voice_audio (voice_id VARCHAR(40) PRIMARY KEY, data MEDIUMTEXT NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS se_voice_log (id VARCHAR(40) PRIMARY KEY, voice_id VARCHAR(40), learner_id VARCHAR(200), action VARCHAR(16) NOT NULL, detail TEXT, by_name VARCHAR(200), by_role VARCHAR(60),
      at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_sevl_v (voice_id), INDEX idx_sevl_l (learner_id, at))`;
    // Pen It Down answers: the text stays (it is not a recording), the mentor approves or sends back with a comment
    await sql`CREATE TABLE IF NOT EXISTS se_writing (id VARCHAR(40) PRIMARY KEY, learner_id VARCHAR(200) NOT NULL, lesson_id VARCHAR(80) NOT NULL, course VARCHAR(8), task TEXT, body MEDIUMTEXT NOT NULL,
      words INT NOT NULL DEFAULT 0, status VARCHAR(12) NOT NULL DEFAULT 'waiting', comment TEXT, marked_by VARCHAR(200), marked_role VARCHAR(60), marked_at DATETIME NULL, retry_of VARCHAR(40),
      by_user VARCHAR(200), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_sew_l (learner_id, lesson_id), INDEX idx_sew_s (status, created_at))`;
    ready = true;
  }
  const rnd = (n) => crypto.randomBytes(n).toString('hex');
  const closed = (res) => res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true });
  const fail = (res, e, what) => { (log || console.error)(`spoken ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const todayStr = () => (today ? today() : new Date().toISOString().slice(0, 10));
  const who = (req) => String((req.authUser && req.authUser.name) || '').slice(0, 200);
  const noImpersonation = (req, res) => {
    if (req.authUser && req.authUser.impersonatedBy) { res.status(403).json({ error: 'This cannot be done while using "Log in as" another person.' }); return false; }
    return true;
  };
  const J = (v, dflt) => { if (v == null) return dflt; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (_) { return dflt; } };

  /* ---- settings and matrix ---- */
  const readSettings = async () => {
    const rows = await sql`SELECT k, v FROM se_settings`; const m = {};
    rows.forEach(r => { m[r.k] = J(r.v, r.v); });
    return { settings: normalizeSettings(m.settings), matrix: normalizeMatrix(m.matrix) };
  };
  const saveKey = (k, v) => sql`INSERT INTO se_settings (k, v) VALUES (${k}, ${JSON.stringify(v)}) ON DUPLICATE KEY UPDATE v = VALUES(v)`;

  /* ---- content: the files, with the Principal's saved edits on top ---- */
  let cache = null;
  async function content() {
    if (cache) return cache;
    const courses = JSON.parse(JSON.stringify(baseCourses));
    const edits = await sql`SELECT lesson_id, course, body FROM se_content`;
    for (const e of edits) {
      const c = courses[e.course]; if (!c) continue;
      for (const u of c.units || []) {
        const i = (u.lessons || []).findIndex(l => l.id === e.lesson_id);
        if (i >= 0) { const body = J(e.body, null); if (body) { body.id = e.lesson_id; body.no = u.lessons[i].no; u.lessons[i] = body; } }
      }
      courses[e.course] = prepareCourse(c);
    }
    const reviews = await sql`SELECT course, note, by_name, at FROM se_reviews ORDER BY at`;
    const reviewed = {}; reviews.forEach(r => { reviewed[r.course] = { by: r.by_name, at: r.at, note: r.note || '' }; });
    // Each lesson's own Approved mark (Venu, 18 Dec 2026): who approved it and when. Editing a lesson takes the mark off.
    const approved = {}; (await sql`SELECT lesson_id, by_name, at FROM se_lesson_ok`).forEach(r => { approved[r.lesson_id] = { by: r.by_name, at: r.at }; });
    const editedAt = {}; edits.forEach(e => { if (!editedAt[e.course] || String(e.updated_at) > editedAt[e.course]) editedAt[e.course] = String(e.updated_at || ''); });
    const lessonIx = new Map(), itemIx = new Map(), unitIx = new Map();
    for (const c of Object.values(courses)) for (const u of c.units || []) {
      unitIx.set(u.id, { u, c });
      (u.testOut || []).forEach(it => itemIx.set(it.id, it));
      for (const l of u.lessons || []) { lessonIx.set(l.id, { l, u, c }); lessonItems(l).forEach(it => itemIx.set(it.id, it)); }
    }
    (placement.items || []).forEach(it => itemIx.set(it.id, it));
    // A level whose written lessons are all approved counts as Reviewed, as if the whole-level button was pressed.
    for (const k of COURSE_KEYS) {
      if (reviewed[k] || !courses[k]) continue;
      const ls = []; (courses[k].units || []).forEach(u => (u.lessons || []).forEach(l => { if (l.ready !== false) ls.push(l.id); }));
      if (ls.length && ls.every(id => approved[id])) { const last = ls.map(id => approved[id]).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0]; reviewed[k] = { by: last.by, at: last.at, note: 'Every lesson approved' }; }
    }
    cache = { courses, reviewed, approved, lessonIx, itemIx, unitIx };
    return cache;
  }
  const isReleased = (ct, set, key) => !set.onlyReviewed || !!ct.reviewed[key];

  /* ---- who is asking ---- */
  const ctx = async (req, res, opts) => {
    if (!req.authUser) { res.status(401).json({ error: 'Please sign in.' }); return null; }
    if (!addonOn(ADDON.id)) { closed(res); return null; }
    await ensure();
    const role = req.authUser.role;
    const ov = (role === 'Student' || role === 'Parent') ? undefined : await getRoleOverride(role);
    if (ov && role !== 'Admin' && ov.spoken_english && ov.spoken_english.view === false) { res.status(403).json({ error: 'Your role does not have access to Spoken English.' }); return null; }
    await purgeOld().catch(e => (log || console.error)('spoken voice purge error:', e));
    const { settings, matrix } = await readSettings();
    const staff = (role === 'Student' || role === 'Parent') ? null : await getMyStaffRow(req.authUser.id);
    const staffId = staff ? String(staff.id) : '';
    const sc = staffId ? await teacherScope(req.authUser.id) : { classTeacherOf: null, subjectSections: [] };
    const engSecs = (sc.subjectSections || []).filter(s => /english/i.test(String(s.subject || '')));
    const scope = {
      classTeacherOf: sc.classTeacherOf || null,
      english: engSecs.length > 0 || (staffId && settings.englishTeacherIds.includes(staffId)),
      rooms: Array.from(new Set([].concat(sc.classTeacherOf ? [sc.classTeacherOf.className + '|' + sc.classTeacherOf.section] : [], engSecs.map(s => s.className + '|' + s.section)))),
    };
    const audiences = audiencesOf(role, scope);
    const caps = capsFor(audiences, matrix);
    // Until the school opens a course, it is invisible to that side: only Admin, Principal and content editors see the add-on.
    // a teacher who skips Spoken English (Telugu, Hindi, PET... or named by the school) never takes the course; a class teacher still sees their class
    let skipsCourse = false;
    if (staffId && role !== 'Admin' && role !== 'Principal' && !caps.seeAll) {
      const me = (await sql`SELECT designation, department FROM staff WHERE id = ${staffId}`)[0] || {};
      skipsCourse = !teacherTakesCourse({ id: staffId, designation: me.designation, department: me.department, subjects: (sc.subjectSections || []).map(x => x.subject), classTeacher: !!sc.classTeacherOf, loginRole: role }, settings).takes;
    }
    const hidden = isHiddenFor(role, caps, settings) || (skipsCourse && !scope.classTeacherOf && !scope.english);
    if (hidden && !(opts && opts.peek)) { res.status(403).json({ error: 'Spoken English is not open yet.', notOpen: true }); return null; }
    let kids = (role === 'Student' || role === 'Parent') ? await myStudents(req) : [];
    if (kids.length && !settings.includePrePrimary) {   // pre-primary children skip the course unless the school includes them
      const keep = [];
      for (const k of kids) { const r = await studentRow(String(k.id)); if (r && !isPrePrimary(r.class_name)) keep.push(k); }
      kids = keep;
    }
    return { role, settings, matrix, staffId, scope, audiences, caps, kids, hidden, skipsCourse };
  };
  const deny = (res, msg) => res.status(403).json({ error: msg || 'You do not have permission for this.' });

  /** Every active staff member with whether they take the teachers' course (subjects come from the timetable's subject list). */
  async function staffCourseList(settings) {
    // no ORDER BY here: staff.extra can hold a photo, and sorting those rows in MySQL ran out of sort memory on a live school. Sorted below instead.
    const st = (await sql`SELECT id, first_name, last_name, designation, department, extra FROM staff WHERE (status IS NULL OR status = '' OR LOWER(status) = 'active')`)
      .sort((a, b) => String(a.first_name || '').localeCompare(String(b.first_name || '')));
    let subj = []; try { subj = await sql`SELECT name, section_staff FROM subjects`; } catch (e) { subj = []; }
    const roleOf = new Map(); try { (await sql`SELECT id, role FROM users WHERE deleted_at IS NULL`).forEach(u => roleOf.set(String(u.id), String(u.role || ''))); } catch (e) { /* older database: no sign-in roles */ }
    const taught = {};
    for (const r of subj) { const ss = J(r.section_staff, {}) || {}; for (const ids of Object.values(ss)) (Array.isArray(ids) ? ids : []).forEach(id => { (taught[String(id)] = taught[String(id)] || new Set()).add(String(r.name || '')); }); }
    return st.map(r => { const ex = J(r.extra, {}) || {}; const subjects = Array.from(taught[String(r.id)] || []);
      const t = teacherTakesCourse({ id: r.id, designation: r.designation, department: r.department, subjects, classTeacher: !!(ex.classTeacherClass && ex.classTeacherSection), loginRole: roleOf.get(String(ex.linkedUserId || '')) || '' }, settings);
      return { id: String(r.id), row: r, name: fullName(r), designation: r.designation || '', subjects, takes: t.takes, reason: t.reason }; });
  }

  /* ---- learners ---- */
  const parseKey = (key) => { const m = /^([ST]):(.{1,191})$/.exec(String(key || '')); return m ? { kind: m[1], ref: m[2] } : null; };
  async function studentRow(id) { return (await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE id = ${id} AND deleted_at IS NULL`)[0] || null; }
  async function staffRow(id) { return (await sql`SELECT id, first_name, last_name, designation FROM staff WHERE id = ${id}`)[0] || null; }
  const fullName = (r) => (r ? `${r.first_name || ''} ${r.last_name || ''}`.trim() : '');
  async function learner(key, create) {
    const k = parseKey(key); if (!k) return null;
    let row = (await sql`SELECT * FROM se_learners WHERE id = ${key}`)[0];
    const person = k.kind === 'S' ? await studentRow(k.ref) : await staffRow(k.ref);
    if (!person) return null;
    if (!row && create) {
      const level = k.kind === 'S' ? levelForClass(person.class_name) : 'F';
      await sql`INSERT INTO se_learners (id, kind, ref_id, level) VALUES (${key}, ${k.kind}, ${k.ref}, ${level}) ON DUPLICATE KEY UPDATE id = id`;
      row = { id: key, kind: k.kind, ref_id: k.ref, level, confirmed: 0, placement: null };
    }
    const lv = row && LEVELS.includes(row.level) ? row.level : (k.kind === 'S' ? levelForClass(person.class_name) : 'F');
    return {
      key, kind: k.kind, ref: k.ref, track: k.kind === 'S' ? 'student' : 'teacher', name: fullName(person),
      className: person.class_name || '', section: person.section || '', designation: person.designation || '',
      level: lv, confirmed: !!(row && row.confirmed), confirmedBy: row ? row.confirmed_by || '' : '', placement: row ? J(row.placement, null) : null, placedAt: row ? row.placed_at || null : null, exists: !!row,
    };
  }
  const inRooms = (c, L) => L.kind === 'S' && c.scope.rooms.includes(L.className + '|' + L.section);
  /** May this person look at this learner? */
  function canSee(c, L) {
    if (c.caps.seeAll) return true;
    if (L.kind === 'T') return !!c.staffId && L.ref === c.staffId && c.caps.seeOwn;   // teachers never see other teachers' work
    if (c.kids.some(k => String(k.id) === L.ref)) return c.role === 'Student' ? c.caps.seeOwn : (c.caps.seeChild || c.caps.learn);
    return c.caps.seeClass && inRooms(c, L);
  }
  /** May this person do lessons as this learner? */
  function canLearnAs(c, L) {
    if (!c.caps.learn) return false;
    if (L.kind === 'T') return !!c.staffId && L.ref === c.staffId && c.settings.teachersOpen && !c.skipsCourse;
    return (c.role === 'Student' || c.role === 'Parent') && c.kids.some(k => String(k.id) === L.ref) && c.settings.studentsOpen;
  }
  const myKeys = (c) => [].concat(c.staffId ? ['T:' + c.staffId] : [], c.kids.map(k => 'S:' + k.id));

  async function learnerState(L, c) {
    const ct = await content();
    const progressRows = await sql`SELECT lesson_id, course, best_pct, best_points, completed, completed_at, attempts, last_at FROM se_progress WHERE learner_id = ${L.key}`;
    const progress = {}; progressRows.forEach(r => { progress[r.lesson_id] = { course: r.course, bestPct: Number(r.best_pct), bestPoints: Number(r.best_points), completed: !!r.completed, completedAt: r.completed_at ? String(r.completed_at) : '', attempts: Number(r.attempts), lastAt: r.last_at }; });
    const unitRows = await sql`SELECT unit_id, status, pct, weak_lessons, at FROM se_units WHERE learner_id = ${L.key}`;
    const units = {}; unitRows.forEach(r => { units[r.unit_id] = { status: r.status, pct: Number(r.pct), weakLessons: J(r.weak_lessons, []), at: String(r.at || '') }; });
    const skillRows = await sql`SELECT skill, right_n, total_n FROM se_skills WHERE learner_id = ${L.key}`;
    const skillScores = {}; skillRows.forEach(r => { skillScores[r.skill] = { right: Number(r.right_n), total: Number(r.total_n) }; });
    const mistakes = await sql`SELECT item_id, topic, skill, wrong, expected, why, misses, streak, resolved, last_at FROM se_mistakes WHERE learner_id = ${L.key} ORDER BY resolved, misses DESC, last_at DESC`;
    const plan = await sql`SELECT lesson_id, action, reason, by_name, at FROM se_plan WHERE learner_id = ${L.key} ORDER BY at`;
    const lastPlan = new Map(); plan.forEach(p => lastPlan.set(p.lesson_id, p));
    const extras = [], removed = [];
    lastPlan.forEach((p, id) => { if (p.action === 'add') extras.push({ lessonId: id, reason: p.reason, by: p.by_name }); else removed.push(id); });
    const assigns = (await openAssignmentsFor(L)).map(a => ({ id: a.id, title: a.title, due: a.due, minPct: a.minPct, lessonIds: a.lessonIds, compulsory: a.compulsory,
      state: assignmentState(a, progress, units, (id) => { const h = ct.lessonIx.get(id); return h ? h.u.id : ''; }, todayStr()) }));
    const key = courseKey(L.track, L.level);
    const course = ct.courses[key];
    const released = isReleased(ct, c.settings, key);
    const gaps = gapsFrom(mistakes);
    const allLessons = new Map(); ct.lessonIx.forEach((v, id) => allLessons.set(id, { l: v.l, u: v.u }));
    const path = released ? buildPath({ course, progress, units, gaps, assignments: assigns.filter(a => !['done', 'done late'].includes(a.state.state)), extras, removed, skillScores, allLessons }) : [];
    const set = c.settings, tk = L.track === 'teacher' ? 'T' : L.level;
    const completedDates = Object.values(progress).filter(p => p.completed && p.completedAt).map(p => p.completedAt.slice(0, 10));
    const wk = weekStart(todayStr());
    const termFrom = set.termStart || '0000-00-00';
    const termPoints = Object.values(progress).filter(p => (String(p.lastAt || '').slice(0, 10) >= termFrom)).reduce((s, p) => s + p.bestPoints, 0);
    const unitsDone = Object.keys(units).filter(u => units[u].status === 'mastered').length + (course ? course.units.filter(u => !units[u.id] && (u.lessons || []).some(l => l.ready !== false) && (u.lessons || []).filter(l => l.ready !== false).every(l => progress[l.id] && progress[l.id].completed)).length : 0);
    const streak = weeksStreak(completedDates, set.lessonsPerWeek[tk], todayStr());
    const todayDone = completedDates.filter(x => x === todayStr()).length;
    const voice = await voiceSummary(L, c, progress, units);
    const parts = await partsState(L, c, progress, course);
    const lu = course ? levelUpCheck(course, progress, units, { on: set.voiceOn, count: set.voiceLevelUpCount, min: set.voiceLevelUpAvg, avgs: voice.markedAvgs }) : null;
    const skills = SKILLS.map(s => {
      const sc = skillScores[s.key] || { right: 0, total: 0 };
      const placed = L.placement && L.placement.skills && L.placement.skills[s.key] ? L.placement.skills[s.key].level : '';
      return { key: s.key, en: s.en, te: s.te, right: sc.right, total: sc.total, pct: sc.total ? Math.round(sc.right / sc.total * 100) : null, level: placed };
    });
    const attempts = await sql`SELECT id, kind, ref, points, max_points, pct, override_pct, override_reason, override_by, at FROM se_attempts WHERE learner_id = ${L.key} ORDER BY at DESC LIMIT 30`;
    const changes = await sql`SELECT what, ref, before_v, after_v, reason, by_name, by_role, at FROM se_changes WHERE learner_id = ${L.key} ORDER BY at DESC LIMIT 30`;
    return {
      learner: Object.assign({}, L, { cefr: CEFR[L.track][L.level], levelName: levelNamesFor(c.settings).en[L.level], levelNameTe: levelNamesFor(c.settings).te[L.level], course: key }),
      released, path, assignments: assigns, skills, gaps,
      mistakes: mistakes.map(m => ({ itemId: m.item_id, topic: m.topic, skill: m.skill, wrong: m.wrong, expected: m.expected, why: m.why, misses: Number(m.misses), streak: Number(m.streak), resolved: !!m.resolved, lastAt: m.last_at })),
      progress, units,
      targets: {
        lessonsThisWeek: completedDates.filter(x => x >= wk).length, lessonsPerWeek: set.lessonsPerWeek[tk],
        termPoints, termPointsTarget: set.termPoints[tk], unitsDone, unitsPerTerm: set.unitsPerTerm, minScore: set.minScore[tk],
        todayDone, dailyMinutes: set.dailyMinutes, dailyLimitOn: set.dailyLimitOn, maxLessonsPerDay: set.maxLessonsPerDay,
        dailyDone: set.dailyLimitOn ? todayDone >= set.maxLessonsPerDay : todayDone >= 1,
      },
      badges: badgesFor({ lessonsDone: completedDates.length, unitsDone, levelDone: !!(lu && lu.ready), weeksStreak: streak, voiceNotes: voice.total }), streak, voice,
      levelUp: lu, levelSkipOffered: levelSkipOffered(units, course, set.levelSkipAfter), parts,
      attempts: attempts.map(a => ({ id: a.id, kind: a.kind, ref: a.ref, points: Number(a.points), max: Number(a.max_points), pct: Number(a.pct), overridePct: a.override_pct == null ? null : Number(a.override_pct), overrideReason: a.override_reason || '', overrideBy: a.override_by || '', at: a.at })),
      changes: changes.map(x => ({ what: x.what, ref: x.ref, before: x.before_v, after: x.after_v, reason: x.reason, by: x.by_name, role: x.by_role, at: x.at })),
    };
  }
  function levelSkipOffered(units, course, n) {
    if (!course) return false;
    let run = 0;
    for (const u of course.units || []) { const s = units[u.id]; if (s && s.status === 'mastered' && s.pct != null) { run++; if (run >= n) return true; } else if (s) run = 0; }
    return false;
  }
  async function openAssignmentsFor(L) {
    const rows = await sql`SELECT * FROM se_assignments WHERE cancelled = 0 ORDER BY due`;
    return rows.map(asgRow).filter(a => assignmentCovers(a, L));
  }
  const asgRow = (r) => ({ id: r.id, title: r.title, target: J(r.target, {}), lessonIds: J(r.lesson_ids, []), due: String(r.due).slice(0, 10), minPct: Number(r.min_pct), compulsory: !!r.compulsory,
    createdBy: r.created_by, createdById: r.created_by_id || '', createdRole: r.created_role, createdAt: r.created_at, cancelled: !!r.cancelled });
  function assignmentCovers(a, L) {
    const t = a.target || {};
    if (t.kind === 'class') return L.kind === 'S' && (t.classes || []).some(x => x.className === L.className && (!x.section || x.section === L.section));
    if (t.kind === 'students') return L.kind === 'S' && (t.ids || []).includes(L.ref);
    if (t.kind === 'teachers') return L.kind === 'T' && (t.all || (t.ids || []).includes(L.ref));
    return false;
  }
  async function addChange(L, what, ref, before, after, reason, req, role) {
    await sql`INSERT INTO se_changes (id, learner_id, what, ref, before_v, after_v, reason, by_name, by_role) VALUES (${'sec_' + rnd(8)}, ${L ? L.key : null}, ${what}, ${ref || null},
      ${before == null ? null : String(before).slice(0, 2000)}, ${after == null ? null : String(after).slice(0, 2000)}, ${reason || null}, ${who(req)}, ${role})`;
  }

  /* ---- record answers: attempts, progress, skills, mistakes ---- */
  async function recordMarks(L, results) {
    const bySkill = {};
    for (const r of results) {
      const k = r.skill || 'grammar'; const b = bySkill[k] || (bySkill[k] = { right: 0, total: 0 }); b.total++; if (r.correct) b.right++;
      const prev = (await sql`SELECT misses, streak, resolved FROM se_mistakes WHERE learner_id = ${L.key} AND item_id = ${r.id}`)[0];
      if (!prev && r.correct) continue;
      const nx = nextMistakeState(prev ? { misses: Number(prev.misses), streak: Number(prev.streak), resolved: !!prev.resolved } : null, r.correct);
      if (prev) await sql`UPDATE se_mistakes SET misses = ${nx.misses}, streak = ${nx.streak}, resolved = ${nx.resolved ? 1 : 0}, wrong = ${r.correct ? null : String(r.given || '').slice(0, 300)}, last_at = NOW() WHERE learner_id = ${L.key} AND item_id = ${r.id}`;
      else await sql`INSERT INTO se_mistakes (learner_id, item_id, topic, skill, wrong, expected, why, misses, streak, resolved, last_at) VALUES (${L.key}, ${r.id}, ${String(r.topic || '').slice(0, 80)}, ${k}, ${String(r.given || '').slice(0, 300)}, ${String(r.expected || '').slice(0, 300)}, ${String(r.rule || r.why || '').slice(0, 600)}, 1, 0, 0, NOW())`;
    }
    for (const [k, b] of Object.entries(bySkill)) {
      await sql`INSERT INTO se_skills (learner_id, skill, right_n, total_n) VALUES (${L.key}, ${k}, ${b.right}, ${b.total}) ON DUPLICATE KEY UPDATE right_n = right_n + VALUES(right_n), total_n = total_n + VALUES(total_n)`;
    }
  }
  async function learnerFromBody(c, req, res) {
    const key = String((req.body && req.body.learner) || (req.query && req.query.learner) || '');
    const L = await learner(key, true);
    if (!L) { res.status(404).json({ error: 'Learner not found.' }); return null; }
    if (!canLearnAs(c, L)) {
      const closedNow = L.kind === 'S' ? !c.settings.studentsOpen : !c.settings.teachersOpen;
      deny(res, closedNow ? 'The school has not opened this course yet.' : 'You cannot practise for this learner.'); return null;
    }
    return L;
  }
  const dailyBlocked = async (c, L) => {
    if (!c.settings.dailyLimitOn) return false;
    const n = await sql`SELECT COUNT(*) AS n FROM se_attempts WHERE learner_id = ${L.key} AND kind = 'lesson' AND DATE(at) = ${todayStr()}`;
    return Number((n[0] || {}).n || 0) >= c.settings.maxLessonsPerDay;
  };

  /* ======================= routes ======================= */
  app.get('/api/spoken/settings', async (req, res) => {
    try {
      const c = await ctx(req, res, { peek: true }); if (!c) return;
      if (c.hidden) return res.json({ hidden: true });
      return res.json({ settings: c.settings, matrix: c.matrix, caps: c.caps, audiences: c.audiences, skills: SKILLS, levels: LEVELS, levelNames: levelNamesFor(c.settings).en, levelNamesTe: levelNamesFor(c.settings).te, cefr: CEFR, canDo: CAN_DO, introVideo: videoEmbed(c.settings.introVideo), parts: PART_NAMES,
        boards: Object.fromEntries(Object.entries(BOARDS.boards).map(([k, b]) => [k, b.name])), board: BOARDS.boards[c.settings.board] || null,
        capList: CAPS, audienceList: AUDIENCES, myKeys: myKeys(c), isAdmin: c.role === 'Admin', soundVersion: (voiceIndex() || {}).version || null, recommended: c.caps.settings ? recommendedSettings(c.settings) : null });
    } catch (e) { return fail(res, e, 'settings'); }
  });
  app.put('/api/spoken/settings', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!c.caps.settings) return deny(res, 'Only the Admin or Principal can change these settings.');
      const b = req.body || {};
      const merged = Object.assign({}, c.settings, b);
      ['lessonsPerWeek', 'minScore', 'termPoints'].forEach(k => { merged[k] = Object.assign({}, c.settings[k], b[k] || {}); });
      const next = normalizeSettings(merged);
      await saveKey('settings', next);
      const changed = Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(c.settings[k]));
      if (changed.length) await auditNote(req.authUser.name, c.role, 'PUT', 'spoken-english-settings', null, 'Spoken English settings changed: ' + changed.join(', '), req.ip);
      return res.json({ settings: next });
    } catch (e) { return fail(res, e, 'settings save'); }
  });
  app.put('/api/spoken/matrix', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (c.role !== 'Admin') return deny(res, 'Only the Admin can change who can do what.');
      const next = normalizeMatrix((req.body || {}).matrix);
      await saveKey('matrix', next);
      await auditNote(req.authUser.name, c.role, 'PUT', 'spoken-english-matrix', null, 'Spoken English permission matrix changed', req.ip);
      return res.json({ matrix: next });
    } catch (e) { return fail(res, e, 'matrix save'); }
  });

  /* the learners this login practises as, with a short summary each */
  /* a sentence of the lessons in the recorded voice. The address carries the version, so a phone keeps the sound and does not ask twice. */
  app.get('/api/spoken/sound/:key', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const b = await voiceSound(String(req.params.key)); if (!b) return res.status(404).json({ error: 'No recording for this sentence.' });
      res.set('Content-Type', 'audio/mpeg'); res.set('Accept-Ranges', 'bytes'); res.set('Cache-Control', 'private, max-age=31536000, immutable');
      // iPhones ask for a sound in parts
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (m && (m[1] || m[2])) {
        const from = m[1] ? Number(m[1]) : Math.max(0, b.length - Number(m[2])); const to = m[1] && m[2] ? Math.min(Number(m[2]), b.length - 1) : b.length - 1;
        if (from > to) { res.set('Content-Range', 'bytes */' + b.length); return res.status(416).end(); }
        res.set('Content-Range', `bytes ${from}-${to}/${b.length}`); return res.status(206).end(b.subarray(from, to + 1));
      }
      return res.end(b);
    } catch (e) { return fail(res, e, 'sound'); }
  });
  app.get('/api/spoken/me', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const out = [];
      for (const key of myKeys(c)) {
        if (c.skipsCourse && key === 'T:' + c.staffId) continue;   // a teacher who skips Spoken English has no course of their own (a class teacher still sees the class)
        const L = await learner(key, false); if (!L) continue;
        const s = await learnerState(L, c);
        out.push(Object.assign(s, { canLearn: canLearnAs(c, L), courseOpen: L.kind === 'S' ? c.settings.studentsOpen : c.settings.teachersOpen }));
      }
      return res.json({ learners: out });
    } catch (e) { return fail(res, e, 'me'); }
  });
  app.get('/api/spoken/learner/:key', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const L = await learner(req.params.key, false);
      if (!L) return res.status(404).json({ error: 'Learner not found.' });
      if (!canSee(c, L)) return deny(res, 'You cannot see this learner.');
      const s = await learnerState(L, c);
      return res.json(Object.assign(s, { canLearn: canLearnAs(c, L), canConfirm: canConfirm(c, L), canEditPlan: canEditPlan(c, L), canOverride: c.caps.overrideMarks }));
    } catch (e) { return fail(res, e, 'learner'); }
  });
  const canConfirm = (c, L) => (c.caps.seeAll && c.caps.confirmLevel) || (c.caps.confirmLevel && L.kind === 'S' && inRooms(c, L));
  const canEditPlan = (c, L) => (c.caps.seeAll && c.caps.editPlan) || (c.caps.editPlan && L.kind === 'S' && inRooms(c, L));

  /* course map (titles only) for the course browser and the assignment picker */
  app.get('/api/spoken/courses', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const ct = await content();
      const showOk = c.settings.onlyReviewed && (c.caps.editContent || c.caps.reviewContent || c.caps.seeAll);
      const list = COURSE_KEYS.map(k => {
        const co = ct.courses[k];
        let readyN = 0, okN = 0; (co.units || []).forEach(u => (u.lessons || []).forEach(l => { if (l.ready !== false) { readyN++; if (ct.approved[l.id]) okN++; } }));
        return { key: k, title: co.title || k, titleTe: co.titleTe || '', track: k[0] === 'T' ? 'teacher' : 'student', level: k.slice(2), cefr: CEFR[k[0] === 'T' ? 'teacher' : 'student'][k.slice(2)],
          reviewed: ct.reviewed[k] || null, released: isReleased(ct, c.settings, k), ...(showOk ? { readyN, approvedN: okN } : {}),
          units: (co.units || []).map(u => ({ id: u.id, no: u.no, title: u.title, titleTe: u.titleTe || '', hasCheck: (u.testOut || []).length > 0,
            lessons: (u.lessons || []).map(l => ({ id: l.id, no: l.no, title: l.title, titleTe: l.titleTe || '', skill: l.skill || '', topics: l.topics || [], ready: l.ready !== false, source: l.source || '', ...(showOk ? { approved: ct.approved[l.id] || null } : {}) })) })) };
      });
      return res.json({ courses: list });
    } catch (e) { return fail(res, e, 'courses'); }
  });

  /* one lesson, without its answers. A learner gets it only when the level is released; editors and the Admin may preview any. */
  app.get('/api/spoken/lesson/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const ct = await content(); const hit = ct.lessonIx.get(req.params.id);
      if (!hit) return res.status(404).json({ error: 'Lesson not found.' });
      const preview = c.caps.editContent || c.caps.reviewContent || c.caps.seeAll || c.caps.assign;
      if (!preview && !isReleased(ct, c.settings, hit.c.key)) return deny(res, 'This level is waiting for the Principal\'s review.');
      if (!preview && !c.caps.learn) return deny(res);
      const tiles = c.settings.starterNoTyping && hit.c.key === 'S-F';
      return res.json({ lesson: publicLesson(hit.l, { tiles }), notebook: tiles, unit: { id: hit.u.id, no: hit.u.no, title: hit.u.title, titleTe: hit.u.titleTe || '' }, course: hit.c.key });
    } catch (e) { return fail(res, e, 'lesson'); }
  });
  app.get('/api/spoken/unit-check/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const ct = await content(); const hit = ct.unitIx.get(req.params.id);
      if (!hit) return res.status(404).json({ error: 'Unit not found.' });
      if (!c.caps.learn && !c.caps.editContent && !c.caps.seeAll) return deny(res);
      return res.json({ unit: { id: hit.u.id, no: hit.u.no, title: hit.u.title, titleTe: hit.u.titleTe || '' }, items: (hit.u.testOut || []).map(publicItem) });
    } catch (e) { return fail(res, e, 'unit check'); }
  });

  /* check one answer straight away (nothing is saved): Right / Try again with the reason */
  app.post('/api/spoken/check', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const ct = await content(); const it = ct.itemIx.get(String((req.body || {}).itemId || ''));
      if (!it) return res.status(404).json({ error: 'Question not found.' });
      const r = markItem(it, (req.body || {}).answer);
      return res.json({ result: r });
    } catch (e) { return fail(res, e, 'check'); }
  });

  /* a finished lesson: the server marks every answer again, keeps the best score and returns the score card */
  app.post('/api/spoken/attempt', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learnerFromBody(c, req, res); if (!L) return;
      const ct = await content(); const b = req.body || {};
      const hit = ct.lessonIx.get(String(b.lessonId || ''));
      if (!hit || hit.l.ready === false) return res.status(404).json({ error: 'Lesson not found.' });
      if (!isReleased(ct, c.settings, hit.c.key)) return deny(res, 'This level is waiting for the Principal\'s review.');
      if (await dailyBlocked(c, L)) return res.status(429).json({ error: 'That is enough for today. Well done! Come back tomorrow.', code: 'DAILY_LIMIT' });
      if (c.settings.fourParts && c.settings.approvalBeforeNext) {
        const flat = hit.c.units.flatMap(u => u.lessons || []); const i = flat.findIndex(x => x.id === hit.l.id);
        const before = i > 0 ? flat[i - 1] : null;
        if (before && lessonParts(before).length) {
          const pr = await sql`SELECT completed FROM se_progress WHERE learner_id = ${L.key} AND lesson_id = ${before.id}`;
          const { voice, writing } = await partRows(L);
          const st = lessonPartState(before, { listenDone: !!(pr[0] && Number(pr[0].completed)), voice: voice[before.id] || {}, writing: writing[before.id] || null, readAloudReview: c.settings.readAloudReview });
          if (st.all !== 'approved') return res.status(409).json({ error: 'Please finish the last lesson first. Its parts are waiting for the mentor\'s approval.', code: 'WAIT_APPROVAL' });
        }
      }
      const m = markSet(lessonItems(hit.l), b.answers);
      const tk = L.track === 'teacher' ? 'T' : (hit.c.key.slice(2) || 'F');
      const quizPassed = m.pct >= c.settings.minScore[tk];
      const needSpeak = quizPassed && await speakStillNeeded(c, L, hit.l);
      const passed = quizPassed && !needSpeak;   // the lesson is done only when the quiz is passed and (if needed) Talk Time is sent
      const id = 'sat_' + rnd(8);
      const seconds = intIn(Math.round(Number(b.seconds) || 0), 0, 7200, 0);
      await sql`INSERT INTO se_attempts (id, learner_id, kind, ref, course, points, max_points, pct, seconds, detail, by_user) VALUES (${id}, ${L.key}, 'lesson', ${hit.l.id}, ${hit.c.key}, ${m.points}, ${m.max}, ${m.pct}, ${seconds},
        ${JSON.stringify(m.results.map(r => ({ id: r.id, ok: r.correct, given: String(r.given || '').slice(0, 200) })))}, ${who(req)})`;
      const prev = (await sql`SELECT best_pct, best_points, completed FROM se_progress WHERE learner_id = ${L.key} AND lesson_id = ${hit.l.id}`)[0];
      const best = prev ? Math.max(Number(prev.best_pct), m.pct) : m.pct, bestPts = prev ? Math.max(Number(prev.best_points), m.points) : m.points;
      const nowDone = passed || (prev && prev.completed);
      if (prev) await sql`UPDATE se_progress SET best_pct = ${best}, best_points = ${bestPts}, completed = ${nowDone ? 1 : 0}, completed_at = COALESCE(completed_at, ${passed ? todayStr() : null}), attempts = attempts + 1, last_at = NOW() WHERE learner_id = ${L.key} AND lesson_id = ${hit.l.id}`;
      else await sql`INSERT INTO se_progress (learner_id, lesson_id, course, best_pct, best_points, completed, completed_at, attempts, last_at) VALUES (${L.key}, ${hit.l.id}, ${hit.c.key}, ${best}, ${bestPts}, ${passed ? 1 : 0}, ${passed ? todayStr() : null}, 1, NOW())`;
      await recordMarks(L, m.results);
      const st = await learnerState(L, c);
      return res.json({ ok: true, card: { outOf10: m.outOf10, pct: m.pct, points: m.points, max: m.max, passed, quizPassed, needSpeak, lessonId: hit.l.id, minScore: c.settings.minScore[tk], skill: hit.l.skill || '', strength: m.strength, fix: m.fix,
        results: m.results, next: st.path[0] || null, best }, state: st });
    } catch (e) { return fail(res, e, 'attempt'); }
  });

  /* the 5-minute unit check that lets a learner skip what they already know */
  app.post('/api/spoken/unit-check', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learnerFromBody(c, req, res); if (!L) return;
      const ct = await content(); const hit = ct.unitIx.get(String((req.body || {}).unitId || ''));
      if (!hit || !(hit.u.testOut || []).length) return res.status(404).json({ error: 'Unit check not found.' });
      if (!isReleased(ct, c.settings, hit.c.key)) return deny(res, 'This level is waiting for the Principal\'s review.');
      const r = testOutResult(hit.u, (req.body || {}).answers, c.settings.testOutPct);
      await sql`INSERT INTO se_attempts (id, learner_id, kind, ref, course, points, max_points, pct, detail, by_user) VALUES (${'sat_' + rnd(8)}, ${L.key}, 'unitcheck', ${hit.u.id}, ${hit.c.key}, ${r.marks.points}, ${r.marks.max}, ${r.pct},
        ${JSON.stringify(r.marks.results.map(x => ({ id: x.id, ok: x.correct })))}, ${who(req)})`;
      const status = r.mastered ? 'mastered' : 'partial';
      await sql`INSERT INTO se_units (learner_id, unit_id, status, pct, weak_lessons) VALUES (${L.key}, ${hit.u.id}, ${status}, ${r.pct}, ${JSON.stringify(r.weakLessons)})
        ON DUPLICATE KEY UPDATE status = IF(status = 'mastered', status, VALUES(status)), pct = GREATEST(COALESCE(pct, 0), VALUES(pct)), weak_lessons = IF(status = 'mastered', weak_lessons, VALUES(weak_lessons)), at = NOW()`;
      await recordMarks(L, r.marks.results);
      const st = await learnerState(L, c);
      return res.json({ ok: true, pct: r.pct, mastered: r.mastered, weakLessons: r.weakLessons, passPct: c.settings.testOutPct, results: r.marks.results, levelSkipOffered: st.levelSkipOffered, state: st });
    } catch (e) { return fail(res, e, 'unit check save'); }
  });

  /* placement test: questions for the learner's track, then the result by skill */
  app.get('/api/spoken/placement', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const key = String(req.query.learner || '');
      const L = await learner(key, false);
      const track = L ? L.track : (String(req.query.track || '') === 'teacher' ? 'teacher' : 'student');
      if (L && !canLearnAs(c, L) && !canSee(c, L)) return deny(res);
      const items = (placement.items || []).filter(it => !it.track || it.track === 'both' || it.track === track);
      return res.json({ track, skills: SKILLS.filter(s => items.some(it => it.skill === s.key)).map(s => s.key), levels: LEVELS, items: items.map(it => Object.assign(publicItem(it), { level: it.level })) });
    } catch (e) { return fail(res, e, 'placement'); }
  });
  app.post('/api/spoken/placement', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learnerFromBody(c, req, res); if (!L) return;
      const items = (placement.items || []).filter(it => !it.track || it.track === 'both' || it.track === L.track);
      const answers = (req.body || {}).answers || {};
      const asked = items.filter(it => Object.prototype.hasOwnProperty.call(answers, it.id));
      if (asked.length < 4) return res.status(400).json({ error: 'Please answer the questions first.' });
      const r = placementResult(asked, answers, L.track);
      await sql`UPDATE se_learners SET placement = ${JSON.stringify(r)}, placed_at = NOW(), level = IF(confirmed = 1, level, ${r.suggested}) WHERE id = ${L.key}`;
      await sql`INSERT INTO se_attempts (id, learner_id, kind, ref, points, max_points, pct, detail, by_user) VALUES (${'sat_' + rnd(8)}, ${L.key}, 'placement', 'placement', 0, 0, ${r.pct}, ${JSON.stringify(r.skills)}, ${who(req)})`;
      const marks = markSet(asked, answers);
      await recordMarks(L, marks.results);
      return res.json({ ok: true, result: r, state: await learnerState(await learner(L.key, false), c) });
    } catch (e) { return fail(res, e, 'placement save'); }
  });

  /* a teacher (or the Principal) confirms or changes a level; the reason and the old level are kept */
  app.post('/api/spoken/learner/:key/level', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learner(req.params.key, true);
      if (!L) return res.status(404).json({ error: 'Learner not found.' });
      if (!canConfirm(c, L)) return deny(res, 'You cannot confirm this learner\'s level.');
      const level = String((req.body || {}).level || '');
      if (!LEVELS.includes(level)) return res.status(400).json({ error: 'Choose a level.' });
      const reason = clean((req.body || {}).reason, MAX.reason);
      const suggested = L.placement ? L.placement.suggested : '';
      if (level !== L.level && reason.length < 5) return res.status(400).json({ error: 'Write a short reason for changing the level.' });
      if (suggested && level !== suggested && reason.length < 5) return res.status(400).json({ error: 'Write a short reason for choosing a different level from the test.' });
      await sql`UPDATE se_learners SET level = ${level}, confirmed = 1, confirmed_by = ${who(req)}, confirmed_at = NOW() WHERE id = ${L.key}`;
      await addChange(L, 'level', null, L.level + (L.confirmed ? '' : ' (not confirmed)'), level, reason || 'Confirmed', req, c.role);
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-level', L.key, `Level ${L.level} -> ${level}`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'level'); }
  });
  /* add or remove a lesson in a learner's plan (reason saved) */
  app.post('/api/spoken/learner/:key/plan', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learner(req.params.key, true);
      if (!L) return res.status(404).json({ error: 'Learner not found.' });
      if (!canEditPlan(c, L)) return deny(res, 'You cannot change this learner\'s plan.');
      const b = req.body || {}; const ct = await content();
      if (!ct.lessonIx.get(String(b.lessonId || ''))) return res.status(400).json({ error: 'Choose a lesson.' });
      const action = b.action === 'remove' ? 'remove' : 'add';
      const reason = clean(b.reason, MAX.reason); if (reason.length < 5) return res.status(400).json({ error: 'Write a short reason.' });
      await sql`INSERT INTO se_plan (id, learner_id, lesson_id, action, reason, by_name) VALUES (${'sep_' + rnd(8)}, ${L.key}, ${String(b.lessonId)}, ${action}, ${reason}, ${who(req)})`;
      await addChange(L, 'plan-' + action, String(b.lessonId), null, null, reason, req, c.role);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'plan'); }
  });
  /* the Principal (or whoever the matrix allows) changes a mark: the old mark and reason stay, the learner sees both */
  app.post('/api/spoken/attempts/:id/override', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!c.caps.overrideMarks) return deny(res, 'Only the Principal or Admin can change a mark.');
      const a = (await sql`SELECT * FROM se_attempts WHERE id = ${req.params.id}`)[0];
      if (!a) return res.status(404).json({ error: 'Not found.' });
      if (a.kind !== 'lesson') return res.status(400).json({ error: 'Only a lesson score can be changed.' });
      const pct = Number((req.body || {}).pct); const reason = clean((req.body || {}).reason, MAX.reason);
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) return res.status(400).json({ error: 'Enter the new mark as a whole number from 0 to 100.' });
      if (reason.length < 8) return res.status(400).json({ error: 'Write why the mark is being changed.' });
      const L = await learner(a.learner_id, false);
      const before = a.override_pct == null ? Number(a.pct) : Number(a.override_pct);
      await sql`UPDATE se_attempts SET override_pct = ${pct}, override_reason = ${reason}, override_by = ${who(req)}, override_at = NOW() WHERE id = ${a.id}`;
      // the lesson's best score is worked out again from every attempt, with overrides in place of the machine mark
      const all = await sql`SELECT pct, override_pct, points, max_points FROM se_attempts WHERE learner_id = ${a.learner_id} AND ref = ${a.ref} AND kind = 'lesson'`;
      const eff = all.map(x => (x.override_pct == null ? Number(x.pct) : Number(x.override_pct)));
      const best = eff.length ? Math.max(...eff) : pct;
      const maxPts = Number(a.max_points) || 0, bestPts = Math.round(best / 100 * maxPts);
      const tk = L && L.track === 'teacher' ? 'T' : String(a.course || 'S-F').slice(2);
      const done = best >= (c.settings.minScore[tk] || 70);
      await sql`UPDATE se_progress SET best_pct = ${best}, best_points = ${bestPts}, completed = ${done ? 1 : 0}, completed_at = ${done ? todayStr() : null} WHERE learner_id = ${a.learner_id} AND lesson_id = ${a.ref}`;
      await addChange(L, 'mark', a.ref, before + '%', pct + '%', reason, req, c.role);
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-mark', a.id, `Mark ${before}% -> ${pct}%: ${reason}`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'override'); }
  });
  /* practise one item from the mistakes library; three right in a row clears it */
  app.post('/api/spoken/mistakes/practice', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learnerFromBody(c, req, res); if (!L) return;
      const ct = await content(); const it = ct.itemIx.get(String((req.body || {}).itemId || ''));
      if (!it) return res.status(404).json({ error: 'Question not found.' });
      const r = Object.assign({ id: it.id }, markItem(it, (req.body || {}).answer));
      await recordMarks(L, [r]);
      return res.json({ result: r });
    } catch (e) { return fail(res, e, 'practice'); }
  });
  app.get('/api/spoken/item/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const ct = await content(); const it = ct.itemIx.get(req.params.id);
      if (!it) return res.status(404).json({ error: 'Question not found.' });
      return res.json({ item: publicItem(it, { tiles: c.settings.starterNoTyping && String(it.id).startsWith('S-F-') }) });
    } catch (e) { return fail(res, e, 'item'); }
  });

  /* ---- classes, people and the school summary: every figure opens to the names behind it ---- */
  /** Active students who take the course (pre-primary left out unless the school includes it). */
  async function activeStudents(settings) {
    const r = await sql`SELECT id, class_name, section FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = '' OR LOWER(status) = 'active')`;
    return settings && settings.includePrePrimary ? r : r.filter(x => !isPrePrimary(x.class_name));
  }
  async function studentsIn(className, section) {
    return section
      ? sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE class_name = ${className} AND section = ${section} AND deleted_at IS NULL AND (status IS NULL OR status = '' OR LOWER(status) = 'active') ORDER BY first_name`
      : sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE class_name = ${className} AND deleted_at IS NULL AND (status IS NULL OR status = '' OR LOWER(status) = 'active') ORDER BY first_name`;
  }
  const myRooms = async (c) => {
    const pp = (room) => c.settings.includePrePrimary || !isPrePrimary(String(room).split('|')[0]);
    if (c.caps.seeAll) { const r = await sql`SELECT DISTINCT class_name, section FROM students WHERE deleted_at IS NULL ORDER BY class_name, section`; return r.map(x => x.class_name + '|' + (x.section || '')).filter(pp); }
    return c.caps.seeClass ? (c.scope.rooms || []).filter(pp) : [];
  };
  app.get('/api/spoken/classes', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const rooms = await myRooms(c);
      return res.json({ classes: rooms.map(r => { const [className, section] = r.split('|'); return { className, section }; }) });
    } catch (e) { return fail(res, e, 'classes'); }
  });
  /** A short row per learner: level, lessons done, average, this week, gaps. Used by the class view and the people lists. */
  async function summaryRow(key, c, ct) {
    const L = await learner(key, false); if (!L) return null;
    const pr = await sql`SELECT lesson_id, best_pct, completed, completed_at, last_at FROM se_progress WHERE learner_id = ${key}`;
    const done = pr.filter(p => p.completed);
    const avg = pr.length ? Math.round(pr.reduce((s, p) => s + Number(p.best_pct), 0) / pr.length) : null;
    const wk = weekStart(todayStr());
    const week = done.filter(p => String(p.completed_at || '').slice(0, 10) >= wk).length;
    const tk = L.track === 'teacher' ? 'T' : L.level;
    const mist = await sql`SELECT topic, skill, misses, resolved FROM se_mistakes WHERE learner_id = ${key}`;
    const units = await sql`SELECT unit_id, status FROM se_units WHERE learner_id = ${key}`;
    const last = pr.reduce((m, p) => (String(p.last_at || '') > m ? String(p.last_at || '') : m), '');
    return { key, name: L.name, className: L.className, section: L.section, track: L.track, level: L.level, confirmed: L.confirmed, placed: !!L.placement,
      lessonsDone: done.length, avg, week, weekTarget: c.settings.lessonsPerWeek[tk], belowTarget: week < c.settings.lessonsPerWeek[tk],
      gaps: gapsFrom(mist).map(g => g.topic), skipped: units.filter(u => u.status === 'mastered').map(u => u.unit_id), lastAt: last };
  }
  app.get('/api/spoken/class', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const className = clean(req.query.className, 40), section = clean(req.query.section, 10);
      const rooms = await myRooms(c);
      if (!rooms.includes(className + '|' + section)) return deny(res, 'This class is not one of yours.');
      const ct = await content();
      const studs = await studentsIn(className, section);
      const rows = [];
      for (const s of studs) { const r = await summaryRow('S:' + s.id, c, ct); if (r) rows.push(r); else rows.push({ key: 'S:' + s.id, name: fullName(s), className, section, level: levelForClass(className), confirmed: false, placed: false, lessonsDone: 0, avg: null, week: 0, gaps: [], skipped: [] }); }
      const gapCount = {}; rows.forEach(r => (r.gaps || []).forEach(g => { gapCount[g] = (gapCount[g] || 0) + 1; }));
      const commonGaps = Object.entries(gapCount).map(([topic, n]) => ({ topic, n, pct: rows.length ? Math.round(n / rows.length * 100) : 0 })).sort((a, b) => b.n - a.n).slice(0, 8);
      return res.json({ className, section, rows, commonGaps, leaderboard: c.settings.leaderboard });
    } catch (e) { return fail(res, e, 'class'); }
  });

  /* assignments: a teacher gives work to own classes; the Principal can give compulsory modules to teachers */
  app.get('/api/spoken/assignments', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.assign && !c.caps.seeAll && !c.caps.compulsory) return deny(res);
      const rows = (await sql`SELECT * FROM se_assignments ORDER BY cancelled, due DESC`).map(asgRow);
      const mine = c.caps.seeAll ? rows : rows.filter(a => a.createdById === String(req.authUser.id));
      const ct = await content();
      const out = [];
      for (const a of mine) out.push(Object.assign(a, { counts: (await assignmentPeople(a, c, ct)).counts }));
      return res.json({ assignments: out });
    } catch (e) { return fail(res, e, 'assignments'); }
  });
  async function assignmentPeople(a, c, ct) {
    const keys = [];
    const t = a.target || {};
    if (t.kind === 'class') for (const x of t.classes || []) (await studentsIn(x.className, x.section)).forEach(s => keys.push({ key: 'S:' + s.id, name: fullName(s), className: s.class_name, section: s.section }));
    if (t.kind === 'students') for (const id of t.ids || []) { const s = await studentRow(id); if (s) keys.push({ key: 'S:' + s.id, name: fullName(s), className: s.class_name, section: s.section }); }
    if (t.kind === 'teachers') {
      // teachers who skip Spoken English never get its work, even when it is set for "all teachers"
      const tk = (await staffCourseList(c.settings)).filter(x => x.takes);
      if (t.all) tk.forEach(x => keys.push({ key: 'T:' + x.id, name: x.name }));
      else { const ok = new Set(tk.map(x => x.id)); for (const id of t.ids || []) { if (!ok.has(String(id))) continue; const s = await staffRow(id); if (s) keys.push({ key: 'T:' + s.id, name: fullName(s) }); } }
    }
    const unitOf = (id) => { const h = ct.lessonIx.get(id); return h ? h.u.id : ''; };
    const people = [], counts = { 'not started': 0, 'in progress': 0, done: 0, 'done late': 0, late: 0 };
    for (const p of keys) {
      const pr = await sql`SELECT lesson_id, best_pct, completed, completed_at FROM se_progress WHERE learner_id = ${p.key}`;
      const progress = {}; pr.forEach(r => { progress[r.lesson_id] = { bestPct: Number(r.best_pct), completed: !!r.completed, completedAt: r.completed_at ? String(r.completed_at) : '' }; });
      const ur = await sql`SELECT unit_id, status, at FROM se_units WHERE learner_id = ${p.key}`;
      const units = {}; ur.forEach(r => { units[r.unit_id] = { status: r.status, at: String(r.at || '') }; });
      const s = assignmentState(a, progress, units, unitOf, todayStr());
      counts[s.state] = (counts[s.state] || 0) + 1;
      people.push(Object.assign({}, p, s));
    }
    return { people, counts };
  }
  app.get('/api/spoken/assignments/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const r = (await sql`SELECT * FROM se_assignments WHERE id = ${req.params.id}`)[0];
      if (!r) return res.status(404).json({ error: 'Not found.' });
      const a = asgRow(r);
      if (!c.caps.seeAll && a.createdById !== String(req.authUser.id)) return deny(res, 'You can open only the assignments you gave.');
      const ct = await content();
      const p = await assignmentPeople(a, c, ct);
      const lessons = a.lessonIds.map(id => { const h = ct.lessonIx.get(id); return { id, title: h ? h.l.title : id }; });
      return res.json(Object.assign({ assignment: a, lessons }, p));
    } catch (e) { return fail(res, e, 'assignment'); }
  });
  app.post('/api/spoken/assignments', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const v = validateAssignment(req.body, todayStr());
      if (v.error) return res.status(400).json({ error: v.error });
      const o = v.ok; const ct = await content();
      for (const id of o.lessonIds) { const h = ct.lessonIx.get(id); if (!h || h.l.ready === false) return res.status(400).json({ error: `Lesson ${id} is not ready yet.` }); if (o.compulsory && c.settings.onlyReviewed && !ct.reviewed[h.c.key]) return res.status(400).json({ error: 'A compulsory module can use only content the Principal has marked Reviewed.' }); }
      if (o.target.kind === 'teachers') { if (!c.caps.compulsory) return deny(res, 'Only the Principal or Admin can set compulsory modules for teachers.'); }
      else {
        if (!c.caps.assign) return deny(res, 'You cannot give assignments.');
        if (!c.caps.seeAll) {
          if (o.target.kind === 'students') { for (const id of o.target.ids) { const s = await studentRow(id); if (!s || !c.scope.rooms.includes(s.class_name + '|' + s.section)) return deny(res, 'You can give work only to students in your classes.'); } }
          else if (o.target.classes.some(x => !c.scope.rooms.includes(x.className + '|' + x.section))) return deny(res, 'You can give work only to your own classes.');
        }
      }
      const id = 'sea_' + rnd(8);
      await sql`INSERT INTO se_assignments (id, title, target, lesson_ids, due, min_pct, compulsory, created_by, created_by_id, created_role) VALUES (${id}, ${o.title}, ${JSON.stringify(o.target)}, ${JSON.stringify(o.lessonIds)}, ${o.due}, ${o.minPct}, ${o.compulsory ? 1 : 0}, ${who(req)}, ${String(req.authUser.id)}, ${c.role})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-assignment', id, `${o.compulsory ? 'Compulsory module' : 'Assignment'}: ${o.title}, due ${o.due}`, req.ip);
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'assignment save'); }
  });
  app.post('/api/spoken/assignments/:id/due', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const r = (await sql`SELECT * FROM se_assignments WHERE id = ${req.params.id}`)[0];
      if (!r) return res.status(404).json({ error: 'Not found.' });
      const a = asgRow(r);
      const mine = a.createdById === String(req.authUser.id);
      if (!(c.caps.seeAll && (c.caps.compulsory || c.caps.assign)) && !mine) return deny(res);
      const b = req.body || {}; const reason = clean(b.reason, MAX.reason);
      if (b.cancel === true) {
        if (reason.length < 5) return res.status(400).json({ error: 'Write why it is being cancelled.' });
        await sql`UPDATE se_assignments SET cancelled = 1, cancel_reason = ${reason} WHERE id = ${a.id}`;
        await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-assignment', a.id, 'Cancelled: ' + reason, req.ip);
        return res.json({ ok: true });
      }
      const due = clean(b.due, 10);
      if (!isIsoDate(due) || due < todayStr()) return res.status(400).json({ error: 'Choose a new due date from today on.' });
      if (reason.length < 5) return res.status(400).json({ error: 'Write why the date is changing.' });
      await sql`UPDATE se_assignments SET due = ${due} WHERE id = ${a.id}`;
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-assignment', a.id, `Due ${a.due} -> ${due}: ${reason}`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'assignment due'); }
  });

  /* the Principal/Admin summary. Names appear only when a figure is opened (see /people). */
  app.get('/api/spoken/school', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.seeAll) return deny(res, 'Only the Principal and Admin see the school summary.');
      const learners = await sql`SELECT id, kind, level, confirmed, placement FROM se_learners`;
      const by = { S: { F: 0, L1: 0, L2: 0, L3: 0 }, T: { F: 0, L1: 0, L2: 0, L3: 0 } };
      let unconfirmed = 0;
      const staffAll = await staffCourseList(c.settings); const takers = new Set(staffAll.filter(x => x.takes).map(x => 'T:' + x.id));
      const staffN = takers.size;
      const learnersIn = learners.filter(l => l.kind !== 'T' || takers.has(l.id));
      learnersIn.forEach(l => { if (by[l.kind] && by[l.kind][l.level] != null) by[l.kind][l.level]++; if (!l.confirmed && l.placement) unconfirmed++; });
      const studN = (await activeStudents(c.settings)).length;
      const mist = await sql`SELECT learner_id, topic, misses, resolved FROM se_mistakes WHERE resolved = 0`;
      const per = {}; mist.forEach(m => { const k = m.learner_id + '|' + m.topic; per[k] = (per[k] || 0) + Number(m.misses); });
      const gapCount = {}; Object.entries(per).forEach(([k, n]) => { if (n >= 2) { const t = k.split('|').slice(1).join('|'); gapCount[t] = (gapCount[t] || 0) + 1; } });
      const commonGaps = Object.entries(gapCount).map(([topic, n]) => ({ topic, n })).sort((a, b) => b.n - a.n).slice(0, 10);
      const ct = await content();
      const asg = (await sql`SELECT * FROM se_assignments WHERE cancelled = 0`).map(asgRow);
      let late = 0, comp = { done: 0, total: 0 };
      for (const a of asg) { const p = await assignmentPeople(a, c, ct); late += p.counts.late || 0; if (a.compulsory) { comp.total += p.people.length; comp.done += (p.counts.done || 0) + (p.counts['done late'] || 0); } }
      const skipped = Number(((await sql`SELECT COUNT(*) AS n FROM se_units WHERE status = 'mastered'`)[0] || {}).n || 0);
      const weekFrom = weekStart(todayStr());
      const activeWeek = Number(((await sql`SELECT COUNT(DISTINCT learner_id) AS n FROM se_attempts WHERE at >= ${weekFrom}`)[0] || {}).n || 0);
      return res.json({
        students: { total: studN, started: learners.filter(l => l.kind === 'S').length, byLevel: by.S },
        teachers: { total: staffN, started: learnersIn.filter(l => l.kind === 'T').length, byLevel: by.T, skipped: staffAll.filter(x => !x.takes).length },
        unconfirmed, late, compulsory: comp, commonGaps, skippedUnits: skipped, activeWeek,
        reviewed: ct.reviewed, settings: c.settings,
      });
    } catch (e) { return fail(res, e, 'school'); }
  });
  /** The names behind a figure. f = level:S:F | level:T:L1 | unconfirmed | late | gap:<topic> | teachers:notstarted | students:notstarted | skipped | active */
  app.get('/api/spoken/people', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.seeAll) return deny(res, 'Only the Principal and Admin can open the school lists.');
      const f = clean(req.query.f, 120); const ct = await content();
      let keys = [];
      if (f.startsWith('level:')) { const [, k, lv] = f.split(':'); keys = (await sql`SELECT id FROM se_learners WHERE kind = ${k} AND level = ${lv}`).map(r => r.id);
        if (k === 'T') { const tk = new Set((await staffCourseList(c.settings)).filter(x => x.takes).map(x => 'T:' + x.id)); keys = keys.filter(x => tk.has(x)); } }
      else if (f === 'unconfirmed') keys = (await sql`SELECT id FROM se_learners WHERE confirmed = 0 AND placement IS NOT NULL`).map(r => r.id);
      else if (f.startsWith('gap:')) {
        const t = f.slice(4); const rows = await sql`SELECT learner_id, misses FROM se_mistakes WHERE topic = ${t} AND resolved = 0`;
        const n = {}; rows.forEach(r => { n[r.learner_id] = (n[r.learner_id] || 0) + Number(r.misses); }); keys = Object.keys(n).filter(k => n[k] >= 2);
      }
      else if (f === 'skipped') keys = Array.from(new Set((await sql`SELECT learner_id FROM se_units WHERE status = 'mastered'`).map(r => r.learner_id)));
      else if (f === 'active') keys = (await sql`SELECT DISTINCT learner_id FROM se_attempts WHERE at >= ${weekStart(todayStr())}`).map(r => r.learner_id);
      else if (f === 'teachers:notstarted' || f === 'students:notstarted') {
        const started = new Set((await sql`SELECT id FROM se_learners`).map(r => r.id));
        const rows = f[0] === 't' ? (await staffCourseList(c.settings)).filter(x => x.takes) : await activeStudents(c.settings);
        keys = rows.map(r => (f[0] === 't' ? 'T:' : 'S:') + r.id).filter(k => !started.has(k)).slice(0, 500);
        const out = [];
        for (const k of keys) { const L = await learner(k, false); if (L) out.push({ key: k, name: L.name, className: L.className, section: L.section, track: L.track, level: L.level, lessonsDone: 0, notStarted: true }); }
        return res.json({ f, rows: out });
      }
      else if (f === 'late' || f === 'compulsory') {
        const asg = (await sql`SELECT * FROM se_assignments WHERE cancelled = 0`).map(asgRow).filter(a => f === 'late' || a.compulsory);
        const out = [];
        for (const a of asg) { const p = await assignmentPeople(a, c, ct); p.people.filter(x => (f === 'late' ? x.state === 'late' : true)).forEach(x => out.push(Object.assign({}, x, { assignment: a.title, due: a.due }))); }
        return res.json({ f, rows: out });
      }
      else return res.status(400).json({ error: 'Unknown list.' });
      const out = [];
      for (const k of keys.slice(0, 500)) { const r = await summaryRow(k, c, ct); if (r) out.push(r); }
      return res.json({ f, rows: out });
    } catch (e) { return fail(res, e, 'people'); }
  });
  /* teachers' course: every teacher by name, for the Principal */
  app.get('/api/spoken/teachers', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.seeAll) return deny(res, 'Only the Principal and Admin see every teacher.');
      const ct = await content();
      const all = await staffCourseList(c.settings);
      const rows = [];
      for (const x of all.filter(y => y.takes)) { const r = await summaryRow('T:' + x.id, c, ct); rows.push(Object.assign(r || { key: 'T:' + x.id, name: x.name, track: 'teacher', level: 'F', confirmed: false, placed: false, lessonsDone: 0, avg: null, week: 0, gaps: [], skipped: [], notStarted: true }, { staffId: x.id, why: x.reason, subjects: x.subjects })); }
      // teachers who skip the course: shown apart, with the reason, so the Principal can include anyone the rule got wrong
      const skippedTeachers = all.filter(y => !y.takes).map(y => ({ staffId: y.id, name: y.name, designation: y.designation, subjects: y.subjects, why: y.reason }));
      return res.json({ rows, skippedTeachers });
    } catch (e) { return fail(res, e, 'teachers'); }
  });

  /* ---- content editing and the Principal's Reviewed mark ---- */
  app.get('/api/spoken/content/lesson/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.editContent && !c.caps.reviewContent) return deny(res, 'Only the Principal can open lesson content for editing.');
      const ct = await content(); const hit = ct.lessonIx.get(req.params.id);
      if (!hit) return res.status(404).json({ error: 'Lesson not found.' });
      const body = JSON.parse(JSON.stringify(hit.l)); delete body.unitId; delete body.course; delete body.no;
      (body.exercises || []).forEach(it => { delete it.lesson; });
      if (body.listen && Array.isArray(body.listen.items)) body.listen.items.forEach(it => { delete it.lesson; });
      const log = await sql`SELECT what, before_v, reason, by_name, at FROM se_changes WHERE what = 'content' AND ref = ${req.params.id} ORDER BY at DESC LIMIT 20`;
      return res.json({ lesson: body, course: hit.c.key, log: log.map(x => ({ reason: x.reason, by: x.by_name, at: x.at })) });
    } catch (e) { return fail(res, e, 'content read'); }
  });
  app.put('/api/spoken/content/lesson/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!c.caps.editContent) return deny(res, 'Only the Principal can edit lesson content.');
      const ct = await content(); const hit = ct.lessonIx.get(req.params.id);
      if (!hit) return res.status(404).json({ error: 'Lesson not found.' });
      const v = validateLesson((req.body || {}).lesson);
      if (v.error) return res.status(400).json({ error: v.error });
      const note = clean((req.body || {}).note, MAX.reason);
      if (note.length < 3) return res.status(400).json({ error: 'Write a short note of what you changed.' });
      const body = JSON.parse(JSON.stringify(v.ok)); body.id = hit.l.id;
      const before = JSON.stringify(hit.l);
      await sql`INSERT INTO se_content (lesson_id, course, body, updated_by) VALUES (${hit.l.id}, ${hit.c.key}, ${JSON.stringify(body)}, ${who(req)}) ON DUPLICATE KEY UPDATE body = VALUES(body), updated_by = VALUES(updated_by), updated_at = NOW()`;
      await addChange(null, 'content', hit.l.id, before, null, note, req, c.role);
      // an edited lesson goes back to Draft until it is approved again
      if (ct.approved[hit.l.id]) { await sql`DELETE FROM se_lesson_ok WHERE lesson_id = ${hit.l.id}`; await addChange(null, 'approve', hit.l.id, 'Approved', 'Draft', 'Edited after approval', req, c.role); }
      cache = null;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'content save'); }
  });
  app.post('/api/spoken/content/review/:course', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!c.caps.reviewContent) return deny(res, 'Only the Principal can mark a level Reviewed.');
      const k = String(req.params.course); if (!COURSE_KEYS.includes(k)) return res.status(404).json({ error: 'Not found.' });
      const note = clean((req.body || {}).note, MAX.reason);
      const ct = await content(); let n = 0;
      for (const u of ct.courses[k].units || []) for (const l of u.lessons || []) {
        if (l.ready === false || ct.approved[l.id]) continue;
        await sql`INSERT INTO se_lesson_ok (lesson_id, course, by_name) VALUES (${l.id}, ${k}, ${who(req)}) ON DUPLICATE KEY UPDATE by_name = VALUES(by_name), at = NOW()`; n++;
      }
      await sql`INSERT INTO se_reviews (id, course, note, by_name) VALUES (${'ser_' + rnd(8)}, ${k}, ${note || 'Reviewed against the checklist'}, ${who(req)})`;
      await addChange(null, 'review', k, null, 'Reviewed', note || 'Reviewed against the checklist', req, c.role);
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-review', k, 'Level marked Reviewed', req.ip);
      cache = null;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'review'); }
  });
  /* The Principal's summary sheet of one level (answers included, so editors and the Admin only) and the lessons to sample. */
  app.get('/api/spoken/content/summary/:course', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.editContent && !c.caps.reviewContent && !c.caps.seeAll) return deny(res);
      const k = String(req.params.course); if (!COURSE_KEYS.includes(k)) return res.status(404).json({ error: 'Not found.' });
      const ct = await content(); const co = ct.courses[k];
      const sum = levelSummary(co); sum.units.forEach(u => u.lessons.forEach(l => { l.approved = ct.approved[l.id] || null; }));
      return res.json({ summary: sum, sample: reviewSample(co), reviewed: ct.reviewed[k] || null });
    } catch (e) { return fail(res, e, 'content summary'); }
  });
  /* One lesson's Approved mark: on (POST) or back to Draft (DELETE). Principal (reviewContent) only; logged. */
  for (const on of [true, false]) app[on ? 'post' : 'delete']('/api/spoken/content/approve/:id', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!c.caps.reviewContent) return deny(res, 'Only the Principal can approve lessons.');
      const ct = await content(); const hit = ct.lessonIx.get(String(req.params.id));
      if (!hit) return res.status(404).json({ error: 'Lesson not found.' });
      if (on && hit.l.ready === false) return res.status(400).json({ error: 'This lesson is not written yet.' });
      if (on) await sql`INSERT INTO se_lesson_ok (lesson_id, course, by_name) VALUES (${hit.l.id}, ${hit.c.key}, ${who(req)}) ON DUPLICATE KEY UPDATE by_name = VALUES(by_name), at = NOW()`;
      else await sql`DELETE FROM se_lesson_ok WHERE lesson_id = ${hit.l.id}`;
      await addChange(null, 'approve', hit.l.id, on ? 'Draft' : 'Approved', on ? 'Approved' : 'Draft', clean((req.body || {}).note, MAX.reason) || (on ? 'Lesson approved' : 'Back to draft'), req, c.role);
      cache = null;
      return res.json({ ok: true, approved: on });
    } catch (e) { return fail(res, e, 'approve'); }
  });
  /* Every lesson this school changed, whole, to bring back into the master course (tools/apply-spoken-edits.mjs). */
  app.get('/api/spoken/content/edits', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.editContent && !c.caps.seeAll) return deny(res);
      const ct = await content(); const rows = await sql`SELECT lesson_id, course, updated_by, updated_at FROM se_content`;
      const lessons = {};
      for (const r of rows) { const hit = ct.lessonIx.get(r.lesson_id); if (!hit) continue; const b = JSON.parse(JSON.stringify(hit.l)); delete b.unitId; delete b.course; (b.exercises || []).forEach(it => { delete it.lesson; }); if (b.listen && Array.isArray(b.listen.items)) b.listen.items.forEach(it => { delete it.lesson; });
        lessons[r.lesson_id] = { course: r.course, by: r.updated_by, at: r.updated_at, approved: ct.approved[r.lesson_id] || null, lesson: b }; }
      return res.json({ kind: 'spoken-english-edits', version: 1, at: new Date().toISOString(), lessons, approved: ct.approved });
    } catch (e) { return fail(res, e, 'content edits'); }
  });
  app.get('/api/spoken/content/log', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.editContent && !c.caps.reviewContent && !c.caps.seeAll) return deny(res);
      const rows = await sql`SELECT what, ref, reason, by_name, at FROM se_changes WHERE what IN ('content', 'review', 'approve') ORDER BY at DESC LIMIT 100`;
      return res.json({ log: rows.map(x => ({ what: x.what, ref: x.ref, reason: x.reason, by: x.by_name, at: x.at })) });
    } catch (e) { return fail(res, e, 'content log'); }
  });
  /* ======================= voice notes (Phase 2) =======================
     Children: a parent's consent first (this purpose only; withdrawing deletes the recordings). Teachers' own notes need no consent.
     Who can listen: the learner (for a child, the family login), the child's English teacher (or whoever has "markVoice" for that
     class), the Principal and the Admin; teachers' notes: the teacher, the Principal, the Admin and named assessors. Every listen is
     logged. The sound is deleted after the school's retention period; the scores and comments stay. */
  const MAX_AUDIO = 3 * 1024 * 1024;
  const iso = (v) => (v instanceof Date ? v.toISOString() : String(v || ''));
  const sortableId = (p) => p + Date.now().toString(36).padStart(9, '0') + rnd(4);
  const isFamily = (c, L) => L.kind === 'S' && (c.role === 'Student' || c.role === 'Parent') && c.kids.some(k => String(k.id) === L.ref);
  const isAssessor = (c) => !!c.staffId && c.settings.voiceAssessorIds.includes(c.staffId);
  const isOffice = (c) => !!(c.caps.seeAll && c.caps.settings);   // Principal and Admin by default
  function canHear(c, L) {
    if (c.caps.seeAll) return true;
    if (L.kind === 'T') return (!!c.staffId && L.ref === c.staffId) || (!!c.caps.markVoice && isAssessor(c));
    if (isFamily(c, L)) return true;
    return !!c.caps.markVoice && inRooms(c, L);
  }
  function canMark(c, L) {
    if (!c.caps.markVoice) return false;
    if (L.kind === 'T') return !(c.staffId && L.ref === c.staffId) && (c.caps.seeAll || isAssessor(c));   // nobody marks their own note
    return c.caps.seeAll || inRooms(c, L);
  }
  async function consentOf(studentId) {
    const r = (await sql`SELECT status, parent_name, relation, method, note, by_name, by_role, at FROM se_consent WHERE student_id = ${studentId} ORDER BY id DESC LIMIT 1`)[0];
    return r ? { given: r.status === 'given', status: r.status, parentName: r.parent_name || '', relation: r.relation || '', method: r.method || '', note: r.note || '', by: r.by_name || '', at: iso(r.at) }
      : { given: false, status: 'none', parentName: '', relation: '', method: '', note: '', by: '', at: '' };
  }
  /** True when this lesson still needs its Talk Time recording sent before it counts as done (setting speakToComplete).
      Children without a parent's consent, or with voice notes or student parts switched off, finish on the quiz alone. */
  async function speakStillNeeded(c, L, lesson) {
    if (!c.settings.speakToComplete || !c.settings.fourParts || !c.settings.voiceOn || !lessonParts(lesson).includes('speak')) return false;
    if (L.kind === 'S' && (!c.settings.partsForStudents || !(await consentOf(L.ref)).given)) return false;
    const r = await sql`SELECT id FROM se_voice WHERE learner_id = ${L.key} AND unit_id = ${partRef(lesson.id, 'speak')} LIMIT 1`;
    return !r.length;
  }
  async function logVoice(voiceId, learnerKey, action, detail, req, role) {
    await sql`INSERT INTO se_voice_log (id, voice_id, learner_id, action, detail, by_name, by_role) VALUES (${sortableId('svl_')}, ${voiceId || null}, ${learnerKey || null}, ${action},
      ${detail ? String(detail).slice(0, 600) : null}, ${req ? who(req) : 'System'}, ${role || 'System'})`;
  }
  async function dropAudio(rows, reason, req, role, action) {
    for (const v of rows) {
      await sql`DELETE FROM se_voice_audio WHERE voice_id = ${v.id}`;
      await sql`UPDATE se_voice SET audio_deleted_at = NOW(), deleted_reason = ${reason} WHERE id = ${v.id}`;
      await logVoice(v.id, v.learner_id, action, reason, req, role);
    }
  }
  /* recordings older than the school's retention period lose their sound (scores and comments stay); runs at most hourly, and every 6 hours */
  let lastPurge = 0;
  async function purgeOld(force) {
    if (!force && Date.now() - lastPurge < 3600e3) return 0;
    lastPurge = Date.now();
    const { settings } = await readSettings();
    const cutoff = new Date(Date.now() - settings.retentionDays * 86400e3).toISOString();
    const old = await sql`SELECT id, learner_id FROM se_voice WHERE audio_deleted_at IS NULL AND created_at < ${cutoff} LIMIT 1000`;
    await dropAudio(old, `Kept ${settings.retentionDays} days, then deleted automatically`, null, null, 'expired');
    return old.length;
  }
  const purgeTimer = setInterval(() => {
    try { if (addonOn(ADDON.id)) ensure().then(() => purgeOld(true)).catch(e => (log || console.error)('spoken voice purge error:', e)); } catch (_) { /* never stop the server */ }
  }, 6 * 3600e3);
  if (purgeTimer && purgeTimer.unref) purgeTimer.unref();

  function voiceOut(r, c, L) {
    const gone = !!r.audio_deleted_at;
    const pr = parsePartRef(r.unit_id);
    return { id: r.id, unitId: pr ? '' : (r.unit_id || ''), lessonId: pr ? pr.lessonId : '', part: pr ? pr.part : '', course: r.course || '', prompt: r.prompt || '', seconds: Number(r.seconds) || 0, status: r.status,
      scores: J(r.scores, null), avg: r.avg10 == null ? null : Number(r.avg10) / 10, comment: r.comment || '', markedBy: r.marked_by || '', markedAt: r.marked_at ? iso(r.marked_at) : '',
      at: iso(r.created_at), retryOf: r.retry_of || '', spotChecked: !!Number(r.spot_checked || 0), hasAudio: !gone, deletedReason: gone ? (r.deleted_reason || '') : '',
      canHear: !gone && canHear(c, L), canMark: canMark(c, L) && (!gone || r.status === 'marked') };
  }
  async function voiceSummary(L, c, progress, units) {
    const set = c.settings;
    const rows = await sql`SELECT id, learner_id, unit_id, course, prompt, seconds, status, scores, avg10, comment, marked_by, marked_at, spot_checked, retry_of, created_at, audio_deleted_at, deleted_reason
      FROM se_voice WHERE learner_id = ${L.key} ORDER BY created_at DESC LIMIT 60`;
    const consent = L.kind === 'S' ? await consentOf(L.ref) : null;
    const wk = weekStart(todayStr());
    const ct = await content(); const course = ct.courses[courseKey(L.track, L.level)];
    const us = (course && course.units) || [];
    const prompts = us.map(u => Object.assign({ unitId: u.id, no: u.no, title: u.title, titleTe: u.titleTe || '' }, voicePromptFor(u, L.track)));
    const open = us.find(u => !(units[u.id] && units[u.id].status === 'mastered') && (u.lessons || []).some(l => l.ready !== false && !(progress[l.id] && progress[l.id].completed)));
    return { on: set.voiceOn, needsConsent: L.kind === 'S', consent, minSeconds: set.voiceMinSeconds, maxSeconds: set.voiceMaxSeconds, perWeek: set.voicePerWeek,
      thisWeek: rows.filter(r => !String(r.unit_id || '').includes('#') && iso(r.created_at).slice(0, 10) >= wk).length, total: rows.length,   // lesson-part recordings (Read Out, Talk Time) are not weekly voice notes
      markedAvgs: rows.filter(r => r.status === 'marked' && r.avg10 != null).map(r => Number(r.avg10) / 10),
      canRecord: !!(set.voiceOn && canLearnAs(c, L) && (L.kind !== 'S' || (consent && consent.given))),
      canConsent: L.kind === 'S' && (isFamily(c, L) || isOffice(c)), canDelete: isOffice(c),
      rubric: set.rubric, prompts, suggestedUnit: open ? open.id : (us.length ? us[us.length - 1].id : ''),
      notes: rows.slice(0, 20).map(r => voiceOut(r, c, L)) };
  }

  /* consent: the parent (family login) gives or withdraws it in the app; the Principal or Admin records a signed paper form */
  app.get('/api/spoken/consent/:key', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const L = await learner(req.params.key, false);
      if (!L || L.kind !== 'S') return res.status(404).json({ error: 'Student not found.' });
      if (!canSee(c, L) && !isFamily(c, L)) return deny(res, 'You cannot see this student.');
      const hist = await sql`SELECT status, parent_name, relation, method, note, by_name, by_role, at FROM se_consent WHERE student_id = ${L.ref} ORDER BY id DESC LIMIT 50`;
      return res.json({ consent: await consentOf(L.ref), history: hist.map(r => ({ status: r.status, parentName: r.parent_name || '', relation: r.relation || '', method: r.method, note: r.note || '', by: r.by_name || '', role: r.by_role || '', at: iso(r.at) })),
        canConsent: isFamily(c, L) || isOffice(c) });
    } catch (e) { return fail(res, e, 'consent'); }
  });
  app.post('/api/spoken/consent', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const b = req.body || {};
      const L = await learner(String(b.learner || ''), false);
      if (!L || L.kind !== 'S') return res.status(404).json({ error: 'Student not found.' });
      const family = isFamily(c, L), office = isOffice(c);
      if (!family && !office) return deny(res, 'Only the parent, the Principal or the Admin can record consent for voice notes.');
      const give = b.give === true;
      const parentName = clean(b.parentName, 200), relation = clean(b.relation, 40), note = clean(b.note, MAX.reason);
      if (give) {
        if (family && b.iAmParent !== true) return res.status(400).json({ error: 'Please tick to confirm that you are the parent or guardian.' });
        if (parentName.length < 2) return res.status(400).json({ error: 'Write the parent\'s or guardian\'s name.' });
        if (!family && note.length < 3) return res.status(400).json({ error: 'Write where the signed consent form is kept (for example: "Signed form in the class file").' });
      } else if (!family && note.length < 3) return res.status(400).json({ error: 'Write a short reason (for example: "The parent asked by phone").' });
      const prev = await consentOf(L.ref);
      const method = family ? 'app' : 'paper';
      await sql`INSERT INTO se_consent (id, student_id, status, parent_name, relation, method, note, by_name, by_role) VALUES (${sortableId('scs_')}, ${L.ref}, ${give ? 'given' : 'withdrawn'},
        ${parentName || prev.parentName || null}, ${relation || prev.relation || null}, ${method}, ${note || null}, ${who(req)}, ${c.role})`;
      await logVoice(null, L.key, give ? 'consent' : 'withdraw', (give ? 'Consent given' : 'Consent withdrawn') + ' (' + (method === 'app' ? 'in the app' : 'paper form') + ')' + (note ? ': ' + note : ''), req, c.role);
      let deleted = 0;
      if (!give) {
        const rows = await sql`SELECT id, learner_id FROM se_voice WHERE learner_id = ${L.key} AND audio_deleted_at IS NULL`;
        await dropAudio(rows, 'Deleted because consent was withdrawn', req, c.role, 'deleted'); deleted = rows.length;
      }
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-consent', L.key, (give ? 'Voice-note consent given' : 'Voice-note consent withdrawn') + ` (${method})` + (deleted ? `; ${deleted} recording(s) deleted` : ''), req.ip);
      return res.json({ ok: true, consent: await consentOf(L.ref), deleted });
    } catch (e) { return fail(res, e, 'consent save'); }
  });

  /* a learner sends a voice note (the sound arrives as base64 inside JSON) */
  app.post('/api/spoken/voice', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!c.settings.voiceOn) return deny(res, 'Voice notes are switched off for the school.');
      const L = await learnerFromBody(c, req, res); if (!L) return;
      const b = req.body || {};
      if (L.kind === 'S' && !(await consentOf(L.ref)).given) return res.status(403).json({ error: 'A parent needs to give consent before voice notes can be recorded.', needConsent: true });
      const ct = await content();
      // a lesson part (Read Out or Talk Time) or a unit's voice note
      const part = ['read', 'speak'].includes(b.part) ? b.part : '';
      const lhit = part ? ct.lessonIx.get(String(b.lessonId || '')) : null;
      if (part && (!lhit || lhit.c.key[0] !== L.kind || !lessonParts(lhit.l).includes(part))) return res.status(400).json({ error: 'This lesson has no such part.' });
      if (part && L.kind === 'S' && !c.settings.partsForStudents) return deny(res, 'The school has switched this part off for students.');
      const hit = part ? { u: lhit.u, c: lhit.c } : ct.unitIx.get(String(b.unitId || ''));
      if (!hit || hit.c.key[0] !== L.kind) return res.status(400).json({ error: 'Choose a unit.' });
      if (!isReleased(ct, c.settings, hit.c.key)) return deny(res, 'This level is waiting for the Principal\'s review.');
      const secs = Math.round(Number(b.seconds) || 0);
      const minS = part === 'read' ? 5 : c.settings.voiceMinSeconds, maxS = part === 'read' ? Math.max(c.settings.voiceMaxSeconds, 120) : c.settings.voiceMaxSeconds;
      if (secs < minS) return res.status(400).json({ error: `Please speak for at least ${minS} seconds.` });
      if (secs > maxS + 5) return res.status(400).json({ error: `Please keep it under ${maxS} seconds.` });
      const a = checkAudio(b.audio, b.mime, MAX_AUDIO); if (!a.ok) return res.status(400).json({ error: a.error });
      const n = (await sql`SELECT COUNT(*) AS n FROM se_voice WHERE learner_id = ${L.key} AND created_at >= ${todayStr() + ' 00:00:00'}`)[0];
      if (Number((n || {}).n || 0) >= 20) return res.status(429).json({ error: 'That is enough voice notes for today. Please try again tomorrow.' });
      let retryOf = null;
      if (b.retryOf) { const r = (await sql`SELECT id, learner_id FROM se_voice WHERE id = ${String(b.retryOf).slice(0, 40)}`)[0]; if (r && r.learner_id === L.key) retryOf = r.id; }
      const id = sortableId('svn_');
      const promptText = part === 'read' ? 'Read Out: ' + clean(lhit.l.readAloud.text, 3000) : part === 'speak' ? 'Talk Time: ' + clean(lhit.l.speak.task, 1000) : voicePromptFor(hit.u, L.track).en;
      // Read Out with mentor review switched off: the recording is kept only as practice and counts as done
      const status = part === 'read' && !c.settings.readAloudReview ? 'marked' : 'waiting';
      await sql`INSERT INTO se_voice (id, learner_id, unit_id, course, prompt, mime, bytes, seconds, status, retry_of, by_user) VALUES (${id}, ${L.key}, ${part ? partRef(lhit.l.id, part) : hit.u.id}, ${hit.c.key},
        ${promptText}, ${a.mime}, ${a.bytes}, ${secs}, ${status}, ${retryOf}, ${who(req)})`;
      await sql`INSERT INTO se_voice_audio (voice_id, data) VALUES (${id}, ${String(b.audio)})`;
      if (retryOf) await sql`UPDATE se_voice SET status = 'retried' WHERE id = ${retryOf} AND status = 'returned'`;
      if (part === 'speak') {   // the quiz was already passed: sending Talk Time now finishes the lesson
        const tk = L.track === 'teacher' ? 'T' : (lhit.c.key.slice(2) || 'F');
        await sql`UPDATE se_progress SET completed = 1, completed_at = COALESCE(completed_at, ${todayStr()}) WHERE learner_id = ${L.key} AND lesson_id = ${lhit.l.id} AND completed = 0 AND best_pct >= ${c.settings.minScore[tk]}`;
      }
      await logVoice(id, L.key, 'recorded', part ? `${secs} seconds, ${c.settings.partNames[part] || PART_NAMES[part].en}, lesson ${lhit.l.id}` : `${secs} seconds, unit ${hit.u.no}`, req, c.role);
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'voice save'); }
  });

  /* the marking queue (oldest first), or with ?spot=1 the Principal's monthly spot-check of marked notes */
  app.get('/api/spoken/voice/queue', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.markVoice) return deny(res, 'You cannot mark voice notes.');
      await purgeOld();
      const spot = String(req.query.spot || '') === '1';
      if (spot && !c.caps.seeAll) return deny(res, 'Only the Principal or Admin does the spot-check.');
      const since = new Date(Date.now() - 30 * 86400e3).toISOString();
      let left = 0;
      if (spot) { const d = (await sql`SELECT COUNT(*) AS n FROM se_voice_log WHERE action = 'spotcheck' AND at >= ${since}`)[0]; left = Math.max(0, c.settings.spotCheckPerMonth - Number((d || {}).n || 0)); }
      const rows = spot
        ? await sql`SELECT id, learner_id, unit_id, course, prompt, seconds, status, scores, avg10, comment, marked_by, marked_at, spot_checked, retry_of, created_at, audio_deleted_at, deleted_reason
            FROM se_voice WHERE status = 'marked' AND spot_checked = 0 AND audio_deleted_at IS NULL AND marked_at >= ${since} ORDER BY id DESC LIMIT 400`
        : await sql`SELECT id, learner_id, unit_id, course, prompt, seconds, status, scores, avg10, comment, marked_by, marked_at, spot_checked, retry_of, created_at, audio_deleted_at, deleted_reason
            FROM se_voice WHERE status = 'waiting' AND audio_deleted_at IS NULL ORDER BY created_at LIMIT 400`;
      const seen = new Map(), out = [];
      for (const r of rows) {
        if (spot && out.length >= left) break;
        if (!seen.has(r.learner_id)) seen.set(r.learner_id, await learner(r.learner_id, false));
        const L = seen.get(r.learner_id);
        if (!L || !canMark(c, L)) continue;
        if (spot && r.marked_by === who(req)) continue;   // a spot-check is of someone else's marking
        out.push(Object.assign(voiceOut(r, c, L), { learner: { key: L.key, name: L.name, className: L.className, section: L.section, level: L.level, track: L.track } }));
      }
      return res.json({ rows: out, rubric: c.settings.rubric, spot, spotLeft: spot ? left : null });
    } catch (e) { return fail(res, e, 'voice queue'); }
  });

  /* play a recording: every listen is logged */
  app.get('/api/spoken/voice/:id/audio', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;   // nobody listens to a child's voice while using "Log in as"
      const v = (await sql`SELECT id, learner_id, mime, created_at, audio_deleted_at FROM se_voice WHERE id = ${req.params.id}`)[0];
      if (!v) return res.status(404).json({ error: 'Voice note not found.' });
      const L = await learner(v.learner_id, false);
      if (!L || !canHear(c, L)) return deny(res, 'You cannot listen to this voice note.');
      const madeAt = Date.parse(iso(v.created_at));
      if (!v.audio_deleted_at && !isNaN(madeAt) && Date.now() - madeAt > c.settings.retentionDays * 86400e3) { await purgeOld(true); v.audio_deleted_at = 'now'; }
      const a = v.audio_deleted_at ? null : (await sql`SELECT data FROM se_voice_audio WHERE voice_id = ${v.id}`)[0];
      if (!a) return res.status(410).json({ error: 'This recording has been deleted. The scores and comments are kept.' });
      await logVoice(v.id, L.key, 'listen', null, req, c.role);
      res.set('Cache-Control', 'no-store'); res.set('Content-Type', v.mime || 'audio/webm');
      return res.send(Buffer.from(String(a.data), 'base64'));
    } catch (e) { return fail(res, e, 'voice audio'); }
  });

  /* mark on the rubric, or send back with a comment for another try. A changed score keeps the old one and the reason. */
  app.post('/api/spoken/voice/:id/mark', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const v = (await sql`SELECT * FROM se_voice WHERE id = ${req.params.id}`)[0];
      if (!v) return res.status(404).json({ error: 'Voice note not found.' });
      const L = await learner(v.learner_id, false);
      if (!L || !canMark(c, L)) return deny(res, 'You cannot mark this voice note.');
      if (v.audio_deleted_at && v.status !== 'marked') return res.status(410).json({ error: 'This recording has been deleted, so it cannot be marked.' });
      if (v.status === 'retried') return res.status(400).json({ error: 'The learner has already sent a new try. Please mark that one.' });
      const b = req.body || {};
      const back = b.returnForRetry === true, spot = b.spot === true && !!c.caps.seeAll;
      const comment = clean(b.comment, 1000), reason = clean(b.reason, MAX.reason);
      const remark = v.status === 'marked';
      if (back && remark) return res.status(400).json({ error: 'This note is already marked. Change the score instead.' });
      if (back && comment.length < 3) return res.status(400).json({ error: 'Write what to correct, so the learner can try again.' });
      let sc = null;
      if (!back || (b.scores && Object.keys(b.scores).length)) { sc = voiceScore(b.scores, c.settings.rubric); if (!sc.ok) return res.status(400).json({ error: sc.error }); }
      const oldScores = J(v.scores, null);
      const changed = remark && JSON.stringify(oldScores) !== JSON.stringify(sc && sc.scores);
      if (changed && reason.length < 5) return res.status(400).json({ error: 'Write why the score is being changed. The old score and your reason are kept.' });
      const avg10 = sc ? Math.round(sc.avg * 10) : null;
      await sql`UPDATE se_voice SET status = ${back ? 'returned' : 'marked'}, scores = ${sc ? JSON.stringify(sc.scores) : null}, avg10 = ${avg10}, comment = ${comment || null},
        marked_by = ${remark && !changed ? (v.marked_by || who(req)) : who(req)}, marked_role = ${remark && !changed ? (v.marked_role || c.role) : c.role}, marked_at = ${remark && !changed && v.marked_at ? iso(v.marked_at) : new Date().toISOString()},
        spot_checked = ${spot ? 1 : Number(v.spot_checked || 0)} WHERE id = ${v.id}`;
      const fmt = (s, a) => (s ? Object.entries(s).map(([k, n]) => k + ' ' + n).join(', ') + (a == null ? '' : ' (average ' + (Number(a) / 10) + ')') : '');
      if (changed) {
        await addChange(L, 'voice-mark', v.id, fmt(oldScores, v.avg10), fmt(sc.scores, avg10), reason, req, c.role);
        await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-voice-mark', v.id, `Voice-note score changed: ${fmt(oldScores, v.avg10)} -> ${fmt(sc.scores, avg10)}: ${reason}`, req.ip);
      }
      const action = spot ? 'spotcheck' : back ? 'returned' : remark ? 'remarked' : 'marked';
      await logVoice(v.id, L.key, action, back ? 'Sent back: ' + comment : (spot && !changed ? 'Spot-check: score confirmed' : fmt(sc && sc.scores, avg10)), req, c.role);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'voice mark'); }
  });

  /* the Principal or Admin deletes a recording (or all of a learner's) on request; the scores stay and the deletion is logged */
  app.post('/api/spoken/voice/:id/delete', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!isOffice(c)) return deny(res, 'Only the Principal or Admin can delete a recording.');
      const reason = clean((req.body || {}).reason, MAX.reason);
      if (reason.length < 5) return res.status(400).json({ error: 'Write a short reason (for example: "The parent asked").' });
      const v = (await sql`SELECT id, learner_id, audio_deleted_at FROM se_voice WHERE id = ${req.params.id}`)[0];
      if (!v) return res.status(404).json({ error: 'Voice note not found.' });
      if (!v.audio_deleted_at) await dropAudio([v], 'Deleted on request: ' + reason, req, c.role, 'deleted');
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-voice-delete', v.id, 'Voice recording deleted: ' + reason, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'voice delete'); }
  });
  app.post('/api/spoken/learner/:key/voice/delete', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      if (!isOffice(c)) return deny(res, 'Only the Principal or Admin can delete recordings.');
      const reason = clean((req.body || {}).reason, MAX.reason);
      if (reason.length < 5) return res.status(400).json({ error: 'Write a short reason (for example: "The parent asked").' });
      const L = await learner(req.params.key, false); if (!L) return res.status(404).json({ error: 'Learner not found.' });
      const rows = await sql`SELECT id, learner_id FROM se_voice WHERE learner_id = ${L.key} AND audio_deleted_at IS NULL`;
      await dropAudio(rows, 'Deleted on request: ' + reason, req, c.role, 'deleted');
      await auditNote(req.authUser.name, c.role, 'POST', 'spoken-english-voice-delete', L.key, `All voice recordings deleted (${rows.length}): ${reason}`, req.ip);
      return res.json({ ok: true, deleted: rows.length });
    } catch (e) { return fail(res, e, 'voice delete all'); }
  });

  /* who listened, marked, deleted, gave or withdrew consent: the Principal and Admin see it, and so does the family (or the teacher, for their own notes) */
  app.get('/api/spoken/voice-log/:key', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const L = await learner(req.params.key, false); if (!L) return res.status(404).json({ error: 'Learner not found.' });
      const own = L.kind === 'T' && !!c.staffId && L.ref === c.staffId;
      if (!c.caps.seeAll && !isFamily(c, L) && !own) return deny(res, 'You cannot see this log.');
      const rows = await sql`SELECT voice_id, action, detail, by_name, by_role, at FROM se_voice_log WHERE learner_id = ${L.key} ORDER BY id DESC LIMIT 300`;
      return res.json({ log: rows.map(r => ({ voiceId: r.voice_id || '', action: r.action, detail: r.detail || '', by: r.by_name || '', role: r.by_role || '', at: iso(r.at) })) });
    } catch (e) { return fail(res, e, 'voice log'); }
  });
  /* ======================= Four-part lessons: Read Out, Talk Time, Pen It Down ======================= */
  /** The newest Read Out / Talk Time recording and Pen It Down answer of each lesson, for one learner. */
  async function partRows(L) {
    const v = await sql`SELECT id, unit_id, status, comment, created_at FROM se_voice WHERE learner_id = ${L.key} AND unit_id LIKE ${'%#%'} ORDER BY created_at`;
    const w = await sql`SELECT id, lesson_id, status, comment, words, created_at FROM se_writing WHERE learner_id = ${L.key} ORDER BY created_at`;
    const voice = {}, writing = {};
    for (const r of v) { const pr = parsePartRef(r.unit_id); if (!pr) continue; (voice[pr.lessonId] = voice[pr.lessonId] || {})[pr.part] = { id: r.id, status: r.status, comment: r.comment || '' }; }
    for (const r of w) writing[r.lesson_id] = { id: r.id, status: r.status, comment: r.comment || '', words: Number(r.words) || 0 };
    return { voice, writing };
  }
  /** Part state of every four-part lesson in the learner's course: { lessonId: { listen, read, speak, write, all } }. */
  async function partsState(L, c, progress, course) {
    if (!c.settings.fourParts || !course) return {};
    const { voice, writing } = await partRows(L); const out = {};
    for (const u of course.units || []) for (const l of u.lessons || []) {
      if (!lessonParts(l).length) continue;
      out[l.id] = lessonPartState(l, { listenDone: !!(progress[l.id] && progress[l.id].completed), voice: voice[l.id] || {}, writing: writing[l.id] || null, readAloudReview: c.settings.readAloudReview });
    }
    return out;
  }
  const writingOut = (r, c, L) => ({ id: r.id, lessonId: r.lesson_id, course: r.course || '', task: r.task || '', text: r.body || '', words: Number(r.words) || 0, status: r.status, comment: r.comment || '',
    markedBy: r.marked_by || '', markedAt: r.marked_at ? iso(r.marked_at) : '', at: iso(r.created_at), retryOf: r.retry_of || '', canMark: canMark(c, L) });

  /* the learner's own submissions for one lesson (and the mentor's comments) */
  app.get('/api/spoken/lesson/:id/parts', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const L = await learner(String(req.query.learner || ''), false); if (!L) return res.status(404).json({ error: 'Learner not found.' });
      if (!canHear(c, L) && !canLearnAs(c, L)) return deny(res);
      const ct = await content(); const hit = ct.lessonIx.get(req.params.id);
      if (!hit) return res.status(404).json({ error: 'Lesson not found.' });
      const pr = await sql`SELECT completed FROM se_progress WHERE learner_id = ${L.key} AND lesson_id = ${hit.l.id}`;
      const { voice, writing } = await partRows(L);
      const v = voice[hit.l.id] || {}, w = writing[hit.l.id] || null;
      const state = lessonPartState(hit.l, { listenDone: !!(pr[0] && Number(pr[0].completed)), voice: v, writing: w, readAloudReview: c.settings.readAloudReview });
      const wRow = w ? (await sql`SELECT * FROM se_writing WHERE id = ${w.id}`)[0] : null;
      return res.json({ state, read: v.read || null, speak: v.speak || null, writing: wRow ? writingOut(wRow, c, L) : null,
        minWords: (hit.l.write && hit.l.write.minWords) || c.settings.writeMinWords[L.kind === 'T' ? 'T' : 'S'], readAloudReview: c.settings.readAloudReview,
        notebook: !!(c.settings.starterNoTyping && hit.c.key === 'S-F') });
    } catch (e) { return fail(res, e, 'lesson parts'); }
  });

  /* a learner sends a Pen It Down answer */
  app.post('/api/spoken/writing', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const L = await learnerFromBody(c, req, res); if (!L) return;
      const b = req.body || {};
      const ct = await content(); const hit = ct.lessonIx.get(String(b.lessonId || ''));
      if (!hit || hit.c.key[0] !== L.kind || !lessonParts(hit.l).includes('write')) return res.status(400).json({ error: 'This lesson has no Pen It Down part.' });
      if (L.kind === 'S' && !c.settings.partsForStudents) return deny(res, 'The school has switched this part off for students.');
      if (!isReleased(ct, c.settings, hit.c.key)) return deny(res, 'This level is waiting for the Principal\'s review.');
      const minW = intIn(hit.l.write.minWords, 1, 400, c.settings.writeMinWords[L.kind === 'T' ? 'T' : 'S']);
      // Starter children may write in their notebook instead; the mentor checks the notebook and approves here
      const notebook = b.notebook === true && c.settings.starterNoTyping && hit.c.key === 'S-F';
      const w = notebook ? { ok: true, text: NOTEBOOK_TEXT, words: 0 } : checkWriting(b.text, minW); if (!w.ok) return res.status(400).json({ error: w.error });
      const prev = (await sql`SELECT id, status FROM se_writing WHERE learner_id = ${L.key} AND lesson_id = ${hit.l.id} ORDER BY created_at DESC LIMIT 1`)[0];
      if (prev && prev.status === 'waiting') return res.status(400).json({ error: 'Your answer is already with the mentor. Please wait for the check.' });
      if (prev && prev.status === 'approved') return res.status(400).json({ error: 'This answer is already approved.' });
      const n = (await sql`SELECT COUNT(*) AS n FROM se_writing WHERE learner_id = ${L.key} AND created_at >= ${todayStr() + ' 00:00:00'}`)[0];
      if (Number((n || {}).n || 0) >= 20) return res.status(429).json({ error: 'That is enough writing for today. Please try again tomorrow.' });
      const id = sortableId('swr_');
      await sql`INSERT INTO se_writing (id, learner_id, lesson_id, course, task, body, words, status, retry_of, by_user) VALUES (${id}, ${L.key}, ${hit.l.id}, ${hit.c.key}, ${clean(hit.l.write.task, 1000)},
        ${w.text}, ${w.words}, 'waiting', ${prev && prev.status === 'returned' ? prev.id : null}, ${who(req)})`;
      if (prev && prev.status === 'returned') await sql`UPDATE se_writing SET status = 'retried' WHERE id = ${prev.id}`;
      return res.json({ ok: true, id });
    } catch (e) { return fail(res, e, 'writing save'); }
  });

  /* the mentor's queue of Pen It Down answers (oldest first) */
  app.get('/api/spoken/writing/queue', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.markVoice) return deny(res, 'You cannot check writing.');
      const rows = await sql`SELECT * FROM se_writing WHERE status = 'waiting' ORDER BY created_at LIMIT 400`;
      const seen = new Map(), out = [];
      for (const r of rows) {
        if (!seen.has(r.learner_id)) seen.set(r.learner_id, await learner(r.learner_id, false));
        const L = seen.get(r.learner_id);
        if (!L || !canMark(c, L)) continue;
        out.push(Object.assign(writingOut(r, c, L), { learner: { key: L.key, name: L.name, className: L.className, section: L.section, level: L.level, track: L.track } }));
      }
      return res.json({ rows: out });
    } catch (e) { return fail(res, e, 'writing queue'); }
  });

  /* approve, or send back with what to correct */
  app.post('/api/spoken/writing/:id/mark', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!noImpersonation(req, res)) return;
      const r = (await sql`SELECT * FROM se_writing WHERE id = ${req.params.id}`)[0];
      if (!r) return res.status(404).json({ error: 'Answer not found.' });
      const L = await learner(r.learner_id, false);
      if (!L || !canMark(c, L)) return deny(res, 'You cannot check this answer.');
      if (r.status !== 'waiting') return res.status(400).json({ error: 'This answer has already been checked.' });
      const b = req.body || {}; const approve = b.approve === true; const comment = clean(b.comment, 1000);
      if (!approve && comment.length < 3) return res.status(400).json({ error: 'Write what to correct, so the learner can try again.' });
      await sql`UPDATE se_writing SET status = ${approve ? 'approved' : 'returned'}, comment = ${comment || null}, marked_by = ${who(req)}, marked_role = ${c.role}, marked_at = ${new Date().toISOString()} WHERE id = ${r.id}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'writing mark'); }
  });

  /* ======================= Phase 3: Teacher Growth link and admissions figures ======================= */
  /** The Spoken English part of Teacher Growth, for teachers who take the course. Skipped teachers (Telugu, Hindi, PET...) are never in
   *  the list, so they get no line at all. The Teacher Growth screen adds it only when it raises the score (see addOnly). */
  app.get('/api/spoken/growth-link', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      const set = c.settings;
      if (!set.growthOn) return res.json({ on: false, reason: 'switched off', people: {} });
      if (!set.teachersOpen) return res.json({ on: false, reason: 'the teachers\' course is not open yet', people: {} });
      let ids = [];
      if (c.caps.seeAll) ids = (await staffCourseList(set)).filter(x => x.takes).map(x => x.id);
      else if (c.staffId && !c.skipsCourse) ids = [c.staffId];
      if (!ids.length) return res.json({ on: true, weight: set.growthWeight, people: {} });
      const prog = await sql`SELECT learner_id, AVG(best_pct) AS a, SUM(completed) AS n FROM se_progress GROUP BY learner_id`;
      const pm = new Map(prog.map(r => [String(r.learner_id), { avg: r.a == null ? null : Number(r.a), done: Number(r.n || 0) }]));
      const voice = await sql`SELECT learner_id, avg10 FROM se_voice WHERE status = 'marked' AND avg10 IS NOT NULL ORDER BY created_at DESC`;
      const vm = new Map(); voice.forEach(v => { const k = String(v.learner_id); const a = vm.get(k) || []; if (a.length < 3) a.push(Number(v.avg10) / 10); vm.set(k, a); });
      // which sections each teacher teaches English in (Manage Subjects), and the students there (only once the student course is open)
      const rooms = new Map();
      if (set.studentsOpen) {
        let subj = []; try { subj = await sql`SELECT name, class_name, section_staff FROM subjects`; } catch (e) { subj = []; }
        for (const r of subj) { if (!/english/i.test(String(r.name || ''))) continue; const ss = J(r.section_staff, {}) || {};
          for (const [sec, sids] of Object.entries(ss)) (Array.isArray(sids) ? sids : []).forEach(id => { const k = String(id); const a = rooms.get(k) || new Set(); a.add(r.class_name + '|' + sec); rooms.set(k, a); }); }
      }
      const studs = rooms.size ? await activeStudents(c.settings) : [];
      const people = {};
      for (const id of ids) {
        const p = pm.get('T:' + id) || { avg: null, done: 0 };
        const v = vm.get('T:' + id) || [];
        const own = { lessonsAvg: p.avg, lessonsDone: p.done, voiceAvg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
        const my = rooms.get(id);
        let classes = null;
        if (my && my.size) {
          const kids = studs.filter(s => my.has(s.class_name + '|' + s.section));
          const started = kids.map(s => pm.get('S:' + s.id)).filter(x => x && x.done > 0);
          classes = { students: kids.length, started: started.length, avg: started.length ? started.reduce((a, x) => a + (x.avg || 0), 0) / started.length : null, sections: Array.from(my).map(x => x.replace('|', ' ')) };
        }
        const g = growthPart(own, classes);
        if (g.score == null) continue;   // nothing measured yet: no line, nothing changes
        people[id] = Object.assign(g, { lessonsDone: p.done, voiceNotes: v.length, sections: classes ? classes.sections : [], students: classes ? classes.students : 0, practising: classes ? classes.started : 0 });
      }
      return res.json({ on: true, weight: set.growthWeight, people });
    } catch (e) { return fail(res, e, 'growth link'); }
  });

  /** Figures for visiting parents (Admissions & Retention) and the Principal: counts from the module's own records only.
   *  A percentage is given only when enough children are counted; until then the screen says so. */
  app.get('/api/spoken/admissions-report', async (req, res) => {
    try {
      const c = await ctx(req, res); if (!c) return;
      if (!c.caps.seeAll) return deny(res, 'Only the Principal or Admin can see the school figures.');
      const set = c.settings, minN = set.reportMinStudents;
      const t = todayStr(); const y = Number(t.slice(0, 4)) - (t.slice(5, 7) < '06' ? 1 : 0);
      const yearStart = set.termStart || (y + '-06-01');
      const totalStudents = (await activeStudents(set)).length;
      const ls = await sql`SELECT id, level, confirmed, placed_at FROM se_learners WHERE kind = 'S'`;
      const prog = await sql`SELECT learner_id, SUM(completed) AS n, AVG(best_pct) AS a FROM se_progress WHERE learner_id LIKE 'S:%' GROUP BY learner_id`;
      const practising = prog.filter(r => Number(r.n || 0) > 0);
      const lessons = practising.reduce((a, r) => a + Number(r.n || 0), 0);
      const changes = await sql`SELECT learner_id, what, before_v, after_v FROM se_changes WHERE what = 'level' AND learner_id LIKE 'S:%' AND at >= ${yearStart + ' 00:00:00'}`;
      const up = movedUp(changes.map(x => ({ learner: x.learner_id, what: x.what, before: x.before_v, after: x.after_v })));
      const vRows = await sql`SELECT COUNT(*) AS n, AVG(avg10) AS a FROM se_voice WHERE status = 'marked' AND learner_id LIKE 'S:%'`;
      const voiceMarked = Number((vRows[0] || {}).n || 0);
      const levels = {}; LEVELS.forEach(l => { levels[l] = 0; }); ls.filter(r => r.confirmed).forEach(r => { if (levels[r.level] != null) levels[r.level]++; });
      const placed = ls.filter(r => r.placed_at).length;
      const takers = (await staffCourseList(set)).filter(x => x.takes);
      const tProg = await sql`SELECT learner_id, SUM(completed) AS n FROM se_progress WHERE learner_id LIKE 'T:%' GROUP BY learner_id`;
      const takerIds = new Set(takers.map(x => 'T:' + x.id));
      const teachersPractising = tProg.filter(r => takerIds.has(String(r.learner_id)) && Number(r.n || 0) > 0).length;
      const ready = placed >= minN && practising.length >= minN;
      return res.json({
        yearStart, minN, ready, studentsOpen: set.studentsOpen, teachersOpen: set.teachersOpen,
        totalStudents, placed, practising: practising.length, practisingPct: fairPct(practising.length, totalStudents, minN), lessons,
        movedUp: up, movedUpPct: fairPct(up, placed, minN), confirmedLevels: levels,
        voiceMarked, voiceAvg: voiceMarked >= minN ? Math.round(Number((vRows[0] || {}).a || 0)) / 10 : null,
        teachers: { taking: takers.length, practising: teachersPractising },
        canDo: CAN_DO, levelNames: levelNamesFor(set).en, cefr: CEFR.student,
        note: ready ? 'Figures from the module\'s own records. Every number can be shown from the records.' : `Not enough results yet to show to parents (needs at least ${minN} children placed and practising). Show the level scale and a sample lesson instead.`,
      });
    } catch (e) { return fail(res, e, 'admissions report'); }
  });
}
