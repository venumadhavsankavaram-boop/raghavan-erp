/* ============================================================================
   Pay fees by UPI (school QR) with office verification
   * Parent / student: "Pay by UPI" on the Fees tab. Shows the school QR and UPI ID, then the parent sends the 12-digit UTR,
     date, amount and (optionally required) a screenshot. NOTHING is marked paid until the office has seen the money in the bank.
   * Admin / Principal / Accountant: "UPI Payments" page. Check each claim, paste the bank statement to match UTRs and amounts
     automatically, approve (a normal fee receipt is issued) or reject with a reason the parent sees.
   * Admin / Principal: settings (UPI ID, QR image, ON/OFF, screenshot rule) and the UPI charge rule with its change history.
   ========================================================================== */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const role = () => { try { return currentUser ? currentUser.role : ''; } catch(e){ return ''; } };
  const isParent = () => ['Student', 'Parent'].includes(role());
  const isStaff = () => ['Admin', 'Principal', 'Accountant'].includes(role());
  const isMgr = () => ['Admin', 'Principal'].includes(role());
  // Telugu for the parent-facing screens: follows the portal's language switch. Staff screens stay in English.
  const tx = (en, te) => { try { return (typeof window.portalLang === 'function' && window.portalLang() === 'te') ? te : en; } catch(e){ return en; } };
  const toast = m => { try{ showToast(m); }catch(e){ console.log(m); } };
  const money = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const today = () => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  const dmy = v => { if(!v) return ''; const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  const dt = v => { if(!v) return ''; const d = new Date(v); if(isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  async function api(method, url, body){
    const r = await fetch(url, { method, credentials: 'include', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    let j = null; try{ j = await r.json(); }catch(e){}
    if(!r.ok){ const err = new Error((j && j.error) || 'Something went wrong'); err.status = r.status; err.data = j; throw err; }
    return j;
  }
  function calcCharge(fee, c, onDate){
    c = c || {}; fee = Number(fee) || 0;
    if(!c.mode || c.mode === 'none' || fee <= 0) return 0;
    if(c.effectiveFrom && onDate && String(onDate) < c.effectiveFrom) return 0;
    if(Number(c.freeUpTo) > 0 && fee <= Number(c.freeUpTo)) return 0;
    let v = c.mode === 'percent' ? fee * (Number(c.percent) || 0) / 100 : (Number(c.flat) || 0);
    if(Number(c.min) > 0) v = Math.max(v, Number(c.min));
    if(Number(c.max) > 0) v = Math.min(v, Number(c.max));
    return Math.round(v * 100) / 100;
  }
  /*SHOT_PARSE_START*/
  // Reads the words OCR found in a payment screenshot. It only SUGGESTS; the parent still checks and confirms, and the office still matches the UTR with the bank.
  function parseShotText(text, expectedTotal){
    const t = String(text || '').replace(/[Oo](?=\d{3})/g, '0');
    const cands = []; const re = /\d{12,}/g; let m;
    while((m = re.exec(t))){ if(m[0].length !== 12) continue; const before = t.slice(Math.max(0, m.index - 40), m.index).toLowerCase(); cands.push({ v: m[0], key: /(utr|upi\s*(ref|transaction|txn)|ref(erence)?\s*(no|number|id)|transaction\s*id|txn)/.test(before) }); }
    const keyed = cands.filter(c => c.key); const pool = keyed.length ? keyed : cands;
    const uniq = Array.from(new Set(pool.map(c => c.v)));
    const utr = uniq.length === 1 ? uniq[0] : '';
    const amounts = []; const ar = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/gi;
    while((m = ar.exec(t))){ const v = Number(m[1].replace(/,/g, '')); if(v > 0 && !amounts.includes(v)) amounts.push(v); }
    const low = t.toLowerCase();
    const failed = /(payment|transaction)?\s*(failed|declined|unsuccessful|not successful|reversed)/.test(low) && !/(successful|success|completed|paid to)/.test(low.replace(/not successful|unsuccessful/g, ''));
    let amountOk = !(expectedTotal > 0) || !amounts.length ? null : amounts.some(a => Math.abs(a - expectedTotal) < 0.01);
    // The rupee sign is often misread as a letter; if no amount was found that way, look for the expected amount's digits themselves.
    if(amountOk === null && expectedTotal > 0){ const whole = Math.round(expectedTotal) === expectedTotal ? String(expectedTotal) : expectedTotal.toFixed(2); const withCommas = Number(expectedTotal).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: whole.includes('.') ? 2 : 0 }); const flat = t.replace(/\s/g, ''); if(flat.includes(withCommas) || flat.includes(whole)) amountOk = true; }
    // Date: "29 Dec 2026", "Dec 29, 2026", "29/12/2026" or "29-12-2026". Only a real date that is not in the future and not older than 60 days is used.
    const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    let date = ''; const iso = (y, mo, d) => { const dt = new Date(Date.UTC(y, mo - 1, d)); if(dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return ''; const nowUtc = Date.now() + 5.5 * 3600000; const diff = (nowUtc - dt.getTime()) / 86400000; return diff >= -0.01 && diff <= 61 ? y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0') : ''; };
    let dm = /(\d{1,2})\s*(?:st|nd|rd|th)?[\s,\-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,\-]+(20\d{2})/i.exec(t); if(dm) date = iso(+dm[3], MON[dm[2].toLowerCase()], +dm[1]);
    if(!date){ dm = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})/i.exec(t); if(dm) date = iso(+dm[3], MON[dm[1].toLowerCase()], +dm[2]); }
    if(!date){ dm = /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2})/.exec(t); if(dm) date = iso(+dm[3], +dm[2], +dm[1]); }
    return { utr, many: uniq.length > 1, amounts, amountOk, failed, date };
  }
  /*SHOT_PARSE_END*/
  let ocrLoading = null;
  function loadOcr(){
    if(window.Tesseract) return Promise.resolve(window.Tesseract);
    if(!ocrLoading) ocrLoading = new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'; sc.onload = () => ok(window.Tesseract); sc.onerror = () => { ocrLoading = null; no(new Error('ocr')); }; document.head.appendChild(sc); });
    return ocrLoading;
  }
  async function ocrRead(dataUrl){
    const T = await loadOcr(); const w = await T.createWorker('eng');
    try{ const r = await w.recognize(dataUrl); return (r && r.data && r.data.text) || ''; } finally { try{ await w.terminate(); }catch(e){} }
  }
  const FLAGS = { no_screenshot: 'No screenshot', older_payment: 'Payment is a few days old', amount_differs: 'Amount differs from fee + charge', similar_claim: 'Similar claim already exists',
    same_amount_recorded: 'Same amount already recorded that day', many_claims: 'Many claims in 7 days' };
  const STATUS = { submitted: ['Waiting for the office', '#8a5a00', '#fff3d6'], approved: ['Paid and receipted', '#17703a', '#e1f5e8'], rejected: ['Could not be matched', '#b3261e', '#fde4e1'], cancelled: ['Withdrawn', '#556', '#eceff5'] };
  const STATUS_TE = { submitted: 'ఆఫీసు చూడాలి', approved: 'చెల్లింపు పూర్తి', rejected: 'సరిపోలలేదు', cancelled: 'వెనక్కి తీసుకున్నారు' };
  // The office picks a rejection reason from a short list; a Telugu parent sees it in Telugu (any extra detail the office typed stays as written).
  const REASON_TE = { 'UTR not found in the bank account': 'మీ UTR మా బ్యాంక్ ఖాతాలో కనిపించలేదు', 'Amount in bank is different': 'బ్యాంక్‌లో ఉన్న మొత్తం వేరుగా ఉంది', 'Payment was made to a different account': 'చెల్లింపు వేరే ఖాతాకు వెళ్లింది', 'Wrong or unreadable reference': 'రిఫరెన్స్ నంబర్ తప్పు, లేదా స్పష్టంగా లేదు', 'Other': 'ఇతర కారణం' };
  const reasonText = r => { r = String(r || ''); const i = r.indexOf(' — '); const head = i < 0 ? r : r.slice(0, i), rest = i < 0 ? '' : r.slice(i); return tx(r, (REASON_TE[head] || head) + rest); };
  const chip = s => { const x = STATUS[s] || [s, '#556', '#eceff5']; const label = isParent() ? tx(x[0], STATUS_TE[s] || x[0]) : x[0]; return `<span class="up-chip" style="color:${x[1]};background:${x[2]}">${esc(label)}</span>`; };

  function css(){
    if($('upCss')) return;
    const s = document.createElement('style'); s.id = 'upCss';
    s.textContent = `
      .up-ov{position:fixed;inset:0;z-index:99990;background:rgba(20,16,50,.65);display:flex;align-items:center;justify-content:center;padding:12px;}
      .up-box{background:#fff;border-radius:18px;max-width:560px;width:100%;max-height:94vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 30px 80px -20px rgba(0,0,0,.55);}
      .up-head{padding:14px 18px;background:linear-gradient(135deg,#0f4c81,#1c7ed6);color:#fff;display:flex;justify-content:space-between;gap:10px;align-items:center;font-weight:700;}
      .up-head button{background:transparent;border:0;color:#fff;font-size:1.4rem;cursor:pointer;line-height:1;}
      .up-body{padding:14px 18px;overflow:auto;flex:1;} .up-foot{padding:12px 18px;border-top:1px solid #eef1f7;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;background:#fbfcff;}
      .up-btn{border:0;border-radius:11px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer;font-size:.9rem;background:#eef1f7;color:#334;} .up-btn.go{background:#17703a;color:#fff;} .up-btn.bl{background:#1c7ed6;color:#fff;} .up-btn.no{background:#fde4e1;color:#b3261e;} .up-btn:disabled{opacity:.5;cursor:not-allowed;}
      .up-card{background:#fff;border:1px solid var(--border,#e3e8f3);border-radius:16px;padding:14px 16px;margin-bottom:14px;}
      .up-card h3{margin:0 0 10px;font-size:1.02rem;color:var(--navy,#14325c);display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;}
      .up-chip{font-weight:700;font-size:.74rem;padding:3px 10px;border-radius:999px;white-space:nowrap;display:inline-block;}
      .up-line{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid #dfe5f1;border-radius:11px;margin-bottom:6px;} .up-line span{flex:1;font-size:.9rem;} .up-line input[type=number]{width:110px;padding:6px;border:1px solid #cfd6e6;border-radius:8px;font:inherit;}
      .up-sum{background:#f4f7fd;border-radius:12px;padding:10px 12px;margin:10px 0;font-size:.92rem;} .up-sum div{display:flex;justify-content:space-between;padding:2px 0;} .up-sum .t{font-weight:800;font-size:1.08rem;border-top:1px dashed #b9c4dc;margin-top:4px;padding-top:6px;}
      .up-qr{text-align:center;margin:8px 0;} .up-qr img{max-width:230px;width:100%;border:1px solid #e3e8f3;border-radius:12px;padding:6px;background:#fff;}
      .up-id{display:flex;gap:6px;align-items:center;justify-content:center;flex-wrap:wrap;font-weight:700;margin:6px 0;} .up-id code{background:#eef4ff;padding:5px 10px;border-radius:8px;font-size:.98rem;}
      .up-warn{background:#fff6e0;border:1px solid #f0d28a;color:#6b4a00;border-radius:11px;padding:9px 11px;font-size:.84rem;line-height:1.45;margin:8px 0;}
      .up-ok{background:#e8f6ee;border:1px solid #b7e0c5;color:#14572f;border-radius:11px;padding:9px 11px;font-size:.84rem;margin:8px 0;}
      .up-f{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;} .up-f label{display:block;font-size:.78rem;color:#667;margin-bottom:3px;} .up-f input,.up-f select,.up-f textarea{width:100%;box-sizing:border-box;padding:9px;border:1px solid #cfd6e6;border-radius:10px;font:inherit;}
      .up-tbl{width:100%;border-collapse:collapse;font-size:.86rem;} .up-tbl th,.up-tbl td{text-align:left;padding:8px 6px;border-top:1px solid #eef1f7;vertical-align:top;} .up-tbl th{font-size:.72rem;color:#667;text-transform:uppercase;} .up-tbl th,.up-tbl td{font-family:'Poppins','Noto Sans Telugu','Nirmala UI','Gautami',sans-serif;letter-spacing:normal;word-break:break-word;}
      .up-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px;} .up-tile{background:#f4f7fd;border-radius:12px;padding:10px 12px;} .up-tile b{display:block;font-size:1.3rem;color:#14325c;} .up-tile span{font-size:.78rem;color:#667;}
      .up-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;} .up-flag{display:inline-block;background:#fde8d0;color:#8a4300;border-radius:8px;padding:2px 8px;font-size:.72rem;font-weight:600;margin:2px 3px 0 0;}
      .up-mt{font-size:.74rem;font-weight:700;border-radius:8px;padding:2px 8px;} .up-mt.m{background:#e1f5e8;color:#17703a;} .up-mt.d{background:#fff3d6;color:#8a5a00;} .up-mt.n{background:#fde4e1;color:#b3261e;}
      .up-note{font-size:.82rem;color:#667;line-height:1.45;} .up-shot{max-width:100%;max-height:300px;border-radius:10px;border:1px solid #dfe5f1;margin-top:6px;}
    `;
    document.head.appendChild(s);
  }
  function modal(title, bodyHtml, footHtml){
    css(); closeModal();
    const o = document.createElement('div'); o.className = 'up-ov'; o.id = 'upModal';
    o.innerHTML = `<div class="up-box"><div class="up-head"><span>${esc(title)}</span><button type="button" id="upX" aria-label="Close">×</button></div><div class="up-body">${bodyHtml}</div><div class="up-foot">${footHtml || ''}</div></div>`;
    document.body.appendChild(o); $('upX').onclick = closeModal; return o;
  }
  function closeModal(){ const o = $('upModal'); if(o) o.remove(); }

  /* ===================================================================== PARENT SIDE ===== */
  let pset = null, pmine = [];
  async function loadParent(){
    try{ pset = await api('GET', '/api/upi/settings'); }catch(e){ pset = { enabled: false }; }
    try{ pmine = pset.enabled ? await api('GET', '/api/upi/mine') : []; }catch(e){ pmine = []; }
  }
  function mineHtml(){
    if(!pmine.length) return '';
    return `<table class="up-tbl"><thead><tr><th>${tx('Sent', 'పంపినది')}</th><th>${tx('Amount', 'మొత్తం')}</th><th>UTR</th><th>${tx('Status', 'స్టేటస్')}</th></tr></thead><tbody>${pmine.slice(0, 8).map(c => `<tr><td>${dt(c.createdAt)}</td><td>${money(c.paidTotal)}</td><td>${esc(c.utr)}</td>
      <td>${chip(c.status)}${c.status === 'approved' ? `<div class="up-note">${tx('Receipt', 'రసీదు')} ${esc((c.receiptNos || []).join(', '))}</div>` : ''}${c.status === 'rejected' ? `<div class="up-note" style="color:#b3261e">${esc(reasonText(c.rejectReason))}</div>` : ''}
      ${c.status === 'submitted' ? `<div><a href="#" data-cancel="${esc(c.id)}" style="font-size:.78rem">${tx('Withdraw', 'వెనక్కి తీసుకోండి')}</a></div>` : ''}</td></tr>`).join('')}</tbody></table>`;
  }
  // "Pick up where you stopped": the payment a parent has started (what she chose to pay and the amount) is remembered on her phone for 3 days,
  // so if she pays in the UPI app and leaves, she can come back to the Fees page and only has to add the screenshot.
  const draftKey = s => 'upiDraft:' + s.id;
  function loadDraft(s){ try{ const d = JSON.parse(localStorage.getItem(draftKey(s)) || 'null'); if(!d || !Array.isArray(d.lines) || !d.lines.length) return null; if(Date.now() - d.at > 3 * 86400000){ clearDraft(s); return null; } return d; }catch(e){ return null; } }
  function saveDraft(s, d){ try{ localStorage.setItem(draftKey(s), JSON.stringify(d)); }catch(e){} }
  function clearDraft(s){ try{ localStorage.removeItem(draftKey(s)); }catch(e){} }
  async function mountParentCard(body, s){
    if(!body || !s || !isParent()) return;
    css(); await loadParent();
    if(!pset || !pset.enabled || !body.isConnected) return;
    let card = body.querySelector('#upParentCard'); if(card) card.remove();
    card = document.createElement('div'); card.id = 'upParentCard'; card.className = 'up-card';
    const chg = pset.charge && pset.charge.mode !== 'none' ? `<div class="up-note">${tx('A ' + esc(pset.charge.label || 'UPI charge') + ' applies to UPI payments' + (pset.charge.freeUpTo ? ' above ' + money(pset.charge.freeUpTo) : '') + (pset.charge.reason ? ' (' + esc(pset.charge.reason) + ')' : '') + '. You will see it before you pay.', 'UPI చెల్లింపులకు ' + esc(pset.charge.label || 'UPI charge') + ' ఉంటుంది' + (pset.charge.freeUpTo ? ' (' + money(pset.charge.freeUpTo) + ' కంటే ఎక్కువ అయితే)' : '') + (pset.charge.reason ? ' (' + esc(pset.charge.reason) + ')' : '') + '. చెల్లించే ముందే అది మీకు కనిపిస్తుంది.')}</div>` : '';
    const dr = loadDraft(s);
    const drHtml = dr ? `<div class="up-warn" id="upDraft" style="margin:0 0 10px"><b>⏳ ${tx('Payment in progress', 'చెల్లింపు పూర్తి కాలేదు')}</b><br>${tx('You started a payment of <b>' + money(dr.total) + '</b> on ' + dmy(new Date(dr.at).toISOString().slice(0, 10)) + '. If you have already paid, add your payment screenshot to finish.', 'మీరు ' + dmy(new Date(dr.at).toISOString().slice(0, 10)) + ' న <b>' + money(dr.total) + '</b> చెల్లింపు మొదలుపెట్టారు. ఇప్పటికే చెల్లించి ఉంటే, పూర్తి చేయడానికి స్క్రీన్‌షాట్ జత చేయండి.')}
      <div style="margin-top:8px"><button class="up-btn go" id="upContinue">${tx('Continue: add screenshot', 'కొనసాగించండి: స్క్రీన్‌షాట్ జత చేయండి')}</button> <a href="#" id="upDiscard" style="font-size:.8rem;margin-left:8px">${tx('I did not pay: discard', 'నేను చెల్లించలేదు: తొలగించండి')}</a></div></div>` : '';
    card.innerHTML = drHtml + `<h3><span>📲 ${tx('Pay by UPI', 'UPI ద్వారా చెల్లించండి')}</span><button class="up-btn bl" id="upPayBtn">${tx('Pay by UPI', 'UPI ద్వారా చెల్లించండి')}</button></h3>
      <div class="up-note">${pset.qr ? tx('Scan the school QR with any UPI app', 'పాఠశాల QR ను ఏదైనా UPI యాప్‌తో స్కాన్ చేయండి') : tx('Pay to the school UPI ID with any UPI app', 'పాఠశాల UPI ID కి ఏదైనా UPI యాప్ ద్వారా చెల్లించండి')}${tx(', then send us the payment reference (UTR). The office checks the bank and issues your receipt.', ', తర్వాత పేమెంట్ రిఫరెన్స్ నంబర్ (UTR) మాకు పంపండి. ఆఫీసు బ్యాంక్‌లో చూసి మీ రసీదు ఇస్తుంది.')}</div>${chg}
      ${pmine.length ? `<div style="margin-top:10px"><b style="font-size:.9rem">${tx('My UPI payments', 'నా UPI చెల్లింపులు')}</b>${mineHtml()}</div>` : ''}`;
    body.insertBefore(card, body.firstChild);
    $('upPayBtn').onclick = () => openPay(s);
    const shared = await takeShared();
    if(shared){
      let d = dr, rows = [];
      if(!d){ try{ rows = computePendingFeeRows(s).pendingRows; }catch(e){} if(rows.length){ const lines = rows.map(r => ({ type: r.type, key: r.key, label: r.label, amount: Math.round((r.outstanding + r.lateFee) * 100) / 100 })); d = { at: Date.now(), refCode: newRef(), total: Math.round(lines.reduce((t, l) => t + l.amount, 0) * 100) / 100, lines }; } }
      if(d){ sharedShot = shared; openPay(s, d); } else toast(tx('There are no pending fees, so this screenshot was not used.', 'చెల్లించవలసిన ఫీజులు లేవు, అందుకే ఈ స్క్రీన్‌షాట్ ఉపయోగించలేదు.'));
    }
    if(dr){ $('upContinue').onclick = () => openPay(s, dr); $('upDiscard').onclick = ev => { ev.preventDefault(); if(!confirm(tx('Discard this started payment? Only do this if you did not pay.', 'ఈ మొదలుపెట్టిన చెల్లింపును తొలగించాలా? మీరు చెల్లించకపోతేనే ఇలా చేయండి.'))) return; clearDraft(s); mountParentCard(body, s); }; }
    card.querySelectorAll('[data-cancel]').forEach(a => a.onclick = async ev => {
      ev.preventDefault(); if(!confirm(tx('Withdraw this payment? Only do this if you have not actually paid.', 'ఈ చెల్లింపును వెనక్కి తీసుకోవాలా? మీరు నిజంగా డబ్బు కట్టకపోతేనే ఇలా చేయండి.'))) return;
      try{ await api('POST', '/api/upi/claims/' + a.dataset.cancel + '/cancel'); toast(tx('Withdrawn.', 'వెనక్కి తీసుకున్నారు.')); mountParentCard(body, s); }catch(e){ toast(e.message); }
    });
  }
  const newRef = () => 'RF' + Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
  // "Share to the app": after paying, the parent screenshots in her UPI app, taps Share and picks this app. The service worker (sw.js) keeps the picture
  // in the 'upi-share' cache and opens the app with ?upiShare=1; here we pick it up and go straight to the screenshot step with it loaded.
  let sharedShot = null;
  async function takeShared(){
    try{
      if(!window.caches) return null;
      const c = await caches.open('upi-share'); const hit = await c.match('/__shared-shot'); if(!hit) return null;
      const b = await hit.blob(); await c.delete('/__shared-shot');
      try{ if(/upiShare/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash); }catch(e){}
      return b && b.size ? b : null;
    }catch(e){ return null; }
  }
  function openPay(s, draft){
    let rows = []; if(!draft){ try{ rows = computePendingFeeRows(s).pendingRows; }catch(e){} }
    if(!draft && !rows.length){ toast(tx('There are no pending fees to pay.', 'చెల్లించవలసిన ఫీజులు ఏవీ లేవు.')); return; }
    const refCode = draft ? draft.refCode : newRef();
    const items = draft ? draft.lines.map(l => ({ type: l.type, key: l.key, label: l.label, due: l.amount, on: true, amount: l.amount })) : rows.map(r => ({ type: r.type, key: r.key, label: r.label, due: Math.round((r.outstanding + r.lateFee) * 100) / 100, on: true, amount: Math.round((r.outstanding + r.lateFee) * 100) / 100 }));
    modal(tx('Pay by UPI', 'UPI ద్వారా చెల్లించండి'), `<div id="upStep"></div>`, '');
    const state = { step: 1, shot: '' };
    const sel = () => items.filter(i => i.on && i.amount > 0);
    const fee = () => Math.round(sel().reduce((t, i) => t + i.amount, 0) * 100) / 100;
    const chargeNow = () => calcCharge(fee(), pset.charge, today());
    function step1(){
      $('upStep').innerHTML = `<div class="up-note" style="margin-bottom:8px">${tx('All your pending fees are selected. Just press Next.', 'మీ బాకీ ఫీజులన్నీ ఎంచుకున్నాం. తదుపరి నొక్కండి.')}</div>
        <div class="up-sum" id="upSum"></div>
        <details style="margin-top:6px"><summary style="cursor:pointer;font-size:.86rem;color:#1c7ed6">${tx('Pay only some fees, or a part amount', 'కొన్ని ఫీజులు లేదా కొంత మొత్తం మాత్రమే చెల్లించాలా?')}</summary>
        ${items.map((i, n) => `<div class="up-line"><input type="checkbox" data-c="${n}" ${i.on ? 'checked' : ''}><span>${esc(i.label)}<br><small style="color:#667">${tx('Due', 'బాకీ')} ${money(i.due)}</small></span><input type="number" min="1" max="${i.due}" step="0.01" data-a="${n}" value="${i.amount}"></div>`).join('')}</details>`;
      document.querySelector('#upModal .up-foot').innerHTML = `<button class="up-btn" id="upCancel">${tx('Cancel', 'రద్దు చేయండి')}</button><button class="up-btn bl" id="upNext">${tx('Next', 'తదుపరి')}</button>`;
      $('upCancel').onclick = closeModal;
      const sum = () => {
        const f = fee(), c = chargeNow();
        $('upSum').innerHTML = `<div><span>${tx('Fee', 'ఫీజు')}</span><b>${money(f)}</b></div>${c ? `<div><span>${esc(pset.charge.label || 'UPI charge')}</span><b>${money(c)}</b></div>` : ''}<div class="t"><span>${tx('Amount to pay', 'చెల్లించవలసిన మొత్తం')}</span><span>${money(f + c)}</span></div>`;
        $('upNext').disabled = f <= 0;
      };
      document.querySelectorAll('#upStep [data-c]').forEach(x => x.onchange = () => { items[x.dataset.c].on = x.checked; sum(); });
      document.querySelectorAll('#upStep [data-a]').forEach(x => x.oninput = () => { const i = items[x.dataset.a]; let v = Number(x.value); if(!(v > 0)) v = 0; if(v > i.due) v = i.due; i.amount = Math.round(v * 100) / 100; sum(); });
      $('upNext').onclick = () => { state.step = 2; step2(); };
      sum();
    }
    function step2(){
      const total = Math.round((fee() + chargeNow()) * 100) / 100;
      saveDraft(s, { at: Date.now(), refCode, total, lines: sel().map(i => ({ type: i.type, key: i.key, label: i.label, amount: i.amount })) });
      // The school's own QR link (bank-signed, no amount) works like scanning the printed QR. A home-made link to a merchant UPI ID is often refused by GPay / PhonePe / Paytm.
      const link = pset.qrLink ? pset.qrLink : 'upi://pay?pa=' + encodeURIComponent(pset.upiId || '') + '&pn=' + encodeURIComponent(pset.payeeName || '') + '&am=' + total.toFixed(2) + '&cu=INR&tn=' + encodeURIComponent('School fee ' + refCode);
      // Optional (Admin switch, default OFF): a link that carries the amount so the parent does not type it. It is not the bank-signed QR link, so some apps may refuse it; the normal button stays next to it.
      const amtLink = 'upi://pay?pa=' + encodeURIComponent(pset.upiId || '') + '&pn=' + encodeURIComponent(pset.payeeName || '') + '&am=' + total.toFixed(2) + '&cu=INR&tr=' + encodeURIComponent(refCode) + '&tn=' + encodeURIComponent('School fee ' + refCode);
      const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
      // With a QR image but no QR link the old home-made link is not offered (it is what failed for a parent); the parent uses Save QR instead.
      const showLink = mobile && (pset.qrLink || (pset.upiId && !pset.qr));
      $('upStep').innerHTML = `<div class="up-sum"><div class="t"><span>${tx('Pay exactly', 'ఖచ్చితంగా ఇంత చెల్లించండి')}</span><span>${money(total)}</span></div></div>
        <div style="text-align:center;margin-top:8px"><button class="up-btn" id="upCopyAmt">${tx('Copy amount', 'మొత్తం కాపీ చేయండి')} ${money(total)}</button></div>
        ${showLink && pset.autoAmount ? `<div style="text-align:center;margin-top:8px"><a class="up-btn bl" style="display:inline-block;text-decoration:none" href="${esc(amtLink)}">${tx('Open my UPI app with ' + money(total) + ' filled in', money(total) + ' నింపిన నా UPI యాప్ తెరవండి')}</a><div class="up-note" style="margin-top:6px">${tx('If your app refuses this one, use the normal button below.', 'మీ యాప్ దీన్ని అంగీకరించకపోతే, కింద ఉన్న సాధారణ బటన్ వాడండి.')}</div></div>` : ''}
        ${showLink ? `<div style="text-align:center;margin-top:8px"><a class="up-btn bl" style="display:inline-block;text-decoration:none" href="${esc(link)}">${tx('Open my UPI app', 'నా UPI యాప్ తెరవండి')}</a>${pset.qrLink ? `<div class="up-note" style="margin-top:6px">${tx('Your UPI app will ask for the amount: type <b>' + money(total) + '</b>.', 'మీ UPI యాప్ మొత్తం అడుగుతుంది: <b>' + money(total) + '</b> అని టైప్ చేయండి.')}</div>` : ''}</div>` : ''}
        ${pset.qr ? `<div class="up-qr"><img src="${pset.qr}" alt="School UPI QR"></div>` : ''}
        ${pset.upiId ? `<div class="up-id">UPI ID: <code id="upIdTxt">${esc(pset.upiId)}</code><button class="up-btn" id="upCopy">${tx('Copy', 'కాపీ')}</button></div>` : ''}
        ${pset.payeeName ? `<div class="up-note" style="text-align:center">${tx('Name', 'పేరు')}: <b>${esc(pset.payeeName)}</b></div>` : ''}
        <div class="up-warn">${tx('In the UPI remarks write <b>' + refCode + '</b> (it helps the office find your payment). After paying, note the <b>12-digit UTR / reference number</b> from your UPI app, then press "I have paid".', 'UPI లో రిమార్క్స్ (remarks) దగ్గర <b>' + refCode + '</b> రాయండి (మీ చెల్లింపును ఆఫీసు సులభంగా కనుక్కోవడానికి). చెల్లించిన తర్వాత మీ UPI యాప్‌లో కనిపించే <b>12 అంకెల UTR / రిఫరెన్స్ నంబర్</b> ను గమనించి, "నేను చెల్లించాను" నొక్కండి.')}</div>
        ${pset.instructions ? `<div class="up-note">${esc(pset.instructions)}</div>` : ''}
        ${pset.qr ? `<div class="up-note" style="margin-top:10px"><b>${tx('Paying from this same phone?', 'ఇదే ఫోన్ నుండి చెల్లిస్తున్నారా?')}</b> ${tx('Some apps (for example Google Pay) can refuse a QR picked from the gallery, especially for bigger amounts. If that happens, use the <b>Open my UPI app</b> button above, or type the UPI ID. ', 'కొన్ని యాప్‌లు (ఉదా: Google Pay) గ్యాలరీ నుండి ఎంచుకున్న QR ను, ముఖ్యంగా పెద్ద మొత్తాలకు, తిరస్కరించవచ్చు. అప్పుడు పైన ఉన్న <b>నా UPI యాప్ తెరవండి</b> బటన్ వాడండి, లేదా UPI ID టైప్ చేయండి. ')}${tx('You cannot scan a QR shown on your own screen. Press <b>Save QR</b>, then open GPay / PhonePe / Paytm, choose <b>Scan</b> and pick the saved picture from your gallery. Or scan this screen with another phone.', 'మీ స్వంత స్క్రీన్‌పై ఉన్న QR ను స్కాన్ చేయలేరు. <b>Save QR</b> నొక్కి, GPay / PhonePe / Paytm తెరిచి, <b>Scan</b> ఎంచుకుని గ్యాలరీ నుండి ఆ ఫోటోను ఎంచుకోండి. లేదా మరో ఫోన్‌తో ఈ స్క్రీన్‌ను స్కాన్ చేయండి.')}</div>
          <div style="text-align:center;margin-top:6px"><a class="up-btn" style="display:inline-block;text-decoration:none" href="${pset.qr}" download="School-fee-QR.jpg">${tx('Save QR', 'QR సేవ్ చేయండి')}</a></div>` : ''}
        <div class="up-note" style="margin-top:10px">${tx('If the payment fails, do not pay again and again: wait a few minutes, check your bank balance, and ask the school office. If money was cut but it failed here, send the UTR from your UPI app to the office.', 'చెల్లింపు విఫలమైతే మళ్లీ మళ్లీ చెల్లించకండి: కొన్ని నిమిషాలు ఆగి, బ్యాంక్ బ్యాలెన్స్ చూసి, స్కూల్ ఆఫీసును అడగండి. డబ్బు కట్ అయి ఇక్కడ విఫలమైతే మీ UPI యాప్‌లోని UTR ను ఆఫీసుకు పంపండి.')}</div>`;
      document.querySelector('#upModal .up-foot').innerHTML = `<button class="up-btn" id="upBack">${tx('Back', 'వెనక్కి')}</button><button class="up-btn go" id="upPaid">${tx('I have paid', 'నేను చెల్లించాను')}</button>`;
      $('upBack').onclick = step1; $('upPaid').onclick = () => { state.step = 3; step3(total); };
      // When the parent comes back from the UPI app, take them straight to the "add screenshot" step.
      const goBack = () => { if(document.visibilityState === 'visible' && state.left && state.step === 2 && $('upModal')){ document.removeEventListener('visibilitychange', goBack); state.step = 3; step3(total); } };
      document.querySelectorAll('#upStep a[href^="upi:"]').forEach(openLink => openLink.addEventListener('click', () => { state.left = true; document.addEventListener('visibilitychange', goBack); }));
      const ca = $('upCopyAmt'); if(ca) ca.onclick = () => { try{ navigator.clipboard.writeText(total.toFixed(2)); toast(tx('Amount copied: paste it in your UPI app', 'మొత్తం కాపీ అయింది: మీ UPI యాప్‌లో పేస్ట్ చేయండి')); }catch(e){ toast(tx('Type ' + total.toFixed(2), total.toFixed(2) + ' టైప్ చేయండి')); } };
      const cp = $('upCopy'); if(cp) cp.onclick = () => { try{ navigator.clipboard.writeText(pset.upiId); toast(tx('Copied', 'కాపీ అయింది')); }catch(e){} };
    }
    function step3(total){
      $('upStep').innerHTML = `<div class="up-ok" style="font-size:.95rem"><b>${tx('Last step', 'చివరి దశ')}</b><br>${tx('Add the screenshot of your successful payment. We will read the details for you.', 'మీ విజయవంతమైన చెల్లింపు స్క్రీన్‌షాట్ జత చేయండి. వివరాలను మేమే చదువుతాం.')}</div>
        <label class="up-btn bl" style="display:block;text-align:center;margin:12px 0;font-size:1.02rem;padding:14px">📷 ${tx('Add payment screenshot', 'చెల్లింపు స్క్రీన్‌షాట్ జత చేయండి')}<input type="file" id="upShot" accept="image/*" style="display:none"></label>
        <div id="upShotPrev"></div>
        <div id="upConfirm" class="up-sum" style="display:none"></div>
        <div style="text-align:center"><a href="#" id="upShowManual" style="font-size:.84rem">${tx('No screenshot? Type the details instead', 'స్క్రీన్‌షాట్ లేదా? వివరాలను టైప్ చేయండి')}</a></div>
        <div id="upManual" style="display:none;margin-top:10px">
          <div class="up-warn">${tx('The office matches the UTR and amount with the bank. A wrong or made-up number is rejected.', 'ఆఫీసు UTR, మొత్తాన్ని బ్యాంక్‌తో సరిచూస్తుంది. తప్పు నంబర్ తిరస్కరించబడుతుంది.')}</div>
          <div class="up-f">
            <div><label>${tx('UTR / reference (12 digits)', 'UTR / రిఫరెన్స్ నంబర్ (12 అంకెలు)')}</label><input id="upUtr" inputmode="numeric" maxlength="14" placeholder="e.g. 412345678901"></div>
            <div><label>${tx('Total amount you paid (₹)', 'మీరు చెల్లించిన మొత్తం (₹)')}</label><input id="upAmt" type="number" step="0.01" value="${total}"></div>
            <div><label>${tx('Date paid', 'చెల్లించిన తేదీ')}</label><input id="upDate" type="date" value="${today()}" max="${today()}"></div>
            <div><label>${tx('Time (optional)', 'సమయం (ఐచ్ఛికం)')}</label><input id="upTime" type="time"></div>
          </div>
          <div style="margin-top:10px"><label class="up-note">${tx('Note (optional)', 'గమనిక (ఐచ్ఛికం)')}</label><input id="upNote" maxlength="300" style="width:100%;box-sizing:border-box;padding:9px;border:1px solid #cfd6e6;border-radius:10px;font:inherit"></div>
        </div>
        <div class="up-note" style="margin-top:10px">${tx('By pressing Send you confirm that the money has left your account and the details are from your UPI app.', 'పంపు నొక్కడం ద్వారా మీ ఖాతా నుండి డబ్బు వెళ్లిందని, వివరాలు మీ UPI యాప్ నుండే అని నిర్ధారిస్తున్నారు.')}</div>
        <div id="upErr" style="color:#b3261e;font-size:.86rem;margin-top:8px"></div>`;
      document.querySelector('#upModal .up-foot').innerHTML = `<button class="up-btn" id="upBack2">${tx('Back', 'వెనక్కి')}</button><button class="up-btn go" id="upSend">${tx('Send to school', 'స్కూల్‌కు పంపండి')}</button>`;
      $('upBack2').onclick = step2;
      const showManual = () => { $('upManual').style.display = 'block'; $('upShowManual').style.display = 'none'; };
      $('upShowManual').onclick = ev => { ev.preventDefault(); showManual(); };
      const confirmCard = h => { const c = $('upConfirm'); c.style.display = 'block'; c.innerHTML = h; };
      const onShot = async f => { state.shot = ''; $('upShotPrev').innerHTML = ''; $('upConfirm').style.display = 'none'; $('upErr').textContent = ''; if(!f) return;
        try{ state.shot = await compress(f); $('upShotPrev').innerHTML = `<img class="up-shot" src="${state.shot}"><div class="up-note" id="upOcr"></div>`; }catch(e){ $('upErr').textContent = tx('Could not read that picture.', 'ఆ ఫోటోను చదవలేకపోయాం.'); return; }
        // Automatic help: read the UTR, amount and date from the screenshot on the parent's own phone. The office still verifies with the bank.
        const note = $('upOcr'); const say = (h, ok) => { if(note){ note.style.color = ok === false ? '#b3261e' : ok ? '#14572f' : '#667'; note.innerHTML = h; } };
        const mine = state.shot;
        if(await mostlyBlank(state.shot)){ say(tx('This picture is <b>blank (black)</b>. Some phones black out payment screens. Please take the screenshot again, or type the details below.', 'ఈ చిత్రం <b>ఖాళీగా (నల్లగా)</b> ఉంది. కొన్ని ఫోన్లు చెల్లింపు స్క్రీన్‌ను నల్లగా చూపిస్తాయి. మళ్లీ స్క్రీన్‌షాట్ తీయండి, లేదా కింద వివరాలు టైప్ చేయండి.'), false); showManual(); return; }
        say(tx('Reading your screenshot… (the first time can take up to a minute)', 'మీ స్క్రీన్‌షాట్ చదువుతున్నాం… (మొదటిసారి ఒక నిమిషం పట్టవచ్చు)'));
        try{
          const big = await compress(f, 2000, true); const txt = await ocrRead(big); if(state.shot !== mine) return;
          const r = parseShotText(txt, Number($('upAmt').value));
          if(r.failed){ say(tx('This screenshot looks like a <b>failed</b> payment. Please add the screenshot of a successful payment.', 'ఈ స్క్రీన్‌షాట్ <b>విఫలమైన</b> చెల్లింపులా ఉంది. విజయవంతమైన చెల్లింపు స్క్రీన్‌షాట్ జత చేయండి.'), false); return; }
          if(r.utr){
            $('upUtr').value = r.utr; if(r.date) $('upDate').value = r.date; say('', true);
            confirmCard(`<div style="font-weight:700;color:#14572f">✓ ${tx('We read your payment', 'మీ చెల్లింపు వివరాలు చదివాం')}</div>
              <div><span>${tx('Amount', 'మొత్తం')}</span><b>${money(Number($('upAmt').value))}</b></div><div><span>UTR</span><b>${esc(r.utr)}</b></div><div><span>${tx('Date', 'తేదీ')}</span><b>${esc(dmy($('upDate').value))}</b></div>
              ${r.amountOk === false ? `<div style="color:#b3261e;display:block">${tx('The amount in the picture looks different from ' + money(Number($('upAmt').value)) + '. Please check, or press the link below to correct.', 'చిత్రంలోని మొత్తం ' + money(Number($('upAmt').value)) + ' కంటే వేరుగా ఉంది. దయచేసి చూడండి, లేదా కింది లింక్‌తో సరిచేయండి.')}</div>` : ''}
              <div style="display:block;text-align:center"><a href="#" id="upFix" style="font-size:.82rem">${tx('Something wrong? Correct it', 'తప్పు ఉందా? సరిచేయండి')}</a></div>`);
            $('upFix').onclick = e2 => { e2.preventDefault(); showManual(); };
            if(r.amountOk === false) showManual();
          } else { say(r.many ? tx('Could not pick the right number from the picture.', 'చిత్రం నుండి సరైన నంబర్‌ను గుర్తించలేకపోయాం.') : tx('Could not read the UTR from the picture.', 'చిత్రం నుండి UTR చదవలేకపోయాం.'), false); showManual(); $('upErr').textContent = tx('Please type the 12-digit UTR from your UPI app.', 'మీ UPI యాప్‌లోని 12 అంకెల UTR ను టైప్ చేయండి.'); }
        }catch(e){ say('', null); showManual(); $('upErr').textContent = tx('Could not read the picture automatically. Please type the 12-digit UTR from your UPI app.', 'చిత్రాన్ని ఆటోమేటిక్‌గా చదవలేకపోయాం. మీ UPI యాప్‌లోని 12 అంకెల UTR ను టైప్ చేయండి.'); }
      };
      $('upShot').onchange = ev => onShot(ev.target.files[0]);
      if(sharedShot){ const b = sharedShot; sharedShot = null; onShot(b); }
      $('upSend').onclick = async () => {
        const err = $('upErr'); err.textContent = '';
        const utr = $('upUtr').value.replace(/\s+/g, '');
        if(!/^\d{12}$/.test(utr)){ if(!state.shot) { err.textContent = tx('Please add your payment screenshot first.', 'ముందు మీ చెల్లింపు స్క్రీన్‌షాట్ జత చేయండి.'); return; } $('upManual').style.display = 'block'; $('upShowManual').style.display = 'none'; err.textContent = tx('The UTR must be exactly 12 digits.', 'UTR సరిగ్గా 12 అంకెలు ఉండాలి.'); return; }
        if(pset.requireScreenshot && !state.shot){ err.textContent = tx('Please attach the screenshot.', 'దయచేసి స్క్రీన్‌షాట్ జత చేయండి.'); return; }
        const btn = $('upSend'); btn.disabled = true;
        try{
          await api('POST', '/api/upi/claims', { studentId: s.id, lines: sel().map(i => ({ type: i.type, key: i.key, label: i.label, amount: i.amount })), utr, paidTotal: Number($('upAmt').value), paidOn: $('upDate').value,
            paidTime: $('upTime').value, note: $('upNote').value, screenshot: state.shot || undefined, refCode });
          clearDraft(s);
          modal(tx('Sent', 'పంపబడింది'), `<div class="up-ok">${tx('<b>Thank you.</b> Your payment has been sent to the school office. Your receipt will appear here after they confirm it in the bank, usually within one working day.', '<b>ధన్యవాదాలు.</b> మీ చెల్లింపు వివరాలు పాఠశాల ఆఫీసుకు పంపబడ్డాయి. వారు బ్యాంక్‌లో చూసి నిర్ధారించిన తర్వాత మీ రసీదు ఇక్కడ కనిపిస్తుంది. సాధారణంగా ఒక పని దినంలో అవుతుంది.')}</div>`, `<button class="up-btn go" id="upDone">${tx('OK', 'సరే')}</button>`);
          $('upDone').onclick = () => { closeModal(); const b = document.getElementById('myProfileBody'); if(b) mountParentCard(b, s); };
        }catch(e){ err.textContent = e.message; btn.disabled = false; }
      };
    }
    if(draft){ state.step = 3; step3(draft.total); } else step1();
  }
  // maxSide: longest side in pixels. keepSize: do not shrink the file size (used for reading text, which needs a bigger, sharper picture than the one that is stored).
  function compress(file, maxSide, keepSize){
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = reject;
      fr.onload = () => { const img = new Image(); img.onerror = reject; img.onload = () => {
        const max = maxSide || 1100, k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height); // white behind transparent PNG screenshots (they would turn black)
        cx.drawImage(img, 0, 0, c.width, c.height); let q = keepSize ? .85 : .7, out = c.toDataURL('image/jpeg', q); while(!keepSize && out.length > 450000 && q > .3){ q -= .1; out = c.toDataURL('image/jpeg', q); } resolve(out); };
        img.src = fr.result; };
      fr.readAsDataURL(file);
    });
  }
  // True when a picture is (almost) all one dark colour: some phones black out payment screens when a screenshot is taken.
  function mostlyBlank(dataUrl){
    return new Promise(resolve => { const img = new Image(); img.onerror = () => resolve(false); img.onload = () => {
      try{ const c = document.createElement('canvas'); c.width = 40; c.height = 40; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 40, 40); const d = x.getImageData(0, 0, 40, 40).data; let sum = 0, sq = 0, n = d.length / 4;
        for(let i = 0; i < d.length; i += 4){ const v = d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11; sum += v; sq += v * v; } const mean = sum / n; resolve(mean < 12 && (sq / n - mean * mean) < 40); }catch(e){ resolve(false); } };
      img.src = dataUrl; });
  }

  /* ===================================================================== STAFF PAGE ===== */
  let data = null, set = null, tab = 'submitted', matchMap = {}, stmt = '', q = '';
  function ensureShell(){
    if(!isStaff()) return; css();
    const dash = $('view-dashboard');
    if(dash && !$('view-upiclaims')){ const v = document.createElement('div'); v.id = 'view-upiclaims'; v.style.display = 'none'; dash.parentNode.insertBefore(v, dash); }
    const anchor = $('navManageFee');
    if(anchor && !$('navUpiClaims')){
      const b = document.createElement('button'); b.className = 'sb-link'; b.id = 'navUpiClaims'; b.setAttribute('onclick', "switchView('upiclaims')");
      b.innerHTML = '<span class="sb-icon-wrap"><svg class="sb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h1"/></svg></span> UPI Payments';
      anchor.insertAdjacentElement('afterend', b);
    }
  }
  async function loadStaff(){
    try{ data = await api('GET', '/api/upi/claims?status=' + (tab === 'settings' ? 'submitted' : tab)); }catch(e){ data = null; toast(e.message); }
    try{ set = await api('GET', '/api/upi/settings'); }catch(e){ set = null; }
  }
  async function renderStaff(){
    const v = $('view-upiclaims'); if(!v) return;
    await loadStaff();
    const c = (data && data.counts) || {}, n = k => (c[k] ? c[k].n : 0); try{ badge(n('submitted')); lastWaiting = n('submitted'); titleCount(n('submitted')); }catch(e){}
    v.innerHTML = `<div class="topbar"><div><h1>UPI Payments</h1><p style="margin:0;color:#667">Parents pay with the school QR and send the UTR. Check each one against the bank, then approve to issue the receipt.</p></div></div>
      ${set && !set.enabled ? `<div class="up-warn">UPI payment is <b>OFF</b>. Parents cannot see it yet.${isMgr() ? ' Open the Settings tab to add the QR and UPI ID and switch it on.' : ''}</div>` : ''}
      <div class="up-tiles"><div class="up-tile"><b>${n('submitted')}</b><span>Waiting to verify (${money(c.submitted ? c.submitted.amt : 0)})</span></div>
        <div class="up-tile"><b>${data ? data.today.n : 0}</b><span>Approved today (${money(data ? data.today.fee : 0)})</span></div>
        <div class="up-tile"><b>${money(data ? data.today.charge : 0)}</b><span>UPI charges today</span></div><div class="up-tile"><b>${money(data ? data.monthCharge : 0)}</b><span>UPI charges this month</span></div></div>
      <div class="up-row" id="upTabs">${[['submitted', 'To verify'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Withdrawn']].map(([k, l]) => `<button class="btn ${tab === k ? 'btn-primary' : 'btn-secondary'}" data-t="${k}">${l}</button>`).join('')}
        <button class="btn ${tab === 'settings' ? 'btn-primary' : 'btn-secondary'}" data-t="settings">Settings and charge</button></div>
      <div id="upPage"></div>`;
    v.querySelectorAll('#upTabs [data-t]').forEach(b => b.onclick = () => { tab = b.dataset.t; renderStaff(); });
    if(tab === 'settings') renderSettings(); else renderClaims();
  }
  function matchState(c){
    const m = matchMap[c.id]; if(!m) return '';
    return m.state === 'matched' ? '<span class="up-mt m">✔ Bank matched</span>' : m.state === 'amount_differs' ? `<span class="up-mt d">Amount differs in bank (${esc(m.amounts.map(money).join(', '))})</span>` : '<span class="up-mt n">UTR not found in statement</span>';
  }
  function renderClaims(){
    const p = $('upPage'); if(!data){ p.innerHTML = '<div class="up-card">Could not load. Please try again.</div>'; return; }
    const rows = data.claims.filter(c => !q || (c.studentName + ' ' + c.utr + ' ' + c.admissionNo + ' ' + c.refCode).toLowerCase().indexOf(q.toLowerCase()) >= 0);
    p.innerHTML = `${tab === 'submitted' ? `<div class="up-card"><h3>Match with the bank statement</h3>
        <div class="up-note">Open the SBI statement (or net banking), copy the recent credit lines and paste them here, or load the CSV. The page looks for each 12-digit UTR and checks the amount.</div>
        <textarea id="upStmt" rows="4" style="width:100%;box-sizing:border-box;margin-top:8px;padding:9px;border:1px solid #cfd6e6;border-radius:10px;font:inherit" placeholder="Paste statement lines here">${esc(stmt)}</textarea>
        <div class="up-row" style="margin-top:8px"><input type="file" id="upCsv" accept=".csv,.txt"><button class="btn btn-primary" id="upMatch">Match now</button><button class="btn btn-secondary" id="upBulk">Approve all matched</button></div></div>` : ''}
      <div class="up-row"><input id="upQ" placeholder="Search name, UTR, admission no." value="${esc(q)}" style="padding:8px;border:1px solid #d6dcea;border-radius:10px;font:inherit;min-width:240px"></div>
      <div class="up-card" style="overflow-x:auto"><table class="up-tbl"><thead><tr><th>Student</th><th>Paid</th><th>UTR / Ref</th><th>Date</th><th>Checks</th><th></th></tr></thead><tbody>
      ${rows.length ? rows.map(c => `<tr><td><b>${esc(c.studentName)}</b><div class="up-note">${esc(c.className)} ${esc(c.section)} · ${esc(c.userName)}</div></td>
        <td><b>${money(c.paidTotal)}</b><div class="up-note">Fee ${money(c.feeAmount)}${c.chargeAmount ? ' + charge ' + money(c.chargeAmount) : ''}</div></td>
        <td>${esc(c.utr)}<div class="up-note">${esc(c.refCode)}</div></td><td>${dmy(c.paidOn)} ${esc(c.paidTime)}<div class="up-note">Sent ${dt(c.createdAt)}</div></td>
        <td>${matchState(c)}${c.flags.map(f => `<span class="up-flag">${esc(FLAGS[f] || f)}</span>`).join('')}${c.status !== 'submitted' ? `<div class="up-note">${chip(c.status)} ${esc(c.reviewedBy)}${c.receiptNos && c.receiptNos.length ? '<br>Receipt ' + esc(c.receiptNos.join(', ')) : ''}${c.rejectReason ? '<br>' + esc(c.rejectReason) : ''}</div>` : ''}</td>
        <td style="white-space:nowrap">${c.status === 'submitted' ? `<button class="btn btn-primary btn-sm" data-ap="${esc(c.id)}">Review</button>` : `<button class="btn btn-secondary btn-sm" data-vw="${esc(c.id)}">Details</button>`}</td></tr>`).join('') : '<tr><td colspan="6" style="text-align:center;color:#667;padding:20px">Nothing here.</td></tr>'}
      </tbody></table></div>`;
    $('upQ').oninput = ev => { q = ev.target.value; renderClaims(); const i = $('upQ'); i.focus(); i.setSelectionRange(q.length, q.length); };
    p.querySelectorAll('[data-ap]').forEach(b => b.onclick = () => openReview(data.claims.find(c => c.id === b.dataset.ap)));
    p.querySelectorAll('[data-vw]').forEach(b => b.onclick = () => openDetails(data.claims.find(c => c.id === b.dataset.vw)));
    if($('upMatch')){
      $('upCsv').onchange = ev => { const f = ev.target.files[0]; if(!f) return; const r = new FileReader(); r.onload = () => { $('upStmt').value = String(r.result || ''); }; r.readAsText(f); };
      $('upMatch').onclick = () => { stmt = $('upStmt').value; runMatch(); renderClaims(); };
      $('upBulk').onclick = bulkApprove;
    }
  }
  function runMatch(){
    matchMap = {}; const lines = stmt.split(/\r?\n/);
    data.claims.forEach(c => {
      const hit = lines.filter(l => l.indexOf(c.utr) >= 0); if(!hit.length){ matchMap[c.id] = { state: 'not_found', amounts: [] }; return; }
      const amts = []; hit.forEach(l => (l.replace(c.utr, ' ').replace(/\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?/g, ' ').match(/\d[\d,]*(?:\.\d{1,2})?/g) || []).forEach(x => { const v = Number(x.replace(/,/g, '')); if(v > 0 && !amts.includes(v)) amts.push(v); }));
      matchMap[c.id] = { state: amts.some(a => Math.abs(a - c.paidTotal) < 0.01) ? 'matched' : 'amount_differs', amounts: amts };
    });
    const m = Object.values(matchMap); toast(`${m.filter(x => x.state === 'matched').length} matched, ${m.filter(x => x.state !== 'matched').length} need a look.`);
  }
  async function bulkApprove(){
    const ids = data.claims.filter(c => c.status === 'submitted' && matchMap[c.id] && matchMap[c.id].state === 'matched');
    if(!ids.length){ toast('Match the statement first. Nothing matched yet.'); return; }
    if(!confirm(`Approve ${ids.length} matched payment(s)? Receipts will be issued and parents notified. Payments whose amount differs from fee + charge will be skipped.`)) return;
    let ok = 0, skip = 0;
    for(const c of ids){ try{ await api('POST', '/api/upi/claims/' + c.id + '/approve', { bankMatch: 'matched', receivedTotal: c.paidTotal }); ok++; }catch(e){ skip++; } }
    toast(`${ok} approved${skip ? ', ' + skip + ' skipped (open them one by one)' : ''}.`); renderStaff();
  }
  function lineText(c){ return c.lines.map(l => `${esc(l.label)} ${money(l.amount)}`).join(', '); }
  function openDetails(c){
    modal('Payment details', `<div><b>${esc(c.studentName)}</b> · ${esc(c.className)} ${esc(c.section)}<br>${lineText(c)}<br>Paid ${money(c.paidTotal)} · UTR ${esc(c.utr)}</div>
      <div class="up-note" style="margin-top:8px">${(c.history || []).map(h => `${dt(h.at)} · ${esc(h.by)} · ${esc(h.what)}`).join('<br>')}</div><div id="upShotBox"></div>`, `<button class="up-btn" id="upC">Close</button>`);
    $('upC').onclick = closeModal; if(c.hasShot) loadShot(c.id);
  }
  async function loadShot(id){ try{ const j = await api('GET', '/api/upi/claims/' + id + '/screenshot'); const b = $('upShotBox'); if(b) b.innerHTML = `<img class="up-shot" src="${j.image}">`; }catch(e){} }
  function openReview(c){
    const m = matchMap[c.id], single = c.lines.length === 1, matched = m && m.state === 'matched';
    modal('Verify payment', `<div><b>${esc(c.studentName)}</b> · ${esc(c.className)} ${esc(c.section)} · Adm ${esc(c.admissionNo)}<br>${lineText(c)}</div>
      <div class="up-sum"><div><span>Fee</span><b>${money(c.feeAmount)}</b></div><div><span>UPI charge</span><b>${money(c.chargeAmount)}</b></div><div class="t"><span>Parent says paid</span><span>${money(c.paidTotal)}</span></div></div>
      <div>UTR <b>${esc(c.utr)}</b> · ${dmy(c.paidOn)} ${esc(c.paidTime)} · Ref ${esc(c.refCode)}</div>
      <div style="margin:6px 0">${matchState(c)} ${c.flags.map(f => `<span class="up-flag">${esc(FLAGS[f] || f)}</span>`).join('')}</div>
      ${c.note ? `<div class="up-note">Parent note: ${esc(c.note)}</div>` : ''}<div id="upShotBox">${c.hasShot ? '<div class="up-note">Loading screenshot…</div>' : '<div class="up-warn">No screenshot attached.</div>'}</div>
      <div class="up-f" style="margin-top:10px">${single ? `<div><label>Fee amount to credit (₹)</label><input id="rvCredit" type="number" step="0.01" value="${c.feeAmount}"></div>` : ''}<div><label>Money received in bank (₹)</label><input id="rvRecv" type="number" step="0.01" value="${c.paidTotal}"></div></div>
      ${matched ? '' : `<label style="display:flex;gap:8px;margin-top:10px;font-size:.86rem"><input type="checkbox" id="rvSeen"><span>I have seen this credit (this UTR and amount) in the SBI account.</span></label>`}
      <label id="rvDiffW" style="display:none;gap:8px;margin-top:8px;font-size:.86rem"><input type="checkbox" id="rvDiff"><span>The money received differs from fee + charge. Accept the difference.</span></label>
      <div id="rvErr" style="color:#b3261e;font-size:.86rem;margin-top:8px"></div>`,
      `<button class="up-btn no" id="rvRej">Reject</button><button class="up-btn" id="rvC">Close</button><button class="up-btn go" id="rvOk">Approve and issue receipt</button>`);
    if(c.hasShot) loadShot(c.id);
    $('rvC').onclick = closeModal;
    $('rvRej').onclick = () => openReject(c);
    $('rvOk').onclick = async () => {
      const err = $('rvErr'); err.textContent = '';
      if(!matched && !$('rvSeen').checked){ err.textContent = 'Please confirm you have seen the credit in the bank.'; return; }
      const body = { bankMatch: matched ? 'matched' : (m && m.state) || 'manual', seenInBank: matched ? true : $('rvSeen').checked, receivedTotal: Number($('rvRecv').value), acceptDifference: $('rvDiff').checked };
      if(single) body.creditAmount = Number($('rvCredit').value);
      $('rvOk').disabled = true;
      try{ const r = await api('POST', '/api/upi/claims/' + c.id + '/approve', body); closeModal(); toast('Approved. Receipt ' + (r.receiptNos || []).join(', ')); renderStaff(); }
      catch(e){ err.textContent = e.message; if(e.data && e.data.needsAccept) $('rvDiffW').style.display = 'flex'; $('rvOk').disabled = false; }
    };
  }
  function openReject(c){
    modal('Reject payment', `<div class="up-note">The parent will see this reason.</div><div class="up-f" style="margin-top:8px"><div><label>Reason</label><select id="rjSel"><option>UTR not found in the bank account</option><option>Amount in bank is different</option><option>Payment was made to a different account</option><option>Wrong or unreadable reference</option><option>Other</option></select></div>
      <div><label>More detail (optional)</label><input id="rjTxt" maxlength="200"></div></div><div id="rjErr" style="color:#b3261e;font-size:.86rem;margin-top:8px"></div>`, `<button class="up-btn" id="rjC">Back</button><button class="up-btn no" id="rjGo">Reject</button>`);
    $('rjC').onclick = () => openReview(c);
    $('rjGo').onclick = async () => {
      const reason = $('rjSel').value + ($('rjTxt').value.trim() ? ' — ' + $('rjTxt').value.trim() : '');
      try{ await api('POST', '/api/upi/claims/' + c.id + '/reject', { reason, bankMatch: (matchMap[c.id] || {}).state || '' }); closeModal(); toast('Rejected.'); renderStaff(); }catch(e){ $('rjErr').textContent = e.message; }
    };
  }
  function renderSettings(){
    const p = $('upPage'); if(!set){ p.innerHTML = '<div class="up-card">Could not load.</div>'; return; }
    const mg = isMgr(), c = set.charge || {}, dis = mg ? '' : 'disabled';
    p.innerHTML = `<div class="up-card"><h3>School UPI account</h3>${checkHtml(set)}${mg ? '' : '<div class="up-note">Only the Admin or Principal can change these.</div>'}
      <label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" id="stOn" ${set.enabled ? 'checked' : ''} ${dis}> <b>Let parents pay by UPI (ON/OFF)</b></label>
      <div class="up-f"><div><label>UPI ID (e.g. school@sbi)</label><input id="stId" value="${esc(set.upiId)}" ${dis}></div><div><label>Name shown to parents</label><input id="stNm" value="${esc(set.payeeName)}" ${dis}></div>
        <div><label>Accept payments up to (days old)</label><input id="stAge" type="number" min="1" max="60" value="${set.maxAgeDays || 10}" ${dis}></div></div>
      <div style="margin-top:10px"><label class="up-note">QR image (from the SBI merchant QR / YONO app)</label><input type="file" id="stQr" accept="image/*" ${dis}><div id="stQrPrev">${set.qr ? `<img src="${set.qr}" style="max-width:180px;margin-top:6px;border:1px solid #e3e8f3;border-radius:10px">` : ''}</div></div>
      <div style="margin-top:10px"><label class="up-note">QR payment link <b>(important)</b>. Scan your printed QR with the phone camera or a QR reader app; it shows a link starting with <b>upi://pay?pa=</b>. Paste that whole link here. Then the "Open my UPI app" button works exactly like scanning the QR. Without it, parents on one phone must save the QR and scan it from the gallery.</label><input id="stQl" value="${esc(set.qrLink || '')}" placeholder="upi://pay?pa=..." style="width:100%;box-sizing:border-box;padding:9px;border:1px solid #cfd6e6;border-radius:10px;font:inherit" ${dis}><div class="up-note" id="stQlMsg"></div></div>
      <div style="margin-top:10px"><label class="up-note">Instructions for parents (optional)</label><textarea id="stIns" rows="2" maxlength="600" style="width:100%;box-sizing:border-box;padding:9px;border:1px solid #cfd6e6;border-radius:10px;font:inherit" ${dis}>${esc(set.instructions)}</textarea></div>
      <label style="display:flex;gap:8px;margin-top:10px;align-items:center"><input type="checkbox" id="stShot" ${set.requireScreenshot ? 'checked' : ''} ${dis}> Parents must attach a payment screenshot</label>
      <label style="display:flex;gap:8px;margin-top:10px;align-items:center"><input type="checkbox" id="stAmt" ${set.autoAmount ? 'checked' : ''} ${dis}> Add a second button that opens the UPI app with the amount already filled in (test with Rs 1 on Google Pay, PhonePe and Paytm first; some apps may refuse it)</label></div>
      <div class="up-card"><h3>UPI charge (government / bank policy)</h3><div class="up-note">If a charge is levied on UPI payments, set it here. Parents see "Fee + charge = amount to pay". Change it any time the policy changes; every change is recorded below.</div>
      <div class="up-f" style="margin-top:8px"><div style="grid-column:1/-1"><label>Quick presets (you can still edit the boxes after)</label><div class="up-row" style="margin:0">${mg ? `<button type="button" class="btn btn-secondary btn-sm" data-pre="none">No charge</button><button type="button" class="btn btn-secondary btn-sm" data-pre="mdr">0.4% above ₹2,000, max ₹300</button><button type="button" class="btn btn-secondary btn-sm" data-pre="flat5">Flat ₹5 above ₹2,000</button>` : ''}</div></div>
        <div><label>No charge up to (₹)</label><input id="chFree" type="number" step="1" min="0" value="${c.freeUpTo || 0}" ${dis}></div><div><label>Charge type</label><select id="chMode" ${dis}><option value="none" ${c.mode === 'none' ? 'selected' : ''}>No charge</option><option value="percent" ${c.mode === 'percent' ? 'selected' : ''}>Percentage of fee</option><option value="flat" ${c.mode === 'flat' ? 'selected' : ''}>Flat amount per payment</option></select></div>
        <div><label>Percent (%)</label><input id="chPct" type="number" step="0.01" value="${c.percent || 0}" ${dis}></div><div><label>Flat amount (₹)</label><input id="chFlat" type="number" step="0.01" value="${c.flat || 0}" ${dis}></div>
        <div><label>Minimum charge (₹)</label><input id="chMin" type="number" step="0.01" value="${c.min || 0}" ${dis}></div><div><label>Maximum charge (₹, 0 = none)</label><input id="chMax" type="number" step="0.01" value="${c.max || 0}" ${dis}></div>
        <div><label>Name shown to parents</label><input id="chLbl" value="${esc(c.label || 'UPI charge')}" ${dis}></div><div><label>Applies to payments made from</label><input id="chFrom" type="date" value="${esc(c.effectiveFrom || '')}" ${dis}></div>
        <div><label>Reason (shown to parents)</label><input id="chWhy" maxlength="200" value="${esc(c.reason || '')}" ${dis}></div></div>
      <div class="up-note" style="margin-top:8px">The charge is recorded against each payment and totalled on this page. It is not added to the fee receipt amount.</div></div>
      ${mg ? '<div class="up-row"><button class="btn btn-primary" id="stSave">Save settings</button></div>' : ''}
      <div class="up-card"><h3>Change history</h3>${(set.changes || []).length ? (set.changes || []).map(h => `<div class="up-note">${dt(h.at)} · <b>${esc(h.by)}</b> · ${esc(h.text)}</div>`).join('') : '<div class="up-note">No changes yet.</div>'}</div>`;
    let newQr = null;
    if(mg){
      const PRE = { none: { m: 'none', p: 0, f: 0, mn: 0, mx: 0, fr: 0 }, mdr: { m: 'percent', p: 0.4, f: 0, mn: 0, mx: 300, fr: 2000 }, flat5: { m: 'flat', p: 0, f: 5, mn: 0, mx: 0, fr: 2000 } };
      p.querySelectorAll('[data-pre]').forEach(b => b.onclick = () => { const x = PRE[b.dataset.pre]; $('chMode').value = x.m; $('chPct').value = x.p; $('chFlat').value = x.f; $('chMin').value = x.mn; $('chMax').value = x.mx; $('chFree').value = x.fr; toast('Filled in. Press Save settings to apply.'); });
      $('stQr').onchange = async ev => { const f = ev.target.files[0]; if(!f) return; try{ newQr = await compress(f); try{ if(window.BarcodeDetector){ const bm = await createImageBitmap(f); const r = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bm); const t = r && r[0] && r[0].rawValue; if(t && /^upi:\/\/pay\?/i.test(t)){ $('stQl').value = t; $('stQlMsg').textContent = 'The QR link was read from the picture automatically. Check it, then press Save settings.'; } } }catch(e){} $('stQrPrev').innerHTML = `<img src="${newQr}" style="max-width:180px;margin-top:6px;border:1px solid #e3e8f3;border-radius:10px">`; }catch(e){ toast('Could not read that picture.'); } };
      $('stSave').onclick = async () => {
        if($('chMode').value === 'none' && (Number($('chPct').value) > 0 || Number($('chFlat').value) > 0 || Number($('chMax').value) > 0 || Number($('chFree').value) > 0) && !confirm('Charge type is "No charge", so parents will NOT be charged anything, even though amounts are filled in. Save like this?')) return;
        const body = { enabled: $('stOn').checked, upiId: $('stId').value, payeeName: $('stNm').value, maxAgeDays: Number($('stAge').value), instructions: $('stIns').value, requireScreenshot: $('stShot').checked, autoAmount: $('stAmt').checked, qrLink: $('stQl').value.trim(),
          charge: { mode: $('chMode').value, percent: Number($('chPct').value), flat: Number($('chFlat').value), freeUpTo: Number($('chFree').value), min: Number($('chMin').value), max: Number($('chMax').value), label: $('chLbl').value, effectiveFrom: $('chFrom').value, reason: $('chWhy').value } };
        if(newQr) body.qr = newQr;
        try{ set = await api('PUT', '/api/upi/settings', body); toast('Saved.'); renderStaff(); }catch(e){ toast(e.message); }
      };
    }
  }

  function checkHtml(set){
    const c = set.charge || {}, items = [];
    const handle = String(set.upiId || '').split('@')[1] || '';
    if(!set.upiId && !set.qr) items.push(['#fde4e1', '#b3261e', 'Add the UPI ID or the QR image. Parents have nothing to pay to.']);
    if(set.upiId && !/^[a-z]+$/.test(handle)) items.push(['#fff3d6', '#8a5a00', `Please double-check the UPI ID <b>${esc(set.upiId)}</b>. The part after @ (the bank handle) is normally lowercase letters only, for example <b>name@sbi</b>. A wrong ID makes every parent payment fail. Check it in your SBI / YONO app.`]);
    if(set.qr && !set.qrLink) items.push(['#fde4e1', '#b3261e', 'Paste the <b>QR payment link</b> below. Without it, the "Open my UPI app" button is hidden and parents on one phone have to save the QR and scan it from their gallery. (A home-made link to a merchant UPI ID is often refused by GPay / PhonePe, which is why a parent could not pay in the app.)']);
    if(!set.qr) items.push(['#fff3d6', '#8a5a00', 'No QR image uploaded. Parents will see only the UPI ID and the "Open my UPI app" button. Uploading the QR from your SBI merchant / YONO app makes paying easier.']);
    if(c.mode === 'none' && (Number(c.freeUpTo) > 0 || Number(c.max) > 0 || Number(c.percent) > 0 || Number(c.flat) > 0 || c.reason)) items.push(['#fff3d6', '#8a5a00', 'The charge type is <b>No charge</b>, so parents are <b>not</b> being charged anything even though charge amounts or a reason are filled in. Pick a preset or choose "Percent" / "Flat" under Charge type, then Save.']);
    if(!items.length) return '';
    return items.map(i => `<div style="background:${i[0]};color:${i[1]};border-radius:10px;padding:8px 11px;font-size:.84rem;margin:6px 0;line-height:1.45">⚠ ${i[2]}</div>`).join('');
  }
  /* In-app alert for the office: a red count on the "UPI Payments" menu item, the browser tab title, a message when a new
     payment arrives, and the dashboard card. Checked every 45 seconds while the page is visible; it is a background check, so it
     never keeps a forgotten screen signed in. */
  let lastWaiting = null, pollTimer = null;
  function badge(n){
    const b = $('navUpiClaims'); if(!b) return; let sp = b.querySelector('.up-bdg');
    if(!n){ if(sp) sp.remove(); return; }
    if(!sp){ sp = document.createElement('span'); sp.className = 'up-bdg'; sp.style.cssText = 'margin-left:auto;background:#d32f2f;color:#fff;border-radius:999px;padding:1px 8px;font-size:.7rem;font-weight:700'; b.appendChild(sp); }
    sp.textContent = n;
  }
  function titleCount(n){ const base = document.title.replace(/^\(\d+\)\s*/, ''); document.title = n ? '(' + n + ') ' + base : base; }
  async function poll(){
    if(!isStaff() || document.hidden) return;
    try{
      const r = await fetch('/api/upi/count', { credentials: 'include', headers: { 'x-background': '1' } }); if(!r.ok) return;
      const j = await r.json(); const n = j.waiting || 0;
      badge(n); titleCount(n);
      if(n && (lastWaiting === null || n > lastWaiting)) toast(lastWaiting === null ? n + ' UPI payment(s) waiting for you to verify.' : 'A parent has sent a new UPI payment to verify.');
      lastWaiting = n;
      const dv = $('view-dashboard'); if(dv && dv.style.display !== 'none') dashCard();
    }catch(e){}
  }
  window.__upiPoll = poll;
  function startPoll(){
    if(pollTimer || !isStaff()) return;
    pollTimer = setInterval(poll, 45000); setTimeout(poll, 2500);
    document.addEventListener('visibilitychange', () => { if(!document.hidden) poll(); });
  }
  /* ===================================================================== DASHBOARD COUNT + WIRING ===== */
  async function dashCard(){
    if(!isStaff()) return; const v = $('view-dashboard'); if(!v) return;
    try{
      const j = await api('GET', '/api/upi/count'); const old = $('upDashCard'); if(old) old.remove(); if(!j.waiting) return;
      const d = document.createElement('div'); d.id = 'upDashCard'; d.className = 'up-ok'; d.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap';
      d.innerHTML = `<span><b>UPI to verify:</b> ${j.waiting} payment(s) sent by parents are waiting for the office.</span><button class="btn btn-secondary" onclick="switchView('upiclaims')">Open</button>`;
      const top = v.querySelector('.topbar'); if(top) top.insertAdjacentElement('afterend', d); else v.insertBefore(d, v.firstChild);
    }catch(e){}
  }
  const origSwitch = window.switchView;
  window.switchView = function(view){
    try{ if(isStaff()) ensureShell(); }catch(e){}
    if(view !== 'upiclaims' || !isStaff()){
      const r = origSwitch.apply(this, arguments);
      const v = $('view-upiclaims'); if(v) v.style.display = 'none';
      const n = $('navUpiClaims'); if(n) n.classList.remove('active');
      if(view === 'dashboard') setTimeout(dashCard, 400);
      return r;
    }
    const root = $('view-dashboard') ? $('view-dashboard').parentNode : null;
    if(root) Array.from(root.children).forEach(c => { if(c.id && c.id.indexOf('view-') === 0 && c.id !== 'view-upiclaims') c.style.display = 'none'; });
    document.querySelectorAll('.sb-link.active').forEach(b => b.classList.remove('active'));
    const n = $('navUpiClaims'); if(n) n.classList.add('active');
    $('view-upiclaims').style.display = 'block';
    try{ closeMobileSidebar(); }catch(e){}
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    data = null; matchMap = {}; renderStaff();
  };
  if(typeof renderMyFeesTab === 'function'){
    const o = renderMyFeesTab;
    renderMyFeesTab = function(body, s){ const r = o.apply(this, arguments); try{ mountParentCard(body, s); }catch(e){} return r; };
  }
  if(typeof applyRolePermissions === 'function'){
    const o = applyRolePermissions;
    window.applyRolePermissions = function(){
      const r = o.apply(this, arguments);
      try{
        if(isStaff()){ ensureShell(); startPoll(); const n = $('navUpiClaims'); if(n){ const m = $('navManageFee'); n.style.display = m && m.style.display === 'none' && role() !== 'Accountant' ? 'none' : 'flex'; } }
        else { const n = $('navUpiClaims'); if(n) n.remove(); const v = $('view-upiclaims'); if(v) v.style.display = 'none'; }
        if(typeof updateSbSectionVisibility === 'function') updateSbSectionVisibility();
      }catch(e){}
      return r;
    };
  }
})();
