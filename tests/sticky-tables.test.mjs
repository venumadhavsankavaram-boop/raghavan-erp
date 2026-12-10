// Sticky tables: wide tables pin header, first column and action buttons; narrow tables and phones are untouched.   Run:  node tests/sticky-tables.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'public/modules/99-sticky-tables.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const payroll = fs.readFileSync(path.join(root, 'public/modules/17-staff-assignments-wizard-payroll.js'), 'utf8');
test('the module is loaded by the page', () => { assert.ok(index.includes('<script src="modules/99-sticky-tables.js"></script>')); });
test('it only pins on desktop/tablet and only tables that really overflow', () => {
  assert.ok(src.includes('(min-width:821px)')); assert.ok(/scrollWidth\s*>\s*wrap\.clientWidth/.test(src));
});
test('it pins header, first column and the action column, and touches no data', () => {
  assert.ok(src.includes('position:sticky; top:0') && src.includes('stk-l') && src.includes('stk-r'));
  assert.ok(!/fetch\(|localStorage|XMLHttpRequest|\.value\s*=/.test(src));
});
test('payroll shows Approve first, with the same permission check and handler as before', () => {
  assert.ok(/canApprove \? `<button class="pay-approve-btn" onclick="approvePayroll\(/.test(payroll));
  assert.ok(payroll.indexOf('pay-approve-btn" onclick') < payroll.indexOf('Generate Draft'));
});

import vm from 'node:vm';
function boot({ perm = true, confirm = true, drafts }){
  const recs = drafts.map(d => ({ staffId: d.id, month: '2026-12', status: 'Draft', netSalary: d.saved, advanceDeduction: 0 }));
  const toasts = [], dialogs = [], approved = [];
  const win = {};
  const ctx = {
    window: win, document: { getElementById: () => null }, console,
    currentUser: { role: 'Admin', name: 'Venu' }, staffPayrollMonth: '2026-12', staffPayrollRecords: recs,
    getRolePermission: () => perm, getStaffSubpageAccess: () => perm, fmtMoney: n => '₹' + n,
    showToast: m => toasts.push(m), showConfirmDialog: async m => { dialogs.push(m); return confirm; },
    renderStaffBody(){}, storageSet: async () => {}, STAFF_PAYROLL_KEY: 'k',
    payrollStaffList: () => drafts.map(d => ({ id: d.id, firstName: d.name, lastName: '', department: 'Teaching' })),
    findPayrollRecord: (id, m) => recs.find(r => r.staffId === id) || null,
    computeStaffPayroll: (id) => ({ netSalary: drafts.find(d => d.id === id).shown }),
    staffList: [],
  };
  ctx.globalThis = ctx; vm.runInNewContext(payroll, ctx);
  ctx.computeStaffPayroll = (id) => ({ netSalary: drafts.find(d => d.id === id).shown });
  ctx.findPayrollRecord = (id) => recs.find(r => r.staffId === id) || null;
  // the real approvePayroll, so approval, the per-person dialog and the bulk flag are all exercised
  win.approvePayroll = ctx.approvePayroll; ctx.window = win;
  return { ctx, recs, toasts, dialogs };
}
test('approve all: approves only drafts whose saved net equals what the page shows, after one confirmation listing everyone', async () => {
  const t = boot({ drafts: [{ id: 'a', name: 'Asha', saved: 20000, shown: 20000 }, { id: 'b', name: 'Bala', saved: 18000, shown: 18000 }, { id: 'c', name: 'Chitra', saved: 15000, shown: 15500 }] });
  await t.ctx.approveAllPayroll('2026-12');
  assert.equal(t.dialogs.length, 1, 'one confirmation, not one per person');
  assert.ok(/Asha: ₹20000/.test(t.dialogs[0]) && /Bala: ₹18000/.test(t.dialogs[0]) && /TOTAL NET SALARY: ₹38000/.test(t.dialogs[0]));
  assert.ok(/NOT included.*Chitra/.test(t.dialogs[0]));
  assert.deepEqual(t.recs.map(r => r.status), ['Approved', 'Approved', 'Draft']);
});
test('approve all: nothing is approved without permission or when the dialog is cancelled', async () => {
  let t = boot({ perm: false, drafts: [{ id: 'a', name: 'Asha', saved: 20000, shown: 20000 }] });
  await t.ctx.approveAllPayroll('2026-12'); assert.equal(t.recs[0].status, 'Draft'); assert.equal(t.dialogs.length, 0);
  t = boot({ confirm: false, drafts: [{ id: 'a', name: 'Asha', saved: 20000, shown: 20000 }] });
  await t.ctx.approveAllPayroll('2026-12'); assert.equal(t.recs[0].status, 'Draft');
});
test('approve all: a zero or changed draft is never approved', async () => {
  const t = boot({ drafts: [{ id: 'a', name: 'Asha', saved: 0, shown: 0 }] });
  await t.ctx.approveAllPayroll('2026-12'); assert.equal(t.recs[0].status, 'Draft'); assert.equal(t.dialogs.length, 0);
});
done();
