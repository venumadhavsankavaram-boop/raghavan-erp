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
