// Approvals Center "Decided" tab: lists approved/rejected items from every source, scoped by role, read-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
let passed = 0, failed = 0; const queue = [];
const test = (n, f) => queue.push([n, f]);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'public/modules/99-approvals-history.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const leaves = [
  { id: 'l1', staffId: 's1', staffName: 'Rani', fromDate: '2026-12-10', toDate: '2026-12-11', reason: 'Fever', status: 'Approved', requestedBy: 'u_rani', requestedByName: 'Rani', requestedAt: '2026-12-08T04:00:00.000Z', decidedByName: 'Principal', decidedAt: '2026-12-08T09:00:00.000Z' },
  { id: 'l2', staffId: 's1', staffName: 'Rani', fromDate: '2026-12-15', toDate: '2026-12-15', reason: '', status: 'Approved', requestedBy: 'u_admin', requestedByName: 'Office', requestedAt: '2026-12-14T04:00:00.000Z', decidedByName: 'Admin', decidedAt: '2026-12-14T05:00:00.000Z' },
  { id: 'l3', staffId: 's2', staffName: 'Ravi', fromDate: '2026-12-20', toDate: '2026-12-20', reason: 'Trip', status: 'Rejected', requestedBy: 'u_ravi', requestedByName: 'Ravi', requestedAt: '2026-12-18T04:00:00.000Z', decidedByName: 'Principal', decidedAt: '2026-12-19T04:00:00.000Z', decisionNote: 'Exam week' },
  { id: 'l4', staffId: 's2', staffName: 'Ravi', fromDate: '2026-12-28', toDate: '2026-12-28', reason: 'x', status: 'Pending', requestedBy: 'u_ravi', requestedByName: 'Ravi', requestedAt: '2026-12-25T04:00:00.000Z' },
];
const dels = [
  { id: 'd1', recordLabel: 'Test Student (Adm# 9)', reason: 'dup', status: 'Approved', requestedByName: 'Office', requestedAt: '2026-12-01T04:00:00.000Z', firstApprovedByName: 'Admin', firstApprovedAt: '2026-12-01T05:00:00.000Z', decidedByName: 'Principal', decidedAt: '2026-12-02T05:00:00.000Z' },
  { id: 'd2', recordLabel: 'Other (Adm# 3)', reason: 'x', status: 'Pending Final Approval', requestedByName: 'Office', requestedAt: '2026-12-03T04:00:00.000Z' },
];
const make = (role, extra = {}) => {
  const calls = [];
  const ctx = {
    window: {}, document: { getElementById: () => null, createElement: () => ({}) }, console, Promise, JSON, Date, Array, Object, String, Number, RegExp, setTimeout, clearTimeout,
    currentUser: { role, id: 'u_' + role.toLowerCase(), name: role },
    getRolePermission: (r, m, a) => !!(extra.perms || {})[m],
    fmtMoney: n => '₹' + n,
    staffList: [{ id: 's1', firstName: 'Rani', lastName: 'K', linkedUserId: 'u_rani' }, { id: 's2', firstName: 'Ravi', lastName: 'P' }],
    students: [{ id: 'st1', firstName: 'Asha', lastName: 'Rao' }],
    pendingApprovals: [
      { id: 'p1', type: 'promote', status: 'Approved', explanation: 'Promote 5A', requestedBy: 'Teacher A', requestDate: '2026-12-05', decidedBy: 'Admin', decidedAt: '2026-12-06T04:00:00.000Z' },
      { id: 'p2', type: 'inventory_item', status: 'Rejected', explanation: 'Stock +10', requestedBy: 'Clerk', requestDate: '2026-12-07' },
      { id: 'p3', type: 'transfer', status: 'Pending', explanation: 'x', requestedBy: 'T', requestDate: '2026-12-08' },
    ],
    feeRefunds: [
      { id: 'r1', refundNo: 'RF-1', status: 'processed', studentName: 'Asha Rao', total: 500, reasonCode: 'excess', requestedBy: 'Clerk', requestedAt: '2026-12-09T04:00:00.000Z', approvedBy: 'Clerk', approvedAt: '2026-12-09T05:00:00.000Z' },
      { id: 'r2', refundNo: 'RF-2', status: 'pending', studentName: 'X', total: 1 },
    ],
    studentDiscounts: [],
    groupedDiscountRows: () => [{ status: 'Approved', studentId: 'st1', note: 'Sibling', requestedBy: 'Clerk', approvedBy: 'Admin', records: [{ requestedDate: '2026-12-02', approvedDate: '2026-12-03' }] }, { status: 'Pending', studentId: 'st1', records: [{}] }],
    staffPayrollRecords: [{ staffId: 's1', month: '2026-11', status: 'Approved', netSalary: 20000, approvedBy: 'Admin', approvedDate: '2026-12-01', generatedDate: '2026-11-30' }, { staffId: 's1', month: '2026-12', status: 'Draft', netSalary: 1 }],
    staffLeaveSpanLabel: r => r.fromDate + (r.toDate !== r.fromDate ? ' to ' + r.toDate : ''),
    fetch: async url => { calls.push(url); const body = /leave/.test(url) ? leaves : /deletion/.test(url) ? dels : []; return { ok: true, json: async () => body }; },
    openLeaveStatement: () => {},
  };
  ctx.window.renderApprovalsCenterModal = () => 'orig-render'; ctx.window.openApprovalsCenter = () => 'orig-open';
  ctx.window.openLeaveStatement = ctx.openLeaveStatement;
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  return { api: ctx.window.__approvalsHistory, calls, ctx };
};
test('Admin sees every decided kind, never the waiting ones', async () => {
  const { api } = make('Admin');
  const all = await api.build();
  const kinds = [...new Set(all.map(x => x.kind))].sort();
  assert.equal(JSON.stringify(kinds), JSON.stringify(['deletion', 'discount', 'leave', 'payroll', 'refund', 'request']));
  assert.equal(all.filter(x => x.kind === 'leave').length, 3, 'two approved + one rejected leave, the pending one is left out');
  assert.equal(all.filter(x => x.kind === 'deletion').length, 1, 'only the finished deletion request');
  assert.equal(all.filter(x => x.kind === 'request').length, 2);
  assert.equal(all.filter(x => x.kind === 'refund').length, 1);
  assert.equal(all.filter(x => x.kind === 'payroll').length, 1, 'draft payroll is not a decision');
});
test('newest decision first, with the dates in school time', async () => {
  const { api } = make('Admin');
  const all = await api.build();
  const days = all.map(x => x._day);
  assert.equal(JSON.stringify(days), JSON.stringify([...days].sort().reverse()));
  assert.equal(api.day('2026-12-24T10:07:22.000Z'), '24 Dec 2026');
  assert.equal(api.isoDay('2026-12-24T20:00:00.000Z'), '2026-12-25', '20:00 UTC is already the next day in India');
  assert.equal(api.day(''), '');
});
test('leave shows whether the staff member applied from their own login', async () => {
  const { api } = make('Principal');
  const l = (await api.build()).filter(x => x.kind === 'leave');
  const own = l.find(x => x.what.includes('Fever')), byOffice = l.find(x => x.what.startsWith('2026-12-15'));
  assert.match(own.flag[1], /own login/); assert.equal(own.flag[0], 'ok');
  assert.match(byOffice.flag[1], /Applied for them by Office/); assert.equal(byOffice.flag[0], 'warn');
  assert.equal(l.find(x => x.status === 'Rejected').note, 'Exam week');
  assert.equal(own.open.fn, 'openLeaveStatement');
});
test('the Principal sees leave, deletions and refunds but not fee discounts', async () => {
  const { api } = make('Principal');
  const kinds = new Set((await api.build()).map(x => x.kind));
  assert.ok(kinds.has('leave') && kinds.has('deletion') && kinds.has('refund'));
  assert.ok(!kinds.has('discount'));
});
test('a person who may only approve stock sees only stock requests, and reads no leave or deletion data', async () => {
  const { api, calls } = make('Teacher', { perms: { inventory: true } });
  const all = await api.build();
  assert.equal(JSON.stringify([...new Set(all.map(x => x.kind))]), JSON.stringify(['request']));
  assert.equal(all.length, 1); assert.equal(all[0].title, 'Inventory change request');
  assert.equal(calls.length, 0, 'no leave or deletion request was even fetched');
});
test('a person with no approval rights gets an empty history', async () => {
  const { api, calls } = make('Teacher');
  assert.equal((await api.build()).length, 0); assert.equal(calls.length, 0);
});
test('self-approval and unknown approvers are flagged', async () => {
  const { api } = make('Admin');
  const all = await api.build();
  assert.match(all.find(x => x.kind === 'refund').flag[1], /same person/);
  assert.match(all.find(x => x.kind === 'request' && x.status === 'Rejected').flag[1], /not known/);
});
test('filters: kind, status, dates and words', async () => {
  const { api } = make('Admin');
  const all = await api.build();
  // the filter object is private, so the visible rule is exercised through matches() after setting it with the same names
  const setf = (k, v) => { api.flt[k] = v; };
  assert.ok(api.flt, 'filters exposed for the test');
  setf('kind', 'leave'); assert.equal(all.filter(api.matches).length, 3); setf('kind', 'all');
  setf('status', 'Rejected'); assert.ok(all.filter(api.matches).every(x => /reject/i.test(x.status))); setf('status', 'all');
  setf('from', '2026-12-14'); setf('to', '2026-12-19'); assert.ok(all.filter(api.matches).every(x => x._day >= '2026-12-14' && x._day <= '2026-12-19')); setf('from', ''); setf('to', '');
  setf('q', 'rani fever'); assert.equal(all.filter(api.matches).length, 1); setf('q', '');
  assert.ok(all.filter(api.matches).length === all.length);
});
test('the module is loaded, and only reads: it never calls a save, approve, reject or delete', () => {
  assert.match(html, /<script src="modules\/99-approvals-history\.js"><\/script>/);
  assert.ok(!/storageSet|method\s*:\s*['"](POST|PUT|DELETE|PATCH)|approveFn|decideStaffLeaveRequest|decideDeletionRequest/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'read-only');
});
test('requests decided from now on record who decided and when', () => {
  for (const f of ['23-inventory-sales-admin-tools.js', '22-facilities-rooms-library-transport-timetable-part2.js']) {
    const t = fs.readFileSync(path.join(root, 'public/modules', f), 'utf8');
    assert.equal((t.match(/a\.decidedBy = currentUser\.name; a\.decidedAt = /g) || []).length, 2, f + ' approve and reject both record it');
  }
});
test('phone Sign out button exists, is shown on phones only and asks before signing out', () => {
  assert.match(html, /id="mobileSignOutBtn" onclick="phoneSignOut\(\)"/);
  assert.match(html, /\.mobile-signout-btn\{\s*display:none;/);
  assert.match(html, /@media \(max-width:820px\)\{[\s\S]*?\.mobile-signout-btn\{ display:flex; \}/);
  assert.match(html, /<script src="modules\/99-phone-signout\.js"><\/script>/);
  const m = fs.readFileSync(path.join(root, 'public/modules/99-phone-signout.js'), 'utf8');
  assert.match(m, /showConfirmDialog\('Sign out of the ERP on this phone\?'\)[\s\S]*logout\(\)/);
});
test('Roles & Permissions has an "Approvals centre: Decided list" row, on for Admin and Principal, and the Decided tab follows it', () => {
  const rp = fs.readFileSync(path.join(root, 'public/modules/02-roles-permissions.js'), 'utf8');
  const sb = fs.readFileSync(path.join(root, 'public/modules/01-sidebar-search-validation-auth.js'), 'utf8');
  assert.match(rp, /key:'approvals_decided'/);
  assert.match(sb, /Admin: \[[^\]]*'approvals_decided'/); assert.match(sb, /Principal: \[[^\]]*'approvals_decided'/);
  assert.match(src, /function canSeeDecided\(\)/); assert.match(src, /ov\.permissions\.approvals_decided\.view/);
});
for (const [n, f] of queue) { try { await f(); passed++; } catch (e) { failed++; console.log('FAIL', n, '-', e.message); } }
console.log(`approvals-history: ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
