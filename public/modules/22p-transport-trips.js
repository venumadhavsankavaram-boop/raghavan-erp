/* ============================================================================================
   Transport: Trips & Riders
   A bus (route) does several trips a day. Each trip has a direction (Pickup / Drop), a start time,
   its stops IN VISITING ORDER, and its riders (students). The fee side (route + stop + fare) is untouched.
   Writes only to "transport-trips" and "transport-trip-riders". The server repeats every rule in transport-trip-rules.js.
   ============================================================================================ */
const TRANSPORT_TRIPS_KEY = 'transport-trips', TRANSPORT_TRIP_RIDERS_KEY = 'transport-trip-riders';
OBJECT_BACKED_KEYS[TRANSPORT_TRIPS_KEY] = '/api/kv/' + TRANSPORT_TRIPS_KEY;
OBJECT_BACKED_KEYS[TRANSPORT_TRIP_RIDERS_KEY] = '/api/kv/' + TRANSPORT_TRIP_RIDERS_KEY;
let trvTrips = [], trvRiders = [];
let trvView = 'trips', trvRiderTripId = '', trvRiderQ = '', trvDrillKind = '', trvEdit = null;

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

async function loadTransportTrips(){
  const t = await storageGet(TRANSPORT_TRIPS_KEY, []), r = await storageGet(TRANSPORT_TRIP_RIDERS_KEY, []);
  trvTrips = Array.isArray(t) ? t : []; trvRiders = Array.isArray(r) ? r : [];
}
const trvEsc = (v) => escapeHtml(String(v === undefined || v === null ? '' : v));
const trvClock = (min) => String(Math.floor(min / 60) % 24).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
function trvTimeRange(t){ const s = tripTimeToMin(t.startTime); return trvClock(s) + ' to ' + trvClock(s + Number(t.durationMin)); }
function trvRoute(id){ return transportRoutes.find(r => r.id === id) || null; }
function trvStudent(id){ return students.find(s => s.id === id) || null; }
function trvStopName(route, id){ const s = route && (route.stops || []).find(x => x.id === id); return s ? s.name : '(stop removed)'; }
function trvSortedTrips(){ return trvTrips.slice().sort((a, b) => (trvRoute(a.routeId) || {name:''}).name.localeCompare((trvRoute(b.routeId) || {name:''}).name) || tripTimeToMin(a.startTime) - tripTimeToMin(b.startTime)); }
function trvCount(tripId){ return trvRiders.filter(r => r.tripId === tripId).length; }
function trvCanManage(a){ return canSub('transport_trips', 'transport', a || 'edit'); }
function trvCanRide(){ return canSub('transport_triprider', 'transport', 'edit'); }

// Save one list safely. If the server refuses (a rule), reload the latest so the screen shows what is really saved.
async function trvSave(key, value, what){
  const ok = await saveKeySafely(key, value, what);
  if(!ok){ await loadTransportTrips(); renderTransportBody(); return false; }
  return true;
}

/* ---------- called from the Routes screen ---------- */
function trvStopsInUse(routeId, newStops){
  if(!routeId) return '';
  const have = new Set((newStops || []).map(s => s.id));
  for(const t of trvTrips){
    if(t.routeId !== routeId) continue;
    if((t.stopIds || []).some(id => !have.has(id))) return 'A stop you removed is used by trip "' + t.name + '". Take it off the trip first.';
  }
  return '';
}
// When a student is moved to another route, riders on the old route's trips no longer apply.
async function trvDropStaleRiders(targets){
  const ids = new Set(targets.map(s => s.id));
  const keep = trvRiders.filter(r => {
    if(!ids.has(r.studentId)) return true;
    const t = trvTrips.find(x => x.id === r.tripId), s = trvStudent(r.studentId);
    return !!(t && s && s.transportRouteId === t.routeId);
  });
  if(keep.length === trvRiders.length) return;
  const removed = trvRiders.length - keep.length;
  trvRiders = keep;
  if(await trvSave(TRANSPORT_TRIP_RIDERS_KEY, trvRiders, 'The trip changes')) showToast(removed + ' trip place(s) were removed because the student changed bus. Please put them on a trip of the new bus.');
}

/* ---------- checks ---------- */
function trvReadiness(){
  const issues = [];
  const add = (code, label, tone, items) => { if(items.length) issues.push({ code, label, tone, items }); };
  const riding = students.filter(s => isActive(s) && s.needsTransport === 'Yes' && s.transportRouteId && trvRoute(s.transportRouteId));
  const liveTrips = trvTrips.filter(t => t.active !== false);
  const dirOf = (tid) => (trvTrips.find(t => t.id === tid) || {}).direction;
  const nm = (s) => `${s.firstName || ''} ${s.lastName || ''}`.trim() + (s.className ? ' (' + s.className + (s.section ? '-' + s.section : '') + ')' : '');
  const routesWithTrips = new Set(liveTrips.map(t => t.routeId));
  add('noroutetrips', 'Buses with students but no trip set up', 'bad',
    transportRoutes.filter(r => !routesWithTrips.has(r.id) && riding.some(s => s.transportRouteId === r.id)).map(r => ({ text: r.name + ' (' + riding.filter(s => s.transportRouteId === r.id).length + ' students)' })));
  ['Pickup', 'Drop'].forEach(dir => {
    add('no' + dir.toLowerCase(), 'Students with no ' + dir + ' trip', 'warn',
      riding.filter(s => liveTrips.some(t => t.routeId === s.transportRouteId && t.direction === dir)
        && !trvRiders.some(r => r.studentId === s.id && dirOf(r.tripId) === dir)).map(s => ({ text: nm(s) + ' - ' + (trvRoute(s.transportRouteId) || {}).name })));
  });
  add('stale', 'Riders on a trip of a bus the student no longer uses', 'bad',
    trvRiders.filter(r => { const t = trvTrips.find(x => x.id === r.tripId), s = trvStudent(r.studentId); return !s || !t || !isActive(s) || s.needsTransport !== 'Yes' || s.transportRouteId !== t.routeId; })
      .map(r => { const s = trvStudent(r.studentId), t = trvTrips.find(x => x.id === r.tripId); return { text: (s ? nm(s) : 'Unknown student') + ' - ' + (t ? t.name : 'missing trip') }; }));
  add('full', 'Trips over their seats', 'bad',
    liveTrips.filter(t => { const a = tripAllowedRiders(t, trvRoute(t.routeId)); return a && trvCount(t.id) > a; }).map(t => ({ text: t.name + ': ' + trvCount(t.id) + ' riders, ' + tripAllowedRiders(t, trvRoute(t.routeId)) + ' allowed' })));
  add('nearfull', 'Trips almost full (90% or more)', 'warn',
    liveTrips.filter(t => { const a = tripAllowedRiders(t, trvRoute(t.routeId)); return a && trvCount(t.id) <= a && trvCount(t.id) >= Math.ceil(a * 0.9); }).map(t => ({ text: t.name + ': ' + trvCount(t.id) + ' of ' + tripAllowedRiders(t, trvRoute(t.routeId)) })));
  add('empty', 'Trips with no riders', 'warn', liveTrips.filter(t => !trvCount(t.id)).map(t => ({ text: t.name + ' - ' + (trvRoute(t.routeId) || {}).name })));
  add('noseats', 'Buses with trips but no seats entered', 'warn', transportRoutes.filter(r => routesWithTrips.has(r.id) && !tripSeats(r)).map(r => ({ text: r.name })));
  add('nodriver', 'Buses with trips but no driver name or phone', 'warn',
    transportRoutes.filter(r => routesWithTrips.has(r.id) && !(r.driverName && r.driverPhone)).map(r => ({ text: r.name })));
  add('stopmismatch', 'Riders who board at a different stop from their fee stop', 'info',
    trvRiders.filter(r => { const s = trvStudent(r.studentId); return s && s.transportStopId && s.transportStopId !== r.stopId; })
      .map(r => { const s = trvStudent(r.studentId), t = trvTrips.find(x => x.id === r.tripId), rt = t && trvRoute(t.routeId); return { text: nm(s) + ' - boards at ' + trvStopName(rt, r.stopId) + ', fee stop is ' + trvStopName(rt, s.transportStopId) }; }));
  return issues;
}

/* ---------- main tab ---------- */
function renderTripsTab(body){
  const issues = trvReadiness();
  const bad = issues.filter(i => i.tone === 'bad').reduce((n, i) => n + i.items.length, 0);
  const warn = issues.filter(i => i.tone === 'warn').reduce((n, i) => n + i.items.length, 0);
  const live = trvTrips.filter(t => t.active !== false);
  const fullCount = (issues.find(i => i.code === 'full') || { items: [] }).items.length;
  const kpi = (label, val, tone, note, kind) => `<div onclick="trvDrill('${kind}')" style="cursor:pointer" title="Click to see the records">${sfKpi(label, val, tone, note)}</div>`;
  body.innerHTML = `
    <div class="sf-kpis">
      ${kpi('Trips', live.length, 'plain', 'live trips', 'trips')}
      ${kpi('Riders on trips', trvRiders.length, 'plain', 'places filled', 'riders')}
      ${kpi('Problems to fix', bad, bad ? 'bad' : 'good', 'must be fixed', 'bad')}
      ${kpi('Gaps to look at', warn, warn ? 'warn' : 'good', 'students or buses', 'warn')}
      ${kpi('Trips over seats', fullCount, fullCount ? 'bad' : 'good', 'needs Admin approval', 'full')}
    </div>
    <p class="trx-note">Every bus does several trips a day. Set up each trip with its stops in the order the bus visits them, then put each student on one Pickup trip and one Drop trip. Live tracking will use exactly this.</p>
    <div class="sf-segments" role="group" aria-label="Trips view" style="margin:10px 0;">
      ${['trips|Trips', 'riders|Riders', 'checks|Checks (' + (bad + warn) + ')'].map(x => { const [k, l] = x.split('|'); return `<button type="button" class="${trvView === k ? 'active' : ''}" onclick="trvSetView('${k}')">${l}</button>`; }).join('')}
    </div>
    <div id="trvDrillBox"></div>
    <div id="trvBody"></div>`;
  trvPaint();
  if(trvDrillKind) trvDrill(trvDrillKind, true);
}
function trvSetView(v){ trvView = v; trvDrillKind = ''; renderTransportBody(); }
function trvPaint(){
  const box = document.getElementById('trvBody'); if(!box) return;
  if(trvView === 'trips') box.innerHTML = trvTripsHtml();
  else if(trvView === 'riders') box.innerHTML = trvRidersHtml();
  else box.innerHTML = trvChecksHtml();
}
// Click a figure at the top: show the records behind it.
function trvDrill(kind, keep){
  const box = document.getElementById('trvDrillBox'); if(!box) return;
  if(!keep && trvDrillKind === kind){ trvDrillKind = ''; box.innerHTML = ''; return; }
  trvDrillKind = kind;
  const issues = trvReadiness();
  let title = '', rows = [];
  if(kind === 'trips'){ title = 'Live trips'; rows = trvSortedTrips().filter(t => t.active !== false).map(t => `${(trvRoute(t.routeId) || {}).name}: ${t.name} (${t.direction}, ${trvTimeRange(t)}), ${trvCount(t.id)} riders`); }
  else if(kind === 'riders'){ title = 'Riders on trips'; rows = trvSortedTrips().map(t => `${t.name} (${(trvRoute(t.routeId) || {}).name}): ${trvCount(t.id)} riders`); }
  else if(kind === 'full'){ title = 'Trips over their seats'; rows = ((issues.find(i => i.code === 'full') || { items: [] }).items).map(i => i.text); }
  else { const tone = kind; title = tone === 'bad' ? 'Problems to fix' : 'Gaps to look at'; issues.filter(i => i.tone === tone).forEach(i => i.items.forEach(x => rows.push(i.label + ' - ' + x.text))); }
  box.innerHTML = `<section class="sf-card" style="margin-bottom:10px;"><b>${trvEsc(title)}</b> <small>(${rows.length})</small>${rows.length ? `<ul style="margin:8px 0 0 18px;font-size:.85rem;">${rows.map(r => `<li>${trvEsc(r)}</li>`).join('')}</ul>` : '<p class="trx-hint">Nothing here.</p>'}</section>`;
}

/* ---------- Trips view ---------- */
function trvTripsHtml(){
  const canCreate = trvCanManage('create');
  if(!transportRoutes.length) return `<section class="sf-card">${trxEmpty('No buses yet', 'Add a route (a bus with its stops) first. Then set up its trips here.')}</section>`;
  const groups = transportRoutes.map(r => ({ r, list: trvSortedTrips().filter(t => t.routeId === r.id) }));
  return `${canCreate ? `<p>${sfBtn('primary', 'plus', 'Add a trip', 'trvOpenTrip()')}</p>` : ''}` + groups.map(g => `
    <section class="sf-card" style="margin-bottom:12px;">
      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:baseline;">
        <h4 style="margin:0;">${trvEsc(g.r.name)} <small>${trvEsc(g.r.busNumber || '')}</small></h4>
        <span style="font-size:.8rem;color:var(--ink-soft);">${tripSeats(g.r) ? tripSeats(g.r) + ' seats' : 'seats not entered'} · ${g.r.driverName ? 'Driver ' + trvEsc(g.r.driverName) : 'no driver set'}</span>
      </div>
      ${g.list.length ? g.list.map(t => trvTripRow(t, g.r)).join('') : '<p class="trx-hint">No trips yet for this bus.</p>'}
    </section>`).join('');
}
function trvTripRow(t, route){
  const n = trvCount(t.id), allowed = tripAllowedRiders(t, route), pct = allowed ? Math.min(100, Math.round(n * 100 / allowed)) : 0;
  const canEdit = trvCanManage('edit'), canDel = trvCanManage('delete');
  const names = (t.stopIds || []).map(id => trvStopName(route, id));
  return `<div style="border-top:1px solid var(--line,#e5e5e5);padding:10px 0;${t.active === false ? 'opacity:.55;' : ''}">
    <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;">
      <div><b>${trvEsc(t.name)}</b> <span class="sf-badge sf-badge--${t.direction === 'Pickup' ? 'upcoming' : 'paid'}">${t.direction}</span> ${t.active === false ? '<span class="sf-badge">Switched off</span>' : ''}<br>
        <span style="font-size:.82rem;">${trvTimeRange(t)} · ${names.length} stops: ${names.map(trvEsc).join(' → ')}</span></div>
      <div style="text-align:right;font-size:.85rem;"><b>${n}</b>${allowed ? ' of ' + allowed : ''} riders${tripOverApproval(t) ? '<br><small>Admin approved up to ' + tripOverApproval(t) + '</small>' : ''}
        ${allowed ? `<div class="sf-bar" style="width:140px;margin-left:auto;"><i style="width:${pct}%"></i></div>` : ''}</div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
      ${sfBtn('soft', '', 'Riders', `trvOpenRiders('${t.id}')`)}
      ${sfBtn('soft', '', 'Print driver list', `trvPrintManifest('${t.id}')`)}
      ${canEdit ? sfBtn('soft', '', 'Edit', `trvOpenTrip('${t.id}')`) : ''}
      ${canEdit ? sfBtn('soft', '', t.active === false ? 'Switch on' : 'Switch off', `trvToggleTrip('${t.id}')`) : ''}
      ${currentUser && currentUser.role === 'Admin' ? sfBtn('soft', '', 'Approve extra seats', `trvOpenOver('${t.id}')`) : ''}
      ${canDel ? sfBtn('danger', '', 'Delete', `trvDeleteTrip('${t.id}')`) : ''}
    </div></div>`;
}

/* ---------- trip editor ---------- */
function trvOpenTrip(id){
  const old = id ? trvTrips.find(t => t.id === id) : null;
  if(!trvCanManage(old ? 'edit' : 'create')){ showToast('You do not have permission to do this.'); return; }
  const first = transportRoutes[0];
  trvEdit = old ? JSON.parse(JSON.stringify(old)) : { id: '', routeId: first ? first.id : '', name: '', direction: 'Pickup', startTime: '07:00', durationMin: 60, stopIds: [], active: true };
  trvEditHtml();
}
function trvSyncEdit(){
  const g = (i) => document.getElementById(i);
  if(!g('tvName')) return;
  trvEdit.name = g('tvName').value; trvEdit.direction = g('tvDir').value; trvEdit.startTime = g('tvStart').value; trvEdit.durationMin = Number(g('tvDur').value);
  if(g('tvRoute')) trvEdit.routeId = g('tvRoute').value;
  trvEdit.driverName = g('tvDriver').value.trim(); trvEdit.attendantName = g('tvAtt').value.trim();
}
function trvEditHtml(){
  const route = trvRoute(trvEdit.routeId), isNew = !trvEdit.id;
  const unused = route ? (route.stops || []).filter(s => !trvEdit.stopIds.includes(s.id)) : [];
  ivpOpenModal(`
    <h4>${isNew ? 'Add a trip' : 'Edit trip'}</h4>
    <div class="f-field" style="margin-bottom:8px;"><label>Bus</label><select id="tvRoute" ${isNew ? '' : 'disabled'} onchange="trvSyncEdit();trvEdit.stopIds=[];trvEditHtml()">${transportRoutes.map(r => `<option value="${r.id}" ${r.id === trvEdit.routeId ? 'selected' : ''}>${trvEsc(r.name)}</option>`).join('')}</select></div>
    <div class="f-field" style="margin-bottom:8px;"><label>Trip name</label><input type="text" id="tvName" maxlength="60" value="${trvEsc(trvEdit.name)}" placeholder="e.g. Morning Trip 1"></div>
    <div style="display:flex;gap:8px;margin-bottom:8px;">
      <div class="f-field" style="flex:1;"><label>Direction</label><select id="tvDir">${TRIP_DIRECTIONS.map(d => `<option ${d === trvEdit.direction ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
      <div class="f-field" style="flex:1;"><label>Starts at</label><input type="time" id="tvStart" value="${trvEsc(trvEdit.startTime)}"></div>
      <div class="f-field" style="flex:1;"><label>Takes (minutes)</label><input type="number" id="tvDur" min="10" max="240" value="${trvEsc(trvEdit.durationMin)}"></div>
    </div>
    <div style="display:flex;gap:8px;margin-bottom:8px;">
      <div class="f-field" style="flex:1;"><label>Driver for this trip (optional)</label><input type="text" id="tvDriver" maxlength="60" value="${trvEsc(trvEdit.driverName || '')}" placeholder="${trvEsc(route && route.driverName || '')}"></div>
      <div class="f-field" style="flex:1;"><label>Attendant (optional)</label><input type="text" id="tvAtt" maxlength="60" value="${trvEsc(trvEdit.attendantName || '')}"></div>
    </div>
    <label style="font-size:.8rem;font-weight:600;">Stops in the order the bus visits them</label>
    <ol style="margin:6px 0 8px 18px;padding:0;">${trvEdit.stopIds.map((id, i) => `<li style="margin:4px 0;">${trvEsc(trvStopName(route, id))}
      <button type="button" class="btn btn-ghost btn-sm" ${i ? '' : 'disabled'} onclick="trvMoveStop(${i},-1)">▲</button><button type="button" class="btn btn-ghost btn-sm" ${i < trvEdit.stopIds.length - 1 ? '' : 'disabled'} onclick="trvMoveStop(${i},1)">▼</button><button type="button" class="btn btn-ghost btn-sm" onclick="trvDropStop(${i})">Remove</button></li>`).join('') || '<li style="list-style:none;margin-left:-18px;font-size:.82rem;">No stops yet.</li>'}</ol>
    ${unused.length ? `<div style="display:flex;gap:6px;margin-bottom:12px;"><select id="tvAddStop" style="flex:1;">${unused.map(s => `<option value="${s.id}">${trvEsc(s.name)}</option>`).join('')}</select><button type="button" class="btn btn-ghost btn-sm" onclick="trvAddStop()">Add stop</button></div>` : ''}
    <div style="display:flex;gap:8px;justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="trvSaveTrip()">Save trip</button></div>`);
}
function trvAddStop(){ trvSyncEdit(); const v = document.getElementById('tvAddStop').value; if(v) trvEdit.stopIds.push(v); trvEditHtml(); }
function trvDropStop(i){
  trvSyncEdit(); const sid = trvEdit.stopIds[i];
  if(trvEdit.id && trvRiders.some(r => r.tripId === trvEdit.id && r.stopId === sid)){ showToast('Riders board at this stop. Move them first.'); return trvEditHtml(); }
  trvEdit.stopIds.splice(i, 1); trvEditHtml();
}
function trvMoveStop(i, d){ trvSyncEdit(); const a = trvEdit.stopIds, j = i + d; if(j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; trvEditHtml(); }
async function trvSaveTrip(){
  trvSyncEdit();
  const t = JSON.parse(JSON.stringify(trvEdit)); t.name = String(t.name).trim();
  if(!t.driverName) delete t.driverName; if(!t.attendantName) delete t.attendantName;
  const next = t.id ? trvTrips.map(x => x.id === t.id ? { ...x, ...t } : x) : trvTrips.concat([{ ...t, id: 'trip_' + Date.now(), createdBy: currentUser.name, createdAt: new Date().toISOString() }]);
  const err = checkTripsData(next, transportRoutes, trvRiders);
  if(err){ showToast(err); return; }
  const prev = trvTrips; trvTrips = next;
  if(!await trvSave(TRANSPORT_TRIPS_KEY, trvTrips, 'The trip')){ trvTrips = prev; return; }
  ivpCloseModal(); renderTransportBody(); showToast('Trip saved.', 'burst');
}
async function trvToggleTrip(id){
  const t = trvTrips.find(x => x.id === id); if(!t || !trvCanManage('edit')) return;
  const next = trvTrips.map(x => x.id === id ? { ...x, active: x.active === false } : x);
  const err = checkTripsData(next, transportRoutes, trvRiders);
  if(err){ showToast(err); return; }
  const prev = trvTrips; trvTrips = next;
  if(!await trvSave(TRANSPORT_TRIPS_KEY, trvTrips, 'The trip')){ trvTrips = prev; return; }
  renderTransportBody();
}
async function trvDeleteTrip(id){
  const t = trvTrips.find(x => x.id === id); if(!t || !trvCanManage('delete')) return;
  if(trvCount(id)){ showToast('This trip still has ' + trvCount(id) + ' riders. Move them first.'); return; }
  if(!await showConfirmDialog('Delete trip "' + t.name + '"?')) return;
  const prev = trvTrips; trvTrips = trvTrips.filter(x => x.id !== id);
  if(!await trvSave(TRANSPORT_TRIPS_KEY, trvTrips, 'The trip')){ trvTrips = prev; return; }
  renderTransportBody();
}
// Admin only (the server enforces it): allow more riders than seats, with a reason.
function trvOpenOver(id){
  const t = trvTrips.find(x => x.id === id), route = t && trvRoute(t.routeId); if(!t) return;
  ivpOpenModal(`<h4>Approve extra riders</h4><p style="font-size:.82rem;margin:4px 0 10px;">${trvEsc(t.name)}: ${tripSeats(route) || 'no'} seats, ${trvCount(id)} riders now. Standing or shared seats are a safety risk; write why this is needed.</p>
    <input type="hidden" id="ovTrip" value="${id}">
    <div class="f-field" style="margin-bottom:8px;"><label>Most riders allowed on this trip</label><input type="number" id="ovLimit" min="1" value="${Math.max(trvCount(id), tripSeats(route))}"></div>
    <div class="f-field" style="margin-bottom:12px;"><label>Reason</label><input type="text" id="ovReason" maxlength="150" value="${trvEsc((t.overCapacity || {}).reason || '')}"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button>${t.overCapacity ? '<button class="btn btn-ghost btn-sm" onclick="trvSaveOver(true)">Remove approval</button>' : ''}<button class="btn btn-primary btn-sm" onclick="trvSaveOver()">Approve</button></div>`);
}
async function trvSaveOver(remove){
  const id = document.getElementById('ovTrip').value, limit = Number(document.getElementById('ovLimit').value), reason = document.getElementById('ovReason').value.trim();
  if(!remove && (!(limit > 0) || !reason)){ showToast('Enter the limit and the reason.'); return; }
  const next = trvTrips.map(x => { if(x.id !== id) return x; const c = { ...x }; if(remove) delete c.overCapacity; else c.overCapacity = { limit, reason, by: currentUser.name, at: new Date().toISOString() }; return c; });
  const prev = trvTrips; trvTrips = next;
  if(!await trvSave(TRANSPORT_TRIPS_KEY, trvTrips, 'The approval')){ trvTrips = prev; return; }
  ivpCloseModal(); renderTransportBody();
}

/* ---------- Riders view ---------- */
function trvOpenRiders(id){ trvRiderTripId = id; trvView = 'riders'; trvRiderQ = ''; renderTransportBody(); }
function trvRidersHtml(){
  const live = trvSortedTrips().filter(t => t.active !== false);
  if(!live.length) return `<section class="sf-card">${trxEmpty('No live trips yet', 'Add a trip first, then put students on it.')}</section>`;
  if(!live.some(t => t.id === trvRiderTripId)) trvRiderTripId = live[0].id;
  const t = trvTrips.find(x => x.id === trvRiderTripId), route = trvRoute(t.routeId), allowed = tripAllowedRiders(t, route);
  const mine = trvRiders.filter(r => r.tripId === t.id);
  const canRide = trvCanRide();
  const eligible = students.filter(s => isActive(s) && s.needsTransport === 'Yes' && s.transportRouteId === t.routeId
    && !trvRiders.some(r => r.studentId === s.id && (trvTrips.find(x => x.id === r.tripId) || {}).direction === t.direction));
  const q = trvRiderQ.trim().toLowerCase();
  const shown = eligible.filter(s => !q || (`${s.firstName} ${s.lastName} ${s.admissionNo || ''}`).toLowerCase().includes(q)).slice(0, 40);
  const byStop = (t.stopIds || []).map(sid => ({ sid, list: mine.filter(r => r.stopId === sid) }));
  return `<section class="sf-card">
    <div class="f-field" style="max-width:420px;margin-bottom:10px;"><label>Trip</label><select onchange="trvRiderTripId=this.value;trvRiderQ='';trvPaint()">${live.map(x => `<option value="${x.id}" ${x.id === t.id ? 'selected' : ''}>${trvEsc((trvRoute(x.routeId) || {}).name)}: ${trvEsc(x.name)} (${x.direction}, ${trvTimeRange(x)})</option>`).join('')}</select></div>
    <p style="font-size:.85rem;"><b>${mine.length}</b>${allowed ? ' of ' + allowed + ' seats' : ' riders (no seat limit set for this bus)'}${canRide && eligible.length ? ` · ${sfBtn('soft', '', 'Fill from fee stops (' + eligible.filter(s => (t.stopIds || []).includes(s.transportStopId)).length + ')', `trvAutoFill('${t.id}')`)}` : ''}</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;">
      <div><h4 style="margin:0 0 6px;">On this trip, in stop order</h4>
        ${byStop.map((g, i) => `<div style="margin-bottom:8px;"><b>${i + 1}. ${trvEsc(trvStopName(route, g.sid))}</b> <small>(${g.list.length})</small>
          ${g.list.map(r => { const s = trvStudent(r.studentId); return `<div style="display:flex;justify-content:space-between;font-size:.85rem;padding:2px 0 2px 14px;"><span>${s ? trxName(s) : 'Unknown'}${s && s.className ? ' <small>' + trvEsc(s.className + (s.section ? '-' + s.section : '')) + '</small>' : ''}</span>${canRide ? `<a style="cursor:pointer;color:var(--danger,#b00);" onclick="trvRemoveRider('${r.id}')">remove</a>` : ''}</div>`; }).join('')}</div>`).join('')}
      </div>
      <div><h4 style="margin:0 0 6px;">Add students (${t.direction})</h4>
        ${canRide ? `<input class="input" type="search" placeholder="Search name or admission number" value="${trvEsc(trvRiderQ)}" oninput="trvRiderQ=this.value;trvPaintRiderList()">
        <div id="trvRiderList">${trvEligibleHtml(t, shown, eligible.length)}</div>` : '<p class="trx-hint">You can view this page but not change riders.</p>'}
      </div></div></section>`;
}
function trvEligibleHtml(t, shown, total){
  if(!total) return '<p class="trx-hint">Every student on this bus already has a ' + t.direction + ' trip.</p>';
  const stops = (t.stopIds || []).map(sid => ({ sid, name: trvStopName(trvRoute(t.routeId), sid) }));
  return shown.map(s => `<div style="display:flex;gap:6px;align-items:center;padding:4px 0;font-size:.85rem;border-bottom:1px solid var(--line,#eee);">
      <span style="flex:1;">${trxName(s)} <small>${trvEsc(s.className || '')}${s.section ? '-' + trvEsc(s.section) : ''}</small></span>
      <select id="rs_${s.id}">${stops.map(x => `<option value="${x.sid}" ${x.sid === s.transportStopId ? 'selected' : ''}>${trvEsc(x.name)}</option>`).join('')}</select>
      <button type="button" class="btn btn-primary btn-sm" onclick="trvAddRider('${s.id}')">Add</button></div>`).join('') + (total > shown.length ? `<p class="trx-hint">${total - shown.length} more. Type a name to narrow the list.</p>` : '');
}
function trvPaintRiderList(){
  const t = trvTrips.find(x => x.id === trvRiderTripId); if(!t) return;
  const eligible = students.filter(s => isActive(s) && s.needsTransport === 'Yes' && s.transportRouteId === t.routeId && !trvRiders.some(r => r.studentId === s.id && (trvTrips.find(x => x.id === r.tripId) || {}).direction === t.direction));
  const q = trvRiderQ.trim().toLowerCase();
  const shown = eligible.filter(s => !q || (`${s.firstName} ${s.lastName} ${s.admissionNo || ''}`).toLowerCase().includes(q)).slice(0, 40);
  const box = document.getElementById('trvRiderList'); if(box) box.innerHTML = trvEligibleHtml(t, shown, eligible.length);
}
async function trvPutRiders(newOnes){
  const next = trvRiders.concat(newOnes);
  const err = checkRidersData(next, trvTrips, transportRoutes);
  if(err){ showToast(err); return false; }
  const prev = trvRiders; trvRiders = next;
  if(!await trvSave(TRANSPORT_TRIP_RIDERS_KEY, trvRiders, 'The riders')){ trvRiders = prev; return false; }
  return true;
}
const trvNewRider = (studentId, tripId, stopId, i) => ({ id: 'tr_' + Date.now() + '_' + (i || 0) + '_' + studentId.slice(-4), studentId, tripId, stopId, addedBy: currentUser.name, addedAt: new Date().toISOString() });
async function trvAddRider(studentId){
  if(!trvCanRide()){ showToast('You do not have permission to do this.'); return; }
  const stopId = document.getElementById('rs_' + studentId).value;
  if(await trvPutRiders([trvNewRider(studentId, trvRiderTripId, stopId)])) renderTransportBody();
}
async function trvAutoFill(tripId){
  const t = trvTrips.find(x => x.id === tripId), route = trvRoute(t.routeId); if(!t || !trvCanRide()) return;
  const allowed = tripAllowedRiders(t, route); let room = allowed ? allowed - trvCount(tripId) : Infinity;
  const cand = students.filter(s => isActive(s) && s.needsTransport === 'Yes' && s.transportRouteId === t.routeId && (t.stopIds || []).includes(s.transportStopId)
    && !trvRiders.some(r => r.studentId === s.id && (trvTrips.find(x => x.id === r.tripId) || {}).direction === t.direction));
  const take = cand.slice(0, Math.max(0, room));
  if(!take.length){ showToast(cand.length ? 'The trip is full. Nobody was added.' : 'Nobody to add.'); return; }
  if(!await showConfirmDialog('Put ' + take.length + ' student(s) on "' + t.name + '" at their fee stop?' + (cand.length > take.length ? ' ' + (cand.length - take.length) + ' will not fit.' : ''))) return;
  if(await trvPutRiders(take.map((s, i) => trvNewRider(s.id, tripId, s.transportStopId, i)))){ renderTransportBody(); showToast(take.length + ' student(s) added.', 'burst'); }
}
async function trvRemoveRider(id){
  if(!trvCanRide()) return;
  const prev = trvRiders; trvRiders = trvRiders.filter(r => r.id !== id);
  if(!await trvSave(TRANSPORT_TRIP_RIDERS_KEY, trvRiders, 'The change')){ trvRiders = prev; return; }
  renderTransportBody();
}

/* ---------- Checks view ---------- */
function trvChecksHtml(){
  const issues = trvReadiness();
  if(!issues.length) return `<section class="sf-card">${trxEmpty('All clear', 'Every student on transport has a Pickup and a Drop trip, no trip is over its seats, and every bus has trips, a driver and seats.')}</section>`;
  const tone = { bad: '#b00020', warn: '#b26a00', info: '#555' };
  return issues.map(i => `<section class="sf-card" style="margin-bottom:10px;border-left:4px solid ${tone[i.tone]};"><details ${i.tone === 'bad' ? 'open' : ''}><summary style="cursor:pointer;"><b>${trvEsc(i.label)}</b> <small>(${i.items.length})</small></summary>
    <ul style="margin:8px 0 0 18px;font-size:.85rem;">${i.items.slice(0, 200).map(x => `<li>${trvEsc(x.text)}</li>`).join('')}${i.items.length > 200 ? `<li>and ${i.items.length - 200} more</li>` : ''}</ul></details></section>`).join('');
}

/* ---------- Driver list (print) ---------- */
function trvPrintManifest(tripId){
  const t = trvTrips.find(x => x.id === tripId); if(!t) return;
  const route = trvRoute(t.routeId) || {}, school = (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) ? schoolInfo.name : 'School';
  const mine = trvRiders.filter(r => r.tripId === tripId);
  const rows = (t.stopIds || []).map((sid, i) => {
    const list = mine.filter(r => r.stopId === sid).map(r => trvStudent(r.studentId)).filter(Boolean);
    return `<tr><td colspan="4" style="background:#eee"><b>${i + 1}. ${trvEsc(trvStopName(route, sid))}</b> (${list.length})</td></tr>` +
      list.map(s => `<tr><td>${trvEsc(`${s.firstName || ''} ${s.lastName || ''}`.trim())}</td><td>${trvEsc((s.className || '') + (s.section ? '-' + s.section : ''))}</td><td>${trvEsc(s.fatherName || '')}</td><td>${trvEsc(s.fatherPhone || s.guardianPhone || '')}</td></tr>`).join('');
  }).join('');
  const w = window.open('', '_blank');
  if(!w){ showToast('Allow pop-ups to print the driver list.'); return; }
  w.document.write(`<html><head><title>${trvEsc(t.name)}</title><style>body{font-family:Arial,sans-serif;padding:24px}h2{margin:0}table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border:1px solid #999;padding:5px 8px;font-size:13px;text-align:left}</style></head><body>
    <h2>${trvEsc(school)}</h2><div><b>${trvEsc(route.name || '')}</b> ${trvEsc(route.busNumber || '')} · ${trvEsc(t.name)} · ${t.direction} · ${trvTimeRange(t)}</div>
    <div>Driver: ${trvEsc(t.driverName || route.driverName || '-')} ${trvEsc(route.driverPhone || '')} · Attendant: ${trvEsc(t.attendantName || '-')} · Riders: ${mine.length}${tripSeats(route) ? ' of ' + tripSeats(route) + ' seats' : ''}</div>
    <table><tr><th>Student</th><th>Class</th><th>Parent</th><th>Phone</th></tr>${rows}</table></body></html>`);
  w.document.close();
  setTimeout(() => { try{ w.print(); }catch(e){} }, 300);
}
