/* ===== Staff Command Centre: Homework marking tracker =====
   Rule: a teacher must mark homework (Done / Partly / Not done for each child) on its due date, like attendance.
   This tab shows, per teacher, how many homework items are due, how many are marked and how many are not,
   with Remind (in-app + push), WhatsApp and "open the records" buttons. Data: GET /api/homework-marks-summary
   (management only, field `items`). Loaded after 15c-teacher-activity-ui.js; uses its helpers (tacEsc, tacPill, tacBtn …). */
let tacHwtData = null, tacHwtAt = 0, tacHwtBusy = false;
let tacHwtFilter = 'behind';      // behind | all | clear
let tacHwtCfg = null;             // { enabled, hour } automatic reminder setting
let tacHwtOpen = {};              // staffId -> true while the item list is expanded
const tacHwtReminded = {};        // staffId -> time of the last reminder sent from this screen
const TAC_HWT_LATE_DAYS = 14;     // matches the server look-back

function tacHwtDay(d){ return typeof localDateStr === 'function' ? localDateStr(d || new Date()) : (d || new Date()).toISOString().slice(0, 10); }
function tacHwtEnsure(force){
  if(tacHwtBusy) return;
  if(!force && tacHwtData && Date.now() - tacHwtAt < 60000) return;
  tacHwtBusy = true;
  fetch('/api/homework-marks-summary', { headers: (typeof actorHeaders === 'function' ? actorHeaders() : {}), credentials: 'include' })
    .then(r => { if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(d => { const first = !tacHwtData; if(first && !tacHwtCfg) tacHwtLoadCfg(); tacHwtData = d; tacHwtAt = Date.now(); tacHwtBusy = false; if(first || tacTab === 'hwtrack') tacRender(); })
    .catch(() => { tacHwtBusy = false; tacHwtAt = Date.now(); if(!tacHwtData) tacHwtData = { items: [], failed: true }; if(tacTab === 'hwtrack') tacRender(); });
}
function tacHwtLoadCfg(){
  fetch('/api/homework-marking-reminder', { headers: (typeof actorHeaders === 'function' ? actorHeaders() : {}), credentials: 'include' })
    .then(r => r.ok ? r.json() : null).then(c => { if(c){ tacHwtCfg = c; if(tacTab === 'hwtrack') tacRender(); } }).catch(() => {});
}
async function tacHwtSaveCfg(patch){
  const next = Object.assign({ enabled: true, hour: 15 }, tacHwtCfg || {}, patch);
  try{
    const r = await fetch('/api/homework-marking-reminder', { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, (typeof actorHeaders === 'function' ? actorHeaders() : {})), body: JSON.stringify(next), credentials: 'include' });
    if(!r.ok) throw new Error('x'); tacHwtCfg = await r.json();
    showToast(tacHwtCfg.enabled ? `Automatic reminder is on — every school day at ${tacHwtCfg.hour % 12 || 12} ${tacHwtCfg.hour >= 12 ? 'pm' : 'am'}.` : 'Automatic reminder is off.'); tacRender();
  }catch(e){ showToast('Could not save. Only the Principal or Admin can change this.'); }
}
function tacHwtRefresh(){ tacHwtEnsure(true); showToast('Refreshing homework marking…'); }

/* Model: one row per teacher, with every unmarked homework (today / overdue) listed. */
function tacHwtModel(){
  const today = tacHwtDay(); const items = (tacHwtData && tacHwtData.items) || [];
  const by = new Map();
  items.forEach(it => {
    const key = it.staffId || '';
    const day = it.dueDate || it.assignedDate || today;
    const late = Math.max(0, Math.round((new Date(today + 'T00:00:00') - new Date(day + 'T00:00:00')) / 864e5));
    const state = it.marked > 0 ? 'marked' : late === 0 ? 'today' : 'overdue';
    const row = by.get(key) || by.set(key, { staffId: key, due: 0, marked: 0, today: [], overdue: [] }).get(key);
    row.due++;
    if(state === 'marked') row.marked++; else (state === 'today' ? row.today : row.overdue).push(Object.assign({ late }, it));
  });
  const staff = (typeof staffList !== 'undefined') ? staffList : [];
  const rows = [...by.values()].map(r => {
    const st = staff.find(x => x.id === r.staffId) || null;
    r.staff = st; r.name = st ? tacStaffName(st) : 'Teacher not set';
    r.notMarked = r.today.length + r.overdue.length;
    r.pct = r.due ? Math.round(r.marked / r.due * 100) : 100;
    r.worst = r.overdue.reduce((m, x) => Math.max(m, x.late), 0);
    r.list = r.overdue.slice().sort((a, b) => b.late - a.late).concat(r.today);
    return r;
  });
  const total = rows.reduce((a, r) => a + r.due, 0), marked = rows.reduce((a, r) => a + r.marked, 0);
  return { rows, total, marked, today: rows.reduce((a, r) => a + r.today.length, 0), overdue: rows.reduce((a, r) => a + r.overdue.length, 0), behind: rows.filter(r => r.notMarked).length };
}
function tacHwtCount(){ if(!tacHwtData) return 0; const m = tacHwtModel(); return m.today + m.overdue; }

function tacHwtText(r){
  const bits = r.list.slice(0, 6).map(x => `${x.className}${x.section ? ' ' + x.section : ''} ${x.subject} – ${x.title}${x.late ? ' (' + x.late + 'd late)' : ' (due today)'}`);
  let body = `Homework not marked yet: ${r.notMarked} item${r.notMarked === 1 ? '' : 's'}. ` + bits.join('; ') + (r.list.length > 6 ? '; and ' + (r.list.length - 6) + ' more' : '');
  if(body.length > 380) body = body.slice(0, 377) + '…';
  return body + '. Please mark who completed it (Syllabus & Homework → Mark) today.';
}
async function tacHwtSend(staffId, r){
  const res = await fetch('/api/notifications/broadcast', {
    method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, (typeof actorHeaders === 'function' ? actorHeaders() : {})),
    body: JSON.stringify({ title: 'Homework marking pending', body: tacHwtText(r), type: 'reminder', url: '/?view=syllabus', staffIds: [staffId], push: true }),
  });
  if(!res.ok) throw new Error('HTTP ' + res.status);
  const j = await res.json(); if(j && j.notified) tacHwtReminded[staffId] = Date.now(); return j;
}
async function tacHwtRemind(staffId){
  const r = tacHwtModel().rows.find(x => x.staffId === staffId); if(!r || !r.notMarked) return;
  if(!r.staff || !r.staff.linkedUserId){ showToast(r.name + ' has no app login linked — use the WhatsApp button instead.'); return; }
  const recent = tacHwtReminded[staffId] && Date.now() - tacHwtReminded[staffId] < 2 * 3600e3;
  const ok = await showConfirmDialog(`Send an in-app + push reminder to ${r.name} about ${r.notMarked} unmarked homework item(s)?` + (recent ? ' (A reminder was already sent in the last 2 hours.)' : ''), { title: 'Send reminder', okText: 'Send reminder' });
  if(!ok) return;
  try{ const j = await tacHwtSend(staffId, r); showToast(j && j.notified ? `Reminder sent to ${r.name}.` : `${r.name} could not be notified (no active login).`); tacRender(); }
  catch(e){ showToast('Could not send the reminder. Check your connection and try again.'); }
}
async function tacHwtRemindAll(){
  const m = tacHwtModel(); const list = m.rows.filter(r => r.notMarked && r.staffId);
  if(!list.length){ showToast('Everyone is up to date with homework marking.'); return; }
  const withLogin = list.filter(r => r.staff && r.staff.linkedUserId);
  const ok = await showConfirmDialog(`Send a reminder to ${withLogin.length} teacher(s) who have unmarked homework?` + (list.length > withLogin.length ? ` (${list.length - withLogin.length} have no app login and will be skipped.)` : ''), { title: 'Remind all', okText: 'Send reminders' });
  if(!ok) return;
  let sent = 0, failed = 0;
  for(const r of withLogin){ try{ const j = await tacHwtSend(r.staffId, r); if(j && j.notified) sent++; else failed++; }catch(_){ failed++; } }
  showToast(`Reminders sent to ${sent} teacher(s)` + (failed ? `, ${failed} could not be delivered.` : '.')); tacRender();
}
function tacHwtWhatsApp(staffId){
  const r = tacHwtModel().rows.find(x => x.staffId === staffId); if(!r) return;
  let ph = String((r.staff && r.staff.phone) || '').replace(/\D/g, '');
  if(!ph){ showToast(r.name + ' has no phone number on file.'); return; }
  if(ph.length === 10) ph = '91' + ph;
  window.open('https://wa.me/' + ph + '?text=' + encodeURIComponent(`Hello ${(r.staff && r.staff.firstName) || ''}, ` + tacHwtText(r)), '_blank', 'noopener');
}
function tacHwtSetFilter(f){ tacHwtFilter = f; tacRender(); }
function tacHwtToggle(id){ tacHwtOpen[id] = !tacHwtOpen[id]; tacRender(); }
function tacHwtOpenMark(id){ if(typeof openHomeworkMarks === 'function') openHomeworkMarks(id); }
function tacHwtCsv(){
  const m = tacHwtModel(); const q = c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
  const lines = [['Teacher', 'Class', 'Section', 'Subject', 'Homework', 'Due date', 'Days late', 'Marked', 'Students'].map(q).join(',')];
  m.rows.forEach(r => r.list.forEach(x => lines.push([r.name, x.className, x.section, x.subject, x.title, x.dueDate, x.late, x.marked, x.total].map(q).join(','))));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = 'homework-not-marked-' + tacHwtDay() + '.csv';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); showToast('Exported.');
}

function tacHwtHtml(){
  if(!tacHwtData) return `<div class="tac-empty">${tacIcon('clock', 28)}<b>Loading homework marking…</b></div>`;
  if(tacHwtData.items === undefined && !tacHwtData.failed) return `<div class="tac-empty">${tacIcon('users', 28)}<b>Available to the Principal and Admin</b>Homework marking of all teachers is shown to management.</div>`;
  if(tacHwtData.failed) return `<div class="tac-empty">${tacIcon('alert', 28)}<b>Could not load homework marking</b><button type="button" class="tac-btn tac-btn-sm" onclick="tacHwtRefresh()">${tacIcon('refresh', 14)}Try again</button></div>`;
  const m = tacHwtModel(); const pct = m.total ? Math.round(m.marked / m.total * 100) : 100;
  const tile = (ic, label, val, sub, tone, f) => `<button type="button" class="tac-kpi tac-t-${tone}" onclick="tacHwtSetFilter('${f}')" aria-label="${tacEsc(label)}: ${tacEsc(val)}. ${tacEsc(sub)}"><span class="tac-kpi-ic">${tacIcon(ic, 20)}</span><span class="tac-kpi-v">${tacEsc(val)}</span><span class="tac-kpi-l">${tacEsc(label)}</span><span class="tac-kpi-s">${tacEsc(sub)}</span></button>`;
  const kpis = `<div class="tac-kpis">${tile('check', 'Marked on time', pct + '%', `${m.marked} of ${m.total} homework · last ${TAC_HWT_LATE_DAYS} days`, pct >= 90 ? 'ok' : pct >= 60 ? 'warn' : 'bad', 'all')}${tile('clock', 'Due today, not marked', String(m.today), 'must be marked today', m.today ? 'warn' : 'ok', 'behind')}${tile('alert', 'Overdue, not marked', String(m.overdue), 'past the due date', m.overdue ? 'bad' : 'ok', 'behind')}${tile('users', 'Teachers behind', String(m.behind), `of ${m.rows.length} with homework`, m.behind ? 'bad' : 'ok', 'behind')}</div>`;
  const flt = { behind: r => r.notMarked > 0, all: () => true, clear: r => !r.notMarked };
  const cnt = k => m.rows.filter(flt[k]).length;
  const chips = [['behind', 'Not marked'], ['all', 'All teachers'], ['clear', 'Up to date']].map(([k, n]) => `<button type="button" class="tac-chip ${tacHwtFilter === k ? 'on' : ''}" aria-pressed="${tacHwtFilter === k}" onclick="tacHwtSetFilter('${k}')">${n}<em>${cnt(k)}</em></button>`).join('');
  const rows = m.rows.filter(flt[tacHwtFilter]).sort((a, b) => (b.worst - a.worst) || (b.notMarked - a.notMarked) || a.name.localeCompare(b.name));
  const when = id => tacHwtReminded[id] ? `<small class="tac-mute-t">Reminded ${new Date(tacHwtReminded[id]).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</small>` : '';
  const body = rows.map(r => {
    const open = !!tacHwtOpen[r.staffId];
    const status = !r.notMarked ? tacPill('ok', 'All marked', 'check') : r.overdue.length ? tacPill('bad', `${r.overdue.length} overdue · ${r.worst}d`, 'alert') + (r.today.length ? ' ' + tacPill('warn', r.today.length + ' due today', 'clock') : '') : tacPill('warn', r.today.length + ' due today', 'clock');
    const detail = open ? `<tr class="tac-sub"><td colspan="5"><ul class="tac-hwt-list" style="list-style:none;margin:0;padding:6px 0;display:grid;gap:6px;">${r.list.map(x => `<li style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;"><span style="min-width:0;flex:1 1 260px;">${tacEsc(x.className)}${x.section ? ' ' + tacEsc(x.section) : ''} · <b>${tacEsc(x.subject)}</b> — ${tacEsc(x.title)} <small class="tac-mute-t">due ${tacEsc(x.dueDate || '—')}</small></span>${x.late ? tacPill('bad', x.late + 'd late', 'alert') : tacPill('warn', 'due today', 'clock')}<button type="button" class="tac-btn tac-btn-sm" onclick="tacHwtOpenMark('${tacJs(x.id)}')">${tacIcon('open', 14)}Open marking</button></li>`).join('')}</ul></td></tr>` : '';
    return `<tr>
      <td data-l="Teacher"><div style="display:flex;gap:10px;align-items:center;">${r.staff ? tacAvatar(r.staff, 34) : ''}<div><b>${tacEsc(r.name)}</b><br><small class="tac-mute-t">${tacEsc((r.staff && (r.staff.designation || r.staff.department)) || '')}</small></div></div></td>
      <td data-l="Homework due">${r.due}<br><small class="tac-mute-t">${r.marked} marked</small></td>
      <td data-l="Progress">${typeof tacBar === 'function' ? tacBar(r.pct) : r.pct + '%'}</td>
      <td data-l="Status">${status}${when(r.staffId)}</td>
      <td class="tac-act" style="white-space:nowrap;">${r.notMarked ? `<button type="button" class="tac-btn tac-btn-sm" aria-expanded="${open}" onclick="tacHwtToggle('${tacJs(r.staffId)}')">${tacIcon('open', 14)}${open ? 'Hide' : 'See'} ${r.notMarked}</button> <button type="button" class="tac-btn tac-btn-sm tac-btn-pri" onclick="tacHwtRemind('${tacJs(r.staffId)}')">${tacIcon('bell', 14)}Remind</button> <button type="button" class="tac-btn tac-btn-sm" onclick="tacHwtWhatsApp('${tacJs(r.staffId)}')">WhatsApp</button>` : ''}</td>
    </tr>${detail}`;
  }).join('');
  const behindAll = m.rows.filter(r => r.notMarked && r.staffId).length;
  return `${kpis}
  <div class="tac-chips" role="group" aria-label="Homework marking filter">${chips}</div>
  ${tacHwtCfg ? `<div class="tac-note" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:8px 0;">${tacIcon('bell', 14)}<span><b>Automatic reminder</b> to teachers with unmarked homework, every school day (not Sundays or holidays):</span>
    <button type="button" class="tac-chip ${tacHwtCfg.enabled ? 'on' : ''}" aria-pressed="${tacHwtCfg.enabled}" onclick="tacHwtSaveCfg({enabled:${!tacHwtCfg.enabled}})">${tacHwtCfg.enabled ? 'On' : 'Off'}</button>
    <label>at <select aria-label="Reminder time" onchange="tacHwtSaveCfg({hour:Number(this.value)})" ${tacHwtCfg.enabled ? '' : 'disabled'}>${[12,13,14,15,16,17,18].map(h => `<option value="${h}" ${tacHwtCfg.hour === h ? 'selected' : ''}>${h % 12 || 12}:00 ${h >= 12 ? 'pm' : 'am'}</option>`).join('')}</select></label></div>` : ''}
  <div class="tac-panel"><div class="tac-panel-h"><h3>Homework marking by teacher <small>mark on the due date · last ${TAC_HWT_LATE_DAYS} days</small></h3>
    <span style="display:flex;gap:8px;flex-wrap:wrap;">${behindAll ? `<button type="button" class="tac-btn tac-btn-sm tac-btn-pri" onclick="tacHwtRemindAll()">${tacIcon('bell', 14)}Remind all (${behindAll})</button>` : ''}<button type="button" class="tac-btn tac-btn-sm" onclick="tacHwtCsv()">${tacIcon('download', 14)}Export</button><button type="button" class="tac-btn tac-btn-sm" onclick="tacHwtRefresh()">${tacIcon('refresh', 14)}Refresh</button></span></div>
    ${rows.length ? `<div class="tac-scroll"><table class="tac-table"><thead><tr><th scope="col">Teacher</th><th scope="col">Homework due</th><th scope="col">Marked</th><th scope="col">Status</th><th scope="col"><span class="tac-sr">Actions</span></th></tr></thead><tbody>${body}</tbody></table></div>`
      : `<div class="tac-empty">${tacIcon('check', 28)}<b>${tacHwtFilter === 'behind' ? 'Everyone has marked their homework' : 'No homework to show'}</b>Homework that is due is marked by its teacher.</div>`}
  </div>`;
}
