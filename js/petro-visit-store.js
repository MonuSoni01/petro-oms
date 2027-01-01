/* PETRO ERP — shared admin visit data (Google Sheet via Apps Script `dashboardPage`).
 * One download of all visit rows, kept in IndexedDB for 20 minutes and shared by
 * Visit Records, Visit Performance and the Admin Dashboard.
 *  - Reloading / revisiting within 20 min: no network call at all.
 *  - After 20 min: saved rows show instantly, ONE background refresh runs, pages are told
 *    via the `petro:visit-store-updated` event.
 *  - Refresh buttons pass {force:true}.
 * Rows are the sheet arrays: 0 Date | 1 Selfie | 2 Company | 3 Mobile | 4 City | 5 State | 6 Lat |
 * 7 Lng | 8 Map | 9 Type | 10 Customer | 11 Lead Owner | 12 Lead Manager | 13 Order | 14 Amount |
 * 15 Order Photo | 16 Remark | 17 Submitted At | 18 Sheet Row
 */
(function (w) {
  'use strict';
  if (w.PetroVisitStore) return;
  const TTL = 20 * 60 * 1000, DB = 'petro_erp_visit_store_v1', KEY = 'all_rows';
  let dbp = null, flight = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    return dbp;
  }
  async function idb(mode, fn) {
    try { const d = await db(); return await new Promise((res, rej) => { const tx = d.transaction('kv', mode), q = fn(tx.objectStore('kv')); tx.oncomplete = () => res(q && q.result); tx.onerror = tx.onabort = () => rej(tx.error); }); }
    catch (_) { return null; }
  }
  const who = () => (localStorage.getItem('adminEmail') || '').toLowerCase();
  async function page(n) {
    const u = new URL(w.PETRO_CONFIG.WEB_APP_URL); u.searchParams.set('action', 'dashboardPage'); u.searchParams.set('page', n); u.searchParams.set('pageSize', '300'); u.searchParams.set('_', Date.now());
    const c = new AbortController(), t = setTimeout(() => c.abort(), 45000);
    try { const r = await fetch(u, { cache: 'no-store', credentials: 'omit', redirect: 'follow', signal: c.signal }); if (!r.ok) throw Error('HTTP ' + r.status); const j = await r.json(); if (!j || !Array.isArray(j.data)) throw Error((j && j.message) || 'Visit API unavailable'); return j; }
    finally { clearTimeout(t); }
  }
  const isRow = r => Array.isArray(r) ? String(r[2] || '').toLowerCase() !== 'company name' && String(r[0] || '').toLowerCase() !== 'date' : !!r;
  const lastRow = p => Math.max(0, ...p.data.map(r => Number(r && r[18]) || 0));
  const twice = n => page(n).catch(() => page(n));
  /* onProgress(done, total, rowsSoFar) after every page, so a screen can show rows before all pages are in. */
  async function download(onProgress) {
    const first = await twice(1), pages = Math.min(1000, Math.max(1, Number(first.totalPages) || 1)), got = [first];
    let done = 1;
    const tell = () => { try { onProgress && onProgress(done, pages, got.filter(Boolean).flatMap(p => p.data).filter(isRow)); } catch (e) { console.warn('[VisitStore]', e); } };
    let todo = Array.from({ length: pages - 1 }, (_, i) => i + 2);
    if (todo.length) {
      // The sheet may be oldest first: then the newest visits are on the last page, so work from there.
      if (lastRow(first) <= first.data.length + 1) todo.reverse(); else tell();
      await Promise.all(Array.from({ length: Math.min(4, todo.length) }, async () => { while (todo.length) { const n = todo.shift(); got[n - 1] = await twice(n); done++; tell(); } }));
    } else tell();
    const rows = got.flatMap(p => p.data);
    const clean = rows.filter(isRow);
    const entry = { who: who(), at: Date.now(), rows: clean };
    await idb('readwrite', s => s.put(entry, KEY));
    return entry;
  }
  function refresh(onProgress) {
    if (!flight) flight = download(onProgress).finally(() => { flight = null; });
    return flight;
  }
  /* returns {rows, at, fromCache, stale} */
  async function rows(opts) {
    opts = opts || {};
    const cached = opts.force ? null : await idb('readonly', s => s.get(KEY));
    if (cached && cached.who === who() && Array.isArray(cached.rows)) {
      const old = Date.now() - cached.at >= TTL;
      if (old) refresh().then(e => { try { w.dispatchEvent(new CustomEvent('petro:visit-store-updated', { detail: e })); } catch (_) {} }).catch(err => console.warn('[VisitStore] background refresh', err));
      return { rows: cached.rows, at: cached.at, fromCache: true, stale: old };
    }
    try { const e = await refresh(opts.onProgress); return { rows: e.rows, at: e.at, fromCache: false, stale: false }; }
    catch (err) {
      const any = await idb('readonly', s => s.get(KEY));
      if (any && any.who === who()) return { rows: any.rows, at: any.at, fromCache: true, stale: true, error: err.message };
      throw err;
    }
  }
  function clear() { return idb('readwrite', s => s.delete(KEY)); }
  /* media links (selfie / order photo) are fetched once per sheet row and remembered */
  const MEDIA = 'petro_visit_media_v1';
  function mediaGet(row) { try { const m = JSON.parse(localStorage.getItem(MEDIA) || '{}'); return m[row] || null; } catch (_) { return null; } }
  function mediaSet(row, v) { try { const m = JSON.parse(localStorage.getItem(MEDIA) || '{}'); m[row] = Object.assign({ at: Date.now() }, v); const keys = Object.keys(m); if (keys.length > 3000) keys.sort((a, b) => m[a].at - m[b].at).slice(0, keys.length - 3000).forEach(k => delete m[k]); localStorage.setItem(MEDIA, JSON.stringify(m)); } catch (_) {} }
  w.PetroVisitStore = { rows, refresh, clear, TTL, mediaGet, mediaSet };
})(window);
