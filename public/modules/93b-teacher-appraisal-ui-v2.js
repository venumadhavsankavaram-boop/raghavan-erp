/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Teacher Appraisal - screens (add-on; only sent to schools that have it).
   - Admin / Principal (and any role given "see every teacher"): Staff -> Reports, section "Teacher Profiles & Growth":
       Profiles (with the optional ranked list), Class visits, Student feedback, Training & plans, Settings.
   - A teacher: the "My Growth" tile on My Day opens their own profile (visits about them, their feedback, training, plan).
   - A student / parent login: a card on the portal home when the school has opened feedback.
   Every rule (who sees what, anonymity, locked forms) is enforced by the server in addons/teacher-appraisal.js; this file only draws.
   ========================================================================== */
(function(){
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = id => document.getElementById(id);
  const toast = m => { try{ showToast(m); }catch(e){ console.log(m); } };
  const api = async (url, opt) => {
    const r = await fetch(url, Object.assign({ credentials: 'include', headers: { 'Content-Type': 'application/json' } }, opt || {}));
    let d = null; try{ d = await r.json(); }catch(e){}
    if(!r.ok) throw new Error((d && d.error) || 'Something went wrong.');
    return d;
  };
  const get = u => api(u);
  const post = (u, b) => api(u, { method: 'POST', body: JSON.stringify(b || {}) });
  const put = (u, b) => api(u, { method: 'PUT', body: JSON.stringify(b || {}) });
  const C = () => window.AppraisalCalc;
  /* The signed-in person is the page's global `currentUser` (a plain global, not always a property of window), so read it safely. */
  const me0 = () => { try { return (typeof currentUser !== 'undefined' && currentUser) || window.currentUser || null; } catch (e) { return window.currentUser || null; } };
  const role = () => (me0() && me0().role) || '';
  const isMgr = () => ['Admin', 'Principal'].indexOf(role()) >= 0;
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const dmy = s => /^\d{4}-\d{2}-\d{2}/.test(s || '') ? s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4) : (s || '');
  const staffs = () => (typeof staffList !== 'undefined' && Array.isArray(staffList)) ? staffList : [];
  const nameOf = s => s ? (((s.firstName || '') + ' ' + (s.lastName || '')).trim() || '(no name)') : '(unknown)';
  const myStaff = () => staffs().find(s => s.linkedUserId === (me0() || {}).id) || null;

  let S = { loaded: false, settings: null, people: {}, ranking: false, tab: 'profiles', questions: [], rubric: [], answerWords: {}, ratingWords: {}, rows: new Map(), growth: new Map(), ids: [], visitsOf: {}, trainingOf: {} };

  /* ---------- look ---------- */
  function css(){
    if($('tgaCss')) return;
    const s = document.createElement('style'); s.id = 'tgaCss';
    s.textContent = `
      .tga-wrap{margin:8px 0 28px}
      .tga-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}
      .tga-tab{border:1px solid var(--border);background:#fff;border-radius:999px;padding:7px 14px;font-size:.82rem;font-weight:600;cursor:pointer}
      .tga-tab.on{background:var(--navy);color:#fff;border-color:var(--navy)}
      .tga-card{background:#fff;border:1px solid var(--border);border-radius:14px;padding:14px 16px;margin-bottom:12px}
      .tga-card h4{margin:0 0 6px}
      .tga-hint{font-size:.78rem;color:var(--ink-soft);margin:4px 0 10px;line-height:1.45}
      .tga-table{width:100%;border-collapse:collapse;font-size:.84rem}
      .tga-table th{text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-soft);padding:8px 10px;border-bottom:2px solid var(--border);white-space:nowrap}
      .tga-table td{padding:9px 10px;border-bottom:1px solid var(--border);vertical-align:middle}
      .tga-table tr.clk{cursor:pointer} .tga-table tr.clk:hover{background:rgba(47,111,237,.06)}
      .tga-pill{display:inline-block;border-radius:999px;padding:2px 10px;font-size:.72rem;font-weight:700;color:#fff;white-space:nowrap}
      .tga-bar{height:8px;border-radius:6px;background:#eef1f6;overflow:hidden;min-width:70px}
      .tga-bar i{display:block;height:100%;border-radius:6px}
      .tga-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin:10px 0}
      .tga-part{border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:#fafbff}
      .tga-part b{font-size:1.35rem;display:block}
      .tga-part small{color:var(--ink-soft);font-size:.72rem;display:block;margin-top:2px;line-height:1.35}
      .tga-ov{position:fixed;inset:0;background:rgba(22,16,51,.55);z-index:70;display:flex;align-items:flex-start;justify-content:center;padding:20px;overflow:auto}
      .tga-box{background:#fff;border-radius:18px;width:100%;max-width:760px;padding:22px 24px;position:relative;margin:auto}
      .tga-x{position:absolute;top:12px;right:16px;border:0;background:none;font-size:1.5rem;cursor:pointer;color:var(--ink-soft)}
      .tga-rate{display:flex;gap:6px;flex-wrap:wrap}
      .tga-rate label{border:1.5px solid var(--border);border-radius:9px;padding:6px 10px;font-size:.8rem;cursor:pointer;display:flex;gap:6px;align-items:center}
      .tga-rate input:checked + span{font-weight:800}
      .tga-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      @media(max-width:640px){.tga-row{grid-template-columns:1fr}.tga-box{padding:18px 14px}}
      .tga-q{padding:10px 0;border-bottom:1px solid var(--border)}
      .tga-q p{margin:0 0 8px;font-weight:600;font-size:.9rem}
      .tga-ans{display:flex;gap:6px;flex-wrap:wrap}
      .tga-ans button{flex:1;min-width:70px;border:1.5px solid var(--border);background:#fff;border-radius:10px;padding:9px 6px;font-size:.82rem;cursor:pointer}
      .tga-ans button.on{background:var(--teal);color:#fff;border-color:var(--teal);font-weight:700}
      .tga-note{border-left:4px solid var(--gold);background:#fffaf0;padding:8px 12px;border-radius:8px;font-size:.8rem;margin:8px 0}
      .tga-banner{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:linear-gradient(120deg,#e9f7f4,#eef2ff);border:1px solid #cfe3df;border-radius:14px;padding:12px 16px;margin-bottom:12px}
    `;
    document.head.appendChild(s);
  }
  function overlay(html, id){
    css(); closeOverlay(id || 'apOv');
    const o = document.createElement('div'); o.className = 'tga-ov'; o.id = id || 'apOv';
    o.innerHTML = `<div class="tga-box"><button class="tga-x" onclick="AP.close('${id || 'apOv'}')" aria-label="Close">&times;</button>${html}</div>`;
    o.addEventListener('mousedown', e => { if(e.target === o) closeOverlay(o.id); });
    document.body.appendChild(o); return o;
  }
  function closeOverlay(id){ const o = $(id || 'apOv'); if(o) o.remove(); }
  const bandPill = b => b ? `<span class="tga-pill" style="background:${b.tone}">${esc(b.label)}</span>` : '<span class="tga-pill" style="background:#9aa3b2">Not enough data</span>';
  const bar = (v, tone) => v == null ? '<span style="color:var(--ink-soft)">—</span>' : `<div style="display:flex;align-items:center;gap:8px"><div class="tga-bar" style="flex:1"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${tone || 'var(--teal)'}"></i></div><b style="font-size:.8rem;min-width:30px">${Math.round(v)}</b></div>`;

  /* ---------- data ---------- */
  async function ensureMarks(){
    const L = [];
    if(typeof loadExamResultsData === 'function') L.push(['examResults', loadExamResultsData]);
    if(typeof loadStaffAttendance === 'function') L.push(['staffAttendanceRecords', loadStaffAttendance]);
    await Promise.all(L.map(([k, f]) => (typeof ensureDataLoaded === 'function' ? ensureDataLoaded(k, f) : Promise.resolve()).catch(() => null)));
  }
  async function load(){
    css();
    const [cfg, sum] = await Promise.all([get('/api/appraisal/settings'), get('/api/appraisal/summary')]);
    S.settings = sum.settings || cfg.settings; S.people = sum.people || {}; S.ranking = !!sum.ranking; S.year = sum.year || { start: '', label: '' };
    S.questions = cfg.questions || []; S.rubric = cfg.rubric || []; S.answerWords = cfg.answerWords || {}; S.ratingWords = cfg.ratingWords || {};
    await ensureMarks();
    /* Spoken English (its own add-on): an add-only part for teachers who take that course; nothing for anyone else */
    S.spoken = { on: false, people: {} };
    if(typeof isAddonOn === 'function' && isAddonOn('spoken')){ try{ S.spoken = await get('/api/spoken/growth-link'); }catch(e){} }
    S.rows = new Map(); S.growth = new Map();
    try{ (teacherPerformanceDashboardRows('', {}) || []).forEach(r => S.rows.set(r.teacherId, r)); }catch(e){}
    try{ S.growth = window.teacherGrowthRows ? window.teacherGrowthRows({}) : new Map(); }catch(e){}
    const ids = new Set(Object.keys(S.people));
    S.rows.forEach((_, id) => ids.add(id));
    if(isMgr()) staffs().forEach(st => { if(!/^(inactive|left|resigned|terminated|relieved)/i.test(st.status || '')) ids.add(st.id); });
    S.ids = Array.from(ids).filter(id => staffs().some(st => st.id === id) && groupFor(id) !== 'excluded');
    if(isMgr()) S.ids = S.ids.filter(id => { const st = staffs().find(x => x.id === id); return !/^(inactive|left|resigned|terminated|relieved)/i.test((st && st.status) || ''); });
    S.remote = {};
    if(!isMgr()){ for(const id of S.ids){ try{ const r = await post('/api/appraisal/compose', { parts: Object.fromEntries(Object.entries(profileOf(id).parts).map(([k, v]) => [k, v && v.score != null ? { score: v.score } : null])) }); S.remote[id] = r.composite; }catch(e){} } }
    S.loaded = true;
  }
  /* which group of staff someone belongs to decides which factors and weights apply (teaching / specialist / support / not appraised) */
  const GROUP_NAME = { teaching: 'Teaching staff', specialist: 'Specialist staff (PET, librarian ...)', support: 'Support staff (office, drivers ...)', excluded: 'Not appraised' };
  const weightsOf = g => (g && g !== 'teaching' && S.settings.groupWeights && S.settings.groupWeights[g]) || S.settings.weights;
  const groupFor = id => {
    const p = S.people[id]; if(p && p.group) return p.group;
    const st = staffs().find(x => x.id === id);
    return C().groupOf(st && st.designation, S.settings.staffGroups && S.settings.staffGroups[id], S.settings);
  };
  /* one profile = server figures + marks figures -> four parts -> composite */
  function profileOf(id){
    const calc = C(), set = S.settings, p = S.people[id] || {}, row = S.rows.get(id) || null, g = S.growth.get(id) || null;
    const results = calc.resultsPart(row, g);
    const visitsAvg = p.visits && p.visits.avg != null ? p.visits.avg : null;
    const visits = { score: calc.fromFour(visitsAvg), avg: visitsAvg, n: p.visits ? p.visits.visits : 0, observers: p.visits ? p.visits.observers : 0, second: !!(p.visits && p.visits.needsSecondObserver) };
    const sv = p.survey || null;
    const survey = { score: sv && !sv.hidden ? calc.fromFour(sv.avg) : null, avg: sv && !sv.hidden ? sv.avg : null, n: sv ? sv.n : 0, hidden: !!(sv && sv.hidden), need: sv ? sv.need : 0, perQ: sv && sv.perQ };
    const d = p.duty || {};
    const grp = groupFor(id);
    const record = calc.recordPart(row, p.trainingHours || 0, set.trainingTarget || 50, { noAttendance: !!(set.punch || set.leaves) });
    const se = S.spoken && S.spoken.on && S.spoken.people ? S.spoken.people[id] || null : null;
    const parts = { results, visits, survey, record, learning: d.learning || null, homework: d.homework || null, punch: d.punch || null, marks: d.marks || null, leaves: d.leaves || null, rating: d.rating || null, spoken: se ? { score: se.score } : null };
    /* only the Admin/Principal hold the weights; a teacher's score is put together on the server and arrives without them */
    const comp = (!isMgr() && S.remote && S.remote[id]) ? S.remote[id] : (isMgr() ? calc.composite(parts, weightsOf(grp), { rating: set.rating, visits: set.visits, survey: set.survey, record: set.record, learning: set.learning, homework: set.homework, punch: set.punch, marks: set.marks, leaves: set.leaves, spoken: set.spoken }) : { score: null, band: null, used: [], left: [], of: 0, basis: 'Working out the score…' });
    return { id, group: grp, row, growth: g, results, visits, survey, record, duty: d, parts, comp, spoken: se, plan: p.plan || null, hours: p.trainingHours || 0 };
  }
  const staffName = id => nameOf(staffs().find(s => s.id === id));

  /* ---------- profile ---------- */
  function partCard(label, score, lines){
    return `<div class="tga-part"><small style="text-transform:uppercase;letter-spacing:.04em;font-weight:700">${esc(label)}</small><b>${score == null ? '—' : Math.round(score) + '<span style="font-size:.8rem;font-weight:600"> / 100</span>'}</b>${bar(score)}<small>${lines.join('<br>')}</small></div>`;
  }
  function visitsBlock(list, own){
    if(!list) return '<p class="tga-hint">Loading…</p>';
    if(!list.length) return '<p class="tga-hint">No class visits recorded yet.</p>';
    return list.map(v => `<div class="tga-card" style="${v.voided ? 'opacity:.6' : ''}">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${dmy(v.date)} · ${esc(v.className)} ${esc(v.section)} ${esc(v.subject)}</b>
      <span>${v.voided ? '<span class="tga-pill" style="background:#9aa3b2">Cancelled</span>' : `<span class="tga-pill" style="background:${C().band(C().fromFour(v.score)).tone}">${v.score} / 4</span>`}</span></div>
      <div class="tga-hint">Observed by ${esc(v.observer)} (${esc(v.observerRole)}) · ${esc(v.term || '')}</div>
      ${v.voided ? `<div class="tga-note">Cancelled: ${esc(v.voidReason)}</div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:4px 14px;font-size:.8rem;margin:6px 0">${S.rubric.map(r => `<div>${esc(r.label)}: <b>${v.ratings[r.key]}</b> <span style="color:var(--ink-soft)">${esc(S.ratingWords[v.ratings[r.key]] || '')}</span></div>`).join('')}</div>
      <div style="font-size:.84rem"><b>Went well:</b> ${esc(v.strengths)}</div><div style="font-size:.84rem"><b>To improve:</b> ${esc(v.improve)}</div>
      ${v.reply ? `<div class="tga-note"><b>Teacher's reply:</b> ${esc(v.reply)}</div>` : (own && !v.voided ? `<div style="margin-top:8px"><textarea id="apReply_${v.id}" rows="2" maxlength="600" placeholder="Your reply (you can reply once)" style="width:100%"></textarea><button class="btn btn-ghost btn-sm" onclick="AP.reply('${v.id}')">Send reply</button></div>` : '')}
      ${isMgr() && !v.voided ? `<div style="margin-top:6px"><button class="btn-edit-text" onclick="AP.voidVisit('${v.id}')">Cancel this form…</button></div>` : ''}
    </div>`).join('');
  }
  /* a daily-duty factor: the score, what it rests on, and the records behind it (every figure opens its records) */
  function dutyCard(key, part, set){
    if(!set[key]) return '';
    const label = C().LABELS[key];
    if(!part) return partCard(label, null, [key === 'rating' ? 'No monthly rating yet' : 'No records could be read for this yet']);
    const rows = part.rows || [];
    const more = rows.length ? `<details style="margin-top:4px"><summary style="cursor:pointer;font-weight:700">See the records (${rows.length}${rows.length >= 40 ? '+' : ''})</summary><div style="max-height:170px;overflow:auto;margin-top:4px">${rows.map(r => `<div>${dmy(r.date)} — ${esc(r.what)}</div>`).join('')}</div></details>` : '';
    return partCard(label, part.score, [esc(part.note || ''), more].filter(Boolean));
  }
  function profileHtml(id, own){
    const P = profileOf(id), c = P.comp, set = S.settings;
    const growthWords = window.TeacherGrowthCalc ? window.TeacherGrowthCalc.words(P.growth) : '';
    const st = staffs().find(s => s.id === id);
    const showK = k => P.group === 'teaching' || c.used.some(u => u.key === k) || c.left.some(l => l.key === k);
    const setK = Object.assign({}, set); ['learning', 'homework', 'punch', 'marks', 'leaves', 'rating'].forEach(k => { if(!showK(k)) setK[k] = false; });
    const weightLine = c.used.map(u => `${esc(u.label)} ${u.share}%`).join(' · ');
    return `<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;padding-right:28px"><h2 style="margin:0">${esc(nameOf(st))}</h2><button class="btn btn-ghost btn-sm" onclick="AP.print()">🖨 Print</button></div><div class="tga-hint">${esc((st && st.designation) || '')}${P.group && P.group !== 'teaching' ? ' · ' + esc(GROUP_NAME[P.group]) : ''}${st && st.department ? ' · ' + esc(st.department) : ''}</div>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:6px 0">${bandPill(c.band)}<b style="font-size:1.6rem">${c.score == null ? '—' : Math.round(c.score)}</b><span class="tga-hint" style="margin:0">${esc(c.basis)}${c.left.length ? ' · not yet measured: ' + esc(c.left.map(l => l.label.toLowerCase()).join(', ')) : ''}</span></div>
      <div class="tga-hint" style="margin:0 0 6px">Counting visits, feedback and training of the school year <b>${esc(S.year.label)}</b> (from ${dmy(S.year.start)}).</div>
      <div class="tga-note">This profile is for support and growth, not for ranking people. ${c.used.length && isMgr() ? 'How the score is made: ' + weightLine + '.' : ''}</div>
      <div class="tga-parts">
        ${showK('results') ? partCard(C().LABELS.results, P.results.score, [esc(P.results.note), P.row ? `Marks average ${P.row.avgPct}% (${P.row.delta >= 0 ? '+' : ''}${P.row.delta} against the same subject elsewhere in the school)` : '', esc(growthWords)].filter(Boolean)) : ''}
        ${set.visits && showK('visits') ? partCard(C().LABELS.visits, P.visits.score, [P.visits.n ? `${P.visits.n} visit${P.visits.n > 1 ? 's' : ''} by ${P.visits.observers} observer${P.visits.observers > 1 ? 's' : ''} · average ${P.visits.avg} of 4` : 'No visits recorded yet', P.visits.second ? 'Only one observer so far: a second observer is recommended' : ''].filter(Boolean)) : ''}
        ${set.survey && showK('survey') ? partCard(C().LABELS.survey, P.survey.score, [P.survey.hidden ? `${P.survey.n} student${P.survey.n === 1 ? '' : 's'} answered. Results show after ${P.survey.need}, to keep every child anonymous.` : P.survey.n ? `${P.survey.n} students answered · average ${P.survey.avg} of 4` : 'Feedback not collected yet'].filter(Boolean)) : ''}
        ${set.record && showK('record') ? partCard(C().LABELS.record, P.record.score, [esc(P.record.note)].concat(P.record.parts.map(x => esc(x.label) + ': ' + Math.round(x.value) + '%'))) : ''}
        ${dutyCard('learning', P.duty.learning, setK)}${dutyCard('homework', P.duty.homework, setK)}${dutyCard('punch', P.duty.punch, setK)}${dutyCard('marks', P.duty.marks, setK)}${dutyCard('leaves', P.duty.leaves, setK)}${dutyCard('rating', P.duty.rating, setK)}
        ${isMgr() && P.group !== 'teaching' && set.rating ? `<div><button class="btn btn-primary btn-sm" onclick="AP.rate('${id}')">+ Rate a month</button></div>` : ''}
        ${P.spoken && set.spoken && showK('spoken') ? partCard('Spoken English', P.spoken.score, P.spoken.lines.map(x => esc(x.label) + ': ' + Math.round(x.value)).concat([
          P.spoken.lessonsDone + ' lesson' + (P.spoken.lessonsDone === 1 ? '' : 's') + ' done' + (P.spoken.voiceNotes ? ' · ' + P.spoken.voiceNotes + ' voice note' + (P.spoken.voiceNotes === 1 ? '' : 's') + ' marked' : ''),
          P.spoken.sections.length ? 'English classes: ' + esc(P.spoken.sections.join(', ')) + ' (' + P.spoken.practising + ' of ' + P.spoken.students + ' students practising)' : '',
          ].filter(Boolean))) : ''}
      </div>
      ${P.survey.perQ ? `<div class="tga-card"><h4>What students said (average of 4)</h4>${S.questions.map((q, i) => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:.82rem;padding:3px 0"><span>${esc(q.en)}</span><b>${P.survey.perQ[i]}</b></div>`).join('')}</div>` : ''}
      <div class="tga-card"><h4>Growth plan</h4>${planHtml(P, own)}</div>
      <div class="tga-card"><h4>Training (${P.hours} hours of ${set.trainingTarget || 50} a year)</h4><div id="apTrainList" class="tga-hint">Loading…</div></div>
      ${set.visits ? `<h4 style="margin:14px 0 6px">Class visits</h4><div id="apVisitList"><p class="tga-hint">Loading…</p></div>` : ''}`;
  }
  function planHtml(P, own){
    const pl = P.plan;
    if(!pl) return `<p class="tga-hint">No growth plan written yet.</p>${isMgr() ? `<button class="btn btn-ghost btn-sm" onclick="AP.planForm('${P.id}')">Write a plan</button>` : ''}`;
    return `<div style="font-size:.85rem"><div class="tga-hint">${esc(pl.year)} · written by ${esc(pl.by)} on ${dmy(String(pl.at || '').slice(0, 10))}</div>
      ${pl.strengths ? `<p><b>Strengths:</b> ${esc(pl.strengths)}</p>` : ''}<p><b>To improve:</b> ${esc(pl.focus)}</p><p><b>What will be done:</b> ${esc(pl.actions)}</p>
      ${pl.acknowledgedAt ? `<div class="tga-note">Seen and acknowledged by the teacher on ${dmy(String(pl.acknowledgedAt).slice(0, 10))}</div>` : (own ? `<button class="btn btn-primary btn-sm" onclick="AP.ack('${pl.id}')">I have read this plan</button>` : '<div class="tga-hint">Not yet acknowledged by the teacher</div>')}
      ${isMgr() ? `<div style="margin-top:6px"><button class="btn-edit-text" onclick="AP.planForm('${P.id}')">Write a new plan</button></div>` : ''}</div>`;
  }
  async function fillProfileLists(id, own){
    try{ const v = await get('/api/appraisal/visits?staffId=' + encodeURIComponent(id)); S.visitsOf[id] = v.visits; const el = $('apVisitList'); if(el) el.innerHTML = visitsBlock(v.visits, own); }catch(e){ const el = $('apVisitList'); if(el) el.innerHTML = `<p class="tga-hint">${esc(e.message)}</p>`; }
    try{
      const t = await get('/api/appraisal/training?staffId=' + encodeURIComponent(id)); const el = $('apTrainList');
      if(el) el.innerHTML = t.training.length ? t.training.map(x => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:.84rem;padding:3px 0"><span>${dmy(x.date)} · ${esc(x.title)} <small style="color:var(--ink-soft)">(entered by ${esc(x.by)})</small></span><b>${x.hours} h</b>${isMgr() ? ` <button class="btn-edit-text" onclick="AP.voidTraining('${x.id}','${id}')">Cancel</button>` : ''}</div>`).join('') : 'No training recorded yet.';
    }catch(e){}
  }
  async function openProfile(id, own){
    if(!S.loaded) await load();
    overlay(profileHtml(id, !!own), 'apOv'); fillProfileLists(id, !!own);
  }

  /* ---------- manager screen ---------- */
  function tabs(){
    const set = S.settings;
    const T = [['profiles', 'Profiles'], set.visits ? ['visits', 'Class visits'] : null, set.survey ? ['survey', 'Student feedback'] : null, ['others', 'Other staff'], ['plans', 'Training & plans'], ['settings', 'Settings']].filter(Boolean);
    return `<div class="tga-tabs">${T.map(t => `<button class="tga-tab ${S.tab === t[0] ? 'on' : ''}" onclick="AP.tab('${t[0]}')">${t[1]}</button>`).join('')}</div>`;
  }
  function profilesTab(){
    const list = S.ids.filter(id => groupFor(id) === 'teaching').map(id => ({ id, p: profileOf(id) }));
    list.forEach(x => { x.composite = x.p.comp; });
    let body;
    if(S.ranking){
      const ranked = C().rank(list), seen = new Set(ranked.map(r => r.item.id));
      const rest = list.filter(x => !seen.has(x.id));
      body = ranked.map(r => row(r.item, r.no)).join('') + rest.map(x => row(x, null)).join('');
    }else{
      body = list.sort((a, b) => staffName(a.id).localeCompare(staffName(b.id))).map(x => row(x, null)).join('');
    }
    function row(x, no){
      const p = x.p;
      return `<tr class="clk" onclick="AP.open('${x.id}')">${S.ranking ? `<td>${no == null ? '—' : '#' + no}</td>` : ''}<td><b>${esc(staffName(x.id))}</b></td><td>${bandPill(p.comp.band)}</td><td style="min-width:110px">${bar(p.comp.score)}</td>
        <td>${bar(p.results.score)}</td><td>${S.settings.visits ? bar(p.visits.score) : '—'}</td><td>${S.settings.survey ? (p.survey.hidden ? `<span class="tga-hint">${p.survey.n} answered</span>` : bar(p.survey.score)) : '—'}</td><td>${S.settings.record ? bar(p.record.score) : '—'}</td><td class="tga-hint" style="white-space:nowrap">${p.comp.used.length} of ${p.comp.of} measures</td></tr>`;
    }
    return `<div class="tga-card"><h4>Teacher profiles</h4>
      <p class="tga-hint">Open a teacher to see every figure and the records behind it. ${S.ranking ? 'The ranked order is visible to Admin and Principal only. A teacher with fewer than two measures is listed but not numbered.' : 'Ranking is switched off (Settings). Teachers are listed by name.'}</p>
      <div style="overflow-x:auto"><table class="tga-table"><thead><tr>${S.ranking ? '<th>Rank</th>' : ''}<th>Teacher</th><th>Band</th><th>Overall</th><th>Results</th><th>Visits</th><th>Feedback</th><th>Record</th><th>Basis</th></tr></thead><tbody>${body || '<tr><td colspan="9" class="tga-hint">No teachers found yet.</td></tr>'}</tbody></table></div></div>`;
  }
  function othersTab(){
    const list = S.ids.filter(id => groupFor(id) !== 'teaching').map(id => ({ id, p: profileOf(id) }));
    const rows = list.sort((a, b) => staffName(a.id).localeCompare(staffName(b.id))).map(x => {
      const st = staffs().find(s => s.id === x.id), r = x.p.duty.rating;
      return `<tr class="clk" onclick="AP.open('${x.id}')"><td><b>${esc(staffName(x.id))}</b><div class="tga-hint" style="margin:0">${esc((st && st.designation) || '')}</div></td><td>${esc(GROUP_NAME[x.p.group] || '')}</td><td>${bandPill(x.p.comp.band)}</td><td style="min-width:110px">${bar(x.p.comp.score)}</td><td>${r ? r.n + ' month' + (r.n > 1 ? 's' : '') : '—'}</td><td>${esc(x.p.comp.basis)}</td>
        <td>${S.settings.rating ? `<button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();AP.rate('${x.id}')">Rate a month</button>` : ''}</td></tr>`;
    }).join('');
    return `<div class="tga-card"><h4>Other staff</h4>
      <p class="tga-hint">PET, librarian, lab assistant, drivers, clerks, office assistants and everyone who is not a class teacher. They are scored on the parts that fit their work (punch-in, leaves, training, and a monthly rating by their supervisor; specialists can also have class visits and student feedback). The weights for each group are in Settings. ${S.settings.excludePrincipal ? 'The Principal is not included.' : ''}</p>
      <div style="overflow-x:auto"><table class="tga-table"><thead><tr><th>Staff</th><th>Group</th><th>Band</th><th>Overall</th><th>Monthly ratings</th><th>Basis</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="tga-hint">No other staff yet.</td></tr>'}</tbody></table></div></div>`;
  }
  function rateForm(id){
    const items = [['punctual', 'Punctuality and reliability'], ['work', 'Quality and completion of work'], ['conduct', 'Conduct and cooperation'], ['initiative', 'Initiative and responsibility']];
    const words = { 1: 'Needs improvement', 2: 'Fair', 3: 'Good', 4: 'Excellent' };
    const d = new Date(), ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    overlay(`<h2>Monthly rating</h2><p class="tga-hint">${esc(staffName(id))} · rate the month as their supervisor. Once saved it cannot be changed, and a month can be rated only once.</p>
      <div class="f-field" style="max-width:220px"><label>Month *</label><input type="month" id="arM" value="${ym}" max="${ym}"></div>
      ${items.map(it => `<div class="tga-q"><p>${it[1]}</p><div class="tga-rate">${[1, 2, 3, 4].map(n => `<label><input type="radio" name="arR_${it[0]}" value="${n}"><span>${n} · ${words[n]}</span></label>`).join('')}</div></div>`).join('')}
      <div class="f-field" style="margin-top:10px"><label>Note (needed if anything is rated 1)</label><textarea id="arN" rows="2" maxlength="400"></textarea></div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px"><button class="btn btn-ghost" onclick="AP.close('apRate')">Cancel</button><button class="btn btn-primary" onclick="AP.saveRating('${esc(id)}')">Save rating</button></div>`, 'apRate');
  }
  function visitsTab(){
    return `<div class="tga-card"><h4>Class visits</h4><p class="tga-hint">A saved form cannot be edited. A wrong form is cancelled with a reason, and the cancellation stays visible. The teacher sees every form about them and can reply once. A second observer makes the average fairer.</p>
      <button class="btn btn-primary" onclick="AP.visitForm()">+ New class visit</button>
      <div id="apAllVisits" style="margin-top:12px"><p class="tga-hint">Loading…</p></div></div>`;
  }
  function surveyTab(){
    const s = S.settings;
    const rows = S.ids.filter(id => groupFor(id) !== 'support').map(id => ({ id, p: profileOf(id) }));
    return `<div class="tga-card"><h4>Student feedback</h4>
      <p class="tga-hint">Students (and parents on the child's login) of class ${s.minClassNo} and above rate each of their teachers on ${S.questions.length} short questions, in English or Telugu, once a term. It is anonymous: the school cannot see who said what. A teacher's result appears only after ${s.minResponses} students have answered, and only as averages.</p>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><b>Term: ${esc(s.term)}</b><span class="tga-pill" style="background:${s.surveyOpen ? '#188f86' : '#9aa3b2'}">${s.surveyOpen ? 'Open for students' : 'Closed'}</span>
        <button class="btn ${s.surveyOpen ? 'btn-ghost' : 'btn-primary'} btn-sm" onclick="AP.toggleSurvey()">${s.surveyOpen ? 'Close feedback' : 'Open feedback now'}</button></div>
      <div style="overflow-x:auto;margin-top:12px"><table class="tga-table"><thead><tr><th>Teacher</th><th>Answers so far</th><th>Average (of 4)</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(staffName(r.id))}</td><td>${r.p.survey.n}</td><td>${r.p.survey.hidden ? `<span class="tga-hint">Hidden until ${r.p.survey.need} answers</span>` : r.p.survey.avg == null ? '—' : r.p.survey.avg}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  function plansTab(){
    const opts = S.ids.map(id => `<option value="${esc(id)}">${esc(staffName(id))}</option>`).join('');
    return `<div class="tga-card"><h4>Training hours</h4><p class="tga-hint">Only the Admin or Principal records training, so every hour has someone responsible. Count training the teacher actually attended (course, workshop, CPD).</p>
      <div class="tga-row"><div class="f-field"><label>Teacher</label><select id="apTrT">${opts}</select></div><div class="f-field"><label>Date attended</label><input type="date" id="apTrD" value="${today()}" max="${today()}"></div>
      <div class="f-field"><label>Training name</label><input id="apTrN" maxlength="160" placeholder="e.g. CPD workshop on activity-based learning"></div><div class="f-field"><label>Hours</label><input id="apTrH" type="number" step="0.5" min="0.5" max="100"></div></div>
      <button class="btn btn-primary" style="margin-top:10px" onclick="AP.addTraining()">Save training</button></div>
      <div class="tga-card"><h4>Growth plans</h4><p class="tga-hint">After reviewing a teacher's profile, write one plan together: what is strong, what to improve, and what the school will do to help. The teacher reads it and presses "I have read this plan".</p>
      <div class="f-field" style="max-width:340px"><label>Teacher</label><select id="apPlanT" onchange="">${opts}</select></div><button class="btn btn-ghost" style="margin-top:8px" onclick="AP.planForm(document.getElementById('apPlanT').value)">Write a plan</button></div>`;
  }
  function settingsTab(){
    const s = S.settings, w = s.weights;
    return `<div class="tga-card"><h4>Settings</h4><p class="tga-hint">The marks part is always on. Switch off any other part this school does not use; the remaining parts are scaled up so nobody is marked down for something not measured.</p>
      <div style="display:grid;gap:8px"><label><input type="checkbox" id="apSwV" ${s.visits ? 'checked' : ''}> Class visits</label><label><input type="checkbox" id="apSwS" ${s.survey ? 'checked' : ''}> Student feedback</label><label><input type="checkbox" id="apSwR" ${s.record ? 'checked' : ''}> Professional record (attendance, syllabus, training)</label>
      <div style="display:grid;gap:8px;margin-top:8px"><label><input type="checkbox" id="apSwL" ${s.learning ? 'checked' : ''}> Learning Support (plans on schedule, tests recorded, children improving)</label><label><input type="checkbox" id="apSwH" ${s.homework ? 'checked' : ''}> Homework marking and submission</label><label><input type="checkbox" id="apSwP" ${s.punch ? 'checked' : ''}> Punch-in on time (biometric / attendance)</label><label><input type="checkbox" id="apSwM" ${s.marks ? 'checked' : ''}> Marks entered on time</label><label><input type="checkbox" id="apSwLv" ${s.leaves ? 'checked' : ''}> Leaves</label><label><input type="checkbox" id="apSwSp" ${s.spoken ? 'checked' : ''}> Spoken English (only teachers who take the course)</label></div>
      <label><input type="checkbox" id="apSwK" ${s.ranking ? 'checked' : ''}> Show a ranked list (Admin and Principal only; teachers never see it)</label></div>
      <h4 style="margin-top:14px">How much each part counts</h4><p class="tga-hint">Research on teacher evaluation found that putting too much weight on test marks makes the result unstable. The starting values keep the marks-based parts (students' performance and Learning Support) at about one third. Only the parts in use are counted, so these numbers do not have to add to 100.</p>
      <div class="tga-row"><div class="f-field"><label>Results (marks and progress)</label><input type="number" id="apWr" min="0" max="100" value="${w.results}"></div><div class="f-field"><label>Class visits</label><input type="number" id="apWv" min="0" max="100" value="${w.visits}"></div>
      <div class="f-field"><label>Student feedback</label><input type="number" id="apWs" min="0" max="100" value="${w.survey}"></div><div class="f-field"><label>Professional record</label><input type="number" id="apWc" min="0" max="100" value="${w.record}"></div></div>
      <div class="tga-row"><div class="f-field"><label>Learning Support</label><input type="number" id="apWl" min="0" max="100" value="${w.learning}"></div><div class="f-field"><label>Homework</label><input type="number" id="apWh" min="0" max="100" value="${w.homework}"></div><div class="f-field"><label>Punch-in on time</label><input type="number" id="apWp" min="0" max="100" value="${w.punch}"></div><div class="f-field"><label>Marks entered on time</label><input type="number" id="apWm" min="0" max="100" value="${w.marks}"></div></div>
      <div class="tga-row"><div class="f-field"><label>Leaves</label><input type="number" id="apWlv" min="0" max="100" value="${w.leaves}"></div><div class="f-field"><label>Spoken English</label><input type="number" id="apWsp" min="0" max="100" value="${w.spoken}"></div></div>
      <h4 style="margin-top:14px">Other staff (PET, librarian, drivers, clerks, office assistants ...)</h4>
      <p class="tga-hint">Staff who are not class teachers are scored on the parts that fit their work, with their own weights. A part with no number here is not used for that group. If some parts have no records for a person, the rest are scaled up.</p>
      <div style="display:grid;gap:8px"><label><input type="checkbox" id="apSwRt" ${s.rating ? 'checked' : ''}> Monthly rating by the supervisor (used for staff who are not class teachers)</label>
      <label><input type="checkbox" id="apExP" ${s.excludePrincipal ? 'checked' : ''}> Leave the Principal (and owner / director / correspondent) out of appraisals. Switch off if your Principal also teaches and should be appraised.</label></div>
      ${[['specialist', 'Specialist staff (PET, librarian, art / music ...)'], ['support', 'Support staff (lab assistant, drivers, clerks, office assistants ...)']].map(g => `<div class="tga-hint" style="margin-top:10px"><b>${g[1]}</b></div><div class="tga-row">${Object.keys(s.groupWeights[g[0]]).map(k => `<div class="f-field"><label>${esc(C().LABELS[k])}</label><input type="number" min="0" max="100" id="apG_${g[0]}_${k}" value="${s.groupWeights[g[0]][k]}"></div>`).join('')}</div>`).join('')}
      <div class="tga-hint" style="margin-top:10px"><b>Who is in which group</b> (worked out from the designation; change it here for anyone placed wrongly)</div>
      <div style="max-height:260px;overflow:auto;border:1px solid var(--border);border-radius:10px;padding:6px 10px">${staffs().filter(st => !/^(inactive|left|resigned|terminated|relieved)/i.test(st.status || '')).sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map(st => { const ov = (s.staffGroups || {})[st.id] || '', auto = C().groupOf(st.designation, null, s); return `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:3px 0;font-size:.84rem"><span>${esc(nameOf(st))} <small style="color:var(--ink-soft)">${esc(st.designation || '')}</small></span><select data-sg="${esc(st.id)}"><option value="">Automatic (${esc(GROUP_NAME[auto])})</option>${['teaching', 'specialist', 'support', 'excluded'].map(g => `<option value="${g}" ${ov === g ? 'selected' : ''}>${esc(GROUP_NAME[g])}</option>`).join('')}</select></div>`; }).join('')}</div>
      <h4 style="margin-top:14px">Rules for the daily-duty parts</h4><p class="tga-hint">Leaves inside the yearly allowance cost nothing. Leave the school treats as protected (the words below, found in the leave reason) is shown but never counted.</p>
      <div class="tga-row"><div class="f-field"><label>Leave days allowed a year</label><input type="number" id="apLeave" min="0" max="60" step="0.5" value="${s.leaveAllowance}"></div><div class="f-field"><label>Marks due this many days after the exam ends</label><input type="number" id="apMdue" min="0" max="30" value="${s.marksDueDays}"></div><div class="f-field"><label>Homework to be marked within (days after due date)</label><input type="number" id="apHdays" min="0" max="14" value="${s.homeworkMarkDays}"></div></div>
      <div class="f-field"><label>Protected leave words (comma separated)</label><input id="apExempt" maxlength="300" value="${esc(s.exemptWords)}"></div>
      <h4 style="margin-top:14px">School year counted in every profile</h4><p class="tga-hint">Visits, training hours and student feedback are counted only from this school year, so last year's figures never mix in. Change it when the new school year starts.</p>
      <div class="tga-row"><div class="f-field"><label>Year name (e.g. 2026-27)</label><input id="apYl" maxlength="40" value="${esc(S.year.label)}"></div><div class="f-field"><label>Year starts on</label><input type="date" id="apYs" value="${esc(S.year.start)}"></div></div>
      <h4 style="margin-top:14px">Feedback and training</h4>
      <div class="tga-row"><div class="f-field"><label>Current term (labels visits and feedback)</label><input id="apTerm" maxlength="40" value="${esc(s.term)}"></div><div class="f-field"><label>Answers needed before a teacher's result shows (5 to 50)</label><input type="number" id="apMin" min="5" max="50" value="${s.minResponses}"></div>
      <div class="f-field"><label>Feedback starts from class number</label><input type="number" id="apCls" min="0" max="12" value="${s.minClassNo}"></div><div class="f-field"><label>Training hours expected in a year</label><input type="number" id="apTgt" min="5" max="200" value="${s.trainingTarget}"></div></div>
      <button class="btn btn-primary" style="margin-top:12px" onclick="AP.saveSettings()">Save settings</button></div>`;
  }
  async function paintManager(){
    const host = $('apHost'); if(!host) return;
    let inner = '';
    if(S.tab === 'profiles') inner = profilesTab(); else if(S.tab === 'visits') inner = visitsTab(); else if(S.tab === 'survey') inner = surveyTab(); else if(S.tab === 'others') inner = othersTab(); else if(S.tab === 'plans') inner = plansTab(); else inner = settingsTab();
    host.innerHTML = `<div class="tga-wrap">${tabs()}${inner}</div>`;
    if(S.tab === 'visits'){
      try{ const v = await get('/api/appraisal/visits'); const el = $('apAllVisits'); if(el) el.innerHTML = v.visits.length ? v.visits.map(x => `<div style="margin-bottom:4px;font-size:.78rem;font-weight:700;color:var(--navy)">${esc(staffName(x.staffId))}</div>` + visitsBlock([x], false)).join('') : '<p class="tga-hint">No class visits recorded yet.</p>'; }catch(e){ const el = $('apAllVisits'); if(el) el.innerHTML = `<p class="tga-hint">${esc(e.message)}</p>`; }
    }
  }
  async function mount(el){
    css();
    S.loaded = false; el.innerHTML = '<div class="tga-wrap"><p class="tga-hint">Loading teacher profiles…</p></div>';
    try{ await load(); }catch(e){ el.innerHTML = `<div class="tga-card"><b>Teacher Profiles &amp; Growth</b><p class="tga-hint">${esc(e.message)}</p></div>`; return; }
    paintManager();
  }

  /* ---------- forms ---------- */
  function visitForm(){
    const tIds = S.ids.slice().sort((a, b) => staffName(a).localeCompare(staffName(b)));
    const me = myStaff();
    overlay(`<h2>New class visit</h2><p class="tga-hint">Rate what you saw in this lesson. Once saved, the form cannot be changed.</p>
      <div class="tga-row"><div class="f-field"><label>Teacher *</label><select id="avT" onchange="AP.visitSubjects()">${tIds.filter(id => !me || id !== me.id).map(id => `<option value="${esc(id)}">${esc(staffName(id))}</option>`).join('')}</select></div><div class="f-field"><label>Date *</label><input type="date" id="avD" value="${today()}" max="${today()}"></div>
      <div class="f-field"><label>Class and section</label><select id="avC"></select></div><div class="f-field"><label>Subject</label><input id="avS" maxlength="40"></div></div>
      <h4 style="margin:12px 0 4px">Ratings (1 = needs support, 4 = excellent)</h4>
      ${S.rubric.map(r => `<div class="tga-q"><p>${esc(r.label)}</p><div class="tga-rate">${[1, 2, 3, 4].map(n => `<label><input type="radio" name="avR_${r.key}" value="${n}"><span>${n} · ${esc(S.ratingWords[n] || '')}</span></label>`).join('')}</div></div>`).join('')}
      <div class="f-field" style="margin-top:12px"><label>What went well *</label><textarea id="avG" rows="2" maxlength="600"></textarea></div><div class="f-field" style="margin-top:8px"><label>What to improve *</label><textarea id="avI" rows="2" maxlength="600"></textarea></div>
      <div class="modal-actions" style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px"><button class="btn btn-ghost" onclick="AP.close()">Cancel</button><button class="btn btn-primary" id="avSave" onclick="AP.saveVisit()">Save visit</button></div>`, 'apVisit');
    visitSubjects();
  }
  function visitSubjects(){
    const t = $('avT'); if(!t) return; const id = t.value; const sel = $('avC'); if(!sel) return;
    const opts = [];
    try{ subjectsList.forEach(sub => (sub.sections || []).forEach(sec => { if(subjectStaffForSection(sub, sec).indexOf(id) >= 0) opts.push({ c: sub.className, s: sec, n: sub.name }); })); }catch(e){}
    sel.innerHTML = opts.length ? opts.map((o, i) => `<option value="${i}">${esc(o.c)} ${esc(o.s)} · ${esc(o.n)}</option>`).join('') : '<option value="">Not assigned</option>';
    sel.onchange = () => { const o = opts[Number(sel.value)]; if(o) $('avS').value = o.n; };
    if(opts[0]) $('avS').value = opts[0].n; window.__apOpts = opts;
  }
  async function saveVisit(){
    const o = (window.__apOpts || [])[Number(($('avC') || {}).value)] || {};
    const ratings = {}; S.rubric.forEach(r => { const x = document.querySelector(`input[name="avR_${r.key}"]:checked`); if(x) ratings[r.key] = Number(x.value); });
    const b = { staffId: $('avT').value, date: $('avD').value, className: o.c || '', section: o.s || '', subject: $('avS').value, ratings, strengths: $('avG').value, improve: $('avI').value };
    const btn = $('avSave'); btn.disabled = true;
    try{ await post('/api/appraisal/visits', b); toast('Class visit saved.'); closeOverlay('apVisit'); await load(); paintManager(); }
    catch(e){ toast(e.message); btn.disabled = false; }
  }
  function planForm(id){
    overlay(`<h2>Growth plan: ${esc(staffName(id))}</h2><p class="tga-hint">Agree this with the teacher. The teacher will see it and confirm they have read it.</p>
      <div class="f-field"><label>School year *</label><input id="apPy" maxlength="40" value="${esc(S.settings.term ? new Date().getFullYear() + '-' + String((new Date().getFullYear() + 1) % 100).padStart(2, '0') : '')}"></div>
      <div class="f-field" style="margin-top:8px"><label>Strengths</label><textarea id="apPs" rows="2" maxlength="600"></textarea></div>
      <div class="f-field" style="margin-top:8px"><label>What to improve *</label><textarea id="apPf" rows="2" maxlength="600"></textarea></div>
      <div class="f-field" style="margin-top:8px"><label>What will be done, and by when *</label><textarea id="apPa" rows="2" maxlength="600"></textarea></div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px"><button class="btn btn-ghost" onclick="AP.close('apPlan')">Cancel</button><button class="btn btn-primary" onclick="AP.savePlan('${esc(id)}')">Save plan</button></div>`, 'apPlan');
  }

  /* ---------- actions ---------- */
  const AP = window.AP = {
    close: id => closeOverlay(id),
    print(){
      const box = $('apOv') && $('apOv').querySelector('.tga-box'); if(!box) return;
      const c = box.cloneNode(true); c.querySelectorAll('button, textarea, .tga-x').forEach(n => n.remove());
      const w = window.open('', '_blank'); if(!w){ toast('Allow pop-ups to print.'); return; }
      const sch = (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) ? schoolInfo.name : '';
      w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Teacher profile</title><style>' + ((document.getElementById('tgaCss') || {}).textContent || '') + 'body{font-family:system-ui,Arial,sans-serif;color:#1a1530;margin:18px}.tga-box{max-width:none;box-shadow:none;padding:0}.tga-parts{grid-template-columns:repeat(2,1fr)}.tga-card,.tga-part{break-inside:avoid}</style></head><body><div style="font-size:.8rem;color:#666;margin-bottom:6px">' + esc(sch) + ' · Teacher profile · printed ' + dmy(today()) + '</div>' + c.innerHTML + '<p style="font-size:.72rem;color:#666;margin-top:16px">Confidential. For support and professional growth, not for ranking people.</p></body></html>');
      w.document.close(); setTimeout(() => { try{ w.focus(); w.print(); }catch(e){} }, 400);
    },
    tab: t => { S.tab = t; paintManager(); },
    open: id => openProfile(id, false),
    visitForm, visitSubjects, saveVisit, planForm,
    rate: id => rateForm(id),
    async saveRating(id){
      const ratings = {}; ['punctual', 'work', 'conduct', 'initiative'].forEach(k => { const r = document.querySelector('input[name="arR_' + k + '"]:checked'); if(r) ratings[k] = Number(r.value); });
      try{ await post('/api/appraisal/ratings', { staffId: id, month: $('arM').value, ratings, note: $('arN').value }); toast('Rating saved.'); closeOverlay('apRate'); await load(); paintManager(); }
      catch(e){ toast(e.message); }
    },
    async savePlan(id){
      try{ await post('/api/appraisal/plans', { staffId: id, year: $('apPy').value, strengths: $('apPs').value, focus: $('apPf').value, actions: $('apPa').value }); toast('Growth plan saved.'); closeOverlay('apPlan'); await load(); paintManager(); if($('apOv')) openProfile(id, false); }
      catch(e){ toast(e.message); }
    },
    async ack(pid){ try{ await post('/api/appraisal/plans/' + pid + '/acknowledge'); toast('Thank you. Marked as read.'); const me = myStaff(); await load(); if(me) openProfile(me.id, true); }catch(e){ toast(e.message); } },
    async reply(vid){ const t = $('apReply_' + vid); try{ await post('/api/appraisal/visits/' + vid + '/reply', { text: t ? t.value : '' }); toast('Reply sent.'); const me = myStaff(); if(me) fillProfileLists(me.id, true); }catch(e){ toast(e.message); } },
    async voidVisit(vid){
      const r = await askReason('Why is this visit form being cancelled? (it stays visible as cancelled)');
      if(!r) return;
      try{ await post('/api/appraisal/visits/' + vid + '/void', { reason: r }); toast('Form cancelled.'); await load(); paintManager(); const o = $('apOv'); if(o){ o.remove(); } }catch(e){ toast(e.message); }
    },
    async addTraining(){
      try{ await post('/api/appraisal/training', { staffId: $('apTrT').value, title: $('apTrN').value, date: $('apTrD').value, hours: $('apTrH').value }); toast('Training saved.'); await load(); paintManager(); }
      catch(e){ toast(e.message); }
    },
    async voidTraining(id, sid){ if(typeof showConfirmDialog === 'function' && !(await showConfirmDialog('Cancel this training entry?'))) return; try{ await post('/api/appraisal/training/' + id + '/void'); toast('Cancelled.'); await load(); fillProfileLists(sid, false); }catch(e){ toast(e.message); } },
    async toggleSurvey(){ try{ await put('/api/appraisal/settings', { surveyOpen: !S.settings.surveyOpen }); await load(); paintManager(); toast(S.settings.surveyOpen ? 'Feedback is now open to students.' : 'Feedback is closed.'); }catch(e){ toast(e.message); } },
    async saveSettings(){
      const n = id => Number($(id).value);
      try{
        await put('/api/appraisal/settings', { visits: $('apSwV').checked, survey: $('apSwS').checked, record: $('apSwR').checked, ranking: $('apSwK').checked,
          learning: $('apSwL').checked, homework: $('apSwH').checked, punch: $('apSwP').checked, marks: $('apSwM').checked, leaves: $('apSwLv').checked, spoken: $('apSwSp').checked,
          rating: $('apSwRt').checked, excludePrincipal: $('apExP').checked,
          groupWeights: Object.fromEntries(['specialist', 'support'].map(g => [g, Object.fromEntries(Object.keys(S.settings.groupWeights[g]).map(k => [k, n('apG_' + g + '_' + k)]))])),
          staffGroups: Object.fromEntries(Array.from(document.querySelectorAll('select[data-sg]')).filter(x => x.value).map(x => [x.getAttribute('data-sg'), x.value])),
          leaveAllowance: n('apLeave'), marksDueDays: n('apMdue'), homeworkMarkDays: n('apHdays'), exemptWords: $('apExempt').value,
          weights: { results: n('apWr'), visits: n('apWv'), survey: n('apWs'), record: n('apWc'), learning: n('apWl'), homework: n('apWh'), punch: n('apWp'), marks: n('apWm'), leaves: n('apWlv'), spoken: n('apWsp') }, term: $('apTerm').value, yearLabel: $('apYl').value, yearStart: $('apYs').value, minResponses: n('apMin'), minClassNo: n('apCls'), trainingTarget: n('apTgt') });
        toast('Settings saved.'); await load(); paintManager();
      }catch(e){ toast(e.message); }
    },
  };
  function askReason(msg){
    return new Promise(res => {
      overlay(`<h3>${esc(msg)}</h3><textarea id="apWhy" rows="3" maxlength="600" style="width:100%" placeholder="Reason (at least 8 letters)"></textarea><div style="display:flex;justify-content:flex-end;gap:10px;margin-top:12px"><button class="btn btn-ghost" id="apWhyNo">Back</button><button class="btn btn-primary" id="apWhyYes">Cancel the form</button></div>`, 'apWhyOv');
      $('apWhyNo').onclick = () => { closeOverlay('apWhyOv'); res(null); };
      $('apWhyYes').onclick = () => { const v = $('apWhy').value.trim(); closeOverlay('apWhyOv'); res(v || null); };
    });
  }

  /* ---------- teacher: My Growth ---------- */
  window.openMyAppraisal = async function(){
    try{
      if(!S.loaded) await load();
      const me = myStaff(); if(!me){ toast('Your login is not linked to a staff record yet.'); return; }
      openProfile(me.id, true);
    }catch(e){ toast(e.message); }
  };

  /* ---------- Staff -> Teacher Growth (its own page) ---------- */
  const canOpenPage = () => { try{ return getRoleViews(currentUser.role).includes('staff_appraisal'); }catch(e){ return isMgr(); } };
  window.initAppraisalView = function(){
    const v = $('view-staffappraisal'); if(!v) return;
    css();
    v.innerHTML = '<div class="page-head" style="margin-bottom:6px"><h2 style="margin:0">🌱 Teacher Profiles &amp; Growth</h2><p class="tga-hint">Results and progress, class visits, student feedback, training and growth plans, in one profile per teacher. For support and growth, not for ranking people.</p></div><div id="apHost"></div>';
    mount($('apHost'));
  };
  /* Staff -> Reports keeps one small link to the page */
  function wrapReports(){
    if(typeof window.renderStaffReportsTab !== 'function' || window.renderStaffReportsTab.__ap) return;
    const o = window.renderStaffReportsTab;
    window.renderStaffReportsTab = function(body){
      const r = o.apply(this, arguments);
      try{
        if(body && canOpenPage() && !body.querySelector('#apLink')){
          const h = document.createElement('div'); h.id = 'apLink'; h.style.marginTop = '18px';
          h.innerHTML = '<div class="tga-banner" style="margin:0"><div><b>Teacher Profiles &amp; Growth</b><div class="tga-hint" style="margin:2px 0 0">Class visits, student feedback, training and growth plans for each teacher.</div></div><button class="btn btn-primary" onclick="switchView(\'staffappraisal\')">Open Teacher Growth &rarr;</button></div>';
          css(); body.appendChild(h);
        }
      }catch(e){ console.error(e); }
      return r;
    };
    window.renderStaffReportsTab.__ap = true;
  }
  wrapReports();

  /* ---------- student / parent: feedback ---------- */
  const TE = (typeof localStorage !== 'undefined' && (function(){ try{ return localStorage.getItem('portalLang') === 'te'; }catch(e){ return false; } })());
  const T = { en: { title: 'Rate your teachers', sub: 'Your school is asking for feedback. It is anonymous: nobody can see who said what.', btn: 'Give feedback', send: 'Send feedback', done: 'Thank you! Your feedback is saved.', all: 'You have answered for every teacher.', pick: 'Answer every question', lang: 'తెలుగు' },
    te: { title: 'మీ టీచర్లకు అభిప్రాయం ఇవ్వండి', sub: 'పాఠశాల మీ అభిప్రాయం అడుగుతోంది. ఇది రహస్యం: ఎవరు ఏమి చెప్పారో ఎవరికీ తెలియదు.', btn: 'అభిప్రాయం ఇవ్వండి', send: 'పంపండి', done: 'ధన్యవాదాలు! మీ అభిప్రాయం సేవ్ అయింది.', all: 'మీరు అందరు టీచర్లకు ఇచ్చారు.', pick: 'అన్ని ప్రశ్నలకు సమాధానం ఇవ్వండి', lang: 'English' } };
  let fb = { items: [], questions: [], answerWords: {}, term: '', te: !!TE, picks: {} };
  const tr = k => T[fb.te ? 'te' : 'en'][k];
  async function feedbackCard(body){
    if(!body || !me0() || ['Student', 'Parent'].indexOf(me0().role) < 0) return;
    let d; try{ d = await get('/api/appraisal/survey/open'); }catch(e){ return; }
    if(!d || !d.open || !d.items || !d.items.some(i => !i.answered)) return;
    css(); fb.items = d.items; fb.questions = d.questions; fb.answerWords = d.answerWords; fb.term = d.term;
    const el = document.createElement('div'); el.className = 'tga-banner'; el.id = 'apFbBanner';
    el.innerHTML = `<div><b>${esc(tr('title'))}</b><div class="tga-hint" style="margin:2px 0 0">${esc(tr('sub'))}</div></div><button class="btn btn-primary" onclick="AP.feedback()">${esc(tr('btn'))}</button>`;
    const old = $('apFbBanner'); if(old) old.remove();
    body.insertBefore(el, body.firstChild);
  }
  function feedbackHtml(){
    const open = fb.items.filter(i => !i.answered);
    if(!open.length) return `<h2>${esc(tr('title'))}</h2><p>${esc(tr('all'))}</p>`;
    const cur = open[0], key = cur.studentId + '|' + cur.teacherId + '|' + cur.subject; fb.cur = cur; fb.picks[key] = fb.picks[key] || [];
    return `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h2 style="margin:0">${esc(tr('title'))}</h2><button class="btn btn-ghost btn-sm" onclick="AP.fbLang()">${esc(tr('lang'))}</button></div>
      <div class="tga-note"><b>${esc(cur.teacherName)}</b> · ${esc(cur.subject)}${cur.studentName ? ' · ' + esc(cur.studentName) : ''}<br><small>${open.length} left</small></div>
      ${fb.questions.map((q, i) => `<div class="tga-q"><p>${i + 1}. ${esc(fb.te ? q.te : q.en)}</p><div class="tga-ans">${[1, 2, 3, 4].map(n => `<button type="button" class="${fb.picks[key][i] === n ? 'on' : ''}" onclick="AP.pick(${i},${n})">${esc(fb.answerWords[n] || n)}</button>`).join('')}</div></div>`).join('')}
      <div style="display:flex;justify-content:flex-end;margin-top:14px"><button class="btn btn-primary" onclick="AP.fbSend()">${esc(tr('send'))}</button></div>`;
  }
  AP.feedback = () => overlay(feedbackHtml(), 'apFb');
  AP.fbLang = () => { fb.te = !fb.te; try{ localStorage.setItem('portalLang', fb.te ? 'te' : 'en'); }catch(e){} overlay(feedbackHtml(), 'apFb'); };
  AP.pick = (i, n) => { const c = fb.cur; const key = c.studentId + '|' + c.teacherId + '|' + c.subject; fb.picks[key][i] = n; overlay(feedbackHtml(), 'apFb'); };
  AP.fbSend = async () => {
    const c = fb.cur, key = c.studentId + '|' + c.teacherId + '|' + c.subject, a = fb.picks[key] || [];
    if(a.length < fb.questions.length || a.some(v => !v)){ toast(tr('pick')); return; }
    try{ await post('/api/appraisal/survey/submit', { studentId: c.studentId, teacherId: c.teacherId, subject: c.subject, answers: a }); c.answered = true; delete fb.picks[key]; toast(tr('done')); overlay(feedbackHtml(), 'apFb'); if(!fb.items.some(i => !i.answered)){ const b = $('apFbBanner'); if(b) b.remove(); } }
    catch(e){ toast(e.message); }
  };
  function wrapPortal(){
    if(typeof window.renderMyProfileBody !== 'function' || window.renderMyProfileBody.__ap) return;
    const o = window.renderMyProfileBody;
    window.renderMyProfileBody = async function(){
      const r = await o.apply(this, arguments);
      try{ await feedbackCard($('myProfileBody')); }catch(e){}
      return r;
    };
    window.renderMyProfileBody.__ap = true;
  }
  wrapPortal();
  /* the portal files load after this one on some pages: try again once everything is ready */
  window.addEventListener('load', () => { wrapReports(); wrapPortal(); });
})();
