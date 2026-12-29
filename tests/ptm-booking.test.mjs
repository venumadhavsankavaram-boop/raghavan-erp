// PTM booking: switch, slots, one slot per child, no double booking, cancel window, who sees what.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as R from '../ptm-rules.js';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('PTM booking');
const ON = { enabled: true, cancelHours: 2 };
const ev = { id: 'e1', status: 'Open', classes: [], eventDate: '2027-02-10', startTime: '10:00', endTime: '11:00', slotMinutes: 15 };
const at = (date, hm) => ({ date, hm });
test('PTM is OFF unless the Admin switches it on', () => {
  assert.equal(R.settingsFrom(undefined).enabled, false); assert.equal(R.settingsFrom({}).enabled, false); assert.equal(R.settingsFrom({ enabled: 'yes' }).enabled, false); assert.equal(R.settingsFrom({ enabled: true }).enabled, true);
  assert.equal(R.checkBooking({ settings: undefined, event: ev, className: '1st Class', slot: '10:00', mine: null, taken: new Set(), hasTeacher: true, now: at('2027-02-01', '09:00') }).status, 403);
});
test('slots are generated from the window and slot length', () => {
  assert.deepEqual(R.slotsFor(ev), ['10:00', '10:15', '10:30', '10:45']);
  assert.deepEqual(R.slotsFor({ startTime: '10:00', endTime: '10:50', slotMinutes: 20 }), ['10:00', '10:20']);
  assert.deepEqual(R.slotsFor({ startTime: '11:00', endTime: '10:00', slotMinutes: 10 }), []);
});
test('the meeting form is checked', () => {
  const good = { title: 'PTM Term 1', eventDate: '2027-02-10', startTime: '10:00', endTime: '13:00', slotMinutes: 10, classes: ['1st Class', '1st Class'] };
  assert.deepEqual(R.checkEvent(good).event.classes, ['1st Class']);
  ['title', 'eventDate', 'startTime', 'endTime'].forEach(k => assert.ok(R.checkEvent({ ...good, [k]: '' }).error));
  assert.ok(R.checkEvent({ ...good, endTime: '09:00' }).error); assert.ok(R.checkEvent({ ...good, slotMinutes: 2 }).error);
  assert.ok(R.checkEvent({ ...good, eventDate: '2027-02-30' }).error); assert.ok(R.checkEvent({ ...good, startTime: '00:00', endTime: '23:00', slotMinutes: 5 }).error);
});
test('only an Open meeting for the child\'s class can be booked', () => {
  assert.ok(R.eventForStudent(ev, '5th Class'));
  assert.ok(!R.eventForStudent({ ...ev, status: 'Draft' }, '5th Class')); assert.ok(!R.eventForStudent({ ...ev, status: 'Closed' }, '5th Class'));
  assert.ok(R.eventForStudent({ ...ev, classes: ['5th Class'] }, '5th Class')); assert.ok(!R.eventForStudent({ ...ev, classes: ['5th Class'] }, '6th Class'));
});
const base = { settings: ON, event: ev, className: '1st Class', slot: '10:15', mine: null, taken: new Set(), hasTeacher: true, now: at('2027-02-01', '09:00') };
test('booking: one slot per child, no double booking, no past slot, needs a class teacher', () => {
  assert.ok(R.checkBooking(base).ok);
  assert.equal(R.checkBooking({ ...base, slot: '10:20' }).status, 400);
  assert.equal(R.checkBooking({ ...base, taken: new Set(['10:15']) }).status, 409);
  assert.equal(R.checkBooking({ ...base, mine: { slotStart: '10:00' } }).status, 409);
  assert.equal(R.checkBooking({ ...base, hasTeacher: false }).status, 409);
  assert.equal(R.checkBooking({ ...base, now: at('2027-02-10', '10:30') }).status, 409);
  assert.ok(R.checkBooking({ ...base, now: at('2027-02-10', '10:00'), slot: '10:15' }).ok);
  assert.equal(R.checkBooking({ ...base, now: at('2027-02-11', '08:00') }).status, 409);
});
test('cancel: own booking only, until the cut-off before the slot', () => {
  const bk = { bookedBy: 'u1', status: 'Booked', slotStart: '10:30' };
  assert.ok(R.checkCancel({ settings: ON, booking: bk, event: ev, userId: 'u1', now: at('2027-02-10', '08:00') }).ok);
  assert.equal(R.checkCancel({ settings: ON, booking: bk, event: ev, userId: 'u1', now: at('2027-02-10', '08:31') }).status, 409);
  assert.ok(R.checkCancel({ settings: ON, booking: bk, event: ev, userId: 'u1', now: at('2027-02-09', '23:00') }).ok);
  assert.equal(R.checkCancel({ settings: ON, booking: bk, event: ev, userId: 'u2', now: at('2027-02-01', '08:00') }).status, 403);
  assert.equal(R.checkCancel({ settings: ON, booking: { ...bk, status: 'Cancelled' }, event: ev, userId: 'u1', now: at('2027-02-01', '08:00') }).status, 409);
});
test('staff access: Admin all; Principal all; class teacher own class; others only if ticked; parents none', () => {
  assert.deepEqual(R.ptmAccess({ role: 'Admin' }), { scope: 'all', canManage: true, canMark: true });
  assert.deepEqual(R.ptmAccess({ role: 'Principal' }), { scope: 'all', canManage: true, canMark: true });
  assert.deepEqual(R.ptmAccess({ role: 'Teacher', classTeacherOf: { className: 'A', section: 'B' } }), { scope: 'class', canManage: false, canMark: true });
  assert.equal(R.ptmAccess({ role: 'Teacher', classTeacherOf: null }).scope, 'none');
  assert.equal(R.ptmAccess({ role: 'Parent' }).scope, 'none');
  assert.equal(R.ptmAccess({ role: 'Accountant' }).scope, 'none');
  assert.deepEqual(R.ptmAccess({ role: 'Accountant', override: { view: true } }), { scope: 'all', canManage: false, canMark: false });
});
test('marking: own class only, only once the day has come, only came / did not come', () => {
  const acc = R.ptmAccess({ role: 'Teacher', classTeacherOf: { className: '1st Class', section: 'A' } });
  const ct = { className: '1st Class', section: 'A' };
  const b = { className: '1st Class', section: 'A', status: 'Booked' };
  assert.equal(R.checkMark(acc, b, ct, 'Attended', ev, at('2027-02-10', '10:20')).status, 'Attended');
  assert.equal(R.checkMark(acc, { ...b, section: 'B' }, ct, 'Attended', ev, at('2027-02-10', '10:20')).status, 403);
  assert.equal(R.checkMark(acc, b, ct, 'Attended', ev, at('2027-02-09', '10:20')).status, 409);
  assert.equal(R.checkMark(acc, b, ct, 'Other', ev, at('2027-02-10', '10:20')).status, 400);
  assert.equal(R.checkMark(acc, { ...b, status: 'Cancelled' }, ct, 'Attended', ev, at('2027-02-10', '10:20')).status, 409);
});
test('server: unique keys stop double booking; own child only; no booking while viewing as; switch is Admin-only; opening alerts once', () => {
  const s = rd('server.js');
  assert.match(s, /UNIQUE KEY uq_ptm_slot \(slot_key\), UNIQUE KEY uq_ptm_student \(student_key\)/);
  assert.match(s, /slot_key = NULL, student_key = NULL/);
  const post = s.slice(s.indexOf("app.post('/api/ptm/bookings'"), s.indexOf("app.put('/api/ptm/bookings/:id'"));
  assert.match(post, /impersonatedBy/); assert.match(post, /getLinkedStudent\(req\.authUser\.id\)/); assert.match(post, /duplicate/i);
  assert.match(s, /app\.put\('\/api\/ptm\/settings'[\s\S]{0,200}role !== 'Admin'/);
  assert.match(s, /key === 'ptm-settings'/);
  assert.match(s, /if \(!ev\.openedAt\) ptmNotifyOpened/);
  assert.match(s, /Switch PTM booking ON first/);
});
test('pages: PTM tab hides until ON, Inbox tab and permission row are wired; certificate tab also hides until ON', () => {
  const c = rd('99d-ptm-booking.js');
  assert.match(c, /mptab-ptm/); assert.match(c, /inboxtab-ptm/); assert.match(c, /settings\.enabled === true/);
  assert.match(rd('99b-certificate-requests.js'), /settings\.enabled === true\) \? '' : 'none'/);
  assert.match(rd('02-roles-permissions.js'), /key:'inbox_ptm'/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /99d-ptm-booking\.js/);
});
done();
