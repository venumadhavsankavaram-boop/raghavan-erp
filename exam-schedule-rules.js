// Exam schedule publishing: pure rules (no database), so they can be tested on their own.
// An exam's schedule is either 'draft' (only the office/teachers see it) or 'published' (students and parents see it too).
// Exams that existed before this was added have no status stored and count as published.

export function scheduleStatusOf(row) {
  const s = row && (row.schedule_status || row.scheduleStatus);
  return s === 'draft' ? 'draft' : 'published';
}

// Only the Admin or Principal may publish a schedule, take it back to draft, or change its status.
export function mayChangeScheduleStatus(role) {
  return role === 'Admin' || role === 'Principal';
}

function parseKey(key) {
  const sep = String(key).indexOf('||');
  return sep === -1 ? { className: String(key), section: '' } : { className: key.slice(0, sep), section: key.slice(sep + 2) };
}

// One short signature per class-section: only the papers that have a date count.
export function scheduleSigMap(classSubjects) {
  const out = {};
  const cs = classSubjects || {};
  for (const key of Object.keys(cs)) {
    const dated = (Array.isArray(cs[key]) ? cs[key] : []).filter(x => x && x.date);
    if (!dated.length) continue;
    out[key] = dated.map(x => [x.name || '', x.date || '', x.startTime || '', x.endTime || ''].join('~')).sort().join('|');
  }
  return out;
}

// Class-sections whose dated papers are new or different from what was last announced.
// A class-section that lost all its dates is ignored (nothing to announce).
export function changedScheduleKeys(oldSigs, newSigs) {
  const o = oldSigs || {}, n = newSigs || {};
  return Object.keys(n).filter(k => o[k] !== n[k]);
}

// Which teacher logins should hear about a class-section's schedule.
// scopes: [{ userId, classTeacherOf:{className,section}|null, subjectSections:[{subject,className,section}] }]
// Returns { userId -> { classTeacher: bool, subjects: [names] } } for those who are the class teacher or teach one of the dated subjects.
export function teachersForKey(key, datedSubjectNames, scopes) {
  const { className, section } = parseKey(key);
  const names = new Set(datedSubjectNames || []);
  const out = {};
  for (const sc of scopes || []) {
    if (!sc || !sc.userId) continue;
    const ct = !!(sc.classTeacherOf && sc.classTeacherOf.className === className && (!section || sc.classTeacherOf.section === section));
    const subs = [...new Set((sc.subjectSections || [])
      .filter(x => x.className === className && (!section || x.section === section) && names.has(x.subject))
      .map(x => x.subject))];
    if (ct || subs.length) out[sc.userId] = { classTeacher: ct, subjects: subs };
  }
  return out;
}

export function scheduleAlertText(exam, kind) {
  const when = exam.startDate ? (exam.endDate && exam.endDate !== exam.startDate ? `${exam.startDate} to ${exam.endDate}` : exam.startDate) : '';
  const tail = when ? ` — ${when}` : '';
  return kind === 'updated'
    ? { title: 'Exam schedule updated', body: `${exam.name}${tail}. Some dates or times changed — please check the schedule.` }
    : { title: 'Exam schedule published', body: `${exam.name}${tail}. Check the exam schedule for details.` };
}
