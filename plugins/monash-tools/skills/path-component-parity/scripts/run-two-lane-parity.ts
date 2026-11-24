#!/usr/bin/env bun

import { execFile, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

import {
  BrowserIdentityError,
  resolveVerifiedAgentBrowserEndpoint,
} from '../../../packages/portal-ui/tools/component-tracker/src/agent-browser-endpoint.mjs'
import { discoverDoctorOwnedStorybookSession } from '../../../packages/portal-ui/tools/storybook-doctor/src/session-envelope.mjs'
import { sourceClosureDigest } from './storybook-proof-cache'

const TWO_LANE_PLAN_CONTRACT = 'path-component-parity.two-lane-plan'
const TWO_LANE_RUN_CONTRACT = 'path-component-parity.two-lane-run'
const TWO_LANE_SCHEMA_VERSION = '1'
const SCENARIO_VERDICT_CONTRACT = 'path-component-parity.scenario-verdict'
const DEFAULT_CHILD_TIMEOUT_MS = 20 * 60 * 1000
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const SLICE_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const DISTINCT_LANE_AXES = [
  'id',
  'component',
  'runId',
  'browserSession',
  'storybookSession',
] as const

const repoRoot = resolve(import.meta.dir, '../../..')
const defaultDriverPath = resolve(import.meta.dir, 'run-scenario-parity.ts')
const trackerBin = 'packages/portal-ui/tools/component-tracker/bin/component-tracker.mjs'

/** Refusal or failure that carries the runner's exit code. */
export class TwoLaneRefusal extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
  ) {
    super(message)
  }
}

export type TwoLaneLane = {
  id: string
  component: string
  storyId: string
  storyFile?: string
  runId: string
  browserSession: string
  storybookSession: string
  acceptedDifference?: string
}

export type TwoLaneLeases = {
  agent: string
  thread: string
  purpose: string
  slice: string
}

export type TwoLanePlan = {
  contract: typeof TWO_LANE_PLAN_CONTRACT
  schema_version: typeof TWO_LANE_SCHEMA_VERSION
  lanes: [TwoLaneLane, TwoLaneLane]
  leases?: TwoLaneLeases
}

export type SpawnedChild = {
  pid: number
  exited: Promise<number>
  stdout: Promise<string>
  stderr: Promise<string>
  kill(): void
}

export type RunCommand = (command: string, args: string[]) => Promise<{ stdout: string }>
export type DoctorSpawn = (
  command: string,
  args: readonly string[],
  options: { cwd: string; encoding: string },
) => { status: number | null; stdout: string | Uint8Array; stderr: string | Uint8Array }
export type TrackerCommand = (
  args: string[],
) => Promise<{ exitCode: number; stdout: string; stderr: string }>

export type RunTwoLaneParityOptions = {
  plan: unknown
  execute: boolean
  repoRoot?: string
  driverPath?: string
  now?: () => number
  spawn?: (
    argv: string[],
    options: { cwd: string; env: Record<string, string | undefined> },
  ) => SpawnedChild | Promise<SpawnedChild>
  doctorSpawn?: DoctorSpawn
  runCommand?: RunCommand
  trackerCommand?: TrackerCommand
  digest?: () => Promise<string>
  childTimeoutMs?: number
}

export type TwoLaneCheck = { id: string; ok: boolean; detail: string }

export type TwoLaneRunDocument = {
  contract: typeof TWO_LANE_RUN_CONTRACT
  schema_version: typeof TWO_LANE_SCHEMA_VERSION
  mode: 'plan' | 'execute'
  status: 'ready' | 'complete' | 'failed'
  source_closure: { before: string; after: string | null; frozen: boolean | null } | null
  lanes: Array<{
    id: string
    component: string
    story_id: string
    run_id: string
    artifact_directory: string | null
    verdict_path: string | null
    storybook: { tmux_session: string; url: string; started_at: string } | null
    browser: {
      session: string
      ownership: 'caller' | 'invocation' | null
      cdp_port: number | null
      browser_pid: number | null
      user_data_dir: string | null
    } | null
    child: {
      argv: string[]
      pid: number | null
      started_at: string | null
      ended_at: string | null
      exit_code: number | null
      stderr: string
      timed_out: boolean
    } | null
    verdict: {
      status: string
      summary: unknown
      counts: unknown
      evidence: unknown
    } | null
    lease: { token: '<redacted>' | null; lease_generation: number | null } | null
  }>
  concurrency: {
    overlapped: boolean | null
    overlap_ms: number | null
    both_alive_observed_at: string | null
  }
  leases: {
    enabled: boolean
    generation_before: number | null
    generation_after: number | null
    acquired: string[]
    released: string[]
  }
  cleanup: {
    browser_sessions_closed: string[]
    browser_sessions_left: string[]
    doctor_sessions_left: string[]
  }
  checks: TwoLaneCheck[]
  next_safe_action: string
}

export type TwoLaneRunResult = {
  exitCode: number
  refusal: string | null
  /** True once a browser launch or lease acquire may have happened; cleanup ran. */
  executionStarted: boolean
  document: TwoLaneRunDocument
}

type LaneState = {
  lane: TwoLaneLane
  artifactDirectory: string | null
  verdictPath: string | null
  storybook: { tmux_session: string; url: string; started_at: string } | null
  browser: TwoLaneRunDocument['lanes'][number]['browser']
  argv: string[]
  pid: number | null
  startedAt: number | null
  endedAt: number | null
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  child: SpawnedChild | null
  verdict: TwoLaneRunDocument['lanes'][number]['verdict']
  lease: {
    componentId: string
    runId: string
    agent: string
    thread: string
    token: string
    leaseGeneration: number
  } | null
}

type RunContext = {
  options: Required<
    Omit<RunTwoLaneParityOptions, 'plan' | 'execute' | 'childTimeoutMs'>
  > & { execute: boolean; childTimeoutMs: number }
  plan: TwoLanePlan
  lanes: [LaneState, LaneState]
  checks: TwoLaneCheck[]
  launchedSessions: string[]
  closedSessions: string[]
  generationBefore: number | null
  generationAfter: number | null
  released: string[]
  digestBefore: string | null
  digestAfter: string | null
  bothAliveObservedAt: number | null
  overlap: { overlapped: boolean; overlapMs: number } | null
  executionStarted: boolean
}

async function main(): Promise<void> {
  let args: CliArguments | undefined
  try {
    args = parseArguments(process.argv.slice(2))
  } catch (error) {
    refuse(error)
    return
  }
  if (!args) {
    process.stdout.write(helpText())
    return
  }

  let planValue: unknown
  try {
    planValue = JSON.parse(await readFile(resolve(repoRoot, args.planPath), 'utf8'))
  } catch (error) {
    refuse(
      new TwoLaneRefusal(`Cannot read plan ${args.planPath}: ${messageOf(error)}`, 2),
    )
    return
  }

  const result = await runTwoLaneParity({
    plan: planValue,
    execute: args.execute,
    childTimeoutMs: args.childTimeoutMs,
  })
  if (args.reportPath) {
    const reportPath = resolve(repoRoot, args.reportPath)
    await mkdir(dirname(reportPath), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(result.document, null, 2)}\n`)
  }
  const output = renderCliOutput(result, args)
  process.stdout.write(output.stdout)
  process.stderr.write(output.stderr)
  process.exitCode = output.exitCode
}

/**
 * CLI output policy. A refusal before any mutation prints nothing on stdout and
 * one stderr line. A refusal after execution started (a browser may have been
 * launched or a lease acquired) still prints the full run document on stdout so
 * the cleanup results are visible without --report, plus the same stderr line.
 */
export function renderCliOutput(
  result: TwoLaneRunResult,
  options: { json: boolean; execute: boolean },
): { stdout: string; stderr: string; exitCode: number } {
  const document = result.document
  const documentText = `${JSON.stringify(document, null, 2)}\n`
  if (result.refusal !== null) {
    return {
      stdout: result.executionStarted ? documentText : '',
      stderr: `run-two-lane-parity: ${result.refusal}\n`,
      exitCode: result.exitCode,
    }
  }
  const summary = `${document.status}: ${document.lanes
    .map((lane) => `${lane.id}=${lane.verdict?.status ?? 'none'}`)
    .join(' ')}; overlapped=${String(document.concurrency.overlapped)}\n`
  return {
    stdout: options.json || !options.execute ? documentText : summary,
    stderr: '',
    exitCode: result.exitCode,
  }
}

function refuse(error: unknown): void {
  const refusal =
    error instanceof TwoLaneRefusal ? error : new TwoLaneRefusal(messageOf(error), 1)
  process.stderr.write(`run-two-lane-parity: ${refusal.message}\n`)
  process.exitCode = refusal.exitCode
}

type CliArguments = {
  planPath: string
  execute: boolean
  json: boolean
  reportPath?: string
  childTimeoutMs?: number
}

function parseArguments(argv: string[]): CliArguments | undefined {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h'))
    return undefined
  const { values, execute, json } = parseArgumentOptions(argv)
  const planPath = values.get('--plan')
  if (!planPath) throw new TwoLaneRefusal('--plan <path> is required.', 2)
  const timeoutValue = values.get('--child-timeout-ms')
  let childTimeoutMs: number | undefined
  if (timeoutValue !== undefined) {
    childTimeoutMs = Number(timeoutValue)
    if (!Number.isInteger(childTimeoutMs) || childTimeoutMs <= 0) {
      throw new TwoLaneRefusal('--child-timeout-ms must be a positive integer.', 2)
    }
  }
  return { planPath, execute, json, reportPath: values.get('--report'), childTimeoutMs }
}

function parseArgumentOptions(argv: string[]) {
  const values = new Map<string, string>()
  let execute = false
  let json = false
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--execute') {
      execute = true
      continue
    }
    if (flag === '--json') {
      json = true
      continue
    }
    if (flag === '--plan' || flag === '--report' || flag === '--child-timeout-ms') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new TwoLaneRefusal(`${flag} requires a value.`, 2)
      }
      values.set(flag, value)
      index += 1
      continue
    }
    throw new TwoLaneRefusal(`Unknown argument ${flag}.`, 2)
  }
  return { values, execute, json }
}

function helpText(): string {
  return `Run exactly two run-scenario-parity.ts drivers concurrently on distinct browser and
Storybook Doctor sessions, then prove both produced complete independent evidence
and overlapped in time. Tracker parity-record writes stay sequential and happen after
this runner exits.

Usage:
  bun skills/path-component-parity/scripts/run-two-lane-parity.ts --plan <path> [--execute] [--json] [--report <path>] [--child-timeout-ms <n>]

Options:
  --plan <path>            Two-lane plan JSON (${TWO_LANE_PLAN_CONTRACT})
  --execute                Run both children; default is plan-only (browser-free)
  --json                   Emit the run document on stdout (plan-only always does)
  --report <path>          Also write the run document to this path
  --child-timeout-ms <n>   Per-child timeout (default ${DEFAULT_CHILD_TIMEOUT_MS})
  -h, --help               Show help

Exit codes:
  0  both lanes complete and neither verdict failed
  3  both lanes complete but at least one verdict status is failed
  2  refused before any evidence mutation (plan, distinctness, Doctor, browser, lease)
  1  runtime error or a child failure after execution began
`
}

/**
 * Validate a two-lane plan document. Throws `TwoLaneRefusal` (exit 2) naming the
 * first failing axis.
 */
export function validateTwoLanePlan(value: unknown): TwoLanePlan {
  const plan = objectOf(value)
  if (plan.contract !== TWO_LANE_PLAN_CONTRACT) {
    throw new TwoLaneRefusal(
      `Plan contract must be ${TWO_LANE_PLAN_CONTRACT}; got ${JSON.stringify(plan.contract)}.`,
      2,
    )
  }
  if (plan.schema_version !== TWO_LANE_SCHEMA_VERSION) {
    throw new TwoLaneRefusal(
      `Plan schema_version must be ${TWO_LANE_SCHEMA_VERSION}; got ${JSON.stringify(plan.schema_version)}.`,
      2,
    )
  }
  const lanesValue = plan.lanes
  if (!Array.isArray(lanesValue) || lanesValue.length !== 2) {
    throw new TwoLaneRefusal(
      `Plan lanes must be an array of exactly two lanes; got ${
        Array.isArray(lanesValue) ? lanesValue.length : typeof lanesValue
      }.`,
      2,
    )
  }
  const lanes = lanesValue.map((entry, index) => validateLane(entry, index))
  for (const axis of DISTINCT_LANE_AXES) {
    if (lanes[0][axis] === lanes[1][axis]) {
      throw new TwoLaneRefusal(
        `Lanes must have distinct ${axis}; both use ${JSON.stringify(lanes[0][axis])}.`,
        2,
      )
    }
  }
  const leases = plan.leases === undefined ? undefined : validateLeases(plan.leases)
  return {
    contract: TWO_LANE_PLAN_CONTRACT,
    schema_version: TWO_LANE_SCHEMA_VERSION,
    lanes: [lanes[0], lanes[1]],
    ...(leases ? { leases } : {}),
  }
}

function validateLane(value: unknown, index: number): TwoLaneLane {
  const lane = objectOf(value)
  const label = typeof lane.id === 'string' && lane.id ? lane.id : `#${index}`
  const required = (field: string): string => {
    const candidate = lane[field]
    if (typeof candidate !== 'string' || candidate.trim() === '') {
      throw new TwoLaneRefusal(`Lane ${label} ${field} must be a non-empty string.`, 2)
    }
    return candidate
  }
  const optional = (field: string): string | undefined => {
    if (lane[field] === undefined || lane[field] === null) return undefined
    return required(field)
  }
  const id = required('id')
  const component = required('component')
  const storyId = required('storyId')
  const runId = required('runId')
  const browserSession = required('browserSession')
  const storybookSession = required('storybookSession')
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new TwoLaneRefusal(
      `Lane ${label} runId ${JSON.stringify(runId)} is not path-safe; it must match ${String(RUN_ID_PATTERN)}.`,
      2,
    )
  }
  if (browserSession.trim() === 'default') {
    throw new TwoLaneRefusal(
      `Lane ${label} browserSession must not be the shared default agent-browser session.`,
      2,
    )
  }
  const storyFile = optional('storyFile')
  const acceptedDifference = optional('acceptedDifference')
  return {
    id,
    component,
    storyId,
    runId,
    browserSession,
    storybookSession,
    ...(storyFile ? { storyFile } : {}),
    ...(acceptedDifference ? { acceptedDifference } : {}),
  }
}

function validateLeases(value: unknown): TwoLaneLeases {
  const leases = objectOf(value)
  const required = (field: string): string => {
    const candidate = leases[field]
    if (typeof candidate !== 'string' || candidate.trim() === '') {
      throw new TwoLaneRefusal(`Plan leases.${field} must be a non-empty string.`, 2)
    }
    return candidate
  }
  const slice = required('slice')
  if (!SLICE_PATTERN.test(slice)) {
    throw new TwoLaneRefusal(
      `Plan leases.slice ${JSON.stringify(slice)} must be a lowercase slug.`,
      2,
    )
  }
  return {
    agent: required('agent'),
    thread: required('thread'),
    purpose: required('purpose'),
    slice,
  }
}

/** Project the execute-mode argv for one lane's child driver. */
function projectChildArgv(lane: TwoLaneLane, driverPath: string): string[] {
  return [
    'bun',
    driverPath,
    ...identityArgv(lane),
    '--browser-session',
    lane.browserSession,
    '--storybook-session',
    lane.storybookSession,
    '--execute',
    '--evidence-only',
    '--json',
  ]
}

function identityArgv(lane: TwoLaneLane): string[] {
  return [
    '--component',
    lane.component,
    '--story-id',
    lane.storyId,
    ...(lane.storyFile ? ['--story-file', lane.storyFile] : []),
    ...(lane.acceptedDifference
      ? ['--accepted-difference', lane.acceptedDifference]
      : []),
    '--run-id',
    lane.runId,
  ]
}

/** Parse child stdout as exactly one JSON object; anything else is a failure. */
export function parseChildDocument(
  stdout: string,
): { ok: true; document: Record<string, unknown> } | { ok: false; reason: string } {
  if (stdout.trim() === '') return { ok: false, reason: 'stdout is empty' }
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch (error) {
    return { ok: false, reason: `stdout is not one JSON document (${messageOf(error)})` }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'stdout JSON is not an object' }
  }
  return { ok: true, document: parsed as Record<string, unknown> }
}

/** Overlap of two half-open intervals in milliseconds. */
export function intervalOverlap(
  a: { startedAt: number; endedAt: number },
  b: { startedAt: number; endedAt: number },
): { overlapped: boolean; overlapMs: number } {
  const overlapped = a.startedAt < b.endedAt && b.startedAt < a.endedAt
  const overlapMs = Math.max(
    0,
    Math.min(a.endedAt, b.endedAt) - Math.max(a.startedAt, b.startedAt),
  )
  return { overlapped, overlapMs }
}

/**
 * Prove one lane's evidence is complete and independent: the on-disk verdict
 * matches the stdout document, and every evidence path exists inside this lane's
 * artifact directory and outside the other lane's.
 */
export async function laneEvidenceComplete(input: {
  document: Record<string, unknown>
  verdictPath: string
  artifactDirectory: string
  otherArtifactDirectory: string
}): Promise<{ ok: boolean; detail: string }> {
  const laneName = relative(dirname(input.artifactDirectory), input.artifactDirectory)
  if (!existsSync(input.verdictPath)) {
    return { ok: false, detail: `verdict file missing at ${input.verdictPath}` }
  }
  let written: Record<string, unknown>
  try {
    written = objectOf(JSON.parse(await readFile(input.verdictPath, 'utf8')))
  } catch (error) {
    return { ok: false, detail: `verdict file unreadable: ${messageOf(error)}` }
  }
  if (written.run_id !== input.document.run_id) {
    return {
      ok: false,
      detail: `verdict file run_id ${JSON.stringify(written.run_id)} differs from stdout run_id ${JSON.stringify(input.document.run_id)}`,
    }
  }
  if (written.component !== input.document.component) {
    return {
      ok: false,
      detail: `verdict file component ${JSON.stringify(written.component)} differs from stdout component ${JSON.stringify(input.document.component)}`,
    }
  }
  const evidence = objectOf(input.document.evidence)
  const paths = Object.entries(evidence).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  )
  if (paths.length === 0) return { ok: false, detail: 'verdict evidence lists no paths' }
  for (const [key, path] of paths) {
    if (!existsSync(path)) {
      return { ok: false, detail: `evidence ${key} missing at ${path}` }
    }
    if (!isInside(path, input.artifactDirectory)) {
      return {
        ok: false,
        detail: `evidence ${key} at ${path} is outside the lane artifact directory ${input.artifactDirectory}`,
      }
    }
    if (isInside(path, input.otherArtifactDirectory)) {
      return {
        ok: false,
        detail: `evidence ${key} at ${path} is inside the other lane's artifact directory`,
      }
    }
  }
  return { ok: true, detail: `${paths.length} evidence paths inside ${laneName}` }
}

function isInside(path: string, directory: string): boolean {
  const rel = relative(resolve(directory), resolve(path))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Run the two-lane measurement. Never throws; every outcome is in the document. */
export async function runTwoLaneParity(
  input: RunTwoLaneParityOptions,
): Promise<TwoLaneRunResult> {
  const rootDirectory = input.repoRoot ?? repoRoot
  const options = resolveRunOptions(input, rootDirectory)
  const checks: TwoLaneCheck[] = []
  let plan: TwoLanePlan
  try {
    plan = validateTwoLanePlan(input.plan)
    checks.push({ id: 'plan-valid', ok: true, detail: 'two-lane plan validated' })
  } catch (error) {
    const refusal = asRefusal(error)
    checks.push({ id: 'plan-valid', ok: false, detail: refusal.message })
    return {
      exitCode: refusal.exitCode,
      refusal: refusal.message,
      executionStarted: false,
      document: emptyDocument(input.execute ? 'execute' : 'plan', checks),
    }
  }

  const context: RunContext = {
    options,
    plan,
    lanes: [newLaneState(plan.lanes[0], options), newLaneState(plan.lanes[1], options)],
    checks,
    launchedSessions: [],
    closedSessions: [],
    generationBefore: null,
    generationAfter: null,
    released: [],
    digestBefore: null,
    digestAfter: null,
    bothAliveObservedAt: null,
    overlap: null,
    executionStarted: false,
  }

  let refusal: TwoLaneRefusal | null = null
  try {
    await projectDriverPlans(context)
    if (options.execute) {
      discoverStorybookSessions(context)
      context.digestBefore = await options.digest()
      context.executionStarted = true
      await establishBrowserCustody(context)
      await acquireLeases(context)
      await runChildren(context)
      await collectChildren(context)
      context.digestAfter = await options.digest()
      gateSoft(
        context,
        'source-closure-frozen',
        context.digestBefore === context.digestAfter,
        context.digestBefore === context.digestAfter
          ? `source closure digest unchanged (${context.digestBefore})`
          : `source closure drifted during the run (${context.digestBefore} -> ${context.digestAfter})`,
      )
      recordOverlap(context)
    }
  } catch (error) {
    refusal = asRefusal(error)
  } finally {
    if (context.executionStarted) await cleanup(context)
  }

  return finishDocument(context, refusal)
}

function resolveRunOptions(
  input: RunTwoLaneParityOptions,
  rootDirectory: string,
): RunContext['options'] {
  return {
    repoRoot: rootDirectory,
    driverPath: input.driverPath ?? defaultDriverPath,
    now: input.now ?? (() => Date.now()),
    spawn: input.spawn ?? defaultSpawn,
    doctorSpawn: input.doctorSpawn ?? (spawnSync as unknown as DoctorSpawn),
    runCommand: input.runCommand ?? defaultRunCommand,
    trackerCommand: input.trackerCommand ?? defaultTrackerCommand(rootDirectory),
    digest: input.digest ?? (() => sourceClosureDigest({ repoRoot: rootDirectory })),
    execute: input.execute,
    childTimeoutMs: input.childTimeoutMs ?? DEFAULT_CHILD_TIMEOUT_MS,
  }
}

function newLaneState(lane: TwoLaneLane, options: RunContext['options']): LaneState {
  return {
    lane,
    artifactDirectory: null,
    verdictPath: null,
    storybook: null,
    browser: null,
    argv: projectChildArgv(lane, options.driverPath),
    pid: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    child: null,
    verdict: null,
    lease: null,
  }
}

function gate(context: RunContext, id: string, ok: boolean, detail: string): void {
  context.checks.push({ id, ok, detail })
  if (!ok) throw new TwoLaneRefusal(detail, 2)
}

function gateSoft(context: RunContext, id: string, ok: boolean, detail: string): void {
  context.checks.push({ id, ok, detail })
}

function childEnvironment(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  delete env.FORCE_COLOR
  delete env.NO_COLOR
  return env
}

async function projectDriverPlans(context: RunContext): Promise<void> {
  for (const state of context.lanes) {
    await projectDriverPlan(context, state)
  }
  const [first, second] = context.lanes
  gate(
    context,
    'artifact-directories-distinct',
    first.artifactDirectory !== second.artifactDirectory,
    first.artifactDirectory !== second.artifactDirectory
      ? 'lane artifactDirectory values are distinct'
      : `Lanes must have distinct artifactDirectory; both resolve to ${first.artifactDirectory}.`,
  )
  gate(
    context,
    'verdict-paths-distinct',
    first.verdictPath !== second.verdictPath,
    first.verdictPath !== second.verdictPath
      ? 'lane verdictPath values are distinct'
      : `Lanes must have distinct verdictPath; both resolve to ${first.verdictPath}.`,
  )
  for (const state of context.lanes) {
    const spent = state.verdictPath !== null && existsSync(state.verdictPath)
    gate(
      context,
      `lane-${state.lane.id}-verdict-unspent`,
      !spent,
      spent
        ? `Run id ${state.lane.runId} is already spent: verdict exists at ${state.verdictPath}.`
        : `no prior verdict at ${state.verdictPath}`,
    )
  }
}

async function projectDriverPlan(context: RunContext, state: LaneState): Promise<void> {
  const { options } = context
  const lane = state.lane
  const argv = ['bun', options.driverPath, ...identityArgv(lane), '--json']
  const child = await options.spawn(argv, {
    cwd: options.repoRoot,
    env: childEnvironment(),
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    child.stdout,
    child.stderr,
  ])
  const id = `lane-${lane.id}-driver-plan`
  gate(
    context,
    id,
    exitCode === 0,
    exitCode === 0
      ? `driver plan mode exited 0 for ${lane.runId}`
      : `driver plan mode exited ${exitCode} for ${lane.runId}: ${stderr.trim() || stdout.trim()}`,
  )
  const parsed = parseChildDocument(stdout)
  gate(
    context,
    id,
    parsed.ok,
    parsed.ok === true
      ? `driver plan document parsed for ${lane.runId}`
      : `driver plan output invalid for ${lane.runId}: ${parsed.reason}`,
  )
  if (!parsed.ok) return
  admitDriverPlan(context, state, parsed.document)
}

function admitDriverPlan(
  context: RunContext,
  state: LaneState,
  document: Record<string, unknown>,
): void {
  const lane = state.lane
  const id = `lane-${lane.id}-driver-plan`
  const plan = objectOf(document.plan)
  const identityOk =
    document.mode === 'plan' &&
    plan.runId === lane.runId &&
    plan.component === lane.component &&
    typeof plan.artifactDirectory === 'string' &&
    typeof plan.verdictPath === 'string'
  gate(
    context,
    id,
    identityOk,
    identityOk
      ? `driver plan identity matches ${lane.component} ${lane.runId}`
      : `driver plan identity mismatch for lane ${lane.id}: mode=${String(document.mode)} runId=${String(plan.runId)} component=${String(plan.component)}`,
  )
  state.artifactDirectory = resolve(String(plan.artifactDirectory))
  state.verdictPath = resolve(String(plan.verdictPath))
}

function discoverStorybookSessions(context: RunContext): void {
  const { options } = context
  const portalRoot = resolve(options.repoRoot, 'packages/portal-ui')
  for (const state of context.lanes) {
    try {
      const session = discoverDoctorOwnedStorybookSession({
        portalRoot,
        repoRoot: options.repoRoot,
        sessionIdentity: state.lane.storybookSession,
        // session-envelope reads only status, stdout and stderr; the seam is narrower
        // than SpawnSyncReturns so tests can fake it without a pid or output array.
        spawn: options.doctorSpawn as unknown as typeof spawnSync,
      })
      state.storybook = {
        tmux_session: session.tmux_session,
        url: session.url,
        started_at: session.started_at,
      }
      context.checks.push({
        id: `lane-${state.lane.id}-storybook-session`,
        ok: true,
        detail: `Storybook Doctor verified ${session.tmux_session} at ${session.url}`,
      })
    } catch (error) {
      gate(
        context,
        `lane-${state.lane.id}-storybook-session`,
        false,
        `Storybook Doctor refused lane ${state.lane.id}: ${messageOf(error)}`,
      )
    }
  }
  const [first, second] = context.lanes
  const a = first.storybook
  const b = second.storybook
  if (!a || !b) return
  const distinct: Array<[string, string, string]> = [
    ['url', a.url, b.url],
    ['tmux_session', a.tmux_session, b.tmux_session],
    ['port', portOf(a.url), portOf(b.url)],
  ]
  for (const [axis, left, right] of distinct) {
    gate(
      context,
      `storybook-${axis}-distinct`,
      left !== right,
      left !== right
        ? `Storybook ${axis} distinct (${left} / ${right})`
        : `Lanes must resolve to distinct Storybook ${axis}; both use ${left}.`,
    )
  }
}

function portOf(url: string): string {
  try {
    return new URL(url).port
  } catch {
    return ''
  }
}

/**
 * Read the agent-browser session inventory without probing any session. A
 * per-session probe such as `get cdp-url` can make the daemon lazily launch a
 * browser, which would misclassify a fresh session as caller-owned and leak it.
 * Any failure refuses before a browser is launched.
 */
async function listAgentBrowserSessions(context: RunContext): Promise<Set<string>> {
  let envelope: Record<string, unknown> = {}
  let failure: string | null = null
  try {
    const { stdout } = await context.options.runCommand('agent-browser', [
      'session',
      'list',
      '--json',
    ])
    envelope = objectOf(JSON.parse(stdout))
  } catch (error) {
    failure = messageOf(error)
  }
  const sessions = objectOf(envelope.data).sessions
  const valid =
    failure === null &&
    envelope.success === true &&
    Array.isArray(sessions) &&
    sessions.every((entry) => typeof entry === 'string')
  const names = valid ? (sessions as string[]) : []
  gate(
    context,
    'browser-session-list',
    valid,
    valid
      ? `agent-browser lists ${names.length} session(s)`
      : `agent-browser session list did not return {success:true,data:{sessions:[...]}}${
          failure ? ` (${failure})` : ''
        }; refusing before launching any browser`,
  )
  return new Set(names)
}

async function establishBrowserCustody(context: RunContext): Promise<void> {
  const listed = await listAgentBrowserSessions(context)
  for (const state of context.lanes) {
    await establishLaneBrowserCustody(context, state, listed)
  }
  const [first, second] = context.lanes
  const a = first.browser
  const b = second.browser
  if (!a || !b) return
  const distinct: Array<[string, unknown, unknown]> = [
    ['cdpPort', a.cdp_port, b.cdp_port],
    ['browserPid', a.browser_pid, b.browser_pid],
    ['userDataDir', a.user_data_dir, b.user_data_dir],
  ]
  for (const [axis, left, right] of distinct) {
    gate(
      context,
      `browser-${axis}-distinct`,
      left !== right,
      left !== right
        ? `browser ${axis} distinct (${String(left)} / ${String(right)})`
        : `Lanes must run on distinct browsers; both share ${axis} ${String(left)}.`,
    )
  }
}

async function establishLaneBrowserCustody(
  context: RunContext,
  state: LaneState,
  listed: Set<string>,
): Promise<void> {
  const { options } = context
  const session = state.lane.browserSession
  const url = state.storybook?.url ?? ''
  const ownership: 'caller' | 'invocation' = listed.has(session) ? 'caller' : 'invocation'
  state.browser = emptyBrowser(session, ownership)
  context.checks.push({
    id: `lane-${state.lane.id}-browser-ownership`,
    ok: true,
    detail: `session ${session} is ${ownership}-owned (${
      ownership === 'caller' ? 'listed' : 'absent'
    } in agent-browser session list)`,
  })
  if (ownership === 'invocation') {
    context.launchedSessions.push(session)
    try {
      await options.runCommand('agent-browser', ['--session', session, 'open', url])
    } catch (error) {
      gate(
        context,
        `lane-${state.lane.id}-browser-launch`,
        false,
        `agent-browser could not open session ${session} at ${url}: ${messageOf(error)}`,
      )
    }
  }
  try {
    const identity = await resolveVerifiedAgentBrowserEndpoint(
      session,
      options.runCommand,
    )
    state.browser = {
      session,
      ownership,
      cdp_port: identity.cdpPort,
      browser_pid: identity.browserPid,
      user_data_dir: identity.userDataDir,
    }
    context.checks.push({
      id: `lane-${state.lane.id}-browser-identity`,
      ok: true,
      detail: `${ownership}-owned session ${session} verified on CDP port ${identity.cdpPort} (pid ${identity.browserPid})`,
    })
  } catch (error) {
    const prefix =
      error instanceof BrowserIdentityError
        ? 'Browser identity refused'
        : 'Browser identity check failed'
    gate(
      context,
      `lane-${state.lane.id}-browser-identity`,
      false,
      `${prefix} for ${ownership}-owned session ${session}: ${messageOf(error)}`,
    )
  }
}

function emptyBrowser(
  session: string,
  ownership: 'caller' | 'invocation',
): NonNullable<LaneState['browser']> {
  return { session, ownership, cdp_port: null, browser_pid: null, user_data_dir: null }
}

async function trackerJson(
  context: RunContext,
  args: string[],
): Promise<{ exitCode: number; envelope: Record<string, unknown>; stderr: string }> {
  const result = await context.options.trackerCommand(args)
  let envelope: Record<string, unknown> = {}
  try {
    envelope = objectOf(JSON.parse(result.stdout))
  } catch {
    envelope = {}
  }
  return { exitCode: result.exitCode, envelope, stderr: result.stderr }
}

async function readLeaseGeneration(context: RunContext): Promise<number> {
  const read = await trackerJson(context, ['component', 'work-leases', '--json'])
  const generation = objectOf(read.envelope.data).generation
  if (read.exitCode !== 0 || typeof generation !== 'number') {
    throw new TwoLaneRefusal(
      `component work-leases did not report a generation (exit ${read.exitCode}): ${
        read.stderr.trim() || JSON.stringify(read.envelope)
      }`,
      2,
    )
  }
  return generation
}

async function acquireLeases(context: RunContext): Promise<void> {
  const leases = context.plan.leases
  if (!leases) return
  let generation = await readLeaseGeneration(context)
  context.generationBefore = generation
  for (const state of context.lanes) {
    const lane = state.lane
    const result = await trackerJson(context, [
      'component',
      'work-lease-acquire',
      '--component',
      lane.component,
      '--slice',
      leases.slice,
      '--run-id',
      lane.runId,
      '--agent',
      leases.agent,
      '--thread',
      leases.thread,
      '--purpose',
      leases.purpose,
      '--expected-generation',
      String(generation),
      '--execute',
      '--json',
    ])
    const data = objectOf(result.envelope.data)
    const lease = objectOf(data.lease)
    const acquired =
      result.exitCode === 0 &&
      result.envelope.ok === true &&
      result.envelope.status === 'executed' &&
      typeof data.generation === 'number' &&
      typeof lease.token === 'string' &&
      typeof lease.leaseGeneration === 'number'
    if (acquired) {
      generation = data.generation as number
      state.lease = {
        componentId: lane.component,
        runId: lane.runId,
        agent: leases.agent,
        thread: leases.thread,
        token: lease.token as string,
        leaseGeneration: lease.leaseGeneration as number,
      }
    }
    gate(
      context,
      `lane-${lane.id}-lease-acquired`,
      acquired,
      acquired
        ? `work lease acquired for ${lane.component} (generation ${generation})`
        : `work lease acquire refused for ${lane.component} (exit ${result.exitCode}, reason ${String(
            data.reason ?? result.stderr.trim() ?? 'unknown',
          )})`,
    )
  }
}

async function runChildren(context: RunContext): Promise<void> {
  const { options } = context
  for (const state of context.lanes) {
    const child = await options.spawn(state.argv, {
      cwd: options.repoRoot,
      env: childEnvironment(),
    })
    state.pid = child.pid
    state.startedAt = options.now()
    void child.exited.then(() => {
      state.endedAt = options.now()
    })
    state.child = child
  }
  const [first, second] = context.lanes
  context.bothAliveObservedAt =
    first.endedAt === null && second.endedAt === null ? options.now() : null
  await Promise.all(context.lanes.map((state) => awaitChild(context, state)))
}

async function awaitChild(context: RunContext, state: LaneState): Promise<void> {
  const child = state.child
  if (!child) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<number>((resolveTimeout) => {
    timer = setTimeout(() => {
      state.timedOut = true
      child.kill()
      resolveTimeout(child.exited)
    }, context.options.childTimeoutMs)
  })
  const exitCode = await Promise.race([child.exited, timeout])
  if (timer) clearTimeout(timer)
  state.exitCode = exitCode
  if (state.endedAt === null) state.endedAt = context.options.now()
  const [stdout, stderr] = await Promise.all([child.stdout, child.stderr])
  state.stdout = stdout
  state.stderr = stderr
}

async function collectChildren(context: RunContext): Promise<void> {
  const [first, second] = context.lanes
  await collectLane(context, first, second)
  await collectLane(context, second, first)
}

async function collectLane(
  context: RunContext,
  state: LaneState,
  other: LaneState,
): Promise<void> {
  const prefix = `lane-${state.lane.id}`
  const parsed = parseChildDocument(state.stdout)
  const document = parsed.ok ? parsed.document : null

  checkLaneExit(context, state, document ? String(document.status) : null)
  checkLaneIdentity(context, state.lane, parsed)

  const stderrEmpty = state.stderr.trim() === ''
  gateSoft(
    context,
    `${prefix}-child-stderr`,
    stderrEmpty,
    stderrEmpty ? 'child stderr empty' : `child stderr non-empty: ${state.stderr.trim()}`,
  )

  await collectLaneEvidence(context, state, other, document)
}

function checkLaneExit(
  context: RunContext,
  state: LaneState,
  status: string | null,
): void {
  const prefix = `lane-${state.lane.id}`
  if (state.timedOut) {
    gateSoft(
      context,
      `${prefix}-child-exit`,
      false,
      `child timed out after ${context.options.childTimeoutMs} ms and was killed (exit ${String(state.exitCode)})`,
    )
  } else {
    const exitOk =
      (state.exitCode === 0 && status !== null && status !== 'failed') ||
      (state.exitCode === 3 && status === 'failed')
    gateSoft(
      context,
      `${prefix}-child-exit`,
      exitOk,
      exitOk
        ? `child exit ${state.exitCode} is consistent with verdict status ${status}`
        : `child exit ${String(state.exitCode)} is inconsistent with verdict status ${String(status)}`,
    )
  }
}

function checkLaneIdentity(
  context: RunContext,
  lane: TwoLaneLane,
  parsed: ReturnType<typeof parseChildDocument>,
): void {
  const prefix = `lane-${lane.id}`
  if (!parsed.ok) {
    gateSoft(
      context,
      `${prefix}-child-document`,
      false,
      `child stdout invalid: ${parsed.reason}`,
    )
    return
  }
  const document = parsed.document
  const identityOk =
    document.contract === SCENARIO_VERDICT_CONTRACT &&
    document.run_id === lane.runId &&
    document.component === lane.component &&
    document.story_id === lane.storyId &&
    document.recorded === false
  gateSoft(
    context,
    `${prefix}-child-document`,
    identityOk,
    identityOk
      ? `verdict document identity matches ${lane.component} ${lane.runId}`
      : `verdict document identity mismatch: contract=${String(document.contract)} run_id=${String(document.run_id)} component=${String(document.component)} story_id=${String(document.story_id)} recorded=${String(document.recorded)}`,
  )
}

async function collectLaneEvidence(
  context: RunContext,
  state: LaneState,
  other: LaneState,
  document: Record<string, unknown> | null,
): Promise<void> {
  const prefix = `lane-${state.lane.id}`
  if (
    document &&
    state.artifactDirectory &&
    state.verdictPath &&
    other.artifactDirectory
  ) {
    const evidence = await laneEvidenceComplete({
      document,
      verdictPath: state.verdictPath,
      artifactDirectory: state.artifactDirectory,
      otherArtifactDirectory: other.artifactDirectory,
    })
    gateSoft(context, `${prefix}-evidence-complete`, evidence.ok, evidence.detail)
    state.verdict = {
      status: String(document.status),
      summary: document.summary ?? null,
      counts: document.counts ?? null,
      evidence: document.evidence ?? null,
    }
  } else {
    gateSoft(
      context,
      `${prefix}-evidence-complete`,
      false,
      'no verdict document to check evidence against',
    )
  }
}

function recordOverlap(context: RunContext): void {
  const [first, second] = context.lanes
  if (
    first.startedAt === null ||
    first.endedAt === null ||
    second.startedAt === null ||
    second.endedAt === null
  ) {
    gateSoft(context, 'children-overlapped', false, 'child timing incomplete')
    return
  }
  const overlap = intervalOverlap(
    { startedAt: first.startedAt, endedAt: first.endedAt },
    { startedAt: second.startedAt, endedAt: second.endedAt },
  )
  context.overlap = overlap
  gateSoft(
    context,
    'children-overlapped',
    overlap.overlapped,
    overlap.overlapped
      ? `children overlapped for ${overlap.overlapMs} ms`
      : 'children did not overlap in time; concurrency was not proven',
  )
}

async function cleanup(context: RunContext): Promise<void> {
  const leases = context.plan.leases
  const holders = context.lanes.filter((state) => state.lease !== null).reverse()
  for (const state of holders) {
    const lease = state.lease
    if (!lease || !leases) continue
    await releaseLease(context, lease)
  }
  for (const session of context.launchedSessions) {
    await closeInvocationBrowser(context, session)
  }
}

async function releaseLease(
  context: RunContext,
  lease: NonNullable<LaneState['lease']>,
): Promise<void> {
  const id = `cleanup-lease-release-${lease.componentId}`
  try {
    const generation = await readLeaseGeneration(context)
    const result = await trackerJson(context, [
      'component',
      'work-lease-release',
      '--component',
      lease.componentId,
      '--run-id',
      lease.runId,
      '--agent',
      lease.agent,
      '--thread',
      lease.thread,
      '--token',
      lease.token,
      '--lease-generation',
      String(lease.leaseGeneration),
      '--expected-generation',
      String(generation),
      '--execute',
      '--json',
    ])
    const data = objectOf(result.envelope.data)
    const released =
      result.exitCode === 0 &&
      result.envelope.ok === true &&
      result.envelope.status === 'executed'
    if (released) {
      context.released.push(lease.componentId)
      if (typeof data.generation === 'number') context.generationAfter = data.generation
    }
    gateSoft(
      context,
      id,
      released,
      released
        ? `work lease released for ${lease.componentId} (generation ${String(data.generation)})`
        : `work lease release refused for ${lease.componentId} (exit ${result.exitCode}, reason ${String(
            data.reason ?? result.stderr.trim() ?? 'unknown',
          )}); release it manually through component work-lease-release`,
    )
  } catch (error) {
    gateSoft(
      context,
      id,
      false,
      `work lease release failed for ${lease.componentId}: ${messageOf(error)}`,
    )
  }
}

async function closeInvocationBrowser(
  context: RunContext,
  session: string,
): Promise<void> {
  const id = `cleanup-browser-close-${session}`
  try {
    await context.options.runCommand('agent-browser', ['--session', session, 'close'])
    context.closedSessions.push(session)
    gateSoft(
      context,
      id,
      true,
      `closed invocation-launched agent-browser session ${session}`,
    )
  } catch (error) {
    gateSoft(
      context,
      id,
      false,
      `could not close invocation-launched agent-browser session ${session}: ${messageOf(error)}`,
    )
  }
}

function finishDocument(
  context: RunContext,
  refusal: TwoLaneRefusal | null,
): TwoLaneRunResult {
  const { options } = context
  const failedChecks = context.checks.filter((entry) => !entry.ok)
  let status: TwoLaneRunDocument['status']
  let exitCode: number
  if (refusal) {
    status = 'failed'
    // A leaked lease or browser after a refusal blocks every later parity-record,
    // so a failed cleanup step escalates the refusal to a runtime failure.
    const cleanupFailed = failedChecks.some((entry) => entry.id.startsWith('cleanup-'))
    exitCode = context.executionStarted && cleanupFailed ? 1 : refusal.exitCode
  } else if (!options.execute) {
    status = 'ready'
    exitCode = 0
  } else if (failedChecks.length > 0) {
    status = 'failed'
    exitCode = 1
  } else if (context.lanes.some((state) => state.verdict?.status === 'failed')) {
    status = 'complete'
    exitCode = 3
  } else {
    status = 'complete'
    exitCode = 0
  }

  const overlap = context.overlap
  const document: TwoLaneRunDocument = {
    contract: TWO_LANE_RUN_CONTRACT,
    schema_version: TWO_LANE_SCHEMA_VERSION,
    mode: options.execute ? 'execute' : 'plan',
    status,
    source_closure:
      context.digestBefore === null
        ? null
        : {
            before: context.digestBefore,
            after: context.digestAfter,
            frozen:
              context.digestAfter === null
                ? null
                : context.digestBefore === context.digestAfter,
          },
    lanes: context.lanes.map((state) => ({
      id: state.lane.id,
      component: state.lane.component,
      story_id: state.lane.storyId,
      run_id: state.lane.runId,
      artifact_directory: state.artifactDirectory,
      verdict_path: state.verdictPath,
      storybook: state.storybook,
      browser: state.browser,
      child: {
        argv: state.argv,
        pid: state.pid,
        started_at: isoOf(state.startedAt),
        ended_at: isoOf(state.endedAt),
        exit_code: state.exitCode,
        stderr: state.stderr,
        timed_out: state.timedOut,
      },
      verdict: state.verdict,
      lease: state.lease
        ? { token: '<redacted>', lease_generation: state.lease.leaseGeneration }
        : null,
    })),
    concurrency: {
      overlapped: overlap?.overlapped ?? null,
      overlap_ms: overlap?.overlapMs ?? null,
      both_alive_observed_at: isoOf(context.bothAliveObservedAt),
    },
    leases: {
      enabled: context.plan.leases !== undefined,
      generation_before: context.generationBefore,
      generation_after: context.generationAfter,
      acquired: context.lanes
        .filter((state) => state.lease !== null)
        .map((state) => state.lane.component),
      released: context.released,
    },
    cleanup: {
      browser_sessions_closed: context.closedSessions,
      browser_sessions_left: context.lanes
        .map((state) => state.lane.browserSession)
        .filter(
          (session) =>
            options.execute &&
            context.lanes.some((state) => state.browser?.session === session) &&
            !context.closedSessions.includes(session),
        ),
      doctor_sessions_left: context.lanes
        .map((state) => state.storybook?.tmux_session)
        .filter((session): session is string => typeof session === 'string'),
    },
    checks: context.checks,
    next_safe_action: nextSafeAction(status, exitCode, options.execute),
  }
  return {
    exitCode,
    refusal: refusal ? refusal.message : null,
    executionStarted: context.executionStarted,
    document,
  }
}

function nextSafeAction(
  status: TwoLaneRunDocument['status'],
  exitCode: number,
  execute: boolean,
): string {
  if (!execute && status === 'ready') {
    return 'Rerun with --execute once both Storybook Doctor sessions are live and both run ids are fresh.'
  }
  if (status === 'complete' && exitCode === 0) {
    return 'Record each verdict sequentially through component parity-record after leases are released.'
  }
  if (status === 'complete') {
    return 'Inspect the failed lane verdict and its evidence, repair the owned seam, then rerun both lanes with fresh run ids.'
  }
  if (exitCode === 2) {
    return 'Repair the refused precondition named in checks, then rerun the same plan.'
  }
  return 'Inspect the failed checks, confirm leases and invocation-launched browsers are released, then rerun both lanes with fresh run ids.'
}

function emptyDocument(
  mode: TwoLaneRunDocument['mode'],
  checks: TwoLaneCheck[],
): TwoLaneRunDocument {
  return {
    contract: TWO_LANE_RUN_CONTRACT,
    schema_version: TWO_LANE_SCHEMA_VERSION,
    mode,
    status: 'failed',
    source_closure: null,
    lanes: [],
    concurrency: { overlapped: null, overlap_ms: null, both_alive_observed_at: null },
    leases: {
      enabled: false,
      generation_before: null,
      generation_after: null,
      acquired: [],
      released: [],
    },
    cleanup: {
      browser_sessions_closed: [],
      browser_sessions_left: [],
      doctor_sessions_left: [],
    },
    checks,
    next_safe_action: 'Repair the plan document named in checks, then rerun.',
  }
}

function defaultSpawn(
  argv: string[],
  options: { cwd: string; env: Record<string, string | undefined> },
): SpawnedChild {
  const child = Bun.spawn(argv, {
    cwd: options.cwd,
    env: options.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return {
    pid: child.pid,
    exited: child.exited,
    stdout: new Response(child.stdout).text(),
    stderr: new Response(child.stderr).text(),
    kill: () => child.kill(),
  }
}

const execFileAsync = promisify(execFile)

async function defaultRunCommand(
  command: string,
  args: string[],
): Promise<{ stdout: string }> {
  const { stdout } = await execFileAsync(command, args, { maxBuffer: 1024 * 1024 })
  return { stdout }
}

function defaultTrackerCommand(rootDirectory: string): TrackerCommand {
  return async (args) => {
    const child = Bun.spawn(['node', resolve(rootDirectory, trackerBin), ...args], {
      cwd: rootDirectory,
      env: childEnvironment(),
      stdin: 'ignore',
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
}

function asRefusal(error: unknown): TwoLaneRefusal {
  return error instanceof TwoLaneRefusal ? error : new TwoLaneRefusal(messageOf(error), 1)
}

function isoOf(value: number | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

if (import.meta.main) {
  await main()
}
