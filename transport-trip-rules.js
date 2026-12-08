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
export function checkRoutesWrite(role, prev, next, trips) {
  const e = checkRoutesData(next, trips);
  return e ? bad(e) : null;
}
export { checkTripsData, checkRidersData, checkRoutesData, tripAllowedRiders, tripTimeToMin, TRIP_DIRECTIONS };
