// Parent Desk: one screen per family, a front-office log, and inputs for a child's teachers that only that teacher and management can read.   Run:  node tests/parent-desk.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), mod = rd('public/modules/99-parent-desk.js'), index = rd('public/index.html'), attn = rd('public/modules/99-attention.js');
const route = (verb, p) => { const i = server.indexOf(`app.${verb}('${p}'`); assert.ok(i > -1, p); return server.slice(i, server.indexOf('\n});\n', i)); };
test('the desk log is for the office only, never deletes, and checks the student exists', () => {
  assert.ok(/async function deskGuard[\s\S]*?deskAllows\(/.test(server));
  for (const [v, p, a] of [['get', '/api/parent-desk/notes', 'view'], ['post', '/api/parent-desk/notes', 'create'], ['put', '/api/parent-desk/notes/:id', 'edit']]) assert.ok(route(v, p).includes(`deskGuard(req, res, 'log', '${a}')`), p);
  assert.ok(!server.includes("app.delete('/api/parent-desk"));
  assert.ok(route('post', '/api/parent-desk/notes').includes('deleted_at IS NULL'));
});
test('only roles given the inputs permission can send or read inputs for teachers', () => {
  assert.ok(route('post', '/api/teacher-inputs').includes("deskGuard(req, res, 'inputs', 'create')"));
  assert.ok(route('get', '/api/teacher-inputs').includes("deskGuard(req, res, 'inputs', 'view')"));
});
test('a teacher sees and answers only inputs written for their own staff record', () => {
  const mine = route('get', '/api/teacher-inputs/mine');
  assert.ok(mine.includes('getMyStaffRow(req.authUser.id)') && mine.includes('WHERE staff_id = ${me.id}'));
  const put = route('put', '/api/teacher-inputs/:id');
  assert.ok(put.includes('getMyStaffRow') && put.includes('rows[0].staff_id !== me.id') && put.includes("status(404)"));
});
test('each chosen teacher gets their own copy and their own alert, and nobody else is alerted', () => {
  const post = route('post', '/api/teacher-inputs');
  assert.ok(post.includes('for (const staffId of staffIds)') && post.includes('getStaffUserId(staffId)') && post.includes('sendPushToUser(uid'));
  assert.ok(!post.includes('notifyUsersByRole'));
  assert.ok(route('put', '/api/teacher-inputs/:id').includes('notifyUsersByRole(MANAGEMENT_ROLES'));
});
test('the teacher box on the desk is shown to Admin / Principal only, and a teacher gets a card on My Day', () => {
  assert.ok(/function inputCard\(kids, s\)\{\s*if\(!can\('inputs'\)\) return ''/.test(mod));
  assert.ok(mod.includes("role() !== 'Teacher'") && mod.includes("/api/teacher-inputs/mine") && mod.includes("view-myday"));
});
test('a mistaken input can be withdrawn by management only, vanishes for the teacher, and stays in the history', () => {
  const w = route('put', '/api/teacher-inputs/:id/withdraw');
  assert.ok(w.includes("deskGuard(req, res, 'inputs', 'delete')") && w.includes("status = 'withdrawn'") && !w.includes('DELETE'));
  assert.ok(route('get', '/api/teacher-inputs/mine').includes("status <> 'withdrawn'"));
  assert.ok(route('put', '/api/teacher-inputs/:id').includes("=== 'withdrawn'"));
  assert.ok(mod.includes('data-withdraw'));
});
test('inputs nobody opened for 3 days show in the attention card and the 9 am summary', () => {
  assert.ok(server.includes('unreadInputs') && server.includes("status = 'sent' AND created_at <"));
  assert.ok(attn.includes('c.unreadInputs'));
});
test('a reminder to the parent reaches only that child\'s family, is logged, and is never sent by itself', () => {
  const post = route('post', '/api/parent-reminders');
  assert.ok(post.includes("deskGuard(req, res, 'remind', 'create')") && post.includes('deliverReminder(row)') && post.includes('INSERT INTO parent_desk_notes'));
  assert.ok(!post.includes('notifyUsersByRole'));
  assert.ok(/async function deliverReminder[\s\S]*?getStudentContactUserIds\(r\.student_id\)[\s\S]*?sendPushToUser\(uid/.test(server));
  assert.ok(server.includes('parentReminderTick') && /parentReminderTick[\s\S]*?hour < 9\) return/.test(server));
  assert.ok(route('put', '/api/parent-reminders/:id/cancel').includes("status !== 'scheduled'"));
  assert.ok(mod.includes('remindCard') && mod.includes('data-remcancel'));
});
test('the desk warns when a chosen teacher has no login to receive an input', () => {
  assert.ok(route('post', '/api/teacher-inputs').includes('noLogin'));
  assert.ok(mod.includes('no login yet') && mod.includes('linkedUserId'));
});
test('the screen finds a family by name, admission number, parent or phone and is wired into the page', () => {
  for (const k of ['fatherName', 'motherName', 'admissionNo', 'fatherPhone', 'getFamilyIds', "switchView('parentdesk')", 'computePendingFeeRows', 'computeAttendanceStats']) assert.ok(mod.includes(k), k);
  assert.ok(index.includes('modules/99-parent-desk.js'));
});
test('a follow-up that has come due shows in the attention card and the 9 am summary', () => {
  assert.ok(server.includes("follow_up <= ${todayInSchoolTz()}") && server.includes('parent follow-up'));
  assert.ok(attn.includes("go: 'parentdesk'"));
});
done('parent-desk');
