// Back button for every screen: remembers the order of screens, shows "Back to <screen>", wires the phone Back button, saves nothing.   Run:  node tests/back-nav.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'public/modules/99-back-nav.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
function boot(){
  const calls = []; const bar = { parentNode: null, innerHTML: '', remove(){ this.parentNode = null; }, };
  const btn = { onclick: null }; const host = { firstChild: null, insertBefore(el){ el.parentNode = host; host.firstChild = el; } };
  const doc = { getElementById: id => id === 'bnBar' ? (bar.parentNode ? bar : null) : id === 'bnBtn' ? btn : id === 'view-dashboard' ? { parentNode: host } : id === 'bnCss' ? {} : null,
    createElement: () => bar, querySelector: () => null, head: { appendChild(){} } };
  const win = { addEventListener: (n, f) => { win['on' + n] = f; }, scrollTo(){}, switchView(v){ calls.push(v); } };
  const ctx = { window: win, document: doc, history: { pushState(){ calls.push('push'); } }, location: { href: 'x' }, setTimeout };
  ctx.globalThis = ctx; vm.runInNewContext(src, ctx);
  return { win, bar, btn, calls };
}
test('a jump to another screen adds a Back bar for the screen you left, and Back returns to it', () => {
  const t = boot(); t.win.switchView('parentdesk'); t.win.switchView('admissions');
  assert.ok(t.bar.parentNode && /Back to/.test(t.bar.innerHTML) && /Parent ?Desk/i.test(t.bar.innerHTML));
  t.btn.onclick(); assert.equal(t.calls.filter(c => c !== 'push').pop(), 'parentdesk');
  assert.ok(/Dashboard/.test(t.bar.innerHTML), 'one more step back leads to where you started');
  t.btn.onclick(); assert.equal(t.calls.filter(c => c !== 'push').pop(), 'dashboard');
  assert.equal(t.bar.parentNode, null, 'bar disappears when there is nowhere further back');
});
test('the phone / browser Back button does the same, and re-opening the same screen adds nothing', () => {
  const t = boot(); t.win.switchView('fees'); const n = t.calls.length; t.win.switchView('fees');
  assert.equal(t.calls.filter(c => c === 'push').length, 1, 'same screen again adds no history step');
  t.win.switchView('exams'); t.win.onpopstate(); assert.equal(t.calls.filter(c => c !== 'push').pop(), 'fees');
});
test('it only wraps switchView: nothing is saved, and it loads after the Parent Desk', () => {
  assert.ok(!/fetch\(|localStorage|XMLHttpRequest/.test(src));
  assert.ok(index.indexOf('99-back-nav.js') > index.indexOf('99-parent-desk.js'));
});
test('screens get short fixed names, never the sidebar text mashed together', () => {
  const t = boot(); t.win.switchView('parentdesk'); t.win.switchView('admissions');
  assert.ok(/Back · <b>Parent Desk<\/b>/.test(t.bar.innerHTML), t.bar.innerHTML);
  assert.ok(!/Smart Insights/.test(t.bar.innerHTML));
});
test('going straight back to the screen you just left counts as Back: no ping-pong between two screens', () => {
  const t = boot(); t.win.switchView('parentdesk'); t.win.switchView('admissions'); t.win.switchView('parentdesk');
  assert.ok(/Dashboard/.test(t.bar.innerHTML), 'stack unwound to the start instead of growing');
});
test('leaving Manage Student with Back closes the open profile so it opens on the list next time', () => {
  assert.ok(/admissionsView === 'profile' && typeof backFromProfile === 'function'\) backFromProfile\(\)/.test(src));
  assert.ok(/y: y0/.test(src), 'scroll position is remembered per screen');
});
done('back-nav');
