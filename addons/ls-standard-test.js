// Learning Support — standard level test (pure rules, no database).
// A teacher tests ONE child at a time. The ERP draws a fresh paper from a locked question bank (2 questions for each of the
// 5 levels), shows the options in a shuffled order, the teacher taps the option the CHILD chose, and the ERP marks it and works
// out the level. The teacher never sees the answer key and cannot change an answer once it is locked.
//   Run the checks: node tests/ls-standard-test.test.mjs

export const LEVELS = [1, 2, 3, 4, 5];
export const PER_LEVEL = 2;           // questions asked at each level
export const MIN_POOL_PER_LEVEL = 4;  // fewer than this approved questions at a level = the bank is not ready for that class + subject
export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
/** Skills that cannot be marked by tapping an option (they use the teacher's 1–5 rubric instead). */
export const NOT_TESTABLE_SKILLS = ['Listening', 'Speaking'];

const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

/* ---------- questions ---------- */
/** Check one question typed by the Admin / Principal. Returns { v } or { error }. */
export function normalizeQuestion(b) {
  const className = clip(b && b.className, 60), subject = clip(b && b.subject, 20), skill = clip(b && b.skill, 20);
  const level = Math.round(Number(b && b.level));
  const text = clip(b && b.text, 600), topic = clip(b && b.topic, 160);
  const options = (Array.isArray(b && b.options) ? b.options : []).map((x) => clip(x, 200));
  const correct = Math.round(Number(b && b.correct));
  if (!className) return { error: 'Please choose the class.' };
  if (!subject) return { error: 'Please choose the subject.' };
  if (NOT_TESTABLE_SKILLS.includes(skill)) return { error: `${skill} cannot be tested with tick-the-option questions.` };
  if (!(level >= 1 && level <= 5)) return { error: 'The level must be 1 to 5.' };
  if (text.length < 5) return { error: 'The question is too short.' };
  if (options.length < 3 || options.length > 4 || options.some((x) => !x)) return { error: 'Give 3 or 4 answer options, none of them empty.' };
  if (new Set(options.map((x) => x.toLowerCase())).size !== options.length) return { error: 'Two options are the same.' };
  if (!(correct >= 0 && correct < options.length)) return { error: 'Please mark which option is correct.' };
  if (!topic) return { error: 'Please name the chapter or learning outcome this question tests.' };
  return { v: { className, subject, skill, level, text, options, correct, topic } };
}

/**
 * Many questions pasted at once. One question per line, parts separated by "|":
 *   level | question | option A | option B | option C | option D | correct letter | chapter / outcome
 * (an option D may be left out for a 3-option question). Returns { rows:[normalised], errors:[{line,error}] }.
 */
export function parseBulk(text, defaults) {
  const rows = [], errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(); if (!line || line.startsWith('#')) return;
    const p = line.split('|').map((x) => x.trim());
    if (p.length < 7) { errors.push({ line: i + 1, error: 'Needs: level | question | A | B | C | (D) | correct letter | chapter' }); return; }
    const topic = p[p.length - 1], letter = p[p.length - 2].toUpperCase(), options = p.slice(2, p.length - 2);
    const r = normalizeQuestion({ ...(defaults || {}), level: p[0], text: p[1], options, correct: OPTION_LETTERS.indexOf(letter), topic });
    if (r.error) errors.push({ line: i + 1, error: r.error }); else rows.push(r.v);
  });
  return { rows, errors };
}

/** { 1: n, … 5: n } for a list of approved questions. */
export function countByLevel(qs) {
  const c = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  (qs || []).forEach((q) => { if (c[q.level] !== undefined) c[q.level]++; });
  return c;
}
export function bankReady(counts) {
  const short = LEVELS.filter((l) => (counts[l] || 0) < MIN_POOL_PER_LEVEL);
  return { ready: short.length === 0, short };
}

/* ---------- drawing a paper ---------- */
function shuffle(arr, rng) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/**
 * Draw one fresh paper for one child: PER_LEVEL random questions at each level (never the same question twice in a paper;
 * questions this child has already seen are used only when there are not enough new ones), options shuffled,
 * order of questions shuffled. pool = approved questions of this class + subject + skill.
 * Returns { items:[{q, o:[original option index shown at position 0..n-1]}] } or { error }.
 */
export function drawPaper(pool, seenIds, rng = Math.random) {
  const seen = seenIds instanceof Set ? seenIds : new Set(seenIds || []);
  const items = [];
  for (const l of LEVELS) {
    const at = (pool || []).filter((q) => q.level === l);
    if (at.length < PER_LEVEL) return { error: `Not enough approved questions at level ${l}.` };
    const fresh = shuffle(at.filter((q) => !seen.has(q.id)), rng), old = shuffle(at.filter((q) => seen.has(q.id)), rng);
    fresh.concat(old).slice(0, PER_LEVEL).forEach((q) => items.push({ q: q.id, o: shuffle(q.options.map((_, i) => i), rng) }));
  }
  return { items: shuffle(items, rng) };
}

/* ---------- marking ---------- */
/**
 * paper = [{q, o}], answers = { qid: shownPosition }, bank = Map(id -> {level, correct}).
 * The level is the highest level where BOTH questions were right, provided every level below it had at least one right
 * (a child who does not get both right at level 1 is level 1).
 */
export function scorePaper(paper, answers, bank) {
  const per = { 1: { asked: 0, right: 0 }, 2: { asked: 0, right: 0 }, 3: { asked: 0, right: 0 }, 4: { asked: 0, right: 0 }, 5: { asked: 0, right: 0 } };
  let right = 0;
  for (const it of paper) {
    const q = bank.get(it.q); if (!q) continue;
    per[q.level].asked++;
    const shown = answers && answers[it.q];
    if (shown !== undefined && shown !== null && it.o[shown] === q.correct) { per[q.level].right++; right++; }
  }
  let level = 1;
  for (const l of LEVELS) {
    const lowerOk = LEVELS.filter((x) => x < l).every((x) => per[x].right >= 1);
    if (per[l].asked > 0 && per[l].right === per[l].asked && lowerOk) level = l;
  }
  return { level, right, total: paper.length, per };
}

/* ---------- warnings for the Principal ---------- */
export function testFlags({ secs, total, answersShown, prevLevel, level }) {
  const f = [];
  if (total && secs != null && secs / total < 6) f.push('Finished very fast');
  const shown = Object.values(answersShown || {});
  if (shown.length >= 6 && new Set(shown).size === 1) f.push('Same option tapped every time');
  if (prevLevel && Math.abs(level - prevLevel) >= 3) f.push(`Level jumped ${prevLevel} → ${level}`);
  return f;
}
/** A whole group of children with exactly the same score looks wrong. tests = finished tests of one teacher, class and focus. */
export function identicalScores(tests, minChildren = 6) {
  const out = [], by = new Map();
  tests.forEach((t) => { const k = [t.byStaffId, t.className, t.section, t.subject, t.skill].join('|'); if (!by.has(k)) by.set(k, []); by.get(k).push(t); });
  by.forEach((list) => { if (list.length >= minChildren && new Set(list.map((t) => t.right)).size === 1) out.push({ className: list[0].className, section: list[0].section, subject: list[0].subject, skill: list[0].skill, by: list[0].by, count: list.length, right: list[0].right }); });
  return out;
}
