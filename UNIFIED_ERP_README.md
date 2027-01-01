# PETRO ERP — Unified OMS + Visit / EOD
Release: 2026-12-05

## Entry points
- `/index.html`: existing OMS home and sign-in entry; use existing OMS admin or salesperson accounts.
- `/admin-dashboard.html`: the common admin workspace. Visit Records and Visit Performance are linked in its sidebar, with a Visit/EOD summary card.
- `/visits/index.html`: visit and end-of-day form; salesperson is prefilled from the OMS session.
- `/visits/today.html`: visit summary; salesperson UI is filtered to the signed-in person's visits.
- `/visits/all-visit.html` and `/visits/dashboard.html`: admin/manager visit screens, with unified admin navigation.
- Legacy `/visits/login.html` and `/visits/admin.html` redirect to OMS; they do not maintain an independent visit login.

## Firestore read changes
- Shared identity-scoped IndexedDB query snapshots (3-minute TTL) and concurrent duplicate-query coalescing.
- Admin dashboard, orders, customer reporting and product sales reuse the same full order snapshot, rather than each repeatedly reading the complete orders collection.
- Salesperson home and sales dashboard share their existing salesperson-prefix queries. Live order query listeners replaced by cached one-shot reads. Existing query limits and order sources are preserved.
- Customer lookup for sales uses salesperson-scoped results. Team metadata has a 5-minute cache; login checks refresh the team data.
- Successful order creation, cart/order edit, deletion and sales status/delivery changes invalidate the shared order cache. The Refresh data button forces a new fetch; existing team and subscription checks remain.
- Cold open, expired cache, explicit refresh and some manual reports still read documents from Firestore. Other users' changes can be stale until a page reload/navigation after the TTL or an explicit refresh. Live billing savings depend on actual documents and usage; no measured production savings are claimed.
- No Firestore migration or backend schema changes.

## Deployment / migration checklist
1. Back up the currently hosted OMS and Visit sites. On the old Visit site, finish syncing any pending offline entries before switching domains; IndexedDB is origin-specific.
2. Deploy this ZIP's extracted contents together to the root of the OMS hosting site (not a nested folder). Keep existing Firebase and Apps Script endpoint configuration. Do not independently deploy the visits folder.
3. Confirm the existing Apps Script endpoint works from the OMS origin and that the appropriate backend permissions/CORS are configured. Existing Google Sheets / Apps Script data and Firebase collections are not migrated or deleted.
4. Sign in as an admin; check dashboard, order list, customers, product sales, all visits and visit performance. Sign out; sign in as salesperson; check orders, new visit, My Visits, status updates, order create/edit and offline queue. Confirm the salesperson cannot navigate to admin pages by URL. The frontend guard is not security enforcement.
5. With Firebase console usage monitoring, compare a representative cold and warm navigation session before/after. Explicit refresh should fetch fresh data. Validate order totals and report totals against the original.
6. Keep the old Visit deployment available until all pending submissions and production checks are resolved. Update old bookmarks to the unified domain only after verification.

## Verification and limitations
- JavaScript syntax: 58 scripts/inline blocks checked; no syntax errors.
- Local mocked unit checks: concurrent request coalescing, cache reuse across page contexts, timestamps, TTL, invalidation, session identity isolation, admin route guard and sales visit guard passed.
- Browser smoke test could not run because Chromium executable was missing from the test environment. Live Firebase/Apps Script read/write, deployment and visual browser integration are not verified.
- Original frontend authentication is client-side and the Apps Script source plus actual Firestore security rules were not included. Frontend role checks and visit filtering cannot enforce backend access. Admin/team privileges and salesperson-specific server-side access require proper backend auth and rules. Do not treat this change as a security audit or verified authorization.
- This build uses existing data stores; no production data was accessed, changed or deleted.

## Sales workspace revision 2
- Home performance: Total Orders, Pending Orders, Delivered Orders, Total Visits, Today Visits, Bills Pending. Order total value remains in reports.
- Two order creation cards remain. The center + opens the existing visit/EOD form. Recent Orders and Recent Visits appear in switchable tabs, without View All buttons.
- Bottom navigation: Home, My Orders, Create Visit (+), My Visits, Customers. My Reports is retained in the profile menu.
- My Visits: all available visit history, scoped to the signed-in lead owner or lead manager, with date range, search, order outcome, customer type, Today, Reset, Refresh, and 10 records per page. Existing upload/sync page is still linked.
- Customers combine the salesperson's existing order results and visit history. Matching normalized Indian mobile numbers share one profile; missing mobiles use a unique normalized name and compatible city. Orders and visits remain separate sections and visit-reported amounts are not added to order sales totals. A shared phone among independent firms can require master-data cleanup. Customer list uses 10 records per page and existing filters plus order-only, visit-only, both and most-visits.
- Visit history uses the already deployed `dashboardPage` API with 300 rows per API page, caching filtered results in the current tab for 3 minutes. All three sales views reuse that dataset. No new Firestore calls for visits. Pending device submissions are merged, and form/sync updates invalidate the cache. The existing API is not server-scoped, so client filtering is NOT confidentiality or backend authorization; implement authenticated salesperson-scoped Apps Script access before exposing confidential data in production. The live API schema and access are not verified here.
- Cache clear preserves the offline visit database and draft; logout removes visit history cache.
- Revision 2 verification: 60 JS and inline syntax checks passed, mocked paginated API/cache/identity/failure fallback, combined customer matching and deduplication passed, static markup/10-customer pagination assertions passed. Browser and live endpoints were not tested.

## Sales workspace revision 3
- Home floating Refresh Data button removed. Header refresh updates Orders and Visits in-place; Profile > Clear cache & refresh remains an explicit hard refresh. My Orders uses 10 records per page with compact heading/search/filter spacing. Reports remains in profile.
- Visit cards include tappable mobile phone links and clearly separated New/Existing and Primary/Secondary fields.
- Visit form mobile and Primary/Secondary appear side-by-side, followed by company name, city/state and customer details. Phone lookup uses the logged-in salesperson's cached combined customer index; no additional Firestore reads. Existing matches autofill available details; unmatched records can be entered manually. Repeat visits to an existing customer are valid, not blocked as duplicates. Direct form entry without an index only checks available visit history, so it cannot guarantee a global customer match. The form home action is icon-only, Today Forms shortcut removed, and the refresh icon retries pending uploads without deleting the draft.
- PDF handling now validates the generated PDF signature, bounds canvas resolution for large orders, keys the temporary cache by actual order data, presents a real Download/Open link in the correct window, and allows native sharing with a fresh tap. On insecure local HTTP or unsupported devices, Open/Download is the fallback. A preview window or file-sharing permission may still depend on the browser. Real iOS/Android download testing is not verified here.
- Checks: 60 JS/inline syntax checks; mocked visit/phone lookup and role-scoping tests; static pagination/layout and PDF-link path checks passed. Live API, browser visuals, and mobile native download verification remain pending. Existing Apps Script backend authorization limitations still apply.

## Sales workspace revision 4 (2026-12-05)
- Fewer reloads: visit history is cached in localStorage for 15 minutes (survives reloads). An expired cache is shown at once and refreshed once in the background. Submitting a visit, upload retries and sync status changes no longer re-download the Google Sheet (they use `petro_sales_visit_local_rev` and only re-merge the device's own rows). Order snapshots now last 10 minutes. The header refresh icon still forces fresh orders + visits.
- My Visits cards: location icon on the left (like the file icon in My Orders), Call / WhatsApp / Location buttons, order value and date on the right, New/Existing + Primary/Secondary chips, full-width remark in details. Same card inside Customers → Visit history (layout bug fixed).
- Profile menu: "Clear cache & refresh" removed. Full dashboard: floating "Refresh data" button removed (admin pages keep it).
- Visit form: contact strip, big heading card and the Synced pill removed; title + help number in the header. Field order: Date, Selfie, Customer Details (New/Existing), Mobile, Company, City, State, Customer Type (Primary/Secondary), Order Received, Lead Owner, Lead Manager, amount/file, Remark.
- Customer lookup: Existing → type 3+ mobile digits (or company name) to get suggestions from all customers in the visit sheet + your own orders; picking one fills mobile, company, city, state, Primary/Secondary. New + a number that already exists → warning with "Use saved customer". A known 10-digit number with nothing selected switches to Existing and fills automatically. Uses the same cached download — no extra API or Firestore calls.

## Admin revision 5 (2026-12-05)
- One admin shell on every admin page (`/js/petro-admin-shell.js`, `/css/petro-admin-shell.css`, loaded by `petro-unified-nav.js`): grouped sidebar (Overview · Orders & Sales · Field Visits · Administration), top bar with greeting/date, quick "+ Visit", and a profile menu (My Profile, Users & Team, Activity Logs, Log out). The old toolbar title, "Change Role" button and sidebar profile card are gone.
- Admin Dashboard: 8 compact KPI cards (Total, Delivered, Pending, Quotation Sent, On Hold, Cancelled, Total Visits, Today's Visits) + Visit→Order (30 days). New visit row: Visits Trend (7 days), Top Field Salespeople (30 days), Today in the Field. Visit data cached 15 min (localStorage), no Firestore reads.
- Orders / Customers KPI cards made compact (icon left · label · number); Orders filter padding reduced; Customers heading cleaned ("PETRO OMS / ADMIN" removed).
- Floating "Refresh data" button removed everywhere. Automation page and menu link removed.
- Activity Logs: visit submissions are now logged (`visit_created`) with a "Visits" filter.

## Revision 6 (2026-12-05) — fewer reads, Visit Records filters
- Sidebar: plain PETRO logo with "Admin Panel" under it; "PETRO ERP" text and footer line removed.
- Read saving (Firestore + Apps Script):
  - Order snapshots (PetroReads), salesman visit history and team list now cached 20 minutes (was 3–10).
  - Subscription document: read once per 20 minutes, no always-on live listener on every page.
  - Activity Logs: first page cached 20 minutes; Refresh button forces a fresh read.
  - New `/js/petro-visit-store.js`: one download of all visit rows (dashboardPage) kept in IndexedDB for 20 minutes and shared by Visit Records, Visit Performance and the Admin Dashboard. Reloads within 20 minutes make no network calls; after that, saved data shows instantly and one background refresh runs. Refresh buttons force.
  - Logout clears these caches.
- Visit Records: From/To dates, quick ranges (Today, Yesterday, Last 7 days, This month), Type, Customer (New/Existing), Order received, State, Lead owner, Lead manager (both built from data), search by company / mobile digits / city / remark, Reset, Refresh. Loads ALL visits (previously only the latest 300).
- Selfie / Order photo: "View" only when a file exists (checked once per row via getImage and remembered); "Not uploaded" otherwise; order photo shows "—" when Order received = NO. Recent rows without files are re-checked every 20 minutes (background media uploads).

## Revision 7 (2026-12-05) — final admin polish
- Sidebar logo: petro-circle-logo (oval) with "Admin Panel" under it.
- "Create Visit" removed from the admin sidebar; "+ Visit" removed from the top bar.
- ☰ button in the top bar collapses the sidebar to an icon rail on desktop (remembered per browser); on mobile it opens/closes the drawer.
- More compact sizes: sidebar 236px with 13px links, smaller KPI cards and headings, shorter chart.
- Visit Records table scrolls sideways on desktop and mobile (teal scrollbar), header row stays at top, remark wraps.

## Team & daily targets update (2026-12-19)
See TEAM_TARGETS_README.md for configuration, calculations, staging checklist and test instructions.

## Update 2026-12-28
- Login: Salesman | Admin tabs (Salesman opens first), avatar name picker. Styles in `/css/petro-login.css`.
- Orders and order edits are saved on the phone first and sent automatically (`/js/petro-order-queue.js`, IndexedDB `petro_order_queue_v1`). Saved visits are also sent from the home page.
- Salesman edit window is 1 hour (`EDIT_WINDOW_MS` in `js/oms-home.js`, `sales-dashboard.js`, `orders/edit-order.js`).
- Visit form: Lead Manager is locked to the signed-in salesman.
- Edit page: rates of normal orders include GST; "with image" orders add GST on top, same as their create pages.

## Update 2026-12-28 (2)

- **Status colours/icons**: one source, `js/petro-status.js`. Change a colour or icon there and every page follows.
- **Product Sales**: `dashboard/sales.html` + `js/petro-sales-report.js` + `css/petro-sales-report.css`. Cancelled orders are not counted in sale value. State comes from the party city (`visits/data/city-state.json`). "With Image" orders (`products` collection) are not included, as before.
- **Users & Team**: each salesman has two switches, "App login" and "Visit form". Neither removes old orders, visits or reports.
- **Visit form**: an order with the same mobile and date fills the amount and sends the order PDF. A file chosen by hand is used instead of the PDF. Files are sent only after their visit has been saved on the server.
- **Activity Logs**: 20/50/100 per page; older logs load in batches of 300.

## Update 2026-12-30

- **`js/petro-order-fields.js`**: the one place that reads an order's salesman, type and state. Orders, Product Sales and Customers use it. A missing or short salesman name is found from the order number prefix.
- **Orders page**: layout, filters and download popup are in `css/petro-orders-page.css`. An order without a date uses the day it was saved.
- **Top bar**: "Good morning" shows on the Dashboard only; other pages show their title (`TITLES` in `js/petro-admin-shell.js`).
- **Visit form**: the date is never kept in the draft. The form opens on today, and changes to the new day if it was left open overnight.

## Update 2026-12-30 (2)

- **Salesmen and distributors live in the database** (Users & Team). `Asm-Distributor.json` and the names in `js/petro-users.js` are only a starting copy; Users & Team offers to add anything missing from them once.
- **All orders**: `PetroOrderFields.loadOrders()` reads "Without Image" (`orders`) and "With Image" (`products`) together. Dashboard, Orders, Customers and Product Sales use it, so totals match. Empty records are skipped.
- **Distributor**: only for Secondary orders, only names mapped to the salesman.
- **Look**: corners, font and borders for all admin pages are in `css/petro-admin-flat.css`.

## Update 2026-12-30 (3)

- **City box**: `js/petro-city.js` with `data/india-cities.json` (about 4,000 Indian cities; GeoNames data, CC BY 4.0). Used in both order forms, order edit and the visit form. A city that is not listed can still be typed.
- **Distributor**: compulsory for Secondary orders. A salesman with no mapped distributor sees all distributors.
- **Visit Records**: rows show page by page while the sheet is loading (`js/petro-visit-store.js`), newest first.
- **Salesman app**: one spacing for all tabs and a wide desktop layout, at the end of `css/oms-home.css`.

## Update 2027-01-01: Stainless steel price list 2026

- `product.js`: 105 stainless steel products match the "SS Bath Accessories" sheet (green rows only, Dealer Price). 37 are new; RIVA Black (1561-1572) has rate 0 until a price is given.
- Photos go in `images/products/stainlesssteel/<code>.webp`; without one the PETRO logo is shown.
