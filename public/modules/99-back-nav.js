/* ===== Back button for every screen =====
   When you jump from one screen to another (for example Parent Desk -> Full profile), a "Back to <screen>" bar appears at the top of the page,
   and the phone / browser Back button does the same. The screen you left is shown again exactly as you left it.
   Only the order of screens is remembered here; nothing is saved to the server and no screen's own logic is changed. */
(function(){
  if(window.__backNavInstalled) return; window.__backNavInstalled = true;
  const stack = []; let cur = null, going = false;   // stack entries: { v: screen, y: scroll position }
  const MAX = 25;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function activeView(){
    try{
      const b = document.querySelector('.sb-link.active'); const m = b && /switchView\('([^']+)'\)/.exec(b.getAttribute('onclick') || '');
      return m ? m[1] : 'dashboard';
    }catch(e){ return 'dashboard'; }
  }
  const NAMES = { dashboard: 'Dashboard', parentdesk: 'Parent Desk', admissions: 'Manage Student', attendance: 'Attendance', fees: 'Fees', managefee: 'Manage Fee', exams: 'Exams', result: 'Result', timetable: 'Timetable', inbox: 'Inbox', announcements: 'Communications', appearance: 'Appearance', insights: 'Smart Insights' };
  function label(v){
    if(NAMES[v]) return NAMES[v];
    try{
      const b = document.querySelector('.sb-link[onclick="switchView(\'' + v + '\')"]');
      if(b){ const s = Array.from(b.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim(); if(s) return s; }
    }catch(e){}
    return String(v).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
  }
  function css(){
    if(document.getElementById('bnCss')) return; const s = document.createElement('style'); s.id = 'bnCss';
    s.textContent = '#bnBar{position:sticky;top:0;z-index:60;padding:6px 0 4px;background:transparent}#bnBar button{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border,#cfd6e6);background:var(--white,#fff);color:var(--ink,inherit);border-radius:99px;padding:5px 13px 5px 10px;font:inherit;font-size:.84rem;font-weight:600;cursor:pointer;box-shadow:0 1px 6px rgba(0,0,0,.08)}#bnBar button b{font-weight:800;color:var(--magenta,#188f86)}#bnBar button:hover{border-color:var(--magenta,#188f86)}';
    document.head.appendChild(s);
  }
  function host(){ const d = document.getElementById('view-dashboard'); return d ? d.parentNode : null; }
  function paint(){
    try{
      css(); let bar = document.getElementById('bnBar'); const h = host();
      if(!stack.length || !h){ if(bar) bar.remove(); return; }
      if(!bar){ bar = document.createElement('div'); bar.id = 'bnBar'; h.insertBefore(bar, h.firstChild); }
      else if(bar.parentNode !== h || h.firstChild !== bar){ h.insertBefore(bar, h.firstChild); }
      const prev = stack[stack.length - 1].v;
      bar.innerHTML = '<button type="button" id="bnBtn" title="Back to ' + esc(label(prev)) + '">‹ Back · <b>' + esc(label(prev)) + '</b></button>';
      document.getElementById('bnBtn').onclick = goBack;
    }catch(e){}
  }
  function goBack(){
    if(!stack.length) return false;
    const e = stack.pop(); going = true;
    try{ if(cur === 'admissions' && typeof admissionsView !== 'undefined' && admissionsView === 'profile' && typeof backFromProfile === 'function') backFromProfile(); }catch(x){}
    try{ window.switchView(e.v); }catch(x){}
    going = false; cur = e.v; paint();
    try{ window.scrollTo({ top: e.y || 0, left: 0, behavior: 'instant' }); }catch(x){}
    return true;
  }
  const orig = window.switchView;
  if(typeof orig !== 'function') return;
  window.switchView = function(view){
    if(cur === null) cur = activeView();
    const prev = cur;
    const y0 = window.pageYOffset || 0;
    const r = orig.apply(this, arguments);
    if(!going && prev && prev !== view){
      if(stack.length && stack[stack.length - 1].v === view){ stack.pop(); }   // going to where you just came from counts as Back, so two screens never ping-pong
      else{
        stack.push({ v: prev, y: y0 }); if(stack.length > MAX) stack.shift();
        try{ history.pushState({ bn: 1 }, '', location.href); }catch(e){}
      }
    }
    cur = view; paint(); return r;
  };
  window.addEventListener('popstate', () => { if(stack.length) goBack(); });
  window.goBackScreen = goBack;
})();
