/* Attendance when the signal drops - if the connection fails while a teacher presses "Save attendance",
   the marks are kept on this phone and sent by themselves when the signal is back. Nothing is lost, nothing is saved twice,
   and nobody's newer change is overwritten: a mark is only sent if the server has no different mark for that child,
   day and session; if it does, that mark is left alone and the teacher is told to check it.
   Works while the page is open (the app is still online-only at start-up, on purpose: fee and attendance data must be live). */
(function(){
  'use strict';
  const QKEY = 'att-offline-queue', MAX_AGE_MS = 7 * 24 * 3600 * 1000;

  // Pure rule (tested): which waiting marks can go now, which are already there, which clash with a different server mark.
  function planReplay(queue, records, nowMs){
    const byKey = new Map();
    (records || []).forEach(r => byKey.set(r.studentId + '|' + r.date + '|' + r.session, r));
    const toAdd = [], already = [], clash = [], expired = [];
    (queue || []).forEach(q => {
      if(nowMs && q.at && nowMs - q.at > MAX_AGE_MS){ expired.push(q); return; }
      const ex = byKey.get(q.studentId + '|' + q.date + '|' + q.session);
      if(!ex){ toAdd.push(q); byKey.set(q.studentId + '|' + q.date + '|' + q.session, q); }
      else if(ex.status === q.status) already.push(q);
      else clash.push(q);
    });
    return { toAdd, already, clash, expired };
  }
  // Same rule as the Save button: which rows would that press have written.
  function rowsFor(marks, date, sessions, uid, at){
    const out = [];
    Object.keys(marks || {}).forEach(studentId => sessions.forEach(session =>
      out.push({ id: 'att_' + studentId + '_' + date + '_' + session, studentId, date, session, status: marks[studentId], user: uid, at })));
    return out;
  }
  if(typeof window === 'undefined'){ if(typeof globalThis !== 'undefined') globalThis.__attOfflineRules = { planReplay, rowsFor }; return; }

  const read = () => { try{ return JSON.parse(localStorage.getItem(QKEY) || '[]'); }catch(e){ return []; } };
  const write = q => { try{ if(q.length) localStorage.setItem(QKEY, JSON.stringify(q)); else localStorage.removeItem(QKEY); }catch(e){} };
  const uid = () => (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || '';
  const mine = () => read().filter(x => x.user === uid());

  function banner(){
    let b = document.getElementById('attOfflineBar');
    const n = uid() ? mine().length : 0;
    if(!n){ if(b) b.remove(); return; }
    if(!b){
      b = document.createElement('div'); b.id = 'attOfflineBar';
      b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9998;max-width:calc(100vw - 24px);background:#fff7e6;color:#5a3b00;border:1px solid #f2a65a;border-radius:12px;padding:9px 12px;font-size:.84rem;box-shadow:0 8px 24px -10px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center';
      document.body.appendChild(b);
    }
    b.innerHTML = '';
    const t = document.createElement('span'); t.textContent = '⏳ ' + n + ' attendance mark' + (n === 1 ? ' is' : 's are') + ' waiting on this phone. They will be sent when the signal is back.';
    const btn = document.createElement('button'); btn.className = 'btn btn-ghost btn-sm'; btn.type = 'button'; btn.textContent = 'Send now';
    btn.onclick = () => flush(true);
    b.appendChild(t); b.appendChild(btn);
  }

  let flushing = false;
  async function flush(manual){
    if(flushing || !uid()) return;
    const waiting = mine(); if(!waiting.length){ banner(); return; }
    if(navigator.onLine === false){ if(manual) showToast('Still no signal - the marks are safe on this phone.'); return; }
    flushing = true;
    try{
      await loadAttendanceRecordsData();                       // fresh copy from the server
      if(usingLocalFallback){ if(manual) showToast('The server could not be reached yet - the marks are safe on this phone.'); return; }
      const plan = planReplay(waiting, attendanceRecords, Date.now());
      let sentOk = true;
      if(plan.toAdd.length){
        plan.toAdd.forEach(q => attendanceRecords.push({ id: q.id, studentId: q.studentId, date: q.date, session: q.session, status: q.status }));
        window.__saveLocked = null; window.__saveRejected = null;
        const ok = await storageSet(ATTENDANCE_KEY, attendanceRecords);
        if(ok !== true){
          sentOk = false;
          const why = window.__saveLocked || window.__saveRejected;
          await loadAttendanceRecordsData();
          if(why){ sentOk = true; showToast('Some waiting attendance marks were refused: ' + why); }   // refused for good: do not retry forever
        }
      }
      if(!sentOk) return;                                      // network again: keep everything, try later
      const done = new Set(waiting.map(q => q.id + '|' + q.at));
      write(read().filter(x => !(x.user === uid() && done.has(x.id + '|' + x.at))));
      const parts = [];
      if(plan.toAdd.length) parts.push(plan.toAdd.length + ' attendance mark' + (plan.toAdd.length === 1 ? '' : 's') + ' sent');
      if(plan.clash.length) parts.push(plan.clash.length + ' left unchanged because someone had already marked it differently - please check');
      if(plan.expired.length) parts.push(plan.expired.length + ' older than 7 days were dropped');
      if(parts.length) showToast(parts.join('; ') + '.');
      if(typeof renderAttendanceBody === 'function' && document.getElementById('attendanceBody')) { try{ renderAttendanceBody(); }catch(e){} }
    }catch(e){ /* try again on the next tick */ }
    finally{ flushing = false; banner(); }
  }

  function wrap(){
    if(typeof saveAttendance !== 'function' || saveAttendance.__offlineWrapped) return;
    const orig = saveAttendance;
    const wrapped = async function(){
      const marks = Object.assign({}, pendingMarks), date = attMarkDate;
      const both = attApplyBothSessions && canUseBothSessionsShortcut() && !attIsSingleSession(date);
      const sessions = both ? ATT_SESSIONS.slice() : [attIsSingleSession(date) ? 'Morning' : attMarkSession];
      window.__saveLocked = null; window.__saveRejected = null;
      await orig.apply(this, arguments);
      // A save that did not reach the server, and was not refused on purpose, goes into the waiting list.
      if(Object.keys(marks).length && usingLocalFallback && !window.__saveLocked && !window.__saveRejected && uid()){
        const rows = rowsFor(marks, date, sessions, uid(), Date.now());
        const q = read().filter(x => !(x.user === uid() && rows.some(r => r.id === x.id)));   // a newer press replaces an older one
        write(q.concat(rows));
        showToast('No signal - ' + rows.length + ' attendance mark' + (rows.length === 1 ? '' : 's') + ' kept on this phone. They will be sent automatically.');
        banner();
      }
    };
    wrapped.__offlineWrapped = true;
    saveAttendance = wrapped;
  }
  document.addEventListener('DOMContentLoaded', () => {
    wrap();
    window.addEventListener('online', () => flush(false));
    setInterval(() => { if(uid() && mine().length) flush(false); else banner(); }, 20000);
  });
  window.__attOffline = { flush, planReplay };
})();
