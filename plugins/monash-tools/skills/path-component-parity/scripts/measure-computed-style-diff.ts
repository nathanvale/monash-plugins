#!/usr/bin/env bun

// Executable skill resource invoked from SKILL.md.

import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import {
  BrowserIdentityError,
  resolveVerifiedAgentBrowserEndpoint,
} from '../../../packages/portal-ui/tools/component-tracker/src/agent-browser-endpoint.mjs'
import { requireCatalogueReadiness } from '../../../packages/portal-ui/tools/component-tracker/src/capture-readiness.mjs'
import {
  type ComputedStyleDelta,
  type ComputedStyleValues,
  diffComputedStyles,
  matchesRequestedStoryTarget,
  type StateMeasurements,
} from './computed-style-diff'

export const DEFAULT_PROPERTIES = [
  'font-family',
  'font-weight',
  'font-size',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'padding',
  'min-height',
  'min-width',
  'border-radius',
  'color',
  'background-color',
  'border',
  'border-top-color',
  'border-top-style',
  'border-top-width',
  'border-right-color',
  'border-right-style',
  'border-right-width',
  'border-bottom-color',
  'border-bottom-style',
  'border-bottom-width',
  'border-left-color',
  'border-left-style',
  'border-left-width',
  'box-shadow',
  'cursor',
  'pointer-events',
  'box-sizing',
  'width',
  'height',
] as const

const SUPPORTED_STATES = ['default', 'hover', 'focus', 'pressed', 'disabled'] as const
const MEASUREMENT_VIEWPORT = {
  deviceScaleFactor: 1,
  height: 900,
  mobile: false,
  screenHeight: 900,
  screenWidth: 1280,
  width: 1280,
} as const

type SupportedState = (typeof SUPPORTED_STATES)[number]

type CommonArguments = {
  browserSession: string
  storybookUrl: string
  properties: string[]
  outputPath: string
  transitionWaitMs: number
  json: boolean
}

type PairArguments = CommonArguments & {
  mode: 'pair'
  referenceStory: string
  targetStory: string
  referenceSelector: string
  targetSelector: string
  referenceDisabledSelector?: string
  targetDisabledSelector?: string
  states: SupportedState[]
}

type CatalogueArguments = CommonArguments & {
  mode: 'catalogue'
  catalogueStory: string
}

type Arguments = PairArguments | CatalogueArguments

export type VerifiedBrowserEndpoint = {
  runId: string
  endpointHttp: string
}

type ChromeTarget = {
  url: string
  webSocketDebuggerUrl?: string
}

type CaptureInput = {
  target: ChromeTarget
  selector: string
  disabledSelector?: string
  states: SupportedState[]
  properties: string[]
  transitionWaitMs: number
}

type CatalogueCapture = {
  component: string
  version: string
  scenarioIds: string[]
  comparisonIds: string[]
  propertiesByComparison: Record<string, string[]>
  reference: StateMeasurements
  target: StateMeasurements
  entries: Array<{
    scenarioId: string
    implementation: string
    layerId: string
    selector: string
    properties: string[]
  }>
}

type CdpResponse = {
  id?: number
  result?: Record<string, unknown>
  error?: { message?: string }
}

class CommandError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message)
  }
}

export type MeasurementDifference = {
  comparisonId: string
  property: string
  previousValue: string
  currentValue: string
}

const MISSING_MEASUREMENT = '<missing>'

export function firstMeasurementDifference(
  previous: StateMeasurements,
  current: StateMeasurements,
): MeasurementDifference | null {
  const comparisonIds = [
    ...new Set([...Object.keys(previous), ...Object.keys(current)]),
  ].sort()

  for (const comparisonId of comparisonIds) {
    const previousMeasurements = previous[comparisonId] ?? {}
    const currentMeasurements = current[comparisonId] ?? {}
    const difference = firstPropertyDifference(
      comparisonId,
      previousMeasurements,
      currentMeasurements,
    )
    if (difference) return difference
  }

  return null
}

function firstPropertyDifference(
  comparisonId: string,
  previousMeasurements: ComputedStyleValues,
  currentMeasurements: ComputedStyleValues,
): MeasurementDifference | null {
  const properties = [
    ...new Set([
      ...Object.keys(previousMeasurements),
      ...Object.keys(currentMeasurements),
    ]),
  ].sort()

  for (const property of properties) {
    const previousHasProperty = Object.prototype.hasOwnProperty.call(
      previousMeasurements,
      property,
    )
    const currentHasProperty = Object.prototype.hasOwnProperty.call(
      currentMeasurements,
      property,
    )
    const previousValue = previousHasProperty
      ? (previousMeasurements[property] ?? MISSING_MEASUREMENT)
      : MISSING_MEASUREMENT
    const currentValue = currentHasProperty
      ? (currentMeasurements[property] ?? MISSING_MEASUREMENT)
      : MISSING_MEASUREMENT

    if (previousHasProperty && currentHasProperty && previousValue === currentValue) {
      continue
    }

    return { comparisonId, property, previousValue, currentValue }
  }
  return null
}

export function measurementsMatch(
  previous: StateMeasurements,
  current: StateMeasurements,
): boolean {
  return firstMeasurementDifference(previous, current) === null
}

class CdpClient {
  private nextId = 1
  private readonly pending = new Map<
    number,
    { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }
  >()

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => this.handleMessage(event))
  }

  static async connect(webSocketUrl: string): Promise<CdpClient> {
    const socket = new WebSocket(webSocketUrl)
    await new Promise<void>((resolveConnection, rejectConnection) => {
      socket.addEventListener('open', () => resolveConnection(), { once: true })
      socket.addEventListener(
        'error',
        () => rejectConnection(new Error('CDP page attachment failed.')),
        { once: true },
      )
    })
    return new CdpClient(socket)
  }

  async call(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = this.nextId
    this.nextId += 1

    const response = new Promise<Record<string, unknown>>((resolveCall, rejectCall) => {
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall })
    })

    this.socket.send(JSON.stringify({ id, method, params }))
    return response
  }

  close(): void {
    this.socket.close()
  }

  private handleMessage(event: MessageEvent): void {
    if (typeof event.data !== 'string') return
    const response = JSON.parse(event.data) as CdpResponse
    if (response.id === undefined) return
    const pending = this.pending.get(response.id)
    if (!pending) return
    this.pending.delete(response.id)

    if (response.error) {
      pending.reject(new Error(response.error.message ?? 'CDP command failed.'))
      return
    }
    pending.resolve(response.result ?? {})
  }
}

async function main(): Promise<void> {
  try {
    const args = parseArguments(process.argv.slice(2))
    if (!args) {
      process.stdout.write(helpText())
      return
    }

    const handoff = await resolveMeasurementEndpoint(args.browserSession)
    if (args.mode === 'catalogue') {
      await measureScenarioCatalogue(args, handoff)
      return
    }

    const referenceUrl = storyUrl(args.storybookUrl, args.referenceStory)
    const targetUrl = storyUrl(args.storybookUrl, args.targetStory)
    const referenceTarget = await ensureStoryTarget(
      handoff,
      referenceUrl,
      args.referenceStory,
    )
    const targetTarget = await ensureStoryTarget(handoff, targetUrl, args.targetStory)

    const reference = await captureStates({
      target: referenceTarget,
      selector: args.referenceSelector,
      disabledSelector: args.referenceDisabledSelector,
      states: args.states,
      properties: args.properties,
      transitionWaitMs: args.transitionWaitMs,
    })
    const target = await captureStates({
      target: targetTarget,
      selector: args.targetSelector,
      disabledSelector: args.targetDisabledSelector,
      states: args.states,
      properties: args.properties,
      transitionWaitMs: args.transitionWaitMs,
    })
    const deltas = diffComputedStyles(args.states, args.properties, reference, target)
    const mismatchCount = deltas.filter((delta) => !delta.match).length
    const outputPath = resolve(args.outputPath)
    const jsonOutputPath = outputPath.replace(/\.md$/i, '') + '.json'

    await mkdir(dirname(outputPath), { recursive: true })
    await Bun.write(outputPath, renderMarkdown(args, handoff.runId, deltas))
    await Bun.write(
      jsonOutputPath,
      `${JSON.stringify(
        {
          contract: 'path-component-parity.computed-style-diff',
          schema_version: '1',
          run_id: handoff.runId,
          reference: {
            story: args.referenceStory,
            selector: args.referenceSelector,
            measurements: reference,
          },
          target: {
            story: args.targetStory,
            selector: args.targetSelector,
            measurements: target,
          },
          deltas,
          summary: {
            total: deltas.length,
            matches: deltas.length - mismatchCount,
            mismatches: mismatchCount,
          },
        },
        null,
        2,
      )}\n`,
    )

    const result = {
      status: mismatchCount === 0 ? 'ok' : 'mismatch',
      run_id: handoff.runId,
      data: {
        total: deltas.length,
        matches: deltas.length - mismatchCount,
        mismatches: mismatchCount,
        output: outputPath,
        evidence: jsonOutputPath,
      },
      continuation: {
        next_action_id:
          mismatchCount === 0 ? 'run_component_verification' : 'fix_owned_path_override',
      },
    }

    if (args.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    } else {
      process.stdout.write(
        `${result.status}: ${result.data.matches}/${result.data.total} computed-style values match; report ${outputPath}\n`,
      )
    }
    if (mismatchCount > 0) process.exitCode = 3
  } catch (error) {
    const commandError =
      error instanceof CommandError ? error : new CommandError(messageOf(error), 1)
    process.stderr.write(`path-component-parity: ${commandError.message}\n`)
    process.exitCode = commandError.exitCode
  }
}

function parseArguments(argv: string[]): Arguments | undefined {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h'))
    return undefined

  const { values, json } = collectArgumentValues(argv)
  if (values.has('--handoff')) {
    throw new CommandError(
      '--handoff and the browser-connect handoff were retired; pass --browser-session <agent-browser session> instead.',
      2,
    )
  }
  const required = requiredValueReader(values)
  const transitionWaitMs = parseTransitionWait(values.get('--transition-wait-ms'))
  const common = {
    browserSession: required('--browser-session'),
    storybookUrl: values.get('--storybook-url') ?? 'http://127.0.0.1:6006',
    properties: splitCsv(values.get('--properties') ?? DEFAULT_PROPERTIES.join(',')),
    outputPath: required('--output'),
    transitionWaitMs,
    json,
  }

  const catalogueStory = values.get('--catalogue-story')
  if (catalogueStory) {
    for (const flag of [
      '--reference-story',
      '--target-story',
      '--reference-selector',
      '--target-selector',
      '--reference-disabled-selector',
      '--target-disabled-selector',
      '--states',
    ]) {
      if (values.has(flag)) {
        throw new CommandError(`${flag} is not accepted with --catalogue-story.`, 2)
      }
    }
    return { ...common, mode: 'catalogue', catalogueStory }
  }

  const states = parseStates(values.get('--states'), required)

  return {
    ...common,
    mode: 'pair',
    referenceStory: required('--reference-story'),
    targetStory: required('--target-story'),
    referenceSelector: required('--reference-selector'),
    targetSelector: required('--target-selector'),
    referenceDisabledSelector: values.get('--reference-disabled-selector'),
    targetDisabledSelector: values.get('--target-disabled-selector'),
    states,
  }
}

function collectArgumentValues(argv: string[]): {
  values: Map<string, string>
  json: boolean
} {
  const values = new Map<string, string>()
  let json = false
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--json') {
      json = true
      continue
    }
    if (!flag.startsWith('--')) throw new CommandError(`Unexpected argument: ${flag}`, 2)
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) {
      throw new CommandError(`Missing value for ${flag}.`, 2)
    }
    values.set(flag, value)
    index += 1
  }
  return { values, json }
}

function requiredValueReader(values: Map<string, string>) {
  return (flag: string): string => {
    const value = values.get(flag)
    if (!value) throw new CommandError(`Missing required ${flag}.`, 2)
    return value
  }
}

function parseStates(
  value: string | undefined,
  required: (flag: string) => string,
): SupportedState[] {
  const stateValues = splitCsv(value ?? 'default,hover,focus,pressed,disabled')
  for (const state of stateValues) {
    if (!SUPPORTED_STATES.includes(state as SupportedState)) {
      throw new CommandError(
        `Unsupported state ${state}; use ${SUPPORTED_STATES.join(',')}.`,
        2,
      )
    }
  }
  const states = stateValues as SupportedState[]
  if (states.includes('disabled')) {
    required('--reference-disabled-selector')
    required('--target-disabled-selector')
  }
  return states
}

function parseTransitionWait(value: string | undefined): number {
  const transitionWaitMs = Number(value ?? '300')
  if (!Number.isInteger(transitionWaitMs) || transitionWaitMs < 0) {
    throw new CommandError('--transition-wait-ms must be a non-negative integer.', 2)
  }
  return transitionWaitMs
}

function splitCsv(value: string): string[] {
  return value.split(',').filter(Boolean)
}

// The retired browser-connect envelope asserted the endpoint was verified.
// The agent-browser resolver preserves that assertion by proving, from the OS
// process table, that the endpoint belongs to a browser agent-browser
// launched itself; on any identity doubt it refuses with exit 2, exactly as
// the envelope check did.
async function resolveMeasurementEndpoint(
  browserSession: string,
): Promise<VerifiedBrowserEndpoint> {
  try {
    const endpoint = await resolveVerifiedAgentBrowserEndpoint(browserSession)
    return {
      runId: `agent-browser-${randomUUID()}`,
      endpointHttp: endpoint.endpointHttp,
    }
  } catch (error) {
    if (error instanceof BrowserIdentityError) {
      throw new CommandError(error.message, 2)
    }
    throw error
  }
}

// A single blur loses a race against components that restore focus on the next
// frame, which left focus inside the Path column on three stories. Retry, but
// stop the moment a blur stops making progress: MUI's Modal focus trap restores
// focus to an element we have already blurred, and fighting it perturbs the very
// overlay under measurement. Detecting no-progress keeps a trapped story to one
// blur per distinct node, which is what the original single-blur code did for
// the common case.
//
// The Set keys on node identity, so it cannot detect no-progress if the focused
// node is remounted between attempts or a trap cycles through more than two
// sentinels. Both cases fall through to the attempt ceiling. The outcome is
// returned so a caller can see which happened; 'exhausted' means neither a
// neutral document nor a detected trap, and is the signal that this helper needs
// revisiting rather than a state to trust silently.
type FocusNeutralisation = 'neutral' | 'restored' | 'exhausted'

async function neutraliseActiveElement(
  cdpClient: CdpClient,
): Promise<FocusNeutralisation> {
  const outcome = await cdpClient.call('Runtime.evaluate', {
    expression: `(async () => {
      const blurred = new Set()
      const nextFrame = () =>
        new Promise((settle) => requestAnimationFrame(() => requestAnimationFrame(settle)))
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const active = document.activeElement
        if (!active || active === document.body || active === document.documentElement) {
          return 'neutral'
        }
        if (blurred.has(active)) return 'restored'
        blurred.add(active)
        if (active instanceof HTMLElement) active.blur()
        await nextFrame()
      }
      return 'exhausted'
    })()`,
    awaitPromise: true,
    returnByValue: true,
  })
  const value = objectOf(outcome.result).value
  return value === 'neutral' || value === 'restored' ? value : 'exhausted'
}

function storyUrl(base: string, storyId: string): string {
  const url = new URL('/iframe.html', base)
  url.searchParams.set('id', storyId)
  url.searchParams.set('viewMode', 'story')
  return url.toString()
}

export async function ensureStoryTarget(
  handoff: VerifiedBrowserEndpoint,
  url: string,
  storyId: string,
): Promise<ChromeTarget> {
  const existing = await findStoryTarget(handoff.endpointHttp, url, storyId)
  if (existing) return existing

  const newTargetUrl = new URL('/json/new', handoff.endpointHttp)
  newTargetUrl.search = encodeURIComponent(url)
  const response = await fetch(newTargetUrl, { method: 'PUT' })
  if (!response.ok) {
    throw new CommandError(
      `The verified CDP endpoint could not open story ${storyId}; re-verify the agent-browser session and retry.`,
      1,
    )
  }

  const opened = await findStoryTarget(handoff.endpointHttp, url, storyId)
  if (!opened) {
    throw new CommandError(`Story ${storyId} did not appear in the verified browser.`, 1)
  }
  return opened
}

async function findStoryTarget(
  endpointHttp: string,
  requestedUrl: string,
  storyId: string,
): Promise<ChromeTarget | undefined> {
  const response = await fetch(new URL('/json/list', endpointHttp))
  if (!response.ok) {
    throw new CommandError('Verified browser target discovery failed.', 1)
  }
  const targets = (await response.json()) as ChromeTarget[]
  return targets.find((target) =>
    matchesRequestedStoryTarget(target.url, requestedUrl, storyId),
  )
}

async function measureScenarioCatalogue(
  args: CatalogueArguments,
  handoff: VerifiedBrowserEndpoint,
): Promise<void> {
  const url = storyUrl(args.storybookUrl, args.catalogueStory)
  const target = await ensureStoryTarget(handoff, url, args.catalogueStory)
  const capture = await captureScenarioCatalogue(
    target,
    args.properties,
    args.transitionWaitMs,
  )
  const deltas = capture.comparisonIds.flatMap((comparisonId) =>
    diffComputedStyles(
      [comparisonId],
      capture.propertiesByComparison[comparisonId] ?? [],
      capture.reference,
      capture.target,
    ),
  )
  const mismatchCount = deltas.filter((delta) => !delta.match).length
  const outputPath = resolve(args.outputPath)
  const jsonOutputPath = outputPath.replace(/\.md$/i, '') + '.json'

  await mkdir(dirname(outputPath), { recursive: true })
  await Bun.write(
    outputPath,
    renderCatalogueMarkdown(args, handoff.runId, capture, deltas),
  )
  await Bun.write(
    jsonOutputPath,
    `${JSON.stringify(
      {
        contract: 'path-component-parity.computed-style-diff',
        schema_version: '3',
        mode: 'scenario-catalogue',
        run_id: handoff.runId,
        component: capture.component,
        catalogue: {
          version: capture.version,
          story: args.catalogueStory,
          scenarios: capture.scenarioIds,
          entries: capture.entries,
        },
        reference: {
          implementation: 'portal-ui',
          measurements: capture.reference,
        },
        target: {
          implementation: 'path-mrds',
          measurements: capture.target,
        },
        deltas,
        summary: {
          scenarios: capture.scenarioIds.length,
          total: deltas.length,
          matches: deltas.length - mismatchCount,
          mismatches: mismatchCount,
        },
      },
      null,
      2,
    )}\n`,
  )

  const result = {
    status: mismatchCount === 0 ? 'ok' : 'mismatch',
    run_id: handoff.runId,
    data: {
      component: capture.component,
      scenarios: capture.scenarioIds.length,
      total: deltas.length,
      matches: deltas.length - mismatchCount,
      mismatches: mismatchCount,
      output: outputPath,
      evidence: jsonOutputPath,
    },
    continuation: {
      next_action_id:
        mismatchCount === 0 ? 'capture_responsive_scenarios' : 'fix_owned_path_override',
    },
  }

  process.stdout.write(
    args.json
      ? `${JSON.stringify(result, null, 2)}\n`
      : `${result.status}: ${result.data.matches}/${result.data.total} catalogue values match across ${result.data.scenarios} scenarios; report ${outputPath}\n`,
  )
  if (mismatchCount > 0) process.exitCode = 3
}

async function captureScenarioCatalogue(
  target: ChromeTarget,
  properties: readonly string[],
  transitionWaitMs: number,
): Promise<CatalogueCapture> {
  if (!target.webSocketDebuggerUrl) {
    throw new CommandError('The selected story target has no CDP attachment URL.', 1)
  }

  const client = await CdpClient.connect(target.webSocketDebuggerUrl)
  try {
    await client.call('Page.bringToFront')
    await client.call('Runtime.enable')
    await normalizeMeasurementViewport(client)
    await client.call('Page.enable')
    await client.call('Page.reload', { ignoreCache: false })
    await waitForDocumentReady(client)

    for (let attempt = 0; attempt < 300; attempt += 1) {
      const capture = await readScenarioCatalogue(client, properties)
      if (capture) {
        await neutraliseInputState(client, transitionWaitMs)

        return await settleScenarioCatalogue(client, properties, capture)
      }
      await waitForTransition(client, 100)
    }

    throw new CommandError(
      'The story exposed no complete Path parity scenario catalogue; verify the Path docs story and adapter target selectors.',
      2,
    )
  } finally {
    client.close()
  }
}

async function neutraliseInputState(
  client: CdpClient,
  settleWaitMs: number,
): Promise<void> {
  await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 })
  await neutraliseActiveElement(client)
  await waitForTransition(client, settleWaitMs)
}

async function settleScenarioCatalogue(
  client: CdpClient,
  properties: readonly string[],
  initialCapture: CatalogueCapture,
): Promise<CatalogueCapture> {
  let previousCapture: CatalogueCapture | null = initialCapture
  let latestDifference: MeasurementDifference | null = null
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const currentCapture = await readScenarioCatalogue(client, properties)
    const difference = catalogueMeasurementDifference(previousCapture, currentCapture)
    if (currentCapture && difference === null) return currentCapture
    if (difference) latestDifference = difference
    previousCapture = currentCapture
    if (attempt < 9) await waitForTransition(client, 100)
  }

  const difference = latestDifference ?? {
    comparisonId: '<unavailable>',
    property: '<unavailable>',
    previousValue: '<unavailable>',
    currentValue: '<unavailable>',
  }
  throw new CommandError(
    `Path parity catalogue measurements did not settle: ${difference.comparisonId} ${difference.property} "${difference.previousValue}" -> "${difference.currentValue}".`,
    2,
  )
}

function catalogueMeasurementDifference(
  previous: CatalogueCapture | null,
  current: CatalogueCapture | null,
): MeasurementDifference | null | undefined {
  // A missing capture breaks the consecutive pair required for stability.
  if (!previous || !current) return undefined
  return (
    firstMeasurementDifference(previous.reference, current.reference) ??
    firstMeasurementDifference(previous.target, current.target)
  )
}

async function readScenarioCatalogue(
  client: CdpClient,
  properties: readonly string[],
): Promise<CatalogueCapture | null> {
  const expression = `(() => {
    const root = document.querySelector('[data-path-parity-catalogue-version]');
    const wrappers = root
      ? [...root.querySelectorAll('[data-path-parity-scenario][data-path-parity-implementation]')]
      : [];
    const entries = wrappers
      .flatMap((wrapper) => {
        const scenarioId = wrapper.getAttribute('data-path-parity-scenario');
        const implementation = wrapper.getAttribute('data-path-parity-implementation');
        if (!scenarioId || !implementation) return [null];
        const declaredLayers = [...wrapper.querySelectorAll('[data-path-parity-measurement-layer]')];
        const layers = declaredLayers.length > 0
          ? declaredLayers.map((layer) => ({
              layerId: layer.getAttribute('data-path-parity-measurement-layer'),
              selector: layer.getAttribute('data-path-parity-measurement-selector'),
              properties: (layer.getAttribute('data-path-parity-measurement-properties') || '')
                .split(',')
                .filter(Boolean),
            }))
          : [{
              layerId: 'control',
              selector: wrapper.getAttribute('data-path-parity-target-selector'),
              properties: [],
            }];
        return layers.map((layer) => {
          if (!layer.layerId || !layer.selector) return null;
          const measuredProperties = layer.properties.length > 0
            ? layer.properties
            : ${JSON.stringify(properties)};
          const target = wrapper.matches(layer.selector)
            ? wrapper
            : wrapper.querySelector(layer.selector);
          if (!target) return null;
          const style = getComputedStyle(target);
          return {
            scenarioId,
            implementation,
            layerId: layer.layerId,
            selector: layer.selector,
            properties: measuredProperties,
            values: Object.fromEntries(measuredProperties.map((property) => [property, style.getPropertyValue(property)])),
          };
        });
      });
    return {
      readiness: {
        cataloguePresent: Boolean(root),
        documentReady: document.readyState === 'complete',
        interactionsReady:
          root?.getAttribute('data-path-parity-interactions-ready') === 'true',
        playStatus: root && root.hasAttribute('data-path-parity-play-status')
          ? root.getAttribute('data-path-parity-play-status')
          : null,
        playError: root && root.hasAttribute('data-path-parity-play-error')
          ? root.getAttribute('data-path-parity-play-error')
          : null,
        playSettlementFrames: root && root.hasAttribute('data-path-parity-play-settlement-frames')
          ? Number(root.getAttribute('data-path-parity-play-settlement-frames'))
          : null,
        visibleOwnedOverlayCount: root && root.hasAttribute('data-path-parity-play-visible-owned-overlays')
          ? Number(root.getAttribute('data-path-parity-play-visible-owned-overlays'))
          : null,
        scenarioCount: wrappers.length,
        unresolvedTargetCount: entries.filter((entry) => entry === null).length,
        incompleteImageCount: root
          ? [...root.querySelectorAll('img')].filter((image) => !image.complete).length
          : 0,
      },
      catalogue: root && !entries.some((entry) => entry === null)
        ? {
            component: root.getAttribute('data-path-parity-component') || '',
            version: root.getAttribute('data-path-parity-catalogue-version') || '',
            entries,
          }
        : null,
    };
  })()`
  const result = await client.call('Runtime.evaluate', {
    expression,
    returnByValue: true,
  })
  const remoteResult = objectOf(result.result)
  const value = objectOf(remoteResult.value)
  let classification
  try {
    classification = requireCatalogueReadiness(
      catalogueReadinessEvidence(value.readiness),
    )
  } catch (error) {
    throw new CommandError(
      `Path parity readiness refused this capture: ${error instanceof Error ? error.message : String(error)}`,
      2,
    )
  }
  return classification.ready ? parseScenarioCatalogueCapture(value.catalogue) : null
}

export function catalogueReadinessEvidence(raw: unknown): {
  cataloguePresent: boolean
  documentReady: boolean
  interactionsReady: boolean
  playStatus: string | null
  playError: string | null
  playSettlementFrames: number
  visibleOwnedOverlayCount: number
  scenarioCount: number
  unresolvedTargetCount: number
  incompleteImageCount: number
} {
  const readiness = objectOf(raw)

  return {
    cataloguePresent: readiness.cataloguePresent === true,
    documentReady: readiness.documentReady === true,
    interactionsReady: readiness.interactionsReady === true,
    // playStatus must NEVER return undefined; omission silently re-enters the classifier's legacy six-field branch.
    playStatus: typeof readiness.playStatus === 'string' ? readiness.playStatus : null,
    playError: typeof readiness.playError === 'string' ? readiness.playError : null,
    // NaN deliberately preserves not-ready semantics for missing or malformed fields; 0 would invert them.
    scenarioCount: numberOf(readiness.scenarioCount) ?? Number.NaN,
    unresolvedTargetCount: numberOf(readiness.unresolvedTargetCount) ?? Number.NaN,
    incompleteImageCount: numberOf(readiness.incompleteImageCount) ?? Number.NaN,
    playSettlementFrames: numberOf(readiness.playSettlementFrames) ?? Number.NaN,
    visibleOwnedOverlayCount: numberOf(readiness.visibleOwnedOverlayCount) ?? Number.NaN,
  }
}

type ParsedCatalogueEntry = {
  entry: CatalogueCapture['entries'][number]
  measurements: ComputedStyleValues
}

function parseScenarioCatalogueCapture(value: unknown): CatalogueCapture | null {
  const raw = objectOf(value)
  const component = stringOf(raw.component)
  const version = stringOf(raw.version)
  if (!component || !version || !Array.isArray(raw.entries)) return null

  const capture: CatalogueCapture = {
    component,
    version,
    scenarioIds: [],
    comparisonIds: [],
    propertiesByComparison: {},
    reference: {},
    target: {},
    entries: [],
  }
  for (const rawEntry of raw.entries) {
    const parsed = parseCatalogueEntry(rawEntry)
    if (!parsed || !appendCatalogueEntry(capture, parsed)) return null
  }
  return hasCompleteCataloguePairs(capture) ? capture : null
}

function appendCatalogueEntry(
  capture: CatalogueCapture,
  { entry, measurements }: ParsedCatalogueEntry,
): boolean {
  const { scenarioId, implementation, layerId, properties } = entry
  const comparisonId = `${scenarioId}::${layerId}`
  if (!capture.scenarioIds.includes(scenarioId)) capture.scenarioIds.push(scenarioId)
  if (!capture.comparisonIds.includes(comparisonId))
    capture.comparisonIds.push(comparisonId)
  const knownProperties = capture.propertiesByComparison[comparisonId]
  if (knownProperties && knownProperties.join(',') !== properties.join(',')) return false
  capture.propertiesByComparison[comparisonId] = properties
  if (implementation === 'portal-ui') capture.reference[comparisonId] = measurements
  if (implementation === 'path-mrds') capture.target[comparisonId] = measurements
  capture.entries.push(entry)
  return true
}

function hasCompleteCataloguePairs(capture: CatalogueCapture): boolean {
  return (
    capture.scenarioIds.length > 0 &&
    capture.comparisonIds.every(
      (comparisonId) => capture.reference[comparisonId] && capture.target[comparisonId],
    )
  )
}

function parseCatalogueEntry(value: unknown): ParsedCatalogueEntry | null {
  const entry = objectOf(value)
  const scenarioId = stringOf(entry.scenarioId)
  const implementation = stringOf(entry.implementation)
  const layerId = stringOf(entry.layerId)
  const selector = stringOf(entry.selector)
  const properties = Array.isArray(entry.properties)
    ? entry.properties
        .map((property) => stringOf(property))
        .filter((property): property is string => property !== undefined)
    : []
  if (!scenarioId || !implementation || !layerId || !selector || properties.length === 0)
    return null
  const measurements = Object.fromEntries(
    Object.entries(objectOf(entry.values)).map(([property, propertyValue]) => [
      property,
      String(propertyValue),
    ]),
  )
  return {
    entry: { scenarioId, implementation, layerId, selector, properties },
    measurements,
  }
}

async function captureStates(input: CaptureInput): Promise<StateMeasurements> {
  if (!input.target.webSocketDebuggerUrl) {
    throw new CommandError('The selected story target has no CDP attachment URL.', 1)
  }

  const client = await CdpClient.connect(input.target.webSocketDebuggerUrl)
  try {
    // Background Storybook tabs throttle timers and can leave transition
    // measurements one state behind. Bring each measured surface forward.
    await client.call('Page.bringToFront')
    await client.call('DOM.enable')
    await client.call('CSS.enable')
    await client.call('Runtime.enable')
    await normalizeMeasurementViewport(client)
    const documentResult = await client.call('DOM.getDocument', { depth: 0 })
    const root = objectOf(documentResult.root)
    const rootNodeId = numberOf(root.nodeId)
    if (rootNodeId === undefined)
      throw new CommandError('CDP document root is unavailable.', 1)

    const defaultNodeId = await queryNode(client, rootNodeId, input.selector)
    // Story play functions sometimes leave a specimen focused. Forced-state
    // measurements start from a neutral real-focus state.
    await neutraliseActiveElement(client)
    const measurements: StateMeasurements = {}
    for (const state of input.states) {
      const selector =
        state === 'disabled' ? (input.disabledSelector ?? input.selector) : input.selector
      await client.call('CSS.forcePseudoState', {
        nodeId: defaultNodeId,
        forcedPseudoClasses: forcedPseudoClasses(state),
      })
      await flushComputedStyle(client, selector)
      await waitForTransition(client, input.transitionWaitMs)
      measurements[state] = await readComputedStyle(client, selector, input.properties)
      await client.call('CSS.forcePseudoState', {
        nodeId: defaultNodeId,
        forcedPseudoClasses: [],
      })
    }
    return measurements
  } finally {
    client.close()
  }
}

async function normalizeMeasurementViewport(client: CdpClient) {
  await client.call('Emulation.setDeviceMetricsOverride', MEASUREMENT_VIEWPORT)
  await client.call('Runtime.evaluate', {
    expression:
      "document.documentElement.style.removeProperty('zoom'); window.scrollTo(0, 0)",
  })
}

async function waitForDocumentReady(client: CdpClient): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 50))
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const result = await client.call('Runtime.evaluate', {
      expression: "document.readyState === 'complete'",
      returnByValue: true,
    })
    const remoteResult = objectOf(result.result)
    if (remoteResult.value === true) return
    if (attempt < 599) await new Promise<void>((resolve) => setTimeout(resolve, 50))
  }

  throw new CommandError(
    'The story document did not finish loading before the capture timeout.',
    2,
  )
}

async function queryNode(
  client: CdpClient,
  rootNodeId: number,
  selector: string,
): Promise<number> {
  const result = await client.call('DOM.querySelector', { nodeId: rootNodeId, selector })
  const nodeId = numberOf(result.nodeId)
  if (!nodeId) throw new CommandError(`Selector matched no element: ${selector}`, 2)
  return nodeId
}

function forcedPseudoClasses(state: SupportedState): string[] {
  if (state === 'hover') return ['hover']
  if (state === 'focus') return ['focus', 'focus-visible']
  if (state === 'pressed') return ['active']
  return []
}

async function flushComputedStyle(client: CdpClient, selector: string): Promise<void> {
  await client.call('Runtime.evaluate', {
    expression: `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`,
  })
}

async function waitForTransition(client: CdpClient, milliseconds: number): Promise<void> {
  if (milliseconds === 0) return
  await client.call('Runtime.evaluate', {
    expression: `new Promise((resolve) => setTimeout(resolve, ${milliseconds}))`,
    awaitPromise: true,
  })
}

async function readComputedStyle(
  client: CdpClient,
  selector: string,
  properties: readonly string[],
): Promise<ComputedStyleValues> {
  const expression = `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const style = getComputedStyle(element);
    return Object.fromEntries(${JSON.stringify(properties)}.map((property) => [property, style.getPropertyValue(property)]));
  })()`
  const result = await client.call('Runtime.evaluate', {
    expression,
    returnByValue: true,
  })
  const remoteResult = objectOf(result.result)
  const value = objectOf(remoteResult.value)
  if (Object.keys(value).length === 0) {
    throw new CommandError(`Computed style capture failed for selector: ${selector}`, 1)
  }
  return Object.fromEntries(
    Object.entries(value).map(([property, propertyValue]) => [
      property,
      String(propertyValue),
    ]),
  )
}

function renderMarkdown(
  args: PairArguments,
  runId: string,
  deltas: ComputedStyleDelta[],
): string {
  const mismatchCount = deltas.filter((delta) => !delta.match).length
  const lines = [
    `# Computed-style delta: ${args.referenceStory} → ${args.targetStory}`,
    '',
    `- Run: \`${runId}\``,
    `- Reference selector: \`${args.referenceSelector}\``,
    `- Path selector: \`${args.targetSelector}\``,
    `- Result: ${deltas.length - mismatchCount}/${deltas.length} match`,
    '',
    '| State | Property | Reference | Path | Result |',
    '| --- | --- | --- | --- | --- |',
    ...deltas.map(
      (delta) =>
        `| ${escapeCell(delta.state)} | ${escapeCell(delta.property)} | ${escapeCell(delta.reference)} | ${escapeCell(delta.target)} | ${delta.match ? 'match' : 'mismatch'} |`,
    ),
    '',
    '## Evidence',
    '',
    'Raw computed values are archived in the sibling JSON artifact. Pixel-equivalent zero-width borders and transparent zero-shadow bookkeeping layers are normalized only for the Result column.',
    '',
  ]
  return `${lines.join('\n')}\n`
}

function renderCatalogueMarkdown(
  args: CatalogueArguments,
  runId: string,
  capture: CatalogueCapture,
  deltas: ComputedStyleDelta[],
): string {
  const mismatchCount = deltas.filter((delta) => !delta.match).length
  const lines = [
    `# Computed-style catalogue: ${capture.component}`,
    '',
    `- Run: \`${runId}\``,
    `- Story: \`${args.catalogueStory}\``,
    `- Catalogue: v${capture.version}; ${capture.scenarioIds.length} scenarios`,
    `- Result: ${deltas.length - mismatchCount}/${deltas.length} match`,
    '',
    '| Scenario | Property | Portal UI | Path / MRDS | Result |',
    '| --- | --- | --- | --- | --- |',
    ...deltas.map(
      (delta) =>
        `| ${escapeCell(delta.state)} | ${escapeCell(delta.property)} | ${escapeCell(delta.reference)} | ${escapeCell(delta.target)} | ${delta.match ? 'match' : 'mismatch'} |`,
    ),
    '',
    '## Evidence',
    '',
    'The Path docs DOM catalogue supplied every scenario id, implementation id, and adapter-owned target selector. Raw values and catalogue metadata are archived in the sibling JSON artifact.',
    '',
  ]
  return `${lines.join('\n')}\n`
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function helpText(): string {
  return `Usage: bun skills/path-component-parity/scripts/measure-computed-style-diff.ts [options]

Measure canonical and Path Storybook elements through a verified agent-browser session.

Required:
  --browser-session <id>                agent-browser session whose launched browser
                                        identity is verified before any measurement
  --output <path.md>                     Markdown delta report

Scenario catalogue mode:
  --catalogue-story <id>                Path docs story containing both implementations

Two-story compatibility mode:
  --reference-story <id>                canonical Storybook story id
  --target-story <id>                   Path Storybook story id
  --reference-selector <css>            canonical element selector
  --target-selector <css>               Path element selector

Disabled state:
  --reference-disabled-selector <css>   required when --states includes disabled
  --target-disabled-selector <css>      required when --states includes disabled

Options:
  --states <csv>                         default,hover,focus,pressed,disabled
  --properties <csv>                     computed CSS properties to compare
  --storybook-url <url>                  default http://127.0.0.1:6006
  --transition-wait-ms <n>               default 300
  --json                                 emit machine-readable summary
  -h, --help                             show help

Retired:
  --handoff <path>                       browser-connect was retired; use --browser-session

Exit: 0 all match; 3 measured mismatch; 2 invalid input; 1 runtime failure.
`
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

if (import.meta.main) await main()
