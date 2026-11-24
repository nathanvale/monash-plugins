import { describe, expect, test } from 'bun:test'

import { BrowserIdentityError } from '../../../packages/portal-ui/tools/component-tracker/src/agent-browser-endpoint.mjs'
import {
  type AgentBrowserEndpoint,
  classifyMeasurementExitCode,
  type CommandResult,
  EXIT_MEASUREMENT_FAILED,
  EXIT_OK,
  EXIT_REFUSED,
  EXIT_TEARDOWN_UNPROVEN,
  isInvocationLaunched,
  parseArguments,
  parseSessionList,
  proveTeardown,
  REMEASURE_TAIL_CONTRACT,
  REMEASURE_TAIL_SCHEMA_VERSION,
  type RemeasureComponent,
  type RunCommand,
  runRemeasureTail,
} from './remeasure-tail'

const SESSION = 'remeasure-tail-test'
const STORYBOOK_URL = 'http://127.0.0.1:6006'

const IDENTITY: AgentBrowserEndpoint = {
  endpointHttp: 'http://127.0.0.1:9333',
  cdpPort: 9333,
  browserPid: 7333,
  userDataDir: '/private/tmp/agent-browser-chrome-test',
  session: SESSION,
}

const COMPONENTS: RemeasureComponent[] = [
  { component: 'Alpha', storyId: 'components-alpha--path-docs' },
  { component: 'Beta', storyId: 'components-beta--path-docs' },
  { component: 'Gamma', storyId: 'components-gamma--path-docs' },
]

const PORT_LISTENING = 'p7333\n'
const PID_ALIVE = ' 7333\n'

type Call = { command: string; args: string[] }

type FakeRunnerOptions = {
  baselineSessions?: string[]
  sessionsAfterClose?: string[]
  measurementExitCodes?: number[]
  portOutput?: string
  portExitCode?: number
  pidOutput?: string
  pidExitCode?: number
  listOutput?: string
  closeExitCode?: number
  openExitCode?: number
}

function fakeRunner(options: FakeRunnerOptions = {}): {
  calls: Call[]
  runCommand: RunCommand
} {
  const calls: Call[] = []
  const measurementExitCodes = [...(options.measurementExitCodes ?? [0])]
  let closed = false

  const sessionList = (): CommandResult => {
    const sessions = closed
      ? (options.sessionsAfterClose ?? options.baselineSessions ?? [])
      : (options.baselineSessions ?? [])
    return {
      stdout: options.listOutput ?? JSON.stringify({ success: true, data: { sessions } }),
      exitCode: 0,
    }
  }

  const agentBrowser = (args: string[]): CommandResult | undefined => {
    if (args[0] === 'session') return sessionList()
    if (args[2] === 'close') {
      closed = true
      return { stdout: '', exitCode: options.closeExitCode ?? 0 }
    }
    if (args[2] === 'open') {
      return { stdout: '', exitCode: options.openExitCode ?? 0 }
    }
    return undefined
  }

  const measurement = (): CommandResult => {
    const next = measurementExitCodes.shift()
    if (next === undefined) {
      throw new Error('measurement invoked more times than scripted')
    }
    return { stdout: '', exitCode: next }
  }

  const handlers = new Map<string, (args: string[]) => CommandResult | undefined>([
    ['agent-browser', agentBrowser],
    ['bun', measurement],
    [
      'lsof',
      () => ({ stdout: options.portOutput ?? '', exitCode: options.portExitCode ?? 1 }),
    ],
    [
      'ps',
      () => ({ stdout: options.pidOutput ?? '', exitCode: options.pidExitCode ?? 1 }),
    ],
  ])

  const runCommand: RunCommand = async (command, args): Promise<CommandResult> => {
    calls.push({ command, args: [...args] })
    const result = handlers.get(command)?.(args)
    if (result) return result
    throw new Error(`unexpected command ${command} ${args.join(' ')}`)
  }

  return { calls, runCommand }
}

function runOptions(
  runCommand: RunCommand,
  components: readonly RemeasureComponent[] = COMPONENTS,
) {
  return {
    session: SESSION,
    storybookUrl: STORYBOOK_URL,
    outputDir: 'artifacts/remeasure-tail',
    components,
    runCommand,
    resolveEndpoint: async () => ({ ...IDENTITY }),
    teardown: { maxDurationMs: 0, pollIntervalMs: 0, sleep: async () => {} },
  }
}

async function runTail(
  options: FakeRunnerOptions = {},
  components: readonly RemeasureComponent[] = COMPONENTS,
  overrides: Partial<Parameters<typeof runRemeasureTail>[0]> = {},
) {
  const fake = fakeRunner(options)
  const result = await runRemeasureTail({
    ...runOptions(fake.runCommand, components),
    ...overrides,
  })
  return { fake, result }
}

const refusingEndpoint = async (): Promise<AgentBrowserEndpoint> => {
  throw new BrowserIdentityError('identity was not proven')
}

function callsFor(calls: Call[], command: string): Call[] {
  return calls.filter((call) => call.command === command)
}

function closeCalls(calls: Call[]): Call[] {
  return calls.filter(
    (call) => call.command === 'agent-browser' && call.args[2] === 'close',
  )
}

function openCalls(calls: Call[]): Call[] {
  return calls.filter(
    (call) => call.command === 'agent-browser' && call.args[2] === 'open',
  )
}

function storyIdsMeasured(calls: Call[]): string[] {
  return callsFor(calls, 'bun').map((call) => {
    const index = call.args.indexOf('--catalogue-story')
    return call.args[index + 1] ?? ''
  })
}

const IMMEDIATE = { maxDurationMs: 0, pollIntervalMs: 0, sleep: async () => {} }

describe('remeasure-tail exit-code classification', () => {
  test('treats driver exit 0 as matched and exit 3 as mismatch, both successful', () => {
    expect(classifyMeasurementExitCode(0)).toBe('matched')
    expect(classifyMeasurementExitCode(3)).toBe('mismatch')
  })

  test('treats driver exit 2 as refused and exit 1 as failed', () => {
    expect(classifyMeasurementExitCode(2)).toBe('refused')
    expect(classifyMeasurementExitCode(1)).toBe('failed')
    expect(classifyMeasurementExitCode(137)).toBe('failed')
  })

  test('classifies a session absent from the baseline as invocation-launched', () => {
    expect(isInvocationLaunched([], 'new-session')).toBe(true)
    expect(isInvocationLaunched(['other'], 'new-session')).toBe(true)
    expect(isInvocationLaunched(['existing-session'], 'existing-session')).toBe(false)
  })

  test('accepts only the {success:true,data:{sessions:[...]}} inventory shape', () => {
    expect(parseSessionList('{"success":true,"data":{"sessions":["a","b"]}}')).toEqual([
      'a',
      'b',
    ])
    expect(() => parseSessionList('not json')).toThrow(/unparsable/)
    expect(() => parseSessionList('{"success":false,"data":{"sessions":[]}}')).toThrow(
      /did not return/,
    )
    expect(() => parseSessionList('{"success":true,"data":{"sessions":[1]}}')).toThrow(
      /did not return/,
    )
    expect(() => parseSessionList('{"success":true,"data":{}}')).toThrow(/did not return/)
  })
})

describe('remeasure-tail serial measurement', () => {
  test('measures every component exactly once with the documented driver flags', async () => {
    const { fake, result } = await runTail({ measurementExitCodes: [0, 3, 0] })
    const measurements = callsFor(fake.calls, 'bun')

    expect(result.exitCode).toBe(EXIT_OK)
    expect(result.envelope.status).toBe('ok')
    expect(measurements).toHaveLength(3)
    expect(storyIdsMeasured(fake.calls)).toEqual(COMPONENTS.map((entry) => entry.storyId))
    for (const [index, call] of measurements.entries()) {
      const entry = COMPONENTS[index]!
      expect(call.args[0]).toMatch(/measure-computed-style-diff\.ts$/)
      expect(call.args.slice(1)).toEqual([
        '--browser-session',
        SESSION,
        '--catalogue-story',
        entry.storyId,
        '--storybook-url',
        STORYBOOK_URL,
        '--output',
        `artifacts/remeasure-tail/${entry.component}.md`,
        '--json',
      ])
    }
  })

  test('records matched and mismatch rows and both count as measured', async () => {
    const { fake, result } = await runTail(
      { measurementExitCodes: [0, 3] },
      COMPONENTS.slice(0, 2),
    )

    expect(result.exitCode).toBe(EXIT_OK)
    expect(result.envelope.contract).toBe(REMEASURE_TAIL_CONTRACT)
    expect(result.envelope.schema_version).toBe(REMEASURE_TAIL_SCHEMA_VERSION)
    expect(result.envelope.results).toEqual([
      {
        component: 'Alpha',
        storyId: 'components-alpha--path-docs',
        exitCode: 0,
        classification: 'matched',
        outputPath: 'artifacts/remeasure-tail/Alpha.md',
      },
      {
        component: 'Beta',
        storyId: 'components-beta--path-docs',
        exitCode: 3,
        classification: 'mismatch',
        outputPath: 'artifacts/remeasure-tail/Beta.md',
      },
    ])
    expect(callsFor(fake.calls, 'bun')).toHaveLength(2)
  })

  // Exit 1 and exit 2 are asserted as two literal tests rather than one
  // `test.each` table: the repository's ESLint config applies
  // `playwright/no-standalone-expect`, which does not recognise `bun:test`'s
  // `test.each` as a test block and reports every assertion inside it. Writing
  // the cases out keeps the rule satisfied without suppressing it. The shared
  // stop assertions run first in this helper; each case asserts its own row.
  async function runStoppedTail(exitCode: number) {
    const { fake, result } = await runTail({ measurementExitCodes: [0, exitCode, 0] })

    expect(result.exitCode).toBe(EXIT_MEASUREMENT_FAILED)
    expect(result.envelope.status).toBe('measurement-failed')
    expect(storyIdsMeasured(fake.calls)).toEqual([
      'components-alpha--path-docs',
      'components-beta--path-docs',
    ])
    expect(result.envelope.results).toHaveLength(2)
    return result
  }

  test('stops immediately on driver exit 1 without retrying or invoking later components', async () => {
    const result = await runStoppedTail(1)

    expect(result.envelope.results[1]).toMatchObject({
      component: 'Beta',
      exitCode: 1,
      classification: 'failed',
    })
    expect(result.envelope.errors.join('\n')).toMatch(/1 component\(s\) not invoked/)
  })

  test('stops immediately on driver exit 2 without retrying or invoking later components', async () => {
    const result = await runStoppedTail(2)

    expect(result.envelope.results[1]).toMatchObject({
      component: 'Beta',
      exitCode: 2,
      classification: 'refused',
    })
    expect(result.envelope.errors.join('\n')).toMatch(/1 component\(s\) not invoked/)
  })

  test('a driver that cannot be spawned counts as a failure and stops the run', async () => {
    const fake = fakeRunner()
    const runCommand: RunCommand = async (command, args) => {
      if (command === 'bun') {
        fake.calls.push({ command, args: [...args] })
        throw new Error('spawn bun ENOENT')
      }
      return fake.runCommand(command, args)
    }
    const result = await runRemeasureTail(runOptions(runCommand))

    expect(result.exitCode).toBe(EXIT_MEASUREMENT_FAILED)
    expect(callsFor(fake.calls, 'bun')).toHaveLength(1)
    expect(result.envelope.results[0]).toMatchObject({
      exitCode: 1,
      classification: 'failed',
    })
    expect(closeCalls(fake.calls)).toHaveLength(1)
  })
})

describe('remeasure-tail custody and cleanup', () => {
  test('opens and closes an invocation-launched session on the success path', async () => {
    const { fake, result } = await runTail(
      { measurementExitCodes: [0, 3] },
      COMPONENTS.slice(0, 2),
    )

    expect(result.envelope.custody).toEqual({
      session: SESSION,
      launched: true,
      cdpPort: 9333,
      browserPid: 7333,
      userDataDir: '/private/tmp/agent-browser-chrome-test',
    })
    expect(openCalls(fake.calls)).toEqual([
      { command: 'agent-browser', args: ['--session', SESSION, 'open', STORYBOOK_URL] },
    ])
    expect(closeCalls(fake.calls)).toEqual([
      { command: 'agent-browser', args: ['--session', SESSION, 'close'] },
    ])
    expect(result.envelope.teardown).toMatchObject({
      owed: true,
      closed: true,
      proof: { portFree: true, pidGone: true, proven: true },
    })
    expect(result.exitCode).toBe(EXIT_OK)
  })

  test('takes the baseline before opening anything', async () => {
    const fake = fakeRunner()
    await runRemeasureTail(runOptions(fake.runCommand, COMPONENTS.slice(0, 1)))
    const firstAgentBrowser = callsFor(fake.calls, 'agent-browser')[0]
    expect(firstAgentBrowser?.args).toEqual(['session', 'list', '--json'])
    expect(fake.calls.findIndex((call) => call.args[2] === 'open')).toBeGreaterThan(0)
  })

  async function runIdentityRefusal(options: FakeRunnerOptions) {
    const { fake, result } = await runTail(options, COMPONENTS.slice(0, 1), {
      resolveEndpoint: refusingEndpoint,
    })

    expect(result.exitCode).toBe(EXIT_REFUSED)
    expect(result.envelope.status).toBe('identity-refused')
    return { fake, result }
  }

  test('cleans up an invocation-launched session after identity refusal', async () => {
    const { fake, result } = await runIdentityRefusal({})

    expect(result.envelope.errors.join('\n')).toMatch(
      /Browser identity refused: identity was not proven/,
    )
    expect(callsFor(fake.calls, 'bun')).toHaveLength(0)
    expect(closeCalls(fake.calls)).toHaveLength(1)
    expect(result.envelope.custody).toMatchObject({
      launched: true,
      cdpPort: null,
      browserPid: null,
    })
    expect(result.envelope.teardown).toMatchObject({
      owed: true,
      closed: true,
      sessionGone: true,
      proof: null,
    })
    expect(result.envelope.teardown.detail).toMatch(/port\/pid proof was impossible/)
  })

  test('identity refusal on a launched session still fails teardown when the session survives close', async () => {
    const { result } = await runTail(
      { sessionsAfterClose: [SESSION] },
      COMPONENTS.slice(0, 1),
      { resolveEndpoint: refusingEndpoint },
    )

    expect(result.exitCode).toBe(EXIT_TEARDOWN_UNPROVEN)
    expect(result.envelope.status).toBe('teardown-failed')
    expect(result.envelope.teardown).toMatchObject({
      owed: true,
      sessionGone: false,
      proof: null,
    })
    expect(result.envelope.errors.join('\n')).toMatch(/Browser identity refused/)
    expect(result.envelope.errors.join('\n')).toMatch(/Teardown proof failed/)
  })

  test('cleans up an invocation-launched session after measurement failure', async () => {
    const { fake, result } = await runTail(
      { measurementExitCodes: [1] },
      COMPONENTS.slice(0, 2),
    )

    expect(result.exitCode).toBe(EXIT_MEASUREMENT_FAILED)
    expect(result.envelope.status).toBe('measurement-failed')
    expect(callsFor(fake.calls, 'bun')).toHaveLength(1)
    expect(closeCalls(fake.calls)).toHaveLength(1)
    expect(result.envelope.teardown.proof).toEqual({
      portFree: true,
      pidGone: true,
      proven: true,
    })
  })

  test('cleans up an invocation-launched session when open itself fails', async () => {
    const { fake, result } = await runTail({ openExitCode: 1 }, COMPONENTS.slice(0, 1))

    expect(result.exitCode).toBe(EXIT_REFUSED)
    expect(result.envelope.status).toBe('launch-failed')
    expect(callsFor(fake.calls, 'bun')).toHaveLength(0)
    expect(closeCalls(fake.calls)).toHaveLength(1)
  })

  test('never opens or closes a caller-owned session on the success path', async () => {
    const { fake, result } = await runTail(
      { baselineSessions: [SESSION], measurementExitCodes: [0, 3] },
      COMPONENTS.slice(0, 2),
    )

    expect(result.exitCode).toBe(EXIT_OK)
    expect(result.envelope.custody.launched).toBe(false)
    expect(openCalls(fake.calls)).toHaveLength(0)
    expect(closeCalls(fake.calls)).toHaveLength(0)
    expect(callsFor(fake.calls, 'lsof')).toHaveLength(0)
    expect(callsFor(fake.calls, 'ps')).toHaveLength(0)
    expect(result.envelope.teardown).toMatchObject({
      owed: false,
      closed: false,
      proof: null,
    })
  })

  test('never closes a caller-owned session after measurement failure', async () => {
    const { fake, result } = await runTail(
      { baselineSessions: [SESSION], measurementExitCodes: [2] },
      COMPONENTS.slice(0, 2),
    )

    expect(result.exitCode).toBe(EXIT_MEASUREMENT_FAILED)
    expect(result.envelope.custody.launched).toBe(false)
    expect(closeCalls(fake.calls)).toHaveLength(0)
    expect(callsFor(fake.calls, 'bun')).toHaveLength(1)
  })

  test('never closes a caller-owned session after identity refusal', async () => {
    const { fake, result } = await runIdentityRefusal({ baselineSessions: [SESSION] })

    expect(closeCalls(fake.calls)).toHaveLength(0)
    expect(openCalls(fake.calls)).toHaveLength(0)
    expect(result.envelope.teardown).toMatchObject({
      owed: false,
      closed: false,
      proof: null,
    })
    expect(result.envelope.teardown.detail).toMatch(/caller-owned and was left open/)
  })

  test('refuses on a malformed baseline inventory before touching any session', async () => {
    const { fake, result } = await runTail(
      { listOutput: '{"success":false}' },
      COMPONENTS.slice(0, 1),
    )

    expect(result.exitCode).toBe(EXIT_REFUSED)
    expect(result.envelope.status).toBe('baseline-refused')
    expect(fake.calls).toEqual([
      { command: 'agent-browser', args: ['session', 'list', '--json'] },
    ])
    expect(result.envelope.teardown.owed).toBe(false)
  })

  test('passes the injected runner through to the identity resolver', async () => {
    const fake = fakeRunner()
    const observation: { runner: RunCommand | null } = { runner: null }
    await runRemeasureTail({
      ...runOptions(fake.runCommand, COMPONENTS.slice(0, 1)),
      resolveEndpoint: async (session, runCommand) => {
        observation.runner = runCommand
        expect(session).toBe(SESSION)
        return { ...IDENTITY }
      },
    })
    expect(observation.runner).toBe(fake.runCommand)
  })
})

describe('remeasure-tail teardown proof', () => {
  test('fails when the CDP port still has a listener', async () => {
    const fake = fakeRunner({
      portOutput: PORT_LISTENING,
      portExitCode: 0,
      pidOutput: '',
    })

    await expect(proveTeardown(IDENTITY, fake.runCommand, IMMEDIATE)).resolves.toEqual({
      portFree: false,
      pidGone: true,
      proven: false,
    })
    expect(callsFor(fake.calls, 'lsof')[0]?.args).toEqual([
      '-nP',
      '-iTCP:9333',
      '-sTCP:LISTEN',
      '-Fp',
    ])
  })

  test('fails when the browser pid still exists', async () => {
    const fake = fakeRunner({ portOutput: '', pidOutput: PID_ALIVE, pidExitCode: 0 })

    await expect(proveTeardown(IDENTITY, fake.runCommand, IMMEDIATE)).resolves.toEqual({
      portFree: true,
      pidGone: false,
      proven: false,
    })
    expect(callsFor(fake.calls, 'ps')[0]?.args).toEqual(['-p', '7333', '-o', 'pid='])
  })

  test('proves teardown only when both the port and pid are clear', async () => {
    const fake = fakeRunner({ portOutput: '', pidOutput: '' })

    await expect(proveTeardown(IDENTITY, fake.runCommand, IMMEDIATE)).resolves.toEqual({
      portFree: true,
      pidGone: true,
      proven: true,
    })
  })

  test('fails closed when the probe commands cannot run', async () => {
    const runCommand: RunCommand = async () => {
      throw new Error('spawn lsof ENOENT')
    }

    await expect(proveTeardown(IDENTITY, runCommand, IMMEDIATE)).resolves.toEqual({
      portFree: false,
      pidGone: false,
      proven: false,
    })
  })

  test('polls within the bounded window and passes once the browser exits gracefully', async () => {
    let probes = 0
    const sleeps: number[] = []
    const runCommand: RunCommand = async (command) => {
      if (command === 'lsof') {
        probes += 1
        return { stdout: probes < 3 ? PORT_LISTENING : '', exitCode: probes < 3 ? 0 : 1 }
      }
      return { stdout: '', exitCode: 1 }
    }

    const proof = await proveTeardown(IDENTITY, runCommand, {
      maxDurationMs: 60_000,
      pollIntervalMs: 50,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })

    expect(proof).toEqual({ portFree: true, pidGone: true, proven: true })
    expect(probes).toBe(3)
    expect(sleeps).toEqual([50, 50])
  })

  test('gives up after the bounded window and reports the leak', async () => {
    let now = 0
    const originalNow = Date.now
    Date.now = () => now
    try {
      const fake = fakeRunner({ portOutput: PORT_LISTENING, portExitCode: 0 })
      const proof = await proveTeardown(IDENTITY, fake.runCommand, {
        maxDurationMs: 1_000,
        pollIntervalMs: 400,
        sleep: async (ms) => {
          now += ms
        },
      })
      expect(proof).toEqual({ portFree: false, pidGone: true, proven: false })
      expect(callsFor(fake.calls, 'lsof')).toHaveLength(4)
    } finally {
      Date.now = originalNow
    }
  })

  test('returns a distinct non-zero exit and loudly exposes failed teardown proof', async () => {
    const { result } = await runTail(
      {
        measurementExitCodes: [0],
        portOutput: PORT_LISTENING,
        portExitCode: 0,
        pidOutput: PID_ALIVE,
        pidExitCode: 0,
      },
      COMPONENTS.slice(0, 1),
    )

    expect(result.exitCode).toBe(EXIT_TEARDOWN_UNPROVEN)
    expect(result.exitCode).not.toBe(EXIT_OK)
    expect(result.envelope.status).toBe('teardown-failed')
    expect(result.envelope.exit_code).toBe(EXIT_TEARDOWN_UNPROVEN)
    expect(result.envelope.teardown).toMatchObject({
      owed: true,
      closed: true,
      proof: { portFree: false, pidGone: false, proven: false },
    })
    expect(result.envelope.teardown.detail).toMatch(/may be orphaned/)
    expect(result.envelope.errors.join('\n')).toMatch(/teardown proof failed/i)
    expect(result.envelope.results[0]?.classification).toBe('matched')
  })

  test('teardown-proof failure outranks a measurement failure in the exit code', async () => {
    const { result } = await runTail(
      {
        measurementExitCodes: [1],
        portOutput: PORT_LISTENING,
        portExitCode: 0,
      },
      COMPONENTS.slice(0, 2),
    )

    expect(result.exitCode).toBe(EXIT_TEARDOWN_UNPROVEN)
    expect(result.envelope.status).toBe('teardown-failed')
    expect(result.envelope.results[0]).toMatchObject({
      exitCode: 1,
      classification: 'failed',
    })
    expect(result.envelope.errors.join('\n')).toMatch(/Measurement of Alpha .* exited 1/)
    expect(result.envelope.errors.join('\n')).toMatch(/Teardown proof failed/)
  })

  test('a close command that fails is a teardown failure even when probes look clear', async () => {
    const { result } = await runTail({ closeExitCode: 1 }, COMPONENTS.slice(0, 1))

    expect(result.exitCode).toBe(EXIT_TEARDOWN_UNPROVEN)
    expect(result.envelope.teardown.closed).toBe(false)
    expect(result.envelope.teardown.detail).toMatch(/close exited 1/)
  })
})

describe('remeasure-tail CLI arguments', () => {
  test('parses repeatable components and defaults the Storybook URL', () => {
    expect(
      parseArguments([
        '--session',
        SESSION,
        '--output-dir',
        'out',
        '--component',
        'Alpha=components-alpha--path-docs',
        '--component',
        'Beta=components-beta--path-docs',
      ]),
    ).toEqual({
      session: SESSION,
      storybookUrl: STORYBOOK_URL,
      outputDir: 'out',
      components: [
        { component: 'Alpha', storyId: 'components-alpha--path-docs' },
        { component: 'Beta', storyId: 'components-beta--path-docs' },
      ],
    })
  })

  test('returns help for no arguments and refuses unknown or malformed flags', () => {
    expect(parseArguments([])).toBe('help')
    expect(parseArguments(['--help'])).toBe('help')
    expect(() => parseArguments(['--session', SESSION])).toThrow(
      /--output-dir is required/,
    )
    expect(() =>
      parseArguments([
        '--session',
        SESSION,
        '--output-dir',
        'out',
        '--component',
        'Alpha',
      ]),
    ).toThrow(/<Name>=<storyId>/)
    expect(() =>
      parseArguments(['--session', SESSION, '--output-dir', 'out', '--retry', '3']),
    ).toThrow(/Unknown flag --retry/)
  })

  test('preserves scalar values, last separator content, and help precedence', () => {
    expect(
      parseArguments([
        '--session',
        ' padded ',
        '--output-dir',
        './out/../reports',
        '--storybook-url',
        '',
        '--component',
        'Alpha=story=variant',
      ]),
    ).toEqual({
      session: ' padded ',
      outputDir: './out/../reports',
      storybookUrl: '',
      components: [{ component: 'Alpha', storyId: 'story=variant' }],
    })
    expect(parseArguments(['unexpected', '-h'])).toBe('help')
    expect(parseArguments(['--session', '--help'])).toBe('help')
  })

  test.each([
    { argv: ['stray'], message: 'Unexpected argument "stray".' },
    { argv: ['--session'], message: '--session requires a value.' },
    { argv: ['--session', '--other'], message: '--session requires a value.' },
    { argv: ['--session', ''], message: '--session is required.' },
    { argv: ['--unknown', 'x'], message: '--session is required.' },
    { argv: ['--session', 's', '--unknown', 'x'], message: '--output-dir is required.' },
    {
      argv: ['--session', 's', '--output-dir', 'out', '--unknown', 'x'],
      message: 'Unknown flag --unknown.',
    },
    {
      argv: ['--session', 's', '--session', 't'],
      message: '--session was given more than once.',
    },
    {
      argv: ['--unknown', 'x', '--unknown', 'y'],
      message: '--unknown was given more than once.',
    },
    {
      argv: ['--component', '=story'],
      message: '--component expects <Name>=<storyId>; got "=story".',
    },
  ])('preserves refusal order for $argv', ({ argv, message }) => {
    expect(() => parseArguments([...argv])).toThrow(message)
  })

  test('CLI keeps help on stdout and argument refusals on stderr with exit 2', () => {
    const script = `${import.meta.dir}/remeasure-tail.ts`
    const help = Bun.spawnSync([process.execPath, script, '--help'])
    const helpText = help.stdout.toString()
    expect(help.exitCode).toBe(0)
    expect(help.stderr.toString()).toBe('')
    expect(helpText).toStartWith(
      'Usage: bun skills/path-component-parity/scripts/remeasure-tail.ts',
    )
    const refused = Bun.spawnSync([process.execPath, script, '--session', 's'])
    expect(refused.exitCode).toBe(2)
    expect(refused.stdout.toString()).toBe('')
    expect(refused.stderr.toString()).toBe(`--output-dir is required.\n\n${helpText}`)
  })

  test('refuses an empty component list before touching agent-browser', async () => {
    const { fake, result } = await runTail({}, [])
    expect(result.exitCode).toBe(EXIT_REFUSED)
    expect(fake.calls).toHaveLength(0)
  })
})
