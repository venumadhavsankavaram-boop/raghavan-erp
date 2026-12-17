import { ADDON, REPORT_KINDS, DEFAULT_TASKS, cleanTasks, progress, progressWords, validReportKind, cleanNote, cleanTitle } from '../addons/helper-app.js';
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.error('FAIL', m); } else console.log('ok -', m); };

ok(ADDON.id === 'helperapp' && ADDON.scripts.includes('96-helper-app-ui.js'), 'add-on identity');
ok(DEFAULT_TASKS.length >= 4 && REPORT_KINDS.includes('Other'), 'starter list and report kinds exist');

// cleanTasks: trim, drop blanks and repeats (any case), keep order, keep valid ids, cap at 30
const c = cleanTasks([{ id: 't_ab12', title: '  Toilets   cleaned ', active: true }, { title: 'toilets cleaned' }, { title: '' }, { title: 'Water', active: false }, null, { id: 'bad id!', title: 'Steps' }]);
ok(c.length === 3 && c[0].title === 'Toilets cleaned' && c[0].id === 't_ab12', 'tidies, de-duplicates, keeps a valid id');
ok(c[1].active === false && c[2].id === '', 'keeps "not in use"; invalid id is dropped');
ok(cleanTasks(Array.from({ length: 50 }, (_, i) => ({ title: 'd' + i }))).length === 30, 'at most 30 duties');
ok(cleanTasks('nope').length === 0 && cleanTasks(undefined).length === 0, 'bad input gives an empty list');
ok(cleanTitle('x'.repeat(300)).length === 120 && cleanNote('y'.repeat(900)).length === 400, 'long text is cut');

// progress: only active duties count; ticks of removed duties are ignored
const tasks = [{ id: 'a', title: 'A', active: true }, { id: 'b', title: 'B', active: true }, { id: 'c', title: 'C', active: false }];
let p = progress(tasks, []);
ok(p.total === 2 && p.done === 0 && !p.complete && progressWords(p) === 'Not started', 'nothing ticked');
p = progress(tasks, [{ task_id: 'a', done_at: '2026-12-17T04:00:00Z' }, { task_id: 'c', done_at: '2026-12-17T05:00:00Z' }]);
ok(p.done === 1 && p.total === 2 && progressWords(p) === '1 of 2 done', 'a tick on a switched-off duty is ignored');
ok(p.last === '2026-12-17T04:00:00Z', 'last ticked time');
p = progress(tasks, [{ task_id: 'a', done_at: '2026-12-17T04:00:00Z' }, { task_id: 'b', done_at: '2026-12-17T06:00:00Z' }]);
ok(p.complete && progressWords(p) === 'All done' && p.last === '2026-12-17T06:00:00Z', 'all done');
ok(progressWords(progress([], [])) === 'No duties set', 'no duties set');

ok(validReportKind('Water problem') && !validReportKind('Free text') && !validReportKind(''), 'report kinds are checked');
process.exit(bad ? 1 : 0);
