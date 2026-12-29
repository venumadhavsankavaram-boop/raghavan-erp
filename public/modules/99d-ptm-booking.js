/* Parent-teacher meeting (PTM) booking.
   Parent / Student login: a "PTM" tab in the Child's Portal (shown only when the Admin has switched PTM booking ON and a meeting is open):
   pick a free time with the class teacher; cancel until a few hours before. One slot per child per meeting.
   Staff: a "PTM" tab in the Inbox. Admin has the ON/OFF switch and sets up meetings (day, time window, slot length, classes) and opens them -
   the parents are told once, when a meeting first opens. A class teacher sees and marks (came / did not come) their own class.
   Every rule (one slot per child, no double booking, cancel window, who may see what) is enforced by the server in ptm-rules.js;
   this file only draws. Nothing here touches attendance, marks or fees. */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };
  const dmy = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
  const todayISO = () => { try{ return typeof localISODate === 'function' ? localISODate() : new Date().toISOString().slice(0, 10); }catch(e){ return new Date().toISOString().slice(0, 10); } };
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  const PILL = {
    Draft: 'background:rgba(0,0,0,.08);color:#555', Open: 'background:rgba(19,145,127,.15);color:var(--teal,#13917f)', Closed: 'background:rgba(209,16,115,.15);color:var(--magenta,#d11073)',
    Booked: 'background:rgba(242,166,90,.2);color:#9a5b00', Attended: 'background:rgba(19,145,127,.15);color:var(--teal,#13917f)', Missed: 'background:rgba(209,16,115,.15);color:var(--magenta,#d11073)', Cancelled: 'background:rgba(0,0,0,.08);color:#555',
  };

  /* ============ Parent / Student side ============ */
  const S = { data: null, busy: false };
  async function loadMine(){ try{ S.data = await api('GET', '/api/ptm'); }catch(e){ S.data = { settings: { enabled: false }, events: [], linked: true, error: e.message }; } }
  function parentTabVisible(){ const d = S.data; return !!(d && d.settings && d.settings.enabled === true && (d.events || []).length); }
  function injectParentTab(){
    if($('mptab-ptm')) return;
    const anchor = $('mptab-certs') || $('mptab-leave') || $('mptab-notices'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'mptab-ptm'; b.textContent = '👪 PTM'; b.style.display = 'none';
    b.onclick = () => switchMyProfileTab('ptm');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function syncParentTab(){ injectParentTab(); const b = $('mptab-ptm'); if(b) b.style.display = parentTabVisible() ? '' : 'none'; }
  function drawParent(){
    const body = $('myProfileBody'); if(!body) return;
    const d = S.data || { events: [] };
    if(d.linked === false){ body.innerHTML = `<div class="empty-state"><b>No student linked to this login yet</b>Ask the school office to link this login to your child.</div>`; return; }
    if(!(d.settings && d.settings.enabled) || !(d.events || []).length){ body.innerHTML = `<div class="empty-state"><b>No parent-teacher meeting is open for booking right now</b>When the school opens one, you will get an alert and can pick a time here.</div>`; return; }
    body.innerHTML = d.events.map(ev => `
      <div class="profile-card" style="margin-bottom:16px">
        <h4 style="margin:0 0 4px">${esc(ev.title)}</h4>
        <p style="margin:0 0 6px;font-size:.88rem"><b>${esc(dmy(ev.eventDate))}</b> · ${esc(ev.startTime)} to ${esc(ev.endTime)}${ev.venue ? ' · ' + esc(ev.venue) : ''}<br>
          Each meeting is ${esc(ev.slotMinutes)} minutes${ev.teacherName ? ' with <b>' + esc(ev.teacherName) + '</b> (class teacher)' : ''}.</p>
        ${ev.note ? `<p style="margin:0 0 8px;font-size:.82rem;opacity:.8;white-space:pre-wrap">${esc(ev.note)}</p>` : ''}
        ${!ev.hasTeacher ? `<p style="color:var(--magenta,#d11073)"><b>No class teacher is assigned to your child's class yet.</b> Please contact the school office.</p>` : ev.myBooking ? `
          <div style="padding:10px 12px;border-radius:10px;background:rgba(19,145,127,.12);margin:8px 0">
            ✅ <b>Your slot: ${esc(ev.myBooking.slotStart)}</b> on ${esc(dmy(ev.eventDate))}
            <button class="btn btn-ghost btn-sm" style="margin-left:10px" data-cancel="${esc(ev.myBooking.id)}">Cancel my slot</button>
            <div style="font-size:.74rem;opacity:.7;margin-top:4px">You can cancel until ${esc(d.settings.cancelHours)} hour${d.settings.cancelHours === 1 ? '' : 's'} before your slot.</div>
          </div>` : `<p style="margin:8px 0 6px;font-size:.84rem">Pick a time (one slot for your child):</p>`}
        ${ev.hasTeacher ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${ev.slots.map(sl => {
          const busy = !sl.free && !sl.mine, dis = busy || sl.past || !!ev.myBooking;
          return `<button class="btn ${sl.mine ? 'btn-primary' : 'btn-ghost'} btn-sm" ${dis && !sl.mine ? 'disabled' : ''} ${sl.mine ? 'disabled' : ''} data-book="${esc(ev.id)}" data-slot="${esc(sl.time)}" style="min-width:74px;${busy ? 'opacity:.4;text-decoration:line-through' : ''}">${esc(sl.time)}${sl.mine ? ' ✓' : ''}</button>`;
        }).join('')}</div>` : ''}
      </div>`).join('');
    body.querySelectorAll('[data-book]').forEach(b => b.onclick = async () => {
      if(S.busy) return;
      let ok = true; try{ ok = await showConfirmDialog('Book ' + b.dataset.slot + ' for the parent-teacher meeting?'); }catch(e){}
      if(!ok) return;
      S.busy = true;
      try{ await api('POST', '/api/ptm/bookings', { eventId: b.dataset.book, slot: b.dataset.slot }); toast('Your slot is booked.'); }catch(e){ toast(e.message); }
      S.busy = false; await loadMine(); syncParentTab(); if(myProfileTab === 'ptm') drawParent();
    });
    body.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
      let ok = true; try{ ok = await showConfirmDialog('Cancel your slot?'); }catch(e){}
      if(!ok) return; b.disabled = true;
      try{ await api('PUT', '/api/ptm/bookings/' + encodeURIComponent(b.dataset.cancel), { cancel: true }); toast('Your slot is cancelled.'); }catch(e){ toast(e.message); }
      await loadMine(); syncParentTab(); if(myProfileTab === 'ptm') drawParent();
    });
  }
  async function showParentTab(){
    const body = $('myProfileBody'); if(!body) return;
    try{ $('myProfileTitle').textContent = currentUser.role === 'Parent' ? "Child's Portal" : 'My Portal'; }catch(e){}
    body.innerHTML = '<div class="empty-state">Loading…</div>';
    await loadMine(); syncParentTab();
    if(myProfileTab === 'ptm') drawParent();
  }
  function wrapParent(){
    if(typeof window.switchMyProfileTab !== 'function' || window.switchMyProfileTab.__ptm) return;
    const sw = window.switchMyProfileTab, rb = window.renderMyProfileBody;
    window.switchMyProfileTab = function(tab){
      injectParentTab();
      const r = sw.apply(this, arguments);
      const b = $('mptab-ptm'); if(b) b.classList.toggle('active', tab === 'ptm');
      return r;
    };
    window.switchMyProfileTab.__ptm = true;
    if(typeof rb === 'function'){
      window.renderMyProfileBody = function(){
        injectParentTab(); syncParentTab();
        if(myProfileTab === 'ptm') return showParentTab();
        const b = $('mptab-ptm'); if(b) b.classList.remove('active');
        return rb.apply(this, arguments);
      };
    }
    // find out once, quietly, whether the tab should show at all
    if(!S.data && typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Parent' || currentUser.role === 'Student')) loadMine().then(syncParentTab);
  }

  /* ============ Staff side (Inbox) ============ */
  const T = { data: null, loaded: false, open: {}, form: false };
  async function loadStaff(){
    try{ T.data = await api('GET', '/api/ptm'); }catch(e){ T.data = { scope: 'none', events: [], bookings: [], error: e.message }; }
    T.loaded = true; syncStaffTab();
  }
  function injectStaffTab(){
    if($('inboxtab-ptm')) return;
    const anchor = $('inboxtab-certs') || $('inboxtab-leave') || $('inboxtab-submissions'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'inboxtab-ptm'; b.style.display = 'none';
    b.onclick = () => switchInboxTab('ptm');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function syncStaffTab(){
    injectStaffTab(); const b = $('inboxtab-ptm'); if(!b) return;
    const d = T.data, ok = d && d.scope && d.scope !== 'none' && (d.settings && d.settings.enabled || d.canSwitch || d.canManage);
    b.style.display = ok ? '' : 'none';
    b.textContent = '👪 PTM Booking';
    if(!ok && typeof inboxTab !== 'undefined' && inboxTab === 'ptm'){ try{ switchInboxTab('concerns'); }catch(e){} }
  }
  const countBy = (list, st) => list.filter(b => b.status === st).length;
  function drawStaff(body){
    const d = T.data || { events: [], bookings: [], scope: 'none' };
    if(!T.loaded){ body.innerHTML = '<div class="empty-state">Loading…</div>'; return; }
    if(d.scope === 'none'){ body.innerHTML = `<div class="empty-state"><b>Not available for your login</b>The Admin can allow it in Roles &amp; Permissions.</div>`; return; }
    const st = d.settings || {}, today = todayISO();
    const classes = (typeof CLASS_LEVELS !== 'undefined' && Array.isArray(CLASS_LEVELS)) ? CLASS_LEVELS : [];
    const sw = d.canSwitch ? `
      <div class="profile-card" style="margin-bottom:14px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="ptmOn" ${st.enabled ? 'checked' : ''}> <b>Parents can book PTM slots</b></label>
        <label style="display:flex;gap:8px;align-items:center">Cancel allowed until <input type="number" id="ptmCh" min="0" max="48" value="${esc(st.cancelHours == null ? 2 : st.cancelHours)}" style="width:64px"> hours before the slot</label>
        <button class="btn btn-ghost btn-sm" id="ptmSave">Save</button>
        <span style="font-size:.76rem;opacity:.7">${st.enabled ? 'ON: parents see the PTM tab while a meeting is open.' : 'OFF: parents see nothing about PTM.'}</span>
      </div>` : '';
    const form = d.canManage ? (T.form ? `
      <div class="profile-card" style="margin-bottom:14px">
        <h4 style="margin:0 0 8px">New meeting day</h4>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          <label style="flex:2;min-width:200px">Name<br><input id="ptmTitle" type="text" maxlength="120" placeholder="PTM - Term 1" style="width:100%"></label>
          <label style="flex:1;min-width:150px">Date<br><input id="ptmDate" type="date" min="${today}" style="width:100%"></label>
          <label style="flex:1;min-width:110px">From<br><input id="ptmFrom" type="time" value="10:00" style="width:100%"></label>
          <label style="flex:1;min-width:110px">To<br><input id="ptmTo" type="time" value="13:00" style="width:100%"></label>
          <label style="flex:1;min-width:110px">Minutes per parent<br><input id="ptmLen" type="number" min="5" max="60" value="10" style="width:100%"></label>
        </div>
        <label style="display:block;margin-top:10px">Place (optional)<br><input id="ptmVenue" type="text" maxlength="120" placeholder="Your child's classroom" style="width:100%"></label>
        <label style="display:block;margin-top:10px">Message to parents (optional)<br><textarea id="ptmNote" rows="2" maxlength="300" style="width:100%" placeholder="e.g. Please bring the progress report."></textarea></label>
        <div style="margin-top:10px"><b style="font-size:.84rem">Classes</b> <span style="font-size:.76rem;opacity:.7">(leave all unticked = every class)</span>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px">${classes.map(c => `<label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="ptmCls" value="${esc(c)}"> ${esc(c)}</label>`).join('')}</div></div>
        <div style="margin-top:12px;display:flex;gap:8px"><button class="btn btn-primary btn-sm" id="ptmCreate">Save meeting</button><button class="btn btn-ghost btn-sm" id="ptmCancelForm">Cancel</button></div>
        <p style="margin:8px 0 0;font-size:.76rem;opacity:.7">The meeting stays hidden from parents until you press <b>Open booking</b>. Every parent meets their child's class teacher.</p>
      </div>` : `<div style="margin-bottom:14px"><button class="btn btn-primary btn-sm" id="ptmNew">+ New meeting day</button></div>`) : '';
    const evHtml = (d.events || []).length ? d.events.map(ev => {
      const bks = (d.bookings || []).filter(b => b.eventId === ev.id), active = bks.filter(b => b.status !== 'Cancelled');
      const slotsPer = (() => { const [a, b2] = [ev.startTime, ev.endTime].map(t => { const m = /^(\d\d):(\d\d)$/.exec(t); return m ? +m[1] * 60 + +m[2] : 0; }); return ev.slotMinutes ? Math.floor((b2 - a) / ev.slotMinutes) : 0; })();
      const expanded = !!T.open[ev.id], canMarkNow = d.canMark && ev.eventDate <= today;
      return `<div class="profile-card" style="margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">
          <div><b>${esc(ev.title)}</b> <span class="pill" style="${PILL[ev.status] || ''}">${esc(ev.status)}</span><br>
            <span style="font-size:.86rem">${esc(dmy(ev.eventDate))} · ${esc(ev.startTime)}–${esc(ev.endTime)} · ${esc(ev.slotMinutes)} min each · ${ev.classes.length ? esc(ev.classes.join(', ')) : 'All classes'}</span><br>
            <span style="font-size:.78rem;opacity:.75">${active.length} booked${slotsPer ? ' (' + slotsPer + ' slots per class)' : ''} · ${countBy(bks, 'Attended')} came · ${countBy(bks, 'Missed')} missed</span></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${d.canManage && ev.status !== 'Open' ? `<button class="btn btn-primary btn-sm" data-ev="open" data-id="${esc(ev.id)}">Open booking</button>` : ''}
            ${d.canManage && ev.status === 'Open' ? `<button class="btn btn-ghost btn-sm" data-ev="close" data-id="${esc(ev.id)}">Close booking</button>` : ''}
            ${d.canManage && !bks.length && ev.status !== 'Open' ? `<button class="btn btn-ghost btn-sm" data-ev="delete" data-id="${esc(ev.id)}">Delete</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-toggle="${esc(ev.id)}">${expanded ? 'Hide' : 'Show'} bookings</button>
          </div>
        </div>
        ${expanded ? (active.length ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Time</th><th>Child</th><th>Class</th><th>Status</th><th></th></tr></thead><tbody>${active.slice().sort((a, b) => (a.className + a.section + a.slotStart).localeCompare(b.className + b.section + b.slotStart)).map(b => `
          <tr><td>${esc(b.slotStart)}</td><td>${esc(b.studentName)}</td><td>${esc(b.className)} ${esc(b.section)}</td><td><span class="pill" style="${PILL[b.status] || ''}">${esc(b.status)}</span>${b.teacherNote ? `<div style="font-size:.72rem;opacity:.7">${esc(b.teacherNote)}</div>` : ''}</td>
          <td>${canMarkNow ? `<input type="text" id="ptmN-${esc(b.id)}" maxlength="300" placeholder="Note (private)" style="width:130px"> <button class="btn btn-ghost btn-sm" data-mark="Attended" data-id="${esc(b.id)}">Came</button> <button class="btn btn-ghost btn-sm" data-mark="Missed" data-id="${esc(b.id)}">Did not come</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-state" style="margin-top:10px"><b>No bookings yet</b></div>`) : ''}
      </div>`;
    }).join('') : `<div class="empty-state"><b>No meetings yet</b>${d.canManage ? 'Create a meeting day, then open booking when you are ready for parents to see it.' : ''}</div>`;
    body.innerHTML = sw + form + `<p style="font-size:.8rem;opacity:.75;margin:0 0 10px">${d.scope === 'class' ? 'Meetings booked with you (your own class).' : 'Every class.'}</p>` + evHtml;
    const save = $('ptmSave');
    if(save) save.onclick = async () => {
      save.disabled = true;
      try{ await api('PUT', '/api/ptm/settings', { enabled: $('ptmOn').checked, cancelHours: Number($('ptmCh').value) }); toast('Saved.'); }catch(e){ toast(e.message); }
      await refresh();
    };
    const nb = $('ptmNew'); if(nb) nb.onclick = () => { T.form = true; drawStaff(body); };
    const cf = $('ptmCancelForm'); if(cf) cf.onclick = () => { T.form = false; drawStaff(body); };
    const cr = $('ptmCreate');
    if(cr) cr.onclick = async () => {
      cr.disabled = true;
      try{
        await api('POST', '/api/ptm/events', { title: $('ptmTitle').value, eventDate: $('ptmDate').value, startTime: $('ptmFrom').value, endTime: $('ptmTo').value, slotMinutes: Number($('ptmLen').value),
          venue: $('ptmVenue').value, note: $('ptmNote').value, classes: [...document.querySelectorAll('.ptmCls:checked')].map(x => x.value) });
        toast('Meeting saved. It is hidden from parents until you open booking.'); T.form = false;
      }catch(e){ toast(e.message); }
      await refresh();
    };
    body.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => { T.open[b.dataset.toggle] = !T.open[b.dataset.toggle]; drawStaff(body); });
    body.querySelectorAll('[data-ev]').forEach(b => b.onclick = async () => {
      const act = b.dataset.ev;
      const msg = act === 'open' ? 'Open booking? Parents of the selected classes will get an alert (only the first time) and can pick a slot.' : act === 'close' ? 'Close booking? Parents can no longer book or see this meeting.' : 'Delete this meeting?';
      let ok = true; try{ ok = await showConfirmDialog(msg); }catch(e){}
      if(!ok) return; b.disabled = true;
      try{ await api('PUT', '/api/ptm/events/' + encodeURIComponent(b.dataset.id), { action: act }); toast(act === 'open' ? 'Booking is open.' : act === 'close' ? 'Booking closed.' : 'Deleted.'); }catch(e){ toast(e.message); }
      await refresh();
    });
    body.querySelectorAll('[data-mark]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try{ await api('PUT', '/api/ptm/bookings/' + encodeURIComponent(b.dataset.id), { decision: b.dataset.mark, note: ($('ptmN-' + b.dataset.id) || {}).value || '' }); toast('Saved.'); }catch(e){ toast(e.message); }
      await refresh();
    });
  }
  async function refresh(){ await loadStaff(); const bb = $('inboxBody'); if(bb && typeof inboxTab !== 'undefined' && inboxTab === 'ptm') drawStaff(bb); }
  function wrapStaff(){
    if(typeof window.switchInboxTab !== 'function' || window.switchInboxTab.__ptm) return;
    const sw = window.switchInboxTab, rb = window.renderInboxBody, init = window.initInboxView;
    window.switchInboxTab = function(tab){
      injectStaffTab();
      const r = sw.apply(this, arguments);
      const b = $('inboxtab-ptm'); if(b) b.classList.toggle('active', tab === 'ptm');
      return r;
    };
    window.switchInboxTab.__ptm = true;
    if(typeof rb === 'function'){
      window.renderInboxBody = function(){
        if(inboxTab === 'ptm'){ const body = $('inboxBody'); if(body) drawStaff(body); return; }
        return rb.apply(this, arguments);
      };
    }
    if(typeof init === 'function'){
      window.initInboxView = function(){ injectStaffTab(); const r = init.apply(this, arguments); loadStaff().then(() => { if(typeof inboxTab !== 'undefined' && inboxTab === 'ptm'){ const bb = $('inboxBody'); if(bb) drawStaff(bb); } }); return r; };
    }
  }

  function boot(){ try{ wrapParent(); wrapStaff(); injectParentTab(); injectStaffTab(); }catch(e){ console.warn('ptm', e); } }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
