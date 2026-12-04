---
name: monash-qa-okta-auth
description: "Review legacy monashuniqa.oktapreview.com authentication evidence when diagnosing or migrating an old integration. Current sign-in follows the native browser owner."
disable-model-invocation: true
argument-hint: "[url]"
allowed-tools: Bash(agent-browser *), Bash(op *)
---

# MonashQA Okta migration reference

For current interactive authentication, read the installed
[native browser owner](../extension-delivery/references/browser.md) and retain
the caller's chosen signed-in surface. The configured generic
browser-automation catalog at `~/.config/side-quest/browser-automation/config.yaml`
and `profile: MonashQA` are migration-era bindings; verify capability with
the current owner before relying on them.

When diagnosing a legacy integration or migrating tenant-specific behaviour,
read [dated debug evidence](references/direct-debug.md). It retains observed
selectors, credential references, reset differences, catalog keys and exact
historical commands. Fixed CDP ports and old transport paths are not a
current executable front door.

Finish current authentication only after expected target content is visible.
For a read-only migration review, return supported mappings, conflicts and
unproved runtime assumptions to its owner.
