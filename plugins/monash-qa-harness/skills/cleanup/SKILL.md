---
name: cleanup
description: "Mark disposable Banner population definitions for deletion on matest. Requires a target selection or confirmation of the default spike glob."
argument-hint: "[selection-id-glob?]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__press_key, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page
disable-model-invocation: true
---

# Clean disposable Banner populations

Mark GLRSLCT population definitions for deletion on matest. This live write does
not remove DC pipeline history or Ethos job records.

Use an exact Selection ID or the requested glob. With no argument, confirm
before using `NV_SPIKE_DELETEME_*`; `*` means all matching spike populations.
Only clean `NV_SPIKE_*` or your own disposable populations. Preserve shared
`LAKS_*` and `AISHWARYA_*` selections. Ask before a deletion whose ownership is
unclear.

Before Banner actions, read [iframe driving](../shared-knowledge/references/banner-iframe-driving.md).
Re-snapshot before every action because UIDs regenerate.

## Mark and verify

1. Navigate to GLRSLCT:
   ```
   URL: https://experience-test.elluciancloud.com.au/matest/page/all-accounts/Ellucian/Banner%20in%20Experience/BannerSearchCard/BannerAdmin?form=GLRSLCT&ban_args={}&ban_mode=xe
   ```
2. Enter Application=`STUDENT_AR` and the exact Selection ID in the Key Block.
   For a glob, use Banner's F7 filter. Click Go.
3. Set the Edit Block **Delete** checkbox, or use the delete record action
   (`Shift+F6`). Save with `F10` and observe `Transaction Processed.`
4. Repeat for each requested match. Return only the selection IDs whose saves
   were confirmed, with any failure or unconfirmed outcome.
