/* ===== Appearance: the Admin picks the school's skin + pattern =====
   One look for everyone (login page, admin screens, teachers, parent and student app). Saved on the server (/api/ui-theme).
   Picking a card previews it live on your own screen first; nothing changes for anyone else until "Save for the whole school". */
(function(){
  if(window.__appearanceInstalled) return; window.__appearanceInstalled = true;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const role = () => { try{ return currentUser && currentUser.role; }catch(e){ return ''; } };
  const isAdmin = () => role() === 'Admin';
  const toast = m => { try{ showToast(m); }catch(e){} };
  const SK = () => window.ERP_SKINS || {}, PT = () => window.ERP_PATTERNS || {};
  let saved = { skin: 'classic', pattern: 'none' };   // what the server has
  let pick = { skin: 'classic', pattern: 'none' };    // what the Admin is trying
  let loaded = false;

  /* ---- everyone: fetch the school look and apply it ---- */
  async function pull(){
    try{
      const r = await fetch('/api/ui-theme', { cache: 'no-store' }); if(!r.ok) return;
      const j = await r.json();
      if(!SK()[j.skin] || !PT()[j.pattern]) return;
      saved = { skin: j.skin, pattern: j.pattern }; loaded = true;
      const onPage = $('view-appearance') && $('view-appearance').style.display !== 'none';
      if(!onPage) pick = Object.assign({}, saved);
      if(!onPage || (pick.skin === saved.skin && pick.pattern === saved.pattern)) window.applySkin(saved.skin, saved.pattern);
    }catch(e){}
  }
  pull();
  document.addEventListener('visibilitychange', () => { if(!document.hidden) pull(); });
  setInterval(pull, 10 * 60 * 1000);

  /* ---- Admin page ---- */
  function css(){
    if($('sknCss')) return; const s = document.createElement('style'); s.id = 'sknCss';
    s.textContent = `
    .skn-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px;margin:12px 0 22px}
    .skn-card{border:2px solid var(--border);background:var(--white);border-radius:var(--skin-radius,14px);padding:12px;cursor:pointer;text-align:left;font:inherit;color:var(--ink);display:flex;flex-direction:column;gap:8px;transition:transform .12s,border-color .12s}
    .skn-card:hover{transform:translateY(-2px)}
    .skn-card.on{border-color:var(--magenta);box-shadow:0 0 0 3px color-mix(in srgb,var(--magenta) 22%,transparent)}
    .skn-sw{display:flex;height:46px;border-radius:10px;overflow:hidden;border:1px solid var(--border)}
    .skn-sw i{flex:1}
    .skn-card b{font-family:var(--font-head);font-size:1.02rem;color:var(--navy)}
    .skn-card span{font-size:.82rem;color:var(--ink-soft);line-height:1.35}
    .skn-tag{display:inline-block;font-size:.7rem;font-weight:700;border-radius:99px;padding:2px 9px;background:var(--cream);border:1px solid var(--border);color:var(--ink-soft);width:fit-content}
    .skn-pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;margin:12px 0 18px}
    .skn-pt{height:76px;border-radius:10px;border:1px solid var(--border);background-color:var(--cream)}
    .skn-bar{position:sticky;bottom:0;z-index:30;display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:var(--white);border:2px solid var(--magenta);border-radius:14px;padding:12px 16px;margin-top:14px;box-shadow:var(--shadow)}
    .skn-note{background:var(--cream);border:1px solid var(--border);border-radius:12px;padding:10px 14px;font-size:.84rem;color:var(--ink-soft);margin:0 0 10px}`;
    document.head.appendChild(s);
  }
  function swatch(k){
    const s = SK()[k]; const cols = k === 'classic' ? s.swatch : [s.side, s.accent, s.accent2, s.bg];
    return '<div class="skn-sw">' + cols.map(c => `<i style="background:${c}"></i>`).join('') + '</div>';
  }
  function patStyle(k){
    const p = PT()[k]; if(!p || !p.img) return '';
    return `background-image:${p.img};background-size:${p.size};${p.pos ? 'background-position:' + p.pos + ';' : ''}`;
  }
  const dirty = () => pick.skin !== saved.skin || pick.pattern !== saved.pattern;
  function ensureShell(){
    if(!isAdmin()) return; css();
    const dash = $('view-dashboard');
    if(dash && !$('view-appearance')){ const v = document.createElement('div'); v.id = 'view-appearance'; v.style.display = 'none'; dash.parentNode.insertBefore(v, dash); }
    const anchor = $('navSchoolProfile');
    if(anchor && !$('navAppearance')){
      const b = document.createElement('button'); b.className = 'sb-link'; b.id = 'navAppearance'; b.setAttribute('onclick', "switchView('appearance')");
      b.innerHTML = '<span class="sb-icon-wrap"><svg class="sb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-1.8 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/></svg></span> Appearance';
      anchor.insertAdjacentElement('afterend', b);
    }
  }
  function render(){
    const v = $('view-appearance'); if(!v) return;
    const S = SK(), P = PT();
    const dark = !!(S[pick.skin] && S[pick.skin].dark);
    v.innerHTML = `<div class="topbar"><div><h1>Appearance</h1><p style="margin:0;color:var(--ink-soft)">Choose one look for the whole school: sign-in page, admin screens, teachers, parents and students all change together. Click a card to preview it on your own screen first; it is only saved for everyone when you press Save.</p></div></div>
      <p class="skn-note">Colour meaning never changes: green is good, amber is a warning, red is a problem, whatever skin you pick. The moon (dark mode) button still works for each person; Midnight is already dark. Patterns appear on the sign-in page and the top banner of the student and profile screens.</p>
      <h3 style="margin:6px 0 0">Skin</h3>
      <div class="skn-grid">${Object.keys(S).map(k => `<button class="skn-card ${pick.skin === k ? 'on' : ''}" data-skin="${k}">${swatch(k)}<b>${esc(S[k].name)}</b><span>${esc(S[k].blurb)}</span>${saved.skin === k ? '<em class="skn-tag">Current for the school</em>' : ''}</button>`).join('')}</div>
      <h3 style="margin:6px 0 0">Pattern</h3>
      ${dark || pick.skin === 'contrast' ? '<p class="skn-note">This skin is always plain, so patterns are switched off for it.</p>' : ''}
      <div class="skn-pgrid">${Object.keys(P).map(k => `<button class="skn-card ${pick.pattern === k ? 'on' : ''}" data-pat="${k}" style="padding:8px"><div class="skn-pt" style="${patStyle(k)}"></div><b style="font-size:.9rem">${esc(P[k].name)}</b>${saved.pattern === k ? '<em class="skn-tag">Current</em>' : ''}</button>`).join('')}</div>
      <div class="skn-bar"><span style="flex:1;min-width:200px">${dirty() ? '<b>Previewing on your screen only.</b> Save to change it for the whole school.' : 'This is the look everyone sees now.'}</span>
        <button class="btn btn-primary" id="sknSave" ${dirty() ? '' : 'disabled'}>Save for the whole school</button>
        <button class="btn" id="sknUndo" ${dirty() ? '' : 'disabled'}>Undo preview</button>
        <button class="btn" id="sknReset">Back to Classic</button></div>`;
    v.querySelectorAll('[data-skin]').forEach(b => b.onclick = () => { pick.skin = b.dataset.skin; window.applySkin(pick.skin, pick.pattern, false); render(); });
    v.querySelectorAll('[data-pat]').forEach(b => b.onclick = () => { pick.pattern = b.dataset.pat; window.applySkin(pick.skin, pick.pattern, false); render(); });
    $('sknUndo').onclick = () => { pick = Object.assign({}, saved); window.applySkin(saved.skin, saved.pattern); render(); };
    $('sknReset').onclick = () => { pick = { skin: 'classic', pattern: 'none' }; window.applySkin('classic', 'none', false); render(); };
    $('sknSave').onclick = async () => {
      const btn = $('sknSave'); btn.disabled = true;
      try{
        const r = await fetch('/api/ui-theme', { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: JSON.stringify(pick) });
        const j = await r.json().catch(() => ({})); if(!r.ok) throw new Error(j.error || 'Could not save.');
        saved = Object.assign({}, pick); window.applySkin(saved.skin, saved.pattern);
        toast('Saved. Everyone sees the new look the next time they open or refresh the app.'); render();
      }catch(e){ toast(e.message); btn.disabled = false; }
    };
  }
  const origSwitch = window.switchView;
  window.switchView = function(view){
    try{ ensureShell(); }catch(e){}
    if(view !== 'appearance' || !isAdmin()){
      // leaving the page with an unsaved preview puts the saved look back
      if($('view-appearance') && $('view-appearance').style.display !== 'none' && dirty()){ pick = Object.assign({}, saved); window.applySkin(saved.skin, saved.pattern); }
      const r = origSwitch.apply(this, arguments);
      const v = $('view-appearance'); if(v) v.style.display = 'none';
      const n = $('navAppearance'); if(n) n.classList.remove('active');
      return r;
    }
    const root = $('view-dashboard') ? $('view-dashboard').parentNode : null;
    if(root) Array.from(root.children).forEach(c => { if(c.id && c.id.indexOf('view-') === 0 && c.id !== 'view-appearance') c.style.display = 'none'; });
    document.querySelectorAll('.sb-link.active').forEach(b => b.classList.remove('active'));
    const n = $('navAppearance'); if(n) n.classList.add('active');
    $('view-appearance').style.display = 'block';
    try{ closeMobileSidebar(); }catch(e){}
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    pull().then(render); render();
  };
  if(typeof applyRolePermissions === 'function'){
    const o = applyRolePermissions;
    window.applyRolePermissions = function(){ const r = o.apply(this, arguments); try{ ensureShell(); }catch(e){} return r; };
  }
  setTimeout(() => { try{ ensureShell(); }catch(e){} }, 1500);
})();
