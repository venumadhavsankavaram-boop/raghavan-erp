/* ===== INVENTORY: TEACHER COPIES (free copies issued to teachers) =====
   A teacher copy is NOT a sale: no money, no fee entry, no revenue. It only moves stock out and keeps who has it.
   - Issue: stock goes down, a record names the teacher.
   - Return in GOOD condition: stock goes back up.
   - Return DAMAGED, or mark LOST: stock does NOT go back (the loss stays on record).
   Writes only to the new list "inventory-teacher-issues" and to the stock quantity of the product being issued/returned.
   Existing sales, returns and fees are never touched. */

let tcView = 'out';        // 'out' = with teachers now, 'all' = full history
let tcFilterStaff = '';

function tcCanManage(){ return typeof getInventoryTabAccess === 'function' && getInventoryTabAccess(currentUser.role, 'inventory_teachercopies', 'create'); }
function tcOutstanding(i){ return (Number(i.qty) || 0) - (i.returns || []).reduce((a, r) => a + (Number(r.qty) || 0), 0); }
function tcActiveStaff(){
  return (typeof staffList !== 'undefined' ? staffList : []).filter(st => typeof staffIsActive !== 'function' || staffIsActive(st))
    .sort((a, b) => (a.firstName + a.lastName).localeCompare(b.firstName + b.lastName));
}
function tcStaffName(st){ return (st.firstName + ' ' + st.lastName).trim(); }

function renderInventoryTeacherCopiesTab(body){
  const can = tcCanManage();
  const list = inventoryTeacherIssues.slice().sort((a, b) => String(b.id).localeCompare(String(a.id)));
  const out = list.filter(i => tcOutstanding(i) > 0);
  const shown = (tcView === 'out' ? out : list).filter(i => !tcFilterStaff || i.staffId === tcFilterStaff);
  const outUnits = out.reduce((a, i) => a + tcOutstanding(i), 0);
  const outValue = out.reduce((a, i) => { const it = inventoryItems.find(x => x.id === i.itemId); return a + tcOutstanding(i) * (it ? Number(it.costPrice) || 0 : 0); }, 0);
  const teachers = [...new Set(out.map(i => i.staffId))].length;
  const staffOpts = tcActiveStaff();
  body.innerHTML = `
    <div style="margin-bottom:14px;"><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('items')">← Back to Items</button></div>
    <p style="font-size:0.85rem; color:var(--ink-soft); margin-bottom:14px; max-width:680px;">Free copies given to teachers (for example textbooks for teaching). This is <b>not a sale</b>: no money and no fee entry. Stock goes down when issued and comes back only when the copy is returned in good condition.</p>
    <div class="fee-summary-row" style="margin-bottom:18px;">
      <div class="fee-sum-card"><b>${out.length}</b><span>Copies with teachers (issues)</span></div>
      <div class="fee-sum-card"><b>${outUnits}</b><span>Units not yet returned</span></div>
      <div class="fee-sum-card"><b>${teachers}</b><span>Teachers holding copies</span></div>
      <div class="fee-sum-card"><b>${fmtMoney(outValue)}</b><span>Value with teachers (at cost)</span></div>
    </div>
    ${can ? `<div class="profile-card" style="margin-bottom:18px; max-width:760px;">
      <h4>Issue a copy to a teacher</h4>
      <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:10px; margin:10px 0;">
        <div class="f-field"><label>Teacher</label><select id="tcStaff"><option value="">Choose…</option>${staffOpts.map(st => `<option value="${ivEsc(st.id)}">${ivEsc(tcStaffName(st))}${st.designation ? ' — ' + ivEsc(st.designation) : ''}</option>`).join('')}</select></div>
        <div class="f-field"><label>Product</label><select id="tcItem"><option value="">Choose…</option>${inventoryItems.filter(it => it.active !== false && it.quantity > 0).map(it => `<option value="${it.id}">${ivEsc(typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name)} (${it.quantity} in stock)</option>`).join('')}</select></div>
        <div class="f-field"><label>Quantity</label><input type="number" id="tcQty" min="1" step="1" value="1"></div>
        <div class="f-field"><label>Date</label><input type="date" id="tcDate" value="${new Date().toISOString().slice(0, 10)}" max="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="f-field" style="grid-column:1/-1;"><label>Purpose / note</label><input type="text" id="tcNote" placeholder="e.g. Class 10 Maths teacher copy, 2026-27"></div>
      </div>
      <button class="btn btn-primary btn-sm" onclick="tcIssue()">Issue copy</button>
    </div>` : ''}
    <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-bottom:10px;">
      <div class="sf-segments" role="group"><button type="button" class="${tcView === 'out' ? 'active' : ''}" onclick="tcSetView('out')">With teachers now</button><button type="button" class="${tcView === 'all' ? 'active' : ''}" onclick="tcSetView('all')">Full history</button></div>
      <select class="input" onchange="tcFilterStaff=this.value; renderInventoryBody();" style="max-width:240px;"><option value="">All teachers</option>${[...new Map(list.map(i => [i.staffId, i.staffName])).entries()].map(([id, n]) => `<option value="${ivEsc(id)}" ${tcFilterStaff === id ? 'selected' : ''}>${ivEsc(n)}</option>`).join('')}</select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>Teacher</th><th>Product</th><th>Issued</th><th>Returned</th><th>With teacher</th><th>Note</th><th>By</th><th></th></tr></thead>
      <tbody>${shown.length ? shown.map(i => {
        const left = tcOutstanding(i);
        const rets = (i.returns || []).map(r => `${ivEsc(r.date)}: ${r.qty} ${ivEsc(r.condition)}${r.note ? ' (' + ivEsc(r.note) + ')' : ''}`).join('<br>');
        return `<tr><td>${ivEsc(i.date)}</td><td class="name-cell">${ivEsc(i.staffName)}</td><td>${ivEsc(i.itemName)}</td><td>${i.qty}</td><td>${(i.returns || []).reduce((a, r) => a + (Number(r.qty) || 0), 0)}${rets ? `<br><small style="color:var(--ink-soft);">${rets}</small>` : ''}</td><td>${left > 0 ? `<span class="balance-tag due">${left}</span>` : '<span class="pill">Closed</span>'}</td><td>${ivEsc(i.note || '')}</td><td>${ivEsc(i.issuedBy || '')}</td>
          <td style="white-space:nowrap;"><a href="#" onclick="event.preventDefault(); tcPrintSlip('${i.id}')">Slip</a>${can && left > 0 ? ` · <a href="#" onclick="event.preventDefault(); tcOpenReturn('${i.id}')">Return / Lost</a>` : ''}</td></tr>`;
      }).join('') : `<tr><td colspan="9"><div class="empty-state"><b>${tcView === 'out' ? 'No copies are with teachers right now' : 'No teacher copies issued yet'}</b></div></td></tr>`}</tbody></table></div>`;
}
function tcSetView(v){ tcView = v; renderInventoryBody(); }

async function tcIssue(){
  if(!tcCanManage()){ showToast('You do not have permission to issue teacher copies.'); return; }
  const staffId = document.getElementById('tcStaff').value;
  const it = inventoryItems.find(x => x.id === document.getElementById('tcItem').value);
  const qty = Math.floor(Number(document.getElementById('tcQty').value) || 0);
  const date = document.getElementById('tcDate').value;
  const note = document.getElementById('tcNote').value.trim();
  const st = tcActiveStaff().find(x => x.id === staffId);
  if(!st){ showToast('Choose the teacher.'); return; }
  if(!it){ showToast('Choose the product.'); return; }
  if(qty < 1){ showToast('Enter a quantity of 1 or more.'); return; }
  if(qty > (Number(it.quantity) || 0)){ showToast(`Only ${it.quantity} in stock.`); return; }
  if(!date || date > new Date().toISOString().slice(0, 10)){ showToast('Set a date that is not in the future.'); return; }
  const dup = inventoryTeacherIssues.find(i => i.staffId === staffId && i.itemId === it.id && tcOutstanding(i) > 0);
  if(dup && !await showConfirmDialog(`${tcStaffName(st)} already has ${tcOutstanding(dup)} of this product that is not returned. Issue another ${qty}?`)) return;
  const rec = { id: 'tci_' + Date.now() + '_' + it.id, itemId: it.id, itemName: typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name, qty, staffId, staffName: tcStaffName(st), date, note, returns: [], issuedBy: currentUser.name };
  it.quantity = (Number(it.quantity) || 0) - qty;
  inventoryTeacherIssues.push(rec);
  let ok = await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The teacher copy record');
  ok = ok && await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  if(!ok){ warnPartialAndReload('The issue was only partly saved. Reloading the latest data — please check Teacher Copies and the product stock before repeating it.'); return; }
  renderInventoryBody();
  showToast(`Issued ${qty} to ${rec.staffName}.`, 'burst');
}

function tcOpenReturn(id){
  const i = inventoryTeacherIssues.find(x => x.id === id);
  if(!i) return;
  const left = tcOutstanding(i);
  ivpOpenModal(`
    <h4>Return or mark lost — ${ivEsc(i.itemName)}</h4>
    <p style="font-size:0.8rem; color:var(--ink-soft); margin:4px 0 12px;">${ivEsc(i.staffName)} has <b>${left}</b> not yet returned.</p>
    <input type="hidden" id="tcrId" value="${i.id}">
    <div class="f-field" style="margin-bottom:10px;"><label>What happened</label><select id="tcrCond"><option value="Good">Returned in good condition (goes back to stock)</option><option value="Damaged">Returned damaged (does NOT go back to stock)</option><option value="Lost">Lost (does NOT go back to stock)</option></select></div>
    <div class="f-field" style="margin-bottom:10px;"><label>Quantity</label><input type="number" id="tcrQty" min="1" max="${left}" step="1" value="${left}"></div>
    <div class="f-field" style="margin-bottom:14px;"><label>Note</label><input type="text" id="tcrNote" placeholder="optional"></div>
    <div style="display:flex; gap:8px; justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="tcSubmitReturn()">Save</button></div>`);
}
async function tcSubmitReturn(){
  if(!tcCanManage()){ showToast('You do not have permission.'); return; }
  const i = inventoryTeacherIssues.find(x => x.id === document.getElementById('tcrId').value);
  if(!i) return;
  const left = tcOutstanding(i);
  const qty = Math.floor(Number(document.getElementById('tcrQty').value) || 0);
  const condition = document.getElementById('tcrCond').value;
  const note = document.getElementById('tcrNote').value.trim();
  if(qty < 1 || qty > left){ showToast(`Enter a quantity between 1 and ${left}.`); return; }
  if(condition !== 'Good' && !note){ showToast('A note is required for a damaged or lost copy.'); return; }
  const it = inventoryItems.find(x => x.id === i.itemId);
  if(condition === 'Good' && !it){ showToast('This product no longer exists, so it cannot be put back in stock. Choose Damaged or Lost with a note.'); return; }
  i.returns = i.returns || [];
  i.returns.push({ date: new Date().toISOString().slice(0, 10), qty, condition, note, by: currentUser.name });
  if(condition === 'Good') it.quantity = (Number(it.quantity) || 0) + qty;
  let ok = await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The teacher copy record');
  if(ok && condition === 'Good') ok = await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  if(!ok){ warnPartialAndReload('The return was only partly saved. Reloading the latest data — please check Teacher Copies and the product stock before repeating it.'); return; }
  ivpCloseModal();
  renderInventoryBody();
  showToast(condition === 'Good' ? `${qty} back in stock.` : `${qty} recorded as ${condition.toLowerCase()}.`, 'burst');
}

function tcPrintSlip(id){
  const i = inventoryTeacherIssues.find(x => x.id === id);
  if(!i) return;
  const school = (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) ? schoolInfo.name : 'School';
  const w = window.open('', '_blank');
  if(!w){ showToast('Allow pop-ups to print the slip.'); return; }
  w.document.write(`<html><head><title>Teacher copy slip</title><style>body{font-family:Arial,sans-serif;padding:30px;max-width:560px;margin:auto}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:16px 0}td{padding:8px;border:1px solid #999}.sig{display:flex;justify-content:space-between;margin-top:60px}</style></head><body>
    <h2>${ivEsc(school)}</h2><div>Teacher copy issue slip (free copy, not a sale)</div>
    <table><tr><td>Teacher</td><td>${ivEsc(i.staffName)}</td></tr><tr><td>Product</td><td>${ivEsc(i.itemName)}</td></tr><tr><td>Quantity</td><td>${i.qty}</td></tr><tr><td>Date</td><td>${ivEsc(i.date)}</td></tr><tr><td>Note</td><td>${ivEsc(i.note || '')}</td></tr><tr><td>Issued by</td><td>${ivEsc(i.issuedBy || '')}</td></tr></table>
    <p style="font-size:13px">The teacher agrees to return this copy to the school when asked, or when leaving the school.</p>
    <div class="sig"><span>Teacher's signature</span><span>Issued by</span></div></body></html>`);
  w.document.close();
  setTimeout(() => { try{ w.print(); }catch(e){} }, 300);
}

INV_TAB_PERM_KEYS.teachercopies = 'inventory_teachercopies';
