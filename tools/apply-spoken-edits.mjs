// Brings the Principal's finished Spoken English lessons back into the master course, so no school has to redo them.
//
//   1. On the reviewing school's ERP (Raghavan): Spoken English -> Content -> "Download changed lessons" (Admin or Principal).
//   2. Here:  node tools/apply-spoken-edits.mjs spoken-english-edits-2026-12-18.json          (approved lessons only)
//             node tools/apply-spoken-edits.mjs spoken-english-edits-2026-12-18.json --all    (drafts too)
//   3. Run the tests, commit, then copy to the demo and Raghavan as usual.
//
// The lessons go into addons/spoken-english/edits/<level>.json, keyed by lesson id. The ERP lays them over the lesson files
// when it starts (applyEdits), so the hand-formatted course files stay as they are. A lesson that fails the checks is skipped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateLesson, COURSE_KEYS } from '../addons/spoken-english.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2]; const all = process.argv.includes('--all');
if (!file) { console.error('Usage: node tools/apply-spoken-edits.mjs <downloaded edits file> [--all]'); process.exit(1); }
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
if (d.kind !== 'spoken-english-edits' || !d.lessons) { console.error('This is not a Spoken English edits file.'); process.exit(1); }
const dir = path.join(root, 'addons', 'spoken-english', 'edits'); fs.mkdirSync(dir, { recursive: true });
const byCourse = {}; let skipped = 0, draft = 0;
for (const [id, x] of Object.entries(d.lessons)) {
  if (!COURSE_KEYS.includes(x.course)) { skipped++; continue; }
  if (!all && !x.approved) { draft++; continue; }
  const v = validateLesson(x.lesson); if (v.error) { console.warn('Skipped ' + id + ': ' + v.error); skipped++; continue; }
  const l = JSON.parse(JSON.stringify(x.lesson)); delete l.no; l.id = id;
  (byCourse[x.course] = byCourse[x.course] || {})[id] = l;
}
for (const [k, add] of Object.entries(byCourse)) {
  const f = path.join(dir, k + '.json'); let cur = {}; try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
  Object.assign(cur, add);
  fs.writeFileSync(f, JSON.stringify(Object.fromEntries(Object.keys(cur).sort().map(i => [i, cur[i]])), null, 1) + '\n');
  console.log(k + ': ' + Object.keys(add).length + ' lesson(s) brought back');
}
console.log('Done.' + (draft ? ' ' + draft + ' draft lesson(s) left out (not approved yet; use --all to include them).' : '') + (skipped ? ' ' + skipped + ' skipped.' : ''));
