/* WhatsApp fee reminders (click-to-send). On Fee Defaulters every row gets a "WhatsApp" button. It opens WhatsApp with a ready message
   (child, class, amount due, school) to the parent's number; the office reads it and taps Send. Nothing is sent by the app itself, no
   WhatsApp Business account is needed, and nothing is charged. The amount is the same figure the Defaulters list shows.
   Admin: ON/OFF switch and the message wording (Fee Defaulters > "WhatsApp message"). Roles: needs "Create" on Fee Defaulters.
   Each click is logged on the server ("Reminded 2 days ago"), so the office does not remind the same parent twice by mistake. */
(function(){
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };

  // Indian mobile numbers only: 10 digits starting 6-9, with or without 91 / +91 in front. A number with a leading 0 is refused: it is usually a landline with an STD code, and a wrong number would send a fee message to a stranger. Anything else returns '' (no button).
  function waPhone(raw){
    let d = String(raw == null ? '' : raw).replace(/\D+/g, '');
    if(d.length === 12 && d.startsWith('91')) d = d.slice(2);
    return /^[6-9]\d{9}$/.test(d) ? '91' + d : '';
  }
  const rupees = n => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  function waMessage(tpl, v){
    const map = { school: v.school, amount: rupees(v.amount), student: v.student, class: v.className };
    return String(tpl || '').replace(/\{(school|amount|student|class)\}/g, (_, k) => map[k] == null ? '' : map[k]);
  }
  const waLink = (phone, text) => 'https://wa.me/' + phone + '?text=' + encodeURIComponent(text);
  function ago(iso){
    const t = Date.parse(iso); if(!Number.isFinite(t)) return '';
    const d = Math.floor((Date.now() - t) / 86400e3);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }

  const S = { settings: null, last: {}, canSwitch: false, loaded: false, byId: {} };
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok) throw new Error(j.error || 'Something went wrong.');
    return j;
  }
  async function load(){
    try{ const j = await api('GET', '/api/fee-reminders'); S.settings = j.settings; S.last = j.last || {}; S.canSwitch = !!j.canSwitch; S.loaded = true; }
    catch(e){ S.loaded = false; }
  }
  const schoolName = () => { try{ return (schoolInfo && schoolInfo.name) || 'the school'; }catch(e){ return 'the school'; } };
  const canSend = () => { try{ return S.loaded && S.settings && S.settings.enabled && canSub('managefee_defaulters', 'managefee', 'create'); }catch(e){ return false; } };

  window.feeWhatsApp = async function(studentId){
    const d = S.byId[studentId]; if(!d) return;
    const phone = waPhone(d.parentPhone); if(!phone){ toast('This parent has no valid mobile number.'); return; }
    const amount = d.dueTillToday > 0 ? d.dueTillToday : d.total;
    const text = waMessage(S.settings.template, { school: schoolName(), amount, student: (d.student.firstName + ' ' + (d.student.lastName || '')).trim(), className: d.student.className + (d.student.section ? '-' + d.student.section : '') });
    const w = window.open(waLink(phone, text), '_blank', 'noopener');
    if(!w){ toast('Your browser blocked the WhatsApp window. Please allow pop-ups for this site and try again.'); return; }
    try{ await api('POST', '/api/fee-reminders', { studentId, amount }); S.last[studentId] = { at: new Date().toISOString(), times: ((S.last[studentId] || {}).times || 0) + 1 }; if(typeof paintFtDefaulters === 'function') paintFtDefaulters(); }
    catch(e){ toast('WhatsApp opened, but the reminder could not be logged: ' + e.message); }
  };

  function wrapRow(){
    if(typeof window.ftDefaulterRowHtml !== 'function' || window.ftDefaulterRowHtml.__wa) return;
    const orig = window.ftDefaulterRowHtml;
    window.ftDefaulterRowHtml = function(d, canNotify){
      let html = orig.apply(this, arguments);
      try{
        S.byId[d.student.id] = d;
        if(canSend() && waPhone(d.parentPhone)){
          const l = S.last[d.student.id];
          const btn = `<button type="button" class="sf-btn sf-btn--link" onclick="feeWhatsApp('${esc(d.student.id)}')" title="Opens WhatsApp with a ready message. You tap Send.">💬 WhatsApp</button>` +
            (l ? `<small style="display:block;opacity:.7">Reminded ${esc(ago(l.at))}${l.times > 1 ? ' (' + l.times + '×)' : ''}</small>` : '');
          html = html.replace(/(<td class="sf-actions">)/, '$1' + btn);
        }
      }catch(e){}
      return html;
    };
    window.ftDefaulterRowHtml.__wa = true;
  }
  function wrapTab(){
    if(typeof window.renderDefaultersTab !== 'function' || window.renderDefaultersTab.__wa) return;
    const orig = window.renderDefaultersTab;
    window.renderDefaultersTab = function(body){
      const r = orig.apply(this, arguments);
      load().then(() => { addSettingsButton(); if(typeof paintFtDefaulters === 'function') paintFtDefaulters(); });
      return r;
    };
    window.renderDefaultersTab.__wa = true;
  }
  function addSettingsButton(){
    const bar = document.querySelector('#ftDfRows') && document.querySelector('.iv-toolbar-actions'); if(!bar || $('waSetBtn') || !S.canSwitch) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'sf-btn sf-btn--soft'; b.id = 'waSetBtn'; b.textContent = '💬 WhatsApp message';
    b.onclick = openSettings; bar.appendChild(b);
  }
  function openSettings(){
    const st = S.settings;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML = `<div style="background:var(--surface,#fff);color:var(--text,#222);max-width:560px;width:100%;border-radius:14px;padding:18px;max-height:90vh;overflow:auto">
      <h3 style="margin:0 0 8px">WhatsApp fee reminders</h3>
      <label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" id="waOn" ${st.enabled ? 'checked' : ''}> <b>Show the WhatsApp button on Fee Defaulters</b></label>
      <label>Message<br><textarea id="waTpl" rows="6" maxlength="600" style="width:100%">${esc(st.template)}</textarea></label>
      <p style="font-size:.78rem;opacity:.75;margin:6px 0">You can use <b>{school}</b>, <b>{student}</b>, <b>{class}</b> and <b>{amount}</b> (required). The office sees the message in WhatsApp first and taps Send themselves.</p>
      <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn btn-ghost" id="waCancel">Cancel</button><button class="btn btn-primary" id="waSave">Save</button></div></div>`;
    document.body.appendChild(wrap);
    $('waCancel').onclick = () => wrap.remove();
    $('waSave').onclick = async () => {
      try{ const j = await api('PUT', '/api/fee-reminders/settings', { enabled: $('waOn').checked, template: $('waTpl').value }); S.settings = j.settings; toast('Saved.'); wrap.remove(); if(typeof paintFtDefaulters === 'function') paintFtDefaulters(); }
      catch(e){ toast(e.message); }
    };
  }
  function boot(){ try{ wrapRow(); wrapTab(); }catch(e){ console.warn('fee-whatsapp', e); } }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.__feeWhatsApp = { waPhone, waMessage, waLink };
})();
