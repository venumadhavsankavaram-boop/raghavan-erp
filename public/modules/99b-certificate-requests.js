/* Parent certificate requests.
   Parent / Student login: a "Certificates" tab in the Child's Portal - choose the certificate, say what it is for, send. The request shows
   its progress (waiting / ready to collect / declined / collected) and can be withdrawn while it is still waiting.
   Staff: a "Certificate Requests" tab in the Inbox for the Admin and Principal (and any role the Admin ticks in Roles & Permissions).
   The office still issues the certificate the usual way (Students > More actions > Certificates); "Mark ready" is accepted by the server
   only when that certificate really exists in the issued register. Admin has the ON/OFF switch and the list of certificate types.
   Every rule is enforced by the server in certificate-request-rules.js; this file only draws. Nothing here issues a certificate or changes fees. */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };
  const TYPES = ['Study', 'Transfer', 'Character', 'Migration'];
  const TL = { Study: 'Study / Bonafide Certificate', Transfer: 'Transfer Certificate (TC)', Character: 'Character Certificate', Migration: 'Migration Certificate' };
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  const PILL = {
    Pending:   'background:rgba(242,166,90,.2);color:#9a5b00',
    Ready:     'background:rgba(19,145,127,.15);color:var(--teal,#13917f)',
    Collected: 'background:rgba(0,0,0,.08);color:#555',
    Declined:  'background:rgba(209,16,115,.15);color:var(--magenta,#d11073)',
    Withdrawn: 'background:rgba(0,0,0,.08);color:#555',
  };
  const LABEL = { Pending: '⏳ Waiting for the school', Ready: '✅ Ready — collect from the school office', Collected: 'Collected', Declined: '❌ Declined', Withdrawn: 'Withdrawn' };
  const BORDER = { Ready: 'var(--teal,#13917f)', Declined: 'var(--magenta,#d11073)', Pending: '#f2a65a' };
  const dt = v => v ? esc(new Date(v).toLocaleDateString()) : '';

  /* ============ Parent / Student side ============ */
  const S = { data: null, busy: false };
  async function loadMine(){ try{ S.data = await api('GET', '/api/certificate-requests'); }catch(e){ S.data = { settings: { enabled: false, types: TYPES }, requests: [], linked: true, error: e.message }; } }
  function injectParentTab(){
    if($('mptab-certs')) return;
    const anchor = $('mptab-leave') || $('mptab-notices'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'mptab-certs'; b.textContent = '📄 Certificates'; b.style.display = 'none';
    b.onclick = () => switchMyProfileTab('certs');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  // The tab shows only while the Admin has this feature switched ON, so families never see a feature the school has not introduced.
  function syncParentTab(){ injectParentTab(); const b = $('mptab-certs'); if(b) b.style.display = (S.data && S.data.settings && S.data.settings.enabled === true) ? '' : 'none'; }
  function drawParent(){
    const body = $('myProfileBody'); if(!body) return;
    const d = S.data || { settings: {}, requests: [] }, st = d.settings || {};
    const allowed = (st.types && st.types.length ? st.types : TYPES).filter(t => TYPES.includes(t));
    const off = st.enabled !== true || !allowed.length;
    const list = (d.requests || []).length ? d.requests.map(r => `
      <div class="profile-card" style="margin-bottom:10px;border-left:4px solid ${BORDER[r.status] || '#bbb'}">
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start">
          <div><b>${esc(r.typeLabel || TL[r.type] || r.type)}</b>
            <p style="margin:4px 0;font-size:.88rem;white-space:pre-wrap">${esc(r.purpose)}</p>
            ${r.status === 'Ready' ? `<p style="margin:4px 0;font-size:.84rem"><b>Please collect it from the school office.</b>${r.issuedSerial ? ' Certificate no. ' + esc(r.issuedSerial) + '.' : ''}</p>` : ''}
            ${r.decisionNote ? `<p style="margin:4px 0;font-size:.82rem"><b>School's note${r.decidedByName ? ' (' + esc(r.decidedByName) + ')' : ''}:</b> ${esc(r.decisionNote)}</p>` : ''}
            <p style="margin:0;font-size:.72rem;opacity:.65">Requested ${dt(r.requestedAt)}</p></div>
          <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">
            <span class="pill" style="${PILL[r.status] || ''}">${esc(LABEL[r.status] || r.status)}</span>
            ${r.status === 'Pending' ? `<button class="btn btn-ghost btn-sm" data-wd="${esc(r.id)}">Withdraw</button>` : ''}
          </div>
        </div>
      </div>`).join('') : `<div class="empty-state"><b>No requests yet</b>Need a study, character, transfer or migration certificate? Ask for it here.</div>`;
    body.innerHTML = `
      <div class="profile-card" style="margin-bottom:16px">
        <h4 style="margin:0 0 6px">Request a certificate</h4>
        ${off ? `<p style="margin:0;color:var(--magenta,#d11073)"><b>Certificate requests are switched off by the school.</b> Please contact the school office.</p>` : `
        <p style="margin:0 0 10px;font-size:.82rem;opacity:.75">The school office prepares it and tells you when it is ready. You then collect the signed certificate from the office.</p>
        <label style="display:block">Certificate<br><select id="ccrType" style="width:100%">${allowed.map(t => `<option value="${t}">${esc(TL[t])}</option>`).join('')}</select></label>
        <label style="display:block;margin-top:10px">What is it needed for?<br><textarea id="ccrPurpose" rows="2" maxlength="300" placeholder="e.g. Bank account opening, scholarship form, new school admission" style="width:100%"></textarea></label>
        <div style="margin-top:10px"><button class="btn btn-primary" id="ccrSend">Send request</button></div>`}
      </div>
      <h4 style="margin:0 0 8px">Your requests</h4>
      ${d.linked === false ? `<div class="empty-state"><b>No student linked to this login yet</b>Ask the school office to link this login to your child.</div>` : list}`;
    const send = $('ccrSend');
    if(send) send.onclick = async () => {
      if(S.busy) return; S.busy = true; send.disabled = true;
      try{ await api('POST', '/api/certificate-requests', { type: $('ccrType').value, purpose: $('ccrPurpose').value }); toast('Request sent to the school.'); await loadMine(); syncParentTab(); }
      catch(e){ toast(e.message); }
      S.busy = false; if(myProfileTab === 'certs') drawParent();
    };
    body.querySelectorAll('[data-wd]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try{ await api('PUT', '/api/certificate-requests/' + encodeURIComponent(b.dataset.wd), { cancel: true }); toast('Request withdrawn.'); await loadMine(); }catch(e){ toast(e.message); }
      if(myProfileTab === 'certs') drawParent();
    });
  }
  async function showParentTab(){
    const body = $('myProfileBody'); if(!body) return;
    try{ $('myProfileTitle').textContent = currentUser.role === 'Parent' ? "Child's Portal" : 'My Portal'; }catch(e){}
    body.innerHTML = '<div class="empty-state">Loading…</div>';
    await loadMine(); syncParentTab();
    if(myProfileTab === 'certs') drawParent();
  }
  function wrapParent(){
    if(typeof window.switchMyProfileTab !== 'function' || window.switchMyProfileTab.__ccr) return;
    const sw = window.switchMyProfileTab, rb = window.renderMyProfileBody;
    window.switchMyProfileTab = function(tab){
      injectParentTab();
      const r = sw.apply(this, arguments);
      const b = $('mptab-certs'); if(b) b.classList.toggle('active', tab === 'certs');
      return r;
    };
    window.switchMyProfileTab.__ccr = true;
    if(!S.data && typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Parent' || currentUser.role === 'Student')) loadMine().then(syncParentTab);
    if(typeof rb === 'function'){
      window.renderMyProfileBody = function(){
        injectParentTab(); syncParentTab();
        if(myProfileTab === 'certs') return showParentTab();
        const b = $('mptab-certs'); if(b) b.classList.remove('active');
        return rb.apply(this, arguments);
      };
    }
  }

  /* ============ Staff side (Inbox) ============ */
  const T = { data: null, filter: 'Pending', loaded: false };
  async function loadStaff(){
    try{ T.data = await api('GET', '/api/certificate-requests'); }
    catch(e){ T.data = { scope: 'none', requests: [], error: e.message }; }
    T.loaded = true; syncStaffTab();
  }
  const countOf = st => ((T.data && T.data.requests) || []).filter(r => r.status === st).length;
  function injectStaffTab(){
    if($('inboxtab-certs')) return;
    const anchor = $('inboxtab-leave') || $('inboxtab-submissions'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'inboxtab-certs'; b.style.display = 'none';
    b.onclick = () => switchInboxTab('certs');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function syncStaffTab(){
    injectStaffTab(); const b = $('inboxtab-certs'); if(!b) return;
    const ok = T.data && T.data.scope && T.data.scope !== 'none';
    b.style.display = ok ? '' : 'none';
    const n = countOf('Pending');
    b.textContent = '📄 Certificate Requests' + (n ? ' (' + n + ')' : '');
    if(!ok && typeof inboxTab !== 'undefined' && inboxTab === 'certs'){ try{ switchInboxTab('concerns'); }catch(e){} }
  }
  function drawStaff(body){
    const d = T.data || { requests: [], scope: 'none' };
    if(!T.loaded){ body.innerHTML = '<div class="empty-state">Loading…</div>'; return; }
    if(d.scope === 'none'){ body.innerHTML = `<div class="empty-state"><b>Not available for your login</b>The Admin can allow it in Roles &amp; Permissions.</div>`; return; }
    const st = d.settings || {}, on = (st.types && st.types.length) ? st.types : [];
    const filters = ['Pending', 'Ready', 'Collected', 'Declined', 'All'];
    const list = (d.requests || []).filter(r => r.status !== 'Withdrawn' && (T.filter === 'All' || r.status === T.filter));
    const sw = d.canSwitch ? `
      <div class="profile-card" style="margin-bottom:14px">
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="ccrOn" ${st.enabled ? 'checked' : ''}> <b>Parents can request certificates</b></label>
        <div style="display:flex;gap:14px;flex-wrap:wrap;margin:8px 0">${TYPES.map(t => `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" class="ccrTy" value="${t}" ${on.includes(t) ? 'checked' : ''}> ${esc(TL[t])}</label>`).join('')}</div>
        <button class="btn btn-ghost btn-sm" id="ccrSave">Save</button>
      </div>` : '';
    body.innerHTML = sw + `
      <p style="font-size:.8rem;opacity:.75;margin:0 0 10px">Issue the certificate first (Students &rarr; More actions &rarr; Certificates), then press <b>Mark ready</b>. The parent is told to collect it from the office.</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">${filters.map(f => `<button class="btn ${T.filter === f ? 'btn-primary' : 'btn-ghost'} btn-sm" data-f="${f}">${f}${(f === 'Pending' || f === 'Ready') ? ' (' + countOf(f) + ')' : ''}</button>`).join('')}</div>
      ${list.length ? list.map(r => `
        <div class="profile-card" style="margin-bottom:10px;border-left:4px solid ${BORDER[r.status] || '#bbb'}">
          <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <div><b>${esc(r.studentName)}</b> — ${esc(r.className)}, Section ${esc(r.section)}<br>
              <span style="font-size:.9rem">${esc(r.typeLabel || TL[r.type] || r.type)}</span>
              <p style="margin:4px 0;font-size:.86rem;white-space:pre-wrap">${esc(r.purpose)}</p>
              <p style="margin:0;font-size:.72rem;opacity:.65">From ${esc(r.requestedByName || 'parent')} · ${r.requestedAt ? esc(new Date(r.requestedAt).toLocaleString()) : ''}</p>
              ${r.status !== 'Pending' ? `<p style="margin:4px 0 0;font-size:.78rem"><b>${esc(r.status)}</b> by ${esc(r.decidedByName || '')}${r.issuedSerial ? ' · Certificate no. ' + esc(r.issuedSerial) : ''}${r.decisionNote ? ' — ' + esc(r.decisionNote) : ''}</p>` : ''}</div>
            <span class="pill" style="${PILL[r.status] || ''};align-self:flex-start">${esc(r.status)}</span>
          </div>
          ${r.status === 'Pending' && d.canProcess ? `
            <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <input type="text" id="ccrNote-${esc(r.id)}" maxlength="300" placeholder="Note to the parent (needed to decline), e.g. collect after 2 pm" style="flex:1;min-width:200px">
              <button class="btn btn-primary btn-sm" data-do="Ready" data-id="${esc(r.id)}">Mark ready</button>
              <button class="btn btn-ghost btn-sm" data-do="Decline" data-id="${esc(r.id)}">Decline</button>
            </div>` : ''}
          ${r.status === 'Ready' && d.canProcess ? `<div style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-do="Collected" data-id="${esc(r.id)}">Parent collected it</button></div>` : ''}
        </div>`).join('') : `<div class="empty-state"><b>No ${T.filter === 'All' ? '' : T.filter.toLowerCase() + ' '}requests</b></div>`}`;
    body.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { T.filter = b.dataset.f; drawStaff(body); });
    body.querySelectorAll('[data-do]').forEach(b => b.onclick = async () => {
      const id = b.dataset.id; b.disabled = true;
      try{
        await api('PUT', '/api/certificate-requests/' + encodeURIComponent(id), { decision: b.dataset.do, note: ($('ccrNote-' + id) || {}).value || '' });
        toast(b.dataset.do === 'Ready' ? 'Marked ready. The parent has been told.' : b.dataset.do === 'Decline' ? 'Declined. The parent has been told.' : 'Marked collected.');
      }catch(e){ toast(e.message); }
      await loadStaff(); const bb = $('inboxBody'); if(bb && typeof inboxTab !== 'undefined' && inboxTab === 'certs') drawStaff(bb);
    });
    const save = $('ccrSave');
    if(save) save.onclick = async () => {
      save.disabled = true;
      try{ await api('PUT', '/api/certificate-requests/settings', { enabled: $('ccrOn').checked, types: [...document.querySelectorAll('.ccrTy:checked')].map(x => x.value) }); toast('Saved.'); }catch(e){ toast(e.message); }
      await loadStaff(); const bb = $('inboxBody'); if(bb && typeof inboxTab !== 'undefined' && inboxTab === 'certs') drawStaff(bb);
    };
  }
  function wrapStaff(){
    if(typeof window.switchInboxTab !== 'function' || window.switchInboxTab.__ccr) return;
    const sw = window.switchInboxTab, rb = window.renderInboxBody, init = window.initInboxView;
    window.switchInboxTab = function(tab){
      injectStaffTab();
      const r = sw.apply(this, arguments);
      const b = $('inboxtab-certs'); if(b) b.classList.toggle('active', tab === 'certs');
      return r;
    };
    window.switchInboxTab.__ccr = true;
    if(typeof rb === 'function'){
      window.renderInboxBody = function(){
        if(inboxTab === 'certs'){ const body = $('inboxBody'); if(body) drawStaff(body); return; }
        return rb.apply(this, arguments);
      };
    }
    if(typeof init === 'function'){
      window.initInboxView = function(){ injectStaffTab(); const r = init.apply(this, arguments); loadStaff().then(() => { if(typeof inboxTab !== 'undefined' && inboxTab === 'certs'){ const bb = $('inboxBody'); if(bb) drawStaff(bb); } }); return r; };
    }
  }

  function boot(){ try{ wrapParent(); wrapStaff(); injectParentTab(); injectStaffTab(); }catch(e){ console.warn('certificate-requests', e); } }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
