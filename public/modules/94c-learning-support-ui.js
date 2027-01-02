/* ===== Learning Support (optional add-on) =====
   Spot children who are falling behind early, find the real gap by skill level, put them in small groups with a plan,
   make the teacher's follow-up one tap, and prove with a re-test that it worked.
   Screens: Today · Watch list · Plans · Groups · Level checks · Dashboard (Principal) · Settings (Admin).
   Every rule is decided by the server (addons/learning-support.js); this screen shows the state and sends the requests. */
(function(){
  window.LS_UI = true;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };
  const dmy = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
  const hdr = () => Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {});
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: hdr(), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok){ const e = new Error(j.error || 'Something went wrong.'); e.problems = j.problems; e.off = !!j.off; e.status = r.status; throw e; }
    return j;
  }
  const S = { tab: 'today', d: null, loading: false, f: { sev: '', cls: '', q: '', subj: '', plan: 'open', wp: 'none' }, dash: null, roster: null, screen: { cls: '', sec: '', subj: 'English', skill: 'Reading', rows: [] } };
  const TABS = [['today', '🏠 Today'], ['watch', '👀 Watch list'], ['plans', '📋 Plans'], ['groups', '👥 Groups'], ['levels', '🎯 Level checks'], ['stdtest', '🧪 Test bank'], ['review', '✅ Question Review'], ['dash', '📊 Dashboard'], ['settings', '⚙ Settings']];
  const SUBJ_ICON = { English: '🔤', Maths: '➗', Science: '🔬', Telugu: '📖', Hindi: '📖', Social: '🌏' };
  const focusName = (s, k) => s + (k ? ' ' + k : '');
  const L = () => (S.d && S.d.lists) || {};
  const can = a => !!(S.d && S.d.can && S.d.can[a]);

  function css(){
    if($('lsCss')) return; const st = document.createElement('style'); st.id = 'lsCss';
    st.textContent = `
    .ls-wrap{max-width:1180px;margin:0 auto;padding:4px 2px 40px}.ls-wrap h2{margin:0 0 2px}.ls-sub{margin:0 0 12px;opacity:.75;font-size:.92rem}
    .ls-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.ls-tabs button{border:2px solid var(--line,#cfd6e6);background:var(--card,#fff);border-radius:99px;padding:8px 16px;cursor:pointer;color:inherit;font:inherit;font-weight:600}
    .ls-tabs button.on{background:#188f86;border-color:#188f86;color:#fff}
    .ls-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:8px 0 14px}
    .ls-kpi{background:var(--card,#fff);border:1px solid var(--line,#e3e7f0);border-radius:14px;padding:12px 14px;cursor:pointer;text-align:left;font:inherit;color:inherit;min-width:0}
    .ls-kpi:hover{border-color:#188f86}.ls-kpi b{display:block;font-size:1.7rem;line-height:1.1}.ls-kpi span{font-size:.82rem;opacity:.75}.ls-kpi.warn b{color:#d63a5a}.ls-kpi.good b{color:#188f86}
    .ls-card{background:var(--card,#fff);border:1px solid var(--line,#e3e7f0);border-left:6px solid #188f86;border-radius:14px;padding:12px 14px;margin:10px 0;min-width:0}
    .ls-card.hi{border-left-color:#d63a5a}.ls-card.med{border-left-color:#e0a21b}.ls-card.late{border-left-color:#d63a5a}.ls-card.done{border-left-color:#7a8aa0;opacity:.85}
    .ls-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ls-row.sp{justify-content:space-between}
    .ls-chip{display:inline-block;padding:2px 9px;border-radius:99px;background:rgba(0,0,0,.07);font-size:.78rem;margin:2px 4px 2px 0}
    .ls-chip.r{background:#fde4ea;color:#a3163a}.ls-chip.y{background:#fdf1d3;color:#8a5d00}.ls-chip.g{background:#d9f3ef;color:#0f6a63}.ls-chip.b{background:#e3ebfb;color:#27437d}
    .ls-btn{border:0;border-radius:10px;padding:8px 14px;background:#188f86;color:#fff;font:inherit;font-weight:600;cursor:pointer}.ls-btn.alt{background:var(--card,#fff);color:inherit;border:1px solid var(--line,#cfd6e6)}
    .ls-btn.red{background:#d63a5a}.ls-btn.sm{padding:5px 10px;font-size:.84rem}.ls-btn:disabled{opacity:.5;cursor:default}
    .ls-card small,.ls-muted{opacity:.75}.ls-dots{display:inline-flex;gap:4px;vertical-align:middle}.ls-dots i{width:14px;height:14px;border-radius:50%;display:inline-block;border:2px solid #aab4c4}
    .ls-dots i.b{background:#188f86;border-color:#188f86}.ls-dots i.s{background:#e0a21b;border-color:#e0a21b}.ls-dots i.w{background:#d63a5a;border-color:#d63a5a}.ls-dots i.a{background:transparent;border-style:dashed}
    .ls-filters{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.ls-filters input,.ls-filters select,.ls-form input,.ls-form select,.ls-form textarea,.ls-card input,.ls-card select,.ls-card textarea{font:inherit;padding:8px;border-radius:9px;border:1px solid var(--line,#cfd6e6);box-sizing:border-box;max-width:100%;background:var(--card,#fff);color:inherit}
    .ls-form label{display:block;font-weight:600;font-size:.86rem;margin:10px 0 3px}.ls-form textarea{width:100%;min-height:90px}.ls-form input[type=text],.ls-form select{width:100%}
    .ls-ov{position:fixed;inset:0;background:rgba(10,20,40,.55);z-index:9000;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 10px}
    .ls-modal{background:var(--card,#fff);color:var(--ink,#1c2740);border-radius:16px;max-width:640px;width:100%;padding:18px 18px 16px;position:relative;box-shadow:0 20px 60px rgba(0,0,0,.35)}
    .ls-modal.wide{max-width:900px}.ls-x{position:absolute;right:12px;top:8px;border:0;background:none;font-size:1.6rem;cursor:pointer;color:inherit}
    .ls-t{width:100%;border-collapse:collapse;font-size:.9rem}.ls-t td,.ls-t th{padding:7px 6px;border-bottom:1px solid var(--line,#eef0f5);text-align:left;vertical-align:middle}.ls-wr{overflow-x:auto}
    .ls-seg{display:inline-flex;border:1px solid var(--line,#cfd6e6);border-radius:10px;overflow:hidden}.ls-seg button{border:0;background:var(--card,#fff);padding:7px 11px;cursor:pointer;font:inherit;color:inherit;border-right:1px solid var(--line,#cfd6e6)}
    .ls-seg button:last-child{border-right:0}.ls-seg button.on.b{background:#188f86;color:#fff}.ls-seg button.on.s{background:#e0a21b;color:#fff}.ls-seg button.on.w{background:#d63a5a;color:#fff}.ls-seg button.on.p{background:#27437d;color:#fff}
    .ls-guide{background:rgba(24,143,134,.08);border-radius:10px;padding:8px 10px;font-size:.84rem;margin:6px 0}.ls-bar{height:10px;border-radius:99px;background:rgba(0,0,0,.08);overflow:hidden}.ls-bar i{display:block;height:100%;background:#188f86}
    .ls-ready{list-style:none;padding:0;margin:8px 0}.ls-ready li{padding:3px 0}.ls-ready li:before{content:'✗ ';color:#d63a5a;font-weight:700}.ls-ready li.ok:before{content:'✓ ';color:#188f86}
    .ls-empty{padding:26px 12px;text-align:center;opacity:.75}.ls-lv{display:inline-block;min-width:26px;text-align:center;border-radius:8px;padding:1px 6px;font-weight:700;background:#e3ebfb;color:#27437d}
    .ls-lv.l1,.ls-lv.l2{background:#fde4ea;color:#a3163a}.ls-lv.l3{background:#fdf1d3;color:#8a5d00}.ls-lv.l4,.ls-lv.l5{background:#d9f3ef;color:#0f6a63}
    .ls-goal{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line,#eef0f5)}.ls-goal:last-child{border-bottom:0}.ls-goal .ls-bar{flex:1;min-width:120px}
    .ls-banner{background:#fde4ea;color:#7a1030;border-radius:12px;padding:10px 14px;margin:0 0 12px;font-weight:600}.ls-banner.ok{background:#d9f3ef;color:#0f6a63}.ls-banner.info{background:#e3ebfb;color:#27437d}
    .ls-adv{border-left:6px solid #e0a21b;background:var(--card,#fff);border-radius:12px;padding:10px 14px;margin:8px 0;border-top:1px solid var(--line,#e3e7f0);border-right:1px solid var(--line,#e3e7f0);border-bottom:1px solid var(--line,#e3e7f0)}.ls-adv.high{border-left-color:#d63a5a}.ls-adv b{display:block}.ls-adv .do{margin-top:4px;color:#0f6a63;font-weight:600}
    .ls-nb{display:inline-block;min-width:18px;padding:0 6px;border-radius:99px;background:#e0a21b;color:#fff;font-size:.74rem;font-weight:700;margin-left:6px;text-align:center}.ls-nb.red{background:#d63a5a}
    .ls-pc{background:linear-gradient(135deg,#e8f6f4,#fff);border:1px solid #bfe3de;border-radius:14px;padding:12px 14px;margin:0 0 12px}
    @media(max-width:640px){.ls-tabs button{padding:7px 11px;font-size:.88rem}.ls-btn{padding:9px 12px}.ls-modal{padding:14px 12px}}`;
    document.head.appendChild(st);
  }

  /* ---------- load + shell ---------- */
  async function load(){
    S.loading = true; S.dash = null; S.roster = null; draw();
    try{ S.d = await api('GET', '/api/learning-support/overview'); }
    catch(e){ S.d = { error: e.message, off: e.off }; }
    S.loading = false; draw();
  }
  window.lsReload = () => load();
  window.initLearnSupportView = function(){ css(); const v = $('view-learnsupport'); if(v && !v.dataset.lsInit){ v.dataset.lsInit = '1'; } return load(); };
  const visibleTabs = () => (S.d && S.d.reviewOnly) ? TABS.filter(t => t[0] === 'review') : TABS.filter(t => t[0] === 'dash' ? (can('manage') || can('approve')) : t[0] === 'settings' ? can('settings') : t[0] === 'levels' ? can('create') : t[0] === 'stdtest' ? can('manage') : t[0] === 'review' ? can('review') : true);
  function draw(){
    const v = $('view-learnsupport'); if(!v) return;
    const d = S.d;
    let body = '';
    if(S.loading && !d) body = '<div class="ls-empty">Loading…</div>';
    else if(!d) body = '';
    else if(d.error && !d.settings) body = `<div class="ls-card late"><b>${esc(d.error)}</b></div>`;
    else if(d.enabled === false) body = offCard();
    else {
      if(!visibleTabs().some(t => t[0] === S.tab)) S.tab = d.reviewOnly ? 'review' : 'today';
      body = `<div class="ls-tabs">${visibleTabs().map(t => `<button class="${S.tab === t[0] ? 'on' : ''}" onclick="lsTab('${t[0]}')">${t[1]}</button>`).join('')}</div><div id="lsBody">${tabBody()}</div>`;
    }
    v.innerHTML = `<div class="ls-wrap"><h2>🌱 Learning Support</h2><p class="ls-sub">Spot early · find the real gap · small groups with a plan · one-tap follow-up · prove it with a re-test.</p>${body}</div>`;
    try{ setBadge(); }catch(e){}
    if(d && d.enabled !== false && S.tab === 'dash' && !S.dash) loadDash();
  }
  function offCard(){
    const d = S.d;
    return `<div class="ls-card"><b>Learning Support is switched off.</b><p class="ls-muted">${d.can && d.can.settings ? 'When you switch it on, only you and the Principal can see and try it. Teachers will NOT see it until you also switch on "Teachers can use Learning Support" in Settings. Nothing is sent to parents.' : 'The Admin can switch it on in Learning Support → Settings.'}</p>
      ${d.can && d.can.settings ? `<button class="ls-btn" onclick="lsSwitch(true)">Switch ON</button>` : ''}</div>`;
  }
  window.lsSwitch = async function(on){ try{ await api('PUT', '/api/learning-support/settings', { enabled: on }); toast(on ? 'Learning Support is ON.' : 'Learning Support is OFF.'); await load(); }catch(e){ toast(e.message); } };
  window.lsTab = function(t){ S.tab = t; draw(); window.scrollTo({ top: 0 }); };
  window.lsGo = function(t, plan){ if(t === 'watch') S.f.wp = plan; else S.f.plan = plan; lsTab(t); };
  function tabBody(){ return ({ today: tToday, watch: tWatch, plans: tPlans, groups: tGroups, levels: tLevels, stdtest: tStd, review: () => (window.lsReviewBody ? window.lsReviewBody(S.d) : ''), dash: tDash, settings: tSettings }[S.tab] || tToday)(); }

  /* ---------- small renderers ---------- */
  const lvPill = n => n == null ? '<span class="ls-muted">—</span>' : `<span class="ls-lv l${n}">${n}</span>`;
  const sevChip = s => s === 'high' ? '<span class="ls-chip r">Needs urgent help</span>' : s === 'medium' ? '<span class="ls-chip y">Needs help</span>' : '<span class="ls-chip b">Keep an eye</span>';
  function dots(c){
    const list = (c.checkins || []).slice(0, 8).reverse();
    if(!list.length) return '<span class="ls-muted">no sessions yet</span>';
    return `<span class="ls-dots" title="Last sessions (oldest → newest): green better, amber same, red worse, dashed absent">${list.map(k => `<i class="${!k.present ? 'a' : k.progress === 'better' ? 'b' : k.progress === 'worse' ? 'w' : 's'}"></i>`).join('')}</span>`;
  }
  function statusChip(c){
    const f = c.follow || {};
    if(c.status === 'exited') return '<span class="ls-chip g">✓ Improved</span>';
    if(c.status === 'closed') return `<span class="ls-chip">Closed — ${esc(c.closeReason)}</span>`;
    if(c.status === 'paused') return '<span class="ls-chip y">Paused</span>';
    if(f.escalate === 'principal') return `<span class="ls-chip r">No note for ${f.quietDays} days — with the Principal</span>`;
    if(f.escalate === 'teacher') return `<span class="ls-chip y">Follow-up overdue by ${f.overdueBy} day${f.overdueBy === 1 ? '' : 's'}</span>`;
    if(f.reviewDue) return '<span class="ls-chip b">Re-test due</span>';
    if(f.stalled) return '<span class="ls-chip r">Not responding — try Tier 3</span>';
    return '<span class="ls-chip g">On track</span>';
  }
  const who = o => `${esc(o.name)} <small>· ${esc(o.className)}${o.section ? ' ' + esc(o.section) : ''}${o.rollNo ? ' · Roll ' + esc(o.rollNo) : ''}</small>`;


  /* ---------- goals (what each teacher must finish) and suggestions ---------- */
  const stClass = st => ({ done: 'g', ontrack: 'g', soon: 'y', overdue: 'r', open: 'b' }[st] || 'b');
  const dueTxt = g => g.state === 'done' ? 'Done ✓' : !g.due ? 'No deadline set yet' : g.days < 0 ? `${-g.days} day${g.days === -1 ? '' : 's'} overdue (was ${dmy(g.due)})` : g.days === 0 ? 'due today' : `due ${dmy(g.due)} (${g.days} days)`;
  function goalRows(g){
    const rows = [];
    rows.push(`<div class="ls-goal"><div style="min-width:210px"><b>1 · Check every child's skill level</b><br><small class="ls-muted">${g.screen.done} of ${g.screen.total} done</small></div><div class="ls-bar"><i style="width:${g.screen.pct}%"></i></div><span class="ls-chip ${stClass(g.screen.state)}">${dueTxt(g.screen)}</span>${g.screen.remaining ? `<button class="ls-btn sm" onclick="lsTab('levels')">Do it now</button>` : ''}</div>`);
    rows.push(`<div class="ls-goal"><div style="min-width:210px"><b>2 · Start a plan for every child who needs help</b><br><small class="ls-muted">${g.plan.urgent} urgent · ${g.plan.medium} need help — without a plan</small></div><div style="flex:1"></div><span class="ls-chip ${stClass(g.plan.state)}">${dueTxt(g.plan)}</span>${g.plan.remaining ? `<button class="ls-btn sm" onclick="lsGo('watch','none')">Open list</button>` : ''}</div>`);
    rows.push(`<div class="ls-goal"><div style="min-width:210px"><b>3 · Write a note after every session</b><br><small class="ls-muted">${g.active} running plan${g.active === 1 ? '' : 's'}</small></div><div style="flex:1"></div><span class="ls-chip ${g.followOverdue ? 'r' : 'g'}">${g.followOverdue ? g.followOverdue + ' overdue' : 'Up to date ✓'}</span>${g.followOverdue ? `<button class="ls-btn sm" onclick="lsGo('plans','late')">Open</button>` : ''}</div>`);
    rows.push(`<div class="ls-goal"><div style="min-width:210px"><b>4 · Re-test when it is due</b></div><div style="flex:1"></div><span class="ls-chip ${g.reviewsDue ? 'y' : 'g'}">${g.reviewsDue ? g.reviewsDue + ' due' : 'None due ✓'}</span>${g.reviewsDue ? `<button class="ls-btn sm" onclick="lsGo('plans','review')">Open</button>` : ''}</div>`);
    rows.push(`<div class="ls-goal"><div style="min-width:210px"><b>5 · Tell the parents</b></div><div style="flex:1"></div><span class="ls-chip ${g.untold ? 'y' : 'g'}">${g.untold ? g.untold + ' not told yet' : 'All told ✓'}</span>${g.untold ? `<button class="ls-btn sm" onclick="lsGo('plans','open')">Open</button>` : ''}</div>`);
    return rows.join('');
  }
  function goalsCard(){
    const d = S.d, gs = d.goals || [];
    const phase = (d.pilot || []).length ? `<div class="ls-banner info">First phase: Learning Support is running for ${esc(d.pilot.join(', '))} only.</div>` : '';
    if(can('manage')){
      const late = gs.filter(g => g.blocking);
      if(!d.settings.screenBy && !d.settings.planBy) return phase + `<div class="ls-banner info">No deadlines are set yet, so teacher goals are not being counted. ${can('settings') ? '<a href="#" onclick="lsTab(\'settings\');return false" style="color:inherit;text-decoration:underline">Set the deadlines in Settings</a>' : 'Ask the Admin to set the deadlines.'}</div>`;
      return phase + `<div class="ls-banner ${late.length ? '' : 'ok'}">${late.length ? `⚠ ${late.length} teacher${late.length === 1 ? ' is' : 's are'} behind on their goals — ${esc(late.slice(0, 4).map(g => g.name).join(', '))}${late.length > 4 ? '…' : ''}. ` : '✓ Every teacher is on track with their goals. '}<a href="#" onclick="lsTab('dash');return false" style="color:inherit;text-decoration:underline">Open the dashboard</a></div>`;
    }
    const g = gs[0]; if(!g) return phase + ((d.pilot || []).length ? '<div class="ls-card"><b>Your classes are not in the first phase yet.</b><p class="ls-muted">You will be told when your class joins.</p></div>' : '');
    return phase + `<div class="ls-banner ${g.blocking ? '' : 'ok'}">${g.blocking ? '⚠ You are behind on your Learning Support goals. Please finish them — the Principal can see this.' : g.open ? 'Your goals for the programme — please keep them up to date.' : '✓ You are on top of every goal. Thank you!'}</div>
      <div class="ls-card" style="border-left-color:${g.blocking ? '#d63a5a' : '#188f86'}"><b>🎯 Your goals</b>${goalRows(g)}</div>`;
  }
  function adviceCard(title, list){
    if(!list || !list.length) return '';
    return `<h3>${title}</h3>${list.map(a => `<div class="ls-adv ${a.level}"><b>${a.level === 'high' ? '🔴' : '🟠'} ${esc(a.title)}</b><span class="ls-muted">${esc(a.why)}</span><div class="do">→ ${esc(a.do)}</div></div>`).join('')}`;
  }
  function setBadge(){
    const b = $('navLearnSupport'); if(!b || !S.d || S.d.enabled === false) return;
    const g = can('manage') ? null : (S.d.goals || [])[0]; const n = can('manage') ? (S.d.goals || []).filter(x => x.blocking).length : (g ? g.open : 0);
    let nb = b.querySelector('.ls-nb'); if(!n){ if(nb) nb.remove(); return; }
    if(!nb){ nb = document.createElement('span'); nb.className = 'ls-nb'; b.appendChild(nb); }
    nb.textContent = n; nb.className = 'ls-nb' + ((can('manage') || (g && g.blocking)) ? ' red' : '');
  }

  /* ---------- TODAY ---------- */
  function tToday(){
    const d = S.d, k = d.kpis || {};
    const mine = (d.cases || []).filter(c => c.status === 'active' && (can('manage') || c.ownerStaffId === (d.me && d.me.staffId)));
    const late = mine.filter(c => c.follow.escalate), rev = mine.filter(c => c.follow.reviewDue);
    const tiles = [
      ['watch', k.onWatch, 'On watch list (no plan yet)', k.onWatch ? 'warn' : '', 'none'], ['plans', k.active, 'Active plans', '', 'open'],
      ['plans', k.overdue, 'Follow-ups overdue', k.overdue ? 'warn' : 'good', 'late'], ['plans', k.reviewsDue, 'Re-tests due', '', 'review'],
      ['plans', k.improved, 'Children improved', 'good', 'done'], ['plans', k.tier3, 'In Tier 3 (intensive)', '', 't3']];
    const today = (d.groups || []).filter(g => (g.days || '').toLowerCase().includes(new Date().toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase()) && (can('manage') || g.ownerStaffId === (d.me && d.me.staffId)));
    const tipList = (d.advice || []).filter(a => !can('manage') ? true : false);
    return `${goalsCard()}<div class="ls-kpis">${tiles.map(t => `<button class="ls-kpi ${t[3]}" onclick="lsGo('${t[0]}','${t[4]}')"><b>${t[1] || 0}</b><span>${t[2]}</span></button>`).join('')}</div>
      ${today.length ? `<h3>Today's groups</h3>${today.map(g => `<div class="ls-card"><div class="ls-row sp"><div><b>${esc(g.name)}</b> <small>· ${esc(g.slot || '')} · ${g.members.length} children</small></div><button class="ls-btn" onclick="lsSession('${g.id}')">Take today's session</button></div></div>`).join('')}` : ''}
      ${late.length ? `<h3>Needs your follow-up</h3>${late.map(planCard).join('')}` : ''}
      ${rev.length ? `<h3>Re-test due</h3>${rev.map(planCard).join('')}` : ''}
      ${adviceCard('Suggestions for you', tipList)}
      ${!today.length && !late.length && !rev.length ? `<div class="ls-card"><b>Nothing needs you right now.</b><p class="ls-muted">Open the <a href="#" onclick="lsTab('watch');return false">Watch list</a> to see children who may need support, or record level checks for a class.</p></div>` : ''}
      <details class="ls-card" style="border-left-color:#27437d"><summary><b>How this works</b></summary><ol class="ls-muted" style="margin:8px 0 0 18px"><li><b>Spot</b> — the Watch list shows who is falling behind and why (marks, attendance, homework, skill level).</li><li><b>Find the gap</b> — record a Level 1–5 for the skill (English listening, speaking, reading, writing, Maths, Science, languages).</li><li><b>Support</b> — start a plan and put the child in a small group (Tier 2) or one-to-one (Tier 3). Sessions are short and frequent.</li><li><b>Follow up</b> — after each session mark Better / Same / Worse. A quiet plan is chased automatically.</li><li><b>Prove it</b> — re-test. A child leaves the programme only when the re-test reaches the target.</li></ol></details>`;
  }

  /* ---------- WATCH LIST ---------- */
  function tWatch(){
    const d = S.d, f = S.f; let list = (d.watch || []).slice();
    if(f.wp === 'none') list = list.filter(w => !w.hasCase);
    if(f.sev) list = list.filter(w => w.severity === f.sev);
    if(f.cls) list = list.filter(w => w.className === f.cls);
    if(f.subj) list = list.filter(w => w.focus.includes(f.subj));
    if(f.q) list = list.filter(w => (w.name + ' ' + w.rollNo).toLowerCase().includes(f.q.toLowerCase()));
    const classes = [...new Set((d.watch || []).map(w => w.className))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    return `<div class="ls-filters"><input placeholder="Search name / roll no" value="${esc(f.q)}" oninput="S_f('q',this.value,true)">
      <select onchange="S_f('sev',this.value)"><option value="">All priorities</option><option value="high" ${f.sev === 'high' ? 'selected' : ''}>Urgent</option><option value="medium" ${f.sev === 'medium' ? 'selected' : ''}>Needs help</option><option value="low" ${f.sev === 'low' ? 'selected' : ''}>Keep an eye</option></select>
      <select onchange="S_f('cls',this.value)"><option value="">All classes</option>${classes.map(c => `<option ${f.cls === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select onchange="S_f('subj',this.value)"><option value="">All subjects</option>${(L().FOCUS || []).map(x => `<option ${f.subj === x.subject ? 'selected' : ''}>${x.subject}</option>`).join('')}</select>
      <select onchange="S_f('wp',this.value)"><option value="none" ${f.wp === 'none' ? 'selected' : ''}>Without a plan</option><option value="all" ${f.wp !== 'none' ? 'selected' : ''}>Everyone</option></select>
      ${can('create') ? `<button class="ls-btn alt" onclick="lsPlanForm()">+ Add a child myself</button>` : ''}</div>
      <p class="ls-muted">${list.length} child${list.length === 1 ? '' : 'ren'} shown. A child is on this list because of the reasons shown — tap a reason's child to see the records behind it.</p>
      ${list.length ? list.map(watchCard).join('') : '<div class="ls-empty">🎉 Nobody matches. Try "Everyone" or clear the filters.</div>'}`;
  }
  window.S_f = function(k, v, keep){ S.f[k] = v; if(keep){ const b = $('lsBody'); if(b){ b.innerHTML = tabBody(); const i = b.querySelector('input'); if(i){ i.focus(); i.setSelectionRange(v.length, v.length); } } } else draw(); };
  function watchCard(w){
    return `<div class="ls-card ${w.severity === 'high' ? 'hi' : w.severity === 'medium' ? 'med' : ''}">
      <div class="ls-row sp"><div><b>${who(w)}</b> ${sevChip(w.severity)} ${w.hasCase ? '<span class="ls-chip g">Plan started</span>' : ''}</div><small>Suggested: Tier ${w.suggestedTier}</small></div>
      <div style="margin:6px 0">${w.reasons.map(r => `<span class="ls-chip ${r.points >= 3 ? 'r' : 'y'}" title="${esc(r.detail)}">${esc(r.label)}${r.detail ? ' · ' + esc(r.detail) : ''}</span>`).join('')}</div>
      ${w.hints.length ? w.hints.map(h => `<div class="ls-guide">💡 ${esc(h)}</div>`).join('') : ''}
      <div class="ls-row"><button class="ls-btn sm alt" onclick="lsStudent('${w.studentId}')">See records</button>
        ${can('create') && !w.hasCase ? `<button class="ls-btn sm" onclick="lsPlanForm('${w.studentId}')">Start a plan</button><button class="ls-btn sm alt" onclick="lsLevelOne('${w.studentId}')">Check skill level</button><button class="ls-btn sm alt" onclick="lsDismiss('${w.studentId}')">Not an issue</button>` : ''}</div></div>`;
  }

  /* ---------- PLANS ---------- */
  function tPlans(){
    const d = S.d, f = S.f; let list = (d.cases || []).slice();
    const m = { open: c => c.status === 'active' || c.status === 'paused', late: c => c.status === 'active' && c.follow.escalate, review: c => c.status === 'active' && c.follow.reviewDue,
      done: c => c.status === 'exited', t3: c => c.status === 'active' && c.tier === 3, all: () => true, closed: c => c.status === 'closed' };
    list = list.filter(m[f.plan] || m.open);
    if(f.cls) list = list.filter(c => c.className === f.cls);
    if(f.subj) list = list.filter(c => c.subject === f.subj);
    if(f.q) list = list.filter(c => (c.name + ' ' + c.rollNo).toLowerCase().includes(f.q.toLowerCase()));
    const classes = [...new Set((d.cases || []).map(c => c.className))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    return `<div class="ls-filters"><input placeholder="Search name / roll no" value="${esc(f.q)}" oninput="S_f('q',this.value,true)">
      <select onchange="S_f('plan',this.value)">${[['open', 'Running'], ['late', 'Follow-up overdue'], ['review', 'Re-test due'], ['t3', 'Tier 3'], ['done', 'Improved'], ['closed', 'Closed'], ['all', 'Everything']].map(x => `<option value="${x[0]}" ${f.plan === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select>
      <select onchange="S_f('cls',this.value)"><option value="">All classes</option>${classes.map(c => `<option ${f.cls === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select onchange="S_f('subj',this.value)"><option value="">All subjects</option>${(L().FOCUS || []).map(x => `<option ${f.subj === x.subject ? 'selected' : ''}>${x.subject}</option>`).join('')}</select>
      ${can('create') ? `<button class="ls-btn" onclick="lsPlanForm()">+ New plan</button>` : ''}</div>
      <p class="ls-muted">${list.length} plan${list.length === 1 ? '' : 's'} shown.</p>
      ${list.length ? list.map(planCard).join('') : '<div class="ls-empty">No plans here yet.</div>'}`;
  }
  function weekBox(g, c){
    if(g.state === 'before') return '';
    const head = g.state === 'retest' ? '📝 Re-test time — record the Re-test in Level checks, then Complete the plan' : `📅 Week ${g.weekNo} of ${g.totalWeeks} — ${esc(g.title)}`;
    const pace = g.state === 'behind' ? `<span class="ls-chip r">Behind by ${g.behind} session${g.behind === 1 ? '' : 's'}</span>` : `<span class="ls-chip g">${g.doneThisWeek} of ${g.sessionsPerWeek} sessions this week</span>`;
    const due = (g.testsDue || []).map(x => `<div class="ls-row sp" style="margin-top:6px"><span>🧪 <b>${esc(x.label)} due</b> — ${esc(x.total)} questions, pass ${x.pass}+</span>${can('create') ? `<button class="ls-btn sm" onclick="lsTest('${c.id}','${x.kind}',${x.week})">Record test</button>` : ''}</div>`).join('');
    const doneT = (g.tests || []).filter(x => x.done).map(x => `<span class="ls-chip ${x.done.decision.status === 'fail' ? 'r' : x.done.decision.status === 'low' ? 'y' : 'g'}" title="${esc(x.done.decision.message)}">${esc(x.label)} W${x.week}: ${x.done.score}/${x.done.total}</span>`).join(' ');
    const missed = g.testsMissed ? `<div class="ls-chip r" style="margin-top:6px">${g.testsMissed} planned test${g.testsMissed === 1 ? '' : 's'} not done</div>` : '';
    return `<details class="ls-guide" ${g.state === 'behind' || g.testsMissed || (g.testsDue || []).length ? 'open' : ''}><summary><b>${head}</b> ${pace}</summary>${g.activities.length && g.state !== 'retest' ? '<ul style="margin:6px 0 0 18px">' + g.activities.map(a => `<li>${esc(a)}</li>`).join('') + '</ul><small class="ls-muted">' + g.sessionsPerWeek + ' sessions a week × ' + g.minutes + ' min. A session counts when you add a session note.</small>' : ''}${due}${missed}${doneT ? '<div style="margin-top:6px">' + doneT + '</div>' : ''}</details>`;
  }
  function planCard(c){
    const f = c.follow || {}; const cls = c.status === 'exited' || c.status === 'closed' ? 'done' : f.escalate ? 'late' : c.tier === 3 ? 'hi' : '';
    const live = c.status === 'active' || c.status === 'paused';
    return `<div class="ls-card ${cls}">
      <div class="ls-row sp"><div><b>${who(c)}</b> <span class="ls-chip b">${SUBJ_ICON[c.subject] || ''} ${esc(focusName(c.subject, c.skill))}</span><span class="ls-chip ${c.tier === 3 ? 'r' : ''}">Tier ${c.tier}</span> ${statusChip(c)}</div>
        <small>Run by ${esc(c.ownerName || '—')}</small></div>
      <div style="margin:6px 0">🎯 ${esc(c.goal)}${c.baselineLevel ? ` <small>· Level ${c.baselineLevel}${c.targetLevel ? ' → ' + c.targetLevel : ''}${c.exitLevel ? ' · now ' + c.exitLevel : ''}</small>` : ''}</div>
      <div class="ls-row sp"><div>${dots(c)} <small>${f.sessions || 0} session${f.sessions === 1 ? '' : 's'}${f.attendPct != null ? ' · attended ' + f.attendPct + '%' : ''}${f.last ? ' · last ' + dmy(f.last) : ''}</small></div>
        <small>Started ${dmy(c.startDate)} · Re-test ${dmy(c.reviewOn)}</small></div>
      ${c.status === 'active' && c.guide ? weekBox(c.guide, c) : ''}
      ${f.suggestTier3 ? `<div class="ls-guide">⚠ This child is not responding to the group. Consider Tier 3 (one-to-one) or a different approach.</div>` : ''}
      <div class="ls-row" style="margin-top:8px"><button class="ls-btn sm alt" onclick="lsStudent('${c.studentId}')">Records</button>
        ${live && can('edit') ? `<button class="ls-btn sm alt" onclick="lsPlanForm('${c.studentId}','${c.id}')">Edit plan</button>` : ''}
        ${c.status === 'active' && can('create') ? `<button class="ls-btn sm" onclick="lsNote('${c.id}')">+ Session note</button><button class="ls-btn sm alt" onclick="lsLevelOne('${c.studentId}','${c.id}')">Re-test</button><button class="ls-btn sm alt" onclick="lsExit('${c.id}')">Complete…</button>` : ''}
        ${c.status === 'active' && can('edit') ? `<button class="ls-btn sm alt" onclick="lsPause('${c.id}',false)">Pause</button>` : c.status === 'paused' && can('edit') ? `<button class="ls-btn sm alt" onclick="lsPause('${c.id}',true)">Resume</button>` : ''}
        ${live && can('approve') ? `<button class="ls-btn sm alt" onclick="lsClose('${c.id}')">Close…</button>` : ''}
        <button class="ls-btn sm alt" onclick="lsHistory('${c.id}')">History</button></div></div>`;
  }

  /* ---------- modal helper ---------- */
  function modal(html, wide){
    closeModal(); const o = document.createElement('div'); o.className = 'ls-ov'; o.id = 'lsOv';
    o.innerHTML = `<div class="ls-modal ${wide ? 'wide' : ''}"><button class="ls-x" onclick="lsClose0()" aria-label="Close">&times;</button>${html}</div>`;
    o.addEventListener('mousedown', e => { if(e.target === o) closeModal(); });
    document.body.appendChild(o); return o;
  }
  function closeModal(){ const o = $('lsOv'); if(o) o.remove(); }
  window.lsClose0 = closeModal;
  const err = (id, m) => { const e = $(id); if(e) { e.textContent = m || ''; e.style.display = m ? 'block' : 'none'; } };
  const errBox = id => `<div id="${id}" class="ls-chip r" style="display:none;white-space:normal;border-radius:10px;padding:8px 10px;margin-top:8px"></div>`;
  const today = () => (S.d && S.d.today) || new Date().toLocaleDateString('en-CA');
  const findCase = id => ((S.d && S.d.cases) || []).find(c => c.id === id);

  /* ---------- child's full picture ---------- */
  window.lsStudent = async function(id){
    const o = modal('<div class="ls-empty">Loading…</div>', true);
    try{
      const j = await api('GET', '/api/learning-support/student/' + encodeURIComponent(id)), st = j.student;
      const bySubj = {}; j.marks.forEach(m => { (bySubj[m.subject] = bySubj[m.subject] || []).push(m); });
      const a = j.attendance, ap = (a.Present + a.Late + a.Absent) ? Math.round(((a.Present + a.Late) / (a.Present + a.Late + a.Absent)) * 100) : null;
      o.querySelector('.ls-modal').innerHTML = `<button class="ls-x" onclick="lsClose0()">&times;</button><h3 style="margin:0">${esc(st.name)}</h3><p class="ls-muted">${esc(st.className)} ${esc(st.section)}${st.rollNo ? ' · Roll ' + esc(st.rollNo) : ''} · expected level for this class: <b>${st.expected}</b></p>
        ${j.watch ? `<div>${sevChip(j.watch.severity)} ${j.watch.reasons.map(r => `<span class="ls-chip ${r.points >= 3 ? 'r' : 'y'}">${esc(r.label)} · ${esc(r.detail)}</span>`).join('')}</div>` : '<p class="ls-muted">Not on the watch list.</p>'}
        <h4>Marks</h4>${j.marks.length ? `<div class="ls-wr"><table class="ls-t"><thead><tr><th>Subject</th>${[...new Set(j.marks.map(m => m.exam))].map(e => `<th>${esc(e)}</th>`).join('')}</tr></thead><tbody>${Object.entries(bySubj).map(([s, rows]) => `<tr><td>${esc(s)}</td>${[...new Set(j.marks.map(m => m.exam))].map(e => { const m = rows.find(x => x.exam === e); return `<td>${m ? (m.absent ? 'Absent' : m.pct == null ? m.marks : `<span class="ls-chip ${m.pct < (S.d.settings.passPct) ? 'r' : m.pct < S.d.settings.weakPct ? 'y' : 'g'}">${m.marks}/${m.max} · ${m.pct}%</span>`) : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">No exam marks yet.</p>'}
        <h4>Attendance (last ${a.days} days)</h4><p>${ap == null ? 'Not enough records.' : `<b>${ap}%</b> present — ${a.Present} present, ${a.Late} late, ${a.Absent} absent, ${a.Leave} on leave`}</p>
        <h4>Homework (last ${j.homework.days} days)</h4><p>${j.homework.done + j.homework.partly + j.homework.not_done ? `${j.homework.done} done · ${j.homework.partly} partly · <b>${j.homework.not_done} not done</b>` : 'No homework marked.'}</p>
        <h4>Skill levels</h4>${j.levels.length ? `<div class="ls-wr"><table class="ls-t"><tbody>${j.levels.slice(0, 12).map(l => `<tr><td>${esc(focusName(l.subject, l.skill))}</td><td>${lvPill(l.level)}</td><td>${dmy(l.assessedOn)}</td><td>${esc(l.by)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">No level checks yet.</p>'}
        ${j.cases.length ? `<h4>Support plans</h4>${j.cases.map(c => `<div class="ls-card ${c.status === 'exited' || c.status === 'closed' ? 'done' : ''}"><b>${esc(focusName(c.subject, c.skill))}</b> · Tier ${c.tier} · ${statusChip(c)}<br><small>${esc(c.goal)}</small><div>${dots(c)}</div></div>`).join('')}` : ''}`;
    }catch(e){ o.querySelector('.ls-modal').innerHTML = `<button class="ls-x" onclick="lsClose0()">&times;</button><div class="ls-chip r">${esc(e.message)}</div>`; }
  };

  /* ---------- plan form ---------- */
  window.lsPlanForm = async function(studentId, caseId){
    const d = S.d, c = caseId ? findCase(caseId) : null, w = (d.watch || []).find(x => x.studentId === studentId);
    const focus = L().FOCUS || [];
    const firstSubj = c ? c.subject : (w && w.focus[0]) || 'English';
    let stuName = c ? c.name : w ? w.name : '';
    const ownerSel = can('manage') ? `<label>Who will run this plan?</label><select id="lpOwner"><option value="">Choose a teacher…</option>${(d.staff || []).map(s => `<option value="${esc(s.id)}" ${c && c.ownerStaffId === s.id ? 'selected' : ''}>${esc(s.name)}${s.designation ? ' — ' + esc(s.designation) : ''}</option>`).join('')}</select>` : `<p class="ls-muted">You will run this plan.</p>`;
    const pick = !studentId ? `<div class="ls-guide">Choose the child first.</div><div class="ls-row"><select id="lpCls" onchange="lsPickClass()"><option value="">Class…</option></select><select id="lpSec" onchange="lsPickClass()"><option value="">Section…</option></select></div><select id="lpStu" style="margin-top:6px;width:100%"><option value="">Child…</option></select>` : `<p><b>${esc(stuName)}</b></p>`;
    const o = modal(`<h3 style="margin:0 0 4px">${c ? 'Edit plan' : 'Start a support plan'}</h3>${pick}
      <div class="ls-form"><div class="ls-row"><div style="flex:1;min-width:150px"><label>Subject</label><select id="lpSubj" onchange="lsPlanSubj()" ${c ? 'disabled' : ''}>${focus.map(f => `<option ${f.subject === firstSubj ? 'selected' : ''}>${f.subject}</option>`).join('')}</select></div>
        <div style="flex:1;min-width:150px" id="lpSkillBox"></div></div>
      <div class="ls-row"><div style="flex:1;min-width:140px"><label>Support tier</label><select id="lpTier" onchange="lsPlanSuggest()"><option value="2" ${c && c.tier === 2 ? 'selected' : ''}>Tier 2 — small group</option><option value="3" ${(c && c.tier === 3) || (!c && w && w.suggestedTier === 3) ? 'selected' : ''}>Tier 3 — intensive / one-to-one</option></select></div>
        <div style="flex:1;min-width:110px"><label>Starting level</label><select id="lpBase" onchange="lsPlanSuggest()" ${c ? 'disabled' : ''}><option value="">—</option>${[1, 2, 3, 4, 5].map(n => `<option ${c && c.baselineLevel === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        <div style="flex:1;min-width:110px"><label>Target level</label><select id="lpTarget" onchange="lsPlanSuggest()"><option value="">Automatic</option>${[2, 3, 4, 5].map(n => `<option ${c && c.targetLevel === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
      <div class="ls-guide" id="lpGuide"></div>
      <label>What is the gap? (one line)</label><input type="text" id="lpGap" maxlength="300" value="${esc(c ? c.gap : (w ? w.reasons.map(r => r.label).join('; ') : ''))}">
      <label>Goal (what will the child be able to do, and by when?)</label><input type="text" id="lpGoal" maxlength="300" value="${esc(c ? c.goal : '')}" placeholder="Reads 5 simple sentences aloud by the re-test date">
      <label>Plan — what is done each week <button type="button" class="ls-btn sm alt" onclick="lsPlanFill(false)">Fill the ready-made plan</button></label><div id="lpTpl"></div><textarea id="lpPlan" maxlength="2000" rows="9" oninput="this.closest('.ls-ov').dataset.edited='1'">${esc(c ? c.plan : '')}</textarea>
      ${ownerSel}
      <div class="ls-row"><div style="flex:1;min-width:150px"><label>Re-test date</label><input type="date" id="lpReview" value="${esc(c ? c.reviewOn : '')}"></div></div>
      <label><input type="checkbox" id="lpTold" ${c && c.parentTold ? 'checked' : ''}> I have told the parents</label><input type="text" id="lpPNote" maxlength="300" placeholder="What parents can do at home, in simple words (parents will see this once you tick the box)" value="${esc(c ? c.parentNote : '')}"><div class="ls-muted" style="font-size:.78rem">Parents never see levels, tiers, marks or the watch list. Write this note knowing the parent will read it.</div>
      ${c ? `<label>Why are you changing the tier? (only if you change it)</label><input type="text" id="lpWhy" maxlength="160">` : ''}
      ${errBox('lpErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="lpSave">${c ? 'Save changes' : 'Start plan'}</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`, true);
    o.dataset.sid = studentId || ''; o.dataset.cid = caseId || '';
    lsPlanSubj(c && c.skill);
    if(!studentId) lsPickClass(true);
    $('lpSave').onclick = () => lsPlanSave(o);
    if($('lpStu')) $('lpStu').onchange = () => lsPlanSuggest();
  };
  window.lsPlanSubj = function(keep){
    const f = (L().FOCUS || []).find(x => x.subject === $('lpSubj').value); const box = $('lpSkillBox'); if(!f || !box) return;
    const c = $('lsOv') && $('lsOv').dataset.cid ? findCase($('lsOv').dataset.cid) : null;
    const cur = typeof keep === 'string' ? keep : (c ? c.skill : '');
    box.innerHTML = f.skills.length > 1 || f.skills[0] ? `<label>Skill</label><select id="lpSkill" onchange="lsPlanSuggest()" ${c ? 'disabled' : ''}>${f.skills.map(s => `<option ${s === cur ? 'selected' : ''}>${s}</option>`).join('')}</select>` : '<input type="hidden" id="lpSkill" value="">';
    lsPlanSuggest();
  };
  window.lsPlanSuggest = function(fill){
    const subj = $('lpSubj') && $('lpSubj').value, skill = $('lpSkill') ? $('lpSkill').value : '', base = Number($('lpBase') && $('lpBase').value) || 0;
    const key = subj + '|' + (skill || ''), guide = (L().LEVEL_GUIDE || {})[key] || [], g = $('lpGuide');
    if(g) g.innerHTML = guide.length ? '<b>What the levels mean:</b> ' + guide.map((t, i) => `<br><b>${i + 1}</b> — ${esc(t)}`).join('') : '';
    if(fill === true) return lsPlanFill(false);
    lsPlanFill(true);
  };
  /* Ready-made plan: asks the server to write the whole plan from this child's class, subject / skill and level. auto = only when the teacher has not typed anything yet. */
  let tplSeq = 0;
  window.lsTest = function(id, kind, week){
    const c = findCase(id); if(!c || !c.guide) return; const x = (c.guide.tests || []).find(y => y.kind === kind && y.week === week); if(!x) return;
    const o = modal(`<h3 style="margin:0">${esc(x.label)} — week ${x.week}</h3><p><b>${esc(c.name)}</b> · ${esc(focusName(c.subject, c.skill))}</p>
      <div class="ls-guide"><b>What to ask (same for every child, so scores can be compared):</b><br>${esc(x.items)}<br><small class="ls-muted">Pass mark: ${x.pass} of ${x.total}. Do it one-to-one, no help, about 5 minutes.</small></div>
      <div class="ls-form"><label>Date</label><input type="date" id="ltDate" value="${today()}" max="${today()}"><label>How many did the child get right? (0 to ${x.total})</label><input type="number" id="ltScore" min="0" max="${x.total}" step="1" style="max-width:120px">
      <label>Note (optional)</label><input type="text" id="ltNote" maxlength="200">${errBox('ltErr')}<div id="ltOut"></div><div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="ltSave">Save</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`);
    $('ltSave').onclick = async () => {
      err('ltErr', ''); const sc = $('ltScore').value; if(sc === ''){ err('ltErr', 'Please enter the score.'); return; }
      $('ltSave').disabled = true;
      try{ const j = await api('POST', `/api/learning-support/cases/${id}/test`, { kind, week, score: Number(sc), date: $('ltDate').value, note: $('ltNote').value });
        $('ltOut').innerHTML = `<div class="ls-guide"><b>What to do next:</b> ${esc(j.decision.message)}</div>`; $('ltSave').outerHTML = '<button class="ls-btn" onclick="lsClose0()">Done</button>'; await load(); }
      catch(e){ err('ltErr', e.message); $('ltSave').disabled = false; }
    };
  };
  window.lsPlanFill = async function(auto){
    const o = $('lsOv'); if(!o || o.dataset.cid) return;                       // new plans only; edits keep the teacher's own text
    const sid = o.dataset.sid || ($('lpStu') && $('lpStu').value); if(!sid){ if(!auto) toast('Choose the child first.'); return; }
    if(auto && o.dataset.edited === '1') return;
    const subj = $('lpSubj').value, skill = $('lpSkill') ? $('lpSkill').value : '', seq = ++tplSeq;
    const q = `studentId=${encodeURIComponent(sid)}&subject=${encodeURIComponent(subj)}&skill=${encodeURIComponent(skill)}&tier=${$('lpTier').value}` + ($('lpBase').value ? '&level=' + $('lpBase').value : '') + ($('lpTarget').value ? '&target=' + $('lpTarget').value : '');
    try{
      const j = await api('GET', '/api/learning-support/plan-template?' + q); if(seq !== tplSeq || !$('lpPlan')) return;
      const t = j.template;
      $('lpGap').value = t.gap; $('lpGoal').value = t.goal; $('lpPlan').value = t.plan; o.dataset.edited = '';
      if(!$('lpPNote').value || auto) $('lpPNote').value = t.parentNote;
      if(!$('lpBase').value && !t.assumedLevel) $('lpBase').value = String(t.level);
      if(!$('lpTarget').value) $('lpTarget').value = '';
      $('lpReview').value = j.reviewOn;
      $('lpTpl').innerHTML = `<div class="ls-guide"><b>✅ Ready-made plan for ${esc(t.name)} · ${esc(t.bandLabel)}</b> — Level ${t.level} → ${t.target}, ${t.sessionsPerWeek} sessions a week × ${t.minutes} min, ${t.weeks} weeks.
        ${t.assumedLevel ? `<br><span class="ls-chip y">No level check recorded</span> I assumed Level ${t.level}. Do a quick check, choose the real "Starting level" above and press "Fill the ready-made plan" again.` : (j.levelFrom === 'level check' ? '<br><small class="ls-muted">Starting level taken from the latest level check.</small>' : '')}
        <br>👩‍🏫 ${esc(t.bandNote)}<br>🧪 ${t.tests.length} planned tests: a start test, a short check most weeks, a mid-point test (Week ${(t.tests.find(x => x.kind === 'mid') || {}).week}) and a final test (Week ${t.weeks}). Each one tells you what to do next.<br>📋 ${esc(t.exitCheck)}<br>👥 ${esc(t.groupHint)}<br>🧰 ${esc(t.materials.join(' · '))}<br><small class="ls-muted">You can edit any line below. Press Start plan to begin: each week the plan shows what to do.</small></div>`;
    }catch(e){ if(seq === tplSeq && $('lpTpl')) $('lpTpl').innerHTML = `<div class="ls-chip r">${esc(e.message)}</div>`; }
  };
  window.lsPickClass = async function(first){
    try{
      if(!S.roster) S.roster = await api('GET', '/api/learning-support/roster');
      const cs = S.roster.classes, cSel = $('lpCls'), sSel = $('lpSec'), tSel = $('lpStu'); if(!cSel) return;
      if(first === true) cSel.innerHTML = '<option value="">Class…</option>' + cs.map(c => `<option>${esc(c.className)}</option>`).join('');
      const cur = cs.find(c => c.className === cSel.value);
      sSel.innerHTML = '<option value="">Section…</option>' + (cur ? cur.sections.map(s => `<option ${s === sSel.value ? 'selected' : ''}>${esc(s)}</option>`).join('') : '');
      if(cSel.value){ const r = await api('GET', '/api/learning-support/roster?className=' + encodeURIComponent(cSel.value) + (sSel.value ? '&section=' + encodeURIComponent(sSel.value) : '')); tSel.innerHTML = '<option value="">Child…</option>' + r.students.map(s => `<option value="${esc(s.id)}">${esc(s.name)}${s.rollNo ? ' (' + esc(s.rollNo) + ')' : ''}</option>`).join(''); }
    }catch(e){ toast(e.message); }
  };
  async function lsPlanSave(o){
    err('lpErr', '');
    const sid = o.dataset.sid || ($('lpStu') && $('lpStu').value), cid = o.dataset.cid;
    const body = { studentId: sid, subject: $('lpSubj').value, skill: $('lpSkill') ? $('lpSkill').value : '', tier: Number($('lpTier').value), baselineLevel: $('lpBase').value || null, targetLevel: $('lpTarget').value || null,
      gap: $('lpGap').value, goal: $('lpGoal').value, plan: $('lpPlan').value, reviewOn: $('lpReview').value || undefined, ownerStaffId: $('lpOwner') ? $('lpOwner').value : undefined, parentTold: $('lpTold').checked, parentNote: $('lpPNote').value, changeNote: $('lpWhy') ? $('lpWhy').value : undefined };
    $('lpSave').disabled = true;
    try{ await api(cid ? 'PUT' : 'POST', '/api/learning-support/cases' + (cid ? '/' + cid : ''), body); closeModal(); toast(cid ? 'Plan updated.' : 'Plan started.'); S.f.plan = 'open'; await load(); if(!cid) S.tab = 'plans', draw(); }
    catch(e){ err('lpErr', e.message); $('lpSave').disabled = false; }
  }

  /* ---------- session note (one child) and group roll call ---------- */
  window.lsNote = function(id){
    const c = findCase(id); if(!c) return;
    const o = modal(`<h3 style="margin:0">Session note</h3><p><b>${esc(c.name)}</b> · ${esc(focusName(c.subject, c.skill))}</p><div class="ls-form"><label>Date</label><input type="date" id="lnDate" value="${today()}" max="${today()}">
      <label>What was covered?</label><input type="text" id="lnTopic" maxlength="160"><label>Was the child present?</label>${segPresent('ln', true)}<label>How did the child do?</label>${segProgress('ln')}
      <label>Note (optional)</label><input type="text" id="lnNote" maxlength="200">${errBox('lnErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="lnSave">Save</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`);
    o.dataset.p = ''; o.dataset.pr = '1';
    $('lnSave').onclick = async () => {
      err('lnErr', ''); const present = o.dataset.pr === '1';
      try{ await api('POST', `/api/learning-support/cases/${id}/checkin`, { date: $('lnDate').value, topic: $('lnTopic').value, present, progress: present ? o.dataset.p : '', note: $('lnNote').value }); closeModal(); toast('Saved.'); await load(); }
      catch(e){ err('lnErr', e.message); }
    };
  };
  const segPresent = (p, on) => `<div class="ls-seg" data-p="${p}"><button type="button" class="${on ? 'on p' : ''}" onclick="lsSegPr(this,1)">Present</button><button type="button" class="${on ? '' : 'on p'}" onclick="lsSegPr(this,0)">Absent</button></div>`;
  const segProgress = p => `<div class="ls-seg" data-p="${p}pr"><button type="button" onclick="lsSegP(this,'better','b')">😀 Better</button><button type="button" onclick="lsSegP(this,'same','s')">😐 Same</button><button type="button" onclick="lsSegP(this,'worse','w')">😟 Worse</button></div>`;
  window.lsSegPr = function(btn, v){ const o = $('lsOv'); o.dataset.pr = String(v); [...btn.parentNode.children].forEach(b => b.className = ''); btn.className = 'on p'; };
  window.lsSegP = function(btn, v, cls){ const o = $('lsOv'); o.dataset.p = v; [...btn.parentNode.children].forEach(b => b.className = ''); btn.className = 'on ' + cls; };

  window.lsSession = function(gid){
    const g = (S.d.groups || []).find(x => x.id === gid); if(!g) return;
    const members = g.members.map(findCase).filter(Boolean);
    if(!members.length) return toast('This group has no children yet. Add children from Groups → Add children.');
    const o = modal(`<h3 style="margin:0">${esc(g.name)} — session</h3><p class="ls-muted">${esc(g.subject)}${g.skill ? ' ' + esc(g.skill) : ''} · Tier ${g.tier} · ${members.length} children</p>
      <div class="ls-form"><div class="ls-row"><div><label>Date</label><input type="date" id="gsDate" value="${today()}" max="${today()}"></div><div style="flex:1;min-width:180px"><label>What was covered?</label><input type="text" id="gsTopic" maxlength="160"></div></div></div>
      <div class="ls-row" style="margin:10px 0"><button class="ls-btn sm alt" onclick="lsAllPresent()">All present</button><small class="ls-muted">Tap a child's result. Tap "Absent" for anyone who missed it.</small></div>
      <div id="gsRows">${members.map(c => `<div class="ls-card" data-c="${c.id}" data-pr="1" data-p=""><div class="ls-row sp"><b>${esc(c.name)} <small>${esc(c.className)}${c.section ? ' ' + esc(c.section) : ''}</small></b>
        <span class="ls-seg"><button type="button" class="on p" onclick="lsRowPr(this,1)">Present</button><button type="button" onclick="lsRowPr(this,0)">Absent</button></span></div>
        <div class="ls-row" style="margin-top:6px"><span class="ls-seg gsp"><button type="button" onclick="lsRowP(this,'better','b')">😀 Better</button><button type="button" onclick="lsRowP(this,'same','s')">😐 Same</button><button type="button" onclick="lsRowP(this,'worse','w')">😟 Worse</button></span>
        <input type="text" class="gsn" maxlength="200" placeholder="Note (optional)" style="flex:1;min-width:120px"></div></div>`).join('')}</div>
      ${errBox('gsErr')}<div class="ls-row"><button class="ls-btn" id="gsSave">Save session</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div>`, true);
    $('gsSave').onclick = async () => {
      err('gsErr', ''); const rows = [...o.querySelectorAll('#gsRows .ls-card')].map(el => ({ caseId: el.dataset.c, present: el.dataset.pr === '1', progress: el.dataset.p, note: el.querySelector('.gsn').value }));
      $('gsSave').disabled = true;
      try{ const r = await api('POST', `/api/learning-support/groups/${gid}/session`, { date: $('gsDate').value, topic: $('gsTopic').value, rows }); closeModal(); toast(`Session saved for ${r.saved} children.`); await load(); }
      catch(e){ err('gsErr', e.message); $('gsSave').disabled = false; }
    };
  };
  window.lsRowPr = function(btn, v){ const card = btn.closest('.ls-card'); card.dataset.pr = String(v); [...btn.parentNode.children].forEach(b => b.className = ''); btn.className = 'on p'; card.querySelector('.gsp').style.opacity = v ? 1 : .35; };
  window.lsRowP = function(btn, v, cls){ const card = btn.closest('.ls-card'); card.dataset.p = v; [...btn.parentNode.children].forEach(b => b.className = ''); btn.className = 'on ' + cls; card.dataset.pr = '1'; const pb = card.querySelector('.ls-seg:first-child'); [...pb.children].forEach((b, i) => b.className = i === 0 ? 'on p' : ''); card.querySelector('.gsp').style.opacity = 1; };
  window.lsAllPresent = function(){ document.querySelectorAll('#gsRows .ls-card').forEach(el => { el.dataset.pr = '1'; const pb = el.querySelector('.ls-seg:first-child'); [...pb.children].forEach((b, i) => b.className = i === 0 ? 'on p' : ''); el.querySelector('.gsp').style.opacity = 1; }); };

  /* ---------- level checks (one child / a whole class) ---------- */
  window.lsLevelOne = function(studentId, caseId){
    const c = caseId ? findCase(caseId) : null, w = (S.d.watch || []).find(x => x.studentId === studentId);
    const name = c ? c.name : w ? w.name : '', focus = L().FOCUS || [];
    const subj = c ? c.subject : (w && w.focus[0]) || 'English';
    const o = modal(`<h3 style="margin:0">${c ? 'Re-test' : 'Skill level check'}</h3><p><b>${esc(name)}</b></p><div class="ls-form"><div class="ls-row"><div style="flex:1;min-width:140px"><label>Subject</label><select id="lvSubj" onchange="lsLvSkill()" ${c ? 'disabled' : ''}>${focus.map(f => `<option ${f.subject === subj ? 'selected' : ''}>${f.subject}</option>`).join('')}</select></div><div style="flex:1;min-width:140px" id="lvSkillBox"></div></div>
      <div id="lvStdBox"></div><div id="lvManual"><div class="ls-guide" id="lvGuide"></div><label>Level (1–5)</label><div class="ls-seg" id="lvSeg">${[1, 2, 3, 4, 5].map(n => `<button type="button" onclick="lsLvPick(${n})">${n}</button>`).join('')}</div>
      <label>Date</label><input type="date" id="lvDate" value="${today()}" max="${today()}"><label>Note (optional)</label><input type="text" id="lvNote" maxlength="300">${errBox('lvErr')}
      <div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="lvSave">Save level</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div></div>`);
    o.dataset.sid = studentId; o.dataset.cid = caseId || ''; o.dataset.lv = ''; o.dataset.nm = name; o.dataset.cls = c ? c.className : (w ? w.className : '');
    lsLvSkill(c ? c.skill : '');
    $('lvSave').onclick = async () => {
      err('lvErr', '');
      try{ await api('POST', '/api/learning-support/levels', { studentId, subject: $('lvSubj').value, skill: $('lvSkill') ? $('lvSkill').value : '', level: Number(o.dataset.lv) || 0, assessedOn: $('lvDate').value, note: $('lvNote').value }); closeModal(); toast('Level saved.'); await load(); }
      catch(e){ err('lvErr', e.message); }
    };
  };
  window.lsLvSkill = function(keep){
    const f = (L().FOCUS || []).find(x => x.subject === $('lvSubj').value), box = $('lvSkillBox'); if(!f) return;
    const cur = typeof keep === 'string' ? keep : '';
    box.innerHTML = f.skills[0] || f.skills.length > 1 ? `<label>Skill</label><select id="lvSkill" onchange="lsLvGuide()" ${$('lvSubj').disabled ? 'disabled' : ''}>${f.skills.map(s => `<option ${s === cur ? 'selected' : ''}>${s}</option>`).join('')}</select>` : '<input type="hidden" id="lvSkill" value="">';
    lsLvGuide(); if(window.lsLvStd) lsLvStd();
  };
  window.lsLvGuide = function(){ const key = $('lvSubj').value + '|' + ($('lvSkill') ? $('lvSkill').value : ''), g = (L().LEVEL_GUIDE || {})[key] || []; $('lvGuide').innerHTML = g.map((t, i) => `<b>${i + 1}</b> — ${esc(t)}`).join('<br>'); };
  window.lsLvPick = function(n){ const o = $('lsOv'); o.dataset.lv = String(n); [...$('lvSeg').children].forEach((b, i) => b.className = i + 1 === n ? 'on p' : ''); };

  function tLevels(){
    const sc = S.screen, d = S.d, focus = L().FOCUS || [], f = focus.find(x => x.subject === sc.subj) || focus[0];
    const classes = (S.roster && S.roster.classes) || [];
    if(!S.roster) { api('GET', '/api/learning-support/roster').then(r => { S.roster = r; if(S.tab === 'levels') draw(); }).catch(e => toast(e.message)); return '<div class="ls-empty">Loading…</div>'; }
    const cur = classes.find(c => c.className === sc.cls);
    const guide = (L().LEVEL_GUIDE || {})[sc.subj + '|' + (sc.skill || '')] || [];
    const gaps = ((S.d.goals || []).find(g => g.staffId === (S.d.me || {}).staffId) || { screen: { gaps: [] } }).screen.gaps || [];
    const gapChips = gaps.length ? `<div class="ls-guide"><b>Still to check:</b> ${gaps.map(x => { const [c, sec] = x.key.split('|'); return `<button class="ls-btn sm alt" onclick="lsGap('${esc(c).replace(/'/g, "\\'")}','${esc(sec).replace(/'/g, "\\'")}')">${esc(c)} ${esc(sec)} — ${x.missing} left</button>`; }).join(' ')}</div>` : '';
    return `${gapChips}<p class="ls-muted">Screen a whole class in a few minutes: pick the class and skill, give each child a level from 1 to 5 (hear them read, count, speak…), then save once.</p>
      <div class="ls-filters"><select onchange="lsScr('cls',this.value)"><option value="">Class…</option>${classes.map(c => `<option ${sc.cls === c.className ? 'selected' : ''}>${esc(c.className)}</option>`).join('')}</select>
      <select onchange="lsScr('sec',this.value)"><option value="">All sections</option>${cur ? cur.sections.map(s => `<option ${sc.sec === s ? 'selected' : ''}>${esc(s)}</option>`).join('') : ''}</select>
      <select onchange="lsScr('subj',this.value)">${focus.map(x => `<option ${sc.subj === x.subject ? 'selected' : ''}>${x.subject}</option>`).join('')}</select>
      ${f.skills[0] || f.skills.length > 1 ? `<select onchange="lsScr('skill',this.value)">${f.skills.map(s => `<option ${sc.skill === s ? 'selected' : ''}>${s}</option>`).join('')}</select>` : ''}</div>
      ${guide.length ? `<div class="ls-guide">${guide.map((t, i) => `<b>${i + 1}</b> — ${esc(t)}`).join('<br>')}</div>` : ''}
      ${sc.rows.length ? `<div class="ls-wr"><table class="ls-t"><thead><tr><th>Child</th><th>Last level</th><th>New level</th></tr></thead><tbody>${sc.rows.map((r, i) => `<tr><td>${esc(r.name)} <small>${esc(r.section)}${r.rollNo ? ' · ' + esc(r.rollNo) : ''}</small></td><td>${lvPill(r.level)} <small>${r.assessedOn ? dmy(r.assessedOn) : ''}</small></td>
        <td>${testMode(sc.cls, sc.subj, sc.skill) ? `<button class="ls-btn sm" onclick="lsStdRow(${i})">Start test</button>` : `<span class="ls-seg">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="${r.pick === n ? 'on p' : ''}" onclick="lsScrPick(${i},${n})">${n}</button>`).join('')}</span>`}</td></tr>`).join('')}</tbody></table></div>
        ${testMode(sc.cls, sc.subj, sc.skill) ? '<p class="ls-muted" style="margin-top:10px">For this class and subject the level comes from the standard test. Tap "Start test" for each child — they each get a different paper.</p>' : ''}<div class="ls-row" style="margin-top:10px;${testMode(sc.cls, sc.subj, sc.skill) ? 'display:none' : ''}"><button class="ls-btn" onclick="lsScrSave()">Save ${sc.rows.filter(r => r.pick).length} levels</button><small class="ls-muted">Only children you tapped are saved.</small></div>` : (sc.cls ? '<div class="ls-empty">No children found.</div>' : '<div class="ls-empty">Choose a class to begin.</div>')}`;
  }
  window.lsScr = async function(k, v){
    const sc = S.screen; sc[k] = v;
    if(k === 'subj'){ const f = (L().FOCUS || []).find(x => x.subject === v); sc.skill = f.skills[0] || ''; }
    if(k === 'cls') sc.sec = '';
    if(sc.cls){ try{ const r = await api('GET', `/api/learning-support/roster?className=${encodeURIComponent(sc.cls)}${sc.sec ? '&section=' + encodeURIComponent(sc.sec) : ''}&subject=${encodeURIComponent(sc.subj)}&skill=${encodeURIComponent(sc.skill || '')}`); sc.rows = r.students.map(s => Object.assign(s, { pick: null })); }catch(e){ toast(e.message); } } else sc.rows = [];
    draw();
  };
  window.lsGap = async function(c, sec){ S.screen.cls = c; S.screen.sec = sec; await lsScr('sec', sec); };
  window.lsScrPick = function(i, n){ const r = S.screen.rows[i]; r.pick = r.pick === n ? null : n; const b = $('lsBody'); if(b) b.innerHTML = tabBody(); };
  window.lsScrSave = async function(){
    const sc = S.screen, entries = sc.rows.filter(r => r.pick).map(r => ({ studentId: r.id, subject: sc.subj, skill: sc.skill || '', level: r.pick }));
    if(!entries.length) return toast('Tap a level for at least one child.');
    try{ const r = await api('POST', '/api/learning-support/levels', { entries }); toast(`${r.saved} levels saved.`); sc.rows = []; await lsScr('cls', sc.cls); await load(); S.tab = 'levels'; draw(); }
    catch(e){ toast(e.message); }
  };

  /* ---------- groups ---------- */
  function tGroups(){
    const d = S.d, gs = d.groups || [], plans = (d.cases || []).filter(c => c.status === 'active');
    const free = plans.filter(c => !c.groupId && c.tier === 2);
    return `<div class="ls-row sp"><p class="ls-muted" style="margin:0">Small groups of children at the same level in the same skill. Fix a regular time (inside school hours works best), 3 days a week.</p>${can('create') ? `<button class="ls-btn" onclick="lsGroupForm()">+ New group</button>` : ''}</div>
      ${gs.length ? gs.map(g => { const ms = g.members.map(findCase).filter(Boolean); return `<div class="ls-card ${g.tier === 3 ? 'hi' : ''}"><div class="ls-row sp"><div><b>${esc(g.name)}</b> <span class="ls-chip b">${SUBJ_ICON[g.subject] || ''} ${esc(focusName(g.subject, g.skill))}</span><span class="ls-chip">Tier ${g.tier}</span></div><small>${esc(g.ownerName || '')} · ${esc(g.days || 'days not set')}${g.slot ? ' · ' + esc(g.slot) : ''}</small></div>
        <div style="margin:6px 0">${ms.length ? ms.map(m => `<span class="ls-chip">${esc(m.name)} <small>${esc(m.className)}</small></span>`).join('') : '<small class="ls-muted">No children yet.</small>'}</div>
        <div class="ls-row">${can('create') && ms.length ? `<button class="ls-btn sm" onclick="lsSession('${g.id}')">Take session</button>` : ''}${can('edit') ? `<button class="ls-btn sm alt" onclick="lsGroupMembers('${g.id}')">Add / remove children</button>` : ''}</div></div>`; }).join('') : '<div class="ls-empty">No groups yet. Create one, then add children who have a plan in the same subject and skill.</div>'}
      ${free.length ? `<h3>Children with a Tier 2 plan but no group (${free.length})</h3><div>${free.map(c => `<span class="ls-chip y">${esc(c.name)} · ${esc(focusName(c.subject, c.skill))}</span>`).join('')}</div>` : ''}`;
  }
  window.lsGroupForm = function(){
    const d = S.d, focus = L().FOCUS || [];
    const o = modal(`<h3 style="margin:0 0 6px">New group</h3><div class="ls-form"><label>Group name</label><input type="text" id="lgName" maxlength="80" placeholder="Class 3 Reading A">
      <div class="ls-row"><div style="flex:1;min-width:140px"><label>Subject</label><select id="lgSubj" onchange="lsGroupSkill()">${focus.map(f => `<option>${f.subject}</option>`).join('')}</select></div><div style="flex:1;min-width:140px" id="lgSkillBox"></div><div style="flex:1;min-width:120px"><label>Tier</label><select id="lgTier"><option value="2">Tier 2 — small group</option><option value="3">Tier 3 — intensive</option></select></div></div>
      <div class="ls-row"><div style="flex:1;min-width:160px"><label>Days</label><input type="text" id="lgDays" maxlength="40" placeholder="Mon, Wed, Fri"></div><div style="flex:1;min-width:160px"><label>Period / time</label><input type="text" id="lgSlot" maxlength="60" placeholder="Period 6 (2:15–2:55)"></div></div>
      ${can('manage') ? `<label>Teacher who takes the group</label><select id="lgOwner"><option value="">Choose…</option>${(d.staff || []).map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>` : ''}
      ${errBox('lgErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="lgSave">Create group</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`);
    lsGroupSkill();
    $('lgSave').onclick = async () => { err('lgErr', ''); try{ await api('POST', '/api/learning-support/groups', { name: $('lgName').value, subject: $('lgSubj').value, skill: $('lgSkill') ? $('lgSkill').value : '', tier: Number($('lgTier').value), days: $('lgDays').value, slot: $('lgSlot').value, ownerStaffId: $('lgOwner') ? $('lgOwner').value : undefined }); closeModal(); toast('Group created.'); await load(); S.tab = 'groups'; draw(); }catch(e){ err('lgErr', e.message); } };
  };
  window.lsGroupSkill = function(){ const f = (L().FOCUS || []).find(x => x.subject === $('lgSubj').value), b = $('lgSkillBox'); b.innerHTML = f.skills[0] || f.skills.length > 1 ? `<label>Skill</label><select id="lgSkill">${f.skills.map(s => `<option>${s}</option>`).join('')}</select>` : '<input type="hidden" id="lgSkill" value="">'; };
  window.lsGroupMembers = function(gid){
    const g = (S.d.groups || []).find(x => x.id === gid); if(!g) return;
    const cand = (S.d.cases || []).filter(c => c.status === 'active' && c.subject === g.subject && (c.skill || '') === (g.skill || '') && (c.groupId === g.id || (!c.groupId && c.tier === g.tier)));
    const o = modal(`<h3 style="margin:0">${esc(g.name)} — children</h3><p class="ls-muted">Only children with an active plan in ${esc(focusName(g.subject, g.skill))} (Tier ${g.tier}) can join.</p>
      ${cand.length ? cand.map(c => `<label style="display:block;padding:6px 0"><input type="checkbox" value="${c.id}" ${c.groupId === g.id ? 'checked' : ''}> ${esc(c.name)} <small>${esc(c.className)} ${esc(c.section)} · Level ${c.baselineLevel || '?'}</small></label>`).join('') : '<div class="ls-empty">No matching plans. Start a plan for the children first.</div>'}
      ${errBox('gmErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="gmSave">Save</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div>`);
    $('gmSave').onclick = async () => {
      err('gmErr', ''); const boxes = [...o.querySelectorAll('input[type=checkbox]')];
      const add = boxes.filter(b => b.checked && !(cand.find(c => c.id === b.value) || {}).groupId).map(b => b.value), remove = boxes.filter(b => !b.checked && (cand.find(c => c.id === b.value) || {}).groupId === g.id).map(b => b.value);
      if(!add.length && !remove.length) return closeModal();
      try{ await api('POST', `/api/learning-support/groups/${gid}/members`, { add, remove }); closeModal(); toast('Group updated.'); await load(); S.tab = 'groups'; draw(); }catch(e){ err('gmErr', e.message); }
    };
  };

  /* ---------- plan actions ---------- */
  window.lsPause = async function(id, resume){
    let note = ''; if(!resume){ note = prompt0('Why is this plan paused? (for example "long illness")'); if(note === null) return; }
    try{ await api('POST', `/api/learning-support/cases/${id}/pause`, { resume, note }); toast(resume ? 'Plan resumed.' : 'Plan paused.'); await load(); S.tab = 'plans'; draw(); }catch(e){ toast(e.message); }
  };
  function prompt0(m){ try{ return window.prompt(m, ''); }catch(e){ return ''; } }
  window.lsExit = function(id){
    const c = findCase(id); if(!c) return; const r = c.ready || { problems: [] };
    const o = modal(`<h3 style="margin:0">Complete the plan — ${esc(c.name)}</h3><p class="ls-muted">${esc(focusName(c.subject, c.skill))}. A child leaves the programme only when the evidence is there.</p>
      <ul class="ls-ready">${r.ok ? '<li class="ok">Enough sessions and attendance</li><li class="ok">The re-test reached the target</li>' : (r.problems || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
      ${r.ok ? `<div class="ls-form"><label>Note (what worked?)</label><input type="text" id="exNote" maxlength="300">${errBox('exErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="exSave">Mark as improved</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>` : `<div class="ls-row">${can('create') ? `<button class="ls-btn" onclick="lsClose0();lsLevelOne('${c.studentId}','${c.id}')">Record the re-test</button>` : ''}<button class="ls-btn alt" onclick="lsClose0()">Close</button></div>`}`);
    if(r.ok) $('exSave').onclick = async () => { try{ await api('POST', `/api/learning-support/cases/${id}/exit`, { note: $('exNote').value }); closeModal(); toast('🎉 Marked as improved.'); await load(); S.tab = 'plans'; draw(); }catch(e){ err('exErr', e.message + (e.problems ? ' ' + e.problems.join(' ') : '')); } };
  };
  window.lsClose = function(id){
    const c = findCase(id); if(!c) return;
    const o = modal(`<h3 style="margin:0">Close the plan — ${esc(c.name)}</h3><p class="ls-muted">Use this when the child has not improved but the plan should end. It is recorded.</p><div class="ls-form"><label>Reason</label><select id="clReason">${(L().CLOSE_REASONS || []).map(r => `<option>${esc(r)}</option>`).join('')}</select><label>Note</label><input type="text" id="clNote" maxlength="300">${errBox('clErr')}
      <div class="ls-row" style="margin-top:12px"><button class="ls-btn red" id="clSave">Close plan</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`);
    $('clSave').onclick = async () => { try{ await api('POST', `/api/learning-support/cases/${id}/close`, { reason: $('clReason').value, note: $('clNote').value }); closeModal(); toast('Plan closed.'); await load(); S.tab = 'plans'; draw(); }catch(e){ err('clErr', e.message); } };
  };
  window.lsDismiss = function(studentId){
    const w = (S.d.watch || []).find(x => x.studentId === studentId); if(!w) return;
    const o = modal(`<h3 style="margin:0">Not an issue — ${esc(w.name)}</h3><p class="ls-muted">The child is hidden from the watch list for a while. This is recorded.</p><div class="ls-form"><label>Hide for</label><select id="dmDays"><option value="14">2 weeks</option><option value="30" selected>1 month</option><option value="60">2 months</option><option value="120">4 months</option></select>
      <label>Why does this child not need support?</label><input type="text" id="dmWhy" maxlength="300" placeholder="Was ill during the exam; doing well in class tests">${errBox('dmErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="dmSave">Hide from the list</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`);
    $('dmSave').onclick = async () => { try{ await api('POST', '/api/learning-support/dismiss', { studentId, subject: '*', days: Number($('dmDays').value), reason: $('dmWhy').value }); closeModal(); toast('Hidden from the watch list.'); await load(); S.tab = 'watch'; draw(); }catch(e){ err('dmErr', e.message); } };
  };
  window.lsHistory = async function(id){
    const o = modal('<div class="ls-empty">Loading…</div>');
    try{ const j = await api('GET', `/api/learning-support/cases/${id}/log`);
      o.querySelector('.ls-modal').innerHTML = `<button class="ls-x" onclick="lsClose0()">&times;</button><h3 style="margin:0 0 8px">History</h3>${j.log.length ? `<div class="ls-wr"><table class="ls-t"><tbody>${j.log.map(l => `<tr><td>${esc(String(l.at).slice(0, 16).replace('T', ' '))}</td><td><b>${esc(l.action)}</b></td><td>${esc(l.note)}</td><td>${esc(l.by)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">Nothing recorded yet.</p>'}`;
    }catch(e){ o.querySelector('.ls-modal').innerHTML = `<div class="ls-chip r">${esc(e.message)}</div>`; }
  };

  /* ---------- Principal's dashboard ---------- */
  async function loadDash(){ try{ S.dash = await api('GET', '/api/learning-support/dashboard'); }catch(e){ S.dash = { error: e.message }; } if(S.tab === 'dash') draw(); }
  function bars(obj){ const max = Math.max(1, ...Object.values(obj)); return Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="ls-row" style="margin:4px 0"><span style="width:110px">${esc(k)}</span><div class="ls-bar" style="flex:1"><i style="width:${Math.round(v / max * 100)}%"></i></div><b>${v}</b></div>`).join('') || '<p class="ls-muted">None yet.</p>'; }
  function tDash(){
    const j = S.dash; if(!j) return '<div class="ls-empty">Loading…</div>'; if(j.error) return `<div class="ls-chip r">${esc(j.error)}</div>`;
    const s = j.stats; const list = (arr, empty) => arr.length ? arr.map(x => `<div class="ls-card late"><b>${esc(x.name)}</b> <small>${esc(x.className)} ${esc(x.section || '')} · ${esc(x.subject)} · ${esc(x.ownerName || '')}${x.quietDays ? ' · quiet ' + x.quietDays + ' days' : ''}</small> <button class="ls-btn sm alt" onclick="lsStudent('${(findCase(x.id) || {}).studentId || ''}')">Records</button></div>`).join('') : `<p class="ls-muted">${empty}</p>`;
    return `<div class="ls-kpis">
      <button class="ls-kpi ${j.watchNoPlan ? 'warn' : 'good'}" onclick="lsGo('watch','none')"><b>${j.watchNoPlan}</b><span>On the watch list, no plan yet (${j.watchHigh} urgent)</span></button>
      <button class="ls-kpi" onclick="lsGo('plans','open')"><b>${s.active}</b><span>Active plans (Tier 2: ${s.tiers[2] || 0} · Tier 3: ${s.tiers[3] || 0})</span></button>
      <button class="ls-kpi good" onclick="lsGo('plans','done')"><b>${s.improved}</b><span>Children improved${s.improvedPct != null ? ' (' + s.improvedPct + '% of those who started)' : ''}</span></button>
      <button class="ls-kpi"><b>${s.avgLevelGain != null ? '+' + s.avgLevelGain : '—'}</b><span>Average level gained</span></button>
      <button class="ls-kpi ${j.overdue.length ? 'warn' : 'good'}" onclick="lsGo('plans','late')"><b>${j.overdue.length}</b><span>No teacher note for ${S.d.settings.escalateDays}+ days</span></button>
      <button class="ls-kpi" onclick="lsGo('plans','review')"><b>${j.reviewsDue.length}</b><span>Re-tests due</span></button></div>
      <p class="ls-muted">The watch list covers ${j.watchTotal} of ${j.studentsTotal} children. Tap any tile to open the records behind it.</p>
      ${adviceCard('🩺 Programme health — what may go wrong, and what to do', j.advice)}${(j.advice || []).length ? '' : '<div class="ls-banner ok">✓ Nothing needs attention in the programme right now.</div>'}
      <h3>Teacher goals</h3>${j.goals && j.goals.length ? `<div class="ls-wr"><table class="ls-t"><thead><tr><th>Teacher</th><th>Levels checked</th><th>Plans started</th><th>Notes overdue</th><th>Re-tests due</th><th>Parents not told</th></tr></thead><tbody>${j.goals.map(g => `<tr><td>${esc(g.name)} ${g.blocking ? '<span class="ls-chip r">behind</span>' : ''}</td><td><span class="ls-chip ${stClass(g.screen.state)}">${g.screen.done}/${g.screen.total}</span> <small>${g.screen.state === 'overdue' ? 'overdue' : g.screen.state === 'done' ? '' : esc(dueTxt(g.screen))}</small></td><td>${g.plan.remaining ? `<span class="ls-chip ${stClass(g.plan.state)}">${g.plan.remaining} still to start</span>` : '<span class="ls-chip g">✓</span>'}</td><td>${g.followOverdue ? `<b style="color:#d63a5a">${g.followOverdue}</b>` : 0}</td><td>${g.reviewsDue}</td><td>${g.untold}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">No teacher has children or plans in the programme yet.</p>'}
      <h3>Teacher follow-up</h3>${s.teachers.length ? `<div class="ls-wr"><table class="ls-t"><thead><tr><th>Teacher</th><th>Active plans</th><th>Overdue</th><th>No note yet</th><th>Avg attendance</th></tr></thead><tbody>${s.teachers.map(t => `<tr><td>${esc(t.name)}</td><td>${t.active}</td><td>${t.overdue ? `<b style="color:#d63a5a">${t.overdue}</b>` : 0}</td><td>${t.noNote}</td><td>${t.avgAttendPct != null ? t.avgAttendPct + '%' : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">No active plans yet.</p>'}
      <h3>Not following up (with the Principal)</h3>${list(j.overdue, 'All teachers are up to date. 🎉')}
      <h3>Not responding to support</h3>${list(j.notResponding, 'Nobody is stuck right now.')}
      <div class="ls-row" style="align-items:flex-start"><div style="flex:1;min-width:260px"><h3>Active plans by subject</h3>${bars(s.bySubject)}</div><div style="flex:1;min-width:260px"><h3>Active plans by class</h3>${bars(s.byClass)}</div></div>
      <div style="margin-top:10px"><h3>Watch list by age group</h3>${bars(Object.fromEntries(Object.entries(j.watchByBand).map(([k, v]) => [(L().BAND_LABEL || {})[k] || k, v])))}</div>`;
  }

  /* ---------- settings (Admin) ---------- */
  function tSettings(){
    const s = S.d.settings;
    const num = (k, label, hint, lo, hi) => `<div><label>${label}</label><input type="number" id="st_${k}" value="${s[k]}" min="${lo}" max="${hi}"><div class="ls-muted" style="font-size:.78rem">${hint}</div></div>`;
    return `<div class="ls-card"><div class="ls-row sp"><div><b>Learning Support is ${s.enabled ? 'ON' : 'OFF'}</b><p class="ls-muted" style="margin:2px 0 0">Nothing is sent to parents. Teachers see only the children they teach.</p></div><button class="ls-btn ${s.enabled ? 'red' : ''}" onclick="lsSwitch(${!s.enabled})">Switch ${s.enabled ? 'OFF' : 'ON'}</button></div></div>
      <div class="ls-card"><div class="ls-row sp"><div><b>Standard level test: ${s.standardTest ? 'ON' : 'OFF'}</b><p class="ls-muted" style="margin:2px 0 0">${s.standardTest ? 'Where a class and subject has an approved question bank, teachers get a fresh test paper for each child and cannot type the level themselves. Elsewhere (and for Speaking and Listening) they still choose 1–5.' : 'OFF: teachers type a level from 1 to 5. Prepare and approve the questions in the Test bank tab first, then switch this ON.'}</p></div><button class="ls-btn ${s.standardTest ? 'red' : ''}" onclick="lsStdSwitch(${!s.standardTest})">Switch ${s.standardTest ? 'OFF' : 'ON'}</button></div></div>
      ${window.lsReviewSettingsCard ? window.lsReviewSettingsCard(s) : ''}
      <div class="ls-card"><div class="ls-row sp"><div><b>Teachers can use Learning Support: ${s.teachersEnabled ? 'ON' : 'OFF'}</b><p class="ls-muted" style="margin:2px 0 0">${s.teachersEnabled ? 'Teachers see the sidebar entry, their watch list and plans.' : 'Only you and the Principal can see and try it. Switch this ON when you are happy for teachers to start.'}</p></div><button class="ls-btn ${s.teachersEnabled ? 'red' : ''}" onclick="lsTeacherSwitch(${!s.teachersEnabled})">Switch ${s.teachersEnabled ? 'OFF' : 'ON'}</button></div></div>
      <div class="ls-card"><div class="ls-row sp"><div><b>Parents see a small "extra help" card: ${s.parentVisible ? 'ON' : 'OFF'}</b><p class="ls-muted" style="margin:2px 0 0">A parent sees only: the subject, the days and the teacher's first name, a gentle word (Just started / Making progress / Doing well / Needs a little more time) and the home note the teacher wrote after telling them. No levels, tiers, marks or watch-list.</p></div><button class="ls-btn ${s.parentVisible ? 'red' : ''}" onclick="lsParentSwitch(${!s.parentVisible})">Switch ${s.parentVisible ? 'OFF' : 'ON'}</button></div></div>
      <h3>First phase — which classes start</h3><div class="ls-card"><p class="ls-muted" style="margin:0 0 8px">Tick the classes that begin now. Teachers, the watch list, goals and the dashboard cover only these classes. Leave all unticked to include the whole school. You can add more classes any time.</p>${(S.d.allClasses || []).map(c => `<label style="display:inline-flex;gap:6px;align-items:center;margin:3px 12px 3px 0;font-weight:600"><input type="checkbox" class="st_pilot" value="${esc(c)}" ${(s.pilotClasses || []).includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('') || '<span class="ls-muted">Classes will show here.</span>'}</div>
      <h3>Deadlines every teacher must meet</h3><div class="ls-form ls-row" style="align-items:flex-start;gap:14px"><div><label>Levels checked by</label><input type="date" id="st_screenBy" value="${esc(s.screenBy)}"><div class="ls-muted" style="font-size:.78rem">Every class and subject teacher records a level for each child</div></div><div><label>Plans started by</label><input type="date" id="st_planBy" value="${esc(s.planBy)}"><div class="ls-muted" style="font-size:.78rem">Every urgent / needs-help child has a plan</div></div>${num('parentTellDays', 'Tell the parents within (days)', 'After a plan starts', 1, 30)}${num('maxPlansPerTeacher', 'Most plans for one teacher', 'Above this = overloaded', 3, 40)}</div>
      <h3>Who joins the watch list</h3><div class="ls-form ls-row" style="align-items:flex-start;gap:14px">${num('passPct', 'Pass mark (%)', 'Below this = "below pass"', 20, 60)}${num('weakPct', 'Weak mark (%)', 'Below this = "weak"', 30, 80)}${num('dropPts', 'Marks fell by (points)', 'Between the last two exams', 5, 40)}${num('attLow', 'Low attendance (%)', 'Last ' + s.attDays + ' days', 50, 95)}${num('attVeryLow', 'Very low attendance (%)', '', 30, 90)}${num('hwRepeat', 'Homework "not done" times', 'Last ' + s.hwDays + ' days', 2, 15)}${num('watchPoints', 'Points to join the list', 'Higher = fewer children', 2, 8)}</div>
      <h3>Follow-up and exit</h3><div class="ls-form ls-row" style="align-items:flex-start;gap:14px">${num('followUpDays', 'Teacher reminder after (days)', 'No session note for this long', 3, 21)}${num('escalateDays', 'Goes to the Principal after (days)', '', 5, 45)}${num('reviewWeeks', 'Re-test after (weeks)', 'Default for a new plan', 3, 12)}${num('minSessions', 'Sessions before a child can exit', '', 3, 20)}${num('minAttendPct', 'Attendance needed to exit (%)', '', 40, 100)}${num('groupMax', 'Largest group', '', 3, 20)}</div>
      ${errBox('stErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" onclick="lsSaveSettings()">Save settings</button></div>
      <p class="ls-muted">Who can do what: Roles &amp; Permissions → Learning Support. Teachers can view, add and edit; only the Principal and Admin can close a plan or see the dashboard.</p>`;
  }
  window.lsTeacherSwitch = async function(on){ try{ await api('PUT', '/api/learning-support/settings', { teachersEnabled: on }); toast(on ? 'Teachers can now use Learning Support.' : 'Learning Support is hidden from teachers.'); if(window.lsRecheckVisible) window.lsRecheckVisible(); await load(); S.tab = 'settings'; draw(); }catch(e){ toast(e.message); } };
  window.lsParentSwitch = async function(on){ try{ await api('PUT', '/api/learning-support/settings', { parentVisible: on }); toast(on ? 'Parents can now see the small card.' : 'Parent card is OFF.'); await load(); S.tab = 'settings'; draw(); }catch(e){ toast(e.message); } };
  window.lsSaveSettings = async function(){
    const keys = ['parentTellDays', 'maxPlansPerTeacher', 'passPct', 'weakPct', 'dropPts', 'attLow', 'attVeryLow', 'hwRepeat', 'watchPoints', 'followUpDays', 'escalateDays', 'reviewWeeks', 'minSessions', 'minAttendPct', 'groupMax'], b = {};
    keys.forEach(k => { const el = $('st_' + k); if(el) b[k] = Number(el.value); });
    ['screenBy', 'planBy'].forEach(k => { const el = $('st_' + k); if(el) b[k] = el.value || ''; });
    b.pilotClasses = [...document.querySelectorAll('.st_pilot')].filter(x => x.checked).map(x => x.value);
    try{ await api('PUT', '/api/learning-support/settings', b); toast('Settings saved.'); await load(); S.tab = 'settings'; draw(); }catch(e){ err('stErr', e.message); }
  };

  /* Sidebar entry: always for the Admin; for everyone else only once the Admin has switched Learning Support ON. */
  let visKey = '', visible = false, visAsk = null;
  const me = () => { try{ return currentUser; }catch(e){ return null; } };
  const vKey = () => { const u = me(); return u ? (u.id || u.username || '') + '|' + u.role : ''; };
  window.lsVisible = function(){ const u = me(); return !!u && (u.role === 'Admin' || (visKey === vKey() && visible)); };
  async function checkVisible(){
    const k = vKey(); if(!k) return false; const u = me(); if(u.role === 'Admin') return true;
    if(visKey === k) return visible;
    if(!visAsk) visAsk = fetch('/api/learning-support/settings', { headers: hdr() }).then(r => r.ok ? r.json() : null).then(j => !!(j && j.settings && j.settings.enabled && (j.settings.teachersEnabled || j.settings.reviewOn))).catch(() => false).then(v => { visKey = k; visible = v; visAsk = null; return v; });
    return visAsk;
  }
  async function applyVisible(){
    const k = vKey(); if(!k || k === visKey) return;
    const now = await checkVisible(), b = $('navLearnSupport'); if(!b) return;
    if(!now && me().role !== 'Admin') b.style.display = 'none';
    if(now){ try{ const allowed = getRoleViews(me().role) || []; if((allowed.includes('learn_support') || allowed.includes('question_review')) && (typeof isAddonOn !== 'function' || isAddonOn('learnsupport'))) b.style.display = 'flex'; }catch(e){}
      try{ if(me().role === 'Teacher'){ const m = await fetch('/api/learning-support/mine', { headers: hdr() }).then(r => r.ok ? r.json() : null); if(m && m.on && m.open){ let nb = b.querySelector('.ls-nb'); if(!nb){ nb = document.createElement('span'); b.appendChild(nb); } nb.textContent = m.open; nb.className = 'ls-nb' + (m.blocking ? ' red' : ''); } } }catch(e){} }
  }
  setInterval(applyVisible, 1500);
  window.lsRecheckVisible = () => { visKey = ''; return applyVisible(); };

  /* ---------- the small card a parent sees on the portal home (only when the Admin has switched it on) ---------- */
  async function parentCard(body){
    if(!body || !window.currentUser || currentUser.role !== 'Parent') return;
    css(); const old = $('lsParent'); if(old) old.remove();
    let j; try{ j = await fetch('/api/learning-support/parent', { headers: hdr() }).then(r => r.ok ? r.json() : { items: [] }); }catch(e){ return; }
    if(!j.items || !j.items.length) return;
    const te = (() => { try{ return localStorage.getItem('portalLang') === 'te'; }catch(e){ return false; } })();
    const T = te ? { h: 'ప్రత్యేక సహాయం', t: 'టీచర్', w: 'ఎప్పుడు', home: 'ఇంట్లో మీరు చేయగలిగినది', fin: 'పూర్తయింది — మంచి పురోగతి!' } : { h: 'Extra help for your child', t: 'Teacher', w: 'When', home: 'What you can do at home', fin: 'Finished — wonderful progress!' };
    const box = document.createElement('div'); box.id = 'lsParent';
    box.innerHTML = j.items.map(i => `<div class="ls-pc"><b>🌱 ${esc(T.h)} — ${esc(i.childName)}</b><div style="margin-top:4px">${esc(i.label)}${i.status === 'finished' ? ` · <b>${esc(T.fin)}</b>` : ` · <b>${esc(i.progress)}</b>`}</div>${i.when ? `<small>${esc(T.w)}: ${esc(i.when)}</small>` : ''}${i.teacher ? `<small> · ${esc(T.t)}: ${esc(i.teacher)}</small>` : ''}${i.homeNote ? `<div style="margin-top:4px"><small><b>${esc(T.home)}:</b> ${esc(i.homeNote)}</small></div>` : ''}</div>`).join('');
    body.insertBefore(box, body.firstChild);
  }
  function wrapPortal(){
    if(typeof window.renderMyProfileBody !== 'function' || window.renderMyProfileBody.__ls) return;
    const o = window.renderMyProfileBody;
    window.renderMyProfileBody = async function(){ const r = await o.apply(this, arguments); try{ await parentCard($('myProfileBody')); }catch(e){} return r; };
    window.renderMyProfileBody.__ls = true;
  }
  wrapPortal(); window.addEventListener('load', wrapPortal);

  /* =====================================================================================================
     STANDARD LEVEL TEST — the teacher tests one child at a time with a fresh paper; the Admin / Principal keep the question bank
     ===================================================================================================== */
  const stdOn = () => !!(S.d && S.d.settings && S.d.settings.standardTest);
  const NOT_TESTABLE = ['Listening', 'Speaking'];
  S.rdy = {};                                                                     // class|subject|skill -> true / false (is an approved bank ready?)
  function stdReady(cls, subj, skill){
    if(!stdOn() || !cls || NOT_TESTABLE.includes(skill || '')) return false;
    const k = [cls, subj, skill || ''].join('|');
    if(S.rdy[k] === undefined){
      S.rdy[k] = false;
      api('GET', `/api/learning-support/tests/ready?className=${encodeURIComponent(cls)}&subject=${encodeURIComponent(subj)}&skill=${encodeURIComponent(skill || '')}`)
        .then(j => { S.rdy[k] = !!j.ready; if(j.ready){ const b = $('lsBody'); if(b && S.tab === 'levels') b.innerHTML = tabBody(); if($('lvStdBox')) lsLvStd(); } }).catch(() => {});
    }
    return S.rdy[k];
  }
  const testMode = (cls, subj, skill) => stdOn() && !can('manage') && stdReady(cls, subj, skill);

  /* ----- teacher: the test, one question at a time ----- */
  const T = { id: '', items: [], name: '', subj: '', skill: '', sel: null, busy: false };
  window.lsStdStart = async function(studentId, name, subj, skill){
    T.name = name || ''; T.subj = subj; T.skill = skill || ''; T.sel = null;
    try{ const r = await api('POST', '/api/learning-support/tests/start', { studentId, subject: subj, skill: skill || '' }); T.id = r.test.id; T.items = r.test.items; stdDraw(); }
    catch(e){ toast(e.message); }
  };
  window.lsLvStdGo = function(){ const o = $('lsOv'); closeModal(); lsStdStart(o ? o.dataset.sid : '', o ? o.dataset.nm : '', $('lvSubj') ? $('lvSubj').value : T.subj, $('lvSkill') ? $('lvSkill').value : T.skill); };
  window.lsLvStd = function(){
    const o = $('lsOv'), box = $('lvStdBox'); if(!o || !box) return;
    const on = testMode(o.dataset.cls, $('lvSubj').value, $('lvSkill') ? $('lvSkill').value : '');
    box.innerHTML = on ? `<div class="ls-guide"><b>This level comes from the standard test.</b><br>The ERP gives this child a fresh question paper. You read each question, tap the option the child chose, and the ERP works out the level. You cannot type a level yourself here.</div><button class="ls-btn" onclick="lsLvStdGo()">Start the standard test</button>` : '';
    const man = $('lvManual'); if(man) man.style.display = on ? 'none' : '';
  };
  function stdDraw(){
    const nxt = T.items.findIndex(x => x.answered === null), total = T.items.length;
    if(nxt < 0){
      modal(`<h3 style="margin:0">All ${total} answers recorded</h3><p><b>${esc(T.name)}</b> · ${esc(focusName(T.subj, T.skill))}</p><p class="ls-muted">Press Finish and the ERP will mark the test and set the level. After that nothing can be changed.</p>${errBox('stErr')}<div class="ls-row"><button class="ls-btn" id="stFin" onclick="lsStdFinish()">Finish the test</button><button class="ls-btn alt" onclick="lsClose0()">Close</button></div>`);
      return;
    }
    const q = T.items[nxt], letters = ['A', 'B', 'C', 'D'];
    modal(`<div class="ls-row sp"><small class="ls-muted"><b>${esc(T.name)}</b> · ${esc(focusName(T.subj, T.skill))}</small><small class="ls-muted">Question ${nxt + 1} of ${total}</small></div>
      <div class="ls-bar" style="margin:6px 0 12px"><i style="width:${Math.round(nxt / total * 100)}%;display:block;height:100%;background:#188f86"></i></div>
      <p style="font-size:1.15rem;font-weight:700;margin:6px 0 12px">${esc(q.text)}</p>
      <div id="stOpts">${q.options.map((t, i) => `<button type="button" class="ls-btn alt" style="display:block;width:100%;text-align:left;margin:6px 0;padding:12px" data-i="${i}" onclick="lsStdPick(${i})"><b>${letters[i]}.</b> ${esc(t)}</button>`).join('')}</div>
      <p class="ls-muted" style="font-size:.82rem">Read the question to the child. Then tap the option <b>the child chose</b> (not the one you think is right). Once locked it cannot be changed.</p>${errBox('stErr')}
      <div class="ls-row"><button class="ls-btn" id="stLock" disabled onclick="lsStdLock()">Lock this answer</button><button class="ls-btn alt" onclick="lsClose0()">Pause (continue later)</button></div>`);
    T.sel = null;
  }
  window.lsStdPick = function(i){ T.sel = i; document.querySelectorAll('#stOpts button').forEach(b => { const on = Number(b.dataset.i) === i; b.style.borderColor = on ? '#188f86' : ''; b.style.background = on ? 'rgba(24,143,134,.14)' : ''; }); const l = $('stLock'); if(l) l.disabled = false; };
  window.lsStdLock = async function(){
    if(T.sel === null || T.busy) return; T.busy = true; const nxt = T.items.findIndex(x => x.answered === null);
    try{ await api('POST', `/api/learning-support/tests/${T.id}/answer`, { qid: T.items[nxt].qid, shown: T.sel }); T.items[nxt].answered = T.sel; T.busy = false; stdDraw(); }
    catch(e){ T.busy = false; err('stErr', e.message); }
  };
  window.lsStdFinish = async function(){
    const b = $('stFin'); if(b) b.disabled = true;
    try{
      const r = (await api('POST', `/api/learning-support/tests/${T.id}/finish`)).result, g = ((L().LEVEL_GUIDE || {})[T.subj + '|' + T.skill] || [])[r.level - 1] || '';
      modal(`<h3 style="margin:0">Test finished</h3><p><b>${esc(T.name)}</b> · ${esc(focusName(T.subj, T.skill))}</p><div style="text-align:center;margin:10px 0"><div style="font-size:.9rem;opacity:.7">Level</div><div style="font-size:3rem;font-weight:800;color:#188f86">${r.level}</div><div class="ls-muted">${r.right} of ${r.total} answers right</div></div>
        ${g ? `<div class="ls-guide"><b>Level ${r.level}:</b> ${esc(g)}</div>` : ''}<p class="ls-muted" style="font-size:.84rem">The level is saved and locked. Only the Principal can cancel it. The next child gets a different paper.</p>
        <div class="ls-row"><button class="ls-btn" onclick="lsClose0();lsStdAfter()">Next child</button></div>`);
      S.rdy = {};
    }catch(e){ err('stErr', e.message); if(b) b.disabled = false; }
  };
  window.lsStdAfter = async function(){ const sc = S.screen; if(S.tab === 'levels' && sc.cls){ await lsScr('cls', sc.cls); } await load(); };
  window.lsStdRow = function(i){ const r = S.screen.rows[i]; lsStdStart(r.id, r.name, S.screen.subj, S.screen.skill); };

  /* ----- Admin / Principal: question bank + review ----- */
  S.bank = { d: null, rev: null, cls: '', subj: 'Maths', skill: '' };
  const bankSkills = subj => ((L().FOCUS || []).find(x => x.subject === subj) || { skills: [''] }).skills.filter(s => !NOT_TESTABLE.includes(s));
  async function bankLoad(){
    const B = S.bank; B.d = null; B.rev = null;
    try{
      B.d = await api('GET', `/api/learning-support/qbank?className=${encodeURIComponent(B.cls)}&subject=${encodeURIComponent(B.subj)}&skill=${encodeURIComponent(B.skill)}`);
      B.rev = await api('GET', '/api/learning-support/tests/review');
    }catch(e){ B.d = { error: e.message }; }
    if(S.tab === 'stdtest'){ const b = $('lsBody'); if(b) b.innerHTML = tStd(); }
  }
  window.lsBank = function(k, v){ const B = S.bank; B[k] = v; if(k === 'subj') B.skill = bankSkills(v)[0] || ''; bankLoad(); const b = $('lsBody'); if(b) b.innerHTML = tStd(); };
  const lvLbl = n => `<span class="ls-lv l${n}">${n}</span>`;
  function tStd(){
    const B = S.bank, d = B.d;
    if(!d){ if(!B.loading){ B.loading = true; bankLoad().finally(() => { B.loading = false; }); } return '<div class="ls-empty">Loading…</div>'; }
    if(d.error) return `<div class="ls-card late"><b>${esc(d.error)}</b></div>`;
    const subjects = (L().FOCUS || []).map(f => f.subject), skills = bankSkills(B.subj);
    const cov = d.coverage.length ? `<div class="ls-wr"><table class="ls-t"><thead><tr><th>Class</th><th>Subject</th><th>Level 1</th><th>2</th><th>3</th><th>4</th><th>5</th><th>Drafts</th><th></th></tr></thead><tbody>${d.coverage.map(c => `<tr><td>${esc(c.className)}</td><td>${esc(focusName(c.subject, c.skill))}</td>${[1, 2, 3, 4, 5].map(l => `<td style="${c.approved[l] < d.rules.minPool ? 'color:#d63a5a;font-weight:700' : ''}">${c.approved[l]}</td>`).join('')}<td>${c.draft || ''}</td><td>${c.ready ? '<span class="ls-chip g">Ready</span>' : `<span class="ls-chip y">Needs ${d.rules.minPool}+ at each level</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">No questions yet. Choose a class and subject below and add the first ones.</p>';
    const list = B.cls ? `<div class="ls-row sp" style="margin:10px 0"><b>${esc(B.cls)} · ${esc(focusName(B.subj, B.skill))}</b><span class="ls-row">${can('create') ? `<button class="ls-btn sm" onclick="lsQForm()">+ Add a question</button><button class="ls-btn sm alt" onclick="lsQBulk()">Paste many</button>` : ''}${can('approve') && d.list.some(q => q.status === 'draft') ? `<button class="ls-btn sm alt" onclick="lsQApproveAll()">Approve all drafts</button>` : ''}</span></div>
      ${d.list.length ? d.list.map((q, i) => `<div class="ls-card"><div class="ls-row sp"><span>${lvLbl(q.level)} <span class="ls-chip ${q.status === 'approved' ? 'g' : 'y'}">${q.status === 'approved' ? 'Approved' : 'Draft'}</span> <small class="ls-muted">${esc(q.topic)}</small></span><span class="ls-row">${q.status === 'draft' && can('approve') ? `<button class="ls-btn sm" onclick="lsQAct('${q.id}','approve')">Approve</button>` : ''}${can('edit') ? `<button class="ls-btn sm alt" onclick="lsQForm(${i})">Edit</button>` : ''}${can('approve') ? `<button class="ls-btn sm alt" onclick="lsQAct('${q.id}','retire')">Retire</button>` : ''}</span></div>
        <div style="margin-top:6px;font-weight:600">${esc(q.text)}</div><div class="ls-muted" style="margin-top:4px">${q.options.map((o, k) => (k === q.correct ? `<b style="color:#188f86">✓ ${'ABCD'[k]}. ${esc(o)}</b>` : `${'ABCD'[k]}. ${esc(o)}`)).join(' &nbsp;·&nbsp; ')}</div></div>`).join('') : '<div class="ls-empty">No questions for this class and subject yet.</div>'}` : '<p class="ls-muted">Choose a class to see and add its questions.</p>';
    const rv = B.rev, idn = rv && rv.identical && rv.identical.length ? `<div class="ls-banner">⚠ ${rv.identical.map(x => `${esc(x.by)} tested ${x.count} children of ${esc(x.className)} ${esc(x.section)} (${esc(focusName(x.subject, x.skill))}) and every one scored ${x.right}/10 — worth checking`).join('<br>⚠ ')}</div>` : '';
    const rvt = rv && rv.tests.length ? `<div class="ls-wr"><table class="ls-t"><thead><tr><th>When</th><th>Child</th><th>Class</th><th>Subject</th><th>Level</th><th>Score</th><th>Teacher</th><th>Warnings</th><th></th></tr></thead><tbody>${rv.tests.slice(0, 60).map(t => `<tr style="${t.status === 'void' ? 'opacity:.5' : ''}"><td>${esc(dmy(String(t.at).slice(0, 10)))}</td><td>${esc(t.child)}</td><td>${esc(t.className)} ${esc(t.section)}</td><td>${esc(focusName(t.subject, t.skill))}</td><td>${t.level == null ? '—' : lvLbl(t.level)}</td><td>${t.right}/${t.total}</td><td>${esc(t.by)}</td><td>${t.status === 'void' ? `<span class="ls-chip">Cancelled: ${esc(t.voidReason)}</span>` : t.flags.map(f => `<span class="ls-chip y">${esc(f)}</span>`).join('')}</td><td>${t.status === 'done' && can('approve') ? `<button class="ls-btn sm alt" onclick="lsTestVoid('${t.id}')">Cancel</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ls-muted">No tests have been done yet.</p>';
    return `<div class="ls-card"><b>Standard level test — how it works</b><p class="ls-muted" style="margin:4px 0 0">Each level needs at least ${d.rules.minPool} approved questions for a class and subject. A teacher's test uses ${d.rules.perLevel} random questions from each level (10 in all), a different paper for every child, options in a shuffled order. Teachers never see the questions in advance or the answer key. Write each question from the Board syllabus, and name the chapter or learning outcome it tests. New questions start as <b>drafts</b> and are used only after they are approved.</p></div>
      <h3>Questions ready, by class</h3>${cov}
      <h3>Add or review questions</h3><div class="ls-filters"><select onchange="lsBank('cls',this.value)"><option value="">Class…</option>${d.classes.map(c => `<option ${B.cls === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><select onchange="lsBank('subj',this.value)">${subjects.map(s => `<option ${B.subj === s ? 'selected' : ''}>${s}</option>`).join('')}</select>${skills.length > 1 || skills[0] ? `<select onchange="lsBank('skill',this.value)">${skills.map(s => `<option ${B.skill === s ? 'selected' : ''}>${s}</option>`).join('')}</select>` : ''}</div>${list}
      <h3>Tests done — warnings and checks</h3>${idn}${rvt}`;
  }
  window.lsQForm = function(i){
    const B = S.bank, q = i == null ? null : B.d.list[i]; if(!B.cls) return toast('Choose a class first.');
    const o = modal(`<h3 style="margin:0">${q ? 'Edit question' : 'Add a question'}</h3><p class="ls-muted">${esc(B.cls)} · ${esc(focusName(B.subj, B.skill))}</p><div class="ls-form">
      <div class="ls-row"><div><label>Level (1 easiest – 5 class standard)</label><select id="qLv">${[1, 2, 3, 4, 5].map(n => `<option ${q && q.level === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div><div style="flex:1;min-width:180px"><label>Chapter / learning outcome</label><input type="text" id="qTopic" maxlength="160" value="${q ? esc(q.topic) : ''}" placeholder="e.g. Ch 3 Fractions"></div></div>
      <label>Question</label><textarea id="qText" rows="2" maxlength="600" style="width:100%">${q ? esc(q.text) : ''}</textarea>
      <label>Options (tick the correct one)</label>${[0, 1, 2, 3].map(k => `<div class="ls-row" style="margin:3px 0"><input type="radio" name="qCor" value="${k}" ${q ? (q.correct === k ? 'checked' : '') : (k === 0 ? 'checked' : '')}><b>${'ABCD'[k]}</b><input type="text" class="qOpt" maxlength="200" style="flex:1" value="${q && q.options[k] ? esc(q.options[k]) : ''}"></div>`).join('')}
      <small class="ls-muted">Leave option D empty for a 3-option question. ${q ? 'Saving sends the question back to draft until it is approved again.' : ''}</small>${errBox('qErr')}
      <div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="qSave">Save as draft</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div></div>`);
    $('qSave').onclick = async () => {
      err('qErr', ''); const opts = [...o.querySelectorAll('.qOpt')].map(x => x.value.trim()), cor = Number((o.querySelector('input[name=qCor]:checked') || {}).value || 0);
      const keep = opts.map((t, k) => ({ t, k })).filter(x => x.t), correct = keep.findIndex(x => x.k === cor);
      const body = { className: B.cls, subject: B.subj, skill: B.skill, level: Number($('qLv').value), text: $('qText').value, options: keep.map(x => x.t), correct, topic: $('qTopic').value };
      try{ if(q) await api('PUT', `/api/learning-support/qbank/${q.id}`, body); else await api('POST', '/api/learning-support/qbank', body); closeModal(); toast('Saved as a draft.'); bankLoad(); }catch(e){ err('qErr', e.message); }
    };
  };
  window.lsQBulk = function(){
    const B = S.bank; if(!B.cls) return toast('Choose a class first.');
    modal(`<h3 style="margin:0">Paste many questions</h3><p class="ls-muted">${esc(B.cls)} · ${esc(focusName(B.subj, B.skill))}. One question per line, parts separated by <b>|</b>:</p>
      <div class="ls-guide">level | question | option A | option B | option C | option D | correct letter | chapter<br><small>Example: 2 | What is 9 × 6? | 54 | 45 | 56 | 63 | A | Ch 1 Multiplication</small></div>
      <textarea id="qBulk" rows="10" style="width:100%"></textarea>${errBox('qErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn" id="qBSave">Save as drafts</button><button class="ls-btn alt" onclick="lsClose0()">Cancel</button></div>`, true);
    $('qBSave').onclick = async () => {
      err('qErr', '');
      try{ const r = await api('POST', '/api/learning-support/qbank', { className: B.cls, subject: B.subj, skill: B.skill, bulk: $('qBulk').value }); closeModal(); toast(`${r.saved} saved as drafts.${r.errors && r.errors.length ? ' ' + r.errors.length + ' line(s) skipped.' : ''}`); bankLoad(); }
      catch(e){ err('qErr', e.message); }
    };
  };
  window.lsQAct = async function(id, act){ try{ await api('POST', `/api/learning-support/qbank/${id}/${act}`, {}); toast(act === 'approve' ? 'Approved.' : 'Retired.'); S.rdy = {}; bankLoad(); }catch(e){ toast(e.message); } };
  window.lsQApproveAll = async function(){ const ids = S.bank.d.list.filter(q => q.status === 'draft').map(q => q.id); if(!ids.length) return; try{ const r = await api('POST', `/api/learning-support/qbank/${ids[0]}/approve`, { ids }); toast(`${r.done} approved.`); S.rdy = {}; bankLoad(); }catch(e){ toast(e.message); } };
  window.lsTestVoid = function(id){
    modal(`<h3 style="margin:0">Cancel this test?</h3><p class="ls-muted">The level it set is removed and the teacher can give the child a fresh paper. The reason is kept in the audit log.</p><label>Reason</label><input type="text" id="tvReason" maxlength="300" placeholder="e.g. child was unwell, teacher read the answers aloud">${errBox('tvErr')}<div class="ls-row" style="margin-top:12px"><button class="ls-btn red" id="tvGo">Cancel the test</button><button class="ls-btn alt" onclick="lsClose0()">Keep it</button></div>`);
    $('tvGo').onclick = async () => { err('tvErr', ''); try{ await api('POST', `/api/learning-support/tests/${id}/void`, { reason: $('tvReason').value }); closeModal(); toast('Test cancelled.'); bankLoad(); }catch(e){ err('tvErr', e.message); } };
  };
  window.lsStdSwitch = async function(on){ try{ await api('PUT', '/api/learning-support/settings', { standardTest: on }); toast(on ? 'Teachers now use the standard test where a question bank is ready.' : 'Standard test is OFF — teachers type levels as before.'); await load(); S.tab = 'settings'; draw(); }catch(e){ toast(e.message); } };

})();
