// Learning Support (optional add-on): spot children who are falling behind EARLY, find the real gap by skill level,
// put them in small groups with a plan, make the teacher's follow-up one tap, and prove with a re-test that it worked.
//
// Method (research-backed): teach to the child's actual level (Teaching at the Right Level), three tiers of support
// (Tier 1 = normal class, Tier 2 = small group, Tier 3 = intensive / one-to-one), short frequent sessions, regular progress
// monitoring, and an exit only when a re-test shows the gap is closed.
//
// Everything that DECIDES something is a plain exported function here so it can be tested without a database.
// Roles & Permissions key: 'learn_support' (view / create / edit / approve). A Teacher sees only the children they teach.

export const ADDON = { id: 'learnsupport', moduleKey: 'learn_support', kvKeys: [], scripts: ['94c-learning-support-ui.js', '94d-question-review-ui.js'] };

import * as ST from './ls-standard-test.js';
import * as QR from './ls-question-review.js';

const DAY = 86400000;
export const ACTIONS = ['view', 'create', 'edit', 'approve'];
export const MANAGERS = ['Admin', 'Principal'];
const DEFAULT_ROLE = { Principal: ['view', 'create', 'edit', 'approve'], Teacher: ['view', 'create', 'edit'] };

/** Does `role` hold `action`? A saved Roles & Permissions choice wins, otherwise the built-in default (Admin all). */
export function can(role, override, action) {
  if (role === 'Admin') return true;
  if (action === 'approve' && !MANAGERS.includes(role)) return false;           // approving / closing is never given to a Teacher by accident
  const o = override && override[ADDON.moduleKey];
  if (o && o[action] !== undefined) return !!o[action];
  return (DEFAULT_ROLE[role] || []).includes(action);
}

/* ---------- dates & small helpers ---------- */
const isIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(String(s) + 'T00:00:00Z'));
const clip = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
export const dayNo = (iso) => Math.floor(Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') / DAY);
export const addDays = (iso, n) => new Date(Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const ymd = (v) => {
  if (!v) return '';
  if (v instanceof Date) return isNaN(v) ? '' : v.toISOString().slice(0, 10);
  const s = String(v); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
};
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

/* ---------- settings (Admin only; the whole add-on is OFF until the Admin switches it on) ---------- */
export const DEFAULT_SETTINGS = {
  enabled: false,
  screenBy: '',           // date by which every teacher must have screened their children (empty = no deadline yet)
  planBy: '',             // date by which every urgent / needs-help child on a teacher's list must have a plan
  pilotClasses: [],       // first phase: only these classes are in the programme (empty = the whole school)
  standardTest: false,    // teachers must use the standard level test (fresh paper per child) wherever an approved question bank exists; OFF until the Admin switches it on
  teachersEnabled: false, // teachers can use it (OFF until the Admin has tried it out; Admin and Principal always can while the add-on is ON)
  reviewClasses: [],      // Question Review: only these classes are open to teachers (empty = every class)
  reviewOn: false,        // Question Review: assigned teachers check the draft test questions once (OFF until the Admin switches it on)
  parentVisible: false,   // parents see a small "extra support" card in their portal (OFF until the Admin decides)
  maxPlansPerTeacher: 12, // above this a teacher is overloaded
  parentTellDays: 7,      // a teacher must tell the parents within this many days of starting a plan
  passPct: 35,            // below this in a subject = "below pass"
  weakPct: 50,            // below this (but passing) = "weak"
  dropPts: 15,            // a fall of this many points between the last two exams
  attDays: 30, attLow: 75, attVeryLow: 60,
  hwDays: 21, hwRepeat: 4,
  watchPoints: 3,         // a child joins the watch list at this many points
  followUpDays: 7,        // an active case with no session note for this long is "overdue"
  escalateDays: 14,       // ... and goes to the Principal after this long
  reviewWeeks: 6,         // re-test date set when a plan starts
  minSessions: 6, minAttendPct: 60,   // evidence needed before a child can leave the programme
  groupMax: 10,
};
export function normalizeSettings(b) {
  const o = Object.assign({}, DEFAULT_SETTINGS, b && typeof b === 'object' ? b : {});
  const r = (k, lo, hi) => { o[k] = Math.min(hi, Math.max(lo, Math.round(num(o[k], DEFAULT_SETTINGS[k])))); };
  o.enabled = o.enabled === true || o.enabled === 1 || o.enabled === 'true';
  o.standardTest = o.standardTest === true || o.standardTest === 1 || o.standardTest === 'true';
  o.teachersEnabled = o.teachersEnabled === true || o.teachersEnabled === 1 || o.teachersEnabled === 'true';
  o.reviewClasses = Array.isArray(o.reviewClasses) ? [...new Set(o.reviewClasses.map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 60) : [];
  o.reviewOn = o.reviewOn === true || o.reviewOn === 1 || o.reviewOn === 'true';
  o.parentVisible = o.parentVisible === true || o.parentVisible === 1 || o.parentVisible === 'true';
  ['screenBy', 'planBy'].forEach((k) => { o[k] = /^\d{4}-\d{2}-\d{2}$/.test(String(o[k] || '')) ? String(o[k]) : ''; });
  r('maxPlansPerTeacher', 3, 40); r('parentTellDays', 1, 30);
  o.pilotClasses = Array.isArray(o.pilotClasses) ? [...new Set(o.pilotClasses.map((x) => String(x).trim().slice(0, 40)).filter(Boolean))].slice(0, 40) : [];
  r('passPct', 20, 60); r('weakPct', 30, 80); r('dropPts', 5, 40); r('attDays', 14, 90); r('attLow', 50, 95); r('attVeryLow', 30, 90);
  r('hwDays', 7, 60); r('hwRepeat', 2, 15); r('watchPoints', 2, 8); r('followUpDays', 3, 21); r('escalateDays', 5, 45);
  r('reviewWeeks', 3, 12); r('minSessions', 3, 20); r('minAttendPct', 40, 100); r('groupMax', 3, 20);
  if (o.weakPct <= o.passPct) o.weakPct = Math.min(80, o.passPct + 10);
  if (o.attVeryLow >= o.attLow) o.attVeryLow = Math.max(30, o.attLow - 10);
  if (o.escalateDays <= o.followUpDays) o.escalateDays = o.followUpDays + 7;
  return o;
}

/* ---------- class bands: the expectation changes with age ---------- */
export function bandOf(className) {
  const s = String(className || '').toLowerCase();
  if (/nursery|lkg|ukg|pre[- ]?(k|primary|school)|kg/.test(s)) return 'foundation';
  const m = s.match(/\d+/); const n = m ? Number(m[0]) : NaN;
  if (!Number.isFinite(n)) return 'middle';
  if (n <= 3) return 'foundation';
  if (n <= 5) return 'bridge';
  if (n <= 8) return 'middle';
  return 'senior';
}
export const BAND_LABEL = { foundation: 'Classes 1–3', bridge: 'Classes 4–5', middle: 'Classes 6–8', senior: 'Classes 9–10' };
/** The level a child of this band is expected to have reached (5 = fully at grade level). */
export const EXPECTED_LEVEL = { foundation: 3, bridge: 4, middle: 4, senior: 5 };

/* ---------- what we track ---------- */
export const FOCUS = [
  { subject: 'English', skills: ['Listening', 'Speaking', 'Reading', 'Writing'], icon: '🔤' },
  { subject: 'Maths', skills: [''], icon: '➗' },
  { subject: 'Science', skills: [''], icon: '🔬' },
  { subject: 'Telugu', skills: ['Reading', 'Writing'], icon: '📖' },
  { subject: 'Hindi', skills: ['Reading', 'Writing'], icon: '📖' },
  { subject: 'Social', skills: [''], icon: '🌏' },
];
export const focusKey = (subject, skill) => subject + '|' + (skill || '');
export function validFocus(subject, skill) {
  const f = FOCUS.find((x) => x.subject === subject);
  return !!f && f.skills.includes(skill || '');
}
/** Map a school subject name (as in the exam sheet) to one of our focus subjects, or '' when it is not one we track. */
export function focusSubjectOf(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('english') || /^eng\b/.test(s)) return 'English';
  if (s.includes('math')) return 'Maths';
  if (/scien|physic|chem|biolog|evs|environment/.test(s)) return 'Science';
  if (s.includes('telugu')) return 'Telugu';
  if (s.includes('hindi')) return 'Hindi';
  if (s.includes('social')) return 'Social';
  return '';
}

/** What each level means, so two teachers record the same level for the same child. Level 5 = at grade level. */
export const LEVEL_GUIDE = {
  'English|Listening': ['Does not respond to simple spoken English', 'Follows 1-step instructions ("sit down")', 'Follows 2-3 step instructions and answers simple questions', 'Understands a short story or class talk and answers questions', 'Understands grade-level talk, follows lessons in English'],
  'English|Speaking': ['Does not speak English words', 'Says single words / names of things', 'Speaks short sentences with help', 'Speaks in connected sentences about familiar topics', 'Speaks fluently and confidently at grade level'],
  'English|Reading': ['Cannot name letters or sounds', 'Knows letters and sounds, cannot blend', 'Reads simple words and 2-3 word phrases', 'Reads sentences and a short paragraph with few errors', 'Reads grade-level text fluently and explains it'],
  'English|Writing': ['Cannot write letters', 'Writes letters and copies words', 'Writes own words and a simple sentence', 'Writes 4-5 sentences with mostly correct spelling', 'Writes grade-level paragraphs / answers correctly'],
  'Maths|': ['Cannot recognise numbers 1-9', 'Recognises and counts to 99, no operations yet', 'Adds and subtracts (with carry / borrow)', 'Knows tables, multiplies and divides', 'Solves grade-level problems and word problems'],
  'Science|': ['Cannot name common things or living / non-living', 'Names and sorts basic things with help', 'Explains basic ideas in own words with prompts', 'Explains grade topics and answers "why"', 'Applies ideas, reasons and explains experiments'],
  'Telugu|Reading': ['Cannot recognise aksharalu', 'Knows aksharalu, cannot read words', 'Reads simple words with gunintalu', 'Reads sentences and a short paragraph', 'Reads grade-level text fluently and explains it'],
  'Telugu|Writing': ['Cannot write aksharalu', 'Writes aksharalu and copies words', 'Writes simple words and a sentence', 'Writes several sentences, few errors', 'Writes grade-level answers correctly'],
  'Hindi|Reading': ['Cannot recognise varnamala', 'Knows varnamala, cannot read words', 'Reads simple words with matras', 'Reads sentences and a short paragraph', 'Reads grade-level text fluently and explains it'],
  'Hindi|Writing': ['Cannot write varnamala', 'Writes letters and copies words', 'Writes simple words and a sentence', 'Writes several sentences, few errors', 'Writes grade-level answers correctly'],
  'Social|': ['Cannot name basic places / people', 'Names and matches with help', 'Explains basic facts in own words', 'Explains grade topics and gives reasons', 'Uses maps, timelines and reasons at grade level'],
};

/** Short, practical remedial activities for the level a child is AT (they move up one step at a time). 10-30 min each. */
export const ACTIVITY_BANK = {
  'English|Listening': {
    1: ['Daily "Simon says" with 5 action words, 10 min', 'Picture-word matching: teacher says, child points, 10 min', 'Rhymes and action songs, 10 min'],
    2: ['Two-step commands game ("pick the pen and give it to me"), 10 min', 'Listen-and-draw: teacher describes one object, 10 min', 'Short story told with pictures, 3 questions after'],
    3: ['Read-aloud of a 5-line story, child answers 4 questions', 'Listen-and-tick worksheet from a recorded or read passage', 'Peer dictation: partner says a sentence, child repeats it'],
    4: ['Listen to a 1-minute passage, answer 5 questions (who / what / where / why)', 'Note-taking from a short talk: write 3 key words', 'Follow multi-step instructions to build / draw something'],
  },
  'English|Speaking': {
    1: ['Name 10 classroom objects with picture cards, 10 min', 'Repeat after teacher: greetings and 5 daily phrases', 'Echo-reading of nursery rhymes'],
    2: ['"I can see a ___" game with a picture, 10 min', 'Answer "What is your name? Where do you live?" in full sentences', 'Show-and-tell of one object in 2 sentences'],
    3: ['Talk about my day in 4 sentences (with prompt card)', 'Role-play shop / doctor with sentence starters', 'Picture description in pairs, 2 minutes each'],
    4: ['1-minute talk on a familiar topic with 3 prompts', 'Retell a story in own words to a partner', 'Debate-lite: "I prefer ___ because ___"'],
  },
  'English|Reading': {
    1: ['Letter-sound cards: 4 new sounds a week, trace and say, 10 min', 'Alphabet song with pointing, then letter hunt in a picture', 'Sand / finger tracing of letters'],
    2: ['Blend 3-letter words (cat, pen, sun) with sound buttons, 15 min', 'Word-family cards (-at, -an, -in): read 10 words daily', 'Picture-word matching with 10 sight words'],
    3: ['Read 5 short sentences daily aloud to the teacher, correct gently', 'Sight-word flash cards (20 words) and simple sentence strips', 'Paired reading: teacher reads a line, child echoes'],
    4: ['Read a 6-8 line passage twice (second time for speed), answer 3 questions', 'Reading log: one short story a day, tell one sentence about it', 'Highlight new words and make a mini-dictionary'],
  },
  'English|Writing': {
    1: ['Pattern lines and curves, then letters on 4-line notebook, 10 min', 'Skywriting and tracing of capital letters', 'Copy 3 letters neatly each day'],
    2: ['Copy 5 words daily, then write them from memory', 'Label a picture (3-4 words)', 'Fill the missing letter in 8 words'],
    3: ['Write 3 sentences about a picture, using a word bank', 'Jumbled-word sentences: arrange and copy', 'Daily 1-line diary with a sentence starter'],
    4: ['Write a 5-sentence paragraph with a topic sentence, checklist for caps / full stops', 'Spelling: 5 words a day with look-cover-write-check', 'Rewrite a paragraph correcting 5 planted mistakes'],
  },
  'Maths|': {
    1: ['Counting 1-20 with real objects (stones, sticks), 10 min', 'Number-card matching 1-9 with dots', 'Number tracing and number songs'],
    2: ['Place value with bundles of sticks (tens and ones), 15 min', 'Add and subtract within 20 on a number line / with beads', 'Number-bond pairs to 10 (daily flash)'],
    3: ['Column addition with carry using a place-value chart, 15 min', 'Subtraction with borrowing: concrete first, then written', 'Times tables 2, 3, 4, 5 with skip-counting and chants'],
    4: ['Tables 6-12 by pattern; daily 5-minute recall quiz', 'Division as sharing / grouping with objects, then written', 'Word problems: "draw the story", write the sum, solve (2 a day)'],
  },
  'Science|': {
    1: ['Sort pictures: living / non-living, plants / animals, 10 min', 'Nature walk naming 10 things, 15 min', 'Body parts and senses with songs and pictures'],
    2: ['Observe and draw: one plant or animal, label 3 parts', 'Match pictures to names (food, water, air, sky)', 'Simple "what happens if ...?" with a teacher demo'],
    3: ['Chapter in 5 pictures: child tells the story back, then 4 questions', 'Concept map with 5 key words per chapter', 'Simple experiment in pairs and "what I saw" in 3 sentences'],
    4: ['Explain-it-back: child teaches the lesson to a partner in 2 minutes', '"Why?" question cards, answer in 2 sentences', 'Diagram practice with labels for the chapter'],
  },
  'Telugu|Reading': {
    1: ['Achulu (vowels) with picture cues, 5 per week, 10 min', 'Hallulu (consonants) tracing and saying, 10 min', 'Picture-aksharam matching cards'],
    2: ['Gunintalu chart: read 10 combinations daily', 'Two-aksharam words with pictures', 'Word cards: read and match'],
    3: ['Read 5 simple sentences aloud daily', 'Word-ladder games with gunintalu', 'Paired reading of a short story'],
    4: ['Read a short paragraph twice, answer 3 questions', 'Daily reading of one page, tell 2 sentences', 'Find and list new words in a mini-dictionary'],
  },
  'Telugu|Writing': {
    1: ['Pattern lines then achulu tracing, 10 min', 'Copy 3 aksharalu neatly each day', 'Tracing on a slate or sand tray'],
    2: ['Copy 5 words and write from memory', 'Fill the missing akshara in 8 words', 'Write names of 5 pictured things'],
    3: ['Write 3 sentences about a picture with a word bank', 'Arrange jumbled words into a sentence', 'Daily 1-line diary'],
    4: ['Write a 5-sentence paragraph on a familiar topic', 'Dictation of 5 words a day', 'Correct 5 planted mistakes in a paragraph'],
  },
  'Hindi|Reading': {
    1: ['Swar (vowels) with picture cues, 10 min', 'Vyanjan (consonants) tracing and saying', 'Picture-letter matching cards'],
    2: ['Barakhadi chart: read 10 combinations daily', 'Two-letter words with pictures', 'Word cards: read and match'],
    3: ['Read 5 simple sentences aloud daily', 'Matra word-building games', 'Paired reading of a short story'],
    4: ['Read a short paragraph twice, answer 3 questions', 'Daily reading of one page, tell 2 sentences', 'Mini-dictionary of new words'],
  },
  'Hindi|Writing': {
    1: ['Pattern lines then swar tracing, 10 min', 'Copy 3 letters neatly each day', 'Tracing on a slate or sand tray'],
    2: ['Copy 5 words and write from memory', 'Fill the missing letter in 8 words', 'Label 5 pictures'],
    3: ['Write 3 sentences about a picture with a word bank', 'Arrange jumbled words into a sentence', 'Daily 1-line diary'],
    4: ['Write a 5-sentence paragraph on a familiar topic', 'Dictation of 5 words a day', 'Correct 5 planted mistakes in a paragraph'],
  },
  'Social|': {
    1: ['Name my family, home, school, village / town with pictures, 10 min', 'Sort pictures: things we need (food, shelter, clothes)', 'Draw my way from home to school'],
    2: ['Match places to their use (post office, hospital, market)', 'Map of the classroom, then school, then village', 'Festival and helper cards: name and match'],
    3: ['Chapter timeline with 5 pictures, child tells it back', 'Map practice: find 5 places and label', 'Explain 3 key words with an example each'],
    4: ['Explain why an event happened in 3 sentences', 'Map and timeline questions from the chapter', 'Compare two things in a small table'],
  },
};
/** Activities for a child at `level` (level 5 = nothing needed). Falls back to the closest lower level that has some. */
export function suggestActivities(subject, skill, level) {
  const bank = ACTIVITY_BANK[focusKey(subject, skill)];
  if (!bank) return [];
  const l = Math.min(4, Math.max(1, Math.round(num(level, 1))));
  return (bank[l] || bank[Math.max(1, l - 1)] || []).slice();
}

/* ---------- ready-made plans: class group x subject x skill x level -> a week-by-week programme ---------- */
/** One simple thing a parent can do at home, in plain words (index 0 = child is at Level 1-2, 1 = Level 3-4). No scores or labels. */
export const HOME_TASKS = {
  'English|Listening': ['Talk to your child in simple English for 10 minutes a day: name things in the house and ask "Where is the ___?".', 'Read or tell a short story in English each evening and ask 2 questions about it.'],
  'English|Speaking': ['Ask your child to say 3 English sentences each evening about the day, and clap for every try.', 'Ask your child to talk for one minute about a favourite thing, in English. Listen without correcting every mistake.'],
  'English|Reading': ['Sit with your child for 10 minutes: point to a letter and say its sound together. Four new sounds a week is enough.', 'Ask your child to read 5 lines aloud every day, from any English book. Listen and praise.'],
  'English|Writing': ['Let your child copy 3 letters or words neatly each day on a four-line notebook. Praise neatness.', 'Ask your child to write 3 sentences about the day in a notebook. Do not worry about spelling at first.'],
  'Maths|': ['Count things together every day (steps, spoons, fruits). Ask "how many?" and "one more?".', 'Ask 5 quick table or sum questions at dinner time, and let your child ask you too.'],
  'Science|': ['Walk around the house or street and ask your child to name living and non-living things.', 'Ask your child to explain today\'s science lesson to you in their own words, for 2 minutes.'],
  'Telugu|Reading': ['Point to aksharalu on a chart or newspaper and read 5 together every day.', 'Ask your child to read one short paragraph of Telugu aloud every day.'],
  'Telugu|Writing': ['Let your child trace and copy 3 aksharalu neatly each day.', 'Ask your child to write 3 Telugu sentences about the day.'],
  'Hindi|Reading': ['Point to letters on a chart and read 5 together every day.', 'Ask your child to read one short paragraph of Hindi aloud every day.'],
  'Hindi|Writing': ['Let your child trace and copy 3 letters neatly each day.', 'Ask your child to write 3 Hindi sentences about the day.'],
  'Social|': ['Talk about your family, village or town and ask your child to name 5 places nearby.', 'Ask your child to tell you one thing learnt in Social today and why it happened.'],
};
/** Older children must not be given "baby" material: this keeps the practice tied to their own class textbook. */
export const TEXTBOOK_TASK = {
  'English|Listening': 'Read aloud the first 6 lines of the next lesson from the child\'s own English textbook; child answers 3 questions',
  'English|Speaking': 'Child explains one paragraph of today\'s lesson in 3 English sentences to a partner',
  'English|Reading': 'Child reads the first 6 lines of the next lesson from the own English textbook; teacher marks 5 words to learn',
  'English|Writing': 'Child writes answers to 2 textbook questions in full sentences; teacher checks capitals and full stops',
  'Maths|': 'Take 3 sums from the child\'s own textbook exercise, at the step they can do, and solve them aloud before writing',
  'Science|': 'Child draws and labels one diagram from the current chapter, then explains it in 2 sentences',
  'Telugu|Reading': 'Child reads one paragraph of the next Telugu lesson; teacher marks 5 words to learn',
  'Telugu|Writing': 'Child writes 3 sentences from a textbook picture or answer',
  'Hindi|Reading': 'Child reads one paragraph of the next Hindi lesson; teacher marks 5 words to learn',
  'Hindi|Writing': 'Child writes 3 sentences from a textbook picture or answer',
  'Social|': 'Child makes a 5-line timeline or map label from the current chapter and explains it',
};
export const BAND_NOTE = {
  foundation: 'Use pictures, real objects and songs. Keep every activity short and cheerful.',
  bridge: 'Mix games with short written tasks. Praise effort at the end of every session.',
  middle: 'Use the child\'s own class books, not baby books. Call it "practice time" so the child does not feel singled out.',
  senior: 'Use the child\'s own class books and past question papers. Keep it private and respectful, and link each activity to exam marks.',
};
const SESSION_MIN = { foundation: 20, bridge: 25, middle: 30, senior: 30 };
const WEEK_TITLES = { first: 'Settle in and check the starting point', last: 'Revise and re-test' };
const trim = (s, n) => { s = String(s || ''); return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…'; };

/* ---------- planned tests: what to ask, when, what counts as a pass, and what to do with the score ---------- */
/** The 5 things to ask a child to prove a level (same wording for every teacher, so a score means the same thing). */
export const TEST_BANK = {
  'English|Listening': { 1: 'Say 5 one-step commands ("stand up", "touch your nose"): child does each', 2: 'Say 5 two-step commands: child does both steps in order', 3: 'Tell a 4-line story, then ask 5 questions: child answers each in a word or phrase', 4: 'Read a 1-minute passage aloud, then ask 5 who / what / where / why questions', 5: 'Read a grade-level passage once, then ask 5 questions including one "why" and one "what next"' },
  'English|Speaking': { 1: 'Show 5 picture cards: child says the English word for each', 2: 'Ask 5 simple questions (name, age, class, village, favourite colour): child answers in a short sentence', 3: 'Show a picture: child says 5 connected sentences about it', 4: 'Child talks for 1 minute on a familiar topic using 5 prompts', 5: 'Child gives a 2-minute talk with a start, middle and end and answers 3 questions' },
  'English|Reading': { 1: 'Show 5 letters: child says the sound of each', 2: 'Show 5 three-letter words (cat, pen, sun…): child blends and reads each', 3: 'Show 5 short sentences: child reads each aloud with at most one mistake', 4: 'Give a 6-line passage: child reads it aloud, then answers 5 questions', 5: 'Give a grade-level passage: child reads fluently, then answers 5 questions including one "why"' },
  'English|Writing': { 1: 'Dictate 5 letters: child writes each so it can be read', 2: 'Dictate 5 simple words: child writes each with the right letters', 3: 'Show a picture: child writes 5 words or 2 sentences about it', 4: 'Child writes a 4-5 sentence paragraph; check 5 things: capital, full stop, spelling, sense, neatness', 5: 'Child writes a grade-level paragraph or answer; check the same 5 things plus linking words' },
  'Maths|': { 1: 'Show 5 numbers 1-9: child names each and counts that many objects', 2: 'Ask 5 sums or take-aways within 20 and 5 place-value questions (tens and ones)', 3: 'Ask 5 sums with carry or borrow written on paper', 4: 'Ask 5 questions: 2 table facts, 2 divisions, 1 simple word problem', 5: 'Give 5 grade-level problems including one word problem needing two steps' },
  'Science|': { 1: 'Show 5 pictures: child says living or non-living and names each', 2: 'Ask 5 questions on names and parts (plant parts, body parts, food, water, air)', 3: 'Ask 5 "what" questions from the current chapter; child answers in own words', 4: 'Ask 5 "why / how" questions from the current chapter and one labelled diagram', 5: 'Give 5 application questions (what would happen if…) from the current chapter' },
  'Telugu|Reading': { 1: 'Show 5 aksharalu: child says each', 2: 'Show 5 aksharam+gunintam combinations: child reads each', 3: 'Show 5 simple words: child reads each', 4: 'Give 5 sentences: child reads each with at most one mistake', 5: 'Give a grade-level paragraph: child reads fluently and answers 5 questions' },
  'Telugu|Writing': { 1: 'Dictate 5 aksharalu: child writes each so it can be read', 2: 'Dictate 5 simple words: child writes each correctly', 3: 'Show a picture: child writes 5 words or 2 sentences', 4: 'Child writes 4-5 sentences; check 5 things: spelling, gunintalu, full stop, sense, neatness', 5: 'Child writes a grade-level answer; check the same 5 things' },
  'Hindi|Reading': { 1: 'Show 5 letters from the varnamala: child says each', 2: 'Show 5 letter+matra combinations: child reads each', 3: 'Show 5 simple words: child reads each', 4: 'Give 5 sentences: child reads each with at most one mistake', 5: 'Give a grade-level paragraph: child reads fluently and answers 5 questions' },
  'Hindi|Writing': { 1: 'Dictate 5 letters: child writes each so it can be read', 2: 'Dictate 5 simple words: child writes each correctly', 3: 'Show a picture: child writes 5 words or 2 sentences', 4: 'Child writes 4-5 sentences; check 5 things: spelling, matras, full stop, sense, neatness', 5: 'Child writes a grade-level answer; check the same 5 things' },
  'Social|': { 1: 'Show 5 pictures (family, home, school, market, village): child names each', 2: 'Ask 5 questions matching places and people to what they do', 3: 'Ask 5 "what" questions from the current chapter; child answers in own words', 4: 'Ask 4 "why" questions and 1 map or timeline question from the current chapter', 5: 'Give 5 questions with a map, a timeline and a reason-based answer from the current chapter' },
};
export const TEST_KINDS = ['baseline', 'weekly', 'mid', 'final'];
export const TEST_LABEL = { baseline: 'Start test', weekly: 'Weekly check', mid: 'Mid-point test', final: 'Final test' };
const PASS = { baseline: 3, weekly: 2, mid: 2, final: 4 }, TOTAL = { baseline: 5, weekly: 3, mid: 5, final: 5 };

/** The planned tests for a plan of `weeks` weeks starting at `lv` going to `target`. Same plan always has the same tests. */
export function testSchedule(key, weeks, lv, target, weekActs) {
  const firstHalf = Math.ceil((weeks - 2) / 2), midWeek = 1 + firstHalf, bank = TEST_BANK[key] || {};
  const out = [{ kind: 'baseline', week: 1, level: lv, total: 5, pass: PASS.baseline, items: bank[lv] || '' }];
  for (let w = 2; w < weeks; w++) {
    if (w === midWeek) out.push({ kind: 'mid', week: w, level: target, total: 5, pass: PASS.mid, items: bank[target] || '' });
    else out.push({ kind: 'weekly', week: w, level: lv, total: 3, pass: PASS.weekly, items: `3 questions on this week's activities: ${(weekActs && weekActs[w - 1] || []).slice(0, 2).map((a) => trim(a, 60)).join(' / ')}` });
  }
  out.push({ kind: 'final', week: weeks, level: target, total: 5, pass: PASS.final, items: bank[target] || '' });
  return out.map((x) => ({ ...x, label: TEST_LABEL[x.kind] }));
}

/** Validates a test result entered by the teacher. */
export function checkTestWrite(b, today, weeks) {
  const kind = clip(b && b.kind, 10); if (!TEST_KINDS.includes(kind)) return { error: 'Please choose the kind of test.' };
  const week = Math.round(num(b && b.week, NaN)); if (!(week >= 1 && week <= Math.max(1, weeks || 12))) return { error: 'Please give the plan week for this test.' };
  const total = TOTAL[kind], score = Number(b && b.score);
  if (!Number.isInteger(score) || score < 0 || score > total) return { error: `The score must be a whole number from 0 to ${total}.` };
  const date = clip(b && b.date, 10) || today;
  if (!isIso(date)) return { error: 'Please give a valid date.' };
  if (date > today) return { error: 'The date cannot be in the future.' };
  if (dayNo(today) - dayNo(date) > 45) return { error: 'A test can be recorded for the last 45 days only.' };
  return { v: { kind, week, score, total, date, note: clip(b && b.note, 200) } };
}

/** What the score means and what the teacher must do next. status: ok | high | low | fail | pass */
export function testDecision(kind, score, total, level) {
  const s = Number(score), t = Number(total) || 1, p = s / t;
  if (kind === 'baseline') return p >= 0.6 ? { status: 'ok', message: `${s} of ${t}: starting level confirmed. Carry on with the plan.` }
    : { status: 'low', message: level > 1 ? `${s} of ${t}: the child cannot yet do Level ${level} work. Record a Level ${level - 1} check in Level checks and restart the plan from there.` : `${s} of ${t}: the child needs intensive help. Consider Tier 3 (one-to-one) and ask the Principal about a specialist check (vision, hearing, learning difficulty).` };
  if (kind === 'weekly') return p >= 0.66 ? { status: 'ok', message: `${s} of ${t}: this week's work is understood. Move on.` } : { status: 'low', message: `${s} of ${t}: repeat this week's activities for 2 more sessions before moving on.` };
  if (kind === 'mid') return p >= 0.4 ? { status: 'ok', message: `${s} of ${t}: on track for the target. Continue.` }
    : p >= 0.2 ? { status: 'low', message: `${s} of ${t}: behind. Add one extra session a week and ask the parents to do the home task every day.` }
    : { status: 'fail', message: `${s} of ${t}: not responding. Change the activities, or move to Tier 3, and ask the Principal about a specialist check.` };
  return p >= 0.8 ? { status: 'pass', message: `${s} of ${t}: target reached on the test. Record the Re-test in Level checks, then press Complete.` }
    : p >= 0.6 ? { status: 'low', message: `${s} of ${t}: close. Extend the plan by 2 weeks once (Edit plan → re-test date) and repeat the last two weeks' activities.` }
    : { status: 'fail', message: `${s} of ${t}: target not reached. Ask the Principal for a review: consider Tier 3 or a specialist check.` };
}

/**
 * A complete, ready-to-run plan for one child: written from the class group, the subject / skill and the level the child is at.
 * Steps up one level halfway so the second half of the plan moves towards the target. Same input always gives the same plan.
 * in: { subject, skill, className, level, targetLevel, tier, weeks }
 */
export function buildPlanTemplate(i) {
  const subject = clip(i && i.subject, 20), skill = clip(i && i.skill, 20);
  if (!validFocus(subject, skill)) return { error: 'Please choose the subject' + (subject === 'English' ? ' and skill.' : '.') };
  const key = focusKey(subject, skill), name = focusName0(subject, skill);
  const band = bandOf(i.className), exp = EXPECTED_LEVEL[band];
  const given = Math.round(num(i.level, NaN)), assumed = !(given >= 1 && given <= 5);
  const lv = assumed ? Math.max(1, Math.min(4, exp - 2)) : given;
  if (lv >= 5) return { error: 'This child is already at grade level in ' + name + '. No plan is needed.' };
  const tier = Math.round(num(i.tier, 2)) === 3 ? 3 : 2;
  const weeks = Math.min(8, Math.max(4, Math.round(num(i.weeks, 6))));
  let target = Math.round(num(i.targetLevel, NaN)); if (!(target > lv && target <= 5)) target = Math.min(5, lv + 1);
  const spw = tier === 3 ? 5 : 3, minutes = tier === 3 ? Math.max(15, SESSION_MIN[band] - 5) : SESSION_MIN[band];
  const guide = LEVEL_GUIDE[key] || [];
  const same = suggestActivities(subject, skill, lv), up = suggestActivities(subject, skill, Math.min(4, lv + 1));
  const book = (band === 'middle' || band === 'senior') ? TEXTBOOK_TASK[key] : '';
  const mid = []; const m = weeks - 2, firstHalf = Math.ceil(m / 2);
  for (let k = 0; k < m; k++) {
    const set = (k < firstHalf ? same : up).slice(); const rot = k % Math.max(1, set.length);
    const acts = set.slice(rot).concat(set.slice(0, rot));
    if (book) acts[acts.length - 1] = book;                       // older children: one activity from their own textbook every week
    mid.push({ title: k < firstHalf ? `Build Level ${lv}` : `Step up towards Level ${target}`, activities: acts });
  }
  const out = [{ week: 1, title: WEEK_TITLES.first, activities: [`Ask 5 questions from the Level ${lv} description (see "What the levels mean") to confirm where the child really is`, same[0] || 'Do the easiest activity together to build confidence', 'Tell the child the goal in simple words and let them choose a sticker or star chart'] }];
  mid.forEach((w, k) => out.push({ week: k + 2, title: w.title, activities: w.activities }));
  out.push({ week: weeks, title: WEEK_TITLES.last, activities: ['Revise the two activities the child enjoyed most', `Mock re-test: 5 questions at Level ${target}; note which are still hard`, 'Record the Re-test in Level checks, then press Complete if the target is reached'] });
  const tests = testSchedule(key, weeks, lv, target, out.map((w) => w.activities));
  const midW = (tests.find((x) => x.kind === 'mid') || {}).week;
  const rhythm = 'Every session: 5 min recap, then the activity, then a 5 min quick check, then tick the progress.';
  const head = `Tier ${tier}${tier === 2 ? ' small group' : ' one-to-one'} · ${spw} sessions a week × ${minutes} min · ${weeks} weeks. ${rhythm}`;
  const lines = out.map((w) => `Week ${w.week} — ${w.title}: ${w.activities.map((a) => trim(a, 110)).join('; ')}`);
  const testLine = `Tests: start test Week 1 (3 of 5 confirms the level) · 3-question check each teaching week (2 of 3) · mid test Week ${midW} · final test Week ${weeks} (4 of 5 to pass).`;
  let plan = [head, testLine, ...lines].join('\n');
  if (plan.length > 2000) plan = trim(plan, 2000);
  const homeTask = (HOME_TASKS[key] || [])[lv <= 2 ? 0 : 1] || '';
  return {
    key, name, band, bandLabel: BAND_LABEL[band], expected: exp, level: lv, assumedLevel: assumed, target, tier, weeks, sessionsPerWeek: spw, minutes,
    gap: clip(`Now at Level ${lv}${guide[lv - 1] ? ': ' + guide[lv - 1] : ''}. ${BAND_LABEL[band]} are expected to be at Level ${exp}.`, 300),
    goal: clip(`Reaches Level ${target} in ${name}${guide[target - 1] ? ' (' + guide[target - 1].replace(/\.$/, '') + ')' : ''} at the re-test in ${weeks} weeks`, 300),
    plan, weeksPlan: out, tests, rhythm, bandNote: BAND_NOTE[band], parentNote: clip(homeTask, 300),
    exitCheck: `At the re-test the child needs 4 of 5 on the final test, a recorded Level ${target} check and at least ${Math.max(3, Math.floor(weeks * spw * 0.5))} sessions attended.`,
    groupHint: tier === 2 ? 'Put this child in a group with other children who are at Level ' + lv + ' in ' + name + ' (Groups tab): one teacher can cover 5-6 children at once.' : 'One-to-one is intensive: keep it to the children who stay at Level 1 or 2.',
    materials: ['4-line notebook or slate', 'Picture / word cards (the teacher can make them from old charts)', 'A simple star chart on the wall'].concat(book ? ['The child\'s own class textbook'] : []),
  };
}
function focusName0(subject, skill) { return subject + (skill ? ' ' + skill : ''); }

/**
 * Where a running plan should be this week, compared with what the teacher has actually done.
 * c: { startDate, reviewOn, tier, subject, skill, baselineLevel, targetLevel, className }, checkins: [{date}]
 */
export function weekGuide(c, checkins, today, testRows) {
  if (!c || !isIso(c.startDate) || !isIso(c.reviewOn) || !isIso(today)) return null;
  const total = Math.min(12, Math.max(1, Math.round((dayNo(c.reviewOn) - dayNo(c.startDate)) / 7)));
  const tpl = buildPlanTemplate({ subject: c.subject, skill: c.skill, className: c.className, level: c.baselineLevel || undefined, targetLevel: c.targetLevel || undefined, tier: c.tier, weeks: Math.min(8, Math.max(4, total)) });
  if (tpl.error) return null;
  const days = dayNo(today) - dayNo(c.startDate);
  const weekNo = days < 0 ? 0 : Math.min(total, Math.floor(days / 7) + 1), late = days >= total * 7;
  const wk = weekNo >= 1 ? (tpl.weeksPlan[Math.min(tpl.weeksPlan.length, Math.max(1, Math.round(weekNo * tpl.weeksPlan.length / total))) - 1]) : null;
  const dates = (checkins || []).map((x) => String(x.date || '').slice(0, 10)).filter(Boolean);
  const weekStart = addDays(c.startDate, Math.max(0, weekNo - 1) * 7);
  const doneThisWeek = dates.filter((d) => d >= weekStart).length;
  const expectedSoFar = Math.max(0, weekNo - 1) * tpl.sessionsPerWeek;
  const behind = Math.max(0, expectedSoFar - dates.length);
  const done = new Map((testRows || []).map((r) => [r.kind + ':' + r.week, r]));
  const sched = tpl.tests.map((x) => { const d = done.get(x.kind + ':' + x.week); return { ...x, done: d ? { score: Number(d.score), total: Number(d.total), date: d.taken_on || d.date || '', decision: testDecision(x.kind, d.score, d.total, x.level) } : null }; });
  const dueNow = weekNo >= 1 ? sched.filter((x) => !x.done && x.week === (late ? tpl.weeks : weekNo)) : [];
  const missed = weekNo >= 1 ? sched.filter((x) => !x.done && (x.kind === 'baseline' || x.kind === 'mid') && x.week < weekNo) : [];
  return { tests: sched, testsDue: dueNow, testsMissed: missed.length, weekNo, totalWeeks: total, title: wk ? wk.title : '', activities: wk ? wk.activities : [], sessionsPerWeek: tpl.sessionsPerWeek, minutes: tpl.minutes, doneThisWeek, sessionsDone: dates.length, expectedSoFar, behind,
    state: late ? 'retest' : weekNo === 0 ? 'before' : behind >= tpl.sessionsPerWeek ? 'behind' : 'ok' };
}

/* ---------- writes: levels ---------- */
export function checkLevelWrite(b, today) {
  const studentId = clip(b && b.studentId, 191);
  const subject = clip(b && b.subject, 20), skill = clip(b && b.skill, 20);
  const level = Math.round(num(b && b.level, NaN));
  const on = clip(b && b.assessedOn, 10) || today;
  if (!studentId) return { error: 'Please choose the child.' };
  if (!validFocus(subject, skill)) return { error: 'Please choose a subject' + (subject === 'English' ? ' and skill.' : '.') };
  if (!(level >= 1 && level <= 5)) return { error: 'The level must be 1 to 5.' };
  if (!isIso(on)) return { error: 'Please give a valid date.' };
  if (on > today) return { error: 'The date cannot be in the future.' };
  if (dayNo(today) - dayNo(on) > 45) return { error: 'A level check can be recorded for the last 45 days only.' };
  return { v: { studentId, subject, skill, level, assessedOn: on, note: clip(b && b.note, 300) } };
}

/* ---------- the watch list ---------- */
/**
 * Works out who needs support, and WHY, from data the ERP already holds.
 * in: { today, settings, students:[{id,name,className,section,rollNo}], exams:[{id,name,startDate,classSubjects}],
 *       results:[{examId,studentId,subject,marks,absent}], attendance:[{studentId,date,status}],
 *       hw:[{studentId,date,status}], levels:[{studentId,subject,skill,level,assessedOn}],
 *       cases:[{studentId,status}], dismissed:[{studentId,subject,until}] }
 */
export function buildWatch(input) {
  const { today } = input;
  const S = normalizeSettings(input.settings);
  const students = input.students || [];
  const exams = (input.exams || []).slice().sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
  const byStu = (rows, key = 'studentId') => { const m = new Map(); (rows || []).forEach((r) => { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); return m; };
  const resBy = byStu(input.results), attBy = byStu(input.attendance), hwBy = byStu(input.hw), lvBy = byStu(input.levels), caseBy = byStu(input.cases);
  const dismissBy = byStu(input.dismissed);
  const examIdx = new Map(exams.map((e, i) => [e.id, i]));
  const out = [];

  for (const st of students) {
    const reasons = []; const subj = {};     // subject -> points
    const add = (code, points, label, detail, subject) => { reasons.push({ code, points, label, detail: detail || '', subject: subject || '' }); if (subject) subj[subject] = (subj[subject] || 0) + points; };
    const band = bandOf(st.className);

    /* marks: per focus subject, latest vs earlier exam */
    const rows = (resBy.get(st.id) || []).filter((r) => examIdx.has(r.examId) && !r.absent && r.marks != null);
    const perSubject = {};
    for (const r of rows) {
      const ex = exams[examIdx.get(r.examId)];
      const list = ex.classSubjects && (ex.classSubjects[st.className + '||' + st.section] || ex.subjects) || [];
      const def = list.find((x) => x.name === r.subject);
      const max = num(def && def.maxMarks, 0);
      if (!(max > 0)) continue;
      const fs = focusSubjectOf(r.subject); if (!fs) continue;
      (perSubject[fs] = perSubject[fs] || []).push({ idx: examIdx.get(r.examId), pct: Math.round((num(r.marks, 0) / max) * 1000) / 10, exam: ex.name });
    }
    for (const [fs, list] of Object.entries(perSubject)) {
      list.sort((a, b) => a.idx - b.idx);                  // newest exam first
      const cur = list[0], prev = list[1];
      if (cur.pct < S.passPct) add('FAIL', 3, `Below pass in ${fs}`, `${cur.pct}% in ${cur.exam}`, fs);
      else if (cur.pct < S.weakPct) add('WEAK', 1, `Weak in ${fs}`, `${cur.pct}% in ${cur.exam}`, fs);
      if (prev && cur.pct - prev.pct <= -S.dropPts) add('DROP', 2, `${fs} marks fell`, `${prev.pct}% → ${cur.pct}%`, fs);
    }

    /* attendance over the recent window (needs enough days to be fair) */
    const since = addDays(today, -S.attDays);
    const att = (attBy.get(st.id) || []).filter((r) => String(r.date).slice(0, 10) >= since && String(r.date).slice(0, 10) <= today && r.status !== 'Leave');
    const attDays = new Set(att.map((r) => String(r.date).slice(0, 10)));
    if (attDays.size >= 10) {
      const present = att.filter((r) => r.status === 'Present' || r.status === 'Late').length;
      const pct = Math.round((present / att.length) * 100);
      if (pct < S.attVeryLow) add('ATT', 3, 'Very low attendance', `${pct}% in the last ${S.attDays} days`);
      else if (pct < S.attLow) add('ATT', 2, 'Low attendance', `${pct}% in the last ${S.attDays} days`);
    }

    /* homework: repeatedly not done */
    const hsince = addDays(today, -S.hwDays);
    const hw = (hwBy.get(st.id) || []).filter((r) => String(r.date).slice(0, 10) >= hsince);
    if (hw.length >= 6) {
      const nd = hw.filter((r) => r.status === 'not_done').length, pd = hw.filter((r) => r.status === 'partly').length;
      if (nd >= S.hwRepeat || (nd + pd * 0.5) / hw.length >= 0.5) add('HW', 2, 'Homework often not done', `${nd} not done${pd ? ', ' + pd + ' partly' : ''} of ${hw.length}`);
    }

    /* skill levels recorded by teachers: newest per subject + skill */
    const latest = {};
    for (const l of lvBy.get(st.id) || []) { const k = focusKey(l.subject, l.skill); if (!latest[k] || String(l.assessedOn) > String(latest[k].assessedOn)) latest[k] = l; }
    const exp = EXPECTED_LEVEL[band];
    for (const l of Object.values(latest)) {
      const lv = Number(l.level);
      if (lv < exp) {
        const name = l.subject + (l.skill ? ' ' + l.skill : '');
        add('LEVEL', lv <= 1 ? 4 : lv < exp - 1 ? 3 : 2, `${name} below class level`, `Level ${lv} of 5 (expected ${exp} for ${BAND_LABEL[band]})`, l.subject);
      }
    }

    if (!reasons.length) continue;
    // A child is dismissed from the list for a while when the teacher said "not an issue" (per subject or '*' for all).
    const dis = dismissBy.get(st.id) || [];
    const live = (d) => !d.until || String(d.until) >= today;
    const mutedAll = dis.some((d) => (d.subject === '*' || !d.subject) && live(d));
    const keep = reasons.filter((r) => !(r.subject && dis.some((d) => d.subject === r.subject && live(d))));
    if (mutedAll || !keep.length) continue;
    const points = keep.reduce((a, r) => a + r.points, 0);
    if (points < S.watchPoints) continue;

    const subjectPoints = {}; keep.forEach((r) => { if (r.subject) subjectPoints[r.subject] = (subjectPoints[r.subject] || 0) + r.points; });
    const focus = Object.entries(subjectPoints).sort((a, b) => b[1] - a[1]).map(([s]) => s);
    const failing = keep.filter((r) => r.code === 'FAIL').length;
    const severity = points >= 8 || failing >= 2 ? 'high' : points >= 5 ? 'medium' : 'low';
    const cs = caseBy.get(st.id) || [];
    const hints = [];
    if ((band === 'foundation' || band === 'bridge') && focus.includes('Science') && !focus.includes('English')) hints.push('In the lower classes weak Science is often weak reading: check English Reading level.');
    if (keep.some((r) => r.code === 'ATT') && keep.length === 1) hints.push('Only attendance is the issue: speak to the family before starting a learning plan.');
    out.push({
      studentId: st.id, name: st.name, className: st.className, section: st.section, rollNo: st.rollNo || '', band,
      points, severity, suggestedTier: severity === 'high' ? 3 : 2, focus, reasons: keep, hints,
      hasCase: cs.some((c) => ['watch', 'active', 'paused'].includes(c.status)),
    });
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || b.points - a.points || String(a.className).localeCompare(String(b.className), undefined, { numeric: true }) || String(a.name).localeCompare(String(b.name)));
}

/* ---------- plans (a "case" is one child's support plan for one subject / skill) ---------- */
export const CASE_STATUS = ['watch', 'active', 'paused', 'exited', 'closed'];
export const CLOSE_REASONS = ['Left the school', 'Moved to another section', 'Needs a specialist assessment', 'Family declined support', 'Not an issue on review', 'Other'];

/** Validates the fields a teacher fills when starting / editing a plan. */
export function checkCaseWrite(b, ctx) {
  const today = ctx.today, S = normalizeSettings(ctx.settings);
  const studentId = clip(b && b.studentId, 191), subject = clip(b && b.subject, 20), skill = clip(b && b.skill, 20);
  if (!studentId) return { error: 'Please choose the child.' };
  if (!validFocus(subject, skill)) return { error: 'Please choose the subject' + (subject === 'English' ? ' and skill.' : '.') };
  const tier = Math.round(num(b && b.tier, 2));
  if (![2, 3].includes(tier)) return { error: 'Support tier must be 2 (small group) or 3 (intensive).' };
  const goal = clip(b && b.goal, 300), plan = clip(b && b.plan, 2000), gap = clip(b && b.gap, 300);
  if (goal.length < 8) return { error: 'Please write the goal (for example "Reads 5 simple sentences by Feb").' };
  if (plan.length < 10) return { error: 'Please write what will be done each week.' };
  const startDate = clip(b && b.startDate, 10) || today;
  const reviewOn = clip(b && b.reviewOn, 10) || addDays(startDate, S.reviewWeeks * 7);
  if (!isIso(startDate) || !isIso(reviewOn)) return { error: 'Please give valid dates.' };
  if (reviewOn <= startDate) return { error: 'The re-test date must be after the start date.' };
  if (dayNo(reviewOn) - dayNo(startDate) > 120) return { error: 'The re-test date is too far away (4 months at most).' };
  const baselineLevel = b && b.baselineLevel != null && b.baselineLevel !== '' ? Math.round(num(b.baselineLevel, NaN)) : null;
  if (baselineLevel !== null && !(baselineLevel >= 1 && baselineLevel <= 5)) return { error: 'The starting level must be 1 to 5.' };
  const targetLevel = b && b.targetLevel != null && b.targetLevel !== '' ? Math.round(num(b.targetLevel, NaN)) : null;
  if (targetLevel !== null && !(targetLevel >= 1 && targetLevel <= 5)) return { error: 'The target level must be 1 to 5.' };
  if (baselineLevel !== null && targetLevel !== null && targetLevel <= baselineLevel) return { error: 'The target level must be higher than the starting level.' };
  return { v: { studentId, subject, skill, tier, goal, plan, gap, startDate, reviewOn, baselineLevel, targetLevel,
    ownerStaffId: clip(b && b.ownerStaffId, 191), ownerName: clip(b && b.ownerName, 120), parentTold: b && b.parentTold ? 1 : 0, parentNote: clip(b && b.parentNote, 300) } };
}

/** Follow-up health of one active plan. checkins: [{date, present, progress}] */
export function followUpState(c, checkins, today, settings) {
  const S = normalizeSettings(settings);
  const list = (checkins || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const last = list.length ? String(list[0].date).slice(0, 10) : '';
  const base = last || ymd(c.startDate) || today;
  const quiet = Math.max(0, dayNo(today) - dayNo(base));
  const active = c.status === 'active';
  const present = list.filter((x) => x.present);
  const recent = present.slice(0, 3).map((x) => x.progress);
  const better = present.filter((x) => x.progress === 'better').length;
  let streakBetter = 0; for (const x of present) { if (x.progress === 'better') streakBetter++; else break; }
  const attendPct = list.length ? Math.round((present.length / list.length) * 100) : null;
  const stalled = active && recent.length >= 3 && recent.every((p) => p !== 'better') && recent.some((p) => p === 'worse');
  const reviewDue = active && !!ymd(c.reviewOn) && ymd(c.reviewOn) <= today;
  let overdue = 0, escalate = '';
  if (active) { overdue = quiet > S.followUpDays ? quiet - S.followUpDays : 0; escalate = quiet >= S.escalateDays ? 'principal' : quiet > S.followUpDays ? 'teacher' : ''; }
  return { last, quietDays: quiet, overdueBy: overdue, escalate, sessions: list.length, attended: present.length, attendPct, better, streakBetter, stalled, reviewDue,
    suggestTier3: active && Number(c.tier) === 2 && (stalled || (list.length >= 6 && attendPct !== null && attendPct >= 70 && better === 0)) };
}

/**
 * May this child leave the programme as "improved"? Only on evidence: enough sessions, reasonable attendance, and a RE-TEST
 * (a level check recorded after the plan started) that reaches the target. Nobody can exit a child by clicking.
 */
export function exitCheck(c, checkins, levels, settings, className) {
  const S = normalizeSettings(settings);
  const problems = [];
  const sessions = (checkins || []).length, attended = (checkins || []).filter((x) => x.present).length;
  if (sessions < S.minSessions) problems.push(`Only ${sessions} session${sessions === 1 ? '' : 's'} recorded; at least ${S.minSessions} are needed.`);
  else if (Math.round((attended / sessions) * 100) < S.minAttendPct) problems.push(`The child attended only ${attended} of ${sessions} sessions (needs ${S.minAttendPct}%).`);
  const start = ymd(c.startDate);
  const re = (levels || []).filter((l) => l.subject === c.subject && (l.skill || '') === (c.skill || '') && String(l.assessedOn) > start).sort((a, b) => String(b.assessedOn).localeCompare(String(a.assessedOn)));
  const exp = EXPECTED_LEVEL[bandOf(className)];
  const target = Number(c.targetLevel) || Math.min(5, Math.max(exp, (Number(c.baselineLevel) || 1) + 2));
  if (!re.length) problems.push('Record a re-test level check first (after the plan started).');
  else if (Number(re[0].level) < target) problems.push(`The re-test shows Level ${re[0].level}; the target is Level ${target}.`);
  return { ok: problems.length === 0, problems, target, retest: re[0] ? Number(re[0].level) : null };
}

/* ---------- group sessions (one tap per child) ---------- */
export const PROGRESS = ['better', 'same', 'worse'];
export function checkSessionWrite(b, validCaseIds, today) {
  const date = clip(b && b.date, 10) || today;
  if (!isIso(date)) return { error: 'Please give a valid date.' };
  if (date > today) return { error: 'A session cannot be recorded for a future date.' };
  if (dayNo(today) - dayNo(date) > 14) return { error: 'Sessions can be recorded for the last 14 days only.' };
  const rows = Array.isArray(b && b.rows) ? b.rows : [];
  if (!rows.length) return { error: 'Nothing to save.' };
  const out = [], seen = new Set();
  for (const r of rows) {
    const caseId = clip(r && r.caseId, 191);
    if (!caseId || !validCaseIds.has(caseId)) return { error: 'A child in this list is not part of the group.' };
    if (seen.has(caseId)) return { error: 'A child appears twice in this list.' };
    seen.add(caseId);
    const present = r.present === true || r.present === 1 || r.present === '1';
    const progress = present ? clip(r.progress, 10) : '';
    if (present && !PROGRESS.includes(progress)) return { error: 'Please mark how each present child did (Better / Same / Worse).' };
    out.push({ caseId, present: present ? 1 : 0, progress, note: clip(r.note, 200) });
  }
  return { v: { date, rows: out, topic: clip(b && b.topic, 160) } };
}

/* ---------- Principal's dashboard ---------- */
export function dashboardStats(cases, checkinsByCase, today, settings, staffName) {
  const S = normalizeSettings(settings);
  const live = cases.filter((c) => c.status === 'active');
  const tiers = { 2: 0, 3: 0 }; live.forEach((c) => { tiers[Number(c.tier)] = (tiers[Number(c.tier)] || 0) + 1; });
  const finished = cases.filter((c) => c.status === 'exited');
  const gains = finished.filter((c) => c.baselineLevel != null && c.exitLevel != null).map((c) => Number(c.exitLevel) - Number(c.baselineLevel));
  const avgGain = gains.length ? Math.round((gains.reduce((a, b) => a + b, 0) / gains.length) * 10) / 10 : null;
  const everStarted = cases.filter((c) => ['active', 'paused', 'exited', 'closed'].includes(c.status)).length;
  const per = new Map(); const bySubject = {}, byClass = {};
  const overdue = [], reviews = [], stalled = [];
  for (const c of live) {
    const fu = followUpState(c, checkinsByCase[c.id] || [], today, S);
    const who = c.ownerStaffId || c.ownerName || '—';
    const p = per.get(who) || { staffId: c.ownerStaffId || '', name: c.ownerName || staffName(c.ownerStaffId) || 'Not assigned', active: 0, overdue: 0, noNote: 0, attend: [] };
    p.active++; if (fu.escalate) p.overdue++; if (!fu.sessions) p.noNote++; if (fu.attendPct !== null) p.attend.push(fu.attendPct);
    per.set(who, p);
    bySubject[c.subject] = (bySubject[c.subject] || 0) + 1; byClass[c.className] = (byClass[c.className] || 0) + 1;
    if (fu.escalate === 'principal') overdue.push({ caseId: c.id, quietDays: fu.quietDays });
    if (fu.reviewDue) reviews.push({ caseId: c.id });
    if (fu.stalled || fu.suggestTier3) stalled.push({ caseId: c.id });
  }
  return {
    active: live.length, tiers, improved: finished.length, everStarted,
    improvedPct: everStarted ? Math.round((finished.length / everStarted) * 100) : null, avgLevelGain: avgGain,
    overdueToPrincipal: overdue, reviewsDue: reviews, notResponding: stalled, bySubject, byClass,
    teachers: [...per.values()].map((p) => ({ staffId: p.staffId, name: p.name, active: p.active, overdue: p.overdue, noNote: p.noNote,
      avgAttendPct: p.attend.length ? Math.round(p.attend.reduce((a, b) => a + b, 0) / p.attend.length) : null })).sort((a, b) => b.overdue - a.overdue || b.noNote - a.noNote),
  };
}

/* ===================================================================================================================
   Teacher goals: what every teacher has to finish, and by when. Nothing here changes data; it counts what is still open
   so the teacher is shown it every time, and the Principal sees who is behind.
   =================================================================================================================== */
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
/** The school year starts on 1 June; screening counts only from then, so it is done afresh every year. */
export const yearStartOf = (today) => { const y = Number(String(today).slice(0, 4)), m = Number(String(today).slice(5, 7)); return (m >= 6 ? y : y - 1) + '-06-01'; };
export function goalState(due, remaining, today) {
  if (!remaining) return { state: 'done', due: due || '', days: null };
  if (!due) return { state: 'open', due: '', days: null };
  const d = dayDiff(today, due);
  return { state: d < 0 ? 'overdue' : d <= 7 ? 'soon' : 'ontrack', due, days: d };
}
/**
 * staff: [{id, name, sections:[{key, subjects:[focus subjects they must screen in that section]}]}]
 * students: [{id, key}]   haveLevel: Set of "studentId|subject" recorded this school year
 * watch: [{studentId, key, severity, hasCase}]   cases: running plans [{ownerStaffId, parentTold, startDate, follow, studentLeft}]
 */
export function teacherGoals({ today, settings, staff, students, haveLevel, watch, cases }) {
  const S = normalizeSettings(settings);
  const byKey = new Map(); (students || []).forEach((st) => { if (!byKey.has(st.key)) byKey.set(st.key, []); byKey.get(st.key).push(st); });
  const live = (cases || []).filter((c) => !c.studentLeft);
  const out = [];
  for (const t of staff || []) {
    let total = 0, done = 0; const gaps = [];
    for (const sec of t.sections || []) {
      const kids = byKey.get(sec.key) || []; let secMissing = 0;
      for (const kid of kids) for (const sub of sec.subjects || []) { total++; if (haveLevel.has(kid.id + '|' + sub)) done++; else secMissing++; }
      if (secMissing) gaps.push({ key: sec.key, missing: secMissing });
    }
    const keys = new Set((t.sections || []).map((x) => x.key));
    const mine = (watch || []).filter((w) => keys.has(w.key) && !w.hasCase);
    const urgent = mine.filter((w) => w.severity === 'high').length, medium = mine.filter((w) => w.severity === 'medium').length;
    const my = live.filter((c) => c.ownerStaffId === t.id);
    const followOverdue = my.filter((c) => c.follow && c.follow.escalate).length, reviewsDue = my.filter((c) => c.follow && c.follow.reviewDue).length;
    const untold = my.filter((c) => !c.parentTold && c.startDate && dayDiff(c.startDate, today) >= S.parentTellDays).length;
    if (!total && !my.length && !urgent && !medium) continue;
    const screen = Object.assign({ done, total, remaining: total - done, pct: total ? Math.round((done / total) * 100) : 100, gaps }, goalState(S.screenBy, total - done, today));
    const plan = Object.assign({ urgent, medium, remaining: urgent + medium }, goalState(S.planBy, urgent + medium, today));
    const blocking = screen.state === 'overdue' || plan.state === 'overdue' || followOverdue > 0;
    const open = (screen.remaining ? 1 : 0) + (plan.remaining ? 1 : 0) + (followOverdue ? 1 : 0) + (reviewsDue ? 1 : 0) + (untold ? 1 : 0);
    out.push({ staffId: t.id, name: t.name, screen, plan, followOverdue, reviewsDue, untold, active: my.length, blocking, open });
  }
  return out.sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.open - a.open || String(a.name).localeCompare(String(b.name)));
}

/* ===================================================================================================================
   Programme health: what could go wrong, spotted from the numbers, each with what to do about it.
   =================================================================================================================== */
export function programmeAdvice(i) {
  const S = normalizeSettings(i.settings), t = i.today, A = [];
  const add = (level, id, title, why, doIt) => A.push({ level, id, title, why, do: doIt });
  const active = i.active || [], groups = i.groups || [], teachers = i.teachers || [];
  if (i.mgr) {
    if (i.studentsTotal >= 30 && i.watchTotal / i.studentsTotal > 0.25) add('high', 'toomany', 'The watch list is very long', `${i.watchTotal} of ${i.studentsTotal} children (${Math.round((i.watchTotal / i.studentsTotal) * 100)}%) are on it. When a quarter of the school is "behind", the thresholds are usually too sensitive and teachers will give up.`, 'Settings: raise "Points to join the list" by 1, or lower the weak-mark cut. Start with the urgent children only.');
    const load = new Map(); active.forEach((c) => { const k = c.ownerStaffId || c.ownerName || ''; if (k) load.set(k, { n: (load.get(k) || { n: 0 }).n + 1, name: c.ownerName || '' }); });
    [...load.values()].filter((x) => x.n > S.maxPlansPerTeacher).forEach((x) => add('high', 'overload-' + x.name, `${x.name || 'A teacher'} has ${x.n} plans`, `More than ${S.maxPlansPerTeacher} plans means sessions get skipped and children are not followed properly.`, 'Move some plans to another teacher (open the plan → Edit plan → who runs it), or put children in groups so one session covers many.'));
    const ghosts = i.orphans || []; if (ghosts.length) add('high', 'orphans', `${ghosts.length} plan${ghosts.length === 1 ? ' has' : 's have'} no active teacher`, 'The teacher who ran these has left or is not active, so nobody is following the child.', 'Open each plan → Edit plan → choose a new teacher.');
    const lefts = i.left || []; if (lefts.length) add('med', 'left', `${lefts.length} plan${lefts.length === 1 ? ' is' : 's are'} for children who left the school`, 'These are not counted in the figures, but they stay open until someone closes them.', 'Close them with the reason "Left the school".');
    const stuck = (i.notResponding || []); const bySub = {}; stuck.forEach((c) => { bySub[c.subject] = (bySub[c.subject] || 0) + 1; });
    Object.entries(bySub).filter(([, n]) => n >= 3).forEach(([sub, n]) => add('high', 'method-' + sub, `${n} children are not improving in ${sub}`, 'When several children stall in the same subject, the activities or the way it is taught is the likely cause, not the children.', 'Change the activities for that subject, sit in on one session, or ask a stronger teacher to take the group. Move stuck children to Tier 3.'));
    const t3 = active.filter((c) => Number(c.tier) === 3).length; if (active.length >= 8 && t3 / active.length > 0.3) add('med', 'tier3', 'Many children need intensive (Tier 3) help', `${t3} of ${active.length} running plans are Tier 3. One-to-one time is limited.`, 'Pick the most urgent for one-to-one; consider a specialist or counsellor assessment for children who stay at Level 1 after 8 weeks (it can be a learning difficulty, vision or hearing, not effort).');
    const lowAtt = active.filter((c) => c.follow && c.follow.attendPct != null && c.follow.sessions >= 4 && c.follow.attendPct < S.minAttendPct); if (lowAtt.length) add('med', 'attend', `${lowAtt.length} child${lowAtt.length === 1 ? ' is' : 'ren are'} missing most support sessions`, 'A child who is absent cannot improve, and cannot complete the plan.', 'Talk to the family. If the session clashes with something (bus, lunch), move the group time.');
    if (i.everStarted >= 20 && i.improved != null && i.firstStartDate && dayDiff(i.firstStartDate, t) >= 56 && i.improved / i.everStarted < 0.1) add('high', 'working', 'The programme is not showing results yet', `After ${Math.floor(dayDiff(i.firstStartDate, t) / 7)} weeks only ${i.improved} of ${i.everStarted} children have improved.`, 'Review the sessions: are they happening 3 days a week, in school time, with the right level activities? Re-test a sample of children.');
    const late = teachers.filter((g) => g.blocking); if (late.length) add('high', 'goalsLate', `${late.length} teacher${late.length === 1 ? ' is' : 's are'} behind on their goals`, late.slice(0, 5).map((g) => g.name).join(', ') + (late.length > 5 ? '…' : ''), 'Talk to them this week. If the load is the problem, give them fewer children.');
    if (!S.screenBy && !(i.anyLevels)) add('med', 'nodeadline', 'No screening deadline is set', 'Without a date nobody knows when screening must be finished.', 'Settings: set "Screening finished by" and "Plans started by".');
  }
  const noGroup = active.filter((c) => !c.groupId && Number(c.tier) === 2).length; if (noGroup >= 3) add('med', 'nogroup', `${noGroup} Tier 2 children are not in a group`, 'Small groups are what make this affordable; one teacher with 5–6 children is far better than five separate plans.', 'Groups → New group, then add the children who are at the same level.');
  const noTime = groups.filter((g) => !(g.days || '').trim() || !(g.slot || '').trim()); if (noTime.length) add('med', 'notime', `${noTime.length} group${noTime.length === 1 ? ' has' : 's have'} no fixed day or period`, noTime.slice(0, 4).map((g) => g.name).join(', '), 'Put a regular period in the timetable (same time across sections works best), 3 days a week, and write it on the group.');
  const quiet = groups.filter((g) => g.memberCount && g.lastSession && dayDiff(g.lastSession, t) > S.followUpDays); if (quiet.length) add('med', 'quiet', `${quiet.length} group${quiet.length === 1 ? ' has' : 's have'} not met recently`, quiet.slice(0, 4).map((g) => `${g.name} (${dayDiff(g.lastSession, t)} days)`).join(', '), 'Ask the teacher what stopped it (exams, substitutions?) and fix the period.');
  const slow = active.filter((c) => c.guide && c.guide.state === 'behind'); if (slow.length) add('high', 'pace', `${slow.length} plan${slow.length === 1 ? ' is' : 's are'} behind the weekly schedule`, 'The ready-made plan expects a set number of sessions each week. These plans have fallen at least a full week behind, so the child will not reach the target by the re-test.', 'Open the plan: fix the group day / period, or hand it to another teacher. Sessions only count when a session note is added.');
  const miss = active.filter((c) => c.guide && c.guide.testsMissed > 0); if (miss.length) add('high', 'testsmissed', `${miss.length} plan${miss.length === 1 ? ' has' : 's have'} a planned test not done`, 'The start test confirms the level and the mid-point test shows whether the plan is working. Without them nobody knows if the child is improving.', 'Open the plan and press "Record test" for the test that is due.');
  const failed = active.filter((c) => c.guide && (c.guide.tests || []).some((x) => x.done && x.done.decision && x.done.decision.status === 'fail')); if (failed.length) add('high', 'testfail', `${failed.length} child${failed.length === 1 ? '' : 'ren'} failed a planned test badly`, 'A very low mid-point or final test score means the current activities are not working for this child.', 'Open the plan: change the activities, move to Tier 3, or ask for a specialist check.');
  const untold = active.filter((c) => !c.parentTold && c.startDate && dayDiff(c.startDate, t) >= S.parentTellDays).length; if (untold) add('med', 'untold', `${untold} plan${untold === 1 ? '' : 's'} where the parents have not been told`, 'Support works far better when the family helps at home.', 'Teacher: speak to the parent, then tick "I have told the parents" on the plan.');
  const order = { high: 0, med: 1, info: 2 };
  return A.sort((a, b) => order[a.level] - order[b.level]);
}

/* ===================================================================================================================
   What a parent may see. Deliberately small: no tiers, levels, watch-list reasons, marks, notes, or other children.
   =================================================================================================================== */
const PARENT_LABEL = { Listening: 'listening', Speaking: 'speaking', Reading: 'reading', Writing: 'writing' };
export function parentLabel(subject, skill) {
  if (subject === 'English') return 'Extra help with English' + (skill ? ' ' + PARENT_LABEL[skill] : '');
  if (subject === 'Telugu' || subject === 'Hindi') return 'Extra help with ' + subject + (skill ? ' ' + PARENT_LABEL[skill] : '');
  return 'Extra help with ' + subject;
}
export function parentProgressWord(checkins) {
  const recent = (checkins || []).filter((k) => k.present && k.progress).slice(0, 5);
  if (recent.length < 3) return 'Just started';
  const better = recent.filter((k) => k.progress === 'better').length, worse = recent.filter((k) => k.progress === 'worse').length;
  if (better >= 3 && worse === 0) return 'Doing well';
  if (worse >= 2) return 'Needs a little more time';
  return 'Making progress';
}
export function parentView(c) {
  if (c.status === 'exited') return { label: parentLabel(c.subject, c.skill), status: 'finished', progress: 'Doing well', when: '', teacher: '', homeNote: '' };
  if (c.status !== 'active') return null;
  return { label: parentLabel(c.subject, c.skill), status: 'running', progress: parentProgressWord(c.checkins), when: c.groupWhen || '', teacher: String(c.ownerName || '').split(' ')[0] || '', homeNote: c.parentTold ? String(c.parentNote || '').slice(0, 300) : '' };
}

/* ===================================================================================================================
   Server routes
   =================================================================================================================== */
export function installRoutes(app, d) {
  const { sql, addonOn, crypto, log, getRoleOverride, getTeacherScope, auditNote, todayInSchoolTz } = d;
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS ls_settings (k VARCHAR(40) PRIMARY KEY, v TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS ls_levels (id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '', level TINYINT NOT NULL,
      assessed_on VARCHAR(10) NOT NULL, note VARCHAR(300), by_name VARCHAR(200), by_staff_id VARCHAR(191), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ls_levels_stu (student_id))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_groups (id VARCHAR(40) PRIMARY KEY, name VARCHAR(80) NOT NULL, subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '', tier TINYINT NOT NULL DEFAULT 2,
      owner_staff_id VARCHAR(191), owner_name VARCHAR(200), days VARCHAR(40), slot VARCHAR(60), active TINYINT NOT NULL DEFAULT 1, created_by VARCHAR(200), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`;
    await sql`CREATE TABLE IF NOT EXISTS ls_cases (id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '', status VARCHAR(10) NOT NULL,
      tier TINYINT NOT NULL DEFAULT 2, source VARCHAR(12) NOT NULL DEFAULT 'teacher', reasons TEXT, gap VARCHAR(300), goal VARCHAR(300), plan TEXT, owner_staff_id VARCHAR(191), owner_name VARCHAR(200),
      group_id VARCHAR(40) NULL, start_date VARCHAR(10), review_on VARCHAR(10), baseline_level TINYINT NULL, target_level TINYINT NULL, exit_level TINYINT NULL, exit_on VARCHAR(10), exit_note VARCHAR(300),
      close_reason VARCHAR(60), parent_told TINYINT NOT NULL DEFAULT 0, parent_note VARCHAR(300), created_by VARCHAR(200), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ls_cases_stu (student_id), INDEX idx_ls_cases_status (status))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_checkins (id VARCHAR(40) PRIMARY KEY, case_id VARCHAR(40) NOT NULL, sess_date VARCHAR(10) NOT NULL, present TINYINT NOT NULL, progress VARCHAR(10),
      note VARCHAR(200), topic VARCHAR(160), by_name VARCHAR(200), by_staff_id VARCHAR(191), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_ls_checkin (case_id, sess_date))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_tests (id VARCHAR(40) PRIMARY KEY, case_id VARCHAR(40) NOT NULL, kind VARCHAR(10) NOT NULL, week_no TINYINT NOT NULL, score TINYINT NOT NULL, total TINYINT NOT NULL, taken_on VARCHAR(10) NOT NULL,
      note VARCHAR(200), by_name VARCHAR(200), by_staff_id VARCHAR(191), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_ls_test (case_id, kind, week_no))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_qbank (id VARCHAR(40) PRIMARY KEY, class_name VARCHAR(60) NOT NULL, subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '', level TINYINT NOT NULL,
      qtext VARCHAR(600) NOT NULL, options TEXT NOT NULL, correct TINYINT NOT NULL, topic VARCHAR(160), status VARCHAR(10) NOT NULL DEFAULT 'draft', created_by VARCHAR(200), approved_by VARCHAR(200),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ls_qbank_focus (class_name, subject, skill, status))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_stdtests (id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, class_name VARCHAR(60), section VARCHAR(20), subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '',
      paper TEXT NOT NULL, answers TEXT, status VARCHAR(8) NOT NULL DEFAULT 'open', right_count TINYINT NULL, total TINYINT NULL, level TINYINT NULL, per_level VARCHAR(200), flags VARCHAR(300),
      secs INT NULL, started_ms BIGINT NULL, level_row_id VARCHAR(40), by_name VARCHAR(200), by_staff_id VARCHAR(191), void_reason VARCHAR(300), void_by VARCHAR(200),
      started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at DATETIME NULL, INDEX idx_ls_stdt_stu (student_id), INDEX idx_ls_stdt_status (status))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_log (id VARCHAR(40) PRIMARY KEY, case_id VARCHAR(40) NOT NULL, action VARCHAR(30), note VARCHAR(400), by_name VARCHAR(200), by_role VARCHAR(40),
      at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ls_log_case (case_id))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_dismiss (student_id VARCHAR(191) NOT NULL, subject VARCHAR(20) NOT NULL, until VARCHAR(10), reason VARCHAR(300), by_name VARCHAR(200), at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (student_id, subject))`;
    ready = true;
  }
  const rnd = (n) => crypto.randomBytes(n).toString('hex');
  const today = () => (todayInSchoolTz ? todayInSchoolTz() : new Date().toISOString().slice(0, 10));
  const fail = (res, e, what) => { (log || console.error)(`learning-support ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const dup = (e) => e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062 || /Duplicate entry/i.test(String(e.message || '')));
  const nameOf = (s) => ((s.last_name || '') + ' ' + (s.first_name || '')).trim();
  const rollOf = (s) => { try { const ex = typeof s.extra === 'string' ? JSON.parse(s.extra || '{}') : (s.extra || {}); return ex.rollNo || ex.roll_no || ''; } catch (_) { return ''; } };
  const staffName = (s) => ((s.first_name || '') + ' ' + (s.last_name || '')).trim();
  const ACTIVE_STU = `deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`;

  const readSettings = async () => {
    const rows = await sql`SELECT k, v FROM ls_settings`; const m = {};
    rows.forEach((r) => { try { m[r.k] = JSON.parse(r.v); } catch (_) { m[r.k] = r.v; } });
    return normalizeSettings(m);
  };
  const logCase = (req, role, caseId, action, note) => sql`INSERT INTO ls_log (id, case_id, action, note, by_name, by_role) VALUES (${'lg_' + rnd(8)}, ${caseId}, ${action}, ${String(note || '').slice(0, 400)}, ${req.authUser.name || ''}, ${role})`;
  const noImp = (req, res) => { if (req.authUser && req.authUser.impersonatedBy) { res.status(403).json({ error: 'This cannot be done while using "Log in as" another person.' }); return false; } return true; };

  /** Everything a request needs: who, what they may do, and which children they may see. */
  async function ctx(req, res, need, opts = {}) {
    if (!req.authUser) { res.status(401).json({ error: 'Please sign in.' }); return null; }
    if (!addonOn(ADDON.id)) { res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true }); return null; }
    const role = req.authUser.role;
    if (role === 'Student' || role === 'Parent') { res.status(403).json({ error: 'This is for school staff.' }); return null; }
    await ensure();
    const ov = role === 'Admin' ? undefined : await getRoleOverride(role);
    const lsView = !need || can(role, ov, need);
    if (!lsView && !(opts.review && need === 'view')) { res.status(403).json({ error: need === 'view' ? 'Your role does not have access to Learning Support.' : 'Your role does not have permission to do this.' }); return null; }
    const settings = await readSettings();
    // Question Review has its own permission line: a role without the wider Learning Support ticks still reaches the review screen once the Admin has switched Question Review ON
    if (!lsView && !(settings.enabled && settings.reviewOn)) { res.status(403).json({ error: 'Your role does not have access to Learning Support.' }); return null; }
    if (!settings.enabled && !opts.allowOff) { res.status(409).json({ error: 'Learning Support is switched off. The Admin can switch it on in Learning Support → Settings.', off: true }); return null; }
    if (!MANAGERS.includes(role) && !settings.teachersEnabled && !(opts.review && settings.enabled && settings.reviewOn)) { res.status(409).json({ error: 'Learning Support is not switched on for teachers yet. The Admin will switch it on when ready.', off: true, teachersOff: true }); return null; }
    if (need && need !== 'view' && !noImp(req, res)) return null;
    const mgr = MANAGERS.includes(role);
    let scope = null, staffId = '';
    if (!mgr) {
      const sc = await getTeacherScope(req.authUser.id).catch(() => null);
      staffId = (sc && sc.staffId) || '';
      if (role === 'Teacher') {
        const pairs = new Set();
        if (sc && sc.classTeacherOf) pairs.add(sc.classTeacherOf.className + '|' + sc.classTeacherOf.section);
        ((sc && sc.subjectSections) || []).forEach((x) => pairs.add(x.className + '|' + x.section));
        scope = pairs;                                   // a Teacher sees only these class + section pairs (plus plans they own)
      }
    }
    return { role, ov, mgr, settings, scope, staffId, name: req.authUser.name || '', reviewAccessOnly: !lsView };
  }
  const pilotOk = (c, st) => { const p = c.settings && c.settings.pilotClasses; return !p || !p.length || p.includes(st.class_name); };
  const inScope = (c, st) => pilotOk(c, st) && (c.mgr || !c.scope || c.scope.has(st.class_name + '|' + st.section));
  const mayCase = (c, row, st) => c.mgr || (c.staffId && row.owner_staff_id === c.staffId) || (st && inScope(c, st));

  async function loadStudents(c) {
    const rows = await sql.query(`SELECT id, first_name, last_name, class_name, section, extra FROM students WHERE ${ACTIVE_STU}`, []);
    return rows.filter((s) => inScope(c, s));
  }
  const shapeCase = (r, st, checkins, S, t, levels, tests) => {
    const ch = (checkins || []).map((x) => ({ date: x.sess_date, present: !!Number(x.present), progress: x.progress || '', note: x.note || '', topic: x.topic || '', by: x.by_name || '' }));
    const base = { id: r.id, studentId: r.student_id, name: st ? nameOf(st) : '', className: st ? st.class_name : '', section: st ? st.section : '', rollNo: st ? rollOf(st) : '',
      subject: r.subject, skill: r.skill || '', status: r.status, tier: Number(r.tier), source: r.source, gap: r.gap || '', goal: r.goal || '', plan: r.plan || '',
      ownerStaffId: r.owner_staff_id || '', ownerName: r.owner_name || '', groupId: r.group_id || '', startDate: r.start_date || '', reviewOn: r.review_on || '',
      baselineLevel: r.baseline_level == null ? null : Number(r.baseline_level), targetLevel: r.target_level == null ? null : Number(r.target_level),
      exitLevel: r.exit_level == null ? null : Number(r.exit_level), exitOn: r.exit_on || '', exitNote: r.exit_note || '', closeReason: r.close_reason || '',
      parentTold: !!Number(r.parent_told), parentNote: r.parent_note || '', by: r.created_by || '', checkins: ch.slice(0, 8),
      studentLeft: !!(st && (st.deleted_at || (st.stu_status && String(st.stu_status).toLowerCase() !== 'active'))) };
    try { base.reasons = JSON.parse(r.reasons || '[]'); } catch (_) { base.reasons = []; }
    base.guide = r.status === 'active' ? weekGuide({ startDate: r.start_date, reviewOn: r.review_on, tier: r.tier, subject: r.subject, skill: r.skill, baselineLevel: r.baseline_level, targetLevel: r.target_level, className: base.className }, ch, t, tests) : null;
    base.follow = followUpState({ status: r.status, tier: r.tier, startDate: r.start_date, reviewOn: r.review_on }, ch.map((x) => ({ date: x.date, present: x.present, progress: x.progress })), t, S);
    if (levels) base.ready = r.status === 'active' ? exitCheck({ subject: r.subject, skill: r.skill, startDate: r.start_date, baselineLevel: r.baseline_level, targetLevel: r.target_level }, ch.map((x) => ({ present: x.present })), levels, S, base.className) : null;
    return base;
  };
  async function casesWithData(c, S, t, statuses) {
    const ph = statuses.map((_, i) => `$${i + 1}`).join(',');
    const rows = await sql.query(`SELECT * FROM ls_cases WHERE status IN (${ph}) ORDER BY created_at DESC`, statuses);
    if (!rows.length) return [];
    const stuIds = [...new Set(rows.map((r) => r.student_id))];
    const sp = stuIds.map((_, i) => `$${i + 1}`).join(',');
    const stus = await sql.query(`SELECT id, first_name, last_name, class_name, section, extra, status AS stu_status, deleted_at FROM students WHERE id IN (${sp})`, stuIds);
    const stuBy = new Map(stus.map((s) => [s.id, s]));
    const cp = rows.map((_, i) => `$${i + 1}`).join(',');
    const chk = await sql.query(`SELECT * FROM ls_checkins WHERE case_id IN (${cp}) ORDER BY sess_date DESC`, rows.map((r) => r.id));
    const chBy = new Map(); chk.forEach((x) => { if (!chBy.has(x.case_id)) chBy.set(x.case_id, []); chBy.get(x.case_id).push(x); });
    const ts = await sql.query(`SELECT case_id, kind, week_no AS week, score, total, taken_on FROM ls_tests WHERE case_id IN (${cp})`, rows.map((r) => r.id));
    const tsBy = new Map(); ts.forEach((x) => { if (!tsBy.has(x.case_id)) tsBy.set(x.case_id, []); tsBy.get(x.case_id).push({ kind: x.kind, week: Number(x.week), score: x.score, total: x.total, taken_on: x.taken_on }); });
    const lv = await sql.query(`SELECT student_id, subject, skill, level, assessed_on FROM ls_levels WHERE student_id IN (${sp})`, stuIds);
    const lvBy = new Map(); lv.forEach((x) => { if (!lvBy.has(x.student_id)) lvBy.set(x.student_id, []); lvBy.get(x.student_id).push({ subject: x.subject, skill: x.skill, level: x.level, assessedOn: x.assessed_on }); });
    const out = [];
    for (const r of rows) {
      const st = stuBy.get(r.student_id); if (!st || !mayCase(c, r, st)) continue;
      out.push(shapeCase(r, st, chBy.get(r.id), S, t, lvBy.get(r.student_id) || [], tsBy.get(r.id) || []));
    }
    return out;
  }
  async function watchFor(c, S, t, students) {
    const ids = students.map((s) => s.id); if (!ids.length) return [];
    const since = addDays(t, -Math.max(S.attDays, S.hwDays, 30));
    const exams = (await sql.query(`SELECT id, name, start_date, class_subjects FROM exam_defs ORDER BY start_date DESC LIMIT 6`, [])).map((e) => ({ id: e.id, name: e.name, startDate: ymd(e.start_date), classSubjects: typeof e.class_subjects === 'string' ? JSON.parse(e.class_subjects || '{}') : (e.class_subjects || {}) }));
    const exIds = exams.map((e) => e.id);
    const results = exIds.length ? await sql.query(`SELECT exam_id, student_id, subject, marks, absent FROM exam_results WHERE exam_id IN (${exIds.map((_, i) => `$${i + 1}`).join(',')})`, exIds) : [];
    const att = await sql.query(`SELECT student_id, date, status FROM attendance_records WHERE date >= $1`, [since]);
    const hw = await sql.query(`SELECT m.student_id, COALESCE(h.due_date, h.assigned_date) AS d, m.status FROM homework_marks m JOIN homework_items h ON h.id = m.homework_id WHERE m.status IS NOT NULL AND COALESCE(h.due_date, h.assigned_date) >= $1`, [since]).catch(() => []);
    const lv = await sql.query(`SELECT student_id, subject, skill, level, assessed_on FROM ls_levels`, []);
    const cs = await sql.query(`SELECT student_id, status FROM ls_cases WHERE status IN ('watch','active','paused')`, []);
    const dis = await sql.query(`SELECT student_id, subject, until FROM ls_dismiss`, []);
    const set = new Set(ids);
    return buildWatch({
      today: t, settings: S,
      students: students.map((s) => ({ id: s.id, name: nameOf(s), className: s.class_name, section: s.section, rollNo: rollOf(s) })),
      exams, results: results.filter((r) => set.has(r.student_id)).map((r) => ({ examId: r.exam_id, studentId: r.student_id, subject: r.subject, marks: r.marks == null ? null : Number(r.marks), absent: !!r.absent })),
      attendance: att.filter((r) => set.has(r.student_id)).map((r) => ({ studentId: r.student_id, date: r.date, status: r.status })),
      hw: hw.filter((r) => set.has(r.student_id)).map((r) => ({ studentId: r.student_id, date: ymd(r.d), status: r.status })),
      levels: lv.map((x) => ({ studentId: x.student_id, subject: x.subject, skill: x.skill, level: Number(x.level), assessedOn: x.assessed_on })),
      cases: cs.map((x) => ({ studentId: x.student_id, status: x.status })), dismissed: dis.map((x) => ({ studentId: x.student_id, subject: x.subject, until: x.until || '' })),
    });
  }
  const canOf = (c) => ({ view: can(c.role, c.ov, 'view'), create: can(c.role, c.ov, 'create'), edit: can(c.role, c.ov, 'edit'), approve: can(c.role, c.ov, 'approve'), settings: c.role === 'Admin', manage: c.mgr, review: !!(c.mgr || c.settings.reviewOn) && QR.qcan(c.role, c.ov, 'view') });

  /** Who has to screen which children: class teachers screen English + Maths for their section; subject teachers their own subject. */
  async function responsibilities() {
    const staffRows = await sql.query(`SELECT id, first_name, last_name, status, extra FROM staff`, []);
    const subjectRows = await sql.query(`SELECT name, class_name, section_staff FROM subjects`, []);
    const active = (r) => !r.status || ['active', ''].includes(String(r.status).toLowerCase());
    const map = new Map();
    const ensureT = (r) => { if (!map.has(r.id)) map.set(r.id, { id: r.id, name: staffName(r), sections: new Map() }); return map.get(r.id); };
    const addLine = (t, key, sub) => { if (!t.sections.has(key)) t.sections.set(key, new Set()); if (sub) t.sections.get(key).add(sub); };
    const by = new Map(staffRows.map((r) => [r.id, r]));
    for (const r of staffRows) { if (!active(r)) continue; let ex = r.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (_) { ex = {}; } } ex = ex || {};
      if (ex.classTeacherClass && ex.classTeacherSection) { const t = ensureT(r), key = ex.classTeacherClass + '|' + ex.classTeacherSection; addLine(t, key, 'English'); addLine(t, key, 'Maths'); } }
    for (const sr of subjectRows) { const fs = focusSubjectOf(sr.name); if (!fs) continue; let ss = sr.section_staff; if (typeof ss === 'string') { try { ss = JSON.parse(ss); } catch (_) { ss = {}; } }
      for (const [section, ids] of Object.entries(ss || {})) for (const id of Array.isArray(ids) ? ids : []) { const r = by.get(id); if (!r || !active(r)) continue; addLine(ensureT(r), sr.class_name + '|' + section, fs); } }
    const staff = [...map.values()].map((t) => ({ id: t.id, name: t.name, sections: [...t.sections.entries()].map(([key, subs]) => ({ key, subjects: [...subs] })) }));
    return { staff, activeIds: new Set(staffRows.filter(active).map((r) => r.id)) };
  }
  /** Goals + suggestions for whoever is asking (a teacher: their own; Principal/Admin: everyone). */
  async function programme(c, S, t, cases, watch, students, groups) {
    const resp = await responsibilities();
    const lv = await sql.query(`SELECT student_id, subject FROM ls_levels WHERE assessed_on >= $1`, [yearStartOf(t)]);
    const haveLevel = new Set(lv.map((x) => x.student_id + '|' + x.subject));
    const staff = c.mgr ? resp.staff : resp.staff.filter((x) => x.id === c.staffId);
    const live = cases.filter((x) => x.status === 'active' && !x.studentLeft);
    const goals = teacherGoals({ today: t, settings: S, staff, students: students.map((x) => ({ id: x.id, key: x.class_name + '|' + x.section })),
      haveLevel, watch: watch.map((w) => ({ studentId: w.studentId, key: w.className + '|' + w.section, severity: w.severity, hasCase: w.hasCase })), cases: live });
    const orphans = live.filter((x) => !x.ownerStaffId || !resp.activeIds.has(x.ownerStaffId));
    const left = cases.filter((x) => ['active', 'paused'].includes(x.status) && x.studentLeft);
    const gl = groups.map((g) => { const ms = live.filter((x) => x.groupId === g.id); return { id: g.id, name: g.name, days: g.days, slot: g.slot, memberCount: ms.length, lastSession: ms.map((x) => (x.follow && x.follow.last) || '').sort().pop() || '' }; });
    const exited = cases.filter((x) => x.status === 'exited'), started = cases.filter((x) => ['active', 'paused', 'exited', 'closed'].includes(x.status));
    const advice = programmeAdvice({ today: t, settings: S, mgr: c.mgr, studentsTotal: students.length, watchTotal: watch.length, active: live, groups: c.mgr ? gl : gl.filter((g) => g.memberCount), teachers: goals, orphans, left,
      notResponding: live.filter((x) => x.follow && (x.follow.stalled || x.follow.suggestTier3)), everStarted: started.length, improved: exited.length, firstStartDate: started.map((x) => x.startDate).filter(Boolean).sort()[0] || '', anyLevels: lv.length > 0 });
    return { goals, advice, orphans: orphans.map((x) => x.id), left: left.map((x) => x.id) };
  }
  async function staffList() { const r = await sql.query(`SELECT id, first_name, last_name, designation FROM staff WHERE status IS NULL OR LOWER(status) IN ('active','')`, []); return r.map((s) => ({ id: s.id, name: staffName(s), designation: s.designation || '' })).filter((s) => s.name).sort((a, b) => a.name.localeCompare(b.name)); }
  const lists = () => ({ FOCUS, LEVEL_GUIDE, BAND_LABEL, EXPECTED_LEVEL, CLOSE_REASONS, PROGRESS, ACTIVITY_BANK });

  /* ---- settings ---- */
  app.get('/api/learning-support/settings', async (req, res) => {
    try { const c = await ctx(req, res, 'view', { allowOff: true, review: true }); if (!c) return;
      return res.json({ settings: c.settings, can: canOf(c), lists: lists() });
    } catch (e) { return fail(res, e, 'settings'); }
  });
  app.put('/api/learning-support/settings', async (req, res) => {
    try { const c = await ctx(req, res, 'view', { allowOff: true }); if (!c) return;
      if (c.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change these settings.' });
      if (!noImp(req, res)) return;
      const before = c.settings, next = normalizeSettings(Object.assign({}, before, req.body || {}));
      for (const k of Object.keys(next)) await sql`INSERT INTO ls_settings (k, v) VALUES (${k}, ${JSON.stringify(next[k])}) ON DUPLICATE KEY UPDATE v = VALUES(v)`;
      if (JSON.stringify(before) !== JSON.stringify(next)) await auditNote(req.authUser.name, c.role, 'PUT', 'learning-support-settings', null, before.enabled !== next.enabled ? `Learning Support switched ${next.enabled ? 'ON' : 'OFF'}` : before.standardTest !== next.standardTest ? `Learning Support standard level test switched ${next.standardTest ? 'ON' : 'OFF'}` : before.teachersEnabled !== next.teachersEnabled ? `Learning Support for teachers switched ${next.teachersEnabled ? 'ON' : 'OFF'}` : JSON.stringify(before.pilotClasses) !== JSON.stringify(next.pilotClasses) ? `Learning Support first-phase classes: ${next.pilotClasses.length ? next.pilotClasses.join(', ') : 'whole school'}` : JSON.stringify(before.reviewClasses) !== JSON.stringify(next.reviewClasses) ? `Question Review classes: ${next.reviewClasses.length ? next.reviewClasses.join(', ') : 'all classes'}` : before.reviewOn !== next.reviewOn ? `Learning Support Question Review switched ${next.reviewOn ? 'ON' : 'OFF'}` : before.parentVisible !== next.parentVisible ? `Learning Support parent card switched ${next.parentVisible ? 'ON' : 'OFF'}` : 'Learning Support settings changed', req.ip);
      return res.json({ settings: next });
    } catch (e) { return fail(res, e, 'settings save'); }
  });

  /* ---- the one screen's data ---- */
  app.get('/api/learning-support/overview', async (req, res) => {
    try { const c = await ctx(req, res, 'view', { allowOff: true, review: true }); if (!c) return;
      if (!c.settings.enabled) return res.json({ enabled: false, settings: c.settings, can: canOf(c), lists: lists() });
      if (c.reviewAccessOnly || (!c.mgr && !c.settings.teachersEnabled)) return res.json({ enabled: true, reviewOnly: true, settings: c.settings, can: canOf(c), me: { staffId: c.staffId, name: c.name, role: c.role }, lists: lists() });
      const t = today(), S = c.settings;
      const students = await loadStudents(c);
      const [watch, cases, groups] = await Promise.all([
        watchFor(c, S, t, students), casesWithData(c, S, t, ['watch', 'active', 'paused', 'exited', 'closed']),
        sql.query(`SELECT * FROM ls_groups WHERE active = 1 ORDER BY name`, []),
      ]);
      const gs = groups.filter((g) => c.mgr || (c.staffId && g.owner_staff_id === c.staffId) || cases.some((x) => x.groupId === g.id)).map((g) => ({ id: g.id, name: g.name, subject: g.subject, skill: g.skill || '', tier: Number(g.tier), ownerStaffId: g.owner_staff_id || '', ownerName: g.owner_name || '', days: g.days || '', slot: g.slot || '', members: cases.filter((x) => x.groupId === g.id && x.status === 'active').map((x) => x.id) }));
      const live = cases.filter((x) => x.status === 'active' && !x.studentLeft);
      const kpis = { onWatch: watch.filter((w) => !w.hasCase).length, active: live.length, overdue: live.filter((x) => x.follow.escalate).length, reviewsDue: live.filter((x) => x.follow.reviewDue).length,
        improved: cases.filter((x) => x.status === 'exited').length, tier3: live.filter((x) => x.tier === 3).length };
      const prog = await programme(c, S, t, cases, watch, students, groups);
      return res.json({ enabled: true, settings: S, can: canOf(c), me: { staffId: c.staffId, name: c.name, role: c.role }, today: t, lists: lists(), kpis, watch, cases, groups: gs, staff: c.mgr ? await staffList() : [],
        goals: prog.goals, advice: prog.advice, orphans: prog.orphans, left: prog.left, pilot: S.pilotClasses,
        allClasses: c.role === 'Admin' ? (await sql.query(`SELECT DISTINCT class_name FROM students WHERE ${ACTIVE_STU} ORDER BY class_name`, [])).map((r) => r.class_name).filter(Boolean) : [] });
    } catch (e) { return fail(res, e, 'overview'); }
  });

  /* ---- one child: the full picture ---- */
  app.get('/api/learning-support/student/:id', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const st = (await sql.query(`SELECT id, first_name, last_name, class_name, section, extra FROM students WHERE id = $1`, [req.params.id]))[0];
      if (!st || !inScope(c, st)) return res.status(404).json({ error: 'Child not found.' });
      const t = today(), S = c.settings, since = addDays(t, -S.attDays);
      const exams = await sql.query(`SELECT id, name, start_date, class_subjects FROM exam_defs ORDER BY start_date DESC LIMIT 6`, []);
      const results = await sql.query(`SELECT exam_id, subject, marks, absent FROM exam_results WHERE student_id = $1`, [st.id]);
      const marks = [];
      for (const e of exams) {
        const cs = typeof e.class_subjects === 'string' ? JSON.parse(e.class_subjects || '{}') : (e.class_subjects || {});
        const list = cs[st.class_name + '||' + st.section] || [];
        for (const r of results.filter((x) => x.exam_id === e.id)) { const def = list.find((x) => x.name === r.subject); const max = Number(def && def.maxMarks) || 0;
          marks.push({ exam: e.name, date: ymd(e.start_date), subject: r.subject, focus: focusSubjectOf(r.subject), marks: r.marks == null ? null : Number(r.marks), max, pct: max && r.marks != null ? Math.round((Number(r.marks) / max) * 1000) / 10 : null, absent: !!r.absent }); }
      }
      const att = await sql.query(`SELECT date, status FROM attendance_records WHERE student_id = $1 AND date >= $2`, [st.id, since]);
      const attCount = { Present: 0, Late: 0, Absent: 0, Leave: 0 }; att.forEach((r) => { if (attCount[r.status] !== undefined) attCount[r.status]++; });
      const hw = await sql.query(`SELECT m.status FROM homework_marks m JOIN homework_items h ON h.id = m.homework_id WHERE m.student_id = $1 AND m.status IS NOT NULL AND COALESCE(h.due_date, h.assigned_date) >= $2`, [st.id, addDays(t, -S.hwDays)]).catch(() => []);
      const hwCount = { done: 0, partly: 0, not_done: 0 }; hw.forEach((r) => { if (hwCount[r.status] !== undefined) hwCount[r.status]++; });
      const levels = (await sql.query(`SELECT id, subject, skill, level, assessed_on, note, by_name FROM ls_levels WHERE student_id = $1 ORDER BY assessed_on DESC, created_at DESC`, [st.id])).map((x) => ({ id: x.id, subject: x.subject, skill: x.skill || '', level: Number(x.level), assessedOn: x.assessed_on, note: x.note || '', by: x.by_name || '' }));
      const allCases = (await casesWithData({ ...c, mgr: true, scope: null }, S, t, ['watch', 'active', 'paused', 'exited', 'closed'])).filter((x) => x.studentId === st.id);
      const watch = (await watchFor(c, S, t, [st])).find((w) => w.studentId === st.id) || null;
      return res.json({ student: { id: st.id, name: nameOf(st), className: st.class_name, section: st.section, rollNo: rollOf(st), band: bandOf(st.class_name), expected: EXPECTED_LEVEL[bandOf(st.class_name)] }, marks, attendance: { days: S.attDays, ...attCount }, homework: { days: S.hwDays, ...hwCount }, levels, cases: allCases, watch });
    } catch (e) { return fail(res, e, 'student'); }
  });

  /* ---- class roster with the newest level per child (for a class screening, and to pick a child for a new plan) ---- */
  app.get('/api/learning-support/roster', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const students = await loadStudents(c);
      const pairs = new Map(); students.forEach((s) => { if (!pairs.has(s.class_name)) pairs.set(s.class_name, new Set()); pairs.get(s.class_name).add(s.section); });
      const classes = [...pairs.entries()].map(([className, secs]) => ({ className, sections: [...secs].sort() })).sort((a, b) => String(a.className).localeCompare(String(b.className), undefined, { numeric: true }));
      const q = req.query || {}, className = clip(q.className, 60), section = clip(q.section, 20), subject = clip(q.subject, 20), skill = clip(q.skill, 20);
      let list = [];
      if (className) {
        const pick = students.filter((s) => s.class_name === className && (!section || s.section === section));
        let lv = [];
        if (pick.length && validFocus(subject, skill)) lv = await sql.query(`SELECT student_id, level, assessed_on FROM ls_levels WHERE subject = $1 AND skill = $2 AND student_id IN (${pick.map((_, i) => `$${i + 3}`).join(',')}) ORDER BY assessed_on DESC, created_at DESC`, [subject, skill].concat(pick.map((s) => s.id)));
        const latest = new Map(); lv.forEach((x) => { if (!latest.has(x.student_id)) latest.set(x.student_id, x); });
        list = pick.map((s) => ({ id: s.id, name: nameOf(s), rollNo: rollOf(s), section: s.section, level: latest.has(s.id) ? Number(latest.get(s.id).level) : null, assessedOn: latest.has(s.id) ? latest.get(s.id).assessed_on : '' }))
          .sort((a, b) => (parseInt(a.rollNo, 10) || 9999) - (parseInt(b.rollNo, 10) || 9999) || a.name.localeCompare(b.name));
      }
      return res.json({ classes, students: list });
    } catch (e) { return fail(res, e, 'roster'); }
  });

  /* ---- skill level checks (one child or a whole class screening) ---- */
  app.post('/api/learning-support/levels', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return;
      const entries = Array.isArray(req.body && req.body.entries) ? req.body.entries : [req.body || {}];
      if (!entries.length || entries.length > 200) return res.status(400).json({ error: 'Please send 1 to 200 level checks at a time.' });
      const t = today(), vals = [];
      for (const e of entries) { const r = checkLevelWrite(e, t); if (r.error) return res.status(400).json({ error: r.error }); vals.push(r.v); }
      const ids = [...new Set(vals.map((v) => v.studentId))];
      const stus = await sql.query(`SELECT id, class_name, section FROM students WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(',')})`, ids);
      const by = new Map(stus.map((s) => [s.id, s]));
      for (const v of vals) { const s = by.get(v.studentId); if (!s || !inScope(c, s)) return res.status(403).json({ error: 'You can record level checks only for the children you teach.' }); }
      if (c.settings.standardTest && !c.mgr) {      // wherever a ready question bank exists, a teacher's level comes from the standard test, not from a typed number
        const seenFocus = new Map();
        for (const v of vals) { const s = by.get(v.studentId), k = [s.class_name, v.subject, v.skill].join('|');
          if (!seenFocus.has(k)) seenFocus.set(k, (await readyFor(s.class_name, v.subject, v.skill)).ready);
          if (seenFocus.get(k)) return res.status(409).json({ error: `For ${s.class_name} ${v.subject}${v.skill ? ' ' + v.skill : ''} the level comes from the standard test. Please use "Start test" for each child.`, useTest: true }); }
      }
      for (const v of vals) await sql`INSERT INTO ls_levels (id, student_id, subject, skill, level, assessed_on, note, by_name, by_staff_id) VALUES (${'lv_' + rnd(8)}, ${v.studentId}, ${v.subject}, ${v.skill}, ${v.level}, ${v.assessedOn}, ${v.note}, ${c.name}, ${c.staffId})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-levels', null, `${vals.length} level check${vals.length === 1 ? '' : 's'} recorded`, req.ip);
      return res.json({ saved: vals.length });
    } catch (e) { return fail(res, e, 'levels'); }
  });

  /* ---- a ready-made plan for one child (class group + subject / skill + level) ---- */
  app.get('/api/learning-support/plan-template', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return;
      const q = req.query || {}, studentId = clip(q.studentId, 191), subject = clip(q.subject, 20), skill = clip(q.skill, 20);
      if (!studentId) return res.status(400).json({ error: 'Please choose the child first.' });
      const st = (await sql.query(`SELECT id, class_name, section FROM students WHERE id = $1 AND ${ACTIVE_STU}`, [studentId]))[0];
      if (!st || !inScope(c, st)) return res.status(403).json({ error: 'You can start plans only for the children you teach.' });
      let level = q.level != null && q.level !== '' ? Math.round(num(q.level, NaN)) : NaN, from = 'you';
      if (!(level >= 1 && level <= 5)) {
        const lv = (await sql.query(`SELECT level FROM ls_levels WHERE student_id = $1 AND subject = $2 AND skill = $3 ORDER BY assessed_on DESC LIMIT 1`, [studentId, subject, skill]))[0];
        if (lv) { level = Number(lv.level); from = 'level check'; } else from = 'none';
      }
      const t = today(), tpl = buildPlanTemplate({ subject, skill, className: st.class_name, level, tier: q.tier, targetLevel: q.target, weeks: c.settings.reviewWeeks });
      if (tpl.error) return res.status(400).json({ error: tpl.error });
      return res.json({ template: tpl, levelFrom: from, startDate: t, reviewOn: addDays(t, tpl.weeks * 7) });
    } catch (e) { return fail(res, e, 'plan-template'); }
  });

  /* ---- plans ---- */
  app.post('/api/learning-support/cases', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return;
      const t = today(), r = checkCaseWrite(req.body, { today: t, settings: c.settings }); if (r.error) return res.status(400).json({ error: r.error });
      const v = r.v, st = (await sql.query(`SELECT id, first_name, last_name, class_name, section FROM students WHERE id = $1 AND ${ACTIVE_STU}`, [v.studentId]))[0];
      if (!st) return res.status(404).json({ error: 'Child not found.' });
      if (!inScope(c, st)) return res.status(403).json({ error: 'You can start plans only for the children you teach.' });
      const open = await sql.query(`SELECT id FROM ls_cases WHERE student_id = $1 AND subject = $2 AND skill = $3 AND status IN ('watch','active','paused') LIMIT 1`, [v.studentId, v.subject, v.skill]);
      if (open.length) return res.status(409).json({ error: 'This child already has an open plan for this subject. Open that plan instead.' });
      let ownerId = v.ownerStaffId, ownerName = v.ownerName;
      if (!c.mgr) { ownerId = c.staffId; ownerName = c.name; }          // a Teacher's own plans are owned by them; managers can assign
      else if (ownerId) { const s = (await sql.query(`SELECT first_name, last_name FROM staff WHERE id = $1`, [ownerId]))[0]; if (!s) return res.status(400).json({ error: 'Could not find that teacher.' }); ownerName = staffName(s); }
      if (!ownerId && !ownerName) return res.status(400).json({ error: 'Please choose who will run this plan.' });
      const watchRow = (await watchFor(c, c.settings, t, [st])).find((w) => w.studentId === v.studentId);
      const reasons = watchRow ? watchRow.reasons.filter((x) => !x.subject || x.subject === v.subject) : [];
      const id = 'lc_' + rnd(8);
      await sql`INSERT INTO ls_cases (id, student_id, subject, skill, status, tier, source, reasons, gap, goal, plan, owner_staff_id, owner_name, start_date, review_on, baseline_level, target_level, parent_told, parent_note, created_by)
        VALUES (${id}, ${v.studentId}, ${v.subject}, ${v.skill}, 'active', ${v.tier}, ${watchRow ? 'auto' : 'teacher'}, ${JSON.stringify(reasons)}, ${v.gap}, ${v.goal}, ${v.plan}, ${ownerId || null}, ${ownerName}, ${v.startDate}, ${v.reviewOn}, ${v.baselineLevel}, ${v.targetLevel}, ${v.parentTold}, ${v.parentNote}, ${c.name})`;
      await logCase(req, c.role, id, 'started', `Tier ${v.tier} plan started: ${v.goal}`);
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-case', id, `Learning plan started for ${nameOf(st)} (${v.subject}${v.skill ? ' ' + v.skill : ''})`, req.ip);
      return res.json({ id });
    } catch (e) { return fail(res, e, 'case create'); }
  });
  async function loadCase(c, req, res) {
    const row = (await sql.query(`SELECT * FROM ls_cases WHERE id = $1`, [req.params.id]))[0];
    if (!row) { res.status(404).json({ error: 'Plan not found.' }); return null; }
    const st = (await sql.query(`SELECT id, first_name, last_name, class_name, section FROM students WHERE id = $1`, [row.student_id]))[0];
    if (!st || !mayCase(c, row, st)) { res.status(403).json({ error: 'You can change plans only for the children you teach.' }); return null; }
    return { row, st };
  }
  app.put('/api/learning-support/cases/:id', async (req, res) => {
    try { const c = await ctx(req, res, 'edit'); if (!c) return;
      const f = await loadCase(c, req, res); if (!f) return;
      if (!['active', 'paused'].includes(f.row.status)) return res.status(409).json({ error: 'This plan is finished and can no longer be edited.' });
      const b = req.body || {}, t = today();
      const merged = { studentId: f.row.student_id, subject: f.row.subject, skill: f.row.skill, tier: b.tier != null ? b.tier : f.row.tier, goal: b.goal != null ? b.goal : f.row.goal, plan: b.plan != null ? b.plan : f.row.plan,
        gap: b.gap != null ? b.gap : f.row.gap, startDate: f.row.start_date, reviewOn: b.reviewOn || f.row.review_on, baselineLevel: f.row.baseline_level, targetLevel: b.targetLevel !== undefined ? b.targetLevel : f.row.target_level,
        ownerStaffId: f.row.owner_staff_id, ownerName: f.row.owner_name, parentTold: b.parentTold != null ? b.parentTold : f.row.parent_told, parentNote: b.parentNote != null ? b.parentNote : f.row.parent_note };
      const r = checkCaseWrite(merged, { today: t, settings: c.settings }); if (r.error) return res.status(400).json({ error: r.error });
      const v = r.v; let ownerId = f.row.owner_staff_id, ownerName = f.row.owner_name;
      if (b.ownerStaffId && c.mgr && b.ownerStaffId !== ownerId) { const s = (await sql.query(`SELECT first_name, last_name FROM staff WHERE id = $1`, [b.ownerStaffId]))[0]; if (!s) return res.status(400).json({ error: 'Could not find that teacher.' }); ownerId = b.ownerStaffId; ownerName = staffName(s); }
      if (Number(v.tier) !== Number(f.row.tier) && String(b.changeNote || '').trim().length < 8) return res.status(400).json({ error: 'Please say why the support tier is changing (a few words).' });
      await sql`UPDATE ls_cases SET tier = ${v.tier}, goal = ${v.goal}, plan = ${v.plan}, gap = ${v.gap}, review_on = ${v.reviewOn}, target_level = ${v.targetLevel}, owner_staff_id = ${ownerId || null}, owner_name = ${ownerName},
        parent_told = ${v.parentTold}, parent_note = ${v.parentNote}, updated_at = CURRENT_TIMESTAMP WHERE id = ${f.row.id}`;
      const bits = []; if (Number(v.tier) !== Number(f.row.tier)) bits.push(`tier ${f.row.tier} → ${v.tier} (${clip(b.changeNote, 160)})`); if (v.reviewOn !== f.row.review_on) bits.push(`re-test date ${f.row.review_on} → ${v.reviewOn}`); if (ownerId !== f.row.owner_staff_id) bits.push(`now run by ${ownerName}`);
      await logCase(req, c.role, f.row.id, 'edited', bits.join('; ') || 'Plan updated');
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'case edit'); }
  });
  app.post('/api/learning-support/cases/:id/pause', async (req, res) => {
    try { const c = await ctx(req, res, 'edit'); if (!c) return; const f = await loadCase(c, req, res); if (!f) return;
      const to = req.body && req.body.resume ? 'active' : 'paused', from = to === 'active' ? 'paused' : 'active';
      if (f.row.status !== from) return res.status(409).json({ error: 'This plan is not ' + from + '.' });
      const why = clip(req.body && req.body.note, 200); if (to === 'paused' && why.length < 5) return res.status(400).json({ error: 'Please say why the plan is paused (for example "long illness").' });
      await sql`UPDATE ls_cases SET status = ${to}, updated_at = CURRENT_TIMESTAMP WHERE id = ${f.row.id}`;
      await logCase(req, c.role, f.row.id, to === 'paused' ? 'paused' : 'resumed', why); return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'pause'); }
  });
  app.post('/api/learning-support/cases/:id/exit', async (req, res) => {
    try { const c = await ctx(req, res, 'edit'); if (!c) return; const f = await loadCase(c, req, res); if (!f) return;
      if (f.row.status !== 'active') return res.status(409).json({ error: 'Only an active plan can be completed.' });
      const chk = await sql.query(`SELECT present, progress FROM ls_checkins WHERE case_id = $1`, [f.row.id]);
      const lv = (await sql.query(`SELECT subject, skill, level, assessed_on FROM ls_levels WHERE student_id = $1`, [f.row.student_id])).map((x) => ({ subject: x.subject, skill: x.skill, level: x.level, assessedOn: x.assessed_on }));
      const ex = exitCheck({ subject: f.row.subject, skill: f.row.skill, startDate: f.row.start_date, baselineLevel: f.row.baseline_level, targetLevel: f.row.target_level }, chk.map((x) => ({ present: !!Number(x.present) })), lv, c.settings, f.st.class_name);
      if (!ex.ok) return res.status(409).json({ error: 'Not ready to leave the programme yet.', problems: ex.problems });
      const note = clip(req.body && req.body.note, 300);
      await sql`UPDATE ls_cases SET status = 'exited', exit_level = ${ex.retest}, exit_on = ${today()}, exit_note = ${note}, updated_at = CURRENT_TIMESTAMP WHERE id = ${f.row.id}`;
      await logCase(req, c.role, f.row.id, 'improved', `Re-test Level ${ex.retest} (target ${ex.target}). ${note}`);
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-case', f.row.id, `${nameOf(f.st)} completed ${f.row.subject} support at Level ${ex.retest}`, req.ip);
      return res.json({ ok: true, level: ex.retest });
    } catch (e) { return fail(res, e, 'exit'); }
  });
  app.post('/api/learning-support/cases/:id/close', async (req, res) => {
    try { const c = await ctx(req, res, 'approve'); if (!c) return; const f = await loadCase(c, req, res); if (!f) return;
      if (!['active', 'paused', 'watch'].includes(f.row.status)) return res.status(409).json({ error: 'This plan is already finished.' });
      const reason = clip(req.body && req.body.reason, 60), note = clip(req.body && req.body.note, 300);
      if (!CLOSE_REASONS.includes(reason)) return res.status(400).json({ error: 'Please choose a reason.' });
      if (note.length < 8) return res.status(400).json({ error: 'Please add a short note (a few words) for the record.' });
      await sql`UPDATE ls_cases SET status = 'closed', close_reason = ${reason}, exit_note = ${note}, exit_on = ${today()}, updated_at = CURRENT_TIMESTAMP WHERE id = ${f.row.id}`;
      await logCase(req, c.role, f.row.id, 'closed', `${reason}. ${note}`);
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-case', f.row.id, `Plan closed for ${nameOf(f.st)}: ${reason}`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'close'); }
  });
  app.get('/api/learning-support/cases/:id/log', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return; const f = await loadCase(c, req, res); if (!f) return;
      const rows = await sql.query(`SELECT action, note, by_name, by_role, at FROM ls_log WHERE case_id = $1 ORDER BY at DESC LIMIT 100`, [f.row.id]);
      return res.json({ log: rows.map((r) => ({ action: r.action, note: r.note || '', by: r.by_name || '', role: r.by_role || '', at: r.at })) });
    } catch (e) { return fail(res, e, 'log'); }
  });

  /* ---- "this is not an issue" (hides a child from the watch list for a while; recorded) ---- */
  app.post('/api/learning-support/dismiss', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return;
      const b = req.body || {}, studentId = clip(b.studentId, 191), subject = clip(b.subject, 20) || '*', reason = clip(b.reason, 300), daysN = Math.min(120, Math.max(7, Math.round(num(b.days, 30))));
      if (reason.length < 8) return res.status(400).json({ error: 'Please say why this child does not need support (a few words).' });
      if (subject !== '*' && !FOCUS.some((f) => f.subject === subject)) return res.status(400).json({ error: 'Please choose a subject.' });
      const st = (await sql.query(`SELECT id, class_name, section, first_name, last_name FROM students WHERE id = $1`, [studentId]))[0];
      if (!st || !inScope(c, st)) return res.status(403).json({ error: 'You can do this only for the children you teach.' });
      const until = addDays(today(), daysN);
      await sql`INSERT INTO ls_dismiss (student_id, subject, until, reason, by_name) VALUES (${studentId}, ${subject}, ${until}, ${reason}, ${c.name}) ON DUPLICATE KEY UPDATE until = VALUES(until), reason = VALUES(reason), by_name = VALUES(by_name), at = CURRENT_TIMESTAMP`;
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-dismiss', studentId, `${nameOf(st)} hidden from the watch list until ${until}: ${reason}`, req.ip);
      return res.json({ ok: true, until });
    } catch (e) { return fail(res, e, 'dismiss'); }
  });

  /* ---- groups and the one-tap session ---- */
  app.post('/api/learning-support/groups', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return;
      const b = req.body || {}, name = clip(b.name, 80), subject = clip(b.subject, 20), skill = clip(b.skill, 20), tier = Math.round(num(b.tier, 2));
      if (name.length < 3) return res.status(400).json({ error: 'Please name the group (for example "Class 3 Reading A").' });
      if (!validFocus(subject, skill)) return res.status(400).json({ error: 'Please choose the subject' + (subject === 'English' ? ' and skill.' : '.') });
      if (![2, 3].includes(tier)) return res.status(400).json({ error: 'Tier must be 2 or 3.' });
      let ownerId = c.mgr ? clip(b.ownerStaffId, 191) : c.staffId, ownerName = c.mgr ? '' : c.name;
      if (c.mgr && ownerId) { const s = (await sql.query(`SELECT first_name, last_name FROM staff WHERE id = $1`, [ownerId]))[0]; if (!s) return res.status(400).json({ error: 'Could not find that teacher.' }); ownerName = staffName(s); }
      if (!ownerId) return res.status(400).json({ error: 'Please choose the teacher who takes this group.' });
      const id = 'lg_' + rnd(8);
      await sql`INSERT INTO ls_groups (id, name, subject, skill, tier, owner_staff_id, owner_name, days, slot, created_by) VALUES (${id}, ${name}, ${subject}, ${skill}, ${tier}, ${ownerId}, ${ownerName}, ${clip(b.days, 40)}, ${clip(b.slot, 60)}, ${c.name})`;
      return res.json({ id });
    } catch (e) { return fail(res, e, 'group create'); }
  });
  app.put('/api/learning-support/groups/:id', async (req, res) => {
    try { const c = await ctx(req, res, 'edit'); if (!c) return;
      const g = (await sql.query(`SELECT * FROM ls_groups WHERE id = $1`, [req.params.id]))[0]; if (!g) return res.status(404).json({ error: 'Group not found.' });
      if (!c.mgr && g.owner_staff_id !== c.staffId) return res.status(403).json({ error: 'Only the teacher who takes this group, or the Principal, can change it.' });
      const b = req.body || {}; const name = b.name != null ? clip(b.name, 80) : g.name; if (name.length < 3) return res.status(400).json({ error: 'Please name the group.' });
      if (b.active === false || b.active === 0) { const m = await sql.query(`SELECT id FROM ls_cases WHERE group_id = $1 AND status = 'active' LIMIT 1`, [g.id]); if (m.length) return res.status(409).json({ error: 'Move the children out of this group first.' }); }
      await sql`UPDATE ls_groups SET name = ${name}, days = ${b.days != null ? clip(b.days, 40) : g.days}, slot = ${b.slot != null ? clip(b.slot, 60) : g.slot}, active = ${b.active === false || b.active === 0 ? 0 : 1} WHERE id = ${g.id}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'group edit'); }
  });
  app.post('/api/learning-support/groups/:id/members', async (req, res) => {
    try { const c = await ctx(req, res, 'edit'); if (!c) return;
      const g = (await sql.query(`SELECT * FROM ls_groups WHERE id = $1 AND active = 1`, [req.params.id]))[0]; if (!g) return res.status(404).json({ error: 'Group not found.' });
      if (!c.mgr && g.owner_staff_id !== c.staffId) return res.status(403).json({ error: 'Only the teacher who takes this group, or the Principal, can change it.' });
      const add = Array.isArray(req.body && req.body.add) ? req.body.add : [], remove = Array.isArray(req.body && req.body.remove) ? req.body.remove : [];
      const ids = [...new Set(add.concat(remove).map((x) => clip(x, 191)).filter(Boolean))]; if (!ids.length) return res.status(400).json({ error: 'Nothing to change.' });
      const rows = await sql.query(`SELECT * FROM ls_cases WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(',')})`, ids);
      if (rows.length !== ids.length) return res.status(404).json({ error: 'A plan in this list was not found.' });
      const inGroup = (await sql.query(`SELECT COUNT(*) AS n FROM ls_cases WHERE group_id = $1 AND status = 'active'`, [g.id]))[0];
      const addRows = rows.filter((r) => add.includes(r.id)), remRows = rows.filter((r) => remove.includes(r.id));
      for (const r of addRows) { if (r.status !== 'active') return res.status(409).json({ error: 'Only active plans can join a group.' });
        if (r.subject !== g.subject || (r.skill || '') !== (g.skill || '')) return res.status(409).json({ error: 'A child in this list has a plan for a different subject or skill than this group.' });
        if (Number(r.tier) !== Number(g.tier) && Number(g.tier) === 2) return res.status(409).json({ error: 'Tier 3 children get one-to-one time, not a Tier 2 group.' }); }
      if (Number(inGroup.n) + addRows.filter((r) => r.group_id !== g.id).length - remRows.filter((r) => r.group_id === g.id).length > c.settings.groupMax) return res.status(409).json({ error: `A group can have at most ${c.settings.groupMax} children.` });
      for (const r of addRows) await sql`UPDATE ls_cases SET group_id = ${g.id}, updated_at = CURRENT_TIMESTAMP WHERE id = ${r.id}`;
      for (const r of remRows) if (r.group_id === g.id) await sql`UPDATE ls_cases SET group_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ${r.id}`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'group members'); }
  });
  app.post('/api/learning-support/groups/:id/session', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return;
      const g = (await sql.query(`SELECT * FROM ls_groups WHERE id = $1 AND active = 1`, [req.params.id]))[0]; if (!g) return res.status(404).json({ error: 'Group not found.' });
      if (!c.mgr && g.owner_staff_id !== c.staffId) return res.status(403).json({ error: 'Only the teacher who takes this group, or the Principal, can record its sessions.' });
      const members = await sql.query(`SELECT id FROM ls_cases WHERE group_id = $1 AND status = 'active'`, [g.id]);
      const r = checkSessionWrite(req.body, new Set(members.map((m) => m.id)), today()); if (r.error) return res.status(400).json({ error: r.error });
      for (const x of r.v.rows) {
        await sql`INSERT INTO ls_checkins (id, case_id, sess_date, present, progress, note, topic, by_name, by_staff_id) VALUES (${'ck_' + rnd(8)}, ${x.caseId}, ${r.v.date}, ${x.present}, ${x.progress}, ${x.note}, ${r.v.topic}, ${c.name}, ${c.staffId})
          ON DUPLICATE KEY UPDATE present = VALUES(present), progress = VALUES(progress), note = VALUES(note), topic = VALUES(topic), by_name = VALUES(by_name), by_staff_id = VALUES(by_staff_id)`;
      }
      return res.json({ saved: r.v.rows.length, date: r.v.date });
    } catch (e) { return fail(res, e, 'session'); }
  });
  /* a single child's session note (Tier 3 one-to-one, or a missed roll call) */
  app.post('/api/learning-support/cases/:id/checkin', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return; const f = await loadCase(c, req, res); if (!f) return;
      if (f.row.status !== 'active') return res.status(409).json({ error: 'Only an active plan can have session notes.' });
      const r = checkSessionWrite({ date: req.body && req.body.date, topic: req.body && req.body.topic, rows: [{ caseId: f.row.id, present: req.body && req.body.present, progress: req.body && req.body.progress, note: req.body && req.body.note }] }, new Set([f.row.id]), today());
      if (r.error) return res.status(400).json({ error: r.error });
      const x = r.v.rows[0];
      await sql`INSERT INTO ls_checkins (id, case_id, sess_date, present, progress, note, topic, by_name, by_staff_id) VALUES (${'ck_' + rnd(8)}, ${x.caseId}, ${r.v.date}, ${x.present}, ${x.progress}, ${x.note}, ${r.v.topic}, ${c.name}, ${c.staffId})
        ON DUPLICATE KEY UPDATE present = VALUES(present), progress = VALUES(progress), note = VALUES(note), topic = VALUES(topic), by_name = VALUES(by_name), by_staff_id = VALUES(by_staff_id)`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'checkin'); }
  });

  /* ---- a planned test result (start / weekly / mid-point / final) ---- */
  app.post('/api/learning-support/cases/:id/test', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return; const f = await loadCase(c, req, res); if (!f) return;
      if (f.row.status !== 'active') return res.status(409).json({ error: 'Only an active plan can have tests.' });
      const weeks = Math.min(12, Math.max(1, Math.round((dayNo(f.row.review_on) - dayNo(f.row.start_date)) / 7)));
      const r = checkTestWrite(req.body || {}, today(), weeks); if (r.error) return res.status(400).json({ error: r.error });
      const v = r.v;
      await sql`INSERT INTO ls_tests (id, case_id, kind, week_no, score, total, taken_on, note, by_name, by_staff_id) VALUES (${'ts_' + rnd(8)}, ${f.row.id}, ${v.kind}, ${v.week}, ${v.score}, ${v.total}, ${v.date}, ${v.note}, ${c.name}, ${c.staffId})
        ON DUPLICATE KEY UPDATE score = VALUES(score), total = VALUES(total), taken_on = VALUES(taken_on), note = VALUES(note), by_name = VALUES(by_name), by_staff_id = VALUES(by_staff_id)`;
      const level = v.kind === 'baseline' ? Number(f.row.baseline_level) || 2 : Number(f.row.target_level) || (Number(f.row.baseline_level) || 1) + 1;
      const decision = testDecision(v.kind, v.score, v.total, level);
      await logCase(req, c.role, f.row.id, 'test', `${TEST_LABEL[v.kind]} (week ${v.week}): ${v.score} of ${v.total}`);
      return res.json({ ok: true, decision });
    } catch (e) { return fail(res, e, 'test'); }
  });

  /* ---- the teacher's own card (My Day) ---- */
  app.get('/api/learning-support/mine', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
      if (!addonOn(ADDON.id)) return res.json({ on: false });
      const c = await ctx(req, res, 'view', { allowOff: true }); if (!c) return;
      if (!c.settings.enabled || !c.staffId) return res.json({ on: false });
      const t = today(), S = c.settings;
      const mine = (await casesWithData({ ...c, mgr: false, scope: new Set() }, S, t, ['active'])).filter((x) => x.ownerStaffId === c.staffId);
      const groups = await sql.query(`SELECT * FROM ls_groups WHERE active = 1 AND owner_staff_id = $1`, [c.staffId]);
      const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(t + 'T12:00:00Z').getUTCDay()];
      const todayGroups = groups.filter((g) => String(g.days || '').toLowerCase().includes(dow.toLowerCase())).map((g) => ({ id: g.id, name: g.name, slot: g.slot || '', children: mine.filter((x) => x.groupId === g.id).length, done: mine.filter((x) => x.groupId === g.id).every((x) => x.checkins.some((k) => k.date === t)) }));
      const students = await loadStudents(c), watch = await watchFor(c, S, t, students);
      const prog = await programme(c, S, t, mine, watch, students, groups);
      return res.json({ on: true, goals: prog.goals[0] || null, open: prog.goals[0] ? prog.goals[0].open : 0, blocking: !!(prog.goals[0] && prog.goals[0].blocking), active: mine.length, todayGroups, overdue: mine.filter((x) => x.follow.escalate).map((x) => ({ id: x.id, name: x.name, className: x.className, subject: x.subject, quietDays: x.follow.quietDays })),
        reviewsDue: mine.filter((x) => x.follow.reviewDue).map((x) => ({ id: x.id, name: x.name, className: x.className, subject: x.subject, reviewOn: x.reviewOn })), noGroup: mine.filter((x) => !x.groupId && x.tier === 2).length });
    } catch (e) { return fail(res, e, 'mine'); }
  });


  /* ---- parents: one small, safe card per child (only when the Admin has switched the parent card ON) ---- */
  app.get('/api/learning-support/parent', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
      if (req.authUser.role !== 'Parent') return res.status(403).json({ error: 'This is for parents.' });
      if (!addonOn(ADDON.id) || typeof d.myStudents !== 'function') return res.json({ items: [] });
      await ensure(); const S = await readSettings();
      if (!S.enabled || !S.parentVisible) return res.json({ items: [] });
      const kids = await d.myStudents(req); if (!kids.length) return res.json({ items: [] });
      const ids = kids.map((k) => k.id), ph = ids.map((_, i) => `$${i + 1}`).join(',');
      const rows = await sql.query(`SELECT * FROM ls_cases WHERE student_id IN (${ph}) AND status IN ('active', 'exited') AND student_id IS NOT NULL ORDER BY created_at DESC`, ids);
      const out = [];
      for (const r of rows) {
        const chk = await sql.query(`SELECT sess_date, present, progress FROM ls_checkins WHERE case_id = $1 ORDER BY sess_date DESC`, [r.id]);
        const grp = r.group_id ? (await sql.query(`SELECT days, slot FROM ls_groups WHERE id = $1`, [r.group_id]))[0] : null;
        const v = parentView({ status: r.status, subject: r.subject, skill: r.skill, ownerName: r.owner_name, parentTold: !!Number(r.parent_told), parentNote: r.parent_note,
          checkins: chk.map((x) => ({ present: !!Number(x.present), progress: x.progress || '' })), groupWhen: grp ? [grp.days, grp.slot].filter(Boolean).join(' · ') : '' });
        if (v) out.push({ childName: (kids.find((k) => k.id === r.student_id) || {}).name || '', ...v });
      }
      return res.json({ items: out });
    } catch (e) { return fail(res, e, 'parent card'); }
  });

  /* ---- Principal's dashboard ---- */
  app.get('/api/learning-support/dashboard', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      if (!c.mgr && !can(c.role, c.ov, 'approve')) return res.status(403).json({ error: 'The dashboard is for the Principal and Admin.' });
      const t = today(), S = c.settings;
      const all = await casesWithData({ ...c, mgr: true, scope: null }, S, t, ['watch', 'active', 'paused', 'exited', 'closed']);
      const chBy = {}; all.forEach((x) => { chBy[x.id] = x.checkins.map((k) => ({ date: k.date, present: k.present, progress: k.progress })); });
      const staff = await staffList(); const nm = (id) => (staff.find((s) => s.id === id) || {}).name || '';
      const stats = dashboardStats(all.filter((x) => !x.studentLeft).map((x) => ({ ...x, ownerStaffId: x.ownerStaffId, ownerName: x.ownerName })), chBy, t, S, nm);
      const students = await loadStudents({ ...c, mgr: true, scope: null });
      const watch = await watchFor({ ...c, mgr: true, scope: null }, S, t, students);
      const byId = new Map(all.map((x) => [x.id, x]));
      const detail = (arr) => arr.map((a) => { const x = byId.get(a.caseId); return x ? { id: x.id, name: x.name, className: x.className, section: x.section, subject: x.subject, ownerName: x.ownerName, quietDays: a.quietDays || x.follow.quietDays } : null; }).filter(Boolean);
      const bands = {}; watch.forEach((w) => { bands[w.band] = (bands[w.band] || 0) + 1; });
      const groupsAll = await sql.query(`SELECT * FROM ls_groups WHERE active = 1`, []);
      const prog = await programme({ ...c, mgr: true, scope: null }, S, t, all, watch, students, groupsAll);
      return res.json({ goals: prog.goals, advice: prog.advice, stats, overdue: detail(stats.overdueToPrincipal), reviewsDue: detail(stats.reviewsDue), notResponding: detail(stats.notResponding),
        watchTotal: watch.length, watchNoPlan: watch.filter((w) => !w.hasCase).length, watchHigh: watch.filter((w) => w.severity === 'high' && !w.hasCase).length, watchByBand: bands, studentsTotal: students.length });
    } catch (e) { return fail(res, e, 'dashboard'); }
  });
  /* =========================================================================================================
     STANDARD LEVEL TEST — locked question bank (Admin / Principal) and a fresh paper for each child (teacher)
     ========================================================================================================= */
  const parseJ = (v, dflt) => { try { return typeof v === 'string' ? JSON.parse(v) : (v == null ? dflt : v); } catch (_) { return dflt; } };
  const qOut = (r, key) => ({ id: r.id, className: r.class_name, subject: r.subject, skill: r.skill || '', level: Number(r.level), text: r.qtext, options: parseJ(r.options, []), ...(key ? { correct: Number(r.correct) } : {}), topic: r.topic || '', status: r.status, createdBy: r.created_by || '', approvedBy: r.approved_by || '' });
  const stdOn = (c, res) => { if (!c.settings.standardTest) { res.status(409).json({ error: 'The standard level test is switched off. The Admin can switch it on in Learning Support → Settings.', stdOff: true }); return false; } return true; };
  const mgrOnly = (c, res, action) => { if (!c.mgr || !can(c.role, c.ov, action)) { res.status(403).json({ error: 'Only the Admin or Principal can do this.' }); return false; } return true; };
  const approvedPool = async (className, subject, skill) => (await sql.query(`SELECT * FROM ls_qbank WHERE class_name = $1 AND subject = $2 AND skill = $3 AND status = 'approved'`, [className, subject, skill || ''])).map((r) => qOut(r, true));
  const readyFor = async (className, subject, skill) => {
    if (ST.NOT_TESTABLE_SKILLS.includes(skill || '')) return { ready: false, counts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, short: [1, 2, 3, 4, 5] };
    const counts = ST.countByLevel(await approvedPool(className, subject, skill)); return { counts, ...ST.bankReady(counts) };
  };
  const paperOut = (t, bank) => {
    const items = parseJ(t.paper, []), ans = parseJ(t.answers, {});
    return items.map((it, i) => { const q = bank.get(it.q); return { qid: it.q, n: i + 1, text: q ? q.text : '(question removed)', options: it.o.map((oi) => (q ? q.options[oi] : '')), answered: ans[it.q] === undefined ? null : ans[it.q] }; });
  };
  const bankFor = async (ids) => { if (!ids.length) return new Map(); const rows = await sql.query(`SELECT * FROM ls_qbank WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(',')})`, ids); return new Map(rows.map((r) => [r.id, qOut(r, true)])); };
  const resultOut = (t) => ({ id: t.id, level: t.level == null ? null : Number(t.level), right: t.right_count == null ? null : Number(t.right_count), total: t.total == null ? null : Number(t.total), perLevel: parseJ(t.per_level, null), status: t.status });

  /* is a bank ready for this class + subject + skill? (any signed-in staff who may view) */
  app.get('/api/learning-support/tests/ready', async (req, res) => {
    try { const c = await ctx(req, res, 'view'); if (!c) return;
      const q = req.query || {}, className = clip(q.className, 60), subject = clip(q.subject, 20), skill = clip(q.skill, 20);
      if (!c.settings.standardTest || !className || !validFocus(subject, skill)) return res.json({ ready: false, on: !!c.settings.standardTest });
      const r = await readyFor(className, subject, skill); return res.json({ on: true, ready: r.ready, short: r.short });
    } catch (e) { return fail(res, e, 'tests ready'); }
  });

  /* ---- the question bank (Admin / Principal only; the answer key never reaches a teacher) ---- */
  app.get('/api/learning-support/qbank', async (req, res) => {
    try { const c = await ctx(req, res, 'view', { allowOff: true }); if (!c) return; if (!mgrOnly(c, res, 'view')) return;
      const q = req.query || {}, className = clip(q.className, 60), subject = clip(q.subject, 20), skill = clip(q.skill, 20), status = clip(q.status, 10);
      const all = await sql.query(`SELECT class_name, subject, skill, level, status, COUNT(*) AS n FROM ls_qbank WHERE status IN ('approved','draft') GROUP BY class_name, subject, skill, level, status`, []);
      const cov = new Map();
      all.forEach((r) => { const k = [r.class_name, r.subject, r.skill || ''].join('|'); if (!cov.has(k)) cov.set(k, { className: r.class_name, subject: r.subject, skill: r.skill || '', approved: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, draft: 0 }); const x = cov.get(k); if (r.status === 'approved') x.approved[Number(r.level)] = Number(r.n); else x.draft += Number(r.n); });
      const coverage = [...cov.values()].map((x) => ({ ...x, ...ST.bankReady(x.approved) })).sort((a, b) => String(a.className).localeCompare(String(b.className), undefined, { numeric: true }) || a.subject.localeCompare(b.subject));
      let list = [];
      if (className && subject) list = (await sql.query(`SELECT * FROM ls_qbank WHERE class_name = $1 AND subject = $2 AND skill = $3 AND status IN ('approved','draft'${status === 'retired' ? ",'retired'" : ''}) ORDER BY level, created_at LIMIT 500`, [className, subject, skill])).map((r) => qOut(r, true));
      const classes = (await sql.query(`SELECT DISTINCT class_name FROM students WHERE ${ACTIVE_STU} ORDER BY class_name`, [])).map((r) => r.class_name).filter(Boolean);
      return res.json({ coverage, list, classes, rules: { perLevel: ST.PER_LEVEL, minPool: ST.MIN_POOL_PER_LEVEL } });
    } catch (e) { return fail(res, e, 'qbank'); }
  });
  app.post('/api/learning-support/qbank', async (req, res) => {
    try { const c = await ctx(req, res, 'create', { allowOff: true }); if (!c) return; if (!mgrOnly(c, res, 'create')) return;
      const b = req.body || {}; let rows = [], errors = [];
      if (b.bulk) { const r = ST.parseBulk(b.bulk, { className: b.className, subject: b.subject, skill: b.skill }); rows = r.rows; errors = r.errors; }
      else { const r = ST.normalizeQuestion(b); if (r.error) return res.status(400).json({ error: r.error }); rows = [r.v]; }
      if (!rows.length) return res.status(400).json({ error: errors.length ? `Nothing saved. Line ${errors[0].line}: ${errors[0].error}` : 'Nothing to save.', errors });
      if (rows.length > 300) return res.status(400).json({ error: 'Add up to 300 questions at a time.' });
      for (const v of rows) { if (!validFocus(v.subject, v.skill)) return res.status(400).json({ error: 'Please choose a valid subject and skill.' });
        await sql`INSERT INTO ls_qbank (id, class_name, subject, skill, level, qtext, options, correct, topic, status, created_by) VALUES (${'qb_' + rnd(8)}, ${v.className}, ${v.subject}, ${v.skill}, ${v.level}, ${v.text}, ${JSON.stringify(v.options)}, ${v.correct}, ${v.topic}, ${'draft'}, ${c.name})`; }
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-qbank', null, `${rows.length} test question${rows.length === 1 ? '' : 's'} added as draft`, req.ip);
      return res.json({ saved: rows.length, errors });
    } catch (e) { return fail(res, e, 'qbank add'); }
  });
  app.put('/api/learning-support/qbank/:id', async (req, res) => {
    try { const c = await ctx(req, res, 'edit', { allowOff: true }); if (!c) return; if (!mgrOnly(c, res, 'edit')) return; if (!noImp(req, res)) return;
      const [row] = await sql.query(`SELECT * FROM ls_qbank WHERE id = $1`, [clip(req.params.id, 40)]); if (!row) return res.status(404).json({ error: 'Question not found.' });
      const r = ST.normalizeQuestion({ className: row.class_name, subject: row.subject, skill: row.skill, ...(req.body || {}) }); if (r.error) return res.status(400).json({ error: r.error });
      const v = r.v;   // an edited question goes back to draft and must be approved again
      await sql`UPDATE ls_qbank SET level = ${v.level}, qtext = ${v.text}, options = ${JSON.stringify(v.options)}, correct = ${v.correct}, topic = ${v.topic}, status = ${'draft'}, approved_by = ${null} WHERE id = ${row.id}`;
      await auditNote(req.authUser.name, c.role, 'PUT', 'learning-support-qbank', null, 'A test question was edited (back to draft)', req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'qbank edit'); }
  });
  app.post('/api/learning-support/qbank/:id/:action', async (req, res) => {
    try { const act = req.params.action; if (!['approve', 'retire'].includes(act)) return res.status(404).json({ error: 'Not found.' });
      const c = await ctx(req, res, 'approve', { allowOff: true }); if (!c) return; if (!mgrOnly(c, res, 'approve')) return; if (!noImp(req, res)) return;
      const ids = act === 'approve' && Array.isArray(req.body && req.body.ids) ? req.body.ids.slice(0, 300).map((x) => clip(x, 40)) : [clip(req.params.id, 40)];
      let n = 0;
      for (const id of ids) { const [row] = await sql.query(`SELECT id, status FROM ls_qbank WHERE id = $1`, [id]); if (!row || row.status === 'retired') continue;
        if (act === 'approve') { if (row.status === 'draft') { await sql`UPDATE ls_qbank SET status = ${'approved'}, approved_by = ${c.name} WHERE id = ${id}`; n++; } }
        else { await sql`UPDATE ls_qbank SET status = ${'retired'} WHERE id = ${id}`; n++; } }
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-qbank', null, `${n} test question${n === 1 ? '' : 's'} ${act === 'approve' ? 'approved' : 'retired'}`, req.ip);
      return res.json({ done: n });
    } catch (e) { return fail(res, e, 'qbank action'); }
  });

  /* ---- start (or resume) a test for ONE child ---- */
  app.post('/api/learning-support/tests/start', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return; if (!stdOn(c, res)) return; if (!noImp(req, res)) return;
      const b = req.body || {}, studentId = clip(b.studentId, 191), subject = clip(b.subject, 20), skill = clip(b.skill, 20);
      if (!studentId || !validFocus(subject, skill)) return res.status(400).json({ error: 'Please choose the child and the subject.' });
      const [st] = await sql.query(`SELECT id, class_name, section FROM students WHERE id = $1 AND ${ACTIVE_STU}`, [studentId]);
      if (!st || !inScope(c, st)) return res.status(403).json({ error: 'You can test only the children you teach.' });
      const open = (await sql.query(`SELECT * FROM ls_stdtests WHERE student_id = $1 AND subject = $2 AND skill = $3 AND status = 'open' ORDER BY started_at DESC LIMIT 1`, [studentId, subject, skill]))[0];
      if (open) { if (open.by_staff_id && c.staffId && open.by_staff_id !== c.staffId && !c.mgr) return res.status(409).json({ error: `${open.by_name || 'Another teacher'} has already started this child's test.` });
        const bank = await bankFor(parseJ(open.paper, []).map((x) => x.q)); return res.json({ test: { id: open.id, resumed: true, items: paperOut(open, bank) } }); }
      const pool = await approvedPool(st.class_name, subject, skill), rd = ST.bankReady(ST.countByLevel(pool));
      if (!rd.ready) return res.status(409).json({ error: `There is no approved question bank for ${st.class_name} ${subject}${skill ? ' ' + skill : ''} yet. Record the level as before, or ask the Principal.`, noBank: true });
      const seen = new Set(); (await sql.query(`SELECT paper FROM ls_stdtests WHERE student_id = $1 AND subject = $2 AND skill = $3 AND status <> 'void'`, [studentId, subject, skill])).forEach((r) => parseJ(r.paper, []).forEach((x) => seen.add(x.q)));
      const paper = ST.drawPaper(pool, seen, () => crypto.randomInt(0, 1e9) / 1e9); if (paper.error) return res.status(409).json({ error: paper.error });
      const id = 'st_' + rnd(8);
      await sql`INSERT INTO ls_stdtests (id, student_id, class_name, section, subject, skill, paper, answers, status, by_name, by_staff_id, started_ms) VALUES (${id}, ${studentId}, ${st.class_name}, ${st.section || ''}, ${subject}, ${skill}, ${JSON.stringify(paper.items)}, ${'{}'}, ${'open'}, ${c.name}, ${c.staffId || ''}, ${Date.now()})`;
      const bank = new Map(pool.map((q) => [q.id, q]));
      return res.json({ test: { id, resumed: false, items: paperOut({ paper: JSON.stringify(paper.items), answers: '{}' }, bank) } });
    } catch (e) { return fail(res, e, 'tests start'); }
  });
  /* ---- lock one answer: the option the CHILD chose (it cannot be changed afterwards) ---- */
  app.post('/api/learning-support/tests/:id/answer', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return; if (!stdOn(c, res)) return; if (!noImp(req, res)) return;
      const [t] = await sql.query(`SELECT * FROM ls_stdtests WHERE id = $1`, [clip(req.params.id, 40)]); if (!t) return res.status(404).json({ error: 'Test not found.' });
      if (t.status !== 'open') return res.status(409).json({ error: 'This test is already finished and locked.' });
      if (!c.mgr && t.by_staff_id !== (c.staffId || '')) return res.status(403).json({ error: 'This test belongs to another teacher.' });
      const qid = clip(req.body && req.body.qid, 40), pos = Math.round(Number(req.body && req.body.shown));
      const item = parseJ(t.paper, []).find((x) => x.q === qid); if (!item) return res.status(400).json({ error: 'That question is not in this paper.' });
      if (!(pos >= 0 && pos < item.o.length)) return res.status(400).json({ error: 'Please tap one of the options.' });
      const ans = parseJ(t.answers, {}); if (ans[qid] !== undefined) return res.status(409).json({ error: 'This answer is already locked and cannot be changed.' });
      ans[qid] = pos;
      await sql.query(`UPDATE ls_stdtests SET answers = $1 WHERE id = $2 AND status = 'open' AND (answers = $3 OR answers IS NULL)`, [JSON.stringify(ans), t.id, t.answers || '{}']);
      const [after] = await sql.query(`SELECT answers FROM ls_stdtests WHERE id = $1`, [t.id]);   // two taps at once: only the one that really landed counts
      if (!after || parseJ(after.answers, {})[qid] !== pos) return res.status(409).json({ error: 'That answer was just saved. Please reload the test.' });
      return res.json({ ok: true, answered: Object.keys(ans).length });
    } catch (e) { return fail(res, e, 'tests answer'); }
  });
  /* ---- finish: the ERP marks it, works out the level and saves it ---- */
  app.post('/api/learning-support/tests/:id/finish', async (req, res) => {
    try { const c = await ctx(req, res, 'create'); if (!c) return; if (!stdOn(c, res)) return; if (!noImp(req, res)) return;
      const [t] = await sql.query(`SELECT * FROM ls_stdtests WHERE id = $1`, [clip(req.params.id, 40)]); if (!t) return res.status(404).json({ error: 'Test not found.' });
      if (t.status !== 'open') return res.status(409).json({ error: 'This test is already finished and locked.' });
      if (!c.mgr && t.by_staff_id !== (c.staffId || '')) return res.status(403).json({ error: 'This test belongs to another teacher.' });
      const items = parseJ(t.paper, []), ans = parseJ(t.answers, {});
      if (items.some((x) => ans[x.q] === undefined)) return res.status(409).json({ error: 'Please record the child\'s answer to every question first.' });
      const bank = await bankFor(items.map((x) => x.q)), sc = ST.scorePaper(items, ans, bank);
      const secs = t.started_ms ? Math.max(0, Math.round((Date.now() - Number(t.started_ms)) / 1000)) : null;
      const prev = (await sql.query(`SELECT level FROM ls_levels WHERE student_id = $1 AND subject = $2 AND skill = $3 ORDER BY assessed_on DESC, created_at DESC LIMIT 1`, [t.student_id, t.subject, t.skill || '']))[0];
      const flags = ST.testFlags({ secs, total: sc.total, answersShown: ans, prevLevel: prev ? Number(prev.level) : null, level: sc.level });
      const lvId = 'lv_' + rnd(8);
      await sql`INSERT INTO ls_levels (id, student_id, subject, skill, level, assessed_on, note, by_name, by_staff_id) VALUES (${lvId}, ${t.student_id}, ${t.subject}, ${t.skill || ''}, ${sc.level}, ${today()}, ${`Standard test: ${sc.right} of ${sc.total} right`}, ${c.name}, ${c.staffId || ''})`;
      await sql.query(`UPDATE ls_stdtests SET status = 'done', right_count = $1, total = $2, level = $3, per_level = $4, flags = $5, secs = $6, level_row_id = $7, finished_at = CURRENT_TIMESTAMP WHERE id = $8 AND status = 'open'`, [sc.right, sc.total, sc.level, JSON.stringify(sc.per), flags.join('; '), secs, lvId, t.id]);
      const [fin] = await sql.query(`SELECT level_row_id FROM ls_stdtests WHERE id = $1`, [t.id]);
      if (!fin || fin.level_row_id !== lvId) { await sql`DELETE FROM ls_levels WHERE id = ${lvId}`; return res.status(409).json({ error: 'This test was just finished.' }); }
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-test', null, `Standard test finished: level ${sc.level} (${sc.right}/${sc.total})${flags.length ? ' — ' + flags.join('; ') : ''}`, req.ip);
      return res.json({ result: { id: t.id, level: sc.level, right: sc.right, total: sc.total, perLevel: sc.per, flags: c.mgr ? flags : [] } });
    } catch (e) { return fail(res, e, 'tests finish'); }
  });
  /* ---- Admin / Principal only: cancel a finished test (with a written reason); its level is removed and a new paper can be given ---- */
  app.post('/api/learning-support/tests/:id/void', async (req, res) => {
    try { const c = await ctx(req, res, 'approve'); if (!c) return; if (!mgrOnly(c, res, 'approve')) return; if (!noImp(req, res)) return;
      const reason = clip(req.body && req.body.reason, 300); if (reason.length < 8) return res.status(400).json({ error: 'Please write the reason (at least a few words).' });
      const [t] = await sql.query(`SELECT * FROM ls_stdtests WHERE id = $1`, [clip(req.params.id, 40)]); if (!t) return res.status(404).json({ error: 'Test not found.' });
      if (t.status === 'void') return res.status(409).json({ error: 'This test is already cancelled.' });
      await sql`UPDATE ls_stdtests SET status = ${'void'}, void_reason = ${reason}, void_by = ${c.name} WHERE id = ${t.id}`;
      if (t.level_row_id) await sql`DELETE FROM ls_levels WHERE id = ${t.level_row_id}`;
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-test', null, `Standard test cancelled (${reason})`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'tests void'); }
  });
  /* ---- Admin / Principal: recent tests, warnings, and whole classes with identical scores ---- */
  app.get('/api/learning-support/tests/review', async (req, res) => {
    try { const c = await ctx(req, res, 'view', { allowOff: true }); if (!c) return; if (!mgrOnly(c, res, 'view')) return;
      const rows = await sql.query(`SELECT t.*, s.first_name, s.last_name FROM ls_stdtests t LEFT JOIN students s ON s.id = t.student_id WHERE t.status IN ('done','void') ORDER BY t.started_at DESC LIMIT 150`, []);
      const tests = rows.map((t) => ({ id: t.id, child: ((t.last_name || '') + ' ' + (t.first_name || '')).trim(), className: t.class_name, section: t.section || '', subject: t.subject, skill: t.skill || '', level: t.level == null ? null : Number(t.level), right: t.right_count == null ? null : Number(t.right_count), total: t.total == null ? null : Number(t.total), flags: t.flags ? String(t.flags).split('; ') : [], by: t.by_name || '', byStaffId: t.by_staff_id || '', status: t.status, secs: t.secs == null ? null : Number(t.secs), at: t.finished_at || t.started_at, voidReason: t.void_reason || '' }));
      const recent = tests.filter((t) => t.status === 'done' && String(t.at) >= addDays(today(), -14));
      return res.json({ tests, identical: ST.identicalScores(recent) });
    } catch (e) { return fail(res, e, 'tests review'); }
  });

  /* ---- Question Review (teachers check the draft questions once; own file, own switch) ---- */
  QR.installReviewRoutes(app, { sql, ctx, fail, rnd, auditNote, noImp, ST, validFocus, qOut, readSettings, focusSubjectOf });

}
