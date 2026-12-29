// Full data export: the school's own records as a ZIP of plain CSV files (one per table), openable in Excel.
// Pure helpers, no database, so they can be tested on their own. Passwords, login secrets, photos and other bulky files are never included.
import zlib from 'zlib';

// Tables that are never exported: the raw settings table (its safe entries come out in "settings-and-lists"), live logins and devices, raw audio, and the backups themselves.
export const SKIP_TABLES = ['kv_store', 'sessions', 'auto_backups', 'auto_backup_parts', 'password_reset_requests', 'push_subscriptions', 'se_voice_audio'];
// Column names that hold secrets; dropped from every table.
const SECRET_COL = /(^|_)(password|pwd|passcode|recovery_code|recovery|initial_pw|totp_secret|secret|token|api_key|apikey|twofa_[a-z]+|pair_key|hash)($|_)/i;
// Settings (key/value) entries that may hold gateway or mail secrets are left out.
const SECRET_KEY = /(secret|token|password|pwd|apikey|api-key|smtp|razorpay|webhook|credential|twofa|error-log)/i;
export const isSecretColumn = c => SECRET_COL.test(String(c));
export const isSecretKey = k => SECRET_KEY.test(String(k));
export const wantTable = n => /^[A-Za-z0-9_]+$/.test(String(n)) && !SKIP_TABLES.includes(n);

// Removes what must never leave: secret keys inside JSON, and photos/files embedded as data: URLs (also inside longer text).
const DATA_PREFIX = /data:[a-z]+\/[a-z0-9.+-]+;base64,/gi;
const isB64 = c => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 43 || c === 47 || c === 61;
// Replaces every embedded data: URL (a photo or file) that carries 200+ characters of data. A plain loop, not one big pattern:
// a pattern over a multi-megabyte photo overflows the regex stack.
export function stripDataUrls(s) {
  if (typeof s !== 'string' || s.indexOf('data:') < 0) return s;
  let out = '', last = 0, m; DATA_PREFIX.lastIndex = 0;
  while ((m = DATA_PREFIX.exec(s))) {
    let i = m.index + m[0].length; const start = i;
    while (i < s.length && isB64(s.charCodeAt(i))) i++;
    if (i - start >= 200) { out += s.slice(last, m.index) + '(photo/file not included)'; last = i; DATA_PREFIX.lastIndex = i; }
  }
  return last === 0 ? s : out + s.slice(last);
}
export function scrubValue(v) {
  if (typeof v === 'string') return stripDataUrls(v);
  if (Array.isArray(v)) return v.map(scrubValue);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) { if (isSecretColumn(k)) continue; o[k] = scrubValue(v[k]); } return o; }
  return v;
}
// A text cell that is really JSON (an object or list) is cleaned as data, so a long photo can never cut the real details short.
function cleanText(s) {
  const t = s.trim();
  if ((t[0] === '{' && t[t.length - 1] === '}') || (t[0] === '[' && t[t.length - 1] === ']')) {
    try { return JSON.stringify(scrubValue(JSON.parse(t))); } catch (e) { /* not JSON: fall through */ }
  }
  return stripDataUrls(s);
}
// One cell as text. Dates become YYYY-MM-DD HH:MM; objects become JSON; photos and other embedded files are replaced by a note.
export function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return isNaN(v) ? '' : v.toISOString().slice(0, 16).replace('T', ' ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Buffer.isBuffer(v)) return '(file not included)';
  let s = cleanText(typeof v === 'object' ? JSON.stringify(v) : String(v));
  if (s.length > 30000) s = s.slice(0, 30000) + ' …(cut)';
  // A cell that starts with = + - @ could be run as a formula when the file is opened in Excel; show it as plain text.
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d,]*(\.\d+)?$/.test(s)) s = "'" + s;
  return s;
}
// The "extra" column (students, staff) holds the details as JSON. Spread it into real columns (extra_dob, extra_fatherName ...) so they read in Excel.
// rows: array of objects. Returns { columns, rows } with 'extra' replaced; a row whose extra is not a JSON object keeps it as one text column.
export function flattenExtra(rows, columns) {
  if (!columns.includes('extra')) return { columns, rows };
  const keys = [], parsed = rows.map(r => { try { const o = typeof r.extra === 'string' ? JSON.parse(r.extra) : r.extra; return o && typeof o === 'object' && !Array.isArray(o) ? scrubValue(o) : null; } catch (e) { return null; } });
  parsed.forEach(o => { if (o) for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k); });
  const useKeys = keys.slice(0, 150);
  const out = rows.map((r, i) => { const o = parsed[i], n = { ...r }; delete n.extra; useKeys.forEach(k => { const x = o ? o[k] : undefined; n['extra_' + k] = x === undefined || x === null ? '' : typeof x === 'object' ? JSON.stringify(x) : x; }); if (!o && r.extra) n.extra_other = r.extra; return n; });
  const cols = columns.filter(c => c !== 'extra').concat(useKeys.map(k => 'extra_' + k));
  if (out.some(r => r.extra_other)) cols.push('extra_other');
  return { columns: cols, rows: out };
}
const q = s => /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
export function csvLine(cells) { return cells.map(c => q(cellText(c))).join(',') + '\r\n'; }
// rows: array of objects. Returns { columns, text } with the secret columns removed.
export function rowsToCsv(rows, columnsHint) {
  const cols = (columnsHint && columnsHint.length ? columnsHint : (rows[0] ? Object.keys(rows[0]) : [])).filter(c => !isSecretColumn(c));
  let text = csvLine(cols);
  for (const r of rows) text += csvLine(cols.map(c => r[c]));
  return { columns: cols, text };
}
// Settings entries: a list of records becomes columns; anything else is kept as one JSON file.
export function kvFile(key, value) {
  const safe = String(key).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'setting';
  if (Array.isArray(value) && value.length && value.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
    const cols = []; for (const r of value.slice(0, 2000)) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
    return { name: 'settings-and-lists/' + safe + '.csv', text: rowsToCsv(value, cols.slice(0, 200)).text, rows: value.length };
  }
  return { name: 'settings-and-lists/' + safe + '.json', text: JSON.stringify(value, (k, v) => (isSecretColumn(k) ? undefined : (typeof v === 'string' && /^data:[a-z]+\/.*;base64,/i.test(v) && v.length > 300 ? '(photo/file not included)' : v)), 2), rows: Array.isArray(value) ? value.length : 1 };
}

// ---- a small ZIP writer (deflate), so no extra package is needed ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
// entries: [{ name, data: Buffer|string }] -> Buffer of the .zip
export function zipBuild(entries, when = new Date()) {
  const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (Math.floor(when.getSeconds() / 2));
  const dosDate = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], central = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(String(e.name).replace(/\\/g, '/'), 'utf8'), raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const comp = zlib.deflateRawSync(raw), crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}
export const BOM = '\uFEFF';
export function readme({ school, when, tables, kvCount, rows }) {
  return [
    'DATA EXPORT - ' + (school || 'School'),
    'Made on: ' + when, '',
    'This folder holds a copy of the school\'s records as plain files. Open any .csv file in Excel or Google Sheets.',
    tables + ' tables, ' + rows + ' records, plus ' + kvCount + ' settings and lists (folder "settings-and-lists").', '',
    'What is NOT in this export, on purpose: passwords and login secrets, payment-gateway and mail keys, photos and other uploaded files, and live sign-in sessions.',
    'For a complete restorable copy, use "Download Backup" (the .json file) in Admin Tools.', '',
    'Keep this file safe. It contains private details of students, parents and staff. Do not share it, and delete extra copies when you no longer need them.', ''
  ].join('\r\n');
}
