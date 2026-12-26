// Parent downloads (receipt / marks card copies): who may, what is checked, the code format, and that the routes keep their guards.   Run:  node tests/parent-downloads.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as r from '../parent-download-rules.js';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../public/modules/99-parent-downloads.js', import.meta.url), 'utf8');
console.log('Parent downloads');
const on = { receipt: true, marks: true };
const rec = { role: 'Parent', kind: 'receipt', ref: 'REHS-26-002172', linkedStudentId: 's1', settings: on, receiptRows: [{ student_id: 's1', voided: 0 }], examHasResultsForStudent: false, issuedToday: 0 };
const mk = { ...rec, kind: 'marks', ref: 'exam1', examHasResultsForStudent: true };
test('both switches are ON until the Admin changes them', () => { assert.deepEqual(r.settingsFrom(undefined), on); assert.deepEqual(r.settingsFrom({ receipt: false }), { receipt: false, marks: true }); });
test('a parent can take a live receipt of their own child', () => assert.equal(r.checkIssue(rec).ok, true));
test('a parent can take a marks card that has marks', () => assert.equal(r.checkIssue(mk).ok, true));
test('staff roles are refused', () => { for (const role of ['Admin', 'Teacher', 'Accountant']) assert.equal(r.checkIssue({ ...rec, role }).status, 403); });
test('an unlinked login is refused', () => assert.equal(r.checkIssue({ ...rec, linkedStudentId: '' }).status, 400));
test('a receipt of another child is never given', () => assert.equal(r.checkIssue({ ...rec, receiptRows: [{ student_id: 's2', voided: 0 }] }).status, 404));
test('a receipt shared with another child is refused too', () => assert.equal(r.checkIssue({ ...rec, receiptRows: [{ student_id: 's1', voided: 0 }, { student_id: 's2', voided: 0 }] }).status, 404));
test('a missing or cancelled receipt is refused', () => { assert.equal(r.checkIssue({ ...rec, receiptRows: [] }).status, 404); assert.equal(r.checkIssue({ ...rec, receiptRows: [{ student_id: 's1', voided: 1 }] }).status, 409); });
test('a receipt with one live line and one cancelled line is still fine', () => assert.equal(r.checkIssue({ ...rec, receiptRows: [{ student_id: 's1', voided: 1 }, { student_id: 's1', voided: 0 }] }).ok, true));
test('marks with no results are refused', () => assert.equal(r.checkIssue({ ...mk, examHasResultsForStudent: false }).status, 404));
test('an Admin switch that is OFF stops that kind only', () => {
  assert.equal(r.checkIssue({ ...rec, settings: { receipt: false, marks: true } }).status, 403);
  assert.equal(r.checkIssue({ ...mk, settings: { receipt: false, marks: true } }).ok, true);
  assert.equal(r.checkIssue({ ...mk, settings: { receipt: true, marks: false } }).status, 403);
});
test('unknown kind, empty or huge reference', () => { assert.equal(r.checkIssue({ ...rec, kind: 'x' }).status, 400); assert.equal(r.checkIssue({ ...rec, ref: ' ' }).status, 400); assert.equal(r.checkIssue({ ...rec, ref: 'a'.repeat(500) }).status, 400); });
test('a daily limit stops a script', () => { assert.equal(r.checkIssue({ ...rec, issuedToday: r.DAILY_LIMIT }).status, 429); assert.equal(r.checkIssue({ ...rec, issuedToday: r.DAILY_LIMIT - 1 }).ok, true); });
test('code text and parsing round-trip, and bad codes are refused', () => {
  const t = r.codeText('a1b2c3d4', 'ff00aa'); assert.equal(t, 'DL-A1B2C3D4-FF00AA');
  assert.deepEqual(r.parseCode(' dl-a1b2c3d4-ff00aa '), { id: 'A1B2C3D4', check: 'FF00AA' });
  for (const bad of ['', 'DL-1-2', 'DL-A1B2C3D4-FF00A', 'XX-A1B2C3D4-FF00AA', null, 'DL-A1B2C3D4-FF00AAB']) assert.equal(r.parseCode(bad), null);
});
test('server: issue route is parent-only, uses the linked child, re-checks the receipt / marks, and is logged', () => {
  const i = server.indexOf("app.post('/api/parent-downloads/issue'"); const blk = server.slice(i, server.indexOf('app.get(\'/api/parent-downloads/verify\'', i));
  assert.ok(/PARENT_LOGIN_ROLES\.includes\(req\.authUser\.role\)/.test(blk));
  assert.ok(blk.includes('getLinkedStudent(req.authUser.id)'));
  assert.ok(!/req\.body[^;]*studentId/.test(blk), 'the child must never come from the request body');
  assert.ok(blk.includes('FROM payments WHERE receipt_no') && blk.includes('FROM exam_results'));
  assert.ok(blk.includes("'PARENT_DOWNLOAD'") && blk.includes('INSERT INTO parent_download_log'));
});
test('server: settings can only be changed by the real Admin; verify is for staff and checks fee / marks access', () => {
  const i = server.indexOf("app.put('/api/parent-downloads/settings'"); assert.ok(/role !== 'Admin'/.test(server.slice(i, i + 300)));
  const v = server.indexOf("app.get('/api/parent-downloads/verify'"); const blk = server.slice(v, v + 1600);
  assert.ok(blk.includes('PARENT_LOGIN_ROLES.includes') && blk.includes("['managefee']") && blk.includes("['result', 'exams']"));
});
test('screen: fails closed when the switch cannot be read, and never shows a button for a cancelled receipt', () => {
  assert.ok(ui.includes("{ receipt: false, marks: false }"));
  assert.ok(ui.includes("hv-void") && ui.includes('cells[5].textContent.trim()'));
  assert.ok(ui.includes('!p.voided'));
});
test('screen: the code is added to the copy itself, and printing is not opened for the parent page', () => {
  assert.ok(ui.includes('footerHtml(code') && ui.includes("replace(/<\\/body>/i"));
  assert.ok(ui.includes('fr.contentWindow.print()'));
});
test('screen: the Marks Download button is re-painted when another module redraws the tab', () => {
  const a = ui.indexOf('function wrapMarks');
  assert.ok(ui.includes('function paintMarksButtons'));
  assert.ok(ui.slice(a, a + 1200).includes('MutationObserver'), 'a one-time paint is wiped by the later redraw in 44-exam-release.js');
});
done();
