---
name: slack-message
description: "Prepare or send a Slack DM or channel message through Codex native Chrome browser and computer controls."
argument-hint: "<person-or-channel> [message text]"
---

# Write a Slack message in Chrome

Use Codex's native `@Chrome` browser controls for Slack's web UI. Use native
computer controls on that same Chrome window when browser controls cannot
reach a visible control. Slack connectors, MCP tools, API calls, native Slack
and shell clipboard commands are outside this workflow.

## Establish the request

Reuse the named recipient and supplied text. Preserve supplied text exactly;
ask what to say when it is missing, or draft from context when requested.
With no recipient, read [the recipient menu](references/recipient-menu.md).

A prepare or draft request ends with an unsent draft. Send only when the user
has explicitly authorized the recipient and exact message. Carry that approval
forward; if either changes, confirm the change before sending. A delegated or
herdr-projects board-started agent ends at an unsent draft and returns it to
the foreground, even when its task names the recipient and message.

## Resolve the recipient

Select Chrome through the available native browser entry point and read its
returned API documentation before interacting. A browser-family `@Chrome`
mention selects the browser; a tab mention identifies a particular tab. Reuse
an observed Slack tab, or open the user-specified workspace in Chrome.

Verify the workspace in the UI. Use Slack search or its conversation switcher
to locate the person or channel, then check the conversation header and person
profile or channel details. Resolve ambiguous identities before composing.
Local memory may supply names or workspace hints; verify the destination in
Slack rather than requiring a local directory or manually constructing IDs.

If Chrome controls or an authenticated Slack tab are unavailable, report the
missing capability or let the user finish sign-in in Chrome, then resume.

## Compose and verify

Use controls and locators obtained from the live page, or current screenshots
with documented native computer actions. Enter the message in the verified
conversation's composer, preserving paragraphs. Preserve an existing draft;
ask before replacing it. Use a supported fill operation that inserts text
without submitting. For keyboard entry, type paragraphs separately and insert
line breaks with Shift+Enter. Keep plain Enter unpressed while drafting.
Inspect the completed draft before sending. See Slack's
[line break guidance](https://slack.com/help/articles/202288908-Format-your-messages-in-Slack).

For a draft, leave the text unsent and report its workspace and conversation.
For an authorized send, activate Send once and inspect the conversation for
the posted message with the expected text and author. Report sent only after
that evidence appears. If the outcome is unclear, inspect the same conversation.
Retry only if the UI proves the send failed. Otherwise report the outcome as
unknown and stop, leaving any retry to the user.
