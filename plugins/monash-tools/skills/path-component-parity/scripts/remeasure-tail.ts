#!/usr/bin/env bun

// Executable skill resource invoked from SKILL.md.

import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'

import {
  BrowserIdentityError,
  resolveVerifiedAgentBrowserEndpoint,
} from '../../../packages/portal-ui/tools/component-tracker/src/agent-browser-endpoint.mjs'

/**
 * Serial computed-style remeasurement with browser custody and teardown proof.
 *
 * measure-computed-style-diff.ts deliberately never closes the browser it
 * measures through, because callers reuse one agent-browser session across
 * many runs. This wrapper is the custody owner around N serial runs: it
 * classifies the session as caller-owned or invocation-launched from the
 * agent-browser session inventory, verifies browser identity through the
 * shared resolver, measures each component exactly once, closes only a session
 * it launched, and then proves from the OS (port listener and pid) that the
 * browser is gone instead of trusting the close command.
 */

export const REMEASURE_TAIL_CONTRACT = 'path-component-parity.remeasure-tail'
export const REMEASURE_TAIL_SCHEMA_VERSION = '1'

export const EXIT_OK = 0
export const EXIT_MEASUREMENT_FAILED = 1
export const EXIT_REFUSED = 2
export const EXIT_TEARDOWN_UNPROVEN = 4

const DEFAULT_TEARDOWN_MAX_DURATION_MS = 10_000
const DEFAULT_TEARDOWN_POLL_INTERVAL_MS = 250
const DEFAULT_STORYBOOK_URL = 'http://127.0.0.1:6006'

const MEASURE_SCRIPT = resolve(import.meta.dir, 'measure-computed-style-diff.ts')
const COMPONENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export type CommandResult = { stdout: string; stderr?: string; exitCode: number }
export type RunCommand = (command: string, args: string[]) => Promise<CommandResult>

export type AgentBrowserEndpoint = {
  endpointHttp: string
  cdpPort: number
  browserPid: number
  userDataDir: string
  session: string
}

export type RemeasureComponent = { component: string; storyId: string }

export type MeasurementClassification = 'matched' | 'mismatch' | 'refused' | 'failed'

export type MeasurementResult = {
  component: string
  storyId: string
  exitCode: number
  classification: MeasurementClassification
  outputPath: string
}

export type TeardownProof = { portFree: boolean; pidGone: boolean; proven: boolean }

export type TeardownOptions = {
  maxDurationMs?: number
  pollIntervalMs?: number
  sleep?: (ms: number) => Promise<void>
}

export type CustodyRecord = {
  session: string
  launched: boolean
  cdpPort: number | null
  browserPid: number | null
  userDataDir: string | null
}

/**
 * What the wrapper owed the machine and what it proved. `owed` is true only
 * for an invocation-launched session. `proof` is the port/pid proof and is
 * null when no verified identity existed to prove against; in that case
 * `sessionGone` (session absent from the inventory after close) is the only
 * evidence available and is recorded as such, never promoted to a proof.
 */
export type TeardownRecord = {
  owed: boolean
  closed: boolean
  sessionGone: boolean | null
  proof: TeardownProof | null
  detail: string
}

export type RemeasureStatus =
  | 'ok'
  | 'baseline-refused'
  | 'launch-failed'
  | 'identity-refused'
  | 'measurement-failed'
  | 'teardown-failed'

export type RemeasureTailEnvelope = {
  contract: typeof REMEASURE_TAIL_CONTRACT
  schema_version: typeof REMEASURE_TAIL_SCHEMA_VERSION
  status: RemeasureStatus
  exit_code: number
  storybook_url: string
  output_dir: string
  custody: CustodyRecord
  results: MeasurementResult[]
  teardown: TeardownRecord
  errors: string[]
}

export type RunRemeasureTailOptions = {
  session: string
  storybookUrl: string
  outputDir: string
  components: readonly RemeasureComponent[]
  runCommand?: RunCommand
  resolveEndpoint?: (
    session: string,
    runCommand: RunCommand,
  ) => Promise<AgentBrowserEndpoint>
  teardown?: TeardownOptions
}

export type RemeasureTailResult = { exitCode: number; envelope: RemeasureTailEnvelope }

/**
 * Driver exit codes: 0 all match, 3 measured mismatch, 2 invalid input or
 * identity refusal or unsettled measurement, 1 runtime failure. Only 0 and 3
 * are completed measurements; everything else stops the serial run.
 */
export function classifyMeasurementExitCode(exitCode: number): MeasurementClassification {
  if (exitCode === 0) return 'matched'
  if (exitCode === 3) return 'mismatch'
  if (exitCode === 2) return 'refused'
  return 'failed'
}

function isMeasurementSuccess(classification: MeasurementClassification): boolean {
  return classification === 'matched' || classification === 'mismatch'
}

/**
 * Mirrors establishBrowserCustody in run-two-lane-parity.ts: a session is
 * invocation-launched iff its name is absent from the baseline inventory taken
 * before anything touched the session.
 */
export function isInvocationLaunched(
  baselineSessions: readonly string[],
  session: string,
): boolean {
  return !baselineSessions.includes(session)
}

/** Refusal raised before any browser is launched or measured. */
class RemeasureRefusal extends Error {
  constructor(
    message: string,
    readonly status: Extract<RemeasureStatus, 'baseline-refused' | 'launch-failed'>,
  ) {
    super(message)
  }
}

/**
 * Parse `agent-browser session list --json`. Anything other than
 * `{success:true,data:{sessions:[string...]}}` refuses, because a wrong guess
 * about ownership either leaks a browser or closes someone else's.
 */
export function parseSessionList(stdout: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new RemeasureRefusal(
      'agent-browser session list returned unparsable JSON; refusing before launching any browser',
      'baseline-refused',
    )
  }
  const envelope = objectOf(parsed)
  const sessions = objectOf(envelope.data).sessions
  const valid =
    envelope.success === true &&
    Array.isArray(sessions) &&
    sessions.every((entry) => typeof entry === 'string')
  if (!valid) {
    throw new RemeasureRefusal(
      'agent-browser session list did not return {success:true,data:{sessions:[...]}}; refusing before launching any browser',
      'baseline-refused',
    )
  }
  return sessions as string[]
}

async function listSessions(runCommand: RunCommand): Promise<string[]> {
  let stdout: string
  try {
    ;({ stdout } = await runCommand('agent-browser', ['session', 'list', '--json']))
  } catch (error) {
    throw new RemeasureRefusal(
      `agent-browser session list could not run (${messageOf(error)}); refusing before launching any browser`,
      'baseline-refused',
    )
  }
  return parseSessionList(stdout)
}

function measurementArguments(input: {
  session: string
  storyId: string
  storybookUrl: string
  outputPath: string
}): string[] {
  return [
    MEASURE_SCRIPT,
    '--browser-session',
    input.session,
    '--catalogue-story',
    input.storyId,
    '--storybook-url',
    input.storybookUrl,
    '--output',
    input.outputPath,
    '--json',
  ]
}

function listeningPids(stdout: string): number[] {
  return [
    ...new Set(
      stdout
        .split('\n')
        .filter((line) => /^p\d+$/.test(line))
        .map((line) => Number(line.slice(1))),
    ),
  ]
}

async function isPortFree(cdpPort: number, runCommand: RunCommand): Promise<boolean> {
  try {
    const { stdout } = await runCommand('lsof', [
      '-nP',
      `-iTCP:${cdpPort}`,
      '-sTCP:LISTEN',
      '-Fp',
    ])
    return listeningPids(stdout).length === 0
  } catch {
    // No evidence is not evidence of absence.
    return false
  }
}

async function isPidGone(pid: number, runCommand: RunCommand): Promise<boolean> {
  try {
    const { stdout, exitCode } = await runCommand('ps', ['-p', String(pid), '-o', 'pid='])
    if (typeof exitCode === 'number' && exitCode !== 0) return true
    const listed = stdout
      .split('\n')
      .map((line) => line.trim().split(/\s+/)[0])
      .some((token) => token === String(pid))
    return !listed
  } catch {
    return false
  }
}

/**
 * Prove from the OS that the verified browser is gone: no listener on its CDP
 * port and its pid no longer exists. Polls within a bounded window so a
 * graceful shutdown is not misread as a leak. Any command failure is treated
 * as "not proven" rather than "gone".
 */
export async function proveTeardown(
  identity: { cdpPort: number; browserPid: number },
  runCommand: RunCommand,
  options: TeardownOptions = {},
): Promise<TeardownProof> {
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_TEARDOWN_MAX_DURATION_MS
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_TEARDOWN_POLL_INTERVAL_MS
  const sleep = options.sleep ?? defaultSleep
  const deadline = Date.now() + maxDurationMs
  for (;;) {
    const portFree = await isPortFree(identity.cdpPort, runCommand)
    const pidGone = await isPidGone(identity.browserPid, runCommand)
    const proven = portFree && pidGone
    if (proven || Date.now() >= deadline) return { portFree, pidGone, proven }
    await sleep(pollIntervalMs)
  }
}

function validateComponents(components: readonly RemeasureComponent[]): string | null {
  if (components.length === 0) return 'At least one component is required.'
  const seen = new Set<string>()
  for (const entry of components) {
    if (!COMPONENT_NAME_PATTERN.test(entry.component)) {
      return `Component name ${JSON.stringify(
        entry.component,
      )} is not a plain identifier.`
    }
    if (typeof entry.storyId !== 'string' || entry.storyId.trim().length === 0) {
      return `Component ${entry.component} has no story id.`
    }
    if (seen.has(entry.component)) return `Component ${entry.component} is listed twice.`
    seen.add(entry.component)
  }
  return null
}

/**
 * Run the full custody lifecycle. Every step after the baseline is inside a
 * single try/finally so cleanup and teardown proof run on every exit path:
 * success, launch failure, identity refusal, and measurement failure.
 */
export async function runRemeasureTail(
  options: RunRemeasureTailOptions,
): Promise<RemeasureTailResult> {
  const runCommand = options.runCommand ?? defaultRunCommand
  const resolveEndpoint = options.resolveEndpoint ?? resolveVerifiedAgentBrowserEndpoint
  const session = options.session.trim()
  const errors: string[] = []
  const results: MeasurementResult[] = []
  const custody: CustodyRecord = {
    session,
    launched: false,
    cdpPort: null,
    browserPid: null,
    userDataDir: null,
  }
  let teardown: TeardownRecord = {
    owed: false,
    closed: false,
    sessionGone: null,
    proof: null,
    detail: 'no browser was launched by this invocation; nothing to close',
  }
  let status: RemeasureStatus = 'ok'

  const finish = (): RemeasureTailResult => {
    const exitCode = exitCodeFor(status)
    return {
      exitCode,
      envelope: {
        contract: REMEASURE_TAIL_CONTRACT,
        schema_version: REMEASURE_TAIL_SCHEMA_VERSION,
        status,
        exit_code: exitCode,
        storybook_url: options.storybookUrl,
        output_dir: options.outputDir,
        custody,
        results,
        teardown,
        errors,
      },
    }
  }

  const invalid =
    session.length === 0 ? 'A named agent-browser session is required.' : null
  const componentProblem = invalid ?? validateComponents(options.components)
  if (componentProblem) {
    status = 'baseline-refused'
    errors.push(componentProblem)
    return finish()
  }

  let baseline: string[]
  try {
    baseline = await listSessions(runCommand)
  } catch (error) {
    status = 'baseline-refused'
    errors.push(messageOf(error))
    return finish()
  }
  custody.launched = isInvocationLaunched(baseline, session)

  let identity: AgentBrowserEndpoint | null = null

  const measure = async (): Promise<void> => {
    if (custody.launched) {
      const opened = await runCommand('agent-browser', [
        '--session',
        session,
        'open',
        options.storybookUrl,
      ])
      if (typeof opened.exitCode === 'number' && opened.exitCode !== 0) {
        throw new RemeasureRefusal(
          `agent-browser could not open session ${session} at ${options.storybookUrl} (exit ${opened.exitCode})`,
          'launch-failed',
        )
      }
    }

    try {
      identity = await resolveEndpoint(session, runCommand)
    } catch (error) {
      const prefix =
        error instanceof BrowserIdentityError
          ? 'Browser identity refused'
          : 'Browser identity check failed'
      status = 'identity-refused'
      errors.push(`${prefix}: ${messageOf(error)}`)
      return
    }
    custody.cdpPort = identity.cdpPort
    custody.browserPid = identity.browserPid
    custody.userDataDir = identity.userDataDir

    for (const entry of options.components) {
      const outputPath = join(options.outputDir, `${entry.component}.md`)
      let exitCode: number
      try {
        ;({ exitCode } = await runCommand(
          'bun',
          measurementArguments({
            session,
            storyId: entry.storyId,
            storybookUrl: options.storybookUrl,
            outputPath,
          }),
        ))
      } catch (error) {
        errors.push(
          `Measurement of ${entry.component} could not run: ${messageOf(error)}`,
        )
        exitCode = 1
      }
      const classification = classifyMeasurementExitCode(exitCode)
      results.push({
        component: entry.component,
        storyId: entry.storyId,
        exitCode,
        classification,
        outputPath,
      })
      if (!isMeasurementSuccess(classification)) {
        status = 'measurement-failed'
        errors.push(
          `Measurement of ${entry.component} (${entry.storyId}) exited ${exitCode} (${classification}); serial run stopped, ${
            options.components.length - results.length
          } component(s) not invoked`,
        )
        return
      }
    }
  }

  try {
    await measure()
  } catch (error) {
    if (error instanceof RemeasureRefusal) {
      status = error.status
      errors.push(error.message)
    } else {
      status = 'measurement-failed'
      errors.push(`Unexpected failure: ${messageOf(error)}`)
    }
  } finally {
    // Cleanup runs on every path: success, launch failure, identity refusal,
    // and measurement failure. Only a session this invocation launched is
    // closed; a caller-owned session is never touched.
    if (custody.launched) {
      teardown = await closeAndProve({
        session,
        identity,
        runCommand,
        teardown: options.teardown,
      })
      if (!teardownSettled(teardown)) {
        status = 'teardown-failed'
        errors.push(`Teardown proof failed for session ${session}: ${teardown.detail}`)
      }
    } else {
      teardown = {
        owed: false,
        closed: false,
        sessionGone: null,
        proof: null,
        detail: `session ${session} was listed before this invocation; it is caller-owned and was left open`,
      }
    }
  }
  return finish()
}

function teardownSettled(record: TeardownRecord): boolean {
  if (!record.closed) return false
  if (record.proof) return record.proof.proven
  return record.sessionGone === true
}

async function closeAndProve(input: {
  session: string
  identity: AgentBrowserEndpoint | null
  runCommand: RunCommand
  teardown?: TeardownOptions
}): Promise<TeardownRecord> {
  const { session, identity, runCommand } = input
  let closed = false
  let closeDetail: string
  try {
    const result = await runCommand('agent-browser', ['--session', session, 'close'])
    closed = typeof result.exitCode !== 'number' || result.exitCode === 0
    closeDetail = closed
      ? `agent-browser --session ${session} close exited 0`
      : `agent-browser --session ${session} close exited ${result.exitCode}`
  } catch (error) {
    closeDetail = `agent-browser --session ${session} close could not run: ${messageOf(
      error,
    )}`
  }

  if (identity) {
    const proof = await proveTeardown(identity, runCommand, input.teardown)
    const evidence = `port ${identity.cdpPort} ${proof.portFree ? 'free' : 'still listening'}, pid ${identity.browserPid} ${
      proof.pidGone ? 'gone' : 'still alive'
    }`
    return {
      owed: true,
      closed,
      sessionGone: null,
      proof,
      detail: proof.proven
        ? `${closeDetail}; ${evidence}`
        : `${closeDetail}; ${evidence}; the browser may be orphaned, inspect with lsof -nP -iTCP:${identity.cdpPort} and ps -p ${identity.browserPid}`,
    }
  }

  // No verified identity means no port or pid to prove against. The session
  // inventory is the only evidence left; record it honestly as a weaker check.
  let sessionGone: boolean | null = null
  try {
    sessionGone = !(await listSessions(runCommand)).includes(session)
  } catch (error) {
    closeDetail = `${closeDetail}; ${messageOf(error)}`
  }
  return {
    owed: true,
    closed,
    sessionGone,
    proof: null,
    detail: `${closeDetail}; no verified identity, so port/pid proof was impossible; session ${
      sessionGone === null
        ? 'inventory could not be re-read'
        : sessionGone
          ? 'is absent from the agent-browser inventory after close'
          : 'is still listed in the agent-browser inventory after close'
    }`,
  }
}

function exitCodeFor(status: RemeasureStatus): number {
  switch (status) {
    case 'ok':
      return EXIT_OK
    case 'measurement-failed':
      return EXIT_MEASUREMENT_FAILED
    case 'teardown-failed':
      return EXIT_TEARDOWN_UNPROVEN
    default:
      return EXIT_REFUSED
  }
}

type CliArguments = {
  session: string
  storybookUrl: string
  outputDir: string
  components: RemeasureComponent[]
}

export function parseArguments(argv: string[]): CliArguments | 'help' {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return 'help'
  const values = new Map<string, string>()
  const components: RemeasureComponent[] = []
  for (let index = 0; index < argv.length; index += 1) {
    const { flag, value } = argumentPair(argv, index)
    index += 1
    if (flag === '--component') {
      components.push(componentArgument(value))
      continue
    }
    if (values.has(flag)) {
      throw new RemeasureRefusal(`${flag} was given more than once.`, 'baseline-refused')
    }
    values.set(flag, value)
  }
  return requiredArguments(values, components)
}

function argumentPair(argv: string[], index: number): { flag: string; value: string } {
  const flag = argv[index]
  const value = argv[index + 1]
  if (flag === undefined || !flag.startsWith('--')) {
    throw new RemeasureRefusal(
      `Unexpected argument ${JSON.stringify(flag)}.`,
      'baseline-refused',
    )
  }
  if (value === undefined || value.startsWith('--')) {
    throw new RemeasureRefusal(`${flag} requires a value.`, 'baseline-refused')
  }
  return { flag, value }
}

function componentArgument(value: string): RemeasureComponent {
  const separator = value.indexOf('=')
  if (separator <= 0) {
    throw new RemeasureRefusal(
      `--component expects <Name>=<storyId>; got ${JSON.stringify(value)}.`,
      'baseline-refused',
    )
  }
  return {
    component: value.slice(0, separator),
    storyId: value.slice(separator + 1),
  }
}

function requiredArguments(
  values: ReadonlyMap<string, string>,
  components: RemeasureComponent[],
): CliArguments {
  const session = values.get('--session')
  const outputDir = values.get('--output-dir')
  if (!session) throw new RemeasureRefusal('--session is required.', 'baseline-refused')
  if (!outputDir) {
    throw new RemeasureRefusal('--output-dir is required.', 'baseline-refused')
  }
  for (const key of values.keys()) {
    if (!['--session', '--output-dir', '--storybook-url'].includes(key)) {
      throw new RemeasureRefusal(`Unknown flag ${key}.`, 'baseline-refused')
    }
  }
  return {
    session,
    storybookUrl: values.get('--storybook-url') ?? DEFAULT_STORYBOOK_URL,
    outputDir,
    components,
  }
}

function helpText(): string {
  return `Usage: bun skills/path-component-parity/scripts/remeasure-tail.ts \\
  --session <agent-browser session> --output-dir <dir> \\
  --component <Name>=<storyId> [--component ...] [--storybook-url <url>]

Owns browser custody around N serial computed-style measurements and proves
teardown. Emits one JSON envelope (${REMEASURE_TAIL_CONTRACT}) on stdout.

Lifecycle
  1. agent-browser session list --json  (baseline; any other shape refuses)
  2. session absent from baseline => invocation-launched, opened here
  3. resolveVerifiedAgentBrowserEndpoint proves browser identity
  4. one measure-computed-style-diff.ts run per component, in order, no retry;
     driver exit 0 (match) and 3 (mismatch) are measurements, 1 and 2 stop the run
  5. agent-browser --session <s> close, only for an invocation-launched session
  6. teardown proof: lsof shows no listener on the CDP port and ps shows the
     pid gone, polled for up to ${DEFAULT_TEARDOWN_MAX_DURATION_MS} ms

Flags
  --session <id>              agent-browser session to measure through (required)
  --output-dir <dir>          per-component <dir>/<Name>.md reports (required)
  --component <Name>=<story>  component name and Path docs story id (repeatable)
  --storybook-url <url>       default ${DEFAULT_STORYBOOK_URL}
  -h, --help                  show help

Exit codes
  ${EXIT_OK}  every component measured (driver 0 or 3) and teardown proven or not owed
  ${EXIT_MEASUREMENT_FAILED}  a measurement exited 1 or 2; later components were not invoked
  ${EXIT_REFUSED}  refused before measuring: bad arguments, baseline inventory, launch, or identity
  ${EXIT_TEARDOWN_UNPROVEN}  an invocation-launched browser could not be proven gone; this
     wins over every other failure because an orphaned browser outlives the run
`
}

async function main(): Promise<void> {
  let args: CliArguments | 'help'
  try {
    args = parseArguments(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`${messageOf(error)}\n\n${helpText()}`)
    process.exitCode = EXIT_REFUSED
    return
  }
  if (args === 'help') {
    process.stdout.write(helpText())
    return
  }
  const result = await runRemeasureTail(args)
  process.stdout.write(`${JSON.stringify(result.envelope, null, 2)}\n`)
  process.exitCode = result.exitCode
}

/**
 * Default runner: resolves with the exit code instead of rejecting on a
 * non-zero exit, because the measurement driver's exit code is data. Spawn
 * failures (missing binary, signal) still reject. The identity resolver
 * validates stdout content on every path, so a non-rejecting runner cannot
 * weaken any of its checks.
 */
async function defaultRunCommand(
  command: string,
  args: string[],
): Promise<CommandResult> {
  return new Promise((resolvePromise, reject) => {
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && typeof error.code === 'number') {
        resolvePromise({ stdout, stderr, exitCode: error.code })
        return
      }
      if (error) {
        reject(error)
        return
      }
      resolvePromise({ stdout, stderr, exitCode: 0 })
    })
  })
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

function objectOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

if (import.meta.main) await main()
