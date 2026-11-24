import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * Machine-local, fail-closed cache for the Storybook interaction/a11y proof step.
 *
 * A hit replays a prior exit-0 run only when every correctness-bearing input is
 * byte-identical. Any doubt (git error, unreadable entry, schema drift, age,
 * tamper) reports a miss so the runner performs the real proof. This module has
 * no runner imports; the runner wires it in.
 */

const STORYBOOK_PROOF_CACHE_CONTRACT = 'path-component-parity.storybook-proof-cache'
const STORYBOOK_PROOF_CACHE_SCHEMA_VERSION = '1'
export const STORYBOOK_PROOF_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000
export const STORYBOOK_PROOF_STEP_ID = 'storybook-interaction-a11y'

const STDERR_CAP = 20_000

export type StorybookProofCacheInputs = {
  component: string
  storyId: string
  /** Package-relative, exactly as passed to --story-file. */
  storyFile: string
  /** The exact storyTest argv from the plan. */
  command: string[]
  /** Doctor tmux session identity (--storybook-session). */
  storybookSession: string
  /** Doctor-discovered URL. */
  storybookUrl: string
  /** Doctor session `started_at`; a restarted session keeps its name but not this. */
  storybookStartedAt: string
  /** @see sourceClosureDigest */
  sourceClosureDigest: string
  runtime: { node: string; bun: string }
  env: { STORYBOOK_URL: string | null; STORYBOOK_TEST_CHUNK_SIZE: string | null }
}

export type StorybookProofCachedStep = {
  id: typeof STORYBOOK_PROOF_STEP_ID
  command: string[]
  exitCode: 0
  stdout: string
  /** Capped at the last 20_000 characters when written. */
  stderr: string
}

export type StorybookProofCacheEntry = {
  contract: typeof STORYBOOK_PROOF_CACHE_CONTRACT
  schema_version: typeof STORYBOOK_PROOF_CACHE_SCHEMA_VERSION
  key: string
  /** ISO 8601. */
  created_at: string
  origin_run_id: string
  inputs: StorybookProofCacheInputs
  step: StorybookProofCachedStep
  /**
   * sha256 over the canonical JSON of every other field. Detects corruption and
   * any edit made after the write, including one that leaves the entry
   * structurally valid. It is not an authentication: no secret exists on this
   * machine, so a forger who recomputes it is indistinguishable from the writer.
   */
  integrity: string
}

/** Everything the integrity digest covers: the entry without `integrity`. */
type StorybookProofCacheEntryBody = Omit<StorybookProofCacheEntry, 'integrity'>

export type StorybookProofProvenance =
  | { source: 'cache'; cache_key: string; origin_run_id: string; cached_at: string }
  | {
      source: 'fresh'
      cache: 'written' | 'skipped' | 'disabled'
      cache_key?: string
      /** Miss, write-skip, or disable reason: static text plus at most a path or field. */
      reason?: string
    }

export type StorybookProofCacheReadResult =
  | { hit: true; entry: StorybookProofCacheEntry }
  | { hit: false; reason: string }

export type StorybookProofCacheWriteResult =
  | { written: true; path: string }
  | { written: false; reason: string }

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((name) => [name, canonicalize(record[name])]),
    )
  }
  return value
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value))
}

function sha256Hex(...parts: Array<string | Uint8Array>): string {
  const hash = createHash('sha256')
  for (const part of parts) hash.update(part)
  return hash.digest('hex')
}

/**
 * Derive the cache key: sha256 over canonical JSON (keys sorted recursively) of
 * the contract, schema version, and every bound input.
 */
export function storybookProofCacheKey(inputs: StorybookProofCacheInputs): string {
  return sha256Hex(
    canonicalJson({
      contract: STORYBOOK_PROOF_CACHE_CONTRACT,
      schema_version: STORYBOOK_PROOF_CACHE_SCHEMA_VERSION,
      inputs,
    }),
  )
}

/** Every path whose tracked index state and dirty worktree bytes bind the proof. */
/** Digest binding every stored field of an entry, so a post-write edit is a miss. */
function storybookProofCacheIntegrity(body: StorybookProofCacheEntryBody): string {
  return sha256Hex(canonicalJson(body))
}

export const SOURCE_CLOSURE_ROOTS: readonly string[] = [
  'packages',
  'config',
  'skills/path-component-parity/scripts',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'patches',
]

/**
 * The tracker ledger (state, issues, proof manifests, and the git-ignored
 * artifacts root). Recording a verdict there must not invalidate the next
 * measurement of the same component.
 */
export const SOURCE_CLOSURE_EXCLUDES: readonly string[] = [
  'packages/portal-ui/tools/component-tracker/context',
]

/**
 * Git-ignored build outputs the browser actually executes: vitest.config.ts
 * aliases `@monash/react-design-system` to `packages/react-design-system/dist`
 * and .storybook/main.ts aliases `@monash/eds-path-theme` to
 * `packages/eds-path-theme/dist`. Git never sees these bytes, so the digest
 * walks them directly; an absent directory is recorded, never an error.
 */
export const SOURCE_CLOSURE_BUILT_OUTPUTS: readonly string[] = [
  'packages/react-design-system/dist',
  'packages/eds-path-theme/dist',
]

/**
 * pnpm's own record of what it actually installed (including the pnpm version).
 * Binds "lockfile changed but install not rerun" and "install differs from
 * lockfile" without spawning pnpm.
 */
export const SOURCE_CLOSURE_RUNTIME_FILES: readonly string[] = [
  'node_modules/.modules.yaml',
  'node_modules/.pnpm/lock.yaml',
]

/** pnpm virtual store; each `playwright-core@*` entry pins a browser revision. */
const SOURCE_CLOSURE_PNPM_STORE = 'node_modules/.pnpm'
const PLAYWRIGHT_CORE_PREFIX = 'playwright-core@'
const PLAYWRIGHT_BROWSERS_FILE = 'node_modules/playwright-core/browsers.json'

function spawnGit(repoRoot: string, args: string[]) {
  try {
    return Bun.spawnSync(['git', '-C', repoRoot, ...args], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (error) {
    throw new Error(
      `git ${args[0]} could not be spawned: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function runGit(repoRoot: string, args: string[]): Uint8Array {
  const result = spawnGit(repoRoot, args)
  if (result.exitCode !== 0) {
    throw new Error(
      `git ${args[0]} exited ${result.exitCode}: ${result.stderr.toString().trim()}`,
    )
  }
  return result.stdout
}

function readFileForDigest(repoRoot: string, path: string): Uint8Array {
  try {
    return readFileSync(resolve(repoRoot, path))
  } catch (error) {
    throw new Error(
      `Source closure file unreadable: ${path}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function comparePaths(left: { path: string }, right: { path: string }): number {
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0
}

function readDirectoryForDigest(repoRoot: string, relative: string): Dirent[] {
  try {
    return readdirSync(resolve(repoRoot, relative), { withFileTypes: true })
  } catch (error) {
    throw new Error(
      `Source closure directory unreadable: ${relative}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/** Regular files under one built-output directory, as repo-relative posix paths. */
function walkBuiltOutput(repoRoot: string, directory: string): string[] {
  const files: string[] = []
  const visit = (relative: string) => {
    const entries = readDirectoryForDigest(repoRoot, relative)
    for (const entry of entries) {
      const child = `${relative}/${entry.name}`
      if (entry.isDirectory()) visit(child)
      else if (entry.isFile()) files.push(child)
    }
  }
  visit(directory)
  return files
}

type DigestRecord = { path: string; record: string }

function presenceRecord(repoRoot: string, path: string): DigestRecord {
  if (!existsSync(resolve(repoRoot, path))) return { path, record: `A\0${path}` }
  return fileDigestRecord(repoRoot, path)
}

function fileDigestRecord(repoRoot: string, path: string): DigestRecord {
  return { path, record: `H\0${path}\0${sha256Hex(readFileForDigest(repoRoot, path))}` }
}

/** Dirty worktree bytes supplement the index, including deleted paths. */
function dirtySourceRecords(repoRoot: string, statusBytes: Uint8Array): DigestRecord[] {
  const records: DigestRecord[] = []
  for (const entry of new TextDecoder().decode(statusBytes).split('\0')) {
    if (entry.length < 4) continue
    const path = entry.slice(3)
    const deleted =
      entry[1] === 'D' || (entry[0] === 'D' && !existsSync(resolve(repoRoot, path)))
    records.push(
      deleted ? { path, record: `D\0${path}` } : fileDigestRecord(repoRoot, path),
    )
  }
  return records
}

/** Build directories bind their files, or an explicit absence marker. */
function builtOutputRecords(
  repoRoot: string,
  directories: readonly string[],
): DigestRecord[] {
  return directories.flatMap((directory) => {
    if (!existsSync(resolve(repoRoot, directory))) {
      return [{ path: directory, record: `A\0${directory}` }]
    }
    return walkBuiltOutput(repoRoot, directory).map((path) =>
      fileDigestRecord(repoRoot, path),
    )
  })
}

/** Installed records and every Playwright browser manifest bind the runtime. */
function installedRuntimeRecords(
  repoRoot: string,
  runtimeFiles: readonly string[],
  pnpmStore: string,
): DigestRecord[] {
  const records = runtimeFiles.map((path) => presenceRecord(repoRoot, path))
  if (!existsSync(resolve(repoRoot, pnpmStore))) {
    records.push({ path: pnpmStore, record: `A\0${pnpmStore}` })
    return records
  }
  const playwrightEntries = readDirectoryForDigest(repoRoot, pnpmStore)
    .filter(
      (entry) => entry.isDirectory() && entry.name.startsWith(PLAYWRIGHT_CORE_PREFIX),
    )
    .map((entry) => entry.name)
    .sort()
  for (const entry of playwrightEntries) {
    records.push(
      presenceRecord(repoRoot, `${pnpmStore}/${entry}/${PLAYWRIGHT_BROWSERS_FILE}`),
    )
  }
  return records
}

function serializeDigestRecords(records: DigestRecord[]): string {
  return records
    .sort(comparePaths)
    .map((entry) => entry.record)
    .join('\0')
}

/**
 * Digest the governed source closure in four sections: the git index for every
 * root (mode, blob, stage, path); the sha256 of every dirty or untracked file
 * under the same pathspecs; the sha256 of every file under each git-ignored
 * built output (or its absence); and the installed runtime (pnpm's install
 * records plus each installed playwright-core browser manifest). Ignored files
 * elsewhere never contribute. Throws on any git failure, missing root, or
 * unreadable file (fail closed). Never spawns pnpm or playwright.
 */
export async function sourceClosureDigest(options: {
  repoRoot: string
  roots?: readonly string[]
  excludes?: readonly string[]
  builtOutputs?: readonly string[]
  runtimeFiles?: readonly string[]
  pnpmStore?: string
}): Promise<string> {
  const roots = options.roots ?? SOURCE_CLOSURE_ROOTS
  const excludes = options.excludes ?? SOURCE_CLOSURE_EXCLUDES
  const builtOutputs = options.builtOutputs ?? SOURCE_CLOSURE_BUILT_OUTPUTS
  const runtimeFiles = options.runtimeFiles ?? SOURCE_CLOSURE_RUNTIME_FILES
  const pnpmStore = options.pnpmStore ?? SOURCE_CLOSURE_PNPM_STORE
  for (const root of roots) {
    if (!existsSync(resolve(options.repoRoot, root))) {
      throw new Error(`Source closure root missing: ${root}`)
    }
  }
  const pathspecs = [...roots, ...excludes.map((exclude) => `:(exclude)${exclude}`)]

  const indexBytes = runGit(options.repoRoot, [
    'ls-files',
    '-s',
    '-z',
    '--',
    ...pathspecs,
  ])
  const statusBytes = runGit(options.repoRoot, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--no-renames',
    '--',
    ...pathspecs,
  ])

  return sha256Hex(
    'ls-files\0',
    indexBytes,
    '\0status\0',
    serializeDigestRecords(dirtySourceRecords(options.repoRoot, statusBytes)),
    '\0built\0',
    serializeDigestRecords(builtOutputRecords(options.repoRoot, builtOutputs)),
    '\0runtime\0',
    serializeDigestRecords(
      installedRuntimeRecords(options.repoRoot, runtimeFiles, pnpmStore),
    ),
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((element) => typeof element === 'string')
}

function entryPath(cacheDirectory: string, key: string): string {
  return resolve(cacheDirectory, `${key}.json`)
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Parse the run-storybook-tests JSON summary from a captured stdout. */
function parseStorybookTestSummary(stdout: string): Record<string, unknown> | undefined {
  const trimmed = stdout.trim()
  const whole = parseJsonObject(trimmed)
  if (whole) return whole
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  return parseJsonObject(trimmed.slice(start, end + 1))
}

/**
 * True only when the cached stdout is a run-storybook-tests schema 1 summary that
 * passed for exactly the bound story file with every chunk at exit 0.
 */
function storybookTestSummaryPassed(stdout: string, storyFile: string): boolean {
  const summary = parseStorybookTestSummary(stdout)
  if (!summary) return false
  if (summary.schema_version !== '1') return false
  if (summary.status !== 'passed') return false
  if (summary.exit_code !== 0) return false
  if (
    !Array.isArray(summary.missing_story_files) ||
    summary.missing_story_files.length !== 0
  ) {
    return false
  }
  if (canonicalJson(summary.story_files) !== canonicalJson([storyFile])) return false
  if (!Array.isArray(summary.chunks)) return false
  return summary.chunks.every((chunk) => isRecord(chunk) && chunk.exit_code === 0)
}

type CacheValidation<T> =
  | { hit: true; value: T }
  | Extract<StorybookProofCacheReadResult, { hit: false }>

function cacheEntryIdentity(
  parsed: Record<string, unknown>,
  key: string,
  inputs: StorybookProofCacheInputs,
): CacheValidation<Pick<StorybookProofCacheEntryBody, 'created_at' | 'origin_run_id'>> {
  if (parsed.contract !== STORYBOOK_PROOF_CACHE_CONTRACT) {
    return { hit: false, reason: 'contract-mismatch' }
  }
  if (parsed.schema_version !== STORYBOOK_PROOF_CACHE_SCHEMA_VERSION) {
    return { hit: false, reason: 'schema-mismatch' }
  }
  if (parsed.key !== key) return { hit: false, reason: 'key-mismatch' }
  if (typeof parsed.created_at !== 'string' || typeof parsed.origin_run_id !== 'string') {
    return { hit: false, reason: 'unreadable' }
  }
  if (canonicalJson(parsed.inputs) !== canonicalJson(inputs)) {
    return { hit: false, reason: 'inputs-mismatch' }
  }
  return {
    hit: true,
    value: { created_at: parsed.created_at, origin_run_id: parsed.origin_run_id },
  }
}

/** Validate the successful proof in rejection order before checking its integrity. */
function cacheEntryStep(
  step: unknown,
  createdAtText: string,
  inputs: StorybookProofCacheInputs,
  now: number,
  maxAgeMs: number,
): CacheValidation<StorybookProofCachedStep> {
  if (!isRecord(step)) return { hit: false, reason: 'malformed-step' }
  if (step.id !== STORYBOOK_PROOF_STEP_ID)
    return { hit: false, reason: 'step-id-mismatch' }
  if (step.exitCode !== 0) return { hit: false, reason: 'nonzero-exit' }
  const createdAt = Date.parse(createdAtText)
  if (!Number.isFinite(createdAt) || now - createdAt < 0 || now - createdAt > maxAgeMs) {
    return { hit: false, reason: 'expired' }
  }
  return cacheEntryPayload(step, inputs)
}

/** Bind captured proof output to the expected argv and story file. */
function cacheEntryPayload(
  step: Record<string, unknown>,
  inputs: StorybookProofCacheInputs,
): CacheValidation<StorybookProofCachedStep> {
  if (
    !isStringArray(step.command) ||
    typeof step.stdout !== 'string' ||
    typeof step.stderr !== 'string'
  ) {
    return { hit: false, reason: 'malformed-step' }
  }
  if (canonicalJson(step.command) !== canonicalJson(inputs.command)) {
    return { hit: false, reason: 'command-mismatch' }
  }
  if (!storybookTestSummaryPassed(step.stdout, inputs.storyFile)) {
    return { hit: false, reason: 'output-mismatch' }
  }
  return {
    hit: true,
    value: {
      id: STORYBOOK_PROOF_STEP_ID,
      command: step.command,
      exitCode: 0,
      stdout: step.stdout,
      stderr: step.stderr,
    },
  }
}

/**
 * Read one cache entry. Never throws; every failure is a miss with one static
 * reason. A hit requires contract, schema, key, deep-equal inputs, the story
 * step id, exit code 0, age within the maximum, the bound argv, a stdout that
 * is a passing run-storybook-tests summary for the bound story file, and an
 * integrity digest matching every stored field.
 */
export async function readStorybookProofCache(options: {
  cacheDirectory: string
  key: string
  inputs: StorybookProofCacheInputs
  now?: number
  maxAgeMs?: number
}): Promise<StorybookProofCacheReadResult> {
  const path = entryPath(options.cacheDirectory, options.key)
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    const code = isRecord(error) ? error.code : undefined
    return { hit: false, reason: code === 'ENOENT' ? 'absent' : 'unreadable' }
  }
  const parsed = parseJsonObject(raw)
  if (!parsed) return { hit: false, reason: 'unreadable' }
  const identity = cacheEntryIdentity(parsed, options.key, options.inputs)
  if (!identity.hit) return identity
  const step = cacheEntryStep(
    parsed.step,
    identity.value.created_at,
    options.inputs,
    options.now ?? Date.now(),
    options.maxAgeMs ?? STORYBOOK_PROOF_CACHE_MAX_AGE_MS,
  )
  if (!step.hit) return step
  // Integrity comes last so structural failures retain their diagnostic reasons.
  const body: StorybookProofCacheEntryBody = {
    contract: STORYBOOK_PROOF_CACHE_CONTRACT,
    schema_version: STORYBOOK_PROOF_CACHE_SCHEMA_VERSION,
    key: options.key,
    ...identity.value,
    inputs: options.inputs,
    step: step.value,
  }
  if (parsed.integrity !== storybookProofCacheIntegrity(body)) {
    return { hit: false, reason: 'integrity-mismatch' }
  }
  return { hit: true, entry: { ...body, integrity: parsed.integrity } }
}

/**
 * Write one cache entry for a successful story step. Refuses a nonzero exit or
 * a foreign step id without touching disk. Creates the directory privately,
 * writes through a temp file and renames, and swallows filesystem errors into a
 * `write-failed` result so the run never fails because of the cache.
 */
export async function writeStorybookProofCache(options: {
  cacheDirectory: string
  key: string
  inputs: StorybookProofCacheInputs
  step: {
    id: string
    command: string[]
    exitCode: number
    stdout: string
    stderr: string
  }
  originRunId: string
  now?: number
}): Promise<StorybookProofCacheWriteResult> {
  if (options.step.exitCode !== 0) return { written: false, reason: 'nonzero-exit' }
  if (options.step.id !== STORYBOOK_PROOF_STEP_ID) {
    return { written: false, reason: 'step-id-mismatch' }
  }
  const body: StorybookProofCacheEntryBody = {
    contract: STORYBOOK_PROOF_CACHE_CONTRACT,
    schema_version: STORYBOOK_PROOF_CACHE_SCHEMA_VERSION,
    key: options.key,
    created_at: new Date(options.now ?? Date.now()).toISOString(),
    origin_run_id: options.originRunId,
    inputs: options.inputs,
    step: {
      id: STORYBOOK_PROOF_STEP_ID,
      command: [...options.step.command],
      exitCode: 0,
      stdout: options.step.stdout,
      stderr: options.step.stderr.slice(-STDERR_CAP),
    },
  }
  const entry: StorybookProofCacheEntry = {
    ...body,
    integrity: storybookProofCacheIntegrity(body),
  }
  const path = entryPath(options.cacheDirectory, options.key)
  const temporaryPath = `${path}.tmp-${process.pid}`
  try {
    await mkdir(options.cacheDirectory, { recursive: true, mode: 0o700 })
    await chmod(options.cacheDirectory, 0o700)
    await writeFile(temporaryPath, `${JSON.stringify(entry, null, 2)}\n`, { mode: 0o600 })
    await chmod(temporaryPath, 0o600)
    await rename(temporaryPath, path)
    return { written: true, path }
  } catch {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
    return { written: false, reason: 'write-failed' }
  }
}

/** Project a cache hit back into the runner's step shape with cache provenance. */
export function replayStorybookProof(entry: StorybookProofCacheEntry): {
  id: typeof STORYBOOK_PROOF_STEP_ID
  command: string[]
  exitCode: 0
  stdout: string
  stderr: string
  proof: Extract<StorybookProofProvenance, { source: 'cache' }>
} {
  return {
    id: STORYBOOK_PROOF_STEP_ID,
    command: [...entry.step.command],
    exitCode: 0,
    stdout: entry.step.stdout,
    stderr: entry.step.stderr,
    proof: {
      source: 'cache',
      cache_key: entry.key,
      origin_run_id: entry.origin_run_id,
      cached_at: entry.created_at,
    },
  }
}
