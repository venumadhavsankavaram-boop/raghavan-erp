/* "Today at a glance" for the Admin / Principal dashboard: four tiles on top of the dashboard that answer "how is school going today?"
   Students present, staff present, fee receipts taken today, and what is waiting for you. Nothing here is typed in: every figure is read from
   records that already exist, and every tile opens the records behind its number (the classes not marked, the staff not marked, today's receipts,
   the waiting items). The Admin can hide it for a role under Roles & Permissions > Overview > Dashboard > "Today at a glance". */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isMgr = () => { try{ return typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Admin' || currentUser.role === 'Principal'); }catch(e){ return false; } };
  const money = n => { try{ return fmtMoney(n); }catch(e){ return '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN'); } };
  let timer = null, last = null;

  function css(){
    if($('glanceCss')) return;
    const st = document.createElement('style'); st.id = 'glanceCss';
    st.textContent = `.gl-wrap{margin:0 0 14px}.gl-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:8px}
      .gl-head b{font-size:1.02rem}.gl-head span{font-size:.8rem;opacity:.75}.gl-note{background:#fff8e1;border-radius:10px;padding:6px 10px;font-size:.82rem;margin-bottom:8px}
      .gl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
      .gl-tile{text-align:left;border:1px solid rgba(33,26,78,.06);border-radius:18px;padding:14px 16px;box-shadow:0 14px 32px -20px rgba(33,26,78,.28);background:var(--surface,#fff);color:inherit;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:0}
      .gl-tile:hover{transform:translateY(-2px);box-shadow:0 16px 30px -16px rgba(33,26,78,.32)}.gl-tile{transition:transform .15s ease,box-shadow .15s ease}.gl-tile .t{font-size:.76rem;opacity:.75}.gl-tile .n{font-size:1.6rem;font-weight:800;line-height:1.15}
      .gl-tile .s{font-size:.78rem;opacity:.8}.gl-tile .w{color:#b3261e;font-weight:700}.gl-ok{color:#1b7f4d}`;
    document.head.appendChild(st);
  }

  function tiles(g){
    const closed = g.school && !g.school.open;
    const s = g.students, f = g.staff, fe = g.fees, w = g.waiting;
    const waitTotal = (w.parentLeaveNotes || 0) + (w.staffLeave || 0) + (w.approvals || 0);
    const stuN = closed ? '—' : (s.classesMarked ? `${s.present} <small style="font-weight:600">of ${s.strengthMarked}</small>` : '—');
    const stuS = closed ? esc(g.school.reason) : (s.classesMarked
      ? `${s.pct}% present · ${s.absent} absent<br>${s.unmarkedCount ? `<span class="w">${s.unmarkedCount} of ${s.classesTotal} classes not marked</span>` : '<span class="gl-ok">All classes marked</span>'}`
      : `<span class="w">No class marked yet</span>`);
    const stfOf = (f.expected !== undefined ? f.expected : f.total);
    const stfN = closed ? '—' : `${f.present} <small style="font-weight:600">of ${stfOf}</small>`;
    const xt = [];
    if(f.notTracked && f.notTracked.length) xt.push(`${f.notTracked.length} not tracked`);
    if(f.later && f.later.length) xt.push(`${f.later.length} afternoon-only, due later`);
    const stfS = closed ? esc(g.school.reason) : `${f.onLeave ? f.onLeave + ' on leave · ' : ''}${f.absent} absent${f.notMarkedCount ? `<br><span class="w">${f.notMarkedCount} not marked</span>` : ''}${xt.length ? `<br><span style="opacity:.75">${xt.join(' · ')}</span>` : ''}`;
    return `<div class="gl-grid">
      <button type="button" class="gl-tile" data-gl="students"><span class="t">🎒 Students present today</span><span class="n">${stuN}</span><span class="s">${stuS}</span></button>
      <button type="button" class="gl-tile" data-gl="staff"><span class="t">👩‍🏫 Staff present today</span><span class="n">${stfN}</span><span class="s">${stfS}</span></button>
      <button type="button" class="gl-tile" data-gl="fees"><span class="t">💰 Fee receipts today</span><span class="n">${money(fe.total)}</span><span class="s">${fe.receipts} receipt${fe.receipts === 1 ? '' : 's'}</span></button>
      <button type="button" class="gl-tile" data-gl="waiting"><span class="t">📝 Waiting for you</span><span class="n">${waitTotal}</span><span class="s">${w.parentLeaveNotes || 0} parent leave note${w.parentLeaveNotes === 1 ? '' : 's'} · ${w.staffLeave || 0} staff leave<br>${w.approvals || 0} approval${w.approvals === 1 ? '' : 's'} / payments to check</span></button>
    </div>`;
  }

  function modal(title, bodyHtml, goLabel, goView){
    const old = $('glModal'); if(old) old.remove();
    const wrap = document.createElement('div'); wrap.id = 'glModal';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML = `<div style="background:var(--surface,#fff);color:var(--text,#222);max-width:520px;width:100%;border-radius:14px;padding:18px;max-height:88vh;overflow:auto">
      <h3 style="margin:0 0 10px">${esc(title)}</h3><div style="font-size:.9rem">${bodyHtml}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn btn-ghost" id="glX">Close</button>${goView ? `<button class="btn btn-primary" id="glGo">${esc(goLabel)}</button>` : ''}</div></div>`;
    document.body.appendChild(wrap);
    $('glX').onclick = () => wrap.remove();
    wrap.addEventListener('click', e => { if(e.target === wrap) wrap.remove(); });
    if(goView) $('glGo').onclick = () => { wrap.remove(); try{ switchView(goView); }catch(e){} };
  }
  const list = (arr, empty) => arr.length ? '<ul style="margin:0;padding-left:18px">' + arr.map(x => `<li>${x}</li>`).join('') + '</ul>' : `<p style="margin:0;opacity:.8">${esc(empty)}</p>`;

  function open(kind){
    const g = last; if(!g) return;
    if(kind === 'students'){
      const s = g.students;
      modal('Students today', `<p style="margin:0 0 8px">${s.classesMarked} of ${s.classesTotal} classes marked · ${s.present} present · ${s.absent} absent.</p><b>Classes not marked yet</b>${list(s.unmarked.map(esc), g.school && !g.school.open ? esc(g.school.reason) : 'None - every class is marked.')}${s.unmarkedCount > s.unmarked.length ? `<p style="opacity:.7">...and ${s.unmarkedCount - s.unmarked.length} more.</p>` : ''}`, 'Open Attendance', 'attendance');
    }else if(kind === 'staff'){
      const f = g.staff;
      const nt = f.notTracked || [], lt = f.later || [], pt = (f.partTime || []).filter(x => true);
      modal('Staff today', `<p style="margin:0 0 8px">${f.present} present · ${f.onLeave} on approved leave · ${f.absent} absent · ${f.notMarkedCount} not marked.</p><b>Not marked yet</b>${list(f.notMarked.map(esc), g.school && !g.school.open ? esc(g.school.reason) : 'None - everyone due is marked.')}${nt.length ? `<p style="margin:12px 0 4px"><b>Not tracked</b> <small style="opacity:.7">(Principal / management - nobody marks them, so they are left out of the count)</small></p>${list(nt.map(esc), '')}` : ''}${lt.length ? `<p style="margin:12px 0 4px"><b>Afternoon-only, not due yet</b> <small style="opacity:.7">(they come after lunch, so they are not counted as missing this morning)</small></p>${list(lt.map(esc), '')}` : ''}${pt.length ? `<p style="margin:12px 0 4px"><b>Part-time staff</b> <small style="opacity:.7">(expected only in their own session)</small></p>${list(pt.map(esc), '')}` : ''}`, 'Open Staff Attendance', 'staffattendance');
    }else if(kind === 'fees'){
      const fe = g.fees;
      modal("Today's fee receipts", `<p style="margin:0 0 8px">${fe.receipts} receipt${fe.receipts === 1 ? '' : 's'} · ${money(fe.total)} (cancelled receipts are not counted).</p>${list(fe.list.map(r => `<b>${esc(r.receiptNo || '—')}</b> · ${esc(r.student || '')} · ${money(r.amount)}${r.mode ? ' · ' + esc(r.mode) : ''}`), 'No receipts taken today.')}${fe.receipts > fe.list.length ? `<p style="opacity:.7">Showing the biggest ${fe.list.length}. The rest are in Manage Fee.</p>` : ''}`, 'Open Manage Fee', 'managefee');
    }else{
      const w = g.waiting;
      modal('Waiting for you', list([`${w.parentLeaveNotes || 0} parent leave note(s) to answer (Inbox → Leave Notes)`, `${w.staffLeave || 0} staff leave request(s) (Inbox)`, `${w.approvals || 0} approval(s), held message(s) and UPI payment(s) to check (see "Needs your attention" below)`], ''), 'Open Inbox', 'inbox');
    }
  }

  async function card(){
    if(!isMgr()) return;
    try{
      const v = $('view-dashboard'); if(!v || v.style.display === 'none') return;
      if(typeof canDashboardSection === 'function' && !canDashboardSection('dashboard_today')) return;
      const r = await fetch('/api/today-glance', { headers: { 'x-background': '1' } }); if(!r.ok) return;
      const g = await r.json(); last = g; css();
      const old = $('glanceCard'); if(old) old.remove();
      const d = document.createElement('div'); d.id = 'glanceCard'; d.className = 'gl-wrap';
      const dt = new Date(g.day + 'T12:00:00');
      d.innerHTML = `<div class="gl-head"><b>☀️ Today at a glance</b><span>${esc(dt.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }))}</span></div>${g.school && !g.school.open ? `<div class="gl-note">${esc(g.school.reason)} - attendance is not expected today.</div>` : ''}${tiles(g)}`;
      d.querySelectorAll('[data-gl]').forEach(b => { b.onclick = () => open(b.getAttribute('data-gl')); });
      const anchor = $('pnHub-home-dashboard') || v.querySelector('.topbar');   // under the Overview / Smart Insights tabs, above everything else
      if(anchor) anchor.insertAdjacentElement('afterend', d); else v.insertBefore(d, v.firstChild);
    }catch(e){}
  }
  window.refreshTodayGlance = card;
  if(typeof window.renderDashboard === 'function'){
    const o = window.renderDashboard;
    window.renderDashboard = async function(){ const r = await o.apply(this, arguments); setTimeout(card, 40); return r; };
  }
  if(!timer) timer = setInterval(() => { try{ const v = $('view-dashboard'); if(isMgr() && v && v.style.display !== 'none') card(); }catch(e){} }, 120000);
})();
