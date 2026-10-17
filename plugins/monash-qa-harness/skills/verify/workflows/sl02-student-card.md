# Workflow: SL02 Student Card Verification

Detailed recipe for the student-side fee statement visibility check.

**References:**
- Spike log: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md` (Phase 3)
- Known issues: `../../shared-knowledge/references/known-issues.md`

---

## Pre-conditions

- Student `Persona` resolved through `scripts/personas.ts`; imported `getCreds(persona)` from `scripts/op-client.ts` supplies username/password/TOTP in a trusted in-memory helper or browser handoff, without printing values
- A new isolated Chrome context opened (`new_page` with `isolatedContext: "<persona>-session"`)
- The staff-side job has reached `Completed` status (or you are re-verifying a previously completed run)

---

## Phase 1: Monash Okta SSO (four-step)

Navigate to `https://experience-test.elluciancloud.com.au/matest/`.

The observed QA tenant was `monashuniqa.oktapreview.com`. Follow the current
browser owner from installed `monash-tools:extension-delivery`
(`references/browser.md`, resolved through the active skill catalog)
for authentication and its human handoff. Where that owner authorises a
credential helper, resolve `const creds = await getCreds(resolvedPersona)` in
memory before using its fields. Refresh the TOTP immediately before use and
keep all credential values out of output. The screen sequence below and the
legacy `monash-tools:monash-qa-okta-auth` reference supply dated evidence, not
permission for automated credential entry or an obsolete browser transport.

**Step 1 . Email page**

Heading: "Sign In". Field: "Email address".

Fill: `<persona>@student.idmqat.monash.edu` (e.g. `aaae0001@student.idmqat.monash.edu`)

Click Next. Wait for password page.

**Step 2 . Password page**

Heading: "Verify with your password". Field: "Password". Button: "Verify" (NOT "Sign In").

Fill the password from `creds.password`. Click Verify.

**Step 3 . MFA method selection**

Heading: "Verify it's you with a security method". Three options listed. Click **Select** next to Google Authenticator.

**Step 4 . TOTP entry**

Heading: "Verify with Google Authenticator". Field: "Enter code".

Fetch a fresh TOTP: `creds.totp`. Fill immediately (30s window). Click Verify.

---

## Phase 2 . Onboarding Wizard (first login only: L12)

On first login for a persona, matest shows a multi-step onboarding wizard. Walk all steps (Next / Skip / Done) until dismissed. Capture a screenshot if the wizard appears.

On subsequent logins for the same persona, the wizard does not appear . proceed directly to Phase 3.

---

## Phase 3: Card Discovery (L13)

The Fee Statement card is not always on the default card wall. To find it:

1. Take snapshot to see the current card wall state
2. Look for **VIEW ALL CARDS** button . usually at the bottom of the card list or in a discovery panel
3. Click VIEW ALL CARDS
4. In the card browser, filter or scroll for "Monash Fee Statement" or "Fee Statement"
5. Click the card to open it

---

## Phase 4: Verify Statement Visibility

On the student fee statement card:

1. Take snapshot . confirm the page has loaded (look for "Total results" label or a statement list)
2. Check `Total results: N` . should be ≥ 1 for the seeded statement to be visible
3. Locate the row matching the run (by date/time or selection ID if displayed)
4. Confirm buttons are rendered: **Show Fee Statement PDF** and **Email PDF**

**Pass condition:** Statement row visible, PDF buttons present.

**Fail condition:** `Total results: 0`, or the card shows an error/spinner indefinitely.

---

## Evidence

Capture a screenshot of the student card showing:
- The statement row (date, term code visible)
- PDF action buttons rendered

Save to `evidence/<TICKET>/NN-student-card-visible.png`.

---

## Failure Modes

| Symptom | Likely Cause | Action |
|---------|-------------|--------|
| 0 results on student card | Seeding didn't include this persona's Banner ID, or job failed | Confirm GLAEXTR has the Banner ID; check job status |
| Okta login loop | Wrong credentials or TOTP expired | Re-fetch creds from `op`; check vault item |
| Onboarding wizard loops indefinitely | Bug in wizard flow | Screenshot each step; try clicking Skip/Next more aggressively |
| "Unsupported token @eN" from Chrome MCP | Stale snapshot uid used | Always re-snapshot before each interaction |
| Fee Statement card not found in VIEW ALL CARDS | Card not provisioned for this persona's role | Check that the persona is a student with fee-statement access |
