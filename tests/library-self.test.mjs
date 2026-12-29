// Library self-service: switch, own-child loans, fines shown (not charged), reserve limits, who may answer, Collected needs a real issue.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as R from '../library-self-rules.js';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('Library self-service');
const ON = { enabled: true, maxOpen: 2, holdDays: 3, showFines: true };
const book = { id: 'b1', title: 'Wings of Fire', author: 'Kalam', category: 'Biography', shelfLocation: 'A2', availableCopies: 1, totalCopies: 2 };
test('OFF unless the Admin switches it on; bad numbers fall back', () => {
  assert.equal(R.settingsFrom(undefined).enabled, false); assert.equal(R.settingsFrom({ enabled: 'yes' }).enabled, false);
  assert.equal(R.checkReserve({ settings: undefined, book, openNow: [], holding: [] }).status, 403);
  const s = R.settingsFrom({ enabled: true, maxOpen: 99, holdDays: 0 }); assert.equal(s.maxOpen, 2); assert.equal(s.holdDays, 3); assert.equal(s.showFines, true);
});
const issues = [
  { id: 'i1', bookId: 'b1', bookTitle: 'Wings of Fire', borrowerType: 'Student', borrowerId: 's1', issueDate: '2027-01-01', dueDate: '2027-01-15', status: 'Issued' },
  { id: 'i2', bookId: 'b2', bookTitle: 'Other child book', borrowerType: 'Student', borrowerId: 's2', issueDate: '2027-01-01', dueDate: '2027-01-15', status: 'Issued' },
  { id: 'i3', bookId: 'b3', bookTitle: 'Staff book', borrowerType: 'Staff', borrowerId: 's1', issueDate: '2027-01-01', dueDate: '2027-01-15', status: 'Issued' },
  { id: 'i4', bookId: 'b4', bookTitle: 'Old', borrowerType: 'Student', borrowerId: 's1', issueDate: '2026-12-01', dueDate: '2026-12-15', returnDate: '2026-12-20', status: 'Returned', fineAmount: 10 },
];
test('a child sees only their own loans; days late and fine so far are worked out', () => {
  const l = R.loansFor(issues, 's1', 2, '2027-01-20', true);
  assert.equal(l.current.length, 1); assert.equal(l.current[0].bookTitle, 'Wings of Fire'); assert.equal(l.current[0].daysLate, 5); assert.equal(l.current[0].fineSoFar, 10);
  assert.equal(l.past.length, 1); assert.equal(l.past[0].fineAmount, 10);
  const none = R.loansFor(issues, 's1', 2, '2027-01-20', false); assert.equal(none.current[0].fineSoFar, 0); assert.equal(none.past[0].fineAmount, 0);
  assert.equal(R.loansFor(issues, 's1', 2, '2027-01-10', true).current[0].daysLate, 0);
  assert.equal(R.loansFor(null, 's1', 2, '2027-01-10', true).current.length, 0);
});
test('catalogue search shows only what a family needs', () => {
  const r = R.searchBooks([book, { ...book, id: 'b9', title: 'Maths', author: 'X', availableCopies: 0 }], 'wing');
  assert.equal(r.length, 1); assert.deepEqual(Object.keys(r[0]).sort(), ['author', 'available', 'category', 'id', 'shelfLocation', 'title']); assert.equal(r[0].available, true);
  assert.equal(R.searchBooks([book], 'w').length, 0); assert.equal(R.searchBooks([book], 'MATHS').length, 0);
  assert.equal(R.searchBooks([{ ...book, availableCopies: 0 }], 'fire')[0].available, false);
});
test('reserve: not twice, not a held book, limited at a time', () => {
  assert.equal(R.checkReserve({ settings: ON, book, openNow: [], holding: [] }).ok, true);
  assert.equal(R.checkReserve({ settings: ON, book, openNow: [], holding: ['b1'] }).status, 409);
  assert.equal(R.checkReserve({ settings: ON, book, openNow: [{ bookId: 'b1', status: 'Requested' }], holding: [] }).status, 409);
  assert.equal(R.checkReserve({ settings: ON, book, openNow: [{ bookId: 'x', status: 'Requested' }, { bookId: 'y', status: 'Ready' }], holding: [] }).status, 429);
  assert.equal(R.checkReserve({ settings: ON, book, openNow: [{ bookId: 'x', status: 'Collected' }, { bookId: 'y', status: 'Declined' }], holding: [] }).ok, true);
  assert.equal(R.checkReserve({ settings: ON, book: null, openNow: [], holding: [] }).status, 404);
});
test('only the parent who asked can cancel, and only while open', () => {
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Requested' }, 'u1').ok, true);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Ready' }, 'u1').ok, true);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Requested' }, 'u2').status, 403);
  assert.equal(R.checkCancel({ requestedBy: 'u1', status: 'Collected' }, 'u1').status, 409);
});
test('who may answer: Admin, Principal by default, others only if ticked, families never', () => {
  assert.equal(R.libAccess({ role: 'Admin' }).canProcess, true);
  assert.equal(R.libAccess({ role: 'Principal' }).canProcess, true);
  assert.equal(R.libAccess({ role: 'Teacher' }).scope, 'none');
  assert.equal(R.libAccess({ role: 'Parent' }).scope, 'none'); assert.equal(R.libAccess({ role: 'Student', override: { view: true, approve: true } }).canProcess, false);
  const t = R.libAccess({ role: 'Teacher', override: { view: true } }); assert.equal(t.scope, 'all'); assert.equal(t.canProcess, false);
  assert.equal(R.libAccess({ role: 'Teacher', override: { view: true, approve: true } }).canProcess, true);
  assert.equal(R.libAccess({ role: 'Principal', override: { view: false } }).scope, 'none');
});
test('decisions: Ready needs a copy, Decline needs a reason, Collected needs a real issue', () => {
  const acc = { canProcess: true }, req = s => ({ status: s });
  assert.equal(R.checkDecision(acc, req('Requested'), 'Ready', { availableNow: true }).status, 'Ready');
  assert.equal(R.checkDecision(acc, req('Requested'), 'Ready', { availableNow: false }).status, 409);
  assert.equal(R.checkDecision(acc, req('Ready'), 'Ready', { availableNow: true }).status, 409);
  assert.equal(R.checkDecision(acc, req('Requested'), 'Declined', { reason: '' }).status, 400);
  assert.equal(R.checkDecision(acc, req('Ready'), 'Declined', { reason: 'Book is damaged' }).status, 'Declined');
  assert.equal(R.checkDecision(acc, req('Requested'), 'Collected', { issuedSince: true }).status, 409);
  assert.equal(R.checkDecision(acc, req('Ready'), 'Collected', { issuedSince: false }).status, 409);
  assert.equal(R.checkDecision(acc, req('Ready'), 'Collected', { issuedSince: true }).status, 'Collected');
  assert.equal(R.checkDecision({ canProcess: false }, req('Requested'), 'Ready', { availableNow: true }).status, 403);
  assert.equal(R.checkDecision(acc, req('Declined'), 'Declined', { reason: 'again again' }).status, 409);
});
test('dates: hold-until adds days', () => { assert.equal(R.addDays('2027-01-30', 3), '2027-02-02'); assert.equal(R.daysBetween('2027-01-15', '2027-01-20'), 5); });
test('server: own child only, view-as blocked, Admin-only switch, duplicate guard, no stock or fee changes', () => {
  const s = rd('server.js');
  assert.match(s, /import \* as libSelfRules from '\.\/library-self-rules\.js'/);
  const post = s.slice(s.indexOf("app.post('/api/library-self/requests'"), s.indexOf("app.put('/api/library-self/requests/:id'"));
  assert.match(post, /impersonatedBy/); assert.match(post, /getLinkedStudent\(req\.authUser\.id\)/); assert.match(post, /duplicate/i);
  assert.match(s, /app\.put\('\/api\/library-self\/settings'[\s\S]{0,200}role !== 'Admin'/);
  assert.match(s, /key === 'library-self-settings'/);
  assert.match(s, /open_key VARCHAR\(255\) NULL, UNIQUE KEY uq_library_request_open/);
  const a0 = s.indexOf('// ---------- Library self-service'), all = s.slice(a0, s.indexOf('// ---------- Fee reminders', a0));
  assert.doesNotMatch(all, /kvWrite\('library-(books|issues)'/); assert.doesNotMatch(all, /student_extra_fees|studentExtraFees/);
  assert.match(all, /issuedSince/);
});
test('pages: Library tab hides until ON, Inbox tab and permission row wired', () => {
  const c = rd('99e-library-self.js');
  assert.match(c, /mptab-library/); assert.match(c, /inboxtab-library/); assert.match(c, /settings\.enabled === true/);
  assert.match(rd('02-roles-permissions.js'), /key:'inbox_library'/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /99e-library-self\.js/);
});
done();
