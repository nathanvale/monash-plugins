// Add Work Link against the merged link and rules CLIs in this checkout (../..), not fakes.
//
// The rule file and fixture additions are mode-600 copies of the approved ones, committed in a
// temporary git repository with a linked task worktree, so the CLI's worktree guard sees what it
// would see in Nathan's package folder. Links are synthetic `.invalid`; link state, the Finicky
// target and HOME are temporary. Temporary packages bake each CLI's path overrides into their
// scripts, so the extension's argv stays exactly the production command shape.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliRunner } from "../src/cli-runner";
import type { ProcessCall, ProcessRunner } from "../src/link-check";
import {
  type AddView,
  confirmAdd,
  proposeCall,
  recoverCall,
  reviewAdd,
  rulesCodes,
  startAdd,
  suggestCall,
  writeCall,
} from "../src/work-link-add";

const packageDir = join(import.meta.dir, "..", "..", "..");
const routing = join(packageDir, "browser-routing");
const linkCli = join(routing, "link-intake.ts");
const rulesCli = join(routing, "rule-manage.ts");
const bunPath = process.execPath;

// Independent oracle: hand-authored synthetic links and their expected minimized forms.
const WORK_LINK = "https://add-contract.invalid/team-contract/board-contract/5?view=add-query-canary#add-frag-canary";
const INCLUDED = "https://add-contract.invalid/team-contract/board-contract/5";
const PERSONAL_LINK = "https://add-contract.invalid/team-contract/personal-contract";
const CANARIES = ["add-query-canary", "add-frag-canary"];

const protectedFiles = [
  join(routing, "rules.v1.json"),
  join(packageDir, "tests", "browser-routing", "fixtures.ts"),
  join(packageDir, "tests", "browser-routing", "fixtures.added.v1.json"),
];
const protectedBytes = protectedFiles.map((path) => readFileSync(path));

function requireModules() {
  if (!existsSync(join(packageDir, "node_modules"))) {
    throw new Error("Run `bun install --frozen-lockfile` in plugins/monash-tools before this contract test.");
  }
}

function row(view: AddView, label: string) {
  if (view.step !== "notice") return undefined;
  return view.notice.rows.find((item) => item.label === label)?.value;
}

function expectNoQuery(view: AddView) {
  const rendered = JSON.stringify(view);
  for (const canary of CANARIES) expect(rendered).not.toContain(canary);
}

describe("command shapes against the merged rules --help", () => {
  // `a|b` is a choice, `[x]` or `[x y]` is optional, an upper-case word is a value.
  function templates(help: string): string[][] {
    return help
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("bun run rules -- "))
      .map((line) => line.slice("bun run rules -- ".length).match(/\[[^\]]+\]|\S+/g) ?? []);
  }

  function fits(template: readonly string[], args: readonly string[]): boolean {
    const [head, ...rest] = template;
    if (head === undefined) return args.length === 0;
    const optional = /^\[(.+)\]$/.exec(head)?.[1];
    if (optional !== undefined) {
      return fits([...optional.split(" "), ...rest], args) || fits(rest, args);
    }
    const [arg, ...more] = args;
    if (arg === undefined) return false;
    const value = /^[A-Z][A-Z0-9_]*$/.test(head) && !arg.startsWith("--");
    return (value || head.split("|").includes(arg)) && fits(rest, more);
  }

  test("every rules call fits a documented usage line and names no link", () => {
    requireModules();
    const help = Bun.spawnSync([bunPath, "--silent", "run", "rules", "--", "--help"], {
      cwd: packageDir,
      stdin: "ignore",
      stderr: "ignore",
    });
    expect(help.exitCode).toBe(0);
    const usage = templates(help.stdout.toString());
    expect(usage.length).toBeGreaterThanOrEqual(12);
    const work = "0b5f7c1e-2d3a-4b6c-8d9e-0f1a2b3c4d5e" as never;
    const request = {
      work,
      neighbour: "1c6e8d2f-3e4b-4c7d-9e0f-1a2b3c4d5e6f" as never,
      id: "SHARED-PATH-12",
      pathDepth: 2,
    };
    const calls: ProcessCall[] = [
      suggestCall(work),
      proposeCall(request),
      writeCall(request, "ab".repeat(32), "cd".repeat(32)),
      recoverCall,
    ];
    for (const call of calls) {
      expect(call.args.slice(0, 4)).toEqual(["--silent", "run", "rules", "--"]);
      expect(usage.some((template) => fits(template, call.args.slice(4)))).toBe(true);
      expect(call.args.join(" ")).not.toContain("://");
    }
  });

  test("knows exactly the refusal codes the rules CLI can give", () => {
    const sources = ["rule-manage.ts", "rule-management.ts", "rule-document.ts", "fixture-additions.ts"]
      .concat(["linked-add.ts", "paired-write.ts", "source-checkout.ts"])
      .map((name) => readFileSync(join(routing, name), "utf8"));
    const thrown = sources.flatMap((text) => [...text.matchAll(/RuleDocumentError\("([a-z-]+)"/g)].map((m) => m[1]));
    const matcher = readFileSync(join(routing, "matcher.ts"), "utf8");
    const union = /export type RuleSetValidation[\s\S]*?code:([^;]+);/.exec(matcher)?.[1] ?? "";
    const semantic = [...union.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
    const manage = sources[0] ?? "";
    const linkSet = /const linkFailureCodes = new Set\(\[([\s\S]*?)\]\)/.exec(manage)?.[1] ?? "";
    const link = [...linkSet.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
    // Independent oracle: codes the CLI builds at run time rather than naming in a throw.
    const built = [
      "positive-fixture-regression",
      "negative-fixture-regression",
      "revision-required",
      "filesystem-error",
      "internal-error",
      "unsafe-tools-home",
      "invalid-state-dir",
    ];
    expect(semantic.length).toBe(9);
    expect(link.length).toBe(6);
    const cli = [...new Set([...thrown, ...semantic, ...link, ...built])].sort();
    expect<string[]>([...rulesCodes].sort()).toEqual(cli as string[]);
  });
});

describe("Add Work Link through the real CLIs", () => {
  let root = "";
  let run: ProcessRunner = async () => ({ kind: "spawn-failed" });
  let onMain: ProcessRunner = async () => ({ kind: "spawn-failed" });
  let worktree = "";
  const saved = {
    HOME: process.env.HOME,
    cache: process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH,
    toolsHome: process.env.MONASH_TOOLS_HOME,
  };
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

  function git(cwd: string, args: readonly string[]): string {
    const out = Bun.spawnSync(["git", "-c", "user.name=proof", "-c", "user.email=proof@example.invalid", ...args], {
      cwd,
      env: gitEnv,
      stdout: "pipe",
      stderr: "ignore",
    });
    if (out.exitCode !== 0) throw new Error(`git ${args[0]} failed`);
    return out.stdout.toString().trim();
  }

  const layout = (top: string) => ({
    rules: join(top, "browser-routing", "rules.v1.json"),
    additions: join(top, "tests", "browser-routing", "fixtures.added.v1.json"),
  });

  function wrapper(name: string, script: string, cli: string, overrides: readonly string[]): string {
    const dir = join(root, "packages", name);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const command = ["bun", "run", cli, ...overrides].map((part) => JSON.stringify(part)).join(" ");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, private: true, scripts: { [script]: command } }));
    return dir;
  }

  // Routes each call to the temporary package whose script accepts its overrides.
  function router(top: string, suffix: string): ProcessRunner {
    const state = join(root, "links");
    const files = layout(top);
    const paired = ["--rules-file", files.rules, "--fixtures-file", files.additions];
    const settings = (dir: string) => createCliRunner({ bunPath, packageDir: dir });
    const evaluate = settings(
      wrapper(`link-${suffix}`, "link", linkCli, [
        "--state-dir",
        state,
        "--rules-file",
        files.rules,
        "--target",
        join(root, ".finicky.js"),
      ]),
    );
    const discard = settings(wrapper(`discard-${suffix}`, "link", linkCli, ["--state-dir", state]));
    const linked = settings(wrapper(`rules-${suffix}`, "rules", rulesCli, [...paired, "--link-state-dir", state]));
    const recover = settings(wrapper(`recover-${suffix}`, "rules", rulesCli, paired));
    return (call) => {
      const [, , script, , command] = call.args;
      if (script === "rules") return command === "recover" ? recover(call) : linked(call);
      return command === "discard" ? discard(call) : evaluate(call);
    };
  }

  beforeAll(() => {
    requireModules();
    root = mkdtempSync(join(tmpdir(), "finicky-add-contract-"));
    const home = join(root, "home");
    mkdirSync(home, { mode: 0o700 });
    process.env.HOME = home;
    process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0";
    delete process.env.MONASH_TOOLS_HOME;

    const repo = join(root, "repo");
    const files = layout(repo);
    mkdirSync(join(repo, "browser-routing"), { recursive: true, mode: 0o700 });
    mkdirSync(join(repo, "tests", "browser-routing"), { recursive: true, mode: 0o700 });
    copyFileSync(protectedFiles[0] as string, files.rules);
    copyFileSync(protectedFiles[2] as string, files.additions);
    git(repo, ["init", "--quiet", "--initial-branch=main"]);
    git(repo, ["add", "browser-routing", "tests"]);
    git(repo, ["commit", "--quiet", "-m", "approved copy"]);
    worktree = join(root, "rules-task");
    git(repo, ["worktree", "add", "--quiet", "-b", "task/add-work-link", worktree]);
    run = router(worktree, "task");
    onMain = router(repo, "main");
  });

  afterAll(() => {
    process.env.HOME = saved.HOME;
    if (saved.cache === undefined) delete process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH;
    else process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = saved.cache;
    if (saved.toolsHome === undefined) delete process.env.MONASH_TOOLS_HOME;
    else process.env.MONASH_TOOLS_HOME = saved.toolsHome;
    if (root !== "") rmSync(root, { recursive: true, force: true });
    protectedFiles.forEach((path, index) =>
      expect(readFileSync(path).equals(protectedBytes[index] as Buffer)).toBe(true),
    );
  });

  test("copy, review and confirm write the rule and both examples in the task worktree only", async () => {
    const head = git(worktree, ["rev-parse", "HEAD"]);
    const form = await startAdd({ readClipboard: async () => WORK_LINK, run });
    if (form.step !== "form") throw new Error(`expected form, got ${form.step}`);
    expect([form.draft.host, form.draft.fullPath, form.draft.maxPathDepth, form.draft.profile]).toEqual([
      "add-contract.invalid",
      "/team-contract/board-contract/5",
      3,
      "Monash",
    ]);
    expectNoQuery(form);

    const next = await reviewAdd(run, form.draft, { personal: PERSONAL_LINK, pathDepth: 2 });
    if (next.step !== "review") throw new Error(`expected review, got ${JSON.stringify(row(next, "Cause"))}`);
    const { review } = next;
    expect([review.host, review.pathPrefix, review.included, review.excluded]).toEqual([
      "add-contract.invalid",
      "/team-contract/board-contract",
      INCLUDED,
      PERSONAL_LINK,
    ]);
    expect(review.checkout).toEqual({
      folder: "rules-task",
      branch: "task/add-work-link",
      uncommittedFiles: 0,
      sourceFilesUncommitted: false,
    });
    expect(git(worktree, ["status", "--porcelain"])).toBe("");
    expectNoQuery(next);

    const done = await confirmAdd(run, review);
    expect(done.step === "notice" && done.notice.title).toBe("Work rule added to source");
    expect(row(done, "Source routes this link to work")).toBe("yes");
    expectNoQuery(done);

    const id = review.request.id;
    expect(JSON.parse(readFileSync(layout(worktree).additions, "utf8"))).toEqual({
      schemaVersion: 1,
      positives: [{ expectedRuleId: id, url: INCLUDED }],
      negatives: [
        {
          expectedRuleId: "FALLBACK-01",
          fixtureId: id.replace("SHARED-PATH-", "NEG-SHARED-"),
          positiveRuleId: id,
          url: PERSONAL_LINK,
        },
      ],
      workNegatives: [],
    });
    expect(git(worktree, ["rev-parse", "HEAD"])).toBe(head);
    const changed = git(worktree, ["status", "--porcelain"])
      .split("\n")
      .map((line) => line.trim());
    expect(changed.sort()).toEqual([
      "M browser-routing/rules.v1.json",
      "M tests/browser-routing/fixtures.added.v1.json",
    ]);
    // Both captured links were discarded after the write.
    expect(readdirSync(join(root, "links")).filter((name) => !name.startsWith("."))).toEqual([]);
  }, 120_000);

  test("a package folder in the main checkout is refused before anything is written", async () => {
    const form = await startAdd({ readClipboard: async () => WORK_LINK, run: onMain });
    if (form.step !== "form") throw new Error(`expected form, got ${form.step}`);
    const refused = await reviewAdd(onMain, form.draft, { personal: PERSONAL_LINK, pathDepth: 2 });
    expect(row(refused, "Cause")).toBe("checkout-not-worktree");
    expect(refused.step === "notice" && refused.notice.nextAction).toContain("linked git worktree on a task branch");
  }, 120_000);
});
