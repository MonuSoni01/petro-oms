/* =========================================================
   PETRO INDUSTECH - SALES TEAM VISIT EOD FORM
   v9 Core-First Sync + Separate Media Queue + Auto Recovery
========================================================= */

"use strict";

/* =========================
   CONFIG
========================= */
const STORAGE_KEY = "petro_visit_form_draft_v8";
const DB_NAME = "petro_sales_eod_db";
const DB_VERSION = 3;
const QUEUE_STORE = "submission_queue";
const HISTORY_STORE = "submission_history";
const ATTACHMENT_STORE = "attachment_queue";
const MAX_OPTIONAL_FILE_MB = 10;
const FETCH_TIMEOUT_MS = 45000;
// Keep the user on the form for a short foreground submit window.
// This prevents mobile navigation from aborting image uploads before they even start.
const FOREGROUND_SYNC_TIMEOUT_MS = 12000;
// Image compression gets a short chance only. If Android cannot decode/compress,
// we immediately fall back to the original file bytes instead of blocking submit.
const IMAGE_COMPRESSION_TIMEOUT_MS = 8000;
const ATTACHMENT_FETCH_TIMEOUT_MS = 90000;
const QUEUE_RETRY_BASE_MS = 5000;
const FAILED_VISIBLE_AFTER_ATTEMPTS = 3;
const WEB_APP_URL = window.PETRO_CONFIG?.WEB_APP_URL || "";

/* =========================
   GLOBAL STATE
========================= */
let gpsLat = "";
let gpsLng = "";
let gpsAccuracy = "";
let gpsWatchId = null;
let queueProcessing = false;
let attachmentProcessing = false;
let dbPromise = null;
let saveDraftTimer = null;
let salesTeamConfig = { leadOwners: [], leadManagers: [] };
let cityStateMap = new Map();

/* =========================
   START
========================= */
document.addEventListener("DOMContentLoaded", init);

/* Other sales pages load this file only to send visits that were saved offline. */
function startBackgroundSync() {
    if (!window.PetroSession?.sales() || !WEB_APP_URL) return;
    const run = () => { processQueue({}); processAttachmentQueue({}); };
    run();
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") run(); });
    window.setInterval(run, 15000);
}

/* Salesman login: Lead Manager is always the signed-in person. Lead Owner stays editable. */
function lockLeadManager(els) {
    if (!window.PetroSession?.sales() || window.PetroSession.admin() || !els.leadManager) return false;
    const me = loggedVisitName();
    if (!me) return false;
    const select = els.leadManager;
    if (select.options.length !== 1 || select.value !== me) {
        select.replaceChildren(new Option(me, me, true, true)); // also survives form.reset()
    }
    select.classList.add("is-locked");
    select.title = "Login wale salesman ka naam. Ise badla nahi ja sakta.";
    removeError(select);
    return true;
}

function loggedVisitName() {
    const me = String(window.PetroSession?.name() || "").trim();
    return me && window.PetroTeamTargets && salesTeamConfig.records
        ? PetroTeamTargets.canonical(salesTeamConfig.records, me) : me;
}

/* Admin disabled this person in Users & Team > Visit Team */
function visitUserDisabled(name) {
    return (salesTeamConfig.records || []).some(r =>
        normalizePersonName(r.name) === normalizePersonName(name) && r.status !== "active");
}

async function init() {
    const form = document.getElementById("visitForm");
    if (!form) return startBackgroundSync();

    const els = {
        form,
        message: document.getElementById("formMessage"),
        submit: document.querySelector(".visit-submit"),
        newVisit: document.getElementById("newVisitBtn"),
        hardRefresh: document.getElementById("hardRefreshBtn"),
        syncStatus: document.getElementById("syncStatus"),
        selfieInput: document.getElementById("selfieInput"),
        selfieBox: document.getElementById("selfieBox"),
        orderSelect: document.getElementById("orderReceived"),
        orderPhotoField: document.getElementById("orderPhotoField"),
        orderPhotoInput: document.getElementById("orderPhoto"),
        orderPhotoBox: document.getElementById("orderPhotoBox"),
        orderAmountField: document.getElementById("orderAmountField"),
        orderAmountInput: document.getElementById("orderAmount"),
        latitudeInput: document.getElementById("latitude"),
        longitudeInput: document.getElementById("longitude"),
        mobile: form.elements.mobile,
        date: form.elements.date,
        city: form.elements.city,
        state: form.elements.state,
        leadOwner: form.elements.leadOwner,
        leadManager: form.elements.leadManager,
        citySuggestions: document.getElementById("citySuggestions")
    };

    // Exact required rule: selfie, order file and remark are NOT mandatory.
    enforceRequiredRules(els);

    // Team + location masters are editable JSON files.
    await loadPeopleDropdowns(els);
    await loadCityStateMaster(els);

    loadDraft(form);
    startWithToday(els);
    prefillLoggedVisitUser(els);
    applyOwnerManagerAutomation(els);
    applyCityStateAutomation(els);
    toggleOrderFields(els);
    bindFieldEvents(els);
    bindCustomerLookup(els);
    bindFileEvents(els);
    bindActionButtons(els);
    bindSubmit(els);

    startSilentLocationTracking(els);
    checkTodayOrder(els);

    window.addEventListener("online", () => { processQueue(els); processAttachmentQueue(els); });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") { processQueue(els); processAttachmentQueue(els); }
    });

    // Keep background sync alive while the page is open.
    window.setInterval(() => { processQueue(els); processAttachmentQueue(els); }, 15000);

    updateSyncStatus(els);
    processQueue(els);
    processAttachmentQueue(els);
}

/* =========================================================
   REQUIRED RULES
========================================================= */
function enforceRequiredRules(els) {
    const requiredNames = [
        "date",
        "companyName",
        "mobile",
        "city",
        "state",
        "customerSalesType",
        "customerDetails",
        "leadOwner",
        "leadManager",
        "orderReceived"
    ];

    Array.from(els.form.elements).forEach((field) => {
        if (!field || !field.name) return;
        field.required = requiredNames.includes(field.name);
    });

    if (els.selfieInput) els.selfieInput.required = false;
    if (els.orderPhotoInput) els.orderPhotoInput.required = false;
    if (els.form.elements.remark) els.form.elements.remark.required = false;
    if (els.orderAmountInput) els.orderAmountInput.required = false;
}

/* =========================================================
   SALES TEAM MASTER
   Managed through Users & Team; JSON is the offline/bootstrap fallback.
   - manager name
   - dailyTarget
   - districts
   - aliases
   - leadOwner -> manager relation
========================================================= */
async function loadPeopleDropdowns(els) {
    const ownerSelect = els.form.elements.leadOwner;
    const managerSelect = els.form.elements.leadManager;

    const fallbackConfig = {
        leadOwners: [
            { name: "Sonia", manager: "" },
            { name: "Tamanna", manager: "" },
            { name: "Julie", manager: "" },
            { name: "Neha", manager: "" },
            { name: "Sahiba", manager: "" },
            { name: "Ankit Kalra", manager: "Ankit Kalra" },
            { name: "Amit Soni", manager: "Amit Soni" },
            { name: "Vivek Srivastava", manager: "Vivek Srivastava" },
            { name: "Rup Ranjan Bora", manager: "Rup Ranjan Bora" },
            { name: "Sariya Murtuza", manager: "Sariya Murtuza" },
            { name: "Shubham Singh", manager: "Shubham Singh" },
            { name: "Sumanta Kumar", manager: "Sumanta Kumar" },
            { name: "Parmeshwar Kumar", manager: "Parmeshwar Kumar" }
        ],
        leadManagers: [
    { name: "Shubham Singh", dailyTarget: 16, aliases: ["shubham singh", "shubhamsingh"] },
    { 
        name: "Ankit Kalra", 
        dailyTarget: 12, 
        aliases: ["ankit kalra", "ankit"] 
    },

    { 
        name: "Amit Soni", 
        dailyTarget: 12, 
        aliases: ["amit soni", "amit"] 
    },

    { 
        name: "Vivek Srivastava", 
        dailyTarget: 12, 
        aliases: ["vivek srivastava", "vivek"] 
    },

    { 
        name: "Rup Ranjan Bora", 
        dailyTarget: 12, 
        aliases: ["rup ranjan bora", "rup"] 
    },

    { 
        name: "Sariya Murtuza", 
        dailyTarget: 20, 
        aliases: ["sariya murtuza", "sariya"] 
    },

    { name: "Parmeshwar Kumar", dailyTarget: 20, aliases: ["parmeshwar kumar", "parmeshwar", "parmeshworkumar"] },

    { 
        name: "Sumanta Kumar", 
        dailyTarget: 20, 
        aliases: [
            "sumanta kumar",
            "sumantakumar",
            "sumanta"
        ] 
    }
]
    };

    salesTeamConfig = await fetchSalesTeamConfig(fallbackConfig);
    const owners = salesTeamConfig.leadOwners.map(item => item.name).filter(Boolean);
    const managers = salesTeamConfig.leadManagers.map(item => item.name).filter(Boolean);

    fillPeopleSelect(ownerSelect, owners, "Select Lead Owner");
    fillPeopleSelect(managerSelect, managers, "Select Lead Manager");
}

/* A salesman whose login is disabled in Users & Team is also off the visit form.
   Old visits and all reports keep the name; only the form lists change. */
async function withoutDisabledLogins(records) {
    if (!window.PetroUsers) return records;
    try {
        await withTimeout(PetroUsers.loadSalesmen(), 5000, "team timeout");
    } catch (_) { /* offline: use the list saved on this phone */ }
    const off = new Set(PetroUsers.salesmen().filter(u => u.status !== "active").map(u => normalizePersonName(u.name)));
    const known = new Set(records.flatMap(r => [r.name, ...(r.aliases || [])]).map(normalizePersonName));
    // A salesman added in Users & Team shows here even without a separate visit-team entry.
    const extra = PetroUsers.isManaged() ? PetroUsers.activeSalesmen().filter(u => !known.has(normalizePersonName(u.name)))
        .map(u => ({ name: u.name, owner: true, manager: true, assignedManager: "", dailyTarget: 0, aliases: [], status: "active" })) : [];
    return [...records.map(r => off.has(normalizePersonName(r.name)) ? { ...r, status: "disabled" } : r), ...extra];
}

async function fetchSalesTeamConfig(fallback) {
    if (window.PetroTeamTargets) {
        try {
            const state = await PetroTeamTargets.load();
            const notice=document.getElementById("visitTeamNotice");
            if (notice) { notice.style.display=state.stale?"block":"none";notice.textContent=state.stale?"Using saved/default visit team; refresh when online.":""; }
            if (state.stale) console.warn("Using saved/default visit team while Firestore is unavailable.");
            return PetroTeamTargets.toConfig(await withoutDisabledLogins(state.records));
        } catch (err) { console.warn("Visit roster unavailable; falling back to bundled team",err); }
    }
    const url = window.PETRO_CONFIG?.SALES_TEAM_JSON || "data/sales-team.json";
    try {
        const joiner = String(url).includes("?") ? "&" : "?";
        const response = await fetch(`${url}${joiner}v=${Date.now()}`, { method: "GET", cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const json = await response.json();
        if (!Array.isArray(json?.leadOwners) || !Array.isArray(json?.leadManagers)) throw new Error("Invalid team master");

        const leadOwners = json.leadOwners.filter(item => item?.status !== "disabled").map(item => {
            if (typeof item === "string") return { name: item.trim(), manager: "" };
            return { name: String(item?.name || "").trim(), manager: String(item?.manager || "").trim() };
        }).filter(item => item.name);

        const leadManagers = json.leadManagers.filter(item => item?.status !== "disabled").map(item => ({
            name: String(typeof item === "string" ? item : item?.name || "").trim(),
            dailyTarget: Number(typeof item === "object" ? item?.dailyTarget || 0 : 0),
            districts: Array.isArray(item?.districts) ? item.districts.map(String) : [],
            aliases: Array.isArray(item?.aliases) ? item.aliases.map(String) : []
        })).filter(item => item.name);

        if (!leadOwners.length || !leadManagers.length) throw new Error("Empty team master");
        return { leadOwners, leadManagers };
    } catch (_) {
        return fallback;
    }
}

function fillPeopleSelect(select, names, placeholder) {
    if (!select) return;
    const current = String(select.value || "");
    select.innerHTML = "";
    const placeholderOption = document.createElement("option");
    placeholderOption.value = "";
    placeholderOption.disabled = true;
    placeholderOption.textContent = placeholder;
    select.appendChild(placeholderOption);

    [...new Set(names)].forEach(name => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        select.appendChild(option);
    });

    if (current && names.includes(current)) select.value = current;
    else { select.value = ""; placeholderOption.selected = true; }
}

/* =========================================================
   CUSTOMER LOOKUP (v4)
   Customer Details first:
   - Existing: type mobile digits (or company name) → suggestions from the
     customer directory (all visit-sheet customers + your own orders).
     Pick one → mobile, company, city, state, Primary/Secondary filled.
   - New: enter the number; if it already exists you are warned and can
     use the saved customer instead of typing everything again.
   - Nothing chosen yet: a full known number switches to Existing + fills.
   Directory comes from the cached visit download — no extra API calls.
========================================================= */
let autoCustomerValues=new Map();
function bindCustomerLookup(els){
 if(!window.PetroSession?.sales()||!window.PetroSalesVisits)return;
 const PSV=window.PetroSalesVisits, f=els.form.elements, status=document.getElementById('customerLookupStatus');
 const det=f.customerDetails, mobile=els.mobile, company=f.companyName;
 let dirReady=PSV.directory().length>0, loading=null;
 const warm=()=>{if(dirReady||loading)return loading;loading=PSV.ensureDirectory().then(d=>{dirReady=d.length>0;loading=null;return d}).catch(()=>{loading=null;return []});return loading};
 warm();
 const esc=t=>String(t??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const say=(html,kind='')=>{status.className='lookup-status'+(kind?' is-'+kind:'');status.innerHTML=html};
 const clearAuto=()=>{for(const [key,value] of autoCustomerValues){const x=f[key];if(x&&x.value===value){x.value='';if(x.tagName==='SELECT'){const ph=[...x.options].find(o=>o.disabled&&!o.value);if(ph)ph.selected=true}}}autoCustomerValues.clear()};
 const fill=(key,value)=>{const x=f[key];if(!x||!value)return;if(x.tagName==='SELECT'){const o=[...x.options].find(o=>o.value&&String(o.value).toLowerCase()===String(value).toLowerCase());if(!o)return;value=o.value}if(!x.value||autoCustomerValues.has(key)||x.value===value){x.value=value;autoCustomerValues.set(key,value);removeError(x)}};
 const box=input=>{const field=input.closest('.visit-field');field.classList.add('has-suggest');const ul=document.createElement('div');ul.className='pv-suggest';ul.hidden=true;ul.setAttribute('role','listbox');field.appendChild(ul);return ul};
 const boxM=box(mobile), boxC=box(company);
 const hide=()=>{boxM.hidden=true;boxC.hidden=true};
 const summary=c=>[c.city,c.state].filter(Boolean).join(', ')+((c.visits||c.orders)?' · '+[c.visits?c.visits+' visit'+(c.visits>1?'s':''):'',c.orders?c.orders+' order'+(c.orders>1?'s':''):''].filter(Boolean).join(', '):'');
 function apply(c){
  clearAuto();
  mobile.value=c.phone;removeError(mobile);
  det.value='Existing';removeError(det);
  fill('companyName',c.name);fill('city',c.city);
  applyCityStateAutomation(els);fill('state',c.state);fill('customerSalesType',c.type);
  prefillLoggedVisitUser(els);applyOwnerManagerAutomation(els);
  hide();
  say('<i class="fa-solid fa-circle-check"></i> Existing customer: <b>'+esc(c.name)+'</b>'+(summary(c)?' · '+esc(summary(c)):'')+'. Details filled.','ok');
  scheduleDraftSave(els.form);
    checkTodayOrder(els);
 }
 function render(ul,list){
  if(!list.length){ul.hidden=true;return}
  ul.innerHTML=list.map((c,i)=>'<button type="button" role="option" data-i="'+i+'"><b>'+esc(c.name)+'</b><small>'+esc(c.phone)+(summary(c)?' · '+esc(summary(c)):'')+'</small></button>').join('');
  ul._list=list;ul.hidden=false;
 }
 [boxM,boxC].forEach(ul=>{
  ul.addEventListener('pointerdown',e=>e.preventDefault()); // keep focus, avoid blur-before-click
  ul.addEventListener('click',e=>{const b=e.target.closest('[data-i]');if(b&&ul._list)apply(ul._list[Number(b.dataset.i)])});
 });
 function onMobile(){
  const digits=mobile.value.replace(/\D/g,'').slice(0,10);
  if(mobile.value!==digits)mobile.value=digits;
  const mode=det.value; // '', 'New', 'Existing'
  if(!digits){hide();say('');return}
  if(!dirReady){warm()?.then(()=>{if(mobile.value===digits)onMobile()});if(mode==='Existing')say('<i class="fa-solid fa-spinner fa-spin"></i> Loading customer list…');}
  const exact=digits.length===10?PSV.directory().find(c=>c.phone===digits):null;
  if(digits.length===10){
   boxM.hidden=true;
   if(exact){
    if(mode==='New'){say('<i class="fa-solid fa-triangle-exclamation"></i> Ye number pehle se saved hai: <b>'+esc(exact.name)+'</b>'+(exact.city?' ('+esc(exact.city)+')':'')+'. <button type="button" class="pv-use-existing">Use saved customer</button>','warn');status.querySelector('.pv-use-existing').onclick=()=>apply(exact);}
    else if(!autoCustomerValues.size||f.companyName.value!==exact.name)apply(exact);
   }else if(dirReady){
    if(mode==='Existing')say('<i class="fa-solid fa-circle-info"></i> Is number se koi customer nahi mila. Number check karein ya Customer Details me <b>New</b> chunein.','warn');
    else{if(!mode){det.value='New';autoCustomerValues.set('customerDetails','New')}say('<i class="fa-solid fa-user-plus"></i> New customer — baaki details bharein.','info')}
   }
   return;
  }
  if(mode==='New'){boxM.hidden=true;say('');return}
  if(digits.length>=3&&dirReady){const list=PSV.searchCustomers(digits,8);render(boxM,list);say(list.length?'':'<i class="fa-solid fa-circle-info"></i> Koi match nahi. Poora number likhein.')}
  else{boxM.hidden=true;if(mode==='Existing'&&dirReady)say('Mobile number ke 3+ digit likhein — saved customers dikhenge.')}
 }
 function onCompany(){
  if(det.value!=='Existing'||autoCustomerValues.get('companyName')===company.value){boxC.hidden=true;return}
  const q=company.value.trim();
  if(q.length<2||!dirReady){boxC.hidden=true;return}
  render(boxC,PSV.searchCustomers(q,8));
 }
 mobile.addEventListener('input',()=>{if(autoCustomerValues.has('companyName')&&mobile.value.replace(/\D/g,'').length<10){clearAuto()}onMobile()});
 mobile.addEventListener('focus',()=>{if(det.value==='Existing'&&mobile.value.length>=3&&mobile.value.length<10)onMobile()});
 company.addEventListener('input',onCompany);
 [mobile,company].forEach(x=>x.addEventListener('blur',()=>setTimeout(hide,150)));
 det.addEventListener('change',()=>{
  autoCustomerValues.delete('customerDetails');
  if(det.value==='New'){
   if(autoCustomerValues.has('companyName')){const keep=mobile.value;clearAuto();mobile.value=keep}
   mobile.placeholder='New customer mobile (10 digit)';company.placeholder='Enter company or shop name';
   say('');onMobile();
  }else if(det.value==='Existing'){
   mobile.placeholder='Mobile no. likhein — customer search';company.placeholder='Ya company naam se search karein';
   warm();
   if(mobile.value)onMobile();else{say('Mobile number likhna shuru karein — saved customers dikhenge.');setTimeout(()=>mobile.focus(),50)}
  }
 });
 els.form.addEventListener('reset',()=>{autoCustomerValues.clear();hide();say('');mobile.placeholder='10-digit number';company.placeholder='Enter company or shop name'});
 if(mobile.value.replace(/\D/g,'').length===10)onMobile();
}
function prefillLoggedVisitUser(els) {
  if(!window.PetroSession?.sales()) return;
  lockLeadManager(els);
  const me=loggedVisitName();
  if(!me||!els.leadOwner)return;
  const options=Array.from(els.leadOwner.options);
  const known=(salesTeamConfig.records||[]).some(r=>normalizePersonName(r.name)===normalizePersonName(me));
  // New salesman not yet in the visit roster: still selectable. Roster people keep their roster role.
  if(!options.some(o=>o.value===me)&&!known) els.leadOwner.add(new Option(me,me));
  if(!els.leadOwner.value&&Array.from(els.leadOwner.options).some(o=>o.value===me)) els.leadOwner.value=me;
}

function applyOwnerManagerAutomation(els) {
    if (lockLeadManager(els)) return;
    if (!els.leadOwner || !els.leadManager) return;
    const ownerName = String(els.leadOwner.value || "").trim();
    if (!ownerName) return;

    const owner = salesTeamConfig.leadOwners.find(item => normalizePersonName(item.name) === normalizePersonName(ownerName));
    let managerName = String(owner?.manager || "").trim();

    // If the Lead Owner itself is an ASM/manager, automatically use the same manager.
    if (!managerName) {
        const directManager = salesTeamConfig.leadManagers.find(item => {
            const names = [item.name, ...(item.aliases || [])];
            return names.some(name => normalizePersonName(name) === normalizePersonName(ownerName));
        });
        if (directManager) managerName = directManager.name;
    }

    if (managerName && Array.from(els.leadManager.options).some(opt => opt.value === managerName)) {
        els.leadManager.value = managerName;
        removeError(els.leadManager);
        scheduleDraftSave(els.form);
    }
}

function normalizePersonName(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/* =========================================================
   CITY -> STATE MASTER
   Known cities auto-fill State; unlisted cities still allow
   manual State selection, so offline field work never blocks.
========================================================= */
async function loadCityStateMaster(els) {
    const url = window.PETRO_CONFIG?.CITY_STATE_JSON || "data/city-state.json";
    try {
        const joiner = String(url).includes("?") ? "&" : "?";
        const response = await fetch(`${url}${joiner}v=${Date.now()}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const json = await response.json();
        const cities = Array.isArray(json) ? json : json?.cities;
        if (!Array.isArray(cities)) return;

        cityStateMap = new Map();
        cities.forEach(item => {
            const city = String(item?.city || "").trim();
            const state = String(item?.state || "").trim();
            if (!city || !state) return;
            cityStateMap.set(normalizeCity(city), { city, state });
        });
    } catch (_) {
        cityStateMap = new Map();
    }
}

function applyCityStateAutomation(els) {
    if (!els.city || !els.state) return;
    const found = window.PetroCity?.stateOf(els.city.value);
    const match = cityStateMap.get(normalizeCity(els.city.value)) || (found ? { state: found } : null);
    if (!match) {
        // The state of the earlier city must not stay on a city we do not know. A state chosen by hand is kept.
        if (els.state.dataset.auto && els.state.value === els.state.dataset.auto) els.state.value = "";
        delete els.state.dataset.auto;
        return;
    }
    els.state.value = match.state;
    els.state.dataset.auto = match.state;
    removeError(els.state);
    scheduleDraftSave(els.form);
}

function normalizeCity(value) {
    return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/* =========================================================
   UI / FIELD EVENTS
========================================================= */
function bindFieldEvents(els) {
    const fields = Array.from(els.form.querySelectorAll("input, select, textarea"));

    fields.forEach((field) => {
        if (field.type === "file" || field.type === "hidden") return;

        const onChange = () => {
            removeError(field);
            scheduleDraftSave(els.form);
        };

        field.addEventListener("input", onChange, { passive: true });
        field.addEventListener("change", onChange, { passive: true });
    });

    if (els.leadOwner) {
        els.leadOwner.addEventListener("change", () => applyOwnerManagerAutomation(els));
    }

    if (els.city) {
        window.PetroCity?.attach(els.city, picked => { els.state.value = els.state.dataset.auto = picked.state; removeError(els.state); scheduleDraftSave(els.form); });
        els.city.addEventListener("input", () => applyCityStateAutomation(els));
        els.city.addEventListener("change", () => applyCityStateAutomation(els));
    }

    els.mobile?.addEventListener("input", () => checkTodayOrder(els));
    els.date?.addEventListener("change", () => checkTodayOrder(els));
    els.orderPhotoInput?.addEventListener("change", () => drawLinkedOrder(els));

    if (els.mobile) {
        els.mobile.addEventListener("input", function () {
            this.value = String(this.value || "").replace(/\D/g, "").slice(0, 10);
            removeError(this);
            scheduleDraftSave(els.form);
        });
    }

    if (els.orderSelect) {
        els.orderSelect.addEventListener("change", () => {
            if (els.orderSelect.value === "NO" && linkedOrder) unlinkOrder(els);
            toggleOrderFields(els);
            if (els.orderSelect.value === "YES" && !linkedOrder) { unlinkedKey = ""; checkTodayOrder(els); }
            scheduleDraftSave(els.form);
        });
    }

    if (els.orderAmountInput) {
        els.orderAmountInput.addEventListener("input", function () {
            this.value = String(this.value || "").replace(/[^0-9]/g, "");
            removeError(this);
            scheduleDraftSave(els.form);
        });
    }
}

function bindFileEvents(els) {
    if (els.selfieBox && els.selfieInput) {
        els.selfieBox.addEventListener("click", () => els.selfieInput.click());
        els.selfieInput.addEventListener("change", () => {
            handleOptionalFileSelection({
                input: els.selfieInput,
                box: els.selfieBox,
                allowed: "image",
                defaultIcon: "fa-camera",
                defaultText: "Upload Selfie"
            });
        });
    }

    if (els.orderPhotoBox && els.orderPhotoInput) {
        els.orderPhotoBox.addEventListener("click", () => els.orderPhotoInput.click());
        els.orderPhotoInput.addEventListener("change", () => {
            handleOptionalFileSelection({
                input: els.orderPhotoInput,
                box: els.orderPhotoBox,
                allowed: "imageOrPdf",
                defaultIcon: "fa-cloud-arrow-up",
                defaultText: "Upload Image / PDF"
            });
        });
    }
}

function handleOptionalFileSelection({ input, box, allowed, defaultIcon, defaultText }) {
    if (!input || !box) return;
    const file = input.files && input.files[0] ? input.files[0] : null;

    if (!file) {
        resetUploadBox(box, defaultIcon, defaultText);
        return;
    }

    const validation = validateOptionalFile(file, allowed);
    if (!validation.ok) {
        input.value = "";
        resetUploadBox(box, defaultIcon, defaultText);
        showToast(validation.message, "warning");
        return;
    }

    box.classList.add("uploaded");
    box.innerHTML = `
        <i class="fa-solid fa-check"></i>
        <span class="file-name">${escapeHtml(shortFileName(file.name, 28))}</span>
    `;
    removeError(box);
}

function toggleOrderFields(els) {
    const isYes = els.orderSelect && els.orderSelect.value === "YES";

    if (els.orderAmountField) els.orderAmountField.hidden = !isYes;
    if (els.orderPhotoField) els.orderPhotoField.hidden = !isYes;
    if (els.orderAmountInput) els.orderAmountInput.required = Boolean(isYes);

    if (!isYes) {
        if (els.orderAmountInput) {
            els.orderAmountInput.value = "";
            removeError(els.orderAmountInput);
        }

        if (els.orderPhotoInput) els.orderPhotoInput.value = "";
        if (els.orderPhotoBox) resetUploadBox(els.orderPhotoBox, "fa-cloud-arrow-up", "Upload Image / PDF");
    }
}

/* =========================================================
   NEW VISIT + HARD REFRESH
========================================================= */
function bindActionButtons(els) {
    if (els.newVisit) {
        els.newVisit.addEventListener("click", () => {
            const hasData = formHasUserData(els.form);
            if (hasData && !window.confirm("Current form clear karke New Visit start karni hai?")) return;
            resetCurrentForm(els);
            showToast("New visit form ready.", "info");
        });
    }

    if (els.hardRefresh) {
        els.hardRefresh.title="Retry pending visit uploads";
        els.hardRefresh.addEventListener("click", async () => {
            if(els.hardRefresh.disabled)return;
            const old=els.hardRefresh.innerHTML;
            els.hardRefresh.disabled=true;els.hardRefresh.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i>';
            try{await processQueue(els);await processAttachmentQueue(els);await updateSyncStatus(els);showToast("Sync checked. Your form is safe.","info");}
            catch(_){showToast("Sync unavailable. Saved visits remain on this device.","warning");}
            finally{els.hardRefresh.disabled=false;els.hardRefresh.innerHTML=old;}
        });
    }
}

/* =========================================================
   TODAY'S ORDER -> VISIT
   Same mobile number + same date as one of this salesman's orders:
   Order Received, amount and the quotation PDF are filled in by themselves.
   Orders come from the shared cache (plus orders still waiting on this phone).
========================================================= */
let linkedOrder = null;      // { no, amount, order, all }
let unlinkedKey = "";        // customer the user chose not to link
let linkRun = 0;

async function ordersForLink() {
    const prefix = String(localStorage.getItem("salesmanPrefix") || "").toUpperCase();
    if (!prefix || !window.PetroSession?.sales()) return [];
    const found = new Map();
    const add = (id, d) => { if (d) found.set(id, d); };
    try {
        const db = window.PetroUsers.getDb();
        const read = (col, field) => window.PetroReads.get(
            db.collection(col).where(field, ">=", prefix + "-").where(field, "<=", prefix + "-\uf8ff").orderBy(field).limit(1000),
            window.PetroReads.salesKey(prefix, col, field));
        for (const result of await Promise.allSettled([read("orders", "orderNo"), read("products", "partyDetails.orderNo")])) {
            if (result.status === "fulfilled") result.value.docs.forEach(d => add(d.id, d.data()));
        }
    } catch (_) { /* offline: phone queue below still works */ }
    try { (await window.PetroOrderQueue.list()).forEach(i => { if (i.op === "create") add(i.docId, i.data); }); } catch (_) {}
    return [...found.values()];
}

async function checkTodayOrder(els) {
    if (!window.PetroSession?.sales()) return;
    const run = ++linkRun;
    const mobile = String(els.mobile?.value || "").replace(/\D/g, ""), date = els.date?.value || "", key = mobile + "|" + date;
    if (mobile.length !== 10 || !date) { if (linkedOrder) unlinkOrder(els); return; }
    if (linkedOrder?.key === key || unlinkedKey === key) return;
    if (linkedOrder) unlinkOrder(els);
    const list = (await ordersForLink()).map(o => {
        const p = o.party || o.partyDetails || {};
        return { key, order: o, no: o.orderNo || p.orderNo || "", amount: Math.round(Number(o.grandTotal || 0)),
            mobile: String(p.mobile || o.mobile || "").replace(/\D/g, "").slice(-10), date: String(p.orderDate || (typeof o.orderDate === "string" ? o.orderDate : "")).slice(0, 10) };
    }).filter(x => x.no && x.mobile === mobile && x.date === date && !/cancel/i.test(x.order.status || ""))
      .sort((a, b) => b.no.localeCompare(a.no, undefined, { numeric: true }));
    if (run !== linkRun || !list.length || els.orderSelect.value === "NO") return;
    linkOrder(els, list[0], list);
}

function linkOrder(els, pick, all) {
    linkedOrder = { ...pick, all };
    els.orderSelect.value = "YES";
    removeError(els.orderSelect);
    toggleOrderFields(els);
    if (pick.amount > 0) { els.orderAmountInput.value = String(pick.amount); removeError(els.orderAmountInput); }
    const p = pick.order.party || pick.order.partyDetails || {}, f = els.form.elements;
    if (!f.companyName.value) f.companyName.value = p.name || p.partyName || "";
    if (!f.city.value && p.city) { f.city.value = p.city; applyCityStateAutomation(els); }
    const type = p.type || p.partyType;
    if (!f.customerSalesType.value && ["Primary", "Secondary"].includes(type)) f.customerSalesType.value = type;
    drawLinkedOrder(els);
    scheduleDraftSave(els.form);
}

function unlinkOrder(els) {
    const amount = String(linkedOrder?.amount || "");
    linkedOrder = null;
    if (els.orderAmountInput && els.orderAmountInput.value === amount) els.orderAmountInput.value = "";
    drawLinkedOrder(els);
}

function drawLinkedOrder(els) {
    let box = document.getElementById("linkedOrderCard");
    if (!linkedOrder) { box?.remove(); return; }
    if (!box) {
        box = document.createElement("div");
        box.id = "linkedOrderCard"; box.className = "visit-field full linked-order";
        els.orderAmountField.before(box);
        box.addEventListener("click", e => {
            if (!e.target.closest("[data-unlink]")) return;
            unlinkedKey = linkedOrder.key; unlinkOrder(els);
        });
        box.addEventListener("change", e => {
            const next = linkedOrder.all.find(x => x.no === e.target.value);
            if (next) linkOrder(els, next, linkedOrder.all);
        });
    }
    const o = linkedOrder, own = els.orderPhotoInput?.files?.length;
    box.innerHTML = '<i class="fa-solid fa-link"></i><div><b>Aaj ka order jud gaya</b>' +
        (o.all.length > 1 ? '<select aria-label="Order chunein">' + o.all.map(x => '<option value="' + escapeHtml(x.no) + '"' + (x.no === o.no ? " selected" : "") + ">" + escapeHtml(x.no) + " · ₹" + x.amount.toLocaleString("en-IN") + "</option>").join("") + "</select>"
            : "<span>" + escapeHtml(o.no) + " · ₹" + o.amount.toLocaleString("en-IN") + "</span>") +
        "<small>" + (own ? "Aapki chuni hui file jayegi, order PDF nahi." : "Submit karne par order ki PDF apne aap lag jayegi.") + '</small></div><button type="button" data-unlink>Hatayein</button>';
}

/* =========================================================
   SUBMIT: VALIDATE -> QUEUE -> UI READY -> BACKGROUND SYNC
========================================================= */
function bindSubmit(els) {
    els.form.addEventListener("submit", async (event) => {
        event.preventDefault();
        clearMessage(els.message);

        const validation = validateForm(els);
        if (!validation.ok) return;

        setSubmitState(els.submit, true, "Saving...");
        setMessage(els.message, "Visit save ho rahi hai...", "info");

        try {
            const record = buildQueueRecord(els);

            /*
               v9 RELIABLE ARCHITECTURE
               ------------------------
               Main visit and optional images are intentionally separated.
               The visit row is submitted WITHOUT image bytes so normal form submit
               is fast and can never be held Pending just because a camera file is
               slow/HEIC/large. Selected files are saved in a separate IndexedDB
               attachment queue and uploaded to the same row afterwards using the
               Client Submission ID.
            */
            // Save core visit first. Even if optional media storage has a device-specific
            // problem, the visit itself is already protected in IndexedDB.
            await queueAdd(record);
            try { await historyPutFromQueue(record, "pending"); } catch (_) {}

            const attachmentResult = await persistSelectedAttachments(els, record.id, record.createdAt, record.data.linkedOrderNo ? linkedOrder : null);
            const payload = buildCoreServerPayload(record);
            try {
                if (window.PetroActivity) {
                    const d = record.data || {};
                    window.PetroActivity.log({
                        action: "visit_created",
                        orderNo: "",
                        message: `${window.PetroActivity.currentUser()} submitted a visit: ${d.companyName || ""}${d.city ? " (" + d.city + ")" : ""}${String(d.orderReceived).toUpperCase() === "YES" ? " · order ₹" + (d.orderAmount || 0) : ""}`,
                        details: { party: d.companyName || "", mobile: d.mobile || "", city: d.city || "", customer: d.customerDetails || "", type: d.customerSalesType || "", orderReceived: d.orderReceived || "", amount: d.orderAmount || "", visitId: record.id }
                    });
                }
            } catch (_) {}

            setSubmitState(els.submit, true, "Submitting...");
            setMessage(els.message, "Submitting... 5–10 sec tak wait karein.", "info");

            let syncedNow = false;
            let foregroundError = null;

            try {
                const result = await submitPayload(WEB_APP_URL, payload, FOREGROUND_SYNC_TIMEOUT_MS);

                if (!result || result.status !== "success") {
                    throw new Error((result && result.message) || "Server did not confirm success");
                }

                try { await historyMarkSynced(record.id); } catch (_) {}
                await queueDelete(record.id);
                syncedNow = true;
            } catch (error) {
                foregroundError = error;
                record.attempts = 1;
                record.lastError = String(error && error.message ? error.message : "Sync pending").slice(0, 300);
                record.syncStatus = "pending";
                record.lastAttemptAt = new Date().toISOString();
                record.nextRetryAt = Date.now() + 3000;
                await queueUpdate(record);
                try { await historyMarkPending(record, error); } catch (_) {}
            }

            clearDraft();
            resetCurrentForm(els, { keepMessage: true });

            if (syncedNow) {
                if (attachmentResult.count > 0) {
                    setMessage(els.message, "Visit synced ✅ Photo/PDF background me upload ho rahi hai.", "success");
                    showToast("Visit synced ✅ Media upload background me.", "success", 2600);
                } else {
                    setMessage(els.message, "Visit successfully submitted ✅", "success");
                    showToast("Visit submitted ✅ Next visit fill kar sakte hain.", "success");
                }
            } else {
                setMessage(els.message, "Visit phone me safe hai. Server auto-sync retry kar raha hai.", "success");
                showToast("Visit saved ✅ Auto-sync retry ho rahi hai.", "warning", 2600);
                console.warn("Foreground submit did not confirm yet:", foregroundError);
            }

            if (attachmentResult.failed > 0) {
                showToast("Visit save ho gayi; ek optional file phone storage me queue nahi ho paayi.", "warning", 3200);
            }

            await updateSyncStatus(els);

            window.setTimeout(() => processQueue(els), syncedNow ? 50 : 3200);
            window.setTimeout(() => processAttachmentQueue(els), syncedNow ? 250 : 4200);
        } catch (error) {
            console.error("Submit save error:", error);
            const reason = String(error && error.message || "Unknown local save error");
            setMessage(els.message, `Visit save nahi ho paayi: ${reason}. Dobara Submit karein.`, "info");
            showToast("Visit local save issue — please retry once.", "warning");
        } finally {
            setSubmitState(els.submit, false);
        }
    });
}

function buildQueueRecord(els) {
    const orderNo = linkedOrder && valueOf(els.form, "orderReceived") === "YES" ? linkedOrder.no : "";
    const note = valueOf(els.form, "remark").trim();
    return {
        id: createSubmissionId(),
        createdAt: new Date().toISOString(),
        attempts: 0,
        nextRetryAt: 0,
        syncStatus: "pending",
        data: {
            date: valueOf(els.form, "date"),
            companyName: valueOf(els.form, "companyName").trim(),
            mobile: valueOf(els.form, "mobile").trim(),
            city: valueOf(els.form, "city").trim(),
            state: valueOf(els.form, "state"),
            latitude: gpsLat || "",
            longitude: gpsLng || "",
            gpsAccuracy: gpsAccuracy || "",
            customerSalesType: valueOf(els.form, "customerSalesType"),
            customerDetails: valueOf(els.form, "customerDetails"),
            leadOwner: valueOf(els.form, "leadOwner"),
            leadManager: valueOf(els.form, "leadManager"),
            orderReceived: valueOf(els.form, "orderReceived"),
            orderAmount: valueOf(els.form, "orderReceived") === "YES"
                ? valueOf(els.form, "orderAmount").trim()
                : "",
            // Order number also goes in the remark, so it shows in the existing Google Sheet.
            linkedOrderNo: orderNo,
            remark: orderNo && !note.includes(orderNo) ? `Order ${orderNo}${note ? " | " + note : ""}` : note
        }
    };
}

/* =========================================================
   VALIDATION
========================================================= */
function validateForm(els) {
    removeAllErrors(els.form);

    const rules = [
        [els.form.elements.date, "Date is required"],
        [els.form.elements.companyName, "Company name is required"],
        [els.form.elements.mobile, "Mobile number is required"],
        [els.form.elements.city, "City is required"],
        [els.form.elements.state, "State is required"],
        [els.form.elements.customerSalesType, "Sales type is required"],
        [els.form.elements.customerDetails, "Customer type is required"],
        [els.form.elements.leadOwner, "Lead Owner is required"],
        [els.form.elements.leadManager, "Lead Manager is required"],
        [els.form.elements.orderReceived, "Order Received is required"]
    ];

    for (const [field, message] of rules) {
        if (!field || !String(field.value || "").trim()) {
            showError(field, message);
            return { ok: false };
        }
    }

    const lockedManager = lockLeadManager(els);
  if (lockedManager && visitUserDisabled(els.leadManager.value)) {
    showError(els.leadManager, "Aapka visit account band hai. Admin se chalu karwayein.");
    return {ok:false};
  }
  if (salesTeamConfig.records) {
    const me = lockedManager ? els.leadManager.value : "";
    const owner = salesTeamConfig.leadOwners.some(x=>x.name===els.leadOwner.value) || (me && els.leadOwner.value===me);
    const manager = lockedManager || salesTeamConfig.leadManagers.some(x=>x.name===els.leadManager.value);
    if (!owner || !manager) {
            showError(!owner?els.leadOwner:els.leadManager, "Select an active visit team member.");
            return {ok:false};
        }
    }
    if (!/^\d{10}$/.test(String(els.form.elements.mobile.value || ""))) {
        showError(els.form.elements.mobile, "Enter valid 10-digit mobile number");
        return { ok: false };
    }

    if (els.orderSelect && els.orderSelect.value === "YES") {
        const amount = Number(els.orderAmountInput ? els.orderAmountInput.value : 0);
        if (!Number.isFinite(amount) || amount <= 0) {
            showError(els.orderAmountInput, "Order amount is required");
            return { ok: false };
        }
    }

    // Optional files: validate only when user selected them.
    const selfieFile = els.selfieInput && els.selfieInput.files && els.selfieInput.files[0];
    if (selfieFile) {
        const v = validateOptionalFile(selfieFile, "image");
        if (!v.ok) {
            showToast(v.message, "warning");
            return { ok: false };
        }
    }

    const orderFile = els.orderPhotoInput && els.orderPhotoInput.files && els.orderPhotoInput.files[0];
    if (orderFile) {
        const v = validateOptionalFile(orderFile, "imageOrPdf");
        if (!v.ok) {
            showToast(v.message, "warning");
            return { ok: false };
        }
    }

    return { ok: true };
}

function validateOptionalFile(file, allowed) {
    if (!file) return { ok: true };

    const maxBytes = MAX_OPTIONAL_FILE_MB * 1024 * 1024;
    if (file.size > maxBytes) {
        return { ok: false, message: `Optional file ${MAX_OPTIONAL_FILE_MB}MB se chhoti select karein.` };
    }

    const image = isImageLike(file);
    const pdf = isPdfLike(file);

    if (allowed === "image" && !image) {
        return { ok: false, message: "Selfie ke liye valid image select karein." };
    }

    if (allowed === "imageOrPdf" && !image && !pdf) {
        return { ok: false, message: "Order attachment me Image ya PDF select karein." };
    }

    return { ok: true };
}

/* =========================================================
   SILENT GPS - NEVER BLOCKS SUBMIT
========================================================= */
function startSilentLocationTracking(els) {
    if (!navigator.geolocation || !window.isSecureContext) return;

    const onPosition = (pos) => {
        if (!pos || !pos.coords) return;
        gpsLat = String(pos.coords.latitude ?? "");
        gpsLng = String(pos.coords.longitude ?? "");
        gpsAccuracy = Number.isFinite(pos.coords.accuracy)
            ? String(Math.round(pos.coords.accuracy))
            : "";

        if (els.latitudeInput) els.latitudeInput.value = gpsLat;
        if (els.longitudeInput) els.longitudeInput.value = gpsLng;
    };

    const onError = () => {
        // GPS is optional. No popup, no blocking, no submission error.
    };

    try {
        gpsWatchId = navigator.geolocation.watchPosition(onPosition, onError, {
            enableHighAccuracy: true,
            timeout: 12000,
            maximumAge: 45000
        });
    } catch (_) {}

    window.addEventListener("pagehide", () => {
        if (gpsWatchId !== null && navigator.geolocation) {
            try { navigator.geolocation.clearWatch(gpsWatchId); } catch (_) {}
        }
    }, { once: true });
}

/* =========================================================
   BACKGROUND QUEUE / INDEXED DB
========================================================= */
function openQueueDb() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) {
            reject(new Error("IndexedDB unavailable"));
            return;
        }

        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;

            if (!db.objectStoreNames.contains(QUEUE_STORE)) {
                const store = db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
                store.createIndex("createdAt", "createdAt", { unique: false });
            }

            if (!db.objectStoreNames.contains(HISTORY_STORE)) {
                const history = db.createObjectStore(HISTORY_STORE, { keyPath: "id" });
                history.createIndex("createdAt", "createdAt", { unique: false });
                history.createIndex("visitDate", "visitDate", { unique: false });
                history.createIndex("leadOwner", "leadOwner", { unique: false });
                history.createIndex("syncStatus", "syncStatus", { unique: false });
            }

            if (!db.objectStoreNames.contains(ATTACHMENT_STORE)) {
                const attachments = db.createObjectStore(ATTACHMENT_STORE, { keyPath: "id" });
                attachments.createIndex("clientSubmissionId", "clientSubmissionId", { unique: false });
                attachments.createIndex("createdAt", "createdAt", { unique: false });
                attachments.createIndex("status", "status", { unique: false });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Database open failed"));
    });

    return dbPromise;
}

async function queueAdd(record) {
    const db = await openQueueDb();
    return idbRequest(db, "readwrite", (store) => store.put(record));
}

async function queueDelete(id) {
    const db = await openQueueDb();
    return idbRequest(db, "readwrite", (store) => store.delete(id));
}

async function queueUpdate(record) {
    const db = await openQueueDb();
    return idbRequest(db, "readwrite", (store) => store.put(record));
}

async function queueGetAll() {
    const db = await openQueueDb();
    const rows = await idbRequest(db, "readonly", (store) => store.getAll());
    return Array.isArray(rows)
        ? rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        : [];
}

async function queueCount() {
    try {
        const db = await openQueueDb();
        return await idbRequest(db, "readonly", (store) => store.count());
    } catch (_) {
        return 0;
    }
}

function attachmentRequest(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(ATTACHMENT_STORE, mode);
        const store = tx.objectStore(ATTACHMENT_STORE);
        let request;
        try { request = operation(store); } catch (error) { reject(error); return; }
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Attachment database request failed"));
        tx.onerror = () => reject(tx.error || new Error("Attachment database transaction failed"));
    });
}

async function attachmentPut(item) {
    const db = await openQueueDb();
    return attachmentRequest(db, "readwrite", store => store.put(item));
}

async function attachmentDelete(id) {
    const db = await openQueueDb();
    return attachmentRequest(db, "readwrite", store => store.delete(id));
}

async function attachmentGetAll() {
    const db = await openQueueDb();
    const rows = await attachmentRequest(db, "readonly", store => store.getAll());
    return Array.isArray(rows) ? rows.sort((a,b) => String(a.createdAt).localeCompare(String(b.createdAt))) : [];
}

async function persistSelectedAttachments(els, clientSubmissionId, createdAt, link = null) {
    const selected = [
        { type: "selfie", input: els.selfieInput },
        { type: "orderPhoto", input: els.orderPhotoInput }
    ];

    let count = 0;
    let failed = 0;

    for (const entry of selected) {
        const file = entry.input && entry.input.files && entry.input.files[0] ? entry.input.files[0] : null;
        if (!file) continue;

        try {
            await attachmentPut({
                id: `${clientSubmissionId}__${entry.type}`,
                clientSubmissionId,
                attachmentType: entry.type,
                createdAt,
                name: String(file.name || `${entry.type}.jpg`),
                type: String(file.type || ""),
                size: Number(file.size || 0),
                blob: file,
                attempts: 0,
                nextRetryAt: 0,
                status: "pending",
                lastError: ""
            });
            count++;
        } catch (error) {
            console.warn("Optional attachment could not be queued:", error);
            failed++;
        }
    }

    // No file chosen by hand: queue the order itself, its PDF is made just before upload.
    if (link && !(els.orderPhotoInput?.files?.length)) {
        try {
            await attachmentPut({
                id: `${clientSubmissionId}__orderPhoto`,
                clientSubmissionId,
                attachmentType: "orderPhoto",
                createdAt,
                name: `${link.no.replace(/[^A-Za-z0-9_-]/g, "_")}-PETRO-OMS.pdf`,
                type: "application/pdf",
                size: 0,
                blob: null,
                pdfOrder: JSON.parse(JSON.stringify(link.order)),
                attempts: 0,
                nextRetryAt: 0,
                status: "pending",
                lastError: ""
            });
            count++;
        } catch (_) { failed++; }
    }

    return { count, failed };
}


async function historyPutFromQueue(record, syncStatus) {
    const db = await openQueueDb();
    const row = {
        id: record.id,
        createdAt: record.createdAt,
        visitDate: String(record.data && record.data.date || ""),
        leadOwner: String(record.data && record.data.leadOwner || ""),
        syncStatus: syncStatus || "pending",
        syncedAt: "",
        attempts: Number(record.attempts || 0),
        lastError: "",
        data: { ...(record.data || {}) }
    };

    const result=await historyRequest(db, "readwrite", (store) => store.put(row));
    try{localStorage.setItem("petro_sales_visit_local_rev",Date.now()+"-"+Math.random())}catch(_){}
    return result;
}

async function historyMarkSynced(id) {
    const db = await openQueueDb();
    const existing = await historyRequest(db, "readonly", (store) => store.get(id));
    if (!existing) return;
    existing.syncStatus = "synced";
    existing.syncedAt = new Date().toISOString();
    existing.lastError = "";
    const result=await historyRequest(db, "readwrite", (store) => store.put(existing));
    try{localStorage.setItem("petro_sales_visit_local_rev",Date.now()+"-"+Math.random())}catch(_){}
    return result;
}

async function historyMarkPending(item, error) {
    const db = await openQueueDb();
    let existing = await historyRequest(db, "readonly", (store) => store.get(item.id));

    if (!existing) {
        existing = {
            id: item.id,
            createdAt: item.createdAt,
            visitDate: String(item.data && item.data.date || ""),
            leadOwner: String(item.data && item.data.leadOwner || ""),
            syncStatus: "pending",
            syncedAt: "",
            attempts: Number(item.attempts || 0),
            lastError: "",
            data: { ...(item.data || {}) }
        };
    }

    existing.attempts = Number(item.attempts || existing.attempts || 0);
    existing.syncStatus = existing.attempts >= FAILED_VISIBLE_AFTER_ATTEMPTS ? "failed" : "pending";
    existing.lastError = String(error && error.message ? error.message : error || "").slice(0, 300);
    const result=await historyRequest(db, "readwrite", (store) => store.put(existing));
    try{localStorage.setItem("petro_sales_visit_local_rev",Date.now()+"-"+Math.random())}catch(_){}
    return result;
}

function historyRequest(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(HISTORY_STORE, mode);
        const store = tx.objectStore(HISTORY_STORE);
        let request;

        try {
            request = operation(store);
        } catch (error) {
            reject(error);
            return;
        }

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("History database request failed"));
        tx.onerror = () => reject(tx.error || new Error("History database transaction failed"));
    });
}

function idbRequest(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(QUEUE_STORE, mode);
        const store = tx.objectStore(QUEUE_STORE);
        let request;

        try {
            request = operation(store);
        } catch (error) {
            reject(error);
            return;
        }

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Database request failed"));
        tx.onerror = () => reject(tx.error || new Error("Database transaction failed"));
    });
}

async function processQueue(els) {
    if (queueProcessing) return;
    if (navigator.onLine === false) {
        updateSyncStatus(els);
        return;
    }

    queueProcessing = true;

    try {
        const items = await queueGetAll();
        if (!items.length) {
            await updateSyncStatus(els);
            processAttachmentQueue(els);
            return;
        }

        for (const item of items) {
            if (Number(item.nextRetryAt || 0) > Date.now()) continue;

            setSyncStatus(els, "syncing", "Syncing...");

            try {
                // Automatically rescue old v8 pending records: move their image bytes/files
                // into the separate attachment queue and submit the core visit without media.
                await migrateLegacyAttachments(item);

                const payload = buildCoreServerPayload(item);
                const result = await submitPayload(WEB_APP_URL, payload);

                if (!result || result.status !== "success") {
                    throw new Error((result && result.message) || "Server did not confirm success");
                }

                try { await historyMarkSynced(item.id); } catch (_) {}
                await queueDelete(item.id);
                showToast("Background visit sync complete ✅", "success", 1800);

                // Row now exists on server; media can safely attach to it.
                processAttachmentQueue(els);
            } catch (error) {
                item.attempts = Number(item.attempts || 0) + 1;
                item.lastError = String(error && error.message ? error.message : "Sync failed").slice(0, 300);
                item.syncStatus = item.attempts >= FAILED_VISIBLE_AFTER_ATTEMPTS ? "failed" : "pending";
                item.lastAttemptAt = new Date().toISOString();
                item.nextRetryAt = Date.now() + retryDelay(item.attempts);
                await queueUpdate(item);
                try { await historyMarkPending(item, error); } catch (_) {}
                continue;
            }
        }
    } catch (_) {
        // Queue state remains untouched. No disruptive error popup.
    } finally {
        queueProcessing = false;
        updateSyncStatus(els);
    }
}

function retryDelay(attempts) {
    const power = Math.min(Math.max(attempts - 1, 0), 5);
    return Math.min(2 * 60 * 1000, QUEUE_RETRY_BASE_MS * Math.pow(2, power));
}

async function updateSyncStatus(els) {
    let items = [];
    try { items = await queueGetAll(); } catch (_) {}
    const count = items.length;

    if (!count) {
        setSyncStatus(els, "synced", "Synced");
        return;
    }

    const failed = items.filter(item =>
        String(item.syncStatus || "").toLowerCase() === "failed" ||
        Number(item.attempts || 0) >= FAILED_VISIBLE_AFTER_ATTEMPTS
    ).length;

    if (queueProcessing) {
        setSyncStatus(els, "syncing", `Syncing ${count}`);
        return;
    }

    if (failed) {
        setSyncStatus(els, "failed", `Failed ${failed}`);
        return;
    }

    setSyncStatus(els, "pending", `Pending ${count}`);
}

function setSyncStatus(els, state, text) {
    const el = els && els.syncStatus;
    if (!el) return;

    el.classList.remove("is-synced", "is-syncing", "is-pending", "is-failed");
    el.classList.add(
        state === "syncing" ? "is-syncing"
            : state === "pending" ? "is-pending"
            : state === "failed" ? "is-failed"
            : "is-synced"
    );

    const icon = state === "syncing"
        ? "fa-arrows-rotate fa-spin"
        : state === "pending"
            ? "fa-clock"
            : state === "failed"
                ? "fa-triangle-exclamation"
                : "fa-cloud-check";

    el.title = state === "failed" ? "One or more visits could not sync yet. Today Forms > Refresh se retry karein." : "";
    el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${escapeHtml(text)}</span>`;
}

/* =========================================================
   SERVER PAYLOAD + OPTIONAL FILE PROCESSING
========================================================= */
function buildCoreServerPayload(item) {
    const data = { ...(item && item.data || {}) };
    return {
        ...data,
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

async function migrateLegacyAttachments(item) {
    if (!item || item.legacyMediaMigrated) return;

    const prepared = item.preparedPayload && typeof item.preparedPayload === "object"
        ? item.preparedPayload
        : null;

    const candidates = [];

    if (prepared && prepared.selfie) {
        candidates.push({
            attachmentType: "selfie",
            base64: prepared.selfie,
            name: prepared.selfieFileName || "selfie.jpg",
            type: prepared.selfieMimeType || "image/jpeg"
        });
    } else if (item.selfieFile && item.selfieFile.blob) {
        candidates.push({
            attachmentType: "selfie",
            blob: item.selfieFile.blob,
            name: item.selfieFile.name || "selfie.jpg",
            type: item.selfieFile.type || ""
        });
    }

    if (prepared && prepared.orderPhoto) {
        candidates.push({
            attachmentType: "orderPhoto",
            base64: prepared.orderPhoto,
            name: prepared.orderPhotoFileName || "order.jpg",
            type: prepared.orderPhotoMimeType || "image/jpeg"
        });
    } else if (item.orderFile && item.orderFile.blob) {
        candidates.push({
            attachmentType: "orderPhoto",
            blob: item.orderFile.blob,
            name: item.orderFile.name || "order.jpg",
            type: item.orderFile.type || ""
        });
    }

    for (const media of candidates) {
        try {
            await attachmentPut({
                id: `${item.id}__${media.attachmentType}`,
                clientSubmissionId: item.id,
                attachmentType: media.attachmentType,
                createdAt: item.createdAt || new Date().toISOString(),
                name: media.name,
                type: media.type,
                size: media.blob && media.blob.size ? Number(media.blob.size) : 0,
                blob: media.blob || null,
                base64: media.base64 || "",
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
    try { await queueUpdate(item); } catch (_) {}
}

async function processAttachmentQueue(els) {
    if (attachmentProcessing || navigator.onLine === false) return;
    attachmentProcessing = true;

    try {
        const items = await attachmentGetAll();
        for (const item of items) {
            // The sheet row must exist first: a file waits until its own visit has been sent.
            if ((await queueGetAll()).some(v => v.id === item.clientSubmissionId)) continue;
            if (Number(item.nextRetryAt || 0) > Date.now()) continue;

            try {
                let encoded = String(item.base64 || "");
                let name = String(item.name || "upload");
                let mimeType = String(item.type || "");

                if (!encoded && !item.blob && item.pdfOrder) {
                    if (!window.PetroPDF || !window.html2pdf) throw new Error("PDF tool not loaded");
                    item.blob = await PetroPDF.createBlob(item.pdfOrder, { logoUrl: location.origin + "/images/logo.webp" });
                    item.size = item.blob.size;
                    await attachmentPut(item);
                }

                if (!encoded) {
                    const stored = {
                        blob: item.blob,
                        name,
                        type: mimeType,
                        size: Number(item.size || 0)
                    };
                    const processed = await fileToServerValue(
                        stored,
                        item.attachmentType === "selfie"
                            ? { imageMax: 820, quality: 0.60 }
                            : { imageMax: 1100, quality: 0.64 }
                    );
                    encoded = processed.base64;
                    name = processed.name;
                    mimeType = processed.mimeType;
                }

                if (!encoded) throw new Error("Attachment bytes unavailable");

                const result = await submitPayload(WEB_APP_URL, {
                    action: "uploadAttachment",
                    clientSubmissionId: item.clientSubmissionId,
                    attachmentType: item.attachmentType,
                    fileData: encoded,
                    fileName: name,
                    mimeType
                }, ATTACHMENT_FETCH_TIMEOUT_MS);

                if (!result || result.status !== "success") {
                    throw new Error((result && result.message) || "Attachment upload not confirmed");
                }

                await attachmentDelete(item.id);
            } catch (error) {
                item.attempts = Number(item.attempts || 0) + 1;
                item.status = item.attempts >= 3 ? "failed" : "pending";
                item.lastError = String(error && error.message ? error.message : error || "Upload failed").slice(0, 300);
                item.nextRetryAt = Date.now() + Math.min(5 * 60 * 1000, 10000 * Math.pow(2, Math.min(item.attempts - 1, 5)));
                try { await attachmentPut(item); } catch (_) {}
            }
        }
    } catch (_) {
    } finally {
        attachmentProcessing = false;
    }
}

async function fileToServerValue(stored, config) {
    const blob = stored && stored.blob ? stored.blob : null;
    const name = String(stored && stored.name || "file");

    if (!blob || typeof blob.size !== "number") {
        throw new Error("Selected file is no longer available in browser memory.");
    }

    const mime = String(stored.type || blob.type || guessMimeFromName(name) || "application/octet-stream").toLowerCase();

    /*
       MOBILE RELIABILITY FIX (v8.4)
       -----------------------------
       Android/browser camera files can occasionally fail during canvas decode even
       though the original File is perfectly readable. Previously compression was
       attempted first and only afterwards did we try to read the original file.
       On some phones that path produced the generic "prepare nahi ho paaya" error.

       Now original bytes start reading immediately. Compression gets only a short
       foreground window. If compression/decoding fails or times out, the already
       prepared ORIGINAL Base64 is used. This keeps the photo attached and avoids
       blocking the whole visit.
    */
    const originalBase64Promise = blobToBase64Safe(blob);

    if (mime === "application/pdf" || /\.pdf$/i.test(name)) {
        return {
            base64: await originalBase64Promise,
            name,
            mimeType: "application/pdf"
        };
    }

    if (isImageBlob(blob, name, mime)) {
        // HEIC/HEIF/TIFF and a few camera formats are not consistently canvas-decodable.
        // Do not waste time trying to decode them; upload original bytes directly.
        if (shouldSkipCanvasCompression(name, mime)) {
            return {
                base64: await originalBase64Promise,
                name,
                mimeType: mime || guessMimeFromName(name) || "application/octet-stream"
            };
        }

        try {
            const compressedBase64 = await withTimeout(
                compressImageBlob(blob, config.imageMax, config.quality),
                IMAGE_COMPRESSION_TIMEOUT_MS,
                "Image compression timeout"
            );

            if (compressedBase64) {
                return {
                    base64: compressedBase64,
                    name: forceJpegName(name),
                    mimeType: "image/jpeg"
                };
            }
        } catch (compressionError) {
            console.warn("Image compression skipped; sending original file instead:", compressionError);
        }

        // Guaranteed fallback path for valid readable mobile images.
        return {
            base64: await originalBase64Promise,
            name,
            mimeType: mime || guessMimeFromName(name) || "application/octet-stream"
        };
    }

    return {
        base64: await originalBase64Promise,
        name,
        mimeType: mime || "application/octet-stream"
    };
}

function shouldSkipCanvasCompression(name, mime) {
    const n = String(name || "").toLowerCase();
    const m = String(mime || "").toLowerCase();

    return /\.(heic|heif|tif|tiff)$/i.test(n)
        || m.includes("heic")
        || m.includes("heif")
        || m.includes("tiff");
}

function withTimeout(promise, timeoutMs, message) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error(message || "Operation timeout"));
        }, Math.max(500, Number(timeoutMs) || 5000));

        Promise.resolve(promise).then(
            (value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(error);
            }
        );
    });
}

function compressImageBlob(blob, maxDimension = 900, quality = 0.66) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const objectUrl = URL.createObjectURL(blob);
        let done = false;

        const finish = () => {
            if (done) return false;
            done = true;
            try { URL.revokeObjectURL(objectUrl); } catch (_) {}
            return true;
        };

        const timer = setTimeout(() => {
            if (!finish()) return;
            reject(new Error("Image decode timeout"));
        }, 12000);

        img.onload = () => {
            if (!finish()) return;
            clearTimeout(timer);

            try {
                const sourceW = img.naturalWidth || img.width;
                const sourceH = img.naturalHeight || img.height;
                if (!sourceW || !sourceH) throw new Error("Invalid image dimensions");

                const scale = Math.min(1, maxDimension / Math.max(sourceW, sourceH));
                const width = Math.max(1, Math.round(sourceW * scale));
                const height = Math.max(1, Math.round(sourceH * scale));

                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d", { alpha: false });
                if (!ctx) throw new Error("Canvas unavailable");

                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);

                canvas.toBlob(async (outBlob) => {
                    if (!outBlob) {
                        reject(new Error("Compression failed"));
                        return;
                    }
                    try {
                        resolve(await blobToBase64(outBlob));
                    } catch (error) {
                        reject(error);
                    }
                }, "image/jpeg", quality);
            } catch (error) {
                reject(error);
            }
        };

        img.onerror = () => {
            if (!finish()) return;
            clearTimeout(timer);
            reject(new Error("Browser cannot decode this image"));
        };

        img.src = objectUrl;
    });
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const value = String(reader.result || "");
            const comma = value.indexOf(",");
            if (comma < 0) {
                reject(new Error("Base64 conversion failed"));
                return;
            }
            resolve(value.slice(comma + 1));
        };
        reader.onerror = () => reject(reader.error || new Error("File read failed"));
        reader.onabort = () => reject(new Error("File read was interrupted"));
        reader.readAsDataURL(blob);
    });
}

async function blobToBase64Safe(blob) {
    try {
        return await blobToBase64(blob);
    } catch (readerError) {
        // Some Android/WebView builds intermittently fail readAsDataURL for camera files.
        // ArrayBuffer gives us a second independent read path.
        try {
            if (!blob || typeof blob.arrayBuffer !== "function") throw readerError;
            const buffer = await blob.arrayBuffer();
            const bytes = new Uint8Array(buffer);
            const chunkSize = 0x8000;
            let binary = "";

            for (let i = 0; i < bytes.length; i += chunkSize) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
            }

            return btoa(binary);
        } catch (arrayBufferError) {
            const first = readerError && readerError.message ? readerError.message : "FileReader failed";
            const second = arrayBufferError && arrayBufferError.message ? arrayBufferError.message : "ArrayBuffer failed";
            throw new Error(`Selected file read failed (${first}; ${second})`);
        }
    }
}

/* =========================================================
   NETWORK
========================================================= */
async function submitPayload(url, payload, timeoutMs = FETCH_TIMEOUT_MS) {
    if (!isValidWebAppUrl(url)) throw new Error("Invalid Apps Script URL");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || FETCH_TIMEOUT_MS));

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "text/plain;charset=utf-8"
            },
            body: JSON.stringify(payload),
            redirect: "follow",
            cache: "no-store",
            credentials: "omit",
            signal: controller.signal
        });

        const text = await response.text();

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        if (!text || !text.trim()) {
            throw new Error("Empty server response");
        }

        let result;
        try {
            result = JSON.parse(text);
        } catch (_) {
            throw new Error("Invalid JSON response");
        }

        return result;
    } finally {
        clearTimeout(timer);
    }
}

function isValidWebAppUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === "https:"
            && parsed.hostname === "script.google.com"
            && parsed.pathname.includes("/macros/s/")
            && parsed.pathname.endsWith("/exec");
    } catch (_) {
        return false;
    }
}

/* =========================================================
   DRAFT
========================================================= */
function scheduleDraftSave(form) {
    clearTimeout(saveDraftTimer);
    saveDraftTimer = setTimeout(() => saveDraft(form), 180);
}

function saveDraft(form) {
    try {
        const draft = {};
        [
            "companyName", "mobile", "city", "state",
            "customerSalesType", "customerDetails", "leadOwner",
            "leadManager", "orderReceived", "orderAmount", "remark"
        ].forEach((name) => {
            draft[name] = valueOf(form, name);
        });
        draft._user = window.PetroSession?.name() || "";
        localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch (_) {}
}

function loadDraft(form) {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const draft = JSON.parse(raw);
        // Draft left by another login on this phone: keep the visit, not that person's name.
        if (draft && draft._user !== (window.PetroSession?.name() || "")) delete draft.leadOwner;

        Object.entries(draft || {}).forEach(([name, value]) => {
            const field = form.elements[name];
            if (field && name !== "leadManager" && name !== "date" && field.type !== "file") field.value = value || "";
        });
    } catch (_) {
        clearDraft();
    }
}

function clearDraft() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
}

/* =========================================================
   FORM RESET
========================================================= */
function resetCurrentForm(els, options = {}) {
    linkedOrder = null; unlinkedKey = ""; drawLinkedOrder(els);
    autoCustomerValues.clear();
    const lookupStatus=document.getElementById("customerLookupStatus");if(lookupStatus)lookupStatus.textContent="";
    els.form.reset();
    prefillLoggedVisitUser(els);
    applyOwnerManagerAutomation(els);
    setTodayIfEmpty(els.date, true);

    if (els.selfieInput) els.selfieInput.value = "";
    if (els.orderPhotoInput) els.orderPhotoInput.value = "";
    if (els.orderAmountInput) els.orderAmountInput.value = "";

    if (els.selfieBox) resetUploadBox(els.selfieBox, "fa-camera", "Upload Selfie");
    if (els.orderPhotoBox) resetUploadBox(els.orderPhotoBox, "fa-cloud-arrow-up", "Upload Image / PDF");

    removeAllErrors(els.form);
    toggleOrderFields(els);
    clearDraft();

    if (!options.keepMessage) clearMessage(els.message);
    setSubmitState(els.submit, false);

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function formHasUserData(form) {
    const names = [
        "companyName", "mobile", "city", "state", "customerSalesType",
        "customerDetails", "leadOwner", "leadManager", "orderReceived", "orderAmount", "remark"
    ];
    return names.some((name) => String(valueOf(form, name) || "").trim());
}

/* =========================================================
   ERROR / MESSAGE / TOAST
========================================================= */
function showError(field, message) {
    if (!field) return;
    removeError(field);

    field.classList.add("error-field", "field-shake");
    setTimeout(() => field.classList.remove("field-shake"), 220);

    const wrap = field.closest ? field.closest(".visit-field") : null;
    if (wrap) {
        const small = document.createElement("small");
        small.className = "error-text";
        small.textContent = message;
        wrap.appendChild(small);
    }

    try {
        field.scrollIntoView({ behavior: "smooth", block: "center" });
        field.focus({ preventScroll: true });
    } catch (_) {}
}

function removeError(field) {
    if (!field) return;
    field.classList.remove("error-field");
    const wrap = field.closest ? field.closest(".visit-field") : null;
    if (wrap) wrap.querySelectorAll(".error-text").forEach((el) => el.remove());
}

function removeAllErrors(form) {
    form.querySelectorAll(".error-field").forEach((el) => el.classList.remove("error-field"));
    form.querySelectorAll(".error-text").forEach((el) => el.remove());
}

function setMessage(el, text, type = "") {
    if (!el) return;
    el.textContent = text || "";
    el.classList.remove("show", "info", "success");
    if (text) el.classList.add("show");
    if (type) el.classList.add(type);
}

function clearMessage(el) {
    setMessage(el, "");
}

function showToast(message, type = "info", duration = 3200) {
    const stack = document.getElementById("toastStack");
    if (!stack) return;

    const icon = type === "success"
        ? "fa-circle-check"
        : type === "warning"
            ? "fa-triangle-exclamation"
            : "fa-circle-info";

    const item = document.createElement("div");
    item.className = `toast-item ${type}`;
    item.innerHTML = `<i class="fa-solid ${icon}"></i><span>${escapeHtml(message)}</span>`;
    stack.appendChild(item);

    setTimeout(() => {
        item.style.opacity = "0";
        item.style.transform = "translateY(8px)";
        setTimeout(() => item.remove(), 220);
    }, duration);
}

function setSubmitState(button, busy, label = "Saving...") {
    if (!button) return;
    button.disabled = Boolean(busy);
    button.innerHTML = busy
        ? `<i class="fa-solid fa-spinner fa-spin"></i><span>${escapeHtml(label)}</span>`
        : `<i class="fa-solid fa-paper-plane"></i><span>Submit Visit</span>`;
}

/* =========================================================
   SMALL HELPERS
========================================================= */
function valueOf(form, name) {
    const field = form && form.elements ? form.elements[name] : null;
    return field ? String(field.value || "") : "";
}

/* The form always opens on today's date. It can be changed by hand for that one visit;
   if the page was left open and the day has changed, it goes back to the new today. */
function startWithToday(els) {
    if (!els.date) return;
    setTodayIfEmpty(els.date, true);
    let day = els.date.value;
    const check = () => {
        const probe = { value: "" };
        setTodayIfEmpty(probe, true);
        if (probe.value === day) return;
        day = probe.value;
        els.date.value = day;
        checkTodayOrder(els);
    };
    window.addEventListener("pageshow", event => { if (event.persisted) { day = ""; } check(); });
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    window.setInterval(check, 30000);
}

function setTodayIfEmpty(input, force = false) {
    if (!input) return;
    if (!force && input.value) return;

    const now = new Date();
    input.value = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0")
    ].join("-");
}

function resetUploadBox(box, icon, text) {
    if (!box) return;
    box.classList.remove("uploaded", "error-field");
    box.innerHTML = `<i class="fa-solid ${icon}"></i><span>${escapeHtml(text)}</span>`;
    removeError(box);
}

function isImageLike(file) {
    const type = String(file && file.type || "").toLowerCase();
    const name = String(file && file.name || "").toLowerCase();
    return type.startsWith("image/") || /\.(jpg|jpeg|png|webp|heic|heif|jfif|bmp|gif|tif|tiff|avif)$/i.test(name);
}

function isPdfLike(file) {
    const type = String(file && file.type || "").toLowerCase();
    const name = String(file && file.name || "").toLowerCase();
    return type === "application/pdf" || /\.pdf$/i.test(name);
}

function isImageBlob(blob, name, mime) {
    return String(mime || blob.type || "").toLowerCase().startsWith("image/")
        || /\.(jpg|jpeg|png|webp|heic|heif|jfif|bmp|gif|tif|tiff|avif)$/i.test(String(name || ""));
}

function guessMimeFromName(name) {
    const n = String(name || "").toLowerCase();
    if (n.endsWith(".pdf")) return "application/pdf";
    if (/\.jpe?g$/.test(n)) return "image/jpeg";
    if (n.endsWith(".png")) return "image/png";
    if (n.endsWith(".webp")) return "image/webp";
    if (n.endsWith(".heic")) return "image/heic";
    if (n.endsWith(".heif")) return "image/heif";
    return "application/octet-stream";
}

function forceJpegName(name) {
    const base = String(name || "image").replace(/\.[^.]+$/, "");
    return `${base || "image"}.jpg`;
}

function createSubmissionId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
    }
    return `PETRO-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function shortFileName(name, max) {
    const n = String(name || "file");
    if (n.length <= max) return n;
    const dot = n.lastIndexOf(".");
    const ext = dot > 0 ? n.slice(dot) : "";
    const base = dot > 0 ? n.slice(0, dot) : n;
    return `${base.slice(0, Math.max(8, max - ext.length - 3))}...${ext}`;
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}
