# Add component coverage

## MRDS compatibility boundary

This reference owns Portal UI Path-theme coverage repair. It does not own the MRDS
compatibility backlog.

- Human decisions: `packages/react-design-system/coverage/coverage-ledger.json`.
- Derived pattern candidates:
  `packages/react-design-system/coverage/generated/coverage-summary.json#compatibility.patternCandidates`.
- Active delivery:
  `packages/react-design-system/coverage/generated/component-family-queue.json#continuation`.

Use the generated continuation before starting a new family. A `blockedContinuation` names
intended work but is not executable; follow its repair hint first. Long-tail `/components`
candidates remain unpublished until the generated pattern candidate records the public
Portal UI story boundary and approved Figma evidence.

Use when a concrete Portal UI Storybook implementation has no Path theme coverage row. The
original contract design lives in
[U1 of the Path theme prototype plan](../../../docs/plans/2026-07-16-001-feat-portal-ui-path-theme-prototype-plan.md#u1-establish-the-authoritative-component-coverage-contract).
Treat that plan as history; current code and CLI help own behavior.

## Owners

- Inventory baseline:
  `packages/portal-ui/tools/agent-registry/baselines/components-manifest-YYYY-MM-DD.json`.
- Active baseline path: `BASELINE_COMPONENTS_MANIFEST` in
  `packages/portal-ui/tools/agent-registry/src/cli.ts`.
- Coverage source: `packages/portal-ui/src/path-theme/component-coverage.ts`.
- Coverage validation and rendering:
  `packages/portal-ui/tools/agent-registry/src/component-coverage-renderer.ts`.
- Generated outputs: paths emitted by `check-agent-registry coverage --help` and `--json`.
- Facade publication authority:
  `packages/react-design-system/coverage/coverage-ledger.json`.
- Implemented facade styling authority:
  `packages/react-design-system/coverage/styling-contract.json`.

The Portal UI coverage contract inventories migration candidates. Its dispositions and
candidate MUI keys capture classification evidence; they do not describe the current
facade styling mechanism. Once an official facade export is implemented, the coverage
ledger owns publication and the styling contract owns its classes-first mechanism, tokens,
literals, and constrained exceptions.

## Classify the manifest entry

- Confirm the canonical component Storybook id and implementation source.
- Exclude guidance-only and internal surfaces through Agent Registry-owned
  classifications.
- Attach public aliases or subcomponents to an existing owner in
  `PATH_THEME_PUBLIC_ALIASES`; never add them to the denominator.
- Give each concrete implementation exactly one `PATH_THEME_COVERAGE_ROWS` entry.
- Record one valid migration disposition, analogue, candidate seam evidence or internal
  compatibility owner, and visual/interaction/accessibility evidence plus limitations.
- Use supported vendor and host runtime evidence when deciding whether a public Path
  equivalent exists. The authoring baseline alone is insufficient.

## Refresh the dated inventory

Refresh only when the current Storybook manifest contains a legitimate implementation
change. Reuse the existing baseline when its component ids are unchanged.

1. Obtain a verified Storybook URL through Doctor. If none is available, follow Doctor's
   `data.next_safe_action`; never assume a port.
2. Run the live registry check against that exact URL and resolve its findings first.
3. Choose an explicit new baseline date and destination. Never overwrite the prior dated
   baseline.
4. Fetch `${STORYBOOK_URL%/}/manifests/components.json` into the new baseline path.
5. Compare old and new `.components` ids. Accept only understood additions, removals, or
   classification changes.
6. Point `BASELINE_COMPONENTS_MANIFEST` and its focused test import at the new file.
7. Update `PATH_THEME_COVERAGE_BASELINE` date and implementation count with the reviewed
   concrete-component denominator.

The coverage command reads only the committed dated baseline. A green live registry check
does not update it automatically.

Illustrative snapshot command; confirm the manifest endpoint in `manifest-loader.ts` first
and replace the date deliberately:

```sh
test -n "$STORYBOOK_URL"
BASELINE_DATE=YYYY-MM-DD
BASELINE_PATH="packages/portal-ui/tools/agent-registry/baselines/components-manifest-${BASELINE_DATE}.json"
test ! -e "$BASELINE_PATH"
curl --fail --silent --show-error \
  "${STORYBOOK_URL%/}/manifests/components.json" \
  --output "$BASELINE_PATH"
jq -e '.components | type == "object"' "$BASELINE_PATH"
```

Inspect the denominator change before switching the active baseline:

```sh
OLD_BASELINE=packages/portal-ui/tools/agent-registry/baselines/components-manifest-YYYY-MM-DD.json
NEW_BASELINE="$BASELINE_PATH"
jq -n --slurpfile old "$OLD_BASELINE" --slurpfile new "$NEW_BASELINE" '
  def ids($manifest): ($manifest[0].components | keys);
  {
    removed: (ids($old) - ids($new)),
    added: (ids($new) - ids($old))
  }
'
```

Explain every added or removed id before continuing. Stop on an unexpected removal,
unrelated inventory change, missing target id, or ambiguous guidance classification.

## Repair findings

Run coverage check mode first. Read each finding and repair its named owner; never change
the declared count merely to silence a finding. Exact finding codes and messages belong to
`component-coverage-renderer.ts`.

| Condition                                 | Repair                                                                                                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline implementation lacks a row       | Confirm the id exists in the reviewed baseline, then add one complete row to `PATH_THEME_COVERAGE_ROWS`.                                             |
| Implementation has duplicate rows         | Merge the entries into one canonical row; move public aliases to `PATH_THEME_PUBLIC_ALIASES`.                                                        |
| Coverage row is absent from the baseline  | Check the live manifest. Remove the row with a reviewed component removal, or refresh the stale dated baseline when the implementation still exists. |
| Guidance surface has a coverage row       | Remove the row and keep the surface in the Agent Registry-owned non-runtime classification. Guidance never enters the denominator.                   |
| Disposition is invalid                    | Choose a current disposition accepted by the coverage renderer and preserve the evidence/limitation contract.                                        |
| Alias points to no owner                  | Point the alias at an existing canonical row, add the missing canonical owner, or remove a stale alias. Never increment the count for an alias.      |
| Baseline count and rows differ            | Reconcile the reviewed concrete ids, coverage rows, and `PATH_THEME_COVERAGE_BASELINE` together. Re-run until all three counts agree.                |
| Generated artifact `missing` or `drifted` | Reach zero contract findings first, then run coverage `--write`; confirm the same artifacts are `current` in `--check`.                              |

The coverage writer intentionally refuses to generate when contract findings remain. It
does not fetch Storybook, refresh the dated baseline, classify a component, or explain an
inventory change.

## Generate and verify

Read the current command contract first:

```sh
pnpm -C packages/portal-ui exec check-agent-registry --help
```

Generate only after the baseline and coverage source agree:

```sh
pnpm -C packages/portal-ui exec check-agent-registry coverage --write --json
pnpm -C packages/portal-ui exec check-agent-registry coverage --check --json
pnpm --filter @portal-ui/agent-registry test
```

Never edit generated coverage JSON or Markdown directly. Stop on missing, duplicate,
stale, guidance-only, alias-owner, or baseline-drift findings; repair the named owner and
rerun the same checks.

Coverage is in sync only when:

- The reviewed dated manifest contains the canonical implementation id.
- The implementation has exactly one coverage row or is a named alias of one owner row.
- The declared baseline count equals the concrete manifest denominator and row count.
- Coverage check mode exits successfully, reports no findings, and reports every artifact
  current.
- Agent Registry tests pass.
- The live registry check still passes against the same Doctor-issued Storybook URL.

## Next safe action

Coverage passes with exactly one row for the canonical implementation: return to the
parity workflow, then classify publication through the facade ledger and styling through
the styling contract.
