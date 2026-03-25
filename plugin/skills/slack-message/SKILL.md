---
name: slack-message
description: Send a Slack DM or channel message. Handles person lookup, Slack ID resolution, message drafting, clipboard copy, and opening the conversation. Use when the user says "message X", "DM X", "slack X", or "send X a message". Also SUGGEST proactively when conversation produces a natural message to send -- e.g. drafting a question for someone, following up on a task, or discussing what to tell a colleague.
argument-hint: "<person-or-channel> [message text]"
allowed-tools:
  - Read
  - Glob
  - Grep
  - Bash
  - mcp__slack__users_search
  - mcp__slack__channels_list
---

# Slack Message

Send a Slack DM or channel message end-to-end. The Slack MCP tools are read-only, so this skill prepares the message on the clipboard and opens the conversation for the user to paste.

## Config

- **Workspace URL:** Read from `memory/reference_monash-dev-resources.md` (field: "Slack workspace")
- **People:** Read from `memory/people/*.md` (frontmatter: `slack_username`, `email`, `name`)
- **Channels:** Read from `memory/context/monash-slack-channels.md` (table: Channel, ID, Purpose)

## Arguments

```
/slack-message <person-or-channel> [message text]
```

- `<person-or-channel>` — a person's name (e.g. "Daniel Ngo", "Daniel", "Dan") or a channel name (e.g. "#smst-developer-network")
- `[message text]` — optional. If provided, skip drafting and go straight to confirm. If omitted, ask the user what they want to say or draft based on context.

## Workflow

### Step 0: Interactive router (no arguments)

If no arguments are provided, build and show a numbered menu dynamically:

1. **Glob `memory/people/*.md`** and read each file's frontmatter
2. **Filter** to people with `status: "active"` and `slack_username` set (non-empty)
3. **Read `memory/context/monash-slack-channels.md`** for the channel table
4. **Display** the menu with DMs first, then channels:

```
Where do you want to send a message?

**Direct Messages**
1. Daniel Ngo (@dngo0007)
2. Piyush Shukla (@pshukla)
...

**Channels**
8. #smst-developer-network -- Dev hub
9. #smst-cx-ux -- Design updates
...

Pick a number (or type a name/channel):
```

5. Accept a number or freeform name/channel input
6. Proceed to Step 1 with the resolved recipient

### Step 1: Resolve the recipient

**For people:**

1. Search `memory/people/` for a matching person file:
   ```
   Glob pattern: memory/people/*{name}*
   ```
2. Read the person file to get `slack_username` and `email`
3. **Disambiguation:** If multiple people match (e.g. "Daniel" matches Daniel Ngo and Daniel Waghorn), list the matches and ask the user which one
4. Search Slack for their user ID and DM channel ID:
   ```
   mcp__slack__users_search(query: "{slack_username}")
   ```
5. Extract `UserID` and `DMChannelID` from the result

**For channels:**

1. If the argument starts with `#`, it's a channel
2. Check `memory/context/monash-slack-channels.md` first for a known channel ID
3. If not found there, search Slack:
   ```
   mcp__slack__channels_list(channel_types: "public_channel,private_channel")
   ```
4. Find the matching channel ID

### Step 2: Draft the message

- If message text was provided in the arguments, use it as-is
- If not, ask the user what they want to say
- If the user asks you to draft something, write it and confirm before proceeding

### Step 3: Confirm with the user

Show the message and recipient:

```
Sending to: Daniel Ngo (@dngo0007)
Message: <the message>
```

Wait for confirmation before proceeding.

### Step 4: Copy to clipboard

**CRITICAL:** Use `printf` with a heredoc, never `echo -n` (which backslash-escapes `!` and other characters).

For simple single-line messages:
```bash
printf '%s' "message text here" | pbcopy
```

For multiline or messages with special characters:
```bash
cat <<'CLIPBOARD' | pbcopy
message text here
with multiple lines
and special chars like ! and "quotes"
CLIPBOARD
```

### Step 5: Open the conversation

**CRITICAL:** Use the web URL pattern. The `slack://` deep link protocol does NOT work.

Read the workspace URL from `memory/reference_monash-dev-resources.md`, then:

```bash
open "https://{workspace}/archives/{CHANNEL_ID}"
```

- For DMs: use the `DMChannelID` (starts with `D`)
- For channels: use the channel ID (starts with `C`)

### Step 6: Tell the user to paste

Tell the user the message is on their clipboard and to Cmd+V and send.

## Rules

- **NEVER use `echo -n`** for clipboard — it corrupts messages with backslashes
- **NEVER use `slack://` URLs** — they don't work, use web archive URLs instead
- **ALWAYS confirm** the message with the user before copying to clipboard
- **ALWAYS check `memory/people/`** before searching Slack — the person file has the `slack_username` which gives better search results
- **ALWAYS disambiguate** when multiple people match a name query — never guess
- **ALWAYS read config from memory files** — never hardcode workspace URL, channel IDs, or people
- If the Slack MCP tools fail, ask the user to reconnect via `/mcp` command
- If no person file exists, search Slack directly by name/email

## Examples

```
/slack-message Daniel What Jira boards should I use for Squad 2?
/slack-message #smst-developer-network Hey team, quick question about the SDK setup
/slack-message Piyush
/slack-message                          # shows interactive router
```
