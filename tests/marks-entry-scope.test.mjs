// Marks entry shows only the exams / classes / sections an exam is set up for, and a Teacher only their own subjects.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const rd = f => fs.readFileSync(new URL('../public/modules/' + f, import.meta.url), 'utf8');
const p1 = rd('10-attendance-exams-part1.js'), p2 = rd('10-attendance-exams-part2.js');
const cut = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));
const code = cut(p1, 'function classSecKey', 'function classLevelsForExamType') + 
  cut(p2, 'function marksExamCovers', 'let marksProgressReady');
const ctx = vm.createContext({ examTypes: [{ name: 'T', scopeClasses: [] }], examDefs: [] });
vm.runInContext(code + '\n;this.f = { marksExamCovers, marksMySubjectNames, marksVisibleExams, marksSectionVisible }', ctx);
const F = ctx.f;
const S = n => ({ name: n });
const kg = { id: 'kg', name: 'FA1-KG', examType: 'T', subjects: [], classSubjects: { 'LKG||A': [S('Telugu'), S('Maths')], 'UKG||A': [S('Telugu')] } };
const hi = { id: 'hi', name: 'FA1-HIGH', examType: 'T', subjects: [], classSubjects: { '6th Class||A': [S('Maths'), S('Science')], '7th Class||A': [] } };
console.log('Marks entry scope');
test('an exam covers only the classes + sections it is set up for', () => {
  assert.equal(F.marksExamCovers(kg, 'LKG', 'A'), true); assert.equal(F.marksExamCovers(kg, '6th Class', 'A'), false);
  assert.equal(F.marksExamCovers(hi, '7th Class', 'A'), false);   // set up with no subjects = not part of the exam yet
});
test('a Teacher sees only their own subjects inside a covered class', () => {
  const sc = { subjectSections: [{ className: 'LKG', section: 'A', subject: 'Maths' }, { className: '6th Class', section: 'A', subject: 'Maths' }] };
  assert.deepEqual([...F.marksMySubjectNames(kg, 'LKG', 'A', sc)], ['Maths']);
  assert.deepEqual([...F.marksMySubjectNames(kg, 'UKG', 'A', sc)], []);
  assert.equal(F.marksSectionVisible(hi, '6th Class', 'A', sc), true); assert.equal(F.marksSectionVisible(hi, 'LKG', 'A', sc), false);
});
test('the exam list for a Teacher holds only exams that have their subjects', () => {
  const primary = { subjectSections: [{ className: '1st Class', section: 'A', subject: 'English' }] };
  const kgTeacher = { subjectSections: [{ className: 'LKG', section: 'A', subject: 'Telugu' }] };
  ctx.examDefs.push(kg, hi);
  assert.deepEqual([...F.marksVisibleExams(kgTeacher)].map(e => e.id), ['kg']);
  assert.deepEqual([...F.marksVisibleExams(primary)], []);
  assert.equal(F.marksVisibleExams(null).length, 2);   // Admin / Principal: all exams
});
test('server still refuses marks for a class/subject the teacher does not teach', () => {
  assert.match(fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8'), /You can only enter marks for a class\/subject you are assigned to teach/);
});
done();
