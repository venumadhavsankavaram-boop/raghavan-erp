/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* Phone Sign out: the always-visible button at the top right of the screen on phones.
   It asks once ("Sign out?") so a stray tap cannot end someone's session, then uses the same logout() as the menu. */
(function(){
  'use strict';
  let busy = false;
  window.phoneSignOut = async function(){
    if(busy) return;
    busy = true;
    try{
      let ok = true;
      if(typeof showConfirmDialog === 'function') ok = await showConfirmDialog('Sign out of the ERP on this phone?');
      if(ok && typeof logout === 'function') logout();
    } finally { busy = false; }
  };
})();
