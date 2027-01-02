// Lists everything the Spoken English lessons can say aloud, as JSON lines {key, voice, text}. Used by tools/make-spoken-voice.py and the tests.
//   node tools/list-spoken-voice.mjs > list.jsonl
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadVoiceRules() {
  const box = {}; vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/97-spoken-english-voice.js'), 'utf8'), box);
  return box.SEV;
}
export async function listSpoken() {
  const S = await import(pathToFileURL(path.join(root, 'addons/spoken-english.js')).href);
  const V = loadVoiceRules(); const out = new Map();
  const add = (voice, text) => { const key = V.key(voice, text); if (key && !out.has(key)) out.set(key, { key, voice, text: V.spoken(text, true) }); };
  const dir = path.join(root, 'addons/spoken-english');
  const items = list => (list || []).forEach(it => { if (it && it.say) add('n', it.say); });
  const passage = t => { add('n', t); t.split(/\s+/).forEach(tok => add('n', V.tapWord(tok))); };
  const courses = S.loadCourseFiles(dir);
  for (const c of Object.values(courses)) for (const u of c.units || []) {
    items(u.testOut); items(u.check);
    for (const l of u.lessons || []) {
      (l.examples || []).forEach(x => add('n', x)); (l.say || []).forEach(x => add('n', x));
      (l.words || []).forEach(w => add('n', w.en));
      if (l.passage) passage(l.passage);
      items(l.exercises); items(l.listen && l.listen.items);
      const lines = (l.listen && l.listen.lines) || []; const cast = V.cast(lines, l.picture && l.picture.people); lines.forEach((x, i) => add(cast[i], x.text));
      if (l.readAloud) passage(l.readAloud.text);
      ((l.speak && l.speak.hints) || []).forEach(x => add('n', x));
    }
  }
  items(JSON.parse(fs.readFileSync(path.join(dir, 'placement.json'), 'utf8')).items);
  add('n', 'Good morning, everyone. Open your books at page 20, please.');   // the "Hear it" button in Settings
  // the spoken how-to guides
  const media = fs.readFileSync(path.join(root, 'public/modules/96-spoken-english-media.js'), 'utf8');
  const m = media.match(/const GUIDES = (\{[\s\S]*?\n  \});/);
  if (m) for (const g of Object.values(vm.runInNewContext('(' + m[1] + ')'))) add('n', V.guideText(g));
  return [...out.values()];
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) for (const x of await listSpoken()) console.log(JSON.stringify(x));
