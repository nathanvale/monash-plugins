import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, describe, expect, test } from 'bun:test'

import type { AcceptedDifference, StepResult } from './run-scenario-parity'
import {
  buildVerdict,
  CommandError,
  compactPlan,
  compactVerdict,
  enforceEvidenceCompleteness,
  persistIncompleteEvidence,
  projectScenarioParityPlan,
  resolveStorybookProofStep,
  runStep,
  scenarioEvidenceCompleteness,
  shouldRecordVerdict,
  storyFileCandidatesFromStorybookMetadata,
  summarizeResponsiveCoverage,
  validateAcceptedDifference,
  validResponsiveReport,
} from './run-scenario-parity'
import type {
  StorybookProofCacheInputs,
  StorybookProofProvenance,
} from './storybook-proof-cache'
import {
  readStorybookProofCache,
  replayStorybookProof,
  writeStorybookProofCache,
} from './storybook-proof-cache'

const script = resolve(import.meta.dir, 'run-scenario-parity.ts')

// Independent oracle: hand-transcribed from restored-driver --help; never derive or parse.
const responsiveCaptureAllowedFlags = new Set<string>([
  '--browser-session',
  '--component',
  '--execute',
  '--help',
  '--run-id',
  '--story-id',
  '--story-url',
  '--url-base',
])

// Independent oracle: hand-transcribed from restored-driver --help; never derive or parse.
const measurementAllowedFlags = new Set<string>([
  '--browser-session',
  '--catalogue-story',
  '--help',
  '--json',
  '--output',
  '--properties',
  '--reference-disabled-selector',
  '--reference-selector',
  '--reference-story',
  '--states',
  '--storybook-url',
  '--target-disabled-selector',
  '--target-selector',
  '--target-story',
  '--transition-wait-ms',
])

describe('run-scenario-parity CLI', () => {
  test('renders help without executing proof owners', async () => {
    const result = await runCli(['--help'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Plan or execute one complete Path docs parity proof')
    expect(result.stdout).toContain('--execute')
    expect(result.stdout).not.toContain('--storybook-url')
  })

  test.each([
    { args: ['orphan'], message: 'Unexpected argument: orphan' },
    { args: ['--unknown'], message: 'Missing value for --unknown.' },
    { args: ['--component', '--execute'], message: 'Missing value for --component.' },
    { args: ['--component', 'Select'], message: 'Missing required --story-id.' },
    { args: ['--run-id', 'run'], message: 'Missing required --component.' },
    {
      args: ['--component', 'Select', '--story-id', 'story'],
      message: 'Missing required --run-id.',
    },
    {
      args: ['--unknown', 'value', '--component', 'Select'],
      message: 'Unknown option: --unknown',
    },
    { args: ['--handoff'], message: 'Missing value for --handoff.' },
    {
      args: ['--handoff', 'retired', 'orphan'],
      message: 'Unexpected argument: orphan',
    },
    {
      args: ['--unknown', 'value', '--handoff', 'retired'],
      message:
        '--handoff and the browser-connect handoff were retired; pass --browser-session <agent-browser session> instead.',
    },
  ])('preserves parser refusal precedence for $args', async ({ args, message }) => {
    expect(await runCli([...args])).toEqual({
      exitCode: 2,
      stdout: '',
      stderr: `path-component-parity-loop: ${message}\n`,
    })
  })

  test('help preempts malformed and retired options anywhere in argv', async () => {
    const expected = await runCli(['--help'])
    expect(expected.exitCode).toBe(0)
    expect(expected.stderr).toBe('')
    expect(await runCli(['orphan', '--handoff', '-h'])).toEqual(expected)
  })

  test('does not record an executing evidence-only verdict', () => {
    expect(shouldRecordVerdict({ execute: true, evidenceOnly: true })).toBe(false)
  })

  test('records an executing non-evidence-only verdict', () => {
    expect(shouldRecordVerdict({ execute: true, evidenceOnly: false })).toBe(true)
  })

  test('does not record a planned evidence-only verdict', () => {
    expect(shouldRecordVerdict({ execute: false, evidenceOnly: true })).toBe(false)
  })

  test('does not record a planned non-evidence-only verdict', () => {
    expect(shouldRecordVerdict({ execute: false, evidenceOnly: false })).toBe(false)
  })

  test('documents evidence-only execution in help', async () => {
    const result = await runCli(['--help'])

    expect(result.stdout).toContain('--evidence-only')
  })

  test('derives a nested Path docs file from Storybook-owned metadata', () => {
    expect(
      storyFileCandidatesFromStorybookMetadata({
        component: 'TableScroll',
        storyId: 'datatable-atoms-tablescroll--path-docs',
        index: { entries: {} },
        components: {
          components: {
            'datatable-atoms-tablescroll': {
              id: 'datatable-atoms-tablescroll',
              name: 'TableScroll',
              path: './src/ui/data-table/TableScroll/TableScroll.stories.tsx',
            },
          },
        },
      }),
    ).toEqual(['src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx'])
  })

  test('prefers the exact Storybook index import before the component-owner fallback', () => {
    expect(
      storyFileCandidatesFromStorybookMetadata({
        component: 'TableScroll',
        storyId: 'datatable-atoms-tablescroll--path-docs',
        index: {
          entries: {
            'datatable-atoms-tablescroll--path-docs': {
              importPath:
                './src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx',
            },
          },
        },
        components: {
          components: {
            stale: {
              id: 'datatable-atoms-tablescroll',
              name: 'TableScroll',
              path: './src/ui/TableScroll/TableScroll.stories.tsx',
            },
          },
        },
      }),
    ).toEqual([
      'src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx',
      'src/ui/TableScroll/TableScrollPathVisualParity.stories.tsx',
    ])
  })

  test('wires the Storybook metadata candidate into the TableScroll proof plan', () => {
    const [storyFile] = storyFileCandidatesFromStorybookMetadata({
      component: 'TableScroll',
      storyId: 'datatable-atoms-tablescroll--path-docs',
      index: {
        entries: {
          'datatable-atoms-tablescroll--path-docs': {
            importPath:
              './src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx',
          },
        },
      },
      components: {},
    })
    expect(storyFile).toBe(
      'src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx',
    )
    if (!storyFile)
      throw new Error('Expected the canonical TableScroll metadata candidate')
    expect(
      existsSync(resolve(import.meta.dir, '../../../packages/portal-ui', storyFile)),
    ).toBe(true)
    const parsed = projectScenarioParityPlan({
      component: 'TableScroll',
      storyId: 'datatable-atoms-tablescroll--path-docs',
      storyFile,
      runId: 'tablescroll-nested-story-discovery',
      execute: false,
      json: true,
      compact: false,
    })

    if (parsed.status !== 'ready') throw new Error('expected ready plan')
    expect(parsed.plan.storyFile).toBe(
      'src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx',
    )
    expect(parsed.plan.commands.storyTest).toContain(
      'src/ui/data-table/TableScroll/TableScrollPathVisualParity.stories.tsx',
    )
  })

  const selectPlanArgs = [
    '--component',
    'Select',
    '--story-id',
    'components-forms-atoms-select--path-docs',
    '--run-id',
    'select-parity-proof',
    '--browser-session',
    'blocked-plan-must-not-touch-browser',
  ]

  test('projects command arrays without Browser Use argv elements', () => {
    const parsed = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId: 'select-command-projection',
      execute: false,
      json: true,
      compact: false,
    })

    if (parsed.status !== 'ready') throw new Error('expected ready plan')
    for (const command of [
      parsed.plan.commands.storyTest,
      parsed.plan.commands.measurement,
      parsed.plan.commands.responsiveCapture,
      parsed.plan.commands.ownerRecord,
    ]) {
      expect(command).not.toContain('browser-use')
      // The browser-use profile lanes carry Nathan's identity-bearing Chrome
      // profiles. They are a different route from this localhost measurement,
      // whose browser must be one agent-browser launched for the run.
      expect(command).not.toContain('browser-lane')
    }
  })

  test('names the browser-use profile lane boundary in help', async () => {
    const result = await runCli(['--help'])

    expect(result.stdout).toContain('agent-browser-chrome-<uuid>')
    expect(result.stdout).toContain(
      'agent-browser session id --scope worktree --prefix mrds-parity',
    )
    expect(result.stdout).toContain('browser-lane health is not a gate for it')
  })

  test('keeps projected child argv flags within restored driver vocabularies', () => {
    const parsed = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId: 'select-cli-vocabulary-contract',
      execute: false,
      json: true,
      compact: false,
    })

    if (parsed.status !== 'ready') throw new Error('expected ready plan')

    const responsiveCaptureFlags = parsed.plan.commands.responsiveCapture.filter(
      (argument) => argument.startsWith('--'),
    )
    const measurementFlags = parsed.plan.commands.measurement.filter((argument) =>
      argument.startsWith('--'),
    )

    expect(
      responsiveCaptureFlags.filter((flag) => !responsiveCaptureAllowedFlags.has(flag)),
    ).toEqual([])
    expect(measurementFlags.filter((flag) => !measurementAllowedFlags.has(flag))).toEqual(
      [],
    )
  })

  test('omits the Storybook session from every child command argv', () => {
    const parsed = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId: 'select-session-command-contract',
      storybookSession: 'storybook-doctor-42',
      execute: false,
      json: true,
      compact: false,
    })

    if (parsed.status !== 'ready') throw new Error('expected ready plan')
    expect(parsed.plan.commands.storyTest).not.toContain('--storybook-session')
    expect(parsed.plan.commands.responsiveCapture).not.toContain('--storybook-session')
  })

  test('accepts a minimal executed responsive report for the current run', () => {
    const report = {
      status: 'executed',
      runId: 'minimal-responsive-report',
      viewports: [{ name: 'desktop' }],
      scenarioCaptures: [{ scenarioId: 'default' }],
      captures: [{ viewport: 'desktop' }],
    }

    expect(validResponsiveReport(report, 'minimal-responsive-report')).toBe(true)
  })

  test('rejects a minimal executed responsive report from another run', () => {
    const report = {
      status: 'executed',
      runId: 'different-responsive-report',
      viewports: [{ name: 'desktop' }],
      scenarioCaptures: [{ scenarioId: 'default' }],
      captures: [{ viewport: 'desktop' }],
    }

    expect(validResponsiveReport(report, 'minimal-responsive-report')).toBe(false)
  })

  test('sets currentRunArtifacts for the gate-match-fixture', async () => {
    const verdict = await buildSelectGateVerdict({
      runId: 'gate-match-fixture',
      measurementComponent: 'Select',
      responsiveRunIdentity: { runId: 'gate-match-fixture' },
    })

    expect(verdict.checks.currentRunArtifacts).toBe(true)
  })

  test('rejects currentRunArtifacts for the gate-run-mismatch-fixture', async () => {
    const verdict = await buildSelectGateVerdict({
      runId: 'gate-run-mismatch-fixture',
      measurementComponent: 'Select',
      responsiveRunIdentity: { runId: 'some-other-run-id' },
    })

    expect(verdict.checks.currentRunArtifacts).toBe(false)
  })

  test('rejects currentRunArtifacts for the gate-component-mismatch-fixture', async () => {
    const verdict = await buildSelectGateVerdict({
      runId: 'gate-component-mismatch-fixture',
      measurementComponent: 'WrongComponent',
      responsiveRunIdentity: { runId: 'gate-component-mismatch-fixture' },
    })

    expect(verdict.checks.currentRunArtifacts).toBe(false)
  })

  test('rejects currentRunArtifacts for the gate-legacy-run-id-only-fixture', async () => {
    const verdict = await buildSelectGateVerdict({
      runId: 'gate-legacy-run-id-only-fixture',
      measurementComponent: 'Select',
      responsiveRunIdentity: { run_id: 'gate-legacy-run-id-only-fixture' },
    })

    expect(verdict.checks.currentRunArtifacts).toBe(false)
  })

  test('projects the receipt-backed plan before Doctor, artifact, tracker, or transport work', async () => {
    const artifactDirectory = resolve(
      import.meta.dir,
      '../../../packages/portal-ui/tools/component-tracker/context/artifacts',
      'select-parity-proof',
    )
    const trackerStatePath = resolve(
      import.meta.dir,
      '../../../packages/portal-ui/tools/component-tracker/context/state.json',
    )
    const stateBefore = createHash('sha256')
      .update(readFileSync(trackerStatePath))
      .digest('hex')
    const full = await runCli([...selectPlanArgs, '--json'])
    const compact = await runCli([...selectPlanArgs, '--json', '--compact'])

    expect(full.exitCode).toBe(0)
    expect(compact.exitCode).toBe(0)
    expect(compact.stderr).toBe('')

    const fullParsed = JSON.parse(full.stdout)
    const compactParsed = JSON.parse(compact.stdout)

    expect(compactParsed.status).toBe(fullParsed.status)
    expect(compactParsed.mode).toBe(fullParsed.mode)
    expect(compactParsed.plan.component).toBe(fullParsed.plan.component)
    expect(compactParsed.plan.storyId).toBe(fullParsed.plan.storyId)
    expect(compactParsed.plan.runId).toBe(fullParsed.plan.runId)
    expect(compactParsed.plan.verdictPath).toBe(fullParsed.plan.verdictPath)
    expect(compactParsed.plan.responsiveReport).toBe(fullParsed.plan.responsiveReport)
    expect(compactParsed.plan.measurementEvidence).toBe(
      fullParsed.plan.measurementEvidence,
    )

    expect(fullParsed).toMatchObject({
      status: 'ready',
      mode: 'plan',
    })
    expect(compactParsed.plan.commands).toBeUndefined()
    expect(fullParsed.plan.commands).toBeDefined()
    expect(full.stdout).toContain('storybook-doctor-owned-session')
    expect(full.stdout).toContain('responsive-capture.mjs')
    expect(existsSync(artifactDirectory)).toBe(false)
    expect(
      createHash('sha256').update(readFileSync(trackerStatePath)).digest('hex'),
    ).toBe(stateBefore)
  })

  test('keeps every failed check, failing step, and evidence path in a bounded compact verdict', () => {
    const full = failedVerdictFixture()
    const compact = compactVerdict(full)

    expect(compact.status).toBe('failed')
    expect(compact.component).toBe(full.component)
    expect(compact.story_id).toBe(full.story_id)
    expect(compact.run_id).toBe(full.run_id)
    expect(compact.next_safe_action).toBe(full.next_safe_action)
    expect(compact.evidence).toEqual(full.evidence)
    expect(compact.counts).toEqual(full.counts)

    expect(compact.checks).toEqual({
      storyInteractionAndA11y: false,
      ownerCheckpointRecorded: false,
    })
    expect(compact.checks_passed).toBe(9)
    expect(compact.steps).toEqual([
      { id: 'storybook-interaction-a11y', exitCode: 1, error: 'boom' },
    ])
    expect(compact.steps_passed).toBe(1)
    expect('owner_handback' in compact).toBe(false)

    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length)
  })

  test('keeps decisive plan paths and drops command arrays in the plan projection', () => {
    const projected = compactPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      storyFile: 'src/ui/Select/SelectPathVisualParity.stories.tsx',
      runId: 'select-parity-proof',
      storybookUrl: 'http://localhost:6103',
      acceptedDifferencePath: undefined,
      artifactDirectory: '/repo/artifacts/select-parity-proof',
      measurementOutput: '/repo/artifacts/select-parity-proof/computed-style.md',
      measurementEvidence: '/repo/artifacts/select-parity-proof/computed-style.json',
      responsiveReport: '/repo/artifacts/select-parity-proof/responsive-report.json',
      verdictPath: '/repo/artifacts/select-parity-proof/parity-verdict.json',
      commands: {
        storyTest: ['pnpm', 'run-storybook-tests'],
        measurement: ['bun', 'measure'],
        responsiveCapture: ['pnpm', 'responsive-capture.mjs'],
        ownerRecord: ['pnpm', 'component-tracker'],
      },
    })

    expect(projected).toMatchObject({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId: 'select-parity-proof',
      verdictPath: '/repo/artifacts/select-parity-proof/parity-verdict.json',
      responsiveReport: '/repo/artifacts/select-parity-proof/responsive-report.json',
    })
    expect((projected as Record<string, unknown>).commands).toBeUndefined()
  })

  test('emits the full plan through the public receipt bridge', () => {
    const parsed = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId: 'select-parity-proof',
      execute: false,
      json: true,
      compact: false,
    })

    expect(parsed).toMatchObject({
      status: 'ready',
      mode: 'plan',
      plan: {
        component: 'Select',
        storyId: 'components-forms-atoms-select--path-docs',
        commands: {
          storyTest: expect.arrayContaining(['run-storybook-tests']),
          measurement: expect.arrayContaining(['--catalogue-story']),
          responsiveCapture: expect.arrayContaining([
            expect.stringContaining('responsive-capture.mjs'),
            '--browser-session',
            '<agent-browser-session>',
          ]),
          ownerRecord: expect.arrayContaining([
            'component-tracker',
            'parity-record',
            '--execute',
          ]),
        },
      },
    })
    if (parsed.status !== 'ready') throw new Error('expected ready plan')
    expect('nextTarget' in parsed.plan.commands).toBe(false)
    expect(parsed.plan.verdictPath).toContain('parity-verdict.json')
  })

  test('keeps the owner record command in an evidence-only plan', () => {
    const parsed = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId: 'evidence-only-plan',
      execute: false,
      evidenceOnly: true,
      json: true,
      compact: false,
    })

    if (parsed.status !== 'ready') throw new Error('expected ready plan')
    expect(parsed.plan.commands.ownerRecord).toEqual(
      expect.arrayContaining(['component-tracker', 'parity-record', '--execute']),
    )
  })

  test('reports whether the owner verdict was recorded in the verdict shape', async () => {
    const runId = 'evidence-only-verdict-shape'
    const plan = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId,
      execute: true,
      evidenceOnly: true,
      json: true,
      compact: false,
    }).plan

    mkdirSync(plan.artifactDirectory, { recursive: true })
    try {
      writeFileSync(
        plan.measurementEvidence,
        JSON.stringify({
          contract: 'path-component-parity.computed-style-diff',
          component: 'Select',
          summary: { scenarios: 1, mismatches: 0 },
        }),
      )
      writeFileSync(
        plan.responsiveReport,
        JSON.stringify({
          status: 'executed',
          runId,
          viewports: [{ name: 'desktop' }],
          scenarioCaptures: [{ scenarioId: 'default' }],
          captures: [{ viewport: 'desktop' }],
        }),
      )

      const proofSteps = [
        {
          id: 'storybook-interaction-a11y',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
        {
          id: 'computed-style-catalogue',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
        {
          id: 'responsive-scenario-capture',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
      ]
      const ownerRecord = {
        id: 'component-tracker-verdict-record',
        command: [],
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          action: 'component-parity-record',
          data: {
            record: {
              verdict: 'awaiting_visual_approval',
              candidateVerdict: 'passed',
            },
          },
        }),
        stderr: '',
      }

      const evidenceOnlyVerdict = await buildVerdict(
        {
          component: 'Select',
          storyId: 'components-forms-atoms-select--path-docs',
          runId,
          execute: true,
          evidenceOnly: true,
          json: true,
          compact: false,
        },
        plan,
        proofSteps,
        false,
        undefined,
      )
      const recordingVerdict = await buildVerdict(
        {
          component: 'Select',
          storyId: 'components-forms-atoms-select--path-docs',
          runId,
          execute: true,
          evidenceOnly: false,
          json: true,
          compact: false,
        },
        plan,
        [...proofSteps, ownerRecord],
        true,
        undefined,
      )

      expect(evidenceOnlyVerdict.checks.ownerCheckpointRecorded).toBe(false)
      expect(evidenceOnlyVerdict.recorded).toBe(false)
      expect(recordingVerdict.checks.ownerCheckpointRecorded).toBe(true)
      expect(recordingVerdict.recorded).toBe(true)
    } finally {
      rmSync(plan.artifactDirectory, { recursive: true, force: true })
    }
  })

  test('requires a verified browser session only when executing', async () => {
    const result = await runCli([
      '--component',
      'Select',
      '--story-id',
      'components-forms-atoms-select--path-docs',
      '--run-id',
      'select-parity-proof',
      '--execute',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('--browser-session is required with --execute')
  })

  test('rejects the retired browser-connect handoff flag with the new form', async () => {
    const result = await runCli([
      '--component',
      'Select',
      '--story-id',
      'components-forms-atoms-select--path-docs',
      '--run-id',
      'select-parity-proof',
      '--handoff',
      '/tmp/retired-envelope-not-read.json',
      '--execute',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain(
      '--handoff and the browser-connect handoff were retired',
    )
    expect(result.stderr).toContain('--browser-session')
  })

  test('rejects a freehand Storybook URL before qualification allocates a run', async () => {
    const result = await runCli([
      '--component',
      'DatePickerField',
      '--story-id',
      'components-forms-atoms-datepickerfield--path-docs',
      '--run-id',
      'freehand-final-qualification',
      '--storybook-url',
      'http://localhost:6006',
      '--browser-session',
      'not-used-before-doctor-gate',
      '--execute',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('Unknown option: --storybook-url')
  })

  test('requires an exact Doctor session before artifact work', async () => {
    const runId = 'blocked-readiness-must-not-allocate'
    const artifactDirectory = resolve(
      import.meta.dir,
      '../../../packages/portal-ui/tools/component-tracker/context/artifacts',
      runId,
    )
    const result = await runCli([
      '--component',
      'DatePickerField',
      '--story-id',
      'components-forms-atoms-datepickerfield--path-docs',
      '--run-id',
      runId,
      '--browser-session',
      'readiness-blocks-before-browser-touch',
      '--execute',
      '--json',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('--storybook-session is required with --execute')
    expect(existsSync(artifactDirectory)).toBe(false)
  })

  test('keeps zero-capture navigation failures diagnostic-only', () => {
    const verdict = failedVerdictFixture()
    verdict.steps = [
      { id: 'storybook-interaction-a11y', exitCode: 0 },
      { id: 'computed-style-catalogue', exitCode: 1, error: 'context destroyed' },
      { id: 'responsive-scenario-capture', exitCode: 1, error: 'websocket closed' },
    ]
    verdict.counts = {
      ...verdict.counts,
      scenarios: 0,
      scenarioCaptures: 0,
      expectedScenarioCaptures: 0,
      overlayCaptures: 0,
      expectedOverlayCaptures: 0,
      expandedMatrixCaptures: 0,
      matrixScrollCaptures: 0,
    }

    expect(scenarioEvidenceCompleteness(verdict)).toEqual({
      complete: false,
      reasons: [
        'Computed-style catalogue proof has no scenarios.',
        'Responsive capture step is absent.',
        'Responsive scenario captures are incomplete.',
        'Whole-matrix coverage evidence is absent.',
      ],
    })
  })

  test('allows a complete mismatching sweep to reach the guarded tracker record', () => {
    const verdict = failedVerdictFixture()
    verdict.steps = [
      { id: 'storybook-interaction-a11y', exitCode: 0 },
      { id: 'computed-style-catalogue', exitCode: 3, error: 'one mismatch' },
      { id: 'responsive-scenario-capture', exitCode: 0 },
    ]
    verdict.counts = {
      ...verdict.counts,
      scenarios: 12,
      scenarioCaptures: 72,
      expectedScenarioCaptures: 72,
      overlayCaptures: 6,
      expectedOverlayCaptures: 6,
      expandedMatrixCaptures: 1,
      matrixScrollCaptures: 0,
    }

    expect(scenarioEvidenceCompleteness(verdict)).toEqual({
      complete: true,
      reasons: [],
    })
  })

  test('does not accept a successful-looking stale report from a failed current child', () => {
    const verdict = failedVerdictFixture()
    verdict.steps = [
      { id: 'storybook-interaction-a11y', exitCode: 0 },
      { id: 'computed-style-catalogue', exitCode: 1, error: 'receipt binding changed' },
      { id: 'responsive-scenario-capture', exitCode: 0 },
    ]
    verdict.counts = singleScenarioCounts(verdict.counts)

    expect(scenarioEvidenceCompleteness(verdict)).toMatchObject({
      complete: false,
      reasons: ['Computed-style catalogue proof has no scenarios.'],
    })
  })

  test('rejects evidence files whose declared run does not bind to the current verdict', () => {
    const verdict = failedVerdictFixture()
    verdict.checks = { ...verdict.checks, currentRunArtifacts: false }
    verdict.steps = [
      { id: 'storybook-interaction-a11y', exitCode: 0 },
      { id: 'computed-style-catalogue', exitCode: 0 },
      { id: 'responsive-scenario-capture', exitCode: 0 },
    ]
    verdict.counts = singleScenarioCounts(verdict.counts)

    expect(scenarioEvidenceCompleteness(verdict)).toMatchObject({
      complete: false,
      reasons: ['Current-run artifacts are absent.'],
    })
  })

  test('requires a complete governed declaration for an accepted difference', () => {
    expect(validateAcceptedDifference(acceptedDifferenceFixture())).toEqual({
      ok: true,
      difference: expect.objectContaining({ component: 'RadioButton' }),
    })

    expect(
      validateAcceptedDifference({
        contract: 'path-component-parity.accepted-difference',
        schema_version: '2',
        component: 'BodyCell',
        scope: 'Deferred component.',
        owner: 'DataTable second-plan governance',
        reason: 'Governance gate is closed.',
        release_boundary: 'Current parity campaign.',
        follow_up: '',
        skipped_evidence: ['computed-style-measurement'],
      }),
    ).toMatchObject({ ok: false, field: 'follow_up' })
  })

  test('rejects schema version 1 accepted differences with migration guidance', () => {
    expect(
      validateAcceptedDifference({
        ...acceptedDifferenceFixture(),
        schema_version: '1',
      }),
    ).toMatchObject({
      ok: false,
      field: 'schema_version',
      message:
        'schema_version 1 records used the whole-step skip and are no longer accepted; migrate to schema_version 2 with structured exemptions.',
    })
  })

  test.each([
    ['contract', 'wrong', 'Unexpected contract.'],
    ['schema_version', 2, 'Unsupported schema.'],
    ['component', '', 'component must be a non-empty string.'],
    ['scope', '  ', 'scope must be a non-empty string.'],
    ['owner', null, 'owner must be a non-empty string.'],
    ['reason', 3, 'reason must be a non-empty string.'],
    ['release_boundary', [], 'release_boundary must be a non-empty string.'],
    ['follow_up', undefined, 'follow_up must be a non-empty string.'],
    ['exemptions', [], 'exemptions must be a non-empty array of objects.'],
    ['exemptions', {}, 'exemptions must be a non-empty array of objects.'],
    ['skipped_evidence', [], 'skipped_evidence must name at least one omitted proof.'],
    ['skipped_evidence', [' '], 'skipped_evidence must name at least one omitted proof.'],
    ['skipped_evidence', [1], 'skipped_evidence must name at least one omitted proof.'],
  ])('rejects invalid declaration field %s (%j)', (field, value, message) => {
    expect(
      validateAcceptedDifference({ ...acceptedDifferenceFixture(), [field]: value }),
    ).toEqual({ ok: false, field, message })
  })

  test.each([
    [null, 'exemptions[0]', 'Each exemption must be an object.'],
    [[], 'exemptions[0]', 'Each exemption must be an object.'],
    ['exemption', 'exemptions[0]', 'Each exemption must be an object.'],
    [{ id: ' ' }, 'exemptions[0].id', 'Exemption id must be a non-empty string.'],
    [{ id: 1 }, 'exemptions[0].id', 'Exemption id must be a non-empty string.'],
    [
      { id: 'unsupported', kind: 'other' },
      'exemptions[0].kind',
      'Exemption kind must be computed-style, overlay, or accessibility.',
    ],
    [
      { id: 'style', kind: 'computed-style', layer: '' },
      'exemptions[0].layer',
      'Computed-style exemption layer must be a non-empty string.',
    ],
    [
      { id: 'style', kind: 'computed-style', layer: 'radio-button', property: ' ' },
      'exemptions[0].property',
      'Computed-style exemption property must be a non-empty string.',
    ],
  ])('rejects malformed exemption %j', (entry, field, message) => {
    expect(
      validateAcceptedDifference({ ...acceptedDifferenceFixture(), exemptions: [entry] }),
    ).toEqual({ ok: false, field, message })
  })

  test.each([
    ['scenarios', [], 'scenarios must be * or a non-empty string array.'],
    ['scenarios', [' '], 'scenarios must be * or a non-empty string array.'],
    ['scenarios', [1], 'scenarios must be * or a non-empty string array.'],
    ['scenarios', 'popup', 'scenarios must be * or a non-empty string array.'],
    ['expectedDeltaCount', 0, 'expectedDeltaCount must be a positive integer.'],
    ['expectedDeltaCount', -1, 'expectedDeltaCount must be a positive integer.'],
    ['expectedDeltaCount', 1.5, 'expectedDeltaCount must be a positive integer.'],
    ['expectedDeltaCount', '1', 'expectedDeltaCount must be a positive integer.'],
    ['expectedDeltaCount', 2 ** 53, 'expectedDeltaCount must be a positive integer.'],
    ['constantOffsetPx', Infinity, 'constantOffsetPx must be a finite number.'],
    ['constantOffsetPx', NaN, 'constantOffsetPx must be a finite number.'],
    ['constantOffsetPx', null, 'constantOffsetPx must be a finite number.'],
    ['constantOffsetPx', '1', 'constantOffsetPx must be a finite number.'],
  ])('rejects invalid measured scope %s (%j) for both kinds', (field, value, message) => {
    for (const [kind, label] of [
      ['computed-style', 'Computed-style'],
      ['overlay', 'Overlay'],
    ]) {
      expect(
        validateAcceptedDifference({
          ...acceptedDifferenceFixture(),
          exemptions: [
            {
              id: 'measured',
              kind,
              layer: 'radio-button',
              property: 'width',
              facet: 'overlayWidth',
              scenarios: '*',
              expectedDeltaCount: 1,
              [field]: value,
            },
          ],
        }),
      ).toEqual({
        ok: false,
        field: `exemptions[0].${field}`,
        message: `${label} exemption ${message}`,
      })
    }
  })

  test('reports duplicate ids before inspecting a later exemption kind', () => {
    expect(
      validateAcceptedDifference({
        ...acceptedDifferenceFixture(),
        exemptions: [
          { id: 'same', kind: 'accessibility' },
          { id: 'same', kind: 'invalid' },
        ],
      }),
    ).toEqual({
      ok: false,
      field: 'exemptions[1].id',
      message: 'Exemption ids must be unique.',
    })
  })

  test('preserves metadata, measured selectors, scenario ownership and normalized proof ids', () => {
    const declaration = {
      ...acceptedDifferenceFixture(),
      owner: ' Nathan Vale ',
      exemptions: [
        {
          id: 'style',
          kind: 'computed-style',
          layer: 'radio-button',
          property: 'width',
          scenarios: ['popup', 'popup'],
          expectedDeltaCount: 1,
          ignored: true,
        },
        {
          id: 'geometry',
          kind: 'overlay',
          facet: 'overlayWidth',
          scenarios: '*',
          constantOffsetPx: -2,
          expectedDeltaCount: 1,
        },
        { id: 'a11y', kind: 'accessibility', ignored: true },
      ],
      skipped_evidence: ['a11y', 'style', 'geometry', 'a11y'],
    }
    const result = validateAcceptedDifference(declaration)
    expect(result).toEqual({
      ok: true,
      difference: {
        ...acceptedDifferenceFixture(),
        owner: ' Nathan Vale ',
        exemptions: [
          {
            id: 'style',
            kind: 'computed-style',
            layer: 'radio-button',
            property: 'width',
            scenarios: ['popup', 'popup'],
            expectedDeltaCount: 1,
          },
          {
            id: 'geometry',
            kind: 'overlay',
            facet: 'overlayWidth',
            scenarios: '*',
            constantOffsetPx: -2,
            expectedDeltaCount: 1,
          },
          { id: 'a11y', kind: 'accessibility' },
        ],
        skipped_evidence: ['a11y', 'style', 'geometry'],
      },
    })
    if (!result.ok) throw new Error('Expected accepted declaration')
    expect(JSON.stringify(result.difference.exemptions)).toBe(
      '[{"id":"style","kind":"computed-style","layer":"radio-button","property":"width","scenarios":["popup","popup"],"expectedDeltaCount":1},{"id":"geometry","kind":"overlay","facet":"overlayWidth","scenarios":"*","constantOffsetPx":-2,"expectedDeltaCount":1},{"id":"a11y","kind":"accessibility"}]',
    )
    const originalScenarios = declaration.exemptions[0]?.scenarios
    if (Array.isArray(originalScenarios)) originalScenarios.push('later')
    expect(result.difference.exemptions[0]).toMatchObject({
      scenarios: ['popup', 'popup'],
    })
  })

  test('CLI validates accepted differences before planning and enforces component ownership', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'accepted-difference-cli-'))
    const path = join(directory, 'difference.json')
    const args = [
      '--component',
      'RadioButton',
      '--story-id',
      'components-radio--path-docs',
      '--run-id',
      'accepted-difference-validation',
      '--accepted-difference',
      path,
      '--json',
    ]
    try {
      writeFileSync(
        path,
        JSON.stringify({ ...acceptedDifferenceFixture(), exemptions: [] }),
      )
      expect(await runCli(args)).toEqual({
        exitCode: 2,
        stdout: '',
        stderr:
          'path-component-parity-loop: Accepted difference exemptions: exemptions must be a non-empty array of objects.\n',
      })
      writeFileSync(
        path,
        JSON.stringify({ ...acceptedDifferenceFixture(), component: 'Select' }),
      )
      expect(await runCli(args)).toEqual({
        exitCode: 2,
        stdout: '',
        stderr:
          'path-component-parity-loop: Accepted difference component Select does not match RadioButton.\n',
      })
      writeFileSync(path, JSON.stringify(acceptedDifferenceFixture()))
      const result = await runCli(args)
      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe('')
      expect(JSON.parse(result.stdout).accepted_difference).toEqual(
        acceptedDifferenceFixture(),
      )
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('passes a matching accepted difference with raw and residual mismatch counts', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-matching-deltas',
      acceptedDifferenceFixture(),
      radioButtonWidthDeltas(),
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(true)
    expect(verdict.counts.scenarios).toBe(11)
    expect(verdict.counts.computedStyleMismatchCount).toBe(11)
    expect(verdict.counts.computedStyleMismatches).toBe(11)
    expect(verdict.counts.computedStyleResidualMismatchCount).toBe(0)
    expect(verdict.evidence.computedStyle).toContain('computed-style.json')
    expect(verdict.steps).toEqual(
      expect.arrayContaining([{ id: 'computed-style-catalogue', exitCode: 3 }]),
    )
  })

  test('fails an accepted difference when a residual mismatch remains', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-residual-mismatch',
      acceptedDifferenceFixture(),
      [
        ...radioButtonWidthDeltas(),
        radioButtonMinHeightResidual('scenario-residual::radio-button'),
      ],
    )

    expectOneResidualMismatch(verdict)
    expect(verdict.summary).toContain('RESIDUAL:')
  })

  test('names the residual cause when a record declares only accessibility exemptions', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-accessibility-only-residual',
      {
        ...acceptedDifferenceFixture(),
        exemptions: [{ id: 'vendor-calendar-svg-img-alt', kind: 'accessibility' }],
        skipped_evidence: ['vendor-calendar-svg-img-alt'],
      },
      [radioButtonMinHeightResidual('scenario-1::radio-button')],
    )

    expectOneResidualMismatch(verdict)
    expect(verdict.summary).toContain('RESIDUAL:')
  })

  test('fails when the deltas array disagrees with the summary mismatch count', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-evidence-drift',
      acceptedDifferenceFixture(),
      radioButtonWidthDeltas(),
      3,
      { mismatches: 12 },
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.summary).toContain('EVIDENCE DRIFT:')
  })

  test('fails an accepted difference when the declared offset flips sign', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-offset-sign-flip',
      acceptedDifferenceFixture(),
      Array.from({ length: 11 }, (_, index) => ({
        state: `scenario-${index + 1}::radio-button`,
        property: 'width',
        reference: '119.5625px',
        target: '100px',
        match: false,
      })),
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.summary).toContain('OFFSET DRIFT:')
  })

  test('fails an accepted difference when an exemption is stale', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-stale-exemption',
      acceptedDifferenceFixture({ layer: 'missing-layer' }),
      [],
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.summary).toContain('STALE EXEMPTION:')
  })

  test('fails an accepted difference when an exemption count drifts', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-count-drift',
      acceptedDifferenceFixture({ expectedDeltaCount: 10 }),
      radioButtonWidthDeltas(),
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.summary).toContain('COUNT DRIFT:')
  })

  test('fails an accepted difference when its constant offset drifts', async () => {
    const verdict = await buildRadioButtonVerdict(
      'accepted-difference-offset-drift',
      acceptedDifferenceFixture({ constantOffsetPx: 20 }),
      radioButtonWidthDeltas(),
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.summary).toContain('OFFSET DRIFT:')
  })

  test('rejects accepted differences whose skipped evidence ids do not match exemptions', () => {
    expect(
      validateAcceptedDifference({
        ...acceptedDifferenceFixture(),
        skipped_evidence: ['different-id'],
      }),
    ).toMatchObject({
      ok: false,
      field: 'skipped_evidence',
      message: 'skipped_evidence must name exactly the declared exemption ids.',
    })
  })

  test('rejects responsive evidence that did not reach a matrix right edge', () => {
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        captures: [{ assertions: { horizontalOverflow: false } }],
        scenarioCaptures: [
          { assertions: { targetVisible: true } },
          { assertions: { targetVisible: true } },
        ],
        matrixScrollCaptures: [
          {
            reachedStart: true,
            reachedEnd: false,
            positions: [0, 500],
            screenshots: ['start.png', 'middle.png'],
          },
        ],
      },
      1,
    )

    expect(summary.completeScenarioCapture).toBe(true)
    expect(summary.completeMatrixScrollCoverage).toBe(false)
    expect(summary.incompleteMatrixScrollCount).toBe(1)
  })

  test('accepts one complete expanded matrix as whole-matrix coverage', () => {
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }, { name: 'mobile' }],
        expandedMatrixCaptures: [
          {
            mode: 'expanded',
            screenshot: '/tmp/card-media-matrix-expanded.png',
            allRegionsFit: true,
            regions: [
              { clientWidth: 3477, scrollWidth: 3477 },
              { clientWidth: 3477, scrollWidth: 3477 },
            ],
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.expandedMatrixCaptureCount).toBe(1)
    expect(summary.invalidExpandedMatrixCaptureCount).toBe(0)
    expect(summary.completeMatrixScrollCoverage).toBe(true)
  })

  test('rejects incomplete expanded matrix evidence', () => {
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        expandedMatrixCaptures: [
          {
            mode: 'expanded',
            screenshot: '',
            allRegionsFit: true,
            regions: [{ clientWidth: 1200, scrollWidth: 1201 }],
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.invalidExpandedMatrixCaptureCount).toBe(1)
    expect(summary.completeMatrixScrollCoverage).toBe(false)
  })

  test('requires every declared owned overlay capture at every viewport', () => {
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }, { name: 'mobile' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            assertions: {
              overlayVisible: true,
              overlayFullyVisible: true,
              triggerExpanded: true,
              overlayRole: 'menu',
            },
          },
          {
            assertions: {
              overlayVisible: true,
              overlayFullyVisible: true,
              triggerExpanded: true,
              overlayRole: 'menu',
            },
          },
          {
            assertions: {
              overlayVisible: true,
              overlayFullyVisible: true,
              triggerExpanded: true,
              overlayRole: 'menu',
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.overlayCaptureCount).toBe(3)
    expect(summary.expectedOverlayCaptures).toBe(4)
    expect(summary.completeOverlayCapture).toBe(false)
  })

  test('accepts a declared listbox overlay with a held press review state', () => {
    const common = {
      expectedOverlayRole: 'listbox',
      overlayFullyVisible: true,
      overlayRole: 'listbox',
      overlayVisible: true,
      reviewItem: {
        backgroundColor: 'rgb(232, 238, 244)',
        color: 'rgb(51, 51, 51)',
        cursor: 'pointer',
        height: 48,
        state: 'press',
        stateSatisfied: true,
        width: 100,
      },
      triggerExpanded: true,
    }
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            scenarioId: 'inline-press',
            implementation: 'portal-ui',
            viewport: 'desktop',
            assertions: common,
          },
          {
            scenarioId: 'inline-press',
            implementation: 'path-mrds',
            viewport: 'desktop',
            assertions: common,
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.invalidOverlayCaptureCount).toBe(0)
    expect(summary.overlayParityMismatchCount).toBe(0)
    expect(summary.completeOverlayCapture).toBe(true)
  })

  test('rejects paired overlay geometry outside the half-pixel tolerance', () => {
    const common = {
      overlayVisible: true,
      overlayFullyVisible: true,
      triggerExpanded: true,
      overlayRole: 'menu',
      overlayHeight: 118,
      triggerRect: { x: 100, y: 100, bottom: 124 },
    }
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            scenarioId: 'popup',
            implementation: 'portal-ui',
            viewport: 'desktop',
            assertions: {
              ...common,
              overlayWidth: 160,
              overlayRect: { x: 100, y: 128, bottom: 246 },
            },
          },
          {
            scenarioId: 'popup',
            implementation: 'path-mrds',
            viewport: 'desktop',
            assertions: {
              ...common,
              overlayWidth: 184,
              overlayRect: { x: 100, y: 128, bottom: 246 },
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.overlayParityMismatchCount).toBe(1)
    // Capture completeness now means presence and validity only; geometry rejection is
    // proven by overlayParityMismatchCount, the named facet delta, and the verdict below.
    expect(summary.completeOverlayCapture).toBe(true)
    expect(summary.overlayParityDeltas).toEqual([
      {
        scenarioId: 'popup',
        viewport: 'desktop',
        facet: 'overlayWidth',
        reference: 160,
        target: 184,
      },
    ])
  })

  test('does not compare collision offsets from differently positioned matrix cells', () => {
    const common = {
      expectedOverlayRole: 'dialog',
      overlayFullyVisible: true,
      overlayHeight: 366,
      overlayRole: 'dialog',
      overlayVisible: true,
      overlayWidth: 326,
      reviewItem: null,
      triggerExpanded: true,
    }
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'zoom-200' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            scenarioId: 'calendar',
            implementation: 'portal-ui',
            viewport: 'zoom-200',
            assertions: {
              ...common,
              triggerRect: { x: 221, y: 10, bottom: 60 },
              overlayRect: { x: 221, y: 64, bottom: 430 },
            },
          },
          {
            scenarioId: 'calendar',
            implementation: 'path-mrds',
            viewport: 'zoom-200',
            assertions: {
              ...common,
              triggerRect: { x: 311, y: 10, bottom: 60 },
              overlayRect: { x: 273, y: 64, bottom: 430 },
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.overlayParityMismatchCount).toBe(0)
    expect(summary.completeOverlayCapture).toBe(true)
  })

  test('still rejects different offsets when paired triggers share a position', () => {
    const common = {
      expectedOverlayRole: 'dialog',
      overlayFullyVisible: true,
      overlayHeight: 366,
      overlayRole: 'dialog',
      overlayVisible: true,
      overlayWidth: 326,
      reviewItem: null,
      triggerExpanded: true,
      triggerRect: { x: 105, y: 270, bottom: 320 },
    }
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'mobile' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            scenarioId: 'calendar',
            implementation: 'portal-ui',
            viewport: 'mobile',
            assertions: {
              ...common,
              overlayRect: { x: 48, y: 324, bottom: 690 },
            },
          },
          {
            scenarioId: 'calendar',
            implementation: 'path-mrds',
            viewport: 'mobile',
            assertions: {
              ...common,
              overlayRect: { x: 41, y: 324, bottom: 690 },
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.overlayParityMismatchCount).toBe(1)
    // Capture completeness now means presence and validity only; geometry rejection is
    // proven by overlayParityMismatchCount, the named facet delta, and the verdict below.
    expect(summary.completeOverlayCapture).toBe(true)
    expect(summary.overlayParityDeltas).toEqual([
      {
        scenarioId: 'calendar',
        viewport: 'mobile',
        facet: 'anchorOffsetX',
        reference: -57,
        target: -64,
      },
    ])
  })

  test('keeps complete overlay capture strict for an invalid overlay capture', () => {
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 1 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            assertions: {
              overlayVisible: false,
              overlayFullyVisible: true,
              triggerExpanded: true,
              overlayRole: 'menu',
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.invalidOverlayCaptureCount).toBe(1)
    expect(summary.completeOverlayCapture).toBe(false)
  })

  test('emits one reviewItem presence delta when only one side has a review item', () => {
    const common = {
      overlayFullyVisible: true,
      overlayHeight: 100,
      overlayRole: 'menu',
      overlayVisible: true,
      overlayWidth: 160,
      triggerExpanded: true,
      triggerRect: { x: 100, y: 100, bottom: 124 },
      overlayRect: { x: 100, y: 128, bottom: 228 },
      reviewItem: null,
    }
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            scenarioId: 'review',
            implementation: 'portal-ui',
            viewport: 'desktop',
            assertions: common,
          },
          {
            scenarioId: 'review',
            implementation: 'path-mrds',
            viewport: 'desktop',
            assertions: {
              ...common,
              reviewItem: {
                backgroundColor: 'rgb(232, 238, 244)',
                color: 'rgb(51, 51, 51)',
                cursor: 'pointer',
                height: 48,
                state: 'hover',
                stateSatisfied: true,
                width: 100,
              },
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.overlayParityDeltas).toEqual([
      {
        scenarioId: 'review',
        viewport: 'desktop',
        facet: 'reviewItem.presence',
        reference: null,
        target: 'present',
      },
    ])
  })

  test('does not emit anchorOffsetX when paired triggers differ horizontally', () => {
    const common = {
      overlayFullyVisible: true,
      overlayHeight: 366,
      overlayRole: 'dialog',
      overlayVisible: true,
      overlayWidth: 326,
      reviewItem: null,
      triggerExpanded: true,
    }
    const summary = summarizeResponsiveCoverage(
      {
        viewports: [{ name: 'desktop' }],
        captures: [
          { assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 } },
        ],
        scenarioCaptures: [],
        overlayCaptures: [
          {
            scenarioId: 'collision',
            implementation: 'portal-ui',
            viewport: 'desktop',
            assertions: {
              ...common,
              triggerRect: { x: 100, y: 10, bottom: 60 },
              overlayRect: { x: 50, y: 64, bottom: 430 },
            },
          },
          {
            scenarioId: 'collision',
            implementation: 'path-mrds',
            viewport: 'desktop',
            assertions: {
              ...common,
              triggerRect: { x: 150, y: 10, bottom: 60 },
              overlayRect: { x: 20, y: 64, bottom: 430 },
            },
          },
        ],
        matrixScrollCaptures: [],
      },
      0,
    )

    expect(summary.overlayParityMismatchCount).toBe(0)
    expect(summary.overlayParityDeltas).toEqual([])
  })

  test('persists failing step details for an incomplete run', async () => {
    const runId = 'incomplete-evidence-failing-step'
    await withSelectArtifactDirectory(runId, async (plan) => {
      const candidate = incompleteSelectCandidate(plan, runId, {
        steps: [
          {
            id: 'storybook-interaction-a11y',
            exitCode: 1,
            error: 'boom-story-failure',
          },
          {
            id: 'responsive-scenario-capture',
            exitCode: 1,
            error: 'boom-responsive-failure',
          },
        ],
        checks: { storyInteractionAndA11y: false },
        counts: { scenarios: 0 },
      })
      const evidenceCompleteness = {
        reasons: ['Storybook interaction/a11y proof is absent.'],
      }

      await persistIncompleteEvidence(
        plan.artifactDirectory,
        candidate,
        evidenceCompleteness,
      )

      const persisted = readIncompleteEvidence(plan)

      expect(persisted.steps).toEqual(
        expect.arrayContaining([
          {
            id: 'storybook-interaction-a11y',
            exitCode: 1,
            error: 'boom-story-failure',
          },
        ]),
      )
    })
  })

  test('does not write a parity verdict for an incomplete run', async () => {
    const runId = 'incomplete-evidence-no-verdict'
    await withSelectArtifactDirectory(runId, async (plan) => {
      const candidate = incompleteSelectCandidate(plan, runId, {
        steps: [{ id: 'storybook-interaction-a11y', exitCode: 1, error: 'boom' }],
        checks: { storyInteractionAndA11y: false },
        counts: { scenarios: 0 },
      })
      const evidenceCompleteness = {
        reasons: ['Storybook interaction/a11y proof is absent.'],
      }

      await enforceEvidenceCompleteness(
        candidate,
        { complete: true, reasons: [] },
        plan.artifactDirectory,
      )
      expect(existsSync(plan.verdictPath)).toBe(false)

      await expect(
        enforceEvidenceCompleteness(
          candidate,
          { complete: false, ...evidenceCompleteness },
          plan.artifactDirectory,
        ),
      ).rejects.toMatchObject({
        exitCode: 3,
        message: `Evidence is incomplete; tracker state was not changed. ${evidenceCompleteness.reasons.join(' ')} Incomplete-evidence detail: ${resolve(plan.artifactDirectory, 'incomplete-evidence.json')}`,
      })

      expect(existsSync(plan.verdictPath)).toBe(false)
    })
  })

  test('persists completeness reasons exactly', async () => {
    const runId = 'incomplete-evidence-reasons'
    await withSelectArtifactDirectory(runId, async (plan) => {
      const candidate = incompleteSelectCandidate(plan, runId, {
        steps: [],
        checks: { currentRunArtifacts: false },
        counts: { scenarios: 0 },
      })
      const evidenceCompleteness = {
        reasons: [
          'Responsive capture step is absent.',
          'Whole-matrix coverage evidence is absent.',
        ],
      }

      await persistIncompleteEvidence(
        plan.artifactDirectory,
        candidate,
        evidenceCompleteness,
      )

      const persisted = readIncompleteEvidence(plan)
      expect(persisted.reasons).toEqual(evidenceCompleteness.reasons)
    })
  })

  test('reports observed evidence presence for an incomplete run', async () => {
    const runId = 'incomplete-evidence-presence'
    await withSelectArtifactDirectory(runId, async (plan) => {
      const screenshots = resolve(plan.artifactDirectory, 'screenshots')
      mkdirSync(screenshots, { recursive: true })
      writeFileSync(resolve(screenshots, 'shot-1.png'), '')

      const candidate = {
        component: 'Select',
        story_id: 'components-forms-atoms-select--path-docs',
        run_id: runId,
        steps: [],
        checks: {},
        counts: {},
        evidence: {
          computedStyle: plan.measurementEvidence,
          responsive: plan.responsiveReport,
          screenshots,
        },
      }
      const evidenceCompleteness = { reasons: ['Evidence files are incomplete.'] }

      await persistIncompleteEvidence(
        plan.artifactDirectory,
        candidate,
        evidenceCompleteness,
      )

      const persisted = readIncompleteEvidence(plan)
      expect(persisted.evidence.present).toEqual({
        computedStyle: false,
        responsive: false,
        screenshots: true,
      })

      const acceptedDifferenceCandidate = {
        ...candidate,
        evidence: { ...candidate.evidence, computedStyle: null },
      }
      await persistIncompleteEvidence(
        plan.artifactDirectory,
        acceptedDifferenceCandidate,
        evidenceCompleteness,
      )

      const acceptedDifferencePersisted = readIncompleteEvidence(plan)
      expect(acceptedDifferencePersisted.evidence.present.computedStyle).toBe(false)
    })
  })

  test('preserves the completeness error when evidence persistence fails', async () => {
    const runId = 'incomplete-evidence-write-failure'
    const plan = selectPlan(runId)

    mkdirSync(plan.artifactDirectory, { recursive: true })
    try {
      const candidate = incompleteSelectCandidate(plan, runId, {
        steps: [{ id: 'storybook-interaction-a11y', exitCode: 1, error: 'boom' }],
        checks: { storyInteractionAndA11y: false },
        counts: { scenarios: 0 },
      })
      const evidenceCompleteness = {
        reasons: ['Storybook interaction/a11y proof is absent.'],
      }
      chmodSync(plan.artifactDirectory, 0o500)

      let caught: unknown
      try {
        await enforceEvidenceCompleteness(
          candidate,
          { complete: false, ...evidenceCompleteness },
          plan.artifactDirectory,
        )
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(CommandError)
      if (!(caught instanceof CommandError)) throw new Error('expected CommandError')
      expect(caught.exitCode).toBe(3)
      expect(caught.message).toBe(
        `Evidence is incomplete; tracker state was not changed. ${evidenceCompleteness.reasons.join(' ')}`,
      )
      expect(
        existsSync(resolve(plan.artifactDirectory, 'incomplete-evidence.json')),
      ).toBe(false)
    } finally {
      chmodSync(plan.artifactDirectory, 0o700)
      rmSync(plan.artifactDirectory, { recursive: true, force: true })
    }
  })

  // Producer-to-consumer contract. The Tracker's `component parity-preflight`
  // emits a suggested command in next_safe_action and runtimeCommand; this
  // parser is its consumer. Asserting the producer's string shape on its own
  // cannot catch a flag this side rejects, which is exactly how the retired
  // --handoff and --storybook-url survived the agent-browser migration inside
  // the suggestion. These two cases feed the emitted argument set through the
  // real parser, browser-free: no --execute, so nothing allocates a browser,
  // a Storybook session, or a recorded verdict.
  test('rejects the retired flag set the preflight used to emit', async () => {
    const result = await runCli([
      '--component',
      'RadioGroup',
      '--story-id',
      'components-forms-atoms-radiogroup--path-docs',
      '--story-file',
      'src/ui/RadioGroup/RadioGroupPathVisualParity.stories.tsx',
      '--run-id',
      'preflight-contract-probe',
      '--handoff',
      '{"contract_id":"retired"}',
      '--storybook-url',
      'http://localhost:6169',
      '--json',
    ])

    expect(result.exitCode).toBe(2)
    expect(result.stderr).toContain('--browser-session')
  })
})

describe('derived height diagnostics', () => {
  test('keeps raw height mismatches as evidence without failing the contractual gate', async () => {
    const verdict = await buildRadioButtonVerdict(
      'derived-height-diagnostic',
      undefined,
      [
        {
          state: 'default::root',
          property: 'height',
          reference: '48px',
          target: '56px',
          match: false,
        },
      ],
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(true)
    expect(verdict.counts.computedStyleMismatchCount).toBe(1)
    expect(verdict.counts.computedStyleResidualMismatchCount).toBe(0)
  })

  test('keeps width and explicit min-height contractual while height stays diagnostic', async () => {
    const verdict = await buildRadioButtonVerdict(
      'derived-height-with-contractual-inputs',
      undefined,
      [
        {
          state: 'default::root',
          property: 'height',
          reference: '48px',
          target: '56px',
          match: false,
        },
        {
          state: 'default::root',
          property: 'width',
          reference: '320px',
          target: '328px',
          match: false,
        },
        {
          state: 'default::root',
          property: 'min-height',
          reference: '48px',
          target: '56px',
          match: false,
        },
      ],
    )

    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.counts.computedStyleMismatchCount).toBe(3)
    expect(verdict.counts.computedStyleResidualMismatchCount).toBe(2)
  })
})

describe('storybook proof cache wiring', () => {
  const scratchRoots: string[] = []

  afterAll(() => {
    for (const directory of scratchRoots) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  function scratchCacheDirectory(label: string): string {
    const root = mkdtempSync(join(tmpdir(), `run-scenario-parity-${label}-`))
    scratchRoots.push(root)
    return join(root, 'storybook-proof-cache')
  }

  // Independent oracle: hand-written inputs; never derived from the runner.
  function fixedInputs(
    overrides: Partial<StorybookProofCacheInputs> = {},
  ): StorybookProofCacheInputs {
    return {
      component: 'DatePickerField',
      storyId: 'components-forms-molecules-datepickerfield--path-docs',
      storyFile: 'src/ui/DatePickerField/DatePickerFieldPathVisualParity.stories.tsx',
      command: ['pnpm', 'exec', 'run-storybook-tests', '--json'],
      storybookSession: 'storybook-doctor-9',
      storybookUrl: discoveredStorybookUrl,
      storybookStartedAt: '2026-09-04T00:30:00.000Z',
      sourceClosureDigest: '1'.repeat(64),
      runtime: { node: 'v22.14.0', bun: '1.4.0' },
      env: { STORYBOOK_URL: discoveredStorybookUrl, STORYBOOK_TEST_CHUNK_SIZE: null },
      ...overrides,
    }
  }

  // Independent oracle: hand-written run-storybook-tests --json summary for the fixed story.
  const passingSummaryStdout = `${JSON.stringify({
    schema_version: '1',
    status: 'passed',
    story_files_count: 1,
    chunk_size: 8,
    chunks_count: 1,
    story_files: ['src/ui/DatePickerField/DatePickerFieldPathVisualParity.stories.tsx'],
    missing_story_files: [],
    chunks: [
      {
        index: 0,
        files: ['src/ui/DatePickerField/DatePickerFieldPathVisualParity.stories.tsx'],
        exit_code: 0,
        error: null,
      },
    ],
    exit_code: 0,
  })}\n`

  function countingRunStep(exitCode = 0) {
    const calls: Array<{
      id: string
      command: string[]
      env: Record<string, string | undefined> | undefined
    }> = []
    const runStep = async (
      id: string,
      command: string[],
      env?: Record<string, string | undefined>,
    ): Promise<StepResult> => {
      calls.push({ id, command, env })
      return {
        id,
        command,
        exitCode,
        stdout: `run ${calls.length}\n${passingSummaryStdout}`,
        stderr: '',
      }
    }
    return { calls, runStep }
  }

  function resolveProof(
    fake: ReturnType<typeof countingRunStep>,
    cacheDirectory: string,
    originRunId: string,
    overrides: Partial<Parameters<typeof resolveStorybookProofStep>[0]> = {},
  ) {
    return resolveStorybookProofStep({
      runStep: fake.runStep,
      command,
      env: childEnv,
      cacheDirectory,
      originRunId,
      proofCache: true,
      resolveInputs: async () => fixedInputs(),
      now: () => fixedNow,
      ...overrides,
    })
  }

  const command = ['pnpm', 'exec', 'run-storybook-tests', '--json']
  const discoveredStorybookUrl = 'http://127.0.0.1:6009'
  const childEnv = { STORYBOOK_URL: discoveredStorybookUrl }
  const fixedNow = Date.parse('2026-09-04T01:00:00.000Z')

  test('accepts --no-proof-cache in plan mode without changing the plan', async () => {
    const result = await runCli([
      '--component',
      'DatePickerField',
      '--story-id',
      'components-forms-molecules-datepickerfield--path-docs',
      '--run-id',
      'proof-cache-plan-flag',
      '--json',
      '--compact',
      '--no-proof-cache',
    ])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    const parsed = JSON.parse(result.stdout)
    expect(parsed).toMatchObject({ status: 'ready', mode: 'plan' })
    expect(parsed.plan.component).toBe('DatePickerField')
    expect(parsed.plan.runId).toBe('proof-cache-plan-flag')
    expect(JSON.stringify(parsed)).not.toContain('storybook_proof')
    expect(JSON.stringify(parsed)).not.toContain('proofCache')
  })

  test('documents --no-proof-cache in help', async () => {
    const result = await runCli(['--help'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('--no-proof-cache')
  })

  test('reruns the proof when the Doctor session restarted under the same name', async () => {
    const cacheDirectory = scratchCacheDirectory('restart')
    const fake = countingRunStep()

    await resolveProof(fake, cacheDirectory, 'run-restart-one', {
      resolveInputs: async () =>
        fixedInputs({ storybookStartedAt: '2026-09-04T00:30:00.000Z' }),
    })
    const second = await resolveProof(fake, cacheDirectory, 'run-restart-two', {
      resolveInputs: async () =>
        fixedInputs({ storybookStartedAt: '2026-09-04T00:45:00.000Z' }),
    })

    expect(fake.calls).toHaveLength(2)
    expect(second.proof).toMatchObject({ source: 'fresh', cache: 'written' })
  })

  test('runs once then replays an identical proof from the cache', async () => {
    const cacheDirectory = scratchCacheDirectory('replay')
    const fake = countingRunStep()

    const first = await resolveProof(fake, cacheDirectory, 'run-one')
    const second = await resolveProof(fake, cacheDirectory, 'run-two', {
      now: () => fixedNow + 60_000,
    })

    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]).toEqual({
      id: 'storybook-interaction-a11y',
      command,
      env: { STORYBOOK_URL: 'http://127.0.0.1:6009' },
    })
    expect(first.exitCode).toBe(0)
    expect(first.proof).toMatchObject({
      source: 'fresh',
      cache: 'written',
      reason: 'absent',
    })
    const entries = readdirSync(cacheDirectory)
    expect(entries).toHaveLength(1)
    const written = JSON.parse(readFileSync(join(cacheDirectory, entries[0]), 'utf8'))
    expect(written.inputs.env.STORYBOOK_URL).toBe('http://127.0.0.1:6009')
    expect(written.inputs.storybookStartedAt).toBe('2026-09-04T00:30:00.000Z')

    expect(second.id).toBe('storybook-interaction-a11y')
    expect(second.exitCode).toBe(0)
    expect(second.stdout).toBe(`run 1\n${passingSummaryStdout}`)
    expect(second.proof).toEqual({
      source: 'cache',
      cache_key: first.proof?.source === 'fresh' ? String(first.proof.cache_key) : '',
      origin_run_id: 'run-one',
      cached_at: '2026-09-04T01:00:00.000Z',
    })
  })

  test('always runs the proof when the cache is disabled', async () => {
    const cacheDirectory = scratchCacheDirectory('disabled')
    const fake = countingRunStep()

    const result = await resolveProof(fake, cacheDirectory, 'run-disabled', {
      proofCache: false,
    })

    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]?.env).toEqual({ STORYBOOK_URL: 'http://127.0.0.1:6009' })
    expect(result.proof).toEqual({
      source: 'fresh',
      cache: 'disabled',
      reason: '--no-proof-cache',
    })
    expect(existsSync(cacheDirectory)).toBe(false)
  })

  test('runs fresh and writes nothing when inputs cannot be resolved', async () => {
    const cacheDirectory = scratchCacheDirectory('inputs')
    const fake = countingRunStep()

    const result = await resolveProof(fake, cacheDirectory, 'run-inputs', {
      resolveInputs: async () => {
        throw new Error('git status exited 128')
      },
    })

    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]?.env).toEqual({ STORYBOOK_URL: 'http://127.0.0.1:6009' })
    expect(result.exitCode).toBe(0)
    expect(result.proof).toEqual({
      source: 'fresh',
      cache: 'skipped',
      reason: 'inputs-unavailable: git status exited 128',
    })
    expect(existsSync(cacheDirectory)).toBe(false)
  })

  test('never caches a failing proof', async () => {
    const cacheDirectory = scratchCacheDirectory('failing')
    const fake = countingRunStep(1)

    const result = await resolveProof(fake, cacheDirectory, 'run-failing')

    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]?.env).toEqual({ STORYBOOK_URL: 'http://127.0.0.1:6009' })
    expect(result.exitCode).toBe(1)
    expect(result.proof).toMatchObject({
      source: 'fresh',
      cache: 'skipped',
      reason: 'nonzero-exit',
    })
    expect(result.proof?.source === 'fresh' ? result.proof.cache_key : '').toMatch(
      /^[0-9a-f]{64}$/,
    )
    expect(existsSync(cacheDirectory)).toBe(false)
  })

  test('reruns the proof when the source closure digest changes', async () => {
    const cacheDirectory = scratchCacheDirectory('digest')
    const fake = countingRunStep()

    await resolveProof(fake, cacheDirectory, 'run-digest-one', {
      resolveInputs: async () => fixedInputs({ sourceClosureDigest: '1'.repeat(64) }),
    })
    const second = await resolveProof(fake, cacheDirectory, 'run-digest-two', {
      resolveInputs: async () => fixedInputs({ sourceClosureDigest: '2'.repeat(64) }),
    })

    expect(fake.calls).toHaveLength(2)
    expect(fake.calls[1]?.env).toEqual({ STORYBOOK_URL: 'http://127.0.0.1:6009' })
    expect(second.proof).toMatchObject({ source: 'fresh', cache: 'written' })
    expect(readdirSync(cacheDirectory)).toHaveLength(2)
  })

  type FullPlan = Parameters<typeof buildVerdict>[1]
  function isFullPlan(plan: unknown): plan is FullPlan {
    return typeof plan === 'object' && plan !== null && 'commands' in plan
  }

  // Builds a Select verdict with current-run evidence on disk; browser-free.
  async function buildSelectVerdict(runId: string, steps: StepResult[]) {
    const plan = projectScenarioParityPlan({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      runId,
      execute: false,
      json: true,
      compact: false,
    }).plan
    if (!isFullPlan(plan)) throw new Error('expected the full plan')

    mkdirSync(plan.artifactDirectory, { recursive: true })
    try {
      writeFileSync(
        plan.measurementEvidence,
        JSON.stringify({
          contract: 'path-component-parity.computed-style-diff',
          component: 'Select',
          summary: { scenarios: 3, mismatches: 0 },
          deltas: [],
        }),
      )
      writeFileSync(
        plan.responsiveReport,
        JSON.stringify({
          status: 'executed',
          runId,
          viewports: [{ name: 'desktop' }],
          scenarioCaptures: [{ scenarioId: 'default' }],
          captures: [{ viewport: 'desktop' }],
        }),
      )
      return await buildVerdict(
        {
          component: 'Select',
          storyId: 'components-forms-atoms-select--path-docs',
          runId,
          execute: false,
          json: true,
          compact: false,
        },
        plan,
        steps,
        false,
        undefined,
      )
    } finally {
      rmSync(plan.artifactDirectory, { recursive: true, force: true })
    }
  }

  const measurementAndResponsiveSteps: StepResult[] = [
    {
      id: 'computed-style-catalogue',
      command: [],
      exitCode: 0,
      stdout: '',
      stderr: '',
    },
    {
      id: 'responsive-scenario-capture',
      command: [],
      exitCode: 0,
      stdout: '',
      stderr: '',
    },
  ]

  test('carries replayed proof provenance through the verdict projections', async () => {
    const inputs = fixedInputs({
      component: 'Select',
      storyId: 'components-forms-atoms-select--path-docs',
      storyFile: 'src/ui/Select/SelectPathVisualParity.stories.tsx',
    })
    const cacheDirectory = scratchCacheDirectory('replayed-verdict')
    const key = 'd'.repeat(64)
    const now = Date.parse('2026-09-03T20:00:00.000Z')
    const written = await writeStorybookProofCache({
      cacheDirectory,
      key,
      inputs,
      now,
      originRunId: 'select-parity-proof-earlier',
      step: {
        id: 'storybook-interaction-a11y',
        command,
        exitCode: 0,
        stdout: passingSummaryStdout.replaceAll(
          'src/ui/DatePickerField/DatePickerFieldPathVisualParity.stories.tsx',
          inputs.storyFile,
        ),
        stderr: '',
      },
    })
    expect(written.written).toBe(true)
    const cached = await readStorybookProofCache({ cacheDirectory, key, inputs, now })
    expect(cached.hit).toBe(true)
    if (!cached.hit) throw new Error(`Expected cached proof: ${cached.reason}`)

    const verdict = await buildSelectVerdict('proof-cache-replayed-verdict', [
      replayStorybookProof(cached.entry),
      ...measurementAndResponsiveSteps,
    ])

    const expectedProof: StorybookProofProvenance = {
      source: 'cache',
      cache_key: 'd'.repeat(64),
      origin_run_id: 'select-parity-proof-earlier',
      cached_at: '2026-09-03T20:00:00.000Z',
    }
    expect(verdict.checks.storyInteractionAndA11y).toBe(true)
    expect(verdict.steps[0]).toEqual({
      id: 'storybook-interaction-a11y',
      exitCode: 0,
      proof: expectedProof,
    })
    expect(verdict.steps[1]).toEqual({ id: 'computed-style-catalogue', exitCode: 0 })
    expect(scenarioEvidenceCompleteness(verdict).reasons).not.toContain(
      'Storybook interaction/a11y proof is absent.',
    )
    expect(compactVerdict(verdict).storybook_proof).toEqual(expectedProof)
  })

  test('reports a null compact proof when no story step ran', async () => {
    const verdict = await buildSelectVerdict(
      'proof-cache-no-story-step',
      measurementAndResponsiveSteps,
    )

    expect(verdict.checks.storyInteractionAndA11y).toBe(false)
    expect(compactVerdict(verdict).storybook_proof).toBeNull()
  })
})

type TestDelta = {
  state: string
  property: string
  reference: string
  target: string
  match: boolean
}

type TestComputedStyleExemption = Extract<
  AcceptedDifference['exemptions'][number],
  { kind: 'computed-style' }
>

/** Projects the Select scenario plan used by the evidence fixtures in this suite. */
function selectPlan(runId: string) {
  return projectScenarioParityPlan({
    component: 'Select',
    storyId: 'components-forms-atoms-select--path-docs',
    runId,
    execute: false,
    json: true,
    compact: false,
  }).plan
}

type SelectPlan = ReturnType<typeof selectPlan>

/** Runs body against a fresh Select artifact directory, removing it afterwards. */
async function withSelectArtifactDirectory(
  runId: string,
  body: (plan: SelectPlan) => Promise<void>,
): Promise<void> {
  const plan = selectPlan(runId)

  mkdirSync(plan.artifactDirectory, { recursive: true })
  try {
    await body(plan)
  } finally {
    rmSync(plan.artifactDirectory, { recursive: true, force: true })
  }
}

/** Incomplete Select verdict candidate whose evidence paths sit in the plan directory. */
function incompleteSelectCandidate(
  plan: SelectPlan,
  runId: string,
  fields: {
    steps: Array<{ id: string; exitCode: number; error: string }>
    checks: Record<string, boolean>
    counts: Record<string, number>
  },
) {
  return {
    component: 'Select',
    story_id: 'components-forms-atoms-select--path-docs',
    run_id: runId,
    ...fields,
    evidence: {
      computedStyle: resolve(plan.artifactDirectory, 'computed-style.json'),
      responsive: resolve(plan.artifactDirectory, 'responsive-report.json'),
      screenshots: resolve(plan.artifactDirectory, 'screenshots'),
    },
  }
}

function readIncompleteEvidence(plan: SelectPlan) {
  return JSON.parse(
    readFileSync(resolve(plan.artifactDirectory, 'incomplete-evidence.json'), 'utf8'),
  )
}

/** Builds a Select verdict against seeded current-run evidence, then removes it. */
async function buildSelectGateVerdict(input: {
  runId: string
  measurementComponent: string
  responsiveRunIdentity: Record<string, string>
}) {
  const args = {
    component: 'Select',
    storyId: 'components-forms-atoms-select--path-docs',
    runId: input.runId,
    execute: false,
    json: true,
    compact: false,
  }
  const plan = selectPlan(input.runId)

  mkdirSync(plan.artifactDirectory, { recursive: true })
  try {
    writeFileSync(
      plan.measurementEvidence,
      JSON.stringify({
        contract: 'path-component-parity.computed-style-diff',
        component: input.measurementComponent,
        run_id: '99afc0b0-c222-4dd2-9f97-15dc1526104d',
      }),
    )
    writeFileSync(
      plan.responsiveReport,
      JSON.stringify({
        status: 'executed',
        ...input.responsiveRunIdentity,
        viewports: [{ name: 'desktop' }],
        scenarioCaptures: [{ scenarioId: 'default' }],
        captures: [{ viewport: 'desktop' }],
      }),
    )

    const steps = [
      {
        id: 'computed-style-catalogue',
        command: [],
        exitCode: 0,
        stdout: '',
        stderr: '',
      },
      {
        id: 'responsive-scenario-capture',
        command: [],
        exitCode: 0,
        stdout: '',
        stderr: '',
      },
    ]
    return await buildVerdict({ ...args }, plan, steps, false, undefined)
  } finally {
    rmSync(plan.artifactDirectory, { recursive: true, force: true })
  }
}

function acceptedDifferenceFixture(
  overrides: Partial<TestComputedStyleExemption> = {},
): AcceptedDifference {
  return {
    contract: 'path-component-parity.accepted-difference',
    schema_version: '2',
    component: 'RadioButton',
    scope: 'The RadioButton Path Docs story has one governed computed-style difference.',
    owner: 'Nathan Vale',
    reason: 'The Path treatment has a constant width offset.',
    release_boundary: 'The governed Path 8.2.2 lane.',
    follow_up: 'Reopen when the supported Path spacing seam changes.',
    exemptions: [
      {
        id: 'formcontrollabel-constant-width-offset',
        kind: 'computed-style',
        layer: 'radio-button',
        property: 'width',
        scenarios: '*',
        constantOffsetPx: 19.5625,
        expectedDeltaCount: 11,
        ...overrides,
      },
    ],
    skipped_evidence: ['formcontrollabel-constant-width-offset'],
  }
}

function expectOneResidualMismatch(
  verdict: Awaited<ReturnType<typeof buildRadioButtonVerdict>>,
) {
  expect(verdict.checks.computedStyleMeasurement).toBe(false)
  expect(verdict.counts.computedStyleResidualMismatchCount).toBe(1)
}

function radioButtonMinHeightResidual(state: string): TestDelta {
  return {
    state,
    property: 'min-height',
    reference: '24px',
    target: '25px',
    match: false,
  }
}

function radioButtonWidthDeltas(): TestDelta[] {
  return Array.from({ length: 11 }, (_, index) => ({
    state: `scenario-${index + 1}::radio-button`,
    property: 'width',
    reference: '100px',
    target: '119.5625px',
    match: false,
  }))
}

function measurementEvidence(
  deltas: TestDelta[],
  summaryOverride: Record<string, number> = {},
) {
  const mismatchCount = deltas.filter((delta) => delta.match === false).length
  return {
    contract: 'path-component-parity.computed-style-diff',
    schema_version: '3',
    mode: 'scenario-catalogue',
    component: 'RadioButton',
    summary: {
      scenarios: 11,
      total: deltas.length,
      matches: deltas.length - mismatchCount,
      mismatches: mismatchCount,
      ...summaryOverride,
    },
    deltas,
  }
}

/** Projects the executing RadioButton plan shared by the verdict builders below. */
function radioButtonExecutionPlan(runId: string) {
  return projectScenarioParityPlan({
    component: 'RadioButton',
    storyId: 'components-forms-atoms-radiobutton--path-docs',
    runId,
    execute: true,
    json: true,
    compact: false,
  }).plan
}

async function buildRadioButtonVerdict(
  runId: string,
  acceptedDifference: AcceptedDifference | undefined,
  deltas: TestDelta[],
  measurementExitCode = 3,
  summaryOverride: Record<string, number> = {},
) {
  const plan = radioButtonExecutionPlan(runId)

  mkdirSync(plan.artifactDirectory, { recursive: true })
  try {
    writeFileSync(
      plan.measurementEvidence,
      JSON.stringify(measurementEvidence(deltas, summaryOverride)),
    )
    writeFileSync(
      plan.responsiveReport,
      JSON.stringify({
        status: 'executed',
        runId,
        viewports: [{ name: 'desktop' }],
        scenarioCaptures: [{ scenarioId: 'responsive-only' }],
        captures: [{ viewport: 'desktop' }],
      }),
    )

    return await buildVerdict(
      {
        component: 'RadioButton',
        storyId: 'components-forms-atoms-radiobutton--path-docs',
        runId,
        execute: true,
        json: true,
        compact: false,
      },
      plan,
      [
        {
          id: 'storybook-interaction-a11y',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
        {
          id: 'computed-style-catalogue',
          command: [],
          exitCode: measurementExitCode,
          stdout: '',
          stderr: '',
        },
        {
          id: 'responsive-scenario-capture',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
      ],
      false,
      acceptedDifference,
    )
  } finally {
    rmSync(plan.artifactDirectory, { recursive: true, force: true })
  }
}

/** Counts for a complete single-scenario sweep with no overlay captures. */
function singleScenarioCounts(counts: ReturnType<typeof failedVerdictFixture>['counts']) {
  return {
    ...counts,
    scenarios: 1,
    scenarioCaptures: 6,
    expectedScenarioCaptures: 6,
    overlayCaptures: 0,
    expectedOverlayCaptures: 0,
    expandedMatrixCaptures: 1,
    matrixScrollCaptures: 0,
  }
}

function failedVerdictFixture(): Awaited<ReturnType<typeof buildVerdict>> {
  return {
    contract: 'path-component-parity.scenario-verdict',
    schema_version: '1',
    status: 'failed',
    component: 'Select',
    story_id: 'components-forms-atoms-select--path-docs',
    run_id: 'select-parity-proof',
    summary: '1 parity gate(s) failed',
    checks: {
      storyInteractionAndA11y: false,
      computedStyleMeasurement: true,
      responsiveCapture: true,
      completeScenarioCapture: true,
      completeOverlayCapture: true,
      overlayParity: true,
      completeMatrixScrollCoverage: true,
      noHorizontalOverflow: true,
      allScenarioTargetsVisible: true,
      currentRunArtifacts: true,
      ownerCheckpointRecorded: false,
    },
    recorded: false,
    counts: {
      scenarios: 12,
      computedStyleMismatches: 0,
      computedStyleMismatchCount: 0,
      computedStyleResidualMismatchCount: 0,
      scenarioCaptures: 72,
      expectedScenarioCaptures: 72,
      overlayCaptures: 0,
      expectedOverlayCaptures: 0,
      invalidOverlayCaptures: 0,
      overlayParityMismatches: 0,
      overlayParityDeltas: 0,
      overlayParityResidualDeltas: 0,
      expandedMatrixCaptures: 1,
      invalidExpandedMatrixCaptures: 0,
      matrixScrollCaptures: 0,
      incompleteMatrixScrolls: 0,
      horizontalOverflow: 0,
      invisibleTargets: 0,
    },
    evidence: {
      computedStyle: '/repo/artifacts/select-parity-proof/computed-style.json',
      responsive: '/repo/artifacts/select-parity-proof/responsive-report.json',
      screenshots: '/repo/artifacts/select-parity-proof/screenshots',
    },
    owner_handback: null,
    accepted_difference: null,
    steps: [
      { id: 'storybook-interaction-a11y', exitCode: 1, error: 'boom' },
      { id: 'responsive-scenario-capture', exitCode: 0 },
    ],
    next_safe_action:
      'Inspect failed checks and their evidence, repair the owned seam, then rerun the same command.',
  }
}

async function runCli(args: string[]) {
  const child = Bun.spawn(['bun', script, ...args], {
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

describe('runStep child environment', () => {
  test('a real child receives the forced STORYBOOK_URL over the ambient value', async () => {
    const ambient = process.env.STORYBOOK_URL
    process.env.STORYBOOK_URL = 'http://ambient.invalid:6006'
    try {
      const step = await resolveStorybookProofStep({
        runStep,
        command: ['bun', '-e', 'process.stdout.write(String(process.env.STORYBOOK_URL))'],
        cacheDirectory: join(tmpdir(), 'unused-proof-cache'),
        originRunId: 'child-env-proof',
        proofCache: false,
        env: { STORYBOOK_URL: 'http://127.0.0.1:6169' },
        resolveInputs: () => Promise.reject(new Error('unused')),
      })

      expect(step.exitCode).toBe(0)
      expect(step.stdout).toBe('http://127.0.0.1:6169')
      expect(step.proof).toEqual({
        source: 'fresh',
        cache: 'disabled',
        reason: '--no-proof-cache',
      })
    } finally {
      if (ambient === undefined) delete process.env.STORYBOOK_URL
      else process.env.STORYBOOK_URL = ambient
    }
  })

  test('a real child keeps the ambient environment when no override is passed', async () => {
    const ambient = process.env.STORYBOOK_URL
    process.env.STORYBOOK_URL = 'http://ambient.invalid:6006'
    try {
      const step = await runStep('probe', [
        'bun',
        '-e',
        'process.stdout.write(String(process.env.STORYBOOK_URL))',
      ])
      expect(step.stdout).toBe('http://ambient.invalid:6006')
    } finally {
      if (ambient === undefined) delete process.env.STORYBOOK_URL
      else process.env.STORYBOOK_URL = ambient
    }
  })
})

type TestOverlayExemption = Extract<
  AcceptedDifference['exemptions'][number],
  { kind: 'overlay' }
>

function overlayAcceptedDifferenceFixture(
  overrides: {
    facet?: TestOverlayExemption['facet']
    scenarios?: TestOverlayExemption['scenarios']
    constantOffsetPx?: number
    expectedDeltaCount?: number
  } = {},
): AcceptedDifference {
  const exemption: TestOverlayExemption = {
    id: 'overlay-width-difference',
    kind: 'overlay',
    facet: overrides.facet ?? 'overlayWidth',
    scenarios: overrides.scenarios ?? '*',
    constantOffsetPx: overrides.constantOffsetPx,
    expectedDeltaCount: overrides.expectedDeltaCount ?? 1,
  }
  return {
    contract: 'path-component-parity.accepted-difference',
    schema_version: '2',
    component: 'RadioButton',
    scope: 'The RadioButton overlay has one governed geometry difference.',
    owner: 'Nathan Vale',
    reason: 'The Path overlay has a constant width difference.',
    release_boundary: 'The governed Path 8.2.2 lane.',
    follow_up: 'Reopen when the supported Path overlay seam changes.',
    exemptions: [exemption],
    skipped_evidence: [exemption.id],
  }
}

function overlayCapturesFixture(
  portalWidth = 160,
  pathWidth = 184,
): Array<Record<string, unknown>> {
  const common = {
    overlayVisible: true,
    overlayFullyVisible: true,
    triggerExpanded: true,
    overlayRole: 'menu',
    overlayHeight: 118,
    triggerRect: { x: 100, y: 100, bottom: 124 },
    overlayRect: { x: 100, y: 128, bottom: 246 },
    reviewItem: null,
  }
  return [
    {
      scenarioId: 'popup',
      implementation: 'portal-ui',
      viewport: 'desktop',
      assertions: { ...common, overlayWidth: portalWidth },
    },
    {
      scenarioId: 'popup',
      implementation: 'path-mrds',
      viewport: 'desktop',
      assertions: { ...common, overlayWidth: pathWidth },
    },
  ]
}

async function buildOverlayVerdict(
  runId: string,
  acceptedDifference: AcceptedDifference | undefined,
  overlayCaptures: Array<Record<string, unknown>>,
  computedStyleDeltas: TestDelta[] = [],
) {
  const plan = radioButtonExecutionPlan(runId)

  mkdirSync(plan.artifactDirectory, { recursive: true })
  try {
    writeFileSync(
      plan.measurementEvidence,
      JSON.stringify(measurementEvidence(computedStyleDeltas, { scenarios: 1 })),
    )
    writeFileSync(
      plan.responsiveReport,
      JSON.stringify({
        status: 'executed',
        runId,
        viewports: [{ name: 'desktop' }],
        scenarioCaptures: [
          { scenarioId: 'popup', assertions: { targetVisible: true } },
          { scenarioId: 'popup', assertions: { targetVisible: true } },
        ],
        captures: [
          {
            viewport: 'desktop',
            assertions: { horizontalOverflow: false, overlayCatalogueCount: 2 },
          },
        ],
        overlayCaptures,
        expandedMatrixCaptures: [
          {
            mode: 'expanded',
            screenshot: '/tmp/radio-button-overlay-expanded.png',
            allRegionsFit: true,
            regions: [{ clientWidth: 100, scrollWidth: 100 }],
          },
        ],
        matrixScrollCaptures: [],
      }),
    )

    return await buildVerdict(
      {
        component: 'RadioButton',
        storyId: 'components-forms-atoms-radiobutton--path-docs',
        runId,
        execute: true,
        json: true,
        compact: false,
      },
      plan,
      [
        {
          id: 'storybook-interaction-a11y',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
        {
          id: 'computed-style-catalogue',
          command: [],
          exitCode: computedStyleDeltas.some((delta) => delta.match === false) ? 3 : 0,
          stdout: '',
          stderr: '',
        },
        {
          id: 'responsive-scenario-capture',
          command: [],
          exitCode: 0,
          stdout: '',
          stderr: '',
        },
      ],
      false,
      acceptedDifference,
    )
  } finally {
    rmSync(plan.artifactDirectory, { recursive: true, force: true })
  }
}

function isVerdictContractPlan(
  value: unknown,
): value is Parameters<typeof buildVerdict>[1] {
  return typeof value === 'object' && value !== null && 'commands' in value
}

async function buildVerdictContractFixture(
  options: {
    measurement?: unknown
    responsive?: Record<string, unknown>
    steps?: StepResult[]
    requireOwnerHandback?: boolean
    acceptedDifference?: AcceptedDifference
  } = {},
) {
  const runId = 'verdict-builder-contract'
  const plan = radioButtonExecutionPlan(runId)
  if (!isVerdictContractPlan(plan)) throw new Error('expected an executable verdict plan')
  const measurement = options.measurement ?? measurementEvidence([], { scenarios: 1 })
  const responsive = options.responsive ?? {
    status: 'executed',
    runId,
    viewports: [{ name: 'desktop' }],
    scenarioCaptures: [
      { assertions: { targetVisible: true } },
      { assertions: { targetVisible: true } },
    ],
    captures: [{ assertions: { horizontalOverflow: false } }],
    expandedMatrixCaptures: [
      {
        mode: 'expanded',
        screenshot: 'matrix.png',
        allRegionsFit: true,
        regions: [],
        noRegions: true,
      },
    ],
  }
  const steps = options.steps ?? [
    {
      id: 'storybook-interaction-a11y',
      command: [],
      exitCode: 0,
      stdout: '',
      stderr: '',
    },
    { id: 'computed-style-catalogue', command: [], exitCode: 0, stdout: '', stderr: '' },
    {
      id: 'responsive-scenario-capture',
      command: [],
      exitCode: 0,
      stdout: '',
      stderr: '',
    },
  ]
  mkdirSync(plan.artifactDirectory, { recursive: true })
  try {
    writeFileSync(plan.measurementEvidence, JSON.stringify(measurement))
    writeFileSync(plan.responsiveReport, JSON.stringify(responsive))
    return await buildVerdict(
      {
        component: 'RadioButton',
        storyId: 'components-forms-atoms-radiobutton--path-docs',
        runId,
        execute: true,
        json: true,
        compact: false,
      },
      plan,
      steps,
      options.requireOwnerHandback ?? false,
      options.acceptedDifference,
    )
  } finally {
    rmSync(plan.artifactDirectory, { recursive: true, force: true })
  }
}

describe('verdict builder contract', () => {
  test('emits the complete passing evidence-only envelope', async () => {
    const verdict = await buildVerdictContractFixture()
    const plan = radioButtonExecutionPlan('verdict-builder-contract')
    // Independent oracle: the consumer contract, including legacy count aliases.
    expect(verdict).toEqual({
      contract: 'path-component-parity.scenario-verdict',
      schema_version: '1',
      status: 'passed',
      component: 'RadioButton',
      story_id: 'components-forms-atoms-radiobutton--path-docs',
      run_id: 'verdict-builder-contract',
      summary:
        '1 scenarios passed interaction, accessibility, style, and responsive screenshot gates',
      checks: {
        storyInteractionAndA11y: true,
        computedStyleMeasurement: true,
        responsiveCapture: true,
        completeScenarioCapture: true,
        completeOverlayCapture: true,
        overlayParity: true,
        completeMatrixScrollCoverage: true,
        noHorizontalOverflow: true,
        allScenarioTargetsVisible: true,
        currentRunArtifacts: true,
        ownerCheckpointRecorded: false,
      },
      recorded: false,
      counts: {
        scenarios: 1,
        computedStyleMismatches: 0,
        computedStyleMismatchCount: 0,
        computedStyleResidualMismatchCount: 0,
        scenarioCaptures: 2,
        expectedScenarioCaptures: 2,
        overlayCaptures: 0,
        expectedOverlayCaptures: 0,
        invalidOverlayCaptures: 0,
        overlayParityMismatches: 0,
        overlayParityDeltas: 0,
        overlayParityResidualDeltas: 0,
        expandedMatrixCaptures: 1,
        invalidExpandedMatrixCaptures: 0,
        matrixScrollCaptures: 0,
        incompleteMatrixScrolls: 0,
        horizontalOverflow: 0,
        invisibleTargets: 0,
      },
      evidence: {
        computedStyle: plan.measurementEvidence,
        responsive: plan.responsiveReport,
        screenshots: resolve(plan.artifactDirectory, 'screenshots'),
      },
      owner_handback: null,
      accepted_difference: null,
      steps: [
        { id: 'storybook-interaction-a11y', exitCode: 0 },
        { id: 'computed-style-catalogue', exitCode: 0 },
        { id: 'responsive-scenario-capture', exitCode: 0 },
      ],
      next_safe_action: "Stop and ask Nathan whether he's happy with the visual parity.",
    })
  })

  test('preserves computed-style then overlay diagnostic order and gate counts', async () => {
    const acceptedDifference = acceptedDifferenceFixture({ expectedDeltaCount: 2 })
    acceptedDifference.exemptions.push({
      id: 'missing-overlay',
      kind: 'overlay',
      facet: 'overlayWidth',
      scenarios: '*',
      expectedDeltaCount: 1,
    })
    const verdict = await buildVerdictContractFixture({
      acceptedDifference,
      measurement: measurementEvidence(
        [radioButtonMinHeightResidual('default::radio-button')],
        {
          scenarios: 1,
          mismatches: 2,
        },
      ),
    })
    expect(verdict.status).toBe('failed')
    expect(verdict.summary).toBe(
      'EVIDENCE DRIFT: summary reports 2 mismatches but the deltas array carries 1. ' +
        'STALE EXEMPTION: formcontrollabel-constant-width-offset matched zero computed-style deltas. ' +
        'COUNT DRIFT: formcontrollabel-constant-width-offset matched 0 deltas; expected 2. ' +
        'RESIDUAL: 1 computed-style mismatches remain outside declared exemptions. ' +
        'STALE EXEMPTION: missing-overlay matched zero overlay parity deltas. ' +
        'COUNT DRIFT: missing-overlay matched 0 overlay parity deltas; expected 1. ' +
        '2 parity gate(s) failed',
    )
    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.checks.overlayParity).toBe(false)
  })

  test.each([
    ['passed', true, 'awaiting_visual_approval'],
    ['accepted-difference', false, 'failed'],
  ])(
    'requires the exact owner candidate %s',
    async (candidateVerdict, recorded, status) => {
      const ownerResult = {
        ok: true,
        action: 'component-parity-record',
        next_safe_action: 'Review this run.',
        data: { record: { verdict: 'awaiting_visual_approval', candidateVerdict } },
      }
      const passing = await buildVerdictContractFixture()
      const steps = passing.steps.map((step) => ({
        ...step,
        command: [],
        stdout: '',
        stderr: '',
      }))
      steps.push({
        id: 'component-tracker-verdict-record',
        command: [],
        exitCode: 0,
        stdout: JSON.stringify(ownerResult),
        stderr: '',
      })
      const verdict = await buildVerdictContractFixture({
        steps,
        requireOwnerHandback: true,
      })
      expect(verdict.status).toBe(status)
      expect(verdict.checks.ownerCheckpointRecorded).toBe(recorded)
      expect(verdict.owner_handback).toEqual({ verdict_record: ownerResult })
      expect(verdict.recorded).toBe(true)
    },
  )

  test('does not read available artifacts without their producing steps', async () => {
    const verdict = await buildVerdictContractFixture({ steps: [] })
    expect(verdict.status).toBe('failed')
    expect(verdict.summary).toBe('6 parity gate(s) failed')
    expect(verdict.counts.scenarios).toBe(0)
    expect(verdict.checks.currentRunArtifacts).toBe(false)
    expect(verdict.checks.computedStyleMeasurement).toBe(false)
    expect(verdict.checks.responsiveCapture).toBe(false)
  })

  test('preserves step order, stderr preference, tail truncation and proof custody', async () => {
    const proof: StorybookProofProvenance = {
      source: 'fresh',
      cache: 'disabled',
      reason: '--no-proof-cache',
    }
    const verdict = await buildVerdictContractFixture({
      steps: [
        {
          id: 'first',
          command: [],
          exitCode: 7,
          stdout: 'fallback',
          stderr: ` prefix${'e'.repeat(2000)} `,
          proof,
        },
        { id: 'second', command: [], exitCode: 3, stdout: ' output error ', stderr: ' ' },
        { id: 'third', command: [], exitCode: 0, stdout: '', stderr: 'ignored', proof },
        { id: 'fourth', command: [], exitCode: 1, stdout: ' ', stderr: '' },
      ],
    })
    expect(verdict.steps).toEqual([
      { id: 'first', exitCode: 7, error: 'e'.repeat(2000), proof },
      { id: 'second', exitCode: 3, error: 'output error' },
      { id: 'third', exitCode: 0, proof },
      { id: 'fourth', exitCode: 1 },
    ])
  })
})

describe('overlay parity accepted differences', () => {
  test('keeps a complete geometry mismatch as a failed verdict without an exemption', async () => {
    const verdict = await buildOverlayVerdict(
      'overlay-parity-governing-invariant',
      undefined,
      overlayCapturesFixture(),
    )

    expect(verdict.checks.completeOverlayCapture).toBe(true)
    expect(verdict.checks.overlayParity).toBe(false)
    expect(verdict.counts.overlayParityMismatches).toBe(1)
    expect(verdict.counts.overlayParityResidualDeltas).toBe(1)
    expect(verdict.status).toBe('failed')
  })

  test('accepts a valid overlay width exemption for the matched geometry delta', async () => {
    const verdict = await buildOverlayVerdict(
      'overlay-parity-accepted-width',
      overlayAcceptedDifferenceFixture({
        facet: 'overlayWidth',
        scenarios: ['popup'],
        expectedDeltaCount: 1,
      }),
      overlayCapturesFixture(),
    )

    expect(verdict.checks.overlayParity).toBe(true)
    expect(verdict.counts.overlayParityResidualDeltas).toBe(0)
  })

  test('fails a stale overlay exemption', async () => {
    const verdict = await buildOverlayVerdict(
      'overlay-parity-stale-exemption',
      overlayAcceptedDifferenceFixture({ facet: 'overlayHeight' }),
      overlayCapturesFixture(),
    )

    expect(verdict.summary).toContain('STALE EXEMPTION:')
    expect(verdict.checks.overlayParity).toBe(false)
  })

  test('fails an overlay exemption when its expected delta count drifts', async () => {
    const verdict = await buildOverlayVerdict(
      'overlay-parity-count-drift',
      overlayAcceptedDifferenceFixture({ expectedDeltaCount: 2 }),
      overlayCapturesFixture(),
    )

    expect(verdict.summary).toContain('COUNT DRIFT:')
    expect(verdict.checks.overlayParity).toBe(false)
  })

  test('fails an overlay exemption when its numeric offset drifts', async () => {
    const verdict = await buildOverlayVerdict(
      'overlay-parity-offset-drift',
      overlayAcceptedDifferenceFixture({ constantOffsetPx: 99 }),
      overlayCapturesFixture(),
    )

    expect(verdict.summary).toContain('OFFSET DRIFT:')
    expect(verdict.checks.overlayParity).toBe(false)
  })

  test('rejects constant offsets on categorical overlay facets', () => {
    const result = validateAcceptedDifference(
      overlayAcceptedDifferenceFixture({ facet: 'anchorSide', constantOffsetPx: 99 }),
    )

    expect(result).toMatchObject({
      ok: false,
      field: 'exemptions[0].constantOffsetPx',
      message: 'Overlay exemption constantOffsetPx is only valid for numeric facets.',
    })
  })

  test('rejects unknown overlay facets', () => {
    const difference = overlayAcceptedDifferenceFixture()
    const result = validateAcceptedDifference({
      ...difference,
      exemptions: [{ ...difference.exemptions[0], facet: 'notARealFacet' }],
    })

    expect(result).toMatchObject({
      ok: false,
      field: 'exemptions[0].facet',
      message: expect.stringContaining('Overlay exemption facet must be one of:'),
    })
  })

  test('keeps computed-style residual counts independent of overlay exemptions', async () => {
    const computedStyleDeltas: TestDelta[] = [
      radioButtonMinHeightResidual('computed-residual::radio-button'),
    ]
    const withoutExemption = await buildOverlayVerdict(
      'overlay-parity-computed-style-baseline',
      undefined,
      overlayCapturesFixture(),
      computedStyleDeltas,
    )
    const withOverlayExemption = await buildOverlayVerdict(
      'overlay-parity-computed-style-decoupled',
      overlayAcceptedDifferenceFixture(),
      overlayCapturesFixture(),
      computedStyleDeltas,
    )

    expect(withOverlayExemption.counts.computedStyleResidualMismatchCount).toBe(
      withoutExemption.counts.computedStyleResidualMismatchCount,
    )
    expect(withOverlayExemption.counts.computedStyleResidualMismatchCount).toBe(1)
    expect(withOverlayExemption.counts.overlayParityResidualDeltas).toBe(0)
    expect(withOverlayExemption.checks.overlayParity).toBe(true)
    expect(withOverlayExemption.checks.computedStyleMeasurement).toBe(false)
  })
})

describe('overlay delta collection contract', () => {
  const capture = (
    scenarioId: unknown,
    viewport: unknown,
    implementation: unknown,
    assertions: unknown,
  ) => ({ scenarioId, viewport, implementation, assertions })

  test('orders geometry before every review facet and preserves reference direction', () => {
    const summary = summarizeResponsiveCoverage(
      {
        overlayCaptures: [
          capture('ordered', 'desktop', 'portal-ui', {
            overlayWidth: 100,
            overlayHeight: 50,
            triggerRect: { x: 0, y: 10, bottom: 20 },
            overlayRect: { x: 1, y: 25, bottom: 40 },
            reviewItem: {
              state: 'hover',
              backgroundColor: 'white',
              color: 'black',
              cursor: 'pointer',
              width: 40,
              height: 20,
            },
          }),
          capture('ordered', 'desktop', 'path-mrds', {
            overlayWidth: 120,
            overlayHeight: 55,
            triggerRect: { x: 0.5, y: 10, bottom: 20 },
            overlayRect: { x: 4, y: -10, bottom: 7 },
            reviewItem: {
              state: 'pressed',
              backgroundColor: 'blue',
              color: 'red',
              cursor: 'default',
              width: 44,
              height: 22,
            },
          }),
        ],
      },
      0,
    )
    expect(summary.overlayParityMismatchCount).toBe(1)
    expect(
      new Set(
        summary.overlayParityDeltas.map((row) => `${row.viewport}:${row.scenarioId}`),
      ),
    ).toEqual(new Set(['desktop:ordered']))
    expect(
      summary.overlayParityDeltas.map(({ facet, reference, target }) => [
        facet,
        reference,
        target,
      ]),
    ).toEqual([
      ['overlayWidth', 100, 120],
      ['overlayHeight', 50, 55],
      ['anchorSide', 'below', 'above'],
      ['anchorGap', 5, 3],
      ['anchorOffsetX', 1, 3.5],
      ['reviewItem.state', 'hover', 'pressed'],
      ['reviewItem.backgroundColor', 'white', 'blue'],
      ['reviewItem.color', 'black', 'red'],
      ['reviewItem.cursor', 'pointer', 'default'],
      ['reviewItem.width', 40, 44],
      ['reviewItem.height', 20, 22],
    ])
  })

  test('keeps first group order and identity but uses the last capture per implementation', () => {
    const summary = summarizeResponsiveCoverage(
      {
        overlayCaptures: [
          capture('second', 'desktop', 'unsupported', { overlayWidth: 99 }),
          capture('first', 'desktop', 'portal-ui', { overlayWidth: 10 }),
          capture('second', 'desktop', 'portal-ui', { overlayWidth: 3 }),
          capture('second', 'desktop', 'path-mrds', { overlayWidth: 7 }),
          capture('first', 'desktop', 'portal-ui', { overlayWidth: 20 }),
          capture('first', 'desktop', 'path-mrds', { overlayWidth: 22 }),
          capture('unpaired', 'desktop', 'portal-ui', { overlayWidth: 42 }),
          capture('b:c', 'a', 'portal-ui', { overlayWidth: 30 }),
          capture('c', 'a:b', 'path-mrds', { overlayWidth: 32 }),
          capture(42, 7, 'portal-ui', { overlayWidth: 40 }),
          capture('42', '7', 'path-mrds', { overlayWidth: 42 }),
        ],
      },
      0,
    )
    expect(summary.overlayParityMismatchCount).toBe(4)
    expect(summary.overlayParityDeltas).toEqual([
      {
        scenarioId: 'second',
        viewport: 'desktop',
        facet: 'overlayWidth',
        reference: 3,
        target: 7,
      },
      {
        scenarioId: 'first',
        viewport: 'desktop',
        facet: 'overlayWidth',
        reference: 20,
        target: 22,
      },
      {
        scenarioId: 'b:c',
        viewport: 'a',
        facet: 'overlayWidth',
        reference: 30,
        target: 32,
      },
      {
        scenarioId: '42',
        viewport: '7',
        facet: 'overlayWidth',
        reference: 40,
        target: 42,
      },
    ])
  })

  test('normalizes malformed geometry for comparison but retains supported raw delta values', () => {
    const summary = summarizeResponsiveCoverage(
      {
        overlayCaptures: [
          null,
          [],
          capture(null, undefined, 'portal-ui', {
            overlayWidth: '12',
            overlayHeight: Number.NaN,
            reviewItem: { state: false, color: {}, width: Number.POSITIVE_INFINITY },
          }),
          capture(undefined, null, 'path-mrds', {
            overlayWidth: 2,
            overlayHeight: 3,
            reviewItem: { state: true, color: [], width: 4 },
          }),
          capture('malformed', 'desktop', 'portal-ui', { overlayWidth: 99 }),
          capture('malformed', 'desktop', 'portal-ui', []),
          capture('malformed', 'desktop', 'path-mrds', null),
          capture('ignored', 'desktop', 'unsupported', { overlayWidth: 99 }),
        ],
      },
      0,
    )
    expect(summary.overlayParityMismatchCount).toBe(1)
    expect(summary.overlayParityDeltas).toEqual([
      { scenarioId: '', viewport: '', facet: 'overlayWidth', reference: '12', target: 2 },
      {
        scenarioId: '',
        viewport: '',
        facet: 'overlayHeight',
        reference: Number.NaN,
        target: 3,
      },
      {
        scenarioId: '',
        viewport: '',
        facet: 'reviewItem.state',
        reference: null,
        target: null,
      },
      {
        scenarioId: '',
        viewport: '',
        facet: 'reviewItem.color',
        reference: null,
        target: null,
      },
      {
        scenarioId: '',
        viewport: '',
        facet: 'reviewItem.width',
        reference: Number.POSITIVE_INFINITY,
        target: 4,
      },
    ])
  })

  test('uses inclusive half-pixel tolerance for dimensions and shared trigger positions', () => {
    const portal = {
      overlayWidth: 10,
      overlayHeight: 20,
      triggerRect: { x: 0 },
      overlayRect: { x: 0 },
      reviewItem: { width: 30, height: 40 },
    }
    const path = {
      overlayWidth: 10.5,
      overlayHeight: 20.5,
      triggerRect: { x: 0.5 },
      overlayRect: { x: 1 },
      reviewItem: { width: 30.5, height: 40.5 },
    }
    const summary = summarizeResponsiveCoverage(
      {
        overlayCaptures: [
          capture('edge', 'desktop', 'portal-ui', portal),
          capture('edge', 'desktop', 'path-mrds', path),
          capture('over', 'desktop', 'portal-ui', portal),
          capture('over', 'desktop', 'path-mrds', {
            ...path,
            overlayWidth: 10.501,
            overlayRect: { x: 1.001 },
            reviewItem: { width: 30.501, height: 40.5 },
          }),
          capture('separate', 'desktop', 'portal-ui', portal),
          capture('separate', 'desktop', 'path-mrds', {
            ...path,
            triggerRect: { x: 0.501 },
            overlayRect: { x: 100 },
          }),
        ],
      },
      0,
    )
    expect(summary.overlayParityMismatchCount).toBe(1)
    expect(summary.overlayParityDeltas).toEqual([
      {
        scenarioId: 'over',
        viewport: 'desktop',
        facet: 'overlayWidth',
        reference: 10,
        target: 10.501,
      },
      {
        scenarioId: 'over',
        viewport: 'desktop',
        facet: 'anchorOffsetX',
        reference: 0,
        target: 0.5009999999999999,
      },
      {
        scenarioId: 'over',
        viewport: 'desktop',
        facet: 'reviewItem.width',
        reference: 30,
        target: 30.501,
      },
    ])
  })

  test('treats non-null malformed review items as present and emits presence alone for missing peers', () => {
    const summary = summarizeResponsiveCoverage(
      {
        overlayCaptures: [
          capture('absent', 'desktop', 'portal-ui', { reviewItem: null }),
          capture('absent', 'desktop', 'path-mrds', {}),
          capture('present', 'desktop', 'portal-ui', { reviewItem: false }),
          capture('present', 'desktop', 'path-mrds', { reviewItem: [] }),
          capture('missing', 'desktop', 'portal-ui', { reviewItem: {} }),
          capture('missing', 'desktop', 'path-mrds', { reviewItem: null }),
        ],
      },
      0,
    )
    expect(summary.overlayParityMismatchCount).toBe(1)
    expect(summary.overlayParityDeltas).toEqual([
      {
        scenarioId: 'missing',
        viewport: 'desktop',
        facet: 'reviewItem.presence',
        reference: 'present',
        target: null,
      },
    ])
  })
})
