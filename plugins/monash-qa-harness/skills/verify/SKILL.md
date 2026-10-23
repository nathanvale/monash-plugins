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

Resolve `scripts/...` paths relative to `${CLAUDE_PLUGIN_ROOT}`.

## Observe as the student

1. Resolve the student with `getPersona(key)` from `scripts/personas.ts`.
   Reject unknown keys, DOCUMENT bundles and non-student roles. Nathan completes
   sign-in and MFA; credential retrieval is not a prerequisite.
2. Read [the student-card recipe](workflows/sl02-student-card.md). Open
   `mcp__chrome-devtools__new_page` with a fresh per-run
   `isolatedContext: "<persona>-<run-id>"`. Matest Sign Out retains Okta
   identity, so an isolated context is required for switching personas.
3. Follow the recipe's harness-owned human sign-in handoff in that same isolated
   page. Resume after Nathan confirms sign-in, take a fresh snapshot and verify
   the signed-in student identity against the resolved persona before collecting
   visibility evidence. Use
   [known issues](../shared-knowledge/references/known-issues.md) for first-login
   onboarding and card discovery through VIEW ALL CARDS. Apply L11 using this
   recipe's fresh per-run context label.
4. Confirm the statement row and Total results count. Capture
   `evidence/<ticket-key>/NN-student-card-visible.png`.

Return visible, not visible, or incomplete with the blocking step. Include the
Total results count and screenshot path when observed.
A login or card-navigation success alone leaves statement visibility unproved.
