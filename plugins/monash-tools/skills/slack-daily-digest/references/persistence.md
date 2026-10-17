# Save and report the digest

## Existing digest

Read `docs/slack-digests/YYYY-MM-DD.md` if it exists. Compare source links with
the collected messages and show the new-message differences. Preserve the
existing file. Append only if the user requests the update.

## New digest

Use `Templates/digest.md` when it exists. Otherwise use the fields and sections
below. Resolve the output path in the user's project or configured knowledge
owner before writing; follow that owner's write procedure. Inside a
herdr-projects board task, write no file in the task's worktree, because the
board commits and pushes what is left there; return the digest for the
foreground to save.

| Field | Value |
| --- | --- |
| `type` | `"digest"` |
| `created` | today's date in Australia/Melbourne |
| `status` | `"complete"` when requested collection finished; `"partial"` when coverage has gaps |
| `summary` | `"Slack digest for YYYY-MM-DD"` |
| `digest_date` | the date being digested |
| `source` | `"slack"` |
| `workspace` | the workspace verified in Chrome |
| `channels` | channels with observed activity |
| `mentions` | count of inspected mentions |
| `action_items` | count of extracted action items |
| `template_version` | `1` |

Include the requested date range and coverage limits. Counts refer to inspected
messages, never inferred totals. Distinguish zero matches from an unavailable
view.

## Content sections

- Mentions & DMs: group by sender and link to the source messages.
- Channel Activity: use one `### #channel-name` heading per channel with activity.
- Action Items: use `- [ ] {action} (from: @person in #channel)` with a source link.
- Decisions: use `- {decision} (from: @person in #channel)` with a source link.
- Links: use a table with Link, Context and Channel columns.
- New People: use a table with Name, Username and Context columns. State when
  the people comparison was unavailable.

Keep unavailable message links explicitly marked. A channel URL is not a
message permalink. Verify the saved file before reporting its path.
