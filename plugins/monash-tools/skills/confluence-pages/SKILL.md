---
name: confluence-doc-scraper
description: "Extract a Confluence page through the native browser owner and save a provenance-bearing SMST source note and tracker result."
argument-hint: "<url> [title] [YYYY-MM-DD]"
model: sonnet
allowed-tools: Read, Glob, Grep, Bash
disable-model-invocation: true
---

# Import a Confluence source note

Use `/confluence-doc-scraper <url> [title] [YYYY-MM-DD]`. Require a Confluence
page URL; title overrides the note title, and the local creation date defaults
to today.

## Extract before writing

Give the extraction a [run folder](references/extraction.md#run-folder): reuse
the one recorded for this URL on a resume; otherwise create one and record its
literal path before extraction.

Browser work goes to the [native browser owner](../extension-delivery/references/browser.md);
when this harness is that owner, follow it directly; otherwise return the
bounded [extraction request](references/extraction.md#extraction-request) and
stop. The browser owner writes only `<run_dir>/page.md` and returns
`EXTRACTED`, `SKIPPED` or `FAILED` with a reason, or `NEEDS_HUMAN`; the note
and tracker writes stay with this skill. If authentication needs a human,
surface that need and stop; keep the run folder for the resume.

Read `<run_dir>/page.md` only after successful extraction; when the owner
returned the Markdown inline instead, save it there first. Retain visible title,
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
4. After the note and tracker are saved, or an outcome other than
   `NEEDS_HUMAN` is recorded, remove the run folder through its
   [guarded cleanup](references/extraction.md#run-folder).

Finish with extraction disposition, how `page.md` arrived (owner write or
inline), created note path if any, tracker result, run folder and run record
state and unresolved access or metadata gaps. A temp artifact alone is not a
saved source note.
