/* PETRO ERP — one reading of an order's salesman, state, type and date for every admin page.
 * Old orders can have the salesman in another field, written short ("Rup"), in other capitals, or not at all.
 * The name is then found from the order number prefix (RRB-26-… = Rup Ranjan Bora). */
(function (w) {
  'use strict';
  const str = v => String(v ?? '').replace(/\s+/g, ' ').trim(), low = v => str(v).toLowerCase();
  const NO_STATE = 'State not known', cityKey = v => low(v).replace(/[^a-z]/g, '');
  const party = o => o.party || o.partyDetails || {};
  let roster = [], member = null;

  /* ---------- salesman ---------- */
  function team() {
    if (member) return member;
    const map = w.PetroUsers?.prefixMap?.() || {}, names = new Map(), prefixes = new Map();
    Object.entries(map).forEach(([name, prefix]) => { names.set(low(name), str(name)); prefixes.set(str(prefix).toUpperCase(), str(name)); });
    roster.forEach(r => { const n = names.get(low(r.name)) || str(r.name); names.set(low(r.name), n); (r.aliases || []).forEach(a => { if (!names.has(low(a))) names.set(low(a), n); }); });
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
  /** Every salesman: names on orders (with count) first, then the rest of the team with no order yet. */
  function people(orders) {
    const found = new Map();
    orders.forEach(o => { const n = salesman(o); if (!n) return; const k = low(n), x = found.get(k) || { name: n, count: 0 }; x.count++; found.set(k, x); });
    team().names.forEach(n => { if (!found.has(low(n))) found.set(low(n), { name: n, count: 0 }); });
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }
  function fillSalesmen(select, orders, first) {
    if (!select) return;
    const list = people(orders), none = orders.filter(o => !salesman(o)).length, cur = low(select.value);
    const group = (label, rows) => { const g = document.createElement('optgroup'); g.label = label; g.append(...rows); return g; };
    const a = list.filter(x => x.count).map(x => new Option(`${x.name} (${x.count})`, x.name)), b = list.filter(x => !x.count).map(x => new Option(x.name, x.name));
    if (none) a.push(new Option(`Name missing (${none})`, '-'));
    select.replaceChildren(new Option(first, ''), ...(a.length ? [group('With orders', a)] : []), ...(b.length ? [group('No orders yet', b)] : []));
    const keep = [...select.options].find(x => low(x.value) === cur); select.value = keep ? keep.value : '';
  }
  /** Users & Team + visit team. Never blocks the page: without internet the saved team is used. */
  async function loadTeam(force) {
    await Promise.all([w.PetroUsers?.loadSalesmen?.(!!force).catch(() => {}), w.PetroTeamTargets?.load?.(!!force).then(r => { roster = r.records || []; }).catch(() => {})]);
    member = null;
  }

  /* ---------- type, state ---------- */
  const type = o => { const p = party(o); return /^prim/.test(low(p.type || p.partyType || o.partyType || o.type)) ? 'Primary' : 'Secondary'; };
  let cities = new Map();
  async function loadCities() {
    if (!cities.size) await fetch('/visits/data/city-state.json').then(r => r.json()).then(j => (j.cities || j).forEach(c => cities.set(cityKey(c.city), c.state))).catch(() => {});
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

  /* ---------- periods for the date chips (India date) ---------- */
  function period(p) {
    const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()), y = +t.slice(0, 4), m = +t.slice(5, 7);
    const iso = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10), shift = n => iso(y, m - 1, +t.slice(8) + n);
    return { today: [t, t], yesterday: [shift(-1), shift(-1)], week: [shift(-6), t], month: [t.slice(0, 8) + '01', t], last: [iso(y, m - 2, 1), iso(y, m - 1, 0)], all: ['', ''] }[p];
  }
  w.PetroOrderFields = { salesman, people, fillSalesmen, loadTeam, type, loadCities, stateOf, period, NO_STATE };
})(window);
