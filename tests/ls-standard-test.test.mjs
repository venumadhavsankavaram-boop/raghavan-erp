// Standard level test rules.   Run: node tests/ls-standard-test.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../addons/ls-standard-test.js';

const mk = (level, i) => ({ id: `q${level}${i}`, level, options: ['a', 'b', 'c', 'd'], correct: i % 4 });
const pool = (n = 5) => [1, 2, 3, 4, 5].flatMap((l) => Array.from({ length: n }, (_, i) => mk(l, i)));
const seeded = (s) => () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const goodQ = { className: '8th', subject: 'Maths', skill: '', level: 3, text: 'What is 3/4 + 1/4?', options: ['1', '2/4', '3/8'], correct: 0, topic: 'Ch 2 Fractions' };

test('a question needs a class, a valid level, 3-4 distinct options, a marked answer and a chapter tag', () => {
  assert.ok(T.normalizeQuestion(goodQ).v);
  for (const bad of [{ className: '' }, { level: 6 }, { text: 'no' }, { options: ['1', '1', '2'] }, { options: ['1', '2'] }, { options: ['1', '', '3'] }, { correct: 3 }, { correct: -1 }, { topic: '' }, { skill: 'Speaking' }])
    assert.ok(T.normalizeQuestion({ ...goodQ, ...bad }).error, JSON.stringify(bad));
});

test('bulk paste: good lines become questions, bad lines are reported with their line number', () => {
  const r = T.parseBulk('# comment\n2 | 5 + 7 = ? | 11 | 12 | 13 | 14 | B | Ch1 Numbers\n9 | bad level | a | b | c | d | A | x\n1 | Which is a fruit? | Apple | Chair | Table | A | Ch1', { className: '5th', subject: 'Maths', skill: '' });
  assert.equal(r.rows.length, 2); assert.equal(r.rows[0].correct, 1); assert.equal(r.rows[1].options.length, 3);
  assert.deepEqual(r.errors.map((e) => e.line), [3]);
  assert.equal(T.parseBulk('only | two', {}).errors.length, 1);
});

test('the bank is ready only when every level has enough approved questions', () => {
  assert.equal(T.bankReady(T.countByLevel(pool(4))).ready, true);
  const thin = pool(4).filter((q) => !(q.level === 3 && q.id.endsWith('3')));
  const r = T.bankReady(T.countByLevel(thin)); assert.equal(r.ready, false); assert.deepEqual(r.short, [3]);
});

test('a paper has 2 questions per level, no repeats, shuffled options that still hold every option', () => {
  const p = T.drawPaper(pool(), [], seeded(7)); assert.equal(p.items.length, 10);
  assert.equal(new Set(p.items.map((i) => i.q)).size, 10);
  for (const l of [1, 2, 3, 4, 5]) assert.equal(p.items.filter((i) => i.q.startsWith('q' + l)).length, 2);
  p.items.forEach((i) => assert.deepEqual([...i.o].sort(), [0, 1, 2, 3]));
  assert.ok(T.drawPaper(pool(1), []).error);
});

test('two children get different papers; a child never gets a question already seen while new ones remain', () => {
  const a = T.drawPaper(pool(8), [], seeded(1)), b = T.drawPaper(pool(8), [], seeded(2));
  assert.notDeepEqual(a.items.map((i) => i.q), b.items.map((i) => i.q));
  const seen = new Set(a.items.map((i) => i.q)), c = T.drawPaper(pool(8), seen, seeded(3));
  assert.equal(c.items.filter((i) => seen.has(i.q)).length, 0);
  const tight = T.drawPaper(pool(2), seen, seeded(4)); assert.equal(tight.items.length, 10);   // small pool: repeats allowed rather than blocking the test
});

test('marking follows the shown option order, and the level is the highest fully-right level with the levels below at least half right', () => {
  const p = T.drawPaper(pool(), [], seeded(11)), bank = new Map(pool().map((q) => [q.id, q]));
  const ans = (rightFor) => { const a = {}; p.items.forEach((it) => { const q = bank.get(it.q), pos = it.o.indexOf(q.correct), ok = rightFor(q.level, it.q); a[it.q] = ok ? pos : (pos + 1) % 4; }); return a; };
  assert.equal(T.scorePaper(p.items, ans(() => true), bank).level, 5);
  assert.equal(T.scorePaper(p.items, ans(() => false), bank).level, 1);
  assert.equal(T.scorePaper(p.items, ans((l) => l <= 3), bank).level, 3);
  const slip = ans((l, id) => l !== 2 || id === p.items.find((x) => x.q.startsWith('q2')).q);         // one slip at level 2 (1 of 2) is allowed
  assert.equal(T.scorePaper(p.items, slip, bank).level, 5);
  assert.equal(T.scorePaper(p.items, ans((l) => l !== 2), bank).level, 1);                           // level 2 totally wrong = stops at 1
  assert.equal(T.scorePaper(p.items, { }, bank).right, 0);
  const s = T.scorePaper(p.items, ans((l) => l <= 2), bank); assert.equal(s.right, 4); assert.equal(s.per[2].right, 2); assert.equal(s.total, 10);
});

test('warnings: too fast, same option every time, big level jump, a whole class with identical scores', () => {
  assert.deepEqual(T.testFlags({ secs: 120, total: 10, answersShown: { a: 0, b: 1 }, prevLevel: 2, level: 3 }), []);
  assert.ok(T.testFlags({ secs: 30, total: 10, answersShown: {} }).includes('Finished very fast'));
  assert.ok(T.testFlags({ secs: 400, total: 10, answersShown: { a: 2, b: 2, c: 2, d: 2, e: 2, f: 2 } }).some((x) => /Same option/.test(x)));
  assert.ok(T.testFlags({ secs: 400, total: 10, answersShown: {}, prevLevel: 1, level: 4 }).some((x) => /jumped/.test(x)));
  const same = Array.from({ length: 6 }, () => ({ byStaffId: 's1', className: '8th', section: 'A', subject: 'Maths', skill: '', right: 7, by: 'Ravi Sir' }));
  assert.equal(T.identicalScores(same).length, 1);
  assert.equal(T.identicalScores(same.map((t, i) => ({ ...t, right: i }))).length, 0);
  assert.equal(T.identicalScores(same.slice(0, 4)).length, 0);
});

test('options that differ only by capital letters are different options (capital-letter questions are allowed), exact repeats are not', () => {
  assert.ok(T.normalizeQuestion({ ...goodQ, options: ['My name is Asha.', 'my name is Asha.', 'My Name Is Asha.'], correct: 0 }).v);
  assert.ok(T.normalizeQuestion({ ...goodQ, options: ['same', 'same', 'other'], correct: 0 }).error);
});
