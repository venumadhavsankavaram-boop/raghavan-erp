// Notice read receipts: families report what they opened; the office sees read / not read. "View as" never counts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('Notice read receipts');
function run(user, extra = {}) {
  const calls = [];
  const ctx = vm.createContext({ currentUser: user, document: { getElementById: id => extra.bar && id === 'viewingAsBar' ? {} : null }, actorHeaders: () => ({}), fetch: (u, o) => { calls.push(JSON.parse(o.body)); return Promise.resolve({ ok: !extra.fail }); }, window: {} });
  ctx.window = ctx;
  vm.runInContext(rd('99c-notice-read-receipts.js'), ctx);
  return { mark: ctx.rrMarkNoticesRead, calls };
}
test('a parent login reports the notices once; repeats are not sent again', () => {
  const t = run({ role: 'Parent' });
  t.mark(['a', 'b']); t.mark(['a', 'b', 'c']);
  assert.deepEqual(JSON.parse(JSON.stringify(t.calls)), [{ messageIds: ['a', 'b'] }, { messageIds: ['c'] }]);
});
test('staff logins and "view as" sessions never report', () => {
  const a = run({ role: 'Admin' }); a.mark(['a']); assert.equal(a.calls.length, 0);
  const b = run({ role: 'Parent', impersonatedBy: 'admin1' }); b.mark(['a']); assert.equal(b.calls.length, 0);
  const c = run({ role: 'Parent' }, { bar: true }); c.mark(['a']); assert.equal(c.calls.length, 0);
});
test('server: only family logins mark reads, only for their own child and only notices meant for them; view-as is ignored', () => {
  const s = rd('server.js');
  const post = s.slice(s.indexOf("app.post('/api/comms-reads'"), s.indexOf("app.get('/api/comms-messages/:id/reads'"));
  assert.match(post, /PARENT_LOGIN_ROLES\.includes\(req\.authUser\.role\)/);
  assert.match(post, /req\.authUser\.impersonatedBy/);
  assert.match(post, /getLinkedStudent\(req\.authUser\.id\)/);
  assert.match(post, /noticeForStudent\(m, student\)/);
  assert.match(post, /ON DUPLICATE KEY UPDATE/);
  assert.match(post, /slice\(0, 50\)/);
});
test('server: the read summary is for the office only and counts against the families the notice was meant for', () => {
  const s = rd('server.js');
  const get = s.slice(s.indexOf("app.get('/api/comms-messages/:id/reads'"), s.indexOf('// ---------- Parent certificate requests'));
  assert.match(get, /\['Admin', 'Principal', 'Accountant'\]\.includes\(req\.authUser\.role\)/);
  assert.match(get, /studs\.filter\(s => noticeForStudent\(m, s\)\)/);
  assert.match(get, /PRIMARY KEY|comms_message_reads/);
  assert.match(s, /CREATE TABLE IF NOT EXISTS comms_message_reads[\s\S]{0,300}PRIMARY KEY \(message_id, student_id\)/);
});
test('pages: Notices page reports what it shows; the delivery report shows read and not-read families', () => {
  assert.match(rd('25-student-parent-portal-intro.js'), /rrMarkNoticesRead\(notices\.map/);
  const c = rd('20b-communications-ui.js');
  assert.match(c, /Has read the notice/); assert.match(c, /Not read yet/); assert.match(c, /\/reads/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /99c-notice-read-receipts\.js/);
});
done();
