// Standard level test screens: teacher flow (one question at a time, locked answers, level shown) and the Admin / Principal question bank.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../public/modules/94c-learning-support-ui.js', import.meta.url), 'utf8');
const SET = { enabled: true, teachersEnabled: true, standardTest: true, passPct: 35, weakPct: 50, escalateDays: 14, parentVisible: false, screenBy: '', planBy: '', maxPlansPerTeacher: 12, parentTellDays: 7, followUpDays: 7, dropPts: 15, attLow: 75, attVeryLow: 60, watchPoints: 3, reviewWeeks: 6, minSessions: 6, minAttendPct: 60, groupMax: 10, pilotClasses: [] };
const lists = { FOCUS: [{ subject: 'English', skills: ['Listening', 'Speaking', 'Reading', 'Writing'] }, { subject: 'Maths', skills: [''] }], LEVEL_GUIDE: { 'Maths|': ['one', 'two', 'three', 'four', 'five'] }, BAND_LABEL: {}, EXPECTED_LEVEL: {}, CLOSE_REASONS: [], PROGRESS: [], ACTIVITY_BANK: {} };
const overview = (can, settings = SET) => ({ enabled: true, settings, can, me: { staffId: 'st1', name: 'Ravi Sir', role: 'Teacher' }, today: '2026-12-30', lists, kpis: {}, watch: [], cases: [], groups: [], goals: [], advice: [], staff: [], allClasses: [] });

function boot(role, routes) {
  const els = {}, made = []; const mk = (id) => ({ id, style: {}, dataset: {}, innerHTML: '', children: [], className: '', classList: { toggle() {} }, remove() {}, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, appendChild() {}, insertBefore() {}, focus() {} });
  const document = { getElementById: (id) => els[id] || (id === 'lsOv' ? made[made.length - 1] : null) || (els[id] = mk(id)), createElement: () => { const e = mk(''); made.push(e); return e; }, head: { appendChild() {} }, body: { appendChild() {} }, querySelectorAll: () => [] };
  const calls = [];
  const win = { document, currentUser: { role, id: 'u1', username: 'x' }, localStorage: { getItem: () => null }, scrollTo() {}, addEventListener() {}, showToast() {}, actorHeaders: () => ({}), setInterval: () => 0,
    fetch: async (u, o = {}) => { calls.push((o.method || 'GET') + ' ' + u); const key = (o.method || 'GET') + ' ' + u.split('?')[0]; const r = routes[key]; const v = typeof r === 'function' ? r(u, o) : r; return { ok: !(v && v.__err), json: async () => (v && v.__err ? { error: v.__err } : (v ?? {})) }; } };
  win.window = win; vm.createContext(win); vm.runInContext(src, win);
  els['view-learnsupport'] = { style: {}, dataset: {}, innerHTML: '' };
  return { win, els, calls, modal: () => (made[made.length - 1] || {}).innerHTML || '' };
}
const TC = { view: true, create: true, edit: true, approve: false, settings: false, manage: false };
const MC = { view: true, create: true, edit: true, approve: true, settings: false, manage: true };
const paper = (n) => Array.from({ length: n }, (_, i) => ({ qid: 'q' + i, n: i + 1, text: `Question number ${i + 1}?`, options: ['red', 'green', 'blue'], answered: null }));

test('a Teacher: where the bank is ready, the class screen offers "Start test" per child and no typed levels or Save button', async () => {
  const roster = { classes: [{ className: '8th', sections: ['A'] }], students: [{ id: 's1', name: 'Asha K', rollNo: '4', section: 'A', level: null, assessedOn: '' }] };
  const { win, els, calls } = boot('Teacher', { 'GET /api/learning-support/overview': overview(TC), 'GET /api/learning-support/roster': roster, 'GET /api/learning-support/tests/ready': { on: true, ready: true } });
  await win.initLearnSupportView(); win.lsTab('levels'); await new Promise((r) => setTimeout(r, 20));
  await win.lsScr('subj', 'Maths'); await win.lsScr('cls', '8th'); await new Promise((r) => setTimeout(r, 30)); win.lsTab('levels');
  const h = els['view-learnsupport'].innerHTML;
  assert.match(h, /Start test/); assert.match(h, /comes from the standard test/); assert.doesNotMatch(h, /lsScrPick/);
  assert.ok(calls.some((c) => /tests\/ready\?className=8th&subject=Maths/.test(c)));
});
test('a Teacher with no ready bank (or the switch OFF) still gets the 1-5 buttons', async () => {
  const roster = { classes: [{ className: '8th', sections: ['A'] }], students: [{ id: 's1', name: 'Asha K', rollNo: '4', section: 'A', level: null, assessedOn: '' }] };
  for (const [settings, ready] of [[SET, false], [{ ...SET, standardTest: false }, true]]) {
    const { win, els } = boot('Teacher', { 'GET /api/learning-support/overview': overview(TC, settings), 'GET /api/learning-support/roster': roster, 'GET /api/learning-support/tests/ready': { on: true, ready } });
    await win.initLearnSupportView(); win.lsTab('levels'); await win.lsScr('subj', 'Maths'); await win.lsScr('cls', '8th'); await new Promise((r) => setTimeout(r, 30)); win.lsTab('levels');
    assert.match(els['view-learnsupport'].innerHTML, /lsScrPick/); assert.doesNotMatch(els['view-learnsupport'].innerHTML, /Start test/);
  }
});
test('the test: one question at a time, nothing is sent until "Lock", then Finish shows the level', async () => {
  const items = paper(2); let step = 0;
  const { win, calls, modal } = boot('Teacher', { 'GET /api/learning-support/overview': overview(TC),
    'POST /api/learning-support/tests/start': { test: { id: 't1', items } }, 'POST /api/learning-support/tests/t1/answer': () => { step++; return { ok: true }; },
    'POST /api/learning-support/tests/t1/finish': { result: { id: 't1', level: 3, right: 6, total: 10, perLevel: {} } } });
  await win.initLearnSupportView(); await win.lsStdStart('s1', 'Asha K', 'Maths', '');
  assert.match(modal(), /Question 1 of 2/); assert.match(modal(), /Question number 1\?/); assert.match(modal(), /the child chose/); assert.doesNotMatch(modal(), /Question number 2/);
  assert.match(modal(), /id="stLock" disabled/);
  await win.lsStdLock(); assert.equal(step, 0);                                    // nothing picked, nothing sent
  win.lsStdPick(1); await win.lsStdLock(); assert.equal(step, 1);
  assert.match(modal(), /Question 2 of 2/);
  win.lsStdPick(0); await win.lsStdLock(); assert.match(modal(), /All 2 answers recorded/);
  await win.lsStdFinish(); assert.match(modal(), /Test finished/); assert.match(modal(), />3</); assert.match(modal(), /6 of 10/); assert.match(modal(), /three/);
  assert.ok(calls.includes('POST /api/learning-support/tests/t1/finish'));
});
test('a Teacher has no Test bank tab; the Principal does, with coverage, drafts, approve and the review list', async () => {
  const t = boot('Teacher', { 'GET /api/learning-support/overview': overview(TC) }); await t.win.initLearnSupportView();
  assert.doesNotMatch(t.els['view-learnsupport'].innerHTML, /Test bank/);
  const bank = { coverage: [{ className: '8th', subject: 'Maths', skill: '', approved: { 1: 5, 2: 5, 3: 2, 4: 5, 5: 5 }, draft: 3, ready: false, short: [3] }], list: [{ id: 'qb1', level: 2, text: 'What is 9 x 6?', options: ['54', '45', '56'], correct: 0, topic: 'Ch 1', status: 'draft', createdBy: 'Venu' }], classes: ['8th', '9th'], rules: { perLevel: 2, minPool: 4 } };
  const rev = { tests: [{ id: 't1', child: 'K Asha', className: '8th', section: 'A', subject: 'Maths', skill: '', level: 4, right: 7, total: 10, flags: ['Finished very fast'], by: 'Ravi Sir', status: 'done', at: '2026-12-30 10:00:00' }], identical: [{ by: 'Ravi Sir', count: 6, className: '8th', section: 'A', subject: 'Maths', skill: '', right: 7 }] };
  const p = boot('Principal', { 'GET /api/learning-support/overview': overview(MC), 'GET /api/learning-support/qbank': bank, 'GET /api/learning-support/tests/review': rev });
  await p.win.initLearnSupportView(); assert.match(p.els['view-learnsupport'].innerHTML, /Test bank/);
  p.win.lsTab('stdtest'); await new Promise((r) => setTimeout(r, 30)); p.win.lsBank('cls', '8th'); await new Promise((r) => setTimeout(r, 30));
  const h = p.els.lsBody.innerHTML;
  assert.match(h, /Needs 4\+ at each level/); assert.match(h, /What is 9 x 6\?/); assert.match(h, /✓ A\. 54/); assert.match(h, /lsQAct\('qb1','approve'\)/);
  assert.match(h, /Finished very fast/); assert.match(h, /every one scored 7\/10/); assert.match(h, /lsTestVoid\('t1'\)/);
});
test('Settings (Admin) has the Standard level test switch, and it is tied to the switch handler', async () => {
  const a = boot('Admin', { 'GET /api/learning-support/overview': overview({ ...MC, settings: true }, { ...SET, standardTest: false }) }); await a.win.initLearnSupportView(); a.win.lsTab('settings');
  const h = a.els['view-learnsupport'].innerHTML; assert.match(h, /Standard level test: OFF/); assert.match(h, /lsStdSwitch\(true\)/);
});
