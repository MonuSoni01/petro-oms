/* =====================================================================
   PETRO OMS – Profile & Identity
   1) Salesman lock: a signed-in salesman sees ONLY his own name in the
      "Salesman" field of order forms (other names hidden → no mistakes).
   2) Profile card (sidebar bottom) + "Edit name" for admins.
      Saving a new name updates: the admin account in the database,
      this browser's session, and ALL earlier activity logs / login logs
      that carry the old name.
===================================================================== */
(function (global) {
  "use strict";

  var ADMIN_COLLECTION = "sales-login";
  var FALLBACK_CONFIG = {
    apiKey: "AIzaSyCdfQu5GCsBCyMHM7HX8GRzY-VTZaEMU5M",
    authDomain: "petro-oms.firebaseapp.com",
    projectId: "petro-oms",
    storageBucket: "petro-oms.firebasestorage.app",
    messagingSenderId: "562472760628",
    appId: "1:562472760628:web:384f4eda2c862b6e3ce161"
  };

  function ls(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function setLs(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function isAdmin() {
    return /admin|manager/i.test(ls("adminRole")) && !!ls("adminEmail");
  }
  function isSales() {
    return ls("user_role") === "sales" && !!(ls("loggedSalesman") || ls("salesman"));
  }
  function current() {
    if (isAdmin()) {
      return {
        kind: "admin",
        name: ls("adminName") || ls("loggedAdmin") || ls("user_name") || "Admin",
        email: ls("adminEmail"),
        role: ls("adminRole") || "admin",
        docId: ls("adminDocId")
      };
    }
    if (isSales()) {
      return { kind: "sales", name: ls("loggedSalesman") || ls("salesman"), email: "", role: "sales", docId: "" };
    }
    return null;
  }

  function getDb() {
    var fb = global.firebase;
    if (!fb || !fb.firestore) throw new Error("Database is not available on this page.");
    if (!fb.apps || !fb.apps.length) fb.initializeApp(FALLBACK_CONFIG);
    return fb.firestore();
  }

  function initials(n) {
    return String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(function (p) { return p[0]; }).join("").toUpperCase();
  }

  /* ------------------------------------------------------------------ */
  /* 1) SALESMAN LOCK                                                    */
  /* ------------------------------------------------------------------ */
  function lockSalesmanFields() {
    if (!isSales()) return;
    injectStyles();
    var me = ls("loggedSalesman") || ls("salesman");

    // <select id="salesman"> on order forms
    document.querySelectorAll("select#salesman, select[name='salesman']").forEach(function (sel) {
      if (sel.dataset.petroLocked === "1") return;
      sel.dataset.petroLocked = "1";
      Array.prototype.slice.call(sel.options).forEach(function (o) {
        if ((o.value || o.textContent).trim() !== me) o.remove();
      });
      if (!sel.options.length) {
        var opt = document.createElement("option");
        opt.value = me; opt.textContent = me;
        sel.appendChild(opt);
      }
      sel.value = me;
      sel.classList.add("petro-locked-field");
      sel.title = "Signed in as " + me;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // text inputs (edit order page)
    document.querySelectorAll("input#salesman, input[name='salesman']").forEach(function (inp) {
      if (!inp.value) inp.value = me;
      inp.readOnly = true;
      inp.classList.add("petro-locked-field");
      inp.title = "Salesman cannot be changed";
    });

    // keep it correct even if a saved draft tries to put another name
    setInterval(function () {
      document.querySelectorAll("select#salesman").forEach(function (sel) {
        if (sel.value !== me) {
          sel.value = me;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
    }, 1200);
  }

  /* ------------------------------------------------------------------ */
  /* 2) RENAME                                                           */
  /* ------------------------------------------------------------------ */
  async function findAdminDoc(db, me) {
    if (me.docId) {
      var d = await db.collection(ADMIN_COLLECTION).doc(me.docId).get();
      if (d.exists) return d.ref;
    }
    if (me.email) {
      var snap = await db.collection(ADMIN_COLLECTION).where("email", "==", me.email.toLowerCase()).limit(1).get();
      if (!snap.empty) return snap.docs[0].ref;
      snap = await db.collection(ADMIN_COLLECTION).where("email", "==", me.email).limit(1).get();
      if (!snap.empty) return snap.docs[0].ref;
    }
    return null;
  }

  /* Replace the old name with the new one in a collection, in batches */
  async function renameIn(db, col, field, oldName, newName, skip) {
    var changed = 0;
    for (var round = 0; round < 25; round++) {
      var snap = await db.collection(col).where(field, "==", oldName).limit(400).get();
      var docs = (snap.docs || []).filter(function (d) { return !(skip && skip(d.data() || {})); });
      if (!docs.length) break;
      var batch = db.batch();
      docs.forEach(function (d) {
        var upd = {}; upd[field] = newName; upd.renamedFrom = oldName;
        batch.update(d.ref, upd);
      });
      await batch.commit();
      changed += docs.length;
      if (docs.length < (snap.docs || []).length) break; // only skipped docs left
    }
    return changed;
  }

  async function renameMe(newName, onProgress) {
    var me = current();
    if (!me || me.kind !== "admin") throw new Error("Only admin accounts can change their name here.");
    newName = String(newName || "").replace(/\s+/g, " ").trim();
    if (newName.length < 2 || newName.length > 40) throw new Error("Name must be 2 to 40 characters.");
    if (!/^[\p{L}\p{M} .'-]+$/u.test(newName)) throw new Error("Use letters and spaces only.");
    var oldName = me.name;
    if (newName === oldName) return { changed: 0, oldName: oldName, newName: newName };

    var db = getDb();
    var FV = global.firebase.firestore.FieldValue;
    onProgress && onProgress("Updating your account…");

    var ref = await findAdminDoc(db, me);
    if (!ref) throw new Error("Your admin account record was not found in the database.");
    await ref.update({
      name: newName,
      displayName: newName,
      fullName: newName,
      previousNames: FV.arrayUnion(oldName),
      nameUpdatedAt: FV.serverTimestamp()
    });
    if (!me.docId) setLs("adminDocId", ref.id);

    // session – every page reads these keys
    setLs("adminName", newName);
    setLs("loggedAdmin", newName);
    setLs("user_name", newName);

    onProgress && onProgress("Updating old activity logs…");
    var notSales = function (d) { return /sales/i.test(d.role || ""); }; // never touch a salesman with the same name
    var changed = 0;
    try { changed += await renameIn(db, "order_activities", "user", oldName, newName, notSales); } catch (e) { console.warn("Rename activities", e); }
    try { changed += await renameIn(db, "admin_login_logs", "name", oldName, newName); } catch (e) { console.warn("Rename login logs", e); }

    if (global.PetroActivity) {
      await global.PetroActivity.log({
        action: "profile_updated",
        user: newName,
        message: oldName + " changed display name to " + newName,
        details: { from: oldName, to: newName, email: me.email }
      }, db);
    }

    try { global.dispatchEvent(new CustomEvent("petro:profile-updated", { detail: { oldName: oldName, newName: newName } })); } catch (e) {}
    return { changed: changed, oldName: oldName, newName: newName };
  }

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById("petroProfileStyle")) return;
    var css =
      "select.petro-locked-field,input.petro-locked-field,select#salesman.petro-locked-field,input#salesman.petro-locked-field{background:#eef7f6 url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2307605c'%3E%3Cpath d='M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 1 1 6 0v3H9z'/%3E%3C/svg%3E\") no-repeat right 12px center/14px!important;color:#07605c!important;font-weight:700!important;border-color:#9fd9cf!important;pointer-events:none;-webkit-appearance:none;appearance:none;padding-right:34px!important}" +
      ".pp-card{position:sticky;bottom:0;margin:16px 10px 10px;padding:12px;border-radius:16px;background:#ffffff14;border:1px solid #ffffff2e;backdrop-filter:blur(6px);display:flex;gap:10px;align-items:center;font-family:Poppins,Arial,sans-serif}" +
      ".pp-card.light{background:#f2f8f8;border-color:#dbe9e8;color:#0b223d}" +
      ".pp-av{width:40px;height:40px;border-radius:13px;display:grid;place-items:center;font-weight:800;font-size:14px;color:#fff;background:linear-gradient(135deg,#11b69f,#078571);flex-shrink:0}" +
      ".pp-meta{min-width:0;flex:1}.pp-meta b{display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pp-meta small{font-size:10.5px;opacity:.8;text-transform:capitalize}" +
      ".pp-edit{border:0;width:32px;height:32px;border-radius:10px;background:#ffffff26;color:inherit;cursor:pointer;flex-shrink:0}.pp-card.light .pp-edit{background:#e2f1ef;color:#07605c}" +
      ".pp-chip{display:inline-flex;align-items:center;gap:8px;border:1px solid #ffffff55;background:#ffffff1a;color:#fff;border-radius:30px;padding:5px 12px 5px 5px;font-weight:700;font-size:12.5px;cursor:pointer;font-family:inherit}" +
      ".pp-chip .pp-av{width:28px;height:28px;border-radius:50%;font-size:11px;background:#fff;color:#07605c}" +
      ".pp-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(9,25,52,.5);display:flex;align-items:center;justify-content:center;padding:16px;font-family:Poppins,Arial,sans-serif}" +
      ".pp-modal{width:min(420px,100%);background:#fff;border-radius:22px;padding:22px;box-shadow:0 25px 70px rgba(0,0,0,.3);color:#0b223d}" +
      ".pp-modal h3{margin:0 0 4px;font-size:18px;font-weight:800}.pp-modal p{margin:0 0 16px;font-size:12.5px;color:#66748a;line-height:1.5}" +
      ".pp-modal label{display:block;font-size:11px;font-weight:700;color:#66748a;text-transform:uppercase;letter-spacing:.4px;margin:0 0 6px}" +
      ".pp-modal input{width:100%;box-sizing:border-box;height:46px;border:1px solid #d7e3e7;border-radius:12px;padding:0 13px;font:inherit;font-size:15px;outline:none}" +
      ".pp-modal input:focus{border-color:#0c7c7a;box-shadow:0 0 0 3px #0c7c7a22}" +
      ".pp-info{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 0;font-size:11.5px;color:#4a5a6c}.pp-info span{background:#f1f6f8;border-radius:20px;padding:4px 10px}" +
      ".pp-msg{margin-top:12px;font-size:12.5px;border-radius:10px;padding:9px 11px;display:none}.pp-msg.err{display:block;background:#fdecec;color:#a43b42}.pp-msg.ok{display:block;background:#e6f8ec;color:#137a43}.pp-msg.info{display:block;background:#eaf4fb;color:#245b84}" +
      ".pp-row{display:flex;gap:10px;margin-top:18px}.pp-row button{flex:1;border:0;border-radius:13px;padding:12px;font-weight:800;font-size:13px;cursor:pointer;font-family:inherit}" +
      ".pp-save{background:linear-gradient(110deg,#11b69f,#078571);color:#fff}.pp-save:disabled{opacity:.6}.pp-cancel{background:#f1f5f7;color:#33475b}";
    var st = document.createElement("style");
    st.id = "petroProfileStyle";
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function openEditor() {
    injectStyles();
    var me = current();
    if (!me) return;
    var ov = document.createElement("div");
    ov.className = "pp-overlay";
    var canEdit = me.kind === "admin";
    ov.innerHTML =
      '<div class="pp-modal" role="dialog" aria-modal="true" aria-labelledby="ppTitle">' +
      '<h3 id="ppTitle">My profile</h3>' +
      (canEdit
        ? "<p>Change the name shown on orders, activity logs and reports. Your old logs will also show the new name.</p>"
        : "<p>Salesman names are fixed because they are linked to order numbers. Ask the admin if your name needs a correction.</p>") +
      '<label for="ppName">Display name</label>' +
      '<input id="ppName" maxlength="40" autocomplete="name" value="' + esc(me.name) + '"' + (canEdit ? "" : " readonly") + ">" +
      '<div class="pp-info">' + (me.email ? "<span>" + esc(me.email) + "</span>" : "") + "<span>" + esc(me.kind === "admin" ? "Admin" : "Sales") + "</span></div>" +
      '<div class="pp-msg" id="ppMsg"></div>' +
      '<div class="pp-row"><button type="button" class="pp-cancel" data-a="close">' + (canEdit ? "Cancel" : "Close") + "</button>" +
      (canEdit ? '<button type="button" class="pp-save" data-a="save">Save name</button>' : "") + "</div></div>";
    document.body.appendChild(ov);
    var input = ov.querySelector("#ppName");
    var msg = ov.querySelector("#ppMsg");
    var saveBtn = ov.querySelector(".pp-save");
    if (canEdit) { input.focus(); input.select(); }

    function show(type, text) { msg.className = "pp-msg " + type; msg.textContent = text; }

    async function save() {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
      try {
        var res = await renameMe(input.value, function (t) { show("info", t); });
        if (res.oldName === res.newName) { ov.remove(); return; }
        show("ok", "✅ Name changed to " + res.newName + (res.changed ? " · " + res.changed + " old record(s) updated" : "") + ". Refreshing…");
        setTimeout(function () { location.reload(); }, 1300);
      } catch (err) {
        console.error(err);
        show("err", err.message || String(err));
        saveBtn.disabled = false;
        saveBtn.textContent = "Save name";
      }
    }

    ov.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-a]");
      if (e.target === ov || (b && b.dataset.a === "close")) ov.remove();
      if (b && b.dataset.a === "save") save();
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && canEdit) save();
      if (e.key === "Escape") ov.remove();
    });
  }

  /* Profile card at the bottom of the admin sidebar + Activity Logs link */
  function mountSidebar() {
    var sidebar = document.getElementById("sidebar");
    var me = current();
    if (!sidebar || !me || document.getElementById("ppSidebarCard")) return;
    injectStyles();

    var menu = sidebar.querySelector(".sidebar-menu");
    if (menu && !menu.querySelector("[data-petro-activity]")) {
      var li = document.createElement("li");
      li.setAttribute("data-petro-activity", "1");
      li.setAttribute("data-page", "activity.html");
      li.innerHTML = '<i class="fa-solid fa-clock-rotate-left"></i> Activity Logs';
      li.addEventListener("click", function () { location.href = "/activity.html"; });
      if (/\/activity\.html$/.test(location.pathname)) li.classList.add("active");
      var logoutLi = Array.prototype.slice.call(menu.children).filter(function (x) {
        return /logout/i.test(x.getAttribute("onclick") || "") || /log\s*out/i.test(x.textContent || "");
      })[0];
      menu.insertBefore(li, logoutLi || null);
    }

    var canTeam = global.PetroUsers ? global.PetroUsers.canManageSales() : /admin|manager/i.test(ls("adminRole"));
    if (menu && canTeam && !menu.querySelector("[data-petro-team]")) {
      var tli = document.createElement("li");
      tli.setAttribute("data-petro-team", "1");
      tli.setAttribute("data-page", "team.html");
      tli.innerHTML = '<i class="fa-solid fa-user-gear"></i> Users &amp; Team';
      tli.addEventListener("click", function () { location.href = "/team.html"; });
      if (/\/team\.html$/.test(location.pathname)) tli.classList.add("active");
      var act = menu.querySelector("[data-petro-activity]");
      menu.insertBefore(tli, act || null);
    }

    var card = document.createElement("div");
    card.className = "pp-card";
    card.id = "ppSidebarCard";
    card.innerHTML =
      '<div class="pp-av">' + esc(initials(me.name)) + "</div>" +
      '<div class="pp-meta"><b title="' + esc(me.name) + '">' + esc(me.name) + "</b><small>" + esc(String(me.role).replace(/_/g, " ")) + "</small></div>" +
      '<button type="button" class="pp-edit" title="Edit my name" aria-label="Edit my name"><i class="fa-solid fa-pen"></i></button>';
    card.querySelector(".pp-edit").addEventListener("click", function (e) { e.stopPropagation(); openEditor(); });
    card.querySelector(".pp-meta").style.cursor = "pointer";
    card.querySelector(".pp-meta").addEventListener("click", function () { location.href = "/admin-profile.html"; });
    sidebar.appendChild(card);
  }

  /* A small "name" chip for page headers: <div data-petro-profile-chip></div> */
  function mountChips() {
    var me = current();
    if (!me) return;
    document.querySelectorAll("[data-petro-profile-chip]").forEach(function (host) {
      if (host.dataset.mounted) return;
      host.dataset.mounted = "1";
      injectStyles();
      host.innerHTML = '<button type="button" class="pp-chip" title="My profile / edit name"><span class="pp-av">' + esc(initials(me.name)) + "</span>" + esc(me.name) + ' <i class="fa-solid fa-pen" style="font-size:10px;opacity:.8"></i></button>';
      host.querySelector("button").addEventListener("click", openEditor);
    });
    document.querySelectorAll("[data-petro-edit-name]").forEach(function (b) {
      if (b.dataset.bound) return;
      b.dataset.bound = "1";
      b.addEventListener("click", openEditor);
    });
  }

  function init() {
    lockSalesmanFields();
    mountSidebar();
    mountChips();
    // forms that render late
    setTimeout(lockSalesmanFields, 800);
    setTimeout(lockSalesmanFields, 2500);
  }

  global.PetroProfile = {
    current: current,
    openEditor: openEditor,
    renameMe: renameMe,
    lockSalesmanFields: lockSalesmanFields,
    mount: init
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(window);
