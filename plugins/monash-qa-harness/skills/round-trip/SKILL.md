---
name: round-trip
description: "Full SL02 fee-statement QA round-trip: staff submits a fee-statement job for a population selection, polls until Completed, then verifies the statement is visible on the student card in an isolated browser context. Writes live to matest DC pipeline."
argument-hint: "[persona] [selection-id?]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__press_key, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page, mcp__chrome-devtools__new_page, mcp__chrome-devtools__list_network_requests, mcp__chrome-devtools__get_network_request
disable-model-invocation: true
---

# monash-qa-harness:round-trip

# tier: 2 — submits SL02 DC pipeline job + identity-switches to verify student card

Full SL02 fee-statement round-trip. Submits the staff Add form, polls the async DC pipeline until Completed, then signs in as the target student (isolated browser context) and confirms the statement appears on the Monash Fee Statement Student Card.

See `/monash-qa-harness:shared-knowledge` for L1–L14 spike findings, Banner iframe quirks, and the persona registry. Key learnings for this flow: L5 (Term required — never leave blank), L9 (5–10 min pipeline latency), L10 (sign-out does not switch Okta identity — use isolated context), L12 (onboarding wizard on first student login).

## Arguments

| Argument | Required | Example | Notes |
|----------|----------|---------|-------|
| `persona` | Yes | `aaae0001` | Student persona to verify as. Must be a LOGIN persona with a valid 1Password item. |
| `selection-id` | No | `NV_SPIKE_DELETEME_2` | Banner Selection ID from seed-population. If omitted, prompts the user or uses the most recently seeded ID from context. |

## Workflow

See `workflows/sl02-fee-statement.md` for the detailed recipe.

**Overview:**

1. Resolve `persona` credentials via `getCreds` from `scripts/op-client.ts`
2. On the staff session: navigate to the SL02 card on matest, open the Add form
3. Fill all required fields (Application=`STUDENT_AR`, Selection ID, Term=`202630`, Academic Year=`2026`, Currency=`AUD`, Document Type=`Fee Statement`)
4. Submit — capture the `insertJob` network response for the job UUID
5. Poll `bun run scripts/verify-history-row.ts` logic (or equivalent) until status is Completed or Failed
6. If Failed: surface the error message, halt
7. If Completed: open View Details, capture screenshot
8. Identity switch: open a new isolated Chrome context for the student persona
9. Complete Okta SSO (monash-qa-okta-auth pattern) and onboarding wizard if present
10. Navigate to the Monash Fee Statement Student Card
11. Confirm the statement row is visible with PDF buttons
12. Capture final screenshot as evidence

## Credential Fetch

Before any browser action, fetch credentials:
```bash
bun run "${CLAUDE_PLUGIN_ROOT}/scripts/op-client.ts" <persona>
```
If credentials fail to resolve, halt with clear error before opening any browser page.

## Trigger keywords

round-trip, SL02, fee statement, insertJob, DC pipeline, submit job, student card visibility, isolated context, Okta SSO, onboarding wizard
