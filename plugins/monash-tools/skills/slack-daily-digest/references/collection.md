# Collect Slack evidence through Chrome

Use locators obtained from the live Slack page or current screenshots with
supported native computer actions. Use Slack's visible search, filters,
conversation list and thread pane; private application state and network APIs
are outside the browser UI workflow.

## Default collection

Unless `--channel` limits the request to one channel:

1. Open Slack's mentions view or search for mentions of the signed-in user in
   the requested date range. Inspect up to 20 conversations and 10 matching
   messages per conversation.
2. Open the DM list or use Slack search filters for DMs. Inspect up to 10
   conversations and five messages per conversation in the date range.
3. Open each watched channel. Inspect its history or search within that channel
   using the date filters. Continue through loaded results until reaching the
   start of the range or an access/loading limit.

With `--channel`, apply the date range to that channel alone. Include its
messages even if muted or automated, as explicitly requested.

Prefer reading search and Activity results. Before opening unread conversations,
tell the user that Slack may mark them read, according to their
[Mark as Read preference](https://slack.com/help/articles/360043037853-Manage-your-Mark-as-Read-preference).
Keep those preferences unchanged. Use dates and message links for coverage and
deduplication; an emptied unread view does not prove
that all activity was inspected. Record limits, inaccessible conversations and
unloaded results. Distinguish no matching messages from unavailable evidence.

## Important threads

For relevant messages with two or more replies or reactions, open the thread
pane and read the parent and replies. Expand at most five threads per channel.
Record when that cap leaves relevant threads unread.

Use each source message's menu to copy its link through native browser or
computer controls. Retain the exact URL supplied by Slack. If a link is
unavailable, record the conversation, author and timestamp and label the link
missing; do not construct an ID or permalink.

## Extraction

Collect direct asks, commitments, PR review requests and meeting requests as
action items. Retain the assignee and due date when stated. Separate decisions
from proposals. Collect relevant Bitbucket, Figma, Drive, Confluence and Jira
links with their context.

Compare mentioned people with the available project people directory or
`CLAUDE.md` People section. List unknown people in New People. If neither
source exists, report that the comparison was unavailable.

## Deep collection

With `--deep`, also inspect all accessible unreads in the selected scope and
search for commitments such as "I'll", "I will", "by Friday", "action item"
and "TODO". Search the signed-in user's messages for their own commitments.
Apply the chosen date range, which defaults to seven days in this mode.
With `--channel`, keep these searches within that channel.

Use Slack's UI filters and paginate or scroll through results. Deduplicate by
message link across searches. Report remaining results or inaccessible views;
label the digest partial whenever the requested scope remains uninspected.
