# Select a recipient without arguments

When the request omits a recipient, offer a numbered menu if local contacts
are available:

1. Read `memory/people/*.md` frontmatter. Include people with `status: "active"`
   and a non-empty `slack_username`.
2. Read `memory/context/monash-slack-channels.md` for channel names and purposes.
3. List people first, then channels. Accept a number or a freeform name/channel.

If those files are absent or empty, ask for a name or channel. A local directory
is optional; resolve the selection through
[Slack's UI in Chrome](../SKILL.md#resolve-the-recipient).
