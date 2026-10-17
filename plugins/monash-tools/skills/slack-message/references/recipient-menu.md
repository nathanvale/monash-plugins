# Select a recipient without arguments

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
6. Continue [recipient resolution](../SKILL.md#resolve-the-recipient) with the selected person or channel.
