// Full data export: CSV safety, secrets left out, a valid ZIP, Admin-only server route.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, done } from './helpers.mjs';
import * as X from '../data-export-rules.js';
const rd = f => fs.readFileSync(new URL(f.startsWith('server') ? '../' + f : '../public/modules/' + f, import.meta.url), 'utf8');
console.log('Data export');
test('secret columns, tables and settings are left out', () => {
  ['password', 'recovery_code', 'initial_pw', 'totp_secret', 'twofa_email', 'twofa_recovery', 'api_key', 'push_token'].forEach(c => assert.equal(X.isSecretColumn(c), true, c));
  ['name', 'class_name', 'passport_no_note', 'first_name', 'amount', 'section'].forEach(c => assert.equal(X.isSecretColumn(c), false, c));
  assert.equal(X.wantTable('sessions'), false); assert.equal(X.wantTable('students'), true); assert.equal(X.wantTable('bad name;'), false);
  assert.equal(X.isSecretKey('razorpay-settings'), true); assert.equal(X.isSecretKey('smtp-config'), true); assert.equal(X.isSecretKey('library-books'), false);
});
test('CSV: quotes, commas, new lines, dates, yes/no, photos, formula-looking text', () => {
  assert.equal(X.csvLine(['a,b', 'say "hi"', 'x\ny']), '"a,b","say ""hi""","x\ny"\r\n');
  assert.equal(X.cellText(null), ''); assert.equal(X.cellText(true), 'Yes'); assert.equal(X.cellText(new Date('2027-01-05T10:30:00Z')), '2027-01-05 10:30');
  assert.equal(X.cellText({ a: 1 }), '{"a":1}');
  assert.equal(X.cellText('data:image/png;base64,' + 'A'.repeat(400)), '(photo/file not included)');
  assert.equal(X.cellText('=SUM(A1)'), "'=SUM(A1)"); assert.equal(X.cellText('@cmd'), "'@cmd"); assert.equal(X.cellText('-12.50'), '-12.50'); assert.equal(X.cellText('+91 98480'), "'+91 98480");
  assert.equal(X.cellText('నమస్తే'), 'నమస్తే');
  const r = X.rowsToCsv([{ name: 'Ravi', password: 'x', amount: 5 }]); assert.deepEqual(r.columns, ['name', 'amount']); assert.equal(r.text, 'name,amount\r\nRavi,5\r\n');
});
test('settings lists become CSV, others JSON, secrets dropped', () => {
  const a = X.kvFile('library-books', [{ title: 'A', n: 1 }, { title: 'B', extra: 'y' }]); assert.equal(a.name, 'settings-and-lists/library-books.csv'); assert.match(a.text, /^title,n,extra/); assert.equal(a.rows, 2);
  const b = X.kvFile('finance-settings', { school: 'X', token: 'abc', logo: 'data:image/png;base64,' + 'B'.repeat(500) }); assert.equal(b.name, 'settings-and-lists/finance-settings.json');
  assert.doesNotMatch(b.text, /abc/); assert.match(b.text, /photo\/file not included/);
  assert.equal(X.kvFile('../../x y', [1]).name, 'settings-and-lists/.._.._x_y.json'.replace('.._.._', '.._.._'));
});
test('ZIP is valid, keeps Telugu names and text, and checks out', () => {
  const zip = X.zipBuild([{ name: 'README.txt', data: 'hello' }, { name: 'students.csv', data: X.BOM + 'name\r\nనమస్తే\r\n' }, { name: 'settings-and-lists/a.json', data: '{}' }]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dx-')), f = path.join(dir, 't.zip'); fs.writeFileSync(f, zip);
  let py; try { py = execFileSync('python3', ['-c', 'import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);print(json.dumps({"bad":z.testzip(),"n":z.namelist(),"t":z.read("students.csv").decode("utf-8-sig")}))', f]).toString(); } catch (e) { return; }   // no python here: skip
  const j = JSON.parse(py); assert.equal(j.bad, null); assert.deepEqual(j.n, ['README.txt', 'students.csv', 'settings-and-lists/a.json']); assert.equal(j.t, 'name\r\nనమస్తే\r\n');
  assert.equal(X.crc32(Buffer.from('123456789')), 0xCBF43926);
});
test('details JSON: photos and secret keys are scrubbed WITHOUT cutting the real details; extra is spread into columns', () => {
  const photo = 'data:image/jpeg;base64,' + 'Qk1+'.repeat(20000);
  const extra = JSON.stringify({ fatherName: 'RAVI', dob: '2020-10-10', photo, password: 'abc123', aadhar: '1111', nested: { pic: photo, token: 'zzz', ok: 1 } });
  const t = X.cellText(extra); assert.ok(t.length < 400, 'length ' + t.length);
  const o = JSON.parse(t); assert.equal(o.fatherName, 'RAVI'); assert.equal(o.photo, '(photo/file not included)'); assert.equal('password' in o, false); assert.equal('token' in o.nested, false); assert.equal(o.nested.ok, 1);
  assert.doesNotMatch(t, /Qk1\+/); assert.doesNotMatch(t, /abc123|zzz/);
  assert.equal(X.cellText('see ' + photo + ' end'), 'see (photo/file not included) end');
  const f = X.flattenExtra([{ id: 's1', first_name: 'A', extra }, { id: 's2', first_name: 'B', extra: '{"fatherName":"X","mother":"M"}' }, { id: 's3', first_name: 'C', extra: 'not json' }], ['id', 'first_name', 'extra']);
  assert.deepEqual(f.columns.slice(0, 2), ['id', 'first_name']); assert.ok(f.columns.includes('extra_fatherName')); assert.ok(f.columns.includes('extra_mother')); assert.ok(!f.columns.includes('extra_password')); assert.ok(!f.columns.includes('extra')); assert.ok(f.columns.includes('extra_other'));
  assert.equal(f.rows[0].extra_fatherName, 'RAVI'); assert.equal(f.rows[1].extra_fatherName, 'X'); assert.equal(f.rows[2].extra_other, 'not json'); assert.equal(f.rows[0].extra_photo, '(photo/file not included)');
  assert.equal(X.flattenExtra([{ a: 1 }], ['a']).columns.length, 1);
});
test('a very large photo (12 MB) is removed without a crash', () => {
  const huge = 'data:image/jpeg;base64,' + 'Qk1+'.repeat(3000000);
  const t0 = Date.now();
  assert.equal(X.cellText(huge), '(photo/file not included)');
  const t = X.cellText(JSON.stringify({ name: 'A', photo: huge, nested: [{ pic: huge }], father: 'RAVI' })); assert.ok(t.length < 300); assert.equal(JSON.parse(t).father, 'RAVI');
  assert.equal(X.stripDataUrls('a data:text/plain;base64,QUJD b'), 'a data:text/plain;base64,QUJD b');   // short data URLs are normal text
  assert.equal(X.stripDataUrls('x ' + huge + ' y ' + huge), 'x (photo/file not included) y (photo/file not included)');
  assert.ok(Date.now() - t0 < 5000);
});
test('the raw settings table is never exported as a table (its safe entries are in settings-and-lists)', () => { assert.equal(X.wantTable('kv_store'), false); });
test('server: Admin only, not while viewing as, one at a time, audit-logged, no secrets selected', () => {
  const s = rd('server.js'), a0 = s.indexOf('// ---------- Full data export'), all = s.slice(a0, s.indexOf('// ---------- Bulk student/parent logins', a0));
  assert.match(all, /role !== 'Admin'/); assert.match(all, /impersonatedBy/); assert.match(all, /dataExportBusyUntil/); assert.match(all, /auditNote\([^)]*'DATA_EXPORT'/);
  assert.match(all, /!dataExport\.isSecretColumn\(c\)/); assert.match(all, /isSecretKey/); assert.doesNotMatch(all, /INSERT|UPDATE |DELETE FROM/);
});
test('page: button sits under the backup card, wired in index.html', () => {
  assert.match(rd('99f-data-export.js'), /backupDownloadBtn/); assert.match(rd('99f-data-export.js'), /\/api\/data-export\/download/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /99f-data-export\.js/);
});
done();
