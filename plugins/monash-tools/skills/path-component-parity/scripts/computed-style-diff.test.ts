// Direct Bun test entry named by the skill workflow.

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { requireCatalogueReadiness } from '../../../packages/portal-ui/tools/component-tracker/src/capture-readiness.mjs'
import {
  diffComputedStyles,
  matchesRequestedStoryTarget,
  normalizeComputedValue,
  type StateMeasurements,
} from './computed-style-diff'
import {
  catalogueReadinessEvidence,
  DEFAULT_PROPERTIES,
  ensureStoryTarget,
  firstMeasurementDifference,
  measurementsMatch,
} from './measure-computed-style-diff'

const CLI_SCRIPT = resolve(import.meta.dir, 'measure-computed-style-diff.ts')

describe('normalizeComputedValue', () => {
  test('treats zero-width border serializations as pixel-equivalent', () => {
    expect(normalizeComputedValue('border', '0px none rgb(0, 0, 0)')).toBe('none')
    expect(normalizeComputedValue('border', '0px solid rgb(255, 255, 255)')).toBe('none')
  })

  test('removes transparent Tailwind shadow bookkeeping layers', () => {
    const canonical =
      'rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb(255, 255, 255) 0px 0px 0px 2px, rgb(44, 108, 186) 0px 0px 0px 4px'
    const path = 'rgb(255, 255, 255) 0px 0px 0px 2px, rgb(44, 108, 186) 0px 0px 0px 4px'

    expect(normalizeComputedValue('box-shadow', canonical)).toBe(path)
  })
})

describe('driver property defaults', () => {
  test('keeps the driver default coupled to the parity property floor', () => {
    // Cache of the floor owner at packages/portal-ui/src/path-theme/parity-property-floor.ts.
    // Change that owner first, then update this driver assertion if the floor changes.
    expect(DEFAULT_PROPERTIES).toEqual(
      expect.arrayContaining(['box-sizing', 'width', 'height', 'border-radius']),
    )
    expect(DEFAULT_PROPERTIES).toContain('color')
  })
})

describe('diffComputedStyles', () => {
  test('reports mismatches without losing raw browser values', () => {
    const rows = diffComputedStyles(
      ['default'],
      ['letter-spacing'],
      { default: { 'letter-spacing': 'normal' } },
      { default: { 'letter-spacing': '1px' } },
    )

    expect(rows).toEqual([
      {
        state: 'default',
        property: 'letter-spacing',
        reference: 'normal',
        target: '1px',
        match: false,
      },
    ])
  })

  test('accepts device-rounded geometry within the shared half-pixel tolerance', () => {
    const rows = diffComputedStyles(
      ['default'],
      ['height'],
      { default: { height: '45.6px' } },
      { default: { height: '46px' } },
    )

    expect(rows[0]?.match).toBe(true)
  })

  test('rejects geometry outside the shared half-pixel tolerance', () => {
    const rows = diffComputedStyles(
      ['default'],
      ['height'],
      { default: { height: '45.4px' } },
      { default: { height: '46px' } },
    )

    expect(rows[0]?.match).toBe(false)
  })

  test('ignores an unpainted border-edge style difference at zero width', () => {
    const rows = diffComputedStyles(
      ['default'],
      ['border-top-style', 'border-top-width'],
      {
        default: { 'border-top-style': 'solid', 'border-top-width': '0px' },
      },
      {
        default: { 'border-top-style': 'none', 'border-top-width': '0px' },
      },
    )

    expect(rows).toEqual([
      {
        state: 'default',
        property: 'border-top-style',
        reference: 'solid',
        target: 'none',
        match: true,
      },
      {
        state: 'default',
        property: 'border-top-width',
        reference: '0px',
        target: '0px',
        match: true,
      },
    ])
  })
})

describe('measurement stability comparison', () => {
  test('matches identical measurement maps', () => {
    const previous: StateMeasurements = {
      'scenario-a::control': {
        color: 'rgb(0, 0, 0)',
        'font-size': '16px',
      },
    }
    const current: StateMeasurements = {
      'scenario-a::control': {
        color: 'rgb(0, 0, 0)',
        'font-size': '16px',
      },
    }

    expect(measurementsMatch(previous, current)).toBe(true)
    expect(firstMeasurementDifference(previous, current)).toBeNull()
  })

  test('reports the first differing measurement and both values', () => {
    const previous: StateMeasurements = {
      'scenario-a::control': {
        color: 'rgb(0, 0, 0)',
        opacity: '1',
      },
    }
    const current: StateMeasurements = {
      'scenario-a::control': {
        color: 'rgb(255, 0, 0)',
        opacity: '1',
      },
    }

    expect(measurementsMatch(previous, current)).toBe(false)
    expect(firstMeasurementDifference(previous, current)).toEqual({
      comparisonId: 'scenario-a::control',
      property: 'color',
      previousValue: 'rgb(0, 0, 0)',
      currentValue: 'rgb(255, 0, 0)',
    })
  })

  test('orders missing properties lexically and distinguishes absence from its marker', () => {
    expect(
      firstMeasurementDifference(
        { z: { width: '1px' }, a: { z: '1', a: '<missing>' } },
        { z: { width: '2px' }, a: { z: '2' } },
      ),
    ).toEqual({
      comparisonId: 'a',
      property: 'a',
      previousValue: '<missing>',
      currentValue: '<missing>',
    })
  })

  test('ignores comparison and property key insertion order', () => {
    const previous: StateMeasurements = {
      'scenario-b::content': {
        height: '20px',
        color: 'rgb(0, 0, 0)',
      },
      'scenario-a::control': {
        width: '100px',
        padding: '4px',
      },
    }
    const current: StateMeasurements = {
      'scenario-a::control': {
        padding: '4px',
        width: '100px',
      },
      'scenario-b::content': {
        color: 'rgb(0, 0, 0)',
        height: '20px',
      },
    }

    expect(measurementsMatch(previous, current)).toBe(true)
    expect(firstMeasurementDifference(previous, current)).toBeNull()
  })
})

describe('matchesRequestedStoryTarget', () => {
  test('rejects a duplicate story id from a different Storybook origin', () => {
    const requested =
      'http://localhost:6103/iframe.html?id=components-actions-button--path-docs&viewMode=story'
    const stale =
      'http://localhost:6102/iframe.html?id=components-actions-button--path-docs&viewMode=story'

    expect(
      matchesRequestedStoryTarget(
        stale,
        requested,
        'components-actions-button--path-docs',
      ),
    ).toBe(false)
    expect(
      matchesRequestedStoryTarget(
        requested,
        requested,
        'components-actions-button--path-docs',
      ),
    ).toBe(true)
  })
})

describe('catalogueReadinessEvidence', () => {
  test('rejects the live failed-play payload', () => {
    const payload = {
      cataloguePresent: true,
      documentReady: true,
      interactionsReady: false,
      playStatus: 'failed',
      playError: 'expected 143 to be 140 // Object.is equality',
      playSettlementFrames: 0,
      visibleOwnedOverlayCount: 0,
      scenarioCount: 40,
      unresolvedTargetCount: 0,
      incompleteImageCount: 0,
    }

    expect(() => requireCatalogueReadiness(catalogueReadinessEvidence(payload))).toThrow(
      'expected 143 to be 140',
    )
  })

  test('represents an absent play contract with null status', () => {
    const payload = {
      cataloguePresent: true,
      documentReady: true,
      interactionsReady: false,
      scenarioCount: 40,
      unresolvedTargetCount: 0,
      incompleteImageCount: 0,
    }

    const evidence = catalogueReadinessEvidence(payload)

    expect(evidence.playStatus).toBeNull()
    expect('playStatus' in evidence).toBe(true)
  })

  test('accepts a complete play contract with settled measurements', () => {
    const evidence = catalogueReadinessEvidence(completeReadinessPayload)
    const readiness = requireCatalogueReadiness(evidence)

    expect(readiness.ready).toBe(true)
    expect(readiness.mode).toBe('play-complete')
  })

  test('rejects a complete play contract without enough settlement frames', () => {
    const payload = { ...completeReadinessPayload, playSettlementFrames: 1 }

    expect(() => requireCatalogueReadiness(catalogueReadinessEvidence(payload))).toThrow()
  })
})

describe('measure-computed-style-diff CLI', () => {
  test('opens a missing story through the verified CDP endpoint without an adapter-specific launcher', async () => {
    const storyId = 'components-forms-atoms-checkboxfield--path-docs'
    let requestedStoryUrl = ''
    let opened = false
    const server = Bun.serve({
      port: 0,
      fetch(request) {
        const url = new URL(request.url)
        if (url.pathname === '/json/list') {
          return Response.json(opened ? [{ url: requestedStoryUrl }] : [])
        }
        if (url.pathname === '/json/new' && request.method === 'PUT') {
          requestedStoryUrl = decodeURIComponent(url.search.slice(1))
          opened = true
          return Response.json({ url: requestedStoryUrl })
        }
        return new Response('not found', { status: 404 })
      },
    })

    try {
      const storyUrl = `${server.url}iframe.html?id=${storyId}&viewMode=story`
      const target = await ensureStoryTarget(
        {
          endpointHttp: server.url.toString(),
          runId: 'verified-explicit-cdp-test',
        },
        storyUrl,
        storyId,
      )

      expect(opened).toBe(true)
      expect(target.url).toBe(storyUrl)
    } finally {
      server.stop(true)
    }
  })

  test('renders discoverable help without browser access', async () => {
    const result = await runCli(['--help'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage: bun skills/path-component-parity/scripts/')
    expect(result.stdout).toContain('--catalogue-story <id>')
    expect(result.stdout).toContain('Exit: 0 all match; 3 measured mismatch')
  })

  test('rejects the retired browser-connect handoff flag with the new form', async () => {
    const result = await runCli([
      '--handoff',
      '/tmp/not-read.json',
      '--catalogue-story',
      'components-forms-atoms-select--path-docs',
      '--output',
      '/tmp/not-written.md',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(
      '--handoff and the browser-connect handoff were retired',
    )
    expect(result.stderr).toContain('--browser-session')
  })

  test('rejects pair-only state flags in scenario catalogue mode', async () => {
    const result = await runCli([
      '--browser-session',
      'never-resolved-test-session',
      '--catalogue-story',
      'components-forms-atoms-select--path-docs',
      '--output',
      '/tmp/not-written.md',
      '--states',
      'default,focus',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('--states is not accepted with --catalogue-story')
  })

  test('rejects an unsupported state before browser access', async () => {
    const result = await runCli([
      '--browser-session',
      'never-resolved-test-session',
      '--reference-story',
      'reference',
      '--target-story',
      'target',
      '--reference-selector',
      '#reference',
      '--target-selector',
      '#target',
      '--output',
      '/tmp/not-written.md',
      '--states',
      'default,unknown',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('Unsupported state unknown')
  })
})

describe('catalogue CLI with synthetic CDP captures', () => {
  test('emits measured values and identities after a missing capture resets stability', async () => {
    const first = cataloguePayload('100px', '100.4px')
    const final = cataloguePayload('101px', '101.5px')
    const result = await runCatalogueFixture([first, null, final, final])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.captureReads).toBe(4)
    expect(result.closed).toBe(true)
    expect(result.report).toMatchObject({
      component: 'fixture-button',
      catalogue: {
        version: '1',
        scenarios: ['default'],
        entries: [
          {
            scenarioId: 'default',
            implementation: 'portal-ui',
            layerId: 'control',
            selector: '#reference',
            properties: ['width'],
          },
          {
            scenarioId: 'default',
            implementation: 'path-mrds',
            layerId: 'control',
            selector: '#target',
            properties: ['width'],
          },
        ],
      },
      reference: { measurements: { 'default::control': { width: '101px' } } },
      target: { measurements: { 'default::control': { width: '101.5px' } } },
      summary: { scenarios: 1, total: 1, matches: 1, mismatches: 0 },
    })
    expect(result.markdown).toContain('101.5px')
    expect(result.commands.slice(0, 6)).toEqual([
      'Page.bringToFront',
      'Runtime.enable',
      'Emulation.setDeviceMetricsOverride',
      'Runtime.evaluate',
      'Page.enable',
      'Page.reload',
    ])
    expect(result.viewport).toEqual({
      deviceScaleFactor: 1,
      height: 900,
      mobile: false,
      screenHeight: 900,
      screenWidth: 1280,
      width: 1280,
    })
    expect(result.waits).toEqual([7, 100, 100])
  })

  test('keeps mismatch precision and returns exit 3 with both reports', async () => {
    const payload = cataloguePayload('100px', '100.6px')
    const result = await runCatalogueFixture([payload, payload])
    expect(result.exitCode).toBe(3)
    expect(result.report).toMatchObject({ summary: { total: 1, mismatches: 1 } })
    expect(result.markdown).toContain('100.6px')
    expect(result.closed).toBe(true)
  })

  test('refuses failed play before parsing even an invalid catalogue', async () => {
    const result = await runCatalogueFixture([
      {
        readiness: {
          ...completeReadinessPayload,
          playStatus: 'failed',
          playError: 'fixture play failure',
        },
        catalogue: null,
      },
    ])
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('fixture play failure')
    expect(result.captureReads).toBe(1)
    expect(result.report).toBeNull()
    expect(result.closed).toBe(true)
  })

  test('reports the latest reference difference before a simultaneous target change', async () => {
    const captures = Array.from({ length: 11 }, (_, index) =>
      cataloguePayload(`${index}px`, `${index + 20}px`),
    )
    const result = await runCatalogueFixture(captures)
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('default::control width "9px" -> "10px"')
    expect(result.captureReads).toBe(11)
    expect(result.waits).toEqual([7, ...Array(9).fill(100)])
    expect(result.report).toBeNull()
    expect(result.closed).toBe(true)
  })

  test.each(['scenarioId', 'implementation', 'layerId', 'selector', 'properties'])(
    'waits when an entry has a malformed %s',
    async (field) => {
      const ready = cataloguePayload('12px', '12px')
      const invalid = {
        ...ready,
        catalogue: {
          ...ready.catalogue,
          entries: [
            { ...catalogueEntry('portal-ui', '12px'), [field]: null },
            catalogueEntry('path-mrds', '12px'),
          ],
        },
      }
      const result = await runCatalogueFixture([invalid, ready, ready])
      expect(result.exitCode).toBe(0)
      expect(result.captureReads).toBe(3)
    },
  )

  test.each([
    ['unknown status', { playStatus: 'stale' }, 'unknown status: stale'],
    ['overlay leak', { visibleOwnedOverlayCount: 1 }, 'leaked 1 visible owned overlay'],
    [
      'malformed settlement',
      { playSettlementFrames: '3' },
      'two stable settlement frames',
    ],
  ])('refuses %s readiness', async (_name, changedReadiness, cause) => {
    const ready = cataloguePayload('12px', '12px')
    const result = await runCatalogueFixture([
      { ...ready, readiness: { ...ready.readiness, ...changedReadiness } },
    ])
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(String(cause))
    expect(result.captureReads).toBe(1)
    expect(result.closed).toBe(true)
    expect(result.report).toBeNull()
  })

  test('times out missing readiness without accepting a populated catalogue', async () => {
    const ready = cataloguePayload('12px', '12px')
    const result = await runCatalogueFixture([{ ...ready, readiness: {} }])
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('no complete Path parity scenario catalogue')
    expect(result.captureReads).toBe(300)
    expect(result.waits).toEqual(Array(300).fill(100))
    expect(result.report).toBeNull()
    expect(result.closed).toBe(true)
  })

  test('requires a consecutive pair after readiness disappears', async () => {
    const result = await runCatalogueFixture([cataloguePayload('1px', '1px'), null])
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(
      '<unavailable> <unavailable> "<unavailable>" -> "<unavailable>"',
    )
    expect(result.captureReads).toBe(11)
    expect(result.closed).toBe(true)
  })

  test.each([
    ['null', null],
    ['array', []],
    ['missing component', { version: '1', entries: [] }],
    ['missing version', { component: 'button', entries: [] }],
    ['missing entries', { component: 'button', version: '1' }],
    ['malformed entry', { component: 'button', version: '1', entries: [null] }],
    [
      'unknown implementation',
      { component: 'button', version: '1', entries: [catalogueEntry('unknown', '1px')] },
    ],
    [
      'missing counterpart',
      {
        component: 'button',
        version: '1',
        entries: [catalogueEntry('portal-ui', '1px')],
      },
    ],
    [
      'inconsistent properties',
      {
        component: 'button',
        version: '1',
        entries: [
          catalogueEntry('portal-ui', '1px'),
          { ...catalogueEntry('path-mrds', '1px'), properties: ['height'] },
        ],
      },
    ],
  ])('waits for a complete catalogue after %s', async (_name, catalogue) => {
    const ready = cataloguePayload('12px', '12px')
    const result = await runCatalogueFixture([
      { readiness: completeReadinessPayload, catalogue },
      ready,
      ready,
    ])
    expect(result.exitCode).toBe(0)
    expect(result.captureReads).toBe(3)
    expect(result.waits).toEqual([100, 7])
    expect(result.report).toMatchObject({ summary: { total: 1, matches: 1 } })
  })
})

function catalogueEntry(implementation: string, width: string) {
  return {
    scenarioId: 'default',
    implementation,
    layerId: 'control',
    selector: implementation === 'portal-ui' ? '#reference' : '#target',
    properties: ['width'],
    values: { width },
  }
}

function cataloguePayload(reference: string, target: string) {
  return {
    readiness: completeReadinessPayload,
    catalogue: {
      component: 'fixture-button',
      version: '1',
      entries: [
        catalogueEntry('portal-ui', reference),
        catalogueEntry('path-mrds', target),
      ],
    },
  }
}

async function runCatalogueFixture(captures: unknown[]) {
  const directory = await mkdtemp(resolve(tmpdir(), 'computed-style-capture-'))
  const commands: string[] = []
  const waits: number[] = []
  let captureReads = 0
  let closed = false
  let viewport: unknown
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) return
      const url = new URL(request.url)
      if (url.pathname === '/json/list')
        return Response.json([
          {
            url: `${server.url}iframe.html?id=fixture-catalogue&viewMode=story`,
            webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/capture`,
          },
        ])
      return new Response('not found', { status: 404 })
    },
    websocket: {
      message(socket, message) {
        const command: unknown = JSON.parse(String(message))
        if (
          !command ||
          typeof command !== 'object' ||
          !('id' in command) ||
          !('method' in command) ||
          !('params' in command)
        )
          throw new Error('Malformed fixture command')
        commands.push(String(command.method))
        if (command.method === 'Emulation.setDeviceMetricsOverride')
          viewport = command.params
        const result = evaluateFixtureCommand(
          command.params,
          () => {
            const capture = captures[Math.min(captureReads, captures.length - 1)]
            captureReads += 1
            return capture
          },
          waits,
        )
        socket.send(JSON.stringify({ id: command.id, result }))
      },
      close() {
        closed = true
      },
    },
  })
  try {
    const preload = resolve(directory, 'endpoint.ts')
    // Only the identity resolver is replaced. The child uses the actual CLI, CDP client,
    // readiness classifier, parser, stability loop, diff and report writers.
    const endpointModule = resolve(
      import.meta.dir,
      '../../../packages/portal-ui/tools/component-tracker/src/agent-browser-endpoint.mjs',
    )
    await writeFile(
      preload,
      `import { mock } from 'bun:test'; mock.module(${JSON.stringify(endpointModule)}, () => ({ BrowserIdentityError: class extends Error {}, resolveVerifiedAgentBrowserEndpoint: async () => ({ endpointHttp: ${JSON.stringify(server.url.toString())} }) }));`,
    )
    const output = resolve(directory, 'report.md')
    const result = await runCli(
      [
        '--browser-session',
        'synthetic-capture',
        '--catalogue-story',
        'fixture-catalogue',
        '--storybook-url',
        server.url.toString(),
        '--output',
        output,
        '--transition-wait-ms',
        '7',
        '--json',
      ],
      preload,
    )
    const report = await readFile(resolve(directory, 'report.json'), 'utf8').then(
      JSON.parse,
      () => null,
    )
    const markdown = await readFile(output, 'utf8').catch(() => null)
    return {
      ...result,
      report,
      markdown,
      captureReads,
      closed,
      commands,
      waits,
      viewport,
    }
  } finally {
    server.stop(true)
    await rm(directory, { recursive: true, force: true })
  }
}

function evaluateFixtureCommand(
  params: unknown,
  nextCapture: () => unknown,
  waits: number[],
) {
  if (!params || typeof params !== 'object' || !('expression' in params)) return {}
  const expression = String(params.expression)
  if (expression.includes('data-path-parity-catalogue-version'))
    return { result: { value: nextCapture() } }
  if (expression === "document.readyState === 'complete'")
    return { result: { value: true } }
  if (expression.includes('document.activeElement'))
    return { result: { value: 'neutral' } }
  const wait = /setTimeout\(resolve, (\d+)\)/.exec(expression)
  if (wait) waits.push(Number(wait[1]))
  return {}
}

async function runCli(args: string[], preload?: string) {
  const runtimeArgs = preload ? ['--preload', preload] : []
  const child = Bun.spawn(['bun', ...runtimeArgs, CLI_SCRIPT, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

const completeReadinessPayload = {
  cataloguePresent: true,
  documentReady: true,
  interactionsReady: true,
  playStatus: 'complete',
  playSettlementFrames: 3,
  visibleOwnedOverlayCount: 0,
  scenarioCount: 40,
  unresolvedTargetCount: 0,
  incompleteImageCount: 0,
}
