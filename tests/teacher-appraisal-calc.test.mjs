import { test, done } from './helpers.mjs';
import assert from 'node:assert/strict';
globalThis.window = {};
await import('../public/modules/93-teacher-appraisal-calc-v2.js');
const C = window.AppraisalCalc;
test('fromFour maps 1..4 to 0..100', () => { assert.equal(C.fromFour(1), 0); assert.equal(C.fromFour(4), 100); assert.equal(C.fromFour(null), null); });
test('missing parts are left out, not scored zero', () => {
  const c = C.composite({ results: { score: 80 }, visits: { score: null }, survey: { score: null }, record: { score: 60 } }, { results: 35, visits: 25, survey: 20, record: 20 }, {});
  assert.equal(c.used.length, 2); assert.equal(c.of, 4); assert.equal(c.score, Math.round((80 * 35 + 60 * 20) / 55 * 10) / 10);
});
test('switched-off part is not counted at all', () => {
  const c = C.composite({ results: { score: 70 }, visits: { score: 90 } }, { results: 35, visits: 25, survey: 20, record: 20 }, { visits: false, survey: false, record: false });
  assert.equal(c.used.length, 1); assert.equal(c.of, 1); assert.equal(c.score, 70);
});
test('nothing measured gives no score', () => { const c = C.composite({}, { results: 35 }, {}); assert.equal(c.score, null); assert.equal(c.band, null); });
test('bands', () => { assert.equal(C.band(80).key, 'strong'); assert.equal(C.band(65).key, 'good'); assert.equal(C.band(50).key, 'developing'); assert.equal(C.band(49.9).key, 'support'); });
test('rank skips teachers with fewer than two measures', () => {
  const mk = (s, n) => ({ composite: { score: s, used: new Array(n).fill(0) } });
  const r = C.rank([mk(60, 2), mk(90, 1), mk(70, 3), { composite: { score: null, used: [] } }]);
  assert.equal(r.length, 3); assert.equal(r[0].no, null); assert.equal(r[1].no, 1); assert.equal(r[2].no, 2);
});
test('results: progress counts as much as marks', () => {
  const r = C.resultsPart({ avgPct: 70, delta: 0 }, { low: false, vsOthers: 4 });
  assert.equal(r.attainment, 50); assert.equal(r.progress, 70); assert.equal(r.score, 60);
  assert.equal(C.resultsPart({ avgPct: 70, delta: 4 }, { low: true, vsOthers: 9 }).progress, null);
});
test('record: averages what exists; training capped at target', () => {
  const r = C.recordPart({ attendancePct: 90, syllabusPct: 70 }, 100, 50);
  assert.equal(r.score, Math.round((90 + 70 + 100) / 3 * 10) / 10);
  assert.equal(C.recordPart({}, 0, 50).score, null);
});
test('Spoken English is add-only: it raises a score or is left out, never lowers it', () => {
  const W = { results: 35, visits: 25, survey: 20, record: 20 }, P = { results: { score: 60 }, record: { score: 70 } };
  const base = C.composite(P, W, {});
  const up = C.composite(P, W, {}, { score: 95, weight: 10, label: 'Spoken English' });
  assert.ok(up.score > base.score); assert.ok(up.used.some(u => u.key === 'spoken' && u.addOnly)); assert.ok(/adds only/.test(up.basis)); assert.equal(up.of, base.of);
  const down = C.composite(P, W, {}, { score: 10, weight: 10, label: 'Spoken English' });
  assert.equal(down.score, base.score, 'a low Spoken English figure changes nothing'); assert.ok(!down.used.some(u => u.key === 'spoken')); assert.ok(down.extraNote);
  const none = C.composite(P, W, {}, null); assert.deepEqual(none, Object.assign({}, base), 'a teacher who skips Spoken English (no extra) is exactly as before');
  assert.equal(C.composite({}, W, {}, { score: 90, weight: 10 }).score, null, 'Spoken English alone never makes a score');
  const shares = up.used.reduce((a, u) => a + u.share, 0); assert.ok(Math.abs(shares - 100) < 0.5);
  const r = C.rank([{ composite: C.composite({ results: { score: 60 } }, W, {}, { score: 99, weight: 10 }) }]); assert.equal(r[0].no, null, 'Spoken English does not count as a second measure for ranking');
});
done();
