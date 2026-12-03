// Follow-up Hub: an optional add-on on top of Parent Desk (it is NOT part of any standard module).
// A "case" is one concern about a child that is handed to one or more teachers, with a due date. The case moves
//   sent -> seen -> working -> done (teacher must write what was done) -> reviewed by Admin / Principal (worked / needs more / close)
// and the system nudges the teacher, escalates overdue cases, and shows proof (attendance before and after).
// Cases live in the same teacher_inputs table the standard Parent Desk already uses, so nothing existing is moved or lost.
// All the decisions (stages, nudges, scorecards, suggestions) are plain functions here so they can be tested without a database.

export const ADDON = { id: 'followup', moduleKey: 'followup', kvKeys: [], scripts: ['98-followup-hub.js'] };

const DAY = 86400000;
export const ACTIVE = ['sent', 'seen', 'working'];
export const PRIORITIES = ['normal', 'high'];
export const KINDS = ['academic', 'behaviour', 'attendance', 'encouragement'];
export const MIN_DONE_NOTE = 8;
export const MIN_PLAN_NOTE = 5;

const ymd = (v) => {
  if (!v) return '';
  if (v instanceof Date) return isNaN(v) ? '' : v.toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
};
export const toMs = (v) => {            // database times are UTC
  if (!v) return 0;
  if (v instanceof Date) return v.getTime();
  const s = String(v);
  const t = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
  return isNaN(t) ? 0 : t;
};
export const dayNo = (iso) => Math.floor(Date.parse(iso + 'T00:00:00Z') / DAY);
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

/** Everything the screens need to know about one case, worked out from its row. */
export function derive(row, today, nowMs) {
  const created = toMs(row.created_at);
  const createdDay = created ? new Date(created).toISOString().slice(0, 10) : today;
  let due = ymd(row.due_date), dueAssumed = false;
  if (!due) { due = addDays(createdDay, 7); dueAssumed = true; }        // cases raised before the Hub had no due date
  const status = row.status;
  const active = ACTIVE.includes(status);
  const review = row.review_status || '';
  const daysToDue = dayNo(due) - dayNo(today);
  const unseenDays = status === 'sent' && created ? Math.floor((nowMs - created) / DAY) : 0;
  let stage = status;
  if (status === 'done') stage = review ? 'reviewed' : 'awaiting_review';
  if (status === 'closed') stage = 'closed';
  const doneAt = toMs(row.done_at), seenAt = toMs(row.seen_at);
  return {
    stage, active, due, dueAssumed, daysToDue,
    overdue: active && daysToDue < 0,
    overdueBy: active && daysToDue < 0 ? -daysToDue : 0,
    dueSoon: active && daysToDue >= 0 && daysToDue <= 1,
    unseenDays,
    needsMore: active && review === 'needs_more',
    awaitingReview: status === 'done' && !review,
    seenHours: seenAt && created ? Math.max(0, Math.round((seenAt - created) / 3600000)) : null,
    doneDays: doneAt && created ? Math.max(0, Math.round((doneAt - created) / DAY)) : null,
    doneOnTime: doneAt ? (new Date(doneAt).toISOString().slice(0, 10) <= due) : null,
    recheckDue: !!ymd(row.recheck_on) && ymd(row.recheck_on) <= today && (status === 'done' || status === 'closed'),
  };
}

/** What (if anything) to send today for one active case. Never more than once a day per case. */
export function nudgePlan(row, today, nowMs) {
  const d = derive(row, today, nowMs);
  const none = { teacher: null, escalate: false };
  if (!d.active) return none;
  if (!row.due_date) return none;   // cases raised before the Hub existed have no due date: shown on screen, but never chased automatically
  const nudgedToday = row.nudged_at && new Date(toMs(row.nudged_at)).toISOString().slice(0, 10) === today;
  let teacher = null;
  if (d.overdue) teacher = 'overdue';
  else if (d.unseenDays >= 2) teacher = 'unseen';
  else if (d.dueSoon) teacher = 'due_soon';
  return { teacher: nudgedToday ? null : teacher, escalate: d.overdueBy >= 3 && !row.escalated_at };
}

/** Teacher actions. Returns {error} or {set} (the columns to change). */
export function validateAct(row, body, nowSql) {
  const act = String((body || {}).action || '');
  const note = String((body || {}).note || '').replace(/\u0000/g, '').trim();
  if (row.status === 'withdrawn' || row.status === 'closed') return { error: 'This case is closed.' };
  if (act === 'seen') return row.status === 'sent' ? { set: { status: 'seen', seen_at: nowSql } } : { set: {} };
  if (act === 'working') {
    if (row.status === 'done') return { error: 'You already marked this done. It is waiting for review.' };
    if (note.length < MIN_PLAN_NOTE) return { error: 'Write your plan in a few words (what you will do for this child).' };
    return { set: { status: 'working', seen_at: row.seen_at ? undefined : nowSql, working_at: nowSql, plan_note: note.slice(0, 1000) } };
  }
  if (act === 'done') {
    if (row.status === 'done') return { error: 'Already marked done.' };
    if (note.length < MIN_DONE_NOTE) return { error: 'Please write what you did for this child (at least a short sentence). A tick alone is not enough.' };
    return { set: { status: 'done', done_at: nowSql, seen_at: row.seen_at ? undefined : nowSql, reply: note.slice(0, 1000), review_status: null } };
  }
  return { error: 'Nothing to change.' };
}

/** Admin / Principal review of a finished case. */
export function validateReview(row, body, today) {
  const verdict = String((body || {}).verdict || '');
  const note = String((body || {}).note || '').replace(/\u0000/g, '').trim().slice(0, 1000);
  if (row.status !== 'done') return { error: 'Only a case the teacher has marked done can be reviewed.' };
  if (!['worked', 'needs_more', 'close'].includes(verdict)) return { error: 'Choose Worked, Needs more or Close.' };
  const recheck = /^\d{4}-\d{2}-\d{2}$/.test(String((body || {}).recheckOn || '')) && String(body.recheckOn) > today ? String(body.recheckOn) : null;
  if (verdict === 'needs_more') {
    if (note.length < 3) return { error: 'Tell the teacher what more is needed.' };
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String((body || {}).newDue || '')) && String(body.newDue) >= today ? String(body.newDue) : addDays(today, 7);
    return { set: { status: 'seen', review_status: 'needs_more', review_note: note, due_date: due, escalated_at: null, nudged_at: null, done_at: null }, reopen: true, due };
  }
  return { set: { status: 'closed', review_status: verdict === 'worked' ? 'worked' : 'closed', review_note: note, recheck_on: recheck } };
}

/** One line per teacher for the scorecard (cases raised for the teacher, not withdrawn). */
export function scorecards(rows, today, nowMs) {
  const by = new Map();
  for (const r of rows) {
    if (r.status === 'withdrawn') continue;
    const d = derive(r, today, nowMs);
    const k = r.staff_id;
    const c = by.get(k) || { staffId: k, staffName: r.staff_name || '', total: 0, active: 0, overdue: 0, awaitingReview: 0, finished: 0, onTime: 0, worked: 0, needsMore: 0, seenFast: 0, seenCount: 0, _doneDays: 0, _doneN: 0 };
    c.total++;
    if (d.active) c.active++;
    if (d.overdue) c.overdue++;
    if (d.awaitingReview) c.awaitingReview++;
    if (d.needsMore) c.needsMore++;
    if (r.review_status === 'worked') c.worked++;
    if (r.status === 'done' || r.status === 'closed') {
      c.finished++;
      if (d.doneOnTime) c.onTime++;
      if (d.doneDays != null) { c._doneDays += d.doneDays; c._doneN++; }
    }
    if (d.seenHours != null) { c.seenCount++; if (d.seenHours <= 48) c.seenFast++; }
    by.set(k, c);
  }
  return Array.from(by.values()).map(c => ({
    staffId: c.staffId, staffName: c.staffName, total: c.total, active: c.active, overdue: c.overdue, awaitingReview: c.awaitingReview,
    needsMore: c.needsMore, finished: c.finished, worked: c.worked,
    onTimePct: c.finished ? Math.round(100 * c.onTime / c.finished) : null,
    seenFastPct: c.seenCount ? Math.round(100 * c.seenFast / c.seenCount) : null,
    avgDaysToDone: c._doneN ? Math.round(10 * c._doneDays / c._doneN) / 10 : null,
  })).sort((a, b) => b.overdue - a.overdue || b.active - a.active || a.staffName.localeCompare(b.staffName));
}

/** Percent present from attendance records (Leave and unknown statuses are not counted). */
export function attendancePct(records) {
  let p = 0, t = 0;
  for (const r of records) { const s = String(r.status || ''); if (s === 'Present' || s === 'Late') { p++; t++; } else if (s === 'Absent') t++; }
  return { present: p, marked: t, pct: t ? Math.round(100 * p / t) : null };
}

/** Children who may need a case: absent several school days in a row, or low attendance over the last 30 days. */
export function suggestFromAttendance(recordsByStudent, today) {
  const out = [];
  for (const [studentId, recs] of recordsByStudent) {
    const byDate = new Map();
    for (const r of recs) { const d = String(r.date || '').slice(0, 10); if (!d) continue; const a = byDate.get(d) || { present: false, absent: false }; const s = String(r.status || ''); if (s === 'Present' || s === 'Late') a.present = true; if (s === 'Absent') a.absent = true; byDate.set(d, a); }
    const days = Array.from(byDate.keys()).sort().reverse();
    let streak = 0;
    for (const d of days) { const a = byDate.get(d); if (a.absent && !a.present) streak++; else if (a.present) break; }
    const win = recs.filter(r => String(r.date || '').slice(0, 10) >= addDays(today, -30));
    const att = attendancePct(win);
    if (streak >= 3) out.push({ studentId, reason: 'absent_streak', detail: `Absent ${streak} school days in a row`, severity: streak >= 5 ? 2 : 1, pct: att.pct });
    else if (att.marked >= 12 && att.pct != null && att.pct < 75) out.push({ studentId, reason: 'low_attendance', detail: `Present only ${att.pct}% of the last 30 days`, severity: att.pct < 60 ? 2 : 1, pct: att.pct });
  }
  return out.sort((a, b) => b.severity - a.severity);
}

export function overviewCounts(cases) {
  const c = { open: 0, overdue: 0, dueSoon: 0, unseen: 0, awaitingReview: 0, needsMore: 0, closedThisMonth: 0 };
  for (const x of cases) {
    if (x.active) c.open++;
    if (x.overdue) c.overdue++;
    if (x.dueSoon) c.dueSoon++;
    if (x.status === 'sent') c.unseen++;
    if (x.awaitingReview) c.awaitingReview++;
    if (x.needsMore) c.needsMore++;
  }
  return c;
}

// ----------------------------------------------------------------------------------------------------------------------
// Routes. Everything goes through one guard: the school must have the add-on, then the same Parent Desk permission the
// standard "inputs for teachers" feature already uses (Admin always; Principal by default; others only if Admin allows).
// ----------------------------------------------------------------------------------------------------------------------
export function installRoutes(app, d) {
  const { sql, addonOn, deskGuard, holdMessage, auditNote, sendPushToUser, getStaffUserId, getMyStaffRow, notifyUsersByRole, todayInSchoolTz, schoolHour, addColumnIfMissing, inputEnsureTable, deskEnsureTable, remEnsureTable, shapeDeskNote, crypto, log } = d;
  let ready = false;
  async function ensure() {
    if (ready) return;
    await inputEnsureTable(); await deskEnsureTable(); await remEnsureTable();
    for (const col of ['priority VARCHAR(10) NULL', 'due_date DATE NULL', 'working_at DATETIME NULL', 'plan_note TEXT NULL', 'review_status VARCHAR(12) NULL', 'review_note TEXT NULL',
      'reviewed_by_name TEXT NULL', 'reviewed_at DATETIME NULL', 'recheck_on DATE NULL', 'nudged_at DATETIME NULL', 'escalated_at DATETIME NULL', 'reopened INT NULL',
      'baseline_pct INT NULL', 'parent_informed_on DATE NULL', 'parent_note TEXT NULL', 'source VARCHAR(20) NULL']) {
      await addColumnIfMissing('teacher_inputs', col);
    }
    await sql`CREATE TABLE IF NOT EXISTS followup_dismissed (student_id VARCHAR(191) NOT NULL, reason VARCHAR(30) NOT NULL, dismissed_on DATE NOT NULL, by_name TEXT, PRIMARY KEY (student_id, reason))`;
    ready = true;
  }
  const open = (req, res) => {
    if (!addonOn(ADDON.id)) { res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true }); return false; }
    return true;
  };
  const mgr = async (req, res, action) => open(req, res) && await deskGuard(req, res, 'inputs', action || 'view');
  const nowMs = () => Date.now();
  const shape = (r, today) => {
    const x = derive(r, today, nowMs());
    return {
      id: r.id, studentId: r.student_id, studentName: r.student_name, className: r.class_name, section: r.section, staffId: r.staff_id, staffName: r.staff_name,
      kind: r.kind, text: r.text, status: r.status, priority: r.priority || 'normal', by: r.created_by_name || '', createdAt: r.created_at, seenAt: r.seen_at || null, workingAt: r.working_at || null,
      doneAt: r.done_at || null, reply: r.reply || '', planNote: r.plan_note || '', due: x.due, dueAssumed: x.dueAssumed, reviewStatus: r.review_status || '', reviewNote: r.review_note || '',
      reviewedBy: r.reviewed_by_name || '', reviewedAt: r.reviewed_at || null, recheckOn: ymd(r.recheck_on), reopened: Number(r.reopened) || 0, baselinePct: r.baseline_pct == null ? null : Number(r.baseline_pct),
      parentInformedOn: ymd(r.parent_informed_on), parentNote: r.parent_note || '', source: r.source || 'manual',
      stage: x.stage, active: x.active, overdue: x.overdue, overdueBy: x.overdueBy, dueSoon: x.dueSoon, daysToDue: x.daysToDue, unseenDays: x.unseenDays, needsMore: x.needsMore,
      awaitingReview: x.awaitingReview, seenHours: x.seenHours, doneDays: x.doneDays, doneOnTime: x.doneOnTime, recheckDue: x.recheckDue,
    };
  };
  const fail = (res, e, what) => { (log || console.error)(`followup ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const lastDays = (today, n) => addDays(today, -n);
  async function attendanceFor(studentId, from) {
    const rows = await sql`SELECT date, status FROM attendance_records WHERE student_id = ${studentId} AND date >= ${from}`;
    return attendancePct(rows);
  }

  // ---- management: everything on one screen ----
  app.get('/api/followup/overview', async (req, res) => {
    try {
      if (!(await mgr(req, res))) return; await ensure();
      const today = todayInSchoolTz();
      const rows = await sql`SELECT * FROM teacher_inputs WHERE status <> 'withdrawn' ORDER BY created_at DESC LIMIT 800`;
      const cases = rows.map(r => shape(r, today));
      const notes = await sql`SELECT n.*, s.first_name, s.last_name, s.class_name, s.section FROM parent_desk_notes n LEFT JOIN students s ON s.id = n.student_id WHERE n.status = 'open' AND n.follow_up IS NOT NULL AND n.follow_up <= ${addDays(today, 3)} ORDER BY n.follow_up ASC LIMIT 100`;
      const dueNotes = notes.map(n => Object.assign(shapeDeskNote(n), { studentName: `${n.last_name || ''} ${n.first_name || ''}`.trim(), className: n.class_name, section: n.section, overdue: ymd(n.follow_up) < today }));
      const rems = await sql`SELECT * FROM parent_reminders WHERE status = 'scheduled' ORDER BY send_on ASC LIMIT 50`;
      const reminders = rems.map(r => ({ id: r.id, studentId: r.student_id, studentName: r.student_name, text: r.text, sendOn: ymd(r.send_on), by: r.created_by_name || '' }));
      return res.status(200).json({ today, cases, counts: overviewCounts(cases), teachers: scorecards(rows, today, nowMs()), dueNotes, reminders });
    } catch (e) { return fail(res, e, 'overview'); }
  });

  // ---- management: raise a case ----
  app.post('/api/followup/cases', async (req, res) => {
    try {
      if (!(await mgr(req, res, 'create'))) return; await ensure();
      const b = req.body || {};
      if (await holdMessage(req, res, 'input', `Follow-up case for teacher(s): ${String(b.text || '').slice(0, 120)}`, (b.staffIds || []).length)) return;
      const today = todayInSchoolTz();
      const studentId = String(b.studentId || '').slice(0, 191);
      const kind = KINDS.includes(b.kind) ? b.kind : 'academic';
      const priority = PRIORITIES.includes(b.priority) ? b.priority : 'normal';
      const text = String(b.text || '').replace(/\u0000/g, '').trim().slice(0, 2000);
      const staffIds = [...new Set((Array.isArray(b.staffIds) ? b.staffIds : []).map(x => String(x).slice(0, 191)).filter(Boolean))].slice(0, 12);
      let due = /^\d{4}-\d{2}-\d{2}$/.test(String(b.due || '')) ? String(b.due) : addDays(today, 7);
      if (due < today) due = today;
      if (due > addDays(today, 120)) due = addDays(today, 120);
      if (!studentId) return res.status(400).json({ error: 'Choose a student.' });
      if (!staffIds.length) return res.status(400).json({ error: 'Choose at least one teacher.' });
      if (!text) return res.status(400).json({ error: 'Please write what the teacher should do or watch for.' });
      const st = await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE id = ${studentId} AND deleted_at IS NULL`;
      if (!st.length) return res.status(404).json({ error: 'Student not found.' });
      const kid = st[0]; const kidName = `${kid.last_name} ${kid.first_name}`.trim();
      let baseline = null; try { baseline = (await attendanceFor(studentId, lastDays(today, 30))).pct; } catch (e) {}
      const parentOn = /^\d{4}-\d{2}-\d{2}$/.test(String(b.parentInformedOn || '')) ? String(b.parentInformedOn) : null;
      const parentNote = String(b.parentNote || '').replace(/\u0000/g, '').trim().slice(0, 500) || null;
      const source = b.source === 'suggested' ? 'suggested' : 'manual';
      const made = [], noLogin = [];
      for (const staffId of staffIds) {
        const sr = await sql`SELECT id, first_name, last_name FROM staff WHERE id = ${staffId}`;
        if (!sr.length) continue;
        const staffName = `${sr[0].first_name || ''} ${sr[0].last_name || ''}`.trim();
        const id = 'ti_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
        await sql`INSERT INTO teacher_inputs (id, student_id, student_name, class_name, section, staff_id, staff_name, kind, text, created_by, created_by_name, priority, due_date, baseline_pct, parent_informed_on, parent_note, source)
                  VALUES (${id}, ${studentId}, ${kidName}, ${kid.class_name}, ${kid.section}, ${staffId}, ${staffName}, ${kind}, ${text}, ${req.authUser.id}, ${req.authUser.name}, ${priority}, ${due}, ${baseline}, ${parentOn}, ${parentNote}, ${source})`;
        made.push(shape((await sql`SELECT * FROM teacher_inputs WHERE id = ${id}`)[0], today));
        const uid = await getStaffUserId(staffId).catch(() => null);
        if (!uid) noLogin.push(staffName);
        else sendPushToUser(uid, { title: `${priority === 'high' ? 'Important: ' : ''}Follow-up for ${kidName}`, body: `${req.authUser.name}: ${text.slice(0, 110)} (please reply by ${due})`, tag: 'followup-case', url: '/?view=myday' }).catch(() => {});
      }
      if (!made.length) return res.status(400).json({ error: 'Could not find those teachers.' });
      if (source === 'suggested') { try { await sql`DELETE FROM followup_dismissed WHERE student_id = ${studentId}`; } catch (e) {} }
      auditNote(req.authUser.name, req.authUser.role, 'POST', 'followup-cases', studentId, `case raised for ${made.length} teacher(s), due ${due}`, null);
      return res.status(201).json({ cases: made, noLogin });
    } catch (e) { return fail(res, e, 'create'); }
  });

  // ---- management: review a finished case ----
  app.put('/api/followup/cases/:id/review', async (req, res) => {
    try {
      if (!(await mgr(req, res, 'edit'))) return; await ensure();
      const today = todayInSchoolTz();
      const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
      if (!rows.length) return res.status(404).json({ error: 'Not found.' });
      const r = validateReview(rows[0], req.body, today);
      if (r.error) return res.status(400).json({ error: r.error });
      const s = r.set;
      await sql`UPDATE teacher_inputs SET status = ${s.status}, review_status = ${s.review_status}, review_note = ${s.review_note}, reviewed_by_name = ${req.authUser.name}, reviewed_at = now(),
                due_date = ${s.due_date !== undefined ? s.due_date : (rows[0].due_date || null)}, recheck_on = ${s.recheck_on !== undefined ? s.recheck_on : (rows[0].recheck_on || null)},
                escalated_at = ${s.escalated_at !== undefined ? s.escalated_at : (rows[0].escalated_at || null)}, nudged_at = ${s.nudged_at !== undefined ? s.nudged_at : (rows[0].nudged_at || null)},
                done_at = ${s.done_at !== undefined ? s.done_at : (rows[0].done_at || null)}, reopened = ${(Number(rows[0].reopened) || 0) + (r.reopen ? 1 : 0)} WHERE id = ${req.params.id}`;
      if (r.reopen) { const uid = await getStaffUserId(rows[0].staff_id).catch(() => null); if (uid) sendPushToUser(uid, { title: `More needed for ${rows[0].student_name}`, body: `${req.authUser.name}: ${s.review_note.slice(0, 110)} (new date ${r.due})`, tag: 'followup-case', url: '/?view=myday' }).catch(() => {}); }
      auditNote(req.authUser.name, req.authUser.role, 'PUT', 'followup-cases', req.params.id, `review: ${(req.body || {}).verdict}`, null);
      return res.status(200).json(shape((await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`)[0], today));
    } catch (e) { return fail(res, e, 'review'); }
  });

  // ---- management: change due date / priority, record that the parent was told, nudge now ----
  app.put('/api/followup/cases/:id/edit', async (req, res) => {
    try {
      if (!(await mgr(req, res, 'edit'))) return; await ensure();
      const today = todayInSchoolTz(); const b = req.body || {};
      const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
      if (!rows.length || rows[0].status === 'withdrawn') return res.status(404).json({ error: 'Not found.' });
      const cur = rows[0];
      const due = /^\d{4}-\d{2}-\d{2}$/.test(String(b.due || '')) && String(b.due) >= today ? String(b.due) : (cur.due_date || null);
      const priority = PRIORITIES.includes(b.priority) ? b.priority : (cur.priority || 'normal');
      const pOn = b.parentInformedOn === '' ? null : (/^\d{4}-\d{2}-\d{2}$/.test(String(b.parentInformedOn || '')) ? String(b.parentInformedOn) : (cur.parent_informed_on || null));
      const pNote = b.parentNote !== undefined ? (String(b.parentNote).replace(/\u0000/g, '').trim().slice(0, 500) || null) : (cur.parent_note || null);
      await sql`UPDATE teacher_inputs SET due_date = ${due}, priority = ${priority}, parent_informed_on = ${pOn}, parent_note = ${pNote}, escalated_at = ${due !== (ymd(cur.due_date) || null) ? null : (cur.escalated_at || null)} WHERE id = ${req.params.id}`;
      return res.status(200).json(shape((await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`)[0], today));
    } catch (e) { return fail(res, e, 'edit'); }
  });
  app.put('/api/followup/cases/:id/nudge', async (req, res) => {
    try {
      if (!(await mgr(req, res, 'edit'))) return; await ensure();
      const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
      if (!rows.length || !ACTIVE.includes(rows[0].status)) return res.status(404).json({ error: 'Only an open case can be nudged.' });
      const last = toMs(rows[0].nudged_at);
      if (last && nowMs() - last < 3600000) return res.status(429).json({ error: 'This teacher was reminded less than an hour ago.' });
      const uid = await getStaffUserId(rows[0].staff_id).catch(() => null);
      if (!uid) return res.status(400).json({ error: `${rows[0].staff_name} has no login yet, so the reminder cannot reach them.` });
      await sendPushToUser(uid, { title: `Reminder: ${rows[0].student_name}`, body: `${req.authUser.name} asks for an update on this follow-up.`, tag: 'followup-case', url: '/?view=myday' });
      await sql`UPDATE teacher_inputs SET nudged_at = now() WHERE id = ${req.params.id}`;
      return res.status(200).json({ ok: true });
    } catch (e) { return fail(res, e, 'nudge'); }
  });

  // ---- the teacher's side ----
  app.get('/api/followup/mine', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
      if (!open(req, res)) return; await ensure();
      const me = await getMyStaffRow(req.authUser.id);
      if (!me) return res.status(200).json([]);
      const today = todayInSchoolTz();
      const rows = await sql`SELECT * FROM teacher_inputs WHERE staff_id = ${me.id} AND status <> 'withdrawn' ORDER BY created_at DESC LIMIT 100`;
      const cases = rows.map(r => shape(r, today));
      cases.sort((a, b) => (b.active - a.active) || (a.daysToDue - b.daysToDue));
      return res.status(200).json(cases);
    } catch (e) { return fail(res, e, 'mine'); }
  });
  app.put('/api/followup/cases/:id/act', async (req, res) => {
    try {
      if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
      if (!open(req, res)) return; await ensure();
      const me = await getMyStaffRow(req.authUser.id);
      const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
      if (!rows.length || !me || rows[0].staff_id !== me.id || rows[0].status === 'withdrawn') return res.status(404).json({ error: 'Not found.' });
      const r0 = rows[0];
      const v = validateAct(r0, req.body, 'NOW');
      if (v.error) return res.status(400).json({ error: v.error });
      const s = v.set;
      if (s.status === 'seen') await sql`UPDATE teacher_inputs SET status = 'seen', seen_at = now() WHERE id = ${r0.id}`;
      else if (s.status === 'working') await sql`UPDATE teacher_inputs SET status = 'working', seen_at = COALESCE(seen_at, now()), working_at = now(), plan_note = ${s.plan_note} WHERE id = ${r0.id}`;
      else if (s.status === 'done') {
        await sql`UPDATE teacher_inputs SET status = 'done', done_at = now(), seen_at = COALESCE(seen_at, now()), reply = ${s.reply}, review_status = NULL WHERE id = ${r0.id}`;
        notifyUsersByRole(['Admin', 'Principal'], { title: `Ready to review: ${r0.student_name}`, body: `${r0.staff_name}: ${s.reply.slice(0, 110)}`, tag: 'followup-done', url: '/?view=followup' });
      }
      return res.status(200).json(shape((await sql`SELECT * FROM teacher_inputs WHERE id = ${r0.id}`)[0], todayInSchoolTz()));
    } catch (e) { return fail(res, e, 'act'); }
  });

  // ---- proof: attendance before and since ----
  app.get('/api/followup/cases/:id/evidence', async (req, res) => {
    try {
      if (!(await mgr(req, res))) return; await ensure();
      const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
      if (!rows.length) return res.status(404).json({ error: 'Not found.' });
      const r = rows[0]; const today = todayInSchoolTz();
      const raisedOn = new Date(toMs(r.created_at) || nowMs()).toISOString().slice(0, 10);
      const since = await attendanceFor(r.student_id, raisedOn);
      const recent = await attendanceFor(r.student_id, lastDays(today, 30));
      return res.status(200).json({ raisedOn, before: r.baseline_pct == null ? null : Number(r.baseline_pct), since: since.pct, sinceMarked: since.marked, last30: recent.pct, last30Marked: recent.marked });
    } catch (e) { return fail(res, e, 'evidence'); }
  });

  // ---- one child, everything in time order ----
  app.get('/api/followup/child/:studentId', async (req, res) => {
    try {
      if (!(await mgr(req, res))) return; await ensure();
      const id = String(req.params.studentId).slice(0, 191); const today = todayInSchoolTz();
      const ev = [];
      for (const n of await sql`SELECT * FROM parent_desk_notes WHERE student_id = ${id} ORDER BY created_at DESC LIMIT 100`) ev.push({ at: n.created_at, type: 'log', kind: n.kind, text: n.text, by: n.created_by_name || '', status: n.status });
      for (const r of await sql`SELECT * FROM parent_reminders WHERE student_id = ${id} ORDER BY created_at DESC LIMIT 50`) ev.push({ at: r.created_at, type: 'reminder', text: r.text, by: r.created_by_name || '', status: r.status });
      for (const c of await sql`SELECT * FROM teacher_inputs WHERE student_id = ${id} AND status <> 'withdrawn' ORDER BY created_at DESC LIMIT 100`) {
        ev.push({ at: c.created_at, type: 'case', kind: c.kind, text: `To ${c.staff_name}: ${c.text}`, by: c.created_by_name || '', status: c.status });
        if (c.seen_at) ev.push({ at: c.seen_at, type: 'seen', text: `${c.staff_name} saw the case`, by: c.staff_name });
        if (c.plan_note) ev.push({ at: c.working_at || c.seen_at || c.created_at, type: 'plan', text: `${c.staff_name}'s plan: ${c.plan_note}`, by: c.staff_name });
        if (c.reply && c.done_at) ev.push({ at: c.done_at, type: 'done', text: `${c.staff_name} did: ${c.reply}`, by: c.staff_name });
        if (c.review_status && c.reviewed_at) ev.push({ at: c.reviewed_at, type: 'review', text: `Reviewed: ${({ worked: 'worked', needs_more: 'needs more', closed: 'closed' })[c.review_status] || c.review_status}${c.review_note ? ' — ' + c.review_note : ''}`, by: c.reviewed_by_name || '' });
      }
      ev.sort((a, b) => toMs(b.at) - toMs(a.at));
      return res.status(200).json({ today, events: ev.slice(0, 200) });
    } catch (e) { return fail(res, e, 'child'); }
  });

  // ---- suggested cases (nothing is sent until a person raises the case) ----
  app.get('/api/followup/suggestions', async (req, res) => {
    try {
      if (!(await mgr(req, res))) return; await ensure();
      const today = todayInSchoolTz();
      const recs = await sql`SELECT student_id, date, status FROM attendance_records WHERE date >= ${addDays(today, -30)} AND date <= ${today}`;
      const by = new Map(); for (const r of recs) { const a = by.get(r.student_id) || []; a.push(r); by.set(r.student_id, a); }
      let sug = suggestFromAttendance(by, today);
      if (!sug.length) return res.status(200).json([]);
      const openCases = await sql`SELECT DISTINCT student_id FROM teacher_inputs WHERE kind = 'attendance' AND (status IN ('sent','seen','working') OR (status = 'done' AND review_status IS NULL))`;
      const skip = new Set(openCases.map(x => x.student_id));
      const dis = await sql`SELECT student_id, reason FROM followup_dismissed WHERE dismissed_on >= ${addDays(today, -14)}`;
      const dset = new Set(dis.map(x => x.student_id + '|' + x.reason));
      sug = sug.filter(x => !skip.has(x.studentId) && !dset.has(x.studentId + '|' + x.reason)).slice(0, 40);
      if (!sug.length) return res.status(200).json([]);
      const ids = sug.map(x => x.studentId); const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
      const sts = await sql.query(`SELECT id, first_name, last_name, class_name, section, status FROM students WHERE id IN (${ph}) AND deleted_at IS NULL`, ids);
      const m = new Map(sts.map(s => [s.id, s]));
      return res.status(200).json(sug.filter(x => m.has(x.studentId) && (!m.get(x.studentId).status || String(m.get(x.studentId).status).toLowerCase() === 'active')).map(x => {
        const s = m.get(x.studentId); return Object.assign({}, x, { studentName: `${s.last_name} ${s.first_name}`.trim(), className: s.class_name, section: s.section });
      }));
    } catch (e) { return fail(res, e, 'suggestions'); }
  });
  app.post('/api/followup/suggestions/dismiss', async (req, res) => {
    try {
      if (!(await mgr(req, res, 'edit'))) return; await ensure();
      const b = req.body || {}; const sid = String(b.studentId || '').slice(0, 191); const reason = ['absent_streak', 'low_attendance'].includes(b.reason) ? b.reason : '';
      if (!sid || !reason) return res.status(400).json({ error: 'Nothing to dismiss.' });
      await sql`REPLACE INTO followup_dismissed (student_id, reason, dismissed_on, by_name) VALUES (${sid}, ${reason}, ${todayInSchoolTz()}, ${req.authUser.name})`;
      return res.status(200).json({ ok: true });
    } catch (e) { return fail(res, e, 'dismiss'); }
  });

  // ---- automatic nudges (after 9 am, not after 6 pm; at most one per case per day) ----
  async function nudgeTick() {
    try {
      if (!addonOn(ADDON.id)) return;
      const hour = schoolHour(); if (hour < 9 || hour >= 18) return;
      await ensure();
      const today = todayInSchoolTz();
      const rows = await sql`SELECT * FROM teacher_inputs WHERE status IN ('sent','seen','working') LIMIT 500`;
      const esc = [];
      for (const r of rows) {
        const p = nudgePlan(r, today, nowMs());
        if (p.teacher) {
          const uid = await getStaffUserId(r.staff_id).catch(() => null);
          const x = derive(r, today, nowMs());
          const body = p.teacher === 'overdue' ? `Overdue by ${x.overdueBy} day${x.overdueBy === 1 ? '' : 's'}. Please update.` : p.teacher === 'unseen' ? 'You have not opened this yet.' : 'Due tomorrow or today.';
          if (uid) await sendPushToUser(uid, { title: `Follow-up: ${r.student_name}`, body, tag: 'followup-case', url: '/?view=myday' }).catch(() => {});
          await sql`UPDATE teacher_inputs SET nudged_at = now() WHERE id = ${r.id}`;
        }
        if (p.escalate) { esc.push(r); await sql`UPDATE teacher_inputs SET escalated_at = now() WHERE id = ${r.id}`; }
      }
      if (esc.length) {
        const names = esc.slice(0, 3).map(r => `${r.staff_name} (${r.student_name})`).join(', ');
        notifyUsersByRole(['Admin', 'Principal'], { title: `${esc.length} follow-up${esc.length === 1 ? ' is' : 's are'} 3+ days overdue`, body: names + (esc.length > 3 ? ' and more' : ''), tag: 'followup-escalation', url: '/?view=followup' });
      }
    } catch (e) { (log || console.error)('followup nudge tick failed:', e && e.message); }
  }
  setInterval(nudgeTick, 30 * 60 * 1000);
  setTimeout(nudgeTick, 240 * 1000);
  return { nudgeTick };
}
