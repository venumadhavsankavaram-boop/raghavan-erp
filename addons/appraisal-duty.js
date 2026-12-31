/* Teacher Appraisal - the "daily duty" factors (pure functions, no database, tested without one).
   Each returns { score: 0-100 | null, n, note, ... , rows } where rows are the records behind the number (so every figure can be opened).
   score null = not enough data yet: the factor is left out and the others are scaled up, so nobody is marked down for it.

   punch     biometric / attendance: share of working days the teacher was in on time (Late days counted from the staff attendance record).
   leaves    leave days beyond the yearly allowance, and days absent without an approved leave. Leave the school treats as protected
             (maternity, bereavement, hospital ...) is shown but never counted.
   homework  homework set by the teacher: marked for most of the class in time, and how many children actually handed it in.
   marks     marks entered and Final-Submitted before the deadline after each exam.
   learning  Learning Support: plans on schedule, planned tests recorded, children improving, parents told. */
import { weekGuide } from './learning-support.js';

const r1 = (n) => Math.round(n * 10) / 10;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const iso = (s) => String(s || '').slice(0, 10);
const DAY = 86400000;
const dayNo = (d) => Math.floor(Date.parse(iso(d) + 'T00:00:00Z') / DAY);
const addDays = (d, n) => new Date(Date.parse(iso(d) + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const cap = (rows, n = 40) => rows.slice(0, n);

/* ---------- punch-in on time ---------- */
/** records: [{date, status, session}] from staff_attendance_records within the appraisal year. */
export function punchPart(records, opts = {}) {
  const min = opts.minDays || 10, days = new Map();
  for (const r of records || []) {
    const d = iso(r.date), st = String(r.status || '').toLowerCase(); if (!d) continue;
    const cur = days.get(d) || { present: false, late: false };
    if (/^(present|late|on duty|onduty)/.test(st)) cur.present = true;
    if (st === 'late') cur.late = true;
    days.set(d, cur);
  }
  const worked = [...days.entries()].filter(([, v]) => v.present).sort((a, b) => a[0].localeCompare(b[0]));
  const late = worked.filter(([, v]) => v.late).map(([d]) => d);
  if (worked.length < min) return { score: null, n: worked.length, onTime: worked.length - late.length, late: late.length, note: `Needs at least ${min} working days recorded (has ${worked.length})`, rows: [] };
  const on = worked.length - late.length;
  return { score: r1(on / worked.length * 100), n: worked.length, onTime: on, late: late.length, note: `${on} of ${worked.length} days in on time; ${late.length} late`, rows: cap(late.slice().reverse()).map((d) => ({ date: d, what: 'Late' })) };
}

/* ---------- leaves ---------- */
/** records: [{date,status,session}] (Leave / Absent days). requests: approved [{from,to,reason}]. */
export function leavesPart(records, requests, opts = {}) {
  const allowance = opts.allowance == null ? 12 : opts.allowance, min = opts.minDays || 10;
  const words = String(opts.exemptWords || '').toLowerCase().split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  const reqFor = (d) => (requests || []).find((q) => iso(q.from) <= d && d <= iso(q.to || q.from));
  const perDay = new Map(), seen = new Set();
  for (const r of records || []) {
    const d = iso(r.date), st = String(r.status || '').toLowerCase(); if (!d) continue; seen.add(d);
    if (st !== 'leave' && st !== 'absent') continue;
    const cur = perDay.get(d) || { leave: 0, absent: 0, sessions: 0 };
    const half = r.session && /morning|afternoon/i.test(r.session) ? 0.5 : 1;
    if (st === 'leave') cur.leave = Math.min(1, cur.leave + half); else cur.absent = Math.min(1, cur.absent + half);
    perDay.set(d, cur);
  }
  const present = [...(records || [])].filter((r) => /^(present|late|on duty|onduty)/i.test(String(r.status || ''))).map((r) => iso(r.date));
  const known = new Set([...seen, ...present]);
  if (known.size < min) return { score: null, n: known.size, note: `Needs at least ${min} days of attendance recorded (has ${known.size})`, rows: [] };
  let leaveDays = 0, exempt = 0, absentDays = 0; const rows = [];
  for (const [d, v] of [...perDay.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    if (v.leave) {
      const q = reqFor(d), protectedLeave = q && words.some((w) => String(q.reason || '').toLowerCase().includes(w));
      if (protectedLeave) { exempt += v.leave; rows.push({ date: d, what: `Leave ${v.leave === 0.5 ? '(half day) ' : ''}— not counted: ${q.reason}` }); }
      else { leaveDays += v.leave; rows.push({ date: d, what: `Leave${v.leave === 0.5 ? ' (half day)' : ''}${q && q.reason ? ': ' + q.reason : ''}` }); }
    }
    if (v.absent) { absentDays += v.absent; rows.push({ date: d, what: `Absent without approved leave${v.absent === 0.5 ? ' (half day)' : ''}` }); }
  }
  const excess = Math.max(0, leaveDays - allowance);
  const score = clamp(100 - 8 * excess - 15 * absentDays, 0, 100);
  return { score: r1(score), n: known.size, leaveDays, exempt, absentDays, allowance, excess,
    note: `${leaveDays} leave day${leaveDays === 1 ? '' : 's'} (allowance ${allowance})${exempt ? `, ${exempt} protected` : ''}, ${absentDays} absent without leave`, rows: cap(rows) };
}

/* ---------- homework ---------- */
/** items: [{id,title,className,section,dueDate,strength,marked:[{at,status}] }]. */
export function homeworkPart(items, today, opts = {}) {
  const markDays = opts.markDays == null ? 2 : opts.markDays, min = opts.minItems || 5, need = 0.8;
  const due = (items || []).filter((h) => iso(h.dueDate) && dayNo(addDays(h.dueDate, markDays)) < dayNo(today));
  if (due.length < min) return { score: null, n: due.length, note: `Needs at least ${min} homework items past their marking date (has ${due.length})`, rows: [] };
  let good = 0, sumDone = 0, markedStudents = 0; const rows = [];
  for (const h of due) {
    const strength = Math.max(1, Number(h.strength) || 1), m = (h.marked || []).filter((x) => x.status);
    const times = m.map((x) => String(x.at || '')).filter(Boolean).sort();
    const needed = Math.ceil(need * strength);
    const reached = m.length >= needed ? (times.length >= needed ? times[needed - 1] : '') : null;
    const lastOk = iso(addDays(h.dueDate, markDays));
    const ok = reached !== null && (reached === '' ? false : iso(reached) <= lastOk);
    if (ok) good++;
    m.forEach((x) => { markedStudents++; sumDone += x.status === 'done' ? 1 : x.status === 'partly' ? 0.5 : 0; });
    rows.push({ date: iso(h.dueDate), what: `${h.className || ''}${h.section ? ' ' + h.section : ''} ${h.title || 'Homework'}: ${m.length} of ${strength} marked — ${ok ? 'marked in time' : reached === null ? 'not marked' : 'marked late'}` });
  }
  const marking = good / due.length * 100, submit = markedStudents ? sumDone / markedStudents * 100 : null;
  const score = submit === null ? marking : 0.7 * marking + 0.3 * submit;
  return { score: r1(score), n: due.length, marking: r1(marking), submit: submit === null ? null : r1(submit), note: `${good} of ${due.length} homework items marked in time; children handed in ${submit === null ? '—' : Math.round(submit) + '%'}`, rows: cap(rows.sort((a, b) => b.date.localeCompare(a.date))) };
}

/* ---------- marks entered on time ---------- */
/** items: [{examName, className, section, subject, due (date), finalizedAt|null}], today. */
export function marksPart(items, today, opts = {}) {
  const min = opts.minItems || 3;
  const past = (items || []).filter((i) => iso(i.due) && dayNo(i.due) < dayNo(today));
  if (past.length < min) return { score: null, n: past.length, note: `Needs at least ${min} exam subjects past their deadline (has ${past.length})`, rows: [] };
  let on = 0, late = 0, missed = 0; const rows = [];
  for (const i of past) {
    const f = i.finalizedAt ? iso(i.finalizedAt) : '';
    const st = !f ? 'missed' : f <= iso(i.due) ? 'on' : 'late';
    if (st === 'on') on++; else if (st === 'late') late++; else missed++;
    rows.push({ date: iso(i.due), what: `${i.examName} · ${i.className} ${i.section} ${i.subject}: ${st === 'on' ? 'submitted in time' : st === 'late' ? 'submitted late (' + f + ')' : 'not submitted'}` });
  }
  return { score: r1((on + 0.5 * late) / past.length * 100), n: past.length, on, late, missed, note: `${on} in time, ${late} late, ${missed} not submitted (of ${past.length})`, rows: cap(rows.sort((a, b) => b.date.localeCompare(a.date))) };
}

/* ---------- Learning Support ---------- */
/** cases: [{status, tier, subject, skill, startDate, reviewOn, baselineLevel, targetLevel, className, name, parentTold, closeReason, checkins:[{date}], tests:[...]}] */
export function learningPart(cases, today, opts = {}) {
  const tellDays = opts.parentTellDays || 7, list = cases || [];
  if (!list.length) return { score: null, n: 0, note: 'No Learning Support plans run by this teacher', rows: [] };
  const rows = []; let paceOk = 0, paceN = 0, testDue = 0, testDone = 0, told = 0, tellN = 0;
  const active = list.filter((c) => c.status === 'active');
  for (const c of active) {
    const g = weekGuide({ startDate: c.startDate, reviewOn: c.reviewOn, tier: c.tier, subject: c.subject, skill: c.skill, baselineLevel: c.baselineLevel, targetLevel: c.targetLevel, className: c.className }, c.checkins || [], today, c.tests || []);
    if (!g || g.state === 'before' || (g.weekNo < 2 && g.state !== 'retest')) continue;   // judge a plan only after its first week
    paceN++; if (g.state !== 'behind') paceOk++;
    const dueTests = (g.tests || []).filter((t) => t.week < g.weekNo || g.state === 'retest');
    testDue += dueTests.length; testDone += dueTests.filter((t) => t.done).length;
    if (g.state === 'behind') rows.push({ date: iso(c.startDate), what: `${c.name}: ${c.subject}${c.skill ? ' ' + c.skill : ''} — behind by ${g.behind} session${g.behind === 1 ? '' : 's'}` });
    if (g.testsMissed) rows.push({ date: iso(c.startDate), what: `${c.name}: ${g.testsMissed} planned test${g.testsMissed === 1 ? '' : 's'} not done` });
  }
  for (const c of list.filter((x) => ['active', 'paused', 'exited'].includes(x.status))) {
    if (c.startDate && dayNo(today) - dayNo(c.startDate) >= tellDays) { tellN++; if (c.parentTold) told++; else rows.push({ date: iso(c.startDate), what: `${c.name}: parents not told` }); }
  }
  const fin = list.filter((c) => c.status === 'exited' || (c.status === 'closed' && !/left the school|moved to another|not an issue|declined/i.test(c.closeReason || '')));
  const improved = fin.filter((c) => c.status === 'exited').length;
  const parts = [];
  if (paceN) parts.push([35, paceOk / paceN * 100, `${paceOk} of ${paceN} running plans on schedule`]);
  if (testDue) parts.push([25, testDone / testDue * 100, `${testDone} of ${testDue} planned tests recorded`]);
  if (fin.length >= 3) parts.push([30, improved / fin.length * 100, `${improved} of ${fin.length} finished plans reached the target`]);
  if (tellN) parts.push([10, told / tellN * 100, `${told} of ${tellN} families told`]);
  if (!parts.length) return { score: null, n: list.length, note: 'Plans have only just started', rows: cap(rows) };
  const w = parts.reduce((a, p) => a + p[0], 0), score = parts.reduce((a, p) => a + p[0] * p[1], 0) / w;
  return { score: r1(score), n: list.length, note: parts.map((p) => p[2]).join('; '), rows: cap(rows) };
}

/* ---------- supervisor's monthly rating (PET, librarian, drivers, clerks, office assistants ...) ---------- */
export const RATING_ITEMS = [
  { key: 'punctual', label: 'Punctuality and reliability' },
  { key: 'work', label: 'Quality and completion of work' },
  { key: 'conduct', label: 'Conduct and cooperation' },
  { key: 'initiative', label: 'Initiative and responsibility' },
];
const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
/** One rating per person per month, written once by a supervisor. Items are 1 (Needs improvement) to 4 (Excellent). */
export function validateRating(b, nowMonth) {
  const o = b && typeof b === 'object' ? b : {};
  const month = String(o.month || '');
  if (!isMonth(month)) return { error: 'Choose the month.' };
  if (nowMonth && month > nowMonth) return { error: 'A rating cannot be for a month that has not started.' };
  const ratings = {};
  for (const it of RATING_ITEMS) {
    const n = Number(o.ratings && o.ratings[it.key]);
    if (!Number.isInteger(n) || n < 1 || n > 4) return { error: `Rate "${it.label}" from 1 to 4.` };
    ratings[it.key] = n;
  }
  const note = String(o.note || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const low = Object.values(ratings).some((n) => n === 1);
  if (low && note.length < 5) return { error: 'Write a short note when any item is rated 1.' };
  return { ok: { staffId: String(o.staffId || '').slice(0, 191), month, ratings, note } };
}
/** rows: [{month, ratings, note, by}] within the appraisal year. Score = average of the monthly averages, scaled 1-4 -> 0-100. */
export function ratingPart(rows, opts = {}) {
  const list = (rows || []).filter((r) => r && r.ratings && isMonth(r.month));
  if (list.length < (opts.minMonths || 1)) return { score: null, n: list.length, note: 'No monthly rating yet', rows: [] };
  const avgOf = (r) => { const v = RATING_ITEMS.map((i) => Number(r.ratings[i.key])).filter((n) => n >= 1 && n <= 4); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const avgs = list.map((r) => ({ r, a: avgOf(r) })).filter((x) => x.a !== null);
  if (!avgs.length) return { score: null, n: 0, note: 'No monthly rating yet', rows: [] };
  const mean = avgs.reduce((a, x) => a + x.a, 0) / avgs.length;
  return {
    score: r1(clamp((mean - 1) / 3 * 100, 0, 100)), n: avgs.length, avg: Math.round(mean * 100) / 100,
    note: `${avgs.length} monthly rating${avgs.length > 1 ? 's' : ''}, average ${Math.round(mean * 10) / 10} of 4`,
    rows: cap(avgs.sort((x, y) => y.r.month.localeCompare(x.r.month)).map((x) => ({ date: x.r.month, what: `${Math.round(x.a * 10) / 10} of 4${x.r.note ? ' - ' + x.r.note : ''}` }))),
  };
}

// deploy-sync 2026-12-31
