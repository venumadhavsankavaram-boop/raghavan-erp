/* ===== Parent Desk: one screen for a parent's visit or call =====
   Type a child's name, admission number, parent name or phone. The page shows that child and every sibling, with
   fees (same numbers as Manage Fee), attendance, marks, the parent's inbox messages, notices sent to the family, and the
   office's own call / visit / complaint log with follow-up dates. Read-only apart from the log and the inputs to teachers: nothing here changes a
   student, a fee or a mark. Fee actions open the screens that already exist. The log is kept on the server
   (/api/parent-desk/notes in server.js); entries are closed, never deleted. */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const role = () => { try{ return currentUser && currentUser.role; }catch(e){ return ''; } };
  // Who may open the Parent Desk is set in Roles & Permissions ("Parent Desk" and its sub-permissions). Admin and Principal have it by default.
  // It also needs Manage Student → View, because the student list comes from there.
  const allowed = () => { try{ return !['Student', 'Parent'].includes(role()) && getRoleViews(role()).includes('parentdesk') && getRoleViews(role()).includes('admissions'); }catch(e){ return false; } };
  const can = (sub, act) => { try{ return role() === 'Admin' || (typeof getParentDeskAccess === 'function' ? getParentDeskAccess(role(), sub, act || 'view') : false); }catch(e){ return false; } };
  const noAccess = t => `<div class="pd-card" style="opacity:.75"><h4>${t}</h4><p style="margin:4px 0">Not available for your login. The Admin can allow it in Roles &amp; Permissions.</p></div>`;
  const money = n => typeof fmtMoney === 'function' ? fmtMoney(n) : '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const dmy = iso => /^\d{4}-\d{2}-\d{2}/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
  const today = () => typeof localISODate === 'function' ? localISODate() : new Date().toISOString().slice(0, 10);
  const name = s => (s.lastName + ' ' + s.firstName).trim();
  const phoneOf = s => String(s.fatherPhone || s.motherPhone || s.guardianPhone || '').replace(/\D/g, '').slice(-10);
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if(!r.ok) throw new Error(j.error || 'Something went wrong.'); return j;
  }
  const toast = m => { try{ showToast(m); }catch(e){} };

  const S = { q: '', picked: '', active: '', kids: [], notes: [], inputs: [], concerns: null, rems: [], busy: false };
  const isMgr = () => can('inputs');

  function css(){
    if($('pdCss')) return; const st = document.createElement('style'); st.id = 'pdCss';
    st.textContent = `.pd-search{position:relative;max-width:640px}.pd-search input{width:100%;box-sizing:border-box;padding:13px 16px;font-size:1.05rem;border:2px solid var(--line,#cfd6e6);border-radius:14px;background:var(--card,#fff);color:inherit}
    .pd-res{position:absolute;left:0;right:0;top:100%;z-index:20;background:var(--card,#fff);border:1px solid var(--line,#cfd6e6);border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.15);margin-top:4px;max-height:60vh;overflow:auto}
    .pd-res button{display:flex;width:100%;gap:10px;justify-content:space-between;align-items:center;text-align:left;border:0;background:none;padding:10px 14px;border-bottom:1px solid var(--line,#eef0f5);cursor:pointer;color:inherit;font:inherit}.pd-res button:hover{background:rgba(24,143,134,.08)}
    .pd-res small{display:block;opacity:.7}.pd-badge{padding:2px 9px;border-radius:99px;font-size:.78rem;font-weight:700;white-space:nowrap}.pd-ok{background:#dff5e8;color:#136b3a}.pd-due{background:#fde2e2;color:#a31919}.pd-warn{background:#fff1cf;color:#8a5a00}
    .pd-head{display:flex;gap:14px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin:14px 0}.pd-big{font-size:1.6rem;font-weight:800}
    .pd-fam{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.pd-fam button{border:2px solid var(--line,#cfd6e6);background:var(--card,#fff);border-radius:12px;padding:8px 12px;cursor:pointer;color:inherit;font:inherit;text-align:left}.pd-fam button.on{border-color:var(--teal,#188f86);background:rgba(24,143,134,.08)}
    .pd-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}.pd-card{background:var(--card,#fff);border:1px solid var(--line,#e3e7f0);border-radius:14px;padding:14px;min-width:0}.pd-card h4{margin:0 0 8px}
    .pd-card table{width:100%;border-collapse:collapse;font-size:.88rem}.pd-card td,.pd-card th{padding:5px 4px;text-align:left;border-bottom:1px solid var(--line,#eef0f5)}.pd-row{display:flex;justify-content:space-between;gap:8px;padding:3px 0;font-size:.9rem}
    .pd-act{display:flex;gap:8px;flex-wrap:wrap}.pd-note{border-left:4px solid var(--teal,#188f86);padding:6px 10px;margin:8px 0;background:rgba(24,143,134,.05);border-radius:0 8px 8px 0;font-size:.9rem}.pd-note.closed{opacity:.6;border-color:#999}.pd-note.late{border-color:#d63a5a}
    .pd-chip{display:inline-block;margin:2px 4px 2px 0;padding:2px 8px;border-radius:8px;background:rgba(0,0,0,.06);font-size:.8rem}`;
    document.head.appendChild(st);
  }

  /* ---------- finding a family ---------- */
  function familyOf(s){ try{ return getFamilyIds(s).map(id => students.find(x => x.id === id)).filter(Boolean); }catch(e){ return [s]; } }
  function search(q){
    q = q.trim().toLowerCase(); if(q.length < 2) return [];
    const digits = q.replace(/\D/g, '');
    const hits = students.filter(s => {
      const hay = [name(s), s.firstName + ' ' + s.lastName, s.admissionNo, s.rollNo, s.fatherName, s.motherName, s.guardianName, s.className + ' ' + s.section].join(' ').toLowerCase();
      if(hay.includes(q)) return true;
      return digits.length >= 4 && [s.fatherPhone, s.motherPhone, s.guardianPhone].some(p => String(p || '').replace(/\D/g, '').includes(digits));
    });
    const act = s => { try{ return isActive(s) ? 0 : 1; }catch(e){ return 0; } };
    return hits.sort((a, b) => act(a) - act(b) || name(a).localeCompare(name(b))).slice(0, 12);
  }
  function dueBadge(s){
    try{ const d = typeof feeDueSnapshot === 'function' ? feeDueSnapshot(s) : null;
      if(!d) return '<span class="pd-badge pd-ok">No dues</span>';
      return `<span class="pd-badge ${d.overdue > 0 ? 'pd-due' : 'pd-warn'}">${money(d.total)} due</span>`; }catch(e){ return ''; }
  }
  function showResults(){
    const box = $('pdRes'); if(!box) return;
    const hits = search(S.q);
    if(!hits.length){ box.innerHTML = S.q.trim().length >= 2 ? '<div style="padding:12px 14px;opacity:.7">No match. Try the admission number, a parent name or a phone number.</div>' : ''; return; }
    box.innerHTML = hits.map(s => `<button data-id="${esc(s.id)}"><span><b>${esc(name(s))}</b> · ${esc(s.className)}-${esc(s.section)}<small>Adm ${esc(s.admissionNo || '—')} · ${esc(s.fatherName || s.motherName || '')} ${esc(s.fatherPhone || s.motherPhone || '')}${(() => { try{ return isActive(s) ? '' : ' · INACTIVE'; }catch(e){ return ''; } })()}</small></span>${dueBadge(s)}</button>`).join('');
    box.querySelectorAll('button').forEach(b => b.onclick = () => pick(b.dataset.id));
  }

  /* ---------- loading one family ---------- */
  async function loadFamily(s){
    S.kids = familyOf(s); S.picked = s.id; if(!S.kids.some(k => k.id === S.active)) S.active = s.id;
    const ids = S.kids.map(k => k.id).join(',');
    const jobs = [ensureDataLoaded('payments', loadPaymentsData), ensureDataLoaded('attendanceRecords', loadAttendanceRecordsData), ensureDataLoaded('examResults', loadExamResultsData)];
    const [notes, concerns, msgs, inputs, rems] = await Promise.all([
      can('log') ? api('GET', '/api/parent-desk/notes?studentIds=' + encodeURIComponent(ids)).catch(() => []) : Promise.resolve([]),
      can('messages') ? fetch('/api/concerns/inbox').then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null),
      can('messages') ? fetch('/api/comms-messages').then(r => r.ok ? r.json() : []).catch(() => []) : Promise.resolve([]),
      can('inputs') ? api('GET', '/api/teacher-inputs?studentIds=' + encodeURIComponent(ids)).catch(() => []) : Promise.resolve([]),
      can('remind') ? api('GET', '/api/parent-reminders?studentIds=' + encodeURIComponent(ids)).catch(() => []) : Promise.resolve([]),
    ]);
    await Promise.all(jobs).catch(() => {});
    S.notes = Array.isArray(notes) ? notes : []; S.inputs = Array.isArray(inputs) ? inputs : []; S.rems = Array.isArray(rems) ? rems : []; S.concerns = concerns; S.msgs = Array.isArray(msgs) ? msgs : [];
  }
  async function pick(id){
    const s = students.find(x => x.id === id); if(!s) return;
    S.active = id; S.q = name(s); const box = $('pdRes'); if(box) box.innerHTML = '';
    const out = $('pdOut'); if(out) out.innerHTML = '<div class="pd-card">Loading the family…</div>';
    try{ await loadFamily(s); }catch(e){ toast(e.message); }
    drawFamily();
  }

  /* ---------- the family screen ---------- */
  function feeCard(s){
    if(!can('fees')) return noAccess('💰 Fees');
    let r; try{ r = computePendingFeeRows(s); }catch(e){ return '<div class="pd-card"><h4>💰 Fees</h4>Could not read the fees.</div>'; }
    const d = typeof feeDueSnapshot === 'function' ? feeDueSnapshot(s) : null;
    const pays = payments.filter(p => p.studentId === s.id && !p.voided).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6);
    return `<div class="pd-card"><h4>💰 Fees</h4>
      <div class="pd-row"><span>Balance due</span><b class="pd-big" style="color:${d ? '#c0213f' : '#136b3a'}">${money(r.totalPendingOutstanding || 0)}</b></div>
      ${d ? `<div class="pd-row"><span>${d.overdue > 0 ? '<b style="color:#c0213f">Overdue</b>' : 'Next due'}</span><span>${d.overdue > 0 ? money(d.overdue) + ' · ' + d.days + ' day' + (d.days === 1 ? '' : 's') + ' late' : esc(dmy(d.next))}</span></div>` : ''}
      ${(r.pendingRows || []).length ? `<table><tr><th>Fee</th><th>Total</th><th>Paid</th><th>Owes</th></tr>${r.pendingRows.map(x => `<tr><td>${esc(x.label)}</td><td>${money(x.total)}</td><td>${money(x.paid)}</td><td><b>${money(x.outstanding + (x.lateFee || 0))}</b></td></tr>`).join('')}</table>` : '<p style="margin:6px 0">Everything is paid. ✅</p>'}
      <div style="margin-top:8px"><b>Recent payments</b></div>
      ${pays.length ? `<table>${pays.map(p => `<tr><td>${esc(dmy(p.date))}</td><td>${esc(p.receiptNo || '')}</td><td>${esc(p.mode || '')}</td><td>${money(p.amount)}</td></tr>`).join('')}</table>` : '<p style="margin:4px 0;opacity:.7">No payment recorded yet.</p>'}
      <div class="pd-act" style="margin-top:10px">${(r.totalPendingOutstanding || 0) > 0 ? `<button class="btn btn-primary btn-sm" data-do="collect">Collect payment</button><button class="btn btn-secondary btn-sm" data-do="alert">Send fee alert</button>` : ''}</div></div>`;
  }
  function attCard(s){
    if(!can('academics')) return noAccess('📅 Attendance');
    let all, mon; try{ all = computeAttendanceStats(s.id); const first = today().slice(0, 8) + '01'; mon = computeAttendanceStats(s.id, first); }catch(e){ return ''; }
    const absent = attendanceRecords.filter(r => r.studentId === s.id && r.status === 'Absent').map(r => r.date).filter((d, i, a) => a.indexOf(d) === i).sort().reverse().slice(0, 8);
    const cls = p => p >= 85 ? 'pd-ok' : p >= ((typeof attSettings === 'object' && attSettings && attSettings.threshold) || 75) ? 'pd-warn' : 'pd-due';
    return `<div class="pd-card"><h4>📅 Attendance</h4>
      <div class="pd-row"><span>This month</span><span class="pd-badge ${cls(mon.pct)}">${mon.total ? mon.pct + '%' : '—'}</span></div>
      <div class="pd-row"><span>Whole year</span><span class="pd-badge ${cls(all.pct)}">${all.total ? all.pct + '%' : '—'}</span></div>
      <div class="pd-row"><span>Present / Absent / Leave</span><span>${fmtAttDays(all.present + all.late)} / ${fmtAttDays(all.absent)} / ${fmtAttDays(all.leave)}</span></div>
      <div style="margin-top:6px"><b>Recent absences</b></div>${absent.length ? absent.map(d => `<span class="pd-chip">${esc(dmy(d))}</span>`).join('') : '<p style="margin:4px 0;opacity:.7">None recorded.</p>'}</div>`;
  }
  function marksCard(s){
    if(!can('academics')) return '';
    const exams = (typeof examDefs !== 'undefined' ? examDefs : []).filter(ex => examResults.some(r => r.examId === ex.id && r.studentId === s.id));
    if(!exams.length) return '<div class="pd-card"><h4>📝 Marks</h4><p style="opacity:.7;margin:0">No marks entered yet.</p></div>';
    return `<div class="pd-card"><h4>📝 Marks</h4>${exams.slice(-4).reverse().map(ex => {
      const rows = examResults.filter(r => r.examId === ex.id && r.studentId === s.id);
      return `<div style="margin-bottom:8px"><div class="pd-row"><b>${esc(ex.name)}</b><button class="btn btn-ghost btn-sm" data-card="${esc(ex.id)}">Marks card</button></div>${rows.map(r => `<span class="pd-chip">${esc(r.subject)} <b>${r.absent ? 'AB' : esc(r.marks == null || r.marks === '' ? '—' : r.marks)}</b></span>`).join('')}</div>`;
    }).join('')}</div>`;
  }
  function msgCard(kids){
    if(!can('messages')) return noAccess('✉️ Messages');
    const ids = new Set(kids.map(k => k.id));
    let html = '';
    if(S.concerns === null) html += '<p style="opacity:.7;margin:0 0 6px">Inbox messages are not available for your login.</p>';
    else {
      const list = S.concerns.filter(c => ids.has(c.studentId)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 6);
      html += list.length ? list.map(c => `<div class="pd-note ${c.status === 'Resolved' ? 'closed' : ''}"><b>${esc(kids.find(k => k.id === c.studentId) ? name(kids.find(k => k.id === c.studentId)) : c.studentName)}</b> → ${esc(c.recipientName || c.recipientType)} · ${esc(dmy(String(c.createdAt).slice(0, 10)))} · <i>${esc(c.status || '')}</i><br>${esc(c.message)}${c.replyMessage ? `<br><b>Reply:</b> ${esc(c.replyMessage)}` : ''}</div>`).join('') : '<p style="opacity:.7;margin:0 0 6px">No messages from this family.</p>';
    }
    const sent = (S.msgs || []).filter(m => kids.some(k => { try{ return nbxVisibleToStudent(m, k); }catch(e){ return false; } })).sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || ''))).slice(0, 4);
    html += `<div style="margin-top:8px"><b>Sent to the family</b></div>` + (sent.length ? sent.map(m => `<div style="font-size:.85rem;padding:2px 0">• ${esc(m.title || m.subject || 'Notice')} <span style="opacity:.6">${esc(String(m.date || m.createdAt || '').slice(0, 10))}</span></div>`).join('') : '<p style="opacity:.7;margin:4px 0">Nothing sent lately.</p>');
    return `<div class="pd-card"><h4>✉️ Messages</h4>${html}</div>`;
  }
  function noteCard(kids, s){
    if(!can('log')) return noAccess('📒 Desk log');
    const mayAdd = can('log', 'create'), mayClose = can('log', 'edit');
    const t = today();
    const row = n => { const k = kids.find(x => x.id === n.studentId); const late = n.status === 'open' && n.followUp && n.followUp <= t;
      return `<div class="pd-note ${n.status === 'closed' ? 'closed' : ''} ${late ? 'late' : ''}"><b>${esc({ call: '📞 Call', visit: '🚶 Visit', complaint: '⚠️ Complaint', note: '📝 Note' }[n.kind] || n.kind)}</b>${kids.length > 1 && k ? ' · ' + esc(k.firstName) : ''} · ${esc(dmy(String(n.createdAt).slice(0, 10)))} · ${esc(n.by)}${n.followUp ? ` · follow up ${esc(dmy(n.followUp))}${late ? ' <b style="color:#c0213f">(due)</b>' : ''}` : ''}<br>${esc(n.text)}
        ${n.status === 'open' ? (mayClose ? `<br><button class="btn btn-ghost btn-sm" data-close="${esc(n.id)}">✔ Mark done</button>` : '') : `<br><i>Done by ${esc(n.closedBy)}${n.closeNote ? ': ' + esc(n.closeNote) : ''}</i>`}</div>`; };
    return `<div class="pd-card"><h4>📒 Desk log</h4>
      ${mayAdd ? `<div style="display:grid;gap:6px"><select id="pdKind"><option value="call">📞 Phone call</option><option value="visit" selected>🚶 Parent visit</option><option value="complaint">⚠️ Complaint</option><option value="note">📝 Note</option></select>
      <textarea id="pdText" rows="3" placeholder="What did the parent ask, and what did you tell them?" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--line,#cfd6e6);font:inherit"></textarea>
      <label style="font-size:.85rem">Follow up on (optional) <input type="date" id="pdFollow" min="${t}"></label>
      <button class="btn btn-primary btn-sm" id="pdSave">Save to log</button></div>` : ''}
      <div style="margin-top:10px">${S.notes.length ? S.notes.slice(0, 12).map(row).join('') : '<p style="opacity:.7">No earlier visits or calls recorded.</p>'}</div></div>`;
  }
  function drawFamily(){
    const out = $('pdOut'); if(!out) return;
    const kids = S.kids; const s = kids.find(k => k.id === S.active) || kids[0]; if(!s) return;
    let fam = 0; kids.forEach(k => { try{ fam += computePendingFeeRows(k).totalPendingOutstanding || 0; }catch(e){} });
    const ph = phoneOf(s);
    out.innerHTML = `<div class="pd-head"><div><div class="pd-big">${esc(name(s))}</div>
        <div>${esc(s.className)}-${esc(s.section)} · Adm ${esc(s.admissionNo || '—')} · Father: ${esc(s.fatherName || '—')} ${esc(s.fatherPhone || '')} · Mother: ${esc(s.motherName || '—')} ${esc(s.motherPhone || '')}</div></div>
        <div style="text-align:right"><div style="opacity:.7">${kids.length > 1 ? 'Whole family owes' : 'Owes'}</div><div class="pd-big" style="color:${fam > 0 ? '#c0213f' : '#136b3a'}">${money(fam)}</div>
        <div class="pd-act" style="justify-content:flex-end">${ph ? `<a class="btn btn-secondary btn-sm" href="tel:${ph}">📞 Call</a><a class="btn btn-secondary btn-sm" target="_blank" rel="noopener" href="https://wa.me/91${ph}">💬 WhatsApp</a>` : ''}<button class="btn btn-ghost btn-sm" data-do="profile">Full profile</button></div></div></div>
      ${kids.length > 1 ? `<div class="pd-fam">${kids.map(k => `<button class="${k.id === s.id ? 'on' : ''}" data-kid="${esc(k.id)}"><b>${esc(k.firstName)}</b> · ${esc(k.className)}-${esc(k.section)}<br>${dueBadge(k)}</button>`).join('')}</div>` : ''}
      <div class="pd-grid">${feeCard(s)}${attCard(s)}${marksCard(s)}${msgCard(kids)}${noteCard(kids, s)}${remindCard(kids, s)}${inputCard(kids, s)}</div>`;
    out.querySelectorAll('[data-kid]').forEach(b => b.onclick = () => { S.active = b.dataset.kid; drawFamily(); });
    out.querySelectorAll('[data-card]').forEach(b => b.onclick = () => openCard(s, b.dataset.card));
    out.querySelectorAll('[data-close]').forEach(b => b.onclick = () => closeNote(b.dataset.close));
    out.querySelectorAll('[data-do]').forEach(b => b.onclick = () => doAction(b.dataset.do, s));
    const save = $('pdSave'); if(save) save.onclick = () => saveNote(s);
    out.querySelectorAll('[data-withdraw]').forEach(b => b.onclick = () => withdrawInput(b.dataset.withdraw));
    out.querySelectorAll('[data-remidea]').forEach(b => b.onclick = () => { const t = $('pdRemText'); if(t) t.value = REM_IDEAS[Number(b.dataset.remidea)].replace(/\{name\}/g, s.firstName); });
    out.querySelectorAll('[data-remcancel]').forEach(b => b.onclick = () => cancelReminder(b.dataset.remcancel));
    const rs = $('pdRemSend'); if(rs) rs.onclick = () => sendReminder(s);
    const snd = $('pdInSend'); if(snd) snd.onclick = () => sendInput(s);
  }


  /* ---------- reminders to the parent ---------- */
  const REM_IDEAS = ['Please clear the pending fee at the school office.', 'Please meet the class teacher this week about ' + '{name}.', 'Please send {name} to school regularly and on time.', 'Please help {name} revise at home this week.'];
  function remindCard(kids, s){
    if(!can('remind')) return '';
    const mine = S.rems.filter(x => kids.some(k => k.id === x.studentId)).slice(0, 8);
    const chip = x => x.status === 'sent' ? (x.recipients ? '<span class="pd-badge pd-ok">Sent</span>' : '<span class="pd-badge pd-warn">No parent login — not delivered</span>') : x.status === 'scheduled' ? '<span class="pd-badge pd-warn">Scheduled</span>' : '<span class="pd-badge" style="background:#eee;color:#666">Cancelled</span>';
    return `<div class="pd-card"><h4>🔔 Remind the parent <small style="font-weight:400;opacity:.7">· reaches only ${esc(s.firstName)}'s family</small></h4>
      ${can('remind', 'create') ? `<div class="pd-act" style="margin-bottom:6px">${REM_IDEAS.map((t, i) => `<button class="btn btn-ghost btn-sm" data-remidea="${i}">${esc(['Fee due', 'Meet teacher', 'Attendance', 'Study at home'][i])}</button>`).join('')}</div>
      <textarea id="pdRemText" rows="3" maxlength="500" placeholder="Short message the parent will see in the app" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--line,#cfd6e6);font:inherit"></textarea>
      <div class="pd-act" style="margin-top:6px;align-items:center"><label style="font-size:.85rem">Send on <input type="date" id="pdRemOn" min="${today()}" style="padding:5px"></label><small style="opacity:.7">leave empty to send now</small><button class="btn btn-primary btn-sm" id="pdRemSend">Send reminder</button></div>` : ''}
      ${mine.length ? mine.map(x => `<div class="pd-note ${x.status === 'sent' ? 'closed' : ''}">${chip(x)} <small>${x.status === 'scheduled' ? 'for ' + esc(dmy(x.sendOn)) : esc(dmy(String(x.sentAt || x.createdAt).slice(0, 10)))} · ${esc(x.by)}</small><br>${esc(x.text)}${x.status === 'scheduled' && can('remind', 'delete') ? ` <button class="btn btn-ghost btn-sm" data-remcancel="${esc(x.id)}">Cancel</button>` : ''}</div>`).join('') : ''}</div>`;
  }
  async function sendReminder(s){
    if(S.busy) return; const text = ($('pdRemText') || {}).value || ''; const on = ($('pdRemOn') || {}).value || '';
    if(!text.trim()){ toast('Please write the reminder.'); return; }
    S.busy = true;
    try{
      const r = await api('POST', '/api/parent-reminders', { studentId: s.id, text, sendOn: on });
      if(r.held){ toast('Sent for approval. The parent has not been messaged yet.'); const t = $('pdRemText'); if(t) t.value = ''; S.busy = false; return; }
      S.rems.unshift(r.reminder); S.notes.unshift(r.note);
      toast(r.scheduled ? 'Scheduled for ' + dmy(on) + '.' : r.recipients ? 'Sent to ' + r.recipients + ' parent login' + (r.recipients === 1 ? '' : 's') + '.' : 'This family has no parent login yet, so nothing reached an app. Use the WhatsApp button.');
      drawFamily();
    }catch(e){ toast(e.message); }
    S.busy = false;
  }
  async function cancelReminder(id){
    try{ const n = await api('PUT', '/api/parent-reminders/' + encodeURIComponent(id) + '/cancel', {}); S.rems = S.rems.map(x => x.id === id ? n : x); drawFamily(); }
    catch(e){ toast(e.message); }
  }

  /* ---------- inputs for the child's teachers (Admin / Principal only) ---------- */
  function teacherChoices(s){
    const out = [];
    try{
      const ct = staffList.find(st => st.classTeacherClass === s.className && st.classTeacherSection === s.section && staffIsActive(st));
      if(ct) out.push({ id: ct.id, label: 'Class Teacher — ' + ct.firstName + ' ' + ct.lastName, noLogin: !ct.linkedUserId });
      subjectsList.filter(sub => sub.className === s.className).forEach(sub => subjectStaffForSection(sub, s.section).forEach(id => {
        const st = staffList.find(x => x.id === id && staffIsActive(x));
        if(st && !out.some(o => o.id === st.id)) out.push({ id: st.id, label: sub.name + ' — ' + st.firstName + ' ' + st.lastName, noLogin: !st.linkedUserId });
      }));
    }catch(e){}
    return out;
  }
  const KIND_LABEL = { academic: '📚 Academic support', behaviour: '🧭 Behaviour', attendance: '📅 Attendance', encouragement: '🌟 Encouragement' };
  function inputCard(kids, s){
    if(!can('inputs')) return '';
    const opts = teacherChoices(s);
    const mine = S.inputs.filter(i => kids.some(k => k.id === i.studentId)).slice(0, 15);
    const chip = i => i.status === 'withdrawn' ? '<span class="pd-badge" style="background:#eee;color:#666">Withdrawn</span>' : i.status === 'done' ? '<span class="pd-badge pd-ok">Done</span>' : i.status === 'seen' ? '<span class="pd-badge pd-warn">Seen</span>' : '<span class="pd-badge pd-due">Not seen yet</span>';
    return `<div class="pd-card" style="grid-column:1/-1"><h4>🎯 Input for ${esc(s.firstName)}'s teachers <small style="font-weight:400;opacity:.7">· only the teachers you tick, the Admin and the Principal can read this</small></h4>
      <div class="pd-grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">${can('inputs', 'create') ? `<div style="display:grid;gap:6px">
        ${opts.length ? opts.map(o => `<label style="font-size:.9rem"><input type="checkbox" class="pdTeach" value="${esc(o.id)}"> ${esc(o.label)}${o.noLogin ? ' <span class="pd-badge pd-warn" title="Create a login for this teacher in Staff so they can see it">no login yet</span>' : ''}</label>`).join('') : '<p style="margin:0;opacity:.7">No class or subject teacher is assigned for this class yet.</p>'}
        ${opts.some(o => o.noLogin) ? '<small style="opacity:.8">A teacher marked “no login yet” cannot see the input until you create their login (Staff → the teacher → Create login).</small>' : ''}
        <select id="pdInKind">${Object.keys(KIND_LABEL).map(k => `<option value="${k}">${KIND_LABEL[k]}</option>`).join('')}</select>
        <textarea id="pdInText" rows="3" placeholder="What should the teacher do or watch for, to help ${esc(s.firstName)}?" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid var(--line,#cfd6e6);font:inherit"></textarea>
        <button class="btn btn-primary btn-sm" id="pdInSend"${opts.length ? '' : ' disabled'}>Send to the ticked teachers</button></div>` : ''}
      <div>${mine.length ? mine.map(i => `<div class="pd-note ${i.status === 'done' || i.status === 'withdrawn' ? 'closed' : ''}"><b>${esc(KIND_LABEL[i.kind] || i.kind)}</b> · ${esc(i.studentName)} → <b>${esc(i.staffName)}</b> ${chip(i)}<br><small>${esc(dmy(String(i.createdAt).slice(0, 10)))} · by ${esc(i.by)}</small><br>${esc(i.text)}${i.reply ? `<br><b>Teacher's reply:</b> ${esc(i.reply)}` : ''}${(i.status === 'sent' || i.status === 'seen') && can('inputs', 'delete') ? ` <button class="btn btn-ghost btn-sm" data-withdraw="${esc(i.id)}">Withdraw</button>` : ''}</div>`).join('') : '<p style="opacity:.7;margin:0">No inputs sent yet.</p>'}</div></div></div>`;
  }
  async function withdrawInput(id){
    try{ const n = await api('PUT', '/api/teacher-inputs/' + encodeURIComponent(id) + '/withdraw', {}); S.inputs = S.inputs.map(x => x.id === id ? n : x); toast('Withdrawn. The teacher no longer sees it.'); drawFamily(); }
    catch(e){ toast(e.message); }
  }
  async function sendInput(s){
    if(S.busy) return;
    const staffIds = Array.from(document.querySelectorAll('.pdTeach:checked')).map(x => x.value);
    const text = ($('pdInText') || {}).value || '';
    if(!staffIds.length){ toast('Tick at least one teacher.'); return; }
    if(!text.trim()){ toast('Please write the input.'); return; }
    S.busy = true;
    try{
      const r = await api('POST', '/api/teacher-inputs', { studentId: s.id, staffIds, kind: $('pdInKind').value, text });
      if(r.held){ toast('Sent for approval. The teachers have not been told yet.'); const t = $('pdInText'); if(t) t.value = ''; S.busy = false; return; }
      S.inputs = r.inputs.concat(S.inputs); toast(r.noLogin && r.noLogin.length ? 'Saved, but ' + r.noLogin.join(', ') + ' has no login yet and will not see it.' : 'Sent to ' + r.inputs.length + ' teacher' + (r.inputs.length === 1 ? '' : 's') + '.'); drawFamily();
    }catch(e){ toast(e.message); }
    S.busy = false;
  }

  /* ---------- actions ---------- */
  function doAction(a, s){
    try{
      if(a === 'collect' && typeof openPaymentModal === 'function') openPaymentModal(s.id);
      else if(a === 'alert' && typeof openNotifyModal === 'function') openNotifyModal('single', s.id);
      else if(a === 'profile' && typeof openProfile === 'function'){ switchView('admissions'); openProfile(s.id); }
    }catch(e){ toast('Could not open that.'); }
  }
  function openCard(s, examId){
    try{
      const exam = examDefs.find(e => e.id === examId); const tpl = (typeof reportTemplates !== 'undefined') && (reportTemplates.find(t => t.isDefault) || reportTemplates[0]);
      if(!exam || !tpl){ toast('No report template is set up yet.'); return; }
      const doc = `<html><head><title>Marks Card</title><style>${reportCardPrintCss()}</style></head><body>${reportCardPageHtml(s, exam, ((document.querySelector('.sb-brand img') || {}).src || ''), tpl)}</body></html>`;
      const old = $('pdCardOverlay'); if(old) old.remove();
      const ov = document.createElement('div'); ov.id = 'pdCardOverlay'; ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,20,35,.72);display:flex;flex-direction:column;';
      ov.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:#fff"><b>${esc(exam.name)} — ${esc(name(s))}</b><button class="btn btn-ghost btn-sm" id="pdCardX">✕ Close</button></div><iframe style="flex:1;border:0;background:#fff;width:100%"></iframe>`;
      document.body.appendChild(ov); ov.querySelector('iframe').srcdoc = doc; $('pdCardX').onclick = () => ov.remove();
    }catch(e){ toast('Could not open the marks card.'); }
  }
  async function saveNote(s){
    if(S.busy) return; const text = ($('pdText') || {}).value || '';
    if(!text.trim()){ toast('Please write what was discussed.'); return; }
    S.busy = true;
    try{
      const n = await api('POST', '/api/parent-desk/notes', { studentId: s.id, kind: $('pdKind').value, text, followUp: $('pdFollow').value || '' });
      S.notes.unshift(n); toast('Saved to the desk log.'); drawFamily();
    }catch(e){ toast(e.message); }
    S.busy = false;
  }
  async function closeNote(id){
    try{ const n = await api('PUT', '/api/parent-desk/notes/' + encodeURIComponent(id), { status: 'closed' }); S.notes = S.notes.map(x => x.id === id ? n : x); drawFamily(); }
    catch(e){ toast(e.message); }
  }


  /* ---------- the teacher's side: inputs written for this teacher, shown on My Day ---------- */
  async function myDayCard(){
    try{
      if(role() !== 'Teacher' && role() !== 'Staff') return;
      if(window.FU_HUB) return;   /* the Follow-up Hub add-on draws a fuller card for the same inputs */
      const v = $('view-myday'); if(!v || v.style.display === 'none') return;
      const list = await api('GET', '/api/teacher-inputs/mine'); const old = $('pdMine'); if(old) old.remove();
      const open = list.filter(i => i.status !== 'done'); if(!list.length) return;
      css();
      const d = document.createElement('div'); d.id = 'pdMine'; d.className = 'pd-card'; d.style.cssText = 'margin:0 0 14px;border-left:6px solid #d63a5a';
      d.innerHTML = `<h4>🎯 Inputs for your students ${open.length ? `<span class="pd-badge pd-due">${open.length} open</span>` : ''}</h4>` + list.slice(0, 8).map(i =>
        `<div class="pd-note ${i.status === 'done' ? 'closed' : ''}"><b>${esc(KIND_LABEL[i.kind] || i.kind)}</b> · <b>${esc(i.studentName)}</b> (${esc(i.className)}-${esc(i.section)}) · from ${esc(i.by)} · ${esc(dmy(String(i.createdAt).slice(0, 10)))}<br>${esc(i.text)}
        ${i.status === 'done' ? `<br><i>Done${i.reply ? ': ' + esc(i.reply) : ''}</i>` : `<br><input class="pdRep" data-id="${esc(i.id)}" placeholder="Your reply (optional)" style="width:70%;max-width:360px;padding:5px"> <button class="btn btn-primary btn-sm" data-ti-done="${esc(i.id)}">✔ Done</button>`}</div>`).join('');
      v.insertBefore(d, v.firstChild.nextSibling || null);
      d.querySelectorAll('[data-ti-done]').forEach(b => b.onclick = async () => {
        const rep = (d.querySelector(`.pdRep[data-id="${b.dataset.tiDone}"]`) || {}).value || '';
        try{ await api('PUT', '/api/teacher-inputs/' + encodeURIComponent(b.dataset.tiDone), { status: 'done', reply: rep }); toast('Thank you. The Principal has been told.'); myDayCard(); }catch(e){ toast(e.message); }
      });
      // reading counts as seen
      list.filter(i => i.status === 'sent').forEach(i => api('PUT', '/api/teacher-inputs/' + encodeURIComponent(i.id), { status: 'seen' }).catch(() => {}));
    }catch(e){}
  }

  /* ---------- page, sidebar entry, wiring ---------- */
  function ensureShell(){
    if(!allowed()) return; css();
    const dash = $('view-dashboard');
    if(dash && !$('view-parentdesk')){ const v = document.createElement('div'); v.id = 'view-parentdesk'; v.style.display = 'none'; dash.parentNode.insertBefore(v, dash); }
    const anchor = $('navAdmissions');
    if(anchor && !$('navParentDesk')){
      const b = document.createElement('button'); b.className = 'sb-link'; b.id = 'navParentDesk'; b.setAttribute('onclick', "switchView('parentdesk')");
      b.innerHTML = '<span class="sb-icon-wrap"><svg class="sb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.2c2.9.3 5 2.6 5 5.8"/></svg></span> Parent Desk';
      anchor.insertAdjacentElement('afterend', b);
    }
  }
  function renderPage(){
    const v = $('view-parentdesk'); if(!v) return;
    v.innerHTML = `${window.FU_HUB && window.fuTabs && isMgr() ? window.fuTabs('desk') : ''}<div class="topbar"><div><h1>Parent Desk</h1><p style="margin:0;color:#667">Type a child's name, admission number, parent name or phone number. You get the child, the siblings, fees, attendance, marks, inbox messages and your own log on one screen.</p></div></div>
      <div class="pd-search"><input id="pdQ" type="search" autocomplete="off" placeholder="Search student, parent or phone…" value="${esc(S.q)}"><div class="pd-res" id="pdRes"></div></div>
      <div id="pdOut" style="margin-top:14px"></div>`;
    const q = $('pdQ'); q.oninput = () => { S.q = q.value; showResults(); };
    q.onkeydown = e => { if(e.key === 'Enter'){ const h = search(S.q); if(h.length) pick(h[0].id); } };
    if(S.picked && S.kids.length) drawFamily(); else q.focus();
  }
  const origSwitch = window.switchView;
  window.switchView = function(view){
    try{ ensureShell(); }catch(e){}
    if(view !== 'parentdesk' || !allowed()){
      const r = origSwitch.apply(this, arguments);
      if(view === 'myday'){ setTimeout(myDayCard, 700); setTimeout(myDayCard, 2500); }
      const v = $('view-parentdesk'); if(v) v.style.display = 'none';
      const n = $('navParentDesk'); if(n) n.classList.remove('active');
      return r;
    }
    const root = $('view-dashboard') ? $('view-dashboard').parentNode : null;
    if(root) Array.from(root.children).forEach(c => { if(c.id && c.id.indexOf('view-') === 0 && c.id !== 'view-parentdesk') c.style.display = 'none'; });
    document.querySelectorAll('.sb-link.active').forEach(b => b.classList.remove('active'));
    const n = $('navParentDesk'); if(n) n.classList.add('active');
    $('view-parentdesk').style.display = 'block';
    try{ closeMobileSidebar(); }catch(e){}
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    renderPage();
  };
  if(typeof applyRolePermissions === 'function'){
    const o = applyRolePermissions;
    window.applyRolePermissions = function(){ const r = o.apply(this, arguments); try{ ensureShell(); }catch(e){} return r; };
  }
  window.openParentDesk = function(studentId){ switchView('parentdesk'); if(studentId) setTimeout(() => pick(studentId), 50); };
  setTimeout(() => { try{ ensureShell(); }catch(e){} }, 1500);
})();
