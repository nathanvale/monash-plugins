import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import {
  classifyReadiness,
  classifyRunArtifacts,
  probeExitCode,
  STORY_FAILURE_CLASSIFICATIONS,
  type StoryFailureClassification,
  summariseStepError,
  validateReadinessEvidence,
} from './probe-story-failure'

const script = resolve(import.meta.dir, 'probe-story-failure.ts')

// Independent oracle: hand-listed, never derived from the module under test.
const expectedClassifications: StoryFailureClassification[] = [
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
]

// Independent oracle: transcribed from the spec table, not from the module.
const expectedNextSafeActions: Record<string, string> = {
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

const readyEvidence = {
  cataloguePresent: true,
  documentReady: true,
  interactionsReady: true,
  playStatus: 'complete',
  playError: null,
  playSettlementFrames: 2,
  visibleOwnedOverlayCount: 0,
  scenarioCount: 12,
  unresolvedTargetCount: 0,
  incompleteImageCount: 0,
}

// Transcribed from datepickerfield-g10-20260904-r4/incomplete-evidence.json:
// Node prints the throwing source line (a template literal) before the real
// Error line, and the persisted exit codes are strings.
const realRunIncompleteEvidence = {
  contract: 'path-component-parity.incomplete-evidence',
  schema_version: '1',
  status: 'incomplete',
  component: 'DatePickerField',
  story_id: 'components-forms-atoms-datepickerfield--path-docs',
  run_id: 'datepickerfield-g10-20260904-r4',
  reasons: ['Responsive capture step is absent.'],
  steps: [
    { id: 'storybook-interaction-a11y', exitCode: '0' },
    { id: 'computed-style-catalogue', exitCode: '0' },
    {
      id: 'responsive-scenario-capture',
      exitCode: '1',
      error: [
        'file:///Users/someone/repo/packages/portal-ui/tools/component-tracker/scripts/responsive-capture.mjs:80',
        '          new Error(`CDP command timed out: ${method} [phase: ${this.phase}]`),',
        '          ^',
        '',
        'Error: CDP command timed out: Runtime.evaluate [phase: mobile:scenario-catalogue]',
        '    at Timeout._onTimeout (file:///Users/someone/repo/responsive-capture.mjs:80:11)',
        '    at listOnTimeout (node:internal/timers:594:17)',
      ].join('\n'),
    },
  ],
}

function runStep(id: string, exitCode: number | string, error?: string) {
  return error === undefined ? { id, exitCode } : { id, exitCode, error }
}

function runArtifact(steps: unknown[], extra: Record<string, unknown> = {}) {
  return {
    component: 'Select',
    story_id: 'components-forms-atoms-select--path-docs',
    run_id: 'select-probe-fixture',
    steps,
    ...extra,
  }
}

async function probe(args: string[]) {
  const child = Bun.spawn(['bun', script, ...args], {
    cwd: resolve(import.meta.dir, '../../..'),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, FORCE_COLOR: undefined, NO_COLOR: undefined },
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { exitCode, stdout, stderr }
}

function withTempDir<T>(body: (directory: string) => Promise<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), 'probe-story-failure-'))
  return body(directory).finally(() =>
    rmSync(directory, { recursive: true, force: true }),
  )
}

describe('story failure probe contract', () => {
  test('publishes exactly the ten hand-listed classifications', () => {
    expect([...STORY_FAILURE_CLASSIFICATIONS]).toEqual(expectedClassifications)
    expect(expectedClassifications).toHaveLength(10)
  })

  test('maps exit codes: 0 ready or complete, 3 classified failure, 4 unclassified', () => {
    expect(probeExitCode('ready')).toBe(0)
    expect(probeExitCode('complete')).toBe(0)
    expect(probeExitCode('unclassified')).toBe(4)
    for (const classification of [
      'play-failure',
      'catalogue-missing',
      'catalogue-waiting',
      'capture-precondition',
      'browser-identity',
      'storybook-proof-failure',
      'measurement-mismatch',
    ] as const) {
      expect(probeExitCode(classification)).toBe(3)
    }
  })
})

describe('classifyReadiness', () => {
  test('ready catalogue', () => {
    expect(classifyReadiness(readyEvidence)).toEqual({
      classification: 'ready',
      owner: 'none',
      cause: 'catalogue-ready',
      evidence: { mode: 'play-complete', scenarioCount: 12 },
    })
  })

  test('legacy six-key evidence with interactions ready is ready', () => {
    const result = classifyReadiness({
      cataloguePresent: true,
      documentReady: true,
      interactionsReady: true,
      scenarioCount: 3,
      unresolvedTargetCount: 0,
      incompleteImageCount: 0,
    })
    expect(result.classification).toBe('ready')
    expect(result.evidence.mode).toBe('interactions-complete')
  })

  test('play failed carries the asserted cause', () => {
    const result = classifyReadiness({
      ...readyEvidence,
      interactionsReady: false,
      playStatus: 'failed',
      playError: 'Error: expected trigger to be aligned\n    at play (file:///x.tsx:1:1)',
    })
    expect(result.classification).toBe('play-failure')
    expect(result.owner).toBe('story')
    expect(result.cause).toBe('play-failed: expected trigger to be aligned')
    expect(result.evidence.mode).toBe('play-failed')
  })

  test('play invalid status', () => {
    const result = classifyReadiness({ ...readyEvidence, playStatus: 'bogus' })
    expect(result.classification).toBe('play-failure')
    expect(result.cause).toStartWith('play-invalid: ')
  })

  test('play leak', () => {
    const result = classifyReadiness({ ...readyEvidence, visibleOwnedOverlayCount: 1 })
    expect(result.classification).toBe('play-failure')
    expect(result.cause).toStartWith('play-leak: ')
    expect(result.evidence.visibleOwnedOverlayCount).toBe(1)
  })

  const waitingCases: Array<[string, Record<string, unknown>, string, string]> = [
    [
      'document-not-ready',
      { documentReady: false },
      'catalogue-waiting',
      'document-not-ready',
    ],
    [
      'catalogue-absent',
      { cataloguePresent: false },
      'catalogue-missing',
      'catalogue-absent',
    ],
    ['no-scenarios', { scenarioCount: 0 }, 'catalogue-missing', 'no-scenarios'],
    [
      'unresolved-targets',
      { unresolvedTargetCount: 2 },
      'catalogue-waiting',
      'unresolved-targets',
    ],
    [
      'incomplete-images',
      { incompleteImageCount: 1 },
      'catalogue-waiting',
      'incomplete-images',
    ],
    ['play-not-started', { playStatus: null }, 'catalogue-waiting', 'play-not-started'],
    ['play-running', { playStatus: 'running' }, 'catalogue-waiting', 'play-running'],
    [
      'settling',
      {
        playStatus: 'complete',
        interactionsReady: true,
        playSettlementFrames: 2,
        documentReady: true,
        cataloguePresent: true,
        scenarioCount: 1,
        unresolvedTargetCount: 0,
        incompleteImageCount: 0,
        visibleOwnedOverlayCount: 0,
      },
      'ready',
      'catalogue-ready',
    ],
  ]
  for (const [name, override, classification, cause] of waitingCases) {
    test(`waiting branch: ${name}`, () => {
      const base = { ...readyEvidence, playStatus: 'running', interactionsReady: false }
      const result = classifyReadiness({ ...base, ...override } as typeof readyEvidence)
      expect(result.classification).toBe(classification as never)
      expect(result.cause).toBe(cause)
    })
  }

  test('unresolved targets are counted in evidence', () => {
    const result = classifyReadiness({
      ...readyEvidence,
      playStatus: 'running',
      interactionsReady: false,
      unresolvedTargetCount: 3,
    })
    expect(result.evidence).toEqual({ mode: 'waiting', unresolvedTargetCount: 3 })
    expect(result.owner).toBe('harness')
  })
})

describe('validateReadinessEvidence', () => {
  test('accepts the driver evidence shape', () => {
    expect(validateReadinessEvidence(readyEvidence)).toEqual({
      ok: true,
      evidence: readyEvidence,
    })
  })

  test('rejects a missing boolean key', () => {
    const { cataloguePresent: _dropped, ...rest } = readyEvidence
    expect(validateReadinessEvidence(rest)).toEqual({
      ok: false,
      message: 'cataloguePresent must be a boolean',
    })
  })

  test('rejects a non-number count', () => {
    expect(validateReadinessEvidence({ ...readyEvidence, scenarioCount: '12' })).toEqual({
      ok: false,
      message: 'scenarioCount must be a finite number',
    })
  })

  test('accepts the driver shape for an absent catalogue root and classifies it', () => {
    // Transcribed from CATALOGUE_READINESS_EVIDENCE_EXPRESSION when no
    // `[data-path-parity-catalogue-version]` root exists: the play attributes
    // and both play counts come back null, not numbers.
    const absentRoot = {
      cataloguePresent: false,
      documentReady: true,
      interactionsReady: false,
      playStatus: null,
      playError: null,
      playSettlementFrames: null,
      visibleOwnedOverlayCount: null,
      scenarioCount: 0,
      unresolvedTargetCount: 0,
      incompleteImageCount: 0,
    }
    const normalisedAbsentRoot = {
      cataloguePresent: false,
      documentReady: true,
      interactionsReady: false,
      playStatus: null,
      playError: null,
      scenarioCount: 0,
      unresolvedTargetCount: 0,
      incompleteImageCount: 0,
    }
    expect(validateReadinessEvidence(absentRoot)).toEqual({
      ok: true,
      evidence: normalisedAbsentRoot,
    })
    expect(classifyReadiness(normalisedAbsentRoot)).toMatchObject({
      classification: 'catalogue-missing',
      owner: 'story',
      cause: 'catalogue-absent',
    })
  })

  test.each([
    ['cataloguePresent', undefined, 'must be a boolean'],
    ['documentReady', null, 'must be a boolean'],
    ['interactionsReady', 'true', 'must be a boolean'],
    ['scenarioCount', Number.NaN, 'must be a finite number'],
    ['unresolvedTargetCount', Number.POSITIVE_INFINITY, 'must be a finite number'],
    ['incompleteImageCount', undefined, 'must be a finite number'],
    ['playStatus', false, 'must be a string or null'],
    ['playError', 42, 'must be a string or null'],
    ['playSettlementFrames', '2', 'must be a finite number or null'],
    [
      'visibleOwnedOverlayCount',
      Number.NEGATIVE_INFINITY,
      'must be a finite number or null',
    ],
  ])('rejects malformed %s without classifying it ready', (key, value, message) => {
    expect(validateReadinessEvidence({ ...readyEvidence, [key]: value })).toEqual({
      ok: false,
      message: `${key} ${message}`,
    })
  })

  test('requires own fields and reports the first invalid field in driver order', () => {
    const inherited = Object.create(readyEvidence)
    expect(validateReadinessEvidence(inherited)).toEqual({
      ok: false,
      message: 'cataloguePresent must be a boolean',
    })
    expect(
      validateReadinessEvidence({
        ...readyEvidence,
        scenarioCount: '12',
        documentReady: 1,
      }),
    ).toEqual({
      ok: false,
      message: 'documentReady must be a boolean',
    })
  })

  test('preserves optional presence and finite counts without inventing semantic restrictions', () => {
    const value = {
      cataloguePresent: true,
      documentReady: true,
      interactionsReady: true,
      scenarioCount: -0.5,
      unresolvedTargetCount: 0,
      incompleteImageCount: 0,
      playStatus: undefined,
      playError: null,
      playSettlementFrames: undefined,
      visibleOwnedOverlayCount: null,
      ignored: 'extra driver field',
    }
    expect(validateReadinessEvidence(value)).toEqual({
      ok: true,
      evidence: {
        cataloguePresent: true,
        documentReady: true,
        interactionsReady: true,
        scenarioCount: -0.5,
        unresolvedTargetCount: 0,
        incompleteImageCount: 0,
        playStatus: undefined,
        playError: null,
        playSettlementFrames: undefined,
      },
    })
  })

  test('rejects a non-object', () => {
    expect(validateReadinessEvidence(['nope'])).toEqual({
      ok: false,
      message: 'readiness evidence must be an object',
    })
  })
})

describe('classifyRunArtifacts', () => {
  test('rule 1: storybook proof failure outranks everything', () => {
    const result = classifyRunArtifacts(
      runArtifact([
        runStep('storybook-interaction-a11y', 1, 'Error: expected 1 to be 2'),
        runStep(
          'responsive-scenario-capture',
          1,
          'Error: CDP command timed out: X [phase: p]',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(result.classification).toBe('storybook-proof-failure')
    expect(result.owner).toBe('story')
    expect(result.cause).toBe('story-test-failed: expected 1 to be 2')
    expect(result.evidence).toEqual({
      component: 'Select',
      exitCode: 1,
      file: 'incomplete-evidence.json',
      run_id: 'select-probe-fixture',
      step: 'storybook-interaction-a11y',
      story_id: 'components-forms-atoms-select--path-docs',
    })
  })

  test('rule 2: readiness refusal from the measurement driver is a play failure', () => {
    const result = classifyRunArtifacts(
      runArtifact([
        runStep('storybook-interaction-a11y', 0),
        runStep(
          'computed-style-catalogue',
          2,
          'measure-computed-style-diff: Path parity readiness refused this capture: expected dialog',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(result.classification).toBe('play-failure')
    expect(result.cause).toBe(
      'readiness-refused: measure-computed-style-diff: Path parity readiness refused this capture: expected dialog',
    )
  })

  test('rule 3: identity refusal', () => {
    const result = classifyRunArtifacts(
      runArtifact([
        runStep(
          'computed-style-catalogue',
          2,
          'The shared default agent-browser session is refused; name a dedicated measurement session.',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(result.classification).toBe('browser-identity')
    expect(result.owner).toBe('browser-custody')
    expect(result.cause).toStartWith('identity-refused: ')
  })

  test('rule 4: real-run CDP timeout names the phase from the Error line, not the source line', () => {
    const result = classifyRunArtifacts(
      realRunIncompleteEvidence,
      'incomplete-evidence.json',
    )
    expect(result).toEqual({
      classification: 'capture-precondition',
      owner: 'harness',
      cause: 'cdp-timeout',
      evidence: {
        cdpMethod: 'Runtime.evaluate',
        component: 'DatePickerField',
        exitCode: 1,
        file: 'incomplete-evidence.json',
        phase: 'mobile:scenario-catalogue',
        run_id: 'datepickerfield-g10-20260904-r4',
        step: 'responsive-scenario-capture',
        story_id: 'components-forms-atoms-datepickerfield--path-docs',
      },
    })
  })

  test('rule 5: capture-readiness timeout is catalogue-missing only when the catalogue is absent', () => {
    const missing = classifyRunArtifacts(
      runArtifact([
        runStep(
          'responsive-scenario-capture',
          1,
          'Error: Path parity catalogue did not become capture-ready within 30 seconds: {"cataloguePresent":false,"documentReady":true}',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(missing.classification).toBe('catalogue-missing')
    expect(missing.owner).toBe('story')
    expect(missing.cause).toBe('capture-readiness-timeout')
    const waiting = classifyRunArtifacts(
      runArtifact([
        runStep(
          'responsive-scenario-capture',
          1,
          'Error: Path parity catalogue did not become capture-ready within 30 seconds: {"cataloguePresent":true,"unresolvedTargetCount":1}',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(waiting.classification).toBe('catalogue-waiting')
    expect(waiting.owner).toBe('harness')
  })

  test('rule 6: play contract failure surfaced by the capture driver', () => {
    const result = classifyRunArtifacts(
      runArtifact([
        runStep(
          'responsive-scenario-capture',
          1,
          'Error: Path parity play contract leaked 1 visible owned overlay(s).',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(result.classification).toBe('play-failure')
    expect(result.cause).toBe(
      'play-contract: Path parity play contract leaked 1 visible owned overlay(s).',
    )
  })

  test('rule 7: capture driver geometry failure', () => {
    const result = classifyRunArtifacts(
      runArtifact([
        runStep(
          'responsive-scenario-capture',
          1,
          'Error: Hover owned overlay is outside the screenshot viewport after 3 attempts: menu path {"x":1}',
        ),
      ]),
      'incomplete-evidence.json',
    )
    expect(result.classification).toBe('capture-precondition')
    expect(result.cause).toStartWith('capture-driver: Hover owned overlay is outside')
  })

  test('rule 8: unmatched step error is unclassified', () => {
    const result = classifyRunArtifacts(
      runArtifact([runStep('responsive-scenario-capture', 1, 'Error: something novel')]),
      'incomplete-evidence.json',
    )
    expect(result).toMatchObject({
      classification: 'unclassified',
      owner: 'none',
      cause: 'unmatched-step-error: something novel',
    })
    const silent = classifyRunArtifacts(
      runArtifact([runStep('component-tracker-verdict-record', 1)]),
      'incomplete-evidence.json',
    )
    expect(silent.cause).toBe('unmatched-step-error')
  })

  test('rule 9: every complete status', () => {
    for (const status of ['passed', 'accepted-difference', 'awaiting_visual_approval']) {
      const result = classifyRunArtifacts(
        runArtifact([runStep('storybook-interaction-a11y', 0)], { status }),
        'parity-verdict.json',
      )
      expect(result).toEqual({
        classification: 'complete',
        owner: 'none',
        cause: 'run-complete',
        evidence: {
          component: 'Select',
          file: 'parity-verdict.json',
          run_id: 'select-probe-fixture',
          story_id: 'components-forms-atoms-select--path-docs',
        },
      })
    }
  })

  test('rule 9: failed verdict with clean steps is a measurement mismatch', () => {
    const result = classifyRunArtifacts(
      runArtifact([runStep('computed-style-catalogue', 3)], {
        status: 'failed',
        checks: {
          computedStyleMeasurement: false,
          noHorizontalOverflow: false,
          responsiveCapture: true,
        },
        counts: { computedStyleResidualMismatchCount: 7 },
      }),
      'parity-verdict.json',
    )
    expect(result).toMatchObject({
      classification: 'measurement-mismatch',
      owner: 'facade',
      cause: 'gates-failed',
      evidence: {
        computedStyleResidualMismatchCount: 7,
        failedChecks: 'computedStyleMeasurement,noHorizontalOverflow',
      },
    })
  })

  test('exit 3 on the measurement step is a measurement, not a failing step', () => {
    const result = classifyRunArtifacts(
      runArtifact([runStep('computed-style-catalogue', 3)], {
        status: 'failed',
        checks: {},
      }),
      'parity-verdict.json',
    )
    expect(result.classification).toBe('measurement-mismatch')
  })

  test('failure priority outranks artifact order and a completed status', () => {
    const result = classifyRunArtifacts(
      runArtifact(
        [
          runStep(
            'responsive-scenario-capture',
            1,
            'Error: CDP command timed out: Runtime.evaluate [phase: mobile]',
          ),
          runStep('computed-style-catalogue', 2, 'Error: non-loopback CDP endpoint'),
        ],
        { status: 'passed' },
      ),
      'parity-verdict.json',
    )
    expect(result).toMatchObject({
      classification: 'browser-identity',
      owner: 'browser-custody',
      cause: 'identity-refused: non-loopback CDP endpoint',
      evidence: { step: 'computed-style-catalogue', exitCode: 2 },
    })
  })

  test('orders matching failures by the producer step order and ignores successful error text', () => {
    const result = classifyRunArtifacts(
      runArtifact([
        runStep(
          'responsive-scenario-capture',
          1,
          'Error: Path parity play capture error',
        ),
        runStep(
          'computed-style-catalogue',
          2,
          'Error: Path parity play measurement error',
        ),
        runStep('storybook-interaction-a11y', 0, 'Error: non-loopback CDP endpoint'),
      ]),
      'incomplete-evidence.json',
    )
    expect(result).toMatchObject({
      classification: 'play-failure',
      cause: 'play-contract: Path parity play measurement error',
      evidence: { step: 'computed-style-catalogue' },
    })
  })

  test('unknown status with clean steps is unclassified', () => {
    const result = classifyRunArtifacts(
      runArtifact([], { status: 'incomplete' }),
      'incomplete-evidence.json',
    )
    expect(result).toMatchObject({
      classification: 'unclassified',
      cause: 'unknown-status',
    })
  })

  test('numeric-string exit codes are coerced', () => {
    const result = classifyRunArtifacts(
      runArtifact([runStep('storybook-interaction-a11y', '1', 'Error: boom')]),
      'incomplete-evidence.json',
    )
    expect(result.classification).toBe('storybook-proof-failure')
    expect(result.evidence.exitCode).toBe(1)
  })
})

describe('summariseStepError', () => {
  test('prefers the Error line and drops stack, path and file:// lines', () => {
    const summary = summariseStepError(
      [
        'file:///a/b.mjs:80',
        '    new Error(`x ${y}`),',
        '/Users/someone/thing',
        'Error: real   cause\there',
        '    at fn (file:///a/b.mjs:1:1)',
        'node:internal/timers:594',
      ].join('\n'),
    )
    expect(summary).toBe('real cause here')
  })

  test('falls back to the first non-empty line', () => {
    expect(summariseStepError('\n  plain failure text  \n')).toBe('plain failure text')
  })

  test('truncates at 200 characters with an ellipsis', () => {
    const summary = summariseStepError(`Error: ${'x'.repeat(300)}`)
    expect(summary).toHaveLength(200)
    expect(summary.endsWith('…')).toBe(true)
  })

  test('empty in, empty out', () => {
    expect(summariseStepError('')).toBe('')
  })
})

describe('probe-story-failure CLI', () => {
  test('--help exits 0 with usage', async () => {
    const result = await probe(['--help'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      '--readiness <file.json> | --run <artifact-directory>',
    )
  })

  test('invalid inputs exit 2', async () => {
    await withTempDir(async (directory) => {
      writeFileSync(join(directory, 'bad.json'), '{not json')
      mkdirSync(join(directory, 'empty-run'))
      const cases: string[][] = [
        [],
        ['--bogus'],
        ['--readiness', join(directory, 'absent.json')],
        ['--readiness', join(directory, 'bad.json')],
        ['--run', join(directory, 'empty-run')],
      ]
      for (const args of cases) {
        const result = await probe(args)
        expect(result.exitCode).toBe(2)
        expect(result.stdout).toBe('')
        expect(result.stderr).toStartWith('probe-story-failure: ')
      }
    })
  })

  test('readiness fixture exits 0 with the contract envelope', async () => {
    await withTempDir(async (directory) => {
      const path = join(directory, 'ready.json')
      writeFileSync(path, JSON.stringify(readyEvidence))
      const result = await probe(['--readiness', path])
      expect(result.exitCode).toBe(0)
      const parsed = JSON.parse(result.stdout)
      expect(parsed).toMatchObject({
        contract: 'path-component-parity.story-failure-probe',
        schema_version: '1',
        source: { kind: 'readiness', path },
        classification: 'ready',
        next_safe_action: expectedNextSafeActions.ready,
      })
      expect(Object.keys(parsed)).toEqual([
        'contract',
        'schema_version',
        'source',
        'classification',
        'owner',
        'cause',
        'evidence',
        'next_safe_action',
      ])
    })
  })

  test('stale real-run fixture exits 3, prefers incomplete-evidence.json, and is byte-deterministic', async () => {
    await withTempDir(async (directory) => {
      writeFileSync(
        join(directory, 'incomplete-evidence.json'),
        JSON.stringify(realRunIncompleteEvidence),
      )
      // Older failed evidence still takes precedence over a fresh completed verdict.
      const oldTime = new Date('2000-01-01T00:00:00Z')
      utimesSync(join(directory, 'incomplete-evidence.json'), oldTime, oldTime)
      writeFileSync(
        join(directory, 'parity-verdict.json'),
        JSON.stringify(runArtifact([], { status: 'passed' })),
      )
      const first = await probe(['--run', directory])
      const second = await probe(['--run', directory])
      expect(first.exitCode).toBe(3)
      expect(first.stdout).toBe(second.stdout)
      const parsed = JSON.parse(first.stdout)
      expect(parsed.source).toEqual({
        kind: 'run',
        path: directory,
        file: 'incomplete-evidence.json',
      })
      expect(parsed.classification).toBe('capture-precondition')
      expect(parsed.evidence.phase).toBe('mobile:scenario-catalogue')
      expect(parsed.next_safe_action).toBe(
        expectedNextSafeActions['capture-precondition'],
      )
      expect(first.stdout).not.toContain('file://')
      expect(first.stdout).not.toContain('/Users/someone')
    })
  })

  test('malformed preferred evidence cannot fall through to a completed sibling artifact', async () => {
    await withTempDir(async (directory) => {
      writeFileSync(join(directory, 'incomplete-evidence.json'), '{broken')
      writeFileSync(
        join(directory, 'parity-verdict.json'),
        JSON.stringify({ status: 'passed' }),
      )
      const result = await probe(['--run', directory])
      expect(result.exitCode).toBe(2)
      expect(result.stdout).toBe('')
      expect(result.stderr).toBe(
        `probe-story-failure: malformed JSON: ${join(directory, 'incomplete-evidence.json')}\n`,
      )
    })
  })

  test('invalid ready-looking driver evidence exits 2 with its exact field diagnostic', async () => {
    await withTempDir(async (directory) => {
      const path = join(directory, 'invalid-readiness.json')
      writeFileSync(
        path,
        JSON.stringify({ ...readyEvidence, visibleOwnedOverlayCount: '0' }),
      )
      const result = await probe(['--readiness', path])
      expect(result).toEqual({
        exitCode: 2,
        stdout: '',
        stderr:
          'probe-story-failure: visibleOwnedOverlayCount must be a finite number or null\n',
      })
    })
  })

  test.each([
    ['Error: Path parity play contract leaked 1 overlay', 3, 'play-failure', 'story'],
    ['Error: non-loopback CDP endpoint', 3, 'browser-identity', 'browser-custody'],
    ['Error: new operational failure', 4, 'unclassified', 'none'],
  ])(
    'completed status cannot hide process failure %s',
    async (error, exitCode, classification, owner) => {
      await withTempDir(async (directory) => {
        writeFileSync(
          join(directory, 'parity-verdict.json'),
          JSON.stringify(
            runArtifact([runStep('responsive-scenario-capture', 1, error)], {
              status: 'passed',
            }),
          ),
        )
        const result = await probe(['--run', directory])
        expect(result.exitCode).toBe(exitCode)
        expect(result.stderr).toBe('')
        expect(JSON.parse(result.stdout)).toMatchObject({ classification, owner })
      })
    },
  )

  test('every next_safe_action matches the hand-transcribed table', () => {
    for (const classification of expectedClassifications) {
      expect(typeof expectedNextSafeActions[classification]).toBe('string')
    }
    expect(Object.keys(expectedNextSafeActions).sort()).toEqual(
      [...expectedClassifications].sort(),
    )
  })
})
