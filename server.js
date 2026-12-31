/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
// Express server for Render — serves the ERP's static files AND handles
// every /api/* request, using the exact same tested resource-handling logic
// that ran on Vercel. Only the "wrapper" around it changed: Vercel routed
// dynamically via api/[resource].js; here, Express does the same job via
// an explicit route parameter (req.params.resource instead of
// req.query.resource) — every SIMPLE_RESOURCES / HYBRID_RESOURCES config
// and every custom handler function below is unchanged from what was
// already tested and confirmed working.

import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import { AsyncLocalStorage } from 'async_hooks';
import zlib from 'zlib';
import bcrypt from 'bcryptjs';
import { sql, nextDocSeq, reserveDocSeqRange, insertNotificationEventIfNew, addColumnIfMissing, createIndexIfMissing, pingDb } from './db.js';
import webpush from 'web-push';
// Fleet reporting + support-login — see ../reporting-client/ for the
// canonical copies and full wiring docs (also README.md, "Reporting
// Client"). Both are opt-in and fail silent: with VENDOR_DASHBOARD_URL /
// VENDOR_SCHOOL_ID / VENDOR_API_KEY unset (the default for a school not
// yet added to the vendor dashboard), this does nothing at all.
import { startVendorReporting, reportVendorError, isAccessSuspended, getModuleAccess, addonOn } from './vendor-reporting.js';
import * as scoutsAddon from './addons/scouts-guides.js';
import * as copyRules from './inventory-copy-rules.js';
import * as refundRules from './fee-refund-rules.js';
import * as payrollRules from './payroll-rules.js';
import * as leaveRules from './student-leave-rules.js';
import * as examSchedRules from './exam-schedule-rules.js';
import * as certReqRules from './certificate-request-rules.js';
import * as ptmRules from './ptm-rules.js';
import * as libSelfRules from './library-self-rules.js';
import * as dataExport from './data-export-rules.js';
import * as pdlRules from './parent-download-rules.js';
import * as glanceRules from './today-glance-rules.js';
import * as conflictRules from './edit-conflict-rules.js';
import * as tripRules from './transport-trip-rules.js';
import * as followupAddon from './addons/followup-hub.js';
import * as learnAddon from './addons/learning-support-v2.js';
import * as biometricAddon from './addons/biometric.js';
import * as appraisalAddon from './addons/teacher-appraisal-v2.js';
import * as retentionAddon from './addons/admissions-retention.js';
import * as spokenAddon from './addons/spoken-english.js';
import * as helperAddon from './addons/helper-app.js';
import * as hwMarks from './homework-marks.js';
// Optional add-ons (not part of any standard module): each one is a single file in ./addons/ and is switched on per school by the SVM EdTech Admin.
const ADDONS = [scoutsAddon.ADDON, followupAddon.ADDON, biometricAddon.ADDON, appraisalAddon.ADDON, retentionAddon.ADDON, helperAddon.ADDON, spokenAddon.ADDON, learnAddon.ADDON];
const addonForKv = (key) => ADDONS.find(a => a.kvKeys.includes(key));
const addonForModule = (k) => ADDONS.find(a => a.moduleKey === k);
const addonForScript = (f) => ADDONS.find(a => a.scripts.includes(f));
import { handleVendorSupportLogin } from './vendor-support-login.js';
import { newTotpSecret, checkTotp, otpauthUrl, newRecoveryCodes, hashCode, newEmailCode, smtpConfigured, maskEmail, looksLikeEmail, sendMail } from './twofa.js';
startVendorReporting();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Hosts the app really uses: fonts (Google), script libraries (cdnjs / jsDelivr / unpkg), Razorpay checkout.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
  "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "connect-src 'self' https://*.razorpay.com https://cdn.jsdelivr.net",
  "frame-src 'self' https://*.razorpay.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-ancestors 'self'", "base-uri 'self'", "object-src 'none'", "form-action 'self'",
  "report-uri /api/csp-report",
].join('; ');
const app = express();
// "Share to this app" (see manifest.json share_target and sw.js). The service worker normally handles this itself;
// if it was not active yet, just open the app instead of showing an error. The picture is never read or stored here.
app.post('/share-target', (req, res) => { req.resume(); res.redirect(303, '/'); });
app.disable('x-powered-by');
// Browser safety headers on every response. Deliberately modest so nothing in the app breaks:
// no other site may put the ERP inside a frame (clickjacking), files are never "guessed" as another type,
// and forms/base tags can only point back at this site. HSTS is added only when the request came over HTTPS.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'");
  // A stricter policy, in REPORT-ONLY mode: the browser blocks nothing, it only reports what the stricter rules would have blocked
  // (to /api/csp-report, shown to the Admin). The pages use many inline click handlers, so inline scripts must stay allowed;
  // this limits where scripts, fonts, frames and connections may come from. It is switched to enforcing only after the reports come back clean.
  if (!req.path.startsWith('/api/')) res.setHeader('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY);
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});
// Default body-size limit (100kb) is far too small the moment any record
// carries a photo or document as a base64 data URL (website gallery photos,
// student/staff photos, ID card photos, admit-card signatures, admin
// downloads) — those routinely run several hundred KB to a few MB once
// base64-encoded. Under the old default, a POST/PUT carrying one of those
// was rejected by this middleware with 413 Payload Too Large before it ever
// reached a route handler; the client didn't check the response status (see
// the matching index.html fix), so it looked like a normal save while
// nothing was actually written to the database.
//
// One route needs the opposite treatment: /api/admission-inquiries is the
// only endpoint the public school website can POST to with zero login of
// any kind (see WEBSITE_CORS_RULES below) — it's a plain text form (a
// name, an email, a phone number, a note), so it never needs anything
// close to 25mb. Registering a small-limit JSON parser for that one path
// first means it — and only it — gets capped at 20kb; body-parser marks
// the body as already-parsed, so the 25mb parser below skips it and still
// applies normally to every other route. This keeps a stray or malicious
// caller from using the one unauthenticated write endpoint in the app to
// stuff giant payloads into the database.
app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '200kb' }));
app.use('/api/admission-inquiries', express.json({ limit: '20kb' }));
app.use('/api/csp-report', express.json({ type: ['application/csp-report', 'application/json', 'application/reports+json'], limit: '20kb' }));
app.use('/api/alumni-submit', express.json({ limit: '20kb' }));
// The website's enquiry form is open to the whole internet, so it is throttled: a few per visitor per hour and a
// school-wide ceiling per hour, so a script cannot fill the database with junk.
const inquiryHits = new Map(); let inquiryGlobal = { n: 0, since: Date.now() };
app.use('/api/admission-inquiries', (req, res, next) => {
  if (req.method !== 'POST') return next();
  const now = Date.now();
  if (now - inquiryGlobal.since > 3600000) inquiryGlobal = { n: 0, since: now };
  const fwd = req.headers['x-forwarded-for']; const ip = (fwd ? String(fwd).split(',').pop().trim() : '') || req.socket.remoteAddress || 'x';
  const rec = inquiryHits.get(ip) || { n: 0, since: now };
  if (now - rec.since > 3600000) { rec.n = 0; rec.since = now; }
  rec.n++; inquiryHits.set(ip, rec); inquiryGlobal.n++;
  if (inquiryHits.size > 5000) inquiryHits.clear();
  if (rec.n > 15 || inquiryGlobal.n > 300) return res.status(429).json({ error: 'Too many enquiries just now. Please try again in a little while, or call the school office.' });
  next();
});
app.use(express.json({ limit: '25mb' }));

// ---------- Problem alerts: tell the Admin when the server fails ----------
// Every response with status 500+ is recorded (what was being done + the reason, never request data),
// shown under Admin Tools -> "Server problems", and — at most once per half hour for the same problem and
// six per hour overall — sent to every Admin's bell / phone, so a failure is heard about before a teacher
// reports it. It is also forwarded to the vendor dashboard (a no-op unless that is configured).
const errCtx = new AsyncLocalStorage();
const origConsoleError = console.error.bind(console);
console.error = (...a) => {
  origConsoleError(...a);
  try {
    const st = errCtx.getStore();
    if (st && st.notes.length < 3) st.notes.push(a.map(x => (x && x.message) ? x.message : (typeof x === 'string' ? x : '')).filter(Boolean).join(' ').slice(0, 220));
  } catch (_) {}
};
let serverErrors = null;            // [{ at, sig, where, status, message, count }]
let errWriteTimer = null;
const errAlertedAt = new Map();     // signature -> last alert time
let errAlertHour = [];              // recent alert timestamps
async function loadServerErrors() {
  if (serverErrors) return serverErrors;
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'error-log'`;
    let v = r[0] && r[0].value; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
    serverErrors = Array.isArray(v) ? v : [];
  } catch (e) { serverErrors = []; }
  return serverErrors;
}
function saveServerErrorsSoon() {
  if (errWriteTimer) return;
  errWriteTimer = setTimeout(async () => {
    errWriteTimer = null;
    try { await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('error-log', ${JSON.stringify((serverErrors || []).slice(0, 50))}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`; } catch (e) { /* best effort */ }
  }, 5000);
}
function errRouteOf(req) {
  return req.method + ' ' + String(req.path || '').replace(/\/[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*/g, '/:id').slice(0, 80);
}
// A missed error must not silently kill the server or go unnoticed: log it and raise the same "ERP problem" alert.
process.on('unhandledRejection', (reason) => {
  try { console.error('unhandledRejection:', reason); recordServerProblem({ method: 'BACKGROUND', path: '/server' }, 500, 'Background error: ' + String((reason && reason.message) || reason)).catch(() => {}); } catch (_) { /* never throw from here */ }
});
process.on('uncaughtException', (err) => {
  try { console.error('uncaughtException:', err); recordServerProblem({ method: 'BACKGROUND', path: '/server' }, 500, 'Server error: ' + String((err && err.message) || err)).catch(() => {}); } catch (_) { /* never throw from here */ }
});
async function recordServerProblem(req, status, message) {
  try {
    const list = await loadServerErrors();
    const where = errRouteOf(req);
    const sig = where + '|' + status + '|' + String(message).slice(0, 60);
    const now = new Date().toISOString();
    const hit = list.find(x => x.sig === sig);
    if (hit) { hit.count = (hit.count || 1) + 1; hit.at = now; list.splice(list.indexOf(hit), 1); list.unshift(hit); }
    else list.unshift({ at: now, sig, where, status, message: String(message).slice(0, 220), count: 1 });
    if (list.length > 50) list.length = 50;
    saveServerErrorsSoon();
    // throttle the alert
    const t = Date.now();
    errAlertHour = errAlertHour.filter(x => t - x < 3600000);
    if ((errAlertedAt.get(sig) || 0) > t - 1800000 || errAlertHour.length >= 6) return;
    errAlertedAt.set(sig, t); errAlertHour.push(t);
    if (errAlertedAt.size > 200) for (const [k, v] of errAlertedAt) if (v < t - 1800000) errAlertedAt.delete(k);
    const admins = await sql`SELECT id FROM users WHERE role = 'Admin' AND deleted_at IS NULL`;
    for (const a of admins) {
      await sendPushToUser(a.id, { tag: 'system_problem', title: '⚠️ ERP problem detected', body: `${where} failed${message ? ': ' + String(message).slice(0, 120) : ''}. See Admin Tools → Server problems.`, url: '/' }).catch(() => {});
    }
  } catch (e) { origConsoleError('recordServerProblem failed:', e && e.message); }
}
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  errCtx.run({ notes: [] }, () => {
    res.on('finish', () => {
      if (res.statusCode < 500 || res.statusCode === 501) return;
      const st = errCtx.getStore();
      const message = (st && st.notes[0]) || 'Server error';
      recordServerProblem(req, res.statusCode, message);
      try { reportVendorError(new Error(errRouteOf(req) + ' -> ' + res.statusCode + ': ' + message), { route: req.path }); } catch (_) {}
    });
    next();
  });
});


// The public school website (a separate static site, on its own domain) talks to
// this ERP straight over the network for a handful of resources — it isn't hosted
// on the same origin, so the browser needs an explicit CORS allowance for each one.
// Listed per-resource (not the whole /api/*) so the rest of the API — which
// includes things like user records — stays inaccessible to any other site's
// frontend code. Methods are scoped to what the website actually does with each:
// it only submits inquiries (POST), and only reads everything else (GET).
// Per-deployment value — set the WEBSITE_ORIGIN environment variable to this
// school's public website URL (e.g. https://<school>-website.onrender.com).
// Deliberately env-driven rather than hardcoded: this file is the shared ERP
// template every school's Render service runs unmodified, so nothing here
// should need a code edit per school. Left unset, these four endpoints simply
// get no CORS header — the website's calls to them will fail closed (safe
// default) until WEBSITE_ORIGIN is configured, rather than silently allowing
// the wrong (or no) origin.
const WEBSITE_ORIGIN = process.env.WEBSITE_ORIGIN || '';
const WEBSITE_CORS_RULES = {
  '/api/admission-inquiries': 'POST, OPTIONS',
  '/api/comms-messages': 'GET, OPTIONS',
  '/api/website-gallery': 'GET, OPTIONS',
  '/api/school-info': 'GET, OPTIONS',
  '/api/website-extras': 'GET, OPTIONS',
  '/api/site-visit': 'POST, OPTIONS',
  '/api/alumni-submit': 'POST, OPTIONS',
  '/api/site-visits': 'GET, OPTIONS',
};
// WEBSITE_ORIGIN may list several origins separated by commas, and the bare
// and "www." forms of each are always treated as the same site, so a visitor
// who types www.<school>.com gets the same live notices as one on <school>.com.
const WEBSITE_ORIGINS = (() => {
  const set = new Set();
  String(WEBSITE_ORIGIN).split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean).forEach(o => {
    set.add(o);
    const m = o.match(/^(https?:\/\/)(www\.)?(.+)$/i);
    if (m) { set.add(m[1] + m[3]); set.add(m[1] + 'www.' + m[3]); }
  });
  return set;
})();
app.use((req, res, next) => {
  const allowedMethods = WEBSITE_CORS_RULES[req.path];
  const origin = req.headers.origin;
  if (allowedMethods && origin && WEBSITE_ORIGINS.has(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Vary', 'Origin');
    res.header('Access-Control-Allow-Methods', allowedMethods);
    res.header('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
// ---------- Cross-site request guard ----------
// A page on another website must not be able to make a signed-in person's browser change ERP data (the cookie is SameSite=Lax already; this is a
// second lock). For every request that changes something (POST / PUT / PATCH / DELETE to /api): the browser itself says where the request came from.
// Same site, or no browser involved (the biometric bridge, Razorpay, curl) = allowed. Another website = refused. The public website forms are exempt.
// The Admin can switch it off (Configuration) if some unusual setup gets blocked.
// CSRF-GUARD-START
let csrfGuardEnabled = true;
function hostOf(u) { try { return new URL(u).host.toLowerCase(); } catch (_) { return ''; } }
function csrfBlocked(req) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return false;
  if (!String(req.path || '').startsWith('/api/')) return false;
  if (WEBSITE_CORS_RULES[req.path]) return false;                 // the school website's own forms are meant to come from another origin
  if (!/(^|;\s*)sid=/.test(String(req.headers.cookie || ''))) return false;   // no ERP sign-in cookie sent = nothing a forged page could borrow (key-based vendor / bridge / webhook calls)
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (sfs === 'same-origin' || sfs === 'none') return false;       // modern browsers: the request really came from this site (or from the person typing)
  if (sfs === 'cross-site') return true;                           // modern browsers: it came from another website
  const origin = req.headers.origin;
  if (!origin) return false;                                       // no browser origin = not a browser form post (bridge, webhook, scripts)
  if (origin === 'null') return true;                              // a sandboxed / data: page posting from nowhere
  const oh = hostOf(origin);
  if (!oh) return false;
  const mine = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).map(h => String(h).split(',')[0].trim().toLowerCase());
  return !mine.includes(oh);                                       // same-site subdomain or older browser: the Origin must be this very site
}
// CSRF-GUARD-END
const csrfBlockSeen = new Map();
app.use((req, res, next) => {
  if (!csrfGuardEnabled || !csrfBlocked(req)) return next();
  const ip = (req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : '') || req.socket.remoteAddress || '';
  const last = csrfBlockSeen.get(ip) || 0;
  if (Date.now() - last > 60 * 1000) { csrfBlockSeen.set(ip, Date.now()); try { auditNote('(unknown)', '-', 'NOTE', 'CSRF_BLOCKED', req.path, `blocked ${req.method} ${req.path} from ${req.headers.origin || req.headers['sec-fetch-site'] || 'another site'}`, ip); } catch (_) {} }
  if (csrfBlockSeen.size > 2000) csrfBlockSeen.clear();
  return res.status(403).json({ error: 'This request came from another website, so it was blocked for your safety.', code: 'cross_site_blocked' });
});

// Express sets an ETag on every JSON response by default. Without an explicit
// Cache-Control telling it otherwise, a browser (mobile Safari/Chrome in
// particular, and any page restored from the back/forward cache) can treat
// that ETag as licence to reuse a previously-cached /api/* response instead
// of hitting the network — which is exactly the "refreshed many times, still
// shows old numbers" symptom. ERP data must always be live, so every API
// response is marked non-cacheable; this runs before any route handler, so
// it applies uniformly without touching each one individually.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// sql (tagged-template and sql.query(text, params) forms) now comes from
// ./db.js, a MySQL-backed shim written for the GoDaddy hosting migration —
// see that file's header comment for what it does and doesn't paper over.

// A request header value that came from decodeURIComponent-encoded text
// (see the client's actorHeaders() helper) — falls back to the raw value
// if it isn't actually encoded, so this never throws on a header some
// other caller (e.g. a script, not this app's own UI) sent unencoded.
function decodeHeaderValue(v) {
  if (!v) return '';
  try { return decodeURIComponent(String(v)); } catch (e) { return String(v); }
}

// ---------- Schema bootstrap ----------
// Every table this app needs, created only if missing. This means standing the
// whole ERP up against a brand-new, completely empty Postgres database (a
// fresh Neon project, for a future re-install) is just: set DATABASE_URL and
// start the server — no separate schema.sql to run by hand, no migration
// step to remember. It's a no-op against the current live database (every
// one of these tables already exists there), so this changes nothing about
// how the app behaves today; it only matters the day this ever needs to be
// stood up again from scratch. Column types are the ones this app's own
// read/write code already expects (JSONB where the code does `::jsonb`
// casts and reads the result back as a real array/object; TEXT — not DATE —
// for date-shaped fields, since a couple of them are legitimately sent as an
// empty string before they're filled in, e.g. a discount's approval date
// before it's approved).
// ---------- MySQL migration notes ----------
// Converted from the original Postgres/Neon schema for the GoDaddy MySQL
// migration: TEXT id/foreign-key-ish columns that are a PRIMARY KEY, part of
// a UNIQUE constraint, or indexed below became VARCHAR(191) (MySQL can't key
// a plain TEXT column without an explicit prefix length; 191 is the standard
// safe max under utf8mb4's 767-byte default index-key limit) — every other
// TEXT column (free text, base64 photos/attachments, etc.) is untouched.
// JSONB -> JSON, TIMESTAMPTZ -> DATETIME, NUMERIC -> DECIMAL(14,2),
// BIGSERIAL -> BIGINT AUTO_INCREMENT, now() -> CURRENT_TIMESTAMP. MySQL has
// no `IF NOT EXISTS` for ADD COLUMN / CREATE INDEX it's safe to rely on
// across versions, so those went through addColumnIfMissing()/
// createIndexIfMissing() (see db.js) instead, which swallow the
// "already exists" error the same IF NOT EXISTS was there to avoid.
// A TEXT/BLOB/JSON column also can't take a plain literal DEFAULT on real
// MySQL (unlike MariaDB, which allows it as an extension — this passed
// local MariaDB testing and only surfaced once deployed against actual
// MySQL) — MySQL 8.0.13+ requires it be written as an *expression* default
// instead, which just means wrapping the literal in parentheses:
// `DEFAULT ('value')`. Every TEXT/JSON column below that needs a default
// uses that form (see purge_reason, status x2, and every `JSON ... DEFAULT
// ('{}'/'[]')` column) for exactly this reason.
async function ensureSchema() {
  await sql`CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(191) PRIMARY KEY, name TEXT, username VARCHAR(191), password TEXT, role TEXT,
    linked_student_id TEXT, recovery_code TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Soft delete: a deleted user's row stays put with deleted_at set, instead
  // of being erased outright. This closes two real gaps found after an
  // actual incident — a hard DELETE gave no way back if it was a mistake,
  // and deleting your own logged-in account left that session looking
  // "still logged in" until it naturally expired, since nothing previously
  // re-checked the user still existed mid-session. See handleUsers below
  // for the restore path, the self-delete/last-admin guards, and the
  // immediate session wipe that now comes with every delete.
  await addColumnIfMissing('users', 'deleted_at DATETIME');
  // Who actually pulled the trigger on the soft delete, for the audit trail
  // shown in Recently Deleted and carried into purge_log if it's ever
  // permanently removed (see purgeExpiredTrash / the PUT ?purge=1 branch
  // below). Null for rows soft-deleted before this column existed.
  await addColumnIfMissing('users', 'deleted_by TEXT');
  await addColumnIfMissing('users', 'deleted_by_name TEXT');
  // Two-step sign-in (Admin / Principal). Deliberately NOT in SIMPLE_RESOURCES.users.fields, so these
  // secrets can never be sent to a browser by the generic users API.
  await addColumnIfMissing('users', 'twofa_method VARCHAR(10)');
  await addColumnIfMissing('users', 'totp_secret VARCHAR(64)');
  await addColumnIfMissing('users', 'twofa_email VARCHAR(191)');
  await addColumnIfMissing('users', 'twofa_recovery TEXT');
  await addColumnIfMissing('users', 'twofa_last_step BIGINT');
  await addColumnIfMissing('users', 'must_change_password TINYINT DEFAULT 0');
  // Starting password written on a printed login slip; cleared the moment the parent sets their own. Never sent by the generic users API.
  await addColumnIfMissing('users', 'initial_pw VARCHAR(100)');
  await addColumnIfMissing('users', 'first_login_at DATETIME NULL');
  await addColumnIfMissing('users', 'last_login_at DATETIME NULL');
  await addColumnIfMissing('users', 'last_seen_at DATETIME NULL');
  await addColumnIfMissing('users', 'installed_at DATETIME NULL');
  await addColumnIfMissing('users', 'sibling_ids TEXT NULL');
  // A user's own "My Account" profile photo (base64 data URL, capped at 2MB
  // client-side — see PHOTO_UPLOAD_MAX_BYTES in index.html, well under this
  // server's 25mb JSON body limit). This column didn't exist before, so the
  // photo was silently accepted by the PUT /api/users write and then
  // silently dropped — SIMPLE_RESOURCES.users.fields didn't know about it
  // either, so it was never even in the SQL column list — meaning it never
  // persisted and vanished on the very next login/page load.
  await addColumnIfMissing('users', 'photo LONGTEXT');
  await sql`CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(191) PRIMARY KEY, receipt_no TEXT, student_id VARCHAR(191), student_name TEXT, category TEXT, mode TEXT,
    amount DECIMAL(14,2) DEFAULT 0, discount DECIMAL(14,2) DEFAULT 0, instalment TEXT, date VARCHAR(32), note TEXT,
    class_at_payment TEXT, extra_fee_name TEXT, extra_fee_id TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Void/refund columns didn't exist when this table was first created —
  // same gap as the 'users.photo' column above: the frontend's voidPayment()
  // and openRefundPaymentModal() have always set p.voided/voidType/voidReason/
  // voidedBy/voidedAt on the in-memory record and PUT it to /api/payments,
  // but with no matching column AND no matching entry in
  // SIMPLE_RESOURCES.payments.fields below, the generic PUT handler's column
  // whitelist silently dropped every one of those fields — the write
  // returned 200 OK, the UI looked like it worked, and the very next GET
  // (or the next page load) came back with the payment still unvoided. Void
  // and Refund have therefore never actually persisted, in any environment.
  await addColumnIfMissing('payments', 'voided BOOLEAN DEFAULT false');
  await addColumnIfMissing('payments', 'void_type TEXT');
  await addColumnIfMissing('payments', 'void_reason TEXT');
  await addColumnIfMissing('payments', 'void_history TEXT');   // JSON log of restore / reason-edit actions (Deleted Items page)
  await addColumnIfMissing('payments', 'voided_by TEXT');
  // TEXT, not DATETIME: the frontend always sends a full ISO timestamp
  // string (new Date().toISOString()), and simpleToAppShape() below only
  // reformats an actual Date instance (truncating it to a bare date) — a
  // DATETIME column would come back from the driver as a Date object and
  // silently lose the time-of-day on every read. approved_date/requested_date
  // on student_discounts use the same TEXT-for-timestamp-strings approach.
  await addColumnIfMissing('payments', 'voided_at TEXT');
  // Fee Pro: payment details (cheque / reference / deposit account / cashier).
  await addColumnIfMissing('payments', 'cheque_no TEXT');
  await addColumnIfMissing('payments', 'cheque_bank TEXT');
  await addColumnIfMissing('payments', 'cheque_date VARCHAR(32)');
  await addColumnIfMissing('payments', 'cheque_status VARCHAR(32)');
  await addColumnIfMissing('payments', 'cheque_status_date VARCHAR(64)');
  await addColumnIfMissing('payments', 'cheque_note TEXT');
  await addColumnIfMissing('payments', 'ref TEXT');
  await addColumnIfMissing('payments', 'bank_account_id TEXT');
  await addColumnIfMissing('payments', 'collected_by TEXT');
  // Year-end fee record: one row per student each time they are promoted or
  // graduated, frozen at that moment (what was billed, discounted, paid, left
  // unpaid and how much of that was carried into the next class). It lets the
  // fee page and the parent portal show every earlier academic year after the
  // live ledger has moved on to the new class.
  await sql`CREATE TABLE IF NOT EXISTS fee_year_history (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), student_name TEXT, academic_year VARCHAR(32), class_name TEXT, section TEXT,
    billed DECIMAL(14,2) DEFAULT 0, discount DECIMAL(14,2) DEFAULT 0, paid DECIMAL(14,2) DEFAULT 0, balance DECIMAL(14,2) DEFAULT 0,
    carried DECIMAL(14,2) DEFAULT 0, carried_as TEXT, outcome VARCHAR(32), moved_to TEXT, date VARCHAR(32), by_user TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS student_discounts (
    id VARCHAR(191) PRIMARY KEY, batch_id VARCHAR(191), student_id VARCHAR(191), type TEXT, applies_to TEXT, mode TEXT,
    value DECIMAL(14,2) DEFAULT 0, note TEXT, status TEXT, requested_by TEXT, requested_role TEXT, requested_date TEXT,
    approver_id TEXT, approver_name TEXT, approved_by TEXT, approved_date TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS student_extra_fees (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), name TEXT, amount DECIMAL(14,2) DEFAULT 0, paid BOOLEAN DEFAULT false,
    paid_amount DECIMAL(14,2) DEFAULT 0, date TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Fee Pro: late-fee / opening-balance markers on extra fees, and the concession rule behind a discount.
  await addColumnIfMissing('student_extra_fees', 'kind VARCHAR(32)');
  await addColumnIfMissing('student_extra_fees', 'late_key VARCHAR(191)');
  await addColumnIfMissing('student_extra_fees', 'assessed_by TEXT');
  await addColumnIfMissing('student_extra_fees', 'added_by TEXT');
  await addColumnIfMissing('student_discounts', 'rule_id VARCHAR(191)');
  await addColumnIfMissing('student_discounts', 'cancelled_by TEXT');
  await addColumnIfMissing('student_discounts', 'cancelled_date TEXT');
  await sql`CREATE TABLE IF NOT EXISTS attendance_records (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), date VARCHAR(32), status TEXT,
    session VARCHAR(20), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS holidays (
    id VARCHAR(191) PRIMARY KEY, date TEXT, name TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // One holiday list for the whole ERP (Attendance + Exams share it). type/note are new; the old
  // separate Exam Holidays list (kv_store 'exam-holidays') is merged in once, then kept as a backup key.
  await addColumnIfMissing('holidays', 'type VARCHAR(40) NULL');
  await addColumnIfMissing('holidays', 'note TEXT NULL');
  try {
    const legacy = await sql`SELECT value FROM kv_store WHERE \`key\` = 'exam-holidays'`;
    if (legacy.length) {
      let arr = legacy[0].value;
      if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { arr = []; } }
      if (Array.isArray(arr)) {
        let moved = 0;
        for (const h of arr) {
          const d = h && String(h.date || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) continue;
          const have = await sql`SELECT 1 FROM holidays WHERE date = ${d} LIMIT 1`;
          if (have.length) continue;
          await sql`INSERT INTO holidays (id, date, name, type, note) VALUES (${d}, ${d}, ${String(h.name || 'Holiday').slice(0, 200)}, ${String(h.type || 'Custom').slice(0, 40)}, ${String(h.note || '').slice(0, 500)})`;
          moved++;
        }
        if (moved) console.log('[holidays] merged ' + moved + ' exam holiday(s) into the shared holiday list');
      }
      await sql`DELETE FROM kv_store WHERE \`key\` = 'exam-holidays-legacy'`;
      await sql`UPDATE kv_store SET \`key\` = 'exam-holidays-legacy' WHERE \`key\` = 'exam-holidays'`;
    }
  } catch (e) { console.error('[holidays] legacy exam-holiday merge skipped:', e.message); }
  await sql`CREATE TABLE IF NOT EXISTS exam_results (
    id VARCHAR(191) PRIMARY KEY, exam_id VARCHAR(191), student_id VARCHAR(191), subject TEXT, marks DECIMAL(10,2), absent BOOLEAN DEFAULT false,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Written / Internal split of `marks` (marks stays the TOTAL, so every report keeps working).
  await addColumnIfMissing('exam_results', 'written_marks DECIMAL(10,2) NULL');
  await addColumnIfMissing('exam_results', 'internal_marks DECIMAL(10,2) NULL');
  try { await marksFinalCutoff(); } catch (e) { /* stored once; marks saved before this moment keep the old 24h rule */ }
  await sql`CREATE TABLE IF NOT EXISTS staff_attendance_records (
    id VARCHAR(191) PRIMARY KEY, staff_id VARCHAR(191), date VARCHAR(32), status TEXT,
    session VARCHAR(20), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Raw log of every punch the on-site biometric bridge has ever forwarded
  // (see the "Biometric attendance" section below) — kept even for
  // unmatched device user IDs so the Admin's Biometric Sync tab can show
  // them and prompt a mapping fix, and even for matched ones that didn't
  // end up changing staff_attendance_records (e.g. a second punch the same
  // day). id is deterministic (device serial + device user id + timestamp)
  // so the bridge can safely resend the same punch without double-logging.
  await sql`CREATE TABLE IF NOT EXISTS biometric_punches (
    id VARCHAR(191) PRIMARY KEY, device_serial TEXT, device_user_id TEXT, punched_at DATETIME,
    staff_id TEXT, staff_name TEXT, matched BOOLEAN DEFAULT false, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Staff leave applications. A request covers either a full-day date range
  // (from_date..to_date, session NULL) or a single half-day (from_date ==
  // to_date, session = 'Morning'/'Afternoon') — see handleStaffLeaveRequests
  // below for how each shape is written into staff_attendance_records once
  // approved. Deliberately its own table (not another kv_store blob) so it
  // can be role-filtered and approved server-side the same safe way
  // deletion_requests is, rather than trusting the client to set its own
  // status.
  await sql`CREATE TABLE IF NOT EXISTS staff_leave_requests (
    id VARCHAR(191) PRIMARY KEY, staff_id VARCHAR(191), staff_name TEXT,
    from_date VARCHAR(32), to_date VARCHAR(32), session VARCHAR(20), reason TEXT,
    status VARCHAR(20) NOT NULL DEFAULT ('Pending'),
    requested_by TEXT, requested_by_name TEXT, requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by TEXT, decided_by_name TEXT, decided_at DATETIME, decision_note TEXT
  )`;
  // first_part = 'Afternoon' when a multi-day leave starts at lunch (teacher attended the morning);
  // last_part = 'Morning' when the person is back for the afternoon on the last day. NULL = whole day.
  await addColumnIfMissing('staff_leave_requests', 'first_part VARCHAR(12)');
  await addColumnIfMissing('staff_leave_requests', 'last_part VARCHAR(12)');
  await createIndexIfMissing('idx_staff_leave_requests_staff_id', 'staff_leave_requests', 'staff_id');
  await createIndexIfMissing('idx_staff_leave_requests_status', 'staff_leave_requests', 'status');
  // Parent leave notes: a parent tells the school their child will be away; the class teacher / Principal / Admin answers. See student-leave-rules.js.
  await sql`CREATE TABLE IF NOT EXISTS student_leave_notes (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), student_name TEXT, class_name VARCHAR(191), section VARCHAR(191),
    from_date VARCHAR(32), to_date VARCHAR(32), days INT, reason TEXT,
    status VARCHAR(20) NOT NULL DEFAULT ('Pending'),
    requested_by VARCHAR(191), requested_by_name TEXT, requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by TEXT, decided_by_name TEXT, decided_at DATETIME, decision_note TEXT
  )`;
  await createIndexIfMissing('idx_student_leave_notes_student', 'student_leave_notes', 'student_id');
  await createIndexIfMissing('idx_student_leave_notes_status', 'student_leave_notes', 'status');
  // Parent-teacher meetings (PTM): the Admin opens a meeting day, a parent books one slot with the class teacher. See ptm-rules.js.
  await sql`CREATE TABLE IF NOT EXISTS ptm_events (
    id VARCHAR(191) PRIMARY KEY, title TEXT, event_date VARCHAR(10), start_time VARCHAR(5), end_time VARCHAR(5), slot_minutes INT,
    venue TEXT, note TEXT, classes JSON NOT NULL DEFAULT ('[]'), status VARCHAR(12) NOT NULL DEFAULT ('Draft'),
    created_by TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, opened_at DATETIME
  )`;
  // slot_key / student_key are filled only while a booking is active (NULL once cancelled), and are UNIQUE, so two parents can never
  // hold the same slot and one child can never hold two slots in the same meeting, even if two taps arrive at the same moment.
  await sql`CREATE TABLE IF NOT EXISTS ptm_bookings (
    id VARCHAR(191) PRIMARY KEY, event_id VARCHAR(191) NOT NULL, student_id VARCHAR(191), student_name TEXT, class_name VARCHAR(191), section VARCHAR(191),
    teacher_staff_id VARCHAR(191), teacher_name TEXT, slot_start VARCHAR(5), status VARCHAR(12) NOT NULL DEFAULT ('Booked'),
    booked_by VARCHAR(191), booked_by_name TEXT, booked_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, marked_by_name TEXT, marked_at DATETIME, teacher_note TEXT,
    slot_key VARCHAR(255) NULL, student_key VARCHAR(255) NULL,
    UNIQUE KEY uq_ptm_slot (slot_key), UNIQUE KEY uq_ptm_student (student_key)
  )`;
  await createIndexIfMissing('idx_ptm_bookings_event', 'ptm_bookings', 'event_id');
  // Library self-service: a parent asks the library to keep a book aside. open_key is filled only while the request is open (NULL once closed)
  // and is UNIQUE, so a child can never have two open requests for the same book, even if two taps arrive at the same moment.
  await sql`CREATE TABLE IF NOT EXISTS library_requests (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, student_name TEXT, class_name VARCHAR(191), section VARCHAR(191),
    book_id VARCHAR(191) NOT NULL, book_title TEXT, book_author TEXT, shelf_location TEXT, status VARCHAR(12) NOT NULL DEFAULT ('Requested'),
    requested_by VARCHAR(191), requested_by_name TEXT, requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by VARCHAR(191), decided_by_name TEXT, decided_at DATETIME, hold_until VARCHAR(10), decision_note TEXT,
    open_key VARCHAR(255) NULL, UNIQUE KEY uq_library_request_open (open_key)
  )`;
  await createIndexIfMissing('idx_library_requests_student', 'library_requests', 'student_id');
  await createIndexIfMissing('idx_library_requests_status', 'library_requests', 'status');
  // Notice read receipts: one row per notice per child, written when the family opens the notice in the app (never by 'view as').
  await sql`CREATE TABLE IF NOT EXISTS comms_message_reads (
    message_id VARCHAR(191) NOT NULL, student_id VARCHAR(191) NOT NULL, user_id VARCHAR(191), read_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (message_id, student_id)
  )`;
  // Parent certificate requests: a parent asks for a certificate; the office issues it as usual, then marks the request Ready. See certificate-request-rules.js.
  await sql`CREATE TABLE IF NOT EXISTS certificate_requests (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), student_name TEXT, class_name VARCHAR(191), section VARCHAR(191),
    cert_type VARCHAR(32), purpose TEXT, status VARCHAR(20) NOT NULL DEFAULT ('Pending'),
    requested_by VARCHAR(191), requested_by_name TEXT, requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by TEXT, decided_by_name TEXT, decided_at DATETIME, decision_note TEXT, issued_serial TEXT
  )`;
  await createIndexIfMissing('idx_certificate_requests_student', 'certificate_requests', 'student_id');
  await createIndexIfMissing('idx_certificate_requests_status', 'certificate_requests', 'status');
  // Parent downloads: every receipt / marks-card copy a parent takes gets a code; the office can look the code up. See parent-download-rules.js.
  await sql`CREATE TABLE IF NOT EXISTS parent_download_log (
    id VARCHAR(16) PRIMARY KEY, check_code VARCHAR(12) NOT NULL, kind VARCHAR(12) NOT NULL, student_id VARCHAR(191) NOT NULL,
    ref VARCHAR(191) NOT NULL, user_id VARCHAR(191), user_name VARCHAR(191), created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_pdl_student', 'parent_download_log', 'student_id');
  await createIndexIfMissing('idx_pdl_user', 'parent_download_log', 'user_id');
  // Fee reminders: a log of every WhatsApp reminder the office opened, so the same parent is not reminded twice by mistake.
  await sql`CREATE TABLE IF NOT EXISTS fee_reminder_log (
    id VARCHAR(191) PRIMARY KEY,
    student_id VARCHAR(191) NOT NULL,
    amount DECIMAL(12,2) NOT NULL DEFAULT 0,
    channel VARCHAR(20) NOT NULL DEFAULT 'whatsapp',
    sent_by VARCHAR(191),
    sent_by_name VARCHAR(191),
    sent_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_fee_reminder_student', 'fee_reminder_log', 'student_id');
  await sql`CREATE TABLE IF NOT EXISTS admission_inquiries (
    id VARCHAR(191) PRIMARY KEY, parent_name TEXT, parent_email TEXT, parent_phone TEXT, student_name TEXT,
    applying_grade TEXT, notes TEXT, submitted_date TEXT, status VARCHAR(191), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS website_gallery (
    id VARCHAR(191) PRIMARY KEY, data_url LONGTEXT, category VARCHAR(191), caption TEXT, uploaded_date TEXT, uploaded_by TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS students (
    id VARCHAR(191) PRIMARY KEY, first_name TEXT, last_name TEXT, class_name TEXT, section TEXT, status TEXT,
    admission_no TEXT, extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Same soft-delete treatment as users — see the ALTER TABLE users comment
  // above and HYBRID_RESOURCES.students' softDelete flag below.
  await addColumnIfMissing('students', 'deleted_at DATETIME');
  // Same audit-trail columns as users above — recorded by
  // handleDeletionRequests' final-approval branch (the only place
  // deleted_at is ever set on a student), so Recently Deleted can show who
  // actually gave that final approval, and purge_log can carry it forward.
  await addColumnIfMissing('students', 'deleted_by TEXT');
  await addColumnIfMissing('students', 'deleted_by_name TEXT');
  // Twice-daily (morning/afternoon) attendance — added on an already-live
  // database via addColumnIfMissing rather than the CREATE TABLE above, which
  // only applies to a fresh install. NULL/'' on an existing row means it was
  // marked before this feature shipped; every stats function in the app
  // (computeAttendanceStats, computeStaffAttendanceStats,
  // monthlyAttendanceTrend, staffAttendanceCountInMonth) treats a sessionless
  // row as a full day (weight 2, matching one row per session) so historical
  // attendance % is unaffected by this migration — see attSessionWeight() in
  // index.html.
  await addColumnIfMissing('attendance_records', 'session VARCHAR(20)');
  await addColumnIfMissing('staff_attendance_records', 'session VARCHAR(20)');
  await addColumnIfMissing('staff_attendance_records', 'duty_note VARCHAR(200)');   // "On Duty": present, but away on school work (meeting, office work) - the reason
  // A student record is never deleted on a single click — see
  // HYBRID_RESOURCES.students' deleteViaApprovalOnly flag and
  // handleDeletionRequests below. Getting from "requested" to "actually
  // deleted" takes THREE different people's say-so: whoever files the
  // request, then a first Admin/Principal approval, then a second
  // Admin/Principal approval — no one may fill more than one of those
  // three roles for the same request, Admin included. Nothing here is
  // erased until both approvals land — the actual removal still lands on
  // the same reversible deleted_at soft-delete above, never a hard DELETE.
  await sql`CREATE TABLE IF NOT EXISTS deletion_requests (
    id VARCHAR(191) PRIMARY KEY, resource TEXT NOT NULL, record_id TEXT NOT NULL, record_label TEXT, reason TEXT,
    requested_by TEXT, requested_by_name TEXT, requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(191) NOT NULL DEFAULT 'Pending',
    first_approved_by TEXT, first_approved_by_name TEXT, first_approved_at DATETIME,
    decided_by TEXT, decided_by_name TEXT, decided_at DATETIME, decision_note TEXT
  )`;
  await createIndexIfMissing('idx_deletion_requests_status', 'deletion_requests', 'status');
  // Certificate register — every Study/Transfer Certificate issued is logged
  // here with a snapshot of the student's details at the moment of issue
  // (so a later data correction never rewrites what an already-printed
  // certificate said) and a sequential per-type, per-year serial number.
  // This is what makes "we can still prove what we issued and when" true
  // even long after a student has left — see handleCertificates below.
  await sql`CREATE TABLE IF NOT EXISTS certificates_issued (
    id VARCHAR(191) PRIMARY KEY, type TEXT NOT NULL, serial_no TEXT NOT NULL,
    resource VARCHAR(191) NOT NULL, record_id VARCHAR(191) NOT NULL, snapshot JSON NOT NULL DEFAULT ('{}'),
    conduct TEXT, purpose TEXT, academic_year TEXT,
    issued_by TEXT, issued_by_name TEXT, issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // details: a free-form JSONB bag for fields specific to newer certificate
  // types (Transfer's date-of-leaving/reason/promotion/working-days/dues,
  // Character's remarks, Migration's destination board, etc.) — added this
  // way rather than a dedicated column per field so a future certificate
  // type never needs its own migration.
  await addColumnIfMissing('certificates_issued', "details JSON NOT NULL DEFAULT ('{}')");
  await createIndexIfMissing('idx_certificates_issued_record', 'certificates_issued', 'resource, record_id');
  // Recycle-bin retention: a soft-deleted row (students/users — see
  // PURGEABLE_RESOURCES below) doesn't sit in Recently Deleted forever.
  // purgeExpiredTrash() removes it for good once it's older than
  // TRASH_RETENTION_DAYS, and an Admin/Principal can also remove it sooner
  // by hand from Recently Deleted ("Delete Permanently"). Either way, since
  // the row itself is about to be gone for good, this is the only lasting
  // record that it ever existed and was deleted — who deleted it, who (if
  // anyone) purged it early, and when. Mirrors how Salesforce's Recycle
  // Bin / Google Workspace's deleted-user retention / GitHub's deleted-repo
  // window all work: soft-delete now, hard-delete later on a timer, with a
  // paper trail either way.
  await sql`CREATE TABLE IF NOT EXISTS purge_log (
    id VARCHAR(191) PRIMARY KEY, resource VARCHAR(191) NOT NULL, record_id VARCHAR(191) NOT NULL, record_label TEXT,
    deleted_at DATETIME, deleted_by_name TEXT,
    purge_reason TEXT NOT NULL DEFAULT ('manual'),
    purged_by TEXT, purged_by_name TEXT, purged_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_purge_log_resource', 'purge_log', 'resource, record_id');
  // One row per "Reset School Data" hard wipe (see WIPE_TABLES / the
  // /api/vendor/wipe-data route far below) — this table is itself never
  // wiped, so the fact that a wipe happened, when, by whom, and how many
  // rows of each kind it removed survives forever, even though the wiped
  // data itself doesn't. Deliberately stores only counts, never the
  // records themselves (those exist only in the one-time backup handed
  // back to the vendor dashboard at wipe time).
  await sql`CREATE TABLE IF NOT EXISTS wipe_log (
    id VARCHAR(191) PRIMARY KEY, wiped_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    vendor_admin_name TEXT, counts JSON NOT NULL DEFAULT ('{}')
  )`;
  await sql`CREATE TABLE IF NOT EXISTS staff (
    id VARCHAR(191) PRIMARY KEY, first_name TEXT, last_name TEXT, department TEXT, designation TEXT, status TEXT,
    staff_id TEXT, extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS staff_payroll (
    id VARCHAR(191) PRIMARY KEY, staff_id VARCHAR(191), month TEXT, status TEXT,
    extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS comms_messages (
    id VARCHAR(191) PRIMARY KEY, extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS rooms (
    id VARCHAR(191) PRIMARY KEY, extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS exam_hall_tickets (
    id VARCHAR(191) PRIMARY KEY, extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS exam_room_config (
    id VARCHAR(191) PRIMARY KEY, extra JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS subjects (
    id VARCHAR(191) PRIMARY KEY, name TEXT, code TEXT, class_name TEXT,
    sections JSON NOT NULL DEFAULT ('[]'), section_staff JSON NOT NULL DEFAULT ('{}'),
    staff_ids JSON NOT NULL DEFAULT ('[]'), countable BOOLEAN DEFAULT true, elective BOOLEAN DEFAULT false,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS exam_defs (
    id VARCHAR(191) PRIMARY KEY, name TEXT, exam_type TEXT, start_date TEXT, end_date TEXT,
    class_subjects JSON NOT NULL DEFAULT ('{}'), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Exam schedule publishing: NULL status = published (exams made before this existed). 'schedule_sig' = what parents/teachers were last told.
  await addColumnIfMissing('exam_defs', 'schedule_status VARCHAR(12)');
  await addColumnIfMissing('exam_defs', 'schedule_published_at VARCHAR(40)');
  await addColumnIfMissing('exam_defs', 'schedule_sig JSON');
  await sql`CREATE TABLE IF NOT EXISTS custom_roles (
    id VARCHAR(191) PRIMARY KEY, name TEXT, permissions JSON NOT NULL DEFAULT ('{}'),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS fee_structure (
    class_name VARCHAR(191) PRIMARY KEY, admission DECIMAL(14,2) DEFAULT 0, fee DECIMAL(14,2) DEFAULT 0,
    bus DECIMAL(14,2) DEFAULT 0, stock DECIMAL(14,2) DEFAULT 0
  )`;
  await sql`CREATE TABLE IF NOT EXISTS attendance_settings (
    id INT PRIMARY KEY, threshold DECIMAL(6,2) DEFAULT 75, working_days JSON NOT NULL DEFAULT ('[1,2,3,4,5,6]')
  )`;
  await addColumnIfMissing('attendance_settings', 'single_from VARCHAR(5)');
  await addColumnIfMissing('attendance_settings', 'single_to VARCHAR(5)');
  await addColumnIfMissing('attendance_settings', 'single_set TINYINT DEFAULT 0');
  // 'single' = always one session a day, 'double' = always Morning + Afternoon, NULL/'auto' = follow the date range above.
  await addColumnIfMissing('attendance_settings', 'session_mode VARCHAR(8)');
  await sql`CREATE TABLE IF NOT EXISTS school_info (
    id INT PRIMARY KEY, data JSON NOT NULL DEFAULT ('{}')
  )`;
  // One row per numbering series per period (e.g. series='income_voucher',
  // period='26-27') — see the "Document numbering" section below for how
  // this is used. Deliberately its own tiny table (not a kv_store entry):
  // issuing a number is a single atomic operation against one row here
  // (see db.js's nextDocSeq — a MySQL LAST_INSERT_ID(expr) trick replacing
  // Postgres's UPDATE...RETURNING, since MySQL has no RETURNING), which
  // serializes correctly under concurrent requests. kv_store's whole-value
  // PUT (see handleKv below) has no such guarantee — two staff saving a
  // voucher at the same moment could both compute the same "next" number
  // and silently overwrite each other, which is exactly the bug this table
  // exists to close.
  await sql`CREATE TABLE IF NOT EXISTS doc_counters (
    series VARCHAR(191) NOT NULL, period VARCHAR(191) NOT NULL, next_seq INT NOT NULL DEFAULT 1,
    PRIMARY KEY (series, period)
  )`;
  // doc_number_log / doc_gap_notes (voucher register) are created by ensureRegisterTables() below —
  // on boot here AND again on first use, so the register works even if a boot step above fails.
  await ensureRegisterTables().catch(err => console.error('register tables:', err.message));
  // Accounting: Income (Receipt) and Payment vouchers. These used to live as
  // a single JSON blob per school in kv_store (acct-income / acct-expenses)
  // — every save round-tripped the ENTIRE list, so two staff saving around
  // the same moment could each overwrite the other's entry with no error or
  // warning. Real tables + voucher_no UNIQUE fix both that and the
  // duplicate-numbering problem at once. migrateAccountingFromKv() below
  // copies over anything already recorded the old way, once, at boot.
  // cost_center is a SEPARATE dimension from category: category is the
  // account head (Salaries, Donation, ...); cost_center is the segment this
  // money belongs to (Transport, Inventory, Hostel, School Fees/General) —
  // so income and expenditure can be compared segment-by-segment (e.g. "is
  // running the bus profitable") independently of what account head it's
  // filed under.
  await sql`CREATE TABLE IF NOT EXISTS acct_income (
    id VARCHAR(191) PRIMARY KEY, voucher_no VARCHAR(191) UNIQUE, date VARCHAR(32), category TEXT, cost_center TEXT, amount DECIMAL(14,2) DEFAULT 0,
    party TEXT, mode TEXT, reference_no TEXT, description TEXT, added_by TEXT,
    voided BOOLEAN NOT NULL DEFAULT false, void_reason TEXT, voided_by TEXT, voided_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await sql`CREATE TABLE IF NOT EXISTS acct_expenses (
    id VARCHAR(191) PRIMARY KEY, voucher_no VARCHAR(191) UNIQUE, date VARCHAR(32), category TEXT, cost_center TEXT, amount DECIMAL(14,2) DEFAULT 0,
    party TEXT, mode TEXT, reference_no TEXT, description TEXT, added_by TEXT,
    voided BOOLEAN NOT NULL DEFAULT false, void_reason TEXT, voided_by TEXT, voided_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await addColumnIfMissing('acct_income', 'void_history TEXT');
  await addColumnIfMissing('acct_expenses', 'void_history TEXT');
  // A Payment Voucher that is not an expense (a staff salary advance): kind + the account it debits + the advance it belongs to.
  await addColumnIfMissing('acct_expenses', 'kind VARCHAR(32)');
  await addColumnIfMissing('acct_expenses', 'debit_account_key VARCHAR(191)');
  await addColumnIfMissing('acct_expenses', 'ref_id VARCHAR(191)');
  // A Student/Parent login reaching out to their Class Teacher, a specific
  // Subject Teacher, or Management (Admin/Principal) with a concern.
  // recipient_staff_id is the resolved staff.id for class_teacher/
  // subject_teacher (resolved client-side, the same way the rest of the app
  // already looks up a class/subject teacher — see classTeacherClass and
  // subjectStaffForSection in index.html); it's left null for management,
  // since that's a whole role rather than one specific person. subject_name
  // is only meaningful for subject_teacher (a student may have several). A
  // concern gets at most one reply — reply_* stays null until a staff member
  // answers, at which point status flips from 'open' to 'resolved'.
  await sql`CREATE TABLE IF NOT EXISTS student_concerns (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), student_name TEXT, class_name TEXT, section TEXT,
    recipient_type VARCHAR(191), recipient_staff_id VARCHAR(191), recipient_name TEXT, subject_name TEXT,
    message TEXT, status TEXT NOT NULL DEFAULT ('open'),
    reply_message TEXT, replied_by TEXT, replied_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Whether a concern is actually solved is a separate decision from
  // whether it's been replied to — a teacher might reply "will check and get
  // back" without the matter being resolved yet, or resolve something over a
  // phone call with no reply logged at all. resolved_at/resolved_by are
  // reset to null on reopening rather than kept as history, so the badge
  // shown always reflects the current solved state, not every past toggle.
  // Uses addColumnIfMissing since student_concerns already existed in
  // production before this pair of columns was added.
  await addColumnIfMissing('student_concerns', 'resolved_at DATETIME');
  await addColumnIfMissing('student_concerns', 'resolved_by TEXT');
  // A Student/Parent login submitting completed homework or holiday work to
  // their Class Teacher, a Subject Teacher, or Management. homework_id is an
  // optional link back to an existing kv_store homeworkItems entry (see
  // index.html's HOMEWORK_KEY) — left blank for holiday/other work that was
  // never listed as a homework item in the first place. attachment is an
  // optional base64 data URL, same convention as every other file upload in
  // this app (no separate object storage). status starts 'submitted' and
  // becomes 'reviewed' once a staff member leaves feedback.
  await sql`CREATE TABLE IF NOT EXISTS student_submissions (
    id VARCHAR(191) PRIMARY KEY, student_id VARCHAR(191), student_name TEXT, class_name TEXT, section TEXT,
    recipient_type VARCHAR(191), recipient_staff_id VARCHAR(191), recipient_name TEXT, subject_name TEXT,
    homework_id TEXT, title TEXT, description TEXT, attachment LONGTEXT,
    status TEXT NOT NULL DEFAULT ('submitted'),
    feedback TEXT, reviewed_by TEXT, reviewed_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Widened from a single `attachment` to a JSONB array of {name, dataUrl}
  // so a submission can carry more than one file (a scan of several
  // worksheet pages, or a worksheet plus a cover note) — same base64
  // data-URL convention as every other upload in this app, just several of
  // them per row instead of one. `attachment` (singular) stays on the table
  // for any row saved before this existed; the app reads `attachments` first
  // and falls back to wrapping `attachment` for those older rows.
  await addColumnIfMissing('student_submissions', "attachments JSON NOT NULL DEFAULT ('[]')");
  // Free-text so a teacher can enter "8/10", "A", "18/20" etc. rather than
  // being forced into one grading scale — this is a lightweight per-item
  // note, not the school's real gradebook (that's Exams & Marks). status
  // gains a third value, 'resubmit', alongside the existing 'submitted' and
  // 'reviewed' — set by the same PUT .../review endpoint, just with
  // { status: 'resubmit' } instead of leaving it to default to 'reviewed'.
  await addColumnIfMissing('student_submissions', 'marks TEXT');
  // Homework/holiday-work items assigned by a teacher — migrated off the
  // kv_store whole-blob (index.html's old HOMEWORK_KEY under
  // OBJECT_BACKED_KEYS) to a real table, the same move Accounting and this
  // submissions table already made, for the same reason: a real row per item
  // is what lets it carry file attachments and drive a notify-on-assign push
  // (see notifyHomeworkAssigned below), neither of which a shared JSON blob
  // can do safely. attachments is the same {name, dataUrl} JSON-array
  // convention as student_submissions.attachments above. section blank means
  // "every section of that class" (see index.html's Assign Homework modal).
  await sql`CREATE TABLE IF NOT EXISTS homework_items (
    id VARCHAR(191) PRIMARY KEY, class_name TEXT, section TEXT, subject TEXT, title TEXT, description TEXT,
    assigned_date TEXT, due_date TEXT, staff_id VARCHAR(191), attachments JSON NOT NULL DEFAULT ('[]'),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME
  )`;
  await createIndexIfMissing('idx_homework_items_created_at', 'homework_items', 'created_at');
  // Daily homework marking + the two per-homework switches (see homework-marks.js).
  await hwMarks.ensureSchema(sql, addColumnIfMissing);
  // The generic key/value table backs every module that doesn't need its own
  // dedicated table with real columns — Inventory, Timetable, Library, Transport,
  // Hostel, Accounting, Fee/Exam sub-settings, Report Template signatures, Class
  // & Section setup, Pending Approvals, and a few others (see index.html's
  // OBJECT_BACKED_KEYS registrations for the full list). Each round-trips its
  // whole current value as JSON, keyed by the same string the module already
  // uses as its storage key, rather than needing one more hand-built table.
  // Public-website visitor counter: one row per day, nothing about the visitor is stored.
  await sql`CREATE TABLE IF NOT EXISTS site_visits (day CHAR(10) PRIMARY KEY, n BIGINT NOT NULL DEFAULT 0)`;
  await sql`CREATE TABLE IF NOT EXISTS kv_store (
    \`key\` VARCHAR(191) PRIMARY KEY, value JSON NOT NULL DEFAULT ('{}'), updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Who changed what, when. One row per successful write (POST/PUT/DELETE)
  // to any /api/:resource endpoint, written centrally by the main dispatcher
  // rather than by each individual handler — see the comment there. Actor
  // fields are self-reported by the browser (no server-side sessions exist
  // yet to read them from authoritatively), so treat this as "what the app
  // told us happened," same trust level as everything else here today —
  // still genuinely useful for spotting an accidental bulk-delete or
  // tracking down when a record last changed.
  await sql`CREATE TABLE IF NOT EXISTS audit_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, actor_name TEXT, actor_role TEXT, method TEXT, resource VARCHAR(191),
    record_id TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;

  // One row per signed-in browser session. `id` is a SHA-256 hash of the
  // random token actually sent to the browser (in an httpOnly cookie) —
  // never the raw token itself — so reading this table (a backup export, a
  // database console, a leaked dump) can't be turned into a working login
  // cookie for anyone. See the "Session-based authentication" section below
  // for how this is created, checked, and expired.
  await sql`CREATE TABLE IF NOT EXISTS sessions (
    id VARCHAR(191) PRIMARY KEY, user_id VARCHAR(191), role TEXT, name TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL
  )`;
  await addColumnIfMissing('sessions', 'must_change TINYINT DEFAULT 0');
  await addColumnIfMissing('sessions', 'impersonated_by VARCHAR(191)');
  await addColumnIfMissing('sessions', 'pair_key VARCHAR(64)');
  await sql`CREATE TABLE IF NOT EXISTS password_reset_requests (
    id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(191), username VARCHAR(191), status VARCHAR(16) DEFAULT 'pending',
    ip VARCHAR(64), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, resolved_at DATETIME NULL
  )`;

  // One row per browser/device a Parent or Student login has granted Web
  // Push permission on (a login can have several — phone + laptop, say).
  // endpoint is the unique push service URL the browser handed back from
  // pushManager.subscribe(); p256dh/auth are that subscription's own
  // encryption keys, both required to encrypt a push payload for it. See
  // the "Notifications: Web Push + WhatsApp" section below for how these
  // are written (POST /api/push/subscribe) and used (sendPushToUser).
  // endpoint is VARCHAR(700) rather than TEXT so it can carry a UNIQUE
  // constraint directly (MySQL can't key a plain TEXT/BLOB column) — push
  // service endpoint URLs run well under that in practice.
  await sql`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id VARCHAR(191) NOT NULL, endpoint VARCHAR(700) NOT NULL UNIQUE,
    p256dh TEXT NOT NULL, auth TEXT NOT NULL, user_agent TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  // Every notification this app ever raises (fee due, exam schedule, a
  // circular, homework assigned, attendance, a leave decision, an approval
  // waiting on Admin/Principal...) gets a row here for the specific login(s)
  // it's for, regardless of whether Web Push is even configured — this is
  // what makes the in-app bell always work, where before every notify*
  // function silently did nothing at all once webPushConfigured() was
  // false (see the old comment on that function). Web Push, when
  // configured, is now just a second delivery channel on top of this, not
  // the only one. `url` is where clicking the notification should go (a
  // view name switchView() already understands, e.g. '/?view=noticeboard');
  // `type` is a short tag ('fee_due','exam_schedule','circular','homework',
  // 'attendance','leave_decision','approval',...) the bell UI groups/icons by.
  await sql`CREATE TABLE IF NOT EXISTS user_notifications (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id VARCHAR(191) NOT NULL, type VARCHAR(64) NOT NULL DEFAULT ('general'),
    title TEXT, body TEXT, url TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at DATETIME
  )`;
  await createIndexIfMissing('idx_user_notifications_user_id', 'user_notifications', 'user_id, created_at');

  // Idempotency log for notifications that a repeated check could otherwise
  // send more than once — right now just the fee-due reminders (the daily
  // scheduler re-evaluates every active student every run) and "results
  // published" (every individual mark save re-checks whether the student's
  // full subject set is now complete). A payment or an attendance mark is
  // its own one-off event and never re-fires, so those aren't logged here.
  // (student_id, kind, ref_key) is unique so a second attempt at the same
  // notification is a no-op (see db.js's insertNotificationEventIfNew,
  // MySQL's INSERT IGNORE standing in for Postgres's ON CONFLICT DO NOTHING),
  // not a duplicate row.
  await sql`CREATE TABLE IF NOT EXISTS notification_events (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, student_id VARCHAR(191) NOT NULL, kind VARCHAR(191) NOT NULL, ref_key VARCHAR(191) NOT NULL,
    sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (student_id, kind, ref_key)
  )`;
  await sql`CREATE TABLE IF NOT EXISTS study_material (
    id VARCHAR(191) PRIMARY KEY, class_name VARCHAR(191) NOT NULL, section VARCHAR(191) NOT NULL DEFAULT '', subject VARCHAR(191), title TEXT, description TEXT,
    file_name TEXT, mime VARCHAR(100), size_bytes INT, file_data LONGTEXT, staff_id VARCHAR(191), staff_name TEXT, visible_from DATE NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME NULL
  )`;
  await createIndexIfMissing('idx_study_material_class', 'study_material', 'class_name, section');
  await sql`CREATE TABLE IF NOT EXISTS exam_plans (
    id VARCHAR(191) PRIMARY KEY, exam_id VARCHAR(191), exam_name TEXT, class_name VARCHAR(191) NOT NULL, section VARCHAR(191) NOT NULL DEFAULT '', subject VARCHAR(191),
    syllabus TEXT, max_marks INT, exam_date DATE NULL, start_time VARCHAR(10), duration_min INT NULL, instructions TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'Submitted', staff_id VARCHAR(191), staff_name TEXT, created_by_user_id VARCHAR(191), review_note TEXT, reviewed_by TEXT,
    reviewed_at DATETIME NULL, submitted_at DATETIME NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_exam_plans_class', 'exam_plans', 'class_name, section');
  await sql`CREATE TABLE IF NOT EXISTS online_exams (
    id VARCHAR(191) PRIMARY KEY, title TEXT, class_name VARCHAR(191) NOT NULL, section VARCHAR(191) NOT NULL DEFAULT '', subject VARCHAR(191), instructions TEXT,
    duration_min INT NOT NULL DEFAULT 30, start_ms BIGINT NOT NULL DEFAULT 0, end_ms BIGINT NOT NULL DEFAULT 0, total_marks DOUBLE NOT NULL DEFAULT 0, questions LONGTEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'Submitted', staff_id VARCHAR(191), staff_name TEXT, created_by_user_id VARCHAR(191), review_note TEXT, reviewed_by TEXT,
    reviewed_at DATETIME NULL, results_released TINYINT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_online_exams_class', 'online_exams', 'class_name, section');
  await sql`CREATE TABLE IF NOT EXISTS online_attempts (
    id VARCHAR(191) PRIMARY KEY, exam_id VARCHAR(191) NOT NULL, student_id VARCHAR(191) NOT NULL, started_ms BIGINT NOT NULL DEFAULT 0, deadline_ms BIGINT NOT NULL DEFAULT 0,
    submitted_ms BIGINT NULL, answers LONGTEXT, auto_score DOUBLE NOT NULL DEFAULT 0, manual_scores LONGTEXT, total DOUBLE NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'InProgress', leaves INT NOT NULL DEFAULT 0, UNIQUE (exam_id, student_id)
  )`;
  await addColumnIfMissing('online_exams', 'show_key TINYINT NOT NULL DEFAULT 0');

  // ---------- Indexes ----------
  // The tables above are all read by student_id / staff_id / username / date
  // lookups constantly (a student's fee history, a staff member's payroll
  // months, attendance for one student across a year, the login lookup on
  // every sign-in) — without an index the database has to scan the whole
  // table for each of those. createIndexIfMissing() makes this idempotent
  // and safe to run on every boot, same as the CREATE TABLE statements
  // above. Non-unique on purpose: this is a performance fix, not a
  // data-integrity change — adding a UNIQUE constraint on username here
  // could fail outright (or silently change behavior) if any duplicate
  // usernames already exist in the live data, which is a separate decision
  // from "make lookups fast."
  // Postgres's original index was on LOWER(username) (a functional index) to
  // speed up the case-insensitive login lookup below. MySQL 8.0.13+ supports
  // that same functional-index syntax, but MariaDB (used for local testing
  // here) does not, and GoDaddy's exact MySQL version isn't guaranteed — so
  // this indexes the plain column instead. The login query still wraps both
  // sides in LOWER(...) and works correctly either way; a plain index on a
  // modest-sized users table costs nothing meaningful in practice.
  await createIndexIfMissing('idx_users_username', 'users', 'username');
  await createIndexIfMissing('idx_push_subscriptions_user_id', 'push_subscriptions', 'user_id');
  await createIndexIfMissing('idx_payments_student_id', 'payments', 'student_id');
  await createIndexIfMissing('idx_payments_date', 'payments', 'date');
  await createIndexIfMissing('idx_student_discounts_student_id', 'student_discounts', 'student_id');
  await createIndexIfMissing('idx_fee_year_history_student_id', 'fee_year_history', 'student_id');
  await createIndexIfMissing('idx_student_discounts_batch_id', 'student_discounts', 'batch_id');
  await createIndexIfMissing('idx_student_extra_fees_student_id', 'student_extra_fees', 'student_id');
  await createIndexIfMissing('idx_attendance_records_student_id', 'attendance_records', 'student_id');
  await createIndexIfMissing('idx_attendance_records_date', 'attendance_records', 'date');
  await createIndexIfMissing('idx_exam_results_exam_id', 'exam_results', 'exam_id');
  await createIndexIfMissing('idx_exam_results_student_id', 'exam_results', 'student_id');
  await createIndexIfMissing('idx_staff_attendance_records_staff_id', 'staff_attendance_records', 'staff_id');
  await createIndexIfMissing('idx_staff_attendance_records_date', 'staff_attendance_records', 'date');
  await createIndexIfMissing('idx_biometric_punches_punched_at', 'biometric_punches', 'punched_at DESC');
  await createIndexIfMissing('idx_staff_payroll_staff_id', 'staff_payroll', 'staff_id');
  await createIndexIfMissing('idx_admission_inquiries_status', 'admission_inquiries', 'status');
  await createIndexIfMissing('idx_website_gallery_category', 'website_gallery', 'category');
  // handleHybrid's GET does `SELECT * FROM <table> ORDER BY created_at ASC`
  // for every HYBRID_RESOURCES table — fine for small rows, but staff and
  // students each carry a photo/signature as base64 text inside their
  // `extra` JSON column, and without an index MySQL has to filesort the
  // ENTIRE result set (images included) to satisfy that ORDER BY. On
  // GoDaddy's shared MySQL that overflows the sort buffer outright
  // (ER_OUT_OF_SORTMEMORY, errno 1038) once enough staff/students have a
  // photo attached — confirmed live via the app logs on 2026-09-25, which
  // silently broke the Staff Directory for every user. An index here lets
  // MySQL read rows already in order instead of sorting them in memory, so
  // this can never happen regardless of how large `extra` gets.
  await createIndexIfMissing('idx_staff_created_at', 'staff', 'created_at');
  await createIndexIfMissing('idx_students_created_at', 'students', 'created_at');
  await addColumnIfMissing('audit_log', 'detail TEXT');
  await addColumnIfMissing('audit_log', 'ip VARCHAR(64)');
  await createIndexIfMissing('idx_audit_log_created_at', 'audit_log', 'created_at DESC');
  await createIndexIfMissing('idx_audit_log_resource', 'audit_log', 'resource');
  await createIndexIfMissing('idx_sessions_expires_at', 'sessions', 'expires_at');
  await createIndexIfMissing('idx_sessions_user_id', 'sessions', 'user_id');
  await createIndexIfMissing('idx_users_deleted_at', 'users', 'deleted_at');
  await createIndexIfMissing('idx_students_deleted_at', 'students', 'deleted_at');
  await createIndexIfMissing('idx_acct_income_date', 'acct_income', 'date');
  await createIndexIfMissing('idx_acct_expenses_date', 'acct_expenses', 'date');
  await createIndexIfMissing('idx_student_concerns_student_id', 'student_concerns', 'student_id');
  await createIndexIfMissing('idx_student_concerns_recipient_staff_id', 'student_concerns', 'recipient_staff_id');
  await createIndexIfMissing('idx_student_concerns_recipient_type', 'student_concerns', 'recipient_type');
  await createIndexIfMissing('idx_student_submissions_student_id', 'student_submissions', 'student_id');
  await createIndexIfMissing('idx_student_submissions_recipient_staff_id', 'student_submissions', 'recipient_staff_id');
  await createIndexIfMissing('idx_student_submissions_recipient_type', 'student_submissions', 'recipient_type');

  // Sweep: every other table that gets `ORDER BY created_at` anywhere in this
  // file (handleSimple/handleUsers/handleHybrid's generic paths, plus a few
  // bespoke handlers) but had no supporting index — same latent
  // ER_OUT_OF_SORTMEMORY risk that just took down Staff Directory, waiting to
  // happen again as each of these tables accumulates rows. Two are genuinely
  // high-risk today, not hypothetical: `website_gallery.data_url` and
  // `users.photo` both hold base64 image data, same as staff/students' extra
  // JSON did. The rest are lower-risk today (small text/numeric rows) but
  // will hit the same wall eventually as payments/attendance/exam history
  // pile up over school years — indexing now is free and idempotent, so
  // there's no reason to wait for each one to crash in production first.
  await createIndexIfMissing('idx_website_gallery_created_at', 'website_gallery', 'created_at');
  await createIndexIfMissing('idx_users_created_at', 'users', 'created_at');
  await createIndexIfMissing('idx_student_submissions_created_at', 'student_submissions', 'created_at');
  await createIndexIfMissing('idx_payments_created_at', 'payments', 'created_at');
  await createIndexIfMissing('idx_student_discounts_created_at', 'student_discounts', 'created_at');
  await createIndexIfMissing('idx_fee_year_history_created_at', 'fee_year_history', 'created_at');
  await createIndexIfMissing('idx_student_extra_fees_created_at', 'student_extra_fees', 'created_at');
  await createIndexIfMissing('idx_attendance_records_created_at', 'attendance_records', 'created_at');
  await createIndexIfMissing('idx_holidays_created_at', 'holidays', 'created_at');
  await createIndexIfMissing('idx_exam_results_created_at', 'exam_results', 'created_at');
  await createIndexIfMissing('idx_staff_attendance_records_created_at', 'staff_attendance_records', 'created_at');
  await createIndexIfMissing('idx_admission_inquiries_created_at', 'admission_inquiries', 'created_at DESC');
  await createIndexIfMissing('idx_acct_income_created_at', 'acct_income', 'created_at');
  await createIndexIfMissing('idx_acct_expenses_created_at', 'acct_expenses', 'created_at');
  await createIndexIfMissing('idx_subjects_created_at', 'subjects', 'created_at');
  await createIndexIfMissing('idx_exam_defs_created_at', 'exam_defs', 'created_at');
  await createIndexIfMissing('idx_custom_roles_created_at', 'custom_roles', 'created_at');
  await createIndexIfMissing('idx_student_concerns_created_at', 'student_concerns', 'created_at');
  await createIndexIfMissing('idx_staff_payroll_created_at', 'staff_payroll', 'created_at');
  await createIndexIfMissing('idx_comms_messages_created_at', 'comms_messages', 'created_at');
  await createIndexIfMissing('idx_rooms_created_at', 'rooms', 'created_at');
  await createIndexIfMissing('idx_exam_hall_tickets_created_at', 'exam_hall_tickets', 'created_at');
  await createIndexIfMissing('idx_exam_room_config_created_at', 'exam_room_config', 'created_at');
}
// NOTE: intentionally NOT `await`ed at module scope (see initDb() below,
// defined after migrateAccountingFromKv/migratePlaintextPasswords/
// seedDefaultAdminIfEmpty) — this and the other startup DB tasks run in the
// background so a slow/unreachable database can't block app.listen() at the
// bottom of this file from ever running. A hosting platform's readiness
// check generally just waits for the port to open; if a database call here
// hangs (bad host, DNS, SSL mismatch, firewall) while this was still a
// blocking top-level await, the port never opened, the platform's build
// logged a generic "Process readiness timed out" with zero application
// output, and there was no way to tell what was actually wrong. Now the
// server starts regardless, and any database problem shows up as a logged
// error below instead of a silent hang.
// The actual boot-time/daily sweep call is placed further down, right after
// purgeExpiredTrash() and PURGEABLE_RESOURCES are defined (search "Sweep once
// at boot") — calling it up here, before that const exists yet, threw
// `ReferenceError: Cannot access 'PURGEABLE_RESOURCES' before initialization`
// on every single startup (caught by the .catch() below, so it never stopped
// the server, but it silently disabled the trash-purge sweep for that boot
// and logged a confusing, unrelated-looking error).

// ---------- One-time accounting migration: kv_store blobs -> real tables ----------
// Runs once per table (skips if acct_income / acct_expenses already has rows,
// so a restart doesn't re-copy anything). Old entries may already carry a
// duplicate or missing voucherNo (that's the very bug being fixed here), so
// anything that can't keep its original number safely gets a LEGACY- number
// instead of being silently dropped or crashing the migration on the new
// UNIQUE constraint.
async function migrateAccountingFromKv() {
  async function migrateOne(kvKey, table) {
    const [{ c }] = await sql.query(`SELECT COUNT(*)::int AS c FROM ${table}`);
    if (c > 0) return;
    const kvRows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${kvKey}`;
    const items = kvRows.length && Array.isArray(kvRows[0].value) ? kvRows[0].value : [];
    if (!items.length) return;
    const seen = new Set();
    let migrated = 0;
    for (const item of items) {
      if (!item || !item.id) continue;
      let voucherNo = item.voucherNo || null;
      if (!voucherNo || seen.has(voucherNo)) voucherNo = 'LEGACY-' + item.id;
      seen.add(voucherNo);
      // table is always one of our own two hardcoded literals ('acct_income' /
      // 'acct_expenses') passed in by migrateOne's caller below — never user
      // input — so building it into the query text is safe. It has to be done
      // this way (sql.query with $-placeholders) rather than the usual
      // sql`...` tagged template: this driver (@neondatabase/serverless) only
      // allows sql to be called as a tagged template, so the postgres.js-style
      // sql(table) dynamic-identifier helper used here originally doesn't
      // exist and throws at runtime — this is what broke the Sept 4 deploy.
      await sql.query(
        `INSERT IGNORE INTO ${table} (id, voucher_no, date, category, cost_center, amount, party, mode, reference_no, description, added_by, voided, void_reason, voided_by, voided_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [item.id, voucherNo, item.date || null, item.category || null, item.costCenter || null, Number(item.amount) || 0,
         item.party || null, item.mode || null, item.referenceNo || null, item.description || null,
         item.addedBy || null, !!item.voided, item.voidReason || null, item.voidedBy || null, item.voidedAt || null]
      );
      migrated++;
    }
    if (migrated) console.log(`Migrated ${migrated} legacy record(s) from kv_store["${kvKey}"] into ${table}.`);
  }
  await migrateOne('acct-income', 'acct_income');
  await migrateOne('acct-expenses', 'acct_expenses');
}

// ---------- One-time homework migration: kv_store blob -> homework_items table ----------
// Same shape as migrateAccountingFromKv above (skips if homework_items
// already has rows, so a restart never re-copies) — a school that already
// has homework assigned under the old HOMEWORK_KEY kv_store blob keeps every
// item after this deploy instead of the tab silently going empty.
async function migrateHomeworkFromKv() {
  const [{ c }] = await sql.query(`SELECT COUNT(*)::int AS c FROM homework_items`);
  if (c > 0) return;
  const kvRows = await sql`SELECT value FROM kv_store WHERE \`key\` = 'homework-items'`;
  const items = kvRows.length && Array.isArray(kvRows[0].value) ? kvRows[0].value : [];
  if (!items.length) return;
  let migrated = 0;
  for (const item of items) {
    if (!item || !item.id) continue;
    // created_at is deliberately left out (same as migrateAccountingFromKv
    // above) so the column's own DEFAULT CURRENT_TIMESTAMP applies — the kv
    // blob's original createdAt isn't preserved, but every item still sorts
    // and displays correctly either way.
    await sql`
      INSERT IGNORE INTO homework_items (id, class_name, section, subject, title, description, assigned_date, due_date, staff_id, attachments)
      VALUES (${item.id}, ${item.className || ''}, ${item.section || ''}, ${item.subject || ''}, ${item.title || ''}, ${item.description || ''},
              ${item.assignedDate || null}, ${item.dueDate || null}, ${item.staffId || null},
              ${JSON.stringify(Array.isArray(item.attachments) ? item.attachments : [])}::jsonb)
    `;
    migrated++;
  }
  if (migrated) console.log(`Migrated ${migrated} legacy homework item(s) from kv_store["homework-items"] into homework_items.`);
}

// ---------- One-time password migration ----------
// Every password in the `users` table has been plain text since this app's
// first version — readable by anyone who could call GET /api/users, which
// (with no server-side login check on any route yet — see the security
// review) meant anyone who could reach this server at all. This hashes any
// password that isn't already a bcrypt hash (those always start with
// "$2") in place, once, right here at startup, before the server accepts
// its first request — so this school's existing live accounts end up hashed
// with no separate manual step. (A fresh install's seeded admin account is
// inserted already hashed — see seedDefaultAdminIfEmpty below.) Running this
// again on a later restart
// finds every row already hashed and does nothing, so it's safe to leave
// in place permanently rather than removing it after the first deploy.
async function migratePlaintextPasswords() {
  const rows = await sql`SELECT id, password FROM users WHERE password IS NOT NULL AND password NOT LIKE '$2%'`;
  for (const row of rows) {
    const hash = await bcrypt.hash(String(row.password), 10);
    await sql`UPDATE users SET password = ${hash} WHERE id = ${row.id}`;
  }
  if (rows.length) console.log(`Migrated ${rows.length} plaintext password(s) to bcrypt hashes.`);
}

// ---------- Seed a default admin only when the users table is completely empty ----------
// The client used to seed a hardcoded admin/admin123 account itself, and the login
// screen displayed that literal credential to every visitor, permanently — anyone
// who opened the browser's view-source could read the password straight out of the
// shipped JavaScript, and anyone who simply loaded the login page saw it printed on
// screen, whether or not an admin had ever changed it. This does the seeding here
// instead: it runs once, only when no user rows exist yet, generates a random
// password, hashes it before it ever reaches the database, and prints the plaintext
// exactly once to this server's own console (visible only in the hosting dashboard's
// logs — never sent to any client, never stored anywhere in plaintext).
async function seedDefaultAdminIfEmpty() {
  const rows = await sql`SELECT id FROM users LIMIT 1`;
  if (rows.length) return;
  const rawPassword = crypto.randomBytes(9).toString('base64url');
  const hash = await bcrypt.hash(rawPassword, 10);
  const recoveryCode = crypto.randomBytes(6).toString('hex').toUpperCase();
  await sql`
    INSERT INTO users (id, name, username, password, role, linked_student_id, recovery_code)
    VALUES ('u_admin', 'Administrator', 'admin', ${hash}, 'Admin', '', ${recoveryCode})
  `;
  console.log('============================================================');
  console.log('First run: created the default admin account.');
  console.log('  Username: admin');
  console.log(`  Password: ${rawPassword}`);
  console.log('Sign in with this once, then change the password immediately');
  console.log('(Initial Setup -> Users & Roles). Printed only this one time —');
  console.log('it is not stored anywhere in plaintext and will not be shown again.');
  console.log('============================================================');
}

// Runs the startup DB work (schema creation/migration, one-time data
// migrations, admin seeding) in order, same as before, but as a background
// task rather than a blocking top-level await — see the comment above the
// purgeExpiredTrash sweep for why: this lets the HTTP server start and bind
// its port immediately even if the database is slow to respond or
// unreachable, instead of the whole process hanging silently before
// app.listen() is ever reached. Any failure here is caught and logged
// instead of crashing the process or blocking startup; routes that need the
// database will simply error (visibly, in the request/response) until this
// resolves, which is far more debuggable than a platform-level "process
// never became ready" with no application logs at all.
async function initDb() {
  console.log('Connecting to database and ensuring schema...');
  await ensureSchema();
  try { await ensureDraftKeyTable(); } catch (e) { console.error('doc_draft_keys not created at startup (will retry on first use):', e.message); }
  // Tables that are otherwise created on first use: create them now so a brand-new database (e.g. after a crash)
  // has every table, and a backup restore can fill them.
  for (const [nm, fn] of [['marks_finalized', () => ensureFinalTable()], ['online_payments', () => ensureOnlinePaymentsTable()], ['consent_history', () => consentEnsureTables()], ['upi_claims', () => upiEnsureTable()], ['correction_requests', () => ensureCorrectionTable()]]) {
    try { await fn(); } catch (e) { console.error(nm + ' not created at startup (will retry on first use):', e.message); }
  }
  console.log('Schema ready.');
  await migrateAccountingFromKv();
  await migrateHomeworkFromKv();
  await migratePlaintextPasswords();
  await seedDefaultAdminIfEmpty();
  console.log('Database initialization complete.');
}
initDb().catch(err => {
  console.error('Database initialization failed — the server will still accept connections, but requests that touch the database will error until this is fixed. Cause:', err);
});

// ---------- Session-based authentication ----------
// Until now, nothing on the server checked whether a caller was logged in
// before answering an /api/* request — the login screen was purely a
// client-side gate, and a request made straight to the API (curl, a
// script, anything other than this app's own login-gated UI) went through
// unchecked. This closes that gap: /api/login now hands back a random
// session token in an httpOnly cookie, and every /api/* route except the
// short public allowlist below requires a valid, unexpired one.
//
// No new dependency: cookies are parsed by hand (a request has at most a
// handful of small key=value pairs — not worth adding a library for), and
// the session store is one more table in the same Postgres database this
// app already has open, rather than a separate service to run and monitor.
//
// The token in the cookie and the token stored server-side are not the
// same string: the cookie holds a random value the browser presents on
// every request, and only that value's SHA-256 hash is kept in the
// `sessions` table (see ensureSchema above) — so a leak of the database
// (a backup file, a console query, anything read-only) can't be replayed
// as a working login the way a stored raw token could be.
function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  });
  return cookies;
}
function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
// Render terminates TLS at its edge and forwards to this process over
// plain HTTP, so req.secure is never true here on its own; the standard
// signal a proxy leaves behind is this header (same reasoning as the
// x-forwarded-for read already used for login rate-limiting below).
function isHttpsRequest(req) {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

// A session is good for 30 minutes of inactivity (sliding — each
// authenticated request pushes it back out), up to a hard cap of 12 hours
// from login regardless of activity, so a cookie left open on a shared
// front-office computer can't stay valid indefinitely.
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SESSION_ABSOLUTE_MAX_MS = 12 * 60 * 60 * 1000;

async function createSession(req, res, user) {
  // One active session per account — logging in on a new device/browser
  // signs that account out everywhere else, rather than allowing several
  // concurrent logins with the same credentials. Deliberately "new login
  // wins" rather than blocking the new one: the latter can permanently lock
  // someone out of their own account if an old session (say, a browser tab
  // left open on a shared office computer) never gets explicitly logged out
  // — this way there's no such dead end, just a one-line note the previous
  // device will see on its next request ("Signed in elsewhere" via the
  // ordinary "session expired" 401 path, since the row is simply gone).
  await sql`DELETE FROM sessions WHERE user_id = ${user.id}`;
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_IDLE_MS);
  await sql`
    INSERT INTO sessions (id, user_id, role, name, expires_at, must_change)
    VALUES (${hashSessionToken(token)}, ${user.id}, ${user.role}, ${user.name}, ${expiresAt.toISOString()}, ${user.must_change_password ? 1 : 0})
  `;
  if (user.role === 'Parent' || user.role === 'Student') {
    sql`UPDATE users SET first_login_at = COALESCE(first_login_at, now()), last_login_at = now(), last_seen_at = now() WHERE id = ${user.id}`.catch(() => {});
  } else {
    // staff: remember the last sign-in so the Users & Roles screen can show it
    sql`UPDATE users SET last_login_at = now() WHERE id = ${user.id}`.catch(() => {});
  }
  const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly${secureFlag}; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_ABSOLUTE_MAX_MS / 1000)}`);
}
async function destroySession(req, res) {
  const cookies = parseCookies(req);
  if (cookies.sid) {
    await sql`DELETE FROM sessions WHERE id = ${hashSessionToken(cookies.sid)}`.catch(() => {});
  }
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

// Routes (and only these methods on them) that must keep working with no
// login at all: the public school website submits an inquiry and reads a
// few read-only resources from its own separate domain (see
// WEBSITE_CORS_RULES above — this list is deliberately the same set), plus
// logging in and out are themselves how a session is created or cleared.
function vendorKeyOk(key) {
  const want = process.env.VENDOR_API_KEY; if (!want || !key) return false;
  const a = Buffer.from(String(key)), b = Buffer.from(String(want));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const PUBLIC_API_ROUTES = [
  { path: '/api/login', methods: ['POST'] },
  { path: '/api/login/2fa', methods: ['POST'] },
  { path: '/api/login/2fa/email', methods: ['POST'] },
  { path: '/api/password-reset-request', methods: ['POST'] },
  { path: '/api/demo-info', methods: ['GET'] },
  { path: '/api/health', methods: ['GET', 'HEAD'] },
  { path: '/api/logout', methods: ['POST'] },
  { path: '/api/vendor-support-login', methods: ['GET'] },
  { path: '/api/vendor/admission-inquiries', methods: ['GET'] },
  // Same reasoning as /api/vendor/admission-inquiries just above — this is
  // the vendor dashboard's server-to-server hard-wipe call (see the route
  // itself far below), authenticated purely by its own VENDOR_API_KEY
  // header check, never by a logged-in school Admin's session. Missing
  // from this list, every call to it was rejected right here with "Not
  // logged in." before the route ever got a chance to check that header.
  { path: '/api/vendor/wipe-data', methods: ['POST'] },
  // Same reasoning again — the vendor dashboard's daily automatic-backup
  // read (see the route itself far below), authenticated purely by its own
  // VENDOR_API_KEY header, never by a logged-in school Admin's session.
  { path: '/api/vendor/backup-snapshot', methods: ['GET'] },
  { path: '/api/admission-inquiries', methods: ['POST'] },
  { path: '/api/comms-messages', methods: ['GET'] },
  { path: '/api/website-gallery', methods: ['GET'] },
  { path: '/api/school-info', methods: ['GET'] },
  // The school's chosen look (skin + pattern) must reach the sign-in page before anyone has signed in. Nothing private in it.
  { path: '/api/ui-theme', methods: ['GET'] },
  { path: '/api/website-extras', methods: ['GET'] },
  { path: '/api/site-visit', methods: ['POST'] },
  { path: '/api/alumni-submit', methods: ['POST'] },
  { path: '/api/site-visits', methods: ['GET'] },
  // Called by the on-site biometric bridge (a machine, not a logged-in
  // person) — authenticated by its own BIOMETRIC_API_KEY header check
  // inside the route, same pattern as /api/vendor/admission-inquiries above.
  { path: '/api/biometric/punches', methods: ['POST'] },
  { path: '/api/biometric/users', methods: ['POST'] },
  // Razorpay calls this itself; it is trusted only after its own signature check inside the route.
  { path: '/api/payments/webhook', methods: ['POST'] },
];
function isPublicApiRoute(req) {
  return PUBLIC_API_ROUTES.some(r => r.path === req.path && r.methods.includes(req.method));
}

// ---------- Require two-step sign-in (Admin / Principal) ----------
// Off by default. When an Admin switches it on (Settings → Two-step sign-in), any Admin or Principal who
// has not set two-step sign-in up yet can still sign in, but only reach the set-up screen until it is done.
let req2faCache = { on: false, t: 0 };
async function require2faOn() {
  if (Date.now() - req2faCache.t < 15000) return req2faCache.on;
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'require-2fa'`;
    let v = r[0] && r[0].value; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) {} }
    req2faCache = { on: !!(v && v.on), t: Date.now() };
  } catch (_) { req2faCache.t = Date.now(); }
  return req2faCache.on;
}
const has2faCache = new Map();
async function userNeeds2faSetup(userId) {
  if (!(await require2faOn())) return false;
  const hit = has2faCache.get(userId);
  if (hit && Date.now() - hit < 15000) return false;
  const rows = await sql`SELECT twofa_method FROM users WHERE id = ${userId} AND deleted_at IS NULL`.catch(() => null);
  if (!rows || !rows.length) return false;
  if (rows[0].twofa_method) { has2faCache.set(userId, Date.now()); return false; }
  return true;
}

const parentSeenAt = new Map();
app.use(async (req, res, next) => {
  if (!req.path.startsWith('/api/')) return next(); // static files / the app shell itself stay open
  if (req.method === 'OPTIONS' || isPublicApiRoute(req)) {
    // The notices list is public (the school website reads it), but a signed-in person must be recognised on it,
    // otherwise parents, teachers and the Admin would only ever get the notices ticked for the public website
    // and every notice meant for a class, staff, one student, or the Message Log would never reach them.
    if (req.method === 'GET' && req.path === '/api/comms-messages') {
      try {
        const tok = parseCookies(req).sid;
        if (tok) {
          const r0 = await sql`SELECT * FROM sessions WHERE id = ${hashSessionToken(tok)}`;
          const s0 = r0[0];
          if (s0 && new Date(s0.expires_at).getTime() > Date.now()) req.authUser = { id: s0.user_id, role: s0.role, name: s0.name, impersonatedBy: s0.impersonated_by || null };
        }
      } catch (_) { /* treated as a visitor */ }
    }
    // The school info stays a public route (website, sign-in page). It only LOOKS at the session, to know the role,
    // and never sets req.authUser: doing that sends the request through the permission checks and blocks parents.
    if (req.method === 'GET' && req.path === '/api/school-info') {
      try {
        const tok = parseCookies(req).sid;
        if (tok) {
          const r0 = await sql`SELECT role, expires_at FROM sessions WHERE id = ${hashSessionToken(tok)}`;
          if (r0[0] && new Date(r0[0].expires_at).getTime() > Date.now()) req.viewerRole = r0[0].role;
        }
      } catch (_) { /* treated as a visitor */ }
    }
    return next();
  }
  // An approved held message is sent by the server itself, through the normal route, as the approver. Only this process knows the token (random, kept in memory, never stored).
  if (req.headers['x-replay-token'] && req.headers['x-replay-token'] === REPLAY_TOKEN) {
    try { req.authUser = JSON.parse(Buffer.from(String(req.headers['x-replay-user'] || ''), 'base64').toString('utf8')); req.__approvedReplay = true; return next(); } catch (_) { return res.status(400).json({ error: 'Bad replay.' }); }
  }
  try {
    const token = parseCookies(req).sid;
    if (!token) return res.status(401).json({ error: 'Not logged in.' });
    const idHash = hashSessionToken(token);
    const rows = await sql`SELECT * FROM sessions WHERE id = ${idHash}`;
    if (!rows.length) return res.status(401).json({ error: 'Session expired. Please log in again.' });
    const session = rows[0];
    const now = Date.now();
    const createdAt = new Date(session.created_at).getTime();
    if (new Date(session.expires_at).getTime() < now || now - createdAt > SESSION_ABSOLUTE_MAX_MS) {
      await sql`DELETE FROM sessions WHERE id = ${idHash}`.catch(() => {});
      return res.status(401).json({ error: 'Session expired. Please log in again.' });
    }
    // Sliding renewal, capped at the absolute 12-hour ceiling from login —
    // fire-and-forget so a slow write here never delays the actual request.
    const newExpires = new Date(Math.min(now + SESSION_IDLE_MS, createdAt + SESSION_ABSOLUTE_MAX_MS));
    // Calls the app makes by itself (page hidden or untouched for a while) check the login but do not renew it,
    // so an app left running in the background still signs out after the idle time.
    if (req.headers['x-background'] !== '1') sql`UPDATE sessions SET expires_at = ${newExpires.toISOString()}, last_seen_at = now() WHERE id = ${idHash}`.catch(() => {});
    if (req.headers['x-background'] !== '1') { const altTok = parseCookies(req).sid_alt; if (altTok) sql`UPDATE sessions SET expires_at = ${newExpires.toISOString()} WHERE id = ${hashSessionToken(altTok)} AND expires_at > now()`.catch(() => {}); }
    req.authUser = { id: session.user_id, role: session.role, name: session.name, impersonatedBy: session.impersonated_by || null };
    // Parents/students: note "last seen" at most once every 10 minutes (feeds the Parent adoption board).
    if ((session.role === 'Parent' || session.role === 'Student') && !session.impersonated_by && req.headers['x-background'] !== '1') {
      const lastNote = parentSeenAt.get(session.user_id) || 0;
      if (now - lastNote > 10 * 60 * 1000) { parentSeenAt.set(session.user_id, now); sql`UPDATE users SET last_seen_at = now() WHERE id = ${session.user_id}`.catch(() => {}); }
    }
    // After an Admin reset, the user must choose their own password before anything else works.
    if (session.must_change && !['/api/me', '/api/logout', '/api/account/password'].includes(req.path)) {
      return res.status(403).json({ error: 'Please set a new password first.', code: 'MUST_CHANGE_PASSWORD' });
    }
    // "Require two-step sign-in" is on and this Admin/Principal has not set it up yet: only the set-up screen works.
    if (!session.impersonated_by && session.user_id !== 'vendor-support' && ['Admin', 'Principal'].includes(session.role)
        && req.path !== '/api/me' && req.path !== '/api/logout' && !req.path.startsWith('/api/account/2fa')
        && await userNeeds2faSetup(session.user_id)) {
      return res.status(403).json({ error: 'Please set up two-step sign-in first.', code: 'MUST_SETUP_2FA' });
    }
    // While an Admin is viewing as someone else, account/security changes are off limits.
    if (session.impersonated_by && (req.path === '/api/account/password' || req.path.startsWith('/api/account/2fa') || req.path.startsWith('/api/admin/users/'))) {
      return res.status(403).json({ error: 'Not available while viewing as another user. Exit that view first.' });
    }
    next();
  } catch (err) {
    console.error('auth check error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// ---------- Plain text only from outside people ----------
// Parents, students and the public website forms only ever type plain words, never code. So the angle brackets < and > in what they send are swapped for
// look-alike symbols before anything is saved; a pasted "<script>" or "<img onerror=...>" is then just harmless text on every screen. Staff typing is left
// alone. Passwords, codes and sign-in / account calls are never touched.
// CLEAN-INPUT-START
const CLEAN_SKIP_KEYS = /pass|pwd|secret|token|otp|pin|code|current|^next$/i;
function neutralizeAngles(v, depth) {
  if (typeof v === 'string') return v.indexOf('<') === -1 && v.indexOf('>') === -1 ? v : v.replace(/</g, '\uFF1C').replace(/>/g, '\uFF1E');
  if (depth > 6 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = neutralizeAngles(v[i], depth + 1); return v; }
  for (const k of Object.keys(v)) { if (!CLEAN_SKIP_KEYS.test(k)) v[k] = neutralizeAngles(v[k], depth + 1); }
  return v;
}
function needsPlainText(req) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return false;
  const p = String(req.path || '');
  if (/^\/api\/(login|logout|account|switch|password|forgot|reset)/.test(p)) return false;
  if (!req.authUser) return !!WEBSITE_CORS_RULES[p];                                   // the public website forms
  return req.authUser.role === 'Parent' || req.authUser.role === 'Student';
}
// CLEAN-INPUT-END
app.use('/api', (req, res, next) => {
  try { if (req.body && typeof req.body === 'object' && needsPlainText(req)) neutralizeAngles(req.body, 0); } catch (_) {}
  next();
});


// ---------- Audit trail helpers ----------
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  return ((fwd ? String(fwd).split(',').pop().trim() : '') || (req.socket && req.socket.remoteAddress) || '').slice(0, 64);
}
// Best-effort: an audit write must never break the request it describes.
function auditNote(actorName, actorRole, method, resource, recordId, detail, ip) {
  return sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id, detail, ip)
    VALUES (${String(actorName || '').slice(0, 200)}, ${String(actorRole || '')}, ${method}, ${resource}, ${recordId == null ? null : String(recordId).slice(0, 300)}, ${detail ? String(detail).slice(0, 900) : null}, ${ip || null})`
    .catch(err => console.error('audit log insert failed:', err.message));
}
// Failed-sign-in rows are capped (per hour, school-wide) so a script guessing names cannot fill the table.
let failedLoginAudit = { n: 0, since: Date.now() };
function auditFailedLogin(req, username, why) {
  const now = Date.now();
  if (now - failedLoginAudit.since > 3600000) failedLoginAudit = { n: 0, since: now };
  if (++failedLoginAudit.n > 300) return;
  return auditNote(String(username || '').slice(0, 80) || '(blank)', '', why || 'LOGIN_FAILED', 'sign-in', null, null, clientIp(req));
}
// A short, readable summary of what changed in a settings/records list saved through /api/kv/:key.
function kvChangeSummary(before, after) {
  const arr = v => Array.isArray(v) ? v : null;
  const b = arr(before), a = arr(after);
  if (b && a && [...b, ...a].every(x => x && typeof x === 'object' && x.id != null)) {
    const bm = new Map(b.map(x => [String(x.id), JSON.stringify(x)])), am = new Map(a.map(x => [String(x.id), JSON.stringify(x)]));
    const added = [...am.keys()].filter(k => !bm.has(k)), removed = [...bm.keys()].filter(k => !am.has(k)), changed = [...am.keys()].filter(k => bm.has(k) && bm.get(k) !== am.get(k));
    if (!added.length && !removed.length && !changed.length) return null;
    const ids = x => x.slice(0, 3).join(', ') + (x.length > 3 ? ' +' + (x.length - 3) : '');
    return [added.length ? 'added ' + added.length + ' (' + ids(added) + ')' : '', changed.length ? 'changed ' + changed.length + ' (' + ids(changed) + ')' : '', removed.length ? 'removed ' + removed.length + ' (' + ids(removed) + ')' : ''].filter(Boolean).join('; ');
  }
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  return 'setting updated';
}


// ---------- Tamper-proof attendance & marks ----------
// Once attendance (students or staff) is marked, or a mark is entered, only an Admin or Principal may change or
// delete that entry. Enforced HERE on the server, so a teacher cannot get round it with the browser
// tools, an old tab or a crafted request. Teachers can still ADD entries for slots not yet marked.
// Marks get a short correction window (default 24h after the entry was first made, school-adjustable
// in kv 'record-lock-policy' as {marksGraceHours: n}); attendance has none. Every Admin correction is
// written to the audit trail with before -> after.
// Roles that may correct a locked entry (every correction is audited).
const LOCK_OVERRIDE_ROLES = ['Admin', 'Principal'];
const LOCKED_RESOURCES = new Set(['attendance', 'staff-attendance', 'exam-results']);
async function recordLockGraceHours() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'record-lock-policy'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    const n = v && Number(v.marksGraceHours);
    if (Number.isFinite(n) && n >= 0) return n;
  } catch (_) {}
  return 24;
}
// Teachers may still fix a student's / staff member's attendance for a short time after it was first marked
// (a child can arrive after the register was taken). After that it locks. Default 10 minutes; the school
// can change it in kv 'record-lock-policy' as {attendanceGraceMinutes: n} (0 = locks at once).
async function attendanceGraceMinutes() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'record-lock-policy'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    const n = v && v.attendanceGraceMinutes !== undefined ? Number(v.attendanceGraceMinutes) : NaN;
    if (Number.isFinite(n) && n >= 0) return n;
  } catch (_) {}
  return 10;
}
// Adds editLeftSec (seconds a teacher can still change the entry; 0 = locked) to attendance rows read from the DB.
function addEditLeft(rows, appRows, graceMin) {
  return appRows.map((o, i) => {
    const age = Number(rows[i] && rows[i].age_sec);
    o.editLeftSec = Number.isFinite(age) ? Math.max(0, Math.round(graceMin * 60 - age)) : 0;
    return o;
  });
}
async function findLockedRow(resource, id, body) {
  const b = body || {};
  const sess = b.session || null;
  let rows = [];
  if (resource === 'attendance') {
    rows = id ? await sql`SELECT id, status AS val, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age FROM attendance_records WHERE id = ${id}` : [];
    if (!rows.length && b.studentId && b.date) rows = await sql`SELECT id, status AS val, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age FROM attendance_records WHERE student_id = ${b.studentId} AND date = ${b.date} AND session <=> ${sess} LIMIT 1`;
  } else if (resource === 'staff-attendance') {
    rows = id ? await sql`SELECT id, status AS val, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age FROM staff_attendance_records WHERE id = ${id}` : [];
    if (!rows.length && b.staffId && b.date) rows = await sql`SELECT id, status AS val, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age FROM staff_attendance_records WHERE staff_id = ${b.staffId} AND date = ${b.date} AND session <=> ${sess} LIMIT 1`;
  } else {
    const cut = (await marksFinalCutoff()) || '9999-12-31 00:00:00';
    rows = id ? await sql`SELECT r.id, r.marks AS val, r.exam_id, r.subject, TIMESTAMPDIFF(MINUTE, r.created_at, NOW()) AS age, (r.created_at < ${cut}) AS legacy, st.class_name, st.section FROM exam_results r LEFT JOIN students st ON st.id = r.student_id WHERE r.id = ${id}` : [];
    if (!rows.length && b.examId && b.studentId && b.subject) rows = await sql`SELECT r.id, r.marks AS val, r.exam_id, r.subject, TIMESTAMPDIFF(MINUTE, r.created_at, NOW()) AS age, (r.created_at < ${cut}) AS legacy, st.class_name, st.section FROM exam_results r LEFT JOIN students st ON st.id = r.student_id WHERE r.exam_id = ${b.examId} AND r.student_id = ${b.studentId} AND r.subject = ${b.subject} LIMIT 1`;
  }
  return rows.length ? rows[0] : null;
}
// Returns true when the request was refused (response already sent).
async function enforceRecordLock(req, res, resource) {
  if (!LOCKED_RESOURCES.has(resource) || !req.authUser) return false;
  if (!['POST', 'PUT', 'DELETE'].includes(req.method)) return false;
  const id = req.method === 'DELETE' ? (req.query && req.query.id) : (req.body && req.body.id);
  const existing = await findLockedRow(resource, id, req.method === 'DELETE' ? null : req.body);
  if (!existing) return false; // a brand-new entry in an empty slot is always allowed
  const isAdmin = LOCK_OVERRIDE_ROLES.includes(req.authUser.role);
  if (resource === 'exam-results') {
    // Marks: a subject sheet is locked only AFTER the teacher presses "Final Submit" (see /api/marks-finalized).
    // There is no time-based lock any more - not for new marks and not for marks entered earlier. A brand-new cell is always allowed (a late or missed mark).
    const fin = await marksIsFinalized(existing.exam_id, existing.class_name, existing.section, existing.subject);
    if (!fin) return false; // not Final Submitted: always editable (the old 24h timer no longer applies, to old marks too)
    if (!isAdmin) {
      res.status(403).json(fin
        ? { error: 'These marks are already Final Submitted, so they cannot be changed here. If a mark is wrong, use "Request mark correction" and the Principal will approve it.', code: 'MARKS_FINALIZED' }
        : { error: 'This mark is locked. Only an Admin or Principal can correct it.', code: 'RECORD_LOCKED' });
      return true;
    }
    const toM = req.method === 'DELETE' ? 'deleted' : String((req.body || {}).marks ?? '');
    auditNote(req.authUser.name, req.authUser.role, 'CORRECTION', resource, existing.id, 'locked entry ' + (req.method === 'DELETE' ? 'deleted' : 'corrected') + ': ' + String(existing.val) + ' -> ' + toM, null);
    return false;
  }
  const graceMin = Math.round(await attendanceGraceMinutes());
  if (!isAdmin && Number(existing.age) >= graceMin) {
    res.status(403).json({ error: 'This attendance is already marked and locked (the edit time after marking is over). Only an Admin or Principal can correct it.', code: 'RECORD_LOCKED' });
    return true;
  }
  if (isAdmin && Number(existing.age) >= graceMin) {
    const to = req.method === 'DELETE' ? 'deleted' : String((req.body || {}).status ?? (req.body || {}).marks ?? '');
    auditNote(req.authUser.name, req.authUser.role, 'CORRECTION', resource, existing.id, 'locked entry ' + (req.method === 'DELETE' ? 'deleted' : 'corrected') + ': ' + String(existing.val) + ' -> ' + to, null);
  }
  return false;
}

// ---------- Final Submit for marks (per exam + class + section + subject) ----------
// Teachers type marks with no time limit. Pressing "Final Submit" on a subject locks its entered marks for teachers
// (Admin / Principal can still correct, audited). The cut-over time is stored once so older marks keep the old rule.
var _finalCutoff = null;
async function marksFinalCutoff() {
  if (_finalCutoff) return _finalCutoff;
  try {
    const read = async () => {
      const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'marks-final-submit-start'`;
      let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
      return v && v.at ? String(v.at) : null;
    };
    let at = await read();
    if (!at) {
      const t = (await sql`SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS t`)[0].t;
      await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('marks-final-submit-start', ${JSON.stringify({ at: t })}) ON DUPLICATE KEY UPDATE value = value`;
      at = await read();
    }
    if (at) _finalCutoff = at;
    return at;
  } catch (e) { return null; } // unknown -> every mark is treated as old (the previous behaviour)
}
var _finTableReady = null;
function ensureFinalTable() {
  if (!_finTableReady) {
    _finTableReady = sql`CREATE TABLE IF NOT EXISTS marks_finalized (
      id VARCHAR(64) PRIMARY KEY, exam_id VARCHAR(100) NOT NULL, class_name VARCHAR(50) NOT NULL, section VARCHAR(30) NOT NULL, subject VARCHAR(100) NOT NULL,
      finalized_by TEXT, finalized_by_id VARCHAR(191), finalized_role VARCHAR(60), blanks INT NULL, finalized_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_marks_final (exam_id, class_name, section, subject)
    )`.catch(err => { _finTableReady = null; throw err; });
  }
  return _finTableReady;
}
async function marksIsFinalized(examId, className, section, subject) {
  if (!examId || className == null || section == null || !subject) return false;
  try {
    await ensureFinalTable();
    const r = await sql`SELECT 1 AS x FROM marks_finalized WHERE exam_id = ${String(examId)} AND class_name = ${String(className)} AND section = ${String(section)} AND subject = ${String(subject)} LIMIT 1`;
    return r.length > 0;
  } catch (e) { return false; }
}

// ---------- Date lock on new entries ----------
// Admin can switch OFF "allow changing the date" for fee receipts, vouchers, stationery / inventory bills and
// attendance (kv 'date-lock-policy', e.g. {fees:false}; a missing area = still allowed, so nothing changes until
// Admin switches one off). While an area is OFF, everyone except Admin can only save a new entry dated today.
// Checked here on the server, so it cannot be got round with an old tab or browser tools.
const DATE_LOCK_RESOURCES = { 'payments': 'fees', 'acct-income': 'vouchers', 'acct-expenses': 'vouchers', 'attendance': 'attendance', 'staff-attendance': 'attendance' };
const DATE_LOCK_KV = { 'inventory-sales': 'inventory', 'acct-journal-vouchers': 'vouchers' };
async function dateLockPolicy() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'date-lock-policy'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    return v && typeof v === 'object' ? v : {};
  } catch (_) { return {}; }
}
function dateLockToday() {
  const out = new Set([new Date().toISOString().slice(0, 10)]);
  try { out.add(new Intl.DateTimeFormat('en-CA', { timeZone: SCHOOL_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())); } catch (_) {}
  return out;
}
async function dateLockStoredDate(resource, id) {
  if (!id) return null;
  try {
    let rows = [];
    if (resource === 'payments') rows = await sql`SELECT date FROM payments WHERE id = ${id}`;
    else if (resource === 'acct-income') rows = await sql`SELECT date FROM acct_income WHERE id = ${id}`;
    else if (resource === 'acct-expenses') rows = await sql`SELECT date FROM acct_expenses WHERE id = ${id}`;
    else if (resource === 'attendance') rows = await sql`SELECT date FROM attendance_records WHERE id = ${id}`;
    else if (resource === 'staff-attendance') rows = await sql`SELECT date FROM staff_attendance_records WHERE id = ${id}`;
    if (!rows.length) return null;
    const d = rows[0].date; return d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10);
  } catch (_) { return null; }
}
// Returns true when the request was refused (response already sent).
async function enforceDateLock(req, res, resource) {
  const area = DATE_LOCK_RESOURCES[resource];
  if (!area || !req.authUser || req.authUser.role === 'Admin') return false;
  if (req.method !== 'POST' && req.method !== 'PUT') return false;
  const policy = await dateLockPolicy();
  if (policy[area] !== false) return false;
  const items = Array.isArray(req.body) ? req.body : [req.body || {}];
  const today = dateLockToday();
  for (const it of items) {
    const d = it && it.date ? String(it.date).slice(0, 10) : '';
    if (!d || today.has(d)) continue;
    if (req.method === 'PUT' && it.id) { const stored = await dateLockStoredDate(resource, it.id); if (stored && stored === d) continue; }
    res.status(403).json({ error: 'The date for new entries is fixed to today by the Admin, so it cannot be changed here.', code: 'DATE_LOCKED' });
    return true;
  }
  return false;
}
// Same rule for the lists stored as one block (inventory / stationery sales, journal vouchers): only rows that are new may not be back-dated.
async function enforceDateLockKv(req, res, key) {
  const area = DATE_LOCK_KV[key];
  if (!area || !req.authUser || req.authUser.role === 'Admin' || req.method !== 'PUT') return false;
  const policy = await dateLockPolicy();
  if (policy[area] !== false) return false;
  const next = Array.isArray(req.body) ? req.body : [];
  let before = [];
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`; let v = r.length ? r[0].value : []; if (typeof v === 'string') v = JSON.parse(v); before = Array.isArray(v) ? v : []; } catch (_) {}
  const known = new Set(before.map(x => x && x.id));
  const today = dateLockToday();
  for (const row of next) {
    if (!row || known.has(row.id)) continue;
    const d = row.date ? String(row.date).slice(0, 10) : '';
    if (d && !today.has(d)) { res.status(403).json({ error: 'The date for new entries is fixed to today by the Admin, so it cannot be changed here.', code: 'DATE_LOCKED' }); return true; }
  }
  return false;
}

// ---------- Accounting controls: month lock + expense approval limit + petty cash / deposits / requests / locks ----------
// All OFF until the Admin switches them on (kv 'acct-controls-settings'). The rules live in fee-refund-rules.js.
async function kvReadVal(k, d) {
  try { const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`; let v = rows.length ? rows[0].value : d; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = d; } } return v == null ? d : v; } catch (_) { return d; }
}
const ACCT_CONTROL_KEYS = new Set(['acct-controls-settings', 'petty-cash', 'bank-deposits', 'expense-requests', 'month-locks']);
async function acctLockedMonths(settings) {
  if (!settings || !settings.monthLock || !settings.monthLock.enabled) return new Set();
  return refundRules.activeLockedMonths(await readKvList('month-locks'));
}
// Returns true when the request was refused (response already sent).
async function enforceAcctControls(req, res, resource) {
  if (!req.authUser || !['POST', 'PUT', 'DELETE'].includes(req.method)) return false;
  if (!['payments', 'acct-income', 'acct-expenses'].includes(resource)) return false;
  const settings = await kvReadVal('acct-controls-settings', {});
  const role = req.authUser.role;
  if (settings.monthLock && settings.monthLock.enabled && role !== 'Admin') {
    const locked = await acctLockedMonths(settings);
    if (locked.size) {
      const dates = [];
      const items = req.method === 'DELETE' ? [{ id: req.query.id }] : (Array.isArray(req.body) ? req.body : [req.body || {}]);
      for (const it of items) {
        if (it && it.date) dates.push(String(it.date).slice(0, 10));
        if (it && it.id && req.method !== 'POST') { const d = await dateLockStoredDate(resource, it.id); if (d) dates.push(d); }
      }
      if (dates.some(d => locked.has(d.slice(0, 7)))) {
        try { auditNote(req.authUser.name, role, 'LOCKED_MONTH_BLOCKED', resource, null, req.method + ' in a locked month', clientIp(req)); } catch (_) {}
        res.status(423).json({ error: 'That month is locked by the Admin or Principal. Ask the Admin to reopen it if a correction is needed.', code: 'MONTH_LOCKED' });
        return true;
      }
    }
  }
  if (resource === 'acct-expenses' && (req.method === 'POST' || req.method === 'PUT') && settings.expenseLimit && settings.expenseLimit.enabled) {
    const body = req.body || {};
    let changed = true;
    if (req.method === 'PUT' && body.id) { try { const r = await sql`SELECT amount FROM acct_expenses WHERE id = ${body.id}`; if (r.length && Number(r[0].amount) === Number(body.amount)) changed = false; } catch (_) {} }
    if (changed) {
      const canApprove = await subPagePerm(req, 'accounting_expenses', 'approve', role === 'Principal');
      const verdict = refundRules.checkExpensePost({ name: req.authUser.name, role }, settings, await readKvList('expense-requests'), body, canApprove);
      if (verdict.error) { try { auditNote(req.authUser.name, role, 'EXPENSE_BLOCKED', 'acct-expenses', body.id || null, String(verdict.error).slice(0, 180), clientIp(req)); } catch (_) {} res.status(verdict.status || 409).json({ error: verdict.error, code: 'EXPENSE_NEEDS_APPROVAL' }); return true; }
      if (verdict.overLimit) { try { auditNote(req.authUser.name, role, verdict.direct ? 'EXPENSE_OVER_LIMIT_DIRECT' : 'EXPENSE_OVER_LIMIT_ADMIN', 'acct-expenses', body.id || null, 'amount ' + body.amount + ' above limit ' + settings.expenseLimit.limit, clientIp(req)); } catch (_) {} }
      if (verdict.useRequestId) {
        const rid = verdict.useRequestId, eid = body.id;
        res.on('finish', async () => {
          if (res.statusCode >= 300) return;
          try {
            const list = await readKvList('expense-requests');
            const next = list.map(r => r.id === rid && r.status === 'approved' ? Object.assign({}, r, { status: 'used', usedExpenseId: eid }) : r);
            await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('expense-requests', ${JSON.stringify(next)}) ON DUPLICATE KEY UPDATE value = VALUES(value)`;
          } catch (e) { console.error('expense-request mark-used failed', e && e.message); }
        });
      }
    }
  }
  return false;
}
// Settings, petty cash, deposits, expense requests and month locks are checked here (KV writes).
async function acctControlsKvGuard(req, key) {
  const user = { name: req.authUser.name, role: req.authUser.role };
  const settings = await kvReadVal('acct-controls-settings', {});
  const prev = await kvReadVal(key, key === 'acct-controls-settings' ? {} : []);
  const now = new Date();
  if (key === 'acct-controls-settings') {
    const r = refundRules.checkControlsSettingsWrite(user, prev, req.body);
    if (!r) { try { auditNote(user.name, user.role, 'ACCT_CONTROLS_SETTINGS', key, null, 'petty cash ' + (req.body.pettyCash.enabled ? 'ON float ' + req.body.pettyCash.float : 'OFF') + ', deposits ' + (req.body.deposits.enabled ? 'ON' : 'OFF') + ', expense limit ' + (req.body.expenseLimit.enabled ? req.body.expenseLimit.limit : 'OFF') + ', month lock ' + (req.body.monthLock.enabled ? 'ON' : 'OFF'), clientIp(req)); } catch (_) {} }
    return r;
  }
  const expP = (act, d) => subPagePerm(req, 'accounting_expenses', act, d);
  const bankP = (act, d) => subPagePerm(req, 'accounting_bank', act, d);
  const principal = user.role === 'Principal';
  let r = null;
  if (key === 'petty-cash') {
    r = refundRules.checkPettyCashWrite(user, prev, req.body, { now, settings, canCreate: await expP('create', true), canApprove: await expP('approve', principal), lockedMonths: await acctLockedMonths(settings) });
  } else if (key === 'expense-requests') {
    r = refundRules.checkExpenseRequestsWrite(user, prev, req.body, { now, settings, canCreate: await expP('create', true), canApprove: await expP('approve', principal) });
  } else if (key === 'bank-deposits') {
    const petty = (await readKvList('petty-cash')).filter(e => e && e.type === 'topup' && !e.voided).reduce((t, e) => t + (Number(e.amount) || 0), 0);
    const available = refundRules.cashAvailableToDeposit(await readKvList('fee-day-closings'), await readKvList('fee-cash-submissions'), prev, petty);
    r = refundRules.checkBankDepositsWrite(user, prev, req.body, { now, settings, available, canCreate: await bankP('create', true), canApprove: await bankP('approve', principal), lockedMonths: await acctLockedMonths(settings) });
  } else if (key === 'month-locks') {
    const unclosed = {};
    const closings = await readKvList('fee-day-closings'), subs = await readKvList('fee-cash-submissions');
    if (Array.isArray(req.body) && (closings.length || subs.length)) {
      const closed = refundRules.activeClosedDates(closings, subs);
      for (const e of req.body.slice(Array.isArray(prev) ? prev.length : 0)) {
        const m = String((e && e.month) || ''); if (!/^\d{4}-\d{2}$/.test(m) || unclosed[m]) continue;
        const rows = await sql.query('SELECT DISTINCT date FROM payments WHERE date >= $1 AND date <= $2 AND mode = $3 AND (voided IS NULL OR voided = 0)', [m + '-01', m + '-31', 'Cash']);
        unclosed[m] = rows.map(x => String(x.date instanceof Date ? x.date.toISOString().slice(0, 10) : x.date).slice(0, 10)).filter(d => !closed.has(d)).sort();
      }
    }
    r = refundRules.checkMonthLocksWrite(user, prev, req.body, { now, settings, unclosed });
    if (!r) { try { const before = Array.isArray(prev) ? prev.length : 0; (req.body || []).slice(before).forEach(l => auditNote(user.name, user.role, 'MONTH_LOCKED', key, l.month, 'locked ' + l.month, clientIp(req))); (req.body || []).slice(0, before).forEach((l, i) => { if (l.reopened && !prev[i].reopened) auditNote(user.name, user.role, 'MONTH_REOPENED', key, l.month, 'reopened ' + l.month + ': ' + l.reopenReason, clientIp(req)); }); } catch (_) {} }
  }
  if (r) { try { auditNote(user.name, user.role, 'ACCT_CONTROL_BLOCKED', key, null, String(r.error).slice(0, 180), clientIp(req)); } catch (_) {} }
  else if (key !== 'month-locks') { try { const before = Array.isArray(prev) ? prev.length : 0; (req.body || []).slice(before).forEach(x => auditNote(user.name, user.role, key === 'petty-cash' ? 'PETTY_' + String(x.type).toUpperCase() : key === 'bank-deposits' ? 'BANK_DEPOSIT' : 'EXPENSE_REQUESTED', key, x.id, (x.date || '') + ' ' + (x.amount != null ? x.amount : '') + ' ' + (x.payee || x.slipNo || ''), clientIp(req))); } catch (_) {} }
  return r;
}

// Requests that wait for Admin/Principal (promotion, transfer, section change, stock change). They are saved as one
// list, so the server compares the list before and after a save: each NEW pending request alerts the approvers
// once (phone push + the bell list), and every request that is no longer pending clears its alert, so a decided
// request never leaves a stale "approval needed" behind.
const APPROVAL_TYPE_LABEL = { promote: 'Promotion request', transfer: 'Transfer request', section: 'Section change request', inventory_item: 'Stock change request' };
async function getStaffUserId(staffId) {
  if (!staffId) return null;
  const rows = await sql`SELECT extra FROM staff WHERE id = ${staffId}`;
  const uid = rows.length && rows[0].extra && rows[0].extra.linkedUserId;
  return uid || null;
}
async function approvalsChanged(before, after, actor) {
  const list = v => (Array.isArray(v) ? v : []).filter(x => x && x.id);
  const was = new Map(list(before).map(x => [x.id, x]));
  for (const x of list(after)) {
    const old = was.get(x.id);
    if (x.status === 'Pending' && !old) {
      if (actor && x.requestedByUserId && x.requestedByUserId !== actor.id) continue; // only the requester's own save raises an alert
      await notifyUsersByRole(['Admin', 'Principal'], {
        title: 'Approval needed: ' + (APPROVAL_TYPE_LABEL[x.type] || 'Request'),
        body: `${x.requestedBy || 'Someone'} (${x.requestedByRole || 'staff'}): ${String(x.explanation || '').slice(0, 160)}`,
        tag: 'approval', url: '/?approval=' + encodeURIComponent(x.id),
      });
    } else if (x.status !== 'Pending' && old && old.status === 'Pending') {
      await sql`UPDATE user_notifications SET read_at = now() WHERE read_at IS NULL AND type = 'approval' AND url = ${'/?approval=' + encodeURIComponent(x.id)}`;
    }
  }
  const now = new Set(list(after).map(x => x.id));
  for (const [id, old] of was) {
    if (!now.has(id) && old.status === 'Pending') await sql`UPDATE user_notifications SET read_at = now() WHERE read_at IS NULL AND type = 'approval' AND url = ${'/?approval=' + encodeURIComponent(id)}`;
  }
}
// Simultaneous-edit protection (see edit-conflict-rules.js): saves of one key are queued, and the switch is read at most every 30 seconds.
const kvPutLock = conflictRules.makeKeyLock();
let _editGuardCache = { at: 0, on: true };
async function editGuardOn() {
  if (Date.now() - _editGuardCache.at < 30000) return _editGuardCache.on;
  let on = true;
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'edit-conflict-guard'`; on = conflictRules.guardEnabled(r.length ? r[0].value : null); } catch (_) { on = true; }
  _editGuardCache = { at: Date.now(), on };
  return on;
}
async function handleKv(req, res, key) {
  if (!key) return res.status(400).json({ error: 'Missing key.' });
  if ((key === 'consol-report-config' || key === 'consol-final-marks') && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can change the consolidated report settings and final marks.' });
  if (key === 'marks-late-entry' && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can change this setting.' });
  if (key === 'date-lock-policy' && req.method === 'PUT' && (!req.authUser || req.authUser.role !== 'Admin')) return res.status(403).json({ error: 'Only the Admin can change this setting.' });
  if ((key === 'admit-card-policy' || key === 'admit-card-exceptions') && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can change the admit card fee rules.' });
  if (key === 'exam-releases' && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can release marks to students.' });
  if ((key === 'certificate-request-settings' || key === 'student-leave-settings' || key === 'ptm-settings' || key === 'library-self-settings') && req.method === 'PUT' && (!req.authUser || req.authUser.role !== 'Admin')) return res.status(403).json({ error: 'Only the Admin can change this setting.' });
  if (key === 'portal-settings' && req.method === 'PUT') _ppCache = { at: 0, v: null };
  if (key === 'portal-settings' && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can change the parent portal settings.' });
  if (key === 'help-settings' && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can change the help content.' });
  if (key === 'teacher-portal-settings' && req.method === 'PUT') {
    if (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal')) return res.status(403).json({ error: 'Only the Admin or Principal can change the teacher portal settings.' });
    req.body = tpNormalize(req.body); _tpCache = { at: 0, v: null };
  }
  if (key === 'timetable-shared-subjects' && req.method === 'PUT' && (!req.authUser || (req.authUser.role !== 'Admin' && req.authUser.role !== 'Principal'))) return res.status(403).json({ error: 'Only the Admin or Principal can change this setting.' });
  if (await enforceDateLockKv(req, res, key)) return;
  if (ADMIN_ONLY_KV_KEYS.includes(key) && (!req.authUser || req.authUser.role !== 'Admin')) {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  // Settings that control money and security can only be CHANGED by the Admin, and a Student/Parent login can never write to the shared store.
  if ((req.method === 'PUT' || req.method === 'DELETE') && req.authUser) {
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'This login can only view information.' });
    if (PROTECTED_KV_WRITE_KEYS.includes(key) && req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this setting.' });
  }
  // See PARENT_SHARED_REFERENCE_KV_KEYS above — same reasoning as the main
  // dispatcher's PARENT_SHARED_REFERENCE_RESOURCES: a Student/Parent login
  // reading shared reference data (right now, the late-fee policy) needs no
  // staff module permission — there's nothing per-student here to leak.
  const parentSharedKvBypass = req.method === 'GET' && req.authUser && ((PARENT_LOGIN_ROLES.includes(req.authUser.role) && PARENT_SHARED_REFERENCE_KV_KEYS.includes(key)) || teacherReadsTimetable(req, key));
  if (KV_KEY_TO_MODULE[key]) {
    // Plan gating applies regardless of role (including Admin, and the
    // parent/student shared-reference bypass below) — it's about what the
    // school paid for, not who's asking.
    const planOk = await checkPlanModuleAccess(req, res, KV_KEY_TO_MODULE[key]);
    if (!planOk) return;
  }
  if (KV_KEY_TO_MODULE[key] && !parentSharedKvBypass) {
    const allowed = await checkModuleAccess(req, res, KV_KEY_TO_MODULE[key]);
    if (!allowed) return; // checkModuleAccess already sent the 403
  }
  if (req.method === 'GET') {
    const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
    res.setHeader('X-Kv-Rev', conflictRules.revOf(rows.length ? rows[0].value : {}));   // see edit-conflict-rules.js
    return res.status(200).json(await parentScopedKvValue(req, key, rows.length ? rows[0].value : {}));
  }
  if (req.method === 'PUT' && addonForKv(key) === scoutsAddon.ADDON && req.authUser && req.authUser.role !== 'Admin') {
    // Approvals for Scouts & Guides are enforced here, not in the browser. The rules live in addons/scouts-guides.js.
    const prevRows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
    let prev = prevRows.length ? prevRows[0].value : {}; if (typeof prev === 'string') { try { prev = JSON.parse(prev); } catch (_) { prev = {}; } }
    const refused = scoutsAddon.checkWrite(req.authUser.role, prev, req.body);
    if (refused) return res.status(refused.status).json({ error: refused.error });
  }
  if (req.method === 'PUT' && ['inventory-teacher-issues', 'inventory-editions', 'inventory-baseline', 'inventory-adjustments', 'inventory-policy', 'inventory-vendor-returns', 'inventory-reserved-bills', 'inventory-sales', 'inventory-returns', 'inventory-collections', 'inventory-closings', 'inventory-year-closings'].includes(key)) {
    // Approvals and stock-proof records are enforced here, not in the browser. The rules live in inventory-copy-rules.js.
    const role = req.authUser ? req.authUser.role : '';
    let refused = null;
    if (['inventory-editions', 'inventory-baseline', 'inventory-policy', 'inventory-vendor-returns', 'inventory-reserved-bills'].includes(key)) refused = copyRules.checkAdminOnlyWrite(role);
    else if (key === 'inventory-year-closings') {
      // A year closing is Admin only and add-only: a closed year can never be edited or removed, even by the Admin.
      const pr = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
      let pv = pr.length ? pr[0].value : []; if (typeof pv === 'string') { try { pv = JSON.parse(pv); } catch (_) { pv = []; } }
      refused = copyRules.checkYearClosingsWrite(role, pv, req.body);
    }
    else if (role !== 'Admin') {
      const prevRows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
      let prev = prevRows.length ? prevRows[0].value : []; if (typeof prev === 'string') { try { prev = JSON.parse(prev); } catch (_) { prev = []; } }
      let pol = {};
      if (key === 'inventory-sales' || key === 'inventory-returns') {
        const pr = await sql`SELECT value FROM kv_store WHERE \`key\` = 'inventory-policy'`;
        pol = pr.length ? pr[0].value : {}; if (typeof pol === 'string') { try { pol = JSON.parse(pol); } catch (_) { pol = {}; } }
      }
      refused = key === 'inventory-teacher-issues' ? copyRules.checkTeacherIssuesWrite(role, prev, req.body)
        : key === 'inventory-sales' ? copyRules.checkSalesWrite(role, prev, req.body, pol)
        : key === 'inventory-returns' ? copyRules.checkReturnsWrite(role, prev, req.body, pol)
        : key === 'inventory-collections' ? copyRules.checkCollectionsWrite(role, prev, req.body)
        : key === 'inventory-closings' ? copyRules.checkClosingsWrite(role, prev, req.body)
        : copyRules.checkAppendOnlyWrite(role, prev, req.body);
    }
    if (refused) return res.status(refused.status).json({ error: refused.error });
  }
  if (req.method === 'PUT' && ACCT_CONTROL_KEYS.has(key) && req.authUser) {
    const refusedCtl = await acctControlsKvGuard(req, key);
    if (refusedCtl) return res.status(refusedCtl.status).json({ error: refusedCtl.error });
  }
  if (req.method === 'PUT' && key === 'fee-cash-settings' && req.authUser) {
    // The Admin's ON/OFF switch and limits for cash kept with the accountant. The rules live in fee-refund-rules.js.
    const rd0 = async (k, d) => { const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`; let v = rows.length ? rows[0].value : d; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = d; } } return v; };
    const refused = refundRules.checkCashSettingsWrite({ name: req.authUser.name, role: req.authUser.role }, await rd0('fee-cash-settings', {}), req.body, (await rd0('fee-cash-submissions', [])).length > 0, new Date());
    if (refused) return res.status(refused.status).json({ error: refused.error });
    try { auditNote(req.authUser.name, req.authUser.role, 'CASH_SETTINGS', 'fee-cash-settings', null, 'Cash Submission ' + (req.body.enabled ? 'ON from ' + req.body.startDate : 'OFF') + ', keep limit ' + req.body.maxRetain + ', receipt confirm ' + (req.body.requireReceipt ? 'yes' : 'no'), clientIp(req)); } catch (_) {}
  }
  if (req.method === 'PUT' && key === 'fee-cash-submissions' && req.authUser) {
    // Cash handovers are checked here, not only in the browser. The rules live in fee-refund-rules.js.
    const rd1 = async (k, d) => { const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`; let v = rows.length ? rows[0].value : d; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = d; } } return v; };
    const prevS = await rd1('fee-cash-submissions', []); const prevList = Array.isArray(prevS) ? prevS : [];
    const settings = (await rd1('fee-cash-settings', {})) || {};
    const refunds = await rd1('fee-refunds', []);
    const figures = {};
    if (Array.isArray(req.body)) for (const c of req.body.slice(prevList.length)) {
      const f = String((c && c.fromDate) || ''), t = String((c && c.toDate) || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || f > t || figures[f + '|' + t]) continue;
      const rows = await sql.query('SELECT date, mode, amount, voided, void_type FROM payments WHERE date >= $1 AND date <= $2', [f, t]);
      figures[f + '|' + t] = refundRules.cashFiguresFor(f, t, rows.map(r => ({ date: r.date, mode: r.mode, amount: r.amount, voided: r.voided, voidType: r.void_type })), refunds);
    }
    const ov = await getRoleOverride(req.authUser.role);
    const isAdmin = req.authUser.role === 'Admin';
    const perm = (act, dflt) => isAdmin || (ov && ov.managefee_reports !== undefined ? !!ov.managefee_reports[act] : dflt);
    const closedDays = refundRules.activeClosedDates(await rd1('fee-day-closings', []));
    const refused = refundRules.checkCashSubmissionsWrite({ name: req.authUser.name, role: req.authUser.role }, prevList, req.body, { now: new Date(), settings, figures, closedDays, canCreate: perm('create', true), canApprove: perm('approve', req.authUser.role === 'Principal') });
    if (refused) { try { auditNote(req.authUser.name, req.authUser.role, 'CASH_SUBMIT_BLOCKED', 'fee-cash-submissions', null, String(refused.error).slice(0, 180), clientIp(req)); } catch (_) {} return res.status(refused.status).json({ error: refused.error }); }
    try {
      const before = prevList.length;
      (req.body || []).slice(before).forEach(c => auditNote(req.authUser.name, req.authUser.role, 'CASH_SUBMITTED', 'fee-cash-submissions', c.id, c.fromDate + ' to ' + c.toDate + ': expected ' + c.expectedCash + ', counted ' + c.countedCash + ', variance ' + c.variance + ', handed over ' + c.handedOver + ', kept ' + c.retained + (c.lateDays ? ' (submitted ' + c.lateDays + ' day(s) after the last day)' : ''), clientIp(req)));
      (req.body || []).slice(0, before).forEach((c, i) => { const o = prevList[i]; if (c.reopened && !o.reopened) auditNote(req.authUser.name, req.authUser.role, 'CASH_REOPENED', 'fee-cash-submissions', c.id, c.fromDate + ' to ' + c.toDate + ' reopened', clientIp(req)); else if (c.status === 'received' && o.status !== 'received') auditNote(req.authUser.name, req.authUser.role, 'CASH_RECEIVED', 'fee-cash-submissions', c.id, c.fromDate + ' to ' + c.toDate + ': ' + c.handedOver + ' received', clientIp(req)); });
    } catch (_) {}
  }
  if (req.method === 'PUT' && key === 'fee-day-closings' && req.authUser) {
    // Day-end closing is checked here, not only in the browser. The rules live in fee-refund-rules.js.
    const rd = async (k, d) => { const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`; let v = rows.length ? rows[0].value : d; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = d; } } return v; };
    const prev = await rd('fee-day-closings', []);
    const prevList = Array.isArray(prev) ? prev : [];
    const expected = {};
    if (Array.isArray(req.body)) {
      const refunds = await rd('fee-refunds', []);
      for (const c of req.body.slice(prevList.length)) {
        const d = String((c && c.date) || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || expected[d] !== undefined) continue;
        const rows = await sql.query('SELECT date, mode, amount, voided, void_type FROM payments WHERE date = $1', [d]);
        expected[d] = refundRules.expectedCashFor(d, rows.map(r => ({ date: r.date, mode: r.mode, amount: r.amount, voided: r.voided, voidType: r.void_type })), refunds);
      }
    }
    const refused = refundRules.checkDayClosingsWrite({ name: req.authUser.name, role: req.authUser.role }, prevList, req.body, { now: new Date(), expected, canCreate: await subPagePerm(req, 'managefee_reports', 'create', true), cashMode: !!((await rd('fee-cash-settings', {})) || {}).enabled });
    if (refused) { try { auditNote(req.authUser.name, req.authUser.role, 'DAY_CLOSE_BLOCKED', 'fee-day-closings', null, String(refused.error).slice(0, 180), clientIp(req)); } catch (_) {} return res.status(refused.status).json({ error: refused.error }); }
    try { const before = prevList.length; (req.body || []).slice(before).forEach(c => auditNote(req.authUser.name, req.authUser.role, 'DAY_CLOSED', 'fee-day-closings', c.date, c.date + (c.late ? ' (closed late)' : '') + ': expected ' + c.expectedCash + ', counted ' + c.countedCash + ', variance ' + c.variance, clientIp(req))); (req.body || []).slice(0, before).forEach((c, i) => { if (c.reopened && !prevList[i].reopened) auditNote(req.authUser.name, req.authUser.role, 'DAY_REOPENED', 'fee-day-closings', c.date, c.date + ' reopened', clientIp(req)); }); } catch (_) {}
  }
  if (req.method === 'PUT' && key === 'fee-refunds' && req.authUser) {
    // Refund rules are enforced here, not in the browser. The rules live in fee-refund-rules.js.
    const rd = async (k, d) => { const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`; let v = rows.length ? rows[0].value : d; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = d; } } return v; };
    const prev = await rd('fee-refunds', []);
    const policy = await rd('refund-policy', {});
    const ids = refundRules.refundPaymentIds(req.body);
    const payments = {};
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      const rows = await sql.query('SELECT id, amount, voided FROM payments WHERE id IN (' + part.map((_, j) => '$' + (j + 1)).join(',') + ')', part);
      rows.forEach(r => { payments[String(r.id)] = { amount: Number(r.amount), voided: !!r.voided && Number(r.voided) !== 0 }; });
    }
    const ov = await getRoleOverride(req.authUser.role);
    const canApprove = req.authUser.role === 'Admin' || (ov && ov.managefee_refunds !== undefined ? !!ov.managefee_refunds.approve : req.authUser.role === 'Principal');
    const lim = Number(policy && policy.principalLimit);
    const refused = refundRules.checkRefundsWrite({ name: req.authUser.name, role: req.authUser.role }, Array.isArray(prev) ? prev : [], req.body, { payments, canApprove, principalLimit: isFinite(lim) && lim >= 0 ? lim : 10000 });
    if (refused) { try { auditNote(req.authUser.name, req.authUser.role, 'REFUND_BLOCKED', 'fee-refunds', null, String(refused.error).slice(0, 180), clientIp(req)); } catch (_) {} return res.status(refused.status).json({ error: refused.error }); }
  }
  if (req.method === 'PUT' && key === 'transport-boardings') {
    // Boarding marks are written by the driver page only. Anyone else may read them; only the Admin may correct them.
    const refused = copyRules.checkAdminOnlyWrite(req.authUser ? req.authUser.role : '');
    if (refused) return res.status(refused.status).json({ error: refused.error });
    if (!Array.isArray(req.body)) return res.status(400).json({ error: 'Invalid boarding data.' });
  }
  if (req.method === 'PUT' && key === 'transport-settings') {
    // The switch that shows buses and trips to parents is the Admin's alone.
    const refused = copyRules.checkAdminOnlyWrite(req.authUser ? req.authUser.role : '');
    if (refused) return res.status(refused.status).json({ error: refused.error });
    const b = req.body;
    if (!b || typeof b !== 'object' || Array.isArray(b) || (b.showToParents !== undefined && typeof b.showToParents !== 'boolean')) return res.status(400).json({ error: 'Invalid setting.' });
  }
  if (req.method === 'PUT' && ['transport-routes', 'transport-trips', 'transport-trip-riders', 'transport-runs'].includes(key)) {
    // Bus trips, riders and daily runs are checked here, not only in the browser. The rules live in transport-trip-rules.js.
    const readKv = async (k, dflt) => {
      const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`;
      let v = rows.length ? rows[0].value : dflt; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = dflt; } }
      return Array.isArray(v) ? v : dflt;
    };
    const role = req.authUser ? req.authUser.role : '';
    const prev = await readKv(key, []);
    let refused = null;
    if (key === 'transport-routes') refused = tripRules.checkRoutesWrite(role, prev, req.body, await readKv('transport-trips', []));
    else if (key === 'transport-trips') refused = tripRules.checkTripsWrite(role, prev, req.body, await readKv('transport-routes', []), await readKv('transport-trip-riders', []));
    else if (key === 'transport-trip-riders') refused = tripRules.checkRidersWrite(role, prev, req.body, await readKv('transport-trips', []), await readKv('transport-routes', []));
    else refused = tripRules.checkRunsWrite(role, prev, req.body, await readKv('transport-trips', []));
    if (refused) return res.status(refused.status).json({ error: refused.error });
  }
  if (req.method === 'PUT' && key === 'syllabus-topics' && req.authUser && req.authUser.role === 'Teacher') {
    // The topics are one list saved as a whole. Every topic a Teacher adds, changes or removes must be for a class,
    // section and subject they teach; topics they did not touch are left exactly as they were.
    const scope = await getTeacherScope(req.authUser.id);
    const prevRows = await sql`SELECT value FROM kv_store WHERE \`key\` = 'syllabus-topics'`;
    let prev = prevRows.length ? prevRows[0].value : []; if (typeof prev === 'string') { try { prev = JSON.parse(prev); } catch (_) { prev = []; } }
    const next = Array.isArray(req.body) ? req.body : null;
    if (!next || !Array.isArray(prev)) return res.status(400).json({ error: 'Invalid syllabus list.' });
    const byId = (arr) => { const m = new Map(); arr.forEach(t => { if (t && t.id) m.set(t.id, t); }); return m; };
    const a = byId(prev), b = byId(next);
    const touched = [];
    b.forEach((t, id) => { if (!a.has(id) || JSON.stringify(a.get(id)) !== JSON.stringify(t)) { touched.push(t); if (a.has(id)) touched.push(a.get(id)); } });
    a.forEach((t, id) => { if (!b.has(id)) touched.push(t); });
    for (const t of touched) {
      if (!(await teacherMayTeach(scope, t))) return res.status(403).json({ error: 'You can only manage syllabus topics for a class and subject you are assigned to teach.' });
    }
  }
  if (req.method === 'PUT') {
    const value = req.body;
    const json = JSON.stringify(value === undefined ? {} : value);
    // Saves of the same key run one after another, so the revision check and the write cannot interleave (edit-conflict-rules.js).
    return await kvPutLock(key, async () => {
      let summary = null, beforeVal = null, beforeRaw = {};
      try {
        const prev = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
        let before = prev.length ? prev[0].value : {}; if (typeof before === 'string') { try { before = JSON.parse(before); } catch (_) {} }
        beforeRaw = before;
        beforeVal = before;
        // Simultaneous-edit protection: the browser says which version it started from; if the stored data has moved on, refuse (nothing is overwritten).
        const refusedRev = conflictRules.checkRev(req.get(conflictRules.REV_HEADER), before, await editGuardOn());
        if (refusedRev) {
          auditNote(req.authUser ? req.authUser.name : '', req.authUser ? req.authUser.role : '', 'EDIT_CONFLICT', 'kv', key, 'A save was refused because someone else had changed the same data a moment earlier', null);
          return res.status(refusedRev.status).json({ error: refusedRev.error, code: refusedRev.code });
        }
        summary = kvChangeSummary(before, value === undefined ? {} : value);
        if (key === 'inventory-items' && summary) { const d = copyRules.describeItemChanges(before, value); if (d) summary += ' | ' + d; }
      } catch (_) { summary = 'updated'; }
      await sql`
        INSERT INTO kv_store (\`key\`, value, updated_at) VALUES (${key}, ${json}::jsonb, now())
        ON DUPLICATE KEY UPDATE value = ${json}::jsonb, updated_at = now()
      `;
      if (summary && req.authUser) auditNote(req.authUser.name, req.authUser.role, 'SETTING', 'kv', key, summary, null);
      if (key === 'pending-approvals') approvalsChanged(beforeVal, value, req.authUser).catch(e => console.error('approvals alert error:', e && e.message));
      let rev = null;
      try { const now = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`; rev = conflictRules.revOf(now.length ? now[0].value : {}); } catch (_) { /* the browser simply reads it again */ }
      return res.status(200).json({ ok: true, rev });
    });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}
// Sign-in speed: loading the app used to fire ~45 separate /api/kv/:key requests, each
// queued behind the others. This returns many settings keys in ONE response, applying the
// very same per-key rules as handleKv (Admin-only keys, module permission, plan gating):
// a key the caller isn't allowed to read is simply left out, and the client then falls
// back to the normal per-key request (which answers 403 exactly as before).
app.get('/api/kv-batch', async (req, res) => {
  try {
    const keys = Array.from(new Set(String(req.query.keys || '').split(',').map(k => k.trim()).filter(Boolean))).slice(0, 80);
    const quiet = { denied: false, status() { return this; }, json() { this.denied = true; return this; }, setHeader() {} };
    const allowed = [];
    for (const key of keys) {
      if (ADMIN_ONLY_KV_KEYS.includes(key) && (!req.authUser || req.authUser.role !== 'Admin')) continue;
      const parentShared = req.authUser && ((PARENT_LOGIN_ROLES.includes(req.authUser.role) && PARENT_SHARED_REFERENCE_KV_KEYS.includes(key)) || teacherReadsTimetable(req, key));
      if (KV_KEY_TO_MODULE[key]) {
        if (!(await checkPlanModuleAccess(req, quiet, KV_KEY_TO_MODULE[key]))) continue;
        if (!parentShared && !(await checkModuleAccess(req, quiet, KV_KEY_TO_MODULE[key], true))) continue;
      }
      allowed.push(key);
    }
    const out = {};
    if (allowed.length) {
      const rows = await sql`SELECT \`key\` AS k, value FROM kv_store WHERE \`key\` IN (${allowed})`;
      const byKey = {};
      rows.forEach(r => { byKey[r.k] = r.value; });
      const revSrc = {}; allowed.forEach(k => { revSrc[k] = (k in byKey) ? byKey[k] : {}; });
      res.setHeader('X-Kv-Revs', conflictRules.revsHeader(revSrc));   // see edit-conflict-rules.js
      for (const k of allowed) out[k] = await parentScopedKvValue(req, k, (k in byKey) ? byKey[k] : {});
    }
    return res.status(200).json(out);
  } catch (err) {
    console.error('kv-batch error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.all('/api/kv/:key', async (req, res) => {
  try {
    return await handleKv(req, res, req.params.key);
  } catch (err) {
    console.error(`kv API error (${req.params.key}):`, err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});


// ---------- Public website extras (read-only, no login) ----------
// Everything the public site shows beyond notices/gallery/leadership: alumni, achievements, safety
// points, vehicles + tracking links, admission copy. Authored in the ERP (Website Gallery > Website
// Content, stored under kv key 'website-extras'). Only items marked visible are sent, and the
// teacher:student ratio is computed from counts only — no names or per-student data ever leave here.
app.get('/api/website-extras', async (req, res) => {
  try {
    const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = 'website-extras'`;
    const x = (rows.length && rows[0].value) || {};
    const vis = a => (Array.isArray(a) ? a : []).filter(i => i && i.show !== false);
    const out = {
      alumni: vis(x.alumni), achievements: vis(x.achievements), safety: vis(x.safety),
      downloads: vis(x.downloads).filter(d => /^https?:\/\//i.test(d.url || '')).map(d => ({ id: d.id, title: d.title, url: d.url })),
      scouts: { detail: String((x.scouts || {}).detail || '').slice(0, 600), classes: String((x.scouts || {}).classes || '').slice(0, 120) },
      transport: x.transport || {}, recognition: { board: (x.recognition || {}).board, medium: (x.recognition || {}).medium, recognition: (x.recognition || {}).recognition, timings: (x.recognition || {}).timings }, admission: x.admission || {}, results: x.results || {}, visible: x.visible || {}, academics: x.academics || {}, ratio: x.ratio || {}
    };
    let students = 0, teachers = 0;
    try {
      students = Number((await sql`SELECT COUNT(*) AS c FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = '' OR status = 'Active')`)[0].c) || 0;
      teachers = Number((await sql`SELECT COUNT(*) AS c FROM staff WHERE (status IS NULL OR status = '' OR status = 'Active') AND LOWER(COALESCE(designation, '')) LIKE '%teach%'`)[0].c) || 0;
    } catch (e) {}
    out.counts = { students, teachers };
    // Scouts & Guides (optional add-on): only public-safe facts leave here, and only for a school that has the add-on and has it switched on.
    try {
      if (!addonOn(scoutsAddon.ADDON.id)) { delete out.scouts; out.visible = Object.assign({}, out.visible || {}, { scouts: false }); }
      else {
        const sg = await sql`SELECT value FROM kv_store WHERE \`key\` = 'scouts-guides'`;
        const summary = scoutsAddon.websiteSummary((sg.length && sg[0].value) || {});
        if (summary) out.scouts = Object.assign({}, out.scouts || {}, summary);
        else out.visible = Object.assign({}, out.visible || {}, { scouts: false });   // the school switched Scouts & Guides off
      }
    } catch (e) {}
    // Policy pages (Privacy, Terms, Fee/Refund, Admission): sent only when the school ticked "Show on website" and wrote some text.
    // Plain text only; the website draws it safely. Capped in size so a mistake cannot make this response huge.
    out.policies = {};
    ['privacy', 'terms', 'refund', 'admission'].forEach(k => {
      const p = (x.policies || {})[k];
      if (p && p.show === true && String(p.body || '').trim()) {
        out.policies[k] = { title: String(p.title || '').slice(0, 120), body: String(p.body).slice(0, 20000), updated: /^\d{4}-\d{2}-\d{2}$/.test(String(p.updated || '')) ? p.updated : '' };
      }
    });
    // Sports section: OFF unless the school ticked it. Only short plain text leaves here (caps keep a mistake from making the reply huge);
    // the photos come from the gallery (category 'sports'), not from here.
    {
      const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
      const on = ((x.visible || {}).sports === true);
      out.visible = Object.assign({}, out.visible || {}, { sports: on });
      if (on) {
        const si = x.sportsInfo || {};
        out.sports = {
          intro: clip(si.intro, 600), games: clip(si.games, 400), facilities: clip(si.facilities, 400),
          items: vis(x.sports).slice(0, 60).map(i => ({ id: clip(i.id, 40), title: clip(i.title, 140), sport: clip(i.sport, 60), year: clip(i.year, 20), level: clip(i.level, 40), detail: clip(i.detail, 400) })).filter(i => i.title)
        };
      }
    }
    res.set('Cache-Control', 'public, max-age=60');
    return res.status(200).json(out);
  } catch (err) {
    console.error('website-extras error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// ---------- Public website visitor counter ----------
// The website calls POST once per browser per day, and GET to show the total. Only a per-day number is kept
// (no IP, no cookie, nothing about the person). Obvious bots are ignored and one address can add at most
// 3 visits an hour. The number is sent to the website from the first visit (VISIT_COUNT_MIN, default 0, can hold it back until a larger number).
const VISIT_COUNT_MIN = (process.env.VISIT_COUNT_MIN !== undefined && process.env.VISIT_COUNT_MIN !== '' && Number.isFinite(Number(process.env.VISIT_COUNT_MIN))) ? Math.max(0, Number(process.env.VISIT_COUNT_MIN)) : 0;
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python|axios|java\//i;
const visitHits = new Map();   // ip -> [timestamps]
async function siteVisitTotal() {
  const rows = await sql`SELECT COALESCE(SUM(n), 0) AS t FROM site_visits`;
  return Number(rows && rows[0] && rows[0].t) || 0;
}
function visitReply(total) { return (total >= VISIT_COUNT_MIN && total > 0) ? { show: true, total } : { show: false }; }
app.get('/api/site-visits', async (req, res) => {
  try { res.set('Cache-Control', 'public, max-age=60'); return res.json(visitReply(await siteVisitTotal())); }
  catch (err) { return res.json({ show: false }); }
});
app.post('/api/site-visit', async (req, res) => {
  try {
    const ua = String(req.headers['user-agent'] || '');
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const ip = fwd || req.socket.remoteAddress || 'unknown';
    const now = Date.now(), hits = (visitHits.get(ip) || []).filter(t => now - t < 3600000);
    if (!ua || BOT_UA.test(ua) || hits.length >= 3) return res.json(visitReply(await siteVisitTotal()));
    hits.push(now); visitHits.set(ip, hits);
    if (visitHits.size > 5000) visitHits.clear();
    const day = new Date(now + 19800000).toISOString().slice(0, 10);   // India date
    await sql`INSERT INTO site_visits (day, n) VALUES (${day}, 1) ON DUPLICATE KEY UPDATE n = n + 1`;
    return res.json(visitReply(await siteVisitTotal()));
  } catch (err) { return res.json({ show: false }); }
});

// ---------- Alumni: share your story (website form -> ERP approval -> website) ----------
// A former student fills a short form on the website. It is saved here as "pending" (kv key
// 'alumni-submissions') and shown to the school in Website > Alumni & Achievements, with the contact
// they gave (never sent to the website). Nothing appears publicly until the school approves it there.
const alumniHits = new Map(); let alumniGlobal = { n: 0, since: Date.now() };
app.post('/api/alumni-submit', async (req, res) => {
  try {
    const b = req.body || {};
    if (b.website) return res.status(201).json({ ok: true });                       // hidden field only bots fill
    const now = Date.now();
    if (now - alumniGlobal.since > 3600000) alumniGlobal = { n: 0, since: now };
    const fwd = req.headers['x-forwarded-for']; const ip = (fwd ? String(fwd).split(',').pop().trim() : '') || req.socket.remoteAddress || 'x';
    const rec = (alumniHits.get(ip) || []).filter(t => now - t < 3600000);
    if (rec.length >= 3 || alumniGlobal.n >= 40) return res.status(429).json({ error: 'Too many submissions just now. Please try again later, or call the school office.' });
    const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    const name = clean(b.name, 80), batch = clean(b.batch, 20), nowDoing = clean(b.now, 120), quote = clean(b.quote, 400), contact = clean(b.contact, 80);
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    if (!batch) return res.status(400).json({ error: 'Please enter your batch (the year you passed 10th).' });
    if (!contact) return res.status(400).json({ error: 'Please give a phone number or email so the school can reach you. It is never shown on the website.' });
    if (/https?:\/\/|www\./i.test(name + ' ' + nowDoing + ' ' + quote)) return res.status(400).json({ error: 'Please do not include web links.' });
    const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = 'alumni-submissions'`;
    let list = rows.length ? rows[0].value : []; if (typeof list === 'string') { try { list = JSON.parse(list); } catch (e) { list = []; } }
    if (!Array.isArray(list)) list = [];
    if (list.length >= 200) return res.status(429).json({ error: 'The school has many entries waiting. Please try again later.' });
    list.push({ id: 'as' + now.toString(36) + Math.random().toString(36).slice(2, 6), name, batch, now: nowDoing, quote, contact, at: new Date(now).toISOString() });
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('alumni-submissions', ${JSON.stringify(list)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    rec.push(now); alumniHits.set(ip, rec); alumniGlobal.n++; if (alumniHits.size > 5000) alumniHits.clear();
    alertOffice({ title: 'New alumni story to review', body: `${name} (batch ${batch})${nowDoing ? ' · ' + nowDoing : ''}`, tag: 'alumni-new', url: '/?view=websitegallery' });
    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error('alumni-submit error:', err);
    return res.status(500).json({ error: 'Something went wrong. Please try again or call the school office.' });
  }
});

// ---------- Voucher register tables ----------
// doc_number_log: who asked for each voucher/receipt number, and when — so an Admin looking at a gap
// (e.g. PV/26-27/000118 never saved) can see whose screen it was issued to. Best-effort: never blocks issuing.
// doc_gap_notes: the Admin's explanation for a number issued with no document behind it.
// Short VARCHARs keep the composite key small on any MySQL row format.
var _registerTablesReady = null;
function ensureRegisterTables() {
  if (!_registerTablesReady) {
    _registerTablesReady = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS doc_number_log (
        id BIGINT AUTO_INCREMENT PRIMARY KEY, series VARCHAR(40) NOT NULL, period VARCHAR(40) NOT NULL, seq INT NOT NULL,
        doc_number VARCHAR(191), issued_by TEXT, issued_role TEXT, issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_doc_number_log_lookup (series, period, seq)
      )`;
      await sql`CREATE TABLE IF NOT EXISTS doc_gap_notes (
        series VARCHAR(40) NOT NULL, period VARCHAR(40) NOT NULL, seq INT NOT NULL,
        reason TEXT, noted_by TEXT, noted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (series, period, seq)
      )`;
    })().catch(err => { _registerTablesReady = null; throw err; });
  }
  return _registerTablesReady;
}

// ---------- Document numbering (Income/Payment vouchers, and any future series) ----------
// Indian schools run their financial year April -> March; a receipt/payment
// voucher series conventionally restarts at 1 each financial year rather
// than counting up forever. "26-27" means FY starting April 2026.
function currentFinancialYear() {
  const now = new Date();
  const y = now.getFullYear();
  const startY = now.getMonth() + 1 >= 4 ? y : y - 1; // Jan-Mar still belongs to the FY that started the previous April
  return String(startY % 100).padStart(2, '0') + '-' + String((startY + 1) % 100).padStart(2, '0');
}
// Add a series here (and give it a prefix) any time a new numbered-document
// type needs the same guarantee — e.g. Fee Receipts or Inventory bills later —
// nothing else about this endpoint needs to change.
const DOC_SERIES_PREFIX = {
  income_voucher: 'RV',   // Receipt Voucher — money coming in, other than a fee payment
  payment_voucher: 'PV',  // Payment Voucher — money going out
  journal_voucher: 'JV',  // Journal Voucher — Accounting > Journal Vouchers (the screen already asks for this series)
};
// A number that was issued but never got a voucher (network dropped between "number issued" and "voucher saved")
// is handed out AGAIN instead of being lost:
//   1. Same attempt retried (the browser sends the same draftKey) -> the same number comes back.
//   2. Otherwise the lowest unused number from earlier in the year is given before a new one is opened.
// A number is only treated as unused after DOC_ORPHAN_GRACE_MIN minutes (so a slow save in progress is never
// stolen) and never when the Admin has already written a reason for it in the Voucher Register.
const DOC_ORPHAN_GRACE_MIN = Math.max(0, Number(process.env.DOC_ORPHAN_GRACE_MIN ?? 3) || 0);
var _draftTableReady = null;
function ensureDraftKeyTable() {
  if (!_draftTableReady) {
    _draftTableReady = sql`CREATE TABLE IF NOT EXISTS doc_draft_keys (
      series VARCHAR(40) NOT NULL, draft_key VARCHAR(64) NOT NULL, period VARCHAR(40) NOT NULL, seq INT NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (series, draft_key)
    )`.catch(err => { _draftTableReady = null; throw err; });
  }
  return _draftTableReady;
}
async function savedSeqSet(src, period) {
  const rows = await sql.query(`SELECT DISTINCT ${src.col} AS no FROM ${src.table} WHERE ${src.col} LIKE $1`, [`${src.prefix}/${period}/%`]);
  const tail = new RegExp('^' + src.prefix + '/' + period + '/(\\d+)$');
  const set = new Set();
  rows.forEach(r => { const m = tail.exec(String(r.no || '')); if (m) set.add(parseInt(m[1], 10)); });
  return set;
}
app.post('/api/next-doc-number', async (req, res) => {
  try {
    const series = req.body && req.body.series;
    const prefix = DOC_SERIES_PREFIX[series];
    if (!prefix) return res.status(400).json({ error: 'Unknown numbering series: ' + series });
    const period = currentFinancialYear();
    const src = REGISTER_SERIES[series];   // journal vouchers have no register table: they keep plain numbering
    const rawKey = req.body && req.body.draftKey;
    const draftKey = src && typeof rawKey === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(rawKey) ? rawKey : null;
    const by = (req.authUser && req.authUser.name) || '', role = (req.authUser && req.authUser.role) || '';
    const fmt = n => `${prefix}/${period}/${String(n).padStart(6, '0')}`;
    // Look only (journal vouchers): shows the number the next voucher will get, without using it up.
    if (req.body && req.body.peek === true && !src) {
      const c = await sql.query('SELECT next_seq FROM doc_counters WHERE series = $1 AND period = $2', [series, period]);
      return res.status(200).json({ docNumber: fmt(c.length ? Math.max(1, Number(c[0].next_seq) || 1) : 1), peek: true });
    }
    const result = await withKeyLock('docno:' + series, async () => {
      let seq = 0, reused = false;
      let saved = null;
      if (src) {
        await ensureRegisterTables();
        await ensureDraftKeyTable();
        saved = await savedSeqSet(src, period);
        // 1. Same attempt asking again (retry, lost reply, page reloaded): give back the number it already has.
        if (draftKey) {
          const k = await sql.query('SELECT period, seq FROM doc_draft_keys WHERE series = $1 AND draft_key = $2', [series, draftKey]);
          if (k.length && k[0].period === period && !saved.has(Number(k[0].seq))) { seq = Number(k[0].seq); reused = true; }
        }
        // 2. Hand out the lowest unused number from earlier in the year before opening a new one.
        if (!seq) {
          const c = await sql.query('SELECT next_seq FROM doc_counters WHERE series = $1 AND period = $2', [series, period]);
          const top = c.length ? Number(c[0].next_seq) || 0 : 0;
          if (top > 0) {
            const notes = new Set((await sql.query('SELECT seq FROM doc_gap_notes WHERE series = $1 AND period = $2', [series, period])).map(r => Number(r.seq)));
            const recent = new Set((await sql.query(
              `SELECT seq FROM doc_number_log WHERE series = $1 AND period = $2 AND issued_at > (NOW() - INTERVAL ${DOC_ORPHAN_GRACE_MIN} MINUTE)`, [series, period])).map(r => Number(r.seq)));
            (await sql.query(
              `SELECT seq FROM doc_draft_keys WHERE series = $1 AND period = $2 AND updated_at > (NOW() - INTERVAL ${DOC_ORPHAN_GRACE_MIN} MINUTE)`, [series, period])).forEach(r => recent.add(Number(r.seq)));
            for (let n = 1; n <= top; n++) {
              if (saved.has(n) || notes.has(n) || recent.has(n)) continue;
              seq = n; reused = true; break;
            }
          }
        }
      }
      if (!seq) seq = await nextDocSeq(series, period);
      if (src && draftKey) {
        // Another attempt may still point at this number: it must not get it back as well.
        await sql.query('DELETE FROM doc_draft_keys WHERE series = $1 AND period = $2 AND seq = $3 AND draft_key <> $4', [series, period, seq, draftKey]);
        await sql.query(
          `INSERT INTO doc_draft_keys (series, draft_key, period, seq) VALUES ($1, $2, $3, $4)
           ON DUPLICATE KEY UPDATE period = VALUES(period), seq = VALUES(seq), updated_at = CURRENT_TIMESTAMP`,
          [series, draftKey, period, seq]);
      }
      return { seq, reused };
    });
    const docNumber = fmt(result.seq);
    // Remember who this number went to (best-effort — see doc_number_log).
    try {
      await ensureRegisterTables();
      await sql.query('INSERT INTO doc_number_log (series, period, seq, doc_number, issued_by, issued_role) VALUES ($1, $2, $3, $4, $5, $6)',
        [series, period, result.seq, docNumber, by, role]);
    } catch (logErr) { console.error('doc_number_log write failed (number still issued):', logErr.message); }
    return res.status(200).json({ docNumber, reused: result.reused });
  } catch (err) {
    console.error('next-doc-number error:', err);
    return res.status(500).json({ error: 'Could not issue a document number.' });
  }
});

// ---------- Voucher & receipt register (Admin) ----------
// A document number is issued by the server the moment Save is pressed, and the
// document itself is stored a moment later. If anything goes wrong in between
// (connection drop, duplicate-entry guard, page closed) the number is used up
// with no document behind it — a gap such as PV/26-27/000118. The register
// lists every such gap per series + period so the Admin can account for it.
//   period = financial year ("26-27") for vouchers, the receipt prefix ("SPS-26-") for fee receipts.
const REGISTER_SERIES = {
  payment_voucher: { prefix: 'PV', table: 'acct_expenses', col: 'voucher_no', label: 'Payment Vouchers', kind: 'voucher' },
  income_voucher:  { prefix: 'RV', table: 'acct_income',   col: 'voucher_no', label: 'Receipt Vouchers', kind: 'voucher' },
  fee_receipt:     { prefix: '',   table: 'payments',      col: 'receipt_no', label: 'Fee Receipts',     kind: 'receipt' },
};
function registerNumber(src, period, n) {
  return src.kind === 'voucher'
    ? `${src.prefix}/${period}/${String(n).padStart(6, '0')}`
    : period + String(n).padStart(6, '0');
}
function validRegisterPeriod(src, period) {
  return src.kind === 'voucher' ? /^\d{2}-\d{2}$/.test(period) : /^[A-Za-z0-9-]{2,20}$/.test(period);
}
app.get('/api/voucher-gaps', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can view the voucher register.' });
    const series = String(req.query.series || 'payment_voucher');
    const src = REGISTER_SERIES[series];
    if (!src) return res.status(400).json({ error: 'Unknown series.' });
    await ensureRegisterTables();
    // Known periods for this series, newest first — feeds the period picker.
    const periodsRows = await sql.query('SELECT DISTINCT period FROM doc_counters WHERE series = $1 ORDER BY period DESC', [series]);
    const periods = periodsRows.map(r => r.period);
    // Fee receipts saved without the server counter (imported or demo data) still deserve a view: also offer every
    // receipt prefix found on saved payments, e.g. "REHS-26-" from "REHS-26-000041".
    if (src.kind === 'receipt') {
      const pre = await sql.query(`SELECT DISTINCT LEFT(${src.col}, CHAR_LENGTH(${src.col}) - LOCATE('-', REVERSE(${src.col})) + 1) AS p FROM ${src.table} WHERE ${src.col} LIKE '%-%'`);
      pre.forEach(r => { if (r.p && validRegisterPeriod(src, r.p) && !periods.includes(r.p)) periods.push(r.p); });
      periods.sort().reverse();
    }
    let period = String(req.query.period || '');
    if (!validRegisterPeriod(src, period)) period = src.kind === 'voucher' ? currentFinancialYear() : (periods.find(p => !/TEST/i.test(p)) || periods[0] || '');
    if (!period) return res.status(200).json({ series, label: src.label, kind: src.kind, prefix: src.prefix, period: '', periods: [], from: 1, issuedUpTo: 0, savedCount: 0, missingCount: 0, unexplainedCount: 0, missing: [] });
    if (!periods.includes(period)) periods.unshift(period);
    const counter = await sql.query('SELECT next_seq FROM doc_counters WHERE series = $1 AND period = $2', [series, period]);
    // Vouchers: next_seq holds the LAST number issued. Fee receipts: next_seq holds the NEXT number to issue.
    const rawSeq = counter.length ? Number(counter[0].next_seq) || 0 : 0;
    const issuedUpTo = src.kind === 'receipt' ? Math.max(0, rawSeq - 1) : rawSeq;
    // Voided / refunded documents keep their number, so they count as "present".
    const likeStr = src.kind === 'voucher' ? `${src.prefix}/${period}/%` : period + '%';
    const rows = await sql.query(`SELECT DISTINCT ${src.col} AS no FROM ${src.table} WHERE ${src.col} LIKE $1`, [likeStr]);
    const saved = new Set();
    let maxSaved = 0;
    const tail = src.kind === 'voucher'
      ? new RegExp('^' + src.prefix + '/' + period + '/(\\d+)$')
      : new RegExp('^' + period.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
    rows.forEach(r => {
      const m = tail.exec(String(r.no || ''));
      if (m) { const n = parseInt(m[1], 10); saved.add(n); if (n > maxSaved) maxSaved = n; }
    });
    const top = Math.max(issuedUpTo, maxSaved);
    // Vouchers restart at 1 each financial year. Fee receipts may have started above 1 (old receipts predate the
    // server counter), so only numbers from the lowest receipt on record upwards can be judged "missing".
    let from = 1;
    if (src.kind === 'receipt' && saved.size) { from = Infinity; saved.forEach(n => { if (n < from) from = n; }); }
    const logRows = await sql.query('SELECT seq, issued_by, issued_role, issued_at FROM doc_number_log WHERE series = $1 AND period = $2', [series, period]);
    const logBySeq = new Map(logRows.map(r => [Number(r.seq), r]));
    const noteRows = await sql.query('SELECT seq, reason, noted_by, noted_at FROM doc_gap_notes WHERE series = $1 AND period = $2', [series, period]);
    const noteBySeq = new Map(noteRows.map(r => [Number(r.seq), r]));
    const missing = [];
    for (let n = from; n <= top; n++) {
      if (saved.has(n)) continue;
      const lg = logBySeq.get(n), nt = noteBySeq.get(n);
      missing.push({
        seq: n, docNumber: registerNumber(src, period, n),
        issuedTo: lg ? (lg.issued_by || '') : null, issuedRole: lg ? (lg.issued_role || '') : null, issuedAt: lg ? lg.issued_at : null,
        note: nt ? { reason: nt.reason || '', notedBy: nt.noted_by || '', notedAt: nt.noted_at } : null,
        // A receipt number that was issued, never saved and has no reason noted goes to the next receipt automatically.
        reusable: src.kind === 'receipt' && !!lg && !nt,
      });
    }
    return res.status(200).json({
      series, label: src.label, kind: src.kind, prefix: src.prefix, period, periods,
      from, issuedUpTo: top, savedCount: saved.size, missingCount: missing.length,
      unexplainedCount: missing.filter(m => !m.note && !m.reusable).length, reusableCount: missing.filter(m => m.reusable).length, missing,
    });
  } catch (err) {
    console.error('voucher-gaps error:', err);
    return res.status(500).json({ error: 'Could not check the voucher register.' });
  }
});
app.post('/api/voucher-gaps/note', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can annotate missing numbers.' });
    const b = req.body || {};
    const src = REGISTER_SERIES[String(b.series || '')];
    if (!src) return res.status(400).json({ error: 'Unknown series.' });
    const period = String(b.period || '');
    const seq = parseInt(b.seq, 10);
    const reason = String(b.reason || '').trim().slice(0, 500);
    if (!validRegisterPeriod(src, period) || !(seq >= 1)) return res.status(400).json({ error: 'Invalid number.' });
    if (!reason) return res.status(400).json({ error: 'Please type a reason.' });
    await ensureRegisterTables();
    await sql.query(
      `INSERT INTO doc_gap_notes (series, period, seq, reason, noted_by) VALUES ($1, $2, $3, $4, $5)
       ON DUPLICATE KEY UPDATE reason = VALUES(reason), noted_by = VALUES(noted_by), noted_at = CURRENT_TIMESTAMP`,
      [b.series, period, seq, reason, req.authUser.name || '']);
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', 'voucher_gap', ${registerNumber(src, period, seq)})`.catch(() => {});
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('voucher-gaps note error:', err);
    return res.status(500).json({ error: 'Could not save the note.' });
  }
});

// Fee receipt numbers. The browser used to work the next number out from how many payments
// IT had loaded, so two clerks collecting at the same time (or one with a stale page) could
// print the same number. Now the browser asks here, and every number is handed out once,
// in order, from a counter shared by everyone. The counter starts above the highest number
// already on record for that prefix, and only moves forward.
// Issues `count` school receipt numbers for `prefix` (shared by the Collect screens and the online-payment flow).
async function issueReceiptNumbers({ prefix, count, start, draftKey, by, role }) {
    const SERIES = 'fee_receipt';
    const out = await withKeyLock('docno:' + SERIES + ':' + prefix, async () => {
      await ensureRegisterTables();
      await ensureDraftKeyTable();
      // Receipt numbers already saved on payments, e.g. "REHS-26-000041" -> 41.
      const tail = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
      const saved = new Set();
      (await sql.query('SELECT DISTINCT receipt_no FROM payments WHERE receipt_no LIKE $1', [prefix + '%']))
        .forEach(r => { const m = tail.exec(String(r.receipt_no || '')); if (m) saved.add(parseInt(m[1], 10)); });
      const seqs = new Array(count).fill(0);
      const taken = new Set();
      // 1. Same attempt asking again (retry, lost reply, page reloaded): give back the numbers it already has.
      if (draftKey) {
        for (let i = 0; i < count; i++) {
          const k = await sql.query('SELECT period, seq FROM doc_draft_keys WHERE series = $1 AND draft_key = $2', [SERIES, draftKey + '_' + i]);
          if (k.length && k[0].period === prefix) {
            const n = Number(k[0].seq);
            if (n > 0 && !saved.has(n) && !taken.has(n)) { seqs[i] = n; taken.add(n); }
          }
        }
      }
      // 2. Numbers the server issued earlier but no receipt was ever saved for: use them before opening new ones.
      //    Only numbers actually issued (they have a log row) are refilled, so a deliberately raised
      //    "next receipt starts at" is never filled in below.
      if (seqs.includes(0)) {
        const counter = await sql.query('SELECT next_seq FROM doc_counters WHERE series = $1 AND period = $2', [SERIES, prefix]);
        const top = counter.length ? (Number(counter[0].next_seq) || 1) - 1 : 0;
        if (top > 0) {
          const notes = new Set((await sql.query('SELECT seq FROM doc_gap_notes WHERE series = $1 AND period = $2', [SERIES, prefix])).map(r => Number(r.seq)));
          const logged = await sql.query(
            `SELECT seq, MAX(issued_at) AS last_at, MAX(issued_at) > (NOW() - INTERVAL ${DOC_ORPHAN_GRACE_MIN} MINUTE) AS recent
               FROM doc_number_log WHERE series = $1 AND period = $2 GROUP BY seq ORDER BY seq`, [SERIES, prefix]);
          const heldRecently = new Set((await sql.query(
            `SELECT seq FROM doc_draft_keys WHERE series = $1 AND period = $2 AND updated_at > (NOW() - INTERVAL ${DOC_ORPHAN_GRACE_MIN} MINUTE)`, [SERIES, prefix])).map(r => Number(r.seq)));
          for (const row of logged) {
            const n = Number(row.seq);
            if (n > top || saved.has(n) || notes.has(n) || taken.has(n) || heldRecently.has(n) || Number(row.recent)) continue;
            const slot = seqs.indexOf(0);
            if (slot < 0) break;
            seqs[slot] = n; taken.add(n);
          }
        }
      }
      // 3. Anything still missing gets brand-new numbers from the shared counter.
      const need = seqs.filter(n => !n).length;
      if (need > 0) {
        let minNext = start;
        const existing = await sql.query('SELECT next_seq FROM doc_counters WHERE series = $1 AND period = $2', [SERIES, prefix]);
        if (!existing.length) {
          const mx = saved.size ? Math.max(...saved) : 0;
          minNext = Math.max(start, mx + 1);
        }
        const first = await reserveDocSeqRange(SERIES, prefix, need, minNext);
        let k = 0;
        for (let i = 0; i < count; i++) if (!seqs[i]) seqs[i] = first + (k++);
      }
      if (draftKey) {
        for (let i = 0; i < count; i++) {
          await sql.query('DELETE FROM doc_draft_keys WHERE series = $1 AND period = $2 AND seq = $3 AND draft_key <> $4', [SERIES, prefix, seqs[i], draftKey + '_' + i]);
          await sql.query(
            `INSERT INTO doc_draft_keys (series, draft_key, period, seq) VALUES ($1, $2, $3, $4)
             ON DUPLICATE KEY UPDATE period = VALUES(period), seq = VALUES(seq), updated_at = CURRENT_TIMESTAMP`,
            [SERIES, draftKey + '_' + i, prefix, seqs[i]]);
        }
      }
      return seqs;
    });
    const numbers = out.map(n => prefix + String(n).padStart(6, '0'));
    // Remember who these numbers went to (best-effort — see doc_number_log).
    try {
      for (let i = 0; i < count; i++) {
        await sql.query('INSERT INTO doc_number_log (series, period, seq, doc_number, issued_by, issued_role) VALUES ($1, $2, $3, $4, $5, $6)',
          ['fee_receipt', prefix, out[i], numbers[i], by, role]);
      }
    } catch (logErr) { console.error('doc_number_log write failed (numbers still issued):', logErr.message); }
    return numbers;
}
app.post('/api/receipt-numbers', async (req, res) => {
  try {
    if (!req.authUser || PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not allowed.' });
    }
    const b = req.body || {};
    const prefix = String(b.prefix || '');
    if (!/^[A-Za-z0-9-]{2,20}$/.test(prefix)) return res.status(400).json({ error: 'Invalid receipt prefix.' });
    const count = Math.max(1, Math.min(parseInt(b.count, 10) || 1, 20));
    const start = Math.max(1, parseInt(b.start, 10) || 1);
    const rawKey = b.draftKey;
    const draftKey = typeof rawKey === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(rawKey) ? rawKey : null;
    const by = req.authUser.name || '', role = req.authUser.role || '';
    const SERIES = 'fee_receipt';
    const numbers = await issueReceiptNumbers({ prefix, count, start, draftKey, by, role });
    return res.status(200).json({ numbers });
  } catch (err) {
    console.error('receipt-numbers error:', err);
    return res.status(500).json({ error: 'Could not issue receipt numbers.' });
  }
});

// ---------- Resource configuration (unchanged from the tested version) ----------
const SIMPLE_RESOURCES = {
  users: {
    table: 'users',
    fields: [
      { app: 'id', col: 'id' }, { app: 'name', col: 'name' }, { app: 'username', col: 'username' },
      { app: 'password', col: 'password' }, { app: 'role', col: 'role' },
      { app: 'linkedStudentId', col: 'linked_student_id' },
      { app: 'recoveryCode', col: 'recovery_code' },
      { app: 'photo', col: 'photo' },
    ],
  },
  payments: {
    table: 'payments',
    fields: [
      { app: 'id', col: 'id' }, { app: 'receiptNo', col: 'receipt_no' }, { app: 'studentId', col: 'student_id' },
      { app: 'studentName', col: 'student_name' }, { app: 'category', col: 'category' }, { app: 'mode', col: 'mode' },
      { app: 'amount', col: 'amount', numeric: true }, { app: 'discount', col: 'discount', numeric: true }, { app: 'instalment', col: 'instalment' },
      { app: 'date', col: 'date' }, { app: 'note', col: 'note' }, { app: 'classAtPayment', col: 'class_at_payment' },
      { app: 'extraFeeName', col: 'extra_fee_name' }, { app: 'extraFeeId', col: 'extra_fee_id' },
      { app: 'voided', col: 'voided' }, { app: 'voidType', col: 'void_type' }, { app: 'voidReason', col: 'void_reason' },
      { app: 'voidedBy', col: 'voided_by' }, { app: 'voidedAt', col: 'voided_at' }, { app: 'voidHistoryJson', col: 'void_history' },
      { app: 'chequeNo', col: 'cheque_no' }, { app: 'chequeBank', col: 'cheque_bank' }, { app: 'chequeDate', col: 'cheque_date' }, { app: 'chequeStatus', col: 'cheque_status' }, { app: 'chequeStatusDate', col: 'cheque_status_date' }, { app: 'chequeNote', col: 'cheque_note' }, { app: 'ref', col: 'ref' }, { app: 'bankAccountId', col: 'bank_account_id' }, { app: 'collectedBy', col: 'collected_by' },
    ],
  },
  discounts: {
    table: 'student_discounts',
    fields: [
      { app: 'id', col: 'id' }, { app: 'batchId', col: 'batch_id' }, { app: 'studentId', col: 'student_id' },
      { app: 'type', col: 'type' }, { app: 'appliesTo', col: 'applies_to' }, { app: 'mode', col: 'mode' },
      { app: 'value', col: 'value', numeric: true }, { app: 'note', col: 'note' }, { app: 'status', col: 'status' },
      { app: 'requestedBy', col: 'requested_by' }, { app: 'requestedRole', col: 'requested_role' },
      { app: 'requestedDate', col: 'requested_date' }, { app: 'approverId', col: 'approver_id' },
      { app: 'approverName', col: 'approver_name' }, { app: 'approvedBy', col: 'approved_by' },
      { app: 'approvedDate', col: 'approved_date' }, { app: 'ruleId', col: 'rule_id' },
      { app: 'cancelledBy', col: 'cancelled_by' }, { app: 'cancelledDate', col: 'cancelled_date' },
    ],
  },
  'fee-year-history': {
    table: 'fee_year_history',
    fields: [
      { app: 'id', col: 'id' }, { app: 'studentId', col: 'student_id' }, { app: 'studentName', col: 'student_name' },
      { app: 'academicYear', col: 'academic_year' }, { app: 'className', col: 'class_name' }, { app: 'section', col: 'section' },
      { app: 'billed', col: 'billed', numeric: true }, { app: 'discount', col: 'discount', numeric: true },
      { app: 'paid', col: 'paid', numeric: true }, { app: 'balance', col: 'balance', numeric: true },
      { app: 'carried', col: 'carried', numeric: true }, { app: 'carriedAs', col: 'carried_as' },
      { app: 'outcome', col: 'outcome' }, { app: 'movedTo', col: 'moved_to' }, { app: 'date', col: 'date' }, { app: 'byUser', col: 'by_user' },
    ],
  },
  'extra-fees': {
    table: 'student_extra_fees',
    fields: [
      { app: 'id', col: 'id' }, { app: 'studentId', col: 'student_id' }, { app: 'name', col: 'name' },
      { app: 'amount', col: 'amount', numeric: true }, { app: 'paid', col: 'paid' }, { app: 'paidAmount', col: 'paid_amount', numeric: true },
      { app: 'date', col: 'date' },
      { app: 'kind', col: 'kind' }, { app: 'lateKey', col: 'late_key' }, { app: 'assessedBy', col: 'assessed_by' }, { app: 'addedBy', col: 'added_by' },
    ],
  },
  attendance: {
    table: 'attendance_records',
    fields: [
      { app: 'id', col: 'id' }, { app: 'studentId', col: 'student_id' }, { app: 'date', col: 'date' },
      { app: 'status', col: 'status' }, { app: 'session', col: 'session' },
    ],
  },
  holidays: {
    table: 'holidays',
    fields: [{ app: 'id', col: 'id' }, { app: 'date', col: 'date' }, { app: 'name', col: 'name' }, { app: 'type', col: 'type' }, { app: 'note', col: 'note' }],
  },
  'exam-results': {
    table: 'exam_results',
    fields: [
      { app: 'id', col: 'id' }, { app: 'examId', col: 'exam_id' }, { app: 'studentId', col: 'student_id' },
      { app: 'subject', col: 'subject' }, { app: 'marks', col: 'marks', numeric: true }, { app: 'absent', col: 'absent' },
      { app: 'written', col: 'written_marks', numeric: true }, { app: 'internal', col: 'internal_marks', numeric: true },
    ],
  },
  'staff-attendance': {
    table: 'staff_attendance_records',
    fields: [
      { app: 'id', col: 'id' }, { app: 'staffId', col: 'staff_id' }, { app: 'date', col: 'date' },
      { app: 'status', col: 'status' }, { app: 'session', col: 'session' }, { app: 'dutyNote', col: 'duty_note' },
    ],
  },
  'admission-inquiries': {
    table: 'admission_inquiries',
    fields: [
      { app: 'id', col: 'id' }, { app: 'parentName', col: 'parent_name' }, { app: 'parentEmail', col: 'parent_email' },
      { app: 'parentPhone', col: 'parent_phone' }, { app: 'studentName', col: 'student_name' },
      { app: 'applyingGrade', col: 'applying_grade' }, { app: 'notes', col: 'notes' },
      { app: 'submittedDate', col: 'submitted_date' }, { app: 'status', col: 'status' },
    ],
  },
  'website-gallery': {
    table: 'website_gallery',
    fields: [
      { app: 'id', col: 'id' }, { app: 'dataUrl', col: 'data_url' }, { app: 'category', col: 'category' },
      { app: 'caption', col: 'caption' }, { app: 'uploadedDate', col: 'uploaded_date' },
      { app: 'uploadedBy', col: 'uploaded_by' },
    ],
  },
  'acct-income': {
    table: 'acct_income',
    fields: [
      { app: 'id', col: 'id' }, { app: 'voucherNo', col: 'voucher_no' }, { app: 'date', col: 'date' },
      { app: 'category', col: 'category' }, { app: 'costCenter', col: 'cost_center' },
      { app: 'amount', col: 'amount', numeric: true }, { app: 'party', col: 'party' }, { app: 'mode', col: 'mode' },
      { app: 'referenceNo', col: 'reference_no' }, { app: 'description', col: 'description' }, { app: 'addedBy', col: 'added_by' },
      { app: 'voided', col: 'voided' }, { app: 'voidReason', col: 'void_reason' },
      { app: 'voidedBy', col: 'voided_by' }, { app: 'voidedAt', col: 'voided_at' }, { app: 'voidHistoryJson', col: 'void_history' },
    ],
  },
  'acct-expenses': {
    table: 'acct_expenses',
    fields: [
      { app: 'id', col: 'id' }, { app: 'voucherNo', col: 'voucher_no' }, { app: 'date', col: 'date' },
      { app: 'category', col: 'category' }, { app: 'costCenter', col: 'cost_center' },
      { app: 'amount', col: 'amount', numeric: true }, { app: 'party', col: 'party' }, { app: 'mode', col: 'mode' },
      { app: 'referenceNo', col: 'reference_no' }, { app: 'description', col: 'description' }, { app: 'addedBy', col: 'added_by' },
      { app: 'voided', col: 'voided' }, { app: 'voidReason', col: 'void_reason' },
      { app: 'voidedBy', col: 'voided_by' }, { app: 'voidedAt', col: 'voided_at' }, { app: 'voidHistoryJson', col: 'void_history' },
      { app: 'kind', col: 'kind' }, { app: 'debitAccountKey', col: 'debit_account_key' }, { app: 'refId', col: 'ref_id' },
    ],
  },
};

const HYBRID_RESOURCES = {
  students: {
    table: 'students',
    // Opts this one resource into handleHybrid's soft-delete path (see
    // below) — every other hybrid resource keeps its existing hard DELETE
    // unchanged, since this fix is scoped to the two record types a real
    // incident actually happened to (students, and users just below).
    softDelete: true,
    // A direct DELETE to /api/students is refused unconditionally (see the
    // DELETE branch of handleHybrid below) — even for Admin. The only way
    // deleted_at ever gets set on a student is handleDeletionRequests
    // approving a pending request from a second person. This is separate
    // from softDelete above: softDelete governs what a successful deletion
    // *does* (soft, reversible); this governs who may *trigger* one at all.
    deleteViaApprovalOnly: true,
    core: [
      { app: 'id', col: 'id' }, { app: 'firstName', col: 'first_name' }, { app: 'lastName', col: 'last_name' },
      { app: 'className', col: 'class_name' }, { app: 'section', col: 'section' }, { app: 'status', col: 'status' },
      { app: 'admissionNo', col: 'admission_no' },
    ],
  },
  staff: {
    table: 'staff',
    core: [
      { app: 'id', col: 'id' }, { app: 'firstName', col: 'first_name' }, { app: 'lastName', col: 'last_name' },
      { app: 'department', col: 'department' }, { app: 'designation', col: 'designation' },
      { app: 'status', col: 'status' }, { app: 'staffId', col: 'staff_id' },
    ],
  },
  'staff-payroll': {
    table: 'staff_payroll',
    core: [
      { app: 'id', col: 'id' }, { app: 'staffId', col: 'staff_id' }, { app: 'month', col: 'month' },
      { app: 'status', col: 'status' },
    ],
  },
  // Notice Board / Communications messages — shape varies quite a bit record to
  // record (a "channels" array, an optional "boardRemoved" flag, etc.), so only
  // "id" is a real column; everything else rides in "extra" like the fields above.
  'comms-messages': {
    table: 'comms_messages',
    core: [{ app: 'id', col: 'id' }],
  },
  // Exam room master list (name/capacity) and per-student hall ticket numbers —
  // both are small, free-form records, so only "id" is a real column.
  rooms: {
    table: 'rooms',
    core: [{ app: 'id', col: 'id' }],
  },
  'exam-hall-tickets': {
    table: 'exam_hall_tickets',
    core: [{ app: 'id', col: 'id' }],
  },
  // Per-exam Room Allotment settings (which classes are in scope, print
  // orientation/page size) — one small record per exam, keyed by examId.
  'exam-room-config': {
    table: 'exam_room_config',
    core: [{ app: 'id', col: 'id' }],
  },
};

// ---------- Server-side enforcement of Roles & Permissions ----------
// Until now, the Roles & Permissions matrix (index.html: PERMISSION_MODULES /
// ROLE_VIEWS / custom_roles) only ever controlled what the BROWSER shows —
// hiding a sidebar button never stopped that same role from calling the API
// underneath it directly. This closes that gap.
//
// Deliberately scoped, to keep this safe to ship on a live school database:
//  - Enforcement happens only at the TOP-LEVEL module granularity that
//    ROLE_VIEWS/the sidebar itself uses — never the finer per-action
//    (view/create/edit/delete/print/approve) checks or the bespoke
//    sub-module fallback helpers (getAccountingTabAccess, getResultTabAccess,
//    etc.) the admin UI also exposes. A resource that really belongs to a
//    sub-module is checked against that sub-module's PARENT module instead —
//    the same coarse fallback those client helpers already use when no
//    explicit override exists for the sub-module itself. Where one resource
//    legitimately feeds more than one module's screen (e.g. exam-results
//    backs both Manage Exams and Result), access to EITHER is enough.
//  - A role with NO saved custom_roles override behaves EXACTLY as it does
//    today (SERVER_ROLE_VIEWS defaults below, copied from ROLE_VIEWS) —
//    enforcement only ever *tightens* access, and only once an admin has
//    explicitly customized that role in Roles & Permissions. No school that
//    hasn't touched that screen sees any behavior change.
//  - "Fail open": a resource or kv key with no explicit entry in
//    RESOURCE_TO_MODULE/KV_KEY_TO_MODULE below is left completely
//    unrestricted, exactly as before this change, rather than guessed at.
//  - 'users' and 'roles' are hard-locked to the built-in Admin role,
//    unconditionally — mirroring LOCKED_ADMIN_ONLY_PAGES on the client,
//    since these control who can log in and the permission system itself
//    and must never be delegable through any override.

// Mirrors ROLE_VIEWS in index.html — keep the two in sync. This is the
// fallback used whenever a role has no saved override for a given module.
const SERVER_ROLE_VIEWS = {
  Admin: ['dashboard','parentdesk','admissions','managefee','attendance','exams','subjects','promotransfer','result','staff','accounting','announcements','inbox','noticeboard','websiteinquiries','websitegallery','contactvendor','reports','inventory','timetable','syllabus','transport','library','hostel','scouts','setup'],
  Principal: ['dashboard','parentdesk','admissions','managefee','attendance','exams','subjects','promotransfer','result','staff','accounting','announcements','inbox','noticeboard','websiteinquiries','websitegallery','contactvendor','reports','inventory','timetable','syllabus','transport','library','hostel','scouts','setup'],
  Accountant: ['dashboard','admissions','managefee','accounting','reports','inventory','transport'],
  'Office Assistant': ['admissions'],
  Teacher: ['admissions','attendance','exams','subjects','result','timetable','syllabus','library','scouts','announcements','noticeboard','inbox'],
  Staff: ['admissions','attendance','inbox'],
  Student: ['myprofile'],
  Parent: ['myprofile'],
};

// A role's saved override permissions object, straight from custom_roles —
// undefined if none saved. Student/Parent never participate in overrides
// (mirrors findRoleOverride() in index.html: their "My Portal" access isn't
// expressible as a module grant, so a custom override never widens or
// narrows it).
// Does this signed-in user have `action` on one specific sub-page (e.g. managefee_reports)? Admin always. A custom role that never ticked that sub-page keeps the old behaviour (allowed), so nothing existing breaks.
async function subPagePerm(req, subKey, action, dflt) {
  if (!req.authUser) return false;
  if (req.authUser.role === 'Admin') return true;
  const ov = await getRoleOverride(req.authUser.role);
  if (ov && ov[subKey] !== undefined) return !!ov[subKey][action];
  return dflt;
}
async function getRoleOverride(role) {
  if (role === 'Student' || role === 'Parent') return undefined;
  const rows = await sql`SELECT permissions FROM custom_roles WHERE name = ${role} LIMIT 1`;
  return rows.length ? rows[0].permissions : undefined;
}

// Every resource name (SIMPLE_RESOURCES / HYBRID_RESOURCES / the custom
// handlers below) mapped to the top-level PERMISSION_MODULES key(s) that
// gate it. Resources not listed here are unrestricted (fail open).
const RESOURCE_TO_MODULE = {
  // Finance
  payments: ['managefee'],
  discounts: ['managefee'],
  'extra-fees': ['managefee'],
  // Year-end fee records are written at promotion time (promotransfer) and read on the fee screens (managefee).
  'fee-year-history': ['managefee', 'promotransfer'],
  'fee-structure': ['managefee'],
  'acct-income': ['accounting'],
  'acct-expenses': ['accounting'],
  // Academics
  attendance: ['attendance'],
  holidays: ['attendance', 'exams', 'result'],
  'attendance-settings': ['attendance'],
  'staff-attendance': ['staff', 'attendance'],
  'exam-results': ['exams', 'result'],
  'exam-defs': ['exams'],
  subjects: ['subjects'],
  'homework-items': ['syllabus'],
  rooms: ['result'],
  'exam-hall-tickets': ['result'],
  'exam-room-config': ['result'],
  // People
  students: ['admissions'],
  'deletion-requests': ['admissions'],
  certificates: ['admissions'],
  // Admission inquiries are the public website's "Admissions Inquiry Form"
  // submissions, reviewed under Website Inquiries in the sidebar (see
  // canDo('websiteinquiries', ...) in renderAdmissionInquiries) — NOT the
  // Manage Student module, despite the resource's name.
  'admission-inquiries': ['websiteinquiries'],
  staff: ['staff'],
  'staff-payroll': ['staff'],
  // Communication
  'comms-messages': ['announcements'],
  'website-gallery': ['websitegallery'],
  // Setup
  'school-info': ['setup'],
};

// Same idea, for the generic /api/kv/:key store — every kv_store key that's
// actually a school-data settings blob (as opposed to internal plumbing),
// mapped to the module(s) whose screen reads/writes it.
const KV_KEY_TO_MODULE = {
  // Public-website content (alumni, achievements, safety, vehicles, admission copy) — edited in Website Gallery > Website Content.
  'website-extras': ['websitegallery'],
  'alumni-submissions': ['websitegallery'],
  'finance-settings': ['managefee'],
  'payroll-settings': ['staff'],
  // Salary posting to Accounting: its settings and the record of which vouchers were created.
  'payroll-accounting': ['staff'],
  // Fees prepared for the coming academic year (applied when that year is made current).
  'fee-plan-next': ['managefee'],
  // Log of mid-year class / section changes (Promotion & Transfer).
  'class-change-log': ['promotransfer'],
  'fee-types': ['managefee'],
  'discount-types': ['managefee'],
  'extra-fee-defs': ['managefee'],
  'late-fee-settings': ['managefee'],
  // Per-fee-head remittance schedule (Yearly / Terms / Monthly) per academic year.
  'fee-schedule': ['managefee'],
  'joining-fee-policy': ['managefee'],
  'receipt-settings': ['managefee'],
  // Fee refund requests (request → approval → credit note) and the refund policy.
  'fee-refunds': ['managefee'],
  'refund-policy': ['managefee'],
  'teacher-alert-settings': ['staff'],
  'fee-pro-settings': ['managefee'],
  'fee-day-closings': ['managefee'],
  'fee-cash-submissions': ['managefee'],
  'fee-cash-settings': ['managefee'],
  'acct-controls-settings': ['accounting'],
  'petty-cash': ['accounting'],
  'bank-deposits': ['accounting'],
  'expense-requests': ['accounting'],
  'month-locks': ['accounting'],
  'fee-late-waivers': ['managefee'],
  'concession-rules': ['managefee'],
  'grading-scale': ['exams', 'result'],
  'grading-schemes': ['exams', 'result'],
  'exam-types': ['exams', 'result'],
  'exam-groups': ['exams', 'result'],
  'consolidation-scale': ['exams', 'result'],
  'consol-report-config': ['exams', 'result'],
  'consol-final-marks': ['exams', 'result'],
  'exam-holidays': ['exams', 'result'],
  'report-templates': ['exams', 'result'],
  'staff-departments': ['staff'],
  'staff-designations': ['staff'],
  'staff-job-types': ['staff'],
  'inventory-items': ['inventory'],
  'inventory-sales': ['inventory'],
  'inventory-returns': ['inventory'],
  'inventory-vendor-returns': ['inventory'],
  'inventory-purchases': ['inventory'],
  'inventory-editions': ['inventory'],
  'inventory-policy': ['inventory'],
  'inventory-collections': ['inventory'],
  'inventory-reserved-bills': ['inventory'],
  'inventory-closings': ['inventory'],
  'inventory-year-closings': ['inventory'],
  'inventory-baseline': ['inventory'],
  'inventory-adjustments': ['inventory'],
  'inventory-teacher-issues': ['inventory'],
  'timetable-entries': ['timetable'],
  'timetable-periods': ['timetable'],
  'timetable-days': ['timetable'],
  'exam-releases': ['exams', 'result'],
  'admit-card-policy': ['exams', 'result'],
  'admit-card-exceptions': ['exams', 'result'],
  'portal-settings': ['dashboard'],
  'syllabus-topics': ['syllabus'],
  // 'homework-items' removed — it's now a real resource (see
  // RESOURCE_TO_MODULE above) served from its own table, not this generic
  // kv_store blob.
  'transport-routes': ['transport'],
  'transport-trips': ['transport'],
  'transport-trip-riders': ['transport'],
  'transport-runs': ['transport'],
  'transport-boardings': ['transport'],
  'transport-settings': ['transport'],
  'library-books': ['library'],
  'library-issues': ['library'],
  'library-settings': ['library'],
  'hostel-rooms': ['hostel'],
  'scouts-guides': ['scouts'],
  'acct-expense-categories': ['accounting'],
  'acct-income-categories': ['accounting'],
  'acct-cost-centers': ['accounting'],
  'notice-types': ['announcements'],
  'academic-years': ['setup'],
  'current-academic-year': ['setup'],
  'class-levels': ['setup'],
  'section-levels': ['setup'],
  'class-section-overrides': ['setup'],
  // Feeds both the Inventory "Approvals" tab and Promotion & Transfer's
  // "Approve Requests" tab — either module's access is enough.
  'pending-approvals': ['inventory', 'promotransfer'],
  // 'admin-downloads' is deliberately absent here — that screen is
  // hard-locked to Admin only (see adminOnlyPages/'admintools2' on the
  // client), enforced directly in handleKv below, not through this table.
};
const ADMIN_ONLY_KV_KEYS = ['admin-downloads'];
// Money / security settings: written only by their own Admin screens, never by other roles through the generic store.
const PROTECTED_KV_WRITE_KEYS = ['upi-settings', 'require-2fa', 'record-lock-policy', 'message-approval', 'auto-backup-settings', 'online-payments-switch', 'attendance-watch', 'error-log', 'login-throttle', 'password-policy', 'twofa-accountant', 'csrf-guard', 'fee-cash-settings', 'acct-controls-settings'];

// Does `role` have "view" access to ANY of `moduleKeys`? Mirrors
// getRoleViews()'s per-module test in index.html: an explicit saved choice
// for that module wins, otherwise fall back to the role's built-in default.
// Sends the 403 itself on failure so call sites can just `if (!ok) return;`.
async function checkModuleAccess(req, res, moduleKeys, viewOnly) {
  if (!req.authUser) return true; // unauthenticated (public) routes have nothing to check
  if (req.authUser.role === 'Admin') return true; // Admin is always the ceiling — never restricted
  const override = await getRoleOverride(req.authUser.role);
  const defaults = SERVER_ROLE_VIEWS[req.authUser.role] || [];
  let ok = moduleKeys.some(key => (override && override[key] !== undefined) ? !!override[key].view : defaults.includes(key));
  // A role with CUSTOM ticks (Roles & Permissions) is also held to the action it is using: create / edit / delete. Built-in roles with no custom ticks keep full access to what they can see.
  if (ok && override && !viewOnly) {
    const need = permActionsFor(req.method);
    if (need) {
      const good = moduleKeys.some(key => {
        if (override[key] === undefined) return !!defaults.includes(key);
        return permKeyGroup(override, key).some(k => need.some(a => !!(override[k] && override[k][a])));
      });
      if (!good) { res.status(403).json({ error: 'Your role is not allowed to do this action. Ask the Admin to tick it in Roles & Permissions.' }); return false; }
    }
  }
  if (!ok) res.status(403).json({ error: 'You do not have permission to access this.' });
  return ok;
}
// POST needs Create (or Edit: some saves post an edited record), PUT needs Edit or Approve, DELETE needs Delete. GET/others are only "view".
function permActionsFor(method) {
  if (method === 'POST') return ['create', 'edit'];
  if (method === 'PUT' || method === 'PATCH') return ['edit', 'approve', 'create'];
  if (method === 'DELETE') return ['delete'];
  return null;
}
// A module's own ticks, plus its sub-pages (managefee_collection, accounting_journal ...): ticking a sub-page is enough, same as on screen.
function permKeyGroup(override, key) {
  return Object.keys(override).filter(k => k === key || k.startsWith(key + '_'));
}

// ---------- Plan/Modules gating (billing-driven — separate from Roles & Permissions above) ----------
// The vendor dashboard's "Plan" field (Schools tab → edit a school → Plan)
// lets the vendor sell a school only some modules — see vendor-reporting.js's
// getModuleAccess() for how that's mapped down from the dashboard's 4
// billing buckets to this ERP's own module keys. Only these 6 keys are ever
// part of a Plan; anything else (dashboard, admissions, staff, accounting,
// setup, announcements, etc.) is core and never gated by Plan, regardless of
// which modules a school picked.
const PLAN_GATED_MODULE_KEYS = ['managefee', 'attendance', 'exams', 'result', 'transport', 'library'];

// Same call-site shape as checkModuleAccess (sends its own 403 and returns a
// boolean) but a completely separate axis: this checks what the SCHOOL paid
// for, not what the ROLE is allowed to see, so — unlike checkModuleAccess —
// it applies to every role, Admin included (a school that didn't pay for
// Exams doesn't get it back just because the person asking is the school's
// own Admin). The one exception is a Vendor Support session (see
// vendor-support-login.js) — that's the vendor's own troubleshooting login,
// never the school's, and must never be blocked by the school's own plan.
async function checkPlanModuleAccess(req, res, moduleKeys) {
  if (!req.authUser || req.authUser.id === 'vendor-support') return true;
  // Optional add-ons (for example Scouts & Guides) are closed unless the school has that add-on, whatever its plan or the person's role.
  for (const k of moduleKeys) {
    const ad = addonForModule(k);
    if (ad && !addonOn(ad.id)) {
      res.status(403).json({ error: "This add-on isn't included in your school's plan. Please contact SVM EdTech to add it.", planRestricted: true });
      return false;
    }
  }
  const gatedKeys = moduleKeys.filter(k => PLAN_GATED_MODULE_KEYS.includes(k));
  if (!gatedKeys.length) return true; // not part of any Plan bucket — always included
  const access = getModuleAccess();
  if (!access.restricted) return true; // no Plan set, an "All Modules" Plan, or not yet confirmed by a heartbeat — fail open
  const ok = gatedKeys.some(k => access.enabledKeys.includes(k));
  if (!ok) {
    res.status(403).json({
      error: "This module isn't included in your school's current plan. Please contact SVM EdTech to add it.",
      planRestricted: true,
    });
  }
  return ok;
}

// ---------- Generic helpers for "simple" resources ----------
// Postgres NUMERIC columns come back from this driver as strings, not JS
// numbers — arbitrary-precision decimals can't always be represented as a
// float, so the driver plays it safe and hands back text (this is also why
// handleFeeStructure and handleAttendanceSettings below already wrap their
// NUMERIC columns in Number()). Every field marked `numeric: true` here
// gets the same treatment, so a caller doing `total += row.amount` gets a
// real sum instead of silently concatenating strings — exactly what was
// happening to exam marks totals in report cards before this. Null stays
// null (a real "not entered yet"/absent marker) rather than becoming 0.
function simpleToAppShape(row, fields) {
  const out = {};
  fields.forEach(f => {
    let v = row[f.col];
    if (v && typeof v === 'object' && v instanceof Date) v = v.toISOString().slice(0, 10);
    else if (f.numeric && v !== null && v !== undefined) v = Number(v);
    out[f.app] = v;
  });
  return out;
}
// Fire-and-forget dispatch to the notify* functions defined in the
// "Notifications" section further down (hoisted function declarations, so
// the definition order here doesn't matter — these only ever actually run
// once a real request comes in, long after the whole module has loaded).
// Deliberately not awaited by any caller: a slow or failing push/WhatsApp
// send must never add latency to — or fail — the write itself.
function notifyAfterResourceWrite(resourceName, body, method) {
  if (resourceName === 'payments') {
    notifyFeePayment({ studentId: body.studentId, amount: body.amount, mode: body.mode, receiptNo: body.receiptNo })
      .catch(err => console.error('fee payment notification failed:', err));
  } else if (resourceName === 'attendance') {
    notifyAttendanceEvent({ studentId: body.studentId, date: body.date, status: body.status })
      .catch(err => console.error('attendance notification failed:', err));
  } else if (resourceName === 'exam-results') {
    notifyMarksIfComplete({ examId: body.examId, studentId: body.studentId })
      .catch(err => console.error('marks notification failed:', err));
  } else if (resourceName === 'discounts' && method === 'POST' && body.status === 'Pending') {
    // Only on the initial request, never on the later PUT that records the
    // approve/reject decision — otherwise every decision would re-alert
    // Admin about the request it had just finished acting on.
    notifyPendingDiscountRequest({ studentId: body.studentId, requestedBy: body.requestedBy })
      .catch(err => console.error('discount request notification failed:', err));
  }
}
// ---- Duplicate-save protection for money records ----------------------------
// A double-click / held Enter / retry used to create the same payment or
// voucher again under a new number. These tables get a server-side check:
// an identical, non-voided entry in the last 2 minutes is refused (409).
const _keyLocks = new Map();
async function withKeyLock(key, fn) {
  const prev = _keyLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise(r => { release = r; });
  const tail = prev.then(() => gate);
  _keyLocks.set(key, tail);
  await prev.catch(() => {});
  try { return await fn(); }
  finally { release(); if (_keyLocks.get(key) === tail) _keyLocks.delete(key); }
}
const DUP_GUARDS = {
  payments: { noCol: 'receipt_no', lockBy: 'studentId',
    match: [['student_id','studentId'],['category','category'],['extra_fee_id','extraFeeId'],['instalment','instalment'],['amount','amount'],['discount','discount'],['mode','mode'],['date','date'],['note','note']] },
  acct_income: { noCol: 'voucher_no', lockBy: null,
    match: [['date','date'],['category','category'],['cost_center','costCenter'],['amount','amount'],['party','party'],['mode','mode'],['reference_no','referenceNo'],['description','description'],['added_by','addedBy']] },
  acct_expenses: { noCol: 'voucher_no', lockBy: null,
    match: [['date','date'],['category','category'],['cost_center','costCenter'],['amount','amount'],['party','party'],['mode','mode'],['reference_no','referenceNo'],['description','description'],['added_by','addedBy']] },
};
async function findRecentDuplicate(table, guard, body) {
  const conds = [], params = [];
  guard.match.forEach(([col, app], i) => {
    let v = body[app];
    if (v === undefined || v === null) v = '';
    // Blank and NULL are the same thing here (the form sends '' and the DB may hold either).
    if (col === 'amount' || col === 'discount') { conds.push(`COALESCE(${col}, 0) = $${i + 1}`); params.push(Number(v) || 0); }
    else { conds.push(`COALESCE(${col}, '') = $${i + 1}`); params.push(String(v)); }
  });
  const rows = await sql.query(
    `SELECT * FROM ${table} WHERE ${conds.join(' AND ')} AND COALESCE(voided, 0) = 0 AND created_at > (NOW() - INTERVAL 120 SECOND) LIMIT 1`,
    params);
  return rows[0] || null;
}

// ---- Accounting integrity rules for fee payments ---------------------------
// Rule 1 (same receipt line): one receipt can carry several lines (tuition + bus,
//   several instalments, several extra fees, several children), but never the SAME
//   line twice: same receipt number + same student + same fee head + same instalment
//   + same extra fee, both not voided. That is a duplicate of money already recorded
//   (this is how one admission fee ended up counted twice under one receipt number).
// Rule 2 (over-collection): active payments against one extra fee can never add up to
//   more than that fee's amount. Void the wrong one first if it really needs re-entering.
// Both run inside the per-student lock handleSimple already takes, so two simultaneous
// saves cannot both pass. Refusals use code 'RULE' so the browser shows the real
// reason instead of the "internet dropped" message.
async function checkPaymentRules(body) {
  if (!body || body.voided) return null;
  const amount = Number(body.amount) || 0;
  const rcpt = String(body.receiptNo || '').trim();
  if (rcpt) {
    const same = await sql.query(
      `SELECT id FROM payments WHERE receipt_no = $1 AND COALESCE(student_id, '') = $2 AND COALESCE(category, '') = $3
         AND COALESCE(extra_fee_id, '') = $4 AND COALESCE(instalment, '') = $5 AND COALESCE(voided, 0) = 0 AND id <> $6 LIMIT 1`,
      [rcpt, String(body.studentId || ''), String(body.category || ''), String(body.extraFeeId || ''), String(body.instalment || ''), String(body.id || '')]);
    if (same.length) {
      return { error: 'Receipt ' + rcpt + ' already has this same fee line saved for this student, so the extra copy was NOT saved. ' +
        'If the first entry is wrong, void it first and then enter it again.', code: 'RULE', rule: 'DUPLICATE_RECEIPT_LINE', existing: { number: rcpt } };
    }
  }
  if (body.category === 'extra' && body.extraFeeId && amount > 0) {
    const fee = await sql.query(`SELECT amount FROM student_extra_fees WHERE id = $1 LIMIT 1`, [String(body.extraFeeId)]);
    const feeAmt = fee.length ? Number(fee[0].amount) || 0 : 0;
    if (fee.length && feeAmt > 0) {
      const got = await sql.query(
        `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE extra_fee_id = $1 AND category = 'extra' AND COALESCE(voided, 0) = 0 AND id <> $2`,
        [String(body.extraFeeId), String(body.id || '')]);
      const already = Number(got[0] && got[0].paid) || 0;
      if (already + amount > feeAmt + 0.009) {
        return { error: 'This would collect more than the fee amount (Rs ' + already + ' already received of Rs ' + feeAmt + '), so it was NOT saved. ' +
          'If an earlier entry is a mistake, void it first.', code: 'RULE', rule: 'OVER_COLLECTION' };
      }
    }
  }
  return null;
}

// What changed on a receipt (before -> after), written to the audit log so a changed or removed payment always leaves a trail.
const PAYMENT_TRAIL_COLS = ['receipt_no','student_id','category','mode','amount','discount','instalment','date','note','voided','void_type','void_reason','extra_fee_id','ref','cheque_status','collected_by'];
function paymentTrail(oldRow, newRow) {
  const show = v => (v === null || v === undefined || v === '') ? '-' : String(v).slice(0, 40);
  const parts = [];
  for (const c of PAYMENT_TRAIL_COLS) {
    const a = oldRow ? oldRow[c] : undefined, b = newRow ? newRow[c] : undefined;
    const na = (c === 'amount' || c === 'discount') ? Number(a) || 0 : (c === 'voided' ? (Number(a) ? 1 : 0) : (a == null ? '' : String(a)));
    const nb = (c === 'amount' || c === 'discount') ? Number(b) || 0 : (c === 'voided' ? (Number(b) ? 1 : 0) : (b == null ? '' : String(b)));
    if (!newRow) parts.push(c + '=' + show(a)); else if (na !== nb) parts.push(c + ' ' + show(a) + ' -> ' + show(b));
  }
  return parts.join('; ').slice(0, 880);
}
// Money already refunded (or waiting for approval) against one receipt, from the refunds list.
async function liveRefundsOnPayment(paymentId) {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'fee-refunds'`;
    let v = r.length ? r[0].value : []; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = []; } }
    let t = 0; (Array.isArray(v) ? v : []).forEach(x => { if (x && (x.status === 'pending' || x.status === 'processed')) (x.lines || []).forEach(l => { if (l && String(l.paymentId) === String(paymentId)) t += Number(l.amount) || 0; }); });
    return t;
  } catch (_) { return 0; }
}
async function handleSimple(req, res, config, resourceName) {
  const { table, fields } = config;
  if (req.method === 'GET') {
    // FORCE INDEX: an index on created_at existing is not enough — for an
    // unfiltered SELECT * across the whole table, MySQL's optimizer will
    // often choose a full table scan + filesort over walking the secondary
    // index (it estimates that's cheaper when reading ~all rows), silently
    // ignoring the index entirely. That filesort has to buffer full row
    // width, which is what actually overflows the sort buffer on wide rows
    // (base64 photos etc.) — confirmed live: the idx_*_created_at indexes
    // added above did NOT stop ER_OUT_OF_SORTMEMORY on their own. Forcing
    // the index makes MySQL read rows already in created_at order straight
    // off the index, so no filesort — and no sort buffer — is ever needed.
    if (table === 'attendance_records' || table === 'staff_attendance_records') {
      const arows = await sql.query(`SELECT *, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age_sec FROM ${table} FORCE INDEX (idx_${table}_created_at) ORDER BY created_at ASC`);
      return res.status(200).json(addEditLeft(arows, arows.map(r => simpleToAppShape(r, fields)), await attendanceGraceMinutes()));
    }
    const rows = await sql.query(`SELECT * FROM ${table} FORCE INDEX (idx_${table}_created_at) ORDER BY created_at ASC`);
    return res.status(200).json(rows.map(r => simpleToAppShape(r, fields)));
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    const body = req.body || {};
    if (!body.id) return res.status(400).json({ error: 'Missing id.' });
    const cols = fields.map(f => f.col);
    const vals = fields.map(f => (body[f.app] === undefined ? null : body[f.app]));
    if (req.method === 'POST') {
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
      const guard = DUP_GUARDS[table];
      const doInsert = async () => {
        // Idempotent: the same record id arriving twice (retry, double-send) is one record.
        const same = await sql.query(`SELECT id FROM ${table} WHERE id = $1`, [body.id]);
        if (same.length) return res.status(200).json({ ok: true, alreadySaved: true });
        // One live (Approved/Pending) concession per student per fee head. Checked here,
        // under a per-student lock, so two admins (or a retry) can never both create one.
        if (table === 'student_discounts' && body.studentId && body.appliesTo && !['Rejected', 'Cancelled'].includes(body.status)) {
          const live = await sql.query(
            `SELECT id FROM student_discounts WHERE student_id = $1 AND applies_to = $2 AND COALESCE(status, '') NOT IN ('Rejected', 'Cancelled') LIMIT 1`,
            [body.studentId, body.appliesTo]);
          if (live.length) {
            return res.status(409).json({
              error: 'This student already has a discount on this fee head. The extra copy was not saved.',
              code: 'DUPLICATE', existing: { number: 'a discount on this fee head' },
            });
          }
        }
        if (table === 'payments' && req.authUser && !(await subPagePerm(req, 'managefee_collection', 'create', true))) {
          return res.status(403).json({ error: 'You do not have permission to make fee receipts. Ask the Admin to tick Create under Fee Collection.' });
        }
        if (table === 'payments' && req.authUser) {
          const closedErr = refundRules.checkClosedDayPayment(req.authUser.role, refundRules.activeClosedDates(await readKvList('fee-day-closings'), await readKvList('fee-cash-submissions')), null, body);
          if (closedErr) return res.status(closedErr.status).json({ error: closedErr.error });
        }
        if (table === 'payments') {
          const broken = await checkPaymentRules(body);
          if (broken) return res.status(409).json(broken);
        }
        if (guard) {
          const dup = await findRecentDuplicate(table, guard, body);
          if (dup) {
            return res.status(409).json({
              error: 'An identical entry was already saved a moment ago (' + (dup[guard.noCol] || 'no number') + '). The extra copy was not saved.',
              code: 'DUPLICATE', existing: { number: dup[guard.noCol] || '' },
            });
          }
        }
        try{
          await sql.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`, vals);
        }catch(e){
          // The same record id sent twice at the same instant (a double tap, or a retry on a weak signal): both
          // requests passed the check above, the second one hit the unique id. The record IS saved once, so
          // that is success, not a server problem.
          if(e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062 || /Duplicate entry .* for key '[^']*PRIMARY'|Duplicate entry .*\.PRI/i.test(String(e.message || '')))){
            return res.status(200).json({ ok: true, alreadySaved: true });
          }
          throw e;
        }
        notifyAfterResourceWrite(resourceName, body, 'POST');
        return res.status(201).json({ ok: true });
      };
      // Serialise writes per student (payments) / per table (vouchers) so two
      // simultaneous identical requests cannot both pass the check.
      if (guard) return withKeyLock(table + ':' + (guard.lockBy ? (body[guard.lockBy] || '') : ''), doInsert);
      if (table === 'student_discounts') return withKeyLock('student_discounts:' + (body.studentId || ''), doInsert);
      return withKeyLock(table + ':id:' + body.id, doInsert);
    } else {
      // Restoring a voided payment brings its money back into the books, so it must pass the same
      // duplicate / over-collection rules as a brand-new entry. Ordinary edits (note, mode...) and
      // voiding are not re-checked.
      if (table === 'payments' && !body.voided) {
        const before = await sql.query(`SELECT COALESCE(voided, 0) AS v FROM payments WHERE id = $1`, [body.id]);
        if (before.length && Number(before[0].v) === 1) {
          const broken = await withKeyLock('payments:' + (body.studentId || ''), () => checkPaymentRules(body));
          if (broken) return res.status(409).json(broken);
        }
      }
      let payBefore = null;
      if (table === 'payments') {
        const pr = await sql.query(`SELECT * FROM payments WHERE id = $1`, [body.id]);
        payBefore = pr[0] || null;
        if (req.authUser) {
          const closedErr = refundRules.checkClosedDayPayment(req.authUser.role, refundRules.activeClosedDates(await readKvList('fee-day-closings'), await readKvList('fee-cash-submissions')), payBefore, body);
          if (closedErr) return res.status(closedErr.status).json({ error: closedErr.error });
        }
        // A receipt cannot be edited to less than what has already been (or is about to be) refunded on it.
        if (payBefore && Number(body.amount) < Number(payBefore.amount)) {
          const refunded = await liveRefundsOnPayment(body.id);
          if (refunded > Number(body.amount) + 0.001) return res.status(409).json({ error: 'Rs ' + refunded + ' has been refunded (or is waiting for approval) on this receipt, so its amount cannot be lowered below that.', code: 'RULE', rule: 'BELOW_REFUNDED' });
        }
      }
      const setClause = cols.filter(c => c !== 'id').map((c, i) => `${c} = $${i + 2}`).join(', ');
      const updateVals = [body.id, ...fields.filter(f => f.col !== 'id').map(f => (body[f.app] === undefined ? null : body[f.app]))];
      await sql.query(`UPDATE ${table} SET ${setClause} WHERE id = $1`, updateVals);
      if (table === 'payments' && payBefore && req.authUser) {
        const after = {}; fields.forEach(f => { after[f.col] = body[f.app] === undefined ? null : body[f.app]; });
        const diff = paymentTrail(payBefore, after);
        if (diff) auditNote(req.authUser.name, req.authUser.role, 'PAYMENT_CHANGE', 'payments', body.id, 'receipt ' + (payBefore.receipt_no || '-') + ': ' + diff, clientIp(req));
      }
      notifyAfterResourceWrite(resourceName, body, 'PUT');
      return res.status(200).json({ ok: true });
    }
  }
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    if (table === 'payments' && req.authUser && req.authUser.role !== 'Admin') {
      const pr0 = await sql.query(`SELECT date FROM payments WHERE id = $1`, [id]);
      if (pr0[0] && refundRules.activeClosedDates(await readKvList('fee-day-closings'), await readKvList('fee-cash-submissions')).has(String(pr0[0].date))) return res.status(423).json({ error: 'The day of this receipt (' + pr0[0].date + ') is closed in the Day Book. Ask an Admin to remove it.' });
    }
    if (table === 'payments') {
      // A removed receipt is never silent: its full details go into the audit log first.
      const pr = await sql.query(`SELECT * FROM payments WHERE id = $1`, [id]);
      if (pr[0] && req.authUser) auditNote(req.authUser.name, req.authUser.role, 'PAYMENT_REMOVED', 'payments', id, 'receipt ' + (pr[0].receipt_no || '-') + ' removed: ' + paymentTrail(pr[0], null), clientIp(req));
    }
    await sql.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// The `users` resource needs its own version of the above rather than going
// through the generic handleSimple(): it's the one resource with a password
// field, which has two rules nothing else needs — GET must never send it
// back (hashed or not, the browser has no legitimate use for it), and a
// PUT that doesn't include a new one must leave the existing hash alone
// instead of overwriting it with null the way handleSimple's generic
// "missing field → null" behavior would (every edit to a user's name,
// role, etc. goes through the same PUT the client already used before this
// change, and the client can no longer echo back a password it was never
// given in the first place).
async function handleUsers(req, res) {
  const config = SIMPLE_RESOURCES.users;
  const { table, fields } = config;
  if (req.method === 'GET') {
    // ?trash=1 lists soft-deleted accounts for the Recently Deleted view
    // instead of the normal active roster — Admin-only, same as this whole
    // resource already is (see the resource==='users' gate further up).
    const trashMode = req.query.trash === '1';
    if (trashMode && (!req.authUser || req.authUser.role !== 'Admin')) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    if (trashMode) await purgeExpiredTrash();
    // FORCE INDEX — see the comment in handleSimple's GET above: an index
    // existing doesn't stop MySQL's optimizer from ignoring it for a
    // near-full-table scan, which is exactly what left `users.photo` (base64
    // image data, same shape as the staff bug) still at risk after just
    // adding the index.
    const rows = await sql.query(
      `SELECT * FROM ${table} FORCE INDEX (idx_${table}_created_at) WHERE deleted_at IS ${trashMode ? 'NOT NULL' : 'NULL'} ORDER BY created_at ASC`
    );
    return res.status(200).json(rows.map(r => {
      const shaped = simpleToAppShape(r, fields);
      delete shaped.password;
      // Recently Deleted needs to show when this was deleted and when it
      // will auto-purge — see TRASH_RETENTION_DAYS/purgeExpiredTrash above.
      if (trashMode) {
        shaped.deletedAt = r.deleted_at;
        shaped.deletedByName = r.deleted_by_name;
        shaped.purgesAt = r.deleted_at ? new Date(new Date(r.deleted_at).getTime() + TRASH_RETENTION_DAYS * 86400000).toISOString() : null;
      }
      return shaped;
    }));
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    // A restore is a bodyless PUT carrying ?restore=1 — the mirror image of
    // the soft delete below, just clearing deleted_at back to NULL.
    if (req.method === 'PUT' && req.query.restore === '1') {
      if (!req.authUser || req.authUser.role !== 'Admin') {
        return res.status(403).json({ error: 'Admin access required.' });
      }
      const { id } = req.query;
      if (!id) return res.status(400).json({ error: 'Missing id.' });
      await sql`UPDATE users SET deleted_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = ${id}`;
      return res.status(200).json({ ok: true });
    }
    // "Delete Permanently" from Recently Deleted — see purgeOneRecord above.
    if (req.method === 'PUT' && req.query.purge === '1') {
      if (!req.authUser || req.authUser.role !== 'Admin') {
        return res.status(403).json({ error: 'Admin access required.' });
      }
      return await purgeOneRecord(req, res, 'users');
    }
    const body = { ...(req.body || {}) };
    if (!body.id) return res.status(400).json({ error: 'Missing id.' });
    if (req.method === 'POST') {
      if (!body.password) return res.status(400).json({ error: 'Password is required for a new user.' });
      { const problem = passwordProblem(body.password, body.role); if (problem) return res.status(400).json({ error: problem }); }
      body.password = await bcrypt.hash(String(body.password), 10);
    } else if (body.password) {
      { const problem = passwordProblem(body.password, body.role); if (problem) return res.status(400).json({ error: problem }); }
      body.password = await bcrypt.hash(String(body.password), 10);
    } else {
      const existing = await sql`SELECT password FROM users WHERE id = ${body.id}`;
      body.password = existing.length ? existing[0].password : null;
    }
    const cols = fields.map(f => f.col);
    const vals = fields.map(f => (body[f.app] === undefined ? null : body[f.app]));
    if (req.method === 'POST') {
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
      await sql.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`, vals);
      return res.status(201).json({ ok: true });
    } else {
      const setClause = cols.filter(c => c !== 'id').map((c, i) => `${c} = $${i + 2}`).join(', ');
      const updateVals = [body.id, ...fields.filter(f => f.col !== 'id').map(f => (body[f.app] === undefined ? null : body[f.app]))];
      await sql.query(`UPDATE ${table} SET ${setClause} WHERE id = $1`, updateVals);
      if ((req.body || {}).password) await sql`UPDATE users SET initial_pw = NULL WHERE id = ${body.id}`.catch(() => {});
      return res.status(200).json({ ok: true });
    }
  }
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    // Three guards added after a real incident: deleting your own
    // currently-logged-in account left that session looking "still logged
    // in" until it expired on its own (nothing previously re-checked the
    // user still existed mid-session); deleting the last remaining Admin
    // would lock everyone out with no way back in; and a hard DELETE gave
    // no way to undo either mistake. Soft delete plus an immediate session
    // wipe closes all three at once.
    if (req.authUser && String(req.authUser.id) === String(id)) {
      return res.status(400).json({ error: "You can't delete your own account while logged in as it. Log in as a different Admin first." });
    }
    const target = await sql`SELECT role FROM users WHERE id = ${id} AND deleted_at IS NULL`;
    if (!target.length) return res.status(404).json({ error: 'User not found.' });
    if (target[0].role === 'Admin') {
      const activeAdmins = await sql`SELECT count(*)::int AS c FROM users WHERE role = 'Admin' AND deleted_at IS NULL`;
      if (activeAdmins[0].c <= 1) {
        return res.status(400).json({ error: "You can't delete the last remaining Admin account — create another Admin first." });
      }
    }
    await sql`UPDATE users SET deleted_at = now(), deleted_by = ${req.authUser ? req.authUser.id : null}, deleted_by_name = ${req.authUser ? req.authUser.name : null} WHERE id = ${id}`;
    // Whatever session(s) this account is signed in on, elsewhere or right
    // now, stop working on their very next request instead of coasting on
    // a stale cookie until it naturally times out.
    await sql`DELETE FROM sessions WHERE user_id = ${id}`;
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// ---------- Generic helpers for "hybrid" (core + JSONB extra) resources ----------
function hybridToAppShape(row, core) {
  const out = {};
  core.forEach(f => { out[f.app] = row[f.col]; });
  return { ...out, ...(row.extra || {}) };
}
function splitCoreExtra(body, core) {
  const coreAppKeys = core.map(f => f.app);
  const extra = {};
  Object.keys(body).forEach(k => { if (!coreAppKeys.includes(k)) extra[k] = body[k]; });
  const coreVals = {};
  core.forEach(f => { coreVals[f.app] = body[f.app] !== undefined ? body[f.app] : (f.app === 'status' ? 'Active' : ''); });
  return { coreVals, extra };
}
// ---------- Staff photos / signatures: served as images, not inline ----------
// A staff record's photo and signature are stored as base64 data URLs inside the
// record itself. Sent inline, 30-odd staff came to ~6 MB for the Staff list that every
// login loads - the single biggest cause of slow sign-in. The list now carries a short
// URL for each image instead (cacheable by the browser), and the image itself comes from
// GET /api/staff-media/:id/:field. Saving a record that still holds one of these URLs
// keeps the stored image untouched (see staffMediaKeepStored).
const STAFF_MEDIA_FIELDS = ['photo', 'signature'];
function staffMediaVersion(v) {
  return crypto.createHash('md5').update(v).digest('hex').slice(0, 10);
}
function staffMediaLight(shaped) {
  if (!shaped || !shaped.id) return shaped;
  STAFF_MEDIA_FIELDS.forEach(f => {
    const v = shaped[f];
    if (typeof v === 'string' && v.startsWith('data:')) {
      shaped[f] = `/api/staff-media/${encodeURIComponent(shaped.id)}/${f}?v=${staffMediaVersion(v)}`;
    }
  });
  return shaped;
}
async function staffMediaKeepStored(body) {
  const needs = STAFF_MEDIA_FIELDS.filter(f => typeof body[f] === 'string' && body[f].includes('/api/staff-media/'));
  if (!needs.length) return;
  const rows = await sql.query('SELECT extra FROM staff WHERE id = $1', [body.id]);
  let extra = rows.length ? rows[0].extra : {};
  if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (e) { extra = {}; } }
  extra = extra || {};
  needs.forEach(f => { body[f] = extra[f] || ''; });
}
app.get('/api/staff-media/:id/:field', async (req, res) => {
  try {
    const { id, field } = req.params;
    if (!STAFF_MEDIA_FIELDS.includes(field)) return res.status(404).end();
    const rows = await sql.query('SELECT extra FROM staff WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).end();
    let extra = rows[0].extra;
    if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (e) { extra = {}; } }
    extra = extra || {};
    const role = req.authUser && req.authUser.role;
    const own = extra.linkedUserId && req.authUser && extra.linkedUserId === req.authUser.id;
    let allowed = MANAGEMENT_ROLES.includes(role) || own;
    if (!allowed && req.authUser && PARENT_LOGIN_ROLES.includes(role) && field === 'photo') allowed = true;   // a teacher's photo, shown in the portal
    if (!allowed && req.authUser && !PARENT_LOGIN_ROLES.includes(role)) {
      const override = await getRoleOverride(role);
      const defaults = SERVER_ROLE_VIEWS[role] || [];
      allowed = (override && override.staff !== undefined) ? !!override.staff.view : defaults.includes('staff');
    }
    if (!allowed) return res.status(403).end();
    const v = extra[field];
    const m = typeof v === 'string' ? /^data:([^;,]+)(;base64)?,(.*)$/s.exec(v) : null;
    if (!m) return res.status(404).end();
    const buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]));
    const etag = '"' + staffMediaVersion(v) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.setHeader('Content-Type', m[1] || 'image/jpeg');
    return res.status(200).send(buf);
  } catch (err) {
    console.error('staff-media error:', err);
    return res.status(500).end();
  }
});

// ---------- Student photos: served as images, not inline ----------
// Same idea as staff media above. Every student's photo is a full-size base64 data URL
// stored in the record (~190 KB each); ~500 students came to ~70-95 MB for the Students
// list that every login loads. The list now carries a short URL per photo instead, and
// the image comes from GET /api/student-media/:id (browser-cached). Saving a record that
// still holds the URL keeps the stored photo untouched.
function studentMediaLight(shaped) {
  if (!shaped || !shaped.id) return shaped;
  const v = shaped.photo;
  if (typeof v === 'string' && v.startsWith('data:')) {
    shaped.photo = `/api/student-media/${encodeURIComponent(shaped.id)}?v=${staffMediaVersion(v)}`;
  }
  return shaped;
}
async function studentMediaKeepStored(body) {
  if (typeof body.photo !== 'string' || !body.photo.includes('/api/student-media/')) return;
  const rows = await sql.query('SELECT extra FROM students WHERE id = $1', [body.id]);
  let extra = rows.length ? rows[0].extra : {};
  if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (e) { extra = {}; } }
  body.photo = (extra && extra.photo) || '';
}
app.get('/api/student-media/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!req.authUser) return res.status(401).end();
    const role = req.authUser.role;
    let allowed = MANAGEMENT_ROLES.includes(role) || role === 'Teacher';
    if (!allowed && PARENT_LOGIN_ROLES.includes(role)) {
      const st = await getLinkedStudent(req.authUser.id);
      allowed = !!(st && String(st.id) === String(id));
    } else if (!allowed) {
      const override = await getRoleOverride(role);
      const defaults = SERVER_ROLE_VIEWS[role] || [];
      allowed = (override && override.admissions !== undefined) ? !!override.admissions.view : defaults.includes('admissions');
      if (!allowed) allowed = defaults.includes('fees') || defaults.includes('attendance');
    }
    if (!allowed) return res.status(403).end();
    const rows = await sql.query('SELECT extra FROM students WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).end();
    let extra = rows[0].extra;
    if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (e) { extra = {}; } }
    const v = extra && extra.photo;
    const m = typeof v === 'string' ? /^data:([^;,]+)(;base64)?,(.*)$/s.exec(v) : null;
    if (!m) return res.status(404).end();
    const buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]));
    const etag = '"' + staffMediaVersion(v) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.setHeader('Content-Type', m[1] || 'image/jpeg');
    return res.status(200).send(buf);
  } catch (err) {
    console.error('student-media error:', err);
    return res.status(500).end();
  }
});

// Same normalisation the browser uses: RGV2026-005 == rgv2026005 == RGV2026-5
function studentAdmKey(v) {
  return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '').replace(/\d+/g, d => String(parseInt(d, 10)));
}
async function handleHybrid(req, res, config) {
  const { table, core, softDelete, deleteViaApprovalOnly } = config;
  if (req.method === 'GET') {
    // ?trash=1 (Admin/Principal only) lists soft-deleted records for the
    // Recently Deleted view — only meaningful for a resource that opted
    // into softDelete (see HYBRID_RESOURCES.students above); every other
    // hybrid resource ignores the query param entirely, unchanged.
    const trashMode = softDelete && req.query.trash === '1';
    if (trashMode && (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role))) {
      return res.status(403).json({ error: 'Admin or Principal access required to view deleted records.' });
    }
    if (trashMode) await purgeExpiredTrash();
    const whereClause = softDelete ? `WHERE deleted_at IS ${trashMode ? 'NOT NULL' : 'NULL'}` : '';
    // FORCE INDEX — this is the exact query that crashed Staff Directory
    // (ER_OUT_OF_SORTMEMORY). Adding idx_<table>_created_at alone did not
    // fix it: MySQL's optimizer still chose a full table scan + filesort
    // over the index for this near-unfiltered SELECT *, so the filesort
    // still had to buffer full rows (base64 photos included) and blew the
    // sort buffer exactly as before. Forcing the index makes MySQL walk it
    // directly in created_at order — no filesort, no sort buffer, ever.
    const rows = await sql.query(`SELECT * FROM ${table} FORCE INDEX (idx_${table}_created_at) ${whereClause} ORDER BY created_at ASC`);
    return res.status(200).json(rows.map(r => {
      const shaped = hybridToAppShape(r, core);
      // Recently Deleted needs to show when this was deleted and when it
      // will auto-purge — see TRASH_RETENTION_DAYS/purgeExpiredTrash above.
      if (trashMode) {
        shaped.deletedAt = r.deleted_at;
        shaped.deletedByName = r.deleted_by_name;
        shaped.purgesAt = r.deleted_at ? new Date(new Date(r.deleted_at).getTime() + TRASH_RETENTION_DAYS * 86400000).toISOString() : null;
      }
      return table === 'staff' ? staffMediaLight(shaped) : (table === 'students' ? studentMediaLight(shaped) : shaped);
    }));
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    // A restore is a bodyless PUT carrying ?restore=1 — mirrors handleUsers.
    if (softDelete && req.method === 'PUT' && req.query.restore === '1') {
      if (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role)) {
        return res.status(403).json({ error: 'Admin or Principal access required to restore a deleted record.' });
      }
      const { id } = req.query;
      if (!id) return res.status(400).json({ error: 'Missing id.' });
      await sql.query(`UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = $1`, [id]);
      return res.status(200).json({ ok: true });
    }
    // "Delete Permanently" from Recently Deleted — see purgeOneRecord above.
    // table doubles as the PURGEABLE_RESOURCES key (both are 'students').
    if (softDelete && req.method === 'PUT' && req.query.purge === '1') {
      if (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role)) {
        return res.status(403).json({ error: 'Admin or Principal access required to permanently delete a record.' });
      }
      return await purgeOneRecord(req, res, table);
    }
    const body = req.body || {};
    if (!body.id) return res.status(400).json({ error: 'Missing id.' });
    if (table === 'staff') await staffMediaKeepStored(body);
    if (table === 'students') await studentMediaKeepStored(body);
    if (table === 'staff_payroll' && req.authUser) {
      // Salary rules are enforced here, not in the browser. The rules live in payroll-rules.js.
      const pr = req.method === 'PUT' ? await sql.query(`SELECT * FROM staff_payroll WHERE id = $1`, [body.id]) : [];
      const prevRec = pr[0] ? hybridToAppShape(pr[0], core) : null;
      const ov = await getRoleOverride(req.authUser.role);
      const canApprove = ov && ov.staff !== undefined ? !!ov.staff.approve : false;
      const refused = payrollRules.checkPayrollWrite({ role: req.authUser.role }, prevRec, body, { canApprove });
      if (refused) { try { auditNote(req.authUser.name, req.authUser.role, 'PAYROLL_BLOCKED', 'staff-payroll', body.id, String(refused.error).slice(0, 180), clientIp(req)); } catch (_) {} return res.status(refused.status).json({ error: refused.error }); }
    }
    const { coreVals, extra } = splitCoreExtra(body, core);
    const cols = core.map(f => f.col);
    const vals = core.map(f => coreVals[f.app]);
    if (table === 'students' && body.admissionNo) {
      // Duplicate-admission-number guard (bulk import and manual add alike).
      // On an edit, only a CHANGED number is checked, so records that already
      // share a number from the past can still be saved.
      const k = studentAdmKey(body.admissionNo);
      let changed = true;
      if (req.method === 'PUT') {
        const cur = await sql.query(`SELECT admission_no FROM students WHERE id = $1`, [body.id]);
        if (cur[0] && studentAdmKey(cur[0].admission_no) === k) changed = false;
      }
      if (k && changed) {
        const rows = await sql.query(`SELECT id, first_name, last_name, admission_no FROM students WHERE deleted_at IS NULL AND id <> $1`, [body.id]);
        const hit = rows.find(r => studentAdmKey(r.admission_no) === k);
        if (hit) return res.status(409).json({ error: `Admission No ${body.admissionNo} already belongs to ${(hit.first_name || '')} ${(hit.last_name || '')}`.trim() + '. Use a different number or leave it blank.' });
      }
    }
    if (req.method === 'POST') {
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
      await sql.query(
        `INSERT INTO ${table} (${cols.join(', ')}, extra) VALUES (${placeholders}, $${cols.length + 1}::jsonb)`,
        [...vals, JSON.stringify(extra)]
      );
      return res.status(201).json({ ok: true });
    } else {
      // Some tables (rooms, exam-hall-tickets, exam-room-config) have no real columns besides id — then SET is just extra.
      const setParts = cols.filter(c => c !== 'id').map((c, i) => `${c} = $${i + 2}`);
      const nonIdVals = core.filter(f => f.col !== 'id').map(f => coreVals[f.app]);
      setParts.push(`extra = $${nonIdVals.length + 2}::jsonb`);
      await sql.query(
        `UPDATE ${table} SET ${setParts.join(', ')} WHERE id = $1`,
        [body.id, ...nonIdVals, JSON.stringify(extra)]
      );
      return res.status(200).json({ ok: true });
    }
  }
  if (req.method === 'DELETE') {
    // See HYBRID_RESOURCES.students' deleteViaApprovalOnly comment — this
    // path is refused unconditionally, Admin included, no matter who or
    // what is calling it (the UI's own request-a-deletion flow, an old
    // cached client, or a direct API call). The only way in is
    // handleDeletionRequests recording two separate Admin/Principal
    // approvals on a pending request, which updates deleted_at itself and
    // never routes back through here.
    if (deleteViaApprovalOnly) {
      return res.status(403).json({ error: 'This record can only be deleted through a deletion request approved twice, by two different Admins/Principals — see Recently Deleted / Pending Deletion Requests.' });
    }
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    if (table === 'staff_payroll') {
      const pr = await sql.query(`SELECT * FROM staff_payroll WHERE id = $1`, [id]);
      const refused = pr[0] ? payrollRules.checkPayrollRemove(hybridToAppShape(pr[0], core)) : null;
      if (refused) { try { if (req.authUser) auditNote(req.authUser.name, req.authUser.role, 'PAYROLL_BLOCKED', 'staff-payroll', id, String(refused.error).slice(0, 180), clientIp(req)); } catch (_) {} return res.status(refused.status).json({ error: refused.error }); }
    }
    if (softDelete) {
      await sql.query(`UPDATE ${table} SET deleted_at = now() WHERE id = $1`, [id]);
    } else {
      await sql.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
    }
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// ---------- Recycle bin retention & permanent purge ----------
// A soft-deleted row (students, users) sits in Recently Deleted so a
// mistake can be undone, but it doesn't sit there forever — every major
// system with a recycle bin (Salesforce, Google Workspace, Microsoft 365,
// GitHub) purges it for good after a fixed window. TRASH_RETENTION_DAYS is
// that window; purgeExpiredTrash() is the sweep that enforces it, called
// opportunistically whenever Recently Deleted is opened (see the ?trash=1
// branches in handleUsers/handleHybrid) and on a standing timer (see
// setInterval near the bottom of this file) so it still runs even if no
// one opens that screen for a while. An Admin/Principal can also jump the
// queue and purge a specific record immediately — see the PUT ?purge=1
// branches below — but either way, once a row is actually gone, purge_log
// is the only remaining trace that it ever existed and was removed.
const TRASH_RETENTION_DAYS = 60;
const PURGEABLE_RESOURCES = {
  students: {
    table: 'students',
    label: row => `${row.last_name || ''} ${row.first_name || ''}`.trim() + (row.admission_no ? ` (Adm# ${row.admission_no})` : ''),
    // What an admin must type into the "Delete Permanently" confirmation
    // to prove they mean this specific record, not just any record.
    confirmField: 'admission_no', confirmLabel: 'Admission No',
  },
  users: {
    table: 'users',
    label: row => row.name || row.username || row.id,
    confirmField: 'username', confirmLabel: 'Username',
  },
};
async function purgeExpiredTrash() {
  for (const [resource, cfg] of Object.entries(PURGEABLE_RESOURCES)) {
    const expired = await sql.query(
      `SELECT * FROM ${cfg.table} WHERE deleted_at IS NOT NULL AND deleted_at < DATE_SUB(NOW(), INTERVAL $1 DAY)`,
      [TRASH_RETENTION_DAYS]
    );
    for (const row of expired) {
      await sql`
        INSERT INTO purge_log (id, resource, record_id, record_label, deleted_at, deleted_by_name, purge_reason, purged_by, purged_by_name)
        VALUES (${crypto.randomUUID()}, ${resource}, ${row.id}, ${cfg.label(row)}, ${row.deleted_at}, ${row.deleted_by_name || null}, 'auto', NULL, NULL)
      `;
      await sql.query(`DELETE FROM ${cfg.table} WHERE id = $1`, [row.id]);
    }
  }
}
// Sweep once at boot (covers rows that aged past TRASH_RETENTION_DAYS while
// the server was down or never had anyone open Recently Deleted) and then
// once a day thereafter. Must stay below the PURGEABLE_RESOURCES/
// purgeExpiredTrash definitions above it — see the note near the top of this
// file (search "Cannot access 'PURGEABLE_RESOURCES'") for why this used to
// live up there and broke on every boot.
// Delayed so a brand-new database has finished creating its tables first (a first boot on a slow host takes a while).
setTimeout(() => { purgeExpiredTrash().catch(err => console.error('purgeExpiredTrash (startup) failed:', err)); }, 90 * 1000);
setInterval(() => { purgeExpiredTrash().catch(err => console.error('purgeExpiredTrash (interval) failed:', err)); }, 24 * 60 * 60 * 1000);
// Shared by both handleUsers' and handleHybrid's PUT ?purge=1 branches: an
// Admin/Principal jumping the retention queue to remove one specific
// already-soft-deleted record right now, instead of waiting out
// TRASH_RETENTION_DAYS. Unlike the two-person approval needed to soft-
// delete a student in the first place, this doesn't need a second
// approver — that decision was already made (twice, for students) to get
// the record into the bin; this step is just disposal, so it's guarded
// the way GitHub guards deleting a repo: type the record's own identifier
// to prove you mean it, restricted to Admin/Principal, and logged.
async function purgeOneRecord(req, res, resource) {
  const cfg = PURGEABLE_RESOURCES[resource];
  const { id } = req.query;
  if (!id) return res.status(400).json({ error: 'Missing id.' });
  const rows = await sql.query(`SELECT * FROM ${cfg.table} WHERE id = $1 AND deleted_at IS NOT NULL`, [id]);
  if (!rows.length) return res.status(404).json({ error: 'That record is not in Recently Deleted (already restored, purged, or never existed).' });
  const row = rows[0];
  const expected = (row[cfg.confirmField] || '').toString().trim().toLowerCase();
  const given = ((req.body && req.body.confirmText) || '').toString().trim().toLowerCase();
  if (!given || given !== expected) {
    return res.status(400).json({ error: `Type the exact ${cfg.confirmLabel} to confirm — this cannot be undone.` });
  }
  await sql`
    INSERT INTO purge_log (id, resource, record_id, record_label, deleted_at, deleted_by_name, purge_reason, purged_by, purged_by_name)
    VALUES (${crypto.randomUUID()}, ${resource}, ${row.id}, ${cfg.label(row)}, ${row.deleted_at}, ${row.deleted_by_name || null}, 'manual', ${req.authUser.id}, ${req.authUser.name})
  `;
  await sql.query(`DELETE FROM ${cfg.table} WHERE id = $1`, [id]);
  return res.status(200).json({ ok: true });
}

// ---------- Deletion requests (3-step deletion for deleteViaApprovalOnly resources) ----------
// A student record is never removed by a single click: it takes three
// distinct, deliberate steps — request (with a reason), a first
// confirmation, and a final confirmation that requires typing the record's
// own identifier back — and only Admin/Principal may act at any stage (see
// MANAGEMENT_ROLES below). Unlike the original design, the same single
// Admin/Principal account may complete all three steps themselves in one
// sitting — this was changed because requiring a second, different person
// meant handing out Admin/Principal rights just to get past a deletion,
// which is a bigger risk than the one-person-deletes-alone problem it was
// solving. If a school DOES have a second trusted Admin/Principal, nothing
// stops them from doing the 2nd/3rd step instead — the API doesn't care who
// it is, only that they hold Admin/Principal. Every step is still logged
// (requested_by/first_approved_by/decided_by, each with its own timestamp)
// so there is a full audit trail either way. A request moves
// Pending -> "Pending Final Approval" (after the first confirmation) ->
// Approved (after the final, typed-confirmation step) or Rejected (at
// either stage). Approval performs the same reversible soft-delete
// handleHybrid always did — nothing about *what* a deletion does has
// changed, only how many steps, and who, may carry it out.
const DELETION_REQUEST_TARGETS = {
  students: {
    table: 'students',
    label: row => `${row.last_name || ''} ${row.first_name || ''}`.trim() + (row.admission_no ? ` (Adm# ${row.admission_no})` : ''),
    // The final, irreversible step requires typing this value back — same
    // "type the identifier to confirm" pattern as Delete Permanently in
    // Recently Deleted (see PURGEABLE_RESOURCES above), since removing the
    // different-person requirement means this typed check is now the main
    // thing standing between one click and an actual deletion.
    confirmField: 'admission_no', confirmLabel: 'Admission No',
  },
};
function shapeDeletionRequest(r) {
  return {
    id: r.id, resource: r.resource, recordId: r.record_id, recordLabel: r.record_label, reason: r.reason,
    requestedBy: r.requested_by, requestedByName: r.requested_by_name, requestedAt: r.requested_at,
    status: r.status,
    firstApprovedBy: r.first_approved_by, firstApprovedByName: r.first_approved_by_name, firstApprovedAt: r.first_approved_at,
    decidedBy: r.decided_by, decidedByName: r.decided_by_name, decidedAt: r.decided_at,
    decisionNote: r.decision_note,
  };
}
async function handleDeletionRequests(req, res) {
  if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
  if (req.method === 'GET') {
    // Admin/Principal see every request (they're the ones who act on them);
    // anyone else sees only the requests they personally filed, so they can
    // check whether theirs was approved/rejected without seeing the rest
    // of the school's queue.
    const rows = MANAGEMENT_ROLES.includes(req.authUser.role)
      ? await sql`SELECT * FROM deletion_requests ORDER BY requested_at DESC LIMIT 200`
      : await sql`SELECT * FROM deletion_requests WHERE requested_by = ${req.authUser.id} ORDER BY requested_at DESC LIMIT 200`;
    return res.status(200).json(rows.map(shapeDeletionRequest));
  }
  if (req.method === 'POST') {
    const { resource: targetResource, recordId, reason } = req.body || {};
    const target = DELETION_REQUEST_TARGETS[targetResource];
    if (!target) return res.status(400).json({ error: 'Unsupported record type for a deletion request.' });
    if (!recordId) return res.status(400).json({ error: 'Missing recordId.' });
    if (!reason || !String(reason).trim()) return res.status(400).json({ error: 'A reason is required.' });
    const already = await sql`SELECT id FROM deletion_requests WHERE resource = ${targetResource} AND record_id = ${String(recordId)} AND status IN ('Pending', 'Pending Final Approval')`;
    if (already.length) return res.status(409).json({ error: 'A deletion request for this record is already pending approval.' });
    const rows = await sql.query(`SELECT * FROM ${target.table} WHERE id = $1 AND deleted_at IS NULL`, [recordId]);
    if (!rows.length) return res.status(404).json({ error: 'Record not found — it may already be deleted.' });
    const id = 'delreq_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    await sql`
      INSERT INTO deletion_requests (id, resource, record_id, record_label, reason, requested_by, requested_by_name)
      VALUES (${id}, ${targetResource}, ${String(recordId)}, ${target.label(rows[0])}, ${String(reason).trim()}, ${req.authUser.id}, ${req.authUser.name})
    `;
    // Fire-and-forget, same as every other notify* call — a slow or failing
    // push must never delay the response to the person who just filed this.
    notifyUsersByRole(MANAGEMENT_ROLES, {
      title: 'Deletion request needs approval',
      body: `${req.authUser.name} asked to delete ${target.label(rows[0])}. Reason: ${String(reason).trim()}`,
      tag: 'deletion-request', url: '/',
    }).catch(err => console.error('deletion request notification failed:', err));
    return res.status(201).json({ ok: true, id });
  }
  if (req.method === 'PUT') {
    if (!MANAGEMENT_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Admin or Principal access required to decide a deletion request.' });
    }
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    const { decision, note, confirmText } = req.body || {};
    if (decision !== 'Approve' && decision !== 'Reject') return res.status(400).json({ error: 'decision must be "Approve" or "Reject".' });
    const rows = await sql`SELECT * FROM deletion_requests WHERE id = ${id}`;
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    const reqRow = rows[0];
    if (reqRow.status === 'Approved' || reqRow.status === 'Rejected') {
      return res.status(409).json({ error: `This request was already ${reqRow.status.toLowerCase()}.` });
    }
    // Any step may be carried out by the same Admin/Principal who did the
    // previous one, or by a different one — see the comment above
    // DELETION_REQUEST_TARGETS for why the old different-person requirement
    // was removed. What replaces it as the real safeguard on the final,
    // irreversible step is the typed-confirmation check just below.
    if (decision === 'Reject') {
      await sql`
        UPDATE deletion_requests SET status = 'Rejected',
          decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name}, decided_at = now(),
          decision_note = ${note ? String(note).trim() : null}
        WHERE id = ${id}
      `;
      if (reqRow.requested_by) {
        sendPushToUser(reqRow.requested_by, {
          title: 'Deletion request rejected',
          body: `${req.authUser.name} rejected your request to delete ${reqRow.record_label}${note ? ': ' + String(note).trim() : '.'}`,
          tag: 'deletion-decision', url: '/',
        }).catch(err => console.error('deletion decision notification failed:', err));
      }
      return res.status(200).json({ ok: true, status: 'Rejected' });
    }
    // decision === 'Approve'
    if (reqRow.status === 'Pending') {
      // First confirmation only — nothing is deleted yet. A final,
      // typed-confirmation step (below) must still happen before this
      // actually deletes anything — by the same admin or a different one.
      await sql`
        UPDATE deletion_requests SET status = 'Pending Final Approval',
          first_approved_by = ${req.authUser.id}, first_approved_by_name = ${req.authUser.name}, first_approved_at = now()
        WHERE id = ${id}
      `;
      return res.status(200).json({ ok: true, status: 'Pending Final Approval' });
    }
    // reqRow.status === 'Pending Final Approval' — this is the third and
    // final step, so this is the only branch that actually deletes. It
    // requires typing the record's own identifier back first — the same
    // "type to confirm" pattern as Delete Permanently — since this step no
    // longer requires a second person to also sign off.
    const target = DELETION_REQUEST_TARGETS[reqRow.resource];
    if (target) {
      const targetRows = await sql.query(`SELECT * FROM ${target.table} WHERE id = $1`, [reqRow.record_id]);
      if (!targetRows.length) return res.status(404).json({ error: 'The record this request refers to no longer exists.' });
      const targetRow = targetRows[0];
      const expected = (targetRow[target.confirmField] || '').toString().trim().toLowerCase();
      const given = (confirmText || '').toString().trim().toLowerCase();
      if (!given || given !== expected) {
        return res.status(400).json({ error: `Type the exact ${target.confirmLabel} to confirm final deletion — this cannot be undone from here (only from Recently Deleted).` });
      }
      await sql.query(
        `UPDATE ${target.table} SET deleted_at = now(), deleted_by = $2, deleted_by_name = $3 WHERE id = $1`,
        [reqRow.record_id, req.authUser.id, req.authUser.name]
      );
    }
    await sql`
      UPDATE deletion_requests SET status = 'Approved',
        decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name}, decided_at = now(),
        decision_note = ${note ? String(note).trim() : null}
      WHERE id = ${id}
    `;
    if (reqRow.requested_by) {
      sendPushToUser(reqRow.requested_by, {
        title: 'Deletion request approved',
        body: `${req.authUser.name} approved your request to delete ${reqRow.record_label}${note ? ': ' + String(note).trim() : '.'}`,
        tag: 'deletion-decision', url: '/',
      }).catch(err => console.error('deletion decision notification failed:', err));
    }
    return res.status(200).json({ ok: true, status: 'Approved' });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// ---------- Staff Leave Requests (apply → Admin/Principal approve → attendance auto-marked) ----------
// A staff member applies for either a full-day range (fromDate..toDate,
// session null) or a single half-day (fromDate === toDate, session =
// 'Morning'/'Afternoon' — the same two sessions the Staff Attendance "Mark"
// screen and biometric sync already use). Only Admin/Principal can decide
// it, mirroring handleDeletionRequests' role gate, but this is a single-step
// approve (no second confirmation) since — unlike a permanent deletion — a
// wrong approval here is trivially reversible: it only overwrites attendance
// rows, which any Admin/Principal can re-mark by hand afterwards. On
// approval, every affected (date, session) is written into
// staff_attendance_records as 'Leave', always overwriting whatever was
// already marked there (the user's explicit choice — see the design
// discussion this feature came from). Leave stays one generic status, same
// as manual marking, so Payroll's existing staffAttendanceCountInMonth(...,
// ['Leave','Absent']) quota math needs no changes at all.
function staffLeaveDatesInRange(fromDate, toDate) {
  // Inclusive day-by-day walk between two 'YYYY-MM-DD' strings. Capped at 366
  // days as a sanity limit — nobody applies for a year of leave in one go,
  // and this stops a typo'd date range from looping near-forever.
  const out = [];
  let cur = new Date(fromDate + 'T00:00:00Z');
  const end = new Date(toDate + 'T00:00:00Z');
  let guard = 0;
  while (cur.getTime() <= end.getTime() && guard < 366) {
    out.push(cur.toISOString().slice(0, 10));
    cur = new Date(cur.getTime() + 86400000);
    guard++;
  }
  return out;
}
// Writes one date fully as 'Leave' — used for a full-day leave request. Any
// existing per-session rows for that staff+date are cleared first (an
// approved full-day leave always wins over whatever was marked earlier,
// session-by-session or otherwise), then a single sessionless row is
// upserted — attSessionWeight() in index.html already treats a sessionless
// row as a full day (weight 2), exactly matching a full day's worth of
// Present/Absent/Late it may be replacing.
async function markFullDayLeave(staffId, dateStr) {
  await sql`DELETE FROM staff_attendance_records WHERE staff_id = ${staffId} AND date = ${dateStr}`;
  const attId = 'statt_' + staffId + '_' + dateStr;
  await sql`
    INSERT INTO staff_attendance_records (id, staff_id, date, session, status)
    VALUES (${attId}, ${staffId}, ${dateStr}, NULL, 'Leave')
    ON DUPLICATE KEY UPDATE session = NULL, status = 'Leave'
  `;
}
// Writes just one session as 'Leave' — used for a half-day leave request.
// If a sessionless (full-day) row already covers this date, it's split
// first: deleted, and its status carried over to the *other* session so
// that session's earlier mark isn't silently lost, before the requested
// session is overwritten with 'Leave'.
async function markHalfDayLeave(staffId, dateStr, session) {
  const other = session === 'Morning' ? 'Afternoon' : 'Morning';
  const existingFullDay = await sql`SELECT status FROM staff_attendance_records WHERE id = ${'statt_' + staffId + '_' + dateStr}`;
  if (existingFullDay.length) {
    await sql`DELETE FROM staff_attendance_records WHERE id = ${'statt_' + staffId + '_' + dateStr}`;
    const otherId = 'statt_' + staffId + '_' + dateStr + '_' + other;
    await sql`
      INSERT INTO staff_attendance_records (id, staff_id, date, session, status)
      VALUES (${otherId}, ${staffId}, ${dateStr}, ${other}, ${existingFullDay[0].status})
      ON DUPLICATE KEY UPDATE session = ${other}, status = ${existingFullDay[0].status}
    `;
  }
  const attId = 'statt_' + staffId + '_' + dateStr + '_' + session;
  await sql`
    INSERT INTO staff_attendance_records (id, staff_id, date, session, status)
    VALUES (${attId}, ${staffId}, ${dateStr}, ${session}, 'Leave')
    ON DUPLICATE KEY UPDATE session = ${session}, status = 'Leave'
  `;
}
async function handleStaffLeaveRequests(req, res) {
  if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
  if (req.method === 'GET') {
    // Admin/Principal see the whole queue (they're the ones who act on it);
    // anyone else sees only requests filed against their own linked staff
    // record, so a Teacher/Staff login can check their own status without
    // seeing the rest of the school's leave requests.
    if (MANAGEMENT_ROLES.includes(req.authUser.role)) {
      const rows = await sql`SELECT * FROM staff_leave_requests ORDER BY requested_at DESC LIMIT 300`;
      return res.status(200).json(rows.map(shapeStaffLeaveRequest));
    }
    const myStaff = await getMyStaffRow(req.authUser.id);
    const myStaffId = myStaff ? myStaff.id : null;
    if (!myStaffId) return res.status(200).json([]); // not linked to a staff record — nothing to show yet
    const rows = await sql`SELECT * FROM staff_leave_requests WHERE staff_id = ${myStaffId} ORDER BY requested_at DESC LIMIT 300`;
    return res.status(200).json(rows.map(shapeStaffLeaveRequest));
  }
  if (req.method === 'POST') {
    // Same linkedUserId convention as concerns/submissions (see
    // getMyStaffRow's own comment) — a Teacher/Staff login is tied to its
    // staff record via "Enable Login Access" on the Staff Directory page,
    // not a separate field on the user.
    const myStaff = await getMyStaffRow(req.authUser.id);
    const myStaffId = myStaff ? myStaff.id : null;
    if (!myStaffId) return res.status(400).json({ error: 'Your login isn\'t linked to a staff record yet — ask Admin to enable "Login Access" for you from Staff Directory first.' });
    const staffRows = await sql`SELECT first_name, last_name FROM staff WHERE id = ${myStaffId}`;
    if (!staffRows.length) return res.status(404).json({ error: 'Linked staff record not found.' });
    const staffName = `${staffRows[0].first_name || ''} ${staffRows[0].last_name || ''}`.trim();
    const { fromDate, toDate, isHalfDay, session, reason } = req.body || {};
    let { firstPart, lastPart } = req.body || {};
    if (!reason || !String(reason).trim()) return res.status(400).json({ error: 'A reason is required.' });
    if (!fromDate) return res.status(400).json({ error: 'Missing fromDate.' });
    let finalToDate, finalSession;
    if (isHalfDay) {
      if (!ATT_SESSIONS_SERVER.includes(session)) return res.status(400).json({ error: 'Pick Morning or Afternoon for a half-day request.' });
      finalToDate = fromDate; // a half-day request is always a single date
      finalSession = session;
    } else {
      finalToDate = toDate || fromDate;
      finalSession = null;
      if (finalToDate < fromDate) return res.status(400).json({ error: 'toDate cannot be before fromDate.' });
    }
    if (isHalfDay && await attendanceIsSingle(fromDate)) return res.status(400).json({ error: 'The school runs a single session on that date, so please apply for a full day.' });
    // Part-days at the two ends of a multi-day leave (only meaningful when it spans 2+ dates).
    if (isHalfDay || finalToDate === fromDate) { firstPart = null; lastPart = null; }
    else {
      firstPart = firstPart === 'Afternoon' ? 'Afternoon' : null;
      lastPart = lastPart === 'Morning' ? 'Morning' : null;
      if (firstPart && await attendanceIsSingle(fromDate)) firstPart = null;
      if (lastPart && await attendanceIsSingle(finalToDate)) lastPart = null;
    }
    const id = 'stflv_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    await sql`
      INSERT INTO staff_leave_requests (id, staff_id, staff_name, from_date, to_date, session, first_part, last_part, reason, requested_by, requested_by_name)
      VALUES (${id}, ${myStaffId}, ${staffName}, ${fromDate}, ${finalToDate}, ${finalSession}, ${firstPart}, ${lastPart}, ${String(reason).trim()}, ${req.authUser.id}, ${req.authUser.name})
    `;
    const span = finalSession ? `${fromDate} (${finalSession})` : (fromDate === finalToDate ? fromDate : `${fromDate}${firstPart ? ' (from afternoon)' : ''} to ${finalToDate}${lastPart ? ' (morning only)' : ''}`);
    notifyUsersByRole(MANAGEMENT_ROLES, {
      title: 'Leave request needs approval',
      body: `${staffName} applied for leave: ${span}. Reason: ${String(reason).trim()}`,
      tag: 'staff-leave-request', url: '/',
    }).catch(err => console.error('staff leave request notification failed:', err));
    return res.status(201).json({ ok: true, id });
  }
  if (req.method === 'PUT') {
    if (!MANAGEMENT_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Admin or Principal access required to decide a leave request.' });
    }
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    const { decision, note } = req.body || {};
    if (decision !== 'Approve' && decision !== 'Reject') return res.status(400).json({ error: 'decision must be "Approve" or "Reject".' });
    const rows = await sql`SELECT * FROM staff_leave_requests WHERE id = ${id}`;
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    const reqRow = rows[0];
    if (reqRow.status === 'Approved' || reqRow.status === 'Rejected') {
      return res.status(409).json({ error: `This request was already ${reqRow.status.toLowerCase()}.` });
    }
    if (decision === 'Approve') {
      if (reqRow.session) {
        await markHalfDayLeave(reqRow.staff_id, reqRow.from_date, reqRow.session);
      } else {
        const dates = staffLeaveDatesInRange(reqRow.from_date, reqRow.to_date);
        for (let i = 0; i < dates.length; i++) {
          const d = dates[i];
          if (i === 0 && dates.length > 1 && reqRow.first_part === 'Afternoon' && !(await attendanceIsSingle(d))) await markHalfDayLeave(reqRow.staff_id, d, 'Afternoon');
          else if (i === dates.length - 1 && dates.length > 1 && reqRow.last_part === 'Morning' && !(await attendanceIsSingle(d))) await markHalfDayLeave(reqRow.staff_id, d, 'Morning');
          else await markFullDayLeave(reqRow.staff_id, d);
        }
      }
    }
    await sql`
      UPDATE staff_leave_requests SET status = ${decision === 'Approve' ? 'Approved' : 'Rejected'},
        decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name}, decided_at = now(),
        decision_note = ${note ? String(note).trim() : null}
      WHERE id = ${id}
    `;
    if (reqRow.requested_by) {
      sendPushToUser(reqRow.requested_by, {
        title: `Leave request ${decision === 'Approve' ? 'approved' : 'rejected'}`,
        body: `${req.authUser.name} ${decision === 'Approve' ? 'approved' : 'rejected'} your leave request${note ? ': ' + String(note).trim() : '.'}`,
        tag: 'staff-leave-decision', url: '/',
      }).catch(err => console.error('staff leave decision notification failed:', err));
    }
    return res.status(200).json({ ok: true, status: decision === 'Approve' ? 'Approved' : 'Rejected' });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}
function shapeStaffLeaveRequest(r) {
  return {
    id: r.id, staffId: r.staff_id, staffName: r.staff_name,
    fromDate: r.from_date, toDate: r.to_date, session: r.session, firstPart: r.first_part || null, lastPart: r.last_part || null, reason: r.reason,
    status: r.status, requestedBy: r.requested_by, requestedByName: r.requested_by_name, requestedAt: r.requested_at,
    decidedBy: r.decided_by, decidedByName: r.decided_by_name, decidedAt: r.decided_at, decisionNote: r.decision_note,
  };
}

// ---------- Bulk "Delete Duplicate Students" (one step, duplicates only) ----------
// The 3-step deletion-request flow above exists so a single click can never
// remove a student by accident. That's the right amount of friction for an
// ordinary record, but it turns cleaning up genuine duplicates (the same
// student entered twice — most often from a bulk import, or two staff
// admitting the same child on paper) into three separate clicks PER EXTRA
// RECORD, for what is usually an obviously-correct cleanup. This endpoint
// is a deliberate, narrow bypass of that safety net: it applies ONLY to
// records that collide on first+last name — the exact same set the "Find
// Duplicate Students" view already flags — and never touches anything else.
// A student who is not part of a same-name group is completely unaffected
// and can still only ever be removed through handleDeletionRequests above.
// "The original" is the earliest-created record in each name group (rows
// are pulled ORDER BY created_at ASC, so group[0] is it) — every other
// record sharing that name is soft-deleted in the same pass. Gated to
// MANAGEMENT_ROLES, same as every step of the approval flow it bypasses,
// and still a soft delete — deleted_at/deleted_by/deleted_by_name are set
// exactly as an approved deletion request would set them, so every record
// removed this way is still sitting in Recently Deleted, recoverable for
// TRASH_RETENTION_DAYS, same as any other student deletion.
async function handleDeleteDuplicateStudents(req, res) {
  if (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role)) {
    return res.status(403).json({ error: 'Admin or Principal access required to delete duplicate students.' });
  }
  const rows = await sql`SELECT * FROM students WHERE deleted_at IS NULL ORDER BY created_at ASC`;
  // A "duplicate" must be the same PERSON, not just the same name: same name
  // (any order/case) AND same class, unless both have different, known dates of
  // birth (then they are two children). Same admission number also counts.
  // Whichever copy already has fee receipts is the one kept; two copies that
  // both have receipts are never deleted - they are reported for a manual merge.
  const nk = r => `${r.last_name || ''} ${r.first_name || ''}`.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  const ck = r => String(r.class_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const dk = r => String((r.extra && r.extra.dob) || '').slice(0, 10);
  const payRows = await sql`SELECT student_id, COUNT(*) AS n FROM payments GROUP BY student_id`;
  const paid = new Map(payRows.map(p => [String(p.student_id), Number(p.n)]));
  const groups = [];
  for (const row of rows) {
    if (!nk(row)) continue;
    let g = groups.find(grp => grp.some(o => {
      if (row.admission_no && studentAdmKey(o.admission_no) === studentAdmKey(row.admission_no)) return nk(o) === nk(row);
      if (nk(o) !== nk(row)) return false;
      if (dk(o) && dk(row) && dk(o) !== dk(row)) return false;
      return ck(o) === ck(row);
    }));
    if (g) g.push(row); else groups.push([row]);
  }
  const toDelete = [];
  const needsManual = [];
  for (const group of groups) {
    if (group.length < 2) continue;
    const withPay = group.filter(r => paid.get(String(r.id)));
    const keep = withPay.length ? withPay.sort((x, y) => paid.get(String(y.id)) - paid.get(String(x.id)))[0] : group[0];
    for (const r of group) {
      if (r === keep) continue;
      if (paid.get(String(r.id))) { needsManual.push(r); continue; }
      toDelete.push(r);
    }
  }
  const label = row => `${row.last_name || ''} ${row.first_name || ''}`.trim() + (row.admission_no ? ` (Adm# ${row.admission_no})` : '');
  for (const row of toDelete) {
    await sql`UPDATE students SET deleted_at = now(), deleted_by = ${req.authUser.id}, deleted_by_name = ${req.authUser.name} WHERE id = ${row.id}`;
    // One audit_log row per record removed — the dispatcher's own
    // res.on('finish') logger (see app.all('/api/:resource') below) only
    // ever logs a single row per request with a single record_id, which
    // would hide exactly which records this bulk action touched.
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'DELETE', 'students', ${String(row.id)})`
      .catch(err => console.error('audit log insert failed (delete-duplicates):', err));
  }
  return res.status(200).json({
    ok: true,
    deletedCount: toDelete.length,
    deleted: toDelete.map(row => ({ id: row.id, label: label(row) })),
    needsManualMerge: needsManual.map(row => ({ id: row.id, label: label(row) })),
  });
}

// ---------- Certificate register (Study/Bonafide, Transfer, Character, Migration) ----------
// Every certificate issued for a student is logged here with a snapshot of
// their details at the moment of issue (so a later correction to the live
// record never rewrites what an already-printed certificate said) and a
// sequential, per-type, per-calendar-year serial number. This is what lets
// the school prove what was issued, to whom, and when — including long
// after a student has gone Inactive, since Inactive students are never
// removed from the roster (only an approved deletion request removes a
// record, and that's a separate, rare, two-approval action).
const CERTIFICATE_TARGETS = {
  students: {
    table: 'students',
    label: row => `${row.last_name || ''} ${row.first_name || ''}`.trim() + (row.admission_no ? ` (Adm# ${row.admission_no})` : ''),
    buildSnapshot: row => {
      const extra = row.extra || {};
      return {
        firstName: row.first_name || '', lastName: row.last_name || '', admissionNo: row.admission_no || '',
        className: row.class_name || '', section: row.section || '', status: row.status || '',
        fatherName: extra.fatherName || '', motherName: extra.motherName || '',
        dob: extra.dob || '', admDate: extra.admDate || '', gender: extra.gender || '',
        // Added for Transfer/Character/Migration certificates, which
        // (unlike the original Study Certificate) conventionally include
        // these per CBSE/state TC-format norms. Aadhaar is deliberately
        // left out of every certificate snapshot — a printed/handed-out
        // document is the wrong place for it.
        caste: extra.caste || '', category: extra.category || '', religion: extra.religion || '',
        nationality: extra.nationality || '',
        fatherPhone: extra.fatherPhone || '', motherPhone: extra.motherPhone || '',
      };
    },
  },
};
function shapeCertificate(r) {
  return {
    id: r.id, type: r.type, serialNo: r.serial_no, resource: r.resource, recordId: r.record_id,
    snapshot: r.snapshot || {}, conduct: r.conduct, purpose: r.purpose, academicYear: r.academic_year,
    details: r.details || {},
    issuedBy: r.issued_by, issuedByName: r.issued_by_name, issuedAt: r.issued_at,
  };
}
async function nextCertificateSerial(type) {
  const year = new Date().getFullYear();
  const rows = await sql`SELECT COUNT(*)::int AS n FROM certificates_issued WHERE type = ${type} AND EXTRACT(YEAR FROM issued_at) = ${year}`;
  const seq = (rows[0] && rows[0].n ? rows[0].n : 0) + 1;
  const prefix = type === 'Transfer' ? 'TC' : type === 'Bonafide' ? 'BC'
    : type === 'Character' ? 'CC' : type === 'Migration' ? 'MC' : 'SC';
  return `${prefix}/${year}/${String(seq).padStart(4, '0')}`;
}
async function handleCertificates(req, res) {
  if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
  if (req.method === 'GET') {
    const { resource: filterResource, recordId: filterRecordId } = req.query;
    const rows = (filterResource && filterRecordId)
      ? await sql`SELECT * FROM certificates_issued WHERE resource = ${filterResource} AND record_id = ${String(filterRecordId)} ORDER BY issued_at DESC LIMIT 200`
      : await sql`SELECT * FROM certificates_issued ORDER BY issued_at DESC LIMIT 200`;
    return res.status(200).json(rows.map(shapeCertificate));
  }
  if (req.method === 'POST') {
    const { type, resource: targetResource, recordId, conduct, purpose, academicYear, details } = req.body || {};
    const target = CERTIFICATE_TARGETS[targetResource];
    if (!target) return res.status(400).json({ error: 'Unsupported record type for a certificate.' });
    if (!recordId) return res.status(400).json({ error: 'Missing recordId.' });
    const certType = (type && String(type).trim()) || 'Study';
    // Deliberately not filtered by deleted_at — a certificate can still be
    // produced for a record that was later (properly, two-approval) removed,
    // since the row itself is only ever soft-deleted, never erased.
    const rows = await sql.query(`SELECT * FROM ${target.table} WHERE id = $1`, [recordId]);
    if (!rows.length) return res.status(404).json({ error: 'Record not found.' });
    const row = rows[0];
    const id = 'cert_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const serialNo = await nextCertificateSerial(certType);
    const snapshot = target.buildSnapshot(row);
    // `details` is a free-form bag for fields specific to the certificate
    // type (Transfer: dateOfLeaving/reasonForLeaving/qualifiedForPromotion/
    // workingDays/daysPresent/feesPaidUpTo/duesStatus/remarks; Character:
    // remarks; Migration: eligibleForClass/destinationBoard) — validated
    // only as "is it an object", since new fields shouldn't need a server
    // change to start being recorded.
    const detailsObj = (details && typeof details === 'object' && !Array.isArray(details)) ? details : {};
    await sql`
      INSERT INTO certificates_issued (id, type, serial_no, resource, record_id, snapshot, conduct, purpose, academic_year, details, issued_by, issued_by_name)
      VALUES (${id}, ${certType}, ${serialNo}, ${targetResource}, ${String(recordId)}, ${JSON.stringify(snapshot)}::jsonb, ${conduct ? String(conduct).trim() : null}, ${purpose ? String(purpose).trim() : null}, ${academicYear ? String(academicYear).trim() : null}, ${JSON.stringify(detailsObj)}::jsonb, ${req.authUser.id}, ${req.authUser.name})
    `;
    return res.status(201).json({ ok: true, id, serialNo, snapshot, details: detailsObj });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// ---------- Custom per-resource handlers ----------
async function handleSubjects(req, res) {
  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM subjects FORCE INDEX (idx_subjects_created_at) ORDER BY created_at ASC`;
    return res.status(200).json(rows.map(r => ({
      id: r.id, name: r.name, code: r.code || '', className: r.class_name,
      sections: r.sections || [], sectionStaff: r.section_staff || {}, staffIds: r.staff_ids || [],
      countable: r.countable, elective: r.elective,
    })));
  }
  if (req.method === 'POST') {
    const s = req.body;
    if (!s.id || !s.name || !s.className) return res.status(400).json({ error: 'Missing required fields.' });
    await sql`
      INSERT INTO subjects (id, name, code, class_name, sections, section_staff, staff_ids, countable, elective)
      VALUES (${s.id}, ${s.name}, ${s.code || ''}, ${s.className}, ${JSON.stringify(s.sections || [])}::jsonb,
              ${JSON.stringify(s.sectionStaff || {})}::jsonb, ${JSON.stringify(s.staffIds || [])}::jsonb,
              ${s.countable !== false}, ${!!s.elective})
    `;
    return res.status(201).json({ ok: true });
  }
  if (req.method === 'PUT') {
    const s = req.body;
    if (!s.id) return res.status(400).json({ error: 'Missing id.' });
    await sql`
      UPDATE subjects SET name = ${s.name}, code = ${s.code || ''}, class_name = ${s.className},
        sections = ${JSON.stringify(s.sections || [])}::jsonb, section_staff = ${JSON.stringify(s.sectionStaff || {})}::jsonb,
        staff_ids = ${JSON.stringify(s.staffIds || [])}::jsonb, countable = ${s.countable !== false}, elective = ${!!s.elective}
      WHERE id = ${s.id}
    `;
    return res.status(200).json({ ok: true });
  }
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    await sql`DELETE FROM subjects WHERE id = ${id}`;
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

async function handleExamDefs(req, res) {
  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM exam_defs FORCE INDEX (idx_exam_defs_created_at) ORDER BY created_at ASC`;
    // Students and parents never get an exam whose schedule is still a draft.
    const hideDrafts = !!(req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role));
    return res.status(200).json(rows.filter(r => !(hideDrafts && examSchedRules.scheduleStatusOf(r) === 'draft')).map(r => ({
      id: r.id, name: r.name, examType: r.exam_type,
      // start_date/end_date are TEXT columns (see ensureSchema above), so MySQL
      // always hands them back as plain strings already — unlike the sessions/
      // attendance code elsewhere that reads real DATETIME columns and gets a
      // JS Date back. Calling .toISOString() unconditionally on a string blew
      // up with "r.start_date.toISOString is not a function" on every GET.
      // Handle both shapes defensively instead of assuming one.
      startDate: r.start_date ? (r.start_date instanceof Date ? r.start_date.toISOString().slice(0, 10) : String(r.start_date).slice(0, 10)) : '',
      endDate: r.end_date ? (r.end_date instanceof Date ? r.end_date.toISOString().slice(0, 10) : String(r.end_date).slice(0, 10)) : '',
      classSubjects: r.class_subjects || {},
      scheduleStatus: examSchedRules.scheduleStatusOf(r),
      schedulePublishedAt: r.schedule_published_at || '',
    })));
  }
  if (req.method === 'POST') {
    const e = req.body;
    if (!e.id || !e.name) return res.status(400).json({ error: 'Missing required fields.' });
    // A new exam starts as a draft unless the Admin/Principal creates it already published.
    const status = (e.scheduleStatus === 'published' && examSchedRules.mayChangeScheduleStatus(req.authUser && req.authUser.role)) ? 'published' : 'draft';
    const sigs = status === 'published' ? examSchedRules.scheduleSigMap(e.classSubjects) : null;
    await sql`
      INSERT INTO exam_defs (id, name, exam_type, start_date, end_date, class_subjects, schedule_status, schedule_published_at, schedule_sig)
      VALUES (${e.id}, ${e.name}, ${e.examType}, ${e.startDate || null}, ${e.endDate || null}, ${JSON.stringify(e.classSubjects || {})}::jsonb,
        ${status}, ${status === 'published' ? new Date().toISOString() : null}, ${sigs ? JSON.stringify(sigs) : null}::jsonb)
    `;
    return res.status(201).json({ ok: true });
  }
  if (req.method === 'PUT') {
    const e = req.body;
    if (!e.id) return res.status(400).json({ error: 'Missing id.' });
    const oldRows = await sql`SELECT * FROM exam_defs WHERE id = ${e.id}`;
    const old = oldRows[0];
    const oldStatus = old ? examSchedRules.scheduleStatusOf(old) : 'published';
    // Only the Admin/Principal can move a schedule between draft and published; anyone else's copy keeps the stored status.
    let status = oldStatus;
    if (e.scheduleStatus && examSchedRules.mayChangeScheduleStatus(req.authUser && req.authUser.role)) status = e.scheduleStatus === 'draft' ? 'draft' : 'published';
    const publishedNow = status === 'published' && oldStatus === 'draft';
    const publishedAt = publishedNow ? new Date().toISOString() : (old && old.schedule_published_at) || null;
    await sql`
      UPDATE exam_defs SET name = ${e.name}, exam_type = ${e.examType}, start_date = ${e.startDate || null},
        end_date = ${e.endDate || null}, class_subjects = ${JSON.stringify(e.classSubjects || {})}::jsonb,
        schedule_status = ${status}, schedule_published_at = ${publishedAt}
      WHERE id = ${e.id}
    `;
    if (status === 'published') {
      if (publishedNow) {
        await sql`UPDATE exam_defs SET schedule_sig = ${JSON.stringify(examSchedRules.scheduleSigMap(e.classSubjects))}::jsonb WHERE id = ${e.id}`;
        notifyExamSchedule(e, 'published').catch(err => console.error('exam schedule notification failed:', err));
      } else {
        let oldSig = old ? old.schedule_sig : null; if (typeof oldSig === 'string') { try { oldSig = JSON.parse(oldSig); } catch (_) { oldSig = null; } }
        if (!oldSig) {
          // Exam made before publishing existed: remember today's dates as "already announced", tell nobody.
          await sql`UPDATE exam_defs SET schedule_sig = ${JSON.stringify(examSchedRules.scheduleSigMap(e.classSubjects))}::jsonb WHERE id = ${e.id}`;
        } else if (examSchedRules.changedScheduleKeys(oldSig, examSchedRules.scheduleSigMap(e.classSubjects)).length) {
          scheduleExamUpdateAlert(e.id);
        }
      }
    }
    return res.status(200).json({ ok: true });
  }
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    await sql`DELETE FROM exam_defs WHERE id = ${id}`;
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

async function handleRoles(req, res) {
  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM custom_roles FORCE INDEX (idx_custom_roles_created_at) ORDER BY created_at ASC`;
    return res.status(200).json(rows.map(r => ({ id: r.id, name: r.name, permissions: r.permissions })));
  }
  if (req.method === 'POST') {
    const r = req.body;
    if (!r.id || !r.name) return res.status(400).json({ error: 'Missing required fields.' });
    await sql`INSERT INTO custom_roles (id, name, permissions) VALUES (${r.id}, ${r.name}, ${JSON.stringify(r.permissions || {})}::jsonb)`;
    return res.status(201).json({ ok: true });
  }
  if (req.method === 'PUT') {
    const r = req.body;
    if (!r.id) return res.status(400).json({ error: 'Missing id.' });
    await sql`UPDATE custom_roles SET name = ${r.name}, permissions = ${JSON.stringify(r.permissions || {})}::jsonb WHERE id = ${r.id}`;
    return res.status(200).json({ ok: true });
  }
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    await sql`DELETE FROM custom_roles WHERE id = ${id}`;
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

async function handleFeeStructure(req, res) {
  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM fee_structure`;
    const obj = {};
    rows.forEach(r => { obj[r.class_name] = { admission: Number(r.admission), fee: Number(r.fee), bus: Number(r.bus), stock: Number(r.stock) }; });
    return res.status(200).json(obj);
  }
  if (req.method === 'PUT') {
    const structure = req.body || {};
    for (const [className, rates] of Object.entries(structure)) {
      await sql`
        INSERT INTO fee_structure (class_name, admission, fee, bus, stock)
        VALUES (${className}, ${rates.admission || 0}, ${rates.fee || 0}, ${rates.bus || 0}, ${rates.stock || 0})
        ON DUPLICATE KEY UPDATE admission = ${rates.admission || 0}, fee = ${rates.fee || 0}, bus = ${rates.bus || 0}, stock = ${rates.stock || 0}
      `;
    }
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

async function handleSchoolInfo(req, res) {
  if (req.method === 'GET') {
    // Large (logo + photos). "no-cache" still makes the browser ask every time, but when nothing changed the
    // server answers 304 with no body, so the data is always current and the 450 KB is not sent again.
    res.setHeader('Cache-Control', 'no-cache');
    const rows = await sql`SELECT data FROM school_info WHERE id = 1`;
    if (rows.length === 0) return res.status(200).json({});
    const data = rows[0].data || {};
    // The leaders' photos are about 400 KB and are only used by the public website (no sign-in) and the
    // School Setup page. Signed-in people outside management never open that page, so they skip them.
    if (req.viewerRole && !MANAGEMENT_ROLES.includes(req.viewerRole) && 'leadership' in data) { const { leadership, ...rest } = data; return res.status(200).json(rest); }
    return res.status(200).json(data);
  }
  if (req.method === 'PUT') {
    const info = req.body || {};
    // A copy read without the leaders must never wipe them: only an explicit leadership list changes it.
    if (!('leadership' in info)) {
      const cur = await sql`SELECT data FROM school_info WHERE id = 1`;
      if (cur.length && cur[0].data && 'leadership' in cur[0].data) info.leadership = cur[0].data.leadership;
    }
    await sql`
      INSERT INTO school_info (id, data) VALUES (1, ${JSON.stringify(info)}::jsonb)
      ON DUPLICATE KEY UPDATE data = ${JSON.stringify(info)}::jsonb
    `;
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

async function handleAttendanceSettings(req, res) {
  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM attendance_settings WHERE id = 1`;
    if (rows.length === 0) return res.status(200).json({});
    const r0 = rows[0];
    // single_set = 0 means the period was never configured: the client falls back to its default (15 Mar to 31 May).
    const out = { threshold: Number(r0.threshold), workingDays: r0.working_days };
    if (r0.single_set) { out.singleFrom = r0.single_from || ''; out.singleTo = r0.single_to || ''; }
    out.sessionMode = ['single', 'double'].includes(r0.session_mode) ? r0.session_mode : 'auto';
    return res.status(200).json(out);
  }
  if (req.method === 'PUT') {
    /* The attendance rules (threshold, working days, session mode) are school-wide: only Admin / Principal, or a role the Admin
       has deliberately given "Attendance Settings" in Roles & Permissions. Hiding the tab is not enough, so the server checks too. */
    if (!(await subPagePerm(req, 'attendance_settings', 'edit', req.authUser && req.authUser.role === 'Principal'))) {
      return res.status(403).json({ error: "Only the Admin or Principal can change the attendance settings." });
    }
    const s = req.body || {};
    const mdOk = v => (typeof v === 'string' && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) ? v : null;
    const sf = mdOk(s.singleFrom), st = mdOk(s.singleTo);
    const sset = (s.singleFrom !== undefined || s.singleTo !== undefined) ? 1 : 0;
    const smode = ['single', 'double'].includes(s.sessionMode) ? s.sessionMode : null;
    await sql`
      INSERT INTO attendance_settings (id, threshold, working_days, single_from, single_to, single_set, session_mode)
      VALUES (1, ${s.threshold || 75}, ${JSON.stringify(s.workingDays || [1,2,3,4,5,6])}::jsonb, ${sf}, ${st}, ${sset}, ${smode})
      ON DUPLICATE KEY UPDATE threshold = ${s.threshold || 75}, working_days = ${JSON.stringify(s.workingDays || [1,2,3,4,5,6])}::jsonb,
        single_from = ${sf}, single_to = ${st}, single_set = ${sset}, session_mode = ${smode}
    `;
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// ---------- Online fee payment (Razorpay) ----------
// Two-step flow, standard for Razorpay: the browser asks us to open an "order"
// for a specific amount, Razorpay's own checkout popup collects the
// card/UPI/netbanking details directly (this server — and the rest of this
// codebase — never sees a card number or bank detail), and finally the
// browser reports back that it succeeded, which we verify ourselves against
// the signature Razorpay signs before trusting it and recording a payment.
// Reads RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET from Render's environment —
// set those in Render → this service → Environment once you have a Razorpay
// account; until then these routes reply 501 and the "Pay Online" button
// tells the parent to pay at the office instead.
// DEMO_MODE=true: a showcase install with sample data. Nothing leaves the server —
// no WhatsApp, no push notifications, no online payments.
const DEMO_MODE = process.env.DEMO_MODE === 'true';
// TEST_MODE=true: a private test copy (the preview) running on its OWN database. Nothing leaves the server
// (no WhatsApp, push or online payments) and an orange "TEST COPY" ribbon is shown, so it can never be mistaken for the live school.
const TEST_MODE = process.env.TEST_MODE === 'true';
function razorpayConfigured() {
  if (DEMO_MODE || TEST_MODE) return false;
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}
// ---- Online payments: how it is kept safe ----
//  * The amount, student and fee line are fixed on the SERVER when the order is opened (never taken from the
//    browser later), and a parent/student login can only open an order for its own linked student.
//  * After the payment, Razorpay itself is asked: was this payment captured, for this order, for exactly this
//    amount? The browser's say-so (even with a valid signature) is not enough on its own.
//  * Recording is once-only per order, so a repeated confirmation, a double click, the webhook and the
//    background check can all arrive and still produce exactly ONE receipt.
//  * The receipt gets the school's own number from the normal receipt series.
//  * A payment whose confirmation never reached us (page closed, network lost) is found by a background check
//    every few minutes, and by Razorpay's webhook when the school has set one up.
const RAZORPAY_API = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com';
const SCHOOL_TZ = process.env.SCHOOL_TZ || 'Asia/Kolkata';
const ONLINE_PAY_MAX = 1000000; // ₹10 lakh in one payment is far beyond any school fee; blocks typos and abuse
let _onlinePayTable = null;
function ensureOnlinePaymentsTable() {
  if (!_onlinePayTable) {
    _onlinePayTable = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS online_payments (
        order_id VARCHAR(64) PRIMARY KEY, student_id VARCHAR(191), user_id VARCHAR(191), user_name TEXT,
        amount DECIMAL(14,2) NOT NULL, category VARCHAR(64), extra_fee_id VARCHAR(191), extra_fee_name TEXT, label TEXT,
        class_at_payment TEXT, status VARCHAR(16) NOT NULL DEFAULT 'created', razorpay_payment_id VARCHAR(64),
        receipt_no VARCHAR(64), payment_row_id VARCHAR(191), extra_applied TINYINT NOT NULL DEFAULT 0, note TEXT,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, paid_at DATETIME NULL
      )`;
      await createIndexIfMissing('idx_online_payments_status', 'online_payments', 'status');
    })().catch(e => { _onlinePayTable = null; throw e; });
  }
  return _onlinePayTable;
}
async function rzApi(method, apiPath, body) {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const r = await fetch(RAZORPAY_API + apiPath, {
    method, headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await r.json(); } catch (_) { /* not JSON */ }
  return { ok: r.ok, status: r.status, data };
}
function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8'), y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
async function receiptPrefixServer() {
  let code = 'REHS';
  try {
    const r = await sql`SELECT data FROM school_info WHERE id = 1`;
    let d = r.length ? r[0].data : null; if (typeof d === 'string') d = JSON.parse(d);
    if (d && d.receiptCode) code = String(d.receiptCode);
  } catch (_) { /* keep default */ }
  code = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (code.length < 2) code = 'REHS';
  return code + '-' + String(new Date().getFullYear()).slice(2) + '-';
}
async function receiptStartServer() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'receipt-settings'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v);
    return Math.max(1, parseInt(v && v.startNumber, 10) || 1);
  } catch (_) { return 1; }
}
const todayInSchoolTz = () => new Date().toLocaleDateString('en-CA', { timeZone: SCHOOL_TZ });

app.post('/api/payments/create-order', async (req, res) => {
  try {
    if (!razorpayConfigured()) {
      return res.status(501).json({ error: 'Online payments are not set up yet. Ask your Admin to add a Razorpay account.' });
    }
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Online payment is for Student / Parent logins. Staff record payments at the office.' });
    }
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(400).json({ error: 'No student is linked to this login.' });
    const b = req.body || {};
    const amount = Math.round(Number(b.amount) * 100) / 100;
    if (!amount || amount <= 0 || amount > ONLINE_PAY_MAX) return res.status(400).json({ error: 'Invalid amount.' });
    const type = b.type === 'extra' ? 'extra' : 'fee';
    const key = String(b.key || '');
    let category = 'fee', extraId = null, extraName = null;
    if (type === 'extra') {
      const rows = await sql`SELECT * FROM student_extra_fees WHERE id = ${key} AND student_id = ${student.id}`;
      if (!rows.length) return res.status(400).json({ error: 'That fee was not found for this student.' });
      const owed = (Number(rows[0].amount) || 0) - (Number(rows[0].paid_amount) || 0);
      if (amount > owed + 0.005) return res.status(400).json({ error: 'That is more than is due for this fee. Refresh the page and try again.' });
      category = 'extra'; extraId = rows[0].id; extraName = rows[0].name;
    } else {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(key)) return res.status(400).json({ error: 'Invalid fee type.' });
      category = key;
    }
    await ensureOnlinePaymentsTable();
    // Several unfinished orders for the same line are harmless, but stop a flood from one login.
    const open = await sql`SELECT COUNT(*) AS c FROM online_payments WHERE user_id = ${req.authUser.id} AND status = 'created' AND created_at > (NOW() - INTERVAL 1 HOUR)`;
    if (Number(open[0] && open[0].c) >= 20) return res.status(429).json({ error: 'Too many unfinished payments. Please wait a few minutes.' });
    const rz = await rzApi('POST', '/v1/orders', {
      amount: Math.round(amount * 100), currency: 'INR', receipt: 'fee_' + Date.now(),
      notes: { student_id: String(student.id), category, ...(extraId ? { extra_fee_id: String(extraId) } : {}) },
    });
    if (!rz.ok || !rz.data || !rz.data.id) {
      console.error('razorpay create-order failed:', rz.data);
      return res.status(502).json({ error: (rz.data && rz.data.error && rz.data.error.description) || 'Could not start the payment.' });
    }
    const order = rz.data;
    await sql`INSERT INTO online_payments (order_id, student_id, user_id, user_name, amount, category, extra_fee_id, extra_fee_name, label, class_at_payment, status)
      VALUES (${order.id}, ${student.id}, ${req.authUser.id}, ${req.authUser.name || ''}, ${amount}, ${category}, ${extraId}, ${extraName}, ${String(b.label || '').slice(0, 200)}, ${student.class_name || ''}, 'created')`;
    return res.status(200).json({ orderId: order.id, amount: order.amount, currency: order.currency, keyId: process.env.RAZORPAY_KEY_ID });
  } catch (err) {
    console.error('razorpay create-order error:', err);
    return res.status(500).json({ error: 'Could not start the payment. Please try again.' });
  }
});

// Confirms with Razorpay and records the payment — exactly once per order. Safe to call any number of times.
async function finalizeOnlinePayment(orderId, paymentId) {
  await ensureOnlinePaymentsTable();
  const result = await withKeyLock('onlinepay:' + orderId, async () => {
    const rows = await sql`SELECT * FROM online_payments WHERE order_id = ${orderId}`;
    if (!rows.length) return { code: 404, error: 'Unknown payment order.' };
    const row = rows[0];
    if (row.status === 'paid') return { ok: true, already: true, row };
    const pr = await rzApi('GET', '/v1/payments/' + encodeURIComponent(paymentId));
    if (!pr.ok || !pr.data) return { code: 502, error: 'Could not confirm the payment with Razorpay yet.' };
    const p = pr.data;
    if (p.order_id !== orderId) return { code: 400, error: 'This payment belongs to a different order.' };
    if (Math.round(Number(row.amount) * 100) !== Number(p.amount) || (p.currency && p.currency !== 'INR')) {
      console.error('online payment amount mismatch', orderId, p.amount, row.amount);
      return { code: 400, error: 'The paid amount does not match the order. The office has been alerted.' };
    }
    let status = p.status;
    if (status === 'authorized') {
      const cap = await rzApi('POST', '/v1/payments/' + encodeURIComponent(paymentId) + '/capture', { amount: Number(p.amount), currency: 'INR' });
      status = cap.ok && cap.data ? cap.data.status : status;
    }
    if (status !== 'captured') {
      if (status === 'failed') await sql`UPDATE online_payments SET status = 'failed', razorpay_payment_id = ${paymentId} WHERE order_id = ${orderId}`;
      return { code: 402, error: 'The payment was not completed.' };
    }
    const prefix = await receiptPrefixServer();
    const [receiptNo] = await issueReceiptNumbers({ prefix, count: 1, start: await receiptStartServer(), draftKey: ('ol_' + orderId).slice(0, 40), by: row.user_name || 'Online payment', role: 'Parent' });
    const payRowId = 'pay_online_' + orderId;
    const exists = await sql`SELECT id FROM payments WHERE id = ${payRowId}`;
    if (!exists.length) {
      await sql`
        INSERT INTO payments (id, receipt_no, student_id, student_name, category, mode, amount, discount, instalment, date, note, class_at_payment, extra_fee_name, extra_fee_id)
        VALUES (${payRowId}, ${receiptNo}, ${row.student_id}, ${await studentFullName(row.student_id)}, ${row.category || 'fee'}, 'Online',
          ${row.amount}, 0, '', ${todayInSchoolTz()}, ${'Paid online via Razorpay — ' + paymentId},
          ${row.class_at_payment || ''}, ${row.extra_fee_name || null}, ${row.extra_fee_id || null})`;
    }
    if (row.extra_fee_id && !Number(row.extra_applied)) {
      await sql`UPDATE online_payments SET extra_applied = 1 WHERE order_id = ${orderId}`;
      // `paid` is set BEFORE `paid_amount` on purpose: MySQL applies the assignments left to right.
      await sql`UPDATE student_extra_fees SET paid = (COALESCE(paid_amount, 0) + ${row.amount} >= amount AND amount > 0),
        paid_amount = COALESCE(paid_amount, 0) + ${row.amount} WHERE id = ${row.extra_fee_id}`;
    }
    await sql`UPDATE online_payments SET status = 'paid', razorpay_payment_id = ${paymentId}, receipt_no = ${receiptNo}, payment_row_id = ${payRowId}, paid_at = NOW() WHERE order_id = ${orderId}`;
    const fresh = await sql`SELECT * FROM online_payments WHERE order_id = ${orderId}`;
    return { ok: true, row: fresh[0], justRecorded: true };
  });
  if (result.justRecorded) {
    notifyFeePayment({ studentId: result.row.student_id, amount: result.row.amount, category: result.row.category, mode: 'Online', receiptNo: result.row.receipt_no })
      .catch(err => console.error('fee payment notification failed:', err));
  }
  return result;
}
async function studentFullName(studentId) {
  const r = await sql`SELECT first_name, last_name FROM students WHERE id = ${studentId}`;
  return r.length ? `${r[0].last_name || ''} ${r[0].first_name || ''}`.trim() : '';
}
app.post('/api/payments/verify', async (req, res) => {
  try {
    if (!razorpayConfigured()) return res.status(501).json({ error: 'Online payments are not set up yet.' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return res.status(400).json({ error: 'Missing payment details.' });
    await ensureOnlinePaymentsTable();
    const rows = await sql`SELECT * FROM online_payments WHERE order_id = ${String(razorpay_order_id)}`;
    if (!rows.length) return res.status(404).json({ error: 'Unknown payment order.' });
    if (!req.authUser || (PARENT_LOGIN_ROLES.includes(req.authUser.role) && rows[0].user_id !== req.authUser.id)) {
      return res.status(403).json({ error: 'This payment was started by a different login.' });
    }
    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
    if (!safeEqualHex(expected, razorpay_signature)) {
      return res.status(400).json({ error: 'Payment verification failed — this does not look like a genuine Razorpay confirmation.' });
    }
    const r = await finalizeOnlinePayment(String(razorpay_order_id), String(razorpay_payment_id));
    if (!r.ok) return res.status(r.code || 500).json({ error: r.error });
    return res.status(200).json({ ok: true, paymentId: r.row.payment_row_id, receiptNo: r.row.receipt_no, amount: Number(r.row.amount), already: !!r.already });
  } catch (err) {
    console.error('razorpay verify error:', err);
    return res.status(500).json({ error: 'Payment succeeded but we could not record it yet — it will appear automatically within a few minutes. If not, contact the school office with your payment ID.' });
  }
});
// Razorpay webhook (optional extra safety net): set RAZORPAY_WEBHOOK_SECRET and add
// https://<your-site>/api/payments/webhook in Razorpay Dashboard > Webhooks (events: payment.captured, order.paid).
app.post('/api/payments/webhook', async (req, res) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !razorpayConfigured()) return res.status(501).json({ error: 'Webhook not set up.' });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
    const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    if (!safeEqualHex(expected, req.get('x-razorpay-signature'))) return res.status(400).json({ error: 'Bad signature.' });
    const ev = JSON.parse(raw.toString('utf8'));
    const pay = ev && ev.payload && ev.payload.payment && ev.payload.payment.entity;
    if (pay && pay.id && pay.order_id && (ev.event === 'payment.captured' || ev.event === 'order.paid' || ev.event === 'payment.authorized')) {
      await finalizeOnlinePayment(String(pay.order_id), String(pay.id)).catch(e => console.error('webhook finalize failed:', e.message));
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('razorpay webhook error:', err);
    return res.status(200).json({ ok: true }); // never make Razorpay retry for our own bug; the background check will catch it
  }
});
// Background check: orders still "created" after a couple of minutes — if Razorpay says one was paid, record it.
let lastSweep = null; // { at, checked, recovered, error } — shown on the Admin payment status card
async function sweepOnlinePayments() {
  if (!razorpayConfigured()) return { checked: 0, recovered: 0 };
  await ensureOnlinePaymentsTable();
  const open = await sql`SELECT order_id FROM online_payments WHERE status = 'created' AND created_at < (NOW() - INTERVAL 2 MINUTE) AND created_at > (NOW() - INTERVAL 3 DAY) ORDER BY created_at LIMIT 50`;
  let recovered = 0, sweepError = null;
  for (const o of open) {
    try {
      const r = await rzApi('GET', '/v1/orders/' + encodeURIComponent(o.order_id) + '/payments');
      const items = (r.ok && r.data && Array.isArray(r.data.items)) ? r.data.items : [];
      const good = items.find(i => i.status === 'captured' || i.status === 'authorized');
      if (good) { const f = await finalizeOnlinePayment(o.order_id, good.id); if (f.ok && f.justRecorded) recovered++; }
    } catch (e) { console.error('online payment sweep failed for', o.order_id, e.message); sweepError = 'Could not reach Razorpay for an open order.'; }
  }
  lastSweep = { at: new Date().toISOString(), checked: open.length, recovered, error: sweepError };
  return { checked: open.length, recovered };
}
setInterval(() => { sweepOnlinePayments().catch(e => console.error('sweepOnlinePayments:', e.message)); }, 5 * 60 * 1000);
// Office view: recent online payments, including any that were started but not completed.
app.get('/api/payments/online-orders', async (req, res) => {
  try {
    if (!req.authUser || !['Admin', 'Principal', 'Accountant'].includes(req.authUser.role)) return res.status(403).json({ error: 'Not allowed.' });
    await ensureOnlinePaymentsTable();
    const rows = await sql`SELECT o.order_id, o.status, o.amount, o.label, o.receipt_no, o.razorpay_payment_id, o.created_at, o.paid_at, s.first_name, s.last_name, s.admission_no
      FROM online_payments o LEFT JOIN students s ON s.id = o.student_id ORDER BY o.created_at DESC LIMIT 100`;
    return res.status(200).json({ enabled: razorpayConfigured(), orders: rows });
  } catch (err) { console.error('online-orders error:', err); return res.status(500).json({ error: 'Could not load online payments.' }); }
});
app.post('/api/payments/check-now', async (req, res) => {
  try {
    if (!req.authUser || !['Admin', 'Principal', 'Accountant'].includes(req.authUser.role)) return res.status(403).json({ error: 'Not allowed.' });
    return res.status(200).json(await sweepOnlinePayments());
  } catch (err) { console.error('check-now error:', err); return res.status(500).json({ error: 'Could not check with Razorpay.' }); }
});


// Admin payment-status card: is online payment set up, in which mode, and is anything stuck? Never returns a secret.
function maskRzKey(k) {
  const m = /^(rzp_(?:live|test)_)(.+)$/.exec(k || '');
  if (m) return m[1] + '••••' + m[2].slice(-4);
  return k ? String(k).slice(0, 3) + '••••' : '';
}
app.get('/api/payments/health', async (req, res) => {
  try {
    if (!req.authUser || !['Admin', 'Principal'].includes(req.authUser.role)) return res.status(403).json({ error: 'Not allowed.' });
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const out = {
      demo: DEMO_MODE,
      configured: razorpayConfigured(),
      keyIdSet: !!keyId, keySecretSet: !!process.env.RAZORPAY_KEY_SECRET,
      mode: /^rzp_live_/.test(keyId) ? 'live' : /^rzp_test_/.test(keyId) ? 'test' : (keyId ? 'unknown' : ''),
      keyMasked: maskRzKey(keyId),
      webhookSecretSet: !!process.env.RAZORPAY_WEBHOOK_SECRET,
      webhookUrl: (isHttpsRequest(req) ? 'https' : 'http') + '://' + (req.headers['x-forwarded-host'] || req.headers.host || '') + '/api/payments/webhook',
      lastSweep,
    };
    if (out.configured) {
      await ensureOnlinePaymentsTable();
      const one = async (q) => (q && q[0]) || {};
      const paid1 = await one(await sql`SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM online_payments WHERE status = 'paid' AND paid_at > (NOW() - INTERVAL 1 DAY)`);
      const paid30 = await one(await sql`SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS s FROM online_payments WHERE status = 'paid' AND paid_at > (NOW() - INTERVAL 30 DAY)`);
      const stuck = await one(await sql`SELECT COUNT(*) AS c FROM online_payments WHERE status = 'created' AND created_at < (NOW() - INTERVAL 15 MINUTE) AND created_at > (NOW() - INTERVAL 3 DAY)`);
      const failed = await one(await sql`SELECT COUNT(*) AS c FROM online_payments WHERE status = 'failed' AND created_at > (NOW() - INTERVAL 7 DAY)`);
      const last = await one(await sql`SELECT MAX(paid_at) AS t FROM online_payments WHERE status = 'paid'`);
      out.stats = { paidDayCount: Number(paid1.c || 0), paidDayAmount: Number(paid1.s || 0), paid30Count: Number(paid30.c || 0), paid30Amount: Number(paid30.s || 0),
        stuck: Number(stuck.c || 0), failed7: Number(failed.c || 0), lastPaidAt: last.t || null };
    }
    return res.status(200).json(out);
  } catch (err) { console.error('payments health error:', err); return res.status(500).json({ error: 'Could not load the payment status.' }); }
});
// ---------- School look: one skin + one pattern, chosen by the Admin for everyone ----------
const UI_SKINS = ['classic', 'slate', 'ivory', 'midnight', 'campus', 'royal', 'saffron', 'ocean', 'rose', 'contrast'];
const UI_PATTERNS = ['none', 'dots', 'graph', 'diagonals', 'mesh', 'ripples', 'zigzag', 'lattice'];
async function readUiTheme() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'ui-theme'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v);
    return { skin: UI_SKINS.includes(v && v.skin) ? v.skin : 'classic', pattern: UI_PATTERNS.includes(v && v.pattern) ? v.pattern : 'none' };
  } catch (e) { return { skin: 'classic', pattern: 'none' }; }
}
app.get('/api/ui-theme', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.status(200).json(await readUiTheme());
});
app.put('/api/ui-theme', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin can change the school look.' });
    const b = req.body || {};
    if (!UI_SKINS.includes(b.skin) || !UI_PATTERNS.includes(b.pattern)) return res.status(400).json({ error: 'Unknown skin or pattern.' });
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('ui-theme', ${JSON.stringify({ skin: b.skin, pattern: b.pattern })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    auditNote(req.authUser.name, req.authUser.role, 'SETTING', 'ui-theme', null, 'school look set to ' + b.skin + ' + ' + b.pattern, clientIp(req));
    return res.status(200).json({ ok: true, skin: b.skin, pattern: b.pattern });
  } catch (err) { console.error('ui-theme error:', err); return res.status(500).json({ error: 'Could not save.' }); }
});
app.post('/api/payments/switch', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin can change this.' });
    const on = !!(req.body && req.body.enabled);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('online-payments-switch', ${JSON.stringify({ enabled: on })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    _payOn.value = on; _payOn.loadedAt = Date.now();
    auditNote(req.authUser.name, req.authUser.role, 'SETTING', 'online-payments-switch', null, on ? 'parents can pay online' : 'online payment for parents switched off', clientIp(req));
    return res.status(200).json({ ok: true, enabled: on });
  } catch (err) { console.error('payments switch error:', err); return res.status(500).json({ error: 'Could not save.' }); }
});
// Asks Razorpay one harmless read-only question to prove the saved keys are accepted. Admin only; nothing is changed.
app.post('/api/payments/test-connection', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can test the connection.' });
    if (!razorpayConfigured()) return res.status(200).json({ ok: false, message: DEMO_MODE ? 'Online payments are switched off in the demo.' : 'No Razorpay keys are set on the server yet.' });
    const r = await rzApi('GET', '/v1/payments?count=1');
    if (r.ok) return res.status(200).json({ ok: true, message: 'Razorpay accepted the keys.' });
    if (r.status === 401) return res.status(200).json({ ok: false, message: 'Razorpay rejected the keys. Check the Key ID and Key Secret on the server.' });
    return res.status(200).json({ ok: false, message: 'Razorpay answered with an error (code ' + r.status + '). Try again in a minute.' });
  } catch (err) {
    console.error('payments test-connection error:', err.message);
    return res.status(200).json({ ok: false, message: 'Could not reach Razorpay from the server. Check the internet connection and try again.' });
  }
});

// Whether this school has online fee payment turned on at all — the deploy-
// time choice this template is built around. A school that doesn't want to
// offer it (or hasn't signed up for Razorpay yet) is simply never given
// RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET when this service is set up; every
// other route above already refuses to work without them, but until now the
// Student/Parent "Pay Online" button still showed up and only failed once
// clicked. The Fees tab calls this first so it can hide the button entirely
// for a school that hasn't integrated the feature, instead of offering a
// dead end. Deliberately just a boolean — never leaks which keys are set.
app.get('/api/payments/status', (req, res) => {
  return res.status(200).json({ enabled: razorpayConfigured() });
});

// ---------- Notifications: Web Push (on by default) + WhatsApp (opt-in per school) ----------
// Web Push needs no third-party account — just a VAPID key pair this
// school generates once (see INSTALL notes) and sets as VAPID_PUBLIC_KEY /
// VAPID_PRIVATE_KEY / VAPID_SUBJECT on Render → Environment, same pattern
// as Razorpay above. Until those are set, webPushConfigured() is false and
// every notify* function below silently no-ops on the push side — nothing
// breaks, parents just don't get a browser/PWA notification yet.
function webPushConfigured() {
  if (DEMO_MODE || TEST_MODE) return false;
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}
if (webPushConfigured()) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}
// WhatsApp is a separate, explicitly opt-in integration — real money and a
// real Meta Business + WhatsApp Business Account per school, unlike Web
// Push. Until WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN are set on
// Render, whatsappConfigured() is false and this school just keeps using
// the existing manual "click to open WhatsApp" flow (Notify Parents /
// Notify Below Threshold) — nothing here replaces that, it only adds an
// automatic send on top once a school actually wants it. Message
// *content* still has to be a template pre-approved in Meta Business
// Manager (Meta requires that for any business-initiated message outside
// a 24-hour customer reply window) — the env vars below let a school point
// at whatever name they got approved, without a code change.
function whatsappConfigured() {
  if (DEMO_MODE || TEST_MODE) return false;
  return !!(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN);
}
const WHATSAPP_DEFAULT_TEMPLATES = {
  FEE_PAYMENT: 'fee_payment_confirmation',
  FEE_DUE_BEFORE: 'fee_due_reminder',
  FEE_DUE_AFTER: 'fee_overdue_reminder',
  MARKS_PUBLISHED: 'marks_published',
  ATTENDANCE_ALERT: 'attendance_alert',
};
async function sendWhatsAppTemplate(toPhoneDigits, templateKind, params) {
  if (!whatsappConfigured() || !toPhoneDigits) return;
  // Meta wants the recipient in international format with no leading "+"
  // or punctuation. A 10-digit number as stored by this app is assumed
  // Indian and gets "91" prepended; anything else is trusted as already
  // including its country code.
  const to = toPhoneDigits.length === 10 ? '91' + toPhoneDigits : toPhoneDigits;
  const templateName = process.env['WHATSAPP_TEMPLATE_' + templateKind] || WHATSAPP_DEFAULT_TEMPLATES[templateKind];
  if (!templateName) return;
  try {
    const resp = await fetch(`https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}` },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: templateName,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
          components: [{ type: 'body', parameters: params.map(p => ({ type: 'text', text: String(p) })) }],
        },
      }),
    });
    if (!resp.ok) console.error('WhatsApp send failed:', resp.status, await resp.text());
  } catch (err) {
    console.error('WhatsApp send error:', err);
  }
}
function fmtMoneyServer(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN');
}
// A Parent AND a Student login can both be linked to the same child — push
// every subscription belonging to every login linked to this student, not
// just one.
async function getStudentContactUserIds(studentId) {
  const rows = await sql`SELECT id FROM users WHERE linked_student_id = ${studentId}`;
  const out = new Set(rows.map(r => r.id));
  (await familyUserIdsFor([studentId])).forEach(id => out.add(id));
  return Array.from(out);
}
// ---- Sibling families: ONE parent login can cover several children. users.linked_student_id is always the child currently
// shown (so every existing screen keeps working unchanged); users.sibling_ids lists ALL the family's children (JSON array). ----
function parseSibs(v) { if (!v) return []; try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : []; } catch (_) { return []; } }
async function familyUserIdsFor(studentIds) {
  const want = new Set(studentIds.map(String)); if (!want.size) return [];
  const rows = await sql`SELECT id, sibling_ids FROM users WHERE sibling_ids IS NOT NULL AND sibling_ids <> '' AND deleted_at IS NULL`;
  return rows.filter(r => parseSibs(r.sibling_ids).some(x => want.has(x))).map(r => r.id);
}
let sibEnabledCache = { v: true, at: 0 };
async function siblingsEnabled() {
  if (Date.now() - sibEnabledCache.at < 5000) return sibEnabledCache.v;
  let v = true;
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'sibling-links-enabled'`; if (r.length) { let x = r[0].value; if (typeof x === 'string') { try { x = JSON.parse(x); } catch (_) {} } v = !(x === false || x === 'false' || (x && x.enabled === false)); } } catch (_) {}
  sibEnabledCache = { v, at: Date.now() }; return v;
}
async function childrenOfUser(userRow) {
  const ids = parseSibs(userRow && userRow.sibling_ids);
  if (ids.length < 2 || !(await siblingsEnabled())) return [];
  const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await sql.query(`SELECT id, first_name, last_name, class_name, section FROM students WHERE id IN (${ph}) AND deleted_at IS NULL`, ids);
  const by = new Map(rows.map(r => [r.id, r]));
  return ids.filter(id => by.has(id)).map(id => { const r = by.get(id); return { id, name: ((r.last_name || '') + ' ' + (r.first_name || '')).trim(), className: r.class_name, section: r.section }; });
}
// Every Student/Parent login for every active student in a class (optionally
// narrowed to one section) — used to notify a whole class about something
// that isn't tied to one student, like homework being assigned or an exam
// schedule being published. Goes through students → linked_student_id
// rather than a direct join, same indirection getStudentContactUserIds uses,
// since more than one login can be linked to the same child.
async function getClassSectionContactUserIds(className, section) {
  const studentRows = section
    ? await sql`SELECT id FROM students WHERE class_name = ${className} AND section = ${section} AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`
    : await sql`SELECT id FROM students WHERE class_name = ${className} AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`;
  if (!studentRows.length) return [];
  const ids = studentRows.map(r => r.id);
  const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
  const userRows = await sql.query(`SELECT id FROM users WHERE linked_student_id IN (${placeholders})`, ids);
  const outIds = new Set(userRows.map(r => r.id));
  (await familyUserIdsFor(ids)).forEach(id => outIds.add(id));
  return Array.from(outIds);
}
function getStudentParentPhone(student) {
  const extra = student.extra || {};
  const raw = extra.fatherPhone || extra.motherPhone || extra.guardianPhone || '';
  return String(raw).replace(/\D/g, '');
}
// Writes the in-app notification row every notify* call ends up creating —
// this is the one thing that ALWAYS happens, whether or not Web Push is
// configured for this school, so the bell in the app is never silently
// empty just because VAPID keys were never set. payload.tag doubles as the
// bell's category (fee_due, exam_schedule, circular, homework, attendance,
// leave_decision, approval, ...) since every call site already sets a tag
// for Web Push's own dedup purposes.
async function recordNotification(userId, payload) {
  if (!userId || !payload) return;
  try {
    await sql`
      INSERT INTO user_notifications (user_id, type, title, body, url)
      VALUES (${userId}, ${payload.tag || 'general'}, ${payload.title || ''}, ${payload.body || ''}, ${payload.url || '/'})
    `;
  } catch (err) {
    console.error('recordNotification failed for user', userId, err);
  }
}
async function sendPushToUser(userId, payload) {
  await recordNotification(userId, payload);
  if (!webPushConfigured()) return;
  const subs = await sql`SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ${userId}`;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload)
      );
    } catch (err) {
      // 404/410 means the browser itself dropped this subscription (e.g.
      // the PWA was uninstalled) — Web Push's own way of telling us to stop
      // trying it, so clean it up instead of failing the same way forever.
      if (err.statusCode === 404 || err.statusCode === 410) {
        await sql`DELETE FROM push_subscriptions WHERE id = ${sub.id}`.catch(() => {});
      } else {
        console.error('push send failed for subscription', sub.id, err.statusCode || err.message);
      }
    }
  }
}
async function sendPushToStudent(studentId, payload) {
  const userIds = await getStudentContactUserIds(studentId);
  for (const userId of new Set(userIds)) await sendPushToUser(userId, payload); // one alert per login, even if a login is linked twice
}
// Alerts every login of the given role(s) — used for approval workflows,
// where "who should be notified" is "whoever can act on this", not one
// specific student/parent. Admin/Principal today; a school that delegates
// approval to another role later just needs its name added at the call
// site, not a new function.
async function notifyUsersByRole(roles, payload) {
  const rows = await sql`SELECT id FROM users WHERE role IN (${roles})`;
  for (const row of rows) await sendPushToUser(row.id, payload);
}

// ---------- "Don't miss anything" alerts for the office ----------
// A new website enquiry or alumni story alerts Admin + Principal at once (app bell + phone alert). Nothing here ever blocks or
// fails the visitor's submission: the alert is fire-and-forget. A daily summary at 9 am lists whatever is still waiting.
function alertOffice(payload) {
  notifyUsersByRole(['Admin', 'Principal'], payload).catch(e => console.error('office alert failed:', e && e.message));
}
async function readKvList(key) {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
    let v = r.length ? r[0].value : []; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = []; } }
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}
async function attentionCounts() {
  const out = { enquiriesNew: 0, enquiriesOld: 0, alumni: 0, upi: 0, approvals: 0, followUps: 0, unreadInputs: 0, heldMessages: 0, oldestEnquiryDays: 0 };
  try {
    const q = await sql`SELECT created_at FROM admission_inquiries WHERE status IS NULL OR status = '' OR status = 'New'`;
    const now = Date.now();
    q.forEach(r => { const age = now - new Date(r.created_at).getTime(); out.enquiriesNew++; if (age > 86400000) out.enquiriesOld++; out.oldestEnquiryDays = Math.max(out.oldestEnquiryDays, Math.floor(age / 86400000)); });
  } catch (e) {}
  out.alumni = (await readKvList('alumni-submissions')).length;
  try { const u = await sql`SELECT COUNT(*) AS c FROM upi_claims WHERE status = 'submitted'`; out.upi = Number(u[0] && u[0].c) || 0; } catch (e) {}
  out.approvals = (await readKvList('pending-approvals')).filter(x => x && x.status === 'Pending').length;
  try { await deskEnsureTable(); const f = await sql`SELECT COUNT(*) AS c FROM parent_desk_notes WHERE status = 'open' AND follow_up IS NOT NULL AND follow_up <= ${todayInSchoolTz()}`; out.followUps = Number(f[0] && f[0].c) || 0; } catch (e) {}
  // inputs sent to a teacher that nobody has opened for 3 days
  try { await inputEnsureTable(); const cut = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 19).replace('T', ' '); const u = await sql`SELECT COUNT(*) AS c FROM teacher_inputs WHERE status = 'sent' AND created_at < ${cut}`; out.unreadInputs = Number(u[0] && u[0].c) || 0; } catch (e) {}
  try { await heldEnsureTable(); const hm = await sql`SELECT COUNT(*) AS c FROM held_messages WHERE status = 'pending'`; out.heldMessages = Number(hm[0] && hm[0].c) || 0; } catch (e) {}
  out.total = out.enquiriesNew + out.alumni + out.upi + out.approvals + out.followUps + out.unreadInputs + out.heldMessages;
  return out;
}
app.get('/api/attention', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!['Admin', 'Principal'].includes(req.authUser.role)) return res.status(200).json({ total: 0 });
    return res.status(200).json(await attentionCounts());
  } catch (err) { console.error('attention error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
function attentionSummaryLine(c) {
  const bits = [];
  if (c.enquiriesNew) bits.push(`${c.enquiriesNew} new enquir${c.enquiriesNew === 1 ? 'y' : 'ies'}${c.enquiriesOld ? ' (' + c.enquiriesOld + ' waiting over a day)' : ''}`);
  if (c.alumni) bits.push(`${c.alumni} alumni stor${c.alumni === 1 ? 'y' : 'ies'} to review`);
  if (c.upi) bits.push(`${c.upi} UPI payment${c.upi === 1 ? '' : 's'} to verify`);
  if (c.followUps) bits.push(`${c.followUps} parent follow-up${c.followUps === 1 ? '' : 's'} due`);
  if (c.unreadInputs) bits.push(`${c.unreadInputs} teacher input${c.unreadInputs === 1 ? '' : 's'} unread for 3 days`);
  if (c.heldMessages) bits.push(`${c.heldMessages} message${c.heldMessages === 1 ? '' : 's'} waiting for approval`);
  if (c.approvals) bits.push(`${c.approvals} approval${c.approvals === 1 ? '' : 's'} pending`);
  return bits.join(' · ');
}
let lastAttentionDigestDate = '';
async function attentionDigestTick() {
  try {
    const today = todayInSchoolTz();
    if (lastAttentionDigestDate === today) return;
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: SCHOOL_TZ, hour: '2-digit', hour12: false })) % 24;
    if (hour < 9) return;
    lastAttentionDigestDate = today;
    const c = await attentionCounts(); if (!c.total) return;
    const users = await sql`SELECT id FROM users WHERE role IN ('Admin', 'Principal') AND deleted_at IS NULL`;
    for (const u of users) {
      if (!(await insertNotificationEventIfNew('u:' + u.id, 'attention_digest', today))) continue;
      await sendPushToUser(u.id, { title: 'Waiting for you', body: attentionSummaryLine(c), tag: 'attention-digest', url: '/?view=dashboard' });
    }
  } catch (e) { console.error('attention digest failed:', e && e.message); }
}
setInterval(attentionDigestTick, 30 * 60 * 1000);
setTimeout(attentionDigestTick, 150 * 1000);

// ---------- Attendance watch: nudge unmarked classes, tell the Principal, send a morning summary ----------
// Marking itself is unchanged. On a working day (not a holiday) a class counts as "unmarked" until at least one of its students has an
// attendance record for today. Three steps, each at most once a day: (1) a reminder to that class's class teacher, (2) one alert to
// Admin + Principal listing the classes still unmarked, (3) a one-line summary for Admin + Principal. Times are set by the Admin.
const ATT_WATCH_DEFAULTS = { enabled: true, nudge: '09:15', escalate: '09:45', summary: '10:00' };
const hhmmOk = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
function sanitizeAttWatch(b) {
  b = b || {}; const o = Object.assign({}, ATT_WATCH_DEFAULTS);
  if (typeof b.enabled === 'boolean') o.enabled = b.enabled;
  for (const k of ['nudge', 'escalate', 'summary']) if (hhmmOk(b[k])) o[k] = b[k];
  return o;
}
async function readAttWatch() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'attendance-watch'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return sanitizeAttWatch(v);
  } catch (e) { return Object.assign({}, ATT_WATCH_DEFAULTS); }
}
app.get('/api/attendance-watch', async (req, res) => {
  try {
    if (!req.authUser || !['Admin', 'Principal'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin or Principal can see this.' });
    return res.status(200).json(await readAttWatch());
  } catch (err) { return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/attendance-watch', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin can change this.' });
    const b = req.body || {};
    for (const k of ['nudge', 'escalate', 'summary']) if (b[k] !== undefined && !hhmmOk(b[k])) return res.status(400).json({ error: 'Please give times like 09:15.' });
    const o = sanitizeAttWatch(b);
    if (!(o.nudge < o.escalate && o.escalate < o.summary)) return res.status(400).json({ error: 'The reminder must come first, then the Principal alert, then the summary.' });
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('attendance-watch', ${JSON.stringify(o)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    auditNote(req.authUser.name, req.authUser.role, 'SETTING', 'attendance-watch', null, o.enabled ? `attendance reminders ${o.nudge} / ${o.escalate} / ${o.summary}` : 'attendance reminders switched off', clientIp(req));
    return res.status(200).json(o);
  } catch (err) { console.error('attendance-watch error:', err); return res.status(500).json({ error: 'Could not save.' }); }
});
// Pure: who has and has not been marked today. Exported shape is easy to test.
function attendanceDayReport(students, records) {
  const byStudent = new Map(); records.forEach(r => byStudent.set(r.student_id, String(r.status || '')));
  const classes = new Map();
  students.forEach(st => {
    const k = st.class_name + '|' + st.section;
    const c = classes.get(k) || { className: st.class_name, section: st.section, total: 0, marked: 0, present: 0, absent: 0 };
    c.total++;
    if (byStudent.has(st.id)) { c.marked++; const v = byStudent.get(st.id); if (v === 'Present' || v === 'Late') c.present++; else if (v === 'Absent') c.absent++; }
    classes.set(k, c);
  });
  const list = [...classes.values()];
  const unmarked = list.filter(c => c.marked === 0);
  const done = list.filter(c => c.marked > 0);
  return { classes: list, unmarked, markedClasses: done.length, total: done.reduce((a, c) => a + c.total, 0), present: done.reduce((a, c) => a + c.present, 0), absent: done.reduce((a, c) => a + c.absent, 0) };
}
function attendanceWatchStage(nowHHMM, cfg) {
  if (nowHHMM >= '13:00') return null;
  if (nowHHMM >= cfg.summary) return 'summary';
  if (nowHHMM >= cfg.escalate) return 'escalate';
  if (nowHHMM >= cfg.nudge) return 'nudge';
  return null;
}
async function attendanceWatchTick() {
  try {
    const cfg = await readAttWatch(); if (!cfg.enabled) return;
    const day = todayInSchoolTz();
    const nowHHMM = new Date().toLocaleTimeString('en-GB', { timeZone: SCHOOL_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).replace(/^24/, '00');
    const stage = attendanceWatchStage(nowHHMM, cfg); if (!stage) return;
    // working day? (the Attendance settings' working days, default Monday to Saturday) and not a holiday
    let wd = [1, 2, 3, 4, 5, 6];
    try { const r = await sql`SELECT working_days FROM attendance_settings WHERE id = 1`; if (r.length) { let v = r[0].working_days; if (typeof v === 'string') v = JSON.parse(v); if (Array.isArray(v) && v.length) wd = v.map(Number); } } catch (e) {}
    const dow = new Date(day + 'T12:00:00Z').getUTCDay();
    if (!wd.includes(dow)) return;
    const hol = await sql`SELECT id FROM holidays WHERE date = ${day} LIMIT 1`; if (hol.length) return;
    const studs = await sql`SELECT id, class_name, section FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = '' OR LOWER(status) = 'active')`;
    if (!studs.length) return;
    const recs = await sql`SELECT student_id, status FROM attendance_records WHERE date = ${day}`;
    const rep = attendanceDayReport(studs, recs);
    const staffRows = await sql`SELECT id, first_name, last_name, status, extra FROM staff`;
    const teacherOf = {};
    staffRows.forEach(st => { let ex = st.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (e) { ex = {}; } } ex = ex || {};
      if (ex.classTeacherClass && ex.classTeacherSection && (!st.status || String(st.status).toLowerCase() === 'active')) teacherOf[ex.classTeacherClass + '|' + ex.classTeacherSection] = { name: `${st.first_name || ''} ${st.last_name || ''}`.trim(), uid: ex.linkedUserId || null }; });
    const label = c => `${c.className}-${c.section}`;
    if (stage === 'nudge') {
      for (const c of rep.unmarked) {
        const t = teacherOf[c.className + '|' + c.section]; if (!t || !t.uid) continue;
        if (!(await insertNotificationEventIfNew('u:' + t.uid, 'att_nudge', day + '|' + label(c)))) continue;
        await sendPushToUser(t.uid, { title: 'Attendance not marked yet', body: `Please mark attendance for ${label(c)}. It takes a minute.`, tag: 'att-nudge', url: '/?view=attendance' });
      }
      return;
    }
    if (stage === 'escalate' || stage === 'summary') {
      if (stage === 'escalate' && rep.unmarked.length && await insertNotificationEventIfNew('office', 'att_escalate', day)) {
        const bits = rep.unmarked.map(c => { const t = teacherOf[c.className + '|' + c.section]; return `${label(c)} (${t ? t.name : 'no class teacher set'})`; });
        alertOffice({ title: `${rep.unmarked.length} class${rep.unmarked.length === 1 ? '' : 'es'} not marked yet`, body: (bits.join(', ') + (rep.markedClasses === 0 ? '. If today is a school holiday, add it under Holidays.' : '')).slice(0, 380), tag: 'att-escalate', url: '/?view=attendance' });
      }
      if (stage === 'summary') {
        const users = await sql`SELECT id FROM users WHERE role IN ('Admin', 'Principal') AND deleted_at IS NULL`;
        const pct = rep.total ? Math.round(rep.present * 100 / rep.total) : 0;
        const body = rep.markedClasses ? `${rep.present} of ${rep.total} present (${pct}%), ${rep.absent} absent.` + (rep.unmarked.length ? ` Not marked: ${rep.unmarked.map(label).join(', ')}.` : ' All classes marked.') : 'No class has marked attendance yet.';
        for (const u of users) {
          if (!(await insertNotificationEventIfNew('u:' + u.id, 'att_summary', day))) continue;
          await sendPushToUser(u.id, { title: 'Attendance summary', body: body.slice(0, 380), tag: 'att-summary', url: '/?view=attendance' });
        }
      }
    }
  } catch (e) { console.error('attendance watch failed:', e && e.message); }
}
setInterval(attendanceWatchTick, 5 * 60 * 1000);
setTimeout(attendanceWatchTick, 200 * 1000);

// ---------- Messages from some roles wait for the Admin or Principal ----------
// Which roles need approval is a school setting (default: Office Assistant). When one of them sends a notice, a fee reminder or a
// reminder to a parent, nothing goes out: it is held in a queue, Admin and Principal are alerted, and on approval the server sends it
// through the same route as the approver. Rejecting sends nothing. Admin and Principal themselves are never held.
const REPLAY_TOKEN = crypto.randomBytes(24).toString('hex');
let _maCache = { at: 0, roles: ['Office Assistant'] };
const MA_NEVER = ['Admin', 'Principal', 'Student', 'Parent'];
async function messageApprovalRoles(fresh) {
  if (!fresh && Date.now() - _maCache.at < 20000) return _maCache.roles;
  let roles = ['Office Assistant'];
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'message-approval'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
    if (v && Array.isArray(v.roles)) roles = v.roles.map(String).filter(x => x && !MA_NEVER.includes(x)).slice(0, 30);
  } catch (e) {}
  _maCache = { at: Date.now(), roles };
  return roles;
}
async function needsMessageApproval(req) {
  if (!req.authUser || req.__approvedReplay || MA_NEVER.includes(req.authUser.role)) return false;
  return (await messageApprovalRoles()).includes(req.authUser.role);
}
let _heldReady = false;
async function heldEnsureTable() {
  if (_heldReady) return;
  await sql`CREATE TABLE IF NOT EXISTS held_messages (
    id VARCHAR(191) PRIMARY KEY, kind VARCHAR(30), path VARCHAR(120), summary TEXT, detail TEXT, recipients INT DEFAULT 0, payload LONGTEXT,
    requested_by VARCHAR(191), requested_by_name TEXT, requested_by_role VARCHAR(60), status VARCHAR(20) DEFAULT 'pending',
    decided_by_name TEXT, decided_at DATETIME NULL, decision_note TEXT, error TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  for (const col of ['claim VARCHAR(40) NULL', 'claimed_at DATETIME NULL']) { try { await sql.query('ALTER TABLE held_messages ADD COLUMN ' + col); } catch (e) { /* already there */ } }
  _heldReady = true;
}
function shapeHeld(r) {
  return { id: r.id, kind: r.kind, summary: r.summary, detail: r.detail || '', recipients: Number(r.recipients) || 0, status: r.status, by: r.requested_by_name || '', byRole: r.requested_by_role || '',
    decidedBy: r.decided_by_name || '', decidedAt: r.decided_at || null, note: r.decision_note || '', error: r.error || '', createdAt: r.created_at };
}
async function storeHeld(req, kind, path, summary, detail, recipients, payload) {
  await heldEnsureTable();
  const id = 'hm_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  await sql`INSERT INTO held_messages (id, kind, path, summary, detail, recipients, payload, requested_by, requested_by_name, requested_by_role)
            VALUES (${id}, ${kind}, ${path}, ${String(summary).slice(0, 300)}, ${String(detail || '').slice(0, 2000)}, ${Number(recipients) || 0}, ${JSON.stringify(payload)}, ${req.authUser.id}, ${req.authUser.name}, ${req.authUser.role})`;
  alertOffice({ title: 'A message is waiting for your approval', body: `${req.authUser.name} (${req.authUser.role}): ${String(summary).slice(0, 200)}`, tag: 'held-message', url: '/?view=dashboard' });
  auditNote(req.authUser.name, req.authUser.role, 'POST', 'held-messages', id, 'message held for approval: ' + String(summary).slice(0, 120), null);
  return id;
}
// Used at the top of a send route: returns true when the message was held (the response is already sent).
async function holdMessage(req, res, kind, summary, count) {
  if (!(await needsMessageApproval(req))) return false;
  const b = req.body || {};
  const detail = String(b.body || b.text || '');
  const id = await storeHeld(req, kind, req.path, summary, detail, count, { method: req.method, path: req.path, body: b });
  res.status(202).json({ held: true, id, message: 'Not sent yet. It is waiting for the Admin or Principal to approve.' });
  return true;
}
app.get('/api/message-approval', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    return res.status(200).json({ needs: await needsMessageApproval(req), roles: await messageApprovalRoles() });
  } catch (err) { return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/message-approval', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin can change this.' });
    const roles = [...new Set((Array.isArray((req.body || {}).roles) ? req.body.roles : []).map(x => String(x).slice(0, 60)).filter(x => x && !MA_NEVER.includes(x)))].slice(0, 30);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('message-approval', ${JSON.stringify({ roles })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    _maCache = { at: Date.now(), roles };
    auditNote(req.authUser.name, req.authUser.role, 'SETTING', 'message-approval', null, roles.length ? 'messages need approval from: ' + roles.join(', ') : 'no role needs approval for messages', clientIp(req));
    return res.status(200).json({ roles });
  } catch (err) { console.error('message-approval error:', err); return res.status(500).json({ error: 'Could not save.' }); }
});
// The Compose screen of a role that needs approval sends the finished message here instead of sending it.
app.post('/api/held-messages', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!(await checkModuleAccess(req, res, ['announcements']))) return;
    if (!(await needsMessageApproval(req))) return res.status(400).json({ error: 'Your messages do not need approval. Send it directly.' });
    const b = req.body || {}; const rec = b.record || {};
    const title = String(rec.title || '').trim().slice(0, 200), body = String(rec.body || '').trim().slice(0, 2000);
    if (!title || !body) return res.status(400).json({ error: 'Missing title or message.' });
    const studentIds = Array.isArray(b.studentIds) ? b.studentIds.filter(Boolean).slice(0, 5000) : [];
    const staffIds = Array.isArray(b.staffIds) ? b.staffIds.filter(Boolean).slice(0, 5000) : [];
    if (!studentIds.length && !staffIds.length) return res.status(400).json({ error: 'Nobody to send to.' });
    const record = Object.assign({}, rec, { title, body, channels: (Array.isArray(rec.channels) ? rec.channels : []).filter(c => c === 'In-App' || c === 'Push'), toWebsite: false, sentBy: req.authUser.name });
    const id = await storeHeld(req, 'comms', '/api/comms-messages', `Message: ${title.slice(0, 120)} to ${String(record.audienceLabel || 'selected people').slice(0, 80)}`, body, studentIds.length + staffIds.length,
      { record, studentIds, staffIds, push: !!b.push });
    return res.status(202).json({ held: true, id });
  } catch (err) { console.error('held message error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/held-messages', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    await heldEnsureTable();
    const mgr = MANAGEMENT_ROLES.includes(req.authUser.role);
    const rows = mgr ? await sql`SELECT * FROM held_messages ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 60`
      : await sql`SELECT * FROM held_messages WHERE requested_by = ${req.authUser.id} ORDER BY created_at DESC LIMIT 30`;
    return res.status(200).json(rows.map(shapeHeld));
  } catch (err) { console.error('held list error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
let _replayBase = '';
async function replayAs(user, method, path, body) {
  // The hosting platform refuses a connection from the app to its own port (the old "fetch failed"), so when the internal address fails
  // the same request goes out through the school's own public web address. Same route, same token, same approver.
  const bases = [`http://127.0.0.1:${PORT}`]; if (_replayBase) bases.push(_replayBase);
  let lastErr = null;
  for (const base of bases) {
    try {
      const opts = { method, headers: { 'Content-Type': 'application/json', 'x-replay-token': REPLAY_TOKEN, 'x-replay-user': Buffer.from(JSON.stringify(user)).toString('base64') }, signal: AbortSignal.timeout(60000) };
      if (!/^(GET|HEAD)$/i.test(method)) opts.body = JSON.stringify(body || {});
      const r = await fetch(base + path, opts);
      let j = null; try { j = await r.json(); } catch (e) {}
      return { ok: r.ok, status: r.status, json: j, via: base === bases[0] ? 'internal' : 'public' };
    } catch (e) {
      lastErr = e;
      // A timeout means the other side may have finished the job: trying again through another address could do it twice. Only a refused/unreachable connection moves on.
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) { e.ambiguous = true; throw e; }
    }
  }
  throw lastErr || new Error('fetch failed');
}
function noteReplayBase(req) { try { const h = String(req.get('host') || '').trim(); if (/^[a-z0-9.-]+(:\d+)?$/i.test(h)) _replayBase = (String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim() === 'http' ? 'http' : 'https') + '://' + h; } catch (e) {} }
const _heldInFlight = new Set();
app.put('/api/held-messages/:id/decide', async (req, res) => {
  try {
    noteReplayBase(req);
    if (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin or Principal can approve messages.' });
    await heldEnsureTable();
    const rows = await sql`SELECT * FROM held_messages WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    const h = rows[0];
    const canReclaim = h.status === 'sending' && h.kind === 'comms' && h.claimed_at && (Date.now() - new Date(h.claimed_at).getTime()) > 3 * 60 * 1000;
    if (h.status !== 'pending' && !canReclaim) return res.status(400).json({ error: h.status === 'sending' ? 'This one is being sent right now.' : h.status === 'unsure' ? 'This one may already have been sent. Check Communications before doing anything else.' : 'This one has already been ' + h.status + '.' });
    const decision = (req.body || {}).decision === 'approve' ? 'approve' : (req.body || {}).decision === 'reject' ? 'reject' : '';
    if (!decision) return res.status(400).json({ error: 'Choose approve or reject.' });
    const note = String((req.body || {}).note || '').trim().slice(0, 300);
    let payload = h.payload; if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (e) { payload = {}; } }
    const me = { id: req.authUser.id, role: req.authUser.role, name: req.authUser.name };
    // Claim it in the database first (not in memory): only one request can win, even across a double click, two tabs or a restart.
    const claim = crypto.randomBytes(8).toString('hex');
    await sql`UPDATE held_messages SET status = 'sending', claim = ${claim}, claimed_at = now() WHERE id = ${h.id} AND (status = 'pending' OR (status = 'sending' AND kind = 'comms' AND claimed_at < DATE_SUB(now(), INTERVAL 3 MINUTE)))`;
    const mine = await sql`SELECT status, claim FROM held_messages WHERE id = ${h.id}`;
    if (!mine.length || mine[0].status !== 'sending' || mine[0].claim !== claim) return res.status(400).json({ error: 'This one is being handled right now. Refresh the list.' });
    if (decision === 'approve') {
      let result;
      try {
        if (h.kind === 'comms') {
          const rec = Object.assign({}, payload.record, { approvedBy: me.name, approvedAt: new Date().toISOString().slice(0, 10), sentDate: new Date().toISOString().slice(0, 10) });
          // Step 1: post the notice. If an earlier try already posted it (same id), carry on instead of posting again.
          let already = false;
          if (rec.id) { try { already = (await sql`SELECT id FROM comms_messages WHERE id = ${String(rec.id)}`).length > 0; } catch (e) { already = false; } }
          result = already ? { ok: true, status: 200, json: {} } : await replayAs(me, 'POST', '/api/comms-messages', rec);
          // Step 2: tell the people. The dedupe key means no login is ever notified twice for this message, however many times this runs.
          if (result.ok && (payload.studentIds.length || payload.staffIds.length) && (rec.channels || []).length) {
            result = await replayAs(me, 'POST', '/api/notifications/broadcast', { title: rec.title, body: rec.body, type: 'circular', url: '/?view=myprofile', studentIds: payload.studentIds, staffIds: payload.staffIds, push: !!payload.push, dedupeKey: 'held:' + h.id });
          }
        } else {
          result = await replayAs(me, payload.method || 'POST', payload.path, payload.body);
        }
      } catch (e) {
        // The request may or may not have been carried out. A notice can safely be tried again (both steps above are repeat-proof); anything else must not be sent a second time by guesswork.
        if (h.kind === 'comms') result = { ok: false, status: 0, json: { error: e && e.message } };
        else {
          await sql`UPDATE held_messages SET status = 'unsure', error = ${('It may or may not have been sent (' + String((e && e.message) || 'no answer') + '). Check before sending again.').slice(0, 300)} WHERE id = ${h.id}`;
          auditNote(me.name, me.role, 'PUT', 'held-messages', h.id, 'approval outcome unknown, not retried: ' + String(h.summary).slice(0, 100), clientIp(req));
          return res.status(502).json({ error: 'No answer came back, so it may already have been sent. It will not be sent again automatically. Please check, then tell the sender.' });
        }
      }
      if (!result.ok) {
        await sql`UPDATE held_messages SET status = 'pending', claim = NULL, error = ${String((result.json && result.json.error) || 'Could not send.').slice(0, 300)} WHERE id = ${h.id}`;
        return res.status(502).json({ error: 'It could not be sent: ' + ((result.json && result.json.error) || 'please try again.') });
      }
      await sql`UPDATE held_messages SET status = 'approved', claim = NULL, decided_by_name = ${me.name}, decided_at = now(), decision_note = ${note}, error = NULL WHERE id = ${h.id}`;
    } else {
      await sql`UPDATE held_messages SET status = 'rejected', claim = NULL, decided_by_name = ${me.name}, decided_at = now(), decision_note = ${note} WHERE id = ${h.id}`;
    }
    auditNote(me.name, me.role, 'PUT', 'held-messages', h.id, `message ${decision === 'approve' ? 'approved and sent' : 'rejected'}: ${String(h.summary).slice(0, 100)}`, clientIp(req));
    sendPushToUser(h.requested_by, { title: decision === 'approve' ? 'Your message was approved and sent' : 'Your message was not approved', body: `${String(h.summary).slice(0, 160)}${note ? ' — ' + note : ''}`, tag: 'held-decision', url: '/' }).catch(() => {});
    const out = await sql`SELECT * FROM held_messages WHERE id = ${h.id}`;
    return res.status(200).json(shapeHeld(out[0]));
  } catch (err) { console.error('held decide error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// Admin-only check that the server can reach itself the way approvals need to (sends nothing, changes nothing).
app.get('/api/replay-selftest', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can run this check.' });
    noteReplayBase(req);
    const r = await replayAs({ id: req.authUser.id, role: req.authUser.role, name: req.authUser.name }, 'GET', '/api/health', null);
    return res.status(200).json({ ok: r.ok, status: r.status, via: r.via, base: _replayBase });
  } catch (e) { return res.status(200).json({ ok: false, error: String((e && e.cause && e.cause.code) || (e && e.message) || e).slice(0, 200), base: _replayBase }); }
});

// ---------- Parent Desk: the front-office log ----------
// When a parent comes or calls, the office writes down what was asked and what was said (kind: call / visit / complaint / note),
// optionally with a follow-up date. Every entry is kept (never deleted, only closed) so the next person sees the history.
// Open follow-ups that have come due are counted in the "needs your attention" card and the 9 am summary.
const DESK_KINDS = ['call', 'visit', 'complaint', 'note'];
let _deskTable = false;
async function deskEnsureTable() {
  if (_deskTable) return;
  await sql`CREATE TABLE IF NOT EXISTS parent_desk_notes (
    id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, kind VARCHAR(20) NOT NULL, text TEXT NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'open', follow_up DATE NULL, created_by VARCHAR(191), created_by_name TEXT,
    closed_by_name TEXT, closed_at DATETIME NULL, close_note TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_parent_desk_notes_student', 'parent_desk_notes', 'student_id');
  await createIndexIfMissing('idx_parent_desk_notes_status', 'parent_desk_notes', 'status');
  _deskTable = true;
}
function shapeDeskNote(r) {
  return { id: r.id, studentId: r.student_id, kind: r.kind, text: r.text, status: r.status,
    followUp: r.follow_up ? (r.follow_up instanceof Date ? r.follow_up.toISOString().slice(0, 10) : String(r.follow_up).slice(0, 10)) : '',
    by: r.created_by_name || '', closedBy: r.closed_by_name || '', closeNote: r.close_note || '', closedAt: r.closed_at || null, createdAt: r.created_at };
}
// Parent Desk permissions. Roles & Permissions has a "Parent Desk" module with sub-permissions (parentdesk_fees, _academics, _messages,
// _log, _remind, _inputs). Admin is always allowed. Everyone else follows their saved role (view/create/edit/delete per sub-permission);
// a sub-permission not saved yet follows the Parent Desk row itself, and a role with no saved setting follows SERVER_ROLE_VIEWS
// (Admin and Principal only). Student and Parent logins never get in.
function deskAllows(role, override, sub, action) {
  if (role === 'Admin') return true;
  if (role === 'Student' || role === 'Parent') return false;
  const key = 'parentdesk_' + sub;
  if (override && override[key] !== undefined) return !!override[key][action];
  if (override && override.parentdesk !== undefined) {
    const p = override.parentdesk || {};
    if (action === 'view') return !!(p.view || p.create || p.edit || p.delete || p.print || p.approve);
    return !!p[action];
  }
  return (SERVER_ROLE_VIEWS[role] || []).includes('parentdesk');
}
async function deskGuard(req, res, sub, action) {
  if (!req.authUser) { res.status(401).json({ error: 'Not signed in.' }); return false; }
  const override = await getRoleOverride(req.authUser.role);
  if (!deskAllows(req.authUser.role, override, sub || 'log', action || 'view')) {
    res.status(403).json({ error: 'You do not have permission for this part of the Parent Desk. The Admin can allow it in Roles & Permissions.' }); return false;
  }
  return true;
}
app.get('/api/parent-desk/notes', async (req, res) => {
  try {
    if (!(await deskGuard(req, res, 'log', 'view'))) return;
    await deskEnsureTable();
    const ids = [...new Set(String(req.query.studentIds || '').split(',').map(x => x.trim()).filter(Boolean))].slice(0, 20);
    if (!ids.length) return res.status(200).json([]);
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const rows = await sql.query(`SELECT * FROM parent_desk_notes WHERE student_id IN (${ph}) ORDER BY created_at DESC LIMIT 300`, ids);
    return res.status(200).json(rows.map(shapeDeskNote));
  } catch (err) { console.error('desk notes read error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/parent-desk/notes', async (req, res) => {
  try {
    if (!(await deskGuard(req, res, 'log', 'create'))) return;
    await deskEnsureTable();
    const b = req.body || {};
    const studentId = String(b.studentId || '').slice(0, 191);
    const kind = DESK_KINDS.includes(b.kind) ? b.kind : 'note';
    const text = String(b.text || '').replace(/\u0000/g, '').trim().slice(0, 2000);
    const follow = /^\d{4}-\d{2}-\d{2}$/.test(String(b.followUp || '')) ? String(b.followUp) : null;
    if (!studentId || !text) return res.status(400).json({ error: 'Please write what was discussed.' });
    const st = await sql`SELECT id FROM students WHERE id = ${studentId} AND deleted_at IS NULL`;
    if (!st.length) return res.status(404).json({ error: 'Student not found.' });
    const id = 'dn_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    await sql`INSERT INTO parent_desk_notes (id, student_id, kind, text, status, follow_up, created_by, created_by_name)
              VALUES (${id}, ${studentId}, ${kind}, ${text}, 'open', ${follow}, ${req.authUser.id}, ${req.authUser.name})`;
    const rows = await sql`SELECT * FROM parent_desk_notes WHERE id = ${id}`;
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'parent-desk', id, 'desk ' + kind, null);
    return res.status(201).json(shapeDeskNote(rows[0]));
  } catch (err) { console.error('desk notes create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Close (or re-open) an entry. The text itself is never edited or removed, so the history stays trustworthy.
app.put('/api/parent-desk/notes/:id', async (req, res) => {
  try {
    if (!(await deskGuard(req, res, 'log', 'edit'))) return;
    await deskEnsureTable();
    const b = req.body || {};
    const rows = await sql`SELECT * FROM parent_desk_notes WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (b.status === 'closed') {
      await sql`UPDATE parent_desk_notes SET status = 'closed', closed_by_name = ${req.authUser.name}, closed_at = now(), close_note = ${String(b.closeNote || '').trim().slice(0, 500)} WHERE id = ${req.params.id}`;
    } else if (b.status === 'open') {
      await sql`UPDATE parent_desk_notes SET status = 'open', closed_by_name = NULL, closed_at = NULL, close_note = NULL WHERE id = ${req.params.id}`;
    } else return res.status(400).json({ error: 'Nothing to change.' });
    const out = await sql`SELECT * FROM parent_desk_notes WHERE id = ${req.params.id}`;
    return res.status(200).json(shapeDeskNote(out[0]));
  } catch (err) { console.error('desk notes update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Parent Desk: inputs for a child's teachers ----------
// Admin / Principal write guidance about a child ("give her extra practice in maths", "she needs encouragement") for the specific
// teacher(s) they choose. An input is stored once PER teacher and is visible only to that teacher and to Admin / Principal: no other
// teacher, office role, parent or student can read it. The teacher gets an alert, marks it seen / done and can reply; the reply alerts management.
const INPUT_KINDS = ['academic', 'behaviour', 'attendance', 'encouragement'];
let _inputTable = false;
async function inputEnsureTable() {
  if (_inputTable) return;
  await sql`CREATE TABLE IF NOT EXISTS teacher_inputs (
    id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, student_name TEXT, class_name VARCHAR(60), section VARCHAR(30),
    staff_id VARCHAR(191) NOT NULL, staff_name TEXT, kind VARCHAR(20) NOT NULL, text TEXT NOT NULL, status VARCHAR(12) NOT NULL DEFAULT 'sent',
    created_by VARCHAR(191), created_by_name TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    seen_at DATETIME NULL, done_at DATETIME NULL, reply TEXT
  )`;
  await createIndexIfMissing('idx_teacher_inputs_staff', 'teacher_inputs', 'staff_id');
  await createIndexIfMissing('idx_teacher_inputs_student', 'teacher_inputs', 'student_id');
  _inputTable = true;
}
function shapeInput(r) {
  return { id: r.id, studentId: r.student_id, studentName: r.student_name, className: r.class_name, section: r.section, staffId: r.staff_id, staffName: r.staff_name,
    kind: r.kind, text: r.text, status: r.status, by: r.created_by_name || '', createdAt: r.created_at, seenAt: r.seen_at || null, doneAt: r.done_at || null, reply: r.reply || '' };
}
// Management sends and sees every input; each teacher sees only their own (matched through their linked staff record).
app.post('/api/teacher-inputs', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!(await deskGuard(req, res, 'inputs', 'create'))) return;
    if (await holdMessage(req, res, 'input', `Input to teacher(s) about a student: ${String((req.body || {}).text || '').slice(0, 120)}`, ((req.body || {}).staffIds || []).length)) return;
    await inputEnsureTable();
    const b = req.body || {};
    const studentId = String(b.studentId || '').slice(0, 191);
    const kind = INPUT_KINDS.includes(b.kind) ? b.kind : 'academic';
    const text = String(b.text || '').replace(/\u0000/g, '').trim().slice(0, 2000);
    const staffIds = [...new Set((Array.isArray(b.staffIds) ? b.staffIds : []).map(x => String(x).slice(0, 191)).filter(Boolean))].slice(0, 12);
    if (!studentId) return res.status(400).json({ error: 'Choose a student.' });
    if (!staffIds.length) return res.status(400).json({ error: 'Choose at least one teacher.' });
    if (!text) return res.status(400).json({ error: 'Please write the input for the teacher.' });
    const st = await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE id = ${studentId} AND deleted_at IS NULL`;
    if (!st.length) return res.status(404).json({ error: 'Student not found.' });
    const kid = st[0]; const kidName = `${kid.last_name} ${kid.first_name}`.trim();
    const made = [], skipped = [], noLogin = [];
    for (const staffId of staffIds) {
      const sr = await sql`SELECT id, first_name, last_name FROM staff WHERE id = ${staffId}`;
      if (!sr.length) { skipped.push(staffId); continue; }
      const staffName = `${sr[0].first_name || ''} ${sr[0].last_name || ''}`.trim();
      const id = 'ti_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
      await sql`INSERT INTO teacher_inputs (id, student_id, student_name, class_name, section, staff_id, staff_name, kind, text, created_by, created_by_name)
                VALUES (${id}, ${studentId}, ${kidName}, ${kid.class_name}, ${kid.section}, ${staffId}, ${staffName}, ${kind}, ${text}, ${req.authUser.id}, ${req.authUser.name})`;
      const row = await sql`SELECT * FROM teacher_inputs WHERE id = ${id}`;
      made.push(shapeInput(row[0]));
      const uid = await getStaffUserId(staffId).catch(() => null);
      if (!uid) noLogin.push(staffName);
      else sendPushToUser(uid, { title: `Input about ${kidName}`, body: `${req.authUser.name}: ${text.slice(0, 120)}`, tag: 'teacher-input', url: '/?view=myday' }).catch(() => {});
    }
    if (!made.length) return res.status(400).json({ error: 'Could not find those teachers.' });
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'teacher-inputs', studentId, `input to ${made.length} teacher(s)`, null);
    return res.status(201).json({ inputs: made, skipped, noLogin });
  } catch (err) { console.error('teacher input create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/teacher-inputs', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!(await deskGuard(req, res, 'inputs', 'view'))) return;
    await inputEnsureTable();
    const ids = [...new Set(String(req.query.studentIds || '').split(',').map(x => x.trim()).filter(Boolean))].slice(0, 20);
    if (!ids.length) return res.status(200).json([]);
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const rows = await sql.query(`SELECT * FROM teacher_inputs WHERE student_id IN (${ph}) ORDER BY created_at DESC LIMIT 300`, ids);
    return res.status(200).json(rows.map(shapeInput));
  } catch (err) { console.error('teacher inputs read error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/teacher-inputs/mine', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const me = await getMyStaffRow(req.authUser.id);
    if (!me) return res.status(200).json([]);
    await inputEnsureTable();
    const rows = await sql`SELECT * FROM teacher_inputs WHERE staff_id = ${me.id} AND status <> 'withdrawn' ORDER BY (status = 'done'), created_at DESC LIMIT 100`;
    return res.status(200).json(rows.map(shapeInput));
  } catch (err) { console.error('teacher inputs mine error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin / Principal can withdraw an input written by mistake. It is hidden from the teacher at once but kept (struck through) in the
// management history, so the record stays honest.
app.put('/api/teacher-inputs/:id/withdraw', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!(await deskGuard(req, res, 'inputs', 'delete'))) return;
    await inputEnsureTable();
    const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (rows[0].status === 'done') return res.status(400).json({ error: 'The teacher has already completed this one.' });
    await sql`UPDATE teacher_inputs SET status = 'withdrawn' WHERE id = ${req.params.id}`;
    auditNote(req.authUser.name, req.authUser.role, 'PUT', 'teacher-inputs', req.params.id, 'input withdrawn', null);
    const out = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
    return res.status(200).json(shapeInput(out[0]));
  } catch (err) { console.error('teacher input withdraw error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Only the teacher the input was written for can mark it seen or done (and reply).
app.put('/api/teacher-inputs/:id', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const me = await getMyStaffRow(req.authUser.id);
    await inputEnsureTable();
    const rows = await sql`SELECT * FROM teacher_inputs WHERE id = ${req.params.id}`;
    if (!rows.length || !me || rows[0].staff_id !== me.id || rows[0].status === 'withdrawn') return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {}; const r0 = rows[0];
    if (b.status === 'seen') {
      if (r0.status === 'sent') await sql`UPDATE teacher_inputs SET status = 'seen', seen_at = now() WHERE id = ${r0.id}`;
    } else if (b.status === 'done') {
      const reply = String(b.reply || '').replace(/\u0000/g, '').trim().slice(0, 1000);
      await sql`UPDATE teacher_inputs SET status = 'done', done_at = now(), seen_at = COALESCE(seen_at, now()), reply = ${reply} WHERE id = ${r0.id}`;
      notifyUsersByRole(MANAGEMENT_ROLES, { title: `Teacher update on ${r0.student_name}`, body: `${r0.staff_name}: ${reply ? reply.slice(0, 120) : 'marked your input as done.'}`, tag: 'teacher-input-done', url: '/?view=parentdesk' }).catch(() => {});
    } else return res.status(400).json({ error: 'Nothing to change.' });
    const out = await sql`SELECT * FROM teacher_inputs WHERE id = ${r0.id}`;
    return res.status(200).json(shapeInput(out[0]));
  } catch (err) { console.error('teacher input update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});


// ---------- Parent Desk: reminders to the parent ----------
// The office writes a short reminder (fee due, meeting, a child's study support ...) that reaches ONLY that child's family: the app bell
// and phone alert of the parent logins linked to the child. It can go now or on a chosen date (sent from 9 am, never at the morning peak).
// Each one is also written into the child's desk log, so the office can see what the family was told. Nothing is sent without someone
// pressing the button here.
let _remTable = false;
async function remEnsureTable() {
  if (_remTable) return;
  await sql`CREATE TABLE IF NOT EXISTS parent_reminders (
    id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, student_name TEXT, text TEXT NOT NULL, send_on DATE NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'scheduled', recipients INT NOT NULL DEFAULT 0, sent_at DATETIME NULL,
    created_by VARCHAR(191), created_by_name TEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_parent_reminders_student', 'parent_reminders', 'student_id');
  _remTable = true;
}
function shapeReminder(r) {
  return { id: r.id, studentId: r.student_id, studentName: r.student_name, text: r.text, status: r.status, recipients: Number(r.recipients) || 0,
    sendOn: r.send_on ? (r.send_on instanceof Date ? r.send_on.toISOString().slice(0, 10) : String(r.send_on).slice(0, 10)) : '',
    sentAt: r.sent_at || null, by: r.created_by_name || '', createdAt: r.created_at };
}
async function deliverReminder(r) {
  const uids = [...new Set(await getStudentContactUserIds(r.student_id))];
  for (const uid of uids) await sendPushToUser(uid, { title: 'Message from the school office', body: `${r.student_name}: ${r.text}`.slice(0, 400), tag: 'desk-reminder', url: '/' });
  await sql`UPDATE parent_reminders SET status = 'sent', sent_at = now(), recipients = ${uids.length} WHERE id = ${r.id}`;
  return uids.length;
}
app.post('/api/parent-reminders', async (req, res) => {
  try {
    if (!(await deskGuard(req, res, 'remind', 'create'))) return;
    if (await holdMessage(req, res, 'reminder', `Reminder to a parent: ${String((req.body || {}).text || '').slice(0, 120)}`, 1)) return;
    await remEnsureTable(); await deskEnsureTable();
    const b = req.body || {};
    const studentId = String(b.studentId || '').slice(0, 191);
    const text = String(b.text || '').replace(/\u0000/g, '').trim().slice(0, 500);
    const sendOn = /^\d{4}-\d{2}-\d{2}$/.test(String(b.sendOn || '')) ? String(b.sendOn) : '';
    if (!studentId || !text) return res.status(400).json({ error: 'Please write the reminder for the parent.' });
    const st = await sql`SELECT id, first_name, last_name FROM students WHERE id = ${studentId} AND deleted_at IS NULL`;
    if (!st.length) return res.status(404).json({ error: 'Student not found.' });
    const kidName = `${st[0].last_name} ${st[0].first_name}`.trim();
    const id = 'pr_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const later = sendOn && sendOn > todayInSchoolTz();
    await sql`INSERT INTO parent_reminders (id, student_id, student_name, text, send_on, status, created_by, created_by_name)
              VALUES (${id}, ${studentId}, ${kidName}, ${text}, ${sendOn || null}, 'scheduled', ${req.authUser.id}, ${req.authUser.name})`;
    let row = (await sql`SELECT * FROM parent_reminders WHERE id = ${id}`)[0];
    let recipients = 0;
    if (!later) { recipients = await deliverReminder(row); row = (await sql`SELECT * FROM parent_reminders WHERE id = ${id}`)[0]; }
    const nid = 'dn_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const logText = (later ? `Reminder to parent scheduled for ${sendOn}: ` : 'Reminder sent to parent: ') + text;
    await sql`INSERT INTO parent_desk_notes (id, student_id, kind, text, status, created_by, created_by_name) VALUES (${nid}, ${studentId}, 'note', ${logText}, 'closed', ${req.authUser.id}, ${req.authUser.name})`;
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'parent-reminders', id, later ? 'reminder scheduled' : 'reminder sent', null);
    const note = (await sql`SELECT * FROM parent_desk_notes WHERE id = ${nid}`)[0];
    return res.status(201).json({ reminder: shapeReminder(row), note: shapeDeskNote(note), recipients, scheduled: !!later });
  } catch (err) { console.error('parent reminder create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/parent-reminders', async (req, res) => {
  try {
    if (!(await deskGuard(req, res, 'remind', 'view'))) return;
    await remEnsureTable();
    const ids = [...new Set(String(req.query.studentIds || '').split(',').map(x => x.trim()).filter(Boolean))].slice(0, 20);
    if (!ids.length) return res.status(200).json([]);
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const rows = await sql.query(`SELECT * FROM parent_reminders WHERE student_id IN (${ph}) ORDER BY created_at DESC LIMIT 100`, ids);
    return res.status(200).json(rows.map(shapeReminder));
  } catch (err) { console.error('parent reminders read error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/parent-reminders/:id/cancel', async (req, res) => {
  try {
    if (!(await deskGuard(req, res, 'remind', 'delete'))) return;
    await remEnsureTable();
    const rows = await sql`SELECT * FROM parent_reminders WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (rows[0].status !== 'scheduled') return res.status(400).json({ error: 'Only a reminder that has not been sent yet can be cancelled.' });
    await sql`UPDATE parent_reminders SET status = 'cancelled' WHERE id = ${req.params.id}`;
    const out = await sql`SELECT * FROM parent_reminders WHERE id = ${req.params.id}`;
    return res.status(200).json(shapeReminder(out[0]));
  } catch (err) { console.error('parent reminder cancel error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
async function parentReminderTick() {
  try {
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: SCHOOL_TZ, hour: '2-digit', hour12: false })) % 24;
    if (hour < 9) return;
    await remEnsureTable();
    const due = await sql`SELECT * FROM parent_reminders WHERE status = 'scheduled' AND send_on IS NOT NULL AND send_on <= ${todayInSchoolTz()} LIMIT 50`;
    for (const r of due) await deliverReminder(r);
  } catch (e) { console.error('parent reminder tick failed:', e && e.message); }
}
setInterval(parentReminderTick, 30 * 60 * 1000);
setTimeout(parentReminderTick, 200 * 1000);

// Follow-up Hub (optional add-on, see addons/followup-hub.js). Routes answer 403 unless the school's plan includes it.
followupAddon.installRoutes(app, {
  sql, addonOn, deskGuard, holdMessage, auditNote, sendPushToUser, getStaffUserId, getMyStaffRow, notifyUsersByRole, todayInSchoolTz,
  schoolHour: () => Number(new Date().toLocaleString('en-GB', { timeZone: SCHOOL_TZ, hour: '2-digit', hour12: false })) % 24,
  addColumnIfMissing, inputEnsureTable, deskEnsureTable, remEnsureTable, shapeDeskNote, crypto, log: console.error,
});


// ---------- Notification triggers: fee payment, attendance, marks ----------
// Called (fire-and-forget — never awaited by the request that triggered
// it, so a slow or failing push/WhatsApp send never adds latency to a
// staff member recording a payment/attendance/mark) from handleSimple()
// below for office-entered payments/attendance/marks, and directly from
// the Razorpay verify route above for online payments.
async function notifyFeePayment({ studentId, amount, mode, receiptNo }) {
  if (!studentId) return;
  const rows = await sql`SELECT * FROM students WHERE id = ${studentId}`;
  const student = rows[0];
  if (!student) return;
  const body = `${fmtMoneyServer(amount)} received for ${student.last_name} ${student.first_name}${mode ? ' via ' + mode : ''}${receiptNo ? ' · Receipt ' + receiptNo : ''}.`;
  await sendPushToStudent(student.id, { title: 'Payment received', body, tag: 'fee-payment', url: '/' });
  if (whatsappConfigured()) {
    const phone = getStudentParentPhone(student);
    if (phone) await sendWhatsAppTemplate(phone, 'FEE_PAYMENT', [`${student.last_name} ${student.first_name}`, fmtMoneyServer(amount), receiptNo || '—']);
  }
}
// Only Absent/Late/Leave push — a "marked Present" push every school day
// for every student would just be daily noise parents learn to ignore. See
// the Attendance module's Teacher-scoping comments for the same
// only-what-needs-attention principle applied to what a Teacher can see.
//
// Session-aware (Morning / Afternoon):
//  - the message names the session ("in the Morning session"), or says "for the full day" once both
//    sessions carry the same status;
//  - during the school's single-session period (default 15 Mar to 31 May, see Attendance > Settings)
//    there is no session wording at all: the day is just "marked Absent on <date>";
//  - a parent gets ONE push per student/date/status/session-set (notification_events), so re-saving a
//    roster, or saving both sessions at once, never repeats it. The 4 s wait lets the second record of a
//    both-sessions save land first so it becomes a single "full day" message;
//  - only today's and yesterday's marks push: back-filling older dates never floods parents.
// True when the school takes ONE attendance (Morning register only) on this date: the Admin's one-click mode
// ('single' / 'double') wins; otherwise the yearly date range decides. Keep in step with attIsSingleSession() in the app.
async function attendanceIsSingle(date) {
  const rows = await sql`SELECT session_mode FROM attendance_settings WHERE id = 1`;
  const mode = rows[0] ? rows[0].session_mode : null;
  if (mode === 'single') return true;
  if (mode === 'double') return false;
  return inSingleRange(date, await attendanceSingleRange());
}
async function attendanceSingleRange() {
  const rows = await sql`SELECT single_from, single_to, single_set FROM attendance_settings WHERE id = 1`;
  const r = rows[0];
  if (!r || !r.single_set) return ['03-15', '05-31'];
  return [r.single_from || '', r.single_to || ''];
}
function inSingleRange(date, [f, t]) {
  if (!f || !t) return false;
  const md = String(date || '').slice(5, 10);
  return f <= t ? (md >= f && md <= t) : (md >= f || md <= t);
}
async function notifyAttendanceEvent({ studentId, date, status }) {
  if (!studentId || !date || !['Absent', 'Late', 'Leave'].includes(status)) return;
  const dayDiff = Math.abs((Date.now() - new Date(String(date).slice(0, 10) + 'T12:00:00Z').getTime()) / 86400000);
  if (!(dayDiff <= 2)) return;   // back-filled / old date: no push
  await new Promise(r => setTimeout(r, 4000));
  const recs = await sql`SELECT session, status FROM attendance_records WHERE student_id = ${studentId} AND date = ${date}`;
  const same = recs.filter(r => r.status === status);
  if (!same.length) return;      // changed again in the meantime
  const single = await attendanceIsSingle(date);
  const sess = same.some(r => !r.session) ? ['Morning', 'Afternoon'] : ['Morning', 'Afternoon'].filter(x => same.some(r => r.session === x));
  const fullDay = single || sess.length === 2;
  const refKey = date + '|' + status + '|' + (single ? 'day' : sess.join('+'));
  if (!(await insertNotificationEventIfNew(studentId, 'attendance_alert', refKey))) return;
  const rows = await sql`SELECT * FROM students WHERE id = ${studentId}`;
  const student = rows[0];
  if (!student) return;
  const name = `${student.last_name} ${student.first_name}`;
  const where = single ? '' : fullDay ? ' for the full day (Morning and Afternoon)' : ` in the ${sess[0]} session`;
  const body = `${name} was marked ${status}${where} on ${date}.`;
  const title = fullDay && !single ? `${status} for the full day` : `Marked ${status}`;
  await sendPushToStudent(student.id, { title, body, tag: 'attendance-' + date, url: '/' });
  if (whatsappConfigured()) {
    const phone = getStudentParentPhone(student);
    if (phone) await sendWhatsAppTemplate(phone, 'ATTENDANCE_ALERT', [name, status + (single ? '' : fullDay ? ' (full day)' : ' (' + sess[0] + ')'), date]);
  }
}
// Fires once — the moment a student's mark set for an exam goes from
// incomplete to complete, matching the "Results published" wording already
// used in the in-app Notifications feed (computeMyNotifications) — never
// once per individual subject saved, and never a second time if a mark is
// later edited (notification_events makes that idempotent).
async function notifyMarksIfComplete({ examId, studentId }) {
  if (!examId || !studentId) return;
  const examRows = await sql`SELECT * FROM exam_defs WHERE id = ${examId}`;
  const exam = examRows[0];
  if (!exam) return;
  const classMap = await studentClassMap([studentId]);
  const cls = classMap[studentId];
  if (!cls) return;
  const classSubjects = exam.class_subjects || {};
  const subjects = classSubjects[cls.className + '||' + cls.section] || [];
  if (!subjects.length) return;
  const resultRows = await sql`SELECT DISTINCT subject FROM exam_results WHERE exam_id = ${examId} AND student_id = ${studentId}`;
  const done = new Set(resultRows.map(r => r.subject));
  if (!subjects.every(s => done.has(s.name))) return;
  const wasNew = await insertNotificationEventIfNew(studentId, 'marks_published', examId);
  if (!wasNew) return; // already notified for this exam
  const studentRows = await sql`SELECT * FROM students WHERE id = ${studentId}`;
  const student = studentRows[0];
  if (!student) return;
  const body = `${exam.name} results are now available for ${student.last_name} ${student.first_name}.`;
  await sendPushToStudent(student.id, { title: 'Results published', body, tag: 'marks', url: '/' });
  if (whatsappConfigured()) {
    const phone = getStudentParentPhone(student);
    if (phone) await sendWhatsAppTemplate(phone, 'MARKS_PUBLISHED', [`${student.last_name} ${student.first_name}`, exam.name]);
  }
}
// Exam schedule alerts. 'published' = the Admin/Principal just published the schedule: every class-section with dated papers is told.
// 'updated' = dates or times changed after publishing: only the class-sections that changed are told. Edits are gathered for 90 seconds
// first, so fixing five dates one after another sends one alert, not five.
// Who hears: the parents and students of that class-section, its class teacher, and the teachers of the subjects that have a date.
async function examScheduleScopes() {
  const staffRows = await sql`SELECT id, extra FROM staff`;
  const subjectRows = await sql`SELECT name, class_name, section_staff FROM subjects`;
  const scopes = [];
  for (const st of staffRows) {
    let extra = st.extra || {}; if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (_) { extra = {}; } }
    if (!extra.linkedUserId) continue;
    const subjectSections = [];
    for (const s of subjectRows) {
      let ss = s.section_staff || {}; if (typeof ss === 'string') { try { ss = JSON.parse(ss); } catch (_) { ss = {}; } }
      for (const [section, ids] of Object.entries(ss)) if (Array.isArray(ids) && ids.includes(st.id)) subjectSections.push({ subject: s.name, className: s.class_name, section });
    }
    scopes.push({
      userId: extra.linkedUserId,
      classTeacherOf: (extra.classTeacherClass && extra.classTeacherSection) ? { className: extra.classTeacherClass, section: extra.classTeacherSection } : null,
      subjectSections,
    });
  }
  return scopes;
}
async function notifyExamSchedule(e, kind, onlyKeys) {
  const classSubjects = e.classSubjects || {};
  const keys = (onlyKeys || Object.keys(classSubjects)).filter(k => Array.isArray(classSubjects[k]) && classSubjects[k].some(x => x && x.date));
  if (!keys.length) return;
  const text = examSchedRules.scheduleAlertText(e, kind);
  const scopes = await examScheduleScopes();
  const notified = new Set();
  for (const key of keys) {
    const sep = key.indexOf('||');
    const className = sep === -1 ? key : key.slice(0, sep);
    const section = sep === -1 ? '' : key.slice(sep + 2);
    const userIds = await getClassSectionContactUserIds(className, section || null);
    for (const uid of userIds) {
      if (notified.has(uid)) continue; // one exam can list several sections of the same class — never double-notify a login
      notified.add(uid);
      await sendPushToUser(uid, { title: text.title, body: text.body, tag: 'exam_schedule', url: '/?view=myprofile' });
    }
    const dated = classSubjects[key].filter(x => x && x.date).map(x => x.name);
    const teachers = examSchedRules.teachersForKey(key, dated, scopes);
    for (const [uid, info] of Object.entries(teachers)) {
      if (notified.has(uid)) continue;
      notified.add(uid);
      const mine = info.classTeacher ? `${className}${section ? ' ' + section : ''} (your class)` : `${info.subjects.join(', ')} — ${className}${section ? ' ' + section : ''}`;
      await sendPushToUser(uid, { title: text.title, body: `${text.body} ${mine}.`, tag: 'exam_schedule', url: '/?view=exams' });
    }
  }
}
const _examUpdateTimers = new Map();
function scheduleExamUpdateAlert(examId) {
  if (_examUpdateTimers.has(examId)) clearTimeout(_examUpdateTimers.get(examId));
  _examUpdateTimers.set(examId, setTimeout(async () => {
    _examUpdateTimers.delete(examId);
    try {
      const rows = await sql`SELECT * FROM exam_defs WHERE id = ${examId}`;
      const r = rows[0];
      if (!r || examSchedRules.scheduleStatusOf(r) !== 'published') return;
      let oldSig = r.schedule_sig; if (typeof oldSig === 'string') { try { oldSig = JSON.parse(oldSig); } catch (_) { oldSig = null; } }
      const cs = r.class_subjects || {};
      const newSig = examSchedRules.scheduleSigMap(cs);
      const changed = examSchedRules.changedScheduleKeys(oldSig || {}, newSig);
      await sql`UPDATE exam_defs SET schedule_sig = ${JSON.stringify(newSig)}::jsonb WHERE id = ${examId}`;
      if (!changed.length) return;
      const asStr = v => v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : '';
      await notifyExamSchedule({ id: r.id, name: r.name, startDate: asStr(r.start_date), endDate: asStr(r.end_date), classSubjects: cs }, 'updated', changed);
    } catch (err) { console.error('exam schedule update alert failed:', err); }
  }, 90 * 1000));
}
// Fires once, right when a homework item is first assigned (never on an
// edit — see notifyExamScheduled's own reasoning above for why: fixing a
// typo in the description a day later shouldn't re-alert the whole class).
// section blank means every section of that class, same convention as the
// homework_items table itself.
async function notifyHomeworkAssigned(h) {
  if (!h.className) return;
  const body = `${h.subject ? h.subject + ' — ' : ''}${h.title}${h.dueDate ? '. Due ' + h.dueDate : ''}.`;
  const userIds = await getClassSectionContactUserIds(h.className, h.section || null);
  for (const uid of userIds) {
    await sendPushToUser(uid, { title: 'New homework assigned', body, tag: 'homework', url: '/?view=myprofile' });
  }
}
// Fires the moment a staff member files a fee-discount request — Admin is
// the only role that can act on it (see Roles & Permissions matrix), so
// that's who gets alerted, exactly like every other notify* here: never
// awaited by the write that triggered it (see handleSimple's call site).
async function notifyPendingDiscountRequest({ studentId, requestedBy }) {
  if (!studentId) return;
  const rows = await sql`SELECT * FROM students WHERE id = ${studentId}`;
  const student = rows[0];
  const name = student ? `${student.last_name} ${student.first_name}` : 'a student';
  const body = `${requestedBy || 'A staff member'} requested a fee discount for ${name} — needs your approval.`;
  await notifyUsersByRole(['Admin'], { title: 'Discount approval needed', body, tag: 'discount-approval', url: '/' });
}

// ---------- Fee reminders (follow the fee schedule) ----------
// Uses the SAME installment arithmetic as the Fees screens (public/modules/04a-fee-schedule.js, section 1), so
// "due" and "overdue" mean exactly what the office sees: Yearly, Terms or Monthly, per fee head (tuition, bus).
//   * "Due soon"      — an unpaid installment falls due in `leadDays` days (once per installment).
//   * "Overdue"       — the first notice after an installment's due date passes (once per installment; only for
//                       installments that fell due in the last 14 days, so switching this on never floods old dues).
//   * "Still overdue" — optional gentle repeat every `repeatEveryDays`, at most `repeatMax` times (OFF by default).
// At most ONE message per student per day. The Admin controls it in Admin Tools > Fee reminders.
import vm from 'vm';
let _feeSched = null;
function feeScheduleLogic() {
  if (!_feeSched) {
    const src = fs.readFileSync(path.join(__dirname, 'public', 'modules', '04a-fee-schedule.js'), 'utf8');
    const pure = src.slice(0, src.indexOf('/* ---------- 2. Adapter over the app'));
    const ctx = vm.createContext({ OBJECT_BACKED_KEYS: {} });
    _feeSched = vm.runInContext(pure + '\n;({ buildInstallments, allocatePaid })', ctx);
  }
  return _feeSched;
}
// The mid-year joining rule (public/modules/04c-joining-fee.js, section 1): a child who joined during the year is reminded only for the months billed.
let _joinFee = null;
function joiningFeeLogic() {
  if (!_joinFee) {
    const src = fs.readFileSync(path.join(__dirname, 'public', 'modules', '04c-joining-fee.js'), 'utf8');
    const pure = src.slice(0, src.indexOf('/* ---------- 2. Adapter over the app'));
    const ctx = vm.createContext({ OBJECT_BACKED_KEYS: {} });
    _joinFee = vm.runInContext(pure + '\n;({ jfFactor, jfAmount, jfAdjust })', ctx);
  }
  return _joinFee;
}
const REMINDER_DEFAULTS = { enabled: true, leadDays: 3, repeatEveryDays: 7, repeatMax: 0, sendHour: 9 };
async function readReminderSettings() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'fee-reminder-settings'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v);
    return normalizeReminderSettings(v);
  } catch (_) { return { ...REMINDER_DEFAULTS }; }
}
function normalizeReminderSettings(v) {
  const n = (x, lo, hi, d) => { const k = parseInt(x, 10); return Number.isFinite(k) ? Math.min(Math.max(k, lo), hi) : d; };
  v = v || {};
  return {
    enabled: v.enabled !== false,
    leadDays: n(v.leadDays, 1, 30, REMINDER_DEFAULTS.leadDays),
    repeatEveryDays: n(v.repeatEveryDays, 3, 60, REMINDER_DEFAULTS.repeatEveryDays),
    repeatMax: n(v.repeatMax, 0, 12, REMINDER_DEFAULTS.repeatMax),
    sendHour: n(v.sendHour, 0, 23, REMINDER_DEFAULTS.sendHour),
  };
}
const isoAddDays = (iso, d) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const isoDiffDays = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 86400000);
const dmyServer = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : (iso || '');
// What a student still owes, per fee head, broken into installments (pure of any sending).
function studentInstallments(student, ctx, today) {
  const { buildInstallments, allocatePaid } = feeScheduleLogic();
  const struct = ctx.struct[student.class_name] || { fee: 0, bus: 0 };
  const extra = student.extra || {};
  let busExpected = Number(struct.bus) || 0;
  if (extra.transportRouteId && extra.transportStopId) {
    const route = (ctx.routes || []).find(r => r.id === extra.transportRouteId);
    const stop = route ? (route.stops || []).find(st => st.id === extra.transportStopId) : null;
    if (stop) busExpected = Number(stop.fare) || 0;
  }
  const jf = joiningFeeLogic(), snap = extra.joinFee;
  const expected = { fee: jf.jfAdjust(snap, ctx.ay, 'fee', Number(struct.fee) || 0), bus: jf.jfAdjust(snap, ctx.ay, 'bus', busExpected) };
  const collected = { fee: 0, bus: 0 }, discount = { fee: 0, bus: 0 };
  (ctx.payments[student.id] || []).forEach(p => {
    if (expected[p.category] === undefined) return;
    if (p.class_at_payment && p.class_at_payment !== student.class_name) return;
    collected[p.category] += Number(p.amount) || 0; discount[p.category] += Number(p.discount) || 0;
  });
  (ctx.discounts[student.id] || []).forEach(d => {
    if (expected[d.applies_to] === undefined) return;
    discount[d.applies_to] += d.mode === 'percentage' ? Math.round(expected[d.applies_to] * (Number(d.value) || 0) / 100) : (Number(d.value) || 0);
  });
  const out = [];
  for (const cat of ['fee', 'bus']) {
    const net = Math.max(expected[cat] - discount[cat], 0);
    if (net <= 0) continue;
    const cfg = ctx.schedule[cat];
    const insts = allocatePaid(buildInstallments(cfg, net, ctx.fallbackDue), collected[cat], today);
    insts.forEach(i => { if (i.outstanding > 0 && i.due) out.push({ cat, id: i.id, label: i.label, due: i.due, outstanding: i.outstanding }); });
  }
  return out;
}
async function loadReminderContext() {
  const [structRows, discRows, payRows, routeRows, ayRows, schedRows, lateRows] = await Promise.all([
    sql`SELECT class_name, fee, bus FROM fee_structure`,
    sql`SELECT student_id, applies_to, mode, value FROM student_discounts WHERE status = 'Approved' AND applies_to IN ('fee','bus')`,
    sql`SELECT student_id, category, amount, discount, class_at_payment FROM payments WHERE category IN ('fee','bus') AND (voided IS NULL OR voided = 0)`,
    sql`SELECT value FROM kv_store WHERE \`key\` = 'transport-routes'`,
    sql`SELECT value FROM kv_store WHERE \`key\` = 'current-academic-year'`,
    sql`SELECT value FROM kv_store WHERE \`key\` = 'fee-schedule'`,
    sql`SELECT value FROM kv_store WHERE \`key\` = 'late-fee-settings'`,
  ]);
  const js = r => { let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } } return v; };
  const struct = {}; structRows.forEach(r => { struct[r.class_name] = r; });
  const group = rows => { const g = {}; rows.forEach(r => { (g[r.student_id] = g[r.student_id] || []).push(r); }); return g; };
  const allSched = js(schedRows) || {};
  let ay = js(ayRows); if (ay && typeof ay === 'object') ay = ay.value || ay.year || ay.name || '';
  if (!ay || !allSched[ay]) { const keys = Object.keys(allSched).sort(); ay = keys.length ? keys[keys.length - 1] : ''; }
  const late = js(lateRows) || {};
  return { struct, discounts: group(discRows), payments: group(payRows), routes: js(routeRows) || [], schedule: allSched[ay] || {}, fallbackDue: late.dueDate || '', ay };
}
// Decides who should get which message today. Does not send anything.
async function planFeeReminders(settings, today) {
  const ctx = await loadReminderContext();
  const students = await sql`SELECT * FROM students WHERE (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL`;
  const plans = [];
  for (const student of students) {
    let insts; try { insts = studentInstallments(student, ctx, today); } catch (e) { console.error('reminder plan failed for', student.id, e.message); continue; }
    if (!insts.length) continue;
    const name = `${student.last_name} ${student.first_name}`;
    const soonDate = isoAddDays(today, settings.leadDays);
    const soon = insts.filter(i => i.due === soonDate);
    const overdue = insts.filter(i => i.due < today);
    const sum = l => Math.round(l.reduce((s, i) => s + i.outstanding, 0) * 100) / 100;
    const labels = l => [...new Set(l.map(i => i.label))].join(', ');
    if (soon.length) {
      plans.push({ student, name, kind: 'fee_soon', ref: soon.map(i => i.cat + ':' + i.id + ':' + i.due).join('|').slice(0, 180), legacy: ['fee_due_before', soonDate],
        title: 'Fee due soon', amount: sum(soon), dueIso: soonDate, wa: 'FEE_DUE_BEFORE',
        body: `${name}'s fee of ${fmtMoneyServer(sum(soon))} (${labels(soon)}) is due on ${dmyServer(soonDate)}.` });
      continue;
    }
    const fresh = overdue.filter(i => isoDiffDays(today, i.due) <= 14);
    if (fresh.length) {
      plans.push({ student, name, kind: 'fee_overdue_first', ref: fresh.map(i => i.cat + ':' + i.id + ':' + i.due).join('|').slice(0, 180), legacy: ['fee_due_after', fresh[0].due],
        title: 'Fee overdue', amount: sum(overdue), dueIso: fresh[0].due, wa: 'FEE_DUE_AFTER',
        body: `${name}'s fee of ${fmtMoneyServer(sum(overdue))} (${labels(overdue)}) was due on ${dmyServer(fresh[0].due)} and is now overdue.` });
      continue;
    }
    if (overdue.length && settings.repeatMax > 0) {
      const oldest = overdue.map(i => i.due).sort()[0];
      const k = Math.floor(isoDiffDays(today, oldest) / settings.repeatEveryDays);
      if (k >= 1 && k <= settings.repeatMax) {
        plans.push({ student, name, kind: 'fee_overdue_repeat', ref: oldest + ':' + k, title: 'Fee still overdue', amount: sum(overdue), dueIso: oldest, wa: 'FEE_DUE_AFTER',
          body: `Reminder: ${name}'s fee of ${fmtMoneyServer(sum(overdue))} (${labels(overdue)}) is still pending. Please pay at the school office${razorpayConfigured() ? ' or online from the app' : ''}.` });
      }
    }
  }
  return plans;
}
async function alreadySent(plan) {
  const r = await sql`SELECT 1 AS x FROM notification_events WHERE student_id = ${plan.student.id} AND kind = ${plan.kind} AND ref_key = ${plan.ref}`;
  if (r.length) return true;
  if (plan.legacy) {
    const l = await sql`SELECT 1 AS x FROM notification_events WHERE student_id = ${plan.student.id} AND kind = ${plan.legacy[0]} AND ref_key = ${plan.legacy[1]}`;
    if (l.length) return true;
  }
  return false;
}
async function runFeeDueReminders() {
  const settings = await readReminderSettings();
  if (!settings.enabled) return { sent: 0, skipped: 'off' };
  const today = todayInSchoolTz();
  const plans = await planFeeReminders(settings, today);
  let sent = 0;
  for (const plan of plans) {
    try {
      if (!(await insertNotificationEventIfNew(plan.student.id, plan.kind, plan.ref))) continue; // already sent for this installment
      if (plan.legacy && (await sql`SELECT 1 AS x FROM notification_events WHERE student_id = ${plan.student.id} AND kind = ${plan.legacy[0]} AND ref_key = ${plan.legacy[1]}`).length) continue;
      await sendPushToStudent(plan.student.id, { title: plan.title, body: plan.body, tag: 'fee-due', url: '/' });
      if (whatsappConfigured()) {
        const phone = getStudentParentPhone(plan.student);
        if (phone) await sendWhatsAppTemplate(phone, plan.wa, [plan.name, fmtMoneyServer(plan.amount), dmyServer(plan.dueIso)]);
      }
      sent++;
    } catch (err) { console.error('fee reminder failed for student', plan.student.id, err); }
  }
  return { sent };
}
// Checked hourly; runs once per school day, from `sendHour` onward (so messages go out in the morning, not at 3 am).
let lastFeeReminderRunDate = null;
async function feeReminderTick() {
  const today = todayInSchoolTz();
  if (lastFeeReminderRunDate === today) return;
  const settings = await readReminderSettings();
  const hour = Number(new Date().toLocaleString('en-GB', { timeZone: SCHOOL_TZ, hour: '2-digit', hour12: false })) % 24;
  if (hour < settings.sendHour) return;
  lastFeeReminderRunDate = today;
  await runFeeDueReminders().catch(err => console.error('runFeeDueReminders failed:', err));
}
setInterval(feeReminderTick, 60 * 60 * 1000);
setTimeout(feeReminderTick, 120 * 1000); // after first-boot table creation has finished
const REMINDER_ROLES = ['Admin'];
app.get('/api/fee-reminders/settings', async (req, res) => {
  if (!req.authUser || !REMINDER_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin can use this.' });
  return res.status(200).json({ settings: await readReminderSettings(), whatsapp: whatsappConfigured(), push: webPushConfigured() });
});
app.put('/api/fee-reminders/settings', async (req, res) => {
  if (!req.authUser || !REMINDER_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin can use this.' });
  const s = normalizeReminderSettings(req.body);
  await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('fee-reminder-settings', ${JSON.stringify(s)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
  return res.status(200).json({ settings: s });
});
// Dry run: who would be reminded today (nothing is sent, nothing is recorded).
app.get('/api/fee-reminders/preview', async (req, res) => {
  try {
    if (!req.authUser || !REMINDER_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin can use this.' });
    const settings = { ...(await readReminderSettings()) };
    const q = req.query || {};
    if (q.repeatMax !== undefined) settings.repeatMax = normalizeReminderSettings({ repeatMax: q.repeatMax }).repeatMax;
    const plans = [];
    for (const p of await planFeeReminders(settings, todayInSchoolTz())) if (!(await alreadySent(p))) plans.push(p);
    const by = k => plans.filter(p => p.kind === k).length;
    return res.status(200).json({
      today: todayInSchoolTz(), enabled: settings.enabled, total: plans.length,
      soon: by('fee_soon'), overdue: by('fee_overdue_first'), repeat: by('fee_overdue_repeat'),
      sample: plans.slice(0, 15).map(p => ({ name: p.name, className: p.student.class_name, kind: p.kind, message: p.body })),
    });
  } catch (err) { console.error('reminder preview error:', err); return res.status(500).json({ error: 'Could not prepare the preview.' }); }
});

// ---------- Study material (teacher uploads, students VIEW only) ----------
// Files are stored in the database (like homework attachments). Students/Parents get them only through the
// authenticated /file route, shown inline (never as an attachment) with no-store caching; the portal draws PDFs/images
// onto a watermarked canvas so there is no Download button or direct file to save. A determined person can still
// photograph the screen — the watermark (name + admission no.) is what discourages sharing.
const MATERIAL_MIMES = { 'application/pdf': 'pdf', 'image/png': 'image', 'image/jpeg': 'image', 'image/webp': 'image', 'video/mp4': 'video', 'video/webm': 'video' };
const MATERIAL_MAX_BYTES = 8 * 1024 * 1024;
function materialMagicOk(mime, buf) {
  if (mime === 'application/pdf') return buf.slice(0, 5).toString('latin1') === '%PDF-';
  if (mime === 'image/png') return buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8;
  if (mime === 'image/webp') return buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP';
  if (mime === 'video/mp4') return buf.slice(4, 8).toString('latin1') === 'ftyp';
  if (mime === 'video/webm') return buf.slice(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return false;
}
const MATERIAL_MGR = ['Admin', 'Principal'];
function materialDay(v) {
  if (!v) return '';
  if (v instanceof Date) return isNaN(v) ? '' : v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
  return String(v).slice(0, 10);
}
function materialMeta(r) {
  return { id: r.id, className: r.class_name, section: r.section || '', subject: r.subject || '', title: r.title, description: r.description || '',
    fileName: r.file_name, mime: r.mime, kind: MATERIAL_MIMES[r.mime] || 'file', size: r.size_bytes, staffId: r.staff_id || '', staffName: r.staff_name || '',
    visibleFrom: materialDay(r.visible_from), createdAt: r.created_at };
}
async function materialCanSee(req, r) {
  const role = req.authUser && req.authUser.role;
  if (MATERIAL_MGR.includes(role)) return true;
  if (role === 'Teacher') { const sc = await getTeacherScope(req.authUser.id); return !!sc.staffId && r.staff_id === sc.staffId; }
  if (PARENT_LOGIN_ROLES.includes(role)) {
    const s = await getLinkedStudent(req.authUser.id); if (!s) return false;
    if (s.class_name !== r.class_name || (r.section && s.section !== r.section)) return false;
    const vf = materialDay(r.visible_from);
    return !vf || vf <= todayInSchoolTz();
  }
  return false;
}
app.get('/api/study-material', async (req, res) => {
  try {
    const role = req.authUser && req.authUser.role; if (!role) return res.status(401).json({ error: 'Please sign in.' });
    let rows;
    if (MATERIAL_MGR.includes(role)) rows = await sql`SELECT id, class_name, section, subject, title, description, file_name, mime, size_bytes, staff_id, staff_name, visible_from, created_at FROM study_material WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 500`;
    else if (role === 'Teacher') {
      const sc = await getTeacherScope(req.authUser.id); if (!sc.staffId) return res.status(200).json([]);
      rows = await sql`SELECT id, class_name, section, subject, title, description, file_name, mime, size_bytes, staff_id, staff_name, visible_from, created_at FROM study_material WHERE deleted_at IS NULL AND staff_id = ${sc.staffId} ORDER BY created_at DESC LIMIT 500`;
    } else if (PARENT_LOGIN_ROLES.includes(role)) {
      const s = await getLinkedStudent(req.authUser.id); if (!s) return res.status(200).json([]);
      const today = todayInSchoolTz();
      rows = await sql`SELECT id, class_name, section, subject, title, description, file_name, mime, size_bytes, staff_id, staff_name, visible_from, created_at FROM study_material WHERE deleted_at IS NULL AND class_name = ${s.class_name} AND (section = '' OR section IS NULL OR section = ${s.section}) AND (visible_from IS NULL OR visible_from <= ${today}) ORDER BY created_at DESC LIMIT 500`;
    } else return res.status(403).json({ error: 'You do not have permission to access this.' });
    return res.status(200).json(rows.map(materialMeta));
  } catch (err) { console.error('study-material list error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/study-material', async (req, res) => {
  try {
    const role = req.authUser && req.authUser.role;
    if (!role || !(MATERIAL_MGR.includes(role) || role === 'Teacher')) return res.status(403).json({ error: 'You do not have permission to upload study material.' });
    if (await tpBlocked(req, res, 'studyMaterial', 'Study material')) return;
    const b = req.body || {};
    const className = String(b.className || '').trim(), section = String(b.section || '').trim(), subject = String(b.subject || '').trim();
    const title = String(b.title || '').trim().slice(0, 200);
    if (!className || !subject || !title) return res.status(400).json({ error: 'Please choose the class, subject and give a title.' });
    let staffId = null, staffName = req.authUser.name || req.authUser.username || '';
    if (role === 'Teacher') {
      const sc = await getTeacherScope(req.authUser.id);
      if (!sc.staffId) return res.status(403).json({ error: 'Your login is not linked to a staff profile yet.' });
      if (!sc.subjectSections.some(x => x.className === className && x.subject === subject && (!section || x.section === section))) return res.status(403).json({ error: 'You can only upload for the classes and subjects you teach.' });
      staffId = sc.staffId;
    }
    const mime = String(b.mime || '').toLowerCase();
    if (!MATERIAL_MIMES[mime]) return res.status(400).json({ error: 'Please upload a PDF, picture (PNG/JPG/WebP) or video (MP4/WebM). Convert Word or PowerPoint files to PDF first.' });
    const m = /^data:[^;]+;base64,(.+)$/s.exec(String(b.dataUrl || ''));
    if (!m) return res.status(400).json({ error: 'The file could not be read. Please try again.' });
    const buf = Buffer.from(m[1], 'base64');
    if (!buf.length || buf.length > MATERIAL_MAX_BYTES) return res.status(400).json({ error: 'File is too large. The limit is 8 MB — compress the PDF or video and try again.' });
    if (!materialMagicOk(mime, buf)) return res.status(400).json({ error: 'This file does not look like a valid ' + MATERIAL_MIMES[mime] + '.' });
    const vf = /^\d{4}-\d{2}-\d{2}$/.test(String(b.visibleFrom || '')) ? b.visibleFrom : null;
    const id = 'sm_' + crypto.randomBytes(8).toString('hex');
    await sql`INSERT INTO study_material (id, class_name, section, subject, title, description, file_name, mime, size_bytes, file_data, staff_id, staff_name, visible_from)
      VALUES (${id}, ${className}, ${section}, ${subject}, ${title}, ${String(b.description || '').trim().slice(0, 1000)}, ${String(b.fileName || 'file').slice(0, 200)}, ${mime}, ${buf.length}, ${m[1]}, ${staffId}, ${staffName}, ${vf})`;
    res.status(201).json({ id });
    // tell the class (best effort, after replying)
    (async () => {
      try {
        if (vf && vf > todayInSchoolTz()) return;
        const kids = section ? await sql`SELECT id FROM students WHERE class_name = ${className} AND section = ${section} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL`
                              : await sql`SELECT id FROM students WHERE class_name = ${className} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL`;
        for (const k of kids) await sendPushToStudent(k.id, { title: 'New study material', body: `${subject}: ${title}`, tag: 'study-material', url: '/' });
      } catch (e) { console.error('study-material notify failed', e); }
    })();
  } catch (err) { console.error('study-material upload error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.delete('/api/study-material/:id', async (req, res) => {
  try {
    const rows = await sql`SELECT id, staff_id FROM study_material WHERE id = ${req.params.id} AND deleted_at IS NULL`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    const role = req.authUser && req.authUser.role;
    let ok = MATERIAL_MGR.includes(role);
    if (!ok && role === 'Teacher') { const sc = await getTeacherScope(req.authUser.id); ok = !!sc.staffId && rows[0].staff_id === sc.staffId; }
    if (!ok) return res.status(403).json({ error: 'You do not have permission to remove this.' });
    await sql`UPDATE study_material SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${req.params.id}`;
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('study-material delete error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/study-material/:id/file', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM study_material WHERE id = ${req.params.id} AND deleted_at IS NULL`;
    if (!rows.length || !req.authUser || !(await materialCanSee(req, rows[0]))) return res.status(404).json({ error: 'Not found.' });
    const r = rows[0]; const buf = Buffer.from(r.file_data, 'base64');
    res.setHeader('Content-Type', r.mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Accept-Ranges', 'bytes');
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      let start = range[1] ? parseInt(range[1], 10) : Math.max(buf.length - parseInt(range[2], 10), 0);
      let end = range[1] && range[2] ? parseInt(range[2], 10) : buf.length - 1;
      end = Math.min(end, buf.length - 1);
      if (start > end || start >= buf.length) { res.setHeader('Content-Range', `bytes */${buf.length}`); return res.status(416).end(); }
      res.status(206); res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`); res.setHeader('Content-Length', end - start + 1);
      return res.end(buf.slice(start, end + 1));
    }
    res.setHeader('Content-Length', buf.length);
    return res.status(200).end(buf);
  } catch (err) { console.error('study-material file error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Privacy & consent (data-protection) ----------
// A school-wide switch (OFF by default) that asks each child's parent to read the privacy notice and tick what they agree to.
// Every answer is saved as a new row in consent_history (rows are only ever added, never changed), so there is a full audit trail.
// Nothing here blocks fees, marks or attendance: it only records answers and reminds people.
const CONSENT_KEY = 'consent-settings';
const CONSENT_PURPOSES = [
  { id: 'core', required: true, label: 'My child\'s information may be used for school records, attendance, marks, fees and school messages.',
    labelTe: 'పాఠశాల రికార్డులు, హాజరు, మార్కులు, ఫీజులు మరియు పాఠశాల సందేశాల కోసం నా బిడ్డ సమాచారాన్ని ఉపయోగించడానికి నేను అంగీకరిస్తున్నాను.' },
  { id: 'notify', required: false, label: 'The school may send app notifications to this phone.',
    labelTe: 'ఈ ఫోన్‌కు పాఠశాల నోటిఫికేషన్లు పంపడానికి నేను అంగీకరిస్తున్నాను.' },
  { id: 'photoWeb', required: false, label: 'My child\'s photo may be used on the school website and notice boards.',
    labelTe: 'పాఠశాల వెబ్‌సైట్ మరియు నోటీసు బోర్డులపై నా బిడ్డ ఫోటో ఉపయోగించడానికి నేను అంగీకరిస్తున్నాను.' },
  { id: 'health', required: false, label: 'I am giving health and blood-group details so the school can help in an emergency.',
    labelTe: 'అత్యవసర పరిస్థితుల్లో సహాయం కోసం ఆరోగ్య మరియు రక్త గ్రూపు వివరాలను ఇవ్వడానికి నేను అంగీకరిస్తున్నాను.' },
];
const CONSENT_NOTICE_EN = [
  'How {school} uses your child\'s information',
  'Who we are: {school} is responsible for your child\'s information. Our school software is run for us by SVM EdTech, who may only use the information on our instructions.',
  'What we collect: your child\'s name, date of birth, photo, class and admission number; parents\' names, phone numbers and address; attendance; exam marks; fee payments; bus and hostel details if used; and, only where you choose to give them, Aadhaar number, caste, religion, blood group and health notes.',
  'Why: to admit and teach your child, record attendance and marks, collect fees, run transport and hostel, send you school messages and notifications, and meet government and board requirements. We do not use it for advertising, and we do not track or profile your child.',
  'Who sees it: school staff, only the parts their job needs; our software company SVM EdTech, which stores it securely; and government bodies or boards where the law requires. We never sell it.',
  'How long we keep it: while your child studies here and afterwards for as long as the law and our retention schedule require.',
  'Your rights: you can ask to see, correct, complete or delete your child\'s information, and withdraw your consent, at any time. Contact {officer}. If you are not satisfied you may complain to the Data Protection Board of India.',
  'If something goes wrong: if your child\'s information is lost or seen by someone it should not be, we will tell you without delay.',
].join('\n\n');
const CONSENT_NOTICE_TE = [
  '{school} మీ బిడ్డ సమాచారాన్ని ఎలా ఉపయోగిస్తుంది',
  'మేము ఎవరు: మీ బిడ్డ సమాచారానికి {school} బాధ్యత వహిస్తుంది. మా పాఠశాల సాఫ్ట్‌వేర్‌ను SVM EdTech మా కోసం నిర్వహిస్తుంది; వారు మా సూచనల ప్రకారం మాత్రమే సమాచారాన్ని ఉపయోగించగలరు.',
  'మేము ఏమి సేకరిస్తాము: మీ బిడ్డ పేరు, పుట్టిన తేదీ, ఫోటో, తరగతి మరియు అడ్మిషన్ నంబర్; తల్లిదండ్రుల పేర్లు, ఫోన్ నంబర్లు, చిరునామా; హాజరు; పరీక్ష మార్కులు; ఫీజు చెల్లింపులు; బస్సు, హాస్టల్ వివరాలు (వాడితే); మీరు ఇవ్వాలనుకుంటే మాత్రమే ఆధార్ నంబర్, కులం, మతం, రక్త గ్రూపు, ఆరోగ్య వివరాలు.',
  'ఎందుకు: మీ బిడ్డకు అడ్మిషన్ ఇవ్వడానికి, బోధించడానికి, హాజరు మరియు మార్కులు నమోదు చేయడానికి, ఫీజులు వసూలు చేయడానికి, రవాణా మరియు హాస్టల్ నిర్వహణకు, పాఠశాల సందేశాలు పంపడానికి, ప్రభుత్వ మరియు బోర్డు నిబంధనలు పాటించడానికి. దీనిని ప్రకటనల కోసం ఉపయోగించము; మీ బిడ్డను ట్రాక్ చేయము.',
  'ఎవరు చూస్తారు: పాఠశాల సిబ్బంది (వారి పనికి అవసరమైన భాగాలు మాత్రమే); సమాచారాన్ని భద్రంగా నిల్వ చేసే మా సాఫ్ట్‌వేర్ సంస్థ SVM EdTech; చట్టం కోరినప్పుడు ప్రభుత్వ సంస్థలు లేదా బోర్డులు. మేము దీనిని ఎప్పుడూ అమ్మము.',
  'ఎంతకాలం ఉంచుతాము: మీ బిడ్డ ఇక్కడ చదివినంత కాలం, ఆ తర్వాత చట్టం మరియు మా నిలుపుదల షెడ్యూల్ కోరినంత కాలం.',
  'మీ హక్కులు: మీ బిడ్డ సమాచారాన్ని చూడమని, సరిదిద్దమని, పూర్తి చేయమని లేదా తొలగించమని కోరవచ్చు, మరియు ఎప్పుడైనా మీ సమ్మతిని ఉపసంహరించుకోవచ్చు. సంప్రదించండి: {officer}. మీకు సంతృప్తి లేకపోతే డేటా ప్రొటెక్షన్ బోర్డ్ ఆఫ్ ఇండియాకు ఫిర్యాదు చేయవచ్చు.',
  'ఏదైనా తప్పు జరిగితే: మీ బిడ్డ సమాచారం పోయినా లేదా చూడకూడని వారు చూసినా, ఆలస్యం లేకుండా మీకు తెలియజేస్తాము.',
].join('\n\n');
function consentDefaults() {
  return { enabled: false, mode: 'remind', maxSkips: 3, startDate: '', version: 1,
    school: { name: '', address: '' }, officer: { name: '', phone: '', email: '' },
    noticeEn: CONSENT_NOTICE_EN, noticeTe: CONSENT_NOTICE_TE, purposes: CONSENT_PURPOSES.map(p => ({ ...p })) };
}
function consentNormalize(b) {
  const d = consentDefaults(); b = (b && typeof b === 'object') ? b : {};
  const str = (x, n, def) => (typeof x === 'string' ? x.trim().slice(0, n) : def);
  const sc = b.school || {}, of = b.officer || {};
  let purposes = Array.isArray(b.purposes) ? b.purposes.map(p => ({
    id: String((p && p.id) || '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 30),
    label: str(p && p.label, 400, ''), labelTe: str(p && p.labelTe, 600, ''), required: !!(p && p.required) })).filter(p => p.id && p.label) : d.purposes;
  const seen = new Set(); purposes = purposes.filter(p => !seen.has(p.id) && seen.add(p.id)).slice(0, 8);
  if (!purposes.some(p => p.id === 'core')) purposes.unshift({ ...d.purposes[0] });
  purposes.forEach(p => { if (p.id === 'core') p.required = true; else p.required = false; if (!p.labelTe) p.labelTe = p.label; });
  const mode = ['remind', 'skip', 'required'].includes(b.mode) ? b.mode : 'remind';
  const maxSkips = Math.max(1, Math.min(10, parseInt(b.maxSkips, 10) || 3));
  return { enabled: b.enabled === true, mode, maxSkips,
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.startDate || '')) ? b.startDate : '',
    version: Math.max(1, parseInt(b.version, 10) || 1),
    school: { name: str(sc.name, 200, ''), address: str(sc.address, 400, '') },
    officer: { name: str(of.name, 120, ''), phone: str(of.phone, 40, ''), email: str(of.email, 120, '') },
    noticeEn: str(b.noticeEn, 8000, d.noticeEn) || d.noticeEn, noticeTe: str(b.noticeTe, 10000, d.noticeTe) || d.noticeTe, purposes };
}
let _consentCache = { at: 0, v: null }, _consentTables = false;
async function consentEnsureTables() {
  if (_consentTables) return;
  await sql`CREATE TABLE IF NOT EXISTS consent_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, student_id VARCHAR(191), user_id VARCHAR(191), status VARCHAR(20) NOT NULL,
    notice_version INT NOT NULL DEFAULT 1, purposes TEXT, method VARCHAR(20) NOT NULL DEFAULT 'app',
    recorded_by_name TEXT, recorded_by_role VARCHAR(40), ip VARCHAR(64), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
  await createIndexIfMissing('idx_consent_student', 'consent_history', 'student_id, id');
  await createIndexIfMissing('idx_consent_user', 'consent_history', 'user_id, status');
  _consentTables = true;
}
async function consentSettings() {
  if (_consentCache.v && Date.now() - _consentCache.at < 5000) return _consentCache.v;
  let v = null;
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${CONSENT_KEY}`; v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v); } catch (_) { v = null; }
  _consentCache = { at: Date.now(), v: consentNormalize(v) };
  return _consentCache.v;
}
const consentFill = (txt, s) => String(txt || '').split('{school}').join(s.school.name || 'the school').split('{officer}').join(
  [s.officer.name, s.officer.phone, s.officer.email].filter(Boolean).join(', ') || 'the school office');
function consentStarted(s) { return s.enabled && (!s.startDate || s.startDate <= localDateStrServer()); }
function localDateStrServer() { const d = new Date(Date.now() + 5.5 * 3600000); return d.toISOString().slice(0, 10); }
const CONSENT_ANSWERED = ['given', 'paper', 'declined', 'withdrawn'];
async function consentLatest(studentIds) {
  const out = new Map(); if (!studentIds.length) return out;
  await consentEnsureTables();
  const ph = studentIds.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await sql.query(`SELECT h.* FROM consent_history h JOIN (SELECT student_id, MAX(id) AS mid FROM consent_history
    WHERE status IN ('given','paper','declined','withdrawn') AND student_id IN (${ph}) GROUP BY student_id) m ON h.id = m.mid`, studentIds);
  rows.forEach(r => out.set(r.student_id, r));
  return out;
}
const consentIsAnswered = (row, s) => !!row && Number(row.notice_version) >= s.version;
async function consentKidsOfUser(userId) {
  const u = await sql`SELECT linked_student_id, sibling_ids FROM users WHERE id = ${userId} AND deleted_at IS NULL`;
  if (!u.length) return [];
  let ids = u[0].linked_student_id ? [String(u[0].linked_student_id)] : [];
  if (await siblingsEnabled()) parseSibs(u[0].sibling_ids).forEach(x => { if (!ids.includes(x)) ids.push(x); });
  if (!ids.length) return [];
  const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await sql.query(`SELECT id, first_name, last_name, class_name, section FROM students WHERE id IN (${ph}) AND deleted_at IS NULL`, ids);
  const by = new Map(rows.map(r => [r.id, r]));
  return ids.filter(id => by.has(id)).map(id => { const r = by.get(id); return { id, name: ((r.last_name || '') + ' ' + (r.first_name || '')).trim(), className: r.class_name, section: r.section }; });
}
function consentParse(v) { try { const o = JSON.parse(v || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; } }
function consentIsParent(req) { return !!(req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role)); }
async function consentInsert(studentId, userId, status, s, purposes, method, req) {
  await sql`INSERT INTO consent_history (student_id, user_id, status, notice_version, purposes, method, recorded_by_name, recorded_by_role, ip)
    VALUES (${studentId}, ${userId || ''}, ${status}, ${s.version}, ${JSON.stringify(purposes || {})}, ${method}, ${(req.authUser && (req.authUser.name || req.authUser.username)) || ''}, ${(req.authUser && req.authUser.role) || ''}, ${clientIp(req)})`;
}
app.get('/api/consent/settings', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin or Principal can open this.' });
    return res.status(200).json(await consentSettings());
  } catch (err) { console.error('consent settings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/consent/settings', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role) || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin or Principal can change this.' });
    const old = await consentSettings(); const body = req.body || {};
    const next = consentNormalize(Object.assign({}, body, { version: old.version }));
    const changed = next.noticeEn !== old.noticeEn || next.noticeTe !== old.noticeTe || JSON.stringify(next.purposes) !== JSON.stringify(old.purposes);
    if (changed || body.reaskAll === true) next.version = old.version + 1;
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES (${CONSENT_KEY}, ${JSON.stringify(next)}) ON DUPLICATE KEY UPDATE value = VALUES(value)`;
    _consentCache = { at: 0, v: null };
    auditNote(req.authUser.name, req.authUser.role, 'PUT', 'consent-settings', CONSENT_KEY, `${next.enabled ? 'ON' : 'OFF'} mode=${next.mode} version=${next.version}`, clientIp(req));
    return res.status(200).json(next);
  } catch (err) { console.error('consent settings save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// The parent's own view: is the screen due, what to show, what they answered before.
app.get('/api/consent/me', async (req, res) => {
  try {
    if (!consentIsParent(req)) return res.status(200).json({ enabled: false });
    const s = await consentSettings();
    if (!consentStarted(s) || req.authUser.impersonatedBy) return res.status(200).json({ enabled: false });
    await consentEnsureTables();
    const kids = await consentKidsOfUser(req.authUser.id);
    if (!kids.length) return res.status(200).json({ enabled: false });
    const latest = await consentLatest(kids.map(k => k.id));
    const children = kids.map(k => { const r = latest.get(k.id); return { ...k, status: r ? r.status : '', answered: consentIsAnswered(r, s), purposes: r ? consentParse(r.purposes) : {}, at: r ? r.created_at : null, method: r ? r.method : '' }; });
    const due = children.some(c => !c.answered);
    let skipsLeft = null;
    if (s.mode === 'skip') { const c = await sql`SELECT COUNT(*) AS n FROM consent_history WHERE user_id = ${req.authUser.id} AND status = 'skipped' AND notice_version = ${s.version}`; skipsLeft = Math.max(0, s.maxSkips - Number(c[0].n)); }
    return res.status(200).json({ enabled: true, due, mode: s.mode, skipsLeft, version: s.version, school: s.school, officer: s.officer,
      noticeEn: consentFill(s.noticeEn, s), noticeTe: consentFill(s.noticeTe, s), purposes: s.purposes, children });
  } catch (err) { console.error('consent me error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/consent/answer', async (req, res) => {
  try {
    if (!consentIsParent(req) || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the parent can answer this.' });
    const s = await consentSettings(); if (!consentStarted(s)) return res.status(409).json({ error: 'Consent is not switched on.' });
    const b = req.body || {}; const status = ['given', 'declined', 'withdrawn'].includes(b.status) ? b.status : '';
    if (!status) return res.status(400).json({ error: 'Unknown answer.' });
    const kids = await consentKidsOfUser(req.authUser.id); const ok = new Set(kids.map(k => k.id));
    const ids = [...new Set((Array.isArray(b.studentIds) ? b.studentIds : []).map(String))].filter(id => ok.has(id));
    if (!ids.length) return res.status(400).json({ error: 'Please choose a child.' });
    const given = {}; s.purposes.forEach(p => { given[p.id] = status === 'given' ? !!(b.purposes && b.purposes[p.id]) : false; });
    if (status === 'given' && s.purposes.some(p => p.required && !given[p.id])) return res.status(400).json({ error: 'Please tick the first box to agree, or choose "I do not agree".' });
    await consentEnsureTables();
    for (const id of ids) await consentInsert(id, req.authUser.id, status, s, given, 'app', req);
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'consent', ids.join(','), `${status} v${s.version}`, clientIp(req));
    res.status(200).json({ ok: true });
    if (status !== 'given') notifyUsersByRole(['Admin', 'Principal'], { title: status === 'declined' ? 'A parent did not agree to the privacy notice' : 'A parent withdrew consent',
      body: kids.filter(k => ids.includes(k.id)).map(k => `${k.name} (${k.className} ${k.section})`).join(', '), tag: 'consent', url: '/' }).catch(() => {});
  } catch (err) { console.error('consent answer error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/consent/skip', async (req, res) => {
  try {
    if (!consentIsParent(req) || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Not available.' });
    const s = await consentSettings(); if (!consentStarted(s)) return res.status(200).json({ ok: true });
    if (s.mode === 'required') return res.status(403).json({ error: 'The school asks every parent to answer this before continuing.' });
    await consentEnsureTables();
    if (s.mode === 'skip') {
      const c = await sql`SELECT COUNT(*) AS n FROM consent_history WHERE user_id = ${req.authUser.id} AND status = 'skipped' AND notice_version = ${s.version}`;
      if (Number(c[0].n) >= s.maxSkips) return res.status(403).json({ error: 'You have used all your "ask me later" choices. Please answer now.' });
    }
    await consentInsert('', req.authUser.id, 'skipped', s, {}, 'app', req);
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('consent skip error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin / Principal (and a class teacher for their own class): who has answered, who has not.
async function consentStatusRows(req) {
  const s = await consentSettings(); await consentEnsureTables();
  let scope = null;
  if (req.authUser.role === 'Teacher') { const sc = await getTeacherScope(req.authUser.id); if (!sc.classTeacherOf) return { s, rows: [], noClass: true }; scope = sc.classTeacherOf; }
  else if (!MATERIAL_MGR.includes(req.authUser.role)) return null;
  // Sort only the narrow columns (sorting the big "extra" column ran the database out of sort memory on a full school); fetch "extra" separately.
  const kids = await sql`SELECT id, first_name, last_name, class_name, section, admission_no FROM students
    WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active') ORDER BY class_name, section, first_name, last_name`;
  const extras = new Map((await sql`SELECT id, extra FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`).map(r => [r.id, r.extra]));
  kids.forEach(k => { k.extra = extras.get(k.id); });
  const list = kids.filter(k => !scope || (k.class_name === scope.className && k.section === scope.section));
  const latest = await consentLatest(list.map(k => k.id));
  const us = await sql`SELECT u.id, u.linked_student_id AS sid, u.first_login_at, u.last_login_at, (SELECT COUNT(*) FROM push_subscriptions p WHERE p.user_id = u.id) AS devices
    FROM users u WHERE u.deleted_at IS NULL AND u.role IN ('Student', 'Parent') AND u.linked_student_id IS NOT NULL AND u.linked_student_id <> ''`;
  const bySid = new Map(); us.forEach(u => { const cur = bySid.get(u.sid); if (!cur || Number(u.devices) > Number(cur.devices) || (u.first_login_at && !cur.first_login_at)) bySid.set(u.sid, u); });
  const fam = await sql`SELECT id, sibling_ids FROM users WHERE sibling_ids IS NOT NULL AND sibling_ids <> '' AND deleted_at IS NULL`;
  fam.forEach(f => { const u = us.find(x => x.id === f.id); if (u) parseSibs(f.sibling_ids).forEach(sid => { if (!bySid.has(sid)) bySid.set(sid, u); }); });
  const rem = await sql`SELECT student_id, MAX(created_at) AS at FROM consent_history WHERE status = 'reminded' GROUP BY student_id`;
  const remBy = new Map(rem.map(r => [r.student_id, r.at]));
  const rows = list.map(k => {
    let extra = k.extra; if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (_) { extra = {}; } } extra = extra || {};
    const r = latest.get(k.id), u = bySid.get(k.id);
    const status = !r ? 'pending' : !consentIsAnswered(r, s) ? 'outdated' : (r.status === 'paper' ? 'paper' : r.status);
    return { studentId: k.id, name: ((k.last_name || '') + ' ' + (k.first_name || '')).trim(), className: k.class_name, section: k.section, admissionNo: k.admission_no || '',
      status, method: r ? r.method : '', at: r ? r.created_at : null, by: r ? r.recorded_by_name : '', version: r ? Number(r.notice_version) : 0, purposes: r ? consentParse(r.purposes) : {},
      phone: extra.fatherPhone || extra.motherPhone || extra.guardianPhone || extra.parentPhone || '', hasLogin: !!u, signedIn: !!(u && u.first_login_at), notifications: !!(u && Number(u.devices) > 0),
      remindedAt: remBy.get(k.id) || null };
  });
  return { s, rows };
}
app.get('/api/consent/status', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
    const r = await consentStatusRows(req); if (!r) return res.status(403).json({ error: 'You do not have permission to open this.' });
    const count = {}; r.rows.forEach(x => { count[x.status] = (count[x.status] || 0) + 1; });
    return res.status(200).json({ enabled: r.s.enabled, started: consentStarted(r.s), version: r.s.version, total: r.rows.length, count, rows: r.rows, noClass: !!r.noClass, purposes: r.s.purposes });
  } catch (err) { console.error('consent status error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Office staff record a paper form: Admin / Principal only.
app.post('/api/consent/paper', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role) || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin or Principal can record paper forms.' });
    const s = await consentSettings(); await consentEnsureTables();
    const b = req.body || {}; const ids = [...new Set((Array.isArray(b.studentIds) ? b.studentIds : []).map(String))].slice(0, 2000);
    if (!ids.length) return res.status(400).json({ error: 'Please choose at least one child.' });
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const valid = new Set((await sql.query(`SELECT id FROM students WHERE id IN (${ph}) AND deleted_at IS NULL`, ids)).map(r => r.id));
    const given = {}; s.purposes.forEach(p => { given[p.id] = p.required ? true : !!(b.purposes && b.purposes[p.id]); });
    let n = 0; for (const id of ids) { if (!valid.has(id)) continue; await consentInsert(id, '', 'paper', s, given, 'paper', req); n++; }
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'consent-paper', ids.slice(0, 20).join(','), `${n} paper form(s) recorded v${s.version}`, clientIp(req));
    return res.status(200).json({ ok: true, recorded: n });
  } catch (err) { console.error('consent paper error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Remind parents who have not answered (app notification; at most one reminder per child per day).
app.post('/api/consent/remind', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role) || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin or Principal can send reminders.' });
    const s = await consentSettings(); if (!consentStarted(s)) return res.status(409).json({ error: 'Switch consent on first.' });
    const r = await consentStatusRows(req); const want = new Set((Array.isArray((req.body || {}).studentIds) ? req.body.studentIds : []).map(String));
    const pending = r.rows.filter(x => ['pending', 'outdated'].includes(x.status) && (!want.size || want.has(x.studentId)));
    const out = { reminded: 0, withDevice: 0, noLogin: 0, tooSoon: 0 };
    for (const x of pending) {
      if (!x.hasLogin) { out.noLogin++; continue; }
      if (x.remindedAt && Date.now() - new Date(x.remindedAt).getTime() < 20 * 3600000) { out.tooSoon++; continue; }
      await sendPushToStudent(x.studentId, { title: 'Please read the school privacy notice', body: `Open the app and tick your answer for ${x.name}. It takes one minute.`, tag: 'consent', url: '/' }).catch(() => {});
      await consentInsert(x.studentId, '', 'reminded', s, {}, 'app', req);
      out.reminded++; if (x.notifications) out.withDevice++;
    }
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'consent-remind', '', `reminded ${out.reminded}`, clientIp(req));
    return res.status(200).json(out);
  } catch (err) { console.error('consent remind error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/consent/history/:studentId', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin or Principal can open this.' });
    await consentEnsureTables();
    const rows = await sql`SELECT status, notice_version, purposes, method, recorded_by_name, recorded_by_role, created_at FROM consent_history WHERE student_id = ${req.params.studentId} AND status <> 'skipped' ORDER BY id DESC LIMIT 100`;
    return res.status(200).json(rows.map(r => ({ status: r.status, version: Number(r.notice_version), purposes: consentParse(r.purposes), method: r.method, by: r.recorded_by_name, role: r.recorded_by_role, at: r.created_at })));
  } catch (err) { console.error('consent history error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Staff sign-in activity for the Users & Roles screen (Admin only).
app.get('/api/users/activity', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can open this.' });
    const rows = await sql`SELECT id, last_login_at, last_seen_at, twofa_method FROM users WHERE deleted_at IS NULL AND role NOT IN ('Student', 'Parent')`;
    const iso = d => d ? new Date(d).toISOString() : '';
    return res.status(200).json(rows.map(r => ({ id: r.id, lastLogin: iso(r.last_login_at), lastSeen: iso(r.last_seen_at), twofa: r.twofa_method || '' })));
  } catch (err) { console.error('users activity error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- UPI payment claims (parents pay by QR, the office verifies, a receipt is issued) ----------
// Nothing is marked paid on a parent's word. A claim needs a 12-digit UTR (unique across the whole school), is checked by the
// office against the bank credit, and only then becomes a normal fee receipt (once only, under a lock).
// The optional UPI charge (a flat or percentage convenience fee) is set by the Admin and recomputed on the server.
const UPI_KEY = 'upi-settings';
const UPI_STAFF = ['Admin', 'Principal', 'Accountant'];
function upiDefaults() {
  return { enabled: false, upiId: '', payeeName: '', qr: '', qrLink: '', instructions: '', requireScreenshot: false, autoAmount: false, maxAgeDays: 10,
    charge: { mode: 'none', percent: 0, flat: 0, min: 0, max: 0, freeUpTo: 0, label: 'UPI charge', effectiveFrom: '', reason: '' }, changes: [] };
}
function upiCalcCharge(fee, charge, onDate) {
  const c = charge || {}; fee = Number(fee) || 0;
  if (!c.mode || c.mode === 'none' || fee <= 0) return 0;
  if (c.effectiveFrom && onDate && String(onDate) < c.effectiveFrom) return 0;
  if (Number(c.freeUpTo) > 0 && fee <= Number(c.freeUpTo)) return 0;
  let v = c.mode === 'percent' ? fee * (Number(c.percent) || 0) / 100 : (Number(c.flat) || 0);
  if (Number(c.min) > 0) v = Math.max(v, Number(c.min));
  if (Number(c.max) > 0) v = Math.min(v, Number(c.max));
  return Math.round(v * 100) / 100;
}
// The link inside the school's own (bank-signed) UPI QR, e.g. upi://pay?pa=name@sbi&pn=...&mc=7407&sign=...  Opening it on a phone behaves exactly like scanning
// that QR. It must pay the same UPI ID and carry NO fixed amount (the parent types the amount, as with the printed QR).
function upiQrLinkProblem(link, upiId) {
  if (!link) return '';
  if (!/^upi:\/\/pay\?[^\s<>"']{5,1500}$/i.test(link)) return 'That does not look like a UPI QR link. It should start with upi://pay?pa=';
  let q; try { q = new URLSearchParams(link.slice(link.indexOf('?') + 1)); } catch (_) { return 'That UPI QR link could not be read.'; }
  const pa = String(q.get('pa') || '').trim().toLowerCase();
  if (!pa) return 'The QR link has no UPI ID in it.';
  if (upiId && pa !== String(upiId).trim().toLowerCase()) return 'The UPI ID inside that QR link (' + pa + ') is different from the UPI ID above. Use the QR of the same account.';
  if (Number(q.get('am')) > 0) return 'That QR link has a fixed amount in it. Use the plain school QR that has no amount.';
  return '';
}
function upiNormalize(b, old) {
  const d = upiDefaults(); b = (b && typeof b === 'object') ? b : {}; const o = old || d;
  const str = (x, n, def) => (typeof x === 'string' ? x.trim().slice(0, n) : def);
  const num = (x, lo, hi, def) => { const n = Number(x); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 100) / 100)) : def; };
  const c = b.charge || {}; const oc = o.charge || d.charge;
  const mode = ['none', 'percent', 'flat'].includes(c.mode) ? c.mode : oc.mode;
  const upiId = str(b.upiId, 100, o.upiId).replace(/\s+/g, '');
  const qr = typeof b.qr === 'string' ? (b.qr === '' ? '' : (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.qr) && b.qr.length <= 700000 ? b.qr : o.qr)) : o.qr;
  const qrLinkRaw = typeof b.qrLink === 'string' ? b.qrLink.trim().slice(0, 1600) : (o.qrLink || '');
  const qrLink = upiQrLinkProblem(qrLinkRaw, upiId) ? '' : qrLinkRaw;
  return { enabled: b.enabled === true, upiId, payeeName: str(b.payeeName, 80, o.payeeName), qr, qrLink, instructions: str(b.instructions, 600, o.instructions),
    requireScreenshot: b.requireScreenshot === true, autoAmount: b.autoAmount === true, maxAgeDays: Math.round(num(b.maxAgeDays, 1, 60, o.maxAgeDays || 10)),
    charge: { mode, percent: num(c.percent, 0, 10, oc.percent), flat: num(c.flat, 0, 1000, oc.flat), min: num(c.min, 0, 1000, oc.min), max: num(c.max, 0, 100000, oc.max), freeUpTo: num(c.freeUpTo, 0, 100000, oc.freeUpTo || 0),
      label: str(c.label, 40, oc.label) || 'UPI charge', effectiveFrom: /^\d{4}-\d{2}-\d{2}$/.test(String(c.effectiveFrom || '')) ? c.effectiveFrom : '', reason: str(c.reason, 200, oc.reason) },
    changes: Array.isArray(o.changes) ? o.changes.slice(0, 30) : [] };
}
let _upiCache = { at: 0, v: null }, _upiTable = false;
async function upiSettings() {
  if (_upiCache.v && Date.now() - _upiCache.at < 5000) return _upiCache.v;
  let v = upiDefaults();
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${UPI_KEY}`; if (r.length) { let x = r[0].value; if (typeof x === 'string') x = JSON.parse(x); v = Object.assign(upiNormalize(x, upiDefaults()), { enabled: !!(x && x.enabled), changes: (x && x.changes) || [] }); } } catch (_) { /* defaults */ }
  _upiCache = { at: Date.now(), v }; return v;
}
async function upiEnsureTable() {
  if (_upiTable) return;
  await sql`CREATE TABLE IF NOT EXISTS upi_claims (
    id VARCHAR(40) PRIMARY KEY, student_id VARCHAR(191) NOT NULL, user_id VARCHAR(191) NOT NULL, user_name TEXT,
    fee_lines TEXT NOT NULL, fee_amount DECIMAL(14,2) NOT NULL, charge_amount DECIMAL(14,2) NOT NULL DEFAULT 0, paid_total DECIMAL(14,2) NOT NULL,
    utr VARCHAR(20) NOT NULL, utr_key VARCHAR(20) NULL, ref_code VARCHAR(12) NOT NULL, paid_on VARCHAR(12) NOT NULL, paid_time VARCHAR(8) NOT NULL DEFAULT '',
    payer_note VARCHAR(300) NOT NULL DEFAULT '', screenshot MEDIUMTEXT NULL, status VARCHAR(12) NOT NULL DEFAULT 'submitted', flags TEXT, bank_check VARCHAR(20) NOT NULL DEFAULT '',
    reviewed_by TEXT, reviewed_role VARCHAR(40), reviewed_at DATETIME NULL, reject_reason VARCHAR(300) NOT NULL DEFAULT '', credited_amount DECIMAL(14,2) NULL, received_total DECIMAL(14,2) NULL,
    receipt_nos TEXT, history TEXT, class_at_payment TEXT, ip VARCHAR(64), created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_upi_utr_key (utr_key), UNIQUE KEY uq_upi_ref (ref_code))`;
  await createIndexIfMissing('idx_upi_claims_status', 'upi_claims', 'status');
  await createIndexIfMissing('idx_upi_claims_student', 'upi_claims', 'student_id');
  _upiTable = true;
}
const upiIsParent = req => !!req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role) && !req.authUser.impersonatedBy;
const upiIsStaff = req => !!req.authUser && UPI_STAFF.includes(req.authUser.role) && !req.authUser.impersonatedBy;
const upiHist = (row, who, what) => { let h = []; try { h = JSON.parse(row.history || '[]'); } catch (_) {} h.push({ at: new Date().toISOString(), by: who, what }); return JSON.stringify(h.slice(-30)); };
const upiParse = (s, def) => { try { const v = JSON.parse(s); return v == null ? def : v; } catch (_) { return def; } };
function upiOut(r, withShot) {
  const lines = upiParse(r.fee_lines, []);
  return { id: r.id, studentId: r.student_id, studentName: r.student_name || '', className: r.class_name || r.class_at_payment || '', section: r.section || '', admissionNo: r.admission_no || '', userName: r.user_name || '',
    lines, feeAmount: Number(r.fee_amount), chargeAmount: Number(r.charge_amount), paidTotal: Number(r.paid_total), utr: r.utr, refCode: r.ref_code, paidOn: r.paid_on, paidTime: r.paid_time, note: r.payer_note,
    status: r.status, flags: upiParse(r.flags, []), bankCheck: r.bank_check, reviewedBy: r.reviewed_by || '', reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : '', rejectReason: r.reject_reason,
    creditedAmount: r.credited_amount == null ? null : Number(r.credited_amount), receivedTotal: r.received_total == null ? null : Number(r.received_total), receiptNos: upiParse(r.receipt_nos, []),
    hasShot: !!Number(r.has_shot), createdAt: new Date(r.created_at).toISOString(), history: withShot ? upiParse(r.history, []) : undefined };
}
const UPI_SELECT = `SELECT c.id, c.student_id, c.user_id, c.user_name, c.fee_lines, c.fee_amount, c.charge_amount, c.paid_total, c.utr, c.ref_code, c.paid_on, c.paid_time, c.payer_note, c.status, c.flags, c.bank_check,
  c.reviewed_by, c.reviewed_at, c.reject_reason, c.credited_amount, c.received_total, c.receipt_nos, c.history, c.class_at_payment, c.created_at, (c.screenshot IS NOT NULL AND c.screenshot <> '') AS has_shot,
  CONCAT(COALESCE(s.last_name, ''), ' ', COALESCE(s.first_name, '')) AS student_name, s.class_name, s.section, s.admission_no
  FROM upi_claims c LEFT JOIN students s ON s.id = c.student_id`;

app.get('/api/upi/settings', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
    const s = await upiSettings();
    if (upiIsStaff(req)) return res.status(200).json(s);
    if (!upiIsParent(req) || !s.enabled) return res.status(200).json({ enabled: false });
    return res.status(200).json({ enabled: true, upiId: s.upiId, payeeName: s.payeeName, qr: s.qr, qrLink: s.qrLink || '', instructions: s.instructions, requireScreenshot: s.requireScreenshot, autoAmount: s.autoAmount === true, maxAgeDays: s.maxAgeDays, charge: s.charge });
  } catch (err) { console.error('upi settings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/upi/settings', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role) || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin or Principal can change this.' });
    const old = await upiSettings(); const body = req.body || {}; const next = upiNormalize(body, old);
    if (next.upiId && !/^[a-zA-Z0-9.\-_]{2,100}@[a-zA-Z0-9]{2,40}$/.test(next.upiId)) return res.status(400).json({ error: 'That UPI ID does not look right. It should look like name@sbi.' });
    if (typeof body.qrLink === 'string' && body.qrLink.trim()) { const pr = upiQrLinkProblem(body.qrLink.trim().slice(0, 1600), next.upiId); if (pr) return res.status(400).json({ error: pr }); }
    if (next.enabled && !next.upiId && !next.qr) return res.status(400).json({ error: 'Add the UPI ID or the QR image before switching this on.' });
    const who = req.authUser.name || req.authUser.role, notes = [];
    if (next.enabled !== old.enabled) notes.push(next.enabled ? 'switched ON' : 'switched OFF');
    if (JSON.stringify(next.charge) !== JSON.stringify(old.charge)) { const c = next.charge; notes.push('charge: ' + (c.mode === 'none' ? 'none' : c.mode === 'percent' ? c.percent + '%' : '₹' + c.flat) + (c.freeUpTo ? ' free up to ₹' + c.freeUpTo : '') + (c.min ? ' min ₹' + c.min : '') + (c.max ? ' max ₹' + c.max : '') + (c.effectiveFrom ? ' from ' + c.effectiveFrom : '') + (c.reason ? ' (' + c.reason + ')' : '')); }
    if (next.upiId !== old.upiId) notes.push('UPI ID changed');
    if (next.qr !== old.qr) notes.push('QR image changed');
    if ((next.qrLink || '') !== (old.qrLink || '')) notes.push(next.qrLink ? 'QR link saved' : 'QR link removed');
    next.changes = (notes.length ? [{ at: new Date().toISOString(), by: who, text: notes.join('; ') }] : []).concat(old.changes || []).slice(0, 30);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES (${UPI_KEY}, ${JSON.stringify(next)}) ON DUPLICATE KEY UPDATE value = VALUES(value)`;
    _upiCache = { at: 0, v: null };
    if (notes.length) auditNote(req.authUser.name, req.authUser.role, 'PUT', 'upi-settings', UPI_KEY, notes.join('; ').slice(0, 300), clientIp(req));
    return res.status(200).json(next);
  } catch (err) { console.error('upi settings save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Parent: the claims for their own child (or children), newest first. The screenshot itself is never sent here.
app.get('/api/upi/mine', async (req, res) => {
  try {
    if (!upiIsParent(req)) return res.status(200).json([]);
    await upiEnsureTable(); const kids = await consentKidsOfUser(req.authUser.id); if (!kids.length) return res.status(200).json([]);
    const ph = kids.map((_, i) => `$${i + 1}`).join(', ');
    const rows = await sql.query(`${UPI_SELECT} WHERE c.student_id IN (${ph}) ORDER BY c.created_at DESC LIMIT 40`, kids.map(k => k.id));
    return res.status(200).json(rows.map(r => upiOut(r, false)));
  } catch (err) { console.error('upi mine error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/upi/claims', async (req, res) => {
  try {
    if (!upiIsParent(req)) return res.status(403).json({ error: 'Only the parent or student login can send a payment for checking.' });
    const s = await upiSettings(); if (!s.enabled) return res.status(409).json({ error: 'UPI payment is not switched on for this school.' });
    await upiEnsureTable(); const b = req.body || {};
    const kids = await consentKidsOfUser(req.authUser.id); const kid = b.studentId ? kids.find(k => k.id === String(b.studentId)) : kids[0];
    if (!kid) return res.status(b.studentId && kids.length ? 403 : 400).json({ error: b.studentId && kids.length ? 'That student is not linked to this login.' : 'No student is linked to this login.' });
    const utr = String(b.utr || '').replace(/\s+/g, '');
    if (!/^\d{12}$/.test(utr)) return res.status(400).json({ error: 'The UPI reference (UTR) has 12 digits. Please copy it from your UPI app, under the payment details.' });
    const today = todayInSchoolTz(); const paidOn = String(b.paidOn || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return res.status(400).json({ error: 'Please choose the date you paid.' });
    if (paidOn > today) return res.status(400).json({ error: 'The payment date cannot be in the future.' });
    const ageDays = Math.round((new Date(today) - new Date(paidOn)) / 86400000);
    if (ageDays > (s.maxAgeDays || 10)) return res.status(400).json({ error: `Payments older than ${s.maxAgeDays || 10} days cannot be sent here. Please visit the school office with your phone.` });
    const rawLines = Array.isArray(b.lines) ? b.lines.slice(0, 8) : []; if (!rawLines.length) return res.status(400).json({ error: 'Please choose what you paid for.' });
    const lines = []; const seen = new Set();
    for (const l of rawLines) {
      const amount = Math.round(Number(l && l.amount) * 100) / 100; const type = l && l.type === 'extra' ? 'extra' : 'fee'; const key = String((l && l.key) || '');
      if (!amount || amount <= 0 || amount > ONLINE_PAY_MAX) return res.status(400).json({ error: 'Invalid amount.' });
      if (seen.has(type + ':' + key)) return res.status(400).json({ error: 'The same fee is listed twice.' }); seen.add(type + ':' + key);
      let category = 'fee', extraId = null, extraName = null;
      if (type === 'extra') {
        const rows = await sql`SELECT * FROM student_extra_fees WHERE id = ${key} AND student_id = ${kid.id}`;
        if (!rows.length) return res.status(400).json({ error: 'That fee was not found for this student.' });
        const owed = (Number(rows[0].amount) || 0) - (Number(rows[0].paid_amount) || 0);
        if (amount > owed + 0.005) return res.status(400).json({ error: 'That is more than is due for this fee. Refresh the page and try again.' });
        category = 'extra'; extraId = rows[0].id; extraName = rows[0].name;
      } else { if (!/^[A-Za-z0-9_-]{1,40}$/.test(key)) return res.status(400).json({ error: 'Invalid fee type.' }); category = key; }
      lines.push({ type, key, category, extraFeeId: extraId, extraFeeName: extraName, label: String(l.label || '').slice(0, 100), amount });
    }
    const feeAmount = Math.round(lines.reduce((t, l) => t + l.amount, 0) * 100) / 100; const charge = upiCalcCharge(feeAmount, s.charge, paidOn);
    const paidTotal = Math.round(Number(b.paidTotal) * 100) / 100; if (!paidTotal || paidTotal <= 0 || paidTotal > ONLINE_PAY_MAX) return res.status(400).json({ error: 'Please type the total amount you paid.' });
    let shot = null; if (b.screenshot) { shot = String(b.screenshot); if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(shot) || shot.length > 700000) return res.status(400).json({ error: 'The screenshot is not a valid picture, or is too large.' }); }
    if (s.requireScreenshot && !shot) return res.status(400).json({ error: 'Please attach a screenshot of the successful payment.' });
    const dayCount = await sql`SELECT COUNT(*) AS c FROM upi_claims WHERE user_id = ${req.authUser.id} AND created_at > (NOW() - INTERVAL 1 DAY)`; if (Number(dayCount[0].c) >= 10) return res.status(429).json({ error: 'Too many submissions today. Please contact the school office.' });
    const open = await sql`SELECT COUNT(*) AS c FROM upi_claims WHERE student_id = ${kid.id} AND status = 'submitted'`; if (Number(open[0].c) >= 5) return res.status(429).json({ error: 'Several payments are already waiting to be checked. Please wait for the office to verify them.' });
    // Duplicate protection: one UTR is one payment, school-wide.
    const dup = await sql`SELECT id, student_id, status FROM upi_claims WHERE utr = ${utr} AND (utr_key IS NOT NULL OR (status = 'rejected' AND student_id = ${kid.id})) LIMIT 1`;
    if (dup.length) return res.status(409).json({ error: dup[0].status === 'rejected' ? 'This reference was already checked and could not be matched. Please visit the school office.' : 'This UTR has already been sent. If it is your payment, the office is checking it. Please do not send it again.' });
    const have = await sql`SELECT receipt_no, student_id FROM payments WHERE ref = ${utr} AND (voided IS NULL OR voided = 0) LIMIT 1`;
    if (have.length) return res.status(409).json({ error: 'This payment is already recorded' + (have[0].student_id === kid.id ? ' as receipt ' + have[0].receipt_no + '.' : '.') + ' No need to send it again.' });
    const flags = [];
    if (!shot) flags.push('no_screenshot');
    if (ageDays > 5) flags.push('older_payment');
    if (Math.abs(paidTotal - (feeAmount + charge)) > 0.5) flags.push('amount_differs');
    const sim = await sql`SELECT id FROM upi_claims WHERE student_id = ${kid.id} AND status IN ('submitted','approved') AND ABS(paid_total - ${paidTotal}) < 0.01 AND paid_on = ${paidOn} LIMIT 1`; if (sim.length) flags.push('similar_claim');
    const same = await sql`SELECT receipt_no FROM payments WHERE student_id = ${kid.id} AND date = ${paidOn} AND ABS(amount - ${feeAmount}) < 0.01 AND (voided IS NULL OR voided = 0) LIMIT 1`; if (same.length) flags.push('same_amount_recorded');
    const recent = await sql`SELECT COUNT(*) AS c FROM upi_claims WHERE student_id = ${kid.id} AND created_at > (NOW() - INTERVAL 7 DAY)`; if (Number(recent[0].c) >= 3) flags.push('many_claims');
    let ref = String(b.refCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10); if (ref.length < 4) ref = 'RF' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const taken = await sql`SELECT 1 AS x FROM upi_claims WHERE ref_code = ${ref}`; if (taken.length) ref = 'RF' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 8);
    const id = 'upc_' + crypto.randomBytes(8).toString('hex'); const stu = await sql`SELECT class_name FROM students WHERE id = ${kid.id}`;
    const hist = JSON.stringify([{ at: new Date().toISOString(), by: req.authUser.name || 'Parent', what: 'Sent for checking' }]);
    await sql`INSERT INTO upi_claims (id, student_id, user_id, user_name, fee_lines, fee_amount, charge_amount, paid_total, utr, utr_key, ref_code, paid_on, paid_time, payer_note, screenshot, flags, class_at_payment, ip, history)
      VALUES (${id}, ${kid.id}, ${req.authUser.id}, ${req.authUser.name || ''}, ${JSON.stringify(lines)}, ${feeAmount}, ${charge}, ${paidTotal}, ${utr}, ${utr}, ${ref}, ${paidOn}, ${String(b.paidTime || '').slice(0, 8)}, ${String(b.note || '').slice(0, 300)}, ${shot}, ${JSON.stringify(flags)}, ${(stu[0] && stu[0].class_name) || ''}, ${clientIp(req)}, ${hist})`;
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'upi-claim', id, `UTR ${utr} ${paidTotal} for ${kid.name}`, clientIp(req));
    res.status(200).json({ ok: true, id, refCode: ref, flags });
    notifyUsersByRole(['Admin', 'Accountant'], { title: 'UPI payment to verify', body: `${kid.name} (${kid.className} ${kid.section}): ${fmtMoneyServer(paidTotal)}`, tag: 'upi-claim', url: '/' }).catch(() => {});
  } catch (err) {
    if (err && /Duplicate entry/i.test(String(err.message))) return res.status(409).json({ error: 'This UTR has already been sent. Please do not send it again.' });
    console.error('upi claim error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.post('/api/upi/claims/:id/cancel', async (req, res) => {
  try {
    if (!upiIsParent(req)) return res.status(403).json({ error: 'Not allowed.' }); await upiEnsureTable();
    const r = await sql`SELECT * FROM upi_claims WHERE id = ${req.params.id} AND user_id = ${req.authUser.id}`; if (!r.length) return res.status(404).json({ error: 'Not found.' });
    if (r[0].status !== 'submitted') return res.status(409).json({ error: 'This payment has already been checked.' });
    await sql`UPDATE upi_claims SET status = 'cancelled', utr_key = NULL, history = ${upiHist(r[0], req.authUser.name || 'Parent', 'Withdrawn by the parent')} WHERE id = ${req.params.id} AND status = 'submitted'`;
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('upi cancel error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/upi/claims', async (req, res) => {
  try {
    if (!upiIsStaff(req)) return res.status(403).json({ error: 'You do not have permission to open this.' }); await upiEnsureTable();
    const st = String(req.query.status || 'submitted'); const where = ['submitted', 'approved', 'rejected', 'cancelled'].includes(st) ? `WHERE c.status = '${st}'` : '';
    const rows = await sql.query(`${UPI_SELECT} ${where} ORDER BY c.created_at DESC LIMIT 400`);
    const all = await sql`SELECT status, COUNT(*) AS n, COALESCE(SUM(paid_total), 0) AS amt FROM upi_claims GROUP BY status`;
    const today = todayInSchoolTz();
    const td = await sql`SELECT COALESCE(SUM(credited_amount), 0) AS fee, COALESCE(SUM(charge_amount), 0) AS chg, COUNT(*) AS n FROM upi_claims WHERE status = 'approved' AND DATE(reviewed_at) = ${today}`;
    const mo = await sql`SELECT COALESCE(SUM(charge_amount), 0) AS chg FROM upi_claims WHERE status = 'approved' AND reviewed_at >= ${today.slice(0, 8) + '01'}`;
    const by = {}; all.forEach(r => { by[r.status] = { n: Number(r.n), amt: Number(r.amt) }; });
    return res.status(200).json({ claims: rows.map(r => upiOut(r, true)), counts: by, today: { n: Number(td[0].n), fee: Number(td[0].fee), charge: Number(td[0].chg) }, monthCharge: Number(mo[0].chg) });
  } catch (err) { console.error('upi list error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/upi/count', async (req, res) => {
  try {
    if (!upiIsStaff(req)) return res.status(200).json({ waiting: 0 }); await upiEnsureTable();
    const r = await sql`SELECT COUNT(*) AS n FROM upi_claims WHERE status = 'submitted'`; return res.status(200).json({ waiting: Number(r[0].n) });
  } catch (err) { return res.status(200).json({ waiting: 0 }); }
});
app.get('/api/upi/claims/:id/screenshot', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' }); await upiEnsureTable();
    const r = await sql`SELECT user_id, screenshot FROM upi_claims WHERE id = ${req.params.id}`; if (!r.length || !r[0].screenshot) return res.status(404).json({ error: 'No screenshot.' });
    if (!upiIsStaff(req) && r[0].user_id !== req.authUser.id) return res.status(403).json({ error: 'Not allowed.' });
    return res.status(200).json({ image: r[0].screenshot });
  } catch (err) { console.error('upi screenshot error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/upi/claims/:id/reject', async (req, res) => {
  try {
    if (!upiIsStaff(req)) return res.status(403).json({ error: 'Only the Admin, Principal or Accountant can do this.' }); await upiEnsureTable();
    const reason = String((req.body || {}).reason || '').trim().slice(0, 300); if (reason.length < 3) return res.status(400).json({ error: 'Please give a reason. The parent will see it.' });
    const out = await withKeyLock('upiclaim:' + req.params.id, async () => {
      const r = await sql`SELECT * FROM upi_claims WHERE id = ${req.params.id}`; if (!r.length) return { code: 404, error: 'Not found.' };
      if (r[0].status !== 'submitted') return { code: 409, error: 'This payment has already been ' + r[0].status + '.' };
      const who = (req.authUser.name || req.authUser.role);
      await sql`UPDATE upi_claims SET status = 'rejected', utr_key = NULL, reject_reason = ${reason}, bank_check = ${String((req.body || {}).bankMatch || '').slice(0, 20)}, reviewed_by = ${who}, reviewed_role = ${req.authUser.role}, reviewed_at = NOW(),
        history = ${upiHist(r[0], who, 'Rejected: ' + reason)} WHERE id = ${req.params.id}`;
      return { ok: true, row: r[0] };
    });
    if (!out.ok) return res.status(out.code).json({ error: out.error });
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'upi-reject', req.params.id, reason.slice(0, 200), clientIp(req));
    res.status(200).json({ ok: true });
    sendPushToStudent(out.row.student_id, { title: 'Your UPI payment could not be matched', body: reason + ' Please contact the school office.', tag: 'upi-claim', url: '/' }).catch(() => {});
  } catch (err) { console.error('upi reject error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/upi/claims/:id/approve', async (req, res) => {
  try {
    if (!upiIsStaff(req)) return res.status(403).json({ error: 'Only the Admin, Principal or Accountant can do this.' }); await upiEnsureTable();
    const b = req.body || {}; const bankMatch = ['matched', 'amount_differs', 'not_found', 'manual'].includes(b.bankMatch) ? b.bankMatch : 'manual';
    if (bankMatch !== 'matched' && b.seenInBank !== true) return res.status(400).json({ error: 'Please confirm that you have seen this credit in the bank account (UTR and amount).' });
    const s = await upiSettings();
    const out = await withKeyLock('upiclaim:' + req.params.id, async () => {
      const rows = await sql`SELECT * FROM upi_claims WHERE id = ${req.params.id}`; if (!rows.length) return { code: 404, error: 'Not found.' };
      const c = rows[0]; if (c.status !== 'submitted') return { code: 409, error: 'This payment has already been ' + c.status + '.' };
      const lines = upiParse(c.fee_lines, []); let credit = Number(c.fee_amount); const origCredit = credit;
      if (b.creditAmount != null && b.creditAmount !== '') {
        credit = Math.round(Number(b.creditAmount) * 100) / 100;
        if (!credit || credit <= 0 || credit > ONLINE_PAY_MAX) return { code: 400, error: 'Invalid amount.' };
        if (lines.length > 1 && Math.abs(credit - origCredit) > 0.005) return { code: 400, error: 'This payment covers several fees, so the amount cannot be changed. Reject it and ask the parent to send it again.' };
        if (credit > origCredit + 0.005) return { code: 400, error: 'The amount cannot be more than what the parent listed.' };
      }
      const charge = Math.abs(credit - origCredit) < 0.005 ? Number(c.charge_amount) : upiCalcCharge(credit, s.charge, c.paid_on);
      const received = b.receivedTotal != null && b.receivedTotal !== '' ? Math.round(Number(b.receivedTotal) * 100) / 100 : Number(c.paid_total);
      if (Math.abs(received - (credit + charge)) > 0.5 && b.acceptDifference !== true) return { code: 409, error: `The money received (${fmtMoneyServer(received)}) is not the fee plus charge (${fmtMoneyServer(credit + charge)}). Tick "accept the difference" if that is right.`, needsAccept: true };
      const dup = await sql`SELECT receipt_no FROM payments WHERE ref = ${c.utr} AND (voided IS NULL OR voided = 0) LIMIT 1`; if (dup.length) return { code: 409, error: 'This UTR is already recorded as receipt ' + dup[0].receipt_no + '.' };
      const lineCredits = lines.length === 1 ? [credit] : lines.map(l => Number(l.amount));
      // Re-check extra fees against what is owed right now (the office may have recorded a payment meanwhile).
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].type === 'extra') { const e = await sql`SELECT amount, paid_amount FROM student_extra_fees WHERE id = ${lines[i].key} AND student_id = ${c.student_id}`; if (!e.length) return { code: 409, error: 'The extra fee no longer exists.' };
          if (lineCredits[i] > (Number(e[0].amount) || 0) - (Number(e[0].paid_amount) || 0) + 0.005) return { code: 409, error: 'The fee has been paid or changed since this was sent. Reject it, or ask the parent.' }; }
      }
      const who = req.authUser.name || req.authUser.role, prefix = await receiptPrefixServer(), name = await studentFullName(c.student_id);
      const nos = await issueReceiptNumbers({ prefix, count: lines.length, start: await receiptStartServer(), draftKey: ('upi_' + c.id).slice(0, 40), by: who, role: req.authUser.role });
      const date = (c.paid_on && c.paid_on <= todayInSchoolTz()) ? c.paid_on : todayInSchoolTz(); const note = `Paid by UPI, UTR ${c.utr}${charge ? ' (UPI charge ' + fmtMoneyServer(charge) + ' collected separately)' : ''}. Verified by ${who}.`;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i], payRowId = 'pay_upi_' + c.id + '_' + i;
        if (!(await sql`SELECT id FROM payments WHERE id = ${payRowId}`).length) {
          await sql`INSERT INTO payments (id, receipt_no, student_id, student_name, category, mode, amount, discount, instalment, date, note, class_at_payment, extra_fee_name, extra_fee_id, ref, collected_by)
            VALUES (${payRowId}, ${nos[i]}, ${c.student_id}, ${name}, ${l.category || 'fee'}, 'UPI', ${lineCredits[i]}, 0, '', ${date}, ${note}, ${c.class_at_payment || ''}, ${l.extraFeeName || null}, ${l.extraFeeId || null}, ${i === 0 ? c.utr : c.utr + '-' + (i + 1)}, ${who + ' (UPI verified)'})`;
          if (l.type === 'extra' && l.extraFeeId) await sql`UPDATE student_extra_fees SET paid = (COALESCE(paid_amount, 0) + ${lineCredits[i]} >= amount AND amount > 0), paid_amount = COALESCE(paid_amount, 0) + ${lineCredits[i]} WHERE id = ${l.extraFeeId}`;
        }
      }
      await sql`UPDATE upi_claims SET status = 'approved', credited_amount = ${credit}, charge_amount = ${charge}, received_total = ${received}, bank_check = ${bankMatch}, receipt_nos = ${JSON.stringify(nos)},
        reviewed_by = ${who}, reviewed_role = ${req.authUser.role}, reviewed_at = NOW(), history = ${upiHist(c, who, `Approved ${fmtMoneyServer(credit)} · receipt ${nos.join(', ')} · bank check: ${bankMatch}${Math.abs(received - (credit + charge)) > 0.5 ? ' · difference accepted' : ''}`)} WHERE id = ${c.id}`;
      return { ok: true, nos, studentId: c.student_id, credit };
    });
    if (!out.ok) return res.status(out.code).json({ error: out.error, needsAccept: !!out.needsAccept });
    auditNote(req.authUser.name, req.authUser.role, 'POST', 'upi-approve', req.params.id, 'receipts ' + out.nos.join(','), clientIp(req));
    res.status(200).json({ ok: true, receiptNos: out.nos });
    notifyFeePayment({ studentId: out.studentId, amount: out.credit, mode: 'UPI', receiptNo: out.nos.join(', ') }).catch(err => console.error('fee payment notification failed:', err));
  } catch (err) { console.error('upi approve error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Second login on the same phone (a teacher who is also a parent) ----------
// The person signs in normally, then adds their other login ONCE (username and password are checked exactly like a sign-in).
// Both sessions stay alive and separate; "Switch login" just swaps which one the browser uses. Nothing is merged: each login
// keeps its own role, permissions and password. Only Teacher <-> Parent/Student pairs are allowed, and never an account with
// two-step sign-in, so this cannot be used to get round that protection.
const SW_STAFF = ['Teacher'];
const swPairOk = (a, b) => (SW_STAFF.includes(a) && PARENT_LOGIN_ROLES.includes(b)) || (PARENT_LOGIN_ROLES.includes(a) && SW_STAFF.includes(b));
async function swAltSession(req, curRole) {
  const alt = parseCookies(req).sid_alt; if (!alt) return null;
  const rows = await sql`SELECT * FROM sessions WHERE id = ${hashSessionToken(alt)}`; if (!rows.length) return null;
  const s = rows[0], now = Date.now();
  // Only the person who paired the two logins can use the parked one: both sessions carry the same pair key.
  const mine = parseCookies(req).sid ? await sql`SELECT pair_key FROM sessions WHERE id = ${hashSessionToken(parseCookies(req).sid)}` : [];
  if (!s.pair_key || !mine.length || mine[0].pair_key !== s.pair_key) return null;
  if (s.impersonated_by || new Date(s.expires_at).getTime() < now || now - new Date(s.created_at).getTime() > SESSION_ABSOLUTE_MAX_MS) return null;
  if (!swPairOk(curRole, s.role)) return null;
  return { row: s, token: alt };
}
function swCookies(req, sid, alt) {
  const secure = isHttpsRequest(req) ? '; Secure' : '', max = Math.floor(SESSION_ABSOLUTE_MAX_MS / 1000);
  return [`sid=${sid}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${max}`, alt ? `sid_alt=${alt}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${max}` : `sid_alt=; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=0`];
}
async function swDestroyAlt(req) {
  const alt = parseCookies(req).sid_alt; if (alt) await sql`DELETE FROM sessions WHERE id = ${hashSessionToken(alt)}`.catch(() => {});
}
app.get('/api/account/switch', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.impersonatedBy || !(SW_STAFF.includes(req.authUser.role) || PARENT_LOGIN_ROLES.includes(req.authUser.role))) return res.status(200).json({ available: false });
    const a = await swAltSession(req, req.authUser.role);
    return res.status(200).json({ available: true, other: a ? { name: String(a.row.name || ''), role: a.row.role } : null, wants: SW_STAFF.includes(req.authUser.role) ? 'child' : 'teacher' });
  } catch (err) { console.error('switch state error:', err); return res.status(200).json({ available: false }); }
});
app.post('/api/account/switch/add', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Not available.' });
    const cur = req.authUser, { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Username and password are required.' });
    const rateKey = loginRateKey(req, username), blocked = checkLoginRateLimit(rateKey) || userBlockSeconds(username);
    if (blocked) return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(blocked / 60)} minute(s).` });
    const rows = await sql`SELECT * FROM users WHERE LOWER(username) = LOWER(${String(username)}) AND deleted_at IS NULL`;
    const bad = () => { recordLoginFailure(rateKey); userFailure(username); auditFailedLogin(req, username); return res.status(401).json({ error: 'Invalid username or password.' }); };
    if (!rows.length) return bad();
    const other = rows[0]; if (!(await bcrypt.compare(String(password), other.password || ''))) return bad();
    recordLoginSuccess(rateKey);
    if (other.id === cur.id) return res.status(400).json({ error: 'That is the login you are already using.' });
    if (!swPairOk(cur.role, other.role)) return res.status(403).json({ error: cur.role === 'Teacher' ? 'Please enter the parent or student login of your child.' : 'Please enter your teacher login.' });
    if (other.twofa_method) return res.status(403).json({ error: 'This login uses two-step sign-in and cannot be added here.' });
    if (Number(other.must_change_password || 0)) return res.status(403).json({ error: 'Sign in with that login once on its own to set a new password, then add it here.' });
    const curToken = parseCookies(req).sid; if (!curToken) return res.status(401).json({ error: 'Not logged in.' });
    await swDestroyAlt(req);
    await sql`DELETE FROM sessions WHERE user_id = ${other.id}`;
    const token = crypto.randomBytes(32).toString('hex'), exp = new Date(Date.now() + SESSION_IDLE_MS);
    const pairKey = crypto.randomBytes(12).toString('hex');
    await sql`INSERT INTO sessions (id, user_id, role, name, expires_at, must_change, pair_key) VALUES (${hashSessionToken(token)}, ${other.id}, ${other.role}, ${other.name}, ${exp.toISOString()}, 0, ${pairKey})`;
    await sql`UPDATE sessions SET pair_key = ${pairKey} WHERE id = ${hashSessionToken(curToken)}`;
    if (PARENT_LOGIN_ROLES.includes(other.role)) sql`UPDATE users SET first_login_at = COALESCE(first_login_at, now()), last_login_at = now(), last_seen_at = now() WHERE id = ${other.id}`.catch(() => {});
    else sql`UPDATE users SET last_login_at = now() WHERE id = ${other.id}`.catch(() => {});
    // The new login becomes the active one; the one the person came from is parked in sid_alt.
    res.setHeader('Set-Cookie', swCookies(req, token, curToken));
    auditNote(cur.name, cur.role, 'LOGIN', 'switch-login', other.id, `added a second login (${other.role}) on this device`, clientIp(req));
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('switch add error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/switch', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Not available.' });
    const a = await swAltSession(req, req.authUser.role);
    const curToken = parseCookies(req).sid;
    if (!a || !curToken) { res.setHeader('Set-Cookie', swCookies(req, curToken || '', null).slice(1)); return res.status(409).json({ needLogin: true, error: 'Please add the other login again.' }); }
    const exp = new Date(Math.min(Date.now() + SESSION_IDLE_MS, new Date(a.row.created_at).getTime() + SESSION_ABSOLUTE_MAX_MS));
    await sql`UPDATE sessions SET expires_at = ${exp.toISOString()}, last_seen_at = now() WHERE id = ${hashSessionToken(a.token)}`;
    res.setHeader('Set-Cookie', swCookies(req, a.token, curToken));
    auditNote(req.authUser.name, req.authUser.role, 'LOGIN', 'switch-login', a.row.user_id, `switched to the ${a.row.role} login`, clientIp(req));
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('switch error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/switch/remove', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not logged in.' });
    await swDestroyAlt(req); res.setHeader('Set-Cookie', swCookies(req, parseCookies(req).sid || '', null).slice(1));
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('switch remove error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Exam plans: a teacher plans an exam for their own subject, the Principal/Admin approves ----------
// Teacher -> Submitted -> (Approved | Returned with a note -> teacher edits and resubmits). Approved plans are
// shown to the class (syllabus, date, marks, instructions); the Admin screen also writes the date/marks into the
// exam schedule (see public/modules/48-exam-plans.js).
async function planOwnerOk(req, row) {
  const role = req.authUser && req.authUser.role;
  if (MATERIAL_MGR.includes(role)) return true;
  return role === 'Teacher' && row.created_by_user_id === req.authUser.id;
}
function planDay(v) { return materialDay(v); }
function planMeta(r) {
  return { id: r.id, examId: r.exam_id || '', examName: r.exam_name || '', className: r.class_name, section: r.section || '', subject: r.subject || '',
    syllabus: r.syllabus || '', maxMarks: r.max_marks, examDate: planDay(r.exam_date), startTime: r.start_time || '', durationMin: r.duration_min,
    instructions: r.instructions || '', status: r.status, staffName: r.staff_name || '', staffId: r.staff_id || '', reviewNote: r.review_note || '', reviewedBy: r.reviewed_by || '',
    reviewedAt: r.reviewed_at, submittedAt: r.submitted_at, createdAt: r.created_at };
}
const PLAN_COLS = 'id, exam_id, exam_name, class_name, section, subject, syllabus, max_marks, exam_date, start_time, duration_min, instructions, status, staff_id, staff_name, review_note, reviewed_by, reviewed_at, submitted_at, created_at';
async function validatePlanBody(req, b) {
  const className = String(b.className || '').trim(), section = String(b.section || '').trim(), subject = String(b.subject || '').trim();
  const syllabus = String(b.syllabus || '').trim().slice(0, 3000);
  const maxMarks = parseInt(b.maxMarks, 10);
  const examDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.examDate || '')) ? b.examDate : null;
  if (!className || !section || !subject) return { error: 'Please choose the class, section and subject.' };
  if (!syllabus) return { error: 'Please write the syllabus / chapters covered.' };
  if (!(maxMarks > 0 && maxMarks <= 1000)) return { error: 'Please enter the maximum marks (1 to 1000).' };
  if (!examDate) return { error: 'Please choose the exam date.' };
  const startTime = /^\d{2}:\d{2}$/.test(String(b.startTime || '')) ? b.startTime : '';
  const dur = parseInt(b.durationMin, 10); const durationMin = dur > 0 && dur <= 600 ? dur : null;
  let staffId = null;
  if (req.authUser.role === 'Teacher') {
    const sc = await getTeacherScope(req.authUser.id);
    if (!sc.staffId) return { error: 'Your login is not linked to a staff profile yet.', status: 403 };
    if (!sc.subjectSections.some(x => x.className === className && x.section === section && x.subject === subject)) return { error: 'You can only plan exams for the classes and subjects you teach.', status: 403 };
    staffId = sc.staffId;
  }
  return { v: { className, section, subject, syllabus, maxMarks, examDate, startTime, durationMin, staffId,
    examId: String(b.examId || '').slice(0, 191), examName: String(b.examName || '').trim().slice(0, 200), instructions: String(b.instructions || '').trim().slice(0, 2000) } };
}
app.get('/api/exam-plans', async (req, res) => {
  try {
    const role = req.authUser && req.authUser.role; if (!role) return res.status(401).json({ error: 'Please sign in.' });
    let rows;
    if (MATERIAL_MGR.includes(role)) rows = await sql.query(`SELECT ${PLAN_COLS} FROM exam_plans ORDER BY (status = 'Submitted') DESC, created_at DESC LIMIT 500`, []);
    else if (role === 'Teacher') rows = await sql.query(`SELECT ${PLAN_COLS} FROM exam_plans WHERE created_by_user_id = $1 ORDER BY created_at DESC LIMIT 500`, [req.authUser.id]);
    else if (PARENT_LOGIN_ROLES.includes(role)) {
      const s = await getLinkedStudent(req.authUser.id); if (!s) return res.status(200).json([]);
      rows = await sql.query(`SELECT ${PLAN_COLS} FROM exam_plans WHERE status = 'Approved' AND class_name = $1 AND section = $2 ORDER BY exam_date ASC LIMIT 200`, [s.class_name, s.section]);
    } else return res.status(403).json({ error: 'You do not have permission to access this.' });
    return res.status(200).json(rows.map(planMeta));
  } catch (err) { console.error('exam-plans list error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/exam-plans', async (req, res) => {
  try {
    const role = req.authUser && req.authUser.role;
    if (!role || !(MATERIAL_MGR.includes(role) || role === 'Teacher')) return res.status(403).json({ error: 'You do not have permission to plan exams.' });
    if (await tpBlocked(req, res, 'examPlans', 'Exam plans')) return;
    const r = await validatePlanBody(req, req.body || {}); if (r.error) return res.status(r.status || 400).json({ error: r.error });
    const v = r.v; const id = 'ep_' + crypto.randomBytes(8).toString('hex');
    const staffName = req.authUser.name || req.authUser.username || '';
    await sql`INSERT INTO exam_plans (id, exam_id, exam_name, class_name, section, subject, syllabus, max_marks, exam_date, start_time, duration_min, instructions, status, staff_id, staff_name, created_by_user_id, submitted_at)
      VALUES (${id}, ${v.examId}, ${v.examName}, ${v.className}, ${v.section}, ${v.subject}, ${v.syllabus}, ${v.maxMarks}, ${v.examDate}, ${v.startTime}, ${v.durationMin}, ${v.instructions}, 'Submitted', ${v.staffId}, ${staffName}, ${req.authUser.id}, CURRENT_TIMESTAMP)`;
    const tpAuto = await tpAutoApprove(req, 'plan', id);
    res.status(201).json({ id, autoApproved: tpAuto });
    if (!tpAuto) notifyUsersByRole(['Admin', 'Principal'], { title: 'Exam plan to review', body: `${staffName}: ${v.subject} · ${v.className} ${v.section}${v.examName ? ' · ' + v.examName : ''}`, tag: 'approval', url: '/' }).catch(e => console.error('exam plan notify failed', e));
  } catch (err) { console.error('exam-plan create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/exam-plans/:id', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM exam_plans WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (!(await planOwnerOk(req, rows[0]))) return res.status(403).json({ error: 'You do not have permission to change this.' });
    if (await tpBlocked(req, res, 'examPlans', 'Exam plans')) return;
    if (rows[0].status === 'Approved' && !MATERIAL_MGR.includes(req.authUser.role)) return res.status(409).json({ error: 'This plan is already approved. Ask the Principal to change it.' });
    const r = await validatePlanBody(req, req.body || {}); if (r.error) return res.status(r.status || 400).json({ error: r.error });
    const v = r.v;
    await sql`UPDATE exam_plans SET exam_id = ${v.examId}, exam_name = ${v.examName}, class_name = ${v.className}, section = ${v.section}, subject = ${v.subject}, syllabus = ${v.syllabus}, max_marks = ${v.maxMarks}, exam_date = ${v.examDate}, start_time = ${v.startTime}, duration_min = ${v.durationMin}, instructions = ${v.instructions}, status = 'Submitted', review_note = '', submitted_at = CURRENT_TIMESTAMP WHERE id = ${req.params.id}`;
    const tpAuto = await tpAutoApprove(req, 'plan', req.params.id);
    res.status(200).json({ ok: true, autoApproved: tpAuto });
    if (!tpAuto) notifyUsersByRole(['Admin', 'Principal'], { title: 'Exam plan resubmitted', body: `${rows[0].staff_name}: ${v.subject} · ${v.className} ${v.section}`, tag: 'approval', url: '/' }).catch(() => {});
  } catch (err) { console.error('exam-plan update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/exam-plans/:id/review', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin or Principal can review exam plans.' });
    const rows = await sql`SELECT * FROM exam_plans WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    const p = rows[0]; const action = String((req.body || {}).action || ''); const note = String((req.body || {}).note || '').trim().slice(0, 1000);
    if (action !== 'approve' && action !== 'return') return res.status(400).json({ error: 'Unknown action.' });
    if (action === 'return' && !note) return res.status(400).json({ error: 'Please write a short note so the teacher knows what to change.' });
    const reviewer = req.authUser.name || req.authUser.username || '';
    await sql`UPDATE exam_plans SET status = ${action === 'approve' ? 'Approved' : 'Returned'}, review_note = ${note}, reviewed_by = ${reviewer}, reviewed_at = CURRENT_TIMESTAMP WHERE id = ${req.params.id}`;
    res.status(200).json({ ok: true });
    (async () => {
      try {
        if (p.created_by_user_id) await sendPushToUser(p.created_by_user_id, action === 'approve'
          ? { title: 'Exam plan approved', body: `${p.subject} · ${p.class_name} ${p.section}`, tag: 'approval', url: '/' }
          : { title: 'Exam plan sent back', body: `${p.subject} · ${p.class_name} ${p.section}: ${note}`, tag: 'approval', url: '/' });
        if (action === 'approve') {
          const kids = await sql`SELECT id FROM students WHERE class_name = ${p.class_name} AND section = ${p.section} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL`;
          const d = planDay(p.exam_date); const dmyd = d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '';
          for (const k of kids) await sendPushToStudent(k.id, { title: 'Exam planned', body: `${p.subject}${p.exam_name ? ' (' + p.exam_name + ')' : ''} on ${dmyd}. Syllabus is in the portal.`, tag: 'exam-plan', url: '/' });
        }
      } catch (e) { console.error('exam plan review notify failed', e); }
    })();
  } catch (err) { console.error('exam-plan review error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.delete('/api/exam-plans/:id', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM exam_plans WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (!(await planOwnerOk(req, rows[0]))) return res.status(403).json({ error: 'You do not have permission to remove this.' });
    if (rows[0].status === 'Approved' && !MATERIAL_MGR.includes(req.authUser.role)) return res.status(409).json({ error: 'An approved plan can only be removed by the Principal.' });
    await sql`DELETE FROM exam_plans WHERE id = ${req.params.id}`;
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('exam-plan delete error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Online exams: timed papers students take in the portal ----------
// Teacher (or Admin/Principal) builds a paper -> Submitted -> Admin/Principal approves (or returns with a note) -> students in that
// class/section can start it inside the exam window; the clock is kept by the SERVER (deadline = start + duration, never later than
// the window end), answers autosave, the paper auto-submits at the deadline. MCQ / True-False are marked automatically; short
// answers are marked by the teacher. Results are kept apart from the report-card marks and shown to the student only after release.
// Correct answers are never sent to a student until results are released. (public/modules/49-online-exams.js)
const OE_GRACE_MS = 20000;
function oeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function oeParse(s, fallback) { try { const v = JSON.parse(s || ''); return v == null ? fallback : v; } catch (e) { return fallback; } }
function oeSeedRng(seedStr) { let h = 2166136261; for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); } return function () { h += 0x6D2B79F5; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function oeShuffle(arr, rng) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function oeExamMeta(r, extra) {
  return Object.assign({ id: r.id, title: r.title || '', className: r.class_name, section: r.section || '', subject: r.subject || '', instructions: r.instructions || '',
    durationMin: r.duration_min, startMs: oeNum(r.start_ms), endMs: oeNum(r.end_ms), totalMarks: oeNum(r.total_marks), status: r.status, staffName: r.staff_name || '',
    reviewNote: r.review_note || '', reviewedBy: r.reviewed_by || '', resultsReleased: !!r.results_released, showKey: !!r.show_key, createdAt: r.created_at,
    questionCount: oeParse(r.questions, []).length }, extra || {});
}
function oeCleanQuestions(list) {
  if (!Array.isArray(list) || !list.length) return { error: 'Please add at least one question.' };
  if (list.length > 100) return { error: 'An online exam can have up to 100 questions.' };
  const out = []; let total = 0;
  for (let i = 0; i < list.length; i++) {
    const q = list[i] || {}; const n = i + 1;
    const type = q.type === 'short' ? 'short' : (q.type === 'tf' ? 'tf' : 'mcq');
    const text = String(q.text || '').trim().slice(0, 2000); if (!text) return { error: `Question ${n} has no text.` };
    const marks = Math.round(oeNum(q.marks) * 100) / 100; if (!(marks > 0 && marks <= 100)) return { error: `Question ${n}: marks must be between 0.5 and 100.` };
    const item = { id: 'q' + n, type, text, marks };
    if (type === 'tf') { item.options = ['True', 'False']; const a = parseInt(q.answer, 10); if (a !== 0 && a !== 1) return { error: `Question ${n}: choose True or False as the correct answer.` }; item.answer = a; }
    else if (type === 'mcq') {
      const opts = (Array.isArray(q.options) ? q.options : []).map(o => String(o == null ? '' : o).trim().slice(0, 500));
      if (opts.length < 2 || opts.length > 6 || opts.some(o => !o)) return { error: `Question ${n}: give 2 to 6 options and fill each one.` };
      const a = parseInt(q.answer, 10); if (!(a >= 0 && a < opts.length)) return { error: `Question ${n}: choose the correct option.` };
      item.options = opts; item.answer = a;
    } else { item.keyAnswer = String(q.keyAnswer || '').trim().slice(0, 2000); }
    total += marks; out.push(item);
  }
  return { questions: out, total: Math.round(total * 100) / 100 };
}
async function oeValidate(req, b) {
  const className = String(b.className || '').trim(), section = String(b.section || '').trim(), subject = String(b.subject || '').trim();
  const title = String(b.title || '').trim().slice(0, 200);
  if (!title) return { error: 'Please give the exam a title.' };
  if (!className || !section || !subject) return { error: 'Please choose the class, section and subject.' };
  const durationMin = parseInt(b.durationMin, 10); if (!(durationMin >= 1 && durationMin <= 300)) return { error: 'Time allowed must be between 1 and 300 minutes.' };
  const startMs = oeNum(b.startMs), endMs = oeNum(b.endMs);
  if (!(startMs > 0) || !(endMs > 0)) return { error: 'Please choose when students can start and when the exam closes.' };
  if (endMs <= startMs) return { error: 'The closing time must be after the opening time.' };
  if (endMs - startMs < durationMin * 60000) return { error: 'The window between opening and closing must be at least as long as the time allowed.' };
  const qs = oeCleanQuestions(b.questions); if (qs.error) return { error: qs.error };
  let staffId = null;
  if (req.authUser.role === 'Teacher') {
    const sc = await getTeacherScope(req.authUser.id);
    if (!sc.staffId) return { error: 'Your login is not linked to a staff profile yet.', status: 403 };
    if (!sc.subjectSections.some(x => x.className === className && x.section === section && x.subject === subject)) return { error: 'You can only set exams for the classes and subjects you teach.', status: 403 };
    staffId = sc.staffId;
  }
  return { v: { title, className, section, subject, durationMin, startMs, endMs, instructions: String(b.instructions || '').trim().slice(0, 2000), questions: qs.questions, total: qs.total, staffId, showKey: b.showKey ? 1 : 0 } };
}
async function oeOwnerOk(req, row) {
  const role = req.authUser && req.authUser.role;
  if (MATERIAL_MGR.includes(role)) return true;
  return role === 'Teacher' && row.created_by_user_id === req.authUser.id;
}
function oeGradeAuto(questions, answers) {
  let auto = 0, pendingManual = false;
  for (const q of questions) {
    const a = answers ? answers[q.id] : undefined;
    if (q.type === 'short') { if (typeof a === 'string' && a.trim()) pendingManual = true; }
    else if (a !== undefined && a !== null && parseInt(a, 10) === q.answer) auto += q.marks;
  }
  return { auto: Math.round(auto * 100) / 100, pendingManual };
}
function oeTotal(auto, manual) { let m = 0; for (const k of Object.keys(manual || {})) m += oeNum(manual[k]); return Math.round((auto + m) * 100) / 100; }
async function oeFinalize(att, exam, answersOverride, leaves) {
  const questions = oeParse(exam.questions, []);
  const answers = answersOverride || oeParse(att.answers, {});
  const g = oeGradeAuto(questions, answers);
  const manual = oeParse(att.manual_scores, {});
  const needs = g.pendingManual && questions.some(q => q.type === 'short' && typeof answers[q.id] === 'string' && answers[q.id].trim() && manual[q.id] === undefined);
  const status = needs ? 'Submitted' : 'Graded';
  const total = oeTotal(g.auto, manual);
  const lv = Math.max(oeNum(att.leaves), oeNum(leaves));
  const sub = Math.min(Date.now(), oeNum(att.deadline_ms));
  await sql`UPDATE online_attempts SET answers = ${JSON.stringify(answers)}, auto_score = ${g.auto}, total = ${total}, status = ${status}, submitted_ms = ${sub}, leaves = ${lv} WHERE id = ${att.id} AND status = 'InProgress'`;
  return { auto: g.auto, total, status };
}
async function oeSweepExpired(examRow) {
  const rows = await sql`SELECT * FROM online_attempts WHERE exam_id = ${examRow.id} AND status = 'InProgress'`;
  const now = Date.now();
  for (const a of rows) if (now > oeNum(a.deadline_ms) + OE_GRACE_MS) await oeFinalize(a, examRow, null, 0);
}
async function oeStudentOf(req) {
  const role = req.authUser && req.authUser.role; if (!role || !PARENT_LOGIN_ROLES.includes(role)) return null;
  return await getLinkedStudent(req.authUser.id);
}
app.get('/api/online-exams', async (req, res) => {
  try {
    const role = req.authUser && req.authUser.role; if (!role) return res.status(401).json({ error: 'Please sign in.' });
    if (MATERIAL_MGR.includes(role) || role === 'Teacher') {
      const rows = MATERIAL_MGR.includes(role)
        ? await sql.query(`SELECT * FROM online_exams ORDER BY (status = 'Submitted') DESC, created_at DESC LIMIT 300`, [])
        : await sql.query(`SELECT * FROM online_exams WHERE created_by_user_id = $1 ORDER BY created_at DESC LIMIT 300`, [req.authUser.id]);
      const counts = await sql.query(`SELECT exam_id, COUNT(*) AS n, SUM(status <> 'InProgress') AS done FROM online_attempts GROUP BY exam_id`, []);
      const cm = {}; counts.forEach(c => { cm[c.exam_id] = { attempts: oeNum(c.n), finished: oeNum(c.done) }; });
      return res.status(200).json(rows.map(r => oeExamMeta(r, cm[r.id] || { attempts: 0, finished: 0 })));
    }
    const s = await oeStudentOf(req); if (!s) return res.status(200).json([]);
    const rows = await sql.query(`SELECT * FROM online_exams WHERE status = 'Approved' AND class_name = $1 AND section = $2 ORDER BY start_ms DESC LIMIT 100`, [s.class_name, s.section]);
    const atts = await sql.query(`SELECT exam_id, status, started_ms, deadline_ms, total FROM online_attempts WHERE student_id = $1`, [s.id]);
    const am = {}; atts.forEach(a => { am[a.exam_id] = a; });
    const now = Date.now();
    const out = [];
    for (const r of rows) {
      const a = am[r.id]; let mine = { state: 'NotStarted' };
      if (a) {
        const expired = a.status === 'InProgress' && now > oeNum(a.deadline_ms) + OE_GRACE_MS;
        mine = { state: a.status === 'InProgress' && !expired ? 'InProgress' : 'Done', deadlineMs: oeNum(a.deadline_ms) };
        if (r.results_released) { mine.total = oeNum(a.total); const st = (await sql`SELECT AVG(total) AS av, MAX(total) AS mx FROM online_attempts WHERE exam_id = ${r.id} AND status <> 'InProgress'`)[0] || {}; mine.classAverage = Math.round(oeNum(st.av) * 100) / 100; mine.highest = oeNum(st.mx); }
      }
      out.push(oeExamMeta(r, { mine, questionCount: oeParse(r.questions, []).length }));
    }
    return res.status(200).json(out);
  } catch (err) { console.error('online-exams list error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/online-exams/:id', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, rows[0]))) return res.status(403).json({ error: 'You do not have permission to open this.' });
    return res.status(200).json(Object.assign(oeExamMeta(rows[0]), { questions: oeParse(rows[0].questions, []) }));
  } catch (err) { console.error('online-exam get error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/online-exams', async (req, res) => {
  try {
    const role = req.authUser && req.authUser.role;
    if (!role || !(MATERIAL_MGR.includes(role) || role === 'Teacher')) return res.status(403).json({ error: 'You do not have permission to set exams.' });
    if (await tpBlocked(req, res, 'onlineExams', 'Online exams')) return;
    const r = await oeValidate(req, req.body || {}); if (r.error) return res.status(r.status || 400).json({ error: r.error });
    const v = r.v; const id = 'oe_' + crypto.randomBytes(8).toString('hex'); const staffName = req.authUser.name || req.authUser.username || '';
    await sql`INSERT INTO online_exams (id, title, class_name, section, subject, instructions, duration_min, start_ms, end_ms, total_marks, questions, status, staff_id, staff_name, created_by_user_id, show_key)
      VALUES (${id}, ${v.title}, ${v.className}, ${v.section}, ${v.subject}, ${v.instructions}, ${v.durationMin}, ${v.startMs}, ${v.endMs}, ${v.total}, ${JSON.stringify(v.questions)}, 'Submitted', ${v.staffId}, ${staffName}, ${req.authUser.id}, ${v.showKey})`;
    const tpAuto = await tpAutoApprove(req, 'exam', id);
    res.status(201).json({ id, autoApproved: tpAuto });
    if (!tpAuto) notifyUsersByRole(['Admin', 'Principal'], { title: 'Online exam to review', body: `${staffName}: ${v.title} · ${v.className} ${v.section}`, tag: 'approval', url: '/' }).catch(e => console.error('online exam notify failed', e));
  } catch (err) { console.error('online-exam create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/online-exams/:id', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, rows[0]))) return res.status(403).json({ error: 'You do not have permission to change this.' });
    if (await tpBlocked(req, res, 'onlineExams', 'Online exams')) return;
    const cnt = await sql`SELECT COUNT(*) AS n FROM online_attempts WHERE exam_id = ${req.params.id}`;
    if (oeNum(cnt[0].n) > 0) return res.status(409).json({ error: 'Students have already started this exam, so it can no longer be edited.' });
    if (rows[0].status === 'Approved' && !MATERIAL_MGR.includes(req.authUser.role)) return res.status(409).json({ error: 'This exam is already approved. Ask the Principal to change it.' });
    const r = await oeValidate(req, req.body || {}); if (r.error) return res.status(r.status || 400).json({ error: r.error });
    const v = r.v;
    await sql`UPDATE online_exams SET title = ${v.title}, class_name = ${v.className}, section = ${v.section}, subject = ${v.subject}, instructions = ${v.instructions}, duration_min = ${v.durationMin}, start_ms = ${v.startMs}, end_ms = ${v.endMs}, total_marks = ${v.total}, questions = ${JSON.stringify(v.questions)}, show_key = ${v.showKey}, status = 'Submitted', review_note = '' WHERE id = ${req.params.id}`;
    const tpAuto = await tpAutoApprove(req, 'exam', req.params.id);
    res.status(200).json({ ok: true, autoApproved: tpAuto });
    if (!tpAuto) notifyUsersByRole(['Admin', 'Principal'], { title: 'Online exam resubmitted', body: `${rows[0].staff_name}: ${v.title} · ${v.className} ${v.section}`, tag: 'approval', url: '/' }).catch(() => {});
  } catch (err) { console.error('online-exam update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/online-exams/:id/review', async (req, res) => {
  try {
    if (!req.authUser || !MATERIAL_MGR.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Admin or Principal can approve online exams.' });
    const rows = await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    const e = rows[0]; const action = String((req.body || {}).action || ''); const note = String((req.body || {}).note || '').trim().slice(0, 1000);
    if (action !== 'approve' && action !== 'return') return res.status(400).json({ error: 'Unknown action.' });
    if (action === 'return' && !note) return res.status(400).json({ error: 'Please write a short note so the teacher knows what to change.' });
    if (action === 'approve' && oeNum(e.end_ms) <= Date.now()) return res.status(409).json({ error: 'The closing time has already passed. Ask the teacher to set new times.' });
    const reviewer = req.authUser.name || req.authUser.username || '';
    await sql`UPDATE online_exams SET status = ${action === 'approve' ? 'Approved' : 'Returned'}, review_note = ${note}, reviewed_by = ${reviewer}, reviewed_at = CURRENT_TIMESTAMP WHERE id = ${req.params.id}`;
    res.status(200).json({ ok: true });
    (async () => {
      try {
        if (e.created_by_user_id && e.created_by_user_id !== req.authUser.id) await sendPushToUser(e.created_by_user_id, action === 'approve'
          ? { title: 'Online exam approved', body: `${e.title} · ${e.class_name} ${e.section}`, tag: 'approval', url: '/' }
          : { title: 'Online exam sent back', body: `${e.title}: ${note}`, tag: 'approval', url: '/' });
        if (action === 'approve') {
          const kids = await sql`SELECT id FROM students WHERE class_name = ${e.class_name} AND section = ${e.section} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL`;
          for (const k of kids) await sendPushToStudent(k.id, { title: 'Online exam scheduled', body: `${e.subject}: ${e.title} — ${e.duration_min} minutes. Open the portal to take it.`, tag: 'online-exam', url: '/' });
        }
      } catch (er) { console.error('online exam review notify failed', er); }
    })();
  } catch (err) { console.error('online-exam review error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.delete('/api/online-exams/:id', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, rows[0]))) return res.status(403).json({ error: 'You do not have permission to remove this.' });
    const cnt = await sql`SELECT COUNT(*) AS n FROM online_attempts WHERE exam_id = ${req.params.id}`;
    const n = oeNum(cnt[0].n);
    if (n > 0 && !MATERIAL_MGR.includes(req.authUser.role)) return res.status(409).json({ error: 'Students have already taken this exam. Only the Principal can remove it.' });
    if (rows[0].status === 'Approved' && !MATERIAL_MGR.includes(req.authUser.role)) return res.status(409).json({ error: 'An approved exam can only be removed by the Principal.' });
    await sql`DELETE FROM online_attempts WHERE exam_id = ${req.params.id}`;
    await sql`DELETE FROM online_exams WHERE id = ${req.params.id}`;
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('online-exam delete error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
function oePaperFor(exam, attId) {
  const rng = oeSeedRng(attId); const qs = oeParse(exam.questions, []);
  return oeShuffle(qs, rng).map(q => {
    const o = { id: q.id, type: q.type, text: q.text, marks: q.marks };
    if (q.type !== 'short') { o.options = q.type === 'tf' ? q.options.map((t, i) => ({ i, t })) : oeShuffle(q.options.map((t, i) => ({ i, t })), rng); }
    return o;
  });
}
function oeCleanAnswers(exam, body) {
  const qs = oeParse(exam.questions, []); const raw = (body && body.answers) || {}; const out = {};
  for (const q of qs) {
    const a = raw[q.id]; if (a === undefined || a === null || a === '') continue;
    if (q.type === 'short') out[q.id] = String(a).slice(0, 4000);
    else { const i = parseInt(a, 10); if (i >= 0 && i < q.options.length) out[q.id] = i; }
  }
  return out;
}
app.post('/api/online-exams/:id/start', async (req, res) => {
  try {
    const s = await oeStudentOf(req); if (!s) return res.status(403).json({ error: 'Only students can take an exam.' });
    const rows = await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`;
    if (!rows.length || rows[0].status !== 'Approved' || rows[0].class_name !== s.class_name || rows[0].section !== s.section) return res.status(404).json({ error: 'This exam is not available.' });
    const e = rows[0]; const now = Date.now();
    let att = (await sql`SELECT * FROM online_attempts WHERE exam_id = ${e.id} AND student_id = ${s.id}`)[0];
    if (att && att.status !== 'InProgress') return res.status(409).json({ error: 'You have already submitted this exam.' });
    if (att && now > oeNum(att.deadline_ms) + OE_GRACE_MS) { await oeFinalize(att, e, null, 0); return res.status(409).json({ error: 'Your time for this exam is over. Your answers were submitted.' }); }
    if (!att) {
      if (now < oeNum(e.start_ms)) return res.status(409).json({ error: 'This exam has not opened yet.' });
      if (now > oeNum(e.end_ms) - 30000) return res.status(409).json({ error: 'This exam is closed.' });
      const id = 'oa_' + crypto.randomBytes(8).toString('hex');
      const deadline = Math.min(now + e.duration_min * 60000, oeNum(e.end_ms));
      try { await sql`INSERT INTO online_attempts (id, exam_id, student_id, started_ms, deadline_ms, answers, status) VALUES (${id}, ${e.id}, ${s.id}, ${now}, ${deadline}, '{}', 'InProgress')`; }
      catch (er) { /* a second tab started at the same moment: fall through and read the one that won */ }
      att = (await sql`SELECT * FROM online_attempts WHERE exam_id = ${e.id} AND student_id = ${s.id}`)[0];
    }
    return res.status(200).json({ attemptId: att.id, title: e.title, subject: e.subject, instructions: e.instructions || '', totalMarks: oeNum(e.total_marks), durationMin: e.duration_min,
      deadlineMs: oeNum(att.deadline_ms), serverNowMs: now, answers: oeParse(att.answers, {}), questions: oePaperFor(e, att.id) });
  } catch (err) { console.error('online-exam start error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
async function oeLoadAttempt(req, res) {
  const s = await oeStudentOf(req); if (!s) { res.status(403).json({ error: 'Only students can take an exam.' }); return null; }
  const ex = (await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`)[0];
  const att = ex ? (await sql`SELECT * FROM online_attempts WHERE exam_id = ${ex.id} AND student_id = ${s.id}`)[0] : null;
  if (!ex || !att) { res.status(404).json({ error: 'Start the exam first.' }); return null; }
  return { s, ex, att };
}
app.post('/api/online-exams/:id/save', async (req, res) => {
  try {
    const c = await oeLoadAttempt(req, res); if (!c) return;
    const now = Date.now();
    if (c.att.status !== 'InProgress') return res.status(200).json({ done: true });
    if (now > oeNum(c.att.deadline_ms) + OE_GRACE_MS) { await oeFinalize(c.att, c.ex, null, req.body && req.body.leaves); return res.status(200).json({ done: true }); }
    const answers = oeCleanAnswers(c.ex, req.body); const lv = Math.max(oeNum(c.att.leaves), oeNum(req.body && req.body.leaves));
    await sql`UPDATE online_attempts SET answers = ${JSON.stringify(answers)}, leaves = ${lv} WHERE id = ${c.att.id} AND status = 'InProgress'`;
    return res.status(200).json({ ok: true, serverNowMs: now, deadlineMs: oeNum(c.att.deadline_ms) });
  } catch (err) { console.error('online-exam save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/online-exams/:id/finish', async (req, res) => {
  try {
    const c = await oeLoadAttempt(req, res); if (!c) return;
    if (c.att.status !== 'InProgress') return res.status(200).json({ done: true });
    const late = Date.now() > oeNum(c.att.deadline_ms) + OE_GRACE_MS;
    const answers = late ? null : oeCleanAnswers(c.ex, req.body);
    await oeFinalize(c.att, c.ex, answers, req.body && req.body.leaves);
    return res.status(200).json({ done: true, late });
  } catch (err) { console.error('online-exam finish error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/online-exams/:id/my-result', async (req, res) => {
  try {
    const c = await oeLoadAttempt(req, res); if (!c) return;
    let att = c.att;
    if (att.status === 'InProgress' && Date.now() > oeNum(att.deadline_ms) + OE_GRACE_MS) { await oeFinalize(att, c.ex, null, 0); att = (await sql`SELECT * FROM online_attempts WHERE id = ${att.id}`)[0]; }
    if (att.status === 'InProgress') return res.status(200).json({ state: 'InProgress' });
    if (!c.ex.results_released) return res.status(200).json({ state: 'Waiting', title: c.ex.title });
    const qs = oeParse(c.ex.questions, []); const ans = oeParse(att.answers, {}); const man = oeParse(att.manual_scores, {});
    const all = await sql`SELECT total FROM online_attempts WHERE exam_id = ${c.ex.id} AND status <> 'InProgress'`;
    const totals = all.map(a => oeNum(a.total));
    const review = qs.map(q => {
      const mine = ans[q.id]; const r = { id: q.id, type: q.type, text: q.text, marks: q.marks };
      if (q.type === 'short') { r.yourAnswer = typeof mine === 'string' ? mine : ''; if (c.ex.show_key) r.keyAnswer = q.keyAnswer || ''; r.got = man[q.id] === undefined ? 0 : oeNum(man[q.id]); }
      else { r.options = q.options; r.yourAnswer = mine === undefined ? null : mine; if (c.ex.show_key) r.correct = q.answer; r.got = mine !== undefined && parseInt(mine, 10) === q.answer ? q.marks : 0; }
      return r;
    });
    return res.status(200).json({ state: 'Released', showKey: !!c.ex.show_key, title: c.ex.title, subject: c.ex.subject, total: oeNum(att.total), totalMarks: oeNum(c.ex.total_marks),
      classAverage: totals.length ? Math.round(totals.reduce((x, y) => x + y, 0) / totals.length * 100) / 100 : 0, highest: totals.length ? Math.max.apply(null, totals) : 0, review });
  } catch (err) { console.error('online-exam my-result error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/online-exams/:id/results', async (req, res) => {
  try {
    const ex = (await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`)[0];
    if (!ex) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, ex))) return res.status(403).json({ error: 'You do not have permission to open this.' });
    await oeSweepExpired(ex);
    const kids = await sql`SELECT id, first_name, last_name, admission_no FROM students WHERE class_name = ${ex.class_name} AND section = ${ex.section} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL ORDER BY first_name, last_name`;
    const atts = await sql`SELECT * FROM online_attempts WHERE exam_id = ${ex.id}`;
    const am = {}; atts.forEach(a => { am[a.student_id] = a; });
    const qs = oeParse(ex.questions, []);
    const rows = kids.map(k => { const a = am[k.id]; return { studentId: k.id, name: ((k.last_name || '') + ' ' + (k.first_name || '')).trim(), admissionNo: k.admission_no || '',
      state: !a ? 'NotAttempted' : a.status, autoScore: a ? oeNum(a.auto_score) : 0, total: a ? oeNum(a.total) : 0, leaves: a ? oeNum(a.leaves) : 0, attemptId: a ? a.id : '',
      startedMs: a ? oeNum(a.started_ms) : 0, submittedMs: a && a.submitted_ms ? oeNum(a.submitted_ms) : 0 }; });
    const fin = atts.filter(a => a.status !== 'InProgress');
    const stats = { students: kids.length, attempted: atts.length, finished: fin.length, pendingMarking: fin.filter(a => a.status === 'Submitted').length,
      average: fin.length ? Math.round(fin.reduce((x, a) => x + oeNum(a.total), 0) / fin.length * 100) / 100 : 0, highest: fin.length ? Math.max.apply(null, fin.map(a => oeNum(a.total))) : 0, lowest: fin.length ? Math.min.apply(null, fin.map(a => oeNum(a.total))) : 0 };
    const perQ = qs.map(q => { let right = 0, tried = 0; fin.forEach(a => { const ans = oeParse(a.answers, {}); if (ans[q.id] !== undefined && ans[q.id] !== '') tried++; if (q.type !== 'short' && ans[q.id] !== undefined && parseInt(ans[q.id], 10) === q.answer) right++; }); return { id: q.id, type: q.type, text: q.text, marks: q.marks, tried, right, pct: q.type === 'short' || !fin.length ? null : Math.round(right / fin.length * 100) }; });
    return res.status(200).json({ exam: oeExamMeta(ex), rows, stats, perQuestion: perQ });
  } catch (err) { console.error('online-exam results error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/online-exams/:id/attempt/:attemptId', async (req, res) => {
  try {
    const ex = (await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`)[0];
    if (!ex) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, ex))) return res.status(403).json({ error: 'You do not have permission to open this.' });
    const att = (await sql`SELECT * FROM online_attempts WHERE id = ${req.params.attemptId} AND exam_id = ${ex.id}`)[0];
    if (!att) return res.status(404).json({ error: 'Not found.' });
    const st = (await sql`SELECT first_name, last_name FROM students WHERE id = ${att.student_id}`)[0];
    const ans = oeParse(att.answers, {}); const man = oeParse(att.manual_scores, {});
    const questions = oeParse(ex.questions, []).map(q => { const a = ans[q.id]; const o = { id: q.id, type: q.type, text: q.text, marks: q.marks, yourAnswer: a === undefined ? null : a };
      if (q.type === 'short') { o.keyAnswer = q.keyAnswer || ''; o.given = man[q.id] === undefined ? null : oeNum(man[q.id]); } else { o.options = q.options; o.correct = q.answer; o.got = a !== undefined && parseInt(a, 10) === q.answer ? q.marks : 0; }
      return o; });
    return res.status(200).json({ studentName: st ? ((st.last_name || '') + ' ' + (st.first_name || '')).trim() : '', status: att.status, autoScore: oeNum(att.auto_score), total: oeNum(att.total), leaves: oeNum(att.leaves), questions });
  } catch (err) { console.error('online-exam attempt error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/online-exams/:id/grade', async (req, res) => {
  try {
    const ex = (await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`)[0];
    if (!ex) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, ex))) return res.status(403).json({ error: 'You do not have permission to mark this.' });
    const b = req.body || {}; const att = (await sql`SELECT * FROM online_attempts WHERE id = ${String(b.attemptId || '')} AND exam_id = ${ex.id}`)[0];
    if (!att) return res.status(404).json({ error: 'Not found.' });
    if (att.status === 'InProgress') return res.status(409).json({ error: 'This student is still writing the exam.' });
    const qs = oeParse(ex.questions, []); const man = oeParse(att.manual_scores, {}); const ans = oeParse(att.answers, {}); const given = b.scores || {};
    for (const q of qs) {
      if (q.type !== 'short' || given[q.id] === undefined || given[q.id] === null || given[q.id] === '') continue;
      const m = Math.round(oeNum(given[q.id]) * 100) / 100;
      if (m < 0 || m > q.marks) return res.status(400).json({ error: `Marks for ${q.id.replace('q', 'Question ')} must be between 0 and ${q.marks}.` });
      man[q.id] = m;
    }
    const pending = qs.some(q => q.type === 'short' && typeof ans[q.id] === 'string' && ans[q.id].trim() && man[q.id] === undefined);
    const total = oeTotal(oeNum(att.auto_score), man);
    await sql`UPDATE online_attempts SET manual_scores = ${JSON.stringify(man)}, total = ${total}, status = ${pending ? 'Submitted' : 'Graded'} WHERE id = ${att.id}`;
    return res.status(200).json({ ok: true, total, status: pending ? 'Submitted' : 'Graded' });
  } catch (err) { console.error('online-exam grade error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/online-exams/:id/release', async (req, res) => {
  try {
    const ex = (await sql`SELECT * FROM online_exams WHERE id = ${req.params.id}`)[0];
    if (!ex) return res.status(404).json({ error: 'Not found.' });
    if (!(await oeOwnerOk(req, ex))) return res.status(403).json({ error: 'You do not have permission to release results.' });
    const release = (req.body || {}).release !== false;
    if (release) {
      if (Date.now() < oeNum(ex.end_ms)) return res.status(409).json({ error: 'Results can be released after the exam closes.' });
      await oeSweepExpired(ex);
      const pend = await sql`SELECT COUNT(*) AS n FROM online_attempts WHERE exam_id = ${ex.id} AND status = 'Submitted'`;
      if (oeNum(pend[0].n) > 0) return res.status(409).json({ error: `${oeNum(pend[0].n)} paper(s) still need marking for the written answers.` });
    }
    await sql`UPDATE online_exams SET results_released = ${release ? 1 : 0} WHERE id = ${ex.id}`;
    res.status(200).json({ ok: true, released: release });
    if (release) (async () => { try {
      const rows = await sql`SELECT student_id FROM online_attempts WHERE exam_id = ${ex.id}`;
      for (const r of rows) await sendPushToStudent(r.student_id, { title: 'Exam result ready', body: `${ex.subject}: ${ex.title}`, tag: 'online-exam', url: '/' });
    } catch (e) { console.error('online exam release notify failed', e); } })();
  } catch (err) { console.error('online-exam release error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Push subscription endpoints ----------
// Any signed-in login can call these (not just Parent/Student) so a Teacher
// or Admin who wants their own notifications later isn't blocked by this
// route itself — today only the Parent/Student client code actually
// subscribes, matching the four event types this session added, which are
// all parent-facing.
app.get('/api/push/vapid-key', (req, res) => {
  if (!webPushConfigured()) return res.status(501).json({ error: 'Push notifications are not set up yet.' });
  return res.status(200).json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});
app.post('/api/push/subscribe', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const { endpoint, keys } = req.body || {};
    if (!endpoint || !keys || !keys.p256dh || !keys.auth) return res.status(400).json({ error: 'Invalid subscription.' });
    await sql`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
      VALUES (${req.authUser.id}, ${endpoint}, ${keys.p256dh}, ${keys.auth}, ${req.headers['user-agent'] || ''})
      ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)
    `;
    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error('push subscribe error:', err);
    return res.status(500).json({ error: 'Could not save your subscription.' });
  }
});
app.post('/api/push/unsubscribe', async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    if (!endpoint) return res.status(400).json({ error: 'Missing endpoint.' });
    await sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`;
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('push unsubscribe error:', err);
    return res.status(500).json({ error: 'Could not remove your subscription.' });
  }
});

// ---------- In-app notification bell ----------
// Every login (Student/Parent, Teacher/Staff, Admin/Principal) reads its own
// feed here — see recordNotification above for how rows land in this table,
// and the design comment on user_notifications for why this exists
// alongside (and independently of) Web Push.
function shapeNotification(r) {
  return { id: r.id, type: r.type, title: r.title, body: r.body, url: r.url, createdAt: r.created_at, read: !!r.read_at };
}
app.get('/api/notifications', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    // Most-recent-first, capped generously — this is a rolling feed, not an
    // archive; nothing here ever needs pagination in a single-school app.
    const rows = await sql`SELECT * FROM user_notifications WHERE user_id = ${req.authUser.id} ORDER BY created_at DESC LIMIT 200`;
    return res.status(200).json(rows.map(shapeNotification));
  } catch (err) {
    console.error('notifications list error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.put('/api/notifications/mark-all-read', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    await sql`UPDATE user_notifications SET read_at = now() WHERE user_id = ${req.authUser.id} AND read_at IS NULL`;
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('notifications mark-all-read error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.put('/api/notifications/:id/read', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    // Scoped to the caller's own id in the WHERE clause itself — reading
    // someone else's notification id can never mark a row that isn't yours.
    await sql`UPDATE user_notifications SET read_at = now() WHERE id = ${req.params.id} AND user_id = ${req.authUser.id} AND read_at IS NULL`;
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('notifications mark-read error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Delivery health for staff alerts (Admin / Principal only): for every staff member —
// do they have an active app login linked, how many phones/browsers are subscribed to
// push, how many alerts are still unread and when they last opened one. Lets the
// reminder screens say honestly "this teacher cannot receive app alerts" instead of
// reporting success for a message nobody can see.
app.get('/api/notifications/reach', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!['Admin', 'Principal'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only an Admin or Principal can view this.' });
    const staffRows = await sql`SELECT id, extra FROM staff`;
    const userRows = await sql`SELECT id, role FROM users WHERE deleted_at IS NULL`;
    const push = await sql`SELECT user_id, COUNT(*) AS c FROM push_subscriptions GROUP BY user_id`;
    const unread = await sql`SELECT user_id, COUNT(*) AS c, MAX(created_at) AS last_sent FROM user_notifications WHERE read_at IS NULL GROUP BY user_id`;
    const reads = await sql`SELECT user_id, MAX(read_at) AS last_read FROM user_notifications WHERE read_at IS NOT NULL GROUP BY user_id`;
    const uOk = new Set(userRows.map(u => u.id));
    const pMap = new Map(push.map(r => [r.user_id, Number(r.c)]));
    const uMap = new Map(unread.map(r => [r.user_id, { c: Number(r.c), last: r.last_sent }]));
    const rMap = new Map(reads.map(r => [r.user_id, r.last_read]));
    const out = staffRows.map(r => {
      const uid = r.extra && r.extra.linkedUserId;
      return { staffId: r.id, userId: uid || null, hasLogin: !!(uid && uOk.has(uid)), pushDevices: uid ? (pMap.get(uid) || 0) : 0,
        unread: uid && uMap.get(uid) ? uMap.get(uid).c : 0, lastRead: uid ? (rMap.get(uid) || null) : null };
    });
    return res.status(200).json({ pushConfigured: webPushConfigured(), staff: out });
  } catch (err) {
    console.error('notifications reach error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Which of these students can actually receive an app alert (a Student/Parent login linked to them, directly or as a sibling).
async function studentsWithLogin(studentIds) {
  const want = [...new Set((studentIds || []).map(String))]; const out = new Set(); if (!want.length) return out;
  const ph = want.map((_, i) => `$${i + 1}`).join(', ');
  (await sql.query(`SELECT linked_student_id FROM users WHERE linked_student_id IN (${ph}) AND deleted_at IS NULL`, want)).forEach(r => out.add(String(r.linked_student_id)));
  const sibs = await sql`SELECT sibling_ids FROM users WHERE sibling_ids IS NOT NULL AND sibling_ids <> '' AND deleted_at IS NULL`;
  const w = new Set(want); sibs.forEach(r => parseSibs(r.sibling_ids).forEach(x => { if (w.has(x)) out.add(x); }));
  return out;
}
// ONE push, each family its own balance: the Manage Fee "Notify" buttons and the Communications "Fee defaulters" audience both end here.
// Every family gets (1) a line in its app bell, (2) a phone alert on every device it has allowed, (3) WhatsApp when the school has it set up.
// The amounts come from the Manage Fee screen the office is looking at (same trust level as the notice broadcast).
// Without `force`, a family is reminded at most once per day, so a double click never sends twice.
app.post('/api/fee-reminders/send-now', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (await holdMessage(req, res, 'fee', 'Fee reminder', ((req.body || {}).items || []).length)) return;
    if (!(await checkModuleAccess(req, res, ['managefee']))) return;
    const b = req.body || {};
    const items = Array.isArray(b.items) ? b.items.slice(0, 3000) : [];
    if (!items.length) return res.status(400).json({ error: 'Nobody to remind.' });
    const force = b.force === true;
    const today = todayInSchoolTz();
    const online = razorpayConfigured();
    const noLogin = [], noDevice = [];
    let alerted = 0, whatsapp = 0, alreadyToday = 0, phoneAlerts = 0, skipped = 0;
    for (const it of items) {
      try {
        const id = String(it.studentId || ''); const amount = Math.round((Number(it.amount) || 0) * 100) / 100;
        if (!id || !(amount > 0)) { skipped++; continue; }
        const rows = await sql`SELECT * FROM students WHERE id = ${id} AND deleted_at IS NULL`;
        const st = rows[0]; if (!st) { skipped++; continue; }
        if (!force && !(await insertNotificationEventIfNew(id, 'fee_manual', today))) { alreadyToday++; continue; }
        const name = `${st.last_name} ${st.first_name}`;
        const overdue = Math.round((Number(it.overdueAmount) || 0) * 100) / 100;
        const due = /^\d{4}-\d{2}-\d{2}$/.test(String(it.nextDue || '')) ? dmyServer(it.nextDue) : '';
        const custom = String(it.message || '').trim().slice(0, 900);
        const body = custom || (overdue > 0
          ? `${name}'s fee balance is ${fmtMoneyServer(amount)}, of which ${fmtMoneyServer(overdue)} is overdue. Please pay at the school office${online ? ' or online from the app' : ''}.`
          : `${name}'s fee balance is ${fmtMoneyServer(amount)}${due ? ', next due on ' + due : ''}. Please pay at the school office${online ? ' or online from the app' : ''}.`);
        const userIds = await getStudentContactUserIds(id);
        if (!userIds.length) noLogin.push(name);
        else {
          const payload = { title: overdue > 0 ? 'Fee overdue' : 'Fee due', body, tag: 'fee-due', url: '/?view=myprofile' };
          if (b.push === false) { for (const u of new Set(userIds)) await recordNotification(u, payload); } // app bell only, as chosen
          else await sendPushToStudent(id, payload);
          alerted++;
          const ph = userIds.map((_, i) => `$${i + 1}`).join(', ');
          const dev = await sql.query(`SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id IN (${ph})`, userIds);
          if (Number(dev[0] && dev[0].c) > 0) phoneAlerts++; else noDevice.push(name);
        }
        if (whatsappConfigured() && b.whatsapp !== false) {
          const phone = getStudentParentPhone(st);
          if (phone) { await sendWhatsAppTemplate(phone, overdue > 0 ? 'FEE_DUE_AFTER' : 'FEE_DUE_BEFORE', [name, fmtMoneyServer(amount), due || dmyServer(today)]); whatsapp++; }
        }
      } catch (e) { console.error('fee send-now failed for', it && it.studentId, e); skipped++; }
    }
    return res.status(200).json({ ok: true, total: items.length, alerted, phoneAlerts, noLogin, noDeviceCount: noDevice.length, whatsapp, alreadyToday, skipped, webPush: webPushConfigured() });
  } catch (err) {
    console.error('fee send-now error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Delivery check for the office: of these students' families, who has a login, who actually received an alert with one of these
// titles in their app bell, who has opened it, and whose phone can receive alerts. Read-only; Admin / Principal / Accountant only.
app.post('/api/comms-delivery', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!['Admin', 'Principal', 'Accountant'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only the office can view this.' });
    const b = req.body || {};
    const ids = [...new Set((Array.isArray(b.studentIds) ? b.studentIds : []).map(String))].slice(0, 5000);
    const titles = (Array.isArray(b.titles) ? b.titles : []).map(t => String(t).slice(0, 200)).slice(0, 10);
    if (!ids.length || !titles.length) return res.status(400).json({ error: 'Need students and the notice title.' });
    const want = new Set(ids);
    const userRows = await sql`SELECT id, linked_student_id, sibling_ids FROM users WHERE deleted_at IS NULL AND ((linked_student_id IS NOT NULL AND linked_student_id <> '') OR (sibling_ids IS NOT NULL AND sibling_ids <> ''))`;
    const byStudent = new Map(); // student id -> login ids
    const add = (sid, uid) => { if (!want.has(sid)) return; if (!byStudent.has(sid)) byStudent.set(sid, new Set()); byStudent.get(sid).add(uid); };
    userRows.forEach(u => { if (u.linked_student_id) add(String(u.linked_student_id), u.id); parseSibs(u.sibling_ids).forEach(x => add(x, u.id)); });
    const allUsers = [...new Set([...byStudent.values()].flatMap(v => [...v]))];
    const notif = new Map(); // login id -> { got, read, last }
    const dev = new Set();
    const CH = 400;
    for (let i = 0; i < allUsers.length; i += CH) {
      const part = allUsers.slice(i, i + CH);
      const ph = part.map((_, k) => `$${k + 1}`).join(', ');
      const tph = titles.map((_, k) => `$${part.length + k + 1}`).join(', ');
      const n = await sql.query(`SELECT user_id, read_at, created_at FROM user_notifications WHERE user_id IN (${ph}) AND title IN (${tph})`, [...part, ...titles]);
      n.forEach(r => { const o = notif.get(r.user_id) || { got: 0, read: 0, last: null }; o.got++; if (r.read_at) o.read++; if (!o.last || r.created_at > o.last) o.last = r.created_at; notif.set(r.user_id, o); });
      const d = await sql.query(`SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id IN (${ph})`, part);
      d.forEach(r => dev.add(r.user_id));
    }
    const out = { students: ids.length, withLogin: 0, received: 0, opened: 0, phoneReady: 0, noLogin: [], loginButNoAlert: [], last: null };
    const nameOf = new Map();
    const need = ids.filter(id => !byStudent.has(id) || ![...byStudent.get(id)].some(u => notif.has(u)));
    if (need.length) {
      const ph = need.slice(0, 600).map((_, k) => `$${k + 1}`).join(', ');
      (await sql.query(`SELECT id, first_name, last_name, class_name, section FROM students WHERE id IN (${ph})`, need.slice(0, 600))).forEach(r => nameOf.set(String(r.id), `${r.last_name} ${r.first_name} (${r.class_name}${r.section ? '-' + r.section : ''})`));
    }
    for (const id of ids) {
      const users = byStudent.has(id) ? [...byStudent.get(id)] : [];
      if (!users.length) { out.noLogin.push(nameOf.get(id) || id); continue; }
      out.withLogin++;
      const got = users.map(u => notif.get(u)).filter(Boolean);
      if (!got.length) { out.loginButNoAlert.push(nameOf.get(id) || id); }
      else { out.received++; if (got.some(g => g.read > 0)) out.opened++; got.forEach(g => { if (!out.last || g.last > out.last) out.last = g.last; }); }
      if (users.some(u => dev.has(u))) out.phoneReady++;
    }
    out.noLoginCount = out.noLogin.length; out.loginButNoAlertCount = out.loginButNoAlert.length;
    out.noLogin = out.noLogin.slice(0, 40); out.loginButNoAlert = out.loginButNoAlert.slice(0, 40);
    return res.status(200).json(out);
  } catch (err) {
    console.error('comms delivery error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Fans a Communications ("Notice Board") message out to the actual logins
// its audience resolves to, replacing the old behavior where every
// "In-App" message was simply readable by every Student/Parent regardless
// of who it was actually addressed to (renderMyNoticesTab used to filter
// only on the channel, never the audience). The client already knows how to
// resolve "Whole Class" / "Section" / "Individual Student" / "Fee
// Defaulters" / "All Staff" into an exact list (see commsAudienceTargets()),
// so this trusts that list rather than re-deriving it server-side — same
// trust level the rest of this app already gives an authenticated
// Admin/Principal/comms_compose user over bulk writes.
app.post('/api/notifications/broadcast', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (await holdMessage(req, res, 'notice', `Notice: ${String((req.body || {}).title || '').slice(0, 120)}`, ((req.body || {}).studentIds || []).length + ((req.body || {}).staffIds || []).length)) return;
    if (!(await checkModuleAccess(req, res, ['announcements']))) return;
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 200);
    const body = String(b.body || '').trim().slice(0, 2000);
    if (!title || !body) return res.status(400).json({ error: 'Missing title or body.' });
    const type = String(b.type || 'circular').slice(0, 64);
    const url = b.url ? String(b.url).slice(0, 300) : '/?view=noticeboard';
    const studentIds = Array.isArray(b.studentIds) ? b.studentIds.filter(Boolean).slice(0, 5000) : [];
    const staffIds = Array.isArray(b.staffIds) ? b.staffIds.filter(Boolean).slice(0, 5000) : [];
    if (req.authUser.role === 'Teacher') {
      if (staffIds.length) return res.status(403).json({ error: TEACHER_NOTICE_MSG });
      const rooms = await teacherNoticeRooms(req.authUser.id);
      const map = await studentClassMap(studentIds);
      if (studentIds.some(id => !map[id] || !rooms.has(map[id].className + '|' + map[id].section))) return res.status(403).json({ error: TEACHER_NOTICE_MSG });
    }
    const userIds = new Set();
    let staffNoLogin = 0;
    if (studentIds.length) {
      const placeholders = studentIds.map((_, i) => `$${i + 1}`).join(', ');
      const rows = await sql.query(`SELECT id FROM users WHERE linked_student_id IN (${placeholders})`, studentIds);
      rows.forEach(r => userIds.add(r.id));
      (await familyUserIdsFor(studentIds)).forEach(id => userIds.add(id));
    }
    if (staffIds.length) {
      // staffIds here are staff.id (the roster this app already scopes
      // Communications' "All Staff" audience by) — resolved to logins via
      // the same extra.linkedUserId convention as getMyStaffRow, just in
      // bulk rather than one row at a time.
      const staffRows = await sql`SELECT extra FROM staff WHERE id IN (${staffIds})`;
      staffRows.forEach(r => { const uid = r.extra && r.extra.linkedUserId; if (uid) userIds.add(uid); else staffNoLogin++; });
    }
    const covered = await studentsWithLogin(studentIds);
    const noLoginN = studentIds.filter(id => !covered.has(String(id))).length;
    const wantPush = b.push === true;
    // Optional once-only guard (used by the automatic daily teacher reminders): the
    // same dedupeKey never reaches the same login twice, even if several Admin /
    // Principal sessions run the check at once.
    const dedupeKey = b.dedupeKey ? String(b.dedupeKey).slice(0, 150) : '';
    let notified = 0, skipped = 0;
    for (const uid of userIds) {
      if (dedupeKey && !(await insertNotificationEventIfNew('u:' + uid, 'broadcast', dedupeKey))) { skipped++; continue; }
      if (wantPush) await sendPushToUser(uid, { title, body, tag: type, url });
      else await recordNotification(uid, { title, body, tag: type, url });
      notified++;
    }
    return res.status(200).json({ ok: true, notified, skipped, resolved: userIds.size, pushed: wantPush, studentsWithoutLogin: noLoginN, staffWithoutLogin: staffNoLogin });
  } catch (err) {
    console.error('notifications broadcast error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Generic requester-facing decision notification — backs every approval
// flow that lives purely as a client-side KV record with no dedicated
// server route of its own (promotion/transfer/section requests, inventory
// change requests, fee discount requests): right after Admin/Principal
// decides one — from the Approvals Center or the item's own page — the
// client calls this so the ORIGINAL REQUESTER gets a push + in-app
// notification telling them the outcome, the same guarantee
// handleStaffLeaveRequests' PUT already gives leave decisions natively
// (see sendPushToUser calls there). Restricted to MANAGEMENT_ROLES since
// only they can actually decide any of these flows; the client only ever
// calls this immediately after its own successful decision, never as a
// generic message-to-anyone endpoint.
app.post('/api/notify-user', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!MANAGEMENT_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Admin or Principal access required.' });
    }
    const b = req.body || {};
    const userId = String(b.userId || '').trim();
    const title = String(b.title || '').trim().slice(0, 200);
    const body = String(b.body || '').trim().slice(0, 2000);
    const tag = String(b.tag || 'approval-decision').trim().slice(0, 64) || 'approval-decision';
    const url = b.url ? String(b.url).slice(0, 300) : '/';
    if (!userId || !title || !body) return res.status(400).json({ error: 'Missing userId, title, or body.' });
    await sendPushToUser(userId, { title, body, tag, url });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('notify-user error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// ---------- Biometric device attendance (optional, per-school integration) ----------
// Every biometric attendance device brand (eSSL, ZKTeco, Realtime, Mantra,
// ...) speaks its own protocol, and network biometric devices live on the
// school's own LAN, not the public internet — this cloud-hosted ERP has no
// way to dial into a school's private network to pull logs itself. So the
// integration point is the other direction: a small on-site "bridge"
// program (see ../biometric-bridge/ next to this file) runs on any PC on
// the SAME network as the device(s), polls them using their own SDK, and
// PUSHES new punches up to this endpoint over the internet — a direction
// that always works with no port-forwarding or firewall change needed.
//
// This is exactly as optional as the Razorpay integration above and follows
// the same pattern: a school that doesn't have a biometric device (or
// doesn't want to wire it up yet) simply never gets a BIOMETRIC_API_KEY
// and never runs the bridge, and every trace of this feature — the Staff
// form's Biometric ID field, the Staff Attendance "Biometric Sync" tab —
// stays hidden from that school's app entirely (see GET .../status below).
//
// Reads BIOMETRIC_API_KEY from Render's environment — set it on a school's
// service only once you're actually setting up their device bridge, and
// give the bridge the same value in its own .env.
// The routes live in addons/biometric.js (an optional add-on: they answer 403 unless the school's plan includes it).
// Who may use the Biometric Sync screen (Roles & Permissions > Staff > Biometric Sync). A role with no choice saved for it follows its
// Staff Attendance permission, so nobody loses access until the Admin narrows it. Admin is never restricted.
async function biometricCheckPerm(req, action) {
  if (!req.authUser) return false;
  const role = req.authUser.role;
  if (role === 'Admin') return true;
  const ov = await getRoleOverride(role);
  const pv = (k) => (ov && ov[k] !== undefined) ? !!ov[k][action] : null;
  let v = pv('staff_attendance_biometric'); if (v !== null) return v;
  v = pv('staff_attendance'); if (v !== null) return v;
  if (ov) return !!(pv('staff') || pv('attendance'));
  const defaults = SERVER_ROLE_VIEWS[role] || [];
  if (action === 'view') return defaults.includes('staff') || defaults.includes('attendance');
  return ['Principal', 'Office Assistant'].includes(role);
}
// Scouts & Guides: a minimal student list (name, class, section) for unit leaders, who otherwise only see the classes they teach.
// Loaded only when the Scouts screen is opened - never at sign-in. Rules live in addons/scouts-guides.js (directoryAllowed).
app.get('/api/scouts/students', async (req, res) => {
  try {
    if (!addonOn(scoutsAddon.ADDON.id)) return res.status(403).json({ error: "Scouts & Guides isn't included in your school's plan.", planRestricted: true });
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
    const kv = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'scouts-guides'}`;
    let d = kv.length ? kv[0].value : {}; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { d = {}; } }
    const me = await getMyStaffRow(req.authUser.id);
    if (!scoutsAddon.directoryAllowed(req.authUser.role, me ? me.id : null, d)) return res.status(403).json({ error: 'Only unit leaders can pick students from other classes.' });
    const rows = await sql`SELECT id, first_name, last_name, class_name, section, status FROM students WHERE deleted_at IS NULL`;
    return res.status(200).json(rows.map(scoutsAddon.directoryRow));
  } catch (e) { console.error('scouts students error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Scouts & Guides -> Student/Parent login: the child's own unit, meetings (present or not) and approved badges. Read-only.
app.get('/api/scouts/my-child', async (req, res) => {
  try {
    if (!addonOn(scoutsAddon.ADDON.id)) return res.status(200).json({ kids: [] });
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can see this.' });
    const urow = await sql`SELECT linked_student_id, sibling_ids FROM users WHERE id = ${req.authUser.id}`;
    if (!urow.length) return res.status(200).json({ kids: [] });
    const ids = new Set(); if (urow[0].linked_student_id) ids.add(String(urow[0].linked_student_id));
    if (await siblingsEnabled()) parseSibs(urow[0].sibling_ids).forEach(x => ids.add(String(x)));
    if (!ids.size) return res.status(200).json({ kids: [] });
    const kv = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'scouts-guides'}`;
    let d = kv.length ? kv[0].value : {}; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { d = {}; } }
    const kids = [];
    for (const id of ids) {
      const unit = (Array.isArray(d.units) ? d.units : []).find(u => u && Array.isArray(u.members) && u.members.indexOf(id) >= 0);
      if (!unit) continue;
      let leader = ''; if (unit.leaderStaffId) { const sr = await sql`SELECT first_name, last_name FROM staff WHERE id = ${unit.leaderStaffId}`; if (sr.length) leader = `${sr[0].first_name || ''} ${sr[0].last_name || ''}`.trim(); }
      const v = scoutsAddon.childView(d, id, leader); if (!v) continue;
      const st = await sql`SELECT first_name, last_name FROM students WHERE id = ${id} AND deleted_at IS NULL`; if (!st.length) continue;
      kids.push(Object.assign({ studentId: id, name: `${st[0].first_name || ''} ${st[0].last_name || ''}`.trim() }, v));
    }
    return res.status(200).json({ kids });
  } catch (e) { console.error('scouts my-child error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Scouts & Guides -> a leader's message to the parents of their own unit's members. The server works out the members itself.
// It goes through the same "messages need approval" rule and the same bell + phone notification as every other notice.
app.post('/api/scouts/notify', async (req, res) => {
  try {
    if (!addonOn(scoutsAddon.ADDON.id)) return res.status(403).json({ error: "Scouts & Guides isn't included in your school's plan.", planRestricted: true });
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const b = req.body || {};
    const title = String(b.title || '').trim(), text = String(b.body || '').trim();
    if (!title || !text) return res.status(400).json({ error: 'Please write a title and a message.' });
    const kv = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'scouts-guides'}`;
    let d = kv.length ? kv[0].value : {}; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { d = {}; } }
    const me = await getMyStaffRow(req.authUser.id);
    const unitId = String(b.unitId || '');
    if (!scoutsAddon.mayMessageUnit(req.authUser.role, me ? me.id : null, d, unitId)) return res.status(403).json({ error: 'Only the unit leader, the Admin or the Principal can message this unit\'s parents.' });
    const ids = scoutsAddon.unitMemberIds(d, unitId);
    if (!ids.length) return res.status(400).json({ error: 'This unit has no members yet.' });
    const unit = d.units.find(u => u.id === unitId);
    // A check before it reaches any family: a leader's message waits for the Admin or Principal (the Admin's matrix decides; ON by
    // default, whatever the general "messages need approval" setting says). Approving it replays this same request as the leader, so the same rules run again.
    const summary = `Scouts & Guides - ${unit.name}: ${title.slice(0, 100)}`;
    if (!req.__approvedReplay && scoutsAddon.messageNeedsApproval(req.authUser.role, d)) {
      const id = await storeHeld(req, 'notice', req.path, summary, text, ids.length, { method: req.method, path: req.path, body: { unitId, title, body: text } });
      return res.status(202).json({ held: true, id, message: 'Not sent yet. It is waiting for the Admin or Principal to approve.' });
    }
    if (await holdMessage(req, res, 'notice', summary, ids.length)) return;
    const msg = scoutsAddon.messageText(title, text, unit.name);
    const userIds = new Set();
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    (await sql.query(`SELECT id FROM users WHERE linked_student_id IN (${ph}) AND deleted_at IS NULL`, ids)).forEach(r => userIds.add(r.id));
    (await familyUserIdsFor(ids)).forEach(x => userIds.add(x));
    const covered = await studentsWithLogin(ids);
    let notified = 0;
    for (const uid of userIds) { await sendPushToUser(uid, { title: msg.title, body: msg.body, tag: 'scouts', url: '/' }); notified++; }
    auditNote(req.authUser.name, req.authUser.role, 'MESSAGE', 'scouts-guides', unitId, `message to parents of ${unit.name}: ${notified} logins`, req);
    return res.status(200).json({ ok: true, notified, members: ids.length, studentsWithoutLogin: ids.filter(id => !covered.has(String(id))).length });
  } catch (e) { console.error('scouts notify error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
biometricAddon.installRoutes(app, { sql, addonOn, checkModuleAccess, checkPerm: biometricCheckPerm, attendanceIsSingle, crypto, log: console.error, sendPush: sendPushToUser, staffUserId: getStaffUserId, once: insertNotificationEventIfNew });
// The students a signed-in parent/student login covers (the child linked to the login, plus brothers/sisters on a family login).
async function appraisalMyStudents(req) {
  const u = (await sql`SELECT linked_student_id, sibling_ids FROM users WHERE id = ${req.authUser.id}`)[0];
  if (!u) return [];
  const ids = new Set();
  if (u.linked_student_id) ids.add(String(u.linked_student_id));
  if (await siblingsEnabled()) parseSibs(u.sibling_ids).forEach(x => ids.add(x));
  const list = Array.from(ids); if (!list.length) return [];
  const ph = list.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await sql.query(`SELECT id, first_name, last_name, extra FROM students WHERE id IN (${ph}) AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`, list);
  return rows.map(r => ({ id: r.id, name: `${r.first_name || ''} ${r.last_name || ''}`.trim(), extra: r.extra }));
}
// Teacher Appraisal add-on: class visits, anonymous student feedback, training record and growth plan. Rules live in addons/teacher-appraisal.js.
appraisalAddon.installRoutes(app, {
  sql, addonOn, crypto, log: console.error, myStudents: appraisalMyStudents, getRoleOverride, getMyStaffRow, auditNote, portalFlag,
  today: () => todayInSchoolTz(),
  kvGet: async (key, dflt) => { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`; let v = r.length ? r[0].value : dflt; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = dflt; } } return Array.isArray(dflt) ? (Array.isArray(v) ? v : dflt) : (v || dflt); },
});
// Admissions & Retention add-on: enquiry tracker, reasons for leaving, referrals, strength, parent survey. Rules live in addons/admissions-retention.js.
helperAddon.installRoutes(app, { sql, addonOn, checkModuleAccess, crypto, log: console.error, getMyStaffRow });
retentionAddon.installRoutes(app, { sql, addonOn, portalFlag, crypto, log: console.error, myStudents: appraisalMyStudents, getRoleOverride, auditNote, today: () => todayInSchoolTz() });
// Learning Support (optional add-on, see addons/learning-support-v2.js): watch list, skill levels, plans, groups, follow-up, Principal dashboard. OFF until the Admin switches it on.
learnAddon.installRoutes(app, { sql, addonOn, crypto, log: console.error, myStudents: appraisalMyStudents, getRoleOverride, getTeacherScope, auditNote, todayInSchoolTz });
// Spoken English add-on: course for teachers and students, placement, lessons, assignments, dashboards. Rules live in addons/spoken-english.js.
spokenAddon.installRoutes(app, { sql, addonOn, crypto, log: console.error, myStudents: appraisalMyStudents, getRoleOverride, getMyStaffRow, auditNote, today: () => todayInSchoolTz(), teacherScope: getTeacherScope });

// ---------- Login ----------
// The only place a username/password pair is ever checked now that GET
// /api/users no longer sends passwords to the browser at all (see
// handleUsers and the migration above) — the app's own login screen, the
// "change my password" screens (which re-verify the current password
// before accepting a new one), and nothing else, all call this instead of
// comparing locally. Deliberately returns the same generic message on a
// bad username and a bad password, rather than confirming which one was
// wrong, so this can't be used to enumerate valid usernames.
// ---------- Login rate limiting ----------
// In-memory (per-process) tracking of failed login attempts, keyed by
// IP + username so one bad actor guessing one account can't lock out
// every other user, and one legitimate user mistyping their own password
// a few times doesn't get caught by someone else's attempts elsewhere.
// This is enough for this app's actual deployment — a single Render
// instance, no load balancer spreading requests across processes — without
// adding a dependency or a database table just to store short-lived
// counters that only ever need to survive a few minutes.

// Password rules. Staff with real power (Admin / Principal) need 8+ characters; everyone else 6+.
// Obvious choices are refused. Existing passwords are not touched — this applies when one is set or changed.
const COMMON_PASSWORDS = new Set(['password', 'password1', 'passw0rd', 'qwerty', 'qwerty123', 'abc123', 'abcd1234', 'admin', 'admin123', 'admin@123', 'welcome', 'welcome1', 'school', 'school123', 'letmein', 'iloveyou', 'india123', '123456', '1234567', '12345678', '123456789', '1234567890', '111111', '000000', '12341234']);
// Stricter rule for the logins that handle money or power: 8+ characters with at least one letter AND one number. Parents, students, teachers and
// other staff keep the lighter rule above. Admin can switch the stricter rule off (Configuration). Sign-in itself is never checked against this.
const STRICT_PASSWORD_ROLES = ['Admin', 'Principal', 'Accountant', 'Office Assistant'];
let strictStaffPasswords = true;
function passwordProblem(pw, role) {
  const p = String(pw || '');
  const strict = strictStaffPasswords && STRICT_PASSWORD_ROLES.includes(role);
  const min = (strict || role === 'Admin' || role === 'Principal') ? 8 : 6;
  if (p.length < min) return `Password must be at least ${min} characters.`;
  if (strict && !(/[A-Za-z]/.test(p) && /[0-9]/.test(p))) return 'For this login the password needs at least one letter and one number, for example Sunrise2027.';
  if (p.length > 100) return 'Password is too long.';
  if (/^(.)\1+$/.test(p)) return 'Choose a password that is not one repeated character.';
  if (COMMON_PASSWORDS.has(p.toLowerCase())) return 'That password is too easy to guess. Choose a different one.';
  return '';
}
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const loginAttempts = new Map(); // key -> { count, firstAttempt, blockedUntil }

function loginRateKey(req, username) {
  const fwd = req.headers['x-forwarded-for'];
  const ip = (fwd ? String(fwd).split(',')[0].trim() : '') || req.socket.remoteAddress || 'unknown';
  return ip + '|' + String(username || '').toLowerCase();
}

// Returns seconds remaining if this key is currently blocked, otherwise null.
function checkLoginRateLimit(key) {
  if (!loginThrottleEnabled) return null;
  const rec = loginAttempts.get(key);
  if (!rec) return null;
  if (rec.blockedUntil && Date.now() < rec.blockedUntil) {
    return Math.ceil((rec.blockedUntil - Date.now()) / 1000);
  }
  if (rec.blockedUntil && Date.now() >= rec.blockedUntil) {
    loginAttempts.delete(key); // block expired — start fresh
  }
  return null;
}

function recordLoginFailure(key) {
  if (!loginThrottleEnabled) return;
  const now = Date.now();
  let rec = loginAttempts.get(key);
  if (!rec || now - rec.firstAttempt > LOGIN_WINDOW_MS) {
    rec = { count: 0, firstAttempt: now, blockedUntil: null };
  }
  rec.count++;
  if (rec.count >= LOGIN_MAX_ATTEMPTS) {
    rec.blockedUntil = now + LOGIN_WINDOW_MS;
  }
  loginAttempts.set(key, rec);
}

function recordLoginSuccess(key) {
  loginAttempts.delete(key);
}
// A second, IP-independent counter per username. The per-IP key above can be dodged by sending a made-up
// X-Forwarded-For value on every attempt, which would allow unlimited password guessing against one account.
// This one counts failures for the username itself (many more allowed, so a real person is not locked out
// by an attacker's few tries) and slows guessing to a crawl.
const USER_FAIL_MAX = 25;
const USER_FAIL_BLOCK_MS = 10 * 60 * 1000;
const userFailures = new Map(); // username -> { count, firstAttempt, blockedUntil }
function userBlockSeconds(username) {
  if (!loginThrottleEnabled) return null;
  const r = userFailures.get(String(username || '').toLowerCase());
  if (r && r.blockedUntil && Date.now() < r.blockedUntil) return Math.ceil((r.blockedUntil - Date.now()) / 1000);
  return null;
}
function userFailure(username) {
  if (!loginThrottleEnabled) return;
  const k = String(username || '').toLowerCase(); const now = Date.now();
  let r = userFailures.get(k);
  if (!r || now - r.firstAttempt > LOGIN_WINDOW_MS) r = { count: 0, firstAttempt: now, blockedUntil: null };
  r.count++; if (r.count >= USER_FAIL_MAX) r.blockedUntil = now + USER_FAIL_BLOCK_MS;
  userFailures.set(k, r);
}
setInterval(() => { const n = Date.now(); for (const [k, r] of userFailures) if (n - r.firstAttempt > LOGIN_WINDOW_MS && (!r.blockedUntil || n > r.blockedUntil)) userFailures.delete(k); }, 5 * 60 * 1000).unref();

// Admin switch for the wrong-password limit (Configuration > two-step sign-in box). ON unless the Admin turned it off. Kept in memory and
// refreshed every 30 seconds (and at once when the Admin flips it), because the checks below run on every sign-in attempt.
let loginThrottleEnabled = true;
async function refreshLoginThrottle() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'login-throttle'`; let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } } loginThrottleEnabled = !(v && v.on === false); } catch (_) { /* keep the safe default: ON */ }
}
async function refreshPasswordPolicy() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'password-policy'`; let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } } strictStaffPasswords = !(v && v.strict === false); } catch (_) { /* keep the safe default: stricter rule ON */ }
}
setInterval(refreshPasswordPolicy, 30 * 1000).unref();
setTimeout(refreshPasswordPolicy, 3000).unref();
async function refreshCsrfGuard() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'csrf-guard'`; let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } } csrfGuardEnabled = !(v && v.on === false); } catch (_) { /* keep the safe default: ON */ }
}
setInterval(refreshCsrfGuard, 30 * 1000).unref();
setTimeout(refreshCsrfGuard, 3000).unref();
setInterval(refreshLoginThrottle, 30 * 1000).unref();
setTimeout(refreshLoginThrottle, 3000).unref();
// Sweep stale entries periodically so this Map doesn't grow unbounded over
// the life of the process. unref() so this timer never keeps the process
// alive on its own.
setInterval(() => {
  const now = Date.now();
  for (const [key, rec] of loginAttempts) {
    if ((!rec.blockedUntil || now > rec.blockedUntil) && now - rec.firstAttempt > LOGIN_WINDOW_MS) {
      loginAttempts.delete(key);
    }
  }
}, 10 * 60 * 1000).unref();

// Which side of the login screen's Staff / Parent & Student toggle each
// role belongs to. Purely a "you're on the wrong tab" guardrail, not a
// substitute for the per-route role checks a real authorization layer
// would add — a Teacher who successfully signs in here still gets
// whatever a Teacher session normally gets, same as before this existed.
const STAFF_LOGIN_ROLES = ['Admin', 'Principal', 'Accountant', 'Office Assistant', 'Teacher', 'Staff'];
const PARENT_LOGIN_ROLES = ['Student', 'Parent'];
// Who "Management" resolves to when a Student/Parent addresses a concern or
// submission to Management rather than a specific teacher — both roles see
// everything sent there (see /api/concerns/inbox and /api/submissions/inbox
// below), matching how the rest of the app already treats Admin and
// Principal as the two full-access staff roles.
const MANAGEMENT_ROLES = ['Admin', 'Principal'];
// Mirrors ATT_SESSIONS in index.html — kept as its own server-side constant
// (rather than importing across the client/server boundary) purely for
// validating a half-day leave request's session value in
// handleStaffLeaveRequests above.
const ATT_SESSIONS_SERVER = ['Morning', 'Afternoon'];

// ---------- Student/Parent self-service: "My Portal" reads ----------
// The generic staff-module permission gate below (RESOURCE_TO_MODULE +
// checkModuleAccess) is designed to control what STAFF roles can browse —
// but a Student/Parent self-service login structurally never has any of
// those staff modules (managefee, exams/result, attendance, ...), so every
// fetch these read-only "My Portal" screens make was silently 403ing and
// falling back to whatever this browser's own localStorage happened to
// have cached — showing fees/marks/attendance as empty or "still due" even
// when the real data says otherwise. See the two carve-outs below and the
// PARENT_SHARED_REFERENCE_RESOURCES/PARENT_SHARED_REFERENCE_KV_KEYS bypass
// further down in the main dispatcher.
//
// Two different fixes, by data shape:
//  - PARENT_OWN_RECORD_RESOURCES: a real per-student table (has a
//    student_id column). Scoped to just that login's own linked student —
//    never the whole school's rows — the same principle as the 'students'
//    carve-out itself.
//  - PARENT_SHARED_REFERENCE_RESOURCES: read-only reference data with no
//    student_id at all (this year's fee schedule, exam definitions/dates,
//    the subject list) — nothing in these is specific to any one student,
//    so there's no "own record" to scope to; a Student/Parent login is
//    simply allowed to read them like every other GET below, unchanged.
const PARENT_OWN_RECORD_RESOURCES = {
  payments: { table: 'payments', fields: () => SIMPLE_RESOURCES.payments.fields },
  discounts: { table: 'student_discounts', fields: () => SIMPLE_RESOURCES.discounts.fields },
  'extra-fees': { table: 'student_extra_fees', fields: () => SIMPLE_RESOURCES['extra-fees'].fields },
  'fee-year-history': { table: 'fee_year_history', fields: () => SIMPLE_RESOURCES['fee-year-history'].fields },
  'exam-results': { table: 'exam_results', fields: () => SIMPLE_RESOURCES['exam-results'].fields },
  attendance: { table: 'attendance_records', fields: () => SIMPLE_RESOURCES.attendance.fields },
};
// 'homework-items' added alongside the pre-existing three: a Student/Parent
// login has to be able to read homework (renderMySyllabusHomeworkTab) even
// though their role has no 'syllabus' module permission — same reasoning as
// fee-structure/exam-defs/subjects, nothing per-student to leak in a GET.
// 'holidays' added: the school's holiday calendar is the same for every family (date, name, type — nothing per-student), and the parent home / Updates feed need it to show "Holiday today" instead of "attendance not marked".
const PARENT_SHARED_REFERENCE_RESOURCES = ['fee-structure', 'exam-defs', 'subjects', 'homework-items', 'attendance-settings', 'holidays'];
// Same idea, one level down, for the generic /api/kv/:key store — right now
// just the late-fee policy (rate/grace period), which Fees needs to show an
// accurate "Outstanding" figure instead of silently treating every family
// as having no late fee at all.
// 'syllabus-topics' added here for the same reason 'homework-items' was
// added to PARENT_SHARED_REFERENCE_RESOURCES: renderMySyllabusHomeworkTab
// reads it directly for every Student/Parent login, and without this bypass
// that GET 403s for any role whose defaults don't include 'syllabus' (see
// SERVER_ROLE_VIEWS — Student/Parent's is just ['myprofile']), silently
// leaving the tab empty instead of erroring loudly.
// 'fee-schedule' added so a parent's Fees tab shows the same term due dates the
// office sees (it holds only dates and percentages, nothing per-student).
// The timetable's period times and working days are the same for everyone. 'timetable-entries' is also let through,
// but only the student's OWN class and section is returned (see parentScopedKvValue), never the whole school's.
const PARENT_SHARED_REFERENCE_KV_KEYS = ['late-fee-settings', 'syllabus-topics', 'fee-schedule', 'grading-scale', 'grading-schemes', 'timetable-periods', 'timetable-days', 'timetable-entries', 'exam-releases', 'portal-settings', 'admit-card-policy', 'fee-refunds'];
// A Teacher can always READ the timetable (periods, working days and entries) so My Day and My Timetable can show their own
// periods, even when the role's Roles & Permissions only switch on a timetable sub-tab. Writing still needs the Timetable permission.
function teacherReadsTimetable(req, key) {
  return req.method === 'GET' && !!req.authUser && req.authUser.role === 'Teacher' && ['timetable-periods', 'timetable-days', 'timetable-entries', 'timetable-shared-subjects'].includes(key);
}
// ---- Releasing marks to students and parents ----
// kv 'exam-releases' = { legacy:[examIds], released:{ 'examId|Class':{at,by} }, revised:{ 'examId|Class': iso } }.
// Marks of an exam stay hidden from Student/Parent logins until the Admin or Principal releases that exam for the class.
// Exams that already existed when this was switched on (legacy) stay visible. Until the list has been set up, nothing is hidden.
async function readExamReleases() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'exam-releases'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    return (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) ? v : null;
  } catch (_) { return null; }
}
// Admin switch (kv 'marks-late-entry' = {on:true}): lets teachers enter BLANK marks for exams already released (students who joined mid-year).
async function marksLateEntryOn() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'marks-late-entry'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    return !!(v && v.on === true);
  } catch (_) { return false; }
}
function examIsReleased(rel, examId, className) {
  if (!rel) return true;
  if (Array.isArray(rel.legacy) && rel.legacy.includes(examId)) return true;
  return !!(rel.released && rel.released[examId + '|' + className]);
}
// Which exams teachers have started entering marks for but that are not released yet, for the signed-in student's class.
// Only exam ids are returned (never any marks) so the portal can say "marks coming soon".
// A teacher sees only their own copies (never anyone else's), and can confirm "I received this".
async function readTeacherIssues() {
  const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'inventory-teacher-issues'`;
  let v = r.length ? r[0].value : []; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = []; } }
  return Array.isArray(v) ? v : [];
}
// Parents and students: the bus and trips of their own child, only while the Admin's switch is on.
async function readKvAny(key, dflt) {
  const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`;
  let v = r.length ? r[0].value : dflt; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = dflt; } }
  return v === null || v === undefined ? dflt : v;
}
app.get('/api/my-bus', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'You do not have permission to access this.' });
    if (!tripRules.parentsMaySeeBus(await readKvAny('transport-settings', {}))) return res.status(200).json({ enabled: false, items: [] });
    const u = (await sql`SELECT linked_student_id, sibling_ids FROM users WHERE id = ${req.authUser.id}`)[0];
    const ids = new Set(); if (u && u.linked_student_id) ids.add(String(u.linked_student_id));
    if (u && await siblingsEnabled()) parseSibs(u.sibling_ids).forEach(x => ids.add(x));
    const [trips, riders, routes, runs] = await Promise.all(['transport-trips', 'transport-trip-riders', 'transport-routes', 'transport-runs'].map(k => readKvAny(k, [])));
    const now = Date.now(), items = [];
    ids.forEach(id => items.push(...tripRules.busItemsForStudent(id, trips, riders, routes, runs, now)));
    return res.status(200).json({ enabled: true, items });
  } catch (err) { console.error('my-bus error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// ---------- Driver app: a driver sees and runs only the trips of their own bus ----------
let driverRunQueue = Promise.resolve();   // one change at a time, so two drivers pressing Start together never overwrite each other
async function driverContext(req) {
  if (!req.authUser) return { status: 401, error: 'Please sign in.' };
  if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) return { status: 403, error: 'You do not have permission to access this.' };
  const staff = await getMyStaffFull(req.authUser.id);
  if (!staff) return { status: 403, error: 'Your login is not linked to a staff profile yet.' };
  const fullName = (r) => [r.first_name, r.last_name].filter(Boolean).join(' ').trim();
  const allStaff = (await sql`SELECT id, first_name, last_name FROM staff`).map(r => ({ id: r.id, name: fullName(r) }));
  const routes = await readKvAny('transport-routes', []);
  const me = { id: staff.id, name: fullName(staff) };
  const mine = tripRules.driverRoutesFor(me, routes, allStaff);
  if (!mine.length) return { status: 403, error: 'No bus is assigned to you yet.' };
  return { staff: me, allStaff, routes };
}
async function driverBoard(ctx, nowMs) {
  const [trips, riders, runs, boardings] = await Promise.all(['transport-trips', 'transport-trip-riders', 'transport-runs', 'transport-boardings'].map(k => readKvAny(k, [])));
  const myRoutes = tripRules.driverRoutesFor(ctx.staff, ctx.routes, ctx.allStaff).map(r => r.id);
  const tripIds = new Set(trips.filter(t => myRoutes.includes(t.routeId)).map(t => t.id));
  const ids = [...new Set(riders.filter(r => tripIds.has(r.tripId)).map(r => String(r.studentId)))];
  const students = ids.length ? (await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE deleted_at IS NULL`).filter(r => ids.includes(String(r.id))).map(r => ({ id: r.id, name: [r.first_name, r.last_name].filter(Boolean).join(' '), className: r.class_name, section: r.section })) : [];
  return { trips, riders, runs, items: tripRules.driverTripsToday(ctx.staff, trips, riders, ctx.routes, runs, students, ctx.allStaff, nowMs, boardings) };
}
// The cards on the driver home beside the trips: their bus and their own punches today. Read-only and only about this driver.
async function driverExtras(ctx, nowMs, items) {
  const myRoutes = tripRules.driverRoutesFor(ctx.staff, ctx.routes, ctx.allStaff);
  const bus = myRoutes.map(r => ({ name: r.name || '', busNumber: r.busNumber || '', seats: r.capacity || null, stops: (r.stops || []).length,
    trips: items.filter(i => i.routeName === (r.name || '')).length, riders: items.filter(i => i.routeName === (r.name || '')).reduce((n, i) => Math.max(n, i.riders), 0) }));
  let punches = [];
  try {
    const date = tripRules.runDateIST(nowMs), from = new Date(date + 'T00:00:00+05:30'), to = new Date(from.getTime() + 24 * 3600e3);
    punches = (await sql`SELECT punched_at FROM biometric_punches WHERE staff_id = ${ctx.staff.id} AND punched_at >= ${from} AND punched_at < ${to} ORDER BY punched_at ASC`).map(r => new Date(r.punched_at).toISOString());
  } catch (e) { punches = []; }
  const done = items.filter(i => i.run && i.run.status === 'Completed').length, running = items.filter(i => i.run && i.run.status === 'Running').length;
  return { bus, punches, summary: { trips: items.length, done, running, students: items.reduce((n, i) => n + i.riders, 0) } };
}
app.get('/api/my-driver-trips', async (req, res) => {
  try {
    const ctx = await driverContext(req); if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });
    const now = Date.now(), b = await driverBoard(ctx, now);
    return res.status(200).json({ driver: ctx.staff.name, date: tripRules.runDateIST(now), now: new Date(now).toISOString(), trips: b.items, ...(await driverExtras(ctx, now, b.items)) });
  } catch (err) { console.error('my-driver-trips error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/my-driver-trips/:tripId/:action', async (req, res) => {
  try {
    const ctx = await driverContext(req); if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });
    const action = req.params.action, tripId = String(req.params.tripId || '');
    if (!['start', 'finish'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
    const result = await (driverRunQueue = driverRunQueue.catch(() => {}).then(async () => {
      const now = Date.now();
      const [trips, runs] = await Promise.all(['transport-trips', 'transport-runs'].map(k => readKvAny(k, [])));
      const myRoutes = tripRules.driverRoutesFor(ctx.staff, ctx.routes, ctx.allStaff).map(r => r.id);
      const allowed = trips.filter(t => myRoutes.includes(t.routeId)).map(t => t.id);
      const change = tripRules.driverRunChange(action, tripId, ctx.staff, trips, runs, now, allowed);
      if (change.error) return change;
      await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('transport-runs', ${JSON.stringify(change.next)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
      return { ok: true, now };
    }));
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    const b = await driverBoard(ctx, result.now);
    return res.status(200).json({ driver: ctx.staff.name, date: tripRules.runDateIST(result.now), now: new Date(result.now).toISOString(), trips: b.items, ...(await driverExtras(ctx, result.now, b.items)) });
  } catch (err) { console.error('driver run error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/my-driver-trips/:tripId/stops/:stopId/:action', async (req, res) => {
  try {
    const ctx = await driverContext(req); if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });
    const action = req.params.action === 'arrive' ? 'arrive' : req.params.action === 'mark' ? 'mark' : '';
    if (!action) return res.status(400).json({ error: 'Unknown action.' });
    const bodyIn = req.body || {};
    const result = await (driverRunQueue = driverRunQueue.catch(() => {}).then(async () => {
      const now = Date.now();
      const [trips, riders, runs, boardings] = await Promise.all(['transport-trips', 'transport-trip-riders', 'transport-runs', 'transport-boardings'].map(k => readKvAny(k, [])));
      const myRoutes = tripRules.driverRoutesFor(ctx.staff, ctx.routes, ctx.allStaff).map(r => r.id);
      const allowed = trips.filter(t => myRoutes.includes(t.routeId)).map(t => t.id);
      const change = tripRules.driverBoardingChange({ action, tripId: String(req.params.tripId), stopId: String(req.params.stopId), studentId: bodyIn.studentId, status: bodyIn.status, all: bodyIn.all === true }, ctx.staff, trips, riders, runs, Array.isArray(boardings) ? boardings : [], now, allowed);
      if (change.error) return change;
      await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('transport-boardings', ${JSON.stringify(change.next)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
      return { ok: true, now };
    }));
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    const b = await driverBoard(ctx, result.now);
    return res.status(200).json({ driver: ctx.staff.name, date: tripRules.runDateIST(result.now), now: new Date(result.now).toISOString(), trips: b.items, ...(await driverExtras(ctx, result.now, b.items)) });
  } catch (err) { console.error('driver boarding error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/my-copies', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
    const me = await getMyStaffRow(req.authUser.id);
    if (!me) return res.status(200).json([]);
    return res.status(200).json(copyRules.copiesForStaff(await readTeacherIssues(), me.id));
  } catch (err) { console.error('my-copies error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/my-copies/:id/ack', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
    const me = await getMyStaffRow(req.authUser.id);
    if (!me) return res.status(403).json({ error: 'Your login is not linked to a staff profile.' });
    const { issues, changed } = copyRules.acknowledgeCopy(await readTeacherIssues(), me.id, req.params.id, req.authUser.name, new Date().toISOString());
    if (!changed) return res.status(404).json({ error: 'Nothing to confirm for this copy.' });
    const json = JSON.stringify(issues);
    await sql`INSERT INTO kv_store (\`key\`, value, updated_at) VALUES ('inventory-teacher-issues', ${json}::jsonb, now()) ON DUPLICATE KEY UPDATE value = ${json}::jsonb, updated_at = now()`;
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('my-copies ack error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/my-exam-status', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'You do not have permission to access this.' });
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(200).json([]);
    const rel = await readExamReleases();
    const rows = await sql`SELECT DISTINCT r.exam_id AS exam_id FROM exam_results r JOIN students s ON s.id = r.student_id WHERE s.class_name = ${student.class_name} AND s.section = ${student.section}`;
    return res.status(200).json(rows.filter(r => !examIsReleased(rel, r.exam_id, student.class_name)).map(r => ({ examId: r.exam_id, state: 'entering' })));
  } catch (err) {
    console.error('my-exam-status error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Which exams the Admin/Principal has allowed this student's admit card for although fees are due. Only the student's own
// exam ids come back (never the reason or the amount), so the portal can show "your hall ticket is approved".
app.get('/api/my-admit-card-status', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'You do not have permission to access this.' });
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(200).json({ allowedExamIds: [] });
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'admit-card-exceptions'`;
    let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
    const ids = (v && typeof v === 'object' && !Array.isArray(v)) ? Object.keys(v).filter(k => k.endsWith('|' + student.id)).map(k => k.slice(0, k.length - student.id.length - 1)) : [];
    return res.status(200).json({ allowedExamIds: ids });
  } catch (err) {
    console.error('my-admit-card-status error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Class and section of the student a Student/Parent login is linked to ({} when none).
async function linkedStudentClass(userId) {
  try {
    const u = await sql`SELECT linked_student_id FROM users WHERE id = ${userId}`;
    const sid = u.length ? u[0].linked_student_id : '';
    if (!sid) return {};
    const m = await studentClassMap([sid]);
    return m[sid] || {};
  } catch (_) { return {}; }
}
// A Student/Parent login only ever receives its own class's timetable rows.
async function parentScopedKvValue(req, key, value) {
  if (key === 'fee-refunds' && req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
    // A parent sees only refunds of their OWN child, and only what the fee screen needs (no bank account, notes or audit trail).
    let list = value; if (typeof list === 'string') { try { list = JSON.parse(list); } catch (_) { list = []; } }
    if (!Array.isArray(list)) return [];
    const me = await getLinkedStudent(req.authUser.id);
    if (!me) return [];
    return list.filter(r => r && r.studentId === me.id).map(r => ({
      id: r.id, refundNo: r.refundNo, studentId: r.studentId, status: r.status, method: r.method, total: r.total,
      date: r.date || r.processedAt || r.createdAt || '', lines: (r.lines || []).map(l => ({ paymentId: l.paymentId, amount: l.amount })),
    }));
  }
  if (key !== 'timetable-entries' || !req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return value;
  let v = value; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = []; } }
  if (!Array.isArray(v)) return [];
  const cls = await linkedStudentClass(req.authUser.id);
  if (!cls.className) return [];
  return v.filter(e => e && e.className === cls.className && e.section === cls.section);
}

// Lets the login page show the "demo" banner and the demo logins. Reveals nothing when not a demo.
app.get('/api/demo-info', (req, res) => {
  if (!DEMO_MODE) return res.status(200).json({ demo: false, test: TEST_MODE });
  return res.status(200).json({ demo: true, password: process.env.DEMO_PASSWORD || 'Demo@123',
    logins: [['demo.admin','Admin'],['demo.principal','Principal'],['demo.accountant','Accountant'],['demo.office','Office Assistant'],['demo.teacher','Teacher'],['demo.parent','Parent'],['demo.student','Student']] });
});

app.post('/api/login', async (req, res) => {
  try {
    const { username, password, audience } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Username and password are required.' });
    const rateKey = loginRateKey(req, username);
    const blockedForSeconds = checkLoginRateLimit(rateKey) || userBlockSeconds(username);
    if (blockedForSeconds) {
      auditFailedLogin(req, username, 'LOGIN_BLOCKED');
      const mins = Math.ceil(blockedForSeconds / 60);
      return res.status(429).json({ error: `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` });
    }
    const rows = await sql`SELECT * FROM users WHERE LOWER(username) = LOWER(${String(username)}) AND deleted_at IS NULL`;
    if (!rows.length) { recordLoginFailure(rateKey); userFailure(username); auditFailedLogin(req, username); return res.status(401).json({ error: 'Invalid username or password.' }); }
    const user = rows[0];
    const ok = await bcrypt.compare(String(password), user.password || '');
    if (!ok) { recordLoginFailure(rateKey); userFailure(username); auditFailedLogin(req, username); return res.status(401).json({ error: 'Invalid username or password.' }); }
    // Checked only after the password is already confirmed correct, so this
    // never gives anyone a way to learn an account's role without already
    // knowing its password — at that point they could just switch tabs
    // anyway. Treated as a successful login for rate-limiting purposes
    // (it's a real account with the real password, just the wrong tab).
    // A manual, vendor-triggered access cutoff for non-payment (see
    // vendor-reporting.js's isAccessSuspended) — never automatic, and Admin
    // always stays able to sign in so the school can see why and reach the
    // vendor. Checked after the password so this never leaks anything to a
    // wrong guess; a correct one still counts as a successful attempt.
    if (user.role !== 'Admin') {
      const access = isAccessSuspended();
      if (access.suspended) {
        recordLoginSuccess(rateKey);
        return res.status(403).json({
          error: access.reason
            ? `Access is temporarily suspended: ${access.reason} Please contact your school office.`
            : 'Access to this ERP has been temporarily suspended due to a pending payment. Please contact your school office.',
          accessSuspended: true,
        });
      }
    }
    // Anyone who is not a Student or Parent is staff, including roles the
    // school created itself (Driver, Librarian...). The old check allowed
    // only a fixed list, so a custom role was wrongly sent to the other tab.
    if (audience === 'staff' && PARENT_LOGIN_ROLES.includes(user.role)) {
      recordLoginSuccess(rateKey);
      return res.status(403).json({ error: 'This is a Parent/Student account — switch to the "Parent & Student" tab to sign in.', wrongAudience: true });
    }
    if (audience === 'parent' && !PARENT_LOGIN_ROLES.includes(user.role)) {
      recordLoginSuccess(rateKey);
      return res.status(403).json({ error: 'This is a Staff account — switch to the "Staff" tab to sign in.', wrongAudience: true });
    }
    // Two-step sign-in: password is right, but this account has a second step turned on. No session yet —
    // hand back a short-lived ticket; the session is only created by /api/login/2fa. The failed-attempt
    // counter is NOT cleared here, so knowing the password never buys unlimited code guesses.
    if (twofaRolesNow().includes(user.role) && user.twofa_method) {
      const token = crypto.randomBytes(24).toString('hex');
      const p = { userId: user.id, exp: Date.now() + 5 * 60 * 1000, tries: 0, method: user.twofa_method, rateKey, emailHash: null, emailExp: 0, lastSend: 0 };
      pending2fa.set(token, p);
      if (user.twofa_method === 'email') {
        try { await sendLoginEmailCode(p, user); }
        catch (e) { console.error('2fa email send failed:', e.message); return res.status(503).json({ error: 'Could not send the sign-in code by email right now. Use one of your recovery codes, or try again in a minute.', twofaEmailFailed: true, twofaRequired: true, token, method: 'email', emailMasked: maskEmail(user.twofa_email) }); }
      }
      return res.status(200).json({ twofaRequired: true, token, method: user.twofa_method, emailMasked: user.twofa_method === 'email' ? maskEmail(user.twofa_email) : '' });
    }
    recordLoginSuccess(rateKey);
    return await completeLogin(req, res, user);
  } catch (err) {
    console.error('login error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});


// ---------- Two-step sign-in (Admin / Principal) ----------
const TWOFA_ROLES = ['Admin', 'Principal'];
// The Accountant may OPT IN to two-step sign-in, but only when the Admin has allowed it for the school (Configuration). It ships OFF. It is never
// forced: "Require two-step sign-in" stays an Admin / Principal rule. Switching it off again stops the code being asked for at sign-in.
const TWOFA_OPTIONAL_ROLES = ['Accountant'];
let twofaAccountantOn = false;
const twofaRolesNow = () => twofaAccountantOn ? [...TWOFA_ROLES, ...TWOFA_OPTIONAL_ROLES] : TWOFA_ROLES;
async function refreshTwofaAccountant() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'twofa-accountant'`; let v = r.length ? r[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } } twofaAccountantOn = !!(v && v.on === true); } catch (_) { /* keep the current value */ }
}
setInterval(refreshTwofaAccountant, 30 * 1000).unref();
setTimeout(refreshTwofaAccountant, 3000).unref();
const pending2fa = new Map();   // login ticket -> { userId, exp, tries, method, rateKey, emailHash, emailExp, lastSend }
const enroll2fa = new Map();    // userId -> { method, secret|email, emailHash, exp, tries }
setInterval(() => { const n = Date.now(); for (const [k, v] of pending2fa) if (v.exp < n) pending2fa.delete(k); for (const [k, v] of enroll2fa) if (v.exp < n) enroll2fa.delete(k); }, 60 * 1000).unref();
const TWOFA_ISSUER = () => (process.env.SCHOOL_NAME || 'School ERP').slice(0, 40);

async function completeLogin(req, res, user) {
  const shaped = simpleToAppShape(user, SIMPLE_RESOURCES.users.fields);
  delete shaped.password;
  // So the client can hide a nav item the school's Plan doesn't include —
  // same idea as the ROLE_VIEWS shape it already gets, just billing-driven
  // instead of role-driven. See checkPlanModuleAccess above for enforcement.
  shaped.moduleAccess = getModuleAccess();
  shaped.twofaEnabled = !!user.twofa_method;
  delete shaped.siblingIds; shaped.children = await childrenOfUser(user).catch(() => []);
  shaped.mustSetup2fa = ['Admin', 'Principal'].includes(user.role) && !user.twofa_method && await require2faOn();
  shaped.mustChangePassword = !!Number(user.must_change_password || 0);
  await createSession(req, res, user);
  auditNote(user.name, user.role, 'LOGIN', 'sign-in', user.id, user.twofa_method ? 'with two-step code' : null, clientIp(req));
  return res.status(200).json(shaped);
}
async function sendLoginEmailCode(p, user) {
  const code = newEmailCode();
  await sendMail({ to: user.twofa_email, subject: 'Your sign-in code', text: `Your sign-in code is ${code}\n\nIt works for 5 minutes. If this was not you, change your password.` });
  p.emailHash = hashCode(code); p.emailExp = Date.now() + 5 * 60 * 1000; p.lastSend = Date.now();
}
// Tries a typed code as a recovery code, or the user's current method code. Returns { ok, usedRecovery }.
async function check2faCode(user, p, rawCode) {
  const code = String(rawCode || '').trim();
  if (!code) return { ok: false };
  const looksRecovery = /[A-Za-z]/.test(code) || /-/.test(code);
  if (looksRecovery) {
    let list = []; try { list = JSON.parse(user.twofa_recovery || '[]'); } catch (_) {}
    const h = hashCode(code);
    if (list.includes(h)) {
      await sql`UPDATE users SET twofa_recovery = ${JSON.stringify(list.filter(x => x !== h))} WHERE id = ${user.id}`;
      return { ok: true, usedRecovery: true };
    }
    return { ok: false };
  }
  if (p.method === 'email') {
    if (p.emailHash && Date.now() < p.emailExp && hashCode(code) === p.emailHash) { p.emailHash = null; return { ok: true }; }
    return { ok: false };
  }
  const step = checkTotp(user.totp_secret, code);
  if (step === null) return { ok: false };
  if (user.twofa_last_step != null && step <= Number(user.twofa_last_step)) return { ok: false }; // same code can't be used twice
  await sql`UPDATE users SET twofa_last_step = ${step} WHERE id = ${user.id}`;
  return { ok: true };
}
app.post('/api/login/2fa', async (req, res) => {
  try {
    const { token, code } = req.body || {};
    const p = pending2fa.get(String(token || ''));
    if (!p || p.exp < Date.now()) { pending2fa.delete(String(token || '')); return res.status(401).json({ error: 'Your sign-in took too long. Please sign in again.', expired: true }); }
    const blocked = checkLoginRateLimit(p.rateKey);
    if (blocked) { pending2fa.delete(token); return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(blocked / 60)} minute${Math.ceil(blocked / 60) === 1 ? '' : 's'}.` }); }
    const rows = await sql`SELECT * FROM users WHERE id = ${p.userId} AND deleted_at IS NULL`;
    if (!rows.length || !rows[0].twofa_method) { pending2fa.delete(token); return res.status(401).json({ error: 'Please sign in again.', expired: true }); }
    const user = rows[0];
    const r = await check2faCode(user, p, code);
    if (!r.ok) {
      recordLoginFailure(p.rateKey);
      userFailure(user.username);
      auditNote(user.name, user.role, 'TWOFA_FAILED', 'sign-in', user.id, 'wrong two-step code', clientIp(req));
      p.tries++;
      if (p.tries >= 5) { pending2fa.delete(token); return res.status(401).json({ error: 'Too many wrong codes. Please sign in again.', expired: true }); }
      return res.status(401).json({ error: 'That code is not right. Check the code and try again.' });
    }
    pending2fa.delete(token);
    recordLoginSuccess(p.rateKey);
    if (r.usedRecovery) await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${user.name}, ${user.role}, 'NOTE', 'twofa_recovery_code_used', ${user.id})`.catch(() => {});
    const out = await completeLogin(req, res, user);
    return out;
  } catch (err) {
    console.error('login 2fa error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.post('/api/login/2fa/email', async (req, res) => {
  try {
    const p = pending2fa.get(String((req.body && req.body.token) || ''));
    if (!p || p.exp < Date.now() || p.method !== 'email') return res.status(401).json({ error: 'Please sign in again.', expired: true });
    if (Date.now() - p.lastSend < 30000) return res.status(429).json({ error: 'A code was just sent. Please wait half a minute before asking for another.' });
    const rows = await sql`SELECT * FROM users WHERE id = ${p.userId} AND deleted_at IS NULL`;
    if (!rows.length) return res.status(401).json({ error: 'Please sign in again.', expired: true });
    await sendLoginEmailCode(p, rows[0]);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('2fa email resend error:', err.message);
    return res.status(503).json({ error: 'Could not send the email right now. Use a recovery code, or try again in a minute.' });
  }
});

// Own-account setup. Only Admin / Principal accounts can turn this on.
function twofaGate(req, res) {
  if (!req.authUser || req.authUser.id === 'vendor-support') { res.status(403).json({ error: 'Not available for this session.' }); return false; }
  if (!twofaRolesNow().includes(req.authUser.role)) { res.status(403).json({ error: req.authUser.role === 'Accountant' ? 'Two-step sign-in for the Accountant is not switched on for this school. Ask the Admin.' : 'Two-step sign-in is for Admin and Principal accounts.' }); return false; }
  return true;
}
async function twofaPasswordOk(userId, password) {
  const rows = await sql`SELECT password FROM users WHERE id = ${userId} AND deleted_at IS NULL`;
  return rows.length && await bcrypt.compare(String(password || ''), rows[0].password || '');
}
app.get('/api/account/2fa', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.id === 'vendor-support') return res.status(200).json({ allowed: false });
    if (!twofaRolesNow().includes(req.authUser.role)) return res.status(200).json({ allowed: false });
    const rows = await sql`SELECT twofa_method, twofa_email, twofa_recovery FROM users WHERE id = ${req.authUser.id}`;
    const u = rows[0] || {}; let left = 0; try { left = JSON.parse(u.twofa_recovery || '[]').length; } catch (_) {}
    return res.status(200).json({ allowed: true, enabled: !!u.twofa_method, method: u.twofa_method || '', emailAvailable: smtpConfigured(), emailMasked: u.twofa_method === 'email' ? maskEmail(u.twofa_email) : '', recoveryLeft: left });
  } catch (err) { console.error('2fa status error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/2fa/start', async (req, res) => {
  try {
    if (!twofaGate(req, res)) return;
    const { method, password, email } = req.body || {};
    if (!await twofaPasswordOk(req.authUser.id, password)) return res.status(400).json({ error: 'Your password is not right.' });
    if (method === 'app') {
      const secret = newTotpSecret();
      enroll2fa.set(req.authUser.id, { method: 'app', secret, exp: Date.now() + 15 * 60 * 1000, tries: 0 });
      const rows = await sql`SELECT username FROM users WHERE id = ${req.authUser.id}`;
      return res.status(200).json({ secret, otpauth: otpauthUrl(secret, (rows[0] && rows[0].username) || 'user', TWOFA_ISSUER()) });
    }
    if (method === 'email') {
      if (!smtpConfigured()) return res.status(400).json({ error: 'Email sending is not set up for this school yet. Use the authenticator app, or ask your vendor to set up email.' });
      if (!looksLikeEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
      const code = newEmailCode();
      try { await sendMail({ to: String(email).trim(), subject: 'Confirm two-step sign-in', text: `Your confirmation code is ${code}\n\nIt works for 15 minutes.` }); }
      catch (e) { console.error('2fa enroll email failed:', e.message); return res.status(503).json({ error: 'Could not send the email. Check the address and try again.' }); }
      enroll2fa.set(req.authUser.id, { method: 'email', email: String(email).trim(), emailHash: hashCode(code), exp: Date.now() + 15 * 60 * 1000, tries: 0 });
      return res.status(200).json({ sent: true, emailMasked: maskEmail(email) });
    }
    return res.status(400).json({ error: 'Choose the authenticator app or email.' });
  } catch (err) { console.error('2fa start error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/2fa/confirm', async (req, res) => {
  try {
    if (!twofaGate(req, res)) return;
    const e = enroll2fa.get(req.authUser.id);
    if (!e || e.exp < Date.now()) return res.status(400).json({ error: 'The setup timed out. Please start again.' });
    const code = String((req.body && req.body.code) || '').replace(/\s+/g, '');
    let ok = false;
    if (e.method === 'app') ok = checkTotp(e.secret, code) !== null;
    else ok = hashCode(code) === e.emailHash;
    if (!ok) { e.tries++; if (e.tries >= 8) enroll2fa.delete(req.authUser.id); return res.status(400).json({ error: 'That code is not right. Try the newest code.' }); }
    const codes = newRecoveryCodes(8);
    await sql`UPDATE users SET twofa_method = ${e.method}, totp_secret = ${e.method === 'app' ? e.secret : null}, twofa_email = ${e.method === 'email' ? e.email : null}, twofa_recovery = ${JSON.stringify(codes.map(hashCode))}, twofa_last_step = ${e.method === 'app' ? Math.floor(Date.now() / 30000) : null} WHERE id = ${req.authUser.id}`;
    enroll2fa.delete(req.authUser.id);
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', ${'twofa_enabled_' + e.method}, ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true, method: e.method, recoveryCodes: codes });
  } catch (err) { console.error('2fa confirm error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/2fa/disable', async (req, res) => {
  try {
    if (!twofaGate(req, res)) return;
    if (TWOFA_ROLES.includes(req.authUser.role) && await require2faOn()) return res.status(400).json({ error: 'Your school requires two-step sign-in for Admin and Principal accounts, so it cannot be turned off.' });
    const { password, code } = req.body || {};
    if (!await twofaPasswordOk(req.authUser.id, password)) return res.status(400).json({ error: 'Your password is not right.' });
    const rows = await sql`SELECT * FROM users WHERE id = ${req.authUser.id}`;
    const user = rows[0];
    if (user && user.twofa_method) {
      const p = { method: user.twofa_method, emailHash: null, emailExp: 0 };
      if (user.twofa_method === 'email') {
        // email accounts prove themselves with a recovery code here (an emailed code would need a second round trip)
        if (!/[A-Za-z-]/.test(String(code || ''))) return res.status(400).json({ error: 'Enter one of your recovery codes (like A1B2C-3D4E5) to turn this off.' });
      }
      const r = await check2faCode(user, p, code);
      if (!r.ok) return res.status(400).json({ error: 'That code is not right.' });
    }
    await sql`UPDATE users SET twofa_method = NULL, totp_secret = NULL, twofa_email = NULL, twofa_recovery = NULL, twofa_last_step = NULL WHERE id = ${req.authUser.id}`;
    has2faCache.delete(req.authUser.id);
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', 'twofa_disabled', ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('2fa disable error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin: who has it on, and a reset for a colleague who lost their phone and recovery codes.
app.get('/api/account/2fa/overview', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Admin access required.' });
    const rows = await sql`SELECT id, name, username, role, twofa_method FROM users WHERE role IN ('Admin', 'Principal', 'Accountant') AND deleted_at IS NULL ORDER BY role, name`;
    return res.status(200).json({ emailAvailable: smtpConfigured(), accountantAllowed: twofaAccountantOn, users: rows.filter(r => twofaRolesNow().includes(r.role)).map(r => ({ id: r.id, name: r.name, username: r.username, role: r.role, method: r.twofa_method || '' })) });
  } catch (err) { console.error('2fa overview error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin: read / switch the "require two-step sign-in" rule.
app.get('/api/account/2fa/policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Admin access required.' });
    req2faCache.t = 0;
    const rows = await sql`SELECT twofa_method FROM users WHERE role IN ('Admin', 'Principal') AND deleted_at IS NULL`;
    return res.status(200).json({ required: await require2faOn(), total: rows.length, protectedCount: rows.filter(r => r.twofa_method).length });
  } catch (err) { console.error('2fa policy error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/2fa/policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support') return res.status(403).json({ error: 'Admin access required.' });
    const on = !!(req.body && req.body.required);
    if (on) {
      const me = await sql`SELECT twofa_method FROM users WHERE id = ${req.authUser.id}`;
      if (!me.length || !me[0].twofa_method) return res.status(400).json({ error: 'Turn on two-step sign-in for your own account first (My Account), then switch this on.' });
    }
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('require-2fa', ${JSON.stringify({ on })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    req2faCache = { on, t: Date.now() }; has2faCache.clear();
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', ${on ? 'twofa_required_on' : 'twofa_required_off'}, ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true, required: on });
  } catch (err) { console.error('2fa policy save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin: read / switch the wrong-password limit (5 wrong tries from one phone or 25 on one login name blocks sign-in for 10-15 minutes).
app.get('/api/account/login-throttle/policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Admin access required.' });
    await refreshLoginThrottle();
    return res.status(200).json({ on: loginThrottleEnabled, maxTries: LOGIN_MAX_ATTEMPTS, minutes: Math.round(LOGIN_WINDOW_MS / 60000) });
  } catch (err) { console.error('login throttle policy error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/login-throttle/policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Admin access required.' });
    const on = !!(req.body && req.body.on);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('login-throttle', ${JSON.stringify({ on })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    loginThrottleEnabled = on;
    if (on) { loginAttempts.clear(); userFailures.clear(); }   // start counting from a clean slate
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', ${on ? 'login_throttle_on' : 'login_throttle_off'}, ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true, on });
  } catch (err) { console.error('login throttle save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin: read / switch the stricter staff password rule (8+ characters with a letter and a number for Admin, Principal, Accountant, Office Assistant).
app.get('/api/account/password-policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Admin access required.' });
    await refreshPasswordPolicy();
    return res.status(200).json({ strict: strictStaffPasswords, roles: STRICT_PASSWORD_ROLES });
  } catch (err) { console.error('password policy error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/password-policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Admin access required.' });
    const strict = !!(req.body && req.body.strict);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('password-policy', ${JSON.stringify({ strict })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    strictStaffPasswords = strict;
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', ${strict ? 'password_policy_strict_on' : 'password_policy_strict_off'}, ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true, strict });
  } catch (err) { console.error('password policy save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin: allow / stop two-step sign-in for the Accountant (ships OFF).
app.post('/api/account/2fa/accountant', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Admin access required.' });
    const on = !!(req.body && req.body.on);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('twofa-accountant', ${JSON.stringify({ on })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    twofaAccountantOn = on;
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', ${on ? 'twofa_accountant_allowed' : 'twofa_accountant_stopped'}, ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true, on });
  } catch (err) { console.error('2fa accountant switch error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Admin: read / switch the cross-site request guard (ships ON).
app.get('/api/account/csrf-guard/policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Admin access required.' });
    await refreshCsrfGuard();
    return res.status(200).json({ on: csrfGuardEnabled });
  } catch (err) { console.error('csrf guard policy error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/csrf-guard/policy', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Admin access required.' });
    const on = !!(req.body && req.body.on);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('csrf-guard', ${JSON.stringify({ on })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    csrfGuardEnabled = on;
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', ${on ? 'csrf_guard_on' : 'csrf_guard_off'}, ${req.authUser.id})`.catch(() => {});
    return res.status(200).json({ ok: true, on });
  } catch (err) { console.error('csrf guard save error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/account/2fa/reset', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.id === 'vendor-support') return res.status(403).json({ error: 'Admin access required.' });
    const id = String((req.body && req.body.userId) || '');
    const rows = await sql`SELECT id, name, role FROM users WHERE id = ${id} AND deleted_at IS NULL`;
    if (!rows.length || ![...TWOFA_ROLES, ...TWOFA_OPTIONAL_ROLES].includes(rows[0].role)) return res.status(404).json({ error: 'Account not found.' });
    await sql`UPDATE users SET twofa_method = NULL, totp_secret = NULL, twofa_email = NULL, twofa_recovery = NULL, twofa_last_step = NULL WHERE id = ${id}`;
    has2faCache.delete(id);
    await sql`INSERT INTO audit_log (actor_name, actor_role, method, resource, record_id) VALUES (${req.authUser.name}, ${req.authUser.role}, 'NOTE', 'twofa_reset', ${id})`.catch(() => {});
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('2fa reset error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// Names of the people who can sign off a fee discount (Admin / Principal). The users list itself is Admin-only,
// so an Office Assistant needs this narrow read to fill the "Select approver" box. Names and ids only.
app.get('/api/approvers', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Please sign in.' });
    const rows = await sql`SELECT id, name, role FROM users WHERE role IN ('Admin', 'Principal') AND deleted_at IS NULL ORDER BY role, name`;
    return res.status(200).json({ approvers: rows.map(r => ({ id: r.id, name: r.name, role: r.role })) });
  } catch (err) { console.error('approvers error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

app.post('/api/logout', async (req, res) => {
  try {
    if (req.authUser) auditNote(req.authUser.name, req.authUser.role, 'LOGOUT', 'sign-in', req.authUser.id, null, clientIp(req));
    await swDestroyAlt(req);
    await destroySession(req, res);
    res.setHeader('Set-Cookie', ['sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0', 'sid_alt=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0']);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('logout error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// ---------- Self-service account (any signed-in user, own record only) ----------
// 'users' is Admin-only for writes (see the resource === 'users' gate in the
// generic handler), which is right for managing OTHER people's logins but
// meant a Teacher/Accountant/etc. could never save their own photo, name or
// password — the request was refused and the change silently stayed local.
// These two endpoints let a signed-in user change only their OWN name, photo
// and password: the target row always comes from the session, never from the
// request body, so nobody can use them to touch another account or role.
app.put('/api/account/profile', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.id === 'vendor-support') return res.status(403).json({ error: 'Not available for this session.' });
    const name = String((req.body && req.body.name) || '').trim();
    const photo = String((req.body && req.body.photo) || '');
    if (!name) return res.status(400).json({ error: 'Enter your name.' });
    if (name.length > 120) return res.status(400).json({ error: 'Name is too long.' });
    if (photo && !/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(photo)) return res.status(400).json({ error: 'Photo must be an image.' });
    if (photo.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'Photo is too large. Please choose a smaller image.' });
    await sql`UPDATE users SET name = ${name}, photo = ${photo || null} WHERE id = ${req.authUser.id} AND deleted_at IS NULL`;
    return res.status(200).json({ ok: true, name, photo });
  } catch (err) {
    console.error('account profile error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.post('/api/account/password', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.id === 'vendor-support') return res.status(403).json({ error: 'Not available for this session.' });
    const current = String((req.body && req.body.current) || '');
    const next = String((req.body && req.body.next) || '');
    const problem = passwordProblem(next, req.authUser.role);
    if (problem) return res.status(400).json({ error: problem });
    const rows = await sql`SELECT password FROM users WHERE id = ${req.authUser.id} AND deleted_at IS NULL`;
    if (!rows.length) return res.status(401).json({ error: 'Account no longer exists.' });
    const ok = await bcrypt.compare(current, rows[0].password || '');
    if (!ok) return res.status(400).json({ error: 'Current password is incorrect.' });
    if (next === current) return res.status(400).json({ error: 'Choose a new password that is different from the current one.' });
    const hash = await bcrypt.hash(next, 10);
    await sql`UPDATE users SET password = ${hash}, must_change_password = 0, initial_pw = NULL, first_login_at = COALESCE(first_login_at, now()) WHERE id = ${req.authUser.id}`;
    await sql`UPDATE sessions SET must_change = 0 WHERE user_id = ${req.authUser.id}`.catch(() => {});
    // Anyone else signed in with the old password (another device, a stolen session) is signed out; this device stays in.
    const mine = parseCookies(req).sid ? hashSessionToken(parseCookies(req).sid) : '';
    await sql`DELETE FROM sessions WHERE user_id = ${req.authUser.id} AND id <> ${mine}`.catch(() => {});
    auditNote(req.authUser.name, req.authUser.role, 'PASSWORD_CHANGED', 'account', req.authUser.id, 'own password changed', clientIp(req));
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('account password error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});


// ---------- Admin password tools, "log in as", and reset requests ----------
// Passwords are one-way hashes, so nobody (Admin included) can read one back. Instead the Admin can set a
// temporary password (the user must replace it at next sign-in) or open the account to help directly.
function requireRealAdmin(req, res, allowVendorSupport) {
  if (!req.authUser || req.authUser.role !== 'Admin' || (req.authUser.id === 'vendor-support' && !allowVendorSupport) || req.authUser.impersonatedBy) {
    res.status(403).json({ error: 'Only the Admin can do this.' });
    return false;
  }
  return true;
}
function makeTempPassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz', digits = '23456789';
  const pick = (set) => set[crypto.randomInt(set.length)];
  let out = '';
  for (let i = 0; i < 6; i++) out += pick(letters);
  out += pick(digits) + pick(digits);
  return out;
}
app.post('/api/admin/users/reset-password', async (req, res) => {
  try {
    // A Vendor Support session may also do this, so a school that has lost its only Admin password can be recovered.
    if (!requireRealAdmin(req, res, true)) return;
    const { userId, newPassword } = req.body || {};
    const rows = await sql`SELECT * FROM users WHERE id = ${String(userId || '')} AND deleted_at IS NULL`;
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    const target = rows[0];
    if (target.id === req.authUser.id) return res.status(400).json({ error: 'Use My Account to change your own password.' });
    const temp = String(newPassword || '').trim() || makeTempPassword();
    const problem = passwordProblem(temp, target.role);
    if (problem) return res.status(400).json({ error: problem });
    const hash = await bcrypt.hash(temp, 10);
    await sql`UPDATE users SET password = ${hash}, must_change_password = 1, initial_pw = NULL WHERE id = ${target.id}`;
    await sql`DELETE FROM sessions WHERE user_id = ${target.id}`.catch(() => {});
    await sql`UPDATE password_reset_requests SET status = 'done', resolved_at = now() WHERE user_id = ${target.id} AND status = 'pending'`.catch(() => {});
    auditNote(req.authUser.name, req.authUser.role, 'PASSWORD_RESET', 'users', target.id, `temporary password set for ${target.username} (${target.role}); user must change it at next sign-in`, clientIp(req));
    return res.status(200).json({ ok: true, tempPassword: temp, username: target.username });
  } catch (err) {
    console.error('admin reset password error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.post('/api/admin/users/impersonate', async (req, res) => {
  try {
    if (!requireRealAdmin(req, res)) return;
    const rows = await sql`SELECT * FROM users WHERE id = ${String((req.body && req.body.userId) || '')} AND deleted_at IS NULL`;
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    const target = rows[0];
    if (target.id === req.authUser.id) return res.status(400).json({ error: 'You are already signed in as this user.' });
    if (target.role === 'Admin') return res.status(403).json({ error: 'You cannot open another Admin account.' });
    // The user's own session is left alone; the Admin's cookie simply switches to a marked "viewing as" session.
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_IDLE_MS);
    const label = `${target.name} [via ${req.authUser.name}]`.slice(0, 190);
    await sql`DELETE FROM sessions WHERE user_id = ${req.authUser.id}`;
    await sql`INSERT INTO sessions (id, user_id, role, name, expires_at, must_change, impersonated_by)
      VALUES (${hashSessionToken(token)}, ${target.id}, ${target.role}, ${label}, ${expiresAt.toISOString()}, 0, ${req.authUser.id})`;
    const secureFlag = isHttpsRequest(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `sid=${token}; HttpOnly${secureFlag}; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_ABSOLUTE_MAX_MS / 1000)}`);
    auditNote(req.authUser.name, req.authUser.role, 'IMPERSONATE_START', 'users', target.id, `opened the account of ${target.username} (${target.role})`, clientIp(req));
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('impersonate error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.post('/api/account/stop-viewing-as', async (req, res) => {
  try {
    if (!req.authUser || !req.authUser.impersonatedBy) return res.status(400).json({ error: 'You are not viewing as another user.' });
    const rows = await sql`SELECT * FROM users WHERE id = ${req.authUser.impersonatedBy} AND deleted_at IS NULL`;
    if (!rows.length) { await destroySession(req, res); return res.status(401).json({ error: 'Please sign in again.' }); }
    const admin = rows[0];
    await destroySession(req, res);
    auditNote(admin.name, admin.role, 'IMPERSONATE_END', 'users', req.authUser.id, 'returned to own account', clientIp(req));
    await createSession(req, res, admin);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('stop viewing as error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
// Public: someone who forgot their password asks the office to reset it. The answer never reveals whether the
// username exists, and requests are limited per address so it cannot be used to flood the Admin's list.
const resetReqHits = new Map();
app.post('/api/password-reset-request', async (req, res) => {
  const generic = { ok: true, message: 'If this username exists, the school office has been notified. Please contact the office to receive a temporary password.' };
  try {
    const ip = clientIp(req) || 'unknown';
    const now = Date.now();
    const rec = resetReqHits.get(ip) || { n: 0, since: now };
    if (now - rec.since > 3600000) { rec.n = 0; rec.since = now; }
    rec.n++; resetReqHits.set(ip, rec);
    if (rec.n > 5) return res.status(429).json({ error: 'Too many requests. Please contact the school office.' });
    const username = String((req.body && req.body.username) || '').trim().slice(0, 100);
    if (!username) return res.status(400).json({ error: 'Enter your username.' });
    const rows = await sql`SELECT id, username FROM users WHERE LOWER(username) = LOWER(${username}) AND deleted_at IS NULL`;
    if (rows.length) {
      const u = rows[0];
      const pend = await sql`SELECT id FROM password_reset_requests WHERE user_id = ${u.id} AND status = 'pending'`;
      if (!pend.length) {
        await sql`INSERT INTO password_reset_requests (id, user_id, username, ip) VALUES (${crypto.randomBytes(12).toString('hex')}, ${u.id}, ${u.username}, ${ip.slice(0, 64)})`;
        auditNote(u.username, '', 'PASSWORD_RESET_REQUEST', 'users', u.id, 'asked the office to reset their password', ip);
      }
    }
    return res.status(200).json(generic);
  } catch (err) {
    console.error('password reset request error:', err);
    return res.status(200).json(generic);
  }
});
app.get('/api/admin/users/reset-requests', async (req, res) => {
  try {
    if (!requireRealAdmin(req, res)) return;
    const rows = await sql`SELECT r.id, r.user_id, r.username, r.created_at, u.name, u.role FROM password_reset_requests r
      LEFT JOIN users u ON u.id = r.user_id WHERE r.status = 'pending' ORDER BY r.created_at DESC LIMIT 100`;
    return res.status(200).json(rows.map(r => ({ id: r.id, userId: r.user_id, username: r.username, name: r.name || '', role: r.role || '', requestedAt: r.created_at })));
  } catch (err) {
    console.error('reset requests error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});
app.post('/api/admin/users/dismiss-reset-request', async (req, res) => {
  try {
    if (!requireRealAdmin(req, res)) return;
    await sql`UPDATE password_reset_requests SET status = 'dismissed', resolved_at = now() WHERE id = ${String((req.body && req.body.id) || '')}`;
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// Accepts a short-lived, signed troubleshooting link from the Vendor
// Dashboard (Schools tab → Support Login) — see vendor-support-login.js's
// own header comment and README.md's "Support Login" section. The token
// itself is the only thing that authorizes this; there's no password
// involved on either side. Named distinctly ("Vendor Support") in the
// session/audit trail so it's never mistaken for a real staff login.
app.get('/api/vendor-support-login', (req, res) => {
  handleVendorSupportLogin(req.query.token, {
    onValid: async (payload) => {
      try {
        await createSession(req, res, {
          id: 'vendor-support',
          role: 'Admin',
          name: 'Vendor Support' + (payload && payload.adminName ? ` (${payload.adminName})` : ''),
        });
        res.redirect('/');
      } catch (err) {
        console.error('vendor support login error:', err);
        res.status(500).send('Could not start the support session.');
      }
    },
    onInvalid: (reason) => {
      res.status(401).send('This support login link is invalid or has expired (' + reason + '). Ask your vendor to generate a new one.');
    },
  });
});

// Lets the vendor dashboard read this school's public admission enquiries
// (submitted through this school's own website) without logging in as this
// school's staff — authenticated by the same VENDOR_API_KEY env var
// vendor-support-login.js and vendor-reporting.js already use, sent as a
// plain header since this is a direct server-to-server call, not a link a
// person clicks. Read-only: nothing here can create, edit, or delete an
// enquiry, only list what's already been submitted.
app.get('/api/vendor/admission-inquiries', async (req, res) => {
  try {
    const key = req.headers['x-vendor-api-key'];
    if (!vendorKeyOk(key)) {
      return res.status(401).json({ error: 'Invalid or missing vendor API key.' });
    }
    const rows = await sql`SELECT * FROM admission_inquiries FORCE INDEX (idx_admission_inquiries_created_at) ORDER BY created_at DESC LIMIT 500`;
    return res.status(200).json(rows.map(r => ({
      id: r.id,
      parentName: r.parent_name,
      parentEmail: r.parent_email,
      parentPhone: r.parent_phone,
      studentName: r.student_name,
      applyingGrade: r.applying_grade,
      notes: r.notes,
      submittedDate: r.submitted_date,
      status: r.status,
      createdAt: r.created_at,
    })));
  } catch (err) {
    console.error('vendor admission-inquiries error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// ---------- Hard wipe ("Reset School Data") ----------
// A school that filled in demo/test data during onboarding and wants a
// clean slate for real data entry — this is NOT the recycle-bin/purge
// system above (that's for one record at a time, with a 60-day undo
// window). This deletes every row of every table below, immediately,
// with no recovery on this server afterward — the one-time JSON backup
// this route hands back to the caller is the only copy that survives.
//
// What is deliberately NOT touched, so a school never has to redo
// onboarding just because someone fat-fingered a few test students:
// user accounts/logins (users), branding/settings (school_info,
// attendance_settings, custom_roles, kv_store), the website's own photo
// gallery (website_gallery), structural setup (subjects, exam_defs,
// fee_structure, rooms, exam_room_config), running document/receipt/
// certificate serial counters (doc_counters — left alone so a number is
// never reused even across a wipe), the school's holiday calendar, push
// notification subscriptions, active login sessions, and both audit
// trails (audit_log, wipe_log — this row of which is written by this
// very request, right after the wipe below).
//
// Only the vendor dashboard can call this — never a school's own Admin,
// and there's no UI anywhere in this app that reaches it. Authenticated
// the same way /api/vendor/admission-inquiries above is (the school's own
// VENDOR_API_KEY, sent as a plain header for this direct server-to-server
// call), PLUS this route independently re-checks the school's own name
// against confirmSchoolName even though the dashboard already made the
// vendor type it and re-enter their password before ever sending this
// request — defense in depth for the most destructive thing this server
// can do.
const WIPE_TABLES = [
  'exam_hall_tickets', 'exam_results', 'attendance_records', 'staff_attendance_records',
  'biometric_punches', 'payments', 'student_discounts', 'student_extra_fees', 'fee_year_history',
  'certificates_issued', 'purge_log', 'deletion_requests', 'comms_messages',
  'acct_income', 'acct_expenses', 'student_concerns', 'student_submissions',
  'notification_events', 'admission_inquiries', 'staff_payroll', 'staff', 'students',
];
app.post('/api/vendor/wipe-data', async (req, res) => {
  try {
    const key = req.headers['x-vendor-api-key'];
    if (!vendorKeyOk(key)) {
      return res.status(401).json({ error: 'Invalid or missing vendor API key.' });
    }
    const { confirmSchoolName, vendorAdminName } = req.body || {};
    const infoRows = await sql`SELECT data FROM school_info WHERE id = 1`;
    const actualName = (infoRows[0] && infoRows[0].data && infoRows[0].data.name) || '';
    if (!confirmSchoolName || String(confirmSchoolName).trim().toLowerCase() !== String(actualName).trim().toLowerCase()) {
      return res.status(400).json({ error: "The school name didn't match what this server has on file — nothing was wiped." });
    }
    // Read everything first — this IS the backup. Built before a single
    // DELETE runs, so even if the transaction below fails partway (it
    // shouldn't — see the comment on sql.transaction), nothing is lost
    // that wasn't already captured here.
    const backup = { schoolName: actualName, wipedAt: new Date().toISOString(), tables: {} };
    for (const table of WIPE_TABLES) {
      backup.tables[table] = await sql.query(`SELECT * FROM ${table}`);
    }
    const counts = Object.fromEntries(WIPE_TABLES.map(t => [t, backup.tables[t].length]));
    // sql.transaction runs every statement in one database transaction —
    // if any single DELETE fails, ALL of them roll back, so this can only
    // ever end in "nothing changed" or "everything on the list is gone",
    // never a half-wiped school. The literal table names below must stay
    // in sync with WIPE_TABLES above (a tagged template can't take a
    // dynamic identifier the way sql.query above does).
    await sql.transaction([
      sql`DELETE FROM exam_hall_tickets`,
      sql`DELETE FROM exam_results`,
      sql`DELETE FROM attendance_records`,
      sql`DELETE FROM staff_attendance_records`,
      sql`DELETE FROM biometric_punches`,
      sql`DELETE FROM payments`,
      sql`DELETE FROM student_discounts`,
      sql`DELETE FROM student_extra_fees`,
      sql`DELETE FROM fee_year_history`,
      sql`DELETE FROM certificates_issued`,
      sql`DELETE FROM purge_log`,
      sql`DELETE FROM deletion_requests`,
      sql`DELETE FROM comms_messages`,
      sql`DELETE FROM acct_income`,
      sql`DELETE FROM acct_expenses`,
      sql`DELETE FROM student_concerns`,
      sql`DELETE FROM student_submissions`,
      sql`DELETE FROM notification_events`,
      sql`DELETE FROM admission_inquiries`,
      sql`DELETE FROM staff_payroll`,
      sql`DELETE FROM staff`,
      sql`DELETE FROM students`,
    ]);
    const wipeId = 'wipe_' + crypto.randomBytes(8).toString('hex');
    await sql`
      INSERT INTO wipe_log (id, vendor_admin_name, counts)
      VALUES (${wipeId}, ${vendorAdminName ? String(vendorAdminName).trim().slice(0, 200) : null}, ${JSON.stringify(counts)}::jsonb)
    `;
    return res.status(200).json({ ok: true, wipeId, wipedAt: backup.wipedAt, counts, backup });
  } catch (err) {
    console.error('vendor wipe-data error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server — nothing was wiped (the transaction only commits if every step succeeds).' });
  }
});

// GET /api/vendor/backup-snapshot — a read-only counterpart to the hard
// wipe above: exactly the same tables (WIPE_TABLES), exactly the same
// shape of response, but nothing is ever deleted here. The vendor
// dashboard calls this once a day (see its own README-DEPLOY) to keep a
// rolling automatic backup on file even for a school that never touches
// the wipe button, plus whenever a vendor admin clicks "Back Up Now".
// Authenticated the same way every other vendor-only route on this server
// is — the school's own VENDOR_API_KEY, sent as a plain header for this
// direct server-to-server call — and needs no extra confirmation the way
// the wipe does, since reading data can't destroy anything.
app.get('/api/vendor/backup-snapshot', async (req, res) => {
  try {
    const key = req.headers['x-vendor-api-key'];
    if (!vendorKeyOk(key)) {
      return res.status(401).json({ error: 'Invalid or missing vendor API key.' });
    }
    const infoRows = await sql`SELECT data FROM school_info WHERE id = 1`;
    const actualName = (infoRows[0] && infoRows[0].data && infoRows[0].data.name) || '';
    const snapshotAt = new Date().toISOString();
    const tables = {};
    for (const table of WIPE_TABLES) {
      tables[table] = await sql.query(`SELECT * FROM ${table}`);
    }
    const counts = Object.fromEntries(WIPE_TABLES.map(t => [t, tables[t].length]));
    return res.status(200).json({
      ok: true,
      schoolName: actualName,
      snapshotAt,
      counts,
      backup: { schoolName: actualName, snapshotAt, tables },
    });
  } catch (err) {
    console.error('vendor backup-snapshot error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server taking the backup snapshot.' });
  }
});

// Lets a signed-in staff member send a message directly to the vendor from
// inside the ERP (see the "Contact Vendor" screen) — it lands in the vendor
// dashboard's Support tab against this school, so the vendor can see it and
// reply. Uses the same VENDOR_DASHBOARD_URL / VENDOR_SCHOOL_ID /
// VENDOR_API_KEY env vars the silent background reporting in
// vendor-reporting.js already relies on, but unlike that module this is NOT
// silent — whoever submits it needs to know whether it actually went
// through, so errors are reported back rather than swallowed.
app.post('/api/contact-vendor', async (req, res) => {
  try {
    const dashboardUrl = process.env.VENDOR_DASHBOARD_URL;
    const schoolId = process.env.VENDOR_SCHOOL_ID;
    const apiKey = process.env.VENDOR_API_KEY;
    if (!dashboardUrl || !schoolId || !apiKey) {
      return res.status(400).json({ error: 'Vendor contact is not configured on this ERP yet — ask your vendor to set VENDOR_DASHBOARD_URL, VENDOR_SCHOOL_ID, and VENDOR_API_KEY.' });
    }
    const { subject, message, priority, type } = req.body || {};
    if (!subject || !String(subject).trim()) return res.status(400).json({ error: 'Subject is required.' });
    if (!message || !String(message).trim()) return res.status(400).json({ error: 'Message is required.' });
    const submittedBy = req.authUser ? `${req.authUser.name} (${req.authUser.role})` : 'ERP staff';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let upstream;
    try {
      upstream = await fetch(dashboardUrl.replace(/\/$/, '') + '/api/ingest/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolId,
          apiKey,
          subject: String(subject).trim().slice(0, 300),
          message: `From: ${submittedBy}\n\n${String(message).trim().slice(0, 3900)}`,
          priority: ['low', 'normal', 'high'].includes(priority) ? priority : 'normal',
          type: type === 'customization' ? 'customization' : 'support',
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '');
      let errMsg = 'The vendor dashboard rejected this message.';
      try { const parsed = JSON.parse(text); if (parsed && parsed.error) errMsg = parsed.error; } catch {}
      return res.status(502).json({ error: errMsg });
    }
    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error('contact-vendor error:', err);
    return res.status(502).json({ error: 'Could not reach the vendor dashboard — it may be offline. Please try again shortly.' });
  }
});

// ---------- Student/Parent -> Staff: Concerns & Work Submissions ----------
// Two small, related features, both reachable only from the Student/Parent
// portal (myprofile view in index.html): sending a concern to the Class
// Teacher / a Subject Teacher / Management, and submitting completed
// homework or holiday work the same way. Both share the same "who is this
// for" resolution (recipientType + recipientStaffId, decided client-side —
// the client already has the exact same staffList/subjectsList lookups the
// rest of the app uses for this, e.g. classTeacherClass and
// subjectStaffForSection), the same student-identity rule (always the
// caller's own linked student, never whatever a request body claims), and
// the same staff-inbox shape (whatever's addressed to my own staff record,
// plus anything addressed to Management if I'm Admin/Principal).
function shapeConcern(r) {
  return {
    id: r.id, studentId: r.student_id, studentName: r.student_name,
    className: r.class_name, section: r.section,
    recipientType: r.recipient_type, recipientStaffId: r.recipient_staff_id,
    recipientName: r.recipient_name, subjectName: r.subject_name,
    message: r.message, status: r.status,
    replyMessage: r.reply_message, repliedBy: r.replied_by, repliedAt: r.replied_at,
    resolvedAt: r.resolved_at, resolvedBy: r.resolved_by,
    createdAt: r.created_at,
  };
}
function shapeSubmission(r) {
  // Older rows (saved before multi-attachment support) carry their one file
  // in `attachment`; newer rows carry `attachments` and leave `attachment`
  // null. Either way the client always gets an `attachments` array to render.
  const attachments = (r.attachments && r.attachments.length) ? r.attachments
    : (r.attachment ? [{ name: 'Attachment', dataUrl: r.attachment }] : []);
  return {
    id: r.id, studentId: r.student_id, studentName: r.student_name,
    className: r.class_name, section: r.section,
    recipientType: r.recipient_type, recipientStaffId: r.recipient_staff_id,
    recipientName: r.recipient_name, subjectName: r.subject_name,
    homeworkId: r.homework_id, title: r.title, description: r.description, attachments,
    status: r.status, feedback: r.feedback, marks: r.marks, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
  };
}
const CONCERN_RECIPIENT_TYPES = ['class_teacher', 'subject_teacher', 'management'];
// A Teacher/Staff login has no direct column tying it to a staff record —
// the same linkedUserId convention index.html already reads elsewhere
// (see myStaffRecord in the Homework tab) is how "which staff member is
// signed in right now" is worked out here too.
async function getMyStaffRow(userId) {
  const rows = await sql`SELECT id FROM staff WHERE JSON_UNQUOTE(JSON_EXTRACT(extra, '$.linkedUserId')) = ${userId} LIMIT 1`;
  return rows.length ? rows[0] : null;
}
// ---------- Notice Board targeting ----------
// A Notice Board / Communications message carries its own audience
// (audienceScope + class/section/individual) and a toWebsite flag, so the
// public website, each parent's portal and the staff only get what is
// addressed to them. Older posts (before targeting existed) are still
// understood: a board post with no audienceScope is read from its label.
function noticeIsWebsite(m) {
  if (!m || m.boardRemoved) return false;
  if (m.toWebsite !== undefined) return !!m.toWebsite;
  return Array.isArray(m.channels) && m.channels.includes('In-App') && !m.audienceScope;
}
function noticeForStudent(m, s) {
  if (!m || m.boardRemoved || !s) return false;
  const ch = Array.isArray(m.channels) ? m.channels : [];
  if (!ch.includes('In-App')) return false;
  const cls = s.class_name, sec = s.section;
  let sc = m.audienceScope;
  if (!sc) {
    const l = String(m.audienceLabel || '');
    if (/^all staff/i.test(l)) return false;
    if (l.includes(' \u2014 Section ')) { const [c, x] = l.split(' \u2014 Section '); return c === cls && x === sec; }
    if (/\(Whole Class\)$/.test(l)) return l.replace(/\s*\(Whole Class\)$/, '') === cls;
    return true;
  }
  if (sc === 'allstudents' || sc === 'everyone') return true;
  if (sc === 'groups') return Array.isArray(m.audienceGroups) && m.audienceGroups.includes('students');
  if (sc === 'class') return m.audienceClass === cls;
  if (sc === 'classes') return Array.isArray(m.audienceClasses) && m.audienceClasses.includes(cls);
  if (sc === 'section') return m.audienceClass === cls && m.audienceSection === sec;
  if (sc === 'individual') return m.individualId === s.id;
  if (sc === 'defaulters') return Array.isArray(m.recipientIds) && m.recipientIds.includes(s.id); // only the families the office actually sent it to
  return false; // staff / teachers / website-only
}
// Posting a notice to the PUBLIC website needs more than Notice Board access:
// Admin, Principal, or a role an admin explicitly granted "Publish to Public
// Website" (noticeboard_website) in Roles & Permissions. Mirrors
// canPublishToWebsite() in the client.
async function canPublishToWebsite(role) {
  if (role === 'Admin') return true;
  const ov = await getRoleOverride(role);
  if (ov && ov.noticeboard_website !== undefined) return !!ov.noticeboard_website.create;
  return role === 'Principal';
}
// The list of families a fee notice went to is for the office only; a parent or teacher never receives it.
function stripRecipients(m) { if (!m || !m.recipientIds) return m; const c = { ...m }; delete c.recipientIds; return c; }
async function handleCommsMessagesRead(req, res) {
  const rows = await sql.query('SELECT * FROM comms_messages FORCE INDEX (idx_comms_messages_created_at) ORDER BY created_at ASC');
  const all = rows.map(r => hybridToAppShape(r, HYBRID_RESOURCES['comms-messages'].core));
  if (!req.authUser) {
    // The public website: only notices explicitly marked for it, and only the
    // fields it displays — never audiences, recipients or message internals.
    return res.status(200).json(all.filter(noticeIsWebsite).map(m => ({
      id: m.id, type: m.type, title: m.title, body: m.body, link: m.link || '',
      sentDate: m.sentDate, sentBy: m.sentBy, audienceLabel: 'Public website', channels: ['In-App'],
    })));
  }
  if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
    const student = await getLinkedStudent(req.authUser.id);
    return res.status(200).json(student ? all.filter(m => noticeForStudent(m, student)).map(stripRecipients) : []);
  }
  // A Teacher reads the notices meant for staff (All staff, Teachers only, Everyone) and the ones they sent
  // themselves, not every parent notice or fee reminder in the school.
  if (!MANAGEMENT_ROLES.includes(req.authUser.role)) {
    const mine = String(req.authUser.name || '');
    return res.status(200).json(all.filter(m => ['allstaff', 'teachers', 'everyone'].includes(m.audienceScope) || (m.audienceScope === 'groups' && Array.isArray(m.audienceGroups) && m.audienceGroups.some(g => g !== 'students')) || /^all staff|^teachers/i.test(String(m.audienceLabel || '')) || (mine && m.sentBy === mine)).map(stripRecipients));
  }
  return res.status(200).json(all);
}
async function getLinkedStudent(userId) {
  const userRows = await sql`SELECT linked_student_id FROM users WHERE id = ${userId}`;
  const studentId = userRows.length ? userRows[0].linked_student_id : '';
  if (!studentId) return null;
  const studentRows = await sql`SELECT * FROM students WHERE id = ${studentId} AND deleted_at IS NULL`;
  return studentRows.length ? studentRows[0] : null;
}
// ---------- Teacher self-service scoping: homeroom attendance & assigned-subject marks ----------
// A Teacher login's module access (SERVER_ROLE_VIEWS.Teacher includes
// 'attendance' and 'exams'/'result') was letting any teacher mark
// attendance or enter exam marks for ANY class in the school, not just the
// ones they actually teach — the module system only answers "can this
// role touch this module at all," not "can this specific person touch
// this specific class." These helpers resolve a signed-in Teacher's real
// duties — the homeroom class they're the Class Teacher of (set on their
// staff record, same classTeacherClass/classTeacherSection index.html
// already reads) and the subject+section combinations they're the
// assigned Subject Teacher for (subjects.section_staff, the same
// assignment subjectStaffForSection() reads client-side) — so attendance
// and marks can be scoped to just that, the same way getLinkedStudent
// scopes a Parent/Student login to just their own child.
async function getMyStaffFull(userId) {
  const rows = await sql`SELECT * FROM staff WHERE JSON_UNQUOTE(JSON_EXTRACT(extra, '$.linkedUserId')) = ${userId} LIMIT 1`;
  return rows.length ? rows[0] : null;
}
// Homework and syllabus: a Teacher may only add, change or remove items for a class + section + subject they are
// assigned to teach. A blank section means "all sections", allowed only when they teach that subject in every section.
async function teacherMayTeach(scope, item) {
  if (!item) return false;
  const subject = item.subject, className = item.className, section = item.section || '';
  if (!subject || !className) return false;
  const mine = (sec) => scope.subjectSections.some(ss => ss.subject === subject && ss.className === className && ss.section === sec);
  if (section) return mine(section);
  const rows = await sql`SELECT sections FROM subjects WHERE name = ${subject} AND class_name = ${className}`;
  if (!rows.length) return false;
  let secs = rows[0].sections; if (typeof secs === 'string') { try { secs = JSON.parse(secs); } catch (_) { secs = []; } }
  return Array.isArray(secs) && secs.length > 0 && secs.every(mine);
}
// ---------- Teacher portal controls (Admin Tools > Teacher portal) ----------
// kv 'teacher-portal-settings'. Defaults keep today's behaviour exactly; every rule is checked here on the server.
const TP_DEFAULTS = {
  features: { homework: true, studyMaterial: true, examPlans: true, onlineExams: true, myGrowth: false },
  approvals: { examPlans: 'review', onlineExams: 'review' },
  windows: { attendanceBackDays: null, marksLockAfterRelease: true },
  visibility: { parentContacts: true, healthDetails: true, classTeacherSeesAllMarks: false },
  language: 'en',
};
function tpNormalize(b) {
  b = (b && typeof b === 'object') ? b : {};
  const f = b.features || {}, a = b.approvals || {}, w = b.windows || {}, v = b.visibility || {};
  const d = TP_DEFAULTS;
  const bool = (x, def) => (typeof x === 'boolean' ? x : def);
  const back = (w.attendanceBackDays === null || w.attendanceBackDays === '' || w.attendanceBackDays === undefined) ? null : Math.max(0, Math.min(365, parseInt(w.attendanceBackDays, 10)));
  return {
    features: { homework: bool(f.homework, d.features.homework), studyMaterial: bool(f.studyMaterial, d.features.studyMaterial), examPlans: bool(f.examPlans, d.features.examPlans), onlineExams: bool(f.onlineExams, d.features.onlineExams) , myGrowth: bool(f.myGrowth, false) },
    approvals: { examPlans: a.examPlans === 'auto' ? 'auto' : 'review', onlineExams: a.onlineExams === 'auto' ? 'auto' : 'review' },
    windows: { attendanceBackDays: Number.isFinite(back) ? back : null, marksLockAfterRelease: bool(w.marksLockAfterRelease, true) },
    visibility: { parentContacts: bool(v.parentContacts, true), healthDetails: bool(v.healthDetails, true), classTeacherSeesAllMarks: bool(v.classTeacherSeesAllMarks, false) },
    language: b.language === 'te' ? 'te' : 'en',
  };
}
let _tpCache = { at: 0, v: null };
async function teacherPortalSettings() {
  if (_tpCache.v && Date.now() - _tpCache.at < 8000) return _tpCache.v;
  let v = null;
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'teacher-portal-settings'`; v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v); } catch (_) { v = null; }
  _tpCache = { at: Date.now(), v: tpNormalize(v) };
  return _tpCache.v;
}
// ---------- Parent portal extras (Admin Tools > Parent portal) ----------
// kv 'portal-settings'.extras holds switches for the newer parent/student cards. They are OFF until the Admin switches them on, and the
// add-on routes check them here on the server, so a hidden card is also a refused request.
let _ppCache = { at: 0, v: null };
async function parentPortalExtras() {
  if (_ppCache.v && Date.now() - _ppCache.at < 8000) return _ppCache.v;
  let v = null;
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'portal-settings'`; v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v); } catch (_) { v = null; }
  const x = (v && typeof v === 'object' && v.extras && typeof v.extras === 'object') ? v.extras : {};
  _ppCache = { at: Date.now(), v: { teacherFeedback: x.teacherFeedback === true, referral: x.referral === true, survey: x.survey === true } };
  return _ppCache.v;
}
// portalFlag('teacher', 'myGrowth') / portalFlag('parent', 'survey') -> true only when the school has switched it on
async function portalFlag(area, key) {
  if (area === 'teacher') return (await teacherPortalSettings()).features[key] === true;
  return (await parentPortalExtras())[key] === true;
}
// A Teacher login is refused when the Admin/Principal has switched that feature off. Everyone else is unaffected.
async function tpBlocked(req, res, feature, label) {
  if (!req.authUser || req.authUser.role !== 'Teacher') return false;
  const s = await teacherPortalSettings();
  if (s.features[feature] !== false) return false;
  res.status(403).json({ error: label + ' is switched off for teachers by the school. Please ask the Admin or Principal.', code: 'TEACHER_FEATURE_OFF' });
  return true;
}
// When the school has chosen "no review needed", a Teacher's exam plan / online exam is approved the moment it is saved.
async function tpAutoApprove(req, kind, id) {
  if (!req.authUser || req.authUser.role !== 'Teacher') return false;
  const s = await teacherPortalSettings();
  if ((kind === 'plan' ? s.approvals.examPlans : s.approvals.onlineExams) !== 'auto') return false;
  let row;
  if (kind === 'plan') {
    await sql`UPDATE exam_plans SET status = 'Approved', review_note = '', reviewed_by = 'Auto-approved (school setting)', reviewed_at = CURRENT_TIMESTAMP WHERE id = ${id}`;
    row = (await sql`SELECT * FROM exam_plans WHERE id = ${id}`)[0];
  } else {
    row = (await sql`SELECT * FROM online_exams WHERE id = ${id}`)[0];
    if (!row || Number(row.end_ms) <= Date.now()) return false;
    await sql`UPDATE online_exams SET status = 'Approved', review_note = '', reviewed_by = 'Auto-approved (school setting)', reviewed_at = CURRENT_TIMESTAMP WHERE id = ${id}`;
  }
  (async () => {
    try {
      if (!row) return;
      const kids = await sql`SELECT id FROM students WHERE class_name = ${row.class_name} AND section = ${row.section} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL`;
      for (const k of kids) await sendPushToStudent(k.id, kind === 'plan'
        ? { title: 'Exam planned', body: `${row.subject}${row.exam_name ? ' (' + row.exam_name + ')' : ''}. Syllabus is in the portal.`, tag: 'exam-plan', url: '/' }
        : { title: 'Online exam scheduled', body: `${row.subject}: ${row.title} — ${row.duration_min} minutes. Open the portal to take it.`, tag: 'online-exam', url: '/' });
    } catch (e) { console.error('auto-approve notify failed', e); }
  })();
  return true;
}
const TP_CONTACT_FIELDS = ['fatherPhone', 'motherPhone', 'guardianPhone', 'contact', 'phone', 'whatsapp', 'email', 'fatherEmail', 'motherEmail', 'fatherAddress', 'motherAddress', 'address', 'permanentAddress'];
const TP_HEALTH_FIELDS = ['blood', 'bloodGroup', 'caste', 'subCaste', 'religion', 'disability', 'medicalNotes', 'allergies', 'aadhaar', 'aadhar'];
function tpStripStudent(o, vis) {
  const out = { ...o };
  if (!vis.parentContacts) TP_CONTACT_FIELDS.forEach(k => { if (k in out) out[k] = ''; });
  if (!vis.healthDetails) TP_HEALTH_FIELDS.forEach(k => { if (k in out) out[k] = ''; });
  return out;
}
function tpDaysBetween(a, b) { const t = x => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; }; return Math.round((t(a) - t(b)) / 86400000); }

async function getTeacherScope(userId) {
  const staff = await getMyStaffFull(userId);
  if (!staff) return { staffId: null, classTeacherOf: null, subjectSections: [] };
  const extra = staff.extra || {};
  const classTeacherOf = (extra.classTeacherClass && extra.classTeacherSection)
    ? { className: extra.classTeacherClass, section: extra.classTeacherSection }
    : null;
  const subjectRows = await sql`SELECT name, class_name, section_staff FROM subjects`;
  const subjectSections = [];
  for (const s of subjectRows) {
    const sectionStaff = s.section_staff || {};
    for (const [section, staffIds] of Object.entries(sectionStaff)) {
      if (Array.isArray(staffIds) && staffIds.includes(staff.id)) {
        subjectSections.push({ subject: s.name, className: s.class_name, section });
      }
    }
  }
  return { staffId: staff.id, classTeacherOf, subjectSections };
}
async function studentClassMap(studentIds) {
  if (!studentIds.length) return {};
  const placeholders = studentIds.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await sql.query(`SELECT id, class_name, section FROM students WHERE id IN (${placeholders})`, studentIds);
  const map = {};
  rows.forEach(r => { map[r.id] = { className: r.class_name, section: r.section }; });
  return map;
}
// Notices from a Teacher may go only to the parents of the classes and sections they teach (class teacher or subject teacher).
async function teacherNoticeRooms(userId) {
  const sc = await getTeacherScope(userId);
  const rooms = new Set();
  if (sc.classTeacherOf) rooms.add(sc.classTeacherOf.className + '|' + sc.classTeacherOf.section);
  sc.subjectSections.forEach(x => rooms.add(x.className + '|' + x.section));
  return rooms;
}
const TEACHER_NOTICE_MSG = 'Teachers can send notices only to the parents of the classes and sections they teach. Ask the Admin or Principal to send anything wider.';
async function teacherNoticeOk(userId, m) {
  const rooms = await teacherNoticeRooms(userId);
  const sc = m.audienceScope;
  if (sc === 'section') return rooms.has(m.audienceClass + '|' + m.audienceSection);
  // A whole class (or several) is allowed only when the teacher teaches every section of each class.
  const wholeClassOk = async cls => { const secs = [...rooms].filter(r => r.split('|')[0] === cls); if (!secs.length) return false;
    const all = await sql`SELECT DISTINCT section FROM students WHERE class_name = ${cls} AND deleted_at IS NULL`;
    return all.every(r => rooms.has(cls + '|' + r.section)); };
  if (sc === 'class') return await wholeClassOk(m.audienceClass);
  if (sc === 'classes') { const list = Array.isArray(m.audienceClasses) ? m.audienceClasses.map(String) : []; if (!list.length) return false;
    for (const c of list) if (!(await wholeClassOk(c))) return false; return true; }
  if (sc === 'individual') { const map = await studentClassMap([m.individualId].filter(Boolean)); const c = map[m.individualId]; return !!c && rooms.has(c.className + '|' + c.section); }
  return false; // all students, all staff, everyone, fee defaulters, website
}
function validateRecipient(b) {
  const recipientType = CONCERN_RECIPIENT_TYPES.includes(b.recipientType) ? b.recipientType : null;
  if (!recipientType) return 'Please choose who this is for.';
  if (recipientType !== 'management' && !b.recipientStaffId) return 'Could not identify the teacher to send this to.';
  return null;
}

// ---------- Inbox alerts: tell the right people the moment a parent/student writes, and the family when staff reply ----------
// Saves to the bell (user_notifications) and sends a phone/browser push, same as the other alerts. Never blocks or fails the request.
async function notifyInboxRecipient(rec, payload) {
  try {
    if (rec.recipientType === 'management') { await notifyUsersByRole(MANAGEMENT_ROLES, payload); return; }
    let uid = null;
    if (rec.recipientStaffId) {
      const rows = await sql`SELECT extra FROM staff WHERE id = ${rec.recipientStaffId} LIMIT 1`;
      let ex = rows.length ? rows[0].extra : null; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (e) { ex = null; } }
      uid = ex && ex.linkedUserId ? ex.linkedUserId : null;
    }
    if (uid) { await sendPushToUser(uid, payload); return; }
    // The teacher has no login linked, so nobody would ever see this: tell the office instead of staying silent.
    await notifyUsersByRole(MANAGEMENT_ROLES, { ...payload, title: 'No login for ' + (rec.recipientName || 'the teacher'), body: 'A parent wrote to ' + (rec.recipientName || 'a teacher') + ' but that teacher has no ERP login linked, so they cannot see it. ' + payload.body });
  } catch (e) { console.error('inbox notify failed', e); }
}
function inboxWho(student) { return (student.first_name + ' ' + (student.last_name || '')).trim() + (student.class_name ? ' (' + student.class_name + (student.section ? '-' + student.section : '') + ')' : ''); }

// ---------- Parent leave notes ----------
// A parent (or student) login may only ever touch the notes of its OWN linked child. Staff see notes by the scope in
// leaveAccess(): Admin and Principal see all, a class teacher sees their own class, and anyone else only if the Admin ticked
// "Parent Leave Notes" for their role in Roles & Permissions. Every rule lives in student-leave-rules.js.
async function leaveSettings() {
  const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'student-leave-settings'}`;
  let v = rows.length ? rows[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
  return leaveRules.settingsFrom(v);
}
function shapeLeaveNote(r) {
  return { id: r.id, studentId: r.student_id, studentName: r.student_name, className: r.class_name, section: r.section,
    fromDate: r.from_date, toDate: r.to_date, days: Number(r.days) || 0, reason: r.reason, status: r.status,
    requestedBy: r.requested_by, requestedByName: r.requested_by_name, requestedAt: r.requested_at,
    decidedByName: r.decided_by_name, decidedAt: r.decided_at, decisionNote: r.decision_note };
}
async function leaveAccessFor(req) {
  const user = req.authUser;
  const ov = await getRoleOverride(user.role);
  const scope = user.role === 'Teacher' ? await getTeacherScope(user.id) : { classTeacherOf: null };
  const classTeacherOf = scope.classTeacherOf || null;
  return { classTeacherOf, access: leaveRules.leaveAccess({ role: user.role, override: ov ? ov.inbox_leave : undefined, classTeacherOf }) };
}
async function classTeacherStaffOf(className, section) {
  const rows = await sql`SELECT id, first_name, last_name, extra FROM staff`;
  for (const r of rows) {
    let ex = r.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (_) { ex = null; } }
    if (ex && ex.classTeacherClass === className && ex.classTeacherSection === section) return { id: r.id, name: ((r.first_name || '') + ' ' + (r.last_name || '')).trim() };
  }
  return null;
}
app.get('/api/student-leave-notes', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const settings = await leaveSettings();
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const student = await getLinkedStudent(req.authUser.id);
      if (!student) return res.status(200).json({ settings, scope: 'self', notes: [], linked: false });
      const rows = await sql`SELECT * FROM student_leave_notes WHERE student_id = ${student.id} ORDER BY requested_at DESC LIMIT 100`;
      return res.status(200).json({ settings, scope: 'self', linked: true, notes: rows.map(shapeLeaveNote) });
    }
    const { access, classTeacherOf } = await leaveAccessFor(req);
    if (access.scope === 'none') return res.status(200).json({ settings, scope: 'none', canApprove: false, notes: [] });
    const rows = access.scope === 'class'
      ? await sql`SELECT * FROM student_leave_notes WHERE class_name = ${classTeacherOf.className} AND section = ${classTeacherOf.section} ORDER BY requested_at DESC LIMIT 300`
      : await sql`SELECT * FROM student_leave_notes ORDER BY requested_at DESC LIMIT 300`;
    return res.status(200).json({ settings, scope: access.scope, canApprove: access.canApprove, canSwitch: req.authUser.role === 'Admin', notes: rows.map(shapeLeaveNote) });
  } catch (err) { console.error('student-leave-notes get error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/student-leave-notes', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can send a leave note.' });
    const student = await getLinkedStudent(req.authUser.id);   // always the caller's own child, never what the request body says
    if (!student) return res.status(400).json({ error: 'This login is not linked to a student record yet — ask your Admin.' });
    const settings = await leaveSettings();
    const mine = (await sql`SELECT from_date, to_date, status FROM student_leave_notes WHERE student_id = ${student.id} AND status IN ('Pending','Approved')`)
      .map(r => ({ fromDate: r.from_date, toDate: r.to_date, status: r.status }));
    const out = leaveRules.checkNewNote(req.body, leaveRules.istToday(), settings, mine);
    if (out.error) return res.status(out.status).json({ error: out.error });
    const n = out.note, id = 'slv_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const studentName = ((student.first_name || '') + ' ' + (student.last_name || '')).trim();
    await sql`INSERT INTO student_leave_notes (id, student_id, student_name, class_name, section, from_date, to_date, days, reason, requested_by, requested_by_name)
      VALUES (${id}, ${student.id}, ${studentName}, ${student.class_name}, ${student.section}, ${n.fromDate}, ${n.toDate}, ${n.days}, ${n.reason}, ${req.authUser.id}, ${req.authUser.name || ''})`;
    auditNote(req.authUser.name, req.authUser.role, 'LEAVE_NOTE_SENT', 'student-leave-notes', id, studentName + ' ' + n.fromDate + ' to ' + n.toDate, clientIp(req));
    const span = n.fromDate === n.toDate ? n.fromDate : n.fromDate + ' to ' + n.toDate;
    const payload = { title: 'Leave note from a parent', body: inboxWho(student) + ' — ' + span + '. ' + n.reason.slice(0, 120), tag: 'student-leave-note', url: '/' };
    const ct = await classTeacherStaffOf(student.class_name, student.section);
    if (ct) notifyInboxRecipient({ recipientType: 'class_teacher', recipientStaffId: ct.id, recipientName: ct.name }, payload);
    else notifyUsersByRole(MANAGEMENT_ROLES, payload).catch(e => console.error('leave note notify failed', e));
    return res.status(201).json({ ok: true, id });
  } catch (err) { console.error('student-leave-notes create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/student-leave-notes/settings', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
    const cur = await leaveSettings(), b = req.body || {};
    const next = leaveRules.settingsFrom({ enabled: b.enabled === undefined ? cur.enabled : !!b.enabled, maxDays: b.maxDays === undefined ? cur.maxDays : b.maxDays });
    await kvWrite('student-leave-settings', next);
    auditNote(req.authUser.name, req.authUser.role, 'LEAVE_NOTES_SETTING', 'student-leave-notes', null, 'enabled=' + next.enabled + ', maxDays=' + next.maxDays, clientIp(req));
    return res.status(200).json({ ok: true, settings: next });
  } catch (err) { console.error('student-leave-notes settings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/student-leave-notes/:id', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const rows = await sql`SELECT * FROM student_leave_notes WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Leave note not found.' });
    const row = rows[0], note = shapeLeaveNote(row), b = req.body || {};
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const me = await getLinkedStudent(req.authUser.id);
      if (!me || me.id !== row.student_id) return res.status(403).json({ error: 'You can only withdraw your own leave notes.' });
      const c = leaveRules.checkCancel(note, req.authUser.id); if (c.error) return res.status(c.status).json({ error: c.error });
      if (!b.cancel) return res.status(400).json({ error: 'Nothing to change.' });
      await sql`UPDATE student_leave_notes SET status = 'Withdrawn', decided_at = CURRENT_TIMESTAMP WHERE id = ${row.id} AND status = 'Pending'`;
      auditNote(req.authUser.name, req.authUser.role, 'LEAVE_NOTE_WITHDRAWN', 'student-leave-notes', row.id, row.student_name, clientIp(req));
      return res.status(200).json({ ok: true });
    }
    const { access, classTeacherOf } = await leaveAccessFor(req);
    const d = leaveRules.checkDecision(access, note, classTeacherOf, b.decision, b.note);
    if (d.error) return res.status(d.status).json({ error: d.error });
    const text = String(b.note || '').trim().slice(0, 300) || null;
    await sql`UPDATE student_leave_notes SET status = ${d.status}, decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name || ''}, decided_at = CURRENT_TIMESTAMP, decision_note = ${text} WHERE id = ${row.id} AND status = 'Pending'`;
    const after = await sql`SELECT decided_by FROM student_leave_notes WHERE id = ${row.id}`;
    if (!after.length || String(after[0].decided_by) !== String(req.authUser.id)) return res.status(409).json({ error: 'This note was just answered by someone else.' });
    auditNote(req.authUser.name, req.authUser.role, 'LEAVE_NOTE_' + d.status.toUpperCase(), 'student-leave-notes', row.id, row.student_name + ' ' + row.from_date + ' to ' + row.to_date, clientIp(req));
    if (row.requested_by) sendPushToUser(row.requested_by, { title: 'Leave note ' + d.status.toLowerCase(), body: row.student_name + ' (' + row.from_date + (row.to_date !== row.from_date ? ' to ' + row.to_date : '') + ')' + (text ? ': ' + text : ''), tag: 'student-leave-answer', url: '/' }).catch(() => {});
    return res.status(200).json({ ok: true, status: d.status });
  } catch (err) { console.error('student-leave-notes update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Notice read receipts ----------
// The Notices page of a Student/Parent login tells the server which notices were shown; the office sees how many families read each one.
// Only a real family login counts: an Admin using "view as" never marks anything read. Recipients are worked out with the same
// noticeForStudent() rule the portal uses, so "read" is counted against exactly the families who can see the notice.
app.post('/api/comms-reads', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can do this.' });
    if (req.authUser.impersonatedBy) return res.status(200).json({ ok: true, marked: 0 });
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(200).json({ ok: true, marked: 0 });
    const ids = [...new Set((Array.isArray(req.body && req.body.messageIds) ? req.body.messageIds : []).map(String))].slice(0, 50);
    if (!ids.length) return res.status(200).json({ ok: true, marked: 0 });
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const rows = await sql.query(`SELECT * FROM comms_messages WHERE id IN (${ph})`, ids);
    let marked = 0;
    for (const r of rows) {
      const m = hybridToAppShape(r, HYBRID_RESOURCES['comms-messages'].core);
      if (!noticeForStudent(m, student)) continue;
      await sql`INSERT INTO comms_message_reads (message_id, student_id, user_id) VALUES (${r.id}, ${student.id}, ${req.authUser.id}) ON DUPLICATE KEY UPDATE message_id = message_id`;
      marked++;
    }
    return res.status(200).json({ ok: true, marked });
  } catch (err) { console.error('comms-reads mark error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/comms-messages/:id/reads', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (!['Admin', 'Principal', 'Accountant'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only the office can view this.' });
    const rows = await sql`SELECT * FROM comms_messages WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Notice not found.' });
    const m = hybridToAppShape(rows[0], HYBRID_RESOURCES['comms-messages'].core);
    const inApp = Array.isArray(m.channels) && m.channels.includes('In-App');
    const studs = await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`;
    const mine = studs.filter(s => noticeForStudent(m, s));
    const reads = await sql`SELECT student_id, read_at FROM comms_message_reads WHERE message_id = ${req.params.id}`;
    const readAt = new Map(reads.map(r => [String(r.student_id), r.read_at]));
    const unread = mine.filter(s => !readAt.has(String(s.id)));
    const nm = s => ((s.last_name || '') + ' ' + (s.first_name || '')).trim();
    return res.status(200).json({
      inApp, total: mine.length, read: mine.length - unread.length,
      unread: unread.slice(0, 600).map(s => ({ name: nm(s), className: s.class_name, section: s.section })), unreadCount: unread.length,
    });
  } catch (err) { console.error('comms-reads summary error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Parent-teacher meeting (PTM) booking ----------
// Off until the Admin switches it on (kv 'ptm-settings'). A parent/student login only ever touches the bookings of its OWN child.
// Admin and Principal manage everything; a class teacher sees and marks their own class. Rules: ptm-rules.js.
async function ptmSettings() {
  const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'ptm-settings'}`;
  let v = rows.length ? rows[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
  return ptmRules.settingsFrom(v);
}
function shapePtmEvent(r) {
  let classes = r.classes; if (typeof classes === 'string') { try { classes = JSON.parse(classes); } catch (_) { classes = []; } }
  return { id: r.id, title: r.title, eventDate: r.event_date, startTime: r.start_time, endTime: r.end_time, slotMinutes: Number(r.slot_minutes) || 0,
    venue: r.venue || '', note: r.note || '', classes: Array.isArray(classes) ? classes : [], status: r.status, openedAt: r.opened_at };
}
function shapePtmBooking(r) {
  return { id: r.id, eventId: r.event_id, studentId: r.student_id, studentName: r.student_name, className: r.class_name, section: r.section,
    teacherName: r.teacher_name, slotStart: r.slot_start, status: r.status, bookedBy: r.booked_by, bookedByName: r.booked_by_name, bookedAt: r.booked_at,
    markedByName: r.marked_by_name, teacherNote: r.teacher_note || '' };
}
async function ptmAccessFor(req) {
  const user = req.authUser;
  const ov = await getRoleOverride(user.role);
  const scope = user.role === 'Teacher' ? await getTeacherScope(user.id) : { classTeacherOf: null };
  const classTeacherOf = scope.classTeacherOf || null;
  return { classTeacherOf, access: ptmRules.ptmAccess({ role: user.role, override: ov ? ov.inbox_ptm : undefined, classTeacherOf }) };
}
const PTM_ACTIVE = ['Booked', 'Attended', 'Missed'];
async function ptmNotifyOpened(ev) {
  const classes = ev.classes.length ? ev.classes : (await sql`SELECT DISTINCT class_name FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`).map(r => r.class_name);
  const when = ev.eventDate + ' · ' + ev.startTime + ' to ' + ev.endTime;
  const notified = new Set();
  for (const c of classes) {
    for (const uid of await getClassSectionContactUserIds(c, null)) {
      if (notified.has(uid)) continue; notified.add(uid);
      await sendPushToUser(uid, { title: 'Parent-teacher meeting', body: ev.title + ' — ' + when + '. Book your time slot in the app.', tag: 'ptm', url: '/?view=myprofile' });
    }
  }
}
app.get('/api/ptm', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const settings = await ptmSettings();
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      if (!settings.enabled) return res.status(200).json({ settings, scope: 'self', linked: true, events: [] });
      const student = await getLinkedStudent(req.authUser.id);
      if (!student) return res.status(200).json({ settings, scope: 'self', linked: false, events: [] });
      const evRows = await sql`SELECT * FROM ptm_events WHERE status = 'Open' ORDER BY event_date ASC, start_time ASC LIMIT 20`;
      const ct = await classTeacherStaffOf(student.class_name, student.section);
      const events = [];
      for (const r of evRows) {
        const ev = shapePtmEvent(r);
        if (!ptmRules.eventForStudent(ev, student.class_name)) continue;
        const bks = await sql`SELECT * FROM ptm_bookings WHERE event_id = ${ev.id} AND class_name = ${student.class_name} AND section = ${student.section} AND status IN ('Booked','Attended','Missed')`;
        const takenBy = new Map(bks.map(b => [b.slot_start, b.student_id]));
        const mine = bks.find(b => b.student_id === student.id) || null;
        const now = ptmRules.istNow();
        events.push({ ...ev, teacherName: ct ? ct.name : '', hasTeacher: !!ct,
          slots: ptmRules.slotsFor(ev).map(t => ({ time: t, free: !takenBy.has(t), mine: takenBy.get(t) === student.id, past: ptmRules.slotStarted(ev, t, now) })),
          myBooking: mine ? shapePtmBooking(mine) : null });
      }
      return res.status(200).json({ settings, scope: 'self', linked: true, events });
    }
    const { access, classTeacherOf } = await ptmAccessFor(req);
    if (access.scope === 'none') return res.status(200).json({ settings, scope: 'none', events: [], bookings: [] });
    const evRows = await sql`SELECT * FROM ptm_events ORDER BY event_date DESC, start_time DESC LIMIT 60`;
    let events = evRows.map(shapePtmEvent);
    if (access.scope === 'class') events = events.filter(e => e.status !== 'Draft' && (!e.classes.length || e.classes.includes(classTeacherOf.className)));
    const bks = events.length ? (access.scope === 'class'
      ? await sql`SELECT * FROM ptm_bookings WHERE class_name = ${classTeacherOf.className} AND section = ${classTeacherOf.section} ORDER BY slot_start ASC LIMIT 2000`
      : await sql`SELECT * FROM ptm_bookings ORDER BY slot_start ASC LIMIT 4000`) : [];
    const ids = new Set(events.map(e => e.id));
    return res.status(200).json({ settings, scope: access.scope, canManage: access.canManage, canMark: access.canMark, canSwitch: req.authUser.role === 'Admin',
      classTeacherOf, events, bookings: bks.filter(b => ids.has(b.event_id)).map(shapePtmBooking) });
  } catch (err) { console.error('ptm get error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/ptm/settings', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
    const cur = await ptmSettings(), b = req.body || {};
    const next = ptmRules.settingsFrom({ enabled: b.enabled === undefined ? cur.enabled : !!b.enabled, cancelHours: b.cancelHours === undefined ? cur.cancelHours : b.cancelHours });
    await kvWrite('ptm-settings', next);
    auditNote(req.authUser.name, req.authUser.role, 'PTM_SETTING', 'ptm', null, 'enabled=' + next.enabled + ', cancelHours=' + next.cancelHours, clientIp(req));
    return res.status(200).json({ ok: true, settings: next });
  } catch (err) { console.error('ptm settings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/ptm/events', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const { access } = await ptmAccessFor(req);
    if (!access.canManage) return res.status(403).json({ error: 'Only the Admin or Principal can set up meetings.' });
    const out = ptmRules.checkEvent(req.body); if (out.error) return res.status(400).json({ error: out.error });
    const e = out.event, id = 'ptm_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
    await sql`INSERT INTO ptm_events (id, title, event_date, start_time, end_time, slot_minutes, venue, note, classes, created_by)
      VALUES (${id}, ${e.title}, ${e.eventDate}, ${e.startTime}, ${e.endTime}, ${e.slotMinutes}, ${e.venue}, ${e.note}, ${JSON.stringify(e.classes)}::jsonb, ${req.authUser.name || ''})`;
    auditNote(req.authUser.name, req.authUser.role, 'PTM_EVENT_CREATED', 'ptm', id, e.title + ' ' + e.eventDate, clientIp(req));
    return res.status(201).json({ ok: true, id });
  } catch (err) { console.error('ptm event create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/ptm/events/:id', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const { access } = await ptmAccessFor(req);
    if (!access.canManage) return res.status(403).json({ error: 'Only the Admin or Principal can change meetings.' });
    const rows = await sql`SELECT * FROM ptm_events WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Meeting not found.' });
    const ev = shapePtmEvent(rows[0]), action = String((req.body && req.body.action) || '');
    if (action === 'open') {
      if (ev.status === 'Open') return res.status(409).json({ error: 'Already open.' });
      if (!(await ptmSettings()).enabled) return res.status(409).json({ error: 'Switch PTM booking ON first (the switch at the top), then open the meeting.' });
      if (ev.eventDate < ptmRules.istNow().date) return res.status(409).json({ error: 'This meeting date has already passed.' });
      await sql`UPDATE ptm_events SET status = 'Open', opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP) WHERE id = ${ev.id}`;
      if (!ev.openedAt) ptmNotifyOpened(ev).catch(e => console.error('ptm open notify failed', e));   // the parents are told once, the first time it opens
      auditNote(req.authUser.name, req.authUser.role, 'PTM_EVENT_OPENED', 'ptm', ev.id, ev.title, clientIp(req));
      return res.status(200).json({ ok: true, status: 'Open', notified: !ev.openedAt });
    }
    if (action === 'close') {
      await sql`UPDATE ptm_events SET status = 'Closed' WHERE id = ${ev.id}`;
      auditNote(req.authUser.name, req.authUser.role, 'PTM_EVENT_CLOSED', 'ptm', ev.id, ev.title, clientIp(req));
      return res.status(200).json({ ok: true, status: 'Closed' });
    }
    if (action === 'delete') {
      const n = (await sql`SELECT COUNT(*) AS c FROM ptm_bookings WHERE event_id = ${ev.id}`)[0].c;
      if (Number(n) > 0) return res.status(409).json({ error: 'This meeting already has bookings, so it cannot be deleted. Close it instead.' });
      await sql`DELETE FROM ptm_events WHERE id = ${ev.id}`;
      auditNote(req.authUser.name, req.authUser.role, 'PTM_EVENT_DELETED', 'ptm', ev.id, ev.title, clientIp(req));
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'Nothing to change.' });
  } catch (err) { console.error('ptm event update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/ptm/bookings', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can book a slot.' });
    if (req.authUser.impersonatedBy) return res.status(403).json({ error: 'Booking is not possible while viewing as someone else.' });
    const student = await getLinkedStudent(req.authUser.id);   // always the caller's own child, never what the body says
    if (!student) return res.status(400).json({ error: 'This login is not linked to a student record yet — ask your Admin.' });
    const settings = await ptmSettings(), b = req.body || {};
    const evRows = await sql`SELECT * FROM ptm_events WHERE id = ${String(b.eventId || '')}`;
    if (!evRows.length) return res.status(404).json({ error: 'Meeting not found.' });
    const ev = shapePtmEvent(evRows[0]), slot = String(b.slot || '');
    const bks = await sql`SELECT * FROM ptm_bookings WHERE event_id = ${ev.id} AND class_name = ${student.class_name} AND section = ${student.section} AND status IN ('Booked','Attended','Missed')`;
    const mine = bks.find(x => x.student_id === student.id);
    const ct = await classTeacherStaffOf(student.class_name, student.section);
    const chk = ptmRules.checkBooking({ settings, event: ev, className: student.class_name, slot, mine: mine ? { slotStart: mine.slot_start } : null, taken: new Set(bks.map(x => x.slot_start)), hasTeacher: !!ct, now: ptmRules.istNow() });
    if (chk.error) return res.status(chk.status).json({ error: chk.error });
    const id = 'ptmb_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const studentName = ((student.first_name || '') + ' ' + (student.last_name || '')).trim();
    try {
      await sql`INSERT INTO ptm_bookings (id, event_id, student_id, student_name, class_name, section, teacher_staff_id, teacher_name, slot_start, booked_by, booked_by_name, slot_key, student_key)
        VALUES (${id}, ${ev.id}, ${student.id}, ${studentName}, ${student.class_name}, ${student.section}, ${ct.id}, ${ct.name}, ${slot}, ${req.authUser.id}, ${req.authUser.name || ''},
          ${[ev.id, student.class_name, student.section, slot].join('|')}, ${ev.id + '|' + student.id})`;
    } catch (e) {
      if (/duplicate/i.test(String(e && (e.code || e.message)))) return res.status(409).json({ error: 'That slot was just taken (or you already booked). Please refresh and choose again.' });
      throw e;
    }
    auditNote(req.authUser.name, req.authUser.role, 'PTM_BOOKED', 'ptm', id, studentName + ' ' + ev.eventDate + ' ' + slot, clientIp(req));
    notifyInboxRecipient({ recipientType: 'class_teacher', recipientStaffId: ct.id, recipientName: ct.name }, { title: 'PTM slot booked', body: studentName + ' — ' + ev.eventDate + ' at ' + slot + '.', tag: 'ptm', url: '/' });
    return res.status(201).json({ ok: true, id });
  } catch (err) { console.error('ptm book error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/ptm/bookings/:id', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const rows = await sql`SELECT * FROM ptm_bookings WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Booking not found.' });
    const row = rows[0], bk = shapePtmBooking(row), b = req.body || {};
    const evRows = await sql`SELECT * FROM ptm_events WHERE id = ${row.event_id}`;
    if (!evRows.length) return res.status(404).json({ error: 'Meeting not found.' });
    const ev = shapePtmEvent(evRows[0]);
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const me = await getLinkedStudent(req.authUser.id);
      if (!me || me.id !== row.student_id) return res.status(403).json({ error: 'You can only cancel your own booking.' });
      if (!b.cancel) return res.status(400).json({ error: 'Nothing to change.' });
      const c = ptmRules.checkCancel({ settings: await ptmSettings(), booking: bk, event: ev, userId: req.authUser.id, now: ptmRules.istNow() });
      if (c.error) return res.status(c.status).json({ error: c.error });
      await sql`UPDATE ptm_bookings SET status = 'Cancelled', slot_key = NULL, student_key = NULL WHERE id = ${row.id} AND status = 'Booked'`;
      auditNote(req.authUser.name, req.authUser.role, 'PTM_CANCELLED', 'ptm', row.id, row.student_name + ' ' + ev.eventDate + ' ' + row.slot_start, clientIp(req));
      return res.status(200).json({ ok: true });
    }
    const { access, classTeacherOf } = await ptmAccessFor(req);
    const d = ptmRules.checkMark(access, bk, classTeacherOf, b.decision, ev, ptmRules.istNow());
    if (d.error) return res.status(d.status).json({ error: d.error });
    const note = String(b.note || '').trim().slice(0, 300) || null;
    await sql`UPDATE ptm_bookings SET status = ${d.status}, marked_by_name = ${req.authUser.name || ''}, marked_at = CURRENT_TIMESTAMP, teacher_note = ${note} WHERE id = ${row.id} AND status IN ('Booked','Attended','Missed')`;
    auditNote(req.authUser.name, req.authUser.role, 'PTM_' + d.status.toUpperCase(), 'ptm', row.id, row.student_name + ' ' + ev.eventDate + ' ' + row.slot_start, clientIp(req));
    return res.status(200).json({ ok: true, status: d.status });
  } catch (err) { console.error('ptm booking update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Parent certificate requests ----------
// A parent/student login only ever touches the requests of its OWN linked child. Admin handles everything; the Principal too by
// default; any other staff role only if the Admin ticked "Certificate Requests" for it in Roles & Permissions. Rules: certificate-request-rules.js.
async function certReqSettings() {
  const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'certificate-request-settings'}`;
  let v = rows.length ? rows[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
  return certReqRules.settingsFrom(v);
}
function shapeCertReq(r) {
  return { id: r.id, studentId: r.student_id, studentName: r.student_name, className: r.class_name, section: r.section,
    type: r.cert_type, typeLabel: certReqRules.TYPE_LABEL[r.cert_type] || r.cert_type, purpose: r.purpose, status: r.status,
    requestedBy: r.requested_by, requestedByName: r.requested_by_name, requestedAt: r.requested_at,
    decidedByName: r.decided_by_name, decidedAt: r.decided_at, decisionNote: r.decision_note, issuedSerial: r.issued_serial };
}
async function certReqAccessFor(req) {
  const ov = await getRoleOverride(req.authUser.role);
  return certReqRules.certAccess({ role: req.authUser.role, override: ov ? ov.inbox_certificates : undefined });
}
// The newest issued certificate of this type for this child that was made after the request was sent.
async function issuedCertSince(studentId, type, requestId) {
  const rows = await sql`SELECT serial_no, issued_at FROM certificates_issued WHERE resource = 'students' AND record_id = ${String(studentId)} AND type = ${type} AND issued_at >= (SELECT requested_at FROM certificate_requests WHERE id = ${requestId}) ORDER BY issued_at DESC LIMIT 1`;
  return rows.length ? rows[0] : null;
}
app.get('/api/certificate-requests', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const settings = await certReqSettings();
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const student = await getLinkedStudent(req.authUser.id);
      if (!student) return res.status(200).json({ settings, scope: 'self', requests: [], linked: false, typeLabels: certReqRules.TYPE_LABEL });
      const rows = await sql`SELECT * FROM certificate_requests WHERE student_id = ${student.id} ORDER BY requested_at DESC LIMIT 100`;
      return res.status(200).json({ settings, scope: 'self', linked: true, requests: rows.map(shapeCertReq), typeLabels: certReqRules.TYPE_LABEL });
    }
    const access = await certReqAccessFor(req);
    if (access.scope === 'none') return res.status(200).json({ settings, scope: 'none', canProcess: false, requests: [] });
    const rows = await sql`SELECT * FROM certificate_requests ORDER BY requested_at DESC LIMIT 300`;
    return res.status(200).json({ settings, scope: access.scope, canProcess: access.canProcess, canSwitch: req.authUser.role === 'Admin', requests: rows.map(shapeCertReq), typeLabels: certReqRules.TYPE_LABEL });
  } catch (err) { console.error('certificate-requests get error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/certificate-requests', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can request a certificate.' });
    const student = await getLinkedStudent(req.authUser.id);   // always the caller's own child, never what the request body says
    if (!student) return res.status(400).json({ error: 'This login is not linked to a student record yet — ask your Admin.' });
    const settings = await certReqSettings();
    const mine = (await sql`SELECT cert_type, status FROM certificate_requests WHERE student_id = ${student.id} AND status IN ('Pending','Ready')`).map(r => ({ type: r.cert_type, status: r.status }));
    const out = certReqRules.checkNewRequest(req.body, settings, mine);
    if (out.error) return res.status(out.status).json({ error: out.error });
    const n = out.request, id = 'creq_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const studentName = ((student.first_name || '') + ' ' + (student.last_name || '')).trim();
    await sql`INSERT INTO certificate_requests (id, student_id, student_name, class_name, section, cert_type, purpose, requested_by, requested_by_name)
      VALUES (${id}, ${student.id}, ${studentName}, ${student.class_name}, ${student.section}, ${n.type}, ${n.purpose}, ${req.authUser.id}, ${req.authUser.name || ''})`;
    auditNote(req.authUser.name, req.authUser.role, 'CERT_REQUEST_SENT', 'certificate-requests', id, studentName + ' ' + n.type, clientIp(req));
    notifyUsersByRole(MANAGEMENT_ROLES, { title: 'Certificate request', body: inboxWho(student) + ' — ' + certReqRules.TYPE_LABEL[n.type] + '. ' + n.purpose.slice(0, 100), tag: 'certificate-request', url: '/' }).catch(e => console.error('cert request notify failed', e));
    return res.status(201).json({ ok: true, id });
  } catch (err) { console.error('certificate-requests create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/certificate-requests/settings', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
    const cur = await certReqSettings(), b = req.body || {};
    const next = certReqRules.settingsFrom({ enabled: b.enabled === undefined ? cur.enabled : !!b.enabled, types: Array.isArray(b.types) ? b.types : cur.types });
    await kvWrite('certificate-request-settings', next);
    auditNote(req.authUser.name, req.authUser.role, 'CERT_REQUEST_SETTING', 'certificate-requests', null, 'enabled=' + next.enabled + ', types=' + next.types.join(','), clientIp(req));
    return res.status(200).json({ ok: true, settings: next });
  } catch (err) { console.error('certificate-requests settings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/certificate-requests/:id', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const rows = await sql`SELECT * FROM certificate_requests WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    const row = rows[0], item = shapeCertReq(row), b = req.body || {};
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const me = await getLinkedStudent(req.authUser.id);
      if (!me || me.id !== row.student_id) return res.status(403).json({ error: 'You can only withdraw your own requests.' });
      const c = certReqRules.checkCancel(item, req.authUser.id); if (c.error) return res.status(c.status).json({ error: c.error });
      if (!b.cancel) return res.status(400).json({ error: 'Nothing to change.' });
      await sql`UPDATE certificate_requests SET status = 'Withdrawn', decided_at = CURRENT_TIMESTAMP WHERE id = ${row.id} AND status = 'Pending'`;
      auditNote(req.authUser.name, req.authUser.role, 'CERT_REQUEST_WITHDRAWN', 'certificate-requests', row.id, row.student_name + ' ' + row.cert_type, clientIp(req));
      return res.status(200).json({ ok: true });
    }
    const access = await certReqAccessFor(req);
    const issued = b.decision === 'Ready' ? await issuedCertSince(row.student_id, row.cert_type, row.id) : null;
    const d = certReqRules.checkDecision(access, item, b.decision, b.note, !!issued);
    if (d.error) return res.status(d.status).json({ error: d.error });
    const text = String(b.note || '').trim().slice(0, 300) || null;
    await sql`UPDATE certificate_requests SET status = ${d.status}, decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name || ''}, decided_at = CURRENT_TIMESTAMP, decision_note = ${text || row.decision_note || null}, issued_serial = ${issued ? issued.serial_no : (row.issued_serial || null)} WHERE id = ${row.id} AND status = ${from}`;
    const after = await sql`SELECT status FROM certificate_requests WHERE id = ${row.id}`;
    if (!after.length || after[0].status !== d.status) return res.status(409).json({ error: 'This request was just answered by someone else.' });
    auditNote(req.authUser.name, req.authUser.role, 'CERT_REQUEST_' + d.status.toUpperCase(), 'certificate-requests', row.id, row.student_name + ' ' + row.cert_type + (issued ? ' ' + issued.serial_no : ''), clientIp(req));
    if (d.status !== 'Collected' && row.requested_by) {
      const label = certReqRules.TYPE_LABEL[row.cert_type] || row.cert_type;
      const payload = d.status === 'Ready'
        ? { title: 'Certificate ready', body: label + ' for ' + row.student_name + ' is ready. Please collect it from the school office.' + (text ? ' ' + text : ''), tag: 'certificate-ready', url: '/' }
        : { title: 'Certificate request declined', body: label + ' for ' + row.student_name + ': ' + (text || ''), tag: 'certificate-declined', url: '/' };
      sendPushToUser(row.requested_by, payload).catch(() => {});
    }
    return res.status(200).json({ ok: true, status: d.status });
  } catch (err) { console.error('certificate-requests update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Library self-service ----------
// Off until the Admin switches it on (kv 'library-self-settings'). A parent/student login only sees and asks for books for its OWN child.
// It never issues, returns or edits a book: the library keeps doing that in Library > Issue & Return. Rules: library-self-rules.js.
async function libSelfSettings() {
  return libSelfRules.settingsFrom(await kvRead('library-self-settings'));
}
function shapeLibReq(r) {
  return { id: r.id, studentId: r.student_id, studentName: r.student_name, className: r.class_name, section: r.section, bookId: r.book_id,
    bookTitle: r.book_title, bookAuthor: r.book_author || '', shelfLocation: r.shelf_location || '', status: r.status, requestedBy: r.requested_by,
    requestedAt: r.requested_at, decidedByName: r.decided_by_name, decidedAt: r.decided_at, holdUntil: r.hold_until || '', decisionNote: r.decision_note || '' };
}
async function libSelfAccessFor(req) {
  const ov = await getRoleOverride(req.authUser.role);
  return libSelfRules.libAccess({ role: req.authUser.role, override: ov ? ov.inbox_library : undefined });
}
const libIstToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const dayOf = v => { if (!v) return ''; if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10); const d = new Date(v); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
app.get('/api/library-self', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const settings = await libSelfSettings();
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      if (!settings.enabled) return res.status(200).json({ settings: { enabled: false }, scope: 'self', linked: true });
      const student = await getLinkedStudent(req.authUser.id);
      if (!student) return res.status(200).json({ settings, scope: 'self', linked: false });
      const [issues, books, lib] = await Promise.all([kvRead('library-issues'), kvRead('library-books'), kvRead('library-settings')]);
      const loans = libSelfRules.loansFor(issues, student.id, lib && lib.finePerDay, libIstToday(), settings.showFines);
      const rows = await sql`SELECT * FROM library_requests WHERE student_id = ${student.id} ORDER BY requested_at DESC LIMIT 30`;
      const q = String((req.query && req.query.q) || '');
      return res.status(200).json({ settings, scope: 'self', linked: true, loans: loans.current, past: loans.past, finePerDay: Number(lib && lib.finePerDay) || 0,
        requests: rows.map(shapeLibReq), results: libSelfRules.searchBooks(books, q), searched: q.trim().length >= 2 });
    }
    const access = await libSelfAccessFor(req);
    if (access.scope === 'none') return res.status(200).json({ settings, scope: 'none', canProcess: false, requests: [] });
    const rows = await sql`SELECT * FROM library_requests ORDER BY (status IN ('Requested','Ready')) DESC, requested_at DESC LIMIT 300`;
    const books = await kvRead('library-books');
    const stock = new Map((Array.isArray(books) ? books : []).map(b => [b.id, Number(b.availableCopies) || 0]));
    return res.status(200).json({ settings, scope: access.scope, canProcess: access.canProcess, canSwitch: req.authUser.role === 'Admin',
      requests: rows.map(r => ({ ...shapeLibReq(r), availableNow: (stock.get(r.book_id) || 0) > 0 })) });
  } catch (err) { console.error('library-self get error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/library-self/settings', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
    const cur = await libSelfSettings(), b = req.body || {};
    const next = libSelfRules.settingsFrom({ enabled: b.enabled === undefined ? cur.enabled : !!b.enabled, maxOpen: b.maxOpen === undefined ? cur.maxOpen : b.maxOpen,
      holdDays: b.holdDays === undefined ? cur.holdDays : b.holdDays, showFines: b.showFines === undefined ? cur.showFines : !!b.showFines });
    await kvWrite('library-self-settings', next);
    auditNote(req.authUser.name, req.authUser.role, 'LIBRARY_SELF_SETTING', 'library-self', null, 'enabled=' + next.enabled + ', maxOpen=' + next.maxOpen + ', holdDays=' + next.holdDays + ', showFines=' + next.showFines, clientIp(req));
    return res.status(200).json({ ok: true, settings: next });
  } catch (err) { console.error('library-self settings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/library-self/requests', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can ask for a book.' });
    if (req.authUser.impersonatedBy) return res.status(403).json({ error: 'Viewing as a family is read-only. Requests cannot be sent from here.' });
    const student = await getLinkedStudent(req.authUser.id);   // always the caller's own child, never what the request body says
    if (!student) return res.status(400).json({ error: 'This login is not linked to a student record yet — ask your Admin.' });
    const settings = await libSelfSettings();
    const [books, issues] = await Promise.all([kvRead('library-books'), kvRead('library-issues')]);
    const book = (Array.isArray(books) ? books : []).find(x => x && x.id === String((req.body && req.body.bookId) || ''));
    const holding = (Array.isArray(issues) ? issues : []).filter(i => i && i.status === 'Issued' && i.borrowerType === 'Student' && String(i.borrowerId) === String(student.id)).map(i => i.bookId);
    const openNow = (await sql`SELECT book_id, status FROM library_requests WHERE student_id = ${student.id} AND status IN ('Requested','Ready')`).map(r => ({ bookId: r.book_id, status: r.status }));
    const out = libSelfRules.checkReserve({ settings, book, openNow, holding });
    if (out.error) return res.status(out.status).json({ error: out.error });
    const id = 'lreq_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const studentName = ((student.first_name || '') + ' ' + (student.last_name || '')).trim();
    try {
      await sql`INSERT INTO library_requests (id, student_id, student_name, class_name, section, book_id, book_title, book_author, shelf_location, requested_by, requested_by_name, open_key)
        VALUES (${id}, ${student.id}, ${studentName}, ${student.class_name}, ${student.section}, ${book.id}, ${book.title}, ${book.author || ''}, ${book.shelfLocation || ''}, ${req.authUser.id}, ${req.authUser.name || ''}, ${student.id + '|' + book.id})`;
    } catch (e) {
      if (/duplicate/i.test(String(e && (e.code || e.message)))) return res.status(409).json({ error: 'You have already asked for this book. Please wait for the library to reply.' });
      throw e;
    }
    auditNote(req.authUser.name, req.authUser.role, 'LIBRARY_REQUEST_SENT', 'library-self', id, studentName + ' — ' + book.title, clientIp(req));
    notifyUsersByRole(MANAGEMENT_ROLES, { title: 'Library book request', body: inboxWho(student) + ' asked for "' + book.title + '".', tag: 'library-request', url: '/' }).catch(e => console.error('library request notify failed', e));
    return res.status(201).json({ ok: true, id });
  } catch (err) { console.error('library-self create error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/library-self/requests/:id', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const rows = await sql`SELECT * FROM library_requests WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    const row = rows[0], item = shapeLibReq(row), b = req.body || {};
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      if (req.authUser.impersonatedBy) return res.status(403).json({ error: 'Viewing as a family is read-only.' });
      const me = await getLinkedStudent(req.authUser.id);
      if (!me || me.id !== row.student_id) return res.status(403).json({ error: 'You can only cancel your own requests.' });
      const c = libSelfRules.checkCancel(item, req.authUser.id); if (c.error) return res.status(c.status).json({ error: c.error });
      if (!b.cancel) return res.status(400).json({ error: 'Nothing to change.' });
      await sql`UPDATE library_requests SET status = 'Cancelled', open_key = NULL, decided_at = CURRENT_TIMESTAMP WHERE id = ${row.id} AND status IN ('Requested','Ready')`;
      auditNote(req.authUser.name, req.authUser.role, 'LIBRARY_REQUEST_CANCELLED', 'library-self', row.id, row.student_name + ' — ' + row.book_title, clientIp(req));
      return res.status(200).json({ ok: true });
    }
    const access = await libSelfAccessFor(req);
    const decision = String(b.decision || '');
    const books = await kvRead('library-books'), bk = (Array.isArray(books) ? books : []).find(x => x && x.id === row.book_id);
    let issuedSince = false;
    if (decision === 'Collected') {
      const issues = await kvRead('library-issues'), since = dayOf(row.requested_at);
      issuedSince = (Array.isArray(issues) ? issues : []).some(i => i && i.borrowerType === 'Student' && String(i.borrowerId) === String(row.student_id) && i.bookId === row.book_id && since && String(i.issueDate || '') >= since);
    }
    const d = libSelfRules.checkDecision(access, item, decision, { reason: b.note, availableNow: !!bk && Number(bk.availableCopies) > 0, issuedSince });
    if (d.error) return res.status(d.status).json({ error: d.error });
    const text = String(b.note || '').trim().slice(0, 300) || null;
    const settings = await libSelfSettings();
    const hold = d.status === 'Ready' ? libSelfRules.addDays(libIstToday(), settings.holdDays) : null;
    if (d.status === 'Ready') await sql`UPDATE library_requests SET status = 'Ready', decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name || ''}, decided_at = CURRENT_TIMESTAMP, hold_until = ${hold}, decision_note = ${text} WHERE id = ${row.id} AND status = 'Requested'`;
    else await sql`UPDATE library_requests SET status = ${d.status}, open_key = NULL, decided_by = ${req.authUser.id}, decided_by_name = ${req.authUser.name || ''}, decided_at = CURRENT_TIMESTAMP, decision_note = ${text || row.decision_note || null} WHERE id = ${row.id} AND status IN ('Requested','Ready')`;
    const after = await sql`SELECT status FROM library_requests WHERE id = ${row.id}`;
    if (!after.length || after[0].status !== d.status) return res.status(409).json({ error: 'This request was just answered by someone else.' });
    auditNote(req.authUser.name, req.authUser.role, 'LIBRARY_REQUEST_' + d.status.toUpperCase(), 'library-self', row.id, row.student_name + ' — ' + row.book_title, clientIp(req));
    if (d.status !== 'Collected' && row.requested_by) {
      const payload = d.status === 'Ready'
        ? { title: 'Library book ready', body: '"' + row.book_title + '" is kept aside for ' + row.student_name + '. Please collect it from the library by ' + hold + '.', tag: 'library-ready', url: '/' }
        : { title: 'Library request declined', body: '"' + row.book_title + '" for ' + row.student_name + ': ' + (text || ''), tag: 'library-declined', url: '/' };
      sendPushToUser(row.requested_by, payload).catch(() => {});
    }
    return res.status(200).json({ ok: true, status: d.status, holdUntil: hold });
  } catch (err) { console.error('library-self update error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Fee reminders (WhatsApp click-to-send): the app only opens WhatsApp with a ready message; a person taps Send ----------
const FEE_REMINDER_DEFAULT = { enabled: true, template: 'Dear Parent, this is a gentle reminder from {school}. A fee of {amount} is pending for {student} ({class}). Kindly pay at the earliest. If already paid, please ignore this message. Thank you.' };
async function feeReminderSettings() {
  const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'fee-reminder-settings'}`;
  let v = rows.length ? rows[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
  v = v && typeof v === 'object' ? v : {};
  const t = typeof v.template === 'string' && v.template.trim().length >= 10 && v.template.length <= 600 ? v.template : FEE_REMINDER_DEFAULT.template;
  return { enabled: v.enabled !== false, template: t };
}
app.get('/api/fee-reminders', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Not available.' });
    if (!(await checkModuleAccess(req, res, ['managefee'], true))) return;
    const settings = await feeReminderSettings();
    const rows = await sql`SELECT student_id, MAX(sent_at) AS last_at, COUNT(*) AS times FROM fee_reminder_log GROUP BY student_id`;
    const last = {}; rows.forEach(r => { last[r.student_id] = { at: r.last_at, times: Number(r.times) || 0 }; });
    res.json({ settings, last, canSwitch: req.authUser.role === 'Admin' && !req.authUser.impersonatedBy });
  } catch (e) { console.error('fee reminders get', e); res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/fee-reminders', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Not available.' });
    if (!(await checkModuleAccess(req, res, ['managefee'], false))) return;
    const settings = await feeReminderSettings();
    if (!settings.enabled) return res.status(403).json({ error: 'WhatsApp reminders are switched off by the Admin.' });
    const b = req.body || {};
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) return res.status(400).json({ error: 'The amount is not valid.' });
    const stu = await sql`SELECT id, first_name, last_name FROM students WHERE id = ${String(b.studentId || '')} LIMIT 1`;
    if (!stu.length) return res.status(404).json({ error: 'Student not found.' });
    const id = 'fr_' + crypto.randomBytes(8).toString('hex');
    await sql`INSERT INTO fee_reminder_log (id, student_id, amount, channel, sent_by, sent_by_name) VALUES (${id}, ${stu[0].id}, ${amount}, 'whatsapp', ${req.authUser.id}, ${req.authUser.name})`;
    auditNote(req.authUser.name, req.authUser.role, 'FEE_REMINDER_OPENED', 'fee-reminders', stu[0].id, `opened a WhatsApp fee reminder for ${(stu[0].first_name + ' ' + (stu[0].last_name || '')).trim()}, amount ${amount}`, clientIp(req));
    res.json({ ok: true });
  } catch (e) { console.error('fee reminders post', e); res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/fee-reminders/settings', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Only the Admin can change this.' });
    const b = req.body || {};
    const template = String(b.template == null ? '' : b.template).trim();
    if (template.length < 10 || template.length > 600) return res.status(400).json({ error: 'The message must be between 10 and 600 characters.' });
    if (!template.includes('{amount}')) return res.status(400).json({ error: 'The message must include {amount}, so the parent sees what is due.' });
    const v = { enabled: b.enabled !== false, template };
    await kvWrite('fee-reminder-settings', v);
    auditNote(req.authUser.name, req.authUser.role, 'FEE_REMINDER_SETTING', 'fee-reminders', 'settings', (v.enabled ? 'switched ON' : 'switched OFF') + ' WhatsApp fee reminders and saved the message', clientIp(req));
    res.json({ ok: true, settings: v });
  } catch (e) { console.error('fee reminders settings', e); res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Remove a TEST bill (Admin only): a bill that was fully returned nets to nothing; its number stays reserved and a full copy is kept ----------
app.post('/api/inventory/remove-test-bill', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const rd = async (k) => { const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${k}`; let v = rows.length ? rows[0].value : []; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = []; } } return Array.isArray(v) ? v : []; };
    const [sales, returns, collections, closings, reserved] = await Promise.all([rd('inventory-sales'), rd('inventory-returns'), rd('inventory-collections'), rd('inventory-closings'), rd('inventory-reserved-bills')]);
    const b = req.body || {};
    const out = copyRules.checkRemoveTestBill({ role: req.authUser.role, impersonated: !!req.authUser.impersonatedBy, billNo: b.billNo, reason: b.reason, sales, returns, collections, closings });
    if (out.error) return res.status(out.status).json({ error: out.error });
    const keepSales = sales.filter(s => !out.saleIds.includes(s.id));
    const keepReturns = returns.filter(r => !out.returnIds.includes(r.id));
    const entry = { billNo: String(b.billNo).trim(), removedAt: new Date().toISOString(), removedBy: req.authUser.name, reason: String(b.reason).trim().slice(0, 300), copy: { sales: out.sales, returns: out.returns } };
    await kvWrite('inventory-reserved-bills', reserved.concat([entry]));   // the copy is saved FIRST, so nothing is ever lost
    await kvWrite('inventory-sales', keepSales);
    await kvWrite('inventory-returns', keepReturns);
    auditNote(req.authUser.name, req.authUser.role, 'INVENTORY_TEST_BILL_REMOVED', 'inventory-sales', entry.billNo, `removed test bill ${entry.billNo} (${out.sales.length} sale line, ${out.returns.length} return); fully returned, nets to zero; number stays reserved. Reason: ${entry.reason}`, clientIp(req));
    res.json({ ok: true, removedSales: out.saleIds.length, removedReturns: out.returnIds.length });
  } catch (e) { console.error('remove test bill', e); res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Today at a glance (Admin / Principal dashboard) ----------
// Read-only summary of what is already recorded for today. Every tile hands back the records behind its number (names / receipts) so the screen can show them.
app.get('/api/today-glance', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const ov = req.authUser.role === 'Principal' ? await getRoleOverride('Principal') : null;
    if (!glanceRules.canSeeGlance({ role: req.authUser.role, override: ov })) return res.status(403).json({ error: 'Only the Admin or Principal can see this.' });
    const day = todayInSchoolTz();
    const _n = new Date(Date.now() + 5.5 * 3600e3), nowIstMin = _n.getUTCHours() * 60 + _n.getUTCMinutes();
    let wd = [1, 2, 3, 4, 5, 6];
    try { const r = await sql`SELECT working_days FROM attendance_settings WHERE id = 1`; if (r.length) { let v = r[0].working_days; if (typeof v === 'string') v = JSON.parse(v); if (Array.isArray(v) && v.length) wd = v.map(Number); } } catch (e) {}
    const hols = await sql`SELECT date, name FROM holidays WHERE date = ${day}`.catch(() => []);
    const school = glanceRules.schoolDay(day, wd, hols);
    const studs = await sql`SELECT id, class_name, section FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = '' OR LOWER(status) = 'active')`;
    const recs = await sql`SELECT student_id, status FROM attendance_records WHERE date = ${day}`;
    const staffRows = await sql`SELECT id, first_name, last_name, extra FROM staff WHERE (status IS NULL OR status = '' OR LOWER(status) = 'active')`;
    const srecs = await sql`SELECT staff_id, status FROM staff_attendance_records WHERE date = ${day}`;
    const leaves = await sql`SELECT staff_id FROM staff_leave_requests WHERE status = 'Approved' AND from_date <= ${day} AND to_date >= ${day}`;
    const pays = await sql`SELECT id, receipt_no, student_name, amount, mode, voided, date FROM payments WHERE date = ${day}`;
    const att = await attentionCounts();
    let leaveNotes = 0, staffLeave = 0;
    try { leaveNotes = Number((await sql`SELECT COUNT(*) AS c FROM student_leave_notes WHERE status = 'Pending'`)[0].c) || 0; } catch (e) {}
    try { staffLeave = Number((await sql`SELECT COUNT(*) AS c FROM staff_leave_requests WHERE status = 'Pending'`)[0].c) || 0; } catch (e) {}
    return res.status(200).json(glanceRules.glanceFrom({
      day, school,
      students: glanceRules.studentsToday(studs, recs),
      staff: glanceRules.staffToday(staffRows.map(r => {
        let ex = r.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (_) { ex = null; } }
        ex = ex && typeof ex === 'object' ? ex : {};
        const pat = ex.dutyPattern;   // set by Biometric > Staff types ('exempt' = Principal / management: not tracked)
        const session = (ex.workSession === 'Morning' || ex.workSession === 'Afternoon') ? ex.workSession : (pat === 'morning' ? 'Morning' : pat === 'afternoon' ? 'Afternoon' : 'Both');
        return { id: r.id, name: ((r.first_name || '') + ' ' + (r.last_name || '')).trim(), exempt: pat === 'exempt', session };
      }), srecs, leaves, { single: !!(await attendanceIsSingle(day)), afternoonStarted: glanceRules.afternoonStarted(nowIstMin) }),
      fees: glanceRules.feesToday(pays, day),
      waiting: { parentLeaveNotes: leaveNotes, staffLeave, approvals: (att.approvals || 0) + (att.heldMessages || 0) + (att.upi || 0) },
    }));
  } catch (err) { console.error('today-glance error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// ---------- Today at the office (Office Assistant / Accountant dashboard) ----------
// Read-only, like the Admin card above. Money and staff names are included only when the role already has Manage Fee / Staff Attendance view.
app.get('/api/office-today', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const ov = await getRoleOverride(req.authUser.role);
    if (!glanceRules.canSeeOfficeToday({ role: req.authUser.role, override: ov })) return res.status(403).json({ error: 'This panel is for the Office Assistant / Accountant.' });
    const defaults = SERVER_ROLE_VIEWS[req.authUser.role] || [];
    const canFees = (ov && ov.managefee !== undefined) ? !!ov.managefee.view : defaults.includes('managefee');
    const canStaff = await biometricCheckPerm(req, 'view');
    const day = todayInSchoolTz();
    const _n = new Date(Date.now() + 5.5 * 3600e3), nowIstMin = _n.getUTCHours() * 60 + _n.getUTCMinutes();
    let wd = [1, 2, 3, 4, 5, 6];
    try { const r = await sql`SELECT working_days FROM attendance_settings WHERE id = 1`; if (r.length) { let v = r[0].working_days; if (typeof v === 'string') v = JSON.parse(v); if (Array.isArray(v) && v.length) wd = v.map(Number); } } catch (e) {}
    const hols = await sql`SELECT date, name FROM holidays WHERE date = ${day}`.catch(() => []);
    const school = glanceRules.schoolDay(day, wd, hols);
    const studs = await sql`SELECT id, class_name, section FROM students WHERE deleted_at IS NULL AND (status IS NULL OR status = '' OR LOWER(status) = 'active')`;
    const recs = await sql`SELECT student_id, status FROM attendance_records WHERE date = ${day}`;
    let staff = null, fees = null;
    if (canStaff) {
      const staffRows = await sql`SELECT id, first_name, last_name, extra FROM staff WHERE (status IS NULL OR status = '' OR LOWER(status) = 'active')`;
      const srecs = await sql`SELECT staff_id, status FROM staff_attendance_records WHERE date = ${day}`;
      const leaves = await sql`SELECT staff_id FROM staff_leave_requests WHERE status = 'Approved' AND from_date <= ${day} AND to_date >= ${day}`;
      staff = glanceRules.staffToday(staffRows.map(r => {
        let ex = r.extra; if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch (_) { ex = null; } }
        ex = ex && typeof ex === 'object' ? ex : {};
        const pat = ex.dutyPattern;
        const session = (ex.workSession === 'Morning' || ex.workSession === 'Afternoon') ? ex.workSession : (pat === 'morning' ? 'Morning' : pat === 'afternoon' ? 'Afternoon' : 'Both');
        return { id: r.id, name: ((r.first_name || '') + ' ' + (r.last_name || '')).trim(), exempt: pat === 'exempt', session };
      }), srecs, leaves, { single: !!(await attendanceIsSingle(day)), afternoonStarted: glanceRules.afternoonStarted(nowIstMin) });
    }
    if (canFees) {
      const pays = await sql`SELECT id, receipt_no, student_name, amount, mode, voided, date FROM payments WHERE date = ${day}`;
      fees = glanceRules.feesToday(pays, day);
    }
    let awaiting = 0, leaveNotes = 0;
    try { await heldEnsureTable(); awaiting = Number((await sql`SELECT COUNT(*) AS c FROM held_messages WHERE status = 'pending' AND requested_by = ${req.authUser.id}`)[0].c) || 0; } catch (e) {}
    try { leaveNotes = Number((await sql`SELECT COUNT(*) AS c FROM student_leave_notes WHERE status = 'Pending'`)[0].c) || 0; } catch (e) {}
    return res.status(200).json(glanceRules.officeTodayFrom({ day, school, students: glanceRules.studentsToday(studs, recs), staff, fees, notices: { awaitingApproval: awaiting, parentLeaveNotes: leaveNotes }, canFees, canStaff }));
  } catch (err) { console.error('office-today error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// ---------- Parent downloads (receipt copy / marks-card copy) ----------
async function pdlSettings() {
  const rows = await sql`SELECT value FROM kv_store WHERE \`key\` = ${'parent-download-settings'}`;
  let v = rows.length ? rows[0].value : null; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
  return pdlRules.settingsFrom(v);
}
app.get('/api/parent-downloads/settings', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    return res.status(200).json({ settings: await pdlSettings(), canSwitch: req.authUser.role === 'Admin' });
  } catch (err) { console.error('parent-downloads settings get error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/parent-downloads/settings', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
    const cur = await pdlSettings(), b = req.body || {};
    const next = pdlRules.settingsFrom({ receipt: b.receipt === undefined ? cur.receipt : !!b.receipt, marks: b.marks === undefined ? cur.marks : !!b.marks });
    await kvWrite('parent-download-settings', next);
    auditNote(req.authUser.name, req.authUser.role, 'PARENT_DOWNLOAD_SETTING', 'parent-downloads', null, 'receipt=' + next.receipt + ', marks=' + next.marks, clientIp(req));
    return res.status(200).json({ ok: true, settings: next });
  } catch (err) { console.error('parent-downloads settings put error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// The parent asks for a code BEFORE the page shows the copy; the server re-checks everything itself.
app.post('/api/parent-downloads/issue', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only a Student/Parent login can download its own copy.' });
    const student = await getLinkedStudent(req.authUser.id);   // always the caller's own child
    const b = req.body || {}, kind = String(b.kind || ''), ref = typeof b.ref === 'string' ? b.ref.trim() : '';
    let receiptRows = [], hasResults = false;
    if (student && ref && ref.length <= pdlRules.REF_MAX) {
      if (kind === 'receipt') receiptRows = await sql`SELECT student_id, voided FROM payments WHERE receipt_no = ${ref}`;
      if (kind === 'marks') hasResults = (await sql`SELECT id FROM exam_results WHERE exam_id = ${ref} AND student_id = ${student.id} LIMIT 1`).length > 0;
    }
    const issuedToday = student ? Number((await sql`SELECT COUNT(*) AS n FROM parent_download_log WHERE user_id = ${req.authUser.id} AND created_at >= ${new Date(Date.now() - 24 * 3600 * 1000).toISOString()}`)[0].n) : 0;
    const out = pdlRules.checkIssue({ role: req.authUser.role, kind, ref, linkedStudentId: student && student.id, settings: await pdlSettings(), receiptRows, examHasResultsForStudent: hasResults, issuedToday });
    if (out.error) return res.status(out.status).json({ error: out.error });
    const id = crypto.randomBytes(4).toString('hex').toUpperCase(), check = crypto.randomBytes(3).toString('hex').toUpperCase();
    await sql`INSERT INTO parent_download_log (id, check_code, kind, student_id, ref, user_id, user_name) VALUES (${id}, ${check}, ${kind}, ${student.id}, ${out.ref}, ${req.authUser.id}, ${req.authUser.name || ''})`;
    auditNote(req.authUser.name, req.authUser.role, 'PARENT_DOWNLOAD', 'parent-downloads', id, kind + ' ' + out.ref, clientIp(req));
    return res.status(200).json({ ok: true, code: pdlRules.codeText(id, check), date: new Date().toISOString() });
  } catch (err) { console.error('parent-downloads issue error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// Staff: type the code printed on a copy to see what the school's records say.
app.get('/api/parent-downloads/verify', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    if (PARENT_LOGIN_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Not allowed.' });
    const pc = pdlRules.parseCode(req.query.code);
    if (!pc) return res.status(400).json({ error: 'That does not look like a download code (DL-XXXXXXXX-XXXXXX).' });
    const rows = await sql`SELECT * FROM parent_download_log WHERE id = ${pc.id}`;
    if (!rows.length || String(rows[0].check_code).toUpperCase() !== pc.check) return res.status(404).json({ found: false, error: 'No such download. This copy was not taken from the school portal.' });
    const r = rows[0];
    if (!(await checkModuleAccess(req, res, r.kind === 'receipt' ? ['managefee'] : ['result', 'exams'], true))) return;   // a receipt shows money: fee people only
    const st = (await sql`SELECT first_name, last_name, class_name, section FROM students WHERE id = ${r.student_id}`)[0] || {};
    const out = { found: true, kind: r.kind, ref: r.ref, takenOn: r.created_at, takenBy: r.user_name, student: ((st.first_name || '') + ' ' + (st.last_name || '')).trim(), className: st.class_name, section: st.section };
    if (r.kind === 'receipt') {
      const lines = await sql`SELECT amount, discount, voided, date, category FROM payments WHERE receipt_no = ${r.ref}`;
      out.receipt = { date: (lines[0] || {}).date || null, liveTotal: lines.filter(x => !x.voided).reduce((n, x) => n + Number(x.amount || 0), 0), cancelled: lines.length > 0 && lines.every(x => !!x.voided && Number(x.voided) !== 0), lines: lines.length };
    }
    return res.status(200).json(out);
  } catch (err) { console.error('parent-downloads verify error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/concerns', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Only a Student/Parent login can send a concern.' });
    }
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(400).json({ error: 'This login is not linked to a student record yet — ask your Admin.' });
    const b = req.body || {};
    const recipientError = validateRecipient(b);
    if (recipientError) return res.status(400).json({ error: recipientError });
    if (!b.message || !String(b.message).trim()) return res.status(400).json({ error: 'Please enter your message.' });
    const id = 'concern_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    await sql`
      INSERT INTO student_concerns (id, student_id, student_name, class_name, section, recipient_type, recipient_staff_id, recipient_name, subject_name, message)
      VALUES (${id}, ${student.id}, ${(student.first_name + ' ' + (student.last_name || '')).trim()}, ${student.class_name}, ${student.section},
              ${b.recipientType}, ${b.recipientType === 'management' ? null : b.recipientStaffId},
              ${b.recipientName || (b.recipientType === 'management' ? 'Management' : '')},
              ${b.recipientType === 'subject_teacher' ? (b.subjectName || '') : null},
              ${String(b.message).trim().slice(0, 4000)})
    `;
    notifyInboxRecipient({ recipientType: b.recipientType, recipientStaffId: b.recipientStaffId, recipientName: b.recipientName }, { title: 'New message from a parent', body: inboxWho(student) + ': ' + String(b.message).trim().slice(0, 100), tag: 'concern', url: '/?view=inbox' });
    return res.status(201).json({ ok: true, id });
  } catch (err) {
    console.error('concerns create error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.get('/api/concerns/mine', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(200).json([]);
    const rows = await sql`SELECT * FROM student_concerns WHERE student_id = ${student.id} ORDER BY created_at DESC`;
    return res.status(200).json(rows.map(shapeConcern));
  } catch (err) {
    console.error('concerns mine error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.get('/api/concerns/inbox', async (req, res) => {
  try {
    if (!req.authUser || !STAFF_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    // Roles & Permissions enforcement: a staff role whose Inbox module
    // access has been explicitly restricted by the admin can no longer read
    // this by calling the API directly, even though it's not one of the
    // generic SIMPLE_RESOURCES/HYBRID_RESOURCES/kv routes above.
    if (!(await checkModuleAccess(req, res, ['inbox']))) return;
    const isManagement = MANAGEMENT_ROLES.includes(req.authUser.role);
    // Admin/Principal get full oversight — every concern in the school,
    // whoever it's addressed to — not just ones sent to Management, so a
    // Class/Subject Teacher sitting on a parent's concern doesn't go
    // unnoticed. Every other staff role still only sees what's addressed to
    // their own staff record.
    if (isManagement) {
      const rows = await sql`SELECT * FROM student_concerns FORCE INDEX (idx_student_concerns_created_at) ORDER BY created_at ASC`;
      return res.status(200).json(rows.map(shapeConcern));
    }
    const myStaff = await getMyStaffRow(req.authUser.id);
    if (!myStaff) return res.status(200).json([]);
    const rows = await sql`SELECT * FROM student_concerns WHERE recipient_staff_id = ${myStaff.id} ORDER BY created_at DESC`;
    return res.status(200).json(rows.map(shapeConcern));
  } catch (err) {
    console.error('concerns inbox error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.put('/api/concerns/:id/reply', async (req, res) => {
  try {
    if (!req.authUser || !STAFF_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    if (!(await checkModuleAccess(req, res, ['inbox']))) return;
    const rows = await sql`SELECT * FROM student_concerns WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Concern not found.' });
    const concern = rows[0];
    const myStaff = await getMyStaffRow(req.authUser.id);
    const isManagement = MANAGEMENT_ROLES.includes(req.authUser.role);
    // Admin/Principal can act on any concern (same oversight reasoning as
    // /api/concerns/inbox above) — not just ones addressed to Management.
    const canReply = (myStaff && concern.recipient_staff_id === myStaff.id) || isManagement;
    if (!canReply) return res.status(403).json({ error: 'This concern is not addressed to you.' });
    const replyMessage = req.body && req.body.replyMessage;
    if (!replyMessage || !String(replyMessage).trim()) return res.status(400).json({ error: 'Please enter a reply.' });
    // Deliberately doesn't touch status/resolved_at — replying and marking a
    // concern solved are two separate actions (see /api/concerns/:id/status
    // below), since a reply doesn't always mean the matter is actually
    // settled yet, and a concern can be resolved with no reply logged at all.
    await sql`
      UPDATE student_concerns SET reply_message = ${String(replyMessage).trim().slice(0, 4000)},
        replied_by = ${req.authUser.name}, replied_at = now()
      WHERE id = ${req.params.id}
    `;
    sendPushToStudent(concern.student_id, { title: 'Reply to your message', body: String(replyMessage).trim().slice(0, 100), tag: 'concern-reply', url: '/' }).catch(e => console.error('reply notify failed', e));
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('concerns reply error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// Marks a concern solved or reopens it — independent of replying (see
// above). Reopening clears resolved_at/resolved_by rather than keeping them
// as history, so what's shown always reflects the concern's current state.
app.put('/api/concerns/:id/status', async (req, res) => {
  try {
    if (!req.authUser || !STAFF_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    if (!(await checkModuleAccess(req, res, ['inbox']))) return;
    const rows = await sql`SELECT * FROM student_concerns WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Concern not found.' });
    const concern = rows[0];
    const myStaff = await getMyStaffRow(req.authUser.id);
    const isManagement = MANAGEMENT_ROLES.includes(req.authUser.role);
    const canAct = (myStaff && concern.recipient_staff_id === myStaff.id) || isManagement;
    if (!canAct) return res.status(403).json({ error: 'This concern is not addressed to you.' });
    const resolved = !!(req.body && req.body.resolved);
    if (resolved) {
      await sql`UPDATE student_concerns SET status = 'resolved', resolved_at = now(), resolved_by = ${req.authUser.name} WHERE id = ${req.params.id}`;
    } else {
      await sql`UPDATE student_concerns SET status = 'open', resolved_at = NULL, resolved_by = NULL WHERE id = ${req.params.id}`;
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('concerns status error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.post('/api/submissions', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Only a Student/Parent login can submit work.' });
    }
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(400).json({ error: 'This login is not linked to a student record yet — ask your Admin.' });
    const b = req.body || {};
    const recipientError = validateRecipient(b);
    if (recipientError) return res.status(400).json({ error: recipientError });
    if (!b.title || !String(b.title).trim()) return res.status(400).json({ error: 'Please enter a title.' });
    // A submission can carry several files (see the ALTER TABLE above) — cap
    // the count server-side too, not just in the UI, since this body still
    // has to fit inside the app's global 25mb JSON limit either way.
    const attachments = Array.isArray(b.attachments)
      ? b.attachments.filter(a => a && a.dataUrl).slice(0, 5).map(a => ({ name: String(a.name || 'file').slice(0, 200), dataUrl: a.dataUrl }))
      : [];
    const id = 'submission_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    await sql`
      INSERT INTO student_submissions (id, student_id, student_name, class_name, section, recipient_type, recipient_staff_id, recipient_name, subject_name, homework_id, title, description, attachments)
      VALUES (${id}, ${student.id}, ${(student.first_name + ' ' + (student.last_name || '')).trim()}, ${student.class_name}, ${student.section},
              ${b.recipientType}, ${b.recipientType === 'management' ? null : b.recipientStaffId},
              ${b.recipientName || (b.recipientType === 'management' ? 'Management' : '')},
              ${b.recipientType === 'subject_teacher' ? (b.subjectName || '') : null},
              ${b.homeworkId || null}, ${String(b.title).trim().slice(0, 300)},
              ${String(b.description || '').trim().slice(0, 4000)}, ${JSON.stringify(attachments)}::jsonb)
    `;
    notifyInboxRecipient({ recipientType: b.recipientType, recipientStaffId: b.recipientStaffId, recipientName: b.recipientName }, { title: 'New student submission', body: inboxWho(student) + ': ' + String(b.title).trim().slice(0, 100), tag: 'submission', url: '/?view=inbox' });
    return res.status(201).json({ ok: true, id });
  } catch (err) {
    console.error('submissions create error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.get('/api/submissions/mine', async (req, res) => {
  try {
    if (!req.authUser || !PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    const student = await getLinkedStudent(req.authUser.id);
    if (!student) return res.status(200).json([]);
    const rows = await sql`SELECT * FROM student_submissions WHERE student_id = ${student.id} ORDER BY created_at DESC`;
    return res.status(200).json(rows.map(shapeSubmission));
  } catch (err) {
    console.error('submissions mine error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.get('/api/submissions/inbox', async (req, res) => {
  try {
    if (!req.authUser || !STAFF_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    if (!(await checkModuleAccess(req, res, ['inbox']))) return;
    const isManagement = MANAGEMENT_ROLES.includes(req.authUser.role);
    // Same oversight reasoning as /api/concerns/inbox — Admin/Principal see
    // every submission, not just ones sent to Management, so a teacher
    // ignoring submitted work doesn't go unnoticed.
    if (isManagement) {
      const rows = await sql`SELECT * FROM student_submissions FORCE INDEX (idx_student_submissions_created_at) ORDER BY created_at ASC`;
      return res.status(200).json(rows.map(shapeSubmission));
    }
    const myStaff = await getMyStaffRow(req.authUser.id);
    if (!myStaff) return res.status(200).json([]);
    const rows = await sql`SELECT * FROM student_submissions WHERE recipient_staff_id = ${myStaff.id} ORDER BY created_at DESC`;
    return res.status(200).json(rows.map(shapeSubmission));
  } catch (err) {
    console.error('submissions inbox error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.put('/api/submissions/:id/review', async (req, res) => {
  try {
    if (!req.authUser || !STAFF_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    if (!(await checkModuleAccess(req, res, ['inbox']))) return;
    const rows = await sql`SELECT * FROM student_submissions WHERE id = ${req.params.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Submission not found.' });
    const submission = rows[0];
    const myStaff = await getMyStaffRow(req.authUser.id);
    const isManagement = MANAGEMENT_ROLES.includes(req.authUser.role);
    const canReview = (myStaff && submission.recipient_staff_id === myStaff.id) || isManagement;
    if (!canReview) return res.status(403).json({ error: 'This submission is not addressed to you.' });
    const feedback = req.body && req.body.feedback;
    const marks = req.body && req.body.marks;
    const status = (req.body && req.body.status === 'resubmit') ? 'resubmit' : 'reviewed';
    await sql`
      UPDATE student_submissions SET feedback = ${feedback ? String(feedback).trim().slice(0, 4000) : null},
        marks = ${marks ? String(marks).trim().slice(0, 40) : null}, status = ${status},
        reviewed_by = ${req.authUser.name}, reviewed_at = now()
      WHERE id = ${req.params.id}
    `;
    sendPushToStudent(submission.student_id, { title: status === 'resubmit' ? 'Please resubmit: ' + String(submission.title || '').slice(0, 60) : 'Your work was reviewed', body: (feedback ? String(feedback).trim().slice(0, 100) : String(submission.title || '').slice(0, 100)) + (marks ? ' (Marks: ' + String(marks).trim().slice(0, 20) + ')' : ''), tag: 'submission-review', url: '/' }).catch(e => console.error('review notify failed', e));
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('submissions review error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// Attachments are photos/PDFs stored inside the row (about 5 MB each). The list used to carry every one of
// them to every sign-in (78 MB for 150 homework items), so the list now carries only a link per file
// (GET /api/homework-items/:id/file/:n) and the browser fetches a file only when someone opens it.
function hwAttachmentLinks(r) {
  const list = Array.isArray(r.attachments) ? r.attachments : [];
  return list.map((a, i) => ({ name: a && a.name || 'file', dataUrl: `/api/homework-items/${encodeURIComponent(r.id)}/file/${i}?v=${String((a && a.dataUrl || '').length)}` }));
}
let hwListCache = null;   // { at, body } — the shaped list, rebuilt after any homework write or 5 minutes
const hwListCacheClear = () => { hwListCache = null; };
function shapeHomeworkItem(r) {
  return {
    id: r.id, className: r.class_name, section: r.section || '', subject: r.subject, title: r.title,
    description: r.description || '', assignedDate: r.assigned_date || '', dueDate: r.due_date || '',
    staffId: r.staff_id || '', attachments: hwAttachmentLinks(r),
    allowFinished: !(r.allow_finished != null && !Number(r.allow_finished)), allowSubmit: !!Number(r.allow_submit || 0),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
// Custom handler (not the generic handleSimple()) so attachments — a JSON
// array, same {name, dataUrl} convention as student_submissions — can be
// written with an explicit ::jsonb cast, and so a create can fire the
// notify-on-assign push below. GET is readable by everyone signed in
// (Student/Parent included — see PARENT_SHARED_REFERENCE_RESOURCES); the
// generic dispatcher's RESOURCE_TO_MODULE gate already restricts
// POST/PUT/DELETE to a role with the 'syllabus' module before this runs.
async function handleHomeworkItems(req, res) {
  if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
  if (req.method === 'GET') {
    if (!hwListCache || Date.now() - hwListCache.at > 5 * 60 * 1000) {
      const rows = await sql`SELECT * FROM homework_items FORCE INDEX (idx_homework_items_created_at) ORDER BY created_at ASC`;
      hwListCache = { at: Date.now(), body: rows.map(shapeHomeworkItem) };
    }
    return res.status(200).json(hwListCache.body);
  }
  if (req.method === 'POST' || req.method === 'PUT') {
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: 'Missing id.' });
    // An edit sends back the links the list gave out; swap each link for the file already stored.
    let storedAtt = null;
    const resolveAtt = async (a) => {
      const m = a && typeof a.dataUrl === 'string' && /^\/api\/homework-items\/([^/]+)\/file\/(\d+)/.exec(a.dataUrl);
      if (!m) return a;
      if (storedAtt === null) { const ex = await sql`SELECT attachments FROM homework_items WHERE id = ${decodeURIComponent(m[1])}`; storedAtt = ex.length && Array.isArray(ex[0].attachments) ? ex[0].attachments : []; }
      const old = storedAtt[Number(m[2])];
      return old && old.dataUrl ? { name: a.name, dataUrl: old.dataUrl } : null;
    };
    const attachments = Array.isArray(b.attachments)
      ? (await Promise.all(b.attachments.filter(a => a && a.dataUrl).slice(0, 5).map(resolveAtt))).filter(a => a && a.dataUrl).map(a => ({ name: String(a.name || 'file').slice(0, 200), dataUrl: a.dataUrl }))
      : [];
    hwListCacheClear();
    if (req.method === 'POST') {
      // A repeated save of the same homework (double tap, slow network retry) must not fail or alert parents twice:
      // if this id is already stored, answer OK and do nothing more.
      const already = await sql`SELECT 1 FROM homework_items WHERE id = ${b.id} LIMIT 1`;
      if (already.length) return res.status(200).json({ ok: true, duplicate: true });
      try {
        await sql`
          INSERT INTO homework_items (id, class_name, section, subject, title, description, assigned_date, due_date, staff_id, attachments, allow_finished, allow_submit)
          VALUES (${b.id}, ${b.className || ''}, ${b.section || ''}, ${b.subject || ''}, ${b.title || ''}, ${b.description || ''},
                  ${b.assignedDate || null}, ${b.dueDate || null}, ${b.staffId || null}, ${JSON.stringify(attachments)}::jsonb,
                  ${b.allowFinished === undefined ? 1 : hwMarks.flag(b.allowFinished)}, ${hwMarks.flag(b.allowSubmit)})
        `;
      } catch (e) {
        // Two saves arrived at the same moment: the other one won. Same answer as above, no second alert.
        if (e && (e.code === 'ER_DUP_ENTRY' || e.errno === 1062)) return res.status(200).json({ ok: true, duplicate: true });
        throw e;
      }
      notifyHomeworkAssigned({ className: b.className, section: b.section, subject: b.subject, title: b.title, dueDate: b.dueDate })
        .catch(err => console.error('homework notification failed:', err));
      return res.status(201).json({ ok: true });
    }
    await sql`
      UPDATE homework_items SET class_name = ${b.className || ''}, section = ${b.section || ''}, subject = ${b.subject || ''},
        title = ${b.title || ''}, description = ${b.description || ''}, assigned_date = ${b.assignedDate || null},
        due_date = ${b.dueDate || null}, staff_id = ${b.staffId || null}, attachments = ${JSON.stringify(attachments)}::jsonb,
        allow_finished = COALESCE(${b.allowFinished === undefined ? null : hwMarks.flag(b.allowFinished)}, allow_finished),
        allow_submit = COALESCE(${b.allowSubmit === undefined ? null : hwMarks.flag(b.allowSubmit)}, allow_submit),
        updated_at = now()
      WHERE id = ${b.id}
    `;
    return res.status(200).json({ ok: true });
  }
  if (req.method === 'DELETE') {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'Missing id.' });
    hwListCacheClear();
    await sql`DELETE FROM homework_items WHERE id = ${id}`;
    await sql`DELETE FROM student_submissions WHERE homework_id = ${id}`;
    await sql`DELETE FROM homework_marks WHERE homework_id = ${id}`.catch(() => {});
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed.' });
}

// Daily Done / Partly / Not done marking, parent "My child finished", reminders (see homework-marks.js).
hwMarks.installRoutes(app, {
  sql, crypto, log: console.error, auditNote, sendPushToUser, getRoleOverride, getTeacherScope, teacherMayTeach, getLinkedStudent,
  checkModuleAccess: async (req, res, keys) => (await checkPlanModuleAccess(req, res, keys)) && (await checkModuleAccess(req, res, keys)),
  parentUserIdsOfStudent: async (sid) => { const u = await sql`SELECT id FROM users WHERE linked_student_id = ${sid}`; const set = new Set(u.map(r => r.id)); (await familyUserIdsFor([sid])).forEach(i => set.add(i)); return Array.from(set); },
  staffRoles: STAFF_LOGIN_ROLES, parentRoles: PARENT_LOGIN_ROLES, managementRoles: MANAGEMENT_ROLES,
});
// Photos that parents uploaded for a homework are removed after hwMarks.PHOTO_KEEP_DAYS days (the submission itself stays).
const hwPhotoCleanup = () => hwMarks.cleanupOldPhotos(sql).then(n => { if (n) console.log('Homework photos removed after ' + hwMarks.PHOTO_KEEP_DAYS + ' days: ' + n + ' submission(s).'); }).catch(e => console.error('homework photo clean-up failed:', e.message));
setTimeout(hwPhotoCleanup, 3 * 60 * 1000).unref();
setInterval(hwPhotoCleanup, 24 * 60 * 60 * 1000).unref();

// Automatic daily reminder: teachers with homework that is due but not marked get one in-app + phone alert (default 3 pm, school time,
// not on Sundays or holidays). Admin / Principal get one summary. Switch and hour are set in Staff Command Centre > Homework marking.
const HW_REMIND_KEY = 'hw-marking-reminder';
async function hwRemindSettings() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${HW_REMIND_KEY}`; let v = r.length ? r[0].value : null; if (typeof v === 'string') v = JSON.parse(v); return { enabled: !(v && v.enabled === false), hour: Math.min(18, Math.max(12, Number(v && v.hour) || 15)) }; }
  catch (e) { return { enabled: true, hour: 15 }; }
}
async function hwMarkingReminderTick() {
  try {
    const cfg = await hwRemindSettings(); if (!cfg.enabled) return;
    const hour = Number(new Date().toLocaleString('en-GB', { timeZone: SCHOOL_TZ, hour: '2-digit', hour12: false })) % 24;
    if (hour < cfg.hour || hour >= 20) return;
    const today = todayInSchoolTz();
    if (new Date(today + 'T12:00:00Z').getUTCDay() === 0) return;
    if ((await sql`SELECT 1 FROM holidays WHERE date = ${today} LIMIT 1`).length) return;
    const groups = await hwMarks.unmarkedByStaff(sql, today); if (!groups.length) return;
    const names = []; let sent = 0;
    for (const g of groups) {
      const st = (await sql`SELECT first_name, last_name, extra FROM staff WHERE id = ${g.staffId}`)[0]; if (!st) continue;
      const uid = st.extra && st.extra.linkedUserId; names.push(((st.first_name || '') + ' ' + (st.last_name || '')).trim() + ' (' + g.items.length + ')');
      if (!uid || !(await insertNotificationEventIfNew('u:' + uid, 'hw-marking', today))) continue;
      const bits = g.items.slice(0, 4).map(x => `${x.className}${x.section ? ' ' + x.section : ''} ${x.subject} – ${x.title}${x.late ? ' (' + x.late + 'd late)' : ' (due today)'}`);
      await sendPushToUser(uid, { title: 'Homework marking pending', body: `${g.items.length} homework item${g.items.length === 1 ? '' : 's'} not marked: ` + bits.join('; ') + (g.items.length > 4 ? '; and ' + (g.items.length - 4) + ' more' : '') + '. Please mark who completed it today.', tag: 'reminder', url: '/?view=syllabus' }).catch(() => {});
      sent++;
    }
    if (sent) {
      const admins = await sql`SELECT id FROM users WHERE role IN ('Admin','Principal')`;
      for (const a of admins) if (await insertNotificationEventIfNew('u:' + a.id, 'hw-marking-digest', today)) await sendPushToUser(a.id, { title: 'Homework marking summary', body: `${names.length} teacher${names.length === 1 ? ' has' : 's have'} unmarked homework: ` + names.slice(0, 8).join(', ') + (names.length > 8 ? ' …' : '') + '. Reminders were sent at ' + cfg.hour + ':00.', tag: 'reminder', url: '/?view=staff' }).catch(() => {});
    }
  } catch (e) { console.error('homework marking reminder failed:', e && e.message); }
}
setTimeout(hwMarkingReminderTick, 4 * 60 * 1000).unref();
setInterval(hwMarkingReminderTick, 30 * 60 * 1000).unref();
app.get('/api/homework-marking-reminder', async (req, res) => {
  if (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Principal or Admin can see this.' });
  return res.status(200).json(await hwRemindSettings());
});
app.put('/api/homework-marking-reminder', async (req, res) => {
  try {
    if (!req.authUser || !MANAGEMENT_ROLES.includes(req.authUser.role)) return res.status(403).json({ error: 'Only the Principal or Admin can change this.' });
    const b = req.body || {}; const v = { enabled: b.enabled !== false, hour: Math.min(18, Math.max(12, Number(b.hour) || 15)) };
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES (${HW_REMIND_KEY}, ${JSON.stringify(v)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    auditNote(req.authUser.name, req.authUser.role, 'PUT', 'homework-marking-reminder', HW_REMIND_KEY, v.enabled ? 'auto reminder on at ' + v.hour + ':00' : 'auto reminder off', null);
    return res.status(200).json(v);
  } catch (e) { console.error('homework reminder settings error:', e && e.message); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// Per-homework completion roster: every active student in that homework's
// class(+section), cross-referenced against student_submissions for this
// homework_id, so a teacher can see who's actually turned it in without
// hunting through the whole Inbox. A student with more than one submission
// for this homework (e.g. resubmitted after "Needs Resubmission") shows
// their latest one.
// One attachment of one homework, served as a real file (cached by the browser; the link carries a version).
// Only pictures and PDFs open in the page; everything else downloads, and nothing uploaded can run as a page.
app.get('/api/homework-items/:id/file/:n', async (req, res) => {
  try {
    if (!req.authUser) return res.status(401).json({ error: 'Not signed in.' });
    const rows = await sql`SELECT attachments FROM homework_items WHERE id = ${req.params.id}`;
    const list = rows.length && Array.isArray(rows[0].attachments) ? rows[0].attachments : [];
    const a = list[Number(req.params.n)];
    const m = a && typeof a.dataUrl === 'string' && /^data:([^;,]*)(;[^,]*)?,([\s\S]*)$/.exec(a.dataUrl);
    if (!m) return res.status(404).json({ error: 'File not found.' });
    const mime = (m[1] || 'application/octet-stream').toLowerCase();
    const buf = /;base64/i.test(m[2] || '') ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]));
    const inline = /^image\/(png|jpe?g|gif|webp)$/.test(mime) || mime === 'application/pdf';
    const fname = String(a.name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file';
    res.setHeader('Content-Type', inline ? mime : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${fname}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (mime !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:");
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.status(200).send(buf);
  } catch (e) { console.error('homework file error:', e); return res.status(500).json({ error: 'Could not open the file.' }); }
});
app.get('/api/homework-items/:id/roster', async (req, res) => {
  try {
    if (!req.authUser || !STAFF_LOGIN_ROLES.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Not available for this account.' });
    }
    if (!(await checkModuleAccess(req, res, ['syllabus']))) return;
    const hwRows = await sql`SELECT * FROM homework_items WHERE id = ${req.params.id}`;
    if (!hwRows.length) return res.status(404).json({ error: 'Homework item not found.' });
    const hw = hwRows[0];
    const studentRows = hw.section
      ? await sql`SELECT * FROM students WHERE class_name = ${hw.class_name} AND section = ${hw.section} AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`
      : await sql`SELECT * FROM students WHERE class_name = ${hw.class_name} AND deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`;
    const subRows = await sql`SELECT * FROM student_submissions WHERE homework_id = ${req.params.id} ORDER BY created_at ASC`;
    const byStudent = {};
    subRows.forEach(r => { byStudent[r.student_id] = shapeSubmission(r); }); // last write wins — oldest-first order means latest submission survives
    const roster = studentRows.map(s => {
      const sub = byStudent[s.id] || null;
      return {
        studentId: s.id, studentName: ((s.last_name || '') + ' ' + s.first_name).trim(), section: s.section,
        status: sub ? sub.status : 'not_submitted', submittedAt: sub ? sub.createdAt : null,
        marks: sub ? sub.marks : null, submissionId: sub ? sub.id : null,
      };
    });
    return res.status(200).json({ homework: shapeHomeworkItem(hw), roster });
  } catch (err) {
    console.error('homework roster error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// Lets the page ask "am I still logged in, and as whom?" on load/refresh
// instead of trusting a client-side flag — the auth middleware above has
// already rejected this request with 401 if the session cookie is missing
// or expired, so reaching this handler at all means req.authUser is valid.
// Looked up fresh from `users` (not just the id/role/name cached on the
// session row) so a role or name change since login shows up immediately
// on the next page load, same shape /api/login returns.
app.get('/api/me', async (req, res) => {
  try {
    // A Vendor Support session (see vendor-support-login.js) is never a row
    // in `users` — it's a temporary, vendor-issued identity, not a school
    // staff account. Answer it straight from the session instead of
    // re-querying `users`, or every support-login would 401 right back out
    // to the login screen the instant the page called this on load.
    if (req.authUser.id === 'vendor-support') {
      return res.status(200).json({ id: 'vendor-support', role: req.authUser.role, name: req.authUser.name });
    }
    const rows = await sql`SELECT * FROM users WHERE id = ${req.authUser.id} AND deleted_at IS NULL`;
    if (!rows.length) return res.status(401).json({ error: 'Account no longer exists.' });
    const shaped = simpleToAppShape(rows[0], SIMPLE_RESOURCES.users.fields);
    delete shaped.password;
    shaped.moduleAccess = getModuleAccess();
    shaped.mustChangePassword = !req.authUser.impersonatedBy && !!Number(rows[0].must_change_password || 0);
    delete shaped.siblingIds; shaped.children = await childrenOfUser(rows[0]).catch(() => []);
    shaped.mustSetup2fa = !req.authUser.impersonatedBy && ['Admin', 'Principal'].includes(rows[0].role) && await userNeeds2faSetup(req.authUser.id);
    if (req.authUser.impersonatedBy) {
      const a = await sql`SELECT name FROM users WHERE id = ${req.authUser.impersonatedBy}`.catch(() => []);
      shaped.impersonating = { byId: req.authUser.impersonatedBy, byName: a.length ? a[0].name : 'Admin' };
    }
    return res.status(200).json(shaped);
  } catch (err) {
    console.error('me error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// ---------- Full data backup/export ----------
// A single admin-triggered dump of every table in the database as plain
// JSON, so there's a real, human-inspectable disaster-recovery copy that
// doesn't depend on remembering to configure anything on Neon's side, and
// that can be opened and read even by someone without database access.
// Reads the table list from Postgres itself (information_schema) rather
// than hardcoding the 24+ tables from ensureSchema — that means a table
// added later (the audit log below, or anything after it) is picked up
// automatically with no risk of someone updating the schema and forgetting
// to update a separate hardcoded backup list. Table names here come from
// Postgres's own catalog, not from any request input, so building the
// SELECT with a template string is safe — there's no user-controlled value
// anywhere in it.
// MySQL/MariaDB version (the first version of this was written for Postgres and listed no tables here).
// Admin only: the file holds every record, including login hashes.
// Tables left out on purpose: `sessions` (live login tokens — useless in a restore and a risk if the file leaks).
const BACKUP_SKIP_TABLES = ['sessions', 'auto_backups', 'auto_backup_parts'];
// kv_store 'backup-status' = { lastAt, tables, rows, by } — written each time the Admin downloads a full backup,
// so the app can show "last backup" and warn when it is overdue. Never blocks a backup if it can't be written.
async function readBackupStatus() {
  try {
    const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'backup-status'`;
    let v = r[0] && r[0].value;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
    return v && v.lastAt ? v : null;
  } catch (e) { return null; }
}
async function writeBackupStatus(status) {
  try {
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('backup-status', ${JSON.stringify(status)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
  } catch (e) { console.error('backup-status write failed:', e.message); }
}
async function backupTableNames() {
  const rows = await sql`
    SELECT TABLE_NAME AS table_name FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
    ORDER BY TABLE_NAME
  `;
  return rows.map(r => String(r.table_name || r.TABLE_NAME)).filter(n => /^[A-Za-z0-9_]+$/.test(n) && !BACKUP_SKIP_TABLES.includes(n));
}
// POST /api/client-error — a screen in someone's browser hit an unexpected error. Recorded in the same
// "Server problems" list (route "BROWSER ..."), with the same throttled Admin alert. Signed-in users only
// (the whole /api is behind login), and capped per user so a looping page cannot flood the log.
const clientErrHits = new Map();
app.post('/api/client-error', (req, res) => {
  if (!req.authUser) return res.status(401).json({ error: 'Sign in first.' });
  const key = String(req.authUser.id || req.authUser.name || 'x');
  const t = Date.now();
  const hits = (clientErrHits.get(key) || []).filter(x => t - x < 3600000);
  if (hits.length >= 20) return res.status(204).end();
  hits.push(t); clientErrHits.set(key, hits);
  if (clientErrHits.size > 500) for (const [k, v] of clientErrHits) if (!v.length || t - v[v.length - 1] > 3600000) clientErrHits.delete(k);
  const b = req.body || {};
  const clean = v => String(v == null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 200);
  const where = clean(b.page || '/').split('?')[0];
  const file = clean(b.file).split('/').pop();
  const msg = (req.authUser.role || 'user') + ' screen error: ' + clean(b.message) + (file ? ' (' + file + (b.line ? ':' + Number(b.line) : '') + ')' : '');
  recordServerProblem({ method: 'BROWSER', path: where }, 500, msg).catch(() => {});
  return res.status(204).end();
});
app.get('/api/error-log', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can see server problems.' });
  return res.status(200).json({ errors: await loadServerErrors() });
});
app.delete('/api/error-log', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can clear server problems.' });
  serverErrors = [];
  try { await sql`DELETE FROM kv_store WHERE \`key\` = 'error-log'`; } catch (e) { /* ignore */ }
  return res.status(200).json({ ok: true });
});
app.get('/api/backup/status', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can see the backup status.' });
  return res.status(200).json({ lastBackup: await readBackupStatus() });
});
app.get('/api/backup/summary', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can use the backup.' });
  try {
    const names = await backupTableNames();
    const tables = [];
    for (const name of names) {
      const c = await sql.query(`SELECT COUNT(*) AS c FROM \`${name}\``);
      tables.push({ name, rows: Number(c[0] && c[0].c) || 0 });
    }
    return res.status(200).json({ tables, totalTables: tables.length, totalRows: tables.reduce((n, t) => n + t.rows, 0), skipped: BACKUP_SKIP_TABLES, lastBackup: await readBackupStatus() });
  } catch (err) {
    console.error('backup summary error:', err);
    return res.status(500).json({ error: 'Could not read the database summary.' });
  }
});
app.get('/api/backup', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can download the full backup.' });
  try {
    auditNote(req.authUser.name, req.authUser.role, 'BACKUP_DOWNLOAD', 'backup', null, 'full backup downloaded', clientIp(req));
    const names = await backupTableNames();
    const backup = { generatedAt: new Date().toISOString(), format: 'erp-full-backup-v2', serverTzOffsetMin: new Date().getTimezoneOffset(), skippedTables: BACKUP_SKIP_TABLES, counts: {}, totalRows: 0, tables: {} };
    const mismatches = [];
    for (const name of names) {
      const before = Number((await sql.query(`SELECT COUNT(*) AS c FROM \`${name}\``))[0].c) || 0;
      const rows = await sql.query(`SELECT * FROM \`${name}\``);
      backup.tables[name] = rows;
      backup.counts[name] = rows.length;
      backup.totalRows += rows.length;
      // A row saved by someone else while the dump runs can make the two numbers differ by a few; anything bigger is a problem.
      if (Math.abs(rows.length - before) > 0) mismatches.push({ table: name, counted: before, exported: rows.length });
    }
    backup.complete = true;
    backup.totalTables = names.length;
    if (mismatches.length) backup.notes = { changedWhileExporting: mismatches };
    // Name the download after this school.
    let schoolSlug = 'school';
    try {
      const infoRows = await sql`SELECT data FROM school_info WHERE id = 1`;
      let data = infoRows[0] && infoRows[0].data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = {}; } }
      const slug = String((data && data.name) || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (slug) schoolSlug = slug;
    } catch (e) { /* fall back to 'school' */ }
    const filename = `${schoolSlug}-erp-backup-${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Backup-Tables', String(names.length));
    res.setHeader('X-Backup-Rows', String(backup.totalRows));
    await writeBackupStatus({ lastAt: backup.generatedAt, tables: names.length, rows: backup.totalRows, by: String((req.authUser && (req.authUser.name || req.authUser.username)) || 'Admin') });
    return res.status(200).json(backup);
  } catch (err) {
    console.error('backup error:', err);
    return res.status(500).json({ error: 'Could not generate backup.' });
  }
});

// ---------- Security-policy reports (report-only mode) ----------
// Browsers send a small report when a page does something the stricter policy (CSP_REPORT_ONLY) would block. Nothing is blocked.
// Kept as a short list of DISTINCT problems with a count, saved to kv 'csp-reports'; the Admin reads it at /api/csp-reports.
// Addresses are cut to origin + path (no query string), so no token or personal detail is stored.
let cspReports = null, cspSaveTimer = null, cspMinute = { n: 0, since: Date.now() };
const cspClip = v => String(v == null ? '' : v).slice(0, 200);
const cspAddr = v => { const t = cspClip(v); if (!/^https?:\/\//i.test(t)) return t; try { const u = new URL(t); return u.origin + u.pathname; } catch (e) { return t.split('?')[0]; } };
async function cspLoad() { if (!cspReports) { const v = await kvRead('csp-reports'); cspReports = Array.isArray(v) ? v : []; } return cspReports; }
app.post('/api/csp-report', async (req, res) => {
  try {
    if (!req.authUser) return res.status(204).end();
    if (Date.now() - cspMinute.since > 60000) cspMinute = { n: 0, since: Date.now() };
    if (++cspMinute.n > 300) return res.status(204).end();   // a page stuck in a loop cannot flood the server
    const r = (req.body && (req.body['csp-report'] || req.body)) || {};
    const directive = cspClip(r['violated-directive'] || r['effective-directive'] || '').split(' ')[0];
    if (!directive) return res.status(204).end();
    const blocked = cspAddr(r['blocked-uri'] || r['blockedURL'] || ''), page = cspAddr(r['document-uri'] || r['documentURL'] || '');
    const list = await cspLoad(), sig = directive + '|' + blocked;
    const hit = list.find(x => x.sig === sig);
    if (hit) { hit.count = (hit.count || 1) + 1; hit.last = new Date().toISOString(); }
    else if (list.length < 100) list.unshift({ sig, directive, blocked, page, source: cspAddr(r['source-file'] || ''), count: 1, first: new Date().toISOString(), last: new Date().toISOString() });
    if (!cspSaveTimer) cspSaveTimer = setTimeout(async () => { cspSaveTimer = null; try { await kvWrite('csp-reports', cspReports); } catch (e) { /* best effort */ } }, 30000);
    return res.status(204).end();
  } catch (err) { return res.status(204).end(); }
});
app.get('/api/csp-reports', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can see this.' });
  return res.status(200).json({ mode: 'report-only', policy: CSP_REPORT_ONLY, reports: await cspLoad() });
});

// ---------- Full data export (Admin only): a ZIP of plain CSV files, one per table, that opens in Excel ----------
// Not a restorable backup (that is /api/backup). Never includes passwords, login secrets, gateway/mail keys, photos or sessions. Rules: data-export-rules.js.
let dataExportBusyUntil = 0;
function dataExportGuard(req, res) {
  if (!req.authUser || req.authUser.role !== 'Admin') { res.status(403).json({ error: 'Only the Admin can export the school data.' }); return false; }
  if (req.authUser.impersonatedBy) { res.status(403).json({ error: 'Viewing as someone else is read-only. Sign in as the Admin to export.' }); return false; }
  return true;
}
app.get('/api/data-export/summary', async (req, res) => {
  try {
    if (!dataExportGuard(req, res)) return;
    const names = (await backupTableNames()).filter(dataExport.wantTable);
    const tables = [];
    for (const name of names) { const c = await sql.query(`SELECT COUNT(*) AS c FROM \`${name}\``); tables.push({ name, rows: Number(c[0] && c[0].c) || 0 }); }
    const kvKeys = (await sql`SELECT \`key\` AS k FROM kv_store`).map(r => String(r.k)).filter(k => !dataExport.isSecretKey(k));
    return res.status(200).json({ tables, totalRows: tables.reduce((n, t) => n + t.rows, 0), settingsCount: kvKeys.length });
  } catch (err) { console.error('data-export summary error:', err); return res.status(500).json({ error: 'Could not read the database summary.' }); }
});
app.get('/api/data-export/download', async (req, res) => {
  try {
    if (!dataExportGuard(req, res)) return;
    if (Date.now() < dataExportBusyUntil) return res.status(429).json({ error: 'An export was just started. Please wait a minute and try again.' });
    dataExportBusyUntil = Date.now() + 60 * 1000;
    auditNote(req.authUser.name, req.authUser.role, 'DATA_EXPORT', 'data-export', null, 'school data exported as CSV files', clientIp(req));
    const names = (await backupTableNames()).filter(dataExport.wantTable);
    const entries = []; let rowTotal = 0;
    for (const name of names) {
      const cols = (await sql.query(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = $1 ORDER BY ORDINAL_POSITION`, [name])).map(r => String(r.c || r.COLUMN_NAME)).filter(c => !dataExport.isSecretColumn(c));
      if (!cols.length) continue;
      const list = cols.map(c => '`' + c.replace(/`/g, '') + '`').join(', ');
      let n = 0, text = '';
      if (cols.includes('extra')) {
        // students / staff: the details are one JSON column; read the whole table (it is small) and spread them into real columns
        const all = await sql.query(`SELECT ${list} FROM \`${name}\` LIMIT 50000`);
        const flat = dataExport.flattenExtra(all, cols);
        text = dataExport.csvLine(flat.columns); for (const r of flat.rows) text += dataExport.csvLine(flat.columns.map(c => r[c])); n = all.length;
      } else {
        text = dataExport.csvLine(cols);
        for (let off = 0; ; off += 2000) {
          const rows = await sql.query(`SELECT ${list} FROM \`${name}\` LIMIT 2000 OFFSET ${off}`);
          for (const r of rows) text += dataExport.csvLine(cols.map(c => r[c]));
          n += rows.length; if (rows.length < 2000) break;
        }
      }
      rowTotal += n;
      entries.push({ name: name + '.csv', data: dataExport.BOM + text });
    }
    const kv = await sql`SELECT \`key\` AS k, value FROM kv_store`;
    let kvCount = 0;
    for (const r of kv) {
      const key = String(r.k); if (dataExport.isSecretKey(key)) continue;
      let v = r.value; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { /* keep text */ } }
      const f = dataExport.kvFile(key, v); kvCount++;
      entries.push({ name: f.name, data: f.name.endsWith('.csv') ? dataExport.BOM + f.text : f.text });
    }
    let school = 'School';
    try { const i = await sql`SELECT data FROM school_info WHERE id = 1`; let d = i[0] && i[0].data; if (typeof d === 'string') d = JSON.parse(d); if (d && d.name) school = String(d.name); } catch (e) { /* keep default */ }
    const slug = school.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'school';
    entries.unshift({ name: 'README.txt', data: dataExport.readme({ school, when: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', tables: entries.length, kvCount, rows: rowTotal }) });
    const zip = dataExport.zipBuild(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-data-export-${new Date().toISOString().slice(0, 10)}.zip"`);
    res.setHeader('X-Export-Tables', String(entries.length - 1 - kvCount));
    res.setHeader('X-Export-Rows', String(rowTotal));
    return res.status(200).send(zip);
  } catch (err) { dataExportBusyUntil = 0; console.error('data-export error:', err); return res.status(500).json({ error: 'Could not prepare the export.' }); }
});

// ---------- Bulk student/parent logins + printable login slips (Admin only) ----------
// POST /api/student-logins/bulk  { className, section ('' = every section), password, forceChange, preview }
//   Creates a Parent login for every active student of that class who has none yet. Username = the student's name
//   (letters/digits only, a number is added if taken). preview:true only counts. The starting password is kept in users.initial_pw
//   until the parent sets their own, so the slips can be printed again; it is erased at that moment.
// GET /api/student-logins/slips?className=&section=  -> logins still on their starting password (what the slips need).
function slugName(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'student'; }
app.post('/api/student-logins/bulk', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can create logins in bulk.' });
    const b = req.body || {};
    const className = String(b.className || '').trim(), section = String(b.section || '').trim();
    if (!className) return res.status(400).json({ error: 'Choose a class first.' });
    const password = String(b.password || '');
    const problem = passwordProblem(password, 'Parent'); if (problem) return res.status(400).json({ error: problem });
    const kids = section
      ? await sql`SELECT id, first_name, last_name, class_name, section, admission_no FROM students WHERE class_name = ${className} AND section = ${section} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL ORDER BY first_name, last_name`
      : await sql`SELECT id, first_name, last_name, class_name, section, admission_no FROM students WHERE class_name = ${className} AND (status IS NULL OR LOWER(status) = 'active') AND deleted_at IS NULL ORDER BY section, first_name, last_name`;
    const haveRows = await sql`SELECT linked_student_id, sibling_ids FROM users WHERE role IN ('Student', 'Parent') AND deleted_at IS NULL AND ((linked_student_id IS NOT NULL AND linked_student_id <> '') OR (sibling_ids IS NOT NULL AND sibling_ids <> ''))`;
    const have = new Set(); haveRows.forEach(r => { if (r.linked_student_id) have.add(r.linked_student_id); parseSibs(r.sibling_ids).forEach(x => have.add(x)); });
    const todo = kids.filter(k => !have.has(k.id));
    if (b.preview) return res.status(200).json({ students: kids.length, needLogin: todo.length, alreadyHave: kids.length - todo.length });
    if (!todo.length) return res.status(200).json({ created: [], students: kids.length, alreadyHave: kids.length });
    const taken = new Set((await sql`SELECT username FROM users`).map(r => String(r.username || '').toLowerCase()));
    const hash = await bcrypt.hash(password, 10);
    const force = b.forceChange === false ? 0 : 1;
    const created = [];
    for (const k of todo) {
      const full = ((k.first_name || '') + ' ' + (k.last_name || '')).trim(); // usernames keep first+last (display order is surname first)
      const base = slugName(full); let cand = base, n = 1;
      while (taken.has(cand)) { n++; cand = base + n; }
      taken.add(cand);
      const id = 'u_' + crypto.randomBytes(8).toString('hex');
      await sql`INSERT INTO users (id, name, username, password, role, linked_student_id, recovery_code, must_change_password, initial_pw)
        VALUES (${id}, ${full}, ${cand}, ${hash}, 'Parent', ${k.id}, ${crypto.randomBytes(6).toString('hex').toUpperCase()}, ${force}, ${password})`;
      created.push({ studentId: k.id, name: full, className: k.class_name, section: k.section, admissionNo: k.admission_no || '', username: cand });
    }
    auditNote(req.authUser.name, req.authUser.role, 'BULK_LOGINS', 'users', null, `created ${created.length} parent login(s) for ${className}${section ? ' ' + section : ''}`, clientIp(req));
    return res.status(200).json({ created, students: kids.length, alreadyHave: kids.length - todo.length });
  } catch (err) { console.error('bulk student logins error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/student-logins/slips', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can print login slips.' });
    const className = String(req.query.className || '').trim(), section = String(req.query.section || '').trim();
    const rows = await sql`SELECT u.username, u.initial_pw, s.id, s.first_name, s.last_name, s.class_name, s.section, s.admission_no
      FROM users u JOIN students s ON s.id = u.linked_student_id
      WHERE u.deleted_at IS NULL AND u.initial_pw IS NOT NULL AND u.initial_pw <> '' AND s.deleted_at IS NULL AND (s.status IS NULL OR LOWER(s.status) = 'active')
      ORDER BY s.class_name, s.section, s.first_name, s.last_name`;
    const list = rows.filter(r => (!className || r.class_name === className) && (!section || r.section === section))
      .map(r => ({ studentId: r.id, name: ((r.last_name || '') + ' ' + (r.first_name || '')).trim(), className: r.class_name, section: r.section, admissionNo: r.admission_no || '', username: r.username, password: r.initial_pw }));
    return res.status(200).json({ slips: list });
  } catch (err) { console.error('login slips error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// GET /api/student-logins/push-status?className=&section=  -> which parent/student logins have at least one phone with notifications on.
app.get('/api/student-logins/push-status', async (req, res) => {
  try {
    if (!req.authUser || !['Admin', 'Principal'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only an Admin or Principal can view this.' });
    const className = String(req.query.className || '').trim(), section = String(req.query.section || '').trim();
    const rows = await sql`SELECT u.id AS uid, u.username, s.id, s.first_name, s.last_name, s.class_name, s.section, s.admission_no,
        (SELECT COUNT(*) FROM push_subscriptions p WHERE p.user_id = u.id) AS devices
      FROM users u JOIN students s ON s.id = u.linked_student_id
      WHERE u.deleted_at IS NULL AND u.role IN ('Student', 'Parent') AND s.deleted_at IS NULL AND (s.status IS NULL OR LOWER(s.status) = 'active')
      ORDER BY s.class_name, s.section, s.first_name, s.last_name`;
    const list = rows.filter(r => (!className || r.class_name === className) && (!section || r.section === section))
      .map(r => ({ studentId: r.id, name: ((r.last_name || '') + ' ' + (r.first_name || '')).trim(), className: r.class_name, section: r.section, admissionNo: r.admission_no || '', username: r.username, on: Number(r.devices) > 0 }));
    return res.status(200).json({ pushConfigured: webPushConfigured(), total: list.length, on: list.filter(x => x.on).length, students: list });
  } catch (err) { console.error('push status error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// POST /api/app-installed  (Parent/Student, signed in) -> remembers that this family has the app on a phone's home screen.
app.post('/api/app-installed', async (req, res) => {
  try {
    if (!req.authUser || !['Parent', 'Student'].includes(req.authUser.role) || req.authUser.impersonatedBy) return res.status(200).json({ ok: true });
    await sql`UPDATE users SET installed_at = COALESCE(installed_at, now()) WHERE id = ${req.authUser.id}`;
    return res.status(200).json({ ok: true });
  } catch (err) { return res.status(200).json({ ok: true }); }
});
// GET /api/student-logins/adoption?className=&section=  -> for every active student: login given? signed in? installed? notifications? last seen.
app.get('/api/student-logins/adoption', async (req, res) => {
  try {
    if (!req.authUser || !['Admin', 'Principal'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only an Admin or Principal can view this.' });
    const className = String(req.query.className || '').trim(), section = String(req.query.section || '').trim();
    const kids = await sql`SELECT id, first_name, last_name, class_name, section, admission_no FROM students
      WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active') ORDER BY class_name, section, first_name, last_name`;
    const us = await sql`SELECT u.id, u.username, u.linked_student_id AS sid, u.created_at, u.first_login_at, u.last_login_at, u.last_seen_at, u.installed_at,
        (u.initial_pw IS NULL OR u.initial_pw = '') AS own_pw,
        (SELECT COUNT(*) FROM push_subscriptions p WHERE p.user_id = u.id) AS devices
      FROM users u WHERE u.deleted_at IS NULL AND u.role IN ('Student', 'Parent') AND u.linked_student_id IS NOT NULL AND u.linked_student_id <> ''`;
    const bySid = new Map(); us.forEach(u => { const cur = bySid.get(u.sid); if (!cur || (u.last_seen_at && (!cur.last_seen_at || u.last_seen_at > cur.last_seen_at))) bySid.set(u.sid, u); });
    (await sql`SELECT id, sibling_ids FROM users WHERE sibling_ids IS NOT NULL AND sibling_ids <> '' AND deleted_at IS NULL`).forEach(f => { const u = us.find(x => x.id === f.id); if (u) parseSibs(f.sibling_ids).forEach(sid => { if (!bySid.has(sid)) bySid.set(sid, u); }); });
    const iso = d => d ? new Date(d).toISOString() : '';
    const list = kids.filter(k => (!className || k.class_name === className) && (!section || k.section === section)).map(k => {
      const u = bySid.get(k.id);
      const name = ((k.last_name || '') + ' ' + (k.first_name || '')).trim();
      if (!u) return { studentId: k.id, name, className: k.class_name, section: k.section, admissionNo: k.admission_no || '', hasLogin: false, signedIn: false, ownPassword: false, installed: false, notifications: false, firstLogin: '', lastSeen: '', username: '' };
      const own = !!Number(u.own_pw);
      return { studentId: k.id, name, className: k.class_name, section: k.section, admissionNo: k.admission_no || '', username: u.username, hasLogin: true,
        signedIn: !!u.first_login_at || own, signedInKnown: !!u.first_login_at, ownPassword: own, installed: !!u.installed_at, notifications: Number(u.devices) > 0,
        firstLogin: iso(u.first_login_at), lastSeen: iso(u.last_seen_at || u.last_login_at), created: iso(u.created_at) };
    });
    return res.status(200).json({ total: list.length, students: list, trackingSince: iso((await sql`SELECT MIN(first_login_at) AS m FROM users`)[0].m) });
  } catch (err) { console.error('adoption error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});


// ---------- Sibling families (one login, several children) ----------
// POST /api/my-children/switch {studentId}  (the parent) -> the app now shows that child.
app.post('/api/my-children/switch', async (req, res) => {
  try {
    if (!req.authUser || req.authUser.role !== 'Parent' || req.authUser.impersonatedBy) return res.status(403).json({ error: 'Not available for this account.' });
    if (!(await siblingsEnabled())) return res.status(403).json({ error: 'Switching children is turned off for this school.' });
    const sid = String((req.body || {}).studentId || '');
    const u = (await sql`SELECT id, sibling_ids FROM users WHERE id = ${req.authUser.id} AND deleted_at IS NULL`)[0];
    if (!u || !parseSibs(u.sibling_ids).includes(sid)) return res.status(403).json({ error: 'That child is not linked to this login.' });
    const st = await sql`SELECT id FROM students WHERE id = ${sid} AND deleted_at IS NULL`;
    if (!st.length) return res.status(404).json({ error: 'That student record is no longer available.' });
    await sql`UPDATE users SET linked_student_id = ${sid} WHERE id = ${req.authUser.id}`;
    return res.status(200).json({ ok: true });
  } catch (err) { console.error('switch child error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
function sibAdminOnly(req, res) { if (!req.authUser || req.authUser.role !== 'Admin') { res.status(403).json({ error: 'Only the Admin can link siblings.' }); return false; } return true; }
// GET/PUT /api/student-logins/sibling-setting  -> the school-wide on/off switch for the sibling feature (default ON).
app.get('/api/student-logins/sibling-setting', async (req, res) => {
  try { if (!sibAdminOnly(req, res)) return; sibEnabledCache.at = 0; return res.status(200).json({ enabled: await siblingsEnabled() }); }
  catch (err) { return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.put('/api/student-logins/sibling-setting', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    const on = !!(req.body && req.body.enabled);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('sibling-links-enabled', ${JSON.stringify({ enabled: on })}) ON DUPLICATE KEY UPDATE value = VALUES(value)`;
    sibEnabledCache = { v: on, at: Date.now() };
    auditNote(req.authUser.name, req.authUser.role, 'SIBLING_SETTING', 'settings', null, on ? 'turned the sibling login feature ON' : 'turned the sibling login feature OFF', clientIp(req));
    return res.status(200).json({ ok: true, enabled: on });
  } catch (err) { console.error('sibling setting error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// GET /api/student-logins/sibling-suggestions -> groups of 2+ active students who share a father's phone number and are not yet one family.
app.get('/api/student-logins/sibling-suggestions', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    const kids = await sql`SELECT id, first_name, last_name, class_name, section, admission_no,
        JSON_UNQUOTE(JSON_EXTRACT(extra, '$.fatherPhone')) AS fphone, JSON_UNQUOTE(JSON_EXTRACT(extra, '$.fatherName')) AS fname
      FROM students WHERE deleted_at IS NULL AND (status IS NULL OR LOWER(status) = 'active')`;
    const us = await sql`SELECT id, username, role, linked_student_id AS sid, sibling_ids FROM users WHERE deleted_at IS NULL AND role IN ('Parent', 'Student')`;
    const famOf = new Map(); us.forEach(u => { if (u.sibling_ids) parseSibs(u.sibling_ids).forEach(x => famOf.set(x, u.id)); });
    const loginOf = new Map(); us.forEach(u => { if (u.sid && !loginOf.has(u.sid)) loginOf.set(u.sid, u); });
    const groups = new Map();
    for (const k of kids) {
      const ph = String(k.fphone || '').replace(/\D/g, '').slice(-10); if (ph.length < 10) continue;
      if (!groups.has(ph)) groups.set(ph, []); groups.get(ph).push(k);
    }
    const out = [];
    for (const [ph, g] of groups) {
      if (g.length < 2) continue;
      const fams = new Set(g.map(k => famOf.get(k.id) || ('s' + k.id)));
      if (fams.size === 1) continue;   // already one family
      out.push({ phone: ph.slice(0, 2) + 'xxxxx' + ph.slice(-3), father: g[0].fname || '', students: g.map(k => { const l = loginOf.get(k.id); return { studentId: k.id, name: ((k.last_name || '') + ' ' + (k.first_name || '')).trim(), className: k.class_name, section: k.section, admissionNo: k.admission_no || '', hasLogin: !!l, loginRole: l ? l.role : '', username: l ? l.username : '', linked: famOf.has(k.id) }; }) });
    }
    out.sort((a, b) => String(a.students[0].className).localeCompare(String(b.students[0].className)));
    return res.status(200).json({ groups: out.slice(0, 300) });
  } catch (err) { console.error('sibling suggestions error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// POST /api/student-logins/link-siblings {studentIds:[..], keepStudentId?, disableExtraLogins}
app.post('/api/student-logins/link-siblings', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    if (!(await siblingsEnabled())) return res.status(403).json({ error: 'The sibling feature is turned off. Turn it on first.' });
    const b = req.body || {};
    const ids = Array.from(new Set((Array.isArray(b.studentIds) ? b.studentIds : []).map(String).filter(Boolean)));
    if (ids.length < 2) return res.status(400).json({ error: 'Choose at least two children.' });
    const ph = ids.map((_, i) => `$${i + 1}`).join(', ');
    const kids = await sql.query(`SELECT id FROM students WHERE id IN (${ph}) AND deleted_at IS NULL`, ids);
    if (kids.length !== ids.length) return res.status(400).json({ error: 'One of those students could not be found.' });
    const logins = await sql.query(`SELECT id, username, role, linked_student_id AS sid, sibling_ids FROM users WHERE deleted_at IS NULL AND role = 'Parent' AND linked_student_id IN (${ph})`, ids);
    // every login that already covers one of these children (a family login covers all its children)
    const covering = (await sql`SELECT id, username, role, linked_student_id AS sid, sibling_ids FROM users WHERE deleted_at IS NULL AND role = 'Parent' AND sibling_ids IS NOT NULL AND sibling_ids <> ''`).filter(f => parseSibs(f.sibling_ids).some(x => ids.includes(x)));
    const pool = new Map(); logins.concat(covering).forEach(l => pool.set(l.id, l));
    const keepStudent = ids.includes(String(b.keepStudentId || '')) ? String(b.keepStudentId) : ids[0];
    let createdLogin = null;
    if (!pool.size) {
      // None of these children has a login yet: make one family login for the kept child (starting password kept so a slip can be printed).
      const k = (await sql`SELECT id, first_name, last_name, class_name, section, admission_no FROM students WHERE id = ${keepStudent}`)[0];
      const full = ((k.first_name || '') + ' ' + (k.last_name || '')).trim();
      const taken = new Set((await sql`SELECT username FROM users`).map(r => String(r.username || '').toLowerCase()));
      const base = slugName(full); let cand = base, n = 1;
      while (taken.has(cand)) { n++; cand = base + n; }
      const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
      let pw = ''; for (const byte of crypto.randomBytes(8)) pw += alphabet[byte % alphabet.length];
      const uid = 'u_' + crypto.randomBytes(8).toString('hex');
      const hash = await bcrypt.hash(pw, 10);
      await sql`INSERT INTO users (id, name, username, password, role, linked_student_id, recovery_code, must_change_password, initial_pw)
        VALUES (${uid}, ${full}, ${cand}, ${hash}, 'Parent', ${keepStudent}, ${crypto.randomBytes(6).toString('hex').toUpperCase()}, 1, ${pw})`;
      const row = { id: uid, username: cand, role: 'Parent', sid: keepStudent, sibling_ids: '' };
      pool.set(uid, row);
      createdLogin = { username: cand, password: pw, studentName: full, className: k.class_name, section: k.section };
    }
    let keep = Array.from(pool.values()).find(l => l.sid === keepStudent) || Array.from(pool.values())[0];
    const all = new Set(ids); pool.forEach(l => { parseSibs(l.sibling_ids).forEach(x => all.add(x)); if (l.sid) all.add(l.sid); });
    const list = Array.from(all);
    const disable = b.disableExtraLogins !== false;
    let disabled = 0;
    for (const l of pool.values()) {
      if (l.id === keep.id) continue;
      if (disable) { await sql`UPDATE users SET deleted_at = now(), deleted_by = ${'sibling-link:' + keep.id}, deleted_by_name = 'Linked as a sibling' WHERE id = ${l.id}`; disabled++; }
    }
    await sql`UPDATE users SET sibling_ids = ${JSON.stringify(list)} WHERE id = ${keep.id}`;
    if (disable) for (const l of pool.values()) { if (l.id !== keep.id) await sql`DELETE FROM sessions WHERE user_id = ${l.id}`.catch(() => {}); }
    auditNote(req.authUser.name, req.authUser.role, 'LINK_SIBLINGS', 'users', keep.id, `linked ${list.length} children to login ${keep.username}` + (disabled ? `; switched off ${disabled} extra login(s)` : ''), clientIp(req));
    return res.status(200).json({ ok: true, keepUsername: keep.username, children: list.length, disabled, createdLogin });
  } catch (err) { console.error('link siblings error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// GET /api/student-logins/family-check?userId=  (Admin) -> a plain checklist of everything a family login needs, so a
// problem can be found WITHOUT the parent's password. Read-only.
app.get('/api/student-logins/family-check', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    const uid = String(req.query.userId || '');
    const u = (await sql`SELECT id, username, role, linked_student_id AS sid, sibling_ids, deleted_at, must_change_password FROM users WHERE id = ${uid}`)[0];
    if (!u) return res.status(404).json({ error: 'Login not found.' });
    const checks = []; const add = (ok, label, fix) => checks.push({ ok: !!ok, label, fix: ok ? '' : (fix || '') });
    add(!u.deleted_at, 'The login is active (not switched off)', 'Unlink and link again so this login is the kept one.');
    add(u.role === 'Parent', 'The login type is Parent', 'The child switcher works only on Parent logins.');
    const on = await siblingsEnabled();
    add(on, 'The sibling feature is ON', 'Turn the sibling feature on.');
    const ids = parseSibs(u.sibling_ids);
    add(ids.length >= 2, 'The login covers ' + ids.length + ' children', 'Link the children again.');
    add(!u.sid || ids.includes(u.sid), 'The child currently open is one of the linked children', 'Link the children again (this resets the open child).');
    const ph = ids.length ? ids.map((_, i) => `$${i + 1}`).join(', ') : "''";
    const kids = ids.length ? await sql.query(`SELECT id, first_name, last_name, class_name, section, status, deleted_at FROM students WHERE id IN (${ph})`, ids) : [];
    const children = [];
    for (const id of ids) {
      const k = kids.find(x => x.id === id);
      const name = k ? ((k.last_name || '') + ' ' + (k.first_name || '')).trim() : id;
      add(k && !k.deleted_at, name + ': the student record exists', 'Restore the student or unlink this child.');
      if (!k || k.deleted_at) continue;
      add(!k.status || String(k.status).toLowerCase() === 'active', name + ': the student is Active (status: ' + (k.status || 'Active') + ')', 'Make the student Active, or unlink.');
      add(!!k.class_name && !!k.section, name + ': has a class and section (' + (k.class_name || '?') + ' ' + (k.section || '?') + ')', 'Set the class and section on the student.');
      const pc = (await sql`SELECT COUNT(*) AS n FROM payments WHERE student_id = ${id}`)[0];
      children.push({ id, name, className: k.class_name, section: k.section, payments: Number(pc.n) || 0, current: id === u.sid });
    }
    const dup = (await sql`SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL AND role = 'Parent' AND id <> ${uid} AND linked_student_id IN (${ids.length ? ids : ['']})`)[0];
    add(!Number(dup.n), 'No other active login points at these children (' + Number(dup.n) + ' found)', 'Another login still points at one of these children; unlink and link again with "switch off the extra login" ticked.');
    return res.status(200).json({ ok: checks.every(c => c.ok), username: u.username, checks, children });
  } catch (err) { console.error('family check error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// GET /api/student-logins/families -> the linked families (one login, 2+ children)
app.get('/api/student-logins/families', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    const rows = await sql`SELECT id, username, linked_student_id AS sid, sibling_ids FROM users WHERE deleted_at IS NULL AND role = 'Parent' AND sibling_ids IS NOT NULL AND sibling_ids <> ''`;
    const fams = [];
    for (const r of rows) { const kids = await childrenOfUser(r); if (kids.length >= 1) fams.push({ userId: r.id, username: r.username, currentChild: r.sid, children: kids }); }
    return res.status(200).json({ families: fams });
  } catch (err) { console.error('families error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
// POST /api/student-logins/unlink-sibling {userId, studentId, restoreLogin} -> take one child out of a family; the login that was switched off for them comes back.
app.post('/api/student-logins/unlink-sibling', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    const { userId, studentId } = req.body || {};
    const u = (await sql`SELECT id, linked_student_id AS sid, sibling_ids FROM users WHERE id = ${String(userId || '')} AND deleted_at IS NULL`)[0];
    if (!u) return res.status(404).json({ error: 'Login not found.' });
    const list = parseSibs(u.sibling_ids); const sid = String(studentId || '');
    if (!list.includes(sid)) return res.status(400).json({ error: 'That child is not in this family.' });
    const rest = list.filter(x => x !== sid);
    await sql`UPDATE users SET sibling_ids = ${rest.length >= 2 ? JSON.stringify(rest) : null} WHERE id = ${u.id}`;
    if (u.sid === sid && rest.length) await sql`UPDATE users SET linked_student_id = ${rest[0]} WHERE id = ${u.id}`;
    // bring back the login that was switched off for this child (if any)
    const back = await sql`SELECT id FROM users WHERE linked_student_id = ${sid} AND deleted_by = ${'sibling-link:' + u.id} AND deleted_at IS NOT NULL`;
    for (const r of back) await sql`UPDATE users SET deleted_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = ${r.id}`;
    auditNote(req.authUser.name, req.authUser.role, 'UNLINK_SIBLING', 'users', u.id, `removed a child from a family login` + (back.length ? '; restored their own login' : ''), clientIp(req));
    return res.status(200).json({ ok: true, restored: back.length });
  } catch (err) { console.error('unlink sibling error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Login Health: find and repair login problems in one place (Admin) ----------
// GET  /api/student-logins/health  -> every problem found, grouped, each with the exact fix it offers. Read-only.
// POST /api/student-logins/repair  {action, ...}  -> one safe, audited repair at a time.
const HEALTH_CAP = 200;
async function healthScan() {
  const kids = await sql`SELECT id, first_name, last_name, class_name, section, admission_no, status, deleted_at FROM students`;
  const kById = new Map(kids.map(k => [k.id, k]));
  const isActive = k => k && !k.deleted_at && (!k.status || String(k.status).toLowerCase() === 'active');
  const kName = k => k ? ((k.last_name || '') + ' ' + (k.first_name || '')).trim() : '(missing student)';
  const kCls = k => k ? ((k.class_name || '') + (k.section ? ' ' + k.section : '')) : '';
  const users = await sql`SELECT id, name, username, role, linked_student_id AS sid, sibling_ids, deleted_at, deleted_by, must_change_password AS mcp, initial_pw, first_login_at, last_login_at, created_at FROM users WHERE role IN ('Parent', 'Student')`;
  const live = users.filter(u => !u.deleted_at);
  const cover = new Map(); // studentId -> [active logins covering it]
  const addCover = (sid, u) => { if (!sid) return; if (!cover.has(sid)) cover.set(sid, []); if (!cover.get(sid).some(x => x.id === u.id)) cover.get(sid).push(u); };
  live.forEach(u => { addCover(u.sid, u); if (u.role === 'Parent') parseSibs(u.sibling_ids).forEach(x => addCover(x, u)); });
  const P = {};
  const push = (k, o) => { (P[k] = P[k] || []).push(o); };
  // 1. active students with no working login
  for (const k of kids) {
    if (!isActive(k)) continue;
    if (cover.has(k.id)) continue;
    const old = users.filter(u => u.deleted_at && (u.sid === k.id || parseSibs(u.sibling_ids).includes(k.id)));
    const restorable = old.find(u => !live.some(l => String(l.username || '').toLowerCase() === String(u.username || '').toLowerCase()));
    push('no_login', { studentId: k.id, name: kName(k), cls: kCls(k), adm: k.admission_no || '', restoreUserId: restorable ? restorable.id : '', restoreUsername: restorable ? restorable.username : '', restoreWhy: restorable ? (String(restorable.deleted_by || '').startsWith('sibling-link:') ? 'switched off when linked as a sibling' : 'was deleted') : '' });
  }
  // 2. logins pointing at a student who is gone / inactive
  for (const u of live) {
    const k = kById.get(u.sid);
    const ids = u.role === 'Parent' ? parseSibs(u.sibling_ids) : [];
    if (!u.sid) { push('orphan', { userId: u.id, username: u.username, role: u.role, why: 'Not linked to any student', studentName: '' }); continue; }
    if (!k || k.deleted_at) { push('orphan', { userId: u.id, username: u.username, role: u.role, why: 'Its student record was deleted', studentName: '', canRelink: ids.length > 0 }); continue; }
    if (!isActive(k) && !ids.some(x => isActive(kById.get(x)))) push('orphan', { userId: u.id, username: u.username, role: u.role, why: 'Student is no longer Active (' + (k.status || '?') + ')', studentName: kName(k) });
  }
  // 3. broken family logins
  for (const u of live) {
    if (u.role !== 'Parent' || !u.sibling_ids) continue;
    const ids = parseSibs(u.sibling_ids); if (!ids.length) continue;
    const problems = [];
    const missing = ids.filter(x => !kById.get(x) || kById.get(x).deleted_at);
    if (missing.length) problems.push(missing.length + ' linked child(ren) no longer exist');
    const good = ids.filter(x => !missing.includes(x));
    if (good.length < 2) problems.push('Only ' + good.length + ' child left in the family');
    if (u.sid && !ids.includes(u.sid)) problems.push('The child currently open is not in the family');
    if (!u.sid) problems.push('No child is open');
    if (problems.length) push('family', { userId: u.id, username: u.username, problems, kids: ids.map(x => kName(kById.get(x))).join(', ') });
  }
  // 4. more than one active login for the same child (not counting a family covering a child it owns)
  const seen = new Set();
  for (const [sid, list] of cover) {
    if (list.length < 2) continue;
    const key = list.map(x => x.id).sort().join('|'); if (seen.has(key)) continue; seen.add(key);
    push('duplicate', { studentId: sid, name: kName(kById.get(sid)), cls: kCls(kById.get(sid)), logins: list.map(x => ({ userId: x.id, username: x.username, role: x.role, family: parseSibs(x.sibling_ids).length > 1, signedIn: !!(x.first_login_at || x.last_login_at) })) });
  }
  // 5. same username used twice
  const byName = new Map();
  live.forEach(u => { const k = String(u.username || '').toLowerCase(); if (!k) return; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(u); });
  for (const [name, list] of byName) if (list.length > 1) push('dupname', { username: name, logins: list.map(x => ({ userId: x.id, studentName: kName(kById.get(x.sid)), role: x.role })) });
  // 6. locked out right now
  const lockedSeen = new Set();
  for (const [k, r] of userFailures) { const s = userBlockSeconds(k); if (s) { lockedSeen.add(k); push('locked', { username: k, seconds: s, kind: 'too many wrong passwords' }); } }
  for (const [k, r] of loginAttempts) { const s = checkLoginRateLimit(k); if (s) { const uname = k.split('|').slice(1).join('|'); if (!lockedSeen.has(uname)) { lockedSeen.add(uname); push('locked', { username: uname, seconds: s, kind: 'too many tries from one phone' }); } } }
  // 7. starting password never changed and never signed in for 14+ days (the parent probably lost the slip)
  const cutoff = Date.now() - 14 * 86400000;
  for (const u of live) {
    if (!u.initial_pw || u.first_login_at || u.last_login_at) continue;
    if (!u.created_at || new Date(u.created_at).getTime() > cutoff) continue;
    const k = kById.get(u.sid); if (!isActive(k)) continue;
    push('unused', { userId: u.id, username: u.username, studentName: kName(k), cls: kCls(k), days: Math.floor((Date.now() - new Date(u.created_at).getTime()) / 86400000) });
  }
  const summary = {};
  for (const k of Object.keys(P)) summary[k] = P[k].length;
  const out = {};
  for (const k of Object.keys(P)) out[k] = P[k].slice(0, HEALTH_CAP);
  return { at: new Date().toISOString(), summary, problems: out, total: Object.values(summary).reduce((a, b) => a + b, 0), activeStudents: kids.filter(isActive).length };
}
app.get('/api/student-logins/health', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    res.set('Cache-Control', 'no-store');
    return res.status(200).json(await healthScan());
  } catch (err) { console.error('login health error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
async function createLoginForStudent(studentId) {
  const k = (await sql`SELECT id, first_name, last_name, class_name, section FROM students WHERE id = ${studentId} AND deleted_at IS NULL`)[0];
  if (!k) return null;
  const full = ((k.first_name || '') + ' ' + (k.last_name || '')).trim();
  const taken = new Set((await sql`SELECT username FROM users`).map(r => String(r.username || '').toLowerCase()));
  const base = slugName(full); let cand = base, n = 1;
  while (taken.has(cand)) { n++; cand = base + n; }
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let pw = ''; for (const byte of crypto.randomBytes(8)) pw += alphabet[byte % alphabet.length];
  const uid = 'u_' + crypto.randomBytes(8).toString('hex');
  const hash = await bcrypt.hash(pw, 10);
  await sql`INSERT INTO users (id, name, username, password, role, linked_student_id, recovery_code, must_change_password, initial_pw)
    VALUES (${uid}, ${full}, ${cand}, ${hash}, 'Parent', ${studentId}, ${crypto.randomBytes(6).toString('hex').toUpperCase()}, 1, ${pw})`;
  return { userId: uid, username: cand, password: pw, studentName: full, className: k.class_name, section: k.section };
}
app.post('/api/student-logins/repair', async (req, res) => {
  try {
    if (!sibAdminOnly(req, res)) return;
    const b = req.body || {}; const action = String(b.action || '');
    const note = d => auditNote(req.authUser.name, req.authUser.role, 'LOGIN_REPAIR', 'users', String(b.userId || b.studentId || b.username || ''), action + ': ' + d, clientIp(req));
    const getUser = async () => (await sql`SELECT * FROM users WHERE id = ${String(b.userId || '')} AND role IN ('Parent','Student')`)[0];
    if (action === 'create') {
      const sid = String(b.studentId || '');
      const exists = await sql`SELECT id FROM users WHERE deleted_at IS NULL AND role IN ('Parent','Student') AND linked_student_id = ${sid}`;
      if (exists.length) return res.status(409).json({ error: 'This child already has a login. Refresh the list.' });
      const c = await createLoginForStudent(sid);
      if (!c) return res.status(404).json({ error: 'Student not found.' });
      note('created ' + c.username); return res.status(200).json({ ok: true, created: c, message: 'Login created.' });
    }
    if (action === 'unlock') {
      const name = String(b.username || '').toLowerCase(); if (!name) return res.status(400).json({ error: 'Which login?' });
      userFailures.delete(name);
      for (const k of Array.from(loginAttempts.keys())) if (k.split('|').slice(1).join('|') === name) loginAttempts.delete(k);
      note('unlocked ' + name); return res.status(200).json({ ok: true, message: 'Unlocked. They can try again now.' });
    }
    if (action === 'recreate') {
      // Start fresh for one child: every login that covers them is switched off (restorable from Recently Deleted), then a clean one is made.
      const sid = String(b.studentId || '');
      const st = (await sql`SELECT id FROM students WHERE id = ${sid} AND deleted_at IS NULL`)[0];
      if (!st) return res.status(404).json({ error: 'Student not found.' });
      const cov = await sql`SELECT id, username, linked_student_id AS sid, sibling_ids FROM users WHERE deleted_at IS NULL AND role IN ('Parent','Student') AND (linked_student_id = ${sid} OR sibling_ids LIKE ${'%' + sid + '%'})`;
      let off = 0, trimmed = 0;
      for (const l of cov) {
        const ids = parseSibs(l.sibling_ids);
        if (ids.length >= 2 && ids.includes(sid)) {
          const rest = ids.filter(x => x !== sid);
          await sql`UPDATE users SET sibling_ids = ${rest.length >= 2 ? JSON.stringify(rest) : null}, linked_student_id = ${l.sid === sid ? rest[0] : l.sid} WHERE id = ${l.id}`; trimmed++;
        } else if (l.id !== req.authUser.id) {
          await sql`UPDATE users SET deleted_at = now(), deleted_by = ${req.authUser.id}, deleted_by_name = ${req.authUser.name} WHERE id = ${l.id}`;
          await sql`DELETE FROM sessions WHERE user_id = ${l.id}`.catch(() => {}); off++;
        }
      }
      const c = await createLoginForStudent(sid);
      note('start fresh for ' + sid + ': ' + off + ' switched off, ' + trimmed + ' family trimmed, created ' + c.username);
      return res.status(200).json({ ok: true, created: c, message: 'Fresh login created (' + off + ' old login(s) switched off).' });
    }
    const u = await getUser();
    if (!u) return res.status(404).json({ error: 'Login not found.' });
    if (action === 'restore') {
      if (!u.deleted_at) return res.status(200).json({ ok: true, message: 'Already active.' });
      const clash = await sql`SELECT id FROM users WHERE deleted_at IS NULL AND LOWER(username) = LOWER(${u.username})`;
      if (clash.length) return res.status(409).json({ error: 'That username is now used by another login.' });
      await sql`UPDATE users SET deleted_at = NULL, deleted_by = NULL, deleted_by_name = NULL WHERE id = ${u.id}`;
      note('restored ' + u.username); return res.status(200).json({ ok: true, message: 'Login ' + u.username + ' is back.' });
    }
    if (u.deleted_at) return res.status(400).json({ error: 'That login is switched off. Restore it first.' });
    if (action === 'fix_family') {
      const ids = parseSibs(u.sibling_ids);
      const rows = ids.length ? await sql.query(`SELECT id FROM students WHERE deleted_at IS NULL AND id IN (${ids.map((_, i) => `$${i + 1}`).join(', ')})`, ids) : [];
      const good = ids.filter(x => rows.some(r => r.id === x));
      const sid = good.includes(u.linked_student_id) ? u.linked_student_id : (good[0] || null);
      await sql`UPDATE users SET sibling_ids = ${good.length >= 2 ? JSON.stringify(good) : null}, linked_student_id = ${sid} WHERE id = ${u.id}`;
      note('family of ' + u.username + ' cleaned: ' + ids.length + ' -> ' + good.length);
      return res.status(200).json({ ok: true, message: good.length >= 2 ? 'Family tidied: ' + good.length + ' children kept.' : 'Only one child left, so it is now a normal single login.' });
    }
    if (action === 'switch_off') {
      if (u.id === req.authUser.id) return res.status(400).json({ error: 'You cannot switch off your own login.' });
      await sql`UPDATE users SET deleted_at = now(), deleted_by = ${req.authUser.id}, deleted_by_name = ${req.authUser.name} WHERE id = ${u.id}`;
      await sql`DELETE FROM sessions WHERE user_id = ${u.id}`.catch(() => {});
      note('switched off ' + u.username + ' (restorable)'); return res.status(200).json({ ok: true, message: 'Login ' + u.username + ' switched off. You can restore it any time.' });
    }
    if (action === 'sign_out') {
      await sql`DELETE FROM sessions WHERE user_id = ${u.id}`.catch(() => {});
      note('signed out ' + u.username + ' everywhere'); return res.status(200).json({ ok: true, message: 'Signed out on every phone.' });
    }
    if (action === 'rename') {
      const taken = new Set((await sql`SELECT username FROM users WHERE id <> ${u.id}`).map(r => String(r.username || '').toLowerCase()));
      let want = String(b.newUsername || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
      if (!want) { const base = slugName(u.name || u.username); want = base; let n = 1; while (taken.has(want)) { n++; want = base + n; } }
      if (taken.has(want)) return res.status(409).json({ error: 'That username is already used.' });
      await sql`UPDATE users SET username = ${want} WHERE id = ${u.id}`;
      await sql`DELETE FROM sessions WHERE user_id = ${u.id}`.catch(() => {});
      note(u.username + ' -> ' + want); return res.status(200).json({ ok: true, username: want, message: 'Username changed to ' + want + '. Tell the parent.' });
    }
    if (action === 'relink') {
      const k = (await sql`SELECT id FROM students WHERE id = ${String(b.studentId || '')} AND deleted_at IS NULL`)[0];
      if (!k) return res.status(404).json({ error: 'Student not found.' });
      await sql`UPDATE users SET linked_student_id = ${k.id}, sibling_ids = NULL WHERE id = ${u.id}`;
      note(u.username + ' now linked to ' + k.id); return res.status(200).json({ ok: true, message: 'Login re-linked.' });
    }
    return res.status(400).json({ error: 'Unknown repair.' });
  } catch (err) { console.error('login repair error:', err); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Site health: a public "is it alive" address for an outside monitor + an Admin health card ----------
// GET /api/health  (no sign-in; reveals nothing private): 200 {ok:true} when the server and database answer, 503 otherwise.
// Point a free uptime monitor (e.g. UptimeRobot) at it and it phones the Admin when the site goes down.
const SERVER_STARTED_AT = Date.now();
let lastBackupFailure = null;   // { at, message } - cleared by the next successful backup
const healthAlertedAt = new Map();
async function alertAdmins(tag, title, body) {
  try {
    const t = Date.now();
    if ((healthAlertedAt.get(tag) || 0) > t - 20 * 3600 * 1000) return;   // at most one phone alert per problem per ~day
    healthAlertedAt.set(tag, t);
    const admins = await sql`SELECT id FROM users WHERE role = 'Admin' AND deleted_at IS NULL`;
    for (const a of admins) await sendPushToUser(a.id, { tag, title, body, url: '/' });
  } catch (e) { console.error('alertAdmins failed:', e.message); }
}
app.get('/api/health', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const t0 = Date.now();
    if (!(await pingDb(8000))) return res.status(503).json({ ok: false, db: false });   // answers within 8s even when the database is stuck
    return res.status(200).json({ ok: true, db: true, ms: Date.now() - t0 });
  } catch (e) { return res.status(503).json({ ok: false, db: false }); }
});
// Self-check: every 30s ask the database a trivial question. If it stays silent for ~90s (three checks in a row)
// the app exits so the host starts it again fresh - this is what a person did by pressing Restart when the ERP
// froze overnight. Skipped in the first 3 minutes after start so a database that is slow to wake can't cause a restart loop.
let dbSilentStreak = 0;
setInterval(async () => {
  const ok = await pingDb(10000);
  dbSilentStreak = ok ? 0 : dbSilentStreak + 1;
  if (!ok) console.error('Self-check: database did not answer (' + dbSilentStreak + '/3)');
  if (dbSilentStreak >= 3 && Date.now() - SERVER_STARTED_AT > 3 * 60 * 1000) {
    console.error('Self-check: database silent for about 90 seconds - restarting the app so it recovers.');
    setTimeout(() => process.exit(1), 300);
  }
}, 30 * 1000).unref();
// ---- Database size: how big the school's database is, how fast it grows, and (once the Admin enters the plan limit) how full ----
async function kvRead(key) {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = ${key}`; let v = r[0] && r[0].value; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { /* keep */ } } return v === undefined ? null : v; } catch (e) { return null; }
}
async function kvWrite(key, val) {
  await sql`INSERT INTO kv_store (\`key\`, value) VALUES (${key}, ${JSON.stringify(val)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
}
async function dbSizeNow() {
  const rows = await sql`SELECT table_name AS name, (data_length + index_length) AS bytes FROM information_schema.tables WHERE table_schema = DATABASE()`;
  let total = 0, backup = 0;
  for (const r of rows) { const b = Number(r.bytes || r.BYTES || 0), n = String(r.name || r.TABLE_NAME || ''); total += b; if (n === 'auto_backups' || n === 'auto_backup_parts') backup += b; }
  return { totalMb: Math.round(total / 10485.76) / 100, backupMb: Math.round(backup / 10485.76) / 100 };
}
async function recordDbSize() {
  try {
    const day = istDay();
    let hist = await kvRead('db-size-history'); if (!Array.isArray(hist)) hist = [];
    if (hist.length && hist[hist.length - 1].day === day) return hist;
    const n = await dbSizeNow();
    hist.push({ day, mb: n.totalMb }); if (hist.length > 400) hist = hist.slice(-400);
    await kvWrite('db-size-history', hist);
    return hist;
  } catch (e) { console.error('recordDbSize failed:', e.message); return []; }
}
function dbGrowth(hist, nowMb, days) {
  const cut = Date.parse(istDay() + 'T00:00:00Z') - days * 86400000;
  let ref = null; for (const h of hist) { if (Date.parse(h.day + 'T00:00:00Z') <= cut) ref = h; }
  return ref ? Math.round((nowMb - ref.mb) * 100) / 100 : null;
}
async function dbSizeTick() {
  try {
    await recordDbSize();
    const lim = Number(await kvRead('db-size-limit-mb')) || 0;
    if (lim > 0) { const n = await dbSizeNow(); if (n.totalMb >= lim * 0.8) alertAdmins('db_size_80', '⚠️ Database is getting full', `The school database uses ${Math.round(n.totalMb)} MB of the ${Math.round(lim)} MB limit you set. Open Admin Tools to check.`); }
  } catch (e) { console.error('dbSizeTick failed:', e.message); }
}
setTimeout(() => { dbSizeTick(); }, 4 * 60 * 1000);
setInterval(() => { dbSizeTick(); }, 6 * 60 * 60 * 1000);
app.put('/api/health/db-limit', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
  try {
    const raw = (req.body || {}).mb;
    if (raw === null || raw === '' || raw === 0) { await kvWrite('db-size-limit-mb', 0); return res.status(200).json({ limitMb: 0 }); }
    const mb = Math.round(Number(raw));
    if (!(mb >= 50 && mb <= 10485760)) return res.status(400).json({ error: 'Enter a size between 50 MB and 10,000 GB.' });
    await kvWrite('db-size-limit-mb', mb);
    auditNote(req.authUser.name, req.authUser.role, 'DB_LIMIT_SET', 'settings', null, `database plan limit set to ${mb} MB`, clientIp(req));
    return res.status(200).json({ limitMb: mb });
  } catch (e) { console.error('db limit error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/health/details', async (req, res) => {
  if (!req.authUser || !['Admin', 'Principal'].includes(req.authUser.role)) return res.status(403).json({ error: 'Only an Admin or Principal can view this.' });
  try {
    const t0 = Date.now(); await sql`SELECT 1 AS ok`; const dbMs = Date.now() - t0;
    let lastBackup = null;
    try { await ensureAutoBackupTable(); const r = await sql`SELECT created_at, kind, rows_n FROM auto_backups ORDER BY id DESC LIMIT 1`; if (r[0]) lastBackup = { at: r[0].created_at, kind: r[0].kind, rows: Number(r[0].rows_n) }; } catch (e) { /* none */ }
    let dbSizeInfo = null;
    try {
      const now = await dbSizeNow(); const hist = await recordDbSize();
      const lim = Number(await kvRead('db-size-limit-mb')) || 0;
      dbSizeInfo = { totalMb: now.totalMb, backupMb: now.backupMb, dataMb: Math.round((now.totalMb - now.backupMb) * 100) / 100, limitMb: lim || null, usedPct: lim ? Math.round(1000 * now.totalMb / lim) / 10 : null, growth7: dbGrowth(hist, now.totalMb, 7), growth30: dbGrowth(hist, now.totalMb, 30), trackedDays: hist.length };
    } catch (e) { /* not available */ }
    let biggestTables = [];
    try {
      const tr = await sql`SELECT table_name AS name, table_rows AS row_est, (data_length + index_length) AS bytes FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY (data_length + index_length) DESC LIMIT 8`;
      biggestTables = tr.map(x => ({ name: x.name || x.TABLE_NAME, rows: Number(x.row_est || x.TABLE_ROWS || 0), mb: Math.round(Number(x.bytes || x.BYTES || 0) / 10485.76) / 100 }));
    } catch (e) { /* not available on this database */ }
    const st = await abSettings();
    const errs = await loadServerErrors();
    const dayAgo = Date.now() - 86400000;
    const recent = errs.filter(x => Date.parse(x.at) > dayAgo).reduce((n, x) => n + (x.count || 1), 0);
    return res.status(200).json({
      db: { ok: true, ms: dbMs },
      backup: { enabled: st.enabled, everyDays: st.everyDays, last: lastBackup, failure: lastBackupFailure },
      push: { configured: webPushConfigured() },
      dbSize: dbSizeInfo,
      biggestTables,
      problemsLast24h: recent,
      uptimeMinutes: Math.round((Date.now() - SERVER_STARTED_AT) / 60000),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      testCopy: !!(typeof TEST_MODE !== 'undefined' && TEST_MODE)
    });
  } catch (e) { console.error('health details error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});

// ---------- Photo shrinker (Admin): old photos were saved at full phone-camera size (~190 KB each) ----------
// The Admin's browser shrinks each photo (about 480 px, JPEG) and sends it back here; only the photo inside the record changes.
const PHOTO_SHRINK_TABLES = { students: 'students', staff: 'staff' };
app.get('/api/photo-shrink/scan', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can do this.' });
  try {
    const out = {};
    for (const t of Object.keys(PHOTO_SHRINK_TABLES)) {
      const rows = await sql.query(`SELECT id, CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(extra, '$.photo'))) AS n FROM \`${t}\` WHERE JSON_EXTRACT(extra, '$.photo') IS NOT NULL AND JSON_UNQUOTE(JSON_EXTRACT(extra, '$.photo')) LIKE 'data:image/%'`);
      const big = rows.filter(r => Number(r.n) > 70000);
      out[t] = { photos: rows.length, bytes: rows.reduce((a, r) => a + Number(r.n || 0), 0), bigCount: big.length, bigBytes: big.reduce((a, r) => a + Number(r.n || 0), 0), bigIds: big.map(r => r.id) };
    }
    return res.status(200).json(out);
  } catch (e) { console.error('photo scan error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.get('/api/photo-shrink/photo', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can do this.' });
  try {
    const t = PHOTO_SHRINK_TABLES[String(req.query.table || '')]; if (!t) return res.status(400).json({ error: 'Unknown table.' });
    const rows = await sql.query(`SELECT JSON_UNQUOTE(JSON_EXTRACT(extra, '$.photo')) AS photo FROM \`${t}\` WHERE id = $1`, [String(req.query.id || '')]);
    if (!rows.length || !rows[0].photo) return res.status(404).json({ error: 'No photo.' });
    return res.status(200).json({ photo: rows[0].photo });
  } catch (e) { console.error('photo read error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/photo-shrink/save', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can do this.' });
  try {
    const t = PHOTO_SHRINK_TABLES[String((req.body || {}).table || '')]; if (!t) return res.status(400).json({ error: 'Unknown table.' });
    const id = String((req.body || {}).id || ''), photo = String((req.body || {}).photo || '');
    if (!id || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo)) return res.status(400).json({ error: 'The new photo must be a JPEG image.' });
    if (photo.length > 120000) return res.status(400).json({ error: 'The new photo is still too large.' });
    const cur = await sql.query(`SELECT CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(extra, '$.photo'))) AS n FROM \`${t}\` WHERE id = $1`, [id]);
    if (!cur.length) return res.status(404).json({ error: 'Record not found.' });
    if (Number(cur[0].n || 0) <= photo.length) return res.status(200).json({ ok: true, skipped: true });   // never replace a photo with a bigger one
    await sql.query(`UPDATE \`${t}\` SET extra = JSON_SET(extra, '$.photo', $1) WHERE id = $2`, [photo, id]);
    return res.status(200).json({ ok: true, before: Number(cur[0].n), after: photo.length });
  } catch (e) { console.error('photo save error:', e); return res.status(500).json({ error: 'Something went wrong on the server.' }); }
});
app.post('/api/photo-shrink/done', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can do this.' });
  const b = req.body || {};
  auditNote(req.authUser.name, req.authUser.role, 'PHOTOS_SHRUNK', 'photos', null, `shrunk ${Number(b.count) || 0} photo(s), saved about ${Math.round((Number(b.savedBytes) || 0) / 1048576)} MB`, clientIp(req));
  return res.status(200).json({ ok: true });
});

// ---------- Automatic daily backups (kept inside this school's own database, last 30) ----------
// Every night (about 02:30 India time) the whole database is dumped the same way as the Admin's "Download Backup",
// squeezed (gzip) and stored in the `auto_backups` table. Only the newest 30 are kept. The Admin can list them,
// take one now, download any of them. Never touches live data; a failure is logged and tried again the next hour.
const AUTO_BACKUP_KEEP = 30;
// Admin-controlled: kv_store 'auto-backup-settings' = { enabled, time:'HH:MM' (India time), everyDays:1|2|3|7, keep:2..90 }.
const AB_DEFAULTS = { enabled: true, time: '02:30', everyDays: 1, keep: 30 };
function abNormalize(v) {
  const o = (v && typeof v === 'object') ? v : {};
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(o.time || ''));
  const hh = m ? Math.min(23, Number(m[1])) : 2, mm = m ? Math.min(59, Number(m[2])) : 30;
  const ed = [1, 2, 3, 7].includes(Number(o.everyDays)) ? Number(o.everyDays) : 1;
  const keep = Math.max(2, Math.min(90, Math.round(Number(o.keep) || 30)));
  return { enabled: o.enabled !== false, time: String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'), everyDays: ed, keep };
}
async function abSettings() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'auto-backup-settings'`; if (r[0]) return abNormalize(r[0].value); } catch (e) { /* defaults */ }
  return { ...AB_DEFAULTS };
}
let autoBackupBusy = false;
async function ensureAutoBackupTable() {
  await sql.query(`CREATE TABLE IF NOT EXISTS auto_backups (
    id INT AUTO_INCREMENT PRIMARY KEY,
    created_at DATETIME NOT NULL,
    day CHAR(10) NOT NULL,
    kind VARCHAR(12) NOT NULL DEFAULT 'auto',
    tables_n INT NOT NULL DEFAULT 0,
    rows_n INT NOT NULL DEFAULT 0,
    bytes INT NOT NULL DEFAULT 0,
    KEY idx_day (day)
  )`);
  // The squeezed file is stored in 512 KB pieces so a small database packet limit on the host can never stop a backup.
  await sql.query(`CREATE TABLE IF NOT EXISTS auto_backup_parts (
    backup_id INT NOT NULL,
    seq INT NOT NULL,
    chunk MEDIUMBLOB NOT NULL,
    PRIMARY KEY (backup_id, seq)
  )`);
}
function istDay(d = new Date()) { return new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10); }
// The backup is written table by table straight into one buffer, and each table's rows are dropped as soon as
// they are written, so memory never holds the whole database twice over (as rows AND as one giant string).
// Between tables it lets other requests run, and the compressing is done off the main thread, so a big school's
// backup no longer freezes the ERP. The file has the same shape as before, so restore and download are unchanged.
async function buildBackupBuffer() {
  const names = await backupTableNames();
  const counts = {}; let totalRows = 0;
  const head = { generatedAt: new Date().toISOString(), format: 'erp-full-backup-v2', serverTzOffsetMin: new Date().getTimezoneOffset(), skippedTables: BACKUP_SKIP_TABLES };
  const parts = [Buffer.from(JSON.stringify(head).slice(0, -1) + ',"tables":{', 'utf8')];
  let first = true;
  for (const name of names) {
    const rows = await sql.query(`SELECT * FROM \`${name}\``);
    counts[name] = rows.length; totalRows += rows.length;
    parts.push(Buffer.from((first ? '' : ',') + JSON.stringify(name) + ':' + JSON.stringify(rows), 'utf8'));
    first = false;
    await new Promise(r => setImmediate(r));
  }
  parts.push(Buffer.from('},"counts":' + JSON.stringify(counts) + ',"totalRows":' + totalRows + ',"complete":true,"totalTables":' + names.length + '}', 'utf8'));
  const raw = Buffer.concat(parts); parts.length = 0;
  const gz = await new Promise((resolve, reject) => zlib.gzip(raw, { level: 6 }, (e, out) => e ? reject(e) : resolve(out)));
  return { gz, totalTables: names.length, totalRows };
}
async function runAutoBackup(kind = 'auto') {
  const keepN = (await abSettings()).keep;
  if (autoBackupBusy) return { ok: false, busy: true };
  autoBackupBusy = true;
  try {
    await ensureAutoBackupTable();
    const b = await buildBackupBuffer(); const gz = b.gz;
    if (gz.length > 200 * 1024 * 1024) throw new Error('backup too large');
    await sql`INSERT INTO auto_backups (created_at, day, kind, tables_n, rows_n, bytes) VALUES (${new Date().toISOString()}, ${istDay()}, ${kind}, ${b.totalTables}, ${b.totalRows}, ${gz.length})`;
    const idRow = await sql`SELECT MAX(id) AS id FROM auto_backups`;
    const bid = Number(idRow[0].id);
    try {
      for (let off = 0, seq = 0; off < gz.length; off += 512 * 1024, seq++) {
        await sql`INSERT INTO auto_backup_parts (backup_id, seq, chunk) VALUES (${bid}, ${seq}, ${gz.subarray(off, off + 512 * 1024)})`;
      }
    } catch (e) {
      await sql`DELETE FROM auto_backup_parts WHERE backup_id = ${bid}`; await sql`DELETE FROM auto_backups WHERE id = ${bid}`;
      throw e;
    }
    await sql.query(`DELETE FROM auto_backups WHERE id NOT IN (SELECT id FROM (SELECT id FROM auto_backups ORDER BY id DESC LIMIT ${keepN}) x)`);
    await sql.query(`DELETE FROM auto_backup_parts WHERE backup_id NOT IN (SELECT id FROM auto_backups)`);
    lastBackupFailure = null;
    return { ok: true, tables: b.totalTables, rows: b.totalRows, bytes: gz.length };
  } catch (e) {
    lastBackupFailure = { at: new Date().toISOString(), message: String(e && e.message || e).slice(0, 160) };
    if (kind === 'auto') alertAdmins('backup_failed', '⚠️ Nightly backup failed', 'The automatic backup could not be saved. Open Admin Tools to check, or press Take one now.');
    throw e;
  } finally { autoBackupBusy = false; }
}
async function autoBackupTick() {
  if (DEMO_MODE) return;
  try {
    const st = await abSettings();
    if (!st.enabled) return;
    try {
      await ensureAutoBackupTable();
      const lr = await sql`SELECT created_at FROM auto_backups ORDER BY id DESC LIMIT 1`;
      if (lr[0] && Date.now() - Date.parse(lr[0].created_at) > (st.everyDays + 2) * 86400000) alertAdmins('backup_overdue', '⚠️ No recent backup', 'The last automatic backup is more than ' + (st.everyDays + 2) + ' days old. Open Admin Tools to check.');
    } catch (e) { /* ignore */ }
    const ist = new Date(Date.now() + 330 * 60000);
    const [th, tm] = st.time.split(':').map(Number);
    if (ist.getUTCHours() * 60 + ist.getUTCMinutes() < th * 60 + tm) return;
    await ensureAutoBackupTable();
    const r = await sql`SELECT day FROM auto_backups WHERE kind = 'auto' ORDER BY id DESC LIMIT 1`;
    if (r.length) {
      const gap = Math.round((Date.parse(istDay() + 'T00:00:00Z') - Date.parse(String(r[0].day) + 'T00:00:00Z')) / 86400000);
      if (gap < st.everyDays) return;
    }
    const out = await runAutoBackup('auto');
    if (out.ok) console.log(`Automatic backup saved: ${out.tables} tables, ${out.rows} rows, ${out.bytes} bytes.`);
  } catch (e) { console.error('autoBackupTick failed:', e.message); }
}
setTimeout(() => { autoBackupTick(); }, 3 * 60 * 1000);
setInterval(() => { autoBackupTick(); }, 60 * 60 * 1000);

// ---- Auto clean-up of old messages (Admin sets a time frame per type; off until switched on) ----
// kv_store 'auto-cleanup-settings' = { notifications:{on,days}, notices:{on,days}, requests:{on,days}, sentlog:{on,days} }
const CLEANUP_TYPES = {
  notifications: { label: 'Phone / in-app notifications', min: 7, def: 60 },
  notices: { label: 'Notices & messages (Communications)', min: 30, def: 365 },
  requests: { label: 'Finished password-reset and correction requests', min: 30, def: 180 },
  sentlog: { label: 'Reminder “already sent” log', min: 180, def: 365 }
};
function cuNormalize(v) {
  const o = (v && typeof v === 'object') ? v : {}, out = {};
  for (const k of Object.keys(CLEANUP_TYPES)) {
    const t = CLEANUP_TYPES[k], x = (o[k] && typeof o[k] === 'object') ? o[k] : {};
    out[k] = { on: x.on === true, days: Math.max(t.min, Math.min(3650, Math.round(Number(x.days)) || t.def)) };
  }
  return out;
}
async function cuSettings() {
  try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'auto-cleanup-settings'`; if (r[0]) return cuNormalize(r[0].value); } catch (e) { /* defaults */ }
  return cuNormalize({});
}
function cuCutoff(days) { return new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' '); }
async function cuCount(k, days) {
  try {
    if (k === 'notifications') return Number((await sql.query('SELECT COUNT(*) AS c FROM user_notifications WHERE created_at < $1', [cuCutoff(days)]))[0].c);
    if (k === 'notices') return Number((await sql.query('SELECT COUNT(*) AS c FROM comms_messages WHERE created_at < $1', [cuCutoff(days)]))[0].c);
    if (k === 'sentlog') return Number((await sql.query('SELECT COUNT(*) AS c FROM notification_events WHERE sent_at < $1', [cuCutoff(days)]))[0].c);
    if (k === 'requests') {
      await ensureCorrectionTable();
      const a = Number((await sql.query("SELECT COUNT(*) AS c FROM password_reset_requests WHERE status <> 'pending' AND COALESCE(resolved_at, created_at) < $1", [cuCutoff(days)]))[0].c);
      const b = Number((await sql.query("SELECT COUNT(*) AS c FROM correction_requests WHERE status <> 'Pending' AND COALESCE(decided_at, created_at) < $1", [cuCutoff(days)]))[0].c);
      return a + b;
    }
  } catch (e) { console.error('cuCount', k, e.message); }
  return 0;
}
async function cuDelete(k, days) {
  const n = await cuCount(k, days);   // delete statements give no row count here, so count what is about to go first
  if (!n) return 0;
  if (k === 'notifications') await sql.query('DELETE FROM user_notifications WHERE created_at < $1', [cuCutoff(days)]);
  else if (k === 'notices') await sql.query('DELETE FROM comms_messages WHERE created_at < $1', [cuCutoff(days)]);
  else if (k === 'sentlog') await sql.query('DELETE FROM notification_events WHERE sent_at < $1', [cuCutoff(days)]);
  else if (k === 'requests') {
    await ensureCorrectionTable();
    await sql.query("DELETE FROM password_reset_requests WHERE status <> 'pending' AND COALESCE(resolved_at, created_at) < $1", [cuCutoff(days)]);
    await sql.query("DELETE FROM correction_requests WHERE status <> 'Pending' AND COALESCE(decided_at, created_at) < $1", [cuCutoff(days)]);
  }
  return n;
}
let cuBusy = false;
async function runCleanup(who) {
  if (cuBusy) return { busy: true };
  cuBusy = true;
  try {
    const st = await cuSettings(), removed = {}; let total = 0;
    for (const k of Object.keys(CLEANUP_TYPES)) {
      if (!st[k].on) continue;
      try { removed[k] = await cuDelete(k, st[k].days); total += removed[k]; } catch (e) { console.error('cleanup', k, e.message); removed[k] = 0; }
    }
    const at = new Date().toISOString();
    try { await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('auto-cleanup-last', ${JSON.stringify({ at, removed, total, by: who })}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`; } catch (e) { /* best effort */ }
    if (total) auditNote(who, 'System', 'AUTO_CLEANUP', 'cleanup', null, 'removed old messages: ' + Object.keys(removed).filter(k => removed[k]).map(k => k + ' ' + removed[k]).join(', '), null);
    return { removed, total, at };
  } finally { cuBusy = false; }
}
setTimeout(() => { runCleanup('Auto clean-up').catch(e => console.error('cleanup (startup):', e.message)); }, 5 * 60 * 1000);
setInterval(() => { runCleanup('Auto clean-up').catch(e => console.error('cleanup (interval):', e.message)); }, 24 * 60 * 60 * 1000);
app.get('/api/cleanup', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can see this.' });
  const st = await cuSettings(), items = {};
  const tbl = { notifications: ['user_notifications'], notices: ['comms_messages'], requests: ['password_reset_requests', 'correction_requests'], sentlog: ['notification_events'] };
  for (const k of Object.keys(CLEANUP_TYPES)) {
    let kb = 0;
    try {
      for (const t of tbl[k]) {
        const r = await sql`SELECT COALESCE(data_length + index_length, 0) AS b FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ${t}`;
        kb += r.length ? Math.round(Number(r[0].b) / 1024) : 0;
      }
    } catch (e) { /* size is optional */ }
    items[k] = { ...st[k], label: CLEANUP_TYPES[k].label, min: CLEANUP_TYPES[k].min, old: await cuCount(k, st[k].days), kb };
  }
  let last = null; try { const r = await sql`SELECT value FROM kv_store WHERE \`key\` = 'auto-cleanup-last'`; if (r[0]) last = r[0].value; } catch (e) { /* none */ }
  return res.status(200).json({ items, last });
});
app.put('/api/cleanup', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
  try {
    const v = cuNormalize(req.body);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('auto-cleanup-settings', ${JSON.stringify(v)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    auditNote(req.authUser.name, req.authUser.role, 'CLEANUP_SETTINGS', 'cleanup', null, Object.keys(v).map(k => k + ' ' + (v[k].on ? v[k].days + 'd' : 'off')).join(', '), clientIp(req));
    return res.status(200).json(v);
  } catch (e) { console.error('cleanup settings error:', e); return res.status(500).json({ error: 'Could not save the clean-up settings.' }); }
});
app.post('/api/cleanup/run', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can run this.' });
  try {
    const out = await runCleanup(req.authUser.name);
    if (out.busy) return res.status(409).json({ error: 'A clean-up is already running.' });
    return res.status(200).json(out);
  } catch (e) { console.error('cleanup run error:', e); return res.status(500).json({ error: 'Clean-up failed.' }); }
});

app.get('/api/backup/auto/settings', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can see this.' });
  return res.status(200).json(await abSettings());
});
app.put('/api/backup/auto/settings', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can change this.' });
  try {
    const v = abNormalize(req.body);
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('auto-backup-settings', ${JSON.stringify(v)}) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP`;
    auditNote(req.authUser.name, req.authUser.role, 'BACKUP_SETTINGS', 'backup', null, `auto backup ${v.enabled ? 'on' : 'off'}, ${v.time}, every ${v.everyDays} day(s), keep ${v.keep}`, clientIp(req));
    return res.status(200).json(v);
  } catch (e) { console.error('auto backup settings error:', e); return res.status(500).json({ error: 'Could not save the backup settings.' }); }
});
app.get('/api/backup/auto', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can see the automatic backups.' });
  try {
    await ensureAutoBackupTable();
    const rows = await sql`SELECT id, created_at, day, kind, tables_n, rows_n, bytes FROM auto_backups ORDER BY id DESC`;
    return res.status(200).json({ keep: (await abSettings()).keep, settings: await abSettings(), backups: rows.map(r => ({ id: r.id, at: r.created_at, day: r.day, kind: r.kind, tables: r.tables_n, rows: r.rows_n, bytes: r.bytes })) });
  } catch (e) { console.error('auto backup list error:', e); return res.status(500).json({ error: 'Could not read the automatic backups.' }); }
});
app.post('/api/backup/auto/run', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can take a backup.' });
  try {
    const out = await runAutoBackup('manual');
    if (out.busy) return res.status(409).json({ error: 'A backup is already running. Try again in a minute.' });
    auditNote(req.authUser.name, req.authUser.role, 'BACKUP_SERVER_COPY', 'backup', null, 'backup copy saved on the server', clientIp(req));
    return res.status(200).json(out);
  } catch (e) { console.error('manual auto backup error:', e); return res.status(500).json({ error: 'Could not take the backup.' }); }
});
app.get('/api/backup/auto/:id', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only the Admin can download a backup.' });
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad backup number.' });
    const r = await sql`SELECT day, kind, tables_n, rows_n, bytes FROM auto_backups WHERE id = ${id}`;
    if (!r.length) return res.status(404).json({ error: 'That backup is no longer kept.' });
    const parts = await sql`SELECT chunk FROM auto_backup_parts WHERE backup_id = ${id} ORDER BY seq`;
    const gzAll = Buffer.concat(parts.map(x => Buffer.from(x.chunk)));
    if (gzAll.length !== Number(r[0].bytes)) return res.status(500).json({ error: 'That backup is damaged and cannot be opened.' });
    auditNote(req.authUser.name, req.authUser.role, 'BACKUP_DOWNLOAD', 'backup', String(id), 'server backup ' + r[0].day + ' downloaded', clientIp(req));
    const json = zlib.gunzipSync(gzAll);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="erp-backup-${r[0].day}-${r[0].kind}.json"`);
    res.setHeader('X-Backup-Tables', String(r[0].tables_n));
    res.setHeader('X-Backup-Rows', String(r[0].rows_n));
    return res.status(200).send(json);
  } catch (e) { console.error('auto backup download error:', e); return res.status(500).json({ error: 'Could not open that backup.' }); }
});

// ---------- ONE-TIME: Neon -> GoDaddy MySQL data import ----------
// Temporary, admin-only route to load the real setup/config data that
// already existed in the old Neon-backed deployment (staff, users,
// subjects, fee structure, custom roles, kv_store settings, school info,
// exam defs, accounting/attendance/exam-room/holiday config, and the
// audit/wipe/purge logs) into this app's fresh MySQL database, so this
// GoDaddy app doesn't start from empty after everything already entered
// there. Meant to run exactly once, then be deleted from this file.
// Double-gated: requires an already-authenticated Admin session (same as
// every other /api/* route) AND a one-time secret only known to whoever
// triggers the import, since this both reads and destructively replaces
// several tables. Row contents are never logged — only counts — so no
// staff/student PII ends up in the platform's runtime logs.
const NEON_IMPORT_TABLES = new Set([
  'staff', 'users', 'subjects', 'fee_structure', 'custom_roles', 'kv_store',
  'school_info', 'exam_defs', 'acct_expenses', 'attendance_settings',
  'exam_room_config', 'holidays', 'wipe_log', 'purge_log', 'audit_log',
]);
const NEON_IMPORT_JSON_COLUMNS = new Set([
  'extra', 'value', 'data', 'details', 'snapshot', 'counts',
  'sections', 'section_staff', 'staff_ids', 'class_subjects',
  'permissions', 'working_days', 'attachments',
]);
// Postgres's json_agg gives timestamps like "...T05:08:37.385815+00:00" (an
// explicit numeric offset, not 'Z') — db.js's own coerceParam only matches
// the 'Z'-suffixed form used elsewhere in this app, so this route needs its
// own, more permissive conversion straight to MySQL's DATETIME text form.
const NEON_IMPORT_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function neonImportToMysqlDatetime(v) {
  const d = new Date(v);
  if (isNaN(d.getTime())) return v;
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
         `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
app.post('/api/admin/neon-import', async (req, res) => {
  if (!req.authUser || req.authUser.role !== 'Admin') {
    return res.status(403).json({ error: 'Admin only.' });
  }
  if (!process.env.NEON_IMPORT_SECRET || req.headers['x-import-secret'] !== process.env.NEON_IMPORT_SECRET) {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  const tables = (req.body && req.body.tables) || {};
  const summary = [];
  try {
    for (const [table, rows] of Object.entries(tables)) {
      if (!NEON_IMPORT_TABLES.has(table)) continue;
      await sql.query(`DELETE FROM \`${table}\``, []);
      let inserted = 0;
      for (const row of rows) {
        const cols = Object.keys(row);
        const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
        const colList = cols.map(c => `\`${c}\``).join(', ');
        const values = cols.map(c => {
          let v = row[c];
          if (typeof v === 'string' && NEON_IMPORT_DATETIME_RE.test(v)) return neonImportToMysqlDatetime(v);
          if (NEON_IMPORT_JSON_COLUMNS.has(c) && v !== null && typeof v === 'object') return JSON.stringify(v);
          if (typeof v === 'boolean') return v ? 1 : 0;
          return v;
        });
        await sql.query(`INSERT INTO \`${table}\` (${colList}) VALUES (${placeholders})`, values);
        inserted++;
      }
      summary.push({ table, inserted });
    }
    console.log('neon-import complete:', summary.map(s => `${s.table}=${s.inserted}`).join(', '));
    return res.status(200).json({ ok: true, summary });
  } catch (err) {
    console.error('neon-import failed:', err.message, err.sqlMessage || '');
    return res.status(500).json({ error: err.message, sqlMessage: err.sqlMessage || null, partial: summary });
  }
});

// Read-only viewer for the audit log — newest first, capped at 500 rows per
// call so this stays fast and bounded no matter how long the table gets
// (the Admin-only UI reads this straight through, no further pagination
// needed for a log meant for "what changed recently," not full history
// mining).
const AUDIT_KINDS = {
  signins:  { sql: "method IN ('LOGIN','LOGIN_FAILED','LOGIN_BLOCKED','LOGOUT','TWOFA_FAILED')" },
  security: { sql: "(method IN ('TWOFA_FAILED','PASSWORD_CHANGED','BACKUP_DOWNLOAD','LOGIN_BLOCKED') OR resource LIKE 'twofa%' OR resource = 'users')" },
  create:   { sql: "method = 'POST'" },
  change:   { sql: "method IN ('PUT','SETTING')" },
  delete:   { sql: "method IN ('DELETE','RESTORE')" },
};
function auditFilters(q) {
  const where = [], params = [];
  const add = (cond, ...vals) => { let i = params.length; where.push(cond.replace(/\?/g, () => '$' + (++i))); params.push(...vals); };
  const kind = String(q.kind || '');
  if (AUDIT_KINDS[kind]) where.push(AUDIT_KINDS[kind].sql);
  if (q.actor) add('actor_name LIKE ?', '%' + String(q.actor).slice(0, 60) + '%');
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.from || ''))) add('created_at >= ?', q.from + ' 00:00:00');
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(q.to || ''))) add('created_at <= ?', q.to + ' 23:59:59');
  if (q.q) { const t = '%' + String(q.q).slice(0, 80) + '%'; add('(actor_name LIKE ? OR resource LIKE ? OR record_id LIKE ? OR detail LIKE ? OR method LIKE ?)', t, t, t, t, t); }
  return { where, params };
}
const csvCell = v => {
  let t = v == null ? '' : String(v instanceof Date ? v.toISOString() : v);
  if (/^[=+\-@]/.test(t)) t = "'" + t;                       // a cell starting with = + - @ would run as a formula in Excel
  return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};
// ---------- Final Submit endpoints ----------
// GET  /api/marks-finalized                      -> list of finalized subject sheets (any staff login)
// POST /api/marks-finalized {examId,className,section,subject,blanks}  -> teacher of that subject, Admin or Principal
// DELETE /api/marks-finalized?examId=..&className=..&section=..&subject=..  -> Admin / Principal only (re-open), audited
app.all('/api/marks-finalized', async (req, res) => {
  try {
    const u = req.authUser;
    if (!u) return res.status(401).json({ error: 'Not logged in.' });
    if (PARENT_LOGIN_ROLES.includes(u.role)) return res.status(403).json({ error: 'You do not have permission to access this.' });
    await ensureFinalTable();
    if (req.method === 'GET') {
      const rows = await sql`SELECT exam_id, class_name, section, subject, finalized_by, finalized_at, blanks FROM marks_finalized`;
      return res.status(200).json(rows.map(r => ({ examId: r.exam_id, className: r.class_name, section: r.section, subject: r.subject, by: r.finalized_by, at: r.finalized_at, blanks: r.blanks })));
    }
    if (req.method === 'POST') {
      const b = req.body || {};
      const examId = String(b.examId || ''), className = String(b.className || ''), section = String(b.section || ''), subject = String(b.subject || '');
      if (!examId || !className || !section || !subject) return res.status(400).json({ error: 'Please choose the exam, class, section and subject.' });
      if (u.role === 'Teacher') {
        const scope = await getTeacherScope(u.id);
        if (!(await teacherMayTeach(scope, { subject, className, section }))) return res.status(403).json({ error: 'You can only Final Submit a class and subject you are assigned to teach.' });
      } else if (!LOCK_OVERRIDE_ROLES.includes(u.role)) {
        return res.status(403).json({ error: 'Only the subject teacher, the Admin or the Principal can Final Submit marks.' });
      }
      const dup = await sql`SELECT 1 AS x FROM marks_finalized WHERE exam_id = ${examId} AND class_name = ${className} AND section = ${section} AND subject = ${subject} LIMIT 1`;
      if (dup.length) return res.status(200).json({ ok: true, already: true });
      // Count the blanks ourselves (never trust the browser): active students of this class-section with no mark and not marked Absent.
      let blankNames = [];
      try {
        const blankRows = await sql`SELECT s.first_name, s.last_name FROM students s WHERE s.deleted_at IS NULL AND (s.status IS NULL OR s.status = '' OR s.status = 'Active') AND s.class_name = ${className} AND s.section = ${section}
          AND NOT EXISTS (SELECT 1 FROM exam_results r WHERE r.exam_id = ${examId} AND r.student_id = s.id AND r.subject = ${subject} AND (r.absent = true OR r.marks IS NOT NULL)) ORDER BY s.first_name`;
        blankNames = blankRows.map(r => ((r.first_name || '') + ' ' + (r.last_name || '')).trim());
      } catch (e) { blankNames = null; }
      if (blankNames && blankNames.length && u.role === 'Teacher') {
        return res.status(409).json({ error: blankNames.length + ' student(s) have no mark and are not marked Absent (' + blankNames.slice(0, 6).join(', ') + (blankNames.length > 6 ? ', …' : '') + '). Enter each mark or mark Absent, then Final Submit.' });
      }
      const id = 'mf_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const blanks = blankNames ? blankNames.length : (Number.isFinite(Number(b.blanks)) ? Math.max(0, Math.round(Number(b.blanks))) : null);
      await sql`INSERT INTO marks_finalized (id, exam_id, class_name, section, subject, finalized_by, finalized_by_id, finalized_role, blanks)
        VALUES (${id}, ${examId}, ${className}, ${section}, ${subject}, ${u.name}, ${String(u.id)}, ${u.role}, ${blanks})`;
      auditNote(u.name, u.role, 'NOTE', 'marks-finalized', id, 'Final Submit: exam ' + examId + ', ' + className + '-' + section + ', ' + subject + (blanks ? ' (' + blanks + ' blank)' : ''), null);
      if (blanks) alertOffice({ title: 'Marks Final Submitted with blanks', body: u.name + ' Final Submitted ' + subject + ' for ' + className + '-' + section + ' but ' + blanks + ' student(s) have no mark and are not marked Absent.', tag: 'marks-final-blank', url: '/?view=staffactivity' });
      return res.status(201).json({ ok: true, blanks });
    }
    if (req.method === 'DELETE') {
      if (!LOCK_OVERRIDE_ROLES.includes(u.role)) return res.status(403).json({ error: 'Only the Admin or Principal can re-open a Final Submitted subject.' });
      const q = req.query || {};
      await sql`DELETE FROM marks_finalized WHERE exam_id = ${String(q.examId || '')} AND class_name = ${String(q.className || '')} AND section = ${String(q.section || '')} AND subject = ${String(q.subject || '')}`;
      auditNote(u.name, u.role, 'NOTE', 'marks-finalized', null, 'Re-opened for entry: exam ' + q.examId + ', ' + q.className + '-' + q.section + ', ' + q.subject, null);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (e) {
    console.error('marks-finalized error:', e.message);
    return res.status(500).json({ error: 'Could not complete that just now. Please try again.' });
  }
});

// ---------- Correction requests ----------
// A teacher who finds a wrong (locked) attendance entry or mark asks for a correction with a reason;
// an Admin or Principal approves (the server applies it and writes the audit entry) or rejects it.
var _corrTableReady = null;
function ensureCorrectionTable() {
  if (!_corrTableReady) {
    _corrTableReady = sql`CREATE TABLE IF NOT EXISTS correction_requests (
      id VARCHAR(64) PRIMARY KEY, kind VARCHAR(20) NOT NULL, key_json TEXT, label TEXT, old_value TEXT, new_value TEXT, reason TEXT,
      status VARCHAR(12) NOT NULL DEFAULT 'Pending', requested_by TEXT, requested_by_id VARCHAR(191), requested_role VARCHAR(60),
      decided_by TEXT, decided_note TEXT, decided_at DATETIME NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_corr_status (status), INDEX idx_corr_by (requested_by_id)
    )`.catch(err => { _corrTableReady = null; throw err; });
  }
  return _corrTableReady;
}
const CORR_KINDS = { attendance: 'attendance', 'staff-attendance': 'staff-attendance', marks: 'exam-results' };
const CORR_STATUSES = ['Present', 'Absent', 'Late', 'Leave'];
const corrShape = r => ({ id: r.id, kind: r.kind, key: (() => { try { return JSON.parse(r.key_json || '{}'); } catch (_) { return {}; } })(), label: r.label, oldValue: r.old_value, newValue: r.new_value, reason: r.reason, status: r.status, requestedBy: r.requested_by, requestedRole: r.requested_role, decidedBy: r.decided_by, decidedNote: r.decided_note, decidedAt: r.decided_at, createdAt: r.created_at });
app.all('/api/correction-requests', async (req, res) => {
  try {
    const u = req.authUser;
    if (!u) return res.status(401).json({ error: 'Not logged in.' });
    if (PARENT_LOGIN_ROLES.includes(u.role)) return res.status(403).json({ error: 'You do not have permission to access this.' });
    await ensureCorrectionTable();
    const approver = LOCK_OVERRIDE_ROLES.includes(u.role);
    if (req.method === 'GET') {
      const rows = approver
        ? await sql`SELECT * FROM correction_requests ORDER BY (status = 'Pending') DESC, created_at DESC LIMIT 300`
        : await sql`SELECT * FROM correction_requests WHERE requested_by_id = ${String(u.id)} ORDER BY created_at DESC LIMIT 100`;
      return res.status(200).json(rows.map(corrShape));
    }
    if (req.method === 'POST') {
      const b = req.body || {}, resource = CORR_KINDS[b.kind];
      if (!resource) return res.status(400).json({ error: 'Unknown kind of correction.' });
      if (!(await checkModuleAccess(req, res, b.kind === 'marks' ? ['exams', 'result'] : ['attendance']))) return;
      const reason = String(b.reason || '').trim();
      if (reason.length < 5) return res.status(400).json({ error: 'Please write a short reason (at least 5 characters).' });
      const key = b.kind === 'attendance' ? { studentId: b.studentId, date: b.date, session: b.session || null }
        : b.kind === 'staff-attendance' ? { staffId: b.staffId, date: b.date, session: b.session || null }
        : { examId: b.examId, studentId: b.studentId, subject: b.subject };
      let newValue = String(b.newValue ?? '').trim();
      if (b.kind === 'marks') { const n = Number(newValue); if (newValue === '' || !Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'Enter the correct marks as a number.' }); newValue = String(n); }
      else if (!CORR_STATUSES.includes(newValue)) return res.status(400).json({ error: 'Pick the correct status.' });
      const existing = await findLockedRow(resource, null, key);
      if (!existing) return res.status(400).json({ error: 'There is no saved entry to correct here — just enter it normally.' });
      if (String(existing.val) === newValue || (b.kind === 'marks' && Number(existing.val) === Number(newValue))) return res.status(400).json({ error: 'That is already the saved value.' });
      const dup = await sql`SELECT id FROM correction_requests WHERE kind = ${b.kind} AND key_json = ${JSON.stringify(key)} AND status = 'Pending' LIMIT 1`;
      if (dup.length) return res.status(409).json({ error: 'A correction for this entry is already waiting for approval.' });
      const id = 'corr_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      await sql`INSERT INTO correction_requests (id, kind, key_json, label, old_value, new_value, reason, requested_by, requested_by_id, requested_role)
        VALUES (${id}, ${b.kind}, ${JSON.stringify(key)}, ${String(b.label || '').slice(0, 300)}, ${String(existing.val ?? '')}, ${newValue}, ${reason.slice(0, 600)}, ${u.name}, ${String(u.id)}, ${u.role})`;
      auditNote(u.name, u.role, 'NOTE', 'correction-requests', id, 'correction requested: ' + (b.label || b.kind) + ' ' + existing.val + ' -> ' + newValue + ' (' + reason.slice(0, 120) + ')', null);
      return res.status(201).json({ ok: true, id });
    }
    if (req.method === 'PUT') {
      if (!approver) return res.status(403).json({ error: 'Only an Admin or Principal can approve or reject corrections.' });
      const id = req.query.id, action = req.query.action, note = String((req.body || {}).note || '').slice(0, 300);
      const rows = await sql`SELECT * FROM correction_requests WHERE id = ${id}`;
      if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
      const r = rows[0];
      if (r.status !== 'Pending') return res.status(409).json({ error: 'This request was already ' + r.status.toLowerCase() + '.' });
      if (action === 'reject') {
        await sql`UPDATE correction_requests SET status = 'Rejected', decided_by = ${u.name}, decided_note = ${note}, decided_at = now() WHERE id = ${id}`;
        auditNote(u.name, u.role, 'NOTE', 'correction-requests', id, 'correction rejected: ' + (r.label || r.kind) + (note ? ' (' + note + ')' : ''), null);
        return res.status(200).json({ ok: true });
      }
      if (action !== 'approve') return res.status(400).json({ error: 'Unknown action.' });
      const key = JSON.parse(r.key_json || '{}'), resource = CORR_KINDS[r.kind];
      const existing = await findLockedRow(resource, null, key);
      if (!existing) return res.status(409).json({ error: 'The original entry no longer exists.' });
      if (r.kind === 'attendance') await sql`UPDATE attendance_records SET status = ${r.new_value} WHERE id = ${existing.id}`;
      else if (r.kind === 'staff-attendance') await sql`UPDATE staff_attendance_records SET status = ${r.new_value} WHERE id = ${existing.id}`;
      else {
        const total = Number(r.new_value);
        const cur = (await sql`SELECT internal_marks FROM exam_results WHERE id = ${existing.id}`)[0] || {};
        const internal = cur.internal_marks == null ? null : Number(cur.internal_marks);
        // keep the written/internal split consistent with the corrected total
        const written = internal == null ? null : (total - internal >= 0 ? total - internal : null);
        const keepSplit = internal != null && written != null;
        await sql`UPDATE exam_results SET marks = ${total}, absent = false, written_marks = ${keepSplit ? written : null}, internal_marks = ${keepSplit ? internal : null} WHERE id = ${existing.id}`;
      }
      await sql`UPDATE correction_requests SET status = 'Approved', decided_by = ${u.name}, decided_note = ${note}, decided_at = now() WHERE id = ${id}`;
      if (r.kind === 'marks') {
        try {
          const rel = await readExamReleases();
          const er = (await sql`SELECT exam_id, student_id FROM exam_results WHERE id = ${existing.id}`)[0];
          const cn = er ? ((await studentClassMap([er.student_id]))[er.student_id] || {}).className : '';
          if (rel && er && cn && examIsReleased(rel, er.exam_id, cn)) {
            rel.revised = rel.revised || {}; rel.revised[er.exam_id + '|' + cn] = new Date().toISOString();
            await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('exam-releases', ${JSON.stringify(rel)}) ON DUPLICATE KEY UPDATE value = VALUES(value)`;
          }
        } catch (e) { console.error('revised mark note failed:', e.message); }
      }
      auditNote(u.name, u.role, 'CORRECTION', r.kind === 'marks' ? 'exam-results' : r.kind, existing.id, 'approved correction requested by ' + r.requested_by + ': ' + r.old_value + ' -> ' + r.new_value + ' (' + String(r.reason).slice(0, 150) + ')', null);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    console.error('correction-requests error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

app.get('/api/audit-log', async (req, res) => {
  // Admin only — the log names every user and every record they changed.
  if (!req.authUser || req.authUser.role !== 'Admin') return res.status(403).json({ error: 'Only an Admin can view the audit log.' });
  try {
    const { where, params } = auditFilters(req.query);
    const csv = req.query.format === 'csv';
    const limit = csv ? 5000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
    const before = parseInt(req.query.before, 10);
    const w = [...where], p = [...params];
    if (Number.isFinite(before) && !csv) { p.push(before); w.push('id < $' + p.length); }
    const rows = await sql.query(`SELECT id, actor_name, actor_role, method, resource, record_id, detail, ip, created_at FROM audit_log ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT ${limit + (csv ? 0 : 1)}`, p);
    if (csv) {
      const head = ['When', 'Who', 'Role', 'Action', 'Where', 'Record', 'Details', 'IP address'];
      const lines = [head.join(',')].concat(rows.map(r => [r.created_at, r.actor_name, r.actor_role, r.method, r.resource, r.record_id, r.detail, r.ip].map(csvCell).join(',')));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-trail.csv"');
      auditNote(req.authUser.name, req.authUser.role, 'AUDIT_EXPORT', 'audit_log', null, rows.length + ' rows exported', clientIp(req));
      return res.status(200).send('﻿' + lines.join('\r\n'));
    }
    const hasMore = rows.length > limit;
    return res.status(200).json({ rows: rows.slice(0, limit), hasMore });
  } catch (err) {
    console.error('audit-log fetch error:', err);
    return res.status(500).json({ error: 'Could not load the audit log.' });
  }
});

// The one write this app accepts from a completely anonymous caller. Every
// other POST/PUT in the app is reached only through the ERP's own UI, used
// by staff who are (for now) trusted the moment they're on the login
// screen — but this one is open to anyone who can reach the public school
// website, logged in or not. A short server-side sanity check here, in
// addition to the 20kb body-size cap above, means a bad actor can't stuff
// oversized or missing-field junk straight into the admissions pipeline.
const ADMISSION_INQUIRY_FIELD_LIMITS = {
  studentName: 120, parentName: 120, parentEmail: 160, parentPhone: 40, applyingGrade: 40, notes: 2000,
};
function validateAdmissionInquiry(body) {
  if (!body || typeof body !== 'object') return 'Invalid submission.';
  // The id is meant to be an opaque token, and index.html's admin view
  // later drops it, unescaped, inside an onclick="...('<id>')" attribute —
  // so anything containing a quote, angle bracket, backtick or backslash is
  // rejected here, since a legitimate auto-generated id never needs one.
  // This is deliberately a blocklist of the dangerous characters rather
  // than an allowlist of an assumed id format, since the public website
  // that generates these ids is a separate project this session can't see
  // the source of — a blocklist can't reject a legitimate historical id
  // whose exact shape isn't known here, while an allowlist could.
  if (!body.id || typeof body.id !== 'string' || body.id.length > 200 || /['"<>`\\]/.test(body.id)) {
    return 'Missing or invalid id.';
  }
  if (!body.parentName || !body.studentName) return 'Parent name and student name are required.';
  for (const [field, max] of Object.entries(ADMISSION_INQUIRY_FIELD_LIMITS)) {
    const v = body[field];
    if (v != null && String(v).length > max) return `${field} is too long.`;
  }
  return null;
}

// ---------- Main API route ----------
// This one route replaces the old api/[resource].js dynamic file — same
// logic, just reading the resource name from Express's route parameter
// (req.params.resource) instead of Vercel's automatic req.query.resource.
app.all('/api/:resource', async (req, res) => {
  const { resource } = req.params;
  // Log every write centrally, right here, instead of inside each of the
  // individual handlers below (handleUsers, handleSimple, handleHybrid,
  // handleSubjects, ...) — one place to get right instead of N, and any
  // future resource added to this dispatcher is covered automatically.
  // Logged from res.on('finish') so this reflects what actually happened:
  // a validation error or a DB failure further down still ends the
  // request with a 4xx/5xx and produces no log entry, same as if the
  // write had never been attempted.
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
    // req.authUser now comes from a verified session (see the auth
    // middleware above) for every write except the public, unauthenticated
    // admission-inquiries submission — trust that over the client-supplied
    // x-actor-name/x-actor-role headers whenever it's present, since those
    // headers are just whatever the browser said and were never actually
    // checked against who was logged in.
    const actorName = req.authUser ? req.authUser.name : (decodeHeaderValue(req.headers['x-actor-name']) || '(unknown)');
    const actorRole = req.authUser ? req.authUser.role : (decodeHeaderValue(req.headers['x-actor-role']) || '');
    const recordId = (req.body && req.body.id) || req.query.id || null;
    // A soft-delete restore travels over the wire as a PUT (see handleUsers
    // / handleHybrid below) but reads far more clearly in the audit trail
    // under its own verb than lumped in with ordinary edits.
    const auditMethod = (req.method === 'PUT' && req.query.restore === '1') ? 'RESTORE' : req.method;
    const newEnquiry = resource === 'admission-inquiries' && req.method === 'POST' && req.body && typeof req.body === 'object' ? { id: String(req.body.id || ''), student: String(req.body.studentName || '').slice(0, 80), parent: String(req.body.parentName || '').slice(0, 80), phone: String(req.body.parentPhone || '').slice(0, 40), grade: String(req.body.applyingGrade || '').slice(0, 40) } : null;
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      auditNote(actorName, actorRole, auditMethod, resource, recordId ? String(recordId) : null, null, null);
      if (newEnquiry && newEnquiry.id) insertNotificationEventIfNew('inq', 'enquiry_alert', newEnquiry.id).then(isNew => {
        if (isNew) alertOffice({ title: 'New admission enquiry', body: `${newEnquiry.student}${newEnquiry.grade ? ' · ' + newEnquiry.grade : ''} — parent ${newEnquiry.parent}${newEnquiry.phone ? ', ' + newEnquiry.phone : ''}`, tag: 'enquiry-new', url: '/?view=websiteinquiries' });
      }).catch(() => {});
    });
  }
  try {
    // CORS (above) only stops a BROWSER from calling this cross-origin —
    // it does nothing against a direct request from curl, a script, or
    // any other non-browser caller, and this app has no server-side auth
    // yet (see the security review) that would otherwise close that gap.
    // So this check runs for PUT too, not just the POST the public form
    // itself is meant to send.
    if (resource === 'admission-inquiries' && (req.method === 'POST' || req.method === 'PUT')) {
      const validationError = validateAdmissionInquiry(req.body);
      if (validationError) return res.status(400).json({ error: validationError });
    }
    // 'users' controls who can log in — hard-locked to the built-in Admin
    // role, unconditionally, mirroring LOCKED_ADMIN_ONLY_PAGES on the client.
    // No override, saved or otherwise, can ever widen this.
    if (resource === 'users' && (!req.authUser || req.authUser.role !== 'Admin')) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    // 'roles' (custom_roles — the saved Roles & Permissions overrides) is
    // writable by Admin only, same as 'users' — but every logged-in role,
    // not just Admin, needs to READ it: index.html's loadCustomRoles() /
    // findRoleOverride() fetch this same list on every login to work out
    // which sidebar links THEIR OWN role is actually allowed, so a non-Admin
    // blocked from GET here silently fell back to the hardcoded default
    // permission set for their role — making any customization an admin
    // saved in Roles & Permissions invisible to that role's own login, no
    // matter how many times they reloaded or which device they used. The
    // response is just {id, name, permissions} per role (no user records,
    // no credentials), so reading it carries none of the risk writing it
    // would.
    if (resource === 'roles' && req.method !== 'GET' && (!req.authUser || req.authUser.role !== 'Admin')) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    // A Student/Parent self-service login has no reason to see the whole
    // roster — and 'admissions' (below) is a staff module they'll never be
    // granted — but the entire "My Portal" self-service view depends on
    // fetching /api/students and finding its own linked record client-side
    // (see myProfileStudent() in index.html). Without this carve-out, every
    // Student/Parent login hit the 'admissions' check below, got a 403, and
    // silently fell back to whatever this browser's own localStorage
    // happened to have cached (empty on a fresh browser/device) — showing
    // "No student linked to this login yet" even though the link is correct
    // in the database. Scoped narrowly on purpose: only a GET, and only that
    // login's own single linked record, never the full roster and never a
    // write — everything else for 'students' still goes through the normal
    // 'admissions' gate right below.
    if (resource === 'comms-messages' && req.method === 'GET') return await handleCommsMessagesRead(req, res);
    if (resource === 'comms-messages' && req.method !== 'GET' && req.authUser && await needsMessageApproval(req)) return res.status(403).json({ error: 'Your messages go to the Admin or Principal for approval first. Use Send for approval on the Compose tab.' });
    if (resource === 'comms-messages' && (req.method === 'POST' || req.method === 'PUT') && req.authUser && req.authUser.role === 'Teacher' && !(await teacherNoticeOk(req.authUser.id, req.body || {}))) {
      return res.status(403).json({ error: TEACHER_NOTICE_MSG });
    }
    if (resource === 'comms-messages' && (req.method === 'POST' || req.method === 'PUT') && req.authUser && noticeIsWebsite(req.body || {}) && !(await canPublishToWebsite(req.authUser.role))) {
      return res.status(403).json({ error: 'You do not have permission to publish notices to the public website.' });
    }
    if (resource === 'students' && req.method === 'GET' && req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const student = await getLinkedStudent(req.authUser.id);
      return res.status(200).json(student ? [studentMediaLight(hybridToAppShape(student, HYBRID_RESOURCES.students.core))] : []);
    }
    // See PARENT_OWN_RECORD_RESOURCES above — the same self-service carve-out
    // as 'students', for every other per-student table "My Portal" reads
    // (Fees and Marks). Scoped by student_id so this never returns anyone
    // else's payments, discounts, extra fees, exam results, or attendance.
    if (req.method === 'GET' && req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role) && PARENT_OWN_RECORD_RESOURCES[resource]) {
      const student = await getLinkedStudent(req.authUser.id);
      if (!student) return res.status(200).json([]);
      const { table, fields } = PARENT_OWN_RECORD_RESOURCES[resource];
      let rows = await sql.query(`SELECT * FROM ${table} WHERE student_id = $1 ORDER BY created_at ASC`, [student.id]);
      if (resource === 'exam-results') {
        const rel = await readExamReleases();
        const cn = student.class_name || (student.core && student.core.class_name) || (await linkedStudentClass(req.authUser.id)).className || '';
        rows = rows.filter(r => examIsReleased(rel, r.exam_id, cn));
      }
      return res.status(200).json(rows.map(r => simpleToAppShape(r, fields())));
    }
    // A Teacher's access to the student roster ('admissions') can be turned
    // off entirely by an admin via Roles & Permissions — and when it is,
    // that otherwise 403s /api/students outright for every Teacher login
    // and leaves Attendance and Marks Entry with an empty roster for EVERY
    // class, including their own, since both screens resolve "who's in
    // this class" from this same endpoint. That 'admissions' toggle is
    // about the full roster-management screen (add/edit/delete any
    // student) — a Teacher still needs to see the students in the specific
    // classes they're allotted to, same as they can already see those
    // classes' attendance and marks. So regardless of how 'admissions' is
    // set, a GET here for a Teacher login always returns just the students
    // in their homeroom class and/or the class/sections of the subjects
    // they're assigned to teach — see getTeacherScope above — never the
    // rest of the school's roster, and never a write (adding/editing a
    // student still goes through the normal 'admissions' permission).
    // A Teacher login may read staff attendance and the holiday list but never change them (staff attendance feeds payroll).
    if (req.authUser && req.authUser.role === 'Teacher' && ['staff-attendance', 'holidays'].includes(resource) && req.method !== 'GET') {
      return res.status(403).json({ error: 'Only the office can change staff attendance and holidays.' });
    }
    if (resource === 'students' && req.method === 'GET' && req.authUser && req.authUser.role === 'Teacher') {
      const scope = await getTeacherScope(req.authUser.id);
      const pairs = [];
      if (scope.classTeacherOf) pairs.push(scope.classTeacherOf);
      scope.subjectSections.forEach(ss => {
        if (!pairs.some(p => p.className === ss.className && p.section === ss.section)) {
          pairs.push({ className: ss.className, section: ss.section });
        }
      });
      if (!pairs.length) return res.status(200).json([]);
      const rows = await sql`SELECT * FROM students WHERE deleted_at IS NULL`;
      const filtered = rows.filter(r => pairs.some(p => p.className === r.class_name && p.section === r.section));
      const tpVis = (await teacherPortalSettings()).visibility;
      return res.status(200).json(filtered.map(r => tpStripStudent(studentMediaLight(hybridToAppShape(r, HYBRID_RESOURCES.students.core)), tpVis)));
    }
    // A Teacher login only ever gets to see or touch attendance for the one
    // class they're the Class Teacher of, and exam marks for the
    // subject+section combinations they're the assigned Subject Teacher
    // for — see getTeacherScope above. Reads are scoped down to that (never
    // a 403 — an empty result, same spirit as the Parent carve-outs above),
    // writes are checked against the specific student/subject in the
    // request and rejected outright if it falls outside their duties. This
    // runs before the blanket 'attendance'/'exams'/'result' module check
    // below because that check only knows the Teacher role can touch these
    // modules at all, not which class/subject. Admin/Principal never hit
    // this — MANAGEMENT_ROLES-only pages aside, checkModuleAccess already
    // lets them through everything unconditionally.
    if (req.authUser && req.authUser.role === 'Teacher' && resource === 'homework-items' && ['POST', 'PUT', 'DELETE'].includes(req.method)) {
      const scope = await getTeacherScope(req.authUser.id);
      const b = req.body || {};
      let ok = true;
      if (req.method !== 'DELETE') ok = await teacherMayTeach(scope, { subject: b.subject, className: b.className, section: b.section });
      if (ok && req.method !== 'POST') {
        const id = req.method === 'DELETE' ? req.query.id : b.id;
        const ex = id ? await sql`SELECT class_name, section, subject FROM homework_items WHERE id = ${id}` : [];
        if (ex.length) ok = await teacherMayTeach(scope, { subject: ex[0].subject, className: ex[0].class_name, section: ex[0].section });
        else if (req.method === 'DELETE') ok = false;
      }
      if (!ok) return res.status(403).json({ error: 'You can only manage homework for a class and subject you are assigned to teach.' });
      if (req.method !== 'DELETE' && await tpBlocked(req, res, 'homework', 'Homework')) return;
    }
    if (req.authUser && req.authUser.role === 'Teacher' && (resource === 'attendance' || resource === 'exam-results')) {
      const scope = await getTeacherScope(req.authUser.id);
      if (resource === 'attendance') {
        if (req.method === 'GET') {
          if (!scope.classTeacherOf) return res.status(200).json([]);
          const studentRows = await sql`SELECT id FROM students WHERE class_name = ${scope.classTeacherOf.className} AND section = ${scope.classTeacherOf.section}`;
          const ids = studentRows.map(s => s.id);
          if (!ids.length) return res.status(200).json([]);
          const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
          const rows = await sql.query(`SELECT *, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age_sec FROM attendance_records WHERE student_id IN (${placeholders}) ORDER BY created_at ASC`, ids);
          return res.status(200).json(addEditLeft(rows, rows.map(r => simpleToAppShape(r, SIMPLE_RESOURCES.attendance.fields)), await attendanceGraceMinutes()));
        }
        if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
          let targetStudentId = (req.body || {}).studentId || null;
          if (req.method === 'DELETE') {
            const { id } = req.query;
            const existing = id ? await sql`SELECT student_id FROM attendance_records WHERE id = ${id}` : [];
            targetStudentId = existing.length ? existing[0].student_id : null;
          }
          const inScope = targetStudentId && scope.classTeacherOf &&
            (await sql`SELECT 1 FROM students WHERE id = ${targetStudentId} AND class_name = ${scope.classTeacherOf.className} AND section = ${scope.classTeacherOf.section}`).length > 0;
          if (!inScope) return res.status(403).json({ error: 'You can only manage attendance for your own homeroom class.' });
          const tpBack = (await teacherPortalSettings()).windows.attendanceBackDays;
          if (tpBack !== null) {
            let tpDate = (req.body || {}).date;
            if (req.method === 'DELETE') { const ex2 = req.query.id ? await sql`SELECT date FROM attendance_records WHERE id = ${req.query.id}` : []; tpDate = ex2.length ? ex2[0].date : null; }
            if (tpDate && tpDaysBetween(todayInSchoolTz(), tpDate) > tpBack) return res.status(403).json({ error: tpBack === 0 ? 'The school allows teachers to mark or change attendance for today only.' : `The school allows teachers to mark or change attendance only for the last ${tpBack} day${tpBack === 1 ? '' : 's'}. Please ask the Admin or Principal.`, code: 'ATTENDANCE_WINDOW' });
          }
        }
      }
      if (resource === 'exam-results') {
        const isMySubjectSection = (subject, className, section) =>
          scope.subjectSections.some(ss => ss.subject === subject && ss.className === className && ss.section === section);
        if (req.method === 'GET') {
          const tpAllMarks = (await teacherPortalSettings()).visibility.classTeacherSeesAllMarks;
          if (!scope.subjectSections.length && !(tpAllMarks && scope.classTeacherOf)) return res.status(200).json([]);
          const allRows = await sql`SELECT * FROM exam_results FORCE INDEX (idx_exam_results_created_at) ORDER BY created_at ASC`;
          const studentIds = [...new Set(allRows.map(r => r.student_id))];
          const classMap = await studentClassMap(studentIds);
          const filtered = allRows.filter(r => {
            const cls = classMap[r.student_id];
            if (cls && isMySubjectSection(r.subject, cls.className, cls.section)) return true;
            return !!(cls && tpAllMarks && scope.classTeacherOf && cls.className === scope.classTeacherOf.className && cls.section === scope.classTeacherOf.section);
          });
          return res.status(200).json(filtered.map(r => simpleToAppShape(r, SIMPLE_RESOURCES['exam-results'].fields)));
        }
        if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
          let targetStudentId, targetSubject;
          if (req.method === 'DELETE') {
            const { id } = req.query;
            const existing = id ? await sql`SELECT student_id, subject FROM exam_results WHERE id = ${id}` : [];
            targetStudentId = existing.length ? existing[0].student_id : null;
            targetSubject = existing.length ? existing[0].subject : null;
          } else {
            targetStudentId = (req.body || {}).studentId || null;
            targetSubject = (req.body || {}).subject || null;
          }
          const cls = targetStudentId ? (await studentClassMap([targetStudentId]))[targetStudentId] : null;
          const inScope = cls && targetSubject && isMySubjectSection(targetSubject, cls.className, cls.section);
          if (!inScope) return res.status(403).json({ error: 'You can only enter marks for a class/subject you are assigned to teach.' });
          if ((await teacherPortalSettings()).windows.marksLockAfterRelease) {
            let tpExam = (req.body || {}).examId;
            if (req.method === 'DELETE') { const ex3 = req.query.id ? await sql`SELECT exam_id FROM exam_results WHERE id = ${req.query.id}` : []; tpExam = ex3.length ? ex3[0].exam_id : null; }
            const tpRel = await readExamReleases();
            if (tpExam && tpRel && examIsReleased(tpRel, tpExam, cls.className)) {
              // Admin's "previous exams" switch: a teacher may still fill a BLANK mark (late joiners); existing marks stay locked.
              let lateOk = false;
              if (req.method === 'POST' && (await marksLateEntryOn())) {
                const b3 = req.body || {};
                const ex4 = await sql`SELECT id FROM exam_results WHERE exam_id = ${tpExam} AND student_id = ${b3.studentId} AND subject = ${b3.subject}`;
                lateOk = !ex4.length;
              }
              if (!lateOk) return res.status(403).json({ error: 'These marks are already released to students, so they are locked for teachers. Please ask the Admin or Principal to change them.', code: 'MARKS_LOCKED' });
            }
          }
        }
      }
    }
    // A Teacher login has no 'staff' module access — that's the Staff
    // directory, a separate concern — but the class/subject-teacher duty
    // scoping just above (and myTeacherScope() on the client) both need
    // every staff record's linkedUserId/classTeacherClass/classTeacherSection
    // just to work at all: resolving "which staff record is me" and,
    // elsewhere in the app, "who is the Class Teacher of this student's
    // section." Without this, a Teacher's own classTeacherClass lookup
    // silently comes back empty and their homeroom class never appears —
    // which is exactly the bug this carve-out fixes. It exposes only that
    // narrow, non-sensitive scheduling subset for every OTHER staff
    // member — never a colleague's phone, address, salary, or any other
    // personal field that might live in their `extra` — while the caller's
    // own record still comes back in full (their own data, nothing to
    // protect it from).
    if (req.method === 'GET' && resource === 'staff' && req.authUser && req.authUser.role === 'Teacher') {
      const rows = await sql`SELECT * FROM staff FORCE INDEX (idx_staff_created_at) ORDER BY created_at ASC`;
      return res.status(200).json(rows.map(r => {
        const shapedCore = {};
        HYBRID_RESOURCES.staff.core.forEach(f => { shapedCore[f.app] = r[f.col]; });
        const extra = r.extra || {};
        if (extra.linkedUserId === req.authUser.id) return staffMediaLight({ ...shapedCore, ...extra });
        const safeExtra = {};
        if (extra.classTeacherClass !== undefined) safeExtra.classTeacherClass = extra.classTeacherClass;
        if (extra.classTeacherSection !== undefined) safeExtra.classTeacherSection = extra.classTeacherSection;
        if (extra.linkedUserId !== undefined) safeExtra.linkedUserId = extra.linkedUserId;
        return { ...shapedCore, ...safeExtra };
      }));
    }
    // A Student/Parent login needs to know WHO the class teacher and the subject teachers are (name, designation,
    // photo) to show "Class Teacher" / "Contact a Teacher" and the timetable. Without this the staff list came back
    // 403, so the portal showed "not assigned" for everyone. Only that narrow subset goes out: no salary, address,
    // ID numbers or personal fields. Phone and email go out only for the class teacher of the student's OWN section.
    if (req.method === 'GET' && resource === 'staff' && req.authUser && PARENT_LOGIN_ROLES.includes(req.authUser.role)) {
      const cls = await linkedStudentClass(req.authUser.id);
      const rows = await sql`SELECT * FROM staff FORCE INDEX (idx_staff_created_at) ORDER BY created_at ASC`;
      return res.status(200).json(rows.map(r => {
        const shaped = {};
        HYBRID_RESOURCES.staff.core.forEach(f => { shaped[f.app] = r[f.col]; });
        const extra = r.extra || {};
        const out = { id: shaped.id, firstName: shaped.firstName, lastName: shaped.lastName, designation: shaped.designation, department: shaped.department, status: shaped.status };
        if (extra.classTeacherClass !== undefined) out.classTeacherClass = extra.classTeacherClass;
        if (extra.classTeacherSection !== undefined) out.classTeacherSection = extra.classTeacherSection;
        if (extra.photo) out.photo = extra.photo;
        const mine = cls.className && extra.classTeacherClass === cls.className && extra.classTeacherSection === cls.section;
        if (mine) { out.phone = extra.phone || ''; out.email = extra.email || ''; }
        return staffMediaLight(out);
      }));
    }
    // Roles & Permissions enforcement (see the block above HYBRID_RESOURCES):
    // a resource mapped here 403s for a role that the admin has explicitly
    // denied that module to; anything unmapped is unaffected. A
    // Student/Parent login reading one of PARENT_SHARED_REFERENCE_RESOURCES
    // (see above) skips this — there's nothing per-student to leak in a fee
    // schedule, an exam's dates, or the subject list, and the self-service
    // portal can't work correctly without being able to read them.
    // A Teacher always needs to READ the subject list (names, classes, sections, who teaches what): the app works out
    // "the subjects I teach" from it for Attendance, Marks, Homework and Syllabus. It is shared reference data, so
    // reading it does not depend on the Subjects module being switched on. Adding, changing or deleting subjects
    // still follows the Subjects permission.
    const parentSharedBypass = req.method === 'GET' && req.authUser && ((PARENT_LOGIN_ROLES.includes(req.authUser.role) && PARENT_SHARED_REFERENCE_RESOURCES.includes(resource)) || (req.authUser.role === 'Teacher' && resource === 'subjects'));
    if (RESOURCE_TO_MODULE[resource]) {
      // Plan gating (see checkPlanModuleAccess above) applies regardless of
      // role — including Admin and the parent/student shared-reference
      // bypass — since it's about what the school paid for, not who's asking.
      const planOk = await checkPlanModuleAccess(req, res, RESOURCE_TO_MODULE[resource]);
      if (!planOk) return;
    }
    if (RESOURCE_TO_MODULE[resource] && !parentSharedBypass) {
      const allowed = await checkModuleAccess(req, res, RESOURCE_TO_MODULE[resource]);
      if (!allowed) return; // checkModuleAccess already sent the 403
    }
    // 'users' is also in SIMPLE_RESOURCES (its column/field list is reused
    // by handleUsers above), but takes its own dedicated handler instead of
    // the generic one because of the password rules described there.
    if (resource === 'users') return await handleUsers(req, res);
    if (resource === 'deletion-requests') return await handleDeletionRequests(req, res);
    // Not listed in RESOURCE_TO_MODULE above — deliberately unrestricted by
    // the 'staff' module permission (that permission is really "can manage
    // HR/payroll records", which most Teacher/Staff logins won't have and
    // shouldn't need just to apply for their own leave). The handler itself
    // already scopes GET/POST to the caller's own linked staff record and
    // gates PUT (approve/reject) to MANAGEMENT_ROLES, so no extra module
    // gate is needed here.
    if (resource === 'staff-leave-requests') return await handleStaffLeaveRequests(req, res);
    if (resource === 'certificates') return await handleCertificates(req, res);
    if (resource === 'homework-items') return await handleHomeworkItems(req, res);
    // One-step bulk cleanup for the "Find Duplicate Students" view — see
    // handleDeleteDuplicateStudents' own comment for why this exists
    // alongside (never instead of) the 3-step deletion-request flow above.
    // Checked before the generic HYBRID_RESOURCES dispatch below, since
    // 'students' is also a hybrid resource and would otherwise route this
    // POST into handleHybrid's normal create/update branch.
    if (resource === 'students' && req.method === 'POST' && req.query.action === 'delete-duplicates') {
      return await handleDeleteDuplicateStudents(req, res);
    }
    // Belt-and-braces alongside the client-side block in renderAttRoster:
    // school policy is that attendance isn't taken on a holiday, so refuse a
    // write here too rather than trusting every caller of this generic
    // resource endpoint to have applied that rule client-side first.
    if (await enforceRecordLock(req, res, resource)) return;
    if (await enforceDateLock(req, res, resource)) return;
    if (await enforceAcctControls(req, res, resource)) return;
    if (resource === 'attendance' && (req.method === 'POST' || req.method === 'PUT')) {
      const dateStr = req.body && req.body.date;
      if (dateStr) {
        const isHoliday = (await sql`SELECT 1 FROM holidays WHERE date = ${dateStr} LIMIT 1`).length > 0;
        if (isHoliday) return res.status(400).json({ error: "Attendance isn't taken on a holiday." });
      }
    }
    if (SIMPLE_RESOURCES[resource]) return await handleSimple(req, res, SIMPLE_RESOURCES[resource], resource);
    if (HYBRID_RESOURCES[resource]) return await handleHybrid(req, res, HYBRID_RESOURCES[resource]);
    if (resource === 'subjects') return await handleSubjects(req, res);
    if (resource === 'exam-defs') return await handleExamDefs(req, res);
    if (resource === 'roles') return await handleRoles(req, res);
    if (resource === 'fee-structure') return await handleFeeStructure(req, res);
    if (resource === 'attendance-settings') return await handleAttendanceSettings(req, res);
    if (resource === 'school-info') return await handleSchoolInfo(req, res);
    return res.status(404).json({ error: `Unknown resource: ${resource}` });
  } catch (err) {
    console.error(`${resource} API error:`, err);
    reportVendorError(err, { route: req.path });
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
});

// A request body that's still too large (bigger than the 25mb limit above)
// or isn't valid JSON reaches here as an error instead of a route handler.
// Without this, Express's default error page is a raw HTML blob with a 413
// or 400 status — the frontend's fetch calls now check response.ok (see
// index.html), so they need a real JSON body to work with, and a person
// checking the browser's Network tab gets an actual explanation instead of
// a wall of HTML.
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'That upload is too large. Try a smaller photo or file.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed request.' });
  }
  if (err) {
    console.error('Unhandled error:', err);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
  next();
});

// ---------- Serve the ERP itself ----------
// Put your ERP's index.html (and any other static assets) in the "public"
// folder next to this file — Express serves it directly, same origin as
// the API, so the frontend's existing fetch('/api/...') calls just work.
// The HTML shell must always revalidate with the server on every load —
// every trace of this app's code lives inline in index.html, so a stale
// cached copy of it means stale JS too, no matter how many times the page
// itself gets refreshed. Everything ELSE (icons, manifest.json) can still
// use the browser's normal caching — only index.html is forced to check
// back, and ETag/Last-Modified still make that check a cheap 304 when
// nothing actually changed, so this doesn't mean re-downloading the whole
// file on every visit, just never trusting a copy without asking first.
//
// The no-cache header below is what the APP intends, but it only binds this
// Node process — a hosting platform's own edge/CDN layer in front of it can
// (and on GoDaddy's "airoapp" preview/live hosting, does) apply its OWN
// default long-lived cache policy to recognizable static file types like
// .js, overriding whatever Cache-Control this server sends. That's exactly
// what made the Oct 2026 "Extra Fees Collected" deploy invisible on a
// browser that had already loaded the ERP before: the server was correctly
// serving the new module file, but the edge cache kept handing out a
// month-old copy under the SAME url regardless.
//
// The fix that survives an edge cache we don't control: never ask the same
// URL to change its meaning. APP_BUILD is a fresh value every time this
// process starts (i.e. every deploy/restart), and every module <script src>
// in index.html gets "?v=<APP_BUILD>" appended when the shell is served.
// index.html itself is never cached (see above), so every visitor's next
// page load immediately asks for the NEW versioned urls — a request no
// cache (browser or CDN) has ever seen before, so it can only be answered
// by hitting this server fresh. The old, unversioned-request cache entries
// are simply never asked for again; they age out on their own instead of
// needing to be invalidated.
const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');
// APP_BUILD is a fingerprint of the app's own files, not of the moment the server started. A restart that
// changes nothing therefore keeps the same script urls, so phones that already have them keep using their saved
// copies (a big saving on slow connections); any real change to index.html or a module gives new urls at once.
const APP_BUILD = (() => {
  try {
    const h = crypto.createHash('sha1');
    h.update(fs.readFileSync(INDEX_HTML_PATH));
    const dir = path.join(__dirname, 'public', 'modules');
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js')).sort()) { h.update(f); h.update(fs.readFileSync(path.join(dir, f))); }
    return h.digest('hex').slice(0, 12);
  } catch (e) { return String(Date.now()); }
})();
function renderIndexHtml(){
  const raw = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  // An add-on's script tag is left out of the page for a school that does not have the add-on, so the browser never asks for it
  // (a refused script could otherwise be remembered by a cache in front of the app and still be missing after the add-on is switched on).
  const closed = ADDONS.filter(ad => !addonOn(ad.id)).flatMap(ad => ad.scripts);
  const page = closed.length ? raw.replace(/<script src="modules\/([^"]+\.js)"><\/script>[ \t]*\r?\n?/g, (m, f) => (closed.includes(f) ? '' : m)) : raw;
  return page.replace(/(<script src="modules\/[^"]+\.js)(")/g, `$1?v=${APP_BUILD}$2`);
}
// gzip for the big static files. The ~2 MB of module JavaScript and the 370 KB
// shell page were going out uncompressed, which is most of the wait on a slow
// connection when the ERP first opens (and again after every publish). Built-in
// zlib only (no new dependency), compressed once per file version and cached.
const _gzCache = new Map();
function acceptsGzip(req){ return /\bgzip\b/.test(String(req.headers['accept-encoding'] || '')); }
function sendGzipped(req, res, key, version, contentType, getBuffer, immutable){
  // A script asked for WITH its version stamp (?v=...) can never change under that url, so the phone may keep it
  // for a year without asking again. Asked for without the stamp, it is always re-checked.
  res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache, must-revalidate');
  res.setHeader('Vary', 'Accept-Encoding');
  res.type(contentType);
  let hit = _gzCache.get(key);
  if (!hit || hit.version !== version) {
    const raw = getBuffer();
    hit = { version, raw, gz: zlib.gzipSync(raw, { level: 6 }), etag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 20) + '"' };
    _gzCache.set(key, hit);
  }
  res.setHeader('ETag', hit.etag);
  if (req.headers['if-none-match'] === hit.etag) return res.status(304).end();
  if (acceptsGzip(req)) { res.setHeader('Content-Encoding', 'gzip'); return res.end(hit.gz); }
  return res.end(hit.raw);
}
function sendIndexHtml(res, req){
  if (req) return sendGzipped(req, res, 'index.html', APP_BUILD + '|' + ADDONS.filter(ad => !addonOn(ad.id)).map(ad => ad.id).join(','), 'html', () => Buffer.from(renderIndexHtml(), 'utf8'));
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.type('html').send(renderIndexHtml());
}
// Module scripts: served here (before express.static) so they can be gzipped.
app.get(/^\/modules\/([A-Za-z0-9._-]+\.js)$/, (req, res, next) => {
  // An add-on's screen is sent only to a school that has the add-on.
  { const ad = addonForScript(req.params[0]); if (ad && !addonOn(ad.id)) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).type('text/plain').send('Not included in this school\'s plan.'); } }
  const file = path.join(__dirname, 'public', 'modules', req.params[0]);
  let st;
  try { st = fs.statSync(file); } catch (e) { return next(); }
  if (!st.isFile()) return next();
  return sendGzipped(req, res, file, st.mtimeMs + ':' + st.size, 'application/javascript', () => fs.readFileSync(file), String(req.query.v || '') === APP_BUILD);
});
// The service worker is kept in public/sw-v2.js and answered here as /sw.js. (The hosting copy of public/sw.js was stuck on an
// old version, so the current worker lives under a new file name.) Same headers as before: always asked for fresh.
app.get('/sw.js', (req, res, next) => {
  const file = path.join(__dirname, 'public', 'sw-v2.js');
  if (!fs.existsSync(file)) return next();
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  return res.type('application/javascript').send(fs.readFileSync(file, 'utf8'));
});
app.use(express.static(path.join(__dirname, 'public'), {
  // 'allow' (not the Express default 'ignore') so /.well-known/assetlinks.json
  // is actually servable — that file is how the Android app (a Trusted Web
  // Activity) proves it's allowed to open this site without a browser URL bar.
  dotfiles: 'allow',
  // index.html is served through sendIndexHtml() below instead (it needs
  // the module urls rewritten with the cache-busting query string above),
  // so the static middleware must never hand out the raw, unrewritten file
  // for '/' or an explicit '/index.html' request.
  index: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
    // The app's JS used to be entirely inline inside index.html, so the
    // no-cache rule above was enough to guarantee every fix reached every
    // browser on the next load. Now that the same code is split into
    // public/modules/*.js (loaded via <script src>), those files need the
    // SAME no-cache treatment — otherwise a browser (or an intermediate
    // cache/CDN) could keep serving an old, already-fixed-elsewhere module
    // file indefinitely, which would look exactly like the "stale tab"
    // confusion we've hit before, just caused by HTTP caching instead of an
    // open tab. ETag/Last-Modified still make the revalidation a cheap 304
    // when nothing changed, so this doesn't mean re-downloading on every
    // visit — just never trusting a cached copy without asking first.
    // Belt-and-braces alongside the cache-busted "?v=" query string above:
    // that handles a CDN that ignores this header for .js files, this
    // handles any path that fetches a module file WITHOUT the query string
    // (e.g. a stale already-open tab re-requesting its own old <script src>).
    if (filePath.includes(path.join('public', 'modules') + path.sep) && filePath.endsWith('.js')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  },
}));
app.get(['/', '/index.html'], (req, res) => {
  sendIndexHtml(res, req);
});
app.get(/.*/, (req, res) => {
  sendIndexHtml(res, req);
});

const PORT = process.env.PORT || 3000;
// Diagnostic logging around the bind itself: on GoDaddy's platform, three
// separate deploy/restart attempts each ran this whole file successfully
// end to end (database schema created, admin seeded, "Database
// initialization complete." logged) — yet "Server running on port ..."
// below never appeared in the platform's own runtime logs, and the
// platform kept reporting the app as unhealthy/not ready. That's
// unexplained by anything in this file: locally, the exact same code binds
// and starts answering requests within ~3 seconds, well before the
// database step even finishes. The two lines bracketing the call below,
// plus the explicit 'error' handler (a failed bind — EADDRINUSE, EACCES,
// a bad PORT value — otherwise surfaces as an unhandled 'error' event, not
// necessarily a clearly-logged one), are here to pin down, on the next
// deploy, whether this line is even reached, and if so, whether the bind
// itself is failing with a specific OS error instead of silently hanging.
console.log(`Binding to port ${PORT} (process.env.PORT was ${JSON.stringify(process.env.PORT)})...`);
const httpServer = app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
// ---- Demo install only (DEMO_MODE=true): load the sample school if the database is empty,
// and reload it every night at 02:00 IST so the demo never drifts. Does nothing on a real school.
if (DEMO_MODE) {
  let seeding = false, lastNightly = '';
  // Re-load the sample school whenever demo/seed-demo.mjs changes (its fingerprint is kept in kv_store).
  const seedFingerprint = async () => {
    const { createHash } = await import('node:crypto'); const fs = await import('node:fs');
    return createHash('sha256').update(fs.readFileSync(new URL('./demo/seed-demo.mjs', import.meta.url))).digest('hex').slice(0, 16);
  };
  const markSeeded = async () => {
    const h = await seedFingerprint();
    await sql`INSERT INTO kv_store (\`key\`, value) VALUES ('demo-seed-version', ${JSON.stringify(h)}) ON DUPLICATE KEY UPDATE value = VALUES(value)`;
  };
  const runDemoSeed = () => {
    if (seeding) return; seeding = true;
    // Run the seed inside this process, calling the app directly (no network):
    // the hosting sandbox refuses a connection from the app to its own port (EACCES).
    import('light-my-request').then(async ({ default: inject }) => {
      globalThis.__demoFetch = async (url, opts = {}) => {
        const u = new URL(url);
        const r = await inject(app, { method: opts.method || 'GET', url: u.pathname + u.search, headers: opts.headers || {}, payload: opts.body });
        const h = new Headers();
        for (const [k, v] of Object.entries(r.headers)) { if (Array.isArray(v)) v.forEach(x => h.append(k, x)); else if (v !== undefined) h.set(k, String(v)); }
        return new Response([204, 304].includes(r.statusCode) ? null : r.payload, { status: r.statusCode, headers: h });
      };
      const mod = await import('./demo/seed-demo.mjs?run=' + Date.now());
      await mod.finished;
      await markSeeded();
      console.log('Demo seed finished OK');
    }).catch(e => console.error('SEED FAILED:', e && e.message, e && e.cause ? '(cause: ' + (e.cause.code || e.cause.message) + ')' : ''))
      .finally(() => { seeding = false; delete globalThis.__demoFetch; });
  };
  setTimeout(async () => {
    try {
      const r = await sql`SELECT COUNT(*) AS n FROM students`;
      const v = await sql`SELECT value FROM kv_store WHERE \`key\` = 'demo-seed-version'`;
      const stored = v.length ? String(v[0].value).replace(/"/g, '') : '';
      if (Number(r[0].n) === 0) { console.log('Demo mode: database is empty, loading sample school…'); runDemoSeed(); }
      else if (stored !== await seedFingerprint()) { console.log('Demo mode: sample data is out of date, reloading…'); runDemoSeed(); }
    } catch (e) { console.error('Demo mode check failed:', e.message); }
  }, 90 * 1000);
  setInterval(() => {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    const day = ist.toISOString().slice(0, 10);
    if (ist.getUTCHours() === 2 && ist.getUTCMinutes() < 10 && lastNightly !== day) { lastNightly = day; runDemoSeed(); }
  }, 5 * 60 * 1000);
}
httpServer.on('error', (err) => {
  console.error(`HTTP server failed to bind to port ${PORT}:`, err);
});
