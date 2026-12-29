/* Cash Controls (inside Accounting > Bank & Reconciliation): petty cash book, bank deposit slips, expense approvals, month lock.
   Every control has an Admin ON/OFF switch (kv 'acct-controls-settings', all OFF until switched on). The server enforces every rule
   (fee-refund-rules.js); this screen only shows the state and sends the requests. */
(function () {
  var K = { set: 'acct-controls-settings', petty: 'petty-cash', dep: 'bank-deposits', req: 'expense-requests', lock: 'month-locks', cl: 'fee-day-closings', sub: 'fee-cash-submissions' };
  var st = { set: {}, petty: [], dep: [], req: [], lock: [], cl: [], sub: [], tab: '', loaded: false };
  function esc(s) { return escapeHtml(String(s == null ? '' : s)); }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function money(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function isAdmin() { return currentUser && currentUser.role === 'Admin'; }
  function can(key, act) {
    if (isAdmin()) return true;
    var v = false;
    try { v = !!getAccountingTabAccess(currentUser.role, key, act); } catch (e) { v = act !== 'approve'; }
    return act === 'approve' ? (v || currentUser.role === 'Principal') : v;   // the server makes the final decision
  }
  function on(k) { return !!(st.set[k] && st.set[k].enabled); }
  function today() { return typeof acctToday === 'function' ? acctToday() : new Date().toISOString().slice(0, 10); }
  function newId(p) { return p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  async function load() {
    var r = await Promise.all([K.set, K.petty, K.dep, K.req, K.lock, K.cl, K.sub].map(function (k, i) { return storageGet(k, i === 0 ? {} : []); }));
    st.set = obj(r[0]); st.petty = arr(r[1]); st.dep = arr(r[2]); st.req = arr(r[3]); st.lock = arr(r[4]); st.cl = arr(r[5]); st.sub = arr(r[6]); st.loaded = true;
  }
  function pettyBal() { var b = 0; st.petty.forEach(function (e) { if (e.voided) return; if (e.type === 'topup' || e.type === 'return') b += Number(e.amount) || 0; else if (e.type === 'voucher') b -= Number(e.amount) || 0; }); return money(b); }
  function days(from, to) { var out = [], d = new Date(from + 'T00:00:00Z'), e = new Date(to + 'T00:00:00Z'); for (var i = 0; d <= e && i < 400; i++) { out.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 86400000); } return out; }
  function available() {   // same sum the server uses to cap a deposit slip
    var covered = {}, total = 0;
    st.sub.filter(function (s) { return !s.reopened; }).forEach(function (s) { days(s.fromDate, s.toDate).forEach(function (d) { covered[d] = 1; }); if (s.status === 'received') total += Number(s.handedOver) || 0; });
    st.cl.forEach(function (c) { if (!c.reopened && !covered[c.date]) total += Number(c.countedCash) || 0; });
    st.dep.forEach(function (d) { if (!d.voided) total -= Number(d.amount) || 0; });
    st.petty.forEach(function (e) { if (e.type === 'topup' && !e.voided) total -= Number(e.amount) || 0; });
    return money(Math.max(0, total));
  }
  async function save(key, next, label) {
    var ok = await storageSet(key, next);
    if (ok !== true) { showToast('NOT saved' + (label ? ' (' + label + ')' : '') + '. Read the message above.'); }
    else showToast('Saved.');
    await load(); redraw(); return ok === true;
  }
  var pill = function (t, tone) { return '<span class="pill pill-' + (tone || 'neutral') + '">' + esc(t) + '</span>'; };
  var TABS = [['petty', '💵 Petty cash'], ['dep', '🏦 Bank deposits'], ['req', '✅ Expense approvals'], ['lock', '🔒 Month lock'], ['set', '⚙ Settings (Admin)']];
  function visibleTabs() { return TABS.filter(function (t) { return t[0] === 'set' ? isAdmin() : on({ petty: 'pettyCash', dep: 'deposits', req: 'expenseLimit', lock: 'monthLock' }[t[0]]); }); }

  function pettyHtml() {
    var s = st.set.pettyCash || {}, bal = pettyBal(), canC = can('accounting_expenses', 'create'), canA = can('accounting_expenses', 'approve');
    var rows = st.petty.slice().reverse().map(function (e) {
      var what = e.type === 'voucher' ? esc(e.payee) + ' — ' + esc(e.purpose) : e.type === 'topup' ? 'Cash given to the petty box' : e.type === 'return' ? 'Unspent cash returned' : 'Month-end count: counted ' + fmtMoney(e.countedCash) + ' vs book ' + fmtMoney(e.expected) + (e.variance ? ' (difference ' + fmtMoney(e.variance) + ')' : ' ✓') + (e.note ? ' · ' + esc(e.note) : '');
      var sign = e.type === 'voucher' ? '−' : e.type === 'count' ? '' : '+';
      return '<tr' + (e.voided ? ' style="opacity:.5;text-decoration:line-through"' : '') + '><td>' + esc(e.date) + '</td><td>' + esc(({ voucher: 'Spent', topup: 'Top-up', return: 'Returned', count: 'Count' })[e.type]) + '</td><td>' + what + '<div class="muted" style="font-size:.75rem">by ' + esc(e.by) + (e.voided ? ' · voided: ' + esc(e.voidReason) : '') + '</div></td><td class="acx-r">' + (e.type === 'count' ? '' : sign + fmtMoney(e.amount)) + '</td><td>' + (canA && !e.voided && e.type !== 'count' ? '<button class="sf-btn" onclick="acxC.voidPetty(\'' + e.id + '\')">Void</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="muted">No petty cash lines yet.</td></tr>';
    return '<div class="sf-kpis"><div class="sf-kpi"><span>In the box now</span><b>' + fmtMoney(bal) + '</b></div><div class="sf-kpi"><span>Float (fixed amount)</span><b>' + fmtMoney(s.float) + '</b></div><div class="sf-kpi"><span>Biggest single spend</span><b>' + (s.maxVoucher ? fmtMoney(s.maxVoucher) : 'no limit') + '</b></div></div>' +
      (canC ? '<div class="iv-toolbar" style="flex-wrap:wrap;gap:8px"><input class="input" id="pcDate" type="date" value="' + today() + '" max="' + today() + '"><input class="input" id="pcPayee" placeholder="Paid to"><input class="input" id="pcPurpose" placeholder="What for"><input class="input" id="pcAmt" type="number" min="0" step="0.01" placeholder="Amount"><button class="sf-btn sf-btn--primary" onclick="acxC.addPetty(\'voucher\')">Add spend</button></div>' : '') +
      (canA ? '<div class="iv-toolbar" style="flex-wrap:wrap;gap:8px"><input class="input" id="pcTop" type="number" min="0" step="0.01" placeholder="Give cash to box"><button class="sf-btn" onclick="acxC.addPetty(\'topup\')">Top up</button><input class="input" id="pcCount" type="number" min="0" step="0.01" placeholder="Cash counted in box"><input class="input" id="pcNote" placeholder="Reason, if different"><button class="sf-btn" onclick="acxC.addPetty(\'count\')">Record count</button></div><p class="muted" style="font-size:.78rem">Top-up and the month-end count need someone with Approve, so the person who spends is not the person who checks. Count at month end: cash in box + vouchers = float.</p>' : '') +
      '<div class="table-wrap"><table class="iv-table"><thead><tr><th>Date</th><th>Type</th><th>Details</th><th class="acx-r">Amount</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function depHtml() {
    var canC = can('accounting_bank', 'create'), canA = can('accounting_bank', 'approve'), av = available();
    var rows = st.dep.slice().reverse().map(function (d) {
      var verified = d.status === 'verified';
      return '<tr' + (d.voided ? ' style="opacity:.5;text-decoration:line-through"' : '') + '><td>' + esc(d.date) + '</td><td>' + esc(d.bankName) + '<div class="muted" style="font-size:.75rem">slip ' + esc(d.slipNo) + ' · by ' + esc(d.by) + '</div></td><td class="acx-r">' + fmtMoney(d.amount) + '</td><td>' + (d.voided ? pill('Voided', 'danger') : verified ? pill('Matched with bank statement' + (d.bankRef ? ' (' + d.bankRef + ')' : ''), 'success') : pill('Waiting for match', 'warning')) + '</td><td>' +
        (canA && !verified && !d.voided && d.by !== currentUser.name ? '<button class="sf-btn" onclick="acxC.matchDep(\'' + d.id + '\')">Mark matched</button>' : '') + (isAdmin() && !d.voided ? ' <button class="sf-btn" onclick="acxC.voidDep(\'' + d.id + '\')">Void</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="muted">No deposits recorded yet.</td></tr>';
    return '<div class="sf-kpis"><div class="sf-kpi"><span>Counted cash waiting to be banked</span><b>' + fmtMoney(av) + '</b></div><div class="sf-kpi"><span>Banked, not yet matched</span><b>' + fmtMoney(st.dep.filter(function (d) { return !d.voided && d.status !== 'verified'; }).reduce(function (t, d) { return t + (Number(d.amount) || 0); }, 0)) + '</b></div></div>' +
      (canC ? '<div class="iv-toolbar" style="flex-wrap:wrap;gap:8px"><input class="input" id="dpDate" type="date" value="' + today() + '" max="' + today() + '"><input class="input" id="dpBank" placeholder="Bank name"><input class="input" id="dpSlip" placeholder="Paying-in slip no."><input class="input" id="dpAmt" type="number" min="0" step="0.01" placeholder="Amount banked"><button class="sf-btn sf-btn--primary" onclick="acxC.addDep()">Record deposit</button></div>' : '') +
      '<p class="muted" style="font-size:.78rem">Only cash that has been counted and closed (Day Close or Cash Submission) can be banked. A different person ticks "matched" after checking the bank statement.</p>' +
      '<div class="table-wrap"><table class="iv-table"><thead><tr><th>Date</th><th>Bank</th><th class="acx-r">Amount</th><th>Status</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function reqHtml() {
    var lim = (st.set.expenseLimit || {}).limit, canC = can('accounting_expenses', 'create'), canA = can('accounting_expenses', 'approve');
    var rows = st.req.slice().reverse().map(function (r) {
      var tone = { pending: 'warning', approved: 'success', used: 'neutral', rejected: 'danger', cancelled: 'neutral' }[r.status] || 'neutral';
      return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.payee) + ' — ' + esc(r.purpose) + '<div class="muted" style="font-size:.75rem">asked by ' + esc(r.requestedBy) + (r.decidedBy ? ' · ' + esc(r.status) + ' by ' + esc(r.decidedBy) : '') + (r.decisionNote ? ' · ' + esc(r.decisionNote) : '') + '</div></td><td class="acx-r">' + fmtMoney(r.amount) + '</td><td>' + pill(r.status === 'used' ? 'Posted as expense' : r.status, tone) + '</td><td>' +
        (r.status === 'pending' && canA && (r.requestedBy !== currentUser.name || isAdmin()) ? '<button class="sf-btn" onclick="acxC.decide(\'' + r.id + '\',\'approved\')">Approve</button> <button class="sf-btn" onclick="acxC.decide(\'' + r.id + '\',\'rejected\')">Reject</button>' : '') +
        (r.status === 'pending' && r.requestedBy === currentUser.name ? ' <button class="sf-btn" onclick="acxC.decide(\'' + r.id + '\',\'cancelled\')">Cancel</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="muted">No requests yet.</td></tr>';
    return '<p>Any expense above <b>' + fmtMoney(lim) + '</b> needs approval first. Ask here, someone else approves, then enter the expense in the Expenses tab — it links to the approval by itself.</p>' +
      (canC ? '<div class="iv-toolbar" style="flex-wrap:wrap;gap:8px"><input class="input" id="rqPayee" placeholder="Who will be paid"><input class="input" id="rqPurpose" placeholder="What for"><input class="input" id="rqAmt" type="number" min="0" step="0.01" placeholder="Amount"><button class="sf-btn sf-btn--primary" onclick="acxC.addReq()">Ask for approval</button></div>' : '') +
      '<div class="table-wrap"><table class="iv-table"><thead><tr><th>Date</th><th>Request</th><th class="acx-r">Amount</th><th>Status</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function lockHtml() {
    var active = {}; st.lock.forEach(function (l) { if (!l.reopened) active[l.month] = l; });
    var d = new Date(); var out = [];
    for (var i = 1; i <= 12; i++) { var x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0')); }
    var canLock = isAdmin() || (currentUser && currentUser.role === 'Principal');
    var rows = out.map(function (m) {
      var l = active[m];
      return '<tr><td><b>' + esc(m) + '</b></td><td>' + (l ? pill('Locked by ' + l.lockedBy, 'success') : pill('Open', 'warning')) + '</td><td>' + (l ? (isAdmin() ? '<button class="sf-btn" onclick="acxC.reopen(\'' + m + '\')">Reopen</button>' : '') : (canLock ? '<button class="sf-btn sf-btn--primary" onclick="acxC.lockMonth(\'' + m + '\')">Lock this month</button>' : '')) + '</td></tr>';
    }).join('');
    return '<p>When a month has been reviewed, lock it. Nobody except the Admin can then add, change or cancel receipts, income or expenses dated in that month. Every blocked attempt is written in the audit log.</p><div class="table-wrap"><table class="iv-table"><thead><tr><th>Month</th><th>Status</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function setHtml() {
    var s = st.set, pc = s.pettyCash || {}, el = s.expenseLimit || {};
    var ck = function (id, v) { return '<input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '> '; };
    return '<p class="muted">Everything is OFF until you switch it on. Only the Admin can change these.</p>' +
      '<div class="acx-form"><label>' + ck('csPc', pc.enabled) + '<b>Petty cash book</b></label> Float (fixed amount in the box) <input class="input" id="csPcFloat" type="number" min="0" value="' + (pc.float || '') + '"> Biggest single spend <input class="input" id="csPcMax" type="number" min="0" value="' + (pc.maxVoucher || '') + '"></div><br>' +
      '<div class="acx-form"><label>' + ck('csDp', (s.deposits || {}).enabled) + '<b>Bank deposit slips</b></label></div><br>' +
      '<div class="acx-form"><label>' + ck('csEl', el.enabled) + '<b>Expense approval limit</b></label> Needs approval above <input class="input" id="csElLim" type="number" min="0" value="' + (el.limit || '') + '"></div><br>' +
      '<div class="acx-form"><label>' + ck('csMl', (s.monthLock || {}).enabled) + '<b>Month lock</b></label></div><br>' +
      '<button class="sf-btn sf-btn--primary" onclick="acxC.saveSettings()">Save settings</button><p class="muted" style="font-size:.78rem">Who can do what: set it in Roles &amp; Permissions. Petty cash and expense approvals use the "Expenses" row (Create = spend/ask, Approve = top-up, count, approve). Bank deposits use the "Bank &amp; Reconciliation" row (Create = record a slip, Approve = mark matched). Locking a month is for the Admin or Principal; only the Admin reopens.</p>';
  }
  function redraw() {
    var host = document.getElementById('acxCtl'); if (!host) return;
    var tabs = visibleTabs(); if (!tabs.length) { host.remove(); return; }
    if (!tabs.some(function (t) { return t[0] === st.tab; })) st.tab = tabs[0][0];
    var body = st.tab === 'petty' ? pettyHtml() : st.tab === 'dep' ? depHtml() : st.tab === 'req' ? reqHtml() : st.tab === 'lock' ? lockHtml() : setHtml();
    host.innerHTML = '<div class="acx-tablehead"><b>🛡️ Cash Controls</b><span class="muted">checked on the server</span></div><div class="mf-subtabs" style="display:flex;margin:0 0 12px">' + tabs.map(function (t) { return '<button type="button" class="mf-sub' + (t[0] === st.tab ? ' active' : '') + '" onclick="acxC.tab(\'' + t[0] + '\')">' + t[1] + '</button>'; }).join('') + '</div><div>' + body + '</div>';
  }
  function v(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; }
  window.acxC = {
    tab: function (t) { st.tab = t; redraw(); },
    saveSettings: async function () {
      var c = function (id) { return !!(document.getElementById(id) || {}).checked; };
      await save(K.set, { pettyCash: { enabled: c('csPc'), float: Number(v('csPcFloat')) || 0, maxVoucher: Number(v('csPcMax')) || 0 }, deposits: { enabled: c('csDp') }, expenseLimit: { enabled: c('csEl'), limit: Number(v('csElLim')) || 0 }, monthLock: { enabled: c('csMl') } }, 'settings');
    },
    addPetty: async function (type) {
      var e = { id: newId('pc'), type: type, date: type === 'voucher' ? v('pcDate') : today() };
      if (type === 'voucher') { e.payee = v('pcPayee'); e.purpose = v('pcPurpose'); e.amount = Number(v('pcAmt')); }
      else if (type === 'topup') { e.amount = Number(v('pcTop')); }
      else { e.countedCash = v('pcCount') === '' ? NaN : Number(v('pcCount')); e.note = v('pcNote'); }
      if (type === 'voucher' && !(e.amount > 0)) { showToast('Enter the amount.'); return; }
      if (type === 'topup' && !(e.amount > 0)) { showToast('Enter the top-up amount.'); return; }
      if (type === 'count' && !(e.countedCash >= 0)) { showToast('Enter the cash counted.'); return; }
      if (!(await showConfirmDialog('Save this petty cash line? It cannot be edited later (only voided).'))) return;
      await save(K.petty, st.petty.concat([e]), 'petty cash');
    },
    voidPetty: async function (id) {
      var why = await showPromptDialog('Why are you voiding this line?', { title: 'Void petty cash line' }); if (!why) return;
      var next = JSON.parse(JSON.stringify(st.petty)); var x = next.find(function (r) { return r.id === id; }); if (!x) return; x.voided = true; x.voidReason = why;
      await save(K.petty, next, 'void');
    },
    addDep: async function () {
      var e = { id: newId('bd'), date: v('dpDate'), bankName: v('dpBank'), slipNo: v('dpSlip'), amount: Number(v('dpAmt')) };
      if (!e.bankName || !e.slipNo || !(e.amount > 0)) { showToast('Enter the bank, slip number and amount.'); return; }
      if (!(await showConfirmDialog('Record ' + fmtMoney(e.amount) + ' banked at ' + e.bankName + ' (slip ' + e.slipNo + ')? It cannot be edited later.'))) return;
      await save(K.dep, st.dep.concat([e]), 'deposit');
    },
    matchDep: async function (id) {
      var ref = await showPromptDialog('Type the bank statement reference or date you matched this against (optional).', { title: 'Matched with bank statement' }); if (ref === null) return;
      var next = JSON.parse(JSON.stringify(st.dep)); var x = next.find(function (r) { return r.id === id; }); if (!x) return; x.status = 'verified'; x.bankRef = ref || '';
      await save(K.dep, next, 'match');
    },
    voidDep: async function (id) {
      var why = await showPromptDialog('Why are you voiding this deposit slip?', { title: 'Void deposit slip' }); if (!why) return;
      var next = JSON.parse(JSON.stringify(st.dep)); var x = next.find(function (r) { return r.id === id; }); if (!x) return; x.voided = true; x.voidReason = why;
      await save(K.dep, next, 'void');
    },
    addReq: async function () {
      var e = { id: newId('er'), payee: v('rqPayee'), purpose: v('rqPurpose'), amount: Number(v('rqAmt')) };
      if (!e.payee || !e.purpose || !(e.amount > 0)) { showToast('Enter who, what for and the amount.'); return; }
      await save(K.req, st.req.concat([e]), 'request');
    },
    decide: async function (id, status) {
      var note = '';
      if (status === 'rejected') { note = await showPromptDialog('Reason for rejecting:', { title: 'Reject expense' }); if (!note) return; }
      else if (!(await showConfirmDialog(status === 'approved' ? 'Approve this expense?' : 'Cancel this request?'))) return;
      var next = JSON.parse(JSON.stringify(st.req)); var x = next.find(function (r) { return r.id === id; }); if (!x) return; x.status = status; x.decisionNote = note;
      await save(K.req, next, 'request');
    },
    lockMonth: async function (m) {
      if (!(await showConfirmDialog('Lock ' + m + '? After this only the Admin can add or change anything dated in that month.'))) return;
      await save(K.lock, st.lock.concat([{ month: m }]), 'month lock');
    },
    reopen: async function (m) {
      var why = await showPromptDialog('Why are you reopening ' + m + '?', { title: 'Reopen month' }); if (!why) return;
      var next = JSON.parse(JSON.stringify(st.lock)); var x = next.find(function (l) { return l.month === m && !l.reopened; }); if (!x) return; x.reopened = true; x.reopenReason = why;
      await save(K.lock, next, 'reopen');
    },
  };
  /* Used by the Expense form: the id of an approved, unused request of this person that covers `amount` (or null). */
  window.acxApprovalFor = async function (amount) {
    var s = obj(await storageGet(K.set, {})); if (!s.expenseLimit || !s.expenseLimit.enabled || !(amount > s.expenseLimit.limit)) return null;
    var me = currentUser && currentUser.name, list = arr(await storageGet(K.req, [])).filter(function (r) { return r.status === 'approved' && r.requestedBy === me && Number(r.amount) + 0.001 >= amount; });
    list.sort(function (a, b) { return a.amount - b.amount; }); return list.length ? list[0].id : null;
  };
  function mount(body) {
    if (!body || !currentUser) return;
    var old = document.getElementById('acxCtl'); if (old) old.remove();
    var host = document.createElement('section'); host.id = 'acxCtl'; host.className = 'acx-card'; host.style.marginTop = '18px';
    body.appendChild(host);
    load().then(redraw).catch(function () { host.remove(); });
  }
  var orig = window.renderAcctBankTab || (typeof renderAcctBankTab === 'function' ? renderAcctBankTab : null);
  if (orig) { var wrapped = function (body) { orig(body); mount(body); }; renderAcctBankTab = wrapped; window.renderAcctBankTab = wrapped; }
})();
