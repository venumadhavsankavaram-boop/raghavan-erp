// One tap, one save: a second tap on Save while the first save is still running must do nothing,
// and a repeated homework save (same id) must be answered OK without a second insert or alert.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
let passed = 0, failed = 0; const queue = [];
const test = (n, f) => queue.push([n, f]);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const mod = fs.readFileSync(path.join(root, 'public/modules/42-teacher-homework-and-sidebar.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const a = mod.indexOf('/* ---- one tap, one save ----');
const b = mod.indexOf('/* ---- sidebar numbers ---- */');
assert.ok(a > 0 && b > a, 'guard block found');
const guard = mod.slice(a, b);
const makeEnv = (fns) => {
  const win = { ...fns };
  vm.runInNewContext(guard, { window: win, Promise, Array });
  return win;
};
const makeEvent = () => {
  const btn = { disabled: false };
  const form = { querySelectorAll: () => [btn] };
  let prevented = 0;
  return { btn, e: { target: { closest: () => form }, preventDefault: () => { prevented++; } }, prevented: () => prevented };
};
test('a second tap while the first save runs does nothing', async () => {
  let calls = 0, done; const gate = new Promise(r => { done = r; });
  const w = makeEnv({ saveHomework: async () => { calls++; await gate; return false; } });
  const ev = makeEvent();
  const p1 = w.saveHomework(ev.e); const p2 = w.saveHomework(ev.e); const p3 = w.saveHomework(ev.e);
  assert.equal(calls, 1, 'saved once');
  assert.equal(ev.btn.disabled, true, 'button locked while saving');
  assert.equal(p2, false); assert.equal(p3, false);
  done(); await p1; await new Promise(r => setTimeout(r, 5));
  assert.equal(ev.btn.disabled, false, 'button unlocked after the save');
  w.saveHomework(ev.e); assert.equal(calls, 2, 'a later tap works again');
});
test('a failed or throwing save unlocks the form so it can be corrected', async () => {
  let calls = 0;
  const w = makeEnv({ saveStaff: async () => { calls++; throw new Error('server said no'); }, saveUser: () => { calls++; throw new Error('sync boom'); } });
  const ev = makeEvent();
  await w.saveStaff(ev.e).catch(() => {}); await new Promise(r => setTimeout(r, 5));
  assert.equal(ev.btn.disabled, false);
  w.saveStaff(ev.e).catch(() => {}); assert.equal(calls, 2);
  await new Promise(r => setTimeout(r, 5));
  const ev2 = makeEvent();
  assert.throws(() => w.saveUser(ev2.e)); assert.equal(ev2.btn.disabled, false);
  assert.throws(() => w.saveUser(ev2.e)); assert.equal(calls, 4, 'not stuck after a synchronous error');
});
test('the browser default submit is always cancelled and functions that do not exist are skipped', () => {
  const w = makeEnv({ saveExam: async () => false });
  const ev = makeEvent(); w.saveExam(ev.e); w.saveExam(ev.e);
  assert.equal(ev.prevented(), 2);
  assert.equal(w.saveWizard, undefined);
});
test('every guarded save button name exists in the app', () => {
  const names = ['saveHomework', 'saveSyllabusTopic', 'saveExtraFeeAssignment', 'saveExamTypeModal', 'saveSubjectModal', 'saveBulkSubjectModal', 'saveExam', 'saveMasterSubject', 'saveStaff', 'saveUser', 'saveWizard'];
  const all = fs.readdirSync(path.join(root, 'public/modules')).map(f => fs.readFileSync(path.join(root, 'public/modules', f), 'utf8')).join('\n');
  for (const n of names) assert.ok(new RegExp('function ' + n + '\\s*\\(').test(all), n + ' is defined');
});
test('the server answers a repeated homework save with OK and sends no second alert', () => {
  const i = server.indexOf("if (req.method === 'POST') {\n      // A repeated save of the same homework");
  assert.ok(i > 0, 'duplicate guard present');
  const seg = server.slice(i, server.indexOf("return res.status(201)", i));
  const sel = seg.indexOf('SELECT 1 FROM homework_items WHERE id'), ins = seg.indexOf('INSERT INTO homework_items'), notify = seg.indexOf('notifyHomeworkAssigned');
  assert.ok(sel > 0 && sel < ins && ins < notify, 'check first, then insert, then alert');
  assert.match(seg, /already\.length\) return res\.status\(200\)\.json\(\{ ok: true, duplicate: true \}\)/);
  assert.match(seg, /ER_DUP_ENTRY[\s\S]*duplicate: true/, 'a simultaneous duplicate is also answered OK');
});
for (const [n, f] of queue) { try { await f(); passed++; } catch (e) { failed++; console.log('FAIL', n, '-', e.message); } }
console.log(`double-save-guard: ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
