/* PETRO ERP — city box with suggestions (all India). Type two letters; the list shows city and state.
 * A city that is not in the list can still be typed. The state found is kept in input.dataset.state. */
(function (w) {
  'use strict';
  const key = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  let list = [], byKey = new Map(), flight = null;
  function load() {
    if (!flight) flight = fetch('/data/india-cities.json?v=20261230.3').then(r => { if (!r.ok) throw Error('HTTP ' + r.status); return r.json(); }).then(j => {
      list = j.cities.map(([city, s]) => ({ city, state: j.states[s], k: key(city) }));
      byKey = new Map(); list.forEach(c => byKey.set(c.k, [...(byKey.get(c.k) || []), c]));
    }).catch(e => { flight = null; console.warn('City list not loaded', e); });
    return flight;
  }
  /** State of a typed city; '' when it is unknown or the same name exists in more than one state. */
  const stateOf = v => { const m = byKey.get(key(v)); return m && m.length === 1 ? m[0].state : ''; };
  function search(v) {
    const k = key(v); if (k.length < 2) return [];
    const a = [], b = [];
    for (const c of list) { if (c.k.startsWith(k)) a.push(c); else if (k.length > 2 && c.k.includes(k)) b.push(c); }
    return [...a.sort((x, y) => (y.k === k) - (x.k === k)), ...b].slice(0, 30);
  }
  function style() {
    if (document.getElementById('petroCityCss')) return;
    const s = document.createElement('style'); s.id = 'petroCityCss';
    s.textContent = '.pc-list{position:absolute;z-index:60;margin:4px 0 0;padding:4px;list-style:none;background:#fff;border:1px solid #cfdfe1;border-radius:10px;box-shadow:0 10px 28px #0b2a3a26;max-height:248px;overflow-y:auto;min-width:210px;text-align:left}.pc-list[hidden]{display:none!important}.pc-list li{display:block;padding:9px 11px;border-radius:7px;font:600 14px/1.3 Poppins,Arial,sans-serif;color:#10263a;cursor:pointer}.pc-list li small{display:block;font-size:12px;font-weight:500;color:#5c6f80}.pc-list li[aria-selected=true],.pc-list li:hover{background:#e8f5f3}';
    document.head.appendChild(s);
  }
  function attach(input, onPick) {
    if (!input || input.dataset.petroCity) return; input.dataset.petroCity = '1'; style(); load();
    const box = document.createElement('ul'), host = input.parentElement; let rows = [], at = -1;
    box.className = 'pc-list'; box.id = input.id + 'List'; box.hidden = true; box.setAttribute('role', 'listbox');
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.appendChild(box); input.removeAttribute('list');
    Object.entries({ autocomplete: 'off', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': box.id }).forEach(([a, v]) => input.setAttribute(a, v));
    const close = () => { box.hidden = true; at = -1; input.setAttribute('aria-expanded', 'false'); };
    const mark = () => [...box.children].forEach((li, i) => { li.setAttribute('aria-selected', String(i === at)); if (i === at) li.scrollIntoView({ block: 'nearest' }); });
    function open() {
      rows = search(input.value); at = -1; if (!rows.length || document.activeElement !== input) return close();
      box.replaceChildren(...rows.map(c => { const li = document.createElement('li'), s = document.createElement('small'); li.setAttribute('role', 'option'); s.textContent = c.state; li.append(c.city, s); return li; }));
      box.style.left = input.offsetLeft + 'px'; box.style.top = input.offsetTop + input.offsetHeight + 'px'; box.style.width = input.offsetWidth + 'px'; box.scrollTop = 0;
      // Right-hand boxes: keep the list inside the screen.
      box.hidden = false; const over = box.getBoundingClientRect().right - (document.documentElement.clientWidth - 8); if (over > 0) box.style.left = input.offsetLeft - over + 'px';
      input.setAttribute('aria-expanded', 'true');
    }
    function pick(i) {
      const c = rows[i]; if (!c) return; input.value = c.city; close();
      ['input', 'change'].forEach(t => input.dispatchEvent(new Event(t, { bubbles: true })));
      input.dataset.state = c.state; close(); onPick && onPick(c);
    }
    input.addEventListener('input', () => { input.dataset.state = stateOf(input.value); load().then(open); });
    input.addEventListener('focus', () => { if (input.value) load().then(open); });
    input.addEventListener('blur', () => setTimeout(close, 150));
    input.addEventListener('keydown', e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(Math.max(0, at)); }
      else if (e.key === 'Escape') close();
    });
    box.addEventListener('pointerdown', e => e.preventDefault());
    box.addEventListener('click', e => { const li = e.target.closest('li'); if (li) pick([...box.children].indexOf(li)); });
  }
  w.PetroCity = { attach, load, stateOf, search };
})(window);
