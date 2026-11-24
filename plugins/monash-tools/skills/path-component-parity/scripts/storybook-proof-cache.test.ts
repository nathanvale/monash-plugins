import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { afterAll, describe, expect, test } from 'bun:test'

import type {
  StorybookProofCacheEntry,
  StorybookProofCacheInputs,
} from './storybook-proof-cache'
import {
  readStorybookProofCache,
  replayStorybookProof,
  SOURCE_CLOSURE_BUILT_OUTPUTS,
  SOURCE_CLOSURE_EXCLUDES,
  SOURCE_CLOSURE_ROOTS,
  SOURCE_CLOSURE_RUNTIME_FILES,
  sourceClosureDigest,
  STORYBOOK_PROOF_CACHE_MAX_AGE_MS,
  storybookProofCacheKey,
  writeStorybookProofCache,
} from './storybook-proof-cache'

const scratchRoots: string[] = []

function scratchDirectory(label: string): string {
  const directory = mkdtempSync(join(tmpdir(), `storybook-proof-cache-${label}-`))
  scratchRoots.push(directory)
  return directory
}

afterAll(() => {
  for (const directory of scratchRoots)
    rmSync(directory, { recursive: true, force: true })
})

// Independent oracle: hand-written baseline; never derived from the module under test.
function baselineInputs(): StorybookProofCacheInputs {
  return {
    component: 'Select',
    storyId: 'components-forms-atoms-select--path-docs',
    storyFile: 'src/ui/Select/SelectPathVisualParity.stories.tsx',
    command: [
      'pnpm',
      '-C',
      'packages/portal-ui',
      'exec',
      'run-storybook-tests',
      '--story-file',
      'src/ui/Select/SelectPathVisualParity.stories.tsx',
      '--json',
    ],
    storybookSession: 'storybook-doctor-42',
    storybookUrl: 'http://127.0.0.1:6006',
    storybookStartedAt: '2026-09-03T23:00:00.000Z',
    sourceClosureDigest: 'a'.repeat(64),
    runtime: { node: 'v22.14.0', bun: '1.4.0' },
    env: { STORYBOOK_URL: null, STORYBOOK_TEST_CHUNK_SIZE: null },
  }
}

// Independent oracle: every correctness-bearing input the key must bind, by hand.
const boundInputPaths = [
  'component',
  'storyId',
  'storyFile',
  'command',
  'storybookSession',
  'storybookUrl',
  'storybookStartedAt',
  'sourceClosureDigest',
  'runtime.node',
  'runtime.bun',
  'env.STORYBOOK_URL',
  'env.STORYBOOK_TEST_CHUNK_SIZE',
]

type KeyMutation = {
  name: string
  expectation: 'differs' | 'same'
  mutate: (inputs: StorybookProofCacheInputs) => StorybookProofCacheInputs
}

const keyMutations: KeyMutation[] = [
  {
    name: 'component',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, component: 'Dropdown' }),
  },
  {
    name: 'storyId',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, storyId: 'components-forms-atoms-select--docs' }),
  },
  {
    name: 'storyFile',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, storyFile: 'src/ui/Select/Select.stories.tsx' }),
  },
  {
    name: 'command',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, command: [...inputs.command, '--verbose'] }),
  },
  {
    name: 'storybookSession',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, storybookSession: 'storybook-doctor-43' }),
  },
  {
    name: 'storybookUrl',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, storybookUrl: 'http://127.0.0.1:6007' }),
  },
  {
    name: 'storybookStartedAt',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, storybookStartedAt: '2026-09-03T23:30:00.000Z' }),
  },
  {
    name: 'sourceClosureDigest',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, sourceClosureDigest: 'b'.repeat(64) }),
  },
  {
    name: 'runtime.node',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, runtime: { ...inputs.runtime, node: 'v22.15.0' } }),
  },
  {
    name: 'runtime.bun',
    expectation: 'differs',
    mutate: (inputs) => ({ ...inputs, runtime: { ...inputs.runtime, bun: '1.4.1' } }),
  },
  {
    name: 'env.STORYBOOK_URL',
    expectation: 'differs',
    mutate: (inputs) => ({
      ...inputs,
      env: { ...inputs.env, STORYBOOK_URL: 'http://127.0.0.1:6006' },
    }),
  },
  {
    name: 'env.STORYBOOK_TEST_CHUNK_SIZE',
    expectation: 'differs',
    mutate: (inputs) => ({
      ...inputs,
      env: { ...inputs.env, STORYBOOK_TEST_CHUNK_SIZE: '4' },
    }),
  },
  {
    name: 'object key order',
    expectation: 'same',
    mutate: (inputs) => ({
      env: {
        STORYBOOK_TEST_CHUNK_SIZE: inputs.env.STORYBOOK_TEST_CHUNK_SIZE,
        STORYBOOK_URL: inputs.env.STORYBOOK_URL,
      },
      runtime: { bun: inputs.runtime.bun, node: inputs.runtime.node },
      sourceClosureDigest: inputs.sourceClosureDigest,
      storybookStartedAt: inputs.storybookStartedAt,
      storybookUrl: inputs.storybookUrl,
      storybookSession: inputs.storybookSession,
      command: inputs.command,
      storyFile: inputs.storyFile,
      storyId: inputs.storyId,
      component: inputs.component,
    }),
  },
]

describe('storybookProofCacheKey', () => {
  test('binds every listed input and ignores key order', () => {
    expect(keyMutations).toHaveLength(13)
    expect(
      keyMutations.filter((mutation) => mutation.expectation === 'differs'),
    ).toHaveLength(12)
    expect(
      keyMutations.filter((mutation) => mutation.expectation === 'same'),
    ).toHaveLength(1)
    expect(boundInputPaths).toHaveLength(12)
    expect(
      keyMutations
        .filter((mutation) => mutation.expectation === 'differs')
        .map((mutation) => mutation.name),
    ).toEqual(boundInputPaths)

    const baseline = storybookProofCacheKey(baselineInputs())
    expect(baseline).toMatch(/^[0-9a-f]{64}$/)
    expect(storybookProofCacheKey(baselineInputs())).toBe(baseline)

    for (const mutation of keyMutations) {
      const mutated = storybookProofCacheKey(mutation.mutate(baselineInputs()))
      if (mutation.expectation === 'differs') {
        expect(`${mutation.name}: ${mutated}`).not.toBe(`${mutation.name}: ${baseline}`)
      } else {
        expect(`${mutation.name}: ${mutated}`).toBe(`${mutation.name}: ${baseline}`)
      }
    }
  })
})

// Mirror the real roots and exclude by name so the fixture exercises the same pathspecs.
const fixtureFiles: Record<string, string> = {
  'packages/x/index.ts': 'export const x = 1\n',
  'packages/x/helper.ts': 'export const helper = 2\n',
  'packages/portal-ui/tools/component-tracker/context/state.json': '{"ledger":1}\n',
  'config/eslint.json': '{"rules":{}}\n',
  'skills/path-component-parity/scripts/run.ts': 'export {}\n',
  'patches/example.patch': '--- a\n+++ b\n',
  'package.json': '{"name":"fixture"}\n',
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
  'turbo.json': '{"tasks":{}}\n',
  '.gitignore':
    'packages/portal-ui/tools/component-tracker/context/artifacts/\ndist\nnode_modules\n',
}

// pnpm's install record and a playwright-core browser manifest, both git-ignored.
const runtimeModulesFile = 'node_modules/.modules.yaml'
const playwrightBrowsersFile =
  'node_modules/.pnpm/playwright-core@1.0.0/node_modules/playwright-core/browsers.json'

// Git-ignored built output that the browser executes through the vitest alias.
const builtOutputFile = 'packages/react-design-system/dist/index.js'

function git(repoRoot: string, ...args: string[]): string {
  const result = Bun.spawnSync(['git', '-C', repoRoot, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`)
  }
  return result.stdout.toString()
}

function writeFixtureFile(repoRoot: string, relativePath: string, content: string) {
  const absolute = resolve(repoRoot, relativePath)
  mkdirSync(dirname(absolute), { recursive: true })
  writeFileSync(absolute, content)
}

function createFixtureRepo(): string {
  const repoRoot = scratchDirectory('repo')
  for (const [relativePath, content] of Object.entries(fixtureFiles)) {
    writeFixtureFile(repoRoot, relativePath, content)
  }
  git(repoRoot, 'init', '-q', '-b', 'main')
  git(repoRoot, 'config', 'user.name', 'Fixture')
  git(repoRoot, 'config', 'user.email', 'fixture@example.invalid')
  git(repoRoot, 'config', 'commit.gpgsign', 'false')
  git(repoRoot, 'add', '--', '.')
  git(repoRoot, 'commit', '-q', '-m', 'fixture')
  return repoRoot
}

describe('sourceClosureDigest', () => {
  test('names the governed roots and the tracker ledger exclude', () => {
    expect([...SOURCE_CLOSURE_ROOTS]).toEqual([
      'packages',
      'config',
      'skills/path-component-parity/scripts',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'turbo.json',
      'patches',
    ])
    expect([...SOURCE_CLOSURE_EXCLUDES]).toEqual([
      'packages/portal-ui/tools/component-tracker/context',
    ])
    expect([...SOURCE_CLOSURE_BUILT_OUTPUTS]).toEqual([
      'packages/react-design-system/dist',
      'packages/eds-path-theme/dist',
    ])
    expect([...SOURCE_CLOSURE_RUNTIME_FILES]).toEqual([
      'node_modules/.modules.yaml',
      'node_modules/.pnpm/lock.yaml',
    ])
  })

  test('is stable across two calls on an identical tree', async () => {
    const repoRoot = createFixtureRepo()

    const first = await sourceClosureDigest({ repoRoot })
    const second = await sourceClosureDigest({ repoRoot })

    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(second).toBe(first)
  })

  test('preserves the exact clean and mixed source-closure digest bytes', async () => {
    const repoRoot = createFixtureRepo()
    // Compatibility oracles captured from the unchanged reader over this Git fixture.
    expect(await sourceClosureDigest({ repoRoot })).toBe(
      '6252fd4db12087d03e6ae9a19d95ae389f9c1f970f1094ce38a2a0eed8db3e60',
    )
    writeFixtureFile(repoRoot, 'packages/x/index.ts', 'export const x = 3\n')
    rmSync(resolve(repoRoot, 'packages/x/helper.ts'))
    writeFixtureFile(repoRoot, 'packages/x/another.ts', 'export const another = 4\n')
    writeFixtureFile(
      repoRoot,
      'packages/react-design-system/dist/z.js',
      'export const z = 5\n',
    )
    writeFixtureFile(
      repoRoot,
      'packages/react-design-system/dist/a.js',
      'export const a = 6\n',
    )
    writeFixtureFile(repoRoot, runtimeModulesFile, 'pnpmVersion: 10.32.1\n')
    writeFixtureFile(repoRoot, 'node_modules/.pnpm/lock.yaml', 'lockfileVersion: 9\n')
    writeFixtureFile(
      repoRoot,
      'node_modules/.pnpm/playwright-core@2.0.0/node_modules/playwright-core/browsers.json',
      '{"revision":"2"}\n',
    )
    writeFixtureFile(repoRoot, playwrightBrowsersFile, '{"revision":"1"}\n')
    expect(await sourceClosureDigest({ repoRoot })).toBe(
      'ba698cc5dbf4a3f263f7724fe462c07008b64c1a89c035075f92450f510b871f',
    )
  })

  test('changes for an unstaged content edit', async () => {
    const repoRoot = createFixtureRepo()
    const clean = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(repoRoot, 'packages/x/index.ts', 'export const x = 2\n')

    expect(await sourceClosureDigest({ repoRoot })).not.toBe(clean)
  })

  test('changes for a staged-only edit', async () => {
    const repoRoot = createFixtureRepo()
    const clean = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(repoRoot, 'config/eslint.json', '{"rules":{"x":1}}\n')
    git(repoRoot, 'add', '--', 'config/eslint.json')

    expect(await sourceClosureDigest({ repoRoot })).not.toBe(clean)
  })

  test('changes for a new untracked file', async () => {
    const repoRoot = createFixtureRepo()
    const clean = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(repoRoot, 'packages/x/new.ts', 'export const fresh = true\n')

    expect(await sourceClosureDigest({ repoRoot })).not.toBe(clean)
  })

  test('changes for a deleted tracked file', async () => {
    const repoRoot = createFixtureRepo()
    const clean = await sourceClosureDigest({ repoRoot })

    rmSync(resolve(repoRoot, 'packages/x/helper.ts'))

    expect(await sourceClosureDigest({ repoRoot })).not.toBe(clean)
  })

  test('ignores a git-ignored file under the artifacts root', async () => {
    const repoRoot = createFixtureRepo()
    const clean = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(
      repoRoot,
      'packages/portal-ui/tools/component-tracker/context/artifacts/run-1/verdict.json',
      '{"status":"passed"}\n',
    )

    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    expect(await sourceClosureDigest({ repoRoot })).toBe(clean)
  })

  test('ignores a tracked edit under the tracker ledger', async () => {
    const repoRoot = createFixtureRepo()
    const clean = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(
      repoRoot,
      'packages/portal-ui/tools/component-tracker/context/state.json',
      '{"ledger":2}\n',
    )

    expect(git(repoRoot, 'status', '--porcelain')).toContain('state.json')
    expect(await sourceClosureDigest({ repoRoot })).toBe(clean)
  })

  test('changes for a byte change in a git-ignored built output', async () => {
    const repoRoot = createFixtureRepo()
    writeFixtureFile(repoRoot, builtOutputFile, 'export const facade = 1\n')
    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    const built = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(repoRoot, builtOutputFile, 'export const facade = 2\n')

    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    expect(await sourceClosureDigest({ repoRoot })).not.toBe(built)
  })

  test('still ignores an artifacts-root file when built outputs are present', async () => {
    const repoRoot = createFixtureRepo()
    writeFixtureFile(repoRoot, builtOutputFile, 'export const facade = 1\n')
    const built = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(
      repoRoot,
      'packages/portal-ui/tools/component-tracker/context/artifacts/run-2/verdict.json',
      '{"status":"passed"}\n',
    )

    expect(await sourceClosureDigest({ repoRoot })).toBe(built)
  })

  test('changes when a previously absent built output appears', async () => {
    const repoRoot = createFixtureRepo()
    const absent = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(repoRoot, 'packages/eds-path-theme/dist/index.js', 'export {}\n')

    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    expect(await sourceClosureDigest({ repoRoot })).not.toBe(absent)
  })

  test('records an absent runtime file instead of throwing', async () => {
    const repoRoot = createFixtureRepo()
    expect(existsSync(resolve(repoRoot, runtimeModulesFile))).toBe(false)

    const digest = await sourceClosureDigest({ repoRoot })

    expect(digest).toMatch(/^[0-9a-f]{64}$/)
  })

  test('changes for a byte change in the pnpm install record', async () => {
    const repoRoot = createFixtureRepo()
    writeFixtureFile(repoRoot, runtimeModulesFile, 'pnpmVersion: 10.0.0\n')
    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    const installed = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(repoRoot, runtimeModulesFile, 'pnpmVersion: 10.1.0\n')

    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    expect(await sourceClosureDigest({ repoRoot })).not.toBe(installed)
  })

  test('changes when a playwright-core browser manifest appears', async () => {
    const repoRoot = createFixtureRepo()
    writeFixtureFile(repoRoot, runtimeModulesFile, 'pnpmVersion: 10.0.0\n')
    const withoutPlaywright = await sourceClosureDigest({ repoRoot })

    writeFixtureFile(
      repoRoot,
      playwrightBrowsersFile,
      '{"browsers":[{"revision":"1"}]}\n',
    )

    expect(git(repoRoot, 'status', '--porcelain')).toBe('')
    expect(await sourceClosureDigest({ repoRoot })).not.toBe(withoutPlaywright)
  })

  test('throws when a root is missing', async () => {
    const repoRoot = createFixtureRepo()
    rmSync(resolve(repoRoot, 'patches'), { recursive: true })

    await expect(sourceClosureDigest({ repoRoot })).rejects.toThrow(
      'Source closure root missing: patches',
    )
  })

  test('throws when the root is not a git repository', async () => {
    const repoRoot = scratchDirectory('plain')
    for (const [relativePath, content] of Object.entries(fixtureFiles)) {
      writeFixtureFile(repoRoot, relativePath, content)
    }

    await expect(sourceClosureDigest({ repoRoot })).rejects.toThrow(/git/i)
  })
})

const fixedNow = Date.parse('2026-09-04T00:00:00.000Z')

// Independent oracle: hand-written run-storybook-tests --json summary for the baseline story.
function passingSummaryStdout(): string {
  return `${JSON.stringify(
    {
      schema_version: '1',
      status: 'passed',
      story_files_count: 1,
      chunk_size: 8,
      chunks_count: 1,
      story_files: ['src/ui/Select/SelectPathVisualParity.stories.tsx'],
      missing_story_files: [],
      chunks: [
        {
          index: 0,
          files: ['src/ui/Select/SelectPathVisualParity.stories.tsx'],
          exit_code: 0,
          error: null,
        },
      ],
      exit_code: 0,
    },
    null,
    2,
  )}\n`
}

function successfulStep() {
  return {
    id: 'storybook-interaction-a11y',
    command: baselineInputs().command,
    exitCode: 0,
    stdout: passingSummaryStdout(),
    stderr: 'warning: noise\n',
  }
}

async function seededCache(): Promise<{
  cacheDirectory: string
  key: string
  inputs: StorybookProofCacheInputs
  entryPath: string
}> {
  const cacheDirectory = join(scratchDirectory('cache'), 'storybook-proof-cache')
  const inputs = baselineInputs()
  const key = storybookProofCacheKey(inputs)
  const written = await writeStorybookProofCache({
    cacheDirectory,
    key,
    inputs,
    step: successfulStep(),
    originRunId: 'origin-run-1',
    now: fixedNow,
  })
  if (!written.written) throw new Error(`seed failed: ${written.reason}`)
  return { cacheDirectory, key, inputs, entryPath: written.path }
}

function readEntryJson(path: string): StorybookProofCacheEntry {
  return JSON.parse(readFileSync(path, 'utf8')) as StorybookProofCacheEntry
}

function tamper(path: string, mutate: (entry: StorybookProofCacheEntry) => unknown) {
  const entry = readEntryJson(path)
  writeFileSync(path, JSON.stringify(mutate(entry)))
}

function readSeededEntry(
  seeded: { cacheDirectory: string; key: string },
  now = fixedNow + 1_000,
) {
  return readStorybookProofCache({
    cacheDirectory: seeded.cacheDirectory,
    key: seeded.key,
    inputs: baselineInputs(),
    now,
  })
}

describe('readStorybookProofCache', () => {
  test('hits on identical inputs', async () => {
    const seeded = await seededCache()

    const result = await readSeededEntry(seeded)

    expect(result.hit).toBe(true)
    if (!result.hit) throw new Error('expected hit')
    expect(result.entry.origin_run_id).toBe('origin-run-1')
    expect(result.entry.created_at).toBe('2026-09-04T00:00:00.000Z')
    expect(result.entry.step.exitCode).toBe(0)
    expect(result.entry.step.stdout).toBe(passingSummaryStdout())
  })

  test('uses the real source closure for cold, warm and invalidated reads', async () => {
    const repoRoot = createFixtureRepo()
    const cacheDirectory = join(scratchDirectory('closure-cache'), 'cache')
    const inputs = {
      ...baselineInputs(),
      sourceClosureDigest: await sourceClosureDigest({ repoRoot }),
    }
    const key = storybookProofCacheKey(inputs)
    const read = (currentInputs: StorybookProofCacheInputs) =>
      readStorybookProofCache({
        cacheDirectory,
        key: storybookProofCacheKey(currentInputs),
        inputs: currentInputs,
        now: fixedNow + 1_000,
      })
    expect(await read(inputs)).toEqual({ hit: false, reason: 'absent' })
    expect(
      (
        await writeStorybookProofCache({
          cacheDirectory,
          key,
          inputs,
          step: successfulStep(),
          originRunId: 'closure-run',
          now: fixedNow,
        })
      ).written,
    ).toBe(true)
    const warm = await read(inputs)
    expect(warm.hit).toBe(true)
    if (!warm.hit) throw new Error('expected warm reuse')
    expect(replayStorybookProof(warm.entry).stdout).toBe(passingSummaryStdout())
    writeFixtureFile(repoRoot, builtOutputFile, 'export const facade = 2\n')
    const changed = {
      ...inputs,
      sourceClosureDigest: await sourceClosureDigest({ repoRoot }),
    }
    expect(storybookProofCacheKey(changed)).not.toBe(key)
    expect(await read(changed)).toEqual({ hit: false, reason: 'absent' })
    expect(
      await readStorybookProofCache({
        cacheDirectory,
        key,
        inputs: changed,
        now: fixedNow + 1_000,
      }),
    ).toEqual({ hit: false, reason: 'inputs-mismatch' })
  })

  test('hits when progress text surrounds the summary object', async () => {
    const seeded = await seededCache()
    // Seed through the writer rather than by editing the file: the integrity
    // digest binds stdout, so the wrapped output has to be what was written.
    const rewritten = await writeStorybookProofCache({
      cacheDirectory: seeded.cacheDirectory,
      key: seeded.key,
      inputs: baselineInputs(),
      step: {
        ...successfulStep(),
        stdout: `Running 1 file\n${passingSummaryStdout()}done\n`,
      },
      originRunId: 'origin-run-1',
      now: fixedNow,
    })
    expect(rewritten.written).toBe(true)

    const result = await readSeededEntry(seeded)

    expect(result.hit).toBe(true)
  })

  test('still hits at exactly the maximum age', async () => {
    const seeded = await seededCache()

    const result = await readSeededEntry(
      seeded,
      fixedNow + STORYBOOK_PROOF_CACHE_MAX_AGE_MS,
    )

    expect(result.hit).toBe(true)
  })

  // Independent oracle: one literal reason per cause, hand-listed.
  const missCases: Array<{
    reason: string
    prepare: (seeded: Awaited<ReturnType<typeof seededCache>>) => void
    now?: number
    inputs?: (inputs: StorybookProofCacheInputs) => StorybookProofCacheInputs
  }> = [
    {
      reason: 'absent',
      prepare: (seeded) => rmSync(seeded.entryPath),
    },
    {
      reason: 'unreadable',
      prepare: (seeded) => writeFileSync(seeded.entryPath, '{"contract":'),
    },
    {
      reason: 'contract-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({ ...entry, contract: 'other.contract' })),
    },
    {
      reason: 'schema-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({ ...entry, schema_version: '0' })),
    },
    {
      reason: 'key-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({ ...entry, key: 'f'.repeat(64) })),
    },
    {
      reason: 'inputs-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({
          ...entry,
          inputs: { ...entry.inputs, component: 'Tampered' },
        })),
    },
    {
      reason: 'step-id-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({
          ...entry,
          step: { ...entry.step, id: 'computed-style-catalogue' },
        })),
    },
    {
      reason: 'nonzero-exit',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({
          ...entry,
          step: { ...entry.step, exitCode: 1 },
        })),
    },
    {
      reason: 'expired',
      prepare: () => {},
      now: fixedNow + STORYBOOK_PROOF_CACHE_MAX_AGE_MS + 1,
    },
    {
      reason: 'malformed-step',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({
          ...entry,
          step: { ...entry.step, command: 'not-an-argv' },
        })),
    },
    {
      reason: 'command-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({
          ...entry,
          step: { ...entry.step, command: [...entry.step.command, '--verbose'] },
        })),
    },
    {
      reason: 'output-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({
          ...entry,
          step: {
            ...entry.step,
            stdout: JSON.stringify({
              schema_version: '1',
              status: 'passed',
              story_files_count: 1,
              chunk_size: 8,
              chunks_count: 1,
              story_files: ['src/ui/Select/Select.stories.tsx'],
              missing_story_files: [],
              chunks: [
                {
                  index: 0,
                  files: ['src/ui/Select/Select.stories.tsx'],
                  exit_code: 0,
                  error: null,
                },
              ],
              exit_code: 0,
            }),
          },
        })),
    },
    {
      reason: 'integrity-mismatch',
      prepare: (seeded) =>
        tamper(seeded.entryPath, (entry) => ({ ...entry, origin_run_id: 'forged-run' })),
    },
  ]

  // Independent oracle: hand-written stdout variants that must never replay.
  const rejectedSummaries: Array<{ name: string; stdout: string }> = [
    { name: 'non-JSON stdout', stdout: 'All 3 stories passed\n' },
    {
      name: 'failed status',
      stdout: JSON.stringify({
        schema_version: '1',
        status: 'failed',
        story_files: ['src/ui/Select/SelectPathVisualParity.stories.tsx'],
        missing_story_files: [],
        chunks: [],
        exit_code: 1,
      }),
    },
    {
      name: 'missing story file',
      stdout: JSON.stringify({
        schema_version: '1',
        status: 'passed',
        story_files: ['src/ui/Select/SelectPathVisualParity.stories.tsx'],
        missing_story_files: ['src/ui/Select/Other.stories.tsx'],
        chunks: [],
        exit_code: 0,
      }),
    },
    {
      name: 'failing chunk',
      stdout: JSON.stringify({
        schema_version: '1',
        status: 'passed',
        story_files: ['src/ui/Select/SelectPathVisualParity.stories.tsx'],
        missing_story_files: [],
        chunks: [{ index: 0, files: [], exit_code: 1, error: 'timeout' }],
        exit_code: 0,
      }),
    },
    {
      name: 'foreign schema',
      stdout: JSON.stringify({
        schema_version: '2',
        status: 'passed',
        story_files: ['src/ui/Select/SelectPathVisualParity.stories.tsx'],
        missing_story_files: [],
        chunks: [],
        exit_code: 0,
      }),
    },
  ]

  for (const rejected of rejectedSummaries) {
    test(`misses with reason output-mismatch for ${rejected.name}`, async () => {
      const seeded = await seededCache()
      tamper(seeded.entryPath, (entry) => ({
        ...entry,
        step: { ...entry.step, stdout: rejected.stdout },
      }))

      const result = await readSeededEntry(seeded)

      expect(result).toEqual({ hit: false, reason: 'output-mismatch' })
    })
  }

  test('retains the first rejection when multiple receipt fields are invalid', async () => {
    const seeded = await seededCache()
    const original = readEntryJson(seeded.entryPath)
    // Independent oracle: ordered failures spanning identity, step, age, output and integrity.
    const invalid = {
      contract: 'other',
      schema_version: '0',
      key: 'foreign',
      created_at: 'not-a-date',
      inputs: {},
      step: { id: 'foreign', exitCode: 1, command: 'bad', stdout: '', stderr: '' },
      integrity: 'bad',
    }
    writeFileSync(seeded.entryPath, JSON.stringify({ ...original, ...invalid }))
    expect(await readSeededEntry(seeded)).toEqual({
      hit: false,
      reason: 'contract-mismatch',
    })
    const cases = [
      {
        entry: {
          ...original,
          created_at: 'not-a-date',
          step: { ...original.step, exitCode: 1 },
        },
        reason: 'nonzero-exit',
      },
      {
        entry: {
          ...original,
          created_at: 'not-a-date',
          step: { ...original.step, command: 'bad' },
        },
        reason: 'expired',
      },
      {
        entry: { ...original, step: { ...original.step, command: 'bad', stdout: '' } },
        reason: 'malformed-step',
      },
      {
        entry: {
          ...original,
          step: { ...original.step, command: ['foreign'], stdout: '' },
        },
        reason: 'command-mismatch',
      },
      {
        entry: { ...original, step: { ...original.step, stdout: '' } },
        reason: 'output-mismatch',
      },
    ]
    expect(cases).toHaveLength(5)
    for (const { entry, reason } of cases) {
      writeFileSync(seeded.entryPath, JSON.stringify(entry))
      expect(await readSeededEntry(seeded)).toEqual({ hit: false, reason })
    }
  })

  test('rejects non-object JSON and invalid creation times', async () => {
    const seeded = await seededCache()
    const original = readEntryJson(seeded.entryPath)
    for (const raw of ['null', '[]', '42', '"text"']) {
      writeFileSync(seeded.entryPath, raw)
      expect(await readSeededEntry(seeded)).toEqual({ hit: false, reason: 'unreadable' })
    }
    for (const created_at of ['invalid', '2026-09-05T00:00:00.000Z']) {
      writeFileSync(seeded.entryPath, JSON.stringify({ ...original, created_at }))
      expect(await readSeededEntry(seeded)).toEqual({ hit: false, reason: 'expired' })
    }
  })

  test('lists exactly thirteen miss reasons', () => {
    expect(missCases.map((missCase) => missCase.reason)).toEqual([
      'absent',
      'unreadable',
      'contract-mismatch',
      'schema-mismatch',
      'key-mismatch',
      'inputs-mismatch',
      'step-id-mismatch',
      'nonzero-exit',
      'expired',
      'malformed-step',
      'command-mismatch',
      'output-mismatch',
      'integrity-mismatch',
    ])
  })

  test('misses with reason integrity-mismatch when the digest field is missing', async () => {
    const seeded = await seededCache()
    tamper(seeded.entryPath, (entry) => {
      const { integrity: _dropped, ...rest } = entry
      return rest
    })

    const result = await readSeededEntry(seeded)

    expect(result).toEqual({ hit: false, reason: 'integrity-mismatch' })
  })

  test('misses with reason integrity-mismatch for a structurally valid rewritten stdout', async () => {
    const seeded = await seededCache()
    // Still a passing summary for the bound story file; only a count changed.
    tamper(seeded.entryPath, (entry) => ({
      ...entry,
      step: {
        ...entry.step,
        stdout: passingSummaryStdout().replace('"chunk_size": 8', '"chunk_size": 9'),
      },
    }))

    const result = await readSeededEntry(seeded)

    expect(result).toEqual({ hit: false, reason: 'integrity-mismatch' })
  })

  test('misses with reason integrity-mismatch for a rewritten stderr', async () => {
    const seeded = await seededCache()
    tamper(seeded.entryPath, (entry) => ({
      ...entry,
      step: { ...entry.step, stderr: 'forged\n' },
    }))

    const result = await readSeededEntry(seeded)

    expect(result).toEqual({ hit: false, reason: 'integrity-mismatch' })
  })

  for (const missCase of missCases) {
    test(`misses with reason ${missCase.reason}`, async () => {
      const seeded = await seededCache()
      missCase.prepare(seeded)

      const result = await readStorybookProofCache({
        cacheDirectory: seeded.cacheDirectory,
        key: seeded.key,
        inputs: missCase.inputs ? missCase.inputs(baselineInputs()) : baselineInputs(),
        now: missCase.now ?? fixedNow + 1_000,
      })

      expect(result).toEqual({ hit: false, reason: missCase.reason })
    })
  }

  test('never throws for an unreadable directory path', async () => {
    const seeded = await seededCache()

    const result = await readStorybookProofCache({
      cacheDirectory: seeded.entryPath,
      key: seeded.key,
      inputs: baselineInputs(),
      now: fixedNow,
    })

    expect(result.hit).toBe(false)
  })
})

describe('writeStorybookProofCache', () => {
  test('refuses a nonzero exit without touching disk', async () => {
    const cacheDirectory = join(scratchDirectory('refuse'), 'storybook-proof-cache')
    const inputs = baselineInputs()

    const result = await writeStorybookProofCache({
      cacheDirectory,
      key: storybookProofCacheKey(inputs),
      inputs,
      step: { ...successfulStep(), exitCode: 1 },
      originRunId: 'origin-run-1',
      now: fixedNow,
    })

    expect(result).toEqual({ written: false, reason: 'nonzero-exit' })
    expect(() => statSync(cacheDirectory)).toThrow()
  })

  test('refuses a foreign step id without touching disk', async () => {
    const cacheDirectory = join(scratchDirectory('refuse-id'), 'storybook-proof-cache')
    const inputs = baselineInputs()

    const result = await writeStorybookProofCache({
      cacheDirectory,
      key: storybookProofCacheKey(inputs),
      inputs,
      step: { ...successfulStep(), id: 'responsive-scenario-capture' },
      originRunId: 'origin-run-1',
      now: fixedNow,
    })

    expect(result).toEqual({ written: false, reason: 'step-id-mismatch' })
    expect(() => statSync(cacheDirectory)).toThrow()
  })

  test('writes a private entry atomically with capped stderr', async () => {
    const cacheDirectory = join(scratchDirectory('write'), 'storybook-proof-cache')
    const inputs = baselineInputs()
    const key = storybookProofCacheKey(inputs)

    const result = await writeStorybookProofCache({
      cacheDirectory,
      key,
      inputs,
      step: { ...successfulStep(), stderr: `${'a'.repeat(5_000)}${'b'.repeat(20_000)}` },
      originRunId: 'origin-run-1',
      now: fixedNow,
    })

    expect(result).toEqual({ written: true, path: join(cacheDirectory, `${key}.json`) })
    expect(statSync(cacheDirectory).mode & 0o777).toBe(0o700)
    expect(statSync(join(cacheDirectory, `${key}.json`)).mode & 0o777).toBe(0o600)
    expect(readdirSync(cacheDirectory)).toEqual([`${key}.json`])

    const entry = readEntryJson(join(cacheDirectory, `${key}.json`))
    expect(entry.contract).toBe('path-component-parity.storybook-proof-cache')
    expect(entry.schema_version).toBe('1')
    expect(entry.key).toBe(key)
    expect(entry.created_at).toBe('2026-09-04T00:00:00.000Z')
    expect(entry.origin_run_id).toBe('origin-run-1')
    expect(entry.inputs).toEqual(baselineInputs())
    expect(entry.step.stderr).toHaveLength(20_000)
    expect(entry.step.stderr).toBe('b'.repeat(20_000))
  })

  test('reports a write failure instead of throwing', async () => {
    const blocker = join(scratchDirectory('blocked'), 'file')
    writeFileSync(blocker, 'not a directory')
    const inputs = baselineInputs()

    const result = await writeStorybookProofCache({
      cacheDirectory: join(blocker, 'storybook-proof-cache'),
      key: storybookProofCacheKey(inputs),
      inputs,
      step: successfulStep(),
      originRunId: 'origin-run-1',
      now: fixedNow,
    })

    expect(result).toEqual({ written: false, reason: 'write-failed' })
  })
})

describe('replayStorybookProof', () => {
  test('replays the cached step with cache provenance', () => {
    const entry: StorybookProofCacheEntry = {
      contract: 'path-component-parity.storybook-proof-cache',
      schema_version: '1',
      key: 'c'.repeat(64),
      integrity: 'unused-by-replay',
      created_at: '2026-09-03T22:00:00.000Z',
      origin_run_id: 'origin-run-7',
      inputs: baselineInputs(),
      step: {
        id: 'storybook-interaction-a11y',
        command: ['pnpm', 'exec', 'run-storybook-tests'],
        exitCode: 0,
        stdout: 'ok\n',
        stderr: '',
      },
    }

    expect(replayStorybookProof(entry)).toEqual({
      id: 'storybook-interaction-a11y',
      command: ['pnpm', 'exec', 'run-storybook-tests'],
      exitCode: 0,
      stdout: 'ok\n',
      stderr: '',
      proof: {
        source: 'cache',
        cache_key: 'c'.repeat(64),
        origin_run_id: 'origin-run-7',
        cached_at: '2026-09-03T22:00:00.000Z',
      },
    })
  })
})
