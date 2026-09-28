import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  appendFile,
  chmod,
  copyFile,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../../browser-routing/", import.meta.url));
const linkCli = resolve(directory, "link-intake.ts");
const rulesCli = resolve(directory, "rule-manage.ts");
const installCli = resolve(directory, "finicky-install.ts");
const approvedSource = resolve(directory, "rules.v1.json");
const packageCandidates = resolve(directory, "../dist/finicky-candidates");
const liveTarget = join(homedir(), ".finicky.js");
const defaultLinkState = join(homedir(), ".local", "state", "monash-tools", "link-intake");
const temporaryDirectories: string[] = [];

// Independent oracle: synthetic links written for this test, never derived from CLI output.
const copiedLink =
  "https://intake.example.invalid/team-proof/items/7?token=query-secret#frag-secret";
const storedLink = "https://intake.example.invalid/team-proof/items/7";
const privateParts = [
  "intake.example.invalid",
  "team-proof",
  "query-secret",
  "frag-secret",
] as const;
const workLink = "https://app.work.example.invalid/board/9";
// A hand-written rule source whose single work route is synthetic. It passes the matcher but
// not the approved fixture inventory, so the checkout build refuses it.
const syntheticRules = `${JSON.stringify({
  schemaVersion: 1,
  rules: [
    {
      id: "WORK-SUFFIX-01",
      kind: "host-suffix",
      hostSuffix: "work.example.invalid",
      destinationRole: "work-profile",
    },
    { id: "FALLBACK-01", kind: "fallback", destinationRole: "personal-profile" },
  ],
})}\n`;

const initialSourceHash = await optionalDigest(approvedSource);
const initialLiveTargetHash = await optionalDigest(liveTarget);
const initialDefaultLinkState = await entries(defaultLinkState);
const initialPackageCandidates = await entries(packageCandidates);

afterEach(async () => {
  for (const path of temporaryDirectories.splice(0)) {
    await rm(path, { recursive: true, force: true });
  }
});

afterAll(async () => {
  expect(await optionalDigest(approvedSource)).toBe(initialSourceHash);
  expect(await optionalDigest(liveTarget)).toBe(initialLiveTargetHash);
  expect(await entries(defaultLinkState)).toEqual(initialDefaultLinkState);
  expect(await entries(packageCandidates)).toEqual(initialPackageCandidates);
});

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function optionalDigest(path: string): Promise<string | null> {
  const bytes = await readFile(path).catch(() => null);
  return bytes ? digest(bytes) : null;
}

async function entries(path: string): Promise<string[] | null> {
  return readdir(path)
    .then((names) => names.sort())
    .catch(() => null);
}

type Workspace = Readonly<{
  root: string;
  stateDir: string;
  rulesFile: string;
  target: string;
}>;

// Restrictive temporary copy of the approved rules, or the synthetic rules, plus a temporary
// target and link state directory. Nothing here touches the live target or default state.
async function workspace(
  rules: "approved-copy" | "synthetic" = "approved-copy",
): Promise<Workspace> {
  const root = await mkdtemp(resolve(tmpdir(), "link-intake-process-"));
  temporaryDirectories.push(root);
  await chmod(root, 0o700);
  const rulesFile = join(root, "rules.v1.json");
  if (rules === "approved-copy") await copyFile(approvedSource, rulesFile);
  else await writeFile(rulesFile, syntheticRules);
  await chmod(rulesFile, 0o600);
  return { root, stateDir: join(root, "links"), rulesFile, target: join(root, ".finicky.js") };
}

type Run = Readonly<{ exitCode: number; stdout: string; stderr: string }>;

async function spawn(
  cli: string,
  args: readonly string[],
  input: string,
  cwd: string,
): Promise<Run> {
  const child = Bun.spawn([process.execPath, "run", cli, ...args], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(input);
  child.stdin.end();
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  return { exitCode: await child.exited, stdout: await stdout, stderr: await stderr };
}

function overrides(space: Workspace, command: "capture" | "diagnose" | "discard"): string[] {
  const state = ["--state-dir", space.stateDir];
  if (command === "discard") return state;
  return [...state, "--rules-file", space.rulesFile, "--target", space.target];
}

function link(space: Workspace, args: readonly string[], input = ""): Promise<Run> {
  const command = args[0] as "capture" | "diagnose" | "discard";
  return spawn(linkCli, [...args, "--json", ...overrides(space, command)], input, space.root);
}

function capture(space: Workspace, expected: string, input = copiedLink): Promise<Run> {
  return link(space, ["capture", "--url", "-", "--expect", expected], input);
}

function envelope(run: Run): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new Error("link CLI stdout is not one JSON envelope");
  }
  return (parsed as { result: Record<string, unknown> }).result;
}

function data(run: Run): Record<string, unknown> {
  return envelope(run).data as Record<string, unknown>;
}

function field(value: unknown, key: string): unknown {
  return (value as Record<string, unknown>)[key];
}

// Boolean checks keep a private value out of a failure message.
function exposes(run: Run, parts: readonly string[] = privateParts): boolean {
  return parts.some((part) => run.stdout.includes(part) || run.stderr.includes(part));
}

async function install(space: Workspace): Promise<string> {
  const candidateDir = join(space.root, "candidates");
  const installState = join(space.root, "install-state");
  const call = async (command: string, request: Record<string, unknown>) => {
    const run = await spawn(
      installCli,
      [command, "--request", "-", "--json"],
      JSON.stringify(request),
      space.root,
    );
    expect(run.exitCode).toBe(0);
    return envelope(run).data as Record<string, unknown>;
  };
  const built = await call("build", { sourcePath: space.rulesFile, candidateDir });
  const preview = await call("preview", {
    candidateId: built.candidateHash,
    sourcePath: space.rulesFile,
    candidateDir,
    targetPath: space.target,
    stateDir: installState,
  });
  const applied = await call("apply", { previewId: preview.previewId, stateDir: installState });
  return String(applied.observedInstalledHash);
}

describe("link intake process", () => {
  test("capture stores only origin and path in an owner-only record and never prints the link", async () => {
    const space = await workspace();
    const run = await capture(space, "work-profile");

    expect(run.exitCode).toBe(0);
    expect(exposes(run)).toBe(false);
    const result = data(run);
    expect(result.finding).toBe("source-missing-work-route");
    expect(field(result.source, "matchedRuleId")).toBe("FALLBACK-01");
    expect(field(result.source, "destinationRole")).toBe("personal-profile");
    expect(field(result.installed, "targetState")).toBe("absent");
    expect([result.finickyReload, result.visibleRoute]).toEqual(["unverified", "unverified"]);
    expect(result.queryOrFragmentDropped).toBe(true);

    const handle = String(result.handle);
    expect(await readdir(space.stateDir)).toEqual([`${handle}.json`]);
    expect((await stat(space.stateDir)).mode & 0o777).toBe(0o700);
    const recordPath = join(space.stateDir, `${handle}.json`);
    expect((await stat(recordPath)).mode & 0o777).toBe(0o600);
    const record = await readFile(recordPath, "utf8");
    expect(record.includes(storedLink)).toBe(true);
    expect(record.includes("query-secret") || record.includes("frag-secret")).toBe(false);
  });

  test("a handle keeps feeding the captured link to diagnose and rules propose", async () => {
    const space = await workspace();
    const handle = String(data(await capture(space, "work-profile")).handle);

    // A different link on stdin stands in for a changed clipboard; the handle must ignore it.
    const later = await link(space, ["diagnose", handle], "https://other.example.invalid/x\n");
    expect(later.exitCode).toBe(0);
    expect(data(later).finding).toBe("source-missing-work-route");

    const handleArgs = ["propose", "--url-handle", handle, "--link-state-dir", space.stateDir];
    const machine = await spawn(rulesCli, [...handleArgs, "--json"], "", space.root);
    expect(machine.exitCode).toBe(0);
    expect(exposes(machine)).toBe(false);
    expect(JSON.parse(machine.stdout).data).toMatchObject({
      kind: "url-prefix",
      approval: "required",
      queryIgnored: true,
    });

    // Human mode is Nathan's own-terminal exact-scope view of the captured link.
    const human = await spawn(rulesCli, handleArgs, "", space.root);
    expect(human.exitCode).toBe(0);
    expect(human.stdout.includes("intake.example.invalid/team-proof/items/7")).toBe(true);
    expect(exposes(human, ["other.example.invalid", "query-secret", "frag-secret"])).toBe(false);
  });

  test("diagnosis separates the source result from the installed bundle's identity", async () => {
    const space = await workspace();
    const handle = String(data(await capture(space, "personal-profile")).handle);

    const absent = data(await link(space, ["diagnose", handle]));
    expect(absent.finding).toBe("install-absent");

    const installedHash = await install(space);
    const agreed = await link(space, ["diagnose", handle]);
    expect(agreed.exitCode).toBe(0);
    expect(data(agreed).finding).toBe("source-and-install-agree");
    expect(data(agreed).installed).toMatchObject({
      targetState: "present",
      targetHash: installedHash,
      checkoutBuildHash: installedHash,
      bytesMatchCheckoutBuild: true,
    });

    await appendFile(space.target, "// hand edit\n");
    const differs = data(await link(space, ["diagnose", handle]));
    expect(differs.finding).toBe("install-differs-from-source");
    expect(field(differs.installed, "bytesMatchCheckoutBuild")).toBe(false);
    expect(field(differs.installed, "targetHash") === installedHash).toBe(false);
    expect(differs.source).toEqual(data(agreed).source as Record<string, unknown>);
    expect([differs.finickyReload, differs.visibleRoute]).toEqual(["unverified", "unverified"]);
  });

  test.each([
    ["personal-profile", "source-routes-to-work"],
    ["work-profile", "install-identity-unknown"],
  ])("synthetic work route expected as %s yields %s", async (expected, finding) => {
    const space = await workspace("synthetic");
    const run = await capture(space, expected, `${workLink}\n`);

    expect(run.exitCode).toBe(0);
    expect(exposes(run, ["work.example.invalid", "board"])).toBe(false);
    const result = data(run);
    expect(result.finding).toBe(finding);
    expect(field(result.source, "matchedRuleId")).toBe("WORK-SUFFIX-01");
    expect(field(result.installed, "checkoutBuildRefusal")).toBe("invalid-rule-source");
    expect(String(result.nextAction).includes("WORK-SUFFIX-01")).toBe(
      finding === "source-routes-to-work",
    );
  });

  test.each([
    ["https://user:cred-secret@intake.example.invalid/team-proof", "embedded-credentials"],
    ["ftp://intake.example.invalid/team-proof", "unsupported-scheme"],
    [`${storedLink}\n${storedLink}/2\n`, "not-a-single-link"],
    ["intake.example.invalid/team-proof", "malformed-link"],
    ["   \n", "empty-link"],
  ])("capture refuses an unusable link and stores nothing (%#)", async (input, code) => {
    const space = await workspace();
    const run = await capture(space, "work-profile", input);

    expect(run.exitCode).toBe(2);
    expect(envelope(run).causeCode).toBe(code);
    expect(exposes(run, [...privateParts, "cred-secret"])).toBe(false);
    expect(await entries(space.stateDir)).toBeNull();
  });

  test("capture needs the link on stdin, an expectation and valid paths before storing", async () => {
    const space = await workspace();
    const argv = await link(space, ["capture", "--url", storedLink, "--expect", "work-profile"]);
    expect(envelope(argv).causeCode).toBe("invalid-usage");
    const unexpected = await link(space, ["capture", "--url", "-"], copiedLink);
    expect(envelope(unexpected).causeCode).toBe("invalid-expectation");
    const wrongTarget = await spawn(
      linkCli,
      ["capture", "--url", "-", "--expect", "work-profile", "--json"].concat([
        "--state-dir",
        space.stateDir,
        "--target",
        join(space.root, "finicky.js"),
      ]),
      copiedLink,
      space.root,
    );
    expect(envelope(wrongTarget).causeCode).toBe("invalid-path");
    expect([argv.exitCode, unexpected.exitCode, wrongTarget.exitCode]).toEqual([2, 2, 2]);
    expect(await entries(space.stateDir)).toBeNull();
  });

  test("expiry, sweep and discard delete captured links", async () => {
    const space = await workspace();
    const expiring = String(data(await capture(space, "work-profile")).handle);
    const kept = String(data(await capture(space, "work-profile")).handle);

    // Simulate the clock passing the expiry without a production clock seam.
    const expiringPath = join(space.stateDir, `${expiring}.json`);
    const record = JSON.parse(await readFile(expiringPath, "utf8"));
    await writeFile(
      expiringPath,
      JSON.stringify({ ...record, expiresAt: "2000-01-01T00:00:00.000Z" }),
    );

    const expired = await spawn(
      rulesCli,
      ["propose", "--url-handle", expiring, "--link-state-dir", space.stateDir, "--json"],
      "",
      space.root,
    );
    expect(expired.exitCode).toBe(2);
    expect(JSON.parse(expired.stderr).code).toBe("link-expired");
    expect(await readdir(space.stateDir)).toEqual([`${kept}.json`]);

    const discarded = await link(space, ["discard", kept]);
    expect(data(discarded).state).toBe("discarded");
    expect(await readdir(space.stateDir)).toEqual([]);
    expect(data(await link(space, ["discard", kept])).state).toBe("absent");
    const missing = await link(space, ["diagnose", kept]);
    expect([missing.exitCode, envelope(missing).causeCode]).toEqual([3, "link-missing"]);
  });

  test("the sweep removes an expired record that no command names", async () => {
    const space = await workspace();
    const stale = String(data(await capture(space, "work-profile")).handle);
    const stalePath = join(space.stateDir, `${stale}.json`);
    const record = JSON.parse(await readFile(stalePath, "utf8"));
    await writeFile(
      stalePath,
      JSON.stringify({ ...record, expiresAt: "2000-01-01T00:00:00.000Z" }),
    );

    const fresh = String(data(await capture(space, "work-profile")).handle);
    expect(await readdir(space.stateDir)).toEqual([`${fresh}.json`]);
  });

  test("an owner-readable state directory is required before any record is read", async () => {
    const space = await workspace();
    const handle = String(data(await capture(space, "work-profile")).handle);
    await chmod(space.stateDir, 0o755);

    const run = await link(space, ["diagnose", handle]);
    expect([run.exitCode, envelope(run).causeCode]).toEqual([3, "unsafe-state-dir"]);
    expect(exposes(run)).toBe(false);
  });

  test("capture refuses once twenty live links exist", async () => {
    const space = await workspace();
    for (let index = 0; index < 20; index += 1) {
      expect((await capture(space, "work-profile")).exitCode).toBe(0);
    }

    const refused = await capture(space, "work-profile");
    expect([refused.exitCode, envelope(refused).causeCode]).toEqual([3, "too-many-links"]);
    expect((await readdir(space.stateDir)).length).toBe(20);
  });

  test("an invalid rule source is reported as a source repair, not a missing route", async () => {
    const space = await workspace();
    const handle = String(data(await capture(space, "work-profile")).handle);
    await writeFile(space.rulesFile, '{"schemaVersion":1,"rules":[]}\n');

    const run = await link(space, ["diagnose", handle]);
    expect(run.exitCode).toBe(0);
    expect(data(run).finding).toBe("source-rules-invalid");
    expect(data(run).source).toMatchObject({ state: "invalid", cause: "invalid-rule-structure" });
  });
});
