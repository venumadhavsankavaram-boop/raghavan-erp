/* Full data export (Admin Tools, under "Full Data Backup"): one button that downloads a ZIP of plain CSV files, one per table, to open in Excel.
   Admin only (the server refuses anyone else and refuses "view as"). Passwords, photos and login secrets are never included.
   Presentation only: this file asks the server for the ZIP and saves it. It changes no data. */
(function(){
  const $ = id => document.getElementById(id);
  const toast = m => { try{ showToast(m); }catch(e){} };
  const CARD = 'dataExportCard';
  function html(){
    return `<h4>📤 Export my data to Excel</h4>
      <p style="font-size:0.78rem; color:var(--ink-soft); margin:6px 0 14px;">Download a copy of the school's records as simple spreadsheet files (one per list: students, staff, fees, attendance, marks and more), packed in one ZIP. Open them in Excel or Google Sheets, or keep them if you ever change software. Passwords, photos and login secrets are not included. This is a copy to read; to restore the system, use the Backup above.</p>
      <button class="btn btn-primary btn-sm" id="dataExportBtn">Download my data (ZIP)</button>
      <button class="btn btn-sm" type="button" id="dataExportCheck" style="margin-left:6px;">What will be included?</button>
      <div id="dataExportOut" style="margin-top:12px; font-size:0.8rem;"></div>`;
  }
  async function check(){
    const out = $('dataExportOut'); if(out) out.textContent = 'Checking…';
    try{
      const r = await fetch('/api/data-export/summary'); const j = await r.json().catch(() => ({}));
      if(!r.ok) throw new Error(j.error || 'Could not check.');
      const top = j.tables.filter(t => t.rows > 0).sort((a, b) => b.rows - a.rows).slice(0, 8).map(t => t.name.replace(/_/g, ' ') + ' (' + t.rows.toLocaleString('en-IN') + ')').join(', ');
      if(out) out.innerHTML = '<b>' + j.tables.length + ' lists</b> with <b>' + j.totalRows.toLocaleString('en-IN') + ' records</b>, plus ' + j.settingsCount + ' settings and lists. Biggest: ' + top + '.';
    }catch(e){ if(out) out.textContent = e.message; }
  }
  async function download(){
    const btn = $('dataExportBtn'), out = $('dataExportOut'); if(!btn) return;
    const old = btn.textContent; btn.disabled = true; btn.textContent = 'Preparing…';
    try{
      const r = await fetch('/api/data-export/download');
      if(!r.ok){ const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Could not prepare the export.'); }
      const rows = Number(r.headers.get('X-Export-Rows')) || 0, tables = Number(r.headers.get('X-Export-Tables')) || 0;
      const blob = await r.blob();
      if(!tables || blob.size < 300) throw new Error('the file came out empty, nothing was downloaded');
      const cd = r.headers.get('Content-Disposition') || '', m = /filename="([^"]+)"/.exec(cd);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = m ? m[1] : 'school-data-export.zip';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Export downloaded: ' + tables + ' lists, ' + rows.toLocaleString('en-IN') + ' records.');
      if(out) out.innerHTML = '<b style="color:var(--teal);">✓ Saved</b> — ' + tables + ' lists, ' + rows.toLocaleString('en-IN') + ' records (' + (blob.size / 1048576).toFixed(1) + ' MB). It holds private details of students and staff, so keep it safe and do not share it.';
    }catch(e){ toast('Could not export (' + e.message + ').'); if(out) out.textContent = e.message; }
    finally{ btn.disabled = false; btn.textContent = old; }
  }
  function inject(){
    const anchor = $('backupDownloadBtn'); if(!anchor || $(CARD)) return;
    const card = anchor.closest('.profile-card'); if(!card || !card.parentNode) return;
    const c = document.createElement('div'); c.className = 'profile-card'; c.id = CARD; c.style.cssText = 'max-width:480px; margin-bottom:24px;'; c.innerHTML = html();
    card.parentNode.insertBefore(c, card.nextSibling);
    $('dataExportBtn').onclick = download; $('dataExportCheck').onclick = check;
  }
  function boot(){
    if(typeof MutationObserver === 'undefined') return;
    let t = null;
    new MutationObserver(() => { if(t) return; t = setTimeout(() => { t = null; try{ inject(); }catch(e){} }, 150); }).observe(document.body, { childList: true, subtree: true });
    inject();
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
