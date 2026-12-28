// Simultaneous-edit protection for the shared settings / list blobs saved through /api/kv/:key - pure rules, no database.
//
// The problem: two people open the same screen, both change something, both press Save. Each Save used to replace the WHOLE
// stored list, so whoever saved last silently wiped the other person's change.
// The fix: every read of a blob also tells the browser its "revision" (a short fingerprint of what is stored). A save sends back
// the revision it started from. If the stored blob has changed since, the save is REFUSED (HTTP 409) and nothing is overwritten;
// the person is asked to reload and redo their change on top of the latest data.
// A save that sends no revision behaves exactly as before, so nothing that already works can break.
import crypto from 'crypto';

export const REV_HEADER = 'x-kv-rev';
export const CONFLICT_CODE = 'kv_conflict';
export const CONFLICT_MESSAGE = 'Someone else saved changes here at the same moment, so your last change was NOT saved (theirs is safe). Please reload to see the latest and make your change again.';

// Same data always gives the same text, whatever order the database returns object keys in.
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
}
/** Short fingerprint of a stored value. A missing / empty value is the same as {} (that is what a read returns for it). */
export function revOf(value) {
  let v = value;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { /* keep the text */ } }
  if (v === undefined || v === null) v = {};
  return crypto.createHash('sha1').update(stable(v)).digest('hex').slice(0, 16);
}
/** Revisions of several keys, as the compact text sent in one response header: {"key":"rev",...} */
export function revsHeader(byKey) {
  const o = {}; for (const k of Object.keys(byKey || {})) o[k] = revOf(byKey[k]);
  return JSON.stringify(o);
}
/** null = go ahead and save. Otherwise { status, code, error } to send back instead (nothing is written). */
export function checkRev(sentRev, currentValue, guardOn) {
  if (guardOn === false) return null;                       // the school switched the protection off
  const sent = String(sentRev === undefined || sentRev === null ? '' : sentRev).trim();
  if (!sent) return null;                                   // an older screen / script that sends no revision: as before
  if (!/^[0-9a-f]{16}$/.test(sent)) return null;            // garbage is ignored, never blocks a save
  if (sent === revOf(currentValue)) return null;
  return { status: 409, code: CONFLICT_CODE, error: CONFLICT_MESSAGE };
}
/** The switch lives in the kv key 'edit-conflict-guard' ({ enabled: false } turns it off); anything else = ON. */
export function guardEnabled(settingValue) {
  let v = settingValue; if (typeof v === 'string') { try { v = JSON.parse(v); } catch (_) { v = null; } }
  return !(v && typeof v === 'object' && v.enabled === false);
}
/** Runs saves for the SAME key one after another, so the check and the write cannot interleave with another save of that key. */
export function makeKeyLock() {
  const tails = new Map();
  return function run(key, fn) {
    const prev = tails.get(key) || Promise.resolve();
    const job = prev.then(fn, fn);
    const tail = job.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return job;
  };
}
