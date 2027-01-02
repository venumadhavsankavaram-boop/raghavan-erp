/* Spoken English: the voice that reads the lessons aloud.
   1. spoken(text): turns what is WRITTEN in a lesson ("PHO-to-graph", "(pause)", "8.30", "First, I ...") into what should be SAID.
   2. key(voice, text): the name of the recorded sound for that text. tools/make-spoken-voice.py makes the recordings with the same rules.
   3. play(text, slow): plays the recorded clear voice; if there is no recording (a lesson the school edited, no internet), the phone's own voice reads it.
   The first part has no screen code, so the recording tool and the tests use this same file. */
(function(root){
  'use strict';
  const ACR = new Set('PTM MLA TV DEO HM ID OK PE ZP CBSE NCERT SMS PPT UK USA GK CV RSVP SSC ICT AP TS'.split(' '));
  // Pairs whose meaning changes with the stress. {1} = first part strong (noun), {2} = second part strong (verb).
  const TWO = new Set('record present conduct object project permit export exports import increase progress produce contract objected'.split(' '));
  // Words the lessons split with small-letter hyphens to show their parts.
  const SPLIT = new Set('pencil banana education government geography castle science wanted'.split(' '));
  const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty'];
  const num = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
  const clock = (m, h, mi) => { h = +h; mi = +mi; if(h > 23 || mi > 59) return m; return num(h) + (mi === 0 ? " o'clock" : mi < 10 ? ' oh ' + num(mi) : ' ' + num(mi)); };
  const upRun = w => (w.match(/[A-Z]/g) || []).length;

  /** One written word (letters, ' and - only) as it should be said. */
  function word(w){
    if(w.includes('-')){
      const p = w.split('-');
      if(p.length > 2 && p.every(x => x.length === 1)) return p.join(', ').toUpperCase();           // K-O-N-D-A: spelling aloud
      if(p.length > 2 && p.slice(1, -1).some(x => /^(?:it|an|in|up|the|of|to|and)$/.test(x)) && !p.slice(1).some(x => x.length > 1 && x === x.toUpperCase()) && /^[A-Za-z]{2,}$/.test(p[0]) && /^(?:up|in|off|away|on|out|date|one)$/i.test(p[p.length - 1])) return p.join(' ');   // hand-it-in: joined speech
      const joined = p.join(''); const low = joined.toLowerCase();
      const caps = p.some(x => x.length > 1 ? x === x.toUpperCase() : false) || (upRun(joined) > 1);
      if(w === 'cast-le') return 'cast lee';                                                           // the wrong way, shown on purpose
      if(low === 'halfyearly') return 'half-yearly';
      if(!caps) return SPLIT.has(low) ? low : low === 'askt' ? 'asked' : low === 'wantid' ? 'wanted' : w;
      if(TWO.has(low)) return low + (p[0] === p[0].toUpperCase() ? '{1}' : '{2}');
      return low;
    }
    if(w.length < 2 || w === w.toLowerCase()) return w;
    const low = w.toLowerCase();
    if(w === w.toUpperCase()) return ACR.has(w) ? w : low + '{!}';                                   // "HE took it": say it stronger
    if(/^[A-Z][a-z']+$/.test(w) || upRun(w) < 2) return w;                                           // an ordinary capital
    if(TWO.has(low)) return low + (/^[A-Z]{2}/.test(w) ? '{1}' : '{2}');
    return low;
  }

  /** What should be said for a written text. marks=true keeps {1} {2} {!} for the recording tool and the sound's key. */
  function spoken(text, marks){
    let s = ' ' + String(text == null ? '' : text).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
      .replace(/([^\s.,;:!?|/])[ \t]*\r?\n/g, '$1. ') + ' ';                                            // a new line is a new sentence
    s = s.replace(/\b(\d{5})[ -]?(\d{5})\b/g, (m, x, y) => x.split('').join(' ') + ', ' + y.split('').join(' '));   // a phone number, digit by digit
    s = s.replace(/\b(a|p)\.\s?m\.?(?=[\s,;:!?)"/]|$)/g, '$1m~').replace(/m~\s+(?=[A-Z][a-z])/g, 'm~. ')                                       // a.m. / p.m.
      .replace(/\be\.g\.?/gi, 'for example').replace(/\bNov\b\.?/g, 'November')
      .replace(/\([^()]*\)/g, m => /^\((?:one|two|three|four)\)$/i.test(m) ? ', ' + m.slice(1, -1) : ' ')  // notes to the reader: (pause), (noun), (polite)
      .replace(/\/[^\s/]*[^\x00-\x7F][^\s/]*\//g, ' ')                                                // /ə/ sound signs
      .replace(/\b(\d{1,2})[.:](\d{2})\b(?!\s*(?:per cent|%))/g, clock)
      .replace(/\b(\d+)\.(\d)\b/g, '$1 point $2')
      .replace(/\s*[\u2192=|]\s*/g, ', ').replace(/\s*\/\s*/g, ', ').replace(/\s\+\s/g, ' and ').replace(/\s-\s/g, ', ').replace(/[\u2197\u2198*#]/g, ' ')
      .replace(/_{2,}/g, '\u2026').replace(/_/g, ' ').replace(/\.{3,}/g, '\u2026')
      .replace(/\s*\u2026\s*([.,;:!?])/g, '$1').replace(/\s*\u2026\s*$/, ' ').replace(/^\s*\u2026\s*/, '').replace(/\s*\u2026\s*/g, ', ')
      .replace(/\u00F0/g, 'th').replace(/[^\x00-\x7F]/g, ' ')
      .replace(/"/g, ' ').replace(/(^|[\s(,])'(?=\w)/g, '$1').replace(/'(?=[\s.,;:!?)]|$)/g, '');
    s = s.replace(/[A-Za-z][A-Za-z'-]*/g, w => /-$/.test(w) ? word(w.replace(/-+$/, '')) : word(w));
    s = s.replace(/\bam~/g, 'AM').replace(/\bpm~/g, 'PM')
      .replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/([.!?;:,])(?:\s*,)+/g, '$1').replace(/,+\s*([.!?;:])/g, '$1').replace(/^[\s,.;:]+|[\s,;:]+$/g, '').trim();
    s = s.replace(/\b([a-z]+),? \1(?=\{[12]\})/gi, '$1');                                              // "conduct (noun) CON-duct" is one word
    // one or two strong words in a sentence help; more than that and nothing stands out, so it is read normally
    s = s.replace(/[^.?!{]*(?:\{.\}[^.?!{]*)*[.?!]*/g, x => { const n = (x.match(/\{!\}/g) || []).length; return n && (n > 2 || n * 3 > x.trim().split(' ').length) ? x.replace(/\{!\}/g, '') : x; });
    return marks ? s : s.replace(/\{[12!]\}/g, '');
  }

  function hash(str){
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for(let i = 0; i < str.length; i++){ const c = str.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  /** The sound's name: voice + what is said (capitals and the last full stop do not matter). '' = nothing to say. */
  function key(voice, text){ const s = spoken(text, true).toLowerCase().replace(/[.\s]+$/, ''); return /[a-z0-9]/.test(s) ? voice + '-' + hash(s) : ''; }

  /* ---- who speaks in a conversation: n/f2 are women's voices, m1/m2 are men's ---- */
  const MEN = new Set(('ravi anil kiran arjun rahul rohit nikhil father prakash hari sai akhil varun ajay teja ramu mahesh pranav gowtham mohan babu sandeep arun vijay gopi rajesh charan imran pavan suresh grandpa deepak grandfather farhan bhanu ali aakash vamsi sonu naveen venkat tinku vinod sunny sameer vinay jagan sravan ganesh conductor waiter rafi vasu kavi raja ramesh kalyan sam sanjay bunty krishna manoj prasad anand tom vinu appu naresh bala bhaskar chinni sunil kumar joseph sarpanch vikas raju son brother lucky '
    + 'principal doctor shopkeeper officer coach guide clerk host judge watchman driver policeman uncle boy candidate traveller customer newsreader').split(' '));
  function isMan(name){ const n = String(name || '').toLowerCase().trim(); if(/^mrs?\b|^ms\b|^miss\b|'s mother|girl|madam/.test(n)) return /^mr\b/.test(n); return MEN.has(n) || MEN.has(n.split(' ').pop()) || MEN.has(n.split(' ')[0]); }
  const ROLE = /^(?:(?:class|health|maths|english|science|new) )?(?:teacher|principal|hm|interviewer|officer|mentor|trainer|judge|librarian|clerk|doctor|guest|visitor)$/i;
  /** A voice for each line: every person keeps one voice, and two people do not share one while there is another left.
   *  people = the lesson's picture, which shows who is a man or a woman. */
  function cast(lines, people){
    const look = {}; (people || []).forEach(p => { const k = String(p.look || ''); if(k) look[p.name] = /-m$|^(?:man|boy|grandpa|grandfather|father)$/.test(k); });
    const who = {}, used = { f: 0, m: 0 }; const all = (lines || []).map(l => l.text).join(' ');
    const sir = /\bsir\b/i.test(all), maam = /\b(?:ma'am|madam|miss)\b/i.test(all);   // "Sorry, sir": then the teacher is a man
    return (lines || []).map(l => { const n = String(l.who || ''); if(!who[n]){ const g = (n in look ? look[n] : ROLE.test(n.trim()) && sir !== maam ? sir : isMan(n)) ? 'm' : 'f'; who[n] = (g === 'm' ? ['m1', 'm2'] : ['n', 'f2'])[used[g]++ % 2]; } return who[n]; });
  }

  /** The steps of a how-to guide, as said aloud (the buttons by their names, not their pictures). */
  const guideText = g => g.steps.map((s, i) => 'Step ' + (i + 1) + '. ' + s[0].replace(/\u25B6\s*Play/gu, 'Play').replace(/\u{1F422}/gu, 'the turtle').replace(/[\u25B6\u{1F50A}]/gu, 'the speaker').replace(/[\u{1F534}]/gu, '')).join(' ');

  /** The word to say when a learner taps one in a passage: "(school," -> "school", "8.30" and "a.m." stay whole. */
  const tapWord = tok => String(tok || '').replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '').replace(/^([ap]\.m)$/, '$1.');

  const API = { spoken, key, cast, isMan, guideText, tapWord };
  if(typeof window === 'undefined'){ root.SEV = API; return; }

  /* ======================= playing ======================= */
  const P = { a: null, run: 0, missing: new Set() };
  const conf = () => { try{ return (window.SE && SE._h && SE._h.S && SE._h.S.cfg) || {}; }catch(e){ return {}; } };
  const pace = () => { const n = Number((conf().settings || {}).readPace); return n >= 70 && n <= 110 ? n / 100 : 1; };
  const clearOn = () => { const c = conf(); return !!(c.soundVersion && (c.settings || {}).clearVoice !== false); };

  /** The best voice this phone has: Indian English first, then British, then any; a natural/online voice before a robotic one. */
  function voices(){
    let vs = []; try{ vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); }catch(e){}
    const score = v => (/en[-_]IN/i.test(v.lang) ? 40 : /en[-_]GB/i.test(v.lang) ? 30 : /en[-_](US|AU)/i.test(v.lang) ? 20 : 10)
      + (/natural|neural|enhanced|premium|siri/i.test(v.name) ? 35 : /google/i.test(v.name) ? 15 : 0) - (/espeak|compact|eloquence|albert|zarvox|novelty/i.test(v.name) ? 60 : 0);
    return vs.slice().sort((a, b) => score(b) - score(a));
  }
  function phone(text, slow, slot, run, done){
    if(!('speechSynthesis' in window)){ if(typeof toast === 'function') toast('Sound is not available on this phone.'); return; }
    // short pieces: Chrome stops a long reading in the middle
    const bits = (spoken(text).match(/[^.!?]+[.!?]*/g) || []).map(x => x.trim()).filter(x => /[A-Za-z0-9]/.test(x));
    const vs = voices(); const v = (slot === 'f2' || slot === 'm2') && vs[1] ? vs[1] : vs[0];
    let i = 0;
    const next = () => {
      if(run !== P.run) return; if(i >= bits.length){ if(done) done(); return; }
      const u = new SpeechSynthesisUtterance(bits[i++]); if(v){ u.voice = v; u.lang = v.lang; } else u.lang = 'en-IN';
      u.rate = (slow ? 0.6 : 0.85) * pace(); u.onend = next; u.onerror = next; P.u = u; speechSynthesis.speak(u);
    };
    next();
  }
  function stop(){ P.run++; try{ if(P.a){ P.a.onended = P.a.onerror = null; P.a.pause(); } }catch(e){} try{ speechSynthesis.cancel(); }catch(e){} }
  /** Say a text. slot = the voice (n when left out); done is called at the end. */
  function play(text, slow, slot, done){
    stop(); const run = P.run; slot = slot || 'n';
    const k = key(slot, text); if(!k){ if(done) done(); return; }
    if(!clearOn() || P.missing.has(k)) return phone(text, slow, slot, run, done);
    const a = P.a || (P.a = new Audio()); let gone = false;
    const fall = lost => { if(gone || run !== P.run) return; gone = true; if(lost) P.missing.add(k); phone(text, slow, slot, run, done); };
    a.onended = () => { if(run === P.run && done) done(); };
    a.onerror = () => fall(navigator.onLine !== false);
    a.src = '/api/spoken/sound/' + k + '?v=' + encodeURIComponent(conf().soundVersion);
    const r = (slow ? 0.72 : 1) * pace(); a.defaultPlaybackRate = r; a.playbackRate = r; a.preservesPitch = true; a.webkitPreservesPitch = true;
    const p = a.play(); if(p && p.catch) p.catch(e => { if(e && e.name !== 'AbortError') fall(false); });
  }
  try{ speechSynthesis.getVoices(); }catch(e){}
  window.SEV = Object.assign(API, { play, stop });
})(typeof globalThis !== 'undefined' ? globalThis : this);
