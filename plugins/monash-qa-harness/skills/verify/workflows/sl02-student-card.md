# Workflow: SL02 Student Card Verification

Detailed recipe for the student-side fee statement visibility check.

**References:**
- Spike log: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md` (Phase 3)
- Known issues: `../../shared-knowledge/references/known-issues.md`

---

## Pre-conditions

- Student resolved with `getPersona(key)` from `scripts/personas.ts`, with `type: "LOGIN"` and `role: "student"`. Nathan can complete sign-in and MFA for that persona; no credential-helper call is required.
- A new isolated Chrome context opened (`new_page` with a fresh per-run `isolatedContext: "<persona>-<run-id>"`)
- The staff-side job has reached `Completed` status (or you are re-verifying a previously completed run)

---

## Phase 1: Sign in within the isolated page

Navigate that isolated page to
`https://experience-test.elluciancloud.com.au/matest/`. Retain its page identity
through sign-in and verification; keep any staff page separate.

Pause browser automation at the sign-in screen. Ask Nathan to complete the
selected persona's Okta sign-in and MFA in this same page using their 1Password
entry. Resume after Nathan confirms completion, take a fresh snapshot and check
the signed-in account against the persona's email or Banner ID. Use the
account/profile UI when the display name differs from the persona key. If
identity cannot be established, leave verification incomplete. If it is another
account, stop and repeat the handoff in a fresh isolated context.

The April 2026 QA observation used `monashuniqa.oktapreview.com` with an email
page, password verification, security-method selection and Google Authenticator
code entry. Nathan follows the current screens and supplies passwords/codes
directly; these dated observations do not prescribe the current screen order.

---

## Phase 2: Onboarding wizard (first login only: L12)

On first login for a persona, matest shows a multi-step onboarding wizard. Walk all steps (Next / Skip / Done) until dismissed. Capture a screenshot if the wizard appears.

On subsequent logins for the same persona, the wizard does not appear. Proceed directly to Phase 3.

---

## Phase 3: Card Discovery (L13)

The Fee Statement card is not always on the default card wall. To find it:

1. Take snapshot to see the current card wall state
2. Look for **VIEW ALL CARDS** button, usually at the bottom of the card list or in a discovery panel
3. Click VIEW ALL CARDS
4. In the card browser, filter or scroll for "Monash Fee Statement" or "Fee Statement"
5. Click the card to open it

---

## Phase 4: Verify Statement Visibility

On the student fee statement card:

1. Take a snapshot and confirm the page has loaded (look for "Total results" label or a statement list)
2. Check `Total results: N`; it should be ≥ 1 for the seeded statement to be visible
3. Locate the row matching the run (by date/time or selection ID if displayed)
4. Confirm buttons are rendered: **Show Fee Statement PDF** and **Email PDF**

**Pass condition:** Statement row visible, PDF buttons present.

**Not visible:** The loaded card has no matching statement row, including
`Total results: 0`.

**Incomplete:** Sign-in, identity verification, a page error or unfinished
loading prevents observation. Report the blocking step and any evidence
available; leave unobserved counts unknown.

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
| Okta login loop | Credentials, MFA or account access failed | Keep the isolated page for Nathan to resolve sign-in; resume after confirmation and a fresh identity check |
| Onboarding wizard loops indefinitely | Bug in wizard flow | Screenshot each step; try clicking Skip/Next more aggressively |
| "Unsupported token @eN" from Chrome MCP | Stale snapshot uid used | Always re-snapshot before each interaction |
| Fee Statement card not found in VIEW ALL CARDS | Card not provisioned for this persona's role | Check that the persona is a student with fee-statement access |
