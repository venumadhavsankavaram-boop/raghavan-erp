/* =========================================================================
   Exam schedule bridge
   - Admin/Principal publish an exam's schedule (Draft -> Published). Students and parents see it only once published.
   - Teachers get "Exam Schedule" (Manage Exams): a class teacher sees the full timetable of their class, a subject teacher
     sees only the papers of the subjects they teach (with a warning if two of their papers clash). Others pick a class.
   - "My Day" shows exam papers coming in the next 7 days.
   Everything here only READS the dates that Configure Subjects already stores; nothing about marks or fees changes.
   ========================================================================= */

/* ---------- 1. Pure rules (no page needed) ---------- */
function esbIsPublished(ex){ return !ex || ex.scheduleStatus !== 'draft'; }
function esbDay(d){ try{ return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday:'short' }); }catch(e){ return ''; } }
function esbDaysLeft(date, today){
  const a = Date.parse(date + 'T00:00:00Z'), b = Date.parse(today + 'T00:00:00Z');
  return (isNaN(a) || isNaN(b)) ? null : Math.round((a - b) / 86400000);
}
function esbToMin(t){ const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; }
// Two papers clash when they are on the same date and their known times overlap (or start at the same time).
function esbClashes(rows){
  const out = [];
  for(let i = 0; i < rows.length; i++){
    for(let j = i + 1; j < rows.length; j++){
      const a = rows[i], b = rows[j];
      if(!a.date || a.date !== b.date) continue;
      const as = esbToMin(a.startTime), bs = esbToMin(b.startTime);
      if(as == null || bs == null) continue;
      const ae = esbToMin(a.endTime) == null ? as + 1 : esbToMin(a.endTime), be = esbToMin(b.endTime) == null ? bs + 1 : esbToMin(b.endTime);
      if(as < be && bs < ae) out.push([a, b]);
    }
  }
  return out;
}
// The papers of one class-section of one exam, dated and sorted.
function esbPapers(exam, className, section){
  let subs = [];
  try{ subs = getExamSubjects(exam, className, section) || []; }catch(e){}
  return subs.filter(x => x && x.date).slice().sort((a, b) => (a.date + (a.startTime || '')).localeCompare(b.date + (b.startTime || '')));
}
function esbRow(exam, className, section, p){
  let time = '';
  try{ time = (typeof acTimeText === 'function') ? acTimeText(p, exam, className) : (p.startTime || ''); }catch(e){}
  return { examId: exam.id, examName: exam.name, className, section, subject: p.name, date: p.date, day: esbDay(p.date), time, startTime: p.startTime || '', endTime: p.endTime || '' };
}
// What a teacher should see for one exam: the class they are class teacher of (every paper, mine highlighted)
// and, separately, only the papers of subjects they teach in other class-sections.
function esbTeacherBlocks(exam, scope){
  const blocks = [];
  const ct = scope && scope.classTeacherOf;
  const mine = (cls, sec, subj) => !!(scope && (scope.subjectSections || []).some(x => x.className === cls && x.section === sec && x.subject === subj));
  if(ct){
    const rows = esbPapers(exam, ct.className, ct.section).map(p => Object.assign(esbRow(exam, ct.className, ct.section, p), { mine: mine(ct.className, ct.section, p.name) }));
    if(rows.length) blocks.push({ kind:'class', className: ct.className, section: ct.section, rows });
  }
  const rows2 = [];
  ((scope && scope.subjectSections) || []).forEach(x => {
    if(ct && ct.className === x.className && ct.section === x.section) return;
    esbPapers(exam, x.className, x.section).filter(p => p.name === x.subject).forEach(p => rows2.push(Object.assign(esbRow(exam, x.className, x.section, p), { mine: true })));
  });
  rows2.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  if(rows2.length) blocks.push({ kind:'subject', rows: rows2 });
  return blocks;
}
// Papers of mine in the next N days (for My Day).
function esbUpcomingForMe(exams, scope, today, days){
  const out = [];
  (exams || []).forEach(ex => {
    esbTeacherBlocks(ex, scope).forEach(b => b.rows.forEach(r => {
      const left = esbDaysLeft(r.date, today);
      if(left != null && left >= 0 && left <= days && (b.kind === 'subject' || r.mine)) out.push(Object.assign({ left, classTeacherBlock: b.kind === 'class' }, r));
    }));
  });
  return out.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
}
function esbExamState(rows, today){
  if(!rows.length) return 'none';
  const first = rows[0].date, last = rows[rows.length - 1].date;
  return last < today ? 'Finished' : first <= today ? 'Running now' : 'Upcoming';
}

/* ---------- 2. Publish / take back (Admin and Principal only) ---------- */
function esbCanPublish(){ return !!currentUser && (currentUser.role === 'Admin' || currentUser.role === 'Principal'); }
function esbDatedCount(ex){
  let n = 0; Object.keys(ex.classSubjects || {}).forEach(k => { n += ((ex.classSubjects[k] || []).filter(x => x && x.date).length); }); return n;
}
async function esbPublishExam(id){
  const ex = examDefs.find(e => e.id === id); if(!ex) return;
  if(!esbCanPublish()){ showToast('Only the Admin or Principal can publish an exam schedule.'); return; }
  if(!esbDatedCount(ex)){ showToast('Add at least one paper date first (Configure Subjects), then publish.'); return; }
  if(!await showConfirmDialog('Publish the schedule of "' + ex.name + '"? Students and parents of the classes in this exam will see it and get an alert, and the class and subject teachers will be told their dates.')) return;
  ex.scheduleStatus = 'published'; ex.schedulePublishedAt = new Date().toISOString();
  await storageSet(EXAM_DEFS_KEY, examDefs);
  renderExamBody();
  showToast('Schedule published. Parents, students and teachers are being told.', 'burst');
}
async function esbUnpublishExam(id){
  const ex = examDefs.find(e => e.id === id); if(!ex) return;
  if(!esbCanPublish()){ showToast('Only the Admin or Principal can change this.'); return; }
  if(!await showConfirmDialog('Take "' + ex.name + '" back to draft? Students and parents will stop seeing its schedule until you publish it again (no alert is sent for this).')) return;
  ex.scheduleStatus = 'draft';
  await storageSet(EXAM_DEFS_KEY, examDefs);
  renderExamBody();
  showToast('Schedule is a draft again — hidden from students and parents.');
}
function esbStatusPillHtml(ex){
  const pub = esbIsPublished(ex);
  return pub ? '<span class="pill" style="background:#e3f4e6;color:#1b6b2a;font-size:0.66rem;">Published</span>'
             : '<span class="pill" style="background:#fff2d6;color:#8a5a00;font-size:0.66rem;">Draft – students can\'t see it</span>';
}
function esbExamButtonsHtml(ex){
  if(!esbCanPublish()) return '';
  return esbIsPublished(ex)
    ? `<button class="btn-edit-text" onclick="esbUnpublishExam('${ex.id}')">Back to draft</button>`
    : `<button class="btn btn-primary btn-sm" onclick="esbPublishExam('${ex.id}')">Publish schedule</button>`;
}

/* ---------- 3. Exam Schedule tab ---------- */
let esbClassPick = '';
function esbEsc(v){ return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function esbTableHtml(rows, showClass, today){
  const clashes = esbClashes(rows);
  const clashKey = new Set(); clashes.forEach(p => { clashKey.add(p[0].examId + p[0].className + p[0].section + p[0].subject); clashKey.add(p[1].examId + p[1].className + p[1].section + p[1].subject); });
  const body = rows.map(r => {
    const left = esbDaysLeft(r.date, today);
    const chip = left == null ? '' : left < 0 ? '' : left === 0 ? ' <span class="pill" style="background:#e53935;color:#fff;font-size:0.62rem;">Today</span>' : left <= 7 ? ` <span class="pill" style="background:#fff2d6;color:#8a5a00;font-size:0.62rem;">in ${left} day${left === 1 ? '' : 's'}</span>` : '';
    const bad = clashKey.has(r.examId + r.className + r.section + r.subject) ? ' <span title="Two of your papers are at the same time" style="color:#c62828;">⚠ clash</span>' : '';
    return `<tr${r.mine ? ' style="background:rgba(46,111,158,0.08);"' : ''}><td>${esbEsc(r.date)}${chip}</td><td>${esbEsc(r.day)}</td>${showClass ? `<td>${esbEsc(r.className)} ${esbEsc(r.section)}</td>` : ''}<td style="font-weight:600;">${esbEsc(r.subject)}${r.mine && !showClass ? ' <span class="pill" style="font-size:0.6rem;">You</span>' : ''}${bad}</td><td>${esbEsc(r.time) || '—'}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Day</th>${showClass ? '<th>Class</th>' : ''}<th>Subject</th><th>Time</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function esbOpenMarks(examId){ try{ examCurrentExamId = examId; }catch(e){} switchExamTab('marks'); }
function renderExamScheduleTab(body){
  const today = new Date().toISOString().slice(0, 10);
  const scope = (typeof myTeacherScope === 'function') ? myTeacherScope() : null;
  const exams = (examDefs || []).slice();
  const cards = [];
  if(scope){
    if(scope.unlinked){ body.innerHTML = `<div class="empty-state"><b>Your login is not linked to a staff record yet</b>Ask the office to link it, then your exam dates will appear here.</div>`; return; }
    exams.forEach(ex => {
      const blocks = esbTeacherBlocks(ex, scope); if(!blocks.length) return;
      const all = [].concat.apply([], blocks.map(b => b.rows)).sort((a, b) => a.date.localeCompare(b.date));
      cards.push({ ex, blocks, state: esbExamState(all, today), first: all[0].date });
    });
  }else{
    const classes = [...new Set([].concat.apply([], exams.map(ex => Object.keys(ex.classSubjects || {}).filter(k => esbPapers(ex, k.split('||')[0], k.split('||')[1] || '').length).map(k => k.split('||')[0]))))];
    if(!esbClassPick || (esbClassPick !== 'all' && !classes.includes(esbClassPick))) esbClassPick = classes[0] || 'all';
    exams.forEach(ex => {
      const blocks = [];
      Object.keys(ex.classSubjects || {}).forEach(k => {
        const [cls, sec] = [k.split('||')[0], k.split('||')[1] || ''];
        if(esbClassPick !== 'all' && cls !== esbClassPick) return;
        const rows = esbPapers(ex, cls, sec).map(p => esbRow(ex, cls, sec, p));
        if(rows.length) blocks.push({ kind:'class', className: cls, section: sec, rows });
      });
      if(!blocks.length) return;
      const all = [].concat.apply([], blocks.map(b => b.rows)).sort((a, b) => a.date.localeCompare(b.date));
      cards.push({ ex, blocks, state: esbExamState(all, today), first: all[0].date });
    });
    body.dataset.esbClasses = JSON.stringify(classes);
  }
  const rank = { 'Running now':0, 'Upcoming':1, 'Finished':2 };
  cards.sort((a, b) => rank[a.state] - rank[b.state] || (a.state === 'Finished' ? b.first.localeCompare(a.first) : a.first.localeCompare(b.first)));
  const col = { 'Running now':'#e53935', 'Upcoming':'#2e7d32', 'Finished':'#757575' };
  const picker = scope ? '' : (() => {
    let classes = []; try{ classes = JSON.parse(body.dataset.esbClasses || '[]'); }catch(e){}
    return `<div style="margin-bottom:14px;"><label style="font-size:0.78rem;color:var(--ink-soft);">Class</label><br><select onchange="esbClassPick=this.value; renderExamBody();">${classes.map(c => `<option ${esbClassPick === c ? 'selected' : ''}>${esbEsc(c)}</option>`).join('')}<option value="all" ${esbClassPick === 'all' ? 'selected' : ''}>All classes</option></select></div>`;
  })();
  const intro = scope
    ? `<p style="font-size:0.82rem;color:var(--ink-soft);margin:0 0 14px;max-width:680px;">Your own exam dates. If you are a class teacher you see every paper of your class; for the subjects you teach in other classes you see only your papers.</p>`
    : `<p style="font-size:0.82rem;color:var(--ink-soft);margin:0 0 14px;max-width:680px;">The schedule as students and teachers will see it. Publish an exam from the Exams tab when its dates are final.</p>`;
  body.innerHTML = intro + picker + (cards.length ? cards.map(c => `
    <div class="profile-card" style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;">
        <h4 style="margin:0;">📅 ${esbEsc(c.ex.name)}</h4>
        <span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">${esbStatusPillHtml(c.ex)}<span class="pill" style="font-size:0.66rem;background:${col[c.state]};color:#fff;">${c.state}</span></span>
      </div>
      ${c.blocks.map(b => `
        <div style="margin-top:10px;">
          <div style="font-weight:700;font-size:0.85rem;margin-bottom:6px;">${b.kind === 'class' ? esbEsc(b.className) + ' — Section ' + esbEsc(b.section) + (scope ? ' <span class="pill" style="font-size:0.6rem;">My class</span>' : '') : 'Papers of my subjects'}</div>
          ${esbTableHtml(b.rows, b.kind === 'subject', today)}
        </div>`).join('')}
      ${scope && c.state !== 'Upcoming' ? `<div style="margin-top:10px;"><button class="btn btn-ghost btn-sm" onclick="esbOpenMarks('${c.ex.id}')">Enter marks for this exam →</button></div>` : ''}
    </div>`).join('') : `<div class="empty-state"><b>No exam dates yet</b>${scope ? 'Dates for your classes and subjects will appear here as soon as the office adds them.' : 'Add paper dates in Exams → Configure Subjects.'}</div>`);
}

/* ---------- 4. My Day rows ---------- */
function esbMyDayRows(scope){
  try{
    if(!scope || scope.unlinked) return '';
    const today = new Date().toISOString().slice(0, 10);
    const list = esbUpcomingForMe(examDefs || [], scope, today, 7).slice(0, 6);
    return list.map(r => `<div class="md-todo ${r.left <= 1 ? 'warn' : 'ok'}"><div><b>${r.left === 0 ? 'Exam today' : r.left === 1 ? 'Exam tomorrow' : 'Exam in ' + r.left + ' days'} — ${esbEsc(r.className)} ${esbEsc(r.section)} · ${esbEsc(r.subject)}</b><div class="md-sm">${esbEsc(r.examName)} · ${esbEsc(r.date)}${r.time ? ' · ' + esbEsc(r.time) : ''}</div></div><button class="btn btn-ghost btn-sm" onclick="myDayGo('exams')">Open</button></div>`).join('');
  }catch(e){ return ''; }
}
