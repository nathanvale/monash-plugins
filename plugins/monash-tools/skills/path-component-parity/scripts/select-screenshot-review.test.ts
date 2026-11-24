import { describe, expect, test } from 'bun:test'

import {
  requiresPixelEscalation,
  selectScreenshotReview,
} from './select-screenshot-review'

describe('selectScreenshotReview', () => {
  test('keeps a green review bounded while covering interaction and viewport classes', () => {
    const manifest = selectScreenshotReview(
      responsiveFixture({ includeOverlay: true }),
      computedFixture(),
      { pairCap: 6 },
    )

    expect(manifest.status).toBe('review_ready')
    expect(manifest.primary_matrix?.path).toBe('/artifacts/matrix-expanded.png')
    expect(manifest.selection.selected_pairs.length).toBeLessThanOrEqual(6)
    expect(manifest.selection.maximum_image_reads).toBeLessThanOrEqual(13)
    expect(manifest.escalation.codex).toBe('spawn_terra_review_selected_pairs')
    expect(manifest.escalation.claude).toBe(
      'spawn_newest_available_sonnet_review_selected_pairs',
    )

    const tags = new Set(
      manifest.selection.selected_pairs.flatMap((pair) => pair.coverage),
    )
    for (const tag of ['overlay', 'hover', 'focus', 'press', 'mobile', 'zoom-200']) {
      expect(tags.has(tag)).toBe(true)
    }
  })

  test('enforces the six-pair review ceiling for programmatic callers', () => {
    const manifest = selectScreenshotReview(
      responsiveFixture({ includeOverlay: true }),
      computedFixture(),
      { pairCap: 99 },
    )

    expect(manifest.selection.pair_cap).toBe(6)
    expect(manifest.selection.selected_pairs.length).toBeLessThanOrEqual(6)
    expect(manifest.selection.maximum_image_reads).toBeLessThanOrEqual(13)
  })

  test('prioritises real mismatches without expanding past the pair cap', () => {
    const responsive = responsiveFixture({ includeOverlay: true })
    const scenarioCaptures = responsive.scenarioCaptures as Array<Record<string, unknown>>
    const pathFocus = scenarioCaptures.find(
      (capture) =>
        capture.scenarioId === 'states-focus' && capture.implementation === 'path-mrds',
    )
    const assertions = pathFocus?.assertions as Record<string, unknown>
    const targetRect = assertions.targetRect as Record<string, unknown>
    targetRect.width = 43

    const manifest = selectScreenshotReview(
      responsive,
      computedFixture({ mismatchScenario: 'states-hover' }),
      { pairCap: 2 },
    )

    expect(manifest.status).toBe('repair_required')
    expect(manifest.selection.selected_pairs).toHaveLength(2)
    expect(manifest.selection.flagged_pairs_total).toBeGreaterThanOrEqual(2)
    expect(manifest.selection.selected_pairs[0]?.flags.length).toBeGreaterThan(0)
    expect(manifest.selection.omitted_flagged_pairs).toBeGreaterThanOrEqual(0)
  })

  test('reports missing paired evidence as repair required instead of silently sampling it', () => {
    const responsive = responsiveFixture()
    responsive.scenarioCaptures = (
      responsive.scenarioCaptures as Array<Record<string, unknown>>
    ).filter(
      (capture) =>
        !(
          capture.scenarioId === 'states-focus' &&
          capture.viewport === 'desktop' &&
          capture.implementation === 'path-mrds'
        ),
    )

    const manifest = selectScreenshotReview(responsive, computedFixture(), {
      pairCap: 6,
    })

    expect(manifest.status).toBe('repair_required')
    expect(manifest.deterministic.failed_gates).toContain('unpaired_screenshot')
  })

  test('treats a segmented matrix as assembly work, not visual approval evidence', () => {
    const responsive = responsiveFixture()
    responsive.expandedMatrixCaptures = []
    responsive.matrixScrollCaptures = [
      {
        viewport: 'desktop',
        reachedStart: true,
        reachedEnd: true,
        screenshots: ['/artifacts/matrix-start.png', '/artifacts/matrix-end.png'],
      },
    ]

    const manifest = selectScreenshotReview(responsive, computedFixture(), {
      pairCap: 6,
    })

    expect(manifest.status).toBe('assembly_required')
    expect(manifest.deterministic.failed_gates).toContain(
      'expanded_matrix_assembly_required',
    )
  })

  test('accepts legacy visibility evidence when newer optional fields are absent', () => {
    const responsive = responsiveFixture()
    for (const capture of responsive.scenarioCaptures as Array<Record<string, unknown>>) {
      const assertions = capture.assertions as Record<string, unknown>
      delete assertions.targetInViewport
      delete assertions.visibleAreaRatio
    }

    const manifest = selectScreenshotReview(responsive, computedFixture())

    expect(manifest.status).toBe('review_ready')
    expect(manifest.deterministic.failed_gates).not.toContain('target_not_fully_visible')
  })

  test('compares overlay placement relative to each implementation trigger', () => {
    const responsive = responsiveFixture({ includeOverlay: true })
    const overlays = responsive.overlayCaptures as Array<Record<string, unknown>>
    const path = overlays.find((capture) => capture.implementation === 'path-mrds')
    const assertions = path?.assertions as Record<string, unknown>
    assertions.triggerRect = { x: 420, y: 20, right: 460, bottom: 60 }
    assertions.overlayRect = {
      x: 420,
      y: 64,
      right: 620,
      bottom: 224,
      width: 200,
      height: 160,
    }

    const manifest = selectScreenshotReview(responsive, computedFixture())

    expect(manifest.status).toBe('review_ready')
    expect(manifest.deterministic.failed_gates).not.toContain('overlay_geometry_delta')
  })
})

describe('requiresPixelEscalation', () => {
  for (const comment of [
    'The dimensions are close but not exact',
    'The focus ring colour is wrong',
    'The spacing needs pixel-perfect checking',
    'The label is not aligned',
  ]) {
    test(`escalates human near-match feedback: ${comment}`, () => {
      expect(requiresPixelEscalation(comment)).toBe(true)
    })
  }

  test('does not escalate an approval', () => {
    expect(requiresPixelEscalation('Looks perfect, approved')).toBe(false)
  })
})

function computedFixture(options: { mismatchScenario?: string } = {}) {
  const deltas = options.mismatchScenario
    ? [
        {
          state: `${options.mismatchScenario}::trigger`,
          property: 'background-color',
          reference: 'rgb(255, 255, 255)',
          target: 'rgb(245, 245, 245)',
          match: false,
        },
      ]
    : []
  return {
    component: 'Button',
    run_id: 'button-review',
    summary: { scenarios: 6, mismatches: deltas.length },
    deltas,
  }
}

function responsiveFixture(options: { includeOverlay?: boolean } = {}) {
  const viewports = ['desktop', 'mobile', 'zoom-200']
  const scenarios = ['states-default', 'states-hover', 'states-focus', 'states-press']
  const scenarioCaptures = scenarios.flatMap((scenarioId, scenarioIndex) =>
    viewports.flatMap((viewport, viewportIndex) =>
      ['portal-ui', 'path-mrds'].map((implementation) => ({
        component: 'Button',
        scenarioId,
        implementation,
        viewport,
        screenshot: `/artifacts/${scenarioId}-${implementation}-${viewport}.png`,
        assertions: {
          targetVisible: true,
          targetInViewport: true,
          visibleAreaRatio: 1,
          targetRect: {
            left: 20 + scenarioIndex,
            top: 30 + viewportIndex,
            width: 40,
            height: 40,
            right: 60 + scenarioIndex,
            bottom: 70 + viewportIndex,
          },
        },
      })),
    ),
  )
  const overlayCaptures = options.includeOverlay
    ? ['portal-ui', 'path-mrds'].map((implementation) => ({
        component: 'Button',
        scenarioId: 'menu-focus',
        implementation,
        viewport: 'desktop',
        screenshot: `/artifacts/menu-focus-${implementation}-desktop-overlay.png`,
        assertions: {
          triggerExpanded: true,
          overlayVisible: true,
          overlayFullyVisible: true,
          overlayRole: 'menu',
          expectedOverlayRole: 'menu',
          overlayWidth: 200,
          overlayHeight: 160,
          triggerRect: { x: 20, y: 20, right: 60, bottom: 56 },
          overlayRect: {
            x: 20,
            y: 60,
            right: 220,
            bottom: 220,
            width: 200,
            height: 160,
          },
          reviewItem: { state: 'focus', stateSatisfied: true, width: 190, height: 36 },
        },
      }))
    : []
  return {
    component: 'Button',
    runId: 'button-review',
    artifactDirectory: '/artifacts',
    viewports: viewports.map((name) => ({ name })),
    scenarioCaptures,
    overlayCaptures,
    expandedMatrixCaptures: [
      {
        mode: 'expanded',
        screenshot: '/artifacts/matrix-expanded.png',
        allRegionsFit: true,
        regions: [{ clientWidth: 1200, scrollWidth: 1200 }],
      },
    ],
    matrixScrollCaptures: [],
  } as Record<string, unknown>
}
