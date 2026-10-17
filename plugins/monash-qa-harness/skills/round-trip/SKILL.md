---
name: round-trip
description: "Submit an SL02 fee-statement job on matest, await terminal pipeline status and verify its student-card row in an isolated context."
argument-hint: "[persona] [selection-id?]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__press_key, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page, mcp__chrome-devtools__new_page, mcp__chrome-devtools__list_network_requests, mcp__chrome-devtools__get_network_request
disable-model-invocation: true
---

# Run the SL02 fee-statement round trip

Submit a staff fee-statement job on matest, wait for terminal pipeline status,
then observe its statement as the student in an isolated Chrome context. This
writes a live DC pipeline job.

Require a LOGIN `persona` with a valid 1Password item. Use the supplied
`selection-id`, the most recently seeded ID in this session, or ask for one.
Before browser work, resolve the supplied key to a `Persona` through
`scripts/personas.ts`, then await imported `getCreds(resolvedPersona)` from `scripts/op-client.ts` in a trusted
in-memory helper or browser handoff. Keep credential values out of transcripts.

Halt with the credential error if resolution fails.

## Submit, await and observe

Read [the full round-trip recipe](workflows/sl02-fee-statement.md) before
submission and [known issues](../shared-knowledge/references/known-issues.md)
for the relevant form, polling and identity branches.

1. Open the SL02 staff card Add form. Fill Application=`STUDENT_AR`, Selection
   ID, Term=`202630`, Academic Year=`2026`, Currency=`AUD`, Document Type=`Fee Statement`.
   Term is required for every population.
2. Submit and retain the `insertJob` response's UUID. An HTTP success proves
   submission only. Poll history through the supported authenticated route
   until `Completed` or `Failed`. The helper `scripts/verify-history-row.ts`
   exports `pollUntilTerminal(options)`; executing the module alone does not
   start polling. Use interval 15 seconds,
   budget 10 minutes. Typical pipeline latency is 5 to 10 minutes.
3. On `Failed`, return the error and halt. On `Completed`, open View Details
   and capture a screenshot.
4. Open a new isolated Chrome context for the target student; matest Sign Out
   retains Okta identity. Follow the current
   browser owner from installed `monash-tools:extension-delivery`
   (`references/browser.md`, resolved through the active skill catalog)
   for sign-in in that context, including human authentication when required.
   The legacy Okta reference supplies dated screen evidence only. Complete
   first-login onboarding if shown.
5. Find the Monash Fee Statement Student Card. Confirm the statement row and
   PDF buttons, then capture final screenshot evidence.

Return the submitted UUID, terminal status and student visibility evidence.
A completed staff job with no student observation leaves the round trip incomplete.
