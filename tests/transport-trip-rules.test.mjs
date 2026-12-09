// Transport trips, riders and daily runs: server rules, shared-rules copy, control-board states.   Run:  node tests/transport-trip-rules.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { load, test, done } from './helpers.mjs';
import { driverBoardingChange, driverRoutesFor, driverTripsToday, driverRunChange, checkTripsWrite, checkRidersWrite, checkRoutesWrite, checkRunsWrite, checkRunsData, busItemsForStudent, parentsMaySeeBus, tripRunState, tripPlannedMs, runDateIST } from '../transport-trip-rules.js';

const routes = [{ id: 'r1', name: 'Route 1', capacity: 3, stops: [{ id: 's1', name: 'Market' }, { id: 's2', name: 'Temple' }, { id: 's3', name: 'Park' }] }, { id: 'r2', name: 'Route 2', stops: [{ id: 'x1', name: 'Fort' }] }];
const trip = (o = {}) => ({ id: 't1', routeId: 'r1', name: 'Morning Trip 1', direction: 'Pickup', startTime: '07:00', durationMin: 60, stopIds: ['s1', 's2'], active: true, ...o });
const rider = (o = {}) => ({ id: 'a1', studentId: 'st1', tripId: 't1', stopId: 's1', ...o });
const bad = r => assert.ok(r && r.status === 400, 'expected 400, got ' + JSON.stringify(r));
const denied = r => assert.ok(r && r.status === 403, 'expected 403, got ' + JSON.stringify(r));

console.log('Trips');
test('a good trip is accepted', () => assert.equal(checkTripsWrite('Accountant', [], [trip()], routes, []), null));
test('trip needs a real route, name, direction, time, duration and stops', () => {
  bad(checkTripsWrite('Admin', [], [trip({ routeId: 'nope' })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ name: '  ' })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ direction: 'Sideways' })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ startTime: '7am' })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ durationMin: 5 })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ startTime: '23:30', durationMin: 60 })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ stopIds: [] })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ stopIds: ['s1', 's1'] })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip({ stopIds: ['x1'] })], routes, []));
});
test('trips of one bus may not overlap, with a gap to turn round', () => {
  bad(checkTripsWrite('Admin', [], [trip(), trip({ id: 't2', name: 'Trip 2', startTime: '07:30' })], routes, []));
  bad(checkTripsWrite('Admin', [], [trip(), trip({ id: 't2', name: 'Trip 2', startTime: '08:05' })], routes, []));
  assert.equal(checkTripsWrite('Admin', [], [trip(), trip({ id: 't2', name: 'Trip 2', startTime: '08:10' })], routes, []), null);
  assert.equal(checkTripsWrite('Admin', [], [trip(), trip({ id: 't2', routeId: 'r2', stopIds: ['x1'], startTime: '07:00' })], routes, []), null);
});
test('a switched-off trip does not block the time', () => {
  assert.equal(checkTripsWrite('Admin', [], [trip(), trip({ id: 't2', name: 'Old', startTime: '07:10', active: false })], routes, []), null);
});
test('a trip with riders cannot be deleted, switched off, or lose a stop they use', () => {
  bad(checkTripsWrite('Admin', [trip()], [], routes, [rider()]));
  bad(checkTripsWrite('Admin', [trip()], [trip({ active: false })], routes, [rider()]));
  bad(checkTripsWrite('Admin', [trip()], [trip({ stopIds: ['s2'] })], routes, [rider()]));
});
test('only the Admin can approve extra riders', () => {
  const over = { limit: 5, reason: 'Exam day', by: 'Venu' };
  denied(checkTripsWrite('Accountant', [trip()], [trip({ overCapacity: over })], routes, []));
  assert.equal(checkTripsWrite('Admin', [trip()], [trip({ overCapacity: over })], routes, []), null);
  assert.equal(checkTripsWrite('Accountant', [trip({ overCapacity: over })], [trip({ overCapacity: over, name: 'Morning Trip One' })], routes, []), null);
  bad(checkTripsWrite('Admin', [], [trip({ overCapacity: { limit: 5, reason: '', by: 'V' } })], routes, []));
});

console.log('Riders');
const trips2 = [trip(), trip({ id: 't2', name: 'Evening Trip', direction: 'Drop', startTime: '15:30' })];
test('a good rider is accepted', () => assert.equal(checkRidersWrite('Accountant', [], [rider()], trips2, routes), null));
test('rider needs a live trip and a stop of that trip', () => {
  bad(checkRidersWrite('Admin', [], [rider({ tripId: 'zz' })], trips2, routes));
  bad(checkRidersWrite('Admin', [], [rider({ stopId: 's3' })], trips2, routes));
  bad(checkRidersWrite('Admin', [], [rider()], [trip({ active: false })], routes));
});
test('one trip once, one trip per direction', () => {
  bad(checkRidersWrite('Admin', [], [rider(), rider({ id: 'a2' })], trips2, routes));
  const twoPick = [trip(), trip({ id: 't3', name: 'Trip 3', startTime: '09:00' })];
  bad(checkRidersWrite('Admin', [], [rider(), rider({ id: 'a2', tripId: 't3' })], twoPick, routes));
  assert.equal(checkRidersWrite('Admin', [], [rider(), rider({ id: 'a2', tripId: 't2' })], trips2, routes), null);
});
test('a trip cannot carry more riders than the seats unless the Admin approved it', () => {
  const four = [1, 2, 3, 4].map(i => rider({ id: 'a' + i, studentId: 'st' + i }));
  denied(checkRidersWrite('Accountant', [], four, trips2, routes));
  denied(checkRidersWrite('Admin', [], four, trips2, routes));
  const approved = [trip({ overCapacity: { limit: 4, reason: 'Exam day', by: 'Venu' } }), trips2[1]];
  assert.equal(checkRidersWrite('Accountant', [], four, approved, routes), null);
  assert.equal(checkRidersWrite('Accountant', [], [...four, rider({ id: 'a5', studentId: 'st5' })], approved, routes) && 'refused', 'refused');
});
test('no seats entered means no seat limit', () => {
  const many = Array.from({ length: 60 }, (_, i) => rider({ id: 'a' + i, studentId: 'st' + i, stopId: 'x1', tripId: 't9' }));
  assert.equal(checkRidersWrite('Admin', [], many, [trip({ id: 't9', routeId: 'r2', stopIds: ['x1'] })], routes), null);
});

console.log('Routes');
test('seats must be a whole number; a route with trips cannot lose a stop or vanish', () => {
  bad(checkRoutesWrite('Admin', [], [{ id: 'r1', capacity: 'abc', stops: [] }], []));
  bad(checkRoutesWrite('Admin', [], [{ id: 'r1', capacity: 0, stops: [] }], []));
  assert.equal(checkRoutesWrite('Admin', [], [{ id: 'r1', capacity: '', stops: [] }], []), null);
  bad(checkRoutesWrite('Admin', [], [{ id: 'r1', stops: [{ id: 's1' }] }], [trip()]));
  bad(checkRoutesWrite('Admin', [], [], [trip()]));
  assert.equal(checkRoutesWrite('Admin', [], routes, [trip()]), null);
});

console.log('Daily runs');
const NOW = Date.parse('2026-12-09T01:35:00Z'); // 07:05 India
const TODAY = runDateIST(NOW);
const run = (o = {}) => ({ id: 'u1', tripId: 't1', date: TODAY, status: 'Running', startedAt: new Date(NOW).toISOString(), startedBy: 'Ravi', ...o });
const bus = [trip(), trip({ id: 't2', name: 'Morning Trip 2', startTime: '08:30' })];
test('today is worked out in India time', () => assert.equal(TODAY, '2026-12-09'));
test('a trip can be started now by anyone with access', () => assert.equal(checkRunsWrite('Accountant', [], [run()], bus, NOW), null));
test('start time must be the time now, and only for today', () => {
  denied(checkRunsWrite('Accountant', [], [run({ startedAt: new Date(NOW - 3600000).toISOString() })], bus, NOW));
  denied(checkRunsWrite('Accountant', [], [run({ date: '2026-12-08' })], bus, NOW));
});
test('a trip cannot be finished before it is started, or started twice for the same day', () => {
  denied(checkRunsWrite('Accountant', [], [run({ status: 'Completed', endedAt: new Date(NOW).toISOString() })], bus, NOW));
  bad(checkRunsWrite('Admin', [], [run(), run({ id: 'u2' })], bus, NOW));
});
test('finishing a running trip is allowed, changing a finished one is not (except Admin with a note)', () => {
  const done1 = run({ status: 'Completed', endedAt: new Date(NOW).toISOString() });
  assert.equal(checkRunsWrite('Accountant', [run()], [done1], bus, NOW), null);
  denied(checkRunsWrite('Accountant', [done1], [{ ...done1, endedAt: new Date(NOW + 60000).toISOString() }], bus, NOW));
  bad(checkRunsWrite('Admin', [done1], [{ ...done1, startedAt: new Date(NOW - 60000).toISOString() }], bus, NOW));
  assert.equal(checkRunsWrite('Admin', [done1], [{ ...done1, startedAt: new Date(NOW - 60000).toISOString(), correctionNote: 'Driver forgot to tap' }], bus, NOW), null);
});
test('start time cannot be changed by others after the trip started', () => {
  denied(checkRunsWrite('Accountant', [run()], [run({ status: 'Completed', startedAt: new Date(NOW - 120000).toISOString(), endedAt: new Date(NOW).toISOString() })], bus, NOW));
});
test('a cancelled trip needs a reason', () => {
  bad(checkRunsWrite('Accountant', [], [run({ status: 'Cancelled', startedAt: undefined })], bus, NOW));
  assert.equal(checkRunsWrite('Accountant', [], [run({ status: 'Cancelled', startedAt: undefined, cancelReason: 'Bus under repair' })], bus, NOW), null);
});
test('a bus cannot start Trip 2 while Trip 1 is still running; after it ends it can', () => {
  const t2 = run({ id: 'u2', tripId: 't2' });
  bad(checkRunsWrite('Admin', [], [run(), t2], bus, NOW));
  assert.equal(checkRunsData([run({ status: 'Completed', endedAt: new Date(NOW - 60000).toISOString(), startedAt: new Date(NOW - 3600000).toISOString() }), t2], bus), null);
  assert.ok(checkRunsData([run({ status: 'Completed', endedAt: new Date(NOW + 60000).toISOString() }), t2], bus));
});
test('only the Admin can delete a run', () => denied(checkRunsWrite('Accountant', [run()], [], bus, NOW)));

console.log('Control board states');
const T = trip();
const at = (hhmm) => tripPlannedMs('2026-12-09', hhmm);
test('before the start time it is just scheduled; 5 min late is amber; 10 min is red', () => {
  assert.equal(tripRunState(T, null, at('06:50'), '2026-12-09').code, 'scheduled');
  assert.equal(tripRunState(T, null, at('07:03'), '2026-12-09').code, 'due');
  assert.equal(tripRunState(T, null, at('07:06'), '2026-12-09').code, 'late');
  assert.equal(tripRunState(T, null, at('07:12'), '2026-12-09').code, 'missed');
});
test('a started trip is on time or late by its start; running past its end is flagged', () => {
  const ok = run({ startedAt: new Date(at('07:02')).toISOString() }), late = run({ startedAt: new Date(at('07:12')).toISOString() });
  assert.equal(tripRunState(T, ok, at('07:30'), '2026-12-09').code, 'running');
  assert.equal(tripRunState(T, late, at('07:30'), '2026-12-09').code, 'runningLate');
  assert.equal(tripRunState(T, ok, at('08:15'), '2026-12-09').code, 'long');
  assert.equal(tripRunState(T, { ...ok, status: 'Completed', endedAt: new Date(at('07:55')).toISOString() }, at('09:00'), '2026-12-09').code, 'done');
});

console.log('Parent view');
test('the parent switch is off unless the Admin turned it on', () => {
  assert.equal(parentsMaySeeBus(undefined), false); assert.equal(parentsMaySeeBus({}), false);
  assert.equal(parentsMaySeeBus({ showToParents: 'true' }), false); assert.equal(parentsMaySeeBus({ showToParents: true }), true);
});
test('a parent sees only their own child, with no phone numbers and no other riders', () => {
  const rts = routes.map(r => ({ ...r, busNumber: 'AP 03 TZ 4521', driverName: 'Ramesh', driverPhone: '9876543210' }));
  const tr2 = [trip(), trip({ id: 't2', name: 'Evening Trip', direction: 'Drop', startTime: '15:30', stopIds: ['s1', 's2'] })];
  const rid = [rider(), rider({ id: 'a2', tripId: 't2' }), rider({ id: 'a3', studentId: 'st2' })];
  const items = busItemsForStudent('st1', tr2, rid, rts, [], NOW);
  assert.equal(items.length, 2); assert.equal(items[0].direction, 'Pickup'); assert.equal(items[0].stopName, 'Market');
  assert.equal(items.every(i => i.studentId === 'st1'), true);
  assert.equal(JSON.stringify(items).includes('9876543210'), false);
  assert.equal(items[0].status.text, 'Not started yet');
});
test('the parent sees "On the way", "Finished" and "Cancelled today" in plain words', () => {
  const rid = [rider()];
  const run1 = [run()]; assert.equal(busItemsForStudent('st1', [trip()], rid, routes, run1, NOW)[0].status.text, 'On the way');
  const run2 = [run({ status: 'Completed', endedAt: new Date(NOW + 60000).toISOString() })]; assert.equal(busItemsForStudent('st1', [trip()], rid, routes, run2, NOW + 120000)[0].status.text, 'Finished');
  const run3 = [{ id: 'c', tripId: 't1', date: TODAY, status: 'Cancelled', cancelReason: 'Bus under repair' }]; assert.equal(busItemsForStudent('st1', [trip()], rid, routes, run3, NOW)[0].status.text, 'Cancelled today: Bus under repair');
});
test('a switched-off trip is not shown to parents', () => assert.equal(busItemsForStudent('st1', [trip({ active: false })], [rider()], routes, [], NOW).length, 0));

console.log('Browser copy of the rules');
test('the rules in the browser module are exactly the server rules', () => {
  const grab = (t) => t.slice(t.indexOf('/* RULES-BEGIN */'), t.indexOf('/* RULES-END */'));
  assert.equal(grab(fs.readFileSync('public/modules/22p-transport-trips.js', 'utf8')), grab(fs.readFileSync('transport-trip-rules.js', 'utf8')), 'run: node tools/sync-trip-rules.mjs');
});
test('the browser readiness check finds the gaps', () => {
  const g = {
    transportRoutes: routes, trvTrips: [trip()], trvRiders: [rider()], isActive: () => true,
    students: [{ id: 'st1', firstName: 'A', lastName: 'B', needsTransport: 'Yes', transportRouteId: 'r1', transportStopId: 's1' }, { id: 'st9', firstName: 'C', lastName: 'D', needsTransport: 'Yes', transportRouteId: 'r1', transportStopId: 's2' }],
    tripSeats: (r) => Number(r && r.capacity) || 0, tripAllowedRiders: (t, r) => Number(r && r.capacity) || 0,
    trvRoute: (id) => routes.find(r => r.id === id), trvStudent: (id) => g.students.find(s => s.id === id),
    trvCount: (id) => g.trvRiders.filter(r => r.tripId === id).length, trvStopName: (r, id) => id,
  };
  const ctx = load('22p-transport-trips.js', ['trvReadiness'], g);
  const codes = ctx.trvReadiness().map(i => i.code);
  assert.ok(codes.includes('nodriver') && codes.includes('empty') === false);
  assert.ok(!codes.includes('nopickup') || ctx.trvReadiness().find(i => i.code === 'nopickup').items.length === 1);
});
console.log('Screens render');
test('Today, Trips, Riders and Checks screens draw from sample data', () => {
  const fakeEl = () => ({ innerHTML: '', value: '' });
  const els = {};
  const students = [
    { id: 'st1', firstName: 'Anu', lastName: 'K', className: '5', section: 'A', needsTransport: 'Yes', transportRouteId: 'r1', transportStopId: 's1', status: 'Active' },
    { id: 'st2', firstName: 'Ravi', lastName: 'P', className: '6', section: 'B', needsTransport: 'Yes', transportRouteId: 'r1', transportStopId: 's2', status: 'Active' }];
  const ctx = vm.createContext({
    OBJECT_BACKED_KEYS: {}, transportRoutes: routes.map(r => ({ ...r, driverName: 'Ramesh', driverPhone: '9876543210' })), students,
    isActive: s => s.status === 'Active', currentUser: { role: 'Admin', name: 'Venu' }, canSub: () => true, escapeHtml: v => String(v),
    sfKpi: (l, v) => `<kpi>${l}:${v}</kpi>`, sfBtn: (k, i, l) => `<btn>${l}</btn>`, trxEmpty: (a) => `<empty>${a}</empty>`, trxName: s => s.firstName,
    ivpOpenModal: () => {}, ivpCloseModal: () => {}, storageGet: async () => [], document: { getElementById: id => els[id] || (els[id] = fakeEl()) },
    setInterval: () => 1, clearInterval: () => {}, showToast: () => {}, Date,
  });
  vm.runInContext(fs.readFileSync(path.join('public', 'modules', '22p-transport-trips.js'), 'utf8') + '\nglobalThis.__t = { get trips(){return trvTrips}, set trips(v){trvTrips=v}, set riderList(v){trvRiders=v}, set runs(v){trvRuns=v}, board: trvBoardHtml, trip: trvTripsHtml, riders: trvRidersHtml, checks: trvChecksHtml, setView(v){trvView=v}, setTrip(v){trvRiderTripId=v} };', ctx);
  const T = ctx.__t;
  T.trips = [trip({ id: 't1' }), trip({ id: 't2', name: 'Morning Trip 2', startTime: '08:30' })];
  T.riderList = [{ id: 'a1', studentId: 'st1', tripId: 't1', stopId: 's1' }];
  T.runs = [];
  let h = T.board(); assert.match(h, /Morning Trip 1/); assert.match(h, /Start now/); assert.match(h, /Next on this bus/);
  T.runs = [{ id: 'u1', tripId: 't1', date: runDateIST(Date.now()), status: 'Running', startedAt: new Date().toISOString(), startedBy: 'Ravi' }];
  h = T.board(); assert.match(h, /Finish/);
  h = T.trip(); assert.match(h, /Route 1/); assert.match(h, /Market → Temple/); assert.match(h, /Approve extra seats/);
  T.setTrip('t1'); h = T.riders(); assert.match(h, /On this trip, in stop order/); assert.match(h, /Ravi/); // Ravi still to add
  h = T.checks(); assert.match(h, /Students with no Pickup trip|Trips with no riders|Buses/);
});
console.log('Driver app');
{
  const dStaff = { id: 'sf1', name: 'HARISH KUMAR MUNGANIPALLE' }, other = { id: 'sf2', name: 'RAVI TEJA' };
  const allStaff = [dStaff, other, { id: 'sf3', name: 'HARISH KUMAR REDDY' }];
  const dRoutes = [{ id: 'r1', name: 'Route 1', capacity: 5, driverStaffId: 'sf1', stops: [{ id: 's1', name: 'Market' }, { id: 's2', name: 'Temple' }] },
                   { id: 'r2', name: 'Route 2', driverName: 'M HARISH KUMAR', stops: [{ id: 'q1', name: 'Gate' }] },
                   { id: 'r3', name: 'Route 3', driverName: 'RAVI TEJA', stops: [{ id: 'z1', name: 'Bridge' }] }];
  const dTrips = [{ id: 'ta', routeId: 'r1', name: 'Morning', direction: 'Pickup', startTime: '07:00', durationMin: 60, stopIds: ['s1', 's2'], active: true },
                  { id: 'tb', routeId: 'r1', name: 'Evening', direction: 'Drop', startTime: '16:00', durationMin: 60, stopIds: ['s2', 's1'], active: true },
                  { id: 'tz', routeId: 'r3', name: 'Other bus', direction: 'Pickup', startTime: '07:00', durationMin: 60, stopIds: ['z1'], active: true }];
  const dRiders = [{ id: 'x1', studentId: 'k1', tripId: 'ta', stopId: 's1' }, { id: 'x2', studentId: 'k2', tripId: 'ta', stopId: 's2' }];
  const kids = [{ id: 'k1', name: 'Asha', className: '5', section: 'A' }, { id: 'k2', name: 'Ravi', className: '6', section: 'B' }];
  const noon = new Date(runDateIST(Date.now()) + 'T01:30:00Z').getTime(); // 07:00 IST today
  test('a driver gets the buses chosen for them, and a clear name match only when it is unique', () => {
    assert.deepEqual(driverRoutesFor(dStaff, dRoutes, allStaff).map(r => r.id), ['r1']);   // "M HARISH KUMAR" matches two people, so it is not guessed
    assert.deepEqual(driverRoutesFor(other, dRoutes, allStaff).map(r => r.id), ['r3']);
    assert.deepEqual(driverRoutesFor(null, dRoutes, allStaff), []);
  });
  test('a driver sees only their own trips, with students at each stop', () => {
    const items = driverTripsToday(dStaff, dTrips, dRiders, dRoutes, [], kids, allStaff, noon);
    assert.deepEqual(items.map(i => i.tripId), ['ta', 'tb']);
    assert.equal(items[0].riders, 2); assert.equal(items[0].stops[0].students[0].name, 'Asha');
    assert.equal(items[0].canStart, true);
  });
  test('start, then finish, are recorded under the driver and pass the normal run rules', () => {
    const a = driverRunChange('start', 'ta', dStaff, dTrips, [], noon, ['ta', 'tb']);
    assert.ok(a.next && a.next[0].status === 'Running' && a.next[0].startedBy === dStaff.name && a.next[0].startSource === 'Driver');
    const b = driverRunChange('finish', 'ta', dStaff, dTrips, a.next, noon + 3600e3, ['ta', 'tb']);
    assert.ok(b.next && b.next[0].status === 'Completed' && b.next[0].endedBy === dStaff.name);
  });
  test('a driver cannot start another bus\'s trip, start twice, or run two trips at once', () => {
    assert.equal(driverRunChange('start', 'tz', dStaff, dTrips, [], noon, ['ta', 'tb']).status, 403);
    const a = driverRunChange('start', 'ta', dStaff, dTrips, [], noon, ['ta', 'tb']);
    assert.ok(driverRunChange('start', 'ta', dStaff, dTrips, a.next, noon, ['ta', 'tb']).error);
    assert.ok(driverRunChange('start', 'tb', dStaff, dTrips, a.next, noon, ['ta', 'tb']).error);
    assert.ok(driverRunChange('finish', 'tb', dStaff, dTrips, a.next, noon, ['ta', 'tb']).error);
    const running = driverTripsToday(dStaff, dTrips, dRiders, dRoutes, a.next, kids, allStaff, noon);
    assert.equal(running[0].canFinish, true); assert.equal(running[1].canStart, false);
  });
  test('boarding: only on a running trip, own stops, own riders; arrival is automatic with the first mark', () => {
    const ids = ['ta', 'tb'], bd = (o, runs, prev = []) => driverBoardingChange({ tripId: 'ta', stopId: 's1', ...o }, dStaff, dTrips, dRiders, runs, prev, noon, ids);
    assert.match(bd({ action: 'arrive' }, []).error, /Start the trip first/);
    const run = driverRunChange('start', 'ta', dStaff, dTrips, [], noon, ids).next;
    const a = bd({ action: 'arrive' }, run); assert.equal(a.next.length, 1); assert.equal(a.next[0].status, 'Arrived');
    assert.equal(bd({ action: 'arrive' }, run, a.next).next.length, 1);                                 // arriving twice changes nothing
    const m = bd({ action: 'mark', studentId: 'k1', status: 'Boarded' }, run); assert.equal(m.next.length, 2);   // arrival + mark
    assert.ok(bd({ action: 'mark', studentId: 'k2', status: 'Boarded' }, run).error);                    // k2 is at stop s2, not s1
    assert.ok(bd({ action: 'mark', studentId: 'k1', status: 'Dropped' }, run).error);                    // wrong word for a Pickup
    assert.ok(bd({ action: 'mark', studentId: 'zz', status: 'Boarded' }, run).error);
    assert.equal(driverBoardingChange({ action: 'arrive', tripId: 'tz', stopId: 'z1' }, dStaff, dTrips, dRiders, run, [], noon, ids).status, 403);
    const fixed = bd({ action: 'mark', studentId: 'k1', status: 'NoShow' }, run, m.next);                // a driver can change their own mark
    assert.equal(fixed.next.filter(x => x.kind === 'rider').length, 1); assert.equal(fixed.next.find(x => x.kind === 'rider').status, 'NoShow');
    const done = run.map(r => ({ ...r, status: 'Completed', endedAt: new Date(noon).toISOString() }));
    assert.match(bd({ action: 'arrive' }, done).error, /not running/);                                   // nothing after the trip is finished
  });
  test('mark all, and the driver view shows marks and the next stop', () => {
    const ids = ['ta', 'tb'], run = driverRunChange('start', 'ta', dStaff, dTrips, [], noon, ids).next;
    const all = driverBoardingChange({ action: 'mark', all: true, tripId: 'ta', stopId: 's1' }, dStaff, dTrips, dRiders, run, [], noon, ids);
    assert.equal(all.next.filter(x => x.kind === 'rider').length, 1);                                    // only k1 is at s1
    const view = driverTripsToday(dStaff, dTrips, dRiders, dRoutes, run, kids, allStaff, noon, all.next);
    assert.equal(view[0].doneCount, 1); assert.equal(view[0].stops[0].students[0].mark, 'Boarded'); assert.equal(view[0].nextStopId, 's2'); assert.equal(view[0].canMark, true);
    assert.equal(view[1].canMark, false);
  });
  test('a route may carry the driver login', () => assert.equal(checkRoutesWrite('Admin', [], [{ ...dRoutes[0] }], []), null));
}

done();
