---
name: cleanup
description: "Mark Banner population selections for deletion via GLRSLCT on matest. Use after QA runs to clean up disposable spike populations (e.g. NV_SPIKE_DELETEME_*). Writes live to matest."
argument-hint: "[selection-id-glob?]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__press_key, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page
disable-model-invocation: true
---

# monash-qa-harness:cleanup

# tier: 2 — writes to matest Banner (GLRSLCT deletion flag)

Mark one or more Banner population selections for deletion. Default target: `NV_SPIKE_DELETEME_*` — all spike populations created by this harness.

This does NOT delete DC pipeline history rows or Ethos job records — those are separate Banner processes. This marks the GLRSLCT population definition for cleanup.

See `/monash-qa-harness:shared-knowledge` for Banner iframe quirks. Key learning: L1 (uid regen — always re-snapshot before each action).

## Arguments

| Argument | Default | Example | Notes |
|----------|---------|---------|-------|
| `selection-id-glob` | `NV_SPIKE_DELETEME_*` | `NV_SPIKE_DELETEME_2` | Exact Selection ID or glob. Use `*` only when you intend to clean all spike pops. |

If called with no arguments, confirm with the user before defaulting to `NV_SPIKE_DELETEME_*`.

## Steps

1. Navigate to GLRSLCT:
   ```
   URL: https://experience-test.elluciancloud.com.au/matest/page/all-accounts/Ellucian/Banner%20in%20Experience/BannerSearchCard/BannerAdmin?form=GLRSLCT&ban_args={}&ban_mode=xe
   ```

2. In the Key Block, enter Application=`STUDENT_AR` and Selection ID (exact match or use Banner's F7 filter for glob patterns). Click Go.

3. In the Edit Block, locate the **Delete** checkbox or use the Banner delete record action (`Shift+F6`). Mark the population for deletion.

4. Save with `F10`. Confirm success toast: `Transaction Processed.`

5. Repeat for each matching population.

6. Report: list of selection IDs cleaned up.

## Safety

- Only clean up `NV_SPIKE_*` or your own disposable test populations
- Do NOT delete shared populations used by Lakshmi (`LAKS_*`) or Aishwarya (`AISHWARYA_*`)
- If unsure, ask the user to confirm before each deletion

## Trigger keywords

cleanup, delete population, GLRSLCT delete, NV_SPIKE_DELETEME, remove test data, clean up spike populations
