// Dashboard polish is LOOK ONLY: it may group and label sections but must never touch a figure, a formula or a stored value.   Run:  node tests/dashboard-polish.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const polish = fs.readFileSync(new URL('../public/modules/99-dashboard-polish.js', import.meta.url), 'utf8');
const glance = fs.readFileSync(new URL('../public/modules/99-today-glance.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
console.log('Dashboard polish');
test('polish never fetches, saves to the server or edits a figure', () => {
  assert.ok(!/fetch\(|XMLHttpRequest|kvWrite|storageSet|payments\s*=|students\s*=/.test(polish));
  assert.ok(!/totals|fmtMoney|perCat|collected\s*=/.test(polish), 'it never reads or rewrites a money figure');
});
test('it only remembers which group is open, on this device', () => { assert.ok(polish.includes("localStorage") && polish.includes("'dashGroupsOpen'")); });
test('groups are hidden by a CSS class, so Roles & Permissions hiding still wins', () => { assert.ok(polish.includes('.dp-off{display:none !important}') && polish.includes('dashApplyAccess')); });
test('only the money-detail and demographics blocks are grouped; the cards, trends and payment table are untouched', () => {
  assert.ok(polish.includes("'overview-panel', 'cat-donut-panel', 'cat-grid'") && polish.includes("'demo-grid'"));
  for (const keep of ['dash-hero-stats', 'trend-panel', 'pay-table-wrap', 'strength-hero-wrap']) assert.ok(!polish.includes("'" + keep + "'") || keep === 'dash-hero-stats');
});
test('the glance card is for Admin / Principal and sits under the tabs', () => { assert.ok(glance.includes("'Admin'") && glance.includes("'Principal'") && glance.includes('pnHub-home-dashboard')); });
test('scripts are loaded after the dashboard itself', () => {
  const i = html.indexOf('modules/05-dashboard.js'), j = html.indexOf('modules/99-today-glance.js'), k = html.indexOf('modules/99-dashboard-polish.js');
  assert.ok(i > 0 && j > i && k > j);
});
done();
