// Security policy in report-only mode: the old enforced policy stays, the stricter one only reports, reports are Admin-only and stripped of query strings.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const s = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
console.log('CSP report-only');
test('the existing enforced policy is unchanged and the stricter one is REPORT-ONLY (blocks nothing)', () => {
  assert.match(s, /setHeader\('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'"\)/);
  assert.match(s, /setHeader\('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY\)/);
  assert.doesNotMatch(s, /setHeader\('Content-Security-Policy', CSP_REPORT_ONLY\)/);
});
test('the policy keeps what the app needs: inline scripts, the CDNs, Google fonts, Razorpay, data/blob images', () => {
  const pol = s.slice(s.indexOf('const CSP_REPORT_ONLY'), s.indexOf('const app = express()'));
  assert.match(pol, /script-src 'self' 'unsafe-inline' https:\/\/cdnjs\.cloudflare\.com https:\/\/cdn\.jsdelivr\.net https:\/\/unpkg\.com https:\/\/checkout\.razorpay\.com/);
  assert.match(pol, /fonts\.googleapis\.com/); assert.match(pol, /fonts\.gstatic\.com/); assert.match(pol, /img-src 'self' data: blob: https:/); assert.match(pol, /report-uri \/api\/csp-report/);
  assert.doesNotMatch(pol, /unsafe-eval/);
});
test('reports: only signed-in users, rate-limited, addresses cut to origin+path, list capped, Admin-only read', () => {
  const a0 = s.indexOf('// ---------- Security-policy reports'), all = s.slice(a0, s.indexOf('// ---------- Full data export', a0));
  assert.match(all, /if \(!req\.authUser\) return res\.status\(204\)/); assert.match(all, /cspMinute\.n > 300/);
  assert.match(all, /u\.origin \+ u\.pathname/); assert.match(all, /list\.length < 100/);
  assert.match(all, /app\.get\('\/api\/csp-reports'[\s\S]{0,200}role !== 'Admin'/);
  assert.match(s, /app\.use\('\/api\/csp-report', express\.json\(\{ type: \[[^\]]*application\/csp-report/);
});
test('the report header is not added to API answers', () => { assert.match(s, /if \(!req\.path\.startsWith\('\/api\/'\)\) res\.setHeader\('Content-Security-Policy-Report-Only'/); });
done();
