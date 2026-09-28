import { afterEach, describe, expect, test } from "bun:test";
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
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../../browser-routing/", import.meta.url));
const script = resolve(directory, "rule-manage.ts");
const approvedSource = resolve(directory, "rules.v1.json");
const testDirectory = fileURLToPath(new URL("./", import.meta.url));
const approvedFixtureOwner = resolve(testDirectory, "fixtures.ts");
const candidateFixtures = resolve(testDirectory, "rule-manage-process-fixtures.ts");
const packageModules = resolve(directory, "../node_modules");
const expectedIds = [
  "WORK-SUFFIX-01",
  "SHARED-PATH-01",
  "SHARED-PATH-02",
  "SHARED-PATH-03",
  "SHARED-PATH-04",
  "SHARED-PATH-05",
  "SHARED-PATH-06",
  "SHARED-PATH-07",
  "SHARED-PATH-08",
  "FALLBACK-01",
];
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const path of temporaryDirectories.splice(0))
    await rm(path, { recursive: true, force: true });
});

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function sourceCopy() {
  const folder = await mkdtemp(resolve(tmpdir(), "finicky-rules-process-"));
  temporaryDirectories.push(folder);
  await chmod(folder, 0o700);
  const path = resolve(folder, "rules.v1.json");
  await copyFile(approvedSource, path);
  await chmod(path, 0o600);
  const text = await readFile(path, "utf8");
  return { folder, path, text, revision: digest(text) };
}

type FixtureOwner = "approved" | "candidate" | "candidate-without-negative";

// A candidate owner extends an exact approved fixture copy with the hand-authored test evidence.
function fixtureShim(owner: Exclude<FixtureOwner, "approved">): string {
  const negative = owner === "candidate" ? ", candidateNegativeFixture" : "";
  return `import { fixtureInventory as approved } from "./approved-fixtures.ts";
import {
  candidateNegativeFixture,
  candidatePositiveFixture,
} from "./rule-manage-process-fixtures.ts";

export const fixtureInventory = {
  ...approved,
  positives: [...approved.positives, candidatePositiveFixture],
  negatives: [...approved.negatives${negative}],
};
`;
}

// Stages byte-identical checked-in CLI source in a restrictive package copy. Its fixed relative
// fixture import then loads the copy's fixture owner; the CLI has no fixture bypass.
async function stagedPackage(owner: FixtureOwner) {
  const root = await mkdtemp(resolve(tmpdir(), "finicky-rules-package-"));
  temporaryDirectories.push(root);
  await chmod(root, 0o700);
  const sourceFolder = resolve(root, "browser-routing");
  const testFolder = resolve(root, "tests", "browser-routing");
  for (const folder of [sourceFolder, resolve(root, "tests"), testFolder]) {
    await mkdir(folder, { mode: 0o700 });
  }
  const staged: string[] = [];
  for (const name of await readdir(directory)) {
    if (!name.endsWith(".ts")) continue;
    await copyFile(resolve(directory, name), resolve(sourceFolder, name));
    staged.push(resolve(sourceFolder, name));
  }
  if (owner === "approved") {
    await copyFile(approvedFixtureOwner, resolve(testFolder, "fixtures.ts"));
  } else {
    await copyFile(approvedFixtureOwner, resolve(testFolder, "approved-fixtures.ts"));
    await copyFile(candidateFixtures, resolve(testFolder, "rule-manage-process-fixtures.ts"));
    await writeFile(resolve(testFolder, "fixtures.ts"), fixtureShim(owner));
  }
  for (const name of await readdir(testFolder)) staged.push(resolve(testFolder, name));
  for (const path of staged) await chmod(path, 0o400);
  await symlink(packageModules, resolve(root, "node_modules"));
  const cli = resolve(sourceFolder, "rule-manage.ts");
  expect(digest(await readFile(cli, "utf8")) === digest(await readFile(script, "utf8"))).toBe(true);
  return cli;
}

type RunOptions = Readonly<{ cli?: string; cwd?: string; json?: boolean }>;

async function run(path: string, args: readonly string[], input = "", options: RunOptions = {}) {
  const format = options.json === false ? [] : ["--json"];
  const child = Bun.spawn(
    [process.execPath, "run", options.cli ?? script, ...args, "--rules-file", path, ...format],
    {
      cwd: options.cwd ?? resolve(path, ".."),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  child.stdin.write(input);
  child.stdin.end();
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  return { exitCode: await child.exited, stdout: await stdout, stderr: await stderr };
}

function jsonRecord(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("JSON text is not valid");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("JSON text is not an object");
  }
  return parsed as Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("JSON value is not an object");
  }
  return value as Record<string, unknown>;
}

function ruleDocument(text: string): { rules: Record<string, unknown>[] } {
  const document = jsonRecord(text);
  if (document.schemaVersion !== 1 || !Array.isArray(document.rules)) {
    throw new Error("Rules JSON has invalid structure");
  }
  return { rules: document.rules.map(record) };
}

function machineResult(result: Awaited<ReturnType<typeof run>>) {
  expect(result.stdout.trim().split("\n").length).toBe(1);
  expect(result.stderr.length).toBe(0);
  const envelope = jsonRecord(result.stdout);
  expect(envelope.schemaVersion === 1 && envelope.status === "ok").toBe(true);
  return record(envelope.data);
}

function machineError(result: Awaited<ReturnType<typeof run>>, code: string) {
  expect(result.stdout.length).toBe(0);
  expect(result.stderr.trim().split("\n").length).toBe(1);
  const error = jsonRecord(result.stderr);
  expect(error.schemaVersion === 1 && error.status === "error" && error.code === code).toBe(true);
  return error;
}

// Independent oracle: repair questions restated from the CLI contract.
const repairQuestions = {
  fixture: "Which independently authored fixture should change for this scope?",
  port: "Can this route be identified without a port-specific condition?",
  scope: "Has Nathan reviewed the exact scope and an independent negative neighbour?",
  stale: "Refresh the rule list and review the current source before retrying.",
  tenant: "Which tenant or path segment identifies this work surface?",
} as const;

// Hand-authored synthetic candidate; its fixtures live in rule-manage-process-fixtures.ts.
const candidateRule = {
  destinationRole: "work-profile",
  host: "process-proof.example.invalid",
  id: "SHARED-PATH-90",
  kind: "url-prefix",
  negativeFixtureId: "NEG-SHARED-90",
  pathPrefix: "/tenant-proof",
} as const;

describe("rule management CLI with an isolated private source copy", () => {
  test("list, inspect and propose expose redacted machine envelopes", async () => {
    const copy = await sourceCopy();
    const document = ruleDocument(copy.text);
    const privateMatchValues = document.rules.flatMap((rule) =>
      [rule.host, rule.hostSuffix, rule.pathPrefix, rule.bundleId].filter(
        (value): value is string => typeof value === "string" && value.length > 3,
      ),
    );
    expect(privateMatchValues.length > 0).toBe(true);

    const listed = await run(copy.path, ["list"]);
    expect(listed.exitCode).toBe(0);
    const listData = machineResult(listed);
    expect(listData.revision === copy.revision).toBe(true);
    expect(Array.isArray(listData.rules)).toBe(true);
    const listedIds = Array.isArray(listData.rules)
      ? listData.rules.map((rule: unknown) => record(rule).id)
      : [];
    expect(JSON.stringify(listedIds) === JSON.stringify(expectedIds)).toBe(true);

    const inspected = await run(copy.path, ["inspect", "SHARED-PATH-08"]);
    expect(inspected.exitCode).toBe(0);
    const inspectedData = machineResult(inspected);
    expect(
      inspectedData.id === "SHARED-PATH-08" && inspectedData.destinationRole === "work-profile",
    ).toBe(true);

    const proposalInput = "https://private.example.invalid/tenant-secret?token=private-token";
    const proposed = await run(copy.path, ["propose", "--url", "-"], proposalInput);
    expect(proposed.exitCode).toBe(0);
    const proposedData = machineResult(proposed);
    expect(
      proposedData.approval === "required" &&
        proposedData.boundary === "adjacent-path" &&
        proposedData.queryIgnored === true,
    ).toBe(true);

    for (const result of [listed, inspected, proposed]) {
      for (const value of privateMatchValues) {
        expect(result.stdout.includes(value)).toBe(false);
        expect(result.stderr.includes(value)).toBe(false);
      }
      expect(result.stdout.includes("private-token")).toBe(false);
      expect(result.stdout.includes("private.example.invalid")).toBe(false);
      expect(result.stdout.includes("tenant-secret")).toBe(false);
    }
    expect((await readFile(copy.path, "utf8")) === copy.text).toBe(true);
    expect((await stat(copy.path)).mode & 0o777).toBe(0o600);
    expect((await stat(copy.folder)).mode & 0o777).toBe(0o700);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
  });

  test("a guarded update writes once, then rejects a stale revision", async () => {
    const copy = await sourceCopy();
    const document = ruleDocument(copy.text);
    const rule = document.rules.find((item) => item.id === "SHARED-PATH-08");
    if (!rule) throw new Error("Approved test rule is missing");
    const sameRuleWithReorderedKeys = Object.fromEntries(Object.entries(rule).reverse());
    const request = JSON.stringify(sameRuleWithReorderedKeys);
    const args = ["update", "--request", "-", "--if-revision", copy.revision, "--reviewed-scope"];

    const written = await run(copy.path, args, request);
    expect(written.exitCode).toBe(0);
    const updatedText = await readFile(copy.path, "utf8");
    const updated = ruleDocument(updatedText);
    expect(
      updated.rules.length === document.rules.length &&
        updated.rules.every((item, index) => {
          const previous = document.rules[index];
          return (
            previous !== undefined &&
            Object.entries(previous).every(
              ([key, value]) => JSON.stringify(item[key]) === JSON.stringify(value),
            )
          );
        }),
    ).toBe(true);
    expect(digest(updatedText)).not.toBe(copy.revision);
    expect(machineResult(written).revision === digest(updatedText)).toBe(true);
    expect((await stat(copy.path)).mode & 0o777).toBe(0o600);

    const stale = await run(copy.path, args, request);
    expect(stale.exitCode).toBe(2);
    machineError(stale, "stale-source-revision");
    expect((await readFile(copy.path, "utf8")) === updatedText).toBe(true);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
    expect((await readFile(approvedSource, "utf8")) === copy.text).toBe(true);
  });

  test("an orphaned lock refuses writes until the verified stale lock is removed", async () => {
    const copy = await sourceCopy();
    const document = ruleDocument(copy.text);
    const rule = document.rules.find((item) => item.id === "SHARED-PATH-08");
    if (!rule) throw new Error("Approved test rule is missing");
    const request = JSON.stringify(rule);
    const pid = 999_999_999;
    let ownerIsGone = false;
    try {
      process.kill(pid, 0);
    } catch (error) {
      ownerIsGone =
        typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH";
    }
    expect(ownerIsGone).toBe(true);
    const lockPath = `${copy.path}.lock`;
    await writeFile(lockPath, `${JSON.stringify({ pid, revision: copy.revision })}\n`, {
      mode: 0o600,
    });

    const args = ["update", "--request", "-", "--if-revision", copy.revision, "--reviewed-scope"];
    const locked = await run(copy.path, args, request);
    expect(locked.exitCode).toBe(2);
    machineError(locked, "source-locked");
    expect((await readFile(copy.path, "utf8")) === copy.text).toBe(true);
    expect((await readdir(copy.folder)).sort()).toEqual(["rules.v1.json", "rules.v1.json.lock"]);

    await rm(lockPath);
    const recovered = await run(copy.path, args, request);
    expect(recovered.exitCode).toBe(0);
    expect(machineResult(recovered).revision === digest(await readFile(copy.path, "utf8"))).toBe(
      true,
    );
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
    expect((await stat(copy.path)).mode & 0o777).toBe(0o600);
  });

  test("the fixed fixture inventory refuses unapproved add and remove edits", async () => {
    const copy = await sourceCopy();
    const added = await run(
      copy.path,
      ["add", "--request", "-", "--if-revision", copy.revision, "--reviewed-scope"],
      JSON.stringify({
        destinationRole: "work-profile",
        host: "example.invalid",
        id: "WORK-EXACT-02",
        kind: "exact-host",
      }),
    );
    expect(added.exitCode).toBe(2);
    machineError(added, "positive-fixture-inventory");

    const removed = await run(copy.path, [
      "remove",
      "SHARED-PATH-08",
      "--if-revision",
      copy.revision,
    ]);
    expect(removed.exitCode).toBe(2);
    machineError(removed, "positive-fixture-inventory");
    expect((await readFile(copy.path, "utf8")) === copy.text).toBe(true);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
  });

  test("failures keep stable codes, repair questions and exit classes", async () => {
    const copy = await sourceCopy();
    const staleRevision = "0".repeat(64);
    const edit = ["add", "--request", "-", "--if-revision", copy.revision, "--reviewed-scope"];
    const staleEdit = ["add", "--request", "-", "--if-revision", staleRevision, "--reviewed-scope"];
    const rows = [
      { args: ["list", "extra"], code: "invalid-usage", exitCode: 2 },
      {
        args: ["add", "--request", "-", "--reviewed-scope"],
        code: "revision-required",
        exitCode: 2,
      },
      {
        args: ["add", "--request", "-", "--if-revision", copy.revision],
        code: "scope-review-required",
        exitCode: 2,
        question: repairQuestions.scope,
      },
      {
        args: staleEdit,
        code: "stale-source-revision",
        exitCode: 2,
        input: JSON.stringify(candidateRule),
        question: repairQuestions.stale,
      },
      {
        args: edit,
        code: "positive-fixture-inventory",
        exitCode: 2,
        input: JSON.stringify(candidateRule),
        question: repairQuestions.fixture,
      },
      { args: edit, code: "invalid-json", exitCode: 2, input: "{" },
      {
        args: ["propose", "--url", "-"],
        code: "need-tenant-or-path-evidence",
        exitCode: 2,
        input: "https://process-proof.example.invalid/",
        question: repairQuestions.tenant,
      },
      {
        args: ["propose", "--url", "-"],
        code: "port-scope-unsupported",
        exitCode: 2,
        input: "https://process-proof.example.invalid:8443/tenant-proof",
        question: repairQuestions.port,
      },
    ];
    expect(rows.length).toBe(8);
    for (const row of rows) {
      const result = await run(copy.path, row.args, row.input);
      expect(result.exitCode).toBe(row.exitCode);
      expect(machineError(result, row.code).repairQuestion === row.question).toBe(true);
    }

    const missing = resolve(copy.folder, "absent", "rules.v1.json");
    const unreadable = await run(missing, ["list"], "", { cwd: copy.folder });
    expect(unreadable.exitCode).toBe(5);
    expect(machineError(unreadable, "filesystem-error").repairQuestion === undefined).toBe(true);

    const human = await run(copy.path, staleEdit, JSON.stringify(candidateRule), { json: false });
    expect(human.exitCode).toBe(2);
    expect(human.stdout.length).toBe(0);
    expect(
      human.stderr === `rule management failed: stale-source-revision\n${repairQuestions.stale}\n`,
    ).toBe(true);
    expect((await readFile(copy.path, "utf8")) === copy.text).toBe(true);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
  });

  test("a reviewed add and its remove succeed through the staged CLI with authored fixtures", async () => {
    const fixtureOwnerText = await readFile(approvedFixtureOwner, "utf8");
    const copy = await sourceCopy();
    const approvedRules = ruleDocument(copy.text).rules;
    const candidateCli = await stagedPackage("candidate");
    const approvedCli = await stagedPackage("approved");
    const request = JSON.stringify(candidateRule);

    const added = await run(
      copy.path,
      ["add", "--request", "-", "--if-revision", copy.revision, "--reviewed-scope"],
      request,
      { cli: candidateCli },
    );
    expect(added.exitCode).toBe(0);
    const addedText = await readFile(copy.path, "utf8");
    expect(machineResult(added).revision === digest(addedText)).toBe(true);
    const addedRules = ruleDocument(addedText).rules;
    expect(addedRules.map((rule) => rule.id)).toEqual([
      ...expectedIds.slice(0, -1),
      "SHARED-PATH-90",
      "FALLBACK-01",
    ]);
    expect(JSON.stringify(addedRules.at(-2)) === request).toBe(true);
    expect(
      JSON.stringify(addedRules.filter((rule) => rule.id !== "SHARED-PATH-90")) ===
        JSON.stringify(approvedRules),
    ).toBe(true);
    expect((await stat(copy.path)).mode & 0o777).toBe(0o600);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);

    const inspected = machineResult(await run(copy.path, ["inspect", "SHARED-PATH-90"]));
    expect(inspected.negativeFixtureId === "NEG-SHARED-90").toBe(true);

    const removeArgs = ["remove", "SHARED-PATH-90", "--if-revision", digest(addedText)];
    const unevidenced = await run(copy.path, removeArgs, "", { cli: candidateCli });
    expect(unevidenced.exitCode).toBe(2);
    machineError(unevidenced, "positive-fixture-inventory");
    expect((await readFile(copy.path, "utf8")) === addedText).toBe(true);

    const removed = await run(copy.path, removeArgs, "", { cli: approvedCli });
    expect(removed.exitCode).toBe(0);
    expect(machineResult(removed).revision === copy.revision).toBe(true);
    expect((await readFile(copy.path, "utf8")) === copy.text).toBe(true);
    expect((await stat(copy.path)).mode & 0o777).toBe(0o600);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
    expect((await readFile(approvedSource, "utf8")) === copy.text).toBe(true);
    expect((await readFile(approvedFixtureOwner, "utf8")) === fixtureOwnerText).toBe(true);
  });

  test("the staged CLI refuses the candidate without its authored negative neighbour", async () => {
    const copy = await sourceCopy();
    const cli = await stagedPackage("candidate-without-negative");
    const added = await run(
      copy.path,
      ["add", "--request", "-", "--if-revision", copy.revision, "--reviewed-scope"],
      JSON.stringify(candidateRule),
      { cli },
    );
    expect(added.exitCode).toBe(2);
    machineError(added, "negative-fixture-inventory");
    expect((await readFile(copy.path, "utf8")) === copy.text).toBe(true);
    expect(await readdir(copy.folder)).toEqual(["rules.v1.json"]);
  });
});
