---
name: confluence-doc-scraper
description: "Extract a Confluence page through confluence-scraper-agent and save a provenance-bearing SMST source note and tracker result."
argument-hint: "<url> [title] [YYYY-MM-DD]"
model: sonnet
allowed-tools: Agent, Read, Glob, Grep, Bash
disable-model-invocation: true
---

# Import a Confluence source note

Use `/confluence-doc-scraper <url> [title] [YYYY-MM-DD]`. Require a Confluence
page URL; title overrides the note title, and the local creation date defaults
to today.

## Extract before writing

Dispatch `confluence-scraper-agent` using the exact [extraction handoff](references/extraction.md).
This skill never drives the browser directly. The extractor writes
`/tmp/confluence-page-1.md` and returns `EXTRACTED`, `SKIPPED`, `FAILED` or
`NEEDS_HUMAN`. If authentication needs a human, surface that need and stop.

Read the temp artifact only after successful extraction. Retain visible title,
canonical URL, known space/page IDs, modified date and normalized Markdown.
Missing source metadata stays unknown; omit absent optional fields from the
persisted note.

## Save the imported note

1. Read `Templates/confluence-doc.md` before writing. Apply the
   [note and tracker rules](references/note-format.md) for field names,
   section order, slug collisions, table repair and tracker statuses.
2. Create `docs/confluence/{date}-{slug}.md` atomically through `.tmp` and
   rename. Preserve source provenance and normalized imported content.
3. Update `docs/research/confluence-scrape-tracker.json` after every run,
   including non-success outcomes, and reconcile its summary counters.

Finish with extraction disposition, created note path if any, tracker result
and unresolved access or metadata gaps. A temp artifact alone is not a saved
source note.
