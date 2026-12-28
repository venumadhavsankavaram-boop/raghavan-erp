// Simultaneous-edit protection: a save that started from an out-of-date version is refused and overwrites nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
import * as r from '../edit-conflict-rules.js';
const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../public/modules/99-edit-guard.js', import.meta.url), 'utf8');
console.log('Edit conflict guard');

test('revision: same data = same revision, whatever the key order; any change = new revision', () => {
  assert.equal(r.revOf({ a: 1, b: [1, 2] }), r.revOf({ b: [1, 2], a: 1 }));
  assert.notEqual(r.revOf([{ id: 1 }]), r.revOf([{ id: 1 }, { id: 2 }]));
  assert.notEqual(r.revOf({ a: 1 }), r.revOf({ a: 2 }));
  assert.match(r.revOf({}), /^[0-9a-f]{16}$/);
});
test('revision: a missing / empty value reads as {} and a stored JSON text is read as data', () => {
  assert.equal(r.revOf(undefined), r.revOf({})); assert.equal(r.revOf(null), r.revOf({}));
  assert.equal(r.revOf('{"a":1}'), r.revOf({ a: 1 }));
});
test('save from the version that is stored is allowed; from an older one is refused with 409', () => {
  const stored = [{ id: 'a' }, { id: 'b' }];
  assert.equal(r.checkRev(r.revOf(stored), stored, true), null);
  const old = r.revOf([{ id: 'a' }]);
  const refused = r.checkRev(old, stored, true);
  assert.equal(refused.status, 409); assert.equal(refused.code, 'kv_conflict'); assert.match(refused.error, /NOT saved/);
});
test('no revision sent (older screens, scripts, first save of an unread key) = saved as before; garbage never blocks', () => {
  const stored = { x: 1 };
  for (const none of [undefined, null, '', '   ']) assert.equal(r.checkRev(none, stored, true), null);
  assert.equal(r.checkRev('not-a-revision', stored, true), null);
  assert.equal(r.checkRev('zzzzzzzzzzzzzzzz', stored, true), null);
});
test('the school can switch the protection off', () => {
  assert.equal(r.guardEnabled(null), true); assert.equal(r.guardEnabled({}), true); assert.equal(r.guardEnabled({ enabled: true }), true);
  assert.equal(r.guardEnabled({ enabled: false }), false); assert.equal(r.guardEnabled('{"enabled":false}'), false);
  assert.equal(r.checkRev(r.revOf([1]), [2], false), null);
});
test('two people saving the same key at once: the second is refused, the first is kept (saves of one key are queued)', async () => {
  const lock = r.makeKeyLock(); const db = { v: [] }; const results = [];
  const save = (name, startedFrom, value) => lock('k', async () => {
    await new Promise(res => setTimeout(res, name === 'A' ? 20 : 1));   // A is slow, B is quick: without the queue B would slip in between A's check and write
    const refused = r.checkRev(r.revOf(startedFrom), db.v, true);
    if (refused) { results.push(name + ':refused'); return; }
    db.v = value; results.push(name + ':saved');
  });
  await Promise.all([save('A', [], [{ id: 'A' }]), save('B', [], [{ id: 'B' }])]);
  assert.deepEqual(results, ['A:saved', 'B:refused']); assert.deepEqual(db.v, [{ id: 'A' }]);
});
test('queue: a failing save does not block the next one, and different keys do not wait for each other', async () => {
  const lock = r.makeKeyLock(); const order = [];
  const bad = lock('k', async () => { throw new Error('boom'); }).catch(() => order.push('bad'));
  const good = lock('k', async () => { order.push('good'); });
  const other = lock('other', async () => { order.push('other'); });
  await Promise.all([bad, good, other]);
  assert.ok(order.includes('good') && order.includes('other') && order.includes('bad'));
});
test('server: reads carry the revision, a save is checked before it writes, and the refused save is written to the audit trail', () => {
  const g = server.indexOf("res.setHeader('X-Kv-Rev'"); assert.ok(g > 0);
  const p = server.indexOf("return await kvPutLock(key, async () => {"); assert.ok(p > 0);
  const blk = server.slice(p, p + 2600);
  assert.ok(blk.indexOf('conflictRules.checkRev(') > 0 && blk.indexOf('conflictRules.checkRev(') < blk.indexOf('INSERT INTO kv_store'), 'the check must come before the write');
  assert.ok(blk.includes("'EDIT_CONFLICT'") && blk.includes('status(refusedRev.status)'));
  assert.ok(server.includes("res.setHeader('X-Kv-Revs'") && server.includes("import * as conflictRules from './edit-conflict-rules.js'"));
});
test('screen: sends the revision it last read with a save, takes the new one from the reply, and explains a refused save', () => {
  assert.ok(ui.includes("h.set('x-kv-rev'") && ui.includes("X-Kv-Rev") && ui.includes('X-Kv-Revs') && ui.includes("res.status === 409"));
  assert.ok(ui.includes('NOT saved') && ui.includes('Reload now'));
  const data = fs.readFileSync(new URL('../public/modules/04-finance-data-layer.js', import.meta.url), 'utf8');
  assert.ok(data.includes("code === 'kv_conflict'") && data.includes('if(e && e.conflict) return false;'));
  assert.ok(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').includes('modules/99-edit-guard.js'));
});
done();
