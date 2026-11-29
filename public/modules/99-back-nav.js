/* ===== Back button for every screen =====
   When you jump from one screen to another (for example Parent Desk -> Full profile), a "Back to <screen>" bar appears at the top of the page,
   and the phone / browser Back button does the same. The screen you left is shown again exactly as you left it.
   Only the order of screens is remembered here; nothing is saved to the server and no screen's own logic is changed. */
(function(){
  if(window.__backNavInstalled) return; window.__backNavInstalled = true;
  const stack = []; let cur = null, going = false;
  const MAX = 25;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function activeView(){
    try{
      const b = document.querySelector('.sb-link.active'); const m = b && /switchView\('([^']+)'\)/.exec(b.getAttribute('onclick') || '');
      return m ? m[1] : 'dashboard';
    }catch(e){ return 'dashboard'; }
  }
  function label(v){
    try{
      const b = document.querySelector('.sb-link[onclick*="switchView(\'' + v + '\')"]');
      if(b){ const t = (b.cloneNode(true)); t.querySelectorAll('svg,.sb-badge,.badge,.sb-count').forEach(x => x.remove()); const s = t.textContent.replace(/\s+/g, ' ').trim(); if(s) return s; }
    }catch(e){}
    return String(v).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
  }
  function css(){
    if(document.getElementById('bnCss')) return; const s = document.createElement('style'); s.id = 'bnCss';
    s.textContent = '#bnBar{position:sticky;top:0;z-index:60;padding:8px 0 6px;background:transparent}#bnBar button{display:inline-flex;align-items:center;gap:8px;border:2px solid var(--line,#cfd6e6);background:var(--card,#fff);color:inherit;border-radius:99px;padding:8px 16px;font:inherit;font-weight:700;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.12)}#bnBar button:hover{border-color:var(--teal,#188f86)}';
    document.head.appendChild(s);
  }
  function host(){ const d = document.getElementById('view-dashboard'); return d ? d.parentNode : null; }
  function paint(){
    try{
      css(); let bar = document.getElementById('bnBar'); const h = host();
      if(!stack.length || !h){ if(bar) bar.remove(); return; }
      if(!bar){ bar = document.createElement('div'); bar.id = 'bnBar'; h.insertBefore(bar, h.firstChild); }
      else if(bar.parentNode !== h || h.firstChild !== bar){ h.insertBefore(bar, h.firstChild); }
      const prev = stack[stack.length - 1];
      bar.innerHTML = '<button type="button" id="bnBtn">← Back to ' + esc(label(prev)) + '</button>';
      document.getElementById('bnBtn').onclick = goBack;
    }catch(e){}
  }
  function goBack(){
    if(!stack.length) return false;
    const prev = stack.pop(); going = true;
    try{ window.switchView(prev); }catch(e){}
    going = false; cur = prev; paint();
    try{ window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }catch(e){}
    return true;
  }
  const orig = window.switchView;
  if(typeof orig !== 'function') return;
  window.switchView = function(view){
    if(cur === null) cur = activeView();
    const prev = cur;
    const r = orig.apply(this, arguments);
    if(!going && prev && prev !== view){
      stack.push(prev); if(stack.length > MAX) stack.shift();
      try{ history.pushState({ bn: 1 }, '', location.href); }catch(e){}
    }
    cur = view; paint(); return r;
  };
  window.addEventListener('popstate', () => { if(stack.length) goBack(); });
  window.goBackScreen = goBack;
})();
