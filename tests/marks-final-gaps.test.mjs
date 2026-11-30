// Final Submit must agree with the Command Center, My Day, reminders and the server.   Run:  node tests/marks-final-gaps.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), tac = rd('public/modules/15c-teacher-activity-ui.js'), ex = rd('public/modules/10-attendance-exams-part2.js'), md = rd('public/modules/43-teacher-my-day.js'), nc = rd('public/modules/32-notification-center.js');
const post = server.slice(server.indexOf("if (req.method === 'POST') {", server.indexOf("app.all('/api/marks-finalized'")), server.indexOf("if (req.method === 'DELETE') {", server.indexOf("app.all('/api/marks-finalized'")));
test('the server counts the blanks itself and refuses a teacher\'s Final Submit while anyone is blank', () => {
  assert.ok(/NOT EXISTS \(SELECT 1 FROM exam_results r/.test(post) && /r\.absent = true OR r\.marks IS NOT NULL/.test(post));
  assert.ok(/blankNames\.length && u\.role === 'Teacher'/.test(post) && /409/.test(post));
  assert.ok(/const blanks = blankNames \?/.test(post), 'stored blanks come from the server count');
});
test('the office is alerted when a sheet is Final Submitted with blanks', () => {
  assert.ok(/if \(blanks\) alertOffice\(/.test(post) && /marks-final-blank/.test(post));
});
test('the teacher sees who is missing and cannot Final Submit; Admin and Principal can still choose to', () => {
  assert.ok(/Final Submit is not possible yet/.test(ex) && /corrIsApprover\(\)\)\)\{/.test(ex.replace(/\s+/g, ' ').replace('corrIsApprover() ) )', 'corrIsApprover())){')) || /!\(typeof corrIsApprover === 'function' && corrIsApprover\(\)\)/.test(ex));
  assert.ok(/subjInternalMax/.test(ex.slice(ex.indexOf('async function marksFinalSubmit'))), 'internal-marks-missing counts as blank too');
});
test('Command Center reads Final Submit: Submitted, Submitted with N blank, Complete not submitted yet', () => {
  assert.ok(/marksFinalLoad\(\)/.test(tac.slice(tac.indexOf('function tacLoadData'), tac.indexOf('async function tacRefresh'))));
  assert.ok(/submitted: !!fin/.test(tac) && /gaps: fin \?/.test(tac) && /awaitingSubmit: complete && !fin/.test(tac));
  assert.ok(/Submitted with ' \+ t\.gaps \+ ' blank/.test(tac) && /Complete · not submitted yet/.test(tac));
});
test('a Final Submitted sheet with blanks stays pending and teachers are told exactly why, everywhere', () => {
  assert.ok(/upcoming = !complete && entered === 0 && !!due && due > today && !fin/.test(tac));
  for(const [n, src] of [['command center reminder', tac], ['digest', nc], ['my day', md]]) assert.ok(/Final Submitted but|you pressed Final Submit but/.test(src), n);
});
done('marks-final-gaps');
