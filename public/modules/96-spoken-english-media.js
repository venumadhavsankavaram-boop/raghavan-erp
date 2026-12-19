/* Copyright (c) 2026 SVM EdTech. All rights reserved. Proprietary and confidential.
   Unauthorised copying, modification or distribution of this file is prohibited. See LICENSE. */
/* ============================================================================
   Spoken English - pictures, how-to guides and the four lesson parts (add-on; only sent to schools that have it).
   Every lesson can have four parts, each checked by a mentor:
     🎧 Tune In   a short conversation read out by the phone's own voice, then questions (marked straight away)
     📖 Read Out      read a passage, record it, listen back, send it to the mentor (or practise only: a school setting)
     🗣️ Talk Time      a speaking task with ideas; record and send to the mentor, who marks it on the rubric
     ✍️ Pen It Down     a short writing task; the mentor approves it or sends it back with what to correct
   Pictures are drawn here as SVG (no image files, so they load fast on slow internet). The how-to guides are short
   animations with the steps read aloud. A school can add its own video to any lesson (YouTube or an https .mp4 link).
   The rules (who may hear, consent, approval, the 60-day delete) are enforced by addons/spoken-english.js.
   ========================================================================== */
(function(){
  'use strict';
  const H = () => (window.SE && window.SE._h) || null;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = id => document.getElementById(id);
  const tt = (en, te) => { const h = H(); return h ? h.tt(en, te) : en; };
  const toast = m => { const h = H(); if(h) h.toast(m); };

  /* ======================= pictures ======================= */
  const SKIN = ['#8d5524', '#a0662f', '#c68642', '#b5773f', '#7a4a1e'];
  const CLOTH = ['#2f6fb3', '#c0392b', '#16a085', '#8e44ad', '#d35400', '#2c3e50', '#b03a6b', '#1e8449'];
  const hash = s => { let h = 7; for(const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  /** One person, standing at x (feet at y). look: man | woman | boy | girl | teacher-m | teacher-f */
  function person(x, y, p, i){
    const look = String(p.look || (i % 2 ? 'woman' : 'man'));
    const kid = /boy|girl/.test(look), fem = /woman|girl|teacher-f|madam/.test(look);
    const h = hash(p.name || look + i), skin = SKIN[h % SKIN.length], cloth = p.color || CLOTH[(h >> 3) % CLOTH.length], cloth2 = CLOTH[(h >> 6) % CLOTH.length];
    const s = kid ? 0.72 : 1;
    const g = [];
    g.push(`<g transform="translate(${x},${y}) scale(${s})">`);
    // legs / sari
    if(fem && !kid) g.push(`<path d="M-20 0 L-15 -62 L15 -62 L20 0 Z" fill="${cloth}"/><path d="M-15 -62 L15 -62 L-8 -10 Z" fill="${cloth2}" opacity=".55"/>`);
    else if(fem) g.push(`<path d="M-17 -20 L-13 -55 L13 -55 L17 -20 Z" fill="${cloth}"/><rect x="-9" y="-20" width="5" height="20" fill="${skin}"/><rect x="4" y="-20" width="5" height="20" fill="${skin}"/>`);
    else g.push(`<rect x="-12" y="-40" width="10" height="40" rx="3" fill="#34495e"/><rect x="2" y="-40" width="10" height="40" rx="3" fill="#34495e"/>`);
    // body
    g.push(`<rect x="-16" y="-92" width="32" height="${fem && !kid ? 34 : 54}" rx="10" fill="${fem && !kid ? cloth2 : cloth}"/>`);
    if(fem && !kid) g.push(`<path d="M-16 -88 Q10 -80 16 -60 L16 -58 L-6 -58 Z" fill="${cloth}"/>`);
    // arms (one raised when speaking)
    g.push(p.say ? `<path d="M14 -86 Q30 -96 30 -112" stroke="${skin}" stroke-width="7" stroke-linecap="round" fill="none"/>` : `<path d="M14 -86 Q22 -70 20 -56" stroke="${skin}" stroke-width="7" stroke-linecap="round" fill="none"/>`);
    g.push(`<path d="M-14 -86 Q-22 -70 -20 -56" stroke="${skin}" stroke-width="7" stroke-linecap="round" fill="none"/>`);
    // head
    if(fem && !kid) g.push(`<circle cx="-12" cy="-122" r="8" fill="#1b1b1b"/>`);   // hair bun, behind the head
    g.push(`<rect x="-4" y="-100" width="8" height="10" fill="${skin}"/><circle cx="0" cy="-112" r="15" fill="${skin}"/>`);
    // hair
    if(fem) g.push(`<path d="M-15 -112 Q-16 -130 0 -129 Q16 -130 15 -112 Q12 -122 0 -122 Q-12 -122 -15 -112 Z" fill="#1b1b1b"/>${kid ? '<path d="M-15 -112 L-18 -92 M15 -112 L18 -92" stroke="#1b1b1b" stroke-width="5" stroke-linecap="round"/>' : ''}`);
    else g.push(`<path d="M-15 -114 Q-14 -130 0 -129 Q14 -130 15 -114 Q10 -122 0 -121 Q-10 -122 -15 -114 Z" fill="#1b1b1b"/>`);
    if(fem && !kid) g.push(`<circle cx="0" cy="-121" r="1.8" fill="#c0392b"/>`);   // bindi
    // face
    g.push(`<circle cx="-5" cy="-113" r="1.8" fill="#222"/><circle cx="5" cy="-113" r="1.8" fill="#222"/><path d="M-5 -105 Q0 ${p.say ? -101 : -103} 5 -105" stroke="#3b1f0e" stroke-width="1.6" fill="${p.say ? '#7b2d26' : 'none'}"/>`);
    if(/teacher/.test(look)) g.push(`<rect x="-13" y="-117" width="10" height="7" rx="2" fill="none" stroke="#222" stroke-width="1.3"/><rect x="3" y="-117" width="10" height="7" rx="2" fill="none" stroke="#222" stroke-width="1.3"/><path d="M-3 -114 L3 -114" stroke="#222" stroke-width="1.3"/>`);
    g.push('</g>');
    if(p.name) g.push(`<text x="${x}" y="${y + 16}" text-anchor="middle" font-size="12" font-weight="700" fill="#1f2d3d">${esc(p.name)}</text>`);
    return g.join('');
  }
  /** A speech bubble above a person; long lines wrap. */
  function bubble(x, y, text, W, maxW){
    const bw = Math.max(80, Math.min(170, maxW || 170)); const per = Math.max(8, Math.floor((bw - 18) / 6.4));
    const words = String(text).split(/\s+/); const lines = []; let cur = '';
    for(const w of words){ if((cur + ' ' + w).trim().length > per){ if(cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    if(cur) lines.push(cur);
    const ls = lines.slice(0, 4); if(lines.length > 4) ls[3] = ls[3].replace(/\s*\S*$/, '') + '…';
    const w = Math.min(bw, Math.max(60, Math.max(...ls.map(l => l.length)) * 6.4 + 18)), h = ls.length * 15 + 12;
    const bx = Math.max(4, Math.min(W - w - 4, x - w / 2)); const by = Math.max(4, y - h);
    return `<g><rect x="${bx}" y="${by}" width="${w}" height="${h}" rx="9" fill="#fff" stroke="#1f2d3d" stroke-width="1.4"/><path d="M${x - 6} ${by + h - 1} L${x} ${by + h + 10} L${x + 6} ${by + h - 1}" fill="#fff" stroke="#1f2d3d" stroke-width="1.4"/><rect x="${x - 7}" y="${by + h - 3}" width="14" height="4" fill="#fff"/>
      ${ls.map((l, i) => `<text x="${bx + 9}" y="${by + 18 + i * 15}" font-size="12" fill="#1f2d3d">${esc(l)}</text>`).join('')}</g>`;
  }
  /* backgrounds: simple shapes, warm colours, nothing copied from anywhere */
  const SCENES = {
    classroom: () => `<rect width="400" height="250" fill="#fdf3e1"/><rect y="200" width="400" height="50" fill="#d9b88f"/><rect x="40" y="22" width="190" height="90" rx="4" fill="#24523b" stroke="#8b5a2b" stroke-width="6"/><text x="60" y="55" font-size="14" fill="#e8f5e9" font-family="cursive">Good morning!</text><path d="M60 75 L150 75 M60 92 L190 92" stroke="#cfe8d5" stroke-width="2"/><rect x="290" y="30" width="70" height="60" fill="#bfe3f5" stroke="#8b5a2b" stroke-width="5"/><path d="M325 30 L325 90 M290 60 L360 60" stroke="#8b5a2b" stroke-width="3"/><rect x="250" y="185" width="120" height="12" fill="#8b5a2b"/><rect x="258" y="197" width="8" height="30" fill="#6e4521"/><rect x="354" y="197" width="8" height="30" fill="#6e4521"/>`,
    staffroom: () => `<rect width="400" height="250" fill="#eef4f7"/><rect y="205" width="400" height="45" fill="#c9b79c"/><rect x="30" y="25" width="90" height="70" fill="#bfe3f5" stroke="#7f8c8d" stroke-width="5"/><rect x="150" y="30" width="110" height="60" fill="#fff" stroke="#95a5a6" stroke-width="3"/><text x="160" y="50" font-size="11" fill="#2c3e50">TIME TABLE</text><path d="M160 60 H250 M160 70 H250 M160 80 H250 M190 55 V88 M220 55 V88" stroke="#bdc3c7"/><rect x="110" y="175" width="190" height="12" rx="3" fill="#8b5a2b"/><rect x="125" y="187" width="8" height="35" fill="#6e4521"/><rect x="277" y="187" width="8" height="35" fill="#6e4521"/><rect x="150" y="162" width="16" height="13" rx="2" fill="#fff" stroke="#7f8c8d"/><rect x="240" y="166" width="40" height="9" fill="#2980b9"/>`,
    office: () => `<rect width="400" height="250" fill="#f4f1ea"/><rect y="205" width="400" height="45" fill="#b9a68a"/><rect x="280" y="30" width="90" height="140" fill="#c49a6c"/><path d="M280 65 H370 M280 100 H370 M280 135 H370" stroke="#8b5a2b" stroke-width="3"/><rect x="290" y="40" width="12" height="25" fill="#c0392b"/><rect x="305" y="42" width="12" height="23" fill="#2980b9"/><rect x="320" y="38" width="12" height="27" fill="#27ae60"/><rect x="60" y="170" width="180" height="12" fill="#6e4521"/><rect x="70" y="182" width="10" height="40" fill="#5b3a1b"/><rect x="220" y="182" width="10" height="40" fill="#5b3a1b"/><rect x="150" y="138" width="50" height="32" rx="3" fill="#2c3e50"/><rect x="172" y="170" width="6" height="5" fill="#2c3e50"/>`,
    home: () => `<rect width="400" height="250" fill="#fff3e6"/><rect y="205" width="400" height="45" fill="#e0c097"/><rect x="40" y="30" width="80" height="75" fill="#bfe3f5" stroke="#a0522d" stroke-width="5"/><path d="M80 30 V105 M40 68 H120" stroke="#a0522d" stroke-width="3"/><rect x="230" y="150" width="150" height="45" rx="10" fill="#c0392b"/><rect x="230" y="130" width="150" height="30" rx="10" fill="#d35454"/><rect x="250" y="35" width="40" height="50" fill="#f6d365" stroke="#a0522d" stroke-width="3"/><circle cx="345" cy="60" r="16" fill="#fff" stroke="#7f8c8d" stroke-width="3"/><path d="M345 60 V50 M345 60 H353" stroke="#2c3e50" stroke-width="2"/>`,
    kitchen: () => `<rect width="400" height="250" fill="#fdf6ec"/><rect y="205" width="400" height="45" fill="#c8b89a"/><rect x="0" y="150" width="400" height="20" fill="#7f8c8d"/><rect x="0" y="170" width="400" height="35" fill="#95a5a6"/><circle cx="80" cy="140" r="14" fill="#555"/><rect x="65" y="126" width="30" height="6" fill="#333"/><rect x="150" y="120" width="34" height="30" rx="4" fill="#b87333"/><rect x="230" y="40" width="140" height="60" fill="#e8d5b7" stroke="#a0522d" stroke-width="3"/><circle cx="260" cy="70" r="10" fill="#e67e22"/><circle cx="290" cy="70" r="10" fill="#c0392b"/><circle cx="320" cy="70" r="10" fill="#f1c40f"/>`,
    market: () => `<rect width="400" height="250" fill="#e8f6fd"/><rect y="200" width="400" height="50" fill="#d5c4a1"/><path d="M20 70 L140 70 L130 50 L30 50 Z" fill="#e74c3c"/><path d="M30 50 L45 70 M60 50 L70 70 M90 50 L95 70 M120 50 L120 70" stroke="#fff" stroke-width="4"/><rect x="25" y="70" width="110" height="80" fill="#f0c27b"/><circle cx="45" cy="88" r="9" fill="#e67e22"/><circle cx="65" cy="88" r="9" fill="#e67e22"/><circle cx="90" cy="88" r="9" fill="#27ae60"/><circle cx="115" cy="88" r="9" fill="#c0392b"/><path d="M260 70 L380 70 L370 50 L270 50 Z" fill="#2980b9"/><rect x="265" y="70" width="110" height="80" fill="#f0c27b"/><rect x="280" y="80" width="20" height="25" fill="#8e44ad"/><rect x="310" y="80" width="20" height="25" fill="#16a085"/><rect x="340" y="80" width="20" height="25" fill="#d35400"/>`,
    street: () => `<rect width="400" height="250" fill="#dff1fb"/><circle cx="350" cy="40" r="22" fill="#f9d56e"/><rect y="190" width="400" height="60" fill="#7f8c8d"/><path d="M0 220 H400" stroke="#fff" stroke-width="4" stroke-dasharray="20 14"/><rect x="40" y="70" width="70" height="120" fill="#e3b778"/><rect x="120" y="100" width="60" height="90" fill="#c98f5a"/><rect x="300" y="120" width="8" height="70" fill="#2c3e50"/><rect x="285" y="105" width="38" height="22" rx="3" fill="#27ae60"/><text x="290" y="120" font-size="10" fill="#fff">BUS</text>`,
    park: () => `<rect width="400" height="250" fill="#dff6ff"/><circle cx="60" cy="45" r="22" fill="#f9d56e"/><rect y="180" width="400" height="70" fill="#7ac36a"/><rect x="300" y="100" width="12" height="80" fill="#8b5a2b"/><circle cx="306" cy="90" r="40" fill="#2e8b57"/><rect x="40" y="165" width="90" height="8" fill="#8b5a2b"/><rect x="45" y="173" width="6" height="18" fill="#6e4521"/><rect x="119" y="173" width="6" height="18" fill="#6e4521"/><circle cx="200" cy="190" r="5" fill="#e84393"/><circle cx="215" cy="195" r="5" fill="#fdcb6e"/>`,
    library: () => `<rect width="400" height="250" fill="#f7efe2"/><rect y="205" width="400" height="45" fill="#b49a77"/>${[20, 140, 260].map(x => `<rect x="${x}" y="25" width="110" height="160" fill="#8b5a2b"/>${[55, 95, 135, 175].map(y => `<rect x="${x}" y="${y}" width="110" height="5" fill="#5b3a1b"/>${[0, 1, 2, 3, 4, 5, 6].map(k => `<rect x="${x + 6 + k * 14}" y="${y - 28}" width="11" height="28" fill="${CLOTH[(k + x / 20) % CLOTH.length]}"/>`).join('')}`).join('')}`).join('')}`,
    clinic: () => `<rect width="400" height="250" fill="#f2fbfb"/><rect y="205" width="400" height="45" fill="#b8d8d8"/><rect x="40" y="30" width="60" height="60" rx="8" fill="#fff" stroke="#16a085" stroke-width="3"/><path d="M70 42 V78 M52 60 H88" stroke="#e74c3c" stroke-width="10"/><rect x="250" y="150" width="130" height="20" rx="6" fill="#ecf0f1" stroke="#95a5a6"/><rect x="255" y="170" width="6" height="40" fill="#95a5a6"/><rect x="368" y="170" width="6" height="40" fill="#95a5a6"/>`,
    phone: () => `<rect width="400" height="250" fill="#fef9e7"/><rect x="0" width="200" height="250" fill="#eaf2f8"/><rect x="200" width="200" height="250" fill="#fdedec"/><path d="M200 0 V250" stroke="#bdc3c7" stroke-width="3" stroke-dasharray="8 6"/><rect x="150" y="60" width="26" height="44" rx="5" fill="#2c3e50"/><rect x="224" y="60" width="26" height="44" rx="5" fill="#2c3e50"/><path d="M182 72 q8 10 0 20 M190 66 q14 16 0 32" stroke="#e67e22" stroke-width="2.5" fill="none"/><path d="M218 72 q-8 10 0 20 M210 66 q-14 16 0 32" stroke="#e67e22" stroke-width="2.5" fill="none"/>`,
    assembly: () => `<rect width="400" height="250" fill="#e9f7ef"/><rect y="195" width="400" height="55" fill="#d4b483"/><rect x="120" y="140" width="160" height="22" fill="#8b5a2b"/><rect x="190" y="110" width="20" height="32" fill="#7f8c8d"/><circle cx="200" cy="104" r="7" fill="#2c3e50"/><rect x="330" y="20" width="5" height="120" fill="#7f8c8d"/><rect x="335" y="22" width="45" height="10" fill="#ff9933"/><rect x="335" y="32" width="45" height="10" fill="#fff"/><rect x="335" y="42" width="45" height="10" fill="#138808"/><circle cx="357" cy="37" r="3.5" fill="none" stroke="#000080" stroke-width="1.2"/>`,
    meeting: () => `<rect width="400" height="250" fill="#f5f6fa"/><rect y="205" width="400" height="45" fill="#c7b9a5"/><rect x="60" y="165" width="280" height="14" rx="6" fill="#6e4521"/><rect x="80" y="179" width="8" height="35" fill="#5b3a1b"/><rect x="312" y="179" width="8" height="35" fill="#5b3a1b"/><rect x="150" y="30" width="120" height="70" fill="#fff" stroke="#7f8c8d" stroke-width="3"/><path d="M165 85 L190 60 L210 72 L240 45" stroke="#27ae60" stroke-width="4" fill="none"/>`,
    lab: () => `<rect width="400" height="250" fill="#eef2f7"/><rect y="205" width="400" height="45" fill="#b0bec5"/>${[30, 150, 270].map(x => `<rect x="${x}" y="150" width="100" height="10" fill="#607d8b"/><rect x="${x + 25}" y="110" width="50" height="38" rx="3" fill="#263238"/><rect x="${x + 29}" y="114" width="42" height="28" fill="#4fc3f7"/>`).join('')}`,
    festival: () => `<rect width="400" height="250" fill="#2c2350"/><rect y="200" width="400" height="50" fill="#8e5a3c"/>${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(k => `<circle cx="${20 + k * 40}" cy="${30 + (k % 2) * 10}" r="6" fill="${['#f1c40f', '#e74c3c', '#2ecc71', '#3498db'][k % 4]}"/>`).join('')}<path d="M0 25 Q100 55 200 30 T400 30" stroke="#f5f5f5" stroke-width="1.5" fill="none"/>${[60, 330].map(x => `<path d="M${x - 12} 195 Q${x} 175 ${x + 12} 195 Z" fill="#e67e22"/><path d="M${x} 180 q-4 -10 0 -16 q4 6 0 16" fill="#f9d56e"/>`).join('')}`,
    station: () => `<rect width="400" height="250" fill="#e3f2fd"/><rect y="170" width="400" height="30" fill="#bdbdbd"/><rect y="200" width="400" height="50" fill="#795548"/><path d="M0 215 H400 M0 235 H400" stroke="#424242" stroke-width="3"/><rect x="40" y="40" width="130" height="34" fill="#1565c0"/><text x="52" y="62" font-size="13" fill="#fff">Platform 2</text><rect x="240" y="40" width="120" height="70" fill="#263238"/><text x="250" y="60" font-size="10" fill="#ffeb3b">10:15  Express</text><text x="250" y="78" font-size="10" fill="#ffeb3b">10:40  Passenger</text>`,
    restaurant: () => `<rect width="400" height="250" fill="#fff8e1"/><rect y="205" width="400" height="45" fill="#bcaaa4"/><rect x="250" y="25" width="120" height="80" fill="#5d4037"/><text x="268" y="48" font-size="12" fill="#ffe082">MENU</text><text x="262" y="66" font-size="10" fill="#fff">Idli ....... 30</text><text x="262" y="80" font-size="10" fill="#fff">Dosa ....... 50</text><text x="262" y="94" font-size="10" fill="#fff">Tea ........ 15</text><ellipse cx="140" cy="170" rx="90" ry="12" fill="#a1887f"/><rect x="135" y="170" width="10" height="42" fill="#6d4c41"/>`,
    playground: () => `<rect width="400" height="250" fill="#e1f5fe"/><rect y="185" width="400" height="65" fill="#a5d6a7"/><path d="M290 185 L310 95 L330 185" stroke="#e53935" stroke-width="6" fill="none"/><path d="M310 95 L370 185" stroke="#fdd835" stroke-width="10"/><rect x="40" y="90" width="6" height="95" fill="#6d4c41"/><rect x="120" y="90" width="6" height="95" fill="#6d4c41"/><rect x="36" y="86" width="94" height="8" fill="#6d4c41"/><path d="M70 94 V150 M95 94 V150" stroke="#555" stroke-width="2"/><rect x="64" y="150" width="38" height="6" fill="#1e88e5"/>`,
  };
  const SCENE_NAMES = Object.keys(SCENES);
  /** The picture of a lesson: { scene, people: [{ name, look, say }], caption }. */
  function picture(pic){
    if(!pic || !SCENES[pic.scene]) return '';
    const W = 400, Hh = 250; const ppl = (pic.people || []).slice(0, 4); const n = ppl.length;
    const xs = n === 1 ? [200] : n === 2 ? [130, 270] : n === 3 ? [90, 200, 310] : [65, 155, 245, 335];
    let svg = SCENES[pic.scene]();
    ppl.forEach((p, i) => { svg += person(xs[i], 222, p, i); });
    const room = n > 1 ? xs[1] - xs[0] - 8 : 190;   // each bubble stays above its own speaker, so bubbles never cover each other
    ppl.forEach((p, i) => { if(p.say){ const kid = /boy|girl/.test(p.look || ''); svg += bubble(xs[i], (kid ? 112 : 84) + (i % 2 ? 6 : 0), p.say, W, room); } });
    return `<figure class="sem-pic"><svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(pic.caption || pic.scene)}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, sans-serif">${svg}</svg>${pic.caption ? `<figcaption>${esc(pic.caption)}</figcaption>` : ''}</figure>`;
  }

  /* ======================= how-to guides (short animations, steps read aloud) ======================= */
  const GUIDES = {
    listen: { icon: '🎧', en: 'Tune In', te: 'విని అర్థం చేసుకోండి', steps: [
      ['Press ▶ Play conversation. Listen once without reading.', '▶ నొక్కి ముందు చదవకుండా ఒకసారి వినండి.'],
      ['Play it again and follow the words on screen. Tap 🐢 to hear it slowly.', 'మళ్ళీ విని, తెరపై పదాలను అనుసరించండి. నెమ్మదిగా వినడానికి 🐢 నొక్కండి.'],
      ['Answer the questions. You see right or not yet straight away, with the reason.', 'ప్రశ్నలకు జవాబివ్వండి. సరైనదా కాదా వెంటనే కారణంతో తెలుస్తుంది.'],
      ['Wrong answers go to your mistakes library, so you practise them again later.', 'తప్పు జవాబులు మీ తప్పుల జాబితాకు వెళ్తాయి, మళ్ళీ సాధన చేస్తారు.']] },
    read: { icon: '📖', en: 'Read Out', te: 'పైకి చదవండి', steps: [
      ['Press 🔊 to hear the passage read well. Notice the pauses at commas and full stops.', '🔊 నొక్కి పాఠం వినండి. కామా, ఫుల్ స్టాప్ దగ్గర విరామం గమనించండి.'],
      ['Tap any word you are not sure of to hear it alone.', 'తెలియని పదాన్ని తాకి విడిగా వినండి.'],
      ['Press 🔴 Record and read the whole passage aloud, clearly and not too fast.', '🔴 నొక్కి పాఠం మొత్తం స్పష్టంగా, నెమ్మదిగా చదవండి.'],
      ['Listen to yourself. Happy? Send it to your mentor. Not happy? Record again.', 'మీ రికార్డింగ్ వినండి. బాగుంటే మెంటర్‌కు పంపండి, లేకపోతే మళ్ళీ రికార్డ్ చేయండి.']] },
    speak: { icon: '🗣️', en: 'Talk Time', te: 'మాట్లాడే సమయం', steps: [
      ['Read the task and the ideas. Think for one minute: what will you say first, next and last?', 'పని, ఆలోచనలు చదవండి. ముందు, తర్వాత, చివర ఏమి చెబుతారో ఒక నిమిషం ఆలోచించండి.'],
      ['Press 🔴 Record. Speak in full sentences. It is fine to pause and correct yourself.', '🔴 నొక్కండి. పూర్తి వాక్యాలలో మాట్లాడండి. ఆగి సరిదిద్దుకోవడం పర్వాలేదు.'],
      ['Listen back, then send it. Your mentor marks pronunciation, fluency, grammar and words.', 'విని పంపండి. మెంటర్ ఉచ్చారణ, ధారాళత, వ్యాకరణం, పదాలకు మార్కులు ఇస్తారు.'],
      ['If it comes back, read the comment, fix that one thing and record again.', 'తిరిగి వస్తే వ్యాఖ్య చదివి, ఆ ఒక్క విషయం సరిచేసి మళ్ళీ రికార్డ్ చేయండి.']] },
    write: { icon: '✍️', en: 'Pen It Down', te: 'రాసి చూపండి', steps: [
      ['Read the task and the model answer idea. Plan 3 to 5 points.', 'పని చదివి 3 నుండి 5 అంశాలు ప్రణాళిక చేయండి.'],
      ['Write in full sentences. Start each sentence with a capital letter and end it with a full stop.', 'పూర్తి వాక్యాలు రాయండి. పెద్ద అక్షరంతో మొదలుపెట్టి ఫుల్ స్టాప్‌తో ముగించండి.'],
      ['Read it once aloud before sending. The word count shows how much you have written.', 'పంపే ముందు ఒకసారి పైకి చదవండి. పదాల సంఖ్య కనిపిస్తుంది.'],
      ['Your mentor approves it or sends it back with what to correct.', 'మెంటర్ ఆమోదిస్తారు లేదా సరిచేయాల్సింది చెప్పి తిరిగి పంపుతారు.']] },
  };
  const ANIM = {
    listen: `<svg viewBox="0 0 120 90" class="sem-anim"><path d="M30 55 Q30 20 60 20 Q90 20 90 55" stroke="#2c3e50" stroke-width="6" fill="none"/><rect x="22" y="50" width="16" height="26" rx="6" fill="#2980b9"/><rect x="82" y="50" width="16" height="26" rx="6" fill="#2980b9"/><path class="w1" d="M104 52 q8 11 0 22" stroke="#e67e22" stroke-width="3" fill="none"/><path class="w2" d="M110 46 q14 17 0 34" stroke="#e67e22" stroke-width="3" fill="none"/><path class="w1" d="M16 52 q-8 11 0 22" stroke="#e67e22" stroke-width="3" fill="none"/></svg>`,
    read: `<svg viewBox="0 0 120 90" class="sem-anim"><path d="M10 25 Q35 15 60 25 Q85 15 110 25 L110 80 Q85 70 60 80 Q35 70 10 80 Z" fill="#fff" stroke="#8b5a2b" stroke-width="3"/><path d="M60 25 V80" stroke="#8b5a2b" stroke-width="2"/><path class="ln" d="M18 38 H52 M18 48 H50 M18 58 H52 M68 38 H102 M68 48 H100" stroke="#7f8c8d" stroke-width="3"/><circle class="pulse" cx="100" cy="72" r="7" fill="#e74c3c"/></svg>`,
    speak: `<svg viewBox="0 0 120 90" class="sem-anim"><rect x="48" y="14" width="24" height="40" rx="12" fill="#2c3e50"/><path d="M38 44 Q38 66 60 66 Q82 66 82 44" stroke="#2c3e50" stroke-width="4" fill="none"/><path d="M60 66 V80 M46 80 H74" stroke="#2c3e50" stroke-width="4"/><circle class="pulse" cx="60" cy="34" r="30" fill="none" stroke="#e74c3c" stroke-width="2"/><circle class="pulse2" cx="60" cy="34" r="30" fill="none" stroke="#e74c3c" stroke-width="2"/></svg>`,
    write: `<svg viewBox="0 0 120 90" class="sem-anim"><rect x="14" y="10" width="76" height="72" rx="4" fill="#fff" stroke="#95a5a6" stroke-width="2"/><path class="wr" d="M24 30 H78 M24 44 H72 M24 58 H64" stroke="#2c3e50" stroke-width="3" stroke-linecap="round"/><g class="pen"><path d="M80 60 L104 20 L112 25 L88 65 Z" fill="#f1c40f" stroke="#7f6000"/><path d="M80 60 L88 65 L78 70 Z" fill="#2c3e50"/></g></svg>`,
  };
  function css(){
    if($('semCss')) return;
    const s = document.createElement('style'); s.id = 'semCss';
    s.textContent = `.sem-pic{margin:8px 0 10px;background:#fff;border:1px solid #e3e8ee;border-radius:12px;overflow:hidden}.sem-pic svg{display:block;width:100%;height:auto;max-height:300px}.sem-pic figcaption{font-size:.82rem;color:#5d6d7e;padding:6px 10px;border-top:1px solid #eef2f5}
      .sem-parts{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0}.sem-pt{font-size:.72rem;padding:2px 8px;border-radius:999px;border:1px solid #d5dbe1;background:#f8fafc;white-space:nowrap}.sem-pt.approved{background:#e8f8ef;border-color:#9fd8b5;color:#1e7a46}.sem-pt.waiting{background:#fff6e0;border-color:#f3d28a;color:#8a6100}.sem-pt.returned{background:#fdecea;border-color:#f2b8b1;color:#a93226}
      .sem-guide{display:grid;grid-template-columns:120px 1fr;gap:14px;align-items:start}.sem-guide ol{margin:0;padding-left:20px}.sem-guide li{padding:6px 8px;border-radius:8px;margin:4px 0;transition:background .3s}.sem-guide li.on{background:#fff6e0;box-shadow:inset 3px 0 0 #f39c12}
      @media(max-width:520px){.sem-guide{grid-template-columns:1fr}.sem-anim{max-width:140px;margin:auto;display:block}}
      .sem-anim .w1{animation:semW 1.2s infinite}.sem-anim .w2{animation:semW 1.2s .4s infinite}@keyframes semW{0%,100%{opacity:.15}50%{opacity:1}}
      .sem-anim .pulse{animation:semP 1.4s infinite;transform-origin:center;transform-box:fill-box}.sem-anim .pulse2{animation:semP 1.4s .7s infinite;transform-origin:center;transform-box:fill-box}@keyframes semP{0%{opacity:.9;transform:scale(.6)}100%{opacity:0;transform:scale(1.2)}}
      .sem-anim .wr{stroke-dasharray:60;animation:semD 3s infinite}@keyframes semD{0%{stroke-dashoffset:60}70%,100%{stroke-dashoffset:0}}.sem-anim .pen{animation:semPen 3s infinite}@keyframes semPen{0%{transform:translate(-50px,-30px)}35%{transform:translate(-10px,-30px)}36%{transform:translate(-50px,-16px)}70%{transform:translate(-14px,-16px)}100%{transform:translate(-22px,-2px)}}
      .sem-anim .ln{stroke-dasharray:40;animation:semD 2.4s infinite}
      .sem-dlg{display:flex;flex-direction:column;gap:6px;margin:8px 0}.sem-line{display:flex;gap:8px;align-items:flex-start;padding:6px 10px;border-radius:10px;background:#f6f8fa;transition:background .2s}.sem-line.on{background:#fff3cd}.sem-line b{min-width:62px;color:#1f4e79}.sem-line.r{flex-direction:row-reverse;text-align:right;background:#eef7f1}.sem-line.r.on{background:#fff3cd}
      .sem-video{position:relative;padding-top:56.25%;border-radius:12px;overflow:hidden;background:#000;margin:8px 0}.sem-video iframe,.sem-video video{position:absolute;inset:0;width:100%;height:100%;border:0}
      .sem-wc{font-size:.8rem;color:#5d6d7e;text-align:right}.sem-text{width:100%;min-height:150px;font:inherit;padding:10px;border:1px solid #cfd8e3;border-radius:10px;box-sizing:border-box}
      .sem-status{padding:8px 12px;border-radius:10px;margin:8px 0;font-size:.9rem}.sem-status.waiting{background:#fff6e0}.sem-status.approved{background:#e8f8ef}.sem-status.returned{background:#fdecea}`;
    document.head.appendChild(s);
  }
  const G = { timer: null, k: 0 };
  function howTo(part){
    css(); const g = GUIDES[part]; const h = H(); if(!g || !h) return;
    clearInterval(G.timer); G.k = 0;
    h.overlay(`<h3>${g.icon} ${esc(tt('How to do it: ' + pn(part), pn(part) + ': ఎలా చేయాలి'))}</h3>
      <div class="sem-guide">${ANIM[part]}<ol id="semSteps">${g.steps.map((s, i) => `<li id="semS${i}" class="${i === 0 ? 'on' : ''}">${esc(tt(s[0], s[1]))}</li>`).join('')}</ol></div>
      <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="se-btn pri" onclick="SEM.guideSay('${part}')">🔊 ${esc(tt('Read the steps to me', 'దశలు చదివి వినిపించు'))}</button></div>`, 'semHow');
    G.timer = setInterval(() => { if(!$('semSteps')){ clearInterval(G.timer); return; } G.k = (G.k + 1) % g.steps.length; g.steps.forEach((_, i) => { const li = $('semS' + i); if(li) li.classList.toggle('on', i === G.k); }); }, 3500);
  }
  function guideSay(part){ const g = GUIDES[part]; const h = H(); if(!g || !h) return; h.speak(g.steps.map((s, i) => 'Step ' + (i + 1) + '. ' + s[0].replace(/[▶🐢🔊🔴]/gu, '')).join(' ')); }
  const howBtn = (part) => `<button type="button" class="se-btn se-sm" onclick="SEM.howTo('${part}')">❓ ${esc(tt('How to do it', 'ఎలా చేయాలి'))}</button>`;

  /* ======================= the school's own video ======================= */
  function videoHtml(v){
    if(!v || !v.src) return '';
    if(v.kind === 'youtube') return `<div class="sem-video"><iframe src="${esc(v.src)}" title="Lesson video" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
    return `<div class="sem-video"><video src="${esc(v.src)}" controls preload="none" playsinline></video></div>`;
  }

  /* ======================= Tune In: the conversation ======================= */
  const D = { lines: [], i: -1, stop: false, slow: false };
  function dialogueHtml(listen){
    css(); const names = []; (listen.lines || []).forEach(l => { if(l.who && !names.includes(l.who)) names.push(l.who); });
    const h = H(); const te = h && (h.S.te || (h.S.cfg && h.S.cfg.settings.teluguHints));
    return `${listen.intro ? `<p>${esc(listen.intro)}</p>${te && listen.introTe ? `<p class="se-te">${esc(listen.introTe)}</p>` : ''}` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="se-btn pri" onclick="SEM.playDlg(0)">▶ ${esc(tt('Play conversation', 'సంభాషణ వినిపించు'))}</button><button type="button" class="se-btn" onclick="SEM.playDlg(1)">🐢 ${esc(tt('Slowly', 'నెమ్మదిగా'))}</button><button type="button" class="se-btn" onclick="SEM.stopDlg()">⏹</button>
      <button type="button" class="se-btn" onclick="SEM.toggleText()" id="semTxtBtn">👁 ${esc(tt('Show the words', 'పదాలు చూపించు'))}</button>${howBtn('listen')}</div>
      <div class="sem-dlg" id="semDlg" style="display:none">${(listen.lines || []).map((l, i) => `<div class="sem-line ${names.indexOf(l.who) % 2 ? 'r' : ''}" id="semL${i}"><b>${esc(l.who || '')}</b><span>${esc(l.text)}${te && l.te ? `<br><small class="se-te">${esc(l.te)}</small>` : ''}</span></div>`).join('')}</div>`;
  }
  function voicesFor(){
    let vs = []; try{ vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); }catch(e){}
    const inV = vs.filter(v => /en[-_]IN/i.test(v.lang)); const pool = inV.length ? inV.concat(vs) : vs;
    return [pool[0] || null, pool.find(v => pool[0] && v.name !== pool[0].name) || pool[0] || null];
  }
  function playDlg(slow, listen){
    const h = H(); const l = listen || (h && h.P && h.P.lesson && h.P.lesson.listen); if(!l) return;
    if(!('speechSynthesis' in window)){ toast(tt('Sound is not available on this phone.', 'ఈ ఫోన్‌లో శబ్దం అందుబాటులో లేదు.')); return; }
    try{ speechSynthesis.cancel(); }catch(e){}
    D.lines = l.lines || []; D.i = -1; D.stop = false; D.slow = !!slow;
    const names = []; D.lines.forEach(x => { if(x.who && !names.includes(x.who)) names.push(x.who); });
    const [v1, v2] = voicesFor();
    const next = () => {
      document.querySelectorAll('.sem-line.on').forEach(e => e.classList.remove('on'));
      D.i++; if(D.stop || D.i >= D.lines.length) return;
      const ln = D.lines[D.i]; const el = $('semL' + D.i); if(el) el.classList.add('on');
      const who = names.indexOf(ln.who); const u = new SpeechSynthesisUtterance(ln.text);
      const v = who % 2 ? v2 : v1; if(v){ u.voice = v; u.lang = v.lang; } else u.lang = 'en-IN';
      u.rate = D.slow ? 0.62 : 0.92; u.pitch = who % 2 ? 1.25 : 0.9;
      u.onend = () => setTimeout(next, 350); u.onerror = () => setTimeout(next, 100);
      speechSynthesis.speak(u);
    };
    next();
  }
  function stopDlg(){ D.stop = true; try{ speechSynthesis.cancel(); }catch(e){} document.querySelectorAll('.sem-line.on').forEach(e => e.classList.remove('on')); }
  function toggleText(){ const d = $('semDlg'); if(!d) return; const show = d.style.display === 'none'; d.style.display = show ? 'flex' : 'none'; const b = $('semTxtBtn'); if(b) b.textContent = show ? '🙈 ' + tt('Hide the words', 'పదాలు దాచు') : '👁 ' + tt('Show the words', 'పదాలు చూపించు'); }

  /* ======================= status of a part ======================= */
  const ST = { approved: ['✅', 'Approved', 'ఆమోదించారు'], waiting: ['⏳', 'With the mentor', 'మెంటర్ వద్ద ఉంది'], returned: ['↩️', 'Sent back: try again', 'తిరిగి పంపారు: మళ్ళీ ప్రయత్నించండి'], todo: ['○', 'To do', 'చేయాలి'] };
  const PT_ICON = { listen: '🎧', read: '📖', speak: '🗣️', write: '✍️' };
  const PT_NAME = { listen: ['Tune In', 'విని అర్థం చేసుకోండి'], read: ['Read Out', 'పైకి చదవండి'], speak: ['Talk Time', 'మాట్లాడే సమయం'], write: ['Pen It Down', 'రాసి చూపండి'] };
  /** A part's name: the school's own name if it set one, else the built-in English / Telugu name. */
  function pn(p){ const h = H(); const own = h && h.S && h.S.cfg && h.S.cfg.settings && h.S.cfg.settings.partNames && h.S.cfg.settings.partNames[p]; return own || (PT_NAME[p] ? tt(PT_NAME[p][0], PT_NAME[p][1]) : p); }
  /** Small badges for a lesson in the course list: 🎧 ✅ 📖 ⏳ ... */
  function partBadges(state){
    if(!state) return ''; css();
    return `<div class="sem-parts">${['listen', 'read', 'speak', 'write'].filter(p => state[p]).map(p => `<span class="sem-pt ${state[p]}" title="${esc(pn(p) + ': ' + tt(ST[state[p]][1], ST[state[p]][2]))}">${PT_ICON[p]} ${esc(pn(p))} ${ST[state[p]][0]}</span>`).join('')}</div>`;
  }
  const statusBox = (st, comment) => !st || st === 'todo' ? '' : `<div class="sem-status ${st}">${ST[st][0]} <b>${esc(tt(ST[st][1], ST[st][2]))}</b>${comment ? `<div style="margin-top:4px">💬 ${esc(comment)}</div>` : ''}</div>`;

  /* ======================= Read Out and Talk Time: recording ======================= */
  const R = { part: '', lessonId: '', rec: null, stream: null, chunks: [], blob: null, url: '', secs: 0, started: 0, timer: null, max: 60, min: 20, retryOf: '', info: null };
  const pickMime = () => { try{ for(const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) if(window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) return m; }catch(e){} return ''; };
  function stopStream(){ try{ if(R.stream) R.stream.getTracks().forEach(x => x.stop()); }catch(e){} R.stream = null; clearInterval(R.timer); R.timer = null; }
  function cleanup(){ R.cancelled = true; try{ if(R.rec && R.rec.state === 'recording') R.rec.stop(); }catch(e){} stopStream(); }

  /** Fills #semPart for the Read Out, Talk Time or Pen It Down step of the lesson on screen. */
  async function partStep(part){
    css(); const h = H(); if(!h) return ''; const l = h.P.lesson;
    const S = h.S; const te = S.te || (S.cfg && S.cfg.settings.teluguHints);
    let top = '';
    if(part === 'read'){
      const words = new Map((l.words || []).map(w => [String(w.en).toLowerCase(), w.te]));
      top = `<p class="se-hint">${esc(tt('Listen first, then read it aloud yourself. Tap a word to hear it.', 'ముందు విని, తర్వాత మీరే పైకి చదవండి. పదాన్ని తాకి వినండి.'))}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${h.sayBtns(l.readAloud.text.replace(/\n/g, ' '))}${howBtn('read')}</div>
        <div class="se-passage" style="font-size:1.1rem;line-height:1.9">${l.readAloud.text.split(/(\s+)/).map(tok => /\S/.test(tok) ? `<span class="se-word" data-w="${esc(tok.replace(/[^A-Za-z']/g, ''))}" data-te="${esc(words.get(tok.replace(/[^A-Za-z']/g, '').toLowerCase()) || '')}" onclick="SE.word(this)">${esc(tok)}</span>` : (tok.includes('\n') ? '<br>' : esc(tok))).join('')}</div><div id="seWordTe" class="se-te"></div>
        ${(l.readAloud.tips || []).length ? `<div class="se-card"><b>💡 ${esc(tt('Tips', 'సూచనలు'))}</b><ul>${l.readAloud.tips.map((x, i) => `<li>${esc(x)}${te && (l.readAloud.tipsTe || [])[i] ? `<br><span class="se-te">${esc(l.readAloud.tipsTe[i])}</span>` : ''}</li>`).join('')}</ul></div>` : ''}`;
    } else if(part === 'speak'){
      top = `<div class="se-card"><p style="font-size:1.05rem;font-weight:600;margin-top:0">${esc(l.speak.task)}</p>${te && l.speak.taskTe ? `<p class="se-te">${esc(l.speak.taskTe)}</p>` : ''}
        ${(l.speak.hints || []).length ? `<div class="se-hint">${esc(tt('Ideas you can use', 'వాడగలిగే ఆలోచనలు'))}:</div>${l.speak.hints.map(x => `<div class="se-step"><span>${esc(x)}</span>${h.sayBtns(x)}</div>`).join('')}` : ''}<div style="margin-top:8px">${howBtn('speak')}</div></div>`;
    } else if(part === 'write'){
      top = `<div class="se-card"><p style="font-size:1.05rem;font-weight:600;margin-top:0">${esc(l.write.task)}</p>${te && l.write.taskTe ? `<p class="se-te">${esc(l.write.taskTe)}</p>` : ''}
        ${(l.write.hints || []).length ? `<ul>${l.write.hints.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${l.write.model ? `<details><summary>${esc(tt('See an example answer', 'ఉదాహరణ జవాబు చూడండి'))}</summary><p style="white-space:pre-wrap">${esc(l.write.model)}</p></details>` : ''}<div style="margin-top:8px">${howBtn('write')}</div></div>`;
    }
    if(h.P.preview || !S.cur) return top + `<div class="se-note">${esc(tt('Preview: recording and sending are switched off here.', 'ప్రివ్యూ: ఇక్కడ రికార్డ్ చేయడం, పంపడం లేదు.'))}</div>`;
    setTimeout(() => loadPart(part), 0);
    return top + `<div id="semPart"><p class="se-hint">…</p></div>`;
  }
  async function loadPart(part){
    const h = H(); const box = $('semPart'); if(!h || !box) return; const l = h.P.lesson;
    let d; try{ d = await h.get('/api/spoken/lesson/' + encodeURIComponent(l.id) + '/parts?learner=' + encodeURIComponent(h.S.cur)); }catch(e){ box.innerHTML = `<div class="se-note">${esc(e.message)}</div>`; return; }
    R.info = d;
    const st = d.state[part] || 'todo';
    if(part === 'write'){
      const w = d.writing;
      if(st === 'approved' || st === 'waiting'){ box.innerHTML = statusBox(st, w && w.comment) + (w ? `<div class="se-card" style="white-space:pre-wrap">${esc(w.text)}</div>` : ''); return; }
      const nb = d.notebook ? `<div class="se-card" style="background:#fffbea"><p style="margin-top:0;font-weight:600">📓 ${esc(tt('Write it in your notebook. Then tap the button and show your notebook to your teacher.', 'మీ నోట్‌బుక్‌లో రాయండి. తర్వాత బటన్ నొక్కి మీ టీచర్‌కు నోట్‌బుక్ చూపించండి.'))}</p>
        <button class="se-btn pri" id="semNb" onclick="SEM.sendNotebook()">📓 ${esc(tt('I wrote it in my notebook', 'నోట్‌బుక్‌లో రాశాను'))}</button></div>
        <details><summary>${esc(tt('Or type it here', 'లేదా ఇక్కడ టైప్ చేయండి'))}</summary>` : '';
      box.innerHTML = statusBox(st, w && w.comment) + nb + `<textarea class="sem-text" id="semTxt" maxlength="6000" placeholder="${esc(tt('Write your answer here', 'మీ జవాబు ఇక్కడ రాయండి'))}" oninput="SEM.wc()">${esc(st === 'returned' && w ? w.text : '')}</textarea>
        <div class="sem-wc" id="semWc"></div><button class="se-btn pri" id="semWSend" onclick="SEM.sendWrite()">📤 ${esc(tt('Send to my mentor', 'మెంటర్‌కు పంపండి'))}</button>${d.notebook ? '</details>' : ''}`;
      wc(); return;
    }
    const v = d[part];
    const sendsToMentor = part === 'speak' || d.readAloudReview;
    if(st === 'approved' || st === 'waiting'){ box.innerHTML = statusBox(st, v && v.comment) + (st === 'approved' && part === 'read' && !d.readAloudReview ? `<p class="se-hint">${esc(tt('Practice saved. Well done!', 'సాధన సేవ్ అయింది. చాలా బాగుంది!'))}</p>` : ''); return; }
    const S = h.S; const settings = S.cfg.settings;
    R.part = part; R.lessonId = l.id; R.retryOf = st === 'returned' && v ? v.id : ''; R.blob = null; R.secs = 0;
    R.min = part === 'read' ? 5 : settings.voiceMinSeconds; R.max = part === 'read' ? Math.max(settings.voiceMaxSeconds, 120) : (l.speak.seconds || settings.voiceMaxSeconds);
    const me = h.S.learners.find(x => x.learner.key === h.S.cur);
    if(me && me.voice && me.voice.needsConsent && !(me.voice.consent && me.voice.consent.given)){
      box.innerHTML = `<div class="se-note">${esc(tt('A parent needs to give consent before recordings can be sent. Ask your parent to open Spoken English on the parent login.', 'రికార్డింగ్ పంపడానికి ముందు తల్లిదండ్రుల అనుమతి కావాలి.'))}</div>`; return;
    }
    R.sends = sendsToMentor; R.st = st; R.comment = v && v.comment;
    drawRec();
  }
  function drawRec(){
    const box = $('semPart'); if(!box) return;
    const recording = !!(R.rec && R.rec.state === 'recording');
    const can = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    let h = statusBox(R.st, R.comment);
    if(!can){ box.innerHTML = h + `<div class="se-note">${esc(tt('This browser cannot record sound. Please use Chrome on a phone or computer.', 'ఈ బ్రౌజర్ రికార్డ్ చేయలేదు. దయచేసి Chrome వాడండి.'))}</div>`; return; }
    h += `<div style="text-align:center;margin:12px 0"><div style="font-size:1.8rem;font-weight:700" id="semT">${R.secs}s</div><div class="se-hint">${esc(tt(`Between ${R.min} and ${R.max} seconds.`, `${R.min} నుండి ${R.max} సెకన్లు.`))}</div>
      ${recording ? `<button class="se-btn pri" onclick="SEM.recStop()">⏹ ${esc(tt('Stop', 'ఆపండి'))}</button>` : `<button class="se-btn ${R.blob ? '' : 'pri'}" onclick="SEM.recStart()">🔴 ${esc(R.blob ? tt('Record again', 'మళ్ళీ రికార్డ్ చేయండి') : tt('Start recording', 'రికార్డింగ్ ప్రారంభించండి'))}</button>`}</div>`;
    if(R.blob && !recording) h += `<div style="text-align:center"><audio controls src="${esc(R.url)}" style="width:100%;max-width:420px"></audio>
      <p class="se-hint">${esc(R.sends ? tt('Listen to it first. Happy? Send it to your mentor.', 'ముందుగా వినండి. బాగుంటే మెంటర్‌కు పంపండి.') : tt('Listen to yourself. Compare with the model reading.', 'మీ రికార్డింగ్ విని, నమూనాతో పోల్చండి.'))}</p>
      <button class="se-btn pri" id="semSend" onclick="SEM.recSend()" ${R.secs < R.min ? 'disabled' : ''}>${R.sends ? '📤 ' + esc(tt('Send to my mentor', 'మెంటర్‌కు పంపండి')) : '✔ ' + esc(tt('Save my practice', 'సాధన సేవ్ చేయి'))}</button>
      ${R.secs < R.min ? `<p class="se-hint">${esc(tt(`Too short: at least ${R.min} seconds.`, `చాలా చిన్నది: కనీసం ${R.min} సెకన్లు.`))}</p>` : ''}</div>`;
    box.innerHTML = h;
  }
  async function recStart(){
    try{ R.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch(e){ toast(tt('Please allow the microphone, then try again.', 'దయచేసి మైక్రోఫోన్ అనుమతించి మళ్ళీ ప్రయత్నించండి.')); return; }
    const mime = pickMime();
    try{ R.rec = new MediaRecorder(R.stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); }catch(e){ R.rec = new MediaRecorder(R.stream); }
    R.chunks = []; R.blob = null; R.secs = 0; R.started = Date.now(); R.cancelled = false;
    R.rec.ondataavailable = ev => { if(ev.data && ev.data.size) R.chunks.push(ev.data); };
    R.rec.onstop = () => { R.secs = Math.round((Date.now() - R.started) / 1000); R.blob = new Blob(R.chunks, { type: (R.rec.mimeType || mime || 'audio/webm') }); if(R.url) try{ URL.revokeObjectURL(R.url); }catch(e){} R.url = URL.createObjectURL(R.blob); stopStream(); if(!R.cancelled) drawRec(); };
    R.rec.start(1000);
    R.timer = setInterval(() => { R.secs = Math.round((Date.now() - R.started) / 1000); const el = $('semT'); if(el) el.textContent = R.secs + 's'; if(R.secs >= R.max) recStop(); if(!$('semPart')) cleanup(); }, 250);
    drawRec();
  }
  function recStop(){ clearInterval(R.timer); R.timer = null; try{ if(R.rec && R.rec.state === 'recording') R.rec.stop(); }catch(e){} }
  async function recSend(){
    const h = H(); if(!R.blob || !h) return; const btn = $('semSend'); if(btn){ btn.disabled = true; btn.textContent = tt('Sending…', 'పంపుతోంది…'); }
    try{
      const b64 = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = no; fr.readAsDataURL(R.blob); });
      await h.post('/api/spoken/voice', { learner: h.S.cur, lessonId: R.lessonId, part: R.part, retryOf: R.retryOf, seconds: Math.min(R.secs, R.max), mime: R.blob.type || 'audio/webm', audio: b64 });
      toast(R.sends ? tt('Sent! Your mentor will listen and reply.', 'పంపారు! మెంటర్ విని స్పందిస్తారు.') : tt('Practice saved.', 'సాధన సేవ్ అయింది.'));
      loadPart(R.part);
    }catch(e){ toast(e.message); if(btn){ btn.disabled = false; btn.textContent = tt('Send to my mentor', 'మెంటర్‌కు పంపండి'); } }
  }

  /* ======================= Pen It Down ======================= */
  const wcount = t => (String(t || '').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
  function wc(){ const t = $('semTxt'), o = $('semWc'); if(!t || !o || !R.info) return; const n = wcount(t.value), min = R.info.minWords || 30; o.textContent = tt(`${n} words (at least ${min})`, `${n} పదాలు (కనీసం ${min})`); o.style.color = n >= min ? '#1e7a46' : '#5d6d7e'; }
  async function sendWrite(){
    const h = H(); const t = $('semTxt'); if(!h || !t) return; const btn = $('semWSend');
    if(wcount(t.value) < ((R.info && R.info.minWords) || 1)){ toast(tt('Please write a little more first.', 'దయచేసి ఇంకొంచెం రాయండి.')); return; }
    if(btn){ btn.disabled = true; btn.textContent = tt('Sending…', 'పంపుతోంది…'); }
    try{ await h.post('/api/spoken/writing', { learner: h.S.cur, lessonId: h.P.lesson.id, text: t.value }); toast(tt('Sent! Your mentor will check it.', 'పంపారు! మెంటర్ చూస్తారు.')); loadPart('write'); }
    catch(e){ toast(e.message); if(btn){ btn.disabled = false; btn.textContent = tt('Send to my mentor', 'మెంటర్‌కు పంపండి'); } }
  }

  async function sendNotebook(){
    const h = H(); if(!h) return; const btn = $('semNb'); if(btn) btn.disabled = true;
    try{ await h.post('/api/spoken/writing', { learner: h.S.cur, lessonId: h.P.lesson.id, notebook: true }); toast(tt('Done! Show your notebook to your teacher.', 'పూర్తయింది! మీ టీచర్‌కు నోట్‌బుక్ చూపించండి.')); loadPart('write'); }
    catch(e){ toast(e.message); if(btn) btn.disabled = false; }
  }

  /* ======================= the mentor: Pen It Down answers waiting ======================= */
  const WQ = { rows: {} };
  async function writingQueue(){
    const h = H(); if(!h) return '';
    let d; try{ d = await h.get('/api/spoken/writing/queue'); }catch(e){ return `<div class="se-note">${esc(e.message)}</div>`; }
    WQ.rows = Object.fromEntries(d.rows.map(r => [r.id, r]));
    return `<div class="se-card"><h4 style="margin-top:0">✍️ ${esc(pn('write'))}: ${esc(tt('answers waiting', 'వేచి ఉన్న జవాబులు'))}</h4>${d.rows.length ? d.rows.map(r => `<div class="se-step"><div><b>${esc(r.learner.name)}</b> ${r.learner.className ? `<span class="se-tag">${esc(r.learner.className + ' ' + r.learner.section)}</span>` : `<span class="se-tag">Teacher</span>`}
      <small>${esc(String(r.at).slice(0, 10))} · ${r.words} words · ${esc(r.task.slice(0, 90))}${r.retryOf ? ' · second try' : ''}</small></div><button class="se-btn pri" onclick="SEM.markWrite('${esc(r.id)}')">Check</button></div>`).join('') : '<p class="se-hint">No writing is waiting.</p>'}</div>`;
  }
  function markWrite(id){
    const h = H(); const r = WQ.rows[id]; if(!h || !r) return;
    h.overlay(`<h3>✍️ Check the writing</h3><div class="se-card"><b>${esc(r.learner.name)}</b> · ${r.words} words<div class="se-hint">${esc(r.task)}</div></div>
      <div class="se-card" style="white-space:pre-wrap;font-size:1.02rem;line-height:1.6">${esc(r.text)}</div>
      <div class="se-f"><label>Comment for the learner (what is good, what to correct)<textarea id="semWmC" rows="3" maxlength="1000"></textarea></label></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="se-btn navy" onclick="SEM.markWriteSave('${esc(id)}',true)">✅ Approve</button><button class="se-btn" onclick="SEM.markWriteSave('${esc(id)}',false)">↩️ Send back to correct</button></div>`, 'semWm');
  }
  async function markWriteSave(id, approve){
    const h = H(); if(!h) return;
    try{ await h.post('/api/spoken/writing/' + encodeURIComponent(id) + '/mark', { approve, comment: ($('semWmC') || {}).value || '' }); h.closeOv('semWm'); toast(approve ? 'Approved.' : 'Sent back with your comment.'); h.repaint(); }
    catch(e){ toast(e.message); }
  }

  window.SEM = { picture, howTo, guideSay, howBtn, videoHtml, dialogueHtml, playDlg, stopDlg, toggleText, partBadges, partStep, recStart, recStop, recSend, cleanup, wc, sendWrite, sendNotebook, writingQueue, markWrite, markWriteSave, SCENE_NAMES, GUIDES, css,
    PT_ICON, PT_NAME, pn };
})();
