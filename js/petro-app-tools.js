/* =====================================================================
   PETRO OMS – App Tools
   1) "Clear Cache & Refresh" button (header, next to profile icon)
   2) Safe PDF share helper (fixes: "Failed to execute 'share' on
      'Navigator': Must be handling a user gesture")
   Login session is ALWAYS kept – user is not logged out.
===================================================================== */
(function (global) {
  "use strict";

  /* Keys that must survive a cache clear (login session + unsaved drafts) */
  var KEEP_KEYS = [
    "user_role", "user_name", "user_email", "salesman", "loggedSalesman",
    "prefix", "salesmanPrefix", "loginTime", "sessionExpiresAt",
    "adminUid", "adminEmail", "adminName", "adminRole", "adminRawRole",
    "adminStatus", "adminDocId", "loggedAdmin", "firebaseAuthLogin", "erp_role",
    "admin",
    "petro_order_draft", "petro_order_auto_draft", "petro_order_data", "cart",
    "petro_activity_queue", "petro_last_order_no", "petro_login_logged", "petro_visit_form_draft_v8"
  ];
  /* IndexedDB databases that hold the Firebase login – never delete */
  var KEEP_DB = ["firebaseLocalStorageDb", "petro_sales_eod_db", "petro_order_queue_v1"];

  /* ------------------------------------------------------------------ */
  /* Small UI helpers                                                    */
  /* ------------------------------------------------------------------ */
  function injectStyles(doc) {
    doc = doc || document;
    if (doc.getElementById("petroToolsStyle")) return;
    var css =
      ".petro-header-actions{display:flex;align-items:center;gap:10px}" +
      ".petro-cache-btn{height:46px;width:46px;border-radius:50%;border:1px solid #dce8e7;background:#f4faf8;color:#086f6c;font-size:18px;display:grid;place-items:center;box-shadow:0 4px 15px #003b2710;cursor:pointer;padding:0;flex-shrink:0}" +
      ".petro-cache-btn:active{transform:scale(.94)}" +
      ".petro-cache-btn.spinning i{animation:petroSpin .8s linear infinite}" +
      "@keyframes petroSpin{to{transform:rotate(360deg)}}" +
      "@media(max-width:600px){.petro-cache-btn{width:41px;height:41px;font-size:16px}}" +
      ".petro-tools-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(9,25,52,.45);display:flex;align-items:flex-end;justify-content:center;padding:14px;font-family:Poppins,Arial,sans-serif}" +
      ".petro-tools-sheet{width:min(430px,100%);background:#fff;border-radius:22px;padding:22px 18px calc(18px + env(safe-area-inset-bottom));box-shadow:0 -10px 40px rgba(0,0,0,.25);text-align:center;color:#091934}" +
      ".petro-tools-sheet .pt-ico{width:56px;height:56px;border-radius:18px;margin:0 auto 10px;display:grid;place-items:center;font-size:24px;background:#e3f8f2;color:#078f81}" +
      ".petro-tools-sheet h3{margin:4px 0 6px;font-size:17px;font-weight:800}" +
      ".petro-tools-sheet p{margin:0 0 16px;font-size:12px;color:#5c687c;line-height:1.5}" +
      ".petro-tools-sheet .pt-row{display:flex;gap:10px}" +
      ".petro-tools-sheet button{flex:1;border:0;border-radius:14px;padding:13px 10px;font-weight:800;font-size:13px;cursor:pointer;font-family:inherit}" +
      ".petro-tools-sheet .pt-primary{background:linear-gradient(110deg,#11b69f,#078571);color:#fff}" +
      ".petro-tools-sheet .pt-wa{background:#25d366;color:#fff}" +
      ".petro-tools-sheet .pt-light{background:#f1f5f7;color:#33475b}" +
      ".petro-tools-toast{position:fixed;left:50%;bottom:96px;transform:translateX(-50%);background:#091934;color:#fff;padding:11px 18px;border-radius:30px;font-size:12px;font-weight:700;z-index:2147483001;box-shadow:0 8px 25px rgba(0,0,0,.25);font-family:Poppins,Arial,sans-serif;max-width:90vw;text-align:center}";
    var st = doc.createElement("style");
    st.id = "petroToolsStyle";
    st.textContent = css;
    (doc.head || doc.documentElement).appendChild(st);
  }

  function toast(msg, doc, ms) {
    doc = doc || document;
    injectStyles(doc);
    var t = doc.createElement("div");
    t.className = "petro-tools-toast";
    t.textContent = msg;
    doc.body.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 2600);
  }

  /* ------------------------------------------------------------------ */
  /* 1) CLEAR CACHE & REFRESH                                            */
  /* ------------------------------------------------------------------ */
  function withTimeout(promise, ms) {
    return Promise.race([
      Promise.resolve(promise).catch(function () {}),
      new Promise(function (r) { setTimeout(r, ms); })
    ]);
  }

  async function clearEverything() {
    try { await global.PetroReads?.invalidate(); global.PetroSalesVisits?.invalidate(); } catch (_) {}
    // a) Service workers (old cached app versions)
    if ("serviceWorker" in navigator) {
      try {
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(function (r) { return r.unregister(); }));
      } catch (e) { console.warn("SW clear", e); }
    }

    // b) Cache Storage (old JS / CSS / HTML / images)
    if (global.caches && caches.keys) {
      try {
        var keys = await caches.keys();
        await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      } catch (e) { console.warn("Cache clear", e); }
    }

    // c) Firestore offline data (stale orders) – keeps Firebase login
    try {
      if (global.firebase && firebase.apps && firebase.apps.length && firebase.firestore) {
        var db = firebase.firestore();
        await withTimeout(db.terminate && db.terminate(), 1500);
        await withTimeout(db.clearPersistence && db.clearPersistence(), 1500);
      }
    } catch (e) { console.warn("Firestore clear", e); }

    if (global.indexedDB && indexedDB.databases) {
      try {
        var dbs = await indexedDB.databases();
        await Promise.all(dbs.map(function (d) {
          if (!d.name || KEEP_DB.indexOf(d.name) !== -1) return null;
          return withTimeout(new Promise(function (res) {
            var req = indexedDB.deleteDatabase(d.name);
            req.onsuccess = req.onerror = req.onblocked = function () { res(); };
          }), 1500);
        }));
      } catch (e) { console.warn("IDB clear", e); }
    }

    // d) Local / session storage – keep login + order drafts
    try {
      var saved = {};
      KEEP_KEYS.forEach(function (k) {
        var v = localStorage.getItem(k);
        if (v !== null) saved[k] = v;
      });
      localStorage.clear();
      Object.keys(saved).forEach(function (k) { localStorage.setItem(k, saved[k]); });
    } catch (e) { console.warn("localStorage clear", e); }
    try { sessionStorage.clear(); } catch (e) {}

    // e) Clear PDF blob cache
    pdfCache.clear();
  }

  function hardReload() {
    var url = new URL(location.href);
    url.searchParams.set("_fresh", Date.now().toString(36));
    location.replace(url.toString());
  }

  function confirmClear() {
    return new Promise(function (resolve) {
      injectStyles();
      var ov = document.createElement("div");
      ov.className = "petro-tools-overlay";
      ov.innerHTML =
        '<div class="petro-tools-sheet" role="dialog" aria-modal="true" aria-labelledby="ptClearTitle">' +
        '<div class="pt-ico"><i class="fa-solid fa-broom"></i></div>' +
        '<h3 id="ptClearTitle">Clear cache &amp; refresh app?</h3>' +
        "<p>Old saved files and stale data will be removed and the app will reload with the latest version. You will stay logged in and order drafts are kept.</p>" +
        '<div class="pt-row"><button type="button" class="pt-light" data-a="no">Cancel</button>' +
        '<button type="button" class="pt-primary" data-a="yes"><i class="fa-solid fa-rotate"></i> Clear &amp; Refresh</button></div></div>';
      ov.addEventListener("click", function (e) {
        var b = e.target.closest("button[data-a]");
        if (b || e.target === ov) {
          ov.remove();
          resolve(!!b && b.dataset.a === "yes");
        }
      });
      document.body.appendChild(ov);
    });
  }

  async function clearCacheAndRefresh(btn) {
    var ok = await confirmClear();
    if (!ok) return;
    if (btn) { btn.disabled = true; btn.classList.add("spinning"); }
    toast("Clearing cache… app will reload");
    try {
      await withTimeout(clearEverything(), 6000);
    } finally {
      setTimeout(hardReload, 400);
    }
  }

  function mountCacheButton() {
    var menuBtn = document.getElementById("menuClearCacheBtn");
    if (menuBtn && !menuBtn.dataset.bound) {
      menuBtn.dataset.bound = "1";
      menuBtn.addEventListener("click", function () {
        var m = document.getElementById("profileMenu");
        if (m) m.hidden = true;
        clearCacheAndRefresh(document.getElementById("petroCacheBtn"));
      });
    }
    if (document.getElementById("petroCacheBtn")) return;
    var profile =
      document.getElementById("profileBtn") ||
      document.querySelector("[data-petro-cache-anchor]");
    if (!profile || !profile.parentNode) return;
    injectStyles();

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "petroCacheBtn";
    btn.className = "petro-cache-btn";
    btn.title = "Clear cache & refresh app";
    btn.setAttribute("aria-label", "Clear cache and refresh app");
    btn.innerHTML = '<i class="fa-solid fa-rotate"></i>';
    btn.addEventListener("click", function () { if(typeof global.PetroRefreshWorkspace==="function")global.PetroRefreshWorkspace();else clearCacheAndRefresh(btn); });
    if(document.getElementById("homeStats")){btn.title="Refresh orders and visits";btn.setAttribute("aria-label","Refresh orders and visits");}

    // Wrap profile + new button so header layout (space-between) stays intact
    var wrap = document.createElement("div");
    wrap.className = "petro-header-actions";
    profile.parentNode.insertBefore(wrap, profile);
    wrap.appendChild(btn);
    wrap.appendChild(profile);
  }

  /* Remove the "_fresh" marker from the address bar after reload */
  try {
    var u = new URL(location.href);
    if (u.searchParams.has("_fresh")) {
      u.searchParams.delete("_fresh");
      history.replaceState(history.state, "", u.pathname + (u.search || "") + u.hash);
      global.addEventListener("load", function () { toast("✅ App refreshed with latest data"); });
    }
  } catch (e) {}

  /* ------------------------------------------------------------------ */
  /* 2) SAFE PDF SHARE                                                   */
  /* Building a PDF takes a few seconds; by then Android Chrome has     */
  /* expired the tap ("user gesture") and navigator.share() throws.     */
  /* Fix: if the tap expired, show a "PDF ready – Share" sheet; the new */
  /* tap on that button gives a fresh gesture and share works.         */
  /* ------------------------------------------------------------------ */
  var pdfCache = new Map(); // key -> {blob, time}

  function gestureActive(win) {
    var ua = win.navigator && win.navigator.userActivation;
    return ua ? ua.isActive : false; // unknown → assume expired (safe path)
  }

  function canShareFile(win, data) {
    var n = win.navigator;
    try { return !!(n.share && n.canShare && n.canShare(data)); } catch (e) { return false; }
  }

  // A real link inside the document that owns the Blob URL. Avoid delayed
  // synthetic downloads and premature revocation on mobile Safari / Android.
  function showReadyPdf(win,data,blob,name) {
    return new Promise(function(resolve){
      var doc=win.document;injectStyles(doc);
      var url=win.URL.createObjectURL(blob),ov=doc.createElement("div");ov.className="petro-tools-overlay";
      ov.innerHTML='<div class="petro-tools-sheet" role="dialog" aria-modal="true"><div class="pt-ico" style="background:#e8fbef;color:#1a9e52">&#10004;</div><h3>PDF is ready</h3><p class="pdf-ready-filename"></p><div class="pt-row"><a class="pt-light" data-a="download">Download PDF</a><a class="pt-primary" data-a="open" target="_blank" rel="noopener">Open PDF</a></div><div class="pt-row" style="margin-top:8px"><button type="button" class="pt-wa" data-a="share">Share PDF</button><button type="button" class="pt-light" data-a="close">Close</button></div><p class="pdf-ready-note" style="margin:10px 0 0">If download is blocked, tap Open PDF and use your browser’s Save or Share option.</p></div>';
      var filename=ov.querySelector(".pdf-ready-filename");filename.textContent=name;
      var download=ov.querySelector('[data-a="download"]'),open=ov.querySelector('[data-a="open"]'),share=ov.querySelector('[data-a="share"]');
      [download,open].forEach(function(a){a.href=url;Object.assign(a.style,{flex:"1",borderRadius:"14px",padding:"13px 10px",textDecoration:"none",fontSize:"13px",fontWeight:"800",display:"block"})});
      download.download=name;share.hidden=!data||!canShareFile(win,data);if(share.hidden)share.style.display="none";
      var done=false;
      function close(result){if(done)return;done=true;ov.remove();win.setTimeout(function(){win.URL.revokeObjectURL(url)},120000);resolve(result)}
      ov.addEventListener("click",function(e){
        var b=e.target.closest("[data-a]");if(!b)return;if(b.dataset.a==="close"){close(false);return}
        if(b.dataset.a==="share"){try{win.navigator.share(data).then(function(){close(true)}).catch(function(err){if(err?.name!=="AbortError")ov.querySelector(".pdf-ready-note").textContent="Sharing is unavailable. Tap Download or Open PDF."})}catch(_){ov.querySelector(".pdf-ready-note").textContent="Sharing is unavailable. Use Download or Open PDF."}}
      });
      doc.body.appendChild(ov);
    });
  }
  function downloadBlob(blob,name,win){return showReadyPdf(win||global,null,blob,name)}
  function showShareSheet(win,data,blob,name){return showReadyPdf(win,data,blob,name)}

  /**
   * Share a ready PDF blob safely.
   * @returns {Promise<boolean>} true if shared, false if downloaded/cancelled
   */
  async function sharePdfBlob(blob, name, opts) {
    opts = opts || {};
    var win = opts.win || global;
    var data=null;
    try{var file = new win.File([blob], name, { type: "application/pdf" });data={files:[file],title:opts.title||name,text:opts.text||""}}catch(_){}

    if (!data || !canShareFile(win, data)) return showReadyPdf(win,null,blob,name);

    if (gestureActive(win)) {
      try {
        await win.navigator.share(data);
        return true;
      } catch (err) {
        if (err && err.name === "AbortError") return false;
        // Native share failed; keep the actual PDF available for a fresh tap.
        // gesture expired mid-way → fall through to sheet
      }
    }
    return showShareSheet(win, data, blob, name);
  }

  function cachedBlob(key) {
    var hit = key && pdfCache.get(key);
    if (hit && Date.now() - hit.time < 5 * 60 * 1000) return hit.blob;
    return null;
  }
  function storeBlob(key, blob) {
    if (!key) return;
    pdfCache.set(key, { blob: blob, time: Date.now() });
    if (pdfCache.size > 15) pdfCache.delete(pdfCache.keys().next().value);
  }

  global.PetroTools = {
    clearCacheAndRefresh: clearCacheAndRefresh,
    clearEverything: clearEverything,
    mountCacheButton: mountCacheButton,
    sharePdfBlob: sharePdfBlob,
    downloadBlob: downloadBlob,
    cachedBlob: cachedBlob,
    storeBlob: storeBlob,
    toast: toast
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountCacheButton);
  } else {
    mountCacheButton();
  }
})(window);
