/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Teacher Appraisal - the score (add-on). Pure functions, no screen, no data access (tested without a browser).

   A teacher's profile has four parts, each worked out to 0-100:
     results  - how far the students' marks are above/below the same subject elsewhere in the school, and how much the SAME
                students progressed (see 13d-teacher-growth.js). Progress counts as much as the marks.
     visits   - the average of the principal's / second observer's class visit forms (1-4 -> 0-100).
     survey   - the students' feedback (1-4 -> 0-100), only once enough students have answered.
     record   - own attendance, syllabus completed, and training hours against the school's yearly target.
   The school sets how much each part weighs. A part with no data yet is left out and the others are scaled up, so a
   teacher is never marked down for something nobody has measured. The profile always says how many of the four parts
   it rests on. The label is a coaching band, never a pass/fail.
   ========================================================================== */
(function(){
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const r1 = n => Math.round(n * 10) / 10;
  const num = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);

  /* 1-4 average -> 0-100 */
  const fromFour = avg => avg === null || avg === undefined ? null : r1(clamp((Number(avg) - 1) / 3 * 100, 0, 100));

  /* row = a Teacher Performance dashboard row ({avgPct, delta, lowData, totalStudents}); growth = TeacherGrowthCalc entry */
  function resultsPart(row, growth){
    if(!row || num(row.avgPct) === null) return { score: null, note: 'No marks recorded yet' };
    const attain = clamp(50 + (num(row.delta) || 0) * 2.5, 0, 100);        // +/-20 points against the subject's school average spans 0-100
    const rel = growth && !growth.low ? num(growth.vsOthers) : null;
    const chg = growth && !growth.low ? num(growth.change) : null;
    const progress = rel !== null ? clamp(50 + rel * 5, 0, 100) : chg !== null ? clamp(50 + chg * 3, 0, 100) : null;   // +/-10 points spans 0-100
    const score = progress === null ? attain : (attain + progress) / 2;
    return {
      score: r1(score), attainment: r1(attain), progress: progress === null ? null : r1(progress),
      low: !!row.lowData,
      note: progress === null ? 'Marks only (progress needs two exams with at least 15 students followed)' : 'Marks and progress of the same students, half each',
    };
  }

  /* rec = { attendancePct, syllabusPct } from the dashboard row; hours = verified training hours; target = hours per year */
  function recordPart(rec, hours, target, opts){
    const parts = [];
    if(!(opts && opts.noAttendance) && rec && num(rec.attendancePct) !== null) parts.push(['Own attendance', clamp(num(rec.attendancePct), 0, 100)]);
    if(rec && num(rec.syllabusPct) !== null) parts.push(['Syllabus completed', clamp(num(rec.syllabusPct), 0, 100)]);
    if(num(hours) !== null && num(target) > 0 && (hours > 0 || parts.length)) parts.push(['Training hours', clamp(hours / target * 100, 0, 100)]);
    if(!parts.length) return { score: null, parts: [], note: 'Nothing recorded yet' };
    return { score: r1(parts.reduce((a, p) => a + p[1], 0) / parts.length), parts: parts.map(p => ({ label: p[0], value: r1(p[1]) })), note: 'Average of ' + parts.map(p => p[0].toLowerCase()).join(', ') };
  }


  /* ---------- staff groups: teaching / specialist (PET, librarian...) / support (drivers, clerks...) / excluded (Principal, if the school wants) ---------- */
  const GROUPS = ['teaching', 'specialist', 'support', 'excluded'];
  const GROUP_WORDS = {
    owner: ['principal', 'head master', 'headmaster', 'head mistress', 'headmistress', 'director', 'correspondent', 'chairman', 'chairperson', 'owner', 'secretary', 'manager'],
    specialist: ['pet', 'p.e.t', 'physical', 'sports', 'librarian', 'library', 'art teacher', 'drawing', 'music', 'dance', 'yoga', 'craft', 'counsellor', 'counselor'],
    support: ['driver', 'clerk', 'office', 'assistant', 'attender', 'attendant', 'peon', 'accountant', 'cashier', 'cook', 'watchman', 'security', 'helper', 'ayah', 'aya', 'sweeper', 'cleaner', 'gardener', 'conductor', 'lab', 'receptionist', 'typist', 'warden'],
  };
  const hasWord = (d, list) => list.some(w => (w.length <= 3 ? new RegExp('(^|[^a-z])' + w.replace('.', '\\.') + '([^a-z]|$)') : new RegExp(w.replace('.', '\\.'))).test(d));
  /* A word like "teacher" always wins for the ordinary teacher, except "art teacher", "music teacher", "PET" and similar specialists. */
  function autoGroup(designation){
    const d = String(designation || '').toLowerCase().trim();
    if(hasWord(d, GROUP_WORDS.owner) && !/vice|assistant manager/.test(d) && !/teach/.test(d)) return 'owner';
    if(hasWord(d, GROUP_WORDS.specialist)) return 'specialist';
    if(/teach|lecturer|tutor|faculty/.test(d)) return 'teaching';
    if(hasWord(d, GROUP_WORDS.support)) return 'support';
    return 'teaching';
  }
  /** override = the Admin's pick for this person ('teaching'|'specialist'|'support'|'excluded'); set.excludePrincipal hides the Principal/owner. */
  function groupOf(designation, override, set){
    if(GROUPS.indexOf(override) >= 0) return override;
    const g = autoGroup(designation);
    if(g === 'owner') return (set && set.excludePrincipal === false) ? 'teaching' : 'excluded';
    return g;
  }

  const LABELS = { results: 'Students\' performance', learning: 'Learning Support', visits: 'Class visits', survey: 'Student feedback', homework: 'Homework marking and submission', punch: 'Punch-in on time', marks: 'Marks entered on time', leaves: 'Leaves', rating: 'Supervisor\'s monthly rating', record: 'Syllabus and training', spoken: 'Spoken English' };
  const ORDER = ['results', 'visits', 'learning', 'survey', 'homework', 'punch', 'marks', 'leaves', 'rating', 'record', 'spoken'];

  /* parts = { results:{score}, visits:{score}, survey:{score}, record:{score} }; weights = {results,visits,survey,record}; on = switches.
     extra (optional) = { score, weight, label }: the Spoken English part. It is ADD-ONLY: it joins the score only when it raises it,
     so it can never lower a teacher's score, and teachers who skip Spoken English (no extra) are not affected at all. */
  function composite(parts, weights, on, extra){
    on = on || {};
    const used = [], left = [];
    ORDER.forEach(k => {
      const p = parts[k], w = num(weights && weights[k]) || 0;
      if(num(weights && weights[k]) === null && !(p && num(p.score) !== null)) return;   // a factor this school has no weight for is not listed at all
      const enabled = k === 'results' || on[k] !== false;
      if(!enabled) return;
      if(p && num(p.score) !== null && w > 0) used.push({ key: k, label: LABELS[k], score: p.score, weight: w });
      else left.push({ key: k, label: LABELS[k] });
    });
    const total = used.reduce((a, u) => a + u.weight, 0);
    if(!used.length || !total) return { score: null, band: null, used: [], left, of: left.length + used.length, basis: 'Nothing has been measured yet' };
    let score = r1(used.reduce((a, u) => a + u.score * u.weight, 0) / total);
    const raw = used.reduce((a, u) => a + u.score * u.weight, 0) / total;
    let all = total, extraNote = '';
    const ex = extra && num(extra.score) !== null && num(extra.weight) > 0 ? extra : null;
    if(ex){
      const blended = (raw * total + num(ex.score) * num(ex.weight)) / (total + num(ex.weight));
      if(blended > raw){ used.push({ key: 'spoken', label: ex.label || 'Spoken English', score: num(ex.score), weight: num(ex.weight), addOnly: true }); all = total + num(ex.weight); score = r1(blended); }
      else extraNote = (ex.label || 'Spoken English') + ' is counted only when it raises the score, so it is not added now';
    }
    used.forEach(u => { u.share = r1(u.weight / all * 100); });
    const main = used.filter(u => !u.addOnly).length;
    return { score, band: band(score), used, left, of: main + left.length, extraNote,
      basis: 'Based on ' + main + ' of ' + (main + left.length) + ' measures' + (used.length > main ? ' + ' + (ex.label || 'Spoken English') + ' (adds only)' : '') };
  }
  function band(s){
    if(s === null || s === undefined) return null;
    return s >= 80 ? { key: 'strong', label: 'Strong', tone: '#188f86' } : s >= 65 ? { key: 'good', label: 'Good', tone: '#2f6fed' }
      : s >= 50 ? { key: 'developing', label: 'Developing', tone: '#b8860b' } : { key: 'support', label: 'Needs support', tone: '#d11073' };
  }
  /* Ranked list: only people with a score, highest first; a teacher with fewer than two measures is listed but not numbered. */
  function rank(list){
    const scored = list.filter(x => x.composite && x.composite.score !== null).sort((a, b) => b.composite.score - a.composite.score);
    let n = 0;
    return scored.map(x => ({ item: x, no: x.composite.used.filter(u => !(u && u.addOnly)).length >= 2 ? ++n : null }));
  }

  window.AppraisalCalc = { GROUPS, autoGroup, groupOf, fromFour, resultsPart, recordPart, composite, band, rank, LABELS, ORDER };
})();

// deploy-sync 2026-12-31
