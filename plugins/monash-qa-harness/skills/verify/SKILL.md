---
name: verify
description: "Student-side verification only: sign in as a student persona in an isolated browser context and confirm the fee statement is visible on the Monash Fee Statement Student Card. Use when seeding was done outside the harness or when re-verifying after a fix."
argument-hint: "[persona] [ticket-key?]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page, mcp__chrome-devtools__new_page
disable-model-invocation: true
---

# monash-qa-harness:verify

# tier: 2 — opens isolated browser context, Okta SSO, reads student card

Student-side verification half of the QA round-trip. Useful when the staff-submit phase was already run (by `round-trip` or manually) and you just need to confirm student-side visibility, or when re-verifying after a bug fix.

See `/monash-qa-harness:shared-knowledge` for L1–L14 spike findings, persona registry, and Okta patterns. Key learnings: L10 (use isolated context — sign-out doesn't work), L12 (onboarding wizard on first login), L13 (card discovery via VIEW ALL CARDS).

## Arguments

| Argument | Required | Example | Notes |
|----------|----------|---------|-------|
| `persona` | Yes | `aaae0001` | Student persona to sign in as |
| `ticket-key` | No | `SMSTSF-2823` | Jira key for evidence naming. Defaults to `VERIFY` if omitted. |

## Steps

1. Fetch student credentials:
   ```bash
   bun run "${CLAUDE_PLUGIN_ROOT}/scripts/op-client.ts" <persona>
   ```
   Halt if credentials fail.

2. Open isolated Chrome context: `mcp__chrome-devtools__new_page` with `isolatedContext: "<persona>-session"`

3. Walk Monash Okta SSO (four-step: email → password → MFA method → TOTP).
   See `shared-knowledge/references/known-issues.md` L12 for onboarding wizard handling.

4. Navigate student card — see `workflows/sl02-student-card.md` for the full recipe.

5. Confirm statement row visible; capture screenshot to `evidence/<ticket-key>/NN-student-verify.png`.

6. Report: statement visible / not visible, with Total results count.

## Trigger keywords

verify student, student card, fee statement visible, student login, isolated context, aaae0001, student-side check
