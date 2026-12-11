// Teacher growth: follows the same students across exams; a hard paper that hits every subject alike must not blame the teacher.   Run:  node tests/teacher-growth.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'public/modules/13d-teacher-growth.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const win = {}; const ctx = { window: win, console }; vm.runInNewContext(src, ctx);
const C = win.TeacherGrowthCalc;

// 20 students in 8-A, 2 subjects (Maths by T1, Science by T2), exams E1 then E2.
const exams = [{ id: 'E2', startDate: '2026-11-01' }, { id: 'E1', startDate: '2026-09-01' }];   // unsorted on purpose
const students = Array.from({ length: 20 }, (_, i) => ({ id: 's' + i, className: '8th', section: 'A' }));
const subjects = [{ name: 'Maths', className: '8th', sections: ['A'] }, { name: 'Science', className: '8th', sections: ['A'] }];
const teachersFor = (s) => (s.name === 'Maths' ? ['T1'] : ['T2']);
const maxMarks = () => 100;
const mk = (mathsA, mathsB, sciA, sciB, extra) => {
  const r = [];
  students.forEach(s => {
    r.push({ examId: 'E1', studentId: s.id, subject: 'Maths', marks: mathsA }, { examId: 'E2', studentId: s.id, subject: 'Maths', marks: mathsB });
    r.push({ examId: 'E1', studentId: s.id, subject: 'Science', marks: sciA }, { examId: 'E2', studentId: s.id, subject: 'Science', marks: sciB });
  });
  return r.concat(extra || []);
};
const run = (results, f) => C.compute({ exams, results, subjects, students, teachersFor, maxMarks }, f);

test('progress is measured on the same students, oldest exam first', () => {
  const g = run(mk(50, 60, 50, 50)).get('T1');
  assert.equal(g.n, 20); assert.equal(g.pairs, 1); assert.equal(g.change, 10);
});
test('a hard paper that lowers every subject alike does not blame the teacher', () => {
  const g = run(mk(60, 50, 60, 50)); // both subjects fell by 10
  assert.equal(g.get('T1').change, -10); assert.equal(g.get('T1').vsOthers, 0); assert.equal(g.get('T2').vsOthers, 0);
});
test('gaining more than their other subjects shows as positive', () => {
  const g = run(mk(50, 70, 50, 55));
  assert.equal(g.get('T1').vsOthers, 15); assert.equal(g.get('T2').vsOthers, -15);
});
test('absent students and blank marks are left out, never counted as zero', () => {
  const extra = [{ examId: 'E1', studentId: 's0', subject: 'Maths', marks: 90 }];
  const res = mk(50, 60, 50, 50).filter(r => !(r.studentId === 's0' && r.examId === 'E2' && r.subject === 'Maths'));
  res.push({ examId: 'E2', studentId: 's0', subject: 'Maths', marks: '', absent: false }, ...extra);
  const g = run(res).get('T1'); assert.equal(g.n, 19); assert.equal(g.change, 10);
});
test('fewer than 15 students is tagged low data', () => {
  const few = students.slice(0, 5); const res = mk(50, 60, 50, 50).filter(r => few.some(s => s.id === r.studentId));
  const g = C.compute({ exams, results: res, subjects, students: few, teachersFor, maxMarks }, {}).get('T1');
  assert.equal(g.low, true); assert.ok(/low data/.test(C.words(g)));
});
test('one exam only means no progress figure, and the words say so', () => {
  const g = C.compute({ exams: [exams[1]], results: mk(50, 60, 50, 50), subjects, students, teachersFor, maxMarks }, {});
  assert.equal(g.size, 0); assert.equal(C.words(undefined), 'Not enough exams yet');
});
test('the page loads the module after the performance report and adds columns to the Excel summary only', () => {
  assert.ok(index.indexOf('13c-teacher-performance-v2.js') < index.indexOf('13d-teacher-growth.js'));
  assert.ok(/Progress \(same students/.test(src) && !/fetch\(|storageSet|localStorage/.test(src));
});
done();
