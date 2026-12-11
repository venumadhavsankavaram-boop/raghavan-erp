/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Teacher Growth — "did these students improve in this teacher's subject?"
   ----------------------------------------------------------------------------
   Loads after 13c-teacher-performance-v2.js. Part of the standard Staff → Reports page (not an add-on).

   Why: marks alone punish a teacher who was given a weak class and flatter one who was given a strong class.
   So for every teacher we follow the SAME students from one exam to the next and ask two plain questions:
     1. Progress: how many marks (in %) did these students gain or lose in this teacher's subject?
     2. Progress compared with their other subjects: did they gain more (or less) in this subject than in
        their other subjects over the same two exams? This removes a hard paper, a bad week or an illness,
        because it hit every subject alike.
   Only students who have a mark in BOTH exams (not absent) are counted. Fewer than GROWTH_MIN_STUDENTS
   such students → "Low data": the figure is shown with a warning and never used for a label.

   Nothing here writes data. The calculation is a pure function (window.TeacherGrowthCalc.compute) so it
   can be tested without a browser. The Excel/PDF "Teacher Summary" gets three extra columns at the end.
   ========================================================================== */
(function(){
  const GROWTH_MIN_STUDENTS = 15;
  const r1 = n => Math.round(n * 10) / 10;

  /* data = { exams:[{id,startDate}], results:[{examId,studentId,subject,marks,absent}], subjects:[{name,className,sections}],
              students:[{id,className,section}], teachersFor:(subject,section)=>[staffId], maxMarks:(exam,subject,section)=>number|null }
     Returns Map(teacherId -> { n, pairs, change, vsOthers, low }) — n = students followed, pairs = exam pairs used. */
  function compute(data, filters){
    filters = filters || {};
    const exams = (data.exams || []).slice().sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')) || String(a.id).localeCompare(String(b.id)));
    const idx = new Map();
    (data.results || []).forEach(r => idx.set(r.examId + '|' + r.studentId + '|' + r.subject, r));
    const pct = (exam, studentId, subject, className, section) => {
      const r = idx.get(exam.id + '|' + studentId + '|' + subject);
      if(!r || r.absent || r.marks === null || r.marks === undefined || r.marks === '') return null;
      const mx = data.maxMarks(exam, subject, className, section);
      if(!mx) return null;
      const v = Number(r.marks) / mx * 100;
      return isFinite(v) ? v : null;
    };
    const acc = new Map();
    const get = t => { let v = acc.get(t); if(!v){ v = { ids: new Set(), sumChange: 0, nChange: 0, sumRel: 0, nRel: 0, pairs: new Set() }; acc.set(t, v); } return v; };
    const subjectsOfClass = {};
    (data.subjects || []).forEach(s => { (subjectsOfClass[s.className] = subjectsOfClass[s.className] || []).push(s.name); });

    for(let i = 1; i < exams.length; i++){
      const prev = exams[i - 1], cur = exams[i];
      (data.subjects || []).forEach(subj => {
        if(filters.className && subj.className !== filters.className) return;
        (subj.sections || []).forEach(section => {
          if(filters.section && section !== filters.section) return;
          const tids = data.teachersFor(subj, section);
          if(!tids || !tids.length) return;
          (data.students || []).forEach(st => {
            if(st.className !== subj.className || st.section !== section) return;
            const a = pct(prev, st.id, subj.name, st.className, section), b = pct(cur, st.id, subj.name, st.className, section);
            if(a === null || b === null) return;
            const change = b - a;
            // the same student's change in every OTHER subject of the class, same two exams
            let sum = 0, n = 0;
            (subjectsOfClass[st.className] || []).forEach(other => {
              if(other === subj.name) return;
              const oa = pct(prev, st.id, other, st.className, section), ob = pct(cur, st.id, other, st.className, section);
              if(oa === null || ob === null) return;
              sum += ob - oa; n++;
            });
            tids.forEach(t => {
              const v = get(t);
              v.ids.add(st.id); v.pairs.add(prev.id + '>' + cur.id);
              v.sumChange += change; v.nChange++;
              if(n > 0){ v.sumRel += change - sum / n; v.nRel++; }
            });
          });
        });
      });
    }
    const out = new Map();
    acc.forEach((v, t) => {
      out.set(t, {
        n: v.ids.size, pairs: v.pairs.size,
        change: v.nChange ? r1(v.sumChange / v.nChange) : null,
        vsOthers: v.nRel ? r1(v.sumRel / v.nRel) : null,
        low: v.ids.size < GROWTH_MIN_STUDENTS,
      });
    });
    return out;
  }

  /* Plain-words reading of the two numbers, used in the Excel column and on screen. */
  function words(g){
    if(!g || g.change === null) return 'Not enough exams yet';
    const lead = g.change > 0 ? 'Students gained ' + g.change + ' marks in 100' : g.change < 0 ? 'Students lost ' + Math.abs(g.change) + ' marks in 100' : 'No change in marks';
    const rel = g.vsOthers === null ? '' : g.vsOthers > 1 ? ', more than in their other subjects' : g.vsOthers < -1 ? ', less than in their other subjects' : ', about the same as in their other subjects';
    return lead + rel + (g.low ? ' (low data: ' + g.n + ' students)' : '');
  }

  window.TeacherGrowthCalc = { compute, words, MIN_STUDENTS: GROWTH_MIN_STUDENTS };

  /* ---- hook into the page: real data -> calculation ---- */
  function liveData(){
    return {
      exams: typeof examDefs !== 'undefined' ? examDefs : [],
      results: typeof examResults !== 'undefined' ? examResults : [],
      subjects: typeof subjectsList !== 'undefined' ? subjectsList.filter(s => s.countable !== false) : [],
      students: (typeof students !== 'undefined' ? students : []).filter(s => typeof isActive === 'function' ? isActive(s) : true),
      teachersFor: (subj, section) => subjectStaffForSection(subj, section),
      maxMarks: (exam, subject, className, section) => {
        const cfg = getExamSubjects(exam, className, section).find(s => s.name === subject);
        return !cfg || cfg.countable === false ? null : (cfg.maxMarks || 100);
      },
    };
  }
  window.teacherGrowthRows = function(filters){ return compute(liveData(), filters || {}); };

  const baseSummary = window.teacherPerformanceSummaryReport;
  if(typeof baseSummary === 'function'){
    window.teacherPerformanceSummaryReport = function(examId, filters){
      const rows = baseSummary(examId, filters);
      let g = new Map();
      try { g = window.teacherGrowthRows(filters); } catch(e){ g = new Map(); }
      // the summary rows carry the teacher's name, not id — map name -> id through the staff list
      const idByName = new Map();
      (typeof staffList !== 'undefined' ? staffList : []).forEach(s => idByName.set(((s.firstName || '') + ' ' + (s.lastName || '')).trim(), s.id));
      return rows.map(r => {
        const id = idByName.get(String(r['Teacher'] || r['Teacher Name'] || r['Name'] || '').trim());
        const x = id ? g.get(id) : null;
        const out = Object.assign({}, r);
        out['Progress (same students, marks in 100)'] = x && x.change !== null ? x.change : '';
        out['Progress vs their other subjects'] = x && x.vsOthers !== null ? x.vsOthers : '';
        out['Progress note'] = words(x);
        return out;
      });
    };
  }

  /* On screen: the same plain-words line, added under each teacher's details. */
  const baseDetail = window.renderTeacherPerfDetail;
  if(typeof baseDetail === 'function'){
    window.renderTeacherPerfDetail = function(t, examId, filters){
      const html = baseDetail(t, examId, filters);
      let g = null;
      try { g = window.teacherGrowthRows(filters).get(t.teacherId); } catch(e){ g = null; }
      const tone = !g || g.change === null || g.low ? 'var(--ink-soft)' : (g.vsOthers !== null && g.vsOthers < -1) ? 'var(--magenta)' : 'var(--teal)';
      const esc = v => (typeof escapeHtml === 'function' ? escapeHtml(String(v)) : String(v));
      return html + `<div style="margin:10px 14px 14px; padding:10px 14px; background:#fff; border:1px solid var(--border); border-left:4px solid ${tone}; border-radius:8px; font-size:0.82rem;">
        <b>Progress of the same students</b>
        <div style="margin-top:4px; color:var(--ink-soft);">${esc(words(g))}</div>
        <div style="margin-top:4px; font-size:0.72rem; color:var(--ink-soft);">Followed from one exam to the next. A hard paper that lowers every subject alike does not count against the teacher.</div>
      </div>`;
    };
  }
})();
