/* ============================================================================
   Finance -> Accounting -> Overview: "Expected money" card.

   Answers one question for the Principal / accountant: "How much money should
   still come to the school, from where, and how late is it?"

   What is counted (money coming IN, nothing else):
     1. Student fee dues of ACTIVE students: Tuition, Bus, Hostel, Stock - split
        into Overdue / Due now / Coming later using the Fee Structure schedule.
     2. Extra fees (admission, fines, late fees), Old Balance (previous dues) and
        Inventory bought on credit - same rules as the Dashboard "Grand Total".
     3. Staff salary advances still to be recovered (Payroll recovers them).

   Shown separately, NOT added to the total:
     - Cheques received but not cleared: already booked as income, but the money
       is not in the bank yet (and a bounce reverses it).
     - Dues of students who have LEFT: not counted as expected until reviewed.
     - Late fees that could be raised but have not been.

   Strong-logic guards:
     - Reconciliation: the student-side total is compared with the Dashboard
       Grand Total. A difference above Rs 1 is shown in red with the amount.
     - Every figure opens the records behind it (student -> fee ledger).
     - Permission: Roles & Permissions -> Accounting -> "Expected money card"
       (view only). Staff advances also need the Staff payroll permission.
     - Read-only: this card never writes anything.
   ========================================================================== */
(function(){
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  let emData = null;          // last computed result (the lists are drawn from it on demand)
  let emOpen = '';            // which breakdown list is open

  function canSee(){
    try{ return !!currentUser && (currentUser.role === 'Admin' || canSub('accounting_expected', 'accounting', 'view')); }catch(e){ return false; }
  }
  function canSeeAdvances(){
    try{ return !!currentUser && (currentUser.role === 'Admin' || currentUser.role === 'Principal' || canSub('staff_payroll', 'staff', 'view')); }catch(e){ return false; }
  }
  const m = n => fmtMoney(n);
  const esc = s => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s == null ? '' : s));
  const nameOf = s => s ? ((s.firstName || '') + ' ' + (s.lastName || '')).trim() : 'Student';

  /* ---------- the calculation (pure: reads data, writes nothing) ---------- */
  function compute(){
    const today = localISODate();
    const act = students.filter(s => isActive(s));
    const actIds = new Set(act.map(s => s.id));
    const stuById = {}; students.forEach(s => { stuById[s.id] = s; });
    const heads = {};   // key -> { label, overdue, due, later, list: [] }
    const head = (key, label) => (heads[key] = heads[key] || { key, label, overdue: 0, due: 0, later: 0, list: [] });
    const add = (h, s, od, du, lt, note) => {
      const tot = r2(od + du + lt); if(tot <= 0.004) return;
      h.overdue = r2(h.overdue + od); h.due = r2(h.due + du); h.later = r2(h.later + lt);
      h.list.push({ studentId: s ? s.id : '', who: s ? nameOf(s) : (note || 'Buyer'), cls: s ? (s.className + (s.section ? '-' + s.section : '')) : '', overdue: r2(od), due: r2(du), later: r2(lt), total: tot, note: note || '' });
    };

    // 1. class-fee heads, with the schedule split
    let lateCouldRaise = 0, lateCount = 0;
    Object.keys(CATS).forEach(c => head(c, CATS[c]));
    act.forEach(s => {
      let res; try{ res = computePendingFeeRows(s); }catch(e){ return; }
      res.allRows.forEach(r => {
        if(r.type !== 'category' || !(r.outstanding > 0.004)) return;
        const od = Math.min(r.overdueAmount || 0, r.outstanding);
        const du = Math.max(Math.min((r.dueTillToday || 0) - od, r.outstanding - od), 0);
        const lt = Math.max(r.outstanding - od - du, 0);
        add(head(r.key, r.label), s, od, du, lt, od > 0 ? 'Overdue since ' + ((r.installments || []).find(i => i.status === 'overdue') || {}).due : '');
        if(r.lateFee > 0){ lateCouldRaise += r.lateFee; lateCount++; }
      });
    });

    // 2. extra fees / old balance / inventory (same rules as Dashboard -> Grand Total)
    const sefFromSales = new Set(inventorySales.filter(x => x.sefId).map(x => x.sefId));
    const carry = new Set(Object.values(CARRYFORWARD_LABELS));
    const obPat = /old\s*balance|previous\s*year|previous\s*dues|carried\s*forward/i;
    const isOB = e => carry.has(e.name) || obPat.test(e.name || '') || e.kind === 'opening';
    const paidOf = e => { const a = Number(e.amount) || 0; const p = e.paidAmount != null ? Number(e.paidAmount) || 0 : (e.paid ? a : 0); return Math.min(p, a); };
    const hx = head('extra', 'Extra fees (admission, fines, late fees)');
    const ho = head('oldbal', 'Old balance (previous dues)');
    const hi = head('inventory', 'Inventory bought on credit');
    const leftExtra = [];
    studentExtraFees.forEach(e => {
      const out = r2((Number(e.amount) || 0) - paidOf(e));
      if(out <= 0.004) return;
      const s = stuById[e.studentId];
      if(!actIds.has(e.studentId)){ leftExtra.push({ s, out, name: e.name }); return; }
      if(sefFromSales.has(e.id)) add(hi, s, 0, out, 0, e.name);
      else if(isOB(e)) add(ho, s, out, 0, 0, e.name);   // earlier years: already late by nature
      else add(hx, s, 0, out, 0, e.name);
    });
    // Inventory sold to non-students (staff, outsiders) on credit. Returns are netted exactly as the Dashboard does.
    const retRefund = inventoryReturns.reduce((t, r) => t + (Number(r.refundAmount) || 0), 0);
    const retCash = inventoryReturns.reduce((t, r) => t + (Number(r.cashRefunded) || 0), 0);
    const invOther = inventorySales.filter(x => !x.sefId);
    invOther.forEach(x => {
      const out = r2((Number(x.totalAmount) || 0) - (Number(x.paidAmount) || 0));
      if(out > 0.004){ hi.list.push({ studentId: '', who: x.buyerName || 'Walk-in buyer', cls: x.buyerType || '', overdue: 0, due: out, later: 0, total: out, note: (x.itemName || '') + (x.date ? ' · ' + x.date : '') }); }
    });
    // Net of returns, same as the Dashboard's Inventory line: expected - collected.
    const invStudentRows = studentExtraFees.filter(e => actIds.has(e.studentId) && sefFromSales.has(e.id));
    const invExp = invStudentRows.reduce((t, e) => t + (Number(e.amount) || 0), 0) + invOther.reduce((t, x) => t + (Number(x.totalAmount) || 0), 0) - retRefund;
    const invCol = invStudentRows.reduce((t, e) => t + paidOf(e), 0) + invOther.reduce((t, x) => t + (Number(x.paidAmount) || 0), 0) - retCash;
    const invDash = r2(Math.max(invExp - invCol, 0));
    hi.due = invDash;                                  // headline uses the Dashboard's net-of-returns figure

    // 3. staff advances to recover
    const adv = { total: 0, thisMonth: 0, list: [] };
    if(canSeeAdvances()){
      const payMonth = (typeof advPayMonthOf === 'function') ? advPayMonthOf(today) : today.slice(0, 7);
      (typeof staffList !== 'undefined' ? staffList : []).forEach(st => {
        (typeof advActiveList === 'function' ? advActiveList(st) : []).forEach(a => {
          const bal = advOutstanding(a, st.id); if(bal <= 0.004) return;
          const started = !a.startMonth || String(payMonth) >= String(a.startMonth);
          const sched = !started ? 0 : (Number(a.instalment) > 0 ? Math.min(Number(a.instalment), bal) : bal);
          adv.total = r2(adv.total + bal); adv.thisMonth = r2(adv.thisMonth + sched);
          adv.list.push({ who: nameOf(st), note: (a.reason || 'Salary advance') + ' · given ' + (a.date || ''), balance: bal, inst: a.instalment > 0 ? a.instalment : 0, from: a.startMonth || '', thisMonth: sched });
        });
      });
      adv.list.sort((a, b) => b.balance - a.balance);
    }

    // Cheques received but not yet cleared (already booked as income)
    const chq = { total: 0, later: 0, list: [] };
    payments.filter(p => p.mode === 'Cheque' && p.chequeNo && !p.voided).forEach(p => {
      const st = p.chequeStatus || 'received';
      if(st !== 'received' && st !== 'deposited') return;
      const a = Number(p.amount) || 0;
      chq.total = r2(chq.total + a);
      const dated = p.chequeDate && p.chequeDate > today;
      if(dated) chq.later = r2(chq.later + a);
      chq.list.push({ studentId: p.studentId, who: p.studentName || nameOf(stuById[p.studentId]), cls: '', total: a, note: 'Cheque ' + p.chequeNo + (p.chequeBank ? ' · ' + p.chequeBank : '') + (p.chequeDate ? ' · dated ' + p.chequeDate : '') + ' · ' + st + (dated ? ' (post-dated)' : ''), receipt: p.receiptNo || '' });
    });

    // Dues of students who have left (not in the total)
    const left = { total: 0, list: [] };
    students.filter(s => !isActive(s)).forEach(s => {
      let t = 0; try{ t = computeStudentFinance(s).totals.receivable; }catch(e){}
      // computeStudentFinance already includes extras of that student
      if(t > 0.004){ left.total = r2(left.total + t); left.list.push({ studentId: s.id, who: nameOf(s), cls: s.className || '', total: r2(t), note: String(s.status || 'Left') }); }
    });

    const order = ['fee', 'bus', 'hostel', 'stock', 'extra', 'oldbal', 'inventory'];
    const rows = order.map(k => heads[k]).filter(Boolean);
    Object.keys(heads).forEach(k => { if(order.indexOf(k) < 0) rows.push(heads[k]); });
    rows.forEach(h => { h.list.sort((a, b) => b.total - a.total); h.total = r2(h.overdue + h.due + h.later); });
    for(let i = rows.length - 1; i >= 0; i--){ if(rows[i].key !== 'fee' && !(rows[i].total > 0.004)) rows.splice(i, 1); }   // hide heads with nothing due
    const fees = rows.reduce((a, h) => ({ overdue: r2(a.overdue + h.overdue), due: r2(a.due + h.due), later: r2(a.later + h.later), total: r2(a.total + h.total) }), { overdue: 0, due: 0, later: 0, total: 0 });

    // Why the Dashboard Grand Total can differ. It adds up the whole school's payments against the whole school's fees, so
    //  (a) payments of students who are no longer Active still reduce what active students owe, and
    //  (b) one student's overpayment cancels another student's due.
    // The student-wise figure here does not do either, so it is the one to chase.
    const headKeys = Object.keys(CATS);
    const leftPaid = {}, over = [];
    payments.forEach(p => {
      if(p.voided || actIds.has(p.studentId) || headKeys.indexOf(p.category) < 0) return;
      const v = payNet(p) + (p.category === 'stock' ? 0 : (Number(p.discount) || 0)); if(v <= 0) return;
      const s = stuById[p.studentId]; const k = s ? nameOf(s) + ' (' + (s.status || 'left') + ')' : 'Unknown student';
      leftPaid[k] = r2((leftPaid[k] || 0) + v);
    });
    act.forEach(s => {
      let f; try{ f = computeStudentFinance(s); }catch(e){ return; }
      headKeys.forEach(c => {
        const pc = f.perCat[c]; const ov = r2(pc.collected + pc.discount - pc.expected);
        if(ov > 0.5) over.push({ studentId: s.id, who: nameOf(s), cls: s.className || '', head: CATS[c], total: ov, note: 'Paid ' + m(pc.collected) + ' against ' + m(pc.expected) + ' fee' });
      });
    });
    const leftPaidList = Object.keys(leftPaid).map(k => ({ who: k, total: leftPaid[k] })).sort((a, b) => b.total - a.total);
    const leftPaidTotal = r2(leftPaidList.reduce((t, x) => t + x.total, 0));
    const overTotal = r2(over.reduce((t, x) => t + x.total, 0));
    over.sort((a, b) => b.total - a.total);

    // Reconciliation against the Dashboard Grand Total (same money, calculated independently)
    let dash = null, diff = 0;
    try{ dash = r2(grandTotals().pending); diff = r2(fees.total - dash); }catch(e){}
    const residual = r2(diff - leftPaidTotal - overTotal);
    return { rows, fees, adv, chq, left, over, overTotal, leftPaidList, leftPaidTotal, residual,  late: { amount: r2(lateCouldRaise), count: lateCount }, grand: r2(fees.total + adv.total), collectNow: r2(fees.overdue + fees.due), dash, diff, at: new Date() };
  }

  /* ---------- drawing ---------- */
  function css(){
    if(document.getElementById('acxEmCss')) return;
    const st = document.createElement('style'); st.id = 'acxEmCss';
    st.textContent = `
      .acx-em{padding:18px;margin-bottom:14px;border-top:4px solid var(--teal)}
      .acx-em-head{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;margin-bottom:12px}
      .acx-em-head h4{margin:0 0 2px;font-size:1.05rem;color:var(--navy)}
      .acx-em-big{font-size:2rem;font-weight:800;line-height:1.1}
      .acx-em-sub{font-size:.82rem;color:var(--ink-soft)}
      .acx-em-chips{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px}
      .acx-em-chip{border:1px solid var(--border,#e6e2d6);border-radius:10px;padding:8px 12px;min-width:140px}
      .acx-em-chip span{display:block;font-size:.74rem;color:var(--ink-soft)}
      .acx-em-chip b{font-size:1.05rem}
      .acx-em-chip.bad b{color:var(--magenta)} .acx-em-chip.ok b{color:var(--success,#0f6a63)}
      .acx-em table{width:100%;border-collapse:collapse;font-size:.86rem}
      .acx-em th,.acx-em td{padding:7px 8px;text-align:right;border-bottom:1px solid var(--border,#e6e2d6)}
      .acx-em th:first-child,.acx-em td:first-child{text-align:left}
      .acx-em tr.acx-em-tot td{font-weight:800;background:rgba(0,0,0,.04)}
      .acx-em .acx-em-link{background:none;border:0;padding:0;color:var(--teal);cursor:pointer;font-weight:700;font:inherit;text-decoration:underline}
      .acx-em .acx-em-warn{background:rgba(190,40,90,.08);border:1px solid var(--magenta);border-radius:10px;padding:10px 12px;margin:10px 0;font-size:.84rem}
      .acx-em .acx-em-okline{font-size:.8rem;color:var(--success,#0f6a63);margin:8px 0}
      .acx-em-side{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;margin-top:14px}
      .acx-em-side div{border:1px dashed var(--border,#d6d2c4);border-radius:10px;padding:10px 12px;font-size:.82rem}
      .acx-em-side b{display:block;font-size:1rem}
      .acx-em-list{margin-top:12px;max-height:340px;overflow:auto;border:1px solid var(--border,#e6e2d6);border-radius:10px}
      .acx-em-list table td,.acx-em-list table th{white-space:nowrap}
      .acx-em-list table td.acx-em-note{white-space:normal;text-align:left;color:var(--ink-soft)}
      @media (max-width:700px){.acx-em-big{font-size:1.6rem}.acx-em .table-wrap{overflow-x:auto}}`;
    document.head.appendChild(st);
  }

  function listHtml(key){
    if(!emData) return '';
    const cap = 300;
    let title = '', head = '', body = '', n = 0;
    const stuLink = (id, label) => id ? `<button type="button" class="acx-em-link" onclick="acxEmOpenStudent('${esc(id)}')">${esc(label)}</button>` : esc(label);
    if(key === 'adv'){
      title = 'Staff advances still to recover'; n = emData.adv.list.length;
      head = '<tr><th>Staff</th><th>Advance</th><th>Instalment</th><th>In this month\'s salary</th><th>Still owed</th></tr>';
      body = emData.adv.list.slice(0, cap).map(a => `<tr><td>${esc(a.who)}</td><td class="acx-em-note">${esc(a.note)}</td><td>${a.inst ? m(a.inst) + (a.from ? ' from ' + esc(a.from) : '') : 'All at once'}</td><td>${m(a.thisMonth)}</td><td><b>${m(a.balance)}</b></td></tr>`).join('');
    }else if(key === 'chq'){
      title = 'Cheques not yet cleared'; n = emData.chq.list.length;
      head = '<tr><th>Student</th><th>Cheque</th><th>Receipt</th><th>Amount</th></tr>';
      body = emData.chq.list.slice(0, cap).map(c => `<tr><td>${stuLink(c.studentId, c.who)}</td><td class="acx-em-note">${esc(c.note)}</td><td>${esc(c.receipt)}</td><td><b>${m(c.total)}</b></td></tr>`).join('');
    }else if(key === 'over'){
      title = 'Students who paid more than their fee'; n = emData.over.length;
      head = '<tr><th>Student</th><th>Class</th><th>Fee head</th><th>Paid</th><th>Extra paid</th></tr>';
      body = emData.over.slice(0, cap).map(c => `<tr><td>${stuLink(c.studentId, c.who)}</td><td>${esc(c.cls)}</td><td>${esc(c.head)}</td><td class="acx-em-note">${esc(c.note)}</td><td><b>${m(c.total)}</b></td></tr>`).join('');
    }else if(key === 'leftpaid'){
      title = 'Payments by students who are no longer Active'; n = emData.leftPaidList.length;
      head = '<tr><th>Student</th><th>Paid (fee heads)</th></tr>';
      body = emData.leftPaidList.slice(0, cap).map(c => `<tr><td>${esc(c.who)}</td><td><b>${m(c.total)}</b></td></tr>`).join('');
    }else if(key === 'left'){
      title = 'Dues of students who have left'; n = emData.left.list.length;
      head = '<tr><th>Student</th><th>Class</th><th>Status</th><th>Due</th></tr>';
      body = emData.left.list.slice(0, cap).map(c => `<tr><td>${stuLink(c.studentId, c.who)}</td><td>${esc(c.cls)}</td><td>${esc(c.note)}</td><td><b>${m(c.total)}</b></td></tr>`).join('');
    }else{
      const h = emData.rows.find(x => x.key === key); if(!h) return '';
      title = h.label; n = h.list.length;
      head = '<tr><th>Student</th><th>Class</th><th>Overdue</th><th>Due now</th><th>Later</th><th>Total</th></tr>';
      body = h.list.slice(0, cap).map(c => `<tr><td>${stuLink(c.studentId, c.who)}${c.note ? `<div class="acx-em-sub">${esc(c.note)}</div>` : ''}</td><td>${esc(c.cls)}</td><td>${c.overdue ? m(c.overdue) : '—'}</td><td>${c.due ? m(c.due) : '—'}</td><td>${c.later ? m(c.later) : '—'}</td><td><b>${m(c.total)}</b></td></tr>`).join('');
    }
    if(!n) return `<div class="acx-em-list" style="padding:12px;">Nothing here.</div>`;
    return `<div class="acx-em-list"><div style="padding:8px 10px;font-weight:700;">${esc(title)} <span class="acx-em-sub">· ${n} record${n === 1 ? '' : 's'}${n > cap ? ' (first ' + cap + ' shown)' : ''}</span></div><div class="table-wrap" style="box-shadow:none;"><table><thead>${head}</thead><tbody>${body}</tbody></table></div></div>`;
  }

  function cardHtml(d){
    const lnk = (key, text) => `<button type="button" class="acx-em-link" onclick="acxEmToggle('${key}')">${text}</button>`;
    const showAdv = canSeeAdvances();
    const recon = d.dash == null ? '' : (Math.abs(d.diff) <= 1
      ? `<div class="acx-em-okline">✓ Student dues match the Dashboard Grand Total (${m(d.dash)}).</div>`
      : `<div class="acx-em-warn"><b>Check needed:</b> student-wise dues are ${m(d.fees.total)}; the Dashboard Grand Total shows ${m(d.dash)}. The ${m(Math.abs(d.diff))} difference ${Math.abs(d.residual) <= 1 ? 'is fully explained' : 'is partly explained'}:
          <ul style="margin:6px 0 0 18px;padding:0;">
            ${d.leftPaidTotal > 0 ? `<li><b>${m(d.leftPaidTotal)}</b> was paid by students who are no longer Active. The Dashboard subtracts it from active students' dues. ${lnk('leftpaid', 'See who')}</li>` : ''}
            ${d.overTotal > 0 ? `<li><b>${m(d.overTotal)}</b> was paid above the fee by active students. The Dashboard lets it cancel other students' dues. ${lnk('over', 'See who')}</li>` : ''}
            ${Math.abs(d.residual) > 1 ? `<li><b>${m(Math.abs(d.residual))}</b> is not explained yet - compare with the student ledgers.</li>` : ''}
          </ul>
          <div style="margin-top:6px;">The student-wise figure is the one to collect against. Settle the above (refund, move the payment, or fix the fee) and the two will agree.</div></div>`);
    const rowsHtml = d.rows.map(h => `<tr><td>${lnk(h.key, esc(h.label))}</td><td>${h.overdue ? `<span class="acx-out">${m(h.overdue)}</span>` : '—'}</td><td>${h.due ? m(h.due) : '—'}</td><td>${h.later ? m(h.later) : '—'}</td><td><b>${m(h.total)}</b></td></tr>`).join('');
    return `<section class="sf-card acx-em" id="acxExpectedCard">
      <div class="acx-em-head">
        <div><h4>Expected money</h4><div class="acx-em-sub">Money that should still come to the school. Click any line to see the records behind it.</div></div>
        <div style="text-align:right"><div class="acx-em-sub">Total expected</div><div class="acx-em-big">${m(d.grand)}</div></div>
      </div>
      <div class="acx-em-chips">
        <div class="acx-em-chip ${d.fees.overdue > 0 ? 'bad' : 'ok'}"><span>Overdue fees</span><b>${m(d.fees.overdue)}</b></div>
        <div class="acx-em-chip"><span>Due now</span><b>${m(d.fees.due)}</b></div>
        <div class="acx-em-chip"><span>Coming later</span><b>${m(d.fees.later)}</b></div>
        ${showAdv ? `<div class="acx-em-chip"><span>Staff advances to recover</span><b>${m(d.adv.total)}</b></div>` : ''}
        <div class="acx-em-chip ok"><span>Collectable now (overdue + due)</span><b>${m(d.collectNow)}</b></div>
      </div>
      <div class="table-wrap" style="box-shadow:none;"><table>
        <thead><tr><th>Where from</th><th>Overdue</th><th>Due now</th><th>Coming later</th><th>Total</th></tr></thead>
        <tbody>${rowsHtml}
          <tr class="acx-em-tot"><td>Student dues</td><td>${m(d.fees.overdue)}</td><td>${m(d.fees.due)}</td><td>${m(d.fees.later)}</td><td>${m(d.fees.total)}</td></tr>
          ${showAdv ? `<tr><td>${lnk('adv', 'Staff advances to recover')}</td><td>—</td><td>${m(d.adv.thisMonth)} <small>(this month's salary)</small></td><td>${m(Math.max(d.adv.total - d.adv.thisMonth, 0))}</td><td><b>${m(d.adv.total)}</b></td></tr>` : ''}
          <tr class="acx-em-tot"><td>TOTAL EXPECTED</td><td>${m(d.fees.overdue)}</td><td>${m(d.fees.due + (showAdv ? d.adv.thisMonth : 0))}</td><td>${m(d.fees.later + (showAdv ? Math.max(d.adv.total - d.adv.thisMonth, 0) : 0))}</td><td>${m(d.grand)}</td></tr>
        </tbody></table></div>
      ${recon}
      <div id="acxEmList">${emOpen ? listHtml(emOpen) : ''}</div>
      <div class="acx-em-side">
        <div><span>Cheques not yet cleared</span><b>${m(d.chq.total)}</b>Already counted as income, but not in the bank yet${d.chq.later ? ' (' + m(d.chq.later) + ' post-dated)' : ''}. A bounce reverses it. ${d.chq.list.length ? lnk('chq', 'View cheques') : ''}</div>
        ${d.overTotal > 0 ? `<div><span>Paid above the fee</span><b>${m(d.overTotal)}</b>Credit or refund to settle with ${d.over.length} student${d.over.length === 1 ? '' : 's'}. ${lnk('over', 'View list')}</div>` : ''}
        <div><span>Dues of students who have left</span><b>${m(d.left.total)}</b>Not included above - review and collect or write off. ${d.left.list.length ? lnk('left', 'View list') : ''}</div>
        <div><span>Late fees not yet raised</span><b>${m(d.late.amount)}</b>${d.late.count} fee head${d.late.count === 1 ? '' : 's'} past the grace period. Raise them in Manage Fee → Late fees.</div>
      </div>
      <div class="acx-em-sub" style="margin-top:10px;">Active students only. Calculated just now from the fee records; nothing here changes any data.</div>
    </section>`;
  }

  /* ---------- hooks ---------- */
  window.acxEmToggle = function(key){
    emOpen = (emOpen === key) ? '' : key;
    const el = document.getElementById('acxEmList'); if(el) el.innerHTML = emOpen ? listHtml(emOpen) : '';
    if(emOpen && el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  window.acxEmOpenStudent = function(id){
    try{ switchView('managefee'); openStudentLedger(id); }catch(e){ showToast('Could not open the fee ledger.'); }
  };

  const _prev = renderAcctOverview;
  renderAcctOverview = function(body){
    _prev(body);
    if(!canSee()) return;
    try{
      css();
      emData = compute();
      const anchor = body.querySelector('.sf-kpis');
      const html = cardHtml(emData);
      if(anchor) anchor.insertAdjacentHTML('afterend', html); else body.insertAdjacentHTML('afterbegin', html);
    }catch(e){
      console.error('Expected money card failed', e);
      body.insertAdjacentHTML('afterbegin', '<section class="sf-card" style="padding:14px;margin-bottom:14px;">The Expected money card could not be calculated. The rest of Overview is unaffected.</section>');
    }
  };
})();
