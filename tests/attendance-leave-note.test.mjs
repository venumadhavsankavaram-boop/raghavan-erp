// Attendance screen shows a parent's leave note for the day being marked (information only).   Run: node tests/attendance-leave-note.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'modules');
const ui = fs.readFileSync(path.join(root, '09b-attendance-ui.js'), 'utf8'), lv = fs.readFileSync(path.join(root, '99-student-leave.js'), 'utf8');
test('roster calls the leave-note painter after drawing, and the painter is exposed', () => {
  assert.ok(ui.includes("if(typeof atAnnotateLeaveNotes === 'function') atAnnotateLeaveNotes();"));
  assert.ok(lv.includes('window.atAnnotateLeaveNotes = atAnnotateLeaveNotes;'));
});
test('it only reads (GET), skips Parent/Student, shows only Approved/Pending notes covering the date, uses textContent', () => {
  const f = lv.slice(lv.indexOf('async function atAnnotateLeaveNotes'), lv.indexOf('window.atAnnotateLeaveNotes'));
  assert.ok(f.includes("api('GET', '/api/student-leave-notes')") && !/POST|PUT|innerHTML/.test(f));
  assert.ok(f.includes("['Parent', 'Student'].includes(currentUser.role)"));
  assert.ok(f.includes("n.status === 'Approved' || n.status === 'Pending'") && f.includes('n.fromDate <= date && date <= n.toDate'));
  assert.ok(f.includes('sp.textContent'));
});
done();
