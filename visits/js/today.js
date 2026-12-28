"use strict";

const WEB_APP_URL = window.PETRO_CONFIG?.WEB_APP_URL || "";
const DB_NAME = "petro_sales_eod_db";
const DB_VERSION = 3;
const QUEUE_STORE = "submission_queue";
const HISTORY_STORE = "submission_history";
const ATTACHMENT_STORE = "attachment_queue";
let dbPromise = null;

let todaySyncRunning = false;
let todayAttachmentSyncRunning = false;
let todayAutoTimer = null;
const FAILED_VISIBLE_AFTER_ATTEMPTS = 3;

document.addEventListener("DOMContentLoaded", async () => {
    const btn = document.getElementById("refreshDashboardBtn");

    if (btn) {
        btn.addEventListener("click", async () => {
            await syncPendingFromTodayPage(true);
            await syncAttachmentsFromTodayPage(true);
            await loadDashboard(true);
        });
    }

    // IMPORTANT: pending queue must continue syncing even after user leaves index.html
    // and opens today.html. This was the reason old Pending rows could stay forever.
    await syncPendingFromTodayPage(false);
    await syncAttachmentsFromTodayPage(false);
    await loadDashboard(false);

    window.addEventListener("online", async () => {
        const changed = await syncPendingFromTodayPage(false);
        await syncAttachmentsFromTodayPage(false);
        if (changed) await loadDashboard(false);
    });

    document.addEventListener("visibilitychange", async () => {
        if (document.visibilityState !== "visible") return;
        const changed = await syncPendingFromTodayPage(false);
        await syncAttachmentsFromTodayPage(false);
        if (changed) await loadDashboard(false);
    });

    todayAutoTimer = window.setInterval(async () => {
        const changed = await syncPendingFromTodayPage(false);
        await syncAttachmentsFromTodayPage(false);
        if (changed) await loadDashboard(false);
    }, 15000);
});

async function loadDashboard(manual) {
    const btn = document.getElementById("refreshDashboardBtn");
    setRefreshState(btn, true);

    const today = todayString();
    document.getElementById("summaryDate").textContent = formatDate(today);

    let rows = [];
    let source = "local";
    let serverError = "";
    const localRows = await readLocalToday(today);
    let mediaStats = await readMediaQueueStats();

    try {
        const serverRows = await fetchServerToday(today);
        if (Array.isArray(serverRows)) {
            const liveRows = serverRows.map(normalizeRow).filter(Boolean);
            const unsyncedRows = localRows.filter(row => row.syncStatus !== "synced");
            rows = [...unsyncedRows, ...liveRows];
            source = "server";
        }
    } catch (error) {
        serverError = String(error && error.message ? error.message : error || "");
    }

    if (source !== "server") {
        rows = localRows;
    }

    rows = dedupeRows(rows);
    if(window.PetroSession?.sales()&&!window.PetroSession?.admin()){
        const norm=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]/g,'');
        const name=norm(PetroSession.name());
        rows=rows.filter(r=>norm(r.leadOwner)===name||norm(r.leadManager)===name);
        mediaStats=await readMediaQueueStats(new Set(rows.map(r=>r.id)));
    }
    rows = rows.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    renderDashboard(rows, source, today, serverError, mediaStats);
    setRefreshState(btn, false);

    if (manual) showToast("Dashboard refreshed.", "success");
}

async function fetchServerToday(date) {
    const url = new URL(WEB_APP_URL);
    url.searchParams.set("action", "todaySummary");
    url.searchParams.set("date", date);
    url.searchParams.set("_", String(Date.now()));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);

    try {
        const response = await fetch(url.toString(), {
            method: "GET",
            cache: "no-store",
            redirect: "follow",
            credentials: "omit",
            signal: controller.signal
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        if (!text || text.trim().startsWith("<")) throw new Error("Summary API not enabled");

        const result = JSON.parse(text);
        if (!result || result.status !== "success") throw new Error(result && result.message || "Summary API unavailable");

        const rows = Array.isArray(result.rows)
            ? result.rows
            : Array.isArray(result.data)
                ? result.data
                : Array.isArray(result.visits)
                    ? result.visits
                    : [];

        return rows;
    } finally {
        clearTimeout(timer);
    }
}

async function readLocalToday(date) {
    const combined = new Map();

    try {
        const db = await openDb();
        const history = await storeGetAll(db, HISTORY_STORE);
        history.forEach((row) => {
            const normalized = normalizeRow(row);
            if (normalized && normalized.visitDate === date) combined.set(normalized.id, normalized);
        });

        const queue = await storeGetAll(db, QUEUE_STORE);
        queue.forEach((item) => {
            const normalized = normalizeQueueRow(item);
            if (normalized && normalized.visitDate === date) combined.set(normalized.id, normalized);
        });
    } catch (_) {}

    return Array.from(combined.values());
}

async function readMediaQueueStats(ownedIds) {
    try {
        const db = await openDb();
        const all = await storeGetAll(db, ATTACHMENT_STORE);
        const items=ownedIds?all.filter(x=>ownedIds.has(String(x.clientSubmissionId))):all;
        const pending = items.length;
        const failed = items.filter(item => String(item.status || "") === "failed" || Number(item.attempts || 0) >= 3).length;
        return { pending, failed };
    } catch (_) {
        return { pending: 0, failed: 0 };
    }
}

function renderDashboard(rows, source, today, serverError, mediaStats) {
    const total = rows.length;
    const synced = rows.filter((r) => r.syncStatus === "synced").length;
    const failed = rows.filter((r) => r.syncStatus === "failed").length;
    const pending = rows.filter((r) => r.syncStatus === "pending" || r.syncStatus === "syncing").length;
    const orders = rows.filter((r) => r.orderReceived === "YES").length;
    const amount = rows.reduce((sum, r) => sum + safeNumber(r.orderAmount), 0);

    setText("statTotal", total);
    setText("statSynced", synced);
    setText("statPending", pending);
    setText("statFailed", failed);
    setText("statMediaPending", mediaStats && Number.isFinite(mediaStats.pending) ? mediaStats.pending : 0);
    setText("statOrders", orders);
    setText("statAmount", formatMoney(amount));

    const badge = document.getElementById("sourceBadge");
    if (badge) badge.textContent = source === "server" ? "Live Sheet" : "This Device";

    const updated = document.getElementById("lastUpdated");
    if (updated) updated.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

    const notice = document.getElementById("dashboardNotice");
    if (notice) {
        if (source === "server") {
            notice.hidden = true;
            notice.textContent = "";
        } else {
            notice.hidden = false;
            notice.innerHTML = `<b>Local view active:</b> Live Apps Script summary abhi connect nahi hui, isliye is phone/browser ke saved forms dikh rahe hain. <b>apps-script/Code.gs</b> deploy karke js/app-config.js me latest /exec URL check karein.`;
        }
    }

    const failureNotice = document.getElementById("syncFailureNotice");
    if (failureNotice) {
        if (failed > 0) {
            const failedRows = rows.filter(r => r.syncStatus === "failed");
            const lastErr = failedRows.find(r => r.lastError)?.lastError || "Server sync confirm nahi hua.";
            failureNotice.hidden = false;
            failureNotice.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> <b>${failed} form sync failed.</b> Data phone me safe hai. <span class="retry-hint"><i class="fa-solid fa-rotate"></i> Refresh dabakar retry karein.</span><br><small>${escapeHtml(shortError(lastErr))}</small>`;
        } else {
            failureNotice.hidden = true;
            failureNotice.textContent = "";
        }
    }

    renderOwnerSummary(rows);
    renderManagerSummary(rows);
    renderVisitList(rows);
}

function renderOwnerSummary(rows) {
    const wrap = document.getElementById("ownerSummary");
    if (!wrap) return;

    if (!rows.length) {
        wrap.innerHTML = `<div class="empty-state"><i class="fa-regular fa-folder-open"></i><br>No forms found for today.</div>`;
        return;
    }

    const groups = new Map();
    rows.forEach((row) => {
        const name = row.leadOwner || "Not Set";
        if (!groups.has(name)) groups.set(name, { name, count: 0, orders: 0, amount: 0 });
        const g = groups.get(name);
        g.count += 1;
        if (row.orderReceived === "YES") g.orders += 1;
        g.amount += safeNumber(row.orderAmount);
    });

    const cards = Array.from(groups.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    wrap.innerHTML = cards.map((g) => `
        <article class="owner-card">
            <div class="owner-top">
                <div class="owner-name" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</div>
                <div class="owner-count">${g.count}</div>
            </div>
            <div class="owner-meta">
                <span><i class="fa-solid fa-box"></i> Orders ${g.orders}</span>
                <span><i class="fa-solid fa-indian-rupee-sign"></i> ${escapeHtml(formatCompactMoney(g.amount))}</span>
            </div>
        </article>
    `).join("");
}

function renderManagerSummary(rows) {
    const wrap = document.getElementById("managerSummary");
    if (!wrap) return;

    if (!rows.length) {
        wrap.innerHTML = `<div class="empty-state">No manager data found for today.</div>`;
        return;
    }

    const groups = new Map();
    rows.forEach((row) => {
        const name = row.leadManager || "Not Set";
        if (!groups.has(name)) groups.set(name, { name, count: 0, orders: 0, amount: 0 });
        const g = groups.get(name);
        g.count += 1;
        if (row.orderReceived === "YES") g.orders += 1;
        g.amount += safeNumber(row.orderAmount);
    });

    const cards = Array.from(groups.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    wrap.innerHTML = cards.map((g) => `
        <article class="owner-card">
            <div class="owner-top">
                <div class="owner-name" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</div>
                <div class="owner-count">${g.count}</div>
            </div>
            <div class="owner-meta">
                <span><i class="fa-solid fa-box"></i> Orders ${g.orders}</span>
                <span><i class="fa-solid fa-indian-rupee-sign"></i> ${escapeHtml(formatCompactMoney(g.amount))}</span>
            </div>
        </article>
    `).join("");
}

function renderVisitList(rows) {
    const wrap = document.getElementById("visitList");
    if (!wrap) return;

    if (!rows.length) {
        wrap.innerHTML = `<div class="empty-state">Aaj ka koi visit record nahi mila.</div>`;
        return;
    }

    wrap.innerHTML = rows.map((row) => {
        const sync = syncVisual(row);
        const title = row.syncStatus === "failed"
            ? ` title="${escapeHtml(shortError(row.lastError || "Sync failed"))}"`
            : "";
        return `
        <article class="visit-row ${row.syncStatus === "failed" ? "has-sync-failure" : ""}">
            <div class="visit-time">${escapeHtml(formatTime(row.createdAt))}</div>
            <div class="visit-owner" title="${escapeHtml(row.leadOwner || "Not Set")}">${escapeHtml(row.leadOwner || "Not Set")}</div>
            <div class="visit-company" title="${escapeHtml(row.companyName || "-")}">${escapeHtml(row.companyName || "-")}</div>
            <div class="visit-city">${escapeHtml(row.city || "-")}</div>
            <div class="visit-order"><span class="pill ${row.orderReceived === "YES" ? "yes" : "no"}">${row.orderReceived === "YES" ? "Order YES" : "No Order"}</span></div>
            <div class="sync-pill-wrap"><span class="pill ${sync.cls}"${title}><i class="fa-solid ${sync.icon}" style="margin-right:4px"></i>${sync.text}</span></div>
        </article>`;
    }).join("");
}

function normalizeRow(row) {
    if (!row || typeof row !== "object") return null;
    const data = row.data && typeof row.data === "object" ? row.data : row;
    const createdAt = pick(row, ["createdAt", "clientCreatedAt", "submittedAt", "timestamp", "Submitted At", "Timestamp"]) || "";
    const visitDate = normalizeDate(pick(data, ["date", "Date"]) || row.visitDate || createdAt);

    return {
        id: String(pick(row, ["id", "clientSubmissionId", "submissionId"]) || `${createdAt}|${pick(data,["mobile","Mobile"]) || ""}|${pick(data,["companyName","Company Name"]) || ""}`),
        createdAt: toIsoLike(createdAt, visitDate),
        visitDate,
        leadOwner: String(pick(data, ["leadOwner", "Lead Owner"]) || row.leadOwner || ""),
        leadManager: String(pick(data, ["leadManager", "Lead Manager"]) || row.leadManager || ""),
        companyName: String(pick(data, ["companyName", "Company Name"]) || ""),
        city: String(pick(data, ["city", "City"]) || ""),
        orderReceived: String(pick(data, ["orderReceived", "Order Received"]) || "NO").toUpperCase(),
        orderAmount: String(pick(data, ["orderAmount", "Order Amount"]) || ""),
        syncStatus: normalizeSyncStatus(pick(row, ["syncStatus", "status"]) || "synced", pick(row, ["attempts"]) || 0),
        attempts: Number(pick(row, ["attempts"]) || 0),
        lastError: String(pick(row, ["lastError", "error"]) || "")
    };
}

function normalizeQueueRow(item) {
    if (!item || !item.data) return null;
    return {
        id: String(item.id),
        createdAt: String(item.createdAt || ""),
        visitDate: normalizeDate(item.data.date || item.createdAt),
        leadOwner: String(item.data.leadOwner || ""),
        leadManager: String(item.data.leadManager || ""),
        companyName: String(item.data.companyName || ""),
        city: String(item.data.city || ""),
        orderReceived: String(item.data.orderReceived || "NO").toUpperCase(),
        orderAmount: String(item.data.orderAmount || ""),
        syncStatus: normalizeSyncStatus(item.syncStatus || "pending", item.attempts || 0),
        attempts: Number(item.attempts || 0),
        lastError: String(item.lastError || "")
    };
}

function normalizeSyncStatus(value, attempts) {
    const raw = String(value || "").toLowerCase();
    if (raw === "synced") return "synced";
    if (raw === "failed" || Number(attempts || 0) >= FAILED_VISIBLE_AFTER_ATTEMPTS) return "failed";
    if (raw === "syncing") return "syncing";
    return "pending";
}

function syncVisual(row) {
    if (row.syncStatus === "synced") return { cls: "synced", text: "Synced", icon: "fa-cloud-check" };
    if (row.syncStatus === "failed") return { cls: "failed", text: "Failed", icon: "fa-triangle-exclamation" };
    if (row.syncStatus === "syncing") return { cls: "syncing", text: "Syncing", icon: "fa-arrows-rotate fa-spin" };
    return { cls: "pending", text: "Pending", icon: "fa-clock" };
}

function shortError(value) {
    const text = String(value || "Sync failed").replace(/^Error:\s*/i, "").trim();
    if (!text) return "Server sync confirm nahi hua.";
    if (/failed to fetch|networkerror/i.test(text)) return "Server connection nahi ho paayi / internet unstable hai.";
    if (/abort|timeout/i.test(text)) return "Server response timeout ho gaya.";
    if (/invalid json|empty server response/i.test(text)) return "Apps Script se valid response nahi mila.";
    return text.length > 120 ? text.slice(0, 117) + "..." : text;
}

function dedupeRows(rows) {
    const map = new Map();
    rows.forEach((r) => { if (r && r.id) map.set(r.id, r); });
    return Array.from(map.values());
}

function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) return reject(new Error("IndexedDB unavailable"));
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(QUEUE_STORE)) {
                const q = db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
                q.createIndex("createdAt", "createdAt", { unique: false });
            }
            if (!db.objectStoreNames.contains(HISTORY_STORE)) {
                const h = db.createObjectStore(HISTORY_STORE, { keyPath: "id" });
                h.createIndex("createdAt", "createdAt", { unique: false });
                h.createIndex("visitDate", "visitDate", { unique: false });
                h.createIndex("leadOwner", "leadOwner", { unique: false });
                h.createIndex("syncStatus", "syncStatus", { unique: false });
            }
            if (!db.objectStoreNames.contains(ATTACHMENT_STORE)) {
                const a = db.createObjectStore(ATTACHMENT_STORE, { keyPath: "id" });
                a.createIndex("clientSubmissionId", "clientSubmissionId", { unique: false });
                a.createIndex("createdAt", "createdAt", { unique: false });
                a.createIndex("status", "status", { unique: false });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("DB open failed"));
    });
    return dbPromise;
}

function storeGetAll(db, storeName) {
    return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve([]);
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error || new Error("DB read failed"));
    });
}

function pick(obj, keys) {
    if (!obj || typeof obj !== "object") return "";
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== null && obj[key] !== undefined && String(obj[key]) !== "") return obj[key];
    }
    return "";
}

function todayString() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

function normalizeDate(value) {
    if (!value) return "";
    if (value instanceof Date && !Number.isNaN(value.getTime())) return dateToYmd(value);
    const s = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
        const [a,b,c] = s.split("/");
        return `${c}-${b}-${a}`;
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? s.slice(0,10) : dateToYmd(d);
}

function dateToYmd(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

function toIsoLike(value, fallbackDate) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
    return fallbackDate ? `${fallbackDate}T00:00:00` : "";
}

function formatDate(ymd) {
    const [y,m,d] = ymd.split("-");
    return `${d}/${m}/${y}`;
}

function formatTime(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "--:--";
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function safeNumber(value) {
    const n = Number(String(value || "").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
}

function formatMoney(value) {
    return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

function formatCompactMoney(value) {
    const n = safeNumber(value);
    if (n >= 10000000) return `${(n/10000000).toFixed(n % 10000000 ? 1 : 0)}Cr`;
    if (n >= 100000) return `${(n/100000).toFixed(n % 100000 ? 1 : 0)}L`;
    if (n >= 1000) return `${(n/1000).toFixed(n % 1000 ? 1 : 0)}K`;
    return Math.round(n).toLocaleString("en-IN");
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
}

function setRefreshState(btn, loading) {
    if (!btn) return;
    btn.disabled = loading;
    btn.innerHTML = loading
        ? `<i class="fa-solid fa-spinner fa-spin"></i><span>Loading</span>`
        : `<i class="fa-solid fa-rotate"></i><span>Refresh</span>`;
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, (ch) => ({
        "&":"&amp;", "<":"&lt;", ">":"&gt;", "'":"&#39;", '"':"&quot;"
    }[ch]));
}

function showToast(message, type = "info") {
    const stack = document.getElementById("toastStack");
    if (!stack) return;
    const item = document.createElement("div");
    item.className = `toast-item ${type}`;
    item.innerHTML = `<i class="fa-solid fa-circle-check"></i><span>${escapeHtml(message)}</span>`;
    stack.appendChild(item);
    setTimeout(() => item.remove(), 2400);
}


/* =========================================================
   TODAY PAGE PENDING QUEUE SYNC
   Fixes an important v8 issue:
   - index.html used to own the queue processor.
   - opening today.html could abort the in-flight request.
   - today.html displayed the local queue as Pending but did not process it.
   This processor uses the SAME IndexedDB queue and SAME Apps Script endpoint.
========================================================= */
async function syncPendingFromTodayPage(manual) {
    if (todaySyncRunning) return false;
    if (navigator.onLine === false) {
        if (manual) showToast("Internet offline hai. Pending visit device me safe hai.", "warning");
        return false;
    }

    todaySyncRunning = true;
    let changed = false;
    let syncedCount = 0;
    let failedCount = 0;

    try {
        const db = await openDb();
        const items = (await storeGetAll(db, QUEUE_STORE))
            .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

        if (!items.length) {
            if (manual) showToast("Sab visits already synced hain.", "success");
            return false;
        }

        for (const item of items) {
            // Manual refresh always forces a retry now. Auto mode respects short backoff.
            if (!manual && Number(item.nextRetryAt || 0) > Date.now()) continue;

            try {
                const payload = await todayBuildServerPayload(item);
                const result = await todaySubmitPayload(WEB_APP_URL, payload);

                if (!result || result.status !== "success") {
                    throw new Error((result && result.message) || "Server did not confirm success");
                }

                await todayMarkHistorySynced(db, item.id);
                await todayDeleteQueueItem(db, item.id);
                changed = true;
                syncedCount++;
            } catch (error) {
                failedCount++;
                item.attempts = Number(item.attempts || 0) + 1;
                item.lastError = String(error && error.message ? error.message : error || "Sync failed").slice(0, 300);
                item.syncStatus = item.attempts >= FAILED_VISIBLE_AFTER_ATTEMPTS ? "failed" : "pending";
                item.lastAttemptAt = new Date().toISOString();
                item.nextRetryAt = Date.now() + todayRetryDelay(item.attempts);
                await todayPutQueueItem(db, item);
                await todayMarkHistoryPending(db, item, error);

                // Critical: NEVER stop the rest of the queue because one form failed.
                continue;
            }
        }

        if (manual) {
            if (syncedCount) {
                showToast(`${syncedCount} pending visit sync ho gayi ✅`, "success");
            } else if (failedCount) {
                showToast(`${failedCount} visit sync fail hui. Data safe hai; auto retry chalu hai.`, "warning");
            }
        }

        return changed;
    } catch (error) {
        if (manual) showToast("Sync retry start nahi ho paayi. Form data safe hai.", "warning");
        return false;
    } finally {
        todaySyncRunning = false;
    }
}

function todayRetryDelay(attempts) {
    const base = 5000;
    const power = Math.min(Math.max(Number(attempts || 1) - 1, 0), 4);
    return Math.min(2 * 60 * 1000, base * Math.pow(2, power));
}

async function todayBuildServerPayload(item) {
    await todayMigrateLegacyAttachments(item);
    return {
        ...(item.data || {}),
        action: "submitVisit",
        clientSubmissionId: item.id,
        clientCreatedAt: item.createdAt,
        selfie: "",
        selfieFileName: "",
        selfieMimeType: "",
        orderPhoto: "",
        orderPhotoFileName: "",
        orderPhotoMimeType: ""
    };
}

async function todayMigrateLegacyAttachments(item) {
    if (!item || item.legacyMediaMigrated) return;
    const db = await openDb();
    const prepared = item.preparedPayload && typeof item.preparedPayload === "object" ? item.preparedPayload : null;
    const media = [];

    if (prepared && prepared.selfie) {
        media.push({ type: "selfie", base64: prepared.selfie, name: prepared.selfieFileName || "selfie.jpg", mime: prepared.selfieMimeType || "image/jpeg" });
    } else if (item.selfieFile && item.selfieFile.blob) {
        media.push({ type: "selfie", blob: item.selfieFile.blob, name: item.selfieFile.name || "selfie.jpg", mime: item.selfieFile.type || "" });
    }

    if (prepared && prepared.orderPhoto) {
        media.push({ type: "orderPhoto", base64: prepared.orderPhoto, name: prepared.orderPhotoFileName || "order.jpg", mime: prepared.orderPhotoMimeType || "image/jpeg" });
    } else if (item.orderFile && item.orderFile.blob) {
        media.push({ type: "orderPhoto", blob: item.orderFile.blob, name: item.orderFile.name || "order.jpg", mime: item.orderFile.type || "" });
    }

    for (const m of media) {
        try {
            await todayAttachmentPut(db, {
                id: `${item.id}__${m.type}`,
                clientSubmissionId: item.id,
                attachmentType: m.type,
                createdAt: item.createdAt || new Date().toISOString(),
                name: m.name,
                type: m.mime,
                blob: m.blob || null,
                base64: m.base64 || "",
                attempts: 0,
                nextRetryAt: 0,
                status: "pending",
                lastError: ""
            });
        } catch (_) {}
    }

    item.legacyMediaMigrated = true;
    item.preparedPayload = null;
    item.selfieFile = null;
    item.orderFile = null;
    try { await todayPutQueueItem(db, item); } catch (_) {}
}

async function syncAttachmentsFromTodayPage(manual) {
    if (todayAttachmentSyncRunning || navigator.onLine === false) return false;
    todayAttachmentSyncRunning = true;
    let synced = 0;

    try {
        const db = await openDb();
        const items = (await storeGetAll(db, ATTACHMENT_STORE))
            .sort((a,b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

        for (const item of items) {
            if (!manual && Number(item.nextRetryAt || 0) > Date.now()) continue;

            // Order PDF not made yet: the visit form / home page creates and sends it.
            if (item.pdfOrder && !item.blob) continue;

            // The sheet row must exist first: a file waits until its own visit has been sent.
            if ((await storeGetAll(db, QUEUE_STORE)).some(v => v.id === item.clientSubmissionId)) continue;

            try {
                let base64 = String(item.base64 || "");
                const name = String(item.name || "upload");
                const mime = String(item.type || todayGuessMime(name) || "application/octet-stream");

                if (!base64) {
                    if (!item.blob) throw new Error("Media file unavailable on this device");
                    // Most reliable path on Today page: no canvas dependency at all.
                    // Original bytes are uploaded in background with a generous timeout.
                    base64 = await todayBlobToBase64Safe(item.blob);
                }

                const result = await todaySubmitPayload(WEB_APP_URL, {
                    action: "uploadAttachment",
                    clientSubmissionId: item.clientSubmissionId,
                    attachmentType: item.attachmentType,
                    fileData: base64,
                    fileName: name,
                    mimeType: mime
                }, 90000);

                if (!result || result.status !== "success") {
                    throw new Error((result && result.message) || "Media upload not confirmed");
                }

                await todayAttachmentDelete(db, item.id);
                synced++;
            } catch (error) {
                item.attempts = Number(item.attempts || 0) + 1;
                item.status = item.attempts >= 3 ? "failed" : "pending";
                item.lastError = String(error && error.message ? error.message : error || "Media upload failed").slice(0,300);
                item.nextRetryAt = Date.now() + Math.min(5 * 60 * 1000, 10000 * Math.pow(2, Math.min(item.attempts - 1, 5)));
                try { await todayAttachmentPut(db, item); } catch (_) {}
            }
        }

        if (manual && synced) showToast(`${synced} photo/PDF upload sync ho gayi ✅`, "success");
        return synced > 0;
    } catch (_) {
        return false;
    } finally {
        todayAttachmentSyncRunning = false;
    }
}

function todayAttachmentRequest(db, mode, operation) {
    return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(ATTACHMENT_STORE)) return resolve(undefined);
        const tx = db.transaction(ATTACHMENT_STORE, mode);
        const store = tx.objectStore(ATTACHMENT_STORE);
        let req;
        try { req = operation(store); } catch (error) { reject(error); return; }
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("Attachment request failed"));
        tx.onerror = () => reject(tx.error || new Error("Attachment transaction failed"));
    });
}

async function todayAttachmentPut(db, item) {
    return todayAttachmentRequest(db, "readwrite", store => store.put(item));
}

async function todayAttachmentDelete(db, id) {
    return todayAttachmentRequest(db, "readwrite", store => store.delete(id));
}

async function todayBlobToBase64Safe(blob) {
    try {
        return await todayBlobToBase64(blob);
    } catch (firstError) {
        if (!blob || typeof blob.arrayBuffer !== "function") throw firstError;
        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const chunkSize = 0x8000;
        let binary = "";
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }
}

async function todayFileToServerValue(stored, maxDimension, quality) {
    const blob = stored.blob;
    const name = String(stored.name || "file");
    const mime = String(stored.type || blob.type || todayGuessMime(name));

    if (mime === "application/pdf" || /\.pdf$/i.test(name)) {
        return { base64: await todayBlobToBase64(blob), name, mimeType: "application/pdf" };
    }

    const imageLike = (mime && mime.toLowerCase().startsWith("image/")) || /\.(jpg|jpeg|png|webp|heic|heif|jfif|bmp|gif|tif|tiff|avif)$/i.test(name);
    if (imageLike) {
        try {
            const base64 = await todayCompressImageBlob(blob, maxDimension, quality);
            const jpgName = /\.[^.]+$/.test(name) ? name.replace(/\.[^.]+$/, ".jpg") : name + ".jpg";
            return { base64, name: jpgName, mimeType: "image/jpeg" };
        } catch (_) {
            // Camera formats such as HEIC may not decode in every browser.
            // Original bytes are still accepted by the v8+ Apps Script endpoint.
            return { base64: await todayBlobToBase64(blob), name, mimeType: mime || "application/octet-stream" };
        }
    }

    return { base64: await todayBlobToBase64(blob), name, mimeType: mime || "application/octet-stream" };
}

function todayCompressImageBlob(blob, maxDimension, quality) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const objectUrl = URL.createObjectURL(blob);
        let finished = false;

        const cleanup = () => {
            if (finished) return false;
            finished = true;
            try { URL.revokeObjectURL(objectUrl); } catch (_) {}
            return true;
        };

        const timer = setTimeout(() => {
            if (!cleanup()) return;
            reject(new Error("Image decode timeout"));
        }, 10000);

        img.onload = () => {
            if (!cleanup()) return;
            clearTimeout(timer);
            try {
                const sw = img.naturalWidth || img.width;
                const sh = img.naturalHeight || img.height;
                if (!sw || !sh) throw new Error("Invalid image dimensions");

                const scale = Math.min(1, maxDimension / Math.max(sw, sh));
                const w = Math.max(1, Math.round(sw * scale));
                const h = Math.max(1, Math.round(sh * scale));
                const canvas = document.createElement("canvas");
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext("2d", { alpha: false });
                if (!ctx) throw new Error("Canvas unavailable");
                ctx.fillStyle = "#fff";
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);

                canvas.toBlob(async (outBlob) => {
                    if (!outBlob) return reject(new Error("Compression failed"));
                    try { resolve(await todayBlobToBase64(outBlob)); }
                    catch (error) { reject(error); }
                }, "image/jpeg", quality);
            } catch (error) {
                reject(error);
            }
        };

        img.onerror = () => {
            if (!cleanup()) return;
            clearTimeout(timer);
            reject(new Error("Image decode failed"));
        };

        img.src = objectUrl;
    });
}

function todayBlobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const value = String(reader.result || "");
            const comma = value.indexOf(",");
            if (comma < 0) return reject(new Error("Base64 conversion failed"));
            resolve(value.slice(comma + 1));
        };
        reader.onerror = () => reject(reader.error || new Error("File read failed"));
        reader.readAsDataURL(blob);
    });
}

function todayGuessMime(name) {
    const n = String(name || "").toLowerCase();
    if (n.endsWith(".pdf")) return "application/pdf";
    if (/\.(jpg|jpeg|jfif)$/.test(n)) return "image/jpeg";
    if (n.endsWith(".png")) return "image/png";
    if (n.endsWith(".webp")) return "image/webp";
    if (n.endsWith(".heic")) return "image/heic";
    if (n.endsWith(".heif")) return "image/heif";
    return "application/octet-stream";
}

async function todaySubmitPayload(url, payload, timeoutMs = 45000) {
    if (!url) throw new Error("Apps Script URL missing");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(5000, Number(timeoutMs) || 45000));

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify(payload),
            redirect: "follow",
            cache: "no-store",
            credentials: "omit",
            signal: controller.signal
        });

        const text = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (!text || !text.trim()) throw new Error("Empty server response");

        try { return JSON.parse(text); }
        catch (_) { throw new Error("Invalid JSON response"); }
    } finally {
        clearTimeout(timer);
    }
}

function todayQueueRequest(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(QUEUE_STORE, mode);
        const store = tx.objectStore(QUEUE_STORE);
        let request;
        try { request = operation(store); }
        catch (error) { reject(error); return; }
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Queue request failed"));
        tx.onerror = () => reject(tx.error || new Error("Queue transaction failed"));
    });
}

function todayHistoryRequest(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(HISTORY_STORE, mode);
        const store = tx.objectStore(HISTORY_STORE);
        let request;
        try { request = operation(store); }
        catch (error) { reject(error); return; }
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("History request failed"));
        tx.onerror = () => reject(tx.error || new Error("History transaction failed"));
    });
}

async function todayDeleteQueueItem(db, id) {
    return todayQueueRequest(db, "readwrite", store => store.delete(id));
}

async function todayPutQueueItem(db, item) {
    return todayQueueRequest(db, "readwrite", store => store.put(item));
}

async function todayMarkHistorySynced(db, id) {
    const row = await todayHistoryRequest(db, "readonly", store => store.get(id));
    if (!row) return;
    row.syncStatus = "synced";
    row.syncedAt = new Date().toISOString();
    row.lastError = "";
    const result=await todayHistoryRequest(db, "readwrite", store => store.put(row));
    try{localStorage.setItem("petro_sales_visit_local_rev",Date.now()+"-"+Math.random())}catch(_){}
    return result;
}

async function todayMarkHistoryPending(db, item, error) {
    let row = await todayHistoryRequest(db, "readonly", store => store.get(item.id));
    if (!row) {
        row = {
            id: item.id,
            createdAt: item.createdAt,
            visitDate: String(item.data && item.data.date || ""),
            leadOwner: String(item.data && item.data.leadOwner || ""),
            syncStatus: "pending",
            syncedAt: "",
            attempts: 0,
            lastError: "",
            data: { ...(item.data || {}) }
        };
    }
    row.attempts = Number(item.attempts || row.attempts || 0);
    row.syncStatus = row.attempts >= FAILED_VISIBLE_AFTER_ATTEMPTS ? "failed" : "pending";
    row.lastError = String(error && error.message ? error.message : error || "").slice(0, 300);
    const result=await todayHistoryRequest(db, "readwrite", store => store.put(row));
    try{localStorage.setItem("petro_sales_visit_local_rev",Date.now()+"-"+Math.random())}catch(_){}
    return result;
}
