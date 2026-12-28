/* Simultaneous-edit protection (browser side). The rules live in edit-conflict-rules.js on the server.
   Every read of a shared settings / list blob also says which version it is (header X-Kv-Rev, or X-Kv-Revs for the sign-in batch).
   We remember it, and send it back with the next save of that same blob (header x-kv-rev). If someone else saved in between, the server
   refuses (409) and NOTHING is overwritten; the person is told in plain words and offered a reload.
   Nothing else changes: a save of something we never read is sent exactly as before. */
(function(){
  if(window.__editGuard) return; window.__editGuard = true;
  if(typeof window.fetch !== 'function') return;
  const origFetch = window.fetch.bind(window);
  const revs = {};                       // key -> version last read or saved by this browser
  const KV = /^\/api\/kv\/([^\/?#]+)/;
  let asking = false;

  function sameOriginPath(input){
    try{
      const u = new URL(typeof input === 'string' ? input : (input && input.url) || '', location.origin);
      return u.origin === location.origin ? u.pathname : null;
    }catch(e){ return null; }
  }
  function sayConflict(){
    if(asking) return; asking = true;
    const text = 'Someone else saved changes here at the same moment, so your last change was NOT saved (theirs is safe). Reload to see the latest, then make your change again.';
    const done = () => { asking = false; };
    try{
      if(typeof showConfirmDialog === 'function'){
        showConfirmDialog(text, { title:'Saved by someone else just now', okText:'Reload now', cancelText:'Not now' })
          .then(ok => { done(); if(ok) location.reload(); }, done);
        return;
      }
    }catch(e){}
    try{ if(typeof showToast === 'function') showToast(text); }catch(e){}
    setTimeout(done, 5000);
  }

  window.__kvRevs = revs;                // for tests and support only
  window.fetch = async function(input, init){
    const path = sameOriginPath(input);
    const m = path && KV.exec(path);
    const key = m ? decodeURIComponent(m[1]) : null;
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if(key && method === 'PUT' && typeof input === 'string' && revs[key]){
      try{
        const h = new Headers((init && init.headers) || {});
        if(!h.has('x-kv-rev')) h.set('x-kv-rev', revs[key]);
        init = Object.assign({}, init, { headers: h });
      }catch(e){}
    }
    const res = await origFetch(input, init);
    try{
      if(key){
        if(method === 'GET' && res.ok){ const r = res.headers.get('X-Kv-Rev'); if(r) revs[key] = r; }
        else if(method === 'PUT'){
          if(res.ok){ let r = null; try{ r = (await res.clone().json()).rev; }catch(e){} if(r) revs[key] = r; else delete revs[key]; }
          else if(res.status === 409){ let c = null; try{ c = (await res.clone().json()).code; }catch(e){} if(c === 'kv_conflict') sayConflict(); }
        }
      } else if(path === '/api/kv-batch' && res.ok){
        const h = res.headers.get('X-Kv-Revs');
        if(h){ const o = JSON.parse(h); Object.keys(o).forEach(k => { revs[k] = o[k]; }); }
      }
    }catch(e){}
    return res;
  };
})();
