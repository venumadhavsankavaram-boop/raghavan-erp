import * as H from '../addons/helper-app.js';
const routes = {}; const app = { get: (p, f) => routes['GET ' + p] = f, post: (p, f) => routes['POST ' + p] = f };
const db = { settings: {}, tasks: [], done: [], reports: [], seq: 0 };
const staffRows = [
  { id: 's1', first_name: 'Lakshmi', last_name: 'B', status: 'Active', designation: 'Aya', extra: '{}' },
  { id: 's2', first_name: 'Ravi', last_name: 'K', status: 'Active', designation: 'Teacher', extra: '{}' }];
const sql = async (strs, ...v) => {
  const q = strs.join('?').replace(/\s+/g, ' ');
  if (/^CREATE TABLE/.test(q)) return [];
  if (/SELECT v FROM helperapp_settings/.test(q)) return db.settings[v[0]] != null ? [{ v: db.settings[v[0]] }] : [];
  if (/INSERT INTO helperapp_settings/.test(q)) { db.settings[v[0]] = v[1]; return []; }
  if (/SELECT id, title, active FROM helperapp_tasks/.test(q)) return db.tasks.map(t => ({ ...t }));
  if (/INSERT INTO helperapp_tasks/.test(q)) { db.tasks.push({ id: v[0], title: v[1], sort_no: v[2], active: v.length > 3 ? v[3] : 1 }); return []; }
  if (/DELETE FROM helperapp_tasks/.test(q)) { db.tasks = []; return []; }
  if (/SELECT task_id, done_at FROM helperapp_done/.test(q)) return db.done.filter(d => d.staff_id === v[0] && d.day === v[1]);
  if (/SELECT staff_id, task_id, done_at FROM helperapp_done/.test(q)) return db.done.filter(d => d.day === v[0]);
  if (/DELETE FROM helperapp_done/.test(q)) { db.done = db.done.filter(d => !(d.staff_id === v[0] && d.day === v[1] && d.task_id === v[2])); return []; }
  if (/INSERT INTO helperapp_done/.test(q)) { if (!db.done.some(d => d.staff_id === v[0] && d.day === v[1] && d.task_id === v[2])) db.done.push({ staff_id: v[0], day: v[1], task_id: v[2], done_at: new Date() }); return []; }
  if (/SELECT COUNT\(\*\) AS n FROM helperapp_reports/.test(q)) return [{ n: db.reports.filter(r => r.staff_id === v[0]).length }];
  if (/INSERT INTO helperapp_reports/.test(q)) { db.reports.push({ id: v[0], staff_id: v[1], kind: v[2], note: v[3], status: 'Open', created_at: new Date() }); return []; }
  if (/FROM helperapp_reports WHERE staff_id/.test(q)) return db.reports.filter(r => r.staff_id === v[0]);
  if (/FROM helperapp_reports ORDER BY/.test(q)) return db.reports;
  if (/UPDATE helperapp_reports SET status = 'Done'/.test(q)) { const r = db.reports.find(x => x.id === v[1]); if (r && r.status === 'Open') { r.status = 'Done'; r.resolved_at = new Date(); r.resolved_by = v[0]; } return []; }
  if (/FROM biometric_punches/.test(q)) return [{ punched_at: new Date() }];
  if (/SELECT first_name, last_name FROM staff WHERE id/.test(q)) return [staffRows.find(s => s.id === v[0])];
  if (/SELECT id, first_name, last_name, designation, status FROM staff/.test(q)) return staffRows;
  if (/SELECT id FROM staff/.test(q)) return staffRows.map(s => ({ id: s.id }));
  throw new Error('unexpected sql: ' + q);
};
let on = true, allow = true, bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL', m); } else console.log('ok -', m); };
const users = { admin: { id: 'ua', role: 'Admin', name: 'Admin' }, aya: { id: 'u1', role: 'Staff' }, teacher: { id: 'u2', role: 'Teacher' } };
const link = { ua: null, u1: { id: 's1' }, u2: { id: 's2' } };
H.installRoutes(app, { sql, addonOn: () => on, checkModuleAccess: async (req, res) => { if (allow) return true; res.status(403).json({ error: 'no' }); return false; }, crypto: (await import('node:crypto')).default, log: () => {}, getMyStaffRow: async (id) => link[id] });
const call = async (k, who, body = {}, query = {}) => { let out; const res = { status(c) { this.c = c; return this; }, json(b) { out = { c: this.c || 200, b }; } }; await routes[k]({ authUser: users[who], body, query }, res); return out; };

// add-on off: everything is closed
on = false; ok((await call('GET /api/helper/me', 'aya')).c === 403, 'add-on off: helper page closed');
ok((await call('GET /api/helper/status', 'aya')).b.enabled === false, 'add-on off: status says disabled');
on = true;
// not a helper yet
ok((await call('GET /api/helper/me', 'aya')).c === 403, 'staff who is not listed as a helper is refused');
// manager lists her
const man = await call('GET /api/helper/manage', 'admin');
ok(man.c === 200 && man.b.tasks.length >= 4 && man.b.staff.find(s => s.id === 's1').suggested === true && man.b.staff.find(s => s.id === 's2').suggested === false, 'office screen: starter duties, Aya suggested, teacher not');
ok((await call('POST /api/helper/manage/staff', 'aya', { ids: ['s1'] })).c === 403, 'a helper cannot choose helpers');
ok((await call('POST /api/helper/manage/staff', 'admin', { ids: ['s1', 'nobody'] })).c === 200 && JSON.parse(db.settings.helpers).join() === 's1', 'Admin lists her; unknown ids ignored');
// her page
let me = await call('GET /api/helper/me', 'aya');
ok(me.c === 200 && me.b.name === 'Lakshmi B' && me.b.progress.total >= 4 && me.b.progress.done === 0 && me.b.punches.length === 1, 'her page: name, duties, punches');
ok(!JSON.stringify(me.b).includes('Ravi') && !('students' in me.b), 'her page carries no other staff or student data');
ok((await call('GET /api/helper/me', 'teacher')).c === 403, 'a teacher is refused');
// ticking
const t0 = me.b.progress.items[0].id;
ok((await call('POST /api/helper/tick', 'aya', { taskId: 'zzz' })).c === 400, 'unknown duty is refused');
await call('POST /api/helper/tick', 'aya', { taskId: t0 }); await call('POST /api/helper/tick', 'aya', { taskId: t0 });
me = await call('GET /api/helper/me', 'aya');
ok(me.b.progress.done === 1 && db.done.length === 1, 'tick once, twice = still one tick');
await call('POST /api/helper/tick', 'aya', { taskId: t0, done: false });
ok((await call('GET /api/helper/me', 'aya')).b.progress.done === 0, 'she can un-tick');
await call('POST /api/helper/tick', 'aya', { taskId: t0 });
ok((await call('GET /api/helper/manage', 'admin')).b.staff.find(s => s.id === 's1').words === '1 of 5 done', 'office sees her progress');
// reports
ok((await call('POST /api/helper/report', 'aya', { kind: 'Made up' })).c === 400, 'report needs a real kind');
ok((await call('POST /api/helper/report', 'aya', { kind: 'Water problem', note: 'Class 5 tap' })).c === 200, 'report sent');
let m2 = await call('GET /api/helper/manage', 'admin'); const rid = m2.b.reports[0].id;
ok(m2.b.reports.length === 1 && m2.b.reports[0].by === 'Lakshmi B' && m2.b.reports[0].status === 'Open', 'office sees it, Open');
ok((await call('POST /api/helper/manage/report', 'aya', { id: rid })).c === 403, 'helper cannot close a report');
await call('POST /api/helper/manage/report', 'admin', { id: rid });
ok((await call('GET /api/helper/manage', 'admin')).b.reports[0].status === 'Done', 'Admin marks it done');
for (let i = 0; i < 25; i++) await call('POST /api/helper/report', 'aya', { kind: 'Other' });
ok((await call('POST /api/helper/report', 'aya', { kind: 'Other' })).c === 429, 'report spam is capped');
// duty list
ok((await call('POST /api/helper/manage/tasks', 'admin', { tasks: [] })).c === 400, 'list cannot be emptied');
ok((await call('POST /api/helper/manage/tasks', 'admin', { tasks: [{ id: t0, title: 'Sweep', active: true }, { title: 'Water tank', active: true }, { title: 'Old', active: false }] })).c === 200, 'Admin saves the list');
me = await call('GET /api/helper/me', 'aya');
ok(me.b.progress.total === 2 && me.b.progress.done === 1, 'switched-off duty is hidden; her tick on a kept duty stays');
// office without staff module access
allow = false; ok((await call('GET /api/helper/manage', 'admin')).c === 403, 'needs Staff module access to open the office screen');
process.exit(bad ? 1 : 0);
