// School look (skins + patterns): registry matches the server whitelist, status colours stay fixed, fonts are variables, Admin-only save.   Run:  node tests/appearance.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const core = rd('public/skins-core.js'), server = rd('server.js'), index = rd('public/index.html'), mod = rd('public/modules/99-appearance.js');
function boot(saved){
  const sheets = {}; const attrs = {};
  const el = id => ({ id, set textContent(v){ sheets[id] = v; }, get textContent(){ return sheets[id]; } });
  const doc = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } }, getElementById: id => (sheets[id] !== undefined ? el(id) : null),
    createElement: () => ({}), head: { appendChild: n => { if(n.id) sheets[n.id] = sheets[n.id] === undefined ? '' : sheets[n.id]; } } };
  const store = saved ? { 'erp-skin': JSON.stringify(saved) } : {};
  const win = { dispatchEvent(){} };
  const ctx = { window: win, document: doc, localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } }, CustomEvent: function(){} };
  ctx.globalThis = ctx; vm.runInNewContext(core, ctx);
  return { win, sheets, attrs, store, doc };
}
const listFrom = name => JSON.parse(new RegExp(name + " = (\\[[^\\]]*\\])").exec(server)[1].replace(/'/g, '"'));
test('skin and pattern ids in the browser match the server whitelist exactly', () => {
  const t = boot();
  assert.deepEqual(Object.keys(t.win.ERP_SKINS).sort(), listFrom('UI_SKINS').sort());
  assert.deepEqual(Object.keys(t.win.ERP_PATTERNS).sort(), listFrom('UI_PATTERNS').sort());
});
test('classic adds no colour overrides; the default look is untouched', () => {
  const t = boot(); assert.equal(t.attrs['data-skin'], 'classic'); assert.equal(t.sheets.skinCss, '');
});
test('every other skin generates colour, font and corner rules; dark skin applies in both modes, light skins not over user dark mode', () => {
  for(const k of Object.keys(boot().win.ERP_SKINS)){
    if(k === 'classic') continue; const t = boot(); t.win.applySkin(k, 'none'); const css = t.sheets.skinCss;
    assert.ok(css.includes('--magenta:') && css.includes('--font-head:') && css.includes('--skin-radius:'), k);
    if(k === 'midnight') assert.ok(!css.includes(':not([data-theme="dark"])') && css.includes('color-scheme:dark'));
    else assert.ok(css.includes('html[data-skin="' + k + '"]:not([data-theme="dark"])'), k);
    assert.ok(!/--(success|warning|danger|info)[a-z-]*:/.test(css), 'status colours must never change: ' + k);
  }
});
test('patterns draw on the sign-in page and banners, never on dark or high-contrast skins; unknown ids fall back safely', () => {
  const t = boot(); t.win.applySkin('slate', 'dots'); assert.ok(t.sheets.skinCss.includes('.login-overlay::before'));
  t.win.applySkin('midnight', 'dots'); assert.ok(!t.sheets.skinCss.includes('.login-overlay::before'));
  t.win.applySkin('contrast', 'mesh'); assert.ok(!t.sheets.skinCss.includes('.login-overlay::before'));
  t.win.applySkin('nope', 'nope'); assert.equal(t.attrs['data-skin'], 'classic'); assert.equal(t.attrs['data-pattern'], 'none');
});
test('the last look is remembered on this device so the page never flashes the old one', () => {
  const t = boot({ skin: 'ocean', pattern: 'ripples' }); assert.equal(t.attrs['data-skin'], 'ocean'); assert.equal(t.attrs['data-pattern'], 'ripples');
  t.win.applySkin('rose', 'none'); assert.equal(JSON.parse(t.store['erp-skin']).skin, 'rose');
  t.win.applySkin('slate', 'none', false); assert.equal(JSON.parse(t.store['erp-skin']).skin, 'rose', 'a preview is not remembered');
});
test('danger and warning colours are fixed values, not aliases of the skin-driven magenta', () => {
  assert.ok(/--danger:#D11073;/.test(index) && /--danger-ink:#D11073;/.test(index) && /--danger:#EC4498;/.test(index));
  assert.ok(!/--danger:var\(--magenta\)/.test(index) && !/--danger-ink:var\(--magenta\)/.test(index));
});
test('fonts come from variables defined once in :root', () => {
  assert.ok(/--font-head:'Baloo 2'/.test(index) && /--font-body:'Poppins'/.test(index));
  assert.ok((index.match(/var\(--font-(head|body)\)/g) || []).length > 40);
});
test('only the Admin can save; anyone can read; ids are validated', () => {
  assert.ok(/path: '\/api\/ui-theme', methods: \['GET'\]/.test(server));
  const put = server.slice(server.indexOf("app.put('/api/ui-theme'"), server.indexOf("app.post('/api/payments/switch'"));
  assert.ok(/role !== 'Admin'/.test(put) && /vendor-support/.test(put) && /UI_SKINS\.includes\(b\.skin\)/.test(put) && /UI_PATTERNS\.includes\(b\.pattern\)/.test(put) && /auditNote/.test(put));
});
test('page wiring: scripts loaded in order, Admin-only sidebar entry and view', () => {
  assert.ok(index.indexOf('skins-core.js') < index.indexOf('<style>') && index.includes('modules/99-appearance.js'));
  assert.ok(/isAdmin\(\)/.test(mod) && mod.includes("switchView('appearance')") && mod.includes('/api/ui-theme'));
});
test('style ids and class names used by the Appearance page are not used by any other module', () => {
  const others = fs.readdirSync(path.join(root, 'public/modules')).filter(f => f !== '99-appearance.js').map(f => rd('public/modules/' + f)).join('\n') + index;
  assert.ok(!others.includes('sknCss') && !/\.skn-card|\.skn-grid/.test(others));
  assert.ok(!/ap-card|apCss/.test(mod));
});
done();
