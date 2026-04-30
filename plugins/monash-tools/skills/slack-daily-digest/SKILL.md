---
name: slack-daily-digest
description: Pull daily digest from watched Slack channels. Summarises messages, extracts action items, flags @mentions and DMs. Use when the user says "slack digest", "what's happening on slack", or "check slack".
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

# Slack Daily Digest

Pulls a daily digest from watched Slack channels, summarises activity, and surfaces action items for TASKS.md.

## Watched Channels

These channels are pulled every run (default mode):

| Channel | Why |
|---------|-----|
| `#smst-developer-network` | Squad 2 dev hub -- PRs, tech decisions, onboarding |
| `#smst-cx-ux` | Design system updates, Figma links, UX decisions |
| `#smst-design-x-dev-royale` | Design-dev handover, component specs |
| `#smst-program-team-updates` | Program-wide announcements |

To add or remove channels, edit this table.

## Usage

```bash
/slack-daily-digest              # Default: watched channels + @mentions + DMs
/slack-daily-digest --deep       # Full scan: all unreads + commitment search
/slack-daily-digest --channel #smst-developer-network  # Single channel only
/slack-daily-digest --days 3     # Look back 3 days (default: 1)
```

## Default Mode

### Step 1: Check @mentions and DMs

High-signal items first:

```
conversations_unreads(
  channel_types: "all",
  mentions_only: true,
  include_messages: true,
  max_channels: 20,
  max_messages_per_channel: 10
)
```

Then DMs:

```
conversations_unreads(
  channel_types: "dm",
  include_messages: true,
  max_channels: 10,
  max_messages_per_channel: 5
)
```

### Step 2: Pull watched channels

For each channel in the Watched Channels table:

```
conversations_history(
  channel_id: "#channel-name",
  limit: "1d"   # or --days N
)
```

If `--channel` flag is passed, only pull that one channel.

### Step 3: Expand important threads

For messages with 2+ replies or reactions, fetch the thread:

```
conversations_replies(
  channel_id: "CHANNEL_ID",
  thread_ts: "MESSAGE_TS",
  include_parent: false
)
```

Cap at 5 thread expansions per channel to avoid token bloat.

### Step 4: Extract and categorise

From all messages, extract:

**Action items** -- messages that contain:
- Direct asks ("can you", "please", "@nathan")
- Commitments from others ("I'll send", "will update")
- PR review requests with Bitbucket links
- Meeting scheduling requests

**Decisions** -- messages that contain:
- "decided", "agreed", "going with", "let's do"
- Architecture/tool choices
- Process changes

**Links** -- collect:
- Bitbucket PR links
- Figma links
- Google Drive links
- Confluence/Jira links

**People** -- note anyone mentioned who isn't in CLAUDE.md People section.

### Step 5: Check for existing digest

```
Glob: docs/slack-digests/YYYY-MM-DD.md
```

If today's digest already exists, show a diff of new messages since last pull. Don't overwrite.

### Step 6: Read template and write digest

```
Read: Templates/digest.md
```

Create `docs/slack-digests/YYYY-MM-DD.md` using the template. Fill frontmatter:

| Field | Value |
|-------|-------|
| `type` | `"digest"` |
| `created` | today's date |
| `status` | `"complete"` |
| `summary` | `"Slack digest for YYYY-MM-DD"` |
| `digest_date` | the date being digested |
| `source` | `"slack"` |
| `workspace` | `"monash-esol"` |
| `channels` | list of channels that had activity |
| `mentions` | count of @mentions found |
| `action_items` | count of action items extracted |
| `template_version` | `1` |

Fill content sections:

**Mentions & DMs** -- @mentions and DM messages, grouped by sender

**Channel Activity** -- one `### #channel-name` sub-heading per watched channel with activity. Summarise key messages.

**Action Items** -- formatted as `- [ ] {action} (from: @person in #channel)`

**Decisions** -- formatted as `- {decision} (from: @person in #channel)`

**Links**

| Link | Context | Channel |
|------|---------|---------|
| {url} | {what it is} | #channel |

## New People

| Name | Username | Context |
|------|----------|---------|
| {name} | @username | {where they appeared} |
```

### Step 7: Offer TASKS.md sync

If action items were extracted, present them:

```
Found N action items from Slack. Add to TASKS.md?

1. Review Storybook PR #3 (from Daniel Ngo in #smst-developer-network)
2. Check SMST Design System Figma file (from Kristin Mark in #smst-design-x-dev-royale)

[y/n/select numbers]
```

Never auto-add to TASKS.md -- always confirm.

### Step 8: Report

```
Slack digest for YYYY-MM-DD:
- Mentions: N (@mentions), M (DMs)
- Channels: K watched (L with activity)
- Action items: N extracted
- Decisions: N captured
- Links: N collected
- Saved to: docs/slack-digests/YYYY-MM-DD.md
```

## Deep Mode (`--deep`)

Everything in default, plus:

1. **All unreads** -- `conversations_unreads` with no caps, all channel types
2. **Commitment search** -- `conversations_search_messages` for:
   - "I'll", "I will", "by Friday", "action item", "TODO"
   - Messages from Nathan (to find own commitments made)
3. **Wider channel scan** -- past 7 days instead of 1
4. **People cross-reference** -- compare all mentioned users against CLAUDE.md People section, flag unknown people

## Rules

- Default lookback is 1 day (override with `--days N`)
- Skip bot messages and automated notifications
- Preserve Slack message links where possible (link format: `https://monash-esol.slack.com/archives/CHANNEL_ID/pMESSAGE_TS`)
- Never auto-add tasks or memories -- always confirm
- If Slack MCP tools are unavailable, fail with: "Slack MCP not connected. Check .mcp.json and restart Claude Code."
- Thread expansion capped at 5 per channel (prevents token bloat)
- Muted channels are skipped unless explicitly requested with `--channel`
- Digest files are append-only -- if run twice in a day, show diff of new messages
