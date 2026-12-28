/* Show / hide password: puts a small eye button inside every password box (sign-in, change password, new logins) so people can check what they typed.
   Presentation only - the box stays a normal password field, nothing is sent or stored differently. It always starts hidden, and goes back to
   hidden when the person leaves the box. */
(function(){
  const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-7 0-11-7-11-7a19.8 19.8 0 0 1 5.06-5.94M9.9 4.24A10.9 10.9 0 0 1 12 4c7 0 11 7 11 7a19.9 19.9 0 0 1-3.17 4.19M14.12 14.12A3 3 0 1 1 9.88 9.88"/><path d="M1 1l22 22"/></svg>';

  function dress(input){
    if(!input || input.__eye || input.type !== 'password' || !input.parentNode) return;
    input.__eye = true;
    const cs = getComputedStyle(input);
    // Boxes that already sit in a positioned wrapper with a left icon (the sign-in screen) get the button inside that wrapper; others get their own.
    const inIconWrap = input.parentNode.classList && input.parentNode.classList.contains('input-icon-wrap');
    let wrap = input.parentNode;
    if(!inIconWrap){
      wrap = document.createElement('span');
      wrap.className = 'pw-eye-wrap';
      wrap.style.cssText = 'position:relative;display:' + (cs.display === 'block' || input.style.width === '100%' || cs.width === input.parentNode.clientWidth + 'px' ? 'block' : 'inline-block') + ';max-width:100%;';
      input.parentNode.insertBefore(wrap, input);
      wrap.appendChild(input);
    }
    input.style.paddingRight = '40px';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pw-eye-btn'; b.tabIndex = 0;
    b.setAttribute('aria-label', 'Show password'); b.setAttribute('title', 'Show password');
    b.style.cssText = 'position:absolute;right:6px;top:50%;transform:translateY(-50%);border:0;background:transparent;cursor:pointer;padding:4px;line-height:0;color:#6b7280;border-radius:6px';
    b.innerHTML = EYE;
    const set = show => { input.type = show ? 'text' : 'password'; b.innerHTML = show ? EYE_OFF : EYE; const t = show ? 'Hide password' : 'Show password'; b.setAttribute('aria-label', t); b.setAttribute('title', t); };
    b.addEventListener('mousedown', e => e.preventDefault());   // keep the cursor in the box
    b.addEventListener('click', () => { set(input.type === 'password'); try{ input.focus(); }catch(e){} });
    input.addEventListener('blur', () => { setTimeout(() => { if(document.activeElement !== b && input.type === 'text' && input.__eye) set(false); }, 150); });
    wrap.appendChild(b);
  }
  function scan(root){ try{ (root || document).querySelectorAll('input[type="password"]').forEach(dress); }catch(e){} }
  scan();
  new MutationObserver(muts => { for(const m of muts){ for(const n of m.addedNodes){ if(n.nodeType === 1){ if(n.matches && n.matches('input[type="password"]')) dress(n); else if(n.querySelector) scan(n); } } } }).observe(document.documentElement, { childList: true, subtree: true });
})();
