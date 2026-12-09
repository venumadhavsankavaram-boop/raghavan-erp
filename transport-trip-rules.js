// Transport trips and riders - the rules the SERVER enforces (and the browser repeats for friendly messages).
//
// A bus (route) does several TRIPS a day (e.g. Morning Trip 1, Morning Trip 2, Evening Trip 1). Each trip has a
// direction (Pickup or Drop), a start time, a length, and its stops IN VISITING ORDER. A student is a RIDER on
// one Pickup trip and one Drop trip, boarding at one stop of that trip.
//
//  - A trip belongs to a real route, uses only that route's stops, and has a valid time. Trips of the same bus
//    may not overlap (with a gap to turn the bus round).
//  - A rider is on a live trip, at one of that trip's stops, once per trip and once per direction.
//  - A trip cannot carry more riders than the bus's seats, unless the Admin recorded an over-capacity approval.
//  - A trip cannot be removed or switched off, nor can a stop be taken off a trip or route, while riders depend on it.
//  - Only the Admin can record an over-capacity approval.
//
// Pure functions, no database: tests/transport-trip-rules.test.mjs runs them directly.
// The block between RULES-BEGIN and RULES-END is copied (by tools/sync-trip-rules.mjs) into
// public/modules/22p-transport-trips.js so the browser uses exactly the same checks. A test fails if they drift apart.

/* RULES-BEGIN */
const TRIP_DIRECTIONS = ['Pickup', 'Drop'];
const TRIP_GAP_MIN = 10;
const tList = (v) => (Array.isArray(v) ? v : []);
function tripTimeToMin(t) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}
function tripRouteById(routes, id) { return tList(routes).find(r => r && r.id === id) || null; }
function tripSeats(route) {
  const n = Number(route && route.capacity);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function tripOverApproval(trip) {
  const o = trip && trip.overCapacity;
  return o && Number(o.limit) > 0 && String(o.reason || '').trim() && String(o.by || '').trim() ? Number(o.limit) : 0;
}
// How many riders a trip may carry: the seats, or the approved higher limit. 0 = no limit set (seats not entered).
function tripAllowedRiders(trip, route) {
  const seats = tripSeats(route), over = tripOverApproval(trip);
  return seats ? Math.max(seats, over) : 0;
}
function tripRiderCounts(riders) {
  const c = {};
  tList(riders).forEach(r => { if (r && r.tripId) c[r.tripId] = (c[r.tripId] || 0) + 1; });
  return c;
}
// Returns null when the trips are fine, or a short plain message saying what is wrong.
function checkTripsData(trips, routes, riders) {
  if (!Array.isArray(trips)) return 'Invalid trip data.';
  const ids = new Set();
  for (const t of trips) {
    if (!t || !t.id || ids.has(t.id)) return 'Invalid trip data.';
    ids.add(t.id);
    const label = '"' + String(t.name || '').trim() + '"';
    const route = tripRouteById(routes, t.routeId);
    if (!route) return 'Trip ' + label + ' is not on a valid route.';
    if (!String(t.name || '').trim() || String(t.name).trim().length > 60) return 'Every trip needs a name (up to 60 letters).';
    if (!TRIP_DIRECTIONS.includes(t.direction)) return 'Trip ' + label + ' must be Pickup or Drop.';
    if (tripTimeToMin(t.startTime) < 0) return 'Trip ' + label + ' needs a start time.';
    const d = Number(t.durationMin);
    if (!Number.isInteger(d) || d < 10 || d > 240) return 'Trip ' + label + ' must last between 10 and 240 minutes.';
    if (tripTimeToMin(t.startTime) + d > 1440) return 'Trip ' + label + ' must finish before midnight.';
    const stopIds = tList(t.stopIds);
    if (!stopIds.length) return 'Trip ' + label + ' needs at least one stop.';
    if (new Set(stopIds).size !== stopIds.length) return 'Trip ' + label + ' lists a stop twice.';
    const have = new Set(tList(route.stops).map(s => s.id));
    if (stopIds.some(id => !have.has(id))) return 'Trip ' + label + ' uses a stop that is not on its route.';
    if (t.overCapacity !== undefined && t.overCapacity !== null) {
      const o = t.overCapacity;
      if (!(Number(o.limit) > 0) || !String(o.reason || '').trim() || !String(o.by || '').trim()) return 'An over-capacity approval needs a limit, a reason and who approved it.';
    }
  }
  // Two live trips of the same bus may not overlap; keep a gap to turn the bus round.
  const byRoute = {};
  trips.filter(t => t.active !== false).forEach(t => { (byRoute[t.routeId] = byRoute[t.routeId] || []).push(t); });
  for (const rid of Object.keys(byRoute)) {
    const list = byRoute[rid].slice().sort((a, b) => tripTimeToMin(a.startTime) - tripTimeToMin(b.startTime));
    for (let i = 1; i < list.length; i++) {
      const prevEnd = tripTimeToMin(list[i - 1].startTime) + Number(list[i - 1].durationMin);
      if (tripTimeToMin(list[i].startTime) < prevEnd + TRIP_GAP_MIN) return 'Trips "' + list[i - 1].name + '" and "' + list[i].name + '" overlap on the same bus. Leave at least ' + TRIP_GAP_MIN + ' minutes between trips.';
    }
  }
  // Riders must still be able to ride.
  if (riders) {
    const byId = new Map(trips.map(t => [t.id, t]));
    for (const r of tList(riders)) {
      const t = byId.get(r.tripId);
      if (!t) return 'A trip that still has riders cannot be deleted. Move the riders first.';
      if (t.active === false) return 'Trip "' + t.name + '" still has riders, so it cannot be switched off. Move the riders first.';
      if (!tList(t.stopIds).includes(r.stopId)) return 'A stop of trip "' + t.name + '" still has riders, so it cannot be taken off the trip.';
    }
  }
  return null;
}
// Returns null when the riders are fine, or a short plain message.
function checkRidersData(riders, trips, routes) {
  if (!Array.isArray(riders)) return 'Invalid rider data.';
  const tripById = new Map(tList(trips).map(t => [t.id, t]));
  const ids = new Set(), pairs = new Set(), dirs = new Set();
  for (const r of riders) {
    if (!r || !r.id || ids.has(r.id) || !r.studentId) return 'Invalid rider data.';
    ids.add(r.id);
    const t = tripById.get(r.tripId);
    if (!t) return 'A rider is on a trip that does not exist.';
    if (t.active === false) return 'Trip "' + t.name + '" is switched off, so no one can ride it.';
    if (!tList(t.stopIds).includes(r.stopId)) return 'A rider is at a stop that is not on trip "' + t.name + '".';
    const pair = r.studentId + '|' + r.tripId;
    if (pairs.has(pair)) return 'A student is on the same trip twice.';
    pairs.add(pair);
    const dir = r.studentId + '|' + t.direction;
    if (dirs.has(dir)) return 'A student can ride only one ' + t.direction + ' trip.';
    dirs.add(dir);
  }
  const counts = tripRiderCounts(riders);
  for (const tid of Object.keys(counts)) {
    const t = tripById.get(tid), route = tripRouteById(routes, t.routeId);
    const allowed = tripAllowedRiders(t, route);
    if (allowed && counts[tid] > allowed) return 'Trip "' + t.name + '" is full: ' + allowed + ' seats and ' + counts[tid] + ' riders. Only the Admin can approve extra riders.';
  }
  return null;
}
// A route must keep every stop a trip uses, and cannot vanish while it has trips. Seats must be a whole number.
function checkRoutesData(routes, trips) {
  if (!Array.isArray(routes)) return 'Invalid route data.';
  for (const r of routes) {
    if (r && r.capacity !== undefined && r.capacity !== null && r.capacity !== '') {
      const n = Number(r.capacity);
      if (!Number.isInteger(n) || n < 1 || n > 200) return 'Seats on a bus must be a whole number from 1 to 200.';
    }
  }
  for (const t of tList(trips)) {
    const route = tripRouteById(routes, t.routeId);
    if (!route) return 'This route has trips, so it cannot be deleted. Delete its trips first.';
    const have = new Set(tList(route.stops).map(s => s.id));
    if (tList(t.stopIds).some(id => !have.has(id))) return 'A stop you removed is used by trip "' + t.name + '". Take it off the trip first.';
  }
  return null;
}

// ---- Daily runs: what actually happened on a trip today ----
const RUN_STATUSES = ['Running', 'Completed', 'Cancelled'];
const IST_OFFSET_MS = 330 * 60000;
function runDateIST(ms) { return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10); }
// The planned start of a trip on a date (school time, India), as a timestamp.
function tripPlannedMs(date, startTime) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '')), min = tripTimeToMin(startTime);
  if (!m || min < 0) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + min * 60000 - IST_OFFSET_MS;
}
// Returns null when the day's runs are fine, or a short plain message.
function checkRunsData(runs, trips) {
  if (!Array.isArray(runs)) return 'Invalid trip run data.';
  const tripById = new Map(tList(trips).map(t => [t.id, t]));
  const ids = new Set(), perDay = new Set();
  for (const r of runs) {
    if (!r || !r.id || ids.has(r.id)) return 'Invalid trip run data.';
    ids.add(r.id);
    const t = tripById.get(r.tripId);
    if (!t) return 'A run is for a trip that does not exist.';
    if (!Number.isFinite(tripPlannedMs(r.date, t.startTime))) return 'A run needs a valid date.';
    const key = r.tripId + '|' + r.date;
    if (perDay.has(key)) return 'Trip "' + t.name + '" already has a run for ' + r.date + '.';
    perDay.add(key);
    if (!RUN_STATUSES.includes(r.status)) return 'A run has an unknown status.';
    const started = Date.parse(r.startedAt), ended = Date.parse(r.endedAt);
    if (r.status !== 'Cancelled' && !Number.isFinite(started)) return 'A started trip needs its start time.';
    if (r.status === 'Completed' && !(Number.isFinite(ended) && ended >= started)) return 'A finished trip needs an end time after its start time.';
    if (r.status === 'Running' && r.endedAt) return 'A running trip cannot have an end time.';
    if (r.status === 'Cancelled' && !String(r.cancelReason || '').trim()) return 'A cancelled trip needs a reason.';
  }
  // One bus, one trip at a time, and in the planned order: an earlier trip of the bus must be over before a later one starts.
  const dates = new Set(runs.map(r => r.date));
  for (const d of dates) {
    const byRoute = {};
    tList(trips).filter(t => t.active !== false).forEach(t => { (byRoute[t.routeId] = byRoute[t.routeId] || []).push(t); });
    for (const rid of Object.keys(byRoute)) {
      const order = byRoute[rid].slice().sort((a, b) => tripTimeToMin(a.startTime) - tripTimeToMin(b.startTime));
      const runOf = (t) => runs.find(r => r.tripId === t.id && r.date === d);
      if (order.filter(t => { const r = runOf(t); return r && r.status === 'Running'; }).length > 1) return 'A bus cannot run two trips at the same time.';
      for (let i = 0; i < order.length; i++) {
        const r = runOf(order[i]);
        if (!r || r.status === 'Cancelled') continue;
        for (let j = 0; j < i; j++) {
          const e = runOf(order[j]);
          if (e && e.status === 'Running') return 'Trip "' + order[j].name + '" is still running. Finish it before starting "' + order[i].name + '".';
          if (e && e.status === 'Completed' && Date.parse(e.endedAt) > Date.parse(r.startedAt)) return 'Trip "' + order[i].name + '" cannot start before "' + order[j].name + '" ended.';
        }
      }
    }
  }
  return null;
}
// Late-to-start and running-long limits, in minutes.
const RUN_LATE_MIN = 5, RUN_MISSED_MIN = 10;
// One word for how a trip is doing right now. Used by the control board and by the server-side checks.
function tripRunState(trip, run, nowMs, date) {
  const planned = tripPlannedMs(date, trip.startTime), end = planned + Number(trip.durationMin) * 60000;
  if (run && run.status === 'Cancelled') return { code: 'cancelled', label: 'Cancelled', tone: 'info' };
  if (run && run.status === 'Completed') {
    const late = Math.round((Date.parse(run.startedAt) - planned) / 60000);
    return late >= RUN_LATE_MIN ? { code: 'doneLate', label: 'Done, started ' + late + ' min late', tone: 'warn' } : { code: 'done', label: 'Done on time', tone: 'good' };
  }
  if (run && run.status === 'Running') {
    const late = Math.round((Date.parse(run.startedAt) - planned) / 60000);
    if (nowMs > end + RUN_MISSED_MIN * 60000) return { code: 'long', label: 'Running long', tone: 'bad' };
    return late >= RUN_LATE_MIN ? { code: 'runningLate', label: 'Running, started ' + late + ' min late', tone: 'warn' } : { code: 'running', label: 'Running', tone: 'good' };
  }
  if (nowMs < planned) return { code: 'scheduled', label: 'Scheduled', tone: 'plain' };
  const over = Math.round((nowMs - planned) / 60000);
  if (over >= RUN_MISSED_MIN) return { code: 'missed', label: 'Not started, ' + over + ' min late', tone: 'bad' };
  if (over >= RUN_LATE_MIN) return { code: 'late', label: 'Not started, ' + over + ' min late', tone: 'warn' };
  return { code: 'due', label: 'Due now', tone: 'plain' };
}
/* RULES-END */

const deny = (error) => ({ status: 403, error });
const bad = (error) => ({ status: 400, error });
const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

/** Server checks. Each returns null when the save is allowed, or { status, error }. */
export function checkTripsWrite(role, prev, next, routes, riders) {
  const e = checkTripsData(next, routes, riders);
  if (e) return bad(e);
  if (role !== 'Admin') {
    const norm = (t) => (t && t.overCapacity !== null && t.overCapacity !== undefined ? t.overCapacity : undefined);
    const before = new Map(tList(prev).map(t => [t.id, t]));
    for (const t of next) {
      if (!same(norm(before.get(t.id)), norm(t))) return deny('Only the Admin can approve extra riders on a bus.');
    }
  }
  return null;
}
export function checkRidersWrite(role, prev, next, trips, routes) {
  const e = checkRidersData(next, trips, routes);
  if (e) {
    // Capacity is the one rule the Admin may knowingly override, through an approval recorded on the trip.
    return /is full/.test(e) ? deny(e) : bad(e);
  }
  return null;
}

/** Daily runs. Anyone who may start trips can add today's run and move it Running -> Completed or Cancelled.
 *  Only the Admin can change a finished run, and then a note is required. Times must be real (close to the server clock). */
export function checkRunsWrite(role, prev, next, trips, nowMs) {
  const e = checkRunsData(next, trips);
  if (e) return bad(e);
  const before = new Map(tList(prev).map(r => [r.id, r]));
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const today = runDateIST(now), SLACK = 10 * 60000;
  const nextIds = new Set(next.map(r => r.id));
  for (const [id] of before) { if (!nextIds.has(id) && role !== 'Admin') return deny('Only the Admin can delete a trip run.'); }
  for (const r of next) {
    const old = before.get(r.id);
    if (old && same(old, r)) continue;
    if (role === 'Admin') {
      if (old && (old.status === 'Completed' || old.status === 'Cancelled') && !String(r.correctionNote || '').trim()) return bad('Changing a finished trip needs a note saying why.');
      continue;
    }
    if (r.date !== today) return deny('You can only record today\'s trips.');
    const near = (iso) => Math.abs(Date.parse(iso) - now) <= SLACK;
    if (!old) {
      if (r.status === 'Completed') return deny('A trip must be started before it can be finished.');
      if (r.status === 'Running' && !near(r.startedAt)) return deny('The start time must be the time now.');
    } else {
      if (old.status !== 'Running') return deny('Only the Admin can change a finished trip.');
      if (r.status === 'Running') return deny('This trip is already running.');
      if (r.startedAt !== old.startedAt || r.startedBy !== old.startedBy || r.date !== old.date || r.tripId !== old.tripId) return deny('Only the Admin can change how a trip started.');
      if (r.status === 'Completed' && !near(r.endedAt)) return deny('The end time must be the time now.');
    }
  }
  return null;
}

/** What a parent may see of a child's bus today: no riders list, no other children, no driver phone. */
export function busItemsForStudent(studentId, trips, riders, routes, runs, nowMs) {
  const date = runDateIST(nowMs), out = [];
  for (const r of tList(riders)) {
    if (String(r.studentId) !== String(studentId)) continue;
    const trip = tList(trips).find(t => t.id === r.tripId);
    if (!trip || trip.active === false) continue;
    const route = tripRouteById(routes, trip.routeId) || {};
    const run = tList(runs).find(u => u.tripId === trip.id && u.date === date) || null;
    const st = tripRunState(trip, run, nowMs, date);
    const stop = tList(route.stops).find(x => x.id === r.stopId);
    const text = st.code === 'cancelled' ? 'Cancelled today' + (run && run.cancelReason ? ': ' + run.cancelReason : '')
      : st.code === 'running' || st.code === 'runningLate' || st.code === 'long' ? 'On the way'
      : st.code === 'done' || st.code === 'doneLate' ? 'Finished' : 'Not started yet';
    out.push({ studentId: String(studentId), direction: trip.direction, tripName: trip.name, planned: trip.startTime, stopName: stop ? stop.name : '', busNumber: route.busNumber || '', routeName: route.name || '', driverName: trip.driverName || route.driverName || '', status: { code: st.code, text } });
  }
  return out.sort((a, b) => (a.direction === b.direction ? a.planned.localeCompare(b.planned) : a.direction === 'Pickup' ? -1 : 1));
}
/** The Admin's switch for showing buses and trips to parents. Off unless the Admin has turned it on. */
export function parentsMaySeeBus(settings) { return !!(settings && settings.showToParents === true); }

/** ---- Driver view: a driver sees and runs only the trips of the bus(es) assigned to them ---- */
const nameTokens = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
/** Routes of this staff member. Uses the route's chosen driver profile; where none is chosen, a name that clearly
 *  matches (every word of one name appears in the other) counts, but only when exactly one staff member matches. */
export function driverRoutesFor(staff, routes, allStaff) {
  if (!staff) return [];
  const list = tList(routes);
  const out = list.filter(r => r.driverStaffId && String(r.driverStaffId) === String(staff.id));
  for (const r of list) {
    if (r.driverStaffId || !r.driverName) continue;
    const a = nameTokens(r.driverName); if (!a.length) continue;
    const hits = tList(allStaff).filter(s => {
      const b = nameTokens(s.name); if (!b.length) return false;
      const [small, big] = a.length <= b.length ? [a, b] : [b, a];
      return small.length >= 2 && small.every(w => big.includes(w));
    });
    if (hits.length === 1 && String(hits[0].id) === String(staff.id)) out.push(r);
  }
  return out;
}
/** Today's trips for a driver, in time order, with the students at each stop and what the driver may press now. */
export function driverTripsToday(staff, trips, riders, routes, runs, students, allStaff, nowMs, boardings) {
  const date = runDateIST(nowMs), mine = driverRoutesFor(staff, routes, allStaff);
  const byId = new Map(tList(students).map(s => [String(s.id), s]));
  const out = [];
  for (const route of mine) {
    const own = tList(trips).filter(t => t.routeId === route.id && t.active !== false).sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const t of own) {
      const run = tList(runs).find(u => u.tripId === t.id && u.date === date) || null;
      const st = tripRunState(t, run, nowMs, date);
      const today = tList(boardings).filter(b => b.tripId === t.id && b.date === date);
      const stops = tList(t.stopIds).map(id => {
        const stop = tList(route.stops).find(x => x.id === id);
        const arr = today.find(b => b.kind === 'stop' && b.stopId === id);
        const kids = tList(riders).filter(r => r.tripId === t.id && r.stopId === id).map(r => { const s = byId.get(String(r.studentId)) || {}; const m = today.find(b => b.kind === 'rider' && String(b.studentId) === String(r.studentId)); return { id: String(r.studentId), name: s.name || 'Student', className: [s.className, s.section].filter(Boolean).join(' '), mark: m ? m.status : '' }; });
        return { id, name: stop ? stop.name : '', arrivedAt: arr ? arr.at : null, students: kids.sort((x, y) => x.name.localeCompare(y.name)) };
      });
      const doneWord = t.direction === 'Drop' ? 'Dropped' : 'Boarded';
      const doneCount = stops.reduce((n, sp) => n + sp.students.filter(k => k.mark === doneWord).length, 0);
      const markedCount = stops.reduce((n, sp) => n + sp.students.filter(k => k.mark).length, 0);
      const nextStop = run && run.status === 'Running' ? (stops.find(sp => !sp.arrivedAt) || null) : null;
      const earlierRunning = own.some(o => o.id !== t.id && o.startTime < t.startTime && tList(runs).some(u => u.tripId === o.id && u.date === date && u.status === 'Running'));
      const anyOtherRunning = own.some(o => o.id !== t.id && tList(runs).some(u => u.tripId === o.id && u.date === date && u.status === 'Running'));
      out.push({ tripId: t.id, name: t.name, direction: t.direction, startTime: t.startTime, routeName: route.name || '', busNumber: route.busNumber || '', state: st, run: run ? { id: run.id, status: run.status, startedAt: run.startedAt || null, endedAt: run.endedAt || null } : null,
        riders: stops.reduce((n, s) => n + s.students.length, 0), stops, doneWord, doneCount, markedCount, nextStopId: nextStop ? nextStop.id : null, canMark: !!run && run.status === 'Running',
        canStart: !run && !anyOtherRunning, canFinish: !!run && run.status === 'Running',
        note: !run && anyOtherRunning ? 'Finish the trip that is running first.' : earlierRunning ? 'An earlier trip of this bus is still running.' : '' });
    }
  }
  return out.sort((a, b) => a.startTime.localeCompare(b.startTime));
}
/** The new runs list after a driver presses Start or Finish, or { error }. The usual run rules still judge it. */
export function driverRunChange(action, tripId, staff, trips, runs, nowMs, allowedTripIds) {
  if (!tList(allowedTripIds).includes(tripId)) return { error: 'This trip is not on your bus.', status: 403 };
  const date = runDateIST(nowMs), iso = new Date(nowMs).toISOString(), list = tList(runs);
  const old = list.find(r => r.tripId === tripId && r.date === date);
  let next;
  if (action === 'start') {
    if (old) return { error: 'This trip already has a record today.', status: 400 };
    next = list.concat([{ id: 'run_' + nowMs + '_' + String(tripId).slice(-4), tripId, date, status: 'Running', startedAt: iso, startedBy: staff.name, startSource: 'Driver' }]);
  } else if (action === 'finish') {
    if (!old || old.status !== 'Running') return { error: 'This trip is not running.', status: 400 };
    next = list.map(r => r.id === old.id ? { ...r, status: 'Completed', endedAt: iso, endedBy: staff.name } : r);
  } else return { error: 'Unknown action.', status: 400 };
  const refused = checkRunsWrite('Driver', list, next, trips, nowMs);
  return refused ? { error: refused.error, status: refused.status } : { next };
}

export const BOARD_MARKS = { Pickup: ['Boarded', 'NoShow'], Drop: ['Dropped', 'NotDropped'] };
/** A driver's stop arrival or a child's mark on a running trip. Returns { next } (the whole boardings list) or { error, status }. */
export function driverBoardingChange(body, staff, trips, riders, runs, boardings, nowMs, allowedTripIds) {
  const b = body || {}, tripId = String(b.tripId || ''), stopId = String(b.stopId || '');
  if (!tList(allowedTripIds).includes(tripId)) return { error: 'This trip is not on your bus.', status: 403 };
  const trip = tList(trips).find(t => t.id === tripId); if (!trip) return { error: 'Trip not found.', status: 404 };
  const date = runDateIST(nowMs), iso = new Date(nowMs).toISOString();
  const run = tList(runs).find(r => r.tripId === tripId && r.date === date);
  if (!run) return { error: 'Start the trip first.', status: 400 };
  if (run.status !== 'Running') return { error: 'This trip is not running, so it cannot be marked.', status: 400 };
  if (!tList(trip.stopIds).includes(stopId)) return { error: 'That stop is not on this trip.', status: 400 };
  const cutoff = new Date(nowMs - 60 * 86400000).toISOString().slice(0, 10);
  let next = tList(boardings).filter(x => x && x.date >= cutoff);
  const mk = (o) => ({ id: 'bd_' + nowMs + '_' + Math.random().toString(36).slice(2, 7), tripId, date, at: iso, by: staff.name, ...o });
  const arrive = () => { if (!next.some(x => x.kind === 'stop' && x.tripId === tripId && x.date === date && x.stopId === stopId)) next.push(mk({ kind: 'stop', stopId, status: 'Arrived' })); };
  const allowed = BOARD_MARKS[trip.direction] || [];
  const here = tList(riders).filter(r => r.tripId === tripId && r.stopId === stopId);
  if (b.action === 'arrive') { arrive(); return { next }; }
  if (b.action !== 'mark') return { error: 'Unknown action.', status: 400 };
  arrive();
  const setMark = (studentId, status) => {
    next = next.filter(x => !(x.kind === 'rider' && x.tripId === tripId && x.date === date && String(x.studentId) === String(studentId)));
    next.push(mk({ kind: 'rider', stopId, studentId: String(studentId), status }));
  };
  if (b.all === true) {
    const done = new Set(next.filter(x => x.kind === 'rider' && x.tripId === tripId && x.date === date).map(x => String(x.studentId)));
    for (const r of here) if (!done.has(String(r.studentId))) setMark(r.studentId, allowed[0]);
    return { next };
  }
  if (!allowed.includes(b.status)) return { error: 'Unknown mark.', status: 400 };
  if (!here.some(r => String(r.studentId) === String(b.studentId))) return { error: 'This student is not on this trip at this stop.', status: 400 };
  setMark(b.studentId, b.status);
  return { next };
}

export function checkRoutesWrite(role, prev, next, trips) {
  const e = checkRoutesData(next, trips);
  return e ? bad(e) : null;
}
export { checkTripsData, checkRidersData, checkRoutesData, checkRunsData, tripRunState, tripPlannedMs, runDateIST, tripAllowedRiders, tripTimeToMin, TRIP_DIRECTIONS, RUN_STATUSES };
