/* PETRO ERP — Product Sales report.
 * Source: the shared `orders` snapshot (PetroReads), so opening this page adds no extra read.
 * One "line" = one product in one order. Every tab is the same set of filtered lines, grouped differently,
 * so the totals always agree. Sale value = item amount after category discount, before freight/special
 * discount, and never includes cancelled orders (those are shown in their own column). */
(function (w) {
  'use strict';
  const $ = id => document.getElementById(id), S = w.PetroStatus;
  const str = v => String(v ?? '').trim(), low = v => str(v).toLowerCase(), num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  const esc = v => str(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rs = v => '₹' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const cnt = v => num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const NO_STATE = 'State not known';

  /* ---------- pure data ---------- */
  const amount = i => { const d = i?.amount ?? i?.total ?? i?.totalAmount ?? i?.lineTotal; return d != null && d !== '' && Number.isFinite(Number(d)) ? Number(d) : num(i?.rate ?? i?.price) * num(i?.qty ?? i?.quantity); };
  const cat = v => { const k = low(v).replace(/[\s_-]+/g, ''); return /^(ss|stainless)/.test(k) ? 'stainlesssteel' : /^bath/.test(k) ? 'bathroom' : /^hardware/.test(k) ? 'hardware' : k; };
  const CAT = { hardware: 'Hardware', bathroom: 'Bathroom', stainlesssteel: 'Stainless Steel' };
  const cityKey = v => low(v).replace(/[^a-z]/g, '');
  const day = o => w.PetroTeamTargets.dateKey(o.orderDate ?? o.date ?? o.createdAt ?? o.savedAt);
  const dmy = k => k ? k.split('-').reverse().join('-') : 'No date';

  function stateOf(o, cities) {
    const p = o.party || o.partyDetails || {}, own = str(p.state || o.state || o.partyState);
    if (own) return own;
    const city = str(p.city || o.city || o.partyCity || p.address || o.address), k = cityKey(city);
    if (!k) return NO_STATE;
    if (cities.has(k)) return cities.get(k);
    for (const part of city.split(/[,/()-]+/).reverse()) if (cities.has(cityKey(part))) return cities.get(cityKey(part));
    for (const s of new Set(cities.values())) if (k.includes(cityKey(s))) return s; // state typed in the city box
    return NO_STATE;
  }
  function toLines(orders, master, cities) {
    const lines = [], seen = new Set();
    for (const o of orders) {
      if (seen.has(o.id)) continue; seen.add(o.id);
      const p = o.party || o.partyDetails || {};
      const base = { id: o.id, no: str(o.orderNo) || o.id, date: day(o), salesman: str(o.salesman) || 'Not set', party: str(p.name || p.partyName || o.partyName || o.customerName) || 'Unknown party',
        mobile: str(p.mobile || o.mobile), city: str(p.city || o.city), state: stateOf(o, cities), type: low(p.type || o.partyType || o.type) === 'primary' ? 'Primary' : 'Secondary', status: S.key(o.status) };
      for (const i of Array.isArray(o.items) ? o.items : []) {
        const code = str(i.code ?? i.productCode ?? i.itemCode).toUpperCase(), m = master[code];
        if (!code && !str(i.name)) continue;
        lines.push({ ...base, code: code || '—', name: str(m?.name || i.name || i.itemName || i.productName) || 'Unnamed item', cat: cat(m?.category || i.category), unit: str(i.unit) || '—', qty: num(i.qty ?? i.quantity), value: amount(i) });
      }
    }
    return lines;
  }
  const terms = v => low(v).split(',').map(x => x.trim()).filter(Boolean);
  function matches(l, f, skip) {
    const q = skip === 'product' ? [] : f.product;
    return (!f.from || l.date && l.date >= f.from) && (!f.to || l.date && l.date <= f.to) && (!f.salesman || low(l.salesman) === low(f.salesman)) &&
      (!f.status || l.status === f.status) && (!f.state || l.state === f.state) && (skip === 'cat' || !f.cat || l.cat === f.cat) && (!f.type || l.type === f.type) &&
      (!f.party || low(l.party + ' ' + l.mobile + ' ' + l.city).includes(f.party)) && (!f.order || low(l.no).includes(f.order)) &&
      (!q.length || q.some(t => f.exact ? low(l.code) === t : low(l.code).includes(t) || low(l.name).includes(t)));
  }
  const DIM = {
    product: { tab: 'Product-wise', one: 'Product', key: l => l.code + '|' + l.name, label: l => l.name, small: l => l.code + (CAT[l.cat] ? ' · ' + CAT[l.cat] : ''), sub: 'salesman', note: 'Open a product to see who sold it.' },
    salesman: { tab: 'Salesperson-wise', one: 'Salesperson', key: l => low(l.salesman), label: l => l.salesman, sub: 'product', note: 'Open a salesperson to see their products.' },
    date: { tab: 'Date-wise', one: 'Date', key: l => l.date, label: l => dmy(l.date), sort: l => l.date, sub: 'salesman', note: 'Open a date to see who booked orders that day.' },
    status: { tab: 'Status-wise', one: 'Order status', key: l => l.status, label: l => S.all[l.status].label, sub: 'salesman', note: 'How much is pending, delivered, on hold or cancelled.' },
    state: { tab: 'State-wise', one: 'State', key: l => l.state, label: l => l.state, sub: 'product', note: 'State is found from the order\'s city.' },
    party: { tab: 'Party-wise', one: 'Party', key: l => l.mobile || low(l.party), label: l => l.party, small: l => [l.mobile, l.city].filter(Boolean).join(' · '), sub: 'product', note: 'Open a party to see what it bought.' }
  };
  function group(lines, dim) {
    const d = DIM[dim], m = new Map();
    for (const l of lines) {
      const k = d.key(l);
      let g = m.get(k);
      if (!g) m.set(k, g = { key: k, label: d.label(l), small: d.small?.(l) || '', order: d.sort?.(l) || '', status: l.status, lines: [], orders: new Set(), units: new Map(), qty: 0, sale: 0, delivered: 0, open: 0, cancelled: 0 });
      g.lines.push(l); g.orders.add(l.id);
      if (l.status === 'cancelled') { g.cancelled += l.value; continue; }
      g.units.set(l.unit, (g.units.get(l.unit) || 0) + l.qty); g.qty += l.qty; g.sale += l.value;
      if (l.status === 'delivered') g.delivered += l.value; else g.open += l.value;
    }
    return [...m.values()];
  }
  /** Targets: active team, plus switched-off people who still booked orders in the period. */
  function targets(orders, team, from, to, person) {
    const days = w.PetroTeamTargets.workingDays(from, to), acc = new Map(team.map(t => [t.prefix, { orders: 0, value: 0 }])), seen = new Set();
    for (const o of orders) {
      const k = day(o); if (seen.has(o.id) || S.key(o.status) === 'cancelled' || !k || k < from || k > to) continue;
      const px = str(o.orderNo).split('-')[0].toUpperCase(), t = team.find(x => x.prefix === px) || team.find(x => low(x.name) === low(o.salesman));
      if (!t) continue; seen.add(o.id);
      const a = acc.get(t.prefix); a.orders++; a.value += (Array.isArray(o.items) ? o.items : []).reduce((n, i) => n + amount(i), 0);
    }
    const rows = team.filter(t => (!person || t.prefix === person) && (t.status === 'active' || acc.get(t.prefix).orders)).map(t => {
      const a = acc.get(t.prefix), on = t.status === 'active';
      return { name: t.name, on, ...a, saleTarget: on ? num(t.dailySalesTarget) * days : 0, orderTarget: on ? num(t.dailyOrderTarget) * days : 0 };
    });
    return { days, rows };
  }
  w.PetroSalesReport = { toLines, matches, group, targets, amount, stateOf };
  if (!$('report')) return;

  /* ---------- page ---------- */
  let orders = [], lines = [], shown = [], cities = new Map(), team = [], tab = 'product', sort = { by: 'sale', dir: -1 }, page = 1, SIZE = 20, ready = false;
  const opened = new Set();
  const COLS = [['orders', 'Orders', g => g.orders.size, cnt], ['qty', 'Quantity', g => g.qty, null], ['sale', 'Sale value', g => g.sale, rs], ['delivered', 'Delivered', g => g.delivered, rs], ['open', 'Not delivered', g => g.open, rs], ['cancelled', 'Cancelled', g => g.cancelled, rs]];
  const units = g => [...g.units].sort((a, b) => b[1] - a[1]).map(([u, q]) => cnt(q) + ' ' + esc(u)).join(', ') || '—';

  function filters() {
    return { from: $('dateFrom').value, to: $('dateTo').value, salesman: $('salesmanFilter').value, status: $('statusFilter').value, state: $('stateFilter').value, cat: $('categoryFilter').value, type: $('partyTypeFilter').value,
      product: terms($('productFilter').value), exact: $('exactMatchBtn').checked, party: low($('partyNameFilter').value), order: low($('orderFilter').value) };
  }
  function fill(id, values, first) {
    const el = $(id), cur = el.value; el.replaceChildren(new Option(first, ''), ...values.map(v => Array.isArray(v) ? new Option(v[1], v[0]) : new Option(v, v)));
    if ([...el.options].some(o => o.value === cur)) el.value = cur;
  }
  function period(p) {
    const t = w.PetroTeamTargets.today(), shift = n => new Date(Date.parse(t + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), y = +t.slice(0, 4), m = +t.slice(5, 7);
    const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
    return { today: [t, t], yesterday: [shift(-1), shift(-1)], week: [shift(-6), t], month: [t.slice(0, 8) + '01', t], last: [iso(y, m - 2, 1), iso(y, m - 1, 0)], all: ['', ''] }[p];
  }
  function markPeriod() { const now = [$('dateFrom').value, $('dateTo').value].join(); document.querySelectorAll('#periodChips button').forEach(b => b.setAttribute('aria-pressed', String(period(b.dataset.p).join() === now))); }

  function apply(keepPage) {
    if (!ready) return;
    markPeriod(); if (!keepPage) { page = 1; opened.clear(); }
    const f = filters();
    if (f.from && f.to && f.from > f.to) { hint('"From date" is after "To date". <button type="button" data-fix="swap">Swap them</button>'); shown = []; }
    else {
      shown = lines.filter(l => matches(l, f));
      let msg = '';
      if (!shown.length && f.product.length && f.cat) {
        const other = lines.find(l => matches(l, f, 'cat')) || Object.entries(w.itemMaster || {}).filter(([c, i]) => f.product.some(t => low(c) === t || low(i.name).includes(t))).map(([c, i]) => ({ code: c, cat: cat(i.category) }))[0];
        if (other && other.cat !== f.cat) msg = 'Product ' + esc(other.code) + ' is in ' + esc(CAT[other.cat] || 'another category') + ', not ' + esc(CAT[f.cat]) + '. <button type="button" data-fix="cat">Show all categories</button>';
      }
      hint(msg);
    }
    kpis(); report(); trend(f);
  }
  function hint(html) { $('hint').innerHTML = html; $('hint').hidden = !html; }

  function kpis() {
    const by = {}; for (const k of S.keys) by[k] = { ids: new Set(), v: 0 };
    const ids = new Set(); let sale = 0;
    for (const l of shown) { by[l.status].ids.add(l.id); by[l.status].v += l.value; if (l.status !== 'cancelled') { ids.add(l.id); sale += l.value; } }
    const rest = ['quotation', 'payment', 'partial', 'hold'], o = rest.reduce((n, k) => n + by[k].ids.size, 0), ov = rest.reduce((n, k) => n + by[k].v, 0);
    const card = k => `<div class="sr-kpi ps-card ps-${k}"><small><i class="fa-solid ${S.all[k].icon}"></i>${S.all[k].label}</small><b>${rs(by[k].v)}</b><span>${cnt(by[k].ids.size)} orders</span></div>`;
    $('kpis').innerHTML = `<div class="sr-kpi"><small>Total sale value</small><b>${rs(sale)}</b><span>${cnt(ids.size)} orders · ${cnt(new Set(shown.map(l => l.code)).size)} products · cancelled not counted</span></div>` + card('delivered') + card('pending') +
      `<div class="sr-kpi"><small>Other open orders</small><b>${rs(ov)}</b><span>${cnt(o)} orders · quotation, payment, partial, hold</span></div>` + card('cancelled');
  }
  function sorted(gs) {
    if (sort.by === 'label') return gs.sort((a, b) => sort.dir * (a.order || a.label).localeCompare(b.order || b.label));
    const c = COLS.find(x => x[0] === sort.by)[2]; return gs.sort((a, b) => sort.dir * (c(a) - c(b)) || a.label.localeCompare(b.label));
  }
  const cells = g => COLS.map(c => `<td class="n">${c[0] === 'qty' ? units(g) : c[3](c[2](g))}</td>`).join('');
  function subTable(g, dim) {
    const gs = group(g.lines, dim).sort((a, b) => b.sale - a.sale || b.cancelled - a.cancelled);
    return `<table><thead><tr><th>${DIM[dim].one}</th>${COLS.map(c => `<th class="n">${c[1]}</th>`).join('')}</tr></thead><tbody>${gs.slice(0, 100).map(x => `<tr><td>${esc(x.label)}${x.small ? `<small>${esc(x.small)}</small>` : ''}</td>${cells(x)}</tr>`).join('')}</tbody></table>${gs.length > 100 ? `<p class="sr-note">Top 100 of ${gs.length} shown. Export CSV has all.</p>` : ''}`;
  }
  const orderLines = () => shown.slice().sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  function report() {
    $('tabs').innerHTML = [...Object.keys(DIM), 'orders'].map(k => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${k === 'orders' ? 'Order details' : DIM[k].tab}</button>`).join('');
    const d = DIM[tab]; $('repTitle').textContent = d ? d.tab + ' sale' : 'Order details'; $('repNote').textContent = d ? d.note : 'Every product line of every matching order.';
    if (!shown.length) { $('report').innerHTML = '<div class="sr-empty">No sales match these filters. Change the dates or press Clear.</div>'; return; }
    let head, body, foot = '', total;
    if (d) {
      const gs = sorted(group(shown, tab)), max = Math.max(1, ...gs.map(g => g.sale)); total = gs.length; const pg = clamp(total);
      const th = (k, t, n) => `<th${n ? ' class="n"' : ''}${sort.by === k ? ` aria-sort="${sort.dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${t}${sort.by === k ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`;
      head = th('label', d.one) + COLS.map(c => th(c[0], c[1], 1)).join('');
      body = gs.slice(pg, pg + SIZE).map(g => { const on = opened.has(g.key); return `<tr><td><button type="button" class="sr-open" data-open="${esc(g.key)}" aria-expanded="${on}"><i class="fa-solid fa-chevron-right"></i><span>${tab === 'status' ? S.pill(g.status) : esc(g.label)}${g.small ? `<small>${esc(g.small)}</small>` : ''}<span class="sr-share"><i style="width:${g.sale / max * 100}%"></i></span></span></button></td>${cells(g)}</tr>${on ? `<tr class="sr-sub"><td colspan="7">${subTable(g, d.sub)}</td></tr>` : ''}`; }).join('');
      foot = `<tfoot><tr><td>Total (${cnt(total)})</td>${cells(gs.reduce(sum, blank()))}</tr></tfoot>`;
    } else {
      const ls = orderLines(); total = ls.length; const pg = clamp(total);
      head = ['Date', 'Order no.', 'Salesperson', 'Party', 'State', 'Product'].map(t => `<th>${t}</th>`).join('') + '<th class="n">Quantity</th><th class="n">Value</th><th>Status</th>';
      body = ls.slice(pg, pg + SIZE).map(l => `<tr><td style="white-space:nowrap">${dmy(l.date)}</td><td style="white-space:nowrap"><a href="/orders/orders.html?order=${encodeURIComponent(l.id)}">${esc(l.no)}</a><small>${l.type}</small></td><td>${esc(l.salesman)}</td><td>${esc(l.party)}<small>${esc(l.city)}</small></td><td>${esc(l.state)}</td><td>${esc(l.name)}<small>${esc(l.code)}</small></td><td class="n">${cnt(l.qty)} ${esc(l.unit)}</td><td class="n">${rs(l.value)}</td><td>${S.pill(l.status)}</td></tr>`).join('');
    }
    const pages = Math.ceil(total / SIZE), from = (page - 1) * SIZE;
    $('report').innerHTML = `<div class="sr-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table></div><div class="sr-pager"><span>Showing ${cnt(from + 1)}–${cnt(Math.min(total, from + SIZE))} of ${cnt(total)}</span><span style="display:flex;gap:8px;align-items:center"><button type="button" class="sr-btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button>Page ${page} of ${pages}<button type="button" class="sr-btn" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next</button></span></div>`;
  }
  function clamp(total) { page = Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / SIZE))); return (page - 1) * SIZE; }
  const blank = () => ({ orders: new Set(), units: new Map(), qty: 0, sale: 0, delivered: 0, open: 0, cancelled: 0 });
  function sum(a, g) { g.orders.forEach(x => a.orders.add(x)); g.units.forEach((q, u) => a.units.set(u, (a.units.get(u) || 0) + q)); ['qty', 'sale', 'delivered', 'open', 'cancelled'].forEach(k => a[k] += g[k]); return a; }

  function trend(f) {
    const live = shown.filter(l => l.status !== 'cancelled' && l.date), dates = live.map(l => l.date).sort();
    if (!dates.length) { $('trend').innerHTML = ''; $('trendNote').textContent = 'Nothing to show for these filters.'; return; }
    const a = f.from || dates[0], b = f.to || dates[dates.length - 1], daily = (Date.parse(b) - Date.parse(a)) / 864e5 <= 62, keys = [], v = {};
    if (daily) for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) keys.push(new Date(t).toISOString().slice(0, 10));
    else for (let y = +a.slice(0, 4), m = +a.slice(5, 7); y * 12 + m <= +b.slice(0, 4) * 12 + +b.slice(5, 7); m === 12 ? (y++, m = 1) : m++) keys.push(y + '-' + String(m).padStart(2, '0'));
    live.forEach(l => { const k = daily ? l.date : l.date.slice(0, 7); v[k] = (v[k] || 0) + l.value; });
    const max = Math.max(...keys.map(k => v[k] || 0)), best = keys.reduce((x, k) => (v[k] || 0) > (v[x] || 0) ? k : x, keys[0]), name = k => daily ? dmy(k) : new Date(k + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    $('trendNote').textContent = `Per ${daily ? 'day' : 'month'}. Highest: ${rs(v[best])} on ${name(best)}.`;
    $('trend').innerHTML = `<div class="sr-bars">${keys.map(k => `<div tabindex="0" role="img" aria-label="${name(k)}: ${rs(v[k])}" data-tip="${name(k)}: ${rs(v[k])}"><i style="height:${max > 0 ? Math.max(0, (v[k] || 0) / max * 88) : 0}%"></i></div>`).join('')}</div><div class="sr-x"><span>${name(keys[0])}</span>${keys.length > 4 ? `<span>${name(keys[Math.floor(keys.length / 2)])}</span>` : ''}${keys.length > 1 ? `<span>${name(keys[keys.length - 1])}</span>` : ''}</div>`;
  }

  /* ---------- targets ---------- */
  function drawTargets() {
    const from = $('targetSalesFrom').value, to = $('targetSalesTo').value;
    if (!from || !to || from > to) { $('targetSalesStatus').textContent = '"From date" must be before "To date".'; $('targetSalesBody').innerHTML = ''; return; }
    const { days, rows } = targets(orders, team, from, to, $('targetSalesPerson').value), pct = (a, t) => t ? (a / t * 100).toFixed(1) + '%' : '—';
    const none = rows.length && rows.every(r => !r.saleTarget && !r.orderTarget);
    $('targetSalesStatus').innerHTML = `${days} working days · ${rows.filter(r => r.on).length} active salespeople` + (none ? ' · No targets set yet. Set them in <a href="/team.html?tab=sales">Users &amp; Team</a>.' : '');
    $('targetSalesBody').innerHTML = rows.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)).map(r => `<tr><td><b>${esc(r.name)}</b>${r.on ? '' : '<span class="sr-off">Disabled</span>'}</td><td class="n">${rs(r.value)}</td><td class="n">${r.saleTarget ? rs(r.saleTarget) : '—'}</td><td class="n">${pct(r.value, r.saleTarget)}</td><td class="n">${r.saleTarget ? rs(Math.max(0, r.saleTarget - r.value)) : '—'}</td><td class="n">${cnt(r.orders)}</td><td class="n">${r.orderTarget ? cnt(r.orderTarget) : '—'}</td><td class="n">${pct(r.orders, r.orderTarget)}</td></tr>`).join('') || '<tr><td colspan="8" class="sr-empty">No salespeople found.</td></tr>';
  }

  /* ---------- export (current tab, all rows) ---------- */
  function table() {
    const plain = g => [...g.units].map(([u, q]) => q + ' ' + u).join(', ');
    if (tab === 'orders') return { head: ['Date', 'Order No', 'Status', 'Type', 'Salesperson', 'Party', 'Mobile', 'City', 'State', 'Code', 'Product', 'Unit', 'Qty', 'Value'], rows: orderLines().map(l => [dmy(l.date), l.no, S.all[l.status].label, l.type, l.salesman, l.party, l.mobile, l.city, l.state, l.code, l.name, l.unit, l.qty, l.value.toFixed(2)]) };
    const d = DIM[tab], code = tab === 'product';
    return { head: [...(code ? ['Code'] : []), d.one, 'Orders', 'Quantity', 'Sale value', 'Delivered', 'Not delivered', 'Cancelled'], rows: sorted(group(shown, tab)).map(g => [...(code ? [g.lines[0].code] : []), g.label, g.orders.size, plain(g), ...['sale', 'delivered', 'open', 'cancelled'].map(k => g[k].toFixed(2))]) };
  }
  const about = () => { const f = filters(), p = [f.from || f.to ? `${f.from ? dmy(f.from) : 'Start'} to ${f.to ? dmy(f.to) : 'today'}` : 'All time', f.salesman, f.status && S.all[f.status].label, f.state, CAT[f.cat], f.type, $('productFilter').value, $('partyNameFilter').value, $('orderFilter').value]; return p.filter(Boolean).join(' | '); };
  const fname = ext => `PETRO-${tab === 'orders' ? 'order-details' : DIM[tab].tab.toLowerCase()}-${w.PetroTeamTargets.today()}.${ext}`;
  function csv() {
    const t = table(), q = v => { v = String(v); if (/^[=+@]|^-(?![\d.]+$)/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\uFEFF' + [t.head, ...t.rows].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = fname('csv'); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function pdf() {
    if (!w.jspdf) return alert('PDF tool did not load. Check internet and try again.');
    const t = table(), doc = new w.jspdf.jsPDF({ orientation: 'landscape' });
    doc.setFontSize(15); doc.text('PETRO - ' + (tab === 'orders' ? 'Order details' : DIM[tab].tab + ' sale'), 14, 14); doc.setFontSize(9); doc.text(about(), 14, 20);
    const first = t.head.indexOf(tab === 'orders' ? 'Qty' : 'Orders'), styles = {}; t.head.forEach((_, i) => { if (i >= first) styles[i] = { halign: 'right' }; });
    const live = shown.filter(l => l.status !== 'cancelled'), add = (list) => list.reduce((n, l) => n + l.value, 0).toFixed(2), orderCount = new Set(shown.map(l => l.id ?? l.no)).size;
    const done = shown.filter(l => l.status === 'delivered'), foot = t.head.map(() => ''); foot[0] = 'Total';
    if (tab === 'orders') foot[t.head.length - 1] = add(live);
    else [orderCount, '', add(live), add(done), (add(live) - add(done)).toFixed(2), add(shown.filter(l => l.status === 'cancelled'))].forEach((v, i) => { foot[first + i] = String(v); });
    doc.autoTable({ head: [t.head], body: t.rows, foot: [foot], showFoot: 'lastPage', startY: 25, styles: { fontSize: tab === 'orders' ? 6.5 : 8.5, cellPadding: 1.8 }, headStyles: { fillColor: [11, 122, 117] }, footStyles: { fillColor: [232, 244, 242], textColor: [15, 35, 56] }, didParseCell: d => { if (d.section !== 'body' && d.column.index >= first) d.cell.styles.halign = 'right'; }, columnStyles: styles, margin: { left: 14, right: 14 } });
    doc.save(fname('pdf'));
  }

  /* ---------- events ---------- */
  const menu = open => { $('moreMenu').hidden = !open; $('moreBtn').setAttribute('aria-expanded', String(open)); };
  let timer; const later = () => { clearTimeout(timer); timer = setTimeout(apply, 220); };
  ['dateFrom', 'dateTo', 'salesmanFilter', 'statusFilter', 'stateFilter', 'categoryFilter', 'partyTypeFilter', 'exactMatchBtn'].forEach(id => $(id).addEventListener('change', () => apply()));
  ['productFilter', 'partyNameFilter', 'orderFilter'].forEach(id => $(id).addEventListener('input', later));
  $('periodChips').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (!b) return; [$('dateFrom').value, $('dateTo').value] = period(b.dataset.p); apply(); });
  $('clearFiltersBtn').addEventListener('click', () => { document.querySelectorAll('.sr-grid input,.sr-grid select').forEach(x => x.type === 'checkbox' ? x.checked = false : x.value = ''); apply(); });
  $('hint').addEventListener('click', e => { const b = e.target.closest('[data-fix]'); if (!b) return; if (b.dataset.fix === 'cat') $('categoryFilter').value = ''; else { const a = $('dateFrom').value; $('dateFrom').value = $('dateTo').value; $('dateTo').value = a; } apply(); });
  $('moreBtn').addEventListener('click', () => menu($('moreMenu').hidden));
  document.addEventListener('click', e => { if (!e.target.closest('.sr-actions')) menu(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('moreMenu').hidden) { menu(false); $('moreBtn').focus(); } });
  const need = fn => () => { menu(false); if (!shown.length) return alert('No records to export for these filters.'); fn(); };
  $('downloadCsvBtn').addEventListener('click', need(csv)); $('downloadPdfBtn').addEventListener('click', need(pdf));
  $('reloadBtn').addEventListener('click', () => { menu(false); load(true); });
  $('tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; page = 1; opened.clear(); sort = tab === 'date' ? { by: 'label', dir: -1 } : { by: 'sale', dir: -1 }; report(); });
  $('report').addEventListener('click', e => {
    const s = e.target.closest('[data-sort]'), p = e.target.closest('[data-page]'), o = e.target.closest('[data-open]');
    if (s) { sort = { by: s.dataset.sort, dir: sort.by === s.dataset.sort ? -sort.dir : s.dataset.sort === 'label' && tab !== 'date' ? 1 : -1 }; page = 1; report(); }
    else if (p) { page = +p.dataset.page; report(); $('tabs').scrollIntoView({ block: 'nearest' }); }
    else if (o) { const k = o.dataset.open; opened.has(k) ? opened.delete(k) : opened.add(k); report(); $('report').querySelector(`[data-open="${CSS.escape(k)}"]`)?.focus(); }
  });
  ['targetSalesFrom', 'targetSalesTo', 'targetSalesPerson'].forEach(id => $(id).addEventListener('change', drawTargets));

  async function load(force) {
    ready = false; $('report').innerHTML = '<div class="petro-load-row"><span class="petro-spin"></span> Loading orders…</div>';
    try {
      const [snap] = await Promise.all([w.PetroReads.allOrders(w.firebase.firestore(), { force: !!force }),
        cities.size ? 0 : fetch('/visits/data/city-state.json').then(r => r.json()).then(j => (j.cities || j).forEach(c => cities.set(cityKey(c.city), c.state))).catch(() => {}),
        w.PetroUsers.loadSalesmen(!!force).catch(() => {})]);
      orders = snap.docs.map(d => ({ ...d.data(), id: d.id })); team = w.PetroUsers.salesmen(); lines = toLines(orders, w.itemMaster || {}, cities); ready = true;
      const uniq = f => [...new Map(lines.map(f).filter(Boolean).map(v => [low(v), v])).values()].sort((a, b) => a.localeCompare(b));
      fill('salesmanFilter', uniq(l => l.salesman), 'All salespeople'); fill('stateFilter', uniq(l => l.state), 'All states'); fill('statusFilter', S.keys.map(k => [k, S.all[k].label]), 'All statuses');
      fill('targetSalesPerson', team.map(t => [t.prefix, t.name + (t.status === 'active' ? '' : ' (disabled)')]), 'Whole team');
      $('productList').innerHTML = Object.entries(w.itemMaster || {}).map(([c, i]) => `<option value="${esc(c)}">${esc(i.name)}</option>`).join('');
      apply(); drawTargets();
    } catch (e) {
      console.error(e); $('report').innerHTML = '<div class="sr-empty">Orders could not be loaded. Check internet, then use ⋮ → Refresh data.</div>'; $('targetSalesStatus').textContent = 'Orders could not be loaded.';
    }
  }
  [$('targetSalesFrom').value, $('targetSalesTo').value] = period('month');
  load();
})(window);
