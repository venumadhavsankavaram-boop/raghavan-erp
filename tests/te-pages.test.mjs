// Telugu on the helper and driver pages: every word the pages show goes through the translator and has a Telugu entry. Run: node tests/te-pages.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const rd = f => fs.readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
const teSrc = rd('te.js');
const ctx = vm.createContext({ window: {}, document: { readyState: 'complete', documentElement: {}, getElementById: () => null, querySelector: () => null, addEventListener() {} }, localStorage: { getItem: () => 'te', setItem() {} } });
vm.runInContext(teSrc, ctx);
const TE = ctx.window.TE;
console.log('Telugu pages');
test('Telugu mode translates, and an unknown word stays English instead of breaking', () => {
  assert.equal(TE.t('Refresh'), 'రిఫ్రెష్'); assert.equal(TE.t('Some new words'), 'Some new words');
  assert.equal(TE.t('{d} of {t} duties done', { d: 1, t: 2 }), '2 విధులలో 1 పూర్తయ్యాయి');
  assert.equal(TE.label('Not started, 12 min late'), 'ఇంకా మొదలుకాలేదు, 12 నిమిషాలు ఆలస్యం'); assert.equal(TE.label('Running'), 'నడుస్తోంది');
});
test('both pages load the translator, and the choice button is created', () => {
  for (const f of ['helper.html', 'driver.html']) { assert.ok(rd(f).includes('<script src="/te.js"></script>'), f); assert.ok(rd(f).includes('TE.onChange'), f); }
  assert.ok(teSrc.includes("'langBtn'")); assert.ok(teSrc.includes('helperLang'));
});
test('every t_(\'...\') English phrase used by the pages has a Telugu entry', () => {
  const keys = new Set(); const dict = teSrc.slice(teSrc.indexOf('var D = {'), teSrc.indexOf('var on = false'));
  for (const f of ['helper.html', 'driver.html']) for (const m of rd(f).matchAll(/t_\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) keys.add((m[1] ?? m[2]).replace(/\\'/g, "'"));
  assert.ok(keys.size > 60, 'found ' + keys.size);
  const missing = [...keys].filter(k => !dict.includes("'" + k.replace(/'/g, "\\'") + "':") && !dict.includes('"' + k + '":'));
  assert.deepEqual(missing, []);
});
test('what is sent to the server stays English (status words, kinds, sessions)', () => {
  const h = rd('helper.html'); assert.ok(h.includes('data-k="\' + esc(k) + \'"')); assert.ok(h.includes('<option value="Morning">'));
  const d = rd('driver.html'); assert.ok(d.includes('data-v="\' + pos + \'"')); assert.ok(d.includes('data-v="\' + neg + \'"'));
});
test('Telugu letters are not spread apart by letter-spacing', () => { for (const f of ['helper.html', 'driver.html']) assert.ok(rd(f).includes('html[lang=te] *{letter-spacing:0 !important}'), f); });
done();
