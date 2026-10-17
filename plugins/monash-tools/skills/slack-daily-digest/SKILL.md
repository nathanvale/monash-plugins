---
name: slack-daily-digest
description: "Summarise watched Slack channels, mentions and DMs into a dated digest; optionally scan all unreads or one channel, then propose task sync."
argument-hint: "[--deep] [--channel #name] [--days N]"
allowed-tools:
  - Read
  - Write
  - Glob
  - Grep
  - mcp__slack__conversations_history
  - mcp__slack__conversations_unreads
  - mcp__slack__conversations_search_messages
  - mcp__slack__conversations_replies
  - mcp__slack__channels_list
  - mcp__slack__users_search
---

# Collect a Slack digest

Summarise watched-channel activity, mentions, DMs, decisions, links and action
items into `docs/slack-digests/YYYY-MM-DD.md`. Default lookback is one day;
`--days N` overrides it. `--channel #name` selects one channel;
`--deep` adds all unreads and commitment search with a seven-day scan.

## Watched Channels

These are the default watched channels; edit this table to change that set.

| Channel | Purpose |
| --- | --- |
| `#smst-developer-network` | Squad 2 development, PRs, technical decisions and onboarding |
| `#smst-cx-ux` | Design system, Figma links and UX decisions |
| `#smst-design-x-dev-royale` | Design/development handover and component specs |
| `#smst-program-team-updates` | Program announcements |

## Collect and save

1. If Slack MCP is unavailable, return: "Slack MCP not connected. Check
   .mcp.json and restart Claude Code."
2. Read [collection](references/collection.md) for exact mention/DM/history
   calls, important-thread expansion, extraction categories and the optional
   deep branch. Skip bot/automated messages and muted channels unless
   explicitly requested with `--channel`. Cap expansions at five per channel.
3. Check today's digest before writing. Files are append-only: when it exists,
   show new-message differences rather than overwrite earlier content.
4. Read `Templates/digest.md` and [persistence](references/persistence.md).
   Keep exact frontmatter, sections, counters and Slack message permalinks
   (`https://monash-esol.slack.com/archives/CHANNEL_ID/pMESSAGE_TS`).
5. Present extracted action items and ask before TASKS.md sync. Never add tasks
   or memories automatically.

Finish with date, mention/DM counts, watched/active channel counts, action item,
decision and link counts, and saved path or append-only diff disposition.
Collection alone does not prove the digest was saved.
