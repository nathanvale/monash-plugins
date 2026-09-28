import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureInventory } from "../tests/browser-routing/fixtures.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { validateFixtureInventory } from "./rule-management.ts";

const sourceDefault = fileURLToPath(new URL("./rules.v1.json", import.meta.url));
const entrypoint = fileURLToPath(new URL("./finicky.config.ts", import.meta.url));
const candidateDefault = fileURLToPath(new URL("../dist/finicky-candidates/", import.meta.url));
const stateDefault = join(homedir(), ".local", "state", "monash-tools", "finicky-install");
const targetDefault = join(homedir(), ".finicky.js");
const hashPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9-]{36}$/;

export class InstallError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type Artifact = Readonly<{ bytes: Uint8Array; hash: string; mode: number }>;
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
  const sourcePath = pathField(input.sourcePath, sourceDefault);
  const candidateDir = pathField(input.candidateDir, candidateDefault);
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

function pathField(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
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

async function writeNew(path: string, bytes: Uint8Array | string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeSynced(temporary, bytes);
    await link(temporary, path);
    await syncDirectory(dirname(path));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function writeAtomic(path: string, bytes: Uint8Array | string): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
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

async function storeActive(stateDir: string, active: Active): Promise<void> {
  await writeAtomic(join(stateDir, "active.json"), `${JSON.stringify(active)}\n`);
}

async function storeTransaction(stateDir: string, transaction: Transaction): Promise<void> {
  await writeAtomic(transactionPath(stateDir, transaction.id), `${JSON.stringify(transaction)}\n`);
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
    await writeNew(join(stateDir, "lock"), `${JSON.stringify(lock)}\n`);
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
): Promise<string> {
  const temporary = join(dirname(path), `.finicky-install-${randomUUID()}.tmp`);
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
    return installed.hash;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export async function buildCandidate(paths: InstallPaths): Promise<Record<string, unknown>> {
  const source = await readArtifact(paths.sourcePath);
  if (!source) throw new InstallError("source-missing");
  const sourceText = new TextDecoder().decode(source.bytes);
  try {
    const document = parseRuleText(sourceText);
    validateFixtureInventory(document.rules, fixtureInventory);
  } catch (error) {
    if (error instanceof RuleDocumentError) throw new InstallError("invalid-rule-source");
    throw error;
  }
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
  if ((await sourceRevision(paths.sourcePath)) !== source.hash)
    throw new InstallError("stale-source");
  const output = built.outputs[0];
  if (!output) throw new InstallError("build-failed");
  const bytes = new Uint8Array(await output.arrayBuffer());
  const candidateHash = hash(bytes);
  await restrictedDirectory(paths.candidateDir);
  const bundlePath = join(paths.candidateDir, `${candidateHash}.js`);
  const manifestPath = join(paths.candidateDir, `${candidateHash}.manifest.json`);
  const existing = await readArtifact(bundlePath);
  if (existing) {
    if (existing.hash !== candidateHash || (existing.mode & 0o077) !== 0) {
      throw new InstallError("candidate-corrupt");
    }
  } else {
    await writeNew(bundlePath, bytes);
  }
  const manifest: Manifest = { version: 1, candidateHash, sourceRevision: source.hash };
  const existingManifest = await readRecord(manifestPath, "invalid-manifest");
  if (existingManifest) {
    if (manifestFrom(existingManifest).candidateHash !== candidateHash)
      throw new InstallError("candidate-conflict");
    if (JSON.stringify(manifestFrom(existingManifest)) !== JSON.stringify(manifest))
      await writeAtomic(manifestPath, `${JSON.stringify(manifest)}\n`);
  } else {
    await writeNew(manifestPath, `${JSON.stringify(manifest)}\n`);
  }
  return { state: "built", candidateHash, sourceRevision: source.hash, candidateMode: 0o600 };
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
  await writeNew(previewPath(paths.stateDir, preview.id), `${JSON.stringify(preview)}\n`);
  return {
    state: "previewed",
    previewId: preview.id,
    candidateHash: id,
    sourceRevision: preview.sourceRevision,
    observedTargetHash: priorHash,
  };
}

export async function applyInstall(
  stateDir: string,
  previewId: string,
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
    if (await readArtifact(transactionPath(stateDir, preview.id))) {
      throw new InstallError("preview-consumed");
    }
    const built = await candidate(preview.candidateDir, preview.candidateHash);
    if (
      built.manifest.sourceRevision !== preview.sourceRevision ||
      (await sourceRevision(preview.sourcePath)) !== preview.sourceRevision
    ) {
      throw new InstallError("stale-source");
    }
    const prior = await readArtifact(preview.targetPath);
    if ((prior?.hash ?? null) !== preview.priorHash) throw new InstallError("stale-target");
    const previousActive = await activeState(stateDir);
    const previousTransactionId =
      previousActive?.targetHash === preview.priorHash ? previousActive.transactionId : null;
    if (prior) {
      await writeNew(backupPath(stateDir, preview.id), prior.bytes);
      const backup = await readArtifact(backupPath(stateDir, preview.id));
      if (!backup || backup.hash !== prior.hash || backup.mode !== 0o600) {
        throw new InstallError("backup-mismatch");
      }
    }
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
    const installedHash = await replaceTarget(
      preview.targetPath,
      built.artifact.bytes,
      preview.priorHash,
    );
    await storeTransaction(stateDir, { ...transaction, phase: "installed" });
    await storeActive(stateDir, { transactionId: preview.id, targetHash: installedHash });
    return {
      state: "installed-bytes-verified",
      transactionId: preview.id,
      sourceRevision: preview.sourceRevision,
      candidateHash: preview.candidateHash,
      priorHash: preview.priorHash,
      backupHash: prior?.hash ?? null,
      observedInstalledHash: installedHash,
      installedMode: 0o600,
      backupMode: prior ? 0o600 : null,
    };
  } catch (error) {
    if (prepared) {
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
    expectedHash: transaction.candidateHash,
    observedHash: observed?.hash ?? null,
    byteIdentity,
    finickyReload: "unverified",
    visibleRoute: "unverified",
  };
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
    if (transaction.phase !== "installed" || !transaction.priorHash) {
      throw new InstallError("rollback-unavailable");
    }
    const active = await activeState(stateDir);
    if (
      active?.transactionId !== transaction.id ||
      active.targetHash !== transaction.candidateHash
    ) {
      throw new InstallError("stale-transaction");
    }
    const target = await readArtifact(transaction.targetPath);
    if (target?.hash !== transaction.candidateHash) throw new InstallError("stale-target");
    const backup = await readArtifact(backupPath(stateDir, transaction.id));
    if (!backup || backup.hash !== transaction.priorHash || backup.mode !== 0o600) {
      throw new InstallError("backup-mismatch");
    }
    replacementStarted = true;
    const restoredHash = await replaceTarget(
      transaction.targetPath,
      backup.bytes,
      transaction.candidateHash,
    );
    await storeTransaction(stateDir, { ...transaction, phase: "restored" });
    await storeActive(stateDir, {
      transactionId: transaction.previousTransactionId,
      targetHash: restoredHash,
    });
    return {
      state: "restored",
      transactionId: transaction.id,
      restoredHash,
      restoredMode: 0o600,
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

export async function recoverInstall(
  stateDir: string,
  expectedTargetHash?: string | null,
): Promise<Record<string, unknown>> {
  try {
    const info = await lstat(stateDir);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0)
      throw new InstallError("unsafe-state-mode");
  } catch (error) {
    if (!isMissing(error)) throw error;
    if (expectedTargetHash !== undefined) throw new InstallError("no-interruption");
    return { state: "no-interruption", lockPresent: false };
  }
  const lockValue = await readRecord(join(stateDir, "lock"), "invalid-lock");
  if (!lockValue) {
    if (expectedTargetHash !== undefined) throw new InstallError("no-interruption");
    return { state: "no-interruption", lockPresent: false };
  }
  const lock = lockFrom(lockValue);
  if (ownerAlive(lock.pid)) throw new InstallError("transaction-active");
  const preview = await loadPreview(stateDir, lock.previewId);
  if (preview.targetPath !== lock.targetPath) throw new InstallError("invalid-lock");
  const transactionValue = await readRecord(
    transactionPath(stateDir, lock.previewId),
    "invalid-transaction",
  );
  const transaction = transactionValue ? transactionFrom(transactionValue) : null;
  const observedHash = (await readArtifact(lock.targetPath))?.hash ?? null;
  let state: string;
  if (!transaction) state = observedHash === preview.priorHash ? "unchanged" : "unknown";
  else if (observedHash === transaction.candidateHash) state = "installed-bytes-observed";
  else if (observedHash === transaction.priorHash) state = "prior-bytes-observed";
  else state = "unknown";
  if (expectedTargetHash === undefined) {
    return {
      state,
      lockPresent: true,
      observedHash,
      transactionId: lock.previewId,
      ownerAlive: false,
    };
  }
  if (expectedTargetHash !== null) validHash(expectedTargetHash);
  if (observedHash !== expectedTargetHash) throw new InstallError("stale-target");
  if (transaction) {
    const phase =
      state === "installed-bytes-observed"
        ? "installed"
        : state === "prior-bytes-observed"
          ? lock.operation === "rollback"
            ? "restored"
            : "aborted"
          : "unknown";
    await storeTransaction(stateDir, { ...transaction, phase });
    if (phase === "installed") {
      await storeActive(stateDir, {
        transactionId: transaction.id,
        targetHash: transaction.candidateHash,
      });
    } else if (phase === "restored") {
      await storeActive(stateDir, {
        transactionId: transaction.previousTransactionId,
        targetHash: transaction.priorHash,
      });
    } else if (phase === "unknown") {
      await storeActive(stateDir, { transactionId: null, targetHash: observedHash });
    }
  } else if (state === "unknown") {
    await storeActive(stateDir, { transactionId: null, targetHash: observedHash });
  }
  await releaseLock(stateDir);
  return {
    state: state === "unknown" ? "unknown" : "recovered",
    observedHash,
    transactionId: lock.previewId,
    lockPresent: false,
  };
}
