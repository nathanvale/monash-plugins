---
name: confluence-doc-scraper
description: Scrape a Confluence page and turn it into a structured local source note for SMST. Dispatches confluence-scraper-agent for extraction, then writes a confluence-doc note using the project template.
argument-hint: "<url> [title] [YYYY-MM-DD]"
model: sonnet
allowed-tools: Agent, Read, Glob, Grep, Bash
disable-model-invocation: true
---

# Confluence Doc Scraper

Orchestrate Confluence page extraction and note creation for the SMST memory system. Never drive the browser directly. Dispatch the generic `confluence-scraper-agent` and then convert the extracted artifact into a repo note.

## Input

`/confluence-doc-scraper <url> [title] [YYYY-MM-DD]`

- `url` is required and should be a Confluence page URL
- `title` is optional override text for the local note title
- `YYYY-MM-DD` is the local note creation date; default to today if omitted

## Pipeline

### 1. Extract

Dispatch:

```text
Agent(
  subagent_type: "confluence-scraper-agent",
  description: "Extract Confluence page",
  prompt: below
)
```

**Extraction prompt:**

```text
Extract this Confluence page into a temp markdown artifact.

URL: {url}
Preferred title: {title_or_blank}
Session ID: confluence-1

Use --session confluence-1 for ALL agent-browser commands.
Write the result to /tmp/confluence-page-1.md.

The project root is {cwd}.

Return EXTRACTED, SKIPPED, FAILED, or NEEDS_HUMAN per your output format.
```

### 2. Parse And Write

If extraction succeeds:

1. Read `/tmp/confluence-page-1.md`
2. Read `Templates/confluence-doc.md`
3. Create a local note at `docs/confluence/{date}-{slug}.md`
4. Write atomically via `.tmp` then rename
5. Update `docs/research/confluence-scrape-tracker.json`

## Temp Artifact Expectations

The extracted temp file should contain:

- visible page title
- canonical URL
- Confluence space key when known
- page ID when known
- last modified date when known
- normalized markdown content

If any metadata field is missing, keep it blank rather than inventing it.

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
5. Truncate to 80 characters

If the target path already exists, append `-2`, `-3`, and so on.

## Body Structure

Populate these sections:

- `## Summary` — concise synopsis for humans and RAG ranking
- `## Why It Matters` — why this page matters in SMST context
- `## Key Facts` — factual bullets, definitions, constraints, or steps
- `## Decisions` — extracted decisions or `_None captured._`
- `## Action Items` — checkbox items if the page contains them, otherwise `_None captured._`
- `## Related Links` — key outbound links or child-page references when visible
- `## Imported Content` — the normalized page content from the temp artifact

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

## Rules

- NEVER touch the browser directly from this skill
- NEVER write final notes without reading `Templates/confluence-doc.md`
- ALWAYS preserve source provenance
- Prefer a clean imported note over a perfect DOM reconstruction
- NEVER leave placeholder checkboxes or blank optional frontmatter fields in final notes
- If auth requires human intervention, surface it immediately and stop

## First Real Test

Good first target:

- `docs/research/2026-03-13-developer-onboarding.md` source URL

That page already exists in the repo as an imported research note and is a good candidate for validating the new `confluence-doc` pattern.
