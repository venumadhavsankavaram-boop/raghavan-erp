// Menu names: staff and student screens are named clearly; phone tables scroll sideways.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test, done } from './helpers.mjs';
const rd = f => fs.readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
const html = rd('index.html');
const navText = id => { const m = new RegExp('id="' + id + '"[^>]*>.*?</svg></span>\\s*([^<]+?)\\s*</button>', 's').exec(html); return m && m[1]; };
console.log('Menu names');
test('sidebar names say who the screen is for', () => {
  assert.equal(navText('navAttendance'), 'Student Attendance'); assert.equal(navText('navStaffAttendance'), 'Staff Attendance');
  assert.equal(navText('navStaffReports'), 'Staff Reports'); assert.equal(navText('navReports'), 'School Reports');
});
test('page titles match the sidebar names', () => { assert.ok(html.includes('<h1>Student Attendance</h1>')); assert.ok(html.includes('<h1>School Reports</h1>')); });
test('staff hub tabs and the roles screen use the same names', () => {
  assert.ok(rd('modules/60-pro-nav.js').includes("['staffattendance', 'Staff Attendance'], ['staffreports', 'Staff Reports']"));
  assert.ok(rd('modules/02-roles-permissions.js').includes("label:'Student Attendance'"));
});
test('phone table helper is loaded and only acts on narrow screens', () => {
  assert.ok(html.includes('modules/99-tbl-scroll.js')); const js = rd('modules/99-tbl-scroll.js'); assert.ok(js.includes('max-width: 760px')); assert.ok(js.includes('MQ.matches'));
});
done();
