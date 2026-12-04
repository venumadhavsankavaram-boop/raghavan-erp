import * as B from '../addons/biometric.js';
const routes={}; const app={get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f};
const inserted=[]; const store={punches:[],manual:[],att:[]};
const staffRow={id:'s1',first_name:'Ravi',last_name:'K',status:'Active',designation:'Driver',extra:JSON.stringify({biometricId:'7'})};
const sql=async(strs,...v)=>{const q=strs.join('?'); 
 if(/FROM staff_attendance_records/.test(q)) return store.leave||[];
 if(/FROM staff/.test(q)) return [staffRow];
 if(/INSERT IGNORE INTO biometric_punches/.test(q)){store.punches.push({id:v[0],punched_at:new Date(v[2]),staff_id:v[3]});return[];}
 if(/INSERT IGNORE INTO biometric_manual/.test(q)){store.manual.push(v[0]);return[];}
 if(/FROM biometric_punches WHERE staff_id/.test(q)) return store.punches.map(p=>({punched_at:p.punched_at}));
 if(/INSERT IGNORE INTO staff_attendance_records/.test(q)){store.att.push({session:v[3],status:v[4]});return[];}
 if(/SELECT v FROM biometric_settings/.test(q)) return v[0]==='auto_mark'?[{v:'1'}]:v[0]==='start_date'?[{v:'2026-12-01'}]:[];
 if(/FROM biometric_punches p LEFT JOIN/.test(q)) return store.punches.map(p=>({id:p.id,device_user_id:'7',punched_at:p.punched_at,staff_id:p.staff_id,manual_note:'mehandi',is_manual:1}));
 return [];};
B.installRoutes(app,{sql,addonOn:()=>true,checkModuleAccess:async()=>true,checkPerm:async()=>true,attendanceIsSingle:async()=>false,crypto:(await import('node:crypto')).default,log:console.error});
const call=async(k,req)=>{let out;const res={status(c){this.c=c;return this},json(b){out={c:this.c||200,b}}};await routes[k]({authUser:{id:'u',role:'Admin',name:'Admin'},query:{},body:{},headers:{},...req},res);return out;};
console.log(await call('POST /api/biometric/manual',{body:{staffId:'s1',date:'2026-12-03',time:'09:20',note:'mehandi'}}));
console.log(await call('POST /api/biometric/manual',{body:{staffId:'s1',date:'2026-12-03',time:'15:40',note:'mehandi'}}));
console.log(JSON.stringify(store.att));
const d=await call('GET /api/biometric/daily',{query:{date:'2026-12-03'}}); console.log(JSON.stringify(d.b.staff[0]));
console.log(await call('POST /api/biometric/manual',{body:{staffId:'s1',date:'2026-12-03',time:'09:20',note:''}}));

// A staff member on approved full-day leave (record with no session) is never given extra Present marks by punches.
store.att.length=0; store.leave=[{session:null}];
console.log('leave day marked:', (await call('POST /api/biometric/manual',{body:{staffId:'s1',date:'2026-12-02',time:'09:00',note:'x'}})).b.marked, JSON.stringify(store.att));
