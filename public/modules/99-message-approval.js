/* ===== Messages that need approval =====
   For the roles the Admin chooses (default: Office Assistant), a notice, fee reminder or parent reminder is NOT sent: it waits in a
   queue for the Admin or Principal, who approve (the server then sends it) or reject it. Admin and Principal are never held.
   The server enforces this (held_messages in server.js); this file only shows it: the Compose tab, the waiting list in the
   Message Log, and the Admin's "who needs approval" box. */
(function(){
  if(window.__msgApprovalInstalled) return; window.__msgApprovalInstalled = true;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const role = () => { try{ return currentUser && currentUser.role; }catch(e){ return ''; } };
  const isMgr = () => ['Admin', 'Principal'].includes(role());
  const toast = m => { try{ showToast(m); }catch(e){} };
  const hdr = () => Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {});
  const dmy = s => /^\d{4}-\d{2}-\d{2}/.test(String(s || '')) ? String(s).slice(8, 10) + '/' + String(s).slice(5, 7) + '/' + String(s).slice(0, 4) : '';
  let rule = { needs: false, roles: [], at: 0 };
  async function loadRule(force){
    if(!force && Date.now() - rule.at < 60000) return rule;
    try{ const r = await fetch('/api/message-approval', { cache: 'no-store' }); if(r.ok){ const j = await r.json(); rule = { needs: !!j.needs, roles: j.roles || [], at: Date.now() }; } }catch(e){}
    // WhatsApp links open from the person's own phone and cannot be held for approval, so they are hidden for roles that need approval
    try{ css(); document.documentElement.classList.toggle('ma-nowa', !!rule.needs); }catch(e){}
    return rule;
  }
  window.msgApprovalNeeded = async () => (await loadRule()).needs;

  function css(){
    if($('maCss')) return; const s = document.createElement('style'); s.id = 'maCss';
    s.textContent = `.ma-box{border:2px solid var(--gold-soft,#e0b84a);background:var(--white);border-radius:14px;padding:14px 16px;margin:0 0 14px}
    .ma-box h3{margin:0 0 6px;font-size:1.02rem}.ma-item{border-top:1px solid var(--border);padding:10px 0}.ma-item:first-of-type{border-top:0}
    .ma-meta{font-size:.8rem;color:var(--ink-soft)}.ma-body{margin:6px 0;white-space:pre-wrap;font-size:.9rem;max-height:7.5em;overflow:auto}
    .ma-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ma-row input[type=text]{flex:1;min-width:160px;padding:7px 9px;border:1px solid var(--border);border-radius:8px;font:inherit;background:var(--white);color:var(--ink)}
    .ma-pill{display:inline-block;font-size:.72rem;font-weight:700;border-radius:99px;padding:2px 9px;border:1px solid var(--border)}
    .ma-pend{background:#fff4d6;color:#7a5a00}.ma-ok{background:#dff5e8;color:#136b3a}.ma-no{background:#fde2e2;color:#a31919}
    .ma-nowa a[href^="https://wa.me/91"]{display:none!important}
    .ma-roles label{display:inline-flex;gap:5px;align-items:center;margin:4px 14px 4px 0;font-size:.88rem}`;
    document.head.appendChild(s);
  }
  const pill = st => st === 'approved' ? '<span class="ma-pill ma-ok">Approved and sent</span>' : st === 'rejected' ? '<span class="ma-pill ma-no">Not approved</span>' : '<span class="ma-pill ma-pend">Waiting for approval</span>';

  /* ---- sending side: called by the Compose screen instead of sending ---- */
  window.commsHoldIfNeeded = async function(record, targets, o){
    if(!(await window.msgApprovalNeeded())) return false;
    if(o.whatsapp){ toast('WhatsApp opens from your own phone, so it cannot be approved. Untick WhatsApp to send this for approval.'); return true; }
    try{
      const studentIds = targets.filter(t => t.kind === 'student').map(t => t.student.id), staffIds = targets.filter(t => t.kind === 'staff').map(t => t.staff.id);
      let r;
      if(o.isFee){
        r = await fetch('/api/fee-reminders/send-now', { method: 'POST', headers: hdr(), body: JSON.stringify({ force: true, whatsapp: false, push: o.push, items: targets.filter(t => t.kind === 'student').map(t => {
          let m = commsPersonalize(o.bodyText, t); if(!m.includes(fmtMoney(t.dueAmount))) m += '\n\nBalance due for ' + t.student.lastName + ' ' + t.student.firstName + ': ' + fmtMoney(t.dueAmount);
          return { studentId: t.student.id, amount: t.dueAmount, message: m }; }) }) });
      }else{
        r = await fetch('/api/held-messages', { method: 'POST', headers: hdr(), body: JSON.stringify({ record, studentIds, staffIds, push: o.push }) });
      }
      const j = await r.json().catch(() => ({}));
      if(!r.ok) throw new Error(j.error || 'Could not send it for approval.');
      toast('Sent for approval. Nothing has gone out yet.');
      window.__maJustHeld = true;
      renderCommsCompose($('commsBody'));
    }catch(e){ toast(e.message); }
    return true;
  };

  /* ---- Compose tab: banner + my waiting messages, no WhatsApp ---- */
  async function composeExtras(){
    try{
      const body = $('commsBody'); if(!body || !(await window.msgApprovalNeeded())) return;
      css();
      try{ commsWa = false; }catch(e){}
      const wa = body.querySelector('#commsChips [data-k="wa"]'); if(wa) wa.remove();
      if($('maCompose')) return;
      const r = await fetch('/api/held-messages', { cache: 'no-store' }); const list = r.ok ? await r.json() : [];
      const box = document.createElement('div'); box.className = 'ma-box'; box.id = 'maCompose';
      box.innerHTML = `<h3>🕒 Your messages go to the Admin or Principal for approval first</h3><div class="ma-meta">Press Send as usual. Nothing reaches families until it is approved, and you will be told. WhatsApp is not available here because it opens from your own phone.</div>`
        + (window.__maJustHeld ? '<div class="ma-meta" style="margin-top:6px"><b>Your last message is waiting for approval.</b></div>' : '')
        + (list.length ? '<div style="margin-top:8px">' + list.slice(0, 5).map(h => `<div class="ma-item"><div>${pill(h.status)} <b>${esc(h.summary)}</b></div><div class="ma-meta">${esc(dmy(h.createdAt))}${h.note ? ' · ' + esc(h.note) : ''}${h.error ? ' · ' + esc(h.error) : ''}</div></div>`).join('') + '</div>' : '');
      window.__maJustHeld = false;
      body.insertBefore(box, body.firstChild);
    }catch(e){}
  }
  if(typeof window.renderCommsCompose === 'function'){
    const o = window.renderCommsCompose;
    window.renderCommsCompose = function(){ const r = o.apply(this, arguments); setTimeout(composeExtras, 30); return r; };
  }

  /* ---- Approver side: waiting list + rules, on top of the Message Log ---- */
  async function approverPanel(){
    try{
      const body = $('commsBody'); if(!body || !isMgr()) return; css();
      const old = $('maPanel'); if(old) old.remove();
      const r = await fetch('/api/held-messages', { cache: 'no-store' }); if(!r.ok) return; const list = await r.json();
      const pend = list.filter(h => h.status === 'pending'), done = list.filter(h => h.status !== 'pending').slice(0, 5);
      const box = document.createElement('div'); box.className = 'ma-box'; box.id = 'maPanel';
      const rules = await loadRule(true);
      box.innerHTML = `<h3>🕒 Waiting for your approval ${pend.length ? `<span class="ma-pill ma-pend">${pend.length}</span>` : ''}</h3>`
        + (pend.length ? pend.map(h => `<div class="ma-item" data-id="${esc(h.id)}"><div><b>${esc(h.summary)}</b></div>
            <div class="ma-meta">From ${esc(h.by)} (${esc(h.byRole)}) · ${esc(dmy(h.createdAt))}${h.recipients ? ' · ' + h.recipients + ' ' + (h.recipients === 1 ? 'recipient' : 'recipients') : ''}${h.error ? ' · <span style="color:#a31919">last try failed: ' + esc(h.error) + '</span>' : ''}</div>
            ${h.detail ? `<div class="ma-body">${esc(h.detail)}</div>` : ''}
            <div class="ma-row"><input type="text" placeholder="Note (optional)" class="maNote"><button class="btn btn-primary btn-sm" data-ma="approve">Approve and send</button><button class="btn btn-sm" data-ma="reject">Do not send</button></div></div>`).join('') : '<div class="ma-meta">Nothing is waiting.</div>')
        + (done.length ? '<div style="margin-top:10px"><b style="font-size:.85rem">Recently decided</b>' + done.map(h => `<div class="ma-item"><div>${pill(h.status)} ${esc(h.summary)}</div><div class="ma-meta">${esc(h.by)} · decided by ${esc(h.decidedBy)} ${esc(dmy(h.decidedAt))}${h.note ? ' · ' + esc(h.note) : ''}</div></div>`).join('') + '</div>' : '')
        + (role() === 'Admin' ? rulesHtml(rules) : `<div class="ma-meta" style="margin-top:10px">Messages from ${esc((rules.roles || []).join(', ') || 'no role')} wait here. The Admin can change this.</div>`);
      body.insertBefore(box, body.firstChild);
      box.querySelectorAll('[data-ma]').forEach(b => b.onclick = async () => {
        const item = b.closest('.ma-item'); const id = item.dataset.id; const note = item.querySelector('.maNote').value;
        box.querySelectorAll('button').forEach(x => x.disabled = true);
        try{
          const res = await fetch('/api/held-messages/' + encodeURIComponent(id) + '/decide', { method: 'PUT', headers: hdr(), body: JSON.stringify({ decision: b.dataset.ma, note }) });
          const j = await res.json().catch(() => ({})); if(!res.ok) throw new Error(j.error || 'Could not save your decision.');
          toast(b.dataset.ma === 'approve' ? 'Approved and sent.' : 'Not sent. The sender has been told.');
        }catch(e){ toast(e.message); }
        approverPanel();
      });
      const sv = $('maRulesSave');
      if(sv) sv.onclick = async () => {
        const roles = Array.from(box.querySelectorAll('.maRole:checked')).map(x => x.value);
        try{ const res = await fetch('/api/message-approval', { method: 'PUT', headers: hdr(), body: JSON.stringify({ roles }) }); const j = await res.json().catch(() => ({})); if(!res.ok) throw new Error(j.error || 'Could not save.');
          rule = { needs: false, roles: j.roles, at: 0 }; toast('Saved.'); approverPanel(); }catch(e){ toast(e.message); }
      };
    }catch(e){}
  }
  function rulesHtml(rules){
    let names = ['Accountant', 'Office Assistant', 'Teacher', 'Staff'];
    try{ (customRoles || []).forEach(r => { if(r && r.name && !names.includes(r.name) && !['Admin', 'Principal', 'Student', 'Parent'].includes(r.name)) names.push(r.name); }); }catch(e){}
    return `<div class="ma-roles" style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px"><b style="font-size:.88rem">Whose messages need approval?</b>
      <div class="ma-meta">Notices, fee reminders and reminders to parents sent by these roles wait here first. Admin and Principal are never held.</div>
      <div>${names.map(n => `<label><input type="checkbox" class="maRole" value="${esc(n)}" ${(rules.roles || []).includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}</div>
      <button class="btn btn-sm" id="maRulesSave" style="margin-top:6px">Save</button></div>`;
  }
  if(typeof window.renderCommsLog === 'function'){
    const o = window.renderCommsLog;
    window.renderCommsLog = function(){ const r = o.apply(this, arguments); setTimeout(approverPanel, 30); return r; };
  }
  loadRule(true);
})();
