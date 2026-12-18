/* ===== INVENTORY: YEAR-END STOCK COUNT (academic year ends 30 May, the new year starts 1 June) =====
   What it does, in plain words:
   - Once a year the Admin counts what is really on the shelf (ties, belts, books, uniforms...) and types it here.
   - The count is compared with what the system says. Every difference needs a reason and becomes a normal stock adjustment
     (with the Admin's name), so Reconcile still adds up.
   - Closing freezes the report for that year: opening stock, received, sold, returned, written off, counted, difference, value.
   - What was counted is the OPENING STOCK of the next year (1 June). Nothing is reset, nothing is lost.
   - A closing is add-only: it cannot be edited or deleted afterwards, and the server refuses anyone but the Admin.
   Existing sales, fees, returns and stock records are never rewritten. */

const INVENTORY_YEAR_CLOSINGS_KEY = 'inventory-year-closings';
OBJECT_BACKED_KEYS[INVENTORY_YEAR_CLOSINGS_KEY] = '/api/kv/' + INVENTORY_YEAR_CLOSINGS_KEY;
let inventoryYearClosings = [];
(function(){
  const prevLoad = loadInventory;
  loadInventory = async function(){
    await prevLoad();
    inventoryYearClosings = await storageGet(INVENTORY_YEAR_CLOSINGS_KEY, []);
    if(!Array.isArray(inventoryYearClosings)) inventoryYearClosings = [];
  };
})();

let ivYeYear = '';
const ivYeDraft = {};   // itemId -> { counted, kind, reason }

/* The academic year that is ending now: June to May. 2027-05-20 -> "2026-27"; 2027-06-02 -> "2027-28" (the Admin can still pick the older one). */
function ivYeYearFor(dateStr){
  const d = String(dateStr || new Date().toISOString().slice(0, 10));
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  const start = m >= 6 ? y : y - 1;
  return start + '-' + String((start + 1) % 100).padStart(2, '0');
}
function ivYeCloseDate(year){ return (Number(String(year).slice(0, 4)) + 1) + '-05-30'; }
function ivYeNextStart(year){ return (Number(String(year).slice(0, 4)) + 1) + '-06-01'; }
function ivYeDmy(iso){ return /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : ''; }
function ivYeSorted(){ return inventoryYearClosings.slice().sort((a, b) => String(a.academicYear).localeCompare(String(b.academicYear))); }
function ivYeClosingFor(year){ return inventoryYearClosings.find(c => c.academicYear === year) || null; }
function ivYePrevClosing(year){ return ivYeSorted().filter(c => String(c.academicYear) < String(year)).pop() || null; }
function ivYeYears(){
  const set = new Set([ivYeYearFor(), ivYeYearFor(new Date(Date.now() - 366 * 86400000).toISOString().slice(0, 10))]);
  inventoryYearClosings.forEach(c => set.add(c.academicYear));
  return Array.from(set).sort().reverse();
}
const ivYeInt = v => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= 0 && Math.floor(n) === n ? n : null; };

/* One product's year: opening + received - sold + back - to vendor - teacher copies + adjusted = what the system expects.
   Opening is last year's counted quantity. For the very first closing (or a product new this year) the opening is worked out from the records. */
function ivYeBuildLine(it, counted, kind, reason, prev){
  const mv = ivMovements(it.id);
  const system = Number(it.quantity) || 0;
  const lp = prev ? (prev.lines || []).find(l => l.itemId === it.id) : null;
  const sn = lp && lp.snap ? lp.snap : null;
  const d = k => mv[k] - (sn ? (Number(sn[k]) || 0) : 0);
  const received = d('received'), sold = d('sold'), returned = d('returned'), vendorReturned = d('vendorReturned');
  const teacherNet = d('teacherOut') - d('teacherBack');
  const adjusted = mv.adjusted - (sn ? (Number(sn.adjusted) || 0) : 0);
  const net = received - sold + returned - vendorReturned - teacherNet + adjusted;
  const opening = lp ? (Number(lp.counted) || 0) : system - net;
  const unrecorded = system - (opening + net);
  const diff = counted - system;
  const cost = Number(it.costPrice) || 0;
  return {
    itemId: it.id, name: typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name,
    opening, received, sold, returned, vendorReturned, teacherNet, adjusted, unrecorded,
    system, counted, diff, kind: diff ? kind : '', reason: diff ? reason : '',
    unitCost: cost, closingValue: ivR2(counted * cost), diffValue: ivR2(diff * cost),
    snap: { received: mv.received, sold: mv.sold, returned: mv.returned, vendorReturned: mv.vendorReturned, teacherOut: mv.teacherOut, teacherBack: mv.teacherBack, adjusted: mv.adjusted + diff },
  };
}
function ivYeTotals(lines){
  const t = { items: lines.length, system: 0, counted: 0, short: 0, excess: 0, shortValue: 0, excessValue: 0, value: 0 };
  lines.forEach(l => {
    t.system += l.system; t.counted += l.counted; t.value += l.closingValue;
    if(l.diff < 0){ t.short += -l.diff; t.shortValue += -l.diffValue; } else if(l.diff > 0){ t.excess += l.diff; t.excessValue += l.diffValue; }
  });
  t.value = ivR2(t.value); t.shortValue = ivR2(t.shortValue); t.excessValue = ivR2(t.excessValue);
  return t;
}

function renderInventoryYearEndTab(body){
  const isAdmin = !!currentUser && currentUser.role === 'Admin';
  const years = ivYeYears();
  if(!ivYeYear || years.indexOf(ivYeYear) < 0) ivYeYear = years[0];
  const cl = ivYeClosingFor(ivYeYear);
  const today = new Date().toISOString().slice(0, 10);
  const due = ivYeCloseDate(ivYeYear);
  const yearOpts = years.map(y => `<option value="${y}"${y === ivYeYear ? ' selected' : ''}>${y}${ivYeClosingFor(y) ? ' (closed)' : ''}</option>`).join('');
  const head = `
    <div style="margin-bottom:14px;"><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('stockoverview')">← Back to Stock Overview</button></div>
    <div class="dash-section-title"><div><span class="eyebrow-sm">Inventory</span><h3>Year-end stock count</h3></div></div>
    <p style="font-size:0.84rem; margin:0 0 12px; color:var(--ink-soft);">The academic year ends on <b>30 May</b> and the next one starts on <b>1 June</b>. Count what is on the shelf, enter it here and close the year. What you counted becomes next year's opening stock. Nothing is reset or lost.</p>
    <div class="f-field" style="max-width:240px; margin-bottom:14px;"><label>Academic year</label><select onchange="ivYeYear=this.value; renderInventoryBody();">${yearOpts}</select></div>`;
  if(cl){ body.innerHTML = head + ivYeReportHtml(cl); return; }
  const prev = ivYePrevClosing(ivYeYear);
  const items = inventoryItems.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const late = today > due, early = today < due.slice(0, 7) + '-15';
  const rows = items.map(it => {
    const dr = ivYeDraft[it.id] || {};
    const sys = Number(it.quantity) || 0;
    const diff = dr.counted === undefined || dr.counted === '' ? null : Number(dr.counted) - sys;
    return `<tr id="yeRow_${ivEsc(it.id)}">
      <td class="name-cell"><a href="#" onclick="event.preventDefault(); ivDrill('item','${ivEsc(it.id)}')">${ivEsc(typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name)}</a></td>
      <td>${sys}</td>
      <td><input type="number" min="0" step="1" style="width:90px;" value="${dr.counted === undefined ? '' : ivEsc(dr.counted)}" ${isAdmin ? '' : 'disabled'} oninput="ivYeInput('${ivEsc(it.id)}')" id="yeC_${ivEsc(it.id)}"></td>
      <td id="yeD_${ivEsc(it.id)}">${ivYeDiffHtml(diff)}</td>
      <td><select id="yeK_${ivEsc(it.id)}" ${isAdmin ? '' : 'disabled'} onchange="ivYeInput('${ivEsc(it.id)}')">${IV_ADJ_KINDS.map(k => `<option${(dr.kind || 'Count correction') === k ? ' selected' : ''}>${k}</option>`).join('')}</select></td>
      <td><input type="text" style="min-width:160px;" placeholder="Reason if different" value="${ivEsc(dr.reason || '')}" ${isAdmin ? '' : 'disabled'} oninput="ivYeInput('${ivEsc(it.id)}')" id="yeR_${ivEsc(it.id)}"></td>
    </tr>`;
  }).join('');
  body.innerHTML = head + `
    ${prev ? `<p style="font-size:0.82rem; margin:0 0 10px;">Opening stock for this year = last year's count (closed ${ivYeDmy(prev.closeDate)} by ${ivEsc(prev.by)}).</p>` : `<p style="font-size:0.82rem; margin:0 0 10px;">This is the first year-end count. The opening stock is worked out from your existing stock records.</p>`}
    ${late ? `<p style="font-size:0.82rem; color:var(--magenta); margin:0 0 10px;">The usual closing date, ${ivYeDmy(due)}, has passed. You can still close this year.</p>` : early ? `<p style="font-size:0.82rem; margin:0 0 10px;">The usual closing date is ${ivYeDmy(due)}. Do the count close to that date, after the last sale of the year.</p>` : ''}
    ${isAdmin ? '' : '<p style="font-size:0.82rem; color:var(--ink-soft); margin:0 0 10px;">Only the Admin can count and close the year. You can view this page.</p>'}
    <div class="table-wrap"><table>
      <thead><tr><th>Product</th><th>In system</th><th>Counted on shelf</th><th>Difference</th><th>Why</th><th>Reason</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6"><div class="empty-state"><b>No products yet</b></div></td></tr>'}</tbody></table></div>
    <div id="yeSummary" style="margin:12px 0; font-size:0.85rem;"></div>
    ${isAdmin && items.length ? `<div style="display:flex; gap:8px; flex-wrap:wrap;">
      <button class="btn btn-ghost btn-sm" onclick="ivYeFillSystem()">Fill all with the system quantity</button>
      <button class="btn btn-primary btn-sm" onclick="ivYeClose()">Close ${ivEsc(ivYeYear)} and open ${ivYeDmy(ivYeNextStart(ivYeYear))}</button></div>` : ''}`;
  ivYeSummary();
}
function ivYeDiffHtml(diff){
  if(diff === null || !Number.isFinite(diff)) return '<span style="color:var(--ink-soft);">—</span>';
  return diff === 0 ? '<span class="pill">OK</span>' : `<span class="balance-tag due">${diff > 0 ? '+' : ''}${diff}</span>`;
}
function ivYeRead(itemId){
  const c = document.getElementById('yeC_' + itemId);
  return { counted: c ? c.value : '', kind: (document.getElementById('yeK_' + itemId) || {}).value || 'Count correction', reason: ((document.getElementById('yeR_' + itemId) || {}).value || '').trim() };
}
function ivYeInput(itemId){
  const it = inventoryItems.find(x => x.id === itemId); if(!it) return;
  const r = ivYeRead(itemId); ivYeDraft[itemId] = r;
  const n = ivYeInt(r.counted);
  const cell = document.getElementById('yeD_' + itemId); if(cell) cell.innerHTML = ivYeDiffHtml(n === null ? null : n - (Number(it.quantity) || 0));
  ivYeSummary();
}
function ivYeSummary(){
  const el = document.getElementById('yeSummary'); if(!el) return;
  let counted = 0, missing = 0, same = 0, short = 0, excess = 0, shortV = 0, excessV = 0;
  inventoryItems.forEach(it => {
    const n = ivYeInt((ivYeDraft[it.id] || {}).counted);
    if(n === null){ missing++; return; }
    counted++;
    const d = n - (Number(it.quantity) || 0), c = Number(it.costPrice) || 0;
    if(d === 0) same++; else if(d < 0){ short += -d; shortV += -d * c; } else { excess += d; excessV += d * c; }
  });
  el.innerHTML = `<b>${counted}</b> of ${inventoryItems.length} products counted${missing ? ` · <span style="color:var(--magenta);">${missing} still to count</span>` : ''} · ${same} match` +
    (short ? ` · <span style="color:var(--magenta);">short ${short} unit(s) (cost ${fmtMoney(ivR2(shortV))})</span>` : '') + (excess ? ` · extra ${excess} unit(s) (cost ${fmtMoney(ivR2(excessV))})` : '');
}
function ivYeFillSystem(){
  inventoryItems.forEach(it => { const c = document.getElementById('yeC_' + it.id); if(c && c.value === ''){ c.value = Number(it.quantity) || 0; ivYeInput(it.id); } });
}

async function ivYeClose(){
  if(!currentUser || currentUser.role !== 'Admin'){ showToast('Only the Admin can close the year.'); return; }
  const year = ivYeYear;
  if(ivYeClosingFor(year)){ showToast('This year is already closed.'); return; }
  // Read what is on screen BEFORE reloading, then work on the freshest stock records.
  const typed = {}; inventoryItems.forEach(it => { typed[it.id] = ivYeRead(it.id); });
  try{ await loadInventory(); }catch(e){ showToast('Could not load the latest stock. Please try again.'); return; }
  if(ivYeClosingFor(year)){ showToast('This year was just closed by someone else.'); renderInventoryBody(); return; }
  const prev = ivYePrevClosing(year);
  const lines = [], problems = [];
  inventoryItems.forEach(it => {
    const t = typed[it.id] || { counted: '', kind: 'Count correction', reason: '' };
    const n = ivYeInt(t.counted);
    if(n === null){ problems.push((it.name || it.id) + ': enter the counted quantity (a whole number, 0 or more)'); return; }
    const diff = n - (Number(it.quantity) || 0);
    if(diff && t.reason.length < 3) problems.push((it.name || it.id) + ': a reason is needed for the difference of ' + diff);
    lines.push(ivYeBuildLine(it, n, t.kind, t.reason, prev));
  });
  if(!lines.length){ showToast('There are no products to count.'); return; }
  if(problems.length){ showToast(problems[0] + (problems.length > 1 ? ' (and ' + (problems.length - 1) + ' more)' : '')); return; }
  const tot = ivYeTotals(lines);
  const msg = `Close ${year}? ${tot.items} products counted, stock value ${fmtMoney(tot.value)}.` +
    (tot.short || tot.excess ? ` Differences: ${tot.short} short (cost ${fmtMoney(tot.shortValue)}), ${tot.excess} extra (cost ${fmtMoney(tot.excessValue)}). They are recorded as stock adjustments.` : ' Every count matches the system.') +
    ` The counted stock becomes the opening stock on ${ivYeDmy(ivYeNextStart(year))}. A closed year cannot be changed.`;
  if(!await showConfirmDialog(msg, { title: 'Close the year', okText: 'Yes, close the year' })) return;
  const today = new Date().toISOString().slice(0, 10), ts = Date.now();
  lines.forEach(l => {
    if(!l.diff) return;
    const it = inventoryItems.find(x => x.id === l.itemId);
    inventoryAdjustments.push({ id: 'iadj_' + ts + '_' + l.itemId, itemId: l.itemId, itemName: it.name, qty: l.diff, unitCost: l.unitCost, kind: l.kind, reason: 'Year-end count ' + year + ': ' + l.reason, by: currentUser.name, date: today, before: l.system, after: l.counted });
    it.quantity = l.counted;
  });
  const rec = { id: 'iyc_' + ts, academicYear: year, closeDate: ivYeCloseDate(year), nextYearStarts: ivYeNextStart(year), at: new Date().toISOString(), by: currentUser.name, totals: tot, lines };
  const changed = lines.some(l => l.diff);
  let ok = true;
  if(changed){
    ok = await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantities');
    ok = ok && await saveKeySafely(INVENTORY_ADJUSTMENTS_KEY, inventoryAdjustments, 'The adjustment records');
  }
  if(!ok){ warnPartialAndReload('The year-end adjustments were only partly saved. Reloading the latest data. Please check the Reconcile page, then close the year again.'); return; }
  inventoryYearClosings.push(rec);
  if(!await saveKeySafely(INVENTORY_YEAR_CLOSINGS_KEY, inventoryYearClosings, 'The year closing')){ warnPartialAndReload('The stock was adjusted but the year closing was not saved. Reloading. Please open Year-end Count and close the year again.'); return; }
  Object.keys(ivYeDraft).forEach(k => delete ivYeDraft[k]);
  renderInventoryBody();
  showToast('Year ' + year + ' closed. Counted stock is the opening stock for ' + ivYeDmy(ivYeNextStart(year)) + '.', 'burst');
}

function ivYeReportHtml(cl){
  const L = cl.lines || [], t = cl.totals || ivYeTotals(L);
  const row = l => `<tr>
    <td class="name-cell"><a href="#" onclick="event.preventDefault(); ivDrill('item','${ivEsc(l.itemId)}')">${ivEsc(l.name)}</a></td>
    <td>${l.opening}</td><td>${l.received}</td><td>${l.sold}</td><td>${l.returned}</td><td>${l.vendorReturned}</td><td>${l.teacherNet}</td><td>${l.adjusted}</td>
    <td>${l.unrecorded ? `<span class="balance-tag due">${l.unrecorded > 0 ? '+' : ''}${l.unrecorded}</span>` : '0'}</td>
    <td>${l.system}</td><td><b>${l.counted}</b></td>
    <td>${l.diff === 0 ? '<span class="pill">OK</span>' : `<span class="balance-tag due" title="${ivEsc(l.kind + ': ' + l.reason)}">${l.diff > 0 ? '+' : ''}${l.diff}</span>`}</td>
    <td>${fmtMoney(l.closingValue)}</td></tr>`;
  const diffs = L.filter(l => l.diff);
  return `
    <div class="profile-card" style="margin-bottom:14px;">
      <p style="margin:0 0 4px; font-size:0.9rem;"><b>${ivEsc(cl.academicYear)} is closed.</b> Counted for ${ivYeDmy(cl.closeDate)} by ${ivEsc(cl.by)} on ${ivEsc(String(cl.at).slice(0, 10))}.</p>
      <p style="margin:0; font-size:0.85rem;">Opening stock for <b>${ivYeDmy(cl.nextYearStarts)}</b>: <b>${t.counted}</b> units in ${t.items} products, worth <b>${fmtMoney(t.value)}</b> at cost.
      ${t.short ? ` Short: ${t.short} units (cost ${fmtMoney(t.shortValue)}).` : ''}${t.excess ? ` Extra: ${t.excess} units (cost ${fmtMoney(t.excessValue)}).` : ''}</p>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Product</th><th>Opening</th><th>Received</th><th>Sold</th><th>Back from buyers</th><th>To vendor</th><th>Teacher copies (out)</th><th>Adjusted</th><th>Unrecorded change</th><th>System at close</th><th>Counted</th><th>Difference</th><th>Value (cost)</th></tr></thead>
      <tbody>${L.map(row).join('')}
      <tr><td><b>Total</b></td><td colspan="8"></td><td><b>${t.system}</b></td><td><b>${t.counted}</b></td><td></td><td><b>${fmtMoney(t.value)}</b></td></tr></tbody></table></div>
    <p style="font-size:0.78rem; color:var(--ink-soft); margin:8px 0;">Opening + received − sold + back from buyers − to vendor − teacher copies ± adjusted ± unrecorded change = system at close. "Unrecorded change" is stock that moved without a record; it should be 0. Click a product to see its full history.</p>
    ${diffs.length ? `<div class="dash-section-title"><div><span class="eyebrow-sm">Differences found</span><h3>Reasons recorded</h3></div></div>
      <div class="table-wrap"><table><thead><tr><th>Product</th><th>System</th><th>Counted</th><th>Difference</th><th>Why</th><th>Reason</th><th>Cost</th></tr></thead><tbody>
      ${diffs.map(l => `<tr><td>${ivEsc(l.name)}</td><td>${l.system}</td><td>${l.counted}</td><td>${l.diff > 0 ? '+' : ''}${l.diff}</td><td>${ivEsc(l.kind)}</td><td>${ivEsc(l.reason)}</td><td>${fmtMoney(l.diffValue)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <div style="margin-top:12px;"><button class="btn btn-ghost btn-sm" onclick="ivYeCsv('${ivEsc(cl.academicYear)}')">Download as spreadsheet (CSV)</button></div>`;
}
function ivYeCsv(year){
  const cl = ivYeClosingFor(year); if(!cl) return;
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const head = ['Product', 'Opening', 'Received', 'Sold', 'Back from buyers', 'To vendor', 'Teacher copies out', 'Adjusted', 'Unrecorded change', 'System at close', 'Counted', 'Difference', 'Why', 'Reason', 'Unit cost', 'Closing value'];
  const rows = (cl.lines || []).map(l => [l.name, l.opening, l.received, l.sold, l.returned, l.vendorReturned, l.teacherNet, l.adjusted, l.unrecorded, l.system, l.counted, l.diff, l.kind, l.reason, l.unitCost, l.closingValue]);
  const csv = '\ufeff' + [head].concat(rows).map(r => r.map(q).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'stock-year-end-' + year + '.csv';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
INV_TAB_PERM_KEYS.yearend = 'inventory_yearend';
