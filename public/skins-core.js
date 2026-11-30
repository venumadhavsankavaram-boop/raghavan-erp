/* ===== School look: skins + patterns =====
   Loaded in <head>, before the page paints, so there is no flash of the old look.
   The Admin picks ONE skin and ONE pattern for the whole school (saved on the server, /api/ui-theme).
   A skin only re-colours the existing colour variables, fonts and corner roundness; no screen's own logic is touched.
   "classic" is the original look and adds nothing. Status colours (green/amber/red/blue) never change with a skin.
   Dark mode (the moon button) still wins for colours on every skin except Midnight, which is dark in both modes. */
(function(){
  if(window.ERP_SKINS) return;
  var G = 'https://fonts.googleapis.com/css2?family=';
  var SKINS = {
    classic:  { name:'Classic', blurb:'The original look: deep indigo, magenta and gold. Nothing changes.', swatch:['#211A4E','#D11073','#CB9A2E','#FFFBF3'] },
    slate:    { name:'Slate Pro', blurb:'Cool grey and indigo with crisp, small corners. Clean and modern, like a top business app.',
      bg:'#F6F7F9', surface:'#FFFFFF', ink:'#0F172A', inkSoft:'#475569', navy:'#0F172A', accent:'#4F46E5', accentDeep:'#3730A3', accent2:'#0EA5E9', side:'#0F172A', sideDeep:'#020617', border:'#E2E8F0', radius:'8px', head:"'Inter'", body:"'Inter'", fonts:G+'Inter:wght@400;500;600;700;800&display=swap' },
    ivory:    { name:'Ivory & Ink', blurb:'Warm paper-white with forest green and a serif heading. Calm, scholarly and quiet.',
      bg:'#F7F3EA', surface:'#FFFDF8', ink:'#1F2A24', inkSoft:'#55615A', navy:'#1F2A24', accent:'#1F5D4A', accentDeep:'#143F32', accent2:'#B8893B', side:'#1F3A30', sideDeep:'#14261F', border:'rgba(31,42,36,.16)', radius:'4px', head:"'Fraunces'", body:"'Inter'", fonts:G+'Fraunces:wght@600;700&family=Inter:wght@400;500;600;700&display=swap' },
    midnight: { name:'Midnight', blurb:'A true dark look for everyone, with violet and teal highlights. Easy on the eyes in the evening.', dark:true,
      bg:'#0B0F1A', surface:'#131A2A', ink:'#E8ECF4', inkSoft:'#9AA6BD', navy:'#C7D0E2', accent:'#6B46FF', accentDeep:'#4F2FD6', accent2:'#2DD4BF', side:'#080B14', sideDeep:'#04060C', border:'rgba(255,255,255,.10)', radius:'12px', head:"'Inter'", body:"'Inter'", fonts:G+'Inter:wght@400;500;600;700;800&display=swap', shadow:'none' },
    campus:   { name:'Bright Campus', blurb:'Fresh sky-blue with a green highlight and very round corners. Friendly and cheerful for parents and students.',
      bg:'#F3F8FF', surface:'#FFFFFF', ink:'#12263F', inkSoft:'#4A5F78', navy:'#12263F', accent:'#1A66D6', accentDeep:'#1450A8', accent2:'#12B76A', side:'#12325A', sideDeep:'#0B2140', border:'#D6E4F7', radius:'18px', head:"'Plus Jakarta Sans'", body:"'Plus Jakarta Sans'", fonts:G+'Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap' },
    royal:    { name:'Royal Navy & Gold', blurb:'Deep navy with gold and a classic serif heading. Formal and traditional, like a long-established school.',
      bg:'#FBF9F4', surface:'#FFFFFF', ink:'#101830', inkSoft:'#4B5470', navy:'#101830', accent:'#1B2A5E', accentDeep:'#111B40', accent2:'#C9A227', side:'#0E1530', sideDeep:'#070B1D', border:'rgba(16,24,48,.14)', radius:'6px', head:"'Playfair Display'", body:"'DM Sans'", fonts:G+'Playfair+Display:wght@600;700&family=DM+Sans:wght@400;500;600;700&display=swap' },
    saffron:  { name:'Saffron Heritage', blurb:'Warm saffron and deep maroon with a leaf-green accent. Rooted in Indian colours, welcoming and local.',
      bg:'#FFF8EE', surface:'#FFFFFF', ink:'#2B1A10', inkSoft:'#6A4B3A', navy:'#2B1A10', accent:'#B34700', accentDeep:'#8A3600', accent2:'#1E7B4F', side:'#5A1F12', sideDeep:'#3B1209', border:'rgba(90,31,18,.16)', radius:'12px', head:"'DM Sans'", body:"'DM Sans'", fonts:G+'DM+Sans:wght@400;500;600;700;800&display=swap' },
    ocean:    { name:'Ocean Teal', blurb:'Deep sea-green with mint-white pages and an amber highlight. Fresh and calm for long sessions.',
      bg:'#F2FAF9', surface:'#FFFFFF', ink:'#0B2B2A', inkSoft:'#44615F', navy:'#0B2B2A', accent:'#0F766E', accentDeep:'#0B5A54', accent2:'#F59E0B', side:'#0B3B3A', sideDeep:'#062624', border:'rgba(11,59,58,.15)', radius:'14px', head:"'Manrope'", body:"'Manrope'", fonts:G+'Manrope:wght@400;500;600;700;800&display=swap' },
    rose:     { name:'Rose Blush', blurb:'Soft blush with raspberry and violet and very round corners. Playful and caring, ideal for a primary school.',
      bg:'#FFF5F7', surface:'#FFFFFF', ink:'#3A1626', inkSoft:'#74495D', navy:'#3A1626', accent:'#BE185D', accentDeep:'#9D174D', accent2:'#7C3AED', side:'#4A1D3A', sideDeep:'#2E1124', border:'#F6D5DF', radius:'20px', head:"'Nunito'", body:"'Nunito'", fonts:G+'Nunito:wght@400;600;700;800&display=swap' },
    contrast: { name:'High Contrast', blurb:'Pure black on white, strong borders and one deep-blue action colour. For bright rooms, older eyes and printing.',
      bg:'#FFFFFF', surface:'#FFFFFF', ink:'#000000', inkSoft:'#2B2B2B', navy:'#000000', accent:'#0032B8', accentDeep:'#002488', accent2:'#006B3C', side:'#000000', sideDeep:'#000000', border:'rgba(0,0,0,.75)', radius:'6px', head:"'Inter'", body:"'Inter'", fonts:G+'Inter:wght@400;500;600;700;800&display=swap', shadow:'none' }
  };
  var FALL_H = ",'Noto Sans Telugu','Nirmala UI','Gautami',sans-serif";
  var PATTERNS = {
    none:      { name:'Plain', blurb:'No pattern.', css:'' },
    dots:      { name:'Dot grid', blurb:'Small dots. Quiet and neutral.', img:'radial-gradient(rgba(33,26,78,.20) 1.5px,transparent 1.5px)', size:'18px 18px' },
    graph:     { name:'Graph paper', blurb:'Fine squares, like a school notebook.', img:'linear-gradient(rgba(31,93,74,.14) 1px,transparent 1px),linear-gradient(90deg,rgba(31,93,74,.14) 1px,transparent 1px)', size:'24px 24px' },
    diagonals: { name:'Fine diagonals', blurb:'Thin slanted lines.', img:'repeating-linear-gradient(45deg,rgba(79,70,229,.13) 0 2px,transparent 2px 14px)', size:'auto' },
    mesh:      { name:'Soft colour mesh', blurb:'Gentle blue, green and violet glow.', img:'radial-gradient(at 20% 20%,rgba(26,102,214,.30),transparent 52%),radial-gradient(at 80% 30%,rgba(18,183,106,.24),transparent 52%),radial-gradient(at 50% 95%,rgba(124,58,237,.20),transparent 56%)', size:'auto' },
    ripples:   { name:'Ripples', blurb:'Calm circles spreading out.', img:'repeating-radial-gradient(circle at 82% 18%,rgba(15,118,110,.18) 0 2px,transparent 2px 22px)', size:'auto' },
    zigzag:    { name:'Textile zigzag', blurb:'Woven-cloth zigzag, festive.', img:'linear-gradient(135deg,rgba(179,71,0,.11) 25%,transparent 25%),linear-gradient(225deg,rgba(179,71,0,.11) 25%,transparent 25%),linear-gradient(315deg,rgba(30,123,79,.10) 25%,transparent 25%),linear-gradient(45deg,rgba(30,123,79,.10) 25%,transparent 25%)', size:'28px 28px', pos:'-14px 0,-14px 0,0 0,0 0' },
    lattice:   { name:'Gold lattice', blurb:'Fine crossed lines in gold, formal.', img:'repeating-linear-gradient(45deg,rgba(201,162,39,.36) 0 1px,transparent 1px 20px),repeating-linear-gradient(-45deg,rgba(201,162,39,.36) 0 1px,transparent 1px 20px)', size:'auto' }
  };
  function rgb(h){ h = String(h).replace('#',''); if(h.length === 3) h = h.replace(/./g, '$&$&'); return parseInt(h.slice(0,2),16)+','+parseInt(h.slice(2,4),16)+','+parseInt(h.slice(4,6),16); }
  function tokens(k){
    var s = SKINS[k];
    return '--cream:'+s.bg+';--white:'+s.surface+';--ink:'+s.ink+';--ink-soft:'+s.inkSoft+';--navy:'+s.navy+';--border:'+s.border+';'
      + '--magenta:'+s.accent+';--magenta-deep:'+s.accentDeep+';--gold-soft:'+s.accent2+';'
      + '--login-accent:'+(s.dark ? s.accent : s.side)+';--login-accent-deep:'+(s.dark ? s.accentDeep : s.sideDeep)+';--login-accent-soft:color-mix(in srgb,'+s.accent2+' 38%,'+s.surface+');--login-accent-rgb:'+rgb(s.dark ? s.accent : s.side)+';'
      + (s.dark ? '--brand-navy:'+s.side+';--brand-navy-deep:'+s.sideDeep+';' : '')
      + (s.shadow ? '--shadow:'+s.shadow+';--shadow-hover:'+s.shadow+';' : '');
  }
  var RADIUS_SEL = ['.login-card','.btn','input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])','select','textarea','.fee-sum-card','.at-kpi','.sf-hero','.sf-card','.sf-kpi','.acct-card','.profile-card','.profile-head','.table-wrap','.acx-panel','.fpx-card','.cat-card','.modern-class-card','.overview-panel','.cat-donut-panel'];
  function buildCss(skin, pattern){
    var out = '', s = SKINS[skin];
    if(skin !== 'classic' && s){
      var sel = s.dark ? 'html[data-skin="'+skin+'"]' : 'html[data-skin="'+skin+'"]:not([data-theme="dark"])';
      out += sel + '{' + tokens(skin) + (s.dark ? 'color-scheme:dark;' : '') + '}';
      out += 'html[data-skin="'+skin+'"]{--font-head:'+s.head+FALL_H+';--font-body:'+s.body+FALL_H+';--skin-radius:'+s.radius+';}';
      out += RADIUS_SEL.map(function(x){ return 'html[data-skin="'+skin+'"] '+x; }).join(',') + '{border-radius:var(--skin-radius)}';
      if(s.dark){
        out += 'html[data-skin="'+skin+'"] body{background:var(--cream);color:var(--ink)}'
          + 'html[data-skin="'+skin+'"] input,html[data-skin="'+skin+'"] select,html[data-skin="'+skin+'"] textarea{background:var(--white);color:var(--ink);border-color:var(--border)}'
          + 'html[data-skin="'+skin+'"] .btn-primary{color:#fff}'
          + 'html[data-skin="'+skin+'"] .toast{background:var(--login-accent-deep);color:#fff}';
      }
      if(skin === 'contrast'){
        out += 'html[data-skin="contrast"] :focus-visible{outline:3px solid #0032B8;outline-offset:2px}html[data-skin="contrast"] .btn,html[data-skin="contrast"] input,html[data-skin="contrast"] select,html[data-skin="contrast"] textarea{border:2px solid #000}';
      }
    }
    var p = PATTERNS[pattern];
    if(p && p.img && !(s && s.dark) && skin !== 'contrast'){
      var img = p.img, pos = p.pos ? ('background-position:'+p.pos+';') : '';
      out += '.login-overlay::before{content:"";position:absolute;inset:0;pointer-events:none;background-image:'+img+';background-size:'+p.size+';'+pos+'}'
        + '.login-overlay .login-card{position:relative;z-index:1}'
        + '.sf-hero,.profile-head{background-image:'+img+';background-size:'+p.size+';'+pos+'}';
    }
    return out;
  }
  function ensureFont(skin){
    var s = SKINS[skin]; if(!s || !s.fonts) return;
    var id = 'skinFont-' + skin; if(document.getElementById(id)) return;
    var l = document.createElement('link'); l.id = id; l.rel = 'stylesheet'; l.href = s.fonts; document.head.appendChild(l);
  }
  function applySkin(skin, pattern, remember){
    if(!SKINS[skin]) skin = 'classic'; if(!PATTERNS[pattern]) pattern = 'none';
    var root = document.documentElement;
    root.setAttribute('data-skin', skin); root.setAttribute('data-pattern', pattern);
    var st = document.getElementById('skinCss');
    if(!st){ st = document.createElement('style'); st.id = 'skinCss'; document.head.appendChild(st); }
    st.textContent = buildCss(skin, pattern);
    ensureFont(skin);
    window.ERP_SKIN_NOW = { skin: skin, pattern: pattern };
    if(remember !== false){ try{ localStorage.setItem('erp-skin', JSON.stringify({ skin: skin, pattern: pattern })); }catch(e){} }
    try{ window.dispatchEvent(new CustomEvent('erp-skin-changed', { detail: { skin: skin, pattern: pattern } })); }catch(e){}
  }
  window.ERP_SKINS = SKINS; window.ERP_PATTERNS = PATTERNS; window.applySkin = applySkin;
  var saved = null; try{ saved = JSON.parse(localStorage.getItem('erp-skin') || 'null'); }catch(e){}
  applySkin(saved && saved.skin, saved && saved.pattern, false);
})();
