import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyInstall, InstallError } from "../../browser-routing/finicky-installation.ts";

const script = fileURLToPath(new URL("../../browser-routing/finicky-install.ts", import.meta.url));
const approvedSource = fileURLToPath(
  new URL("../../browser-routing/rules.v1.json", import.meta.url),
);
const liveTarget = join(homedir(), ".finicky.js");
const temporaryDirectories: string[] = [];
const priorBytes = Buffer.from("// independent prior installation\n");
const initialSourceHash = digest(await readFile(approvedSource));
const initialLiveTargetHash = await optionalDigest(liveTarget);

afterEach(async () => {
  for (const path of temporaryDirectories.splice(0)) {
    await rm(path, { recursive: true, force: true });
  }
});

afterAll(async () => {
  expect(digest(await readFile(approvedSource))).toBe(initialSourceHash);
  expect(await optionalDigest(liveTarget)).toBe(initialLiveTargetHash);
});

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function optionalDigest(path: string): Promise<string | null> {
  const bytes = await readFile(path).catch(() => null);
  return bytes ? digest(bytes) : null;
}

function jsonRecord(text: string, label: "machine" | "private-source" | "transaction") {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} JSON is invalid`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${label} JSON is not an object`);
  }
  return parsed as Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Machine result is not an object");
  }
  return value as Record<string, unknown>;
}

function same(actual: unknown, expected: unknown): void {
  expect(actual === expected).toBe(true);
}

function ruleDocument(text: string): { rules: Record<string, unknown>[] } {
  const document = jsonRecord(text, "private-source");
  if (!Array.isArray(document.rules)) throw new Error("Private rules array is missing");
  return { rules: document.rules.map(record) };
}

async function fixture() {
  const folder = await mkdtemp(resolve(tmpdir(), "finicky-install-process-"));
  temporaryDirectories.push(folder);
  await chmod(folder, 0o700);
  const sourcePath = join(folder, "rules.v1.json");
  const candidateDir = join(folder, "candidates");
  const targetDirectory = join(folder, "target");
  const targetPath = join(targetDirectory, ".finicky.js");
  const stateDir = join(folder, "state");
  await mkdir(targetDirectory, { mode: 0o700 });
  await copyFile(approvedSource, sourcePath);
  await chmod(sourcePath, 0o600);
  await writeFile(targetPath, priorBytes, { mode: 0o600 });
  return { folder, sourcePath, candidateDir, targetDirectory, targetPath, stateDir };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type ProcessResult = Readonly<{
  exitCode: number;
  stdout: string;
  stderr: string;
  data: Record<string, unknown>;
  causeCode: string;
  effectClass: string;
}>;

async function run(command: string, input: Record<string, unknown>): Promise<ProcessResult> {
  const child = Bun.spawn([process.execPath, "run", script, command, "--request", "-", "--json"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(JSON.stringify(input));
  child.stdin.end();
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const parsed = jsonRecord(stdout, "machine");
  const result = record(parsed.result);
  same(parsed.envelopeVersion, 2);
  same(parsed.contractVersion, "2.0.0");
  expect(stdout.trim().split("\n").length).toBe(1);
  expect(stderr.length).toBe(0);
  return {
    exitCode,
    stdout,
    stderr,
    data: result.data === null ? {} : record(result.data),
    causeCode: String(result.causeCode),
    effectClass: String(result.effectClass),
  };
}

function success(result: ProcessResult): Record<string, unknown> {
  expect(result.exitCode).toBe(0);
  expect(result.causeCode.startsWith("SUCCESS_")).toBe(true);
  return result.data;
}

function refusal(result: ProcessResult, code: string, exitCode = 3): void {
  same(result.exitCode, exitCode);
  same(result.causeCode, code);
}

async function build(f: Fixture) {
  const result = success(
    await run("build", { sourcePath: f.sourcePath, candidateDir: f.candidateDir }),
  );
  const candidateHash = String(result.candidateHash);
  const sourceRevision = digest(await readFile(f.sourcePath));
  const candidatePath = join(f.candidateDir, `${candidateHash}.js`);
  same(result.sourceRevision, sourceRevision);
  expect(candidateHash).toBe(digest(await readFile(candidatePath)));
  expect((await stat(candidatePath)).mode & 0o777).toBe(0o600);
  same(result.candidateMode, (await stat(candidatePath)).mode & 0o777);
  expect((await stat(f.candidateDir)).mode & 0o777).toBe(0o700);
  return { candidateHash, sourceRevision, candidatePath };
}

async function preview(f: Fixture, candidateHash: string) {
  return success(await run("preview", { ...f, candidateId: candidateHash }));
}

async function apply(f: Fixture, previewId: unknown) {
  return run("apply", { stateDir: f.stateDir, previewId });
}

describe("guarded Finicky install process using only a temporary target", () => {
  test("build, preview, apply, verify, and rollback preserve exact bytes and distinct proof states", async () => {
    const f = await fixture();
    const built = await build(f);
    const sourceBefore = digest(await readFile(f.sourcePath));
    const candidateBefore = digest(await readFile(built.candidatePath));
    const targetBefore = digest(await readFile(f.targetPath));
    const viewed = await preview(f, built.candidateHash);
    same(viewed.sourceRevision, built.sourceRevision);
    same(viewed.candidateHash, built.candidateHash);
    same(viewed.observedTargetHash, digest(priorBytes));
    expect(digest(await readFile(f.sourcePath))).toBe(sourceBefore);
    expect(digest(await readFile(built.candidatePath))).toBe(candidateBefore);
    expect(digest(await readFile(f.targetPath))).toBe(targetBefore);
    expect(
      (await stat(join(f.stateDir, "previews", `${String(viewed.previewId)}.json`))).mode & 0o777,
    ).toBe(0o600);

    const installed = success(await apply(f, viewed.previewId));
    const transactionId = String(installed.transactionId);
    const backupPath = join(f.stateDir, "backups", `${transactionId}.js`);
    expect(digest(await readFile(f.targetPath))).toBe(built.candidateHash);
    expect(digest(await readFile(backupPath))).toBe(digest(priorBytes));
    same(installed.observedInstalledHash, built.candidateHash);
    same(installed.backupHash, digest(priorBytes));
    same(installed.sourceState, "revision-rechecked");
    same(installed.builtState, "hash-verified");
    same(installed.installedState, "bytes-verified");
    same(installed.finickyReload, "unverified");
    same(installed.visibleRoute, "unverified");
    expect((await stat(f.targetPath)).mode & 0o777).toBe(0o600);
    expect((await stat(backupPath)).mode & 0o777).toBe(0o600);
    expect(
      (await stat(join(f.stateDir, "transactions", `${transactionId}.json`))).mode & 0o777,
    ).toBe(0o600);
    expect((await stat(join(f.stateDir, "active.json"))).mode & 0o777).toBe(0o600);
    expect((await stat(f.stateDir)).mode & 0o777).toBe(0o700);

    const verified = success(await run("verify", { stateDir: f.stateDir, transactionId }));
    expect(verified.byteIdentity).toBe(true);
    same(verified.finickyReload, "unverified");
    same(verified.visibleRoute, "unverified");

    const restored = success(await run("rollback", { stateDir: f.stateDir, transactionId }));
    same(restored.state, "restored");
    same(restored.restoredHash, digest(priorBytes));
    expect(digest(await readFile(f.targetPath))).toBe(digest(priorBytes));
    expect((await stat(f.targetPath)).mode & 0o777).toBe(0o600);
    refusal(await run("rollback", { stateDir: f.stateDir, transactionId }), "rollback-unavailable");
    expect(digest(await readFile(f.sourcePath))).toBe(sourceBefore);
  });

  test("source, candidate, and installed-target changes refuse a stale preview", async () => {
    const f = await fixture();
    const built = await build(f);
    const source = await readFile(f.sourcePath);
    await writeFile(f.sourcePath, new Uint8Array([...source, 10]));
    refusal(await run("preview", { ...f, candidateId: built.candidateHash }), "stale-source");
    await writeFile(f.sourcePath, source);

    const viewed = await preview(f, built.candidateHash);
    await writeFile(f.targetPath, "// changed after preview\n");
    refusal(await apply(f, viewed.previewId), "stale-target");
    expect(digest(await readFile(f.targetPath))).toBe(
      digest(Buffer.from("// changed after preview\n")),
    );
    await writeFile(f.targetPath, priorBytes);

    await writeFile(built.candidatePath, "// tampered candidate\n");
    refusal(await apply(f, viewed.previewId), "candidate-corrupt");
    expect(digest(await readFile(f.targetPath))).toBe(digest(priorBytes));
  });

  test("apply rechecks source after preview before writing a backup or target", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const source = await readFile(f.sourcePath);
    await writeFile(f.sourcePath, new Uint8Array([...source, 10]));
    refusal(await apply(f, viewed.previewId), "stale-source");
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    same((await readdir(join(f.stateDir, "backups"))).length, 0);
  });

  test("backup readback mismatch refuses before target replacement", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    let observedCode: string | null = null;
    try {
      await applyInstall(f.stateDir, String(viewed.previewId), async () => ({
        hash: built.candidateHash,
        mode: 0o600,
      }));
    } catch (error) {
      observedCode = error instanceof InstallError ? error.code : null;
    }
    same(observedCode, "backup-mismatch");
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    const backupPath = join(f.stateDir, "backups", `${String(viewed.previewId)}.js`);
    same(await stat(backupPath).catch(() => null), null);
    let thrown = false;
    try {
      await applyInstall(f.stateDir, String(viewed.previewId), async () => {
        throw new Error("injected-readback-failure");
      });
    } catch {
      thrown = true;
    }
    same(thrown, true);
    same(await stat(backupPath).catch(() => null), null);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    success(await apply(f, viewed.previewId));
  });

  test("build refuses invalid copied rules before creating a candidate", async () => {
    const f = await fixture();
    await writeFile(f.sourcePath, '{"schemaVersion":2,"rules":[]}\n');
    refusal(
      await run("build", { sourcePath: f.sourcePath, candidateDir: f.candidateDir }),
      "invalid-rule-source",
    );
    expect(digest(await readFile(f.targetPath))).toBe(digest(priorBytes));
    expect(await stat(f.candidateDir).catch(() => null)).toBeNull();
  });

  test("a corrupted backup or unknown newer target blocks rollback", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const installed = success(await apply(f, viewed.previewId));
    const transactionId = String(installed.transactionId);
    const candidateHash = digest(await readFile(f.targetPath));
    const backupPath = join(f.stateDir, "backups", `${transactionId}.js`);
    await writeFile(backupPath, "// damaged backup\n");
    refusal(await run("rollback", { stateDir: f.stateDir, transactionId }), "backup-mismatch");
    expect(digest(await readFile(f.targetPath))).toBe(candidateHash);
    await writeFile(backupPath, priorBytes);

    const unknownBytes = Buffer.from("// unknown newer installation\n");
    await writeFile(f.targetPath, unknownBytes);
    refusal(await run("rollback", { stateDir: f.stateDir, transactionId }), "stale-target");
    const verified = success(await run("verify", { stateDir: f.stateDir, transactionId }));
    expect(verified.byteIdentity).toBe(false);
    same(verified.state, "unknown");
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: 999_999_999, previewId: transactionId, targetPath: f.targetPath, operation: "rollback" })}\n`,
      { mode: 0o600 },
    );
    const observed = success(await run("recover", { stateDir: f.stateDir }));
    same(observed.state, "unknown");
    const acknowledged = success(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(unknownBytes) }),
    );
    same(acknowledged.state, "unknown");
    expect(digest(await readFile(f.targetPath))).toBe(digest(unknownBytes));
  });

  test("one preview can install once and a missing prior target cannot be rolled back", async () => {
    const f = await fixture();
    await rm(f.targetPath);
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    expect(viewed.observedTargetHash).toBeNull();
    const installed = success(await apply(f, viewed.previewId));
    expect(installed.priorHash).toBeNull();
    expect(installed.backupHash).toBeNull();
    refusal(await apply(f, viewed.previewId), "preview-consumed");
    refusal(
      await run("rollback", { stateDir: f.stateDir, transactionId: installed.transactionId }),
      "rollback-unavailable",
    );
    expect((await stat(f.targetPath)).mode & 0o777).toBe(0o600);
  });

  test("concurrent apply attempts produce one installation", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const attempts = await Promise.all([apply(f, viewed.previewId), apply(f, viewed.previewId)]);
    expect(attempts.filter((item) => item.exitCode === 0)).toHaveLength(1);
    const refused = attempts.find((item) => item.exitCode !== 0);
    if (!refused) throw new Error("One concurrent attempt must refuse");
    expect(["transaction-locked", "preview-consumed"].includes(refused.causeCode)).toBe(true);
    expect(digest(await readFile(f.targetPath))).toBe(built.candidateHash);
  });

  test("a failed replacement keeps a recoverable lock and the prior installation", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    await chmod(f.targetDirectory, 0o500);
    try {
      refusal(await apply(f, viewed.previewId), "recovery-required");
      expect(digest(await readFile(f.targetPath))).toBe(digest(priorBytes));
      const observed = success(await run("recover", { stateDir: f.stateDir }));
      same(observed.state, "prior-bytes-observed");
      expect(observed.lockPresent).toBe(true);
      const resolved = success(
        await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      );
      same(resolved.state, "recovered");
      expect(resolved.lockPresent).toBe(false);
      refusal(await apply(f, viewed.previewId), "preview-consumed");
    } finally {
      await chmod(f.targetDirectory, 0o700);
    }
  });

  test("interrupted apply and rollback resolve only after observing the exact target hash", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const installed = success(await apply(f, viewed.previewId));
    const transactionId = String(installed.transactionId);
    const transactionPath = join(f.stateDir, "transactions", `${transactionId}.json`);
    const transaction = jsonRecord(await readFile(transactionPath, "utf8"), "transaction");
    await writeFile(transactionPath, `${JSON.stringify({ ...transaction, phase: "prepared" })}\n`);
    const deadPid = 999_999_999;
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: deadPid, previewId: transactionId, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    const observed = success(await run("recover", { stateDir: f.stateDir }));
    same(observed.state, "installed-bytes-observed");
    refusal(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      "stale-target",
    );
    const recovered = success(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: built.candidateHash }),
    );
    same(recovered.state, "recovered");
    expect((await run("verify", { stateDir: f.stateDir, transactionId })).data.byteIdentity).toBe(
      true,
    );

    await writeFile(f.targetPath, priorBytes);
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: deadPid, previewId: transactionId, targetPath: f.targetPath, operation: "rollback" })}\n`,
      { mode: 0o600 },
    );
    const rollbackObserved = success(await run("recover", { stateDir: f.stateDir }));
    same(rollbackObserved.state, "prior-bytes-observed");
    success(await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }));
    expect((await run("verify", { stateDir: f.stateDir, transactionId })).data.byteIdentity).toBe(
      false,
    );
    expect(digest(await readFile(f.targetPath))).toBe(digest(priorBytes));
  });

  test("dead-lock recovery clears only owned temporary artifacts and a verified pre-record backup", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const id = String(viewed.previewId);
    const temp = join(
      f.targetDirectory,
      `.finicky-install-${id}-11111111-1111-4111-8111-111111111111.tmp`,
    );
    const unrelated = join(f.targetDirectory, ".finicky-install-unrelated.tmp");
    const backup = join(f.stateDir, "backups", `${id}.js`);
    await writeFile(temp, priorBytes, { mode: 0o600 });
    await writeFile(unrelated, priorBytes, { mode: 0o600 });
    await writeFile(backup, priorBytes, { mode: 0o600 });
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: 999_999_999, previewId: id, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    const observed = success(await run("recover", { stateDir: f.stateDir }));
    same(observed.ownedTemporaryArtifactCount, 1);
    same(observed.backupCollision, true);
    const resolveResult = await run("resolve", {
      stateDir: f.stateDir,
      expectedTargetHash: digest(priorBytes),
    });
    same(resolveResult.effectClass, "external");
    const resolved = success(resolveResult);
    same(resolved.clearedTemporaryArtifactCount, 1);
    same(resolved.clearedBackupCollision, true);
    same(await stat(temp).catch(() => null), null);
    same(await stat(backup).catch(() => null), null);
    expect((await stat(unrelated)).isFile()).toBe(true);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
  });

  test("resolve retains a tampered pre-record backup and dead lock", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const id = String(viewed.previewId);
    const backup = join(f.stateDir, "backups", `${id}.js`);
    const lock = join(f.stateDir, "lock");
    const tampered = Buffer.from("// tampered collision backup\n");
    await writeFile(backup, tampered, { mode: 0o600 });
    await writeFile(
      lock,
      `${JSON.stringify({ pid: 999_999_999, previewId: id, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    same(success(await run("recover", { stateDir: f.stateDir })).backupCollision, true);
    refusal(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      "backup-mismatch",
    );
    same(digest(await readFile(backup)), digest(tampered));
    expect((await stat(lock)).isFile()).toBe(true);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    await writeFile(backup, priorBytes, { mode: 0o600 });
    success(await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }));
    same(await stat(backup).catch(() => null), null);
  });

  test("recover refuses an owned temp with unsafe mode and retains it", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const id = String(viewed.previewId);
    const temp = join(
      f.targetDirectory,
      `.finicky-install-${id}-11111111-1111-4111-8111-111111111111.tmp`,
    );
    const lock = join(f.stateDir, "lock");
    await writeFile(temp, priorBytes, { mode: 0o644 });
    await writeFile(
      lock,
      `${JSON.stringify({ pid: 999_999_999, previewId: id, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    refusal(await run("recover", { stateDir: f.stateDir }), "unsafe-temporary-artifact");
    same((await stat(temp)).mode & 0o777, 0o644);
    expect((await stat(lock)).isFile()).toBe(true);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    await chmod(temp, 0o600);
    same(success(await run("recover", { stateDir: f.stateDir })).ownedTemporaryArtifactCount, 1);
    success(await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }));
    same(await stat(temp).catch(() => null), null);
  });

  // Wrong behaviour caught: a kill between writing the lock temporary and linking it leaves an
  // orphan that recover reports as no interruption and nothing ever clears.
  test("a lock temporary left before its lock was linked is reported, then cleared by resolve", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const id = String(viewed.previewId);
    const written = join(f.stateDir, `lock.${id}.11111111-1111-4111-8111-111111111111.tmp`);
    const empty = join(f.stateDir, `lock.${id}.22222222-2222-4222-8222-222222222222.tmp`);
    const unrelated = join(f.stateDir, "lock.unrelated.tmp");
    await writeFile(
      written,
      `${JSON.stringify({ pid: 999_999_999, previewId: id, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    await writeFile(empty, "", { mode: 0o600 });
    await writeFile(unrelated, "", { mode: 0o600 });

    const observed = success(await run("recover", { stateDir: f.stateDir }));
    same(observed.state, "lock-not-acquired");
    same(observed.lockPresent, false);
    same(observed.unlinkedLockTemporaryCount, 2);
    same(observed.observedHash, digest(priorBytes));
    expect((await stat(written)).isFile()).toBe(true);

    for (const wrong of [built.candidateHash, null]) {
      refusal(
        await run("resolve", { stateDir: f.stateDir, expectedTargetHash: wrong }),
        "stale-target",
      );
    }
    expect((await stat(written)).isFile()).toBe(true);
    expect((await stat(empty)).isFile()).toBe(true);

    const resolveResult = await run("resolve", {
      stateDir: f.stateDir,
      expectedTargetHash: digest(priorBytes),
    });
    same(resolveResult.effectClass, "external");
    const resolved = success(resolveResult);
    same(resolved.state, "recovered");
    same(resolved.clearedTemporaryArtifactCount, 2);
    same(await stat(written).catch(() => null), null);
    same(await stat(empty).catch(() => null), null);
    expect((await stat(unrelated)).isFile()).toBe(true);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    same((await readdir(join(f.stateDir, "transactions"))).length, 0);

    same(success(await run("recover", { stateDir: f.stateDir })).state, "no-interruption");
    refusal(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      "no-interruption",
    );
    success(await apply(f, viewed.previewId));
    same(digest(await readFile(f.targetPath)), built.candidateHash);
  });

  // Wrong behaviour caught: an unlinked lock temporary whose record names another preview or
  // target, or whose preview is missing, is acknowledged against a target it never named.
  test("an unlinked lock temporary must match its named preview's ID and target", async () => {
    const f = await fixture();
    const built = await build(f);
    const id = String((await preview(f, built.candidateHash)).previewId);
    const other = String((await preview(f, built.candidateHash)).previewId);
    const temp = join(f.stateDir, `lock.${id}.11111111-1111-4111-8111-111111111111.tmp`);
    const elsewhere = join(f.folder, "elsewhere", ".finicky.js");
    const outputs: string[] = [];
    const refuseBoth = async (code: string) => {
      for (const command of ["recover", "resolve"]) {
        const result = await run(command, {
          stateDir: f.stateDir,
          ...(command === "resolve" ? { expectedTargetHash: digest(priorBytes) } : {}),
        });
        refusal(result, code);
        outputs.push(result.stdout);
      }
    };
    const lockRecord = (previewId: string, targetPath: string) =>
      `${JSON.stringify({ pid: 999_999_999, previewId, targetPath, operation: "apply" })}\n`;

    await writeFile(temp, lockRecord(other, f.targetPath), { mode: 0o600 });
    await refuseBoth("invalid-lock");
    await writeFile(temp, lockRecord(id, elsewhere), { mode: 0o600 });
    await refuseBoth("invalid-lock");
    expect((await stat(temp)).isFile()).toBe(true);

    await rm(temp);
    const orphanPreview = "33333333-3333-4333-8333-333333333333";
    const missing = join(
      f.stateDir,
      `lock.${orphanPreview}.11111111-1111-4111-8111-111111111111.tmp`,
    );
    await writeFile(missing, "", { mode: 0o600 });
    await refuseBoth("preview-missing");
    expect((await stat(missing)).isFile()).toBe(true);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    for (const output of outputs) {
      for (const path of [f.folder, f.targetPath, elsewhere, f.stateDir]) {
        expect(output.includes(path)).toBe(false);
      }
    }
  });

  test("an unlinked lock temporary with a live owner or unsafe mode is refused and retained", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const id = String(viewed.previewId);
    const temp = join(f.stateDir, `lock.${id}.11111111-1111-4111-8111-111111111111.tmp`);
    await writeFile(
      temp,
      `${JSON.stringify({ pid: process.pid, previewId: id, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    refusal(await run("recover", { stateDir: f.stateDir }), "transaction-active");
    refusal(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      "transaction-active",
    );
    expect((await stat(temp)).isFile()).toBe(true);

    await writeFile(temp, "", { mode: 0o600 });
    await chmod(temp, 0o644);
    refusal(await run("recover", { stateDir: f.stateDir }), "unsafe-temporary-artifact");
    refusal(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      "unsafe-temporary-artifact",
    );
    same((await stat(temp)).mode & 0o777, 0o644);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
  });

  // Wrong behaviour caught: resolve accepts any hash for an unlinked lock temporary, so the
  // operator never acknowledges the target that operation would have changed.
  test("each unlinked lock temporary resolves only against its own target's observed hash, including an absent target", async () => {
    const f = await fixture();
    const built = await build(f);
    const absentTarget = join(f.folder, "absent", ".finicky.js");
    await mkdir(join(f.folder, "absent"), { mode: 0o700 });
    const present = String((await preview(f, built.candidateHash)).previewId);
    const absentView = await preview({ ...f, targetPath: absentTarget }, built.candidateHash);
    same(absentView.observedTargetHash, null);
    const absent = String(absentView.previewId);
    const tempFor = (id: string) =>
      join(f.stateDir, `lock.${id}.11111111-1111-4111-8111-111111111111.tmp`);
    await writeFile(tempFor(present), "", { mode: 0o600 });
    await writeFile(tempFor(absent), "", { mode: 0o600 });
    // Independent oracle: temporaries are acknowledged in ascending preview-ID order.
    const ordered = present < absent ? [present, absent] : [absent, present];
    const hashFor = (id: string) => (id === present ? digest(priorBytes) : null);
    const outputs: string[] = [];

    for (const [index, id] of ordered.entries()) {
      const remaining = ordered.length - index - 1;
      const observedResult = await run("recover", { stateDir: f.stateDir });
      const observed = success(observedResult);
      same(observed.state, "lock-not-acquired");
      same(observed.observedHash, hashFor(id));
      same(observed.unlinkedLockTemporaryCount, 1);
      same(observed.remainingUnlinkedLockTemporaryCount, remaining);
      const wrong = hashFor(id) === null ? digest(priorBytes) : null;
      const refused = await run("resolve", { stateDir: f.stateDir, expectedTargetHash: wrong });
      refusal(refused, "stale-target");
      expect((await stat(tempFor(id))).isFile()).toBe(true);
      const resolvedResult = await run("resolve", {
        stateDir: f.stateDir,
        expectedTargetHash: hashFor(id),
      });
      const resolved = success(resolvedResult);
      same(resolved.clearedTemporaryArtifactCount, 1);
      same(
        record(jsonRecord(resolvedResult.stdout, "machine").result).nextAction,
        remaining > 0
          ? "Run recover again to acknowledge the remaining unlinked lock temporaries."
          : "No transaction began; retry the reviewed apply or rollback.",
      );
      same(await stat(tempFor(id)).catch(() => null), null);
      outputs.push(observedResult.stdout, refused.stdout, resolvedResult.stdout);
    }
    same(success(await run("recover", { stateDir: f.stateDir })).state, "no-interruption");
    same(await stat(absentTarget).catch(() => null), null);
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
    for (const output of outputs) {
      for (const path of [f.folder, f.targetPath, absentTarget, f.stateDir]) {
        expect(output.includes(path)).toBe(false);
      }
    }
  });

  test("unsafe paths, state mode, active lock, oversized request, and candidate conflict refuse precisely", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const alternate = join(f.targetDirectory, "alternate");
    await writeFile(alternate, priorBytes, { mode: 0o600 });
    await rm(f.targetPath);
    await symlink(alternate, f.targetPath);
    refusal(await apply(f, viewed.previewId), "unsafe-path");
    await rm(f.targetPath);
    await writeFile(f.targetPath, priorBytes, { mode: 0o600 });
    await chmod(f.stateDir, 0o755);
    refusal(await apply(f, viewed.previewId), "unsafe-state-mode");
    await chmod(f.stateDir, 0o700);
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: process.pid, previewId: viewed.previewId, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    refusal(await run("recover", { stateDir: f.stateDir }), "transaction-active");
    await rm(join(f.stateDir, "lock"));
    const oversized = await run("build", {
      sourcePath: f.sourcePath,
      candidateDir: f.candidateDir,
      padding: "x".repeat(20_000),
    });
    refusal(oversized, "request-too-large", 2);
    const manifestPath = join(f.candidateDir, `${built.candidateHash}.manifest.json`);
    const manifest = jsonRecord(await readFile(manifestPath, "utf8"), "transaction");
    await writeFile(
      manifestPath,
      `${JSON.stringify({ ...manifest, candidateHash: digest(priorBytes) })}\n`,
      { mode: 0o600 },
    );
    refusal(
      await run("build", { sourcePath: f.sourcePath, candidateDir: f.candidateDir }),
      "candidate-conflict",
    );
    same(digest(await readFile(f.targetPath)), digest(priorBytes));
  });

  test("machine output omits approved private match values", async () => {
    const f = await fixture();
    const source = ruleDocument(await readFile(f.sourcePath, "utf8"));
    const privateValues = source.rules.flatMap((rule) =>
      [rule.host, rule.hostSuffix, rule.pathPrefix, rule.bundleId].filter(
        (value): value is string => typeof value === "string" && value.length > 3,
      ),
    );
    expect(privateValues.length).toBeGreaterThan(0);
    const built = await build(f);
    const builtResult = await run("build", {
      sourcePath: f.sourcePath,
      candidateDir: f.candidateDir,
    });
    const viewedResult = await run("preview", { ...f, candidateId: built.candidateHash });
    same(builtResult.effectClass, "repository-local");
    same(viewedResult.effectClass, "external");
    same(viewedResult.data.sourceState, "revision-checked");
    same(viewedResult.data.installedState, "hash-observed-only");
    const installedResult = await apply(f, viewedResult.data.previewId);
    const verifiedResult = await run("verify", {
      stateDir: f.stateDir,
      transactionId: installedResult.data.transactionId,
    });
    const refusedResult = await run("apply", {
      stateDir: f.stateDir,
      previewId: viewedResult.data.previewId,
    });
    refusal(refusedResult, "preview-consumed");
    for (const result of [
      builtResult,
      viewedResult,
      installedResult,
      verifiedResult,
      refusedResult,
    ]) {
      for (const value of privateValues) {
        expect(result.stdout.includes(value)).toBe(false);
        expect(result.stderr.includes(value)).toBe(false);
      }
      for (const path of [f.sourcePath, f.candidateDir, f.targetPath, f.stateDir]) {
        expect(result.stdout.includes(path)).toBe(false);
        expect(result.stderr.includes(path)).toBe(false);
      }
    }
    const malformed = await run("synthetic-sensitive-marker", {});
    refusal(malformed, "invalid-usage", 2);
    expect(malformed.stdout.includes("synthetic-sensitive-marker")).toBe(false);
  });
});
