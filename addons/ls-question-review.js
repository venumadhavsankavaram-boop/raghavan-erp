// Learning Support — Question Review (teachers check the draft test questions ONCE, the Admin / Principal decide).
// A teacher assigned to a class + subject taps through the DRAFT questions: OK, or "I have an opinion" (with a quick reason), or
// "delete". A teacher's tap is only a recorded opinion — it never changes a question. The Admin / Principal see every opinion,
// apply or keep each one, and approve the class. Editing a question after it was reviewed makes the old verdicts "changed since
// reviewed" so nothing is approved on an out-of-date opinion.
//   Roles & Permissions key: 'question_review'  (view = review assigned questions · create = suggest a new question ·
//   edit = assign teachers and apply / keep opinions · approve = approve reviewed questions; approve is never given to a Teacher)
//   Run the checks: node tests/ls-question-review.test.mjs

export const REVIEW_KEY = 'question_review';
export const REVIEW_ACTIONS = ['view', 'create', 'edit', 'approve'];
const MANAGERS = ['Admin', 'Principal'];
const DEFAULT_ROLE = { Principal: ['view', 'create', 'edit', 'approve'], Teacher: ['view', 'create'] };

/** Does `role` hold `action` in Question Review? A saved Roles & Permissions choice wins, else the built-in default (Admin all). */
export function qcan(role, override, action) {
  if (role === 'Admin') return true;
  if (action === 'approve' && !MANAGERS.includes(role)) return false;      // never handed to a Teacher by accident
  if (action === 'edit' && !MANAGERS.includes(role)) return false;        // assigning and applying is a manager's job
  const o = override && override[REVIEW_KEY];
  if (o && o[action] !== undefined) return !!o[action];
  return (DEFAULT_ROLE[role] || []).includes(action);
}

const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, n);

/* ---------- what a teacher can say ---------- */
export const VERDICTS = ['ok', 'opinion', 'delete'];
export const REASONS = [
  ['wrong_answer', 'The marked answer is wrong'],
  ['two_correct', 'Two answers are correct'],
  ['too_easy', 'Too easy for this level'],
  ['too_hard', 'Too hard for this level'],
  ['off_syllabus', 'Not in our syllabus'],
  ['unclear', 'Wording is unclear'],
  ['spelling', 'Spelling or grammar mistake'],
  ['other', 'Something else (write it below)'],
];
export const REASON_CODES = REASONS.map((r) => r[0]);
export const reasonLabel = (code) => (REASONS.find((r) => r[0] === code) || [code, code])[1];

/** A short fingerprint of what a teacher saw. If the question is edited later the fingerprint changes and the old verdict is "changed". */
export function qHash(q) {
  const s = JSON.stringify([q.level, q.text, q.options, q.correct]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/** Check one teacher verdict. Returns { v } or { error }. */
export function checkVerdict(b) {
  const verdict = clip(b && b.verdict, 10);
  if (!VERDICTS.includes(verdict)) return { error: 'Please choose OK, Opinion or Delete.' };
  const reasons = [...new Set((Array.isArray(b && b.reasons) ? b.reasons : []).map((x) => clip(x, 20)).filter((x) => REASON_CODES.includes(x)))].slice(0, 6);
  const note = clip(b && b.note, 600);
  let suggestedLevel = null;
  if (b && b.suggestedLevel !== undefined && b.suggestedLevel !== null && b.suggestedLevel !== '') {
    const n = Math.round(Number(b.suggestedLevel));
    if (!(n >= 1 && n <= 5)) return { error: 'A suggested level must be 1 to 5.' };
    suggestedLevel = n;
  }
  if (verdict === 'ok') return { v: { verdict, reasons: [], note: '', suggestedLevel: null } };   // OK carries nothing else
  if (verdict === 'opinion' && !reasons.length && !note && suggestedLevel == null) return { error: 'Please pick a reason, suggest a level, or write a short note.' };
  if (reasons.includes('other') && !note) return { error: 'You chose "Something else" — please write it in the note.' };
  return { v: { verdict, reasons, note, suggestedLevel } };
}

/* ---------- what the Admin / Principal see ---------- */
/**
 * State of ONE question, from its verdicts (each { verdict, staffId, hash, status:'open'|'applied'|'kept' }) and its current hash.
 *   unreviewed · ok · opinion · delete · disagree (two teachers disagree) · changed (edited since a teacher looked) · settled (every opinion dealt with)
 */
export function questionState(currentHash, verdicts) {
  const all = Array.isArray(verdicts) ? verdicts : [];
  const fresh = all.filter((x) => x.hash === currentHash);
  const stale = all.length - fresh.length;
  const open = fresh.filter((x) => x.verdict !== 'ok' && (x.status || 'open') === 'open');
  const oks = fresh.filter((x) => x.verdict === 'ok');
  if (!fresh.length) return stale ? 'changed' : 'unreviewed';
  if (open.length && oks.length) return 'disagree';
  if (open.some((x) => x.verdict === 'delete')) return 'delete';
  if (open.length) return 'opinion';
  if (oks.length) return 'ok';
  return 'settled';                                   // every opinion was applied or kept, nobody said OK as-is
}
/** Can the approve-all-ready button approve this question? At least one fresh OK, nothing open. */
export const readyToApprove = (state) => state === 'ok' || state === 'settled';

export const STATES = ['unreviewed', 'ok', 'opinion', 'delete', 'disagree', 'changed', 'settled'];
export const STATE_LABEL = { unreviewed: 'Not reviewed', ok: 'OK', opinion: 'Has an opinion', delete: 'Marked for deletion', disagree: 'Teachers disagree', changed: 'Changed since reviewed', settled: 'Opinions dealt with' };

/** Counts for one class + subject set, from [{ state, hasOpenSuggestion }]. Every number here opens the questions behind it. */
export function tally(states) {
  const t = { total: 0 }; STATES.forEach((s) => { t[s] = 0; });
  (states || []).forEach((s) => { t.total++; if (t[s] !== undefined) t[s]++; });
  t.reviewed = t.total - t.unreviewed - t.changed;
  t.readyToApprove = t.ok + t.settled;
  t.needsYou = t.opinion + t.delete + t.disagree;
  return t;
}

/** Progress of one teacher through one set: { done, total, pct }. Only verdicts on the question as it now stands count. */
export function teacherProgress(questions, verdictsByQ, staffId) {
  const total = (questions || []).length;
  let done = 0;
  (questions || []).forEach((q) => { if ((verdictsByQ[q.id] || []).some((x) => x.staffId === staffId && x.hash === q.hash)) done++; });
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

/* ---------- a teacher's suggested new question ---------- */
export function checkSuggestion(b, ST) {
  const r = ST.normalizeQuestion({ className: b && b.className, subject: b && b.subject, skill: b && b.skill, level: b && b.level, text: b && b.text, options: b && b.options, correct: b && b.correct, topic: b && b.topic });
  if (r.error) return { error: r.error };
  return { v: { ...r.v, note: clip(b && b.note, 300) } };
}

/* ---------- who may review what: only a teacher who TEACHES that subject in that class ---------- */
/** subjectRows: [{ name, class_name, section_staff:{ section:[staffId,…] } }]. Returns the Set of staff ids who teach `subject` (our focus name) in `className`. */
export function teachersOf(subjectRows, focusSubjectOf, className, subject) {
  const ids = new Set();
  (subjectRows || []).forEach((r) => {
    if (r.class_name !== className || focusSubjectOf(r.name) !== subject) return;
    let m = r.section_staff; if (typeof m === 'string') { try { m = JSON.parse(m); } catch (_) { m = {}; } }
    Object.values(m || {}).forEach((arr) => { if (Array.isArray(arr)) arr.forEach((x) => ids.add(String(x))); });
  });
  return ids;
}

/* ---------- assignments ---------- */
export function checkAssign(b, validFocus) {
  const className = clip(b && b.className, 60), subject = clip(b && b.subject, 20), skill = clip(b && b.skill, 20);
  const staffIds = [...new Set((Array.isArray(b && b.staffIds) ? b.staffIds : []).map((x) => clip(x, 191)).filter(Boolean))].slice(0, 10);
  if (!className) return { error: 'Please choose the class.' };
  if (!subject || !validFocus(subject, skill)) return { error: 'Please choose a valid subject.' };
  return { v: { className, subject, skill, staffIds } };
}

/* =========================================================================================================
   ROUTES — installed from learning-support-v2.js so they share its sign-in, Admin switch and audit trail
   ========================================================================================================= */
export function installReviewRoutes(app, d) {
  const { sql, ctx, fail, rnd, auditNote, noImp, ST, validFocus, qOut, readSettings, focusSubjectOf } = d;
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS ls_qassign (id VARCHAR(40) PRIMARY KEY, class_name VARCHAR(60) NOT NULL, subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '',
      staff_id VARCHAR(191) NOT NULL, staff_name VARCHAR(200), assigned_by VARCHAR(200), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_ls_qassign (class_name, subject, skill, staff_id))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_qreview (id VARCHAR(40) PRIMARY KEY, qid VARCHAR(40) NOT NULL, staff_id VARCHAR(191) NOT NULL, staff_name VARCHAR(200), verdict VARCHAR(10) NOT NULL,
      reasons VARCHAR(200), note VARCHAR(600), suggested_level TINYINT NULL, qhash VARCHAR(16) NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'open', resolved_by VARCHAR(200), resolved_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_ls_qreview (qid, staff_id), INDEX idx_ls_qreview_q (qid))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_qreview_log (id VARCHAR(40) PRIMARY KEY, qid VARCHAR(40) NOT NULL, staff_name VARCHAR(200), verdict VARCHAR(10), reasons VARCHAR(200), note VARCHAR(600), at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ls_qrlog_q (qid))`;
    await sql`CREATE TABLE IF NOT EXISTS ls_qsuggest (id VARCHAR(40) PRIMARY KEY, class_name VARCHAR(60) NOT NULL, subject VARCHAR(20) NOT NULL, skill VARCHAR(20) NOT NULL DEFAULT '', level TINYINT NOT NULL,
      qtext VARCHAR(600) NOT NULL, options TEXT NOT NULL, correct TINYINT NOT NULL, topic VARCHAR(160), note VARCHAR(300), staff_id VARCHAR(191), staff_name VARCHAR(200), status VARCHAR(10) NOT NULL DEFAULT 'open',
      resolved_by VARCHAR(200), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_ls_qsug (class_name, subject, skill, status))`;
    ready = true;
  }
  const parseJ = (v, dflt) => { try { return typeof v === 'string' ? JSON.parse(v) : (v == null ? dflt : v); } catch (_) { return dflt; } };
  const setKey = (r) => [r.class_name || r.className, r.subject, r.skill || ''].join('|');

  /** sign-in + role checks shared by every review route */
  async function gate(req, res, action, opts = {}) {
    const c = await ctx(req, res, 'view', { allowOff: true, review: true }); if (!c) return null;
    const role = c.role;
    if (!qcan(role, c.ov, action)) { res.status(403).json({ error: 'Your role does not have permission to do this in Question Review.' }); return null; }
    if (!c.mgr) {                                        // a teacher only gets in when the Admin has switched Question Review ON
      if (!c.settings.enabled || !c.settings.reviewOn) { res.status(409).json({ error: 'Question Review is not switched on yet. The Admin will switch it on when it is ready.', off: true }); return null; }
      if (!c.staffId) { res.status(403).json({ error: 'Your login is not linked to a staff record, so no questions can be assigned to you.' }); return null; }
    }
    if (opts.write && !noImp(req, res)) return null;
    await ensure();
    return c;
  }
  /** the sets (class + subject + skill) this person may review */
  async function mySets(c) {
    const all = await sql.query(`SELECT class_name, subject, skill, COUNT(*) AS n FROM ls_qbank WHERE status = 'draft' GROUP BY class_name, subject, skill`, []);
    const asg = await sql.query(`SELECT * FROM ls_qassign`, []);
    const subjRows = c.mgr ? [] : await sql.query(`SELECT name, class_name, section_staff FROM subjects`, []);
    const mineKeys = new Set(asg.filter((a) => a.staff_id === c.staffId && teachersOf(subjRows, focusSubjectOf, a.class_name, a.subject).has(String(c.staffId))).map(setKey));
    const open = (cn) => !(c.settings.reviewClasses || []).length || c.settings.reviewClasses.includes(cn);
    const sets = all.filter((s) => c.mgr || (mineKeys.has(setKey(s)) && open(s.class_name)));
    return { sets, asg };
  }
  async function draftQuestions(className, subject, skill) {
    const rows = await sql.query(`SELECT * FROM ls_qbank WHERE class_name = $1 AND subject = $2 AND skill = $3 AND status = 'draft' ORDER BY level, created_at, id LIMIT 600`, [className, subject, skill || '']);
    return rows.map((r) => { const q = qOut(r, true); q.hash = qHash(q); return q; });
  }
  async function verdictsFor(ids) {
    const out = {}; if (!ids.length) return out;
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      const rows = await sql.query(`SELECT * FROM ls_qreview WHERE qid IN (${part.map((_, k) => `$${k + 1}`).join(',')})`, part);
      rows.forEach((r) => { (out[r.qid] = out[r.qid] || []).push({ id: r.id, qid: r.qid, staffId: r.staff_id, staffName: r.staff_name || '', verdict: r.verdict, reasons: (r.reasons || '').split(',').filter(Boolean), note: r.note || '', suggestedLevel: r.suggested_level == null ? null : Number(r.suggested_level), hash: r.qhash, status: r.status, at: r.updated_at }); });
    }
    return out;
  }
  const eligible = async (className, subject) => teachersOf(await sql.query(`SELECT name, class_name, section_staff FROM subjects`, []), focusSubjectOf, className, subject);
  /** a teacher is let in only while BOTH are true: the Admin assigned the set AND the teacher still teaches that subject in that class */
  const assignedTo = async (c, className, subject, skill) => {
    if (c.mgr) return true;
    if ((c.settings.reviewClasses || []).length && !c.settings.reviewClasses.includes(className)) return false;   // class not opened for review yet
    const [a] = await sql.query(`SELECT id FROM ls_qassign WHERE class_name = $1 AND subject = $2 AND skill = $3 AND staff_id = $4`, [className, subject, skill || '', c.staffId]);
    return !!a && (await eligible(className, subject)).has(String(c.staffId));
  };

  /* ---- what is on my plate (teacher) / everything (manager) ---- */
  app.get('/api/learning-support/review/mine', async (req, res) => {
    try { const c = await gate(req, res, 'view'); if (!c) return;
      const { sets, asg } = await mySets(c); const out = [];
      for (const s of sets) {
        const qs = await draftQuestions(s.class_name, s.subject, s.skill); const vs = await verdictsFor(qs.map((q) => q.id));
        const p = teacherProgress(qs, vs, c.staffId);
        const [sg] = await sql.query(`SELECT COUNT(*) AS n FROM ls_qsuggest WHERE class_name = $1 AND subject = $2 AND skill = $3 AND staff_id = $4`, [s.class_name, s.subject, s.skill || '', c.staffId]);
        out.push({ className: s.class_name, subject: s.subject, skill: s.skill || '', total: p.total, done: p.done, pct: p.pct, suggested: Number(sg && sg.n) || 0 });
      }
      out.sort((a, b) => String(a.className).localeCompare(String(b.className), undefined, { numeric: true }) || a.subject.localeCompare(b.subject));
      return res.json({ sets: out, reasons: REASONS, on: !!c.settings.reviewOn, assigned: c.mgr ? null : asg.filter((a) => a.staff_id === c.staffId).length });
    } catch (e) { return fail(res, e, 'review mine'); }
  });

  /* ---- the questions of ONE set, with my own verdicts (the answer key is shown: a reviewer has to check it) ---- */
  app.get('/api/learning-support/review/set', async (req, res) => {
    try { const c = await gate(req, res, 'view'); if (!c) return;
      const q = req.query || {}, className = clip(q.className, 60), subject = clip(q.subject, 20), skill = clip(q.skill, 20);
      if (!className || !validFocus(subject, skill)) return res.status(400).json({ error: 'Please choose a class and subject.' });
      if (!(await assignedTo(c, className, subject, skill))) return res.status(403).json({ error: 'These questions are not assigned to you.' });
      const qs = await draftQuestions(className, subject, skill); const vs = await verdictsFor(qs.map((x) => x.id));
      const questions = qs.map((x, i) => { const mine = (vs[x.id] || []).find((v) => v.staffId === c.staffId); return { id: x.id, n: i + 1, level: x.level, text: x.text, options: x.options, correct: x.correct, topic: x.topic, hash: x.hash,
        mine: mine ? { verdict: mine.verdict, reasons: mine.reasons, note: mine.note, suggestedLevel: mine.suggestedLevel, current: mine.hash === x.hash } : null }; });
      const p = teacherProgress(qs, vs, c.staffId);
      const sug = await sql.query(`SELECT * FROM ls_qsuggest WHERE class_name = $1 AND subject = $2 AND skill = $3 AND staff_id = $4 ORDER BY created_at DESC LIMIT 50`, [className, subject, skill || '', c.staffId]);
      return res.json({ className, subject, skill, questions, progress: p, reasons: REASONS, suggestions: sug.map((r) => ({ id: r.id, level: Number(r.level), text: r.qtext, status: r.status })) });
    } catch (e) { return fail(res, e, 'review set'); }
  });

  /* ---- one tap: OK / opinion / delete ---- */
  app.put('/api/learning-support/review/verdict', async (req, res) => {
    try { const c = await gate(req, res, 'view', { write: true }); if (!c) return;
      const b = req.body || {}; const r = checkVerdict(b); if (r.error) return res.status(400).json({ error: r.error });
      const [row] = await sql.query(`SELECT * FROM ls_qbank WHERE id = $1`, [clip(b.qid, 40)]);
      if (!row || row.status !== 'draft') return res.status(404).json({ error: 'That question is no longer waiting for review.' });
      if (!(await assignedTo(c, row.class_name, row.subject, row.skill))) return res.status(403).json({ error: 'These questions are not assigned to you.' });
      const q = qOut(row, true), hash = qHash(q), v = r.v;
      const staffId = c.staffId || ('mgr:' + (req.authUser.id || c.name)), staffName = c.name;
      await sql`INSERT INTO ls_qreview (id, qid, staff_id, staff_name, verdict, reasons, note, suggested_level, qhash, status) VALUES (${'qr_' + rnd(8)}, ${row.id}, ${staffId}, ${staffName}, ${v.verdict}, ${v.reasons.join(',')}, ${v.note}, ${v.suggestedLevel}, ${hash}, ${'open'})
        ON DUPLICATE KEY UPDATE verdict = VALUES(verdict), reasons = VALUES(reasons), note = VALUES(note), suggested_level = VALUES(suggested_level), qhash = VALUES(qhash), status = 'open', resolved_by = NULL, resolved_at = NULL, staff_name = VALUES(staff_name), updated_at = CURRENT_TIMESTAMP`;
      await sql`INSERT INTO ls_qreview_log (id, qid, staff_name, verdict, reasons, note) VALUES (${'ql_' + rnd(8)}, ${row.id}, ${staffName}, ${v.verdict}, ${v.reasons.join(',')}, ${v.note})`;
      return res.json({ ok: true, hash });
    } catch (e) { return fail(res, e, 'review verdict'); }
  });

  /* ---- a teacher suggests a NEW question (it waits in a list; it never enters the bank until a manager adds it) ---- */
  app.post('/api/learning-support/review/suggest', async (req, res) => {
    try { const c = await gate(req, res, 'create', { write: true }); if (!c) return;
      const r = checkSuggestion(req.body, ST); if (r.error) return res.status(400).json({ error: r.error }); const v = r.v;
      if (!validFocus(v.subject, v.skill)) return res.status(400).json({ error: 'Please choose a valid subject.' });
      if (!(await assignedTo(c, v.className, v.subject, v.skill))) return res.status(403).json({ error: 'These questions are not assigned to you.' });
      await sql`INSERT INTO ls_qsuggest (id, class_name, subject, skill, level, qtext, options, correct, topic, note, staff_id, staff_name) VALUES (${'qs_' + rnd(8)}, ${v.className}, ${v.subject}, ${v.skill}, ${v.level}, ${v.text}, ${JSON.stringify(v.options)}, ${v.correct}, ${v.topic}, ${v.note}, ${c.staffId || ''}, ${c.name})`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'review suggest'); }
  });

  /* ---- Admin / Principal: the dashboard (every number opens the questions behind it) ---- */
  app.get('/api/learning-support/review/dashboard', async (req, res) => {
    try { const c = await gate(req, res, 'edit'); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can see this.' });
      const all = await sql.query(`SELECT class_name, subject, skill FROM ls_qbank WHERE status = 'draft' GROUP BY class_name, subject, skill`, []);
      const asg = await sql.query(`SELECT * FROM ls_qassign ORDER BY class_name, subject`, []);
      const sug = await sql.query(`SELECT class_name, subject, skill, COUNT(*) AS n FROM ls_qsuggest WHERE status = 'open' GROUP BY class_name, subject, skill`, []);
      const sugMap = new Map(sug.map((s) => [setKey(s), Number(s.n)]));
      const sets = [];
      for (const s of all) {
        const qs = await draftQuestions(s.class_name, s.subject, s.skill); const vs = await verdictsFor(qs.map((x) => x.id));
        const t = tally(qs.map((x) => questionState(x.hash, vs[x.id] || [])));
        const teachers = asg.filter((a) => setKey(a) === setKey(s)).map((a) => ({ staffId: a.staff_id, name: a.staff_name || '', ...teacherProgress(qs, vs, a.staff_id) }));
        sets.push({ className: s.class_name, subject: s.subject, skill: s.skill || '', ...t, suggestions: sugMap.get(setKey(s)) || 0, teachers });
      }
      sets.sort((a, b) => String(a.className).localeCompare(String(b.className), undefined, { numeric: true }) || a.subject.localeCompare(b.subject));
      const approvedNow = await sql.query(`SELECT class_name, subject, skill, COUNT(*) AS n FROM ls_qbank WHERE status = 'approved' GROUP BY class_name, subject, skill`, []);
      return res.json({ sets, on: !!c.settings.reviewOn, reviewClasses: c.settings.reviewClasses || [], approved: approvedNow.map((r) => ({ key: setKey(r), n: Number(r.n) })), reasons: REASONS, states: STATE_LABEL });
    } catch (e) { return fail(res, e, 'review dashboard'); }
  });

  /* ---- Admin / Principal: the records behind a number (filter = a state, or 'suggestions') ---- */
  app.get('/api/learning-support/review/items', async (req, res) => {
    try { const c = await gate(req, res, 'edit'); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can see this.' });
      const q = req.query || {}, className = clip(q.className, 60), subject = clip(q.subject, 20), skill = clip(q.skill, 20), filter = clip(q.filter, 12);
      if (!className || !validFocus(subject, skill)) return res.status(400).json({ error: 'Please choose a class and subject.' });
      const qs = await draftQuestions(className, subject, skill); const vs = await verdictsFor(qs.map((x) => x.id));
      let items = qs.map((x, i) => ({ id: x.id, n: i + 1, level: x.level, text: x.text, options: x.options, correct: x.correct, topic: x.topic, state: questionState(x.hash, vs[x.id] || []),
        verdicts: (vs[x.id] || []).map((v) => ({ id: v.id, by: v.staffName, verdict: v.verdict, reasons: v.reasons, note: v.note, suggestedLevel: v.suggestedLevel, current: v.hash === x.hash, status: v.status })) }));
      const counts = tally(items.map((i) => i.state));
      if (filter && STATES.includes(filter)) items = items.filter((i) => i.state === filter);
      else if (filter === 'needsyou') items = items.filter((i) => ['opinion', 'delete', 'disagree'].includes(i.state));
      else if (filter === 'ready') items = items.filter((i) => readyToApprove(i.state));
      const sugRows = await sql.query(`SELECT * FROM ls_qsuggest WHERE class_name = $1 AND subject = $2 AND skill = $3 AND status = 'open' ORDER BY created_at`, [className, subject, skill || '']);
      const suggestions = sugRows.map((r) => ({ id: r.id, level: Number(r.level), text: r.qtext, options: parseJ(r.options, []), correct: Number(r.correct), topic: r.topic || '', note: r.note || '', by: r.staff_name || '' }));
      return res.json({ items: filter === 'suggestions' ? [] : items, suggestions, counts });
    } catch (e) { return fail(res, e, 'review items'); }
  });

  /* ---- Admin / Principal: deal with one question ---- action: apply (teacher's suggested level) · keep (leave as it is) · retire ---- */
  app.post('/api/learning-support/review/resolve', async (req, res) => {
    try { const c = await gate(req, res, 'edit', { write: true }); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can do this.' });
      const b = req.body || {}, act = clip(b.action, 10), qid = clip(b.qid, 40);
      if (!['apply', 'keep', 'retire'].includes(act)) return res.status(400).json({ error: 'Unknown action.' });
      const [row] = await sql.query(`SELECT * FROM ls_qbank WHERE id = $1`, [qid]); if (!row || row.status !== 'draft') return res.status(404).json({ error: 'That question is no longer a draft.' });
      if (act === 'retire') {
        await sql`UPDATE ls_qbank SET status = ${'retired'} WHERE id = ${qid}`;
        await sql`UPDATE ls_qreview SET status = ${'applied'}, resolved_by = ${c.name}, resolved_at = CURRENT_TIMESTAMP WHERE qid = ${qid} AND status = 'open' AND verdict <> 'ok'`;
        await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-question-review', null, 'A test question was removed after teacher review', req.ip);
        return res.json({ ok: true });
      }
      if (act === 'apply') {
        const lv = Math.round(Number(b.level)); if (!(lv >= 1 && lv <= 5)) return res.status(400).json({ error: 'Please choose a level from 1 to 5.' });
        await sql`UPDATE ls_qbank SET level = ${lv}, status = ${'draft'}, approved_by = ${null} WHERE id = ${qid}`;
        await sql`UPDATE ls_qreview SET status = ${'applied'}, resolved_by = ${c.name}, resolved_at = CURRENT_TIMESTAMP WHERE qid = ${qid} AND status = 'open' AND verdict <> 'ok'`;
        await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-question-review', null, `A test question moved to level ${lv} after teacher review`, req.ip);
        return res.json({ ok: true });
      }
      await sql`UPDATE ls_qreview SET status = ${'kept'}, resolved_by = ${c.name}, resolved_at = CURRENT_TIMESTAMP WHERE qid = ${qid} AND status = 'open' AND verdict <> 'ok'`;
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-question-review', null, 'A teacher opinion was kept as it is (question unchanged)', req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'review resolve'); }
  });

  /* ---- Admin / Principal: approve every question in a set that is reviewed and has nothing waiting ---- */
  app.post('/api/learning-support/review/approve-ready', async (req, res) => {
    try { const c = await gate(req, res, 'approve', { write: true }); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can approve.' });
      const b = req.body || {}, className = clip(b.className, 60), subject = clip(b.subject, 20), skill = clip(b.skill, 20);
      if (!className || !validFocus(subject, skill)) return res.status(400).json({ error: 'Please choose a class and subject.' });
      const qs = await draftQuestions(className, subject, skill); const vs = await verdictsFor(qs.map((x) => x.id));
      let n = 0, skipped = 0;
      for (const x of qs) { if (readyToApprove(questionState(x.hash, vs[x.id] || []))) { await sql`UPDATE ls_qbank SET status = ${'approved'}, approved_by = ${c.name} WHERE id = ${x.id} AND status = 'draft'`; n++; } else skipped++; }
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-question-review', null, `${n} reviewed test question${n === 1 ? '' : 's'} approved (${className}, ${subject}${skill ? ' ' + skill : ''}); ${skipped} left waiting`, req.ip);
      return res.json({ approved: n, left: skipped });
    } catch (e) { return fail(res, e, 'review approve'); }
  });

  /* ---- Admin / Principal: turn a teacher's suggestion into a DRAFT question, or dismiss it ---- */
  app.post('/api/learning-support/review/suggestion/:id/:action', async (req, res) => {
    try {
      const act0 = req.params.action; if (!['add', 'approve', 'reject', 'dismiss'].includes(act0)) return res.status(404).json({ error: 'Not found.' });
      const act = act0 === 'dismiss' ? 'reject' : act0;
      // "approve" puts the question straight into the bank, so it needs the approve permission, not just edit.
      const c = await gate(req, res, act === 'approve' ? 'approve' : 'edit', { write: true }); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can do this.' });
      const [r] = await sql.query(`SELECT * FROM ls_qsuggest WHERE id = $1`, [clip(req.params.id, 40)]); if (!r || r.status !== 'open') return res.status(404).json({ error: 'That suggestion is already dealt with.' });
      if (act === 'add' || act === 'approve') {
        const st = act === 'approve' ? 'approved' : 'draft';
        if (act === 'approve') await sql`INSERT INTO ls_qbank (id, class_name, subject, skill, level, qtext, options, correct, topic, status, created_by, approved_by) VALUES (${'qb_' + rnd(8)}, ${r.class_name}, ${r.subject}, ${r.skill}, ${r.level}, ${r.qtext}, ${r.options}, ${r.correct}, ${r.topic}, ${st}, ${(r.staff_name || 'Teacher') + ' (suggested)'}, ${c.name})`;
        else await sql`INSERT INTO ls_qbank (id, class_name, subject, skill, level, qtext, options, correct, topic, status, created_by) VALUES (${'qb_' + rnd(8)}, ${r.class_name}, ${r.subject}, ${r.skill}, ${r.level}, ${r.qtext}, ${r.options}, ${r.correct}, ${r.topic}, ${st}, ${(r.staff_name || 'Teacher') + ' (suggested)'})`;
      }
      await sql`UPDATE ls_qsuggest SET status = ${act === 'reject' ? 'dismissed' : 'added'}, resolved_by = ${c.name} WHERE id = ${r.id}`;
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-question-review', null, act === 'approve' ? 'A teacher-suggested question was approved into the test bank' : act === 'add' ? 'A teacher-suggested question was added as a draft' : 'A teacher-suggested question was rejected', req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'review suggestion'); }
  });

  /* ---- Admin / Principal: who reviews which class + subject ---- */
  app.get('/api/learning-support/review/assignments', async (req, res) => {
    try { const c = await gate(req, res, 'edit'); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can see this.' });
      const rows = await sql.query(`SELECT * FROM ls_qassign ORDER BY class_name, subject`, []);
      return res.json({ list: rows.map((a) => ({ id: a.id, className: a.class_name, subject: a.subject, skill: a.skill || '', staffId: a.staff_id, staffName: a.staff_name || '' })) });
    } catch (e) { return fail(res, e, 'review assignments'); }
  });
  app.get('/api/learning-support/review/eligible', async (req, res) => {
    try { const c = await gate(req, res, 'edit'); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can see this.' });
      const q = req.query || {}, className = clip(q.className, 60), subject = clip(q.subject, 20);
      const ok = await eligible(className, subject);
      const staff = await sql.query(`SELECT id, first_name, last_name, designation FROM staff WHERE status IS NULL OR LOWER(status) IN ('active','')`, []);
      return res.json({ list: staff.filter((s) => ok.has(String(s.id))).map((s) => ({ id: s.id, name: ((s.first_name || '') + ' ' + (s.last_name || '')).trim(), designation: s.designation || '' })) });
    } catch (e) { return fail(res, e, 'review eligible'); }
  });
  app.post('/api/learning-support/review/assign', async (req, res) => {
    try { const c = await gate(req, res, 'edit', { write: true }); if (!c) return; if (!c.mgr) return res.status(403).json({ error: 'Only the Admin or Principal can do this.' });
      const r = checkAssign(req.body, validFocus); if (r.error) return res.status(400).json({ error: r.error }); const v = r.v;
      const staff = await sql.query(`SELECT id, first_name, last_name FROM staff WHERE status IS NULL OR LOWER(status) IN ('active','')`, []);
      const byId = new Map(staff.map((s) => [String(s.id), ((s.first_name || '') + ' ' + (s.last_name || '')).trim()]));
      for (const id of v.staffIds) if (!byId.has(id)) return res.status(400).json({ error: 'One of the chosen teachers was not found.' });
      const ok = await eligible(v.className, v.subject);
      const bad = v.staffIds.filter((id) => !ok.has(String(id)));
      if (bad.length) return res.status(400).json({ error: `${bad.map((i) => byId.get(i)).join(', ')} ${bad.length === 1 ? 'does' : 'do'} not teach ${v.subject} in ${v.className}. Only a teacher who teaches the subject can review its questions. Set the teacher in Subjects first.` });
      await sql.query(`DELETE FROM ls_qassign WHERE class_name = $1 AND subject = $2 AND skill = $3`, [v.className, v.subject, v.skill]);
      for (const id of v.staffIds) await sql`INSERT INTO ls_qassign (id, class_name, subject, skill, staff_id, staff_name, assigned_by) VALUES (${'qa_' + rnd(8)}, ${v.className}, ${v.subject}, ${v.skill}, ${id}, ${byId.get(id)}, ${c.name})`;
      await auditNote(req.authUser.name, c.role, 'POST', 'learning-support-question-review', null, `Question reviewers for ${v.className} ${v.subject}${v.skill ? ' ' + v.skill : ''}: ${v.staffIds.length ? v.staffIds.map((i) => byId.get(i)).join(', ') : 'none'}`, req.ip);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'review assign'); }
  });
}
