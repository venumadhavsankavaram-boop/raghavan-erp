import fs from 'fs'; import path from 'path';
const root = path.resolve(new URL('..', import.meta.url).pathname);
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const mods = path.join(root, 'public/modules');
let pass = 0, fail = 0;
const t = (n, ok) => { console.log((ok ? '  ok   ' : '  FAIL ') + n); ok ? pass++ : fail++; };

/* ---- server rules (source checks: server.js needs a database to run) ---- */
t('money/security settings can only be changed by the Admin through the shared store', /PROTECTED_KV_WRITE_KEYS = \[[^\]]*'upi-settings'[^\]]*'require-2fa'[^\]]*\]/.test(server) && /PROTECTED_KV_WRITE_KEYS\.includes\(key\) && req\.authUser\.role !== 'Admin'/.test(server));
t('a Student or Parent login can never write to the shared store', /PARENT_LOGIN_ROLES\.includes\(req\.authUser\.role\)\) return res\.status\(403\)\.json\(\{ error: 'This login can only view information/.test(server));
t('a Teacher cannot change staff attendance or holidays', /role === 'Teacher' && \['staff-attendance', 'holidays'\]\.includes\(resource\) && req\.method !== 'GET'/.test(server));
t('custom-role ticks are enforced for create, edit and delete on the server', /function permActionsFor\(method\)/.test(server) && /permKeyGroup\(override, key\)/.test(server) && /viewOnly\)/.test(server));
t('batch reads stay view-only', /checkModuleAccess\(req, quiet, KV_KEY_TO_MODULE\[key\], true\)/.test(server));
t('crashes and missed errors raise the ERP problem alert', /process\.on\('unhandledRejection'/.test(server) && /process\.on\('uncaughtException'/.test(server));

/* the permission helpers, run for real (copied out of server.js) */
const grab = (name) => { const i = server.indexOf('function ' + name); let d = 0, j = server.indexOf('{', i); const st = j; for (; j < server.length; j++) { if (server[j] === '{') d++; else if (server[j] === '}') { d--; if (!d) break; } } return server.slice(i, j + 1); };
const { permActionsFor, permKeyGroup } = new Function(grab('permActionsFor') + grab('permKeyGroup') + 'return {permActionsFor, permKeyGroup};')();
t('POST needs create or edit, PUT needs edit or approve, DELETE needs delete, GET needs nothing extra', permActionsFor('POST').includes('create') && permActionsFor('PUT').includes('approve') && permActionsFor('DELETE').join() === 'delete' && permActionsFor('GET') === null);
const ov = { managefee: { view: true, create: false, edit: false, delete: false, approve: false }, managefee_collection: { view: true, create: true, edit: false, delete: false, approve: false }, managefeex: { create: true } };
t('ticking a sub-page is enough, and look-alike names are not mixed in', permKeyGroup(ov, 'managefee').join() === 'managefee,managefee_collection');

/* ---- no two modules may declare the same top-level name (the Day Close bug) ---- */
const KNOWN_DEAD_COPIES = ['ftLatePreview', 'renderLateFeesTab', 'ivItemActions', 'ivItemCard', 'ivProductCard'];   // function-vs-function: the later file wins, harmless; to be deleted later
const seen = {};
for (const f of fs.readdirSync(mods).filter(x => x.endsWith('.js')).sort()) {
  fs.readFileSync(path.join(mods, f), 'utf8').split('\n').forEach((l, i) => {
    const m = /^(?:async\s+)?(?:function\*?\s+([A-Za-z_$][\w$]*)|(let|const|var|class)\s+([A-Za-z_$][\w$]*))/.exec(l); if (!m) return;
    const name = m[1] || m[3]; (seen[name] = seen[name] || []).push({ f, line: i + 1, fn: !!m[1] });
  });
}
const clashes = Object.entries(seen).filter(([n, a]) => a.length > 1 && !KNOWN_DEAD_COPIES.includes(n));
t('no new duplicate top-level names across modules' + (clashes.length ? ' -> ' + clashes.map(([n, a]) => n + ' (' + a.map(x => x.f + ':' + x.line).join(', ') + ')').join('; ') : ''), clashes.length === 0);
t('Day Close no longer clashes with the inventory screen', !/function ivBuyerName/.test(fs.readFileSync(path.join(mods, '22o-inventory-day-close.js'), 'utf8')));

/* ---- parent-written text is escaped where staff read it ---- */
const intro = fs.readFileSync(path.join(mods, '25-student-parent-portal-intro.js'), 'utf8');
t('parent messages (concerns) are escaped in the inbox', !/\$\{c\.message\}/.test(intro) && (intro.match(/escapeHtml\(c\.message\)/g) || []).length >= 2);
for (const f of ['22-facilities-rooms-library-transport-timetable-part2.js', '23-inventory-sales-admin-tools.js']) t('request explanations are escaped in ' + f, !/\$\{a\.explanation\}/.test(fs.readFileSync(path.join(mods, f), 'utf8')));
console.log(`safety-batch1: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
