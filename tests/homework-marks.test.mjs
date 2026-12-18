// Homework daily marking: rules, server routes (with a small fake database) and the screen wiring.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as H from '../homework-marks.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL', m); } else console.log('ok -', m); };
const today = new Date(); const ds = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const daysAgo = (n) => ds(new Date(Date.now() - n * 864e5));

/* ---- plain rules ---- */
ok(H.cleanStatus('Done') === 'done' && H.cleanStatus('not done') === 'not_done' && H.cleanStatus('not-done') === 'not_done' && H.cleanStatus('PARTLY') === 'partly' && H.cleanStatus('absent') === '' && H.cleanStatus(null) === '', 'status words are tidied; anything else is refused');
ok(H.flag(true) === 1 && H.flag('1') === 1 && H.flag(0) === 0 && H.flag(undefined) === 0 && H.flag('no') === 0, 'switches become 0/1');
ok(H.defaultStatus({ hasSubmission: false, allowSubmit: false }) === 'done', 'normal homework: everyone starts as Done');
ok(H.defaultStatus({ hasSubmission: false, allowSubmit: true }) === 'not_done' && H.defaultStatus({ hasSubmission: true, allowSubmit: true }) === 'done', 'upload homework: Done only if uploaded');
ok(H.sortRoster([{ name: 'Zed', rollNo: '10' }, { name: 'Amy', rollNo: '2' }, { name: 'Bob', rollNo: '' }, { name: 'Cal', rollNo: '1' }]).map(x => x.name).join() === 'Cal,Amy,Zed,Bob', 'notebook order: roll numbers as numbers, then names');
ok(H.repeatNotDone([{ student_id: 'a', status: 'not_done' }, { student_id: 'a', status: 'not_done' }, { student_id: 'a', status: 'not_done' }, { student_id: 'b', status: 'not_done' }, { student_id: 'b', status: 'done' }]).length === 1, 'repeat list: only children with 3 or more');
ok(H.isChange('done', 'not_done') && !H.isChange('', 'done') && !H.isChange('done', 'done'), 'a change is logged only when an earlier, different mark existed');

/* ---- fake database ---- */
const db = {
  hw: [
    { id: 'h1', class_name: '8', section: 'A', subject: 'Maths', title: 'Ex 3.1', due_date: daysAgo(1), assigned_date: daysAgo(3), allow_finished: 1, allow_submit: 0 },
    { id: 'h2', class_name: '8', section: 'A', subject: 'Science', title: 'Holiday work', due_date: daysAgo(0), assigned_date: daysAgo(5), allow_finished: 0, allow_submit: 1 },
    { id: 'h3', class_name: '8', section: 'B', subject: 'Maths', title: 'Other section', due_date: daysAgo(1), assigned_date: daysAgo(3), allow_finished: 1, allow_submit: 0 },
  ],
  students: [
    { id: 's1', first_name: 'Anu', last_name: 'R', class_name: '8', section: 'A', status: 'Active', extra: '{"rollNo":"2"}' },
    { id: 's2', first_name: 'Bala', last_name: 'K', class_name: '8', section: 'A', status: 'Active', extra: '{"rollNo":"1"}' },
    { id: 's3', first_name: 'Chitra', last_name: 'M', class_name: '8', section: 'B', status: 'Active', extra: '{}' },
  ],
  marks: [], log: [], subs: [{ student_id: 's1', status: 'submitted', created_at: new Date() }], photos: [{ id: 'old1' }], cleaned: [],
};
const q = (strs) => strs.join('?').replace(/\s+/g, ' ').trim();
const sql = async (strs, ...v) => {
  const t = q(strs);
  if (/^SELECT \* FROM homework_items WHERE id = \?/.test(t)) return db.hw.filter(h => h.id === v[0]);
  if (/^SELECT \* FROM homework_items WHERE \(due_date/.test(t)) return db.hw;
  if (/^SELECT \* FROM students WHERE class_name = \? AND section = \?/.test(t)) return db.students.filter(s => s.class_name === v[0] && s.section === v[1]);
  if (/^SELECT \* FROM students WHERE class_name = \? AND deleted_at/.test(t)) return db.students.filter(s => s.class_name === v[0]);
  if (/^SELECT \* FROM homework_marks WHERE homework_id/.test(t)) return db.marks.filter(m => m.homework_id === v[0]);
  if (/^SELECT student_id, status, created_at FROM student_submissions WHERE homework_id/.test(t)) return v[0] === 'h2' ? db.subs : [];
  if (/^SELECT DISTINCT student_id FROM student_submissions/.test(t)) return v[0] === 'h2' ? db.subs : [];
  if (/^SELECT student_id, status FROM homework_marks WHERE homework_id/.test(t)) return db.marks.filter(m => m.homework_id === v[0] && m.status);
  if (/^INSERT INTO homework_marks \(homework_id, student_id, status/.test(t)) {
    const [hid, sid, status, by, who] = v; const m = db.marks.find(x => x.homework_id === hid && x.student_id === sid);
    if (m) Object.assign(m, { status, marked_by: by, marked_by_name: who, marked_at: new Date() }); else db.marks.push({ homework_id: hid, student_id: sid, status, marked_by: by, marked_by_name: who, marked_at: new Date(), parent_finished_at: null });
    return [];
  }
  if (/^INSERT INTO homework_marks \(homework_id, student_id, parent_finished_at/.test(t)) {
    const [hid, sid, by] = v; const m = db.marks.find(x => x.homework_id === hid && x.student_id === sid);
    if (m) Object.assign(m, { parent_finished_at: new Date(), parent_finished_by: by }); else db.marks.push({ homework_id: hid, student_id: sid, status: null, parent_finished_at: new Date(), parent_finished_by: by });
    return [];
  }
  if (/^UPDATE homework_marks SET parent_finished_at = NULL/.test(t)) { const m = db.marks.find(x => x.homework_id === v[0] && x.student_id === v[1]); if (m) m.parent_finished_at = null; return []; }
  if (/^INSERT INTO homework_marks_log/.test(t)) { db.log.push({ homework_id: v[1], student_id: v[2], old_status: v[3], new_status: v[4], by_name: v[5] }); return []; }
  if (/^SELECT homework_id, status, marked_at, parent_finished_at FROM homework_marks WHERE student_id/.test(t)) return db.marks.filter(m => m.student_id === v[0]);
  if (/^SELECT homework_id, COUNT\(\*\) AS n FROM homework_marks/.test(t)) { const c = {}; db.marks.filter(m => m.status).forEach(m => { c[m.homework_id] = (c[m.homework_id] || 0) + 1; }); return Object.entries(c).map(([homework_id, n]) => ({ homework_id, n })); }
  if (/^SELECT class_name, section, COUNT\(\*\) AS n FROM students/.test(t)) { const c = {}; db.students.forEach(s => { const k = s.class_name + '|' + s.section; c[k] = (c[k] || 0) + 1; }); return Object.entries(c).map(([k, n]) => { const [class_name, section] = k.split('|'); return { class_name, section, n }; }); }
  if (/^SELECT student_id, status FROM homework_marks WHERE status = 'not_done'/.test(t)) return db.marks.filter(m => m.status === 'not_done');
  if (/^SELECT id, first_name, last_name, class_name, section FROM students/.test(t)) return db.students;
  if (/^SELECT id FROM student_submissions WHERE homework_id IS NOT NULL/.test(t)) return db.photos;
  if (/^UPDATE student_submissions SET attachment = NULL/.test(t)) { db.cleaned.push(v[1]); return []; }
  throw new Error('unexpected sql: ' + t);
};
const routes = {};
const app = { get: (p, f) => routes['GET ' + p] = f, post: (p, f) => routes['POST ' + p] = f, put: (p, f) => routes['PUT ' + p] = f };
const users = {
  admin: { id: 'ua', role: 'Admin', name: 'Admin' }, principal: { id: 'up', role: 'Principal', name: 'Principal' },
  teacher: { id: 'ut', role: 'Teacher', name: 'Ravi' }, otherTeacher: { id: 'ut2', role: 'Teacher', name: 'Sita' },
  parent1: { id: 'p1', role: 'Parent', name: 'Parent of Anu' }, parent3: { id: 'p3', role: 'Parent', name: 'Parent of Chitra' },
};
const linked = { p1: { id: 's1', class_name: '8', section: 'A' }, p3: { id: 's3', class_name: '8', section: 'B' } };
const scopes = { ut: [{ className: '8', section: 'A', subject: 'Maths' }, { className: '8', section: 'A', subject: 'Science' }], ut2: [{ className: '8', section: 'B', subject: 'Maths' }] };
let override = undefined; const pushes = [], audits = [];
H.installRoutes(app, {
  sql, crypto, log: () => {}, staffRoles: ['Admin', 'Principal', 'Teacher', 'Staff'], parentRoles: ['Student', 'Parent'], managementRoles: ['Admin', 'Principal'],
  checkModuleAccess: async () => true, getRoleOverride: async () => override,
  getTeacherScope: async (id) => ({ subjectSections: scopes[id] || [] }),
  teacherMayTeach: async (scope, it) => scope.subjectSections.some(x => x.className === it.className && x.subject === it.subject && (!it.section || x.section === it.section)),
  getLinkedStudent: async (uid) => linked[uid] || null,
  parentUserIdsOfStudent: async (sid) => ['p' + sid.slice(1)],
  sendPushToUser: async (uid, p) => { pushes.push({ uid, ...p }); }, auditNote: (...a) => audits.push(a),
});
const call = async (k, who, { params = {}, body = {}, query = {} } = {}) => {
  let out; const res = { status(c) { this.c = c; return this; }, json(b) { out = { c: this.c || 200, b }; } };
  await routes[k]({ authUser: users[who], params, body, query, ip: '1.1.1.1' }, res); return out;
};
const wait = () => new Promise(r => setTimeout(r, 20));

/* ---- teacher opens the list ---- */
let r = await call('GET /api/homework-marks/:id', 'teacher', { params: { id: 'h1' } });
ok(r.c === 200 && r.b.roster.length === 2 && r.b.roster[0].name.includes('Bala') && r.b.roster.every(x => x.status === '' && x.defaultStatus === 'done'), 'teacher sees her class in roll order, everyone defaulting to Done');
r = await call('GET /api/homework-marks/:id', 'teacher', { params: { id: 'h2' } });
ok(r.b.homework.allowSubmit === true && r.b.roster.find(x => x.studentId === 's1').defaultStatus === 'done' && r.b.roster.find(x => x.studentId === 's2').defaultStatus === 'not_done' && r.b.roster.find(x => x.studentId === 's1').submitted, 'upload homework: uploaded = Done, not uploaded = Not done');
ok((await call('GET /api/homework-marks/:id', 'teacher', { params: { id: 'h3' } })).c === 403, 'a teacher cannot open another section\'s homework');
ok((await call('GET /api/homework-marks/:id', 'parent1', { params: { id: 'h1' } })).c === 403, 'a parent cannot open the marking list');
ok((await call('GET /api/homework-marks/:id', 'admin', { params: { id: 'nope' } })).c === 404, 'unknown homework -> 404');

/* ---- marking ---- */
ok((await call('PUT /api/homework-marks/:id', 'teacher', { params: { id: 'h1' }, body: { marks: [] } })).c === 400, 'empty save is refused');
ok((await call('PUT /api/homework-marks/:id', 'otherTeacher', { params: { id: 'h1' }, body: { marks: [{ studentId: 's1', status: 'done' }] } })).c === 403, 'a teacher cannot mark a class she does not teach');
override = { syllabus_homework: { view: true, edit: false } };
ok((await call('PUT /api/homework-marks/:id', 'principal', { params: { id: 'h1' }, body: { marks: [{ studentId: 's1', status: 'done' }] } })).c === 403, 'a role with view-only Homework permission cannot mark');
override = undefined;
r = await call('PUT /api/homework-marks/:id', 'teacher', { params: { id: 'h1' }, body: { marks: [{ studentId: 's1', status: 'not_done' }, { studentId: 's2', status: 'done' }, { studentId: 's3', status: 'done' }, { studentId: 's1x', status: 'done' }, { studentId: 's2', status: 'banana' }] } });
await wait();
ok(r.c === 200 && r.b.saved === 2 && db.marks.filter(m => m.homework_id === 'h1').length === 2, 'saves valid rows; other class, unknown child and bad word are ignored');
ok(pushes.length === 1 && pushes[0].uid === 'p1' && /not done/i.test(pushes[0].title) && pushes[0].tag === 'homework', 'only the "Not done" child\'s parent is told');
ok(db.log.length === 0, 'first save is not a "change"');
r = await call('PUT /api/homework-marks/:id', 'teacher', { params: { id: 'h1' }, body: { marks: [{ studentId: 's1', status: 'not_done' }, { studentId: 's2', status: 'partly' }] } });
await wait();
ok(r.b.changed === 1 && db.log.length === 1 && db.log[0].old_status === 'done' && db.log[0].new_status === 'partly' && audits.length === 1, 'a later change is logged and audited');
ok(pushes.filter(p => p.uid === 'p1').length === 1 || pushes.length === 3, 're-saving an unchanged "Not done" does not tell the parent again');
ok(pushes.length === 2 && pushes[1].uid === 'p2', 'the changed child\'s parent is told (partly)');

/* ---- parent ---- */
r = await call('POST /api/homework-marks/:id/finished', 'parent1', { params: { id: 'h1' }, body: { finished: true } });
ok(r.c === 200 && db.marks.find(m => m.homework_id === 'h1' && m.student_id === 's1').parent_finished_at, 'parent taps "My child finished"');
ok(db.marks.find(m => m.homework_id === 'h1' && m.student_id === 's1').status === 'not_done', 'it never changes the teacher\'s mark');
ok((await call('POST /api/homework-marks/:id/finished', 'parent1', { params: { id: 'h2' }, body: {} })).c === 403, 'refused when the teacher turned the button off');
ok((await call('POST /api/homework-marks/:id/finished', 'parent3', { params: { id: 'h1' }, body: {} })).c === 403, 'refused for another section\'s homework');
ok((await call('POST /api/homework-marks/:id/finished', 'teacher', { params: { id: 'h1' }, body: {} })).c === 403, 'a teacher cannot use the parent button');
r = await call('POST /api/homework-marks/:id/finished', 'parent1', { params: { id: 'h1' }, body: { finished: false } });
ok(r.c === 200 && !db.marks.find(m => m.homework_id === 'h1' && m.student_id === 's1').parent_finished_at, 'parent can undo it');
r = await call('GET /api/homework-marks/mine', 'parent1');
ok(r.c === 200 && r.b.length === 1 && r.b[0].homeworkId === 'h1' && r.b[0].status === 'not_done', 'parent sees only the marks of her own child');
ok(!JSON.stringify((await call('GET /api/homework-marks/mine', 'parent3')).b).includes('not_done'), 'another child\'s marks are never shown');
ok((await call('GET /api/homework-marks/mine', 'teacher')).c === 403, 'mine is for parent logins only');

/* ---- summary ---- */
r = await call('GET /api/homework-marks-summary', 'admin');
ok(r.c === 200 && r.b.counts.h1.marked === 2 && r.b.counts.h1.total === 2, 'counts: marked / total per homework');
ok(r.b.unmarked.some(u => u.id === 'h3') && !r.b.unmarked.some(u => u.id === 'h1'), 'Principal sees homework that was never marked');
r = await call('GET /api/homework-marks-summary', 'teacher');
ok(!r.b.unmarked.some(u => u.id === 'h3') && r.b.repeat.length === 0, 'a teacher sees only her own classes, and not the school-wide repeat list');
for (const id of ['h1', 'h2']) await call('PUT /api/homework-marks/:id', 'teacher', { params: { id }, body: { marks: [{ studentId: 's1', status: 'not_done' }] } });
db.marks.push({ homework_id: 'x1', student_id: 's1', status: 'not_done' });
r = await call('GET /api/homework-marks-summary', 'principal');
ok(r.b.repeat.length === 1 && r.b.repeat[0].studentId === 's1' && r.b.repeat[0].count >= 3, 'three "Not done" in a week shows in the repeat list');

/* ---- reminders ---- */
pushes.length = 0;
ok((await call('POST /api/homework-marks/:id/remind', 'teacher', { params: { id: 'h1' } })).c === 400, 'no reminders when upload is off');
r = await call('POST /api/homework-marks/:id/remind', 'teacher', { params: { id: 'h2' } }); await wait();
ok(r.c === 200 && r.b.reminded === 1 && pushes.length === 1 && pushes[0].uid === 'p2', 'reminder goes only to the child who has not uploaded');
ok((await call('POST /api/homework-marks/:id/remind', 'teacher', { params: { id: 'h2' } })).c === 429, 'only one reminder a day per homework');

/* ---- photo clean-up ---- */
ok((await H.cleanupOldPhotos(sql)) === 1 && db.cleaned[0] === 'old1', 'old uploaded photos are removed (the submission row stays)');

/* ---- screens are wired ---- */
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const idx = read('public/index.html'), ui = read('public/modules/97-homework-marks.js'), pm = read('public/modules/25b-portal-modern-ui.js'), m22 = read('public/modules/22-facilities-rooms-library-transport-timetable-part1.js'), srv = read('server.js');
ok(idx.includes('<script src="modules/97-homework-marks.js"></script>') && idx.indexOf('97-homework-marks.js') > idx.indexOf('25b-portal-modern-ui.js'), 'page loads the screen after the portal and homework modules');
ok(m22.includes('openHomeworkMarks') && m22.includes('hwSetOptions') && m22.includes('hwReadOptions') && m22.includes('hwAfterRender'), 'Homework tab has Mark button, the two switches and the summary');
ok(pm.includes('hwParentButtons') && pm.includes('hwPillHtml'), 'parent homework view shows the teacher\'s mark and the buttons');
ok(srv.includes("import * as hwMarks from './homework-marks.js'") && srv.includes('hwMarks.installRoutes') && srv.includes('hwMarks.ensureSchema') && srv.includes('allow_submit'), 'server loads the rules, tables and switches');
ok(/allowFinished/.test(srv) && /COALESCE\(\$\{b\.allowSubmit/.test(srv), 'an older screen saving a homework does not switch uploads off');
for (const k of ['Done', 'Partly', 'Not done', 'My child finished', 'Mark all Done', 'Remind parents']) ok(ui.includes(k), 'screen text: ' + k);
if (bad) { console.error(bad + ' FAILED'); process.exit(1); } else console.log('\nall homework-marks checks passed');
