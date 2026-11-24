#!/usr/bin/env bun

import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { discoverDoctorOwnedStorybookSession } from '../../../packages/portal-ui/tools/storybook-doctor/src/session-envelope.mjs'
import type {
  StorybookProofCacheInputs,
  StorybookProofProvenance,
} from './storybook-proof-cache'
import {
  readStorybookProofCache,
  replayStorybookProof,
  sourceClosureDigest,
  STORYBOOK_PROOF_STEP_ID,
  storybookProofCacheKey,
  writeStorybookProofCache,
} from './storybook-proof-cache'

type Arguments = {
  component: string
  storyId: string
  storyFile?: string
  runId: string
  browserSession?: string
  storybookSession?: string
  execute: boolean
  json: boolean
  compact: boolean
  evidenceOnly?: boolean
  /** Defaults to true; `--no-proof-cache` sets false. */
  proofCache?: boolean
  acceptedDifferencePath?: string
}

export type OverlayParityFacet =
  | 'overlayWidth'
  | 'overlayHeight'
  | 'anchorSide'
  | 'anchorGap'
  | 'anchorOffsetX'
  | 'reviewItem.presence'
  | 'reviewItem.state'
  | 'reviewItem.backgroundColor'
  | 'reviewItem.color'
  | 'reviewItem.cursor'
  | 'reviewItem.width'
  | 'reviewItem.height'

const OVERLAY_PARITY_FACETS = [
  'overlayWidth',
  'overlayHeight',
  'anchorSide',
  'anchorGap',
  'anchorOffsetX',
  'reviewItem.presence',
  'reviewItem.state',
  'reviewItem.backgroundColor',
  'reviewItem.color',
  'reviewItem.cursor',
  'reviewItem.width',
  'reviewItem.height',
] as const satisfies readonly OverlayParityFacet[]

const NUMERIC_OVERLAY_PARITY_FACETS = new Set<OverlayParityFacet>([
  'overlayWidth',
  'overlayHeight',
  'anchorGap',
  'anchorOffsetX',
  'reviewItem.width',
  'reviewItem.height',
])

type OverlayParityDelta = {
  scenarioId: string
  viewport: string
  facet: OverlayParityFacet
  reference: string | number | null
  target: string | number | null
}

export type AcceptedDifferenceExemption =
  | {
      id: string
      kind: 'computed-style'
      layer: string
      property: string
      scenarios: '*' | string[]
      constantOffsetPx?: number
      expectedDeltaCount: number
    }
  | {
      id: string
      kind: 'overlay'
      facet: OverlayParityFacet
      scenarios: '*' | string[]
      constantOffsetPx?: number
      expectedDeltaCount: number
    }
  | {
      id: string
      kind: 'accessibility'
    }

/** Complete governed reason why one component cannot claim Path parity. */
export type AcceptedDifference = {
  contract: 'path-component-parity.accepted-difference'
  schema_version: '2'
  component: string
  scope: string
  owner: string
  reason: string
  release_boundary: string
  follow_up: string
  exemptions: AcceptedDifferenceExemption[]
  skipped_evidence: string[]
}

export type StepResult = {
  id: string
  command: string[]
  exitCode: number
  stdout: string
  stderr: string
  proof?: StorybookProofProvenance
}

export class CommandError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message)
  }
}

const repoRoot = resolve(import.meta.dir, '../../..')
const portalUiRoot = resolve(repoRoot, 'packages/portal-ui')
const measurementScript = resolve(
  repoRoot,
  'skills/path-component-parity/scripts/measure-computed-style-diff.ts',
)
/** Sibling of every run-scoped artifact directory, inside the git-ignored artifacts root. */
const storybookProofCacheDirectory = resolve(
  portalUiRoot,
  'tools/component-tracker/context/artifacts/storybook-proof-cache',
)

async function main(): Promise<void> {
  try {
    const args = parseArguments(process.argv.slice(2))
    if (!args) {
      process.stdout.write(helpText())
      return
    }
    if (!args.browserSession && args.execute) {
      throw new CommandError('--browser-session is required with --execute.', 2)
    }
    const acceptedDifference = args.acceptedDifferencePath
      ? await loadAcceptedDifference(args.acceptedDifferencePath, args.component)
      : undefined
    if (!args.execute) {
      writeScenarioParityPlan(args, acceptedDifference)
      return
    }
    await executeScenarioParity(args, acceptedDifference)
  } catch (error) {
    reportScenarioParityError(error)
  }
}

function reportScenarioParityError(error: unknown) {
  const commandError =
    error instanceof CommandError ? error : new CommandError(messageOf(error), 1)
  process.stderr.write(`path-component-parity-loop: ${commandError.message}\n`)
  process.exitCode = commandError.exitCode
}

function writeScenarioParityPlan(
  args: Arguments,
  acceptedDifference?: AcceptedDifference,
) {
  const result = projectScenarioParityPlan(args)
  process.stdout.write(
    `${JSON.stringify(
      {
        ...result,
        ...(acceptedDifference ? { accepted_difference: acceptedDifference } : {}),
      },
      null,
      2,
    )}\n`,
  )
}

async function prepareScenarioParityExecution(args: Arguments) {
  if (!args.storybookSession) {
    throw new CommandError('--storybook-session is required with --execute.', 2)
  }
  const storybookSession = await discoverDoctorOwnedStorybookUrl(args.storybookSession)
  const storybookUrl = storybookSession.url
  const executionArgs = { ...args, storybookUrl }

  const artifactDirectory = createBlockedPlanProjection(args).artifactDirectory
  await mkdir(artifactDirectory, { recursive: true, mode: 0o700 })
  await chmod(artifactDirectory, 0o700)
  const executionPlan = createPlan(args, storybookUrl)
  return { storybookSession, executionArgs, executionPlan }
}

async function collectScenarioParityProof(
  args: Arguments,
  executionPlan: ReturnType<typeof createPlan>,
  storybookSession: Awaited<ReturnType<typeof discoverDoctorOwnedStorybookUrl>>,
): Promise<StepResult[]> {
  const storyTest = await resolveStorybookProofStep({
    runStep,
    command: executionPlan.commands.storyTest,
    env: { STORYBOOK_URL: executionPlan.storybookUrl },
    cacheDirectory: storybookProofCacheDirectory,
    originRunId: args.runId,
    proofCache: args.proofCache ?? true,
    resolveInputs: () =>
      resolveStorybookProofInputs(args, executionPlan, {
        storybookStartedAt: storybookSession.started_at,
      }),
  })
  const measurement = await runStep(
    'computed-style-catalogue',
    executionPlan.commands.measurement,
  )
  const responsive = await runStep(
    'responsive-scenario-capture',
    executionPlan.commands.responsiveCapture,
  )
  return [storyTest, measurement, responsive]
}

async function recordScenarioParityVerdict(
  args: Arguments,
  executionArgs: Arguments & { storybookUrl: string },
  executionPlan: ReturnType<typeof createPlan>,
  proofSteps: StepResult[],
  acceptedDifference?: AcceptedDifference,
) {
  const recordVerdict = shouldRecordVerdict({
    execute: args.execute,
    evidenceOnly: args.evidenceOnly ?? false,
  })
  const verdictSteps = recordVerdict
    ? [
        ...proofSteps,
        await runStep(
          'component-tracker-verdict-record',
          executionPlan.commands.ownerRecord,
        ),
      ]
    : proofSteps
  return buildVerdict(
    executionArgs,
    executionPlan,
    verdictSteps,
    recordVerdict,
    acceptedDifference,
  )
}

async function writeScenarioParityVerdict(
  args: Arguments,
  executionPlan: ReturnType<typeof createPlan>,
  verdict: Awaited<ReturnType<typeof buildVerdict>>,
) {
  await Bun.write(executionPlan.verdictPath, `${JSON.stringify(verdict, null, 2)}\n`)
  process.stdout.write(
    args.json
      ? `${JSON.stringify(args.compact ? compactVerdict(verdict) : verdict, null, 2)}\n`
      : `${verdict.status}: ${args.component} ${verdict.summary}; verdict ${executionPlan.verdictPath}\n`,
  )
  if (verdict.status === 'failed') process.exitCode = 3
}

async function executeScenarioParity(
  args: Arguments,
  acceptedDifference?: AcceptedDifference,
) {
  const { storybookSession, executionArgs, executionPlan } =
    await prepareScenarioParityExecution(args)
  const proofSteps = await collectScenarioParityProof(
    args,
    executionPlan,
    storybookSession,
  )
  const candidate = await buildVerdict(
    executionArgs,
    executionPlan,
    proofSteps,
    false,
    acceptedDifference,
  )
  const evidenceCompleteness = scenarioEvidenceCompleteness(candidate)
  await enforceEvidenceCompleteness(
    candidate,
    evidenceCompleteness,
    executionPlan.artifactDirectory,
  )
  await Bun.write(executionPlan.verdictPath, `${JSON.stringify(candidate, null, 2)}\n`)

  const verdict = await recordScenarioParityVerdict(
    args,
    executionArgs,
    executionPlan,
    proofSteps,
    acceptedDifference,
  )
  await writeScenarioParityVerdict(args, executionPlan, verdict)
}

function collectArgumentTokens(argv: string[]) {
  const values = new Map<string, string>()
  const flags = {
    execute: false,
    json: false,
    compact: false,
    evidenceOnly: false,
    proofCache: true,
  }
  const switches = new Map<string, keyof typeof flags>([
    ['--execute', 'execute'],
    ['--json', 'json'],
    ['--compact', 'compact'],
    ['--evidence-only', 'evidenceOnly'],
    ['--no-proof-cache', 'proofCache'],
  ])
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const switchName = switches.get(flag)
    if (switchName) {
      flags[switchName] = flag !== '--no-proof-cache'
      continue
    }
    values.set(flag, argumentValue(flag, argv[index + 1]))
    index += 1
  }
  return { values, flags }
}

function argumentValue(flag: string, value: string | undefined): string {
  if (!flag.startsWith('--')) throw new CommandError(`Unexpected argument: ${flag}`, 2)
  if (!value || value.startsWith('--')) {
    throw new CommandError(`Missing value for ${flag}.`, 2)
  }
  return value
}

function requireArgument(values: Map<string, string>, flag: string): string {
  const value = values.get(flag)
  if (!value) throw new CommandError(`Missing required ${flag}.`, 2)
  return value
}

function validateArgumentNames(values: Map<string, string>) {
  if (values.has('--handoff')) {
    throw new CommandError(
      '--handoff and the browser-connect handoff were retired; pass --browser-session <agent-browser session> instead.',
      2,
    )
  }
  for (const flag of values.keys()) {
    if (
      ![
        '--component',
        '--story-id',
        '--run-id',
        '--browser-session',
        '--storybook-session',
        '--accepted-difference',
        '--story-file',
      ].includes(flag)
    ) {
      throw new CommandError(`Unknown option: ${flag}`, 2)
    }
  }
}

function parseArguments(argv: string[]): Arguments | undefined {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h'))
    return undefined
  const { values, flags } = collectArgumentTokens(argv)
  validateArgumentNames(values)
  return {
    component: requireArgument(values, '--component'),
    storyId: requireArgument(values, '--story-id'),
    storyFile: values.get('--story-file'),
    runId: requireArgument(values, '--run-id'),
    browserSession: values.get('--browser-session'),
    storybookSession: values.get('--storybook-session'),
    ...flags,
    acceptedDifferencePath: values.get('--accepted-difference'),
  }
}

export function shouldRecordVerdict(args: {
  execute: boolean
  evidenceOnly: boolean
}): boolean {
  return args.execute && !args.evidenceOnly
}

async function discoverDoctorOwnedStorybookUrl(
  sessionIdentity: string,
): Promise<{ url: string; started_at: string }> {
  try {
    const session = discoverDoctorOwnedStorybookSession({
      portalRoot: portalUiRoot,
      repoRoot,
      sessionIdentity,
    })
    return { url: session.url, started_at: session.started_at }
  } catch (error) {
    throw new CommandError(messageOf(error), 2)
  }
}

type StorybookIndexMetadata = {
  entries?: Record<string, { importPath?: unknown }>
}

type StorybookComponentsMetadata = {
  components?: Record<string, { id?: unknown; name?: unknown; path?: unknown }>
}

function packageRelativeStoryPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.replace(/^\.\//, '')
  return normalized.startsWith('src/') ? normalized : null
}

/** Ordered Storybook-owned candidates for a Path docs story. */
export function storyFileCandidatesFromStorybookMetadata({
  component,
  storyId,
  index,
  components,
}: {
  component: string
  storyId: string
  index: StorybookIndexMetadata
  components: StorybookComponentsMetadata
}): string[] {
  const candidates: string[] = []
  const indexedPath = packageRelativeStoryPath(index.entries?.[storyId]?.importPath)
  if (indexedPath) candidates.push(indexedPath)

  const manifestId = storyId.split('--')[0]
  const componentEntry = Object.values(components.components ?? {}).find(
    (entry) => entry.id === manifestId || entry.name === component,
  )
  const canonicalStoryPath = packageRelativeStoryPath(componentEntry?.path)
  if (canonicalStoryPath) {
    candidates.push(
      `${dirname(canonicalStoryPath)}/${component}PathVisualParity.stories.tsx`,
    )
  }

  return [...new Set(candidates)]
}

function readJsonMetadata(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return {}
  }
}

function discoverScenarioStoryFile(args: Arguments): string {
  if (args.storyFile) return args.storyFile

  const candidates = storyFileCandidatesFromStorybookMetadata({
    component: args.component,
    storyId: args.storyId,
    index: readJsonMetadata(
      resolve(portalUiRoot, 'storybook-static/index.json'),
    ) as StorybookIndexMetadata,
    components: readJsonMetadata(
      resolve(portalUiRoot, 'storybook-static/manifests/components.json'),
    ) as StorybookComponentsMetadata,
  })
  const discovered = candidates.find((candidate) =>
    existsSync(resolve(portalUiRoot, candidate)),
  )

  return (
    discovered ?? `src/ui/${args.component}/${args.component}PathVisualParity.stories.tsx`
  )
}

function createBlockedPlanProjection(args: Arguments) {
  const storyFile = discoverScenarioStoryFile(args)
  const artifactDirectory = resolve(
    portalUiRoot,
    'tools/component-tracker/context/artifacts',
    args.runId,
  )
  const measurementOutput = resolve(artifactDirectory, 'computed-style.md')

  return {
    component: args.component,
    storyId: args.storyId,
    storyFile,
    runId: args.runId,
    acceptedDifferencePath: args.acceptedDifferencePath,
    artifactDirectory,
    measurementOutput,
    measurementEvidence: measurementOutput.replace(/\.md$/i, '.json'),
    responsiveReport: resolve(artifactDirectory, 'responsive-report.json'),
    verdictPath: resolve(artifactDirectory, 'parity-verdict.json'),
  }
}

function createPlan(args: Arguments, storybookUrl: string) {
  const projection = createBlockedPlanProjection(args)
  const storyFile = projection.storyFile
  const artifactDirectory = projection.artifactDirectory
  const measurementOutput = projection.measurementOutput
  const browserSession = args.browserSession ?? '<agent-browser-session>'

  return {
    ...projection,
    storybookUrl,
    commands: {
      storyTest: [
        'pnpm',
        '-C',
        'packages/portal-ui',
        'exec',
        'run-storybook-tests',
        '--story-file',
        storyFile,
        '--json',
      ],
      measurement: [
        'bun',
        measurementScript,
        '--browser-session',
        browserSession,
        '--storybook-url',
        storybookUrl,
        '--catalogue-story',
        args.storyId,
        '--output',
        measurementOutput,
        '--json',
      ],
      responsiveCapture: [
        'pnpm',
        '-C',
        'packages/portal-ui',
        'exec',
        'node',
        'tools/component-tracker/scripts/responsive-capture.mjs',
        '--component',
        args.component,
        '--run-id',
        args.runId,
        '--url-base',
        storybookUrl,
        '--story-id',
        args.storyId,
        '--browser-session',
        browserSession,
        '--execute',
      ],
      ownerRecord: [
        'pnpm',
        '-C',
        'packages/portal-ui',
        'exec',
        'component-tracker',
        'component',
        'parity-record',
        '--component',
        args.component,
        '--verdict-file',
        resolve(artifactDirectory, 'parity-verdict.json'),
        '--execute',
        '--json',
      ],
    },
  }
}

/**
 * Project plan-mode output only after the shared executor-capability owner is known.
 * Blocked projections retain scaffold paths but never expose transport commands or URLs.
 *
 * @internal
 */
export function projectScenarioParityPlan(args: Arguments & { compact: false }): {
  status: 'ready'
  mode: 'plan'
  plan: Plan
}
export function projectScenarioParityPlan(args: Arguments): {
  status: 'ready'
  mode: 'plan'
  plan: Plan | ReturnType<typeof compactPlan>
}
export function projectScenarioParityPlan(args: Arguments) {
  const plan = createPlan(args, '<storybook-doctor-owned-session>')
  return {
    status: 'ready' as const,
    mode: 'plan' as const,
    plan: args.compact ? compactPlan(plan) : plan,
  }
}

type Plan = ReturnType<typeof createPlan>

/**
 * Project the full plan into a bounded envelope for the token-lean parity loop.
 *
 * Keeps identity, run, and every evidence/artifact path needed to resume; drops
 * the assembled command arrays, which the loop reproduces from parity-preflight.
 *
 * @internal
 */
export function compactPlan(plan: Plan) {
  return {
    component: plan.component,
    storyId: plan.storyId,
    storyFile: plan.storyFile,
    runId: plan.runId,
    storybookUrl: plan.storybookUrl,
    artifactDirectory: plan.artifactDirectory,
    verdictPath: plan.verdictPath,
    measurementEvidence: plan.measurementEvidence,
    responsiveReport: plan.responsiveReport,
  }
}

/**
 * Project the full scenario verdict into a bounded stdout envelope.
 *
 * Retains identity, status, decisive counts, every failed gate, every failing
 * step's captured error, all evidence paths, the Storybook proof provenance
 * (fresh or replayed), and the next safe action. Drops
 * passing-check detail, passing-step stdout, and the owner-handback body, which
 * the loop recovers from next_safe_action and the on-disk verdict. The written
 * parity-verdict.json is never projected; only stdout is.
 *
 * @internal
 */
export function compactVerdict(
  verdict: ReturnType<typeof buildVerdict> extends Promise<infer V> ? V : never,
) {
  const checkEntries = Object.entries(verdict.checks)
  const failedChecks = Object.fromEntries(
    checkEntries.filter(([, passed]) => passed !== true),
  )
  const failedSteps = verdict.steps.filter((step) => step.exitCode !== 0)
  return {
    contract: verdict.contract,
    schema_version: verdict.schema_version,
    status: verdict.status,
    component: verdict.component,
    story_id: verdict.story_id,
    run_id: verdict.run_id,
    summary: verdict.summary,
    checks: failedChecks,
    checks_passed: checkEntries.length - Object.keys(failedChecks).length,
    counts: verdict.counts,
    evidence: verdict.evidence,
    accepted_difference: verdict.accepted_difference,
    steps: failedSteps,
    steps_passed: verdict.steps.length - failedSteps.length,
    storybook_proof:
      verdict.steps.find((step) => step.id === STORYBOOK_PROOF_STEP_ID)?.proof ?? null,
    next_safe_action: verdict.next_safe_action,
  }
}

/**
 * Gate durable candidate recording on structural evidence completeness.
 * A complete but mismatching sweep may be recorded as failed; a navigation,
 * readiness, or zero-capture failure remains diagnostic-only.
 */
export function scenarioEvidenceCompleteness(verdict: {
  accepted_difference: unknown
  checks?: Record<string, unknown>
  counts: Record<string, unknown>
  steps: Array<{ id: string; exitCode: number }>
}) {
  const reasons: string[] = []
  const storyStep = verdict.steps.find((step) => step.id === 'storybook-interaction-a11y')
  const measurementStep = verdict.steps.find(
    (step) => step.id === 'computed-style-catalogue',
  )
  const responsiveStep = verdict.steps.find(
    (step) => step.id === 'responsive-scenario-capture',
  )
  const scenarioCount = numberOf(verdict.counts.scenarios)
  const scenarioCaptures = numberOf(verdict.counts.scenarioCaptures)
  const expectedScenarioCaptures = numberOf(verdict.counts.expectedScenarioCaptures)
  const overlayCaptures = numberOf(verdict.counts.overlayCaptures)
  const expectedOverlayCaptures = numberOf(verdict.counts.expectedOverlayCaptures)
  const expandedMatrixCaptures = numberOf(verdict.counts.expandedMatrixCaptures)
  const matrixScrollCaptures = numberOf(verdict.counts.matrixScrollCaptures)

  if (storyStep?.exitCode !== 0)
    reasons.push('Storybook interaction/a11y proof is absent.')
  if (
    !measurementStep ||
    ![0, 3].includes(measurementStep.exitCode) ||
    scenarioCount <= 0
  ) {
    reasons.push('Computed-style catalogue proof has no scenarios.')
  }
  if (!responsiveStep || responsiveStep.exitCode !== 0)
    reasons.push('Responsive capture step is absent.')
  if (verdict.checks?.currentRunArtifacts !== true)
    reasons.push('Current-run artifacts are absent.')
  if (
    scenarioCount <= 0 ||
    expectedScenarioCaptures <= 0 ||
    scenarioCaptures !== expectedScenarioCaptures
  ) {
    reasons.push('Responsive scenario captures are incomplete.')
  }
  if (overlayCaptures !== expectedOverlayCaptures) {
    reasons.push('Owned overlay captures are incomplete.')
  }
  if (expandedMatrixCaptures <= 0 && matrixScrollCaptures <= 0) {
    reasons.push('Whole-matrix coverage evidence is absent.')
  }

  return { complete: reasons.length === 0, reasons }
}

/**
 * Persist bounded evidence for an incomplete scenario run before the gate rejects it.
 */
export async function persistIncompleteEvidence(
  artifactDirectory: string,
  candidate: {
    component: string
    story_id: string
    run_id: string
    steps: unknown
    checks: unknown
    counts: unknown
    evidence: { computedStyle: string | null; responsive: string; screenshots: string }
  },
  evidenceCompleteness: { reasons: string[] },
): Promise<string> {
  const incompleteEvidencePath = resolve(artifactDirectory, 'incomplete-evidence.json')
  const record = {
    contract: 'path-component-parity.incomplete-evidence',
    schema_version: '1',
    status: 'incomplete',
    component: candidate.component,
    story_id: candidate.story_id,
    run_id: candidate.run_id,
    reasons: evidenceCompleteness.reasons,
    steps: candidate.steps,
    checks: candidate.checks,
    counts: candidate.counts,
    evidence: {
      computedStyle: candidate.evidence.computedStyle,
      responsive: candidate.evidence.responsive,
      screenshots: candidate.evidence.screenshots,
      present: {
        computedStyle:
          candidate.evidence.computedStyle !== null &&
          existsSync(candidate.evidence.computedStyle),
        responsive: existsSync(candidate.evidence.responsive),
        screenshots: existsSync(candidate.evidence.screenshots),
      },
    },
  }
  await Bun.write(incompleteEvidencePath, `${JSON.stringify(record, null, 2)}\n`)
  return incompleteEvidencePath
}

/**
 * Enforce evidence completeness without replacing the completeness error on persistence failure.
 */
export async function enforceEvidenceCompleteness(
  candidate: {
    component: string
    story_id: string
    run_id: string
    steps: unknown
    checks: unknown
    counts: unknown
    evidence: { computedStyle: string | null; responsive: string; screenshots: string }
  },
  evidenceCompleteness: { complete: boolean; reasons: string[] },
  artifactDirectory: string,
): Promise<void> {
  if (evidenceCompleteness.complete) return

  let incompleteEvidencePath: string
  try {
    incompleteEvidencePath = await persistIncompleteEvidence(
      artifactDirectory,
      candidate,
      evidenceCompleteness,
    )
  } catch {
    throw new CommandError(
      `Evidence is incomplete; tracker state was not changed. ${evidenceCompleteness.reasons.join(' ')}`,
      3,
    )
  }

  throw new CommandError(
    `Evidence is incomplete; tracker state was not changed. ${evidenceCompleteness.reasons.join(' ')} Incomplete-evidence detail: ${incompleteEvidencePath}`,
    3,
  )
}

/**
 * Resolve the Storybook interaction/a11y step through the fail-closed proof cache.
 *
 * Replays a prior exit-0 run only when every bound input is byte-identical;
 * every other path runs the real proof and records why. Browser-free: the
 * collaborators are injected.
 */
export async function resolveStorybookProofStep(options: {
  runStep: (
    id: string,
    command: string[],
    env?: Record<string, string | undefined>,
  ) => Promise<StepResult>
  command: string[]
  /** Forced child environment on every fresh run, for example the Doctor URL. */
  env: Record<string, string>
  cacheDirectory: string
  originRunId: string
  proofCache: boolean
  resolveInputs: () => Promise<StorybookProofCacheInputs>
  now?: () => number
}): Promise<StepResult> {
  const now = options.now ?? Date.now
  if (!options.proofCache) {
    const fresh = await options.runStep(
      STORYBOOK_PROOF_STEP_ID,
      options.command,
      options.env,
    )
    return {
      ...fresh,
      proof: { source: 'fresh', cache: 'disabled', reason: '--no-proof-cache' },
    }
  }

  let inputs: StorybookProofCacheInputs
  try {
    inputs = await options.resolveInputs()
  } catch (error) {
    const fresh = await options.runStep(
      STORYBOOK_PROOF_STEP_ID,
      options.command,
      options.env,
    )
    return {
      ...fresh,
      proof: {
        source: 'fresh',
        cache: 'skipped',
        reason: `inputs-unavailable: ${messageOf(error)}`,
      },
    }
  }

  const key = storybookProofCacheKey(inputs)
  const cached = await readStorybookProofCache({
    cacheDirectory: options.cacheDirectory,
    key,
    inputs,
    now: now(),
  })
  if (cached.hit) return replayStorybookProof(cached.entry)

  const fresh = await options.runStep(
    STORYBOOK_PROOF_STEP_ID,
    options.command,
    options.env,
  )
  if (fresh.exitCode !== 0) {
    return {
      ...fresh,
      proof: {
        source: 'fresh',
        cache: 'skipped',
        cache_key: key,
        reason: 'nonzero-exit',
      },
    }
  }
  const written = await writeStorybookProofCache({
    cacheDirectory: options.cacheDirectory,
    key,
    inputs,
    step: fresh,
    originRunId: options.originRunId,
    now: now(),
  })
  return {
    ...fresh,
    proof: written.written
      ? { source: 'fresh', cache: 'written', cache_key: key, reason: cached.reason }
      : {
          source: 'fresh',
          cache: 'skipped',
          cache_key: key,
          reason: `${cached.reason}; ${written.reason}`,
        },
  }
}

/**
 * Bind every correctness-bearing input of the Storybook proof for the live run.
 * The child's STORYBOOK_URL is forced to the Doctor URL, so that is what binds.
 */
async function resolveStorybookProofInputs(
  args: Arguments,
  plan: Plan,
  session: { storybookStartedAt: string },
): Promise<StorybookProofCacheInputs> {
  if (!args.storybookSession) {
    throw new Error('--storybook-session is required to bind the proof cache.')
  }
  if (!session.storybookStartedAt) {
    throw new Error(
      'Storybook Doctor session started_at is required to bind the proof cache.',
    )
  }
  return {
    component: args.component,
    storyId: args.storyId,
    storyFile: plan.storyFile,
    command: [...plan.commands.storyTest],
    storybookSession: args.storybookSession,
    storybookUrl: plan.storybookUrl,
    storybookStartedAt: session.storybookStartedAt,
    sourceClosureDigest: await sourceClosureDigest({ repoRoot }),
    runtime: { node: process.version, bun: Bun.version },
    env: {
      STORYBOOK_URL: plan.storybookUrl,
      STORYBOOK_TEST_CHUNK_SIZE: process.env.STORYBOOK_TEST_CHUNK_SIZE ?? null,
    },
  }
}

export async function runStep(
  id: string,
  command: string[],
  env?: Record<string, string | undefined>,
): Promise<StepResult> {
  const child = Bun.spawn(command, {
    cwd: repoRoot,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, ...env },
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { id, command, exitCode, stdout, stderr }
}

export async function buildVerdict(
  args: Arguments,
  plan: ReturnType<typeof createPlan>,
  steps: StepResult[],
  requireOwnerHandback: boolean,
  acceptedDifference?: AcceptedDifference,
) {
  const measurement = await readJsonIfAvailable(
    plan.measurementEvidence,
    steps.find((step) => step.id === 'computed-style-catalogue'),
  )
  const responsive = await readJsonIfAvailable(
    plan.responsiveReport,
    steps.find((step) => step.id === 'responsive-scenario-capture'),
  )
  const computed = evaluateComputedStyle(measurement, acceptedDifference)
  const { scenarioCount } = computed
  const responsiveCoverage = summarizeResponsiveCoverage(responsive, scenarioCount)
  const overlay = evaluateOverlayParity(responsiveCoverage, acceptedDifference)
  const exemptionDiagnostics = [...computed.diagnostics, ...overlay.diagnostics]
  const ownerRecord = steps.find((step) => step.id === 'component-tracker-verdict-record')
  const ownerResult = parseStepJson(ownerRecord)
  const checks = {
    ...artifactVerdictChecks(
      args,
      steps,
      measurement,
      responsive,
      computed,
      responsiveCoverage,
      overlay,
    ),
    ...(acceptedDifference ? { acceptedDifferenceDeclared: true } : {}),
    ownerCheckpointRecorded: requireOwnerHandback
      ? ownerCheckpointMatches(ownerRecord, ownerResult, acceptedDifference)
      : false,
  }
  const checksForEvaluation = Object.entries(checks)
    .filter(([name]) => requireOwnerHandback || name !== 'ownerCheckpointRecorded')
    .map(([, check]) => check)
  const passed = checksForEvaluation.every(Boolean)
  const failedGateCount = checksForEvaluation.filter((check) => !check).length
  const failedSummary = exemptionDiagnostics.length
    ? `${exemptionDiagnostics.join(' ')} ${failedGateCount} parity gate(s) failed`
    : `${failedGateCount} parity gate(s) failed`
  const status = verdictStatus(passed, requireOwnerHandback, acceptedDifference)

  return {
    contract: 'path-component-parity.scenario-verdict',
    schema_version: '1',
    status,
    component: args.component,
    story_id: args.storyId,
    run_id: args.runId,
    summary: verdictSummary(
      passed,
      requireOwnerHandback,
      acceptedDifference,
      scenarioCount,
      failedSummary,
    ),
    checks,
    recorded: requireOwnerHandback,
    counts: verdictCounts(computed, responsiveCoverage, overlay),
    evidence: {
      computedStyle: plan.measurementEvidence,
      responsive: plan.responsiveReport,
      screenshots: resolve(plan.artifactDirectory, 'screenshots'),
    },
    owner_handback: requireOwnerHandback
      ? {
          verdict_record: ownerResult,
        }
      : null,
    accepted_difference: acceptedDifference
      ? {
          scope: acceptedDifference.scope,
          owner: acceptedDifference.owner,
          reason: acceptedDifference.reason,
          release_boundary: acceptedDifference.release_boundary,
          follow_up: acceptedDifference.follow_up,
          exemptions: acceptedDifference.exemptions,
          skipped_evidence: acceptedDifference.skipped_evidence,
        }
      : null,
    steps: steps.map(projectVerdictStep),
    next_safe_action: passed
      ? String(
          ownerResult.next_safe_action ??
            "Stop and ask Nathan whether he's happy with the visual parity.",
        )
      : 'Inspect failed checks and their evidence, repair the owned seam, then rerun the same command.',
  }
}

type ComputedStyleExemption = Extract<
  AcceptedDifferenceExemption,
  { kind: 'computed-style' }
>
type OverlayExemption = Extract<AcceptedDifferenceExemption, { kind: 'overlay' }>

function exemptionCountDiagnostics(
  exemption: { id: string; expectedDeltaCount: number },
  count: number,
  evidence: string,
  countedEvidence = evidence,
): string[] {
  const diagnostics: string[] = []
  if (count === 0) {
    diagnostics.push(`STALE EXEMPTION: ${exemption.id} matched zero ${evidence}.`)
  }
  if (count !== exemption.expectedDeltaCount) {
    diagnostics.push(
      `COUNT DRIFT: ${exemption.id} matched ${count} ${countedEvidence}; expected ${exemption.expectedDeltaCount}.`,
    )
  }
  return diagnostics
}

function exemptionOffsetDiagnostics(
  exemption: { id: string; constantOffsetPx?: number },
  offsets: Array<number | undefined>,
  invalidLabel: string,
): string[] {
  const expectedOffset = exemption.constantOffsetPx
  if (
    expectedOffset === undefined ||
    !offsets.some(
      (offset) => offset === undefined || Math.abs(offset - expectedOffset) > 0.01,
    )
  )
    return []
  const observed = offsets
    .map((offset) => (offset === undefined ? invalidLabel : String(offset)))
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(', ')
  return [
    `OFFSET DRIFT: ${exemption.id} declares ${expectedOffset} but measured ${observed}.`,
  ]
}

function computedStyleOffset(delta: Record<string, unknown>): number | undefined {
  const reference = pixelValueOf(delta.reference)
  const target = pixelValueOf(delta.target)
  return reference === undefined || target === undefined ? undefined : target - reference
}

function computedStyleExemptionDiagnostics(
  exemption: ComputedStyleExemption,
  mismatchDeltas: Record<string, unknown>[],
) {
  const matched = mismatchDeltas.filter((delta) =>
    matchesComputedStyleExemption(delta, exemption),
  )
  return [
    ...exemptionCountDiagnostics(
      exemption,
      matched.length,
      'computed-style deltas',
      'deltas',
    ),
    ...exemptionOffsetDiagnostics(
      exemption,
      matched.map(computedStyleOffset),
      'non-pixel',
    ),
  ]
}

function evaluateComputedStyle(
  measurement: Record<string, unknown>,
  acceptedDifference?: AcceptedDifference,
) {
  const scenarioCount = numberOf(objectOf(measurement.summary).scenarios)
  const mismatchCount = numberOf(objectOf(measurement.summary).mismatches)
  const deltas = (Array.isArray(measurement.deltas) ? measurement.deltas : []).map(
    objectOf,
  )
  const mismatchDeltas = deltas.filter((delta) => delta.match === false)
  // Raw height remains diagnostic; explicit height inputs such as min-height stay strict.
  const contractualMismatchDeltas = mismatchDeltas.filter(
    (delta) => delta.property !== 'height',
  )
  const exemptions = (acceptedDifference?.exemptions ?? []).filter(
    (exemption): exemption is ComputedStyleExemption =>
      exemption.kind === 'computed-style',
  )
  const residual = contractualMismatchDeltas.filter(
    (delta) =>
      !exemptions.some((exemption) => matchesComputedStyleExemption(delta, exemption)),
  )
  const diagnostics: string[] = []
  if (mismatchDeltas.length !== mismatchCount) {
    diagnostics.push(
      `EVIDENCE DRIFT: summary reports ${mismatchCount} mismatches but the deltas array carries ${mismatchDeltas.length}.`,
    )
  }
  for (const exemption of exemptions) {
    diagnostics.push(...computedStyleExemptionDiagnostics(exemption, mismatchDeltas))
  }
  if (acceptedDifference && residual.length > 0) {
    diagnostics.push(
      `RESIDUAL: ${residual.length} computed-style mismatches remain outside declared exemptions.`,
    )
  }
  return {
    scenarioCount,
    mismatchCount,
    residualMismatchCount: residual.length,
    diagnostics,
    fault: diagnostics.length > 0,
  }
}

function overlayOffset(delta: OverlayParityDelta): number | undefined {
  return typeof delta.reference !== 'number' || typeof delta.target !== 'number'
    ? undefined
    : delta.target - delta.reference
}

function overlayExemptionDiagnostics(
  exemption: OverlayExemption,
  deltas: OverlayParityDelta[],
) {
  const matched = deltas.filter((delta) =>
    matchesOverlayParityExemption(delta, exemption),
  )
  return [
    ...exemptionCountDiagnostics(exemption, matched.length, 'overlay parity deltas'),
    ...exemptionOffsetDiagnostics(exemption, matched.map(overlayOffset), 'non-numeric'),
  ]
}

function evaluateOverlayParity(
  coverage: ResponsiveCoverageSummary,
  acceptedDifference?: AcceptedDifference,
) {
  const exemptions = (acceptedDifference?.exemptions ?? []).filter(
    (exemption): exemption is OverlayExemption => exemption.kind === 'overlay',
  )
  const residual = coverage.overlayParityDeltas.filter(
    (delta) =>
      !exemptions.some((exemption) => matchesOverlayParityExemption(delta, exemption)),
  )
  const diagnostics = exemptions.flatMap((exemption) =>
    overlayExemptionDiagnostics(exemption, coverage.overlayParityDeltas),
  )
  if (acceptedDifference && residual.length > 0) {
    diagnostics.push(
      `RESIDUAL: ${residual.length} overlay parity deltas remain outside declared exemptions.`,
    )
  }
  return {
    residualDeltaCount: residual.length,
    diagnostics,
    passed: residual.length === 0 && diagnostics.length === 0,
  }
}

function artifactVerdictChecks(
  args: Arguments,
  steps: StepResult[],
  measurement: Record<string, unknown>,
  responsive: Record<string, unknown>,
  computed: ReturnType<typeof evaluateComputedStyle>,
  responsiveCoverage: ResponsiveCoverageSummary,
  overlay: ReturnType<typeof evaluateOverlayParity>,
) {
  const measurementStep = steps.find((step) => step.id === 'computed-style-catalogue')
  const responsiveStep = steps.find((step) => step.id === 'responsive-scenario-capture')
  const storyTest = steps.find((step) => step.id === 'storybook-interaction-a11y')
  // Capture echoes the run id; measurement binds on component and contract.
  return {
    storyInteractionAndA11y: storyTest?.exitCode === 0,
    computedStyleMeasurement: computedStyleMeasurementPassed(measurementStep, computed),
    responsiveCapture:
      responsiveStep?.exitCode === 0 &&
      responsiveCoverage.viewportCount > 0 &&
      validResponsiveReport(responsive, args.runId),
    completeScenarioCapture: responsiveCoverage.completeScenarioCapture,
    completeOverlayCapture: responsiveCoverage.completeOverlayCapture,
    overlayParity: overlay.passed,
    completeMatrixScrollCoverage: responsiveCoverage.completeMatrixScrollCoverage,
    noHorizontalOverflow: responsiveCoverage.horizontalOverflowCount === 0,
    allScenarioTargetsVisible: responsiveCoverage.invisibleTargetCount === 0,
    currentRunArtifacts:
      measurement.component === args.component &&
      measurement.contract === 'path-component-parity.computed-style-diff' &&
      responsive.runId === args.runId &&
      validResponsiveReport(responsive, args.runId),
  }
}

function computedStyleMeasurementPassed(
  step: StepResult | undefined,
  computed: ReturnType<typeof evaluateComputedStyle>,
) {
  return (
    [0, 3].includes(step?.exitCode ?? -1) &&
    computed.scenarioCount > 0 &&
    !computed.fault &&
    computed.residualMismatchCount === 0
  )
}

function ownerCheckpointMatches(
  ownerRecord: StepResult | undefined,
  ownerResult: Record<string, unknown>,
  acceptedDifference?: AcceptedDifference,
) {
  const recordedCheckpoint = objectOf(objectOf(ownerResult.data).record)
  return (
    ownerRecord?.exitCode === 0 &&
    ownerResult.ok === true &&
    ownerResult.action === 'component-parity-record' &&
    recordedCheckpoint.verdict === 'awaiting_visual_approval' &&
    recordedCheckpoint.candidateVerdict ===
      (acceptedDifference ? 'accepted-difference' : 'passed')
  )
}

function verdictStatus(
  passed: boolean,
  requireOwnerHandback: boolean,
  acceptedDifference?: AcceptedDifference,
) {
  if (!passed) return 'failed'
  if (requireOwnerHandback) return 'awaiting_visual_approval'
  return acceptedDifference ? 'accepted-difference' : 'passed'
}

function verdictSummary(
  passed: boolean,
  requireOwnerHandback: boolean,
  acceptedDifference: AcceptedDifference | undefined,
  scenarioCount: number,
  failedSummary: string,
) {
  if (!passed) return failedSummary
  if (requireOwnerHandback) {
    return acceptedDifference
      ? `${scenarioCount} scenarios passed applicable gates; stopped for Nathan's accepted-difference review`
      : `${scenarioCount} scenarios passed automated gates; stopped for Nathan's visual parity review`
  }
  return acceptedDifference
    ? `${scenarioCount} scenarios passed applicable gates with one governed accepted difference`
    : `${scenarioCount} scenarios passed interaction, accessibility, style, and responsive screenshot gates`
}

function verdictCounts(
  computed: ReturnType<typeof evaluateComputedStyle>,
  responsiveCoverage: ResponsiveCoverageSummary,
  overlay: ReturnType<typeof evaluateOverlayParity>,
) {
  const { scenarioCount, mismatchCount, residualMismatchCount } = computed
  return {
    scenarios: scenarioCount,
    computedStyleMismatches: mismatchCount,
    computedStyleMismatchCount: mismatchCount,
    computedStyleResidualMismatchCount: residualMismatchCount,
    scenarioCaptures: responsiveCoverage.scenarioCaptureCount,
    expectedScenarioCaptures: responsiveCoverage.expectedScenarioCaptures,
    overlayCaptures: responsiveCoverage.overlayCaptureCount,
    expectedOverlayCaptures: responsiveCoverage.expectedOverlayCaptures,
    invalidOverlayCaptures: responsiveCoverage.invalidOverlayCaptureCount,
    overlayParityMismatches: responsiveCoverage.overlayParityMismatchCount,
    overlayParityDeltas: responsiveCoverage.overlayParityDeltas.length,
    overlayParityResidualDeltas: overlay.residualDeltaCount,
    expandedMatrixCaptures: responsiveCoverage.expandedMatrixCaptureCount,
    invalidExpandedMatrixCaptures: responsiveCoverage.invalidExpandedMatrixCaptureCount,
    matrixScrollCaptures: responsiveCoverage.matrixScrollCaptureCount,
    incompleteMatrixScrolls: responsiveCoverage.incompleteMatrixScrollCount,
    horizontalOverflow: responsiveCoverage.horizontalOverflowCount,
    invisibleTargets: responsiveCoverage.invisibleTargetCount,
  }
}

function projectVerdictStep(step: StepResult) {
  const error = step.stderr.trim().slice(-2_000) || step.stdout.trim().slice(-2_000)
  return {
    id: step.id,
    exitCode: step.exitCode,
    ...(step.exitCode === 0 || !error ? {} : { error }),
    ...(step.proof ? { proof: step.proof } : {}),
  }
}

function matchesComputedStyleExemption(
  delta: Record<string, unknown>,
  exemption: Extract<AcceptedDifferenceExemption, { kind: 'computed-style' }>,
) {
  const state = typeof delta.state === 'string' ? delta.state : ''
  const separatorIndex = state.indexOf('::')
  if (separatorIndex < 0) return false
  const scenarioId = state.slice(0, separatorIndex)
  const layer = state.slice(separatorIndex + 2)
  return (
    layer === exemption.layer &&
    delta.property === exemption.property &&
    (exemption.scenarios === '*' || exemption.scenarios.includes(scenarioId))
  )
}

function matchesOverlayParityExemption(
  delta: OverlayParityDelta,
  exemption: Extract<AcceptedDifferenceExemption, { kind: 'overlay' }>,
) {
  return (
    delta.facet === exemption.facet &&
    (exemption.scenarios === '*' || exemption.scenarios.includes(delta.scenarioId))
  )
}

function isOverlayParityFacet(value: unknown): value is OverlayParityFacet {
  return (
    typeof value === 'string' &&
    OVERLAY_PARITY_FACETS.includes(value as OverlayParityFacet)
  )
}

function pixelValueOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?px$/.test(value)) return undefined
  const number = Number(value.slice(0, -2))
  return Number.isFinite(number) ? number : undefined
}

export function validResponsiveReport(
  responsive: Record<string, unknown>,
  runId: string,
): boolean {
  const viewports = Array.isArray(responsive.viewports) ? responsive.viewports : []
  const scenarioCaptures = Array.isArray(responsive.scenarioCaptures)
    ? responsive.scenarioCaptures
    : []
  const captures = Array.isArray(responsive.captures) ? responsive.captures : []
  return (
    responsive.status === 'executed' &&
    responsive.runId === runId &&
    viewports.length > 0 &&
    scenarioCaptures.length > 0 &&
    captures.length > 0
  )
}

type AcceptedDifferenceFailure = { ok: false; field: string; message: string }

type ExemptionValidation<Value> = { ok: true; value: Value } | AcceptedDifferenceFailure

/** Validate the stable declaration used by accepted-difference parity runs. */
export function validateAcceptedDifference(
  value: unknown,
):
  | { ok: true; difference: AcceptedDifference }
  | { ok: false; field: string; message: string } {
  const record = objectOf(value)
  const headerFailure = validateAcceptedDifferenceHeader(record)
  if (headerFailure) return headerFailure
  if (!Array.isArray(record.exemptions) || record.exemptions.length === 0) {
    return {
      ok: false,
      field: 'exemptions',
      message: 'exemptions must be a non-empty array of objects.',
    }
  }
  const exemptionIds = new Set<string>()
  const exemptions: AcceptedDifferenceExemption[] = []
  for (const [index, entry] of record.exemptions.entries()) {
    const result = validateDifferenceExemption(entry, index, exemptionIds)
    if (!result.ok) return result
    exemptions.push(result.value)
  }
  if (!isNonEmptyStringArray(record.skipped_evidence)) {
    return {
      ok: false,
      field: 'skipped_evidence',
      message: 'skipped_evidence must name at least one omitted proof.',
    }
  }
  const skippedEvidenceIds = new Set(record.skipped_evidence)
  if (
    skippedEvidenceIds.size !== exemptionIds.size ||
    [...exemptionIds].some((id) => !skippedEvidenceIds.has(id))
  ) {
    return {
      ok: false,
      field: 'skipped_evidence',
      message: 'skipped_evidence must name exactly the declared exemption ids.',
    }
  }
  return {
    ok: true,
    difference: {
      contract: 'path-component-parity.accepted-difference',
      schema_version: '2',
      component: String(record.component),
      scope: String(record.scope),
      owner: String(record.owner),
      reason: String(record.reason),
      release_boundary: String(record.release_boundary),
      follow_up: String(record.follow_up),
      exemptions,
      skipped_evidence: Array.from(new Set(record.skipped_evidence)),
    },
  }
}

function validateAcceptedDifferenceHeader(
  record: Record<string, unknown>,
): AcceptedDifferenceFailure | undefined {
  if (record.contract !== 'path-component-parity.accepted-difference') {
    return { ok: false, field: 'contract', message: 'Unexpected contract.' }
  }
  if (record.schema_version === '1') {
    return {
      ok: false,
      field: 'schema_version',
      message:
        'schema_version 1 records used the whole-step skip and are no longer accepted; migrate to schema_version 2 with structured exemptions.',
    }
  }
  if (record.schema_version !== '2') {
    return { ok: false, field: 'schema_version', message: 'Unsupported schema.' }
  }
  for (const field of [
    'component',
    'scope',
    'owner',
    'reason',
    'release_boundary',
    'follow_up',
  ] as const) {
    if (typeof record[field] !== 'string' || !record[field].trim()) {
      return { ok: false, field, message: `${field} must be a non-empty string.` }
    }
  }
}

function validateDifferenceExemption(
  entry: unknown,
  index: number,
  exemptionIds: Set<string>,
): ExemptionValidation<AcceptedDifferenceExemption> {
  const exemption = objectOf(entry)
  if (exemption !== entry) {
    return {
      ok: false,
      field: `exemptions[${index}]`,
      message: 'Each exemption must be an object.',
    }
  }
  if (typeof exemption.id !== 'string' || !exemption.id.trim()) {
    return {
      ok: false,
      field: `exemptions[${index}].id`,
      message: 'Exemption id must be a non-empty string.',
    }
  }
  if (exemptionIds.has(exemption.id)) {
    return {
      ok: false,
      field: `exemptions[${index}].id`,
      message: 'Exemption ids must be unique.',
    }
  }
  exemptionIds.add(exemption.id)
  switch (exemption.kind) {
    case 'accessibility':
      return { ok: true, value: { id: exemption.id, kind: 'accessibility' } }
    case 'overlay':
      return validateOverlayExemption(exemption, exemption.id, index)
    case 'computed-style':
      return validateComputedStyleExemption(exemption, exemption.id, index)
    default:
      return {
        ok: false,
        field: `exemptions[${index}].kind`,
        message: 'Exemption kind must be computed-style, overlay, or accessibility.',
      }
  }
}

function validateOverlayExemption(
  exemption: Record<string, unknown>,
  id: string,
  index: number,
): ExemptionValidation<Extract<AcceptedDifferenceExemption, { kind: 'overlay' }>> {
  if (!isOverlayParityFacet(exemption.facet)) {
    return {
      ok: false,
      field: `exemptions[${index}].facet`,
      message: `Overlay exemption facet must be one of: ${OVERLAY_PARITY_FACETS.join(', ')}.`,
    }
  }
  const scope = validateMeasuredExemptionScope(exemption, index, 'Overlay')
  if (!scope.ok) return scope
  if (
    scope.value.constantOffsetPx !== undefined &&
    !NUMERIC_OVERLAY_PARITY_FACETS.has(exemption.facet)
  ) {
    return {
      ok: false,
      field: `exemptions[${index}].constantOffsetPx`,
      message: 'Overlay exemption constantOffsetPx is only valid for numeric facets.',
    }
  }
  return {
    ok: true,
    value: { id, kind: 'overlay', facet: exemption.facet, ...scope.value },
  }
}

function validateComputedStyleExemption(
  exemption: Record<string, unknown>,
  id: string,
  index: number,
): ExemptionValidation<Extract<AcceptedDifferenceExemption, { kind: 'computed-style' }>> {
  if (typeof exemption.layer !== 'string' || !exemption.layer.trim()) {
    return {
      ok: false,
      field: `exemptions[${index}].layer`,
      message: 'Computed-style exemption layer must be a non-empty string.',
    }
  }
  if (typeof exemption.property !== 'string' || !exemption.property.trim()) {
    return {
      ok: false,
      field: `exemptions[${index}].property`,
      message: 'Computed-style exemption property must be a non-empty string.',
    }
  }
  const scope = validateMeasuredExemptionScope(exemption, index, 'Computed-style')
  if (!scope.ok) return scope
  return {
    ok: true,
    value: {
      id,
      kind: 'computed-style',
      layer: exemption.layer,
      property: exemption.property,
      ...scope.value,
    },
  }
}

/** Shared measured scope, in persisted declaration key order. */
function validateMeasuredExemptionScope(
  exemption: Record<string, unknown>,
  index: number,
  label: 'Computed-style' | 'Overlay',
): ExemptionValidation<
  Pick<
    Extract<AcceptedDifferenceExemption, { kind: 'computed-style' }>,
    'scenarios' | 'constantOffsetPx' | 'expectedDeltaCount'
  >
> {
  const { scenarios, expectedDeltaCount, constantOffsetPx } = exemption
  if (!(scenarios === '*' || isNonEmptyStringArray(scenarios))) {
    return {
      ok: false,
      field: `exemptions[${index}].scenarios`,
      message: `${label} exemption scenarios must be * or a non-empty string array.`,
    }
  }
  if (!Number.isSafeInteger(expectedDeltaCount) || Number(expectedDeltaCount) <= 0) {
    return {
      ok: false,
      field: `exemptions[${index}].expectedDeltaCount`,
      message: `${label} exemption expectedDeltaCount must be a positive integer.`,
    }
  }
  if (constantOffsetPx !== undefined && !Number.isFinite(constantOffsetPx)) {
    return {
      ok: false,
      field: `exemptions[${index}].constantOffsetPx`,
      message: `${label} exemption constantOffsetPx must be a finite number.`,
    }
  }
  return {
    ok: true,
    value: {
      scenarios: scenarios === '*' ? '*' : [...scenarios],
      ...(constantOffsetPx === undefined
        ? {}
        : { constantOffsetPx: Number(constantOffsetPx) }),
      expectedDeltaCount: Number(expectedDeltaCount),
    },
  }
}

function isNonEmptyStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => typeof entry === 'string' && entry.trim().length > 0)
  )
}

async function loadAcceptedDifference(path: string, component: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(resolve(repoRoot, path), 'utf8'))
  } catch (error) {
    throw new CommandError(
      `Cannot read accepted difference ${path}: ${messageOf(error)}`,
      2,
    )
  }
  const validated = validateAcceptedDifference(parsed)
  if (!validated.ok) {
    throw new CommandError(
      `Accepted difference ${validated.field}: ${validated.message}`,
      2,
    )
  }
  if (validated.difference.component !== component) {
    throw new CommandError(
      `Accepted difference component ${validated.difference.component} does not match ${component}.`,
      2,
    )
  }
  return validated.difference
}

type ResponsiveCoverageSummary = {
  viewportCount: number
  scenarioCaptureCount: number
  expectedScenarioCaptures: number
  completeScenarioCapture: boolean
  overlayCaptureCount: number
  expectedOverlayCaptures: number
  invalidOverlayCaptureCount: number
  overlayParityMismatchCount: number
  overlayParityDeltas: OverlayParityDelta[]
  completeOverlayCapture: boolean
  expandedMatrixCaptureCount: number
  invalidExpandedMatrixCaptureCount: number
  matrixScrollCaptureCount: number
  incompleteMatrixScrollCount: number
  completeMatrixScrollCoverage: boolean
  horizontalOverflowCount: number
  invisibleTargetCount: number
}

/**
 * Summarize whether responsive evidence covers every specimen and matrix scroll edge.
 *
 * @param responsive - Parsed responsive capture report.
 * @param scenarioCount - Comparable scenario count from computed-style evidence.
 * @returns Deterministic coverage facts consumed by the final parity verdict.
 * @internal
 */
export function summarizeResponsiveCoverage(
  responsive: Record<string, unknown>,
  scenarioCount: number,
): ResponsiveCoverageSummary {
  const scenarioCaptures = Array.isArray(responsive.scenarioCaptures)
    ? responsive.scenarioCaptures
    : []
  const viewports = Array.isArray(responsive.viewports) ? responsive.viewports : []
  const viewportNames = viewports
    .map((viewport) => objectOf(viewport).name)
    .filter((name): name is string => typeof name === 'string')
  const expectedScenarioCaptures = scenarioCount * 2 * viewports.length
  const fullCaptures = Array.isArray(responsive.captures) ? responsive.captures : []
  const overlayCaptures = Array.isArray(responsive.overlayCaptures)
    ? responsive.overlayCaptures
    : []
  const expectedOverlayCaptures = fullCaptures.reduce(
    (count, capture) =>
      count + numberOf(objectOf(objectOf(capture).assertions).overlayCatalogueCount),
    0,
  )
  const invalidOverlayCaptureCount = overlayCaptures.filter((capture) => {
    const assertions = objectOf(objectOf(capture).assertions)
    const reviewItem = assertions.reviewItem
    const expectedOverlayRole =
      typeof assertions.expectedOverlayRole === 'string'
        ? assertions.expectedOverlayRole
        : 'menu'
    return (
      assertions.overlayVisible !== true ||
      assertions.overlayFullyVisible !== true ||
      assertions.triggerExpanded !== true ||
      assertions.overlayRole !== expectedOverlayRole ||
      (reviewItem !== null &&
        reviewItem !== undefined &&
        objectOf(reviewItem).stateSatisfied !== true)
    )
  }).length
  const overlayParityDeltas = collectOverlayParityDeltas(overlayCaptures)
  const overlayParityMismatchCount = new Set(
    overlayParityDeltas.map((delta) => `${delta.viewport}:${delta.scenarioId}`),
  ).size
  const expandedMatrixCaptures = Array.isArray(responsive.expandedMatrixCaptures)
    ? responsive.expandedMatrixCaptures
    : []
  const invalidExpandedMatrixCaptureCount = expandedMatrixCaptures.filter((capture) => {
    const record = objectOf(capture)
    const regions = Array.isArray(record.regions) ? record.regions : []
    return (
      record.mode !== 'expanded' ||
      typeof record.screenshot !== 'string' ||
      record.screenshot.trim().length === 0 ||
      record.allRegionsFit !== true ||
      (regions.length === 0 && record.noRegions !== true) ||
      regions.some((region) => {
        const geometry = objectOf(region)
        const clientWidth = geometry.clientWidth
        const scrollWidth = geometry.scrollWidth
        return (
          typeof clientWidth !== 'number' ||
          !Number.isFinite(clientWidth) ||
          typeof scrollWidth !== 'number' ||
          !Number.isFinite(scrollWidth) ||
          Math.abs(scrollWidth - clientWidth) > 0.5
        )
      })
    )
  }).length
  const completeExpandedMatrixCoverage =
    expandedMatrixCaptures.length > 0 && invalidExpandedMatrixCaptureCount === 0
  const matrixScrollCaptures = Array.isArray(responsive.matrixScrollCaptures)
    ? responsive.matrixScrollCaptures
    : []
  const coveredViewportNames = new Set(
    matrixScrollCaptures
      .map((capture) => objectOf(capture).viewport)
      .filter((name): name is string => typeof name === 'string'),
  )
  const incompleteMatrixScrollCount = matrixScrollCaptures.filter((capture) => {
    const record = objectOf(capture)
    const positions = Array.isArray(record.positions) ? record.positions : []
    const screenshots = Array.isArray(record.screenshots) ? record.screenshots : []
    return (
      record.reachedStart !== true ||
      record.reachedEnd !== true ||
      positions.length === 0 ||
      screenshots.length !== positions.length
    )
  }).length
  const horizontalOverflowCount = fullCaptures.filter(
    (capture) => objectOf(objectOf(capture).assertions).horizontalOverflow === true,
  ).length
  const invisibleTargetCount = scenarioCaptures.filter(
    (capture) => objectOf(objectOf(capture).assertions).targetVisible !== true,
  ).length

  return {
    viewportCount: viewports.length,
    scenarioCaptureCount: scenarioCaptures.length,
    expectedScenarioCaptures,
    completeScenarioCapture:
      expectedScenarioCaptures > 0 &&
      scenarioCaptures.length === expectedScenarioCaptures,
    overlayCaptureCount: overlayCaptures.length,
    expectedOverlayCaptures,
    invalidOverlayCaptureCount,
    overlayParityMismatchCount,
    overlayParityDeltas,
    completeOverlayCapture:
      expectedOverlayCaptures === 0 ||
      (overlayCaptures.length === expectedOverlayCaptures &&
        invalidOverlayCaptureCount === 0),
    expandedMatrixCaptureCount: expandedMatrixCaptures.length,
    invalidExpandedMatrixCaptureCount,
    matrixScrollCaptureCount: matrixScrollCaptures.length,
    incompleteMatrixScrollCount,
    completeMatrixScrollCoverage:
      completeExpandedMatrixCoverage ||
      (matrixScrollCaptures.length > 0 &&
        incompleteMatrixScrollCount === 0 &&
        viewportNames.every((name) => coveredViewportNames.has(name))),
    horizontalOverflowCount,
    invisibleTargetCount,
  }
}

type OverlayCaptureGroup = {
  scenarioId: string
  viewport: string
  captures: Map<string, Record<string, unknown>>
}

type RecordOverlayDelta = (
  facet: OverlayParityFacet,
  reference: unknown,
  target: unknown,
) => void

/**
 * Collect verdict-gating overlay deltas. The narrower overlay matcher in
 * select-screenshot-review.ts intentionally remains decoupled because it only
 * selects screenshots; this collector gates parity verdicts.
 */
function collectOverlayParityDeltas(captures: unknown[]): OverlayParityDelta[] {
  const deltas: OverlayParityDelta[] = []
  for (const group of groupOverlayCaptures(captures)) {
    const portal = group.captures.get('portal-ui')
    const path = group.captures.get('path-mrds')
    if (!portal || !path) continue
    const addDelta: RecordOverlayDelta = (facet, reference, target) => {
      deltas.push({
        scenarioId: group.scenarioId,
        viewport: group.viewport,
        facet,
        reference: overlayParityValueOf(reference),
        target: overlayParityValueOf(target),
      })
    }
    collectOverlayGeometryDeltas(portal, path, addDelta)
    collectOverlayReviewDeltas(portal, path, addDelta)
  }
  return deltas
}

function groupOverlayCaptures(captures: unknown[]): Iterable<OverlayCaptureGroup> {
  const groups = new Map<string, OverlayCaptureGroup>()
  for (const capture of captures) {
    const record = objectOf(capture)
    const scenarioId = String(record.scenarioId ?? '')
    const viewport = String(record.viewport ?? '')
    const implementation = String(record.implementation ?? '')
    const key = `${viewport}:${scenarioId}`
    const group = groups.get(key)
    if (group) {
      group.captures.set(implementation, objectOf(record.assertions))
    } else {
      groups.set(key, {
        scenarioId,
        viewport,
        captures: new Map([[implementation, objectOf(record.assertions)]]),
      })
    }
  }
  return groups.values()
}

function collectOverlayGeometryDeltas(
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
  addDelta: RecordOverlayDelta,
): void {
  const tolerance = 0.5
  if (!withinTolerance(portal.overlayWidth, path.overlayWidth, tolerance)) {
    addDelta('overlayWidth', portal.overlayWidth, path.overlayWidth)
  }
  if (!withinTolerance(portal.overlayHeight, path.overlayHeight, tolerance)) {
    addDelta('overlayHeight', portal.overlayHeight, path.overlayHeight)
  }

  const portalAnchor = anchorGeometryOf(portal)
  const pathAnchor = anchorGeometryOf(path)
  if (portalAnchor.side !== pathAnchor.side) {
    addDelta('anchorSide', portalAnchor.side, pathAnchor.side)
  }
  if (!withinTolerance(portalAnchor.gap, pathAnchor.gap, tolerance)) {
    addDelta('anchorGap', portalAnchor.gap, pathAnchor.gap)
  }

  const portalTrigger = objectOf(portal.triggerRect)
  const pathTrigger = objectOf(path.triggerRect)
  const triggersShareHorizontalPosition = withinTolerance(
    portalTrigger.x,
    pathTrigger.x,
    tolerance,
  )
  if (
    triggersShareHorizontalPosition &&
    !withinTolerance(portalAnchor.offsetX, pathAnchor.offsetX, tolerance)
  ) {
    addDelta('anchorOffsetX', portalAnchor.offsetX, pathAnchor.offsetX)
  }
}

function collectOverlayReviewDeltas(
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
  addDelta: RecordOverlayDelta,
): void {
  const portalReviewIsPresent =
    portal.reviewItem !== null && portal.reviewItem !== undefined
  const pathReviewIsPresent = path.reviewItem !== null && path.reviewItem !== undefined
  if (portalReviewIsPresent !== pathReviewIsPresent) {
    addDelta(
      'reviewItem.presence',
      portalReviewIsPresent ? 'present' : null,
      pathReviewIsPresent ? 'present' : null,
    )
  } else if (portalReviewIsPresent && pathReviewIsPresent) {
    collectReviewItemDeltas(
      objectOf(portal.reviewItem),
      objectOf(path.reviewItem),
      addDelta,
    )
  }
}

function collectReviewItemDeltas(
  portal: Record<string, unknown>,
  path: Record<string, unknown>,
  addDelta: RecordOverlayDelta,
): void {
  if (portal.state !== path.state) {
    addDelta('reviewItem.state', portal.state, path.state)
  }
  if (portal.backgroundColor !== path.backgroundColor) {
    addDelta('reviewItem.backgroundColor', portal.backgroundColor, path.backgroundColor)
  }
  if (portal.color !== path.color) {
    addDelta('reviewItem.color', portal.color, path.color)
  }
  if (portal.cursor !== path.cursor) {
    addDelta('reviewItem.cursor', portal.cursor, path.cursor)
  }
  if (!withinTolerance(portal.width, path.width, 0.5)) {
    addDelta('reviewItem.width', portal.width, path.width)
  }
  if (!withinTolerance(portal.height, path.height, 0.5)) {
    addDelta('reviewItem.height', portal.height, path.height)
  }
}

function overlayParityValueOf(value: unknown): string | number | null {
  return typeof value === 'string' || typeof value === 'number' ? value : null
}

/**
 * Describe where an overlay sits relative to the trigger it is anchored to.
 *
 * Side is the edge the overlay actually clears, not a non-overlap test: a
 * sub-pixel overlap must not label a below-placed overlay "above", because the
 * gap would then measure the opposite edge pair and report a large negative
 * distance for an overlay sitting a pixel high.
 */
function anchorGeometryOf(assertions: Record<string, unknown>) {
  const overlay = objectOf(assertions.overlayRect)
  const trigger = objectOf(assertions.triggerRect)
  const belowGap = numberOf(overlay.y) - numberOf(trigger.bottom)
  const aboveGap = numberOf(trigger.y) - numberOf(overlay.bottom)
  const side = belowGap >= aboveGap ? 'below' : 'above'
  return {
    side,
    gap: side === 'below' ? belowGap : aboveGap,
    offsetX: numberOf(overlay.x) - numberOf(trigger.x),
  }
}

function withinTolerance(left: unknown, right: unknown, tolerance: number) {
  return Math.abs(numberOf(left) - numberOf(right)) <= tolerance
}

function parseStepJson(step?: StepResult): Record<string, unknown> {
  if (!step || !step.stdout.trim()) return {}
  try {
    return JSON.parse(step.stdout) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function readJsonIfAvailable(
  path: string,
  step?: StepResult,
): Promise<Record<string, unknown>> {
  if (!step) return {}
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function helpText(): string {
  return `Usage: bun skills/path-component-parity/scripts/run-scenario-parity.ts [options]

Plan or execute one complete Path docs parity proof.

Required:
  --component <name>       Runtime component name, for example Select
  --story-id <id>          Path docs Storybook story id
  --story-file <path>      Portal UI package-relative Path docs story file
  --run-id <id>            Stable local evidence run id

Execution:
  --browser-session <id>   agent-browser session whose launched browser identity is
                           verified before measurement; required with --execute
  --storybook-session <id> Exact live Storybook Doctor tmux session; required with --execute
  --accepted-difference <path>
                            Governed declaration; scopes named computed-style layer/property or accessibility exemptions
  --execute                Run Storybook tests, measurement, screenshots, and verdict
  --evidence-only          With --execute, write evidence and the verdict file but do
                            not record the result to the component tracker
  --no-proof-cache         With --execute, always rerun the Storybook interaction/a11y
                            proof instead of replaying an identical cached pass
  --json                   Emit machine-readable plan or verdict
  --compact                With --json, emit a bounded projection: identity, status,
                            counts, failed checks and steps, evidence paths, next action
  -h, --help               Show help

Browser custody:
  Measurement runs only in a browser agent-browser launched for this run, proved
  from the OS process table as an agent-browser-chrome-<uuid> profile. Mint the
  session with: agent-browser session id --scope worktree --prefix mrds-parity
  The browser-use profile lanes (browser-lane, daily-driver, monash) are a
  different route, for Nathan's identity-bearing Chrome profiles. They are not an
  input to this command, and browser-lane health is not a gate for it. An
  unprovable browser exits 2 without measuring; never substitute another browser.

Retired:
  --handoff <path>         browser-connect was retired; use --browser-session

Default mode is plan-only. Exit: 0 planned or passed; 3 parity failed; 2 invalid input; 1 runtime failure.
`
}

if (import.meta.main) await main()
