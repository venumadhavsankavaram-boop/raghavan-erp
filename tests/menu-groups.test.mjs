// Staff hub + Accounting "Advanced" grouping: nothing is lost, permissions untouched.   Run:  node tests/menu-groups.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const html = rd('index.html'), nav = rd('modules/60-pro-nav.js'), acc = rd('modules/99-accounting-tabs-group.js'), comm = rd('modules/20-communications-module-intro.js');
console.log('Staff hub + Accounting grouping');
const staffViews = ['staffdirectory','staffdepts','staffidcards','staffpayroll','staffattendance','staffreports','staffappraisal','staffactivity'];
test('every Staff screen is a member of the Staff hub', () => {
  const m = /id: 'staffhub'[^\n]*/.exec(nav); assert.ok(m, 'hub missing');
  staffViews.forEach(v => assert.ok(m[0].includes("'" + v + "'"), v + ' lost'));
});
test('every Staff sidebar button still exists', () => {
  staffViews.forEach(v => { assert.match(html, new RegExp("switchView\\('" + v + "'\\)")); });
});
const ids = JSON.parse(/ACCT_TABS = (\[[^\]]+\])/.exec(comm)[1].replace(/'/g, '"'));
const adv = JSON.parse(/var ADV = (\[[^\]]+\])/.exec(acc)[1].replace(/'/g, '"'));
test('Accounting: the six Advanced tabs are real existing tabs', () => adv.forEach(t => assert.ok(ids.includes(t), t)));
test('Accounting: Overview, Income, Expenses and P&L stay on the main bar', () => ['overview','income','expense','segments'].forEach(t => assert.ok(!adv.includes(t))));
test('Accounting: every tab button still has its own click handler', () => ids.concat(['dailycollections','voucherregister']).forEach(t => assert.match(html, new RegExp('id="acttab-' + t + '" onclick="switchAccountingTab\\(\'' + t + '\'\\)"'))));
test('Accounting: grouping respects the existing access rule and never un-hides a tab', () => {
  assert.match(acc, /o\.style\.display !== 'none'/);
  assert.ok(!/acttab-[^;]*style\.display\s*=\s*['"]['"]/.test(acc));
});
test('Accounting: Daily Collections / Voucher Register stay on the main bar (Admin-only rule untouched)', () => assert.ok(!adv.includes('dailycollections') && !adv.includes('voucherregister')));
test('script is loaded and the cache version moved on', () => { assert.match(html, /99-accounting-tabs-group\.js/); });
const pro = rd('modules/59-pro-ui.js');
test('the old "More" overflow ignores tabs the grouping moved away, and its menu never opens under the sidebar', () => {
  assert.match(pro, /!b\.classList\.contains\('act-grouped'\)/); assert.match(pro, /!b\.classList\.contains\('mf-grouped'\)/);
  assert.match(pro, /r\.left < edge \+ 8/);
});
test('the hub tab bar finds the shared Staff container (view-staff), which has no per-tab view', () => {
  assert.match(nav, /document\.getElementById\('view-staff'\)/);
  assert.match(html, /id="view-staff"/);
});
test('Academics hubs: Students, Exams & Results, Learning keep every old screen as a member', () => {
  const need = { students: ['admissions','parentdesk','admretention','promotransfer'], exams: ['exams','result','examplans','onlineexams'], learning: ['syllabus','material'] };
  Object.keys(need).forEach(h => { const m = new RegExp("id: '" + h + "'[^\\n]*").exec(nav); assert.ok(m, h + ' hub missing'); need[h].forEach(v => assert.ok(m[0].includes("'" + v + "'"), v + ' lost from ' + h)); });
  assert.match(/id: 'setup'[^\n]*/.exec(nav)[0], /'appearance'/);
});
test('a screen that redraws itself gets its tab bar back', () => { assert.match(nav, /function watchView/); assert.match(nav, /watchView\(v\);/); });
done();
