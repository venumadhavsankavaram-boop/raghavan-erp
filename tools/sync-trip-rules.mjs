// Copies the rules block of transport-trip-rules.js into the browser module so both use the very same checks.
// Run: node tools/sync-trip-rules.mjs   (a test fails if the two copies ever differ)
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../transport-trip-rules.js', import.meta.url), 'utf8');
const block = src.slice(src.indexOf('/* RULES-BEGIN */'), src.indexOf('/* RULES-END */') + '/* RULES-END */'.length);
const file = new URL('../public/modules/22p-transport-trips.js', import.meta.url);
let out = fs.readFileSync(file, 'utf8');
const a = out.indexOf('/* RULES-BEGIN */'), b = out.indexOf('/* RULES-END */');
if (a < 0 || b < 0) throw new Error('markers missing in 22p-transport-trips.js');
out = out.slice(0, a) + block + out.slice(b + '/* RULES-END */'.length);
fs.writeFileSync(file, out);
console.log('synced');
