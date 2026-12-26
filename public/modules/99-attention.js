/* "Needs your attention" card for the Admin / Principal dashboard: new website enquiries, alumni stories waiting for review and parent follow-ups that have come due (Parent Desk log).
   (UPI payments to verify already have their own card, and approvals have the bell.) It refreshes while the dashboard is open, and the same
   items also arrive as app + phone alerts the moment they happen and as a 9 am summary — see alertOffice() / attentionDigestTick() in server.js. */
(function(){
  const $ = id => document.getElementById(id);
  const isMgr = () => { try{ return typeof currentUser !== 'undefined' && currentUser && (currentUser.role === 'Admin' || currentUser.role === 'Principal'); }catch(e){ return false; } };
  let timer = null;
  async function card(){
    if(!isMgr()) return;
    try{
      const v = $('view-dashboard'); if(!v || v.style.display === 'none') return;
      const r = await fetch('/api/attention'); if(!r.ok) return; const c = await r.json();
      const old = $('attnCard'); if(old) old.remove();
      const items = [];
      if(c.enquiriesNew) items.push({ n: c.enquiriesNew, t: 'new admission enquir' + (c.enquiriesNew === 1 ? 'y' : 'ies'), late: c.enquiriesOld, go: 'websiteinquiries' });
      if(c.followUps) items.push({ n: c.followUps, t: 'parent follow-up' + (c.followUps === 1 ? '' : 's') + ' due', go: 'parentdesk' });
      if(c.unreadInputs) items.push({ n: c.unreadInputs, t: 'teacher input' + (c.unreadInputs === 1 ? '' : 's') + ' unread for 3 days', go: 'parentdesk' });
      if(c.heldMessages) items.push({ n: c.heldMessages, t: 'message' + (c.heldMessages === 1 ? '' : 's') + ' waiting for approval', go: 'announcements' });
      if(c.alumni) items.push({ n: c.alumni, t: 'alumni stor' + (c.alumni === 1 ? 'y' : 'ies') + ' to review', go: 'websitegallery' });
      if(!items.length) return;
      const d = document.createElement('div'); d.id = 'attnCard'; d.className = 'profile-card';
      d.style.cssText = 'border-left:6px solid #d63a5a;margin:0 0 14px;';
      d.innerHTML = '<div style="font-weight:700;margin-bottom:8px">🔔 Needs your attention</div><div style="display:flex;gap:8px;flex-wrap:wrap">' + items.map(i =>
        `<button class="btn btn-secondary btn-sm" onclick="switchView('${i.go}')"><b>${i.n}</b> ${i.t}${i.late ? ` <span style="color:#d63a5a">· ${i.late} waiting over a day</span>` : ''}</button>`).join('') + '</div>';
      const anchor = $('glanceCard') || $('pnHub-home-dashboard') || v.querySelector('.topbar');   // under "Today at a glance" when that is shown
      if(anchor) anchor.insertAdjacentElement('afterend', d); else v.insertBefore(d, v.firstChild);
    }catch(e){}
  }
  window.refreshAttentionCard = card;
  if(typeof window.renderDashboard === 'function'){
    const o = window.renderDashboard;
    window.renderDashboard = async function(){ const r = await o.apply(this, arguments); setTimeout(card, 60); return r; };
  }
  if(!timer) timer = setInterval(() => { try{ const v = $('view-dashboard'); if(isMgr() && v && v.style.display !== 'none') card(); }catch(e){} }, 120000);
})();
