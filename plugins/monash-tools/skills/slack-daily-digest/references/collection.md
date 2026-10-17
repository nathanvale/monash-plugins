# Collect Slack evidence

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


## Deep Mode (`--deep`)

Everything in default, plus:

1. **All unreads** -- `conversations_unreads` with no caps, all channel types
2. **Commitment search** -- `conversations_search_messages` for:
   - "I'll", "I will", "by Friday", "action item", "TODO"
   - Messages from Nathan (to find own commitments made)
3. **Wider channel scan** -- past 7 days instead of 1
4. **People cross-reference** -- compare all mentioned users against CLAUDE.md People section, flag unknown people
