let refundPaymentId = null;
  const FEE_REFUND_CATEGORY = 'Fee Refund';
  async function openRefundPaymentModal(paymentId){
    if(!canSub('managefee_collection','managefee','delete')){ showToast("You don't have permission to issue refunds."); return; }
    // Needs both: the payment itself, and the Accounting ledger's bank/cash
    // accounts for the "Refund From" dropdown — a genuine cross-module read
    // from outside the Accounting tab.
    await Promise.all([
      ensureDataLoaded('payments', loadPaymentsData),
      ensureDataLoaded('acctLedger', loadAccountingLedgerData),
    ]);
    const p = payments.find(x => x.id === paymentId);
    if(!p || p.voided){ showToast('This payment can\'t be refunded.'); return; }
    refundPaymentId = paymentId;
    const student = students.find(x => x.id === p.studentId);
    document.getElementById('refundModalSub').textContent = `${student ? student.lastName + ' ' + student.firstName : (p.studentName||'')} — originally paid ${fmtMoney(p.amount)} (${feeLabelFor(p)}) on ${p.date||'—'}.`;
    document.getElementById('refundModalBody').innerHTML = `
      <div class="f-field" style="margin-bottom:12px;"><label>Refund Amount (₹)</label><input type="number" min="0" max="${p.amount}" class="input" id="refundAmount" value="${p.amount}" style="width:100%;"></div>
      <div class="f-field" style="margin-bottom:12px;"><label>Refund Mode</label><select class="input" id="refundMode" style="width:100%;"><option>Cash</option><option>Online</option><option>Cheque</option></select></div>
      <div class="f-field" style="margin-bottom:12px;"><label>Refund From (Bank/Cash Account)</label><select class="input" id="refundBankAccount" style="width:100%;">${acctBankAccounts.filter(b=>b.active!==false).map(b => `<option value="${b.id}" ${b.id===defaultBankAccountForMode('Cash')?'selected':''}>${b.name}</option>`).join('')}</select></div>
      <div class="f-field" style="margin-bottom:6px;"><label>Reason (e.g. student withdrawn/TC issued)</label><textarea class="input" id="refundReason" rows="2" style="width:100%;"></textarea></div>
    `;
    document.getElementById('refundPaymentModalOverlay').classList.add('open');
  }
  function closeRefundPaymentModal(){
    refundPaymentId = null;
    document.getElementById('refundPaymentModalOverlay').classList.remove('open');
  }
  async function submitRefundPayment(){
    // Voids the original fee payment AND posts a new Accounting expense
    // voucher (acctExpenses) — both lazily-loaded datasets, needed even when
    // this is reached from the Fees tab without ever opening Accounting.
    await Promise.all([
      ensureDataLoaded('payments', loadPaymentsData),
      ensureDataLoaded('acctTransactions', loadAcctTransactionsData),
    ]);
    const p = payments.find(x => x.id === refundPaymentId);
    if(!p){ closeRefundPaymentModal(); return; }
    const amount = Number(document.getElementById('refundAmount').value) || 0;
    const mode = document.getElementById('refundMode').value;
    const bankAccountId = document.getElementById('refundBankAccount').value;
    const reason = document.getElementById('refundReason').value.trim();
    if(amount <= 0){ showToast('Enter a refund amount.'); return; }
    if(amount > p.amount){ showToast("Refund amount can't exceed the original payment."); return; }
    if(!reason){ showToast('A reason is required to issue a refund.'); return; }
    const student = students.find(x => x.id === p.studentId);
    let voucherNo;
    try{
      voucherNo = await issueDocNumber('payment_voucher');
    }catch(e){
      showToast("Could not get a voucher number from the server (" + e.message + ") — refund not saved. Try again once you're back online.");
      return;
    }
    // 1. Void the original payment so it stops counting as collected.
    p.voided = true;
    p.voidType = 'refund';
    p.voidReason = reason;
    p.voidedBy = currentUser.name;
    p.voidedAt = new Date().toISOString();
    p.refundAmount = amount;
    p.refundVoucherNo = voucherNo;
    if(p.category === 'extra' && p.extraFeeId){
      const fee = studentExtraFees.find(f => f.id === p.extraFeeId);
      if(fee){
        fee.paidAmount = Math.max(0, (Number(fee.paidAmount)||0) - (Number(p.amount)||0));
        fee.paid = fee.paidAmount >= fee.amount && fee.amount > 0;
        await storageSet(STUDENT_EXTRA_FEES_KEY, studentExtraFees);
      }
    }
    if(!(await saveKeySafely(PAYMENTS_KEY, payments, 'The refund (original receipt marked refunded)'))){ warnPartialAndReload('Refund NOT saved. Reloading the latest data — please try again.'); return; }
    // 2. Post a real Expense Voucher so Accounting shows the cash/bank
    // outflow — auto-creating the "Fee Refund" category the first time.
    if(!acctExpenseCategories.includes(FEE_REFUND_CATEGORY)){
      acctExpenseCategories.push(FEE_REFUND_CATEGORY);
      await storageSet(ACCT_EXPENSE_CATS_KEY, acctExpenseCategories);
    }
    acctExpenses.push({
      id: 'exp_' + Date.now(), voucherNo, date: new Date().toISOString().slice(0,10),
      category: FEE_REFUND_CATEGORY, costCenter: feePaymentCostCenter(p),
      amount, party: student ? (student.lastName + ' ' + student.firstName) : (p.studentName||''),
      mode, referenceNo: '', bankAccountId,
      description: `Fee refund — ${feeLabelFor(p)} originally paid ${p.date||''} (receipt ${p.receiptNo||'—'}). ${reason}`,
      addedBy: currentUser.name, voided: false,
    });
    if(!(await saveKeySafely(ACCT_EXPENSES_KEY, acctExpenses, 'Refund voucher ' + voucherNo))){
      closeRefundPaymentModal();
      warnPartialAndReload('Refund voucher ' + voucherNo + ' was NOT saved, but the original receipt is already marked refunded. Please re-enter the voucher from Accounting > Expenses.');
      return;
    }
    closeRefundPaymentModal();
    renderDashboard();
    renderFeeBody();
    showToast('Refund voucher ' + voucherNo + ' issued for ' + fmtMoney(amount) + '.', 'burst');
  }

  // Records one family member's share of a Collect Family Fees payment.
  // `heads` is the exact set of fee heads (Tuition, Transport, an Extra Fee,
  // etc.) the collector chose to pay for this student, each with its own
  // amount — no oldest-first auto-allocation, since the modal now shows and
  // lets the collector edit every head individually. Each head becomes its
  // own payment record — so accounting still sees every fee head posted to
  // its own income account — but every record created here shares ONE
  // receipt number, so printReceipt shows them as a single itemized receipt
  // for that student. A different family member always gets a different
  // receipt number, since they're billed as separate students. Pushes into
  // the in-memory `payments` / `studentExtraFees` arrays but does not
  // persist — the caller saves once after every selected family member has
  // been recorded.
  function recordFamilyPayment(studentId, heads, mode, date, note, details){
    const det = Object.assign({ collectedBy: (typeof currentUser !== 'undefined' && currentUser && currentUser.name) || '' }, details || {});
    const student = students.find(x => x.id === studentId);
    if(!student || !Array.isArray(heads) || !heads.length) return null;
    const receiptNo = nextReceiptNo();
    const created = [];
    const payCat = computeStudentFinance(student).perCat;
    heads.forEach(h => {
      const take = Number(h.amount) || 0;
      if(take <= 0) return;
      if(h.type === 'extra'){
        const fee = studentExtraFees.find(x => x.id === h.key);
        if(fee){
          fee.paidAmount = (Number(fee.paidAmount)||0) + take;
          if(fee.paidAmount >= fee.amount) fee.paid = true;
        }
        const record = {
          id: 'pay_' + Date.now() + '_' + studentId + '_' + h.key,
          receiptNo, studentId, studentName: student.name,
          category: 'extra', extraFeeName: fee ? fee.name : h.label, extraFeeId: h.key,
          mode, amount: take, discount: 0, instalment: '', date, note: note || '',
          classAtPayment: student.className, ...det,
        };
        payments.push(record);
        created.push(record);
      } else {
        const record = {
          id: 'pay_' + Date.now() + '_' + studentId + '_' + h.key,
          receiptNo, studentId, studentName: student.name,
          category: h.key, mode, amount: take, discount: 0, instalment: instalmentLabelFor(h.key, payCat[h.key], take), date, note: note || '',
          classAtPayment: student.className, ...det,
        };
        payments.push(record);
        created.push(record);
      }
    });
    return created.length ? { studentId, receiptNo, records: created } : null;
  }

  /* --- Collect Family Fees modal --- */
  // Shows every family member with their fee heads (Tuition, Bus Fee, Stock,
  // Hostel, any Extra Fee, etc.) broken out as its own line — each with its
  // own checkbox and editable amount — instead of one combined figure per
  // student, so the collector can see and control exactly what's being paid
  // toward what, per student, in one batch.
  let ffHeadCounter = 0;
  async function openFamilyFeeModal(anchorStudentId){
    await ensureDataLoaded('payments', loadPaymentsData);
    if(typeof fpEnsure === 'function') await fpEnsure();
    const s = students.find(x => x.id === anchorStudentId);
    if(!s) return;
    const familyIds = getFamilyIds(s);
    document.getElementById('ffMode').value = 'Cash';
    document.getElementById('ffDate').value = new Date().toISOString().slice(0,10);
    document.getElementById('ffNote').value = '';
    document.getElementById('ffFamilyTotal').value = '';
    document.getElementById('ffUnallocatedWrap').style.display = 'none';
    ffHeadCounter = 0;
    const rowsEl = document.getElementById('familyFeeRows');
    rowsEl.innerHTML = familyIds.map(id => {
      const m = students.find(x => x.id === id);
      if(!m) return '';
      const { pendingRows, totalPendingOutstanding } = computePendingFeeRows(m);
      const payable = totalPendingOutstanding > 0;
      const headerRow = `
        <tr class="ff-student-header-row" data-student-id="${m.id}">
          <td><input type="checkbox" id="ffStudentChk_${m.id}" ${payable?'checked':''} ${payable?'':'disabled'} onchange="onFamilyStudentToggle('${m.id}')"></td>
          <td class="name-cell"><b>${m.lastName} ${m.firstName}</b><div style="font-size:0.72rem; color:var(--ink-soft); font-weight:400;">${m.className} - Section ${m.section}${m.id===s.id?' · Self':''}</div></td>
          <td></td>
          <td class="balance-tag ${payable?'due':'zero'}"><b>${fmtMoney(totalPendingOutstanding)}</b></td>
          <td></td>
        </tr>`;
      const headRows = pendingRows.length ? pendingRows.map(r => {
        ffHeadCounter++;
        const hid = 'h' + ffHeadCounter;
        return `
          <tr class="ff-head-row" data-student-id="${m.id}" data-type="${r.type}" data-key="${escapeHtml(String(r.key))}" data-label="${escapeHtml(r.label)}" data-outstanding="${r.outstanding}" data-hid="${hid}">
            <td><input type="checkbox" id="ffChk_${hid}" checked onchange="onFamilyRowToggle()"></td>
            <td class="name-cell" style="padding-left:28px; color:var(--ink-soft); font-size:0.86rem;">↳ ${escapeHtml(r.label)}</td>
            <td>${r.dueDate}</td>
            <td class="balance-tag due">${fmtMoney(r.outstanding)}</td>
            <td><input type="number" min="0" max="${r.outstanding}" id="ffAmt_${hid}" value="${r.outstanding}" oninput="onFamilyAmountInput()" style="width:110px; padding:6px 8px; border-radius:7px; border:1.5px solid var(--border);"></td>
          </tr>`;
      }).join('') : `
        <tr><td></td><td colspan="4" style="color:var(--ink-soft); font-size:0.82rem; padding-left:28px;">All fee heads paid</td></tr>`;
      return headerRow + headRows;
    }).join('');
    if(typeof ffRenderModeFields === 'function') ffRenderModeFields();
    document.getElementById('familyFeeModalOverlay').classList.add('open');
    updateFamilyTotalToPay();
  }
  function closeFamilyFeeModal(){
    document.getElementById('familyFeeModalOverlay').classList.remove('open');
  }
  // Select-all/none for one student's fee heads, triggered by that
  // student's own header checkbox.
  function onFamilyStudentToggle(studentId){
    const headerChk = document.getElementById('ffStudentChk_'+studentId);
    if(!headerChk) return;
    const checked = headerChk.checked;
    document.querySelectorAll('.ff-head-row[data-student-id="'+studentId+'"]').forEach(row => {
      const hid = row.dataset.hid;
      const chk = document.getElementById('ffChk_'+hid);
      const amt = document.getElementById('ffAmt_'+hid);
      if(!chk || !amt) return;
      chk.checked = checked;
      if(!checked){ amt.value = 0; amt.disabled = true; }
      else { amt.disabled = false; amt.value = row.dataset.outstanding; }
    });
    headerChk.indeterminate = false;
    updateFamilyTotalToPay();
  }
  // Fired by an individual fee-head checkbox; also keeps that student's
  // header checkbox in sync (checked/unchecked/indeterminate) with however
  // many of their own heads are currently selected.
  function onFamilyRowToggle(){
    document.querySelectorAll('.ff-head-row').forEach(row => {
      const hid = row.dataset.hid;
      const chk = document.getElementById('ffChk_'+hid);
      const amt = document.getElementById('ffAmt_'+hid);
      if(!chk || !amt) return;
      if(!chk.checked){ amt.value = 0; amt.disabled = true; }
      else { amt.disabled = false; if(!(Number(amt.value) > 0)) amt.value = row.dataset.outstanding; }
    });
    const studentIds = new Set(Array.from(document.querySelectorAll('.ff-head-row')).map(r => r.dataset.studentId));
    studentIds.forEach(sid => {
      const rows = Array.from(document.querySelectorAll('.ff-head-row[data-student-id="'+sid+'"]'));
      const headerChk = document.getElementById('ffStudentChk_'+sid);
      if(!headerChk || !rows.length) return;
      const checks = rows.map(r => document.getElementById('ffChk_'+r.dataset.hid)).filter(Boolean);
      const allChecked = checks.every(c => c.checked);
      const noneChecked = checks.every(c => !c.checked);
      headerChk.checked = allChecked;
      headerChk.indeterminate = !allChecked && !noneChecked;
    });
    updateFamilyTotalToPay();
  }
  function onFamilyAmountInput(){
    updateFamilyTotalToPay();
  }
  function updateFamilyTotalToPay(){
    let total = 0;
    document.querySelectorAll('.ff-head-row').forEach(row => {
      const hid = row.dataset.hid;
      const chk = document.getElementById('ffChk_'+hid);
      const amtInput = document.getElementById('ffAmt_'+hid);
      if(chk && chk.checked && amtInput) total += Number(amtInput.value) || 0;
    });
    const el = document.getElementById('ffTotalToPay');
    if(el) el.textContent = fmtMoney(total);
  }
  // Splits the entered Family Total equally across every checked fee head
  // (across every checked student), capping each at what that head still
  // owes and carrying any leftover from a capped head on to the ones who
  // still have room — so no single fee head is ever auto-allocated more
  // than its own outstanding balance. Whatever still can't be placed once
  // every head is fully covered is shown as "Not allocated" rather than
  // silently applied or dropped.
  function autoDivideFamilyTotal(){
    const totalInput = Number(document.getElementById('ffFamilyTotal').value) || 0;
    const rows = Array.from(document.querySelectorAll('.ff-head-row')).filter(row => {
      const chk = document.getElementById('ffChk_'+row.dataset.hid);
      return chk && chk.checked && Number(row.dataset.outstanding) > 0;
    });
    const unallocWrap = document.getElementById('ffUnallocatedWrap');
    const unallocEl = document.getElementById('ffUnallocated');
    if(!rows.length){
      if(unallocWrap) unallocWrap.style.display = totalInput > 0 ? '' : 'none';
      if(unallocEl) unallocEl.textContent = fmtMoney(totalInput);
      updateFamilyTotalToPay();
      return;
    }
    const pool = rows.map(row => ({ hid: row.dataset.hid, due: Number(row.dataset.outstanding)||0, alloc:0, capped:false }));
    let remaining = totalInput;
    let guard = 0;
    while(remaining > 0.01 && pool.some(p => !p.capped) && guard < 100){
      guard++;
      const active = pool.filter(p => !p.capped);
      const share = remaining / active.length;
      let leftover = 0;
      active.forEach(p => {
        const room = p.due - p.alloc;
        if(share >= room){ leftover += share - room; p.alloc = p.due; p.capped = true; }
        else { p.alloc += share; }
      });
      remaining = leftover;
    }
    // Whole rupees that add up EXACTLY to what was typed (rounding each share on its own
    // used to collect a rupee or two more than the total the cashier entered).
    const placed = Math.round(totalInput - remaining);
    pool.forEach(p => { p.whole = Math.min(Math.floor(p.alloc + 1e-9), p.due); });
    let spare = placed - pool.reduce((s, p) => s + p.whole, 0);
    pool.slice().sort((a, b) => (b.alloc - Math.floor(b.alloc)) - (a.alloc - Math.floor(a.alloc))).forEach(p => {
      if(spare > 0 && p.whole < p.due){ p.whole += 1; spare -= 1; }
    });
    pool.forEach(p => {
      const amtInput = document.getElementById('ffAmt_'+p.hid);
      if(amtInput) amtInput.value = p.whole;
    });
    const unallocated = Math.max(0, Math.round(totalInput - pool.reduce((s, p) => s + p.whole, 0)));
    if(unallocWrap) unallocWrap.style.display = unallocated > 0 ? '' : 'none';
    if(unallocEl) unallocEl.textContent = fmtMoney(unallocated);
    updateFamilyTotalToPay();
  }
  function submitFamilyPayments(){ return rcGuard(() => submitFamilyPaymentsImpl()); }
  async function submitFamilyPaymentsImpl(){
    await ensureDataLoaded('payments', loadPaymentsData);
    const mode = document.getElementById('ffMode').value;
    const date = document.getElementById('ffDate').value || new Date().toISOString().slice(0,10);
    const note = document.getElementById('ffNote').value.trim();
    const byStudent = {};
    document.querySelectorAll('.ff-head-row').forEach(row => {
      const hid = row.dataset.hid;
      const chk = document.getElementById('ffChk_'+hid);
      const amtInput = document.getElementById('ffAmt_'+hid);
      if(!chk || !chk.checked) return;
      const amount = Number(amtInput ? amtInput.value : 0) || 0;
      if(amount <= 0) return;
      const sid = row.dataset.studentId;
      (byStudent[sid] = byStudent[sid] || []).push({
        type: row.dataset.type, key: row.dataset.key, label: row.dataset.label, amount,
      });
    });
    const studentIds = Object.keys(byStudent);
    if(!studentIds.length){ showToast('Select at least one fee head and enter an amount to pay.'); return; }
    // Never accept more than a head still owes (the excess would silently vanish), or a future date.
    const over = Array.from(document.querySelectorAll('.ff-head-row')).find(row => {
      const chk = document.getElementById('ffChk_'+row.dataset.hid), a = document.getElementById('ffAmt_'+row.dataset.hid);
      return chk && chk.checked && a && (Number(a.value) || 0) > (Number(row.dataset.outstanding) || 0) + 0.001;
    });
    if(over){ showToast(`${over.dataset.label}: the amount is more than the ${fmtMoney(over.dataset.outstanding)} still due. Reduce it to what is owed.`); return; }
    if(date > localISODate()){ showToast('The payment date cannot be in the future.'); return; }
    if(typeof feeDayClosed === 'function' && feeDayClosed(date)){
      if(currentUser.role !== 'Admin'){ showToast(`${date} has been closed in the Day Book — new receipts can't be dated on a closed day. Use today's date or ask an Admin.`); return; }
      if(!(await showConfirmDialog(`${date} is a closed day in the Day Book. Record this receipt on it anyway?`))) return;
    }
    const details = (typeof ffReadDetails === 'function') ? ffReadDetails(mode, date) : { ok:true, data:{} };
    if(!details.ok) return;
    // Numbers are reserved only now, after every check above passed, so a refused form wastes none.
    await rcEnsure(new Set(Array.from(document.querySelectorAll('.ff-head-row')).filter(r => {
      const c = document.getElementById('ffChk_'+r.dataset.hid), a = document.getElementById('ffAmt_'+r.dataset.hid);
      return c && c.checked && (Number(a ? a.value : 0) || 0) > 0;
    }).map(r => r.dataset.studentId)).size || 1);
    const results = [];
    const _famBefore = payments.length;
    studentIds.forEach(sid => {
      const res = recordFamilyPayment(sid, byStudent[sid], mode, date, note, details.data);
      if(res) results.push(res);
    });
    if(!results.length){ showToast('Nothing was recorded — check the amounts entered.'); return; }
    if(!(await saveReceiptsSafely(payments.slice(_famBefore), 'The family receipts'))){ closeFamilyFeeModal(); return; }
    if(!(await saveKeySafely(STUDENT_EXTRA_FEES_KEY, studentExtraFees, 'The extra-fee balances'))) warnPartialAndReload('Receipts were saved but the extra-fee balances were not — please check the Extra Fees.');
    closeFamilyFeeModal();
    renderDashboard();
    renderFeeBody();
    const totalPaid = studentIds.reduce((sum,sid) => sum + byStudent[sid].reduce((s,h)=>s+h.amount,0), 0);
    showToast(results.length + ' receipt(s) generated for ' + results.length + ' student(s): ' + results.map(r => r.receiptNo).join(', ') + '.', 'radial', totalPaid);
    // Browsers allow only one print window per click, so ask for each student's receipt in turn.
    for(let i = 0; i < results.length; i++){
      const r = results[i];
      const nm = (students.find(s => s.id === r.studentId) || {}).name || 'student';
      const amt = r.records.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      const msg = results.length > 1
        ? 'Receipt ' + (i + 1) + ' of ' + results.length + ': ' + nm + ' — Receipt No. ' + r.receiptNo + ', ' + fmtMoney(amt) + '. Print it now?'
        : 'Payment recorded — Receipt No. ' + r.receiptNo + '. Print receipt now?';
      if(await showConfirmDialog(msg, { title: 'Print receipt', okText: 'Print', cancelText: 'Skip' })) await printReceiptByNo(r.receiptNo);
    }
  }

  /* --- Fee Types --- */
  async function addFeeType(){
    const val = document.getElementById('newFeeTypeName').value.trim();
    if(!val) return;
    feeTypes.push(val);
    await storageSet(FEE_TYPES_KEY, feeTypes);
    renderFeeTypesTab(document.getElementById('feeBody'));
    showToast('Fee type added.', 'burst');
  }
  async function removeFeeType(idx){
    feeTypes.splice(idx,1);
    await storageSet(FEE_TYPES_KEY, feeTypes);
    renderFeeTypesTab(document.getElementById('feeBody'));
  }

  /* --- Discounts --- */
  let discView = 'list';
  let discListFilter = 'all';
  let discSearchQuery = '';
  let discSelectedStudents = [];
  let discExpandedStudents = new Set();
  let discCreateClass = '', discCreateSection = '';
  let discSearchDebounce = null;

  function statusPill(st){
    return st==='Approved' ? `<span class="pill" style="background:var(--success-bg); color:var(--success-ink);">Approved</span>`
      : st==='Rejected' ? `<span class="pill" style="background:var(--danger-bg); color:var(--danger-ink);">Rejected</span>`
      : `<span class="pill" style="background:var(--warning-bg); color:var(--warning-ink);">Pending</span>`;
  }
  // Generic semantic-status pill for new call sites — reuses the same
  // success/warning/danger/info tokens as statusPill()/syllabusStatusPill()
  // above (dark-mode aware, distinct from per-school brand colours).
  // tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'
  function pillTone(tone, label){
    const bg = tone==='success' ? 'var(--success-bg)' : tone==='warning' ? 'var(--warning-bg)'
      : tone==='danger' ? 'var(--danger-bg)' : tone==='info' ? 'var(--info-bg)' : 'rgba(0,0,0,0.06)';
    const ink = tone==='success' ? 'var(--success-ink)' : tone==='warning' ? 'var(--warning-ink)'
      : tone==='danger' ? 'var(--danger-ink)' : tone==='info' ? 'var(--info-ink)' : 'var(--ink-soft)';
    return `<span class="pill" style="background:${bg}; color:${ink};">${label}</span>`;
  }

  function groupedDiscountRows(){
    const groups = {};
    studentDiscounts.forEach(d => {
      const key = (d.batchId || d.id) + '|' + d.studentId;
      if(!groups[key]){
        groups[key] = { batchId: d.batchId||d.id, studentId: d.studentId, type: d.type, note: d.note,
          status: d.status, requestedBy: d.requestedBy, approvedBy: d.approvedBy, records: [] };
      }
      groups[key].records.push(d);
    });
    return Object.values(groups).sort((a,b) => (b.records[0].requestedDate||'').localeCompare(a.records[0].requestedDate||''));
  }

  // A student can hold only ONE live (Approved or Pending) discount per fee head.
  // Rejected ones don't count, so a rejected request can be re-created.
  function discExistingFor(studentId, cat){
    return studentDiscounts.filter(d => d.studentId === studentId && d.appliesTo === cat && d.status !== 'Rejected' && d.status !== 'Cancelled');
  }
  function discExistingAmount(recs){
    return recs.reduce((sum, d) => sum + (typeof fpDiscountAmount === 'function' ? fpDiscountAmount(d) : (Number(d.value) || 0)), 0);
  }

  function renderDiscountsTab(body){
    if(discView === 'create') return renderDiscCreateForm(body);
    renderDiscListView(body);
  }


  function openDiscCreateForm(){
    discView = 'create';
    discSelectedStudents = [];
    discExpandedStudents = new Set();
    discCreateClass = ''; discCreateSection = '';
    renderDiscountsTab(document.getElementById('feeBody'));
  }
  function backToDiscList(){
    window.scrollTo({top:0,left:0,behavior:'instant'});
    discView = 'list';
    renderDiscountsTab(document.getElementById('feeBody'));
  }


  /* People who can sign off a discount (Admin / Principal). The generic users list is Admin-only, so an
     Office Assistant's browser has none of them — this reads just their names from /api/approvers. */
  let discApproverCache = [];
  function discApproverCandidates(){
    const map = new Map();
    (typeof users !== 'undefined' ? users : []).forEach(u => { if((u.role === 'Admin' || u.role === 'Principal') && u.id !== 'vendor-support') map.set(u.id, { id:u.id, name:u.name, role:u.role }); });
    discApproverCache.forEach(u => { if(!map.has(u.id)) map.set(u.id, u); });
    return [...map.values()].filter(u => !currentUser || u.id !== currentUser.id);
  }
  function discApproverOptionsHtml(){
    return discApproverCandidates().map(u => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name || '')} (${escapeHtml(u.role)})</option>`).join('');
  }
  async function refreshDiscApprovers(){
    try{
      const res = await fetch('/api/approvers'); if(!res.ok) return;
      const d = await res.json(); discApproverCache = Array.isArray(d.approvers) ? d.approvers : [];
    }catch(e){ return; }
    const sel = document.getElementById('discCreateApprover'); if(!sel) return;
    const keep = sel.value;
    sel.innerHTML = '<option value="" disabled' + (keep ? '' : ' selected') + '>Select an approver</option>' + discApproverOptionsHtml();
    if(keep) sel.value = keep;
  }

  function renderDiscCreateForm(body){
    body.innerHTML = `
      <div style="display:flex; align-items:center; gap:14px; margin-bottom:20px;">
        <button class="btn btn-ghost btn-sm" onclick="backToDiscList()">← Back</button>
        <h3 style="margin:0; font-family:'Baloo 2',cursive; color:var(--navy);">Add Student Discount</h3>
      </div>
      <div class="form-grid">
        <div class="f-field full">
          <label>Search Student</label>
          <div class="search-wrap" style="max-width:none;">
            <input class="input" id="discCreateSearch" placeholder="Search all students by name..." style="width:100%;" autocomplete="off" oninput="onDiscCreateSearchInput()" onblur="setTimeout(hideDiscCreateSuggestions,150)" onfocus="onDiscCreateSearchInput()">
            <div class="search-suggestions" id="discCreateSuggestions"></div>
          </div>
        </div>
        <div class="f-field">
          <label>Class</label>
          <select id="discCreateClassSel" onchange="onDiscCreateClassChange(this.value)">
            <option value="">Select Class</option>
            ${CLASS_LEVELS.map(c => `<option value="${c}" ${discCreateClass===c?'selected':''}>${c}</option>`).join('')}
          </select>
        </div>
        <div class="f-field">
          <label>Section</label>
          <select id="discCreateSectionSel" onchange="onDiscCreateSectionChange(this.value)">
            <option value="">Select Section</option>
            ${SECTIONS.map(s => `<option value="${s}" ${discCreateSection===s?'selected':''}>Section ${s}</option>`).join('')}
          </select>
        </div>
      </div>

      <label style="font-size:0.8rem; font-weight:600; color:var(--navy); margin:16px 0 8px; display:block;">Selected Student(s) <span class="required-star">*</span></label>
      <div id="discSelectedStudentsBox"></div>

      <div class="form-grid" style="margin-top:20px;">
        <div class="f-field">
          <label>Discount Type <span class="required-star">*</span></label>
          <select id="discCreateType" onchange="onDiscTypeChange()">${DISCOUNT_TYPE_OPTIONS.map(t => `<option>${t}</option>`).join('')}</select>
        </div>
        <div class="f-field full">
          <label>Remark <span id="discRemarkStar" style="color:var(--magenta); display:none;">*</span></label>
          <input type="text" id="discCreateNote" placeholder="Enter any remarks...">
          <div id="discRemarkHint" style="display:none; color:var(--gold); font-size:0.76rem; margin-top:4px;">* Remark is mandatory for General Discount</div>
        </div>
      </div>

      <label style="font-size:0.8rem; font-weight:600; color:var(--navy); margin:18px 0 8px; display:block;">Student Fees — Apply Discount <span class="required-star">*</span></label>
      <div id="discStudentFeePanels"></div>

      ${currentUser.role==='Admin' ? `
      <p style="font-size:0.78rem; color:var(--ink-soft); margin:14px 0;">
        You're recording this as Admin, so it's approved immediately — no separate sign-off needed.
      </p>` : `
      <div class="form-grid" style="margin-top:16px;">
        <div class="f-field full">
          <label>Select Approver <span class="required-star">*</span></label>
          <select id="discCreateApprover" required>
            <option value="" disabled selected>Select an approver</option>
            ${discApproverOptionsHtml()}
          </select>
        </div>
      </div>

      <p style="font-size:0.78rem; color:var(--ink-soft); margin:14px 0;">
        This request will need the selected approver's sign-off before it reduces the fee.
      </p>`}

      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:10px;">
        <button class="btn btn-ghost" onclick="backToDiscList()">Cancel</button>
        <button class="btn btn-primary" onclick="submitDiscCreate()">Create Discount</button>
      </div>
    `;
    renderDiscSelectedStudentsBox();
    renderDiscStudentFeePanels();
    refreshDiscApprovers();
  }

  function onDiscTypeChange(){
    const type = document.getElementById('discCreateType').value;
    const isGeneral = type === 'General Discount';
    const isEmployee = type === 'Employee Discount';
    document.getElementById('discRemarkHint').style.display = isGeneral ? 'block' : 'none';
    document.getElementById('discRemarkStar').style.display = isGeneral ? 'inline' : 'none';
    discEnsureEmployeeField(isEmployee);
  }
  // Employee Discount names exactly WHICH employee it is for (the staff member whose
  // child/ward gets the concession), so it can be checked later. Picked from the staff
  // list; if this login cannot read the staff list, the name can be typed instead.
  async function discEnsureEmployeeField(show){
    let wrap = document.getElementById('discEmployeeWrap');
    if(!show){ if(wrap) wrap.style.display = 'none'; return; }
    if(!wrap){
      const typeField = document.getElementById('discCreateType').closest('.f-field');
      wrap = document.createElement('div');
      wrap.className = 'f-field full';
      wrap.id = 'discEmployeeWrap';
      wrap.innerHTML = '<label>Employee <span class="required-star">*</span></label><select id="discEmployee"></select>'
        + '<input type="text" id="discEmployeeName" placeholder="Type the employee\'s name and staff ID" style="display:none;">'
        + '<div style="color:var(--ink-soft); font-size:0.76rem; margin-top:4px;">The staff member whose child (or ward) receives this discount.</div>';
      typeField.insertAdjacentElement('afterend', wrap);
    }
    wrap.style.display = '';
    const sel = document.getElementById('discEmployee'), txt = document.getElementById('discEmployeeName');
    let list = [];
    try{ await ensureDataLoaded('staffList', loadStaff); list = (typeof staffList !== 'undefined' ? staffList : []) || []; }catch(e){}
    list = list.filter(st => typeof staffIsActive === 'function' ? staffIsActive(st) : true)
      .sort((a, b) => String((a.firstName || '') + (a.lastName || '')).localeCompare(String((b.firstName || '') + (b.lastName || ''))));
    if(!list.length){ sel.style.display = 'none'; txt.style.display = ''; return; }
    sel.style.display = ''; txt.style.display = 'none';
    const keep = sel.value;
    sel.innerHTML = '<option value="">Select employee…</option>' + list.map(st =>
      `<option value="${escapeHtml(String(st.id))}">${escapeHtml(((st.firstName || '') + ' ' + (st.lastName || '')).trim())}${st.staffId ? ' — ' + escapeHtml(st.staffId) : ''}${st.designation ? ' (' + escapeHtml(st.designation) + ')' : ''}</option>`).join('');
    if(keep) sel.value = keep;
  }
  // "Employee: Name (StaffID)" is written at the front of the remark so every list, export and audit shows who it was for.
  function discEmployeeLabel(){
    const sel = document.getElementById('discEmployee'), txt = document.getElementById('discEmployeeName');
    if(sel && sel.style.display !== 'none'){
      const st = (typeof staffList !== 'undefined' ? staffList : []).find(x => String(x.id) === sel.value);
      return st ? ((st.firstName || '') + ' ' + (st.lastName || '')).trim() + (st.staffId ? ' (' + st.staffId + ')' : '') : '';
    }
    return txt ? txt.value.trim() : '';
  }

  function renderDiscSelectedStudentsBox(){
    const box = document.getElementById('discSelectedStudentsBox');
    if(!box) return;
    let html = '';
    if(discSelectedStudents.length){
      html += `<div class="disc-chip-row">` + discSelectedStudents.map(id => {
        const s = students.find(x => x.id === id);
        if(!s) return '';
        return `<span class="disc-chip">${s.lastName} ${s.firstName}<button type="button" onclick="removeDiscSelectedStudent('${id}')">&times;</button></span>`;
      }).join('') + `</div>`;
    }
    if(discCreateClass && discCreateSection){
      const list = students.filter(s => s.className===discCreateClass && s.section===discCreateSection && isActive(s));
      html += `<div class="disc-checklist">` + (list.length ? list.map(s => `
        <label class="disc-check-item"><input type="checkbox" ${discSelectedStudents.includes(s.id)?'checked':''} onchange="toggleDiscSelectedStudent('${s.id}', this.checked)"> ${s.lastName} ${s.firstName} <span style="color:var(--ink-soft); font-size:0.76rem;">(${s.admissionNo})</span></label>
      `).join('') : `<div style="font-size:0.82rem; color:var(--ink-soft); padding:8px 0;">No active students in this section</div>`) + `</div>`;
    } else if(!discSelectedStudents.length){
      html += `<div class="empty-state"><b>Select a class &amp; section, or search above</b>to choose students.</div>`;
    }
    box.innerHTML = html;
  }
  function onDiscCreateClassChange(val){ discCreateClass = val; renderDiscSelectedStudentsBox(); }
  function onDiscCreateSectionChange(val){ discCreateSection = val; renderDiscSelectedStudentsBox(); }
  function toggleDiscSelectedStudent(id, checked){
    if(checked && !discSelectedStudents.includes(id)){ discSelectedStudents.push(id); discExpandedStudents.add(id); }
    if(!checked) discSelectedStudents = discSelectedStudents.filter(x => x !== id);
    renderDiscSelectedStudentsBox();
    renderDiscStudentFeePanels();
  }
  function removeDiscSelectedStudent(id){
    discSelectedStudents = discSelectedStudents.filter(x => x !== id);
    renderDiscSelectedStudentsBox();
    renderDiscStudentFeePanels();
  }

  function onDiscCreateSearchInput(){
    clearTimeout(discSearchDebounce);
    discSearchDebounce = setTimeout(() => renderDiscCreateSuggestions(document.getElementById('discCreateSearch').value.trim()), 150);
  }
  function renderDiscCreateSuggestions(q){
    const box = document.getElementById('discCreateSuggestions');
    if(!box) return;
    if(q.length < 2){ box.classList.remove('open'); box.innerHTML=''; return; }
    const ql = q.toLowerCase();
    const matches = students.filter(s => (s.firstName||'').toLowerCase().includes(ql) || (s.lastName||'').toLowerCase().includes(ql) || (s.admissionNo||'').toLowerCase().includes(ql)).slice(0,8);
    if(matches.length===0){ box.innerHTML = `<div class="sg-empty">No students match "${q}"</div>`; box.classList.add('open'); return; }
    box.innerHTML = matches.map(s => `<div class="sg-item" onmousedown="addDiscSearchedStudent('${s.id}')">
      <div class="sg-avatar">${s.photo?`<img src="${s.photo}">`:initials(s)}</div>
      <div><div class="sg-name">${s.lastName} ${s.firstName}</div><div class="sg-meta">${s.admissionNo} · ${s.className} — Section ${s.section}</div></div>
    </div>`).join('');
    box.classList.add('open');
  }
  function addDiscSearchedStudent(id){
    hideDiscCreateSuggestions();
    document.getElementById('discCreateSearch').value = '';
    if(!discSelectedStudents.includes(id)){ discSelectedStudents.push(id); discExpandedStudents.add(id); }
    renderDiscSelectedStudentsBox();
    renderDiscStudentFeePanels();
  }
  function hideDiscCreateSuggestions(){
    const box = document.getElementById('discCreateSuggestions');
    if(box) box.classList.remove('open');
  }

  function renderDiscStudentFeePanels(){
    const box = document.getElementById('discStudentFeePanels');
    if(!box) return;
    if(discSelectedStudents.length === 0){
      box.innerHTML = `<div class="empty-state"><b>No students selected yet</b>Their actual fee amounts will appear here once selected, so you can set an exact discount.</div>`;
      return;
    }
    box.innerHTML = discSelectedStudents.map(id => {
      const s = students.find(x => x.id === id);
      if(!s) return '';
      const { perCat } = computeStudentFinance(s);
      const cats = Object.keys(CATS).filter(c => perCat[c].expected > 0);
      const isOpen = discExpandedStudents.has(id);
      return `
        <div class="disc-student-panel">
          <div class="disc-student-panel-head" onclick="toggleDiscStudentPanel('${id}')">
            <svg class="disc-panel-chevron ${isOpen?'open':''}" width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 9L12 15L18 9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <div class="disc-panel-avatar">${initials(s)}</div>
            <div><b>${s.lastName} ${s.firstName}</b><span class="disc-panel-meta">S/o: ${s.fatherName || '—'}</span></div>
          </div>
          <div class="disc-student-panel-body" style="display:${isOpen ? 'block' : 'none'};">
            ${cats.length ? `
            <table class="disc-fee-table">
              <thead><tr><th>Type</th><th>Total Amount</th><th>Discount Amt</th><th>Discount %</th></tr></thead>
              <tbody>
              ${cats.map(c => {
                const ex = discExistingFor(id, c);
                if(ex.length){
                  const amt = discExistingAmount(ex);
                  const pend = ex.every(d => d.status === 'Pending');
                  const pct = perCat[c].expected > 0 ? Math.round(amt / perCat[c].expected * 10000) / 100 : 0;
                  return `
                <tr class="disc-row-locked">
                  <td><span class="pill">${CATS[c]}</span></td>
                  <td>${fmtMoney(perCat[c].expected)}</td>
                  <td colspan="2"><b>${fmtMoney(amt)}</b> <span style="color:var(--ink-soft);">(${pct}%)</span> ${pend ? pillTone('warning','Pending approval') : pillTone('success','Discount allowed')}
                    <div style="font-size:0.74rem; color:var(--ink-soft); margin-top:3px;">Already created &mdash; delete it from the Discounts list first if it must change.</div></td>
                </tr>`;
                }
                return `
                <tr>
                  <td><span class="pill">${CATS[c]}</span></td>
                  <td>${fmtMoney(perCat[c].expected)}</td>
                  <td><input type="number" min="0" max="${perCat[c].expected}" class="disc-amt-input" data-student="${id}" data-cat="${c}" data-total="${perCat[c].expected}" value="0" oninput="onDiscAmtInput(this)"></td>
                  <td><input type="number" min="0" max="100" class="disc-pct-input" data-student="${id}" data-cat="${c}" data-total="${perCat[c].expected}" value="0" oninput="onDiscPctInput(this)"></td>
                </tr>`;
              }).join('')}
              </tbody>
            </table>
            ` : `<div style="font-size:0.82rem; color:var(--ink-soft); padding:6px 0 2px;">No fee items set up yet for ${s.className} — Section ${s.section}.</div>`}
          </div>
        </div>
      `;
    }).join('');
  }
  function toggleDiscStudentPanel(id){
    if(discExpandedStudents.has(id)) discExpandedStudents.delete(id); else discExpandedStudents.add(id);
    renderDiscStudentFeePanels();
  }
  function onDiscAmtInput(el){
    let val = Number(el.value) || 0;
    const total = Number(el.dataset.total) || 0;
    if(val > total) val = total;
    if(val < 0) val = 0;
    el.value = val;
    const pctInput = document.querySelector(`.disc-pct-input[data-student="${el.dataset.student}"][data-cat="${el.dataset.cat}"]`);
    if(pctInput) pctInput.value = total > 0 ? (Math.round((val/total)*10000)/100) : 0;
  }
  function onDiscPctInput(el){
    let pct = Number(el.value) || 0;
    if(pct > 100) pct = 100;
    if(pct < 0) pct = 0;
    el.value = pct;
    const total = Number(el.dataset.total) || 0;
    const amtInput = document.querySelector(`.disc-amt-input[data-student="${el.dataset.student}"][data-cat="${el.dataset.cat}"]`);
    if(amtInput) amtInput.value = Math.round(total * pct / 100);
  }

  async function submitDiscCreate(){
    if(discSelectedStudents.length === 0){ showToast('Select at least one student.'); return; }
    const isAdminSelfApprove = currentUser.role === 'Admin';
    let approver = null;
    if(!isAdminSelfApprove){
      const approverSel = document.getElementById('discCreateApprover');
      if(!approverSel.value){ showToast('Select an approver.'); return; }
      approver = discApproverCandidates().find(u => u.id === approverSel.value);
      if(!approver){ showToast('Select an approver.'); return; }
    }
    const type = document.getElementById('discCreateType').value;
    let note = document.getElementById('discCreateNote').value.trim();
    if(type === 'General Discount' && !note){ showToast('Remark is mandatory for General Discount.'); return; }
    if(type === 'Employee Discount'){
      const emp = discEmployeeLabel();
      if(!emp){ showToast('Select the employee this discount is for.'); return; }
      note = 'Employee: ' + emp + (note ? ' — ' + note : '');
    }

    const perStudentAmounts = Array.from(document.querySelectorAll('.disc-amt-input'))
      .map(inp => ({ studentId: inp.dataset.student, cat: inp.dataset.cat, value: Number(inp.value) || 0 }))
      .filter(x => x.value > 0);
    if(perStudentAmounts.length === 0){ showToast('Enter a discount amount for at least one fee type.'); return; }

    // One discount per fee head per student. Re-read the saved list first so a
    // discount another user created a moment ago is also caught.
    try{ const fresh = await storageGet(STUDENT_DISCOUNTS_KEY, null); if(Array.isArray(fresh)) studentDiscounts = fresh; }catch(e){}
    const dupes = perStudentAmounts.filter(x => discExistingFor(x.studentId, x.cat).length);
    if(dupes.length){
      const names = dupes.map(x => { const st = students.find(y => y.id === x.studentId); return (st ? st.lastName + ' ' + st.firstName : 'Student') + ' – ' + (CATS[x.cat] || x.cat); });
      showToast('Discount already exists for: ' + names.slice(0,3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) + ' more' : '') + '. Not created again.');
      renderDiscStudentFeePanels();
      return;
    }

    // Admin-recorded discounts are approved immediately — Admin is trusted to
    // self-approve rather than needing a Principal's sign-off. Anyone else
    // still needs the selected approver (Admin or Principal) to sign off.
    const status = isAdminSelfApprove ? 'Approved' : 'Pending';
    const batchId = 'batch_' + Date.now();

    const _ccAdded = [];
    perStudentAmounts.forEach(entry => {
      const _rec = {
        id: 'sdisc_' + Date.now() + '_' + entry.studentId + '_' + entry.cat,
        batchId, studentId: entry.studentId, type, appliesTo: entry.cat, mode: 'amount', value: entry.value,
        note, status,
        requestedBy: currentUser.name, requestedRole: currentUser.role, requestedByUserId: currentUser.id,
        requestedDate: new Date().toISOString().slice(0,10),
        approverId: isAdminSelfApprove ? currentUser.id : approver.id,
        approverName: isAdminSelfApprove ? currentUser.name : approver.name,
        ...(status==='Approved' ? { approvedBy: currentUser.name, approvedDate: new Date().toISOString().slice(0,10) } : {}),
      };
      studentDiscounts.push(_rec); _ccAdded.push(_rec);
    });
    const studentsAffected = new Set(perStudentAmounts.map(x => x.studentId)).size;
    const _saved = await saveKeySafely(STUDENT_DISCOUNTS_KEY, studentDiscounts, 'The discount');
    if(!_saved){
      studentDiscounts = studentDiscounts.filter(d => !_ccAdded.includes(d));
      showToast('Discount was NOT saved. Nothing was changed — please try again.');
      renderDiscStudentFeePanels();
      return;
    }
    renderDashboard();
    showToast(status === 'Approved'
      ? `Discount approved and applied to ${studentsAffected} student(s).`
      : `Discount request submitted for approval (${studentsAffected} student(s)).`);
    backToDiscList();
  }

  async function approveDiscountGroup(batchId, studentId){
    const rows = studentDiscounts.filter(d => (d.batchId||d.id)===batchId && d.studentId===studentId);
    rows.forEach(d => {
      d.status = 'Approved'; d.approvedBy = currentUser.name; d.approvedDate = new Date().toISOString().slice(0,10);
    });
    await storageSet(STUDENT_DISCOUNTS_KEY, studentDiscounts);
    renderDiscListView(document.getElementById('feeBody'));
    renderDashboard();
    showToast('Discount approved.', 'burst');
    const s = students.find(x => x.id === studentId);
    const name = s ? `${s.lastName} ${s.firstName}` : studentId;
    notifyRequesterOfDecision(rows[0] && rows[0].requestedByUserId, 'Fee discount approved', `${currentUser.name} approved the fee discount you requested for ${name}.`, 'approval-decision');
  }
  async function rejectDiscountGroup(batchId, studentId){
    const rows = studentDiscounts.filter(d => (d.batchId||d.id)===batchId && d.studentId===studentId);
    rows.forEach(d => {
      d.status = 'Rejected'; d.approvedBy = currentUser.name; d.approvedDate = new Date().toISOString().slice(0,10);
    });
    await storageSet(STUDENT_DISCOUNTS_KEY, studentDiscounts);
    renderDiscListView(document.getElementById('feeBody'));
    renderDashboard();
    showToast('Discount rejected.', 'burst');
    const s = students.find(x => x.id === studentId);
    const name = s ? `${s.lastName} ${s.firstName}` : studentId;
    notifyRequesterOfDecision(rows[0] && rows[0].requestedByUserId, 'Fee discount rejected', `${currentUser.name} rejected the fee discount you requested for ${name}.`, 'approval-decision');
  }
  async function deleteDiscountGroup(batchId, studentId){
    if(!await showConfirmDialog('Remove this discount record?')) return;
    studentDiscounts = studentDiscounts.filter(d => !((d.batchId||d.id)===batchId && d.studentId===studentId));
    await storageSet(STUDENT_DISCOUNTS_KEY, studentDiscounts);
    renderDiscListView(document.getElementById('feeBody'));
    renderDashboard();
  }

  async function addDiscountType(){
    const name = document.getElementById('newDiscName').value.trim();
    const amount = Number(document.getElementById('newDiscAmount').value) || 0;
    if(!name) return;
    discountTypes.push({ id:'disc_'+Date.now(), name, amount });
    await storageSet(DISCOUNT_TYPES_KEY, discountTypes);
    renderDiscountsTab(document.getElementById('feeBody'));
    showToast('Discount type added.', 'burst');
  }
  async function removeDiscountType(idx){
    discountTypes.splice(idx,1);
    await storageSet(DISCOUNT_TYPES_KEY, discountTypes);
    renderDiscountsTab(document.getElementById('feeBody'));
  }

  /* --- Extra Fees (catalog + per-student assignment) --- */
  async function addExtraFeeDef(){
    const name = document.getElementById('newExtraName').value.trim();
    const amount = Number(document.getElementById('newExtraAmount').value) || 0;
    if(!name) return;
    extraFeeDefs.push({ id:'ef_'+Date.now(), name, amount });
    await storageSet(EXTRA_FEE_DEFS_KEY, extraFeeDefs);
    renderExtraFeesTab(document.getElementById('feeBody'));
    showToast('Extra fee defined.', 'burst');
  }
  async function removeExtraFeeDef(idx){
    extraFeeDefs.splice(idx,1);
    await storageSet(EXTRA_FEE_DEFS_KEY, extraFeeDefs);
    renderExtraFeesTab(document.getElementById('feeBody'));
  }

  function openExtraFeeAssignModal(studentId){
    document.getElementById('efStudentId').value = studentId;
    document.getElementById('efName').value = '';
    document.getElementById('efAmount').value = '';
    const sel = document.getElementById('efDefSelect');
    sel.innerHTML = '<option value="">Custom...</option>' + extraFeeDefs.map(e => `<option value="${e.id}">${e.name} — ${fmtMoney(e.amount)}</option>`).join('');
    document.getElementById('extraFeeModalOverlay').classList.add('open');
  }
  function closeExtraFeeAssignModal(){
    document.getElementById('extraFeeModalOverlay').classList.remove('open');
  }
  function onExtraFeeDefChange(){
    const id = document.getElementById('efDefSelect').value;
    const def = extraFeeDefs.find(e => e.id === id);
    if(def){
      document.getElementById('efName').value = def.name;
      document.getElementById('efAmount').value = def.amount;
    }
  }
  async function saveExtraFeeAssignment(e){
    e.preventDefault();
    const studentId = document.getElementById('efStudentId').value;
    const name = document.getElementById('efName').value.trim();
    const amount = Number(document.getElementById('efAmount').value) || 0;
    if(!name || !studentId) return false;
    studentExtraFees.push({ id:'sef_'+Date.now(), studentId, name, amount, paid:false, date:new Date().toISOString().slice(0,10) });
    await storageSet(STUDENT_EXTRA_FEES_KEY, studentExtraFees);
    closeExtraFeeAssignModal();
    renderFeeBody();
    showToast('Extra fee assigned.', 'burst');
    return false;
  }
  async function addAdmissionFeeForStudent(studentId){
    const s = students.find(x => x.id === studentId);
    if(!s) return;
    const amount = Number(classStruct(s.className).admission) || 0;
    if(amount <= 0){
      showToast(`No Admission Fee is configured for ${s.className} yet — set one in Fee Structure first.`);
      return;
    }
    const existing = studentExtraFees.find(e => e.studentId === studentId && e.name === 'Admission Fee');
    if(existing){
      const proceed = await showConfirmDialog(`${s.lastName} ${s.firstName} already has an Admission Fee of ${fmtMoney(existing.amount)} (${existing.paid?'Paid':'Unpaid'}) on file. Add another one anyway?`);
      if(!proceed) return;
    }
    studentExtraFees.push({
      id: 'sef_' + Date.now(), studentId, name: 'Admission Fee',
      amount, paid: false, date: new Date().toISOString().slice(0,10),
    });
    await storageSet(STUDENT_EXTRA_FEES_KEY, studentExtraFees);
    renderDashboard();
    renderFeeBody();
    showToast(`Admission Fee of ${fmtMoney(amount)} added for ${s.lastName} ${s.firstName}.`);
  }

  async function markExtraFeePaid(id){
    const item = studentExtraFees.find(e => e.id === id);
    if(item) item.paid = true;
    await storageSet(STUDENT_EXTRA_FEES_KEY, studentExtraFees);
    renderFeeBody();
    showToast('Marked as paid.', 'burst');
  }
  async function printReceiptForExtraFee(feeId){
    await ensureDataLoaded('payments', loadPaymentsData);
    const fee = studentExtraFees.find(x => x.id === feeId);
    if(!fee) return;
    const realPayment = payments.find(p => p.category === 'extra' && p.extraFeeId === feeId);
    if(realPayment){ printReceipt(realPayment.id); return; }
    // Fallback for fees paid before receipt-linking existed — build a receipt directly, without touching stored data.
    const student = students.find(s => s.id === fee.studentId);
    if(!student) return;
    printReceipt({
      id: 'synthetic_' + fee.id,
      receiptNo: previewReceiptNo(),
      studentId: fee.studentId, studentName: student.name,
      category: 'extra', extraFeeName: fee.name,
      mode: 'Cash', amount: Number(fee.paidAmount) || Number(fee.amount) || 0, discount: 0,
      instalment: '', date: fee.date || new Date().toISOString().slice(0,10), note: '',
    });
  }
  async function removeExtraFee(id){
    if(!canSub('managefee_collection','managefee','delete')){ showToast("You don't have permission to remove an assigned fee."); return; }
    const fee = studentExtraFees.find(e => e.id === id);
    if(!fee) return;
    // Removing the assignment outright would silently orphan any payment(s)
    // already recorded against it (payments[] rows with extraFeeId===id
    // would keep counting as collected with nothing left to attach a receipt
    // to). Block it here instead of deleting data underneath a payment.
    if((Number(fee.paidAmount)||0) > 0){
      showToast(`Can't remove — ${fmtMoney(fee.paidAmount)} is already paid against "${fee.name}". Void or Refund that payment first (Payment History below), then remove the assignment.`);
      return;
    }
    if(!await showConfirmDialog('Remove this extra fee?')) return;
    studentExtraFees = studentExtraFees.filter(e => e.id !== id);
    await storageSet(STUDENT_EXTRA_FEES_KEY, studentExtraFees);
    renderFeeBody();
  }

  /* --- Late Fees --- */
  async function saveLateFeeSettings(){
    lateFeeSettings = {
      dueDate: document.getElementById('lfDueDate').value,
      graceDays: Number(document.getElementById('lfGrace').value) || 0,
      amount: Number(document.getElementById('lfAmount').value) || 0,
    };
    await storageSet(LATE_FEE_SETTINGS_KEY, lateFeeSettings);
    showToast('Late fee rule saved.', 'burst');
  }
  async function saveReceiptSettings(){
    const dk = document.getElementById('rsDesk'), rc = document.getElementById('rsRcpt');
    receiptSettings = Object.assign({}, receiptSettings || {}, { startNumber: Number(document.getElementById('rsStart').value) || 1 });
    if(dk) receiptSettings.deskStyle = dk.value;
    if(rc) receiptSettings.receiptStyle = rc.value;
    await storageSet(RECEIPT_SETTINGS_KEY, receiptSettings);
    showToast('Receipt settings saved.', 'burst');
  }

  /* --- Fee Defaulters --- */
  function computeDefaulters(){
    // Built on computePendingFeeRows() so it sees exactly what the student ledger and the
    // Collect screen see: all four fee heads PLUS extra fees, carried-forward dues and late fees
    // (these used to be missing, so a student owing only old dues never appeared here).
    const list = [];
    const today = localISODate();
    students.filter(s => isActive(s)).forEach(s => {
      const { pendingRows, totalPendingOutstanding } = computePendingFeeRows(s);
      if(!(totalPendingOutstanding > 0)) return;
      const bal = c => pendingRows.filter(r => r.type === 'category' && r.key === c).reduce((a, r) => a + r.outstanding, 0);
      let dueTillToday = 0, nextDue = '';
      pendingRows.forEach(r => {
        let d = '';
        if(r.type === 'category'){ dueTillToday += r.dueTillToday || 0; d = r.dueDate; }
        else { dueTillToday += r.outstanding; d = r.dueDate; }   // an extra fee is payable as soon as it is raised
        if(isValidISODate(d) && (!nextDue || d < nextDue)) nextDue = d;
      });
      list.push({
        student: s, tuitionBal: bal('fee'), busBal: bal('bus'), stockBal: bal('stock'), hostelBal: bal('hostel'),
        otherBal: pendingRows.filter(r => r.type === 'extra').reduce((a, r) => a + r.outstanding, 0),
        total: totalPendingOutstanding, nextDue, dueTillToday, overdue: dueTillToday > 0,
        parentPhone: s.fatherPhone || s.motherPhone || s.guardianPhone || '',
      });
    });
    return list;
  }

  function defaultersReportRows(){
    const list = (typeof ftDefaultersFiltered === 'function') ? ftDefaultersFiltered() : computeDefaulters();
    return list.map(d => ({
      'Student': d.student.firstName+' '+d.student.lastName, 'Admission No': d.student.admissionNo || '', 'Class': d.student.className+' - '+d.student.section,
      'Parent Phone': d.parentPhone || '', 'Next Due Date': d.nextDue || '', 'Due Till Today': d.dueTillToday,
      'Tuition Due': d.tuitionBal, 'Bus Due': d.busBal, 'Stock Due': d.stockBal, 'Hostel Due': d.hostelBal, 'Other Dues (extra / old / late)': d.otherBal, 'Total Outstanding': d.total,
      'Status': d.overdue ? 'Overdue' : 'Not yet due',
    }));
  }
  function downloadDefaultersExcel(){ exportRowsToExcel('fee_defaulters.xlsx', 'Fee Defaulters', defaultersReportRows()); }
  function downloadDefaultersPDF(){ exportRowsToPDF('Fee Defaulters', '', defaultersReportRows()); }


  /* --- Notify Parents (WhatsApp click-to-chat, real & functional, no backend needed) --- */
  let notifyList = [];
  function feeAlertItem(d){
    return { studentId: d.student.id, amount: d.total, overdueAmount: d.dueTillToday || 0, nextDue: d.nextDue || '' };
  }
  function openNotifyModal(scope, singleId){
    let list = computeDefaulters().filter(d => d.overdue || scope === 'single');
    if(scope === 'filtered'){
      if(defaulterFilters.className) list = list.filter(d => d.student.className===defaulterFilters.className);
      if(defaulterFilters.section) list = list.filter(d => d.student.section===defaulterFilters.section);
    }else if(scope === 'single'){
      list = list.filter(d => d.student.id === singleId);
    }
    notifyList = list;
    const body = document.getElementById('notifyModalBody');
    // ONE push: each family gets an app alert + phone alert with ITS OWN balance. WhatsApp links stay below for the families you also want to message there.
    const top = list.length ? `<div class="profile-card" style="background:rgba(24,143,134,0.07); border-left:4px solid var(--teal); margin-bottom:12px;">
        <p style="font-size:0.86rem; margin:0 0 8px;"><b>${list.length}</b> famil${list.length===1?'y':'ies'} with a balance. One tap sends each of them an <b>app alert and a phone alert</b> showing their own amount due. It also shows as soon as they open the app.</p>
        <button class="btn btn-primary" id="feeAlertAllBtn" onclick="sendFeeAlerts()">🔔 Send app + phone alert to all ${list.length}</button>
        <div id="feeAlertResult" style="margin-top:10px; font-size:0.82rem;"></div>
      </div>` : '';
    body.innerHTML = top + (list.map(d => {
      const msg = encodeURIComponent(`Dear Parent, this is a reminder from ${schoolInfo.name||'the school'} that a fee balance of ${fmtMoney(d.total)} is due for ${d.student.firstName} ${d.student.lastName} (${d.student.className} - Section ${d.student.section}). Kindly clear the dues at your earliest convenience. Thank you.`);
      const phone = (d.parentPhone||'').replace(/\D/g,'');
      const link = phone ? `https://wa.me/91${phone}?text=${msg}` : '';
      return `<div class="list-manage-row">
        <div><div class="lm-name">${d.student.firstName} ${d.student.lastName}</div><div class="lm-meta">${d.parentPhone||'No phone on file'} · Balance ${fmtMoney(d.total)}</div></div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-sm" onclick="sendFeeAlerts('${d.student.id}')">🔔 App alert</button>
          ${link ? `<a href="${link}" target="_blank" class="btn btn-primary btn-sm">Send WhatsApp</a>` : `<span style="font-size:0.78rem; color:var(--ink-soft);">No phone</span>`}
        </div>
      </div>`;
    }).join('') || `<div class="empty-state"><b>No matching defaulters</b></div>`);
    document.getElementById('notifyModalOverlay').classList.add('open');
  }
  async function sendFeeAlerts(onlyId){
    const list = onlyId ? notifyList.filter(d => d.student.id === onlyId) : notifyList;
    if(!list.length) return;
    const box = document.getElementById('feeAlertResult'), btn = document.getElementById('feeAlertAllBtn');
    if(!onlyId && !await showConfirmDialog('Send an app alert and a phone alert to ' + list.length + ' famil' + (list.length===1?'y':'ies') + ', each showing its own balance? A family already reminded today is skipped.')) return;
    if(btn) btn.disabled = true;
    if(box) box.textContent = 'Sending…';
    try{
      const res = await fetch('/api/fee-reminders/send-now', { method:'POST', headers:{'Content-Type':'application/json', ...actorHeaders()}, body: JSON.stringify({ push:true, items: list.map(feeAlertItem) }) });
      const r = await res.json().catch(() => ({}));
      if(!res.ok) throw new Error(r.error || 'The server did not accept it.');
      if(r.held){ if(box) box.innerHTML = '🕒 <b>Waiting for approval.</b> Nothing has gone to the families yet. The Admin or Principal will approve it, and you will be told.'; showToast('Sent for approval. Nothing has gone out yet.'); if(btn) btn.disabled = false; return; }
      const lines = [`✅ <b>${r.alerted}</b> famil${r.alerted===1?'y':'ies'} alerted in the app with their own balance.`];
      if(r.phoneAlerts !== undefined) lines.push(`🔔 <b>${r.phoneAlerts}</b> also got a phone alert${r.noDeviceCount ? ` (${r.noDeviceCount} have not allowed phone alerts yet; they will still see it the moment they open the app)` : ''}.`);
      if(r.whatsapp) lines.push(`💬 ${r.whatsapp} WhatsApp message${r.whatsapp===1?'':'s'} sent.`);
      if(r.alreadyToday) lines.push(`⏭️ ${r.alreadyToday} already reminded today, skipped (so nobody gets two).`);
      if((r.noLogin||[]).length) lines.push(`⚠️ <b>${r.noLogin.length}</b> have no app login yet, so use WhatsApp for: ${r.noLogin.slice(0,8).map(n => String(n).replace(/[<>&]/g,'')).join(', ')}${r.noLogin.length>8?'…':''}`);
      if(r.skipped) lines.push(`${r.skipped} could not be processed.`);
      if(box) box.innerHTML = lines.join('<br>');
      showToast('Fee alerts sent.', 'burst');
    }catch(e){
      if(box) box.innerHTML = '<span style="color:#b3261e;">⚠️ Not sent: ' + String(e.message || e).replace(/[<>&]/g,'') + '. Nothing was lost, press the button again.</span>';
    }
    if(btn) btn.disabled = false;
  }
  function closeNotifyModal(){
    document.getElementById('notifyModalOverlay').classList.remove('open');
  }

  /* --- Manage Fee search-as-you-type --- */
  let feeSearchDebounce = null;
  function onFeeSearchInput(){
    clearTimeout(feeSearchDebounce);
    feeSearchDebounce = setTimeout(() => {
      renderFeeSuggestions(document.getElementById('mfSearch').value.trim());
    }, 150);
  }
  function renderFeeSuggestions(q){
    const box = document.getElementById('feeSearchSuggestions');
    if(!box) return;
    if(q.length < 2){ box.classList.remove('open'); box.innerHTML=''; return; }
    const ql = q.toLowerCase();
    const matches = students.filter(s => (s.firstName||'').toLowerCase().includes(ql) || (s.lastName||'').toLowerCase().includes(ql) || (s.admissionNo||'').toLowerCase().includes(ql)).slice(0,8);
    if(matches.length===0){ box.innerHTML = `<div class="sg-empty">No students match "${q}"</div>`; box.classList.add('open'); return; }
    box.innerHTML = matches.map(s => `<div class="sg-item" onmousedown="selectFeeSuggestion('${s.id}')">
      <div class="sg-avatar">${s.photo?`<img src="${s.photo}">`:initials(s)}</div>
      <div><div class="sg-name">${s.lastName} ${s.firstName}</div><div class="sg-meta">${s.admissionNo} · ${s.className} — Section ${s.section}</div></div>
    </div>`).join('');
    box.classList.add('open');
  }
  function selectFeeSuggestion(id){
    hideFeeSuggestions();
    document.getElementById('mfSearch').value = '';
    feeTab = 'fees';
    switchFeeTab('fees');
    openStudentLedger(id);
  }
  function hideFeeSuggestions(){
    const box = document.getElementById('feeSearchSuggestions');
    if(box) box.classList.remove('open');
  }

  /* ===== ATTENDANCE MODULE ===== */
  