/* PETRO ERP query cache: same-origin, identity-scoped, short-lived snapshots.
 * No server writes; no credentials cached. Explicit refresh invalidates snapshots.
 * This is a read optimization, not an access-control boundary. */
(function (w) {
  'use strict';
  const TTL = 1200000, REV = 'petro_erp_orders_revision_v1';
  const memory = new Map(), flight = new Map();
  const ls = k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
  const identity = () => ls('adminEmail') && ['admin','super_admin','manager'].includes(ls('adminRole'))
    ? 'admin:' + ls('adminEmail').toLowerCase() + ':' + ls('adminRole') + ':' + ls('loginTime')
    : ls('user_role') === 'sales' && ls('loggedSalesman') ? 'sales:' + ls('loggedSalesman').toLowerCase() + ':' + ls('salesmanPrefix') + ':' + ls('loginTime') : '';
  let dbp;
  function db() {
    if (!dbp) dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('petro_erp_read_cache_v1', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('snapshots');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Cache blocked'));
    });
    return dbp;
  }
  async function disk(mode, op) {
    try {
      const d = await db();
      return await new Promise((resolve, reject) => {
        const tx = d.transaction('snapshots', mode), req = op(tx.objectStore('snapshots'));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error || req.error);
      });
    } catch (_) { return null; }
  }
  function encode(v) {
    if (v && typeof v.toMillis === 'function' && typeof v.seconds === 'number') return {__petroTimestamp:true,seconds:v.seconds,nanoseconds:v.nanoseconds||0};
    if (v instanceof Date) return {__petroDate:v.toISOString()};
    if (Array.isArray(v)) return v.map(encode);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]));
    return v;
  }
  function decode(v) {
    if (v && v.__petroTimestamp) return w.firebase?.firestore?.Timestamp ? new firebase.firestore.Timestamp(v.seconds,v.nanoseconds) : {seconds:v.seconds,nanoseconds:v.nanoseconds,toMillis:()=>v.seconds*1000+v.nanoseconds/1e6,toDate:()=>new Date(v.seconds*1000+v.nanoseconds/1e6)};
    if (v && v.__petroDate) return new Date(v.__petroDate);
    if (Array.isArray(v)) return v.map(decode);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,decode(x)]));
    return v;
  }
  function snapshot(rows) {
    const docs=rows.map(r=>({id:r.id,exists:true,data:()=>decode(r.data)}));
    return {docs,size:docs.length,empty:!docs.length,forEach:fn=>docs.forEach(fn)};
  }
  const millis = v => v?.toMillis?.() ?? (typeof v?.seconds==='number'?v.seconds*1000:Date.parse(v)||0);
  async function get(query,key,{force=false,ttl=TTL}={}) {
    const who=identity();
    if (!who) return query.get();
    const revision=ls(REV), k=who+'|'+key;
    if (!force) {
      const cached=memory.get(k) || await disk('readonly',s=>s.get(k));
      if (cached && cached.revision===revision && Date.now()-cached.at<ttl) {
        memory.set(k,cached); return snapshot(cached.rows);
      }
    }
    const flightKey=k+'|'+revision;
    if (flight.has(flightKey)) return flight.get(flightKey);
    const job=(async()=>{
      const result=await query.get();
      // Do not treat an offline SDK cache as a fresh complete server snapshot.
      if (result.metadata?.fromCache) return result;
      const entry={at:Date.now(),revision,rows:result.docs.map(d=>({id:d.id,data:encode(d.data())}))};
      if (identity()===who && ls(REV)===revision) {
        memory.set(k,entry);
        await disk('readwrite',s=>s.put(entry,k));
      }
      return result;
    })();
    flight.set(flightKey,job);
    try { return await job; } finally { flight.delete(flightKey); }
  }
  function invalidate() {
    memory.clear();
    try { localStorage.setItem(REV, Date.now()+'-'+Math.random()); } catch (_) {}
    // Clear stored data as well; a new read always checks the revision.
    return disk('readwrite',s=>s.clear());
  }
  async function peek(key) {
    const who=identity();if(!who)return null;
    const k=who+'|'+key,c=memory.get(k)||await disk('readonly',s=>s.get(k));
    return c&&c.revision===ls(REV)&&Date.now()-c.at<TTL?snapshot(c.rows):null;
  }
  async function allOrders(db, options) {
    if(!identity().startsWith('admin:')||ls('adminStatus')!=='active')throw Error('Admin session required');
    const s=await get(db.collection('orders'),'admin:orders:all',options);
    return s;
  }
  function salesKey(prefix,source,field) {return 'sales:'+String(prefix).toUpperCase()+':'+source+':'+field+':1000';}
  w.PetroReads={get,peek,allOrders,salesKey,invalidate,millis};
  // Invalidate on sign-out/role changes made in another document.
  w.addEventListener('storage',e=>{if(e.key===REV)memory.clear();});
  function refreshControl() {
    return; // v5: floating 'Refresh data' button removed everywhere (page refresh buttons remain)
    if(!identity() || !['/admin-dashboard.html','/orders/orders.html','/users/users.html','/dashboard/sales.html'].includes(location.pathname))return;
    const el=document.createElement('button');
    el.type='button';el.textContent='↻ Refresh data';el.title='Fetch fresh server data; other navigation reuses snapshots for up to 3 minutes';
    Object.assign(el.style,{position:'fixed',bottom:location.pathname==='/'||location.pathname==='/index.html'?'80px':'16px',right:'14px',zIndex:'980',padding:'9px 14px',border:'1px solid #cde2e0',borderRadius:'10px',background:'#fff',color:'#087b75',fontWeight:'700',boxShadow:'0 2px 10px #0002',fontSize:'12px'});
    el.onclick=async()=>{el.disabled=true;el.textContent='Refreshing…';await invalidate();w.PetroSalesVisits?.invalidate();location.reload();};
    document.body.append(el);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refreshControl);else refreshControl();
})(window);
