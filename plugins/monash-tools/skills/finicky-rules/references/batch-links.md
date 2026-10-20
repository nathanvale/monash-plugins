## Pasted links and batches

A request to add supplied links authorizes preparation of the entire set. Use
this route for one link or many. Do not ask Nathan to paste or copy them again,
review commands in another terminal, or approve each source edit separately.

1. Read current rules and fixtures within the authorized scope. Capture each
   supplied URL through stdin with `link capture` and its expected role, using
   the redacted JSON mode documented by `link --help`. Keep handles together.
   Do not interpolate URLs into shell command text or echo them in output.
2. Use the narrow scope expressed by each input: a root URL names that exact
   host; a non-root URL names that host and path prefix at a segment boundary.
   Ignore query strings and fragments for matching. Ask only when this would
   broaden beyond the supplied scope or the requested destination is unclear.
   Existing authorization carries through routine preparation and validation.
3. Prepare all rule and fixture changes in the isolated source worktree. The
   agent may author rule, fixture and mode-600 request text for supplied links.
   Preserve unrelated rules and personal fallback. If a host-wide route
   subsumes existing path routes, consolidate them and retain coverage for
   their former work paths. Retire only their redundant inventory entries.
   The runtime schema and `validateFixtureInventory` own valid structure.
4. Add independent positive and negative coverage for each scope. Synthetic
   neighbours are sufficient for explicit host or path scopes; use another
   host, workspace or namespace to prove the boundary. Do not describe these
   as Nathan's personal examples. If a real personal example is necessary to
   resolve ambiguous scope, ask once for that missing information only.
5. Use the existing request-based guarded edits where possible, refreshing
   the revision between mutations. The CLI has no batch mutation command.
   For a consolidation whose intermediate inventory cannot validate, edit the
   rule document and its test-owned inventory together, then run the complete
   validation before building or installing. Recheck the source revision
   immediately before writing; on drift, reconcile rather than overwrite.
6. Run the checks and build from [Change a route](change-route.md), diagnose
   every captured input, and confirm its source destination is the requested
   role. Check the former positive paths after consolidation. Report one
   batch result with the count and any exceptions. Discard all captured
   handles after their final diagnoses.
7. Follow the existing draft PR and [Install](installation.md) routes. Source
   preparation, installation and visible routing remain separate states.
   Return one combined install preview for the whole batch.

If a handle expires, recapture its original supplied URL through stdin.
Clipboard entry is required only when Nathan chooses the unshared-link route.
