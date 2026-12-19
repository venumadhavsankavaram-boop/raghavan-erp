// Sign-in speed: school info is downloaded once per sign-in, revalidated (304) not re-sent, and photos skip people who cannot see them.
import fs from 'node:fs'; import assert from 'node:assert/strict'; import { test, done } from './helpers.mjs';
const r = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const layer = r('public/modules/04-finance-data-layer.js'), server = r('server.js'), comms = r('public/modules/20-communications-module-intro.js');
test('school info reads that arrive together share one download, and a save clears the copy', () => {
  assert.match(layer, /window\.__schoolInfoRead/); assert.match(layer, /Date\.now\(\) - c\.at < 20000/);
  assert.match(layer, /if\(key === 'school-info'\) window\.__schoolInfoRead = null;/, 'saving must drop the copy');
});
test('school info is revalidated by the server instead of re-sent', () => {
  const h = server.slice(server.indexOf('async function handleSchoolInfo'));
  assert.match(h.slice(0, 600), /Cache-Control', 'no-cache'/);
});
test('website photos are not downloaded for parents, children, drivers and helpers', () => {
  assert.match(comms, /\['Parent', 'Student', 'Driver', 'Helper'\]\.includes\(gRole\) \? \[\]/);
});
done('Load speed');
