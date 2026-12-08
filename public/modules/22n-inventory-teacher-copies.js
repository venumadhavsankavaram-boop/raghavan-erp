/* ===== INVENTORY: TEACHER COPIES (free copies issued to teachers) =====
   A teacher copy is NOT a sale: no money, no fee entry, no revenue. It moves stock out and keeps who has it.
   - Admin approval: anyone with access can REQUEST a copy or a return; stock and records change only when the ADMIN approves
     (the Admin issuing directly counts as approved). The server enforces this too (inventory-copy-rules.js).
   - Editions: each product has a current edition. A teacher who already has this edition is not given another copy;
     when the syllabus changes the Admin sets a new edition and "Due for a new edition" lists who needs one.
   - Returns: Good = back to stock. Damaged / Lost / Teacher keeps it = stock does NOT go back and the COST is written off
     (shown against profit on Stock Overview and Reconcile).
   Writes only to "inventory-teacher-issues", "inventory-editions" and the stock quantity of the product concerned.
   Existing sales, returns and fees are never touched. */

let tcView = 'out';        // 'wait' | 'out' | 'all'
let tcFilterStaff = '';

function tcIsAdmin(){ return !!currentUser && currentUser.role === 'Admin'; }
function tcCanManage(){ return typeof getInventoryTabAccess === 'function' && getInventoryTabAccess(currentUser.role, 'inventory_teachercopies', 'create'); }
function tcStatus(x){ return x.status || 'approved'; }
function tcToday(){ return new Date().toISOString().slice(0, 10); }
function tcRetQty(i, onlyConds){ return (i.returns || []).filter(r => tcStatus(r) === 'approved' && (!onlyConds || onlyConds.includes(r.condition))).reduce((a, r) => a + (Number(r.qty) || 0), 0); }
function tcPendingRetQty(i){ return (i.returns || []).filter(r => tcStatus(r) === 'pending').reduce((a, r) => a + (Number(r.qty) || 0), 0); }
// Copies the teacher still holds (not given back, not lost): used for "with teachers now".
function tcOutstanding(i){ return tcStatus(i) === 'approved' ? (Number(i.qty) || 0) - tcRetQty(i) : 0; }
// Copies that can still be returned / marked lost / kept (not already waiting for approval).
function tcAvailableToReturn(i){ return Math.max(0, tcOutstanding(i) - tcPendingRetQty(i)); }
// Does this teacher still "have" a copy of that edition? Held, or kept for good. Lost or damaged ones do not count.
function tcHasCopy(i){ return tcStatus(i) === 'approved' && (Number(i.qty) || 0) - tcRetQty(i, ['Good', 'Damaged', 'Lost']) > 0; }
function tcStaffName(st){ return (st.firstName + ' ' + st.lastName).trim(); }
function tcActiveStaff(){
  return (typeof staffList !== 'undefined' ? staffList : []).filter(st => typeof staffIsActive !== 'function' || staffIsActive(st))
    .sort((a, b) => (a.firstName + a.lastName).localeCompare(b.firstName + b.lastName));
}
function tcItemLabel(it){ return typeof ivpItemLabel === 'function' ? ivpItemLabel(it) : it.name; }
function tcCurrentEdition(itemId){ const e = inventoryEditions[itemId]; return e && e.edition ? String(e.edition) : ''; }
function tcUnitCost(i){ if(i.unitCost != null && i.unitCost !== '') return Number(i.unitCost) || 0; const it = inventoryItems.find(x => x.id === i.itemId); return it ? Number(it.costPrice) || 0 : 0; }
// Teachers who hold a copy of an OLDER edition than the product's current one.
function tcDueForNewEdition(){
  const out = [];
  inventoryTeacherIssues.filter(tcHasCopy).forEach(i => {
    const cur = tcCurrentEdition(i.itemId);
    if(cur && (i.edition || '') !== cur) out.push(i);
  });
  return out;
}
function tcStatusPill(x){
  const s = tcStatus(x);
  return s === 'pending' ? '<span class="balance-tag due">Waiting for Admin</span>' : s === 'rejected' ? '<span class="pill" style="background:#fde7ea;color:#a3202f;">Rejected</span>' : '<span class="pill">Approved</span>';
}

function renderInventoryTeacherCopiesTab(body){
  const can = tcCanManage(), admin = tcIsAdmin();
  const all = inventoryTeacherIssues.slice().sort((a, b) => String(b.id).localeCompare(String(a.id)));
  const pendingIssues = all.filter(i => tcStatus(i) === 'pending');
  const pendingReturns = [];
  all.forEach(i => (i.returns || []).forEach(r => { if(tcStatus(r) === 'pending') pendingReturns.push({ i, r }); }));
  const waitCount = pendingIssues.length + pendingReturns.length;
  const out = all.filter(i => tcOutstanding(i) > 0);
  const outUnits = out.reduce((a, i) => a + tcOutstanding(i), 0);
  const outValue = out.reduce((a, i) => a + tcOutstanding(i) * tcUnitCost(i), 0);
  const holders = [...new Set(out.map(i => i.staffId))].length;
  const due = tcDueForNewEdition();
  const wo = typeof ivWriteOffs === 'function' ? ivWriteOffs() : { copies: 0 };
  const view = tcView === 'wait' && !waitCount ? 'out' : tcView;
  const shownAll = all.filter(i => !tcFilterStaff || i.staffId === tcFilterStaff);
  const shown = view === 'out' ? shownAll.filter(i => tcOutstanding(i) > 0) : view === 'wait' ? shownAll.filter(i => tcStatus(i) === 'pending' || (i.returns || []).some(r => tcStatus(r) === 'pending')) : shownAll;
  const staffOpts = tcActiveStaff();
  body.innerHTML = `
    <div style="margin-bottom:14px;"><button class="btn btn-ghost btn-sm" onclick="switchInventoryTab('items')">← Back to Items</button></div>
    <p style="font-size:0.85rem; color:var(--ink-soft); margin-bottom:14px; max-width:720px;">Free copies given to teachers (for example textbooks for teaching). This is <b>not a sale</b>: no money and no fee entry. <b>Only the Admin can approve</b> a copy or a return; stock changes only after that. A teacher is not given another copy of the same edition — a new copy is due only when the Admin sets a new edition.</p>
    <div class="fee-summary-row" style="margin-bottom:18px;">
      <div class="fee-sum-card" style="${waitCount ? 'border-color:#f0a000;' : ''}"><b>${waitCount}</b><span>Waiting for Admin approval</span></div>
      <div class="fee-sum-card"><b>${outUnits}</b><span>Copies with teachers now</span></div>
      <div class="fee-sum-card"><b>${holders}</b><span>Teachers holding copies</span></div>
      <div class="fee-sum-card"><b>${fmtMoney(outValue)}</b><span>Value with teachers (at cost)</span></div>
      <div class="fee-sum-card" style="cursor:pointer;" onclick="ivDrill('writeoff')" title="Click to see the records behind this number"><b>${fmtMoney(wo.copies)}</b><span>Cost written off (lost / damaged / kept)</span><small style="display:block;margin-top:4px;font-size:0.68rem;color:var(--ink-soft);">View records →</small></div>
      <div class="fee-sum-card" style="${due.length ? 'border-color:#f0a000;' : ''}"><b>${due.length}</b><span>Due for a new edition</span></div>
    </div>
    ${admin && waitCount ? `<div class="profile-card" style="margin-bottom:18px; border-left:4px solid #f0a000;">
      <h4>Waiting for your approval (${waitCount})</h4>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Teacher</th><th>Request</th><th>Note</th><th>Asked by</th><th></th></tr></thead><tbody>
        ${pendingIssues.map(i => `<tr><td>${ivEsc(i.date)}</td><td class="name-cell">${ivEsc(i.staffName)}</td><td>Give <b>${i.qty}</b> × ${ivEsc(i.itemName)}${i.edition ? ' (' + ivEsc(i.edition) + ')' : ''}<br><small style="color:var(--ink-soft);">Stock now: ${(inventoryItems.find(x => x.id === i.itemId) || {}).quantity ?? '—'}</small></td><td>${ivEsc(i.note || '')}</td><td>${ivEsc(i.requestedBy || i.issuedBy || '')}</td>
          <td style="white-space:nowrap;"><button class="btn btn-primary btn-sm" onclick="tcApproveIssue('${i.id}')">Approve</button> <button class="btn btn-ghost btn-sm" onclick="tcOpenReject('${i.id}','')">Reject</button></td></tr>`).join('')}
        ${pendingReturns.map(({ i, r }) => `<tr><td>${ivEsc(r.date)}</td><td class="name-cell">${ivEsc(i.staffName)}</td><td><b>${ivEsc(r.condition === 'Kept' ? 'Teacher keeps it' : r.condition)}</b>: ${r.qty} × ${ivEsc(i.itemName)}${r.condition === 'Good' ? ' (goes back to stock)' : ` — cost written off ${fmtMoney(ivR2(r.qty * tcUnitCost(i)))}`}</td><td>${ivEsc(r.note || '')}</td><td>${ivEsc(r.by || '')}</td>
          <td style="white-space:nowrap;"><button class="btn btn-primary btn-sm" onclick="tcApproveReturn('${i.id}','${r.id}')">Approve</button> <button class="btn btn-ghost btn-sm" onclick="tcOpenReject('${i.id}','${r.id}')">Reject</button></td></tr>`).join('')}
      </tbody></table></div></div>` : ''}
    ${due.length ? `<div class="profile-card" style="margin-bottom:18px; border-left:4px solid #f0a000;">
      <h4>Due for a new edition (${due.length})</h4>
      <p style="font-size:0.8rem; color:var(--ink-soft); margin:2px 0 8px;">These teachers hold an older edition than the current one.</p>
      <div class="table-wrap"><table><thead><tr><th>Teacher</th><th>Product</th><th>Has edition</th><th>Current edition</th><th></th></tr></thead><tbody>
        ${due.map(i => `<tr><td class="name-cell">${ivEsc(i.staffName)}</td><td>${ivEsc(i.itemName)}</td><td>${ivEsc(i.edition || 'not recorded')}</td><td><b>${ivEsc(tcCurrentEdition(i.itemId))}</b></td><td>${can ? `<a href="#" onclick="event.preventDefault(); tcPrefill('${ivEsc(i.staffId)}','${ivEsc(i.itemId)}')">${admin ? 'Issue new edition' : 'Request new edition'}</a>` : ''}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}
    ${can ? `<div class="profile-card" style="margin-bottom:18px; max-width:780px;">
      <h4>${admin ? 'Issue a copy to a teacher' : 'Request a copy for a teacher'}</h4>
      ${admin ? '' : '<p style="font-size:0.78rem;color:var(--ink-soft);margin:2px 0 0;">The Admin will approve it. Stock does not change until then.</p>'}
      <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:10px; margin:10px 0;">
        <div class="f-field"><label>Teacher</label><select id="tcStaff"><option value="">Choose…</option>${staffOpts.map(st => `<option value="${ivEsc(st.id)}">${ivEsc(tcStaffName(st))}${st.designation ? ' — ' + ivEsc(st.designation) : ''}</option>`).join('')}</select></div>
        <div class="f-field"><label>Product</label><select id="tcItem" onchange="tcItemChanged()"><option value="">Choose…</option>${inventoryItems.filter(it => it.active !== false).map(it => `<option value="${it.id}">${ivEsc(tcItemLabel(it))} (${it.quantity} in stock)</option>`).join('')}</select></div>
        <div class="f-field"><label>Edition</label><input type="text" id="tcEdition" placeholder="e.g. 2024-25" ${admin ? '' : 'readonly'}></div>
        <div class="f-field"><label>Quantity</label><input type="number" id="tcQty" min="1" step="1" value="1"></div>
        <div class="f-field"><label>Date</label><input type="date" id="tcDate" value="${tcToday()}" max="${tcToday()}"></div>
        <div class="f-field" style="grid-column:1/-1;"><label>Purpose / note</label><input type="text" id="tcNote" placeholder="e.g. Class 10 Maths teacher copy, 2026-27"></div>
      </div>
      <button class="btn btn-primary btn-sm" onclick="tcIssue()">${admin ? 'Issue copy' : 'Send request to Admin'}</button>
    </div>` : ''}
    ${admin ? tcEditionsPanel() : ''}
    <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-bottom:10px;">
      <div class="sf-segments" role="group"><button type="button" class="${view === 'out' ? 'active' : ''}" onclick="tcSetView('out')">With teachers now</button><button type="button" class="${view === 'wait' ? 'active' : ''}" onclick="tcSetView('wait')">Waiting (${waitCount})</button><button type="button" class="${view === 'all' ? 'active' : ''}" onclick="tcSetView('all')">Full history</button></div>
      <select class="input" onchange="tcFilterStaff=this.value; renderInventoryBody();" style="max-width:240px;"><option value="">All teachers</option>${[...new Map(all.map(i => [i.staffId, i.staffName])).entries()].map(([id, n]) => `<option value="${ivEsc(id)}" ${tcFilterStaff === id ? 'selected' : ''}>${ivEsc(n)}</option>`).join('')}</select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>Teacher</th><th>Product</th><th>Edition</th><th>Issued</th><th>Given back / lost / kept</th><th>With teacher</th><th>Status</th><th>Note</th><th></th></tr></thead>
      <tbody>${shown.length ? shown.map(i => {
        const left = tcOutstanding(i), avail = tcAvailableToReturn(i);
        const rets = (i.returns || []).map(r => `${ivEsc(r.date)}: ${r.qty} ${ivEsc(r.condition === 'Kept' ? 'kept by teacher' : r.condition)}${tcStatus(r) !== 'approved' ? ' <i>(' + ivEsc(tcStatus(r) === 'pending' ? 'waiting' : 'rejected') + ')</i>' : ''}${r.note ? ' — ' + ivEsc(r.note) : ''}`).join('<br>');
        const st = tcStatus(i);
        return `<tr><td>${ivEsc(i.date)}</td><td class="name-cell">${ivEsc(i.staffName)}</td><td>${ivEsc(i.itemName)}</td><td>${ivEsc(i.edition || '—')}</td><td>${i.qty}</td><td>${tcRetQty(i)}${rets ? `<br><small style="color:var(--ink-soft);">${rets}</small>` : ''}</td>
          <td>${st !== 'approved' ? '—' : left > 0 ? `<span class="balance-tag due">${left}</span>` : '<span class="pill">Closed</span>'}</td><td>${tcStatusPill(i)}${i.ack ? `<br><small style="color:var(--ink-soft);">Teacher confirmed ${ivEsc(String(i.ack.at).slice(0, 10))}</small>` : st === 'approved' ? '<br><small style="color:var(--ink-soft);">Not yet confirmed by teacher</small>' : ''}${st === 'rejected' && i.rejectReason ? `<br><small>${ivEsc(i.rejectReason)}</small>` : ''}</td><td>${ivEsc(i.note || '')}</td>
          <td style="white-space:nowrap;">${st === 'approved' ? `<a href="#" onclick="event.preventDefault(); tcPrintSlip('${i.id}')">Slip</a>` : ''}${can && st === 'approved' && avail > 0 ? ` · <a href="#" onclick="event.preventDefault(); tcOpenReturn('${i.id}')">${admin ? 'Return / Lost / Kept' : 'Request return'}</a>` : ''}${can && st === 'pending' && !admin && (i.requestedBy === currentUser.name) ? ` · <a href="#" onclick="event.preventDefault(); tcWithdraw('${i.id}')">Withdraw</a>` : ''}</td></tr>`;
      }).join('') : `<tr><td colspan="10"><div class="empty-state"><b>${view === 'out' ? 'No copies are with teachers right now' : view === 'wait' ? 'Nothing is waiting for approval' : 'No teacher copies issued yet'}</b></div></td></tr>`}</tbody></table></div>`;
  if(typeof window !== 'undefined' && window.__tcPrefill){ const p = window.__tcPrefill; window.__tcPrefill = null; tcApplyPrefill(p.staffId, p.itemId); }
}
function tcSetView(v){ tcView = v; renderInventoryBody(); }

/* ---------- Editions (Admin) ---------- */
function tcEditionsPanel(){
  const ids = [...new Set(inventoryTeacherIssues.map(i => i.itemId))];
  const rows = ids.map(id => { const it = inventoryItems.find(x => x.id === id); return it ? `<tr><td class="name-cell">${ivEsc(tcItemLabel(it))}</td><td>${ivEsc(tcCurrentEdition(id) || 'not set')}</td><td><a href="#" onclick="event.preventDefault(); tcOpenEdition('${ivEsc(id)}')">Change edition</a></td></tr>` : ''; }).join('');
  return `<details class="profile-card" style="margin-bottom:18px; max-width:780px;"><summary style="cursor:pointer;"><b>Editions</b> <span style="font-size:0.8rem;color:var(--ink-soft);">— set when the syllabus or book changes</span></summary>
    <div style="margin-top:10px;">${rows ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th>Current edition</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p style="font-size:0.82rem;color:var(--ink-soft);">Products appear here once a copy has been issued. To set an edition first, choose the product below.</p>'}
    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:10px;"><select id="tcEdItem" class="input" style="max-width:280px;"><option value="">Choose product…</option>${inventoryItems.filter(it => it.active !== false).map(it => `<option value="${it.id}">${ivEsc(tcItemLabel(it))}</option>`).join('')}</select><button class="btn btn-ghost btn-sm" onclick="tcOpenEdition(document.getElementById('tcEdItem').value)">Set edition</button></div></div></details>`;
}
function tcOpenEdition(itemId){
  if(!tcIsAdmin()){ showToast('Only the Admin can set the edition.'); return; }
  const it = inventoryItems.find(x => x.id === itemId);
  if(!it){ showToast('Choose the product.'); return; }
  const hist = (inventoryEditions[itemId] && inventoryEditions[itemId].history || []).map(h => `${ivEsc(h.edition)} (${ivEsc(String(h.at).slice(0, 10))})`).join(', ');
  ivpOpenModal(`
    <h4>Edition — ${ivEsc(tcItemLabel(it))}</h4>
    <p style="font-size:0.8rem; color:var(--ink-soft); margin:4px 0 12px;">Current: <b>${ivEsc(tcCurrentEdition(itemId) || 'not set')}</b>. After you change it, teachers who hold an older edition appear under "Due for a new edition".${hist ? '<br>Earlier: ' + hist : ''}</p>
    <input type="hidden" id="tceItem" value="${it.id}">
    <div class="f-field" style="margin-bottom:14px;"><label>New edition (e.g. 2027-28 or "Revised Sem 1")</label><input type="text" id="tceName" maxlength="40"></div>
    <div style="display:flex; gap:8px; justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="tcSaveEdition()">Save</button></div>`);
}
async function tcSaveEdition(){
  if(!tcIsAdmin()) return;
  const id = document.getElementById('tceItem').value;
  const ed = document.getElementById('tceName').value.trim();
  if(!ed){ showToast('Enter the edition.'); return; }
  const old = inventoryEditions[id] || { history: [] };
  const hist = (old.history || []).slice();
  if(old.edition) hist.push({ edition: old.edition, at: old.at || '' });
  inventoryEditions[id] = { edition: ed, at: new Date().toISOString(), by: currentUser.name, history: hist };
  const ok = await saveKeySafely(INVENTORY_EDITIONS_KEY, inventoryEditions, 'The edition');
  if(!ok){ warnPartialAndReload('The edition was not saved. Reloading the latest data.'); return; }
  ivpCloseModal(); renderInventoryBody(); showToast('Edition saved.', 'burst');
}

/* ---------- Form helpers ---------- */
function tcItemChanged(){
  const id = document.getElementById('tcItem').value, f = document.getElementById('tcEdition');
  if(f) f.value = id ? tcCurrentEdition(id) : '';
}
function tcPrefill(staffId, itemId){ window.__tcPrefill = { staffId, itemId }; renderInventoryBody(); }
function tcApplyPrefill(staffId, itemId){
  const s = document.getElementById('tcStaff'), it = document.getElementById('tcItem');
  if(s) s.value = staffId; if(it){ it.value = itemId; tcItemChanged(); }
  if(s) s.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ---------- Issue / request ---------- */
async function tcIssue(){
  if(!tcCanManage()){ showToast('You do not have permission to issue teacher copies.'); return; }
  const admin = tcIsAdmin();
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
  if(!date || date > tcToday()){ showToast('Set a date that is not in the future.'); return; }
  const edition = (admin ? document.getElementById('tcEdition').value.trim() : tcCurrentEdition(it.id));
  // The same teacher must not be given the same edition twice (unless the earlier copy was lost or returned).
  const dup = inventoryTeacherIssues.find(i => i.staffId === staffId && i.itemId === it.id && (i.edition || '') === edition && (tcHasCopy(i) || tcStatus(i) === 'pending'));
  if(dup){
    if(!admin){ showToast(`${tcStaffName(st)} already has this edition${tcStatus(dup) === 'pending' ? ' (a request is waiting)' : ''}. A new copy is only given when the edition changes.`); return; }
    if(!await showConfirmDialog(`${tcStaffName(st)} already has this edition${edition ? ' (' + edition + ')' : ''} of ${tcItemLabel(it)}. Teacher copies are not repeated unless the syllabus changes. Issue another anyway?`)) return;
  }
  const now = new Date().toISOString();
  const rec = { id: 'tci_' + Date.now() + '_' + it.id, itemId: it.id, itemName: tcItemLabel(it), qty, staffId, staffName: tcStaffName(st), date, note, edition, unitCost: Number(it.costPrice) || 0, returns: [], requestedBy: currentUser.name, requestedByRole: currentUser.role, requestedAt: now };
  if(admin){ Object.assign(rec, { status: 'approved', approvedBy: currentUser.name, approvedAt: now, issuedBy: currentUser.name }); it.quantity = (Number(it.quantity) || 0) - qty; }
  else rec.status = 'pending';
  inventoryTeacherIssues.push(rec);
  let ok = await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The teacher copy record');
  if(ok && admin) ok = await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  if(!ok){ warnPartialAndReload('The request was only partly saved. Reloading the latest data — please check Teacher Copies and the product stock before repeating it.'); return; }
  renderInventoryBody();
  showToast(admin ? `Issued ${qty} to ${rec.staffName}.` : 'Request sent. The Admin will approve it.', 'burst');
}
async function tcWithdraw(id){
  const i = inventoryTeacherIssues.find(x => x.id === id);
  if(!i || tcStatus(i) !== 'pending' || tcIsAdmin()) return;
  if(!await showConfirmDialog('Withdraw this request?')) return;
  inventoryTeacherIssues = inventoryTeacherIssues.filter(x => x.id !== id);
  if(!await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The request')){ warnPartialAndReload('Could not withdraw. Reloading.'); return; }
  renderInventoryBody();
}

/* ---------- Admin decisions ---------- */
async function tcApproveIssue(id){
  if(!tcIsAdmin()){ showToast('Only the Admin can approve.'); return; }
  const i = inventoryTeacherIssues.find(x => x.id === id);
  if(!i || tcStatus(i) !== 'pending') return;
  const it = inventoryItems.find(x => x.id === i.itemId);
  if(!it){ showToast('This product no longer exists.'); return; }
  if((Number(it.quantity) || 0) < i.qty){ showToast(`Only ${it.quantity} in stock — not enough for ${i.qty}.`); return; }
  Object.assign(i, { status: 'approved', approvedBy: currentUser.name, approvedAt: new Date().toISOString(), unitCost: Number(it.costPrice) || 0, issuedBy: currentUser.name });
  it.quantity = (Number(it.quantity) || 0) - i.qty;
  let ok = await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The approval');
  ok = ok && await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  if(!ok){ warnPartialAndReload('The approval was only partly saved. Reloading the latest data — please check Teacher Copies and the stock before repeating it.'); return; }
  renderInventoryBody(); showToast('Approved. Stock reduced.', 'burst');
}
async function tcApproveReturn(issueId, retId){
  if(!tcIsAdmin()){ showToast('Only the Admin can approve.'); return; }
  const i = inventoryTeacherIssues.find(x => x.id === issueId);
  const r = i && (i.returns || []).find(x => x.id === retId);
  if(!r || tcStatus(r) !== 'pending') return;
  const it = inventoryItems.find(x => x.id === i.itemId);
  if(r.condition === 'Good' && !it){ showToast('This product no longer exists, so it cannot go back into stock. Reject it, or ask for Damaged / Lost.'); return; }
  if(r.qty > tcOutstanding(i)){ showToast('More than the teacher still holds.'); return; }
  Object.assign(r, { status: 'approved', approvedBy: currentUser.name, approvedAt: new Date().toISOString() });
  if(r.condition === 'Good') it.quantity = (Number(it.quantity) || 0) + r.qty;
  let ok = await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The approval');
  if(ok && r.condition === 'Good') ok = await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  if(!ok){ warnPartialAndReload('The approval was only partly saved. Reloading the latest data.'); return; }
  renderInventoryBody(); showToast(r.condition === 'Good' ? 'Approved. Back in stock.' : 'Approved. Cost written off.', 'burst');
}
function tcOpenReject(issueId, retId){
  if(!tcIsAdmin()) return;
  ivpOpenModal(`
    <h4>Reject this request</h4>
    <input type="hidden" id="tcxIssue" value="${ivEsc(issueId)}"><input type="hidden" id="tcxRet" value="${ivEsc(retId)}">
    <div class="f-field" style="margin:10px 0 14px;"><label>Reason (required)</label><input type="text" id="tcxReason" maxlength="200"></div>
    <div style="display:flex; gap:8px; justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="tcSubmitReject()">Reject</button></div>`);
}
async function tcSubmitReject(){
  if(!tcIsAdmin()) return;
  const i = inventoryTeacherIssues.find(x => x.id === document.getElementById('tcxIssue').value);
  const retId = document.getElementById('tcxRet').value;
  const reason = document.getElementById('tcxReason').value.trim();
  if(!i) return;
  if(!reason){ showToast('A reason is required.'); return; }
  const target = retId ? (i.returns || []).find(x => x.id === retId) : i;
  if(!target || tcStatus(target) !== 'pending') return;
  Object.assign(target, { status: 'rejected', rejectReason: reason, decidedBy: currentUser.name, decidedAt: new Date().toISOString() });
  if(!await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The decision')){ warnPartialAndReload('The decision was not saved. Reloading.'); return; }
  ivpCloseModal(); renderInventoryBody(); showToast('Rejected.');
}

/* ---------- Return / lost / kept ---------- */
function tcOpenReturn(id){
  const i = inventoryTeacherIssues.find(x => x.id === id);
  if(!i) return;
  const avail = tcAvailableToReturn(i), admin = tcIsAdmin();
  const cost = tcUnitCost(i);
  ivpOpenModal(`
    <h4>${admin ? 'Return, lost or kept' : 'Request a return'} — ${ivEsc(i.itemName)}</h4>
    <p style="font-size:0.8rem; color:var(--ink-soft); margin:4px 0 12px;">${ivEsc(i.staffName)} has <b>${avail}</b> that can still be returned. ${admin ? '' : 'The Admin will approve it.'}</p>
    <input type="hidden" id="tcrId" value="${i.id}">
    <div class="f-field" style="margin-bottom:10px;"><label>What happened</label><select id="tcrCond"><option value="Good">Returned in good condition (goes back to stock)</option><option value="Damaged">Returned damaged (not back to stock — cost ${fmtMoney(cost)} each written off)</option><option value="Lost">Lost (cost ${fmtMoney(cost)} each written off)</option><option value="Kept">Teacher keeps it for good (cost ${fmtMoney(cost)} each written off)</option></select></div>
    <div class="f-field" style="margin-bottom:10px;"><label>Quantity</label><input type="number" id="tcrQty" min="1" max="${avail}" step="1" value="${avail}"></div>
    <div class="f-field" style="margin-bottom:14px;"><label>Note (required unless returned in good condition)</label><input type="text" id="tcrNote"></div>
    <div style="display:flex; gap:8px; justify-content:flex-end;"><button class="btn btn-ghost btn-sm" onclick="ivpCloseModal()">Cancel</button><button class="btn btn-primary btn-sm" onclick="tcSubmitReturn()">${admin ? 'Save' : 'Send request'}</button></div>`);
}
async function tcSubmitReturn(){
  if(!tcCanManage()){ showToast('You do not have permission.'); return; }
  const admin = tcIsAdmin();
  const i = inventoryTeacherIssues.find(x => x.id === document.getElementById('tcrId').value);
  if(!i) return;
  const avail = tcAvailableToReturn(i);
  const qty = Math.floor(Number(document.getElementById('tcrQty').value) || 0);
  const condition = document.getElementById('tcrCond').value;
  const note = document.getElementById('tcrNote').value.trim();
  if(qty < 1 || qty > avail){ showToast(`Enter a quantity between 1 and ${avail}.`); return; }
  if(condition !== 'Good' && !note){ showToast('A note is required for a damaged, lost or kept copy.'); return; }
  const it = inventoryItems.find(x => x.id === i.itemId);
  if(condition === 'Good' && !it){ showToast('This product no longer exists, so it cannot be put back in stock. Choose Damaged or Lost with a note.'); return; }
  const now = new Date().toISOString();
  const r = { id: 'tcr_' + Date.now(), date: tcToday(), qty, condition, note, by: currentUser.name, status: admin ? 'approved' : 'pending' };
  if(admin){ r.approvedBy = currentUser.name; r.approvedAt = now; }
  i.returns = i.returns || [];
  i.returns.push(r);
  if(admin && condition === 'Good') it.quantity = (Number(it.quantity) || 0) + qty;
  let ok = await saveKeySafely(INVENTORY_TEACHER_ISSUES_KEY, inventoryTeacherIssues, 'The teacher copy record');
  if(ok && admin && condition === 'Good') ok = await saveKeySafely(INVENTORY_ITEMS_KEY, inventoryItems, 'The stock quantity');
  if(!ok){ warnPartialAndReload('The return was only partly saved. Reloading the latest data — please check Teacher Copies and the product stock before repeating it.'); return; }
  ivpCloseModal();
  renderInventoryBody();
  showToast(!admin ? 'Request sent. The Admin will approve it.' : condition === 'Good' ? `${qty} back in stock.` : `${qty} recorded as ${condition === 'Kept' ? 'kept by the teacher' : condition.toLowerCase()}. Cost written off.`, 'burst');
}

function tcPrintSlip(id){
  const i = inventoryTeacherIssues.find(x => x.id === id);
  if(!i || tcStatus(i) !== 'approved') return;
  const school = (typeof schoolInfo !== 'undefined' && schoolInfo && schoolInfo.name) ? schoolInfo.name : 'School';
  const w = window.open('', '_blank');
  if(!w){ showToast('Allow pop-ups to print the slip.'); return; }
  w.document.write(`<html><head><title>Teacher copy slip</title><style>body{font-family:Arial,sans-serif;padding:30px;max-width:560px;margin:auto}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:16px 0}td{padding:8px;border:1px solid #999}.sig{display:flex;justify-content:space-between;margin-top:60px}</style></head><body>
    <h2>${ivEsc(school)}</h2><div>Teacher copy issue slip (free copy, not a sale)</div>
    <table><tr><td>Teacher</td><td>${ivEsc(i.staffName)}</td></tr><tr><td>Product</td><td>${ivEsc(i.itemName)}</td></tr><tr><td>Edition</td><td>${ivEsc(i.edition || '—')}</td></tr><tr><td>Quantity</td><td>${i.qty}</td></tr><tr><td>Date</td><td>${ivEsc(i.date)}</td></tr><tr><td>Note</td><td>${ivEsc(i.note || '')}</td></tr><tr><td>Approved by</td><td>${ivEsc(i.approvedBy || i.issuedBy || '')}</td></tr></table>
    <p style="font-size:13px">The teacher agrees to return this copy to the school when asked, or when leaving the school. A new copy is given only when the edition changes.</p>
    <div class="sig"><span>Teacher's signature</span><span>Approved by</span></div></body></html>`);
  w.document.close();
  setTimeout(() => { try{ w.print(); }catch(e){} }, 300);
}

INV_TAB_PERM_KEYS.teachercopies = 'inventory_teachercopies';
