// The voice that reads the Spoken English lessons: what is said, who says it, and that every sentence has its recording.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import assert from 'node:assert/strict';
import { test, done } from './helpers.mjs';
import * as S from '../addons/spoken-english.js';
import { listSpoken, loadVoiceRules } from '../tools/list-spoken-voice.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const V = loadVoiceRules();

test('what is written becomes what is said', () => {
  const say = {
    'PHO-to-graph, pho-TOG-ra-phy': 'photograph, photography', 'I will preSENT the PREsent to the winner.': 'I will present the present to the winner.',
    'conduct (verb) con-DUCT': 'conduct', 'Is it ready? (rise)': 'Is it ready?', 'Are you ready? ↗': 'Are you ready?', 'I can COME (kən)': 'I can come',
    'ship / sheep': 'ship, sheep', 'schwa /ə/': 'schwa', 'The bus leaves at 8.45.': 'The bus leaves at eight forty-five.', 'School starts at 9:00.': "School starts at nine o'clock.",
    'The PTM is on TV.': 'The PTM is on TV.', 'First, | tomorrow is a holiday | for the festival.': 'First, tomorrow is a holiday, for the festival.', 'My name is …': 'My name is',
    'At …, we …': 'At, we', 'a ten-minute walk': 'a ten-minute walk', 'K-O-N-D-A': 'K, O, N, D, A', 'hand_it_in': 'hand it in', 'Meet at 3 p.m.\nAll must come.': 'Meet at 3 PM. All must come.',
    'Line one\nLine two': 'Line one. Line two', '"Didja finish?" = Did you finish?': 'Didja finish? Did you finish?',
  };
  for (const [w, s] of Object.entries(say)) assert.equal(V.spoken(w), s, w);
  assert.equal(V.spoken('preSENT', true), 'present{2}'); assert.equal(V.spoken('PRE-sent', true), 'present{1}');
  assert.notEqual(V.key('n', 'REcord'), V.key('n', 'reCORD'), 'the noun and the verb are two recordings');
  assert.equal(V.key('n', 'School'), V.key('n', 'school.')); assert.equal(V.key('n', '…'), '');
});

test('conversations: men and women, two speakers never share a voice', () => {
  const c = (names, people, text = 'Hello') => [...V.cast(names.map(who => ({ who, text })), people)];
  assert.deepEqual(c(['Ravi', 'Sita', 'Ravi', 'Kiran', 'Meena']), ['m1', 'n', 'm1', 'm2', 'f2']);
  assert.deepEqual(c(['Teacher', 'Ravi'], [], 'Yes, sir.'), ['m1', 'm2']); assert.deepEqual(c(['Teacher', 'Sita']), ['n', 'f2']);
  assert.deepEqual(c(['Doctor', 'Ravi'], [{ name: 'Doctor', look: 'woman' }]), ['n', 'm1'], 'the picture decides');
  assert.equal(V.isMan('Mr Reddy'), true); assert.equal(V.isMan("Kiran's mother"), false);
});

const list = await listSpoken(); const ix = S.voiceIndex();
test('every sentence, word and conversation line in the lessons has its recording', () => {
  assert.ok(list.length > 4000); assert.ok(ix, 'addons/spoken-english-voice/index.json');
  for (const x of list) assert.ok(!/[^\x00-\x7F]|[()/|_=]|[a-z][A-Z]/.test(x.text), 'a sign would be read aloud: ' + x.text);
  const missing = list.filter(x => !ix.sounds[x.key]);
  assert.equal(missing.length, 0, missing.length + ' without a recording; run tools/make-spoken-voice.py. First: ' + missing.slice(0, 3).map(x => x.text).join(' | '));
});
test('the sound files are whole', () => {
  const dir = path.join(root, 'addons/spoken-english-voice'); const packs = ix.packs.map(f => fs.readFileSync(path.join(dir, f)));
  for (const [k, [p, at, size]] of Object.entries(ix.sounds)) { const b = packs[p]; assert.ok(size > 500 && at + size <= b.length && ((b[at] === 0xff && (b[at + 1] & 0xe0) === 0xe0) || b.toString('latin1', at, at + 3) === 'ID3'), k); }
});

const inject = async (app, { url, headers }) => { const srv = app.listen(0, '127.0.0.1'); await new Promise(r => srv.once('listening', r));
  const r = await fetch('http://127.0.0.1:' + srv.address().port + url, { headers }); const b = Buffer.from(await r.arrayBuffer()); srv.closeAllConnections(); srv.close();
  return { statusCode: r.status, headers: Object.fromEntries(r.headers), rawPayload: b, json: () => JSON.parse(b.toString()) }; };
const mk = (on = true, open = true) => { const app = express();
  app.use((req, res, next) => { req.authUser = { id: 'u', role: 'Teacher', name: 'T' }; res.setHeader('Cache-Control', 'no-store'); next(); });
  const sql = async (st) => { const q = st.join('?'); return /FROM se_settings/.test(q) ? [{ k: 'settings', v: JSON.stringify({ teachersOpen: open }) }] : /FROM staff WHERE id/.test(q) ? [{ id: 's1', first_name: 'R', designation: 'Teacher' }] : []; };
  S.installRoutes(app, { sql, addonOn: () => on, crypto, log() {}, today: () => '2026-12-14', myStudents: async () => [], getRoleOverride: async () => null, getMyStaffRow: async () => ({ id: 's1' }), auditNote: async () => {}, teacherScope: async () => ({ classTeacherOf: null, subjectSections: [] }) });
  return app; };
const first = (ix && list.find(x => ix.sounds[x.key])) || list[0]; const url = '/api/spoken/sound/' + first.key;
const full = await inject(mk(), { url }), part = await inject(mk(), { url, headers: { range: 'bytes=0-1' } }), bad = await inject(mk(), { url, headers: { range: 'bytes=99999999-' } });
const none = await inject(mk(), { url: '/api/spoken/sound/n-nothing' }), proto = await inject(mk(), { url: '/api/spoken/sound/__proto__' }), off = await inject(mk(false), { url }), hid = await inject(mk(true, false), { url });
const set = await inject(mk(), { url: '/api/spoken/settings' });
test('the server sends a sound whole or in parts (iPhone), and only to a school and a person with the course', () => {
  assert.equal(full.statusCode, 200); assert.equal(full.headers['content-type'], 'audio/mpeg'); assert.equal(full.rawPayload.length, ix.sounds[first.key][2]); assert.ok(/immutable/.test(full.headers['cache-control']));
  assert.equal(part.statusCode, 206); assert.equal(part.rawPayload.length, 2); assert.equal(part.headers['content-range'], 'bytes 0-1/' + full.rawPayload.length); assert.equal(bad.statusCode, 416);
  assert.equal(none.statusCode, 404); assert.equal(proto.statusCode, 404); assert.equal(off.statusCode, 403); assert.equal(hid.statusCode, 403);
  assert.equal(set.json().soundVersion, ix.version); assert.equal(set.json().settings.clearVoice, true); assert.equal(set.json().settings.readPace, 100);
});
done('Spoken English voice');
