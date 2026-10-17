# Confluence extraction

## Run folder

Each extraction uses one private run folder. Its literal path is recorded so a
resume, the browser owner's phase and cleanup all name the same folder; shell
variables do not survive between tool calls.

- Record runs in `~/.local/state/monash-tools/confluence-pages/runs.json`, one
  entry per page URL with `run_dir` and `temp_root`. It sits outside every
  repository, so the committed tracker never carries a temp path. Create the
  folder when absent.
- On a resume, reuse the literal `run_dir` recorded for this URL.
- Otherwise print the temp root and create the folder:

  ```sh
  t="${TMPDIR:-/tmp}"; t="${t%/}"; echo "$t"; mktemp -d "$t/confluence-page.XXXXXX"
  ```

  Record the two printed lines literally as `temp_root` and `run_dir` before
  extraction. `${t%/}` strips the trailing `/` that macOS gives `TMPDIR`.
- On `NEEDS_HUMAN`, keep the folder and its entry for the resume.
- Clean up with the two recorded literals substituted into this guard:

  ```sh
  p='<recorded run_dir>'; root='<recorded temp_root>'
  [ -d "$p" ] && [ "$(dirname "$p")" = "$root" ] &&
    case "$(basename "$p")" in confluence-page.?*) echo safe ;; *) echo refuse ;; esac
  ```

  Only when it prints `safe`, run `rm -r -- '<recorded run_dir>'` with the
  literal path, then delete the URL's entry. On any other output, keep the
  folder and report the mismatch.

## Extraction request

Return this request to the native browser owner, or follow it when this
harness is that owner:

```text
Extract one Confluence page to Markdown.

URL: {url}
Preferred title: {title_or_blank}
Wanted metadata: visible title, canonical URL, space key, page ID,
  last modified date (blank when unknown; never invented)
Session name: {basename of run_dir}
Output: {run_dir}/page.md (write only this file)

Return EXTRACTED, SKIPPED, FAILED or NEEDS_HUMAN with the metadata found.
If you cannot write the output path, return the Markdown inline instead.
```

Treat `EXTRACTED` as written only when `{run_dir}/page.md` exists and is not
empty. Otherwise save the returned inline Markdown there, or record
`FAILED:extraction` when none came back.

## Temp Artifact Expectations

The extracted temp file should contain:

- visible page title
- canonical URL
- Confluence space key when known
- page ID when known
- last modified date when known
- normalized markdown content

If any metadata field is missing, keep it blank rather than inventing it.
