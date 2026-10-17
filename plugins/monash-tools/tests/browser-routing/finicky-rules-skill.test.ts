import { describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fixtureInventory,
  negativeSharedFixtures,
  positiveRoutingFixtures,
  rejectedRoutingFixtures,
  suffixBoundaryFixture,
} from "./fixtures.ts";
import { syntheticRules, workLink } from "./link-intake-fixtures.ts";

const packageRoot = join(import.meta.dir, "../..");
const skillRoot = join(packageRoot, "skills/finicky-rules");
const manifests = [
  join(packageRoot, ".claude-plugin/plugin.json"),
  join(packageRoot, ".codex-plugin/plugin.json"),
];

async function skillFiles(): Promise<string[]> {
  const entries = await readdir(skillRoot, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

// Read the linked procedures an agent reaches, preserving every safety assertion below.
async function skillInstructions(): Promise<string> {
  const entry = await readFile(join(skillRoot, "SKILL.md"), "utf8");
  const procedures = [
    "references/check-link.md",
    "references/change-route.md",
    "references/installation.md",
    "references/raycast-add.md",
  ];
  const texts = await Promise.all(
    procedures.map(async (path) => {
      expect(entry.includes(`](${path})`)).toBe(true);
      return readFile(join(skillRoot, path), "utf8");
    }),
  );
  // Assertions compare visible instruction text, independent of Markdown link markup.
  return [...texts, entry].join("\n").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

function hostAndPath(host: string, path: string): string[] {
  return path.length > 1 ? [host, `${host}${path}`] : [host];
}

// Package file paths, as the skill spells them, for spotting a generic path prefix.
async function packagePaths(): Promise<string> {
  const entries = await readdir(packageRoot, { recursive: true });
  return entries
    .filter((path) => !/(^|\/)(node_modules|dist)(\/|$)/.test(path))
    .map((path) => `plugins/monash-tools/${path}`)
    .join("\n");
}

// Hosts, host-anchored paths, URLs, and every bare path prefix that is not a substring of a
// package file path; a colliding generic prefix would match the skill's own path pointers.
async function privateLiterals(): Promise<{ literals: string[]; collidingPaths: number }> {
  const document = JSON.parse(
    await readFile(join(packageRoot, "browser-routing/rules.v1.json"), "utf8"),
  ) as { rules: Record<string, unknown>[] };
  const barePaths: string[] = [];
  const ruleValues = document.rules.flatMap((rule) => {
    const text = (key: string) => (typeof rule[key] === "string" ? rule[key] : undefined);
    const host = text("host");
    const pathPrefix = text("pathPrefix") ?? "";
    if (pathPrefix.length > 1) barePaths.push(pathPrefix);
    return [
      ...(host ? hostAndPath(host, pathPrefix) : []),
      ...[text("hostSuffix"), text("bundleId")].filter((value) => value !== undefined),
    ];
  });
  const fixtureUrls = [
    ...positiveRoutingFixtures,
    ...negativeSharedFixtures,
    suffixBoundaryFixture,
    ...rejectedRoutingFixtures,
  ].flatMap((fixture) => ("url" in fixture ? [fixture.url] : []));
  const fixtureParts = fixtureUrls.flatMap((text) => {
    try {
      const url = new URL(text);
      if (url.pathname.length > 1) barePaths.push(url.pathname);
      return hostAndPath(url.hostname, url.pathname);
    } catch {
      return [];
    }
  });
  const paths = await packagePaths();
  const distinctPaths = [...new Set(barePaths)];
  const scannedPaths = distinctPaths.filter((path) => !paths.includes(path));
  return {
    literals: [...ruleValues, ...fixtureUrls, ...fixtureParts, ...scannedPaths].filter(
      (value) => value.length > 0,
    ),
    collidingPaths: distinctPaths.length - scannedPaths.length,
  };
}

// Usage command lines only: help prose can still mention a flag the commands no longer accept.
function helpUsage(script: string): string {
  const result = Bun.spawnSync(["bun", script, "--help"], { cwd: packageRoot });
  expect(result.exitCode).toBe(0);
  const usage = result.stdout
    .toString()
    .split("\n")
    .filter((line) => /^\s+(?:pbpaste \| )?bun run /.test(line));
  expect(usage.length > 0).toBe(true);
  return usage.join("\n");
}

// One real synthetic capture in a restrictive temporary workspace; returns its diagnosis data.
async function syntheticDiagnosis(): Promise<Record<string, unknown>> {
  const root = await mkdtemp(join(tmpdir(), "finicky-rules-skill-"));
  try {
    await chmod(root, 0o700);
    const rulesFile = join(root, "rules.v1.json");
    await writeFile(rulesFile, syntheticRules, { mode: 0o600 });
    const result = Bun.spawnSync(
      [
        ...["bun", "browser-routing/link-intake.ts", "capture", "--url", "-"],
        ...["--expect", "work-profile", "--json", "--state-dir", join(root, "links")],
        ...["--rules-file", rulesFile, "--target", join(root, ".finicky.js")],
      ],
      { cwd: packageRoot, stdin: Buffer.from(workLink) },
    );
    expect(result.exitCode).toBe(0);
    return JSON.parse(result.stdout.toString()).result.data as Record<string, unknown>;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function fieldAt(value: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((item, key) => (item as Record<string, unknown> | undefined)?.[key], value);
}

describe("finicky-rules skill", () => {
  // Wrong behaviour caught: a skill example or public manifest copies a private host, path, or URL.
  test("skill files and both manifests carry no private rule or fixture literal", async () => {
    const { literals, collidingPaths } = await privateLiterals();
    const files = [...(await skillFiles()), ...manifests];
    expect(literals.length >= 20).toBe(true);
    // Independent oracle: one known generic rule path prefix collides with a package path.
    // A new collision drops a path from the scan, so it must be a reviewed edit here.
    expect(collidingPaths).toBe(1);
    expect(files.length >= 4).toBe(true);
    for (const file of files) {
      const text = await readFile(file, "utf8");
      // Boolean assertions keep a private literal out of the failure message.
      expect(literals.some((literal) => text.includes(literal))).toBe(false);
    }
  });

  // Wrong behaviour caught: a renamed package script leaves the skill pointing at nothing.
  test("names only package scripts that exist", async () => {
    const skill = await skillInstructions();
    const packageJson = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const named = new Set(
      [...skill.matchAll(/bun (?:--silent )?run ([a-z:-]+)/g)].map((match) => match[1]),
    );
    // Independent oracle: the scripts this skill is expected to route through.
    expect([...named].sort()).toEqual([
      "build:finicky",
      "check",
      "install:finicky",
      "link",
      "rules",
    ]);
    for (const name of named) {
      expect(name !== undefined && name in packageJson.scripts).toBe(true);
    }
  });

  // Wrong behaviour caught: the skill names a flag or subcommand the real CLI help no longer offers.
  test("names only subcommands and flags that real CLI help offers", async () => {
    const skill = await skillInstructions();
    const rulesHelp = helpUsage("browser-routing/rule-manage.ts");
    const installHelp = helpUsage("browser-routing/finicky-install.ts");
    const linkHelp = helpUsage("browser-routing/link-intake.ts");
    const codeWords = [...skill.matchAll(/`([^`\n]+)`/g)].map((match) =>
      (match[1] ?? "").split(/\s+/),
    );
    const inCode = (word: string) => codeWords.some((words) => words.includes(word));
    const inHelp = (text: string, word: string) =>
      new RegExp(`(^|[\\s|[])${word}(?=[\\s|\\]]|$)`, "m").test(text);

    // Independent oracle: the flags this skill names; Bun owns --silent and Git owns --stat.
    const flags = [...new Set(skill.match(/--[a-z][a-z-]*/g))].sort();
    expect(flags).toEqual([
      "--check",
      "--expect",
      "--help",
      "--id",
      "--if-result",
      "--if-revision",
      "--json",
      "--path-depth",
      "--request",
      "--reveal-scope",
      "--reviewed-scope",
      "--silent",
      "--stat",
      "--url",
      "--url-handle",
    ]);
    for (const flag of flags.filter((item) => item !== "--silent" && item !== "--stat")) {
      expect(inHelp(`${rulesHelp}\n${installHelp}\n${linkHelp}`, flag)).toBe(true);
    }

    // Independent oracle: the subcommands this skill routes through, by owning CLI.
    const subcommands = [
      ...["list", "inspect", "propose", "add", "update", "remove"].map((word) => ({
        text: rulesHelp,
        word,
      })),
      ...["build", "preview", "apply", "verify", "recover", "rollback", "resolve"].map((word) => ({
        text: installHelp,
        word,
      })),
      ...["capture", "diagnose", "discard"].map((word) => ({ text: linkHelp, word })),
    ];
    expect(subcommands.length).toBe(16);
    for (const { text, word } of subcommands) {
      expect(inCode(word)).toBe(true);
      expect(inHelp(text, word)).toBe(true);
    }
  });

  // Wrong behaviour caught: the skill tells the agent to run a human-mode rules, link, or install
  // command, whose output can carry exact private scope into the transcript, outside a step that
  // hands it to Nathan's own terminal.
  test("agent commands are redacted and exact scope stays in Nathan's own terminal", async () => {
    const skill = await skillInstructions();
    const steps = skill.split(/\n\s*\n|\n(?=\s*(?:\d+\.|-) )/);
    const commands = steps.flatMap((step) =>
      [...step.matchAll(/`([^`]+)`/g)]
        .map((match) => match[1] ?? "")
        // CLI invocations, plus a bare subcommand that prints private scope in human mode.
        .filter((code) =>
          /\b(?:rules|link|install:finicky) -- [a-z]|^(?:inspect|propose) /.test(code),
        )
        .map((code) => ({ code, step })),
    );
    // Independent oracle: the skill's human-mode handoff is the one exact-scope propose.
    const human = commands.filter(({ code }) => !code.includes("--json"));
    expect(human.map(({ code }) => code)).toEqual([
      "bun run rules -- propose --url-handle HANDLE --id RULE_ID",
    ]);
    expect(human.every(({ step }) => step.includes("in his own terminal"))).toBe(true);
    // Independent oracle: the redacted agent forms of the private-scope commands.
    const agent = commands.map(({ code }) => code);
    expect(agent.includes("bun --silent run rules -- inspect RULE_ID --json")).toBe(true);
    for (const code of [
      "bun --silent run rules -- propose --url-handle HANDLE --json",
      "bun --silent run rules -- propose --url-handle HANDLE --id RULE_ID --json",
    ]) {
      expect(agent.includes(code)).toBe(true);
    }
    expect(commands.length >= 5).toBe(true);
  });

  // Wrong behaviour caught: a handle edit falls back to a request file, writes without the
  // checked candidate, or its approval names nothing that binds the write to what Nathan saw.
  test("a handle edit checks, then writes only the approved candidate", async () => {
    const skill = await skillInstructions();
    const between = (start: string, end: string) =>
      (skill.split(start)[1]?.split(end)[0] ?? "").replace(/\s+/g, " ");
    const handleSteps = between("1. **Propose.**", "7. **Test.**");
    expect(handleSteps.length > 0).toBe(true);
    // Independent oracle: request-file ritual that belongs only to Other edits.
    for (const word of ["--request", "mode-600", "stat -f", "rules.v1.schema.json"]) {
      expect(handleSteps.includes(word)).toBe(false);
    }
    const guarded = "--url-handle HANDLE --id RULE_ID --if-revision REVISION";
    const check = between("4. **Check.**", "5. **Approval.**");
    expect(check.includes(`rules -- add ${guarded} --check --json`)).toBe(true);
    const approval = between("5. **Approval.**", "6. **Edit.**");
    for (const phrase of ["rule ID", "`change`", "`candidateRevision`", "does not carry"]) {
      expect(approval.includes(phrase)).toBe(true);
    }
    const write = between("6. **Edit.**", "7. **Test.**");
    expect(
      write.includes(`rules -- add ${guarded} --if-result CANDIDATE --reviewed-scope --json`),
    ).toBe(true);
    // Recapture after expiry keeps an approval only for an unchanged candidate.
    expect(
      write.includes("`link-expired`") && write.includes("`candidateRevision` is unchanged"),
    ).toBe(true);
    const otherEdits = between("**Other edits.**", "1. **Propose.**");
    expect(otherEdits.includes("`--request -`") && otherEdits.includes("mode-600")).toBe(true);
  });

  // Wrong behaviour caught: the skill claims an independence refusal the CLI does not make, sends
  // a personal handle to propose, or approves a request edit its write cannot bind to.
  test("scopes independence, role and request binding as the real CLI does", async () => {
    const skill = await skillInstructions();
    const between = (start: string, end: string) =>
      (skill.split(start)[1]?.split(end)[0] ?? "").replace(/\s+/g, " ");
    const help = Bun.spawnSync(["bun", "browser-routing/rule-manage.ts", "--help"], {
      cwd: packageRoot,
    });
    expect(help.exitCode).toBe(0);
    const helpText = help.stdout.toString().replace(/\s+/g, " ");
    const usage = helpUsage("browser-routing/rule-manage.ts").split("\n");

    // Independent oracle: the two rule origins whose neighbour the CLI judges.
    const fixtures = between("3. **Fixtures.**", "4. **Check.**");
    expect(
      fixtures.includes(
        "For a rule generated from a handle, or a `url-prefix` scope a request adds or changes, the CLI refuses a neighbour equal to its own boundary example",
      ),
    ).toBe(true);
    expect(
      helpText.includes(
        "of a rule generated from a HANDLE, or of a url-prefix scope that --request - adds or changes",
      ),
    ).toBe(true);

    // The narrowing branch proposes from a work capture, never the personal handle.
    const propose = between("1. **Propose.**", "2. **Exact-scope review.**");
    for (const phrase of ["takes a `work-profile` handle", "`--expect work-profile`"]) {
      expect(propose.includes(phrase)).toBe(true);
    }
    expect(helpText.includes("every HANDLE command needs a work-profile capture")).toBe(true);
    const route = between("2. **Route.**", "3. **Discard.**");
    expect(route.includes("Hold this handle for its step 7 only")).toBe(true);

    // Request and removal writes carry the approved candidate, as their usage lines allow.
    const otherEdits = between("**Other edits.**", "1. **Propose.**");
    for (const phrase of [
      "`--if-result CANDIDATE --reviewed-scope` in place of `--check` for an add or update",
      "`--if-result CANDIDATE` in place of `--check` for a removal",
    ]) {
      expect(otherEdits.includes(phrase)).toBe(true);
    }
    for (const form of ["--request - --if-revision SHA256 [--if-result", "remove RULE_ID"]) {
      expect(usage.some((line) => line.includes(form) && line.includes("--if-result"))).toBe(true);
    }
  });

  // Wrong behaviour caught: a branch that leaves Check a link ends without discarding its handle,
  // so the captured private link lingers until a later sweep.
  test("every handle-holding journey ends at the discard step", async () => {
    const skill = await skillInstructions();
    const section = (title: string) => skill.split(`## ${title}`)[1]?.split("\n## ")[0] ?? "";
    const discardRoute = "go to **Check a link** step 3";
    // Independent oracle: the two sections that leave Check a link and end a journey.
    for (const title of ["Change a route", "Install"]) {
      const text = section(title).replace(/\s+/g, " ");
      expect(text.includes(discardRoute.replace(/\s+/g, " "))).toBe(true);
    }
    expect(section("Check a link").includes("link -- discard HANDLE --json")).toBe(true);
  });

  // Wrong behaviour caught: a later step reads the clipboard again, so a changed clipboard can
  // silently swap the link the journey reviews.
  test("reads the clipboard once, into link capture", async () => {
    const skill = await skillInstructions();
    const clipboardReads = [...skill.matchAll(/`([^`]*pbpaste[^`]*)`/g)].map((match) => match[1]);
    expect(clipboardReads.length).toBe(1);
    expect(clipboardReads[0]?.includes("link -- capture --url -")).toBe(true);
  });

  // Wrong behaviour caught: after an add, update, or removal the skill finishes without rechecking
  // every held link against its own expected role, or its pass condition names diagnose fields the
  // real CLI does not return, so the recheck can never pass or fail honestly.
  test("the Test step rechecks every held handle against fields diagnose really returns", async () => {
    const skill = await skillInstructions();
    const step = (skill.split("7. **Test.**")[1]?.split("8. **Draft PR.**")[0] ?? "").replace(
      /\s+/g,
      " ",
    );
    expect(step.includes("`bun --silent run link -- diagnose HANDLE --json` for every held")).toBe(
      true,
    );
    // Independent oracle: the update and removal branches the recheck must cover.
    for (const phrase of [
      "both the original link and the new-scope example",
      "passes on `personal-profile`",
      "Which profile should this link open in once RULE_ID is removed?",
      "This proves source routing only",
    ]) {
      expect(step.includes(phrase)).toBe(true);
    }
    // Independent oracle: the diagnosis fields the pass condition compares.
    const fields = ["expected", "source.destinationRole", "source.matchedRuleId"];
    const diagnosis = await syntheticDiagnosis();
    for (const path of fields) {
      expect(step.includes(`\`${path}\``)).toBe(true);
      expect(typeof fieldAt(diagnosis, path)).toBe("string");
    }
    // The synthetic work link routes to its own expected role, so the comparison can pass.
    expect(fieldAt(diagnosis, "source.destinationRole")).toBe(fieldAt(diagnosis, "expected"));
    expect(fieldAt(diagnosis, "source.matchedRuleId")).toBe("WORK-SUFFIX-01");
  });

  // Wrong behaviour caught: fixture guidance omits an inventory list or binding field the validator
  // requires, such as the non-shared neighbour or its positiveRuleId, so a followed add refuses.
  test("names every fixture list and binding field the validator pairs with a route", async () => {
    const skill = await skillInstructions();
    // Independent oracle: the lists and binding fields validateFixtureInventory reads; url is
    // private text Nathan writes. A new list or field is a reviewed edit here.
    const bindings: Record<string, string[]> = {
      negatives: ["expectedRuleId", "fixtureId", "positiveRuleId"],
      positives: ["expectedRuleId"],
      workNegatives: ["expectedRuleId", "positiveRuleId"],
    };
    const inventory = fixtureInventory as Record<string, readonly object[]>;
    expect(Object.keys(inventory).sort()).toEqual(Object.keys(bindings));
    for (const [list, fields] of Object.entries(bindings)) {
      const entries = inventory[list] ?? [];
      expect(entries.length > 0).toBe(true);
      // Key presence only: the entries' values stay out of the failure message.
      expect(entries.every((entry) => fields.every((field) => field in entry))).toBe(true);
      for (const word of [list, ...fields]) {
        expect(skill.includes(`\`${word}\``)).toBe(true);
      }
    }
    // The rule-side half of the shared-service pairing, carried in the request.
    expect(skill.includes("`negativeFixtureId`")).toBe(true);
  });

  // Wrong behaviour caught: one Harness manifest drifts, so the two Harnesses load different candidates.
  test("registers under both Harness manifests at one version", async () => {
    const skill = await readFile(join(skillRoot, "SKILL.md"), "utf8");
    const [claude, codex] = (await Promise.all(
      manifests.map(async (file) => JSON.parse(await readFile(file, "utf8"))),
    )) as [{ name: string; version: string }, { name: string; skills: string; version: string }];
    expect(skill.startsWith("---\nname: finicky-rules\ndescription: ")).toBe(true);
    expect(claude.name).toBe("monash-tools");
    expect(codex.name).toBe("monash-tools");
    expect(codex.version).toBe(claude.version);
    expect(join(packageRoot, codex.skills, "finicky-rules")).toBe(skillRoot);
  });
});
