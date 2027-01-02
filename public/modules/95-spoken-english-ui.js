/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Spoken English - screens (add-on; only sent to schools that have it).
   Menu: Academics -> Spoken English. Teachers also get a tile on the teacher portal; students and parents get a card on the
   portal home. Tabs depend on what the person may do (the Spoken English permission matrix, Settings tab):
     My course | My progress | My child | Class | Assignments | School | Content | Settings
   Every rule (marking, who may see or change what, the learning path) is enforced by addons/spoken-english.js; this file only
   draws and sends answers. No AI: audio uses the phone's own voice (speech synthesis), nothing is sent anywhere else.
   ========================================================================== */
(function(){
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = id => document.getElementById(id);
  const toast = m => { try{ showToast(m); }catch(e){ console.log(m); } };
  const api = async (url, opt) => {
    const r = await fetch(url, Object.assign({ credentials: 'include', headers: { 'Content-Type': 'application/json' } }, opt || {}));
    let d = null; try{ d = await r.json(); }catch(e){}
    if(!r.ok){ const err = new Error((d && d.error) || 'Something went wrong.'); err.code = d && d.code; err.status = r.status; throw err; }
    return d;
  };
  const get = u => api(u);
  const post = (u, b) => api(u, { method: 'POST', body: JSON.stringify(b || {}) });
  const put = (u, b) => api(u, { method: 'PUT', body: JSON.stringify(b || {}) });
  const enc = encodeURIComponent;
  const dmy = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[3] + '-' + m[2] + '-' + m[1] : (s || ''); };
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  /* currentUser is a top-level `let` in the app's scripts, so it is not on window: read it directly */
  const me = () => { try{ return (typeof currentUser !== 'undefined' && currentUser) || null; }catch(e){ return null; } };
  const role = () => (me() && me().role) || '';

  /* ---------- words on screen, in English and Telugu ---------- */
  const W = {
    en: { title: 'Spoken English', myCourse: 'My course', myProgress: 'My progress', myChild: 'My child', cls: 'Class', asg: 'Assignments', school: 'School', content: 'Content', settings: 'Settings',
      next: 'Your next lessons', why: 'Why', start: 'Start', placement: 'Placement test', placementSub: 'About 5 to 10 minutes. It finds your level in each skill, so you study only what you still need.',
      takeTest: 'Take the placement test', level: 'Level', waitConfirm: 'waiting for the teacher to confirm', confirmed: 'confirmed', thisWeek: 'Lessons this week', termPoints: 'Points this term',
      units: 'Units done', today: 'Today', doneToday: 'Done for today. Well done!', notOpen: 'Your school will open the Spoken English course soon.', waitReview: 'Your level is being checked by the Principal. It will open soon.',
      due: 'due', late: 'late', badges: 'Badges', skills: 'Your nine skills', mistakes: 'Mistakes library', tryAgain: 'Try again', right: 'Right', wrong: 'Not yet', check: 'Check', nextQ: 'Next',
      finish: 'Finish', scoreCard: 'Score card', outOf10: 'out of 10', points: 'points', strength: 'Strength', fixNext: 'Fix next', nextLesson: 'Next lesson', close: 'Close', yourAnswer: 'Your answer',
      correct: 'Right answer', listen: 'Listen', slow: 'Slow', play: 'Play', goal: 'Goal', explain: 'Explanation', words: 'New words', read: 'Read', practise: 'Practise', say: 'Say it', recap: 'Recap',
      repeat: 'Listen, then say it aloud. Practice only: this is not marked.', skip: 'Skip what you know', noLessons: 'No lessons to show yet.', levelSkip: 'You passed three unit checks in a row. Ask your teacher for the level-skip test.',
      empty: 'Nothing yet.', growth: 'Growth since the placement test', attempts: 'Recent work', changes: 'Changes by your teacher', practiceOnly: 'Practice only' },
    te: { title: 'స్పోకెన్ ఇంగ్లీష్', myCourse: 'నా కోర్సు', myProgress: 'నా ప్రగతి', myChild: 'నా బిడ్డ', cls: 'తరగతి', asg: 'అసైన్‌మెంట్లు', school: 'పాఠశాల', content: 'పాఠ్యాంశం', settings: 'సెట్టింగ్‌లు',
      next: 'మీ తదుపరి పాఠాలు', why: 'ఎందుకు', start: 'ప్రారంభించు', placement: 'స్థాయి పరీక్ష', placementSub: 'సుమారు 5 నుండి 10 నిమిషాలు. ప్రతి నైపుణ్యంలో మీ స్థాయిని కనుగొంటుంది, కాబట్టి మీకు అవసరమైనది మాత్రమే నేర్చుకుంటారు.',
      takeTest: 'స్థాయి పరీక్ష రాయండి', level: 'స్థాయి', waitConfirm: 'టీచర్ నిర్ధారించాలి', confirmed: 'నిర్ధారించారు', thisWeek: 'ఈ వారం పాఠాలు', termPoints: 'ఈ టర్మ్ పాయింట్లు',
      units: 'పూర్తైన యూనిట్లు', today: 'ఈ రోజు', doneToday: 'ఈ రోజుకి పూర్తయింది. చాలా బాగుంది!', notOpen: 'మీ పాఠశాల త్వరలో స్పోకెన్ ఇంగ్లీష్ కోర్సు ప్రారంభిస్తుంది.', waitReview: 'మీ స్థాయిని ప్రిన్సిపాల్ పరిశీలిస్తున్నారు. త్వరలో తెరుచుకుంటుంది.',
      due: 'గడువు', late: 'ఆలస్యం', badges: 'బ్యాడ్జీలు', skills: 'మీ తొమ్మిది నైపుణ్యాలు', mistakes: 'తప్పుల జాబితా', tryAgain: 'మళ్ళీ ప్రయత్నించు', right: 'సరైనది', wrong: 'ఇంకా కాదు', check: 'చూడు', nextQ: 'తర్వాత',
      finish: 'ముగించు', scoreCard: 'స్కోర్ కార్డు', outOf10: '10 కి', points: 'పాయింట్లు', strength: 'బలం', fixNext: 'తర్వాత సరిచేయాల్సింది', nextLesson: 'తదుపరి పాఠం', close: 'మూసివేయి', yourAnswer: 'మీ సమాధానం',
      correct: 'సరైన సమాధానం', listen: 'వినండి', slow: 'నెమ్మదిగా', play: 'వినిపించు', goal: 'లక్ష్యం', explain: 'వివరణ', words: 'కొత్త పదాలు', read: 'చదవండి', practise: 'అభ్యాసం', say: 'చెప్పండి', recap: 'సారాంశం',
      repeat: 'విని, బిగ్గరగా చెప్పండి. ఇది అభ్యాసం మాత్రమే, మార్కులు లేవు.', skip: 'తెలిసినది దాటవేయండి', noLessons: 'ఇంకా పాఠాలు లేవు.', levelSkip: 'మీరు వరుసగా మూడు యూనిట్ పరీక్షలు పాస్ అయ్యారు. స్థాయి దాటే పరీక్ష కోసం టీచర్‌ను అడగండి.',
      empty: 'ఇంకా ఏమీ లేదు.', growth: 'స్థాయి పరీక్ష నుండి ప్రగతి', attempts: 'ఇటీవలి పని', changes: 'టీచర్ చేసిన మార్పులు', practiceOnly: 'అభ్యాసం మాత్రమే' },
  };
  const S = { cfg: null, tab: '', te: false, learners: [], cur: '', courses: null, classes: null, cls: null, clsFilter: '', asg: null, school: null, teachers: null };
  const t = k => (W[S.te ? 'te' : 'en'][k] || W.en[k] || k);
  const tt = (en, te) => (S.te && te ? te : en);
  const caps = () => (S.cfg && S.cfg.caps) || {};
  const levelName = lv => S.cfg ? tt(S.cfg.levelNames[lv], S.cfg.levelNamesTe[lv]) : lv;
  const skillName = k => { const s = S.cfg && S.cfg.skills.find(x => x.key === k); return s ? tt(s.en, s.te) : k; };

  /* ---------- the voice that reads aloud (97-spoken-english-voice.js) ---------- */
  function speak(text, slow){ if(window.SEV) SEV.play(text, slow); }
  const hush = () => { if(window.SEV) SEV.stop(); };
  const sayBtns = (text) => `<span class="se-say"><button type="button" class="se-btn se-sm" data-say="${esc(text)}" onclick="SE.say(this,0)" aria-label="${esc(t('play'))}">🔊 ${esc(t('play'))}</button><button type="button" class="se-btn se-sm" data-say="${esc(text)}" onclick="SE.say(this,1)">🐢 ${esc(t('slow'))}</button></span>`;

  /* ---------- look ---------- */
  function css(){
    if($('seCss')) return;
    const s = document.createElement('style'); s.id = 'seCss';
    s.textContent = `
      .se-wrap{margin:8px 0 28px;font-family:inherit}
      .se-wrap, .se-box{font-family:inherit, 'Noto Sans Telugu', 'Gautami', 'Nirmala UI', sans-serif}
      .se-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
      .se-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}
      .se-tab{border:1px solid var(--border);background:#fff;border-radius:999px;padding:7px 14px;font-size:.82rem;font-weight:600;cursor:pointer}
      .se-tab.on{background:var(--navy);color:#fff;border-color:var(--navy)}
      .se-card{background:#fff;border:1px solid var(--border);border-radius:14px;padding:14px 16px;margin-bottom:12px}
      .se-card h4{margin:0 0 6px}
      .se-hint{font-size:.8rem;color:var(--ink-soft);margin:4px 0 10px;line-height:1.5}
      .se-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:8px 0 12px}
      .se-kpi{border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:#fafbff;text-align:left;font:inherit;cursor:default}
      button.se-kpi{cursor:pointer}button.se-kpi:hover{border-color:var(--navy)}
      .se-kpi b{font-size:1.35rem;display:block}.se-kpi small{color:var(--ink-soft);font-size:.74rem}
      .se-kpi.bad{border-color:#f0b4b0;background:#fff4f3}.se-kpi.good{border-color:#bfe3cd;background:#f2fbf5}
      .se-btn{border:1px solid var(--border);background:#fff;border-radius:10px;padding:8px 12px;font:inherit;font-size:.85rem;cursor:pointer}
      .se-btn.pri{background:var(--teal,#188F86);border-color:var(--teal,#188F86);color:#fff;font-weight:700}
      .se-btn.navy{background:var(--navy);border-color:var(--navy);color:#fff}
      .se-btn.se-sm{padding:4px 9px;font-size:.76rem;border-radius:8px}
      .se-btn:disabled{opacity:.5;cursor:not-allowed}
      .se-say{display:inline-flex;gap:6px;margin:0 6px;vertical-align:middle}
      .se-path{display:grid;gap:8px}
      .se-step{display:flex;gap:12px;align-items:center;justify-content:space-between;border:1px solid var(--border);border-radius:12px;padding:10px 12px}
      .se-step small{display:block;color:var(--ink-soft);font-size:.76rem;margin-top:2px}
      .se-tag{display:inline-block;border-radius:999px;padding:1px 9px;font-size:.7rem;font-weight:700;background:#eef1f6;color:#34405a;margin-left:6px}
      .se-tag.red{background:#fde8e6;color:#a1271c}.se-tag.green{background:#e3f5ea;color:#1d6b40}.se-tag.gold{background:#fff3d6;color:#7a5600}
      .se-bar{display:flex;gap:8px;align-items:center;margin:5px 0;font-size:.84rem}
      .se-bar span:first-child{width:150px}
      .se-meter{flex:1;height:10px;border-radius:6px;background:#eef1f6;overflow:hidden;min-width:60px}.se-meter i{display:block;height:100%;border-radius:6px;background:var(--teal,#188F86)}
      .se-table{width:100%;border-collapse:collapse;font-size:.84rem}
      .se-table th{text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-soft);padding:8px 10px;border-bottom:2px solid var(--border);white-space:nowrap}
      .se-table td{padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top}
      .se-table tr.click{cursor:pointer}.se-table tr.click:hover td{background:#f7f8fc}
      .se-link{background:none;border:0;color:#2f4fb5;text-decoration:underline;cursor:pointer;font:inherit;padding:0}
      .se-ov{position:fixed;inset:0;background:rgba(22,16,51,.55);z-index:99992;display:flex;align-items:flex-start;justify-content:center;padding:16px 16px calc(16px + env(safe-area-inset-bottom, 0px));overflow:auto}
      /* lessons sit above the phone's bottom bar (z 900) and the fee-due popup (z 99990), so Back / Next are never covered; messages stay visible over a lesson */
      body:has(.se-ov) #toast{z-index:99993}
      .se-box{background:#fff;border-radius:18px;width:100%;max-width:720px;padding:22px 24px;position:relative;margin:auto}
      .se-x{position:absolute;top:10px;right:14px;border:0;background:none;font-size:1.6rem;cursor:pointer;color:var(--ink-soft)}
      .se-opts{display:grid;gap:8px;margin:10px 0}
      .se-opt{border:1.5px solid var(--border);background:#fff;border-radius:12px;padding:11px 12px;text-align:left;font:inherit;font-size:.95rem;cursor:pointer}
      .se-opt.on{border-color:var(--navy);background:#eef0fb;font-weight:700}
      .se-fb{border-radius:12px;padding:10px 12px;margin:10px 0;font-size:.9rem;line-height:1.5}
      .se-fb.ok{background:#e9f7ef;border:1px solid #bfe3cd}.se-fb.no{background:#fff4f3;border:1px solid #f0b4b0}
      .se-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;min-height:40px}
      .se-chip{border:1.5px solid var(--border);background:#fff;border-radius:999px;padding:7px 12px;font:inherit;cursor:pointer}
      .se-chip.used{opacity:.3;pointer-events:none}
      .se-ans{border:2px dashed var(--border);border-radius:12px;padding:6px}
      .se-in{width:100%;padding:10px 11px;border:1.5px solid var(--border);border-radius:10px;font:inherit;font-size:1rem;box-sizing:border-box}
      .se-passage{white-space:pre-wrap;background:#fbfaf5;border-left:4px solid var(--gold,#CB9A2E);border-radius:8px;padding:10px 12px;line-height:1.7;margin:8px 0}
      .se-word{cursor:pointer;border-bottom:1px dotted #aaa}
      .se-te{color:#5b3fb0;font-size:.9em}
      .se-steps{display:flex;gap:4px;margin:4px 0 14px}.se-steps i{flex:1;height:6px;border-radius:4px;background:#eef1f6}.se-steps i.on{background:var(--teal,#188F86)}
      .se-big{font-size:2.6rem;font-weight:800;line-height:1}
      .se-note{border-left:4px solid var(--gold,#e0a800);background:#fffaf0;padding:8px 12px;border-radius:8px;font-size:.84rem;margin:8px 0}
      .se-banner{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:linear-gradient(120deg,#e7f6f3,#eef2ff);border:1px solid #cfe5e0;border-radius:14px;padding:12px 16px;margin:10px 0}
      .se-grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      .se-f{display:grid;gap:10px;margin:10px 0}.se-f label{display:grid;gap:4px;font-size:.82rem;font-weight:600}
      .se-f input,.se-f select,.se-f textarea{padding:7px 9px;border:1px solid var(--border);border-radius:8px;font:inherit;max-width:100%}
      .se-matrix{border-collapse:collapse;font-size:.8rem;width:100%}.se-matrix th,.se-matrix td{border:1px solid var(--border);padding:6px;text-align:center}.se-matrix td:first-child{text-align:left}
      .se-diff span{padding:0 2px;border-radius:3px}.se-diff .ok{background:#e3f5ea}.se-diff .no{background:#fde8e6;text-decoration:underline}
      @media(max-width:640px){.se-grid2{grid-template-columns:1fr}.se-box{padding:18px 14px}.se-bar span:first-child{width:110px}}
    `;
    document.head.appendChild(s);
  }
  function overlay(html, id){
    css(); closeOv(id);
    const o = document.createElement('div'); o.className = 'se-ov'; o.id = id || 'seOv';
    o.innerHTML = `<div class="se-box" role="dialog" aria-modal="true"><button class="se-x" onclick="SE.close('${id || 'seOv'}')" aria-label="Close">&times;</button>${html}</div>`;
    document.body.appendChild(o); return o;
  }
  function closeOv(id){ const o = $(id || 'seOv'); if(o) o.remove(); hush(); }
  const meter = (pct) => `<div class="se-meter"><i style="width:${Math.max(0, Math.min(100, Number(pct) || 0))}%"></i></div>`;
  const kpi = (val, label, onclick, tone) => onclick ? `<button type="button" class="se-kpi ${tone || ''}" onclick="${onclick}"><b>${esc(val)}</b><small>${esc(label)}</small></button>` : `<div class="se-kpi ${tone || ''}"><b>${esc(val)}</b><small>${esc(label)}</small></div>`;

  /* ---------- shell ---------- */
  async function init(){
    css();
    const root = $('view-spoken'); if(!root) return;
    try{ S.te = localStorage.getItem('portalLang') === 'te'; }catch(e){}
    root.innerHTML = `<div class="se-wrap"><p class="se-hint">Loading…</p></div>`;
    try{ S.cfg = await get('/api/spoken/settings'); }catch(e){ root.innerHTML = `<div class="se-wrap"><div class="se-note">${esc(e.message)}</div></div>`; return; }
    const tabs = tabList();
    if(!tabs.find(x => x[0] === S.tab)) S.tab = tabs.length ? tabs[0][0] : '';
    paint();
  }
  function tabList(){
    const c = caps(), r = [];
    const parent = role() === 'Parent';
    if(c.learn && S.cfg.myKeys.length) r.push(['learn', parent ? t('myChild') : t('myCourse')]);
    if((c.seeOwn || c.seeChild) && S.cfg.myKeys.length) r.push(['progress', parent ? t('myProgress').replace('My', 'Child\'s') : t('myProgress')]);
    if(c.seeClass || c.seeAll) r.push(['class', t('cls')]);
    if(c.markVoice && (S.cfg.settings.voiceOn || S.cfg.settings.fourParts)) r.push(['voice', S.cfg.settings.fourParts ? tt('Mentor checks', 'మెంటర్ తనిఖీలు') : tt('Voice notes', 'వాయిస్ నోట్స్')]);
    if(c.assign || c.compulsory) r.push(['asg', t('asg')]);
    if(c.seeAll) r.push(['school', t('school')]);
    if(c.editContent || c.reviewContent || c.seeAll) r.push(['content', t('content')]);
    if(c.settings || S.cfg.isAdmin) r.push(['settings', t('settings')]);
    return r;
  }
  async function paint(){
    const root = $('view-spoken'); if(!root) return;
    const tabs = tabList();
    root.innerHTML = `<div class="se-wrap">
      <div class="se-head"><h2 style="margin:0">🗣️ ${esc(t('title'))}</h2>
        <button class="se-btn se-sm" onclick="SE.lang()">${S.te ? 'English' : 'తెలుగు'}</button></div>
      <div class="se-tabs" role="tablist">${tabs.map(([k, l]) => `<button class="se-tab ${S.tab === k ? 'on' : ''}" role="tab" onclick="SE.tab('${k}')">${esc(l)}</button>`).join('')}</div>
      <div id="seBody"><p class="se-hint">Loading…</p></div></div>`;
    if(!tabs.length){ $('seBody').innerHTML = `<div class="se-note">Spoken English is switched on for the school, but your role has nothing to do here yet. The Admin can change this in Spoken English → Settings → Who can do what.</div>`; return; }
    try{
      if(S.tab === 'learn') await paintLearn();
      else if(S.tab === 'progress') await paintProgress();
      else if(S.tab === 'class') await paintClass();
      else if(S.tab === 'voice') await paintVoice();
      else if(S.tab === 'asg') await paintAsg();
      else if(S.tab === 'school') await paintSchool();
      else if(S.tab === 'content') await paintContent();
      else if(S.tab === 'settings') await paintSettings();
    }catch(e){ $('seBody').innerHTML = `<div class="se-note">${esc(e.message)}</div>`; }
  }
  const SE = window.SE = {
    close: id => { if(id === 'seRec') recCleanup(); if(id === 'seLesson' && window.SEM){ SEM.cleanup(); SEM.stopDlg(); } closeOv(id); },
    tab: k => { S.tab = k; paint(); },
    lang: () => { S.te = !S.te; try{ localStorage.setItem('portalLang', S.te ? 'te' : 'en'); }catch(e){} paint(); },
    say: (btn, slow) => speak(btn.getAttribute('data-say'), !!slow),
  };

  /* ======================= learner: My course ======================= */
  async function loadMe(){ S.learners = (await get('/api/spoken/me')).learners || []; if(!S.learners.find(x => x.learner.key === S.cur)) S.cur = S.learners.length ? S.learners[0].learner.key : ''; return S.learners.find(x => x.learner.key === S.cur); }
  function pickerHtml(){
    if(S.learners.length < 2) return '';
    return `<div class="se-card"><label class="se-hint" style="margin:0">${esc(role() === 'Parent' ? 'Child' : 'Learner')}: <select onchange="SE.pickLearner(this.value)">${S.learners.map(x => `<option value="${esc(x.learner.key)}" ${x.learner.key === S.cur ? 'selected' : ''}>${esc(x.learner.name)}${x.learner.className ? ' (' + esc(x.learner.className + ' ' + x.learner.section) + ')' : ''}</option>`).join('')}</select></label></div>`;
  }
  SE.pickLearner = k => { S.cur = k; paint(); };
  function levelLine(st){
    const L = st.learner;
    return `${esc(t('level'))}: <b>${esc(levelName(L.level))}</b> <span class="se-tag">${esc(L.cefr)}</span> ${L.confirmed ? `<span class="se-tag green">✔ ${esc(t('confirmed'))}</span>` : (L.placement ? `<span class="se-tag gold">${esc(t('waitConfirm'))}</span>` : '')}`;
  }
  async function paintLearn(){
    const st = await loadMe(); const body = $('seBody');
    if(!st){ body.innerHTML = `<div class="se-note">${esc(S.cfg.myKeys.length ? 'Your learner record could not be found.' : 'Your login is not linked to a staff or student record, so there is no course to show.')}</div>`; return; }
    const L = st.learner, tg = st.targets;
    let h = pickerHtml();
    if(!st.courseOpen){ body.innerHTML = h + `<div class="se-card"><h4>${esc(t('title'))}</h4><p>${esc(t('notOpen'))}</p></div>`; return; }
    h += `<div class="se-card"><div class="se-head"><div><h4 style="margin:0">${esc(L.name)}</h4><div class="se-hint" style="margin:4px 0 0">${levelLine(st)}</div></div>
      ${tg.dailyDone ? `<span class="se-tag green" style="font-size:.85rem;padding:5px 12px">✔ ${esc(t('doneToday'))}</span>` : ''}</div>
      <div class="se-kpis">${kpi(tg.lessonsThisWeek + ' / ' + tg.lessonsPerWeek, t('thisWeek'), '', tg.lessonsThisWeek >= tg.lessonsPerWeek ? 'good' : '')}${kpi(tg.termPoints + ' / ' + tg.termPointsTarget, t('termPoints'))}${kpi(tg.unitsDone + ' / ' + tg.unitsPerTerm, t('units'))}${kpi(st.streak, tt('weeks in a row', 'వరుస వారాలు'))}</div>
      <div class="se-hint">${esc(tt(`Daily plan: about ${tg.dailyMinutes} minutes.`, `రోజువారీ ప్రణాళిక: సుమారు ${tg.dailyMinutes} నిమిషాలు.`))}${tg.dailyLimitOn ? esc(tt(` The school allows up to ${tg.maxLessonsPerDay} lessons a day.`, ` పాఠశాల రోజుకు ${tg.maxLessonsPerDay} పాఠాల వరకు అనుమతిస్తుంది.`)) : ''}</div></div>`;
    if(L.track === 'student' && S.cfg.board && S.cfg.board.levels && S.cfg.board.levels[L.level]){ const bl = S.cfg.board.levels[L.level];
      h += `<div class="se-card"><h4>🏫 ${esc(tt(S.cfg.board.name, S.cfg.board.nameTe))} · ${esc(bl.classes)}</h4><div class="se-hint" style="margin:0 0 6px">${esc(tt('This level helps with these speaking goals of your board:', 'ఈ స్థాయి మీ బోర్డు యొక్క ఈ మాట్లాడే లక్ష్యాలకు సహాయపడుతుంది:'))}</div><ul style="margin:0 0 0 18px">${bl.focus.map(f => `<li>${esc(f)}</li>`).join('')}</ul>${L.level === 'L3' && S.cfg.board.exam ? `<div class="se-note" style="margin-top:8px">📝 ${esc(S.cfg.board.exam)}</div>` : ''}</div>`; }
    if(S.cfg.settings.introVideo && window.SEM && S.cfg.introVideo) h += `<div class="se-card"><h4>🎬 ${esc(tt('Welcome', 'స్వాగతం'))}</h4>${SEM.videoHtml(S.cfg.introVideo)}</div>`;
    if(!L.placement && st.canLearn) h += `<div class="se-banner"><div><b>🧭 ${esc(t('placement'))}</b><div class="se-hint" style="margin:2px 0 0">${esc(t('placementSub'))}</div></div><button class="se-btn pri" onclick="SE.placement()">${esc(t('takeTest'))}</button></div>`;
    if(st.levelSkipOffered) h += `<div class="se-note">🚀 ${esc(t('levelSkip'))}</div>`;
    if(st.released) h += voiceCard(st);
    if(st.assignments.length){
      h += `<div class="se-card"><h4>📌 ${esc(t('asg'))}</h4>${st.assignments.map(a => { const s = a.state.state; const tone = s === 'late' ? 'red' : (s === 'done' || s === 'done late') ? 'green' : 'gold';
        return `<div class="se-step"><div><b>${esc(a.title)}</b>${a.compulsory ? ` <span class="se-tag red">${esc(tt('Compulsory', 'తప్పనిసరి'))}</span>` : ''}<small>${esc(t('due'))} ${esc(dmy(a.due))} · ${a.state.done}/${a.state.total} · ${esc(tt('min. score', 'కనీస స్కోరు'))} ${a.minPct}%</small></div><span class="se-tag ${tone}">${esc(s)}</span></div>`; }).join('')}</div>`;
    }
    if(!st.released) h += `<div class="se-note">${esc(t('waitReview'))}</div>`;
    else {
      h += `<div class="se-card"><h4>🎯 ${esc(t('next'))}</h4><div class="se-path">${st.path.length ? st.path.map(p => `<div class="se-step"><div><b>${esc(tt(p.title, p.titleTe))}</b>${p.compulsory ? ` <span class="se-tag red">${esc(tt('Compulsory', 'తప్పనిసరి'))}</span>` : ''}<small>${esc(t('why'))}: ${esc(tt(p.reason, p.reasonTe))}</small></div>
        ${st.canLearn ? `<button class="se-btn pri" onclick="SE.open('${esc(p.kind)}','${esc(p.lessonId || p.unitId || p.topic || '')}')">${esc(t('start'))}</button>` : ''}</div>`).join('') : `<p class="se-hint">${esc(t('noLessons'))}</p>`}</div></div>`;
    }
    if(st.badges.length) h += `<div class="se-card"><h4>🏅 ${esc(t('badges'))}</h4>${st.badges.map(b => `<span class="se-tag gold" style="font-size:.82rem;padding:4px 10px;margin:3px">${esc(tt(b.en, b.te))}</span>`).join('')}</div>`;
    h += `<div class="se-card"><h4>${esc(tt('All lessons of your level', 'మీ స్థాయిలోని అన్ని పాఠాలు'))}</h4><div id="seAll" class="se-hint">…</div></div>`;
    body.innerHTML = h;
    allLessons(st);
  }
  async function courses(){ if(!S.courses) S.courses = (await get('/api/spoken/courses')).courses; return S.courses; }
  async function allLessons(st){
    const box = $('seAll'); if(!box) return;
    const co = (await courses()).find(c => c.key === st.learner.course); if(!co){ box.textContent = ''; return; }
    box.innerHTML = co.units.map(u => `<div style="margin:8px 0"><b>${esc(tt('Unit', 'యూనిట్'))} ${u.no}: ${esc(tt(u.title, u.titleTe))}</b>${st.units[u.id] && st.units[u.id].status === 'mastered' ? ` <span class="se-tag green">✔ ${esc(tt('mastered on the unit check', 'యూనిట్ పరీక్షలో పాస్'))}</span>` : ''}
      ${u.hasCheck && st.canLearn && st.released && !(st.units[u.id] && st.units[u.id].status === 'mastered') ? ` <button class="se-btn se-sm" onclick="SE.open('testout','${esc(u.id)}')">${esc(t('skip'))}</button>` : ''}
      <div>${u.lessons.map(l => { const p = st.progress[l.id]; return `<div class="se-step" style="padding:6px 10px;margin:4px 0"><span>${l.no}. ${esc(tt(l.title, l.titleTe))} ${p ? (p.completed ? `<span class="se-tag green">✔ ${p.bestPct}%</span>` : `<span class="se-tag gold">${p.bestPct}%</span>`) : ''}${l.ready ? '' : ` <span class="se-tag">${esc(tt('coming soon', 'త్వరలో'))}</span>`}${window.SEM && st.parts && st.parts[l.id] ? SEM.partBadges(st.parts[l.id]) : ''}</span>
        ${l.ready && st.canLearn && st.released ? `<button class="se-btn se-sm" onclick="SE.open('lesson','${esc(l.id)}')">${p ? esc(t('tryAgain')) : esc(t('start'))}</button>` : ''}</div>`; }).join('')}</div></div>`).join('');
  }
  SE.open = (kind, id, part) => {
    if(kind === 'lesson') return lessonPlayer(id, false, part);
    if(kind === 'testout') return unitCheck(id);
    if(kind === 'revision'){ S.tab = 'progress'; paint(); setTimeout(() => { const m = $('seMistakes'); if(m) m.scrollIntoView({ behavior: 'smooth' }); }, 400); }
  };

  /* ======================= exercise widgets ======================= */
  // state for the item on screen: answer so far
  const Q = { item: null, ans: null, order: [] };
  function itemHtml(it){
    Q.item = it; Q.ans = null; Q.order = [];
    let h = '';
    if(it.passage) h += `<div class="se-passage">${esc(it.passage)}</div>`;
    h += `<p style="font-size:1.05rem;font-weight:600;margin:8px 0">${esc(tt(it.prompt, it.promptTe))}${it.say && it.type !== 'dictation' && it.type !== 'type' ? sayBtns(it.say) : ''}</p>`;
    if((it.type === 'type' || it.type === 'dictation') && it.say) h += `<p>${sayBtns(it.say)}</p>`;
    if(it.type === 'pick' || it.type === 'truefalse'){
      h += `<div class="se-opts">${it.options.map((o, i) => `<button type="button" class="se-opt" id="seO${i}" onclick="SE.choose(${i})">${esc(o)}</button>`).join('')}</div>`;
    } else if(it.type === 'match'){
      h += `<div class="se-f">${it.left.map((l, i) => `<label>${esc(l)} <select id="seM${i}" onchange="SE.matchSet()"><option value="">…</option>${it.right.map(r => `<option>${esc(r)}</option>`).join('')}</select></label>`).join('')}</div>`;
    } else if(it.type === 'order'){
      h += `<div class="se-ans"><div class="se-chips" id="seOrderAns"></div></div><div class="se-chips" id="seOrderPool">${it.words.map((w, i) => `<button type="button" class="se-chip" id="seW${i}" onclick="SE.orderAdd(${i})">${esc(w)}</button>`).join('')}</div>
        <button type="button" class="se-btn se-sm" onclick="SE.orderReset()">↺ ${esc(tt('Start again', 'మళ్ళీ మొదలుపెట్టు'))}</button>`;
    } else if(it.tiles && it.tiles.tiles && it.tiles.tiles.length){
      // Starter: tap tiles instead of typing (letters for a word, words for a phrase)
      const sep = it.tiles.kind === 'words' ? ' ' : '';
      h += `<div class="se-ans"><div class="se-chips" id="seOrderAns"></div></div><div class="se-chips" id="seOrderPool">${it.tiles.tiles.map((w, i) => `<button type="button" class="se-chip" style="min-width:44px;font-size:1.2rem" id="seW${i}" onclick="SE.tileAdd(${i})">${esc(w)}</button>`).join('')}</div>
        <button type="button" class="se-btn se-sm" onclick="SE.orderReset()">↺ ${esc(tt('Start again', 'మళ్ళీ మొదలుపెట్టు'))}</button>`;
      Q.tileSep = sep;
    } else {
      h += `<input class="se-in" id="seTyped" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(tt('Type here', 'ఇక్కడ టైప్ చేయండి'))}" oninput="SE.typed(this.value)">`;
    }
    return h;
  }
  SE.choose = i => { Q.ans = Q.item.type === 'truefalse' ? i === 0 : i; document.querySelectorAll('.se-opt').forEach((b, k) => b.classList.toggle('on', k === i)); };
  SE.matchSet = () => { Q.ans = Q.item.left.map((_, i) => ($('seM' + i) || {}).value || ''); };
  SE.orderAdd = i => { Q.order.push(i); const b = $('seW' + i); if(b) b.classList.add('used'); drawOrder(); };
  SE.orderDel = k => { const i = Q.order.splice(k, 1)[0]; const b = $('seW' + i); if(b) b.classList.remove('used'); drawOrder(); };
  SE.orderReset = () => { Q.order = []; document.querySelectorAll('#seOrderPool .se-chip').forEach(b => b.classList.remove('used')); drawOrder(); };
  const poolOf = () => (Q.item.tiles && Q.item.tiles.tiles) || Q.item.words || [];
  function drawOrder(){ const pool = poolOf(); const a = $('seOrderAns'); if(a) a.innerHTML = Q.order.map((i, k) => `<button type="button" class="se-chip" onclick="SE.orderDel(${k})">${esc(pool[i])}</button>`).join('');
    Q.ans = Q.item.tiles ? (Q.order.length ? Q.order.map(i => pool[i]).join(Q.item.tiles.kind === 'words' ? ' ' : '') : '') : Q.order.map(i => pool[i]); }
  SE.tileAdd = i => { if(Q.order.includes(i)) return; SE.orderAdd(i); };
  SE.typed = v => { Q.ans = v; };
  const hasAnswer = () => Q.ans !== null && Q.ans !== '' && !(Array.isArray(Q.ans) && (!Q.ans.length || Q.ans.some(x => x === '')));
  /** Right / Not yet, with a tick or cross and a word (not colour alone), the reason, and the right answer beside the learner's. */
  function feedbackHtml(r){
    let h = `<div class="se-fb ${r.correct ? 'ok' : 'no'}" role="status"><b>${r.correct ? '✔ ' + esc(t('right')) : '✖ ' + esc(t('wrong'))}</b>`;
    if(r.hint) h += `<div>💡 ${esc(r.hint)}</div>`;
    if(!r.correct){
      if(r.pairs) h += `<div>${r.pairs.map(p => `${p.ok ? '✔' : '✖'} ${esc(p.left)} = <b>${esc(p.right)}</b>${!p.ok && p.given ? ` (${esc(t('yourAnswer'))}: ${esc(p.given)})` : ''}`).join('<br>')}</div>`;
      else h += `<div>${esc(t('yourAnswer'))}: ${esc(r.given || '—')}<br>${esc(t('correct'))}: <b>${esc(r.expected)}</b></div>`;
      if(r.words) h += `<div class="se-diff">${r.words.map(w => `<span class="${w.ok ? 'ok' : 'no'}">${esc(w.w)}</span>`).join(' ')}</div>`;
      if(r.letters) h += `<div class="se-diff" style="letter-spacing:.12em;font-size:1.1rem">${r.letters.map(l => `<span class="${l.ok ? 'ok' : 'no'}">${esc(l.ch)}</span>`).join('')}</div>`;
    }
    const why = tt(r.why, r.whyTe) || r.rule;
    if(why) h += `<div style="margin-top:4px">${esc(why)}</div>`;
    return h + '</div>';
  }

  /* ======================= lesson player ======================= */
  const P = { lesson: null, step: 0, idx: 0, answers: {}, results: {}, preview: false, started: 0, checked: false, keys: [] };
  async function lessonPlayer(id, preview, startAt){
    let d; try{ d = await get('/api/spoken/lesson/' + enc(id)); }catch(e){ toast(e.message); return; }
    Object.assign(P, { lesson: d.lesson, unit: d.unit, step: 0, idx: 0, answers: {}, results: {}, preview: !!preview, started: Date.now(), checked: false });
    P.keys = stepKeys(d.lesson);
    if(startAt && P.keys.includes(startAt)) P.step = P.keys.indexOf(startAt);   // straight to one part, e.g. Talk Time after the quiz
    drawPlayer();
  }
  /* A four-part lesson: Learn, Tune In, Read Out, Talk Time, Pen It Down, Practise, Finish. An older lesson keeps its five steps. */
  const fourOn = (l) => !!(window.SEM && S.cfg && S.cfg.settings.fourParts && l.parts && l.parts.length);
  function stepKeys(l){
    if(!fourOn(l)) return ['goal', 'words', 'read', 'practise', 'say'];
    const k = ['learn'];
    const kidsOff = S.cfg.settings.partsForStudents === false && String(l.course || '').startsWith('S-');
    if(l.parts.includes('listen')) k.push('listen');
    if(l.parts.includes('read') && !kidsOff) k.push('readAloud');
    if(l.parts.includes('speak') && !kidsOff) k.push('speak');
    if(l.parts.includes('write') && !kidsOff) k.push('write');
    if(l.exercises.length) k.push('practise');
    k.push('say');
    return k;
  }
  const STEP_NAMES = { goal: () => t('goal'), words: () => t('words'), read: () => t('read'), practise: () => t('practise'), say: () => t('say'), learn: () => tt('Learn', 'నేర్చుకోండి'),
    listen: () => '🎧 ' + pnm('listen'), readAloud: () => '📖 ' + pnm('read'), speak: () => '🗣️ ' + pnm('speak'), write: () => '✍️ ' + pnm('write') };
  const pnm = p => window.SEM ? SEM.pn(p) : p;
  const curKey = () => P.keys[P.step];
  /** The marked questions of the step on screen (Tune In questions or the practice). */
  const stepItems = () => curKey() === 'listen' ? ((P.lesson.listen && P.lesson.listen.items) || []) : curKey() === 'practise' ? P.lesson.exercises : [];
  function drawPlayer(){
    const l = P.lesson; const key = curKey();
    let h = `<div class="se-hint" style="margin:0">${esc(tt('Unit', 'యూనిట్'))} ${P.unit.no} · ${esc(tt(P.unit.title, P.unit.titleTe))}${P.preview ? ' · <b>Preview (nothing is saved)</b>' : ''}</div>
      <h3 style="margin:4px 0 8px">${esc(tt(l.title, l.titleTe))}</h3><div class="se-steps">${P.keys.map((_, i) => `<i class="${i <= P.step ? 'on' : ''}"></i>`).join('')}</div><h4 style="margin:0 0 6px">${esc(STEP_NAMES[key] ? STEP_NAMES[key]() : '')}</h4>`;
    const te = S.te || (S.cfg && S.cfg.settings.teluguHints);
    const items = stepItems();
    if(key === 'goal' || key === 'learn'){
      if(key === 'learn' && window.SEM) h += SEM.picture(l.picture) + SEM.videoHtml(l.video);
      h += `<p style="font-size:1.05rem"><b>${esc(l.goal)}</b>${te && l.goalTe ? `<br><span class="se-te">${esc(l.goalTe)}</span>` : ''}</p>
        <p>${esc(l.explain)}</p>${te && l.explainTe ? `<p class="se-te">${esc(l.explainTe)}</p>` : ''}
        ${l.examples.length ? `<ul>${l.examples.map(x => `<li>${esc(x)} ${sayBtns(x)}</li>`).join('')}</ul>` : ''}`;
      if(key === 'learn' && l.words.length) h += `<h4>${esc(t('words'))}</h4><table class="se-table"><tbody>${l.words.map(w => `<tr><td><b>${esc(w.en)}</b> ${sayBtns(w.en)}</td><td class="se-te">${esc(w.te || '')}</td><td>${esc(w.example || '')}</td></tr>`).join('')}</tbody></table>`;
      if(key === 'learn') h += `<div class="se-card" style="margin-top:10px"><b>${esc(tt('In this lesson', 'ఈ పాఠంలో'))}</b><div class="sem-parts" style="margin-top:6px">${l.parts.map(p => `<span class="sem-pt">${SEM.PT_ICON[p]} ${esc(tt(SEM.PT_NAME[p][0], SEM.PT_NAME[p][1]))}</span>`).join('')}</div></div>`;
    } else if(key === 'words'){
      h += l.words.length ? `<table class="se-table"><tbody>${l.words.map(w => `<tr><td><b>${esc(w.en)}</b> ${sayBtns(w.en)}</td><td class="se-te">${esc(w.te || '')}</td><td>${esc(w.example || '')}</td></tr>`).join('')}</tbody></table>` : `<p class="se-hint">${esc(t('empty'))}</p>`;
    } else if(key === 'read'){
      const words = new Map(l.words.map(w => [String(w.en).toLowerCase(), w.te]));
      h += l.passage ? `<p class="se-hint">${esc(tt('Tap a word to hear it. Tap again for the Telugu meaning.', 'పదాన్ని వినడానికి తాకండి. తెలుగు అర్థం కోసం మళ్ళీ తాకండి.'))} ${sayBtns(l.passage)}</p>
        <div class="se-passage">${l.passage.split(/(\s+)/).map(tok => /\S/.test(tok) ? `<span class="se-word" data-w="${esc(tok.replace(/[^A-Za-z']/g, ''))}" data-tap="${esc(window.SEV ? SEV.tapWord(tok) : tok)}" data-te="${esc(words.get(tok.replace(/[^A-Za-z']/g, '').toLowerCase()) || '')}" onclick="SE.word(this)">${esc(tok)}</span>` : esc(tok)).join('')}</div><div id="seWordTe" class="se-te"></div>` : `<p class="se-hint">${esc(t('empty'))}</p>`;
    } else if(key === 'listen'){
      h += `<div class="se-card">${SEM.dialogueHtml(l.listen)}</div>`;
      h += items.length ? `<div class="se-hint">${esc(tt('Question', 'ప్రశ్న'))} ${P.idx + 1} / ${items.length}</div>` + itemHtml(items[P.idx]) + `<div id="seFb"></div>` : '';
    } else if(key === 'practise'){
      h += `<div class="se-hint">${P.idx + 1} / ${items.length}</div>` + itemHtml(items[P.idx]) + `<div id="seFb"></div>`;
    } else if(key === 'readAloud' || key === 'speak' || key === 'write'){
      h += `<div id="sePartWrap"></div>`;
    } else if(key === 'say'){
      h += `<p class="se-hint">${esc(t('repeat'))}</p>${(l.say.length ? l.say : l.examples).map(x => `<div class="se-step"><b>${esc(x)}</b>${sayBtns(x)}</div>`).join('')}
        <div class="se-card" style="margin-top:12px"><h4>📝 ${esc(t('recap'))}</h4><ul>${l.recap.map((x, i) => `<li>${esc(x)}${te && l.recapTe[i] ? `<br><span class="se-te">${esc(l.recapTe[i])}</span>` : ''}</li>`).join('')}</ul></div>`;
    }
    const qStep = items.length > 0;
    h += `<div style="display:flex;justify-content:space-between;gap:8px;margin-top:14px">
      <button class="se-btn" onclick="SE.pBack()" ${P.step === 0 && P.idx === 0 ? 'disabled' : ''}>← ${esc(tt('Back', 'వెనుకకు'))}</button>
      ${qStep ? (P.checked ? `<button class="se-btn pri" onclick="SE.pNext()">${esc(t('nextQ'))} →</button>` : `<button class="se-btn pri" onclick="SE.pCheck()">${esc(t('check'))}</button>`)
        : key === 'say' ? `<button class="se-btn pri" onclick="SE.pFinish()">${esc(t('finish'))} ✔</button>` : `<button class="se-btn pri" onclick="SE.pNext()">${esc(t('nextQ'))} →</button>`}</div>`;
    if(window.SEM) SEM.cleanup();
    overlay(h, 'seLesson');
    if(key === 'readAloud' || key === 'speak' || key === 'write'){
      const part = key === 'readAloud' ? 'read' : key;
      Promise.resolve(SEM.partStep(part)).then(x => { const w = $('sePartWrap'); if(w){ w.innerHTML = x; } });
    }
  }
  SE.word = el => {
    const w = el.getAttribute('data-w'); const te = el.getAttribute('data-te');
    if(el.dataset.tapped === '1' && te){ $('seWordTe').textContent = w + ' = ' + te; el.dataset.tapped = '0'; }
    else { speak(el.getAttribute('data-tap') || w); el.dataset.tapped = '1'; }
  };
  SE.pBack = () => {
    const items = stepItems();
    if(items.length && P.idx > 0){ P.idx--; P.checked = !!P.results[items[P.idx].id]; }
    else if(P.step > 0){ P.step--; const its = stepItems(); P.idx = its.length ? its.length - 1 : 0; P.checked = its.length ? !!P.results[its[P.idx].id] : false; }
    if(window.SEM) SEM.stopDlg();
    drawPlayer(); if(stepItems().length && P.checked){ restore(stepItems()[P.idx]); showFb(); }
  };
  SE.pNext = () => {
    const items = stepItems();
    if(items.length && P.idx < items.length - 1){ P.idx++; P.checked = !!P.results[items[P.idx].id]; drawPlayer(); if(P.checked){ restore(items[P.idx]); showFb(); } return; }
    if(curKey() === 'read' && !P.lesson.exercises.length){ P.step = P.keys.indexOf('say'); P.idx = 0; drawPlayer(); return; }
    if(window.SEM) SEM.stopDlg();
    P.step = Math.min(P.keys.length - 1, P.step + 1); P.idx = 0; const its = stepItems(); P.checked = its.length ? !!P.results[its[0].id] : false; drawPlayer();
    if(its.length && P.checked){ restore(its[0]); showFb(); }
  };
  SE.pCheck = async () => {
    if(!hasAnswer()){ toast(tt('Please answer first.', 'దయచేసి ముందుగా సమాధానం ఇవ్వండి.')); return; }
    const it = stepItems()[P.idx];
    P.answers[it.id] = Q.ans;
    try{ const r = (await post('/api/spoken/check', { itemId: it.id, answer: Q.ans })).result; P.results[it.id] = r; P.checked = true; drawPlayer(); restore(it); showFb(); }
    catch(e){ toast(e.message); }
  };
  function restore(it){
    const a = P.answers[it.id];
    if(it.type === 'pick' || it.type === 'truefalse'){ const i = it.type === 'truefalse' ? (a ? 0 : 1) : a; SE.choose(i); }
    else if(it.type === 'match'){ it.left.forEach((_, i) => { const s = $('seM' + i); if(s) s.value = (a || [])[i] || ''; }); Q.ans = a; }
    else if(it.type === 'order'){ (a || []).forEach(w => { const i = it.words.findIndex((x, k) => x === w && !Q.order.includes(k)); if(i >= 0) SE.orderAdd(i); }); }
    else { const s = $('seTyped'); if(s){ s.value = a || ''; Q.ans = a; } }
  }
  function showFb(){ const it = stepItems()[P.idx]; if(!it) return; const r = P.results[it.id]; const fb = $('seFb'); if(fb && r) fb.innerHTML = feedbackHtml(r); }
  SE.pFinish = async () => {
    if(window.SEM) SEM.cleanup();
    if(P.preview){ closeOv('seLesson'); toast('Preview finished. Nothing was saved.'); return; }
    if(!S.cur){ closeOv('seLesson'); return; }
    try{
      const d = await post('/api/spoken/attempt', { learner: S.cur, lessonId: P.lesson.id, answers: P.answers, seconds: Math.round((Date.now() - P.started) / 1000) });
      scoreCard(d.card);
    }catch(e){ if(e.code === 'DAILY_LIMIT'){ closeOv('seLesson'); overlay(`<h3>✔ ${esc(t('doneToday'))}</h3><p>${esc(e.message)}</p>`, 'seMsg'); } else toast(e.message); }
  };
  /** The score card: never a number alone, always with a correction and a next step. */
  function scoreCard(c){
    const strength = c.strength ? skillName(c.strength) : '';
    let h = `<h3 style="margin:0 0 10px">🏁 ${esc(t('scoreCard'))}</h3>
      <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap"><div><span class="se-big">${c.outOf10}</span> <span class="se-hint">${esc(t('outOf10'))}</span></div>
      <div>${c.points} / ${c.max} ${esc(t('points'))} · ${c.pct}%<br>${c.passed ? `<span class="se-tag green">✔ ${esc(tt('Lesson complete', 'పాఠం పూర్తయింది'))}</span>` : c.needSpeak ? `<span class="se-tag gold">🗣️ ${esc(tt('Quiz passed. Send your Talk Time recording to finish this lesson.', 'క్విజ్ పాస్ అయ్యారు. ఈ పాఠం పూర్తి చేయడానికి మీ మాట్లాడే సమయం రికార్డింగ్ పంపండి.'))}</span>` : `<span class="se-tag gold">${esc(tt(`Need ${c.minScore}% to complete. Try again any time; the best score is kept.`, `పూర్తి కావడానికి ${c.minScore}% కావాలి. ఎప్పుడైనా మళ్ళీ ప్రయత్నించండి; ఉత్తమ స్కోరు ఉంచబడుతుంది.`))}</span>`}</div></div>
      <div class="se-grid2" style="margin-top:12px">
        <div class="se-card"><h4>💪 ${esc(t('strength'))}</h4><p>${esc(strength ? tt(`Your ${strength.toLowerCase()} is good.`, `మీ ${strength} బాగుంది.`) : tt('Keep practising, you are getting there.', 'అభ్యాసం కొనసాగించండి.'))}</p></div>
        <div class="se-card"><h4>🔧 ${esc(t('fixNext'))}</h4><p>${c.fix ? (c.fix.topic ? `<b>${esc(tt('Practise', 'అభ్యాసం చేయండి'))}: ${esc(c.fix.topic)}</b><br>` : '') + esc(c.fix.rule || '') + (c.fix.expected ? `<br><span class="se-hint">${esc(t('correct'))}: ${esc(c.fix.expected)}</span>` : '') : esc(tt('Nothing to fix. Excellent!', 'సరిచేయాల్సింది ఏమీ లేదు. అద్భుతం!'))}</p></div></div>
      <details><summary>${esc(tt('See every answer', 'అన్ని సమాధానాలు చూడండి'))}</summary>${c.results.map((r, i) => `<div><b>${i + 1}.</b> ${feedbackHtml(r)}</div>`).join('')}</details>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap">
        <button class="se-btn" onclick="SE.close('seLesson');SE.tab(S_TAB())">${esc(t('close'))}</button>
        ${c.needSpeak ? `<button class="se-btn pri" onclick="SE.close('seLesson');SE.open('lesson','${esc(c.lessonId)}','speak')">🗣️ ${esc(tt('Record Talk Time', 'మాట్లాడే సమయం రికార్డ్ చేయండి'))} →</button>`
          : c.next && (c.next.lessonId || '') === (c.lessonId || '') ? `<button class="se-btn pri" onclick="SE.close('seLesson');SE.open('lesson','${esc(c.lessonId)}')">↺ ${esc(tt('Try this lesson again', 'ఈ పాఠం మళ్ళీ ప్రయత్నించండి'))}</button>`
          : c.next ? `<button class="se-btn pri" onclick="SE.close('seLesson');SE.open('${esc(c.next.kind)}','${esc(c.next.lessonId || c.next.unitId || c.next.topic || '')}')">${esc(t('nextLesson'))}: ${esc(tt(c.next.title, c.next.titleTe))} →</button>` : ''}</div>`;
    overlay(h, 'seLesson');
  }
  window.S_TAB = () => S.tab;

  /* ======================= unit check (skip what you know) ======================= */
  const U = { unit: null, items: [], idx: 0, answers: {} };
  async function unitCheck(unitId){
    let d; try{ d = await get('/api/spoken/unit-check/' + enc(unitId)); }catch(e){ toast(e.message); return; }
    Object.assign(U, { unit: d.unit, items: d.items, idx: 0, answers: {} });
    drawCheck();
  }
  function drawCheck(){
    const it = U.items[U.idx];
    overlay(`<div class="se-hint" style="margin:0">${esc(tt('Unit check: pass it and skip what you already know.', 'యూనిట్ పరీక్ష: పాస్ అయితే తెలిసినది దాటవేయవచ్చు.'))}</div>
      <h3 style="margin:4px 0">${esc(tt('Unit', 'యూనిట్'))} ${U.unit.no}: ${esc(tt(U.unit.title, U.unit.titleTe))}</h3><div class="se-hint">${U.idx + 1} / ${U.items.length}</div>
      ${itemHtml(it)}<div style="text-align:right;margin-top:12px"><button class="se-btn pri" onclick="SE.cNext()">${U.idx < U.items.length - 1 ? esc(t('nextQ')) + ' →' : esc(t('finish')) + ' ✔'}</button></div>`, 'seLesson');
  }
  SE.cNext = async () => {
    if(!hasAnswer()){ toast(tt('Please answer first.', 'దయచేసి ముందుగా సమాధానం ఇవ్వండి.')); return; }
    U.answers[U.items[U.idx].id] = Q.ans;
    if(U.idx < U.items.length - 1){ U.idx++; drawCheck(); return; }
    try{
      const d = await post('/api/spoken/unit-check', { learner: S.cur, unitId: U.unit.id, answers: U.answers });
      overlay(`<h3>${d.mastered ? '🎉 ' + esc(tt('Unit mastered!', 'యూనిట్ పూర్తయింది!')) : '👍 ' + esc(tt('Good try', 'మంచి ప్రయత్నం'))}</h3>
        <p><span class="se-big">${d.pct}%</span> <span class="se-hint">(${esc(tt('pass mark', 'పాస్ మార్కు'))} ${d.passPct}%)</span></p>
        <p>${d.mastered ? esc(tt('You can skip this unit. It counts as done for your targets. You can still open its lessons any time.', 'ఈ యూనిట్‌ను దాటవేయవచ్చు. మీ లక్ష్యాలకు పూర్తయినట్టే లెక్క.')) : esc(tt(`Only ${d.weakLessons.length} lesson(s) of this unit are now on your plan: the ones the check showed you need.`, `ఈ యూనిట్‌లో ${d.weakLessons.length} పాఠం(లు) మాత్రమే మీ ప్రణాళికలో ఉన్నాయి.`))}</p>
        ${d.levelSkipOffered ? `<div class="se-note">🚀 ${esc(t('levelSkip'))}</div>` : ''}
        <details><summary>${esc(tt('See every answer', 'అన్ని సమాధానాలు చూడండి'))}</summary>${d.results.map((r, i) => `<div><b>${i + 1}.</b> ${feedbackHtml(r)}</div>`).join('')}</details>
        <div style="text-align:right"><button class="se-btn pri" onclick="SE.close('seLesson');SE.tab('learn')">${esc(t('close'))}</button></div>`, 'seLesson');
    }catch(e){ toast(e.message); }
  };

  /* ======================= placement test: level by level for each skill ======================= */
  const PT = { items: [], skills: [], si: 0, li: 0, k: 0, answers: {}, rightInLevel: 0, queue: [] };
  SE.placement = async () => {
    const st = S.learners.find(x => x.learner.key === S.cur); if(!st) return;
    let d; try{ d = await get('/api/spoken/placement?learner=' + enc(S.cur)); }catch(e){ toast(e.message); return; }
    Object.assign(PT, { items: d.items, skills: d.skills, levels: d.levels, si: 0, li: 0, answers: {}, rightInLevel: 0, slipUsed: false });
    overlay(`<h3>🧭 ${esc(t('placement'))}</h3><p>${esc(t('placementSub'))}</p><p class="se-hint">${esc(tt('Each skill starts easy and gets harder. Stop worrying about mistakes: they only show where to start.', 'ప్రతి నైపుణ్యం సులభంగా మొదలై కష్టమవుతుంది. తప్పుల గురించి భయపడకండి.'))}</p>
      <div style="text-align:right"><button class="se-btn pri" onclick="SE.ptGo()">${esc(t('start'))} →</button></div>`, 'seLesson');
  };
  const ptLevelItems = () => PT.items.filter(it => it.skill === PT.skills[PT.si] && it.level === PT.levels[PT.li]);
  SE.ptGo = () => { PT.queue = ptLevelItems(); PT.k = 0; PT.rightInLevel = 0; drawPt(); };
  function drawPt(){
    const it = PT.queue[PT.k];
    if(!it){ return ptAdvance(); }
    const done = PT.si / PT.skills.length * 100;
    overlay(`<div class="se-steps"><i class="on" style="flex:none;width:${Math.max(4, done)}%"></i><i></i></div>
      <div class="se-hint" style="margin:0">${esc(skillName(PT.skills[PT.si]))} · ${esc(levelName(PT.levels[PT.li]))}</div>${itemHtml(it)}
      <div style="text-align:right;margin-top:12px"><button class="se-btn pri" onclick="SE.ptNext()">${esc(t('nextQ'))} →</button></div>`, 'seLesson');
  }
  SE.ptNext = async () => {
    if(!hasAnswer()){ toast(tt('Please answer first.', 'దయచేసి ముందుగా సమాధానం ఇవ్వండి.')); return; }
    const it = PT.queue[PT.k]; PT.answers[it.id] = Q.ans;
    try{ const r = (await post('/api/spoken/check', { itemId: it.id, answer: Q.ans })).result; if(r.correct) PT.rightInLevel++; }catch(e){ toast(e.message); return; }
    PT.k++; if(PT.k < PT.queue.length) return drawPt();
    ptAdvance();
  };
  function ptAdvance(){
    // one slip is forgiven once per skill (the same rule the server uses to place the learner)
    const all = PT.queue.length && PT.rightInLevel === PT.queue.length;
    const slip = !all && PT.queue.length >= 2 && PT.rightInLevel === PT.queue.length - 1 && !PT.slipUsed;
    if(slip) PT.slipUsed = true;
    if((all || slip) && PT.li < PT.levels.length - 1){ PT.li++; }
    else { PT.si++; PT.li = 0; PT.slipUsed = false; }
    if(PT.si >= PT.skills.length) return ptSubmit();
    PT.queue = ptLevelItems(); PT.k = 0; PT.rightInLevel = 0;
    if(!PT.queue.length) return ptAdvance();
    drawPt();
  }
  async function ptSubmit(){
    try{
      const d = await post('/api/spoken/placement', { learner: S.cur, answers: PT.answers });
      const r = d.result;
      overlay(`<h3>🧭 ${esc(tt('Your skill profile', 'మీ నైపుణ్యాల వివరం'))}</h3>
        ${Object.entries(r.skills).map(([k, v]) => `<div class="se-bar"><span>${esc(skillName(k))}</span>${meter((S.cfg.levels.indexOf(v.level) + 1) * 25)}<b style="width:110px">${esc(levelName(v.level))}</b></div>`).join('')}
        <p style="margin-top:12px">${esc(tt('Suggested level', 'సూచించిన స్థాయి'))}: <b>${esc(levelName(r.suggested))}</b>. ${esc(tt('Your teacher will confirm it.', 'మీ టీచర్ దీన్ని నిర్ధారిస్తారు.'))}</p>
        <p class="se-hint">${esc(tt('Fluency and speaking are checked through your voice notes and Talk Time.', 'ధారాళత, మాట్లాడటం మీ వాయిస్ నోట్స్ మరియు మాట్లాడే సమయం ద్వారా చూస్తారు.'))}</p>
        <div style="text-align:right"><button class="se-btn pri" onclick="SE.close('seLesson');SE.tab('learn')">${esc(tt('See my plan', 'నా ప్రణాళిక చూడండి'))} →</button></div>`, 'seLesson');
    }catch(e){ toast(e.message); }
  }

  /* ======================= My progress (and a teacher's view of one learner) ======================= */
  function progressHtml(st, forTeacher){
    const L = st.learner;
    const placed = L.placement ? L.placement.pct : null;
    const recent = st.attempts.filter(a => a.kind === 'lesson').slice(0, 5); const recentAvg = recent.length ? Math.round(recent.reduce((s, a) => s + (a.overridePct == null ? a.pct : a.overridePct), 0) / recent.length) : null;
    let h = `<div class="se-card"><div class="se-head"><h4 style="margin:0">${esc(L.name)} ${L.className ? `<span class="se-tag">${esc(L.className + ' ' + L.section)}</span>` : ''}</h4><button class="se-btn se-sm" onclick="SE.report('${esc(L.key)}')">🖨 ${esc(tt('One-page report', 'ఒక పేజీ నివేదిక'))}</button></div><div class="se-hint" style="margin:4px 0 0">${levelLine(st)}</div></div>`;
    h += `<div class="se-card"><h4>📊 ${esc(forTeacher ? tt('Nine skills', 'తొమ్మిది నైపుణ్యాలు') : t('skills'))}</h4>${st.skills.map(s => `<div class="se-bar"><span>${esc(tt(s.en, s.te))}</span>${meter(s.pct)}<b style="width:120px;font-size:.78rem">${s.pct == null ? '—' : s.pct + '%'}${s.level ? ' · ' + esc(levelName(s.level)) : ''}</b></div>`).join('')}
      <p class="se-hint">${esc(tt('These bars come from the lesson questions. Speaking itself is marked by the teacher from voice notes (below).', 'ఈ బార్లు పాఠాల ప్రశ్నల నుండి. మాట్లాడటాన్ని టీచర్ వాయిస్ నోట్స్ ద్వారా మార్కులు వేస్తారు (క్రింద).'))}</p></div>`;
    h += `<div class="se-card"><h4>📈 ${esc(t('growth'))}</h4><p>${placed == null ? esc(tt('No placement test yet.', 'ఇంకా స్థాయి పరీక్ష లేదు.')) : `${esc(tt('Placement test', 'స్థాయి పరీక్ష'))}: <b>${placed}%</b> → ${esc(tt('last 5 lessons', 'చివరి 5 పాఠాలు'))}: <b>${recentAvg == null ? '—' : recentAvg + '%'}</b>`}</p>
      ${st.levelUp ? `<div class="se-hint">${esc(tt('Level-up check', 'స్థాయి పెంపు పరిశీలన'))}: ${esc(tt('units', 'యూనిట్లు'))} ${st.levelUp.unitsPct}% ${st.levelUp.unitsOk ? '✔' : '(80% needed)'} · ${esc(tt('average', 'సగటు'))} ${st.levelUp.avg}% ${st.levelUp.avgOk ? '✔' : '(75% needed)'}${st.levelUp.voice ? ` · ${esc(tt('voice notes', 'వాయిస్ నోట్స్'))} ${st.levelUp.voice.n}/${st.levelUp.voice.need}, ${esc(tt('average', 'సగటు'))} ${st.levelUp.voice.avg} / 4 ${st.levelUp.voice.ok ? '✔' : '(' + st.levelUp.voice.min + ' needed)'}` : ''} · ${esc(tt('still to come', 'ఇంకా రావలసినవి'))}: ${esc(st.levelUp.pending.join('; '))}</div>` : ''}</div>`;
    h += voiceListHtml(st, forTeacher);
    h += `<div class="se-card" id="seMistakes"><h4>📒 ${esc(t('mistakes'))}</h4>${st.mistakes.filter(m => !m.resolved).length ? `<table class="se-table"><thead><tr><th>${esc(tt('Topic', 'అంశం'))}</th><th>${esc(t('yourAnswer'))}</th><th>${esc(t('correct'))}</th><th>${esc(tt('Times', 'సార్లు'))}</th><th></th></tr></thead><tbody>
      ${st.mistakes.filter(m => !m.resolved).slice(0, 40).map(m => `<tr><td>${esc(m.topic || skillName(m.skill))}<small style="display:block;color:var(--ink-soft)">${esc(m.why || '')}</small></td><td>${esc(m.wrong || '—')}</td><td><b>${esc(m.expected || '')}</b></td><td>${m.misses}${m.streak ? ` <span class="se-tag green">${m.streak}/3 ✔</span>` : ''}</td>
      <td>${!forTeacher && st.canLearn ? `<button class="se-btn se-sm" onclick="SE.practice('${esc(m.itemId)}')">${esc(t('tryAgain'))}</button>` : ''}</td></tr>`).join('')}</tbody></table>
      <p class="se-hint">${esc(tt('Answer a mistake right three times in a row and it leaves the list.', 'ఒక తప్పును వరుసగా మూడు సార్లు సరిగ్గా చేస్తే జాబితా నుండి తొలగుతుంది.'))}</p>` : `<p class="se-hint">${esc(tt('No mistakes to revise. Well done!', 'పునశ్చరణకు తప్పులు లేవు. చాలా బాగుంది!'))}</p>`}</div>`;
    h += `<div class="se-card"><h4>🗂️ ${esc(t('attempts'))}</h4>${st.attempts.length ? `<table class="se-table"><thead><tr><th>${esc(tt('When', 'ఎప్పుడు'))}</th><th>${esc(tt('What', 'ఏమిటి'))}</th><th>${esc(tt('Score', 'స్కోరు'))}</th>${forTeacher && st.canOverride ? '<th></th>' : ''}</tr></thead><tbody>
      ${st.attempts.map(a => `<tr><td>${esc(dmy(String(a.at).slice(0, 10)))}</td><td>${esc(a.kind === 'lesson' ? a.ref : a.kind === 'unitcheck' ? 'Unit check ' + a.ref : 'Placement test')}</td>
        <td>${a.overridePct != null ? `<s>${a.pct}%</s> <b>${a.overridePct}%</b><small style="display:block">${esc(tt('Changed by', 'మార్చినవారు'))} ${esc(a.overrideBy)}: ${esc(a.overrideReason)}</small>` : a.pct + '%'}</td>
        ${forTeacher && st.canOverride ? `<td>${a.kind === 'lesson' ? `<button class="se-btn se-sm" onclick="SE.override('${esc(a.id)}',${a.overridePct == null ? a.pct : a.overridePct})">${esc(tt('Change mark', 'మార్కు మార్చు'))}</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table>` : `<p class="se-hint">${esc(t('empty'))}</p>`}</div>`;
    if(st.changes.length) h += `<div class="se-card"><h4>📝 ${esc(t('changes'))}</h4>${st.changes.map(c => `<div class="se-hint" style="margin:3px 0">${esc(dmy(String(c.at).slice(0, 10)))} · ${esc(c.by)} (${esc(c.role)}): ${esc(c.what)} ${c.before ? esc(c.before) + ' → ' : ''}${esc(c.after || c.ref || '')} · ${esc(c.reason || '')}</div>`).join('')}</div>`;
    return h;
  }
  async function paintProgress(){
    const st = await loadMe(); const body = $('seBody');
    if(!st){ body.innerHTML = `<div class="se-note">${esc(t('empty'))}</div>`; return; }
    body.innerHTML = pickerHtml() + progressHtml(st, false);
  }
  SE.practice = async (itemId) => {
    let d; try{ d = await get('/api/spoken/item/' + enc(itemId)); }catch(e){ toast(e.message); return; }
    overlay(`<h3>📒 ${esc(t('mistakes'))}</h3>${itemHtml(d.item)}<div id="seFb"></div><div style="text-align:right;margin-top:10px"><button class="se-btn pri" id="sePrBtn" onclick="SE.practiceCheck()">${esc(t('check'))}</button></div>`, 'seLesson');
  };
  SE.practiceCheck = async () => {
    if(!hasAnswer()){ toast(tt('Please answer first.', 'దయచేసి ముందుగా సమాధానం ఇవ్వండి.')); return; }
    try{ const r = (await post('/api/spoken/mistakes/practice', { learner: S.cur, itemId: Q.item.id, answer: Q.ans })).result; $('seFb').innerHTML = feedbackHtml(r); const b = $('sePrBtn'); if(b){ b.textContent = t('close'); b.onclick = () => { closeOv('seLesson'); paint(); }; } }
    catch(e){ toast(e.message); }
  };

  /* ======================= learner detail for teachers, Principal, Admin ======================= */
  SE.learner = async (key) => {
    let st; try{ st = await get('/api/spoken/learner/' + enc(key)); }catch(e){ toast(e.message); return; }
    S.detail = st;
    let h = progressHtml(st, true);
    if(st.canConfirm){
      const L = st.learner, sug = L.placement ? L.placement.suggested : '';
      h += `<div class="se-card"><h4>✅ ${esc(tt('Confirm or change level', 'స్థాయిని నిర్ధారించండి / మార్చండి'))}</h4>${sug ? `<p class="se-hint">Placement test suggests <b>${esc(levelName(sug))}</b>.</p>` : `<p class="se-hint">No placement test yet.</p>`}
        <div class="se-f"><label>Level<select id="seLv">${S.cfg.levels.map(lv => `<option value="${lv}" ${lv === (sug || L.level) ? 'selected' : ''}>${esc(levelName(lv))}</option>`).join('')}</select></label>
        <label>Reason (needed when you choose a level different from the test or change a confirmed level)<input id="seLvR" maxlength="400"></label></div>
        <button class="se-btn navy" onclick="SE.confirm('${esc(L.key)}')">Save level</button></div>`;
    }
    if(st.canEditPlan){
      const co = (await courses()).find(c => c.key === st.learner.course);
      const opts = co ? co.units.flatMap(u => u.lessons.filter(l => l.ready).map(l => `<option value="${esc(l.id)}">U${u.no}.${l.no} ${esc(l.title)}</option>`)).join('') : '';
      h += `<div class="se-card"><h4>🧩 ${esc(tt('Change the plan', 'ప్రణాళిక మార్చండి'))}</h4><div class="se-f"><label>Lesson<select id="sePlL">${opts}</select></label><label>Reason<input id="sePlR" maxlength="400" placeholder="For example: the class is weak in this"></label></div>
        <button class="se-btn" onclick="SE.plan('${esc(st.learner.key)}','add')">➕ Add to plan</button> <button class="se-btn" onclick="SE.plan('${esc(st.learner.key)}','remove')">➖ Remove from plan</button></div>`;
    }
    overlay(h, 'seLearner');
  };
  SE.confirm = async (key) => { try{ await post('/api/spoken/learner/' + enc(key) + '/level', { level: $('seLv').value, reason: $('seLvR').value }); toast('Level saved.'); closeOv('seLearner'); SE.learner(key); }catch(e){ toast(e.message); } };
  SE.plan = async (key, action) => { try{ await post('/api/spoken/learner/' + enc(key) + '/plan', { lessonId: $('sePlL').value, action, reason: $('sePlR').value }); toast('Plan changed.'); closeOv('seLearner'); SE.learner(key); }catch(e){ toast(e.message); } };
  SE.override = (id, cur) => {
    overlay(`<h3>Change a mark</h3><p class="se-hint">The old mark and your reason are kept, and the learner sees both.</p><div class="se-f"><label>New mark (%)<input id="seOvP" type="number" min="0" max="100" value="${cur}"></label><label>Reason<textarea id="seOvR" rows="2" maxlength="400"></textarea></label></div>
      <button class="se-btn navy" onclick="SE.overrideSave('${esc(id)}')">Save</button>`, 'seOvr');
  };
  SE.overrideSave = async (id) => { try{ await post('/api/spoken/attempts/' + enc(id) + '/override', { pct: Number($('seOvP').value), reason: $('seOvR').value }); closeOv('seOvr'); toast('Mark changed.'); if(S.detail) SE.learner(S.detail.learner.key); }catch(e){ toast(e.message); } };

  /* ======================= Class ======================= */
  async function paintClass(){
    const body = $('seBody');
    if(!S.classes) S.classes = (await get('/api/spoken/classes')).classes;
    if(!S.classes.length){ body.innerHTML = `<div class="se-note">No classes are linked to you. Class teachers see their own class; English teachers see the sections where they teach English (Manage Subjects).</div>`; return; }
    if(!S.cls) S.cls = S.classes[0];
    const key = S.cls.className + '|' + S.cls.section;
    body.innerHTML = `<div class="se-card"><label class="se-hint" style="margin:0">Class <select onchange="SE.pickClass(this.value)">${S.classes.map(c => { const k = c.className + '|' + c.section; return `<option value="${esc(k)}" ${k === key ? 'selected' : ''}>${esc(c.className + ' ' + c.section)}</option>`; }).join('')}</select></label></div><div id="seCls">Loading…</div>`;
    const d = await get('/api/spoken/class?className=' + enc(S.cls.className) + '&section=' + enc(S.cls.section));
    S.clsData = d; drawClass();
  }
  SE.pickClass = k => { const [className, section] = k.split('|'); S.cls = { className, section }; S.clsFilter = ''; paint(); };
  SE.filter = f => { S.clsFilter = S.clsFilter === f ? '' : f; drawClass(); };
  function drawClass(){
    const d = S.clsData, f = S.clsFilter;
    const rows = d.rows.filter(r => !f || (f === 'below' ? r.belowTarget : f === 'unplaced' ? !r.placed : f === 'unconfirmed' ? (r.placed && !r.confirmed) : f.startsWith('gap:') ? (r.gaps || []).includes(f.slice(4)) : f.startsWith('lv:') ? r.level === f.slice(3) : true));
    const n = (fn) => d.rows.filter(fn).length;
    const byLv = S.cfg.levels.map(lv => kpi(n(r => r.level === lv), levelName(lv), `SE.filter('lv:${lv}')`)).join('');
    $('seCls').innerHTML = `<div class="se-kpis">${kpi(d.rows.length, 'Students', "SE.filter('')")}${kpi(n(r => !r.placed), 'No placement test yet', "SE.filter('unplaced')", n(r => !r.placed) ? 'bad' : '')}${kpi(n(r => r.placed && !r.confirmed), 'Level to confirm', "SE.filter('unconfirmed')")}${kpi(n(r => r.belowTarget), 'Below this week\'s target', "SE.filter('below')", n(r => r.belowTarget) ? 'bad' : '')}${byLv}</div>
      ${d.commonGaps.length ? `<div class="se-card"><h4>Most common gaps in this class</h4><p class="se-hint">If many students miss the same thing, teach it to the whole class. Tap a gap to see the names.</p>${d.commonGaps.map(g => `<button class="se-btn se-sm" style="margin:3px" onclick="SE.filter('gap:${esc(g.topic)}')">${esc(g.topic)} · ${g.n} (${g.pct}%)</button>`).join('')}</div>` : ''}
      ${f ? `<div class="se-note">Showing: ${esc(f.replace('gap:', 'gap ').replace('lv:', 'level '))} · <button class="se-link" onclick="SE.filter('')">show all</button></div>` : ''}
      <div class="se-card" style="overflow:auto"><table class="se-table"><thead><tr><th>Name</th><th>Level</th><th>Lessons done</th><th>Average</th><th>This week</th><th>Gaps</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="click" onclick="SE.learner('${esc(r.key)}')"><td><b>${esc(r.name)}</b></td><td>${esc(levelName(r.level))} ${r.confirmed ? '✔' : r.placed ? '<span class="se-tag gold">confirm</span>' : '<span class="se-tag">not tested</span>'}</td><td>${r.lessonsDone}</td><td>${r.avg == null ? '—' : r.avg + '%'}</td>
        <td>${r.week} / ${r.weekTarget || 0} ${r.belowTarget ? '<span class="se-tag red">below</span>' : ''}</td><td>${esc((r.gaps || []).join(', '))}</td></tr>`).join('')}</tbody></table></div>
      <p class="se-hint">No ranking is shown${d.leaderboard ? ' (the school has switched the class leaderboard on, so the table can be sorted by points)' : ''}. Each student is compared only with their own starting point.</p>`;
  }

  /* ======================= Assignments ======================= */
  async function paintAsg(){
    const body = $('seBody'); const c = caps();
    const d = await get('/api/spoken/assignments');
    body.innerHTML = `<div class="se-head"><p class="se-hint" style="margin:0">${c.compulsory ? 'Give work to a class, or set a compulsory module for teachers (teachers go first).' : 'Give work to your classes.'} No message is sent automatically${S.cfg.settings.reminders ? '' : ' (reminders are off in Settings)'}.</p>
      <button class="se-btn pri" onclick="SE.newAsg()">➕ New</button></div>
      ${d.assignments.length ? d.assignments.map(a => `<div class="se-card"><div class="se-head"><div><b>${esc(a.title)}</b> ${a.compulsory ? '<span class="se-tag red">Compulsory (teachers)</span>' : ''} ${a.cancelled ? '<span class="se-tag">cancelled</span>' : ''}
        <div class="se-hint" style="margin:2px 0 0">Due ${esc(dmy(a.due))} · ${a.lessonIds.length} lesson(s) · min. score ${a.minPct}% · by ${esc(a.createdBy)}</div></div>
        ${a.cancelled ? '' : `<span><button class="se-btn se-sm" onclick="SE.asgDue('${esc(a.id)}')">Extend date</button> <button class="se-btn se-sm" onclick="SE.asgCancel('${esc(a.id)}')">Cancel</button></span>`}</div>
        <div class="se-kpis">${['not started', 'in progress', 'done', 'done late', 'late'].map(s => kpi(a.counts[s] || 0, s, `SE.asgOpen('${esc(a.id)}','${s}')`, s === 'late' && a.counts[s] ? 'bad' : s === 'done' ? 'good' : '')).join('')}</div></div>`).join('') : `<p class="se-hint">${esc(t('empty'))}</p>`}`;
  }
  SE.asgOpen = async (id, state) => {
    let d; try{ d = await get('/api/spoken/assignments/' + enc(id)); }catch(e){ toast(e.message); return; }
    const rows = d.people.filter(p => !state || p.state === state);
    overlay(`<h3>${esc(d.assignment.title)}: ${esc(state)}</h3><p class="se-hint">Lessons: ${esc(d.lessons.map(l => l.title).join(', '))}. Due ${esc(dmy(d.assignment.due))}.</p>
      ${rows.length ? `<table class="se-table"><thead><tr><th>Name</th><th>Class</th><th>Done</th></tr></thead><tbody>${rows.map(p => `<tr class="click" onclick="SE.learner('${esc(p.key)}')"><td>${esc(p.name)}</td><td>${esc((p.className || '') + ' ' + (p.section || ''))}</td><td>${p.done}/${p.total}</td></tr>`).join('')}</tbody></table>` : `<p class="se-hint">${esc(t('empty'))}</p>`}`, 'sePeople');
  };
  SE.asgDue = (id) => overlay(`<h3>Extend the due date</h3><div class="se-f"><label>New date<input type="date" id="seAd" min="${todayIso()}"></label><label>Reason<input id="seAr" maxlength="400"></label></div><button class="se-btn navy" onclick="SE.asgDueSave('${esc(id)}')">Save</button>`, 'seAsgE');
  SE.asgDueSave = async (id) => { try{ await post('/api/spoken/assignments/' + enc(id) + '/due', { due: $('seAd').value, reason: $('seAr').value }); closeOv('seAsgE'); paint(); }catch(e){ toast(e.message); } };
  SE.asgCancel = (id) => overlay(`<h3>Cancel this assignment?</h3><div class="se-f"><label>Reason<input id="seAr" maxlength="400"></label></div><button class="se-btn navy" onclick="SE.asgCancelSave('${esc(id)}')">Cancel it</button>`, 'seAsgE');
  SE.asgCancelSave = async (id) => { try{ await post('/api/spoken/assignments/' + enc(id) + '/due', { cancel: true, reason: $('seAr').value }); closeOv('seAsgE'); paint(); }catch(e){ toast(e.message); } };
  SE.newAsg = async () => {
    const c = caps(); const cs = await courses();
    if(!S.classes) try{ S.classes = (await get('/api/spoken/classes')).classes; }catch(e){ S.classes = []; }
    let teachers = [];
    if(c.compulsory) try{ teachers = (await get('/api/spoken/teachers')).rows; }catch(e){}
    const kinds = [].concat(c.assign && S.classes.length ? [['class', 'A class or section']] : [], c.compulsory ? [['teachers', 'Teachers (compulsory module)']] : []);
    if(!kinds.length){ toast('You have no classes to give work to.'); return; }
    overlay(`<h3>New assignment</h3><div class="se-f">
      <label>Title<input id="seAt" maxlength="120" placeholder="For example: Unit 1 before 20 December"></label>
      <label>For<select id="seAk" onchange="SE.asgKind()">${kinds.map(k => `<option value="${k[0]}">${k[1]}</option>`).join('')}</select></label>
      <div id="seAkClass"><b style="font-size:.82rem">Classes</b><div>${S.classes.map((x, i) => `<label style="display:inline-flex;gap:4px;margin:3px 10px 3px 0;font-weight:400"><input type="checkbox" class="seAc" value="${i}"> ${esc(x.className + ' ' + x.section)}</label>`).join('')}</div></div>
      <div id="seAkT" style="display:none"><label style="font-weight:400"><input type="checkbox" id="seAll" checked onchange="document.getElementById('seAtList').style.display=this.checked?'none':'block'"> All teachers</label>
        <div id="seAtList" style="display:none;max-height:160px;overflow:auto">${teachers.map(x => `<label style="display:flex;gap:6px;font-weight:400"><input type="checkbox" class="seAtc" value="${esc(x.key.slice(2))}"> ${esc(x.name)}</label>`).join('')}</div></div>
      <label>Course<select id="seAcourse" onchange="SE.asgLessons()">${cs.map(co => `<option value="${co.key}">${esc(co.title)}${co.reviewed ? ' ✔ Reviewed' : ''}</option>`).join('')}</select></label>
      <div id="seAl" style="max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:6px"></div>
      <div class="se-grid2"><label>Due date<input type="date" id="seAd" min="${todayIso()}"></label><label>Minimum score (%)<input type="number" id="seAm" min="0" max="100" value="70"></label></div>
      </div><button class="se-btn pri" onclick="SE.asgSave()">Give assignment</button>`, 'seAsgN');
    SE.asgKind(); SE.asgLessons();
  };
  SE.asgKind = () => { const k = $('seAk').value; $('seAkClass').style.display = k === 'class' ? 'block' : 'none'; $('seAkT').style.display = k === 'teachers' ? 'block' : 'none'; const sel = $('seAcourse'); if(sel){ const want = k === 'teachers' ? 'T-' : 'S-'; const o = Array.from(sel.options).find(x => x.value.startsWith(want)); if(o && !sel.value.startsWith(want)){ sel.value = o.value; SE.asgLessons(); } } };
  SE.asgLessons = () => {
    const co = (S.courses || []).find(c => c.key === $('seAcourse').value); const box = $('seAl'); if(!co || !box) return;
    box.innerHTML = co.units.map(u => { const ready = u.lessons.filter(l => l.ready); return ready.length ? `<div><label style="font-weight:700"><input type="checkbox" onchange="this.closest('div').querySelectorAll('.seAlc').forEach(x=>x.checked=this.checked)"> Unit ${u.no}: ${esc(u.title)}</label>${ready.map(l => `<label style="display:block;margin-left:18px;font-weight:400"><input type="checkbox" class="seAlc" value="${esc(l.id)}"> ${l.no}. ${esc(l.title)}</label>`).join('')}</div>` : `<div class="se-hint">Unit ${u.no}: ${esc(u.title)} (not written yet)</div>`; }).join('');
  };
  SE.asgSave = async () => {
    const k = $('seAk').value;
    const target = k === 'class' ? { kind: 'class', classes: Array.from(document.querySelectorAll('.seAc:checked')).map(x => S.classes[Number(x.value)]) }
      : { kind: 'teachers', all: $('seAll').checked, ids: Array.from(document.querySelectorAll('.seAtc:checked')).map(x => x.value) };
    try{
      await post('/api/spoken/assignments', { title: $('seAt').value, target, lessonIds: Array.from(document.querySelectorAll('.seAlc:checked')).map(x => x.value), due: $('seAd').value, minPct: Number($('seAm').value) });
      closeOv('seAsgN'); toast('Assignment given.'); paint();
    }catch(e){ toast(e.message); }
  };

  /* ======================= School (Principal and Admin) ======================= */
  async function paintSchool(){
    const body = $('seBody');
    const d = await get('/api/spoken/school'); S.school = d;
    const lv = (k, by) => S.cfg.levels.map(l => kpi(by[l], levelName(l), `SE.people('level:${k}:${l}','${esc(levelName(l))}')`)).join('');
    body.innerHTML = `<div class="se-card"><h4>👩‍🏫 Teachers first</h4><div class="se-kpis">${kpi(d.teachers.started + ' / ' + d.teachers.total, 'Teachers started', "SE.people('teachers:notstarted','Teachers not started')")}${lv('T', d.teachers.byLevel)}${kpi(d.compulsory.done + ' / ' + d.compulsory.total, 'Compulsory modules done', "SE.people('compulsory','Compulsory modules')")}</div></div>
      <div class="se-card"><h4>🎒 Students</h4>${d.settings.studentsOpen ? '' : '<div class="se-note">The student course is closed (Settings). Students start after the teachers.</div>'}<div class="se-kpis">${kpi(d.students.started + ' / ' + d.students.total, 'Students started', "SE.people('students:notstarted','Students not started')")}${lv('S', d.students.byLevel)}</div></div>
      <div class="se-card"><h4>📋 Needs attention</h4><div class="se-kpis">${kpi(d.late, 'Late on an assignment', "SE.people('late','Late')", d.late ? 'bad' : '')}${kpi(d.unconfirmed, 'Levels to confirm', "SE.people('unconfirmed','Levels to confirm')")}${kpi(d.skippedUnits, 'Units skipped on the unit check', "SE.people('skipped','Skipped units')")}${kpi(d.activeWeek, 'Practised this week', "SE.people('active','Practised this week')", 'good')}</div>
        ${d.commonGaps.length ? `<b style="font-size:.85rem">Most common gaps across the school</b><div>${d.commonGaps.map(g => `<button class="se-btn se-sm" style="margin:3px" onclick="SE.people('gap:${esc(g.topic)}','Gap: ${esc(g.topic)}')">${esc(g.topic)} · ${g.n}</button>`).join('')}</div>` : ''}</div>
      <div class="se-card"><div class="se-head"><h4 style="margin:0">Every teacher</h4><button class="se-btn se-sm" onclick="SE.csv()">⬇ Export (CSV)</button></div><div id="seTeachers" class="se-hint">Loading…</div></div>`;
    window.seAdmissionsCard(body);
    const tr = await get('/api/spoken/teachers'); S.teachers = tr.rows; S.skippedTeachers = tr.skippedTeachers || [];
    $('seTeachers').innerHTML = `<table class="se-table"><thead><tr><th>Teacher</th><th>Level</th><th>Lessons done</th><th>Average</th><th>This week</th><th>Units skipped</th></tr></thead><tbody>${tr.rows.map(r => `<tr class="click" onclick="SE.learner('${esc(r.key)}')"><td><b>${esc(r.name)}</b></td><td>${r.notStarted ? '<span class="se-tag">not started</span>' : esc(levelName(r.level)) + (r.confirmed ? ' ✔' : '')}</td><td>${r.lessonsDone}</td><td>${r.avg == null ? '—' : r.avg + '%'}</td><td>${r.week || 0} / ${r.weekTarget || S.cfg.settings.lessonsPerWeek.T}</td><td>${(r.skipped || []).length}</td></tr>`).join('')}</tbody></table>${skipCard()}`;
  }
  /* Teachers who skip Spoken English (Telugu, Hindi, PET... or named by the Principal): never counted, never in Teacher Growth */
  function skipCard(){
    const sk = S.skippedTeachers || [], can = caps().settings;
    const inc = (S.cfg.settings.includeStaffIds || []);
    return `<div style="margin-top:14px"><b>Teachers who skip Spoken English (${sk.length})</b>
      <p class="se-hint">They do not see the teachers' course, are not counted in any figure above, get no compulsory work, and Spoken English never affects their Teacher Growth score. The subject list is in Settings.</p>
      ${sk.length ? `<table class="se-table"><thead><tr><th>Teacher</th><th>Why</th>${can ? '<th></th>' : ''}</tr></thead><tbody>${sk.map(x => `<tr><td><b>${esc(x.name)}</b> <small>${esc(x.designation || '')}</small></td><td>${esc(x.why)}</td>${can ? `<td><button class="se-btn se-sm" onclick="SE.skipTeacher('${esc(x.staffId)}', false)">Include</button></td>` : ''}</tr>`).join('')}</tbody></table>` : `<p class="se-hint">${esc(t('empty'))}</p>`}
      ${can && (S.teachers || []).length ? `<div class="se-f" style="margin-top:8px"><label>Skip another teacher<select id="seSkipPick"><option value="">Choose a teacher…</option>${S.teachers.map(r => `<option value="${esc(r.staffId || r.key.slice(2))}">${esc(r.name)}${inc.includes(r.staffId || r.key.slice(2)) ? ' (included by the school)' : ''}</option>`).join('')}</select></label>
        <button class="se-btn se-sm" onclick="SE.skipTeacher($('seSkipPick').value, true)">Skip this teacher</button></div>` : ''}</div>`;
  }
  SE.skipTeacher = async (id, skip) => {
    if(!id){ toast('Choose a teacher first.'); return; }
    const s = S.cfg.settings; const sk = new Set(s.skipStaffIds || []), inc = new Set(s.includeStaffIds || []);
    if(skip){ sk.add(id); inc.delete(id); } else { sk.delete(id); inc.add(id); }
    try{ const d = await put('/api/spoken/settings', { skipStaffIds: Array.from(sk), includeStaffIds: Array.from(inc) }); S.cfg.settings = d.settings; toast(skip ? 'Skipped. Spoken English will not count for this teacher.' : 'Included in the teachers\' course.'); paint(); }catch(e){ toast(e.message); }
  };
  SE.people = async (f, title) => {
    let d; try{ d = await get('/api/spoken/people?f=' + enc(f)); }catch(e){ toast(e.message); return; }
    overlay(`<h3>${esc(title)} (${d.rows.length})</h3>${d.rows.length ? `<table class="se-table"><thead><tr><th>Name</th><th>Class / role</th><th>Level</th><th>Lessons</th>${f === 'late' || f === 'compulsory' ? '<th>Assignment</th>' : ''}</tr></thead><tbody>${d.rows.map(r => `<tr class="click" onclick="SE.learner('${esc(r.key)}')"><td>${esc(r.name)}</td><td>${esc(r.track === 'teacher' ? 'Teacher' : (r.className || '') + ' ' + (r.section || ''))}</td><td>${esc(levelName(r.level || 'F'))}</td><td>${r.lessonsDone == null ? (r.done + '/' + r.total) : r.lessonsDone}</td>${f === 'late' || f === 'compulsory' ? `<td>${esc(r.assignment)} (${esc(dmy(r.due))}) <span class="se-tag ${r.state === 'late' ? 'red' : ''}">${esc(r.state)}</span></td>` : ''}</tr>`).join('')}</tbody></table>` : `<p class="se-hint">${esc(t('empty'))}</p>`}`, 'sePeople');
  };
  SE.csv = () => {
    const rows = [['Teacher', 'Level', 'Confirmed', 'Lessons done', 'Average %', 'This week', 'Units skipped']].concat((S.teachers || []).map(r => [r.name, r.notStarted ? 'Not started' : levelName(r.level), r.confirmed ? 'Yes' : 'No', r.lessonsDone, r.avg == null ? '' : r.avg, r.week || 0, (r.skipped || []).length]));
    const csv = rows.map(r => r.map(x => '"' + String(x).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = 'spoken-english-teachers-' + todayIso() + '.csv'; a.click();
  };

  /* ======================= Content: browse, preview, edit, Reviewed ======================= */
  const CHECKLIST = ['Grammar rules and examples are correct', 'Right level of difficulty for the class', 'All nine skills are covered, no gaps', 'Indian-English errors are included', 'Pronunciation notes are correct',
    'Every question has one clear right answer', 'Age-suitable and culturally suitable (for teachers: respectful to adult professionals)'];
  async function paintContent(){
    const body = $('seBody'); const c = caps();
    S.courses = null; const cs = await courses();
    body.innerHTML = `<p class="se-hint">Lessons are drafted by Claude, checked against trusted sources (British Council, Cambridge, Oxford, CEFR), then fine-tuned and approved by the Principal. ${S.cfg.settings.onlyReviewed ? 'Approve each lesson (or a whole level at once); learners see a level once all its lessons are approved.' : 'This school uses the finished, approved course: no approval step (Settings).'} Use 🖨 Summary sheet to scan a whole level on paper.</p>
      ${cs.map(co => { const ready = co.units.reduce((s, u) => s + u.lessons.filter(l => l.ready).length, 0), all = co.units.reduce((s, u) => s + u.lessons.length, 0);
        return `<div class="se-card"><div class="se-head"><div><b>${esc(co.title)}</b> <span class="se-tag">${esc(co.cefr)}</span> ${!S.cfg.settings.onlyReviewed ? '' : co.reviewed ? `<span class="se-tag green">✔ Reviewed by ${esc(co.reviewed.by)} on ${esc(dmy(String(co.reviewed.at).slice(0, 10)))}</span>` : '<span class="se-tag gold">Not reviewed yet</span>'}
          <div class="se-hint" style="margin:2px 0 0">${ready} of ${all} lessons written${co.readyN != null ? ` · <b>${co.approvedN} of ${co.readyN} approved</b>` : ''}</div></div>
          <span>${c.reviewContent && ready && S.cfg.settings.onlyReviewed ? `<button class="se-btn se-sm navy" onclick="SE.review('${co.key}')">${co.reviewed ? 'Review again' : 'Quick review'}</button>` : ''} ${ready ? `<button class="se-btn se-sm" onclick="SE.summary('${co.key}')">🖨 Summary sheet</button>` : ''} <button class="se-btn se-sm" onclick="this.closest('.se-card').querySelector('.se-units').hidden^=1">Lessons ▾</button></span></div>
          <div class="se-units" hidden>${co.units.map(u => `<div style="margin:8px 0"><b>Unit ${u.no}: ${esc(u.title)}</b>${u.hasCheck ? ' <span class="se-tag">unit check</span>' : ''}${u.lessons.map(l => `<div class="se-step" style="padding:6px 10px;margin:3px 0"><span>${l.no}. ${esc(l.title)} <small>${esc(l.skill)}${l.source ? ' · source: ' + esc(l.source) : ''}</small>${l.ready ? '' : ' <span class="se-tag">outline</span>'}</span>
            <span>${l.ready && S.cfg.settings.onlyReviewed ? okTag(l) : ''} ${l.ready ? `<button class="se-btn se-sm" onclick="SE.preview('${esc(l.id)}')">Preview</button>` : ''} ${l.ready && c.reviewContent && S.cfg.settings.onlyReviewed ? (l.approved ? `<button class="se-btn se-sm" onclick="SE.approve('${esc(l.id)}', false)">Back to draft</button>` : `<button class="se-btn se-sm navy" onclick="SE.approve('${esc(l.id)}', true)">Approve</button>`) : ''} ${c.editContent ? `<button class="se-btn se-sm" onclick="SE.edit('${esc(l.id)}')">Edit</button>` : ''}</span></div>`).join('')}</div>`).join('')}</div></div>`; }).join('')}
      <div class="se-card"><h4>Change log</h4>${c.seeAll || c.editContent ? `<p class="se-hint">Lessons changed here can be brought back into the master course for every school: <button class="se-btn se-sm" onclick="SE.exportEdits()">⬇ Download changed lessons</button></p>` : ''}<div id="seLog" class="se-hint">…</div></div>`;
    try{ const lg = (await get('/api/spoken/content/log')).log; $('seLog').innerHTML = lg.length ? lg.map(x => `<div>${esc(dmy(String(x.at).slice(0, 10)))} · ${esc(x.by)} · ${esc(x.what === 'review' ? 'Reviewed ' + x.ref : x.what === 'approve' ? 'Approval ' + x.ref : 'Edited ' + x.ref)}: ${esc(x.reason || '')}</div>`).join('') : esc(t('empty')); }catch(e){}
  }
  SE.preview = id => lessonPlayer(id, true);
  const okTag = l => l.approved ? `<span class="se-tag green" title="Approved by ${esc(l.approved.by || '')}">✔ Approved ${esc(dmy(String(l.approved.at).slice(0, 10)))}</span>` : '<span class="se-tag gold">Draft</span>';
  /** One lesson's own Approved mark (or back to Draft). The open level stays open after the list repaints. */
  SE.approve = async (id, on) => {
    const open = Array.from(document.querySelectorAll('.se-units')).map(x => !x.hidden);
    try{ if(on) await post('/api/spoken/content/approve/' + enc(id), {}); else await api('/api/spoken/content/approve/' + enc(id), { method: 'DELETE', body: '{}' }); toast(on ? 'Lesson approved.' : 'Lesson is back to Draft.'); }catch(e){ toast(e.message); return; }
    await paintContent(); document.querySelectorAll('.se-units').forEach((x, i) => { if(open[i]) x.hidden = false; });
  };
  /* Quick review: the Principal opens 4 sample lessons and unit 1's check, scans the summary sheet, then approves the whole level at once. */
  SE.review = async key => {
    let d; try{ d = await get('/api/spoken/content/summary/' + enc(key)); }catch(e){ toast(e.message); return; }
    const sm = d.sample || { lessons: [] };
    overlay(`<h3>Quick review: ${esc(d.summary.title)}</h3><p class="se-hint">No need to read every lesson. Every lesson of a level follows the same pattern, so a good sample shows the whole level.</p>
      <ol style="margin:6px 0 10px 18px;padding:0"><li><b>Open these ${sm.lessons.length} sample lessons</b> (about 10 minutes each):${sm.lessons.map(l => `<div class="se-step" style="padding:5px 10px;margin:3px 0"><span>Unit ${l.unit}, lesson ${l.no}: ${esc(l.title)}</span><button class="se-btn se-sm" onclick="SE.preview('${esc(l.id)}')">Preview</button></div>`).join('')}</li>
      ${sm.check ? `<li><b>Look at the Unit ${sm.check.unit} check</b> (${sm.check.n} questions) on the summary sheet.</li>` : ''}
      <li><b>Scan the summary sheet</b> (every lesson's aim, key sentences and answers, about 20 minutes): <button class="se-btn se-sm" onclick="SE.summary('${esc(key)}')">🖨 Open summary sheet</button></li>
      <li><b>Approve</b>: either press Approve beside each lesson in the list, or tick the points below to approve every lesson of this level that is still Draft (${approvedLine(d.summary)}). Each lesson then shows its own ✔ Approved mark. A lesson edited later goes back to Draft.</li></ol>${CHECKLIST.map((x, i) => `<label style="display:flex;gap:8px;margin:6px 0"><input type="checkbox" class="seCk"> ${esc(x)}</label>`).join('')}
      <div class="se-f"><label>Note (optional)<input id="seRvN" maxlength="400"></label></div><button class="se-btn navy" onclick="SE.reviewSave('${esc(key)}')">Approve every Draft lesson of this level</button>`, 'seRv');
  };
  /** The printable summary sheet of a level, for the Principal: aims, key sentences, the four parts' tasks and every answer. */
  const approvedLine = m => { let a = 0, n = 0; m.units.forEach(u => u.lessons.forEach(l => { n++; if(l.approved) a++; })); return a + ' of ' + n + ' approved now'; };
  SE.summary = async key => {
    let d; try{ d = await get('/api/spoken/content/summary/' + enc(key)); }catch(e){ toast(e.message); return; }
    const m = d.summary;
    const qa = list => list.length ? `<ol class="qa">${list.map(x => `<li>${esc(x.q)} <b>→ ${esc(x.a)}</b></li>`).join('')}</ol>` : '';
    const h = `<style>.u{break-inside:avoid-page}.l{border-top:1px solid #e3def0;padding:4px 0;break-inside:avoid}.l h3{font-size:.95rem;margin:2px 0}.qa{margin:2px 0 2px 18px;padding:0;font-size:.82em;columns:2;column-gap:18px}.qa li{break-inside:avoid}.say{font-style:italic}.pt{font-size:.82em;color:#4a4360}</style>
      <h1>${esc(m.title)} · summary sheet</h1><div class="hint">${m.units.reduce((s, u) => s + u.lessons.length, 0)} lessons in ${m.units.length} units · ${esc(approvedLine(m))} · Tick ✔ or mark ✗ beside anything to change, then edit only those lessons.</div>
      ${m.units.map(u => `<div class="u"><h2>Unit ${u.no}: ${esc(u.title)}</h2>${u.lessons.map(l => `<div class="l"><h3>${l.approved ? '✔' : '☐'} ${l.no}. ${esc(l.title)} <span class="hint">${esc(l.skill)} · ${l.approved ? 'Approved' : 'Draft'}</span></h3>
        <div>${esc(l.goal)}</div>${l.say.length ? `<div class="say">Key sentences: ${l.say.map(esc).join(' · ')}</div>` : ''}
        ${l.parts.speak || l.parts.write ? `<div class="pt">${l.parts.speak ? '<b>' + esc(pnm('speak')) + ':</b> ' + esc(l.parts.speak) + ' ' : ''}${l.parts.write ? '<b>' + esc(pnm('write')) + ':</b> ' + esc(l.parts.write) : ''}</div>` : ''}
        ${qa(l.answers)}</div>`).join('')}${u.check.length ? `<div class="l"><h3>Unit ${u.no} check: answers</h3>${qa(u.check)}</div>` : ''}</div>`).join('')}`;
    printPage(m.title + ' summary', h);
  };
  SE.reviewSave = async key => {
    if(Array.from(document.querySelectorAll('.seCk')).some(x => !x.checked)){ toast('Please tick every point of the checklist first.'); return; }
    try{ await post('/api/spoken/content/review/' + enc(key), { note: $('seRvN').value }); closeOv('seRv'); toast('Marked Reviewed.'); paint(); }catch(e){ toast(e.message); }
  };
  /* Lesson editor for the Principal: a plain form for every part (lesson, picture, Tune In, Read Out, Talk Time, Pen It Down, video).
     An empty part can be filled in to add it; clearing a part's main box removes it. Questions stay in a checked box; the full JSON is still there. */
  const EDL = {};
  const lines = v => (Array.isArray(v) ? v : []).join('\n');
  const unlines = v => String(v || '').split('\n').map(x => x.trim()).filter(Boolean);
  SE.edit = async id => {
    let d; try{ d = await get('/api/spoken/content/lesson/' + enc(id)); }catch(e){ toast(e.message); return; }
    const L = d.lesson; EDL.orig = L; EDL.id = id;
    const pic = L.picture || {}, lis = L.listen || {}, ra = L.readAloud || {}, sp = L.speak || {}, wr = L.write || {};
    const f = (k, label, v, rows) => rows ? `<label>${esc(label)}<textarea id="seE_${k}" rows="${rows}" style="width:100%">${esc(v || '')}</textarea></label>` : `<label>${esc(label)}<input id="seE_${k}" value="${esc(v || '')}"></label>`;
    const sec = (title, inner, open) => `<details class="se-card" ${open ? 'open' : ''} style="padding:8px 12px;margin:8px 0"><summary style="font-weight:700;cursor:pointer">${title}</summary><div class="se-f" style="flex-direction:column;align-items:stretch">${inner}</div></details>`;
    const has = (o, k) => o && o[k] ? ' ✔' : ' <span class="se-tag gold">empty: fill in to add</span>';
    const scenes = (window.SEM && SEM.SCENE_NAMES) || [];
    overlay(`<h3>Edit lesson ${esc(id)}</h3><p class="se-hint">Change any words, or fill in an empty part to add it. One item per line where it says so. Press Save; the server checks everything${S.cfg.settings.onlyReviewed ? ', and an approved lesson goes back to Draft' : ''}.</p>
      ${sec('Lesson', f('title', 'Title', L.title) + f('titleTe', 'Title in Telugu', L.titleTe) + f('goal', 'Today\'s goal', L.goal, 2) + f('goalTe', 'Goal in Telugu', L.goalTe, 2) + f('explain', 'Explanation', L.explain, 4) + f('explainTe', 'Explanation in Telugu', L.explainTe, 3) + f('examples', 'Examples (one per line)', lines(L.examples), 3) + f('passage', 'Reading passage', L.passage, 3) + f('say', 'Sentences to say aloud (one per line)', lines(L.say), 3) + f('recap', 'Recap points (one per line)', lines(L.recap), 3), true)}
      ${sec('🖼️ Picture' + has(L, 'picture'), `<label>Scene<select id="seE_scene"><option value="">(no picture)</option>${scenes.map(x => `<option ${x === pic.scene ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` + f('caption', 'Caption', pic.caption) + f('people', 'People (one per line: Name | look | what they say). Looks: man, woman, boy, girl, teacher-m, teacher-f', (pic.people || []).map(x => [x.name, x.look, x.say].join(' | ')).join('\n'), 3))}
      ${sec('🎧 ' + esc(pnm('listen')) + has(L, 'listen'), f('lisIntro', 'Introduction', lis.intro, 2) + f('lisIntroTe', 'Introduction in Telugu', lis.introTe, 2) + f('lisLines', 'Dialogue (one line each: Who: words)', (lis.lines || []).map(x => (x.who ? x.who + ': ' : '') + x.text).join('\n'), 5))}
      ${sec('📖 ' + esc(pnm('read')) + has(L, 'readAloud'), f('raText', 'Text to read out', ra.text, 4) + f('raTips', 'Tips (one per line)', lines(ra.tips), 3))}
      ${sec('🗣️ ' + esc(pnm('speak')) + has(L, 'speak'), f('spTask', 'Task', sp.task, 3) + f('spTaskTe', 'Task in Telugu', sp.taskTe, 2) + f('spHints', 'Hints (one per line)', lines(sp.hints), 3))}
      ${sec('✍️ ' + esc(pnm('write')) + has(L, 'write'), f('wrTask', 'Task', wr.task, 3) + f('wrTaskTe', 'Task in Telugu', wr.taskTe, 2) + f('wrHints', 'Hints (one per line)', lines(wr.hints), 3) + f('wrModel', 'Model answer', wr.model, 4) + f('wrMin', 'Fewest words', wr.minWords == null ? '' : String(wr.minWords)))}
      ${sec('🎬 Video' + has(L, 'video'), f('video', 'YouTube link or https link to an .mp4 (leave empty for none)', L.video || ''))}
      ${sec('❓ Questions (practice and ' + esc(pnm('listen')) + ')', `<p class="se-hint">For a pick question, "answer" is the number of the right option, counting from 0. Add a question by copying one and changing it.</p>` + f('qs', 'Practice questions', JSON.stringify(L.exercises || [], null, 1), 10) + f('lisQs', esc(pnm('listen')) + ' questions', JSON.stringify(lis.items || [], null, 1), 6) + f('words', 'Word list', JSON.stringify(L.words || [], null, 1), 5))}
      <div class="se-f"><label>What did you change? (kept in the log)<input id="seEdN" maxlength="400"></label></div><div id="seEdMsg"></div>
      <button class="se-btn" onclick="SE.editCheck()">Check</button> <button class="se-btn navy" onclick="SE.editSave('${esc(id)}')">Save</button>
      ${d.log.length ? `<div class="se-hint" style="margin-top:10px">${d.log.map(x => esc(dmy(String(x.at).slice(0, 10)) + ' · ' + x.by + ': ' + x.reason)).join('<br>')}</div>` : ''}`, 'seEdit');
  };
  /** The form back into one lesson object. Throws with a plain message when a box is not right. */
  function editCollect(){
    const v = k => { const el = $('seE_' + k); return el ? el.value.trim() : ''; };
    const js = (k, label) => { try{ const x = JSON.parse(v(k) || '[]'); if(!Array.isArray(x)) throw 0; return x; }catch(e){ throw new Error(label + ': the list is not written correctly (check the commas and quotes).'); } };
    const L = JSON.parse(JSON.stringify(EDL.orig));
    const put1 = (o, k, val) => { if(val === '' || (Array.isArray(val) && !val.length)) delete o[k]; else o[k] = val; };
    put1(L, 'title', v('title')); put1(L, 'titleTe', v('titleTe')); put1(L, 'goal', v('goal')); put1(L, 'goalTe', v('goalTe'));
    put1(L, 'explain', v('explain')); put1(L, 'explainTe', v('explainTe')); put1(L, 'examples', unlines(v('examples'))); put1(L, 'passage', v('passage'));
    put1(L, 'say', unlines(v('say'))); put1(L, 'recap', unlines(v('recap')));
    L.exercises = js('qs', 'Practice questions'); put1(L, 'words', js('words', 'Word list'));
    const people = unlines(v('people')).map(x => { const [name, look, say] = x.split('|').map(y => (y || '').trim()); return { name, look: look || undefined, say: say || undefined }; });
    if(v('scene')) L.picture = Object.assign({}, L.picture || {}, { scene: v('scene'), caption: v('caption'), people }); else delete L.picture;
    const dl = unlines(v('lisLines')).map(x => { const m = x.match(/^([^:]{1,30}):\s*(.+)$/); return m ? { who: m[1].trim(), text: m[2].trim() } : { text: x }; });
    const lq = js('lisQs', pnm('listen') + ' questions');
    if(dl.length) { L.listen = Object.assign({}, L.listen || {}, { lines: dl, items: lq }); put1(L.listen, 'intro', v('lisIntro')); put1(L.listen, 'introTe', v('lisIntroTe')); }
    else if(lq.length) throw new Error(pnm('listen') + ': write the dialogue lines for its questions.'); else delete L.listen;
    if(v('raText')) { L.readAloud = Object.assign({}, L.readAloud || {}, { text: v('raText') }); put1(L.readAloud, 'tips', unlines(v('raTips'))); } else delete L.readAloud;
    if(v('spTask')) { L.speak = Object.assign({}, L.speak || {}, { task: v('spTask') }); put1(L.speak, 'taskTe', v('spTaskTe')); put1(L.speak, 'hints', unlines(v('spHints'))); } else delete L.speak;
    if(v('wrTask')) { L.write = Object.assign({}, L.write || {}, { task: v('wrTask') }); put1(L.write, 'taskTe', v('wrTaskTe')); put1(L.write, 'hints', unlines(v('wrHints'))); put1(L.write, 'model', v('wrModel'));
      const mw = parseInt(v('wrMin'), 10); if(mw > 0) L.write.minWords = mw; else delete L.write.minWords; } else delete L.write;
    put1(L, 'video', v('video'));
    return L;
  }
  SE.editCheck = () => { try{ editCollect(); $('seEdMsg').innerHTML = '<div class="se-fb ok">✔ The form is filled in correctly. The server checks every question again when you save.</div>'; }catch(e){ $('seEdMsg').innerHTML = `<div class="se-fb no">✖ ${esc(e.message)}</div>`; } };
  SE.editSave = async id => {
    let lesson; try{ lesson = editCollect(); }catch(e){ $('seEdMsg').innerHTML = `<div class="se-fb no">✖ ${esc(e.message)}</div>`; return; }
    try{ await put('/api/spoken/content/lesson/' + enc(id), { lesson, note: $('seEdN').value }); closeOv('seEdit'); toast('Saved.'); paint(); }catch(e){ $('seEdMsg').innerHTML = `<div class="se-fb no">✖ ${esc(e.message)}</div>`; }
  };
  /** Admin: download every lesson this school changed, to bring the Principal's work back into the master course (tools/apply-spoken-edits.mjs). */
  SE.exportEdits = async () => {
    let d; try{ d = await get('/api/spoken/content/edits'); }catch(e){ toast(e.message); return; }
    const blob = new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' }); const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'spoken-english-edits-' + todayIso() + '.json'; document.body.appendChild(a); a.click(); a.remove();
  };

  /* ======================= Settings and the permission matrix ======================= */
  function matrixHtml(editable){
    const m = S.cfg.matrix;
    return `<table class="se-matrix"><thead><tr><th style="text-align:left">Can…</th>${S.cfg.audienceList.map(a => `<th>${esc(a.en)}</th>`).join('')}</tr></thead><tbody>
      ${S.cfg.capList.map(c => `<tr><td>${esc(c.en)}</td>${S.cfg.audienceList.map(a => `<td><input type="checkbox" class="seMx" data-a="${a.key}" data-c="${c.key}" ${m[a.key][c.key] ? 'checked' : ''} ${!editable || a.key === 'admin' ? 'disabled' : ''} aria-label="${esc(a.en + ': ' + c.en)}"></td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="se-hint">"Class teacher" and "English teacher" are worked out from the school's records: the class teacher of a section, and anyone teaching an English subject in Manage Subjects (or named below). The Admin can always do everything.</p>
      ${editable ? `<button class="se-btn navy" onclick="SE.saveMatrix()">Save who can do what</button>` : '<p class="se-hint">Only the Admin can change this.</p>'}`;
  }
  async function paintSettings(){
    const body = $('seBody'); const s = S.cfg.settings; const canSet = caps().settings;
    const lvKeys = ['F', 'L1', 'L2', 'L3', 'T'], lvLabel = k => k === 'T' ? 'Teachers' : levelName(k);
    const tbl = (key, lo, hi) => `<table class="se-table"><thead><tr>${lvKeys.map(k => `<th>${esc(lvLabel(k))}</th>`).join('')}</tr></thead><tbody><tr>${lvKeys.map(k => `<td><input type="number" class="seSt" data-k="${key}" data-l="${k}" min="${lo}" max="${hi}" value="${s[key][k]}" style="width:80px" ${canSet ? '' : 'disabled'}></td>`).join('')}</tr></tbody></table>`;
    const chk = (k, label, hint) => `<label style="display:flex;gap:8px;align-items:flex-start;font-weight:600"><input type="checkbox" id="seS_${k}" ${s[k] ? 'checked' : ''} ${canSet ? '' : 'disabled'}> <span>${esc(label)}<small style="display:block;font-weight:400;color:var(--ink-soft)">${esc(hint)}</small></span></label>`;
    const num = (k, label, lo, hi) => `<label>${esc(label)}<input type="number" id="seS_${k}" min="${lo}" max="${hi}" value="${s[k]}" ${canSet ? '' : 'disabled'}></label>`;
    let staff = []; try{ const tr = await get('/api/spoken/teachers'); staff = tr.rows.concat((tr.skippedTeachers || []).filter(x => x.why !== 'Not teaching staff').map(x => ({ key: 'T:' + x.staffId, name: x.name }))); /* drivers, office staff and helpers are never offered as assessors or English teachers */ }catch(e){}
    body.innerHTML = `<p class="se-hint">Every setting here belongs to this school only, so each school can choose its own.</p>
      ${canSet && S.cfg.recommended ? `<div class="se-banner"><div><b>⭐ Recommended setup</b><div class="se-hint" style="margin:2px 0 0">Not sure what to choose? This puts every setting back to the recommended value. Whether the course is open, the board, names, people lists and the rubric stay as they are.</div></div><button class="se-btn" onclick="SE.recommended()">Use the recommended setup</button></div>` : ''}
      <div class="se-card"><h4>Opening the course</h4><div class="se-f">${chk('teachersOpen', 'Teachers\' course open', 'Off: teachers do not see Spoken English at all (only Admin and Principal do). Switch on when the course is complete and checked. Teachers go first.')}${chk('studentsOpen', 'Student course open', 'Off: students and parents do not see Spoken English at all. Switch on after the teachers have started (the plan: next term).')}${chk('onlyReviewed', 'Principal approves each lesson', 'On: every lesson shows Draft or Approved, and learners see a level once all its lessons are approved. Off: the content is treated as finished (no approval step).')}</div></div>
      <div class="se-card"><h4>Daily practice</h4><div class="se-f"><div class="se-grid2">${num('dailyMinutes', 'Daily plan (minutes)', 5, 120)}${num('maxLessonsPerDay', 'Most lessons a day (when the limit is on)', 1, 20)}</div>${chk('dailyLimitOn', 'Hard daily limit', 'Off: after the daily plan the app says "done for today" but the child may practise more. On: no more lessons after the number above.')}</div></div>
      <div class="se-card"><h4>🎙️ Voice notes</h4><div class="se-f">${chk('voiceOn', 'Voice notes on', 'Learners record a short spoken answer once a week and the teacher marks it on the rubric. Children can record only after a parent gives consent (always needed).')}
        <div class="se-grid2">${num('retentionDays', 'Keep recordings for (days), then delete the sound', 7, 365)}${num('voicePerWeek', 'Voice notes a week (target)', 0, 7)}</div>
        <div class="se-grid2">${num('voiceMinSeconds', 'Shortest recording (seconds)', 5, 120)}${num('voiceMaxSeconds', 'Longest recording (seconds)', 20, 300)}</div>
        <div class="se-grid2">${num('voiceLevelUpCount', 'Level-up: last how many marked notes', 1, 10)}${num('voiceLevelUpAvg', 'Level-up: their average at least (out of 4)', 1, 4)}</div>
        ${num('spotCheckPerMonth', 'Principal\'s spot-check: notes a month to listen to again', 0, 50)}
        <label>Who may mark teachers' voice notes (as well as the Principal and Admin)<select id="seS_assess" multiple size="5" ${canSet ? '' : 'disabled'}>${staff.map(x => `<option value="${esc(x.key.slice(2))}" ${(s.voiceAssessorIds || []).includes(x.key.slice(2)) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <p class="se-hint">Who can listen: the learner (for a child, the family login), the child's English teacher, the Principal and the Admin. Every listen is logged. The scores and comments stay after a recording is deleted.</p>
        <b style="font-size:.82rem">Marking rubric</b>${rubricEditor(canSet)}</div></div>
      <div class="se-card"><h4>🔊 The voice that reads the lessons</h4><div class="se-f">${chk('clearVoice', 'Use the clear recorded voice', 'On (recommended): every phone plays the same clear voice. Off: each phone uses its own built-in voice, which is often hard to understand. A sentence your school has edited is read by the phone\'s own voice.')}
        <label>Reading speed<select id="seS_readPace" ${canSet ? '' : 'disabled'}>${[[80, 'Slower'], [90, 'A little slower'], [100, 'Normal (clear and steady)'], [110, 'A little faster']].map(([v, n]) => `<option value="${v}" ${Number(s.readPace || 100) === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <div><button type="button" class="se-btn se-sm" onclick="SEV.play('Good morning, everyone. Open your books at page 20, please.')">🔊 Hear it</button></div></div></div>
      <div class="se-card"><h4>🎧📖🗣️✍️ Four-part lessons</h4><div class="se-f">${chk('fourParts', 'Lessons in four parts', 'Tune In, Read Out, Talk Time and Pen It Down, each with pictures and a how-to guide. Talk Time and Pen It Down go to the mentor (the English teacher; for teachers, the Principal or the people named above).')}
        ${chk('readAloudReview', 'Read Out also goes to the mentor', 'Off: the learner records, listens back and compares with the model reading; nobody else hears it.')}
        ${chk('partsForStudents', 'Students do Talk Time and Pen It Down too', 'Children still need a parent\'s consent before any recording.')}
        ${chk('starterNoTyping', 'Starter level: no typing for small children', 'On (recommended): Classes 1 and 2 tap letter or word tiles instead of typing, and write Pen It Down in their notebook (the teacher checks the notebook, then approves).')}
        ${chk('speakToComplete', 'A lesson is done only after Talk Time is sent', 'On (recommended): passing the quiz is not enough; the learner must also send the Talk Time recording (the mentor can mark it later). Children without a parent\'s consent finish on the quiz alone.')}
        ${chk('approvalBeforeNext', 'Wait for approval before the next lesson', 'Off (recommended): learners keep going while the mentor checks. On: the next lesson opens only after every part of the last one is approved.')}
        <div class="se-grid2"><label>Pen It Down: fewest words for teachers<input type="number" id="seS_wmT" min="1" max="400" value="${s.writeMinWords ? s.writeMinWords.T : 40}" ${canSet ? '' : 'disabled'}></label><label>Pen It Down: fewest words for students<input type="number" id="seS_wmS" min="1" max="400" value="${s.writeMinWords ? s.writeMinWords.S : 15}" ${canSet ? '' : 'disabled'}></label></div>
        <label>School board (for the student course links)<select id="seS_board" ${canSet ? '' : 'disabled'}>${Object.entries(S.cfg.boards || {}).map(([k, n]) => `<option value="${esc(k)}" ${s.board === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
        ${S.cfg.board ? `<p class="se-hint">${esc(S.cfg.board.books)}</p>` : ''}
        <b style="font-size:.82rem">Names of the four levels (leave empty for Starter, Explorer, Achiever, Leader)</b>
        <div class="se-grid2">${['F', 'L1', 'L2', 'L3'].map(k => `<label>${{ F: 'Starter', L1: 'Explorer', L2: 'Achiever', L3: 'Leader' }[k]}<input id="seS_ln_${k}" maxlength="30" value="${esc((s.levelNames || {})[k] || '')}" ${canSet ? '' : 'disabled'}></label>`).join('')}</div>
        <b style="font-size:.82rem">Names of the four parts (leave empty for the built-in names)</b>
        <div class="se-grid2">${['listen', 'read', 'speak', 'write'].map(k => `<label>${{ listen: '🎧 Tune In', read: '📖 Read Out', speak: '🗣️ Talk Time', write: '✍️ Pen It Down' }[k]}<input id="seS_pn_${k}" maxlength="30" value="${esc((s.partNames || {})[k] || '')}" ${canSet ? '' : 'disabled'}></label>`).join('')}</div>
        <label>School's welcome video (optional: a YouTube link or an https link to an .mp4 file)<input id="seS_introVideo" maxlength="300" value="${esc(s.introVideo || '')}" placeholder="YouTube or .mp4 link" ${canSet ? '' : 'disabled'}></label>
        <p class="se-hint">A video for one lesson goes in that lesson (Content → Edit → "video"). Pictures and the how-to animations are built in and work on slow internet.</p></div></div>
      <details class="se-card" id="seMore"><summary style="cursor:pointer;font-weight:700">⚙️ More settings (Teacher Growth, leaderboard, timetable, targets, other)</summary>
      <div class="se-card"><h4>📈 Teacher Growth and reports</h4><div class="se-f">${chk('growthOn', 'Add Spoken English to Teacher Growth', 'For teachers who take the course: their own progress and their English classes\' progress. It is counted only when it RAISES the teacher\'s score, so it can never lower anyone. Teachers who skip Spoken English get no line at all. Nothing shows until the teachers\' course is open.')}
        <div class="se-grid2">${num('growthWeight', 'Its weight in Teacher Growth', 1, 50)}${num('reportMinStudents', 'Admissions figures: children needed before a percentage shows', 5, 500)}</div></div></div>
      <div class="se-card"><h4>Class leaderboard</h4><div class="se-f">${chk('leaderboard', 'Allow a class leaderboard', 'Off by default: each child is compared only with their own start.')}</div></div>
      <div class="se-card"><h4>Timetable slot</h4><div class="se-f"><div class="se-grid2">${num('slotMinutesPerDay', 'Daily English slot (minutes)', 0, 90)}${num('labPeriodsPerWeek', 'Language lab or phone-room periods a week', 0, 10)}</div>
        <label>Which period (in the school's words)<input id="seS_slotPeriod" maxlength="60" value="${esc(s.slotPeriod)}" placeholder="For example: Period 1, after assembly" ${canSet ? '' : 'disabled'}></label></div></div>
      <div class="se-card"><h4>Targets by level</h4><b style="font-size:.82rem">Lessons a week</b>${tbl('lessonsPerWeek', 0, 14)}<b style="font-size:.82rem">Minimum lesson score (%) to complete a lesson</b>${tbl('minScore', 30, 100)}<b style="font-size:.82rem">Term points target</b>${tbl('termPoints', 0, 5000)}
        <div class="se-f"><div class="se-grid2">${num('unitsPerTerm', 'Units per term', 1, 8)}${num('testOutPct', 'Unit check pass mark (%)', 50, 100)}</div><div class="se-grid2">${num('levelSkipAfter', 'Unit checks passed in a row before a level-skip test is offered', 2, 8)}<label>Term name<input id="seS_termLabel" maxlength="60" value="${esc(s.termLabel)}" ${canSet ? '' : 'disabled'}></label></div>
        <label>Term starts on (points count from here)<input type="date" id="seS_termStart" value="${esc(s.termStart)}" ${canSet ? '' : 'disabled'}></label></div></div>
      <div class="se-card"><h4>Other</h4><div class="se-f">${chk('teluguHints', 'Show Telugu help in lessons', 'Explanations and meanings in simple Telugu beside the English.')}${chk('reminders', 'Reminders', 'Off: no automatic messages. (Reminder messages come with a later phase and will need this switched on.)')}${num('reviewHoursPerWeek', 'Principal\'s review time (hours a week), to pace the content packs', 0, 40)}
        <label>English teachers (as well as anyone teaching an English subject)<select id="seS_eng" multiple size="6" ${canSet ? '' : 'disabled'}>${staff.map(x => `<option value="${esc(x.key.slice(2))}" ${s.englishTeacherIds.includes(x.key.slice(2)) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div></div>
      </details>
      <div class="se-card"><h4>Teachers who skip Spoken English</h4><div class="se-f">
        <label>Subjects that do not need it (comma between each)<input id="seS_skipSubjects" maxlength="900" value="${esc((s.skipSubjects || []).join(', '))}" ${canSet ? '' : 'disabled'}></label>
        <p class="se-hint">A teacher whose subjects are all on this list (for example only Telugu, or only PET) skips the teachers' course. A teacher who also teaches English stays in. Skipped teachers are not counted anywhere and Spoken English never affects their Teacher Growth score. To skip or include one teacher by name, use the list under School → Every teacher.</p>
        ${chk('includePrePrimary', 'Include pre-primary classes', 'Off (recommended): Nursery, LKG, UKG and Baby Class do not take the student course and are not counted. On: they start at the Starter level.')}
        ${chk('teachingStaffOnly', 'Count teaching staff only', 'On: drivers, helpers and office staff (no subject, no class, not called Teacher) are never counted.')}</div></div>
      ${canSet ? `<button class="se-btn pri" onclick="SE.saveSettings()">Save settings</button>` : ''}
      <div class="se-card" style="margin-top:16px" id="seMatrixCard"><h4>🔐 Who can do what</h4>${matrixHtml(!!S.cfg.isAdmin)}</div>`;
  }
  SE.recommended = () => overlay(`<h3>⭐ Use the recommended setup?</h3><p>Every setting goes back to the recommended value. Whether the course is open, the Principal's approval, the board, level and part names, people lists, the rubric and term dates stay as they are.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="se-btn" onclick="SE.close('seRecSet')">Cancel</button><button class="se-btn pri" onclick="SE.recommendedGo()">Yes, use it</button></div>`, 'seRecSet');
  SE.recommendedGo = async () => {
    try{ await put('/api/spoken/settings', S.cfg.recommended); closeOv('seRecSet'); toast('Recommended setup saved.'); S.cfg = await get('/api/spoken/settings'); paintSettings(); }catch(e){ toast(e.message); }
  };
  SE.saveSettings = async () => {
    const b = {};
    ['teachersOpen', 'studentsOpen', 'onlyReviewed', 'dailyLimitOn', 'leaderboard', 'teluguHints', 'reminders', 'teachingStaffOnly', 'includePrePrimary'].forEach(k => { if($('seS_' + k)) b[k] = $('seS_' + k).checked; });
    b.voiceOn = $('seS_voiceOn').checked; b.rubric = readRubric(); b.growthOn = $('seS_growthOn').checked;
    if($('seS_clearVoice')) b.clearVoice = $('seS_clearVoice').checked; if($('seS_readPace')) b.readPace = Number($('seS_readPace').value);
    ['growthWeight', 'reportMinStudents'].forEach(k => { b[k] = Number($('seS_' + k).value); });
    ['fourParts', 'readAloudReview', 'partsForStudents', 'starterNoTyping', 'speakToComplete', 'approvalBeforeNext'].forEach(k => { if($('seS_' + k)) b[k] = $('seS_' + k).checked; });
    if($('seS_wmT')) b.writeMinWords = { T: Number($('seS_wmT').value), S: Number($('seS_wmS').value) };
    if($('seS_board')) b.board = $('seS_board').value;
    if($('seS_ln_F')) b.levelNames = Object.fromEntries(['F', 'L1', 'L2', 'L3'].map(k => [k, $('seS_ln_' + k).value.trim()]));
    if($('seS_pn_listen')) b.partNames = Object.fromEntries(['listen', 'read', 'speak', 'write'].map(k => [k, $('seS_pn_' + k).value.trim()]));
    if($('seS_introVideo')) b.introVideo = $('seS_introVideo').value;
    b.voiceAssessorIds = Array.from(($('seS_assess') || { selectedOptions: [] }).selectedOptions).map(o => o.value);
    ['voicePerWeek', 'voiceMinSeconds', 'voiceMaxSeconds', 'voiceLevelUpCount', 'voiceLevelUpAvg', 'spotCheckPerMonth'].forEach(k => { b[k] = Number($('seS_' + k).value); });
    ['dailyMinutes', 'maxLessonsPerDay', 'retentionDays', 'slotMinutesPerDay', 'labPeriodsPerWeek', 'unitsPerTerm', 'testOutPct', 'levelSkipAfter', 'reviewHoursPerWeek'].forEach(k => { b[k] = Number($('seS_' + k).value); });
    ['slotPeriod', 'termLabel', 'termStart'].forEach(k => { b[k] = $('seS_' + k).value; });
    ['lessonsPerWeek', 'minScore', 'termPoints'].forEach(k => { b[k] = {}; });
    document.querySelectorAll('.seSt').forEach(x => { b[x.dataset.k][x.dataset.l] = Number(x.value); });
    b.skipSubjects = String($('seS_skipSubjects').value || '').split(',').map(x => x.trim()).filter(Boolean);
    b.englishTeacherIds = Array.from(($('seS_eng') || { selectedOptions: [] }).selectedOptions).map(o => o.value);
    try{ const d = await put('/api/spoken/settings', b); S.cfg.settings = d.settings; toast('Settings saved.'); paint(); }catch(e){ toast(e.message); }
  };
  SE.saveMatrix = async () => {
    const m = {};
    document.querySelectorAll('.seMx').forEach(x => { (m[x.dataset.a] = m[x.dataset.a] || {})[x.dataset.c] = x.checked; });
    try{ const d = await put('/api/spoken/matrix', { matrix: m }); S.cfg.matrix = d.matrix; toast('Saved. People see the change the next time they open Spoken English.'); }catch(e){ toast(e.message); }
  };

  /* ======================= voice notes ======================= */
  const VSTAT = { waiting: ['Waiting for the teacher', 'టీచర్ కోసం వేచి ఉంది', 'gold'], marked: ['Marked', 'మార్కులు వేశారు', 'green'], returned: ['Try again', 'మళ్ళీ ప్రయత్నించండి', 'red'], retried: ['Sent again', 'మళ్ళీ పంపారు', ''] };
  const vStat = s => { const v = VSTAT[s] || [s, s, '']; return `<span class="se-tag ${v[2]}">${esc(tt(v[0], v[1]))}</span>`; };
  const rubricOf = () => (S.cfg && S.cfg.settings && S.cfg.settings.rubric) || [];
  const scoresHtml = (n, rubric) => n.scores ? `<div style="margin:4px 0">${(rubric || rubricOf()).map(k => n.scores[k.key] ? `<div class="se-hint" style="margin:1px 0">${esc(tt(k.en, k.te))}: <b>${n.scores[k.key]} / 4</b> · ${esc(k.levels[n.scores[k.key] - 1] || '')}</div>` : '').join('')}<b>${esc(tt('Average', 'సగటు'))}: ${n.avg} / 4</b></div>` : '';
  /** the voice-note card on My course */
  function voiceCard(st){
    const v = st.voice; if(!v || !v.on) return '';
    const L = st.learner;
    let h = `<div class="se-card"><h4>🎙️ ${esc(tt('Voice note', 'వాయిస్ నోట్'))}</h4>`;
    if(v.needsConsent && !(v.consent && v.consent.given)){
      h += `<p>${esc(tt('Voice notes need a parent\'s consent first. Every other lesson works without it.', 'వాయిస్ నోట్స్ కోసం ముందుగా తల్లిదండ్రుల అనుమతి కావాలి. మిగతా పాఠాలన్నీ అనుమతి లేకుండానే పనిచేస్తాయి.'))}</p>
        ${v.canConsent ? `<button class="se-btn pri" onclick="SE.consent('${esc(L.key)}')">${esc(tt('Read and give consent', 'చదివి అనుమతి ఇవ్వండి'))}</button>` : ''}</div>`;
      return h;
    }
    h += `<p class="se-hint" style="margin-top:0">${esc(tt(`Once a week: speak for ${v.minSeconds} to ${v.maxSeconds} seconds and send it to your ${L.kind === 'T' ? 'mentor (the Principal)' : 'teacher'}.`, `వారానికి ఒకసారి: ${v.minSeconds} నుండి ${v.maxSeconds} సెకన్లు మాట్లాడి ${L.kind === 'T' ? 'మెంటర్‌కు (ప్రిన్సిపాల్)' : 'టీచర్‌కు'} పంపండి.`))}</p>
      <div class="se-kpis">${kpi(v.thisWeek + ' / ' + v.perWeek, tt('Voice notes this week', 'ఈ వారం వాయిస్ నోట్స్'), '', v.thisWeek >= v.perWeek ? 'good' : '')}</div>`;
    const back = v.notes.filter(n => n.status === 'returned');
    back.forEach(n => { h += `<div class="se-note">↩️ ${esc(tt('Your teacher says', 'మీ టీచర్ సూచన'))}: <b>${esc(n.comment)}</b>${v.canRecord ? ` <button class="se-btn se-sm pri" onclick="SE.record('${esc(L.key)}','${esc(n.unitId)}','${esc(n.id)}')">${esc(tt('Try again', 'మళ్ళీ ప్రయత్నించండి'))}</button>` : ''}</div>`; });
    if(v.canRecord) h += `<button class="se-btn pri" onclick="SE.record('${esc(L.key)}','${esc(v.suggestedUnit)}','')">🎙️ ${esc(tt('Record a voice note', 'వాయిస్ నోట్ రికార్డ్ చేయండి'))}</button>`;
    return h + `</div>`;
  }
  /** the voice-note history: on My progress and on the learner detail for teachers */
  function voiceListHtml(st, forTeacher){
    const v = st.voice; if(!v) return '';
    const L = st.learner;
    let h = `<div class="se-card"><h4>🎙️ ${esc(tt('Voice notes', 'వాయిస్ నోట్స్'))}</h4>`;
    if(v.needsConsent){
      const c = v.consent || {};
      h += `<p class="se-hint" style="margin-top:0">${esc(tt('Parent consent', 'తల్లిదండ్రుల అనుమతి'))}: ${c.given ? `<span class="se-tag green">✔ ${esc(tt('Given', 'ఇచ్చారు'))}</span> ${esc(c.parentName)}${c.relation ? ' (' + esc(c.relation) + ')' : ''} · ${esc(dmy(c.at.slice(0, 10)))} · ${esc(c.method === 'paper' ? 'paper form' : 'in the app')}`
        : c.status === 'withdrawn' ? `<span class="se-tag red">${esc(tt('Withdrawn', 'ఉపసంహరించారు'))}</span> ${esc(dmy(c.at.slice(0, 10)))}` : `<span class="se-tag gold">${esc(tt('Not given yet', 'ఇంకా ఇవ్వలేదు'))}</span>`}
        ${v.canConsent ? ` <button class="se-btn se-sm" onclick="SE.consent('${esc(L.key)}')">${esc(c.given ? tt('Withdraw consent', 'అనుమతి ఉపసంహరించండి') : tt('Give consent', 'అనుమతి ఇవ్వండి'))}</button>` : ''}</p>`;
    }
    h += v.notes.length ? v.notes.map(n => `<div class="se-step" style="align-items:flex-start"><div style="flex:1"><b>${esc(dmy(n.at.slice(0, 10)))}</b> · ${n.seconds} s ${vStat(n.status)}${n.spotChecked ? ` <span class="se-tag">${esc(tt('Spot-checked', 'పునఃపరిశీలన'))}</span>` : ''}
        <small>${esc(n.prompt)}</small>${scoresHtml(n)}${n.comment ? `<div class="se-hint" style="margin:2px 0">💬 ${esc(n.comment)}${n.markedBy ? ' · ' + esc(n.markedBy) : ''}</div>` : ''}
        ${n.hasAudio ? '' : `<div class="se-hint" style="margin:2px 0">🗑️ ${esc(n.deletedReason || tt('Recording deleted', 'రికార్డింగ్ తొలగించారు'))}</div>`}<div id="seAud_${esc(n.id)}"></div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${n.canHear ? `<button class="se-btn se-sm" onclick="SE.play('${esc(n.id)}')">▶ ${esc(t('play'))}</button>` : ''}
        ${forTeacher && n.canMark && n.status !== 'retried' ? `<button class="se-btn se-sm navy" onclick="SE.markVoice('${esc(n.id)}')">${esc(n.status === 'marked' ? 'Change score' : 'Mark')}</button>` : ''}
        ${v.canDelete && n.hasAudio ? `<button class="se-btn se-sm" onclick="SE.delVoice('${esc(n.id)}','${esc(L.key)}')">🗑️ Delete</button>` : ''}</div></div>`).join('')
      : `<p class="se-hint">${esc(t('empty'))}</p>`;
    if(v.canDelete || (!forTeacher && (role() === 'Student' || role() === 'Parent' || L.kind === 'T'))) h += `<button class="se-btn se-sm" onclick="SE.voiceLog('${esc(L.key)}')">📜 ${esc(tt('Who listened (log)', 'ఎవరు విన్నారు (లాగ్)'))}</button> `;
    if(v.canDelete && v.notes.some(n => n.hasAudio)) h += `<button class="se-btn se-sm" onclick="SE.delVoice('','${esc(L.key)}')">🗑️ Delete all recordings</button>`;
    if(forTeacher) S.voiceNotes = Object.assign(S.voiceNotes || {}, Object.fromEntries(v.notes.map(n => [n.id, Object.assign({ learner: { key: L.key, name: L.name, className: L.className, section: L.section } }, n)])));
    return h + `</div>`;
  }
  const refreshAfterVoice = (key) => { if(S.detail && S.detail.learner.key === key && $('seLearner')){ closeOv('seLearner'); SE.learner(key); } else paint(); };

  /* consent */
  SE.consent = async (key) => {
    let d; try{ d = await get('/api/spoken/consent/' + enc(key)); }catch(e){ toast(e.message); return; }
    const c = d.consent, family = ['Student', 'Parent'].includes(role());
    const days = S.cfg.settings.retentionDays;
    let h = `<h3>🎙️ ${esc(tt('Consent for voice notes', 'వాయిస్ నోట్స్ కోసం అనుమతి'))}</h3>
      <div class="se-card"><p style="margin-top:0">${esc(tt('In Spoken English your child can record short voice notes (20 to 60 seconds) for the English teacher to listen to and mark.', 'స్పోకెన్ ఇంగ్లీష్‌లో మీ పిల్లలు చిన్న వాయిస్ నోట్స్ (20 నుండి 60 సెకన్లు) రికార్డ్ చేసి ఇంగ్లీష్ టీచర్‌కు పంపవచ్చు.'))}</p>
      <ul><li>${esc(tt('Used only to help your child speak English. Never shown in public or shared outside the school.', 'మీ పిల్లల ఇంగ్లీష్ కోసం మాత్రమే. బయట ఎవరికీ చూపించరు, పంచుకోరు.'))}</li>
      <li>${esc(tt('Only your child, the English teacher, the Principal and the Admin can listen. Every listen is recorded, and you can see who listened.', 'మీ పిల్లలు, ఇంగ్లీష్ టీచర్, ప్రిన్సిపాల్, అడ్మిన్ మాత్రమే వినగలరు. ప్రతి వినడం నమోదవుతుంది.'))}</li>
      <li>${esc(tt(`Recordings are deleted after ${days} days. The marks and comments stay.`, `రికార్డింగ్‌లు ${days} రోజుల తర్వాత తొలగిస్తారు. మార్కులు, వ్యాఖ్యలు ఉంటాయి.`))}</li>
      <li>${esc(tt('You can withdraw consent at any time. The recordings are then deleted. All other lessons work without consent.', 'మీరు ఎప్పుడైనా అనుమతి ఉపసంహరించవచ్చు. అప్పుడు రికార్డింగ్‌లు తొలగిస్తారు. మిగతా పాఠాలు అనుమతి లేకుండా పనిచేస్తాయి.'))}</li></ul></div>`;
    if(!d.canConsent){ h += `<p class="se-hint">${esc(tt('Only the parent, the Principal or the Admin can change this.', 'తల్లిదండ్రులు, ప్రిన్సిపాల్ లేదా అడ్మిన్ మాత్రమే మార్చగలరు.'))}</p>`; }
    else if(c.given){
      h += `<p>${esc(tt('Consent is given', 'అనుమతి ఇచ్చారు'))}: <b>${esc(c.parentName)}</b>${c.relation ? ' (' + esc(c.relation) + ')' : ''}, ${esc(dmy(c.at.slice(0, 10)))}.</p>
        ${family ? '' : `<div class="se-f"><label>Reason (for example: the parent asked by phone)<input id="seCnN" maxlength="400"></label></div>`}
        <button class="se-btn" onclick="SE.consentSave('${esc(key)}',false)">${esc(tt('Withdraw consent and delete the recordings', 'అనుమతి ఉపసంహరించి రికార్డింగ్‌లు తొలగించండి'))}</button>`;
    } else {
      h += `<div class="se-f"><div class="se-grid2"><label>${esc(tt('Parent or guardian\'s name', 'తల్లి/తండ్రి/సంరక్షకుని పేరు'))}<input id="seCnName" maxlength="200" value="${esc(c.parentName || '')}"></label>
        <label>${esc(tt('Relation', 'సంబంధం'))}<select id="seCnRel"><option>Mother</option><option>Father</option><option>Guardian</option></select></label></div>
        ${family ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="seCnMe"> ${esc(tt('I am the parent or guardian of this child, and I agree to the voice notes above.', 'నేను ఈ పిల్లల తల్లి/తండ్రి/సంరక్షకుడిని. పై వాయిస్ నోట్స్‌కు అంగీకరిస్తున్నాను.'))}</label>`
          : `<label>Where the signed paper form is kept<input id="seCnN" maxlength="400" placeholder="For example: Signed form in the class file"></label>`}</div>
        <button class="se-btn pri" onclick="SE.consentSave('${esc(key)}',true)">${esc(tt('Give consent', 'అనుమతి ఇవ్వండి'))}</button>`;
    }
    if(d.history.length) h += `<div class="se-card" style="margin-top:12px"><h4>${esc(tt('History', 'చరిత్ర'))}</h4>${d.history.map(x => `<div class="se-hint" style="margin:2px 0">${esc(dmy(x.at.slice(0, 10)))} · ${esc(x.status)} · ${esc(x.method === 'paper' ? 'paper form' : 'in the app')} · ${esc(x.by)}${x.note ? ' · ' + esc(x.note) : ''}</div>`).join('')}</div>`;
    overlay(h, 'seConsent');
  };
  SE.consentSave = async (key, give) => {
    const b = { learner: key, give, parentName: ($('seCnName') || {}).value || '', relation: ($('seCnRel') || {}).value || '', note: ($('seCnN') || {}).value || '', iAmParent: !!($('seCnMe') && $('seCnMe').checked) };
    try{ const r = await post('/api/spoken/consent', b); closeOv('seConsent'); toast(give ? tt('Thank you. Voice notes are now open.', 'ధన్యవాదాలు. వాయిస్ నోట్స్ ఇప్పుడు అందుబాటులో ఉన్నాయి.') : tt('Consent withdrawn.', 'అనుమతి ఉపసంహరించారు.') + (r.deleted ? ' ' + r.deleted + ' recording(s) deleted.' : '')); refreshAfterVoice(key); }
    catch(e){ toast(e.message); }
  };

  /* recording */
  const R = { rec: null, stream: null, chunks: [], blob: null, url: '', secs: 0, timer: null, started: 0, key: '', unit: '', retryOf: '', v: null };
  const pickMime = () => { try{ for(const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) if(window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) return m; }catch(e){} return ''; };
  function stopStream(){ try{ if(R.stream) R.stream.getTracks().forEach(x => x.stop()); }catch(e){} R.stream = null; clearInterval(R.timer); R.timer = null; }
  const sendLabel = () => String(R.key).startsWith('T:') ? tt('Send to my mentor', 'మెంటర్‌కు పంపండి') : tt('Send to my teacher', 'టీచర్‌కు పంపండి');
  SE.record = (key, unitId, retryOf) => {
    const st = S.learners.find(x => x.learner.key === key); if(!st) return;
    Object.assign(R, { key, unit: unitId || st.voice.suggestedUnit, retryOf: retryOf || '', v: st.voice, blob: null, secs: 0 });
    if(R.url){ try{ URL.revokeObjectURL(R.url); }catch(e){} R.url = ''; }
    drawRec();
  };
  function drawRec(){
    const v = R.v; const p = v.prompts.find(x => x.unitId === R.unit) || v.prompts[0] || { en: '', examples: [] };
    const recording = !!(R.rec && R.rec.state === 'recording');
    const can = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    let h = `<h3>🎙️ ${esc(tt('Voice note', 'వాయిస్ నోట్'))}</h3>
      ${R.retryOf ? '' : `<div class="se-f"><label>${esc(tt('Unit', 'యూనిట్'))}<select onchange="SE.recUnit(this.value)" ${recording ? 'disabled' : ''}>${v.prompts.map(x => `<option value="${esc(x.unitId)}" ${x.unitId === R.unit ? 'selected' : ''}>${esc(tt('Unit', 'యూనిట్'))} ${x.no}: ${esc(tt(x.title, x.titleTe))}</option>`).join('')}</select></label></div>`}
      <div class="se-card"><p style="font-size:1.05rem;font-weight:600;margin-top:0">${esc(p.en)}</p>${p.te && (S.te || S.cfg.settings.teluguHints) ? `<p class="se-te">${esc(p.te)}</p>` : ''}
      ${p.examples.length ? `<div class="se-hint">${esc(tt('Ideas', 'ఆలోచనలు'))}:</div>${p.examples.map(x => `<div class="se-step"><span>${esc(x)}</span>${sayBtns(x)}</div>`).join('')}` : ''}</div>`;
    if(!can) h += `<div class="se-note">${esc(tt('This browser cannot record sound. Please use Chrome on a phone or computer.', 'ఈ బ్రౌజర్ రికార్డ్ చేయలేదు. దయచేసి ఫోన్ లేదా కంప్యూటర్‌లో Chrome వాడండి.'))}</div>`;
    else {
      h += `<div style="text-align:center;margin:14px 0"><div style="font-size:2rem;font-weight:700" id="seRecT">${R.secs}s</div><div class="se-hint">${esc(tt(`Speak for ${v.minSeconds} to ${v.maxSeconds} seconds.`, `${v.minSeconds} నుండి ${v.maxSeconds} సెకన్లు మాట్లాడండి.`))}</div>
        ${recording ? `<button class="se-btn pri" onclick="SE.recStop()">⏹ ${esc(tt('Stop', 'ఆపండి'))}</button>` : `<button class="se-btn ${R.blob ? '' : 'pri'}" onclick="SE.recStart()">🔴 ${esc(R.blob ? tt('Record again', 'మళ్ళీ రికార్డ్ చేయండి') : tt('Start recording', 'రికార్డింగ్ ప్రారంభించండి'))}</button>`}</div>`;
      if(R.blob && !recording) h += `<div style="text-align:center"><audio controls src="${esc(R.url)}" style="width:100%;max-width:420px"></audio>
        <p class="se-hint">${esc(String(R.key).startsWith('T:') ? tt('Listen to it first. Happy? Send it to your mentor.', 'ముందుగా వినండి. బాగుంటే మెంటర్‌కు పంపండి.') : tt('Listen to it first. Happy? Send it to your teacher.', 'ముందుగా వినండి. బాగుంటే టీచర్‌కు పంపండి.'))}</p>
        <button class="se-btn pri" id="seRecSend" onclick="SE.recSend()" ${R.secs < v.minSeconds ? 'disabled' : ''}>📤 ${esc(sendLabel())}</button>
        ${R.secs < v.minSeconds ? `<p class="se-hint">${esc(tt(`Too short: please speak for at least ${v.minSeconds} seconds.`, `చాలా చిన్నది: కనీసం ${v.minSeconds} సెకన్లు మాట్లాడండి.`))}</p>` : ''}</div>`;
    }
    const ov = $('seRec');
    if(ov) ov.querySelector('.se-box').innerHTML = `<button class="se-x" onclick="SE.close('seRec')" aria-label="Close">&times;</button>` + h;   // redraw in place: the microphone keeps running
    else overlay(h, 'seRec');
  }
  function recCleanup(){ R.cancelled = true; try{ if(R.rec && R.rec.state === 'recording') R.rec.stop(); }catch(e){} stopStream(); }
  SE.recUnit = u => { R.unit = u; drawRec(); };
  SE.recStart = async () => {
    if(window.SEV) SEV.stop();   // do not record the lesson voice
    try{ R.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch(e){ toast(tt('Please allow the microphone, then try again.', 'దయచేసి మైక్రోఫోన్ అనుమతించి మళ్ళీ ప్రయత్నించండి.')); return; }
    const mime = pickMime();
    try{ R.rec = new MediaRecorder(R.stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); }catch(e){ R.rec = new MediaRecorder(R.stream); }
    R.chunks = []; R.blob = null; R.secs = 0; R.started = Date.now(); R.cancelled = false;
    R.rec.ondataavailable = ev => { if(ev.data && ev.data.size) R.chunks.push(ev.data); };
    R.rec.onstop = () => { R.secs = Math.round((Date.now() - R.started) / 1000); R.blob = new Blob(R.chunks, { type: (R.rec.mimeType || mime || 'audio/webm') }); if(R.url) try{ URL.revokeObjectURL(R.url); }catch(e){} R.url = URL.createObjectURL(R.blob); stopStream(); if($('seRec') && !R.cancelled) drawRec(); };
    R.rec.start(1000);
    R.timer = setInterval(() => { R.secs = Math.round((Date.now() - R.started) / 1000); const el = $('seRecT'); if(el) el.textContent = R.secs + 's'; if(R.secs >= R.v.maxSeconds) SE.recStop(); }, 250);
    drawRec();
  };
  SE.recStop = () => { clearInterval(R.timer); R.timer = null; try{ if(R.rec && R.rec.state === 'recording') R.rec.stop(); }catch(e){} };
  SE.recSend = async () => {
    if(!R.blob) return; const btn = $('seRecSend'); if(btn){ btn.disabled = true; btn.textContent = tt('Sending…', 'పంపుతోంది…'); }
    try{
      const b64 = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = no; fr.readAsDataURL(R.blob); });
      await post('/api/spoken/voice', { learner: R.key, unitId: R.unit, retryOf: R.retryOf, seconds: Math.min(R.secs, R.v.maxSeconds), mime: R.blob.type || 'audio/webm', audio: b64 });
      closeOv('seRec'); toast(tt('Sent! Your teacher will listen and give you marks.', 'పంపారు! మీ టీచర్ విని మార్కులు ఇస్తారు.')); paint();
    }catch(e){ toast(e.message); if(btn){ btn.disabled = false; btn.textContent = sendLabel(); } }
  };

  /* playing: fetched once per press, so each press is one logged listen */
  SE.play = async (id) => {
    const box = $('seAud_' + id) || $('seAudM');
    try{
      const r = await fetch('/api/spoken/voice/' + enc(id) + '/audio', { credentials: 'include' });
      if(!r.ok){ let d = null; try{ d = await r.json(); }catch(e){} throw new Error((d && d.error) || 'Could not play the recording.'); }
      const url = URL.createObjectURL(await r.blob());
      if(box){ box.innerHTML = `<audio controls autoplay src="${esc(url)}" style="width:100%;max-width:420px;margin-top:6px"></audio>`; }
    }catch(e){ toast(e.message); }
  };

  /* marking */
  SE.markVoice = (id, spot) => {
    const n = (S.voiceNotes || {})[id]; if(!n) return;
    const rubric = rubricOf(); const remark = n.status === 'marked';
    let h = `<h3>${esc(spot ? 'Spot-check' : remark ? 'Change the score' : 'Mark the voice note')}</h3>
      <div class="se-card"><b>${esc(n.learner.name)}</b>${n.learner.className ? ` <span class="se-tag">${esc(n.learner.className + ' ' + n.learner.section)}</span>` : ''} · ${esc(dmy(n.at.slice(0, 10)))} · ${n.seconds} s
      <div class="se-hint">${esc(n.prompt)}</div><button class="se-btn se-sm" onclick="SE.play('${esc(id)}')">▶ ${esc(t('play'))}</button><div id="seAudM"></div>
      ${remark ? `<div class="se-hint">Marked by ${esc(n.markedBy)} on ${esc(dmy(n.markedAt.slice(0, 10)))}</div>` : ''}</div>
      <table class="se-table"><thead><tr><th>Skill</th>${[1, 2, 3, 4].map(k => `<th>${k}</th>`).join('')}</tr></thead><tbody>
      ${rubric.map(k => `<tr><td><b>${esc(k.en)}</b></td>${k.levels.map((d, i) => `<td><label style="display:flex;gap:6px;align-items:flex-start;font-size:.8rem;cursor:pointer"><input type="radio" name="seRb_${esc(k.key)}" value="${i + 1}" ${n.scores && n.scores[k.key] === i + 1 ? 'checked' : ''}> <span><b>${i + 1}</b> ${esc(d)}</span></label></td>`).join('')}</tr>`).join('')}</tbody></table>
      <div class="se-f"><label>Comment for the learner (what went well, what to fix)<textarea id="seVmC" rows="2" maxlength="1000">${esc(n.comment || '')}</textarea></label>
      ${remark ? `<label>Reason, if you change the score (the old score and your reason are kept)<input id="seVmR" maxlength="400"></label>` : ''}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="se-btn navy" onclick="SE.markSave('${esc(id)}',false,${spot ? 'true' : 'false'})">${spot ? 'Save (keep or change the score)' : 'Save marks'}</button>
      ${remark ? '' : `<button class="se-btn" onclick="SE.markSave('${esc(id)}',true,false)">↩️ Send back for another try</button>`}</div>`;
    overlay(h, 'seVm');
  };
  SE.markSave = async (id, back, spot) => {
    const n = (S.voiceNotes || {})[id]; const scores = {};
    rubricOf().forEach(k => { const x = document.querySelector(`input[name="seRb_${k.key}"]:checked`); if(x) scores[k.key] = Number(x.value); });
    try{
      await post('/api/spoken/voice/' + enc(id) + '/mark', { scores: back && !Object.keys(scores).length ? undefined : scores, comment: $('seVmC').value, reason: ($('seVmR') || {}).value || '', returnForRetry: back, spot });
      closeOv('seVm'); toast(back ? 'Sent back with your comment.' : 'Saved.');
      if($('seLearner') && S.detail) refreshAfterVoice(S.detail.learner.key); else paint();
    }catch(e){ toast(e.message); }
  };
  SE.delVoice = (id, key) => {
    overlay(`<h3>🗑️ ${esc(id ? 'Delete this recording' : 'Delete all recordings of this learner')}</h3><p class="se-hint">The sound is deleted for good. The scores and comments stay, and the deletion is logged.</p>
      <div class="se-f"><label>Reason (for example: the parent asked)<input id="seDelR" maxlength="400"></label></div>
      <button class="se-btn navy" onclick="SE.delVoiceGo('${esc(id)}','${esc(key)}')">Delete</button>`, 'seDel');
  };
  SE.delVoiceGo = async (id, key) => {
    const reason = $('seDelR').value;
    try{ const r = await post(id ? '/api/spoken/voice/' + enc(id) + '/delete' : '/api/spoken/learner/' + enc(key) + '/voice/delete', { reason }); closeOv('seDel'); toast(id ? 'Recording deleted.' : (r.deleted || 0) + ' recording(s) deleted.'); refreshAfterVoice(key); }
    catch(e){ toast(e.message); }
  };
  const VACT = { listen: '▶ Listened', recorded: '🎙️ Recorded', marked: '✔ Marked', remarked: '✏️ Score changed', returned: '↩️ Sent back', spotcheck: '🔎 Spot-check', deleted: '🗑️ Deleted', expired: '🗑️ Deleted (time limit)', consent: '✅ Consent given', withdraw: '⛔ Consent withdrawn' };
  SE.voiceLog = async (key) => {
    let d; try{ d = await get('/api/spoken/voice-log/' + enc(key)); }catch(e){ toast(e.message); return; }
    overlay(`<h3>📜 ${esc(tt('Voice-note log', 'వాయిస్ నోట్ లాగ్'))}</h3><p class="se-hint">${esc(tt('Every listen, mark, deletion and consent change, newest first.', 'ప్రతి వినడం, మార్కు, తొలగింపు, అనుమతి మార్పు.'))}</p>
      ${d.log.length ? `<table class="se-table"><thead><tr><th>When</th><th>What</th><th>Who</th><th></th></tr></thead><tbody>${d.log.map(x => `<tr><td>${esc(dmy(x.at.slice(0, 10)))} ${esc(x.at.slice(11, 16))}</td><td>${esc(VACT[x.action] || x.action)}</td><td>${esc(x.by)} <small>(${esc(x.role)})</small></td><td><small>${esc(x.detail)}</small></td></tr>`).join('')}</tbody></table>` : `<p class="se-hint">${esc(t('empty'))}</p>`}`, 'seVLog');
  };

  /* the marking tab */
  async function paintVoice(){
    const body = $('seBody'); const spot = !!S.voiceSpot && caps().seeAll;
    const d = await get('/api/spoken/voice/queue' + (spot ? '?spot=1' : ''));
    S.voiceNotes = Object.assign(S.voiceNotes || {}, Object.fromEntries(d.rows.map(n => [n.id, n])));
    let h = caps().seeAll ? `<div class="se-card"><button class="se-btn ${spot ? '' : 'pri'}" onclick="SE.voiceSpot(false)">Waiting for marks</button> <button class="se-btn ${spot ? 'pri' : ''}" onclick="SE.voiceSpot(true)">🔎 Monthly spot-check</button></div>` : '';
    h += spot ? `<p class="se-hint">Listen again to a few notes marked by others this month and check the marks are fair. ${d.spotLeft} left this month (Settings → Voice notes).</p>`
      : `<p class="se-hint">Oldest first. Listen, then give 1 to 4 on each skill. The rubric words show beside every score.</p>`;
    h += d.rows.length ? `<div class="se-card">${d.rows.map(n => `<div class="se-step"><div><b>${esc(n.learner.name)}</b> ${n.learner.className ? `<span class="se-tag">${esc(n.learner.className + ' ' + n.learner.section)}</span>` : `<span class="se-tag">${esc(n.learner.track === 'teacher' ? 'Teacher' : '')}</span>`}
        <small>${n.part ? `<b>${n.part === 'read' ? '📖 ' + esc(pnm('read')) : '🗣️ ' + esc(pnm('speak'))}</b> · ` : ''}${esc(dmy(n.at.slice(0, 10)))} · ${n.seconds} s · ${esc(String(n.prompt).slice(0, 140))}${spot ? ` · marked ${n.avg} / 4 by ${esc(n.markedBy)}` : ''}${n.retryOf ? ' · second try' : ''}</small></div>
        <button class="se-btn pri" onclick="SE.markVoice('${esc(n.id)}',${spot ? 'true' : 'false'})">${spot ? 'Check' : 'Mark'}</button></div>`).join('')}</div>`
      : `<div class="se-note">${esc(spot ? 'Nothing to spot-check right now.' : 'No recordings are waiting. Well done!')}</div>`;
    if(!spot && window.SEM && S.cfg.settings.fourParts) h += await SEM.writingQueue();
    body.innerHTML = h;
  }
  SE.voiceSpot = on => { S.voiceSpot = !!on; paint(); };

  /* the rubric editor in Settings */
  function rubricEditor(canSet){
    return `<table class="se-table"><thead><tr><th>Skill</th><th>1</th><th>2</th><th>3</th><th>4</th></tr></thead><tbody>${rubricOf().concat(canSet && rubricOf().length < 6 ? [{ key: '', en: '', levels: ['', '', '', ''] }] : []).map((k, r) => `<tr class="seRbRow" data-key="${esc(k.key)}">
      <td><input class="seRbEn" maxlength="40" value="${esc(k.en)}" placeholder="${k.en ? '' : 'Add a skill'}" style="width:110px" ${canSet ? '' : 'disabled'}></td>${k.levels.map(d => `<td><input class="seRbL" maxlength="120" value="${esc(d)}" ${canSet ? '' : 'disabled'}></td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="se-hint">2 to 6 skills, each with four short descriptions (1 = lowest, 4 = best). Clear a skill's name to remove it. CBSE alignment is the Principal's decision.</p>`;
  }
  function readRubric(){
    return Array.from(document.querySelectorAll('.seRbRow')).map(tr => ({ key: tr.dataset.key, en: tr.querySelector('.seRbEn').value.trim(), te: ((rubricOf().find(k => k.key === tr.dataset.key) || {}).te) || '', levels: Array.from(tr.querySelectorAll('.seRbL')).map(x => x.value.trim()) })).filter(k => k.en);
  }

  /* ======================= Phase 3: one-page parent report, admissions page ======================= */
  const schoolName = () => { try{ return (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) || ''; }catch(e){ return ''; } };
  function printPage(title, inner){
    const w = window.open('', '_blank'); if(!w){ toast('Please allow pop-ups to print.'); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      body{font-family:system-ui,'Noto Sans Telugu','Nirmala UI',Arial,sans-serif;color:#1a1530;margin:22px;font-size:14px;line-height:1.45}
      h1{font-size:1.35rem;margin:0}h2{font-size:1.05rem;margin:16px 0 6px;border-bottom:2px solid #e7e3f3;padding-bottom:3px}.te{color:#5b5470;font-size:.92em}
      .kp{display:flex;gap:10px;flex-wrap:wrap}.kp div{border:1px solid #ddd6ee;border-radius:10px;padding:8px 12px;min-width:120px}.kp b{display:block;font-size:1.2rem}
      table{border-collapse:collapse;width:100%}td,th{border:1px solid #e3def0;padding:5px 7px;text-align:left;font-size:.9em}.hint{color:#6b6480;font-size:.85em}
      .bar{height:8px;background:#eee;border-radius:4px;overflow:hidden;width:140px;display:inline-block;vertical-align:middle}.bar i{display:block;height:100%;background:#188f86}
      @media print{body{margin:10mm}}</style></head><body>${inner}<p class="hint" style="margin-top:18px">${esc(schoolName())} · ${esc(dmy(todayIso()))} · Spoken English</p></body></html>`);
    w.document.close(); setTimeout(() => { try{ w.focus(); w.print(); }catch(e){} }, 400);
  }
  /** One printable page per child: level and what it means, growth, units and points, last three voice notes, badges, next goal. */
  SE.report = (key) => {
    const st = (S.detail && S.detail.learner.key === key) ? S.detail : (S.learners.find(x => x.learner.key === key) || null);
    if(!st){ toast('Open the learner first.'); return; }
    const L = st.learner, tg = st.targets, cd = (S.cfg.canDo || {})[L.level] || null, student = L.kind === 'S';
    const recent = st.attempts.filter(a => a.kind === 'lesson').slice(0, 5);
    const recentAvg = recent.length ? Math.round(recent.reduce((s, a) => s + (a.overridePct == null ? a.pct : a.overridePct), 0) / recent.length) : null;
    const notes = ((st.voice && st.voice.notes) || []).filter(n => n.status === 'marked').slice(0, 3);
    const next = st.path && st.path[0] ? st.path[0].title : '';
    const lu = st.levelUp;
    const missing = lu ? [lu.unitsOk ? '' : 'finish more units (' + lu.unitsPct + '% of 80%)', lu.avgOk ? '' : 'raise the average to 75% (now ' + lu.avg + '%)', lu.voice && !lu.voice.ok ? 'voice notes averaging ' + lu.voice.min + ' of 4 (now ' + lu.voice.n + ' marked, average ' + lu.voice.avg + ')' : ''].filter(Boolean) : [];
    const h = `<h1>${esc(L.name)}</h1><div class="hint">${L.className ? esc(L.className + ' ' + L.section) + ' · ' : ''}${esc(tg ? S.cfg.settings.termLabel : '')}</div>
      <h2>Level · స్థాయి</h2><p><b style="font-size:1.15rem">${esc(S.cfg.levelNames[L.level])}</b> (${esc(L.cefr)}) ${L.confirmed ? '· confirmed by the teacher' : '· waiting for the teacher to confirm'}</p>
      ${cd && student ? `<p><b>At this level your child:</b> ${esc(cd.en)}<br><span class="te">${esc(cd.te)}</span></p>` : ''}
      <h2>This term · ఈ టర్మ్</h2><div class="kp"><div><b>${tg.unitsDone} / ${tg.unitsPerTerm}</b>units done</div><div><b>${tg.termPoints} / ${tg.termPointsTarget}</b>points</div><div><b>${tg.lessonsThisWeek} / ${tg.lessonsPerWeek}</b>lessons this week</div><div><b>${st.streak}</b>weeks in a row</div></div>
      <h2>Growth · ప్రగతి</h2><p>${L.placement ? `Placement test: <b>${L.placement.pct}%</b> → last ${recent.length} lessons: <b>${recentAvg == null ? '—' : recentAvg + '%'}</b>` : 'No placement test yet.'}</p>
      <table><tbody>${st.skills.filter(s => s.total).map(s => `<tr><td>${esc(s.en)} <span class="te">${esc(s.te)}</span></td><td><span class="bar"><i style="width:${s.pct || 0}%"></i></span> ${s.pct}%</td></tr>`).join('') || '<tr><td class="hint">Skills show after the first lessons.</td></tr>'}</tbody></table>
      <h2>Voice notes · వాయిస్ నోట్స్</h2>${notes.length ? `<table><thead><tr><th>Date</th><th>Average (of 4)</th><th>Teacher's comment</th></tr></thead><tbody>${notes.map(n => `<tr><td>${esc(dmy(n.at.slice(0, 10)))}</td><td><b>${n.avg}</b></td><td>${esc(n.comment || '')}</td></tr>`).join('')}</tbody></table>`
        : `<p class="hint">${st.voice && st.voice.needsConsent && !(st.voice.consent && st.voice.consent.given) ? 'Voice notes start after a parent gives consent.' : 'No marked voice notes yet.'}</p>`}
      ${st.badges.length ? `<h2>Badges · బ్యాడ్జీలు</h2><p>${st.badges.map(b => esc(b.en)).join(' · ')}</p>` : ''}
      <h2>Next goal · తదుపరి లక్ష్యం</h2><p>${next ? 'Next lesson: <b>' + esc(next) + '</b>. ' : ''}${lu && lu.ready ? 'Ready for the teacher to confirm the next level.' : missing.length ? 'To move up a level: ' + esc(missing.join('; ')) + '.' : ''}</p>
      ${student ? `<p class="hint">Please see that your child does a short lesson most days. You do not need to teach English: the lessons explain, read aloud and mark themselves.</p>` : ''}`;
    printPage('Spoken English report: ' + L.name, h);
  };

  /** School figures for visiting parents. Used on the School tab and inside Admissions & Retention. */
  window.seAdmissionsCard = async function(host){
    if(!host || (typeof isAddonOn === 'function' && !isAddonOn('spoken'))) return;
    let d; try{ d = await get('/api/spoken/admissions-report'); }catch(e){ return; }
    css(); S.adm = d;
    const pct = (p, n) => p == null ? String(n) : p + '%';
    const box = document.createElement('div'); box.className = 'se-card se-wrap'; box.id = 'seAdmCard'; const old = $('seAdmCard'); if(old) old.remove();
    box.innerHTML = `<h4>🗣️ Spoken English: figures for visiting parents</h4>
      ${d.ready ? '' : `<div class="se-note">${esc(d.note)}</div>`}
      <div class="se-kpis">${kpi(d.placed, 'Children placed on a level')}${kpi(pct(d.practisingPct, d.practising), d.practisingPct == null ? 'Children practising' : 'Of children practising')}${kpi(d.lessons, 'Lessons completed')}
        ${kpi(pct(d.movedUpPct, d.movedUp), 'Moved up a level this year', '', 'good')}${kpi(d.voiceMarked, 'Voice notes marked')}${kpi(d.teachers.practising + ' / ' + d.teachers.taking, 'Teachers practising')}</div>
      <p class="se-hint">Counted from ${esc(dmy(d.yearStart))}. Percentages show only when at least ${d.minN} children are counted, so a small number is never made to look big. ${d.ready ? esc(d.note) : ''}</p>
      <button class="se-btn pri" onclick="SE.admPrint()">🖨 Page for visiting parents</button>`;
    host.appendChild(box);
  };
  SE.admPrint = async () => {
    const d = S.adm; if(!d) return;
    let sample = []; try{ const cs = await courses(); const co = cs.find(c => c.key === 'S-L1') || cs[0]; sample = co ? co.units.slice(0, 4).map(u => u.title + ': ' + u.lessons.map(l => l.title).slice(0, 3).join(', ')) : []; }catch(e){}
    const lv = ['F', 'L1', 'L2', 'L3'];
    const h = `<h1>Spoken English at ${esc(schoolName() || 'our school')}</h1><p>Every child learns to speak English step by step, with short daily lessons, a teacher who listens to their voice, and a clear level they can see.</p>
      <h2>The four levels · నాలుగు స్థాయిలు</h2><table><thead><tr><th>Level</th><th>What your child can do</th></tr></thead><tbody>${lv.map(k => `<tr><td><b>${esc(d.levelNames[k])}</b><br><span class="hint">${esc(d.cefr[k])} on the international (CEFR) scale</span></td><td>${esc(d.canDo[k].en)}<br><span class="te">${esc(d.canDo[k].te)}</span></td></tr>`).join('')}</tbody></table>
      <h2>How it works</h2><ul><li>A short placement test finds each child's level in nine skills, so they study only what they still need.</li><li>Lessons of about 20 minutes: listen, read, practise and speak. Every answer is marked at once, with the reason.</li>
        <li>Once a week the child records a short voice note. The English teacher listens and marks it on a clear rubric (with parent consent).</li><li>Parents get a one-page report with the level, growth and the next goal.</li><li>Teachers take their own spoken-English course first.</li></ul>
      ${sample.length ? `<h2>Sample lessons (${esc(S.cfg.levelNames.L1)})</h2><ul>${sample.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${d.ready ? `<h2>Our results so far</h2><div class="kp"><div><b>${d.placed}</b>children placed on a level</div><div><b>${d.lessons}</b>lessons completed</div><div><b>${d.movedUpPct == null ? d.movedUp : d.movedUpPct + '%'}</b>moved up a level this year</div><div><b>${d.teachers.practising}</b>teachers practising</div></div><p class="hint">${esc(d.note)}</p>` : ''}`;
    printPage('Spoken English at our school', h);
  };

  /* ======================= hooks into the rest of the ERP ======================= */
  window.initSpokenView = function(){ S.classes = null; S.courses = null; init(); };
  /* Roles & Permissions page: the same matrix, so the Admin finds it where every other permission lives */
  function rolesCard(){
    const host = $('rolesPermissionsBody'); if(!host || $('seRolesCard')) return;
    if(typeof isAddonOn === 'function' && !isAddonOn('spoken')) return;
    if(role() !== 'Admin') return;
    const card = document.createElement('div'); card.id = 'seRolesCard'; card.className = 'profile-card'; card.style.cssText = 'margin:18px 0;padding:16px 18px';
    card.innerHTML = '<h3 style="margin:0 0 6px">🗣️ Spoken English: who can do what</h3><p class="se-hint">Loading…</p>';
    host.appendChild(card);
    get('/api/spoken/settings').then(cfg => { S.cfg = cfg; css(); card.innerHTML = '<h3 style="margin:0 0 6px">🗣️ Spoken English: who can do what</h3><p class="se-hint">Students, parents, teachers, class teachers, English teachers, Principal and Admin. The "Spoken English" row in the table above still decides which roles see the module at all.</p>' + matrixHtml(true); }).catch(() => { card.remove(); });
  }
  function watchRoles(){
    const v = $('view-rolespermissions'); if(!v) return setTimeout(watchRoles, 1500);
    let tm = null;
    new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(() => { if(v.style.display !== 'none') rolesCard(); }, 300); }).observe(v, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  }
  /* Student and parent portal home: one card that opens the course */
  async function portalCard(body){
    if(!body || !['Student', 'Parent'].includes(role())) return;
    if(typeof isAddonOn === 'function' && !isAddonOn('spoken')) return;
    if(!(await checkVisible())) { const old = $('sePortal'); if(old) old.remove(); return; }
    css(); const te = (() => { try{ return localStorage.getItem('portalLang') === 'te'; }catch(e){ return false; } })();
    const old = $('sePortal'); if(old) old.remove();
    const box = document.createElement('div'); box.id = 'sePortal';
    box.innerHTML = `<div class="se-banner"><div><b>🗣️ ${esc(te ? W.te.title : W.en.title)}</b><div class="se-hint" style="margin:2px 0 0">${esc(te ? 'రోజూ కొద్దిసేపు వినండి, చదవండి, మాట్లాడండి.' : 'A little listening, reading and speaking every day.')}</div></div><button class="btn btn-primary" onclick="switchView('spoken')">${esc(te ? 'తెరవండి' : 'Open')}</button></div>`;
    body.insertBefore(box, body.firstChild);
  }
  function wrapPortal(){
    if(typeof window.renderMyProfileBody !== 'function' || window.renderMyProfileBody.__se) return;
    const o = window.renderMyProfileBody;
    window.renderMyProfileBody = async function(){ const r = await o.apply(this, arguments); try{ await portalCard($('myProfileBody')); }catch(e){} return r; };
    window.renderMyProfileBody.__se = true;
  }
  /* Visibility: until the school opens a course, only Admin, Principal and content editors see Spoken English at all
     (no menu item, no teacher tile, no student card). Hidden by default for everyone else until the server says it is open. */
  let visKey = '', visible = false, visAsk = null;
  window.seVisible = function(){ const r = role(); return r === 'Admin' || r === 'Principal' || (visKey === visibleKey() && visible); };
  function visibleKey(){ const u = me(); return u ? (u.id || u.username || '') + '|' + u.role : ''; }
  async function checkVisible(){
    const k = visibleKey(); if(!k) return false;
    const r = role(); if(r === 'Admin' || r === 'Principal') return true;
    if(visKey === k) return visible;
    if(!visAsk) visAsk = get('/api/spoken/settings').then(d => !!(d && !d.hidden)).catch(() => false).then(v => { visKey = k; visible = v; visAsk = null; return v; });
    return visAsk;
  }
  async function applyVisible(){
    const k = visibleKey(); if(!k || k === visKey) return;
    const was = window.seVisible(); const now = await checkVisible();
    const b = $('navSpoken');
    if(b && !now && !['Admin', 'Principal'].includes(role())) b.style.display = 'none';
    if(b && now && b.style.display === 'none'){ try{ const allowed = getRoleViews(role()) || []; if(allowed.includes('spoken_english') && (typeof isAddonOn !== 'function' || isAddonOn('spoken'))) b.style.display = 'flex'; }catch(e){} }
    if(was !== now && typeof window.tpRepaint === 'function') try{ window.tpRepaint(); }catch(e){}
  }
  setInterval(applyVisible, 1500);
  window.seRecheckVisible = () => { visKey = ''; return applyVisible(); };
  /* helpers for the pictures-and-parts screen file (96-spoken-english-media.js) */
  SE._h = { get, post, esc, toast, tt, t, overlay, closeOv, speak, sayBtns, repaint: () => paint(), get S(){ return S; }, get P(){ return P; } };
  wrapPortal(); watchRoles();
  window.addEventListener('load', () => { wrapPortal(); });
})();
