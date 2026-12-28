/* =====================================================================
   PETRO OMS – Activity Log (order log notes)
   • PetroActivity.log({...})      → saves a well-formatted log note
   • PetroActivity.mount(el, {...})→ shows ALL logs of an order (old + new)
                                     as a timeline + "Add note" box
   • PetroActivity.renderCard(a)   → one formatted log card (activity page)
   Works with Firebase compat SDK (window.firebase). Failed writes
   (offline etc.) are queued and retried automatically.
===================================================================== */
(function (global) {
  "use strict";

  var COLLECTION = "order_activities";
  var QUEUE_KEY = "petro_activity_queue";
  var FALLBACK_CONFIG = {
    apiKey: "AIzaSyCdfQu5GCsBCyMHM7HX8GRzY-VTZaEMU5M",
    authDomain: "petro-oms.firebaseapp.com",
    projectId: "petro-oms",
    storageBucket: "petro-oms.firebasestorage.app",
    messagingSenderId: "562472760628",
    appId: "1:562472760628:web:384f4eda2c862b6e3ce161"
  };

  /* ------------------------------------------------------------------ */
  /* Action look & feel                                                  */
  /* ------------------------------------------------------------------ */
  var META = {
    created:        { icon: "fa-circle-plus",        color: "#0f9a5d", bg: "#e3f8ee", title: "Order created" },
    updated:        { icon: "fa-pen-to-square",      color: "#276ddd", bg: "#e5f0ff", title: "Order edited" },
    edit_order:     { icon: "fa-pen",                color: "#64748b", bg: "#f1f5f9", title: "Opened for editing" },
    status_changed: { icon: "fa-arrows-rotate",      color: "#d68205", bg: "#fff0d9", title: "Status changed" },
    delivered:      { icon: "fa-circle-check",       color: "#0d6f3c", bg: "#dbf6e6", title: "Bill uploaded & delivered" },
    bill_uploaded:  { icon: "fa-file-invoice",       color: "#078f81", bg: "#ddf7f3", title: "Bill uploaded" },
    pdf_shared:     { icon: "fa-share-nodes",        color: "#1a9e52", bg: "#e6f8ec", title: "PDF shared" },
    pdf_downloaded: { icon: "fa-file-arrow-down",    color: "#334155", bg: "#eef2f6", title: "PDF downloaded" },
    note:           { icon: "fa-note-sticky",        color: "#7833e9", bg: "#eee5ff", title: "Note" },
    pdf_printed:    { icon: "fa-print",              color: "#334155", bg: "#eef2f6", title: "PDF printed" },
    login:          { icon: "fa-right-to-bracket",   color: "#0e7490", bg: "#e0f5fa", title: "Logged in" },
    logout:         { icon: "fa-right-from-bracket", color: "#64748b", bg: "#f1f5f9", title: "Logged out" },
    profile_updated:  { icon: "fa-id-badge",         color: "#7833e9", bg: "#eee5ff", title: "Name changed" },
    user_added:     { icon: "fa-user-plus",          color: "#0f9a5d", bg: "#e3f8ee", title: "User added" },
    user_updated:   { icon: "fa-user-pen",           color: "#276ddd", bg: "#e5f0ff", title: "User updated" },
    user_disabled:  { icon: "fa-user-slash",         color: "#c0392b", bg: "#fde8e8", title: "User disabled" },
    user_enabled:   { icon: "fa-user-check",         color: "#0f9a5d", bg: "#e3f8ee", title: "User enabled" },
    user_deleted:   { icon: "fa-user-xmark",         color: "#c0392b", bg: "#fde8e8", title: "User deleted" },
    password_reset: { icon: "fa-key",                color: "#b45309", bg: "#fff3d6", title: "Password reset" },
    team_imported:  { icon: "fa-file-import",        color: "#0e7490", bg: "#e0f5fa", title: "Team imported" },
    salesman_added:   { icon: "fa-user-plus",        color: "#0f9a5d", bg: "#e3f8ee", title: "Salesman added" },
    salesman_updated: { icon: "fa-user-pen",         color: "#276ddd", bg: "#e5f0ff", title: "Salesman updated" },
    salesman_deleted: { icon: "fa-user-xmark",       color: "#c0392b", bg: "#fde8e8", title: "Salesman deleted" },
    visit_created:  { icon: "fa-location-dot",       color: "#0284c7", bg: "#e0f2fe", title: "Visit submitted" },
    deleted:        { icon: "fa-trash-can",          color: "#c0392b", bg: "#fde8e8", title: "Order deleted" },
    _default:       { icon: "fa-clock-rotate-left",  color: "#475569", bg: "#eef2f6", title: "Activity" }
  };

  function metaFor(a) {
    var m = META[a.action] || META._default;
    if (a.action === "status_changed") {
      var to = String((a.details && a.details.to) || "").toLowerCase();
      if (/cancel/.test(to)) m = { icon: "fa-circle-xmark", color: "#c0392b", bg: "#fde8e8", title: "Order cancelled" };
      else if (/hold/.test(to)) m = { icon: "fa-circle-pause", color: "#45556a", bg: "#e7ecf2", title: "Order on hold" };
      else if (/deliver/.test(to)) m = { icon: "fa-circle-check", color: "#0d6f3c", bg: "#dbf6e6", title: "Marked delivered" };
      else if (/dispatch/.test(to)) m = { icon: "fa-truck", color: "#2563eb", bg: "#e5f0ff", title: "Dispatched" };
    }
    return m;
  }

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function ls(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }

  function currentUser() {
    return ls("loggedSalesman") || ls("salesman") || ls("adminName") || ls("loggedAdmin") || ls("user_name") || "Unknown user";
  }
  function currentRole() {
    var r = ls("user_role") || ls("adminRole");
    return r || "unknown";
  }

  function deviceLabel() {
    var ua = (global.navigator && navigator.userAgent) || "";
    var os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Device";
    var br = /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung" : /CriOS|Chrome/.test(ua) ? "Chrome" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "Browser";
    var app = (global.matchMedia && matchMedia("(display-mode: standalone)").matches) ? " · App" : "";
    return os + " · " + br + app;
  }

  function toMillis(v) {
    if (!v) return 0;
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    var n = new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }
  function entryTime(a) { return toMillis(a.timestamp) || Number(a.clientTs) || toMillis(a.clientTime) || 0; }

  function fmtDateTime(ms) {
    if (!ms) return "Time not recorded";
    var d = new Date(ms);
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) +
      ", " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  }
  function fmtAgo(ms) {
    if (!ms) return "";
    var s = Math.round((Date.now() - ms) / 1000);
    if (s < 45) return "just now";
    var m = Math.round(s / 60); if (m < 60) return m + " min ago";
    var h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    var d = Math.round(h / 24); if (d < 31) return d + (d === 1 ? " day ago" : " days ago");
    return "";
  }
  function money(n) {
    var x = Number(n);
    if (!isFinite(x)) return esc(n);
    return "₹" + x.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  }

  /* ------------------------------------------------------------------ */
  /* Firestore                                                           */
  /* ------------------------------------------------------------------ */
  function getDb(db) {
    if (db) return db;
    var fb = global.firebase;
    if (!fb || !fb.firestore) return null;
    try {
      if (!fb.apps || !fb.apps.length) fb.initializeApp(FALLBACK_CONFIG);
      return fb.firestore();
    } catch (e) {
      console.warn("PetroActivity: Firestore unavailable", e);
      return null;
    }
  }

  function serverTs() {
    try { return global.firebase.firestore.FieldValue.serverTimestamp(); } catch (e) { return new Date(); }
  }

  function cleanDetails(d) {
    var out = {};
    if (!d || typeof d !== "object") return out;
    Object.keys(d).forEach(function (k) {
      var v = d[k];
      if (v === undefined || v === null || v === "") return;
      if (Array.isArray(v) && !v.length) return;
      out[k] = v;
    });
    return out;
  }

  /** Build a log payload (no timestamp) – also usable by ES-module pages */
  function build(e) {
    e = e || {};
    var meta = META[e.action] || META._default;
    var user = e.user || currentUser();
    var orderNo = String(e.orderNo || "").trim();
    return {
      orderId: String(e.orderId || ""),
      orderNo: orderNo,
      source: e.source || "",
      action: e.action || "activity",
      title: e.title || meta.title,
      message: e.message || (user + " · " + (e.title || meta.title) + (orderNo ? " · " + orderNo : "")),
      details: cleanDetails(e.details),
      user: user,
      role: e.role || currentRole(),
      page: (global.location && location.pathname) || "",
      device: deviceLabel(),
      clientTime: new Date().toISOString(),
      clientTs: Date.now()
    };
  }

  function readQueue() { try { return JSON.parse(ls(QUEUE_KEY) || "[]"); } catch (e) { return []; } }
  function writeQueue(q) { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-100))); } catch (e) {} }

  /** Save a log note. Never throws – the main action must never fail because of a log. */
  async function log(e, db) {
    var payload = build(e);
    var store = getDb(db);
    if (!store) { writeQueue(readQueue().concat([payload])); return null; }
    try {
      var data = Object.assign({}, payload, { timestamp: serverTs() });
      var ref = await store.collection(COLLECTION).add(data);
      return ref.id;
    } catch (err) {
      console.warn("PetroActivity: log failed, queued for retry", err);
      writeQueue(readQueue().concat([payload]));
      return null;
    }
  }

  var flushing = false;
  async function flushQueue(db) {
    if (flushing) return;
    var q = readQueue();
    if (!q.length) return;
    var store = getDb(db);
    if (!store || (global.navigator && navigator.onLine === false)) return;
    flushing = true;
    var left = [];
    for (var i = 0; i < q.length; i++) {
      try {
        await store.collection(COLLECTION).add(Object.assign({}, q[i], { timestamp: serverTs(), queued: true }));
      } catch (err) { left.push(q[i]); }
    }
    writeQueue(left);
    flushing = false;
  }

  /** Fetch ALL logs for an order (matched by orderNo and by orderId) */
  async function fetchForOrder(opts, db) {
    var store = getDb(db);
    if (!store) throw new Error("Database not available");
    var col = store.collection(COLLECTION);
    var jobs = [];
    var no = String(opts.orderNo || "").trim();
    var id = String(opts.orderId || "").trim();
    if (no) jobs.push(col.where("orderNo", "==", no).limit(300).get());
    if (id) jobs.push(col.where("orderId", "==", id).limit(300).get());
    var snaps = await Promise.all(jobs);
    var map = new Map();
    snaps.forEach(function (s) { s.forEach(function (d) { map.set(d.id, Object.assign({ id: d.id }, d.data())); }); });
    // also include queued (not-yet-uploaded) entries for this order
    readQueue().forEach(function (q, i) {
      if ((no && q.orderNo === no) || (id && q.orderId === id)) map.set("queued-" + i, Object.assign({ id: "queued-" + i, pending: true }, q));
    });
    var list = Array.from(map.values());
    if (opts.includeRecord !== false) {
      var derived = await fetchOrderRecords(store, opts);
      derived.forEach(function (r) {
        var has = list.some(function (a) { return a.action === r.action || (r.action === "delivered" && a.action === "status_changed" && /deliver/i.test((a.details && a.details.to) || a.message || "")); });
        if (!has) list.push(r);
      });
    }
    return list.sort(function (a, b) { return entryTime(b) - entryTime(a); });
  }

  /* ------------------------------------------------------------------ */
  /* "Who did what" sentence                                             */
  /* ------------------------------------------------------------------ */
  function sentenceHTML(a) {
    var u = "<b class=\"pal-who\">" + esc(a.user || "Someone") + "</b>";
    var no = a.orderNo ? "<b class=\"pa-no\">" + esc(a.orderNo) + "</b>" : "an order";
    var d = a.details || {};
    var hasDetails = Object.keys(d).length > 0;
    var party = d.party ? " for <b>" + esc(d.party) + "</b>" : "";
    // Old logs (saved before details existed) keep their original wording
    if (!a.details && a.message) a = Object.assign({}, a, { action: "__message" });
    switch (a.action) {
      case "created": return u + " created order " + no + party;
      case "updated": return u + " edited order " + no + (Array.isArray(d.changes) && d.changes.length ? " (" + d.changes.length + " change" + (d.changes.length > 1 ? "s" : "") + ")" : "");
      case "edit_order": return u + " opened order " + no + " for editing";
      case "status_changed":
        if (d.to) return u + " changed status of " + no + " from <b>" + esc(d.from || "—") + "</b> to <b>" + esc(d.to) + "</b>";
        break;
      case "delivered": return u + " uploaded the bill and marked " + no + " <b>Delivered</b>";
      case "bill_uploaded": return u + " uploaded the bill for " + no;
      case "pdf_shared": return u + " shared the PDF of " + no;
      case "pdf_downloaded": return u + " downloaded the PDF of " + no;
      case "pdf_printed": return u + " printed " + no;
      case "note": return u + " added a note on " + no;
      case "deleted": return u + " deleted order " + no;
      case "login": return u + " logged in";
      case "logout": return u + " logged out";
      case "profile_updated": return "<b class=\"pal-who\">" + esc(d.from || "") + "</b> changed display name to <b>" + esc(d.to || a.user || "") + "</b>";
      case "user_added": return u + " added " + esc(d.role || "user") + " <b>" + esc(d.name || "") + "</b>" + (d.prefix ? " (" + esc(d.prefix) + ")" : "");
      case "user_updated": return u + " updated <b>" + esc(d.name || "") + "</b>" + (Array.isArray(d.changes) && d.changes.length ? " (" + d.changes.length + " change" + (d.changes.length > 1 ? "s" : "") + ")" : "");
      case "user_disabled": return u + " disabled <b>" + esc(d.name || "") + "</b>";
      case "user_enabled": return u + " enabled <b>" + esc(d.name || "") + "</b>";
      case "user_deleted": return u + " deleted user <b>" + esc(d.name || "") + "</b>";
      case "password_reset": return u + " reset the password of <b>" + esc(d.name || "") + "</b>";
      case "team_imported": return u + " imported the salesmen list into User Management";
      case "salesman_added": return u + " added salesman <b>" + esc(d.name || "") + "</b>";
      case "salesman_updated": return u + " updated salesman <b>" + esc(d.name || "") + "</b>";
      case "salesman_deleted": return u + " deleted salesman <b>" + esc(d.name || "") + "</b>";
    }
    // Old / unknown entries: show their message, highlight the user's name
    var msg = esc(a.message || (META[a.action] || META._default).title);
    var name = esc(a.user || "");
    if (name && msg.indexOf(name) === 0) msg = u + msg.slice(name.length);
    if (a.orderNo) msg = msg.split(esc(a.orderNo)).join("<b class=\"pa-no\">" + esc(a.orderNo) + "</b>");
    return msg;
  }

  /* Orders created before logging existed: build history from the order record itself */
  function orderRecordEntries(id, data, source) {
    var out = [];
    var party = data.party || data.partyDetails || {};
    var no = String(data.orderNo || party.orderNo || "").trim();
    var created = toMillis(data.createdAt) || toMillis(data.savedAt) || toMillis(data.orderDate);
    var who = data.salesman || data.salesmanName || party.salesman || "";
    var items = (data.items || data.cartItems || data.orderItems || []).length;
    if (created) {
      out.push({
        id: "rec-c-" + id, derived: true, orderId: id, orderNo: no, source: source, action: "created",
        user: who || "Salesman", role: "sales", clientTs: created,
        details: cleanDetails({ party: data.partyName || party.name || "", items: items ? items + " product(s)" : "", grandTotal: data.grandTotal })
      });
    }
    var delivered = toMillis(data.deliveredAt);
    if (delivered && (data.billUrl || data.billImage)) {
      out.push({
        id: "rec-d-" + id, derived: true, orderId: id, orderNo: no, source: source, action: "delivered",
        user: who || "Salesman", role: "sales", clientTs: delivered,
        details: cleanDetails({ to: "Delivered", amount: data.billAmount, fileName: data.billFileName, billUrl: data.billUrl || data.billImage })
      });
    }
    return out;
  }

  async function fetchOrderRecords(store, opts) {
    var no = String(opts.orderNo || "").trim();
    if (!no) return [];
    var jobs = [
      ["orders", store.collection("orders").where("orderNo", "==", no).limit(3).get()],
      ["products", store.collection("products").where("orderNo", "==", no).limit(3).get()],
      ["products", store.collection("products").where("partyDetails.orderNo", "==", no).limit(3).get()]
    ];
    var out = [];
    var seen = {};
    for (var i = 0; i < jobs.length; i++) {
      try {
        var snap = await jobs[i][1];
        snap.forEach(function (d) {
          if (seen[d.id]) return; seen[d.id] = 1;
          out = out.concat(orderRecordEntries(d.id, d.data() || {}, jobs[i][0]));
        });
      } catch (e) { /* ignore */ }
    }
    return out;
  }

  /* Auto-record a login once per session (works for admin + sales) */
  function recordLoginOnce() {
    var lt = ls("loginTime");
    var role = ls("user_role") || ls("adminRole");
    if (!lt || !role) return;
    if (ls("petro_login_logged") === lt) return;
    try { localStorage.setItem("petro_login_logged", lt); } catch (e) {}
    log({
      action: "login",
      message: currentUser() + " logged in",
      details: cleanDetails({ email: ls("adminEmail"), loginAt: new Date(Number(lt) || Date.now()).toISOString() })
    });
  }

  /** Log a logout and wait (max 1.5 s) so it is saved before the page changes */
  function logout() {
    return Promise.race([
      log({ action: "logout", message: currentUser() + " logged out" }),
      new Promise(function (r) { setTimeout(r, 1500); })
    ]);
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */
  function chip(text, cls) { return '<span class="pa-chip ' + (cls || "") + '">' + esc(text) + "</span>"; }

  function detailsHTML(a) {
    var d = a.details || {};
    var rows = [];
    var skipFlow = /^(status_changed|delivered|created)$/.test(a.action || "");
    if ((d.from || d.to) && !skipFlow) {
      rows.push('<div class="pa-flow">' + chip(d.from || "—", "pa-old") + '<i class="fa-solid fa-arrow-right-long"></i>' + chip(d.to || "—", "pa-new") + "</div>");
    }
    if (d.reason) rows.push('<div class="pa-kv"><b>Reason</b><span>' + esc(d.reason) + "</span></div>");
    if (d.amount !== undefined) rows.push('<div class="pa-kv"><b>Bill amount</b><span>' + money(d.amount) + "</span></div>");
    if (d.grandTotal !== undefined) rows.push('<div class="pa-kv"><b>Order value</b><span>' + money(d.grandTotal) + "</span></div>");
    if (d.items !== undefined) rows.push('<div class="pa-kv"><b>Items</b><span>' + esc(d.items) + "</span></div>");
    if (d.party && a.action !== "created") rows.push('<div class="pa-kv"><b>Party</b><span>' + esc(d.party) + "</span></div>");
    if (d.fileName) rows.push('<div class="pa-kv"><b>File</b><span>' + esc(d.fileName) + (d.fileSize ? " (" + esc(d.fileSize) + ")" : "") + "</span></div>");
    if (d.via) rows.push('<div class="pa-kv"><b>Via</b><span>' + esc(d.via) + "</span></div>");
    if (Array.isArray(d.changes) && d.changes.length) {
      rows.push('<ul class="pa-changes">' + d.changes.map(function (c) {
        if (typeof c === "string") return "<li>" + esc(c) + "</li>";
        return "<li><b>" + esc(c.field) + ":</b> " + esc(c.from === undefined ? "—" : c.from) + ' <i class="fa-solid fa-arrow-right-long"></i> ' + esc(c.to === undefined ? "—" : c.to) + "</li>";
      }).join("") + "</ul>");
    }
    if (d.billUrl && /^https?:\/\//i.test(d.billUrl)) {
      rows.push('<a class="pal-link" href="' + esc(d.billUrl) + '" target="_blank" rel="noopener"><i class="fa-solid fa-file-invoice"></i> View bill</a>');
    }
    return rows.join("");
  }

  function noteText(a) {
    if (a.action === "note") return (a.details && a.details.note) || a.message || "";
    return "";
  }

  /** One formatted log card */
  function renderCard(a, opts) {
    opts = opts || {};
    var m = metaFor(a);
    var t = entryTime(a);
    var ago = fmtAgo(t);
    var role = String(a.role || "").toLowerCase();
    var roleLabel = /admin|manager/.test(role) ? "Admin" : /sales/.test(role) ? "Sales" : role && role !== "unknown" ? role : "";
    var note = noteText(a);
    var d = a.details || {};
    var rich = detailsHTML(a);
    var body = '<div class="pa-line">' + sentenceHTML(a) + "</div>" +
      (note ? '<div class="pa-note">' + esc(note).replace(/\n/g, "<br>") + "</div>" : "") +
      (!note && rich ? '<div class="pa-details">' + rich + "</div>" : "");

    return '<article class="pa-item' + (a.pending ? " pa-pending" : "") + (a.derived ? " pa-derived" : "") + '" data-user="' + esc(a.user || "") + '">' +
      '<div class="pa-dot" style="background:' + m.bg + ";color:" + m.color + '"><i class="fa-solid ' + m.icon + '"></i></div>' +
      '<div class="pa-card">' +
        '<div class="pa-head"><span class="pa-tag" style="color:' + m.color + ";background:" + m.bg + '">' + esc(m.title) + "</span>" +
          '<span class="pa-time" title="' + esc(fmtDateTime(t)) + '">' + esc(t ? new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }) : "") + "</span>" +
        "</div>" +
        body +
        '<div class="pa-foot">' +
          (roleLabel ? '<em class="pal-role">' + esc(roleLabel) + "</em>" : "") +
          '<span><i class="fa-regular fa-clock"></i> ' + esc(fmtDateTime(t)) + (ago ? " · " + esc(ago) : "") + "</span>" +
          (a.device ? '<span><i class="fa-solid fa-mobile-screen"></i> ' + esc(a.device) + "</span>" : "") +
          (d.email && a.action === "login" ? '<span><i class="fa-regular fa-envelope"></i> ' + esc(d.email) + "</span>" : "") +
          (a.derived ? '<span class="pa-sync"><i class="fa-solid fa-database"></i> From order record</span>' : "") +
          (a.pending ? '<span class="pa-sync"><i class="fa-solid fa-cloud-arrow-up"></i> Waiting to sync</span>' : "") +
        "</div>" +
      "</div></article>";
  }

  function renderList(list, opts) {
    injectStyles();
    list = (list || []).slice().sort(function (a, b) { return entryTime(b) - entryTime(a); });
    if (!list.length) return '<div class="pa-empty"><i class="fa-regular fa-folder-open"></i> No log notes yet for this order.</div>';
    // Group by day
    var html = "", lastDay = "";
    list.forEach(function (a) {
      var t = entryTime(a);
      var day = t ? new Date(t).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }) : "Earlier";
      if (day !== lastDay) { html += '<div class="pa-day">' + esc(day) + "</div>"; lastDay = day; }
      html += renderCard(a, opts);
    });
    return html;
  }

  /**
   * Mount the order log (timeline + add-note box) inside a container.
   * opts: { orderId, orderNo, source, allowNote (default true), db, title }
   */
  async function mount(container, opts) {
    if (!container) return;
    opts = opts || {};
    injectStyles();
    var allowNote = opts.allowNote !== false;
    container.classList.add("pa-wrap");
    container.innerHTML =
      '<div class="pa-header"><h3><i class="fa-solid fa-clock-rotate-left"></i> ' + esc(opts.title || "Activity Log") + ' <span class="pa-count" data-pa-count></span></h3>' +
      '<button type="button" class="pa-refresh" data-pa-refresh aria-label="Reload log"><i class="fa-solid fa-rotate"></i></button></div>' +
      (allowNote
        ? '<form class="pa-form" data-pa-form><textarea rows="2" maxlength="1000" placeholder="Write a note for this order (e.g. customer asked for delivery on Monday)…" required></textarea>' +
          '<button type="submit"><i class="fa-solid fa-plus"></i> Add Note</button></form>'
        : "") +
      '<div class="pa-list" data-pa-list><div class="pa-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading log notes…</div></div>';

    var listEl = container.querySelector("[data-pa-list]");
    var countEl = container.querySelector("[data-pa-count]");
    var items = [];

    async function load() {
      listEl.innerHTML = '<div class="pa-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading log notes…</div>';
      try {
        items = await fetchForOrder(opts, opts.db);
        listEl.innerHTML = renderList(items, {});
        countEl.textContent = items.length ? "(" + items.length + ")" : "";
      } catch (err) {
        console.warn("PetroActivity load", err);
        listEl.innerHTML = '<div class="pa-empty pa-err"><i class="fa-solid fa-triangle-exclamation"></i> Could not load log notes. ' + esc(err.message || "") + "</div>";
      }
    }

    container.querySelector("[data-pa-refresh]").addEventListener("click", load);

    var form = container.querySelector("[data-pa-form]");
    if (form) {
      form.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var ta = form.querySelector("textarea");
        var btn = form.querySelector("button");
        var text = ta.value.trim();
        if (!text) return;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving';
        var entry = {
          orderId: opts.orderId, orderNo: opts.orderNo, source: opts.source,
          action: "note", title: "Note",
          message: currentUser() + " added a note: " + text,
          details: { note: text }
        };
        await log(entry, opts.db);
        ta.value = "";
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-plus"></i> Add Note';
        // show immediately, then re-sync with server
        items.unshift(Object.assign(build(entry), { id: "local-" + Date.now() }));
        listEl.innerHTML = renderList(items, {});
        countEl.textContent = "(" + items.length + ")";
        setTimeout(load, 1200);
      });
    }

    await load();
    return { reload: load };
  }

  /* ------------------------------------------------------------------ */
  /* Styles                                                              */
  /* ------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById("petroActivityStyle")) return;
    var css =
      ".pa-wrap{margin-top:16px;background:#fff;border:1px solid #e6eef1;border-radius:18px;padding:14px;font-family:Poppins,Arial,sans-serif;color:#0b223d;text-align:left}" +
      ".pa-header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}" +
      ".pa-header h3{margin:0;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;color:#0b223d}" +
      ".pa-header h3 i{color:#078f81}.pa-count{color:#6b7a8c;font-weight:600;font-size:12px}" +
      ".pa-refresh{border:1px solid #dce8e7;background:#f4faf8;color:#086f6c;width:34px;height:34px;border-radius:50%;cursor:pointer}" +
      ".pa-form{display:flex;flex-direction:column;gap:8px;margin-bottom:12px}" +
      ".pa-form textarea{width:100%;box-sizing:border-box;border:1px solid #d6e3e6;border-radius:12px;padding:10px 12px;font:inherit;font-size:13px;resize:vertical;min-height:58px;outline:none}" +
      ".pa-form textarea:focus{border-color:#078f81;box-shadow:0 0 0 3px #078f8122}" +
      ".pa-form button{align-self:flex-end;border:0;border-radius:22px;padding:9px 16px;background:linear-gradient(110deg,#11b69f,#078571);color:#fff;font-weight:800;font-size:12px;cursor:pointer;font-family:inherit}" +
      ".pa-form button:disabled{opacity:.7}" +
      ".pa-list{position:relative;max-height:460px;overflow-y:auto;padding-right:2px}" +
      ".pa-day{position:sticky;top:0;z-index:1;background:#fff;font-size:11px;font-weight:800;color:#6b7a8c;letter-spacing:.4px;text-transform:uppercase;padding:8px 0 6px}" +
      ".pa-item{display:flex;gap:10px;position:relative;padding-bottom:12px}" +
      ".pa-item:before{content:'';position:absolute;left:17px;top:38px;bottom:0;width:2px;background:#e6eef1}" +
      ".pa-item:last-child:before{display:none}" +
      ".pa-dot{flex:0 0 36px;height:36px;border-radius:12px;display:grid;place-items:center;font-size:15px}" +
      ".pa-card{flex:1;min-width:0;background:#f8fbfc;border:1px solid #edf2f5;border-radius:14px;padding:10px 12px}" +
      ".pa-pending .pa-card{border-style:dashed}" +
      ".pa-head{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap}" +
      ".pa-title{font-size:13px;font-weight:800}" +
      ".pa-order{font-size:11px;font-weight:700;background:#e9f6f4;color:#07605c;padding:2px 8px;border-radius:20px}" +
      ".pa-msg{font-size:12px;color:#34465b;margin-top:4px;line-height:1.5;overflow-wrap:anywhere}" +
      ".pa-note{font-size:13px;color:#2b2140;margin-top:6px;line-height:1.55;background:#fff;border-left:3px solid #7833e9;padding:8px 10px;border-radius:8px;overflow-wrap:anywhere}" +
      ".pa-flow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px;color:#94a3b8;font-size:12px}" +
      ".pa-chip{font-size:11px;font-weight:700;padding:3px 9px;border-radius:20px}" +
      ".pa-old{background:#eef2f6;color:#64748b;text-decoration:line-through}.pa-new{background:#e3f8ee;color:#0f7a4c}" +
      ".pa-kv{display:flex;gap:8px;font-size:12px;margin-top:5px;line-height:1.45}.pa-kv b{min-width:84px;color:#6b7a8c;font-weight:600}.pa-kv span{color:#0b223d;font-weight:600;overflow-wrap:anywhere}" +
      ".pa-changes{margin:6px 0 0;padding-left:18px;font-size:12px;color:#34465b;line-height:1.6}.pa-changes i{font-size:10px;color:#94a3b8}" +
      ".pal-link{display:inline-flex;align-items:center;gap:6px;margin-top:7px;font-size:12px;font-weight:700;color:#078f81;text-decoration:none}" +
      ".pa-foot{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:8px;font-size:10.5px;color:#6b7a8c}" +
      ".pa-foot i{margin-right:3px}.pal-role{font-style:normal;background:#e9f6f4;color:#07605c;border-radius:10px;padding:1px 6px;font-weight:700;margin-left:3px}" +
      ".pa-sync{color:#b45309}" +
      ".pa-tag{font-size:10.5px;font-weight:800;padding:3px 9px;border-radius:20px;letter-spacing:.2px}" +
      ".pa-time{font-size:11px;color:#6b7a8c;font-weight:600}" +
      ".pa-line{font-size:13px;color:#1f2f44;margin-top:7px;line-height:1.5;overflow-wrap:anywhere}" +
      ".pa-line b{color:#0b223d}.pal-who{color:#07605c!important}.pa-no{background:#eef6f5;padding:1px 6px;border-radius:6px;font-weight:700}" +
      ".pa-details{margin-top:4px}.pa-derived .pa-card{background:#fbfcfd}" +
      ".pa-empty,.pa-loading{text-align:center;color:#8894a7;font-size:12px;padding:18px 8px}.pa-err{color:#a43b42}";
    var st = document.createElement("style");
    st.id = "petroActivityStyle";
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  global.PetroActivity = {
    META: META,
    build: build,
    log: log,
    flushQueue: flushQueue,
    fetchForOrder: fetchForOrder,
    renderCard: renderCard,
    renderList: renderList,
    mount: mount,
    injectStyles: injectStyles,
    currentUser: currentUser,
    formatTime: fmtDateTime,
    sentenceHTML: sentenceHTML,
    entryTime: entryTime,
    metaFor: metaFor,
    fetchOrderRecords: fetchOrderRecords,
    orderRecordEntries: orderRecordEntries,
    logout: logout
  };

  // Retry queued logs when the page loads / comes back online
  global.addEventListener("load", function () {
    setTimeout(function () { recordLoginOnce(); flushQueue(); }, 2500);
  });
  global.addEventListener("online", function () { flushQueue(); });
})(window);
