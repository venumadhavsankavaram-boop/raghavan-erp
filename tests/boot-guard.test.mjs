// If a page file fails to arrive, sign-in reloads once instead of crashing with "loadAllAppData is not defined". Run: node tests/boot-guard.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test, done } from './helpers.mjs';
const src = fs.readFileSync(new URL('../public/modules/02-roles-permissions.js', import.meta.url), 'utf8');
const a = src.indexOf('async function runLoadAllAppData()'), b = src.indexOf('\n}\n', a) + 3;
const mk = (extra = {}) => { const store = {}; let reloads = 0; const ctx = vm.createContext(Object.assign({ sessionStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } }, location: { reload() { reloads++; } } }, extra)); vm.runInContext(src.slice(a, b) + '\nthis.run = runLoadAllAppData;', ctx); return { ctx, store, reloads: () => reloads }; };
console.log('Boot guard');
test('normal case: the loader runs and the retry flag is cleared', async () => { let ran = 0; const t = mk({ loadAllAppData: async () => { ran++; return 'ok'; } }); t.store.rgv_boot_retry = '1'; assert.equal(await t.ctx.run(), 'ok'); assert.equal(ran, 1); assert.equal(t.store.rgv_boot_retry, undefined); });
test('loader missing: one automatic reload, no crash message yet', async () => { const t = mk(); let settled = false; t.ctx.run().then(() => { settled = true; }, () => { settled = true; }); await new Promise(r => setTimeout(r, 20)); assert.equal(t.reloads(), 1); assert.equal(settled, false); assert.equal(t.store.rgv_boot_retry, '1'); });
test('loader still missing after the reload: a plain message, and no reload loop', async () => { const t = mk(); t.store.rgv_boot_retry = '1'; await assert.rejects(() => t.ctx.run(), /did not finish loading/); assert.equal(t.reloads(), 0); });
test('both sign-in paths use the guard', () => { assert.ok(!/await loadAllAppData\(\)/.test(src)); assert.equal((src.match(/await runLoadAllAppData\(\)/g) || []).length, 2); });
done();
