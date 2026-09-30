// Contract with the merged link CLI in this checkout (../..), not a fake. It pins the extension's
// command table to `link --help`, checks that every finding, reject reason and cause code the CLI
// source names is one the view knows, and runs the production runner against the real CLI.
//
// The journey uses synthetic `.invalid` links, a hand-written rule source, and temporary state,
// target and HOME folders. The CLI's own overrides are baked into temporary packages' `link`
// scripts (discard accepts only --state-dir), so the extension's argv stays exactly the
// production command table.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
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
import {
  type CliCall,
  captureCall,
  causeCodes,
  checkCopiedLink,
  discardLink,
  type Handle,
  handleCall,
  type LinkCliRunner,
  rediagnoseLink,
  type ViewModel,
} from "../src/link-check";

const packageDir = join(import.meta.dir, "..", "..", "..");
const linkCli = join(packageDir, "browser-routing", "link-intake.ts");
const bunPath = process.execPath;

// Hand-written synthetic evidence; never an approved route and never derived from CLI output.
// The matcher requires the single fallback to be the last rule with ID FALLBACK-01.
const WORK_LINK = "https://app.contract-work.invalid/board/7?view=contract-query-canary#contract-frag-canary";
const HOME_LINK = "https://contract-home.invalid/private-contract-path";
const CANARIES = ["contract-work.invalid", "contract-home.invalid", "contract-query-canary", "private-contract-path"];
const RULES = `${JSON.stringify({
  schemaVersion: 1,
  rules: [
    {
      id: "CONTRACT-WORK-01",
      kind: "host-suffix",
      hostSuffix: "contract-work.invalid",
      destinationRole: "work-profile",
    },
    { id: "FALLBACK-01", kind: "fallback", destinationRole: "personal-profile" },
  ],
})}\n`;

function linkSource(): string {
  if (!existsSync(join(packageDir, "node_modules"))) {
    throw new Error("Run `bun install --frozen-lockfile` in plugins/monash-tools before this contract test.");
  }
  return readFileSync(linkCli, "utf8");
}

function row(view: ViewModel, label: string): string | undefined {
  return view.rows.find((item) => item.label === label)?.value;
}

function expectRedacted(view: ViewModel) {
  const rendered = JSON.stringify(view);
  for (const canary of CANARIES) expect(rendered).not.toContain(canary);
  expect(rendered).not.toMatch(/https?:\/\//);
}

describe("command table against the merged link --help", () => {
  // A help usage line becomes a token template: `a|b` is a choice, `[x]` is optional and
  // `HANDLE` is the handle. `pbpaste |` only says the link arrives on stdin.
  function usageTemplates(help: string): string[][] {
    return help
      .split("\n")
      .map((line) => line.trim().replace(/^pbpaste \| /, ""))
      .filter((line) => line.startsWith("bun run link -- ") && !line.includes("--help"))
      .map((line) => line.slice("bun run link -- ".length).split(/\s+/));
  }

  function fits(template: readonly string[], args: readonly string[], handle: string): boolean {
    const [head, ...rest] = template;
    if (head === undefined) return args.length === 0;
    const optional = /^\[(.+)\]$/.exec(head)?.[1];
    if (optional !== undefined) {
      return fits([optional, ...rest], args, handle) || fits(rest, args, handle);
    }
    const [arg, ...more] = args;
    if (arg === undefined) return false;
    const accepted = head === "HANDLE" ? arg === handle : head.split("|").includes(arg);
    return accepted && fits(rest, more, handle);
  }

  test("every extension call fits a documented usage line, and the link travels on stdin", async () => {
    const help = Bun.spawnSync([bunPath, "--silent", "run", "link", "--", "--help"], {
      cwd: packageDir,
      stdin: "ignore",
      stderr: "ignore",
    });
    expect(help.exitCode).toBe(0);
    const text = help.stdout.toString();
    expect(text).toContain("pbpaste | bun run link -- capture --url - ");
    const templates = usageTemplates(text);
    expect(templates.length).toBeGreaterThanOrEqual(3);

    const handle = "0b5f7c1e-2d3a-4b6c-8d9e-0f1a2b3c4d5e";
    const calls: CliCall[] = [
      captureCall(WORK_LINK),
      handleCall("diagnose", handle as Handle),
      handleCall("discard", handle as Handle),
    ];
    for (const call of calls) {
      const prefix = call.args.slice(0, 4);
      expect(prefix).toEqual(["--silent", "run", "link", "--"]);
      const args = call.args.slice(4);
      expect(templates.some((template) => fits(template, args, handle))).toBe(true);
      expect(args.join(" ")).not.toContain("contract");
    }
  });
});

describe("vocabulary against the merged link CLI source", () => {
  test("knows every cause code in the CLI's repair table", () => {
    const table = /const repairs[^=]*= \{([\s\S]*?)\n\};/.exec(linkSource())?.[1] ?? "";
    const named = [...table.matchAll(/^\s+"([a-z-]+)":/gm)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(15);
    // internal-error has no repair entry; the CLI maps any unknown throw to it.
    expect<string[]>([...causeCodes].sort()).toEqual([...named, "internal-error"].sort());
  });

  test("renders every finding the CLI emits with its own title", async () => {
    const findings = [...linkSource().matchAll(/\bcode: "([a-z-]+)"/g)].map((match) => match[1] as string);
    expect(findings.length).toBe(8);
    const run = async () => ({ kind: "exited" as const, exitCode: 0, stdout: "" });
    for (const finding of findings) {
      const stdout = JSON.stringify({
        result: {
          outcome: "success",
          data: {
            handle: "0b5f7c1e-2d3a-4b6c-8d9e-0f1a2b3c4d5e",
            source: { state: "evaluated", outcome: "route" },
            installed: { targetState: "absent" },
            finding,
          },
        },
      });
      const view = await checkCopiedLink({
        readClipboard: async () => WORK_LINK,
        run: async (call) => ({ ...(await run()), stdout: call.command === "capture" ? stdout : "" }),
      });
      expect(row(view, "Finding")).toBe(finding);
      expect(view.title).not.toBe("Unrecognized finding");
    }
  });

  test("renders every reject reason the matcher names", async () => {
    const matcher = readFileSync(join(packageDir, "browser-routing", "matcher.ts"), "utf8");
    const union = /export type RejectReason =([^;]+);/.exec(matcher)?.[1] ?? "";
    const reasons = [...union.matchAll(/"([a-z-]+)"/g)].map((match) => match[1] as string);
    expect(reasons.length).toBe(5);
    for (const reason of reasons) {
      const stdout = JSON.stringify({
        result: {
          outcome: "success",
          data: {
            handle: "0b5f7c1e-2d3a-4b6c-8d9e-0f1a2b3c4d5e",
            source: { state: "evaluated", outcome: "reject", reason },
            installed: { targetState: "absent" },
            finding: "source-rejects-link",
          },
        },
      });
      const view = await checkCopiedLink({
        readClipboard: async () => WORK_LINK,
        run: async () => ({ kind: "exited", exitCode: 0, stdout }),
      });
      expect(row(view, "Source outcome")).toBe(`reject (${reason})`);
    }
  });
});

describe("production runner against the real link CLI", () => {
  let root = "";
  let stateDir = "";
  let run: LinkCliRunner = async () => ({ kind: "spawn-failed" });
  let alternate: LinkCliRunner = async () => ({ kind: "spawn-failed" });
  const saved = {
    HOME: process.env.HOME,
    cache: process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH,
    toolsHome: process.env.MONASH_TOOLS_HOME,
  };

  beforeAll(() => {
    linkSource();
    root = mkdtempSync(join(tmpdir(), "finicky-link-contract-"));
    chmodSync(root, 0o700);
    stateDir = join(root, "links");
    const rulesFile = join(root, "rules.v1.json");
    writeFileSync(rulesFile, RULES, { mode: 0o600 });
    const home = join(root, "home");
    mkdirSync(home, { mode: 0o700 });
    // Keep bun's transpile cache and any default state out of the real HOME.
    process.env.HOME = home;
    process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0";
    // The runner passes its environment on, as Raycast's would; each test sets this explicitly.
    delete process.env.MONASH_TOOLS_HOME;
    const state = ["--state-dir", stateDir];
    const full = createCliRunner({
      bunPath,
      packageDir: wrapper("inspect", [...state, "--rules-file", rulesFile, "--target", join(root, ".finicky.js")]),
    });
    const discard = createCliRunner({ bunPath, packageDir: wrapper("discard", state) });
    run = (call) => (call.command === "discard" ? discard(call) : full(call));
    // No --target here, so the CLI resolves the Finicky target from MONASH_TOOLS_HOME.
    const noTarget = createCliRunner({
      bunPath,
      packageDir: wrapper("no-target", [...state, "--rules-file", rulesFile]),
    });
    alternate = (call) => (call.command === "discard" ? discard(call) : noTarget(call));
  });

  function wrapper(name: string, overrides: readonly string[]): string {
    const dir = join(root, name);
    mkdirSync(dir, { mode: 0o700 });
    const script = ["bun", "run", linkCli, ...overrides].map((part) => JSON.stringify(part)).join(" ");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name, private: true, scripts: { link: script } }));
    return dir;
  }

  afterAll(() => {
    process.env.HOME = saved.HOME;
    if (saved.cache === undefined) delete process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH;
    else process.env.BUN_RUNTIME_TRANSPILER_CACHE_PATH = saved.cache;
    if (saved.toolsHome === undefined) delete process.env.MONASH_TOOLS_HOME;
    else process.env.MONASH_TOOLS_HOME = saved.toolsHome;
    if (root !== "") rmSync(root, { recursive: true, force: true });
  });

  test("capture, diagnose again, discard and a dead handle all render redacted views", async () => {
    const work = await checkCopiedLink({ readClipboard: async () => WORK_LINK, run });
    expect(work.status).toBe("diagnosis");
    expect(row(work, "Source outcome")).toBe("route to work-profile (url)");
    expect(row(work, "Matched rule")).toBe("CONTRACT-WORK-01");
    expect(row(work, "Target location")).toBe("normal home");
    expect(row(work, "Installed target")).toBe("absent");
    expect(row(work, "Query or fragment dropped")).toBe("yes");
    expect(row(work, "Finding")).not.toBe("unrecognized");
    expect(row(work, "Record expires")).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Melbourne$/);
    expectRedacted(work);
    const handle = work.handle as Handle;
    expect(handle).not.toBeNull();

    const again = await rediagnoseLink(run, handle);
    expect(again.status).toBe("diagnosis");
    expect(again.handle).toBe(handle);
    expectRedacted(again);

    const gone = await discardLink(run, handle);
    expect(gone.status).toBe("discarded");
    expect(row(gone, "Record")).toBe("discarded");
    const twice = await discardLink(run, handle);
    expect(row(twice, "Record")).toBe("absent");

    const missing = await rediagnoseLink(run, handle);
    expect(missing.status).toBe("refused");
    expect(row(missing, "Cause")).toBe("link-missing");
    expect(row(missing, "Exit code")).toBe("3");
    expect(missing.handle).toBeNull();
  }, 60_000);

  test("a link the source sends to personal shows the missing work route", async () => {
    const home = await checkCopiedLink({ readClipboard: async () => HOME_LINK, run });
    expect(home.status).toBe("diagnosis");
    expect(row(home, "Finding")).toBe("source-missing-work-route");
    expect(row(home, "Source outcome")).toBe("route to personal-profile (fallback)");
    expectRedacted(home);
    await discardLink(run, home.handle as Handle);
    expect(readdirSync(stateDir).filter((name) => !name.startsWith("."))).toEqual([]);
  }, 60_000);

  test("a valid MONASH_TOOLS_HOME is labelled as the alternate target the CLI checked", async () => {
    const toolsHome = join(root, "tools-home");
    mkdirSync(toolsHome, { mode: 0o700 });
    writeFileSync(join(toolsHome, ".finicky.js"), "// synthetic alternate target\n", { mode: 0o600 });
    process.env.MONASH_TOOLS_HOME = toolsHome;
    try {
      const view = await checkCopiedLink({ readClipboard: async () => WORK_LINK, run: alternate });
      expect(view.status).toBe("diagnosis");
      expect(view.title).toMatch(/ \(alternate tools home\)$/);
      expect(row(view, "Target location")).toBe("alternate tools home");
      // Present only because the CLI looked under the alternate home; the normal run saw absent.
      expect(row(view, "Installed target")).toBe("present (alternate tools home)");
      expect(view.nextAction).toMatch(/^MONASH_TOOLS_HOME points the CLI at an alternate tools home/);
      expectRedacted(view);
      await discardLink(run, view.handle as Handle);
    } finally {
      delete process.env.MONASH_TOOLS_HOME;
    }
  }, 60_000);

  test("an unsafe MONASH_TOOLS_HOME is refused before anything is stored", async () => {
    const loose = join(root, "loose-home");
    mkdirSync(loose, { mode: 0o755 });
    chmodSync(loose, 0o755);
    process.env.MONASH_TOOLS_HOME = loose;
    try {
      const view = await checkCopiedLink({ readClipboard: async () => WORK_LINK, run: alternate });
      expect(view.status).toBe("refused");
      expect(row(view, "Cause")).toBe("unsafe-tools-home");
      expect(row(view, "Exit code")).toBe("2");
      expect(view.nextAction).toMatch(
        /^MONASH_TOOLS_HOME is set but is not a private folder, so the CLI read and wrote nothing\./,
      );
      expectRedacted(view);
      expect(readdirSync(stateDir).filter((name) => !name.startsWith("."))).toEqual([]);
    } finally {
      delete process.env.MONASH_TOOLS_HOME;
    }
  }, 60_000);
});
