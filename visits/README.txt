PETRO SALES EOD — v9.0 RELIABLE BUILD
=====================================

WHY v9 WAS MADE
---------------
The old flow uploaded the complete image together with the normal visit form.
On some Android phones / slow networks / HEIC photos this could cause:
- Image prepare/read errors
- Visit stuck in Pending
- Browser navigation aborting image upload
- Server saved visit but phone did not receive success response

v9 fixes this at architecture level.

NEW SUBMIT FLOW
---------------
1. User fills form and presses Submit.
2. Optional Selfie / Order Image / PDF is saved locally in a separate IndexedDB media queue.
3. Main VISIT TEXT data is sent to Apps Script WITHOUT image bytes.
4. Normal visit therefore submits quickly and independently of image processing.
5. After the visit row exists, selected media uploads in background using Client Submission ID.
6. Apps Script attaches the final Drive link to the correct existing Sheet row.
7. If media is slow/HEIC/large, the VISIT remains Synced. Only media retries in background.
8. Opening Today Forms does not stop media sync; today.html also continues both visit + media queues.

IMPORTANT RESULT
----------------
IMAGE ISSUE CAN NO LONGER KEEP A NORMAL VISIT AS PENDING.

FORM RULES
----------
Required:
- Date
- Company Name
- Mobile
- City
- State
- Customer Sales Type
- Customer Details
- Lead Owner
- Lead Manager
- Order Received
- Order Amount only when Order Received = YES

Optional:
- Selfie With Timestamp
- Order Image / PDF
- Remark
- GPS

SALES TEAM MASTER
-----------------
For normal team/ASM changes, edit only:
- data/sales-team.json

Keep canonical display names here (for example: Prince Gupta).
Lead Owner -> Lead Manager mapping, daily target, districts and aliases are maintained in this file.

APPS SCRIPT SETUP — REQUIRED
----------------------------
1. Open the Google Sheet Apps Script project.
2. Replace the old Code.gs with:
   apps-script/Code.gs
3. Save.
4. Deploy > Manage deployments.
5. Edit the Web App deployment.
6. Select New version.
7. Deploy.
8. Keep access settings correct for your existing public form workflow.

CHECK DEPLOYMENT
----------------
Open:
YOUR_EXEC_URL?action=ping

It should return codeVersion:
v9.0-2026-08-29-core-first-media-queue

If an older version appears, the new Apps Script is NOT live yet.

WEB APP URL
-----------
Keep the current Apps Script /exec URL in ONE file only:
js/app-config.js

If Google gives a new /exec URL after deployment, update only that file.

NETLIFY / FRONTEND DEPLOY
-------------------------
Upload the complete PETRO_Sales_EOD_Ready_v9 folder contents.
Do not upload only index.html because js/form.js, js/today.js and data JSON files are part of the fix.

After deploy:
- Open form on mobile.
- Press Hard Refresh once.
- Test one form WITHOUT image.
- Test one form WITH selfie.
- Test one Order Received = YES with image/PDF.
- Open Today Forms and press Refresh once.

OLD PENDING v8 VISITS
---------------------
v9 automatically tries to rescue old v8 pending visits:
- old image bytes/files are moved into the new attachment queue
- visit core data is submitted without media
- media attaches afterwards

So do NOT clear browser storage before testing old pending records.

HARD REFRESH
------------
Hard Refresh clears normal page caches/draft but does NOT intentionally clear IndexedDB pending visit/media queues.

FILES
-----
index.html                  Main Sales EOD Form
today.html                  Today's forms dashboard
admin.html                  Admin dashboard
all-visit.html              All visits
dashboard.html              Advanced dashboard
login.html                  Login
js/form.js                  Main form + core queue + media queue
js/today.js                 Today dashboard + queue recovery
js/app-config.js            Apps Script URL
data/lead-owner.json        Lead Owner list
data/lead-manager.json      Lead Manager list + targets
apps-script/Code.gs         Complete Apps Script backend

VERSION
-------
Frontend architecture: v9.0
Apps Script: v9.0-2026-08-29-core-first-media-queue


============================================================
V9.1 TEAM MASTER + AUTO-FILL (2026-09-09)
============================================================
Future sales team/ASM maintenance is centralized in:
  data/sales-team.json

For an ASM maintain in one place:
  - name
  - dailyTarget
  - districts (optional list)
  - aliases

Lead Owner -> Lead Manager relation is also stored in the same file:
  { "name": "Prince Gupta", "manager": "Prince Gupta" }

Behavior:
  - If Lead Owner is an ASM, Lead Manager auto-selects the same ASM.
  - Non-ASM/telecaller owners can be assigned a manager by filling the
    "manager" value in data/sales-team.json.
  - Dashboard manager targets now read the same sales-team.json master.
  - All Visits manager filter now reads the same sales-team.json master.

City -> State auto-fill master:
  data/city-state.json
Known city selection/typing auto-fills State. Unknown cities still allow
manual State selection so field work is never blocked.

Legacy data/lead-owner.json and data/lead-manager.json are kept only for
backward compatibility and old deployments; the V9.1 form uses sales-team.json.


V9.2 CHANGES — 2026-09-09
--------------------------
- All Visit now shows Order Amount after Order.
- All Visit Lead Manager filter is built only from managers present in the full loaded visit dataset.
- Manager aliases are normalized to the canonical display name from data/sales-team.json.
- Prince Gupta is the canonical display name; standalone Prince alias removed.
- Lead Owner -> Lead Manager automatic selection remains enabled from sales-team.json mapping.
- Existing pagination and offline/core-first visit sync are preserved.
