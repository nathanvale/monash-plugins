import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../browser-routing/finicky-install.ts", import.meta.url));
const approvedSource = fileURLToPath(
  new URL("../../browser-routing/rules.v1.json", import.meta.url),
);
const liveTarget = join(homedir(), ".finicky.js");
const temporaryDirectories: string[] = [];
const priorBytes = Buffer.from("// independent prior installation\n");
const initialSource = await readFile(approvedSource);
const initialLiveTarget = await readFile(liveTarget).catch(() => null);

afterEach(async () => {
  for (const path of temporaryDirectories.splice(0)) {
    await rm(path, { recursive: true, force: true });
  }
});

afterAll(async () => {
  expect(await readFile(approvedSource)).toEqual(initialSource);
  expect(await readFile(liveTarget).catch(() => null)).toEqual(initialLiveTarget);
});

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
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
  const envelope: unknown = JSON.parse(stdout);
  if (typeof envelope !== "object" || envelope === null || !("result" in envelope)) {
    throw new Error("Machine envelope missing result");
  }
  const parsed = envelope as Record<string, unknown>;
  const result = parsed.result as Record<string, unknown>;
  expect(parsed.envelopeVersion).toBe(2);
  expect(parsed.contractVersion).toBe("2.0.0");
  expect(stdout.trim().split("\n")).toHaveLength(1);
  expect(stderr).toBe("");
  return {
    exitCode,
    stdout,
    stderr,
    data: result.data as Record<string, unknown>,
    causeCode: String(result.causeCode),
  };
}

function success(result: ProcessResult): Record<string, unknown> {
  expect(result.exitCode).toBe(0);
  expect(result.causeCode.startsWith("SUCCESS_")).toBe(true);
  return result.data;
}

function refusal(result: ProcessResult, code: string): void {
  expect(result.exitCode).not.toBe(0);
  expect(result.causeCode).toBe(code);
}

async function build(f: Fixture) {
  const result = success(
    await run("build", { sourcePath: f.sourcePath, candidateDir: f.candidateDir }),
  );
  const candidateHash = String(result.candidateHash);
  const sourceRevision = digest(await readFile(f.sourcePath));
  const candidatePath = join(f.candidateDir, `${candidateHash}.js`);
  expect(result.sourceRevision).toBe(sourceRevision);
  expect(candidateHash).toBe(digest(await readFile(candidatePath)));
  expect((await stat(candidatePath)).mode & 0o777).toBe(0o600);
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
    const sourceBefore = await readFile(f.sourcePath);
    const candidateBefore = await readFile(built.candidatePath);
    const targetBefore = await readFile(f.targetPath);
    const viewed = await preview(f, built.candidateHash);
    expect(viewed.sourceRevision).toBe(built.sourceRevision);
    expect(viewed.candidateHash).toBe(built.candidateHash);
    expect(viewed.observedTargetHash).toBe(digest(priorBytes));
    expect(await readFile(f.sourcePath)).toEqual(sourceBefore);
    expect(await readFile(built.candidatePath)).toEqual(candidateBefore);
    expect(await readFile(f.targetPath)).toEqual(targetBefore);
    expect(
      (await stat(join(f.stateDir, "previews", `${String(viewed.previewId)}.json`))).mode & 0o777,
    ).toBe(0o600);

    const installed = success(await apply(f, viewed.previewId));
    const transactionId = String(installed.transactionId);
    const candidateBytes = await readFile(built.candidatePath);
    const backupPath = join(f.stateDir, "backups", `${transactionId}.js`);
    expect(await readFile(f.targetPath)).toEqual(candidateBytes);
    expect(await readFile(backupPath)).toEqual(priorBytes);
    expect(installed.observedInstalledHash).toBe(built.candidateHash);
    expect(installed.backupHash).toBe(digest(priorBytes));
    expect((await stat(f.targetPath)).mode & 0o777).toBe(0o600);
    expect((await stat(backupPath)).mode & 0o777).toBe(0o600);
    expect(
      (await stat(join(f.stateDir, "transactions", `${transactionId}.json`))).mode & 0o777,
    ).toBe(0o600);
    expect((await stat(join(f.stateDir, "active.json"))).mode & 0o777).toBe(0o600);
    expect((await stat(f.stateDir)).mode & 0o777).toBe(0o700);

    const verified = success(await run("verify", { stateDir: f.stateDir, transactionId }));
    expect(verified.byteIdentity).toBe(true);
    expect(verified.finickyReload).toBe("unverified");
    expect(verified.visibleRoute).toBe("unverified");

    const restored = success(await run("rollback", { stateDir: f.stateDir, transactionId }));
    expect(restored.state).toBe("restored");
    expect(restored.restoredHash).toBe(digest(priorBytes));
    expect(await readFile(f.targetPath)).toEqual(priorBytes);
    expect((await stat(f.targetPath)).mode & 0o777).toBe(0o600);
    refusal(await run("rollback", { stateDir: f.stateDir, transactionId }), "rollback-unavailable");
    expect(await readFile(f.sourcePath)).toEqual(sourceBefore);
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
    expect(await readFile(f.targetPath)).toEqual(Buffer.from("// changed after preview\n"));
    await writeFile(f.targetPath, priorBytes);

    await writeFile(built.candidatePath, "// tampered candidate\n");
    refusal(await apply(f, viewed.previewId), "candidate-corrupt");
    expect(await readFile(f.targetPath)).toEqual(priorBytes);
  });

  test("build refuses invalid copied rules before creating a candidate", async () => {
    const f = await fixture();
    await writeFile(f.sourcePath, '{"schemaVersion":2,"rules":[]}\n');
    refusal(
      await run("build", { sourcePath: f.sourcePath, candidateDir: f.candidateDir }),
      "invalid-rule-source",
    );
    expect(await readFile(f.targetPath)).toEqual(priorBytes);
    expect(await stat(f.candidateDir).catch(() => null)).toBeNull();
  });

  test("a corrupted backup or unknown newer target blocks rollback", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    const installed = success(await apply(f, viewed.previewId));
    const transactionId = String(installed.transactionId);
    const candidateBytes = await readFile(f.targetPath);
    const backupPath = join(f.stateDir, "backups", `${transactionId}.js`);
    await writeFile(backupPath, "// damaged backup\n");
    refusal(await run("rollback", { stateDir: f.stateDir, transactionId }), "backup-mismatch");
    expect(await readFile(f.targetPath)).toEqual(candidateBytes);
    await writeFile(backupPath, priorBytes);

    const unknownBytes = Buffer.from("// unknown newer installation\n");
    await writeFile(f.targetPath, unknownBytes);
    refusal(await run("rollback", { stateDir: f.stateDir, transactionId }), "stale-target");
    const verified = success(await run("verify", { stateDir: f.stateDir, transactionId }));
    expect(verified.byteIdentity).toBe(false);
    expect(verified.state).toBe("unknown");
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: 999_999_999, previewId: transactionId, targetPath: f.targetPath, operation: "rollback" })}\n`,
      { mode: 0o600 },
    );
    const observed = success(await run("recover", { stateDir: f.stateDir }));
    expect(observed.state).toBe("unknown");
    const acknowledged = success(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(unknownBytes) }),
    );
    expect(acknowledged.state).toBe("unknown");
    expect(await readFile(f.targetPath)).toEqual(unknownBytes);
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
    expect(["transaction-locked", "preview-consumed"]).toContain(refused.causeCode);
    expect(digest(await readFile(f.targetPath))).toBe(built.candidateHash);
  });

  test("a failed replacement keeps a recoverable lock and the prior installation", async () => {
    const f = await fixture();
    const built = await build(f);
    const viewed = await preview(f, built.candidateHash);
    await chmod(f.targetDirectory, 0o500);
    try {
      refusal(await apply(f, viewed.previewId), "recovery-required");
      expect(await readFile(f.targetPath)).toEqual(priorBytes);
      const observed = success(await run("recover", { stateDir: f.stateDir }));
      expect(observed.state).toBe("prior-bytes-observed");
      expect(observed.lockPresent).toBe(true);
      const resolved = success(
        await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      );
      expect(resolved.state).toBe("recovered");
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
    const transaction = JSON.parse(await readFile(transactionPath, "utf8")) as Record<
      string,
      unknown
    >;
    await writeFile(transactionPath, `${JSON.stringify({ ...transaction, phase: "prepared" })}\n`);
    const deadPid = 999_999_999;
    await writeFile(
      join(f.stateDir, "lock"),
      `${JSON.stringify({ pid: deadPid, previewId: transactionId, targetPath: f.targetPath, operation: "apply" })}\n`,
      { mode: 0o600 },
    );
    const observed = success(await run("recover", { stateDir: f.stateDir }));
    expect(observed.state).toBe("installed-bytes-observed");
    refusal(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }),
      "stale-target",
    );
    const recovered = success(
      await run("resolve", { stateDir: f.stateDir, expectedTargetHash: built.candidateHash }),
    );
    expect(recovered.state).toBe("recovered");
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
    expect(rollbackObserved.state).toBe("prior-bytes-observed");
    success(await run("resolve", { stateDir: f.stateDir, expectedTargetHash: digest(priorBytes) }));
    expect((await run("verify", { stateDir: f.stateDir, transactionId })).data.byteIdentity).toBe(
      false,
    );
    expect(await readFile(f.targetPath)).toEqual(priorBytes);
  });

  test("machine output omits approved private match values", async () => {
    const f = await fixture();
    const source = JSON.parse(await readFile(f.sourcePath, "utf8")) as {
      rules: Record<string, unknown>[];
    };
    const privateValues = source.rules.flatMap((rule) =>
      [rule.host, rule.hostSuffix, rule.pathPrefix, rule.bundleId].filter(
        (value): value is string => typeof value === "string" && value.length > 3,
      ),
    );
    expect(privateValues.length).toBeGreaterThan(0);
    const built = await build(f);
    const viewedResult = await run("preview", { ...f, candidateId: built.candidateHash });
    const installedResult = await apply(f, viewedResult.data.previewId);
    const verifiedResult = await run("verify", {
      stateDir: f.stateDir,
      transactionId: installedResult.data.transactionId,
    });
    for (const result of [viewedResult, installedResult, verifiedResult]) {
      for (const value of privateValues) {
        expect(result.stdout.includes(value)).toBe(false);
        expect(result.stderr.includes(value)).toBe(false);
      }
    }
    const malformed = await run("synthetic-sensitive-marker", {});
    refusal(malformed, "invalid-usage");
    expect(malformed.stdout.includes("synthetic-sensitive-marker")).toBe(false);
  });
});
