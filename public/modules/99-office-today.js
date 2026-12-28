/* "Today at the office" for the Office Assistant / Accountant dashboard: three tiles - fees taken today, notices waiting, attendance not yet marked.
   Read-only: every figure comes from records that already exist, and each tile opens the records behind its number. Fees and staff names appear only
   if the role already has Manage Fee / Staff Attendance view. Each school chooses which of the two roles sees it under Roles & Permissions >
   Overview > Dashboard > "Today at the office". */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isOffice = () => { try{ return typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Office Assistant' || currentUser.role === 'Accountant'); }catch(e){ return false; } };
  const money = n => { try{ return fmtMoney(n); }catch(e){ return '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN'); } };
  let timer = null, last = null;

  function css(){
    if($('officeTodayCss')) return;
    const st = document.createElement('style'); st.id = 'officeTodayCss';
    st.textContent = `.ot-wrap{margin:0 0 14px}.ot-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px}
      .ot-head b{font-size:1.02rem}.ot-head span{font-size:.8rem;opacity:.75}.ot-note{background:#fff8e1;border-radius:10px;padding:6px 10px;font-size:.82rem;margin-bottom:8px}
      .ot-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
      .ot-tile{text-align:left;border:1px solid rgba(33,26,78,.06);border-radius:18px;padding:14px 16px;box-shadow:0 14px 32px -20px rgba(33,26,78,.28);background:var(--surface,#fff);color:inherit;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:0;transition:transform .15s ease}
      .ot-tile:hover{transform:translateY(-2px)}.ot-tile .t{font-size:.76rem;opacity:.75}.ot-tile .n{font-size:1.6rem;font-weight:800;line-height:1.15}.ot-tile .s{font-size:.78rem;opacity:.8}
      .ot-tile .w{color:#b3261e;font-weight:700}.ot-ok{color:#1b7f4d}`;
    document.head.appendChild(st);
  }
  const list = (arr, empty) => arr.length ? '<ul style="margin:0;padding-left:18px">' + arr.map(x => `<li>${x}</li>`).join('') + '</ul>' : `<p style="margin:0;opacity:.8">${esc(empty)}</p>`;

  function tiles(g){
    const closed = g.school && !g.school.open, a = g.attendance, n = g.notices;
    const out = [];
    if(g.fees) out.push(`<button type="button" class="ot-tile" data-ot="fees"><span class="t">💰 Fees taken today</span><span class="n">${money(g.fees.total)}</span><span class="s">${g.fees.receipts} receipt${g.fees.receipts === 1 ? '' : 's'}</span></button>`);
    out.push(`<button type="button" class="ot-tile" data-ot="notices"><span class="t">📨 Notices waiting</span><span class="n">${n.awaitingApproval + n.parentLeaveNotes}</span><span class="s">${n.awaitingApproval} of yours waiting for approval<br>${n.parentLeaveNotes} parent leave note${n.parentLeaveNotes === 1 ? '' : 's'} not answered</span></button>`);
    const un = a.unmarkedCount + (g.staff ? g.staff.notMarkedCount : 0);
    out.push(`<button type="button" class="ot-tile" data-ot="attendance"><span class="t">📋 Attendance not yet marked</span><span class="n">${closed ? '—' : un}</span><span class="s">${closed ? esc(g.school.reason) : `${a.unmarkedCount} class${a.unmarkedCount === 1 ? '' : 'es'}${g.staff ? ` · ${g.staff.notMarkedCount} staff` : ''}<br>${un ? '<span class="w">still to mark</span>' : '<span class="ot-ok">All marked</span>'}`}</span></button>`);
    return `<div class="ot-grid">${out.join('')}</div>`;
  }

  function modal(title, bodyHtml, goLabel, goView){
    const old = $('otModal'); if(old) old.remove();
    const wrap = document.createElement('div'); wrap.id = 'otModal';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML = `<div style="background:var(--surface,#fff);color:var(--text,#222);max-width:520px;width:100%;border-radius:14px;padding:18px;max-height:88vh;overflow:auto"><h3 style="margin:0 0 10px">${esc(title)}</h3><div style="font-size:.9rem">${bodyHtml}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn btn-ghost" id="otX">Close</button>${goView ? `<button class="btn btn-primary" id="otGo">${esc(goLabel)}</button>` : ''}</div></div>`;
    document.body.appendChild(wrap);
    $('otX').onclick = () => wrap.remove();
    wrap.addEventListener('click', e => { if(e.target === wrap) wrap.remove(); });
    if(goView) $('otGo').onclick = () => { wrap.remove(); try{ switchView(goView); }catch(e){} };
  }

  function open(kind){
    const g = last; if(!g) return;
    if(kind === 'fees' && g.fees){
      modal("Today's fee receipts", `<p style="margin:0 0 8px">${g.fees.receipts} receipt${g.fees.receipts === 1 ? '' : 's'} · ${money(g.fees.total)} (cancelled receipts are not counted).</p>${list(g.fees.list.map(r => `<b>${esc(r.receiptNo || '—')}</b> · ${esc(r.student || '')} · ${money(r.amount)}${r.mode ? ' · ' + esc(r.mode) : ''}`), 'No receipts taken today.')}`, 'Open Manage Fee', 'managefee');
    }else if(kind === 'notices'){
      const n = g.notices;
      modal('Notices waiting', list([`${n.awaitingApproval} notice(s) or message(s) you sent that are waiting for the Principal / Admin to approve`, `${n.parentLeaveNotes} parent leave note(s) nobody has answered yet`], ''), 'Open Inbox', 'inbox');
    }else if(kind === 'attendance'){
      const a = g.attendance;
      modal('Attendance not yet marked', `<b>Classes</b>${list(a.unmarked.map(esc), g.school && !g.school.open ? esc(g.school.reason) : 'None - every class is marked.')}${a.unmarkedCount > a.unmarked.length ? `<p style="opacity:.7">...and ${a.unmarkedCount - a.unmarked.length} more.</p>` : ''}${g.staff ? `<p style="margin:12px 0 4px"><b>Staff</b></p>${list(g.staff.notMarked.map(esc), 'None - everyone due is marked.')}` : ''}`, 'Open Attendance', 'attendance');
    }
  }

  async function card(){
    if(!isOffice()) return;
    try{
      const v = $('view-dashboard'); if(!v || v.style.display === 'none') return;
      if(typeof canDashboardSection === 'function' && !canDashboardSection('dashboard_office_today')) return;
      const r = await fetch('/api/office-today', { headers: { 'x-background': '1' } }); if(!r.ok) return;
      const g = await r.json(); last = g; css();
      const old = $('officeTodayCard'); if(old) old.remove();
      const d = document.createElement('div'); d.id = 'officeTodayCard'; d.className = 'ot-wrap';
      const dt = new Date(g.day + 'T12:00:00');
      d.innerHTML = `<div class="ot-head"><b>🗂️ Today at the office</b><span>${esc(dt.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }))}</span></div>${g.school && !g.school.open ? `<div class="ot-note">${esc(g.school.reason)} - attendance is not expected today.</div>` : ''}${tiles(g)}`;
      d.querySelectorAll('[data-ot]').forEach(b => { b.onclick = () => open(b.getAttribute('data-ot')); });
      const anchor = $('pnHub-home-dashboard') || v.querySelector('.topbar');
      if(anchor) anchor.insertAdjacentElement('afterend', d); else v.insertBefore(d, v.firstChild);
    }catch(e){}
  }
  window.refreshOfficeToday = card;
  if(typeof window.renderDashboard === 'function'){
    const o = window.renderDashboard;
    window.renderDashboard = async function(){ const r = await o.apply(this, arguments); setTimeout(card, 40); return r; };
  }
  if(!timer) timer = setInterval(() => { try{ const v = $('view-dashboard'); if(isOffice() && v && v.style.display !== 'none') card(); }catch(e){} }, 120000);
})();
