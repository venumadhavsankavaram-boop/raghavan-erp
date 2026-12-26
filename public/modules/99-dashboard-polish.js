/* Dashboard polish for Admin / Principal - LOOK ONLY. No figure, formula or switch is changed; every card still shows the same number.
   1. The seven money cards fill their rows evenly (Grand Total spans two columns instead of leaving a gap) and get a heading.
   2. The long money / student analytics are grouped under two "Show more" bars, so the first screen is what matters today.
      The choice is remembered on this device. Nothing is deleted; one tap opens a group.
   3. A line under the category donut explains why its total can be higher than "Total Fee Collected" (it also counts inventory sales).
   Roles & Permissions still decides which sections a role sees: hidden sections stay hidden whichever way a group is opened. */
(function(){
  const $ = id => document.getElementById(id);
  const isMgr = () => { try{ return typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Admin' || currentUser.role === 'Principal'); }catch(e){ return false; } };
  const KEY = 'dashGroupsOpen';
  const load = () => { try{ return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }catch(e){ return {}; } };
  const save = o => { try{ localStorage.setItem(KEY, JSON.stringify(o)); }catch(e){} };

  function css(){
    if($('dpCss')) return;
    const st = document.createElement('style'); st.id = 'dpCss';
    st.textContent = `
      @media (min-width:900px){ #view-dashboard .dh-card.grandtotal{grid-column:span 2} }
      #view-dashboard [data-dpg].dp-off{display:none !important}
      .dp-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin:6px 0 16px;padding:12px 16px;border:1px dashed rgba(33,26,78,.25);border-radius:14px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left}
      .dp-bar:hover{background:rgba(33,26,78,.04)}.dp-bar b{font-size:.95rem}.dp-bar small{opacity:.7;display:block;font-weight:400}.dp-bar .ch{font-size:1.1rem;opacity:.7}
      .dp-note{font-size:.76rem;opacity:.75;margin:6px 2px 0}`;
    document.head.appendChild(st);
  }

  // blocks that belong to a group (the section title in front of a block goes with it)
  const GROUPS = [
    { id: 'money', title: 'more money detail', sub: 'Collection overview and fee / bus / stock / hostel breakdown', sel: ['overview-panel', 'cat-donut-panel', 'cat-grid'] },
    { id: 'students', title: 'student demographics', sub: 'Enrollment by class, gender and more', sel: ['demo-grid'] },
  ];

  function apply(){
    if(!isMgr()) return;
    const root = $('view-dashboard'); if(!root || !root.querySelector('.dash-hero-stats')) return;
    css();
    const state = load();
    const kids = Array.from(root.children);
    // heading in front of the money cards
    const hero = root.querySelector('.dash-hero-stats');
    if(hero && !(hero.previousElementSibling && hero.previousElementSibling.classList.contains('dash-section-title'))){
      const t = document.createElement('div'); t.className = 'dash-section-title'; t.innerHTML = '<div><span class="eyebrow-sm">This academic year</span><h3>Fees &amp; Money</h3></div>';
      hero.insertAdjacentElement('beforebegin', t);
    }
    GROUPS.forEach(g => {
      if(root.querySelector('.dp-bar[data-g="' + g.id + '"]')) return;
      const blocks = Array.from(root.children).filter(k => g.sel.some(c => k.classList.contains(c)));
      if(!blocks.length) return;
      const members = new Set();
      blocks.forEach(b => { members.add(b); const p = b.previousElementSibling; if(p && p.classList.contains('dash-section-title')) members.add(p); });
      members.forEach(m => m.setAttribute('data-dpg', g.id));
      const first = Array.from(root.children).find(k => members.has(k));
      const bar = document.createElement('button'); bar.type = 'button'; bar.className = 'dp-bar'; bar.setAttribute('data-g', g.id);
      const paint = () => {
        const open = !!state[g.id];
        members.forEach(m => m.classList.toggle('dp-off', !open));
        bar.innerHTML = `<span><b>${open ? 'Hide' : 'Show'} ${g.title}</b><small>${g.sub}</small></span><span class="ch">${open ? '▴' : '▾'}</span>`;
        bar.setAttribute('aria-expanded', open ? 'true' : 'false');
      };
      bar.onclick = () => { state[g.id] = !state[g.id]; save(state); paint(); };
      first.insertAdjacentElement('beforebegin', bar); paint();
    });
    // why the donut total can be larger than the "Total Fee Collected" card
    const donut = root.querySelector('.cat-donut-legend');
    if(donut && !donut.querySelector('.dp-note')){
      const n = document.createElement('div'); n.className = 'dp-note';
      n.textContent = 'This total also counts inventory sales, so it can be higher than "Total Fee Collected" above.';
      donut.appendChild(n);
    }
    if(typeof dashApplyAccess === 'function') try{ dashApplyAccess(); }catch(e){}
  }
  window.dashboardPolish = apply;
  if(typeof window.renderDashboard === 'function'){
    const o = window.renderDashboard;
    window.renderDashboard = async function(){ const r = await o.apply(this, arguments); setTimeout(apply, 30); return r; };
  }
})();
