/* Biometric Attendance add-on screen (Staff > Attendance > Biometric Sync tab).
   Only sent to schools that have the add-on. Replaces the plain punch list with: connection key, auto-mark switch,
   "match device users to staff" and the recent punches. */
(function(){
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){ console.log(m); } };
  const api = async (url, opt) => {
    const r = await fetch(url, Object.assign({ credentials: 'include', headers: { 'Content-Type': 'application/json' } }, opt || {}));
    let d = null; try{ d = await r.json(); }catch(e){}
    if(!r.ok) throw new Error((d && d.error) || 'Something went wrong.');
    return d;
  };
  let host = null, newKey = '';
  const fmt = t => { try{ return t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; }catch(e){ return '—'; } };

  const hm = t => { try{ return t ? new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '—'; }catch(e){ return '—'; } };
  const hrs = (a, b) => { if(!a || !b) return '—'; const m = Math.round((new Date(b) - new Date(a)) / 60000); return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; };
  let dayDate = '';
  async function dailyHtml(){
    let d; try{ d = await api('/api/biometric/daily' + (dayDate ? '?date=' + encodeURIComponent(dayDate) : '')); }catch(e){ return ''; }
    dayDate = d.date;
    const tracked = d.staff.filter(s => s.pattern !== 'exempt'); const done = tracked.filter(s => s.count).length;
    const trackSel = s => `<select class="input" onchange="bioPattern('${esc(s.staffId)}', this.value)" style="min-width:140px;font-size:.78rem"><option value="staff" ${s.pattern === 'staff' ? 'selected' : ''}>Teaching / office</option><option value="driver" ${s.pattern === 'driver' ? 'selected' : ''}>Driver</option><option value="morning" ${s.pattern === 'morning' ? 'selected' : ''}>Part-time · morning only</option><option value="afternoon" ${s.pattern === 'afternoon' ? 'selected' : ''}>Part-time · afternoon only</option><option value="stays" ${s.pattern === 'stays' ? 'selected' : ''}>Stays at school (lunch at school)</option><option value="exempt" ${s.pattern === 'exempt' ? 'selected' : ''}>Not tracked</option></select>`;
    const sg = !!d.single, nc = sg ? 5 : 7;
    const t2 = (x) => x ? hm(x) : '—';
    const nopunch = '<span class="pill" style="background:rgba(203,154,46,0.18);color:#8a6a1f;">No punch</span>';
    const flagsOf = s => (s.late ? '<span class="pill" style="background:rgba(203,80,46,0.15);color:#9a3a1a;">Late</span> ' : '') + (s.check ? '<span title="' + esc(s.note || '') + '">⚠️ ' + esc(s.note || '') + '</span> ' : '') + (s.flags || []).map(f => '<small style="color:#9a3a1a">' + esc(f) + '</small>').join(' · ');
    const mark = (s, k) => (s.manual || []).some(q => q.at === k) ? ' ✎' : '';
    const cell = (s, k) => { const v = s.times && s.times[k]; return '<td>' + (v ? '<b>' + hm(v) + '</b>' + mark(s, v) : '—') + '</td>'; };
    const rows = d.staff.map(s => s.pattern === 'exempt'
      ? `<tr style="opacity:.6"><td>${esc(s.name)}</td><td colspan="${nc}"><small style="color:var(--ink-soft)">Not tracked by biometric attendance — the office marks this person by hand.${s.count ? ' (' + s.punches.map(hm).join(' · ') + ' punched, ignored)' : ''}</small></td><td>${trackSel(s)}</td></tr>`
      : `<tr><td>${esc(s.name)}${s.pattern === 'driver' ? ' <small style="color:var(--ink-soft)">(driver)</small>' : ''}${s.pattern === 'morning' ? ' <small style="color:var(--ink-soft)">(morning only)</small>' : ''}${s.pattern === 'afternoon' ? ' <small style="color:var(--ink-soft)">(afternoon only)</small>' : ''}${s.pattern === 'stays' ? ' <small style="color:var(--ink-soft)">(stays at school)</small>' : ''}</td>${s.count ? (cell(s, 'mIn') + cell(s, 'mOut') + (sg ? '' : cell(s, 'aIn') + cell(s, 'aOut'))) : `<td colspan="${sg ? 2 : 4}">${s.onDuty ? '<span class="pill" style="background:rgba(46,125,203,.13);color:#1f5a8a">On duty</span> <small>' + esc(s.onDuty) + '</small>' : nopunch}</td>`}<td>${hrs(s.firstIn, s.lastOut)}</td><td>${flagsOf(s) || ''}</td><td style="font-size:.78rem">${s.count ? s.punches.map(x => hm(x) + mark(s, x)).join(' · ') : '—'}${(s.manual || []).length ? ' ' + s.manual.map(q => `<a href="#" title="${esc(q.note || '')} — remove" onclick="bioManualRemove('${esc(q.id)}');return false;">×</a>`).join('') : ''}</td><td>${trackSel(s)}</td></tr>`).join('');
    const addOpts = '<option value="">— staff member —</option>' + d.staff.map(x => `<option value="${esc(x.staffId)}">${esc(x.name)}</option>`).join('');
    return `<div class="card" style="padding:16px;margin-bottom:16px;">
      <h3 style="margin:0 0 8px">Daily punches</h3>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px"><label>Date <input type="date" class="input" id="bioDay" value="${esc(d.date)}" max="${esc(d.today)}" style="max-width:170px" onchange="bioDayGo(this.value)"></label><b>${done} of ${tracked.length}</b> staff punched${sg ? ' · <span class="pill" style="background:rgba(46,125,203,.13);color:#1f5a8a">Single-session day: one punch is enough</span>' : ''}</div>
      <div class="table-wrap"><table><thead><tr><th>Staff</th><th>${sg ? 'In' : 'Morning In'}</th><th>${sg ? 'Out (optional)' : 'Morning Out'}</th>${sg ? '' : '<th>Afternoon In</th><th>Afternoon Out</th>'}<th>Hours</th><th>Flags</th><th>All punch times</th><th>Tracking</th></tr></thead><tbody>${rows}</tbody></table></div>
      <details style="margin-top:12px"><summary style="cursor:pointer;font-weight:600">＋ Add a missed punch by hand</summary>
        <p style="font-size:.82rem;color:var(--ink-soft);margin:8px 0">For a staff member whose fingerprint was not read (for example mehandi on the finger). It counts like a device punch and is marked "✎" with your reason. You can remove it with ×.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end"><label>Staff <select class="input" id="bioM_staff" style="min-width:200px">${addOpts}</select></label><label>Date <input type="date" class="input" id="bioM_date" value="${esc(d.date)}" max="${esc(d.today)}"></label><label>Time <input type="time" class="input" id="bioM_time"></label><label>Reason <input type="text" class="input" id="bioM_note" placeholder="fingerprint not read" style="min-width:200px"></label><button type="button" class="btn btn-primary btn-sm" onclick="bioManualAdd()">Add punch</button></div>
      </details>
      ${d.unmatchedPunches.length ? `<p style="font-size:.8rem;color:var(--ink-soft);margin:8px 0 0">Punches from device IDs not matched to staff: ${d.unmatchedPunches.map(u => esc(u.deviceUserId) + ' (' + u.punches.map(hm).join(', ') + ')').join('; ')}</p>` : ''}
    </div>`;
  }
  window.bioManualAdd = async function(){
    const g = k => (document.getElementById('bioM_' + k) || {}).value || '';
    try{ const d = await api('/api/biometric/manual', { method: 'POST', body: JSON.stringify({ staffId: g('staff'), date: g('date'), time: g('time'), note: g('note') }) }); toast('Punch added' + (d.marked ? ' · attendance marked' : '')); bioDayCache = {}; paint(); }catch(e){ toast(e.message); }
  };
  window.bioManualRemove = async function(punchId){
    if(!confirm('Remove this hand-added punch? Attendance already marked from it is not changed.')) return;
    try{ await api('/api/biometric/manual/remove', { method: 'POST', body: JSON.stringify({ punchId }) }); toast('Removed'); bioDayCache = {}; paint(); }catch(e){ toast(e.message); }
  };
  /* The same day data, for the regular Staff Attendance table (cached for a minute). */
  let bioDayCache = {};
  window.bioDayInfo = async function(date){
    const c = bioDayCache[date];
    if(c && Date.now() - c.at < 60000) return c.d;
    const d = await api('/api/biometric/daily?date=' + encodeURIComponent(date));
    bioDayCache[date] = { at: Date.now(), d };
    return d;
  };
  window.bioHM = hm;
  window.bioDayGo = function(v){ dayDate = v; paint(); };


  /* ---------- Staff Types: pick a type for each person; timings stay hidden unless you open them ---------- */
  const TK = [['dutyFrom','Duty starts'],['lateAfter','Late after'],['lunchFrom','Lunch starts'],['lunchTo','Lunch ends'],['dutyTo','Day ends'],['earlyOutBefore','Left early before']];
  function typeOpts(ty, sel){ return '<option value="">— not set —</option>' + ty.types.map(t => `<option value="${esc(t.id)}" ${sel === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join(''); }
  function typesHtml(ty, adm){
    const cards = ty.types.map(t => {
      const own = Object.keys(t.overrides || {}).length;
      return `<div style="border:1px solid var(--line,#e5e0d6);border-radius:10px;padding:12px;min-width:220px;flex:1">
        <b>${esc(t.name)}</b> <span class="pill">${t.count} ${t.count === 1 ? 'person' : 'people'}</span>
        <div style="font-size:.82rem;color:var(--ink-soft);margin:4px 0 8px">${esc(t.desc)}</div>
        ${t.pattern === 'exempt' ? '' : `<div style="font-size:.8rem;margin-bottom:8px">Arrives ${esc(t.rules.dutyFrom)} · Late after ${esc(t.rules.lateAfter)} · Leaves ${esc(t.rules.dutyTo)}${own ? ' <small style="color:#8a6a1f">(own timings)</small>' : ''}</div>`}
        ${adm && t.pattern !== 'exempt' && t.pattern !== 'driver' ? `<a href="#" onclick="bioTypeEdit('${esc(t.id)}');return false;">Change timings</a>` : ''}
        ${adm && t.custom ? ` · <a href="#" onclick="bioTypeDel('${esc(t.id)}');return false;" style="color:#b3261e">Delete type</a>` : ''}
        <div id="bioTE_${esc(t.id)}"></div></div>`;
    }).join('');
    const rows = ty.people.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.designation || '—')}</td><td><select class="input bioTyp" data-id="${esc(p.id)}" data-sug="${esc(p.suggested)}" style="min-width:210px">${typeOpts(ty, p.typeId)}</select></td><td>${p.typeId ? '' : `<small style="color:var(--ink-soft)">suggested: ${esc((ty.types.find(t => t.id === p.suggested) || {}).name || '')}</small>`}</td></tr>`).join('');
    const log = (ty.log || []).slice(0, 8).map(l => `<li>${esc(fmt(l.at))} · ${esc(l.by || '')} · ${esc(l.text)}</li>`).join('');
    return `<div class="card" style="padding:16px;margin-bottom:16px;">
      <h3 style="margin:0 0 4px">Staff Types</h3>
      <p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 10px">Give each person a type. The type decides how their punches are read. People with no type keep working exactly as before.</p>
      ${ty.notSet ? `<div style="padding:10px;border-radius:8px;background:rgba(203,154,46,0.15);margin-bottom:12px"><b>${ty.notSet} ${ty.notSet === 1 ? 'person has' : 'people have'} no type yet.</b> ${adm ? 'Press <b>Fill suggestions</b> below, check the list, then <b>Save all</b>.' : ''}</div>` : '<div style="padding:10px;border-radius:8px;background:rgba(40,140,80,0.12);margin-bottom:12px"><b>Everyone has a type.</b></div>'}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">${cards}</div>
      ${adm ? `<div style="margin-bottom:14px"><b>Add your own type</b> — copy of <select class="input" id="bioNewFrom" style="max-width:220px">${ty.types.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select> named <input class="input" id="bioNewName" placeholder="e.g. Night watchman" style="max-width:200px"> <button type="button" class="btn btn-ghost btn-sm" onclick="bioTypeAdd()">Add type</button></div>` : ''}
      <div class="table-wrap"><table><thead><tr><th>Staff member</th><th>Designation</th><th>Staff type</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="4">No staff yet.</td></tr>'}</tbody></table></div>
      ${adm ? `<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm" onclick="bioTypeFill()">Fill suggestions</button><button type="button" class="btn btn-primary btn-sm" onclick="bioTypeSave()">Save all</button><button type="button" class="btn btn-ghost btn-sm" onclick="bioTypePrint()">Print list</button></div>` : '<small>Only the Admin can change types.</small>'}
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--line,#e5e0d6)"><b>Test it</b> — nothing is saved<br>
        <select class="input" id="bioTestType" style="max-width:240px">${ty.types.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select>
        <input class="input" id="bioTestTimes" placeholder="Punch times, e.g. 08:45 16:40" style="max-width:260px">
        <button type="button" class="btn btn-ghost btn-sm" onclick="bioTypeTest()">Show result</button>
        <div id="bioTestOut" style="margin-top:6px;font-weight:600"></div></div>
      ${log ? `<details style="margin-top:12px"><summary>Change history</summary><ul style="font-size:.8rem;color:var(--ink-soft)">${log}</ul></details>` : ''}
    </div>`;
  }
  window.bioTypeFill = function(){ document.querySelectorAll('.bioTyp').forEach(s => { if(!s.value) s.value = s.dataset.sug; }); toast('Suggestions filled in. Check the list, then press Save all.'); };
  window.bioTypeSave = async function(){
    const a = [...document.querySelectorAll('.bioTyp')].filter(s => s.value).map(s => ({ staffId: s.dataset.id, typeId: s.value }));
    try{ const d = await api('/api/biometric/types/assign', { method: 'POST', body: JSON.stringify({ assignments: a }) }); toast(d.changed ? d.changed + ' saved' : 'Nothing changed'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioTypeAdd = async function(){
    const name = (document.getElementById('bioNewName') || {}).value || '', copyFrom = (document.getElementById('bioNewFrom') || {}).value || '';
    try{ await api('/api/biometric/types/save', { method: 'POST', body: JSON.stringify({ name, copyFrom }) }); toast('Type added'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioTypeDel = async function(id){
    if(!confirm('Delete this type?')) return;
    try{ await api('/api/biometric/types/delete', { method: 'POST', body: JSON.stringify({ id }) }); toast('Deleted'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioTypeEdit = async function(id){
    const box = document.getElementById('bioTE_' + id); if(!box) return;
    if(box.innerHTML){ box.innerHTML = ''; return; }
    const ty = await api('/api/biometric/types'); const t = ty.types.find(x => x.id === id); if(!t) return;
    box.innerHTML = '<div style="margin-top:8px;display:grid;gap:6px">' + TK.map(([k, l]) => `<label style="font-size:.8rem">${l} <input type="time" class="input" id="bioTR_${esc(id)}_${k}" value="${esc(t.rules[k])}" style="max-width:130px"></label>`).join('') +
      `<div><button type="button" class="btn btn-primary btn-sm" onclick="bioTypeRules('${esc(id)}')">Save</button> <button type="button" class="btn btn-ghost btn-sm" onclick="bioTypeRules('${esc(id)}',true)">Use school timings</button></div></div>`;
  };
  window.bioTypeRules = async function(id, reset){
    const rules = {}; if(!reset) TK.forEach(([k]) => { rules[k] = (document.getElementById('bioTR_' + id + '_' + k) || {}).value || ''; });
    try{ await api('/api/biometric/types/save', { method: 'POST', body: JSON.stringify({ id, rules }) }); toast('Saved'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioTypeTest = async function(){
    const typeId = (document.getElementById('bioTestType') || {}).value, times = (document.getElementById('bioTestTimes') || {}).value || '', out = document.getElementById('bioTestOut');
    try{ const d = await api('/api/biometric/types/test', { method: 'POST', body: JSON.stringify({ typeId, times }) }); out.textContent = d.result; }catch(e){ out.textContent = e.message; }
  };
  window.bioTypePrint = async function(){
    const ty = await api('/api/biometric/types');
    const html = '<h2>Staff types</h2>' + ty.types.map(t => `<h3>${esc(t.name)} (${t.count})</h3><p>${esc(t.desc)}</p><ul>${ty.people.filter(p => p.typeId === t.id).map(p => '<li>' + esc(p.name) + '</li>').join('')}</ul>`).join('') + (ty.notSet ? `<h3>Not set (${ty.notSet})</h3><ul>${ty.people.filter(p => !p.typeId).map(p => '<li>' + esc(p.name) + '</li>').join('')}</ul>` : '');
    const w = window.open('', '_blank'); if(!w){ toast('Allow pop-ups to print.'); return; } w.document.write('<html><body style="font-family:sans-serif">' + html + '</body></html>'); w.document.close(); w.print();
  };

  async function paint(){
    if(!host || !host.isConnected) return;
    host.innerHTML = '<div class="empty-state">Loading…</div>';
    let st, un, pu, rl, ty;
    try{ [st, un, pu, rl, ty] = await Promise.all([api('/api/biometric/settings'), api('/api/biometric/unmapped'), api('/api/biometric/punches?limit=60'), api('/api/biometric/rules'), api('/api/biometric/types')]); }
    catch(e){ host.innerHTML = '<div class="empty-state"><b>Could not load</b>' + esc(e.message) + '</div>'; return; }
    const adm = !!st.isAdmin;
    const rules = rl.rules;
    const today = new Date().toISOString().slice(0, 10);
    const staffOpts = un.staff.filter(s => !s.biometricId).map(s => ({ id: s.id, name: s.name }));
    const unRows = un.unmapped.map(u => {
      const best = u.suggestions[0];
      const opts = '<option value="">— choose staff —</option>' + staffOpts.map(s => `<option value="${esc(s.id)}" ${best && best.id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
      return `<tr><td><input type="checkbox" class="bioHide" value="${esc(u.deviceUserId)}"></td><td>${esc(u.name || '—')}</td><td>${esc(u.deviceUserId)}</td><td><select class="input" id="bioSel_${esc(u.deviceUserId)}" style="min-width:200px">${opts}</select> ${best ? `<small style="color:var(--ink-soft)">suggested</small>` : ''}</td><td><button type="button" class="btn btn-primary btn-sm" onclick="bioMatch('${esc(u.deviceUserId)}')">Match</button></td></tr>`;
    }).join('');
    const daily = await dailyHtml();
    const matchedRows = (un.matched || []).map(m => `<tr><td>${esc(m.staffName)}</td><td>${esc(m.deviceUserId)}</td><td>${esc(m.deviceName || '—')}</td><td>${m.typeId ? esc((ty.types.find(t => t.id === m.typeId) || {}).name || '') : '<span class="pill" style="background:rgba(203,154,46,0.18);color:#8a6a1f;">Not set</span>'}</td><td><button type="button" class="btn btn-ghost btn-sm" onclick="bioUnmatch('${esc(m.staffId)}')">Change / remove</button></td></tr>`).join('');
    host.innerHTML = `
      <div class="pay-summary-box" style="margin-bottom:16px;"><div class="pay-summary-grid">
        <div class="pay-summary-item"><span>Punches received</span><b>${st.punchCount}</b></div>
        <div class="pay-summary-item"><span>Latest punch</span><b style="font-size:1rem">${fmt(st.lastPunchAt)}</b></div>
        <div class="pay-summary-item ${un.unmapped.length ? 'highlight' : ''}"><span>Device users to match</span><b>${un.unmapped.length}</b></div>
      </div></div>
      <div class="card" style="padding:16px;margin-bottom:16px;max-width:760px;">
        <h3 style="margin:0 0 8px">1 · Connection</h3>
        <p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 10px">The small helper program on the office computer needs this key to send punches here. ${st.keySet ? 'A key is set.' : '<b>No key yet.</b>'}</p>
        ${adm ? `<button type="button" class="btn btn-ghost btn-sm" onclick="bioMakeKey()">${st.keySet ? 'Make a new key' : 'Make the key'}</button>` : '<small>Only the Admin can make the key.</small>'}
        ${newKey ? `<div style="margin-top:10px;padding:10px;border:1px dashed #cb9a2e;border-radius:8px;background:#fffaf0"><b>Copy this key now. It is shown only once.</b><br><code id="bioKeyBox" style="word-break:break-all;user-select:all">${esc(newKey)}</code><br><button type="button" class="btn btn-ghost btn-sm" style="margin-top:6px" onclick="bioCopyKey()">Copy</button> <small>Paste it into the helper's config file. A new key stops the old one from working.</small></div>` : ''}
      </div>
      <div class="card" style="padding:16px;margin-bottom:16px;max-width:760px;">
        <h3 style="margin:0 0 8px">2 · Mark attendance automatically</h3>
        <p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 10px">When ON, a staff member with a punch is marked <b>Present</b> for that day, from the start date below. A day the office already marked by hand is never changed. When OFF, punches are only listed here.</p>
        ${adm ? `<label style="display:inline-flex;gap:8px;align-items:center;margin-right:14px"><input type="checkbox" id="bioAuto" ${st.autoMark ? 'checked' : ''}> Mark automatically</label>
        <label>Start date <input type="date" class="input" id="bioStart" value="${esc(st.startDate || '')}" max="${today}" style="max-width:170px"></label>
        <label style="display:block;margin-top:8px"><input type="checkbox" id="bioAlert" ${st.alertStaff ? 'checked' : ''}> Send each teacher a phone alert for their own punch (their time, In/Out, and Late)</label>
        <label>Show Late and flags from <input type="date" class="input" id="bioFlags" value="${esc(st.flagsFrom || '')}" style="max-width:170px"></label>
        <small style="display:block;color:var(--ink-soft);margin-top:6px">Settling-in days: pick a date 3–4 days ahead. Until then punches only mark <b>Present</b> — nobody is marked Late and no flags are shown. Leave empty to apply them from the start.</small>
        <button type="button" class="btn btn-primary btn-sm" onclick="bioSaveSettings()">Save</button>
        <div style="font-size:.78rem;color:var(--ink-soft);margin-top:6px">Choose the day the device clock was correct. Earlier punches are kept in the list but never mark attendance.</div>`
        : `<b>${st.autoMark ? 'ON' : 'OFF'}</b>${st.startDate ? ' · from ' + esc(st.startDate) : ''}`}
      </div>
      ${typesHtml(ty, adm)}
      <div class="card" style="padding:16px;margin-bottom:16px;max-width:760px;">
        <h3 style="margin:0 0 8px">School timings — used by every Staff Type unless you change them there</h3>
        <p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 10px">The device's own In/Out button is <b>never used</b> (people press it wrongly). Only the <b>time</b> of each punch counts, worked out in order: the first punch of the day is the <b>Morning In</b> (early arrivals are fine), a punch in the lunch window is the <b>Morning Out</b>, the next is the <b>Afternoon In</b>, and the last punch of the day is the <b>Afternoon Out</b>. Drivers need only <b>one punch per session</b>. On a <b>single-session day</b> (Attendance → Settings) <b>one punch is enough</b>. Flags (Late, Late back, Left early, Out not punched) are only shown, never changed by the device.</p>
        ${(() => { const f = (k, label, hint) => adm ? `<label style="min-width:150px">${label} <input type="time" class="input" id="bioR_${k}" value="${esc(rules[k])}"><small style="display:block;color:var(--ink-soft)">${hint}</small></label>` : `<div><small style="color:var(--ink-soft)">${label}</small><br><b>${esc(rules[k])}</b></div>`;
          return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px">
          <div style="border:1px solid var(--line,#e5e0d6);border-radius:10px;padding:12px"><b>🌅 Morning session</b><div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
            ${f('inOpens', 'In opens', 'earlier punches are ignored')}${f('dutyFrom', 'Duty starts', 'official start')}${f('lateAfter', 'Late after', 'first punch later = Late')}${f('lunchFrom', 'Out window opens', 'lunch break starts')}</div></div>
          <div style="border:1px solid var(--line,#e5e0d6);border-radius:10px;padding:12px"><b>🌇 Afternoon session</b><div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
            ${f('lunchTo', 'In window closes', 'lunch break ends')}${f('afterLateAfter', 'Late back after', 'flagged, not marked')}${f('outFrom', 'Out window opens', 'a lone punch from here on = Out')}${f('earlyOutBefore', 'Left early before', 'last punch earlier = flagged')}${f('dutyTo', 'Day ends', 'missing Out is flagged after this')}</div></div>
          <div style="border:1px solid var(--line,#e5e0d6);border-radius:10px;padding:12px"><b>🖐 Repeat presses</b><div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
            ${f('repeat', 'Ignore a repeat within', 'hh:mm — default 00:10 (10 minutes)')}</div></div></div>`; })()}
        ${adm ? '<div style="margin-top:12px"><button type="button" class="btn btn-primary btn-sm" onclick="bioSaveRules()">Save timings</button></div>' : ''}
      </div>
      <div class="card" style="padding:16px;margin-bottom:16px;">
        <h3 style="margin:0 0 8px">3 · Match device users to staff</h3>
        ${un.unmapped.length ? `<p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 10px">These names are on the device but not yet linked to a staff member. Check the suggestion and click <b>Match</b>.</p>
        <div class="table-wrap"><table><thead><tr><th></th><th>Name on device</th><th>Device ID</th><th>Staff member</th><th></th></tr></thead><tbody>${unRows}</tbody></table></div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm" onclick="bioHide(false)">Hide ticked</button><button type="button" class="btn btn-ghost btn-sm" onclick="bioHide(true)">Hide all of these</button></div>
        <small style="color:var(--ink-soft)">Hiding only removes them from this list. Nothing is deleted from the device.</small>`
        : `<div class="empty-state"><b>Nothing to match</b>${st.punchCount ? 'Every device user is linked to a staff member.' : 'Device users appear here after the helper program runs for the first time.'}</div>`}
      </div>
      ${un.hidden ? `<p style="font-size:.8rem;color:var(--ink-soft);margin:-8px 0 16px">${un.hidden} hidden device user(s). <a href="#" onclick="bioUnhide();return false;">Show them again</a></p>` : ''}
      ${daily}
      ${matchedRows ? `<div class="card" style="padding:16px;margin-bottom:16px;">
        <h3 style="margin:0 0 8px">Already matched</h3>
        <p style="font-size:.85rem;color:var(--ink-soft);margin:0 0 10px">Matched the wrong person? Click <b>Change / remove</b>. The device user goes back to the list above and you can match again.</p>
        <div class="table-wrap"><table><thead><tr><th>Staff member</th><th>Device ID</th><th>Name on device</th><th>Staff type</th><th></th></tr></thead><tbody>${matchedRows}</tbody></table></div></div>` : ''}
      <div class="dash-section-title"><div><h3>Recent punches</h3></div></div>
      <div class="table-wrap"><table><thead><tr><th>Time</th><th>Device ID</th><th>Staff</th><th>Device</th></tr></thead><tbody>
      ${pu.length ? pu.map(p => `<tr><td>${fmt(p.punchedAt)}</td><td>${esc(p.deviceUserId)}</td><td>${p.matched ? esc(p.staffName || '—') : '<span class="pill" style="background:rgba(203,154,46,0.18);color:#8a6a1f;">Not matched</span>'}</td><td>${esc(p.deviceSerial || '')}</td></tr>`).join('') : '<tr><td colspan="4"><div class="empty-state"><b>No punches yet</b>They appear here once the helper program starts sending.</div></td></tr>'}
      </tbody></table></div>`;
    /* Roles & Permissions > Biometric Sync: switch off controls this role may not use (the server refuses them as well). */
    const can = st.can || { view: true, create: adm, edit: adm, delete: adm };
    const off = (sel) => host.querySelectorAll(sel).forEach(el => { el.disabled = true; el.style.opacity = '.45'; el.style.pointerEvents = 'none'; el.title = 'Not allowed for your role'; });
    if(!can.edit) off('[onclick*="bioMatch"],[onclick*="bioUnmatch"],[onclick*="bioHide"],[onclick*="bioUnhide"],[onclick*="bioPattern"],[onchange*="bioPattern"],.bioHide,[id^="bioPat"],[id^="bioM_map"],[id^="bioMap"]');
    if(!can.create) off('[onclick*="bioManualAdd"]');
    if(!can.delete) off('[onclick*="bioManualRemove"]');
  }

  window.bioRender = function(body){ host = body; newKey = ''; paint(); };
  window.bioMakeKey = async function(){
    if(!confirm('Make a new connection key? If a key already exists, the helper program stops working until you paste the new one into it.')) return;
    try{ const d = await api('/api/biometric/key', { method: 'POST', body: '{}' }); newKey = d.key; paint(); }catch(e){ toast(e.message); }
  };
  window.bioCopyKey = function(){ try{ navigator.clipboard.writeText(newKey); toast('Key copied'); }catch(e){ toast('Select the key and copy it.'); } };
  window.bioSaveSettings = async function(){
    const auto = document.getElementById('bioAuto').checked, start = document.getElementById('bioStart').value, flagsFrom = (document.getElementById('bioFlags') || {}).value || '', alertStaff = !!(document.getElementById('bioAlert') || {}).checked;
    try{ await api('/api/biometric/settings', { method: 'POST', body: JSON.stringify({ autoMark: auto, startDate: start, flagsFrom, alertStaff }) }); toast('Saved'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioSaveRules = async function(){
    const g = k => (document.getElementById('bioR_' + k) || {}).value || '';
    try{ await api('/api/biometric/rules', { method: 'POST', body: JSON.stringify({ rules: ['dutyFrom','lateAfter','lunchFrom','lunchTo','dutyTo','inOpens','afterLateAfter','outFrom','earlyOutBefore','repeat'].reduce((o, k) => { o[k] = g(k); return o; }, {}) }) }); toast('Timings saved'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioPattern = async function(staffId, pattern){
    try{ await api('/api/biometric/pattern', { method: 'POST', body: JSON.stringify({ staffId, pattern }) }); toast('Saved'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioHide = async function(all){
    const ids = [...document.querySelectorAll('.bioHide')].filter(c => all || c.checked).map(c => c.value);
    if(!ids.length){ toast('Tick the entries to hide first.'); return; }
    if(!confirm('Hide ' + ids.length + ' device user(s) from this list? Nothing is deleted from the device.')) return;
    try{ const d = await api('/api/biometric/ignore', { method: 'POST', body: JSON.stringify({ deviceUserIds: ids }) }); toast(d.hidden + ' hidden'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioUnhide = async function(){
    try{ await api('/api/biometric/unignore', { method: 'POST', body: '{}' }); toast('Shown again'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioUnmatch = async function(staffId){
    if(!confirm('Remove this match? You can match again afterwards. Attendance already marked is not changed.')) return;
    try{ await api('/api/biometric/unmap', { method: 'POST', body: JSON.stringify({ staffId }) }); toast('Match removed'); paint(); }catch(e){ toast(e.message); }
  };
  window.bioMatch = async function(deviceUserId){
    const sel = document.getElementById('bioSel_' + deviceUserId); const staffId = sel && sel.value;
    if(!staffId){ toast('Choose the staff member first.'); return; }
    try{ const d = await api('/api/biometric/map', { method: 'POST', body: JSON.stringify({ deviceUserId, staffId }) }); toast('Matched' + (d.marked ? ' · ' + d.marked + ' day(s) marked' : '')); try{ if(typeof loadAllAppData === 'function'){} }catch(e){} paint(); }catch(e){ toast(e.message); }
  };
})();
