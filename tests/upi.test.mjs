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
const ps = ui.indexOf('/*SHOT_PARSE_START*/'), pe = ui.indexOf('/*SHOT_PARSE_END*/');
const pctx = {}; vm.createContext(pctx); vm.runInContext(ui.slice(ps, pe) + ';this.parse = parseShotText;', pctx);
test('screenshot reader: finds the 12-digit UTR next to its label, ignores other numbers', () => {
  const r = pctx.parse('Payment Successful\n₹5,020\nPaid to RAGHAVAN E M HIGH SCHOOL\nTransaction ID T2612291130123456789012\nUTR: 641234567890\n29 Dec 2026', 5020);
  assert.equal(r.utr, '641234567890'); assert.equal(r.amountOk, true); assert.equal(r.failed, false);
  assert.equal(pctx.parse('UPI Ref No: 412345678901', 0).utr, '412345678901');
  assert.equal(pctx.parse('UPI transaction ID\n412345678901\nGoogle transaction ID CICAgIDxxxx', 0).utr, '412345678901');
});
test('screenshot reader: finds the amount even when the rupee sign is misread', () => {
  assert.equal(pctx.parse('Payment Successful\nZ5,020\nUTR\n641234567890', 5020).amountOk, true);
  assert.equal(pctx.parse('Payment Successful\nZ4,000\nUTR\n641234567890', 5020).amountOk, null);
});
test('screenshot reader: refuses to guess when unsure, flags failures and wrong amounts', () => {
  assert.equal(pctx.parse('ref 111111111111 and also 222222222222', 0).utr, '');
  assert.equal(pctx.parse('ref 111111111111 and also 222222222222', 0).many, true);
  assert.equal(pctx.parse('phone 9701424177 no long number', 0).utr, '');
  assert.equal(pctx.parse('Payment failed. Money will be refunded. UTR 641234567890', 0).failed, true);
  assert.equal(pctx.parse('Payment successful ₹4,000 UTR 641234567890', 5020).amountOk, false);
  assert.equal(pctx.parse('1234567890123', 0).utr, '');
});
test('screenshot reader: only fills the box, never submits; works without lookbehind (older iPhones)', () => {
  assert.ok(ui.includes("$('upUtr').value = r.utr"));
  assert.ok(!ui.slice(ps, pe).includes('(?<'));
  assert.ok(server.includes('https://cdn.jsdelivr.net",'));
});
test('screenshot reader: reads the payment date in common phone formats, ignores future or old dates', () => {
  const d = new Date(Date.now() + 5.5 * 3600000 - 2 * 86400000); const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, dd = d.getUTCDate();
  const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1]; const iso = y + '-' + String(m).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  assert.equal(pctx.parse(`Paid\n${dd} ${M} ${y}, 11:27 AM\nUTR 641234567890`, 0).date, iso);
  assert.equal(pctx.parse(`${M} ${dd}, ${y} 11:27 am UTR 641234567890`, 0).date, iso);
  assert.equal(pctx.parse(`${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y} UTR 641234567890`, 0).date, iso);
  assert.equal(pctx.parse('01 Jan 2020 UTR 641234567890', 0).date, '');
  assert.equal(pctx.parse('31/02/2026 UTR 641234567890', 0).date, '');
  assert.equal(pctx.parse('UTR 641234567890', 0).date, '');
});
test('simple parent flow: all dues pre-selected, auto-advance after the UPI app, screenshot first, one Send button', () => {
  assert.ok(ui.includes('due: Math.round((r.outstanding + r.lateFee) * 100) / 100, on: true,'));
  assert.ok(ui.includes("document.addEventListener('visibilitychange', goBack)"));
  assert.ok(ui.includes('Add payment screenshot'));
  assert.ok(ui.includes("id=\"upShowManual\""));
  assert.ok(!ui.includes('id="upSure"'));
});
test('screenshot picture: white behind transparent PNGs, bigger copy for reading text, blank pictures are caught', () => {
  assert.ok(ui.includes("cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height)"));
  assert.ok(ui.includes('compress(f, 2000, true)'));
  assert.ok(ui.includes('await mostlyBlank(state.shot)'));
});
test('pick up where you stopped: a started payment is remembered 3 days, offered on the Fees page, cleared when sent', () => {
  assert.ok(ui.includes("localStorage.setItem(draftKey(s)"));
  assert.ok(ui.includes('3 * 86400000'));
  assert.ok(ui.includes("id=\"upContinue\""));
  assert.ok(ui.includes('if(draft){ state.step = 3; step3(draft.total); } else step1();'));
  assert.ok(ui.includes('refCode });\n          clearDraft(s);'));
});
test('share to the app: manifest share_target, service worker keeps the picture, app loads it into the screenshot step', () => {
  const man = JSON.parse(rd('public/manifest.json'));
  assert.equal(man.share_target.action, '/share-target'); assert.equal(man.share_target.method, 'POST');
  assert.equal(man.share_target.params.files[0].name, 'shot');
  const sw = rd('public/sw-v2.js');
  assert.ok(sw.includes("pathname === '/share-target'") && sw.includes("form.get('shot')") && sw.includes("'/?upiShare=1'"));
  assert.ok(sw.includes("k !== 'upi-share'"));
  const srv = server;
  assert.ok(srv.includes("app.post('/share-target'"));
  assert.ok(ui.includes("caches.open('upi-share')") && ui.includes('if(sharedShot){ const b = sharedShot; sharedShot = null; onShot(b); }'));
});
done();
