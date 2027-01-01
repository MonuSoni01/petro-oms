/* =====================================================================
   PETRO OMS – Users (salesmen / managers / admins) from the database
   ---------------------------------------------------------------------
   • Salesmen live in Firestore collection "salesmen"
       { name, nameLower, prefix, status:"active"|"disabled", active,
         mobile, email, distributors:[...], passwordHash, salt, role:"sales" }
   • Admins / managers live in "sales-login" (used by admin login)
       { email, name, role:"admin"|"manager"|"super_admin", status,
         passwordHash, salt }
   • Until the admin imports the built-in salesmen (Users & Team page),
     the old built-in list keeps working, so nothing breaks.
===================================================================== */
(function (global) {
  "use strict";

  var SALES_COL = "salesmen";
  var ADMIN_COL = "sales-login";
  var CACHE_KEY = "petro_team_cache";
  var FALLBACK_CONFIG = {
    apiKey: "AIzaSyCdfQu5GCsBCyMHM7HX8GRzY-VTZaEMU5M",
    authDomain: "petro-oms.firebaseapp.com",
    projectId: "petro-oms",
    storageBucket: "petro-oms.firebasestorage.app",
    messagingSenderId: "562472760628",
    appId: "1:562472760628:web:384f4eda2c862b6e3ce161"
  };

  /* Built-in list (used only until the team is imported into the database) */
  var BUILT_IN = [
    { name: "Sariya Murtuza", prefix: "SM" },
    { name: "Rup Ranjan Bora", prefix: "RRB" },
    { name: "Ankit Kalra", prefix: "AK" },
    { name: "Amit Soni", prefix: "AS" },
    { name: "Vivek Srivastava", prefix: "VS" },
    { name: "Prince Gupta", prefix: "PG" },
    { name: "Shubham Meena", prefix: "SS" },
    { name: "Sumanta Kumar", prefix: "SK" },
    { name: "Sonia", prefix: "SN" },
    { name: "Parmeshwar Kumar", prefix: "PK" },
    { name: "Shubham Das", prefix: "SD" },
    { name: "Satyam Mishra", prefix: "SP" }
  ];
  /* Old prefixes that may still exist on past orders */
  var EXTRA_PREFIX = { "Roshan Sharma": "RS" };
  /* Old passwords – used for login until the team is imported, and by the import itself */
  var LEGACY_PASSWORDS = {
    "Sariya Murtuza": "sariya123",
    "Ankit Kalra": "ankit123",
    "Amit Soni": "amit123",
    "Vivek Srivastava": "vivek123",
    "Rup Ranjan Bora": "rup123",
    "Prince Gupta": "prince123",
    "Shubham Meena": "shubham123",
    "Sumanta Kumar": "sumanta123",
    "Sonia": "sonia123"
  };

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */
  function ls(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function lower(s) { return String(s || "").replace(/\s+/g, " ").trim().toLowerCase(); }

  function getDb() {
    var fb = global.firebase;
    if (!fb || !fb.firestore) throw new Error("Database not available");
    if (!fb.apps || !fb.apps.length) fb.initializeApp(FALLBACK_CONFIG);
    return fb.firestore();
  }

  /* SHA-256 (pure JS – works on http:// LAN pages where crypto.subtle is missing) */
  function sha256(ascii) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var mp = Math.pow, maxWord = mp(2, 32), result = "", words = [], len = ascii.length * 8, i, j;
    var hash = sha256.h = sha256.h || [], k = sha256.k = sha256.k || [], primeCounter = k.length, isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mp(candidate, .5) * maxWord) | 0;
        k[primeCounter++] = (mp(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += "\x80";
    while (ascii.length % 64 - 56) ascii += "\x00";
    for (i = 0; i < ascii.length; i++) {
      j = ascii.charCodeAt(i);
      if (j >> 8) return null;
      words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = ((len / maxWord) | 0);
    words[words.length] = (len);
    hash = hash.slice(0, 8);
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), oldHash = hash;
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
        var temp1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
          (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) { var b = (hash[i] >> (j * 8)) & 255; result += ((b < 16) ? 0 : "") + b.toString(16); }
    return result;
  }
  function utf8(s) { return unescape(encodeURIComponent(String(s))); }
  function newSalt() {
    var a = new Uint8Array(12);
    (global.crypto && crypto.getRandomValues) ? crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.random() * 256; });
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  function hashPassword(password, salt) {
    salt = salt || newSalt();
    return { salt: salt, passwordHash: sha256(utf8(salt + ":" + password)) };
  }
  function checkPassword(password, record) {
    if (!record) return false;
    if (record.passwordHash && record.salt) return sha256(utf8(record.salt + ":" + password)) === record.passwordHash;
    if (record.password) return String(record.password) === String(password);
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* salesmen                                                            */
  /* ------------------------------------------------------------------ */
  function normalizeSalesman(id, d) {
    var status = d.status ? String(d.status).toLowerCase() : (d.active === false ? "disabled" : "active");
    return {
      id: id,
      name: String(d.name || "").trim(),
      nameLower: lower(d.name),
      prefix: String(d.prefix || "").trim().toUpperCase(),
      status: status === "active" ? "active" : "disabled",
      mobile: d.mobile || "",
      email: d.email || "",
      distributors: Array.isArray(d.distributors) ? d.distributors : [],
      distributorsSet: d.distributorsSet === true,
      hasPassword: !!(d.passwordHash || d.password),
      note: d.note || "",
      dailySalesTarget: Number.isFinite(Number(d.dailySalesTarget)) ? Math.max(0, Number(d.dailySalesTarget)) : 0,
      dailyOrderTarget: Number.isSafeInteger(Number(d.dailyOrderTarget)) ? Math.max(0, Number(d.dailyOrderTarget)) : 0
    };
  }

  function readCache() {
    try { var c = JSON.parse(ls(CACHE_KEY) || "null"); return c && Array.isArray(c.salesmen) ? c : null; } catch (e) { return null; }
  }
  function writeCache(list) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ time: Date.now(), salesmen: list })); } catch (e) {}
  }

  /** Is the team managed from the database (imported)? */
  function isManaged(list) {
    return (list || []).some(function (s) { return !!s.prefix; });
  }

  /** Current salesmen list (sync, from cache or built-in) */
  function salesmen() {
    var c = readCache();
    if (c && isManaged(c.salesmen)) return c.salesmen.filter(function (s) { return s.prefix; });
    return BUILT_IN.map(function (s) { return { id: "", name: s.name, nameLower: lower(s.name), prefix: s.prefix, status: "active", distributors: [], builtIn: true }; });
  }
  function activeSalesmen() { return salesmen().filter(function (s) { return s.status === "active"; }); }

  function prefixMap() {
    var map = {};
    Object.keys(EXTRA_PREFIX).forEach(function (k) { map[k] = EXTRA_PREFIX[k]; });
    BUILT_IN.forEach(function (s) { map[s.name] = s.prefix; });
    salesmen().forEach(function (s) { if (s.prefix) map[s.name] = s.prefix; });
    return map;
  }

  function distributorMap() {
    var map = {};
    salesmen().forEach(function (s) { if (s.distributors && s.distributors.length) map[s.name] = s.distributors.slice(); });
    return map;
  }

  /* Distributors come from Users & Team. The old file is used only for a salesman whose list was never saved there. */
  var fileMap = null, fileLoad = null;
  function loadDistributorFile() {
    if (fileMap) return Promise.resolve(fileMap);
    if (!fileLoad) fileLoad = fetch("/Asm-Distributor.json").then(function (r) { return r.json(); }).then(function (j) { return fileMap = j; }).catch(function () { fileLoad = null; return {}; });
    return fileLoad;
  }
  function distributorsFor(name) {
    var s = salesmen().filter(function (x) { return x.nameLower === lower(name); })[0];
    if (s && (s.distributors.length || s.distributorsSet)) return s.distributors.slice();
    var k = Object.keys(fileMap || {}).filter(function (n) { return lower(n) === lower(name); })[0];
    return k ? fileMap[k].map(String) : [];
  }
  function allDistributors() {
    var seen = {}, out = [];
    salesmen().map(function (s) { return s.name; }).concat(Object.keys(fileMap || {})).forEach(function (n) {
      distributorsFor(n).forEach(function (d) { d = String(d).replace(/\s+/g, " ").trim(); var k = d.toLowerCase().replace(/[^a-z0-9]/g, ""); if (k && !seen[k]) { seen[k] = 1; out.push(d); } });
    });
    return out.sort(function (a, b) { return a.localeCompare(b, undefined, { sensitivity: "base" }); });
  }

  /** What the order form offers: the salesman's own distributors, or all of them when none is mapped yet. */
  function distributorChoices(name) { var own = distributorsFor(name); return own.length ? own : allDistributors(); }

  var loading = null;
  /** Load from Firestore and refresh cache */
  function loadSalesmen(force) {
    if (loading) return loading;
    var cached=readCache();
    if(!force && cached && Date.now()-Number(cached.time||0)<1200000) return Promise.resolve(cached.salesmen);
    loading = (async function () {
      var db = getDb();
      var snap = await db.collection(SALES_COL).get();
      var list = [];
      snap.forEach(function (d) { list.push(normalizeSalesman(d.id, d.data() || {})); });
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
      writeCache(list);
      notify();
      return list;
    })();
    loading.then(function(){loading=null;},function(){loading=null;});
    return loading;
  }

  async function findSalesmanDoc(name) {
    var db = getDb();
    var snap = await db.collection(SALES_COL).where("nameLower", "==", lower(name)).limit(5).get();
    var docs = (snap.docs || []).filter(function (d) { return (d.data() || {}).prefix; });
    if (!docs.length) {
      // older docs (from Automation page) may have no nameLower
      var all = await db.collection(SALES_COL).get();
      docs = (all.docs || []).filter(function (d) { var x = d.data() || {}; return x.prefix && lower(x.name) === lower(name); });
    }
    return docs[0] || null;
  }

  /**
   * Check a salesman login.
   * @returns {Promise<{ok:boolean, name?:string, prefix?:string, reason?:string}>}
   */
  async function verifySalesLogin(name, password) {
    name = String(name || "").trim();
    var managed = false;
    try {
      var list = await loadSalesmen(true);
      managed = isManaged(list);
    } catch (e) {
      // offline / database blocked → fall back to cache
      managed = isManaged((readCache() || {}).salesmen);
      if (managed) return { ok: false, reason: "Cannot reach the server. Check internet and try again." };
    }

    if (managed) {
      var cachedMember=salesmen().find(function(s){return s.id && lower(s.name)===lower(name);});
      var doc=cachedMember?await getDb().collection(SALES_COL).doc(cachedMember.id).get():await findSalesmanDoc(name);
      if(doc && !doc.exists) doc=null;
      if (!doc) return { ok: false, reason: "🔒 Your account is not activated yet. Contact Admin Team." };
      var d = doc.data() || {};
      var s = normalizeSalesman(doc.id, d);
      if (s.status !== "active") return { ok: false, reason: "🚫 Your account is disabled. Contact Admin Team." };
      var ok = (d.passwordHash || d.password) ? checkPassword(password, d) : (LEGACY_PASSWORDS[s.name] === password);
      if (!ok) return { ok: false, reason: "❌ Incorrect Password" };
      return { ok: true, name: s.name, prefix: s.prefix, id: doc.id };
    }

    // not imported yet → built-in list
    var b = BUILT_IN.filter(function (x) { return x.name === name; })[0];
    if (!b || !LEGACY_PASSWORDS[name]) return { ok: false, reason: "🔒 Your account is not activated yet. Contact Admin Team." };
    if (LEGACY_PASSWORDS[name] !== password) return { ok: false, reason: "❌ Incorrect Password" };
    return { ok: true, name: name, prefix: b.prefix };
  }

  /* ------------------------------------------------------------------ */
  /* UI helpers                                                          */
  /* ------------------------------------------------------------------ */
  /** Fill a <select> with salesmen (keeps the placeholder + current value) */
  function fillSelect(sel, opts) {
    if (!sel || sel.dataset.petroLocked === "1") return;
    opts = opts || {};
    var current = sel.value;
    var placeholder = Array.prototype.slice.call(sel.options).filter(function (o) { return !o.value; })[0];
    var list = opts.includeDisabled ? salesmen() : activeSalesmen();
    var names = list.map(function (s) { return s.name; });
    if (current && names.indexOf(current) === -1) names.push(current); // keep old value (e.g. editing an old order)
    sel.innerHTML = "";
    if (placeholder) sel.appendChild(placeholder);
    names.forEach(function (n) {
      var o = document.createElement("option");
      o.value = n; o.textContent = n;
      sel.appendChild(o);
    });
    if (current) sel.value = current;
  }

  function fillAll() {
    document.querySelectorAll("select#salesman").forEach(function (sel) { fillSelect(sel); });
    if (global.PetroProfile && PetroProfile.lockSalesmanFields) PetroProfile.lockSalesmanFields();
  }

  var listeners = [];
  function onChange(fn) { listeners.push(fn); }
  function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) {} }); }

  /* Signed-in salesman removed/disabled by admin → sign out */
  function enforceSalesSession() {
    if (ls("user_role") !== "sales") return;
    var me = ls("loggedSalesman") || ls("salesman");
    var c = readCache();
    if (!c || Date.now()-Number(c.time||0)>=1200000 || !isManaged(c.salesmen)) return;
    var s = c.salesmen.filter(function (x) { return x.prefix && x.nameLower === lower(me); })[0];
    if (s && s.status === "active") {
      if (s.prefix && ls("salesmanPrefix") !== s.prefix) {
        try { localStorage.setItem("salesmanPrefix", s.prefix); localStorage.setItem("prefix", s.prefix); } catch (e) {}
      }
      return;
    }
    ["user_role", "user_name", "salesman", "loggedSalesman", "prefix", "salesmanPrefix", "loginTime", "sessionExpiresAt"].forEach(function (k) {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    alert(s ? "Your account has been disabled by the admin." : "Your account was removed by the admin.");
    location.replace("/index.html");
  }

  /* ------------------------------------------------------------------ */
  /* roles                                                               */
  /* ------------------------------------------------------------------ */
  function myRole() {
    var r = lower(ls("adminRole")).replace(/[\s-]+/g, "_");
    if (r === "superadmin") r = "super_admin";
    if (r && ls("adminEmail")) return r;
    if (ls("user_role") === "sales") return "sales";
    return "";
  }
  function canManageAdmins() { return ["admin", "super_admin"].indexOf(myRole()) !== -1; }
  function canManageSales() { return ["admin", "super_admin", "manager"].indexOf(myRole()) !== -1; }

  global.PetroUsers = {
    SALES_COL: SALES_COL,
    ADMIN_COL: ADMIN_COL,
    BUILT_IN: BUILT_IN,
    LEGACY_PASSWORDS: LEGACY_PASSWORDS,
    getDb: getDb,
    lower: lower,
    hashPassword: hashPassword,
    checkPassword: checkPassword,
    salesmen: salesmen,
    activeSalesmen: activeSalesmen,
    prefixMap: prefixMap,
    distributorMap: distributorMap,
    distributorsFor: distributorsFor,
    allDistributors: allDistributors,
    distributorChoices: distributorChoices,
    loadDistributorFile: loadDistributorFile,
    isManaged: function () { var c = readCache(); return !!(c && isManaged(c.salesmen)); },
    loadSalesmen: loadSalesmen,
    cacheSnapshot: function(snapshot){var list=[];snapshot.forEach(function(d){list.push(normalizeSalesman(d.id,d.data()||{}));});writeCache(list);notify();return list;},
    normalizeSalesman: normalizeSalesman,
    verifySalesLogin: verifySalesLogin,
    fillSelect: fillSelect,
    fillAll: fillAll,
    onChange: onChange,
    myRole: myRole,
    canManageAdmins: canManageAdmins,
    canManageSales: canManageSales
  };

  /* Auto: fill salesman dropdowns from cache now, refresh from DB, keep session valid */
  function boot() {
    fillAll();
    enforceSalesSession();
    if(location.pathname==='/team.html')return;
    setTimeout(function () {
      loadSalesmen().then(function () { fillAll(); enforceSalesSession(); }).catch(function (e) { console.warn("PetroUsers load", e); });
    }, 300);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})(window);
