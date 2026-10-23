---
name: update-plugin
description: "Prepare a Monash plugin release and verify native updates. Use after changing plugin skills, agents or runtime files."
argument-hint: "[patch|minor|major]"
disable-model-invocation: true
---

# Update plugin

Follow [release and update plugins](../../../docs/plugin-updates.md) from the task
worktree. Use the selected plugin's actual source under `plugins/` and bump its
native manifests together. Default an omitted bump type to patch; reject an
unrecognized type.

Run the shared release check against the destination commit and the applicable
package checks before publishing the task branch as a PR. Stage only intended
files. Merge and release only within the user's authorization.

After an authorized release, use the shared update command for each selected
harness on each machine. Report the verified source commit and installed version
separately from activation in a fresh session. Native update success alone does
not establish either state.
