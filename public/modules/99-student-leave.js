/* Parent leave notes.
   Parent / Student login: a new "Leave Note" tab in the Child's Portal - pick the dates, write the reason, send. The note shows its answer
   (waiting / approved / declined) and can be withdrawn while it is still waiting.
   Staff: a new "Leave Notes" tab in the Inbox. A class teacher sees their own class, the Principal and Admin see every class, and any other
   role only if the Admin ticked "Parent Leave Notes" for it in Roles & Permissions. Admin also has the ON/OFF switch and the longest leave allowed.
   Every rule (who may see or answer, date limits, one note per date) is enforced by the server in student-leave-rules.js; this file only draws.
   Nothing here changes attendance or fees. */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dmy = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
  const today = () => { try{ return typeof localISODate === 'function' ? localISODate() : new Date().toISOString().slice(0, 10); }catch(e){ return new Date().toISOString().slice(0, 10); } };
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const toast = m => { try{ showToast(m); }catch(e){} };
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  const PILL = {
    Pending:   'background:rgba(242,166,90,.2);color:#9a5b00',
    Approved:  'background:rgba(19,145,127,.15);color:var(--teal,#13917f)',
    Declined:  'background:rgba(209,16,115,.15);color:var(--magenta,#d11073)',
    Withdrawn: 'background:rgba(0,0,0,.08);color:#555',
  };
  const LABEL = { Pending: '⏳ Waiting for the school', Approved: '✅ Approved', Declined: '❌ Declined', Withdrawn: 'Withdrawn' };
  const span = n => n.fromDate === n.toDate ? dmy(n.fromDate) : dmy(n.fromDate) + ' to ' + dmy(n.toDate);
  const daysTxt = n => n.days + (n.days === 1 ? ' day' : ' days');

  /* ============ Parent / Student side ============ */
  const S = { data: null, busy: false };
  async function loadMine(){ try{ S.data = await api('GET', '/api/student-leave-notes'); }catch(e){ S.data = { settings: { enabled: true, maxDays: 15 }, notes: [], linked: true, error: e.message }; } }
  function injectParentTab(){
    if($('mptab-leave')) return;
    const anchor = $('mptab-notices'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'mptab-leave'; b.textContent = '🗓️ Leave Note';
    b.onclick = () => switchMyProfileTab('leave');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function drawParent(){
    const body = $('myProfileBody'); if(!body) return;
    const d = S.data || { settings: {}, notes: [] }, st = d.settings || {};
    const t = today();
    const list = (d.notes || []).length ? d.notes.map(n => `
      <div class="profile-card" style="margin-bottom:10px;border-left:4px solid ${n.status === 'Approved' ? 'var(--teal,#13917f)' : n.status === 'Declined' ? 'var(--magenta,#d11073)' : '#f2a65a'}">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">
          <div><b>${esc(span(n))}</b> <span style="font-size:.8rem;opacity:.7">(${esc(daysTxt(n))})</span>
            <p style="margin:4px 0;font-size:.88rem;white-space:pre-wrap">${esc(n.reason)}</p>
            ${n.decisionNote ? `<p style="margin:4px 0;font-size:.82rem"><b>School's reply${n.decidedByName ? ' (' + esc(n.decidedByName) + ')' : ''}:</b> ${esc(n.decisionNote)}</p>` : ''}
            <p style="margin:0;font-size:.72rem;opacity:.65">Sent ${n.requestedAt ? esc(new Date(n.requestedAt).toLocaleDateString()) : ''}</p></div>
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
            <span class="pill" style="${PILL[n.status] || ''}">${esc(LABEL[n.status] || n.status)}</span>
            ${n.status === 'Pending' ? `<button class="btn btn-ghost btn-sm" data-wd="${esc(n.id)}">Withdraw</button>` : ''}
          </div>
        </div>
      </div>`).join('') : `<div class="empty-state"><b>No leave notes yet</b>When your child will be away, send a note here and the class teacher will see it.</div>`;
    const off = st.enabled === false;
    body.innerHTML = `
      <div class="profile-card" style="margin-bottom:16px">
        <h4 style="margin:0 0 6px">Tell the school your child will be away</h4>
        ${off ? `<p style="margin:0;color:var(--magenta,#d11073)"><b>Leave notes are switched off by the school.</b> Please contact the school office.</p>` : `
        <p style="margin:0 0 10px;font-size:.82rem;opacity:.75">For sickness or a family function. A note can cover up to ${esc(st.maxDays || 15)} days. For a longer absence please contact the school office.</p>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          <label style="flex:1;min-width:150px">First day<br><input type="date" id="slvFrom" value="${t}" min="${addDays(t, -7)}" style="width:100%"></label>
          <label style="flex:1;min-width:150px">Last day<br><input type="date" id="slvTo" value="${t}" min="${addDays(t, -7)}" style="width:100%"></label>
        </div>
        <label style="display:block;margin-top:10px">Reason<br><textarea id="slvReason" rows="3" maxlength="500" placeholder="e.g. Fever, doctor advised rest" style="width:100%"></textarea></label>
        <div style="margin-top:10px"><button class="btn btn-primary" id="slvSend">Send leave note</button></div>`}
      </div>
      <h4 style="margin:0 0 8px">Your leave notes</h4>
      ${d.linked === false ? `<div class="empty-state"><b>No student linked to this login yet</b>Ask the school office to link this login to your child.</div>` : list}`;
    const f = $('slvFrom'), to = $('slvTo');
    if(f && to){ f.onchange = () => { if(to.value < f.value) to.value = f.value; to.min = f.value; }; }
    const send = $('slvSend');
    if(send) send.onclick = async () => {
      if(S.busy) return; S.busy = true; send.disabled = true;
      try{
        await api('POST', '/api/student-leave-notes', { fromDate: f.value, toDate: to.value, reason: $('slvReason').value });
        toast('Leave note sent to the school.'); await loadMine();
      }catch(e){ toast(e.message); }
      S.busy = false; if(myProfileTab === 'leave') drawParent();
    };
    body.querySelectorAll('[data-wd]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try{ await api('PUT', '/api/student-leave-notes/' + encodeURIComponent(b.dataset.wd), { cancel: true }); toast('Leave note withdrawn.'); await loadMine(); }catch(e){ toast(e.message); }
      if(myProfileTab === 'leave') drawParent();
    });
  }
  async function showParentTab(){
    const body = $('myProfileBody'); if(!body) return;
    try{ $('myProfileTitle').textContent = currentUser.role === 'Parent' ? "Child's Portal" : 'My Portal'; }catch(e){}
    body.innerHTML = '<div class="empty-state">Loading…</div>';
    await loadMine();
    if(myProfileTab === 'leave') drawParent();
  }
  function wrapParent(){
    if(typeof window.switchMyProfileTab !== 'function' || window.switchMyProfileTab.__slv) return;
    const sw = window.switchMyProfileTab, rb = window.renderMyProfileBody;
    window.switchMyProfileTab = function(tab){
      injectParentTab();
      const r = sw.apply(this, arguments);
      const b = $('mptab-leave'); if(b) b.classList.toggle('active', tab === 'leave');
      return r;
    };
    window.switchMyProfileTab.__slv = true;
    if(typeof rb === 'function'){
      window.renderMyProfileBody = function(){
        injectParentTab();
        if(myProfileTab === 'leave') return showParentTab();
        const b = $('mptab-leave'); if(b) b.classList.remove('active');
        return rb.apply(this, arguments);
      };
    }
  }

  /* ============ Staff side (Inbox) ============ */
  const T = { data: null, filter: 'Pending', loaded: false };
  async function loadStaff(){
    try{ T.data = await api('GET', '/api/student-leave-notes'); }
    catch(e){ T.data = { scope: 'none', notes: [], error: e.message }; }
    T.loaded = true; syncStaffTab();
  }
  function pendingCount(){ return ((T.data && T.data.notes) || []).filter(n => n.status === 'Pending').length; }
  function injectStaffTab(){
    if($('inboxtab-leave')) return;
    const anchor = $('inboxtab-submissions'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'inboxtab-leave'; b.style.display = 'none';
    b.onclick = () => switchInboxTab('leave');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function syncStaffTab(){
    injectStaffTab(); const b = $('inboxtab-leave'); if(!b) return;
    const ok = T.data && T.data.scope && T.data.scope !== 'none';
    b.style.display = ok ? '' : 'none';
    const n = pendingCount();
    b.textContent = '🗓️ Leave Notes' + (n ? ' (' + n + ')' : '');
    if(!ok && typeof inboxTab !== 'undefined' && inboxTab === 'leave'){ try{ switchInboxTab('concerns'); }catch(e){} }
  }
  function drawStaff(body){
    const d = T.data || { notes: [], scope: 'none' };
    if(!T.loaded){ body.innerHTML = '<div class="empty-state">Loading…</div>'; return; }
    if(d.scope === 'none'){ body.innerHTML = `<div class="empty-state"><b>Not available for your login</b>The Admin can allow it in Roles &amp; Permissions.</div>`; return; }
    const st = d.settings || {};
    const filters = ['Pending', 'Approved', 'Declined', 'All'];
    const notes = (d.notes || []).filter(n => n.status !== 'Withdrawn' && (T.filter === 'All' || n.status === T.filter));
    const sw = d.canSwitch ? `
      <div class="profile-card" style="margin-bottom:14px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="slvOn" ${st.enabled === false ? '' : 'checked'}> <b>Parents can send leave notes</b></label>
        <label style="display:flex;gap:8px;align-items:center">Longest leave in one note <input type="number" id="slvMax" min="1" max="60" value="${esc(st.maxDays || 15)}" style="width:70px"> days</label>
        <button class="btn btn-ghost btn-sm" id="slvSave">Save</button>
      </div>` : '';
    body.innerHTML = sw + `
      <p style="font-size:.8rem;opacity:.75;margin:0 0 10px">${d.scope === 'class' ? 'Leave notes for your own class.' : 'Leave notes from every class.'} A note is a message from the parent, nothing in attendance changes when you answer it.</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">${filters.map(f => `<button class="btn ${T.filter === f ? 'btn-primary' : 'btn-ghost'} btn-sm" data-f="${f}">${f}${f === 'Pending' ? ' (' + pendingCount() + ')' : ''}</button>`).join('')}</div>
      ${notes.length ? notes.map(n => `
        <div class="profile-card" style="margin-bottom:10px;border-left:4px solid ${n.status === 'Approved' ? 'var(--teal,#13917f)' : n.status === 'Declined' ? 'var(--magenta,#d11073)' : '#f2a65a'}">
          <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div><b>${esc(n.studentName)}</b> — ${esc(n.className)}, Section ${esc(n.section)}<br>
              <span style="font-size:.9rem">${esc(span(n))} <span style="opacity:.7">(${esc(daysTxt(n))})</span></span>
              <p style="margin:4px 0;font-size:.86rem;white-space:pre-wrap">${esc(n.reason)}</p>
              <p style="margin:0;font-size:.72rem;opacity:.65">From ${esc(n.requestedByName || 'parent')} · ${n.requestedAt ? esc(new Date(n.requestedAt).toLocaleString()) : ''}</p>
              ${n.status !== 'Pending' ? `<p style="margin:4px 0 0;font-size:.78rem"><b>${esc(n.status)}</b> by ${esc(n.decidedByName || '')}${n.decisionNote ? ' — ' + esc(n.decisionNote) : ''}</p>` : ''}</div>
            <span class="pill" style="${PILL[n.status] || ''};align-self:flex-start">${esc(n.status)}</span>
          </div>
          ${n.status === 'Pending' && d.canApprove ? `
            <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <input type="text" id="slvNote-${esc(n.id)}" maxlength="300" placeholder="Note to the parent (needed to decline)" style="flex:1;min-width:200px">
              <button class="btn btn-primary btn-sm" data-do="Approve" data-id="${esc(n.id)}">Approve</button>
              <button class="btn btn-ghost btn-sm" data-do="Decline" data-id="${esc(n.id)}">Decline</button>
            </div>` : ''}
        </div>`).join('') : `<div class="empty-state"><b>No ${T.filter === 'All' ? '' : T.filter.toLowerCase() + ' '}leave notes</b></div>`}`;
    body.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { T.filter = b.dataset.f; drawStaff(body); });
    body.querySelectorAll('[data-do]').forEach(b => b.onclick = async () => {
      const id = b.dataset.id; b.disabled = true;
      try{
        await api('PUT', '/api/student-leave-notes/' + encodeURIComponent(id), { decision: b.dataset.do, note: ($('slvNote-' + id) || {}).value || '' });
        toast('Leave note ' + (b.dataset.do === 'Approve' ? 'approved' : 'declined') + '. The parent has been told.');
      }catch(e){ toast(e.message); }
      await loadStaff(); const bb = $('inboxBody'); if(bb && typeof inboxTab !== 'undefined' && inboxTab === 'leave') drawStaff(bb);
    });
    const save = $('slvSave');
    if(save) save.onclick = async () => {
      save.disabled = true;
      try{ await api('PUT', '/api/student-leave-notes/settings', { enabled: $('slvOn').checked, maxDays: Number($('slvMax').value) }); toast('Saved.'); }catch(e){ toast(e.message); }
      await loadStaff(); const bb = $('inboxBody'); if(bb && typeof inboxTab !== 'undefined' && inboxTab === 'leave') drawStaff(bb);
    };
  }
  function wrapStaff(){
    if(typeof window.switchInboxTab !== 'function' || window.switchInboxTab.__slv) return;
    const sw = window.switchInboxTab, rb = window.renderInboxBody, init = window.initInboxView;
    window.switchInboxTab = function(tab){
      injectStaffTab();
      const r = sw.apply(this, arguments);
      const b = $('inboxtab-leave'); if(b) b.classList.toggle('active', tab === 'leave');
      return r;
    };
    window.switchInboxTab.__slv = true;
    if(typeof rb === 'function'){
      window.renderInboxBody = function(){
        if(inboxTab === 'leave'){ const body = $('inboxBody'); if(body) drawStaff(body); return; }
        return rb.apply(this, arguments);
      };
    }
    if(typeof init === 'function'){
      window.initInboxView = function(){ injectStaffTab(); const r = init.apply(this, arguments); loadStaff().then(() => { if(typeof inboxTab !== 'undefined' && inboxTab === 'leave'){ const bb = $('inboxBody'); if(bb) drawStaff(bb); } }); return r; };
    }
  }

  function boot(){ try{ wrapParent(); wrapStaff(); injectParentTab(); injectStaffTab(); }catch(e){ console.warn('student-leave', e); } }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  /* Attendance screen: show a parent's leave note under the child's name for the date being marked. Information only - it never changes a mark.
     Who may see which notes is decided by the server (class teacher: own class; Principal/Admin: all; others only if ticked), so a teacher with no access just sees nothing. */
  let atNotes = null, atNotesAt = 0;
  async function atAnnotateLeaveNotes(){
    try{
      if(typeof currentUser === 'undefined' || !currentUser || ['Parent', 'Student'].includes(currentUser.role)) return;
      if(!atNotes || Date.now() - atNotesAt > 60000){
        const d = await api('GET', '/api/student-leave-notes');
        atNotes = (d && d.settings && d.settings.enabled === false) ? [] : ((d && d.notes) || []); atNotesAt = Date.now();
      }
      const date = typeof attMarkDate !== 'undefined' ? attMarkDate : '';
      document.querySelectorAll('.at-row .at-lvnote').forEach(n => n.remove());
      if(!date) return;
      const live = atNotes.filter(n => (n.status === 'Approved' || n.status === 'Pending') && n.fromDate <= date && date <= n.toDate);
      live.forEach(n => {
        const nm = document.querySelector('.at-row[data-id="' + String(n.studentId).replace(/"/g, '') + '"] .at-name');
        if(!nm) return;
        const sp = document.createElement('small'); sp.className = 'at-lvnote'; sp.style.cssText = 'display:block;color:' + (n.status === 'Approved' ? '#0f6b4f' : '#9a5b00') + ';';
        sp.textContent = (n.status === 'Approved' ? '🗓️ Leave note approved: ' : '⏳ Leave note waiting: ') + String(n.reason || '').slice(0, 80) + (n.fromDate !== n.toDate ? ' (' + dmy(n.fromDate) + ' to ' + dmy(n.toDate) + ')' : '');
        nm.appendChild(sp);
      });
    }catch(e){ /* the roster works without it */ }
  }
  window.atAnnotateLeaveNotes = atAnnotateLeaveNotes;
  window.__studentLeave = { span, daysTxt };
})();
