/* Bus Live Tracking add-on (optional, plan-gated).
   A school with buses can show parents where the bus is, only while the bus is on a trip.

   How it fits together
   - Each transport route (bus) gets a secret "device ID". The driver's phone (free Traccar Client app) or a GPS device that can
     send over the web sends the position to /api/bustrack/ingest with that ID.
   - The ERP keeps ONLY the latest position of each bus (no route history), plus a tiny log of trips (start, end, why it ended).
   - Each bus has one permanent parent link (/track/<code>). The page shows the bus only while a trip is running; before and
     after it says "not running now" and shows nothing.
   - A trip starts by itself when the first position of the day arrives, and ends when the bus reaches school (morning trips),
     when the phone/device goes quiet for a while, or after a maximum time. The office can also start or stop one by hand. */

export const ADDON = {
  id: 'bustrack',
  moduleKey: 'bustrack',
  kvKeys: [],
  scripts: ['92-bustrack.js'],
};

export const DEFAULTS = { arriveM: 150, quietMin: 20, maxMin: 180, autoStart: true, publicLink: false };

/* ---------- pure helpers (unit-tested) ---------- */
export const sha = (crypto, s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export function distanceM(a, b) {
  if (!a || !b) return null;
  const R = 6371000, rad = (x) => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** Reads a position out of what Traccar Client (or a similar sender) posts: query string (OsmAnd style) or JSON body. */
export function parsePoint(query, body) {
  const q = query || {}, b = body || {};
  const loc = b.location || {}, coords = loc.coords || {};
  const id = String(q.id || q.deviceid || q.device_id || b.device_id || b.id || '').trim();
  const lat = Number(q.lat ?? q.latitude ?? coords.latitude ?? b.lat);
  const lng = Number(q.lon ?? q.lng ?? q.longitude ?? coords.longitude ?? b.lon ?? b.lng);
  let speed = q.speed ?? coords.speed ?? b.speed; speed = speed == null || speed === '' ? null : Number(speed);
  let ts = q.timestamp ?? loc.timestamp ?? b.timestamp; let at = null;
  if (ts != null && ts !== '') {
    const n = Number(ts);
    at = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(ts);
  }
  if (!at || isNaN(at.getTime())) at = new Date();
  const ok = id && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
  return ok ? { id, lat, lng, speed: speed != null && Number.isFinite(speed) ? speed : null, at } : null;
}

/** What a parent may see right now. `bus` has last_* and `trip` is the running trip (or null). Nothing is shown outside a trip. */
export function publicState(bus, trip, settings, now) {
  const s = Object.assign({}, DEFAULTS, settings || {});
  if (!bus) return { state: 'unknown' };
  const base = { label: bus.label || 'School bus' };
  if (!trip || trip.ended_at) {
    return Object.assign(base, { state: trip && trip.end_reason === 'arrived' ? 'arrived' : 'idle' });
  }
  const last = bus.last_at ? new Date(bus.last_at) : null;
  if (!last || (now - last.getTime()) > s.quietMin * 60000) return Object.assign(base, { state: 'idle' });
  const school = (s.schoolLat != null && s.schoolLng != null) ? { lat: Number(s.schoolLat), lng: Number(s.schoolLng) } : null;
  const here = { lat: Number(bus.last_lat), lng: Number(bus.last_lng) };
  const dist = school ? distanceM(here, school) : null;
  const kmh = bus.last_speed != null ? Math.round(Number(bus.last_speed) * 1.852) : null; // Traccar speed is in knots
  return Object.assign(base, { state: 'live', kind: trip.kind, lat: here.lat, lng: here.lng, at: last.toISOString(), kmh, school, distanceM: dist });
}

/** Decide what the latest position does to the running trip: nothing, or end it. */
export function tripVerdict(trip, point, settings, now) {
  const s = Object.assign({}, DEFAULTS, settings || {});
  if (!trip || trip.ended_at) return null;
  const started = new Date(trip.started_at).getTime();
  if ((now - started) > s.maxMin * 60000) return 'time';
  if (trip.kind === 'morning' && s.schoolLat != null && s.schoolLng != null && (now - started) > 5 * 60000) {
    const d = distanceM({ lat: point.lat, lng: point.lng }, { lat: Number(s.schoolLat), lng: Number(s.schoolLng) });
    if (d != null && d <= s.arriveM) return 'arrived';
  }
  return null;
}

export const kindFor = (date) => {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(date));
  return h < 12 ? 'morning' : 'evening';
};

/** DEMO ONLY: a pretend bus driving a loop around the school, so a showcase install can show the feature with no real device.
    Never used unless the server runs in demo mode. Always flagged simulated:true so screens can label it. */
export const DEMO_SCHOOL = { lat: 16.5062, lng: 80.6480 };
export function demoState(now, school) {
  const c = school && Number.isFinite(school.lat) && Number.isFinite(school.lng) ? school : DEMO_SCHOOL;
  const period = 5 * 60000, a = ((now % period) / period) * 2 * Math.PI;
  const rLat = 0.011, rLng = 0.013; // roughly 1.2 km loop
  const lat = c.lat + rLat * Math.sin(a), lng = c.lng + rLng * (Math.cos(a) - 1); // loop passes through the school gate at a=0
  const dist = distanceM({ lat, lng }, c);
  return { state: 'live', simulated: true, label: 'Demo bus (simulated)', kind: kindFor(new Date(now)), lat, lng, at: new Date(now).toISOString(), kmh: 24, school: c, distanceM: dist };
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Bus live location</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#1c2430;--soft:#5b6675;--accent:#0b6b4f;--warn:#9a6a10}
@media(prefers-color-scheme:dark){:root{--bg:#10151b;--card:#18202a;--ink:#e8edf3;--soft:#9aa6b4;--accent:#3fc79a;--warn:#e0b04a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{padding:14px max(16px,env(safe-area-inset-left));background:var(--card);border-bottom:1px solid rgba(128,128,128,.25)}
h1{margin:0;font-size:1.1rem}#sub{color:var(--soft);font-size:.85rem;margin-top:2px}
#map{height:56vh;min-height:280px;background:#dfe5ea}
#msg{padding:18px max(16px,env(safe-area-inset-left));text-align:center}
#msg b{display:block;font-size:1.05rem;margin-bottom:4px}.pill{display:inline-block;padding:2px 10px;border-radius:99px;background:rgba(11,107,79,.14);color:var(--accent);font-size:.8rem;font-weight:600}
footer{padding:10px 16px;color:var(--soft);font-size:.75rem;text-align:center}
</style></head><body>
<header><h1 id="t">Bus live location</h1><div id="sub">Checking…</div></header>
<div id="map" hidden></div><div id="msg"></div>
<footer>The bus is shown only while its trip is running. Nothing is saved after the trip.</footer>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function(){
var code=location.pathname.split('/').pop(), map=null, bus=null, sch=null, shown=false;
var $=function(i){return document.getElementById(i)};
function ago(iso){var s=Math.max(0,Math.round((Date.now()-new Date(iso))/1000));return s<60?s+' sec ago':Math.round(s/60)+' min ago'}
function say(h,p){$('msg').innerHTML='<b>'+h+'</b>'+(p||'')}
function draw(d){
  if(!window.L){say('Map could not load','Please check your internet and refresh.');return}
  $('map').hidden=false;
  if(!map){map=L.map('map',{zoomControl:true}).setView([d.lat,d.lng],15);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map)}
  var ll=[d.lat,d.lng];
  if(!bus){bus=L.marker(ll).addTo(map).bindTooltip('Bus',{permanent:true,direction:'top'})}else{bus.setLatLng(ll)}
  if(d.school&&!sch){sch=L.circleMarker([d.school.lat,d.school.lng],{radius:8,color:'#0b6b4f',fillOpacity:.8}).addTo(map).bindTooltip('School',{permanent:true,direction:'bottom'})}
  if(!shown){shown=true;var pts=[ll];if(d.school)pts.push([d.school.lat,d.school.lng]);map.fitBounds(pts,{padding:[40,40],maxZoom:16})}
}
function tick(){
  fetch('/api/bustrack/public?t='+encodeURIComponent(code)).then(function(r){return r.json()}).then(function(d){
    if(d.label)$('t').textContent=d.label;
    if(d.state==='live'){
      $('sub').innerHTML='<span class="pill">On the way</span> · updated '+ago(d.at);
      var bits=[];if(d.distanceM!=null)bits.push(d.distanceM<1000?d.distanceM+' m from school':(d.distanceM/1000).toFixed(1)+' km from school');if(d.kmh!=null)bits.push(d.kmh+' km/h');
      say(d.kind==='morning'?'Morning pickup':'Evening drop',bits.join(' · '));draw(d);
    }else{
      $('map').hidden=true;shown=false;if(map){map.remove();map=null;bus=null;sch=null}
      $('sub').textContent=d.state==='unknown'?'Link not found':'';
      if(d.state==='arrived')say('The bus has reached school','Thank you. Tracking has ended for this trip.');
      else if(d.state==='idle')say('The bus is not running a trip right now','This page shows the bus only while a trip is running. Please check again at pickup or drop time.');
      else say('This link is not valid','Please ask the school office for the correct link.');
    }
  }).catch(function(){say('Could not reach the school server','Trying again…')});
}
tick();setInterval(tick,10000);
})();
</script></body></html>`;

export function installRoutes(app, d) {
  const { sql, addonOn, checkModuleAccess, crypto, log } = d;
  const demo = d.demo === true;
  let ready = false;
  async function ensure() {
    if (ready) return;
    await sql`CREATE TABLE IF NOT EXISTS bustrack_settings (k VARCHAR(40) PRIMARY KEY, v TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS bustrack_buses (route_id VARCHAR(191) PRIMARY KEY, label VARCHAR(160), token_hash VARCHAR(64) NOT NULL, token_hint VARCHAR(8), share_code VARCHAR(40) NOT NULL, last_lat DOUBLE, last_lng DOUBLE, last_speed DOUBLE, last_at DATETIME, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_bustrack_token (token_hash), UNIQUE KEY uq_bustrack_share (share_code))`;
    await sql`CREATE TABLE IF NOT EXISTS bustrack_trips (id VARCHAR(40) PRIMARY KEY, route_id VARCHAR(191) NOT NULL, kind VARCHAR(10), started_at DATETIME NOT NULL, ended_at DATETIME, end_reason VARCHAR(30), by_hand TINYINT(1) NOT NULL DEFAULT 0)`;
    ready = true;
  }
  const rnd = (n) => crypto.randomBytes(n).toString('hex');
  const closed = (res) => res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true });
  const fail = (res, e, what) => { (log || console.error)(`bustrack ${what} error:`, e); return res.status(500).json({ error: 'Something went wrong on the server.' }); };
  const settings = async () => {
    const rows = await sql`SELECT k, v FROM bustrack_settings`; const m = {};
    rows.forEach(r => { m[r.k] = r.v; });
    const num = (x, dflt) => (x != null && x !== '' && Number.isFinite(Number(x)) ? Number(x) : dflt);
    return {
      schoolLat: m.schoolLat != null && m.schoolLat !== '' ? Number(m.schoolLat) : null,
      schoolLng: m.schoolLng != null && m.schoolLng !== '' ? Number(m.schoolLng) : null,
      arriveM: num(m.arriveM, DEFAULTS.arriveM), quietMin: num(m.quietMin, DEFAULTS.quietMin), maxMin: num(m.maxMin, DEFAULTS.maxMin),
      autoStart: m.autoStart == null ? DEFAULTS.autoStart : m.autoStart === '1',
      publicLink: m.publicLink === '1',
    };
  };
  const putSet = async (k, v) => { await sql`INSERT INTO bustrack_settings (k, v) VALUES (${k}, ${String(v)}) ON DUPLICATE KEY UPDATE v = VALUES(v)`; };
  const openTrip = async (routeId) => (await sql`SELECT * FROM bustrack_trips WHERE route_id = ${routeId} AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`)[0] || null;
  const endTrip = async (trip, reason) => { await sql`UPDATE bustrack_trips SET ended_at = NOW(), end_reason = ${reason} WHERE id = ${trip.id}`; };
  const startTrip = async (routeId, kind, byHand) => {
    const id = 'trip_' + rnd(8);
    await sql`INSERT INTO bustrack_trips (id, route_id, kind, started_at, by_hand) VALUES (${id}, ${routeId}, ${kind}, NOW(), ${byHand ? 1 : 0})`;
    return id;
  };
  const viewer = async (req, res) => { if (!addonOn(ADDON.id)) { closed(res); return false; } await ensure(); return await checkModuleAccess(req, res, ['transport']); };
  const admin = (req, res) => { if (!req.authUser || !['Admin', 'Principal'].includes(req.authUser.role)) { res.status(403).json({ error: 'Only the Admin or Principal can do this.' }); return false; } return true; };

  /* A phone or device reports a position. Public route, protected by the bus's secret device ID. */
  const ingest = async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return closed(res);
      await ensure();
      const p = parsePoint(req.query, req.body);
      if (!p) return res.status(400).json({ error: 'Position not understood.' });
      const bus = (await sql`SELECT * FROM bustrack_buses WHERE token_hash = ${sha(crypto, p.id)}`)[0];
      if (!bus) return res.status(401).json({ error: 'Unknown device ID.' });
      const now = Date.now();
      if (p.at.getTime() > now + 2 * 60000 || (now - p.at.getTime()) > 10 * 60000) return res.json({ ok: true, ignored: 'old' });
      if (bus.last_at && Math.abs(p.at.getTime() - new Date(bus.last_at).getTime()) < 3000) return res.json({ ok: true, ignored: 'repeat' });
      await sql`UPDATE bustrack_buses SET last_lat = ${p.lat}, last_lng = ${p.lng}, last_speed = ${p.speed}, last_at = ${p.at} WHERE route_id = ${bus.route_id}`;
      const set = await settings();
      let trip = await openTrip(bus.route_id);
      if (trip) {
        const prev = bus.last_at ? new Date(bus.last_at).getTime() : 0;
        if (prev && (p.at.getTime() - prev) > set.quietMin * 60000) { await endTrip(trip, 'quiet'); trip = null; }
      }
      if (!trip && set.autoStart) {
        const kind = kindFor(p.at);
        const near = set.schoolLat != null && set.schoolLng != null ? distanceM({ lat: p.lat, lng: p.lng }, { lat: set.schoolLat, lng: set.schoolLng }) : null;
        // A bus parked at school after its morning trip must not start a new "morning" trip just because it is still sending.
        const justArrived = near != null && near <= set.arriveM && kind === 'morning' && !!(await sql`SELECT id FROM bustrack_trips WHERE route_id = ${bus.route_id} AND end_reason = 'arrived' AND ended_at > DATE_SUB(NOW(), INTERVAL 3 HOUR) LIMIT 1`)[0];
        if (!justArrived) { const id = await startTrip(bus.route_id, kind, false); trip = { id, route_id: bus.route_id, kind, started_at: new Date() }; }
      }
      if (trip) { const why = tripVerdict(trip, p, set, now); if (why) await endTrip(trip, why); }
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'ingest'); }
  };
  app.get('/api/bustrack/ingest', ingest);
  app.post('/api/bustrack/ingest', ingest);

  /* The state of one bus right now, ending a trip that has gone quiet or run too long. Used by every screen that shows a bus. */
  async function liveState(bus, set) {
    const now = Date.now();
    const trip = await openTrip(bus.route_id);
    if (trip && bus.last_at && (now - new Date(bus.last_at).getTime()) > set.quietMin * 60000) { await endTrip(trip, 'quiet'); return publicState(bus, null, set, now); }
    if (trip && (now - new Date(trip.started_at).getTime()) > set.maxMin * 60000) { await endTrip(trip, 'time'); return publicState(bus, null, set, now); }
    let shown = trip;
    if (!shown) { const t = (await sql`SELECT * FROM bustrack_trips WHERE route_id = ${bus.route_id} ORDER BY started_at DESC LIMIT 1`)[0]; shown = t && t.ended_at && (now - new Date(t.ended_at).getTime()) < 30 * 60000 ? t : null; }
    return publicState(bus, shown, set, now);
  }

  /* What a parent sees by link. This route works only when the school has switched "link without login" on (it is OFF by default,
     because anyone holding such a link could watch the bus). The normal way is /api/bustrack/mine below. */
  app.get('/api/bustrack/public', async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return res.json({ state: 'unknown' });
      await ensure();
      const set = await settings();
      if (!set.publicLink) return res.json({ state: 'unknown' });
      const code = String(req.query.t || '');
      const bus = code ? (await sql`SELECT * FROM bustrack_buses WHERE share_code = ${code}`)[0] : null;
      if (!bus) return res.json({ state: 'unknown' });
      return res.json(await liveState(bus, set));
    } catch (e) { return fail(res, e, 'public'); }
  });

  /* A signed-in parent (or student) sees only the bus of a child who has opted for transport: the student's record says
     "needs transport" AND has a route. A family with no transport child gets an empty list and the app shows nothing. */
  app.get('/api/bustrack/mine', async (req, res) => {
    try {
      if (!addonOn(ADDON.id)) return res.json({ items: [] });
      const role = req.authUser && req.authUser.role;
      if (role !== 'Parent' && role !== 'Student') return res.json({ items: [] });
      await ensure();
      const kids = d.myStudents ? await d.myStudents(req) : [];
      const set = await settings(); const items = [], seen = new Set();
      if (demo) { // showcase install: one pretend bus, never a real position
        const nm = kids.length ? String(kids[0].name || '').trim() : '';
        return res.json({ items: [Object.assign({ child: nm || 'Your child', key: 'bus' }, demoState(Date.now(), set.schoolLat != null && set.schoolLng != null ? { lat: set.schoolLat, lng: set.schoolLng } : null))] });
      }
      for (const k of kids) {
        let ex = k.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (e) { ex = {}; } } ex = ex || {};
        if (ex.needsTransport !== 'Yes' || !ex.transportRouteId) continue;
        const bus = (await sql`SELECT * FROM bustrack_buses WHERE route_id = ${String(ex.transportRouteId)}`)[0];
        if (!bus) continue;
        const st = await liveState(bus, set);
        items.push(Object.assign({ child: String(k.name || '').trim(), key: seen.has(bus.route_id) ? 'dup' : 'bus' }, st));
        seen.add(bus.route_id);
      }
      return res.json({ items });
    } catch (e) { return fail(res, e, 'mine'); }
  });
  app.get('/track/:code', (req, res) => { res.set('Cache-Control', 'no-store'); res.type('html').send(PAGE); }); // the page itself holds nothing private; /api/bustrack/public decides what it may show

  /* Office screens (Transport > Live Tracking). */
  app.get('/api/bustrack/overview', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const set = await settings();
      const buses = await sql`SELECT route_id, label, token_hint, share_code, last_lat, last_lng, last_speed, last_at FROM bustrack_buses`;
      const trips = await sql`SELECT id, route_id, kind, started_at, ended_at, end_reason, by_hand FROM bustrack_trips WHERE ended_at IS NULL OR started_at > DATE_SUB(NOW(), INTERVAL 2 DAY) ORDER BY started_at DESC LIMIT 200`;
      const now = Date.now();
      return res.json({
        demo, sim: demo ? demoState(now, set.schoolLat != null && set.schoolLng != null ? { lat: set.schoolLat, lng: set.schoolLng } : null) : null,
        settings: set,
        buses: buses.map(b => {
          const open = trips.find(t => t.route_id === b.route_id && !t.ended_at) || null;
          const st = publicState(b, open, set, now);
          return { routeId: b.route_id, label: b.label, tokenHint: b.token_hint, shareCode: b.share_code, state: st.state, lat: b.last_lat, lng: b.last_lng, kmh: st.kmh != null ? st.kmh : null, lastAt: b.last_at, distanceM: st.distanceM != null ? st.distanceM : null, trip: open ? { id: open.id, kind: open.kind, startedAt: open.started_at } : null };
        }),
        trips: trips.filter(t => t.ended_at).slice(0, 30).map(t => ({ id: t.id, routeId: t.route_id, kind: t.kind, startedAt: t.started_at, endedAt: t.ended_at, why: t.end_reason, byHand: !!t.by_hand })),
      });
    } catch (e) { return fail(res, e, 'overview'); }
  });

  /* Give a bus a device ID (or make a new one if it leaked). The ID is shown once. */
  app.post('/api/bustrack/bus', async (req, res) => {
    try {
      if (!(await viewer(req, res)) || !admin(req, res)) return;
      const routeId = String((req.body && req.body.routeId) || '').slice(0, 191), label = String((req.body && req.body.label) || '').slice(0, 160);
      if (!routeId) return res.status(400).json({ error: 'Which bus?' });
      const token = rnd(10), existing = (await sql`SELECT share_code FROM bustrack_buses WHERE route_id = ${routeId}`)[0];
      if (existing) await sql`UPDATE bustrack_buses SET token_hash = ${sha(crypto, token)}, token_hint = ${token.slice(-4)}, label = ${label || null} WHERE route_id = ${routeId}`;
      else await sql`INSERT INTO bustrack_buses (route_id, label, token_hash, token_hint, share_code) VALUES (${routeId}, ${label || null}, ${sha(crypto, token)}, ${token.slice(-4)}, ${rnd(8)})`;
      const row = (await sql`SELECT share_code FROM bustrack_buses WHERE route_id = ${routeId}`)[0];
      return res.json({ ok: true, deviceId: token, shareCode: row.share_code });
    } catch (e) { return fail(res, e, 'bus'); }
  });

  app.post('/api/bustrack/trip', async (req, res) => {
    try {
      if (!(await viewer(req, res))) return;
      const b = req.body || {}, routeId = String(b.routeId || '');
      const bus = (await sql`SELECT route_id FROM bustrack_buses WHERE route_id = ${routeId}`)[0];
      if (!bus) return res.status(404).json({ error: 'Set up tracking for this bus first.' });
      const open = await openTrip(routeId);
      if (b.action === 'stop') { if (open) await endTrip(open, 'office'); return res.json({ ok: true }); }
      if (open) return res.json({ ok: true, already: true });
      await startTrip(routeId, b.kind === 'evening' ? 'evening' : 'morning', true);
      return res.json({ ok: true });
    } catch (e) { return fail(res, e, 'trip'); }
  });

  app.post('/api/bustrack/settings', async (req, res) => {
    try {
      if (!(await viewer(req, res)) || !admin(req, res)) return;
      const b = req.body || {};
      const lat = b.schoolLat === '' || b.schoolLat == null ? null : Number(b.schoolLat), lng = b.schoolLng === '' || b.schoolLng == null ? null : Number(b.schoolLng);
      if ((lat != null && !(Math.abs(lat) <= 90)) || (lng != null && !(Math.abs(lng) <= 180))) return res.status(400).json({ error: 'The school location numbers are not valid.' });
      await putSet('schoolLat', lat == null ? '' : lat); await putSet('schoolLng', lng == null ? '' : lng);
      const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt; };
      await putSet('arriveM', clamp(b.arriveM, 30, 1000, DEFAULTS.arriveM)); await putSet('quietMin', clamp(b.quietMin, 5, 60, DEFAULTS.quietMin));
      await putSet('maxMin', clamp(b.maxMin, 30, 360, DEFAULTS.maxMin)); await putSet('autoStart', b.autoStart === false ? '0' : '1'); await putSet('publicLink', b.publicLink === true ? '1' : '0');
      return res.json({ ok: true, settings: await settings() });
    } catch (e) { return fail(res, e, 'settings'); }
  });
}
