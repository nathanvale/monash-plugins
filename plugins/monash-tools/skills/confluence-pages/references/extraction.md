# Confluence extraction

## Run folder

Each extraction uses one private run folder. Its literal path is recorded so a
resume, the browser owner's phase and cleanup all name the same folder; shell
variables do not survive between tool calls.

- Record runs in `~/.local/state/monash-tools/confluence-pages/runs.json`, a
  JSON object keyed by page URL whose values hold `run_dir` and `temp_root`.
  It sits outside every repository, so the committed tracker never carries a
  temp path. Create its directory when absent, and write the file atomically
  through `.tmp` and rename.
- When this harness is the browser owner, its sandbox must write that file
  too. If it cannot, report the literal `run_dir` and `temp_root` in the
  finish instead.
- On a resume, reuse the literal `run_dir` recorded for this URL when the
  [fixed guard](#fixed-guard) `check` prints `safe`; otherwise create a new
  folder and replace the entry.
- To create a folder, print the temp root and run:

  ```sh
  t="${TMPDIR:-/tmp}"; t="${t%/}"
  out=$(printf '%s\n' "$t"; mktemp -d "$t/confluence-page.XXXXXX")
  if [ "$(printf '%s\n' "$out" | wc -l | tr -d ' ')" = 2 ]; then
    printf '%s\n' "$out"
  else
    printf 'refuse: expected two lines, got:\n%s\n' "$out"
  fi
  ```

  Record the two printed lines literally as `temp_root` and `run_dir` before
  extraction. On `refuse:`, a path holds a newline: stop, report the literal
  output and record nothing. `${t%/}` strips the trailing `/` that macOS gives
  `TMPDIR`.
- On `NEEDS_HUMAN`, keep the folder and its entry for the resume.
- Clean up through the [fixed guard](#fixed-guard): `check`, then `remove`
  only after `check` printed `safe`. After `removed` or `gone`, delete the
  URL's entry; on `refuse`, keep the folder and report the mismatch.

### Fixed guard

Put the two recorded values, unchanged, on the two lines between the
`RUN_PATHS` markers, with no indentation. They are read as data and never
run. Use `check` to test and `remove` to delete; `remove` deletes only what
`check` would call `safe`.

```sh
sh -c '
  mode=$1
  IFS= read -r p; IFS= read -r root
  if [ -L "$p" ]; then echo refuse; exit 0; fi
  if [ ! -e "$p" ]; then echo gone; exit 0; fi
  if [ -d "$p" ] && [ "$(dirname -- "$p")" = "$root" ]; then
    case "$(basename -- "$p")" in
      confluence-page.?*)
        if [ "$mode" = remove ]; then rm -r -- "$p" && echo removed; else echo safe; fi ;;
      *) echo refuse ;;
    esac
  else
    echo refuse
  fi
' sh check <<'RUN_PATHS'
<recorded run_dir>
<recorded temp_root>
RUN_PATHS
```

It prints `safe`, `refuse` or `gone` for `check`, and `removed`, `refuse` or
`gone` for `remove`.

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

Return EXTRACTED or NEEDS_HUMAN, SKIPPED with reason no-access or not-found,
or FAILED with reason auth or extraction, with the metadata found.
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
