/* Library self-service.
   Parent / Student login: a "Library" tab in the Child's Portal (shown only when the Admin has switched Library self-service ON):
   the books my child has now (due date, days late and the fine so far), the books returned, a catalogue search with "available / all issued"
   and shelf place, and a "Keep this book for me" request (a few open at a time).
   Staff: a "Book Requests" tab in the Inbox. Admin has the ON/OFF switch (and how many requests a child may have, how many days a book is kept,
   whether fines are shown). The library marks a request Ready (a copy is on the shelf; the parent gets an alert), Declined (with a reason), or
   Collected (only after the book has really been issued to that child in Library > Issue & Return).
   This file only draws. Every rule is enforced by the server in library-self-rules.js. It never issues, returns or edits a book, and never touches fees. */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };
  const dmy = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
  const money = n => { try{ return fmtMoney(n); }catch(e){ return '₹' + n; } };
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  const PILL = {
    Requested: 'background:rgba(242,166,90,.2);color:#9a5b00', Ready: 'background:rgba(19,145,127,.15);color:var(--teal,#13917f)', Collected: 'background:rgba(0,0,0,.08);color:#555',
    Declined: 'background:rgba(209,16,115,.15);color:var(--magenta,#d11073)', Cancelled: 'background:rgba(0,0,0,.08);color:#555'
  };
  const pill = st => `<span class="pill" style="${PILL[st] || ''}">${esc(st)}</span>`;

  /* ============ Parent / Student side ============ */
  const S = { data: null, busy: false, q: '' };
  async function loadMine(){
    try{ S.data = await api('GET', '/api/library-self' + (S.q.trim().length >= 2 ? '?q=' + encodeURIComponent(S.q.trim()) : '')); }
    catch(e){ S.data = { settings: { enabled: false }, linked: true, error: e.message }; }
  }
  function parentTabVisible(){ const d = S.data; return !!(d && d.settings && d.settings.enabled === true); }
  function injectParentTab(){
    if($('mptab-library')) return;
    const anchor = $('mptab-ptm') || $('mptab-certs') || $('mptab-leave') || $('mptab-notices'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'mptab-library'; b.textContent = '📚 Library'; b.style.display = 'none';
    b.onclick = () => switchMyProfileTab('library');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function syncParentTab(){ injectParentTab(); const b = $('mptab-library'); if(b) b.style.display = parentTabVisible() ? '' : 'none'; }
  function drawParent(){
    const body = $('myProfileBody'); if(!body) return;
    const d = S.data || {};
    if(d.linked === false){ body.innerHTML = `<div class="empty-state"><b>No student linked to this login yet</b>Ask the school office to link this login to your child.</div>`; return; }
    if(!(d.settings && d.settings.enabled)){ body.innerHTML = `<div class="empty-state"><b>The library service is not available right now</b>Please contact the school library.</div>`; return; }
    const loans = d.loans || [], past = d.past || [], reqs = d.requests || [], open = reqs.filter(r => r.status === 'Requested' || r.status === 'Ready');
    const showFines = d.settings.showFines !== false;
    const loanHtml = loans.length ? `<div class="table-wrap"><table><thead><tr><th>Book</th><th>Taken on</th><th>Return by</th><th>Status</th></tr></thead><tbody>${loans.map(l => `
        <tr><td><b>${esc(l.bookTitle)}</b></td><td>${esc(dmy(l.issueDate))}</td><td>${esc(dmy(l.dueDate))}</td>
        <td>${l.daysLate > 0 ? `<span class="pill" style="${PILL.Declined}">${l.daysLate} day${l.daysLate === 1 ? '' : 's'} late</span>${showFines && l.fineSoFar > 0 ? `<div style="font-size:.74rem;opacity:.8">Fine so far ${esc(money(l.fineSoFar))} (${esc(money(d.finePerDay))} a day). It is added to the fee account when the book is returned.</div>` : ''}` : `<span class="pill" style="${PILL.Ready}">On time</span>`}</td></tr>`).join('')}</tbody></table></div>`
      : `<p style="margin:0;font-size:.88rem;opacity:.8">No library book is with your child right now.</p>`;
    const reqHtml = open.length ? open.map(r => `
      <div style="padding:10px 12px;border-radius:10px;background:${r.status === 'Ready' ? 'rgba(19,145,127,.12)' : 'rgba(242,166,90,.12)'};margin:6px 0;display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between">
        <div><b>${esc(r.bookTitle)}</b> ${pill(r.status)}<br>
          <span style="font-size:.8rem">${r.status === 'Ready' ? `Kept aside for you. Please collect it from the library by <b>${esc(dmy(r.holdUntil))}</b>${r.shelfLocation ? ' (shelf: ' + esc(r.shelfLocation) + ')' : ''}.${r.decisionNote ? ' ' + esc(r.decisionNote) : ''}` : 'Waiting for the library to check a copy.'}</span></div>
        <button class="btn btn-ghost btn-sm" data-cancel="${esc(r.id)}">Cancel</button>
      </div>`).join('') : '';
    const closed = reqs.filter(r => r.status === 'Declined').slice(0, 3).map(r => `<div style="font-size:.8rem;margin:4px 0">${pill('Declined')} <b>${esc(r.bookTitle)}</b>${r.decisionNote ? ' — ' + esc(r.decisionNote) : ''}</div>`).join('');
    const results = d.results || [];
    const held = new Set(loans.map(l => l.bookId)), openIds = new Set(open.map(r => r.bookId));
    const resHtml = !d.searched ? '' : results.length ? `<div style="margin-top:10px">${results.map(b => `
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid rgba(0,0,0,.08)">
          <div><b>${esc(b.title)}</b>${b.author ? ' — ' + esc(b.author) : ''}<br><span style="font-size:.76rem;opacity:.75">${b.category ? esc(b.category) + ' · ' : ''}${b.shelfLocation ? 'Shelf ' + esc(b.shelfLocation) + ' · ' : ''}${b.available ? '<b style="color:var(--teal,#13917f)">Available</b>' : '<b style="color:var(--magenta,#d11073)">All copies issued</b>'}</span></div>
          ${held.has(b.id) ? '<span style="font-size:.78rem;opacity:.7">With your child</span>' : openIds.has(b.id) ? '<span style="font-size:.78rem;opacity:.7">Already requested</span>' : `<button class="btn btn-ghost btn-sm" data-reserve="${esc(b.id)}" data-title="${esc(b.title)}">Keep this for me</button>`}
        </div>`).join('')}</div>` : `<p style="margin:10px 0 0;font-size:.84rem;opacity:.8">No book found. Try a different word.</p>`;
    body.innerHTML = `
      <div class="profile-card" style="margin-bottom:14px"><h4 style="margin:0 0 8px">Books with your child</h4>${loanHtml}</div>
      ${reqHtml || closed ? `<div class="profile-card" style="margin-bottom:14px"><h4 style="margin:0 0 6px">My book requests</h4>${reqHtml}${closed}</div>` : ''}
      <div class="profile-card" style="margin-bottom:14px">
        <h4 style="margin:0 0 6px">Find a book</h4>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="libSelfQ" type="search" placeholder="Type a title, author or subject (2+ letters)" value="${esc(S.q)}" style="flex:1;min-width:200px"><button class="btn btn-primary btn-sm" id="libSelfGo">Search</button></div>
        <p style="margin:6px 0 0;font-size:.76rem;opacity:.7">Ask the library to keep a book aside (up to ${esc(d.settings.maxOpen)} at a time). You will get an alert when it is ready; collect it within ${esc(d.settings.holdDays)} days. The library issues it when you come.</p>
        ${resHtml}
      </div>
      ${past.length ? `<div class="profile-card"><h4 style="margin:0 0 8px">Returned books</h4><div class="table-wrap"><table><thead><tr><th>Book</th><th>Taken on</th><th>Returned on</th>${showFines ? '<th>Fine</th>' : ''}</tr></thead><tbody>${past.map(p => `<tr><td>${esc(p.bookTitle)}</td><td>${esc(dmy(p.issueDate))}</td><td>${esc(dmy(p.returnDate))}</td>${showFines ? `<td>${p.fineAmount > 0 ? esc(money(p.fineAmount)) : '—'}</td>` : ''}</tr>`).join('')}</tbody></table></div></div>` : ''}`;
    const go = async () => { S.q = ($('libSelfQ') || {}).value || ''; await loadMine(); if(myProfileTab === 'library') drawParent(); };
    const gb = $('libSelfGo'); if(gb) gb.onclick = go;
    const qi = $('libSelfQ'); if(qi) qi.onkeydown = e => { if(e.key === 'Enter') go(); };
    body.querySelectorAll('[data-reserve]').forEach(b => b.onclick = async () => {
      if(S.busy) return;
      let ok = true; try{ ok = await showConfirmDialog('Ask the library to keep "' + b.dataset.title + '" for your child?'); }catch(e){}
      if(!ok) return; S.busy = true;
      try{ await api('POST', '/api/library-self/requests', { bookId: b.dataset.reserve }); toast('Request sent. We will tell you when it is ready.'); }catch(e){ toast(e.message); }
      S.busy = false; await loadMine(); syncParentTab(); if(myProfileTab === 'library') drawParent();
    });
    body.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
      let ok = true; try{ ok = await showConfirmDialog('Cancel this book request?'); }catch(e){}
      if(!ok) return; b.disabled = true;
      try{ await api('PUT', '/api/library-self/requests/' + encodeURIComponent(b.dataset.cancel), { cancel: true }); toast('Request cancelled.'); }catch(e){ toast(e.message); }
      await loadMine(); syncParentTab(); if(myProfileTab === 'library') drawParent();
    });
  }
  async function showParentTab(){
    const body = $('myProfileBody'); if(!body) return;
    try{ $('myProfileTitle').textContent = currentUser.role === 'Parent' ? "Child's Portal" : 'My Portal'; }catch(e){}
    body.innerHTML = '<div class="empty-state">Loading…</div>';
    await loadMine(); syncParentTab();
    if(myProfileTab === 'library') drawParent();
  }
  function wrapParent(){
    if(typeof window.switchMyProfileTab !== 'function' || window.switchMyProfileTab.__lib) return;
    const sw = window.switchMyProfileTab, rb = window.renderMyProfileBody;
    window.switchMyProfileTab = function(tab){
      injectParentTab();
      const r = sw.apply(this, arguments);
      const b = $('mptab-library'); if(b) b.classList.toggle('active', tab === 'library');
      return r;
    };
    window.switchMyProfileTab.__lib = true;
    if(typeof rb === 'function'){
      window.renderMyProfileBody = function(){
        injectParentTab(); syncParentTab();
        if(myProfileTab === 'library') return showParentTab();
        const b = $('mptab-library'); if(b) b.classList.remove('active');
        return rb.apply(this, arguments);
      };
    }
    if(!S.data && typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Parent' || currentUser.role === 'Student')) loadMine().then(syncParentTab);
  }

  /* ============ Staff side (Inbox) ============ */
  const T = { data: null, loaded: false };
  async function loadStaff(){
    try{ T.data = await api('GET', '/api/library-self'); }catch(e){ T.data = { scope: 'none', requests: [], error: e.message }; }
    T.loaded = true; syncStaffTab();
  }
  function injectStaffTab(){
    if($('inboxtab-library')) return;
    const anchor = $('inboxtab-ptm') || $('inboxtab-certs') || $('inboxtab-leave') || $('inboxtab-submissions'); if(!anchor) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mf-tab'; b.id = 'inboxtab-library'; b.style.display = 'none';
    b.onclick = () => switchInboxTab('library');
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
  }
  function syncStaffTab(){
    injectStaffTab(); const b = $('inboxtab-library'); if(!b) return;
    const d = T.data, ok = d && d.scope && d.scope !== 'none' && (d.settings && d.settings.enabled || d.canSwitch);
    const n = ok ? (d.requests || []).filter(r => r.status === 'Requested').length : 0;
    b.style.display = ok ? '' : 'none';
    b.textContent = '📚 Book Requests' + (n ? ' (' + n + ')' : '');
    if(!ok && typeof inboxTab !== 'undefined' && inboxTab === 'library'){ try{ switchInboxTab('concerns'); }catch(e){} }
  }
  function drawStaff(body){
    const d = T.data || { requests: [], scope: 'none' };
    if(!T.loaded){ body.innerHTML = '<div class="empty-state">Loading…</div>'; return; }
    if(d.scope === 'none'){ body.innerHTML = `<div class="empty-state"><b>Not available for your login</b>The Admin can allow it in Roles &amp; Permissions.</div>`; return; }
    const st = d.settings || {};
    const sw = d.canSwitch ? `
      <div class="profile-card" style="margin-bottom:14px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="lsOn" ${st.enabled ? 'checked' : ''}> <b>Parents can use the Library tab</b></label>
        <label style="display:flex;gap:6px;align-items:center">Requests at a time <input type="number" id="lsMax" min="1" max="5" value="${esc(st.maxOpen == null ? 2 : st.maxOpen)}" style="width:56px"></label>
        <label style="display:flex;gap:6px;align-items:center">Keep a book aside for <input type="number" id="lsHold" min="1" max="14" value="${esc(st.holdDays == null ? 3 : st.holdDays)}" style="width:56px"> days</label>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="lsFines" ${st.showFines !== false ? 'checked' : ''}> Show late fines</label>
        <button class="btn btn-ghost btn-sm" id="lsSave">Save</button>
        <span style="font-size:.76rem;opacity:.7">${st.enabled ? 'ON: parents see their child\'s books and can ask the library to keep a book.' : 'OFF: parents see no Library tab.'}</span>
      </div>` : '';
    const list = d.requests || [], openL = list.filter(r => r.status === 'Requested' || r.status === 'Ready'), doneL = list.filter(r => !(r.status === 'Requested' || r.status === 'Ready')).slice(0, 40);
    const row = r => `<tr>
      <td><b>${esc(r.studentName)}</b><br><span style="font-size:.74rem;opacity:.7">${esc(r.className)} ${esc(r.section)}</span></td>
      <td>${esc(r.bookTitle)}${r.bookAuthor ? '<br><span style="font-size:.74rem;opacity:.7">' + esc(r.bookAuthor) + '</span>' : ''}${r.shelfLocation ? '<br><span style="font-size:.74rem;opacity:.7">Shelf ' + esc(r.shelfLocation) + '</span>' : ''}</td>
      <td>${esc(dmy(String(r.requestedAt || '').slice(0, 10)))}</td>
      <td>${pill(r.status)}${r.status === 'Requested' && !r.availableNow ? '<div style="font-size:.72rem;opacity:.75">No copy on the shelf now</div>' : ''}${r.status === 'Ready' ? `<div style="font-size:.72rem;opacity:.75">Kept until ${esc(dmy(r.holdUntil))}</div>` : ''}${r.decisionNote ? `<div style="font-size:.72rem;opacity:.75">${esc(r.decisionNote)}</div>` : ''}${r.decidedByName ? `<div style="font-size:.7rem;opacity:.6">by ${esc(r.decidedByName)}</div>` : ''}</td>
      <td>${d.canProcess && (r.status === 'Requested' || r.status === 'Ready') ? `<input type="text" id="lsN-${esc(r.id)}" maxlength="300" placeholder="Note / reason" style="width:130px"><br>
        ${r.status === 'Requested' ? `<button class="btn btn-primary btn-sm" data-dec="Ready" data-id="${esc(r.id)}">Kept aside — ready</button> ` : `<button class="btn btn-primary btn-sm" data-dec="Collected" data-id="${esc(r.id)}">Child collected</button> `}
        <button class="btn btn-ghost btn-sm" data-dec="Declined" data-id="${esc(r.id)}">Decline</button>` : ''}</td></tr>`;
    const table = rows => `<div class="table-wrap"><table><thead><tr><th>Child</th><th>Book</th><th>Asked on</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`;
    body.innerHTML = sw + (openL.length ? `<h4 style="margin:0 0 6px">Waiting (${openL.length})</h4>${table(openL)}` : `<div class="empty-state"><b>No book requests waiting</b>${st.enabled ? '' : 'Parents cannot send requests until the switch above is ON.'}</div>`)
      + `<p style="font-size:.76rem;opacity:.7;margin:10px 0">When the child comes, issue the book in <b>Library &gt; Issue &amp; Return</b>, then press <b>Child collected</b> here. The system checks that the book was really issued.</p>`
      + (doneL.length ? `<h4 style="margin:14px 0 6px">Earlier</h4>${table(doneL)}` : '');
    const save = $('lsSave');
    if(save) save.onclick = async () => {
      save.disabled = true;
      try{ await api('PUT', '/api/library-self/settings', { enabled: $('lsOn').checked, maxOpen: Number($('lsMax').value), holdDays: Number($('lsHold').value), showFines: $('lsFines').checked }); toast('Saved.'); }catch(e){ toast(e.message); }
      await refresh();
    };
    body.querySelectorAll('[data-dec]').forEach(b => b.onclick = async () => {
      if(b.dataset.dec === 'Declined'){ let ok = true; try{ ok = await showConfirmDialog('Decline this request? The parent will be told your reason.'); }catch(e){} if(!ok) return; }
      b.disabled = true;
      try{ await api('PUT', '/api/library-self/requests/' + encodeURIComponent(b.dataset.id), { decision: b.dataset.dec, note: ($('lsN-' + b.dataset.id) || {}).value || '' }); toast('Saved.'); }catch(e){ toast(e.message); }
      await refresh();
    });
  }
  async function refresh(){ await loadStaff(); const bb = $('inboxBody'); if(bb && typeof inboxTab !== 'undefined' && inboxTab === 'library') drawStaff(bb); }
  function wrapStaff(){
    if(typeof window.switchInboxTab !== 'function' || window.switchInboxTab.__lib) return;
    const sw = window.switchInboxTab, rb = window.renderInboxBody, init = window.initInboxView;
    window.switchInboxTab = function(tab){
      injectStaffTab();
      const r = sw.apply(this, arguments);
      const b = $('inboxtab-library'); if(b) b.classList.toggle('active', tab === 'library');
      return r;
    };
    window.switchInboxTab.__lib = true;
    if(typeof rb === 'function'){
      window.renderInboxBody = function(){
        if(inboxTab === 'library'){ const body = $('inboxBody'); if(body) drawStaff(body); return; }
        return rb.apply(this, arguments);
      };
    }
    if(typeof init === 'function'){
      window.initInboxView = function(){ injectStaffTab(); const r = init.apply(this, arguments); loadStaff().then(() => { if(typeof inboxTab !== 'undefined' && inboxTab === 'library'){ const bb = $('inboxBody'); if(bb) drawStaff(bb); } }); return r; };
    }
  }

  function boot(){ try{ wrapParent(); wrapStaff(); injectParentTab(); injectStaffTab(); }catch(e){ console.warn('library-self', e); } }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
