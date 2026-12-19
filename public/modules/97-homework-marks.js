/* ============================================================================
   Homework: daily Done / Partly / Not done marking, parent "My child finished", and the two per-homework switches.

   Teacher: Homework tab -> "Mark" opens one list for that homework. Everyone starts as Done (or Not done for children who have
   not uploaded, when photo upload is on); tap a name to change it, then Save. Parents see the mark in their app.
   Parent: sees the teacher's mark, and where the teacher allows it a "My child finished" button (only a message to the teacher)
   and, for holiday work, "Submit this" (photo upload).
   The server (homework-marks.js) enforces who may do what; this file only draws the screens.
   ========================================================================== */
(function(){
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const enc = encodeURIComponent;
  const LABEL = { done: 'Done', partly: 'Partly', not_done: 'Not done' };
  const ICON = { done: '✓', partly: '½', not_done: '✗' };
  const NEXT = { done: 'partly', partly: 'not_done', not_done: 'done' };
  const jh = () => ({ 'Content-Type': 'application/json', ...(typeof actorHeaders === 'function' ? actorHeaders() : {}) });
  const ah = () => (typeof actorHeaders === 'function' ? actorHeaders() : {});
  const toast = (m, k) => { try { showToast(m, k); } catch(e){} };
  const canEdit = () => { try { return canSub('syllabus_homework', 'syllabus', 'edit'); } catch(e){ return true; } };

  function css(){
    if(document.getElementById('hwmCss')) return;
    const st = document.createElement('style'); st.id = 'hwmCss';
    st.textContent = `
.hwm-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}
.hwm-count{font-size:.8rem;color:var(--ink-soft)}
.hwm-list{max-height:55vh;overflow:auto;border:1px solid var(--line,#e3e6ee);border-radius:12px}
.hwm-row{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--line,#eef0f5)}
.hwm-row:last-child{border-bottom:0}
.hwm-roll{min-width:28px;color:var(--ink-soft);font-size:.78rem;text-align:right}
.hwm-name{flex:1;min-width:0;font-size:.92rem;overflow-wrap:anywhere}
.hwm-tag{font-size:.68rem;margin-left:6px;padding:1px 6px;border-radius:999px;background:rgba(19,145,127,.12);color:var(--teal,#13917f);white-space:nowrap}
.hwm-st{min-width:104px;min-height:42px;border-radius:10px;border:1.5px solid transparent;font-weight:700;font-size:.85rem;cursor:pointer}
.hwm-done{background:rgba(19,145,127,.14);color:#0d7a69;border-color:rgba(19,145,127,.35)}
.hwm-partly{background:rgba(232,113,10,.14);color:#b45309;border-color:rgba(232,113,10,.4)}
.hwm-not_done{background:rgba(209,16,115,.12);color:#b0105f;border-color:rgba(209,16,115,.35)}
.hwm-dirty{box-shadow:inset 3px 0 0 var(--navy,#1f3a6d)}
.hwm-banner{margin:0 0 14px;display:grid;gap:8px}
.hwm-box{border:1px solid rgba(232,113,10,.4);background:rgba(232,113,10,.08);border-radius:12px;padding:10px 12px;font-size:.84rem}
.hwm-box.eye{border-color:rgba(209,16,115,.3);background:rgba(209,16,115,.06)}
.hwm-box button{display:block;margin-top:4px;background:none;border:0;padding:2px 0;color:var(--navy,#1f3a6d);text-decoration:underline;cursor:pointer;text-align:left;font-size:.84rem}
.hwm-opts{grid-column:1/-1;border:1px solid var(--line,#e3e6ee);border-radius:12px;padding:10px 12px;display:grid;gap:10px}
.hwm-opts label{display:flex;gap:10px;align-items:flex-start;font-size:.86rem;cursor:pointer}
.hwm-opts small{display:block;color:var(--ink-soft);font-weight:400}
@media (max-width:520px){.hwm-st{min-width:92px}}`;
    document.head.appendChild(st);
  }

  /* ---------------- teacher: options in the Assign / Edit Homework form ---------------- */
  window.hwSetOptions = function(h){
    css();
    const grid = document.querySelector('#homeworkModalOverlay form .form-grid'); if(!grid) return;
    let box = document.getElementById('hwOptionsBox');
    if(!box){
      box = document.createElement('div'); box.id = 'hwOptionsBox'; box.className = 'hwm-opts';
      box.innerHTML = `<label><input type="checkbox" id="hwAllowFinished"><span><b>Parents can tap "My child finished"</b><small>Only a message to you. Your own Done / Not done mark, after you check the notebook, is what counts.</small></span></label>
        <label><input type="checkbox" id="hwAllowSubmit"><span><b>Parents can upload photos of the work (holiday work)</b><small>Switch on when children cannot come to school. Photos are removed automatically after 30 days.</small></span></label>`;
      grid.appendChild(box);
    }
    document.getElementById('hwAllowFinished').checked = h ? h.allowFinished !== false : true;
    document.getElementById('hwAllowSubmit').checked = h ? !!h.allowSubmit : false;
  };
  window.hwReadOptions = function(){
    const f = document.getElementById('hwAllowFinished'), s = document.getElementById('hwAllowSubmit');
    return { allowFinished: f ? f.checked : true, allowSubmit: s ? s.checked : false };
  };

  /* ---------------- teacher: summary (counts, not-marked list, repeat list) ---------------- */
  let summary = null, summaryAt = 0;
  window.hwMarkLabel = function(h){
    const c = summary && summary.counts && summary.counts[h.id];
    return c ? `✔ Mark (${c.marked}/${c.total})` : '✔ Mark';
  };
  async function loadSummary(force){
    if(!force && summary && Date.now() - summaryAt < 15000) return summary;
    try{
      const r = await fetch('/api/homework-marks-summary', { headers: ah() });
      if(!r.ok) throw new Error('x');
      summary = await r.json(); summaryAt = Date.now();
    }catch(e){ summary = summary || { counts: {}, unmarked: [], repeat: [] }; }
    return summary;
  }
  function paintSummary(body){
    if(!summary) return;
    body.querySelectorAll('[data-hwmark]').forEach(b => {
      const c = summary.counts[b.getAttribute('data-hwmark')];
      if(c) b.textContent = `✔ Mark (${c.marked}/${c.total})`;
    });
    // Red "not marked" only while the teacher has not checked it; once checked it turns green. Older than the look-back: plain date.
    const todayStr = (typeof localDateStr === 'function') ? localDateStr(new Date()) : new Date().toISOString().slice(0,10);
    body.querySelectorAll('[data-hwdue]').forEach(td => {
      const due = td.getAttribute('data-due'); if(!due) return;
      const c = summary.counts[td.getAttribute('data-hwdue')];
      if(!c) return;
      if(c.marked > 0) td.innerHTML = `<span>${esc(due)}</span> <span style="color:var(--success-ink,#1a7f4b); font-size:.78rem;">✔ Checked (${c.marked}/${c.total})</span>`;
      else if(due < todayStr && c.total > 0) td.innerHTML = `<span style="color:var(--magenta); font-weight:600;">${esc(due)} (not marked)</span>`;
    });
    const host = body.querySelector('#hwSummaryBanner'); if(!host) return;
    const parts = [];
    if(summary.unmarked && summary.unmarked.length){
      const sl = (typeof staffList !== 'undefined') ? staffList : [];
      const who = u => { if(!(typeof currentUser !== 'undefined' && currentUser && ['Admin','Principal'].includes(currentUser.role)) || !u.staffId) return ''; const t = sl.find(x => x.id === u.staffId); return t ? ' — ' + esc(((t.firstName||'') + ' ' + (t.lastName||'')).trim()) : ''; };
      parts.push(`<div class="hwm-box"><b>⚠ Marking is due on the due date — not marked yet (${summary.unmarked.length})</b>` + summary.unmarked.slice(0, 8).map(u =>
        `<button type="button" onclick="openHomeworkMarks('${esc(u.id)}')">${esc(u.className)}${u.section ? ' ' + esc(u.section) : ''} · ${esc(u.subject)} — ${esc(u.title)}${u.dueDate ? ' (due ' + esc(u.dueDate) + ')' : ''}${who(u)}</button>`).join('') +
        (summary.unmarked.length > 8 ? `<div class="hwm-count">…and ${summary.unmarked.length - 8} more</div>` : '') + `</div>`);
    }
    if(summary.repeat && summary.repeat.length){
      parts.push(`<div class="hwm-box eye"><b>👀 Not done ${summary.repeatMin}+ times in the last ${summary.windowDays} days</b>` + summary.repeat.slice(0, 10).map(r =>
        `<div>${esc(r.name)} · ${esc(r.className)} ${esc(r.section)} — ${r.count} times</div>`).join('') + `</div>`);
    }
    host.innerHTML = parts.join('');
  }
  window.hwAfterRender = function(body){
    css();
    loadSummary().then(() => { if(body && body.isConnected) paintSummary(body); });
  };

  /* ---------------- teacher: the marking screen ---------------- */
  let mk = null; // { hw, rows:[{...,cur,saved}], dirty }
  function overlay(){
    let o = document.getElementById('hwMarksOverlay');
    if(!o){
      o = document.createElement('div'); o.className = 'modal-overlay'; o.id = 'hwMarksOverlay';
      o.innerHTML = `<div class="modal" style="max-width:580px;"><div class="modal-inner">
        <button class="modal-close" type="button" onclick="closeHomeworkMarks()">&times;</button>
        <h2>Mark homework</h2><p class="modal-sub" id="hwMarksSub"></p><div id="hwMarksBody"></div></div></div>`;
      document.body.appendChild(o);
    }
    return o;
  }
  window.openHomeworkMarks = async function(id){
    css(); const o = overlay();
    document.getElementById('hwMarksSub').textContent = '';
    document.getElementById('hwMarksBody').innerHTML = '<p style="font-size:.85rem;color:var(--ink-soft)">Loading…</p>';
    o.classList.add('open'); mk = null;
    try{
      const r = await fetch('/api/homework-marks/' + enc(id), { headers: ah() });
      if(!r.ok){ let m = 'Could not load.'; try{ m = (await r.json()).error || m; }catch(e){} throw new Error(m); }
      const d = await r.json();
      mk = { hw: d.homework, keep: d.photoKeepDays, dirty: false, rows: d.roster.map(x => ({ ...x, cur: x.status || x.defaultStatus, saved: x.status || '' })) };
      draw();
    }catch(e){
      document.getElementById('hwMarksBody').innerHTML = `<div class="empty-state"><b>Could not open</b>${esc(e.message || '')}</div>`;
    }
  };
  function counts(){
    const c = { done: 0, partly: 0, not_done: 0 }; mk.rows.forEach(r => { c[r.cur]++; }); return c;
  }
  function draw(){
    const h = mk.hw, edit = canEdit(), c = counts();
    document.getElementById('hwMarksSub').textContent = `${h.subject} — ${h.title} (${h.className}${h.section ? ' ' + h.section : ''})${h.dueDate ? ' · due ' + h.dueDate : ''}`;
    const rows = mk.rows;
    document.getElementById('hwMarksBody').innerHTML = rows.length ? `
      <div class="hwm-bar">
        ${edit ? `<button type="button" class="btn btn-ghost btn-sm" onclick="hwMarkAll()">Mark all Done</button>` : ''}
        ${edit && h.allowSubmit ? `<button type="button" class="btn btn-ghost btn-sm" onclick="hwRemind()">🔔 Remind parents who have not uploaded</button>` : ''}
        <span class="hwm-count" id="hwmCount">${c.done} done · ${c.partly} partly · ${c.not_done} not done${h.allowSubmit ? ' · ' + rows.filter(r => r.submitted).length + ' uploaded' : ''}</span>
      </div>
      <div class="hwm-list">${rows.map((r, i) => rowHtml(r, i, edit)).join('')}</div>
      <p class="hwm-count" style="margin:8px 0 0">${edit ? 'Everyone starts as ' + (h.allowSubmit ? 'Done if they uploaded, otherwise Not done' : 'Done') + '. Tap a name to change it: Done → Partly → Not done.' : 'You can view this list but not change it.'}${h.allowSubmit ? ' Photos are removed after ' + mk.keep + ' days.' : ''}</p>
      <div class="modal-actions"><button type="button" class="btn btn-ghost" onclick="closeHomeworkMarks()">Close</button>${edit ? `<button type="button" class="btn btn-primary" id="hwmSave" onclick="hwSaveMarks()">Save</button>` : ''}</div>`
      : `<div class="empty-state"><b>No students in this class yet</b></div>`;
  }
  function rowHtml(r, i, edit){
    const tags = (r.submitted ? '<span class="hwm-tag">📷 uploaded</span>' : '') + (r.parentFinished ? '<span class="hwm-tag">🙋 parent says finished</span>' : '');
    return `<div class="hwm-row${r.cur !== r.saved ? ' hwm-dirty' : ''}" id="hwmRow${i}"><span class="hwm-roll">${esc(r.rollNo || '')}</span><span class="hwm-name">${esc(r.name)}${tags}</span>
      <button type="button" class="hwm-st hwm-${r.cur}" ${edit ? `onclick="hwCycle(${i})"` : 'disabled'}>${ICON[r.cur]} ${LABEL[r.cur]}</button></div>`;
  }
  window.hwCycle = function(i){
    if(!mk || !canEdit()) return; const r = mk.rows[i]; r.cur = NEXT[r.cur]; mk.dirty = true;
    const el = document.getElementById('hwmRow' + i); if(el) el.outerHTML = rowHtml(r, i, true);
    const c = counts(), cnt = document.getElementById('hwmCount');
    if(cnt) cnt.textContent = `${c.done} done · ${c.partly} partly · ${c.not_done} not done${mk.hw.allowSubmit ? ' · ' + mk.rows.filter(x => x.submitted).length + ' uploaded' : ''}`;
  };
  window.hwMarkAll = function(){
    if(!mk || !canEdit()) return; mk.rows.forEach(r => { r.cur = 'done'; }); mk.dirty = true; draw();
  };
  window.hwSaveMarks = async function(){
    if(!mk) return; const btn = document.getElementById('hwmSave'); if(btn) btn.disabled = true;
    try{
      const r = await fetch('/api/homework-marks/' + enc(mk.hw.id), { method: 'PUT', headers: jh(), body: JSON.stringify({ marks: mk.rows.map(x => ({ studentId: x.studentId, status: x.cur })) }) });
      if(!r.ok){ let m = 'Could not save.'; try{ m = (await r.json()).error || m; }catch(e){} throw new Error(m); }
      const d = await r.json();
      toast(`Saved ${d.saved} mark(s).` + (d.changed ? ` ${d.changed} changed after the first save (recorded).` : ''), 'burst');
      mk.dirty = false; closeHomeworkMarksNow();
      await loadSummary(true); const body = document.getElementById('syllabusBody'); if(body) paintSummary(body);
    }catch(e){ toast(e.message || 'Could not save.'); if(btn) btn.disabled = false; }
  };
  window.hwRemind = async function(){
    if(!mk) return;
    try{
      const r = await fetch('/api/homework-marks/' + enc(mk.hw.id) + '/remind', { method: 'POST', headers: jh(), body: '{}' });
      const d = await r.json().catch(() => ({}));
      if(!r.ok) throw new Error(d.error || 'Could not send.');
      toast(`Reminder sent to ${d.reminded} parent(s).`, 'burst');
    }catch(e){ toast(e.message || 'Could not send.'); }
  };
  function closeHomeworkMarksNow(){ const o = document.getElementById('hwMarksOverlay'); if(o) o.classList.remove('open'); mk = null; }
  window.closeHomeworkMarks = async function(){
    if(mk && mk.dirty){
      let ok = true; try{ ok = await showConfirmDialog('Close without saving your changes?'); }catch(e){}
      if(!ok) return;
    }
    closeHomeworkMarksNow();
  };

  /* ---------------- parent / student ---------------- */
  let mine = {}, lastBody = null, lastS = null;
  async function loadMine(){
    try{
      const r = await fetch('/api/homework-marks/mine', { headers: ah() });
      if(!r.ok) throw new Error('x');
      const arr = await r.json(); mine = {}; arr.forEach(x => { mine[x.homeworkId] = x; });
    }catch(e){ /* keep what we had */ }
  }
  // A homework counts as "overdue" for a parent only when it was due in the last 7 days and nobody has closed it
  // (teacher mark, or "My child finished"). Older or closed ones move to "Earlier homework".
  window.hwParentClosed = function(id){ const m = mine[id]; return !!(m && (m.status || m.parentFinishedAt)); };
  window.hwIsOverdue = function(h, today, submitted){
    if(!h.dueDate || h.dueDate >= today) return false;
    if(submitted || window.hwParentClosed(h.id)) return false;
    const lim = new Date(today + 'T00:00:00'); lim.setDate(lim.getDate() - 7);
    return h.dueDate >= (typeof localDateStr === 'function' ? localDateStr(lim) : lim.toISOString().slice(0,10));
  };
  window.hwPillHtml = function(id){
    const m = mine[id]; if(!m || !m.status) return '';
    if(typeof pmPill !== 'function') return '';
    return m.status === 'done' ? pmPill('ok', 'Done', 'check') : m.status === 'partly' ? pmPill('warn', 'Partly done', 'alert') : pmPill('bad', 'Not done', 'alert');
  };
  function finInner(h){
    const m = mine[h.id];
    if(m && m.status) return `<span class="pm-by">Checked by the teacher: <b>${esc(LABEL[m.status])}</b></span>`;
    if(m && m.parentFinishedAt) return `<span class="pm-by">✓ You told the teacher it is finished</span> <button type="button" class="pm-btn" onclick="hwFinished('${esc(h.id)}', false)">Undo</button>`;
    return `<button type="button" class="pm-btn" onclick="hwFinished('${esc(h.id)}', true)">🙋 My child finished</button>`;
  }
  window.hwParentButtons = function(h, sub){
    const parts = [];
    if(h.allowFinished !== false) parts.push(`<span id="hwfin_${esc(h.id)}">${finInner(h)}</span>`);
    if(h.allowSubmit && (!sub || sub.status === 'resubmit') && typeof pmIcon === 'function' && typeof pmJs === 'function'){
      parts.push(`<button type="button" class="pm-btn pm-btn-pri" onclick="pmSubmitFor('${pmJs(h.id)}')">${pmIcon('upload', 14)}${sub ? 'Resubmit' : 'Submit this'}</button>`);
    }
    return parts.join(' ');
  };
  window.hwFinished = async function(id, on){
    try{
      const r = await fetch('/api/homework-marks/' + enc(id) + '/finished', { method: 'POST', headers: jh(), body: JSON.stringify({ finished: on }) });
      if(!r.ok){ let m = 'Could not save.'; try{ m = (await r.json()).error || m; }catch(e){} throw new Error(m); }
      mine[id] = { ...(mine[id] || { homeworkId: id }), parentFinishedAt: on ? new Date().toISOString() : null };
      const h = (typeof homeworkItems !== 'undefined' ? homeworkItems : []).find(x => x.id === id);
      const el = document.getElementById('hwfin_' + id); if(el && h) el.innerHTML = finInner(h);
      toast(on ? 'Told the teacher. Thank you!' : 'Removed.', on ? 'burst' : undefined);
    }catch(e){ toast(e.message || 'Could not save.'); }
  };
  if(typeof pmRenderHomework === 'function'){
    const o = pmRenderHomework;
    window.pmRenderHomework = function(body, s){
      lastBody = body; lastS = s;
      loadMine().then(() => o(body, s));
    };
  }
})();
