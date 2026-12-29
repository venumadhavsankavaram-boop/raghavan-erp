/* ===== FEE PRO — payment details, cheque tracking, Day Book & reports, late-fee collection,
   concession rules, advance deposits / opening balances =====

   Everything here sits ON TOP of the existing fee records (payments + studentExtraFees +
   studentDiscounts); nothing is migrated and old receipts keep working untouched.

   Payment details  Every receipt now keeps who collected it, the UPI/bank reference, the cheque
                    number/bank/date and the Bank/Cash account the money was deposited to.
   Cheques          received -> deposited -> cleared | bounced. A bounce voids the receipt (income
                    is reversed in Accounting automatically) and can raise a cheque-return charge.
   Day Book         Collections by mode / cashier / head, refunds paid out, cash-in-hand check and
                    day-end closing (a closed day can only be changed by an Admin).
   Late fees        Raised as real, collectable fee lines (Extra Fees), once per overdue installment;
                    Admin can waive with a reason (kept in an audit list).
   Concessions      Rule-driven (sibling order, RTE) — previewed first, then granted through the same
                    Discount records the manual flow uses.
   Advance / dues   Advance deposits are held as the student's account credit; opening balances for
                    schools moving over from another system become a normal "Previous Dues" line.

   Permissions: Roles & Permissions -> Manage Fee -> "Reports & Day Book"
     View = open the reports · Create = close a day · Edit = update cheque status · Print = export. */

const FP_SETTINGS_KEY = 'fee-pro-settings';
const FP_CLOSINGS_KEY = 'fee-day-closings';
const FP_WAIVERS_KEY = 'fee-late-waivers';
const FP_RULES_KEY = 'concession-rules';
const FP_CASH_SET_KEY = 'fee-cash-settings', FP_CASH_SUB_KEY = 'fee-cash-submissions';
[FP_SETTINGS_KEY, FP_CLOSINGS_KEY, FP_WAIVERS_KEY, FP_RULES_KEY, FP_CASH_SET_KEY, FP_CASH_SUB_KEY].forEach(k => { OBJECT_BACKED_KEYS[k] = '/api/kv/' + k; });

const FP_DEFAULT_SETTINGS = { bounceCharge: 0, requireRef: true, receiptNote: 'Fee once paid is not transferable. Any refund is made only as per the school refund policy. Computer-generated receipt.' };
let fpSettings = Object.assign({}, FP_DEFAULT_SETTINGS);
let fpClosings = [];   // [{ date, expectedCash, countedCash, variance, note, closedBy, closedAt, reopened }]
let fpWaivers = [];    // [{ id, key, studentId, studentName, name, amount, reason, by, at }]
let fpRules = [];      // concession rules
let fpLoaded = false;
let fpCashSet = { enabled: false };   // the Admin's ON/OFF switch for cash kept with the accountant
let fpCashSubs = [];                  // cash submissions, add-only

async function fpLoad(){
  const [s, c, w, r, cs, cb] = await Promise.all([
    storageGet(FP_SETTINGS_KEY, {}), storageGet(FP_CLOSINGS_KEY, []),
    storageGet(FP_WAIVERS_KEY, []), storageGet(FP_RULES_KEY, []),
    storageGet(FP_CASH_SET_KEY, {}), storageGet(FP_CASH_SUB_KEY, []),
  ]);
  fpCashSet = (cs && typeof cs === 'object' && !Array.isArray(cs)) ? cs : { enabled: false };
  fpCashSubs = Array.isArray(cb) ? cb : [];
  fpSettings = Object.assign({}, FP_DEFAULT_SETTINGS, (s && typeof s === 'object' && !Array.isArray(s)) ? s : {});
  fpClosings = Array.isArray(c) ? c : [];
  fpWaivers = Array.isArray(w) ? w : [];
  fpRules = Array.isArray(r) ? r : [];
  fpLoaded = true;
}
async function fpEnsure(){ if(!fpLoaded) await fpLoad(); }
function fpCan(action){
  if(!currentUser) return false;
  if(currentUser.role === 'Admin') return true;
  return canSub('managefee_reports', 'managefee', action);
}
function fpDaysAgo(n){ const d = new Date(); d.setDate(d.getDate() - n); return localISODate(d); }
function feeDayClosed(date){
  if(!date) return false;
  if(fpClosings.some(c => c.date === date && !c.reopened)) return true;
  return fpCashSubs.some(c => !c.reopened && c.fromDate <= date && date <= c.toDate);   // a day inside a cash submission is closed too
}

/* ---------- small helpers ---------- */
function fpEsc(v){ return escapeHtml(v == null ? '' : String(v)); }
function fpModeKey(p){ return p.mode === 'Online' || p.mode === 'UPI' ? 'Online / UPI' : (p.mode || 'Other'); }
function fpGroupReceipts(list){
  const map = new Map();
  list.forEach(p => {
    const k = (p.receiptNo || p.id) + '|' + p.studentId;
    if(!map.has(k)) map.set(k, { receiptNo: p.receiptNo || '—', studentId: p.studentId, studentName: p.studentName, date: p.date, mode: p.mode, collectedBy: p.collectedBy || '', recs: [] });
    map.get(k).recs.push(p);
  });
  return Array.from(map.values());
}
function fpStudentClass(sid){ const s = students.find(x => x.id === sid); return s ? (s.className + ' - ' + s.section) : ''; }
function fpRefDetail(p){
  if(p.mode === 'Cheque') return `Cheque ${p.chequeNo || '—'}${p.chequeBank ? ' · ' + p.chequeBank : ''}${p.chequeDate ? ' · dt ' + p.chequeDate : ''}`;
  if(p.ref) return 'Ref ' + p.ref;
  return '';
}

/* =====================================================================================
   1. PAYMENT DETAILS on the Collect screen
   ===================================================================================== */
function ffRenderModeFields(){
  const box = document.getElementById('ffDetails');
  if(!box) return;
  const mode = document.getElementById('ffMode').value;
  const accts = (typeof acctBankAccounts !== 'undefined' ? acctBankAccounts : []).filter(b => b.active !== false);
  const prev = {};
  box.querySelectorAll('input,select').forEach(el => { prev[el.id] = el.value; });
  const need = fpSettings.requireRef ? ' <span class="required-star">*</span>' : '';
  let html = '';
  if(mode === 'Cheque'){
    html += `<div class="f-field"><label>Cheque number <span class="required-star">*</span></label><input type="text" id="ffChequeNo" inputmode="numeric" placeholder="6-digit cheque no."></div>
      <div class="f-field"><label>Drawn on bank <span class="required-star">*</span></label><input type="text" id="ffChequeBank" placeholder="e.g. State Bank of India"></div>
      <div class="f-field"><label>Cheque date <span class="required-star">*</span></label><input type="date" id="ffChequeDate"></div>`;
  }else if(mode === 'Online' || mode === 'UPI'){
    html += `<div class="f-field"><label>${mode === 'UPI' ? 'UPI transaction / UTR no.' : 'Bank transaction / UTR no.'}${need}</label><input type="text" id="ffRef" placeholder="Reference number from the payment"></div>`;
  }
  if(accts.length){
    html += `<div class="f-field"><label>Deposited to</label><select id="ffBank"><option value="">Automatic (by payment mode)</option>${accts.map(b => `<option value="${fpEsc(b.id)}">${fpEsc(b.name)}</option>`).join('')}</select></div>`;
  }
  box.innerHTML = html;
  if(mode === 'Cheque' && !document.getElementById('ffChequeDate').value) document.getElementById('ffChequeDate').value = localISODate();
  Object.keys(prev).forEach(id => { const el = document.getElementById(id); if(el && prev[id] !== '') el.value = prev[id]; });
}

// Validates the mode-specific fields and returns what should be stored on every payment record.
function ffReadDetails(mode, date){
  const out = { ok: false, data: {} };
  const v = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const data = {};
  if(mode === 'Cheque'){
    const no = v('ffChequeNo'), bank = v('ffChequeBank'), dt = v('ffChequeDate');
    if(!no){ showToast('Enter the cheque number.'); return out; }
    if(!bank){ showToast('Enter the bank the cheque is drawn on.'); return out; }
    if(!dt){ showToast('Enter the date written on the cheque.'); return out; }
    const dup = payments.find(p => !p.voided && p.mode === 'Cheque' && p.chequeNo === no && (p.chequeBank || '').toLowerCase() === bank.toLowerCase());
    if(dup){ showToast(`Cheque ${no} (${bank}) was already recorded on receipt ${dup.receiptNo}.`); return out; }
    Object.assign(data, { chequeNo: no, chequeBank: bank, chequeDate: dt, chequeStatus: 'received' });
  }else if(mode === 'Online' || mode === 'UPI'){
    const ref = v('ffRef');
    if(!ref && fpSettings.requireRef){ showToast('Enter the transaction / UTR reference number.'); return out; }
    if(ref){
      const dup = payments.find(p => !p.voided && p.ref && p.ref.toLowerCase() === ref.toLowerCase());
      if(dup){ showToast(`Reference ${ref} was already recorded on receipt ${dup.receiptNo}.`); return out; }
      data.ref = ref;
    }
  }
  const bank = v('ffBank');
  if(bank) data.bankAccountId = bank;
  out.ok = true; out.data = data;
  return out;
}

/* =====================================================================================
   2. CHEQUE LIFECYCLE
   ===================================================================================== */
const FP_CHEQUE_STATES = { received: 'Received', deposited: 'Deposited', cleared: 'Cleared', bounced: 'Bounced' };
function fpChequeGroups(){
  return fpGroupReceipts(payments.filter(p => p.mode === 'Cheque' && p.chequeNo)).map(g => {
    const first = g.recs[0];
    return Object.assign(g, {
      chequeNo: first.chequeNo, chequeBank: first.chequeBank, chequeDate: first.chequeDate,
      status: first.chequeStatus || 'received', amount: g.recs.reduce((s, r) => s + (Number(r.amount) || 0), 0),
      statusDate: first.chequeStatusDate || '', note: first.chequeNote || '',
    });
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
function fpChequeBadge(st){
  const tone = st === 'cleared' ? 'success' : st === 'bounced' ? 'danger' : st === 'deposited' ? 'info' : 'warning';
  return pillTone(tone, FP_CHEQUE_STATES[st] || st);
}
async function fpChequeSet(receiptNo, studentId, status){
  if(!fpCan('edit')){ showToast("You don't have permission to update cheque status."); return; }
  await rfEnsureAll(); await fpEnsure();
  const recs = payments.filter(p => p.receiptNo === receiptNo && p.studentId === studentId && p.mode === 'Cheque');
  if(!recs.length) return;
  const cur = recs[0].chequeStatus || 'received';
  if(cur === status) return;
  if(cur === 'bounced'){ showToast('A bounced cheque is final. Collect the fee again with a new payment.'); return; }
  if(status === 'bounced'){
    if(recs.some(r => r.voided)){ showToast('This receipt was already voided.'); return; }
    if(recs.some(r => payRefunded(r) > 0 || payPendingRefund(r) > 0)){ showToast('This receipt already has a refund against it, so it cannot be marked bounced.'); return; }
    if(feeDayClosed(recs[0].date) && currentUser.role !== 'Admin'){ showToast('The day of this receipt is closed. Ask an Admin to record the bounce.'); return; }
    const reason = await showPromptDialog(`Mark cheque ${recs[0].chequeNo} (${fmtMoney(recs.reduce((s, r) => s + (Number(r.amount) || 0), 0))}) as BOUNCED?\n\nThe receipt will be voided and the fee becomes due again. Reason from the bank (optional):`, { title: 'Cheque bounced', defaultValue: 'Funds insufficient' });
    if(reason === null) return;
    const now = new Date().toISOString();
    recs.forEach(p => {
      p.chequeStatus = 'bounced'; p.chequeStatusDate = localISODate(); p.chequeNote = reason.trim();
      p.voided = true; p.voidType = 'bounce'; p.voidReason = 'Cheque bounced' + (reason.trim() ? ' — ' + reason.trim() : '');
      p.voidedBy = currentUser.name; p.voidedAt = now;
      if(p.category === 'extra' && p.extraFeeId){
        const fee = studentExtraFees.find(f => f.id === p.extraFeeId);
        if(fee){ fee.paidAmount = Math.max(0, (Number(fee.paidAmount) || 0) - (Number(p.amount) || 0)); fee.paid = fee.paidAmount >= fee.amount && fee.amount > 0; }
      }
    });
    const charge = Number(fpSettings.bounceCharge) || 0;
    if(charge > 0){
      studentExtraFees.push({ id: 'sef_bounce_' + Date.now() + '_' + studentId, studentId, name: `Cheque return charges (cheque ${recs[0].chequeNo})`, amount: charge, paid: false, date: localISODate(), kind: 'bounce' });
    }
    await storageSet(PAYMENTS_KEY, payments);
    await storageSet(STUDENT_EXTRA_FEES_KEY, studentExtraFees);
    showToast(`Cheque marked bounced — receipt voided${charge > 0 ? ' and a ' + fmtMoney(charge) + ' return charge added to dues' : ''}.`, 'burst');
  }else{
    recs.forEach(p => { p.chequeStatus = status; p.chequeStatusDate = localISODate(); });
    await storageSet(PAYMENTS_KEY, payments);
    showToast(`Cheque marked ${FP_CHEQUE_STATES[status].toLowerCase()}.`, 'burst');
  }
  try{ renderDashboard(); }catch(e){}
  renderReportsTab(document.getElementById('feeBody'));
}

/* =====================================================================================
   3. REPORTS & DAY BOOK
   ===================================================================================== */
let rpTab = 'daybook';
let rpFrom = '', rpTo = '', rpModeF = 'all', rpCashierF = 'all', rpGroup = 'head', rpChequeF = 'open';
let rpOrder = 'asc'; // Day Book receipt order: 'asc' = oldest receipt first (as before), 'desc' = newest receipt first
// Receipt numbers compared as numbers-in-text (000099 < 000100), flipped for newest-first.
function fpReceiptOrder(a, b){
  const c = String(a.receiptNo || '').localeCompare(String(b.receiptNo || ''), undefined, { numeric: true });
  return rpOrder === 'desc' ? -c : c;
}

function fpBooked(p){ return pBookedInLedger(p) && p.mode !== 'Account Credit'; }
function fpRefundsOut(from, to){
  return feeRefunds.filter(r => r.status === 'processed' && r.method !== 'credit' && (r.processedAt || '').slice(0, 10) >= from && (r.processedAt || '').slice(0, 10) <= to);
}

async function renderReportsTab(body){
  await rfEnsureAll(); await fpEnsure();
  if(!fpCan('view')){ body.innerHTML = `<div class="empty-state"><b>You don't have access to Reports.</b></div>`; return; }
  if(!rpFrom){ rpFrom = rpTo = localISODate(); }
  const tabs = [['daybook', 'Day Book'], ['register', 'Collection Register'], ['cheques', 'Cheques'], ['concessions', 'Concessions']];
  const head = `<div class="mf-subtabs" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">${tabs.map(t => `<button type="button" class="sf-btn ${rpTab === t[0] ? 'sf-btn--primary' : 'sf-btn--soft'}" onclick="rpTab='${t[0]}';renderReportsTab(document.getElementById('feeBody'))">${t[1]}</button>`).join('')}</div>`;
  const inner = document.createElement('div');
  body.innerHTML = head + '<div id="rpInner"></div>';
  const host = document.getElementById('rpInner');
  if(rpTab === 'daybook') fpPaintDayBook(host);
  else if(rpTab === 'register') fpPaintRegister(host);
  else if(rpTab === 'cheques') fpPaintCheques(host);
  else fpPaintConcessionReport(host);
}

function fpRangeBar(extra){
  return `<div class="iv-toolbar" style="flex-wrap:wrap;">
    <label class="ft-field" style="display:flex;gap:6px;align-items:center;"><span>From</span><input type="date" class="input" id="rpFrom" value="${rpFrom}" max="${localISODate()}" onchange="rpFrom=this.value;if(rpTo<rpFrom)rpTo=rpFrom;renderReportsTab(document.getElementById('feeBody'))"></label>
    <label class="ft-field" style="display:flex;gap:6px;align-items:center;"><span>To</span><input type="date" class="input" id="rpTo" value="${rpTo}" max="${localISODate()}" onchange="rpTo=this.value;if(rpTo<rpFrom)rpFrom=rpTo;renderReportsTab(document.getElementById('feeBody'))"></label>
    <button type="button" class="sf-btn sf-btn--soft" onclick="rpFrom=rpTo=localISODate();renderReportsTab(document.getElementById('feeBody'))">Today</button>
    <button type="button" class="sf-btn sf-btn--soft" onclick="fpSetMonth()">This month</button>
    ${extra || ''}</div>`;
}
function fpSetMonth(){ const t = localISODate(); rpFrom = t.slice(0, 8) + '01'; rpTo = t; renderReportsTab(document.getElementById('feeBody')); }

/* ---------- Day Book ---------- */
function fpDayBookData(){
  let list = payments.filter(p => p.date >= rpFrom && p.date <= rpTo);
  if(rpModeF !== 'all') list = list.filter(p => fpModeKey(p) === rpModeF || p.mode === rpModeF);
  if(rpCashierF !== 'all') list = list.filter(p => (p.collectedBy || '—') === rpCashierF);
  return list;
}
function fpPaintDayBook(host){
  const all = payments.filter(p => p.date >= rpFrom && p.date <= rpTo);
  const cashiers = Array.from(new Set(all.map(p => p.collectedBy || '—'))).sort();
  const list = fpDayBookData();
  const booked = list.filter(fpBooked);
  const sum = a => a.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const byMode = {}; booked.forEach(p => { const k = fpModeKey(p); byMode[k] = (byMode[k] || 0) + (Number(p.amount) || 0); });
  const adjusted = sum(list.filter(p => !p.voided && p.mode === 'Account Credit'));
  const outs = fpRefundsOut(rpFrom, rpTo);
  const refundsPaid = outs.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const cashRefunds = outs.filter(r => r.method === 'Cash').reduce((s, r) => s + (Number(r.total) || 0), 0);
  const total = sum(booked);
  const groups = fpGroupReceipts(list).sort(fpReceiptOrder);
  const single = rpFrom === rpTo;
  const cashIn = byMode['Cash'] || 0;
  // The closing figure is always the WHOLE day's cash (filters never change it) - the server checks the same figure.
  const dayCashIn = single ? all.filter(p => fpBooked(p) && fpModeKey(p) === 'Cash').reduce((t, p) => t + (Number(p.amount) || 0), 0) : cashIn;
  const dayCashOut = single ? fpRefundsOut(rpFrom, rpTo).filter(r => r.method === 'Cash').reduce((t, r) => t + (Number(r.total) || 0), 0) : cashRefunds;
  const expectedCash = Math.round((dayCashIn - dayCashOut) * 100) / 100;
  const closing = single ? fpClosings.find(c => c.date === rpFrom && !c.reopened) : null;
  const modeOpts = ['all', 'Cash', 'Online / UPI', 'Cheque'];
  const rows = groups.map(g => {
    const voided = g.recs.every(r => r.voided);
    const amt = g.recs.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const heads = g.recs.map(r => fpEsc(feeLabelFor(r))).join(', ');
    const det = fpRefDetail(g.recs[0]);
    return `<tr${voided ? ' class="hv-void" style="opacity:.55;"' : ''}>
      <td><b>${fpEsc(g.receiptNo)}</b><br><small>${fpEsc(g.date)}</small></td>
      <td>${fpEsc(g.studentName || '')}<br><small>${fpEsc(fpStudentClass(g.studentId))}</small></td>
      <td>${heads}</td>
      <td>${fpEsc(g.mode || '—')}${det ? `<br><small>${fpEsc(det)}</small>` : ''}</td>
      <td>${fpEsc(g.collectedBy || '—')}</td>
      <td style="text-align:right;">${voided ? `<s>${fmtMoney(amt)}</s><br><small>${g.recs[0].voidType === 'bounce' ? 'BOUNCED' : g.recs[0].voidType === 'refund' ? 'REFUNDED' : 'VOIDED'}</small>` : `<b>${fmtMoney(amt)}</b>`}</td></tr>`;
  }).join('');
  const todayIso = localISODate();
  const openDays = fpCan('create') ? Array.from(new Set(payments.filter(p => p.date && p.date < todayIso && p.date >= fpDaysAgo(45) && fpBooked(p)).map(p => p.date))).filter(d => !feeDayClosed(d)).sort().reverse() : [];
  const openDaysCard = openDays.length ? `<div class="sf-card" style="padding:12px 16px;margin:16px 0 0;border-left:4px solid #cb9a2e;"><b>⏳ ${openDays.length} earlier day${openDays.length > 1 ? 's' : ''} not closed yet</b> <small>(close each when management is available)</small><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${openDays.slice(0, 14).map(d => `<button type="button" class="btn btn-ghost btn-sm" onclick="rpFrom=rpTo='${d}';renderReportsTab(document.getElementById('feeBody'))">${fpEsc(d)}</button>`).join('')}${openDays.length > 14 ? '<small>+' + (openDays.length - 14) + ' more (use the date boxes)</small>' : ''}</div></div>` : '';
  const cashOn = !!fpCashSet.enabled;
  const closeCard = single && !cashOn ? `<div class="sf-card" style="padding:16px;margin:16px 0;">
      <h4 style="margin:0 0 8px;">Day-end closing — ${fpEsc(rpFrom)}</h4>
      ${closing
        ? `<p style="margin:0 0 6px;">${pillTone('success', 'Closed')}${closing.late ? ' ' + pillTone('warning', 'Closed late') : ''} by <b>${fpEsc(closing.closedBy)}</b>${closing.closedAt ? ' <small>(' + fpEsc(String(closing.closedAt).slice(0, 10)) + ')</small>' : ''} · expected cash ${fmtMoney(closing.expectedCash)} · counted ${fmtMoney(closing.countedCash)} · <b style="color:${closing.variance === 0 ? '#166534' : '#b91c1c'};">${closing.variance === 0 ? 'balanced' : (closing.variance > 0 ? 'excess ' : 'short ') + fmtMoney(Math.abs(closing.variance))}</b>${closing.note ? '<br><small>' + fpEsc(closing.note) + '</small>' : ''}</p>
           ${currentUser.role === 'Admin' ? sfBtn('soft', '', 'Reopen day (Admin)', `fpReopenDay('${rpFrom}')`) : '<small>Only an Admin can reopen a closed day.</small>'}`
        : `<p style="margin:0 0 10px;font-size:.88rem;">Expected cash in hand = cash collected ${fmtMoney(dayCashIn)} − cash refunds paid ${fmtMoney(dayCashOut)} = <b>${fmtMoney(expectedCash)}</b>.${rpFrom < localISODate() ? '<br><small>This is an earlier day. You can close it now - it will be marked "closed late".</small>' : ''}</p>
           ${fpCan('create') ? `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;">
              <label class="ft-field"><span>Cash counted (₹)</span><input type="number" min="0" class="input" id="rpCounted" value="${Math.max(0, expectedCash)}"></label>
              <label class="ft-field" style="flex:1;min-width:200px;"><span>Note (required if short / excess)</span><input type="text" class="input" id="rpCloseNote" placeholder="Optional"></label>
              ${sfBtn('primary', 'check', 'Close the day', `fpCloseDay('${rpFrom}', ${expectedCash})`)}</div>` : '<small>You can view the Day Book but not close the day.</small>'}`}
    </div>` : '';
  host.innerHTML = fpRangeBar(`
      <select class="input" onchange="rpModeF=this.value;renderReportsTab(document.getElementById('feeBody'))">${modeOpts.map(m => `<option value="${m}" ${rpModeF === m ? 'selected' : ''}>${m === 'all' ? 'All modes' : m}</option>`).join('')}</select>
      <select class="input" onchange="rpCashierF=this.value;renderReportsTab(document.getElementById('feeBody'))"><option value="all">All cashiers</option>${cashiers.map(c => `<option value="${fpEsc(c)}" ${rpCashierF === c ? 'selected' : ''}>${fpEsc(c)}</option>`).join('')}</select>
      <select class="input" aria-label="Receipt order" title="Order of receipts" onchange="rpOrder=this.value;renderReportsTab(document.getElementById('feeBody'))"><option value="asc" ${rpOrder === 'asc' ? 'selected' : ''}>Oldest receipt first ↑</option><option value="desc" ${rpOrder === 'desc' ? 'selected' : ''}>Newest receipt first ↓</option></select>
      <div class="iv-toolbar-actions">${typeof hvBtn === 'function' ? hvBtn(groups.filter(g => g.recs.every(r => r.voided)).length) : ''}${fpCan('print') ? sfBtn('soft', 'down', 'Excel', 'fpExportDayBook(false)') + sfBtn('soft', 'down', 'PDF', 'fpExportDayBook(true)') : ''}</div>`) + `
    <section class="sf-kpis">
      ${(typeof feeTotalOk === 'function' && !feeTotalOk('collected')) ? '' : `
      ${sfKpi('Collected', fmtMoney(total), 'good', groups.filter(g => !g.recs.every(r => r.voided)).length + ' receipt(s)')}
      ${sfKpi('Cash', fmtMoney(byMode['Cash'] || 0), 'plain')}
      ${sfKpi('Online / UPI', fmtMoney(byMode['Online / UPI'] || 0), 'plain')}
      ${sfKpi('Cheque', fmtMoney(byMode['Cheque'] || 0), 'plain')}
      ${sfKpi('Refunds paid out', fmtMoney(refundsPaid), refundsPaid ? 'danger' : 'plain', 'Net ' + fmtMoney(total - refundsPaid))}
      ${adjusted ? sfKpi('Adjusted from credit', fmtMoney(adjusted), 'plain', 'not new money') : ''}
      `}
    </section>
    ${cashOn ? '' : openDaysCard}${closeCard}${fpCashCard()}
    <div class="sf-card"><div class="table-wrap" style="overflow-x:auto;"><table class="iv-table"><thead><tr><th>Receipt</th><th>Student</th><th>Fee heads</th><th>Mode / reference</th><th>Collected by</th><th style="text-align:right;">Amount</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="6"><div class="empty-state"><b>No receipts in this period</b></div></td></tr>`}</tbody></table></div></div>
    ${outs.length ? `<div class="dash-section-title"><div><h3>Refunds paid out</h3></div></div><div class="sf-card"><div class="table-wrap"><table class="iv-table"><thead><tr><th>Refund</th><th>Student</th><th>Method</th><th>Reason</th><th style="text-align:right;">Amount</th></tr></thead><tbody>${outs.map(r => `<tr><td>${fpEsc(r.refundNo)}<br><small>${fpEsc((r.processedAt || '').slice(0, 10))}</small></td><td>${fpEsc(r.studentName)}</td><td>${fpEsc(RF_METHODS[r.method] || r.method)}</td><td>${fpEsc(r.reasonCode)}</td><td style="text-align:right;">${fmtMoney(r.total)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
}
async function fpCloseDay(date, expectedCash){
  if(!fpCan('create')){ showToast("You don't have permission to close the day."); return; }
  const counted = Number(document.getElementById('rpCounted').value);
  const note = document.getElementById('rpCloseNote').value.trim();
  if(!isFinite(counted) || counted < 0){ showToast('Enter the cash counted.'); return; }
  const variance = Math.round((counted - expectedCash) * 100) / 100;
  if(variance !== 0 && !note){ showToast('The cash does not match — add a note explaining the difference.'); return; }
  if(!(await showConfirmDialog(`Close ${date}? After closing, receipts of this day can only be changed by an Admin.`))) return;
  await fpEnsure();
  // Add-only: older closings (even reopened ones) are never removed. The server checks the cash figure and stamps who/when.
  const sent = fpClosings.concat([{ date, expectedCash, countedCash: counted, variance, note, closedBy: currentUser.name, closedAt: new Date().toISOString(), reopened: false }]);
  const ok = await storageSet(FP_CLOSINGS_KEY, sent);
  if(ok !== true){
    try{ localStorage.removeItem(FP_CLOSINGS_KEY); }catch(e){}
    fpLoaded = false; await fpEnsure();
    showToast('The day was NOT closed. Read the message above, then try again.');
    renderReportsTab(document.getElementById('feeBody')); return;
  }
  await fpLoad();
  showToast('Day closed.', 'burst');
  renderReportsTab(document.getElementById('feeBody'));
}
async function fpReopenDay(date){
  if(currentUser.role !== 'Admin'){ showToast('Only an Admin can reopen a closed day.'); return; }
  if(!(await showConfirmDialog(`Reopen ${date}? Receipts of this day become editable again.`))) return;
  const c = fpClosings.find(x => x.date === date && !x.reopened);
  if(c){ c.reopened = true; c.reopenedBy = currentUser.name; c.reopenedAt = new Date().toISOString(); }
  const ok = await storageSet(FP_CLOSINGS_KEY, fpClosings);
  if(ok !== true){ try{ localStorage.removeItem(FP_CLOSINGS_KEY); }catch(e){} fpLoaded = false; await fpEnsure(); showToast('The day was NOT reopened.'); }
  renderReportsTab(document.getElementById('feeBody'));
}
function fpDayBookRows(){
  return fpGroupReceipts(fpDayBookData()).sort(fpReceiptOrder).map(g => ({
    'Receipt No': g.receiptNo, 'Date': g.date, 'Student': g.studentName || '', 'Class': fpStudentClass(g.studentId),
    'Fee Heads': g.recs.map(r => feeLabelFor(r)).join(', '), 'Mode': g.mode || '', 'Reference': fpRefDetail(g.recs[0]),
    'Collected By': g.collectedBy || '', 'Amount': g.recs.reduce((s, r) => s + (Number(r.amount) || 0), 0),
    'Status': g.recs.every(r => r.voided) ? (g.recs[0].voidType === 'bounce' ? 'Bounced' : g.recs[0].voidType === 'refund' ? 'Refunded' : 'Voided') : 'OK',
  }));
}
function fpExportDayBook(pdf){
  const rows = fpDayBookRows();
  const name = `day_book_${rpFrom}_to_${rpTo}`;
  if(pdf) exportRowsToPDF('Day Book', `${rpFrom} to ${rpTo}`, rows); else exportRowsToExcel(name + '.xlsx', 'Day Book', rows);
}

/* ---------- Collection register (pivot) ---------- */
const FP_GROUPS = { head: 'Fee head', class: 'Class', mode: 'Payment mode', cashier: 'Collected by', date: 'Date', month: 'Month' };
function fpRegisterData(){
  const list = payments.filter(p => p.date >= rpFrom && p.date <= rpTo && fpBooked(p));
  const map = {};
  list.forEach(p => {
    let k;
    if(rpGroup === 'head') k = feeLabelFor(p);
    else if(rpGroup === 'class') k = p.classAtPayment || (students.find(s => s.id === p.studentId) || {}).className || '—';
    else if(rpGroup === 'mode') k = fpModeKey(p);
    else if(rpGroup === 'cashier') k = p.collectedBy || '—';
    else if(rpGroup === 'month') k = String(p.date).slice(0, 7);
    else k = p.date;
    const r = map[k] = map[k] || { key: k, receipts: new Set(), gross: 0, refunded: 0 };
    r.receipts.add((p.receiptNo || p.id) + '|' + p.studentId);
    r.gross += Number(p.amount) || 0;
    r.refunded += payRefunded(p);
  });
  return Object.values(map).map(r => ({ key: r.key, receipts: r.receipts.size, gross: r.gross, refunded: r.refunded, net: r.gross - r.refunded }))
    .sort((a, b) => rpGroup === 'date' || rpGroup === 'month' ? String(a.key).localeCompare(String(b.key)) : b.net - a.net);
}
function fpPaintRegister(host){
  const rows = fpRegisterData();
  const tot = rows.reduce((a, r) => ({ receipts: a.receipts + r.receipts, gross: a.gross + r.gross, refunded: a.refunded + r.refunded, net: a.net + r.net }), { receipts: 0, gross: 0, refunded: 0, net: 0 });
  host.innerHTML = fpRangeBar(`
      <label class="ft-field" style="display:flex;gap:6px;align-items:center;"><span>Group by</span><select class="input" onchange="rpGroup=this.value;renderReportsTab(document.getElementById('feeBody'))">${Object.keys(FP_GROUPS).map(k => `<option value="${k}" ${rpGroup === k ? 'selected' : ''}>${FP_GROUPS[k]}</option>`).join('')}</select></label>
      <div class="iv-toolbar-actions">${fpCan('print') ? sfBtn('soft', 'down', 'Excel', 'fpExportRegister(false)') + sfBtn('soft', 'down', 'PDF', 'fpExportRegister(true)') : ''}</div>`) + `
    <section class="sf-kpis">${sfKpi('Gross collected', fmtMoney(tot.gross), 'plain', tot.receipts + ' receipt line(s) grouped')}${sfKpi('Refunded', fmtMoney(tot.refunded), tot.refunded ? 'danger' : 'plain', 'against these receipts')}${sfKpi('Net collection', fmtMoney(tot.net), 'good')}</section>
    <div class="sf-card"><div class="table-wrap"><table class="iv-table"><thead><tr><th>${FP_GROUPS[rpGroup]}</th><th style="text-align:right;">Receipts</th><th style="text-align:right;">Gross</th><th style="text-align:right;">Refunded</th><th style="text-align:right;">Net</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><b>${fpEsc(r.key)}</b></td><td style="text-align:right;">${r.receipts}</td><td style="text-align:right;">${fmtMoney(r.gross)}</td><td style="text-align:right;">${r.refunded ? fmtMoney(r.refunded) : '—'}</td><td style="text-align:right;"><b>${fmtMoney(r.net)}</b></td></tr>`).join('') || `<tr><td colspan="5"><div class="empty-state"><b>Nothing collected in this period</b></div></td></tr>`}
    ${rows.length ? `<tr style="background:rgba(33,26,78,.06);"><td><b>Total</b></td><td style="text-align:right;"><b>${tot.receipts}</b></td><td style="text-align:right;"><b>${fmtMoney(tot.gross)}</b></td><td style="text-align:right;"><b>${fmtMoney(tot.refunded)}</b></td><td style="text-align:right;"><b>${fmtMoney(tot.net)}</b></td></tr>` : ''}</tbody></table></div></div>`;
}
function fpExportRegister(pdf){
  const rows = fpRegisterData().map(r => ({ [FP_GROUPS[rpGroup]]: r.key, 'Receipts': r.receipts, 'Gross': r.gross, 'Refunded': r.refunded, 'Net': r.net }));
  if(pdf) exportRowsToPDF('Collection Register — by ' + FP_GROUPS[rpGroup], `${rpFrom} to ${rpTo}`, rows); else exportRowsToExcel(`collection_register_${rpGroup}_${rpFrom}_to_${rpTo}.xlsx`, 'Register', rows);
}

/* ---------- Cheques ---------- */
function fpPaintCheques(host){
  const all = fpChequeGroups();
  const f = rpChequeF;
  const list = f === 'all' ? all : f === 'open' ? all.filter(c => c.status === 'received' || c.status === 'deposited') : all.filter(c => c.status === f);
  const open = all.filter(c => c.status === 'received' || c.status === 'deposited');
  const canEdit = fpCan('edit');
  host.innerHTML = `
    <section class="sf-kpis">
      ${sfKpi('Cheques in hand / deposited', open.length, open.length ? 'warn' : 'good', fmtMoney(open.reduce((s, c) => s + c.amount, 0)) + ' awaiting clearance')}
      ${sfKpi('Cleared', all.filter(c => c.status === 'cleared').length, 'good')}
      ${sfKpi('Bounced', all.filter(c => c.status === 'bounced').length, all.some(c => c.status === 'bounced') ? 'danger' : 'plain')}
    </section>
    <div class="iv-toolbar"><select class="input" onchange="rpChequeF=this.value;renderReportsTab(document.getElementById('feeBody'))">${[['open', 'Awaiting clearance'], ['all', 'All cheques'], ['cleared', 'Cleared'], ['bounced', 'Bounced']].map(o => `<option value="${o[0]}" ${f === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select>
      <div class="iv-toolbar-actions">${fpCan('print') ? sfBtn('soft', 'down', 'Excel', 'fpExportCheques()') : ''}</div></div>
    <div class="sf-card"><div class="table-wrap" style="overflow-x:auto;"><table class="iv-table"><thead><tr><th>Cheque</th><th>Student / receipt</th><th>Cheque date</th><th style="text-align:right;">Amount</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(c => {
      const a = [];
      if(canEdit && c.status === 'received') a.push(sfBtn('soft', '', 'Deposited', `fpChequeSet('${fpEsc(c.receiptNo)}','${c.studentId}','deposited')`));
      if(canEdit && (c.status === 'received' || c.status === 'deposited')) a.push(sfBtn('primary', 'check', 'Cleared', `fpChequeSet('${fpEsc(c.receiptNo)}','${c.studentId}','cleared')`), sfBtn('danger', '', 'Bounced', `fpChequeSet('${fpEsc(c.receiptNo)}','${c.studentId}','bounced')`));
      return `<tr><td><b>${fpEsc(c.chequeNo)}</b><br><small>${fpEsc(c.chequeBank || '')}</small></td>
        <td>${fpEsc(c.studentName || '')}<br><small>${fpEsc(c.receiptNo)} · received ${fpEsc(c.date)}</small></td>
        <td>${fpEsc(c.chequeDate || '—')}${c.chequeDate && c.chequeDate > localISODate() ? '<br><small>post-dated</small>' : ''}</td>
        <td style="text-align:right;"><b>${fmtMoney(c.amount)}</b></td>
        <td>${fpChequeBadge(c.status)}${c.statusDate ? `<br><small>${fpEsc(c.statusDate)}</small>` : ''}${c.note && c.status === 'bounced' ? `<br><small>${fpEsc(c.note)}</small>` : ''}</td>
        <td class="sf-actions">${a.join(' ')}</td></tr>`;
    }).join('') || `<tr><td colspan="6"><div class="empty-state"><b>No cheques here</b>Cheques you collect from the Collect screen appear in this register.</div></td></tr>`}
    </tbody></table></div></div>`;
}
function fpExportCheques(){
  exportRowsToExcel('cheque_register.xlsx', 'Cheques', fpChequeGroups().map(c => ({ 'Cheque No': c.chequeNo, 'Bank': c.chequeBank, 'Cheque Date': c.chequeDate, 'Receipt': c.receiptNo, 'Student': c.studentName, 'Received On': c.date, 'Amount': c.amount, 'Status': FP_CHEQUE_STATES[c.status] || c.status, 'Status Date': c.statusDate || '' })));
}

/* ---------- Concession report ---------- */
function fpDiscountAmount(d){
  if(d.mode !== 'percentage') return Number(d.value) || 0;
  const s = students.find(x => x.id === d.studentId); if(!s) return 0;
  const exp = joinFeeAdjust(s, d.appliesTo, d.appliesTo === 'hostel' ? (s.isBoarder === 'Yes' ? studentHostelFee(s) : 0) : d.appliesTo === 'bus' ? studentBusExpected(s) : (Number(classStruct(s.className)[d.appliesTo]) || 0));
  return Math.round(exp * (Number(d.value) || 0) / 100);
}
function fpPaintConcessionReport(host){
  const approved = studentDiscounts.filter(d => d.status === 'Approved');
  const pend = studentDiscounts.filter(d => d.status === 'Pending');
  const by = {};
  approved.forEach(d => {
    const s = students.find(x => x.id === d.studentId);
    const k = d.type || 'Discount';
    const r = by[k] = by[k] || { type: k, students: new Set(), amount: 0, classes: {} };
    r.students.add(d.studentId); const amt = fpDiscountAmount(d); r.amount += amt;
    const c = s ? s.className : '—'; r.classes[c] = (r.classes[c] || 0) + amt;
  });
  const rows = Object.values(by).sort((a, b) => b.amount - a.amount);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  host.innerHTML = `<section class="sf-kpis">${sfKpi('Concessions granted', fmtMoney(total), 'plain', approved.length + ' discount record(s)')}${sfKpi('Awaiting approval', pend.length, pend.length ? 'warn' : 'good')}${sfKpi('Students benefiting', new Set(approved.map(d => d.studentId)).size, 'plain')}</section>
    <div class="iv-toolbar"><div class="iv-toolbar-actions">${fpCan('print') ? sfBtn('soft', 'down', 'Excel', 'fpExportConcessions()') : ''}</div></div>
    <div class="sf-card"><div class="table-wrap"><table class="iv-table"><thead><tr><th>Concession type</th><th style="text-align:right;">Students</th><th style="text-align:right;">Amount</th><th>Top classes</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td><b>${fpEsc(r.type)}</b></td><td style="text-align:right;">${r.students.size}</td><td style="text-align:right;"><b>${fmtMoney(r.amount)}</b></td><td><small>${Object.keys(r.classes).sort((a, b) => r.classes[b] - r.classes[a]).slice(0, 3).map(c => fpEsc(c) + ' ' + fmtMoney(r.classes[c])).join(' · ')}</small></td></tr>`).join('') || `<tr><td colspan="4"><div class="empty-state"><b>No concessions granted yet</b></div></td></tr>`}</tbody></table></div></div>`;
}
function fpExportConcessions(){
  exportRowsToExcel('concessions.xlsx', 'Concessions', studentDiscounts.filter(d => d.status === 'Approved').map(d => { const s = students.find(x => x.id === d.studentId) || {}; return { 'Student': (s.lastName || '') + ' ' + (s.firstName || ''), 'Admission No': s.admissionNo || '', 'Class': (s.className || '') + ' - ' + (s.section || ''), 'Type': d.type, 'Fee Head': (CATS[d.appliesTo] || d.appliesTo), 'Amount': fpDiscountAmount(d), 'Approved By': d.approvedBy || '', 'Remark': d.note || '' }; }));
}


/* ================= Cash submission: cash kept with the accountant between handovers (Admin ON/OFF switch, default OFF) =================
   The accountant submits the cash for a RANGE of days whenever management is available. expected = cash brought forward + cash collected - cash refunds.
   counted - handed over = kept with the accountant, carried to the next submission. The server re-works every figure, forces an unbroken chain of days,
   stamps who/when, and never allows an edit or delete. Management confirms receipt. Roles & Permissions: Reports & Day Book -> Create = submit, Approve = confirm receipt. */
function fpAddDay(iso, n){ return new Date(new Date(iso + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10); }
function fpCashLive(){ return fpCashSubs.filter(c => !c.reopened); }
function fpCashCarry(){ const l = fpCashLive(); return l.length ? Number(l[l.length - 1].retained) || 0 : 0; }
function fpCashStart(){
  const l = fpCashLive(); let d = l.length ? fpAddDay(l[l.length - 1].toDate, 1) : String(fpCashSet.startDate || ''); if(!d) return '';
  for(let i = 0; i < 400 && fpClosings.some(c => c.date === d && !c.reopened); i++) d = fpAddDay(d, 1);
  return d;
}
function fpCashFigures(from, to){
  const col = payments.filter(p => p.date >= from && p.date <= to && p.mode === 'Cash' && fpBooked(p)).reduce((t, p) => t + (Number(p.amount) || 0), 0);
  const out = fpRefundsOut(from, to).filter(r => r.method === 'Cash').reduce((t, r) => t + (Number(r.total) || 0), 0);
  return { collected: Math.round(col * 100) / 100, refunds: Math.round(out * 100) / 100 };
}
function fpCashCard(){
  const isAdmin = currentUser && currentUser.role === 'Admin';
  if(!fpCashSet.enabled){
    return isAdmin ? `<div class="sf-card" style="padding:12px 16px;margin:16px 0;"><b>💰 Cash kept with the accountant</b> <small>(switch is OFF)</small>
      <div style="font-size:.86rem;margin:4px 0 8px;">Turn this ON if the accountant sometimes keeps the cash for a few days and hands it to management later. Days are then submitted in a chain, and the money kept is carried forward.</div>
      ${fpCashSettingsForm()}</div>` : '';
  }
  const today = localISODate(), start = fpCashStart(), carry = fpCashCarry();
  const live = fpCashLive();
  const fig = start && start <= today ? fpCashFigures(start, today) : { collected: 0, refunds: 0 };
  const held = Math.round((carry + fig.collected - fig.refunds) * 100) / 100;
  const yday = fpAddDay(today, -1);
  const pendingDays = start && start <= yday ? Math.round((new Date(yday + 'T00:00:00Z') - new Date(start + 'T00:00:00Z')) / 86400000) + 1 : 0;
  const lim = Number(fpCashSet.maxUnsubmittedDays) || 7;
  const warn = pendingDays > lim ? `<div style="margin:6px 0;color:#b91c1c;font-weight:600;">⚠ ${pendingDays} days of cash have not been submitted to management yet (limit ${lim}).</div>` : '';
  const rows = fpCashSubs.slice().reverse().slice(0, 12).map(c => {
    const pill = c.reopened ? pillTone('danger', 'Reopened') : c.status === 'received' ? pillTone('success', c.selfReceived ? 'Received (self)' : 'Received') : pillTone('warning', 'Waiting for management');
    const idx = fpCashSubs.indexOf(c);
    const isLast = !c.reopened && fpCashSubs.slice(idx + 1).every(x => x.reopened);
    return `<tr${c.reopened ? ' style="opacity:.5"' : ''}><td><b>${fpEsc(c.fromDate)}</b> → <b>${fpEsc(c.toDate)}</b><br><small><a href="#" onclick="rpFrom='${c.fromDate}';rpTo='${c.toDate}';renderReportsTab(document.getElementById('feeBody'));return false;">view receipts</a></small></td>
      <td style="text-align:right;">${fmtMoney(c.expectedCash)}<br><small>incl. ${fmtMoney(c.openingCarry)} brought forward</small></td><td style="text-align:right;">${fmtMoney(c.countedCash)}<br><small style="color:${c.variance === 0 ? '#166534' : '#b91c1c'};">${c.variance === 0 ? 'balanced' : (c.variance > 0 ? 'excess ' : 'short ') + fmtMoney(Math.abs(c.variance))}</small></td>
      <td style="text-align:right;">${fmtMoney(c.handedOver)}</td><td style="text-align:right;">${fmtMoney(c.retained)}</td>
      <td>${fpEsc(c.submittedBy)}<br><small>${fpEsc(String(c.submittedAt || '').slice(0, 10))}${c.lateDays ? ' · ' + c.lateDays + 'd after last day' : ''}</small>${c.note ? '<br><small>' + fpEsc(c.note) + '</small>' : ''}</td>
      <td>${pill}${c.status === 'received' && c.receivedBy ? '<br><small>' + fpEsc(c.receivedBy) + '</small>' : ''}
        ${!c.reopened && c.status === 'submitted' && fpCan('approve') ? `<br><button type="button" class="btn btn-ghost btn-sm" onclick="fpCashReceive('${c.id}')">Confirm cash received</button>` : ''}
        ${isLast && isAdmin ? `<br><a href="#" onclick="fpCashReopen('${c.id}');return false;" style="font-size:.78rem;">Reopen (Admin)</a>` : ''}</td></tr>`;
  }).join('');
  return `<div class="sf-card" style="padding:16px;margin:16px 0;border-left:4px solid #1c7ed6;">
    <h4 style="margin:0 0 6px;">💰 Cash kept with the accountant</h4>
    <div style="display:flex;gap:18px;flex-wrap:wrap;font-size:.9rem;">
      <div><small>With the accountant now (expected)</small><br><b style="font-size:1.25rem;">${fmtMoney(held)}</b></div>
      <div><small>Brought forward</small><br><b>${fmtMoney(carry)}</b></div>
      <div><small>Cash collected since ${fpEsc(start || '—')}</small><br><b>${fmtMoney(fig.collected)}</b>${fig.refunds ? '<br><small>− refunds ' + fmtMoney(fig.refunds) + '</small>' : ''}</div>
      <div><small>Days not submitted yet</small><br><b>${pendingDays}</b></div>
    </div>${warn}
    ${start && start <= today ? `<div style="margin:8px 0;"><small><a href="#" onclick="rpFrom='${start}';rpTo='${today}';renderReportsTab(document.getElementById('feeBody'));return false;">View the receipts behind this figure</a></small></div>` : ''}
    ${fpCan('create') ? `<div id="fpCashFormHost" style="margin:8px 0;"><button type="button" class="btn btn-primary" onclick="fpCashOpenForm()">Submit cash to management…</button></div>` : '<small>You can see this but not submit cash.</small>'}
    ${rows ? `<div class="table-wrap" style="overflow-x:auto;margin-top:10px;"><table class="iv-table"><thead><tr><th>Days</th><th style="text-align:right;">Expected</th><th style="text-align:right;">Counted</th><th style="text-align:right;">Handed over</th><th style="text-align:right;">Kept</th><th>Submitted by</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    ${isAdmin ? `<details style="margin-top:10px;"><summary style="cursor:pointer;font-size:.86rem;">⚙ Settings (Admin)</summary>${fpCashSettingsForm()}</details>` : ''}
  </div>`;
}
function fpCashSettingsForm(){
  const c = fpCashSet || {}; const has = fpCashSubs.length > 0;
  return `<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;margin-top:8px;">
    <label style="display:flex;gap:6px;align-items:center;"><input type="checkbox" id="fcsOn" ${c.enabled ? 'checked' : ''}> <b>Cash Submission ON</b></label>
    <label class="ft-field"><span>Start tracking cash from</span><input type="date" class="input" id="fcsStart" value="${fpEsc(c.startDate || '')}" max="${localISODate()}" ${has ? 'disabled title="Fixed once the first submission is made"' : ''}></label>
    <label style="display:flex;gap:6px;align-items:center;"><input type="checkbox" id="fcsRecv" ${c.requireReceipt !== false ? 'checked' : ''}> Management must confirm receiving the cash</label>
    <label class="ft-field"><span>Most cash the accountant may keep (₹, 0 = no limit)</span><input type="number" min="0" class="input" id="fcsMax" value="${Number(c.maxRetain) || 0}"></label>
    <label class="ft-field"><span>Warn after (days not submitted)</span><input type="number" min="1" max="60" class="input" id="fcsDays" value="${Number(c.maxUnsubmittedDays) || 7}"></label>
    <button type="button" class="btn btn-primary btn-sm" onclick="fpCashSaveSettings()">Save</button></div>
    <small style="display:block;margin-top:6px;">When ON, single-day closing is replaced by these submissions. Days inside a submission are locked like closed days. Turning it OFF keeps the history and the locks.</small>`;
}
async function fpCashSaveSettings(){
  if(!currentUser || currentUser.role !== 'Admin'){ showToast('Only the Admin can change this.'); return; }
  const body = { enabled: document.getElementById('fcsOn').checked, startDate: (document.getElementById('fcsStart').value || fpCashSet.startDate || ''), requireReceipt: document.getElementById('fcsRecv').checked, maxRetain: Number(document.getElementById('fcsMax').value) || 0, maxUnsubmittedDays: Number(document.getElementById('fcsDays').value) || 7 };
  if(body.enabled && !body.startDate){ showToast('Choose the day to start tracking cash from.'); return; }
  const ok = await storageSet(FP_CASH_SET_KEY, body);
  if(ok !== true){ try{ localStorage.removeItem(FP_CASH_SET_KEY); }catch(e){} }
  fpLoaded = false; await fpEnsure();
  showToast(ok === true ? 'Saved.' : 'Not saved. Read the message above.');
  renderReportsTab(document.getElementById('feeBody'));
}
function fpCashOpenForm(){
  const today = localISODate(), start = fpCashStart();
  if(!start || start > today){ showToast('Nothing to submit yet. The next day to submit starts on ' + (start || '—') + '.'); return; }
  const host = document.getElementById('fpCashFormHost'); if(!host) return;
  const yday = fpAddDay(today, -1); const defTo = start <= yday ? yday : today;
  host.innerHTML = `<div style="border:1px solid #cfd8e3;border-radius:10px;padding:12px;background:var(--surface,#fff);">
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;">
      <label class="ft-field"><span>From (fixed)</span><input type="date" class="input" id="fcFrom" value="${start}" disabled></label>
      <label class="ft-field"><span>Up to day</span><input type="date" class="input" id="fcTo" value="${defTo}" min="${start}" max="${today}" onchange="fpCashRecalc()"></label></div>
    <div id="fcFig" style="margin:10px 0;font-size:.9rem;"></div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:end;">
      <label class="ft-field"><span>Cash counted now (₹)</span><input type="number" min="0" class="input" id="fcCounted" oninput="fpCashRecalc()"></label>
      <label class="ft-field"><span>Handed over to management (₹)</span><input type="number" min="0" class="input" id="fcHanded" oninput="fpCashRecalc()"></label>
      <div><small>Kept with the accountant</small><br><b id="fcKept">₹0</b></div></div>
    <label class="ft-field" style="display:block;margin-top:8px;"><span>Note (required if short / excess)</span><input type="text" class="input" id="fcNote" style="width:100%;" placeholder="Optional"></label>
    <div id="fcErr" style="color:#b91c1c;font-size:.85rem;margin-top:6px;"></div>
    <div style="margin-top:8px;display:flex;gap:8px;"><button type="button" class="btn btn-primary" onclick="fpCashSubmit()">Submit</button><button type="button" class="btn btn-ghost" onclick="renderReportsTab(document.getElementById('feeBody'))">Cancel</button></div></div>`;
  fpCashRecalc();
}
function fpCashRecalc(){
  const start = fpCashStart(), to = document.getElementById('fcTo').value || start, carry = fpCashCarry(), f = fpCashFigures(start, to);
  const exp = Math.round((carry + f.collected - f.refunds) * 100) / 100;
  const counted = Number(document.getElementById('fcCounted').value) || 0, handed = Number(document.getElementById('fcHanded').value) || 0;
  const v = Math.round((counted - exp) * 100) / 100;
  document.getElementById('fcFig').innerHTML = `Brought forward <b>${fmtMoney(carry)}</b> + cash collected <b>${fmtMoney(f.collected)}</b> − cash refunds <b>${fmtMoney(f.refunds)}</b> = expected <b style="font-size:1.05rem;">${fmtMoney(exp)}</b>${document.getElementById('fcCounted').value !== '' ? ` · <b style="color:${v === 0 ? '#166534' : '#b91c1c'};">${v === 0 ? 'balanced' : (v > 0 ? 'excess ' : 'short ') + fmtMoney(Math.abs(v))}</b>` : ''}`;
  document.getElementById('fcKept').textContent = fmtMoney(Math.max(0, Math.round((counted - handed) * 100) / 100));
}
async function fpCashSubmit(){
  const err = document.getElementById('fcErr'); err.textContent = '';
  const from = fpCashStart(), to = document.getElementById('fcTo').value;
  const countedStr = document.getElementById('fcCounted').value, handedStr = document.getElementById('fcHanded').value;
  if(countedStr === ''){ err.textContent = 'Enter the cash counted.'; return; }
  const counted = Number(countedStr), handed = handedStr === '' ? 0 : Number(handedStr), note = document.getElementById('fcNote').value.trim();
  const f = fpCashFigures(from, to), carry = fpCashCarry(), exp = Math.round((carry + f.collected - f.refunds) * 100) / 100;
  if(!(counted >= 0) || !(handed >= 0)){ err.textContent = 'Enter valid amounts.'; return; }
  if(handed > counted){ err.textContent = 'You cannot hand over more than the cash counted.'; return; }
  const variance = Math.round((counted - exp) * 100) / 100;
  if(variance !== 0 && !note){ err.textContent = 'The cash does not match. Add a note explaining the difference.'; return; }
  if(!(await showConfirmDialog(`Submit ${from} to ${to}? Counted ${fmtMoney(counted)}, handed over ${fmtMoney(handed)}, kept with you ${fmtMoney(Math.round((counted - handed) * 100) / 100)}. These days will be locked and this cannot be edited later.`))) return;
  const id = 'cs_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sent = fpCashSubs.concat([{ id, fromDate: from, toDate: to, openingCarry: carry, collected: f.collected, refunds: f.refunds, countedCash: counted, handedOver: handed, note, reopened: false }]);
  const ok = await storageSet(FP_CASH_SUB_KEY, sent);
  if(ok !== true){ try{ localStorage.removeItem(FP_CASH_SUB_KEY); }catch(e){} fpLoaded = false; await fpEnsure(); showToast('NOT submitted. Read the message above, then try again.'); renderReportsTab(document.getElementById('feeBody')); return; }
  fpLoaded = false; await fpEnsure(); showToast('Cash submitted.', 'burst'); renderReportsTab(document.getElementById('feeBody'));
}
async function fpCashReceive(id){
  const c = fpCashSubs.find(x => x.id === id); if(!c) return;
  if(!(await showConfirmDialog(`Confirm that you received ${fmtMoney(c.handedOver)} in cash for ${c.fromDate} to ${c.toDate}?`))) return;
  const next = JSON.parse(JSON.stringify(fpCashSubs)); next.find(x => x.id === id).status = 'received';
  const ok = await storageSet(FP_CASH_SUB_KEY, next);
  if(ok !== true){ try{ localStorage.removeItem(FP_CASH_SUB_KEY); }catch(e){} showToast('Not confirmed. Read the message above.'); }
  fpLoaded = false; await fpEnsure(); renderReportsTab(document.getElementById('feeBody'));
}
async function fpCashReopen(id){
  if(!currentUser || currentUser.role !== 'Admin'){ showToast('Only an Admin can reopen.'); return; }
  const c = fpCashSubs.find(x => x.id === id); if(!c) return;
  if(!(await showConfirmDialog(`Reopen the cash submission for ${c.fromDate} to ${c.toDate}? Those days become editable again and the cash chain goes back one step.`))) return;
  const next = JSON.parse(JSON.stringify(fpCashSubs)); next.find(x => x.id === id).reopened = true;
  const ok = await storageSet(FP_CASH_SUB_KEY, next);
  if(ok !== true){ try{ localStorage.removeItem(FP_CASH_SUB_KEY); }catch(e){} showToast('Not reopened. Read the message above.'); }
  fpLoaded = false; await fpEnsure(); renderReportsTab(document.getElementById('feeBody'));
}
