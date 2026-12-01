// The phone bottom bar (teacher and parent) must not cover the profile card at the bottom of the side menu.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
for (const [file, cls] of [['public/modules/52-teacher-portal.js', 'tp-on'], ['public/modules/53-parent-portal-ui.js', 'pp-on']]) {
  test(file + ': side menu leaves room above the bottom bar', () => {
    const s = fs.readFileSync(file, 'utf8');
    assert.ok(s.includes('body.' + cls + ' .sidebar{padding-bottom:calc(78px + env(safe-area-inset-bottom)) !important;}'));
  });
}
test('teacher bottom bar: Me tab shows the notification count and the dock asks for a refresh', () => {
  const nc = fs.readFileSync('public/modules/32-notification-center.js', 'utf8');
  assert.ok(nc.includes('#tpDock button[data-v="myaccount"]') && nc.includes('nc-dock-badge') && nc.includes('window.ncBadgeRefresh = ncBadge'));
  assert.ok(fs.readFileSync('public/modules/52-teacher-portal.js', 'utf8').includes('window.ncBadgeRefresh'));
});
