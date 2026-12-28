/* ===== MID-YEAR JOINING FEE RULE =====
 *
 * A child who joins part-way through the year is billed only for the months that are left.
 *   - Joined in June, July or August (up to the "full-year" month)  ->  the whole year, as always.
 *   - Joined after that: on or before the cut-off day (15th)  ->  billed from the joining month;
 *                        after the cut-off day               ->  billed from the NEXT month.
 *   - Only the monthly-style heads (Tuition, Bus, Hostel) are reduced. One-time fees (admission, books/stock) are never reduced.
 *
 * Safety rules (this is money):
 *   - It is a SNAPSHOT saved on the student's own record (student.joinFee) when the child is admitted. Switching the rule off or changing
 *     the policy later never moves a figure that was already set; an Admin changes it only through "Change months", with a reason.
 *   - A snapshot belongs to one academic year. Next year the same child is billed the full year again.
 *   - Existing students are never touched: the rule only stamps NEW admissions made while it is switched ON.
 *
 * Section 1 is pure (no DOM, no globals) and is used by the screens, the reports and the server's fee reminders. It is unit-tested in Node.
 * Section 2 is a thin adapter over the app's globals.
 */

const JOINING_FEE_KEY = 'joining-fee-policy';
if(typeof OBJECT_BACKED_KEYS !== 'undefined') OBJECT_BACKED_KEYS[JOINING_FEE_KEY] = '/api/kv/' + JOINING_FEE_KEY;

/* ---------- 1. Pure logic ---------- */
const JF_HEADS = ['fee', 'bus', 'hostel'];
const JF_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function jfClamp(v, lo, hi, d){ const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d; }
function jfPolicy(p){
  p = p || {}; const h = p.heads || {};
  return {
    on: p.on === true,                                   // ships OFF: a school turns it on knowingly
    startMonth: jfClamp(p.startMonth, 1, 12, 6),         // the academic year starts in June
    afterMonth: jfClamp(p.afterMonth, 1, 12, 8),         // joined up to the end of this month (August) = full year
    yearMonths: jfClamp(p.yearMonths, 1, 12, 12),        // how many months the yearly fee is shared over (a school that bills June–March uses 10)
    cutoffDay: jfClamp(p.cutoffDay, 1, 28, 15),          // on/before this day = from this month, after = from next month
    heads: { fee: h.fee !== false, bus: h.bus !== false, hostel: h.hostel !== false },
  };
}
function jfAyStartYear(ay){ const m = /^(\d{4})/.exec(String(ay || '')); return m ? +m[1] : null; }
function jfMonthLabel(ym){ const m = /^(\d{4})-(\d{2})$/.exec(ym || ''); return m ? JF_MONTHS[+m[2] - 1] + ' ' + m[1] : ''; }
// Works out the months left for a child who joined on joinISO in academic year ay.
function jfPlan(policy, joinISO, ay){
  const P = jfPolicy(policy), y0 = jfAyStartYear(ay), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(joinISO || '');
  if(!m || y0 === null) return { applies: false, months: 12, reason: 'no-date' };
  const y = +m[1], mo = +m[2], d = +m[3];
  const base = y0 * 12 + P.startMonth - 1, idx = (y * 12 + mo - 1) - base;
  if(idx < 0) return { applies: false, months: 12, reason: 'before-year' };
  if(idx > 11) return { applies: false, months: 12, reason: 'after-year' };
  const cutIdx = (P.afterMonth - P.startMonth + 12) % 12;
  if(idx <= cutIdx) return { applies: false, months: 12, reason: 'full-year' };
  const nextMonth = d > P.cutoffDay, fromIdx = idx + (nextMonth ? 1 : 0), months = Math.max(0, P.yearMonths - fromIdx);
  const abs = base + fromIdx, fy = Math.floor(abs / 12), fm = (abs % 12) + 1;
  return { applies: true, months, yearMonths: P.yearMonths, nextMonth, fromMonth: months > 0 ? fy + '-' + String(fm).padStart(2, '0') : '', joinISO };
}
// The record kept on the student. null when the full year applies.
function jfSnapshot(policy, joinISO, ay, who, atISO){
  const P = jfPolicy(policy), pl = jfPlan(P, joinISO, ay);
  if(!pl.applies) return null;
  return { ay, joinDate: joinISO, months: pl.months, yearMonths: pl.yearMonths, fromMonth: pl.fromMonth, heads: { ...P.heads }, cutoffDay: P.cutoffDay, nextMonth: pl.nextMonth, by: who || '', at: atISO || '' };
}
// Admin override: a new number of months, with a reason. The original figure stays on the record.
function jfOverride(snap, months, reason, who, atISO, fixedFee){
  if(!snap) return null;
  const m = jfClamp(months, 0, jfClamp(snap.yearMonths, 1, 12, 12), snap.months);
  const fixed = { ...(snap.fixed || {}) };
  if(fixedFee === '' || fixedFee === null || fixedFee === undefined || !Number.isFinite(Number(fixedFee))) delete fixed.fee; else fixed.fee = Math.max(0, Math.round(Number(fixedFee)));
  return { ...snap, fixed, originalMonths: snap.originalMonths !== undefined ? snap.originalMonths : snap.months, months: m, overridden: true, overrideReason: String(reason || '').slice(0, 200), overrideBy: who || '', overrideAt: atISO || '' };
}
// Share of the year this child is billed for a fee head (1 = the full year).
function jfFactor(snap, ay, head){
  if(!snap || typeof snap !== 'object' || snap.ay !== ay) return 1;
  if(!snap.heads || snap.heads[head] !== true) return 1;
  const ym = jfClamp(snap.yearMonths, 1, 12, 12), m = jfClamp(snap.months, 0, ym, ym);
  return m / ym;
}
// What this child is billed for a head: an exact amount the Admin typed (fixed), else the months share. Never throws.
function jfAdjust(snap, ay, head, amount){
  if(snap && typeof snap === 'object' && snap.ay === ay && snap.heads && snap.heads[head] === true && snap.fixed && snap.fixed[head] !== undefined && snap.fixed[head] !== null && snap.fixed[head] !== '' && Number.isFinite(Number(snap.fixed[head])))
    return Math.max(0, Math.round(Number(snap.fixed[head])));
  return jfAmount(amount, jfFactor(snap, ay, head));
}
function jfAmount(amount, factor){ const a = Number(amount) || 0; return factor >= 1 ? a : Math.round(a * factor); }

/* ---------- 2. Adapter over the app's globals ---------- */
let joiningFeePolicy = jfPolicy({});
async function loadJoiningFeePolicy(){ joiningFeePolicy = jfPolicy(await storageGet(JOINING_FEE_KEY, {})); }

// What the fee screens, reports and totals use. Never throws; 1 means "no change".
function joinFeeFactor(s, head){ try{ return jfFactor(s && s.joinFee, currentAcademicYearValue, head); }catch(e){ return 1; } }
function joinFeeAdjust(s, head, amount){ try{ return jfAdjust(s && s.joinFee, currentAcademicYearValue, head, amount); }catch(e){ return Number(amount) || 0; } }

// Called when a NEW student is admitted (never on import or edit). Returns the snapshot or null.
function jfStampNewAdmission(data){
  try{
    if(!joiningFeePolicy.on) return null;
    const join = /^\d{4}-\d{2}-\d{2}$/.test(data.admDate || '') ? data.admDate : localISODate();
    return jfSnapshot(joiningFeePolicy, join, currentAcademicYearValue, currentUser && currentUser.name, new Date().toISOString());
  }catch(e){ return null; }
}

function jfCanChange(){ return !!currentUser && jfPermFor(currentUser.role, 'edit'); }
function jfPermFor(role, action){ return role === 'Admin' || (typeof getSubModuleAccess === 'function' && !!getSubModuleAccess(role, 'managefee_joining', 'managefee', action)); }

// ---- Banner on the student's fee page ----
function jfBannerHtml(s){
  const sn = s && s.joinFee;
  if(!sn || sn.ay !== currentAcademicYearValue) return '';
  const heads = JF_HEADS.filter(h => sn.heads && sn.heads[h]).map(h => ({ fee: 'Tuition', bus: 'Bus', hostel: 'Hostel' }[h]));
  const note = sn.months <= 0 ? 'Nothing is billed for the rest of this year.'
    : 'Billed from <b>' + escapeHtml(jfMonthLabel(sn.fromMonth)) + '</b> — <b>' + sn.months + ' of ' + (sn.yearMonths || 12) + ' months</b> of ' + heads.join(', ') + '.';
  const fx = sn.fixed && sn.fixed.fee !== undefined ? ' Tuition set to ₹' + Number(sn.fixed.fee).toLocaleString('en-IN') + ' by the Admin.' : '';
  const why = fx + (sn.overridden ? ' Changed by ' + escapeHtml(sn.overrideBy || '') + ' from ' + sn.originalMonths + ' months: ' + escapeHtml(sn.overrideReason || '') + '.'
    : ' Joined ' + escapeHtml(fmtISODate(sn.joinDate)) + (sn.nextMonth ? ' (after the ' + sn.cutoffDay + 'th, so billing starts next month).' : ' (on or before the ' + sn.cutoffDay + 'th, so this month counts).'));
  return '<div class="sf-kpi sf-kpi--plain" style="margin:0 0 14px;display:flex;gap:14px;flex-wrap:wrap;align-items:center;justify-content:space-between;"><div><span>Joined during the year</span><b style="font-size:1rem;">' + note + '</b><small>' + why + ' One-time fees (admission, books) are not reduced.</small></div>' +
    (jfCanChange() ? '<button type="button" class="btn btn-ghost btn-sm" onclick="jfOpenChange(\'' + escapeHtml(s.id) + '\')">Change months / amount</button>' : '') + '</div>';
}
function jfOpenChange(sid){
  if(!jfCanChange()){ showToast("You don't have permission to change this."); return; }
  const s = students.find(x => x.id === sid); if(!s || !s.joinFee) return;
  const ymax = s.joinFee.yearMonths || 12;
  const opts = [...Array(ymax + 1).keys()].map(m => '<option value="' + m + '"' + (m === s.joinFee.months ? ' selected' : '') + '>' + m + ' month' + (m === 1 ? '' : 's') + '</option>').join('');
  rfOpenModal('<h3 style="margin:0 0 6px;">Months billed — ' + escapeHtml(rfStudentName(sid)) + '</h3>' +
    '<div style="font-size:.85rem;color:var(--ink-soft);margin-bottom:12px;">Tuition, bus and hostel are billed for this many months (yearly amount × months ÷ ' + ymax + '). Fees already collected are never changed.</div>' +
    '<input type="hidden" id="jfSid" value="' + escapeHtml(sid) + '">' +
    '<div class="f-field" style="margin-bottom:10px;"><label>Months billed</label><select id="jfMonths">' + opts + '</select></div>' +
    '<div class="f-field" style="margin-bottom:10px;"><label>Or type the exact Tuition amount (₹) — leave empty to use the months</label><input type="number" min="0" id="jfFixed" value="' + (s.joinFee.fixed && s.joinFee.fixed.fee !== undefined ? s.joinFee.fixed.fee : '') + '" placeholder="For example: 4000"></div>' +
    '<div class="f-field" style="margin-bottom:10px;"><label>Reason (required)</label><input type="text" id="jfReason" maxlength="200" placeholder="For example: transfer student, school agreed full year"></div>' +
    '<div class="modal-actions" style="display:flex;gap:10px;justify-content:flex-end;"><button type="button" class="btn btn-ghost" onclick="rfCloseModal()">Cancel</button><button type="button" class="btn btn-primary" onclick="jfSaveChange()">Save</button></div>');
}
async function jfSaveChange(){
  const sid = document.getElementById('jfSid').value, reason = document.getElementById('jfReason').value.trim(), months = document.getElementById('jfMonths').value, fixedFee = document.getElementById('jfFixed').value;
  if(!reason){ showToast('Please write the reason.'); return; }
  const s = students.find(x => x.id === sid); if(!s || !s.joinFee || !jfCanChange()) return;
  s.joinFee = jfOverride(s.joinFee, months, reason, currentUser.name, new Date().toISOString(), fixedFee);
  await persist();
  rfCloseModal(); showToast('Months billed updated.');
  if(typeof renderFeeBody === 'function') renderFeeBody();
}

// ---- Settings card (Admin and anyone given the permission) ----
function jfSettingsHtml(){
  const P = joiningFeePolicy, can = jfCanChange(), dis = can ? '' : ' disabled';
  const monthOpts = sel => JF_MONTHS.map((n, i) => '<option value="' + (i + 1) + '"' + (i + 1 === sel ? ' selected' : '') + '>' + n + '</option>').join('');
  return '<div class="sf-card" style="padding:20px;margin-bottom:24px;"><h3 style="margin:0 0 4px;">Children who join during the year</h3>' +
    '<p style="font-size:.85rem;margin:0 0 12px;opacity:.8;">Bills a new child only for the months that are left. It applies to <b>new admissions made after you switch it on</b>; nobody already admitted is changed. Each child\'s figure is saved on their own record.</p>' +
    '<label style="display:flex;gap:8px;align-items:center;margin-bottom:12px;"><input type="checkbox" id="jfOn"' + (P.on ? ' checked' : '') + dis + '> Charge new mid-year joiners only for the months left</label>' +
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;">' +
    '<label class="sf-field"><span>Academic year starts in</span><select id="jfStart"' + dis + '>' + monthOpts(P.startMonth) + '</select></label>' +
    '<label class="sf-field"><span>Joined up to the end of … pays the full year</span><select id="jfAfter"' + dis + '>' + monthOpts(P.afterMonth) + '</select></label>' +
    '<label class="sf-field"><span>Months the yearly fee is shared over (June–March school = 10)</span><input type="number" min="1" max="12" id="jfYm" value="' + P.yearMonths + '"' + dis + '></label>' +
    '<label class="sf-field"><span>Joined on or before this day = this month counts</span><input type="number" min="1" max="28" id="jfCut" value="' + P.cutoffDay + '"' + dis + '></label></div>' +
    '<div style="margin-top:10px;font-size:.88rem;">Reduced heads: ' + JF_HEADS.map(h => '<label style="margin-right:14px;"><input type="checkbox" id="jfH_' + h + '"' + (P.heads[h] ? ' checked' : '') + dis + '> ' + ({ fee: 'Tuition', bus: 'Bus', hostel: 'Hostel' }[h]) + '</label>').join('') + '</div>' +
    '<p style="font-size:.82rem;margin:10px 0 0;opacity:.8;">Admission fee, books and other one-time fees are never reduced. A child who joins after the cut-off day is billed from the next month.</p>' +
    (can ? '<div style="margin-top:12px;"><button type="button" class="btn btn-primary" onclick="jfSavePolicy()">Save</button></div>' : '<p class="note" style="margin-top:10px;">View only.</p>') + '</div>';
}
async function jfSavePolicy(){
  if(!jfCanChange()){ showToast("You don't have permission to change this."); return; }
  const g = id => document.getElementById(id);
  const next = jfPolicy({ on: g('jfOn').checked, startMonth: g('jfStart').value, afterMonth: g('jfAfter').value, cutoffDay: g('jfCut').value, yearMonths: g('jfYm').value, heads: { fee: g('jfH_fee').checked, bus: g('jfH_bus').checked, hostel: g('jfH_hostel').checked } });
  const ok = await storageSet(JOINING_FEE_KEY, next);
  if(ok === false){ showToast('Could not save. Please try again.'); return; }
  joiningFeePolicy = next; showToast('Saved. New mid-year joiners will follow this rule.');
}
