/* Sticky tables: wide tables no longer make you scroll down and then sideways to reach the buttons.
   Any table that is wider than its box (Payroll, Fees, Exams, Staff ...) gets, on desktop and tablet:
     - the header row pinned at the top of the table box,
     - the first column (name) pinned on the left,
     - the last column pinned on the right when it holds action buttons (Approve, Edit, Print ...),
     - the box itself limited to the screen height, so the header and the buttons stay in view.
   Tables that already fit are left exactly as they were. Phones keep the normal swipe-sideways table.
   Nothing here changes any data or permission: it only changes how the table is laid out. */
(function(){
  if(window.__stickyTables) return; window.__stickyTables = true;
  const WIDE = '(min-width:821px)';
  const SEL = '.table-wrap, div[style*="overflow-x:auto"], div[style*="overflow-x: auto"]';

  function css(){
    if(document.getElementById('stkCss')) return;
    const s = document.createElement('style'); s.id = 'stkCss';
    s.textContent = `
      @media ${WIDE}{
        .stk{overflow:auto!important; max-height:calc(100vh - 170px); overscroll-behavior:contain;}
        .stk > table{border-collapse:separate; border-spacing:0; width:max-content; min-width:100%;}
        .stk thead th{position:sticky; top:0; z-index:3; background:var(--cream,#f6f2ea);}
        .stk tfoot td{position:sticky; bottom:0; z-index:3; background:var(--cream,#f6f2ea);}
        .stk td.stk-l, .stk th.stk-l{position:sticky; left:0; z-index:2; background:var(--white,#fff); box-shadow:inset -1px 0 0 var(--border,#e5e0d5);}
        .stk td.stk-r, .stk th.stk-r{position:sticky; right:0; z-index:2; background:var(--white,#fff); box-shadow:inset 1px 0 0 var(--border,#e5e0d5), -8px 0 10px -8px rgba(0,0,0,.18); min-width:250px; width:250px; max-width:270px; white-space:normal;}
        .stk thead th.stk-l, .stk thead th.stk-r{z-index:4; background:var(--cream,#f6f2ea);}
        .stk tfoot td.stk-l, .stk tfoot td.stk-r{z-index:4; background:var(--cream,#f6f2ea);}
        .stk tbody tr:hover td.stk-l, .stk tbody tr:hover td.stk-r{background:#eef6f5;}
      }`;
    document.head.appendChild(s);
  }

  function hasButtons(cell){ return !!(cell && cell.querySelector('button, a[onclick], a[href], .btn, .btn-edit-text')); }

  function pin(wrap){
    const table = wrap.querySelector(':scope > table');
    if(!table || !table.rows.length) return;
    const wide = window.matchMedia(WIDE).matches;
    // Measure with the pinning switched off, so a pinned (narrower) column can never flip the answer back and forth.
    wrap.classList.remove('stk');
    table.querySelectorAll('.stk-l, .stk-r').forEach(c => c.classList.remove('stk-l', 'stk-r'));
    const overflows = wide && wrap.offsetParent !== null && wrap.scrollWidth > wrap.clientWidth + 4;
    if(!overflows) return;
    wrap.classList.add('stk');
    const rows = Array.from(table.rows);
    // does the last column hold action buttons? (header says Action(s)/blank, or most body rows have a button there)
    const body = Array.from(table.tBodies).flatMap(b => Array.from(b.rows));
    const lastCells = body.map(r => r.cells[r.cells.length - 1]).filter(Boolean);
    const withBtn = lastCells.filter(hasButtons).length;
    const head = table.tHead && table.tHead.rows[0];
    const lastHead = head ? head.cells[head.cells.length - 1] : null;
    const headTxt = lastHead ? lastHead.textContent.trim().toLowerCase() : '';
    const actionCol = lastCells.length > 0 && (withBtn >= Math.ceil(lastCells.length / 2)) && (/^(actions?|manage|options|)$/.test(headTxt) || withBtn === lastCells.length);
    rows.forEach(r => {
      const cells = r.cells; if(!cells.length) return;
      cells[0].classList.add('stk-l');
      if(actionCol) cells[cells.length - 1].classList.add('stk-r');
    });
  }

  function scan(){
    css();
    document.querySelectorAll(SEL).forEach(w => { try{ pin(w); }catch(e){} });
  }

  let timer = null;
  function later(){ clearTimeout(timer); timer = setTimeout(scan, 160); }

  function start(){
    scan();
    try{ new MutationObserver(later).observe(document.body, { childList:true, subtree:true }); }catch(e){}
    window.addEventListener('resize', later);
    window.addEventListener('load', later);
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.stickyTablesRescan = scan;
})();
