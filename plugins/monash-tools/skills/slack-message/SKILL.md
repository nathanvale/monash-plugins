---
name: slack-message
description: "Prepare a Slack DM or channel message by resolving its recipient, confirming text, copying safely and opening the conversation for the user to send."
argument-hint: "<person-or-channel> [message text]"
allowed-tools:
  - Read
  - Glob
  - Grep
  - Bash
  - mcp__slack__users_search
  - mcp__slack__channels_list
---

# Prepare a Slack message

Resolve a person/channel, prepare the approved message on the clipboard and
open its conversation for Nathan to paste and send. Available Slack tools are
read-only; this skill does not establish a sent message.

Use `/slack-message <person-or-channel> [message text]`. Supplied text is used
as-is. Without text, ask what to say or draft from context when requested.
With no recipient, read [the recipient menu](references/recipient-menu.md)
before listing available people and channels. Reuse an already named recipient.

## Resolve the recipient

Read configuration from its current memory owner:

- Workspace: `memory/reference_monash-dev-resources.md`, "Slack workspace".
- People: `memory/people/*.md`, fields `slack_username`, `email`, `name`.
- Channels: `memory/context/monash-slack-channels.md`, Channel/ID/Purpose table.

For a person, match the local person file first (`memory/people/*{name}*`).
If multiple people match, ask which one. Search
`mcp__slack__users_search(query: "{slack_username}")` and retain `UserID` and
`DMChannelID`. If no person file exists, search Slack by name/email.

For a `#channel`, use its known memory ID or discover via
`mcp__slack__channels_list(channel_types: "public_channel,private_channel")`.
Resolve actual IDs; never hardcode them or workspace configuration. If Slack
tools fail, ask the user to reconnect via `/mcp`.

## Confirm, copy and open

Show resolved recipient and exact message and wait for confirmation before
copying. Explicit draft requests permit drafting; they do not replace this
clipboard confirmation boundary.

Copy the confirmed text with a quoted heredoc so shell expansion cannot alter it:

```bash
cat <<'CLIPBOARD' | pbcopy
message text here
with multiple lines
and special chars like ! and "quotes"
CLIPBOARD
```

`echo -n` corrupts backslashes. Open the resolved workspace conversation with
its web archive URL; `slack://` is unsupported:

```bash
open "https://{workspace}/archives/{CHANNEL_ID}"
```

DM channel IDs start with `D`; channels start with `C`. Finish by telling Nathan
the message is on the clipboard and to Cmd+V and send. Report it as prepared,
not sent.
