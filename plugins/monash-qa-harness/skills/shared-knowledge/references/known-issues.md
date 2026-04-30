# Known Issues — L1–L14 Spike Findings

Corrections to the original `sl02-test-data-seeding.md` runbook discovered during the U1 round-trip spike (2026-04-30). When the harness behaviour below contradicts the runbook text, trust these findings.

Source: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`

---

## L1 — `fill` is unreliable in the Banner cross-origin iframe

**Finding:** `fill(uid, value)` sometimes silently fails in Banner admin forms. The field stays empty even though `fill` reports success.

**Pattern:** `click(uid)` → `snapshot()` → `type_text(value)` — reliable for all Banner iframe fields.

**Edge case:** If a previous value exists in the field, `type_text` appends rather than replacing. Clear first with `Backspace` key or click any clear button.

**Heuristic:** If the snapshot after `fill` shows `value=""`, fall back to click → type_text. Application Code field accepted `fill`; Selection ID did not — it's per-field, not per-iframe.

---

## L2 — Banner session carry-over only works via Banner Search card navigation

**Finding:** The runbook claims navigating GLRSLCT → GLAEXTR carries Application/Selection ID/Creator forward. This is **only true** when navigating via the Banner Search card (which passes state through `ban_args`). Direct URL navigation with `ban_args={}` gets an empty Key Block every time.

**Pattern:** Always re-fill all Key Block fields when using direct URLs. Don't rely on carry-over.

---

## L3 — GLAEXTR resolves Name lazily on save, not on Tab-out

**Finding:** Typing a Banner ID (`40001119`) and pressing Tab does NOT populate the Name column. Name resolves after `F10` (save).

**Pattern:** Don't gate the workflow on Name being visible before saving. Verify post-save that the row count matches the number of IDs entered.

---

## L4 — No propagation delay between GLAEXTR save and SL02 dropdown

**Finding:** After saving in GLAEXTR, the Selection ID appears immediately in the SL02 Add form dropdown. No sleep or wait needed between seeding and submitting.

---

## L5 — `aaae0001` resolves to "Kylee LIABAUTO Addison Lang LIABAUTO" in Banner

**Finding:** The persona key `aaae0001` (username) maps to Banner display name "Kylee LIABAUTO Addison Lang LIABAUTO" and Banner person ID `40001119`. Username ≠ display name — don't be surprised when Banner shows a different name.

---

## L6 — Add form has an undocumented "Ignore Census Date" column

**Finding:** The SL02 staff Add form has an "Ignore Census Date" checkbox not documented in the runbook. Corresponds to `xszjbrunIgnoreCensusDt: "Y"|"N"` in the POST payload. Leave unchecked (`"N"`) for standard QA runs. Likely a SMSTSF-2828 elevated-staff override.

---

## L7 — `validate-input-parameter` fires twice (dual-stage cascade)

**Finding:** The runbook implies one validate call after Application Code blur. In practice, two calls fire:
1. After Application Code is set: returns the list of population selections
2. After Selection ID is picked: returns Creator ID + User ID auto-fill values

**Pattern:** The Save button's disabled state is the reliable readiness signal — don't try to submit until the button is enabled (both cascades resolved).

---

## L8 — HTTP 200 from `insertJob` does NOT mean the job will succeed

**Finding:** The POST to `mon-sl-02-studentinvoicing-insertjob` returns HTTP 200 with `proceedFlag: true` and a job UUID even when the async DC pipeline is about to fail. The synchronous response is "submitted, not done."

**Pattern:** Always poll the history table for terminal status (`Completed` or `Failed`) — never treat HTTP 200 as success.

---

## L9 — Term is required for ALL populations, including AUD

**Finding:** The runbook says "Term optional for AUD populations." This is **wrong**. Submitting with `xszjbrunTerm: ""` produced:

```
Failed Job Error: No term code is found for students in the provided population selection—please review the population selection!
```

**Pattern:** Always populate Term. Default: `202630` (2026 Semester 1 AUD). Retry with `202660` if S2 is needed.

---

## L10 — DC pipeline latency is 5–10 minutes, not 30 seconds

**Finding:** The runbook estimates ~30s Pending → Completed. In practice the spike run took ~5 minutes. Other matest rows show up to 10 minutes.

**Pattern:** Poll budget = 10 minutes. Poll interval = 15 seconds. Do not report timeout until 10 minutes have elapsed.

---

## L11 — matest Sign Out is insufficient to switch Okta identity

**Finding:** Clicking Sign Out in matest drops the matest session cookie but leaves the `monashuniqa.oktapreview.com` Okta session alive. Clicking Sign In from the logged-out page silently re-authenticates the same identity with no credential prompt.

**Pattern:** To switch to a different persona, open a new isolated Chrome MCP context:
```
mcp__chrome-devtools__new_page with isolatedContext: "<persona>-session"
```
The fresh context has no Okta cookies and will prompt for full login. This is the only deterministic option.

---

## L12 — Onboarding wizard fires on first-ever student login

**Finding:** A multi-step onboarding wizard appears for personas that have never logged into matest:
1. "Welcome to Your Dashboard" → GET STARTED
2. "Make it Your Own" → NEXT
3. "Enhance Your Experience" (cookie consent) → NO THANKS
4. 4-step card tour → NEXT × 3 → OK, GOT IT

After completion the wizard does not reappear for that persona. One-time ~6-click overhead.

**Pattern:** Detect wizard presence (look for "Welcome to Your Dashboard" heading or GET STARTED button) and walk all steps. Also handle the "no wizard" case for returning personas gracefully.

---

## L13 — Student card requires VIEW ALL CARDS + filter to find

**Finding:** The SL02 fee statement student card is not on the default home or Fees & Scholarships tabs for `aaae0001`. Found via:
1. Click **VIEW ALL CARDS** (bottom of card wall)
2. Filter or search for "fee statement"
3. Click "Monash Fee Statement Student Card"

**Optimisation (optional):** Save the card to the home page (`Save "..." to home page` button) once per persona to make subsequent runs faster.

---

## L14 — Card label says "Monash" but underlying config is Ellucian's

**Finding:** The card discovered as "Monash Fee Statement Student Card" routes to `…/Ellucian/SL02StudentInvoicing/StudentInvoicingStudentCard/StudentHomepage`. The "Monash" branding is a metadata override — the publisher is Ellucian, not Monash. Until SMSTSF-2860 lands, this is the only student card config registered in matest.

**Pattern:** Don't be confused if the card URL says "Ellucian" even though the label says "Monash" — they're the same card.
