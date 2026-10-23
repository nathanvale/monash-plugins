---
name: seed-population
description: "Create a matest Banner population selection and student members through GLRSLCT and GLAEXTR. Returns the saved Selection ID and member count."
argument-hint: "[application-code] [selection-id] [persona1,persona2,...]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__press_key, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page
disable-model-invocation: true
---

# Seed a Banner population

Create the matest GLRSLCT header and GLAEXTR members, then return the confirmed
Selection ID for `round-trip`. Both forms write live Banner data.

Supply `application-code`, `selection-id` and comma-separated persona keys, for
example `STUDENT_AR`, `NV_SPIKE_DELETEME_2` and `aaae0001`. Use
`NV_SPIKE_DELETEME_N` for disposable spike selections. If all arguments are
absent, ask for all three before proceeding.

## Seed and confirm

1. Resolve each persona's Banner ID through `scripts/personas.ts`, or obtain
   explicit Banner IDs from the user. Read the [persona registry](../shared-knowledge/references/personas.md)
   when identity mapping needs clarification.
2. Read [Banner iframe driving](../shared-knowledge/references/banner-iframe-driving.md)
   before form actions. UIDs regenerate on snapshots; direct URLs with
   `ban_args={}` require every Key Block field again. Use the findings by
   meaning in [known issues](../shared-knowledge/references/known-issues.md).
3. Follow [GLRSLCT and GLAEXTR](workflows/glrslct-glaextr.md) to create the
   header and save each member. Capture screenshot evidence after each save.
4. Confirm the saved member count before returning the Selection ID:

   ```
   Seeded: NV_SPIKE_DELETEME_2 (STUDENT_AR) — 1 member(s): 40001119 (aaae0001)
   ```

Finish with the actual Selection ID, application, count and resolved members.
An unconfirmed save remains incomplete.
