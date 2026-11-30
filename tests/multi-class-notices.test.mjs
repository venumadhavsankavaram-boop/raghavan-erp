// "Several classes" audience for Messages & Notices: tick one or more classes; every place that decides who sees a message understands it.   Run:  node tests/multi-class-notices.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const grab = (src, start, end) => { const i = src.indexOf(start); assert.ok(i > -1, start); const j = src.indexOf(end, i); assert.ok(j > i, end); return src.slice(i, j); };
const server = rd('server.js'), comms = rd('public/modules/20-communications-module-intro.js'), nbx = rd('public/modules/20d-notice-targeting-ui.js'),
  deliv = rd('public/modules/20b-communications-ui.js'), portal = rd('public/modules/25-student-parent-portal-intro.js'), tscope = rd('public/modules/99-teacher-notice-scope.js');
const kid = (cls, sec = 'A', id = 's1') => ({ id, className: cls, section: sec });
const note = (extra = {}) => Object.assign({ channels: ['In-App'], audienceScope: 'classes', audienceClasses: ['6th Class', '7th Class'] }, extra);

test('the website portal, notice board and parent app show a "Several classes" message only to the ticked classes', () => {
  const vis = new Function(grab(nbx, 'function nbxVisibleToStudent', 'function nbxIsWebsite') + '; return nbxVisibleToStudent;')();
  assert.equal(vis(note(), kid('6th Class')), true);
  assert.equal(vis(note(), kid('7th Class', 'B')), true);
  assert.equal(vis(note(), kid('8th Class')), false);
  assert.equal(vis(note({ audienceClasses: [] }), kid('6th Class')), false);
  assert.equal(vis(note({ audienceClasses: undefined }), kid('6th Class')), false);
  const match = new Function('computeDefaulters', grab(portal, 'function commsMessageMatchesStudent', 'function computeMyNotifications') + '; return commsMessageMatchesStudent;')(() => []);
  assert.equal(match(note(), kid('6th Class')), true);
  assert.equal(match(note(), kid('9th Class')), false);   // must NOT fall into the old "show to everyone" default
});
test('the server uses the same rule when a parent or student reads their notices', () => {
  const fn = new Function(grab(server, 'function noticeForStudent', '// Posting a notice to the PUBLIC website') + '; return noticeForStudent;')();
  assert.equal(fn(note(), { id: 'a', class_name: '7th Class', section: 'A' }), true);
  assert.equal(fn(note(), { id: 'a', class_name: '3rd Class', section: 'A' }), false);
  assert.equal(fn(note({ channels: ['Push'] }), { id: 'a', class_name: '7th Class', section: 'A' }), false);
  assert.equal(fn(note({ boardRemoved: true }), { id: 'a', class_name: '7th Class', section: 'A' }), false);
});
test('the delivery report counts exactly the ticked classes', async () => {
  assert.ok(deliv.includes("'classes'") && /const CM_DELIVERY_SCOPES = \[[^\]]*'classes'/.test(deliv));
  const ids = new Function('students', 'isActive', 'computeDefaulters', 'ensureDataLoaded', 'loadPaymentsData', grab(deliv, 'async function cmDeliveryStudentIds', '\n}\n') + '\n}; return cmDeliveryStudentIds;')(
    [{ id: 1, className: '6th Class' }, { id: 2, className: '7th Class' }, { id: 3, className: '8th Class' }], () => true, () => [], async () => {}, () => {});
  assert.deepEqual((await ids(note())).ids, [1, 2]);
});
test('the composer offers One class and Several classes, saves the ticked list, and refuses an empty tick list', () => {
  assert.ok(comms.includes("['class','One class'],['classes','Several classes']"));
  assert.ok(comms.includes("commsAudienceScope === 'classes'") && comms.includes('audienceClasses: commsAudienceScope'));
  assert.ok(comms.includes("Tick at least one class."));
  assert.ok(/commsAudienceScope === 'classes'\)\{\s*if\(!commsAudienceClasses\.length\) return \[\];/.test(comms));
  assert.ok(comms.includes('function toggleCommsClass') && comms.includes('function commsTickClasses'));
});
test('a Teacher can send to several classes only when they teach every section of each, and sees only their own classes', () => {
  const body = grab(server, 'async function teacherNoticeOk', 'function validateRecipient');
  assert.ok(body.includes("sc === 'classes'") && body.includes('wholeClassOk'));
  assert.ok(tscope.includes('commsClassTicks') && tscope.includes('teacherClassFilter') && tscope.includes("'teachers'"));
  assert.ok(comms.includes('commsClassChoices'));
});
done();
