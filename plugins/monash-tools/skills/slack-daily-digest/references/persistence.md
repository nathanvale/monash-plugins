# Save and report the digest

## Existing digest

```
Glob: docs/slack-digests/YYYY-MM-DD.md
```

If today's digest already exists, show a diff of new messages since last pull. Don't overwrite.

## Read the template and write the digest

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
| --- | --- | --- |
| {name} | @username | {where they appeared} |
