# Workflow: GLRSLCT → GLAEXTR Banner Population Seeding

Detailed Banner iframe driving recipe for creating a population selection and populating it with students.

**References:**
- Runbook: `~/code/experience-sdk/docs/runbooks/sl02-test-data-seeding.md`
- Spike log: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`
- Banner iframe quirks: `shared-knowledge/references/banner-iframe-driving.md`

---

## Pre-conditions

- Authenticated as staff/admin on matest (`experience-test.elluciancloud.com.au/matest`)
- Chrome MCP tools in scope (`mcp__chrome-devtools__*`)
- Selection ID chosen (e.g. `NV_SPIKE_DELETEME_2`) — must not already exist in Banner

---

## Phase 1 — GLRSLCT: Create Population Selection Header

### 1.1 Navigate to GLRSLCT

```
URL: https://experience-test.elluciancloud.com.au/matest/page/all-accounts/Ellucian/Banner%20in%20Experience/BannerSearchCard/BannerAdmin?form=GLRSLCT&ban_args={}&ban_mode=xe
```

Wait for the Banner iframe to render. Confirm by checking the snapshot for "GLRSLCT" or "Population Selection Rules" heading.

### 1.2 Fill the Key Block

After the form loads, the Key Block is active. Use snapshot → click → snapshot → type_text for each field (L1: uids regenerate; L2: fill unreliable in Banner iframe).

| Field | Value |
|-------|-------|
| Application | `STUDENT_AR` (or the application-code argument) |
| Selection ID | The selection-id argument (e.g. `NV_SPIKE_DELETEME_2`) |
| Creator ID | Auto-fills as `UID01193405` (Nathan's Banner UDC) — do not change |

**Important (L4):** When navigating via direct URL with empty `ban_args={}`, Banner does NOT carry over previous form state. Fill all Key Block fields manually regardless of prior navigation.

After filling Application + Selection ID, click the **Go** button (or press `Alt+PageDown`) to advance to the Edit Block.

### 1.3 Fill the Edit Block

| Field | Value |
|-------|-------|
| Description | `QA round-trip spike — safe to delete` (or a Jira ticket reference) |
| Manual | Check ✓ |
| Locked | Check ✓ |

Take a screenshot before saving.

### 1.4 Save (F10)

Press `F10` (Banner save shortcut — maps to the "Save" link in the footer). Wait for the success toast:

```
success: Transaction Processed.
```

If you see `*ERROR* Population Selection already exists`, the selection-id is taken — choose a different name and restart from 1.2.

Take a screenshot of the "Transaction Processed" confirmation.

---

## Phase 2 — GLAEXTR: Add Student Members

### 2.1 Navigate to GLAEXTR

```
URL: https://experience-test.elluciancloud.com.au/matest/page/all-accounts/Ellucian/Banner%20in%20Experience/BannerSearchCard/BannerAdmin?form=GLAEXTR&ban_args={}&ban_mode=xe
```

**Important (L4):** Banner session carry-over does NOT apply for direct URL navigation with empty `ban_args`. You will need to re-fill Application + Selection ID even though you just saved them in GLRSLCT.

Wait for the form to render.

### 2.2 Fill the Key Block

| Field | Value |
|-------|-------|
| Application | `STUDENT_AR` (same as GLRSLCT) |
| Selection ID | Same selection-id used in GLRSLCT |
| Creator / User | Auto-fills — do not change |

Click **Go** (or `Alt+PageDown`) to advance to the extract data table.

### 2.3 Add Banner IDs

The extract table opens with an empty row containing columns: **ID**, Name, Deceased, Confidential, System Indicator.

For each persona to add:

1. Take snapshot to find the ID field uid in the empty row
2. Click the ID field
3. Take snapshot (uid refresh)
4. Type the Banner person ID (e.g. `40001119` for `aaae0001`)

If adding multiple personas, press `F6` (Insert Record) to add a new row before typing the next ID.

### 2.4 Save (F10)

Press `F10`. Wait for success:

```
success: Saved successfully (N rows saved).
```

The Name column resolves on save — confirm the human-readable name matches the persona. For `40001119` / `aaae0001`, expect: **Kylee LIABAUTO Addison Lang LIABAUTO**.

If the Banner ID is wrong, you will see `*ERROR* ID does not exist` — correct the ID and retry.

Take a screenshot of the "Saved successfully" confirmation with the Name resolved.

---

## Error Handling

| Error | Cause | Action |
|-------|-------|--------|
| `*ERROR* Population Selection already exists` | Selection ID already in Banner | Choose a different selection-id |
| `*ERROR* Population Selection does not exist; press LIST for listing` | GLAEXTR Key Block has carry-over from a failed/non-existent GLRSLCT | Re-fill Application + Selection ID manually |
| `*ERROR* ID does not exist` | Banner person ID is wrong | Cross-check against `scripts/personas.ts` bannerId field |
| `*ERROR* Session expired` | Okta session timed out mid-form | Re-authenticate in the parent matest frame, then resume |

---

## Verification

After both saves, the population selection `NV_SPIKE_DELETEME_2` exists in Banner with:
- Application: `STUDENT_AR`
- Creator: `UID01193405`
- Member count: N (matching the personas argument)
- System Indicator: "Manual" for all rows

This Selection ID is ready for use as input to `/monash-qa-harness:round-trip`.
