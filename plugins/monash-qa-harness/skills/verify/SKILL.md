---
name: verify
description: "Sign in as a student persona in an isolated Chrome context and verify an existing fee-statement row. Does not submit a staff job."
argument-hint: "[persona] [ticket-key?]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page, mcp__chrome-devtools__new_page
disable-model-invocation: true
---

# Verify the student fee-statement card

Use this student-only check after staff submission elsewhere or to re-verify a
fix. Require a `persona`; optional `ticket-key` names evidence and defaults to
`VERIFY` (for example `SMSTSF-2823`).

## Observe as the student

1. Resolve credentials before browser work:
   Resolve a `Persona` from `scripts/personas.ts` and await imported
   `getCreds(resolvedPersona)` from `scripts/op-client.ts` in a trusted in-memory
   helper/browser handoff. Keep values out of transcripts.
   Halt if resolution fails.
2. Read [the student-card recipe](workflows/sl02-student-card.md). Open
   `mcp__chrome-devtools__new_page` with
   `isolatedContext: "<persona>-session"`. Matest Sign Out retains Okta
   identity, so an isolated context is required for switching personas.
3. Follow the current
   browser owner from installed `monash-tools:extension-delivery`
   (`references/browser.md`, resolved through the active skill catalog)
   for sign-in in the isolated context, with its human authentication handoff.
   The recipe retains observed email, password, MFA and TOTP screen details. Use
   [known issues](../shared-knowledge/references/known-issues.md) for first-login
   onboarding and card discovery through VIEW ALL CARDS.
4. Confirm the statement row and Total results count. Capture
   `evidence/<ticket-key>/NN-student-verify.png`.

Return visible or not visible, the Total results count and screenshot path.
A login or card-navigation success alone leaves statement visibility unproved.
