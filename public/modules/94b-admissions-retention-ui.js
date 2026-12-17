/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Admissions & Retention - screens (add-on; only sent to schools that have it).
   Menu: Academics -> Admissions & Retention (office, Principal, Admin; who may do what is set in Roles & Permissions).
   Tabs: Enquiries | Funnel | May leave | Why children leave | Referrals | Strength | Parent survey | Settings.
   A parent login also gets two small cards on the portal home: their referral code and the survey when it is open.
   Every rule (stages, locked steps, anonymity, reward approval) is enforced by addons/admissions-retention.js; this file only draws.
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
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const dmy = s => /^\d{4}-\d{2}-\d{2}/.test(s || '') ? s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4) : (s || '');
  const inr = n => (Number(n) || 0).toLocaleString('en-IN');
  const nameOf = s => s ? (((s.firstName || '') + ' ' + (s.lastName || '')).trim() || '(no name)') : '(unknown)';
  const school = () => ((typeof schoolInfo === 'object' && schoolInfo && schoolInfo.name && schoolInfo.name !== 'Your School Name') ? schoolInfo.name : 'our school');
  const classList = () => { try{ return (typeof CLASS_LEVELS !== 'undefined' && CLASS_LEVELS.length) ? CLASS_LEVELS.slice() : []; }catch(e){ return []; } };
  const phoneDigits = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
  const wa = (phone, text) => 'https://wa.me/' + phoneDigits(phone) + '?text=' + encodeURIComponent(text);

  const R = { tab: 'enq', cfg: null, can: { create: false, edit: false }, enq: [], flt: { stage: '', source: '', late: false }, funnel: null, from: '', calls: new Map(), risk: null,
    leaving: null, lfrom: '', lto: '', rewards: null, strength: null, survey: null, students: null };
  const TABS = [['enq', '📨 Enquiries'], ['funnel', '📊 Funnel'], ['risk', '⚠️ May leave'], ['why', '🚪 Why children leave'], ['ref', '🤝 Referrals'], ['str', '🏫 Strength'], ['survey', '💬 Parent survey'], ['set', '⚙️ Settings']];
  const STAGE_TONE = { New: '#d9534f', Contacted: '#2f6fed', Visited: '#7b5fd6', Interaction: '#7b5fd6', Offered: '#e08a00', Admitted: '#2e9e5b', Lost: '#8c93a3' };

  /* ---------- look ---------- */
  function css(){
    if($('adrCss')) return;
    const s = document.createElement('style'); s.id = 'adrCss';
    s.textContent = `
      .adr-wrap{margin:8px 0 28px}
      .adr-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}
      .adr-tab{border:1px solid var(--border);background:#fff;border-radius:999px;padding:7px 14px;font-size:.82rem;font-weight:600;cursor:pointer}
      .adr-tab.on{background:var(--navy);color:#fff;border-color:var(--navy)}
      .adr-card{background:#fff;border:1px solid var(--border);border-radius:14px;padding:14px 16px;margin-bottom:12px}
      .adr-card h4{margin:0 0 6px}
      .adr-hint{font-size:.78rem;color:var(--ink-soft);margin:4px 0 10px;line-height:1.45}
      .adr-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:8px 0 12px}
      .adr-kpi{border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:#fafbff}
      .adr-kpi b{font-size:1.4rem;display:block}.adr-kpi small{color:var(--ink-soft);font-size:.72rem}
      .adr-kpi.bad{border-color:#f0b4b0;background:#fff4f3}.adr-kpi.good{border-color:#bfe3cd;background:#f2fbf5}
      .adr-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}
      .adr-bar select,.adr-bar input,.adr-f input,.adr-f select,.adr-f textarea{padding:7px 9px;border:1px solid var(--border);border-radius:8px;font:inherit;max-width:100%}
      .adr-table{width:100%;border-collapse:collapse;font-size:.84rem}
      .adr-table th{text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-soft);padding:8px 10px;border-bottom:2px solid var(--border);white-space:nowrap}
      .adr-table td{padding:9px 10px;border-bottom:1px solid var(--border);vertical-align:top}
      .adr-table small{display:block;color:var(--ink-soft);font-size:.74rem}
      .adr-pill{display:inline-block;border-radius:999px;padding:2px 10px;font-size:.72rem;font-weight:700;color:#fff;white-space:nowrap}
      .adr-late{color:#b42318;font-weight:700;font-size:.74rem}
      .adr-meter{height:9px;border-radius:6px;background:#eef1f6;overflow:hidden;min-width:80px}.adr-meter i{display:block;height:100%;border-radius:6px;background:var(--teal,#18a999)}
      .adr-ov{position:fixed;inset:0;background:rgba(22,16,51,.55);z-index:70;display:flex;align-items:flex-start;justify-content:center;padding:20px;overflow:auto}
      .adr-box{background:#fff;border-radius:18px;width:100%;max-width:640px;padding:22px 24px;position:relative;margin:auto}
      .adr-x{position:absolute;top:12px;right:16px;border:0;background:none;font-size:1.5rem;cursor:pointer;color:var(--ink-soft)}
      .adr-f{display:grid;gap:10px;margin:10px 0}.adr-f label{display:grid;gap:4px;font-size:.8rem;font-weight:600}
      .adr-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      @media(max-width:640px){.adr-row{grid-template-columns:1fr}.adr-box{padding:18px 14px}}
      .adr-note{border-left:4px solid var(--gold,#e0a800);background:#fffaf0;padding:8px 12px;border-radius:8px;font-size:.8rem;margin:8px 0}
      .adr-log{font-size:.78rem;border-top:1px solid var(--border);padding:6px 0}
      .adr-ans{display:flex;gap:6px;flex-wrap:wrap}.adr-ans button{flex:1;min-width:70px;border:1.5px solid var(--border);background:#fff;border-radius:10px;padding:9px 6px;font-size:.82rem;cursor:pointer}
      .adr-ans button.on{background:var(--teal,#18a999);color:#fff;border-color:var(--teal,#18a999);font-weight:700}
      .adr-banner{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:linear-gradient(120deg,#fff3e0,#eef2ff);border:1px solid #f0dcc0;border-radius:14px;padding:12px 16px;margin:10px 0}
    `;
    document.head.appendChild(s);
  }
  function overlay(html, id){
    css(); closeOv(id);
    const o = document.createElement('div'); o.className = 'adr-ov'; o.id = id || 'adrOv';
    o.innerHTML = `<div class="adr-box"><button class="adr-x" onclick="ADR.close('${id || 'adrOv'}')" aria-label="Close">&times;</button>${html}</div>`;
    o.addEventListener('mousedown', e => { if(e.target === o) closeOv(o.id); });
    document.body.appendChild(o); return o;
  }
  function closeOv(id){ const o = $(id || 'adrOv'); if(o) o.remove(); }
  const opts = (list, cur, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') + list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const pill = st => `<span class="adr-pill" style="background:${STAGE_TONE[st] || '#8c93a3'}">${esc(st)}</span>`;
  const bars = (map, total) => Object.keys(map).sort((a, b) => map[b] - map[a]).map(k => `<div style="display:flex;gap:8px;align-items:center;margin:4px 0"><span style="width:210px;font-size:.82rem">${esc(k)}</span><div class="adr-meter" style="flex:1"><i style="width:${total ? Math.round(map[k] / total * 100) : 0}%"></i></div><b style="width:36px;text-align:right">${map[k]}</b></div>`).join('') || '<p class="adr-hint">Nothing yet.</p>';
  /* "students" is a page-level variable of the main app, not a window property: read it by its plain name */
  const allStudents = () => { try{ return (typeof students !== 'undefined' && Array.isArray(students)) ? students : []; }catch(e){ return []; } };
  const stuById = id => allStudents().find(s => s.id === id) || null;

  /* ---------- shell ---------- */
  async function init(){
    css();
    const root = $('view-admretention'); if(!root) return;
    if(!R.cfg){
      root.innerHTML = '<div class="adr-wrap"><p class="adr-hint">Loading…</p></div>';
      try{ const d = await get('/api/retention/settings'); R.cfg = d; R.can = d.can || R.can; }catch(e){ root.innerHTML = `<div class="adr-wrap"><div class="adr-note">${esc(e.message)}</div></div>`; return; }
    }
    paint();
  }
  window.initAdmRetentionView = init;
  async function paint(){
    const root = $('view-admretention'); if(!root) return;
    const tabs = TABS.filter(t => t[0] !== 'set' || R.can.edit);
    root.innerHTML = `<div class="adr-wrap"><h2 style="margin:0">🎯 Admissions &amp; Retention</h2>
      <p class="adr-hint">Win every enquiry, keep every child. Follow up enquiries, learn why children leave, call families who may leave, reward referrals and watch the school's strength.</p>
      <div class="adr-tabs">${tabs.map(t => `<button class="adr-tab ${R.tab === t[0] ? 'on' : ''}" onclick="ADR.tab('${t[0]}')">${t[1]}</button>`).join('')}</div>
      <div id="adrBody"><p class="adr-hint">Loading…</p></div></div>`;
    const b = $('adrBody');
    try{
      if(R.tab === 'enq') await tabEnq(b); else if(R.tab === 'funnel') await tabFunnel(b); else if(R.tab === 'risk') await tabRisk(b);
      else if(R.tab === 'why') await tabWhy(b); else if(R.tab === 'ref') await tabRef(b); else if(R.tab === 'str') await tabStr(b);
      else if(R.tab === 'survey') await tabSurvey(b); else if(R.tab === 'set') tabSet(b);
    }catch(e){ b.innerHTML = `<div class="adr-note">${esc(e.message)}</div>`; }
  }
  const A = window.ADR = {};
  A.tab = t => { R.tab = t; paint(); };
  A.close = closeOv;

  /* ---------- Enquiries ---------- */
  async function tabEnq(b){
    R.enq = (await get('/api/retention/enquiries')).enquiries || [];
    const open = R.enq.filter(e => ['New', 'Contacted', 'Visited', 'Interaction', 'Offered'].includes(e.stage)), late = open.filter(e => e.late);
    const newToday = R.enq.filter(e => String(e.createdAt).slice(0, 10) === today()).length;
    let rows = R.enq.slice();
    if(R.flt.stage) rows = rows.filter(e => e.stage === R.flt.stage); else rows = rows.filter(e => R.flt.late || !['Admitted', 'Lost'].includes(e.stage) || R.flt.stage);
    if(R.flt.source) rows = rows.filter(e => e.source === R.flt.source);
    if(R.flt.late) rows = rows.filter(e => e.late);
    rows.sort((a, c) => (c.late - a.late) || String(a.nextFollowUp || '9999').localeCompare(String(c.nextFollowUp || '9999')) || String(c.createdAt).localeCompare(String(a.createdAt)));
    const L = R.cfg.lists;
    b.innerHTML = `<div class="adr-kpis">
        <div class="adr-kpi ${late.length ? 'bad' : 'good'}"><b>${late.length}</b><small>late: call now</small></div>
        <div class="adr-kpi"><b>${open.length}</b><small>open enquiries</small></div>
        <div class="adr-kpi"><b>${newToday}</b><small>new today</small></div>
        <div class="adr-kpi good"><b>${R.enq.filter(e => e.stage === 'Admitted').length}</b><small>admitted (all time)</small></div></div>
      <div class="adr-bar"><select onchange="ADR.flt('stage',this.value)">${opts(L.STAGES, R.flt.stage, 'Open enquiries')}</select>
        <select onchange="ADR.flt('source',this.value)">${opts(L.SOURCES, R.flt.source, 'Any source')}</select>
        <label style="font-size:.82rem"><input type="checkbox" ${R.flt.late ? 'checked' : ''} onchange="ADR.flt('late',this.checked)"> Late only</label>
        <span style="flex:1"></span>${R.can.create ? '<button class="btn btn-primary" onclick="ADR.addEnq()">+ Add walk-in / phone enquiry</button>' : ''}</div>
      <div class="adr-card" style="overflow-x:auto"><table class="adr-table"><thead><tr><th>Received</th><th>Parent</th><th>Child · class</th><th>Source</th><th>Stage</th><th>Next follow-up</th><th>Owner</th><th></th></tr></thead><tbody>
      ${rows.slice(0, 300).map(e => `<tr><td>${esc(dmy(e.submittedDate || String(e.createdAt).slice(0, 10)))}</td>
        <td><b>${esc(e.parentName)}</b><small>${esc(e.parentPhone)}</small></td>
        <td>${esc(e.studentName)}<small>${esc(e.applyingGrade || '')}</small></td><td>${esc(e.source || '—')}</td>
        <td>${pill(e.stage)}${e.late ? `<div class="adr-late">⏰ ${esc(e.lateWhy)}</div>` : ''}</td>
        <td>${esc(dmy(e.nextFollowUp) || '—')}</td><td>${esc(e.owner || '—')}</td>
        <td style="white-space:nowrap"><button class="btn btn-ghost btn-sm" onclick="ADR.openEnq('${esc(e.id)}')">Open</button>
          ${e.parentPhone ? `<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="${esc(wa(e.parentPhone, `Dear ${e.parentName}, thank you for your interest in ${school()}. We would be happy to guide you about admission for ${e.studentName}${e.applyingGrade ? ' (' + e.applyingGrade + ')' : ''}. When may we call or can you visit the school?`))}">WhatsApp</a>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" style="color:var(--ink-soft)">No enquiries in this view.</td></tr>'}
      </tbody></table></div><p class="adr-hint">Late means: not answered within ${esc(R.cfg.settings.followUpHours)} hours, or a promised follow-up date has passed. Changing the stage here also updates the older Website → Enquiries list.</p>`;
  }
  A.flt = (k, v) => { R.flt[k] = v; paint(); };
  A.addEnq = () => {
    const L = R.cfg.lists, cl = classList();
    overlay(`<h3 style="margin:0 0 4px">New enquiry (walk-in or phone)</h3><p class="adr-hint">Write it down the moment the parent calls or walks in, so nobody is forgotten.</p>
      <div class="adr-f"><div class="adr-row"><label>Parent's name<input id="adrPn"></label><label>Phone<input id="adrPp" inputmode="tel"></label></div>
      <div class="adr-row"><label>Child's name<input id="adrCn"></label><label>Class applying for<select id="adrCg">${opts(cl, '', 'Choose')}</select></label></div>
      <label>How did they come to us?<select id="adrSrc">${opts(L.SOURCES.filter(s => s !== 'Website'), '', 'Choose')}</select></label>
      <label>Notes<textarea id="adrNt" rows="2" maxlength="500"></textarea></label></div>
      <div style="text-align:right"><button class="btn btn-primary" onclick="ADR.saveEnq()">Save enquiry</button></div>`, 'adrNew');
  };
  A.saveEnq = async () => {
    try{
      await post('/api/retention/enquiries', { parentName: $('adrPn').value, parentPhone: $('adrPp').value, studentName: $('adrCn').value, applyingGrade: $('adrCg').value, source: $('adrSrc').value, notes: $('adrNt').value });
      closeOv('adrNew'); toast('Enquiry saved.'); try{ if(typeof refreshAdmissionInquiries === 'function') await refreshAdmissionInquiries(); }catch(e){} paint();
    }catch(e){ toast(e.message); }
  };
  A.openEnq = async id => {
    const e = R.enq.find(x => x.id === id); if(!e) return;
    const L = R.cfg.lists; let logRows = []; try{ logRows = (await get('/api/retention/enquiries/' + encodeURIComponent(id) + '/log')).log || []; }catch(x){}
    const done = e.stage === 'Admitted', staff = (typeof staffList !== 'undefined' && Array.isArray(staffList)) ? staffList.map(nameOf) : [];
    overlay(`<h3 style="margin:0">${esc(e.studentName)} ${pill(e.stage)}</h3>
      <p class="adr-hint">${esc(e.parentName)} · ${esc(e.parentPhone)} · ${esc(e.applyingGrade || 'class not given')}${e.notes ? '<br>“' + esc(e.notes) + '”' : ''}</p>
      ${done ? '<div class="adr-note">This child is admitted. Nothing more to change.</div>' : `<div class="adr-f">
        <div class="adr-row"><label>Stage<select id="adrSt" onchange="ADR.stChange()">${opts(L.STAGES.filter(s => s !== 'Admitted'), e.stage)}</select></label>
          <label>Source<select id="adrSo">${opts(L.SOURCES, e.source, 'Not recorded')}</select></label></div>
        <div class="adr-row"><label>Next follow-up date<input type="date" id="adrNf" min="${today()}" value="${esc(e.nextFollowUp)}"></label>
          <label>Owner (who will follow up)<input id="adrOw" list="adrStaff" value="${esc(e.owner)}"><datalist id="adrStaff">${staff.map(n => `<option value="${esc(n)}">`).join('')}</datalist></label></div>
        <label id="adrLostW" style="display:${e.stage === 'Lost' ? 'grid' : 'none'}">Why was it lost?<select id="adrLo">${opts(L.LOST_REASONS, e.lostReason, 'Choose')}</select></label>
        <label>Referral code (if a parent referred them)<input id="adrRc" value="${esc(e.referralCode)}" placeholder="REF-XXXXXX" onchange="ADR.checkRef()"><small id="adrRcMsg"></small></label>
        <label>Note about this contact<textarea id="adrNo" rows="2" maxlength="400" placeholder="e.g. Visited with father, wants bus facility"></textarea></label></div>
        <div style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap">${R.can.create ? '<button class="btn btn-primary" onclick="ADR.saveTrack(\'' + esc(id) + '\')">Save</button>' : '<span class="adr-hint">You can view only.</span>'}
          ${R.can.create ? '<button class="btn btn-ghost" onclick="ADR.linkForm(\'' + esc(id) + '\')">✔ Admitted: link the student</button>' : ''}</div>`}
      <h4 style="margin:14px 0 4px">History</h4>${logRows.map(l => `<div class="adr-log"><b>${esc(l.action)}</b> — ${esc(l.note || '')} <small style="color:var(--ink-soft)">${esc(l.by || '')} · ${esc(String(l.at || '').slice(0, 16).replace('T', ' '))}</small></div>`).join('') || '<p class="adr-hint">No contact recorded yet.</p>'}`, 'adrEnq');
  };
  A.stChange = () => { const w = $('adrLostW'); if(w) w.style.display = $('adrSt').value === 'Lost' ? 'grid' : 'none'; };
  A.checkRef = async () => {
    const c = ($('adrRc').value || '').trim(), m = $('adrRcMsg'); if(!c){ m.textContent = ''; return; }
    try{ const d = await get('/api/retention/referral/check?code=' + encodeURIComponent(c)); m.textContent = d.valid ? `✔ Referred by the family of ${d.referrer} (${d.className || ''})` : '✖ This code is not valid'; }catch(e){ m.textContent = e.message; }
  };
  A.saveTrack = async id => {
    const b = { stage: $('adrSt').value, source: $('adrSo').value, owner: $('adrOw').value, nextFollowUp: $('adrNf').value, referralCode: ($('adrRc').value || '').trim().toUpperCase(), note: $('adrNo').value };
    if(b.stage === 'Lost') b.lostReason = $('adrLo').value;
    try{ await post('/api/retention/enquiries/' + encodeURIComponent(id) + '/track', b); closeOv('adrEnq'); toast('Saved.'); paint(); }catch(e){ toast(e.message); }
  };
  A.linkForm = async id => {
    try{ if(!R.students) R.students = (await get('/api/retention/students')).students || []; }catch(e){ toast(e.message); return; }
    overlay(`<h3 style="margin:0 0 4px">Link the admitted student</h3><p class="adr-hint">First add the child in Manage Student (the admission wizard), then pick the same child here. This closes the enquiry as <b>Admitted</b>.</p>
      <div class="adr-f"><label>Student<select id="adrLs"><option value="">Choose the student</option>${R.students.map(s => `<option value="${esc(s.id)}">${esc(s.name)} — ${esc(s.className || '')} (${esc(s.admissionNo || '')})</option>`).join('')}</select></label></div>
      <div style="text-align:right"><button class="btn btn-primary" onclick="ADR.admit('${esc(id)}')">Link and mark admitted</button></div>`, 'adrLink');
  };
  A.admit = async id => {
    const sid = $('adrLs').value; if(!sid){ toast('Choose the student.'); return; }
    try{ await post('/api/retention/enquiries/' + encodeURIComponent(id) + '/admit', { studentId: sid }); closeOv('adrLink'); closeOv('adrEnq'); toast('Marked as admitted.'); R.students = null; paint(); }catch(e){ toast(e.message); }
  };

  /* ---------- Funnel ---------- */
  async function tabFunnel(b){
    const q = R.from ? '?from=' + R.from : '', d = await get('/api/retention/funnel' + q); R.from = d.from; const f = d.funnel;
    const srcRows = Object.keys(f.bySource).sort((a, c) => f.bySource[c].total - f.bySource[a].total);
    b.innerHTML = `<div class="adr-bar">Counting enquiries received from <input type="date" value="${esc(d.from)}" onchange="ADR.from(this.value)"> (the school year starts 1 June)</div>
      <div class="adr-kpis"><div class="adr-kpi"><b>${f.total}</b><small>enquiries</small></div><div class="adr-kpi good"><b>${f.admitted}</b><small>admitted</small></div>
        <div class="adr-kpi"><b>${f.conversionPct}%</b><small>became admissions</small></div><div class="adr-kpi"><b>${f.open}</b><small>still open</small></div>
        <div class="adr-kpi"><b>${f.medianFirstReplyHours == null ? '—' : f.medianFirstReplyHours + ' h'}</b><small>typical time to first reply</small></div></div>
      <div class="adr-card"><h4>Where enquiries stand</h4>${bars(f.byStage, f.total)}</div>
      <div class="adr-card" style="overflow-x:auto"><h4>Which source brings admissions</h4><table class="adr-table"><thead><tr><th>Source</th><th>Enquiries</th><th>Admitted</th><th>Lost</th><th>Conversion</th></tr></thead><tbody>
        ${srcRows.map(k => `<tr><td>${esc(k)}</td><td>${f.bySource[k].total}</td><td>${f.bySource[k].admitted}</td><td>${f.bySource[k].lost}</td><td>${f.bySource[k].total ? Math.round(f.bySource[k].admitted / f.bySource[k].total * 100) : 0}%</td></tr>`).join('') || '<tr><td colspan="5">No data yet.</td></tr>'}</tbody></table>
        <p class="adr-hint">"Not recorded" means the source was not filled in. Ask the office to always choose a source.</p></div>
      <div class="adr-card"><h4>Why enquiries were lost</h4>${bars(f.lostReasons, Object.keys(f.lostReasons).reduce((s, k) => s + f.lostReasons[k], 0))}</div>`;
  }
  A.from = v => { R.from = v; paint(); };

  /* ---------- May leave ---------- */
  async function tabRisk(b){
    b.innerHTML = '<p class="adr-hint">Working it out from attendance, fees and marks…</p>';
    if(typeof window.siAttentionRows !== 'function'){ b.innerHTML = '<div class="adr-note">The early-warning list needs the Smart Insights page, which is not available for your login.</div>'; return; }
    let rows = []; try{ rows = await window.siAttentionRows(); }catch(e){ rows = []; }
    R.calls = new Map(((await get('/api/retention/calls')).calls || []).map(c => [c.studentId, c]));
    R.risk = rows;
    const need = rows.filter(r => { const c = R.calls.get(r.s.id); return !c || c.status.state === 'due' || c.status.state === 'risk'; }).length;
    b.innerHTML = `<div class="adr-kpis"><div class="adr-kpi ${need ? 'bad' : 'good'}"><b>${need}</b><small>need a call</small></div><div class="adr-kpi"><b>${rows.length}</b><small>children with 2 or more worries</small></div></div>
      <p class="adr-hint">These children show more than one worry at once (attendance, fees, marks). A friendly call from the class teacher or Principal before the admission season often keeps a family. Record what the parent said, so the next person knows.</p>
      <div class="adr-card" style="overflow-x:auto"><table class="adr-table"><thead><tr><th>Student</th><th>What we noticed</th><th>Parent</th><th>Last call</th><th></th></tr></thead><tbody>
      ${rows.slice(0, 150).map(r => { const c = R.calls.get(r.s.id), ph = r.s.fatherPhone || r.s.motherPhone || r.s.phone || r.s.guardianPhone || '';
        return `<tr><td><b>${esc(nameOf(r.s))}</b><small>${esc(r.s.className || '')} ${esc(r.s.section || '')} · ${esc(r.s.admissionNo || '')}</small></td>
        <td>${r.signals.map(x => `<div>${esc(x)}</div>`).join('')}</td><td>${esc(r.s.fatherName || r.s.motherName || '')}<small>${esc(ph || 'no phone')}</small></td>
        <td>${c ? `<b>${esc(c.outcome)}</b><small>${esc(dmy(String(c.at).slice(0, 10)))} ${c.note ? '· ' + esc(c.note) : ''}</small>${c.status.state === 'due' ? '<div class="adr-late">Call again</div>' : ''}` : '<span style="color:var(--ink-soft)">Not called yet</span>'}</td>
        <td style="white-space:nowrap">${R.can.create ? `<button class="btn btn-primary btn-sm" onclick="ADR.callForm('${esc(r.s.id)}')">Record call</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="5">No child shows more than one worry. Good news.</td></tr>'}</tbody></table></div>`;
  }
  A.callForm = async sid => {
    const s = stuById(sid), L = R.cfg.lists; let hist = []; try{ hist = (await get('/api/retention/calls/' + encodeURIComponent(sid))).calls || []; }catch(e){}
    overlay(`<h3 style="margin:0">Call: ${esc(nameOf(s))}</h3><p class="adr-hint">Ask kindly how the child is doing and whether anything is worrying the family. Do not ask for fees on this call.</p>
      <div class="adr-f"><label>Result of the call<select id="adrCo">${opts(L.CALL_OUTCOMES, '', 'Choose')}</select></label>
      <label>What did the parent say?<textarea id="adrCnote" rows="3" maxlength="300"></textarea></label>
      <label>Call again on (optional)<input type="date" id="adrCf" min="${today()}"></label></div>
      <div style="text-align:right"><button class="btn btn-primary" onclick="ADR.saveCall('${esc(sid)}')">Save call</button></div>
      <h4 style="margin:12px 0 4px">Earlier calls</h4>${hist.map(h => `<div class="adr-log"><b>${esc(h.outcome)}</b> — ${esc(h.note || '')} <small style="color:var(--ink-soft)">${esc(h.by || '')} · ${esc(String(h.at || '').slice(0, 10))}</small></div>`).join('') || '<p class="adr-hint">None yet.</p>'}`, 'adrCall');
  };
  A.saveCall = async sid => {
    try{ await post('/api/retention/calls', { studentId: sid, outcome: $('adrCo').value, note: $('adrCnote').value, followUp: $('adrCf').value }); closeOv('adrCall'); toast('Call saved.'); paint(); }catch(e){ toast(e.message); }
  };

  /* ---------- Why children leave ---------- */
  async function tabWhy(b){
    const q = [R.lfrom ? 'from=' + R.lfrom : '', R.lto ? 'to=' + R.lto : ''].filter(Boolean).join('&'), d = await get('/api/retention/leaving' + (q ? '?' + q : ''));
    R.leaving = d; R.lfrom = d.from; R.lto = d.to;
    b.innerHTML = `${d.missing.length ? `<div class="adr-note"><b>${d.missing.length} child(ren) have left without a reason recorded.</b> Please record the reason below, it is the most useful number for the school.</div>` : ''}
      <div class="adr-bar">From <input type="date" value="${esc(d.from)}" onchange="ADR.lf('lfrom',this.value)"> to <input type="date" value="${esc(d.to)}" onchange="ADR.lf('lto',this.value)"></div>
      <div class="adr-kpis"><div class="adr-kpi"><b>${d.total}</b><small>children left in this period</small></div></div>
      <div class="adr-card"><h4>Main reasons</h4>${bars(d.byReason, d.total)}</div>
      <div class="adr-card"><h4>Which classes lose children</h4>${bars(d.byClass, d.total)}</div>
      ${d.missing.length ? `<div class="adr-card" style="overflow-x:auto"><h4>Needs a reason</h4><table class="adr-table"><thead><tr><th>Student</th><th>Class</th><th>Status</th><th></th></tr></thead><tbody>${d.missing.map(m => `<tr><td><b>${esc(m.name)}</b><small>${esc(m.admissionNo || '')}</small></td><td>${esc(m.className || '')}</td><td>${esc(m.status)}</td><td>${R.can.create ? `<button class="btn btn-primary btn-sm" onclick="ADR.leaveForm('${esc(m.studentId)}','${esc(m.name)}')">Record reason</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="adr-card" style="overflow-x:auto"><h4>Children who left</h4><table class="adr-table"><thead><tr><th>Student</th><th>Class</th><th>Left on</th><th>Reason</th></tr></thead><tbody>${d.rows.map(r => `<tr><td><b>${esc(r.name)}</b><small>${esc(r.admissionNo || '')}</small></td><td>${esc(r.className || '')}</td><td>${esc(dmy(r.leftOn))}</td><td>${esc(r.reason)}${r.detail ? `<small>${esc(r.detail)}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="4">Nobody in this period.</td></tr>'}</tbody></table></div>`;
  }
  A.lf = (k, v) => { R[k] = v; paint(); };
  A.leaveForm = (sid, name) => {
    const L = R.cfg.lists;
    overlay(`<h3 style="margin:0">Why is ${esc(name)} leaving?</h3><p class="adr-hint">Choose the main reason. This is only used to improve the school, never to blame anyone.</p>
      <div class="adr-f"><label>Main reason<select id="adrLr">${opts(L.LEAVING_REASONS, '', 'Choose')}</select></label>
      <label>A few words (needed if you choose Other)<textarea id="adrLd" rows="2" maxlength="300"></textarea></label>
      <label>Date they left<input type="date" id="adrLo2" max="${today()}" value="${today()}"></label></div>
      <div style="text-align:right"><button class="btn btn-primary" onclick="ADR.saveLeave('${esc(sid)}')">Save</button></div>`, 'adrLeave');
  };
  A.saveLeave = async sid => {
    try{ await post('/api/retention/leaving', { studentId: sid, reason: $('adrLr').value, detail: $('adrLd').value, leftOn: $('adrLo2').value }); closeOv('adrLeave'); toast('Reason saved.'); paint(); }catch(e){ toast(e.message); }
  };

  /* ---------- Referrals ---------- */
  async function tabRef(b){
    R.rewards = await get('/api/retention/rewards'); const rw = R.rewards.rewards;
    const cnt = new Map((R.rewards.counts || []).map(c => [c.studentId, c.n]));
    const stIcon = { Pending: '#e08a00', Approved: '#2f6fed', Applied: '#2e9e5b', Rejected: '#8c93a3' };
    b.innerHTML = `<div class="adr-card"><h4>Find a family's referral code</h4><p class="adr-hint">Every current student has one code. Share it with the parent. When a new child comes with that code and is admitted, a reward appears below for Admin to approve. The discount itself is given in the Concession Center, so all fee checks still apply.</p>
        <div class="adr-bar"><input id="adrRs" placeholder="Type student name or admission no." list="adrRsl" style="min-width:260px"><datalist id="adrRsl">${allStudents().filter(s => !s.status || s.status === 'Active').slice(0, 800).map(s => `<option value="${esc(nameOf(s))} (${esc(s.admissionNo || '')})">`).join('')}</datalist>
        <button class="btn btn-primary" onclick="ADR.findCode()">Show code</button></div><div id="adrRsOut"></div></div>
      <div class="adr-card" style="overflow-x:auto"><h4>Rewards</h4><p class="adr-hint">Limit per reward: ₹${inr(R.rewards.rewardMax)} (change in Settings).</p>
        <table class="adr-table"><thead><tr><th>Referring family</th><th>New child</th><th>Status</th><th>Given</th><th></th></tr></thead><tbody>
        ${rw.map(r => `<tr><td><b>${esc(r.referrer)}</b><small>${esc(r.referrerClass || '')} · code ${esc(r.code)} · ${cnt.get(r.referrerId) || 0} referral(s)</small></td><td>${esc(r.newName)}<small>${esc(r.newClass || '')}</small></td>
        <td><span class="adr-pill" style="background:${stIcon[r.status]}">${esc(r.status)}</span>${r.note ? `<small>${esc(r.note)}</small>` : ''}</td>
        <td>${r.amount ? '₹' + inr(r.amount) + `<small>${esc(r.reference || '')}</small>` : '—'}</td>
        <td style="white-space:nowrap">${R.can.edit ? (r.status === 'Pending' ? `<button class="btn btn-primary btn-sm" onclick="ADR.rw('${esc(r.id)}','approve')">Approve</button> <button class="btn btn-ghost btn-sm" onclick="ADR.rwReject('${esc(r.id)}')">Reject</button>` : r.status === 'Approved' ? `<button class="btn btn-primary btn-sm" onclick="ADR.rwApply('${esc(r.id)}')">Record discount given</button> <button class="btn btn-ghost btn-sm" onclick="ADR.rwReject('${esc(r.id)}')">Reject</button>` : '') : ''}</td></tr>`).join('') || '<tr><td colspan="5">No referrals yet.</td></tr>'}</tbody></table></div>`;
  }
  A.findCode = async () => {
    const v = ($('adrRs').value || '').trim().toLowerCase(), out = $('adrRsOut');
    const s = allStudents().find(x => `${nameOf(x)} (${x.admissionNo || ''})`.toLowerCase() === v || String(x.admissionNo || '').toLowerCase() === v);
    if(!s){ out.innerHTML = '<div class="adr-note">Pick a student from the list.</div>'; return; }
    try{
      const d = await get('/api/retention/referral/code?studentId=' + encodeURIComponent(s.id));
      const msg = `Dear Parent, thank you for being part of ${school()}. If you know a family looking for a good school, please share this referral code with them: ${d.code}. Ask them to tell the office this code when they enquire.`;
      out.innerHTML = `<div class="adr-note"><b style="font-size:1.1rem;letter-spacing:.06em">${esc(d.code)}</b> — family of ${esc(d.name)} (${esc(d.className || '')})</div>
        <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="${esc(wa(s.fatherPhone || s.motherPhone || s.phone || '', msg))}">Send on WhatsApp</a>`;
    }catch(e){ out.innerHTML = `<div class="adr-note">${esc(e.message)}</div>`; }
  };
  A.rw = async (id, action) => { try{ await post('/api/retention/rewards/' + encodeURIComponent(id) + '/' + action, {}); toast('Done.'); paint(); }catch(e){ toast(e.message); } };
  A.rwReject = id => overlay(`<h3 style="margin:0 0 6px">Reject this reward</h3><div class="adr-f"><label>Reason<textarea id="adrRj" rows="2" maxlength="300"></textarea></label></div><div style="text-align:right"><button class="btn btn-primary" onclick="ADR.rwDo('${esc(id)}','reject')">Reject</button></div>`, 'adrRw');
  A.rwApply = id => overlay(`<h3 style="margin:0 0 4px">Record the discount that was given</h3><p class="adr-hint">First give the discount in the Concession Center (it has its own approval). Then write the amount and the reference here so the two can be matched. Maximum ₹${inr(R.rewards.rewardMax)}.</p>
    <div class="adr-f"><label>Amount given (₹)<input type="number" id="adrAm" min="1" max="${esc(R.rewards.rewardMax)}"></label><label>Concession Center reference or voucher no.<input id="adrRf" maxlength="60"></label></div>
    <div style="text-align:right"><button class="btn btn-primary" onclick="ADR.rwDo('${esc(id)}','apply')">Save</button></div>`, 'adrRw');
  A.rwDo = async (id, action) => {
    const body = action === 'reject' ? { note: $('adrRj').value } : { amount: Number($('adrAm').value), reference: $('adrRf').value };
    try{ await post('/api/retention/rewards/' + encodeURIComponent(id) + '/' + action, body); closeOv('adrRw'); toast('Saved.'); paint(); }catch(e){ toast(e.message); }
  };

  /* ---------- Strength ---------- */
  async function tabStr(b){
    const d = await get('/api/retention/strength'); R.strength = d; const t = d.total;
    const chg = v => v == null ? '—' : (v > 0 ? '+' + v : String(v));
    b.innerHTML = `<div class="adr-kpis"><div class="adr-kpi"><b>${t.current}</b><small>students now (${esc(d.year)})</small></div>
      <div class="adr-kpi"><b>${d.hasLastYear ? t.lastYear : '—'}</b><small>last year (${esc(d.previousYear)})</small></div>
      <div class="adr-kpi"><b>${t.capacity ? Math.max(0, t.capacity - t.current) : '—'}</b><small>seats left</small></div>
      <div class="adr-kpi"><b>${t.enquiries}</b><small>enquiries this year</small></div><div class="adr-kpi good"><b>${t.admitted}</b><small>admitted from enquiries</small></div></div>
      <div class="adr-card" style="overflow-x:auto"><table class="adr-table"><thead><tr><th>Class</th><th>Now</th><th>Seats</th><th>Filled</th><th>Last year</th><th>Change</th><th>Enquiries</th><th>Open</th><th>Admitted</th></tr></thead><tbody>
      ${d.rows.map(r => `<tr><td><b>${esc(r.className)}</b></td><td>${r.current}</td><td>${r.capacity || '—'}</td>
        <td>${r.capacity ? `<div class="adr-meter"><i style="width:${Math.min(100, Math.round(r.current / r.capacity * 100))}%"></i></div>` : '—'}</td>
        <td>${r.lastYear == null ? '—' : r.lastYear}</td><td style="color:${r.change < 0 ? '#b42318' : r.change > 0 ? '#2e9e5b' : 'inherit'}">${chg(r.change)}</td><td>${r.enquiries}</td><td>${r.openEnquiries}</td><td>${r.admitted}</td></tr>`).join('')}</tbody></table></div>
      <p class="adr-hint">Seats and last year's numbers are typed in Settings (last year is saved automatically from next year onwards). Classes with open enquiries but no seats left, or with falling numbers, need attention first.</p>`;
    if(typeof window.seAdmissionsCard === 'function') window.seAdmissionsCard(b);   // Spoken English add-on, when the school has it
  }

  /* ---------- Parent survey (results) ---------- */
  async function tabSurvey(b){
    const d = await get('/api/retention/survey/results'); R.survey = d; const o = d.overall;
    b.innerHTML = `<div class="adr-kpis"><div class="adr-kpi ${d.open ? 'good' : ''}"><b>${d.open ? 'Open' : 'Closed'}</b><small>${esc(d.term)} (change in Settings)</small></div><div class="adr-kpi"><b>${d.answered}</b><small>parents answered of ${d.parentLogins} parent logins</small></div></div>
      ${o.hidden ? `<div class="adr-note">Results are shown only when at least ${o.needed} parents have answered, so nobody can be identified. Now: ${o.responses}.</div>` : `
      <div class="adr-card"><h4>What parents say (average out of 4)</h4>${d.questions.map((q, i) => `<div style="display:flex;gap:8px;align-items:center;margin:5px 0"><span style="width:260px;font-size:.82rem">${esc(q.en)}</span><div class="adr-meter" style="flex:1"><i style="width:${Math.round(o.averages[i] / 4 * 100)}%;background:${o.averages[i] >= 3.2 ? '#2e9e5b' : o.averages[i] >= 2.5 ? '#e08a00' : '#d9534f'}"></i></div><b style="width:40px;text-align:right">${o.averages[i]}</b></div>`).join('')}
        <p><b>${o.recommendPct}%</b> of parents would recommend the school.</p></div>
      <div class="adr-card"><h4>By class</h4>${Object.keys(d.perClass).sort((a, c) => a.localeCompare(c, undefined, { numeric: true })).map(k => { const p = d.perClass[k]; return `<div class="adr-log"><b>${esc(k)}</b> — ${p.hidden ? `<span style="color:var(--ink-soft)">${p.responses} answer(s), not enough to show</span>` : `${p.recommendPct}% would recommend · ${p.responses} answers`}</div>`; }).join('')}</div>
      ${o.comments && o.comments.length ? `<div class="adr-card"><h4>Comments (no names)</h4>${o.comments.map(c => `<div class="adr-log">“${esc(c)}”</div>`).join('')}</div>` : ''}`}
      <p class="adr-hint">Parents answer from their portal home. Each parent can answer once per term. Answers are stored without any name or time.</p>`;
  }

  /* ---------- Settings ---------- */
  function tabSet(b){
    const s = R.cfg.settings, cl = classList(), extra = Object.keys(Object.assign({}, s.capacity, s.lastYear)).filter(k => cl.indexOf(k) < 0), all = cl.concat(extra);
    b.innerHTML = `<div class="adr-card"><h4>Rules</h4><div class="adr-f"><div class="adr-row">
        <label>Call within (hours)<input type="number" id="adrSh" min="1" max="168" value="${esc(s.followUpHours)}"></label>
        <label>Largest reward discount (₹)<input type="number" id="adrSr" min="0" max="100000" value="${esc(s.rewardMax)}"></label></div>
      <div class="adr-row"><label>Survey term name<input id="adrSt2" maxlength="40" value="${esc(s.term)}"></label><label>Least answers before results show<input type="number" id="adrSm" min="5" max="50" value="${esc(s.minResponses)}"></label></div>
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="adrSo2" ${s.surveyOpen ? 'checked' : ''}> Parent survey is open (parents see it on their portal home)</label></div></div>
      <div class="adr-card" style="overflow-x:auto"><h4>Seats and last year's strength, by class</h4><p class="adr-hint">Seats = the most students a class can take. Last year = how many students the class had last year (only needed once; from next year the ERP remembers it).</p>
      <table class="adr-table"><thead><tr><th>Class</th><th>Seats</th><th>Last year</th></tr></thead><tbody>${all.map((c, i) => `<tr><td>${esc(c)}</td><td><input type="number" min="0" max="5000" data-cap="${esc(c)}" value="${esc(s.capacity[c] || '')}" style="width:90px"></td><td><input type="number" min="0" max="5000" data-ly="${esc(c)}" value="${esc(s.lastYear[c] == null ? '' : s.lastYear[c])}" style="width:90px"></td></tr>`).join('')}</tbody></table></div>
      <button class="btn btn-primary" onclick="ADR.saveSet()">Save settings</button>`;
  }
  A.saveSet = async () => {
    const cap = {}, ly = {};
    document.querySelectorAll('[data-cap]').forEach(i => { if(i.value !== '') cap[i.getAttribute('data-cap')] = Number(i.value); });
    document.querySelectorAll('[data-ly]').forEach(i => { if(i.value !== '') ly[i.getAttribute('data-ly')] = Number(i.value); });
    try{
      const d = await put('/api/retention/settings', { followUpHours: Number($('adrSh').value), rewardMax: Number($('adrSr').value), term: $('adrSt2').value, minResponses: Number($('adrSm').value), surveyOpen: $('adrSo2').checked, capacity: cap, lastYear: ly });
      R.cfg.settings = d.settings; toast('Settings saved.'); paint();
    }catch(e){ toast(e.message); }
  };

  /* ---------- the transfer screen: a reason for leaving is required ---------- */
  function wrapTransfer(){
    if(typeof window.applyTransfers !== 'function' || window.applyTransfers.__adr) return;
    const orig = window.applyTransfers;
    const wrapped = async function(){
      const sel = $('adrTransferReason'), ids = Array.from(document.querySelectorAll('.pt-student-check:checked')).map(c => c.value);
      if(sel && ids.length && !sel.value){ toast('Choose the main reason for leaving first.'); return; }
      const reason = sel ? sel.value : '', detail = ($('adrTransferDetail') || {}).value || '';
      const r = await orig.apply(this, arguments);
      if(reason && ids.length){
        for(const id of ids){
          try{ const s = stuById(id); if(s && s.status === 'Transferred') await post('/api/retention/leaving', { studentId: id, reason, detail: detail || (($('ptTransferReason') || {}).value || ''), leftOn: ($('ptTransferDate') || {}).value || today() }); }catch(e){}
        }
      }
      return r;
    };
    wrapped.__adr = true; window.applyTransfers = wrapped;
    if(typeof window.renderPromoTransferBody === 'function' && !window.renderPromoTransferBody.__adr){
      const o = window.renderPromoTransferBody;
      window.renderPromoTransferBody = async function(){
        const r = await o.apply(this, arguments);
        try{
          const f = $('ptTransferReason');
          if(f && !$('adrTransferReason') && typeof isAddonOn === 'function' && isAddonOn('retention')){
            const box = document.createElement('div'); box.style.cssText = 'margin:8px 0';
            box.innerHTML = `<label style="font-size:.8rem;font-weight:600">Main reason for leaving <span style="color:#b42318">*</span><br><select id="adrTransferReason" style="padding:7px 9px;border:1px solid var(--border);border-radius:8px;min-width:260px"><option value="">Choose the reason</option>${(R.cfg ? R.cfg.lists.LEAVING_REASONS : ['Fee / cost','Moved to another place','Chose another school','Not happy with studies','Not happy with teachers or management','Transport problem','Health or family reason','Safety or discipline concern','Other']).map(x => `<option>${esc(x)}</option>`).join('')}</select></label>
              <input id="adrTransferDetail" maxlength="300" placeholder="A few words (needed if Other)" style="padding:7px 9px;border:1px solid var(--border);border-radius:8px;margin-left:6px;min-width:220px">`;
            f.parentNode.insertBefore(box, f.nextSibling);
          }
        }catch(e){}
        return r;
      };
      window.renderPromoTransferBody.__adr = true;
    }
  }

  /* ---------- parent portal cards: referral code and survey ---------- */
  const T = { en: { code: 'Your referral code', codeSub: 'Share this code with a family looking for a school. When their child joins, we thank you with a discount.', sv: 'Tell us how we are doing', svSub: 'A short survey for parents. It is anonymous.', open: 'Answer now', send: 'Send', thanks: 'Thank you!', pick: 'Please answer every question.' },
              te: { code: 'మీ రెఫరల్ కోడ్', codeSub: 'పాఠశాల కోసం చూస్తున్న కుటుంబంతో ఈ కోడ్ పంచుకోండి. వారి పిల్లవాడు చేరితే మేము మీకు డిస్కౌంట్ ఇస్తాము.', sv: 'మేము ఎలా ఉన్నామో చెప్పండి', svSub: 'తల్లిదండ్రుల కోసం చిన్న సర్వే. ఇది అనామకం.', open: 'ఇప్పుడు సమాధానం', send: 'పంపండి', thanks: 'ధన్యవాదాలు!', pick: 'దయచేసి అన్ని ప్రశ్నలకు సమాధానం ఇవ్వండి.' } };
  let SV = { q: [], words: {}, picks: [], te: false };
  const tr = k => T[SV.te ? 'te' : 'en'][k];
  async function portalCards(body){
    if(!body || !window.currentUser || currentUser.role !== 'Parent') return;
    css(); try{ SV.te = localStorage.getItem('portalLang') === 'te'; }catch(e){}
    const old = $('adrPortal'); if(old) old.remove();
    const box = document.createElement('div'); box.id = 'adrPortal';
    try{ const r = await get('/api/retention/my-referral'); (r.items || []).forEach(i => { box.innerHTML += `<div class="adr-banner"><div><b>${esc(tr('code'))}: <span style="letter-spacing:.06em">${esc(i.code)}</span></b><div class="adr-hint" style="margin:2px 0 0">${esc(tr('codeSub'))}</div></div></div>`; }); }catch(e){}
    try{ const d = await get('/api/retention/survey/open'); if(d && d.open && !d.answered){ SV.q = d.questions; SV.words = d.answerWords; SV.picks = []; box.innerHTML += `<div class="adr-banner"><div><b>${esc(tr('sv'))}</b><div class="adr-hint" style="margin:2px 0 0">${esc(tr('svSub'))}</div></div><button class="btn btn-primary" onclick="ADR.survey()">${esc(tr('open'))}</button></div>`; } }catch(e){}
    if(box.innerHTML) body.insertBefore(box, body.firstChild);
  }
  function surveyHtml(){
    return `<h2 style="margin:0 0 8px">${esc(tr('sv'))}</h2>${SV.q.map((q, i) => `<div style="padding:8px 0;border-bottom:1px solid var(--border)"><p style="margin:0 0 6px;font-weight:600;font-size:.9rem">${i + 1}. ${esc(SV.te ? q.te : q.en)}</p><div class="adr-ans">${[1, 2, 3, 4].map(n => `<button type="button" class="${SV.picks[i] === n ? 'on' : ''}" onclick="ADR.pick(${i},${n})">${esc(SV.words[n])}</button>`).join('')}</div></div>`).join('')}
      <div class="adr-f"><label>Anything else? (optional, no names please)<textarea id="adrSvc" rows="2" maxlength="300"></textarea></label></div>
      <div style="text-align:right"><button class="btn btn-primary" onclick="ADR.send()">${esc(tr('send'))}</button></div>`;
  }
  A.survey = () => overlay(surveyHtml(), 'adrSv');
  A.pick = (i, n) => { const c = ($('adrSvc') || {}).value || ''; SV.picks[i] = n; overlay(surveyHtml(), 'adrSv'); if($('adrSvc')) $('adrSvc').value = c; };
  A.send = async () => {
    if(SV.picks.length < SV.q.length || SV.picks.some(v => !v)){ toast(tr('pick')); return; }
    try{ await post('/api/retention/survey/submit', { answers: SV.picks, comment: ($('adrSvc') || {}).value || '' }); closeOv('adrSv'); const p = $('adrPortal'); if(p) p.remove(); toast(tr('thanks')); }catch(e){ toast(e.message); }
  };
  function wrapPortal(){
    if(typeof window.renderMyProfileBody !== 'function' || window.renderMyProfileBody.__adr) return;
    const o = window.renderMyProfileBody;
    window.renderMyProfileBody = async function(){ const r = await o.apply(this, arguments); try{ await portalCards($('myProfileBody')); }catch(e){} return r; };
    window.renderMyProfileBody.__adr = true;
  }
  wrapTransfer(); wrapPortal();
  window.addEventListener('load', () => { wrapTransfer(); wrapPortal(); });
})();
