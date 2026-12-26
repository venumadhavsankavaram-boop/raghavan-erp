/* Manage Fee: fewer tabs on the main bar.
   Main bar:  Student Fees | Fee Defaulters | Refunds | Reports & Day Book | Fee Setup
   Fee Setup opens a second row with: Fee Structure, Fee Types, Discounts, Extra Fees, Late Fees, Receipt & Counter.
   Every original tab, permission and screen is unchanged - this only regroups the buttons. A person who is not allowed
   into any setup tab never sees the Fee Setup button, and each setup tab still follows its own Roles & Permissions tick. */
(function () {
  var SETUP = ['structure', 'types', 'discounts', 'extra', 'late', 'receipt'];
  var ORDER = { fees: 1, defaulters: 2, refunds: 3, reports: 4, setup: 5 };
  var lastSetup = 'structure';
  function q(id) { return document.getElementById(id); }
  function inject() {
    var anchor = q('mftab-fees'), bar = anchor && anchor.parentNode;   /* Manage Fee's own bar - other screens (Smart Insights) have .mf-tabs too */
    if (!bar) return false;
    if (bar.querySelector('#mftab-setup')) return true;
    var st = document.createElement('style');
    st.textContent = '.mf-tab.mf-grouped{display:none !important}.mf-tabs .mf-tab-danger{margin-left:0 !important}' +
      '.mf-subtabs{display:flex;gap:6px;flex-wrap:wrap;margin:-8px 0 18px;padding:8px 10px;background:#F7F3EA;border-radius:14px;align-items:center}' +
      '.mf-subtabs .mf-sub{border:0;background:transparent;border-radius:999px;padding:7px 13px;font:inherit;font-size:0.82rem;cursor:pointer;color:var(--ink,#211A4E)}' +
      '.mf-subtabs .mf-sub.active{background:#211A4E;color:#fff}.mf-subtabs .mf-sub:hover:not(.active){background:#EAE3D2}' +
      '.mf-subtabs .mf-sub-label{font-size:0.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-soft,#6b6b80);margin-right:4px}';
    document.head.appendChild(st);
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'mf-tab'; b.id = 'mftab-setup'; b.textContent = '⚙ Fee Setup';
    b.onclick = function () { if (typeof switchFeeTab === 'function') switchFeeTab(accessible().indexOf(lastSetup) >= 0 ? lastSetup : accessible()[0]); };
    bar.appendChild(b);
    var row = document.createElement('div'); row.id = 'mfSetupRow'; row.className = 'mf-subtabs'; row.style.display = 'none';
    bar.parentNode.insertBefore(row, bar.nextSibling);
    SETUP.forEach(function (t) { var o = q('mftab-' + t); if (o) o.classList.add('mf-grouped'); });
    Object.keys(ORDER).forEach(function (t) { var o = q('mftab-' + t); if (o) o.style.order = ORDER[t]; });
    return true;
  }
  function accessible() { return SETUP.filter(function (t) { var o = q('mftab-' + t); return o && o.style.display !== 'none'; }); }
  function sync() {
    if (!inject()) return;
    var cur = (typeof feeTab !== 'undefined') ? feeTab : '';
    var acc = accessible(), inSetup = SETUP.indexOf(cur) >= 0;
    if (inSetup) lastSetup = cur;
    var sb = document.querySelector('#mftab-fees') && document.querySelector('#mftab-fees').parentNode.querySelector('#mftab-setup'); if (!sb) return;
    sb.style.display = acc.length ? '' : 'none';
    sb.classList.toggle('active', inSetup);
    var row = q('mfSetupRow');
    if (!inSetup || !acc.length) { row.style.display = 'none'; row.textContent = ''; return; }
    row.textContent = '';
    var lab = document.createElement('span'); lab.className = 'mf-sub-label'; lab.textContent = 'Fee setup'; row.appendChild(lab);
    acc.forEach(function (t) {
      var o = q('mftab-' + t), c = document.createElement('button');
      c.type = 'button'; c.className = 'mf-sub' + (t === cur ? ' active' : ''); c.textContent = o.textContent;
      c.onclick = function () { switchFeeTab(t); };
      row.appendChild(c);
    });
    row.style.display = 'flex';
  }
  function wrap(name) {
    var f = window[name];
    if (typeof f !== 'function' || f.__feeGroup) return;
    var w = function () { var r = f.apply(this, arguments); try { sync(); } catch (e) { /* never break the fee screen */ } return r; };
    w.__feeGroup = true; window[name] = w;
  }
  wrap('switchFeeTab'); wrap('initManageFeeView');
  try { inject(); } catch (e) { /* ignore */ }
  window.__feeTabsGroup = { sync: sync, SETUP: SETUP };
})();
