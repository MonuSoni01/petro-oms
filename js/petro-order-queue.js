/* PETRO ERP — reliable order saving.
 * Every order / edit is written to this phone FIRST (IndexedDB), then sent to Firestore.
 * No network, slow network or app closed → it stays on the phone and is sent automatically
 * when the connection is back (any sales page, no button needed).
 *  - New orders use a document ID made on the phone, so a retry can never create a duplicate.
 *  - Edits are only applied if nobody changed the order in between; otherwise the user is told.
 */
(function (w) {
  'use strict';
  if (w.PetroOrderQueue) return;
  const DB = 'petro_order_queue_v1', STORE = 'items', WAIT_MS = 12000;
  const PERMANENT = ['permission-denied', 'invalid-argument', 'failed-precondition', 'unauthenticated', 'not-found'];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inflight = new Map(), listeners = [];
  let dbp = null;

  function open() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error || Error('Phone storage unavailable')); };
    });
    return dbp;
  }
  async function idb(mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const tx = d.transaction(STORE, mode), q = fn(tx.objectStore(STORE));
      tx.oncomplete = () => res(q && q.result);
      tx.onerror = tx.onabort = () => rej(tx.error || Error('Phone storage failed'));
    });
  }
  const put = item => idb('readwrite', s => s.put(item));
  const del = id => idb('readwrite', s => s.delete(id));
  const list = async () => { try { return (await idb('readonly', s => s.getAll())).sort((a, b) => a.at - b.at); } catch (_) { return []; } };

  function newId() {
    const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(20)), b => c[b % c.length]).join('');
  }
  function store() {
    if (!w.firebase || !w.firebase.firestore) throw Error('Network is not available');
    if (!w.firebase.apps.length) {
      if (w.PetroUsers && w.PetroUsers.getDb) return w.PetroUsers.getDb();
      throw Error('Database is not ready');
    }
    return w.firebase.firestore();
  }
  const millis = v => !v ? 0 : typeof v.toMillis === 'function' ? v.toMillis() : typeof v.seconds === 'number' ? v.seconds * 1000 : Date.parse(v) || 0;
  /* Fingerprint of an order; if it differs at send time, somebody else changed the order. */
  const version = d => [d?.status || 'Pending', millis(d?.updatedAt), Number(d?.grandTotal || 0)].join('|');

  async function push(item) {
    const db = store(), ref = db.collection(item.collection).doc(item.docId);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (item.op === 'create') {
        if (!snap.exists) tx.set(ref, item.data);
        return;
      }
      if (!snap.exists) throw Object.assign(Error('Ye order delete ho chuka hai.'), { conflict: true });
      const now = snap.data() || {};
      if (now.lastEditId === item.id) return; // already saved by an earlier attempt
      if (version(now) !== item.base) throw Object.assign(Error('Ye order kisi aur ne badal diya hai. Order dobara kholkar edit karein.'), { conflict: true });
      tx.update(ref, { ...item.data, lastEditId: item.id, updatedAt: w.firebase.firestore.FieldValue.serverTimestamp() });
    });
  }
  /* One send per item at a time. A late success still finishes the job by itself. */
  function send(item) {
    if (inflight.has(item.id)) return inflight.get(item.id);
    const job = (async () => {
      try {
        await push(item);
        await del(item.id);
        try { await w.PetroReads?.invalidate(); } catch (_) {}
        try { if (item.activity && w.PetroActivity) void w.PetroActivity.log({ ...item.activity, orderId: item.docId }); } catch (_) {}
        emit({ type: 'synced', item });
      } catch (e) {
        item.attempts = (item.attempts || 0) + 1;
        item.error = e.message || String(e);
        item.blocked = !!e.conflict || PERMANENT.includes(e.code);
        item.nextAt = Date.now() + Math.min(120000, 5000 * 2 ** Math.min(item.attempts - 1, 5));
        try { if (await idb('readonly', s => s.get(item.id))) await put(item); } catch (_) {}
        throw e;
      }
    })();
    inflight.set(item.id, job);
    const done = () => { inflight.delete(item.id); emit({ type: 'changed' }); };
    job.then(done, done);
    return job;
  }

  /** Save an order. Resolves {id, synced}; rejects only if it could not be accepted at all. */
  async function submit({ op = 'create', collection = 'orders', docId, data, base = '', activity = null, label = '' }) {
    const id = newId();
    const item = { id, docId: docId || id, op, collection, data, base, activity, label, at: Date.now(), attempts: 0, nextAt: 0 };
    let stored = true;
    try { await put(item); } catch (e) { stored = false; console.warn('[Order queue] phone storage', e); }
    if (navigator.onLine === false) {
      if (!stored) throw Error('Internet nahi hai aur phone storage bhi available nahi hai. Form band na karein.');
      emit({ type: 'changed' });
      return { id: item.docId, synced: false };
    }
    let timer;
    try {
      await Promise.race([send(item), new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(Error('timeout'), { slow: true })), WAIT_MS); })]);
      return { id: item.docId, synced: true };
    } catch (e) {
      if (!stored) throw e;
      if (item.blocked && !e.slow) { // server said no: keep the form filled instead of queueing a dead order
        await del(id); emit({ type: 'changed' });
        throw e;
      }
      emit({ type: 'changed' });
      return { id: item.docId, synced: false };
    } finally { clearTimeout(timer); }
  }

  let flushing = false;
  async function flush(force = false) {
    if (flushing || navigator.onLine === false) return;
    flushing = true;
    try {
      for (const item of await list()) {
        if (!force && (item.blocked || item.nextAt > Date.now())) continue;
        try { await Promise.race([send(item), new Promise((_, r) => setTimeout(() => r(Error('timeout')), 20000))]); } catch (_) {}
      }
    } finally { flushing = false; draw(); }
  }

  function emit(e) { listeners.forEach(f => { try { f(e); } catch (_) {} }); draw(); }

  /* ---------- small status card ---------- */
  function box() {
    let el = document.getElementById('petroQueueBar');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'petroQueueBar'; el.hidden = true; el.setAttribute('role', 'status');
    const st = document.createElement('style');
    st.textContent = '#petroQueueBar{font-family:Poppins,Arial,sans-serif;background:#fff6e2;border:1px solid #f3d493;color:#6b4300;border-radius:14px;padding:11px 13px;font-size:12.5px;line-height:1.45;box-shadow:0 8px 24px #1437471f;margin:12px 0}#petroQueueBar[hidden]{display:none!important}#petroQueueBar.is-float{position:fixed;left:12px;right:12px;bottom:12px;z-index:900;max-width:460px;margin:auto}#petroQueueBar b{display:block;font-size:13px}#petroQueueBar .pq-row{display:flex;gap:10px;align-items:center;justify-content:space-between;padding-top:7px;margin-top:7px;border-top:1px solid #f3dfb4}#petroQueueBar button{border:0;border-radius:10px;padding:9px 13px;min-height:38px;font:700 12px Poppins,Arial;background:#087b75;color:#fff;white-space:nowrap}#petroQueueBar button.pq-del{background:#fbe3e3;color:#a42727}#petroQueueBar .pq-err{color:#a42727}';
    document.head.append(st);
    const stats = document.getElementById('homeStats');
    if (stats) stats.before(el); else { el.className = 'is-float'; document.body.append(el); }
    el.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.del) { if (confirm('Ye phone me save entry hata dein? Ye server par nahi gayi hai.')) { await del(b.dataset.del); emit({ type: 'changed' }); } return; }
      if (navigator.onLine === false) { b.textContent = 'Internet nahi hai'; setTimeout(draw, 1500); return; }
      b.disabled = true; b.textContent = 'Bhej rahe hain…'; await flush(true);
    });
    return el;
  }
  let drawing = 0;
  async function draw() {
    if (!document.body) return;
    const run = ++drawing, items = (await list()).filter(i => !(inflight.has(i.id) && i.attempts === 0 && Date.now() - i.at < WAIT_MS));
    if (run !== drawing) return;
    const el = box();
    if (!items.length) { if (!el.hidden && el.classList.contains('is-float')) document.body.style.paddingBottom = ''; el.hidden = true; el.innerHTML = ''; return; }
    const wait = items.filter(i => !i.blocked).length;
    el.innerHTML = (wait ? `<b>${wait} order phone me save hai</b>Internet aate hi apne aap bhej diya jayega.` : '<b>Order bheja nahi ja saka</b>') +
      items.map(i => `<div class="pq-row"><span>${esc(i.label || i.docId)}${i.op === 'update' ? ' (edit)' : ''}${i.blocked ? `<br><span class="pq-err">${esc(i.error)}</span>` : ''}</span>${i.blocked ? `<button type="button" class="pq-del" data-del="${esc(i.id)}">Hatayein</button>` : ''}</div>`).join('') +
      '<div class="pq-row"><span></span><button type="button">Abhi bhejein</button></div>';
    el.hidden = false;
    if (el.classList.contains('is-float')) document.body.style.paddingBottom = el.offsetHeight + 24 + 'px';
  }

  w.PetroOrderQueue = { submit, flush, list, version, onChange: f => listeners.push(f) };

  function boot() {
    draw();
    setTimeout(() => flush(), 1200);
    w.addEventListener('online', () => setTimeout(async () => { for (const i of await list()) if (!i.blocked && i.nextAt) { i.nextAt = 0; await put(i); } flush(); }, 800));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
    setInterval(() => flush(), 15000);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
