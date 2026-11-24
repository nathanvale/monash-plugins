#!/usr/bin/env bun

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { catalogueReadiness } from '../../../packages/portal-ui/tools/component-tracker/src/capture-readiness.mjs'

const STORY_FAILURE_PROBE_CONTRACT = 'path-component-parity.story-failure-probe'
const STORY_FAILURE_PROBE_SCHEMA_VERSION = '1'
export const STORY_FAILURE_CLASSIFICATIONS = [
  'ready',
  'complete',
  'play-failure',
  'catalogue-missing',
  'catalogue-waiting',
  'capture-precondition',
  'browser-identity',
  'storybook-proof-failure',
  'measurement-mismatch',
  'unclassified',
] as const
export type StoryFailureClassification = (typeof STORY_FAILURE_CLASSIFICATIONS)[number]
type StoryFailureOwner = 'none' | 'story' | 'facade' | 'harness' | 'browser-custody'

type StoryFailureProbeResult = {
  contract: typeof STORY_FAILURE_PROBE_CONTRACT
  schema_version: typeof STORY_FAILURE_PROBE_SCHEMA_VERSION
  source:
    | { kind: 'readiness'; path: string }
    | {
        kind: 'run'
        path: string
        file: 'incomplete-evidence.json' | 'parity-verdict.json'
      }
  classification: StoryFailureClassification
  owner: StoryFailureOwner
  cause: string
  evidence: Record<string, string | number | boolean | null>
  next_safe_action: string
}

export type ReadinessEvidence = {
  cataloguePresent: boolean
  documentReady: boolean
  interactionsReady: boolean
  scenarioCount: number
  unresolvedTargetCount: number
  incompleteImageCount: number
  playStatus?: string | null
  playError?: string | null
  playSettlementFrames?: number
  visibleOwnedOverlayCount?: number
}

type EvidenceValue = string | number | boolean | null
type ClassificationResult = Pick<
  StoryFailureProbeResult,
  'classification' | 'owner' | 'cause' | 'evidence'
>
type CatalogueReadinessResult = {
  ready: boolean
  failed?: boolean
  cause?: string | null
  mode: string
}
type RunArtifactStep = {
  id: string
  exitCode: number
  error: string
}
type ParsedArguments = { kind: 'readiness'; path: string } | { kind: 'run'; path: string }

const STEP_ORDER = [
  'storybook-interaction-a11y',
  'computed-style-catalogue',
  'responsive-scenario-capture',
  'component-tracker-verdict-record',
] as const

const CDP_TIMEOUT_PATTERN = /CDP command timed out: (\S+) \[phase: ([^\]]+)\]/

const NEXT_SAFE_ACTIONS: Record<StoryFailureClassification, string> = {
  ready: 'Catalogue is capture-ready; spend the full parity run.',
  complete: 'No failure to classify; the run completed.',
  'play-failure':
    'Repair the story play or the component it asserts; rerun only after the story passes under run-storybook-tests.',
  'catalogue-missing':
    'Build the story on createPathVisualParityHarness and confirm the story id through parity-preflight; a hand-rolled render passes preflight yet cannot be captured.',
  'catalogue-waiting':
    'Re-probe after the play settles; if it never settles, inspect the unresolved target selectors and incomplete images it reports.',
  'capture-precondition':
    'Repair the capture driver at the named phase and prove it browser-free before spending another run on this component.',
  'browser-identity':
    'Mint a dedicated agent-browser session and re-prove its loopback identity; never hand-write verification evidence.',
  'storybook-proof-failure':
    'Run the story file under run-storybook-tests and read the failing assertion.',
  'measurement-mismatch':
    'Measured deltas are a component finding; repair the facade, never the harness, then re-measure.',
  unclassified:
    'Read the failing step error in full; extend the probe vocabulary only with a reproduced fixture.',
}

export function summariseStepError(error: string): string {
  if (error === '') return ''

  const remainingLines = error.split(/\r\n?|\n/).filter((line) => {
    const trimmedStart = line.trimStart()
    return (
      !trimmedStart.startsWith('at ') &&
      !line.includes('file://') &&
      !line.includes('node:internal') &&
      !trimmedStart.startsWith('/')
    )
  })

  const prefixedError = remainingLines.find((line) => /^(?:\w+Error|Error): /.test(line))
  const firstNonEmptyLine = remainingLines.find((line) => line.trim() !== '') ?? ''
  const summary = prefixedError
    ? prefixedError.replace(/^(?:\w+Error|Error): /, '')
    : firstNonEmptyLine
  const collapsed = summary.trim().replace(/\s+/g, ' ')

  return collapsed.length > 200 ? `${collapsed.slice(0, 199)}…` : collapsed
}

export function classifyReadiness(evidence: ReadinessEvidence): ClassificationResult {
  const readiness = catalogueReadiness(evidence) as CatalogueReadinessResult

  if (readiness.ready === true) {
    return {
      classification: 'ready',
      owner: 'none',
      cause: 'catalogue-ready',
      evidence: {
        mode: readiness.mode,
        scenarioCount: evidence.scenarioCount,
      },
    }
  }

  if (readiness.failed === true) {
    const cause =
      typeof readiness.cause === 'string' && readiness.cause.length > 0
        ? `${readiness.mode}: ${summariseStepError(readiness.cause)}`
        : readiness.mode

    return {
      classification: 'play-failure',
      owner: 'story',
      cause,
      evidence: {
        mode: readiness.mode,
        playStatus: evidence.playStatus ?? null,
        visibleOwnedOverlayCount: evidence.visibleOwnedOverlayCount ?? null,
      },
    }
  }

  const waitingEvidence = (extra: Record<string, EvidenceValue> = {}) => ({
    mode: 'waiting',
    ...extra,
  })

  if (!evidence.documentReady) {
    return {
      classification: 'catalogue-waiting',
      owner: 'harness',
      cause: 'document-not-ready',
      evidence: waitingEvidence(),
    }
  }
  if (!evidence.cataloguePresent) {
    return {
      classification: 'catalogue-missing',
      owner: 'story',
      cause: 'catalogue-absent',
      evidence: waitingEvidence(),
    }
  }
  if (evidence.scenarioCount === 0) {
    return {
      classification: 'catalogue-missing',
      owner: 'story',
      cause: 'no-scenarios',
      evidence: waitingEvidence(),
    }
  }
  if (evidence.unresolvedTargetCount > 0) {
    return {
      classification: 'catalogue-waiting',
      owner: 'harness',
      cause: 'unresolved-targets',
      evidence: waitingEvidence({
        unresolvedTargetCount: evidence.unresolvedTargetCount,
      }),
    }
  }
  if (evidence.incompleteImageCount > 0) {
    return {
      classification: 'catalogue-waiting',
      owner: 'harness',
      cause: 'incomplete-images',
      evidence: waitingEvidence(),
    }
  }
  if (evidence.playStatus === null) {
    return {
      classification: 'catalogue-waiting',
      owner: 'harness',
      cause: 'play-not-started',
      evidence: waitingEvidence(),
    }
  }
  if (evidence.playStatus === 'running') {
    return {
      classification: 'catalogue-waiting',
      owner: 'harness',
      cause: 'play-running',
      evidence: waitingEvidence(),
    }
  }
  return {
    classification: 'catalogue-waiting',
    owner: 'harness',
    cause: 'settling',
    evidence: waitingEvidence(),
  }
}

type RunEvidence = {
  run_id: string | null
  component: string | null
  story_id: string | null
  file: 'incomplete-evidence.json' | 'parity-verdict.json'
}

type StepFailure = Omit<ClassificationResult, 'evidence'> & {
  details?: Record<string, EvidenceValue>
}
type StepFailureRule = (step: RunArtifactStep) => StepFailure | null

function errorRule(
  matches: (step: RunArtifactStep) => boolean,
  classification: StoryFailureClassification,
  owner: StoryFailureOwner,
  prefix: string,
): StepFailureRule {
  return (step) =>
    matches(step)
      ? {
          classification,
          owner,
          cause: `${prefix}: ${summariseStepError(step.error)}`,
        }
      : null
}

function cdpTimeoutFailure(step: RunArtifactStep): StepFailure | null {
  // Node prints the throwing source template before the actual Error line.
  // Only the summarised diagnostic contains the observed method and phase.
  const match = summariseStepError(step.error).match(CDP_TIMEOUT_PATTERN)
  if (!match) return null
  return {
    classification: 'capture-precondition',
    owner: 'harness',
    cause: 'cdp-timeout',
    details: { cdpMethod: match[1], phase: match[2] },
  }
}

function captureReadinessFailure(step: RunArtifactStep): StepFailure | null {
  if (!/did not become capture-ready/.test(step.error)) return null
  const missing = step.error.includes('"cataloguePresent":false')
  return {
    classification: missing ? 'catalogue-missing' : 'catalogue-waiting',
    owner: missing ? 'story' : 'harness',
    cause: 'capture-readiness-timeout',
  }
}

// Rule priority outranks step order. Within a rule, use the first ordered
// failing step. Measurement exit 3 is filtered out before applying any rule.
const STEP_FAILURE_RULES: StepFailureRule[] = [
  errorRule(
    (step) => step.id === 'storybook-interaction-a11y',
    'storybook-proof-failure',
    'story',
    'story-test-failed',
  ),
  errorRule(
    (step) =>
      step.id === 'computed-style-catalogue' &&
      step.exitCode === 2 &&
      /readiness refused this capture/.test(step.error),
    'play-failure',
    'story',
    'readiness-refused',
  ),
  errorRule(
    (step) =>
      /default agent-browser session is refused|non-loopback CDP endpoint|refusing to measure|Nathan's own Chrome|agent-browser-chrome-/.test(
        step.error,
      ),
    'browser-identity',
    'browser-custody',
    'identity-refused',
  ),
  cdpTimeoutFailure,
  captureReadinessFailure,
  errorRule(
    (step) => /Path parity play/.test(step.error),
    'play-failure',
    'story',
    'play-contract',
  ),
  errorRule(
    (step) =>
      /Browser evaluation failed|outside the screenshot viewport|Matrix scroll region disappeared|scroll offset|did not settle/.test(
        step.error,
      ),
    'capture-precondition',
    'harness',
    'capture-driver',
  ),
  (step) => ({
    classification: 'unclassified',
    owner: 'none',
    cause: step.error
      ? `unmatched-step-error: ${summariseStepError(step.error)}`
      : 'unmatched-step-error',
  }),
]

export function classifyRunArtifacts(
  artifact: unknown,
  file: 'incomplete-evidence.json' | 'parity-verdict.json',
): ClassificationResult {
  const artifactRecord = recordOf(artifact)
  const evidence: RunEvidence = {
    run_id: stringOrNull(artifactRecord?.run_id),
    component: stringOrNull(artifactRecord?.component),
    story_id: stringOrNull(artifactRecord?.story_id),
    file,
  }
  const failures = orderedSteps(artifactRecord?.steps).filter(isFailingStep)
  for (const rule of STEP_FAILURE_RULES) {
    for (const step of failures) {
      const failure = rule(step)
      if (failure) {
        return {
          classification: failure.classification,
          owner: failure.owner,
          cause: failure.cause,
          evidence: {
            ...evidence,
            step: step.id,
            exitCode: step.exitCode,
            ...failure.details,
          },
        }
      }
    }
  }
  return classifyRunStatus(artifactRecord, evidence)
}

/** Classify a run with no failing step by the status it recorded. */
function classifyRunStatus(
  artifactRecord: Record<string, unknown> | null,
  evidence: RunEvidence,
): ClassificationResult {
  const status = stringOrNull(artifactRecord?.status)
  if (
    status === 'passed' ||
    status === 'accepted-difference' ||
    status === 'awaiting_visual_approval'
  ) {
    return {
      classification: 'complete',
      owner: 'none',
      cause: 'run-complete',
      evidence,
    }
  }
  if (status === 'failed') return classifyFailedGates(artifactRecord, evidence)
  return {
    classification: 'unclassified',
    owner: 'none',
    cause: 'unknown-status',
    evidence,
  }
}

/** A failed run with no failing step: the measurement gates themselves failed. */
function classifyFailedGates(
  artifactRecord: Record<string, unknown> | null,
  evidence: RunEvidence,
): ClassificationResult {
  const counts = recordOf(artifactRecord?.counts)
  const checks = recordOf(artifactRecord?.checks)
  const failedChecks = checks
    ? Object.keys(checks)
        .filter((key) => checks[key] === false)
        .sort()
        .join(',')
    : ''
  return {
    classification: 'measurement-mismatch',
    owner: 'facade',
    cause: 'gates-failed',
    evidence: {
      ...evidence,
      computedStyleResidualMismatchCount:
        typeof counts?.computedStyleResidualMismatchCount === 'number'
          ? counts.computedStyleResidualMismatchCount
          : 0,
      failedChecks,
    },
  }
}

export function probeExitCode(classification: StoryFailureClassification): 0 | 3 | 4 {
  if (classification === 'ready' || classification === 'complete') return 0
  if (classification === 'unclassified') return 4
  return 3
}

export function validateReadinessEvidence(
  value: unknown,
): { ok: true; evidence: ReadinessEvidence } | { ok: false; message: string } {
  if (!isRecord(value)) {
    return { ok: false, message: 'readiness evidence must be an object' }
  }

  const fieldError = readinessFieldError(value)
  if (fieldError) return { ok: false, message: fieldError }

  // Each key was type-checked in the loops above; the loops iterate string
  // keys, so the narrowing does not survive to this literal.
  const evidence: ReadinessEvidence = {
    cataloguePresent: value.cataloguePresent as boolean,
    documentReady: value.documentReady as boolean,
    interactionsReady: value.interactionsReady as boolean,
    scenarioCount: value.scenarioCount as number,
    unresolvedTargetCount: value.unresolvedTargetCount as number,
    incompleteImageCount: value.incompleteImageCount as number,
  }
  for (const key of ['playStatus', 'playError'] as const) {
    if (hasOwn(value, key)) evidence[key] = value[key] as never
  }
  for (const key of ['playSettlementFrames', 'visibleOwnedOverlayCount'] as const) {
    if (hasOwn(value, key) && value[key] !== null) evidence[key] = value[key] as never
  }
  return { ok: true, evidence }
}

type ReadinessFieldRule = {
  keys: string[]
  required: boolean
  accepts: (value: unknown) => boolean
  message: string
}

const isBoolean = (value: unknown) => typeof value === 'boolean'
const isString = (value: unknown) => typeof value === 'string'
const isFiniteNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)

// Required fields must be present and valid. Optional fields may be absent,
// undefined or null: the driver's readiness expression emits null for the two
// optional counts when the catalogue root or its play attributes are absent,
// which is exactly the catalogue-missing case this probe exists to classify.
// Null means absent and is normalised away by validateReadinessEvidence.
const READINESS_FIELD_RULES = [
  {
    keys: ['cataloguePresent', 'documentReady', 'interactionsReady'],
    required: true,
    accepts: isBoolean,
    message: 'must be a boolean',
  },
  {
    keys: ['scenarioCount', 'unresolvedTargetCount', 'incompleteImageCount'],
    required: true,
    accepts: isFiniteNumber,
    message: 'must be a finite number',
  },
  {
    keys: ['playStatus', 'playError'],
    required: false,
    accepts: isString,
    message: 'must be a string or null',
  },
  {
    keys: ['playSettlementFrames', 'visibleOwnedOverlayCount'],
    required: false,
    accepts: isFiniteNumber,
    message: 'must be a finite number or null',
  },
] satisfies ReadinessFieldRule[]

function readinessFieldError(value: Record<string, unknown>): string | null {
  for (const rule of READINESS_FIELD_RULES) {
    for (const key of rule.keys) {
      const present = hasOwn(value, key)
      const invalid = rule.required
        ? !present || !rule.accepts(value[key])
        : present &&
          value[key] !== undefined &&
          value[key] !== null &&
          !rule.accepts(value[key])
      if (invalid) return `${key} ${rule.message}`
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

// Exit 3 from the measurement driver is a successful measurement that found
// mismatches, never a failing step; treating it as a failure would hide every
// component that carries deltas behind an unclassified verdict.
function isFailingStep(step: RunArtifactStep): boolean {
  if (step.id === 'computed-style-catalogue' && step.exitCode === 3) return false
  return step.exitCode !== 0
}

function coerceExitCode(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return Number.NaN
}

function normaliseStep(value: unknown): RunArtifactStep | null {
  const record = recordOf(value)
  if (!record || typeof record.id !== 'string') return null
  return {
    id: record.id,
    exitCode: coerceExitCode(record.exitCode),
    error: typeof record.error === 'string' ? record.error : '',
  }
}

function orderedSteps(value: unknown): RunArtifactStep[] {
  if (!Array.isArray(value)) return []
  const normalised = value
    .map(normaliseStep)
    .filter((step): step is RunArtifactStep => step !== null)
  const ordered: RunArtifactStep[] = []
  for (const id of STEP_ORDER) {
    ordered.push(...normalised.filter((step) => step.id === id))
  }
  ordered.push(...normalised.filter((step) => !STEP_ORDER.includes(step.id as never)))
  return ordered
}

function sortedEvidence(
  evidence: Record<string, EvidenceValue>,
): Record<string, EvidenceValue> {
  return Object.fromEntries(
    Object.keys(evidence)
      .sort()
      .map((key) => [key, evidence[key]]),
  )
}

function createProbeResult(
  source: StoryFailureProbeResult['source'],
  classified: ClassificationResult,
): StoryFailureProbeResult {
  return {
    contract: STORY_FAILURE_PROBE_CONTRACT,
    schema_version: STORY_FAILURE_PROBE_SCHEMA_VERSION,
    source,
    classification: classified.classification,
    owner: classified.owner,
    cause: classified.cause,
    evidence: sortedEvidence(classified.evidence),
    next_safe_action: NEXT_SAFE_ACTIONS[classified.classification],
  }
}

class ProbeInputError extends Error {}

function parseArguments(argv: string[]): ParsedArguments | null {
  if (argv.includes('--help') || argv.includes('-h')) return null
  if (argv.length === 0) {
    throw new ProbeInputError('missing required --readiness or --run')
  }

  let parsed: ParsedArguments | null = null
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag !== '--readiness' && flag !== '--run') {
      throw new ProbeInputError(`unknown option: ${flag}`)
    }
    if (parsed) {
      throw new ProbeInputError('pass exactly one of --readiness or --run')
    }
    const path = argv[index + 1]
    if (!path || path.startsWith('--')) {
      throw new ProbeInputError(`missing value for ${flag}`)
    }
    parsed = { kind: flag === '--readiness' ? 'readiness' : 'run', path }
    index += 1
  }
  if (!parsed) throw new ProbeInputError('missing required --readiness or --run')
  return parsed
}

function helpText(): string {
  return (
    [
      'Usage: bun skills/path-component-parity/scripts/probe-story-failure.ts (--readiness <file.json> | --run <artifact-directory>) [--help]',
      '',
      'Classify a Path visual-parity story failure from readiness evidence or run artifacts.',
    ].join('\n') + '\n'
  )
}

async function readJsonFile(path: string): Promise<unknown> {
  let content: string
  try {
    content = await readFile(path, 'utf8')
  } catch {
    throw new ProbeInputError(`unable to read JSON file: ${path}`)
  }
  try {
    return JSON.parse(content) as unknown
  } catch {
    throw new ProbeInputError(`malformed JSON: ${path}`)
  }
}

function isMissingFile(error: unknown): boolean {
  return isRecord(error) && typeof error.code === 'string' && error.code === 'ENOENT'
}

async function readRunArtifact(directory: string): Promise<{
  file: 'incomplete-evidence.json' | 'parity-verdict.json'
  artifact: unknown
}> {
  try {
    const directoryStat = await stat(directory)
    if (!directoryStat.isDirectory()) {
      throw new ProbeInputError(`--run path is not a directory: ${directory}`)
    }
  } catch (error) {
    if (error instanceof ProbeInputError) throw error
    throw new ProbeInputError(`unable to read run directory: ${directory}`)
  }

  for (const file of ['incomplete-evidence.json', 'parity-verdict.json'] as const) {
    const candidate = join(directory, file)
    try {
      const candidateStat = await stat(candidate)
      if (!candidateStat.isFile()) continue
      return { file, artifact: await readJsonFile(candidate) }
    } catch (error) {
      if (isMissingFile(error)) continue
      if (error instanceof ProbeInputError) throw error
      throw new ProbeInputError(`unable to read run artifact: ${candidate}`)
    }
  }
  throw new ProbeInputError(
    'run directory contains neither incomplete-evidence.json nor parity-verdict.json',
  )
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function main(): Promise<void> {
  try {
    const args = parseArguments(process.argv.slice(2))
    if (!args) {
      process.stdout.write(helpText())
      process.exitCode = 0
      return
    }

    let result: StoryFailureProbeResult
    if (args.kind === 'readiness') {
      const value = await readJsonFile(args.path)
      const validation = validateReadinessEvidence(value)
      if (!validation.ok) throw new ProbeInputError(validation.message)
      result = createProbeResult(
        { kind: 'readiness', path: args.path },
        classifyReadiness(validation.evidence),
      )
    } else {
      const loaded = await readRunArtifact(args.path)
      result = createProbeResult(
        { kind: 'run', path: args.path, file: loaded.file },
        classifyRunArtifacts(loaded.artifact, loaded.file),
      )
    }

    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    process.exitCode = probeExitCode(result.classification)
  } catch (error) {
    process.stderr.write(`probe-story-failure: ${messageOf(error)}\n`)
    process.exitCode = error instanceof ProbeInputError ? 2 : 1
  }
}

if (import.meta.main) await main()
