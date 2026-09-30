// Captured-link add with generated fixtures, through the real link and rule CLIs staged in a
// restrictive package copy. The rule file and fixture additions are mode-600 copies of the
// approved ones inside a temporary git repository with a linked worktree; link state and the
// Finicky target are temporary too. Nothing here reads or writes the checkout's rules or fixtures.
import { afterEach, describe, expect, test } from "bun:test";
import { copyFile, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  approvedFixtureAdditions,
  approvedFixtureOwner,
  approvedSource,
  digest,
  removeTemporaryDirectories,
  restrictiveDirectory,
  type StagedPackage,
  stagedPackage,
} from "./process-staging.ts";

// Independent oracle: hand-authored synthetic links and their expected minimized forms.
const workLink =
  "https://linked-proof.example.invalid/tenant-linked/lane-linked/7?q=query-linked#frag";
const workIncluded = "https://linked-proof.example.invalid/tenant-linked/lane-linked/7";
const neighbourLink = "https://linked-proof.example.invalid/tenant-linked/personal-linked/3";
const otherHostLink = "https://elsewhere-linked.example.invalid/tenant-linked/personal-linked/3";
const boundaryLink =
  "https://linked-proof.example.invalid/tenant-linked/lane-linked-personal-neighbour";
const markers = [
  "linked-proof",
  "elsewhere-linked",
  "tenant-linked",
  "lane-linked",
  "query-linked",
];
const liveTarget = join(homedir(), ".finicky.js");

async function optionalDigest(path: string): Promise<string | null> {
  const bytes = await readFile(path).catch(() => null);
  return bytes ? digest(bytes) : null;
}

const protectedState = async () => ({
  source: await optionalDigest(approvedSource),
  owner: await optionalDigest(approvedFixtureOwner),
  additions: await optionalDigest(approvedFixtureAdditions),
  liveTarget: await optionalDigest(liveTarget),
});
const initialProtected = await protectedState();

afterEach(async () => {
  expect(await protectedState()).toEqual(initialProtected);
  await removeTemporaryDirectories();
});

type Run = Readonly<{ exitCode: number; stdout: string; stderr: string }>;

const cliEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name !== "MONASH_TOOLS_HOME"),
);
// Test-owned repositories ignore Nathan's git configuration, hooks and signing.
const gitEnv = { ...cliEnv, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function git(cwd: string, args: readonly string[]): string {
  const run = Bun.spawnSync(
    ["git", "-c", "user.name=proof", "-c", "user.email=proof@example.invalid", ...args],
    { cwd, env: gitEnv, stdout: "pipe", stderr: "pipe" },
  );
  if (run.exitCode !== 0) throw new Error(`git ${args[0]} failed`);
  return run.stdout.toString().trim();
}

type Space = Readonly<{
  pkg: StagedPackage;
  root: string;
  repo: string;
  worktree: string;
  rules: string;
  additions: string;
  stateDir: string;
  target: string;
}>;

const layout = (top: string) => ({
  rules: join(top, "browser-routing", "rules.v1.json"),
  additions: join(top, "tests", "browser-routing", "fixtures.added.v1.json"),
});

async function space(): Promise<Space> {
  const pkg = await stagedPackage();
  const root = await restrictiveDirectory("finicky-linked-add-");
  const repo = join(root, "repo");
  const files = layout(repo);
  await mkdir(join(repo, "browser-routing"), { recursive: true, mode: 0o700 });
  await mkdir(join(repo, "tests", "browser-routing"), { recursive: true, mode: 0o700 });
  await copyFile(approvedSource, files.rules);
  await copyFile(approvedFixtureAdditions, files.additions);
  git(repo, ["init", "--quiet", "--initial-branch=main"]);
  git(repo, ["add", "browser-routing", "tests"]);
  git(repo, ["commit", "--quiet", "-m", "approved copy"]);
  const worktree = join(root, "task-worktree");
  git(repo, ["worktree", "add", "--quiet", "-b", "add-work-link", worktree]);
  return {
    pkg,
    root,
    repo,
    worktree,
    ...layout(worktree),
    stateDir: join(root, "links"),
    target: join(root, ".finicky.js"),
  };
}

async function spawn(cli: string, args: readonly string[], input: string, cwd: string) {
  // A link or synthetic marker never enters argv; links arrive on stdin or by handle.
  expect(
    args.some((arg) => arg.includes("://") || markers.some((part) => arg.includes(part))),
  ).toBe(false);
  const child = Bun.spawn([process.execPath, "run", cli, ...args], {
    cwd,
    env: cliEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(input);
  child.stdin.end();
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  return { exitCode: await child.exited, stdout: await stdout, stderr: await stderr } as Run;
}

async function capture(s: Space, link: string, expect: "work-profile" | "personal-profile") {
  const args = ["capture", "--url", "-", "--expect", expect, "--json", "--state-dir", s.stateDir];
  const run = await spawn(
    s.pkg.cli("link-intake.ts"),
    [...args, "--rules-file", s.rules, "--target", s.target],
    link,
    s.root,
  );
  return String(
    (JSON.parse(run.stdout) as { result: { data: { handle: string } } }).result.data.handle,
  );
}

type Files = Readonly<{ rules: string; additions: string }>;

function rules(s: Space, args: readonly string[], files: Files = s): Promise<Run> {
  const fixtures = args[0] === "list" ? [] : ["--fixtures-file", files.additions];
  const paths = ["--rules-file", files.rules, ...fixtures];
  const link = args.some((arg) => arg.endsWith("-handle")) ? ["--link-state-dir", s.stateDir] : [];
  return spawn(s.pkg.cli("rule-manage.ts"), [...args, "--json", ...paths, ...link], "", s.root);
}

function data(run: Run): Record<string, unknown> {
  expect(run.exitCode).toBe(0);
  return (JSON.parse(run.stdout) as { data: Record<string, unknown> }).data;
}

function refused(run: Run, code: string, exitCode = 2): void {
  expect([run.exitCode, (JSON.parse(run.stderr) as { code: string }).code]).toEqual([
    exitCode,
    code,
  ]);
  expect(run.stdout).toBe("");
}

type Pair = Readonly<{ work: string; neighbour: string; id: string; revision: string }>;

async function capturedPair(s: Space, neighbour = neighbourLink): Promise<Pair> {
  const work = await capture(s, workLink, "work-profile");
  const personal = await capture(s, neighbour, "personal-profile");
  const first = data(await rules(s, ["propose", "--url-handle", work]));
  return {
    work,
    neighbour: personal,
    id: String(first.suggestedId),
    revision: String(first.revision),
  };
}

const linked = (pair: Pair, depth = "2") => [
  "--url-handle",
  pair.work,
  "--negative-handle",
  pair.neighbour,
  "--id",
  pair.id,
  "--path-depth",
  depth,
];

async function approvedWrite(s: Space, pair: Pair, files: Files = s): Promise<Run> {
  const proposal = data(await rules(s, ["propose", ...linked(pair)], files));
  const guard = ["--if-result", String(proposal.candidateRevision), "--reviewed-scope"];
  return rules(s, ["add", ...linked(pair), "--if-revision", pair.revision, ...guard], files);
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

describe("captured-link add with generated fixtures", () => {
  test("proposes, checks and writes the rule and both fixtures in the linked worktree", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    const head = git(s.worktree, ["rev-parse", "HEAD"]);

    const redacted = await rules(s, ["propose", ...linked(pair)]);
    for (const marker of markers) expect(redacted.stdout).not.toContain(marker);
    const proposal = data(redacted);
    expect(proposal.checkout).toEqual({
      kind: "linked-worktree",
      folder: "task-worktree",
      branch: "add-work-link",
      uncommittedFiles: 0,
      sourceFilesUncommitted: false,
    });
    expect([proposal.change, proposal.pathDepth, proposal.maxPathDepth]).toEqual(["new", 2, 3]);

    const shown = data(await rules(s, ["propose", ...linked(pair), "--reveal-scope"]));
    expect(shown.candidateRevision).toBe(proposal.candidateRevision);
    expect(shown.scope).toEqual({
      host: "linked-proof.example.invalid",
      pathPrefix: "/tenant-linked/lane-linked",
    });
    expect(shown.examples).toEqual({
      included: workIncluded,
      excluded: neighbourLink,
      boundary: boundaryLink,
    });
    expect(shown.destinationProfile).toBe("Monash");

    const edit = ["add", ...linked(pair), "--if-revision", pair.revision];
    const checked = data(await rules(s, [...edit, "--check"]));
    expect(checked.candidateRevision).toBe(proposal.candidateRevision);
    const guard = ["--if-result", String(proposal.candidateRevision), "--reviewed-scope"];
    const written = data(await rules(s, [...edit, ...guard]));
    expect(written.candidateRevision).toBe(proposal.candidateRevision);
    expect(written.revision).toBe(digest(await readFile(s.rules)));

    const additions = JSON.parse(await readFile(s.additions, "utf8"));
    const negativeId = pair.id.replace("SHARED-PATH-", "NEG-SHARED-");
    expect(additions).toEqual({
      schemaVersion: 1,
      positives: [{ expectedRuleId: pair.id, url: workIncluded }],
      negatives: [
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: negativeId,
          positiveRuleId: pair.id,
          url: neighbourLink,
        },
      ],
      workNegatives: [],
    });
    const listed = data(await rules(s, ["list"])).rules as { id: string }[];
    expect(listed.map((rule) => rule.id)).toContain(pair.id);
    expect(await exists(`${s.additions}.pending`)).toBe(false);

    const diagnose = ["diagnose", pair.work, "--json", "--state-dir", s.stateDir];
    const recheck = await spawn(
      s.pkg.cli("link-intake.ts"),
      [...diagnose, "--rules-file", s.rules, "--target", s.target],
      "",
      s.root,
    );
    const source = (
      JSON.parse(recheck.stdout) as { result: { data: { source: Record<string, unknown> } } }
    ).result.data.source;
    expect([source.matchedRuleId, source.destinationRole]).toEqual([pair.id, "work-profile"]);

    // Source edited, not committed: the branch head stays and exactly the two files changed.
    expect(git(s.worktree, ["rev-parse", "HEAD"])).toBe(head);
    expect(
      git(s.worktree, ["status", "--porcelain"])
        .split("\n")
        .map((line) => line.trim())
        .sort(),
    ).toEqual([
      "M browser-routing/rules.v1.json",
      "M tests/browser-routing/fixtures.added.v1.json",
    ]);
    const again = data(await rules(s, ["propose", "--url-handle", pair.work]));
    expect(again.suggestedId).not.toBe(pair.id);
  }, 120_000);

  test("refuses neighbours that are not independent boundary evidence", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    const asWork = await capture(s, neighbourLink, "work-profile");
    refused(
      await rules(s, ["propose", ...linked({ ...pair, neighbour: asWork })]),
      "negative-expectation-mismatch",
    );
    const otherHost = await capture(s, otherHostLink, "personal-profile");
    refused(
      await rules(s, ["propose", ...linked({ ...pair, neighbour: otherHost })]),
      "negative-not-neighbour",
    );
    const sameLink = await capture(s, workLink, "personal-profile");
    refused(
      await rules(s, ["propose", ...linked({ ...pair, neighbour: sameLink })]),
      "negative-same-as-work-link",
    );
    const boundary = await capture(s, boundaryLink, "personal-profile");
    refused(
      await rules(s, ["propose", ...linked({ ...pair, neighbour: boundary })]),
      "negative-fixture-not-independent",
    );
    // At depth 1 the scope swallows the neighbour, so the negative fixture would route to work.
    refused(await rules(s, ["propose", ...linked(pair, "1")]), "negative-fixture-regression");
    const update = ["update", ...linked(pair), "--if-revision", pair.revision, "--check"];
    refused(await rules(s, update), "invalid-usage");
    const noFixtures = await spawn(
      s.pkg.cli("rule-manage.ts"),
      [
        "propose",
        ...linked(pair),
        "--json",
        "--rules-file",
        s.rules,
        "--link-state-dir",
        s.stateDir,
      ],
      "",
      s.root,
    );
    refused(noFixtures, "paired-files-required");
    expect(git(s.worktree, ["status", "--porcelain"])).toBe("");
  }, 120_000);

  test("writes only in a linked worktree on a named task branch", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    refused(await rules(s, ["propose", ...linked(pair)], layout(s.repo)), "checkout-not-worktree");

    const detached = join(s.root, "detached");
    git(s.repo, ["worktree", "add", "--quiet", "--detach", detached]);
    refused(await rules(s, ["propose", ...linked(pair)], layout(detached)), "checkout-detached");

    git(s.repo, ["checkout", "--quiet", "-b", "trunk"]);
    const onMain = join(s.root, "on-main");
    git(s.repo, ["worktree", "add", "--quiet", onMain, "main"]);
    refused(
      await rules(s, ["propose", ...linked(pair)], layout(onMain)),
      "checkout-default-branch",
    );

    const loose = join(s.root, "not-git");
    const files = layout(loose);
    await mkdir(join(loose, "browser-routing"), { recursive: true, mode: 0o700 });
    await mkdir(join(loose, "tests", "browser-routing"), { recursive: true, mode: 0o700 });
    await copyFile(s.rules, files.rules);
    await copyFile(s.additions, files.additions);
    refused(await rules(s, ["propose", ...linked(pair)], files), "checkout-not-git");
  }, 120_000);

  test("refuses a stale rule file or a fixture file changed after approval", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    const proposal = data(await rules(s, ["propose", ...linked(pair)]));
    const guard = ["--if-result", String(proposal.candidateRevision), "--reviewed-scope"];
    const edit = ["add", ...linked(pair), "--if-revision", pair.revision, ...guard];

    const originalAdditions = await readFile(s.additions, "utf8");
    await writeFile(s.additions, `${originalAdditions}\n`);
    refused(await rules(s, edit), "candidate-changed");
    await writeFile(s.additions, originalAdditions);

    const originalRules = await readFile(s.rules, "utf8");
    await writeFile(s.rules, `${originalRules}\n`);
    refused(await rules(s, edit), "stale-source-revision");
    await writeFile(s.rules, originalRules);
    expect(await exists(`${s.additions}.pending`)).toBe(false);
    data(await rules(s, edit));
  }, 120_000);
});

describe("interrupted paired write", () => {
  // macOS user-immutable flag: rename over the file fails, so the write stops at a real boundary.
  const chflags = (flag: "uchg" | "nouchg", path: string) =>
    expect(Bun.spawnSync(["chflags", flag, path]).exitCode).toBe(0);

  test("fixtures landed without the rule: refuses, then recover rolls the fixtures back", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    const before = {
      rules: await readFile(s.rules, "utf8"),
      additions: await readFile(s.additions, "utf8"),
    };
    chflags("uchg", s.rules);
    try {
      refused(await approvedWrite(s, pair), "filesystem-error", 5);
    } finally {
      chflags("nouchg", s.rules);
    }
    expect(await readFile(s.rules, "utf8")).toBe(before.rules);
    expect(await readFile(s.additions, "utf8")).not.toBe(before.additions);
    expect(await exists(`${s.additions}.pending`)).toBe(true);

    refused(await rules(s, ["propose", ...linked(pair)]), "fixture-write-interrupted");
    const check = ["add", "--url-handle", pair.work, "--id", pair.id, "--path-depth", "2"];
    refused(
      await rules(s, [...check, "--if-revision", pair.revision, "--check"]),
      "fixture-write-interrupted",
    );

    expect(data(await rules(s, ["recover"])).state).toBe("rolled-back");
    expect(await readFile(s.additions, "utf8")).toBe(before.additions);
    expect(await exists(`${s.additions}.pending`)).toBe(false);
    expect(data(await rules(s, ["recover"])).state).toBe("clean");
    data(await approvedWrite(s, pair));
  }, 120_000);

  test("nothing landed: recover clears the journal without touching either file", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    const before = { rules: await readFile(s.rules), additions: await readFile(s.additions) };
    chflags("uchg", s.additions);
    try {
      refused(await approvedWrite(s, pair), "filesystem-error", 5);
    } finally {
      chflags("nouchg", s.additions);
    }
    expect(await exists(`${s.additions}.pending`)).toBe(true);
    expect(data(await rules(s, ["recover"])).state).toBe("not-applied");
    expect(await readFile(s.rules)).toEqual(before.rules);
    expect(await readFile(s.additions)).toEqual(before.additions);
  }, 120_000);

  test("both files landed: recover confirms; any other state stays refused", async () => {
    const s = await space();
    const pair = await capturedPair(s);
    // A second worktree of the same commit shows what the finished write looks like.
    const twin = join(s.root, "twin-worktree");
    git(s.repo, ["worktree", "add", "--quiet", "-b", "twin", twin]);
    data(await approvedWrite(s, pair, layout(twin)));

    chflags("uchg", s.rules);
    try {
      refused(await approvedWrite(s, pair), "filesystem-error", 5);
    } finally {
      chflags("nouchg", s.rules);
    }
    const partialAdditions = await readFile(s.additions, "utf8");
    await writeFile(s.additions, `${partialAdditions}\n`);
    refused(await rules(s, ["recover"]), "fixture-write-unrecognized");
    expect(await exists(`${s.additions}.pending`)).toBe(true);

    await writeFile(s.additions, partialAdditions);
    await copyFile(layout(twin).rules, s.rules);
    expect(data(await rules(s, ["recover"])).state).toBe("completed");
    expect(await exists(`${s.additions}.pending`)).toBe(false);
    expect(await readFile(s.rules)).toEqual(await readFile(layout(twin).rules));
  }, 120_000);
});
