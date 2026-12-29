/* Notice read receipts - family side.
   When a Student/Parent login opens the Notices page, the notices shown are reported to the school once per sign-in, so the office can see
   how many families actually read each notice (Communication > message > Delivery report). Nothing is shown to the family and nothing is
   sent to them. "View as" sessions never report. The server re-checks that each notice really was meant for this child. */
(function(){
  const seen = new Set();
  window.rrMarkNoticesRead = function(ids){
    try{
      if(!currentUser || (currentUser.role !== 'Parent' && currentUser.role !== 'Student')) return;
      if(currentUser.impersonatedBy || document.getElementById('viewingAsBar')) return;
      const fresh = (ids || []).filter(id => id && !seen.has(id)).slice(0, 50);
      if(!fresh.length) return;
      fresh.forEach(id => seen.add(id));
      fetch('/api/comms-reads', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, typeof actorHeaders === 'function' ? actorHeaders() : {}), body: JSON.stringify({ messageIds: fresh }) })
        .then(r => { if(!r.ok) fresh.forEach(id => seen.delete(id)); })
        .catch(() => fresh.forEach(id => seen.delete(id)));
    }catch(e){}
  };
})();
