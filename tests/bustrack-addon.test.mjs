import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as B from '../addons/bustrack.js';

// ---- pure helpers ----
assert.equal(B.distanceM({ lat: 15.48, lng: 78.48 }, { lat: 15.48, lng: 78.48 }), 0);
const d1 = B.distanceM({ lat: 15.48, lng: 78.48 }, { lat: 15.49, lng: 78.48 }); assert.ok(d1 > 1050 && d1 < 1150, 'about 1.1 km per 0.01 degree');
// OsmAnd-style query (what Traccar Client sends) and the JSON body form
let p = B.parsePoint({ id: 'abc', lat: '15.5', lon: '78.4', timestamp: '1796400000', speed: '5' }, null);
assert.equal(p.id, 'abc'); assert.equal(p.lat, 15.5); assert.equal(p.lng, 78.4); assert.equal(p.at.getTime(), 1796400000000); assert.equal(p.speed, 5);
p = B.parsePoint({}, { device_id: 'xyz', location: { timestamp: '2026-12-05T04:00:00Z', coords: { latitude: 15.5, longitude: 78.4, speed: 0 } } });
assert.equal(p.id, 'xyz'); assert.equal(p.at.toISOString(), '2026-12-05T04:00:00.000Z'); assert.equal(p.speed, 0);
assert.equal(B.parsePoint({ id: 'a', lat: '999', lon: '1' }), null, 'bad latitude');
assert.equal(B.parsePoint({ id: 'a', lat: '0', lon: '0' }), null, '0,0 is a GPS "no fix" value');
assert.equal(B.parsePoint({ lat: '15', lon: '78' }), null, 'no device id');

const school = { schoolLat: 15.48, schoolLng: 78.48, arriveM: 150, quietMin: 20, maxMin: 180 };
const now = Date.now();
const bus = { label: 'Bus 1', last_lat: 15.50, last_lng: 78.50, last_speed: 10, last_at: new Date(now - 30000) };
// live trip shows position
let st = B.publicState(bus, { kind: 'morning', started_at: new Date(now - 600000) }, school, now);
assert.equal(st.state, 'live'); assert.equal(st.kmh, 19); assert.ok(st.distanceM > 2000);
// outside a trip nothing is shown (no coordinates leak)
st = B.publicState(bus, null, school, now); assert.equal(st.state, 'idle'); assert.equal(st.lat, undefined); assert.equal(st.lng, undefined);
st = B.publicState(bus, { ended_at: new Date(), end_reason: 'arrived' }, school, now); assert.equal(st.state, 'arrived'); assert.equal(st.lat, undefined);
// a quiet device is not "live"
st = B.publicState(Object.assign({}, bus, { last_at: new Date(now - 25 * 60000) }), { kind: 'morning', started_at: new Date(now - 3600000) }, school, now);
assert.equal(st.state, 'idle'); assert.equal(st.lat, undefined);
assert.equal(B.publicState(null, null, school, now).state, 'unknown');

// trip ending rules
const morning = { kind: 'morning', started_at: new Date(now - 30 * 60000) };
assert.equal(B.tripVerdict(morning, { lat: 15.4801, lng: 78.4801 }, school, now), 'arrived');
assert.equal(B.tripVerdict(morning, { lat: 15.50, lng: 78.50 }, school, now), null);
assert.equal(B.tripVerdict({ kind: 'morning', started_at: new Date(now - 60000) }, { lat: 15.4801, lng: 78.4801 }, school, now), null, 'a bus that starts from the school gate is not "arrived" in the first minutes');
assert.equal(B.tripVerdict({ kind: 'evening', started_at: new Date(now - 30 * 60000) }, { lat: 15.4801, lng: 78.4801 }, school, now), null, 'evening trips never end by arriving at school');
assert.equal(B.tripVerdict({ kind: 'evening', started_at: new Date(now - 200 * 60000) }, { lat: 15.5, lng: 78.5 }, school, now), 'time');
assert.equal(B.tripVerdict(morning, { lat: 15.4801, lng: 78.4801 }, { arriveM: 150 }, now), null, 'no school location, no arrival');
assert.equal(B.kindFor(new Date('2026-12-05T02:30:00Z')), 'morning'); // 08:00 IST
assert.equal(B.kindFor(new Date('2026-12-05T09:30:00Z')), 'evening'); // 15:00 IST

// ---- routes against a small in-memory database ----
const routes = {}; const app = { get: (p, f) => routes['GET ' + p] = f, post: (p, f) => routes['POST ' + p] = f };
const db = { settings: {}, buses: [], trips: [] };
const sql = async (strs, ...v) => {
  const q = strs.join('?').replace(/\s+/g, ' ');
  if (/^CREATE TABLE/.test(q)) return [];
  if (/SELECT k, v FROM bustrack_settings/.test(q)) return Object.entries(db.settings).map(([k, v]) => ({ k, v }));
  if (/INSERT INTO bustrack_settings/.test(q)) { db.settings[v[0]] = v[1]; return []; }
  if (/FROM bustrack_buses WHERE token_hash/.test(q)) return db.buses.filter(b => b.token_hash === v[0]);
  if (/FROM bustrack_buses WHERE share_code/.test(q)) return db.buses.filter(b => b.share_code === v[0]);
  if (/SELECT \* FROM bustrack_buses WHERE route_id/.test(q)) return db.buses.filter(b => b.route_id === v[0]);
  if (/SELECT share_code FROM bustrack_buses WHERE route_id/.test(q)) return db.buses.filter(b => b.route_id === v[0]);
  if (/SELECT route_id FROM bustrack_buses WHERE route_id/.test(q)) return db.buses.filter(b => b.route_id === v[0]);
  if (/SELECT route_id, label, token_hint/.test(q)) return db.buses;
  if (/INSERT INTO bustrack_buses/.test(q)) { db.buses.push({ route_id: v[0], label: v[1], token_hash: v[2], token_hint: v[3], share_code: v[4], last_lat: null, last_lng: null, last_speed: null, last_at: null }); return []; }
  if (/UPDATE bustrack_buses SET token_hash/.test(q)) { const b = db.buses.find(x => x.route_id === v[3]); b.token_hash = v[0]; b.token_hint = v[1]; return []; }
  if (/UPDATE bustrack_buses SET last_lat/.test(q)) { const b = db.buses.find(x => x.route_id === v[4]); Object.assign(b, { last_lat: v[0], last_lng: v[1], last_speed: v[2], last_at: v[3] }); return []; }
  if (/FROM bustrack_trips WHERE route_id = \? AND ended_at IS NULL/.test(q)) return db.trips.filter(t => t.route_id === v[0] && !t.ended_at).slice(-1);
  if (/FROM bustrack_trips WHERE route_id = \? ORDER BY started_at DESC/.test(q)) return db.trips.filter(t => t.route_id === v[0]).slice(-1);
  if (/FROM bustrack_trips WHERE route_id = \? AND end_reason = 'arrived'/.test(q)) return db.trips.filter(t => t.route_id === v[0] && t.end_reason === 'arrived');
  if (/INSERT INTO bustrack_trips/.test(q)) { db.trips.push({ id: v[0], route_id: v[1], kind: v[2], started_at: new Date(), ended_at: null, end_reason: null, by_hand: v[3] }); return []; }
  if (/UPDATE bustrack_trips SET ended_at/.test(q)) { const t = db.trips.find(x => x.id === v[1]); t.ended_at = new Date(); t.end_reason = v[0]; return []; }
  if (/FROM bustrack_trips WHERE ended_at IS NULL OR/.test(q)) return db.trips.slice().reverse();
  throw new Error('unexpected query: ' + q);
};
let on = true;
const kids = {}; // who a parent login covers
B.installRoutes(app, { sql, addonOn: () => on, checkModuleAccess: async () => true, crypto, log: () => {}, myStudents: async (req) => kids[req.authUser.id] || [] });
const call = async (k, req) => { let out; const res = { status(c) { this.c = c; return this; }, json(b) { out = { c: this.c || 200, b }; }, type() { return this; }, set() { return this; }, send(b) { out = { c: 200, b }; } }; await routes[k](Object.assign({ authUser: { id: 'u', role: 'Admin' }, query: {}, body: {} }, req), res); return out; };

// set up a bus; the device ID is returned once and stored only as a hash
const made = await call('POST /api/bustrack/bus', { body: { routeId: 'r1', label: 'Route 1 · AP01' } });
assert.ok(made.b.deviceId && made.b.shareCode);
assert.equal(db.buses[0].token_hash.length, 64); assert.notEqual(db.buses[0].token_hash, made.b.deviceId);
// regenerating gives a new ID, the parent link stays the same, the old ID stops working
const again = await call('POST /api/bustrack/bus', { body: { routeId: 'r1', label: 'Route 1' } });
assert.equal(again.b.shareCode, made.b.shareCode); assert.notEqual(again.b.deviceId, made.b.deviceId);
assert.equal((await call('GET /api/bustrack/ingest', { query: { id: made.b.deviceId, lat: '15.5', lon: '78.5' } })).c, 401, 'old device ID refused');
const id = again.b.deviceId;
// the link that works without login is OFF until the school switches it on
assert.equal((await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b.state, 'unknown');
await call('POST /api/bustrack/settings', { body: { publicLink: true, autoStart: true } });
// before any trip: parents see nothing
assert.equal((await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b.state, 'idle');
assert.equal((await call('GET /api/bustrack/public', { query: { t: 'nope' } })).b.state, 'unknown');
// a position arrives -> a trip starts by itself -> parents see the bus
assert.equal((await call('POST /api/bustrack/ingest', { query: { id, lat: '15.50', lon: '78.50', speed: '8' } })).b.ok, true);
assert.equal(db.trips.length, 1);
const live = (await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b;
assert.equal(live.state, 'live'); assert.equal(live.lat, 15.5);
// unknown ID is refused, bad data is refused
assert.equal((await call('GET /api/bustrack/ingest', { query: { id: 'wrong', lat: '15.5', lon: '78.5' } })).c, 401);
assert.equal((await call('GET /api/bustrack/ingest', { query: { id, lat: 'x', lon: '78.5' } })).c, 400);
// the office stops the trip -> parents see nothing again
await call('POST /api/bustrack/trip', { body: { routeId: 'r1', action: 'stop' } });
const after = (await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b;
assert.notEqual(after.state, 'live'); assert.equal(after.lat, undefined);
// a school location makes a morning trip end on arrival
await call('POST /api/bustrack/settings', { body: { schoolLat: 15.48, schoolLng: 78.48, arriveM: 150, quietMin: 20, maxMin: 180, autoStart: true, publicLink: true } });
db.trips.length = 0; db.trips.push({ id: 't9', route_id: 'r1', kind: 'morning', started_at: new Date(Date.now() - 30 * 60000), ended_at: null });
db.buses[0].last_at = new Date(Date.now() - 20000);
await call('GET /api/bustrack/ingest', { query: { id, lat: '15.4801', lon: '78.4801', timestamp: String(Math.floor(Date.now() / 1000)) } });
assert.equal(db.trips.find(t => t.id === 't9').end_reason, 'arrived');
assert.equal((await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b.state, 'arrived');
// a bus still parked at school must not start a new morning trip (only meaningful before noon IST; evening is allowed to start)
// ---- who may see a bus: only a logged-in parent whose child opted for transport on THAT route ----
kids.pA = [{ id: 's1', name: 'Asha K', extra: { needsTransport: 'Yes', transportRouteId: 'r1' } }];
kids.pB = [{ id: 's2', name: 'Bala R', extra: { needsTransport: 'No', transportRouteId: 'r1' } }];            // route still on the record but opted out
kids.pC = [{ id: 's3', name: 'Chitra S', extra: { needsTransport: 'Yes', transportRouteId: 'r-other' } }];  // different, untracked route
kids.pD = [{ id: 's4', name: 'Dev M', extra: JSON.stringify({ needsTransport: 'Yes', transportRouteId: 'r1' }) }]; // JSON text form
kids.pE = [];                                                                                                  // no child
await call('POST /api/bustrack/settings', { body: { publicLink: false, autoStart: true, schoolLat: 15.48, schoolLng: 78.48 } });
db.trips.length = 0; db.buses[0].last_at = new Date(Date.now() - 20000); db.buses[0].last_lat = 15.5; db.buses[0].last_lng = 78.5;
db.trips.push({ id: 'tlive', route_id: 'r1', kind: 'morning', started_at: new Date(Date.now() - 10 * 60000), ended_at: null });
const mineOf = async (uid, role = 'Parent') => (await call('GET /api/bustrack/mine', { authUser: { id: uid, role } })).b.items;
let m = await mineOf('pA'); assert.equal(m.length, 1); assert.equal(m[0].state, 'live'); assert.equal(m[0].child, 'Asha K'); assert.equal(m[0].lat, 15.5);
assert.equal((await mineOf('pB')).length, 0, 'opted out of transport -> sees nothing');
assert.equal((await mineOf('pC')).length, 0, 'route without tracking -> nothing');
assert.equal((await mineOf('pD')).length, 1, 'extra stored as JSON text still works');
assert.equal((await mineOf('pE')).length, 0, 'no child -> nothing');
assert.equal((await mineOf('pA', 'Teacher')).length, 0, 'staff use the Transport screen, not the parent card');
assert.equal((await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b.state, 'unknown', 'no-login link is off');
// outside a trip the parent gets the state but never a position
db.trips[0].ended_at = new Date(); db.trips[0].end_reason = 'office';
m = await mineOf('pA'); assert.notEqual(m[0].state, 'live'); assert.equal(m[0].lat, undefined);
db.trips.length = 0;
// only Admin/Principal may set a bus up or change settings
assert.equal((await call('POST /api/bustrack/bus', { authUser: { id: 't', role: 'Teacher' }, body: { routeId: 'r2' } })).c, 403);
assert.equal((await call('POST /api/bustrack/settings', { authUser: { id: 't', role: 'Teacher' }, body: {} })).c, 403);
// the page itself is served and the overview works
assert.match((await call('GET /track/:code', { params: { code: 'x' } })).b, /Bus live location/);
const ov = (await call('GET /api/bustrack/overview')).b; assert.equal(ov.buses.length, 1); assert.ok(!('token_hash' in ov.buses[0]) && !JSON.stringify(ov).includes(id), 'the device ID is never listed');
// a plan without the add-on gets nothing
on = false;
assert.equal((await call('GET /api/bustrack/overview')).c, 403);
assert.equal((await call('GET /api/bustrack/ingest', { query: { id, lat: '15.5', lon: '78.5' } })).c, 403);
assert.equal((await call('GET /api/bustrack/public', { query: { t: made.b.shareCode } })).b.state, 'unknown');

// ---- demo mode: a pretend, clearly-flagged bus; real installs never get one ----
const ds = B.demoState(Date.now()); assert.equal(ds.simulated, true); assert.equal(ds.state, 'live'); assert.ok(ds.distanceM < 3000);
assert.ok(B.distanceM(B.demoState(0), B.demoState(75000)) > 500, 'the pretend bus moves');
assert.equal(ov.demo, false); assert.equal(ov.sim, null, 'a real install never carries a simulated bus');
const routes2 = {}, app2 = { get: (p, f) => { routes2['GET ' + p] = f; }, post: (p, f) => { routes2['POST ' + p] = f; } };
B.installRoutes(app2, { sql, addonOn: () => true, checkModuleAccess: async () => true, crypto, log: () => {}, myStudents: async () => [{ name: 'Demo Child' }], demo: true });
const call2 = async (k, req) => { let out; const res = { status(c) { this.c = c; return this; }, json(b) { out = { c: this.c || 200, b }; } }; await routes2[k](Object.assign({ authUser: { id: 'u', role: 'Admin' }, query: {}, body: {} }, req), res); return out; };
const dm = (await call2('GET /api/bustrack/mine', { authUser: { id: 'p', role: 'Parent' } })).b.items;
assert.equal(dm.length, 1); assert.equal(dm[0].simulated, true); assert.equal(dm[0].child, 'Demo Child');
assert.equal((await call2('GET /api/bustrack/mine', { authUser: { id: 't', role: 'Teacher' } })).b.items.length, 0, 'staff still get no parent card');
const dov = (await call2('GET /api/bustrack/overview')).b; assert.equal(dov.demo, true); assert.equal(dov.sim.simulated, true);
console.log('bustrack tests passed');
