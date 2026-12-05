/* Bus Live Tracking add-on screen (Transport > Live Tracking tab). Only sent to schools that have the add-on.
   Shows every bus (route) with its state, lets the office set up a bus's device ID, copy the parent link, start/stop a trip
   by hand, and set the school's location. */
(function(){
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){ console.log(m); } };
  const api = async (url, opt) => {
    const r = await fetch(url, Object.assign({ credentials: 'include', headers: { 'Content-Type': 'application/json' } }, opt || {}));
    let d = null; try{ d = await r.json(); }catch(e){}
    if(!r.ok) throw new Error((d && d.error) || 'Something went wrong.');
    return d;
  };
  const post = (url, body) => api(url, { method: 'POST', body: JSON.stringify(body || {}) });
  const origin = () => location.origin;
  const when = t => { try{ return t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '—'; }catch(e){ return '—'; } };
  const WHY = { arrived: 'Reached school', quiet: 'Phone/device went quiet', time: 'Maximum time reached', office: 'Stopped by office' };
  const isAdminish = () => !!(window.currentUser && ['Admin', 'Principal'].includes(currentUser.role));
  let host = null, data = null, fresh = null, timer = null;

  const routeName = id => { try{ const r = (window.transportRoutes || transportRoutes || []).find(x => x.id === id); return r ? (r.name + (r.busNumber ? ' · ' + r.busNumber : '')) : id; }catch(e){ return id; } };
  const routes = () => { try{ return transportRoutes || []; }catch(e){ return []; } };

  const pill = (st) => st === 'live' ? '<span class="pill" style="background:rgba(11,107,79,.15);color:#0b6b4f">● On a trip</span>'
    : st === 'arrived' ? '<span class="pill" style="background:rgba(60,110,190,.15);color:#2a5aa0">Reached school</span>'
    : '<span class="pill" style="background:rgba(120,120,120,.15);color:#666">Not running</span>';

  function setupCard(){
    return `<section class="sf-card" style="margin-top:12px"><h4 style="margin:0 0 6px">One-time school settings</h4>
      <p class="trx-hint" style="margin:0 0 10px">Put the school gate's location so the morning trip ends by itself when the bus arrives. Open Google Maps, press and hold on the school gate, and copy the two numbers shown (latitude, longitude).</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
        <label style="font-size:.8rem">Latitude<br><input class="input" id="btLat" style="width:140px" value="${esc(data.settings.schoolLat == null ? '' : data.settings.schoolLat)}" placeholder="15.4800"></label>
        <label style="font-size:.8rem">Longitude<br><input class="input" id="btLng" style="width:140px" value="${esc(data.settings.schoolLng == null ? '' : data.settings.schoolLng)}" placeholder="78.4800"></label>
        <label style="font-size:.8rem">"Arrived" within (metres)<br><input class="input" id="btArr" type="number" style="width:110px" value="${esc(data.settings.arriveM)}"></label>
        <label style="font-size:.8rem">Quiet for (minutes) ends trip<br><input class="input" id="btQuiet" type="number" style="width:110px" value="${esc(data.settings.quietMin)}"></label>
        <label style="font-size:.8rem">Longest trip (minutes)<br><input class="input" id="btMax" type="number" style="width:110px" value="${esc(data.settings.maxMin)}"></label>
        <label style="font-size:.85rem"><input type="checkbox" id="btAuto" ${data.settings.autoStart ? 'checked' : ''}> Start trips by themselves</label>
        <label style="font-size:.85rem;flex-basis:100%"><input type="checkbox" id="btPub" ${data.settings.publicLink ? 'checked' : ''}> Also allow a link that works <b>without login</b> (anyone who has the link can see the bus during a trip). Leave this OFF if only transport parents should see it.</label>
        ${isAdminish() ? '<button class="btn btn-primary" onclick="btSaveSettings()">Save settings</button>' : ''}
      </div></section>`;
  }

  function busCard(r){
    const b = (data.buses || []).find(x => x.routeId === r.id);
    const name = esc(r.name + (r.busNumber ? ' · ' + r.busNumber : ''));
    if(data.demo && data.sim && routes()[0] && routes()[0].id === r.id){
      return `<article class="sf-card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><div><b>${name}</b> <span class="pill" style="background:rgba(11,107,79,.15);color:#0b6b4f">● On the way</span> <span class="pill" style="background:rgba(154,106,16,.18);color:#9a6a10">DEMO · simulated</span>
        <div class="trx-hint">${r.driverName ? 'Driver ' + esc(r.driverName) + ' · ' : ''}Pretend bus for this showcase. A real school's bus shows the driver phone's real position here.</div></div>
        <button class="btn btn-primary" onclick="btDemoMap()">See live map</button></div></article>`;
    }
    if(!b){
      return `<article class="sf-card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><div><b>${name}</b><div class="trx-hint">${r.driverName ? 'Driver ' + esc(r.driverName) : 'No driver set'} · tracking not set up</div></div>
        ${isAdminish() ? `<button class="btn btn-primary" onclick="btSetup('${esc(r.id)}')">Set up tracking</button>` : ''}</div></article>`;
    }
    const link = origin() + '/track/' + b.shareCode;
    return `<article class="sf-card" style="margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><div><b>${name}</b> ${pill(b.state)}
        <div class="trx-hint">${r.driverName ? 'Driver ' + esc(r.driverName) + ' · ' : ''}Device ID ends …${esc(b.tokenHint || '')} · last signal ${b.lastAt ? when(b.lastAt) : 'never'}${b.state === 'live' && b.distanceM != null ? ' · ' + (b.distanceM < 1000 ? b.distanceM + ' m' : (b.distanceM / 1000).toFixed(1) + ' km') + ' from school' : ''}</div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${b.trip ? `<button class="btn" onclick="btTrip('${esc(r.id)}','stop')">Stop trip</button>` : `<button class="btn" onclick="btTrip('${esc(r.id)}','start','morning')">Start morning</button><button class="btn" onclick="btTrip('${esc(r.id)}','start','evening')">Start evening</button>`}
          ${b.state === 'live' ? `<a class="btn" target="_blank" rel="noopener" href="${esc(link)}">See on map</a>` : ''}
        </div></div>
      <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">${data.settings.publicLink ? `<input class="input" readonly value="${esc(link)}" style="flex:1;min-width:220px;font-size:.8rem" onclick="this.select()"><button class="btn" onclick="btCopy('${esc(link)}')">Copy link (no login)</button>` : `<span class="trx-hint" style="flex:1">Parents of students on this route see this bus inside their own login. Nobody else can.</span>`}
        ${isAdminish() ? `<button class="btn" onclick="btSetup('${esc(r.id)}')" title="Makes a new device ID. The old one stops working.">New device ID</button>` : ''}</div>
    </article>`;
  }

  function historyCard(){
    const t = data.trips || [];
    if(!t.length) return '';
    return `<section class="sf-card" style="margin-top:12px"><h4 style="margin:0 0 6px">Recent trips</h4><div class="table-wrap"><table class="iv-table"><thead><tr><th>Bus</th><th>Trip</th><th>Started</th><th>Ended</th><th>How it ended</th></tr></thead><tbody>${t.map(x => `<tr><td>${esc(routeName(x.routeId))}</td><td>${x.kind === 'evening' ? 'Evening' : 'Morning'}${x.byHand ? ' (by hand)' : ''}</td><td>${when(x.startedAt)}</td><td>${when(x.endedAt)}</td><td>${esc(WHY[x.why] || x.why || '')}</td></tr>`).join('')}</tbody></table></div><p class="trx-hint">Only start and end times are kept. The bus's route is never saved.</p></section>`;
  }

  async function paint(){
    if(!host) return;
    try{ data = await api('/api/bustrack/overview'); }
    catch(e){ host.innerHTML = `<section class="sf-card"><b>Live Tracking is not available.</b><p class="trx-hint">${esc(e.message)}</p></section>`; return; }
    const list = routes();
    host.innerHTML = `<section class="sf-card"><h4 style="margin:0 0 4px">📡 Bus Live Tracking</h4>
      <p class="trx-hint" style="margin:0">Parents see the bus only while its trip is running, and only if their child is on that route (Transport = Yes in the student's record). They open it from their own app login — no link to share. Set up a bus and put its Device ID in the driver's tracking app.</p></section>
      <div style="margin-top:12px">${list.length ? list.map(busCard).join('') : '<section class="sf-card"><b>No routes yet.</b><p class="trx-hint">Create a route in the Routes tab first. Each route is one bus.</p></section>'}</div>
      ${setupCard()}${historyCard()}`;
  }

  window.btSetup = async function(routeId){
    try{
      const r = routes().find(x => x.id === routeId);
      const d = await post('/api/bustrack/bus', { routeId, label: r ? (r.name + (r.busNumber ? ' · ' + r.busNumber : '')) : '' });
      const link = origin() + '/track/' + d.shareCode;
      fresh = { routeId, deviceId: d.deviceId, server: origin() + '/api/bustrack/ingest', link };
      await paint(); showSetup();
    }catch(e){ toast(e.message); }
  };
  function showSetup(){
    if(!fresh) return;
    const f = fresh; const old = document.getElementById('btSetupModal'); if(old) old.remove();
    const m = document.createElement('div'); m.id = 'btSetupModal';
    m.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px';
    m.innerHTML = `<div style="background:var(--card,#fff);color:var(--ink,#222);max-width:560px;width:100%;max-height:90vh;overflow:auto;border-radius:12px;padding:18px">
      <h3 style="margin:0 0 6px">Set up the driver's phone — ${esc(routeName(f.routeId))}</h3>
      <p class="trx-hint">This Device ID is shown <b>only now</b>. Write it down or copy it. If you lose it, make a new one.</p>
      <ol style="padding-left:18px;line-height:1.6">
        <li>On the driver's phone, install the free app <b>Traccar Client</b> (Play Store or App Store).</li>
        <li>Open it. Type this in <b>Device identifier</b>:<br><input class="input" readonly style="width:100%" value="${esc(f.deviceId)}" onclick="this.select()"></li>
        <li>In <b>Server URL</b> type:<br><input class="input" readonly style="width:100%" value="${esc(f.server)}" onclick="this.select()"></li>
        <li>Set <b>Frequency</b> to 15 seconds. Allow location <b>"Allow all the time"</b>. Turn battery saving <b>off</b> for the app.</li>
        <li>Each morning and afternoon the driver switches <b>Service status</b> ON when the trip starts and OFF when it ends. The ERP starts and ends the trip by itself.</li>
        <li>Nothing to send to parents. Parents of students on this route will see a <b>Track my bus</b> card in their own app login.</li>
      </ol>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" onclick="btCopy('${esc(f.deviceId)}')">Copy Device ID</button><button class="btn btn-primary" onclick="document.getElementById('btSetupModal').remove()">Done</button></div></div>`;
    document.body.appendChild(m);
  }
  window.btDemoMap = function(){ if(data && data.sim){ mine = { at: Date.now() + 3600000, items: [Object.assign({ child: '', key: 'bus' }, data.sim)] }; } window.btOpenMap(); };
  window.btCopy = async function(t){ try{ await navigator.clipboard.writeText(t); toast('Copied.'); }catch(e){ toast('Press and hold the text to copy it.'); } };
  window.btTrip = async function(routeId, action, kind){
    try{ await post('/api/bustrack/trip', { routeId, action, kind }); toast(action === 'stop' ? 'Trip stopped.' : 'Trip started.'); await paint(); }catch(e){ toast(e.message); }
  };
  window.btSaveSettings = async function(){
    const v = id => document.getElementById(id).value;
    try{ await post('/api/bustrack/settings', { schoolLat: v('btLat'), schoolLng: v('btLng'), arriveM: v('btArr'), quietMin: v('btQuiet'), maxMin: v('btMax'), autoStart: document.getElementById('btAuto').checked, publicLink: document.getElementById('btPub').checked }); toast('Saved.'); await paint(); }catch(e){ toast(e.message); }
  };

  window.btRender = function(body){
    host = body;
    host.innerHTML = '<div class="sf-card">Loading…</div>';
    paint();
    clearInterval(timer); timer = setInterval(() => { if(host && document.body.contains(host) && document.getElementById('trtab-live') && document.getElementById('trtab-live').classList.contains('active')) paint(); else { clearInterval(timer); } }, 15000);
  };

  /* ---------- Parent / student side: "Track my bus" card (only for a child who has opted for transport) ---------- */
  const isFamily = () => { try{ return !!(currentUser && (currentUser.role === 'Parent' || currentUser.role === 'Student')); }catch(e){ return false; } };
  let mine = { at: 0, items: [] }, pmodal = null, pmap = null, pbus = null, pschool = null, pfit = false, ptimer = null;
  async function loadMine(force){
    if(!force && Date.now() - mine.at < 45000) return mine.items;
    try{ const d = await api('/api/bustrack/mine'); mine = { at: Date.now(), items: d.items || [] }; }catch(e){ mine = { at: Date.now(), items: [] }; }
    return mine.items;
  }
  const ago = iso => { const x = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000)); return x < 60 ? x + ' sec ago' : Math.round(x / 60) + ' min ago'; };
  function cardHtml(items){
    const live = items.filter(i => i.state === 'live');
    const head = live.length ? '<span class="pill" style="background:rgba(11,107,79,.15);color:#0b6b4f">● On the way</span>' : '<span class="pill" style="background:rgba(120,120,120,.15);color:#666">Not running now</span>';
    const names = Array.from(new Set(items.map(i => i.child).filter(Boolean))).join(', ');
    return `<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap"><div><div style="font-weight:700">🚌 Track my bus</div><div style="font-size:.82rem;opacity:.75">${esc(names)} ${head}${items.some(i => i.simulated) ? ' <span class="pill" style="background:rgba(154,106,16,.18);color:#9a6a10">DEMO</span>' : ''}</div></div><button class="btn btn-primary" onclick="btOpenMap()">${live.length ? 'See live map' : 'Open'}</button></div>`;
  }
  async function placeCard(){
    if(!isFamily()) { const o = document.getElementById('btHomeCard'); if(o) o.remove(); return; }
    const w = document.querySelector('#myProfileBody .sh-wrap');
    if(!w) return;
    const items = await loadMine(false);
    let c = document.getElementById('btHomeCard');
    if(!items.length){ if(c) c.remove(); return; }
    if(!c){ c = document.createElement('section'); c.id = 'btHomeCard'; c.className = 'sh-card'; c.style.cssText = 'margin:10px 0;padding:12px 14px'; }
    c.innerHTML = cardHtml(items);
    if(c.parentNode !== w) w.insertBefore(c, w.firstChild);
  }
  function loadLeaflet(){
    return new Promise((ok, no) => {
      if(window.L) return ok();
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l);
      const sc = document.createElement('script'); sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; sc.onload = () => ok(); sc.onerror = () => no(new Error('map')); document.head.appendChild(sc);
    });
  }
  async function refreshMap(){
    let items;
    if(!isFamily() && data && data.demo){ try{ data = await api('/api/bustrack/overview'); items = [Object.assign({ child: '', key: 'bus' }, data.sim)]; }catch(e){ items = []; } } else items = await loadMine(true);
    const box = document.getElementById('btPMsg'); if(!box || !pmodal) return;
    const live = items.find(i => i.state === 'live');
    const mapEl = document.getElementById('btPMap');
    if(!live){
      mapEl.style.display = 'none'; pfit = false; if(pmap){ pmap.remove(); pmap = null; pbus = null; pschool = null; }
      const arrived = items.find(i => i.state === 'arrived');
      box.innerHTML = arrived ? '<b>The bus has reached school.</b><br>Tracking has ended for this trip.' : '<b>The bus is not running a trip right now.</b><br>You can see it here only while a trip is running. Please check again at pickup or drop time.';
      return;
    }
    const bits = []; if(live.distanceM != null) bits.push(live.distanceM < 1000 ? live.distanceM + ' m from school' : (live.distanceM / 1000).toFixed(1) + ' km from school'); if(live.kmh != null) bits.push(live.kmh + ' km/h');
    box.innerHTML = (live.simulated ? '<div style="margin-bottom:6px"><span class="pill" style="background:rgba(154,106,16,.18);color:#9a6a10">DEMO · simulated bus, not real tracking</span></div>' : '') + '<b>' + (live.kind === 'morning' ? 'Morning pickup' : 'Evening drop') + '</b> · updated ' + ago(live.at) + (bits.length ? '<br>' + bits.join(' · ') : '');
    try{ await loadLeaflet(); }catch(e){ box.innerHTML += '<br>The map could not load. Please check your internet.'; return; }
    mapEl.style.display = 'block';
    if(!pmap){ pmap = L.map('btPMap').setView([live.lat, live.lng], 15); L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(pmap); }
    const ll = [live.lat, live.lng];
    if(!pbus) pbus = L.marker(ll).addTo(pmap).bindTooltip(live.simulated ? 'Demo bus' : 'Bus', { permanent: true, direction: 'top' }); else pbus.setLatLng(ll);
    if(live.school && !pschool) pschool = L.circleMarker([live.school.lat, live.school.lng], { radius: 8, color: '#0b6b4f', fillOpacity: .8 }).addTo(pmap).bindTooltip('School', { permanent: true, direction: 'bottom' });
    if(!pfit){ pfit = true; const pts = [ll]; if(live.school) pts.push([live.school.lat, live.school.lng]); pmap.fitBounds(pts, { padding: [40, 40], maxZoom: 16 }); }
    setTimeout(() => { try{ pmap.invalidateSize(); }catch(e){} }, 200);
  }
  window.btOpenMap = function(){
    if(pmodal) return;
    pmodal = document.createElement('div'); pmodal.style.cssText = 'position:fixed;inset:0;background:var(--bg,#fff);color:var(--ink,#222);z-index:9999;display:flex;flex-direction:column';
    pmodal.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid rgba(128,128,128,.3)"><b>🚌 My child\'s bus</b><button class="btn" onclick="btCloseMap()">Close</button></div><div id="btPMap" style="flex:1;min-height:300px;display:none"></div><div id="btPMsg" style="padding:16px;text-align:center">Loading…</div><div style="padding:8px 16px;font-size:.75rem;opacity:.65;text-align:center">Shown only while the trip is running. Nothing is saved after the trip.</div>';
    document.body.appendChild(pmodal); pfit = false; refreshMap(); ptimer = setInterval(refreshMap, 10000);
  };
  window.btCloseMap = function(){ clearInterval(ptimer); if(pmap){ pmap.remove(); pmap = null; pbus = null; pschool = null; } if(pmodal){ pmodal.remove(); pmodal = null; } };
  setInterval(() => { try{ placeCard(); }catch(e){} }, 3000);

  /* Add the "Live Tracking" tab to the Transport screen. */
  function install(){
    const bar = document.querySelector('#view-transport .mf-tabs');
    if(!bar || document.getElementById('trtab-live')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mf-tab'; b.id = 'trtab-live'; b.textContent = '📡 Live Tracking';
    b.onclick = function(){ window.switchTransportTab('live'); };
    bar.appendChild(b);
    const origSwitch = window.switchTransportTab;
    window.switchTransportTab = function(tab){
      if(tab !== 'live'){ b.classList.remove('active'); clearInterval(timer); return origSwitch.apply(this, arguments); }
      try{ transportTab = 'live'; }catch(e){}
      ['routes', 'assign', 'roster', 'buspass'].forEach(t => { const x = document.getElementById('trtab-' + t); if(x) x.classList.remove('active'); });
      b.classList.add('active');
      const body = document.getElementById('transportBody'); if(body) window.btRender(body);
    };
    const origRender = window.renderTransportBody;
    window.renderTransportBody = function(){
      try{ if(transportTab === 'live'){ const body = document.getElementById('transportBody'); if(body) return window.btRender(body); } }catch(e){}
      return origRender.apply(this, arguments);
    };
    const origInit = window.initTransportView;
    window.initTransportView = function(){
      const r = origInit.apply(this, arguments);
      const ok = window.getTransportTabAccess ? !!getTransportTabAccess(currentUser.role, 'transport_routes') : true;
      b.style.display = ok ? '' : 'none';
      return r;
    };
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
