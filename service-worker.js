/* =========================================
   PETRO OMS SERVICE WORKER
   NETWORK FIRST + SAFE OFFLINE CACHE
========================================= */

const CACHE_NAME = "petro-erp-unified-20270101-v16";

/* New service worker ko immediately activate karo */
self.addEventListener("message", function (event) {
  if (
    event.data &&
    event.data.type === "SKIP_WAITING"
  ) {
    self.skipWaiting();
  }
});

const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/css/oms-home.css",
  "/js/oms-home.js",
  "/js/petro-sales-visits.js",
  "/visits/js/app-config.js",
  "/js/petro-app-tools.js",
  "/js/petro-pdf.js",
  "/js/petro-activity.js",
  "/js/petro-profile.js",
  "/js/petro-users.js",
  "/js/petro-users.js?v=20261230.3",
  "/js/petro-team-targets.js",
  "/js/petro-team-targets.js?v=20261228.2",
  "/visits/js/form.js?v=20261230.3",

  "/vendor/bootstrap/css/bootstrap.min.css",
  "/css/style.css",
  "/css/petro-admin-refresh.css",
  "/css/petro-product-insights.css",
  "/users/customers.css",
  "/users/users.js",
  "/css/all.css",

  "/vendor/jquery/jquery.min.js",
  "/vendor/bootstrap/js/bootstrap.bundle.min.js",
  "/js/subscription-manager.js",
  "/js/subscription-manager.js?v=20261212.1",

  "/images/logo.webp",
  "/images/whatsapp_logo.png",
  "/images/app.webp",
  "/images/app-icon.png",

  "/js/petro-read-cache.js",
  "/js/petro-unified-nav.js",
  "/js/petro-unified-nav.js?v=20261230.2",
  "/visits/index.html",
  "/visits/today.html",
  "/visits/js/auth-check.js",
  "/visits/js/app-config.js",
  "/visits/js/form.js",
  "/visits/js/today.js",
  "/visits/data/sales-team.json",
  "/visits/data/city-state.json",
  "/data/india-cities.json?v=20261230.3",
  "/js/petro-city.js?v=20261230.3",
  "/visits/css/style.css",
  "/visits/css/form.css",
  "/visits/css/responsive.css",
  "/visits/css/today.css",
  "/offline.html",

  // Order entry must open without internet
  "/index1.html",
  "/product.js",
  "/js/main.js",
  "/js/home-logic.js",
  "/js/order-entry-v4.js",
  "/js/petro-order-queue.js",
  "/js/script.js",
  "/js/jquery.appear.js",
  "/js/dev.js",
  "/css/petro-login.css",
  "/js/petro-status.js",
  "/visits/css/visit-v4.css",
  "/firebaseconfig.js",
  "/Asm-Distributor.json",
  "/e-commerce/index1.html",
  "/e-commerce/cart.html",
  "/e-commerce/mains.js",
  "/e-commerce/styless.css",

  // Version-locked libraries
  "https://www.gstatic.com/firebasejs/9.22.2/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/9.22.2/firebase-auth-compat.js",
  "https://www.gstatic.com/firebasejs/9.22.2/firebase-firestore-compat.js",
  "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js"
];

/* Libraries, icons and fonts whose address contains the version: safe to reuse from the phone. */
const LIBRARY_HOSTS = [
  "www.gstatic.com",
  "cdnjs.cloudflare.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
];

async function fromLibraryCache(request) {
  const saved = await caches.match(request.url);
  if (saved) return saved;
  let response;
  try {
    response = await fetch(request.url, { mode: "cors", credentials: "omit" });
  } catch (_) {
    return fetch(request);
  }
  if (response.ok) {
    const copy = response.clone();
    caches.open(CACHE_NAME).then(cache => cache.put(request.url, copy));
  }
  return response;
}

/* =========================================
   INSTALL
========================================= */

self.addEventListener("install", event => {

  self.skipWaiting();

  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {

      /*
        cache.addAll() mein ek file missing hui
        to complete install fail ho jata hai.

        Isliye files individually cache kar rahe hain.
      */

      await Promise.allSettled(
        STATIC_ASSETS.map(asset =>
          cache.add(asset)
        )
      );

    })
  );

});

/* =========================================
   ACTIVATE
========================================= */

self.addEventListener("activate", event => {

  event.waitUntil(

    caches.keys().then(cacheNames => {

      return Promise.all(

        cacheNames
          .filter(cacheName => cacheName.startsWith("petro-erp-unified-") && cacheName !== CACHE_NAME)
          .map(cacheName => caches.delete(cacheName))

      );

    }).then(() => self.clients.claim())

  );

});

/* =========================================
   FETCH
========================================= */

self.addEventListener("fetch", event => {

  const request = event.request;

  if (request.method !== "GET") {
    return;
  }

  const requestURL = new URL(request.url);

  if (
    requestURL.protocol !== "http:" &&
    requestURL.protocol !== "https:"
  ) {
    return;
  }

  /*
    External CDN requests ko service worker cache
    se control na karo.
  */

  if (LIBRARY_HOSTS.includes(requestURL.hostname) &&
      ["style", "script", "font"].includes(request.destination)) {
    event.respondWith(fromLibraryCache(request));
    return;
  }

  if (requestURL.origin !== self.location.origin) {
    return;
  }

  /* =====================================
     HTML / PAGE NAVIGATION
     ALWAYS NETWORK FIRST
  ===================================== */

  if (request.mode === "navigate") {

    event.respondWith(

      fetch(request, {
        cache: "no-store"
      })

        .then(networkResponse => {

          if (
            networkResponse &&
            networkResponse.status === 200
          ) {

            const responseClone =
              networkResponse.clone();

            caches.open(CACHE_NAME).then(cache => {

              /*
                Navigation ko pathname key se cache karo.
              */

              cache.put(
                requestURL.pathname,
                responseClone
              );

            });

          }

          return networkResponse;

        })

        .catch(async () => {

          const cachedPage =
            await caches.match(requestURL.pathname);

          if (cachedPage) {
            return cachedPage;
          }

          return caches.match("/offline.html");

        })

    );

    return;
  }

  /* =====================================
     CSS / JS
     NETWORK FIRST
  ===================================== */

  const destination = request.destination;

  if (
    destination === "style" ||
    destination === "script"
  ) {

    event.respondWith(

      fetch(request, {
        cache: "no-store"
      })

        .then(networkResponse => {

          if (
            networkResponse &&
            networkResponse.status === 200
          ) {

            const responseClone =
              networkResponse.clone();

            caches.open(CACHE_NAME).then(cache => {

              cache.put(
                request,
                responseClone
              );

            });

          }

          return networkResponse;

        })

        .catch(async () =>
          (await caches.match(request)) ||
          (await caches.match(request, { ignoreSearch: true })) ||
          Response.error()
        )

    );

    return;
  }

  /* =====================================
     IMAGES / FONTS / OTHER STATIC FILES
     CACHE FIRST + NETWORK UPDATE
  ===================================== */

  event.respondWith(

    caches.match(request).then(cachedResponse => {

      const networkFetch = fetch(request)

        .then(networkResponse => {

          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type !== "opaque"
          ) {

            const responseClone =
              networkResponse.clone();

            caches.open(CACHE_NAME).then(cache => {

              cache.put(
                request,
                responseClone
              );

            });

          }

          return networkResponse;

        });

      return cachedResponse || networkFetch;

    })

  );

});