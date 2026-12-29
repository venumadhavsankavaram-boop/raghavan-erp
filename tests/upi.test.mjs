// UPI payment claims: charge rule, safe defaults and the guards that stop false "I have paid" claims.   Run:  node tests/upi.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), ui = rd('public/modules/79-upi-pay.js'), idx = rd('public/index.html');
const a = server.indexOf('const UPI_KEY'), b = server.indexOf('let _upiCache');
assert.ok(a > 0 && b > a);
const ctx = { URLSearchParams }; vm.createContext(ctx); vm.runInContext(server.slice(a, b) + ';this.calc = upiCalcCharge; this.norm = upiNormalize; this.defs = upiDefaults; this.qlp = upiQrLinkProblem;', ctx);
const block = server.slice(server.indexOf('UPI payment claims (parents'), server.indexOf('// ---------- Exam plans'));
test('UPI is OFF by default and only an explicit true turns it on', () => {
  assert.equal(ctx.defs().enabled, false); assert.equal(ctx.norm({}).enabled, false);
  assert.equal(ctx.norm({ enabled: 'true' }).enabled, false); assert.equal(ctx.norm({ enabled: true }).enabled, true);
});
test('charge: none, percent, flat, min and max', () => {
  assert.equal(ctx.calc(1000, { mode: 'none' }, '2026-11-01'), 0);
  assert.equal(ctx.calc(1000, { mode: 'percent', percent: 1 }, '2026-11-01'), 10);
  assert.equal(ctx.calc(100, { mode: 'percent', percent: 1, min: 5 }, '2026-11-01'), 5);
  assert.equal(ctx.calc(10000, { mode: 'percent', percent: 1, max: 50 }, '2026-11-01'), 50);
  assert.equal(ctx.calc(1000, { mode: 'flat', flat: 7.5 }, '2026-11-01'), 7.5);
  assert.equal(ctx.calc(0, { mode: 'flat', flat: 7.5 }, '2026-11-01'), 0);
  assert.equal(ctx.calc(333, { mode: 'percent', percent: 0.35 }, '2026-11-01'), 1.17);
});
test('charge starts only from its effective date', () => {
  const c = { mode: 'flat', flat: 10, effectiveFrom: '2026-12-01' };
  assert.equal(ctx.calc(500, c, '2026-11-30'), 0); assert.equal(ctx.calc(500, c, '2026-12-01'), 10);
});
test('no charge up to a limit, then percent with a cap (bank-style MDR) or a small flat fee', () => {
  const mdr = { mode: 'percent', percent: 0.4, max: 300, freeUpTo: 2000 };
  assert.equal(ctx.calc(2000, mdr, '2026-11-01'), 0); assert.equal(ctx.calc(2001, mdr, '2026-11-01'), 8);
  assert.equal(ctx.calc(3000, mdr, '2026-11-01'), 12); assert.equal(ctx.calc(50000, mdr, '2026-11-01'), 200); assert.equal(ctx.calc(200000, mdr, '2026-11-01'), 300);
  const f5 = { mode: 'flat', flat: 5, freeUpTo: 2000 }; assert.equal(ctx.calc(1999, f5, '2026-11-01'), 0); assert.equal(ctx.calc(2500, f5, '2026-11-01'), 5);
  assert.equal(ctx.norm({ charge: { mode: 'percent', percent: 0.4, freeUpTo: 2000 } }).charge.freeUpTo, 2000);
});
test('bad charge settings are clamped to safe values', () => {
  const n = ctx.norm({ charge: { mode: 'bogus', percent: 999, flat: -5, effectiveFrom: 'soon' } });
  assert.equal(n.charge.mode, 'none'); assert.equal(n.charge.percent, 10); assert.equal(n.charge.flat, 0); assert.equal(n.charge.effectiveFrom, '');
});
test('only a real image can be stored as the QR', () => {
  assert.equal(ctx.norm({ qr: 'javascript:alert(1)' }).qr, '');
  assert.equal(ctx.norm({ qr: 'data:image/png;base64,AAAA' }).qr, 'data:image/png;base64,AAAA');
});
test('claims need a 12-digit UTR, a sane date and a unique UTR', () => {
  assert.ok(block.includes('/^\\d{12}$/')); assert.ok(block.includes("paidOn > today")); assert.ok(block.includes('utr_key')); assert.ok(block.includes('uq_upi_utr_key'));
  assert.ok(block.includes('payments WHERE ref = ${utr}'));
});
test('approval is locked, once only, needs a bank check and records the UTR on the receipt', () => {
  assert.ok(block.includes("withKeyLock('upiclaim:'")); assert.ok(block.includes("c.status !== 'submitted'")); assert.ok(block.includes('seenInBank'));
  assert.ok(block.includes("'UPI'")); assert.ok(block.includes('issueReceiptNumbers'));
});
test('an admin "viewing as" a parent cannot send or approve claims', () => {
  assert.ok(block.includes('!req.authUser.impersonatedBy')); assert.ok(/upiIsStaff = req => .*impersonatedBy/.test(block));
});
test('routes are registered before the SPA catch-all, and the page script is loaded', () => {
  assert.ok(server.indexOf("app.post('/api/upi/claims'") < server.indexOf('app.get(/.*/'));
  assert.ok(idx.includes('modules/79-upi-pay.js')); assert.ok(ui.includes('navUpiClaims'));
});
test('a parent can only claim for their own linked children, never fall back to another child', () => {
  assert.ok(block.includes('b.studentId ? kids.find(k => k.id === String(b.studentId)) : kids[0]'));
  assert.ok(block.includes("'That student is not linked to this login.'"));
});
test('the parent screen never trusts the client for the charge', () => {
  assert.ok(block.includes('upiCalcCharge(feeAmount, s.charge, paidOn)'));
});
const REAL = 'upi://pay?pa=9701424177@sbi&pn=RAGHAVAN%20E%20M%20HIGH%20SCHOOL&mc=7407&tr=&tn=&am=&cu=INR&url=&mode=02&purpose=00&orgid=159002&sign=MEUCIQD9slmw+dqQ6zai6zA5lRDzmxUKqHuYy3ssLQuklvz8TAIgX+frdrgJJ5jnbSDtTOHpklATPPAwAzgNOqHUUXGkVos=';
test('QR link: the school\'s own signed QR link is accepted, others are refused', () => {
  assert.equal(ctx.qlp(REAL, '9701424177@sbi'), '');
  assert.equal(ctx.qlp(REAL, '9701424177@SBI'), '');
  assert.match(ctx.qlp(REAL, 'other@sbi'), /different/);
  assert.match(ctx.qlp('https://evil.example/pay?pa=9701424177@sbi', '9701424177@sbi'), /does not look like/);
  assert.match(ctx.qlp('upi://pay?pa=9701424177@sbi&am=500', '9701424177@sbi'), /fixed amount/);
  assert.match(ctx.qlp('upi://pay?pn=shop', 'a@sbi'), /no UPI ID/);
});
test('QR link: saved when valid, dropped when it does not match, kept when not sent', () => {
  assert.equal(ctx.norm({ upiId: '9701424177@sbi', qrLink: REAL }).qrLink, REAL);
  assert.equal(ctx.norm({ upiId: 'new@sbi', qrLink: REAL }).qrLink, '');
  const old = ctx.norm({ upiId: '9701424177@sbi', qrLink: REAL });
  assert.equal(ctx.norm({ upiId: '9701424177@sbi' }, old).qrLink, REAL);
  assert.equal(ctx.norm({ upiId: '9701424177@sbi', qrLink: '' }, old).qrLink, '');
  assert.equal(ctx.defs().qrLink, '');
});
test('QR link: parent screen uses it, hides the home-made link when a QR picture exists, offers Save QR; server refuses bad links with a clear error', () => {
  assert.ok(ui.includes("pset.qrLink ? pset.qrLink : 'upi://pay?pa='"));
  assert.ok(ui.includes("showLink = mobile && (pset.qrLink || (pset.upiId && !pset.qr))"));
  assert.ok(ui.includes('download="School-fee-QR.jpg"'));
  assert.ok(server.includes("qrLink: s.qrLink || ''"));
  assert.ok(server.includes('upiQrLinkProblem(body.qrLink.trim()'));
});
done();
