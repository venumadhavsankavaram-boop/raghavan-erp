// Reliability batch 2: screen-error reports, bill number in Sales History.   Run:  node tests/reliability-batch2.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './helpers.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
const server = rd('server.js'), html = rd('public/index.html');

function runReporter() {
  const calls = [], handlers = {};
  const ctx = vm.createContext({
    location: { pathname: '/' },
    fetch: (u, o) => { calls.push({ u, body: JSON.parse(o.body), method: o.method }); return Promise.resolve({}); },
    JSON, String, Number, Object,
  });
  ctx.window = ctx; ctx.addEventListener = (n, f) => { handlers[n] = f; };
  vm.runInContext(rd('public/modules/99-client-errors.js'), ctx);
  return { calls, err: e => handlers.error(e), rej: e => handlers.unhandledrejection(e), ctx };
}

console.log('Screen errors reach the server');
test('a real code error is reported once with file and line', () => {
  const R = runReporter();
  R.err({ message: 'x is not defined', filename: 'https://e/modules/22.js', lineno: 7 });
  R.err({ message: 'x is not defined', filename: 'https://e/modules/22.js', lineno: 7 });
  assert.equal(R.calls.length, 1);
  assert.equal(R.calls[0].u, '/api/client-error'); assert.equal(R.calls[0].method, 'POST');
  assert.equal(R.calls[0].body.line, 7);
});
test('browser noise and missing-image errors are ignored', () => {
  const R = runReporter();
  R.err({ message: 'ResizeObserver loop limit exceeded' });
  R.err({ message: 'Script error.' });
  R.err({ message: 'Failed to fetch' });
  R.err({ message: 'img failed', target: { tagName: 'IMG' } });
  R.rej({ reason: new Error('Failed to fetch') });
  assert.equal(R.calls.length, 0);
});
test('a looping page sends at most 5 reports', () => {
  const R = runReporter();
  for (let i = 0; i < 40; i++) R.err({ message: 'boom ' + i, filename: 'a.js', lineno: i });
  assert.equal(R.calls.length, 5);
});
test('an unhandled promise failure is reported', () => {
  const R = runReporter();
  R.rej({ reason: new Error('bad data') });
  assert.equal(R.calls.length, 1); assert.match(R.calls[0].body.message, /bad data/);
});
test('the reporter loads before the other modules', () => {
  const a = html.indexOf('99-client-errors.js'), b = html.indexOf('modules/00a-date-format.js');
  assert.ok(a > 0 && a < b);
});

console.log('\nServer side');
test('route exists, needs sign-in, is rate limited and uses the normal alert path', () => {
  const i = server.indexOf("app.post('/api/client-error'"); assert.ok(i > 0);
  const body = server.slice(i, i + 1600);
  assert.match(body, /!req\.authUser/); assert.match(body, /hits\.length >= 20/); assert.match(body, /recordServerProblem\(/);
  assert.ok(!/PUBLIC_API_ROUTES[^]{0,2000}client-error/.test(server.slice(server.indexOf('const PUBLIC_API_ROUTES'), server.indexOf('const PUBLIC_API_ROUTES') + 3000)), 'must not be a public route');
});

console.log('\nSales History');
test('Sales History lists the bill number', () => {
  const s = rd('public/modules/22-facilities-rooms-library-transport-timetable-part2.js');
  assert.match(s, /<th>Date<\/th><th>Bill<\/th><th>Item<\/th>/);
  assert.match(s, /escapeHtml\(s\.billNo\|\|'—'\)/);
  assert.match(s, /colspan="10"><div class="empty-state"><b>No sales yet/);
});
done('reliability batch 2');
