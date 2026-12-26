/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Approvals Center: "Decided" tab (read-only history).
   The Approvals Center lists what is WAITING for a decision. Once something is approved or rejected it left that
   list, and the only way to read it again was in each module. This adds a second tab, "Decided", with every
   approved or rejected item from the same sources: who asked, when, who decided, when, and any note.
   Nothing here can change a record; it only reads what the Approvals Center already loads.
   Who sees what is the same as the Waiting tab: Admin and Principal see leave, deletions and refunds; the
   other kinds follow the "approve" permission of that module (Roles & Permissions).
   ========================================================================== */
(function(){
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const SHOW_STEP = 40;
  let tab = 'waiting', cache = null, shown = SHOW_STEP;
  const flt = { kind: 'all', status: 'all', q: '', from: '', to: '' };

  // "2026-12-24T10:07:22.000Z" / "2026-12-24" -> "24 Dec 2026" (school time for full timestamps)
  function day(v){
    if(!v) return '';
    const s = String(v);
    let d = /T|\s\d{2}:/.test(s) ? new Date(s) : null;
    if(d && !isNaN(d)){
      try { return d.toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric', timeZone:'Asia/Kolkata' }); } catch(e){ /* fall through */ }
    }
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? (+m[3]) + ' ' + MON[+m[2] - 1] + ' ' + m[1] : s;
  }
  // Sortable / filterable calendar day in school time, "" when unknown
  function isoDay(v){
    if(!v) return '';
    const s = String(v);
    if(/T|\s\d{2}:/.test(s)){
      const d = new Date(s);
      if(!isNaN(d)){ try { return d.toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' }); } catch(e){ return d.toISOString().slice(0,10); } }
    }
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
  }
  const money = n => { try { return fmtMoney(Number(n) || 0); } catch(e){ return '₹' + (Number(n) || 0); } };
  const isApprover = r => ['Admin','Principal'].includes(r);
  const perm = (m) => { try { return !!getRolePermission(currentUser.role, m, 'approve'); } catch(e){ return false; } };
  const decidedWord = st => /reject/i.test(st) ? 'Rejected' : 'Approved';

  /* ---- build the list of decided items from every source this person may read ---- */
  async function build(){
    const out = [];
    const role = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.role : '';
    const get = async url => { try { const r = await fetch(url, { credentials:'same-origin' }); return r.ok ? await r.json() : []; } catch(e){ return []; } };

    if(isApprover(role)){
      const leaves = await get('/api/staff-leave-requests');
      const staff = (typeof staffList !== 'undefined' ? staffList : []);
      (Array.isArray(leaves) ? leaves : []).filter(r => r.status === 'Approved' || r.status === 'Rejected').forEach(r => {
        const st = staff.find(x => x.id === r.staffId);
        const own = st && st.linkedUserId && r.requestedBy && st.linkedUserId === r.requestedBy;
        const span = (typeof staffLeaveSpanLabel === 'function') ? staffLeaveSpanLabel(r) : (r.fromDate + (r.toDate && r.toDate !== r.fromDate ? ' to ' + r.toDate : ''));
        out.push({
          kind:'leave', icon:'🌴', title:'Staff leave', status:r.status,
          who: r.staffName || r.staffId, what: span + (r.reason ? ' — ' + r.reason : ''),
          askedBy: r.requestedByName || '', askedAt: r.requestedAt, by: r.decidedByName || '', at: r.decidedAt, note: r.decisionNote || '',
          flag: own ? ['ok','Applied by the staff member from their own login'] : (st && st.linkedUserId ? ['warn','Applied for them by ' + (r.requestedByName || 'the office') + ', not from their own login'] : null),
          open: r.staffId ? { fn:'openLeaveStatement', args:[r.staffId, String(r.fromDate || '').slice(0,7)], label:'Leave statement' } : null,
        });
      });
      const dels = await get('/api/deletion-requests');
      (Array.isArray(dels) ? dels : []).filter(r => r.status && !/^Pending/i.test(r.status)).forEach(r => {
        out.push({
          kind:'deletion', icon:'🗑️', title:'Deletion request', status:r.status,
          who: r.recordLabel || r.recordId, what: r.reason || '',
          askedBy: r.requestedByName || '', askedAt: r.requestedAt, by: r.decidedByName || r.firstApprovedByName || '', at: r.decidedAt || r.firstApprovedAt, note: r.decisionNote || '',
          flag: r.firstApprovedByName && r.decidedByName ? ['info','Step 2 by ' + r.firstApprovedByName + ' · final step by ' + r.decidedByName] : null,
        });
      });
      try {
        (typeof feeRefunds !== 'undefined' ? feeRefunds : []).filter(r => r.status === 'processed' || r.status === 'rejected').forEach(r => {
          out.push({
            kind:'refund', icon:'↩️', title:'Fee refund ' + (r.refundNo || ''), status: r.status === 'rejected' ? 'Rejected' : 'Approved',
            who: r.studentName || r.studentId, what: money(r.total) + (r.reasonCode ? ' — ' + r.reasonCode : '') + (r.note ? ' — ' + r.note : ''),
            askedBy: r.requestedBy || '', askedAt: r.requestedAt, by: r.approvedBy || r.rejectedBy || '', at: r.approvedAt || r.rejectedAt || '', note: r.rejectNote || r.rejectReason || '',
            flag: r.approvedBy && r.requestedBy && r.approvedBy === r.requestedBy ? ['warn','Approved by the same person who requested it'] : null,
          });
        });
      } catch(e){ /* refunds not loaded: skip this source */ }
    }

    // promotion / transfer / section change / inventory change requests (client-side list)
    try {
      const canPT = perm('promotransfer') || isApprover(role), canInv = perm('inventory') || isApprover(role);
      const LABEL = { promote:['🎓','Promotion request'], transfer:['🚌','Transfer request'], section:['🔀','Section change request'], inventory_item:['📦','Inventory change request'] };
      (typeof pendingApprovals !== 'undefined' ? pendingApprovals : []).filter(a => a.status === 'Approved' || a.status === 'Rejected').forEach(a => {
        if(!(a.type === 'inventory_item' ? canInv : canPT)) return;
        const L = LABEL[a.type] || ['📄','Request'];
        out.push({
          kind:'request', icon:L[0], title:L[1], status:a.status,
          who: '', what: a.explanation || '',
          askedBy: a.requestedBy || '', askedAt: a.requestDate, by: a.decidedBy || '', at: a.decidedAt || '', note: '',
          flag: a.decidedBy ? null : ['info','Decided before decisions were recorded, so the approver and date are not known'],
        });
      });
    } catch(e){ /* skip */ }

    // fee discounts (Admin)
    if(role === 'Admin'){
      try {
        (typeof groupedDiscountRows === 'function' ? groupedDiscountRows() : []).filter(r => r.status === 'Approved' || r.status === 'Rejected').forEach(r => {
          const s = (typeof students !== 'undefined' ? students : []).find(x => x.id === r.studentId);
          const rec = (r.records && r.records[0]) || {};
          out.push({
            kind:'discount', icon:'💸', title:'Fee discount', status:r.status,
            who: s ? ((s.lastName || '') + ' ' + (s.firstName || '')).trim() : r.studentId, what: r.note || r.type || '',
            askedBy: r.requestedBy || '', askedAt: rec.requestedDate, by: r.approvedBy || '', at: rec.approvedDate || '', note: '',
            flag: r.approvedBy && r.requestedBy && r.approvedBy === r.requestedBy ? ['warn','Approved by the same person who requested it'] : null,
          });
        });
      } catch(e){ /* skip */ }
    }

    // payroll (people who may approve staff records)
    if(perm('staff') || isApprover(role)){
      try {
        (typeof staffPayrollRecords !== 'undefined' ? staffPayrollRecords : []).filter(r => r.status === 'Approved').forEach(r => {
          const st = (typeof staffList !== 'undefined' ? staffList : []).find(x => x.id === r.staffId);
          out.push({
            kind:'payroll', icon:'💰', title:'Payroll', status:'Approved',
            who: st ? ((st.firstName || '') + ' ' + (st.lastName || '')).trim() : r.staffId, what: (r.month || '') + ' — net ' + money(r.netSalary),
            askedBy: '', askedAt: r.generatedDate, by: r.approvedBy || '', at: r.approvedDate || '', note: '', flag: null,
          });
        });
      } catch(e){ /* skip */ }
    }

    out.forEach(x => { x._day = isoDay(x.at) || isoDay(x.askedAt); });
    out.sort((a, b) => (b._day || '').localeCompare(a._day || ''));
    return out;
  }

  function matches(x){
    if(flt.kind !== 'all' && x.kind !== flt.kind) return false;
    if(flt.status !== 'all' && decidedWord(x.status) !== flt.status) return false;
    if(flt.from && (!x._day || x._day < flt.from)) return false;
    if(flt.to && (!x._day || x._day > flt.to)) return false;
    if(flt.q){
      const hay = [x.title, x.who, x.what, x.askedBy, x.by, x.note].join(' ').toLowerCase();
      if(!flt.q.toLowerCase().split(/\s+/).every(w => hay.includes(w))) return false;
    }
    return true;
  }

  const KINDS = [['all','All'],['leave','Staff leave'],['deletion','Deletions'],['refund','Refunds'],['request','Promotion / transfer / stock'],['discount','Fee discounts'],['payroll','Payroll']];
  const TONE = { ok:['#e6f6ec','#1d7a43','✔'], info:['#eaf1fb','#2c5b95','ℹ'], warn:['#fff3d6','#8a5a00','⚠'] };

  function card(x){
    const ok = decidedWord(x.status) === 'Approved';
    const pill = ok ? '<span class="pill" style="background:#dcfce7;color:#166534;">Approved</span>' : '<span class="pill" style="background:#fee2e2;color:#991b1b;">Rejected</span>';
    const f = x.flag ? (TONE[x.flag[0]] || TONE.info) : null;
    const rows = [
      x.who ? ['For', esc(x.who)] : null,
      x.what ? ['Details', esc(x.what)] : null,
      ['Asked by', esc(x.askedBy || '—') + (x.askedAt ? ' · ' + esc(day(x.askedAt)) : '')],
      [ok ? 'Approved by' : 'Rejected by', esc(x.by || 'not recorded') + (x.at ? ' · ' + esc(day(x.at)) : '')],
      x.note ? ['Note', esc(x.note)] : null,
    ].filter(Boolean);
    const openBtn = x.open && typeof window[x.open.fn] === 'function'
      ? `<button type="button" class="btn btn-ghost btn-sm" data-ah-open="${esc(x.open.fn)}" data-ah-args="${esc(JSON.stringify(x.open.args))}">${esc(x.open.label)}</button>` : '';
    return `<div class="approvals-item-card" style="flex-direction:column; align-items:stretch;">
      <div style="display:flex; gap:10px; align-items:flex-start;">
        <span style="font-size:1.15rem; line-height:1.3;">${x.icon}</span>
        <div style="flex:1; min-width:0;">
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;"><b>${esc(x.title)}</b> ${pill}</div>
          <div style="display:grid; grid-template-columns:minmax(90px,max-content) 1fr; gap:4px 12px; margin-top:8px; font-size:0.8rem;">
            ${rows.map(r => `<span style="color:var(--ink-soft);">${r[0]}</span><span style="min-width:0; overflow-wrap:anywhere;">${r[1]}</span>`).join('')}
          </div>
          ${f ? `<div style="font-size:0.76rem; padding:5px 9px; border-radius:8px; margin-top:8px; background:${f[0]}; color:${f[1]};">${f[2]} ${esc(x.flag[1])}</div>` : ''}
          ${openBtn ? `<div style="margin-top:8px;">${openBtn}</div>` : ''}
        </div>
      </div>
    </div>`;
  }

  function paintDecided(body){
    const list = (cache || []).filter(matches);
    const bar = `<div id="ahFilters" style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:12px; font-size:0.8rem;">
      <select id="ahKind" class="input" style="max-width:190px;">${KINDS.map(k => `<option value="${k[0]}"${flt.kind === k[0] ? ' selected' : ''}>${k[1]}</option>`).join('')}</select>
      <select id="ahStatus" class="input" style="max-width:130px;">${[['all','Approved + Rejected'],['Approved','Approved'],['Rejected','Rejected']].map(k => `<option value="${k[0]}"${flt.status === k[0] ? ' selected' : ''}>${k[1]}</option>`).join('')}</select>
      <label style="display:flex; align-items:center; gap:4px;">From <input type="date" id="ahFrom" class="input" value="${esc(flt.from)}"></label>
      <label style="display:flex; align-items:center; gap:4px;">To <input type="date" id="ahTo" class="input" value="${esc(flt.to)}"></label>
      <input type="search" id="ahQ" class="input" placeholder="Search a name, reason…" value="${esc(flt.q)}" style="flex:1; min-width:140px;">
    </div>`;
    const count = `<div style="font-size:0.78rem; color:var(--ink-soft); margin-bottom:8px;">${list.length} decided item${list.length === 1 ? '' : 's'}${list.length > shown ? ' · showing the latest ' + shown : ''}. This page only shows records; nothing can be changed here.</div>`;
    const cards = list.slice(0, shown).map(card).join('');
    const more = list.length > shown ? `<div style="text-align:center; margin:10px 0;"><button type="button" class="btn btn-ghost btn-sm" id="ahMore">Show ${Math.min(SHOW_STEP, list.length - shown)} more</button></div>` : '';
    body.innerHTML = bar + count + (cards || `<div class="empty-state"><b>Nothing decided yet</b>${cache && cache.length ? 'No item matches these filters.' : 'Approved and rejected items will appear here.'}</div>`) + more;
    const rerun = () => { shown = SHOW_STEP; paintDecided(body); };
    const bind = (id, ev, fn) => { const el = document.getElementById(id); if(el) el.addEventListener(ev, fn); };
    bind('ahKind', 'change', e => { flt.kind = e.target.value; rerun(); });
    bind('ahStatus', 'change', e => { flt.status = e.target.value; rerun(); });
    bind('ahFrom', 'change', e => { flt.from = e.target.value; rerun(); });
    bind('ahTo', 'change', e => { flt.to = e.target.value; rerun(); });
    let t = null;
    bind('ahQ', 'input', e => { const v = e.target.value; clearTimeout(t); t = setTimeout(() => { flt.q = v; shown = SHOW_STEP; paintDecided(body); const el = document.getElementById('ahQ'); if(el){ el.focus(); el.setSelectionRange(v.length, v.length); } }, 250); });
    bind('ahMore', 'click', () => { shown += SHOW_STEP; paintDecided(body); });
    body.querySelectorAll('[data-ah-open]').forEach(b => b.addEventListener('click', () => {
      const fn = window[b.getAttribute('data-ah-open')]; let args = []; try { args = JSON.parse(b.getAttribute('data-ah-args') || '[]'); } catch(e){ /* none */ }
      if(typeof fn === 'function'){ try { closeApprovalsCenter(); } catch(e){ /* ignore */ } fn.apply(null, args); }
    }));
  }

  async function renderDecided(){
    const body = document.getElementById('approvalsCenterBody'); if(!body) return;
    body.innerHTML = '<div class="empty-state"><b>Loading…</b></div>';
    cache = await build();
    if(tab !== 'decided') return;      // the person switched back while it was loading
    paintDecided(body);
  }

  /* Roles & Permissions row "Approvals centre: Decided list". Admin and Principal always; any other role follows its saved tick,
     and a role that has no saved choice yet keeps the list (it only ever shows decisions that role is allowed to approve). */
  function canSeeDecided(){
    try{
      if(typeof currentUser === 'undefined' || !currentUser) return false;
      if(['Admin','Principal'].includes(currentUser.role)) return true;
      const ov = (typeof findRoleOverride === 'function') ? findRoleOverride(currentUser.role) : null;
      if(ov && ov.permissions && ov.permissions.approvals_decided !== undefined) return !!ov.permissions.approvals_decided.view;
      return true;
    }catch(e){ return true; }
  }

  function ensureTabs(){
    const body = document.getElementById('approvalsCenterBody'); if(!body) return;
    if(!canSeeDecided()){ tab = 'waiting'; const old = document.getElementById('approvalsTabs'); if(old) old.remove(); return; }
    let bar = document.getElementById('approvalsTabs');
    if(!bar){
      bar = document.createElement('div'); bar.id = 'approvalsTabs';
      bar.className = 'mf-tabs'; bar.style.cssText = 'margin-bottom:14px;';
      bar.innerHTML = '<button type="button" class="mf-tab" id="apTabWaiting">Waiting</button><button type="button" class="mf-tab" id="apTabDecided">Decided</button>';
      body.parentNode.insertBefore(bar, body);
      document.getElementById('apTabWaiting').addEventListener('click', () => switchTab('waiting'));
      document.getElementById('apTabDecided').addEventListener('click', () => switchTab('decided'));
    }
    ['waiting','decided'].forEach(t => { const b = document.getElementById('apTab' + (t === 'waiting' ? 'Waiting' : 'Decided')); if(b) b.classList.toggle('active', tab === t); });
  }

  function switchTab(t){
    if(t === 'decided' && !canSeeDecided()) t = 'waiting';
    tab = t; ensureTabs();
    if(t === 'decided') renderDecided(); else origRender();
  }

  const origRender = window.renderApprovalsCenterModal;
  const origOpen = window.openApprovalsCenter;
  if(typeof origRender !== 'function' || typeof origOpen !== 'function') return;   // nothing to extend
  window.renderApprovalsCenterModal = function(){
    ensureTabs();
    if(tab === 'decided') return renderDecided();
    return origRender.apply(this, arguments);
  };
  window.openApprovalsCenter = function(){
    tab = 'waiting'; shown = SHOW_STEP; cache = null;
    const r = origOpen.apply(this, arguments);
    ensureTabs();
    return r;
  };
  window.__approvalsHistory = { build, matches, day, isoDay, flt };   // used by the tests
})();
