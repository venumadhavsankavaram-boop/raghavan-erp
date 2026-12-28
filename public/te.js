/* Telugu / English for the helper and driver phone pages. One small button in the header switches the language;
   the choice is remembered on the phone. A word with no Telugu below simply stays in English, so nothing can break. */
(function(){
  'use strict';
  var D = {
    'My duties':'నా విధులు','Hello, {n}':'నమస్కారం, {n}','Today, {d}':'ఈ రోజు, {d}','Refresh':'రిఫ్రెష్','Sign out':'సైన్ అవుట్','Loading…':'లోడ్ అవుతోంది…',
    'All duties done. Thank you!':'అన్ని విధులు పూర్తయ్యాయి. ధన్యవాదాలు!','{d} of {t} duties done':'{t} విధులలో {d} పూర్తయ్యాయి',
    'No duties are set yet. Please tell the school office.':'ఇంకా విధులు నిర్ణయించలేదు. దయచేసి స్కూల్ ఆఫీసుకు చెప్పండి.',
    'First punch':'మొదటి పంచ్','Last punch':'చివరి పంచ్','No fingerprint punch yet today.':'ఈ రోజు ఇంకా వేలిముద్ర పంచ్ లేదు.',
    'Tell the office about a problem. Choose one:':'సమస్య గురించి ఆఫీసుకు చెప్పండి. ఒకటి ఎంచుకోండి:',
    'Where? (for example Class 5 room) — optional':'ఎక్కడ? (ఉదా: 5వ తరగతి గది) — ఐచ్ఛికం','Send to office':'ఆఫీసుకు పంపండి',
    'My reports today':'ఈ రోజు నా నివేదికలు','Fixed':'సరిచేశారు','Sent {t}':'పంపారు {t}',"Today's duties":'ఈ రోజు విధులు','My attendance today':'ఈ రోజు నా హాజరు',
    'Report a problem':'సమస్యను తెలియజేయండి','School notices and messages':'స్కూల్ నోటీసులు మరియు సందేశాలు','Open notices':'నోటీసులు తెరవండి',
    'Please sign in first.':'ముందుగా సైన్ ఇన్ చేయండి.','Open sign in':'సైన్ ఇన్ తెరవండి','This page is not set up for you yet.':'ఈ పేజీ ఇంకా మీ కోసం సిద్ధం కాలేదు.',
    'Something went wrong. Please try again.':'ఏదో తప్పు జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.',
    'No signal. Please check your internet and press Refresh.':'సిగ్నల్ లేదు. ఇంటర్నెట్ చూసి రిఫ్రెష్ నొక్కండి.',
    'Sent to the office. Thank you.':'ఆఫీసుకు పంపబడింది. ధన్యవాదాలు.',
    'Apply for leave':'సెలవు కోసం దరఖాస్తు','From date':'ప్రారంభ తేదీ','Half day only':'అర్ధ రోజు మాత్రమే','Which half?':'ఏ భాగం?','Morning':'ఉదయం','Afternoon':'మధ్యాహ్నం',
    'To date (same as From if one day)':'చివరి తేదీ (ఒక్క రోజైతే ప్రారంభ తేదీయే)','Reason':'కారణం','Why do you need leave?':'సెలవు ఎందుకు కావాలి?',
    'Send leave request':'సెలవు అభ్యర్థన పంపండి','The Principal or Admin will approve it.':'ప్రిన్సిపాల్ లేదా అడ్మిన్ ఆమోదిస్తారు.','My leave requests':'నా సెలవు అభ్యర్థనలు',
    'Approved':'ఆమోదించారు','Not approved':'ఆమోదించలేదు','Waiting':'వేచి ఉంది','{a} to {b}':'{a} నుండి {b}',
    'Please choose the From date.':'దయచేసి ప్రారంభ తేదీ ఎంచుకోండి.','Please write a short reason.':'దయచేసి చిన్న కారణం రాయండి.',
    'The To date cannot be before the From date.':'చివరి తేదీ ప్రారంభ తేదీకి ముందు ఉండకూడదు.','Could not send. Please try again.':'పంపడం కుదరలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.',
    'Leave request sent. You will see the answer here.':'సెలవు అభ్యర్థన పంపబడింది. సమాధానం ఇక్కడ కనిపిస్తుంది.',
    'No signal. Please check your internet and try again.':'సిగ్నల్ లేదు. ఇంటర్నెట్ చూసి మళ్లీ ప్రయత్నించండి.',
    'Sign out of the ERP on this phone?':'ఈ ఫోన్‌లో ERP నుండి సైన్ అవుట్ చేయాలా?',
    'Broken bench or furniture':'విరిగిన బెంచీ లేదా ఫర్నిచర్','Water problem':'నీటి సమస్య','Toilet problem':'టాయిలెట్ సమస్య','Electricity or fan':'కరెంటు లేదా ఫ్యాన్',
    'Needs cleaning supplies':'శుభ్రపరిచే సామాగ్రి కావాలి','Unwell or injured child':'అనారోగ్యంగా లేదా గాయపడిన పిల్లవాడు','Other':'ఇతర',
    /* driver page */
    'My bus trips':'నా బస్సు ట్రిప్పులు','Trips today':'ఈ రోజు ట్రిప్పులు','Finished':'పూర్తయ్యాయి','Students':'విద్యార్థులు','Bus':'బస్సు','Route':'రూట్','Seats':'సీట్లు','Not set':'నిర్ణయించలేదు',
    'Stops':'స్టాపులు','Trips set up':'ఏర్పాటు చేసిన ట్రిప్పులు','Punches today':'ఈ రోజు పంచ్‌లు','No fingerprint punch recorded yet today.':'ఈ రోజు ఇంకా వేలిముద్ర పంచ్ నమోదు కాలేదు.',
    'My bus':'నా బస్సు','Read notices and messages from the school office.':'స్కూల్ ఆఫీసు నుండి నోటీసులు, సందేశాలు చదవండి.',
    'No trips are set up for your bus yet. Please tell the school office.':'మీ బస్సుకు ఇంకా ట్రిప్పులు ఏర్పాటు చేయలేదు. దయచేసి స్కూల్ ఆఫీసుకు చెప్పండి.',
    "Today's trips":'ఈ రోజు ట్రిప్పులు','Start trip':'ట్రిప్ మొదలుపెట్టండి','Finish trip':'ట్రిప్ ముగించండి','Finished. Thank you.':'పూర్తయింది. ధన్యవాదాలు.','Finished at {t}. Thank you.':'{t} కు పూర్తయింది. ధన్యవాదాలు.',
    'Cancelled today.':'ఈ రోజు రద్దు చేశారు.','Dropped':'దించారు','Boarded':'ఎక్కారు','Not dropped':'దించలేదు','Not coming':'రావడం లేదు','dropped':'దించారు','boarded':'ఎక్కారు',
    'not dropped':'దించలేదు','not coming':'రావడం లేదు','Arrived {t}':'చేరుకున్నారు {t}','Arrived':'చేరుకున్నాం','Mark all {w} ({n})':'అందరినీ "{w}" గా గుర్తించండి ({n})',
    'No students':'విద్యార్థులు లేరు','Next stop':'తదుపరి స్టాప్','{n} student(s) to drop':'{n} మంది విద్యార్థులను దించాలి','{n} student(s) to pick up':'{n} మంది విద్యార్థులను ఎక్కించుకోవాలి',
    'Arrived at {x}':'{x} చేరుకున్నాం','{n} students':'{n} మంది విద్యార్థులు','Started at {t}':'{t} కు మొదలైంది','Stops and students':'స్టాపులు మరియు విద్యార్థులు',
    'Pickup':'ఎక్కించుకోవడం','Drop':'దించడం','No bus is assigned to you yet.':'మీకు ఇంకా బస్సు కేటాయించలేదు.',
    '{n} student(s) are not marked. Finish this trip anyway?':'{n} మంది విద్యార్థులను గుర్తించలేదు. అయినా ట్రిప్ ముగించాలా?','Finish this trip now?':'ఈ ట్రిప్ ఇప్పుడు ముగించాలా?','Start this trip now?':'ఈ ట్రిప్ ఇప్పుడు మొదలుపెట్టాలా?',
    'Cancelled':'రద్దు','Done on time':'సమయానికి పూర్తయింది','Done, started {n} min late':'పూర్తయింది, {n} నిమిషాలు ఆలస్యంగా మొదలైంది','Running long':'ఎక్కువ సమయం నడుస్తోంది',
    'Running, started {n} min late':'నడుస్తోంది, {n} నిమిషాలు ఆలస్యంగా మొదలైంది','Running':'నడుస్తోంది','Scheduled':'షెడ్యూల్ చేశారు','Not started, {n} min late':'ఇంకా మొదలుకాలేదు, {n} నిమిషాలు ఆలస్యం','Due now':'ఇప్పుడు మొదలుపెట్టాలి'
  };
  var on = false; try{ on = localStorage.getItem('helperLang') === 'te'; }catch(e){}
  function t(k, v){
    var s = (on && D[k]) || k;
    if(v) for(var x in v) s = s.split('{' + x + '}').join(v[x]);
    return s;
  }
  // Labels the server writes with a number in them ("Not started, 12 min late").
  var PATTERNS = [[/^Done, started (\d+) min late$/, 'Done, started {n} min late'], [/^Running, started (\d+) min late$/, 'Running, started {n} min late'], [/^Not started, (\d+) min late$/, 'Not started, {n} min late']];
  function label(s){
    s = String(s == null ? '' : s);
    for(var i = 0; i < PATTERNS.length; i++){ var m = PATTERNS[i][0].exec(s); if(m) return t(PATTERNS[i][1], { n: m[1] }); }
    return t(s);
  }
  var TE = { t: t, label: label, isTe: function(){ return on; }, onChange: function(){}, apply: apply };
  function apply(){
    document.documentElement.lang = on ? 'te' : 'en';
    var r = document.getElementById('refresh'), s = document.getElementById('signout'), b = document.getElementById('langBtn');
    if(r) r.textContent = t('Refresh'); if(s) s.textContent = t('Sign out');
    if(b) b.textContent = on ? 'English' : 'తెలుగు';
  }
  function mount(){
    var h = document.querySelector('.hdr-actions'); if(!h || document.getElementById('langBtn')) return;
    var b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.id = 'langBtn';
    b.addEventListener('click', function(){ on = !on; try{ localStorage.setItem('helperLang', on ? 'te' : 'en'); }catch(e){} apply(); TE.onChange(); });
    h.insertBefore(b, h.firstChild); apply();
  }
  window.TE = TE;
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
