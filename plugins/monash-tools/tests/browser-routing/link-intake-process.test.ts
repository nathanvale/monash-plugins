import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  chmod,
  copyFile,
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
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
const workLink = "https://app.work.example.invalid/board/9?view=work-secret";
const workParts = ["work.example.invalid", "board", "work-secret"] as const;
const longAgo = new Date("2000-01-01T00:00:00.000Z");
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

function overrides(space: Workspace, command: string): string[] {
  const state = ["--state-dir", space.stateDir];
  if (command === "discard" || command === "list") return state;
  return [...state, "--rules-file", space.rulesFile, "--target", space.target];
}

function link(space: Workspace, args: readonly string[], input = ""): Promise<Run> {
  const command = args[0] ?? "";
  return spawn(linkCli, [...args, "--json", ...overrides(space, command)], input, space.root);
}

function capture(space: Workspace, expected: string, input = copiedLink): Promise<Run> {
  return link(space, ["capture", "--url", "-", "--expect", expected], input);
}

function propose(space: Workspace, handle: string, json = true): Promise<Run> {
  const args = ["propose", "--url-handle", handle, "--link-state-dir", space.stateDir];
  return spawn(rulesCli, json ? [...args, "--json"] : args, "", space.root);
}

// Every command an agent is told to run must be redacted (--json), unless the sentence hands it
// to Nathan's own terminal. Human-mode propose and inspect print exact private scope.
function agentSafe(text: unknown): boolean {
  const value = String(text ?? "");
  return [...value.matchAll(/`([^`]*)`/g)].every((match) => {
    if (!match[1]?.includes("run ") || match[1].includes("--json")) return true;
    const start = value.lastIndexOf(". ", match.index) + 1;
    const end = value.indexOf(". ", match.index);
    return value.slice(start, end === -1 ? undefined : end).includes("in his own terminal");
  });
}

function envelope(run: Run): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new Error("link CLI stdout is not one JSON envelope");
  }
  const result = (parsed as { result: Record<string, unknown> }).result;
  expect(agentSafe(result.nextAction) && agentSafe(result.repairAction)).toBe(true);
  return result;
}

function data(run: Run): Record<string, unknown> {
  return envelope(run).data as Record<string, unknown>;
}

function handleOf(run: Run): string {
  return String(data(run).handle);
}

function field(value: unknown, key: string): unknown {
  return (value as Record<string, unknown>)[key];
}

function effects(run: Run): unknown[] {
  const result = envelope(run);
  return [result.effectClass, result.transactionState, field(result.effects, "completed")];
}

// Boolean checks keep a private value out of a failure message.
function exposes(run: Run, parts: readonly string[] = privateParts): boolean {
  return parts.some((part) => run.stdout.includes(part) || run.stderr.includes(part));
}

function recordPath(space: Workspace, handle: string): string {
  return join(space.stateDir, `${handle}.json`);
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

// Rewrites stored fields in place (mode stays 600) to stand in for the clock passing, without a
// production clock seam.
async function rewriteRecord(path: string, fields: Record<string, string>): Promise<void> {
  const record = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify({ ...record, ...fields }));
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
    return JSON.parse(run.stdout).result.data as Record<string, unknown>;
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
    expect(effects(run)).toEqual(["external", "completed", ["link-record-written"]]);
    const result = data(run);
    expect(result.finding).toBe("source-missing-work-route");
    expect(field(result.source, "matchedRuleId")).toBe("FALLBACK-01");
    expect(field(result.source, "destinationRole")).toBe("personal-profile");
    expect(field(result.installed, "targetState")).toBe("absent");
    expect(field(result.installed, "bytesMatchCheckoutBuild")).toBeNull();
    expect([result.finickyReload, result.visibleRoute]).toEqual(["unverified", "unverified"]);
    expect(result.queryOrFragmentDropped).toBe(true);

    const handle = String(result.handle);
    const agentStep = `\`bun --silent run rules -- propose --url-handle ${handle} --json\``;
    expect(String(result.nextAction).includes(agentStep)).toBe(true);

    expect(await readdir(space.stateDir)).toEqual([`${handle}.json`]);
    expect((await stat(space.stateDir)).mode & 0o777).toBe(0o700);
    expect((await stat(recordPath(space, handle))).mode & 0o777).toBe(0o600);
    const record = await readFile(recordPath(space, handle), "utf8");
    expect(record.includes(storedLink)).toBe(true);
    expect(record.includes("query-secret") || record.includes("frag-secret")).toBe(false);
  });

  test("a handle keeps the captured work link when the clipboard now holds a personal link", async () => {
    const space = await workspace("synthetic");
    const handle = handleOf(await capture(space, "work-profile", `${workLink}\n`));

    // The replacement link routes to the personal fallback, so reading stdin would change the rule.
    const later = await link(space, ["diagnose", handle], `${copiedLink}\n`);
    expect(later.exitCode).toBe(0);
    expect(field(data(later).source, "matchedRuleId")).toBe("WORK-SUFFIX-01");
    expect(effects(later)).toEqual(["inspect", "unchanged", []]);

    const machine = await propose(space, handle);
    expect(machine.exitCode).toBe(0);
    expect(exposes(machine, [...workParts, ...privateParts])).toBe(false);
    expect(JSON.parse(machine.stdout).data).toMatchObject({
      kind: "url-prefix",
      approval: "required",
      queryIgnored: true,
    });

    // Human mode is Nathan's own-terminal exact-scope view of the captured link.
    const human = await propose(space, handle, false);
    expect(human.exitCode).toBe(0);
    expect(human.stdout.includes("app.work.example.invalid/board/9")).toBe(true);
    expect(exposes(human, [...privateParts, "work-secret"])).toBe(false);
  });

  test("diagnosis separates the source result from the installed bundle's identity", async () => {
    const space = await workspace();
    const handle = handleOf(await capture(space, "personal-profile"));

    const absent = data(await link(space, ["diagnose", handle]));
    expect(absent.finding).toBe("install-absent");
    expect(field(absent.installed, "bytesMatchCheckoutBuild")).toBeNull();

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
    expect(exposes(run, workParts)).toBe(false);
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
    expect(effects(run)).toEqual(["inspect", "unchanged", []]);
    expect(exposes(run, [...privateParts, "cred-secret"])).toBe(false);
    expect(await entries(space.stateDir)).toBeNull();
  });

  test("help hands human-mode propose only to Nathan's own terminal", async () => {
    const space = await workspace();
    const help = await spawn(linkCli, ["--help"], "", space.root);
    const proposeLines = help.stdout
      .split("\n")
      .filter((line) => line.includes("rules -- propose"));

    expect(proposeLines.length).toBe(2);
    for (const line of proposeLines) {
      expect(line.includes("--json") || line.includes("Nathan's own terminal only")).toBe(true);
    }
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

  test("human-mode refusals name the cause without echoing a link from argv or stdin", async () => {
    const space = await workspace();
    const state = ["--state-dir", space.stateDir];
    const argv = await spawn(
      linkCli,
      ["capture", "--url", copiedLink, "--expect", "work-profile", ...state],
      "",
      space.root,
    );
    const credentials = await spawn(
      linkCli,
      ["capture", "--url", "-", "--expect", "work-profile", ...state],
      "https://user:cred-secret@intake.example.invalid/team-proof\n",
      space.root,
    );

    expect([argv.exitCode, credentials.exitCode]).toEqual([2, 2]);
    expect(argv.stderr.startsWith("link-intake: invalid-usage.")).toBe(true);
    expect(credentials.stderr.startsWith("link-intake: embedded-credentials.")).toBe(true);
    expect(exposes(argv) || exposes(credentials, [...privateParts, "cred-secret"])).toBe(false);
    expect(await entries(space.stateDir)).toBeNull();
  });

  test.each([
    ["expiresAt", { expiresAt: longAgo.toISOString() }, false],
    [
      "capturedAt beyond the TTL",
      { capturedAt: longAgo.toISOString(), expiresAt: "2999-01-01T00:00:00.000Z" },
      false,
    ],
    [
      "file time beyond the TTL",
      { capturedAt: "2999-01-01T00:00:00.000Z", expiresAt: "2999-01-01T00:00:00.000Z" },
      true,
    ],
  ])("a handle past its %s is refused and deleted by rules propose", async (_, fields, ageFile) => {
    const space = await workspace();
    const handle = handleOf(await capture(space, "work-profile"));
    await rewriteRecord(recordPath(space, handle), fields);
    if (ageFile) await utimes(recordPath(space, handle), longAgo, longAgo);

    const refused = await propose(space, handle);
    expect(refused.exitCode).toBe(2);
    expect(JSON.parse(refused.stderr).code).toBe("link-expired");
    expect(await exists(recordPath(space, handle))).toBe(false);
  });

  test("rules propose --url-handle also sweeps other expired records", async () => {
    const space = await workspace();
    const stale = handleOf(await capture(space, "work-profile"));
    const live = handleOf(await capture(space, "work-profile"));
    await rewriteRecord(recordPath(space, stale), { capturedAt: longAgo.toISOString() });

    expect((await propose(space, live)).exitCode).toBe(0);
    expect(await readdir(space.stateDir)).toEqual([`${live}.json`]);
  });

  test.each([
    ["a symlinked record", "unsafe-link-record"],
    ["a group-readable record", "unsafe-link-record"],
    ["a corrupt record", "link-corrupt"],
  ])("diagnose and propose report %s as %s and delete it unread", async (kind, code) => {
    // One workspace per CLI: each command's sweep would otherwise delete the other's record.
    const damaged = async () => {
      const space = await workspace();
      const handle = handleOf(await capture(space, "work-profile"));
      const path = recordPath(space, handle);
      const outside = join(space.root, "outside.json");
      if (kind === "a symlinked record") {
        await rename(path, outside);
        await symlink(outside, path);
      } else if (kind === "a group-readable record") {
        await chmod(path, 0o640);
      } else {
        await writeFile(path, "{not json");
      }
      return { space, handle, path, outside };
    };
    const forDiagnose = await damaged();
    const forPropose = await damaged();

    const diagnosed = await link(forDiagnose.space, ["diagnose", forDiagnose.handle]);
    expect([diagnosed.exitCode, envelope(diagnosed).causeCode]).toEqual([3, code]);
    expect(effects(diagnosed)).toEqual(["external", "completed", ["link-records-deleted"]]);
    const proposed = await propose(forPropose.space, forPropose.handle);
    expect([proposed.exitCode, JSON.parse(proposed.stderr).code]).toEqual([2, code]);

    expect([await exists(forDiagnose.path), await exists(forPropose.path)]).toEqual([false, false]);
    expect(exposes(diagnosed) || exposes(proposed)).toBe(false);
    if (kind === "a symlinked record") {
      expect([await exists(forDiagnose.outside), await exists(forPropose.outside)]).toEqual([
        true,
        true,
      ]);
    }
  });

  test("list shows live handles without links and sweeps stale temporaries", async () => {
    const space = await workspace();
    const first = handleOf(await capture(space, "work-profile"));
    const second = handleOf(await capture(space, "personal-profile", `${workLink}\n`));
    const stale = join(space.stateDir, `.${randomUUID()}.${randomUUID()}.tmp`);
    const fresh = join(space.stateDir, `.${randomUUID()}.${randomUUID()}.tmp`);
    await writeFile(stale, storedLink, { mode: 0o600 });
    await writeFile(fresh, storedLink, { mode: 0o600 });
    await utimes(stale, longAgo, longAgo);

    const listed = await link(space, ["list"]);
    expect(listed.exitCode).toBe(0);
    expect(exposes(listed, [...privateParts, ...workParts])).toBe(false);
    expect(effects(listed)).toEqual(["external", "completed", ["link-records-deleted"]]);
    const links = data(listed).links as Record<string, unknown>[];
    expect(links.map((item) => [item.handle, item.expected]).sort()).toEqual(
      [
        [first, "work-profile"],
        [second, "personal-profile"],
      ].sort(),
    );
    expect([await exists(stale), await exists(fresh)]).toEqual([false, true]);
  });

  test("read paths never create the state directory", async () => {
    const space = await workspace();
    const handle = randomUUID();
    const bad = await propose(space, "not-a-handle");
    const absent = await propose(space, handle);
    const diagnosed = await link(space, ["diagnose", handle]);
    const discarded = await link(space, ["discard", handle]);
    const listed = await link(space, ["list"]);

    expect(JSON.parse(bad.stderr).code).toBe("invalid-handle");
    expect(JSON.parse(absent.stderr).code).toBe("link-missing");
    expect(envelope(diagnosed).causeCode).toBe("link-missing");
    expect([data(discarded).state, data(listed).links]).toEqual(["absent", []]);
    expect(await exists(space.stateDir)).toBe(false);
  });

  test("discard deletes a captured link and is idempotent", async () => {
    const space = await workspace();
    const handle = handleOf(await capture(space, "work-profile"));

    const discarded = await link(space, ["discard", handle]);
    expect(data(discarded).state).toBe("discarded");
    expect(effects(discarded)).toEqual(["external", "completed", ["link-record-discarded"]]);
    expect(await readdir(space.stateDir)).toEqual([]);
    const again = await link(space, ["discard", handle]);
    expect([data(again).state, envelope(again).transactionState]).toEqual(["absent", "unchanged"]);
    const missing = await link(space, ["diagnose", handle]);
    expect([missing.exitCode, envelope(missing).causeCode]).toEqual([3, "link-missing"]);
  });

  test("the sweep removes an expired record that no command names", async () => {
    const space = await workspace();
    const stale = handleOf(await capture(space, "work-profile"));
    await rewriteRecord(recordPath(space, stale), { expiresAt: longAgo.toISOString() });

    const fresh = await capture(space, "work-profile");
    expect(effects(fresh)[2]).toEqual(["link-records-deleted", "link-record-written"]);
    expect(await readdir(space.stateDir)).toEqual([`${handleOf(fresh)}.json`]);
  });

  test("an owner-readable state directory is required before any record is read", async () => {
    const space = await workspace();
    const handle = handleOf(await capture(space, "work-profile"));
    await chmod(space.stateDir, 0o755);

    const run = await link(space, ["diagnose", handle]);
    expect([run.exitCode, envelope(run).causeCode]).toEqual([3, "unsafe-state-dir"]);
    expect(exposes(run)).toBe(false);
  });

  test("capture refuses once twenty live links exist and points to a value-free listing", async () => {
    const space = await workspace();
    for (let index = 0; index < 20; index += 1) {
      expect((await capture(space, "work-profile")).exitCode).toBe(0);
    }

    const refused = await capture(space, "work-profile");
    expect([refused.exitCode, envelope(refused).causeCode]).toEqual([3, "too-many-links"]);
    expect(String(envelope(refused).repairAction).includes("link -- list --json")).toBe(true);
    expect((await readdir(space.stateDir)).length).toBe(20);
  });

  test("an invalid rule source is reported as a source repair, not a missing route", async () => {
    const space = await workspace();
    const handle = handleOf(await capture(space, "work-profile"));
    await writeFile(space.rulesFile, '{"schemaVersion":1,"rules":[]}\n');

    const run = await link(space, ["diagnose", handle]);
    expect(run.exitCode).toBe(0);
    expect(data(run).finding).toBe("source-rules-invalid");
    expect(data(run).source).toMatchObject({ state: "invalid", cause: "invalid-rule-structure" });
  });
});
