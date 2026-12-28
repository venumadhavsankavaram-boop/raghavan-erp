// Mid-year joining fee rule: June-August = full year; later: on/before the 15th = from that month, after = from next month.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const src = fs.readFileSync(new URL('../public/modules/04c-joining-fee.js', import.meta.url), 'utf8');
const pure = src.slice(0, src.indexOf('/* ---------- 2. Adapter over the app'));
const L = vm.runInContext(pure + '\n;({ jfPolicy, jfPlan, jfSnapshot, jfOverride, jfFactor, jfAmount, jfAdjust })', vm.createContext({ OBJECT_BACKED_KEYS: {} }));
const AY = '2026-2027';
console.log('Mid-year joining fee');
test('policy ships OFF with the agreed defaults', () => {
  const p = L.jfPolicy({}); assert.equal(p.on, false); assert.equal(p.afterMonth, 8); assert.equal(p.cutoffDay, 15); assert.equal(p.startMonth, 6);
});
test('June, July and August joiners pay the full year', () => {
  for (const d of ['2026-06-01', '2026-07-20', '2026-08-31']) assert.equal(L.jfPlan({}, d, AY).applies, false, d);
  assert.equal(L.jfSnapshot({}, '2026-08-31', AY), null);
});
test('September on/before the 15th: from September, 9 months', () => {
  const p = L.jfPlan({}, '2026-09-15', AY); assert.equal(p.months, 9); assert.equal(p.fromMonth, '2026-09');
  assert.equal(L.jfPlan({}, '2026-09-10', AY).months, 9);
});
test('September after the 15th: from October, 8 months', () => {
  const p = L.jfPlan({}, '2026-09-16', AY); assert.equal(p.months, 8); assert.equal(p.fromMonth, '2026-10'); assert.equal(p.nextMonth, true);
});
test('crosses the new year and the last month', () => {
  assert.equal(L.jfPlan({}, '2027-01-05', AY).months, 5);
  assert.equal(L.jfPlan({}, '2027-05-10', AY).months, 1);
  const last = L.jfPlan({}, '2027-05-20', AY); assert.equal(last.months, 0); assert.equal(last.fromMonth, '');
});
test('dates outside the year or missing change nothing', () => {
  assert.equal(L.jfPlan({}, '2026-05-30', AY).applies, false);
  assert.equal(L.jfPlan({}, '2027-06-01', AY).applies, false);
  assert.equal(L.jfPlan({}, '', AY).applies, false);
});
test('factor: only this year, only flagged heads, never above 1', () => {
  const sn = L.jfSnapshot({}, '2026-09-20', AY, 'Admin', 'x');
  assert.equal(L.jfFactor(sn, AY, 'fee'), 8 / 12);
  assert.equal(L.jfFactor(sn, '2027-2028', 'fee'), 1);
  assert.equal(L.jfFactor(sn, AY, 'stock'), 1);
  assert.equal(L.jfFactor(null, AY, 'fee'), 1);
  assert.equal(L.jfFactor('junk', AY, 'fee'), 1);
});
test('amounts round to whole rupees and full factor is untouched', () => {
  assert.equal(L.jfAmount(30000, 8 / 12), 20000); assert.equal(L.jfAmount(10000, 9 / 12), 7500); assert.equal(L.jfAmount(12345, 1), 12345);
  assert.equal(L.jfAmount(1000, 5 / 12), 417);
});
test('Admin override keeps the original months and the reason', () => {
  const sn = L.jfSnapshot({}, '2026-09-20', AY, 'a', 't'); const o = L.jfOverride(sn, 10, 'Joined late by school delay', 'Admin', 't2');
  assert.equal(o.months, 10); assert.equal(o.originalMonths, 8); assert.equal(o.overridden, true);
  assert.equal(L.jfOverride(o, 6, 'again', 'Admin', 't3').originalMonths, 8);
});
test('a July-to-April school (10 months): 28 Dec joiner pays Jan-Apr = 4 of 10', () => {
  const P = { startMonth: 7, afterMonth: 8, yearMonths: 10 };
  const p = L.jfPlan(P, '2026-12-28', AY); assert.equal(p.months, 4); assert.equal(p.fromMonth, '2027-01');
  assert.equal(L.jfPlan(P, '2026-12-10', AY).months, 5);
  assert.equal(L.jfPlan(P, '2026-08-30', AY).applies, false); assert.equal(L.jfPlan(P, '2026-06-20', AY).applies, false);
  assert.equal(L.jfPlan(P, '2027-04-20', AY).months, 0);
  const sn = L.jfSnapshot(P, '2026-12-28', AY, 'a', 't');
  assert.equal(L.jfAmount(10000, L.jfFactor(sn, AY, 'fee')), 4000);
  assert.equal(L.jfOverride(sn, 99, 'x', 'a', 't').months, 10);
});
test('Admin can type an exact Tuition amount; it wins over months, only this year, and can be cleared', () => {
  const sn = L.jfSnapshot({}, '2026-09-20', AY, 'a', 't');
  const o = L.jfOverride(sn, 8, 'Agreed with parent', 'Admin', 't2', '4500');
  assert.equal(L.jfAdjust(o, AY, 'fee', 30000), 4500); assert.equal(L.jfAdjust(o, AY, 'bus', 6000), 4000);
  assert.equal(L.jfAdjust(o, '2027-2028', 'fee', 30000), 30000);
  const c = L.jfOverride(o, 8, 'back to months', 'Admin', 't3', ''); assert.equal(L.jfAdjust(c, AY, 'fee', 30000), 20000);
  assert.equal(L.jfAdjust(L.jfOverride(sn, 8, 'x', 'a', 't', '-5'), AY, 'fee', 100), 0);
});
test('the screens, totals, reports and reminders all use the rule', () => {
  const rd = f => fs.readFileSync(new URL('../public/modules/' + f, import.meta.url), 'utf8');
  assert.ok(rd('04-finance-data-layer.js').match(/joinFeeAdjust/g).length >= 4);
  assert.match(rd('13b-fee-reports-v2.js'), /joinFeeAdjust/); assert.match(rd('08d-fee-pro.js'), /joinFeeAdjust/);
  assert.match(rd('28-study-certificate-wizard-bootstrap.js'), /jfStampNewAdmission/);
  assert.match(rd('07b-student-fees-ui.js'), /jfBannerHtml/); assert.match(rd('04b-fee-schedule-panel.js'), /jfSettingsHtml/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /04c-joining-fee\.js/); assert.match(rd('02-roles-permissions.js'), /managefee_joining/);
  const srv = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(srv, /jf\.jfAdjust\(snap, ctx\.ay, 'fee'/); assert.match(srv, /'joining-fee-policy': \['managefee'\]/);
});
test('the import path never stamps a joiner', () => {
  assert.doesNotMatch(fs.readFileSync(new URL('../public/modules/26b-student-import-v2.js', import.meta.url), 'utf8'), /jfStampNewAdmission|joinFee/);
});
done();
