/* ===== Learning Support → Question Review (one-time teacher check of the draft test questions) =====
   Teacher: a tap-through screen — one question at a time, big OK button, "I have an opinion" with quick reasons, delete, suggest a new question.
   Admin / Principal: a dashboard by class + subject (every number opens the questions behind it), apply / keep / retire, approve the class.
   A teacher's tap is only an opinion: it never changes a question. Every rule is decided by the server (addons/ls-question-review.js). */
(function(){
  window.QR_UI = true;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try{ showToast(m); }catch(e){} };
  const hdr = () => Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {});
  async function api(method, url, body){
    const r = await fetch(url, { method, headers: hdr(), body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if(!r.ok){ const e = new Error(j.error || 'Something went wrong.'); e.status = r.status; e.off = !!j.off; throw e; }
    return j;
  }
  const LET = 'ABCD';
  const R = { d: null, loading: false, err: '', mgr: false, view: 'home', set: null, idx: 0, panel: '', draft: { reasons: [], note: '', level: null }, busy: false,
    dash: null, items: null, filter: '', cur: null, sure: '' };
  const setName = s => `${s.className} · ${s.subject}${s.skill ? ' ' + s.skill : ''}`;
  const qs = s => `className=${encodeURIComponent(s.className)}&subject=${encodeURIComponent(s.subject)}&skill=${encodeURIComponent(s.skill || '')}`;
  const body = () => $('lsBody');
  const paint = () => { const b = body(); if(b) b.innerHTML = render(); };

  function css(){
    if($('qrCss')) return; const st = document.createElement('style'); st.id = 'qrCss';
    st.textContent = `
    .qr-q{font-size:1.25rem;font-weight:700;line-height:1.4;margin:10px 0 12px}
    .qr-opt{border:2px solid var(--line,#cfd6e6);border-radius:12px;padding:12px 14px;margin:8px 0;font-size:1.05rem;display:flex;gap:10px;align-items:center}
    .qr-opt.ok{border-color:#188f86;background:rgba(24,143,134,.12);font-weight:700}
    .qr-opt b{min-width:1.6em}
    .qr-big{display:block;width:100%;border:0;border-radius:14px;padding:16px;font:inherit;font-size:1.15rem;font-weight:800;cursor:pointer;margin:10px 0 0}
    .qr-big.go{background:#188f86;color:#fff}.qr-big.op{background:#f5a623;color:#222}.qr-big.del{background:transparent;border:2px solid #d63a5a;color:#d63a5a;font-size:1rem;padding:11px}
    .qr-chips{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.qr-chips button{border:2px solid var(--line,#cfd6e6);background:var(--card,#fff);color:inherit;border-radius:99px;padding:8px 13px;font:inherit;cursor:pointer}
    .qr-chips button.on{border-color:#f5a623;background:rgba(245,166,35,.22);font-weight:700}
    .qr-chips.lv button.on{border-color:#188f86;background:rgba(24,143,134,.2)}
    .qr-dots{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0}.qr-dots button{width:30px;height:30px;border-radius:8px;border:1px solid var(--line,#cfd6e6);background:var(--card,#fff);color:inherit;cursor:pointer;font-size:.8rem}
    .qr-dots button.ok{background:#188f86;color:#fff;border-color:#188f86}.qr-dots button.op{background:#f5a623;color:#222}.qr-dots button.dl{background:#d63a5a;color:#fff}.qr-dots button.cur{outline:3px solid #2a5bd7}
    .qr-num{background:none;border:0;color:#2a5bd7;font:inherit;font-weight:700;cursor:pointer;text-decoration:underline;padding:0}
    .qr-ov{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9000;display:flex;align-items:center;justify-content:center;padding:12px}
    .qr-md{background:var(--card,#fff);color:inherit;border-radius:14px;max-width:560px;width:100%;max-height:92vh;overflow:auto;padding:16px}
    .qr-md input,.qr-md select,.qr-md textarea{width:100%;box-sizing:border-box;margin:4px 0 8px;padding:9px;font:inherit;border:1px solid var(--line,#cfd6e6);border-radius:8px;background:var(--card,#fff);color:inherit}
    .qr-v{border-left:4px solid #f5a623;padding:4px 10px;margin:6px 0;font-size:.95rem}.qr-v.ok{border-color:#188f86}.qr-v.dl{border-color:#d63a5a}.qr-v.old{opacity:.55}
    @media(max-width:640px){.qr-q{font-size:1.12rem}.qr-big{font-size:1.05rem}}`;
    document.head.appendChild(st);
  }

  /* ---------- load ---------- */
  async function load(){
    css(); R.loading = true; R.err = ''; paint();
    try{
      R.mgr = !!(window.LS_ME_MGR);
      R.d = await api('GET', '/api/learning-support/review/mine');
      if(R.mgr) R.dash = await api('GET', '/api/learning-support/review/dashboard');
    }catch(e){ R.err = e.message; R.d = null; }
    R.loading = false; paint();
  }
  /** The tab body (called by Learning Support's tab switcher). */
  window.lsReviewBody = function(d){
    css(); R.mgr = !!(d && d.can && d.can.manage); window.LS_ME_MGR = R.mgr;
    if(!R.d && !R.loading && !R.err) setTimeout(load, 0);
    return render();
  };
  window.lsReviewReload = load;

  function render(){
    if(R.loading && !R.d && !R.dash) return '<div class="ls-empty">Loading…</div>';
    if(R.err) return `<div class="ls-card late"><b>${esc(R.err)}</b></div>`;
    if(R.view === 'set') return vSet();
    if(R.view === 'items') return vItems();
    return R.mgr ? vAdmin() : vHome();
  }

  /* ---------- teacher: my sets ---------- */
  function vHome(){
    const d = R.d; if(!d) return '';
    if(!d.sets.length) return `<div class="ls-card"><b>No questions are assigned to you yet.</b><p class="ls-muted">The Admin or Principal will assign you a class and subject. You will see it here.</p></div>`;
    return `<div class="ls-card"><b>Check the test questions — one time only</b><p class="ls-muted" style="margin:4px 0 0">You will see one question at a time with its marked answer. Tap <b>OK</b> if it is right. If something is wrong, tap <b>I have an opinion</b> and pick a reason. You can stop any time and come back — everything is saved as you tap. Nothing changes until the Admin or Principal decides.</p></div>
      ${d.sets.map((s, i) => `<div class="ls-card"><div class="ls-row sp"><b>${esc(setName(s))}</b><span class="ls-muted">${s.done} of ${s.total} done</span></div>
        <div class="ls-bar" style="margin:8px 0"><i style="width:${s.pct}%"></i></div>
        <button class="ls-btn" onclick="lsRvOpen(${i})">${s.done >= s.total && s.total ? '✓ Finished — look again' : s.done ? 'Continue' : 'Start'}</button>${s.suggested ? ` <span class="ls-muted">You suggested ${s.suggested} new question${s.suggested === 1 ? '' : 's'}</span>` : ''}</div>`).join('')}`;
  }
  window.lsRvOpen = async function(i, fromAdminSet){
    const s = fromAdminSet || R.d.sets[i]; if(!s) return;
    try{
      const j = await api('GET', `/api/learning-support/review/set?${qs(s)}`);
      R.set = j; R.view = 'set'; R.panel = ''; R.busy = false;
      const first = j.questions.findIndex(q => !(q.mine && q.mine.current)); R.idx = first < 0 ? 0 : first;
      paint(); window.scrollTo({ top: 0 });
    }catch(e){ toast(e.message); }
  };
  const mark = q => !q.mine || !q.mine.current ? '' : q.mine.verdict === 'ok' ? 'ok' : q.mine.verdict === 'delete' ? 'dl' : 'op';
  function vSet(){
    const S = R.set, q = S.questions[R.idx]; if(!q) return `<div class="ls-card"><b>No draft questions in this set.</b> <button class="ls-btn sm alt" onclick="lsRvHome()">Back</button></div>`;
    const done = S.questions.filter(x => x.mine && x.mine.current).length, total = S.questions.length, all = done === total;
    const mine = q.mine && q.mine.current ? q.mine : null;
    const said = mine ? `<div class="ls-banner ok">You said: <b>${mine.verdict === 'ok' ? 'OK' : mine.verdict === 'delete' ? 'Delete this question' : 'I have an opinion'}</b>${mine.reasons && mine.reasons.length ? ' — ' + esc(mine.reasons.map(rl).join(', ')) : ''}${mine.suggestedLevel ? ` — should be level ${mine.suggestedLevel}` : ''}${mine.note ? ` — “${esc(mine.note)}”` : ''}</div>` : (q.mine && !q.mine.current ? '<div class="ls-banner info">This question was changed after you looked at it. Please look again.</div>' : '');
    return `<div class="ls-row sp"><button class="ls-btn sm alt" onclick="lsRvHome()">◀ Back</button><b>${esc(setName(S))}</b><span class="ls-muted">${done} of ${total}</span></div>
      <div class="ls-bar" style="margin:8px 0"><i style="width:${Math.round(done / total * 100)}%"></i></div>
      ${all ? `<div class="ls-banner ok">🎉 You have looked at every question in this set. Thank you! You can still change any answer below.</div>` : ''}
      <div class="ls-card"><div class="ls-row sp"><span><span class="ls-lv l${q.level}">${q.level}</span> <small class="ls-muted">Level ${q.level} · ${esc(q.topic)}</small></span><span class="ls-muted">Question ${R.idx + 1} of ${total}</span></div>
        <div class="qr-q">${esc(q.text)}</div>
        ${q.options.map((o, k) => `<div class="qr-opt ${k === q.correct ? 'ok' : ''}"><b>${LET[k]}.</b><span>${esc(o)}</span>${k === q.correct ? '<span style="margin-left:auto;color:#188f86">✓ marked correct</span>' : ''}</div>`).join('')}
        ${said}
        ${R.panel ? panel(q) : `<button class="qr-big go" onclick="lsRvOk()" ${R.busy ? 'disabled' : ''}>✓ OK${R.idx + 1 < total ? ' — next' : ''}</button>
          <button class="qr-big op" onclick="lsRvPanel('opinion')">💬 I have an opinion</button>
          <button class="qr-big del" onclick="lsRvPanel('delete')">🗑 This question should be deleted</button>`}
      </div>
      <div class="ls-row sp"><button class="ls-btn sm alt" onclick="lsRvGo(-1)" ${R.idx ? '' : 'disabled'}>◀ Previous</button><button class="ls-btn sm alt" onclick="lsRvNext()">Next not done ▶</button><button class="ls-btn sm alt" onclick="lsRvGo(1)" ${R.idx + 1 < total ? '' : 'disabled'}>Skip ▶</button></div>
      <div class="qr-dots">${S.questions.map((x, i) => `<button class="${mark(x)} ${i === R.idx ? 'cur' : ''}" onclick="lsRvJump(${i})">${i + 1}</button>`).join('')}</div>
      <div style="margin-top:10px"><button class="ls-btn sm alt" onclick="lsRvSuggest()">➕ Suggest a new question</button>${S.suggestions.length ? ` <span class="ls-muted">${S.suggestions.length} suggested so far</span>` : ''}</div>`;
  }
  const rl = code => ((R.set && R.set.reasons) || (R.d && R.d.reasons) || []).find(r => r[0] === code) ? ((R.set && R.set.reasons) || R.d.reasons).find(r => r[0] === code)[1] : code;
  function panel(q){
    const dr = R.draft, isDel = R.panel === 'delete';
    return `<div class="ls-banner ${isDel ? '' : 'info'}" style="margin-top:12px"><b>${isDel ? 'Why should this question be deleted?' : 'What is your opinion?'}</b>
      <div class="qr-chips">${(R.set.reasons || []).map(r => `<button class="${dr.reasons.includes(r[0]) ? 'on' : ''}" onclick="lsRvReason('${r[0]}')">${esc(r[1])}</button>`).join('')}</div>
      ${isDel ? '' : `<div class="ls-muted">It should be level…</div><div class="qr-chips lv">${[1, 2, 3, 4, 5].map(n => `<button class="${dr.level === n ? 'on' : ''}" onclick="lsRvLevel(${n})">${n}${n === q.level ? ' (now)' : ''}</button>`).join('')}</div>`}
      <textarea id="qrNote" rows="3" maxlength="600" placeholder="Your note (optional). Tip: tap the 🎤 on your phone keyboard to speak it." oninput="lsRvNote(this.value)">${esc(dr.note)}</textarea>
      <div id="qrErr" style="color:#d63a5a"></div>
      <button class="qr-big ${isDel ? 'del' : 'op'}" onclick="lsRvSave()" ${R.busy ? 'disabled' : ''}>${isDel ? 'Save: delete this question' : 'Save my opinion'}</button>
      <button class="ls-btn sm alt" style="margin-top:8px" onclick="lsRvPanel('')">Cancel</button></div>`;
  }
  window.lsRvHome = async function(){ R.view = 'home'; R.set = null; R.panel = ''; R.items = null; if(R.mgr){ await load(); } else { try{ R.d = await api('GET', '/api/learning-support/review/mine'); }catch(e){} paint(); } window.scrollTo({ top: 0 }); };
  window.lsRvPanel = function(kind){
    R.panel = kind; const q = R.set.questions[R.idx], m = q.mine && q.mine.current ? q.mine : null;
    R.draft = m && m.verdict !== 'ok' && m.verdict === kind ? { reasons: (m.reasons || []).slice(), note: m.note || '', level: m.suggestedLevel || null } : { reasons: [], note: '', level: null };
    paint();
  };
  window.lsRvReason = function(c){ const a = R.draft.reasons, i = a.indexOf(c); if(i < 0) a.push(c); else a.splice(i, 1); paint(); };
  window.lsRvLevel = function(n){ R.draft.level = R.draft.level === n ? null : n; paint(); };
  window.lsRvNote = function(v){ R.draft.note = v; };
  async function send(q, payload){
    if(R.busy) return false; R.busy = true;
    try{
      await api('PUT', '/api/learning-support/review/verdict', Object.assign({ qid: q.id }, payload));
      q.mine = { verdict: payload.verdict, reasons: payload.reasons || [], note: payload.note || '', suggestedLevel: payload.suggestedLevel || null, current: true };
      R.busy = false; return true;
    }catch(e){ R.busy = false; const er = $('qrErr'); if(er) er.textContent = e.message; else toast(e.message); paint(); return false; }
  }
  window.lsRvOk = async function(){ const q = R.set.questions[R.idx]; if(await send(q, { verdict: 'ok' })) advance(); };
  window.lsRvSave = async function(){
    const q = R.set.questions[R.idx], dr = R.draft, verdict = R.panel === 'delete' ? 'delete' : 'opinion';
    if(verdict === 'delete' && !dr.reasons.length && !dr.note.trim()){ const er = $('qrErr'); if(er) er.textContent = 'Please pick a reason or write a short note.'; return; }
    if(await send(q, { verdict, reasons: dr.reasons, note: dr.note, suggestedLevel: verdict === 'opinion' ? dr.level : null })){ R.panel = ''; advance(); }
  };
  function advance(){ const n = R.set.questions.length; if(R.idx + 1 < n) R.idx++; R.panel = ''; paint(); window.scrollTo({ top: 0 }); }
  window.lsRvGo = function(d){ const n = R.set.questions.length; R.idx = Math.max(0, Math.min(n - 1, R.idx + d)); R.panel = ''; paint(); window.scrollTo({ top: 0 }); };
  window.lsRvJump = function(i){ R.idx = i; R.panel = ''; paint(); window.scrollTo({ top: 0 }); };
  window.lsRvNext = function(){ const Q = R.set.questions; let i = Q.findIndex((q, k) => k > R.idx && !(q.mine && q.mine.current)); if(i < 0) i = Q.findIndex(q => !(q.mine && q.mine.current)); if(i < 0) return toast('Every question is done. Thank you!'); R.idx = i; R.panel = ''; paint(); window.scrollTo({ top: 0 }); };

  /* ---------- modal helper ---------- */
  function modal(html){ closeM(); const o = document.createElement('div'); o.className = 'qr-ov'; o.id = 'qrOv'; o.innerHTML = `<div class="qr-md">${html}</div>`; document.body.appendChild(o); return o; }
  function closeM(){ const o = $('qrOv'); if(o) o.remove(); }
  window.lsRvClose = closeM;

  /* ---------- teacher: suggest a new question ---------- */
  window.lsRvSuggest = function(){
    const S = R.set;
    modal(`<h3 style="margin:0">Suggest a new question</h3><p class="ls-muted">${esc(setName(S))}. The Admin or Principal will look at it before it is added as a draft.</p>
      <label>Level (1 easiest – 5 hardest)</label><select id="sgLv">${[1, 2, 3, 4, 5].map(n => `<option>${n}</option>`).join('')}</select>
      <label>Question</label><textarea id="sgQ" rows="3"></textarea>
      ${[0, 1, 2, 3].map(k => `<label>Answer ${LET[k]}${k > 2 ? ' (optional)' : ''}</label><input id="sgO${k}">`).join('')}
      <label>Which answer is correct?</label><select id="sgC">${[0, 1, 2, 3].map(k => `<option value="${k}">${LET[k]}</option>`).join('')}</select>
      <label>Chapter or topic</label><input id="sgT"><label>Note (optional)</label><input id="sgN" maxlength="300">
      <div id="sgErr" style="color:#d63a5a;min-height:1.2em"></div>
      <button class="ls-btn" onclick="lsRvSuggestSave()">Send suggestion</button> <button class="ls-btn alt" onclick="lsRvClose()">Cancel</button>`);
  };
  window.lsRvSuggestSave = async function(){
    const S = R.set, g = id => ($(id) || {}).value || '';
    const options = [0, 1, 2, 3].map(k => g('sgO' + k).trim()).filter(Boolean);
    try{
      await api('POST', '/api/learning-support/review/suggest', { className: S.className, subject: S.subject, skill: S.skill, level: g('sgLv'), text: g('sgQ'), options, correct: Number(g('sgC')), topic: g('sgT'), note: g('sgN') });
      S.suggestions.unshift({ level: Number(g('sgLv')), text: g('sgQ'), status: 'open' }); closeM(); toast('Thank you — suggestion sent.'); paint();
    }catch(e){ const er = $('sgErr'); if(er) er.textContent = e.message; }
  };

  /* ---------- Admin / Principal: dashboard ---------- */
  const numBtn = (s, n, f) => n ? `<button class="qr-num" onclick="lsRvItems(${R.dash.sets.indexOf(s)},'${f}')">${n}</button>` : '<span class="ls-muted">0</span>';
  function vAdmin(){
    const D = R.dash; if(!D) return '';
    const off = !D.on ? `<div class="ls-banner">Question Review is <b>OFF</b> for teachers. You and the Principal can already assign teachers and look around. Switch it ON in <a href="#" onclick="lsTab('settings');return false">Settings</a> when you are ready.</div>` : '<div class="ls-banner ok">Question Review is <b>ON</b> — assigned teachers can review their questions.</div>';
    const cls = [...new Set(D.sets.map(s => s.className))], open = new Set(D.reviewClasses.length ? D.reviewClasses : cls);
    R.pick = R.pick || [...open];
    const picker = `<div class="ls-card"><b>Which classes are open for teachers to review?</b><p class="ls-muted" style="margin:4px 0 0">Tick the classes you want reviewed now — for example start with one pilot class. Teachers see nothing from the other classes. ${can_admin() ? '' : 'Only the Admin can change this.'}</p>
      <div class="qr-chips">${cls.map(c => `<button class="${R.pick.includes(c) ? 'on' : ''}" ${can_admin() ? '' : 'disabled'} onclick="lsRvPickClass(${JSON.stringify(c).replace(/"/g, '&quot;')})">${esc(c)}</button>`).join('')}</div>
      ${can_admin() ? `<button class="ls-btn sm alt" onclick="lsRvPickAll()">Tick all</button> <button class="ls-btn sm" onclick="lsRvPickSave()">Save classes</button>` : ''}</div>`;
    const head = `<div class="ls-row sp"><b style="font-size:1.1rem">✅ Question Review</b><button class="ls-btn sm" onclick="lsRvAssign()">👩‍🏫 Assign teachers</button></div>`;
    if(!D.sets.length) return head + off + '<div class="ls-card"><b>No draft questions are waiting.</b><p class="ls-muted">Everything in the Test bank is already approved, or the bank is empty.</p></div>';
    const tot = D.sets.reduce((a, s) => ({ t: a.t + s.total, r: a.r + s.reviewed, n: a.n + s.needsYou, k: a.k + s.readyToApprove }), { t: 0, r: 0, n: 0, k: 0 });
    return head + off + picker + `<div class="ls-card"><b>${tot.r} of ${tot.t}</b> draft questions reviewed · <b>${tot.n}</b> need your decision · <b>${tot.k}</b> are reviewed and ready to approve
      <div class="ls-bar" style="margin:8px 0"><i style="width:${tot.t ? Math.round(tot.r / tot.t * 100) : 0}%"></i></div><small class="ls-muted">Tap any number to see the questions behind it.</small></div>
      <div class="ls-wr"><table class="ls-t"><thead><tr><th>Class · Subject</th><th>Teachers (done)</th><th>Drafts</th><th>Not reviewed</th><th>OK</th><th>Opinions</th><th>Delete</th><th>Disagree</th><th>Changed</th><th>New ideas</th><th></th></tr></thead><tbody>
      ${D.sets.map(s => `<tr><td><b>${esc(setName(s))}</b></td><td>${s.teachers.length ? s.teachers.map(t => `${esc(t.name)} <small class="ls-muted">${t.done}/${t.total}</small>`).join('<br>') : '<span class="ls-chip y">No teacher yet</span>'}</td>
        <td>${numBtn(s, s.total, '')}</td><td>${numBtn(s, s.unreviewed, 'unreviewed')}</td><td>${numBtn(s, s.ok + s.settled, 'ready')}</td><td>${numBtn(s, s.opinion, 'opinion')}</td><td>${numBtn(s, s.delete, 'delete')}</td><td>${numBtn(s, s.disagree, 'disagree')}</td><td>${numBtn(s, s.changed, 'changed')}</td><td>${numBtn(s, s.suggestions, 'suggestions')}</td>
        <td>${s.readyToApprove ? `<button class="ls-btn sm" onclick="lsRvApprove(${R.dash.sets.indexOf(s)})">Approve ${s.readyToApprove} ready</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }
  const can_admin = () => { try{ return currentUser.role === 'Admin'; }catch(e){ return false; } };
  window.lsRvPickClass = function(c){ const a = R.pick, i = a.indexOf(c); if(i < 0) a.push(c); else a.splice(i, 1); paint(); };
  window.lsRvPickAll = function(){ R.pick = [...new Set(R.dash.sets.map(s => s.className))]; paint(); };
  window.lsRvPickSave = async function(){
    const all = [...new Set(R.dash.sets.map(s => s.className))];
    if(!R.pick.length) return toast('Tick at least one class.');
    try{ await api('PUT', '/api/learning-support/settings', { reviewClasses: R.pick.length === all.length ? [] : R.pick }); toast(R.pick.length === all.length ? 'All classes are open for review.' : `Open for review: ${R.pick.join(', ')}.`); R.pick = null; await load(); }catch(e){ toast(e.message); }
  };
  window.lsRvItems = async function(i, filter){
    const s = R.dash.sets[i]; R.cur = s; R.filter = filter || '';
    try{ R.items = await api('GET', `/api/learning-support/review/items?${qs(s)}&filter=${encodeURIComponent(R.filter)}`); R.view = 'items'; R.sure = ''; paint(); window.scrollTo({ top: 0 }); }catch(e){ toast(e.message); }
  };
  const FILTERS = [['', 'All'], ['needsyou', 'Need your decision'], ['ready', 'Ready to approve'], ['unreviewed', 'Not reviewed'], ['changed', 'Changed since reviewed'], ['suggestions', 'New ideas']];
  function stateChip(s){ const L = { unreviewed: ['y', 'Not reviewed'], ok: ['g', 'OK'], opinion: ['y', 'Has an opinion'], delete: ['r', 'Marked for deletion'], disagree: ['r', 'Teachers disagree'], changed: ['b', 'Changed since reviewed'], settled: ['g', 'Opinions dealt with'] }[s] || ['', s]; return `<span class="ls-chip ${L[0]}">${L[1]}</span>`; }
  function vItems(){
    const I = R.items, s = R.cur; if(!I) return '';
    const sug = I.suggestions.length ? `<h3>New questions suggested by teachers</h3>${I.suggestions.map((g, k) => `<div class="ls-card"><div class="ls-row sp"><span><span class="ls-lv l${g.level}">${g.level}</span> <small class="ls-muted">${esc(g.topic)} · from ${esc(g.by)}</small></span><span class="ls-row"><button class="ls-btn sm" onclick="lsRvSug('${g.id}','approve')">✅ Approve into bank</button><button class="ls-btn sm alt" onclick="lsRvSug('${g.id}','add')">Add as draft</button><button class="ls-btn sm" style="background:#d63a5a" onclick="lsRvSug('${g.id}','reject')">❌ Reject</button></span></div>
      <div style="margin-top:6px;font-weight:600">${esc(g.text)}</div><div class="ls-muted">${g.options.map((o, j) => (j === g.correct ? `<b style="color:#188f86">✓ ${LET[j]}. ${esc(o)}</b>` : `${LET[j]}. ${esc(o)}`)).join(' &nbsp;·&nbsp; ')}</div>${g.note ? `<small class="ls-muted">“${esc(g.note)}”</small>` : ''}</div>`).join('')}` : '';
    const cards = R.filter === 'suggestions' ? '' : (I.items.length ? I.items.map((q, k) => itemCard(q, k)).join('') : '<div class="ls-empty">No questions here.</div>');
    return `<div class="ls-row sp"><button class="ls-btn sm alt" onclick="lsRvHome()">◀ Back to all classes</button><b>${esc(setName(s))}</b>${I.counts.readyToApprove ? `<button class="ls-btn sm" onclick="lsRvApproveHere()">Approve ${I.counts.readyToApprove} ready</button>` : '<span></span>'}</div>
      <div class="qr-chips">${FILTERS.map(f => `<button class="${R.filter === f[0] ? 'on' : ''}" onclick="lsRvFilter('${f[0]}')">${f[1]}</button>`).join('')}</div>${sug}${cards}`;
  }
  const vLine = v => `<div class="qr-v ${v.verdict === 'ok' ? 'ok' : v.verdict === 'delete' ? 'dl' : ''} ${v.current ? '' : 'old'}"><b>${esc(v.by)}</b>: ${v.verdict === 'ok' ? 'OK' : v.verdict === 'delete' ? '🗑 delete' : '💬 opinion'}${v.reasons.length ? ' — ' + esc(v.reasons.map(rl).join(', ')) : ''}${v.suggestedLevel ? ` — suggests level ${v.suggestedLevel}` : ''}${v.note ? ` — “${esc(v.note)}”` : ''}${v.current ? '' : ' <i>(before the question was changed)</i>'}${v.status !== 'open' && v.verdict !== 'ok' ? ` <span class="ls-chip">${v.status === 'applied' ? 'applied' : 'kept as is'}</span>` : ''}</div>`;
  function itemCard(q, k){
    const lv = q.verdicts.filter(v => v.current && v.status === 'open' && v.suggestedLevel && v.suggestedLevel !== q.level).map(v => v.suggestedLevel)[0];
    const openOp = q.verdicts.some(v => v.current && v.status === 'open' && v.verdict !== 'ok');
    return `<div class="ls-card"><div class="ls-row sp"><span><span class="ls-lv l${q.level}">${q.level}</span> ${stateChip(q.state)} <small class="ls-muted">${esc(q.topic)}</small></span><span class="ls-row">
        ${lv ? `<button class="ls-btn sm" onclick="lsRvResolve('${q.id}','apply',${lv})">Move to level ${lv}</button>` : ''}
        <button class="ls-btn sm alt" onclick="lsRvEdit(${k})">Edit</button>
        ${openOp ? `<button class="ls-btn sm alt" onclick="lsRvResolve('${q.id}','keep')">Keep as it is</button>` : ''}
        ${R.sure === q.id ? `<button class="ls-btn sm" style="background:#d63a5a" onclick="lsRvResolve('${q.id}','retire')">Yes, remove it</button><button class="ls-btn sm alt" onclick="lsRvSure('')">No</button>` : `<button class="ls-btn sm alt" onclick="lsRvSure('${q.id}')">Remove</button>`}</span></div>
      <div style="margin-top:6px;font-weight:600">${esc(q.text)}</div><div class="ls-muted" style="margin:4px 0">${q.options.map((o, j) => (j === q.correct ? `<b style="color:#188f86">✓ ${LET[j]}. ${esc(o)}</b>` : `${LET[j]}. ${esc(o)}`)).join(' &nbsp;·&nbsp; ')}</div>
      ${q.verdicts.map(vLine).join('')}</div>`;
  }
  window.lsRvSure = function(id){ R.sure = id; paint(); };
  window.lsRvFilter = function(f){ const i = R.dash.sets.findIndex(s => s.className === R.cur.className && s.subject === R.cur.subject && s.skill === R.cur.skill); lsRvItems(i, f); };
  async function refreshItems(){ const i = R.dash.sets.findIndex(s => s.className === R.cur.className && s.subject === R.cur.subject && s.skill === R.cur.skill); try{ R.dash = await api('GET', '/api/learning-support/review/dashboard'); const j = R.dash.sets.findIndex(s => s.className === R.cur.className && s.subject === R.cur.subject && s.skill === R.cur.skill); if(j < 0){ R.view = 'home'; R.items = null; paint(); return; } R.cur = R.dash.sets[j]; R.items = await api('GET', `/api/learning-support/review/items?${qs(R.cur)}&filter=${encodeURIComponent(R.filter)}`); }catch(e){ toast(e.message); } paint(); }
  window.lsRvResolve = async function(qid, action, level){
    try{ await api('POST', '/api/learning-support/review/resolve', { qid, action, level }); R.sure = ''; toast(action === 'retire' ? 'Question removed.' : action === 'apply' ? `Moved to level ${level}.` : 'Kept as it is.'); await refreshItems(); }catch(e){ toast(e.message); }
  };
  window.lsRvSug = async function(id, act){ try{ await api('POST', `/api/learning-support/review/suggestion/${id}/${act}`, {}); toast(act === 'approve' ? 'Approved. It is now in the test bank.' : act === 'add' ? 'Added as a draft. Teachers can review it too.' : 'Rejected.'); await refreshItems(); }catch(e){ toast(e.message); } };
  window.lsRvEdit = function(k){
    const q = R.items.items[k];
    modal(`<h3 style="margin:0">Edit question</h3><p class="ls-muted">It stays a draft. Teachers' earlier opinions will show as "before the question was changed".</p>
      <label>Level</label><select id="edL">${[1, 2, 3, 4, 5].map(n => `<option ${n === q.level ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <label>Question</label><textarea id="edQ" rows="3">${esc(q.text)}</textarea>
      ${[0, 1, 2, 3].map(j => `<label>Answer ${LET[j]}</label><input id="edO${j}" value="${esc(q.options[j] || '')}">`).join('')}
      <label>Correct answer</label><select id="edC">${[0, 1, 2, 3].map(j => `<option value="${j}" ${j === q.correct ? 'selected' : ''}>${LET[j]}</option>`).join('')}</select>
      <label>Chapter or topic</label><input id="edT" value="${esc(q.topic)}"><div id="edErr" style="color:#d63a5a;min-height:1.2em"></div>
      <button class="ls-btn" onclick="lsRvEditSave(${k})">Save</button> <button class="ls-btn alt" onclick="lsRvClose()">Cancel</button>`);
  };
  window.lsRvEditSave = async function(k){
    const q = R.items.items[k], g = id => ($(id) || {}).value || '';
    const options = [0, 1, 2, 3].map(j => g('edO' + j).trim()).filter(Boolean);
    try{ await api('PUT', `/api/learning-support/qbank/${q.id}`, { level: g('edL'), text: g('edQ'), options, correct: Number(g('edC')), topic: g('edT') }); closeM(); toast('Saved (still a draft).'); await refreshItems(); }
    catch(e){ const er = $('edErr'); if(er) er.textContent = e.message; }
  };
  async function approve(s){
    try{ const r = await api('POST', '/api/learning-support/review/approve-ready', { className: s.className, subject: s.subject, skill: s.skill }); toast(`${r.approved} approved${r.left ? `; ${r.left} still waiting` : ''}.`); if(R.view === 'items'){ await refreshItems(); } else { await load(); } }catch(e){ toast(e.message); }
  }
  window.lsRvApprove = function(i){ const s = R.dash.sets[i]; lsRvConfirm(s); };
  window.lsRvApproveHere = function(){ lsRvConfirm(R.cur); };
  window.lsRvConfirm = function(s){
    modal(`<h3 style="margin:0">Approve ${esc(setName(s))}?</h3><p>Only questions that a teacher marked OK (or whose opinions you dealt with) will be approved — ${s.readyToApprove !== undefined ? '<b>' + s.readyToApprove + '</b>' : 'the ready ones'}. Questions with an opinion waiting stay as drafts. Children do not see anything until you also switch the standard test ON.</p>
      <button class="ls-btn" id="qrAp">Yes, approve them</button> <button class="ls-btn alt" onclick="lsRvClose()">Cancel</button>`);
    $('qrAp').onclick = async () => { closeM(); await approve(s); };
  };
  /* assign teachers to a class + subject */
  window.lsRvAssign = async function(){
    let staff = []; try{ const o = await api('GET', '/api/learning-support/overview'); staff = o.staff || []; }catch(e){}
    let list = []; try{ list = (await api('GET', '/api/learning-support/review/assignments')).list; }catch(e){ return toast(e.message); }
    window.__qrAsg = list; window.__qrStaff = staff;
    modal(`<h3 style="margin:0">Assign teachers</h3><p class="ls-muted">Choose the class and subject. Only the teachers who teach that subject in that class are listed. One teacher is enough; two teachers give a second opinion.</p>
      <label>Class · Subject</label><select id="asSet" onchange="lsRvAsgFill()">${R.dash.sets.map((s, i) => `<option value="${i}">${esc(setName(s))}</option>`).join('')}</select>
      <div id="asList" style="max-height:38vh;overflow:auto;border:1px solid var(--line,#cfd6e6);border-radius:8px;padding:6px"></div><div id="asErr" style="color:#d63a5a;min-height:1.2em"></div>
      <button class="ls-btn" onclick="lsRvAsgSave()">Save</button> <button class="ls-btn alt" onclick="lsRvClose()">Close</button>`);
    lsRvAsgFill();
  };
  window.lsRvAsgFill = async function(){
    const s = R.dash.sets[Number($('asSet').value)];
    try{ window.__qrStaff = (await api('GET', `/api/learning-support/review/eligible?className=${encodeURIComponent(s.className)}&subject=${encodeURIComponent(s.subject)}`)).list; }catch(e){ window.__qrStaff = []; }
    const have = new Set((window.__qrAsg || []).filter(a => a.className === s.className && a.subject === s.subject && (a.skill || '') === (s.skill || '')).map(a => a.staffId));
    $('asList').innerHTML = (window.__qrStaff || []).map(t => `<label style="display:flex;gap:8px;align-items:center;padding:5px"><input type="checkbox" style="width:auto;margin:0" value="${esc(t.id)}" ${have.has(t.id) ? 'checked' : ''}> ${esc(t.name)}${t.designation ? ` <small class="ls-muted">${esc(t.designation)}</small>` : ''}</label>`).join('') || '<span class="ls-muted">No teacher is set for this subject in this class yet. Set the subject teacher in Subjects first.</span>';
  };
  window.lsRvAsgSave = async function(){
    const s = R.dash.sets[Number($('asSet').value)], ids = [...document.querySelectorAll('#asList input:checked')].map(x => x.value);
    try{ await api('POST', '/api/learning-support/review/assign', { className: s.className, subject: s.subject, skill: s.skill, staffIds: ids }); toast('Saved.'); closeM(); await load(); }
    catch(e){ const er = $('asErr'); if(er) er.textContent = e.message; }
  };

  /* ---------- Admin: the ON / OFF switch (shown on the Settings tab) ---------- */
  window.lsReviewSettingsCard = function(s){
    const on = !!(s && s.reviewOn);
    return `<div class="ls-card"><div class="ls-row sp"><div><b>Question Review for teachers</b><br><small class="ls-muted">${on ? 'ON — teachers you have assigned can tap through their draft questions and give opinions. They never change a question.' : 'OFF — only you and the Principal can see it. Turn it ON after you have assigned teachers.'}</small></div>
      <button class="ls-btn ${on ? 'alt' : ''}" onclick="lsReviewSwitch(${on ? 'false' : 'true'})">${on ? 'Switch OFF' : 'Switch ON'}</button></div></div>`;
  };
  window.lsReviewSwitch = async function(on){
    try{ await api('PUT', '/api/learning-support/settings', { reviewOn: on }); toast(on ? 'Question Review is ON for assigned teachers.' : 'Question Review is OFF.'); if(window.lsReload) await window.lsReload(); }catch(e){ toast(e.message); }
  };
})();
