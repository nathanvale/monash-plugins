# Confluence extraction handoff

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


## Temp Artifact Expectations

The extracted temp file should contain:

- visible page title
- canonical URL
- Confluence space key when known
- page ID when known
- last modified date when known
- normalized markdown content

If any metadata field is missing, keep it blank rather than inventing it.
