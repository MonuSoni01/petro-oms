/* =====================================================================
   PETRO ERP — one admin shell (sidebar + top bar + profile menu)
   Loaded by /js/petro-unified-nav.js on every admin page.
   ===================================================================== */
(function () {
  'use strict';
  if (window.__petroAdminShell) return;
  window.__petroAdminShell = true;

  const ls = k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const role = () => { let r = ls('adminRole').toLowerCase().replace(/[\s-]+/g, '_'); return r === 'superadmin' ? 'super_admin' : r; };
  const canTeam = () => ['admin', 'super_admin', 'manager'].includes(role());

  const NAV = [
    ['Overview', [['/admin-dashboard.html', 'fa-gauge-high', 'Dashboard']]],
    ['Orders & Sales', [
      ['/orders/orders.html', 'fa-box', 'Orders'],
      ['/users/users.html', 'fa-users', 'Customers & Parties'],
      ['/dashboard/sales.html', 'fa-chart-column', 'Product Sales'],
    ]],
    ['Field Visits', [
      ['/visits/all-visit.html', 'fa-location-dot', 'Visit Records'],
      ['/visits/dashboard.html', 'fa-chart-pie', 'Visit Performance'],
    ]],
    ['Administration', [
      ['/team.html', 'fa-user-gear', 'Users & Team', canTeam],
      ['/activity.html', 'fa-clock-rotate-left', 'Activity Logs'],
    ]],
  ];

  function initials(n) { return String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase(); }
  function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
  function today() { return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()); }

  function sidebar() {
    const here = location.pathname;
    const groups = NAV.map(([label, items]) => {
      const links = items.filter(i => !i[3] || i[3]()).map(([href, icon, text]) =>
        `<a class="pa-link${href === here ? ' on' : ''}" href="${href}" title="${esc(text)}"${href === here ? ' aria-current="page"' : ''}><i class="fa-solid ${icon}"></i><span>${esc(text)}</span></a>`).join('');
      return links ? `<div class="pa-group"><div class="pa-group-label">${esc(label)}</div>${links}</div>` : '';
    }).join('');
    const el = document.createElement('aside');
    el.className = 'pa-side';
    el.setAttribute('aria-label', 'Admin navigation');
    el.innerHTML = `<a class="pa-brand" href="/admin-dashboard.html" aria-label="PETRO Admin Panel home"><img src="/images/petro-circle-logo.webp" alt="PETRO"><small>Admin Panel</small></a>
      <nav class="pa-nav">${groups}</nav>`;
    return el;
  }

  /* Greeting on the Dashboard only. Other pages show their own title here, not again below. */
  const TITLES = {
    '/orders/orders.html': ['Orders', 'Track, filter and manage all customer orders'],
    '/users/users.html': ['Customers & Parties', 'Customers by mobile number, with their full order history'],
    '/dashboard/sales.html': ['Product Sales', 'Which product sold how much, by whom, when, and how much is delivered'],
    '/visits/all-visit.html': ['Visit Records', 'Every field visit, with its selfie and order file'],
    '/visits/dashboard.html': ['Visit Performance', 'Targets, conversion and salesperson performance'],
    '/team.html': ['Users & Team', 'Sales accounts, visit team, daily targets and admin access'],
    '/activity.html': ['Activity Logs', 'Who did what: every order, status, bill and login'],
    '/admin-profile.html': ['My Profile', 'Your account details'],
  };
  const PAGE_HEADS = '.petro-orders-title,.sr-head,.customers-heading,.topbar,.dashboard-head';
  function headline(first) {
    const t = TITLES[location.pathname];
    return t ? `<h1>${esc(t[0])}</h1><small>${esc(t[1])}</small>` : `<b>${greeting()}, ${esc(first)}</b><small>${today()}</small>`;
  }
  function liftPageHead(top) {
    if (!TITLES[location.pathname]) return;
    const head = document.querySelector(PAGE_HEADS);
    if (!head) return;
    const box = head.querySelector('.tb-actions,.head-actions') || head;
    const actions = [...box.children].filter(x => x.matches('button,a') && !x.matches('.solid'));
    if (!actions.length || head.matches('.dashboard-head')) { head.classList.add('pa-lifted'); return; }
    const holder = document.createElement('div'); holder.className = 'pa-page-actions'; holder.append(...actions);
    actions.forEach(a => { if (!a.title) a.title = a.textContent.trim(); });
    top.querySelector('.pa-top-right').prepend(holder); head.classList.add('pa-lifted');
  }

  function topbar() {
    const name = ls('adminName') || ls('loggedAdmin') || 'Admin', email = ls('adminEmail'), r = role().replace(/_/g, ' ');
    const el = document.createElement('header');
    el.className = 'pa-top';
    el.innerHTML = `<div class="pa-top-left">
        <button type="button" class="pa-burger" aria-label="Show or hide menu" title="Show / hide menu" aria-expanded="true"><i class="fa-solid fa-bars"></i></button>
        <div class="pa-hello">${headline(name.split(' ')[0])}</div>
      </div>
      <div class="pa-top-right">
        <div class="pa-profile">
          <button type="button" class="pa-profile-btn" aria-haspopup="menu" aria-expanded="false">
            <span class="pa-av">${esc(initials(name))}</span>
            <span class="pa-who"><b>${esc(name)}</b><small>${esc(r)}</small></span>
            <i class="fa-solid fa-chevron-down"></i>
          </button>
          <div class="pa-menu" role="menu" hidden>
            <div class="pa-menu-head"><span class="pa-av">${esc(initials(name))}</span><div><b>${esc(name)}</b><small>${esc(email)}</small><span class="pa-role">${esc(r)}</span></div></div>
            <a role="menuitem" href="/admin-profile.html"><i class="fa-solid fa-user"></i> My Profile</a>
            ${canTeam() ? '<a role="menuitem" href="/team.html"><i class="fa-solid fa-user-gear"></i> Users &amp; Team</a>' : ''}
            <a role="menuitem" href="/activity.html"><i class="fa-solid fa-clock-rotate-left"></i> Activity Logs</a>
            <button type="button" role="menuitem" class="pa-logout"><i class="fa-solid fa-right-from-bracket"></i> Log out</button>
          </div>
        </div>
      </div>`;
    const btn = el.querySelector('.pa-profile-btn'), menu = el.querySelector('.pa-menu');
    const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', e => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', e => { if (!e.target.closest('.pa-profile')) close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { close(); document.body.classList.remove('pa-open'); } });
    el.querySelector('.pa-logout').addEventListener('click', async () => {
      if (!confirm('Log out of PETRO ERP?')) return;
      if (window.PetroSession?.logout) return window.PetroSession.logout();
      localStorage.clear(); location.replace('/index.html');
    });
    const burger = el.querySelector('.pa-burger');
    burger.addEventListener('click', () => {
      if (innerWidth <= 992) { const o = document.body.classList.toggle('pa-open'); burger.setAttribute('aria-expanded', String(o)); return; }
      const mini = document.body.classList.toggle('pa-mini');
      try { localStorage.setItem('petro_admin_sidebar_mini', mini ? '1' : '0'); } catch (_) {}
      burger.setAttribute('aria-expanded', String(!mini));
      setTimeout(() => window.dispatchEvent(new Event('resize')), 230); // let charts resize
    });
    return el;
  }

  function mount() {
    if (document.querySelector('.pa-side')) return;
    const b = document.body;
    b.classList.add('pa-shell');
    const flat = document.createElement('link'); flat.rel = 'stylesheet'; flat.href = '/css/petro-admin-flat.css?v=20261230.2'; document.body.appendChild(flat);
    try { if (localStorage.getItem('petro_admin_sidebar_mini') === '1') b.classList.add('pa-mini'); } catch (_) {}
    if (location.pathname.startsWith('/visits/')) b.classList.add('pa-visits');
    const scrim = document.createElement('div');
    scrim.className = 'pa-scrim';
    scrim.addEventListener('click', () => b.classList.remove('pa-open'));
    const top = topbar(); liftPageHead(top);
    b.insertBefore(top, b.firstChild);
    b.insertBefore(sidebar(), b.firstChild);
    b.appendChild(scrim);
    window.addEventListener('resize', () => { if (innerWidth > 992) b.classList.remove('pa-open'); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
