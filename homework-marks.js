/* Homework daily marking (core feature, not an add-on).

   What it does
   - After checking the notebooks, the teacher opens one screen per homework and marks each child Done / Partly / Not done.
     Everyone starts as "Done" (or, when parents upload photos, "Not done" for those who have not uploaded), so the teacher only
     changes the exceptions.
   - The parent sees the teacher's mark. Where the teacher allows it, the parent can also tap "My child finished" (information
     only: it is never the final status, the teacher's mark is).
   - Each homework has two switches set by the teacher: allowFinished ("My child finished" button) and allowSubmit (the parent
     can upload photos of the work). Photos linked to a homework are removed after PHOTO_KEEP_DAYS days to save storage.
   - Every change of a mark after it was first saved is kept in homework_marks_log. The Principal can see homework that was
     never marked and children with several "Not done" in a week.
   Rules that decide things are plain exported functions so they can be unit-tested. */

export const STATUSES = ['done', 'partly', 'not_done'];
export const PHOTO_KEEP_DAYS = 30;
export const REPEAT_NOT_DONE = 3;      // "Not done" this many times in REPEAT_WINDOW_DAYS shows in the repeat list
export const REPEAT_WINDOW_DAYS = 7;
export const UNMARKED_LOOKBACK_DAYS = 14;

export const cleanStatus = (s) => { const v = String(s == null ? '' : s).trim().toLowerCase().replace(/[\s-]+/g, '_'); return STATUSES.includes(v) ? v : ''; };
export const flag = (v) => (v === true || v === 1 || v === '1' || v === 'true') ? 1 : 0;

/** What a row shows before the teacher touches it. */
export function defaultStatus({ hasSubmission, allowSubmit }) {
  if (allowSubmit && !hasSubmission) return 'not_done';
  return 'done';
}
/** Notebook-pile order: roll number first (numbers sort as numbers), then name. */
export function sortRoster(list) {
  return [...list].sort((a, b) => {
    const ra = parseInt(a.rollNo, 10), rb = parseInt(b.rollNo, 10);
    const ha = Number.isFinite(ra), hb = Number.isFinite(rb);
    if (ha && hb && ra !== rb) return ra - rb;
    if (ha !== hb) return ha ? -1 : 1;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}
/** Children who were marked "Not done" at least `min` times in the rows given (rows: {student_id,status}). */
export function repeatNotDone(rows, min = REPEAT_NOT_DONE) {
  const n = {};
  for (const r of rows) if (r.status === 'not_done') n[r.student_id] = (n[r.student_id] || 0) + 1;
  return Object.entries(n).filter(([, c]) => c >= min).map(([studentId, count]) => ({ studentId, count })).sort((a, b) => b.count - a.count);
}
/** A change worth keeping in the log: there was an earlier mark and it is different now. */
export const isChange = (oldStatus, newStatus) => !!oldStatus && oldStatus !== newStatus;

const dayStr = (d) => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const nameOf = (s) => ((s.last_name || '') + ' ' + (s.first_name || '')).trim();
const rollOf = (s) => { try { const ex = typeof s.extra === 'string' ? JSON.parse(s.extra || '{}') : (s.extra || {}); return ex.rollNo || ex.roll_no || ''; } catch (_) { return ''; } };

export async function ensureSchema(sql, addColumnIfMissing) {
  await sql`CREATE TABLE IF NOT EXISTS homework_marks (
    homework_id VARCHAR(191) NOT NULL, student_id VARCHAR(191) NOT NULL,
    status VARCHAR(20), marked_by VARCHAR(191), marked_by_name TEXT, marked_at DATETIME,
    parent_finished_at DATETIME, parent_finished_by VARCHAR(191),
    PRIMARY KEY (homework_id, student_id)
  )`;
  await sql`CREATE TABLE IF NOT EXISTS homework_marks_log (
    id VARCHAR(191) PRIMARY KEY, homework_id VARCHAR(191), student_id VARCHAR(191),
    old_status VARCHAR(20), new_status VARCHAR(20), by_name TEXT,
    at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Two switches per homework. Parents may tap "My child finished" unless the teacher turns it off; photo upload is off
  // unless the teacher turns it on (holiday work).
  await addColumnIfMissing('homework_items', 'allow_finished TINYINT NOT NULL DEFAULT 1');
  await addColumnIfMissing('homework_items', 'allow_submit TINYINT NOT NULL DEFAULT 0');
}

/** Removes the photo files of homework-linked submissions older than `days`. The submission row, its status, marks and
    feedback stay; only the files go. Returns how many rows were cleaned. */
export async function cleanupOldPhotos(sql, days = PHOTO_KEEP_DAYS) {
  const rows = await sql`SELECT id FROM student_submissions WHERE homework_id IS NOT NULL AND homework_id <> '' AND created_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL ${Number(days)} DAY) AND (attachment IS NOT NULL OR CAST(attachments AS CHAR) NOT IN ('[]', ''))`;
  for (const r of rows) await sql`UPDATE student_submissions SET attachment = NULL, attachments = ${'[]'} WHERE id = ${r.id}`;
  return rows.length;
}


// Homework due so far (last UNMARKED_LOOKBACK_DAYS) that nobody has marked yet, grouped by the teacher who set it.
// Used by the automatic daily reminder (server.js). Returns [{ staffId, items:[{ id, className, section, subject, title, dueDate, late }] }].
export async function unmarkedByStaff(sql, today) {
  const day = (d) => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const since = day(new Date(new Date(today + 'T00:00:00').getTime() - UNMARKED_LOOKBACK_DAYS * 864e5));
  const hws = await sql`SELECT * FROM homework_items WHERE staff_id IS NOT NULL AND staff_id <> '' AND ((due_date IS NOT NULL AND due_date >= ${since} AND due_date <= ${today}) OR (due_date IS NULL AND assigned_date >= ${since} AND assigned_date <= ${today}))`;
  if (!hws.length) return [];
  const marks = await sql`SELECT homework_id, COUNT(*) AS n FROM homework_marks WHERE status IS NOT NULL GROUP BY homework_id`;
  const mc = {}; marks.forEach(r => { mc[r.homework_id] = Number(r.n); });
  const sc = await sql`SELECT class_name, section, COUNT(*) AS n FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active') GROUP BY class_name, section`;
  const totalFor = (h) => sc.filter(r => r.class_name === h.class_name && (!h.section || r.section === h.section)).reduce((a, r) => a + Number(r.n), 0);
  const by = new Map();
  for (const h of hws) {
    if (mc[h.id] > 0 || totalFor(h) === 0) continue;
    const d = h.due_date || h.assigned_date;
    const late = Math.max(0, Math.round((new Date(today + 'T00:00:00') - new Date(d + 'T00:00:00')) / 864e5));
    (by.get(h.staff_id) || by.set(h.staff_id, []).get(h.staff_id)).push({ id: h.id, className: h.class_name, section: h.section || '', subject: h.subject, title: h.title, dueDate: h.due_date || '', late });
  }
  return [...by.entries()].map(([staffId, items]) => ({ staffId, items: items.sort((a, b) => b.late - a.late) }));
}

export function installRoutes(app, deps) {
  const { sql, checkModuleAccess, getRoleOverride, getTeacherScope, teacherMayTeach, getLinkedStudent, parentUserIdsOfStudent,
    sendPushToUser, auditNote, crypto, log = console.error, staffRoles = [], parentRoles = [], managementRoles = [] } = deps;
  const reminded = new Map(); // hwId + day -> true (one reminder a day per homework)

  const getHomework = async (id) => { const r = await sql`SELECT * FROM homework_items WHERE id = ${id}`; return r[0] || null; };
  const itemOf = (h) => ({ className: h.class_name, section: h.section || '', subject: h.subject });
  const studentsFor = async (h) => h.section
    ? sql`SELECT * FROM students WHERE class_name = ${h.class_name} AND section = ${h.section} AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`
    : sql`SELECT * FROM students WHERE class_name = ${h.class_name} AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`;
  const err = (res, c, m) => res.status(c).json({ error: m });

  // Staff may view the homework screen when their role has the Syllabus & Homework module; a Teacher only for a class + subject
  // they teach. `forWrite` also needs the Edit permission for Homework (Roles & Permissions).
  async function staffGate(req, res, h, forWrite) {
    if (!req.authUser || !staffRoles.includes(req.authUser.role)) { err(res, 403, 'Not available for this account.'); return false; }
    if (!(await checkModuleAccess(req, res, ['syllabus']))) return false;
    if (forWrite && req.authUser.role !== 'Admin') {
      const o = await getRoleOverride(req.authUser.role);
      const p = o && (o.syllabus_homework || o.syllabus);
      if (p !== undefined && p !== null && !p.edit) { err(res, 403, 'You do not have permission to mark homework.'); return false; }
    }
    if (req.authUser.role === 'Teacher') {
      const scope = await getTeacherScope(req.authUser.id);
      if (!(await teacherMayTeach(scope, itemOf(h)))) { err(res, 403, 'You can only mark homework for a class and subject you teach.'); return false; }
    }
    return true;
  }

  // ---- parent: everything about my child ----
  app.get('/api/homework-marks/mine', async (req, res) => {
    try {
      if (!req.authUser || !parentRoles.includes(req.authUser.role)) return err(res, 403, 'Not available for this account.');
      const st = await getLinkedStudent(req.authUser.id);
      if (!st) return res.status(200).json([]);
      const rows = await sql`SELECT homework_id, status, marked_at, parent_finished_at FROM homework_marks WHERE student_id = ${st.id}`;
      return res.status(200).json(rows.map(r => ({ homeworkId: r.homework_id, status: r.status || '', markedAt: r.marked_at, parentFinishedAt: r.parent_finished_at })));
    } catch (e) { log('homework marks mine error:', e); return err(res, 500, 'Something went wrong on the server.'); }
  });

  app.post('/api/homework-marks/:id/finished', async (req, res) => {
    try {
      if (!req.authUser || !parentRoles.includes(req.authUser.role)) return err(res, 403, 'Only a Student/Parent login can do this.');
      const st = await getLinkedStudent(req.authUser.id);
      if (!st) return err(res, 400, 'This login is not linked to a student record yet — ask your Admin.');
      const h = await getHomework(req.params.id);
      if (!h) return err(res, 404, 'Homework not found.');
      if (h.class_name !== st.class_name || (h.section && h.section !== st.section)) return err(res, 403, 'This homework is not for your child.');
      if (!Number(h.allow_finished)) return err(res, 403, 'The teacher has not turned this on for this homework.');
      const on = (req.body || {}).finished !== false;
      if (on) {
        await sql`INSERT INTO homework_marks (homework_id, student_id, parent_finished_at, parent_finished_by) VALUES (${h.id}, ${st.id}, CURRENT_TIMESTAMP, ${req.authUser.id})
          ON DUPLICATE KEY UPDATE parent_finished_at = CURRENT_TIMESTAMP, parent_finished_by = VALUES(parent_finished_by)`;
      } else {
        await sql`UPDATE homework_marks SET parent_finished_at = NULL, parent_finished_by = NULL WHERE homework_id = ${h.id} AND student_id = ${st.id}`;
      }
      return res.status(200).json({ ok: true, finished: on });
    } catch (e) { log('homework finished error:', e); return err(res, 500, 'Something went wrong on the server.'); }
  });

  // ---- staff: summary for the Homework tab (counts per homework, unmarked list, repeat list) ----
  app.get('/api/homework-marks-summary', async (req, res) => {
    try {
      if (!req.authUser || !staffRoles.includes(req.authUser.role)) return err(res, 403, 'Not available for this account.');
      if (!(await checkModuleAccess(req, res, ['syllabus']))) return;
      const scope = req.authUser.role === 'Teacher' ? await getTeacherScope(req.authUser.id) : null;
      const may = async (h) => !scope || await teacherMayTeach(scope, itemOf(h));
      const today = dayStr(new Date());
      const since = dayStr(new Date(Date.now() - UNMARKED_LOOKBACK_DAYS * 864e5));
      const hws = (await sql`SELECT * FROM homework_items WHERE (due_date IS NOT NULL AND due_date >= ${since}) OR (due_date IS NULL AND assigned_date >= ${since})`);
      const mine = []; for (const h of hws) if (await may(h)) mine.push(h);
      const markCounts = await sql`SELECT homework_id, COUNT(*) AS n FROM homework_marks WHERE status IS NOT NULL GROUP BY homework_id`;
      const mc = {}; markCounts.forEach(r => { mc[r.homework_id] = Number(r.n); });
      const sc = await sql`SELECT class_name, section, COUNT(*) AS n FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active') GROUP BY class_name, section`;
      const totalFor = (h) => sc.filter(r => r.class_name === h.class_name && (!h.section || r.section === h.section)).reduce((a, r) => a + Number(r.n), 0);
      const counts = {}; mine.forEach(h => { counts[h.id] = { marked: mc[h.id] || 0, total: totalFor(h) }; });
      const unmarked = mine.filter(h => (h.due_date || h.assigned_date) <= today && !(mc[h.id] > 0) && totalFor(h) > 0)
        .map(h => ({ id: h.id, className: h.class_name, section: h.section || '', subject: h.subject, title: h.title, dueDate: h.due_date || '', staffId: h.staff_id || '' }));
      // Management only: every homework due so far with its marking state, for the Staff Command Centre tracker.
      const items = scope ? undefined : mine.filter(h => (h.due_date || h.assigned_date) <= today && totalFor(h) > 0)
        .map(h => ({ id: h.id, staffId: h.staff_id || '', className: h.class_name, section: h.section || '', subject: h.subject, title: h.title, dueDate: h.due_date || '', assignedDate: h.assigned_date || '', marked: mc[h.id] || 0, total: totalFor(h) }));
      let repeat = [];
      if (!scope) {
        const from = dayStr(new Date(Date.now() - REPEAT_WINDOW_DAYS * 864e5));
        const rows = await sql`SELECT student_id, status FROM homework_marks WHERE status = 'not_done' AND marked_at >= ${from}`;
        const top = repeatNotDone(rows);
        if (top.length) {
          const stu = await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE deleted_at IS NULL`;
          repeat = top.map(t => { const s = stu.find(x => String(x.id) === String(t.studentId)); return s ? { studentId: t.studentId, name: nameOf(s), className: s.class_name, section: s.section, count: t.count } : null; }).filter(Boolean);
        }
      }
      return res.status(200).json({ counts, unmarked, items, repeat, windowDays: REPEAT_WINDOW_DAYS, repeatMin: REPEAT_NOT_DONE });
    } catch (e) { log('homework marks summary error:', e); return err(res, 500, 'Something went wrong on the server.'); }
  });

  // ---- staff: the marking screen for one homework ----
  app.get('/api/homework-marks/:id', async (req, res) => {
    try {
      const h = await getHomework(req.params.id);
      if (!h) return err(res, 404, 'Homework item not found.');
      if (!(await staffGate(req, res, h, false))) return;
      const stu = await studentsFor(h);
      const marks = await sql`SELECT * FROM homework_marks WHERE homework_id = ${h.id}`;
      const subs = await sql`SELECT student_id, status, created_at FROM student_submissions WHERE homework_id = ${h.id} ORDER BY created_at ASC`;
      const mBy = {}; marks.forEach(m => { mBy[m.student_id] = m; });
      const sBy = {}; subs.forEach(s => { sBy[s.student_id] = s; });
      const allowSubmit = !!Number(h.allow_submit);
      const roster = sortRoster(stu.map(s => {
        const m = mBy[s.id], sub = sBy[s.id];
        return { studentId: s.id, name: nameOf(s), rollNo: rollOf(s), section: s.section || '',
          status: (m && m.status) || '', defaultStatus: defaultStatus({ hasSubmission: !!sub, allowSubmit }),
          submitted: !!sub, submissionStatus: sub ? sub.status : '', parentFinished: !!(m && m.parent_finished_at),
          markedAt: (m && m.marked_at) || null, markedBy: (m && m.marked_by_name) || '' };
      }));
      return res.status(200).json({
        homework: { id: h.id, className: h.class_name, section: h.section || '', subject: h.subject, title: h.title, dueDate: h.due_date || '', allowSubmit, allowFinished: !!Number(h.allow_finished) },
        roster, markedCount: roster.filter(r => r.status).length, photoKeepDays: PHOTO_KEEP_DAYS,
      });
    } catch (e) { log('homework marks get error:', e); return err(res, 500, 'Something went wrong on the server.'); }
  });

  app.put('/api/homework-marks/:id', async (req, res) => {
    try {
      const h = await getHomework(req.params.id);
      if (!h) return err(res, 404, 'Homework item not found.');
      if (!(await staffGate(req, res, h, true))) return;
      const list = Array.isArray((req.body || {}).marks) ? req.body.marks : null;
      if (!list || !list.length) return err(res, 400, 'Nothing to save.');
      if (list.length > 400) return err(res, 400, 'Too many rows.');
      const stu = await studentsFor(h);
      const ok = new Map(stu.map(s => [String(s.id), s]));
      const existing = await sql`SELECT student_id, status FROM homework_marks WHERE homework_id = ${h.id}`;
      const old = {}; existing.forEach(r => { old[r.student_id] = r.status || ''; });
      const who = (req.authUser.name || req.authUser.role || '').toString();
      let saved = 0, changed = 0; const toTell = [];
      for (const m of list) {
        const sid = String(m && m.studentId || ''), status = cleanStatus(m && m.status);
        if (!ok.has(sid) || !status) continue;
        const before = old[sid] || '';
        if (before === status) { saved++; continue; }
        await sql`INSERT INTO homework_marks (homework_id, student_id, status, marked_by, marked_by_name, marked_at) VALUES (${h.id}, ${sid}, ${status}, ${req.authUser.id}, ${who}, CURRENT_TIMESTAMP)
          ON DUPLICATE KEY UPDATE status = VALUES(status), marked_by = VALUES(marked_by), marked_by_name = VALUES(marked_by_name), marked_at = CURRENT_TIMESTAMP`;
        if (isChange(before, status)) {
          changed++;
          await sql`INSERT INTO homework_marks_log (id, homework_id, student_id, old_status, new_status, by_name) VALUES (${'hml_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex')}, ${h.id}, ${sid}, ${before}, ${status}, ${who})`;
        }
        saved++;
        if (status !== 'done') toTell.push({ sid, status });
      }
      if (changed && auditNote) auditNote(who, req.authUser.role, 'PUT', 'homework-marks', h.id, `${changed} mark(s) changed after first save — ${h.class_name} ${h.section || ''} ${h.subject}: ${h.title}`, req.ip);
      res.status(200).json({ ok: true, saved, changed });
      // Tell the parent about "Not done" / "Partly" (only when the mark is new or changed, never on an unchanged re-save).
      for (const t of toTell) {
        const s = ok.get(t.sid);
        parentUserIdsOfStudent(t.sid).then(ids => Promise.all(ids.map(uid => sendPushToUser(uid, {
          title: t.status === 'not_done' ? 'Homework not done' : 'Homework partly done',
          body: `${nameOf(s)}: ${h.subject} — ${h.title}${h.due_date ? ' (due ' + h.due_date + ')' : ''}. Please help your child finish it.`, tag: 'homework', url: '/?view=myprofile' })))).catch(() => {});
      }
    } catch (e) { log('homework marks put error:', e); return err(res, 500, 'Something went wrong on the server.'); }
  });

  // One tap: remind the parents of children who have not uploaded yet (upload homework only; once a day per homework).
  app.post('/api/homework-marks/:id/remind', async (req, res) => {
    try {
      const h = await getHomework(req.params.id);
      if (!h) return err(res, 404, 'Homework item not found.');
      if (!(await staffGate(req, res, h, true))) return;
      if (!Number(h.allow_submit)) return err(res, 400, 'Photo upload is not switched on for this homework.');
      const key = h.id + '|' + dayStr(new Date());
      if (reminded.has(key)) return err(res, 429, 'Reminders for this homework were already sent today.');
      const stu = await studentsFor(h);
      const subs = await sql`SELECT DISTINCT student_id FROM student_submissions WHERE homework_id = ${h.id}`;
      const done = new Set(subs.map(s => String(s.student_id)));
      const pending = stu.filter(s => !done.has(String(s.id)));
      reminded.set(key, true);
      res.status(200).json({ ok: true, reminded: pending.length });
      for (const s of pending) {
        parentUserIdsOfStudent(s.id).then(ids => Promise.all(ids.map(uid => sendPushToUser(uid, {
          title: 'Homework reminder', body: `${nameOf(s)}: please upload ${h.subject} — ${h.title}${h.due_date ? ' (due ' + h.due_date + ')' : ''}.`, tag: 'homework', url: '/?view=myprofile' })))).catch(() => {});
      }
    } catch (e) { log('homework remind error:', e); return err(res, 500, 'Something went wrong on the server.'); }
  });
}
