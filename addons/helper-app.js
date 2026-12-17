/* Helper (Aya) phone app add-on (optional, plan-gated): a simple phone page for helpers such as an Aya.
   She sees today's punches, ticks the duty list the office has set, reports a problem in one tap and opens the school notices.

   Why it is an add-on
   - Not every school has helpers who need a phone page. It keeps its own side tables and never touches staff, attendance or
     students. Attendance is only READ from the biometric punches (when that add-on is on); nothing is marked from here.
   - Safety: a helper only ever sees and changes her own ticks and her own reports. No student, fee or contact data is sent to her.
   - Admin / Principal choose WHO is a helper, edit the duty list (one list for all helpers) and see who has finished today and
     what problems were reported.
   The phone page is public/helper.html and the office screen is public/modules/96-helper-app-ui.js. The rules below are plain
   functions (unit-tested). */

export const ADDON = {
  id: 'helperapp',
  moduleKey: 'helperapp',
  kvKeys: [],
  scripts: ['96-helper-app-ui.js'],
};

export const REPORT_KINDS = ['Broken bench or furniture', 'Water problem', 'Toilet problem', 'Electricity or fan', 'Needs cleaning supplies', 'Unwell or injured child', 'Other'];
export const REPORT_STATUS = ['Open', 'Done'];
export const MANAGERS = ['Admin', 'Principal'];
export const DEFAULT_TASKS = ['Classrooms swept and mopped', 'Toilets cleaned', 'Drinking water filled', 'Corridors and steps cleaned', 'Dustbins emptied'];

const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
export const cleanTitle = (s) => clip(s, 120);
export const cleanNote = (s) => clip(s, 400);

/** Tidy a list of duties from the office: trims, drops blanks and repeats, keeps order, at most 30. */
export function cleanTasks(list) {
  const seen = new Set(), out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const title = cleanTitle(t && t.title);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    out.push({ id: t && /^[a-z0-9_]{3,40}$/i.test(String(t.id || '')) ? String(t.id) : '', title, active: !t || t.active !== false });
    if (out.length >= 30) break;
  }
  return out;
}

/** Today's progress for one helper: how many active duties are ticked, and when the last one was ticked. */
export function progress(tasks, doneRows) {
  const active = (tasks || []).filter(t => t.active);
  const done = new Map((doneRows || []).map(r => [String(r.task_id), r.done_at]));
  const items = active.map(t => ({ id: t.id, title: t.title, done: done.has(String(t.id)), at: done.get(String(t.id)) || null }));
  const n = items.filter(i => i.done).length;
  let last = null; items.forEach(i => { if (i.at && (!last || new Date(i.at) > new Date(last))) last = i.at; });
  return { items, done: n, total: items.length, complete: items.length > 0 && n === items.length, last };
}

/** Plain words for the office: "3 of 5 done", "All done", "Not started". */
export function progressWords(p) {
  if (!p.total) return 'No duties set';
  if (p.complete) return 'All done';
  if (!p.done) return 'Not started';
  return `${p.done} of ${p.total} done`;
}

export function validReportKind(k) { return REPORT_KINDS.includes(String(k || '')); }

export function installRoutes(app, d) {
  const { sql, addonOn, checkModuleAccess, crypto, log, getMyStaffRow } = d;
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS helperapp_settings (k VARCHAR(40) PRIMARY KEY, v TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS helperapp_tasks (id VARCHAR(40) PRIMARY KEY, title VARCHAR(160) NOT NULL, sort_no INT NOT NULL DEFAULT 0, active TINYINT(1) NOT NULL DEFAULT 1)`;
    await sql`CREATE TABLE IF NOT EXISTS helperapp_done (staff_id VARCHAR(191) NOT NULL, day DATE NOT NULL, task_id VARCHAR(40) NOT NULL, done_at DATETIME NOT NULL, PRIMARY KEY (staff_id, day, task_id))`;
    await sql`CREATE TABLE IF NOT EXISTS helperapp_reports (id VARCHAR(40) PRIMARY KEY, staff_id VARCHAR(191) NOT NULL, kind VARCHAR(60) NOT NULL, note VARCHAR(500), status VARCHAR(12) NOT NULL DEFAULT 'Open', created_at DATETIME NOT NULL, resolved_at DATETIME, resolved_by VARCHAR(120))`;
    ready = true;
  }
  const rnd = (n) => crypto.randomBytes(n).toString('hex');
  const closed = (res) => res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true });
  const fail = (res, e, what) => { (log || console.error)(`helperapp ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const istDay = (ms) => new Date((ms || Date.now()) + 5.5 * 3600e3).toISOString().slice(0, 10);
  const getSet = async (k) => { const r = await sql`SELECT v FROM helperapp_settings WHERE k = ${k}`; return r.length ? r[0].v : null; };
  const putSet = async (k, v) => { await sql`INSERT INTO helperapp_settings (k, v) VALUES (${k}, ${String(v)}) ON DUPLICATE KEY UPDATE v = VALUES(v)`; };
  const helperIds = async () => { try { const a = JSON.parse((await getSet('helpers')) || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; } };
  const loadTasks = async () => {
    let rows = await sql`SELECT id, title, active FROM helperapp_tasks ORDER BY sort_no ASC, title ASC`;
    if (!rows.length && (await getSet('seeded')) !== '1') {   // first use: a starter list the office can edit
      let i = 0; for (const t of DEFAULT_TASKS) await sql`INSERT INTO helperapp_tasks (id, title, sort_no, active) VALUES (${'t_' + rnd(4)}, ${t}, ${i++}, 1)`;
      await putSet('seeded', '1'); rows = await sql`SELECT id, title, active FROM helperapp_tasks ORDER BY sort_no ASC, title ASC`;
    }
    return rows.map(r => ({ id: r.id, title: r.title, active: !!Number(r.active) }));
  };
  const gate = async (req, res) => { if (!addonOn(ADDON.id)) { closed(res); return false; } if (!req.authUser) { res.status(401).json({ error: 'Please sign in.' }); return false; } await ensure(); return true; };
  const manager = async (req, res, write) => {
    if (!(await gate(req, res))) return false;
    if (!(await checkModuleAccess(req, res, ['staff']))) return false;
    if (write && !MANAGERS.includes(req.authUser.role)) { res.status(403).json({ error: 'Only the Admin or Principal can do this.' }); return false; }
    return true;
  };
  // The helper herself: her own staff record, and only if the office has listed her as a helper.
  const me = async (req, res) => {
    if (!(await gate(req, res))) return null;
    const s = await getMyStaffRow(req.authUser.id);
    if (!s || !(await helperIds()).includes(String(s.id))) { res.status(403).json({ error: 'You are not set up as a helper yet. Please tell the school office.' }); return null; }
    return s;
  };
  const nameOf = (r) => `${r.first_name || ''} ${r.last_name || ''}`.trim();

  app.get('/api/helper/status', async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return res.json({ enabled: false });
      if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
      await ensure();
      const s = await getMyStaffRow(req.authUser.id);
      return res.json({ enabled: true, manager: MANAGERS.includes(req.authUser.role), helper: !!(s && (await helperIds()).includes(String(s.id))) });
    } catch (e) { return fail(res, e, 'status'); }
  });

  // ---- the helper's own phone page ----
  app.get('/api/helper/me', async (req, res) => {
    try {
      const s = await me(req, res); if (!s) return;
      const day = istDay(), tasks = await loadTasks();
      const done = await sql`SELECT task_id, done_at FROM helperapp_done WHERE staff_id = ${String(s.id)} AND day = ${day}`;
      const row = (await sql`SELECT first_name, last_name FROM staff WHERE id = ${s.id}`)[0] || {};
      let punches = [];
      try {
        const from = new Date(day + 'T00:00:00+05:30'), to = new Date(from.getTime() + 24 * 3600e3);
        punches = (await sql`SELECT punched_at FROM biometric_punches WHERE staff_id = ${s.id} AND punched_at >= ${from} AND punched_at < ${to} ORDER BY punched_at ASC`).map(r => new Date(r.punched_at).toISOString());
      } catch (e) { punches = []; }
      const mine = (await sql`SELECT id, kind, note, status, created_at FROM helperapp_reports WHERE staff_id = ${String(s.id)} AND created_at >= ${new Date(day + 'T00:00:00+05:30')} ORDER BY created_at DESC LIMIT 20`)
        .map(r => ({ id: r.id, kind: r.kind, note: r.note || '', status: r.status, at: new Date(r.created_at).toISOString() }));
      return res.json({ name: nameOf(row), date: day, progress: progress(tasks, done), punches, reports: mine, kinds: REPORT_KINDS });
    } catch (e) { return fail(res, e, 'me'); }
  });
  app.post('/api/helper/tick', async (req, res) => {
    try {
      const s = await me(req, res); if (!s) return;
      const b = req.body || {}, tasks = (await loadTasks()).filter(t => t.active), t = tasks.find(x => x.id === String(b.taskId || ''));
      if (!t) return res.status(400).json({ error: 'That duty is not on the list any more. Please refresh.' });
      const day = istDay();
      if (b.done === false) await sql`DELETE FROM helperapp_done WHERE staff_id = ${String(s.id)} AND day = ${day} AND task_id = ${t.id}`;
      else await sql`INSERT INTO helperapp_done (staff_id, day, task_id, done_at) VALUES (${String(s.id)}, ${day}, ${t.id}, NOW()) ON DUPLICATE KEY UPDATE done_at = done_at`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'tick'); }
  });
  app.post('/api/helper/report', async (req, res) => {
    try {
      const s = await me(req, res); if (!s) return;
      const b = req.body || {};
      if (!validReportKind(b.kind)) return res.status(400).json({ error: 'Please choose what the problem is.' });
      const day = istDay(), today = await sql`SELECT COUNT(*) AS n FROM helperapp_reports WHERE staff_id = ${String(s.id)} AND created_at >= ${new Date(day + 'T00:00:00+05:30')}`;
      if (Number(today[0].n) >= 20) return res.status(429).json({ error: 'Too many reports today. Please tell the office directly.' });
      await sql`INSERT INTO helperapp_reports (id, staff_id, kind, note, status, created_at) VALUES (${'r_' + rnd(6)}, ${String(s.id)}, ${b.kind}, ${cleanNote(b.note)}, 'Open', NOW())`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'report'); }
  });

  // ---- the office screen (Staff > Attendance > Helper Duties) ----
  app.get('/api/helper/manage', async (req, res) => {
    try {
      if (!(await manager(req, res, false))) return;
      const day = istDay(), tasks = await loadTasks(), ids = await helperIds();
      const staff = (await sql`SELECT id, first_name, last_name, designation, status FROM staff`).filter(r => !r.status || r.status === 'Active');
      const doneRows = await sql`SELECT staff_id, task_id, done_at FROM helperapp_done WHERE day = ${day}`;
      const list = staff.map(r => {
        const mine = doneRows.filter(x => String(x.staff_id) === String(r.id)), p = progress(tasks, mine), en = ids.includes(String(r.id));
        return { id: r.id, name: nameOf(r), designation: r.designation || '', helper: en, suggested: /\b(aya|ayah|helper|attender|cleaner|sweeper|peon)\b/i.test(r.designation || ''), done: p.done, total: p.total, words: en ? progressWords(p) : '', last: p.last ? new Date(p.last).toISOString() : null };
      }).sort((a, b) => (b.helper - a.helper) || a.name.localeCompare(b.name));
      const reports = (await sql`SELECT id, staff_id, kind, note, status, created_at, resolved_at, resolved_by FROM helperapp_reports ORDER BY (status = 'Open') DESC, created_at DESC LIMIT 40`)
        .map(r => ({ id: r.id, by: (list.find(x => String(x.id) === String(r.staff_id)) || {}).name || '—', kind: r.kind, note: r.note || '', status: r.status, at: new Date(r.created_at).toISOString(), resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null, resolvedBy: r.resolved_by || '' }));
      return res.json({ date: day, staff: list, tasks, reports, canEdit: MANAGERS.includes(req.authUser.role), kinds: REPORT_KINDS });
    } catch (e) { return fail(res, e, 'manage'); }
  });
  app.post('/api/helper/manage/staff', async (req, res) => {
    try {
      if (!(await manager(req, res, true))) return;
      const want = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String).slice(0, 200) : [];
      const valid = new Set((await sql`SELECT id FROM staff`).map(r => String(r.id)));
      await putSet('helpers', JSON.stringify(want.filter(x => valid.has(x))));
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'manage staff'); }
  });
  app.post('/api/helper/manage/tasks', async (req, res) => {
    try {
      if (!(await manager(req, res, true))) return;
      const list = cleanTasks(req.body && req.body.tasks);
      if (!list.length) return res.status(400).json({ error: 'Keep at least one duty on the list.' });
      await sql`DELETE FROM helperapp_tasks`;
      let i = 0; for (const t of list) await sql`INSERT INTO helperapp_tasks (id, title, sort_no, active) VALUES (${t.id || 't_' + rnd(4)}, ${t.title}, ${i++}, ${t.active ? 1 : 0})`;
      await putSet('seeded', '1');
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'manage tasks'); }
  });
  app.post('/api/helper/manage/report', async (req, res) => {
    try {
      if (!(await manager(req, res, true))) return;
      const id = String((req.body && req.body.id) || '');
      const r = await sql`UPDATE helperapp_reports SET status = 'Done', resolved_at = NOW(), resolved_by = ${(req.authUser.name || req.authUser.username || req.authUser.role || '').toString().slice(0, 120)} WHERE id = ${id} AND status = 'Open'`;
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'manage report'); }
  });
}
