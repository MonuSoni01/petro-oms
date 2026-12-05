/* =========================================
   PETRO SALES ADMIN — STABLE CLIENT v3.1
========================================= */

const ADMIN_BUILD = "v3.2-fast-2026-08-19";
const DASHBOARD_CACHE_KEY = "petro_admin_dashboard_cache";
const DASHBOARD_CACHE_TTL_MS = 5 * 60 * 1000;

// IMPORTANT: after Apps Script deployment, paste the NEW /exec URL here.
const WEB_APP_URL = window.PETRO_CONFIG?.WEB_APP_URL || "";

// 10 sec was too aggressive for Apps Script cold start.
// 30 sec prevents false failure while still detecting a real hang.
const API_TIMEOUT_MS = 30000;

document.addEventListener("DOMContentLoaded", function () {
    const loginStatus = sessionStorage.getItem("salesLoginStatus");
    const userRole = sessionStorage.getItem("salesUserRole");
    const userEmail = sessionStorage.getItem("salesUserEmail");

    if (loginStatus !== "true") {
        window.location.href = "login.html";
        return;
    }

    const userName = document.getElementById("loggedUserName");
    const avatar = document.getElementById("userAvatar");

    if (avatar && userEmail) {
        avatar.innerText = userEmail.charAt(0).toUpperCase();
    }

    if (userName) {
        userName.innerText = userRole === "admin" ? "Administrator" : "Manager";
    }

    bootDashboard();
});

async function bootDashboard() {
    // Show last successful data immediately, then refresh from server.
    const cached = readDashboardCache();

    if (cached && cached.data && cached.data.length) {
        updateDashboardCards(cached.data);
        renderRecentOrders(cached.data);
    }

    await loadDashboardData(false, Boolean(cached));
}

function refreshDashboard() {
    loadDashboardData(true, false);
}

async function fetchAppsScript(action, timeoutMs = API_TIMEOUT_MS) {
    if (
        !WEB_APP_URL ||
        WEB_APP_URL.includes("PASTE_NEW_APPS_SCRIPT_EXEC_URL_HERE") ||
        !WEB_APP_URL.startsWith("https://script.google.com/macros/s/") ||
        !WEB_APP_URL.endsWith("/exec")
    ) {
        throw new Error("admin.js me NEW Apps Script /exec URL paste karo.");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const url =
            WEB_APP_URL +
            "?action=" + encodeURIComponent(action);

        const response = await fetch(url, {
            method: "GET",
            cache: "default",
            redirect: "follow",
            signal: controller.signal
        });

        const text = await response.text();

        if (!response.ok) {
            throw new Error("Apps Script HTTP " + response.status);
        }

        if (!text) {
            throw new Error("Apps Script se empty response mila.");
        }

        let result;
        try {
            result = JSON.parse(text);
        } catch (e) {
            throw new Error(
                "Apps Script JSON return nahi kar raha. Deployment access / URL check karo."
            );
        }

        if (
            result &&
            typeof result === "object" &&
            !Array.isArray(result) &&
            (result.status === "error" || result.success === false)
        ) {
            throw new Error(result.message || "Apps Script API error.");
        }

        return result;

    } catch (error) {
        if (error && error.name === "AbortError") {
            throw new Error(
                "Apps Script request timeout. Internet ya Apps Script response slow hai."
            );
        }
        throw error;
    } finally {
        clearTimeout(timeoutId);
    }
}

async function loadDashboardData(forceRefresh = false, keepCurrentData = false) {
    const tableBody = document.getElementById("orderTable");
    if (!tableBody) return;

    if (!keepCurrentData) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="10" class="text-center py-4">
                    <i class="fa-solid fa-spinner fa-spin"></i>
                    Loading dashboard data...
                </td>
            </tr>
        `;
    }

    try {
        const result = await fetchAppsScript("dashboard");
        const data = normalizeResponse(result);

        if (!data.length) {
            resetCards();
            tableBody.innerHTML = `
                <tr>
                    <td colspan="10" class="text-center py-4">
                        No visit data found
                    </td>
                </tr>
            `;
            return;
        }

        writeDashboardCache(data);
        updateDashboardCards(data);
        renderRecentOrders(data);

    } catch (error) {
        // If cached data is already visible, keep it instead of replacing
        // the whole dashboard with an error screen.
        if (!keepCurrentData) {
            showDashboardError(error);
        }
    }
}

function readDashboardCache() {
    try {
        const raw = sessionStorage.getItem(DASHBOARD_CACHE_KEY);
        if (!raw) return null;

        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.data)) return null;

        if (Date.now() - Number(parsed.savedAt || 0) > DASHBOARD_CACHE_TTL_MS) {
            sessionStorage.removeItem(DASHBOARD_CACHE_KEY);
            return null;
        }

        return parsed;
    } catch (e) {
        return null;
    }
}

function writeDashboardCache(data) {
    try {
        sessionStorage.setItem(
            DASHBOARD_CACHE_KEY,
            JSON.stringify({
                savedAt: Date.now(),
                data: data
            })
        );
    } catch (e) {}
}

function showDashboardError(error) {
    const tableBody = document.getElementById("orderTable");
    resetCards();

    if (!tableBody) return;

    tableBody.innerHTML = `
        <tr>
            <td colspan="10" class="text-center text-danger py-4">
                Dashboard API connect nahi ho rahi.
                <br>
                <small>${escapeHTML(error.message || "Unknown error")}</small>
                <br><br>
                <button type="button"
                        class="btn btn-sm btn-outline-danger"
                        onclick="refreshDashboard()">
                    Retry
                </button>
            </td>
        </tr>
    `;
}

function normalizeResponse(result) {
    let data = [];

    if (Array.isArray(result)) data = result;
    else if (result && Array.isArray(result.data)) data = result.data;
    else if (result && Array.isArray(result.records)) data = result.records;
    else if (result && Array.isArray(result.rows)) data = result.rows;
    else if (result && Array.isArray(result.visits)) data = result.visits;

    if (!Array.isArray(data) || !data.length) return [];

    if (Array.isArray(data[0])) {
        let rows = data;

        const firstRowFirstCell = String(rows[0][0] || "").trim().toLowerCase();
        if (firstRowFirstCell === "date") rows = rows.slice(1);

        return rows
            .filter(row => Array.isArray(row) && row.length)
            .map(row => ({
                date: row[0] || "",
                companyName: row[2] || "",
                mobile: row[3] || "",
                city: row[4] || "",
                state: row[5] || "",
                latitude: row[6] || "",
                longitude: row[7] || "",
                map: row[8] || "",
                customerSalesType: row[9] || "",
                customerDetails: row[10] || "",
                leadOwner: row[11] || "",
                leadManager: row[12] || "",
                orderReceived: row[13] || "",
                orderAmount: row[14] || "",
                remark: row[16] || "",
                submittedAt: row[17] || "",
                sheetRowNo: row[18] || ""
            }));
    }

    return data;
}

function updateDashboardCards(data) {
    const todayData = data.filter(row => isToday(
        getValue(row, ["date", "Date", "visitDate", "Visit Date", "submittedAt", "Submitted At"])
    ));

    setText("todayTotal", todayData.length);

    setText(
        "newCustomers",
        todayData.filter(row =>
            normalizeText(getValue(row, ["customerDetails", "Customer Details", "Customer", "customer"])) === "new"
        ).length
    );

    setText(
        "existingCustomers",
        todayData.filter(row =>
            normalizeText(getValue(row, ["customerDetails", "Customer Details", "Customer", "customer"])) === "existing"
        ).length
    );

    setText(
        "orderYes",
        todayData.filter(row => {
            const order = normalizeText(getValue(row, ["orderReceived", "Order Received", "Order", "order"]));
            return order === "yes" || order === "y";
        }).length
    );

    setText("topSalesman", getTopSalesman(todayData));
}

function renderRecentOrders(data) {
    const tableBody = document.getElementById("orderTable");
    if (!tableBody) return;

    tableBody.innerHTML = "";

    const recentData = [...data].reverse().slice(0, 10);

    if (!recentData.length) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="10" class="text-center py-4">No recent visit found</td>
            </tr>
        `;
        return;
    }

    recentData.forEach((row, index) => {
        const tr = document.createElement("tr");

        tr.innerHTML = `
            <td>${index + 1}</td>
            <td>${escapeHTML(formatDate(getValue(row, ["date", "Date", "visitDate", "Visit Date"])))}</td>
            <td>${escapeHTML(safe(getValue(row, ["companyName", "Company Name", "company", "Company"])))}</td>
            <td>${escapeHTML(safe(getValue(row, ["mobile", "Mobile", "mobileNumber", "Mobile Number", "phone"])))}</td>
            <td>${escapeHTML(safe(getValue(row, ["state", "State"])))}</td>
            <td>${escapeHTML(safe(getValue(row, ["customerSalesType", "Customer Sales Type", "Sales Type", "type"])))}</td>
            <td>${renderCustomerBadge(getValue(row, ["customerDetails", "Customer Details", "Customer"]))}</td>
            <td>${escapeHTML(safe(getValue(row, ["leadManager", "Lead Manager", "leadOwner", "Lead Owner", "salesman", "Salesman"])))}</td>
            <td>${renderOrderBadge(getValue(row, ["orderReceived", "Order Received", "order", "Order"]))}</td>
            <td>${formatAmount(getValue(row, ["orderAmount", "Order Amount"]))}</td>
        `;

        tableBody.appendChild(tr);
    });
}

function getTopSalesman(data) {
    if (!data.length) return "-";

    const count = {};

    data.forEach(row => {
        const name = getValue(row, [
            "leadManager", "Lead Manager", "leadOwner", "Lead Owner", "salesman", "Salesman"
        ]);

        if (!name) return;
        count[name] = (count[name] || 0) + 1;
    });

    const sorted = Object.entries(count).sort((a, b) => b[1] - a[1]);
    return sorted.length ? `${sorted[0][0]} (${sorted[0][1]})` : "-";
}

function getValue(row, keys) {
    if (!row || typeof row !== "object") return "";

    for (const key of keys) {
        if (row[key] !== undefined && row[key] !== null && row[key] !== "") {
            return row[key];
        }
    }

    const rowKeys = Object.keys(row);

    for (const searchKey of keys) {
        const foundKey = rowKeys.find(k =>
            normalizeHeader(k) === normalizeHeader(searchKey)
        );

        if (
            foundKey &&
            row[foundKey] !== undefined &&
            row[foundKey] !== null &&
            row[foundKey] !== ""
        ) {
            return row[foundKey];
        }
    }

    return "";
}

function normalizeHeader(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "")
        .replace(/_/g, "")
        .replace(/-/g, "");
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.innerText = value;
}

function resetCards() {
    setText("todayTotal", 0);
    setText("newCustomers", 0);
    setText("existingCustomers", 0);
    setText("topSalesman", "-");
    setText("orderYes", 0);
}

function safe(value) {
    return value === undefined || value === null || value === "" ? "-" : String(value);
}

function escapeHTML(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function normalizeText(value) {
    return String(value || "").trim().toLowerCase();
}

function renderOrderBadge(value) {
    const normal = normalizeText(value);
    if (normal === "yes" || normal === "y") return `<span class="badge bg-success">YES</span>`;
    if (normal === "no" || normal === "n") return `<span class="badge bg-danger">NO</span>`;
    return escapeHTML(safe(value));
}

function renderCustomerBadge(value) {
    const normal = normalizeText(value);
    if (normal === "new") return `<span class="badge bg-primary">New</span>`;
    if (normal === "existing") return `<span class="badge bg-secondary">Existing</span>`;
    return escapeHTML(safe(value));
}

function formatAmount(value) {
    if (value === undefined || value === null || value === "") return "-";

    const amount = Number(String(value).replace(/,/g, ""));
    return isNaN(amount)
        ? escapeHTML(String(value))
        : "₹" + amount.toLocaleString("en-IN");
}

function formatDate(value) {
    if (!value) return "-";

    const str = String(value).trim();

    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
        const parts = str.split("T")[0].split("-");
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }

    return str;
}

function isToday(value) {
    if (!value) return false;

    const today = new Date();
    const todayYMD =
        today.getFullYear() + "-" +
        String(today.getMonth() + 1).padStart(2, "0") + "-" +
        String(today.getDate()).padStart(2, "0");

    let dateValue = String(value).trim();

    if (dateValue.includes("T")) dateValue = dateValue.split("T")[0];

    if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return dateValue === todayYMD;

    if (/^\d{2}\/\d{2}\/\d{4}/.test(dateValue)) {
        const parts = dateValue.split(" ")[0].split("/");
        return `${parts[2]}-${parts[1]}-${parts[0]}` === todayYMD;
    }

    if (/^\d{2}-\d{2}-\d{4}/.test(dateValue)) {
        const parts = dateValue.split(" ")[0].split("-");
        return `${parts[2]}-${parts[1]}-${parts[0]}` === todayYMD;
    }

    const parsed = new Date(value);

    if (!isNaN(parsed.getTime())) {
        const parsedYMD =
            parsed.getFullYear() + "-" +
            String(parsed.getMonth() + 1).padStart(2, "0") + "-" +
            String(parsed.getDate()).padStart(2, "0");

        return parsedYMD === todayYMD;
    }

    return false;
}

function logoutUser() {
    sessionStorage.removeItem("salesLoginStatus");
    sessionStorage.removeItem("salesUserEmail");
    sessionStorage.removeItem("salesUserRole");
    sessionStorage.removeItem("salesLoginDocId");
    sessionStorage.removeItem(DASHBOARD_CACHE_KEY);
    window.location.href = "login.html";
}