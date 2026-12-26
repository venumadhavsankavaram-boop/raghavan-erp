/* Accounting: fewer tabs on the main bar.
   Main bar:  Overview | Income | Expenses | P&L by Account | Daily Collections | Voucher Register | Advanced
   Advanced opens a second row with: Categories, Chart of Accounts, Journal Vouchers, Bank & Reconciliation, Fixed Assets, Budgets.
   Every original tab, permission and screen is unchanged - this only regroups the buttons. Daily Collections and Voucher
   Register stay Admin-only exactly as before; Advanced hides itself when a person may open none of its six tabs. */
(function () {
  var ADV = ['categories', 'chartofaccounts', 'journal', 'bank', 'assets', 'budget'];
  var ORDER = { overview: 1, income: 2, expense: 3, segments: 4, dailycollections: 5, voucherregister: 6, adv: 7 };
  var lastAdv = 'categories';
  function q(id) { return document.getElementById(id); }
  function inject() {
    if (q('acttab-adv')) return true;
    var first = q('acttab-overview'); if (!first) return false;
    var bar = first.parentNode;
    var st = document.createElement('style');
    st.textContent = '.mf-tab.act-grouped{display:none !important}';
    document.head.appendChild(st);
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'mf-tab'; b.id = 'acttab-adv'; b.textContent = '⚙ Advanced';
    b.onclick = function () { var a = accessible(); if (typeof switchAccountingTab === 'function') switchAccountingTab(a.indexOf(lastAdv) >= 0 ? lastAdv : a[0]); };
    bar.appendChild(b);
    var row = document.createElement('div'); row.id = 'actAdvRow'; row.className = 'mf-subtabs'; row.style.display = 'none';
    bar.parentNode.insertBefore(row, bar.nextSibling);
    if (!document.getElementById('mfSubtabsCss')) {
      var s2 = document.createElement('style'); s2.id = 'mfSubtabsCss';
      s2.textContent = '.mf-subtabs{display:flex;gap:6px;flex-wrap:wrap;margin:-8px 0 18px;padding:8px 10px;background:#F7F3EA;border-radius:14px;align-items:center}' +
        '.mf-subtabs .mf-sub{border:0;background:transparent;border-radius:999px;padding:7px 13px;font:inherit;font-size:0.82rem;cursor:pointer;color:var(--ink,#211A4E)}' +
        '.mf-subtabs .mf-sub.active{background:#211A4E;color:#fff}.mf-subtabs .mf-sub:hover:not(.active){background:#EAE3D2}' +
        '.mf-subtabs .mf-sub-label{font-size:0.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-soft,#6b6b80);margin-right:4px}';
      document.head.appendChild(s2);
    }
    ADV.forEach(function (t) { var o = q('acttab-' + t); if (o) o.classList.add('act-grouped'); });
    Object.keys(ORDER).forEach(function (t) { var o = q('acttab-' + t); if (o) o.style.order = ORDER[t]; });
    bar.style.display = 'flex'; bar.style.flexWrap = 'wrap';
    return true;
  }
  function accessible() { return ADV.filter(function (t) { var o = q('acttab-' + t); return o && o.style.display !== 'none'; }); }
  function sync() {
    if (!inject()) return;
    var cur = (typeof accountingTab !== 'undefined') ? accountingTab : '';
    var acc = accessible(), inAdv = ADV.indexOf(cur) >= 0;
    if (inAdv) lastAdv = cur;
    var ab = q('acttab-adv'); if (!ab) return;
    ab.style.display = acc.length ? '' : 'none';
    ab.classList.toggle('active', inAdv);
    var row = q('actAdvRow');
    if (!inAdv || !acc.length) { row.style.display = 'none'; row.textContent = ''; return; }
    row.textContent = '';
    var lab = document.createElement('span'); lab.className = 'mf-sub-label'; lab.textContent = 'Advanced'; row.appendChild(lab);
    acc.forEach(function (t) {
      var o = q('acttab-' + t), c = document.createElement('button');
      c.type = 'button'; c.className = 'mf-sub' + (t === cur ? ' active' : ''); c.textContent = o.textContent;
      c.onclick = function () { switchAccountingTab(t); };
      row.appendChild(c);
    });
    row.style.display = 'flex';
  }
  function wrap(name) {
    var f = window[name];
    if (typeof f !== 'function' || f.__actGroup) return;
    var w = function () { var r = f.apply(this, arguments); try { sync(); } catch (e) { /* never break Accounting */ } return r; };
    w.__actGroup = true; window[name] = w;
  }
  wrap('switchAccountingTab'); wrap('initAccountingView');
  try { inject(); } catch (e) { /* ignore */ }
  window.__acctTabsGroup = { sync: sync, ADV: ADV };
})();
