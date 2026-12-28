/* PETRO ERP — one look for every order status, on every page.
 * To change a colour or icon, change it here only. Loaded in <head> before page scripts. */
(function (w, d) {
  'use strict';
  const S = {
    pending:   { label: 'Pending',           icon: 'fa-clock',             glyph: '\\f017', c: '#955200', bg: '#fff0d3', line: '#f7d596', solid: '#d98200' },
    quotation: { label: 'Quotation Sent',    icon: 'fa-file-invoice',      glyph: '\\f570', c: '#6630bd', bg: '#f0e8ff', line: '#d9c6fb', solid: '#7a42d6' },
    payment:   { label: 'Payment Received',  icon: 'fa-indian-rupee-sign', glyph: '\\e1bc', c: '#08675f', bg: '#d9f4ef', line: '#a9ddd4', solid: '#0b8a80' },
    partial:   { label: 'Partial Delivered', icon: 'fa-truck-fast',        glyph: '\\f48b', c: '#1b56b8', bg: '#e2edff', line: '#b8d1fb', solid: '#2f6fe0' },
    delivered: { label: 'Delivered',         icon: 'fa-circle-check',      glyph: '\\f058', c: '#0d6f3c', bg: '#dbf6e6', line: '#a9e0c0', solid: '#15945a' },
    hold:      { label: 'Hold',              icon: 'fa-circle-pause',      glyph: '\\f28b', c: '#45556a', bg: '#e7ecf2', line: '#c8d2de', solid: '#64758b' },
    cancelled: { label: 'Cancelled',         icon: 'fa-circle-xmark',      glyph: '\\f057', c: '#b0202f', bg: '#ffe3e6', line: '#f8bcc3', solid: '#d63447' }
  };
  /** Any stored spelling → one of the keys above. No status saved = Pending. */
  function key(v) {
    const s = String(v ?? '').toLowerCase();
    return /partial/.test(s) ? 'partial' : /deliver|dispatch/.test(s) ? 'delivered' : /cancel|reject/.test(s) ? 'cancelled'
      : /hold/.test(s) ? 'hold' : /quot/.test(s) ? 'quotation' : /payment/.test(s) ? 'payment' : 'pending';
  }
  const cls = v => 'ps ps-' + key(v);
  const pill = v => '<span class="' + cls(v) + '">' + S[key(v)].label + '</span>';

  let css = '.ps.ps{display:inline-flex!important;align-items:center;gap:5px;width:auto;padding:4px 10px!important;border-radius:999px!important;border:1px solid var(--ps-l)!important;background:var(--ps-b)!important;color:var(--ps-c)!important;font-size:11.5px!important;font-weight:700!important;line-height:1.3!important;white-space:nowrap;text-transform:none!important}' +
    '.ps.ps:not(select)::before{font:900 .95em "Font Awesome 6 Free","Font Awesome 5 Free";content:var(--ps-g)}.ps.ps>i{display:none}' +
    'select.ps.ps{border-radius:10px!important;padding-right:26px!important}select.ps.ps option{background:#fff;color:#1b2b3d}' +
    /* summary cards */
    '.ps-card.ps-card{background:linear-gradient(135deg,var(--ps-b),#fff)!important;border-color:var(--ps-l)!important}' +
    '.ps-card.ps-card :is(.kpi-icon,.petro-kpi-icon,.stat-icon),.ps-card.ps-card .stat-top>i{background:var(--ps-s)!important;color:#fff!important}' +
    '.ps-card.ps-card :is(.kpi-icon,.petro-kpi-icon,.stat-icon) i{color:#fff!important}' +
    '.ps-card.ps-card :is(.kpi-number,.petro-kpi-copy strong,div>span[id$=Orders]){color:var(--ps-c)!important}.ps-card.ps-card .kpi-percentage{background:#fff!important;color:var(--ps-c)!important}' +
    '.ps-card.ps-card::before{background:var(--ps-s)!important}.ps-card.ps-card :is(.kpi-progress) span{background:var(--ps-s)!important}';
  for (const k in S) css += '.ps-' + k + '{--ps-c:' + S[k].c + ';--ps-b:' + S[k].bg + ';--ps-l:' + S[k].line + ';--ps-s:' + S[k].solid + ';--ps-g:"' + S[k].glyph + '"}';
  const st = d.createElement('style'); st.id = 'petroStatusStyle'; st.textContent = css;
  (d.head || d.documentElement).appendChild(st);
  // Page styles that load later must not win.
  d.addEventListener('DOMContentLoaded', () => d.head.appendChild(st));

  w.PetroStatus = { all: S, keys: Object.keys(S), key, cls, pill, label: v => S[key(v)].label, icon: v => S[key(v)].icon, color: v => S[key(v)].solid };
})(window, document);
