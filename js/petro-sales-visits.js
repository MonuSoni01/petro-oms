/* Shared visit history for the sales workspace. Existing Apps Script API, no Firestore reads.
 *
 * v4 (2026-12-05) — fewer reloads:
 *  - Server visit history is cached in localStorage for 15 min (survives page reloads / app restarts).
 *  - Expired cache is shown instantly and refreshed once in the background (no blank screen, no repeat calls).
 *  - Local device changes (submit, retry, sync) bump a separate key and only re-merge local rows — they never
 *    trigger a full Google Sheet download any more. Only explicit Refresh / logout clears the server cache.
 *  - A customer directory (every customer in the visit sheet + your own orders) is built from the same download,
 *    used by the visit form for mobile / company search and auto-fill. No extra API or Firestore calls.
 */
(function (w) {
'use strict';
const TTL = 20 * 60 * 1000;
const CACHE = 'petro_sales_visit_history_v3';
const DIR = 'petro_customer_directory_v1';
const CUSTOMER_CACHE = 'petro_visit_customer_index_v4';
const REV = 'petro_sales_visit_revision';          // explicit invalidation only
const LOCAL_REV = 'petro_sales_visit_local_rev';   // device queue / history changes
const LEGACY_SESSION_KEYS = ['petro_sales_visit_history_v2', 'petro_visit_customer_index_v3'];

const str = v => String(v ?? '').trim(),
  norm = v => str(v).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''),
  phone = v => { const x = str(v).replace(/\D/g, ''); return x.length === 10 ? x : x.length === 12 && x.startsWith('91') ? x.slice(2) : x.length === 11 && x.startsWith('0') ? x.slice(1) : ''; };
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (_) {} }
};
function dateKey(v) { const s = str(v), m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T| )/); if (m && !/T\d{2}:\d{2}.*Z$/.test(s)) return m[0].slice(0, 10); const d = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:$|\s)/); if (d) return d[3] + '-' + d[2].padStart(2, '0') + '-' + d[1].padStart(2, '0'); const t = new Date(s); return Number.isFinite(t.getTime()) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t) : ''; }
function today() { const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()); return ['year', 'month', 'day'].map(k => p.find(x => x.type === k).value).join('-'); }
const pick = (o, ...keys) => keys.map(k => o?.[k]).find(v => v != null && str(v) !== '') ?? '';
function normalize(raw, local = false) {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw)) { if (norm(raw[2]) === 'companyname' || norm(raw[0]) === 'date') return null; raw = { date: raw[0], companyName: raw[2], mobile: raw[3], city: raw[4], state: raw[5], latitude: raw[6], longitude: raw[7], customerSalesType: raw[9], customerDetails: raw[10], leadOwner: raw[11], leadManager: raw[12], orderReceived: raw[13], orderAmount: raw[14], remark: raw[16], submittedAt: raw[17], sheetRowNo: raw[18] }; }
  const d = raw.data && typeof raw.data === 'object' ? raw.data : raw;
  const created = str(pick(raw, 'createdAt', 'clientCreatedAt', 'submittedAt', 'Submitted At', 'timestamp', 'Timestamp') || pick(d, 'submittedAt', 'Submitted At', 'createdAt'));
  const date = dateKey(pick(d, 'date', 'Date', 'visitDate', 'Visit Date') || raw.visitDate || created);
  const company = str(pick(d, 'companyName', 'Company Name', 'company', 'Company', 'customerName'));
  if (!date || !company) return null;
  const owner = str(pick(d, 'leadOwner', 'Lead Owner') || raw.leadOwner);
  const manager = str(pick(d, 'leadManager', 'Lead Manager', 'salesman', 'Salesman') || raw.leadManager);
  const id = str(pick(raw, 'clientSubmissionId', 'submissionId', 'id') || pick(d, 'clientSubmissionId', 'submissionId', 'id'));
  const sheet = str(pick(raw, 'sheetRowNo', 'sheetRow', 'Sheet Row Number'));
  return { id: id || (sheet ? 'sheet:' + sheet : ''), date, created, company, phone: str(pick(d, 'mobile', 'Mobile', 'mobileNumber', 'Mobile Number', 'phone')), city: str(pick(d, 'city', 'City')), state: str(pick(d, 'state', 'State')), owner, manager, type: str(pick(d, 'customerSalesType', 'Customer Sales Type', 'Sales Type', 'type')), customerType: str(pick(d, 'customerDetails', 'Customer Details', 'Customer')), outcome: /^(yes|y|true)$/i.test(str(pick(d, 'orderReceived', 'Order Received', 'order', 'Order'))) ? 'YES' : 'NO', amount: Number(str(pick(d, 'orderAmount', 'Order Amount')).replace(/[^0-9.\-]/g, '')) || 0, remark: str(pick(d, 'remark', 'Remark', 'remarks', 'Remarks')), lat: str(pick(d, 'latitude', 'Latitude')), lng: str(pick(d, 'longitude', 'Longitude')), sync: local ? str(raw.syncStatus || 'pending') : 'synced' };
}
function mine(v, name) { return !!norm(name) && (norm(v.owner) === norm(name) || norm(v.manager) === norm(name)); }
function identity() { if (!w.PetroSession?.sales() || w.PetroSession?.admin()) return ''; return norm(w.PetroSession.name()) + '|' + localStorage.getItem('salesmanPrefix') + '|' + localStorage.getItem('loginTime'); }
function clearAll() { [CACHE, DIR, CUSTOMER_CACHE].forEach(ls.del); try { LEGACY_SESSION_KEYS.forEach(k => sessionStorage.removeItem(k)); } catch (_) {} }
/* Explicit only: header Refresh, logout. */
function invalidate() { clearAll(); try { localStorage.setItem(REV, Date.now() + '-' + Math.random()); } catch (_) {} }
/* Device-only change (new submit, retry, sync status). Cheap: no network. */
function touchLocal() { try { localStorage.setItem(LOCAL_REV, Date.now() + '-' + Math.random()); } catch (_) {} }
function readLocal() { return new Promise(resolve => { try { const r = indexedDB.open('petro_sales_eod_db'); r.onupgradeneeded = () => { r.transaction.abort(); }; r.onerror = r.onblocked = () => resolve([]); r.onsuccess = async () => { const db = r.result; try { const all = await Promise.all(['submission_history', 'submission_queue'].map(k => new Promise(done => { if (!db.objectStoreNames.contains(k)) return done([]); const q = db.transaction(k, 'readonly').objectStore(k).getAll(); q.onsuccess = () => done(q.result || []); q.onerror = () => done([]); }))); resolve(all.flat()); } catch (_) { resolve([]); } finally { db.close(); } }; } catch (_) { resolve([]); } }); }
const fingerprint = v => [v.date, norm(v.company), phone(v.phone), norm(v.owner), norm(v.manager), norm(v.remark), v.outcome, v.amount].join('|');
function merge(server, local) { const out = [], ids = new Set(), seen = new Map(); for (const v of server) { if (v.id && ids.has(v.id)) continue; out.push(v); if (v.id) ids.add(v.id); const k = fingerprint(v); seen.set(k, (seen.get(k) || 0) + 1); } const localIds = new Set(); for (const v of local) { if (v.id && localIds.has(v.id)) continue; if (v.id) localIds.add(v.id); if (v.id && ids.has(v.id)) continue; const k = fingerprint(v); if (seen.get(k) > 0) { seen.set(k, seen.get(k) - 1); continue; } out.push(v); } return out.sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created)); }
async function request(page) { const u = new URL(PETRO_CONFIG.WEB_APP_URL); u.searchParams.set('action', 'dashboardPage'); u.searchParams.set('page', page); u.searchParams.set('pageSize', '300'); const c = new AbortController(), t = setTimeout(() => c.abort(), 30000); try { const r = await fetch(u, { cache: 'no-store', credentials: 'omit', signal: c.signal }); if (!r.ok) throw Error('HTTP ' + r.status); const j = await r.json(); if (j.status === 'error' || j.success === false || !Array.isArray(j.data)) throw Error(j.message || 'Visit history API unavailable'); return j; } finally { clearTimeout(t); } }

/* Compact directory row: [phone, name, city, state, type, lastDate, visits] */
function buildDirectory(all) {
  const map = new Map();
  for (const v of all) {
    const p = phone(v.phone); if (!p) continue;
    const c = map.get(p);
    if (!c) { map.set(p, [p, v.company, v.city, v.state, v.type, v.date, 1]); continue; }
    c[6]++;
    if (v.date > c[5]) { c[1] = v.company || c[1]; c[2] = v.city || c[2]; c[3] = v.state || c[3]; c[4] = v.type || c[4]; c[5] = v.date; }
    else { c[2] = c[2] || v.city; c[3] = c[3] || v.state; c[4] = c[4] || v.type; }
  }
  return [...map.values()];
}

let flight = null, bgFlight = null;
async function fetchServer(who, name) {
  const first = await request(1), pages = Math.max(1, Number(first.totalPages) || 1);
  if (!Number.isSafeInteger(pages) || pages > 1000) throw Error('Invalid visit page count');
  const all = first.data.map(x => normalize(x)).filter(Boolean);
  for (let i = 2; i <= pages; i += 3) { const batch = await Promise.all(Array.from({ length: Math.min(3, pages - i + 1) }, (_, j) => request(i + j))); for (const p of batch) all.push(...p.data.map(x => normalize(x)).filter(Boolean)); }
  const rows = all.filter(x => mine(x, name));
  if (identity() === who) {
    const rev = localStorage.getItem(REV) || '', at = Date.now();
    if (!ls.set(CACHE, { who, rev, at, rows })) ls.del(CACHE);
    if (!ls.set(DIR, { who, rev, at, rows: buildDirectory(all) })) ls.del(DIR);
  }
  return rows;
}
function readCache(who) { const c = ls.get(CACHE); return c && c.who === who && c.rev === (localStorage.getItem(REV) || '') ? c : null; }
function backgroundRefresh(who, name) {
  if (bgFlight) return bgFlight;
  bgFlight = fetchServer(who, name).then(() => { try { w.dispatchEvent(new CustomEvent('petro:visits-updated')); } catch (_) {} }).catch(e => console.warn('[Visits] background refresh', e)).finally(() => { bgFlight = null; });
  return bgFlight;
}
async function load(force = false) {
  const who = identity(); if (!who) throw Error('Sales session required');
  if (flight) return flight;
  const name = w.PetroSession.name();
  flight = (async () => {
    const cached = force ? null : readCache(who);
    let server = cached?.rows || [], complete = !!cached, stale = false, error = '';
    if (!cached) {
      try { server = await fetchServer(who, name); complete = true; }
      catch (e) { stale = true; error = e.message || 'Visit history unavailable'; const old = ls.get(CACHE); if (old?.who === who) { server = old.rows || []; complete = true; } }
    } else if (Date.now() - cached.at >= TTL) {
      backgroundRefresh(who, name); // show saved data now, update quietly once
    }
    const local = (await readLocal()).map(x => normalize(x, true)).filter(x => x && mine(x, name));
    if (identity() !== who) throw Error('Session changed');
    return { rows: merge(server.filter(x => mine(x, name)), local), complete, stale, error };
  })();
  try { return await flight; } finally { flight = null; }
}

/* Merge orders and visits by normalized mobile. Missing mobiles only match an unambiguous name/city. */
function customers(orders, visits, tick) {
  const groups = [], byPhone = new Map();
  const records = [...orders.map(o => ({ kind: 'order', item: o, name: o.customer, phone: o.phone, city: o.city })), ...visits.map(v => ({ kind: 'visit', item: v, name: v.company, phone: v.phone, city: v.city }))].filter(r => norm(r.name) && r.name !== '-');
  function add(r, c) { if (!c) { c = { name: r.name, phone: r.phone, city: r.city, orders: [], visits: [], count: 0, value: 0, last: 0 }; groups.push(c); } if (!c.city && r.city) c.city = r.city; if (!c.phone && r.phone) c.phone = r.phone; if (r.kind === 'order') { c.orders.push(r.item); c.count++; c.value += r.item.amount || 0; c.last = Math.max(c.last, tick(r.item.date)); } else { c.visits.push(r.item); c.last = Math.max(c.last, Date.parse(r.item.date) || 0); } return c; }
  for (const r of records.filter(r => phone(r.phone))) { const p = phone(r.phone); const c = add(r, byPhone.get(p)); byPhone.set(p, c); }
  for (const r of records.filter(r => !phone(r.phone))) { const matches = groups.filter(c => norm(c.name) === norm(r.name) && (!norm(c.city) || !norm(r.city) || norm(c.city) === norm(r.city))); add(r, matches.length === 1 ? matches[0] : null); }
  return groups;
}
/* Own orders + visits (from the home page) for the form directory. */
function storeCustomerIndex(orders, visits, complete) {
  const who = identity(); if (!who) return;
  const rows = customers(orders, visits, x => Date.parse(x) || 0).map(c => {
    const v = c.visits[0], o = c.orders[0], p = o?.party || o?.partyDetails || {};
    return { name: c.name, phone: phone(c.phone), city: c.city, state: v?.state || o?.partyState || p.state || o?.state || '', type: v?.type || o?.type || '', owner: v?.owner || '', manager: v?.manager || '', visits: c.visits.length, orders: c.orders.length };
  }).filter(c => c.phone);
  ls.set(CUSTOMER_CACHE, { who, at: Date.now(), complete: !!complete, rows });
}
function customerIndex() { const c = ls.get(CUSTOMER_CACHE); return c && c.who === identity() ? c : null; }

/* Combined directory: every visit-sheet customer + your own order customers. */
function directory() {
  const who = identity(); if (!who) return [];
  const map = new Map();
  const d = ls.get(DIR);
  if (d?.who === who) for (const r of d.rows || []) map.set(r[0], { phone: r[0], name: r[1], city: r[2], state: r[3], type: r[4], date: r[5], visits: r[6] || 0, orders: 0 });
  const own = customerIndex();
  for (const c of own?.rows || []) {
    const x = map.get(c.phone);
    if (!x) map.set(c.phone, { phone: c.phone, name: c.name, city: c.city, state: c.state, type: c.type, date: '', visits: c.visits || 0, orders: c.orders || 0 });
    else { x.orders = c.orders || 0; x.city = x.city || c.city; x.state = x.state || c.state; x.type = x.type || c.type; x.name = x.name || c.name; }
  }
  return [...map.values()];
}
async function ensureDirectory() {
  const who = identity(); if (!who) return [];
  const d = ls.get(DIR);
  if (!d || d.who !== who) { try { await load(); } catch (_) {} }
  return directory();
}
/* q: digits (any part of the mobile) or a name. Best matches first. */
function searchCustomers(q, limit = 8) {
  const s = str(q); if (!s) return [];
  const digits = s.replace(/\D/g, ''), text = norm(s), list = directory(), out = [];
  for (const c of list) {
    let score = -1;
    if (digits.length >= 3 && digits.length === s.replace(/\s/g, '').length) {
      const i = c.phone.indexOf(digits); if (i === 0) score = 3; else if (i > 0) score = 2;
    } else if (text.length >= 2) {
      const n = norm(c.name), i = n.indexOf(text); if (i === 0) score = 3; else if (i > 0) score = 2; else if (norm(c.city).startsWith(text)) score = 1;
    }
    if (score >= 0) out.push([score, c]);
  }
  return out.sort((a, b) => b[0] - a[0] || (b[1].orders + b[1].visits) - (a[1].orders + a[1].visits)).slice(0, limit).map(x => x[1]);
}
async function lookupCustomer(mobile) {
  const p = phone(mobile); if (!p || !identity()) return { customer: null, complete: false };
  let found = directory().find(x => x.phone === p);
  if (!found) { await ensureDirectory(); found = directory().find(x => x.phone === p); }
  return { customer: found || null, complete: !!ls.get(DIR) };
}

// Drop the old per-tab caches once.
try { LEGACY_SESSION_KEYS.forEach(k => sessionStorage.removeItem(k)); } catch (_) {}

w.PetroSalesVisits = { load, invalidate, touchLocal, normalize, mine, today, dateKey, customers, merge, phone, storeCustomerIndex, customerIndex, lookupCustomer, searchCustomers, ensureDirectory, directory, LOCAL_REV, REV };
})(window);
