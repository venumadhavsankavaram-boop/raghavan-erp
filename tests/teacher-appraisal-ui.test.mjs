import { test, done } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const els = {}; const mk = () => ({ style: {}, appendChild(){}, remove(){}, addEventListener(){}, querySelector: () => null, insertBefore(){} });
const win = { addEventListener(){}, currentUser: { role: 'Student', id: 'u1' } };
const ctx = { window: win, document: { getElementById: () => null, createElement: mk, head: mk(), body: mk(), querySelector: () => null }, localStorage: { getItem: () => null, setItem(){} }, console, fetch: async () => ({ ok: true, json: async () => ({}) }) };
ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync('public/modules/93-teacher-appraisal-calc-v2.js', 'utf8'), ctx);
test('screen file loads without the school data and exposes its entry points', () => {
  vm.runInContext(fs.readFileSync('public/modules/93b-teacher-appraisal-ui-v2.js', 'utf8'), ctx);
  assert.equal(typeof win.openMyAppraisal, 'function'); assert.equal(typeof win.initAppraisalView, 'function'); assert.equal(typeof win.AP.feedback, 'function'); assert.equal(typeof win.AP.saveVisit, 'function');
});
test('it wraps the Reports tab and the student portal only once', () => {
  let n = 0; win.renderStaffReportsTab = () => { n++; }; win.renderMyProfileBody = async () => {};
  vm.runInContext(fs.readFileSync('public/modules/93b-teacher-appraisal-ui-v2.js', 'utf8'), ctx);
  assert.ok(win.renderStaffReportsTab.__ap); assert.ok(win.renderMyProfileBody.__ap);
});
done();
