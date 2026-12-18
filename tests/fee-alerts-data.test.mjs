import fs from 'node:fs'; import assert from 'node:assert/strict';
const src = fs.readFileSync(new URL('../public/modules/99-fee-alerts.js', import.meta.url), 'utf8');
let n = 0; const ok = (m, f) => { f(); n++; console.log('  ok   ' + m); };
ok('popup waits for payments, discounts/extras and the instalment schedule', () => { for (const k of ["'payments'", "'feeExtras'", "'feeSchedule'"]) assert.ok(src.includes(k), k); });
ok('popup never shows from half-loaded data', () => { assert.match(src, /if\(!feeReady\) return;\s*\/\/ never guess/); });
ok('banner also waits for the data', () => { assert.match(src, /if\(!feeReady\) return;\n\s*const s = me\(\); const d = feeDueSnapshot/); });
console.log('Fee alerts data: ' + n + ' passed');
