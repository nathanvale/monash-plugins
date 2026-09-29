import { afterEach, describe, expect, test } from "bun:test";
import { lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { holdsBaseline } from "./approved-baseline.ts";
import { fixtureInventory as approvedInventory } from "./fixtures.ts";
import {
  approvedFixtureOwner,
  approvedSource,
  approvedSourceCopy,
  digest,
  type FixtureSelection,
  removeTemporaryDirectories,
  restrictiveDirectory,
  type StagedPackage,
  stagedPackage,
} from "./process-staging.ts";
import {
  journeyCopiedNegativeFixture,
  journeyNegativeFixture,
} from "./rule-manage-process-fixtures.ts";

// Captured link to reviewable rule change, through the real link and rule CLIs staged in a
// restrictive package copy with a mode-600 copy of the approved rules, a temporary link state
// directory, and an absent temporary Finicky target.

const liveTarget = join(homedir(), ".finicky.js");
const defaultLinkState = join(homedir(), ".local", "state", "monash-tools", "link-intake");

// Independent oracle: hand-authored synthetic links, never derived from CLI output.
const workLink =
  "https://journey-proof.example.invalid/tenant-journey/lane-journey/42?ticket=query-journey";
const personalLink = "https://journey-proof.example.invalid/tenant-journey/personal-journey/9";
const movedLink = "https://journey-proof.example.invalid/moved-journey/items/1";
const markers = [
  "journey-proof",
  "tenant-journey",
  "lane-journey",
  "personal-journey",
  "moved-journey",
  "board-journey",
  "other-journey",
  "query-journey",
] as const;
const authoredPair: FixtureSelection = {
  positives: ["journeyPositiveFixture"],
  negatives: ["journeyNegativeFixture"],
};
const addedPositive = `$.positives[${approvedInventory.positives.length}]`;
const addedNegative = `$.negatives[${approvedInventory.negatives.length}]`;

async function optionalDigest(path: string): Promise<string | null> {
  const bytes = await readFile(path).catch(() => null);
  return bytes ? digest(bytes) : null;
}

async function entries(path: string): Promise<string[] | null> {
  return readdir(path)
    .then((names) => names.sort())
    .catch(() => null);
}

const initialState = {
  source: await optionalDigest(approvedSource),
  fixtures: await optionalDigest(approvedFixtureOwner),
  liveTarget: await optionalDigest(liveTarget),
  linkState: await entries(defaultLinkState),
};

afterEach(removeTemporaryDirectories);

type Run = Readonly<{ exitCode: number; stdout: string; stderr: string }>;

// Hermetic defaults: an ambient MONASH_TOOLS_HOME would change every envelope's defaultsSource.
const homeDefaults = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name !== "MONASH_TOOLS_HOME"),
);

// Every machine-mode run, for the privacy scan.
const machineRuns: Run[] = [];

type Journey = Readonly<{
  pkg: StagedPackage;
  root: string;
  sourceFolder: string;
  source: string;
  original: string;
  stateDir: string;
  target: string;
}>;

async function journey(selection: FixtureSelection = {}): Promise<Journey> {
  const pkg = await stagedPackage(selection);
  const root = await restrictiveDirectory("finicky-rule-journey-");
  const sourceFolder = join(root, "source");
  await mkdir(sourceFolder, { mode: 0o700 });
  const copy = await approvedSourceCopy(sourceFolder);
  return {
    pkg,
    root,
    sourceFolder,
    source: copy.path,
    original: copy.text,
    stateDir: join(root, "links"),
    target: join(root, ".finicky.js"),
  };
}

async function spawn(
  cli: string,
  args: readonly string[],
  input: string,
  cwd: string,
  json: boolean,
): Promise<Run> {
  // A link or synthetic marker never enters argv; links arrive on stdin or by handle.
  expect(
    args.some((arg) => arg.includes("://") || markers.some((part) => arg.includes(part))),
  ).toBe(false);
  const child = Bun.spawn([process.execPath, "run", cli, ...args], {
    cwd,
    env: homeDefaults,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(input);
  child.stdin.end();
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  const run = { exitCode: await child.exited, stdout: await stdout, stderr: await stderr };
  if (json) machineRuns.push(run);
  return run;
}

function link(space: Journey, args: readonly string[], input = ""): Promise<Run> {
  const evaluates = args[0] === "capture" || args[0] === "diagnose";
  const paths = evaluates ? ["--rules-file", space.source, "--target", space.target] : [];
  const full = [...args, "--json", "--state-dir", space.stateDir, ...paths];
  return spawn(space.pkg.cli("link-intake.ts"), full, input, space.root, true);
}

function rules(
  space: Journey,
  args: readonly string[],
  options: { human?: boolean; input?: string } = {},
) {
  const linkState = args.includes("--url-handle") ? ["--link-state-dir", space.stateDir] : [];
  const format = options.human ? [] : ["--json"];
  const full = [...args, ...linkState, "--rules-file", space.source, ...format];
  return spawn(
    space.pkg.cli("rule-manage.ts"),
    full,
    options.input ?? "",
    space.root,
    !options.human,
  );
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("JSON value is not an object");
  }
  return value as Record<string, unknown>;
}

// Parse failures stay generic so a failure message never echoes CLI output.
function jsonRecord(text: string): Record<string, unknown> {
  try {
    return record(JSON.parse(text));
  } catch {
    throw new Error("CLI output is not one JSON object");
  }
}

function ok(run: Run): Record<string, unknown> {
  expect(run.exitCode).toBe(0);
  expect(run.stderr.length).toBe(0);
  expect(run.stdout.trim().split("\n").length).toBe(1);
  const envelope = jsonRecord(run.stdout);
  expect(envelope.schemaVersion === 1 && envelope.status === "ok").toBe(true);
  return record(envelope.data);
}

function refused(run: Run, code: string, path?: string): void {
  expect(run.exitCode).toBe(2);
  expect(run.stdout.length).toBe(0);
  const error = jsonRecord(run.stderr);
  expect([error.schemaVersion, error.status, error.code, error.path]).toEqual([
    1,
    "error",
    code,
    path,
  ]);
  expect(typeof error.repairQuestion).toBe("string");
}

async function capture(
  space: Journey,
  url: string,
  expected: "work-profile" | "personal-profile",
): Promise<Record<string, unknown>> {
  const run = await link(space, ["capture", "--url", "-", "--expect", expected], `${url}\n`);
  expect(run.exitCode).toBe(0);
  return record(jsonRecord(run.stdout).result).data as Record<string, unknown>;
}

async function handleFor(
  space: Journey,
  url: string,
  expected: "work-profile" | "personal-profile" = "work-profile",
) {
  return String((await capture(space, url, expected)).handle);
}

async function diagnosis(space: Journey, handle: string): Promise<Record<string, unknown>> {
  const run = await link(space, ["diagnose", handle]);
  expect(run.exitCode).toBe(0);
  return record(record(record(jsonRecord(run.stdout).result).data).source);
}

async function currentRevision(space: Journey): Promise<string> {
  return digest(await readFile(space.source, "utf8"));
}

async function expectSource(space: Journey, text: string): Promise<void> {
  expect((await readFile(space.source, "utf8")) === text).toBe(true);
  expect((await stat(space.source)).mode & 0o777).toBe(0o600);
  // No lock or temporary survives beside the rule file.
  expect(await readdir(space.sourceFolder)).toEqual(["rules.v1.json"]);
}

// The staged copy's IDs before any edit: the oracle for where an edit inserts its rule.
async function originalIds(space: Journey): Promise<unknown[]> {
  const rules = jsonRecord(space.original).rules as {
    id: string;
    kind: string;
    destinationRole: string;
  }[];
  expect(holdsBaseline(rules)).toBe(true);
  return rules.map((rule) => rule.id);
}

async function ruleIds(space: Journey): Promise<unknown[]> {
  const document = jsonRecord(await readFile(space.source, "utf8"));
  return (document.rules as unknown[]).map((rule) => record(rule).id);
}

const edit = (handle: string, depth: string, id = "SHARED-PATH-91") => [
  "--url-handle",
  handle,
  "--id",
  id,
  "--path-depth",
  depth,
];

// SHARED-PATH-91 at /tenant-journey as Nathan would author it: keys in the approved file's order.
const authoredRule = {
  destinationRole: "work-profile",
  host: "journey-proof.example.invalid",
  id: "SHARED-PATH-91",
  kind: "url-prefix",
  negativeFixtureId: "NEG-SHARED-91",
  pathPrefix: "/tenant-journey",
};

function request(space: Journey, args: readonly string[], rule: unknown = authoredRule) {
  return rules(space, [...args.slice(0, 1), "--request", "-", ...args.slice(1)], {
    input: JSON.stringify(rule),
  });
}

// Proposes, checks, and writes one handle edit with the candidate Nathan approved.
async function approvedEdit(
  space: Journey,
  command: "add" | "update",
  handle: string,
  depth: string,
): Promise<string> {
  const revision = await currentRevision(space);
  const proposal = ok(await rules(space, ["propose", ...edit(handle, depth)]));
  const candidate = String(proposal.candidateRevision);
  const checked = ok(
    await rules(space, [command, ...edit(handle, depth), "--if-revision", revision, "--check"]),
  );
  expect(checked.candidateRevision === candidate).toBe(true);
  const guard = ["--if-revision", revision, "--if-result", candidate, "--reviewed-scope"];
  const written = ok(await rules(space, [command, ...edit(handle, depth), ...guard]));
  expect(written.revision === candidate && (await currentRevision(space)) === candidate).toBe(true);
  return candidate;
}

describe("captured link to reviewable rule change", () => {
  // Wrong behaviour caught: propose leaks the captured scope into machine output, omits the
  // binding Nathan needs, or its candidate does not match the human exact-scope view.
  test("propose returns a redacted candidate and human mode shows the exact scope", async () => {
    const space = await journey();
    const handle = await handleFor(space, workLink);
    const revision = await currentRevision(space);

    const suggested = ok(await rules(space, ["propose", "--url-handle", handle]));
    // An unused shared-path ID; the engine's baseline row pins the exact next number.
    const unused = !(await originalIds(space)).includes(suggested.suggestedId);
    expect(/^SHARED-PATH-\d{2}$/.test(String(suggested.suggestedId)) && unused).toBe(true);
    expect([suggested.pathDepth, suggested.maxPathDepth, suggested.revision === revision]).toEqual([
      3,
      3,
      true,
    ]);
    expect("candidateRevision" in suggested || "fixtureBinding" in suggested).toBe(false);
    // Depth only narrows the three captured segments; it never reaches host-wide.
    for (const depth of ["0", "4"]) {
      refused(await rules(space, ["propose", ...edit(handle, depth)]), "path-depth-out-of-range");
    }

    const proposal = ok(await rules(space, ["propose", ...edit(handle, "1")]));
    const candidate = String(proposal.candidateRevision);
    expect(/^[a-f0-9]{64}$/.test(candidate) && candidate !== revision).toBe(true);
    expect(proposal.revision === revision).toBe(true);
    expect({ ...proposal, revision: "current", candidateRevision: "candidate" } as unknown).toEqual(
      {
        kind: "url-prefix",
        scope: "exact-host-and-path",
        boundary: "adjacent-path",
        approval: "required",
        queryIgnored: true,
        defaultsSource: "home",
        id: "SHARED-PATH-91",
        destinationRole: "work-profile",
        pathDepth: 1,
        maxPathDepth: 3,
        change: "new",
        revision: "current",
        candidateRevision: "candidate",
        fixtureBinding: {
          positive: { list: "positives", expectedRuleId: "SHARED-PATH-91" },
          negative: {
            list: "negatives",
            fixtureId: "NEG-SHARED-91",
            positiveRuleId: "SHARED-PATH-91",
            expectedRuleId: "FALLBACK-01",
          },
        },
      },
    );

    // Nathan's own-terminal view: exact scope, generated JSON, role and the same candidate.
    const human = await rules(space, ["propose", ...edit(handle, "1")], { human: true });
    expect(human.exitCode).toBe(0);
    for (const text of [
      "journey-proof.example.invalid/tenant-journey (path depth 1 of 3)",
      '"pathPrefix": "/tenant-journey"',
      '"negativeFixtureId": "NEG-SHARED-91"',
      "Destination: work-profile",
      `Boundary example: ${journeyCopiedNegativeFixture.url}`,
      `Candidate revision: ${candidate}`,
    ]) {
      expect(human.stdout.includes(text)).toBe(true);
    }
    expect(human.stdout.includes("query-journey")).toBe(false);
    await expectSource(space, space.original);
  });

  // Wrong behaviour caught: a check that passes, or writes, before both fixtures exist.
  test("check names the missing fixture list and writes nothing", async () => {
    const space = await journey();
    const handle = await handleFor(space, workLink);
    const revision = await currentRevision(space);
    const check = ["add", ...edit(handle, "1"), "--if-revision", revision, "--check"];

    refused(await rules(space, check), "positive-fixture-inventory", "$.positives");
    await space.pkg.setFixtures({ positives: ["journeyPositiveFixture"] });
    refused(await rules(space, check), "negative-fixture-inventory", "$.negatives");
    await expectSource(space, space.original);
  });

  // Wrong behaviour caught: the CLI's own boundary example admitted as independent evidence, or
  // another rule's evidence judged against this candidate.
  test("a negative copied from the boundary suggestion is not independent", async () => {
    const space = await journey({
      positives: ["journeyPositiveFixture"],
      negatives: ["journeyCopiedNegativeFixture"],
    });
    const handle = await handleFor(space, workLink);
    const revision = await currentRevision(space);
    const candidate = String(
      ok(await rules(space, ["propose", ...edit(handle, "1")])).candidateRevision,
    );
    const copied = "negative-fixture-not-independent";
    refused(
      await rules(space, ["add", ...edit(handle, "1"), "--if-revision", revision, "--check"]),
      copied,
      addedNegative,
    );
    const guard = ["--if-revision", revision, "--if-result", candidate, "--reviewed-scope"];
    refused(await rules(space, ["add", ...edit(handle, "1"), ...guard]), copied, addedNegative);
    await expectSource(space, space.original);

    // SHARED-PATH-92's own negative equals SHARED-PATH-91's suggestion; it is not judged.
    const other = {
      destinationRole: "work-profile",
      host: "journey-proof.example.invalid",
      id: "SHARED-PATH-92",
      kind: "url-prefix",
      negativeFixtureId: "NEG-SHARED-92",
      pathPrefix: "/other-journey",
    };
    await space.pkg.setFixtures({
      positives: ["otherRulePositiveFixture"],
      negatives: ["otherRuleNegativeFixture"],
    });
    const request = ["add", "--request", "-", "--if-revision", revision, "--reviewed-scope"];
    ok(await rules(space, request, { input: JSON.stringify(other) }));
    await space.pkg.setFixtures({
      positives: ["otherRulePositiveFixture", "journeyPositiveFixture"],
      negatives: ["otherRuleNegativeFixture", "journeyNegativeFixture"],
    });
    await approvedEdit(space, "add", handle, "1");
    expect(await ruleIds(space)).toEqual([
      ...(await originalIds(space)).slice(0, -1),
      "SHARED-PATH-92",
      "SHARED-PATH-91",
      "FALLBACK-01",
    ]);
  });

  // Wrong behaviour caught: a write without Nathan's attestation or with a different candidate,
  // a write that disturbs approved rules, or a new rule the same handle cannot reach.
  test("the approved candidate writes once, preserves approved rules, and re-diagnoses", async () => {
    const space = await journey(authoredPair);
    const handle = await handleFor(space, workLink);
    const revision = await currentRevision(space);
    const candidate = String(
      ok(await rules(space, ["propose", ...edit(handle, "1")])).candidateRevision,
    );
    const checked = ok(
      await rules(space, ["add", ...edit(handle, "1"), "--if-revision", revision, "--check"]),
    );
    expect({ ...checked, revision: checked.revision === revision } as unknown).toEqual({
      id: "SHARED-PATH-91",
      change: "new",
      defaultsSource: "home",
      revision: true,
      candidateRevision: candidate,
    });

    const write = ["add", ...edit(handle, "1"), "--if-revision", revision];
    refused(await rules(space, write), "scope-review-required");
    refused(await rules(space, [...write, "--reviewed-scope"]), "result-required");
    const wrong = [...write, "--if-result", revision, "--reviewed-scope"];
    refused(await rules(space, wrong), "candidate-changed");
    await expectSource(space, space.original);

    const written = ok(
      await rules(space, [...write, "--if-result", candidate, "--reviewed-scope"]),
    );
    expect(written).toEqual({
      id: "SHARED-PATH-91",
      change: "new",
      defaultsSource: "home",
      revision: candidate,
    });
    const addedText = await readFile(space.source, "utf8");
    expect(digest(addedText) === candidate).toBe(true);
    await expectSource(space, addedText);

    // Removing the inserted rule's JSON yields the approved bytes: IDs, order and destinations.
    expect(await ruleIds(space)).toEqual([
      ...(await originalIds(space)).slice(0, -1),
      "SHARED-PATH-91",
      "FALLBACK-01",
    ]);
    const document = jsonRecord(addedText);
    const kept = (document.rules as unknown[]).filter(
      (rule) => record(rule).id !== "SHARED-PATH-91",
    );
    expect(`${JSON.stringify({ ...document, rules: kept }, null, 2)}\n` === space.original).toBe(
      true,
    );

    const source = await diagnosis(space, handle);
    expect([source.matchedRuleId, source.destinationRole, source.revision === candidate]).toEqual([
      "SHARED-PATH-91",
      "work-profile",
      true,
    ]);
    const neighbour = record(
      (await capture(space, journeyNegativeFixture.url, "personal-profile")).source,
    );
    expect([neighbour.matchedRuleId, neighbour.destinationRole]).toEqual([
      "FALLBACK-01",
      "personal-profile",
    ]);
  });

  // Wrong behaviour caught: a check or write against a source changed after propose.
  test("a source change after propose refuses the check and the write", async () => {
    const space = await journey(authoredPair);
    const handle = await handleFor(space, workLink);
    const revision = await currentRevision(space);
    const candidate = String(
      ok(await rules(space, ["propose", ...edit(handle, "1")])).candidateRevision,
    );
    const handEdited = `${space.original}\n`;
    await writeFile(space.source, handEdited);

    const guard = ["--if-revision", revision];
    refused(
      await rules(space, ["add", ...edit(handle, "1"), ...guard, "--check"]),
      "stale-source-revision",
    );
    const write = [...guard, "--if-result", candidate, "--reviewed-scope"];
    refused(await rules(space, ["add", ...edit(handle, "1"), ...write]), "stale-source-revision");
    await expectSource(space, handEdited);
  });

  // Wrong behaviour caught: an expired handle still usable, or an approval that dies with it.
  test("an expired handle is refused and deleted; a recapture keeps the approved candidate", async () => {
    const space = await journey(authoredPair);
    const first = await handleFor(space, workLink);
    const revision = await currentRevision(space);
    const approved = String(
      ok(await rules(space, ["propose", ...edit(first, "1")])).candidateRevision,
    );
    // Rewrites the stored capture time (mode stays 600) to stand in for the clock passing.
    const path = join(space.stateDir, `${first}.json`);
    const stored = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...stored, capturedAt: "2000-01-01T00:00:00.000Z" }));

    const check = ["add", ...edit(first, "1"), "--if-revision", revision, "--check"];
    refused(await rules(space, check), "link-expired");
    expect(
      await lstat(path).then(
        () => true,
        () => false,
      ),
    ).toBe(false);

    const second = await handleFor(space, workLink);
    const again = ok(await rules(space, ["propose", ...edit(second, "1")]));
    expect(again.candidateRevision === approved).toBe(true);
    const guard = ["--if-revision", revision, "--if-result", approved, "--reviewed-scope"];
    const written = ok(await rules(space, ["add", ...edit(second, "1"), ...guard]));
    expect(written.revision === approved).toBe(true);
  });

  // Wrong behaviour caught: a personal-profile capture turned into a work route.
  test("a personal-profile handle cannot become a work route", async () => {
    const space = await journey(authoredPair);
    const handle = await handleFor(space, workLink, "personal-profile");
    const revision = await currentRevision(space);
    const mismatch = "expectation-mismatch";
    refused(await rules(space, ["propose", "--url-handle", handle]), mismatch);
    refused(await rules(space, ["propose", ...edit(handle, "1")]), mismatch);
    refused(
      await rules(space, ["add", ...edit(handle, "1"), "--if-revision", revision, "--check"]),
      mismatch,
    );
    const guard = ["--if-revision", revision, "--if-result", revision, "--reviewed-scope"];
    refused(await rules(space, ["add", ...edit(handle, "1"), ...guard]), mismatch);
    await expectSource(space, space.original);
  });

  // Wrong behaviour caught: an update that misreports its change, keeps a stale positive, moves
  // the rule, or leaves the personal link on the work route.
  test("updates narrow, broaden and move one rule in place from work handles", async () => {
    const space = await journey(authoredPair);
    const work = await handleFor(space, workLink);
    await approvedEdit(space, "add", work, "1");
    const personalCapture = await capture(space, personalLink, "personal-profile");
    expect(personalCapture.finding).toBe("source-routes-to-work");
    expect(record(personalCapture.source).matchedRuleId).toBe("SHARED-PATH-91");
    const personal = String(personalCapture.handle);

    const classes = [];
    for (const depth of ["1", "2", "3"]) {
      classes.push(ok(await rules(space, ["propose", ...edit(work, depth)])).change);
    }
    // Independent oracle: the current scope is depth 1 of the captured work link.
    expect(classes).toEqual(["same", "narrows", "narrows"]);

    const narrow = ["update", ...edit(work, "2"), "--if-revision", await currentRevision(space)];
    refused(
      await rules(space, [...narrow, "--check"]),
      "positive-fixture-regression",
      addedPositive,
    );
    await space.pkg.setFixtures({
      positives: ["journeyNarrowPositiveFixture"],
      negatives: ["journeyNarrowNegativeFixture"],
    });
    await approvedEdit(space, "update", work, "2");
    expect((await diagnosis(space, personal)).destinationRole).toBe("personal-profile");
    expect((await diagnosis(space, work)).matchedRuleId).toBe("SHARED-PATH-91");

    expect(ok(await rules(space, ["propose", ...edit(work, "1")])).change).toBe("broadens");
    const broaden = ["update", ...edit(work, "1"), "--if-revision", await currentRevision(space)];
    refused(
      await rules(space, [...broaden, "--check"]),
      "negative-fixture-regression",
      addedNegative,
    );
    await space.pkg.setFixtures({
      positives: ["journeyNarrowPositiveFixture"],
      negatives: ["journeyNegativeFixture"],
    });
    await approvedEdit(space, "update", work, "1");

    const moved = await handleFor(space, movedLink);
    expect(ok(await rules(space, ["propose", ...edit(moved, "1")])).change).toBe("moves");
    await space.pkg.setFixtures({
      positives: ["journeyMovedPositiveFixture"],
      negatives: ["journeyMovedNegativeFixture"],
    });
    await approvedEdit(space, "update", moved, "1");
    expect((await diagnosis(space, moved)).matchedRuleId).toBe("SHARED-PATH-91");
    expect((await diagnosis(space, work)).destinationRole).toBe("personal-profile");
    expect(await ruleIds(space)).toEqual([
      ...(await originalIds(space)).slice(0, -1),
      "SHARED-PATH-91",
      "FALLBACK-01",
    ]);

    const revision = await currentRevision(space);
    const add = ["add", ...edit(moved, "1"), "--if-revision", revision, "--check"];
    refused(await rules(space, add), "duplicate-id");
    const suffix = ["update", ...edit(moved, "1", "WORK-SUFFIX-01"), "--if-revision", revision];
    refused(await rules(space, [...suffix, "--check"]), "unsupported-link-update");
  });

  // Wrong behaviour caught: a removal that passes while fixtures still cite the rule, or that
  // does not restore the exact approved file.
  test("remove names the list still citing the rule, then restores the approved bytes", async () => {
    const space = await journey(authoredPair);
    const work = await handleFor(space, workLink);
    const added = await approvedEdit(space, "add", work, "1");
    const remove = ["remove", "SHARED-PATH-91", "--if-revision", added];

    refused(
      await rules(space, [...remove, "--check"]),
      "positive-fixture-inventory",
      "$.positives",
    );
    await space.pkg.setFixtures({ negatives: ["journeyNegativeFixture"] });
    refused(
      await rules(space, [...remove, "--check"]),
      "negative-fixture-inventory",
      "$.negatives",
    );
    await space.pkg.setFixtures({});
    const checked = ok(await rules(space, [...remove, "--check"]));
    expect(checked.candidateRevision === digest(space.original)).toBe(true);

    const removed = ok(await rules(space, remove));
    expect(removed.revision === digest(space.original)).toBe(true);
    await expectSource(space, space.original);
    expect((await diagnosis(space, work)).matchedRuleId).toBe("FALLBACK-01");
  });

  // Wrong behaviour caught: a request check that passes or writes before both fixtures exist, a
  // new rule admitted on the CLI's own boundary suggestion, a routine manual update re-judged, or
  // a request or removal written from a candidate other than the one Nathan approved.
  test("a request edit checks, judges a new rule's neighbour, and writes the approved candidate", async () => {
    const space = await journey();
    const revision = await currentRevision(space);
    const check = ["add", "--if-revision", revision, "--check"];

    refused(await request(space, check), "positive-fixture-inventory", "$.positives");
    await space.pkg.setFixtures({ positives: ["journeyPositiveFixture"] });
    refused(await request(space, check), "negative-fixture-inventory", "$.negatives");
    await space.pkg.setFixtures({
      positives: ["journeyPositiveFixture"],
      negatives: ["journeyCopiedNegativeFixture"],
    });
    const copied = "negative-fixture-not-independent";
    refused(await request(space, check), copied, addedNegative);
    const reviewedAdd = ["add", "--if-revision", revision, "--reviewed-scope"];
    refused(await request(space, reviewedAdd), copied, addedNegative);
    await expectSource(space, space.original);

    await space.pkg.setFixtures(authoredPair);
    const checked = ok(await request(space, check));
    const candidate = String(checked.candidateRevision);
    expect(checked.revision === revision && /^[a-f0-9]{64}$/.test(candidate)).toBe(true);
    expect(candidate === revision).toBe(false);
    await expectSource(space, space.original);

    refused(await request(space, [...reviewedAdd, "--if-result", revision]), "candidate-changed");
    await expectSource(space, space.original);
    const written = ok(await request(space, [...reviewedAdd, "--if-result", candidate]));
    expect(written.revision === candidate && (await currentRevision(space)) === candidate).toBe(
      true,
    );
    expect(await ruleIds(space)).toEqual([
      ...(await originalIds(space)).slice(0, -1),
      "SHARED-PATH-91",
      "FALLBACK-01",
    ]);

    // A manual update keeps reviewed evidence, even a neighbour shaped like the suggestion.
    await space.pkg.setFixtures({
      positives: ["journeyPositiveFixture"],
      negatives: ["journeyCopiedNegativeFixture"],
    });
    const updated = ok(await request(space, ["update", "--if-revision", candidate, "--check"]));
    expect(updated.candidateRevision === candidate).toBe(true);

    await space.pkg.setFixtures({});
    const remove = ["remove", "SHARED-PATH-91", "--if-revision", candidate];
    const removal = String(ok(await rules(space, [...remove, "--check"])).candidateRevision);
    expect(removal === digest(space.original)).toBe(true);
    refused(await rules(space, [...remove, "--if-result", candidate]), "candidate-changed");
    expect((await currentRevision(space)) === candidate).toBe(true);
    ok(await rules(space, [...remove, "--if-result", removal]));
    await expectSource(space, space.original);
  });

  // Wrong behaviour caught: a manual update that moves a url-prefix scope admitted on the CLI's
  // suggestion for the new scope, or written without refusing before any byte changes.
  test("a request update that moves a scope judges its new neighbour", async () => {
    const space = await journey(authoredPair);
    ok(
      await request(space, [
        "add",
        "--if-revision",
        await currentRevision(space),
        "--reviewed-scope",
      ]),
    );
    const reviewed = await readFile(space.source, "utf8");
    const revision = digest(reviewed);
    const moved = { ...authoredRule, pathPrefix: "/moved-journey" };
    const check = ["update", "--if-revision", revision, "--check"];
    const write = ["update", "--if-revision", revision, "--reviewed-scope"];

    await space.pkg.setFixtures({
      positives: ["journeyMovedPositiveFixture"],
      negatives: ["journeyMovedCopiedNegativeFixture"],
    });
    const copied = "negative-fixture-not-independent";
    refused(await request(space, check, moved), copied, addedNegative);
    refused(await request(space, write, moved), copied, addedNegative);
    await expectSource(space, reviewed);

    await space.pkg.setFixtures({
      positives: ["journeyMovedPositiveFixture"],
      negatives: ["journeyMovedNegativeFixture"],
    });
    const candidate = String(ok(await request(space, check, moved)).candidateRevision);
    expect(candidate === revision).toBe(false);
    const written = ok(await request(space, [...write, "--if-result", candidate], moved));
    expect(written.revision === candidate && (await currentRevision(space)) === candidate).toBe(
      true,
    );
    expect(await ruleIds(space)).toEqual([
      ...(await originalIds(space)).slice(0, -1),
      "SHARED-PATH-91",
      "FALLBACK-01",
    ]);
    const movedHandle = await handleFor(space, movedLink);
    expect((await diagnosis(space, movedHandle)).matchedRuleId).toBe("SHARED-PATH-91");
  });

  // Wrong behaviour caught: a same-scope link update of a reviewed rule asks Nathan to re-author
  // its approved neighbour, or rewrites the rule's bytes in the CLI's own key order.
  test("a same-scope handle update of a reviewed rule writes nothing", async () => {
    const space = await journey(authoredPair);
    const reviewedAdd = ["add", "--if-revision", await currentRevision(space), "--reviewed-scope"];
    ok(await request(space, reviewedAdd));
    // Nathan's reviewed neighbour has the suggestion's shape, as every approved url-prefix one does.
    await space.pkg.setFixtures({
      positives: ["journeyPositiveFixture"],
      negatives: ["journeyCopiedNegativeFixture"],
    });
    const reviewed = await readFile(space.source, "utf8");
    const revision = digest(reviewed);
    const inode = (await stat(space.source)).ino;
    const work = await handleFor(space, workLink);

    const proposal = ok(await rules(space, ["propose", ...edit(work, "1")]));
    expect(proposal.change === "same" && proposal.candidateRevision === revision).toBe(true);
    const guard = ["--if-revision", revision];
    const checked = ok(await rules(space, ["update", ...edit(work, "1"), ...guard, "--check"]));
    expect(checked.candidateRevision === revision).toBe(true);
    const write = [...guard, "--if-result", revision, "--reviewed-scope"];
    const written = ok(await rules(space, ["update", ...edit(work, "1"), ...write]));
    expect(written).toEqual({
      id: "SHARED-PATH-91",
      change: "same",
      defaultsSource: "home",
      revision,
    });
    await expectSource(space, reviewed);
    expect((await stat(space.source)).ino).toBe(inode);
  });

  // Wrong behaviour caught: any machine-mode output that carries a captured scope.
  test("no machine-mode output carries a synthetic host, path or query marker", () => {
    expect(machineRuns.length >= 60).toBe(true);
    for (const run of machineRuns) {
      expect(markers.some((part) => run.stdout.includes(part) || run.stderr.includes(part))).toBe(
        false,
      );
    }
  });

  // Wrong behaviour caught: a journey step that touches the checkout's approved data, the live
  // Finicky target, or the default link state.
  test("the checkout rules, fixtures, live target and default link state are unchanged", async () => {
    expect((await optionalDigest(approvedSource)) === initialState.source).toBe(true);
    expect((await optionalDigest(approvedFixtureOwner)) === initialState.fixtures).toBe(true);
    expect((await optionalDigest(liveTarget)) === initialState.liveTarget).toBe(true);
    expect(await entries(defaultLinkState)).toEqual(initialState.linkState);
  });
});
