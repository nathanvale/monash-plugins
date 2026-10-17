# Persist the source note

## Note Writing Rules

Use `Templates/confluence-doc.md` for the exact field names and section order.

Frontmatter should include:

- `type: "confluence-doc"`
- `created: "{date}"`
- `status: "active"`
- `summary`: short summary of the imported page
- `source: "confluence"`
- `source_url`
- `source_space`
- `source_page_id`
- `source_title`
- `source_last_modified`
- `template_version: 1`

Only persist optional fields when they have real values. Do not write blank placeholders such as `source_last_modified: ""`.

Normalize `source_last_modified` to `YYYY-MM-DD` when possible. If the source exposes a full timestamp, keep only the calendar date unless time precision is genuinely important.

### Slug Generation

1. Start from `source_title` if available, otherwise the provided title
2. Strip noisy prefixes like the space key when duplicated in the title
3. Convert to kebab-case
4. Collapse duplicate hyphens
5. Truncate so the final slug, including any collision suffix, is at most 80
   characters, with no trailing hyphen

If the target path already exists, append `-2`, `-3`, and so on, shortening
the base so the whole slug stays within 80 characters, until the path is
unused.

## Body Structure

Populate these sections:

- `## Summary`: concise synopsis for humans and RAG ranking
- `## Why It Matters`: why this page matters in SMST context
- `## Key Facts`: factual bullets, definitions, constraints, or steps
- `## Decisions`: extracted decisions or `_None captured._`
- `## Action Items`: checkbox items if the page contains them, otherwise `_None captured._`
- `## Related Links`: key outbound links or child-page references when visible
- `## Imported Content`: the normalized page content from the temp artifact

When imported tables have inconsistent cell counts after markdown conversion, repair them by padding blank cells so every row matches the header. If that cannot be done cleanly, convert that table section into bullets instead of leaving malformed markdown.

## Tracker Update

Update `docs/research/confluence-scrape-tracker.json` after each run.

Record:

- `date`
- `url`
- `status`
- `note`
- `source_title`

Also keep the `summary` counters in sync:

- `attempted`
- `created`
- `skipped`
- `failed`
- `needs_human`
- `pending`

Use these status values:

- `CREATED`
- `SKIPPED:no-access`
- `SKIPPED:not-found`
- `FAILED:auth`
- `FAILED:extraction`
- `NEEDS_HUMAN`

A `SKIPPED` or `FAILED` result records `<result>:<reason>`, using the
reasons above; a missing or unlisted reason records `FAILED:extraction`.
`EXTRACTED` records `CREATED` once the note is saved.
