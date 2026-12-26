/* Parent downloads: a parent can save a COPY of a fee receipt or a marks card as a PDF (browser "Save as PDF").
   Parent logins stay view-only everywhere else. Each copy asks the server for a code first (the server re-checks that the
   receipt / marks really belong to this child, that the Admin switch is ON, and that the receipt is not cancelled) and the
   code is printed at the bottom of every page. Staff can type the code in "Parent Downloads" (Manage Students) to see what
   the school's records say, so a doctored copy is easy to spot. Admin has two ON/OFF switches there (receipts, marks cards). */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };
  const isParent = () => { try{ return !!currentUser && (currentUser.role === 'Student' || currentUser.role === 'Parent'); }catch(e){ return false; } };
  const S = { settings: null, at: 0 };

  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined, credentials: 'include' });
    const j = await r.json().catch(() => ({}));
    if(!r.ok){ const e = new Error(j.error || 'Something went wrong.'); e.status = r.status; e.body = j; throw e; }
    return j;
  }
  // Fails CLOSED: if the switch cannot be read, no download button is shown.
  async function load(force){
    if(!force && S.settings && Date.now() - S.at < 60000) return S.settings;
    try{ S.settings = (await api('GET', '/api/parent-downloads/settings')).settings; }catch(e){ S.settings = { receipt: false, marks: false }; }
    S.at = Date.now();
    return S.settings;
  }

  // The copy opens inside the page (phones block pop-ups). The footer with the code is added to the document itself, so it is on every printed page.
  function footerHtml(code, when){
    const d = new Date(when || Date.now());
    const txt = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    return `<div style="position:fixed;left:0;right:0;bottom:0;padding:3px 8px;background:#fff;border-top:1px solid #999;font:10px Arial,sans-serif;color:#333;text-align:center">Parent copy downloaded from the school portal on ${esc(txt)} &middot; Code <b>${esc(code)}</b> &middot; The school can check this code against its records.</div>`;
  }
  function showCopy(title, docHtml, code, when){
    const html = String(docHtml).replace(/<\/body>/i, footerHtml(code, when) + '</body>');
    const old = $('pdlOverlay'); if(old) old.remove();
    const ov = document.createElement('div'); ov.id = 'pdlOverlay';
    ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,20,35,.72);display:flex;flex-direction:column;';
    ov.innerHTML = `<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 14px;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.2);">
        <b style="font-size:.95rem;">${esc(title)}</b>
        <span style="display:flex;gap:8px;"><button class="btn btn-primary btn-sm" id="pdlSave">⬇️ Download PDF</button><button class="btn btn-ghost btn-sm" id="pdlClose">✕ Close</button></span>
      </div><p style="margin:0;padding:6px 14px;background:#fff8e1;font-size:.78rem;color:#5d4037;">Tap <b>Download PDF</b>, then choose <b>Save as PDF</b> as the printer. The code at the bottom lets the school check this copy.</p><iframe id="pdlFrame" style="flex:1;border:0;background:#fff;width:100%;"></iframe>`;
    document.body.appendChild(ov);
    const fr = $('pdlFrame'); fr.srcdoc = html;
    $('pdlClose').onclick = () => ov.remove();
    $('pdlSave').onclick = () => { try{ fr.contentWindow.focus(); fr.contentWindow.print(); }catch(e){ toast('Your browser would not open the save window. Try Chrome.'); } };
  }

  async function issue(kind, ref){
    try{ return await api('POST', '/api/parent-downloads/issue', { kind, ref }); }
    catch(e){ toast(e.message); return null; }
  }

  async function downloadReceipt(receiptNo){
    const s = typeof myProfileStudent === 'function' ? myProfileStudent() : null;
    if(!s || !receiptNo) return;
    await ensureDataLoaded('payments', loadPaymentsData);
    const recs = payments.filter(p => p.receiptNo === receiptNo && p.studentId === s.id && !p.voided);
    if(!recs.length){ toast('This receipt is not available.'); return; }
    const got = await issue('receipt', receiptNo); if(!got) return;
    const d = frcBuildData(recs); if(!d){ toast('Could not prepare this receipt.'); return; }
    d.signer = 'School Office';
    const doc = frcDocHtml(d).replace('</head>', '<style>.bar{display:none!important}</style></head>');
    showCopy('Receipt ' + receiptNo, doc, got.code, got.date);
  }
  async function downloadMarks(examId){
    const s = typeof myProfileStudent === 'function' ? myProfileStudent() : null;
    const exam = examDefs.find(e => e.id === examId);
    if(!s || !exam) return;
    const template = reportTemplates.find(t => t.isDefault) || reportTemplates[0];
    if(!template){ toast('No report template is set up yet - ask the office.'); return; }
    const got = await issue('marks', examId); if(!got) return;
    const logoEl = document.querySelector('.sb-brand img');
    const doc = `<html><head><title>Marks Card - ${esc(s.lastName)} ${esc(s.firstName)}</title><style>${reportCardPrintCss()}</style></head><body>${reportCardPageHtml(s, exam, logoEl ? logoEl.src : '', template)}</body></html>`;
    showCopy(exam.name + ' - Marks Card', doc, got.code, got.date);
  }
  window.pdlDownloadReceipt = downloadReceipt;
  window.pdlDownloadMarks = downloadMarks;

  /* ---- Fees tab: a button on every live receipt row of the fee history (the rows are drawn a moment later, so watch for them) ---- */
  function paintReceiptButtons(root){
    if(!S.settings || !S.settings.receipt) return;
    root.querySelectorAll('.fyh-rec tbody tr').forEach(tr => {
      if(tr.dataset.pdl || tr.classList.contains('hv-void')) return;
      const cells = tr.children; if(cells.length < 6) return;
      const no = (cells[1].textContent || '').trim();
      if(!no || no === '—' || cells[5].querySelector('button') || cells[5].textContent.trim()) return;   // voided / refunded rows carry a badge, not a button
      tr.dataset.pdl = '1';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'fyh-link'; b.textContent = '⬇️ Download';
      b.onclick = () => downloadReceipt(no);
      cells[5].appendChild(b);
    });
  }
  function watch(body){
    if(!body || body.__pdlWatch) return; body.__pdlWatch = true;
    const run = () => paintReceiptButtons(body);
    new MutationObserver(run).observe(body, { childList: true, subtree: true });
    run();
  }
  function wrapFees(){
    if(typeof renderMyFeesTab !== 'function') return;
    const orig = renderMyFeesTab;
    renderMyFeesTab = function(body, s){
      const r = orig.apply(this, arguments);
      if(isParent() && body){ body.__pdlWatch = false; load().then(() => watch(body)); }
      return r;
    };
  }
  /* ---- Marks tab: a Download button next to "View Marks Card" ---- */
  function paintMarksButtons(body){
    body.querySelectorAll('button[onclick^="printMyReportCard("]').forEach(b => {
      if(b.dataset.pdl) return; b.dataset.pdl = '1';
      const m = /printMyReportCard\('([^']+)'\)/.exec(b.getAttribute('onclick') || ''); if(!m) return;
      const d = document.createElement('button'); d.type = 'button'; d.className = 'btn btn-ghost btn-sm'; d.style.marginLeft = '6px'; d.textContent = '⬇️ Download';
      d.onclick = () => downloadMarks(m[1]);
      b.insertAdjacentElement('afterend', d);
    });
  }
  function wrapMarks(){
    if(typeof renderMyMarksTab !== 'function') return;
    const orig = renderMyMarksTab;
    renderMyMarksTab = function(body, s){
      const r = orig.apply(this, arguments);
      // Other modules re-draw this tab a moment later (exam release, revised marks), which wipes anything added
      // right after the first draw. So watch the tab and paint the buttons again whenever it changes.
      if(isParent() && body && !body.__pdlMarksWatch) load().then(st => {
        if(!st.marks || body.__pdlMarksWatch) return; body.__pdlMarksWatch = true;
        const run = () => paintMarksButtons(body);
        new MutationObserver(run).observe(body, { childList: true, subtree: true });
        run();
      });
      return r;
    };
  }

  /* ---- Staff: Parent Downloads (Manage Students): check a code; Admin: the two switches ---- */
  function when(t){ const d = new Date(t); return Number.isFinite(d.getTime()) ? d.toLocaleString('en-IN') : String(t || ''); }
  async function openTool(){
    const st = await load(true);
    let canSwitch = false; try{ canSwitch = !!(await api('GET', '/api/parent-downloads/settings')).canSwitch; }catch(e){}
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML = `<div style="background:var(--surface,#fff);color:var(--text,#222);max-width:560px;width:100%;border-radius:14px;padding:18px;max-height:90vh;overflow:auto">
      <h3 style="margin:0 0 8px">Parent Downloads</h3>
      <p style="font-size:.82rem;opacity:.8;margin:0 0 10px">Parents can save a copy of a fee receipt or a marks card. Every copy has a code at the bottom. Type it here to see what the school's records say.</p>
      <label>Code on the copy<br><input id="pdlCode" placeholder="DL-XXXXXXXX-XXXXXX" style="width:100%;text-transform:uppercase" maxlength="22"></label>
      <div style="margin:8px 0"><button class="btn btn-primary btn-sm" id="pdlCheck">Check</button></div>
      <div id="pdlOut" style="font-size:.9rem;margin-bottom:10px"></div>
      ${canSwitch ? `<hr><b>Admin switches</b>
        <label style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" id="pdlSwR" ${st.receipt ? 'checked' : ''}> Parents can download fee receipts</label>
        <label style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" id="pdlSwM" ${st.marks ? 'checked' : ''}> Parents can download marks cards</label>` : ''}
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn btn-ghost" id="pdlX">Close</button>${canSwitch ? '<button class="btn btn-primary" id="pdlSaveSw">Save switches</button>' : ''}</div></div>`;
    document.body.appendChild(wrap);
    $('pdlX').onclick = () => wrap.remove();
    $('pdlCheck').onclick = async () => {
      const out = $('pdlOut'); out.textContent = 'Checking...';
      try{
        const j = await api('GET', '/api/parent-downloads/verify?code=' + encodeURIComponent($('pdlCode').value.trim()));
        let line = `<div style="background:#e8f5e9;border-radius:8px;padding:8px"><b>Genuine download.</b> ${j.kind === 'receipt' ? 'Receipt' : 'Marks card'} <b>${esc(j.ref)}</b> for <b>${esc(j.student)}</b> (${esc(j.className || '')} ${esc(j.section || '')}), taken ${esc(when(j.takenOn))}${j.takenBy ? ' by login ' + esc(j.takenBy) : ''}.`;
        if(j.receipt) line += `<br>School records: receipt dated ${esc(j.receipt.date || '-')}, live total <b>₹${Number(j.receipt.liveTotal || 0).toLocaleString('en-IN')}</b>${j.receipt.cancelled ? ' - <b style="color:#b3261e">this receipt has since been cancelled</b>' : ''}. Compare with the copy.`;
        out.innerHTML = line + '</div>';
      }catch(e){ out.innerHTML = `<div style="background:#fdecea;border-radius:8px;padding:8px;color:#b3261e">${esc(e.message)}</div>`; }
    };
    if(canSwitch) $('pdlSaveSw').onclick = async () => {
      try{ const j = await api('PUT', '/api/parent-downloads/settings', { receipt: $('pdlSwR').checked, marks: $('pdlSwM').checked }); S.settings = j.settings; S.at = Date.now(); toast('Saved.'); wrap.remove(); }
      catch(e){ toast(e.message); }
    };
  }
  window.openParentDownloads = openTool;

  function boot(){ try{ wrapFees(); wrapMarks(); }catch(e){ console.warn('parent-downloads', e); } }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
