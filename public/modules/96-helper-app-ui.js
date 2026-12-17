/* Helper (Aya) app add-on: office screen (Staff > Attendance > Helper Duties tab).
   Only sent to schools that have the add-on. Who is a helper, the daily duty list, who has finished today, and problems reported. */
(function(){
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){ console.log(m); } };
  const api = async (url, opt) => {
    const r = await fetch(url, Object.assign({ credentials: 'include', headers: { 'Content-Type': 'application/json' } }, opt || {}));
    let d = null; try{ d = await r.json(); }catch(e){}
    if(!r.ok) throw new Error((d && d.error) || 'Something went wrong.');
    return d;
  };
  const hm = t => { try{ return t ? new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '—'; }catch(e){ return '—'; } };
  const when = t => { try{ return t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—'; }catch(e){ return '—'; } };
  let host = null, model = null;

  async function paint(){
    if(!host) return;
    try{ model = await api('/api/helper/manage'); }catch(e){ host.innerHTML = '<div class="empty-state"><b>' + esc(e.message) + '</b></div>'; return; }
    const d = model, edit = d.canEdit;
    const helpers = d.staff.filter(s => s.helper), rest = d.staff.filter(s => !s.helper);
    const today = helpers.length ? helpers.map(s => `<tr><td>${esc(s.name)}</td><td>${esc(s.designation || '—')}</td><td><span class="pill" style="${s.done === s.total && s.total ? 'background:rgba(40,140,80,0.15);color:#1d6b3b;' : ''}">${esc(s.words)}</span></td><td>${s.last ? hm(s.last) : '—'}</td>${edit ? `<td><a href="#" onclick="helperRemove('${esc(s.id)}');return false;">Remove</a></td>` : ''}</tr>`).join('')
      : `<tr><td colspan="${edit ? 5 : 4}"><div class="empty-state"><b>No helpers chosen yet</b>${edit ? 'Pick them below under "Who is a helper".' : ''}</div></td></tr>`;
    const tasks = d.tasks.map((t, i) => `<div class="helperTask" style="display:flex;gap:8px;align-items:center;margin-bottom:6px" data-id="${esc(t.id)}"><input class="input hTitle" value="${esc(t.title)}" maxlength="120" style="flex:1;max-width:420px" ${edit ? '' : 'disabled'}><label style="font-size:.8rem"><input type="checkbox" class="hOn" ${t.active ? 'checked' : ''} ${edit ? '' : 'disabled'}> in use</label>${edit ? `<button type="button" class="btn btn-ghost btn-sm" onclick="helperUp(${i})">↑</button><button type="button" class="btn btn-ghost btn-sm" onclick="helperDrop(${i})">Delete</button>` : ''}</div>`).join('');
    const pick = rest.map(s => `<label style="display:flex;gap:8px;align-items:center;padding:4px 0"><input type="checkbox" class="hPick" value="${esc(s.id)}"> ${esc(s.name)} <small style="color:var(--ink-soft)">${esc(s.designation || '')}${s.suggested ? ' · looks like a helper' : ''}</small></label>`).join('');
    const reps = d.reports.length ? d.reports.map(r => `<tr><td>${esc(when(r.at))}</td><td>${esc(r.by)}</td><td>${esc(r.kind)}</td><td>${esc(r.note || '—')}</td><td>${r.status === 'Open' ? (edit ? `<button type="button" class="btn btn-primary btn-sm" onclick="helperDone('${esc(r.id)}')">Mark done</button>` : 'Open') : `Done ${esc(when(r.resolvedAt))}${r.resolvedBy ? ' · ' + esc(r.resolvedBy) : ''}`}</td></tr>`).join('') : '<tr><td colspan="5"><div class="empty-state"><b>No problems reported</b></div></td></tr>';
    host.innerHTML = `
      <p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 14px;max-width:680px">Helpers (for example an Aya) sign in on their phone and see only their own duties. They tick duties as they finish, report problems, and read notices. Nothing about students or fees is shown to them.</p>
      <div class="dash-section-title"><div><h3>Today (${esc(d.date)})</h3></div></div>
      <div class="table-wrap"><table><thead><tr><th>Helper</th><th>Designation</th><th>Duties</th><th>Last ticked</th>${edit ? '<th></th>' : ''}</tr></thead><tbody>${today}</tbody></table></div>
      ${edit ? `<div class="card" style="padding:14px;margin:16px 0"><b>Who is a helper</b><div style="font-size:.82rem;color:var(--ink-soft);margin-bottom:6px">Tick the staff who should get the helper phone page. They also need a staff login, set up in Users &amp; Roles.</div><div style="max-height:220px;overflow:auto">${pick || '<small>Everyone is already a helper.</small>'}</div><button type="button" class="btn btn-primary btn-sm" style="margin-top:8px" onclick="helperAdd()">Add ticked staff</button></div>` : ''}
      <div class="card" style="padding:14px;margin:16px 0"><b>Daily duty list</b> <small style="color:var(--ink-soft)">(the same list for every helper)</small><div id="helperTasks" style="margin-top:8px">${tasks}</div>
        ${edit ? `<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><input class="input" id="helperNew" placeholder="New duty, e.g. Water tank checked" maxlength="120" style="max-width:320px"><button type="button" class="btn btn-ghost btn-sm" onclick="helperNewTask()">Add</button><button type="button" class="btn btn-primary btn-sm" onclick="helperSaveTasks()">Save duty list</button></div>` : ''}</div>
      <div class="dash-section-title"><div><h3>Problems reported</h3></div></div>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>By</th><th>Problem</th><th>Note</th><th>Status</th></tr></thead><tbody>${reps}</tbody></table></div>`;
  }
  const readTasks = () => [...document.querySelectorAll('#helperTasks .helperTask')].map(r => ({ id: r.dataset.id || '', title: r.querySelector('.hTitle').value, active: r.querySelector('.hOn').checked }));
  window.helperRender = function(body){ host = body; body.innerHTML = '<div class="empty-state">Loading…</div>'; paint(); };
  window.helperAdd = async function(){
    const add = [...document.querySelectorAll('.hPick:checked')].map(x => x.value); if(!add.length){ toast('Tick at least one person.'); return; }
    const ids = model.staff.filter(s => s.helper).map(s => s.id).concat(add);
    try{ await api('/api/helper/manage/staff', { method: 'POST', body: JSON.stringify({ ids }) }); toast('Saved'); paint(); }catch(e){ toast(e.message); }
  };
  window.helperRemove = async function(id){
    const ids = model.staff.filter(s => s.helper && String(s.id) !== String(id)).map(s => s.id);
    try{ await api('/api/helper/manage/staff', { method: 'POST', body: JSON.stringify({ ids }) }); toast('Removed'); paint(); }catch(e){ toast(e.message); }
  };
  window.helperNewTask = function(){ const i = document.getElementById('helperNew'), v = (i.value || '').trim(); if(!v) return; model.tasks = readTasks().concat([{ id: '', title: v, active: true }]); i.value = ''; paintTasksOnly(); };
  window.helperDrop = function(i){ const l = readTasks(); l.splice(i, 1); model.tasks = l; paintTasksOnly(); };
  window.helperUp = function(i){ const l = readTasks(); if(i > 0){ const t = l[i]; l[i] = l[i - 1]; l[i - 1] = t; } model.tasks = l; paintTasksOnly(); };
  function paintTasksOnly(){ const keep = model; paintFrom(keep); }
  function paintFrom(m){
    const box = document.getElementById('helperTasks'); if(!box) return;
    box.innerHTML = m.tasks.map((t, i) => `<div class="helperTask" style="display:flex;gap:8px;align-items:center;margin-bottom:6px" data-id="${esc(t.id)}"><input class="input hTitle" value="${esc(t.title)}" maxlength="120" style="flex:1;max-width:420px"><label style="font-size:.8rem"><input type="checkbox" class="hOn" ${t.active ? 'checked' : ''}> in use</label><button type="button" class="btn btn-ghost btn-sm" onclick="helperUp(${i})">↑</button><button type="button" class="btn btn-ghost btn-sm" onclick="helperDrop(${i})">Delete</button></div>`).join('');
  }
  window.helperSaveTasks = async function(){
    try{ await api('/api/helper/manage/tasks', { method: 'POST', body: JSON.stringify({ tasks: readTasks() }) }); toast('Duty list saved'); paint(); }catch(e){ toast(e.message); }
  };
  window.helperDone = async function(id){ try{ await api('/api/helper/manage/report', { method: 'POST', body: JSON.stringify({ id }) }); toast('Marked done'); paint(); }catch(e){ toast(e.message); } };

  /* Show the tab only to people who can manage it, once the server confirms the add-on is on. */
  (async function show(){
    for(let i = 0; i < 20; i++){
      const b = document.getElementById('stattab-helper');
      let u = null; try{ u = (typeof currentUser !== 'undefined') ? currentUser : null; }catch(e){}
      if(b && u && u.role){
        try{ const s = await api('/api/helper/status'); if(s.enabled && s.manager) b.style.display = ''; }catch(e){}
        return;
      }
      await new Promise(r => setTimeout(r, 1500));
    }
  })();
})();
