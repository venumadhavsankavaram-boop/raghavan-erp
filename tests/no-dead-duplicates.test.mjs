// The old copies of these screens were removed; each must be defined once, so nobody edits a copy that never runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const dir = new URL('../public/modules/', import.meta.url);
const all = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => [f, fs.readFileSync(new URL(f, dir), 'utf8')]);
console.log('No dead duplicate screens');
for (const n of ['ftLatePreview', 'renderLateFeesTab', 'ivItemActions', 'ivItemCard', 'ivProductCard']) {
  test(n + ' is defined once', () => {
    const re = new RegExp('^(async )?function ' + n + '\\(', 'gm');
    const where = all.filter(([, s]) => re.test(s) && !(re.lastIndex = 0)).map(([f]) => f);
    assert.equal(where.length, 1, where.join(', '));
  });
}
done();
