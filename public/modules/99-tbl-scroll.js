/* Phone tables - on a narrow screen, any table that is wider than the screen gets its own sideways scroll
   instead of pushing the whole page wider. Presentation only: nothing is changed on big screens, no data or
   rule is touched, and tables that already scroll (inside .table-wrap and similar) are left alone. */
(function(){
  'use strict';
  const MQ = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
  if(!MQ) return;
  const st = document.createElement('style');
  st.textContent = '.tbl-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}';
  document.head.appendChild(st);
  function scrolls(el){
    for(let n = el.parentElement; n && n !== document.body; n = n.parentElement){
      const o = getComputedStyle(n).overflowX;
      if(o === 'auto' || o === 'scroll') return true;
      if(n.classList && n.classList.contains('main')) break;
    }
    return false;
  }
  let busy = false, queued = false;
  function run(){
    queued = false;
    if(!MQ.matches || busy) return;
    busy = true;
    try{
      document.querySelectorAll('.main table').forEach(t => {
        if(t.dataset.noScrollWrap || t.closest('.tbl-scroll') || t.closest('[data-print-area]')) return;
        const host = t.parentElement; if(!host) return;
        if(t.scrollWidth <= host.clientWidth + 1) return;   // fits: leave it exactly as it is
        if(scrolls(t)) return;
        const w = document.createElement('div'); w.className = 'tbl-scroll';
        host.insertBefore(w, t); w.appendChild(t);
      });
    }catch(e){}
    busy = false;
  }
  function later(){ if(queued) return; queued = true; setTimeout(run, 250); }
  document.addEventListener('DOMContentLoaded', () => {
    const m = document.querySelector('.main') || document.body;
    new MutationObserver(later).observe(m, { childList: true, subtree: true });
    window.addEventListener('resize', later);
    later();
  });
})();
