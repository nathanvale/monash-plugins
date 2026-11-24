# Path component parity workflow

## Inputs

- Canonical portal-ui Storybook story id and element selector.
- Path Storybook story id and element selector.
- Disabled selectors when disabled styling is part of the component contract.
- Loading story selectors when loading changes rendered structure.
- Owned-overlay interaction contract when the component opens a menu, listbox, popover,
  tooltip, dialog, or other portalled surface.

## Measure

1. Obtain an explicit Storybook URL through Doctor. Read the lane's own ledger row with
   `pnpm -C packages/portal-ui exec storybook-doctor sessions --json --repo "$PWD/packages/portal-ui"`,
   then prove it with
   `pnpm -C packages/portal-ui exec storybook-doctor doctor --json --repo "$PWD/packages/portal-ui" --url <that row's url>`.
   Doctor never attaches to a port it discovers by scan; without `--url` it only reports
   the candidate. If no ready session exists, follow its `data.next_safe_action`; never
   assume a port.
2. Export the verified session URL as `STORYBOOK_URL`.
3. Name one dedicated agent-browser session for the measurement lane:
   `agent-browser session id --scope worktree --prefix mrds-parity`. Never use the shared
   default session; other agents on the machine can hijack it.
4. Read current driver help:
   `bun skills/path-component-parity/scripts/measure-computed-style-diff.ts --help`.
5. Run the driver for one comparable specimen with `--storybook-url "$STORYBOOK_URL"` and
   `--browser-session <session>`. Pass default, hover, focus, pressed, and disabled when
   supported.
6. Read the emitted Markdown delta table and sibling raw JSON evidence.

The driver resolves the session's CDP endpoint through `agent-browser get cdp-url` and
refuses to measure unless the operating system's process table proves the endpoint belongs
to a browser agent-browser launched itself (an `agent-browser-chrome-*` profile under an
agent-browser managed executable). CDP 9242 is Nathan's own Chrome and is refused
unconditionally. The driver opens missing Storybook tabs through that verified endpoint
and forces pseudo-states for stable computed styles. It never guesses a debugging
endpoint, and it never measures a browser whose identity it cannot prove.

For matrices with several variants, run one specimen per variant and retain every emitted
property × state table. Measure loading separately when its DOM differs from the enabled
component.

Use the responsive capture command's expanded matrix result as the primary whole-matrix
evidence. It measures the matrix's natural width, expands the capture viewport until every
matrix region reports `scrollWidth === clientWidth`, and retains one full-width
screenshot. Keep isolated scenario and overlay captures at every required responsive
viewport and zoom. When the natural width exceeds the browser capture limit, use the
command's overlapping horizontal-segment fallback and require exact start and end
evidence.

For a component-owned overlay, the Storybook interaction gate must open Portal UI and Path
sequentially and compare the stable post-transition surface. Cover trigger-open chrome,
placement, bounds, surface, shadow, content spacing and type, semantics, and close
behaviour where supported. For item-bearing overlays, require paired visible specimens and
settled captures for default, hover, held pointer press, keyboard focus, selected,
disabled, and destructive item states when supported. Bind each portalled surface to the
trigger that opened it through the component's ARIA relationship; a closed-trigger-only
pass is incomplete. Keep viewport collision handling as a named constrained difference
when the canonical implementations intentionally diverge.

### Storybook proof cache

`run-scenario-parity.ts --execute` replays the `storybook-interaction-a11y` step from a
machine-local cache when a prior run passed with byte-identical inputs. The key is the
sha256 of the component, story id, story file, the exact story-test argv, the Doctor
session name, URL, and `started_at` (a restarted Storybook keeps its tmux name but not its
start time), the source closure digest, the Node and Bun versions, and the `STORYBOOK_URL`
and `STORYBOOK_TEST_CHUNK_SIZE` environment values. The runner forces the story-test
child's `STORYBOOK_URL` to the discovered Doctor URL, so the key binds that URL rather
than whatever the shell holds.

The source closure digest has four sections: the git index plus the sha256 of every dirty
or untracked file under `packages`, `config`, `skills/path-component-parity/scripts`,
`patches`, and the root manifests, excluding
`packages/portal-ui/tools/component-tracker/context`; the sha256 of every file under the
git-ignored built outputs `packages/react-design-system/dist` and
`packages/eds-path-theme/dist` (aliased by `vitest.config.ts` and `.storybook/main.ts`, so
the browser executes those bytes, not `src`); and the installed runtime, meaning pnpm's
`node_modules/.modules.yaml` and `node_modules/.pnpm/lock.yaml` install records plus each
installed `playwright-core@*` `browsers.json` manifest. Unbound on purpose: Playwright
binary bytes on disk and `node_modules` contents beyond pnpm's own records; the install
records, `patches/`, and the 12 hour expiry bound that risk.

Entries live under
`packages/portal-ui/tools/component-tracker/context/artifacts/storybook-proof-cache/`
(git-ignored), hold only exit-0 results, and expire after 12 hours. A replay also requires
the stored argv to equal the planned argv and the stored stdout to be a passing
`run-storybook-tests --json` summary for exactly the bound story file with every chunk at
exit 0; any git error, unreadable entry, schema drift, or tamper runs the real proof.
Every entry carries an integrity digest over all of its stored fields, so an edit made
after the write, even one that leaves the entry structurally valid, is a miss; the digest
is not an authentication, since no secret exists on the machine. The verdict's story step
carries `proof` provenance and the compact verdict exposes `storybook_proof`, so a replay
is always visible. Computed-style and responsive captures are never cached. Pass
`--no-proof-cache` to force a fresh Storybook run. A `--story-file` spelled with a `./`
prefix or as an absolute path never hits, because the cached summary records the
package-relative path; that is a silent miss, never a stale replay.

### Bounded screenshot review

Keep the full capture suite and every deterministic gate unchanged. After the responsive
report and computed-style report are immutable, build the read-only review manifest with
`select-screenshot-review.ts`; use `--help` for its current arguments. The selector reads
report JSON only. It never opens a browser, reads image bytes, changes tracker state, or
changes the technical verdict.

The default review budget is at most six Portal UI/Path pairs plus the single expanded
matrix: thirteen image reads maximum. Prefer fewer pairs when they jointly cover overlays,
hover, focus, held press, mobile, and 200% zoom. When a report contains mismatches, select
the first bounded mismatch set and report the omitted count; do not silently enlarge the
budget.

After selection, delegate the immutable artifact review through the current host:

1. In Codex, spawn one Terra review agent. In Claude, spawn one Sonnet review agent using
   the newest available Sonnet lane and record the resolved model; never claim a model
   version that the runtime did not provide.
2. Give the reviewer only the manifest, selected pair paths, and primary matrix path.
   Require a structured handback of pair IDs, observations, flags, and escalation reasons.
   Do not embed image bytes in the handback.
3. Give a flagged reviewer only the matching crops and geometry/computed evidence during
   the focused pixel lane. Do not make it reread the clean screenshot corpus.
4. Keep browser capture serialized. Review agents are read-only and may start only after
   capture artifacts are complete; they do not acquire the Browser Lane.

This triage is a navigation aid. It cannot approve parity, suppress a deterministic gate,
write a tracker verdict, or replace Nathan's live expanded-matrix checkpoint. Human
feedback about close-but-not-exact dimensions, colour, spacing, alignment, borders, or
focus rings always enters the pixel/geometry escalation lane even when the selected set
was clean.

### Human visual checkpoint

Before asking Nathan to approve final visual parity, reset any browser viewport override
and open the live Path Docs story directly in Storybook canvas mode:
`<storybook-url>/iframe.html?id=<path-story-id>&viewMode=story`. Display this live,
whole-matrix canvas in the Codex inline browser. Mark its tab as the user-facing
deliverable so it stays open for Nathan to inspect and annotate. Make that visible Codex
browser tab the final action before the approval question. Do not finish on a
responsive/device viewport, an external browser, or a static screenshot.

Retain the expanded matrix screenshot as primary captured evidence and make it available
for zoomed inspection. The checkpoint is not ready when the expanded capture is missing or
any matrix region still overflows. If the capture report selects segmented fallback,
assemble a complete full-width review artifact before opening the live canvas.

Nathan's rejection returns the same component to the repair loop. Nathan's approval closes
only the named component and review cycle.

### Fast repair loop

Use after a human rejects one local detail in a component already under review.

1. Hold the component, scenario, state, viewport, zoom, and browser session constant.
2. Add one RED semantic or geometry assertion for the reported defect.
3. Run only that Storybook story and its accessibility check.
4. Capture the affected specimen or one enclosing viewport. Inspect original pixels and
   measured geometry.
5. Repair the narrowest owner and repeat steps 3 and 4 until GREEN.
6. Run the full scenario, breakpoint, and expanded-matrix qualification once before
   returning to the human checkpoint.

Enter the full capture loop earlier only when the reported defect is responsive,
scroll-specific, or outside the targeted viewport.

### Human near-match fallback

Use when Nathan says a component is close but its dimensions, alignment, or spacing are
not exact. A zero computed-style delta does not overrule the visual rejection.

1. Keep viewport, device scale factor, content, state, and browser session identical.
2. Capture isolated Portal UI and Path crops. Inspect original pixels at high zoom; keep
   the full matrix screenshot as context.
3. Read `getBoundingClientRect()` for structural equivalents: outer control, border,
   content, and visible adornments. Compare width, height, and relative content, vertical,
   and trailing offsets. Measure each painted border edge's color, style, and width. CSSOM
   may return an empty `border` shorthand even when one edge visibly differs.
4. Wait for transitions and clear incidental focus. Measure intentional interactive states
   only in their dedicated cells.
5. Add a RED Storybook assertion for the human-reported geometry. Assert rendered bounds
   and relative offsets rather than relying only on CSS declarations.
6. Repair the owned Path adapter, rerun the focused test and full parity command, then
   return to Nathan's checkpoint.

Round subpixel values only with one declared tolerance shared by both implementations.
Measure trigger and popup geometry independently so acceptance of one cannot approve the
other.

### Post-sign-off finding

When Nathan reports a new issue after final approval, inspect
`component parity-reopen --help` and use that State store transition before changing
source or rerunning proof. The tracker archives the approved cycle, records the new
rejected subject, and routes the same component back through full technical proof and
another visual checkpoint.

## Fix

1. Trace every mismatch to its owned Path seam.
2. Read the target's row in `packages/react-design-system/coverage/coverage-ledger.json`.
   Confirm the official export name, implementation mode, publication outcome, and family
   dependencies.
3. Read the matching row in `packages/react-design-system/coverage/styling-contract.json`.
   Confirm its documented class slots, slot caveats, token sources, literal records, and
   `sx` exceptions. Read
   `packages/react-design-system/coverage/generated/component-family-queue.json#continuation`
   before starting another extension slice.
4. Choose the narrowest owned lane:
   - Global foundation: edit `packages/react-design-system/src/theme-source/` only for
     palette, typography, breakpoints, shape, CSS baseline, or genuine application-wide
     default props.
   - Component default: edit the official-name wrapper under
     `packages/react-design-system/src/`. Use public `makeStyles` from
     `@ellucian/react-design-system/core` and attach package classes as caller-replaceable
     fallbacks on documented `classes` slots.
   - Shared value: reuse or extend
     `packages/react-design-system/src/internal/monash-style-primitives.js`. Keep it
     token-backed and free of selectors or component slot maps.
   - Exception: retain facade-owned `sx` only when no static class seam can express the
     value. Record the public seam, exact allowed properties, reason, and
     caller-precedence evidence in the styling contract.
   - Compatibility seam: edit internal JSX or native composition only when Portal UI
     coverage owns it and no transparent official facade can carry the behaviour.
5. Treat hard-coded resolved visual values as parity failures. Source colour, typography,
   spacing, borders, radii, shadows, and component sizing from shared semantic role
   tokens. Prefer published `@ellucian/react-design-system/core/styles/tokens` exports.
   Inspector values are measurement evidence, never implementation values. If a required
   role token is missing, update its owner or record the missing-token reason before using
   a literal. Inline styles may carry structural behaviour only; they never own a visual
   value.
6. Regenerate theme artifacts after a global-foundation change:
   `pnpm -C packages/portal-ui exec build-tokens --json`.
7. Reload the Path story and rerun the same measurement. Fix every mismatch or record it
   as an explicit constrained difference before moving on.

Never add component visual `styleOverrides`, private `@mui/*` or Emotion imports, inline
visual styles, component `<style>` blocks, or unrecorded facade-owned `sx`. Never edit
generated theme or coverage artifacts directly.

## Transparent wrapper gate

Use `@ellucian/react-design-system/core` as the behaviour and public-API owner. Use
`@monash/react-design-system` as the runtime default-style owner. Portal UI stories and
the untouched pre-pivot fixture own parity evidence.

Before adding or changing a runtime wrapper:

1. Prove whether global theme configuration can supply the default. Do not wrap when the
   theme seam is sufficient.
2. Inventory the raw component's public props, ref, children, events, controlled and
   uncontrolled state, semantics, keyboard behaviour, ARIA, callback behaviour, slots,
   nested prop bags, and polymorphic rendering options on every supported Path lane.
3. Export a Path-backed wrapper under the raw Ellucian component name. Use a different
   component-native name only when the publication ledger records a Monash-owned
   composition, as it does for `Container`. Keep adapter names and files internal to the
   parity seam.
4. Forward the complete raw prop surface unchanged. Derive public TypeScript types from
   the raw component where available. Never translate, rename, drop, or reinterpret a raw
   prop without a compatibility exception in the coverage owner.
5. Compose required internal handlers with caller handlers. Forward refs. Preserve raw
   event order, return values, cancellation, focus movement, and state transitions.
6. Apply Monash values as defaults. Preserve caller `sx`, `style`, `className`, slot,
   component-prop, and polymorphic escape hatches with their normal Path precedence.
   Caller overrides must continue to win where the raw component permits them.
7. Attach package classes only as fallbacks. A caller-supplied class for the same
   documented slot replaces the package class.
8. Keep Monash-only conveniences additive. Pass unfamiliar raw variants and future props
   through instead of forcing them into a Monash branch.
9. Prefer the raw component's DOM and interaction implementation. Do not replace supported
   Path semantics or keyboard logic with bespoke JSX only to achieve visual parity.

The wrapper passes only when an Ellucian developer can change the import source and retain
the component's existing API and behaviour. With no caller styling, it renders the Monash
default.

## Consumer package gate

Treat Portal UI adapter names as implementation detail. Ellucian developers consume a
Monash design wrapper around `@ellucian/react-design-system/core`, not an adapter API.

After changing a runtime component:

1. Export its official Path component name from `@monash/react-design-system/core`, such
   as `Dropdown`, `ExpansionPanel`, or `StatusLabel`. Do not publish `*Adapter` exports or
   compatibility aliases.
2. Pass the transparent wrapper gate. Keep the same JavaScript, JSX, and TypeScript
   development options.
3. Let `packages/react-design-system/scripts/build-package.mjs` stage internal parity
   sources under component-native filenames. The compiled `dist` files, declaration
   references, package metadata, and consumer documentation must not expose adapter names
   or terminology.
4. Rebuild the compiled package and every extension handback that vendors it. A rebuilt
   top-level ZIP with a stale nested theme tarball is a failed handback.
5. Inspect the actual `.tgz`, standalone theme ZIP, and each extension ZIP recursively.
   Reject adapter filenames, adapter terminology, secrets, and stale nested artifacts.
   Reject authored theme source from compiled theme artifacts; standalone extension ZIPs
   intentionally retain their extension source.
6. Extract each extension ZIP into a clean temporary directory, run its locked install and
   production build, then remove the temporary copy through a recoverable operation.
7. When publishing externally, replace existing artifacts in place to preserve links and
   permissions. Download the remote theme artifact and compare its checksum with the
   validated local archive before reporting success.

The public package boundary is successful only when a developer can use familiar imports
and props without seeing or understanding the parity implementation.

## Owners

| Concern                         | Owner                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Portal UI migration inventory   | `packages/portal-ui/src/path-theme/component-coverage.ts`                                               |
| Facade publication decisions    | `packages/react-design-system/coverage/coverage-ledger.json`                                            |
| Facade styling policy           | `packages/react-design-system/coverage/styling-contract.json`                                           |
| Global theme foundations        | `packages/react-design-system/src/theme-source/`                                                        |
| Generated runtime theme options | `packages/react-design-system/src/monashPathThemeOptions.js`                                            |
| Component defaults              | Component-native wrappers under `packages/react-design-system/src/`                                     |
| Shared styling values           | `packages/react-design-system/src/internal/monash-style-primitives.js`                                  |
| Styling policy checker          | `packages/react-design-system/scripts/check-facade-contract.mjs`                                        |
| Theme generator entry           | `packages/portal-ui/tools/design-tokens/src/build-tokens-cli.ts`                                        |
| Path Storybook evidence         | `packages/portal-ui/src/path-theme/PathTheme*.stories.jsx`                                              |
| Pre-pivot parity fixture        | `packages/portal-ui/src/__tests__/experience/__fixtures__/path-hybrid-prepivot-baseline.json`           |
| Caller-precedence tests         | `packages/portal-ui/src/__tests__/experience/PathHybridStyling.test.tsx`                                |
| Computed-style contract         | `skills/path-component-parity/scripts/measure-computed-style-diff.ts`                                   |
| Public package API              | `packages/react-design-system/src/core/index.js` and `packages/react-design-system/src/core/index.d.ts` |
| Distribution boundary           | `packages/react-design-system/scripts/build-package.mjs`                                                |
| Extension handback              | `scripts/package-handback.mjs`                                                                          |

## Verify

Run after parity or styling changes:

```sh
bun test skills/path-component-parity/scripts/computed-style-diff.test.ts
pnpm --filter @monash/react-design-system test
pnpm --filter @monash/react-design-system lint
pnpm --filter @monash/react-design-system check:types
pnpm --filter @monash/react-design-system check:facade
pnpm --filter @monash/react-design-system check:packed
pnpm -C packages/portal-ui exec build-tokens --check --json
pnpm --filter @packages/portal-ui test:unit
node scripts/check-path-only-fixture.mjs --json
```

After runtime component or distribution changes, also require:

- `@monash/react-design-system` lint and build pass.
- The facade check proves every public core export remains available under the same name.
- Consumer type fixtures compile representative raw props, refs, polymorphic options, and
  nested prop bags against the wrapper import.
- Interaction tests prove raw event, controlled and uncontrolled state, focus, keyboard,
  and ARIA behaviour.
- Style tests prove the default Monash appearance and caller override precedence for `sx`,
  `style`, `className`, slots, and component props where supported by raw Path.
- Both reference extensions build against the workspace package.
- The package archive contains only component-native public filenames and terminology.
- EN11 and SL01 clean-install and build from their regenerated standalone ZIPs.
- Any uploaded archive matches the validated local checksum.

Do not declare a component rollout-ready while
`packages/react-design-system/coverage/styling-contract.json` reports
`meta.returnGate.adoptionReady: false`. Internal implementation evidence may pass while
external adoption remains parked.

Archive screenshots under the run-scoped artifact root. Keep the computed Markdown and
JSON evidence beside the owning plan or component evidence.

## Next safe action

- Mismatch remains: fix the named owner and rerun the identical specimen.
- Public class seam cannot express structure: record the accepted difference or request
  compatibility ownership before coding.
- Zero deltas: run verification, then move to the next mapped component.
