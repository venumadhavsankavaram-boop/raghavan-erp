/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Fee balance, shown the moment a family opens the app.
   - A Student/Parent login that still owes fees sees a pop-up with ITS OWN balance as soon as the app opens
     (once per visit), and a banner on top of every portal page until the balance is paid.
   - The alert turns RED once a due date has passed (days overdue and late fee shown), and deep red after 30 days;
     before the due date it is amber. It follows the same escalation the large Indian school ERPs use.
   - The figure is worked out live from the same ledger the Fees tab uses, so it is always the real balance:
     paying clears it, no message needs to be re-sent, and nothing depends on an alert having been delivered.
   ========================================================================== */
(function(){
  'use strict';
  function isFamily(){ try{ return typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Student' || currentUser.role === 'Parent'); }catch(e){ return false; } }
  function me(){ try{ return typeof myProfileStudent === 'function' ? myProfileStudent() : null; }catch(e){ return null; } }
  function money(n){ return typeof fmtMoney === 'function' ? fmtMoney(n) : '₹' + Math.round(n); }
  function dmy(iso){ return /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : ''; }
  function todayIso(){ return typeof localISODate === 'function' ? localISODate() : new Date().toISOString().slice(0, 10); }
  function daysBetween(a, b){ return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }
  // What this student owes now, how much is past its due date, since when, and how serious it is:
  //   soon (not yet due)  ->  overdue (red)  ->  urgent (deep red, more than 30 days late).
  window.feeDueSnapshot = function(s){
    try{
      if(!s || typeof computePendingFeeRows !== 'function') return null;
      const r = computePendingFeeRows(s);
      const total = Math.round((r.totalPendingOutstanding || 0) * 100) / 100;
      if(!(total > 0)) return null;
      const today = todayIso(); const ok = d => typeof isValidISODate === 'function' && isValidISODate(d);
      let overdue = 0, next = '', oldest = '', late = 0;
      r.pendingRows.forEach(x => {
        late += Number(x.lateFee) || 0;
        if(x.type === 'category'){
          overdue += x.dueTillToday || 0;
          (x.installments || []).forEach(i => { if((i.outstanding || 0) > 0 && ok(i.due)){ if(i.due < today){ if(!oldest || i.due < oldest) oldest = i.due; } else if(!next || i.due < next) next = i.due; } });
        }else{
          overdue += x.outstanding;   // an extra fee is payable as soon as it is raised
          if(ok(x.dueDate) && x.dueDate < today && (!oldest || x.dueDate < oldest)) oldest = x.dueDate;
        }
      });
      overdue = Math.round(overdue * 100) / 100;
      const days = oldest ? Math.max(daysBetween(oldest, today), 0) : 0;
      const tier = overdue > 0 ? (days > 30 ? 'urgent' : 'overdue') : 'soon';
      return { total, overdue, next, oldest, days, late: Math.round(late * 100) / 100, tier };
    }catch(e){ return null; }
  };
  // The balance needs EVERYTHING the Fees tab uses: payments, approved discounts, extra fees, late-fee rule and the instalment schedule.
  // Loading payments alone made a family with a discount see the discount as unpaid money.
  let feeReady = false;
  async function loadFeeData(){
    try{
      if(typeof ensureDataLoaded !== 'function') return;
      const jobs = [['payments', typeof loadPaymentsData === 'function' ? loadPaymentsData : null],
                    ['feeExtras', typeof loadFeeExtras === 'function' ? loadFeeExtras : null],
                    ['feeSchedule', typeof loadFeeSchedule === 'function' ? loadFeeSchedule : null]];
      if(jobs.some(j => !j[1])) return;
      for(const j of jobs) await ensureDataLoaded(j[0], j[1]);
      feeReady = true;
    }catch(e){ feeReady = false; }
  }
  function ago(d){ return d.days > 0 ? d.days + ' day' + (d.days === 1 ? '' : 's') + ' overdue (since ' + dmy(d.oldest) + ')' : 'past its due date'; }
  function goToFees(){
    try{
      if(typeof switchView === 'function') switchView('myprofile');
      if(typeof switchMyProfileTab === 'function') switchMyProfileTab('fees');
    }catch(e){}
  }
  function bannerEl(s, d){
    const red = d.tier !== 'soon';
    const b = document.createElement('div');
    b.id = 'feeDueBanner';
    b.setAttribute('role', red ? 'alert' : 'status');
    b.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin:0 0 14px;padding:13px 15px;border-radius:12px;' +
      (red ? 'background:' + (d.tier === 'urgent' ? '#8e1b14' : '#c62828') + ';color:#fff;border:2px solid #7a1510;box-shadow:0 4px 14px rgba(198,40,40,0.35);'
           : 'background:rgba(224,160,30,0.12);color:inherit;border:1.5px solid #e6cf8f;');
    const t = document.createElement('div'); t.style.cssText = 'font-size:0.92rem;line-height:1.45;';
    const nm = ((s.lastName || '') + ' ' + (s.firstName || '')).trim();
    const strong = document.createElement('b');
    strong.textContent = (d.tier === 'urgent' ? '⛔ URGENT: ' : red ? '🚨 Fee overdue: ' : '🔔 Fee due: ') + money(d.total) + (red ? ' to pay' : '');
    t.appendChild(strong);
    const more = ' for ' + nm + (red ? ' · ' + ago(d) + (d.overdue < d.total ? ' · ' + money(d.overdue) + ' of it is overdue' : '') + (d.late > 0 ? ' · late fee ' + money(d.late) + ' included' : '') : (d.next ? ' · next due ' + dmy(d.next) : ''));
    t.appendChild(document.createTextNode(more));
    if(d.tier === 'urgent'){ const u = document.createElement('div'); u.style.cssText = 'font-size:0.8rem;margin-top:3px;opacity:0.95;'; u.textContent = 'Please pay at once, or contact the school office if there is a problem.'; t.appendChild(u); }
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = red ? 'btn btn-sm' : 'btn btn-primary btn-sm'; btn.textContent = red ? 'Pay now' : 'View & pay';
    if(red) btn.style.cssText = 'background:#fff;color:#b3261e;font-weight:800;border:none;';
    btn.onclick = goToFees;
    b.appendChild(t); b.appendChild(btn);
    return b;
  }
  // banner on top of every portal page except the Fees tab itself
  function addBanner(){
    try{
      if(!isFamily()) return;
      const body = document.getElementById('myProfileBody'); if(!body) return;
      const old = document.getElementById('feeDueBanner'); if(old) old.remove();
      if(typeof myProfileTab !== 'undefined' && myProfileTab === 'fees') return;
      if(!feeReady) return;
      const s = me(); const d = feeDueSnapshot(s); if(!d) return;
      body.insertBefore(bannerEl(s, d), body.firstChild);
    }catch(e){}
  }
  if(typeof renderMyProfileBody === 'function'){
    const orig = renderMyProfileBody;
    renderMyProfileBody = async function(){
      const r = await orig.apply(this, arguments);
      addBanner();
      return r;
    };
  }
  function popup(s, d){
    if(document.getElementById('feeDuePopup')) return;
    const red = d.tier !== 'soon';
    const ov = document.createElement('div'); ov.id = 'feeDuePopup';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99990;background:rgba(15,20,30,0.6);display:flex;align-items:center;justify-content:center;padding:16px;';
    const card = document.createElement('div');
    card.style.cssText = 'background:var(--surface,#fff);color:var(--ink,#1c2430);max-width:430px;width:100%;border-radius:16px;overflow:hidden;box-shadow:0 18px 50px rgba(0,0,0,0.35);' + (red ? 'border:2px solid #c62828;' : '');
    card.setAttribute('role', 'alertdialog'); card.setAttribute('aria-modal', 'true');
    const head = document.createElement('div');
    head.style.cssText = 'padding:12px 20px;font-weight:800;font-size:1rem;' + (red ? 'background:' + (d.tier === 'urgent' ? '#8e1b14' : '#c62828') + ';color:#fff;' : 'background:rgba(224,160,30,0.18);');
    head.textContent = d.tier === 'urgent' ? '⛔ URGENT: fee overdue' : red ? '🚨 Fee overdue' : '🔔 Fee due soon';
    const inner = document.createElement('div'); inner.style.cssText = 'padding:18px 22px 18px;';
    const nm = ((s.lastName || '') + ' ' + (s.firstName || '')).trim();
    const p1 = document.createElement('p'); p1.style.cssText = 'margin:0 0 2px;font-size:0.9rem;color:var(--ink-soft,#5b6675);'; p1.textContent = nm + ' · ' + (s.className || '') + (s.section ? ' - ' + s.section : '');
    const amt = document.createElement('div'); amt.style.cssText = 'font-size:2.1rem;font-weight:800;margin:6px 0 2px;' + (red ? 'color:#c62828;' : ''); amt.textContent = money(d.total);
    const p2 = document.createElement('p'); p2.style.cssText = 'margin:0 0 14px;font-size:0.86rem;line-height:1.5;color:var(--ink-soft,#5b6675);';
    p2.textContent = (red ? ago(d) + '. ' + (d.overdue < d.total ? money(d.overdue) + ' of this is overdue. ' : '') + (d.late > 0 ? 'Late fee of ' + money(d.late) + ' is included. ' : '') : (d.next ? 'Next due date: ' + dmy(d.next) + '. ' : '')) + 'Please pay at the school office or from the Fees tab.';
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
    const pay = document.createElement('button'); pay.type = 'button'; pay.className = 'btn btn-primary'; pay.textContent = red ? 'Pay now' : 'View & pay';
    if(red) pay.style.cssText = 'background:#c62828;border-color:#c62828;color:#fff;';
    const later = document.createElement('button'); later.type = 'button'; later.className = 'btn'; later.textContent = 'Later';
    pay.onclick = () => { ov.remove(); goToFees(); }; later.onclick = () => ov.remove();
    row.appendChild(pay); row.appendChild(later);
    inner.appendChild(p1); inner.appendChild(amt); inner.appendChild(p2);
    // Phone alerts are off until the family says yes on its own phone, so offer it right here.
    if(typeof Notification !== 'undefined' && 'serviceWorker' in navigator && Notification.permission === 'default' && typeof window.ncEnablePush === 'function'){
      const pn = document.createElement('button'); pn.type = 'button'; pn.className = 'btn btn-sm'; pn.style.cssText = 'margin:0 0 12px;';
      pn.textContent = '🔔 Also turn on phone alerts for fee dates'; pn.onclick = () => { try{ window.ncEnablePush(); }catch(e){} pn.remove(); };
      inner.appendChild(pn);
    }
    inner.appendChild(row);
    card.appendChild(head); card.appendChild(inner); ov.appendChild(card);
    ov.addEventListener('click', e => { if(e.target === ov && !red) ov.remove(); });   // an overdue notice needs a button press, not a stray tap
    document.body.appendChild(ov);
  }
  let tries = 0, done = false;
  const t = setInterval(async () => {
    tries++;
    if(done || tries > 90){ clearInterval(t); return; }
    try{
      if(!isFamily()) return;
      const s = me(); if(!s) return;
      done = true; clearInterval(t);
      await loadFeeData();
      if(!feeReady) return;   // never guess a balance from half-loaded data
      const d = feeDueSnapshot(s); if(!d) return;
      let key = 'rgv_fee_popup_' + (currentUser.id || '');
      let seen = false; try{ seen = sessionStorage.getItem(key) === '1'; sessionStorage.setItem(key, '1'); }catch(e){}
      if(!seen) popup(s, d);
      addBanner();
    }catch(e){ done = false; }
  }, 1200);
})();

/* A parent who has paid should not keep seeing an old red "Fee overdue" alert in the bell. The bell list is hidden of fee alerts
   once the student's fees show nothing owing (it only ever hides; nothing is deleted, and it never hides when the fee data has not loaded). */
(function(){
  if(window.__feeBellClean || typeof window.fetch !== 'function') return; window.__feeBellClean = true;
  const real = window.fetch.bind(window);
  window.fetch = async function(input, init){
    const res = await real(input, init);
    try{
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if(method !== 'GET' || !/\/api\/notifications(\?|$)/.test(url)) return res;
      if(typeof currentUser === 'undefined' || !currentUser || (currentUser.role !== 'Student' && currentUser.role !== 'Parent')) return res;
      const s = typeof myProfileStudent === 'function' ? myProfileStudent() : null;
      if(!s || typeof window.feeDueSnapshot !== 'function' || window.feeDueSnapshot(s)) return res; // still owes, or data not ready: leave as is
      if(typeof payments === 'undefined' || !Array.isArray(payments) || !payments.length) return res;
      const rows = await res.clone().json();
      if(!Array.isArray(rows)) return res;
      const kept = rows.filter(n => !(n && /^Fee (due|overdue)$/.test(String(n.title || '')) && !n.read));
      if(kept.length === rows.length) return res;
      return new Response(JSON.stringify(kept), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }catch(e){ return res; }
  };
})();
