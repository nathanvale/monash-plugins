import { createHash, randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { link, lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureInventory } from "../tests/browser-routing/fixtures.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { validateFixtureInventory } from "./rule-management.ts";
import { toolsHome } from "./tools-home.ts";

const sourceDefault = fileURLToPath(new URL("./rules.v1.json", import.meta.url));
const entrypoint = fileURLToPath(new URL("./finicky.config.ts", import.meta.url));
const candidateDefault = fileURLToPath(new URL("../dist/finicky-candidates/", import.meta.url));
// Home-derived defaults resolve at use, so an unsafe MONASH_TOOLS_HOME refuses through the CLI.
const homePath =
  (...parts: string[]) =>
  () =>
    join(toolsHome((code) => new InstallError(code)).root, ...parts);
const stateDefault = homePath(".local", "state", "monash-tools", "finicky-install");
const targetDefault = homePath(".finicky.js");
const hashPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9-]{36}$/;

export class InstallError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type Artifact = Readonly<{ bytes: Uint8Array; hash: string; mode: number }>;
export type BackupFingerprint = Readonly<{ hash: string; mode: number }>;
// Deterministic post-write readback fault seam. The CLI always uses the real filesystem reader.
export type BackupReadback = (path: string) => Promise<BackupFingerprint | null>;
type Manifest = Readonly<{ version: 1; candidateHash: string; sourceRevision: string }>;
type Preview = Readonly<{
  version: 1;
  id: string;
  sourcePath: string;
  candidateDir: string;
  targetPath: string;
  candidateHash: string;
  sourceRevision: string;
  priorHash: string | null;
}>;
type Transaction = Readonly<{
  version: 1;
  id: string;
  targetPath: string;
  candidateHash: string;
  sourceRevision: string;
  priorHash: string | null;
  previousTransactionId: string | null;
  phase: "prepared" | "installed" | "restored" | "aborted" | "unknown";
}>;
type Active = Readonly<{ transactionId: string | null; targetHash: string | null }>;
type Lock = Readonly<{
  pid: number;
  previewId: string;
  targetPath: string;
  operation: "apply" | "rollback";
}>;

export type InstallPaths = Readonly<{
  sourcePath: string;
  candidateDir: string;
  targetPath: string;
  stateDir: string;
}>;

export function installPaths(input: Record<string, unknown>): InstallPaths {
  const sourcePath = pathField(input.sourcePath, () => sourceDefault);
  const candidateDir = pathField(input.candidateDir, () => candidateDefault);
  const targetPath = pathField(input.targetPath, targetDefault);
  const stateDir = pathField(input.stateDir, stateDefault);
  if (basename(sourcePath) !== "rules.v1.json" || basename(targetPath) !== ".finicky.js") {
    throw new InstallError("invalid-path");
  }
  if ([sourcePath, candidateDir, stateDir].some((path) => containsPath(path, targetPath))) {
    throw new InstallError("invalid-path");
  }
  return { sourcePath, candidateDir, targetPath, stateDir };
}

export function statePath(input: Record<string, unknown>): string {
  return pathField(input.stateDir, stateDefault);
}

function containsPath(parent: string, child: string): boolean {
  const part = relative(parent, child);
  return part === "" || (!part.startsWith("..") && !isAbsolute(part));
}

function pathField(value: unknown, fallback: () => string): string {
  if (value === undefined) return fallback();
  if (typeof value !== "string" || !isAbsolute(value) || value.includes("\0")) {
    throw new InstallError("invalid-path");
  }
  return resolve(value);
}

function validHash(value: unknown): string {
  if (typeof value !== "string" || !hashPattern.test(value)) {
    throw new InstallError("invalid-hash");
  }
  return value;
}

export function validId(value: unknown): string {
  if (typeof value !== "string" || !idPattern.test(value)) {
    throw new InstallError("invalid-id");
  }
  return value;
}

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function readArtifact(path: string): Promise<Artifact | null> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (isMissing(error)) return null;
    if (isCode(error, "ELOOP")) throw new InstallError("unsafe-path");
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new InstallError("unsafe-path");
    const bytes = await handle.readFile();
    return { bytes, hash: hash(bytes), mode: info.mode & 0o777 };
  } finally {
    await handle.close();
  }
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function isMissing(error: unknown): boolean {
  return isCode(error, "ENOENT");
}

async function restrictedDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new InstallError("unsafe-state-mode");
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeSynced(path: string, bytes: Uint8Array | string): Promise<void> {
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await syncDirectory(dirname(path));
}

async function writeNew(path: string, bytes: Uint8Array | string, ownerId?: string): Promise<void> {
  const temporary = `${path}.${ownerId ? `${ownerId}.` : ""}${randomUUID()}.tmp`;
  try {
    await writeSynced(temporary, bytes);
    await link(temporary, path);
    await syncDirectory(dirname(path));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function writeAtomic(
  path: string,
  bytes: Uint8Array | string,
  ownerId?: string,
): Promise<void> {
  const temporary = `${path}.${ownerId ? `${ownerId}.` : ""}${randomUUID()}.tmp`;
  try {
    await writeSynced(temporary, bytes);
    await rename(temporary, path);
    await syncDirectory(dirname(path));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

function parseRecord(bytes: Uint8Array, code: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // The caller receives a fixed code, never file content.
  }
  throw new InstallError(code);
}

async function readRecord(path: string, code: string): Promise<Record<string, unknown> | null> {
  const artifact = await readArtifact(path);
  if (!artifact) return null;
  if ((artifact.mode & 0o077) !== 0) throw new InstallError("unsafe-state-mode");
  return parseRecord(artifact.bytes, code);
}

function manifestFrom(value: Record<string, unknown>): Manifest {
  if (value.version !== 1) throw new InstallError("invalid-manifest");
  return {
    version: 1,
    candidateHash: validHash(value.candidateHash),
    sourceRevision: validHash(value.sourceRevision),
  };
}

function previewFrom(value: Record<string, unknown>): Preview {
  if (value.version !== 1) throw new InstallError("invalid-preview");
  const paths = installPaths(value);
  return {
    version: 1,
    id: validId(value.id),
    sourcePath: paths.sourcePath,
    candidateDir: paths.candidateDir,
    targetPath: paths.targetPath,
    candidateHash: validHash(value.candidateHash),
    sourceRevision: validHash(value.sourceRevision),
    priorHash: value.priorHash === null ? null : validHash(value.priorHash),
  };
}

function transactionFrom(value: Record<string, unknown>): Transaction {
  if (value.version !== 1 || typeof value.targetPath !== "string") {
    throw new InstallError("invalid-transaction");
  }
  if (basename(value.targetPath) !== ".finicky.js") throw new InstallError("invalid-transaction");
  if (!["prepared", "installed", "restored", "aborted", "unknown"].includes(String(value.phase))) {
    throw new InstallError("invalid-transaction");
  }
  return {
    version: 1,
    id: validId(value.id),
    targetPath: pathField(value.targetPath, targetDefault),
    candidateHash: validHash(value.candidateHash),
    sourceRevision: validHash(value.sourceRevision),
    priorHash: value.priorHash === null ? null : validHash(value.priorHash),
    previousTransactionId:
      value.previousTransactionId === null ? null : validId(value.previousTransactionId),
    phase: value.phase as Transaction["phase"],
  };
}

function activeFrom(value: Record<string, unknown>): Active {
  return {
    transactionId: value.transactionId === null ? null : validId(value.transactionId),
    targetHash: value.targetHash === null ? null : validHash(value.targetHash),
  };
}

function lockFrom(value: Record<string, unknown>): Lock {
  if (!Number.isSafeInteger(value.pid) || Number(value.pid) < 1)
    throw new InstallError("invalid-lock");
  if (value.operation !== "apply" && value.operation !== "rollback") {
    throw new InstallError("invalid-lock");
  }
  if (typeof value.targetPath !== "string" || basename(value.targetPath) !== ".finicky.js") {
    throw new InstallError("invalid-lock");
  }
  return {
    pid: Number(value.pid),
    previewId: validId(value.previewId),
    targetPath: pathField(value.targetPath, targetDefault),
    operation: value.operation,
  };
}

async function sourceRevision(path: string): Promise<string> {
  const artifact = await readArtifact(path);
  if (!artifact) throw new InstallError("source-missing");
  return artifact.hash;
}

async function candidate(
  dir: string,
  id: string,
): Promise<Readonly<{ manifest: Manifest; artifact: Artifact }>> {
  const manifestValue = await readRecord(join(dir, `${id}.manifest.json`), "invalid-manifest");
  if (!manifestValue) throw new InstallError("candidate-missing");
  const manifest = manifestFrom(manifestValue);
  if (manifest.candidateHash !== id) throw new InstallError("candidate-corrupt");
  const artifact = await readArtifact(join(dir, `${id}.js`));
  if (!artifact || artifact.hash !== id || (artifact.mode & 0o077) !== 0) {
    throw new InstallError("candidate-corrupt");
  }
  return { manifest, artifact };
}

async function stateDirectories(stateDir: string): Promise<void> {
  await restrictedDirectory(stateDir);
  for (const part of ["previews", "transactions", "backups"]) {
    await restrictedDirectory(join(stateDir, part));
  }
}

function previewPath(stateDir: string, id: string): string {
  return join(stateDir, "previews", `${id}.json`);
}

function transactionPath(stateDir: string, id: string): string {
  return join(stateDir, "transactions", `${id}.json`);
}

function backupPath(stateDir: string, id: string): string {
  return join(stateDir, "backups", `${id}.js`);
}

async function activeState(stateDir: string): Promise<Active | null> {
  const value = await readRecord(join(stateDir, "active.json"), "invalid-active-state");
  return value ? activeFrom(value) : null;
}

async function storeActive(stateDir: string, active: Active, ownerId: string): Promise<void> {
  await writeAtomic(join(stateDir, "active.json"), `${JSON.stringify(active)}\n`, ownerId);
}

async function storeTransaction(stateDir: string, transaction: Transaction): Promise<void> {
  await writeAtomic(
    transactionPath(stateDir, transaction.id),
    `${JSON.stringify(transaction)}\n`,
    transaction.id,
  );
}

async function loadTransaction(stateDir: string, id: string): Promise<Transaction> {
  const value = await readRecord(transactionPath(stateDir, id), "invalid-transaction");
  if (!value) throw new InstallError("transaction-missing");
  const transaction = transactionFrom(value);
  if (transaction.id !== id) throw new InstallError("invalid-transaction");
  return transaction;
}

async function loadPreview(stateDir: string, id: string): Promise<Preview> {
  const value = await readRecord(previewPath(stateDir, id), "invalid-preview");
  if (!value) throw new InstallError("preview-missing");
  const preview = previewFrom(value);
  if (preview.id !== id) throw new InstallError("invalid-preview");
  return preview;
}

async function acquireLock(stateDir: string, lock: Lock): Promise<void> {
  try {
    await writeNew(join(stateDir, "lock"), `${JSON.stringify(lock)}\n`, lock.previewId);
  } catch (error) {
    if (isCode(error, "EEXIST")) throw new InstallError("transaction-locked");
    throw error;
  }
}

async function releaseLock(stateDir: string): Promise<void> {
  await unlink(join(stateDir, "lock"));
  await syncDirectory(stateDir);
}

async function replaceTarget(
  path: string,
  bytes: Uint8Array,
  expectedHash: string | null,
  transactionId: string,
): Promise<BackupFingerprint> {
  const temporary = join(dirname(path), `.finicky-install-${transactionId}-${randomUUID()}.tmp`);
  try {
    await writeSynced(temporary, bytes);
    if (((await readArtifact(path))?.hash ?? null) !== expectedHash) {
      throw new InstallError("stale-target");
    }
    await rename(temporary, path);
    await syncDirectory(dirname(path));
    const installed = await readArtifact(path);
    if (!installed || installed.hash !== hash(bytes) || installed.mode !== 0o600) {
      throw new InstallError("readback-mismatch");
    }
    return { hash: installed.hash, mode: installed.mode };
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function validatedSource(
  path: string,
): Promise<Readonly<{ text: string; revision: string }>> {
  const source = await readArtifact(path);
  if (!source) throw new InstallError("source-missing");
  const text = new TextDecoder().decode(source.bytes);
  try {
    const document = parseRuleText(text);
    validateFixtureInventory(document.rules, fixtureInventory);
  } catch (error) {
    if (error instanceof RuleDocumentError) throw new InstallError("invalid-rule-source");
    throw error;
  }
  return { text, revision: source.hash };
}

async function bundleSnapshot(sourceText: string): Promise<Uint8Array> {
  let snapshotLoads = 0;
  const built = await Bun.build({
    entrypoints: [entrypoint],
    target: "browser",
    format: "esm",
    plugins: [
      {
        name: "approved-rule-snapshot",
        setup(builder) {
          builder.onLoad({ filter: /rules\.v1\.json$/ }, () => {
            snapshotLoads += 1;
            return { contents: sourceText, loader: "json" };
          });
        },
      },
    ],
  });
  if (!built.success || snapshotLoads !== 1 || built.outputs.length !== 1) {
    throw new InstallError("build-failed");
  }
  const output = built.outputs[0];
  if (!output) throw new InstallError("build-failed");
  return new Uint8Array(await output.arrayBuffer());
}

async function saveCandidate(
  dir: string,
  bytes: Uint8Array,
  revision: string,
): Promise<Readonly<{ hash: string; mode: number }>> {
  const candidateHash = hash(bytes);
  await restrictedDirectory(dir);
  const bundlePath = join(dir, `${candidateHash}.js`);
  const manifestPath = join(dir, `${candidateHash}.manifest.json`);
  const existing = await readArtifact(bundlePath);
  if (existing) {
    if (existing.hash !== candidateHash || (existing.mode & 0o077) !== 0) {
      throw new InstallError("candidate-corrupt");
    }
  } else {
    await writeNew(bundlePath, bytes, candidateHash);
  }
  const manifest: Manifest = { version: 1, candidateHash, sourceRevision: revision };
  const existingManifest = await readRecord(manifestPath, "invalid-manifest");
  if (existingManifest) {
    if (manifestFrom(existingManifest).candidateHash !== candidateHash)
      throw new InstallError("candidate-conflict");
    if (JSON.stringify(manifestFrom(existingManifest)) !== JSON.stringify(manifest))
      await writeAtomic(manifestPath, `${JSON.stringify(manifest)}\n`, candidateHash);
  } else {
    await writeNew(manifestPath, `${JSON.stringify(manifest)}\n`, candidateHash);
  }
  const observed = await candidate(dir, candidateHash);
  return { hash: observed.artifact.hash, mode: observed.artifact.mode };
}

export async function buildCandidate(paths: InstallPaths): Promise<Record<string, unknown>> {
  const source = await validatedSource(paths.sourcePath);
  const bytes = await bundleSnapshot(source.text);
  if ((await sourceRevision(paths.sourcePath)) !== source.revision)
    throw new InstallError("stale-source");
  const saved = await saveCandidate(paths.candidateDir, bytes, source.revision);
  return {
    state: "built",
    sourceState: "validated",
    sourceRevision: source.revision,
    builtState: "hash-verified",
    candidateHash: saved.hash,
    candidateMode: saved.mode,
    installedState: "not-checked",
    finickyReload: "unverified",
    visibleRoute: "unverified",
  };
}

export async function previewInstall(
  paths: InstallPaths,
  candidateId: string,
): Promise<Record<string, unknown>> {
  const id = validHash(candidateId);
  const built = await candidate(paths.candidateDir, id);
  if ((await sourceRevision(paths.sourcePath)) !== built.manifest.sourceRevision) {
    throw new InstallError("stale-source");
  }
  const priorHash = (await readArtifact(paths.targetPath))?.hash ?? null;
  await stateDirectories(paths.stateDir);
  const preview: Preview = {
    version: 1,
    id: randomUUID(),
    sourcePath: paths.sourcePath,
    candidateDir: paths.candidateDir,
    targetPath: paths.targetPath,
    candidateHash: id,
    sourceRevision: built.manifest.sourceRevision,
    priorHash,
  };
  await writeNew(
    previewPath(paths.stateDir, preview.id),
    `${JSON.stringify(preview)}\n`,
    preview.id,
  );
  return {
    state: "previewed",
    previewId: preview.id,
    candidateHash: id,
    sourceState: "revision-checked",
    sourceRevision: preview.sourceRevision,
    builtState: "hash-verified",
    installedState: "hash-observed-only",
    observedTargetHash: priorHash,
    finickyReload: "unverified",
    visibleRoute: "unverified",
  };
}

export type BundleIdentity = Readonly<{
  sourceRevision: string | null;
  checkoutBuildHash: string | null;
  checkoutBuildRefusal: string | null;
  targetState: "absent" | "present" | "unreadable";
  targetHash: string | null;
  bytesMatchCheckoutBuild: boolean | null;
}>;

async function checkoutBuild(
  sourcePath: string,
): Promise<Pick<BundleIdentity, "sourceRevision" | "checkoutBuildHash" | "checkoutBuildRefusal">> {
  try {
    const source = await validatedSource(sourcePath);
    const bytes = await bundleSnapshot(source.text);
    return {
      sourceRevision: source.revision,
      checkoutBuildHash: hash(bytes),
      checkoutBuildRefusal: null,
    };
  } catch (error) {
    if (!(error instanceof InstallError)) throw error;
    return { sourceRevision: null, checkoutBuildHash: null, checkoutBuildRefusal: error.code };
  }
}

async function observedTarget(
  targetPath: string,
): Promise<Pick<BundleIdentity, "targetState" | "targetHash">> {
  try {
    const target = await readArtifact(targetPath);
    return target
      ? { targetState: "present", targetHash: target.hash }
      : { targetState: "absent", targetHash: null };
  } catch (error) {
    if (!(error instanceof InstallError)) throw error;
    return { targetState: "unreadable", targetHash: null };
  }
}

// Read-only: builds the checkout's bundle in memory, exactly as build would, and compares it with
// the target's bytes. It writes no candidate, preview, or state, and says nothing about Finicky
// reload or visible routing.
export async function observeBundleIdentity(
  paths: Pick<InstallPaths, "sourcePath" | "targetPath">,
): Promise<BundleIdentity> {
  const build = await checkoutBuild(paths.sourcePath);
  const target = await observedTarget(paths.targetPath);
  const comparable = build.checkoutBuildHash !== null && target.targetState === "present";
  return {
    ...build,
    ...target,
    bytesMatchCheckoutBuild: comparable ? target.targetHash === build.checkoutBuildHash : null,
  };
}

async function checkedApplyInputs(stateDir: string, preview: Preview) {
  if (await readArtifact(transactionPath(stateDir, preview.id)))
    throw new InstallError("preview-consumed");
  const built = await candidate(preview.candidateDir, preview.candidateHash);
  if (
    built.manifest.sourceRevision !== preview.sourceRevision ||
    (await sourceRevision(preview.sourcePath)) !== preview.sourceRevision
  )
    throw new InstallError("stale-source");
  const prior = await readArtifact(preview.targetPath);
  if ((prior?.hash ?? null) !== preview.priorHash) throw new InstallError("stale-target");
  const active = await activeState(stateDir);
  const previousTransactionId =
    active?.targetHash === preview.priorHash ? active.transactionId : null;
  return { built, prior, previousTransactionId };
}

async function preserveBackup(
  stateDir: string,
  preview: Preview,
  prior: Artifact | null,
  readBackup: BackupReadback,
): Promise<BackupFingerprint | null> {
  if (!prior) return null;
  const path = backupPath(stateDir, preview.id);
  try {
    await writeNew(path, prior.bytes, preview.id);
  } catch (error) {
    if (isCode(error, "EEXIST")) throw new InstallError("backup-collision");
    throw error;
  }
  try {
    const observed = await readBackup(path);
    if (!observed || observed.hash !== prior.hash || observed.mode !== 0o600)
      throw new InstallError("backup-mismatch");
    return observed;
  } catch (error) {
    try {
      await unlink(path);
      await syncDirectory(dirname(path));
    } catch {
      throw new InstallError("recovery-required");
    }
    throw error;
  }
}

const defaultBackupReadback: BackupReadback = async (path) => {
  const artifact = await readArtifact(path);
  return artifact ? { hash: artifact.hash, mode: artifact.mode } : null;
};

export async function applyInstall(
  stateDir: string,
  previewId: string,
  readBackup: BackupReadback = defaultBackupReadback,
): Promise<Record<string, unknown>> {
  await stateDirectories(stateDir);
  const preview = await loadPreview(stateDir, validId(previewId));
  await acquireLock(stateDir, {
    pid: process.pid,
    previewId: preview.id,
    targetPath: preview.targetPath,
    operation: "apply",
  });
  let prepared = false;
  let keepLock = false;
  try {
    const { built, prior, previousTransactionId } = await checkedApplyInputs(stateDir, preview);
    const backup = await preserveBackup(stateDir, preview, prior, readBackup);
    const transaction: Transaction = {
      version: 1,
      id: preview.id,
      targetPath: preview.targetPath,
      candidateHash: preview.candidateHash,
      sourceRevision: preview.sourceRevision,
      priorHash: preview.priorHash,
      previousTransactionId,
      phase: "prepared",
    };
    await storeTransaction(stateDir, transaction);
    prepared = true;
    const installed = await replaceTarget(
      preview.targetPath,
      built.artifact.bytes,
      preview.priorHash,
      preview.id,
    );
    await storeTransaction(stateDir, { ...transaction, phase: "installed" });
    await storeActive(
      stateDir,
      { transactionId: preview.id, targetHash: installed.hash },
      preview.id,
    );
    return {
      state: "installed-bytes-verified",
      transactionId: preview.id,
      sourceState: "revision-rechecked",
      sourceRevision: preview.sourceRevision,
      builtState: "hash-verified",
      candidateHash: preview.candidateHash,
      priorHash: preview.priorHash,
      backupHash: backup?.hash ?? null,
      installedState: "bytes-verified",
      observedInstalledHash: installed.hash,
      installedMode: installed.mode,
      backupMode: backup?.mode ?? null,
      finickyReload: "unverified",
      visibleRoute: "unverified",
    };
  } catch (error) {
    if (prepared || (error instanceof InstallError && error.code === "recovery-required")) {
      keepLock = true;
      throw new InstallError("recovery-required");
    }
    throw error;
  } finally {
    if (!keepLock) await releaseLock(stateDir);
  }
}

export async function verifyInstall(
  stateDir: string,
  transactionId: string,
): Promise<Record<string, unknown>> {
  const transaction = await loadTransaction(stateDir, validId(transactionId));
  const observed = await readArtifact(transaction.targetPath);
  const active = await activeState(stateDir);
  const byteIdentity =
    transaction.phase === "installed" &&
    active?.transactionId === transaction.id &&
    observed?.hash === transaction.candidateHash;
  return {
    state: byteIdentity ? "installed-bytes-verified" : "unknown",
    transactionId: transaction.id,
    sourceState: "not-checked",
    sourceRevision: transaction.sourceRevision,
    builtState: "recorded-hash-only",
    installedState: byteIdentity ? "bytes-verified" : "unknown",
    expectedHash: transaction.candidateHash,
    observedHash: observed?.hash ?? null,
    byteIdentity,
    finickyReload: "unverified",
    visibleRoute: "unverified",
  };
}

async function checkedRollback(stateDir: string, transaction: Transaction): Promise<Artifact> {
  if (transaction.phase !== "installed" || !transaction.priorHash)
    throw new InstallError("rollback-unavailable");
  const active = await activeState(stateDir);
  if (active?.transactionId !== transaction.id || active.targetHash !== transaction.candidateHash)
    throw new InstallError("stale-transaction");
  const target = await readArtifact(transaction.targetPath);
  if (target?.hash !== transaction.candidateHash) throw new InstallError("stale-target");
  const backup = await readArtifact(backupPath(stateDir, transaction.id));
  if (!backup || backup.hash !== transaction.priorHash || backup.mode !== 0o600)
    throw new InstallError("backup-mismatch");
  return backup;
}

export async function rollbackInstall(
  stateDir: string,
  transactionId: string,
): Promise<Record<string, unknown>> {
  await stateDirectories(stateDir);
  const transaction = await loadTransaction(stateDir, validId(transactionId));
  await acquireLock(stateDir, {
    pid: process.pid,
    previewId: transaction.id,
    targetPath: transaction.targetPath,
    operation: "rollback",
  });
  let replacementStarted = false;
  let keepLock = false;
  try {
    const backup = await checkedRollback(stateDir, transaction);
    replacementStarted = true;
    const restored = await replaceTarget(
      transaction.targetPath,
      backup.bytes,
      transaction.candidateHash,
      transaction.id,
    );
    await storeTransaction(stateDir, { ...transaction, phase: "restored" });
    await storeActive(
      stateDir,
      {
        transactionId: transaction.previousTransactionId,
        targetHash: restored.hash,
      },
      transaction.id,
    );
    return {
      state: "restored",
      transactionId: transaction.id,
      sourceState: "not-checked",
      sourceRevision: transaction.sourceRevision,
      builtState: "recorded-hash-only",
      installedState: "prior-bytes-verified",
      restoredHash: restored.hash,
      restoredMode: restored.mode,
      finickyReload: "unverified",
      visibleRoute: "unverified",
    };
  } catch (error) {
    if (replacementStarted) {
      keepLock = true;
      throw new InstallError("recovery-required");
    }
    throw error;
  } finally {
    if (!keepLock) await releaseLock(stateDir);
  }
}

function ownerAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isCode(error, "ESRCH")) return false;
    return true;
  }
}

type RecoveryObservation = Readonly<{
  lock: Lock;
  preview: Preview;
  transaction: Transaction | null;
  observedHash: string | null;
  state: "unchanged" | "installed-bytes-observed" | "prior-bytes-observed" | "unknown";
  ownedTemps: readonly string[];
  backupCollision: boolean;
}>;

async function ownedTemps(stateDir: string, lock: Lock): Promise<string[]> {
  const id = lock.previewId;
  const suffix = "[a-f0-9-]{36}\\.tmp";
  const places = [
    { dir: dirname(lock.targetPath), pattern: new RegExp(`^\\.finicky-install-${id}-${suffix}$`) },
    { dir: stateDir, pattern: new RegExp(`^(?:lock|active\\.json)\\.${id}\\.${suffix}$`) },
    { dir: join(stateDir, "previews"), pattern: new RegExp(`^${id}\\.json\\.${id}\\.${suffix}$`) },
    {
      dir: join(stateDir, "transactions"),
      pattern: new RegExp(`^${id}\\.json\\.${id}\\.${suffix}$`),
    },
    { dir: join(stateDir, "backups"), pattern: new RegExp(`^${id}\\.js\\.${id}\\.${suffix}$`) },
  ];
  const found: string[] = [];
  for (const place of places) {
    const names = await readdir(place.dir).catch((error: unknown) => {
      if (isMissing(error)) return [];
      throw error;
    });
    for (const name of names) {
      if (!place.pattern.test(name)) continue;
      const path = join(place.dir, name);
      const info = await lstat(path);
      if (unsafeTemp(info)) throw new InstallError("unsafe-temporary-artifact");
      found.push(path);
    }
  }
  return found;
}

async function observeRecovery(stateDir: string): Promise<RecoveryObservation | null> {
  try {
    const info = await lstat(stateDir);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0)
      throw new InstallError("unsafe-state-mode");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const lockValue = await readRecord(join(stateDir, "lock"), "invalid-lock");
  if (!lockValue) return null;
  const lock = lockFrom(lockValue);
  if (ownerAlive(lock.pid)) throw new InstallError("transaction-active");
  const preview = await loadPreview(stateDir, lock.previewId);
  if (preview.targetPath !== lock.targetPath) throw new InstallError("invalid-lock");
  const value = await readRecord(transactionPath(stateDir, lock.previewId), "invalid-transaction");
  const transaction = value ? transactionFrom(value) : null;
  const observedHash = (await readArtifact(lock.targetPath))?.hash ?? null;
  const state = recoveryState(transaction, preview, observedHash);
  const temps = await ownedTemps(stateDir, lock);
  const backupCollision =
    !transaction && !!(await readArtifact(backupPath(stateDir, lock.previewId)));
  return { lock, preview, transaction, observedHash, state, ownedTemps: temps, backupCollision };
}

function recoveryState(
  transaction: Transaction | null,
  preview: Preview,
  observedHash: string | null,
): RecoveryObservation["state"] {
  if (!transaction) return observedHash === preview.priorHash ? "unchanged" : "unknown";
  if (observedHash === transaction.candidateHash) return "installed-bytes-observed";
  if (observedHash === transaction.priorHash) return "prior-bytes-observed";
  return "unknown";
}

function recoveredPhase(observation: RecoveryObservation): Transaction["phase"] {
  if (observation.state === "installed-bytes-observed") return "installed";
  if (observation.state === "prior-bytes-observed")
    return observation.lock.operation === "rollback" ? "restored" : "aborted";
  return "unknown";
}

async function reconcileRecovery(
  stateDir: string,
  observation: RecoveryObservation,
): Promise<void> {
  const { transaction, observedHash, lock } = observation;
  if (!transaction) {
    if (observation.state === "unknown")
      await storeActive(
        stateDir,
        { transactionId: null, targetHash: observedHash },
        lock.previewId,
      );
    return;
  }
  const phase = recoveredPhase(observation);
  await storeTransaction(stateDir, { ...transaction, phase });
  if (phase === "installed")
    await storeActive(
      stateDir,
      { transactionId: transaction.id, targetHash: transaction.candidateHash },
      lock.previewId,
    );
  if (phase === "restored")
    await storeActive(
      stateDir,
      { transactionId: transaction.previousTransactionId, targetHash: transaction.priorHash },
      lock.previewId,
    );
  if (phase === "unknown")
    await storeActive(stateDir, { transactionId: null, targetHash: observedHash }, lock.previewId);
}

async function clearOwnedArtifacts(
  stateDir: string,
  observation: RecoveryObservation,
): Promise<void> {
  if (observation.backupCollision) {
    const backup = await readArtifact(backupPath(stateDir, observation.lock.previewId));
    if (!backup || backup.hash !== observation.preview.priorHash || backup.mode !== 0o600)
      throw new InstallError("backup-mismatch");
    await unlink(backupPath(stateDir, observation.lock.previewId));
    await syncDirectory(join(stateDir, "backups"));
  }
  for (const path of observation.ownedTemps) await removeOwnedTemp(path);
}

function unsafeTemp(info: Stats): boolean {
  return !info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid?.();
}

async function removeOwnedTemp(path: string): Promise<void> {
  if (unsafeTemp(await lstat(path))) throw new InstallError("unsafe-temporary-artifact");
  await unlink(path);
  await syncDirectory(dirname(path));
}

const unlinkedLockPattern = /^lock\.([a-f0-9-]{36})\.[a-f0-9-]{36}\.tmp$/;
type UnlinkedLock = Readonly<{ path: string; observedHash: string | null }>;

// A kill after the lock temporary is written but before it is linked leaves no lock, so that
// operation wrote no target, backup or record. Only a live named owner blocks removal. An empty
// or partial record usually means its writer died mid-write; a live writer between open and write
// looks the same, and removing its temporary makes its link fail before any lock or target effect.
async function unlinkedLocks(stateDir: string): Promise<UnlinkedLock[]> {
  const names = await readdir(stateDir).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const found: UnlinkedLock[] = [];
  for (const name of names.sort()) {
    const id = unlinkedLockPattern.exec(name)?.[1];
    if (!id) continue;
    const lock = await unlinkedLock(stateDir, name, id);
    if (lock) found.push(lock);
  }
  return found;
}

async function unlinkedLock(
  stateDir: string,
  name: string,
  id: string,
): Promise<UnlinkedLock | null> {
  const path = join(stateDir, name);
  const info = await lstat(path).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (!info) return null;
  if (unsafeTemp(info)) throw new InstallError("unsafe-temporary-artifact");
  const record = await unlinkedLockRecord(path);
  if (record && ownerAlive(record.pid)) throw new InstallError("transaction-active");
  // Apply and rollback both name the preview ID, so its preview names the target at risk.
  const preview = await loadPreview(stateDir, id);
  if (record && (record.previewId !== id || record.targetPath !== preview.targetPath))
    throw new InstallError("invalid-lock");
  return { path, observedHash: (await readArtifact(preview.targetPath))?.hash ?? null };
}

async function unlinkedLockRecord(path: string): Promise<Lock | null> {
  const artifact = await readArtifact(path);
  if (!artifact) return null;
  try {
    return lockFrom(parseRecord(artifact.bytes, "invalid-lock"));
  } catch (error) {
    if (error instanceof InstallError) return null;
    throw error;
  }
}

async function recoverUnlinkedLocks(
  stateDir: string,
  expectedTargetHash: string | null | undefined,
): Promise<Record<string, unknown> | null> {
  const locks = await unlinkedLocks(stateDir);
  const first = locks[0];
  if (!first) return null;
  // One acknowledgement covers every unlinked temporary whose target shows the same hash.
  const group = locks.filter((lock) => lock.observedHash === first.observedHash);
  const observed = {
    observedHash: first.observedHash,
    lockPresent: false,
    transactionId: null,
    remainingUnlinkedLockTemporaryCount: locks.length - group.length,
    sourceState: "not-checked",
    builtState: "not-checked",
    installedState: "hash-observed-only",
    finickyReload: "unverified",
    visibleRoute: "unverified",
  };
  if (expectedTargetHash === undefined)
    return { state: "lock-not-acquired", unlinkedLockTemporaryCount: group.length, ...observed };
  if (expectedTargetHash !== null) validHash(expectedTargetHash);
  if (first.observedHash !== expectedTargetHash) throw new InstallError("stale-target");
  for (const lock of group) await removeOwnedTemp(lock.path);
  return { state: "recovered", clearedTemporaryArtifactCount: group.length, ...observed };
}

export async function recoverInstall(
  stateDir: string,
  expectedTargetHash?: string | null,
): Promise<Record<string, unknown>> {
  const observation = await observeRecovery(stateDir);
  if (!observation) {
    const unlinked = await recoverUnlinkedLocks(stateDir, expectedTargetHash);
    if (unlinked) return unlinked;
    if (expectedTargetHash !== undefined) throw new InstallError("no-interruption");
    return {
      state: "no-interruption",
      lockPresent: false,
      sourceState: "not-checked",
      builtState: "not-checked",
      installedState: "not-checked",
      finickyReload: "unverified",
      visibleRoute: "unverified",
    };
  }
  if (expectedTargetHash === undefined) {
    return {
      state: observation.state,
      lockPresent: true,
      observedHash: observation.observedHash,
      transactionId: observation.lock.previewId,
      ownerAlive: false,
      ownedTemporaryArtifactCount: observation.ownedTemps.length,
      backupCollision: observation.backupCollision,
      sourceState: "not-checked",
      sourceRevision: observation.preview.sourceRevision,
      builtState: "recorded-hash-only",
      installedState: observation.state,
      finickyReload: "unverified",
      visibleRoute: "unverified",
    };
  }
  if (expectedTargetHash !== null) validHash(expectedTargetHash);
  if (observation.observedHash !== expectedTargetHash) throw new InstallError("stale-target");
  await clearOwnedArtifacts(stateDir, observation);
  await reconcileRecovery(stateDir, observation);
  await releaseLock(stateDir);
  return {
    state: observation.state === "unknown" ? "unknown" : "recovered",
    observedHash: observation.observedHash,
    transactionId: observation.lock.previewId,
    lockPresent: false,
    clearedTemporaryArtifactCount: observation.ownedTemps.length,
    clearedBackupCollision: observation.backupCollision,
    sourceState: "not-checked",
    sourceRevision: observation.preview.sourceRevision,
    builtState: "recorded-hash-only",
    installedState: observation.state,
    finickyReload: "unverified",
    visibleRoute: "unverified",
  };
}
