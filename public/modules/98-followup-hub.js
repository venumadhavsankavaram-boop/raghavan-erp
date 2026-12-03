/* ===== Follow-up Hub (optional add-on) =====
   Management: one page showing every case handed to a teacher, whether the teacher has seen it, what they did, what is
   overdue, who needs a review, a scorecard per teacher, and children the system suggests (nothing is sent until you confirm).
   Teacher: a clear card on My Day with Seen / My plan / Done (a short note is required). Server: addons/followup-hub.js */
(function(){
  window.FU_HUB = true;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const role = () => { try{ return currentUser && currentUser.role; }catch(e){ return ''; } };
  const dmy = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
  const isoDay = v => { if(!v) return ''; const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(v)) ? v : String(v).replace(' ', 'T') + 'Z'); return isNaN(d) ? '' : d.toLocaleDateString('en-CA'); };
  const toast = m => { try{ showToast(m); }catch(e){} };
  const KIND = { academic: '📚 Academic', behaviour: '🧭 Behaviour', attendance: '📅 Attendance', encouragement: '🌟 Encouragement' };
  const canManage = () => { try{ return role() === 'Admin' || (!['Student', 'Parent', 'Teacher', 'Staff'].includes(role()) && typeof getParentDeskAccess === 'function' && getParentDeskAccess(role(), 'inputs', 'view') && getRoleViews(role()).includes('parentdesk')) || (['Teacher', 'Staff'].includes(role()) && typeof getParentDeskAccess === 'function' && getParentDeskAccess(role(), 'inputs', 'view')); }catch(e){ return false; } };
  const canAct = a => { try{ return role() === 'Admin' || (typeof getParentDeskAccess === 'function' && getParentDeskAccess(role(), 'inputs', a)); }catch(e){ return false; } };
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if(!r.ok){ const e = new Error(j.error || 'Something went wrong.'); e.planRestricted = !!j.planRestricted; throw e; } return j;
  }
  const S = { tab: 'attention', data: null, sug: null, busy: false, form: null, open: '' };

  function css(){
    if($('fuCss')) return; const st = document.createElement('style'); st.id = 'fuCss';
    st.textContent = `.fu-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.fu-tabs button{border:2px solid var(--line,#cfd6e6);background:var(--card,#fff);border-radius:99px;padding:6px 14px;cursor:pointer;color:inherit;font:inherit}.fu-tabs button.on{border-color:var(--teal,#188f86);background:rgba(24,143,134,.1);font-weight:700}
    .fu-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}.fu-kpi{background:var(--card,#fff);border:1px solid var(--line,#e3e7f0);border-radius:12px;padding:10px 12px}.fu-kpi b{display:block;font-size:1.5rem}
    .fu-case{background:var(--card,#fff);border:1px solid var(--line,#e3e7f0);border-left:6px solid #188f86;border-radius:12px;padding:10px 12px;margin:10px 0;min-width:0}.fu-case.late{border-left-color:#d63a5a}.fu-case.review{border-left-color:#d19a00}.fu-case.ok{border-left-color:#2e9e5b;opacity:.85}
    .fu-case small{opacity:.75}.fu-steps{display:flex;gap:4px;flex-wrap:wrap;margin:6px 0;font-size:.78rem}.fu-steps span{padding:2px 8px;border-radius:99px;background:rgba(0,0,0,.07)}.fu-steps span.on{background:#188f86;color:#fff}
    .fu-case textarea,.fu-case input,.fu-case select,.fu-form input,.fu-form select,.fu-form textarea{font:inherit;padding:6px;border-radius:8px;border:1px solid var(--line,#cfd6e6);box-sizing:border-box;max-width:100%}.fu-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px}
    .fu-t{width:100%;border-collapse:collapse;font-size:.9rem}.fu-t td,.fu-t th{padding:6px 5px;border-bottom:1px solid var(--line,#eef0f5);text-align:left}.fu-wrap{overflow-x:auto}`;
    document.head.appendChild(st);
  }
  /* One sidebar entry (Parent Desk) with two tabs when this add-on is on: the family desk and the follow-ups. */
  window.fuTabs = function(active){
    return `<div class="fu-tabs" style="margin:0 0 12px"><button class="${active === 'desk' ? 'on' : ''}" onclick="switchView('parentdesk')">👪 Family Desk</button><button class="${active === 'hub' ? 'on' : ''}" onclick="switchView('followup')">✅ Follow-ups${S.data && (S.data.counts.overdue + S.data.counts.awaitingReview) ? ` <span class="pd-badge pd-due">${S.data.counts.overdue + S.data.counts.awaitingReview}</span>` : ''}</button></div>`;
  };
  const STEPS = [['sent', 'Sent'], ['seen', 'Seen'], ['working', 'Plan'], ['done', 'Done'], ['reviewed', 'Reviewed']];
  function steps(c){
    const rank = { sent: 0, seen: 1, working: 2, done: 3, awaiting_review: 3, reviewed: 4, closed: 4 }[c.stage] || 0;
    return `<div class="fu-steps">${STEPS.map((x, i) => `<span class="${i <= rank ? 'on' : ''}">${x[1]}</span>`).join('')}</div>`;
  }
  function dueText(c){
    if(!c.active) return '';
    if(c.overdue) return `<b style="color:#d63a5a">Overdue by ${c.overdueBy} day${c.overdueBy === 1 ? '' : 's'}</b> (was due ${esc(dmy(c.due))})`;
    return `Due ${esc(dmy(c.due))}${c.dueAssumed ? ' <small>(date assumed)</small>' : ''}${c.daysToDue === 0 ? ' — today' : c.daysToDue === 1 ? ' — tomorrow' : ''}`;
  }

  /* ---------- management page ---------- */
  function caseCard(c){
    const cls = c.overdue ? 'late' : c.awaitingReview ? 'review' : (c.stage === 'closed' || c.stage === 'reviewed') ? 'ok' : '';
    const seen = c.seenAt ? `Seen by ${esc(c.staffName)} after ${c.seenHours} h` : (c.status === 'sent' ? `<b style="color:#d63a5a">Not opened yet${c.unseenDays ? ' (' + c.unseenDays + ' day' + (c.unseenDays === 1 ? '' : 's') + ')' : ''}</b>` : '');
    return `<div class="fu-case ${cls}" data-case="${esc(c.id)}"><b>${esc(c.studentName)}</b> (${esc(c.className)}-${esc(c.section)}) → <b>${esc(c.staffName)}</b> · ${esc(KIND[c.kind] || c.kind)}${c.priority === 'high' ? ' <span class="pd-badge pd-due">Important</span>' : ''}${c.reopened ? ` <span class="pd-badge pd-warn">sent back ${c.reopened}×</span>` : ''}
      <br><small>Raised ${esc(dmy(isoDay(c.createdAt)))} by ${esc(c.by)}${c.source === 'suggested' ? ' · from a suggestion' : ''} · ${dueText(c)}</small>${steps(c)}
      <div>${esc(c.text)}</div>
      ${seen ? `<div><small>${seen}</small></div>` : ''}
      ${c.planNote ? `<div><b>Teacher's plan:</b> ${esc(c.planNote)}</div>` : ''}
      ${c.reply ? `<div><b>Teacher did:</b> ${esc(c.reply)} <small>${c.doneOnTime === false ? '(finished late)' : ''}</small></div>` : ''}
      ${c.reviewStatus ? `<div><b>Review:</b> ${esc({ worked: 'Worked ✔', needs_more: 'Needs more', closed: 'Closed' }[c.reviewStatus])}${c.reviewNote ? ' — ' + esc(c.reviewNote) : ''} <small>(${esc(c.reviewedBy)})</small></div>` : ''}
      ${c.parentInformedOn ? `<div><small>Parent told on ${esc(dmy(c.parentInformedOn))}${c.parentNote ? ': ' + esc(c.parentNote) : ''}</small></div>` : ''}
      ${c.recheckDue ? '<div><span class="pd-badge pd-warn">Re-check due: has it stayed better?</span></div>' : ''}
      <div class="fu-row">
        ${c.awaitingReview && canAct('edit') ? `<button class="btn btn-primary btn-sm" data-act="review">Review…</button>` : ''}
        ${c.active && canAct('edit') ? `<button class="btn btn-ghost btn-sm" data-act="nudge">🔔 Remind teacher</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-act="evidence">📈 Attendance proof</button>
        <button class="btn btn-ghost btn-sm" data-act="history">🕘 Child's history</button>
        <span data-slot="${esc(c.id)}"></span>
      </div></div>`;
  }
  function pick(list){ return list.length ? list.map(caseCard).join('') : '<p style="opacity:.7">Nothing here.</p>'; }
  function draw(){
    const v = $('view-followup'); if(!v) return; css();
    const d = S.data;
    let body = '<p>Loading…</p>';
    if(S.err) body = `<div class="pd-card"><p style="margin:0">${esc(S.err)}</p></div>`;
    else if(d){
      const c = d.counts, cs = d.cases;
      const tabs = [['attention', `Needs attention (${c.overdue + c.unseen + c.awaitingReview})`], ['open', `All open (${c.open})`], ['review', `To review (${c.awaitingReview})`], ['done', 'Finished'], ['teachers', 'Teachers'], ['suggest', 'Suggested' + (S.sug ? ` (${S.sug.length})` : '')], ['due', `Parent follow-ups (${d.dueNotes.length + d.reminders.length})`]];
      const attention = cs.filter(x => x.overdue || x.awaitingReview || (x.status === 'sent' && x.unseenDays >= 1) || x.needsMore);
      let main = '';
      if(S.tab === 'attention') main = pick(attention.sort((a, b) => (b.overdueBy - a.overdueBy)));
      else if(S.tab === 'open') main = pick(cs.filter(x => x.active));
      else if(S.tab === 'review') main = pick(cs.filter(x => x.awaitingReview));
      else if(S.tab === 'done') main = pick(cs.filter(x => x.stage === 'reviewed' || x.stage === 'closed').slice(0, 60));
      else if(S.tab === 'teachers') main = `<div class="fu-wrap"><table class="fu-t"><tr><th>Teacher</th><th>Open</th><th>Overdue</th><th>To review</th><th>Done on time</th><th>Opened within 2 days</th><th>Avg days to finish</th><th>Worked</th></tr>${d.teachers.map(t => `<tr><td><b>${esc(t.staffName)}</b></td><td>${t.active}</td><td style="${t.overdue ? 'color:#d63a5a;font-weight:700' : ''}">${t.overdue}</td><td>${t.awaitingReview}</td><td>${t.onTimePct == null ? '—' : t.onTimePct + '%'}</td><td>${t.seenFastPct == null ? '—' : t.seenFastPct + '%'}</td><td>${t.avgDaysToDone == null ? '—' : t.avgDaysToDone}</td><td>${t.worked}</td></tr>`).join('') || '<tr><td colspan="8">No cases yet.</td></tr>'}</table></div><p><small>Use this as a conversation starter, not a verdict: a teacher with many hard cases will show more open items.</small></p>`;
      else if(S.tab === 'suggest') main = !S.sug ? '<p>Looking at attendance…</p>' : !S.sug.length ? '<p style="opacity:.8">No children need attention right now.</p>' : `<p><small>Based on attendance of the last 30 days. Nothing is sent until you press “Raise a case”.</small></p>` + S.sug.map(x => `<div class="fu-case"><b>${esc(x.studentName)}</b> (${esc(x.className)}-${esc(x.section)}) — ${esc(x.detail)} <div class="fu-row"><button class="btn btn-primary btn-sm" data-sug="${esc(x.studentId)}" data-detail="${esc(x.detail)}">Raise a case</button><button class="btn btn-ghost btn-sm" data-dismiss="${esc(x.studentId)}" data-reason="${esc(x.reason)}">Not needed (hide 14 days)</button></div></div>`).join('');
      else if(S.tab === 'due') main = (d.dueNotes.length ? '<h4>Office log follow-ups due</h4>' + d.dueNotes.map(n => `<div class="fu-case ${n.overdue ? 'late' : ''}"><b>${esc(n.studentName)}</b> (${esc(n.className)}-${esc(n.section)}) · follow up on ${esc(dmy(n.followUp))}<br>${esc(n.text)} <div class="fu-row"><button class="btn btn-ghost btn-sm" data-open-desk="${esc(n.studentId)}">Open in Parent Desk</button></div></div>`).join('') : '') + (d.reminders.length ? '<h4>Parent reminders scheduled</h4>' + d.reminders.map(r => `<div class="fu-case"><b>${esc(r.studentName)}</b> · will send on ${esc(dmy(r.sendOn))}<br>${esc(r.text)}</div>`).join('') : '') || '<p style="opacity:.7">No follow-ups due in the next 3 days.</p>';
      body = `<div class="fu-kpis">${[['Open', c.open], ['Overdue', c.overdue, c.overdue], ['Not opened', c.unseen, c.unseen], ['To review', c.awaitingReview], ['Sent back', c.needsMore]].map(k => `<div class="fu-kpi"${k[2] ? ' style="border-color:#d63a5a"' : ''}><b>${k[1]}</b>${k[0]}</div>`).join('')}</div>
        <div class="fu-tabs">${tabs.map(t => `<button data-tab="${t[0]}" class="${S.tab === t[0] ? 'on' : ''}">${esc(t[1])}</button>`).join('')}</div>${main}`;
    }
    v.innerHTML = `${window.fuTabs('hub')}<div class="topbar"><div><h1>Parent Desk · Follow-ups</h1><p style="margin:0;color:#667">Every concern handed to a teacher, with proof it was seen, planned, done and whether it worked. Cases not finished by the due date remind the teacher, and after 3 days late the Principal and Admin are told.</p></div>${canAct('create') ? '<button class="btn btn-primary" id="fuNew">➕ New case</button>' : ''}</div><div id="fuForm"></div>${body}`;
    if($('fuNew')) $('fuNew').onclick = () => { S.form = { q: '', student: null }; drawForm(); };
    v.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; if(S.tab === 'suggest') loadSug(); draw(); });
    v.querySelectorAll('[data-open-desk]').forEach(b => b.onclick = () => { try{ openParentDesk(b.dataset.openDesk); }catch(e){} });
    v.querySelectorAll('[data-sug]').forEach(b => b.onclick = () => { const x = S.sug.find(y => y.studentId === b.dataset.sug); S.form = { q: '', student: x.studentId, text: x.detail + '. Please speak to the child and the family and tell us what is stopping them from coming.', kind: 'attendance', source: 'suggested' }; drawForm(); window.scrollTo({ top: 0 }); });
    v.querySelectorAll('[data-dismiss]').forEach(b => b.onclick = async () => { try{ await api('POST', '/api/followup/suggestions/dismiss', { studentId: b.dataset.dismiss, reason: b.dataset.reason }); S.sug = S.sug.filter(x => x.studentId !== b.dataset.dismiss); draw(); }catch(e){ toast(e.message); } });
    v.querySelectorAll('.fu-case[data-case]').forEach(el => el.querySelectorAll('[data-act]').forEach(b => b.onclick = () => caseAct(el.dataset.case, b.dataset.act, el)));
    if(S.form) drawForm();
  }
  async function caseAct(id, act, el){
    const c = S.data.cases.find(x => x.id === id); const slot = el.querySelector(`[data-slot="${id}"]`);
    try{
      if(act === 'nudge'){ await api('PUT', `/api/followup/cases/${encodeURIComponent(id)}/nudge`, {}); toast('Reminder sent to ' + c.staffName + '.'); }
      else if(act === 'evidence'){ const e = await api('GET', `/api/followup/cases/${encodeURIComponent(id)}/evidence`); const p = x => x == null ? 'no data' : x + '%'; slot.innerHTML = `<div class="pd-note" style="flex-basis:100%">Attendance: before this case ${p(e.before)} → since ${esc(dmy(e.raisedOn))}: ${p(e.since)} (${e.sinceMarked} days marked) · last 30 days ${p(e.last30)}</div>`; }
      else if(act === 'history'){ const h = await api('GET', `/api/followup/child/${encodeURIComponent(c.studentId)}`); slot.innerHTML = `<div style="flex-basis:100%;max-height:260px;overflow:auto">${h.events.map(e => `<div class="pd-note"><small>${esc(dmy(isoDay(e.at)))} · ${esc(e.by)}</small><br>${esc(e.text)}</div>`).join('') || 'No history.'}</div>`; }
      else if(act === 'review'){
        slot.innerHTML = `<div style="flex-basis:100%"><select class="fuV"><option value="worked">It worked — close</option><option value="needs_more">Needs more — send back</option><option value="close">Close without result</option></select> <input class="fuN" placeholder="Note (required if sent back)" style="width:55%"> <label style="font-size:.85rem">New date <input type="date" class="fuD"></label> <label style="font-size:.85rem">Re-check on <input type="date" class="fuR"></label> <button class="btn btn-primary btn-sm fuGo">Save</button></div>`;
        slot.querySelector('.fuGo').onclick = async () => { try{ await api('PUT', `/api/followup/cases/${encodeURIComponent(id)}/review`, { verdict: slot.querySelector('.fuV').value, note: slot.querySelector('.fuN').value, newDue: slot.querySelector('.fuD').value, recheckOn: slot.querySelector('.fuR').value }); toast('Saved.'); load(); }catch(e){ toast(e.message); } };
      }
    }catch(e){ toast(e.message); }
  }
  function drawForm(){
    const box = $('fuForm'); if(!box) return; const f = S.form; if(!f){ box.innerHTML = ''; return; }
    let kid = null; try{ kid = students.find(s => s.id === f.student); }catch(e){}
    let opts = []; try{ const t = (typeof teacherChoicesForHub === 'function') ? teacherChoicesForHub(kid) : hubTeachers(kid); opts = t; }catch(e){}
    const hits = (!kid && f.q.trim().length >= 2) ? (() => { const q = f.q.toLowerCase(); try{ return students.filter(s => !s.status || String(s.status).toLowerCase() === 'active').filter(s => (s.firstName + ' ' + s.lastName + ' ' + (s.admissionNo || '')).toLowerCase().includes(q)).slice(0, 8); }catch(e){ return []; } })() : [];
    box.innerHTML = `<div class="pd-card fu-form" style="margin:12px 0;display:grid;gap:8px"><h4 style="margin:0">New follow-up case</h4>
      ${kid ? `<div><b>${esc(kid.lastName + ' ' + kid.firstName)}</b> (${esc(kid.className)}-${esc(kid.section)}) <button class="btn btn-ghost btn-sm" id="fuChg">change</button></div>` : `<input id="fuQ" placeholder="Search student name or admission number" value="${esc(f.q)}">${hits.map(s => `<button class="btn btn-ghost btn-sm" data-kid="${esc(s.id)}" style="text-align:left">${esc(s.lastName + ' ' + s.firstName)} · ${esc(s.className)}-${esc(s.section)}</button>`).join('')}`}
      ${kid ? `${opts.length ? opts.map(o => `<label style="font-size:.9rem"><input type="checkbox" class="fuT" value="${esc(o.id)}"> ${esc(o.label)}${o.noLogin ? ' <span class="pd-badge pd-warn">no login yet</span>' : ''}</label>`).join('') : '<p style="margin:0;opacity:.7">No class or subject teacher is assigned for this class yet.</p>'}
        <div class="fu-row"><select id="fuK">${Object.keys(KIND).map(k => `<option value="${k}"${f.kind === k ? ' selected' : ''}>${KIND[k]}</option>`).join('')}</select><label>Due by <input type="date" id="fuDue" value="${esc(f.due || new Date(Date.now() + 7 * 864e5).toLocaleDateString('en-CA'))}"></label><label><input type="checkbox" id="fuHi"> Important</label></div>
        <textarea id="fuTx" rows="3" placeholder="What should the teacher do or watch for?">${esc(f.text || '')}</textarea>
        <div class="fu-row"><label>Parent informed on <input type="date" id="fuPo"></label><input id="fuPn" placeholder="What the parent said (optional)" style="flex:1;min-width:160px"></div>
        <div class="fu-row"><button class="btn btn-primary btn-sm" id="fuSend">Send to the ticked teachers</button><button class="btn btn-ghost btn-sm" id="fuCancel">Cancel</button></div>` : '<div class="fu-row"><button class="btn btn-ghost btn-sm" id="fuCancel">Cancel</button></div>'}</div>`;
    const q = $('fuQ'); if(q){ q.oninput = () => { f.q = q.value; drawForm(); const n = $('fuQ'); if(n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }; }
    box.querySelectorAll('[data-kid]').forEach(b => b.onclick = () => { f.student = b.dataset.kid; drawForm(); });
    if($('fuChg')) $('fuChg').onclick = () => { f.student = null; f.q = ''; drawForm(); };
    if($('fuCancel')) $('fuCancel').onclick = () => { S.form = null; drawForm(); };
    if($('fuSend')) $('fuSend').onclick = async () => {
      if(S.busy) return; const staffIds = Array.from(box.querySelectorAll('.fuT:checked')).map(x => x.value);
      if(!staffIds.length) return toast('Tick at least one teacher.'); if(!($('fuTx').value || '').trim()) return toast('Please write what the teacher should do.');
      S.busy = true;
      try{
        const r = await api('POST', '/api/followup/cases', { studentId: f.student, staffIds, kind: $('fuK').value, due: $('fuDue').value, priority: $('fuHi').checked ? 'high' : 'normal', text: $('fuTx').value, parentInformedOn: $('fuPo').value, parentNote: $('fuPn').value, source: f.source });
        if(r.held){ toast('Sent for approval. The teachers have not been told yet.'); }
        else toast(r.noLogin && r.noLogin.length ? 'Saved, but ' + r.noLogin.join(', ') + ' has no login yet and will not see it.' : 'Sent.');
        S.form = null; S.sug = null; S.busy = false; await load(); if(S.tab === 'suggest') loadSug();
      }catch(e){ toast(e.message); S.busy = false; }
    };
  }
  function hubTeachers(s){
    const out = []; if(!s) return out;
    const ct = staffList.find(st => st.classTeacherClass === s.className && st.classTeacherSection === s.section && staffIsActive(st));
    if(ct) out.push({ id: ct.id, label: 'Class Teacher — ' + ct.firstName + ' ' + ct.lastName, noLogin: !ct.linkedUserId });
    subjectsList.filter(sub => sub.className === s.className).forEach(sub => subjectStaffForSection(sub, s.section).forEach(id => { const st = staffList.find(x => x.id === id && staffIsActive(x)); if(st && !out.some(o => o.id === st.id)) out.push({ id: st.id, label: sub.name + ' — ' + st.firstName + ' ' + st.lastName, noLogin: !st.linkedUserId }); }));
    return out;
  }
  async function load(){ try{ S.err = ''; S.data = await api('GET', '/api/followup/overview'); }catch(e){ S.err = e.message; } draw(); }
  async function loadSug(){ if(S.sug) return; try{ S.sug = await api('GET', '/api/followup/suggestions'); }catch(e){ S.sug = []; } if(S.tab === 'suggest') draw(); }

  /* ---------- the teacher's card on My Day ---------- */
  async function myDayCard(){
    try{
      if(role() !== 'Teacher' && role() !== 'Staff') return;
      const v = $('view-myday'); if(!v || v.style.display === 'none') return;
      const list = await api('GET', '/api/followup/mine'); const old = $('fuMine'); if(old) old.remove();
      if(!list.length) return; css();
      const open = list.filter(i => i.active);
      const d = document.createElement('div'); d.id = 'fuMine'; d.className = 'pd-card'; d.style.cssText = 'margin:0 0 14px;border-left:6px solid #d63a5a';
      d.innerHTML = `<h4>🎯 Follow-ups for your students ${open.length ? `<span class="pd-badge pd-due">${open.length} open</span>` : ''}</h4>` + list.slice(0, 12).map(i => `<div class="fu-case ${i.overdue ? 'late' : i.active ? '' : 'ok'}" data-id="${esc(i.id)}"><b>${esc(KIND[i.kind] || i.kind)}</b> · <b>${esc(i.studentName)}</b> (${esc(i.className)}-${esc(i.section)}) · from ${esc(i.by)}${i.priority === 'high' ? ' <span class="pd-badge pd-due">Important</span>' : ''}<br><small>${dueText(i) || (i.stage === 'awaiting_review' ? 'Done — waiting for review' : i.stage === 'closed' || i.stage === 'reviewed' ? 'Closed' : '')}</small>${steps(i)}<div>${esc(i.text)}</div>
        ${i.reviewStatus === 'needs_more' && i.active ? `<div class="pd-note late"><b>Sent back:</b> ${esc(i.reviewNote)}</div>` : ''}
        ${i.planNote ? `<div><b>Your plan:</b> ${esc(i.planNote)}</div>` : ''}${i.reply ? `<div><b>You did:</b> ${esc(i.reply)}</div>` : ''}
        ${i.active ? `<div class="fu-row"><input class="fuNote" placeholder="Your plan, or what you did" style="flex:1;min-width:180px"><button class="btn btn-ghost btn-sm" data-do="working">I'll do this — my plan</button><button class="btn btn-primary btn-sm" data-do="done">✔ Done</button></div>` : ''}</div>`).join('');
      v.insertBefore(d, v.firstChild.nextSibling || null);
      d.querySelectorAll('.fu-case[data-id]').forEach(el => el.querySelectorAll('[data-do]').forEach(b => b.onclick = async () => {
        try{ await api('PUT', `/api/followup/cases/${encodeURIComponent(el.dataset.id)}/act`, { action: b.dataset.do, note: el.querySelector('.fuNote').value }); toast(b.dataset.do === 'done' ? 'Thank you. The Principal has been told.' : 'Saved.'); myDayCard(); }catch(e){ toast(e.message); }
      }));
      list.filter(i => i.status === 'sent').forEach(i => api('PUT', `/api/followup/cases/${encodeURIComponent(i.id)}/act`, { action: 'seen' }).catch(() => {}));
    }catch(e){}
  }

  /* ---------- sidebar, view, wiring ---------- */
  function ensureShell(){
    if(!canManage() || ['Teacher', 'Staff'].includes(role())) return; css();
    const dash = $('view-dashboard');
    if(dash && !$('view-followup')){ const v = document.createElement('div'); v.id = 'view-followup'; v.style.display = 'none'; dash.parentNode.insertBefore(v, dash); }
  }
  const origSwitch = window.switchView;
  window.switchView = function(view){
    try{ ensureShell(); }catch(e){}
    if(view !== 'followup' || !$('view-followup')){
      const r = origSwitch.apply(this, arguments);
      if(view === 'myday'){ setTimeout(myDayCard, 900); setTimeout(myDayCard, 2800); }
      const v = $('view-followup'); if(v) v.style.display = 'none';
      
      return r;
    }
    const root = $('view-dashboard') ? $('view-dashboard').parentNode : null;
    if(root) Array.from(root.children).forEach(c => { if(c.id && c.id.indexOf('view-') === 0 && c.id !== 'view-followup') c.style.display = 'none'; });
    document.querySelectorAll('.sb-link.active').forEach(b => b.classList.remove('active'));
    const n = $('navParentDesk'); if(n) n.classList.add('active');
    $('view-followup').style.display = 'block';
    try{ closeMobileSidebar(); }catch(e){}
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    draw(); load();
  };
  if(typeof applyRolePermissions === 'function'){
    const o = applyRolePermissions;
    window.applyRolePermissions = function(){ const r = o.apply(this, arguments); try{ ensureShell(); }catch(e){} return r; };
  }
  setTimeout(() => { try{ ensureShell(); }catch(e){} }, 1600);
})();
