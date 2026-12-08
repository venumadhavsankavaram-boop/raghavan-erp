/* ===== INVENTORY INTEGRITY: one calculator, reconciliation, click-through records, stock adjustments =====
   Safe by design for a live school:
   - It never rewrites existing inventory records. Everything on this page is DERIVED from the
     existing lists (items, sales, returns, vendor returns, stock orders).
   - It writes only to two NEW lists: "inventory-baseline" (a one-time snapshot, only when the
     Admin presses "Start stock check") and "inventory-adjustments" (Admin-recorded changes with a reason).
   - Until the Admin starts the stock check, no stock number is changed by this file. */

const INVENTORY_BASELINE_KEY = 'inventory-baseline';
const INVENTORY_ADJUSTMENTS_KEY = 'inventory-adjustments';
OBJECT_BACKED_KEYS[INVENTORY_BASELINE_KEY] = '/api/kv/' + INVENTORY_BASELINE_KEY;
OBJECT_BACKED_KEYS[INVENTORY_ADJUSTMENTS_KEY] = '/api/kv/' + INVENTORY_ADJUSTMENTS_KEY;
const INVENTORY_TEACHER_ISSUES_KEY = 'inventory-teacher-issues';
OBJECT_BACKED_KEYS[INVENTORY_TEACHER_ISSUES_KEY] = '/api/kv/' + INVENTORY_TEACHER_ISSUES_KEY;
const INVENTORY_POLICY_KEY = 'inventory-policy';
OBJECT_BACKED_KEYS[INVENTORY_POLICY_KEY] = '/api/kv/' + INVENTORY_POLICY_KEY;
let inventoryPolicy = {};
const INVENTORY_COLLECTIONS_KEY = 'inventory-collections', INVENTORY_CLOSINGS_KEY = 'inventory-closings';
OBJECT_BACKED_KEYS[INVENTORY_COLLECTIONS_KEY] = '/api/kv/' + INVENTORY_COLLECTIONS_KEY;
OBJECT_BACKED_KEYS[INVENTORY_CLOSINGS_KEY] = '/api/kv/' + INVENTORY_CLOSINGS_KEY;
let inventoryCollections = [], inventoryClosings = [];
const INVENTORY_EDITIONS_KEY = 'inventory-editions';
OBJECT_BACKED_KEYS[INVENTORY_EDITIONS_KEY] = '/api/kv/' + INVENTORY_EDITIONS_KEY;
let inventoryBaseline = null, inventoryAdjustments = [], inventoryTeacherIssues = [], inventoryEditions = {};

(function(){
  const prevLoad = loadInventory;
  loadInventory = async function(){
    await prevLoad();
    inventoryBaseline = await storageGet(INVENTORY_BASELINE_KEY, null);
    if(inventoryBaseline && (typeof inventoryBaseline !== 'object' || Array.isArray(inventoryBaseline))) inventoryBaseline = null;
    inventoryAdjustments = await storageGet(INVENTORY_ADJUSTMENTS_KEY, []);
    if(!Array.isArray(inventoryAdjustments)) inventoryAdjustments = [];
    inventoryTeacherIssues = await storageGet(INVENTORY_TEACHER_ISSUES_KEY, []);
    if(!Array.isArray(inventoryTeacherIssues)) inventoryTeacherIssues = [];
    inventoryCollections = await storageGet(INVENTORY_COLLECTIONS_KEY, []); if(!Array.isArray(inventoryCollections)) inventoryCollections = [];
    inventoryClosings = await storageGet(INVENTORY_CLOSINGS_KEY, []); if(!Array.isArray(inventoryClosings)) inventoryClosings = [];
    inventoryPolicy = await storageGet(INVENTORY_POLICY_KEY, {});
    if(!inventoryPolicy || typeof inventoryPolicy !== 'object' || Array.isArray(inventoryPolicy)) inventoryPolicy = {};
    inventoryEditions = await storageGet(INVENTORY_EDITIONS_KEY, {});
    if(!inventoryEditions || typeof inventoryEditions !== 'object' || Array.isArray(inventoryEditions)) inventoryEditions = {};
  };
})();

const ivR2 = n => Math.round((Number(n) || 0) * 100) / 100;
const ivEsc = s => (typeof escapeHtml === 'function' ? escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s));

/* ---------- The ONE calculator every screen should use ---------- */
function ivCalcMoney(){
  const retBySale = {};
  inventoryReturns.forEach(r => {
    const b = retBySale[r.saleId] || (retBySale[r.saleId] = { qty: 0, value: 0, cash: 0, cost: 0 });
    b.qty += Number(r.qty) || 0; b.value += Number(r.refundAmount) || 0; b.cash += Number(r.cashRefunded) || 0; b.cost += Number(r.costReversed) || 0;
  });
  const colBySale = {};
  inventoryCollections.forEach(c => { colBySale[c.saleId] = (colBySale[c.saleId] || 0) + (Number(c.amount) || 0); });
  const sefById = {};
  (typeof studentExtraFees !== 'undefined' ? studentExtraFees : []).forEach(e => { sefById[e.id] = e; });
  const lines = inventorySales.map(s => {
    const r = retBySale[s.id] || { qty: 0, value: 0, cash: 0, cost: 0 };
    const netValue = ivR2((Number(s.totalAmount) || 0) - r.value);
    const sef = s.sefId ? sefById[s.sefId] : null;
    // A student's balance is paid later through Manage Fee, so the student's fee record is the truth for them.
    const paidNet = sef ? ivR2(Number(sef.paidAmount) || 0) : ivR2((Number(s.paidAmount) || 0) - r.cash + (colBySale[s.id] || 0));
    const due = Math.max(0, ivR2(netValue - paidNet));
    const credit = Math.max(0, ivR2(paidNet - netValue));
    const netCost = ivR2((Number(s.totalCost) || 0) - r.cost);
    return { sale: s, retQty: r.qty, netQty: (Number(s.qty) || 0) - r.qty, netValue, paidNet, due, credit, netCost, profit: ivR2(netValue - netCost), refunded: r.value };
  });
  const sum = f => ivR2(lines.reduce((a, l) => a + f(l), 0));
  return {
    lines,
    gross: ivR2(inventorySales.reduce((a, s) => a + (Number(s.totalAmount) || 0), 0)),
    discounts: ivR2(inventorySales.reduce((a, s) => a + (Number(s.discount) || 0), 0)),
    returned: sum(l => l.refunded),
    net: sum(l => l.netValue), collected: sum(l => l.paidNet), due: sum(l => l.due), credit: sum(l => l.credit),
    cost: sum(l => l.netCost), profit: sum(l => l.profit), units: lines.reduce((a, l) => a + l.netQty, 0),
  };
}
function ivNetSold(itemId){
  const sold = inventorySales.filter(s => s.itemId === itemId).reduce((a, s) => a + (Number(s.qty) || 0), 0);
  const back = inventoryReturns.filter(r => r.itemId === itemId).reduce((a, r) => a + (Number(r.qty) || 0), 0);
  return sold - back;
}
// The existing Stock Overview and others call this; now it reads the one calculator (later payments included).
function inventoryNetTotals(){
  const m = ivCalcMoney();
  return { totalRevenue: m.net, totalCost: m.cost, totalProfit: m.profit, totalCollected: m.collected, totalDue: m.due };
}

/* ---------- Per-product stock proof ---------- */
// A record with no status is an older one saved before approvals existed: it counts as approved.
function ivTcIsApproved(x){ return !x.status || x.status === 'approved'; }
function ivSumBy(list, itemId, f){ return list.filter(x => x.itemId === itemId).reduce((a, x) => a + (Number(f(x)) || 0), 0); }
function ivReceivedQty(itemId){
  return inventoryPurchases.filter(o => o.itemId === itemId).reduce((a, o) => a + (o.receipts || []).reduce((b, r) => b + (Number(r.qty) || 0), 0), 0);
}
function ivMovements(itemId){
  return {
    received: ivReceivedQty(itemId),
    sold: ivSumBy(inventorySales, itemId, s => s.qty),
    returned: ivSumBy(inventoryReturns.filter(r => r.condition !== 'Damaged'), itemId, r => r.qty),   // a damaged return is not put back on the shelf
    vendorReturned: ivSumBy(inventoryVendorReturns, itemId, r => r.qty),
    adjusted: ivSumBy(inventoryAdjustments, itemId, a => a.qty),
    // Free teacher copies: out when issued; back in stock only when returned in good condition.
    // Only APPROVED issues and returns move stock. Waiting or rejected requests change nothing.
    teacherOut: ivSumBy(inventoryTeacherIssues.filter(ivTcIsApproved), itemId, i => i.qty),
    teacherBack: inventoryTeacherIssues.filter(i => i.itemId === itemId && ivTcIsApproved(i)).reduce((a, i) => a + (i.returns || []).filter(r => ivTcIsApproved(r) && r.condition === 'Good').reduce((b, r) => b + (Number(r.qty) || 0), 0), 0),
  };
}
/* ---------- Write-offs: the COST of copies and stock that left without bringing money in ----------
   Teacher copies that were lost, came back damaged, or that the teacher keeps (approved only), plus Admin adjustments of
   kind Damaged / Lost / Expired. Cost = quantity x the unit cost saved with the record (the product's cost today for older records). */
const IV_WRITEOFF_KINDS = ['Damaged', 'Lost / missing', 'Expired'];
function ivWriteOffs(){
  const costOf = (rec, itemId) => { if(rec.unitCost != null && rec.unitCost !== '') return Number(rec.unitCost) || 0; const it = inventoryItems.find(x => x.id === itemId); return it ? Number(it.costPrice) || 0 : 0; };
  const lines = [];
  inventoryTeacherIssues.filter(ivTcIsApproved).forEach(i => (i.returns || []).filter(ivTcIsApproved).forEach(r => {
    if(r.condition === 'Good') return;
    const q = Number(r.qty) || 0; if(!q) return;
    lines.push({ date: r.date, source: 'Teacher copy — ' + r.condition, itemId: i.itemId, itemName: i.itemName, qty: q, cost: ivR2(q * costOf(i, i.itemId)), who: i.staffName || '', note: r.note || '' });
  }));
  inventoryReturns.filter(r => r.condition === 'Damaged').forEach(r => {
    lines.push({ date: r.date, source: 'Buyer return — damaged', itemId: r.itemId, itemName: r.itemName, qty: Number(r.qty) || 0, cost: ivR2(Number(r.costReversed) || 0), who: r.processedBy || '', note: r.reason || '' });
  });
  inventoryAdjustments.filter(a => IV_WRITEOFF_KINDS.includes(a.kind) && Number(a.qty) < 0).forEach(a => {
    const q = -Number(a.qty);
    lines.push({ date: a.date, source: 'Stock adjustment — ' + a.kind, itemId: a.itemId, itemName: a.itemName, qty: q, cost: ivR2(q * costOf(a, a.itemId)), who: a.by || '', note: a.reason || '' });
  });
  const total = ivR2(lines.reduce((a, l) => a + l.cost, 0));
  const copies = ivR2(lines.filter(l => l.source.startsWith('Teacher')).reduce((a, l) => a + l.cost, 0));
  return { lines, total, copies, adjustments: ivR2(total - copies) };
}
function ivStockProof(it){
  const mv = ivMovements(it.id);
  if(!inventoryBaseline) return { started: false, mv, actual: Number(it.quantity) || 0 };
  const b = (inventoryBaseline.items || {})[it.id] || { qty: 0, received: 0, sold: 0, returned: 0, vendorReturned: 0, teacherOut: 0, teacherBack: 0 };
  const expected = (b.qty || 0) + (mv.received - (b.received || 0)) - (mv.sold - (b.sold || 0)) + (mv.returned - (b.returned || 0)) - (mv.vendorReturned - (b.vendorReturned || 0)) - (mv.teacherOut - (b.teacherOut || 0)) + (mv.teacherBack - (b.teacherBack || 0)) + mv.adjusted;
  const actual = Number(it.quantity) || 0;
  return { started: true, mv, base: b, expected, actual, diff: actual - expected, isNew: !(inventoryBaseline.items || {})[it.id] };
}

/* ---------- Start stock check (Admin, one time; writes ONLY the new baseline list) ---------- */
async function ivStartStockCheck(){
  if(!currentUser || currentUser.role !== 'Admin'){ showToast('Only the Admin can start the stock check.'); return; }
  if(inventoryBaseline){ showToast('The stock check is already started.'); return; }
  if(!await showConfirmDialog('Start the stock check? Today\'s stock quantities are saved as the starting point. Nothing in your existing stock, sales or fees is changed. From now on every difference is shown on this page.')) return;
  const items = {};
  inventoryItems.forEach(it => {
    const mv = ivMovements(it.id);
    items[it.id] = { qty: Number(it.quantity) || 0, received: mv.received, sold: mv.sold, returned: mv.returned, vendorReturned: mv.vendorReturned, teacherOut: mv.teacherOut, teacherBack: mv.teacherBack, name: it.name };
  });
  const snap = { startedAt: new Date().toISOString(), startedBy: currentUser.name, items };
  if(!await saveKeySafely(INVENTORY_BASELINE_KEY, snap, 'The stock check starting point')) return;
  inventoryBaseline = snap;
  renderInventoryBody();
  showToast('Stock check started. Today\'s stock is the starting point.', 'burst');
}

/* ---------- Typed stock changes are no longer silent ---------- */
(function(){
  const prevApply = applyInventoryItemSave;
  applyInventoryItemSave = async function(p){
    const old = p && p.editingId ? inventoryItems.find(x => x.id === p.editingId) : null;
    const oldQty = old ? (Number(old.quantity) || 0) : 0;
    await prevApply(p);
    if(!inventoryBaseline) return;
    const cur = p.editingId ? inventoryItems.find(x => x.id === p.editingId) : inventoryItems[inventoryItems.length - 1];
    if(!cur) return;
    const diff = (Number(cur.quantity) || 0) - (p.editingId ? oldQty : 0);
    if(!diff) return;
    // A brand-new product typed in with an opening quantity, or a quantity typed over an old one: record it.
    inventoryAdjustments.push({ id: 'iadj_' + Date.now() + '_' + cur.id, itemId: cur.id, itemName: cur.name, qty: diff, unitCost: Number(cur.costPrice) || 0, kind: p.editingId ? 'Typed in product form' : 'Opening stock of new product', reason: '', by: currentUser.name, date: new Date().toISOString().slice(0, 10) });
    await saveKeySafely(INVENTORY_ADJUSTMENTS_KEY, inventoryAdjustments, 'The stock change record');
  };
})();

/* ---------- Admin: record a stock adjustment with a reason (damage, loss, found, count fix) ---------- */
const IV_ADJ_KINDS = ['Damaged', 'Lost / missing', 'Expired', 'Found extra', 'Count correction'];
function ivOpenAdjustModal(itemId){
  if(!currentUser || currentUser.role !== 'Admin'){ showToast('Only the Admin can adjust stock.'); return; }
  const it = inventoryItems.find(x => x.id === itemId);
  if(!it){ showToast('Product not found.'); return; }
  ivpOpenModal(`
    <h4>Adjust stock — ${ivEsc(typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name)}</h4>
    <p style="font-size:0.8rem; color:var(--ink-soft); margin:4px 0 12px;"><b>${Number(it.quantity) || 0}</b> in stock now. Use this for damage, loss or a count correction. Every adjustment is kept with your name and reason.</p>
    <input type="hidden" id="ivaItem" value="${it.id}">
    <div class="f-field" style="margin-bottom:10px;"><label>Why</label><select id="ivaKind">${IV_ADJ_KINDS.map(k => `<option>${k}</option>`).join('')}</select></div>
    <div class="f-field" style="margin-bottom:10px;"><label>Counted quantity now (what is really on the shelf)</label><input type="number" id="ivaCounted" min="0" step="1" value="${Number(it.quantity) || 0}"></div>
    <div class="f-field" style="margin-bottom:14px;"><label>Reason / note (required)</label><input type="text" id="ivaReason" placeholder="e.g. 3 shirts torn in storage"></div>
    <div style="display:flex; gap:8px; justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="ivSubmitAdjust()">Save adjustment</button></div>
  `);
}
async function ivSubmitAdjust(){
  if(!currentUser || currentUser.role !== 'Admin') return;
  const it = inventoryItems.find(x => x.id === document.getElementById('ivaItem').value);
  if(!it) return;
  const kind = document.getElementById('ivaKind').value;
  const counted = Math.floor(Number(document.getElementById('ivaCounted').value));
  const reason = document.getElementById('ivaReason').value.trim();
  if(!(counted >= 0)){ showToast('Enter the counted quantity.'); return; }
  const diff = counted - (Number(it.quantity) || 0);
  if(!diff){ showToast('The counted quantity is the same as the stock. Nothing to adjust.'); return; }
  if(!reason){ showToast('A reason is required.'); return; }
  if(!inventoryBaseline){ showToast('Start the stock check first (Reconcile tab).'); return; }
  const before = Number(it.quantity) || 0;
  it.quantity = counted;
  const rec = { id: 'iadj_' + Date.now() + '_' + it.id, itemId: it.id, itemName: it.name, qty: diff, unitCost: Number(it.costPrice) || 0, kind, reason, by: currentUser.name, date: new Date().toISOString().slice(0, 10), before, after: counted };
  inventoryAdjustments.push(rec);
  let ok = await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  ok = ok && await saveKeySafely(INVENTORY_ADJUSTMENTS_KEY, inventoryAdjustments, 'The adjustment record');
  if(!ok){ warnPartialAndReload('The adjustment was only partly saved. Reloading the latest data — please check the Reconcile page before repeating it.'); return; }
  ivpCloseModal();
  renderInventoryBody();
  showToast(`Stock adjusted: ${diff > 0 ? '+' : ''}${diff}.`, 'burst');
}

/* ---------- Reconcile page ---------- */
function ivOpenStudentLedgerLink(studentId, label){
  return studentId ? `<a href="#" onclick="event.preventDefault(); if(typeof openStudentLedger==='function'){ switchView('managefee'); openStudentLedger('${ivEsc(studentId)}'); }">${ivEsc(label)}</a>` : ivEsc(label);
}
function renderInventoryReconcileTab(body){
  const m = ivCalcMoney();
  const isAdmin = currentUser && currentUser.role === 'Admin';
  const started = !!inventoryBaseline;
  const rows = inventoryItems.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map(it => ({ it, p: ivStockProof(it) }));
  const bad = rows.filter(r => r.p.started && r.p.diff !== 0);
  const moneyOk = Math.abs(ivR2(m.gross - m.returned - m.net)) < 0.01 && Math.abs(ivR2(m.net - m.collected - m.due + m.credit)) < 0.01;
  body.innerHTML = `
    <div style="margin-bottom:16px;"><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('stockoverview')">← Back to Stock Overview</button></div>
    ${ivRulesPanel()}
    <div class="dash-section-title"><div><span class="eyebrow-sm">Money</span><h3>Does the money add up?</h3></div></div>
    <div class="table-wrap" style="margin-bottom:8px;"><table><tbody>
      <tr><td>Billed (all sales, before discounts shown below)</td><td><b>${fmtMoney(m.gross)}</b></td><td><a href="#" onclick="event.preventDefault(); ivDrill('sales')">View records →</a></td></tr>
      <tr><td>Discounts given (already inside the billed figure)</td><td>${fmtMoney(m.discounts)}</td><td><a href="#" onclick="event.preventDefault(); ivDrill('discounts')">View records →</a></td></tr>
      <tr><td>− Value of items returned by buyers</td><td>${fmtMoney(m.returned)}</td><td><a href="#" onclick="event.preventDefault(); ivDrill('returns')">View records →</a></td></tr>
      <tr><td><b>= Net sales</b></td><td><b>${fmtMoney(m.net)}</b></td><td></td></tr>
      <tr><td>− Collected (at the counter and later through Manage Fee, after refunds)</td><td>${fmtMoney(m.collected)}</td><td><a href="#" onclick="event.preventDefault(); ivDrill('collected')">View records →</a></td></tr>
      <tr><td><b>= Still to be collected</b></td><td><b>${fmtMoney(m.due)}</b></td><td><a href="#" onclick="event.preventDefault(); ivDrill('due')">View records →</a></td></tr>
      <tr><td>Cost written off (teacher copies lost / damaged / kept, damaged and lost stock)</td><td>${fmtMoney(ivWriteOffs().total)}</td><td><a href="#" onclick="event.preventDefault(); ivDrill('writeoff')">View records →</a></td></tr>
      <tr><td><b>Profit after write-offs</b> (profit ${fmtMoney(m.profit)} − write-offs)</td><td><b>${fmtMoney(ivR2(m.profit - ivWriteOffs().total))}</b></td><td></td></tr>
      ${m.credit > 0 ? `<tr><td>Paid more than owed (credit to give back or adjust)</td><td style="color:var(--magenta);"><b>${fmtMoney(m.credit)}</b></td><td><a href="#" onclick="event.preventDefault(); ivDrill('credit')">View records →</a></td></tr>` : ''}
    </tbody></table></div>
    <p style="font-size:0.8rem; margin-bottom:24px; color:${moneyOk ? '#0f6a63' : 'var(--magenta)'};">${moneyOk ? '✔ Billed − returns − collected = still to be collected. The money adds up.' : '✖ The money does not add up. Please tell SVM EdTech with a screenshot.'}</p>

    <div class="dash-section-title"><div><span class="eyebrow-sm">Stock</span><h3>Does the stock add up?</h3></div></div>
    ${started ? `<p style="font-size:0.82rem; margin-bottom:10px;">Stock check started on <b>${ivEsc(String(inventoryBaseline.startedAt).slice(0, 10))}</b> by ${ivEsc(inventoryBaseline.startedBy)}. For each product: <b>starting stock + received − sold + returned by buyers − returned to vendor ± adjustments = expected</b>. A difference means stock changed without a record.</p>
      <p style="font-size:0.85rem; margin-bottom:12px;"><b style="color:${bad.length ? 'var(--magenta)' : '#0f6a63'};">${bad.length ? bad.length + ' product(s) do not match' : '✔ Every product matches'}</b></p>`
      : `<div class="profile-card" style="margin-bottom:14px;"><p style="font-size:0.85rem; margin-bottom:10px;">The stock check is <b>not started</b>. Starting it saves today's quantities as the starting point. It does not change any stock, sale or fee.</p>${isAdmin ? `<button class="btn btn-primary btn-sm" onclick="ivStartStockCheck()">Start stock check</button>` : '<p style="font-size:0.78rem;color:var(--ink-soft);">Only the Admin can start it.</p>'}</div>`}
    <div class="table-wrap"><table>
      <thead><tr><th>Product</th>${started ? '<th>Start</th><th>Received</th><th>Sold</th><th>Back from buyers</th><th>To vendor</th><th>Teacher copies (out)</th><th>Adjusted</th><th>Expected</th>' : '<th>Received</th><th>Sold</th><th>Back from buyers</th><th>To vendor</th><th>Teacher copies (out)</th>'}<th>In stock now</th>${started ? '<th>Difference</th>' : ''}<th></th></tr></thead>
      <tbody>${rows.length ? rows.map(({ it, p }) => {
        const mv = p.mv;
        const dRec = started ? ` (+${mv.received - (p.base.received || 0)})` : '';
        return `<tr>
          <td class="name-cell">${ivEsc(typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name)}${p.isNew ? ' <span class="pill">new</span>' : ''}</td>
          ${started ? `<td>${p.base.qty || 0}</td><td>${mv.received - (p.base.received || 0)}</td><td>${mv.sold - (p.base.sold || 0)}</td><td>${mv.returned - (p.base.returned || 0)}</td><td>${mv.vendorReturned - (p.base.vendorReturned || 0)}</td><td>${(mv.teacherOut - (p.base.teacherOut || 0)) - (mv.teacherBack - (p.base.teacherBack || 0))}</td><td>${mv.adjusted}</td><td>${p.expected}</td>`
                     : `<td>${mv.received}</td><td>${mv.sold}</td><td>${mv.returned}</td><td>${mv.vendorReturned}</td><td>${mv.teacherOut - mv.teacherBack}</td>`}
          <td><b>${p.actual}</b></td>
          ${started ? `<td>${p.diff === 0 ? '<span class="pill">OK</span>' : `<span class="balance-tag due">${p.diff > 0 ? '+' : ''}${p.diff}</span>`}</td>` : ''}
          <td style="white-space:nowrap;"><a href="#" onclick="event.preventDefault(); ivDrill('item','${it.id}')">History →</a>${isAdmin && started ? ` · <a href="#" onclick="event.preventDefault(); ivOpenAdjustModal('${it.id}')">Adjust</a>` : ''}</td>
        </tr>`;
      }).join('') : '<tr><td colspan="11"><div class="empty-state"><b>No products yet</b></div></td></tr>'}</tbody></table></div>
    ${started && inventoryAdjustments.length ? `<div class="dash-section-title" style="margin-top:24px;"><div><h3>Stock adjustments (every one is kept)</h3></div></div>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Change</th><th>Type</th><th>Reason</th><th>By</th></tr></thead><tbody>
      ${inventoryAdjustments.slice().sort((a, b) => String(b.id).localeCompare(String(a.id))).map(a => `<tr><td>${ivEsc(a.date)}</td><td class="name-cell">${ivEsc(a.itemName)}</td><td>${a.qty > 0 ? '+' : ''}${a.qty}${a.before != null ? ` <small>(${a.before} → ${a.after})</small>` : ''}</td><td>${ivEsc(a.kind)}</td><td>${ivEsc(a.reason || '— (typed in product form)')}</td><td>${ivEsc(a.by)}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
  `;
}

/* ---------- Click-through: every figure opens the records behind it ---------- */
let ivDrillState = { kind: '', itemId: '' };
function ivDrill(kind, itemId){
  ivDrillState = { kind, itemId: itemId || '' };
  inventoryTab = 'drill';
  renderInventoryBody();
  try{ window.scrollTo({ top: 0, behavior: 'instant' }); }catch(e){}
}
function renderInventoryDrillTab(body){
  const { kind, itemId } = ivDrillState;
  const m = ivCalcMoney();
  const titles = {
    sales: 'All sales', discounts: 'Sales with a discount', returns: 'Items returned by buyers', collected: 'Money collected', due: 'Money still to be collected',
    credit: 'Paid more than owed', profit: 'Profit by sale', vendor: 'Returned to vendor', products: 'All products', out: 'Out of stock', low: 'Low stock',
    stockvalue: 'Stock value (at cost)', item: 'History of one product', writeoff: 'Write-offs (cost of copies and stock lost, damaged or kept)',
  };
  const buyer = s => s.buyerType === 'Student' ? (() => { const st = (typeof students !== 'undefined' ? students : []).find(x => x.id === s.studentId); return ivOpenStudentLedgerLink(s.studentId, st ? st.lastName + ' ' + st.firstName : 'Student'); })() : ivEsc(s.buyerName || s.buyerType);
  let head = '', rows = '', total = '';
  const saleRows = (list, cols) => list.map(l => `<tr><td>${ivEsc(l.sale.date)}</td><td class="name-cell">${ivEsc(l.sale.itemName)} × ${l.sale.qty}${l.retQty ? ` <small>(${l.retQty} returned)</small>` : ''}</td><td>${buyer(l.sale)}</td>${cols(l)}</tr>`).join('');
  if(kind === 'sales' || kind === 'profit'){
    head = '<th>Date</th><th>Item</th><th>Buyer</th><th>Billed</th><th>Net after returns</th><th>Collected</th><th>Due</th>' + (kind === 'profit' ? '<th>Profit</th>' : '');
    rows = saleRows(m.lines, l => `<td>${fmtMoney(l.sale.totalAmount)}</td><td>${fmtMoney(l.netValue)}</td><td>${fmtMoney(l.paidNet)}</td><td>${fmtMoney(l.due)}</td>${kind === 'profit' ? `<td>${fmtMoney(l.profit)}</td>` : ''}`);
    total = kind === 'profit' ? `Total profit ${fmtMoney(m.profit)}` : `Net sales ${fmtMoney(m.net)} · Collected ${fmtMoney(m.collected)} · Due ${fmtMoney(m.due)}`;
  }else if(kind === 'discounts'){
    const ls = m.lines.filter(l => Number(l.sale.discount) > 0);
    head = '<th>Date</th><th>Item</th><th>Buyer</th><th>Discount</th><th>Sold for</th>';
    rows = saleRows(ls, l => `<td>${fmtMoney(l.sale.discount)}</td><td>${fmtMoney(l.sale.totalAmount)}</td>`);
    total = `Discounts ${fmtMoney(ivR2(ls.reduce((a, l) => a + (Number(l.sale.discount) || 0), 0)))}`;
  }else if(kind === 'collected'){
    const ls = m.lines.filter(l => l.paidNet !== 0);
    head = '<th>Date</th><th>Item</th><th>Buyer</th><th>Collected (net of refunds)</th>';
    rows = saleRows(ls, l => `<td>${fmtMoney(l.paidNet)}</td>`);
    total = `Collected ${fmtMoney(m.collected)}`;
  }else if(kind === 'due' || kind === 'credit'){
    const ls = m.lines.filter(l => kind === 'due' ? l.due > 0 : l.credit > 0);
    head = '<th>Date</th><th>Item</th><th>Buyer</th><th>Net amount</th><th>Paid</th><th>' + (kind === 'due' ? 'Due' : 'Paid extra') + '</th>';
    rows = saleRows(ls, l => `<td>${fmtMoney(l.netValue)}</td><td>${fmtMoney(l.paidNet)}</td><td><b>${fmtMoney(kind === 'due' ? l.due : l.credit)}</b></td>`);
    total = kind === 'due' ? `Still to be collected ${fmtMoney(m.due)}` : `Paid extra ${fmtMoney(m.credit)}`;
  }else if(kind === 'returns'){
    head = '<th>Date</th><th>Item</th><th>Buyer</th><th>Qty</th><th>Value</th><th>Cash refunded</th><th>Reason</th><th>By</th>';
    rows = inventoryReturns.slice().sort((a, b) => String(b.id).localeCompare(String(a.id))).map(r => `<tr><td>${ivEsc(r.date)}</td><td class="name-cell">${ivEsc(r.itemName)}</td><td>${ivEsc(r.buyerName || r.buyerType)}</td><td>${r.qty}</td><td>${fmtMoney(r.refundAmount)}</td><td>${fmtMoney(r.cashRefunded)}</td><td>${ivEsc(r.reason || '—')}</td><td>${ivEsc(r.processedBy || '')}</td></tr>`).join('');
    total = `Returned value ${fmtMoney(m.returned)}`;
  }else if(kind === 'vendor'){
    head = '<th>Date</th><th>Item</th><th>Qty</th><th>Stock value reversed</th><th>Vendor</th><th>Reason</th><th>By</th>';
    rows = inventoryVendorReturns.slice().sort((a, b) => String(b.id).localeCompare(String(a.id))).map(r => `<tr><td>${ivEsc(r.date)}</td><td class="name-cell">${ivEsc(r.itemName)}</td><td>${r.qty}</td><td>${fmtMoney(r.costReversed)}</td><td>${ivEsc(r.vendor || '—')}</td><td>${ivEsc(r.reason || '—')}</td><td>${ivEsc(r.processedBy || '')}</td></tr>`).join('');
    total = `Reversed ${fmtMoney(ivR2(inventoryVendorReturns.reduce((a, r) => a + (Number(r.costReversed) || 0), 0)))}`;
  }else if(kind === 'products' || kind === 'out' || kind === 'low' || kind === 'stockvalue'){
    let ls = inventoryItems.slice();
    if(kind === 'out') ls = ls.filter(it => it.quantity <= 0);
    if(kind === 'low') ls = ls.filter(it => it.quantity > 0 && it.quantity <= it.threshold);
    head = '<th>Product</th><th>In stock</th><th>Minimum</th><th>Cost each</th><th>Stock value</th>';
    rows = ls.map(it => `<tr><td class="name-cell">${ivEsc(typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name)}</td><td>${it.quantity}</td><td>${it.threshold}</td><td>${fmtMoney(it.costPrice)}</td><td>${fmtMoney(ivR2(it.quantity * it.costPrice))}</td></tr>`).join('');
    total = `Stock value ${fmtMoney(ivR2(ls.reduce((a, it) => a + it.quantity * it.costPrice, 0)))}`;
  }else if(kind === 'writeoff'){
    const w = ivWriteOffs();
    head = '<th>Date</th><th>What</th><th>Product</th><th>Qty</th><th>Cost</th><th>Who</th><th>Note</th>';
    rows = w.lines.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(l => `<tr><td>${ivEsc(l.date)}</td><td>${ivEsc(l.source)}</td><td class="name-cell">${ivEsc(l.itemName)}</td><td>${l.qty}</td><td>${fmtMoney(l.cost)}</td><td>${ivEsc(l.who)}</td><td>${ivEsc(l.note)}</td></tr>`).join('');
    total = `Write-offs ${fmtMoney(w.total)} (teacher copies ${fmtMoney(w.copies)} · stock adjustments ${fmtMoney(w.adjustments)}) · Profit after write-offs ${fmtMoney(ivR2(m.profit - w.total))}`;
  }else if(kind === 'item'){
    const it = inventoryItems.find(x => x.id === itemId);
    const ev = [];
    inventoryPurchases.filter(o => o.itemId === itemId).forEach(o => (o.receipts || []).forEach(r => ev.push({ d: r.date, t: 'Received', q: Number(r.qty) || 0, w: [o.vendor, r.billNo && 'bill ' + r.billNo].filter(Boolean).join(' · '), by: r.by || '' })));
    inventorySales.filter(s => s.itemId === itemId).forEach(s => ev.push({ d: s.date, t: 'Sold', q: -(Number(s.qty) || 0), w: s.buyerType === 'Student' ? 'Student' : (s.buyerName || s.buyerType), by: s.soldBy || s.processedBy || '' }));
    inventoryReturns.filter(r => r.itemId === itemId).forEach(r => ev.push({ d: r.date, t: 'Returned by buyer', q: Number(r.qty) || 0, w: r.reason || '', by: r.processedBy || '' }));
    inventoryVendorReturns.filter(r => r.itemId === itemId).forEach(r => ev.push({ d: r.date, t: 'Returned to vendor', q: -(Number(r.qty) || 0), w: r.vendor || '', by: r.processedBy || '' }));
    inventoryTeacherIssues.filter(i => i.itemId === itemId && ivTcIsApproved(i)).forEach(i => { ev.push({ d: i.date, t: 'Issued to teacher', q: -(Number(i.qty) || 0), w: i.staffName || '', by: i.issuedBy || '' }); (i.returns || []).filter(ivTcIsApproved).forEach(r => ev.push({ d: r.date, t: 'Teacher return (' + r.condition + ')', q: r.condition === 'Good' ? (Number(r.qty) || 0) : 0, w: (i.staffName || '') + (r.note ? ' · ' + r.note : '') + (r.condition !== 'Good' ? ' · ' + r.qty + ' not restocked' : ''), by: r.by || '' })); });
    inventoryAdjustments.filter(a => a.itemId === itemId).forEach(a => ev.push({ d: a.date, t: 'Adjustment: ' + a.kind, q: Number(a.qty) || 0, w: a.reason || '', by: a.by || '' }));
    ev.sort((a, b) => String(b.d).localeCompare(String(a.d)));
    head = '<th>Date</th><th>What happened</th><th>Quantity</th><th>Details</th><th>By</th>';
    rows = ev.map(e => `<tr><td>${ivEsc(e.d)}</td><td>${ivEsc(e.t)}</td><td>${e.q > 0 ? '+' : ''}${e.q}</td><td>${ivEsc(e.w)}</td><td>${ivEsc(e.by)}</td></tr>`).join('');
    total = it ? `${ivEsc(it.name)} — in stock now ${it.quantity}` : '';
  }
  body.innerHTML = `
    <div style="margin-bottom:14px; display:flex; gap:8px; flex-wrap:wrap;"><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('stockoverview')">← Back to Stock Overview</button><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('reconcile')">Reconcile →</button></div>
    <div class="dash-section-title"><div><span class="eyebrow-sm">Records behind the number</span><h3>${ivEsc(titles[kind] || 'Records')}</h3></div></div>
    <div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows || '<tr><td colspan="9"><div class="empty-state"><b>Nothing here</b></div></td></tr>'}</tbody></table></div>
    <p style="margin-top:10px; font-size:0.85rem;"><b>${total}</b></p>`;
}

/* ---------- Make every card on Stock Overview clickable ---------- */
const IV_CARD_TARGETS = {
  'Sale Done (Net Revenue)': 'sales', 'Amount Collected': 'collected', 'Amount To Be Collected': 'due', 'Total Profit': 'profit', 'Returned to Buyers': 'returns',
  'Sales Done (Transactions)': 'sales', 'Units Sold': 'sales', 'Average Sale Value': 'sales', 'Cost of Goods Sold': 'profit', 'Total Products': 'products',
  'Write-offs (cost)': 'writeoff', 'Profit after write-offs': 'writeoff',
  'Out of Stock': 'out', 'Low Stock': 'low', 'Stock Value (at cost)': 'stockvalue', 'Returned to Vendor (Stock Write-down)': 'vendor',
};
(function(){
  const prev = renderInventoryStockOverviewTab;
  renderInventoryStockOverviewTab = function(body){
    prev(body);
    const profitCard = [...body.querySelectorAll('.fee-sum-card')].find(c => ((c.querySelector('span') || {}).textContent || '').trim() === 'Total Profit');
    if(profitCard && profitCard.parentElement){
      const m = ivCalcMoney(), w = ivWriteOffs();
      profitCard.parentElement.insertAdjacentHTML('afterend', `<div class="fee-summary-row" style="margin-top:10px;"><div class="fee-sum-card"><b>${fmtMoney(w.total)}</b><span>Write-offs (cost)</span></div><div class="fee-sum-card"><b style="color:${m.profit - w.total < 0 ? 'var(--magenta)' : 'inherit'};">${fmtMoney(ivR2(m.profit - w.total))}</b><span>Profit after write-offs</span></div></div>`);
    }
    body.querySelectorAll('.fee-sum-card').forEach(card => {
      const label = (card.querySelector('span') || {}).textContent;
      const kind = IV_CARD_TARGETS[(label || '').trim()];
      if(!kind) return;
      card.style.cursor = 'pointer'; card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0');
      card.title = 'Click to see the records behind this number';
      card.insertAdjacentHTML('beforeend', '<small style="display:block; margin-top:4px; font-size:0.68rem; color:var(--ink-soft);">View records →</small>');
      card.onclick = () => ivDrill(kind);
      card.onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); ivDrill(kind); } };
    });
    const first = body.firstElementChild;
    if(first && getInventoryTabAccess(currentUser.role, 'inventory_stockoverview')) first.insertAdjacentHTML('beforeend', '<button class="btn btn-ghost btn-sm" onclick="switchInventoryTab(\'reconcile\')">🔍 Reconcile stock &amp; money</button>');
  };
})();
INV_TAB_PERM_KEYS.reconcile = 'inventory_stockoverview';
INV_TAB_PERM_KEYS.drill = 'inventory_stockoverview';


/* ---------- Rules: discount limit and refund limit per role (Admin sets them; the server enforces them) ---------- */
const IV_RULE_ROLES = ['Principal', 'Accountant', 'Office Assistant', 'Staff'];
const IV_DEFAULT_LIMITS = { discountPct: 10, refundLimit: 500 };   // must match DEFAULT_LIMITS in inventory-copy-rules.js
function ivLimits(role){
  const r = (inventoryPolicy.roles || {})[role] || {};
  const num = (v, d) => (v === '' || v == null || !(Number(v) >= 0)) ? d : Number(v);
  return { discountPct: num(r.discountPct, IV_DEFAULT_LIMITS.discountPct), refundLimit: num(r.refundLimit, IV_DEFAULT_LIMITS.refundLimit) };
}
// '' when fine, otherwise the reason. The Admin has no limit.
function ivDiscountProblem(c){
  const d = Number(c.discount) || 0, gross = (Number(c.price) || 0) * (Number(c.qty) || 0);
  if(d <= 0) return '';
  if(d > gross) return 'A discount cannot be more than the price.';
  if(currentUser.role === 'Admin') return '';
  const lim = ivLimits(currentUser.role).discountPct;
  return d * 100 > lim * gross + 0.0001 ? `A discount above ${lim}% needs the Admin. Ask the Admin to make this sale.` : '';
}
function ivRefundProblem(cash){
  if(currentUser.role === 'Admin') return '';
  const lim = ivLimits(currentUser.role).refundLimit;
  return Number(cash) > lim + 0.0001 ? `A refund above ${fmtMoney(lim)} needs the Admin. Ask the Admin to process this return.` : '';
}
function ivRulesPanel(){
  if(!currentUser || currentUser.role !== 'Admin') return '';
  return `<details class="profile-card" style="margin-bottom:22px; max-width:760px;"><summary style="cursor:pointer;"><b>Rules: discount and refund limits</b> <span style="font-size:0.8rem;color:var(--ink-soft);">— who can do how much without the Admin</span></summary>
    <p style="font-size:0.8rem;color:var(--ink-soft);margin:8px 0;">Above these limits only the Admin can give the discount or pay the refund. Vendor returns and stock adjustments are Admin only. The Admin has no limit. The server checks these too.</p>
    <div class="table-wrap"><table><thead><tr><th>Role</th><th>Max discount (% of price)</th><th>Max refund without Admin (₹)</th></tr></thead><tbody>
    ${IV_RULE_ROLES.map(r => { const l = ivLimits(r); return `<tr><td>${ivEsc(r)}</td><td><input type="number" class="input" min="0" max="100" step="1" id="ivpd_${r.replace(/\W/g, '')}" value="${l.discountPct}" style="max-width:110px;"></td><td><input type="number" class="input" min="0" step="1" id="ivpr_${r.replace(/\W/g, '')}" value="${l.refundLimit}" style="max-width:130px;"></td></tr>`; }).join('')}
    </tbody></table></div>
    <button class="btn btn-primary btn-sm" style="margin-top:10px;" onclick="ivSaveRules()">Save rules</button></details>`;
}
async function ivSaveRules(){
  if(!currentUser || currentUser.role !== 'Admin') return;
  const roles = {};
  for(const r of IV_RULE_ROLES){
    const k = r.replace(/\W/g, '');
    const d = Number(document.getElementById('ivpd_' + k).value), f = Number(document.getElementById('ivpr_' + k).value);
    if(!(d >= 0 && d <= 100) || !(f >= 0)){ showToast('Enter valid numbers for ' + r + '.'); return; }
    roles[r] = { discountPct: d, refundLimit: f };
  }
  inventoryPolicy = { roles, updatedBy: currentUser.name, updatedAt: new Date().toISOString() };
  if(!await saveKeySafely(INVENTORY_POLICY_KEY, inventoryPolicy, 'The rules')){ warnPartialAndReload('The rules were not saved. Reloading.'); return; }
  showToast('Rules saved.', 'burst');
}
