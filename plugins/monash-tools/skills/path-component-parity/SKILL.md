---
name: path-component-parity
description: 'Measure Path component parity against portal-ui Storybook.'
---

# Path Component Parity

Use the canonical Portal UI story as the visual and behavioural reference. Change only the
owning Monash facade wrapper, a global foundation, or a coverage-owned internal
compatibility seam. All three live in `packages/react-design-system/src/`:

| Seam                   | Owner                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Monash facade wrapper  | `<Component>.jsx`, e.g. `Button.jsx`                                                                                       |
| Global foundation      | `theme-source/pathThemeTokenMap.ts` (tokens), `theme-source/pathThemeComponentOverrides.ts` (component and global styling) |
| Internal compatibility | `internal/`                                                                                                                |

`packages/portal-ui/.storybook/parity/` is the story harness that renders each
implementation into the comparison matrix. It measures the delta; it never closes one.
Restoring a dropped prop there paints over the delta the run exists to find.

For product-frame implementation, split ownership: Figma owns page composition, content,
spacing, and placement; the canonical Portal UI story owns each component's appearance and
behaviour. Measure Path components and adapters against Portal UI, never a one-off
product-frame instance. Record a Figma-to-component delta instead of changing Portal UI
unless the component owner explicitly accepts that contract change.

## Support gate

- Read the handover
  [version matrix](../../docs/handovers/ellucian-path-theme/README.md#version-matrix)
  before classifying Path support. It owns the exact authoring, vendor, and host versions.
- Never use the authoring/test baseline alone as evidence for a supported public Path API.
- Keep a component without a supported public Path equivalent in the EDS-themed surface
  only when the coverage owner records a native or JSX adapter. Let Portal UI tokens own
  its styling; never import private Path or MUI internals.
- Keep adapter identity internal to the Portal UI parity seam. Before packaging or
  handback, read the workflow's consumer package gate. The public Monash package must
  preserve the familiar Ellucian component API while exposing only component-native names,
  files, types, and documentation.
- Treat the package as a transparent design wrapper. Preserve raw Path behaviour and the
  complete public JavaScript and TypeScript API; apply Monash defaults underneath it.
  Caller overrides retain raw Path precedence. Read the workflow's transparent wrapper
  gate before changing any runtime component.
- Treat `packages/portal-ui/src/path-theme/component-coverage.ts` as the Portal UI
  migration inventory. Treat `packages/react-design-system/coverage/coverage-ledger.json`
  and `styling-contract.json` as the publication and styling authorities for implemented
  facade exports. Never infer the current runtime mechanism from an inventory disposition.
- Stop before rollout, template propagation, or DataTable implementation while
  `styling-contract.json` reports `meta.returnGate.adoptionReady: false`.

## An adapter that drops a prop measures nothing

Both adapters must pass every spec field to the element, not merely record it. Two
adapters this session dropped the caller class: one omitted it from `toArgs`, the other
stored it as a `data-` attribute beside an element that never received it. In both the
story still passed, because a caller-class scenario that never applies the class asserts
the default and agrees with itself.

The live symptom is worse than a wrong colour. An element that receives no sizing class
measures a 0px box, and the capture driver then reports the parity target as unavailable,
which reads as a missing element rather than a dropped prop.

Read the rendered DOM when a target is reported unavailable. The class is usually visible,
sitting somewhere that does not style anything.

## tss-react components

Part of the Path surface is not themed MUI. Those components are built with `tss-react`,
and two assumptions fail on them.

Their root carries `Eds<Name>-root`, not `Mui<Name>-root`, so match
`[class*="Eds<Name>-root"]`. A `.Mui<Name>-root` selector resolves to nothing and the
failure reads as a missing element rather than a wrong selector.

Their CSS is injected at runtime and beats Tailwind utilities at equal specificity, so
`className` may not restyle them at all. Nothing in the shipped bundle reads
`theme.components.Eds*`, and no `Eds*` component calls `useThemeProps`, so a `Mui<Name>`
styleOverride never reaches them. Their seam is the `classes` slot map, driven from a
governed Monash facade wrapper the way `Button.jsx` and `Card.jsx` drive theirs. A
component that ships as a raw pass-through has no seam until that wrapper exists.

The `MuiCssBaseline` lane does not reach them, or anything else. `EDSApplication` never
renders MUI's `<CssBaseline/>`; it appends Path's own `baselineStyles` string to a style
node (`excludeCssBaseline || (n.innerHTML += t.baselineStyles)`), and that path never
reads `theme.components.MuiCssBaseline.styleOverrides`. Nothing else in the repo mounts a
`<CssBaseline/>`, so every override on that key is inert in the canvas and in the app.

Confirm any global foundation in the live DOM before recording it as shipped. A theme
artifact carrying the rule proves the option is configured, never that it renders.

Confirmed in the shipped bundle: `EdsAvatar`, `EdsDatePicker`, `EdsDateRangePicker`,
`EdsFormControlLabel`, `EdsFormLabel`, `EdsIconButton`, `EdsRadio`, `EdsSkeleton`,
`EdsStandaloneDatePicker`, `EdsStep`, `EdsStepButton`, `EdsStepContent`, `EdsStepLabel`,
`EdsStepProgress`, `EdsTypography`. Confirm the current list against the bundle rather
than trusting this one.

## Route

- Start or resume the component campaign with
  `pnpm --dir packages/portal-ui exec component-tracker component parity-preflight --json`.
  The tracker owns the canonical denominator, deterministic next missing-story target,
  coverage route, scaffold gaps, and next safe action. Its scaffold result is not a visual
  verdict or a full-component parity claim.
- Inspect a named slice with
  `pnpm --dir packages/portal-ui exec component-tracker component parity-preflight --component <id> --json`.
- Work on one returned component only. Re-run the same preflight after adding its neutral
  contract, Portal UI adapter, Path/MRDS adapter, and visible `Visual Parity` story.
- Use Button as the first worked campaign example. Use `storybook-matrix` for the
  comparison layout; keep measurement and fixes in this skill.
- Require the canonical Storybook implementation id to have exactly one row in the
  [coverage owner](../../packages/portal-ui/src/path-theme/component-coverage.ts) before
  classifying or measuring it.
- Confirm the row's `analogue` names a real export before building against it. Seven rows
  name components the facade does not export, including `Icon`, `Stepper`, `StepIcon`,
  `InputLabel`, and `Rating`. Search the type declarations and the shipped bundle, and
  treat the prose as a hint rather than a contract.
- Read that row's `evidence` field before proposing any change to the component. It
  records the decisions already made and the ones still open: accepted differences, props
  the facade deliberately does not carry, and drift to record before migration. Treat an
  open decision there as the component's next gate and bring it to its owner.
- Missing row: read [Add component coverage](references/component-coverage.md).
- Require a canonical story id, Path story id, and comparable selectors.
- Read [the workflow](references/workflow.md) after the story pair is known.
- Human issue after final approval: use Component Tracker `component parity-reopen` before
  repair or another proof run. It preserves the signed-off cycle and reactivates the same
  component.
- Treat a component-owned menu, listbox, popover, tooltip, dialog, or other portalled
  surface as part of parity. Require an open-state Storybook interaction assertion before
  accepting its verdict.
- When a scenario demonstrates interaction or composed interactive content, render each
  implementation's real component through its own adapter and assert the interaction.
  Reserve simulated visual specimens for explicitly labelled pseudo-state cells; they do
  not satisfy behavioural proof.
- Classify the target through the coverage ledger and styling contract before editing.
- Run the computed-style driver until every mismatch is fixed or recorded as a constrained
  accepted difference. Never silently normalize a remaining delta.
- Use global ThemeOptions for foundations, and public Path `makeStyles` or documented
  `classes` slots for component defaults. A tss-react component exposes no component seam
  and takes the global lane instead. Record any unavoidable facade-owned `sx` exception
  with its exact seam, allowed properties, reason, and caller-precedence proof.
- Treat structural behavior that the public Path surface cannot express as an accepted
  difference or coverage-owned internal compatibility decision. Never fake it with theme
  CSS or private MUI imports.
- When the parity work changes a runtime component, complete the consumer package gate
  before declaring the component ready for an extension handback.
- Use the handover version matrix to distinguish authoring `devDependencies`, supported
  peer ranges, compatibility evidence, and the SDK-selected hosted runtime. Match primary
  authoring dependencies to the SDK peer contract; keep older lanes in explicit fixtures
  or vendor evidence.

Exact flags, output, exit codes, and recovery behavior live in
`scripts/measure-computed-style-diff.ts --help`.

## Next safe action

Run component parity preflight and follow its returned next safe action. Missing coverage
row: repair the coverage contract first. Missing story pair or selector: inspect the
running Storybook index and coverage owner. Stop when more than one canonical counterpart
remains plausible. For an owned overlay, add an open-state assertion before measuring or
accepting the component.
