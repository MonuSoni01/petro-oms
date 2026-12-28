/* PETRO ERP — Admin Dashboard visit figures (Google Sheet via Apps Script dashboardPage).
   v5: all visits, cached 15 min in localStorage (shown instantly on reload, refreshed once in the
   background when older). No Firestore reads. Figures are visit-reported, not OMS order totals. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const TTL = 15 * 60 * 1000;
const KEY = () => 'petro_admin_visits_v1:' + (localStorage.getItem('adminEmail') || '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const IST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayKey = d => IST.format(d);
function dateKey(v) {
  const s = String(v ?? '').trim(); if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}[ T]/.test(s)) { const t = new Date(s); return isNaN(t) ? s.slice(0, 10) : dayKey(t); }
  const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/); if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  const t = new Date(s); return isNaN(t) ? '' : dayKey(t);
}
/* compact row: [date, owner, yes(0/1), amount] */
function compact(r) {
  if (Array.isArray(r)) { if (String(r[0]).toLowerCase() === 'date') return null; return [dateKey(r[0] || r[17]), String(r[11] || r[12] || '').trim(), /^(yes|y)$/i.test(String(r[13]).trim()) ? 1 : 0, Number(String(r[14] || '').replace(/[^\d.]/g, '')) || 0]; }
  const d = r && (r.data || r); if (!d) return null;
  const g = (...k) => { for (const x of k) if (d[x] != null && d[x] !== '') return d[x]; return ''; };
  return [dateKey(g('date', 'Date', 'visitDate', 'submittedAt')), String(g('leadOwner', 'Lead Owner', 'leadManager', 'Lead Manager')).trim(), /^(yes|y)$/i.test(String(g('orderReceived', 'Order Received')).trim()) ? 1 : 0, Number(String(g('orderAmount', 'Order Amount')).replace(/[^\d.]/g, '')) || 0];
}
async function page(n) {
  const u = new URL(PETRO_CONFIG.WEB_APP_URL); u.searchParams.set('action', 'dashboardPage'); u.searchParams.set('page', n); u.searchParams.set('pageSize', '300');
  const c = new AbortController(), t = setTimeout(() => c.abort(), 30000);
  try { const r = await fetch(u, { cache: 'no-store', credentials: 'omit', signal: c.signal }); if (!r.ok) throw Error('HTTP ' + r.status); const j = await r.json(); if (!Array.isArray(j.data)) throw Error(j.message || 'Visit API unavailable'); return j; }
  finally { clearTimeout(t); }
}
async function fetchAll() {
  const first = await page(1), pages = Math.min(1000, Math.max(1, Number(first.totalPages) || 1));
  const rows = first.data.map(compact).filter(x => x && x[0]);
  for (let i = 2; i <= pages; i += 3) { const b = await Promise.all(Array.from({ length: Math.min(3, pages - i + 1) }, (_, j) => page(i + j))); b.forEach(p => rows.push(...p.data.map(compact).filter(x => x && x[0]))); }
  try { localStorage.setItem(KEY(), JSON.stringify({ at: Date.now(), rows })); } catch (_) {}
  return rows;
}
function render(rows, note) {
  const t = dayKey(new Date());
  const days = Array.from({ length: 7 }, (_, i) => dayKey(new Date(Date.now() - (6 - i) * 864e5)));
  const since30 = dayKey(new Date(Date.now() - 29 * 864e5));
  const todayRows = rows.filter(r => r[0] === t), last30 = rows.filter(r => r[0] >= since30 && r[0] <= t);
  const yes30 = last30.filter(r => r[2]).length;
  $('erpVisitAll') && ($('erpVisitAll').textContent = rows.length.toLocaleString('en-IN'));
  $('erpVisitToday') && ($('erpVisitToday').textContent = todayRows.length.toLocaleString('en-IN'));
  $('erpVisitConv') && ($('erpVisitConv').textContent = last30.length ? Math.round(yes30 / last30.length * 100) + '% (' + yes30 + '/' + last30.length + ')' : '—');
  // trend bars
  const per = days.map(d => { const x = rows.filter(r => r[0] === d); return [d, x.length, x.filter(r => r[2]).length]; });
  const max = Math.max(1, ...per.map(p => p[1]));
  if ($('erpVisitTrend')) $('erpVisitTrend').innerHTML = `<div class="pv-legend"><span><i style="background:#0ea5e9"></i>Visits</span><span><i style="background:#16a34a"></i>Orders received</span></div><div class="pv-bars">${per.map(([d, v, y]) => `<div class="pv-day" title="${d}: ${v} visits, ${y} orders"><div class="pv-cols"><b style="height:${Math.round(v / max * 100)}%;background:linear-gradient(180deg,#38bdf8,#0284c7)"><em>${v || ''}</em></b><b style="height:${Math.round(y / max * 100)}%;background:linear-gradient(180deg,#4ade80,#15803d)"><em>${y || ''}</em></b></div><small>${d.slice(8)}/${d.slice(5, 7)}</small></div>`).join('')}</div>`;
  // top salespeople 30d
  const by = {}; last30.forEach(r => { const n = r[1] || '—'; by[n] = by[n] || [0, 0]; by[n][0]++; by[n][1] += r[2]; });
  const top = Object.entries(by).sort((a, b) => b[1][0] - a[1][0]).slice(0, 5), tmax = Math.max(1, ...top.map(x => x[1][0]));
  if ($('erpVisitTop')) $('erpVisitTop').innerHTML = top.length ? top.map(([n, [v, y]], i) => `<div class="pv-rank"><div class="pv-rank-row"><span>${i + 1}. ${esc(n)}</span><b>${v} visits · ${y} orders</b></div><div class="pv-track"><i style="width:${Math.round(v / tmax * 100)}%"></i></div></div>`).join('') : '<p class="pv-empty">No visits in the last 30 days.</p>';
  // today box
  const ty = todayRows.filter(r => r[2]), val = ty.reduce((n, r) => n + r[3], 0), people = new Set(todayRows.map(r => r[1]).filter(Boolean)).size;
  if ($('erpVisitTodayBox')) $('erpVisitTodayBox').innerHTML = `<div class="pv-today"><div><small>Visits today</small><b>${todayRows.length}</b></div><div><small>Salespeople active</small><b>${people}</b></div><div><small>Orders received</small><b>${ty.length}</b></div><div><small>Reported order value</small><b>${money(val)}</b></div></div><div class="pv-today-links"><a href="/visits/all-visit.html"><i class="fa-solid fa-list"></i> Visit Records</a><a href="/visits/dashboard.html"><i class="fa-solid fa-chart-pie"></i> Performance</a></div><p class="pv-note">${esc(note || 'Visit-reported figures (Google Sheet). Not added to OMS order totals.')}</p>`;
}
function style() {
  if ($('pvDashStyle')) return;
  const st = document.createElement('style'); st.id = 'pvDashStyle';
  st.textContent = 'body .petro-dashboard-charts.pv-charts{grid-template-columns:1.2fr 1fr .9fr!important;margin-top:2px}.pv-legend{display:flex;gap:14px;justify-content:flex-end;font-size:11px;color:#5d7083;margin-bottom:6px}.pv-legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}.pv-bars{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px;align-items:end;height:190px;border-bottom:1px solid #e3eaf0;padding-top:16px}.pv-day{display:flex;flex-direction:column;align-items:center;gap:5px;height:100%}.pv-cols{flex:1;display:flex;align-items:flex-end;gap:3px;width:100%;justify-content:center}.pv-cols b{position:relative;width:min(16px,40%);min-height:2px;border-radius:6px 6px 0 0;display:block}.pv-cols em{position:absolute;top:-15px;left:50%;transform:translateX(-50%);font-size:10px;font-style:normal;font-weight:700;color:#334a5e}.pv-day small{font-size:10px;color:#6b7f92}.pv-rank{margin-bottom:12px}.pv-rank-row{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;color:#203448;margin-bottom:5px}.pv-rank-row b{font-size:11.5px;color:#0a6d65;white-space:nowrap}.pv-track{height:8px;border-radius:9px;background:#edf3f6;overflow:hidden}.pv-track i{display:block;height:100%;border-radius:9px;background:linear-gradient(90deg,#0e8f83,#22c5b0)}.pv-today{display:grid;grid-template-columns:1fr 1fr;gap:9px}.pv-today>div{background:#f5f9fb;border:1px solid #e6eef2;border-radius:12px;padding:10px 12px}.pv-today small{display:block;font-size:11px;color:#64788c}.pv-today b{font-size:19px;color:#0f2236}.pv-today-links{display:flex;gap:8px;margin-top:11px;flex-wrap:wrap}.pv-today-links a{font-size:12px;font-weight:700;color:#0a6d65;background:#e9f7f4;border:1px solid #cfe9e4;border-radius:10px;padding:7px 11px;text-decoration:none}.pv-note{font-size:10.5px;color:#7a8c9c;margin:9px 0 0}.pv-empty{font-size:12px;color:#7a8c9c}@media(max-width:1100px){body .petro-dashboard-charts.pv-charts{grid-template-columns:1fr 1fr!important}}@media(max-width:760px){body .petro-dashboard-charts.pv-charts{grid-template-columns:1fr!important}}';
  document.head.appendChild(st);
}
let busy = false;
async function load() {
  if (!window.PetroSession?.admin() || !$('erpVisitAll') || busy) return;
  busy = true; style();
  try {
    if (window.PetroVisitStore) {
      const r = await PetroVisitStore.rows();
      render(r.rows.map(compact).filter(x => x && x[0]), r.error ? 'Showing saved visit data — live sheet not reachable right now.' : '');
    } else render(await fetchAll());
  } catch (e) {
    console.warn('[Visits]', e);
    ['erpVisitAll', 'erpVisitToday', 'erpVisitConv'].forEach(id => $(id) && ($(id).textContent = '—'));
    ['erpVisitTrend', 'erpVisitTop', 'erpVisitTodayBox'].forEach(id => $(id) && ($(id).innerHTML = '<p class="pv-empty">Visit sheet not reachable right now. Open Visit Records to retry.</p>'));
  } finally { busy = false; }
}
window.addEventListener('petro:visit-store-updated', e => { if (e.detail?.rows) render(e.detail.rows.map(compact).filter(x => x && x[0])); });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
