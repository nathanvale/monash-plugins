---
name: slack-daily-digest
description: "Summarise watched Slack channels, mentions and DMs through Codex native Chrome controls into a dated digest, with optional unread and commitment scans."
argument-hint: "[--deep] [--channel #name] [--days N]"
---

# Collect a Slack digest in Chrome

Read Slack's web UI with Codex's native `@Chrome` browser controls. Use native
computer controls on that same Chrome window when browser controls cannot
reach a visible control. Slack connectors, MCP tools, API calls and the native
Slack app are outside this workflow.

Default lookback is one day; `--days N` overrides it. `--deep` uses seven days
unless `--days` is supplied, and adds all unreads and commitment searches.
`--channel #name` limits collection to that channel. Establish the date range
in Australia/Melbourne and verify Slack's displayed dates at its boundaries.

## Watched channels

These are the default watched channels; edit this table to change that set.

| Channel | Purpose |
| --- | --- |
| `#smst-developer-network` | Squad 2 development, PRs, technical decisions and onboarding |
| `#smst-cx-ux` | Design system, Figma links and UX decisions |
| `#smst-design-x-dev-royale` | Design/development handover and component specs |
| `#smst-program-team-updates` | Program announcements |

## Collect and save

1. Select Chrome through its native browser entry point and read the returned
   API documentation. Reuse an observed Slack tab, or open the user-specified
   workspace in Chrome. Verify the workspace in the UI. If controls or sign-in
   are unavailable, report the gap or let the user finish sign-in, then resume.
2. Read [collection](references/collection.md) for UI collection, thread expansion,
   extraction and the deep branch. Skip bots and muted channels unless selected
   with `--channel`. Cap thread expansions at five per channel. Read messages
   without posting, reacting or changing notification settings.
3. Check today's `docs/slack-digests/YYYY-MM-DD.md` before writing. Existing
   digests are append-only; show new-message differences without overwriting.
4. Read [persistence](references/persistence.md) before saving. Use the local
   `Templates/digest.md` when available. Copy message links from Slack's UI;
   report coverage gaps and counts of inspected items rather than implying a
   complete workspace scan.
5. Present extracted action items and ask before TASKS.md sync. Add tasks or
   memories only with the user's authorization.

Finish with the date range, observed mention/DM and channel counts, extracted
item counts, coverage gaps, and saved path or existing-digest differences.
Collection alone does not prove the digest was saved.
