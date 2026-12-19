// Sign-in speed: school info is downloaded once per sign-in, revalidated (304) not re-sent, and photos skip people who cannot see them.
import fs from 'node:fs'; import assert from 'node:assert/strict'; import { test, done } from './helpers.mjs';
const r = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const layer = r('public/modules/04-finance-data-layer.js'), server = r('server.js'), comms = r('public/modules/20-communications-module-intro.js');
test('school info reads that arrive together share one download, and a save clears the copy', () => {
  assert.match(layer, /window\.__schoolInfoRead/); assert.match(layer, /Date\.now\(\) - c\.at < 20000/);
  assert.match(layer, /if\(key === 'school-info'\) window\.__schoolInfoRead = null;/, 'saving must drop the copy');
});
test('school info is revalidated by the server instead of re-sent', () => {
  const h = server.slice(server.indexOf('async function handleSchoolInfo'));
  assert.match(h.slice(0, 600), /Cache-Control', 'no-cache'/);
});
test('website photos load only when the website pages open, for everybody', () => {
  const loadComms = comms.slice(comms.indexOf('async function loadComms'), comms.indexOf('function noticeTypeByName'));
  assert.ok(!/storageGet\(WEBSITE_GALLERY_KEY/.test(loadComms), 'sign-in must not fetch the gallery');
  assert.match(comms, /async function ensureGalleryLoaded/); assert.match(comms, /await ensureGalleryLoaded\(\)/);
  assert.match(r('public/modules/20f-website-content.js'), /await ensureGalleryLoaded\(\)/, 'the website overview counts photos, so it loads them first');
});
test('homework and submission photos are shrunk before they are stored', () => {
  const auth = r('public/modules/01-sidebar-search-validation-auth.js');
  assert.match(auth, /function readAttachmentSmart/); assert.match(auth, /maxDim = 1600/); assert.match(auth, /out\.length < original\.length \? out : original/, 'never makes a file bigger');
  assert.match(r('public/modules/22-facilities-rooms-library-transport-timetable-part1.js'), /readAttachmentSmart\(file/);
  assert.match(r('public/modules/25-student-parent-portal-intro.js'), /readAttachmentSmart\(file/);
});
test('homework list carries links, not the 5 MB files; a file route serves them safely; edits keep the stored file', () => {
  assert.match(server, /function hwAttachmentLinks/); assert.match(server, /attachments: hwAttachmentLinks\(r\)/);
  assert.ok(!/attachments: r\.attachments \|\| \[\]/.test(server.slice(server.indexOf('function shapeHomeworkItem'), server.indexOf('function shapeHomeworkItem') + 600)), 'the list must not send the file data');
  const route = server.slice(server.indexOf("app.get('/api/homework-items/:id/file/:n'"), server.indexOf("app.get('/api/homework-items/:id/roster'"));
  assert.match(route, /if \(!req\.authUser\) return res\.status\(401\)/, 'signed-in only');
  assert.match(route, /X-Content-Type-Options', 'nosniff'/); assert.match(route, /image\\\/\(png\|jpe\?g\|gif\|webp\)/); assert.match(route, /attachment; filename|'attachment'/);
  assert.match(route, /sandbox; default-src 'none'/, 'an uploaded file can never run as a page');
  assert.match(server, /const resolveAtt = async/); assert.match(server, /\/api\\\/homework-items\\\/\(\[\^\/\]\+\)\\\/file\\\/\(\\d\+\)/);
  assert.ok((server.match(/hwListCacheClear\(\)/g) || []).length >= 2, 'a write and a delete both clear the cached list');
});
test('leaders\' photos skip signed-in people outside management, and a save can never wipe them', () => {
  const h = server.slice(server.indexOf('async function handleSchoolInfo'), server.indexOf('async function handleAttendanceSettings'));
  assert.match(h, /req\.viewerRole && !MANAGEMENT_ROLES\.includes\(req\.viewerRole\) && 'leadership' in data/);
  const mw = server.slice(server.indexOf("req.path === '/api/school-info') {"), server.indexOf("req.path === '/api/school-info') {") + 420);
  assert.match(mw, /req\.viewerRole = /); assert.ok(!/req\.authUser =/.test(mw), 'must not set authUser on a public route: that sends parents through the permission checks and blocks them');
  assert.match(h, /if \(!\('leadership' in info\)\)/); assert.match(h, /info\.leadership = cur\[0\]\.data\.leadership/);
});
done('Load speed');
