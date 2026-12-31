import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../addons/learning-support-v2.js';

const TODAY = '2026-12-30';
const S = L.DEFAULT_SETTINGS;

test('permissions: Teacher can view/create/edit, never approve; Principal all; Admin all; saved choice wins', () => {
  assert.equal(L.can('Admin', null, 'approve'), true);
  assert.equal(L.can('Principal', null, 'approve'), true);
  assert.equal(L.can('Teacher', null, 'view'), true);
  assert.equal(L.can('Teacher', null, 'approve'), false);
  assert.equal(L.can('Teacher', { learn_support: { approve: true } }, 'approve'), false, 'approve is never handed to a Teacher');
  assert.equal(L.can('Teacher', { learn_support: { create: false } }, 'create'), false);
  assert.equal(L.can('Accountant', null, 'view'), false);
  assert.equal(L.can('Office Assistant', { learn_support: { view: true } }, 'view'), true);
});

test('settings are clamped and the add-on is OFF by default', () => {
  assert.equal(L.DEFAULT_SETTINGS.enabled, false);
  const n = L.normalizeSettings({ passPct: 5, weakPct: 10, followUpDays: 30, escalateDays: 10, attLow: 60, attVeryLow: 80, enabled: 'true' });
  assert.equal(n.enabled, true);
  assert.equal(n.passPct, 20);
  assert.ok(n.weakPct > n.passPct);
  assert.ok(n.escalateDays > n.followUpDays);
  assert.ok(n.attVeryLow < n.attLow);
});

test('class bands and expectations', () => {
  assert.equal(L.bandOf('Class 1'), 'foundation');
  assert.equal(L.bandOf('UKG'), 'foundation');
  assert.equal(L.bandOf('3'), 'foundation');
  assert.equal(L.bandOf('Class 5'), 'bridge');
  assert.equal(L.bandOf('Class 8'), 'middle');
  assert.equal(L.bandOf('Class 10'), 'senior');
  assert.equal(L.bandOf('Something'), 'middle');
  assert.ok(L.EXPECTED_LEVEL.foundation < L.EXPECTED_LEVEL.senior);
});

test('subject names map to the focus subjects', () => {
  const m = { English: 'English', 'English Lang': 'English', Mathematics: 'Maths', Maths: 'Maths', 'Physical Science': 'Science', Biology: 'Science', EVS: 'Science', Telugu: 'Telugu', Hindi: 'Hindi', 'Social Studies': 'Social', Drawing: '' };
  for (const [k, v] of Object.entries(m)) assert.equal(L.focusSubjectOf(k), v, k);
});

test('every tracked subject + skill has a 5-level guide and activities for levels 1-4', () => {
  for (const f of L.FOCUS) for (const sk of f.skills) {
    const k = L.focusKey(f.subject, sk);
    assert.equal((L.LEVEL_GUIDE[k] || []).length, 5, 'guide ' + k);
    for (const lv of [1, 2, 3, 4]) assert.ok(L.suggestActivities(f.subject, sk, lv).length >= 3, `activities ${k} L${lv}`);
    assert.equal(L.validFocus(f.subject, sk), true);
  }
  assert.equal(L.validFocus('English', ''), false, 'English needs a skill');
  assert.equal(L.validFocus('Maths', 'Reading'), false);
  assert.equal(L.validFocus('Art', ''), false);
});

test('level write rules', () => {
  assert.ok(L.checkLevelWrite({ studentId: 's', subject: 'Maths', level: 2 }, TODAY).v);
  assert.match(L.checkLevelWrite({ studentId: 's', subject: 'Maths', level: 6 }, TODAY).error, /1 to 5/);
  assert.match(L.checkLevelWrite({ studentId: 's', subject: 'English', level: 2 }, TODAY).error, /skill/);
  assert.match(L.checkLevelWrite({ studentId: 's', subject: 'Maths', level: 2, assessedOn: '2027-01-02' }, TODAY).error, /future/);
  assert.match(L.checkLevelWrite({ studentId: 's', subject: 'Maths', level: 2, assessedOn: '2026-10-01' }, TODAY).error, /45 days/);
  assert.match(L.checkLevelWrite({ subject: 'Maths', level: 2 }, TODAY).error, /child/);
});

/* ---- watch list ---- */
const exam = (id, name, start, cls = 'Class 6', sec = 'A', subs = [['Maths', 100], ['English', 100], ['Telugu', 50]]) => ({ id, name, startDate: start, classSubjects: { [cls + '||' + sec]: subs.map(([n, m]) => ({ name: n, maxMarks: m })) } });
const stu = (id, name, cls = 'Class 6') => ({ id, name, className: cls, section: 'A', rollNo: '1' });
const days = (n, status) => Array.from({ length: n }, (_, i) => ({ studentId: 'a', date: L.addDays(TODAY, -i - 1), status }));

test('a child failing Maths shows on the watch list with the reason', () => {
  const w = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha'), stu('b', 'Bala')], exams: [exam('e1', 'Quarterly', '2026-09-20')],
    results: [{ examId: 'e1', studentId: 'a', subject: 'Maths', marks: 20 }, { examId: 'e1', studentId: 'b', subject: 'Maths', marks: 80 }] });
  assert.equal(w.length, 1);
  assert.equal(w[0].studentId, 'a');
  assert.equal(w[0].reasons[0].code, 'FAIL');
  assert.deepEqual(w[0].focus, ['Maths']);
  assert.equal(w[0].suggestedTier, 2);
});

test('absent exam rows and subjects we do not track are ignored; a lone weak subject is not enough', () => {
  const w = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha')], exams: [exam('e1', 'Q', '2026-09-20', 'Class 6', 'A', [['Maths', 100], ['Drawing', 100]])],
    results: [{ examId: 'e1', studentId: 'a', subject: 'Maths', marks: 0, absent: true }, { examId: 'e1', studentId: 'a', subject: 'Drawing', marks: 5 }, { examId: 'e1', studentId: 'a', subject: 'Maths', marks: 45 }] });
  assert.equal(w.length, 0, 'weak (1 point) is below the 3-point line');
});

test('a fall in marks plus weak result joins the list; high severity for two failures', () => {
  const ex = [exam('e1', 'Half-yearly', '2026-12-05'), exam('e0', 'Quarterly', '2026-09-20')];
  const w = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha')], exams: ex,
    results: [{ examId: 'e0', studentId: 'a', subject: 'Maths', marks: 70 }, { examId: 'e1', studentId: 'a', subject: 'Maths', marks: 45 }] });
  assert.equal(w.length, 1);
  assert.ok(w[0].reasons.some((r) => r.code === 'DROP'));
  const hi = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha')], exams: [exam('e1', 'Q', '2026-12-05')],
    results: [{ examId: 'e1', studentId: 'a', subject: 'Maths', marks: 10 }, { examId: 'e1', studentId: 'a', subject: 'English', marks: 12 }] });
  assert.equal(hi[0].severity, 'high');
  assert.equal(hi[0].suggestedTier, 3);
});

test('attendance needs at least 10 recorded days; very low attendance counts more', () => {
  const few = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'A')], attendance: days(6, 'Absent') });
  assert.equal(few.length, 0);
  const low = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'A')], attendance: days(14, 'Absent') });
  assert.equal(low.length, 1);
  assert.equal(low[0].reasons[0].code, 'ATT');
  assert.ok(low[0].hints.some((h) => /family/.test(h)), 'attendance-only children get the "speak to the family" hint');
  const leave = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'A')], attendance: days(14, 'Leave') });
  assert.equal(leave.length, 0, 'approved leave is not counted against the child');
});

test('homework: repeated not-done joins the list only with enough evidence', () => {
  const hw = (n, st) => Array.from({ length: n }, (_, i) => ({ studentId: 'a', date: L.addDays(TODAY, -i - 1), status: st }));
  assert.equal(L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'A')], hw: hw(4, 'not_done') }).length, 0, 'under 6 marked homework: not enough evidence');
  const w = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'A')], hw: hw(8, 'not_done'), attendance: days(14, 'Absent') });
  assert.ok(w[0].reasons.some((r) => r.code === 'HW'));
});

test('skill level below the class expectation is a strong reason; newest level wins', () => {
  const lv = [{ studentId: 'a', subject: 'English', skill: 'Reading', level: 1, assessedOn: '2026-11-01' }];
  const w = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha', 'Class 2')], levels: lv });
  assert.equal(w.length, 1);
  assert.equal(w[0].reasons[0].code, 'LEVEL');
  assert.match(w[0].reasons[0].detail, /Level 1 of 5 \(expected 3/);
  const fixed = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha', 'Class 2')], levels: lv.concat([{ studentId: 'a', subject: 'English', skill: 'Reading', level: 3, assessedOn: '2026-12-20' }]) });
  assert.equal(fixed.length, 0, 'a newer, better level check clears the reason');
  const sameLevelOlder = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha', 'Class 9')], levels: [{ studentId: 'a', subject: 'Maths', skill: '', level: 4, assessedOn: '2026-12-01' }] });
  assert.equal(sameLevelOlder.length, 0, 'level 4 is 1 below senior expectation = 2 points, under the line alone');
});

test('lower-class Science weakness hints at reading', () => {
  const w = L.buildWatch({ today: TODAY, settings: S, students: [stu('a', 'Asha', 'Class 4')], exams: [exam('e1', 'Q', '2026-12-05', 'Class 4', 'A', [['Science', 50]])],
    results: [{ examId: 'e1', studentId: 'a', subject: 'Science', marks: 8 }] });
  assert.ok(w[0].hints.some((h) => /reading/i.test(h)));
});

test('a dismissed child (per subject or all) leaves the list until the date passes', () => {
  const base = { today: TODAY, settings: S, students: [stu('a', 'Asha')], exams: [exam('e1', 'Q', '2026-12-05')], results: [{ examId: 'e1', studentId: 'a', subject: 'Maths', marks: 10 }] };
  assert.equal(L.buildWatch(base).length, 1);
  assert.equal(L.buildWatch({ ...base, dismissed: [{ studentId: 'a', subject: 'Maths', until: '2027-01-15' }] }).length, 0);
  assert.equal(L.buildWatch({ ...base, dismissed: [{ studentId: 'a', subject: '*', until: '2027-01-15' }] }).length, 0);
  assert.equal(L.buildWatch({ ...base, dismissed: [{ studentId: 'a', subject: 'Maths', until: '2026-12-01' }] }).length, 1, 'expired dismissal does not hide the child');
  assert.equal(L.buildWatch({ ...base, cases: [{ studentId: 'a', status: 'active' }] })[0].hasCase, true);
});

/* ---- plans ---- */
const good = { studentId: 's1', subject: 'English', skill: 'Reading', tier: 2, goal: 'Reads 5 simple sentences', plan: 'Group reading three times a week', baselineLevel: 2, targetLevel: 3 };
test('plan write rules', () => {
  const ok = L.checkCaseWrite(good, { today: TODAY });
  assert.ok(ok.v);
  assert.equal(ok.v.reviewOn, L.addDays(TODAY, 42), 'default re-test date = 6 weeks');
  assert.match(L.checkCaseWrite({ ...good, goal: 'x' }, { today: TODAY }).error, /goal/i);
  assert.match(L.checkCaseWrite({ ...good, plan: '' }, { today: TODAY }).error, /each week/);
  assert.match(L.checkCaseWrite({ ...good, tier: 1 }, { today: TODAY }).error, /tier/i);
  assert.match(L.checkCaseWrite({ ...good, targetLevel: 2 }, { today: TODAY }).error, /higher/);
  assert.match(L.checkCaseWrite({ ...good, reviewOn: TODAY }, { today: TODAY }).error, /after the start/);
  assert.match(L.checkCaseWrite({ ...good, reviewOn: '2027-12-01' }, { today: TODAY }).error, /too far/);
  assert.match(L.checkCaseWrite({ ...good, subject: 'English', skill: '' }, { today: TODAY }).error, /skill/);
});

/* ---- follow-up ---- */
const ci = (date, present, progress) => ({ date, present, progress });
test('follow-up: overdue, escalation to the Principal, stalled and tier-3 suggestion', () => {
  const c = { status: 'active', tier: 2, startDate: '2026-12-01', reviewOn: '2027-01-12' };
  let f = L.followUpState(c, [ci('2026-12-28', 1, 'better')], TODAY, S);
  assert.equal(f.escalate, '');
  f = L.followUpState(c, [ci('2026-12-18', 1, 'better')], TODAY, S);   // 12 days quiet
  assert.equal(f.escalate, 'teacher'); assert.equal(f.overdueBy, 5);
  f = L.followUpState(c, [], TODAY, S);                                  // no notes since 1 Dec = 29 days
  assert.equal(f.escalate, 'principal');
  f = L.followUpState(c, [ci('2026-12-28', 1, 'same'), ci('2026-12-24', 1, 'worse'), ci('2026-12-21', 1, 'same')], TODAY, S);
  assert.equal(f.stalled, true); assert.equal(f.suggestTier3, true);
  f = L.followUpState(c, [ci('2026-12-28', 1, 'better'), ci('2026-12-26', 1, 'better'), ci('2026-12-24', 0, '')], TODAY, S);
  assert.equal(f.streakBetter, 2); assert.equal(f.attendPct, 67);
  f = L.followUpState({ ...c, reviewOn: '2026-12-29' }, [ci('2026-12-28', 1, 'better')], TODAY, S);
  assert.equal(f.reviewDue, true);
  f = L.followUpState({ ...c, status: 'paused' }, [], TODAY, S);
  assert.equal(f.escalate, '', 'paused plans are never chased');
});

/* ---- exit on evidence only ---- */
test('exit needs sessions, attendance and a re-test that reaches the target', () => {
  const c = { subject: 'English', skill: 'Reading', startDate: '2026-11-01', baselineLevel: 2, targetLevel: 3 };
  const sess = (n, present = 1) => Array.from({ length: n }, (_, i) => ci(L.addDays('2026-11-02', i), present, 'better'));
  const lv = (level, on) => [{ subject: 'English', skill: 'Reading', level, assessedOn: on }];
  let r = L.exitCheck(c, sess(3), lv(3, '2026-12-20'), S, 'Class 2');
  assert.equal(r.ok, false); assert.match(r.problems[0], /at least 6/);
  r = L.exitCheck(c, sess(8, 1).map((x, i) => ({ ...x, present: i < 3 ? 1 : 0 })), lv(3, '2026-12-20'), S, 'Class 2');
  assert.equal(r.ok, false); assert.match(r.problems.join(' '), /attended only 3 of 8/);
  r = L.exitCheck(c, sess(8), [], S, 'Class 2');
  assert.match(r.problems.join(' '), /re-test/i);
  r = L.exitCheck(c, sess(8), lv(3, '2026-10-20'), S, 'Class 2');
  assert.match(r.problems.join(' '), /re-test/i, 'a level recorded BEFORE the plan started is not a re-test');
  r = L.exitCheck(c, sess(8), lv(2, '2026-12-20'), S, 'Class 2');
  assert.match(r.problems.join(' '), /Level 2; the target is Level 3/);
  r = L.exitCheck(c, sess(8), lv(3, '2026-12-20'), S, 'Class 2');
  assert.equal(r.ok, true); assert.equal(r.retest, 3);
  r = L.exitCheck({ ...c, targetLevel: null, baselineLevel: 1 }, sess(8), lv(3, '2026-12-20'), S, 'Class 2');
  assert.equal(r.target, 3, 'no explicit target: expected for the band, or baseline + 2');
});

/* ---- session roll call ---- */
test('group session rules', () => {
  const ids = new Set(['c1', 'c2']);
  const ok = L.checkSessionWrite({ date: '2026-12-29', rows: [{ caseId: 'c1', present: true, progress: 'better' }, { caseId: 'c2', present: false }] }, ids, TODAY);
  assert.ok(ok.v); assert.equal(ok.v.rows[1].progress, '');
  assert.match(L.checkSessionWrite({ rows: [{ caseId: 'c1', present: true }] }, ids, TODAY).error, /Better/);
  assert.match(L.checkSessionWrite({ rows: [{ caseId: 'zz', present: false }] }, ids, TODAY).error, /not part/);
  assert.match(L.checkSessionWrite({ rows: [{ caseId: 'c1', present: false }, { caseId: 'c1', present: false }] }, ids, TODAY).error, /twice/);
  assert.match(L.checkSessionWrite({ date: '2027-01-01', rows: [{ caseId: 'c1', present: false }] }, ids, TODAY).error, /future/);
  assert.match(L.checkSessionWrite({ date: '2026-12-01', rows: [{ caseId: 'c1', present: false }] }, ids, TODAY).error, /14 days/);
  assert.match(L.checkSessionWrite({ rows: [] }, ids, TODAY).error, /Nothing/);
});

/* ---- dashboard ---- */
test('dashboard counts tiers, results and who is not following up', () => {
  const cases = [
    { id: 'a', status: 'active', tier: 2, subject: 'Maths', className: 'Class 3', ownerStaffId: 't1', ownerName: 'Ravi', startDate: '2026-12-01', reviewOn: '2026-12-20' },
    { id: 'b', status: 'active', tier: 3, subject: 'English', className: 'Class 3', ownerStaffId: 't2', ownerName: 'Sita', startDate: '2026-12-20', reviewOn: '2027-02-01' },
    { id: 'c', status: 'exited', tier: 2, subject: 'Maths', className: 'Class 2', baselineLevel: 2, exitLevel: 4 },
    { id: 'd', status: 'closed', tier: 2, subject: 'Maths', className: 'Class 2' },
    { id: 'e', status: 'watch', tier: 2, subject: 'Maths', className: 'Class 2' },
  ];
  const d = L.dashboardStats(cases, { a: [], b: [ci('2026-12-29', 1, 'better')] }, TODAY, S, () => '');
  assert.equal(d.active, 2); assert.deepEqual(d.tiers, { 2: 1, 3: 1 });
  assert.equal(d.improved, 1); assert.equal(d.everStarted, 4); assert.equal(d.improvedPct, 25); assert.equal(d.avgLevelGain, 2);
  assert.equal(d.overdueToPrincipal.length, 1); assert.equal(d.reviewsDue.length, 1);
  assert.equal(d.teachers[0].name, 'Ravi'); assert.equal(d.teachers[0].noNote, 1);
  assert.deepEqual(d.bySubject, { Maths: 1, English: 1 });
});

/* ---------- teacher goals, programme health, parent card ---------- */
import * as G from '../addons/learning-support-v2.js';
const gstaff = [{ id: 'st1', name: 'Ravi Sir', sections: [{ key: 'Class 3|A', subjects: ['English', 'Maths'] }] }];
const gkids = [{ id: 'a', key: 'Class 3|A' }, { id: 'b', key: 'Class 3|A' }];
test('goal: screening counts children x subjects this year, and turns overdue after the Admin\'s date', () => {
  const base = { today: '2026-12-30', settings: { screenBy: '2027-01-10', planBy: '' }, staff: gstaff, students: gkids, watch: [], cases: [] };
  let g = G.teacherGoals({ ...base, haveLevel: new Set(['a|English', 'a|Maths', 'b|English']) })[0];
  assert.equal(g.screen.total, 4); assert.equal(g.screen.done, 3); assert.equal(g.screen.remaining, 1); assert.equal(g.screen.state, 'ontrack'); assert.equal(g.blocking, false);
  g = G.teacherGoals({ ...base, settings: { screenBy: '2026-12-20' }, haveLevel: new Set() })[0];
  assert.equal(g.screen.state, 'overdue'); assert.equal(g.blocking, true); assert.equal(g.screen.gaps[0].missing, 4);
  g = G.teacherGoals({ ...base, haveLevel: new Set(['a|English', 'a|Maths', 'b|English', 'b|Maths']) })[0];
  assert.equal(g.screen.state, 'done'); assert.equal(g.open, 0);
  assert.equal(G.teacherGoals({ ...base, settings: {}, haveLevel: new Set() })[0].screen.state, 'open', 'no deadline set yet');
});
test('goal: urgent / needs-help children without a plan, overdue follow-ups, parents not told', () => {
  const g = G.teacherGoals({ today: '2026-12-30', settings: { planBy: '2026-12-15', parentTellDays: 7 }, staff: gstaff, students: gkids, haveLevel: new Set(['a|English', 'a|Maths', 'b|English', 'b|Maths']),
    watch: [{ studentId: 'a', key: 'Class 3|A', severity: 'high', hasCase: false }, { studentId: 'b', key: 'Class 3|A', severity: 'medium', hasCase: false }, { studentId: 'c', key: 'Class 9|A', severity: 'high', hasCase: false }],
    cases: [{ ownerStaffId: 'st1', parentTold: false, startDate: '2026-12-01', follow: { escalate: 'teacher' } }, { ownerStaffId: 'st1', parentTold: true, startDate: '2026-12-29', follow: {}, studentLeft: true }] })[0];
  assert.equal(g.plan.urgent, 1); assert.equal(g.plan.medium, 1); assert.equal(g.plan.state, 'overdue');
  assert.equal(g.followOverdue, 1); assert.equal(g.untold, 1); assert.equal(g.active, 1, 'a child who left is not counted'); assert.equal(g.blocking, true);
});
test('goal: yearStartOf is 1 June', () => { assert.equal(G.yearStartOf('2026-12-30'), '2026-06-01'); assert.equal(G.yearStartOf('2027-03-01'), '2026-06-01'); assert.equal(G.yearStartOf('2027-06-02'), '2027-06-01'); });
test('settings: dates and the parent switch are cleaned', () => {
  const s = G.normalizeSettings({ screenBy: 'tomorrow', planBy: '2027-01-15', parentVisible: 'true', maxPlansPerTeacher: 999 });
  assert.equal(s.screenBy, ''); assert.equal(s.planBy, '2027-01-15'); assert.equal(s.parentVisible, true); assert.equal(s.maxPlansPerTeacher, 40);
  assert.equal(G.normalizeSettings({}).parentVisible, false, 'parents see nothing until the Admin switches it on');
});
const mk = (o) => ({ ownerStaffId: 'st1', ownerName: 'Ravi Sir', tier: 2, startDate: '2026-11-01', parentTold: true, groupId: 'g', follow: { sessions: 8, attendPct: 80 }, ...o });
test('advice: each fallback is spotted and says what to do', () => {
  const ids = (i) => G.programmeAdvice({ today: '2026-12-30', settings: {}, mgr: true, studentsTotal: 100, watchTotal: 10, active: [], groups: [], teachers: [], ...i }).map((a) => a.id);
  assert.ok(ids({ watchTotal: 40 }).includes('toomany'));
  assert.ok(ids({ active: Array.from({ length: 13 }, () => mk()) }).some((x) => x.startsWith('overload-')));
  assert.ok(ids({ orphans: [{}] }).includes('orphans')); assert.ok(ids({ left: [{}] }).includes('left'));
  assert.ok(ids({ notResponding: [{ subject: 'English' }, { subject: 'English' }, { subject: 'English' }] }).includes('method-English'));
  assert.ok(!ids({ notResponding: [{ subject: 'English' }, { subject: 'Maths' }] }).some((x) => x.startsWith('method-')), 'two different subjects is not a pattern');
  assert.ok(ids({ active: Array.from({ length: 10 }, (_, i) => mk({ tier: i < 4 ? 3 : 2 })) }).includes('tier3'));
  assert.ok(ids({ active: [mk({ follow: { sessions: 6, attendPct: 30 } })] }).includes('attend'));
  assert.ok(ids({ active: [mk({ groupId: '' }), mk({ groupId: '' }), mk({ groupId: '' })] }).includes('nogroup'));
  assert.ok(ids({ groups: [{ id: 'g', name: 'C3', days: '', slot: '', memberCount: 4 }] }).includes('notime'));
  assert.ok(ids({ groups: [{ id: 'g', name: 'C3', days: 'Mon', slot: 'P6', memberCount: 4, lastSession: '2026-12-01' }] }).includes('quiet'));
  assert.ok(ids({ active: [mk({ parentTold: false })] }).includes('untold'));
  assert.ok(ids({ teachers: [{ name: 'X', blocking: true }] }).includes('goalsLate'));
  assert.ok(ids({ everStarted: 30, improved: 1, firstStartDate: '2026-10-01' }).includes('working'));
  assert.ok(ids({ settings: { screenBy: '' }, anyLevels: false }).includes('nodeadline'));
  const a = G.programmeAdvice({ today: '2026-12-30', settings: {}, mgr: true, studentsTotal: 100, watchTotal: 40, active: [], groups: [], teachers: [] });
  assert.ok(a[0].do.length > 10 && a[0].why.length > 10, 'every suggestion says why and what to do');
  assert.deepEqual(G.programmeAdvice({ today: '2026-12-30', settings: {}, mgr: false, studentsTotal: 100, watchTotal: 90, active: [], groups: [], teachers: [{ name: 'X', blocking: true }] }), [], 'school-wide advice is for the Principal only');
});
test('parent card shows only a friendly label, the schedule, the teacher\'s first name and a gentle progress word', () => {
  const v = G.parentView({ status: 'active', subject: 'English', skill: 'Reading', tier: 3, gap: 'cannot decode', goal: 'Level 2 to 3', plan: 'x', ownerName: 'Ravi Kumar', parentTold: true, parentNote: 'Read together 10 minutes', groupWhen: 'Mon, Wed · P6',
    checkins: [{ present: true, progress: 'better' }, { present: true, progress: 'better' }, { present: true, progress: 'better' }] });
  assert.deepEqual(Object.keys(v).sort(), ['homeNote', 'label', 'progress', 'status', 'teacher', 'when']);
  assert.equal(v.label, 'Extra help with English reading'); assert.equal(v.progress, 'Doing well'); assert.equal(v.teacher, 'Ravi'); assert.equal(v.homeNote, 'Read together 10 minutes');
  assert.ok(!JSON.stringify(v).match(/Tier|Level|gap|decode|worse|watch/i));
  assert.equal(G.parentView({ status: 'active', subject: 'Maths', ownerName: 'A', parentTold: false, parentNote: 'secret', checkins: [] }).homeNote, '', 'the home note appears only after the teacher has told the parents');
  assert.equal(G.parentProgressWord([{ present: true, progress: 'worse' }, { present: true, progress: 'worse' }, { present: true, progress: 'same' }]), 'Needs a little more time');
  assert.equal(G.parentProgressWord([{ present: true, progress: 'better' }]), 'Just started');
  assert.equal(G.parentView({ status: 'paused', subject: 'Maths', checkins: [] }), null); assert.equal(G.parentView({ status: 'closed', subject: 'Maths', checkins: [] }), null);
  assert.equal(G.parentView({ status: 'exited', subject: 'Maths', checkins: [] }).status, 'finished');
});

test('first-phase classes are cleaned: trimmed, de-duplicated, empty means whole school', () => {
  assert.deepEqual(G.normalizeSettings({ pilotClasses: [' 1st Class ', '1st Class', '', '2nd Class'] }).pilotClasses, ['1st Class', '2nd Class']);
  assert.deepEqual(G.normalizeSettings({}).pilotClasses, []); assert.deepEqual(G.normalizeSettings({ pilotClasses: 'x' }).pilotClasses, []);
});
