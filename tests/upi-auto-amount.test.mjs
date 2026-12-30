// Optional "amount filled in" UPI button + Copy amount. Admin switch, default OFF.
import fs from 'fs';
const r = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const m = r('public/modules/79-upi-pay.js'), s = r('server.js');
let pass = 0, fail = 0; const t = (n, ok) => { console.log((ok ? '  ok   ' : '  FAIL ') + n); ok ? pass++ : fail++; };
t('setting defaults OFF on the server', /requireScreenshot: false, autoAmount: false/.test(s));
t('only an explicit true switches it on', s.includes('autoAmount: b.autoAmount === true'));
t('parents are told the setting', s.includes('autoAmount: s.autoAmount === true'));
t('Admin has a checkbox for it and saves it', m.includes('id="stAmt"') && m.includes("autoAmount: $('stAmt').checked"));
t('amount link carries amount, reference and no bank signature', /amtLink = 'upi:\/\/pay\?pa='[\s\S]{0,300}&am=' \+ total\.toFixed\(2\)[\s\S]{0,120}&tr=/.test(m) && !/amtLink[^\n]*sign=/.test(m));
t('the amount button shows only when the switch is ON; the normal button always stays', m.includes('showLink && pset.autoAmount') && m.includes('qrLink ? pset.qrLink'));
t('Copy amount button always shown', m.includes('id="upCopyAmt"') && m.includes('navigator.clipboard.writeText(total.toFixed(2))'));
t('both links return the parent to the screenshot step', m.includes("querySelectorAll('#upStep a[href^=\"upi:\"]')"));
console.log(`upi-auto-amount: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
