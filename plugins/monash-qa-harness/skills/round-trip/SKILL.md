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

Resolve `scripts/...` paths relative to `${CLAUDE_PLUGIN_ROOT}`.

Require a student LOGIN `persona` resolved with `getPersona(key)` from
`scripts/personas.ts`. Reject unknown keys, DOCUMENT bundles and non-student
roles before submission. Use the supplied `selection-id`, the most recently
seeded ID in this session, or ask for one. Nathan completes student sign-in
and MFA in the isolated page; credential retrieval is not a prerequisite.

## Submit, await and observe

Read [the full round-trip recipe](workflows/sl02-fee-statement.md) before
submission and [known issues](../shared-knowledge/references/known-issues.md)
for the relevant form, polling and identity branches. Apply L11 using this
recipe's fresh per-run context label.

1. Open the SL02 staff card Add form. Fill Application=`STUDENT_AR`, Selection
   ID, Term=`202630`, Academic Year=`2026`, Currency=`AUD`, Document Type=`Fee Statement`.
   Term is required for every population.
2. Submit and retain the `insertJob` response's job ID. An HTTP success proves
   submission only. Refresh the authenticated staff history view every 15 seconds
   until `Completed` or `Failed`, with a 10-minute budget. The recipe describes
   the optional polling helper when a trusted caller already supplies its
   authenticated inputs. Typical pipeline latency is 5 to 10 minutes.
3. On `Failed`, return the error and halt. On `Completed`, open View Details
   and capture a screenshot.
4. Open a new isolated Chrome context for the target student; matest Sign Out
   retains Okta identity. Follow the recipe's harness-owned human sign-in
   handoff in that same isolated page. Resume after Nathan confirms sign-in,
   take a fresh snapshot and verify the signed-in student identity against the
   resolved persona before collecting visibility evidence. Complete first-login
   onboarding if shown.
5. Find the Monash Fee Statement Student Card. Confirm the statement row and
   PDF buttons, then capture final screenshot evidence.

Return the submitted job ID, terminal status and student visibility evidence.
A completed staff job with no student observation leaves the round trip incomplete.
