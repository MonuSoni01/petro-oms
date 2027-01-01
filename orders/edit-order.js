/* =========================================================
   DATABASE (shared compat SDK; saving goes through PetroOrderQueue)
========================================================= */
const db = window.firebase?.apps?.length
    ? window.firebase.firestore()
    : window.PetroUsers.getDb();

/* Salesmen may edit their own order for 1 hour after creating it. */
const EDIT_WINDOW_MS = 60 * 60 * 1000;
const SAVE_GRACE_MS = 10 * 60 * 1000; // opened in time, still typing


/* =========================================================
   HELPERS
========================================================= */

const $ = (id) => document.getElementById(id);

const params = new URLSearchParams(window.location.search);

const orderId = params.get("id");

const source =
    params.get("source") ||
    "orders";

const MODE =
    (params.get("mode") || "edit")
        .toLowerCase();


let currentOrderRef = null;

let currentCollectionName = "";

let loadedOrderData = null;

let previousStatusValue = "Pending";

window.cancelReason = "";


/* =========================================================
   DOM ELEMENTS
========================================================= */

const els = {

    loader: $("loader"),

    editArea: $("editArea"),

    orderNo: $("orderNo"),

    orderDate: $("orderDate"),

    salesman: $("salesmanName"),

    status: $("orderStatus"),

    partyName: $("partyName"),

    partyType: $("partyType"),

    distributor: $("distributor"),

    city: $("partyCity"),

    mobile: $("partyMobile"),

    gst: $("partyGST"),

    address: $("partyAddress"),

    notes: $("orderNotes"),

    items: $("itemsBody"),

    suggest: $("suggestBox"),

    freight: $("freight"),

    special: $("specialDiscount"),

    gstPct: $("gstPercent"),

    sub: $("subTotal"),

    gstAmt: $("gstAmount"),

    grand: $("grandTotal"),

    reasonModal: $("cancelRemarkModal"),

    reason: $("cancelRemark")
};


/* =========================================================
   ROLE
========================================================= */

    window.PetroCity?.attach(els.city);

    /* Distributor: only for Secondary orders, only names mapped to the salesman (plus the one already saved). */
    function fillDistributors(current) {
        const el = els.distributor;
        if (!el) return;
        const who = els.salesman?.value || loadedOrderData?.salesman || loadedOrderData?.partyDetails?.salesman || "";
        const names = [...(window.PetroUsers?.distributorChoices(who) || [])];
        const now = String(current || "").trim();
        if (now && now !== "-" && !names.some(n => n.toLowerCase() === now.toLowerCase())) names.unshift(now);
        el.replaceChildren(new Option(names.length ? "Select distributor" : "No distributor mapped", ""), ...names.map(n => new Option(n, n)));
        el.value = names.find(n => n.toLowerCase() === now.toLowerCase()) || "";
        el.closest(".field").hidden = els.partyType?.value === "Primary";
    }
    document.addEventListener("change", e => { if (e.target === els.partyType) fillDistributors(els.distributor?.value); });

function role() {

    let r = (
        localStorage.getItem("user_role") ||
        localStorage.getItem("adminRole") ||
        ""
    )
        .toLowerCase()
        .replace(/[- ]/g, "_");


    if (
        !r &&
        (
            localStorage.getItem("salesman") ||
            localStorage.getItem("loggedSalesman")
        )
    ) {
        r = "sales";
    }


    return r;
}


/* =========================================================
   USER NAME
========================================================= */

function userName() {

    return (
        localStorage.getItem("adminName") ||
        localStorage.getItem("user_name") ||
        localStorage.getItem("salesman") ||
        localStorage.getItem("loggedSalesman") ||
        "User"
    );
}


/* =========================================================
   ESCAPE HTML
========================================================= */

function esc(value) {

    return String(value ?? "")

        .replace(/&/g, "&amp;")

        .replace(/</g, "&lt;")

        .replace(/>/g, "&gt;")

        .replace(/"/g, "&quot;");
}


/* =========================================================
   STATUS NORMALIZE
========================================================= */

function statusNorm(value) {

    const v =
        String(value || "")
            .toLowerCase();


    if (v.includes("quotation")) {
        return "Quotation Sent";
    }


    if (v.includes("payment")) {
        return "Payment Received";
    }


    if (v.includes("partial")) {
        return "Partial Delivered";
    }


    if (v.includes("delivered")) {
        return "Delivered";
    }


    if (v.includes("cancel")) {
        return "Cancelled";
    }


    if (v.includes("hold")) {
        return "Hold";
    }


    return "Pending";
}


/* =========================================================
   DATE FORMAT FOR INPUT
========================================================= */

function dateInput(value) {

    if (!value) {
        return "";
    }


    if (
        value &&
        typeof value.toDate === "function"
    ) {
        value = value.toDate();
    }


    if (
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}/.test(value)
    ) {
        return value.slice(0, 10);
    }


    const d = new Date(value);


    if (Number.isNaN(d.getTime())) {
        return "";
    }


    return d
        .toISOString()
        .slice(0, 10);
}


/* =========================================================
   LOADER
========================================================= */

function showLoader(show) {

    if (els.loader) {

        els.loader.style.display =
            show
                ? "flex"
                : "none";
    }


    if (
        !show &&
        els.editArea
    ) {

        els.editArea.style.display =
            "block";
    }
}


/* =========================================================
   BACK BUTTON
========================================================= */

window.goBackToOrders = function () {

    // Always open a fresh list, so the new total is visible.
    if (role() === "sales") {
        window.location.href = document.referrer.includes("sales-dashboard")
            ? "/sales-dashboard.html"
            : "/index.html?view=orders";
        return;
    }

    window.location.href = "/orders/orders.html";
};


/* =========================================================
   FIND ORDER
========================================================= */

/* Why this salesman may not edit the order ("" = allowed). Admins are never limited. */
function editBlockReason(order, graceMs = 0) {

    if (MODE === "view" || role() !== "sales") return "";

    const prefix = String(localStorage.getItem("salesmanPrefix") || localStorage.getItem("prefix") || "").toUpperCase();
    const number = String(order.orderNo || order.partyDetails?.orderNo || "").toUpperCase();

    if (!prefix || !number.startsWith(prefix + "-")) {
        return "Ye order aapka nahi hai, isliye aap ise edit nahi kar sakte.";
    }

    const value = order.savedAt || order.createdAt;
    const created = value?.toMillis ? value.toMillis() : value?.seconds ? value.seconds * 1000 : Date.parse(value) || 0;

    if (!created || Date.now() - created > EDIT_WINDOW_MS + graceMs) {
        return "Order banne ke 1 ghante baad edit band ho jata hai. Badlav ke liye admin se baat karein.";
    }

    return "";
}


/* "With image" orders are priced before GST; normal orders use GST-inclusive rates. */
function gstIsExtra() {
    return currentCollectionName === "products";
}


/* "With image" orders store discounts as rupees plus "5% Off" text; the form needs the percent. */
function discountPercent(order, key) {
    const text = order.categoryDiscountPercents?.[key];
    if (text !== undefined && text !== null) return parseFloat(text) || 0;
    return Number(order.categoryDiscounts?.[key] || (key === "stainlesssteel" && order.categoryDiscounts?.ss) || 0);
}


async function resolveOrderRef() {

    if (!orderId) {
        return null;
    }


    const firstCollection =
        String(source)
            .toLowerCase()
            .includes("product")
            ? "products"
            : "orders";


    const collections =
        firstCollection === "products"

            ? [
                "products",
                "orders"
            ]

            : [
                "orders",
                "products"
            ];


    /* -----------------------------------------------------
       1. TRY FIRESTORE DOCUMENT ID
    ----------------------------------------------------- */

    for (const collectionName of collections) {

        try {

            const ref = db.collection(collectionName).doc(orderId);
            const snap = await ref.get();

            if (snap.exists) {

                return {

                    ref,

                    collectionName,

                    data: snap.data()
                };
            }

        } catch (error) {

            console.warn(
                `Direct lookup failed in ${collectionName}`,
                error
            );
        }

    }


    /* -----------------------------------------------------
       2. TRY ORDER NUMBER FIELDS
    ----------------------------------------------------- */

    const fields = [

        "orderNo",

        "partyDetails.orderNo"
    ];


    for (const collectionName of collections) {

        for (const field of fields) {

            try {

                const snapshot = await db.collection(collectionName)
                    .where(field, "==", orderId)
                    .limit(1)
                    .get();


                if (!snapshot.empty) {

                    const firstDoc =
                        snapshot.docs[0];


                    return {

                        ref: firstDoc.ref,

                        collectionName,

                        data: firstDoc.data()
                    };
                }

            } catch (error) {

                console.warn(
                    `Order lookup failed: ${collectionName}/${field}`,
                    error
                );
            }

        }

    }


    return null;
}


/* =========================================================
   LOAD ORDER
========================================================= */

async function loadOrder() {

    try {

        showLoader(true);


        const result =
            await resolveOrderRef();


        if (!result) {

            showLoader(false);

            alert(navigator.onLine === false
                ? "Internet nahi hai. Order edit karne ke liye internet on karke dobara kholein."
                : "Order not found.");

            window.goBackToOrders();

            return;
        }


        currentOrderRef =
            result.ref;


        currentCollectionName =
            result.collectionName;


        loadedOrderData =
            result.data;


        const blocked = editBlockReason(result.data || {});

        if (blocked) {
            alert(blocked);
            window.goBackToOrders();
            return;
        }


        const o =
            result.data || {};


        const party =
            o.party ||
            o.partyDetails ||
            {};


        /* -------------------------------------------------
           ORDER NUMBER
        -------------------------------------------------- */

        if (els.orderNo) {

            els.orderNo.value =
                o.orderNo ||
                o.partyDetails?.orderNo ||
                orderId ||
                "";


            /*
             * IMPORTANT:
             * ORDER NUMBER CANNOT BE EDITED
             */

            els.orderNo.readOnly =
                true;
        }


        /* -------------------------------------------------
           ORDER DATE
        -------------------------------------------------- */

        if (els.orderDate) {

            els.orderDate.value =
                dateInput(
                    o.orderDate ||
                    o.date ||
                    o.createdAt
                );
        }


        /* -------------------------------------------------
           SALESMAN
        -------------------------------------------------- */

        // The page's own list only has the older names; never lose the order's salesman.
        const bookedBy = o.salesman || o.salesmanName || party.salesman || "";

        if (els.salesman?.options && bookedBy && ![...els.salesman.options].some(x => x.value === bookedBy)) {
            els.salesman.add(new Option(bookedBy, bookedBy));
        }

        if (els.salesman) {

            els.salesman.value =
                o.salesman ||
                o.salesmanName ||
                party.salesman ||
                "";
        }


        /* -------------------------------------------------
           STATUS
        -------------------------------------------------- */

        if (els.status) {

            els.status.value =
                statusNorm(
                    o.status
                );


            previousStatusValue =
                els.status.value;
        }


        window.cancelReason =
            o.cancelRemark ||
            "";


        /* -------------------------------------------------
           PARTY
        -------------------------------------------------- */

        if (els.partyName) {

            els.partyName.value =
                o.partyName ||
                party.name ||
                party.partyName ||
                "";
        }


        if (els.partyType) {

            els.partyType.value =
                o.partyType ||
                party.type ||
                party.partyType ||
                "";
        }


        const transport = String(party.transport || "").trim();
        const saved = o.distributor || o.distributorName || party.distributor || "";
        fillDistributors(saved || (window.PetroUsers?.allDistributors().includes(transport) ? transport : ""));
        window.PetroUsers?.loadDistributorFile().then(() => fillDistributors(els.distributor.value || saved));


        if (els.city) {

            els.city.value =
                o.city ||
                party.city ||
                "";
        }


        if (els.mobile) {

            els.mobile.value =
                o.mobile ||
                party.mobile ||
                party.phone ||
                "";
        }


        if (els.gst) {

            els.gst.value =
                o.gst ||
                party.gst ||
                party.gstNumber ||
                "";
        }


        if (els.address) {

            els.address.value =
                o.address ||
                party.address ||
                "";
        }


        if (els.notes) {

            els.notes.value =
                o.notes ||
                o.remarks ||
                o.remark ||
                party.notes ||
                "";
        }


        /* -------------------------------------------------
           BILLING
        -------------------------------------------------- */

        if (els.freight) {

            els.freight.value =
                Number(
                    o.freight ||
                    o.freightCharges ||
                    0
                );
        }


        if (els.special) {

            els.special.value =
                Number(
                    o.specialDiscount ||
                    0
                );
        }


        if (els.gstPct) {

            els.gstPct.value =
                Number(
                    o.gstPercent ??
                    18
                );
        }


        /* -------------------------------------------------
           DISCOUNTS
        -------------------------------------------------- */

        const hardwareDisc =
            $("hardwareDisc");


        const bathroomDisc =
            $("bathroomDisc");


        const stainlesssteelDisc =
            $("stainlesssteelDisc");


        if (hardwareDisc) {

            hardwareDisc.value = discountPercent(o, "hardware");
        }


        if (bathroomDisc) {

            bathroomDisc.value = discountPercent(o, "bathroom");
        }


        if (stainlesssteelDisc) {

            stainlesssteelDisc.value = discountPercent(o, "stainlesssteel");
        }


        /* -------------------------------------------------
           ITEMS
        -------------------------------------------------- */

        const rawItems =

            o.items ||

            o.cartItems ||

            o.orderItems ||

            o.productList ||

            o.cart ||

            [];


        if (els.items) {

            els.items.innerHTML =
                "";


            if (
                Array.isArray(rawItems) &&
                rawItems.length
            ) {

                rawItems.forEach(item => {

                    window.addItemRow(item);
                });

            } else {

                window.addItemRow({});
            }

        }


        window.calcTotals();


        showLoader(false);


        applyViewMode();
 


    } catch (error) {

        console.error(
            "LOAD ORDER ERROR:",
            error
        );


        showLoader(false);


        alert(
            "Failed to load order. Please check Console."
        );
    }

}


/* =========================================================
   ADD ITEM ROW
========================================================= */

window.addItemRow = function (
    item = {}
) {

    if (!els.items) {
        return;
    }


    const tr =
        document.createElement(
            "tr"
        );


    tr.className =
        "item-row";


    const qty =
        Number(
            item.qty ??
            item.quantity ??
            0
        );


    const rate =
        Number(
            item.rate ??
            item.price ??
            0
        );


    tr.innerHTML = `

        <td data-label="Code">

            <input
                class="code"
                value="${esc(
                    item.code ||
                    item.itemCode ||
                    item.productCode ||
                    ""
                )}"
                placeholder="Code"
            >

        </td>


        <td data-label="Item">

            <input
                class="name"
                value="${esc(
                    item.name ||
                    item.itemName ||
                    item.productName ||
                    ""
                )}"
                placeholder="Item name"
            >

        </td>


        <td data-label="Qty">

            <input
                class="qty"
                type="number"
                min="0"
                value="${qty}"
            >

        </td>


        <td data-label="Unit">

            <select class="unit"></select>

        </td>


        <td data-label="Rate">

            <input
                class="rate"
                type="number"
                readonly
                value="${rate.toFixed(2)}"
            >

        </td>


        <td data-label="Amount">

            <input
                class="total"
                readonly
                value="0.00"
            >

        </td>


        <td>

            <button
                class="remove"
                type="button"
                title="Remove Item"
            >

                <i class="fa-solid fa-trash"></i>

            </button>

        </td>

    `;


    els.items.appendChild(tr);


    const code =
        tr.querySelector(".code");


    const name =
        tr.querySelector(".name");


    const qtyInput =
        tr.querySelector(".qty");


    const unit =
        tr.querySelector(".unit");


    const remove =
        tr.querySelector(".remove");


    /* -----------------------------------------------------
       EVENTS
    ----------------------------------------------------- */

    if (code) {

        code.addEventListener(
            "input",
            () => suggestFor(code)
        );
    }


    if (name) {

        name.addEventListener(
            "input",
            () => suggestFor(name)
        );
    }


    if (qtyInput) {

        qtyInput.addEventListener(
            "input",
            window.calcTotals
        );
    }


    if (unit) {

        unit.addEventListener(
            "change",
            () => {

                populateByCode(
                    tr,
                    code?.value || "",
                    unit.value
                );
            }
        );
    }


    if (remove) {

        remove.addEventListener(
            "click",
            () => {

                tr.remove();

                window.calcTotals();
            }
        );
    }


    /* -----------------------------------------------------
       INITIAL PRODUCT
    ----------------------------------------------------- */

    const itemCode =
        String(
            code?.value ||
            ""
        )
            .trim()
            .toUpperCase();


    if (
        itemCode &&
        window.itemMaster?.[itemCode]
    ) {

        populateByCode(

            tr,

            itemCode,

            item.unit ||
            item.selectedUnit ||
            ""
        );

        // The order keeps the rate it was booked at. Today's rate applies only when
        // the product or its unit is changed.
        const savedUnit = item.unit || item.selectedUnit || "";

        if (rate > 0) {

            if (savedUnit && unit && unit.value !== savedUnit) {
                unit.add(new Option(savedUnit, savedUnit));
                unit.value = savedUnit;
            }

            tr.querySelector(".rate").value = rate.toFixed(2);
        }

    } else if (unit) {

        const selectedUnit =
            item.unit ||
            item.selectedUnit ||
            "-";


        unit.innerHTML =
            `<option value="${esc(selectedUnit)}">${esc(selectedUnit)}</option>`;
    }


    window.calcTotals();
};


/* =========================================================
   POPULATE PRODUCT
========================================================= */

function populateByCode(
    tr,
    code,
    preferredUnit = ""
) {

    if (!tr) {
        return;
    }


    code =
        String(code || "")
            .trim()
            .toUpperCase();


    const product =
        window.itemMaster?.[code];


    if (
        !product ||
        !product.units
    ) {
        return;
    }


    const codeInput =
        tr.querySelector(".code");


    const nameInput =
        tr.querySelector(".name");


    const unitSelect =
        tr.querySelector(".unit");


    const rateInput =
        tr.querySelector(".rate");


    if (!unitSelect) {
        return;
    }


    if (codeInput) {

        codeInput.value =
            code;
    }


    if (nameInput) {

        nameInput.value =
            product.name ||
            "";
    }


    const units =
        Object.keys(
            product.units
        );


    unitSelect.innerHTML =
        units
            .map(unit => {

                return `
                    <option value="${esc(unit)}">
                        ${esc(unit)}
                    </option>
                `;

            })
            .join("");


    let selectedUnit =
        preferredUnit;


    if (
        !selectedUnit ||
        !product.units[selectedUnit]
    ) {

        selectedUnit =
            units[0] ||
            "";
    }


    unitSelect.value =
        selectedUnit;


    if (rateInput) {

        rateInput.value =
            Number(
                product.units?.[selectedUnit]?.rate ||
                0
            )
                .toFixed(2);
    }


    window.calcTotals();
}


/* =========================================================
   CATEGORY DISCOUNT
========================================================= */

function discountFor(code) {

    const product =
        window.itemMaster?.[
            String(code || "")
                .trim()
                .toUpperCase()
        ];


    const category =
        String(
            product?.category ||
            ""
        )
            .toLowerCase()
            .replace(/\s/g, "");


    if (
        category.includes(
            "hardware"
        )
    ) {

        return Number(
            $("hardwareDisc")?.value ||
            0
        );
    }


    if (
        category.includes(
            "bathroom"
        )
    ) {

        return Number(
            $("bathroomDisc")?.value ||
            0
        );
    }


    if (
        category.includes(
            "stainlesssteel"
        ) ||
        category === "ss"
    ) {

        return Number(
            $("stainlesssteelDisc")?.value ||
            0
        );
    }


    return 0;
}


/* =========================================================
   CALCULATIONS
========================================================= */

window.calcTotals = function () {

    let subtotal = 0;


    document
        .querySelectorAll(
            ".item-row"
        )
        .forEach(row => {

            const qty =
                Number(
                    row.querySelector(
                        ".qty"
                    )?.value ||
                    0
                );


            const rate =
                Number(
                    row.querySelector(
                        ".rate"
                    )?.value ||
                    0
                );


            const code =
                row.querySelector(
                    ".code"
                )?.value ||
                "";


            const discount =
                discountFor(code);


            const total =
                qty *
                rate *
                (
                    1 -
                    discount / 100
                );


            const totalInput =
                row.querySelector(
                    ".total"
                );


            if (totalInput) {

                totalInput.value =
                    total.toFixed(2);
            }


            subtotal +=
                total;
        });


    const freight =
        Number(
            els.freight?.value ||
            0
        );


    const specialDiscount =
        Number(
            els.special?.value ||
            0
        );


    const gstPercent =
        Number(
            els.gstPct?.value ||
            0
        );


    const net =
        Math.max(
            0,
            subtotal +
            freight -
            specialDiscount
        );


    // GST is added on top only for "with image" orders. Normal rates already include it.
    const taxable = gstIsExtra() ? net : net / (1 + gstPercent / 100);
    const gstAmount = gstIsExtra() ? net * gstPercent / 100 : net - taxable;
    const grandTotal = taxable + gstAmount;


    if (els.sub) {

        els.sub.value =
            taxable.toFixed(2);
    }


    if (els.gstAmt) {

        els.gstAmt.value =
            gstAmount.toFixed(2);
    }


    if (els.grand) {

        els.grand.value =
            grandTotal.toFixed(2);
    }
};


/* =========================================================
   SAFE CALCULATION EVENTS
========================================================= */

[
    "hardwareDisc",

    "bathroomDisc",

    "stainlesssteelDisc",

    "freight",

    "specialDiscount",

    "gstPercent"

].forEach(id => {

    const element =
        $(id);


    /*
     * IMPORTANT FIX:
     * Missing HTML element will NOT crash JS.
     */

    if (element) {

        element.addEventListener(
            "input",
            window.calcTotals
        );
    }

});


/* =========================================================
   PRODUCT SUGGESTION
========================================================= */

function suggestFor(input) {

    if (
        !input ||
        !els.suggest
    ) {
        return;
    }


    const search =
        input.value
            .trim()
            .toUpperCase();


    els.suggest.innerHTML =
        "";


    if (
        !search ||
        !window.itemMaster
    ) {

        els.suggest.style.display =
            "none";

        return;
    }


    const results =
        Object
            .entries(
                window.itemMaster
            )

            .filter(
                ([code, item]) =>

                    code
                        .toUpperCase()
                        .startsWith(
                            search
                        )

                    ||

                    String(
                        item?.name ||
                        ""
                    )
                        .toUpperCase()
                        .includes(
                            search
                        )
            )

            .slice(
                0,
                25
            );


    if (!results.length) {

        els.suggest.style.display =
            "none";

        return;
    }


    results.forEach(
        ([code, item]) => {

            const option =
                document.createElement(
                    "div"
                );


            option.className =
                "opt";


            option.innerHTML = `

                <b>
                    ${esc(code)}
                </b>

                —

                ${esc(
                    item?.name ||
                    ""
                )}

            `;


            option.addEventListener(
                "click",
                () => {

                    populateByCode(

                        input.closest("tr"),

                        code
                    );


                    els.suggest.style.display =
                        "none";
                }
            );


            els.suggest.appendChild(
                option
            );
        }
    );


    const rect =
        input.getBoundingClientRect();


    els.suggest.style.left =
        (
            rect.left +
            window.scrollX
        ) + "px";


    els.suggest.style.top =
        (
            rect.bottom +
            window.scrollY
        ) + "px";


    els.suggest.style.width =
        Math.max(
            rect.width,
            300
        ) + "px";


    els.suggest.style.display =
        "block";
}


/* =========================================================
   CLOSE SUGGESTION
========================================================= */

document.addEventListener(
    "click",
    event => {

        if (!els.suggest) {
            return;
        }


        if (
            !event.target.closest(
                "#suggestBox"
            )

            &&

            !event.target.classList.contains(
                "code"
            )

            &&

            !event.target.classList.contains(
                "name"
            )
        ) {

            els.suggest.style.display =
                "none";
        }

    }
);


/* =========================================================
   STATUS EVENTS
========================================================= */

if (els.status) {

    els.status.addEventListener(
        "focus",
        () => {

            previousStatusValue =
                els.status.value ||
                "Pending";
        }
    );


    els.status.addEventListener(
        "change",
        () => {

            if (
                [
                    "Cancelled",
                    "Hold"
                ]
                    .includes(
                        els.status.value
                    )
            ) {

                if (
                    !window.cancelReason
                ) {

                    openReason();
                }

            } else {

                window.cancelReason =
                    "";
            }

        }
    );
}


/* =========================================================
   REASON POPUP
========================================================= */

function openReason() {

    if (
        !els.reasonModal ||
        !els.reason
    ) {
        return;
    }


    const title =
        $("reasonTitle");


    if (title) {

        title.textContent =
            els.status?.value ===
            "Hold"

                ? "Hold Reason"

                : "Cancellation Reason";
    }


    els.reason.value =
        window.cancelReason ||
        "";


    els.reasonModal.style.display =
        "flex";


    setTimeout(
        () => {

            els.reason.focus();

        },
        50
    );
}


/* =========================================================
   CLOSE REASON
========================================================= */

window.closeCancelPopup =
function () {

    if (els.reasonModal) {

        els.reasonModal.style.display =
            "none";
    }


    if (els.status) {

        els.status.value =
            previousStatusValue ||
            "Pending";
    }


    window.cancelReason =
        "";
};


/* =========================================================
   CONFIRM REASON
========================================================= */

window.confirmCancelRemark =
function () {

    if (!els.reason) {
        return;
    }


    const value =
        els.reason.value
            .trim();


    if (!value) {

        alert(
            "Please enter reason."
        );

        return;
    }


    window.cancelReason =
        value;


    previousStatusValue =
        els.status?.value ||
        "Pending";


    if (els.reasonModal) {

        els.reasonModal.style.display =
            "none";
    }
};


/* =========================================================
   UPDATE ORDER
========================================================= */

window.updateOrder =
async function () {

    if (
        MODE === "view"
    ) {

        alert(
            "This order is in view mode."
        );

        return;
    }


    if (!currentOrderRef) {

        alert(
            "Order reference not found."
        );

        return;
    }


    if (
        !els.partyName ||
        !els.partyName.value.trim()
    ) {

        alert(
            "Party Name required."
        );


        els.partyName?.focus();

        return;
    }

    if (els.partyType?.value === "Secondary" && els.distributor && !els.distributor.value && els.distributor.options.length > 1) {
        alert("Please select a distributor for a Secondary order.");
        els.distributor.focus();
        return;
    }


    if (
        els.status &&
        [
            "Cancelled",
            "Hold"
        ].includes(
            els.status.value
        )

        &&

        !window.cancelReason.trim()
    ) {

        openReason();

        return;
    }


    const blocked = editBlockReason(loadedOrderData || {}, SAVE_GRACE_MS);

    if (blocked) {
        alert(blocked);
        return;
    }


    /* -----------------------------------------------------
       ITEMS
    ----------------------------------------------------- */

    const items =
        [
            ...document.querySelectorAll(
                ".item-row"
            )
        ]

            .map(row => {

                return {

                    code:
                        row.querySelector(
                            ".code"
                        )
                            ?.value
                            .trim()
                            .toUpperCase() ||
                        "",


                    name:
                        row.querySelector(
                            ".name"
                        )
                            ?.value
                            .trim() ||
                        "",


                    qty:
                        Number(
                            row.querySelector(
                                ".qty"
                            )
                                ?.value ||
                            0
                        ),


                    unit:
                        row.querySelector(
                            ".unit"
                        )
                            ?.value ||
                        "",


                    rate:
                        Number(
                            row.querySelector(
                                ".rate"
                            )
                                ?.value ||
                            0
                        ),


                    amount:
                        Number(
                            row.querySelector(
                                ".total"
                            )
                                ?.value ||
                            0
                        )
                };

            })

            .filter(
                item =>
                    item.code ||
                item.name
            );


    if (items.some(item => !(item.qty > 0))) {
        alert("Har product ki quantity 0 se zyada honi chahiye.");
        return;
    }


    if (!items.length) {

        alert(
            "At least 1 item required."
        );

        return;
    }


    const updateBtn =
        $("updateBtn");


    if (updateBtn) {

        updateBtn.disabled =
            true;


        updateBtn.innerHTML = `

            <i class="fa-solid fa-spinner fa-spin"></i>

            Updating...

        `;
    }


    try {

        /* -------------------------------------------------
           PARTY PAYLOAD
        -------------------------------------------------- */

        const party = {

            name:
                els.partyName?.value.trim() ||
                "",


            partyName:
                els.partyName?.value.trim() ||
                "",


            mobile:
                els.mobile?.value.trim() ||
                "",


            address:
                els.address?.value.trim() ||
                "",


            state: (() => {
                const old = loadedOrderData?.party || loadedOrderData?.partyDetails || {}, city = els.city?.value.trim() || "";
                return els.city?.dataset.state || window.PetroCity?.stateOf(city) || (city && city === String(old.city || "").trim() ? old.state || "" : "");
            })(),


            city:
                els.city?.value.trim() ||
                "",


            gst:
                els.gst?.value.trim() ||
                "",


            type:
                els.partyType?.value ||
                "",


            partyType:
                els.partyType?.value ||
                "",


            distributor:
                els.partyType?.value === "Primary"
                    ? ""
                    : els.distributor?.value.trim() || ""
        };


        /* -------------------------------------------------
           UPDATE PAYLOAD
        -------------------------------------------------- */

        const payload = {

            status:
                els.status?.value ||
                "Pending",


            cancelRemark:
                [
                    "Cancelled",
                    "Hold"
                ]
                    .includes(
                        els.status?.value
                    )

                    ? window.cancelReason.trim()

                    : "",


            orderDate:
                els.orderDate?.value ||
                "",


            salesman:
                els.salesman?.value.trim() ||
                loadedOrderData?.salesman ||
                loadedOrderData?.partyDetails?.salesman ||
                "",


            notes:
                els.notes?.value.trim() ||
                "",


            remarks:
                els.notes?.value.trim() ||
                "",


            party,

            // Merge: image orders keep their order number and date only in here.
            partyDetails: {
                ...(loadedOrderData?.partyDetails || {}),
                ...party,
                notes: els.notes?.value.trim() || ""
            },


            partyName:
                party.name,


            mobile:
                party.mobile,


            address:
                party.address,


            city:
                party.city,


            gst:
                party.gst,


            partyType:
                party.type,


            distributor:
                party.distributor,


            /*
             * ORDER NUMBER INTENTIONALLY
             * NOT UPDATED.
             *
             * This protects the original Order No.
             */


            items,

            cartItems:
                items,

            orderItems:
                items,


            categoryDiscounts: {

                hardware:
                    Number(
                        $("hardwareDisc")
                            ?.value ||
                        0
                    ),


                bathroom:
                    Number(
                        $("bathroomDisc")
                            ?.value ||
                        0
                    ),


                stainlesssteel:
                    Number(
                        $("stainlesssteelDisc")
                            ?.value ||
                        0
                    )
            },


            freight:
                Number(
                    els.freight?.value ||
                    0
                ),


            specialDiscount:
                Number(
                    els.special?.value ||
                    0
                ),


            gstPercent:
                Number(
                    els.gstPct?.value ||
                    0
                ),


            subTotal:
                Number(
                    els.sub?.value ||
                    0
                ),


            gstAmount:
                Number(
                    els.gstAmt?.value ||
                    0
                ),


            grandTotal:
                Number(
                    els.grand?.value ||
                    0
                )
        };


        if (loadedOrderData?.categoryDiscountPercents) {
            payload.categoryDiscountPercents = Object.fromEntries(
                Object.entries(payload.categoryDiscounts).map(([key, value]) => [key, value + "% Off"])
            );
        }


        /* -------------------------------------------------
           FIRESTORE UPDATE
        -------------------------------------------------- */
        /* -------------------------------------------------
           ACTIVITY LOG
        -------------------------------------------------- */

        const before = loadedOrderData || {};
        const beforeParty = before.party || before.partyDetails || {};
        const num = (v) => Math.round(Number(v || 0) * 100) / 100;
        const editChanges = [];
        const pushChange = (field, from, to) => {
            if (String(from ?? "") !== String(to ?? "")) {
                editChanges.push({ field, from: from === "" || from == null ? "—" : from, to: to === "" || to == null ? "—" : to });
            }
        };
        pushChange("Status", before.status || "Pending", payload.status);
        pushChange("Party", before.partyName || beforeParty.name || "", payload.partyName || "");
        pushChange("Mobile", before.mobile || beforeParty.mobile || "", payload.mobile || "");
        pushChange("City", before.city || beforeParty.city || "", payload.city || "");
        pushChange("Grand total (₹)", num(before.grandTotal), num(payload.grandTotal));
        pushChange("Items", (before.items || before.cartItems || []).length, (payload.items || []).length);
        pushChange("Freight (₹)", num(before.freight), num(payload.freight));
        pushChange("Special discount", num(before.specialDiscount), num(payload.specialDiscount));
        pushChange("Notes", before.notes || before.remarks || "", payload.notes || "");
        if (payload.cancelRemark) pushChange("Hold/Cancel reason", before.cancelRemark || "", payload.cancelRemark);

        const statusChange = editChanges.find(c => c.field === "Status");
        const number = els.orderNo?.value || orderId;

        const saved = await window.PetroOrderQueue.submit({
            op: "update",
            collection: currentCollectionName,
            docId: currentOrderRef.id,
            base: window.PetroOrderQueue.version(before),
            data: payload,
            label: `${number} · ${payload.partyName}`,
            activity: {
                orderNo: number,
                source: currentCollectionName,
                action: "updated",
                title: statusChange
                    ? `Order edited · Status ${statusChange.from} → ${statusChange.to}`
                    : "Order edited",
                message: `${userName()} updated order ${number}` +
                    (editChanges.length ? ` (${editChanges.map(c => c.field).join(", ")})` : " (no field changed)"),
                details: {
                    changes: editChanges,
                    party: payload.partyName || "",
                    grandTotal: payload.grandTotal,
                    reason: payload.cancelRemark || ""
                }
            }
        });


        alert(saved.synced
            ? "Order Updated Successfully!"
            : "Badlav phone me save ho gaya. Internet aate hi apne aap server par chala jayega.");


        window.goBackToOrders();


    } catch (error) {

        console.error(
            "UPDATE ORDER ERROR:",
            error
        );


        alert("Order update nahi hua: " + (error?.message || "dobara koshish karein."));


    } finally {

        if (updateBtn) {

            updateBtn.disabled =
                false;


            updateBtn.innerHTML = `

                <i class="fa-solid fa-floppy-disk"></i>

                Update Order

            `;
        }

    }

};


/* =========================================================
   VIEW MODE
========================================================= */

function applyViewMode() {

    if (
        MODE !== "view" ||
        !els.editArea
    ) {
        return;
    }


    els.editArea

        .querySelectorAll(
            "input, select, textarea"
        )

        .forEach(element => {

            element.disabled =
                true;
        });


    const updateBtn =
        $("updateBtn");


    if (updateBtn) {

        updateBtn.style.display =
            "none";
    }
}


/* =========================================================
   ADMIN NAME
========================================================= */

const adminNameEl =
    $("adminName");


if (adminNameEl) {

    adminNameEl.textContent =
        userName();
}


/* =========================================================
   DARK MODE
========================================================= */

const darkBtn =
    $("darkBtn");


if (darkBtn) {

    darkBtn.addEventListener(
        "click",
        () => {

            document.body
                .classList
                .toggle(
                    "dark"
                );


            localStorage.setItem(

                "petro_dark",

                document.body
                    .classList
                    .contains(
                        "dark"
                    )

                    ? "true"

                    : "false"
            );

        }
    );
}


if (
    localStorage.getItem(
        "petro_dark"
    ) === "true"
) {

    document.body
        .classList
        .add(
            "dark"
        );
}


/* =========================================================
   START PAGE
========================================================= */

if (!orderId) {

    showLoader(false);


    alert(
        "Invalid Order ID."
    );


    window.goBackToOrders();


} else {

    loadOrder();
}