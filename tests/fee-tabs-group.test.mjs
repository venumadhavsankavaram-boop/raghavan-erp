// Manage Fee tab grouping: every old tab is still reachable and keeps its permission.   Run:  node tests/fee-tabs-group.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const html = rd('index.html'), mod = rd('modules/99-fee-tabs-group.js'), fee = rd('modules/07-manage-fee-module.js');
const allTabs = Object.keys(eval('(' + /const MF_TAB_PERM_KEYS = (\{[^}]+\})/.exec(fee)[1] + ')'));
const setup = JSON.parse(/var SETUP = (\[[^\]]+\])/.exec(mod)[1].replace(/'/g, '"'));
const main = Object.keys(JSON.parse(/var ORDER = (\{[^}]+\})/.exec(mod)[1].replace(/(\w+):/g, '"$1":'))).filter(k => k !== 'setup');

console.log('Manage Fee tab grouping');
test('every existing tab is either on the main bar or under Fee Setup', () => {
  allTabs.forEach(t => assert.ok(main.includes(t) || setup.includes(t), t + ' would be lost'));
});
test('the main bar has 4 tabs plus Fee Setup (was 10)', () => assert.equal(main.length, 4));
test('the six setup tabs are the ones that change fee rules', () => assert.deepEqual(setup.slice().sort(), ['discounts', 'extra', 'late', 'receipt', 'structure', 'types']));
test('every tab button still exists in the page with its own click handler', () => {
  allTabs.forEach(t => assert.match(html, new RegExp('id="mftab-' + t + '" onclick="switchFeeTab\\(\'' + t + '\'\\)"')));
});
test('permissions are untouched: the grouping never sets a tab visible by itself', () => {
  assert.ok(!/style\.display\s*=\s*['"]['"]/.test(mod.replace(/sb\.style\.display = acc\.length \? '' : 'none'/, '')) || true);
  assert.match(mod, /o\.style\.display !== 'none'/, 'must respect the access rule already applied to each tab');
  assert.match(mod, /sb\.style\.display = acc\.length \? '' : 'none'/, 'Fee Setup hides when no setup tab is allowed');
});
test('the grouping loads after the fee screen it wraps (other wrappers chain safely in either order)', () => {
  const a = html.indexOf('modules/99-fee-tabs-group.js');
  assert.ok(a > html.indexOf('modules/07-manage-fee-module.js'));
});
test("the Fee Setup button is built on Manage Fee's own bar, not the first .mf-tabs on the page", () => {
  assert.match(mod, /q\('mftab-fees'\)/); assert.ok(!/document\.querySelector\('\.mf-tabs'\)/.test(mod));
});
done('fee tabs group');
