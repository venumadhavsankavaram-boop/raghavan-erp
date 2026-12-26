/* Easier navigation (presentation only - no screen, permission or saved data changes).
   Patterns taken from Notion / Stripe / Linear / Google Admin:
   1. One section open at a time (accordion) - the list never grows into a long scroll. Shift-click keeps others open.
   2. The section of the screen you are on opens by itself.
   3. Grouped screens (Messages & Notices, School Setup, Users & Access, Dashboard) show their sub-screens as an
      indented list right under the entry, with the current one highlighted - no hunting for the tab bar.
   4. "Recent" - your last few screens, one tap away, at the top of the menu.
   5. Quick jump: press Ctrl+K (or /) anywhere, type a few letters of ANY screen (including sub-screens), Enter. */
(function(){
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const RK = 'qn-recent-v1';
  let curView = '';

  const viewOf = el => { const m = /switchView\('([^']+)'\)/.exec(el.getAttribute('onclick') || ''); return m ? m[1] : ''; };
  const navOf = v => $(`.sb-link[onclick*="switchView('${v}')"]`);
  const canSee = v => { const n = navOf(v); return !!n && n.style.display !== 'none' && !n.hidden; };
  const ownLabel = n => { const t = Array.from(n.childNodes).filter(x => x.nodeType === 3 && x.textContent.trim())[0]; return t ? t.textContent.trim() : n.textContent.trim(); };
  const hubs = () => Array.isArray(window.__pnHubs) ? window.__pnHubs : [];
  function memberLabel(v){
    for(const h of hubs()){ const m = h.members.find(x => x[0] === v); if(m) return m[1]; }
    const n = navOf(v); return n ? ownLabel(n) : v;
  }
  function sectionOf(v){
    const n = navOf(v); const g = n && n.closest('.sb-section-group'); if(!g) return '';
    const t = document.getElementById(g.id.replace('sbGroup-', 'sbToggle-')); const s = t && $('.sb-section-toggle-left', t);
    return s ? s.textContent.trim().replace(/\s+/g, ' ') : '';
  }
  const searching = () => !!(($('#sbModuleSearch') || {}).value || '').trim();

  function css(){
    if($('#qnCss')) return;
    const s = document.createElement('style'); s.id = 'qnCss';
    s.textContent = `
    .qn-sub{margin:0 0 6px 24px;padding-left:10px;border-left:1.5px solid rgba(255,255,255,.14)}
    .qn-sub button{display:block;width:100%;text-align:left;border:0;background:transparent;color:rgba(255,255,255,.72);font:inherit;font-size:.84rem;padding:7px 10px;border-radius:9px;cursor:pointer;margin-bottom:1px}
    .qn-sub button:hover{background:rgba(255,255,255,.08);color:#fff}
    .qn-sub button.on{background:rgba(255,255,255,.16);color:#fff;font-weight:600}
    .qn-recent{margin:6px 2px 2px}
    .qn-recent h6{margin:8px 4px 4px;font-size:.66rem;letter-spacing:.09em;font-weight:600;color:rgba(255,255,255,.45);text-transform:uppercase}
    .qn-recent .qn-chips{display:flex;flex-wrap:wrap;gap:5px}
    .qn-recent button{border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:rgba(255,255,255,.85);font:inherit;font-size:.76rem;border-radius:999px;padding:4px 10px;cursor:pointer;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .qn-recent button:hover{background:rgba(255,255,255,.14);color:#fff}
    .qn-kbd{display:inline-block;font-size:.66rem;border:1px solid rgba(255,255,255,.3);border-radius:5px;padding:0 5px;margin-left:6px;color:rgba(255,255,255,.7)}
    #qnPal{position:fixed;inset:0;z-index:100000;background:rgba(20,16,50,.55);display:none;align-items:flex-start;justify-content:center;padding-top:12vh}
    #qnPal.open{display:flex}
    #qnPal .box{width:min(560px,92vw);background:#fff;border-radius:16px;box-shadow:0 30px 80px -20px rgba(0,0,0,.5);overflow:hidden;font-family:inherit}
    #qnPal input{width:100%;border:0;border-bottom:1px solid #e6e4f0;padding:16px 18px;font:inherit;font-size:1.02rem;outline:none;box-sizing:border-box}
    #qnPal ul{list-style:none;margin:0;padding:6px;max-height:52vh;overflow:auto}
    #qnPal li{display:flex;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;cursor:pointer;color:#211a4e;font-size:.94rem}
    #qnPal li small{color:#8a88a0;font-size:.76rem;white-space:nowrap;align-self:center}
    #qnPal li.on{background:#eeecfb}
    #qnPal .foot{padding:8px 16px;border-top:1px solid #e6e4f0;font-size:.74rem;color:#8a88a0}
    #qnPal .none{padding:18px;text-align:center;color:#8a88a0}
    .qn-appr{display:none;align-items:center;gap:10px;width:calc(100% - 4px);margin:8px 2px 2px;padding:10px 12px;border:1px solid rgba(232,200,116,.45);background:rgba(232,200,116,.12);color:#fff;border-radius:12px;font:inherit;font-size:.9rem;font-weight:600;cursor:pointer;text-align:left}
    .qn-appr:hover{background:rgba(232,200,116,.22)}
    .qn-appr .qn-n{margin-left:auto;min-width:22px;height:22px;border-radius:999px;background:#e5484d;color:#fff;font-size:.74rem;display:none;align-items:center;justify-content:center;padding:0 6px}
    .qn-appr small{display:block;font-weight:400;font-size:.7rem;color:rgba(255,255,255,.6)}
    @media (max-width:820px){.qn-kbd{display:none}}
    `;
    document.head.appendChild(s);
  }

  /* ---------- 1 + 2: one section open at a time ---------- */
  function setCollapsed(key, on){
    const g = document.getElementById('sbGroup-' + key), c = document.getElementById('sbChevron-' + key);
    if(!g) return;
    g.classList.toggle('collapsed', on); if(c) c.classList.toggle('collapsed', on);
    try{ const st = JSON.parse(localStorage.getItem('sb-collapsed-sections') || '{}'); st[key] = on; localStorage.setItem('sb-collapsed-sections', JSON.stringify(st)); }catch(e){}
  }
  function keepOnly(key){
    $$('[id^=sbGroup-]').forEach(g => { const k = g.id.replace('sbGroup-', ''); if(k !== key && !g.classList.contains('collapsed')) setCollapsed(k, true); });
  }
  function onToggleClick(e){
    const t = e.target.closest && e.target.closest('.sb-section-toggle'); if(!t || e.shiftKey || searching()) return;
    const key = t.id.replace('sbToggle-', ''), g = document.getElementById('sbGroup-' + key);
    if(g && g.classList.contains('collapsed')) keepOnly(key); // it is about to open: close the others
  }
  function followActive(){
    if(searching()) return;
    const a = $$('.sb-link.active').find(l => !l.classList.contains('px-navhide') && l.closest('.sb-section-group'));
    if(!a) return;
    const key = a.closest('.sb-section-group').id.replace('sbGroup-', '');
    setCollapsed(key, false); keepOnly(key);
  }

  /* ---------- 3: sub-screens under grouped entries ---------- */
  function renderSubs(){
    hubs().forEach(h => {
      const vis = h.members.filter(m => canSee(m[0]));
      let box = $('#qnSub-' + h.id);
      const inHub = h.members.some(m => m[0] === curView);
      if(vis.length < 2 || !inHub){ if(box) box.remove(); return; }
      const rep = navOf(vis[0][0]); if(!rep) return;
      const sig = vis.map(m => m[0]).join(',') + '|' + curView;
      if(!box){ box = document.createElement('div'); box.className = 'qn-sub'; box.id = 'qnSub-' + h.id; rep.insertAdjacentElement('afterend', box); }
      else if(box.previousElementSibling !== rep){ rep.insertAdjacentElement('afterend', box); }
      if(box.dataset.sig === sig) return;
      box.dataset.sig = sig;
      box.innerHTML = vis.map(m => `<button type="button" data-v="${esc(m[0])}" class="${m[0] === curView ? 'on' : ''}">${esc(m[1])}</button>`).join('');
      box.onclick = e => { const b = e.target.closest('[data-v]'); if(b && b.dataset.v !== curView && typeof switchView === 'function') switchView(b.dataset.v); };
    });
  }

  /* ---------- 4: recent ---------- */
  function loadRecent(){ try{ const r = JSON.parse(localStorage.getItem(RK) || '[]'); return Array.isArray(r) ? r : []; }catch(e){ return []; } }
  function pushRecent(v){
    if(!v || v === 'dashboard') return;
    const r = loadRecent().filter(x => x !== v); r.unshift(v);
    try{ localStorage.setItem(RK, JSON.stringify(r.slice(0, 8))); }catch(e){}
  }
  function renderRecent(){
    const wrap = $('.sb-nav-scroll'); if(!wrap) return;
    let box = $('#qnRecent');
    const items = loadRecent().filter(v => v !== curView && canSee(v)).slice(0, 4);
    if(!items.length || searching()){ if(box) box.style.display = 'none'; return; }
    if(!box){
      box = document.createElement('div'); box.id = 'qnRecent'; box.className = 'qn-recent';
      const anchor = $('#sbSearchEmpty'); if(anchor) anchor.insertAdjacentElement('afterend', box); else wrap.insertBefore(box, wrap.firstChild);
      box.onclick = e => { const b = e.target.closest('[data-v]'); if(b && typeof switchView === 'function') switchView(b.dataset.v); };
    }
    box.style.display = '';
    const sig = items.join(',');
    if(box.dataset.sig === sig) return; box.dataset.sig = sig;
    box.innerHTML = '<h6>Recent</h6><div class="qn-chips">' + items.map(v => `<button type="button" data-v="${esc(v)}" title="${esc(sectionOf(v))}">${esc(memberLabel(v))}</button>`).join('') + '</div>';
  }

  /* ---------- 5: quick jump ---------- */
  let pal = null, palItems = [], palSel = 0;
  function allScreens(){
    const seen = new Set(), out = [];
    $$('.sb-link').forEach(n => {
      const v = viewOf(n); if(!v || seen.has(v) || !canSee(v)) return; seen.add(v);
      out.push({ v, label: memberLabel(v), sec: sectionOf(v) });
    });
    hubs().forEach(h => h.members.forEach(m => { if(!seen.has(m[0]) && canSee(m[0])){ seen.add(m[0]); out.push({ v: m[0], label: m[1], sec: sectionOf(m[0]) }); } }));
    const bell = document.getElementById('approvalsBellBtn');
    if(bell && bell.style.display !== 'none') out.unshift({ v: '__approvals', label: 'Approvals (waiting and decided)', sec: 'Account' });
    return out;
  }
  function scorePal(it, q){
    const l = it.label.toLowerCase(), s = it.sec.toLowerCase();
    return q.split(/\s+/).every(w => l.indexOf(w) >= 0 || s.indexOf(w) >= 0 || it.v.toLowerCase().indexOf(w) >= 0)
      ? (l.startsWith(q) ? 0 : l.indexOf(q) >= 0 ? 1 : 2) : -1;
  }
  function drawPal(){
    const q = pal.input.value.trim().toLowerCase();
    let list = allScreens();
    if(q){ list = list.map(it => [scorePal(it, q), it]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0]).map(x => x[1]); }
    else { const rec = loadRecent().filter(canSee); list = rec.map(v => ({ v, label: memberLabel(v), sec: sectionOf(v) })).concat(list.filter(i => rec.indexOf(i.v) < 0)); }
    palItems = list.slice(0, 40); palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
    pal.list.innerHTML = palItems.length ? palItems.map((it, i) => `<li data-i="${i}" class="${i === palSel ? 'on' : ''}"><span>${esc(it.label)}</span><small>${esc(it.sec)}</small></li>`).join('') : '<div class="none">Nothing matches. Try another word.</div>';
    const on = $('li.on', pal.list); if(on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }
  function openPal(){
    if(!document.getElementById('appShell') || document.getElementById('appShell').style.display === 'none') return;
    if(!pal){
      const d = document.createElement('div'); d.id = 'qnPal';
      d.innerHTML = '<div class="box"><input type="text" placeholder="Jump to any screen… (type a few letters)" autocomplete="off"><ul></ul><div class="foot">↑ ↓ to choose · Enter to open · Esc to close</div></div>';
      document.body.appendChild(d);
      pal = { el: d, input: $('input', d), list: $('ul', d) };
      d.addEventListener('mousedown', e => { if(e.target === d) closePal(); });
      pal.input.addEventListener('input', () => { palSel = 0; drawPal(); });
      pal.list.addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if(li) go(+li.dataset.i); });
      pal.input.addEventListener('keydown', e => {
        if(e.key === 'ArrowDown'){ e.preventDefault(); palSel = Math.min(palSel + 1, palItems.length - 1); drawPal(); }
        else if(e.key === 'ArrowUp'){ e.preventDefault(); palSel = Math.max(palSel - 1, 0); drawPal(); }
        else if(e.key === 'Enter'){ e.preventDefault(); go(palSel); }
        else if(e.key === 'Escape'){ e.preventDefault(); closePal(); }
      });
    }
    pal.input.value = ''; palSel = 0; drawPal(); pal.el.classList.add('open'); setTimeout(() => pal.input.focus(), 0);
  }
  function closePal(){ if(pal) pal.el.classList.remove('open'); }
  function go(i){ const it = palItems[i]; if(!it) return; closePal(); if(it.v === '__approvals'){ if(typeof openApprovalsCenter === 'function') openApprovalsCenter(); return; } if(typeof switchView === 'function') switchView(it.v); }
  function onKey(e){
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable);
    if((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k'){ e.preventDefault(); openPal(); }
    else if(e.key === '/' && !typing && !e.ctrlKey && !e.metaKey){ e.preventDefault(); openPal(); }
  }

  /* Approvals: was hidden inside the account menu - now one tap from the top of the menu */
  function syncApprovals(){
    const bell = document.getElementById('approvalsBellBtn'); const wrap = $('.sb-nav-scroll'); if(!wrap) return;
    let b = document.getElementById('qnApprovals');
    const allowed = !!bell && bell.style.display !== 'none';
    if(!b){
      b = document.createElement('button'); b.type = 'button'; b.id = 'qnApprovals'; b.className = 'qn-appr';
      b.innerHTML = '<span>🔔</span><span>Approvals<small>Waiting and decided</small></span><span class="qn-n" id="qnApprN"></span>';
      b.onclick = () => { if(typeof openApprovalsCenter === 'function') openApprovalsCenter(); };
      const anchor = $('#sbSearchEmpty'); if(anchor) anchor.insertAdjacentElement('afterend', b); else wrap.insertBefore(b, wrap.firstChild);
    }
    let d = document.getElementById('qnDecided');
    if(!d){
      d = document.createElement('button'); d.type = 'button'; d.id = 'qnDecided'; d.className = 'qn-appr';
      d.innerHTML = '<span>✅</span><span>Approved &amp; rejected<small>Read what was decided</small></span>';
      d.onclick = () => { if(typeof openApprovalsCenter === 'function'){ openApprovalsCenter(); setTimeout(() => { const t = document.getElementById('apTabDecided'); if(t) t.click(); }, 150); } };
      b.insertAdjacentElement('afterend', d);
      d.style.marginTop = '4px';
    }
    d.style.display = allowed && !searching() ? 'flex' : 'none';
    b.style.display = allowed && !searching() ? 'flex' : 'none';
    const n = document.getElementById('approvalsBellBadge'), c = document.getElementById('qnApprN');
    const cnt = n && n.style.display !== 'none' ? (n.textContent || '').trim() : '';
    if(c){ c.textContent = cnt; c.style.display = cnt ? 'flex' : 'none'; }
  }

  function refresh(view){
    if(view) curView = String(view);
    try{ css(); renderSubs(); renderRecent(); followActive(); syncApprovals(); }catch(err){ console.warn('nav-quick', err); }
  }
  function install(){
    if(typeof window.switchView !== 'function' || window.__qnWrapped) return false;
    const orig = window.switchView; window.__qnWrapped = true;
    window.switchView = function(view){
      const r = orig.apply(this, arguments);
      try{ curView = String(view); pushRecent(curView); }catch(e){}
      setTimeout(() => refresh(curView), 0);
      return r;
    };
    return true;
  }
  function boot(){
    css(); install();
    document.addEventListener('click', onToggleClick, true);
    document.addEventListener('keydown', onKey);
    const inp = $('#sbModuleSearch');
    if(inp){
      inp.placeholder = 'Jump to a module…  Ctrl+K';
      inp.addEventListener('input', () => { renderRecent(); syncApprovals(); if(!searching()) followActive(); });
    }
    // permissions are applied after sign-in: re-check a few times
    let n = 0; const iv = setInterval(() => { n++; refresh(); if(n > 12) clearInterval(iv); }, 900);
    setInterval(() => { try{ syncApprovals(); }catch(e){} }, 3000);
  }
  window.__qn = { refresh, allScreens, openPal, closePal, loadRecent, pushRecent, keepOnly };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
