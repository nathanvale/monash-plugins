# Workflow: SL02 Fee Statement Round-Trip

Detailed recipe for the full staff-submit → DC-pipeline-poll → student-verify chain.

**References:**
- Runbook: `~/code/experience-sdk/docs/runbooks/sl02-test-data-seeding.md`
- Spike log: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`
- L1 to L14 findings: `../../shared-knowledge/references/known-issues.md`

---

## Pre-conditions

- Staff authenticated on matest as `Nathan.Vale@idmqat.monash.edu` (or equivalent admin)
- Population selection seeded (Selection ID known from seed-population or provided by user)
- Student persona resolved with `getPersona(key)` from `scripts/personas.ts`, with `type: "LOGIN"` and `role: "student"`. Nathan can complete sign-in and MFA for that persona in the isolated page. No credential-helper call is required.
- Chrome MCP tools in scope

---

## Phase 1: Staff: SL02 Add Form

### 1.1 Navigate to the SL02 staff card

Open the Monash Student Invoicing card on matest. Navigate to the "Add" action (typically via a card button or URL fragment). The Add form is a React modal over the staff card.

### 1.2 Fill the Add form

**Critical (L9): Term is required. Populate it before submission.** The DC pipeline cannot infer a term from population data alone. Use `202630` for standard AU QA runs.

| Field | Value | Notes |
|-------|-------|-------|
| Application Code | `STUDENT_AR` | Fixed for SL02 fee statements |
| Selection ID | The selection-id argument | Must exist in Banner (seeded via GLRSLCT/GLAEXTR) |
| Creator ID | `UID01193405` | Nathan's Banner UDC; auto-fills; leave as-is |
| Academic Year | `2026` | |
| **Term** | **`202630`** | **Required; populate before submission (L9)** |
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
    "id": "<JOB_ID>"
  }
}
```

**HTTP 200 ≠ success (L8).** The job may still fail asynchronously. Capture the job ID from `jobRunData.id`; this is the poll key.

Identify the submitted POST with the in-scope
`mcp__chrome-devtools__list_network_requests`, then read its response using
`mcp__chrome-devtools__get_network_request`. Save the response body as
`evidence/<TICKET>/NN-insertjob-response.json`, omitting request headers and
authentication values. The local `captureNetworkResponse` helper depends on an
unwired Chrome facade; use the actual MCP tools for this capture.

---

## Phase 2: Poll DC Pipeline

The DC pipeline is async and typically takes **5 to 10 minutes** (L10).

Use the authenticated staff history view as the default polling route. Refresh
it every 15 seconds, matching `jobRunData.id` to **Job Seq No**
(`xszjbrunId`). Require one matching row; if correlation is unavailable or
ambiguous, report polling incomplete rather than using another job's status.
Stop after 10 minutes even if the row is still Pending. Report the job ID and
last observed state on timeout; keep the existing job rather than resubmitting.
Record each observation's elapsed time and status.

`scripts/verify-history-row.ts` exports `pollUntilTerminal(options)` and has no
CLI entry point. Use this optional helper only when an existing trusted caller
already supplies `jobId`, the exact `historyEndpoint` and an in-memory
`bearerToken`. Pass `intervalMs: 15000` and `budgetMs: 600000`. It appends the job
ID to the endpoint. Keep the token out of tool arguments, transcripts and saved
network evidence. If those inputs are unavailable, continue through the staff
history UI; this workflow does not require extracting a bearer token.

If the job reaches `Failed`:
- Surface `xszjbrunErrorMsg` in full
- Common cause: wrong Term (L9); check the payload and confirm Term was `202630`
- Halt before student verification

If `Completed`:
- Capture a screenshot of the history table row showing status=Completed
- Open View Details and confirm the modal shows the expected student (Banner ID + name + term)

---

## Phase 3: Identity Switch to Student

**Critical (L11): matest Sign Out does NOT switch Okta identity.** The Okta tenant session persists even after matest logout. You must open a new isolated browser context.

### 3.1 Open isolated context

Use `mcp__chrome-devtools__new_page` with a fresh per-run
`isolatedContext`, such as `"<persona>-<run-id>"`. Navigate that page to
`https://experience-test.elluciancloud.com.au/matest/` and retain its page identity
through sign-in and verification. Keep the staff page separate.

### 3.2 Sign in within the isolated page

Pause browser automation at the sign-in screen. Ask Nathan to complete the
selected persona's Okta sign-in and MFA in this same isolated page using their
1Password entry. Resume after Nathan confirms completion, take a fresh snapshot
and check the account identity against the resolved persona's email or Banner
ID. Matest's account/profile UI can supply identity when the display name
differs from the persona key. If identity cannot be established, leave student
verification incomplete. If it is another account, stop and repeat the handoff
in a fresh isolated context.

The April 2026 QA observation used `monashuniqa.oktapreview.com` with an email
page, password verification, security-method selection and Google Authenticator
code entry. Nathan follows the current screens and supplies passwords/codes
directly; these dated observations do not prescribe the current screen order.

### 3.3 Onboarding wizard (first login only: L12)

On first login, matest shows a multi-step onboarding wizard ("Welcome to Monash", notifications, etc.). Walk through each step (Next/Skip/Done). Future logins for the same persona will skip the wizard.

If the wizard appears unexpectedly on a returning persona, capture a screenshot and note that the persona's onboarding state may have been reset.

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
| `NN-insertjob-response.json` | POST response with job ID |
| `NN-job-completed.png` | History table row showing Completed |
| `NN-view-details.png` | View Details modal with student record |
| `NN-student-card-visible.png` | Student card showing the statement row with PDF buttons |

---

## Failure Modes

| Symptom | Likely Cause | Action |
|---------|-------------|--------|
| Job immediately fails with "no term code" | Term left blank or wrong | Retry with Term=202630 (L9) |
| Job stays Pending > 10 min | matest DC queue backlog | Return the timed-out job ID and inspect pipeline health; keep the 10-minute budget and avoid resubmission. |
| Student can't log in | Credentials, MFA or account access failed | Keep the isolated page for Nathan to resolve sign-in; resume after confirmation and a fresh identity check |
| Student card shows 0 results | Population not seeded, or wrong persona | Confirm Banner ID in GLAEXTR matches the persona's bannerId |
| "isolatedContext" re-uses Nathan's session | Chrome MCP context not isolated correctly | Verify `isolatedContext` param was passed to `new_page` |
