// Sports on the public website: the ERP feed (off by default, capped text, hidden items dropped) and the wiring in the ERP screen and website.   Run:  node tests/website-sports.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
let passed = 0, failed = 0; const queue = [];
const test = (n, f) => queue.push([n, f]);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const mod = fs.readFileSync(path.join(root, 'public/modules/20f-website-content.js'), 'utf8');
const comms = fs.readFileSync(path.join(root, 'public/modules/20-communications-module-intro.js'), 'utf8');
const siteFile = path.join(root, '..', 'raghavan_school_website', 'index.html');
const start = src.indexOf('// Sports section: OFF unless');
const end = src.indexOf("res.set('Cache-Control', 'public, max-age=60');", start);
assert.ok(start > 0 && end > start, 'sports block found in the public endpoint');
const block = src.slice(start, end);
const run = x => { const out = { visible: x.visible || {} }; const vis = a => (Array.isArray(a) ? a : []).filter(i => i && i.show !== false); vm.runInNewContext(block, { x, out, vis, String, Object, Array }); return out; };
test('Sports stays hidden until the school ticks it', () => {
  const o = run({ sports: [{ title: 'Kabaddi winners' }], sportsInfo: { intro: 'hello' } });
  assert.equal(o.visible.sports, false); assert.equal(o.sports, undefined);
  assert.equal(run({ visible: { sports: false }, sports: [{ title: 'x' }] }).sports, undefined);
  assert.equal(run({ visible: { sports: 'yes' }, sports: [{ title: 'x' }] }).sports, undefined, 'only a real true switches it on');
});
test('When ticked, only shown items with a title are sent, with plain capped text', () => {
  const o = run({ visible: { sports: true, alumni: true }, sportsInfo: { intro: 'I'.repeat(900), games: ' Kabaddi, Kho-Kho ', facilities: 'Ground' },
    sports: [{ id: 'a', title: 'District runners-up', sport: 'Kabaddi', year: '2026', level: 'District', detail: 'D'.repeat(900), show: true }, { id: 'b', title: 'Hidden one', show: false }, { id: 'c', title: '   ' }, { id: 'd', title: 'Sports day', show: true, extra: 'secret' }] });
  assert.equal(o.visible.sports, true); assert.equal(o.visible.alumni, true, 'other switches are kept');
  assert.equal(o.sports.items.length, 2); assert.equal(o.sports.items[0].title, 'District runners-up');
  assert.equal(o.sports.items[0].detail.length, 400); assert.equal(o.sports.intro.length, 600); assert.equal(o.sports.games, 'Kabaddi, Kho-Kho');
  assert.equal(o.sports.items[1].extra, undefined, 'unknown fields are not sent');
});
test('At most 60 results are sent', () => { const o = run({ visible: { sports: true }, sports: Array.from({ length: 90 }, (_, i) => ({ title: 'T' + i })) }); assert.equal(o.sports.items.length, 60); });
test('An empty or damaged setting does not break the feed', () => { const o = run({ visible: { sports: true }, sports: 'oops', sportsInfo: null }); assert.equal(JSON.stringify(o.sports), JSON.stringify({ intro: '', games: '', facilities: '', items: [] })); });
test('ERP screen: Sports tab, switch defaults OFF, results list, photos category and overview row', () => {
  assert.match(mod, /\{ k:'sports', icon:'🏅', label:'Sports', perm:'websitegallery' \}/);
  assert.match(mod, /\(wcData\.visible \|\| \{\}\)\.sports === true \? 'checked'/);
  assert.match(mod, /sectionHtml\(SPORTS_SEC\)/); assert.match(mod, /BLOCKS\.sportsPhotos\(\)/); assert.match(mod, /add\('sports','🏅','Sports'/);
  assert.match(comms, /sports:'Sports'/);
});
test('Website: section, nav link, gallery filter and ERP wiring exist, and it stays hidden by default', () => {
  if (!fs.existsSync(siteFile)) { console.log('       (website folder not next to the ERP here, skipped)'); return; }
  const h = fs.readFileSync(siteFile, 'utf8');
  assert.match(h, /<section class="sports" id="sports" hidden>/); assert.match(h, /id="navSports" hidden><a href="#sports">/);
  assert.match(h, /data-cat="sports" id="gSportsBtn" hidden/); assert.match(h, /d\.visible\.sports === true/); assert.match(h, /function paintSports/);
  assert.match(h, /\^data:image\\\//, 'only image data links are put in the page');
});
for (const [n, f] of queue) { try { await f(); passed++; console.log('  ok   ' + n); } catch (e) { failed++; process.exitCode = 1; console.error('  FAIL ' + n + '\n      ' + e.message); } }
console.log(`website-sports: ${passed} passed, ${failed} failed`);
