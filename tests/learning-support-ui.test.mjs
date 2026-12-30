// Learning Support screen: renders every tab for each kind of user without errors, and the parent card shows only the safe words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/modules/94c-learning-support-ui.js', import.meta.url), 'utf8');
const SET = { enabled: true, passPct: 35, weakPct: 50, escalateDays: 14, parentVisible: false, screenBy: '2027-01-10', planBy: '', maxPlansPerTeacher: 12, parentTellDays: 7, followUpDays: 7, dropPts: 15, attLow: 75, attVeryLow: 60, hwRepeat: 4, watchPoints: 3, reviewWeeks: 6, minSessions: 6, minAttendPct: 60, groupMax: 10, attDays: 30, hwDays: 21 };
const goal = { staffId: 'st1', name: 'Ravi Sir', screen: { done: 1, total: 4, remaining: 3, pct: 25, state: 'overdue', due: '2026-12-20', days: -10, gaps: [{ key: 'Class 3|A', missing: 3 }] }, plan: { urgent: 1, medium: 0, remaining: 1, state: 'open', due: '', days: null }, followOverdue: 1, reviewsDue: 0, untold: 1, active: 1, blocking: true, open: 3 };
const caseRow = { id: 'c1', studentId: 'a', name: 'Asha', className: 'Class 3', section: 'A', rollNo: '4', subject: 'English', skill: 'Reading', status: 'active', tier: 2, goal: 'Reads 5 sentences', plan: 'x', gap: 'g', ownerStaffId: 'st1', ownerName: 'Ravi Sir', groupId: 'g1', startDate: '2026-12-01', reviewOn: '2027-01-12', baselineLevel: 2, targetLevel: 3, checkins: [{ date: '2026-12-28', present: true, progress: 'better' }], follow: { escalate: 'teacher', overdueBy: 3, quietDays: 9, sessions: 4, attendPct: 80, last: '2026-12-21' }, ready: { ok: false, problems: ['Needs 2 more sessions'] }, parentTold: false, parentNote: '' };
const data = (can, extra = {}) => ({ enabled: true, settings: SET, can, me: { staffId: 'st1', name: 'Ravi Sir', role: 'Teacher' }, today: '2026-12-30',
  lists: { FOCUS: [{ subject: 'English', skills: ['Listening', 'Speaking', 'Reading', 'Writing'] }, { subject: 'Maths', skills: [''] }], LEVEL_GUIDE: { 'English|Reading': ['a', 'b', 'c', 'd', 'e'] }, ACTIVITY_BANK: {}, CLOSE_REASONS: ['Left the school'], BAND_LABEL: { foundation: 'Classes 1–3' } },
  kpis: { onWatch: 1, active: 1, overdue: 1, reviewsDue: 0, improved: 2, tier3: 0 },
  watch: [{ studentId: 'a', name: 'Asha', className: 'Class 3', section: 'A', rollNo: '4', severity: 'high', suggestedTier: 3, reasons: [{ label: 'Failed English', points: 3, detail: '20%' }], hints: ['Check attendance'], focus: ['English'], hasCase: false }],
  cases: [caseRow], groups: [{ id: 'g1', name: 'C3 Reading', subject: 'English', skill: 'Reading', tier: 2, ownerStaffId: 'st1', ownerName: 'Ravi Sir', days: 'Mon, Wed', slot: 'P6', members: ['c1'] }], staff: [{ id: 'st1', name: 'Ravi Sir' }],
  goals: [goal], advice: [{ level: 'high', id: 'x', title: 'Something', why: 'because', do: 'do this' }], ...extra });
function boot(role, payloads, pre) {
  const els = {}; const mk = (id) => ({ id, style: {}, dataset: {}, innerHTML: '', children: [], className: '', classList: { toggle() {} }, remove() {}, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, appendChild(c) { this.children.push(c); }, insertBefore(c) { this.children.unshift(c); }, setSelectionRange() {}, focus() {} });
  const document = { getElementById: (id) => els[id] || (els[id] = mk(id)), createElement: () => mk(''), head: { appendChild() {} }, body: { appendChild() {} } };
  const win = { document, currentUser: { role, id: 'u1', username: 'x' }, localStorage: { getItem: () => null }, scrollTo() {}, addEventListener() {}, showToast() {}, actorHeaders: () => ({}), setInterval: () => 0,
    fetch: async (u) => ({ ok: true, json: async () => (payloads[u.split('?')[0]] ?? {}) }) };
  win.window = win; if (pre) pre(win); vm.createContext(win); vm.runInContext(src, win);
  return { win, els };
}
const T = ['today', 'watch', 'plans', 'groups', 'levels', 'dash', 'settings'];
test('a Teacher: every tab renders; the goals card, deadlines and the overdue warning show', async () => {
  const { win, els } = boot('Teacher', { '/api/learning-support/overview': data({ view: true, create: true, edit: true, approve: false, settings: false, manage: false }), '/api/learning-support/roster': { classes: [{ className: 'Class 3', sections: ['A'] }], students: [] } });
  els['view-learnsupport'] = { style: {}, dataset: {}, innerHTML: '' }; await win.initLearnSupportView();
  let h = els['view-learnsupport'].innerHTML;
  assert.match(h, /Your goals/); assert.match(h, /overdue/); assert.match(h, /behind on your Learning Support goals/); assert.match(h, /Suggestions for you/);
  assert.doesNotMatch(h, /Dashboard<\/button>|Settings<\/button>/, 'a Teacher has no dashboard or settings tab');
  for (const t of ['watch', 'plans', 'groups', 'levels']) { win.lsTab(t); h = els['view-learnsupport'].innerHTML; assert.ok(h.length > 500, t); }
  win.lsTab('levels'); await new Promise((r) => setTimeout(r, 20)); assert.match(els['view-learnsupport'].innerHTML, /Still to check/);
});
test('the Principal: dashboard shows the health panel and the teacher goals table', async () => {
  const dash = { goals: [goal], advice: [{ level: 'high', id: 'x', title: 'The watch list is very long', why: 'because', do: 'raise points' }], stats: { active: 1, tiers: { 2: 1, 3: 0 }, improved: 2, improvedPct: 40, avgLevelGain: 1.5, teachers: [], bySubject: { English: 1 }, byClass: { 'Class 3': 1 } }, overdue: [], reviewsDue: [], notResponding: [], watchTotal: 5, watchNoPlan: 4, watchHigh: 1, watchByBand: { foundation: 5 }, studentsTotal: 100 };
  const { win, els } = boot('Principal', { '/api/learning-support/overview': data({ view: true, create: true, edit: true, approve: true, settings: false, manage: true }), '/api/learning-support/dashboard': dash });
  els['view-learnsupport'] = { style: {}, dataset: {}, innerHTML: '' }; await win.initLearnSupportView();
  assert.match(els['view-learnsupport'].innerHTML, /teacher is behind|teachers are behind/);
  win.lsTab('dash'); await new Promise((r) => setTimeout(r, 20));
  const h = els['view-learnsupport'].innerHTML; assert.match(h, /Programme health/); assert.match(h, /Teacher goals/); assert.match(h, /raise points/); assert.match(h, /Ravi Sir/);
});
test('the Admin: settings has the deadlines, the parent switch and the thresholds', async () => {
  const { win, els } = boot('Admin', { '/api/learning-support/overview': data({ view: true, create: true, edit: true, approve: true, settings: true, manage: true }) });
  els['view-learnsupport'] = { style: {}, dataset: {}, innerHTML: '' }; await win.initLearnSupportView(); win.lsTab('settings');
  const h = els['view-learnsupport'].innerHTML; assert.match(h, /Levels checked by/); assert.match(h, /Plans started by/); assert.match(h, /Parents see a small/); assert.match(h, /id="st_screenBy"/); assert.match(h, /id="st_parentTellDays"/);
});
test('Admin: first-phase class ticks; a neutral banner (not "on track") when no deadlines are set', async () => {
  const { win, els } = boot('Admin', { '/api/learning-support/overview': data({ view: true, create: true, edit: true, approve: true, settings: true, manage: true }, { allClasses: ['1st Class', '2nd Class'], pilot: ['1st Class'], goals: [], settings: { ...SET, screenBy: '', planBy: '', pilotClasses: ['1st Class'] } }) });
  els['view-learnsupport'] = { style: {}, dataset: {}, innerHTML: '' }; await win.initLearnSupportView();
  let h = els['view-learnsupport'].innerHTML; assert.match(h, /No deadlines are set yet/); assert.doesNotMatch(h, /on track/); assert.match(h, /First phase: Learning Support is running for 1st Class only/);
  win.lsTab('settings'); h = els['view-learnsupport'].innerHTML; assert.match(h, /First phase/); assert.match(h, /class="st_pilot" value="1st Class" checked/); assert.match(h, /class="st_pilot" value="2nd Class" >/);
});
test('switched OFF: only the explanation (and the Admin\'s switch)', async () => {
  const { win, els } = boot('Admin', { '/api/learning-support/overview': { enabled: false, settings: SET, can: { settings: true }, lists: {} } });
  els['view-learnsupport'] = { style: {}, dataset: {}, innerHTML: '' }; await win.initLearnSupportView();
  assert.match(els['view-learnsupport'].innerHTML, /switched off/); assert.match(els['view-learnsupport'].innerHTML, /Switch ON/);
});
test('the parent portal card shows only the safe words', async () => {
  const body = { children: [], insertBefore(c) { this.children.unshift(c); } };
  const { win, els } = boot('Parent', { '/api/learning-support/parent': { items: [{ childName: 'Asha K', label: 'Extra help with English reading', status: 'running', progress: 'Doing well', when: 'Mon, Wed \u00b7 P6', teacher: 'Ravi', homeNote: 'Read together' }] } }, (w) => { w.renderMyProfileBody = async () => {}; });
  els['myProfileBody'] = body; els['lsParent'] = { remove() {} };
  await win.renderMyProfileBody();
  assert.equal(body.children.length, 1);
  const h = body.children[0].innerHTML; assert.match(h, /Extra help for your child/); assert.match(h, /Doing well/); assert.match(h, /Ravi/); assert.match(h, /Read together/);
  assert.doesNotMatch(h, /Tier|Level|watch|marks/i);
  const none = boot('Parent', { '/api/learning-support/parent': { items: [] } }, (w) => { w.renderMyProfileBody = async () => {}; }); const b2 = { children: [], insertBefore(c) { this.children.unshift(c); } };
  none.els['myProfileBody'] = b2; await none.win.renderMyProfileBody(); assert.equal(b2.children.length, 0, 'nothing shown when the switch is off');
  const t = boot('Teacher', { '/api/learning-support/parent': { items: [{ childName: 'x', label: 'y', status: 'running', progress: 'z' }] } }, (w) => { w.renderMyProfileBody = async () => {}; }); const b3 = { children: [], insertBefore(c) { this.children.unshift(c); } };
  t.els['myProfileBody'] = b3; await t.win.renderMyProfileBody(); assert.equal(b3.children.length, 0, 'only parents get the card');
});
