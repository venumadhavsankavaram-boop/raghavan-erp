/* ===== INVENTORY: BILL NUMBERS, COLLECT BALANCE, DAY CLOSE =====
   - Every new sale gets a bill number (B2026-000001...). Lines sold together share one bill. Older sales have none and are not changed.
   - Collect balance: a staff / other buyer who still owes money pays later HERE. (A student's balance is paid in Manage Fee.)
     Each payment is a line in "inventory-collections" - add-only, never edited.
   - Day close: at the end of the day the cash counted is compared with the cash the system expects. A difference needs a note.
     Closings are add-only. Anything entered for that day AFTER the closing is flagged.
   Existing sales, returns and fees are never touched. */

const IV_COLLECT_MODES = ['Cash', 'UPI', 'Card', 'Online', 'Bank Transfer'];

function ivNextBillNo(dateStr){
  const yr = String(dateStr || new Date().toISOString().slice(0, 10)).slice(0, 4);
  const prefix = 'B' + yr + '-';
  let max = 0;
  inventorySales.forEach(s => { if(s.billNo && String(s.billNo).indexOf(prefix) === 0){ const n = Number(String(s.billNo).slice(prefix.length)) || 0; if(n > max) max = n; } });
  // A removed test bill keeps its number reserved, so a number is never used twice.
  (typeof inventoryReservedBills !== 'undefined' ? inventoryReservedBills : []).forEach(r => { if(r && r.billNo && String(r.billNo).indexOf(prefix) === 0){ const n = Number(String(r.billNo).slice(prefix.length)) || 0; if(n > max) max = n; } });
  return prefix + String(max + 1).padStart(6, '0');
}
function ivIdTime(id){ const m = /_(\d{12,})/.exec(String(id || '')); return m ? Number(m[1]) : 0; }
// What the till should hold for one day: cash taken at sale + cash balances collected - cash refunds. Other modes are listed, not counted.
function ivDayFigures(date){
  const other = {}; let cashIn = 0, cashOut = 0;
  const add = (mode, amt) => { amt = Number(amt) || 0; if(!amt) return; if(mode === 'Cash') cashIn += amt; else other[mode] = (other[mode] || 0) + amt; };
  inventorySales.filter(s => s.date === date).forEach(s => add(s.mode || 'Cash', s.paidAmount));
  inventoryCollections.filter(c => c.date === date).forEach(c => add(c.mode, c.amount));
  inventoryReturns.filter(r => r.date === date && Number(r.cashRefunded) > 0).forEach(r => { if(!r.refundMode || r.refundMode === 'Cash') cashOut += Number(r.cashRefunded) || 0; });
  return { cashIn: ivR2(cashIn), cashOut: ivR2(cashOut), expectedCash: ivR2(cashIn - cashOut), other };
}
function ivLatestClosing(date){
  return inventoryClosings.filter(c => c.date === date).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
}
// Records dated on a closed day that were entered after that day was closed.
function ivAfterClose(date){
  const cl = ivLatestClosing(date); if(!cl) return [];
  const t = new Date(cl.at).getTime(), out = [];
  inventorySales.filter(s => s.date === date && ivIdTime(s.id) > t).forEach(s => out.push('Sale: ' + s.itemName));
  inventoryCollections.filter(c => c.date === date && ivIdTime(c.id) > t).forEach(c => out.push('Balance collected: ' + c.amount));
  inventoryReturns.filter(r => r.date === date && ivIdTime(r.id) > t).forEach(r => out.push('Return: ' + r.itemName));
  return out;
}
function ivDayCloseBuyerName(s){ const st = s.studentId ? (typeof students !== 'undefined' ? students : []).find(x => x.id === s.studentId) : null; return st ? st.lastName + ' ' + st.firstName : (s.buyerName || s.buyerType || ''); }

let ivDcDate = '';
function renderInventoryDayCloseTab(body){
  const today = new Date().toISOString().slice(0, 10);
  if(!ivDcDate) ivDcDate = today;
  const m = ivCalcMoney();
  const dues = m.lines.filter(l => l.due > 0 && l.sale.buyerType !== 'Student').sort((a, b) => String(a.sale.date).localeCompare(String(b.sale.date)));
  const stuDue = m.lines.filter(l => l.due > 0 && l.sale.buyerType === 'Student');
  const f = ivDayFigures(ivDcDate), cl = ivLatestClosing(ivDcDate), late = ivAfterClose(ivDcDate);
  const closings = inventoryClosings.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 30);
  const bills = {};
  inventorySales.filter(s => s.billNo).forEach(s => { (bills[s.billNo] = bills[s.billNo] || []).push(s); });
  const billList = Object.keys(bills).sort().reverse().slice(0, 25);
  body.innerHTML = `
    <div style="margin-bottom:14px;"><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('stockoverview')">← Back to Stock Overview</button></div>
    <div class="dash-section-title"><div><span class="eyebrow-sm">Money owed to the school</span><h3>Collect balance (staff and other buyers)</h3></div></div>
    <div class="table-wrap" style="margin-bottom:6px;"><table><thead><tr><th>Date</th><th>Bill</th><th>Buyer</th><th>Item</th><th>Net amount</th><th>Paid</th><th>Due</th><th></th></tr></thead><tbody>
      ${dues.length ? dues.map(l => `<tr><td>${ivEsc(l.sale.date)}</td><td>${ivEsc(l.sale.billNo || '—')}</td><td class="name-cell">${ivEsc(ivDayCloseBuyerName(l.sale))}</td><td>${ivEsc(l.sale.itemName)} × ${l.sale.qty}</td><td>${fmtMoney(l.netValue)}</td><td>${fmtMoney(l.paidNet)}</td><td><b>${fmtMoney(l.due)}</b></td><td><a href="#" onclick="event.preventDefault(); ivOpenCollect('${l.sale.id}')">Collect</a></td></tr>`).join('') : '<tr><td colspan="8"><div class="empty-state"><b>No staff or other buyer owes anything</b></div></td></tr>'}
    </tbody></table></div>
    <p style="font-size:0.8rem;color:var(--ink-soft);margin-bottom:22px;">${stuDue.length ? `${stuDue.length} student sale${stuDue.length === 1 ? '' : 's'} still unpaid (${fmtMoney(ivR2(stuDue.reduce((a, l) => a + l.due, 0)))}) — students pay in <a href="#" onclick="event.preventDefault(); ivDrill('due')">Manage Fee (see records)</a>.` : 'No student balances pending.'}</p>

    <div class="dash-section-title"><div><span class="eyebrow-sm">End of day</span><h3>Close the day</h3></div></div>
    <div class="profile-card" style="max-width:700px; margin-bottom:12px;">
      <div class="f-field" style="max-width:220px;margin-bottom:10px;"><label>Day</label><input type="date" id="dcDate" value="${ivDcDate}" max="${today}" onchange="ivDcDate=this.value; renderInventoryBody();"></div>
      <table style="width:100%;font-size:0.88rem;"><tbody>
        <tr><td>Cash taken at sale and balances collected in cash</td><td style="text-align:right;">${fmtMoney(f.cashIn)}</td></tr>
        <tr><td>− Cash refunds paid out</td><td style="text-align:right;">${fmtMoney(f.cashOut)}</td></tr>
        <tr><td><b>= Cash that should be in the drawer</b></td><td style="text-align:right;"><b>${fmtMoney(f.expectedCash)}</b></td></tr>
        ${Object.keys(f.other).map(k => `<tr><td style="color:var(--ink-soft);">${ivEsc(k)} (check in the bank / app, not counted here)</td><td style="text-align:right;color:var(--ink-soft);">${fmtMoney(ivR2(f.other[k]))}</td></tr>`).join('')}
      </tbody></table>
      <p style="font-size:0.75rem;color:var(--ink-soft);margin:6px 0 10px;">Students' balance payments in Manage Fee are counted in the fee collection report, not here.</p>
      ${cl ? `<div style="padding:8px 10px;border-radius:8px;background:${Math.abs(cl.diff) < 0.005 ? '#eaf7ef' : '#fff5f4'};font-size:0.85rem;margin-bottom:10px;">Closed by <b>${ivEsc(cl.by)}</b> on ${ivEsc(String(cl.at).slice(0, 16).replace('T', ' '))}: counted ${fmtMoney(cl.countedCash)}, difference <b>${fmtMoney(cl.diff)}</b>${cl.note ? ' — ' + ivEsc(cl.note) : ''}</div>` : ''}
      ${late.length ? `<div style="padding:8px 10px;border-radius:8px;background:#fff5f4;font-size:0.82rem;margin-bottom:10px;color:#a3202f;"><b>Entered after the day was closed:</b> ${late.map(ivEsc).join('; ')}. Close the day again to include them.</div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;">
        <div class="f-field"><label>Cash counted in the drawer (₹)</label><input type="number" id="dcCounted" min="0" step="0.01" value="${cl ? cl.countedCash : ''}"></div>
        <div class="f-field"><label>Note (required if it does not match)</label><input type="text" id="dcNote" maxlength="200"></div>
      </div>
      <button class="btn btn-primary btn-sm" style="margin-top:10px;" onclick="ivSaveClosing()">${cl ? 'Close again' : 'Close the day'}</button>
    </div>
    ${closings.length ? `<div class="table-wrap" style="margin-bottom:26px;"><table><thead><tr><th>Day</th><th>Expected</th><th>Counted</th><th>Difference</th><th>Note</th><th>Closed by</th></tr></thead><tbody>
      ${closings.map(c => `<tr><td>${ivEsc(c.date)}</td><td>${fmtMoney(c.expectedCash)}</td><td>${fmtMoney(c.countedCash)}</td><td style="color:${Math.abs(c.diff) < 0.005 ? 'inherit' : 'var(--magenta)'};"><b>${fmtMoney(c.diff)}</b></td><td>${ivEsc(c.note || '')}</td><td>${ivEsc(c.by)}</td></tr>`).join('')}</tbody></table></div>` : '<div style="margin-bottom:26px;"></div>'}

    <div class="dash-section-title"><div><span class="eyebrow-sm">Numbered bills</span><h3>Recent bills</h3></div></div>
    <div class="table-wrap"><table><thead><tr><th>Bill no.</th><th>Date</th><th>Buyer</th><th>Items</th><th>Total</th><th></th></tr></thead><tbody>
      ${billList.length ? billList.map(b => { const ss = bills[b]; return `<tr><td>${ivEsc(b)}</td><td>${ivEsc(ss[0].date)}</td><td class="name-cell">${ivEsc(ivDayCloseBuyerName(ss[0]))}</td><td>${ss.map(s => ivEsc(s.itemName) + ' × ' + s.qty).join(', ')}</td><td>${fmtMoney(ivR2(ss.reduce((a, s) => a + (Number(s.totalAmount) || 0), 0)))}</td><td><a href="#" onclick="event.preventDefault(); ivPrintBill('${ivEsc(b)}')">Print</a></td></tr>`; }).join('') : '<tr><td colspan="6"><div class="empty-state"><b>Bills appear here for every new sale</b></div></td></tr>'}
    </tbody></table></div>`;
}

/* ---------- Collect a balance ---------- */
function ivOpenCollect(saleId){
  const l = ivCalcMoney().lines.find(x => x.sale.id === saleId);
  if(!l || l.due <= 0 || l.sale.buyerType === 'Student') return;
  ivpOpenModal(`
    <h4>Collect balance — ${ivEsc(ivDayCloseBuyerName(l.sale))}</h4>
    <p style="font-size:0.8rem;color:var(--ink-soft);margin:4px 0 12px;">${ivEsc(l.sale.itemName)} × ${l.sale.qty}${l.sale.billNo ? ' · bill ' + ivEsc(l.sale.billNo) : ''} · due <b>${fmtMoney(l.due)}</b></p>
    <input type="hidden" id="colSale" value="${l.sale.id}">
    <div class="f-field" style="margin-bottom:10px;"><label>Amount received (₹, up to ${l.due})</label><input type="number" id="colAmt" min="0.01" max="${l.due}" step="0.01" value="${l.due}"></div>
    <div class="f-field" style="margin-bottom:10px;"><label>Paid by</label><select id="colMode">${IV_COLLECT_MODES.map(m => `<option>${m}</option>`).join('')}</select></div>
    <div class="f-field" style="margin-bottom:14px;"><label>Note (optional)</label><input type="text" id="colNote" maxlength="150"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="ivSubmitCollect()">Save payment</button></div>`);
}
async function ivSubmitCollect(){
  const saleId = document.getElementById('colSale').value;
  const l = ivCalcMoney().lines.find(x => x.sale.id === saleId);
  if(!l || l.sale.buyerType === 'Student') return;
  const amt = ivR2(Number(document.getElementById('colAmt').value));
  if(!(amt > 0) || amt > l.due + 0.001){ showToast(`Enter an amount between 0.01 and ${l.due}.`); return; }
  const rec = { id: 'icol_' + Date.now() + '_' + saleId.slice(-6), saleId, billNo: l.sale.billNo || '', buyer: ivDayCloseBuyerName(l.sale), itemName: l.sale.itemName, amount: amt, mode: document.getElementById('colMode').value, note: document.getElementById('colNote').value.trim(), date: new Date().toISOString().slice(0, 10), by: currentUser.name };
  inventoryCollections.push(rec);
  if(!await saveKeySafely(INVENTORY_COLLECTIONS_KEY, inventoryCollections, 'The payment')){ warnPartialAndReload('The payment was not saved. Reloading the latest data — please check before repeating it.'); return; }
  ivpCloseModal(); renderInventoryBody(); showToast(`Received ${fmtMoney(amt)}.`, 'burst');
}

/* ---------- Close the day ---------- */
async function ivSaveClosing(){
  const counted = Number(document.getElementById('dcCounted').value);
  const note = document.getElementById('dcNote').value.trim();
  if(document.getElementById('dcCounted').value === '' || !(counted >= 0)){ showToast('Enter the cash counted in the drawer.'); return; }
  const f = ivDayFigures(ivDcDate), diff = ivR2(counted - f.expectedCash);
  if(Math.abs(diff) > 0.005 && !note){ showToast('The count does not match. Please write a note to explain the difference.'); return; }
  inventoryClosings.push({ id: 'icl_' + Date.now(), date: ivDcDate, expectedCash: f.expectedCash, countedCash: ivR2(counted), diff, note, other: f.other, by: currentUser.name, at: new Date().toISOString() });
  if(!await saveKeySafely(INVENTORY_CLOSINGS_KEY, inventoryClosings, 'The day closing')){ warnPartialAndReload('The closing was not saved. Reloading.'); return; }
  renderInventoryBody(); showToast(Math.abs(diff) < 0.005 ? 'Day closed. Cash matches.' : 'Day closed with a difference noted.', 'burst');
}

/* ---------- Print a bill ---------- */
function ivPrintBill(billNo){
  const ss = inventorySales.filter(s => s.billNo === billNo);
  if(!ss.length) return;
  const school = (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) ? schoolInfo.name : 'School';
  const total = ivR2(ss.reduce((a, s) => a + (Number(s.totalAmount) || 0), 0)), paid = ivR2(ss.reduce((a, s) => a + (Number(s.paidAmount) || 0), 0));
  const w = window.open('', '_blank');
  if(!w){ showToast('Allow pop-ups to print the bill.'); return; }
  w.document.write(`<html><head><title>Bill ${ivEsc(billNo)}</title><style>body{font-family:Arial,sans-serif;padding:30px;max-width:620px;margin:auto}h2{margin:0}table{width:100%;border-collapse:collapse;margin:14px 0}td,th{padding:7px;border:1px solid #999;text-align:left}</style></head><body>
    <h2>${ivEsc(school)}</h2><div>Bill no. <b>${ivEsc(billNo)}</b> · ${ivEsc(ss[0].date)}</div><div>Buyer: ${ivEsc(ivDayCloseBuyerName(ss[0]))}</div>
    <table><tr><th>Item</th><th>Qty</th><th>Price</th><th>Discount</th><th>Amount</th></tr>${ss.map(s => `<tr><td>${ivEsc(s.itemName)}</td><td>${s.qty}</td><td>${ivEsc(s.unitPrice)}</td><td>${ivEsc(s.discount || 0)}</td><td>${ivEsc(s.totalAmount)}</td></tr>`).join('')}
    <tr><td colspan="4"><b>Total</b></td><td><b>${total}</b></td></tr><tr><td colspan="4">Paid at sale (${ivEsc(ss[0].mode || '')})</td><td>${paid}</td></tr></table>
    <p style="font-size:12px">Served by ${ivEsc(ss[0].soldBy || '')}. Later payments and returns are shown in the school records.</p></body></html>`);
  w.document.close();
  setTimeout(() => { try{ w.print(); }catch(e){} }, 300);
}
INV_TAB_PERM_KEYS.dayclose = 'inventory_dayclose';
