/* =========================================================================
   Student / Parent portal — same friendly look as the Teacher portal.
   Look only: greeting banner, big task tiles (English / Telugu), softer cards, a bottom bar on phones.
   It adds nothing to what a parent or student can see or do: tiles open the same tabs, honour the same
   Admin Tools > Parent portal on/off switches, and the original cards stay below the tiles.
   ========================================================================= */
(function(){
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isParent = () => { try { return !!currentUser && (currentUser.role === 'Student' || currentUser.role === 'Parent'); } catch(e){ return false; } };
  const lang = () => { try{ if(typeof window.portalLang === 'function') return window.portalLang(); }catch(e){} let l = ''; try{ l = localStorage.getItem('portalLang') || ''; }catch(e){} return l === 'te' ? 'te' : 'en'; };
  const pick = (en, te) => lang() === 'te' ? te : en;

  // [tab id, icon, colour, English, Telugu, hint (en), hint (te)]
  const TILES = [
    ['fees',          '💳', '#e53935', 'Fees',               'ఫీజులు',          'View and pay',            'చెల్లింపులు చూడండి'],
    ['marks',         '📝', '#2f6fed', 'Marks',              'మార్కులు',        'Results and report cards', 'ఫలితాలు & రిపోర్టులు'],
    ['syllabushw',    '📔', '#e8710a', 'Homework',           'హోంవర్క్',        'Homework and syllabus',   'హోంవర్క్ & సిలబస్'],
    ['classinfo',     '🗓️', '#455a64', 'Timetable & Exams',   'టైమ్‌టేబుల్ & పరీక్షలు', 'Exam dates and classes',    'తరగతులు & టీచర్లు'],
    ['onlineexam',    '⏱️', '#00838f', 'Online Exams',       'ఆన్‌లైన్ పరీక్షలు', 'Take your tests',         'పరీక్షలు రాయండి'],
    ['material',      '📚', '#7b3fe4', 'Study Material',     'స్టడీ మెటీరియల్', 'Notes and videos',         'నోట్స్ & వీడియోలు'],
    ['contact',       '💬', '#3949ab', 'Messages',           'సందేశాలు',        'Talk to a teacher',       'టీచర్‌తో మాట్లాడండి'],
    ['notices',       '📌', '#d84315', 'Notices',            'ప్రకటనలు',        'School announcements',    'పాఠశాల ప్రకటనలు'],
    ['notifications', '🔔', '#f9a825', 'Updates',            'అప్‌డేట్స్',       'Attendance and alerts',   'హాజరు & అలర్ట్‌లు'],
    ['profile',       '👤', '#6d4c41', 'Profile',            'ప్రొఫైల్',         'Details and documents',   'వివరాలు & పత్రాలు'],
  ];
  let tabsCfg = {}, cfgAt = 0;
  async function loadCfg(){
    if(Date.now() - cfgAt < 30000) return;
    try{ const r = await fetch('/api/kv/portal-settings', { credentials: 'include' }); if(r.ok){ const v = await r.json(); tabsCfg = (v && typeof v.tabs === 'object' && v.tabs) || {}; } }catch(e){}
    cfgAt = Date.now();
  }
  const tabOn = id => tabsCfg[id] !== false;
  window.ppGo = id => { try{ switchMyProfileTab(id); }catch(e){ console.error(e); } };
  window.ppLang = () => { try{ if(typeof portalToggleLang === 'function') portalToggleLang(); }catch(e){} };

  function css(){
    if($('ppCss')) return;
    const s = document.createElement('style'); s.id = 'ppCss';
    s.textContent = `
      .pp-hero{position:relative;overflow:hidden;border-radius:22px;padding:22px 24px;margin-bottom:18px;color:#fff;
        background:linear-gradient(120deg,#0f766e 0%,#2f6fed 55%,#7b3fe4 100%);box-shadow:0 10px 30px rgba(47,111,237,.25);}
      .pp-hero:after{content:"";position:absolute;right:-60px;top:-60px;width:220px;height:220px;border-radius:50%;background:rgba(255,255,255,.10);}
      .pp-hero:before{content:"";position:absolute;right:70px;bottom:-80px;width:160px;height:160px;border-radius:50%;background:rgba(255,255,255,.08);}
      .pp-hero h2{margin:0 0 4px;font-size:1.6rem;color:#fff;position:relative;z-index:1;}
      .pp-hero .pp-sub{opacity:.92;font-size:.95rem;position:relative;z-index:1;}
      .pp-chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;position:relative;z-index:1;}
      .pp-chip{background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.28);color:#fff;border-radius:999px;padding:5px 12px;font-size:.8rem;font-weight:600;font-family:inherit;}
      button.pp-chip{cursor:pointer;} button.pp-chip:hover{background:rgba(255,255,255,.3);}
      .pp-sec{margin:0 0 18px;} .pp-sec>h3{margin:0 0 10px;font-size:1.05rem;color:#14325c;}
      .pp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;}
      .pp-tile{text-align:left;background:#fff;border:1px solid #e6ebf5;border-radius:18px;padding:14px;cursor:pointer;min-height:108px;display:flex;flex-direction:column;gap:4px;
        transition:transform .15s ease,box-shadow .15s ease;box-shadow:0 2px 8px rgba(20,50,92,.05);font-family:inherit;}
      .pp-tile:hover{transform:translateY(-3px);box-shadow:0 10px 22px rgba(20,50,92,.12);} .pp-tile:active{transform:scale(.98);}
      .pp-ic{width:42px;height:42px;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:1.35rem;color:#fff;margin-bottom:4px;}
      .pp-tile b{font-size:.95rem;color:#14325c;line-height:1.2;} .pp-tile span.pp-h{font-size:.75rem;color:#667;line-height:1.25;}
      .sh-wrap .sh-top,.sh-wrap .sh-quick{display:none;}
      .sh-wrap .sh-card{border-radius:18px;box-shadow:0 2px 8px rgba(20,50,92,.05);}
      .pp-more>h3{margin:6px 0 10px;font-size:1.05rem;color:#14325c;}

      .pp-child{display:inline-flex;align-items:center;gap:8px;margin-top:10px;background:rgba(255,255,255,.95);color:#14325c;border-radius:14px;padding:7px 12px;font-weight:700;font-size:.9rem;position:relative;z-index:1;}
      .pp-child i{font-style:normal;width:26px;height:26px;border-radius:50%;background:linear-gradient(135deg,#2f6fed,#7b3fe4);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:.8rem;}
      .pp-child small{font-weight:500;color:#667;}
      .pp-more>h3{margin:4px 0 10px;font-size:1.05rem;color:#14325c;}
      #ppHero + .pp-more + .sh-grid{margin-bottom:20px;}
      #view-myprofile .sh-card{box-shadow:0 4px 14px rgba(20,50,92,.07);border:1px solid #e9eef8;border-left-width:6px;}
      #view-myprofile .sh-card .sh-big{font-size:1.7rem;font-weight:800;letter-spacing:-.01em;}
      #ppDock{display:none;}
      @media (max-width:760px){
        .pp-grid{grid-template-columns:repeat(3,1fr);gap:8px;}
        .pp-tile{min-height:104px;justify-content:flex-start;padding:12px 6px;align-items:center;text-align:center;gap:6px;border-radius:16px;}
        .pp-tile span.pp-h{display:none;} .pp-tile b{font-size:.78rem;} .pp-ic{width:46px;height:46px;font-size:1.45rem;margin-bottom:0;}
        #view-myprofile .topbar{display:none;}
        #view-myprofile .sh-grid{grid-template-columns:1fr;gap:10px;}
        #view-myprofile .sh-card{padding:12px 14px;border-radius:16px;gap:4px;}
        #view-myprofile .sh-card .sh-big{font-size:1.3rem;line-height:1.2;}
        #view-myprofile .sh-card .sh-h{font-size:.82rem;} #view-myprofile .sh-card .sh-h i{font-size:1.1rem;}
        #view-myprofile .sh-card .sh-sub,#view-myprofile .sh-card p{font-size:.82rem;}
        #view-myprofile .sh-card button{padding:8px 14px;font-size:.82rem;border-radius:10px;align-self:flex-start;}
        .pp-hero{padding:18px 16px;border-radius:18px;} .pp-hero h2{font-size:1.3rem;}
        #view-myprofile .mf-tabs{display:none;}
        body.pp-on{padding-bottom:0;} body.pp-on .sidebar{padding-bottom:calc(78px + env(safe-area-inset-bottom)) !important;} body.pp-on .main{padding-bottom:calc(96px + env(safe-area-inset-bottom)) !important;} body.pp-on .toast{left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));text-align:center;} body.pp-on .mo-sync-badge{bottom:calc(72px + env(safe-area-inset-bottom));} body.pp-on .mo-import-progress{bottom:calc(76px + env(safe-area-inset-bottom));}
        #ppDock{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:900;background:#fff;border-top:1px solid #e3e8f3;box-shadow:0 -6px 20px rgba(20,50,92,.10);padding:6px 6px calc(6px + env(safe-area-inset-bottom));justify-content:space-around;}
        #ppDock button{flex:1;background:none;border:0;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:.68rem;color:#52607a;padding:5px 2px;border-radius:12px;font-family:inherit;}
        #ppDock button .d{font-size:1.25rem;line-height:1;} #ppDock button.on{color:#2f6fed;font-weight:700;background:#eef3ff;}
      }
    `;
    document.head.appendChild(s);
  }

  /* ---------- home: banner + tiles above the original cards ---------- */
  let painting = false;
  async function paint(force){
    if(!isParent() || painting) return;
    const wrap = document.querySelector('#myProfileBody .sh-wrap'); if(!wrap) return;
    if(!force && $('ppHero')) return;
    painting = true;
    try{
      await loadCfg(); css(); document.body.classList.add('pp-on');
      Array.from(wrap.children).forEach(c => { if(c.id === 'ppHero' || c.id === 'ppTiles') c.remove(); });
      // reuse what the original header already worked out (name, class, teacher) — nothing is recomputed here
      const h2 = wrap.querySelector('.sh-top h2'), p = wrap.querySelector('.sh-top p');
      const name = h2 ? h2.textContent.trim() : pick('Hello', 'నమస్కారం');
      const sub = p ? p.textContent.trim() : '';
      const parts = sub.split(' · ');
      const chips = [];
      if(parts[0]) chips.push(`<span class="pp-chip">🎓 ${esc(parts[0])}</span>`);
      if(parts[1]) chips.push(`<span class="pp-chip">${esc(parts[1])}</span>`);
      if(parts[2]) chips.push(`<span class="pp-chip">👩‍🏫 ${esc(parts[2])}</span>`);
      chips.push(`<button type="button" class="pp-chip" onclick="ppLang()">🌐 ${lang() === 'te' ? 'English' : 'తెలుగు'}</button>`);
      const hero = `<div class="pp-hero" id="ppHero"><h2>${esc(name)} 👋</h2><div class="pp-sub">${esc(new Date().toLocaleDateString(lang() === 'te' ? 'te-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</div><div class="pp-chips">${chips.join('')}</div></div>`;
      const tiles = TILES.filter(t => tabOn(t[0]) && $('mptab-' + t[0])).map(t => `<button type="button" class="pp-tile" onclick="ppGo('${t[0]}')"><div class="pp-ic" style="background:${t[2]};">${t[1]}</div><b>${esc(pick(t[3], t[4]))}</b><span class="pp-h">${esc(pick(t[5], t[6]))}</span></button>`).join('');
      wrap.insertAdjacentHTML('afterbegin', hero + `<div class="pp-sec" id="ppTiles"><h3>${esc(pick('Quick links', 'త్వరిత లింకులు'))}</h3><div class="pp-grid">${tiles}</div></div>`);
      const g = wrap.querySelector('.sh-grid');
      let more = wrap.querySelector('.pp-more');
      if(g && !more){ g.insertAdjacentHTML('beforebegin', `<div class="pp-more"><h3>${esc(pick('Today at a glance', 'ఈరోజు ముఖ్యాంశాలు'))}</h3></div>`); more = wrap.querySelector('.pp-more'); }
      // child's full name, surname first
      try{
        const stu = (typeof students !== 'undefined' && currentUser && currentUser.linkedStudentId) ? students.find(x => x.id === currentUser.linkedStudentId) : null;
        const heroEl = $('ppHero');
        if(stu && heroEl && !heroEl.querySelector('.pp-child')){
          const full = ((stu.lastName || '') + ' ' + (stu.firstName || '')).trim();
          const sub = heroEl.querySelector('.pp-sub');
          const html = `<div class="pp-child"><i>${esc((stu.lastName || stu.firstName || '?').charAt(0).toUpperCase())}</i><span>${esc(full)}${stu.admissionNo ? ` <small>· ${esc(pick('Adm', 'అడ్మిషన్'))} ${esc(stu.admissionNo)}</small>` : ''}</span></div>`;
          if(sub) sub.insertAdjacentHTML('afterend', html);
        }
      }catch(e){}
      // facts first: hero, then today at a glance, then the quick links
      const heroNode = $('ppHero');
      if(heroNode && more && g){ heroNode.after(more); more.after(g); }
    }finally{ painting = false; }
  }

  /* ---------- phone bottom bar ---------- */
  const DOCK = [['home', '🏠', 'Home', 'హోమ్'], ['fees', '💳', 'Fees', 'ఫీజులు'], ['marks', '📝', 'Marks', 'మార్కులు'], ['syllabushw', '📔', 'Homework', 'హోంవర్క్'], ['contact', '💬', 'Messages', 'సందేశాలు']];
  function dock(){
    if(!isParent()){ const d = $('ppDock'); if(d) d.remove(); document.body.classList.remove('pp-on'); return; }
    css(); document.body.classList.add('pp-on');
    let d = $('ppDock');
    if(!d){ d = document.createElement('div'); d.id = 'ppDock'; document.body.appendChild(d); }
    const items = DOCK.filter(i => i[0] === 'home' || tabOn(i[0]));
    const cur = (typeof myProfileTab !== 'undefined') ? myProfileTab : 'home';
    const sig = items.map(i => i[0]).join() + lang() + cur;
    if(d.dataset.sig === sig) return;
    d.dataset.sig = sig;
    d.innerHTML = items.map(i => `<button type="button" class="${i[0] === cur ? 'on' : ''}" onclick="ppGo('${i[0]}')"><span class="d">${i[1]}</span><span class="l">${esc(pick(i[2], i[3]))}</span></button>`).join('');
  }

  /* ---------- hooks ---------- */
  let obs = null;
  function watch(){
    const body = $('myProfileBody'); if(!body || obs) return;
    obs = new MutationObserver(() => { if(!painting && body.querySelector('.sh-wrap') && !$('ppHero')) paint(false); });
    obs.observe(body, { childList: true });
  }
  if(typeof window.switchMyProfileTab === 'function'){
    const o = window.switchMyProfileTab;
    window.switchMyProfileTab = function(tab){
      const r = o.apply(this, arguments);
      if(isParent()){ try{ setTimeout(dock, 50); watch(); }catch(e){} }
      return r;
    };
  }
  if(typeof window.portalToggleLang === 'function'){
    const o = window.portalToggleLang;
    window.portalToggleLang = function(){ const r = o.apply(this, arguments); setTimeout(() => { const d = $('ppDock'); if(d) delete d.dataset.sig; dock(); paint(true); }, 400); return r; };
  }
  setInterval(() => { if(isParent()){ loadCfg(); dock(); watch(); const w = document.querySelector('#myProfileBody .sh-wrap'); if(w && !$('ppHero') && !painting) paint(false); /* safety net: if the page was drawn before the watcher started, still build the new layout */ } else if($('ppDock')) dock(); }, 2000);
})();
