/* PETRO ERP — one reading of an order's salesman, state, type and date for every admin page.
 * Old orders can have the salesman in another field, written short ("Rup"), in other capitals, or not at all.
 * The name is then found from the order number prefix (RRB-26-… = Rup Ranjan Bora). */
(function (w) {
  'use strict';
  const str = v => String(v ?? '').replace(/\s+/g, ' ').trim(), low = v => str(v).toLowerCase();
  const NO_STATE = 'State not known', cityKey = v => low(v).replace(/[^a-z]/g, '');
  const party = o => o.party || o.partyDetails || {};
  let roster = [], member = null, ownerOnly = new Set();

  /* ---------- salesman ---------- */
  function team() {
    if (member) return member;
    const map = w.PetroUsers?.prefixMap?.() || {}, names = new Map(), prefixes = new Map();
    ownerOnly = new Set();
    Object.entries(map).forEach(([name, prefix]) => { names.set(low(name), str(name)); prefixes.set(str(prefix).toUpperCase(), str(name)); });
    roster.forEach(r => { if (!r.manager && !names.has(low(r.name))) { ownerOnly.add(low(r.name)); (r.aliases || []).forEach(a => ownerOnly.add(low(a))); } const n = names.get(low(r.name)) || str(r.name); names.set(low(r.name), n); (r.aliases || []).forEach(a => { if (!names.has(low(a))) names.set(low(a), n); }); });
    return member = { names, prefixes };
  }
  w.PetroUsers?.onChange?.(() => { member = null; });
  function salesman(o) {
    const { names, prefixes } = team(), p = party(o);
    const raw = str([o.salesman, o.salesmanName, p.salesman, o.salesPerson, o.salesperson, o.createdByName].find(v => str(v) && str(v) !== '-'));
    if (names.has(low(raw))) return names.get(low(raw));
    const mine = prefixes.get(str(o.orderNo || p.orderNo).split('-')[0].toUpperCase());
    if (mine && (!raw || low(mine).startsWith(low(raw) + ' '))) return mine;
    return raw;
  }
  /** Every salesman once, A to Z: the team, lead managers and anyone who has an order. Lead-owner-only people do not take orders. */
  function people(orders) {
    const map = new Map(), add = n => { if (n) map.set(low(n), map.get(low(n)) || str(n)); };
    team().names.forEach((n, k) => { if (!ownerOnly.has(k)) add(n); });
    orders.forEach(o => add(salesman(o)));
    return [...map.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }
  function fillSalesmen(select, orders, first) {
    if (!select) return;
    const cur = low(select.value);
    select.replaceChildren(new Option(first, ''), ...people(orders).map(n => new Option(n, n)));
    if (orders.some(o => !salesman(o))) select.append(new Option('No name on order', '-'));
    const keep = [...select.options].find(x => low(x.value) === cur); select.value = keep ? keep.value : '';
  }
  /** Users & Team + visit team. Never blocks the page: without internet the saved team is used. */
  async function loadTeam(force) {
    await Promise.all([w.PetroUsers?.loadSalesmen?.(!!force).catch(() => {}), w.PetroTeamTargets?.load?.(!!force).then(r => { roster = r.records || []; }).catch(() => {})]);
    await w.PetroUsers?.loadDistributorFile?.();
    member = null;
  }

  /* ---------- type, state ---------- */
  const type = o => { const p = party(o); return /^prim/.test(low(p.type || p.partyType || o.partyType || o.type)) ? 'Primary' : 'Secondary'; };
  let cities = new Map();
  async function loadCities() {
    if (!cities.size) await fetch('/visits/data/city-state.json').then(r => r.json()).then(j => (j.cities || j).forEach(c => cities.set(cityKey(c.city), c.state))).catch(() => {});
    if (cities.size < 500) await fetch('/data/india-cities.json?v=20261230.3').then(r => r.json()).then(j => j.cities.forEach(([n, s]) => { if (!cities.has(cityKey(n))) cities.set(cityKey(n), j.states[s]); })).catch(() => {});
    return cities;
  }
  function stateOf(o, map = cities) {
    const p = party(o), own = str(p.state || o.state || o.partyState);
    if (own) return [...new Set(map.values())].find(s => cityKey(s) === cityKey(own)) || own;
    const city = str(p.city || o.city || o.partyCity || p.address || o.address), k = cityKey(city);
    if (!k) return NO_STATE;
    if (map.has(k)) return map.get(k);
    for (const part of city.split(/[,/()-]+/).reverse()) if (map.has(cityKey(part))) return map.get(cityKey(part));
    for (const s of new Set(map.values())) if (k.includes(cityKey(s))) return s; // state typed in the city box
    return NO_STATE;
  }

  /* ---------- distributor ---------- */
  const distKey = v => low(v).replace(/[^a-z0-9]/g, '');
  const mapped = () => new Map((w.PetroUsers?.allDistributors?.() || []).map(n => [distKey(n), n]));
  /** Primary orders have no distributor. The transport box (truck, transport name) counts only when it holds a mapped distributor. */
  function distributor(o, list = mapped()) {
    if (type(o) === 'Primary') return '-';
    const p = party(o), own = [p.distributor, p.partyDistributor, o.distributor, o.partyDistributor, o.distributorName].map(str).find(v => v && v !== '-');
    if (own) return list.get(distKey(own)) || own;
    return list.get(distKey(p.transport || o.transport)) || '-';
  }

  /* ---------- all orders: "Without Image" (orders) + "With Image" (products) ---------- */
  const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  /** A "With Image" order in the same shape as every other order: rate with GST, amount after category discount. */
  function fromImage(id, d) {
    const p = d.partyDetails || {}, raw = Array.isArray(d.items) && d.items.length ? d.items : d.cartItems || [], gst = 1 + num(d.gstPercent ?? 18) / 100;
    const cat = v => { const k = low(v).replace(/[^a-z]/g, ''); return /^(ss|stainless)/.test(k) ? 'stainlesssteel' : /^bath/.test(k) ? 'bathroom' : 'hardware'; };
    const off = Object.fromEntries(['hardware', 'bathroom', 'stainlesssteel'].map(k => [k, d.categoryDiscountPercents ? parseFloat(d.categoryDiscountPercents[k]) || 0 : 0]));
    const lines = raw.map(i => ({ i, c: cat(i.category), qty: num(i.quantity ?? i.qty) })), base = x => num(x.i.price ?? x.i.rate) * x.qty * (1 - off[x.c] / 100);
    const net = Math.max(0, num(d.grandTotal) - num(d.freight) + num(d.specialDiscount)), sum = lines.reduce((n, x) => n + base(x), 0), k = sum > 0 && net > 0 ? net / sum : gst;
    const items = lines.map(x => ({ ...x.i, qty: x.qty, rate: +(num(x.i.price ?? x.i.rate) * k).toFixed(2), amount: +(base(x) * k).toFixed(2) }));
    return { ...d, id, source: 'products', orderNo: str(d.orderNo || p.orderNo), orderDate: d.orderDate || p.orderDate || '', salesman: str(d.salesman || p.salesman), savedAt: d.savedAt || d.createdAt || null, items, cartItems: undefined, categoryDiscounts: off,
      party: { ...p, ...(d.party || {}), name: str(d.partyName || d.party?.name || p.partyName || p.name), type: str(d.partyType || d.party?.type || p.partyType || p.type), mobile: str(d.party?.mobile || p.mobile || p.partyMobile), city: str(d.party?.city || p.city || p.partyCity), address: str(d.party?.address || p.address || p.partyAddress), gst: str(d.party?.gst || p.gst || p.partyGST) } };
  }
  /** Empty records (no number, party or product) are not orders. Every page counts the same way. */
  const isOrder = o => !!(str(o.orderNo) || str(party(o).name || party(o).partyName || o.partyName) || (o.items || []).length);
  async function loadOrders(db, options) {
    const [plain, image] = await Promise.all([w.PetroReads.allOrders(db, options),
      w.PetroReads.get(db.collection('products').where('partyDetails.orderNo', '>=', ''), 'admin:orders:image', options).catch(e => { console.warn('With Image orders not loaded', e); return { docs: [] }; })]);
    return [...plain.docs.map(d => ({ ...d.data(), id: d.id, source: 'orders' })), ...image.docs.map(d => fromImage(d.id, d.data()))].filter(isOrder);
  }

  /* ---------- periods for the date chips (India date) ---------- */
  function period(p) {
    const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), y = +t.slice(0, 4), m = +t.slice(5, 7);
    const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10), shift = n => iso(y, m - 1, +t.slice(8) + n);
    return { today: [t, t], yesterday: [shift(-1), shift(-1)], week: [shift(-6), t], month: [t.slice(0, 8) + '01', t], last: [iso(y, m - 2, 1), iso(y, m - 1, 0)], all: ['', ''] }[p];
  }
  w.PetroOrderFields = { loadOrders, fromImage, isOrder, distributor, distKey, salesman, people, fillSalesmen, loadTeam, type, loadCities, stateOf, period, NO_STATE };
})(window);
