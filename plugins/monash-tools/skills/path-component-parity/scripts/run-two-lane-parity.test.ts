import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, describe, expect, test } from 'bun:test'

import {
  intervalOverlap,
  laneEvidenceComplete,
  parseChildDocument,
  renderCliOutput,
  runTwoLaneParity,
  type RunTwoLaneParityOptions,
  type SpawnedChild,
  TwoLaneRefusal,
  type TwoLaneRunDocument,
  validateTwoLanePlan,
} from './run-two-lane-parity'

const script = resolve(import.meta.dir, 'run-two-lane-parity.ts')
const repoRoot = resolve(import.meta.dir, '../../..')
const driverPath = resolve(import.meta.dir, 'run-scenario-parity.ts')
const portalRoot = resolve(repoRoot, 'packages/portal-ui')

const tempRoots: string[] = []

afterAll(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true })
})

function freshTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'two-lane-parity-'))
  tempRoots.push(root)
  return root
}

// Independent oracle: every literal below is test-owned; never derive from the module.
const CANDIDATE = {
  id: 'candidate',
  component: 'TextAreaField',
  storyId: 'components-forms-atoms-textareafield--path-docs',
  storyFile: 'src/ui/TextArea/TextAreaFieldPathVisualParity.stories.tsx',
  runId: 'textareafield-two-lane-r1',
  browserSession: 'mrds-parity-a',
  storybookSession: 'storybook-portal-ui-6169',
}
const CONTROL = {
  id: 'control',
  component: 'FormPanel',
  storyId: 'components-forms-molecules-formpanel--path-docs',
  runId: 'formpanel-two-lane-r1',
  browserSession: 'mrds-parity-b',
  storybookSession: 'storybook-portal-ui-6170',
}
const LEASES = {
  agent: 'claude',
  thread: 'mrds-two-lane-poc',
  purpose: 'Two-lane concurrency proof',
  slice: 'two-lane-poc',
}

type LaneFixture = typeof CANDIDATE | typeof CONTROL

type PlanInput = {
  contract: string
  schema_version: string
  lanes: unknown[]
  leases?: typeof LEASES
}

function basePlan(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    contract: 'path-component-parity.two-lane-plan',
    schema_version: '1',
    lanes: [{ ...CANDIDATE }, { ...CONTROL }],
    leases: { ...LEASES },
    ...overrides,
  }
}

const DOCTOR_URLS: Record<string, string> = {
  'storybook-portal-ui-6169': 'http://127.0.0.1:6169',
  'storybook-portal-ui-6170': 'http://127.0.0.1:6170',
}

function agentBrowserCommandLine(port: number): string {
  return `/Users/nathanvale/.agent-browser/browsers/chrome-140/Google Chrome for Testing --remote-debugging-port=${port} --user-data-dir=/private/tmp/agent-browser-chrome-0f1e2d3c-4b5a-4c6d-8e7f-${port}`
}

const FOREIGN_CHROME_COMMAND_LINE =
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --remote-debugging-port=9334 --user-data-dir=/Users/nathanvale/Library/Application Support/Google/Chrome'

type BrowserFixture = {
  live: boolean
  cdpPort: number
  pid: number
  commandLine?: string
}

type LaneChildScript = {
  exitCode?: number
  verdictStatus?: 'passed' | 'failed'
  /** Replaces the whole stdout text when set. */
  stdout?: string
  stdoutRunId?: string
  stderr?: string
  delayMs?: number
  neverExits?: boolean
  writeVerdict?: boolean
  verdictFileRunId?: string
  evidence?: Partial<Record<'computedStyle' | 'responsive' | 'screenshots', string>>
}

type HarnessOptions = {
  plan: PlanInput
  tempRoot: string
  planArtifactDirectory?: Record<string, string>
  children?: Record<string, LaneChildScript>
  browsers?: Record<string, BrowserFixture>
  doctorUrls?: Record<string, string>
  doctorThrows?: boolean
  generation?: number
  blockSecondAcquire?: boolean
  releaseFails?: boolean
  closeFails?: boolean
  sessionListMalformed?: boolean
  sessionListFails?: boolean
  digests?: string[]
  delaySecondSpawnUntilFirstExits?: boolean
}

type Call = {
  kind: 'spawn' | 'browser' | 'doctor' | 'tracker' | 'digest'
  args: string[]
}

/** Single owner of every fake used by this suite. Records every call in order. */
function createHarness(options: HarnessOptions) {
  const calls: Call[] = []
  const lanes = options.plan.lanes as LaneFixture[]
  const browsers: Record<string, BrowserFixture> = options.browsers ?? {
    'mrds-parity-a': { live: true, cdpPort: 9333, pid: 4101 },
    'mrds-parity-b': { live: false, cdpPort: 9334, pid: 4102 },
  }
  const opened = new Set<string>()
  const doctorUrls = options.doctorUrls ?? DOCTOR_URLS
  let generation = options.generation ?? 7
  let acquireCount = 0
  const digests = [...(options.digests ?? ['digest-aaa', 'digest-aaa'])]
  let nextPid = 50001
  let executeIndex = 0
  let firstChild: SpawnedChild | null = null

  function laneOf(argv: string[]): LaneFixture {
    const component = argv[argv.indexOf('--component') + 1]
    const lane = lanes.find((candidate) => candidate.component === component)
    if (!lane) throw new Error(`fake harness: unknown lane component ${component}`)
    return lane
  }

  function artifactDirectoryOf(lane: LaneFixture): string {
    return options.planArtifactDirectory?.[lane.id] ?? join(options.tempRoot, lane.runId)
  }

  function verdictDocument(
    lane: LaneFixture,
    evidence: Record<string, string>,
    status: string,
    runId: string,
  ) {
    return {
      contract: 'path-component-parity.scenario-verdict',
      schema_version: '1',
      status,
      component: lane.component,
      story_id: lane.storyId,
      run_id: runId,
      summary: status === 'failed' ? '1 computed-style mismatch' : '3 scenarios passed',
      checks: [],
      recorded: false,
      counts: { scenarios: 3, computedStyleMismatches: status === 'failed' ? 1 : 0 },
      evidence,
      steps: [],
      next_safe_action: 'test-owned next action',
    }
  }

  function planChild(lane: LaneFixture): SpawnedChild {
    const dir = artifactDirectoryOf(lane)
    const document = {
      status: 'ready',
      mode: 'plan',
      plan: {
        component: lane.component,
        storyId: lane.storyId,
        storyFile: 'storyFile' in lane ? lane.storyFile : `src/ui/${lane.component}.tsx`,
        runId: lane.runId,
        artifactDirectory: dir,
        verdictPath: join(dir, 'parity-verdict.json'),
        responsiveReport: join(dir, 'responsive-report.json'),
        measurementEvidence: join(dir, 'computed-style.json'),
        measurementOutput: join(dir, 'computed-style.md'),
        commands: {},
      },
    }
    return {
      pid: nextPid++,
      exited: Promise.resolve(0),
      stdout: Promise.resolve(`${JSON.stringify(document, null, 2)}\n`),
      stderr: Promise.resolve(''),
      kill() {},
    }
  }

  function executeChild(lane: LaneFixture): SpawnedChild {
    const scriptFor = options.children?.[lane.id] ?? {}
    const dir = artifactDirectoryOf(lane)
    mkdirSync(join(dir, 'screenshots'), { recursive: true })
    writeFileSync(join(dir, 'computed-style.json'), '{"deltas":[]}\n')
    writeFileSync(join(dir, 'responsive-report.json'), '{"captures":[]}\n')
    writeFileSync(join(dir, 'screenshots', 'default.png'), 'png')
    const evidence = {
      computedStyle: join(dir, 'computed-style.json'),
      responsive: join(dir, 'responsive-report.json'),
      screenshots: join(dir, 'screenshots'),
      ...scriptFor.evidence,
    }
    const status = scriptFor.verdictStatus ?? 'passed'
    if (scriptFor.writeVerdict !== false) {
      writeFileSync(
        join(dir, 'parity-verdict.json'),
        `${JSON.stringify(
          verdictDocument(
            lane,
            evidence,
            status,
            scriptFor.verdictFileRunId ?? lane.runId,
          ),
          null,
          2,
        )}\n`,
      )
    }
    const stdoutText =
      scriptFor.stdout ??
      `${JSON.stringify(
        verdictDocument(lane, evidence, status, scriptFor.stdoutRunId ?? lane.runId),
        null,
        2,
      )}\n`
    const { exited, kill } = scriptedExit(scriptFor)
    return {
      pid: nextPid++,
      exited,
      stdout: exited.then(() => stdoutText),
      stderr: exited.then(() => scriptFor.stderr ?? ''),
      kill,
    }
  }

  function scriptedExit(scriptFor: LaneChildScript) {
    let resolveExit: (code: number) => void = () => {}
    const exited = new Promise<number>((resolveFn) => {
      resolveExit = resolveFn
    })
    if (!scriptFor.neverExits) {
      setTimeout(() => resolveExit(scriptFor.exitCode ?? 0), scriptFor.delayMs ?? 40)
    }
    return {
      exited,
      kill() {
        resolveExit(137)
      },
    }
  }

  function sessionList() {
    if (options.sessionListFails) throw new Error('fake: daemon unreachable')
    if (options.sessionListMalformed) return { stdout: '{"success":false}\n' }
    const sessions = Object.entries(browsers)
      .filter(([, fixture]) => fixture.live)
      .map(([name]) => name)
    return { stdout: `${JSON.stringify({ success: true, data: { sessions } })}\n` }
  }

  function pidListeningOn(args: string[]) {
    const port = Number(/-iTCP:(\d+)/.exec(args[1] ?? '')?.[1])
    const fixture = Object.values(browsers).find((entry) => entry.cdpPort === port)
    return { stdout: fixture ? `p${fixture.pid}\n` : '' }
  }

  function commandLineOf(args: string[]) {
    const pid = Number(args[3])
    const fixture = Object.values(browsers).find((entry) => entry.pid === pid)
    return {
      stdout: `${fixture?.commandLine ?? agentBrowserCommandLine(fixture?.cdpPort ?? 0)}\n`,
    }
  }

  function sessionVerb(args: string[]) {
    const session = args[1]
    const fixture = browsers[session]
    const verb = args[2]
    if (verb === 'open') {
      opened.add(session)
      return { stdout: '{"success":true}\n' }
    }
    if (verb === 'close') {
      if (options.closeFails) throw new Error('fake: close failed')
      return { stdout: '{"success":true}\n' }
    }
    if (verb === 'get') {
      if (!fixture || (!fixture.live && !opened.has(session))) {
        throw new Error(`fake: no browser for session ${session}`)
      }
      return {
        stdout: `${JSON.stringify({
          success: true,
          data: {
            cdpUrl: `ws://127.0.0.1:${fixture.cdpPort}/devtools/browser/${fixture.pid}`,
          },
        })}\n`,
      }
    }
    throw new Error(`fake harness: unexpected agent-browser verb ${verb}`)
  }

  const harnessOptions: Omit<RunTwoLaneParityOptions, 'plan' | 'execute'> = {
    repoRoot,
    driverPath,
    now: () => Date.now(),
    spawn: async (argv) => {
      calls.push({ kind: 'spawn', args: argv })
      const lane = laneOf(argv)
      if (!argv.includes('--execute')) return planChild(lane)
      const index = executeIndex++
      if (index === 1 && options.delaySecondSpawnUntilFirstExits && firstChild) {
        await firstChild.exited
      }
      const child = executeChild(lane)
      if (index === 0) firstChild = child
      return child
    },
    runCommand: async (command, args) => {
      calls.push({ kind: 'browser', args: [command, ...args] })
      if (command === 'agent-browser' && args[0] === 'session' && args[1] === 'list') {
        return sessionList()
      }
      if (command === 'lsof') return pidListeningOn(args)
      if (command === 'ps') return commandLineOf(args)
      return sessionVerb(args)
    },
    doctorSpawn: (command, args) => {
      calls.push({ kind: 'doctor', args: [command, ...args] })
      if (options.doctorThrows) {
        return { status: 1, stdout: '', stderr: 'fake: Doctor unavailable' }
      }
      const subcommand = args[4]
      if (subcommand === 'sessions') {
        const sessions = Object.entries(doctorUrls).map(([tmux, url]) => ({
          repo_path: portalRoot,
          url,
          port: Number(new URL(url).port),
          tmux_session: tmux,
          start_command: 'pnpm dev:storybook',
          started_at: '2026-09-04T00:00:00.000Z',
        }))
        return {
          status: 0,
          stdout: JSON.stringify({
            ok: true,
            command: 'sessions',
            status: 'ready',
            data: { sessions },
          }),
          stderr: '',
        }
      }
      const url = args[args.indexOf('--url') + 1]
      return {
        status: 0,
        stdout: JSON.stringify({
          ok: true,
          status: 'ready',
          data: {
            session: {
              url,
              manager_reachable: true,
              storybook_manifests_reachable: true,
            },
          },
        }),
        stderr: '',
      }
    },
    trackerCommand: async (args) => {
      calls.push({ kind: 'tracker', args })
      const subcommand = args[1]
      if (subcommand === 'work-leases') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            status: 'ready',
            data: { generation, maxConcurrentWorkLeases: 2, leases: [] },
          }),
          stderr: '',
        }
      }
      const expected = Number(args[args.indexOf('--expected-generation') + 1])
      if (expected !== generation) {
        return {
          exitCode: 20,
          stdout: JSON.stringify({
            ok: false,
            status: 'blocked',
            data: { reason: 'generation_conflict' },
          }),
          stderr: '',
        }
      }
      const component = args[args.indexOf('--component') + 1]
      if (subcommand === 'work-lease-acquire') {
        acquireCount += 1
        if (options.blockSecondAcquire && acquireCount === 2) {
          return {
            exitCode: 20,
            stdout: JSON.stringify({
              ok: false,
              status: 'blocked',
              data: { reason: 'work_lease_capacity_reached' },
            }),
            stderr: '',
          }
        }
        generation += 1
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            status: 'executed',
            data: {
              generation,
              lease: {
                componentId: component,
                slice: args[args.indexOf('--slice') + 1],
                runId: args[args.indexOf('--run-id') + 1],
                agent: args[args.indexOf('--agent') + 1],
                thread: args[args.indexOf('--thread') + 1],
                token: `tok-${component}`,
                leaseGeneration: 1,
              },
            },
          }),
          stderr: '',
        }
      }
      if (subcommand === 'work-lease-release') {
        if (options.releaseFails) {
          return {
            exitCode: 20,
            stdout: JSON.stringify({
              ok: false,
              status: 'blocked',
              data: { reason: 'lease_token_mismatch' },
            }),
            stderr: '',
          }
        }
        generation += 1
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            status: 'executed',
            data: { generation, lease: null },
          }),
          stderr: '',
        }
      }
      throw new Error(`fake harness: unexpected tracker subcommand ${subcommand}`)
    },
    digest: async () => {
      calls.push({ kind: 'digest', args: [] })
      return digests.shift() ?? 'digest-exhausted'
    },
  }

  return {
    calls,
    options: harnessOptions,
    browserCalls: () =>
      calls.filter((call) => call.kind === 'browser').map((c) => c.args),
    trackerCalls: () =>
      calls.filter((call) => call.kind === 'tracker').map((c) => c.args),
    spawnCalls: () => calls.filter((call) => call.kind === 'spawn').map((c) => c.args),
    executeSpawns: () =>
      calls
        .filter((call) => call.kind === 'spawn' && call.args.includes('--execute'))
        .map((c) => c.args),
  }
}

async function run(
  planInput: PlanInput,
  harnessOptions: Omit<HarnessOptions, 'plan' | 'tempRoot'> = {},
  runOptions: { execute?: boolean; childTimeoutMs?: number } = {},
) {
  const tempRoot = freshTempRoot()
  const harness = createHarness({ plan: planInput, tempRoot, ...harnessOptions })
  const result = await runTwoLaneParity({
    ...harness.options,
    plan: planInput,
    execute: runOptions.execute ?? true,
    childTimeoutMs: runOptions.childTimeoutMs,
  })
  return { result, harness, tempRoot }
}

function check(document: TwoLaneRunDocument, id: string) {
  const found = document.checks.find((entry) => entry.id === id)
  if (!found)
    throw new Error(`check ${id} missing from ${JSON.stringify(document.checks)}`)
  return found
}

const CANDIDATE_EXECUTE_ARGV = [
  'bun',
  driverPath,
  '--component',
  'TextAreaField',
  '--story-id',
  'components-forms-atoms-textareafield--path-docs',
  '--story-file',
  'src/ui/TextArea/TextAreaFieldPathVisualParity.stories.tsx',
  '--run-id',
  'textareafield-two-lane-r1',
  '--browser-session',
  'mrds-parity-a',
  '--storybook-session',
  'storybook-portal-ui-6169',
  '--execute',
  '--evidence-only',
  '--json',
]
const CONTROL_EXECUTE_ARGV = [
  'bun',
  driverPath,
  '--component',
  'FormPanel',
  '--story-id',
  'components-forms-molecules-formpanel--path-docs',
  '--run-id',
  'formpanel-two-lane-r1',
  '--browser-session',
  'mrds-parity-b',
  '--storybook-session',
  'storybook-portal-ui-6170',
  '--execute',
  '--evidence-only',
  '--json',
]
const CANDIDATE_PLAN_ARGV = [
  'bun',
  driverPath,
  '--component',
  'TextAreaField',
  '--story-id',
  'components-forms-atoms-textareafield--path-docs',
  '--story-file',
  'src/ui/TextArea/TextAreaFieldPathVisualParity.stories.tsx',
  '--run-id',
  'textareafield-two-lane-r1',
  '--json',
]

describe('validateTwoLanePlan', () => {
  const refusals: Array<{ name: string; plan: PlanInput; axis: RegExp }> = [
    {
      name: 'wrong contract',
      plan: basePlan({ contract: 'path-component-parity.scenario-verdict' }),
      axis: /contract/,
    },
    {
      name: 'one lane',
      plan: basePlan({ lanes: [{ ...CANDIDATE }] }),
      axis: /exactly two lanes/,
    },
    {
      name: 'three lanes',
      plan: basePlan({
        lanes: [
          { ...CANDIDATE },
          { ...CONTROL },
          { ...CONTROL, id: 'third', component: 'Select', runId: 'select-r1' },
        ],
      }),
      axis: /exactly two lanes/,
    },
    {
      name: 'duplicate id',
      plan: basePlan({ lanes: [{ ...CANDIDATE }, { ...CONTROL, id: 'candidate' }] }),
      axis: /distinct id/,
    },
    {
      name: 'duplicate component',
      plan: basePlan({
        lanes: [{ ...CANDIDATE }, { ...CONTROL, component: 'TextAreaField' }],
      }),
      axis: /distinct component/,
    },
    {
      name: 'duplicate runId',
      plan: basePlan({
        lanes: [{ ...CANDIDATE }, { ...CONTROL, runId: 'textareafield-two-lane-r1' }],
      }),
      axis: /distinct runId/,
    },
    {
      name: 'duplicate browserSession',
      plan: basePlan({
        lanes: [{ ...CANDIDATE }, { ...CONTROL, browserSession: 'mrds-parity-a' }],
      }),
      axis: /distinct browserSession/,
    },
    {
      name: 'duplicate storybookSession',
      plan: basePlan({
        lanes: [
          { ...CANDIDATE },
          { ...CONTROL, storybookSession: 'storybook-portal-ui-6169' },
        ],
      }),
      axis: /distinct storybookSession/,
    },
    {
      name: 'default browser session',
      plan: basePlan({
        lanes: [{ ...CANDIDATE }, { ...CONTROL, browserSession: 'default' }],
      }),
      axis: /browserSession.*default/,
    },
    {
      name: 'unsafe runId',
      plan: basePlan({ lanes: [{ ...CANDIDATE }, { ...CONTROL, runId: '../escape' }] }),
      axis: /runId/,
    },
    {
      name: 'empty storybookSession',
      plan: basePlan({ lanes: [{ ...CANDIDATE }, { ...CONTROL, storybookSession: '' }] }),
      axis: /storybookSession/,
    },
    {
      name: 'wrong schema_version',
      plan: basePlan({ schema_version: '2' }),
      axis: /schema_version/,
    },
  ]

  for (const refusal of refusals) {
    test(`refuses ${refusal.name} with exit 2 and no command`, async () => {
      expect(() => validateTwoLanePlan(refusal.plan)).toThrow(TwoLaneRefusal)
      let caught: unknown
      try {
        validateTwoLanePlan(refusal.plan)
      } catch (error) {
        caught = error
      }
      expect((caught as TwoLaneRefusal).exitCode).toBe(2)
      expect((caught as TwoLaneRefusal).message).toMatch(refusal.axis)

      const { result, harness } = await run(refusal.plan)
      expect(result.exitCode).toBe(2)
      expect(result.refusal).toMatch(refusal.axis)
      expect(result.document.status).toBe('failed')
      expect(harness.calls).toEqual([])
    })
  }

  test('accepts the base plan and optional fields', () => {
    const plan = validateTwoLanePlan(basePlan())
    expect(plan.lanes).toHaveLength(2)
    expect(plan.lanes[0].storyFile).toBe(CANDIDATE.storyFile)
    expect(plan.lanes[1].storyFile).toBeUndefined()
    expect(plan.leases?.slice).toBe('two-lane-poc')

    const withoutLeases = validateTwoLanePlan(basePlan({ leases: undefined }))
    expect(withoutLeases.leases).toBeUndefined()
  })
})

describe('driver plan-mode identity', () => {
  test('plan-only mode runs both driver plans, checks distinctness, and projects argv', async () => {
    const { result, harness, tempRoot } = await run(basePlan(), {}, { execute: false })

    expect(result.exitCode).toBe(0)
    expect(result.refusal).toBeNull()
    expect(result.document.mode).toBe('plan')
    expect(result.document.status).toBe('ready')
    expect(harness.spawnCalls()).toEqual([
      CANDIDATE_PLAN_ARGV,
      [
        'bun',
        driverPath,
        '--component',
        'FormPanel',
        '--story-id',
        'components-forms-molecules-formpanel--path-docs',
        '--run-id',
        'formpanel-two-lane-r1',
        '--json',
      ],
    ])
    expect(harness.browserCalls()).toEqual([])
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.calls.filter((call) => call.kind === 'doctor')).toEqual([])
    expect(result.document.lanes[0].artifact_directory).toBe(
      join(tempRoot, 'textareafield-two-lane-r1'),
    )
    expect(result.document.lanes[0].verdict_path).toBe(
      join(tempRoot, 'textareafield-two-lane-r1', 'parity-verdict.json'),
    )
    expect(result.document.lanes[0].child?.argv).toEqual(CANDIDATE_EXECUTE_ARGV)
    expect(result.document.lanes[1].child?.argv).toEqual(CONTROL_EXECUTE_ARGV)
    expect(result.document.lanes[0].child?.pid).toBeNull()
    expect(result.document.source_closure).toBeNull()
    expect(result.document.checks.every((entry) => entry.ok)).toBe(true)
  })

  test('refuses a duplicate artifactDirectory before any live resource', async () => {
    const shared = join(freshTempRoot(), 'shared')
    const { result, harness } = await run(basePlan(), {
      planArtifactDirectory: { candidate: shared, control: shared },
    })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/artifactDirectory/)
    expect(harness.spawnCalls()).toHaveLength(2)
    expect(harness.browserCalls()).toEqual([])
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.calls.filter((call) => call.kind === 'doctor')).toEqual([])
  })

  test('refuses a pre-existing verdictPath (spent run id)', async () => {
    const tempRoot = freshTempRoot()
    const spent = join(tempRoot, 'formpanel-two-lane-r1')
    mkdirSync(spent, { recursive: true })
    writeFileSync(join(spent, 'parity-verdict.json'), '{}\n')
    const harness = createHarness({ plan: basePlan(), tempRoot })
    const result = await runTwoLaneParity({
      ...harness.options,
      plan: basePlan(),
      execute: true,
    })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/verdict/)
    expect(result.refusal).toContain('formpanel-two-lane-r1')
    expect(harness.browserCalls()).toEqual([])
    expect(harness.trackerCalls()).toEqual([])
  })
})

describe('Storybook Doctor identity', () => {
  test('refuses when both lanes resolve to the same Storybook url', async () => {
    const { result, harness } = await run(basePlan(), {
      doctorUrls: {
        'storybook-portal-ui-6169': 'http://127.0.0.1:6169',
        'storybook-portal-ui-6170': 'http://127.0.0.1:6169',
      },
    })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/Storybook/)
    expect(result.refusal).toMatch(/url/)
    expect(harness.browserCalls()).toEqual([])
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.executeSpawns()).toEqual([])
  })

  test('a Doctor throw refuses with exit 2 before any browser command', async () => {
    const { result, harness } = await run(basePlan(), { doctorThrows: true })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/Storybook Doctor/)
    const kinds = harness.calls.map((call) => call.kind)
    expect(kinds).toContain('doctor')
    expect(kinds).not.toContain('browser')
    expect(kinds).not.toContain('tracker')
    expect(harness.executeSpawns()).toEqual([])
    expect(result.document.lanes[0].storybook).toBeNull()
  })
})

describe('browser custody', () => {
  test('caller-owned sessions are never opened or closed; invocation sessions are opened and closed', async () => {
    const { result, harness } = await run(basePlan())

    expect(result.exitCode).toBe(0)
    const browserCalls = harness.browserCalls()
    expect(browserCalls).not.toContainEqual([
      'agent-browser',
      '--session',
      'mrds-parity-a',
      'open',
      'http://127.0.0.1:6169',
    ])
    expect(browserCalls).toContainEqual([
      'agent-browser',
      '--session',
      'mrds-parity-b',
      'open',
      'http://127.0.0.1:6170',
    ])
    const closes = browserCalls.filter((call) => call.includes('close'))
    expect(closes).toEqual([['agent-browser', '--session', 'mrds-parity-b', 'close']])
    expect(browserCalls.some((call) => call.includes('--all'))).toBe(false)

    // Ownership comes from one non-launching inventory read, before any probe.
    const listCalls = browserCalls.filter((call) => call[1] === 'session')
    expect(listCalls).toEqual([['agent-browser', 'session', 'list', '--json']])
    expect(browserCalls[0]).toEqual(['agent-browser', 'session', 'list', '--json'])
    const firstProbe = browserCalls.findIndex(
      (call) => call[3] === 'get' || call[3] === 'open',
    )
    expect(firstProbe).toBeGreaterThan(0)
    expect(check(result.document, 'lane-candidate-browser-ownership').detail).toContain(
      'caller-owned (listed',
    )
    expect(check(result.document, 'lane-control-browser-ownership').detail).toContain(
      'invocation-owned (absent',
    )

    const openIndex = browserCalls.findIndex((call) => call[3] === 'open')
    const verifyIndex = browserCalls.findIndex(
      (call, index) =>
        index > openIndex &&
        call[1] === '--session' &&
        call[2] === 'mrds-parity-b' &&
        call[3] === 'get',
    )
    expect(verifyIndex).toBeGreaterThan(openIndex)

    expect(result.document.lanes[0].browser).toEqual({
      session: 'mrds-parity-a',
      ownership: 'caller',
      cdp_port: 9333,
      browser_pid: 4101,
      user_data_dir: '/private/tmp/agent-browser-chrome-0f1e2d3c-4b5a-4c6d-8e7f-9333',
    })
    expect(result.document.lanes[1].browser?.ownership).toBe('invocation')
    expect(result.document.lanes[1].browser?.cdp_port).toBe(9334)
    expect(result.document.cleanup).toEqual({
      browser_sessions_closed: ['mrds-parity-b'],
      browser_sessions_left: ['mrds-parity-a'],
      doctor_sessions_left: ['storybook-portal-ui-6169', 'storybook-portal-ui-6170'],
    })
  })

  test('a caller-owned foreign browser is refused, never launched, never closed', async () => {
    const { result, harness } = await run(basePlan(), {
      browsers: {
        'mrds-parity-a': { live: true, cdpPort: 9333, pid: 4101 },
        'mrds-parity-b': {
          live: true,
          cdpPort: 9334,
          pid: 4102,
          commandLine: FOREIGN_CHROME_COMMAND_LINE,
        },
      },
    })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/not an agent-browser managed executable/)
    const browserCalls = harness.browserCalls()
    expect(browserCalls.some((call) => call[3] === 'open')).toBe(false)
    expect(browserCalls.some((call) => call[3] === 'close')).toBe(false)
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.executeSpawns()).toEqual([])
    expect(result.document.cleanup.browser_sessions_closed).toEqual([])
  })

  async function runRefusedSessionList(
    harnessOptions: Omit<HarnessOptions, 'plan' | 'tempRoot'>,
    refusal: RegExp,
  ) {
    const { result, harness } = await run(basePlan(), harnessOptions)

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(refusal)
    expect(harness.browserCalls()).toEqual([
      ['agent-browser', 'session', 'list', '--json'],
    ])
    return { result, harness }
  }

  test('a malformed session list envelope refuses with exit 2 before any open', async () => {
    const { result, harness } = await runRefusedSessionList(
      { sessionListMalformed: true },
      /session list/,
    )

    expect(check(result.document, 'browser-session-list').ok).toBe(false)
    expect(result.document.cleanup.browser_sessions_closed).toEqual([])
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.executeSpawns()).toEqual([])
  })

  test('a failing session list command refuses with exit 2 before any open', async () => {
    const { harness } = await runRefusedSessionList(
      { sessionListFails: true },
      /daemon unreachable/,
    )

    expect(harness.executeSpawns()).toEqual([])
  })

  test('same cdpPort across lanes refuses, closes the invocation session, leaves the caller session', async () => {
    const { result, harness } = await run(basePlan(), {
      browsers: {
        'mrds-parity-a': { live: true, cdpPort: 9333, pid: 4101 },
        'mrds-parity-b': { live: false, cdpPort: 9333, pid: 4101 },
      },
    })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/cdpPort/)
    const closes = harness.browserCalls().filter((call) => call[3] === 'close')
    expect(closes).toEqual([['agent-browser', '--session', 'mrds-parity-b', 'close']])
    expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
    expect(result.document.cleanup.browser_sessions_left).toEqual(['mrds-parity-a'])
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.executeSpawns()).toEqual([])
  })
})

describe('work leases', () => {
  const ACQUIRE_CANDIDATE = [
    'component',
    'work-lease-acquire',
    '--component',
    'TextAreaField',
    '--slice',
    'two-lane-poc',
    '--run-id',
    'textareafield-two-lane-r1',
    '--agent',
    'claude',
    '--thread',
    'mrds-two-lane-poc',
    '--purpose',
    'Two-lane concurrency proof',
    '--expected-generation',
    '7',
    '--execute',
    '--json',
  ]
  const ACQUIRE_CONTROL = [
    'component',
    'work-lease-acquire',
    '--component',
    'FormPanel',
    '--slice',
    'two-lane-poc',
    '--run-id',
    'formpanel-two-lane-r1',
    '--agent',
    'claude',
    '--thread',
    'mrds-two-lane-poc',
    '--purpose',
    'Two-lane concurrency proof',
    '--expected-generation',
    '8',
    '--execute',
    '--json',
  ]
  const READ = ['component', 'work-leases', '--json']
  const RELEASE_CONTROL = [
    'component',
    'work-lease-release',
    '--component',
    'FormPanel',
    '--run-id',
    'formpanel-two-lane-r1',
    '--agent',
    'claude',
    '--thread',
    'mrds-two-lane-poc',
    '--token',
    'tok-FormPanel',
    '--lease-generation',
    '1',
    '--expected-generation',
    '9',
    '--execute',
    '--json',
  ]
  const RELEASE_CANDIDATE = [
    'component',
    'work-lease-release',
    '--component',
    'TextAreaField',
    '--run-id',
    'textareafield-two-lane-r1',
    '--agent',
    'claude',
    '--thread',
    'mrds-two-lane-poc',
    '--token',
    'tok-TextAreaField',
    '--lease-generation',
    '1',
    '--expected-generation',
    '10',
    '--execute',
    '--json',
  ]

  test('acquires sequentially with generations G then G+1 and releases in reverse with fresh reads', async () => {
    const { result, harness } = await run(basePlan())

    expect(result.exitCode).toBe(0)
    expect(harness.trackerCalls()).toEqual([
      READ,
      ACQUIRE_CANDIDATE,
      ACQUIRE_CONTROL,
      READ,
      RELEASE_CONTROL,
      READ,
      RELEASE_CANDIDATE,
    ])
    expect(result.document.leases).toEqual({
      enabled: true,
      generation_before: 7,
      generation_after: 11,
      acquired: ['TextAreaField', 'FormPanel'],
      released: ['FormPanel', 'TextAreaField'],
    })
    expect(result.document.lanes[0].lease).toEqual({
      token: '<redacted>',
      lease_generation: 1,
    })
    expect(JSON.stringify(result.document)).not.toContain('tok-')
    expect(check(result.document, 'cleanup-lease-release-FormPanel').ok).toBe(true)
    expect(check(result.document, 'cleanup-lease-release-TextAreaField').ok).toBe(true)
  })

  test('a blocked second acquire releases the first lease, exits 2, and spawns no child', async () => {
    const { result, harness } = await run(basePlan(), { blockSecondAcquire: true })

    expect(result.exitCode).toBe(2)
    expect(result.refusal).toMatch(/work_lease_capacity_reached/)
    expect(harness.trackerCalls()).toEqual([
      READ,
      ACQUIRE_CANDIDATE,
      ACQUIRE_CONTROL,
      READ,
      [
        'component',
        'work-lease-release',
        '--component',
        'TextAreaField',
        '--run-id',
        'textareafield-two-lane-r1',
        '--agent',
        'claude',
        '--thread',
        'mrds-two-lane-poc',
        '--token',
        'tok-TextAreaField',
        '--lease-generation',
        '1',
        '--expected-generation',
        '8',
        '--execute',
        '--json',
      ],
    ])
    expect(harness.executeSpawns()).toEqual([])
    expect(result.document.leases.acquired).toEqual(['TextAreaField'])
    expect(result.document.leases.released).toEqual(['TextAreaField'])
    expect(JSON.stringify(result.document)).not.toContain('tok-')
    expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
  })

  test('a release failure is recorded as a failed cleanup check and fails the run', async () => {
    const { result } = await run(basePlan(), { releaseFails: true })

    expect(result.exitCode).toBe(1)
    expect(result.document.status).toBe('failed')
    expect(check(result.document, 'cleanup-lease-release-FormPanel').ok).toBe(false)
    expect(result.document.leases.released).toEqual([])
  })

  test('a plan without leases performs no tracker command', async () => {
    const { result, harness } = await run(basePlan({ leases: undefined }))

    expect(result.exitCode).toBe(0)
    expect(harness.trackerCalls()).toEqual([])
    expect(result.document.leases).toEqual({
      enabled: false,
      generation_before: null,
      generation_after: null,
      acquired: [],
      released: [],
    })
    expect(result.document.lanes[0].lease).toBeNull()
  })
})

describe('children', () => {
  test('happy path: both lanes complete, overlapped, exit 0', async () => {
    const { result, harness } = await run(basePlan())

    expect(result.refusal).toBeNull()
    expect(result.exitCode).toBe(0)
    expect(result.document.contract).toBe('path-component-parity.two-lane-run')
    expect(result.document.schema_version).toBe('1')
    expect(result.document.mode).toBe('execute')
    expect(result.document.status).toBe('complete')
    expect(harness.executeSpawns()).toEqual([
      CANDIDATE_EXECUTE_ARGV,
      CONTROL_EXECUTE_ARGV,
    ])
    expect(result.document.concurrency.overlapped).toBe(true)
    expect(result.document.concurrency.overlap_ms).toBeGreaterThan(0)
    expect(typeof result.document.concurrency.both_alive_observed_at).toBe('string')
    expect(result.document.lanes.map((lane) => lane.verdict?.status)).toEqual([
      'passed',
      'passed',
    ])
    expect(result.document.lanes[0].child?.exit_code).toBe(0)
    expect(result.document.lanes[0].child?.timed_out).toBe(false)
    expect(result.document.lanes[0].storybook).toEqual({
      tmux_session: 'storybook-portal-ui-6169',
      url: 'http://127.0.0.1:6169',
      started_at: '2026-09-04T00:00:00.000Z',
    })
    expect(result.document.source_closure).toEqual({
      before: 'digest-aaa',
      after: 'digest-aaa',
      frozen: true,
    })
    expect(result.document.checks.filter((entry) => !entry.ok)).toEqual([])
    expect(result.document.next_safe_action).toBe(
      'Record each verdict sequentially through component parity-record after leases are released.',
    )
    expect(harness.calls.filter((call) => call.kind === 'digest')).toHaveLength(2)

    // Doctor is read-only here: sessions and doctor only, never start or close.
    const doctorSubcommands = harness.calls
      .filter((call) => call.kind === 'doctor')
      .map((call) => call.args[5])
    expect(doctorSubcommands).toEqual(['sessions', 'doctor', 'sessions', 'doctor'])
  })

  test('a complete failed verdict on exit 3 is a complete run with runner exit 3', async () => {
    const { result } = await run(basePlan(), {
      children: { control: { exitCode: 3, verdictStatus: 'failed' } },
    })

    expect(result.exitCode).toBe(3)
    expect(result.document.status).toBe('complete')
    expect(result.document.lanes[1].verdict?.status).toBe('failed')
    expect(result.document.lanes[1].child?.exit_code).toBe(3)
    expect(result.document.checks.filter((entry) => !entry.ok)).toEqual([])
    expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
    expect(result.document.leases.released).toEqual(['FormPanel', 'TextAreaField'])
  })

  const failures: Array<{
    name: string
    children: Record<string, LaneChildScript>
    failedCheck: string
  }> = [
    {
      name: 'exit 3 with empty stdout (incomplete evidence)',
      children: { control: { exitCode: 3, stdout: '' } },
      failedCheck: 'lane-control-child-document',
    },
    {
      name: 'exit 2 refusal',
      children: { control: { exitCode: 2, stdout: '' } },
      failedCheck: 'lane-control-child-exit',
    },
    {
      name: 'exit 3 with a passed verdict (inconsistent)',
      children: { control: { exitCode: 3, verdictStatus: 'passed' } },
      failedCheck: 'lane-control-child-exit',
    },
    {
      name: 'exit 0 with a failed verdict (inconsistent)',
      children: { control: { exitCode: 0, verdictStatus: 'failed' } },
      failedCheck: 'lane-control-child-exit',
    },
    {
      name: 'concatenated JSON documents',
      children: {
        control: {
          stdout:
            '{"contract":"path-component-parity.scenario-verdict"}\n{"contract":"path-component-parity.scenario-verdict"}\n',
        },
      },
      failedCheck: 'lane-control-child-document',
    },
    {
      name: 'run_id mismatch on stdout',
      children: { control: { stdoutRunId: 'formpanel-two-lane-r0' } },
      failedCheck: 'lane-control-child-document',
    },
    {
      name: 'non-empty stderr with exit 0',
      children: { control: { stderr: 'path-component-parity-loop: warning\n' } },
      failedCheck: 'lane-control-child-stderr',
    },
    {
      name: 'missing verdict file',
      children: { control: { writeVerdict: false } },
      failedCheck: 'lane-control-evidence-complete',
    },
    {
      name: 'verdict file run_id mismatch',
      children: { control: { verdictFileRunId: 'formpanel-two-lane-r0' } },
      failedCheck: 'lane-control-evidence-complete',
    },
  ]

  for (const failure of failures) {
    test(`fails closed on ${failure.name} and still cleans up`, async () => {
      const { result } = await run(basePlan(), { children: failure.children })

      expect(result.exitCode).toBe(1)
      expect(result.refusal).toBeNull()
      expect(result.document.status).toBe('failed')
      expect(check(result.document, failure.failedCheck).ok).toBe(false)
      expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
      expect(result.document.leases.released).toEqual(['FormPanel', 'TextAreaField'])
      expect(check(result.document, 'lane-candidate-evidence-complete').ok).toBe(true)
    })
  }

  test('evidence inside the other lane directory fails the lane', async () => {
    const tempRoot = freshTempRoot()
    const plan = basePlan()
    const harness = createHarness({
      plan,
      tempRoot,
      children: {
        control: {
          evidence: {
            computedStyle: join(
              tempRoot,
              'textareafield-two-lane-r1',
              'computed-style.json',
            ),
          },
        },
      },
    })
    const result = await runTwoLaneParity({ ...harness.options, plan, execute: true })

    expect(result.exitCode).toBe(1)
    expect(result.document.status).toBe('failed')
    const failed = check(result.document, 'lane-control-evidence-complete')
    expect(failed.ok).toBe(false)
    expect(failed.detail).toMatch(/computedStyle/)
    expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
    expect(result.document.leases.released).toEqual(['FormPanel', 'TextAreaField'])
  })

  test('evidence outside every lane directory fails the lane', async () => {
    const tempRoot = freshTempRoot()
    const outside = join(tempRoot, 'elsewhere', 'responsive-report.json')
    mkdirSync(join(tempRoot, 'elsewhere'), { recursive: true })
    writeFileSync(outside, '{}\n')
    const plan = basePlan()
    const harness = createHarness({
      plan,
      tempRoot,
      children: { candidate: { evidence: { responsive: outside } } },
    })
    const result = await runTwoLaneParity({ ...harness.options, plan, execute: true })

    expect(result.exitCode).toBe(1)
    const failed = check(result.document, 'lane-candidate-evidence-complete')
    expect(failed.ok).toBe(false)
    expect(failed.detail).toMatch(/responsive/)
  })
})

describe('overlap', () => {
  test('intervalOverlap reports overlapping and disjoint intervals', () => {
    expect(
      intervalOverlap({ startedAt: 100, endedAt: 200 }, { startedAt: 150, endedAt: 260 }),
    ).toEqual({ overlapped: true, overlapMs: 50 })
    expect(
      intervalOverlap({ startedAt: 100, endedAt: 200 }, { startedAt: 200, endedAt: 260 }),
    ).toEqual({ overlapped: false, overlapMs: 0 })
    expect(
      intervalOverlap({ startedAt: 300, endedAt: 400 }, { startedAt: 100, endedAt: 200 }),
    ).toEqual({ overlapped: false, overlapMs: 0 })
  })

  test('children with real short delays overlap', async () => {
    const { result } = await run(basePlan(), {
      children: { candidate: { delayMs: 40 }, control: { delayMs: 40 } },
    })

    expect(result.document.concurrency.overlapped).toBe(true)
    expect(result.document.concurrency.overlap_ms).toBeGreaterThan(0)
    expect(check(result.document, 'children-overlapped').ok).toBe(true)
  })

  test('a second child that starts after the first exited fails the overlap check', async () => {
    const { result } = await run(basePlan(), {
      delaySecondSpawnUntilFirstExits: true,
      children: { candidate: { delayMs: 20 }, control: { delayMs: 20 } },
    })

    expect(result.exitCode).toBe(1)
    expect(result.document.status).toBe('failed')
    expect(result.document.concurrency.overlapped).toBe(false)
    expect(result.document.concurrency.overlap_ms).toBe(0)
    expect(result.document.concurrency.both_alive_observed_at).toBeNull()
    expect(check(result.document, 'children-overlapped').ok).toBe(false)
    expect(check(result.document, 'lane-candidate-evidence-complete').ok).toBe(true)
    expect(check(result.document, 'lane-control-evidence-complete').ok).toBe(true)
  })
})

describe('source identity', () => {
  test('a digest change across the run fails source-closure-frozen', async () => {
    const { result } = await run(basePlan(), { digests: ['digest-aaa', 'digest-bbb'] })

    expect(result.exitCode).toBe(1)
    expect(result.document.status).toBe('failed')
    expect(result.document.source_closure).toEqual({
      before: 'digest-aaa',
      after: 'digest-bbb',
      frozen: false,
    })
    expect(check(result.document, 'source-closure-frozen').ok).toBe(false)
    expect(result.document.leases.released).toEqual(['FormPanel', 'TextAreaField'])
  })
})

describe('timeout', () => {
  test('a child that never exits is killed after childTimeoutMs and the other lane is still collected', async () => {
    const { result } = await run(
      basePlan(),
      { children: { candidate: { neverExits: true }, control: { delayMs: 20 } } },
      { childTimeoutMs: 60 },
    )

    expect(result.exitCode).toBe(1)
    expect(result.document.status).toBe('failed')
    expect(result.document.lanes[0].child?.timed_out).toBe(true)
    expect(check(result.document, 'lane-candidate-child-exit').ok).toBe(false)
    expect(check(result.document, 'lane-candidate-child-exit').detail).toMatch(
      /timed out/,
    )
    expect(result.document.lanes[1].child?.timed_out).toBe(false)
    expect(result.document.lanes[1].verdict?.status).toBe('passed')
    expect(check(result.document, 'lane-control-evidence-complete').ok).toBe(true)
    expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
    expect(result.document.leases.released).toEqual(['FormPanel', 'TextAreaField'])
  })
})

describe('cleanup', () => {
  test('a browser close failure is a failed cleanup check', async () => {
    const { result } = await run(basePlan(), { closeFails: true })

    expect(result.exitCode).toBe(1)
    expect(result.document.status).toBe('failed')
    expect(check(result.document, 'cleanup-browser-close-mrds-parity-b').ok).toBe(false)
    expect(result.document.cleanup.browser_sessions_closed).toEqual([])
    expect(result.document.cleanup.browser_sessions_left).toEqual([
      'mrds-parity-a',
      'mrds-parity-b',
    ])
  })
})

describe('CLI output policy', () => {
  test('a pre-execution refusal prints no document', async () => {
    const { result } = await run(basePlan({ contract: 'wrong.contract' }))

    expect(result.executionStarted).toBe(false)
    expect(renderCliOutput(result, { json: false, execute: true })).toEqual({
      stdout: '',
      stderr: `run-two-lane-parity: ${result.refusal}\n`,
      exitCode: 2,
    })
  })

  test('a post-mutation refusal prints the run document with its cleanup checks', async () => {
    const { result } = await run(basePlan(), {
      browsers: {
        'mrds-parity-a': { live: true, cdpPort: 9333, pid: 4101 },
        'mrds-parity-b': { live: false, cdpPort: 9333, pid: 4101 },
      },
    })

    expect(result.executionStarted).toBe(true)
    expect(result.exitCode).toBe(2)
    const output = renderCliOutput(result, { json: false, execute: true })
    expect(output.exitCode).toBe(2)
    expect(output.stderr.split('\n').filter(Boolean)).toHaveLength(1)
    expect(output.stderr).toMatch(/^run-two-lane-parity: .*cdpPort/)
    const printed = JSON.parse(output.stdout) as TwoLaneRunDocument
    expect(printed.contract).toBe('path-component-parity.two-lane-run')
    expect(printed.status).toBe('failed')
    expect(check(printed, 'cleanup-browser-close-mrds-parity-b').ok).toBe(true)
    expect(printed.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
  })

  test('a post-mutation refusal with a failed lease release exits 1', async () => {
    const { result } = await run(basePlan(), {
      blockSecondAcquire: true,
      releaseFails: true,
    })

    expect(result.executionStarted).toBe(true)
    expect(result.refusal).toMatch(/work_lease_capacity_reached/)
    expect(result.exitCode).toBe(1)
    expect(check(result.document, 'cleanup-lease-release-TextAreaField').ok).toBe(false)
    expect(result.document.leases.acquired).toEqual(['TextAreaField'])
    expect(result.document.leases.released).toEqual([])
    const output = renderCliOutput(result, { json: true, execute: true })
    expect(output.exitCode).toBe(1)
    expect(JSON.parse(output.stdout).status).toBe('failed')
    expect(output.stderr).toMatch(/^run-two-lane-parity: /)
    expect(JSON.stringify(result.document)).not.toContain('tok-')
  })
})

describe('pure helpers', () => {
  test('parseChildDocument accepts exactly one JSON object', () => {
    expect(parseChildDocument('{"a":1}\n')).toEqual({ ok: true, document: { a: 1 } })
    expect(parseChildDocument('').ok).toBe(false)
    expect(parseChildDocument('{"a":1}\n{"a":2}\n').ok).toBe(false)
    expect(parseChildDocument('[1]').ok).toBe(false)
    expect(parseChildDocument('not json').ok).toBe(false)
  })

  test('laneEvidenceComplete requires the verdict file and contained evidence paths', async () => {
    const tempRoot = freshTempRoot()
    const laneDir = join(tempRoot, 'lane-a')
    const otherDir = join(tempRoot, 'lane-b')
    mkdirSync(join(laneDir, 'screenshots'), { recursive: true })
    mkdirSync(otherDir, { recursive: true })
    writeFileSync(join(laneDir, 'computed-style.json'), '{}\n')
    writeFileSync(join(laneDir, 'responsive-report.json'), '{}\n')
    const document = {
      run_id: 'lane-a-r1',
      component: 'Select',
      evidence: {
        computedStyle: join(laneDir, 'computed-style.json'),
        responsive: join(laneDir, 'responsive-report.json'),
        screenshots: join(laneDir, 'screenshots'),
      },
    }
    writeFileSync(
      join(laneDir, 'parity-verdict.json'),
      `${JSON.stringify({ run_id: 'lane-a-r1', component: 'Select' })}\n`,
    )

    const complete = await laneEvidenceComplete({
      document,
      verdictPath: join(laneDir, 'parity-verdict.json'),
      artifactDirectory: laneDir,
      otherArtifactDirectory: otherDir,
    })
    expect(complete).toEqual({ ok: true, detail: '3 evidence paths inside lane-a' })

    const nullComputedStyle = await laneEvidenceComplete({
      document: { ...document, evidence: { ...document.evidence, computedStyle: null } },
      verdictPath: join(laneDir, 'parity-verdict.json'),
      artifactDirectory: laneDir,
      otherArtifactDirectory: otherDir,
    })
    expect(nullComputedStyle.ok).toBe(true)

    const missingScreenshots = await laneEvidenceComplete({
      document: {
        ...document,
        evidence: { ...document.evidence, screenshots: join(laneDir, 'missing') },
      },
      verdictPath: join(laneDir, 'parity-verdict.json'),
      artifactDirectory: laneDir,
      otherArtifactDirectory: otherDir,
    })
    expect(missingScreenshots.ok).toBe(false)
    expect(missingScreenshots.detail).toMatch(/screenshots/)
  })
})

describe('driver plan refusal ordering', () => {
  const failures = [
    {
      name: 'exit before malformed stdout',
      exitCode: 9,
      stdout: 'not JSON',
      stderr: 'fixture stderr',
      detail: 'driver plan mode exited 9 for textareafield-two-lane-r1: fixture stderr',
      checks: 2,
    },
    {
      name: 'parse before identity',
      exitCode: 0,
      stdout: '[]',
      stderr: '',
      detail:
        'driver plan output invalid for textareafield-two-lane-r1: stdout JSON is not an object',
      checks: 3,
    },
    {
      name: 'identity before paths',
      exitCode: 0,
      stdout: '{"mode":"execute","plan":{"runId":"wrong","component":"wrong"}}',
      stderr: '',
      detail:
        'driver plan identity mismatch for lane candidate: mode=execute runId=wrong component=wrong',
      checks: 4,
    },
  ]
  for (const failure of failures) {
    test(`driver refuses ${failure.name} before the second lane or live commands`, async () => {
      const plan = basePlan()
      const harness = createHarness({ plan, tempRoot: freshTempRoot() })
      const spawns: Array<{ argv: string[]; cwd: string }> = []
      const result = await runTwoLaneParity({
        ...harness.options,
        plan,
        execute: true,
        spawn: (argv, options) => {
          spawns.push({ argv, cwd: options.cwd })
          return {
            pid: 4567,
            exited: Promise.resolve(failure.exitCode),
            stdout: Promise.resolve(failure.stdout),
            stderr: Promise.resolve(failure.stderr),
            kill() {},
          }
        },
      })
      expect(result.exitCode).toBe(2)
      expect(result.executionStarted).toBe(false)
      expect(result.refusal).toBe(failure.detail)
      expect(result.document.checks).toHaveLength(failure.checks)
      expect(result.document.checks.at(-1)).toEqual({
        id: 'lane-candidate-driver-plan',
        ok: false,
        detail: failure.detail,
      })
      expect(spawns).toHaveLength(1)
      expect(spawns[0]?.cwd).toBe(repoRoot)
      expect(spawns[0]?.argv).toContain('textareafield-two-lane-r1')
      expect(harness.calls).toEqual([])
    })
  }

  test('an uncertain browser open is cleaned up before returning its refusal', async () => {
    const plan = basePlan()
    const harness = createHarness({ plan, tempRoot: freshTempRoot() })
    const originalCommand = harness.options.runCommand
    if (!originalCommand) throw new Error('fixture requires runCommand')
    const commands: string[][] = []
    const result = await runTwoLaneParity({
      ...harness.options,
      plan,
      execute: true,
      runCommand: async (command, args) => {
        commands.push([command, ...args])
        if (args[2] === 'open') throw new Error('fixture: open uncertain')
        return originalCommand(command, args)
      },
    })
    expect(result.exitCode).toBe(2)
    expect(result.refusal).toBe(
      'agent-browser could not open session mrds-parity-b at http://127.0.0.1:6170: fixture: open uncertain',
    )
    expect(result.document.cleanup.browser_sessions_closed).toEqual(['mrds-parity-b'])
    expect(result.document.cleanup.browser_sessions_left).toEqual(['mrds-parity-a'])
    expect(commands.at(-1)).toEqual([
      'agent-browser',
      '--session',
      'mrds-parity-b',
      'close',
    ])
    expect(harness.trackerCalls()).toEqual([])
    expect(harness.executeSpawns()).toEqual([])
  })
})

describe('CLI', () => {
  const argumentRefusals = [
    { args: ['--plan'], message: '--plan requires a value.' },
    { args: ['--report', '--json'], message: '--report requires a value.' },
    { args: ['--child-timeout-ms'], message: '--child-timeout-ms requires a value.' },
    { args: ['--json'], message: '--plan <path> is required.' },
    { args: ['--child-timeout-ms', '0'], message: '--plan <path> is required.' },
    {
      args: ['--plan', 'x.json', '--child-timeout-ms', '0'],
      message: '--child-timeout-ms must be a positive integer.',
    },
    {
      args: ['--plan', 'x.json', '--child-timeout-ms', '1.5'],
      message: '--child-timeout-ms must be a positive integer.',
    },
    {
      args: ['--plan', 'x.json', '--child-timeout-ms', 'NaN'],
      message: '--child-timeout-ms must be a positive integer.',
    },
    {
      args: ['--plan', 'x.json', '--child-timeout-ms', '0', '--bogus'],
      message: 'Unknown argument --bogus.',
    },
  ]
  for (const refusal of argumentRefusals) {
    test(`CLI refusal order: ${refusal.args.join(' ')}`, async () => {
      const result = await runCli(refusal.args)
      expect(result).toEqual({
        exitCode: 2,
        stdout: '',
        stderr: `run-two-lane-parity: ${refusal.message}\n`,
      })
    })
  }

  test('help takes precedence over unknown flags and missing values', async () => {
    const result = await runCli(['--bogus', '--plan', '--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Usage:')
    expect(result.stderr).toBe('')
  })

  test('duplicate plan flags use the last value and accept a positive timeout', async () => {
    const planPath = join(freshTempRoot(), 'invalid-plan.json')
    writeFileSync(planPath, '{"contract":"wrong.contract"}')
    const result = await runCli([
      '--plan',
      'missing.json',
      '--plan',
      planPath,
      '--child-timeout-ms',
      '1',
      '--execute',
      '--json',
    ])
    expect(result).toEqual({
      exitCode: 2,
      stdout: '',
      stderr:
        'run-two-lane-parity: Plan contract must be path-component-parity.two-lane-plan; got "wrong.contract".\n',
    })
  })

  test('--help prints usage and exits 0', async () => {
    const result = await runCli(['--help'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('run-two-lane-parity.ts --plan <path>')
    expect(result.stdout).toContain('--execute')
    expect(result.stdout).toContain('--child-timeout-ms')
    expect(result.stderr).toBe('')
  })

  test('a missing plan file exits 2 with empty stdout and one stderr line', async () => {
    const result = await runCli(['--plan', join(freshTempRoot(), 'missing.json')])

    expect(result.exitCode).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr.split('\n').filter(Boolean)).toHaveLength(1)
    expect(result.stderr).toMatch(/^run-two-lane-parity: /)
  })

  test('an invalid plan file exits 2 before touching the driver', async () => {
    const planPath = join(freshTempRoot(), 'plan.json')
    writeFileSync(
      planPath,
      `${JSON.stringify(basePlan({ contract: 'wrong.contract' }))}\n`,
    )
    const result = await runCli(['--plan', planPath, '--execute'])

    expect(result.exitCode).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toMatch(/^run-two-lane-parity: .*contract/)
    expect(result.stderr.split('\n').filter(Boolean)).toHaveLength(1)
    expect(
      existsSync(
        join(
          portalRoot,
          'tools/component-tracker/context/artifacts',
          'textareafield-two-lane-r1',
        ),
      ),
    ).toBe(false)
  })

  test('an unknown flag exits 2', async () => {
    const result = await runCli(['--plan', 'x.json', '--bogus'])

    expect(result.exitCode).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toMatch(/--bogus/)
  })
})

async function runCli(args: string[]) {
  const child = Bun.spawn(['bun', script, ...args], {
    cwd: repoRoot,
    env: { ...process.env, FORCE_COLOR: undefined, NO_COLOR: undefined },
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
