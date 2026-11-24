#!/usr/bin/env bun

import { readFile } from 'node:fs/promises'

type ReviewSurface = 'scenario' | 'overlay'

export type ScreenshotReviewPair = {
  id: string
  scenario_id: string
  viewport: string
  surface: ReviewSurface
  portal_ui_path: string
  path_mrds_path: string
  coverage: string[]
  flags: string[]
}

export type ScreenshotReviewManifest = {
  contract: 'path-component-parity.screenshot-review-manifest'
  schema_version: '1'
  component: string
  run_id: string
  status: 'review_ready' | 'repair_required' | 'assembly_required'
  sources: {
    responsive_report: string | null
    computed_style: string | null
    screenshots_directory: string | null
  }
  primary_matrix: null | {
    path: string
    mode: string
    all_regions_fit: boolean
  }
  deterministic: {
    all_passed: boolean
    failed_gates: string[]
    computed_style_mismatches: number
    available_pairs: number
    unpaired_captures: number
  }
  selection: {
    pair_cap: number
    selected_pairs: ScreenshotReviewPair[]
    flagged_pairs_total: number
    omitted_flagged_pairs: number
    omitted_clean_pairs: number
    maximum_image_reads: number
  }
  escalation: {
    codex: 'spawn_terra_review_selected_pairs'
    claude: 'spawn_newest_available_sonnet_review_selected_pairs'
    pixel_lane: 'agent_flags_or_human_near_match'
    human_approval: 'live_expanded_storybook_matrix'
  }
}

type SelectionOptions = {
  pairCap?: number
  responsiveReportPath?: string
  computedStylePath?: string
}

const DEFAULT_PAIR_CAP = 6
const MAX_PAIR_CAP = 6
const GEOMETRY_TOLERANCE = 0.5
const REQUIRED_COVERAGE = ['overlay', 'focus', 'hover', 'press', 'mobile', 'zoom-200']
const NEAR_MATCH_PATTERN =
  /\b(dimension|size|width|height|colou?r|spacing|not exact|close but|zoom|pixel|ring|border|weight|align(?:ed|ment)?)\b/i

/** Return true when human feedback requires the pixel/geometry escalation lane. */
export function requiresPixelEscalation(comment: string): boolean {
  return NEAR_MATCH_PATTERN.test(comment)
}

/**
 * Select a bounded visual-review set from complete responsive evidence.
 *
 * This is a navigation aid only. It never changes capture completeness, the
 * technical verdict, tracker state, or the final live human checkpoint.
 */
export function selectScreenshotReview(
  responsiveValue: unknown,
  computedValue: unknown,
  options: SelectionOptions = {},
): ScreenshotReviewManifest {
  const responsive = objectOf(responsiveValue)
  const computed = objectOf(computedValue)
  const pairCap = boundedPairCap(options.pairCap)
  const component = stringOf(responsive.component) || stringOf(computed.component)
  const runId = stringOf(responsive.runId) || stringOf(computed.run_id)
  const artifactDirectory = stringOf(responsive.artifactDirectory)
  const captureGroups = groupCapturesByPair(responsive)
  const computedMismatchScenarios = new Set(
    recordsOf(computed.deltas)
      .filter((delta) => delta.match === false)
      .map((delta) => stringOf(delta.state).split('::')[0] ?? '')
      .filter(Boolean),
  )
  const computedMismatchCount =
    numberOf(objectOf(computed.summary).mismatches) || computedMismatchScenarios.size
  const { pairs, unpairedCaptures } = collectScreenshotPairs(
    captureGroups,
    computedMismatchScenarios,
  )
  const matrix = reviewPrimaryMatrix(responsive)
  const { primaryMatrix, hasSegments } = matrix
  const failedGates = new Set([
    ...matrix.failedGates,
    ...pairs.flatMap((pair) => pair.flags),
  ])
  if (computedMismatchCount > 0) failedGates.add('computed_style_mismatch')
  if (unpairedCaptures > 0) failedGates.add('unpaired_screenshot')

  const sortedPairs = [...pairs].sort(comparePairs)
  const flaggedPairs = sortedPairs.filter((pair) => pair.flags.length > 0)
  const selectedPairs =
    flaggedPairs.length > 0
      ? flaggedPairs.slice(0, pairCap)
      : selectCoverageSample(sortedPairs, pairCap)
  const status =
    !primaryMatrix && hasSegments
      ? 'assembly_required'
      : failedGates.size > 0
        ? 'repair_required'
        : 'review_ready'

  return {
    contract: 'path-component-parity.screenshot-review-manifest',
    schema_version: '1',
    component,
    run_id: runId,
    status,
    sources: {
      responsive_report: options.responsiveReportPath ?? null,
      computed_style: options.computedStylePath ?? null,
      screenshots_directory: artifactDirectory
        ? `${artifactDirectory.replace(/\/$/, '')}/screenshots`
        : null,
    },
    primary_matrix: primaryMatrix,
    deterministic: {
      all_passed: failedGates.size === 0,
      failed_gates: [...failedGates].sort(),
      computed_style_mismatches: computedMismatchCount,
      available_pairs: pairs.length,
      unpaired_captures: unpairedCaptures,
    },
    selection: {
      pair_cap: pairCap,
      selected_pairs: selectedPairs,
      flagged_pairs_total: flaggedPairs.length,
      omitted_flagged_pairs: Math.max(0, flaggedPairs.length - selectedPairs.length),
      omitted_clean_pairs: Math.max(
        0,
        pairs.length -
          flaggedPairs.length -
          (flaggedPairs.length ? 0 : selectedPairs.length),
      ),
      maximum_image_reads: (primaryMatrix ? 1 : 0) + selectedPairs.length * 2,
    },
    escalation: {
      codex: 'spawn_terra_review_selected_pairs',
      claude: 'spawn_newest_available_sonnet_review_selected_pairs',
      pixel_lane: 'agent_flags_or_human_near_match',
      human_approval: 'live_expanded_storybook_matrix',
    },
  }
}

function reviewPrimaryMatrix(responsive: Record<string, unknown>) {
  const expanded = recordsOf(responsive.expandedMatrixCaptures).find(
    (capture) =>
      capture.mode === 'expanded' &&
      capture.allRegionsFit === true &&
      stringOf(capture.screenshot),
  )
  const primaryMatrix = expanded
    ? {
        path: stringOf(expanded.screenshot),
        mode: stringOf(expanded.mode),
        all_regions_fit: true,
      }
    : null
  const hasSegments = recordsOf(responsive.matrixScrollCaptures).length > 0
  const failedGates = primaryMatrix
    ? []
    : [hasSegments ? 'expanded_matrix_assembly_required' : 'expanded_matrix_missing']
  return { primaryMatrix, hasSegments, failedGates }
}

function groupCapturesByPair(responsive: Record<string, unknown>) {
  const captures = [
    ...recordsOf(responsive.scenarioCaptures).map((record) => ({
      record,
      surface: 'scenario' as const,
    })),
    ...recordsOf(responsive.overlayCaptures).map((record) => ({
      record,
      surface: 'overlay' as const,
    })),
  ]
  const captureGroups = new Map<
    string,
    { surface: ReviewSurface; records: Map<string, Record<string, unknown>> }
  >()
  for (const capture of captures) {
    const scenarioId = stringOf(capture.record.scenarioId)
    const viewport = stringOf(capture.record.viewport)
    const implementation = stringOf(capture.record.implementation)
    const key = `${capture.surface}:${scenarioId}:${viewport}`
    const group = captureGroups.get(key) ?? {
      surface: capture.surface,
      records: new Map<string, Record<string, unknown>>(),
    }
    group.records.set(implementation, capture.record)
    captureGroups.set(key, group)
  }

  return captureGroups
}

function collectScreenshotPairs(
  captureGroups: ReturnType<typeof groupCapturesByPair>,
  computedMismatchScenarios: Set<string>,
) {
  let unpairedCaptures = 0
  const pairs: ScreenshotReviewPair[] = []
  for (const [key, group] of captureGroups) {
    const portal = group.records.get('portal-ui')
    const path = group.records.get('path-mrds')
    if (!portal || !path) {
      unpairedCaptures += 1
      continue
    }
    const scenarioId = stringOf(portal.scenarioId)
    const viewport = stringOf(portal.viewport)
    const flags = new Set<string>()
    if (computedMismatchScenarios.has(scenarioId)) flags.add('computed_style_mismatch')
    if (group.surface === 'overlay') {
      compareOverlayEvidence(portal, path, flags)
    } else {
      compareScenarioEvidence(portal, path, flags)
    }
    pairs.push({
      id: key,
      scenario_id: scenarioId,
      viewport,
      surface: group.surface,
      portal_ui_path: stringOf(portal.screenshot),
      path_mrds_path: stringOf(path.screenshot),
      coverage: coverageOf(group.surface, scenarioId, viewport, portal, path),
      flags: [...flags].sort(),
    })
  }
  return { pairs, unpairedCaptures }
}

function compareScenarioEvidence(
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
  flags: Set<string>,
) {
  const portalAssertions = objectOf(portal.assertions)
  const pathAssertions = objectOf(path.assertions)
  for (const assertions of [portalAssertions, pathAssertions]) {
    const targetInViewport = optionalNumber(assertions.visibleAreaRatio)
    if (
      assertions.targetVisible === false ||
      ('targetInViewport' in assertions && assertions.targetInViewport !== true) ||
      (targetInViewport !== null && targetInViewport < 1)
    ) {
      flags.add('target_not_fully_visible')
    }
  }
  compareRect(
    objectOf(portalAssertions.targetRect),
    objectOf(pathAssertions.targetRect),
    ['width', 'height'],
    'target_geometry_delta',
    flags,
  )
}

function compareOverlayEvidence(
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
  flags: Set<string>,
) {
  const portalAssertions = objectOf(portal.assertions)
  const pathAssertions = objectOf(path.assertions)
  for (const assertions of [portalAssertions, pathAssertions]) {
    const reviewItem = assertions.reviewItem
    if (
      assertions.triggerExpanded !== true ||
      assertions.overlayVisible !== true ||
      assertions.overlayFullyVisible !== true ||
      (reviewItem !== null &&
        reviewItem !== undefined &&
        objectOf(reviewItem).stateSatisfied !== true)
    ) {
      flags.add('overlay_state_invalid')
    }
  }
  if (!overlayGeometryMatches(portalAssertions, pathAssertions)) {
    flags.add('overlay_geometry_delta')
  }
  compareRect(
    objectOf(portalAssertions.reviewItem),
    objectOf(pathAssertions.reviewItem),
    ['width', 'height'],
    'overlay_item_geometry_delta',
    flags,
  )
}

function compareRect(
  reference: Record<string, unknown>,
  target: Record<string, unknown>,
  fields: string[],
  flag: string,
  flags: Set<string>,
) {
  if (
    fields.some((field) => {
      const referenceValue = optionalNumber(reference[field])
      const targetValue = optionalNumber(target[field])
      return (
        referenceValue !== null &&
        targetValue !== null &&
        Math.abs(referenceValue - targetValue) > GEOMETRY_TOLERANCE
      )
    })
  ) {
    flags.add(flag)
  }
}

function overlayGeometryMatches(
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
) {
  const portalOverlay = objectOf(portal.overlayRect)
  const pathOverlay = objectOf(path.overlayRect)
  const portalTrigger = objectOf(portal.triggerRect)
  const pathTrigger = objectOf(path.triggerRect)
  const portalSide = overlaySide(portalOverlay, portalTrigger)
  const pathSide = overlaySide(pathOverlay, pathTrigger)
  return (
    withinTolerance(portal.overlayWidth, path.overlayWidth) &&
    withinTolerance(portal.overlayHeight, path.overlayHeight) &&
    portalSide === pathSide &&
    withinTolerance(
      overlayGap(portalOverlay, portalTrigger, portalSide),
      overlayGap(pathOverlay, pathTrigger, pathSide),
    ) &&
    withinTolerance(
      relativeOffset(portalOverlay.x, portalTrigger.x),
      relativeOffset(pathOverlay.x, pathTrigger.x),
    )
  )
}

function overlaySide(overlay: Record<string, unknown>, trigger: Record<string, unknown>) {
  return numberOf(overlay.y) >= numberOf(trigger.bottom) ? 'below' : 'above'
}

function overlayGap(
  overlay: Record<string, unknown>,
  trigger: Record<string, unknown>,
  side: 'above' | 'below',
) {
  return side === 'below'
    ? numberOf(overlay.y) - numberOf(trigger.bottom)
    : numberOf(trigger.y) - numberOf(overlay.bottom)
}

function relativeOffset(value: unknown, anchor: unknown) {
  return numberOf(value) - numberOf(anchor)
}

function withinTolerance(left: unknown, right: unknown) {
  const leftValue = optionalNumber(left)
  const rightValue = optionalNumber(right)
  return (
    leftValue === null ||
    rightValue === null ||
    Math.abs(leftValue - rightValue) <= GEOMETRY_TOLERANCE
  )
}

function coverageOf(
  surface: ReviewSurface,
  scenarioId: string,
  viewport: string,
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
) {
  const tags = new Set<string>([viewport])
  if (surface === 'overlay') tags.add('overlay')
  const searchable = [
    scenarioId,
    stringOf(objectOf(objectOf(portal.assertions).reviewItem).state),
    stringOf(objectOf(objectOf(path.assertions).reviewItem).state),
  ]
    .join(' ')
    .toLowerCase()
  for (const state of ['default', 'hover', 'focus']) {
    if (searchable.includes(state)) tags.add(state)
  }
  if (searchable.includes('press') || searchable.includes('pressed')) tags.add('press')
  return [...tags].sort()
}

function selectCoverageSample(pairs: ScreenshotReviewPair[], pairCap: number) {
  const selected: ScreenshotReviewPair[] = []
  const uncovered = new Set(REQUIRED_COVERAGE)
  const remaining = [...pairs]
  while (selected.length < pairCap && remaining.length > 0 && uncovered.size > 0) {
    remaining.sort((left, right) => {
      const leftScore = left.coverage.filter((tag) => uncovered.has(tag)).length
      const rightScore = right.coverage.filter((tag) => uncovered.has(tag)).length
      return rightScore - leftScore || comparePairs(left, right)
    })
    const next = remaining.shift()
    if (!next) break
    if (!next.coverage.some((tag) => uncovered.has(tag))) break
    selected.push(next)
    for (const tag of next.coverage) uncovered.delete(tag)
  }
  if (selected.length === 0 && pairs[0]) selected.push(pairs[0])
  return selected
}

function comparePairs(left: ScreenshotReviewPair, right: ScreenshotReviewPair) {
  const viewportOrder = new Map([
    ['desktop', 0],
    ['mobile', 1],
    ['zoom-200', 2],
  ])
  return (
    left.scenario_id.localeCompare(right.scenario_id) ||
    (viewportOrder.get(left.viewport) ?? 99) -
      (viewportOrder.get(right.viewport) ?? 99) ||
    left.surface.localeCompare(right.surface)
  )
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function recordsOf(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(objectOf) : []
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function boundedPairCap(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, MAX_PAIR_CAP)
    : DEFAULT_PAIR_CAP
}

async function main() {
  const args = parseArguments(process.argv.slice(2))
  if (!args) {
    process.stdout.write(helpText())
    return
  }
  const [responsive, computed] = await Promise.all([
    readJson(args.responsiveReport),
    readJson(args.computedStyle),
  ])
  const manifest = selectScreenshotReview(responsive, computed, {
    pairCap: args.pairCap,
    responsiveReportPath: args.responsiveReport,
    computedStylePath: args.computedStyle,
  })
  const output = `${JSON.stringify(manifest, null, 2)}\n`
  if (args.output) await Bun.write(args.output, output)
  process.stdout.write(output)
}

function parseArguments(argv: string[]) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return null
  const values = new Map<string, string>()
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index]
    const value = argv[index + 1]
    if (!flag?.startsWith('--') || !value || value.startsWith('--')) {
      throw new Error(`Expected a value for ${flag ?? 'argument'}.`)
    }
    values.set(flag, value)
  }
  for (const flag of values.keys()) {
    if (
      !['--responsive-report', '--computed-style', '--pair-cap', '--output'].includes(
        flag,
      )
    ) {
      throw new Error(`Unknown option: ${flag}`)
    }
  }
  const responsiveReport = values.get('--responsive-report')
  const computedStyle = values.get('--computed-style')
  if (!responsiveReport) throw new Error('Missing required --responsive-report.')
  if (!computedStyle) throw new Error('Missing required --computed-style.')
  const rawPairCap = values.get('--pair-cap')
  const pairCap = rawPairCap ? Number(rawPairCap) : DEFAULT_PAIR_CAP
  if (!Number.isInteger(pairCap) || pairCap <= 0 || pairCap > MAX_PAIR_CAP) {
    throw new Error(`--pair-cap must be an integer from 1 to ${MAX_PAIR_CAP}.`)
  }
  return {
    responsiveReport,
    computedStyle,
    pairCap,
    output: values.get('--output'),
  }
}

async function readJson(path: string) {
  return JSON.parse(await readFile(path, 'utf8')) as unknown
}

function helpText() {
  return `select-screenshot-review

Build a bounded screenshot-review manifest from immutable Path parity evidence.

Usage:
  bun select-screenshot-review.ts --responsive-report <path> --computed-style <path> [options]

Options:
  --pair-cap <count>  Portal UI / Path pairs selected for review (1-6, default: 6)
  --output <path>     Also write the full manifest to this path
  -h, --help          Show help

The command never opens a browser, reads PNG bytes, changes tracker state, or changes the technical verdict.
`
}

if (import.meta.main) {
  main().catch((error) => {
    process.stderr.write(`select-screenshot-review: ${String(error)}\n`)
    process.exitCode = 1
  })
}
