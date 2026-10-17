# Workflow: SL02 Fee Statement Round-Trip

Detailed recipe for the full staff-submit → DC-pipeline-poll → student-verify chain.

**References:**
- Runbook: `~/code/experience-sdk/docs/runbooks/sl02-test-data-seeding.md`
- Spike log: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`
- L1 to L14 findings: `../../shared-knowledge/references/known-issues.md`

---

## Pre-conditions

- Staff authenticated on matest as `Nathan.Vale@idmqat.monash.edu` (or equivalent admin)
- Population selection seeded (Selection ID known . from seed-population or provided by user)
- Student persona resolved through `scripts/personas.ts`; credentials obtained via imported `getCreds(persona)` from `scripts/op-client.ts` in a trusted in-memory helper or browser handoff, without printing values
- Chrome MCP tools in scope

---

## Phase 1: Staff: SL02 Add Form

### 1.1 Navigate to the SL02 staff card

Open the Monash Student Invoicing card on matest. Navigate to the "Add" action (typically via a card button or URL fragment). The Add form is a React modal over the staff card.

### 1.2 Fill the Add form

**Critical (L9): Term is required . never leave blank.** The DC pipeline cannot infer a term from population data alone. Use `202630` for standard AU QA runs.

| Field | Value | Notes |
|-------|-------|-------|
| Application Code | `STUDENT_AR` | Fixed for SL02 fee statements |
| Selection ID | The selection-id argument | Must exist in Banner (seeded via GLRSLCT/GLAEXTR) |
| Creator ID | `UID01193405` | Nathan's Banner UDC . auto-fills; leave as-is |
| Academic Year | `2026` | |
| **Term** | **`202630`** | **Required . do NOT leave blank (L9)** |
| Currency | `AUD` | |
| Document Type | `F` (Fee Statement) | |
| Job Type | `A` (Add) | |
| Run Fee Jobs | `Y` | |
| Ignore Census Date | `N` | |

Capture a screenshot before submitting.

### 1.3 Submit

Click the Submit button. Capture the `insertJob` network request immediately after submit:
```
URL pattern: /mon-sl-02-studentinvoicing-insertjob
Method: POST
```

The response body has the shape:
```json
{
  "proceedFlag": true,
  "jobRunData": {
    "numberOfSubscribers": N,
    "id": "<UUID>"
  }
}
```

**HTTP 200 ≠ success (L8).** The job may still fail asynchronously. Capture the UUID from `jobRunData.id` . this is the poll key.

Save the network response as evidence: `scripts/evidence/network.ts` → `captureNetworkResponse`.

---

## Phase 2: Poll DC Pipeline

The DC pipeline is async and typically takes **5 to 10 minutes** (L10 . NOT 30 seconds as the runbook originally stated).

Use the poll logic from `scripts/verify-history-row.ts`:
- Endpoint: `<ethos-base>/api/xszjbrun/<job-uuid>`
- Poll interval: 15s
- Budget: 10 minutes (600s)
- Terminal statuses: `Completed`, `Failed`

Log each poll attempt with elapsed time so the user can see progress.

If the job reaches `Failed`:
- Surface `xszjbrunErrorMsg` in full
- Common cause: wrong Term (L9) . check the payload and confirm Term was `202630`
- Halt . do not proceed to student verification

If `Completed`:
- Capture a screenshot of the history table row showing status=Completed
- Open View Details . confirm the modal shows the expected student (Banner ID + name + term)

---

## Phase 3: Identity Switch to Student

**Critical (L11): matest Sign Out does NOT switch Okta identity.** The Okta tenant session persists even after matest logout. You must open a new isolated browser context.

### 3.1 Open isolated context

```
mcp__chrome-devtools__new_page with isolatedContext: "<persona>-session"
```

e.g. `isolatedContext: "aaae0001-session"` . stable name for this persona's context.

Navigate to `https://experience-test.elluciancloud.com.au/matest/`.

### 3.2 Okta SSO: Monash pattern

Use the current browser owner from installed `monash-tools:extension-delivery`
(`references/browser.md`, resolved through the active skill catalog)
for authentication and its human handoff. Where that owner authorises a
credential helper, resolve `const creds = await getCreds(resolvedPersona)` in
memory before using its fields. Refresh the TOTP immediately before use and
keep all credential values out of output. The following screens are dated
QA observations retained by `monash-tools:monash-qa-okta-auth`; they do not
authorise an obsolete transport or automated credential entry:

1. Email page → fill `<persona>@student.idmqat.monash.edu` → Next
2. Password page → fill password from the resolved `creds.password` → Verify
3. MFA method selection → select Google Authenticator
4. TOTP entry → fill TOTP from `creds.totp` → Verify

Fetch the TOTP immediately before use . 30s window.

### 3.3 Onboarding wizard (first login only: L12)

On first login, matest shows a multi-step onboarding wizard ("Welcome to Monash", notifications, etc.). Walk through each step (Next/Skip/Done). Future logins for the same persona will skip the wizard.

If the wizard appears unexpectedly on a returning persona, capture a screenshot and note it . the persona's onboarding state may have been reset.

### 3.4 Student card discovery: L13

Navigate to the student's home page. The Fee Statement card is NOT always on the default card wall. To find it:

1. Click **VIEW ALL CARDS** (bottom of the card wall or discovery panel)
2. Filter or scroll to find "Monash Fee Statement Student Card" (or similar label)
3. Click to open the card

### 3.5 Verify statement visibility

On the student card, confirm:

- The seeded statement row appears (check `Total results: N`)
- The row matches the expected date, term (`202630`), and student name
- **Show Fee Statement PDF** and **Email PDF** buttons are rendered

Capture a screenshot of the visible statement row as final evidence.

---

## Evidence Summary

At round-trip completion, the following evidence should exist in `evidence/<TICKET>/`:

| File | Description |
|------|-------------|
| `NN-staff-add-form.png` | Staff Add form filled before submit |
| `NN-insertjob-response.json` | POST response with job UUID |
| `NN-job-completed.png` | History table row showing Completed |
| `NN-view-details.png` | View Details modal with student record |
| `NN-student-card-visible.png` | Student card showing the statement row with PDF buttons |

---

## Failure Modes

| Symptom | Likely Cause | Action |
|---------|-------------|--------|
| Job immediately fails with "no term code" | Term left blank or wrong | Retry with Term=202630 (L9) |
| Job stays Pending > 10 min | matest DC queue backlog | Return the timed-out job UUID and inspect pipeline health; keep the 10-minute budget and avoid resubmission. |
| Student can't log in | `op` TOTP expired or wrong password | Re-fetch creds; confirm vault item is current |
| Student card shows 0 results | Population not seeded, or wrong persona | Confirm Banner ID in GLAEXTR matches the persona's bannerId |
| "isolatedContext" re-uses Nathan's session | Chrome MCP context not isolated correctly | Verify `isolatedContext` param was passed to `new_page` |
