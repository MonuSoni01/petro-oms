/* Shared team roster + target math. Visit assignments are NOT login accounts. */
(function (g) {
  "use strict";
  const COLLECTION = "petro-team-settings", DOCUMENT = "visit-roster-v1";
  const CACHE = "petro_visit_team_v1", TTL = 5 * 60 * 1000;
  const config = {apiKey:"AIzaSyCdfQu5GCsBCyMHM7HX8GRzY-VTZaEMU5M",authDomain:"petro-oms.firebaseapp.com",projectId:"petro-oms",storageBucket:"petro-oms.firebasestorage.app",messagingSenderId:"562472760628",appId:"1:562472760628:web:384f4eda2c862b6e3ce161"};
  const clean = v => String(v ?? "").trim().replace(/\s+/g, " ");
  const key = v => clean(v).toLowerCase().replace(/[\s._-]+/g, "");
  const numeric = (v, integer = false) => v !== "" && v != null && Number.isFinite(Number(v)) && Number(v) >= 0 && (!integer || Number.isSafeInteger(Number(v))) ? Number(v) : 0;
  const day = 86400000;
  function validDay(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return NaN;
    const n = Date.parse(v + "T00:00:00Z");
    return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === v ? n : NaN;
  }
  function workingDays(from, to) {
    const a = validDay(from), b = validDay(to);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
    const days = (b-a)/day + 1;
    const weeks = Math.floor(days/7);
    let result = weeks*6;
    for(let i=0;i<days%7;i++) if(new Date(a+i*day).getUTCDay()!==0) result++;
    return result;
  }
  function dateKey(value) {
    if(value===null||value===undefined||value==="")return "";
    if(typeof value==="string") {
      const v=value.trim();
      if(/^\d{4}-\d{2}-\d{2}$/.test(v))return Number.isFinite(validDay(v))?v:"";
      const m=v.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
      if(m){const k=m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0");return Number.isFinite(validDay(k))?k:"";}
    }
    const d=value?.toDate?value.toDate():value && typeof value.seconds==="number"?new Date(value.seconds*1000):new Date(value);
    if(!Number.isFinite(d.getTime()))return "";
    const parts = new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(d);
    const get = n => parts.find(p=>p.type===n).value;
    return get("year")+"-"+get("month")+"-"+get("day");
  }
  function today() {return dateKey(new Date());}
  function achievement(actual, target) { return target > 0 ? actual/target*100 : null; }
  function normalize(r) {
    return {name:clean(r.name), owner:!!r.owner, manager:!!r.manager, assignedManager:clean(r.assignedManager),
      dailyTarget:numeric(r.dailyTarget,true), status:r.status==="disabled"?"disabled":"active",
      aliases:[...new Set((Array.isArray(r.aliases)?r.aliases:[]).map(clean).filter(Boolean))]};
  }
  function fromLegacy(json) {
    const map = new Map();
    const add = (name, fields) => {
      name=clean(name); if (!name) return;
      const k=key(name); map.set(k,normalize({...map.get(k), name, ...fields}));
    };
    (json.leadOwners||[]).forEach(r=>add(typeof r==="string"?r:r.name,{owner:true,...(r.status?{status:r.status}:{}),assignedManager:typeof r==="string"?"":r.manager}));
    (json.leadManagers||[]).forEach(r=>add(typeof r==="string"?r:r.name,{manager:true,...(r.status?{status:r.status}:{}),dailyTarget:r.dailyTarget||0,aliases:r.aliases||[]}));
    return [...map.values()];
  }
  function merge(base, overrides) {
    const map=new Map(base.map(r=>[key(r.name),normalize(r)]));
    Object.values(overrides||{}).forEach(r=>{if(r && clean(r.name))map.set(key(r.name),normalize(r));});
    return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name));
  }
  function canonical(records, name) {
    const k=key(name);
    return records.find(r=>key(r.name)===k)?.name || records.find(r=>r.aliases.some(a=>key(a)===k))?.name || clean(name);
  }
  function toConfig(records) {
    const active=records.filter(r=>r.status==="active");
    const mgrs=active.filter(r=>r.manager);
    return {
      leadOwners:active.filter(r=>r.owner).map(r=>({name:r.name,manager:mgrs.some(m=>key(m.name)===key(r.assignedManager))?r.assignedManager:(r.manager?r.name:"")})),
      leadManagers:mgrs.map(r=>({name:r.name,dailyTarget:r.dailyTarget,aliases:r.aliases})),
      records
    };
  }
  let basePromise, pending, last;
  function bounded(promise, timeout=8000) {
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Visit roster read timed out")),timeout);})]).finally(()=>clearTimeout(timer));
  }
  async function base() {
    if(!basePromise) basePromise=fetch("/visits/data/sales-team.json",{cache:"default"}).then(r=>{if(!r.ok)throw Error("Visit team master unavailable");return r.json();}).then(j=>{
      if(!Array.isArray(j.leadOwners)||!Array.isArray(j.leadManagers))throw Error("Invalid visit team master");
      return fromLegacy(j);
    }).catch(e=>{basePromise=null;throw e;});
    return basePromise;
  }
  function doc() {
    if(!g.firebase?.firestore)throw Error("Firestore not available");
    if(!g.firebase.apps.length)g.firebase.initializeApp(config);
    return g.firebase.firestore().collection(COLLECTION).doc(DOCUMENT);
  }
  function readCache() {try {const c=JSON.parse(localStorage.getItem(CACHE)||"null");return c&&Array.isArray(c.records)?c:null;}catch(_){return null;}}
  function cache(records) {
    last={records,at:Date.now(),source:"server",stale:false};
    try{localStorage.setItem(CACHE,JSON.stringify(last));}catch(_){}
    return last;
  }
  async function load(force=false) {
    if(pending)return pending;
    const c=readCache()||last;
    if(!force&&c&&Date.now()-c.at<TTL)return {...c,source:"cache",stale:false};
    pending=(async()=>{
      try {
        const [defaults,snap]=await Promise.all([base(),bounded(doc().get({source:"server"}))]);
        return cache(merge(defaults,snap.exists?snap.data()?.records:{}));
      } catch(e) {
        if(c)return {...c,source:"cache",stale:true,error:String(e.message||e)};
        const records=await base();
        return {records,source:"legacy",stale:true,error:String(e.message||e)};
      }
    })();
    try{return await pending;}finally{pending=null;}
  }
  function validate(records, input, existing) {
    const record=normalize(input), k=key(record.name);
    if(record.name.length<2||record.name.length>80)throw Error("Enter a valid name (2–80 characters).");
    if(!record.owner&&!record.manager)throw Error("Choose at least one visit role.");
    if(!existing && records.some(r=>key(r.name)===k))throw Error("This visit user already exists. Edit their record.");
    if(existing && key(existing)!==k)throw Error("Name cannot be changed because historical visits use it.");
    if(existing && !records.some(r=>key(r.name)===k))throw Error("User no longer exists. Refresh and try again.");
    if(!Number.isSafeInteger(Number(input.dailyTarget)) || Number(input.dailyTarget)<0 || Number(input.dailyTarget)>1000000 || input.dailyTarget==="")throw Error("Enter a whole-number daily visit target (0 or more).");
    const names=[record.name,...record.aliases].map(key).filter(Boolean);
    if(records.some(r=>key(r.name)!==k && [r.name,...r.aliases].some(n=>names.includes(key(n)))))throw Error("Name or alias already belongs to another visit user.");
    if(record.assignedManager && !records.some(r=>r.status==="active"&&r.manager&&key(r.name)===key(record.assignedManager)) && !(record.manager&&key(record.assignedManager)===k))throw Error("Select an active lead manager.");
    return record;
  }
  async function save(input, existing) {
    const role=String(localStorage.getItem("adminRole")||"").toLowerCase().replace(/[\s-]+/g,"_");
    if(localStorage.getItem("adminStatus")!=="active"||!localStorage.getItem("adminEmail")||!["admin","super_admin","superadmin","manager"].includes(role))throw Error("Only authorized team managers can edit visit users.");
    const defaults=await base(), ref=doc();
    const records=await g.firebase.firestore().runTransaction(async tx=>{
      const snap=await tx.get(ref), overrides={...(snap.exists?snap.data()?.records||{}:{})};
      const all=merge(defaults,overrides), record=validate(all,input,existing);
      overrides[encodeURIComponent(key(record.name))]=record;
      tx.set(ref,{records:overrides,updatedAt:g.firebase.firestore.FieldValue.serverTimestamp()},{merge:true});
      return merge(defaults,overrides);
    });
    return cache(records);
  }
  g.PetroTeamTargets={COLLECTION,DOCUMENT,key,numeric,workingDays,dateKey,today,achievement,fromLegacy,merge,canonical,toConfig,validate,load,save};
})(window);
