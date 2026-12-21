/* ============================================================================
   Scouts & Guides (sidebar: Facilities -> Scouts & Guides).
   Units (Scouts, Guides, Cubs, Bulbuls ...), their members, meetings/activities with attendance,
   badge / level awards and printable certificates + a unit report.

   Self-contained: it adds its own sidebar button and screen, and wraps switchView so the screen opens
   like any other. Saved under the kv key 'scouts-guides' (module key 'scouts' for permissions).
   Admin and Principal manage everything, and so does any role the Admin gives Create/Edit on this module. A Teacher only works on the units where they are the leader.
   Student / Parent logins never open this screen (they see a view-only card in their own portal).
   ========================================================================== */
(function(){
  'use strict';
  const KEY = 'scouts-guides';
  // Save on the server (shared kv store), not only in this browser. Without this line the data stayed in one browser's own storage.
  try{ OBJECT_BACKED_KEYS[KEY] = '/api/kv/' + KEY; }catch(e){}
  const KINDS = ['Scouts', 'Guides', 'Cubs', 'Bulbuls', 'Rovers', 'Rangers'];
  const DEFAULT_LEVELS = ['Pravesh (Entry)', 'Pratham Sopan', 'Dwitiya Sopan', 'Tritiya Sopan', 'Rajya Puraskar', 'Rashtrapati Award'];
  const MGR_ROLES = ['Admin', 'Principal'];
  const POSTS = ['Cub Master', 'Flock Leader (Bulbuls)', 'Scout Master', 'Guide Captain', 'Rover Scout Leader', 'Ranger Leader', 'Assistant leader', 'Other'];
  const TRAININGS = ['Not yet trained', 'Preliminary course', 'Basic course', 'Advanced course', 'Wood Badge'];
  const ACT_TYPES = ['Meeting', 'Camp', 'Rally', 'Hike', 'Service', 'Training', 'Competition', 'Other'];
  const ACT_LEVELS = ['School', 'Cluster', 'District', 'State', 'National', 'International'];
  const STAGES = ['Test passed', 'Certificate issued'];
  let D = null, loaded = false, tab = 'units', selUnit = '', busy = false;
  const st = { q: '', cls: '', sec: '', actUnit: '', repUnit: '', sel: new Set() };

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const $ = id => document.getElementById(id);
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const fmtDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : (s || ''); };
  const stName = s => s ? (((s.firstName || '') + ' ' + (s.lastName || '')).trim() || '(no name)') : '(removed student)';
  const live = x => (typeof isActive === 'function') ? isActive(x) : (!x.status || String(x.status).toLowerCase() === 'active');
  /* A teacher only has the students of the classes they teach. For a unit leader the server also sends a minimal list (name, class, section) of the
     whole school, loaded only when this screen opens. The normal student record always wins; the minimal one only fills the gaps. */
  let DIR = [], dirFor = '', dirAt = 0, dirMerged = null, dirBase = null;
  const baseStudents = () => (typeof students !== 'undefined' && Array.isArray(students)) ? students : [];
  const stList = () => {
    const base = baseStudents(); if(!DIR.length) return base;
    if(dirMerged && dirBase === base && dirMerged.n === DIR.length) return dirMerged.list;
    const have = new Set(base.map(x => x.id)); const list = base.concat(DIR.filter(x => !have.has(x.id)));
    dirMerged = { n: DIR.length, list: list }; dirBase = base; return list;
  };
  const staffs = () => (typeof staffList !== 'undefined' && Array.isArray(staffList)) ? staffList : [];
  const toast = m => { if(typeof showToast === 'function') showToast(m); };

  /* ---------- pure logic (also used by the tests) ---------- */
  function newData(){ return { enabled: false, units: [], activities: [], awards: [], ids: {}, levels: DEFAULT_LEVELS.slice(), leaders: [], registrations: [], idRequests: [] }; }
  function normalise(d){
    d = (d && typeof d === 'object') ? d : {};
    const units = Array.isArray(d.units) ? d.units : [];
    return {
      /* Not every school has Scouts & Guides. Off for a new school; a school that already has units keeps it on until the Admin switches it off. */
      enabled: typeof d.enabled === 'boolean' ? d.enabled : units.length > 0,
      /* Unit leaders may pick students from any class (name, class, section only). On unless the Admin switches it off. */
      leaderPickAll: d.leaderPickAll !== false, portalShow: d.portalShow !== false, portalMeetings: d.portalMeetings !== false, portalBadges: d.portalBadges !== false,
      principalMessageDirect: d.principalMessageDirect !== false, leaderMessageApproval: d.leaderMessageApproval !== false,
      units: units, activities: Array.isArray(d.activities) ? d.activities : [],
      awards: Array.isArray(d.awards) ? d.awards : [],
      ids: (d.ids && typeof d.ids === 'object' && !Array.isArray(d.ids)) ? d.ids : {},
      leaders: Array.isArray(d.leaders) ? d.leaders : [], registrations: Array.isArray(d.registrations) ? d.registrations : [], idRequests: Array.isArray(d.idRequests) ? d.idRequests : [],
      levels: (Array.isArray(d.levels) && d.levels.length) ? d.levels.filter(x => String(x || '').trim()) : DEFAULT_LEVELS.slice()
    };
  }
  /* May this person change this unit? Admin / Principal: any unit. Anyone else: only the unit they lead. */
  /* A role the Admin has given Create or Edit on Scouts & Guides in Roles & Permissions (explicitly saved,
     so Teacher's built-in "view" default is never widened) works like Admin / Principal on this screen. */
  function hasGrant(perms){ return !!perms && (!!perms.create || !!perms.edit); }
  function isManager(role, perms){ return MGR_ROLES.indexOf(role) >= 0 || hasGrant(perms); }
  function canEditUnit(role, myStaffId, unit, perms){
    if(!unit) return false;
    if(isManager(role, perms)) return true;
    if(['Teacher', 'Staff'].indexOf(role) < 0) return false;
    return !!myStaffId && (unit.leaderStaffId === myStaffId || (Array.isArray(unit.assistStaffIds) && unit.assistStaffIds.indexOf(myStaffId) >= 0));
  }
  /* Entries made by anyone other than the Admin wait for the Admin's approval. Older entries have no status and count as approved. */
  const statusOf = x => (x && x.status) || 'approved';
  const isApproved = x => statusOf(x) === 'approved';
  function unitActivities(data, unitId, all){ return data.activities.filter(a => a.unitId === unitId && (all || isApproved(a))).sort((a, b) => String(b.date).localeCompare(String(a.date))); }
  function attendanceOf(data, unitId, studentId){
    const acts = unitActivities(data, unitId);
    const total = acts.length, present = acts.filter(a => (a.present || []).indexOf(studentId) >= 0).length;
    return { present: present, total: total, pct: total ? Math.round(present / total * 100) : 0 };
  }
  function awardsOf(data, studentId){ return data.awards.filter(a => a.studentId === studentId && isApproved(a)).sort((a, b) => String(a.date).localeCompare(String(b.date))); }
  /* One student can be in only one unit at a time: adding to a unit removes them from any other. */
  function addMembers(data, unitId, ids){
    const set = new Set(ids);
    data.units.forEach(u => { u.members = (u.members || []).filter(m => !set.has(m)); });
    const u = data.units.find(x => x.id === unitId); if(!u) return 0;
    ids.forEach(i => { if(u.members.indexOf(i) < 0) u.members.push(i); });
    return ids.length;
  }
  function removeMember(data, unitId, studentId){
    const u = data.units.find(x => x.id === unitId); if(u) u.members = (u.members || []).filter(m => m !== studentId);
  }
  function unitOfStudent(data, studentId){ return data.units.find(u => (u.members || []).indexOf(studentId) >= 0) || null; }
    const bsgIdOf = (data, studentId) => String((data.ids || {})[studentId] || '').trim();
  window.SG = { statusOf, isApproved, isOn: data => !!(data && data.enabled), bsgIdOf, isManager, newData, normalise, canEditUnit, unitActivities, attendanceOf, awardsOf, addMembers, removeMember, unitOfStudent, DEFAULT_LEVELS, KINDS };

  /* ---------- who am I ---------- */
  const role = () => (typeof currentUser !== 'undefined' && currentUser) ? currentUser.role : '';
  const myPerms = () => { try{ const ov = (typeof findRoleOverride === 'function') ? findRoleOverride(role()) : null; return (ov && ov.permissions && ov.permissions.scouts) || null; }catch(e){ return null; } };
  const isMgr = () => isManager(role(), myPerms());
  const isAdmin = () => role() === 'Admin';
  const newStatus = () => isAdmin() ? 'approved' : 'pending';
  const me = () => (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
  const stampNew = () => ({ status: newStatus(), by: me().id || '', byName: me().name || '', at: new Date().toISOString() });
  const statTag = x => { const t = statusOf(x); return t === 'approved' ? '' : `<span class="sg-tag" style="${t === 'pending' ? '' : 'background:rgba(200,50,50,.15);color:#8a1f1f'}">${t === 'pending' ? 'Waiting for approval' : 'Rejected'}</span>${t === 'rejected' && x.reason ? `<br><small style="color:var(--ink-soft)">${esc(x.reason)}</small>` : ''}`; };
  const pendingCount = () => D ? (D.activities.filter(x => statusOf(x) === 'pending').length + D.awards.filter(x => statusOf(x) === 'pending').length + (D.idRequests || []).filter(x => statusOf(x) === 'pending').length) : 0;
  const academicYear = () => { const d = new Date(), y = d.getMonth() >= 5 ? d.getFullYear() : d.getFullYear() - 1; return y + '-' + String(y + 1).slice(2); };
  const canDeleteUnit = () => MGR_ROLES.indexOf(role()) >= 0 || !!(myPerms() || {}).delete;
  const myStaff = () => { try{ return staffs().find(s => s.linkedUserId === currentUser.id) || null; }catch(e){ return null; } };
  const myUnits = () => D.units.filter(u => canEditUnit(role(), (myStaff() || {}).id, u, myPerms()));
  const canEdit = u => canEditUnit(role(), (myStaff() || {}).id, u, myPerms());

  /* ---------- data ---------- */
  async function load(){
    try{
      D = normalise(await storageGet(KEY, newData())); loaded = true;
      // Rescue (once per browser): units entered earlier were kept only in this browser. Add any that the server does not have yet.
      try{
        if(!localStorage.getItem(KEY + '-rescued')){
          const raw = localStorage.getItem(KEY); const loc = raw ? normalise(JSON.parse(raw)) : null;
          if(loc && loc.units && loc.units.length){
            const have = new Set(D.units.map(u => u.id)); const extra = loc.units.filter(u => !have.has(u.id));
            if(extra.length){
              D.units = D.units.concat(extra);
              ['activities', 'awards'].forEach(k => { if(Array.isArray(loc[k])){ D[k] = Array.isArray(D[k]) ? D[k] : []; const ids = new Set(D[k].map(x => x && x.id)); loc[k].forEach(x => { if(x && !ids.has(x.id)) D[k].push(x); }); } });
              const ok = await storageSet(KEY, D);
              if(ok !== false){ localStorage.setItem(KEY + '-rescued', '1'); toast('Found ' + extra.length + ' earlier unit' + (extra.length === 1 ? '' : 's') + ' on this device - now saved safely on the server.'); }
              else toast('Earlier units found on this device but could not be saved yet - open this page again.');
            } else localStorage.setItem(KEY + '-rescued', '1');
          }
        }
      }catch(e){}
        }catch(e){ D = newData(); loaded = false; }
  }
  async function save(msg){
    if(busy) return false; busy = true;
    try{
      const ok = await storageSet(KEY, D); busy = false;
      if(ok === false){ toast('NOT saved on the server - please try again.'); return false; }
      if(msg) toast(msg); return true;
    }
    catch(e){ busy = false; toast('Could not save. Please try again.'); return false; }
  }

  /* ---------- styles + shell ---------- */
  function css(){
    if($('scoutsGuidesCss')) return;
    const s = document.createElement('style'); s.id = 'scoutsGuidesCss';
    s.textContent = `
    .sg-wrap{display:grid;gap:16px}
    .sg-card{background:#fff;border:1px solid var(--border,#e4e1f0);border-radius:16px;padding:18px 20px}
    .sg-card h3{margin:0 0 6px;font-size:1.02rem;color:var(--navy,#211a4e)} .sg-sub{margin:0 0 12px;font-size:.82rem;color:var(--ink-soft,#5b5a73);line-height:1.5}
    .sg-units{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}
    .sg-unit{border:1px solid var(--border,#e4e1f0);border-radius:14px;padding:14px 16px;background:linear-gradient(135deg,#f6f4ff,#fff);cursor:pointer;transition:box-shadow .15s}
    .sg-unit:hover,.sg-unit.on{box-shadow:0 0 0 2px var(--navy,#211a4e)} .sg-unit b{display:block;font-size:1rem;color:var(--navy,#211a4e)} .sg-unit small{display:block;color:var(--ink-soft,#5b5a73);margin-top:3px}
    .sg-unit{border-top:6px solid var(--uc,#b8860b)} .sg-unit .sg-pill{background:var(--uc,#b8860b);color:var(--uct,#fff)}
    .sg-hero{border-radius:16px;padding:14px 18px;margin:0 0 12px;background:var(--uc,#b8860b);color:var(--uct,#fff);display:flex;gap:12px;align-items:center;flex-wrap:wrap}
    .sg-hero b{font-size:1.1rem;display:block} .sg-hero small{opacity:.9}
    .sg-act{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:0 0 14px}
    .sg-act button{border:0;border-radius:14px;padding:12px 10px;font:inherit;font-weight:700;cursor:pointer;background:#fff;color:var(--navy,#211a4e);border:2px solid var(--uc,#b8860b);display:flex;flex-direction:column;align-items:center;gap:4px;min-height:64px}
    .sg-act button i{font-style:normal;font-size:1.4rem} .sg-act button:hover,.sg-act button:focus-visible{background:var(--uc,#b8860b);color:var(--uct,#fff);outline:none}
    .sg-chip{display:inline-block;padding:3px 10px;margin:2px 4px 2px 0;border-radius:999px;font-size:.78rem;font-weight:700;background:var(--uc,#b8860b);color:var(--uct,#fff)}
    .sg-bar{height:10px;border-radius:99px;background:rgba(0,0,0,.12);overflow:hidden;margin:4px 0 8px}.sg-bar>span{display:block;height:100%;background:var(--uc,#b8860b)}
    .sg-pill{display:inline-block;font-size:.68rem;font-weight:700;letter-spacing:.04em;padding:3px 9px;border-radius:999px;background:rgba(24,143,134,.14);color:#0e6f68;margin-bottom:6px}
    .sg-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:10px} .sg-row .f-field{min-width:150px;flex:1 1 150px}
    .sg-table{width:100%;border-collapse:collapse;font-size:.86rem} .sg-table th{text-align:left;font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-soft,#5b5a73);padding:8px 10px;border-bottom:1px solid var(--border,#e4e1f0)}
    .sg-table td{padding:9px 10px;border-bottom:1px solid rgba(0,0,0,.05);vertical-align:middle} .sg-table-wrap{overflow-x:auto}
    .sg-empty{padding:26px;text-align:center;color:var(--ink-soft,#5b5a73);border:1px dashed var(--border,#e4e1f0);border-radius:14px;font-size:.88rem}
    .sg-chk{display:flex;align-items:center;gap:8px;padding:6px 4px;font-size:.88rem;cursor:pointer} .sg-chk input{width:18px;height:18px}
    .sg-scroll{max-height:340px;overflow:auto;border:1px solid var(--border,#e4e1f0);border-radius:12px;padding:6px 10px}
    .sg-tag{display:inline-block;background:rgba(203,154,46,.18);color:#7a5a10;border-radius:999px;padding:2px 10px;font-size:.74rem;font-weight:600;margin:2px 4px 2px 0}
    .sg-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}`;
    document.head.appendChild(s);
  }
  function installShell(){
    const v = $('view-scouts'); if(!v) return false;
    if(!$('sgBody')){
      v.innerHTML = `<div class="topbar"><div><h1>Scouts &amp; Guides</h1><p>Units, members, meetings and activities, badges and certificates.</p></div></div>
      <div class="mf-tabs" id="sgTabs">
        <button type="button" class="mf-tab" data-t="units">⚜️ Units &amp; Members</button>
        <button type="button" class="mf-tab" data-t="activities">📅 Activities &amp; Camps</button>
        <button type="button" class="mf-tab" data-t="badges">🏅 Badge Tests</button>
        <button type="button" class="mf-tab" data-t="leaders">🧭 Leaders &amp; Registration</button>
        <button type="button" class="mf-tab" data-t="approvals" id="sgApprTab">✅ Approvals</button>
        <button type="button" class="mf-tab" data-t="reports">📄 Reports &amp; Certificates</button>
      </div><div id="sgBody" class="sg-wrap"></div>`;
      v.querySelectorAll('#sgTabs .mf-tab').forEach(b => b.addEventListener('click', () => { tab = b.getAttribute('data-t'); render(); }));
    }
    return true;
  }

  /* ---------- screens ---------- */
  function render(){
    const body = $('sgBody'); if(!body || !D) return;
    document.querySelectorAll('#sgTabs .mf-tab').forEach(b => b.classList.toggle('active', b.getAttribute('data-t') === tab));
    if(!isMgr() && !myUnits().length && tab !== 'units') tab = 'units';
    if(!D.enabled){ body.innerHTML = offHtml(); return; }
    const ap = $('sgApprTab'); if(ap){ const n = isAdmin() ? pendingCount() : 0; ap.innerHTML = '✅ ' + (isAdmin() ? 'Approvals' : 'My entries') + (n ? ' (' + n + ')' : ''); }
    body.innerHTML = tab === 'units' ? unitsHtml() : tab === 'activities' ? activitiesHtml() : tab === 'badges' ? badgesHtml() : tab === 'leaders' ? leadersHtml() : tab === 'approvals' ? approvalsHtml() : reportsHtml();
  }
  const kpi = (l, v, n) => (typeof sfKpi === 'function') ? sfKpi(l, v, 'plain', n) : `<div class="sg-card"><b>${v}</b> ${l}</div>`;
  const btn = (kind, label, fn) => (typeof sfBtn === 'function') ? sfBtn(kind, '', label, fn) : `<button type="button" class="btn btn-primary" onclick="${fn}">${label}</button>`;
  /* One colour per kind of unit, used on the leader screen and in the parent's card. */
  const UC = { Cubs: ['#f2b705', '#3b2f00'], Bulbuls: ['#4aa8e8', '#06263f'], Scouts: ['#5b6b2e', '#ffffff'], Guides: ['#1f3a8a', '#ffffff'], Rovers: ['#8b1e3f', '#ffffff'], Rangers: ['#8b1e3f', '#ffffff'] };
  const ucStyle = kind => { const c = UC[kind] || ['#b8860b', '#ffffff']; return '--uc:' + c[0] + ';--uct:' + c[1] + ';'; };
  const leaderName = u => { const s = staffs().find(x => x.id === u.leaderStaffId); return s ? ((s.firstName || '') + ' ' + (s.lastName || '')).trim() || s.name || '' : ''; };
  const idReqOf = sid => (D.idRequests || []).find(r => r.studentId === sid && statusOf(r) === 'pending') || null;
  const canDelItem = x => isAdmin() || (statusOf(x) !== 'approved' && (!x.by || x.by === me().id));
  const visibleUnits = () => isMgr() ? D.units : myUnits();
  const unitOpts = (list, sel) => list.map(u => `<option value="${esc(u.id)}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('');

  function unitsHtml(){
    const list = visibleUnits();
    const total = new Set(D.units.reduce((a, u) => a.concat(u.members || []), [])).size;
    let h = '';
    h += `<section class="sf-kpis">${kpi('Units', D.units.length, 'Scouts, Guides and more')}${kpi('Members', total, 'students enrolled')}${kpi('Activities', D.activities.length, 'meetings and events logged')}${kpi('Badges awarded', D.awards.length, 'all units')}</section>`;
    if(isMgr()){
      const staffOpts = '<option value="">— choose a teacher —</option>' + staffs().filter(live).map(s => `<option value="${esc(s.id)}">${esc(((s.firstName || '') + ' ' + (s.lastName || '')).trim() || s.name || s.id)}</option>`).join('');
      h += `<div class="sg-card"><h3>Create a unit</h3><p class="sg-sub">For example a Scouts unit for boys and a Guides unit for girls. The leader is usually a teacher; only the leader (and Admin / Principal) can change that unit.</p>
        <div class="sg-row"><div class="f-field"><label>Type</label><select class="input" id="sgKind">${KINDS.map(k => `<option>${k}</option>`).join('')}</select></div>
        <div class="f-field"><label>Unit name</label><input class="input" id="sgName" placeholder="e.g. Raghavan Scouts Troop"></div>
        <div class="f-field"><label>Leader</label><select class="input" id="sgLeader">${staffOpts}</select></div>
        <div>${btn('primary', 'Add unit', 'sgAddUnit()')}</div></div></div>`;
    }
    if(!list.length){
      h += `<div class="sg-empty">${isMgr() ? 'No units yet. Create the first unit above.' : 'You are not the leader of any unit yet. Ask the Admin to assign you as a unit leader.'}</div>`;
      return h + offCard();
    }
    h += `<div class="sg-card"><h3>Units</h3><p class="sg-sub">Click a unit to manage its members.</p><div class="sg-units">${list.map(u => `<div class="sg-unit ${u.id === selUnit ? 'on' : ''}" style="${ucStyle(u.kind)}" onclick="sgPick('${esc(u.id)}')"><span class="sg-pill">${esc(u.kind)}</span><b>${esc(u.name)}</b><small>Leader: ${esc(leaderName(u) || 'not assigned')}</small><small>${(u.members || []).length} member${(u.members || []).length === 1 ? '' : 's'}</small></div>`).join('')}</div></div>`;
    const u = list.find(x => x.id === selUnit);
    if(u) h += actionBar(u) + memberPanel(u) + messageCard(u);
    return h + offCard();
  }
  /* ---------- Roles & Permissions: who can do what in Scouts & Guides (the Admin edits; the Principal sees it) ---------- */
  const MX = [   /* [switch key or null (fixed), what, Admin, Principal, Unit leader, Parent / Student] - a string is a fixed rule, a switch key makes that cell editable */
    ['', 'Switch Scouts & Guides on/off; create units; choose leaders', 'Yes', 'Create units / leaders (not on/off)', 'No', 'No'],
    ['', 'Add or remove students in a unit', 'Yes', 'Yes', 'Own unit', 'No'],
    ['leaderPickAll', 'Pick students from ANY class (name, class, section only)', 'Yes', 'Yes', 'switch', 'No'],
    ['', 'Log meetings, attendance and badge tests', 'Yes - saved at once', 'Yes - waits for Admin', 'Own unit - waits for Admin', 'No'],
    ['', 'Approve meetings, badges and BSG ID requests', 'Yes', 'No', 'No', 'No'],
    ['leaderMessageApproval', 'Message the parents of a unit: leader\'s message must be approved first', 'Sends at once', 'Sends at once (see next row)', 'switch', 'No'],
    ['principalMessageDirect', 'Principal\'s message to unit parents goes out at once (OFF = Admin approves first)', 'Sends at once', 'switch', 'No', 'No'],
    ['portalShow', 'Parent / Student portal shows the child\'s Scouts & Guides card', '-', '-', '-', 'switch'],
    ['portalMeetings', '...with meetings and attendance', '-', '-', '-', 'switch'],
    ['portalBadges', '...with badges and levels', '-', '-', '-', 'switch']
  ];
  function matrixHtml(editable){
    const cell = (k, txt) => txt === 'switch' ? (k ? `<label style="display:flex;gap:6px;align-items:center;justify-content:center;cursor:${editable ? 'pointer' : 'default'};"><input type="checkbox" ${D[k] !== false ? 'checked' : ''} ${editable ? '' : 'disabled'} onchange="sgSetPerm('${k}',this.checked)"><b>${D[k] !== false ? 'ON' : 'OFF'}</b></label>` : '') : esc(txt);
    const rows = MX.map(r => `<tr><td>${esc(r[1])}</td>${[2, 3, 4, 5].map(i => `<td style="text-align:center;">${r[i] === 'switch' ? cell(r[0], 'switch') : esc(r[i])}</td>`).join('')}</tr>`).join('');
    return `<div class="sg-card" style="overflow:hidden;"><h3>⚜️ Scouts &amp; Guides: who can do what</h3><p class="sg-sub">${editable ? 'Switch the options below ON or OFF. They apply at once to leaders, parents and students.' : 'Only the Admin can change these options. You can see them here.'} Messages from a leader always show the Admin / Principal what will be sent before any parent receives it (while the approval option is ON). A leader can only message the parents of the unit they lead.</p>
      <div class="sg-table-wrap" style="overflow-x:auto;"><table class="sg-table"><thead><tr><th style="min-width:240px;">Action</th><th>Admin</th><th>Principal</th><th>Unit leader</th><th>Parent / Student</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }
  const pickCard = () => (role() === 'Admin' || role() === 'Principal') ? matrixHtml(role() === 'Admin') : '';
  window.sgSetPerm = async (k, v) => {
    if(role() !== 'Admin' || ['leaderPickAll', 'portalShow', 'portalMeetings', 'portalBadges', 'principalMessageDirect', 'leaderMessageApproval'].indexOf(k) < 0) return;
    D[k] = !!v;
    if(await save('Saved')) render();
  };
  /* The same matrix on the Roles & Permissions page, where every other permission lives. */
  function rolesCard(){
    const host = $('rolesPermissionsBody'); if(!host || $('sgRolesCard')) return;
    if(role() !== 'Admin' || !D || !D.enabled) return;
    css(); const card = document.createElement('div'); card.id = 'sgRolesCard'; card.style.cssText = 'margin:18px 0;';
    card.innerHTML = matrixHtml(true); host.appendChild(card);
  }
  (function watchRoles(){
    const go = () => {
      const v = $('view-rolespermissions'); if(!v){ if(typeof setTimeout === 'function') setTimeout(go, 1500); return; }
      let tm = null;
      new MutationObserver(() => { if(typeof setTimeout !== 'function') return; clearTimeout(tm); tm = setTimeout(async () => { if(v.style.display !== 'none' && !$('sgRolesCard')){ try{ await load(); rolesCard(); }catch(e){} } }, 400); }).observe(v, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    };
    if(typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') go();
  })();
  const offCard = () => pickCard() + (role() === 'Admin' ? `<div class="sg-card"><h3>Switch off Scouts &amp; Guides</h3><p class="sg-sub">Only for a school that does not run Scouts &amp; Guides. It hides the menu item and the website card. Saved units and records are kept.</p><div class="sg-actions">${btn('soft', 'Switch off', "sgConfirmOff()")}</div></div>` : '');
  window.sgConfirmOff = () => { if(window.confirm('Switch off Scouts & Guides for this school? Saved records are kept.')) window.sgSetEnabled(false); };
  function actionBar(u){
    const n = (u.members || []).length, ed = canEdit(u);
    let h = `<div style="${ucStyle(u.kind)}"><div class="sg-hero"><div><b>${esc(u.kind)} · ${esc(u.name)}</b><small>${n} member${n === 1 ? '' : 's'}${leaderName(u) ? ' · Leader: ' + esc(leaderName(u)) : ''}</small></div></div>`;
    if(ed) h += `<div class="sg-act"><button type="button" onclick="sgJump('add')"><i>➕</i>Add students</button><button type="button" onclick="sgGo('activities')"><i>📋</i>Take attendance</button><button type="button" onclick="sgGo('badges')"><i>🏅</i>Award badge</button><button type="button" onclick="sgJump('msg')"><i>💬</i>Message parents</button></div>`;
    return h + '</div>';
  }
  window.sgGo = t => { tab = t; render(); };
  window.sgJump = w => { const el = w === 'msg' ? $('sgMsgTitle') : $('sgPool'); if(el && el.scrollIntoView){ el.scrollIntoView({ behavior: 'smooth', block: 'center' }); if(w === 'msg') el.focus(); } };

  /* ---------- message to the parents of a unit (waits for the Admin / Principal before it reaches anyone) ---------- */
  function messageCard(u){
    if(!canEdit(u)) return '';
    const n = (u.members || []).length;
    const mgr = role() === 'Admin' || (role() === 'Principal' ? D.principalMessageDirect !== false : D.leaderMessageApproval === false);
    return `<div class="sg-card"><h3>Message to parents of ${esc(u.name)}</h3>
      <p class="sg-sub">Goes to the parents of the ${n} member${n === 1 ? '' : 's'} of this unit only (any class), as a notification on their phone and in their portal. ${mgr ? 'It is sent straight away.' : '<b>It is checked first: the Admin or Principal must approve it before any parent receives it.</b>'}</p>
      <div class="f-field"><label>Title</label><input class="input" id="sgMsgTitle" maxlength="120" placeholder="e.g. Scouts meeting on Saturday"></div>
      <div class="f-field"><label>Message</label><textarea class="input" id="sgMsgBody" rows="3" maxlength="1000" placeholder="Write a short, clear message"></textarea></div>
      <div class="sg-actions">${btn('primary', mgr ? 'Send to parents' : 'Send for approval', "sgSendMsg('" + esc(u.id) + "')")}</div></div>`;
  }
  window.sgSendMsg = async unitId => {
    const t = ($('sgMsgTitle') || {}).value || '', b = ($('sgMsgBody') || {}).value || '';
    if(!t.trim() || !b.trim()){ toast('Please write a title and a message.'); return; }
    if(busy) return; busy = true;
    try{
      const r = await fetch('/api/scouts/notify', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: JSON.stringify({ unitId: unitId, title: t.trim(), body: b.trim() }) });
      const j = await r.json().catch(() => ({}));
      if(!r.ok){ toast(j.error || 'Could not send. Please try again.'); }
      else if(j.held){ toast('Sent to the Admin / Principal for approval. Parents get it after it is approved.'); $('sgMsgTitle').value = ''; $('sgMsgBody').value = ''; }
      else { toast('Sent to ' + j.notified + ' parent login' + (j.notified === 1 ? '' : 's') + (j.studentsWithoutLogin ? ' (' + j.studentsWithoutLogin + ' children have no login yet)' : '') + '.'); $('sgMsgTitle').value = ''; $('sgMsgBody').value = ''; }
    }catch(e){ toast('Could not send. Please try again.'); }
    busy = false;
  };

  /* ---------- Student / Parent portal: the child's own unit, meetings and badges (read-only, approved entries only) ---------- */
  const css0 = () => { css(); return ''; };
  async function portalCard(body){
    if(!body || ['Student', 'Parent'].indexOf(role()) < 0) return;
    const old = $('sgPortal'); if(old) old.remove();
    let j; try{ const r = await fetch('/api/scouts/my-child', { headers: typeof actorHeaders === 'function' ? actorHeaders() : {} }); if(!r.ok) return; j = await r.json(); }catch(e){ return; }
    const kids = (j && Array.isArray(j.kids)) ? j.kids : []; if(!kids.length) return;
    const box = document.createElement('div'); box.id = 'sgPortal'; box.style.cssText = 'margin:0 0 14px;';
    box.innerHTML = css0() + kids.map(k => `<section style="${ucStyle(k.unit.kind)}background:#fff;border:1px solid #e4e1f0;border-top:8px solid var(--uc);border-radius:14px;padding:12px 14px;margin-bottom:10px;color:#222;">
      <div style="font-weight:700;font-size:1.05rem;"><span class="sg-chip">⚜️ ${esc(k.unit.kind)}</span> ${esc(k.unit.name)}</div>
      <div style="opacity:.8;margin:2px 0 8px;">${kids.length > 1 ? esc(k.name) + ' · ' : ''}${k.unit.leader ? 'Leader: ' + esc(k.unit.leader) : ''}${k.bsgId ? ' · BSG ID: ' + esc(k.bsgId) : ''}</div>
      <div><b>Meetings attended:</b> ${k.attendance.present} of ${k.attendance.total}${k.attendance.total ? ' (' + k.attendance.pct + '%)' : ''}</div><div class="sg-bar"><span style="width:${k.attendance.pct}%"></span></div>
      ${k.badges.length ? `<div style="margin-top:6px;"><b>Badges &amp; levels:</b> ${k.badges.map(b => `<span class="sg-chip">🏅 ${esc(b.level)}</span>`).join('')}</div>` : ''}
      ${k.activities.length ? `<div style="margin-top:6px;"><b>Recent meetings &amp; events</b><ul style="margin:4px 0 0 18px;padding:0;">${k.activities.slice(0, 4).map(a => `<li>${esc(fmtDate(a.date))} - ${esc(a.title)}${a.place ? ' (' + esc(a.place) + ')' : ''} - ${a.present ? '✅ present' : 'absent'}</li>`).join('')}</ul></div>` : ''}
    </section>`).join('');
    body.insertBefore(box, body.firstChild);
  }
  (function wrapPortal(){
    const tryWrap = () => {
      if(typeof window.renderMyProfileBody !== 'function'){ if(typeof setTimeout === 'function') setTimeout(tryWrap, 1500); return; }
      if(window.renderMyProfileBody.__sg) return;
      const o = window.renderMyProfileBody;
      window.renderMyProfileBody = async function(){ const r = await o.apply(this, arguments); try{ await portalCard($('myProfileBody')); }catch(e){} return r; };
      window.renderMyProfileBody.__sg = true;
    };
    tryWrap();
  })();

  function memberPanel(u){
    const members = (u.members || []).map(id => stList().find(s => s.id === id) || { id: id, firstName: '(removed student)' });
    members.sort((a, b) => stName(a).localeCompare(stName(b)));
    const classes = [...new Set(stList().map(s => s.className).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    const sections = [...new Set(stList().filter(s => !st.cls || s.className === st.cls).map(s => s.section).filter(Boolean))].sort();
    const ed = canEdit(u);
    let h = `<div class="sg-card"><h3>${esc(u.name)} — members</h3>`;
    if(isMgr()){
      const staffOpts = '<option value="">— not assigned —</option>' + staffs().map(s => `<option value="${esc(s.id)}" ${s.id === u.leaderStaffId ? 'selected' : ''}>${esc(((s.firstName || '') + ' ' + (s.lastName || '')).trim() || s.name || s.id)}</option>`).join('');
      h += `<div class="sg-row"><div class="f-field"><label>Unit name</label><input class="input" value="${esc(u.name)}" onchange="sgRenameUnit('${esc(u.id)}',this.value)"></div>
        <div class="f-field"><label>Leader</label><select class="input" onchange="sgSetLeader('${esc(u.id)}',this.value)">${staffOpts}</select></div>
        <div class="f-field"><label>BSG registration no. (unit)</label><input class="input" value="${esc(u.regNo || '')}" placeholder="Number given by Bharat Scouts &amp; Guides" onchange="sgSetUnitField('${esc(u.id)}','regNo',this.value)"></div>
        <div class="f-field"><label>District association</label><input class="input" value="${esc(u.assoc || '')}" placeholder="e.g. District Association name" onchange="sgSetUnitField('${esc(u.id)}','assoc',this.value)"></div>
        <div class="f-field"><label>Registered in (year)</label><input class="input" value="${esc(u.regYear || '')}" placeholder="e.g. 2019" onchange="sgSetUnitField('${esc(u.id)}','regYear',this.value)"></div>
        <div>${canDeleteUnit() ? btn('soft', 'Delete unit', "sgDeleteUnit('" + esc(u.id) + "')") : ''}</div></div>`;
    }
    h += members.length ? `<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>Name</th><th>Class</th><th>BSG ID</th><th>Attendance</th><th>Badges</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${members.map(s => {
      const a = attendanceOf(D, u.id, s.id), aw = awardsOf(D, s.id);
      return `<tr><td>${esc(stName(s))}</td><td>${esc((s.className || '') + (s.section ? ' ' + s.section : ''))}</td><td>${ed ? `<input class="input" style="min-width:130px" value="${esc(idReqOf(s.id) ? idReqOf(s.id).value : bsgIdOf(D, s.id))}" placeholder="BSG ID" onchange="sgSetBsgId('${esc(s.id)}',this.value)">${idReqOf(s.id) ? '<br><small style="color:#7a5a10">Waiting for Admin approval</small>' : ''}` : (esc(bsgIdOf(D, s.id)) || '—')}</td><td>${a.total ? a.present + ' / ' + a.total + ' (' + a.pct + '%)' : '—'}</td><td>${aw.length ? aw.map(x => `<span class="sg-tag">${esc(x.level)}</span>`).join('') : '—'}</td>${ed ? `<td><button type="button" class="btn btn-ghost" onclick="sgRemoveMember('${esc(u.id)}','${esc(s.id)}')">Remove</button></td>` : ''}</tr>`;
    }).join('')}</tbody></table></div>` : '<div class="sg-empty">No members yet.</div>';
    if(ed){
      h += `<h3 style="margin-top:18px;">Add students</h3><p class="sg-sub">A student can be in one unit only. Adding a student here moves them out of any other unit.</p>
        <div class="sg-row"><div class="f-field"><label>Class</label><select class="input" onchange="sgSetFilter('cls',this.value)"><option value="">Choose a class</option>${classes.map(c => `<option ${c === st.cls ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        <div class="f-field"><label>Section</label><select class="input" onchange="sgSetFilter('sec',this.value)"><option value="">All sections</option>${sections.map(c => `<option ${c === st.sec ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        <div class="f-field"><label>Search name</label><input class="input" value="${esc(st.q)}" oninput="sgSetFilter('q',this.value,true)" id="sgSearch" placeholder="Type a name"></div></div>
        <div class="sg-row" style="align-items:center;"><span class="sg-sub" id="sgSelCount" style="margin:0;flex:1 1 auto;">${selText(u)}</span>${btn('soft', 'Tick all shown', 'sgTickShown(true)')}${btn('soft', 'Clear ticks', 'sgTickShown(false)')}</div>
        <div class="sg-scroll" id="sgPool">${poolHtml(u)}</div><div class="sg-actions">${btn('primary', 'Add selected students', "sgAddMembers('" + esc(u.id) + "')")}</div>`;
    }
    return h + '</div>';
  }
  function poolList(u){
    const q = st.q.trim().toLowerCase();
    if(!st.cls && !q) return null;
    return stList().filter(s => live(s) && (u.members || []).indexOf(s.id) < 0 && (!st.cls || s.className === st.cls) && (!st.sec || s.section === st.sec) && (!q || stName(s).toLowerCase().indexOf(q) >= 0)).sort((a, b) => stName(a).localeCompare(stName(b)));
  }
  function selText(u){
    const l = u ? poolList(u) : null;
    return (l ? l.length + ' student' + (l.length === 1 ? '' : 's') + ' shown. ' : '') + st.sel.size + ' ticked.';
  }
  function updSelCount(u){ const el = $('sgSelCount'); if(el) el.textContent = selText(u); }
  function poolHtml(u){
    const list = poolList(u);
    if(list === null) return '<div class="sg-empty" style="border:0">Choose a class (and section), or type a name, to list students.</div>';
    if(!list.length) return '<div class="sg-empty" style="border:0">No students match.</div>';
    return list.slice(0, 400).map(s => { const o = unitOfStudent(D, s.id); return `<label class="sg-chk"><input type="checkbox" class="sg-pick" value="${esc(s.id)}" ${st.sel.has(s.id) ? 'checked' : ''} onchange="sgTick(this)"> ${esc(stName(s))} <small style="color:var(--ink-soft)">${esc((s.className || '') + (s.section ? ' ' + s.section : ''))}${o ? ' · now in ' + esc(o.name) : ''}</small></label>`; }).join('');
  }

  function activitiesHtml(){
    const list = visibleUnits();
    if(!list.length) return '<div class="sg-empty">No units to show.</div>';
    if(!st.actUnit || !list.some(u => u.id === st.actUnit)) st.actUnit = list[0].id;
    const u = list.find(x => x.id === st.actUnit), ed = canEdit(u);
    const acts = unitActivities(D, u.id, true);
    let h = `<div class="sg-card"><div class="sg-row"><div class="f-field"><label>Unit</label><select class="input" onchange="sgSetFilter('actUnit',this.value)">${unitOpts(list, u.id)}</select></div></div>`;
    if(ed){
      const members = (u.members || []).map(id => stList().find(s => s.id === id)).filter(Boolean).sort((a, b) => stName(a).localeCompare(stName(b)));
      h += `<h3>Log a meeting, camp or event</h3>${isAdmin() ? '' : '<p class="sg-sub">What you save here is sent to the Admin. It counts (attendance, website, certificates) only after the Admin approves it.</p>'}<div class="sg-row"><div class="f-field"><label>Type</label><select class="input" id="sgActType">${ACT_TYPES.map(x => `<option>${x}</option>`).join('')}</select></div>
        <div class="f-field"><label>Level</label><select class="input" id="sgActLevel">${ACT_LEVELS.map(x => `<option>${x}</option>`).join('')}</select></div>
        <div class="f-field"><label>From date</label><input type="date" class="input" id="sgActDate" value="${today()}"></div>
        <div class="f-field"><label>Until (camps)</label><input type="date" class="input" id="sgActTo"></div></div>
        <div class="sg-row"><div class="f-field" style="flex:2 1 220px"><label>Title</label><input class="input" id="sgActTitle" placeholder="e.g. Weekly parade, Cleanliness drive, District camp"></div>
        <div class="f-field"><label>Place</label><input class="input" id="sgActPlace" placeholder="Optional"></div></div>
        <div class="f-field full"><label>Notes (optional)</label><textarea class="input" id="sgActNotes" rows="2"></textarea></div>
        <p class="sg-sub" style="margin-top:10px;">Tick who attended${members.length ? ' (everyone is ticked to start with)' : ''}.</p>
        ${members.length ? `<div class="sg-scroll">${members.map(s => `<label class="sg-chk"><input type="checkbox" class="sg-att" value="${esc(s.id)}" checked> ${esc(stName(s))}</label>`).join('')}</div>` : '<div class="sg-empty">Add members to this unit first.</div>'}
        <div class="sg-actions">${btn('primary', 'Save activity', 'sgSaveActivity()')}</div>`;
    }
    h += '</div>';
    h += `<div class="sg-card"><h3>Activities of ${esc(u.name)}</h3>${acts.length ? `<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>Date</th><th>Title</th><th>Place</th><th>Present</th><th>Status</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${acts.map(a => `<tr><td>${esc(fmtDate(a.date))}${a.toDate ? ' to ' + esc(fmtDate(a.toDate)) : ''}</td><td>${esc(a.title)}${a.type && a.type !== 'Meeting' ? ' <span class="sg-tag">' + esc(a.type) + (a.level && a.level !== 'School' ? ' · ' + esc(a.level) : '') + '</span>' : ''}${a.notes ? `<br><small style="color:var(--ink-soft)">${esc(a.notes)}</small>` : ''}</td><td>${esc(a.place || '')}</td><td>${(a.present || []).length} / ${(u.members || []).length}</td><td>${statTag(a) || '<small style="color:var(--ink-soft)">Approved</small>'}</td>${ed ? `<td>${canDelItem(a) ? `<button type="button" class="btn btn-ghost" onclick="sgDeleteActivity('${esc(a.id)}')">Delete</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="sg-empty">No activities logged yet.</div>'}</div>`;
    return h;
  }

  function badgesHtml(){
    const list = visibleUnits();
    if(!list.length) return '<div class="sg-empty">No units to show.</div>';
    const u = list.find(x => x.id === st.repUnit) || list[0]; st.repUnit = u.id;
    const ed = canEdit(u);
    const members = (u.members || []).map(id => stList().find(s => s.id === id)).filter(Boolean).sort((a, b) => stName(a).localeCompare(stName(b)));
    let h = `<div class="sg-card"><div class="sg-row"><div class="f-field"><label>Unit</label><select class="input" onchange="sgSetFilter('repUnit',this.value)">${unitOpts(list, u.id)}</select></div></div>`;
    if(ed){
      h += `<h3>Record a badge test</h3>${isAdmin() ? '' : '<p class="sg-sub">Saved as "waiting for approval" until the Admin approves it. Only then does it show on the student\'s record and certificate.</p>'}<div class="sg-row"><div class="f-field"><label>Student</label><select class="input" id="sgAwStu">${members.map(s => `<option value="${esc(s.id)}">${esc(stName(s))}</option>`).join('')}</select></div>
        <div class="f-field"><label>Badge / level</label><select class="input" id="sgAwLevel">${D.levels.map(l => `<option>${esc(l)}</option>`).join('')}<option value="__other">Other (type below)…</option></select></div>
        <div class="f-field"><label>If other</label><input class="input" id="sgAwOther" placeholder="Badge name"></div>
        <div class="f-field"><label>Test date</label><input type="date" class="input" id="sgAwDate" value="${today()}"></div>
        <div class="f-field"><label>Tested / passed by</label><input class="input" id="sgAwBy" placeholder="Examiner or leader name"></div>
        <div class="f-field"><label>Stage</label><select class="input" id="sgAwStage">${STAGES.map(x => `<option>${x}</option>`).join('')}</select></div>
        <div class="f-field"><label>Certificate no. (if any)</label><input class="input" id="sgAwCert"></div>
        <div class="f-field"><label>Note (optional)</label><input class="input" id="sgAwNote"></div>
        <div>${btn('primary', 'Save', 'sgAward()')}</div></div>`;
    }
    h += '</div>';
    if(isMgr()){
      h += `<div class="sg-card"><h3>Badge &amp; level list</h3><p class="sg-sub">One per line, lowest to highest. These start with the usual Bharat Scouts &amp; Guides stages. Edit them to match what your unit follows.</p>
        <textarea class="input" id="sgLevels" rows="6">${esc(D.levels.join('\n'))}</textarea><div class="sg-actions">${btn('soft', 'Save list', 'sgSaveLevels()')}</div></div>`;
    }
    const rows = D.awards.filter(a => (u.members || []).indexOf(a.studentId) >= 0).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    h += `<div class="sg-card"><h3>Awarded in ${esc(u.name)}</h3>${rows.length ? `<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>Date</th><th>Student</th><th>Badge / level</th><th>Tested by</th><th>Certificate</th><th>Status</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${rows.map(a => `<tr><td>${esc(fmtDate(a.date))}</td><td>${esc(stName(stList().find(s => s.id === a.studentId)))}</td><td><span class="sg-tag">${esc(a.level)}</span>${a.stage && a.stage !== STAGES[0] ? '<br><small>' + esc(a.stage) + '</small>' : ''}${a.note ? '<br><small style="color:var(--ink-soft)">' + esc(a.note) + '</small>' : ''}</td><td>${esc(a.testedBy || '')}</td><td>${esc(a.certNo || '')}</td><td>${statTag(a) || '<small style="color:var(--ink-soft)">Approved</small>'}</td>${ed ? `<td>${canDelItem(a) ? `<button type="button" class="btn btn-ghost" onclick="sgDeleteAward('${esc(a.id)}')">Delete</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="sg-empty">No badges awarded yet.</div>'}</div>`;
    return h;
  }

  function leadersHtml(){
    const adm = isAdmin();
    const mine = (myStaff() || {}).id;
    const lead = adm ? D.leaders : D.leaders.filter(l => l.staffId === mine);
    const staffName = id => { const s = staffs().find(x => x.id === id); return s ? (((s.firstName || '') + ' ' + (s.lastName || '')).trim() || s.name || id) : '(removed)'; };
    const unitName = id => (D.units.find(u => u.id === id) || {}).name || '—';
    const today0 = today();
    let h = '';
    if(adm){
      const so = '<option value="">— choose a teacher —</option>' + staffs().filter(live).map(s => `<option value="${esc(s.id)}">${esc(((s.firstName || '') + ' ' + (s.lastName || '')).trim() || s.name || s.id)}</option>`).join('');
      h += `<div class="sg-card"><h3>Add a leader</h3><p class="sg-sub">The Cub Master, Scout Master, Guide Captain or any teacher who helps. A teacher added here (or set as the unit's leader) gets the Scouts &amp; Guides tab in their own login, only for their unit. Other teachers never see it.</p>
        <div class="sg-row"><div class="f-field"><label>Teacher</label><select class="input" id="sgLdStaff">${so}</select></div>
        <div class="f-field"><label>Unit</label><select class="input" id="sgLdUnit"><option value="">— choose —</option>${unitOpts(D.units, '')}</select></div>
        <div class="f-field"><label>Post</label><select class="input" id="sgLdPost">${POSTS.map(x => `<option>${x}</option>`).join('')}</select></div>
        <div class="f-field"><label>BSG leader no.</label><input class="input" id="sgLdNo" placeholder="Number given by BSG"></div></div>
        <div class="sg-row"><div class="f-field"><label>Training</label><select class="input" id="sgLdTr">${TRAININGS.map(x => `<option>${x}</option>`).join('')}</select></div>
        <div class="f-field"><label>Trained on</label><input type="date" class="input" id="sgLdTrOn"></div>
        <div class="f-field"><label>Valid till</label><input type="date" class="input" id="sgLdValid"></div>
        <div>${btn('primary', 'Add leader', 'sgAddLeader()')}</div></div></div>`;
    }
    h += `<div class="sg-card"><h3>${adm ? 'Leaders' : 'My leader record'}</h3>${lead.length ? `<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>Name</th><th>Unit</th><th>Post</th><th>BSG no.</th><th>Training</th><th>Valid till</th>${adm ? '<th></th>' : ''}</tr></thead><tbody>${lead.map(l => `<tr><td>${esc(staffName(l.staffId))}</td><td>${esc(unitName(l.unitId))}</td><td>${esc(l.post || '')}</td><td>${esc(l.bsgNo || '—')}</td><td>${esc(l.training || '—')}${l.trainedOn ? '<br><small>' + esc(fmtDate(l.trainedOn)) + '</small>' : ''}</td><td>${l.validTill ? esc(fmtDate(l.validTill)) + (l.validTill < today0 ? ' <span class="sg-tag" style="background:rgba(200,50,50,.15);color:#8a1f1f">Expired</span>' : '') : '—'}</td>${adm ? `<td><button type="button" class="btn btn-ghost" onclick="sgDeleteLeader('${esc(l.id)}')">Remove</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : `<div class="sg-empty">${adm ? 'No leaders added yet.' : 'The Admin has not added your leader details yet.'}</div>`}</div>`;
    // yearly registration / renewal
    const yr = academicYear();
    const vu = visibleUnits();
    h += `<div class="sg-card"><h3>Yearly registration &amp; fees</h3><p class="sg-sub">Each unit is registered (and renewed every year) with the district association, with a fee and a receipt. Current year: <b>${esc(yr)}</b>.</p>`;
    if(adm){
      h += `<div class="sg-row"><div class="f-field"><label>Unit</label><select class="input" id="sgRgUnit"><option value="">— choose —</option>${unitOpts(D.units, '')}</select></div>
        <div class="f-field"><label>Year</label><input class="input" id="sgRgYear" value="${esc(yr)}"></div>
        <div class="f-field"><label>Fee paid (₹)</label><input type="number" min="0" class="input" id="sgRgAmt"></div>
        <div class="f-field"><label>Paid on</label><input type="date" class="input" id="sgRgOn" value="${today0}"></div>
        <div class="f-field"><label>Receipt no.</label><input class="input" id="sgRgRcpt"></div>
        <div class="f-field"><label>Note</label><input class="input" id="sgRgNote" placeholder="Optional"></div>
        <div>${btn('primary', 'Save registration', 'sgAddReg()')}</div></div>`;
    }
    h += vu.length ? `<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>Unit</th><th>BSG reg. no.</th><th>${esc(yr)}</th><th>Last paid</th>${adm ? '<th></th>' : ''}</tr></thead><tbody>${vu.map(u => {
      const regs = D.registrations.filter(r => r.unitId === u.id).sort((a, b) => String(b.year).localeCompare(String(a.year)) || String(b.paidOn).localeCompare(String(a.paidOn)));
      const cur = regs.find(r => r.year === yr), last = regs[0];
      return `<tr><td>${esc(u.name)}</td><td>${esc(u.regNo || '—')}</td><td>${cur ? '<span class="sg-tag">Paid ₹' + esc(cur.amount || 0) + '</span>' : '<span class="sg-tag" style="background:rgba(200,50,50,.15);color:#8a1f1f">Due</span>'}</td><td>${last ? esc(last.year) + ' · ' + esc(fmtDate(last.paidOn)) + (last.receiptNo ? ' · ' + esc(last.receiptNo) : '') : '—'}</td>${adm ? `<td>${last ? `<button type="button" class="btn btn-ghost" onclick="sgDeleteReg('${esc(last.id)}')">Remove last</button>` : ''}</td>` : ''}</tr>`;
    }).join('')}</tbody></table></div>` : '<div class="sg-empty">No units.</div>';
    return h + '</div>';
  }

  function approvalsHtml(){
    const adm = isAdmin();
    const mineOnly = x => adm || !x.by || x.by === me().id;
    const rows = [];
    D.activities.filter(x => statusOf(x) !== 'approved' && mineOnly(x)).forEach(x => rows.push({ kind: 'Activity', id: x.id, col: 'activities', who: x.byName, when: x.at, what: x.title + ' (' + (x.type || 'Meeting') + ', ' + fmtDate(x.date) + ')', unit: (D.units.find(u => u.id === x.unitId) || {}).name, x: x }));
    D.awards.filter(x => statusOf(x) !== 'approved' && mineOnly(x)).forEach(x => rows.push({ kind: 'Badge test', id: x.id, col: 'awards', who: x.byName, when: x.at, what: stName(stList().find(s => s.id === x.studentId)) + ' — ' + x.level + (x.certNo ? ' (cert ' + x.certNo + ')' : ''), unit: (D.units.find(u => u.id === x.unitId) || {}).name, x: x }));
    (D.idRequests || []).filter(x => statusOf(x) !== 'approved' && mineOnly(x)).forEach(x => rows.push({ kind: 'BSG ID', id: x.id, col: 'idRequests', who: x.byName, when: x.at, what: stName(stList().find(s => s.id === x.studentId)) + ' → ' + x.value, unit: (D.units.find(u => u.id === x.unitId) || {}).name, x: x }));
    rows.sort((a, b) => String(b.when || '').localeCompare(String(a.when || '')));
    const pend = rows.filter(r => statusOf(r.x) === 'pending');
    let h = `<div class="sg-card"><h3>${adm ? 'Waiting for your approval' : 'My entries waiting or rejected'}</h3><p class="sg-sub">${adm ? 'Entries made by unit leaders. An approved entry counts on the student record, certificates and the website numbers.' : 'The Admin approves what you record. Rejected entries show the reason; delete and enter them again.'}</p>`;
    h += rows.length ? `<div class="sg-table-wrap"><table class="sg-table"><thead><tr><th>Type</th><th>Entry</th><th>Unit</th><th>By</th><th>Status</th>${adm ? '<th></th>' : ''}</tr></thead><tbody>${rows.map(r => `<tr><td>${r.kind}</td><td>${esc(r.what)}</td><td>${esc(r.unit || '')}</td><td>${esc(r.who || '')}<br><small style="color:var(--ink-soft)">${r.when ? esc(fmtDate(String(r.when).slice(0, 10))) : ''}</small></td><td>${statTag(r.x)}</td>${adm ? `<td>${statusOf(r.x) === 'pending' ? `<button type="button" class="btn btn-primary" onclick="sgDecide('${r.col}','${esc(r.id)}',true)">Approve</button> <button type="button" class="btn btn-ghost" onclick="sgDecide('${r.col}','${esc(r.id)}',false)">Reject</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<div class="sg-empty">Nothing is waiting.</div>';
    if(adm && pend.length > 1) h += `<div class="sg-actions">${btn('primary', 'Approve all ' + pend.length, 'sgApproveAll()')}</div>`;
    return h + '</div>';
  }

  function reportsHtml(){
    const list = visibleUnits();
    if(!list.length) return '<div class="sg-empty">No units to show.</div>';
    const u = list.find(x => x.id === st.repUnit) || list[0]; st.repUnit = u.id;
    const members = (u.members || []).map(id => stList().find(s => s.id === id)).filter(Boolean).sort((a, b) => stName(a).localeCompare(stName(b)));
    return `<div class="sg-card"><div class="sg-row"><div class="f-field"><label>Unit</label><select class="input" onchange="sgSetFilter('repUnit',this.value)">${unitOpts(list, u.id)}</select></div></div>
      <h3>Unit report</h3><p class="sg-sub">A printable list of the unit's members, attendance and badges.</p><div class="sg-actions">${btn('primary', 'Print unit report', "sgPrintReport('" + esc(u.id) + "')")}</div></div>
      <div class="sg-card"><h3>Participation certificates</h3><p class="sg-sub">One certificate per student, with the attendance and badges recorded so far.</p>
      ${members.length ? `<div class="sg-actions">${btn('primary', 'Print all certificates', "sgPrintCerts('" + esc(u.id) + "','')")}</div><div class="sg-table-wrap" style="margin-top:12px"><table class="sg-table"><tbody>${members.map(s => `<tr><td>${esc(stName(s))}</td><td style="text-align:right"><button type="button" class="btn btn-ghost" onclick="sgPrintCerts('${esc(u.id)}','${esc(s.id)}')">Print certificate</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="sg-empty">No members yet.</div>'}</div>`;
  }

  /* ---------- printing ---------- */
  function schoolName(){ return (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) || 'School'; }
  function printHtml(html){
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(f);
    f.onload = () => { try{ f.contentWindow.focus(); f.contentWindow.print(); }catch(e){ toast('Could not open the print window.'); } setTimeout(() => f.remove(), 180000); };
    f.srcdoc = html;
  }
  const PCSS = `body{font-family:Arial,Helvetica,sans-serif;color:#1d1b33;margin:0}.page{padding:14mm}h1{font-size:18pt;margin:0 0 2mm;color:#211a4e}h2{font-size:12pt;margin:0 0 6mm;color:#555;font-weight:400}
    table{width:100%;border-collapse:collapse;font-size:10pt}th,td{border:1px solid #bbb;padding:2mm 2.5mm;text-align:left;vertical-align:top}th{background:#f1eefb}
    .cert{page-break-after:always;border:3mm double #CB9A2E;margin:10mm;padding:16mm 12mm;text-align:center;min-height:150mm;box-sizing:border-box}.cert:last-child{page-break-after:auto}
    .cert .sch{font-size:15pt;letter-spacing:.04em;color:#211a4e;font-weight:700}.cert h1{font-size:26pt;margin:10mm 0 4mm;color:#CB9A2E}.cert .nm{font-size:22pt;font-weight:700;margin:8mm 0 4mm;color:#211a4e;border-bottom:1px solid #999;display:inline-block;padding:0 10mm 1mm}
    .cert p{font-size:12pt;line-height:1.7;margin:3mm 0}.cert .sig{display:flex;justify-content:space-between;margin-top:26mm;font-size:10pt}.cert .sig span{border-top:1px solid #444;padding-top:1.5mm;min-width:55mm}`;
  window.sgPrintReport = function(unitId){
    const u = D.units.find(x => x.id === unitId); if(!u) return;
    const members = (u.members || []).map(id => stList().find(s => s.id === id)).filter(Boolean).sort((a, b) => stName(a).localeCompare(stName(b)));
    const acts = unitActivities(D, u.id).slice().reverse();
    const rows = members.map((s, i) => { const a = attendanceOf(D, u.id, s.id); return `<tr><td>${i + 1}</td><td>${esc(stName(s))}</td><td>${esc((s.className || '') + (s.section ? ' ' + s.section : ''))}</td><td>${esc(bsgIdOf(D, s.id) || '—')}</td><td>${a.total ? a.present + ' / ' + a.total + ' (' + a.pct + '%)' : '—'}</td><td>${awardsOf(D, s.id).map(x => esc(x.level)).join(', ') || '—'}</td></tr>`; }).join('');
    const arows = acts.map(a => `<tr><td>${esc(fmtDate(a.date))}</td><td>${esc(a.title)}</td><td>${esc(a.place || '')}</td><td>${(a.present || []).length} / ${members.length}</td></tr>`).join('');
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(u.name)} report</title><style>${PCSS}</style></head><body><div class="page"><h1>${esc(schoolName())}</h1><h2>${esc(u.kind)} unit report — ${esc(u.name)} · Leader: ${esc(leaderName(u) || '—')}${u.regNo ? ' · BSG Reg. No. ' + esc(u.regNo) : ''} · Printed ${esc(fmtDate(today()))}</h2>
      <table><thead><tr><th>#</th><th>Name</th><th>Class</th><th>BSG ID</th><th>Attendance</th><th>Badges</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No members</td></tr>'}</tbody></table>
      ${(() => { const ls = D.leaders.filter(l => l.unitId === u.id), rg = D.registrations.filter(r => r.unitId === u.id).sort((a, b) => String(b.year).localeCompare(String(a.year)))[0]; const nm = id => { const t = staffs().find(x => x.id === id); return t ? (((t.firstName || '') + ' ' + (t.lastName || '')).trim() || t.name || '') : ''; }; return (ls.length ? '<h2 style="margin-top:8mm">Leaders</h2><table><thead><tr><th>Name</th><th>Post</th><th>BSG no.</th><th>Training</th><th>Valid till</th></tr></thead><tbody>' + ls.map(l => '<tr><td>' + esc(nm(l.staffId)) + '</td><td>' + esc(l.post || '') + '</td><td>' + esc(l.bsgNo || '—') + '</td><td>' + esc(l.training || '—') + '</td><td>' + esc(l.validTill ? fmtDate(l.validTill) : '—') + '</td></tr>').join('') + '</tbody></table>' : '') + (rg ? '<p style="font-size:10pt">Unit registration ' + esc(rg.year) + ': paid ₹' + esc(rg.amount || 0) + ' on ' + esc(fmtDate(rg.paidOn)) + (rg.receiptNo ? ', receipt ' + esc(rg.receiptNo) : '') + '</p>' : ''); })()}
      <h2 style="margin-top:8mm">Activities</h2><table><thead><tr><th>Date</th><th>Title</th><th>Place</th><th>Present</th></tr></thead><tbody>${arows || '<tr><td colspan="4">No activities logged</td></tr>'}</tbody></table></div></body></html>`);
  };
  window.sgPrintCerts = function(unitId, studentId){
    const u = D.units.find(x => x.id === unitId); if(!u) return;
    const ids = studentId ? [studentId] : (u.members || []);
    const pages = ids.map(id => stList().find(s => s.id === id)).filter(Boolean).sort((a, b) => stName(a).localeCompare(stName(b))).map(s => {
      const a = attendanceOf(D, u.id, s.id), aw = awardsOf(D, s.id);
      return `<div class="cert"><div class="sch">${esc(schoolName())}</div><h1>Certificate of Participation</h1><p>This is to certify that</p><div class="nm">${esc(stName(s))}</div>
        <p>of ${esc((s.className || '') + (s.section ? ' ' + s.section : ''))} has taken part in the activities of the<br><b>${esc(u.name)} (${esc(u.kind)})</b>${u.regNo ? '<br>Bharat Scouts &amp; Guides, Reg. No. ' + esc(u.regNo) : ''}${bsgIdOf(D, s.id) ? '<br>Member BSG ID: ' + esc(bsgIdOf(D, s.id)) : ''}${a.total ? ` and attended ${a.present} of ${a.total} meetings and activities` : ''}.</p>
        ${aw.length ? `<p>Badges and levels earned: <b>${aw.map(x => esc(x.level)).join(', ')}</b></p>` : ''}
        <div class="sig"><span>Unit Leader</span><span>Principal</span></div><p style="font-size:9pt;color:#777;margin-top:8mm">Date: ${esc(fmtDate(today()))}</p></div>`;
    }).join('');
    if(!pages){ toast('No students to print.'); return; }
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Certificates</title><style>${PCSS}</style></head><body>${pages}</body></html>`);
  };

  /* ---------- actions ---------- */
  const val = id => ($(id) ? $(id).value : '');
  window.sgPick = id => { selUnit = (selUnit === id) ? '' : id; st.q = ''; st.cls = ''; st.sec = ''; st.sel = new Set(); render(); };
  window.sgTick = el => { if(el.checked) st.sel.add(el.value); else st.sel.delete(el.value); updSelCount(D.units.find(x => x.id === selUnit)); };
  window.sgTickShown = on => { const u = D.units.find(x => x.id === selUnit); if(!u) return; if(on){ (poolList(u) || []).forEach(x => st.sel.add(x.id)); } else st.sel = new Set(); const p = $('sgPool'); if(p) p.innerHTML = poolHtml(u); updSelCount(u); };
  window.sgSetFilter = (k, v, keepFocus) => { st[k] = v; if(k === 'cls') st.sec = ''; if(k === 'q' && $('sgPool')){ const u = D.units.find(x => x.id === selUnit); if(u){ $('sgPool').innerHTML = poolHtml(u); updSelCount(u); } return; } render(); };
  window.sgAddUnit = async () => {
    if(!isMgr()) return;
    const name = val('sgName').trim(); if(!name){ toast('Type a name for the unit.'); return; }
    if(D.units.some(u => u.name.toLowerCase() === name.toLowerCase())){ toast('A unit with this name already exists.'); return; }
    const u = { id: uid('su'), kind: val('sgKind') || 'Scouts', name: name, leaderStaffId: val('sgLeader'), members: [] };
    D.units.push(u); selUnit = u.id; if(await save('Unit created')) render();
  };
  window.sgRenameUnit = async (id, v) => { if(!isMgr()) return; const u = D.units.find(x => x.id === id); v = String(v || '').trim(); if(!u || !v) return; u.name = v; await save('Saved'); render(); };
  window.sgSetUnitField = async (id, k, v) => { if(!isMgr() || ['regNo', 'assoc', 'regYear'].indexOf(k) < 0) return; const u = D.units.find(x => x.id === id); if(!u) return; u[k] = String(v || '').trim().slice(0, 80); await save('Saved'); render(); };
  window.sgSetBsgId = async (sid, v) => {
    const u = unitOfStudent(D, sid); if(!u || !canEdit(u)) return;
    v = String(v || '').trim().slice(0, 40); D.ids = D.ids || {};
    if(isAdmin()){
      if(v) D.ids[sid] = v; else delete D.ids[sid];
      D.idRequests = (D.idRequests || []).filter(r => !(r.studentId === sid && statusOf(r) === 'pending'));
      await save('BSG ID saved'); render(); return;
    }
    D.idRequests = (D.idRequests || []).filter(r => !(r.studentId === sid && statusOf(r) === 'pending'));
    if(v && v !== bsgIdOf(D, sid)) D.idRequests.push(Object.assign({ id: uid('sq'), studentId: sid, unitId: u.id, value: v }, stampNew()));
    if(await save(v && v !== bsgIdOf(D, sid) ? 'Sent to the Admin for approval' : 'Saved')) render();
  };
  window.sgSetLeader = async (id, v) => { if(!isMgr()) return; const u = D.units.find(x => x.id === id); if(!u) return; u.leaderStaffId = v; await save('Leader saved'); render(); };
  window.sgDeleteUnit = async id => {
    if(!canDeleteUnit()) return; const u = D.units.find(x => x.id === id); if(!u) return;
    if(!window.confirm('Delete the unit "' + u.name + '" with its activities? Badges already awarded stay in the records of the students.')) return;
    D.units = D.units.filter(x => x.id !== id); D.activities = D.activities.filter(a => a.unitId !== id); selUnit = '';
    if(await save('Unit deleted')) render();
  };
  window.sgAddMembers = async id => {
    const u = D.units.find(x => x.id === id); if(!u || !canEdit(u)) return;
    const ids = Array.from(st.sel);
    if(!ids.length){ toast('Tick at least one student.'); return; }
    addMembers(D, id, ids); if(await save(ids.length + ' student' + (ids.length === 1 ? '' : 's') + ' added')){ st.sel = new Set(); render(); }
  };
  window.sgRemoveMember = async (id, sid) => {
    const u = D.units.find(x => x.id === id); if(!u || !canEdit(u)) return;
    removeMember(D, id, sid); if(await save('Removed')) render();
  };
  window.sgSaveActivity = async () => {
    const u = D.units.find(x => x.id === st.actUnit); if(!u || !canEdit(u)) return;
    const title = val('sgActTitle').trim(), date = val('sgActDate');
    if(!title){ toast('Type a title for the activity.'); return; } if(!date){ toast('Choose the date.'); return; }
    const present = Array.from(document.querySelectorAll('.sg-att:checked')).map(c => c.value);
    const to = val('sgActTo'); if(to && to < date){ toast('The "until" date is before the start date.'); return; }
    D.activities.push(Object.assign({ id: uid('sa'), unitId: u.id, date: date, toDate: to || '', type: val('sgActType') || 'Meeting', level: val('sgActLevel') || 'School', title: title, place: val('sgActPlace').trim(), notes: val('sgActNotes').trim(), present: present }, stampNew()));
    if(await save(isAdmin() ? 'Activity saved' : 'Sent to the Admin for approval')) render();
  };
  window.sgDeleteActivity = async id => {
    const a = D.activities.find(x => x.id === id); const u = a && D.units.find(x => x.id === a.unitId); if(!a || !canEdit(u) || !canDelItem(a)) return;
    if(!window.confirm('Delete this activity and its attendance?')) return;
    D.activities = D.activities.filter(x => x.id !== id); if(await save('Deleted')) render();
  };
  window.sgAward = async () => {
    const u = D.units.find(x => x.id === st.repUnit); if(!u || !canEdit(u)) return;
    const sid = val('sgAwStu'); let level = val('sgAwLevel'); if(level === '__other') level = val('sgAwOther').trim();
    if(!sid){ toast('Choose a student.'); return; } if(!level){ toast('Choose or type the badge.'); return; }
    if(D.awards.some(a => a.studentId === sid && a.level === level && statusOf(a) !== 'rejected')){ toast('This student already has (or is waiting for) that badge.'); return; }
    D.awards.push(Object.assign({ id: uid('sw'), studentId: sid, unitId: u.id, level: level, date: val('sgAwDate') || today(), note: val('sgAwNote').trim(), testedBy: val('sgAwBy').trim().slice(0, 80), stage: val('sgAwStage') || STAGES[0], certNo: val('sgAwCert').trim().slice(0, 40) }, stampNew()));
    if(await save(isAdmin() ? 'Badge saved' : 'Sent to the Admin for approval')) render();
  };
  window.sgDeleteAward = async id => {
    const a = D.awards.find(x => x.id === id); const u = a && D.units.find(x => x.id === a.unitId); if(!a || !canEdit(u) || !canDelItem(a)) return;
    if(!window.confirm('Delete this badge record?')) return;
    D.awards = D.awards.filter(x => x.id !== id); if(await save('Deleted')) render();
  };
  window.sgSaveLevels = async () => {
    if(!isMgr()) return;
    const lines = val('sgLevels').split('\n').map(x => x.trim()).filter(Boolean);
    if(!lines.length){ toast('Type at least one badge or level.'); return; }
    D.levels = lines; if(await save('List saved')) render();
  };

  /* ---------- leaders, registration, approvals (Admin) ---------- */
  function syncAssist(unitId){
    const u = D.units.find(x => x.id === unitId); if(!u) return;
    const ids = D.leaders.filter(l => l.unitId === unitId).map(l => l.staffId).filter(x => x && x !== u.leaderStaffId);
    u.assistStaffIds = Array.from(new Set(ids));
  }
  window.sgAddLeader = async () => {
    if(!isAdmin()) return;
    const staffId = val('sgLdStaff'), unitId = val('sgLdUnit');
    if(!staffId){ toast('Choose the teacher.'); return; } if(!unitId){ toast('Choose the unit.'); return; }
    if(D.leaders.some(l => l.staffId === staffId && l.unitId === unitId)){ toast('This teacher is already added to that unit.'); return; }
    const u = D.units.find(x => x.id === unitId); if(!u) return;
    D.leaders.push({ id: uid('sl'), staffId: staffId, unitId: unitId, post: val('sgLdPost'), bsgNo: val('sgLdNo').trim().slice(0, 40), training: val('sgLdTr'), trainedOn: val('sgLdTrOn'), validTill: val('sgLdValid') });
    if(!u.leaderStaffId) u.leaderStaffId = staffId;
    syncAssist(unitId);
    if(await save('Leader added')) render();
  };
  window.sgDeleteLeader = async id => {
    if(!isAdmin()) return; const l = D.leaders.find(x => x.id === id); if(!l) return;
    if(!window.confirm('Remove this leader record? The teacher will lose access to this unit unless they are its main leader.')) return;
    D.leaders = D.leaders.filter(x => x.id !== id); syncAssist(l.unitId);
    if(await save('Removed')) render();
  };
  window.sgAddReg = async () => {
    if(!isAdmin()) return;
    const unitId = val('sgRgUnit'), year = val('sgRgYear').trim();
    if(!unitId){ toast('Choose the unit.'); return; } if(!year){ toast('Type the year, for example 2026-27.'); return; }
    if(D.registrations.some(r => r.unitId === unitId && r.year === year)){ toast('This unit already has a payment for ' + year + '.'); return; }
    D.registrations.push({ id: uid('sr'), unitId: unitId, year: year, amount: Math.max(0, Number(val('sgRgAmt')) || 0), paidOn: val('sgRgOn') || today(), receiptNo: val('sgRgRcpt').trim().slice(0, 40), note: val('sgRgNote').trim().slice(0, 120) });
    if(await save('Registration saved')) render();
  };
  window.sgDeleteReg = async id => {
    if(!isAdmin()) return; if(!window.confirm('Remove this registration payment?')) return;
    D.registrations = D.registrations.filter(x => x.id !== id); if(await save('Removed')) render();
  };
  function decideOne(col, id, ok, reason){
    const list = D[col] || []; const x = list.find(i => i.id === id); if(!x || statusOf(x) !== 'pending') return false;
    x.status = ok ? 'approved' : 'rejected'; x.decidedBy = me().name || ''; x.decidedAt = new Date().toISOString();
    if(!ok) x.reason = reason || '';
    if(ok && col === 'idRequests'){ D.ids = D.ids || {}; D.ids[x.studentId] = x.value; }
    return true;
  }
  window.sgDecide = async (col, id, ok) => {
    if(!isAdmin()) return;
    let reason = '';
    if(!ok){ reason = window.prompt('Reason for rejecting (the leader will see this):', '') ; if(reason === null) return; reason = String(reason).trim().slice(0, 140); }
    if(!decideOne(col, id, ok, reason)) return;
    if(col === 'idRequests' && ok){ D.idRequests = D.idRequests.filter(r => r.id !== id); }
    if(await save(ok ? 'Approved' : 'Rejected')) render();
  };
  window.sgApproveAll = async () => {
    if(!isAdmin()) return;
    const n = pendingCount(); if(!n || !window.confirm('Approve all ' + n + ' waiting entries?')) return;
    ['activities', 'awards', 'idRequests'].forEach(c => (D[c] || []).slice().forEach(x => { if(statusOf(x) === 'pending') decideOne(c, x.id, true, ''); }));
    D.idRequests = (D.idRequests || []).filter(r => statusOf(r) !== 'approved');
    if(await save('All approved')) render();
  };

  /* ---------- on / off switch (the school decides whether it has Scouts & Guides at all) ---------- */
  window.sgRefreshNav = async function(){
    const b = $('navScouts'); if(!b) return;
    await load();
    /* Admin always; Principal and roles the Admin gave Create/Edit when Scouts & Guides is on; a Teacher or Staff member only when they are a leader of a unit - so other teachers never see it. */
    const was = b.style.display;
    b.style.display = (role() === 'Admin' || (D.enabled && (isMgr() || myUnits().length))) ? 'flex' : 'none';
    if(b.style.display !== was && typeof window.tpRepaint === 'function'){ try{ window.tpRepaint(); }catch(e){} }   /* teacher phone home: show or hide the Scouts & Guides tile */
  };
  window.sgSetEnabled = async v => {
    if(role() !== 'Admin') return;
    D.enabled = !!v;
    if(await save(v ? 'Scouts & Guides switched on' : 'Scouts & Guides switched off')){
      const b = $('navScouts'); if(b) b.style.display = 'flex';
      render();
    }
  };
  function offHtml(){
    return role() === 'Admin'
      ? `<div class="sg-card"><h3>Scouts &amp; Guides is switched off</h3><p class="sg-sub">Not every school has Scouts &amp; Guides, so it stays hidden until you switch it on. While it is off, the menu item, the website card and everything for staff are hidden. Nothing already saved is deleted.</p><div class="sg-actions">${btn('primary', 'Switch on Scouts & Guides', 'sgSetEnabled(true)')}</div></div>`
      : '<div class="sg-empty">Scouts &amp; Guides is not available for this school.</div>';
  }

  /* ---------- open the screen ---------- */
  async function open(){
    css(); if(!installShell()) return;
    await load();
    if(!isMgr() && !myUnits().length){ const v = $('sgBody'); if(v){ v.innerHTML = '<div class="sg-empty">Scouts &amp; Guides is only for unit leaders. Ask the Admin to assign you as a leader.</div>'; } return; }
    if(!selUnit){ const l = visibleUnits(); if(l.length === 1) selUnit = l[0].id; }
    render();
    await loadDir();   /* after the screen is shown, so opening is never slower */
  }
  async function loadDir(){
    try{
      if(!D || !D.enabled || D.leaderPickAll === false || isMgr() || !myUnits().length) { if(DIR.length){ DIR = []; } return; }
      if(DIR.length && Date.now() - dirAt < 5 * 60 * 1000) return;
      const r = await fetch('/api/scouts/students', { headers: typeof actorHeaders === 'function' ? actorHeaders() : {} });
      if(!r.ok) return; const j = await r.json(); if(!Array.isArray(j)) return;
      DIR = j; dirAt = Date.now(); render();
    }catch(e){}
  }
  window.initScoutsView = open;
})();
