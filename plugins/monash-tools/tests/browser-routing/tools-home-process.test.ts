import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { removeTemporaryDirectories, restrictiveDirectory } from "./process-staging.ts";

// MONASH_TOOLS_HOME through the real link, rules and install CLIs, with HOME set to a sentinel
// folder that must stay empty. Every link is synthetic and arrives on stdin.

const packageRoot = join(import.meta.dir, "../..");
const link = "https://tools-home.example.invalid/tenant-home/items/1\n";
const linkState = [".local", "state", "monash-tools", "link-intake"];
const installState = [".local", "state", "monash-tools", "finicky-install"];

afterEach(removeTemporaryDirectories);

type Run = Readonly<{ exitCode: number; stdout: string; stderr: string }>;
type Env = Readonly<{ HOME: string; MONASH_TOOLS_HOME?: string }>;

async function run(script: string, args: readonly string[], env: Env, input = ""): Promise<Run> {
  const child = Bun.spawn(
    [process.execPath, "run", join(packageRoot, "browser-routing", script), ...args],
    {
      cwd: packageRoot,
      // Bun's own transpiler cache would otherwise write under HOME.
      env: {
        PATH: process.env.PATH ?? "",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        ...env,
      },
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

// Link and install CLIs print a versioned envelope; the rules CLI prints { status, data | code }.
function result(output: string): Record<string, unknown> {
  const parsed = JSON.parse(output) as Record<string, unknown>;
  return (parsed.result as Record<string, unknown> | undefined) ?? parsed;
}

function data(run: Run): Record<string, unknown> {
  expect(run.exitCode).toBe(0);
  return result(run.stdout).data as Record<string, unknown>;
}

const linkCli = (args: readonly string[], env: Env, input = "") =>
  run("link-intake.ts", [...args, "--json"], env, input);
const rulesCli = (args: readonly string[], env: Env) =>
  run("rule-manage.ts", [...args, "--json"], env);
const installCli = (command: string, request: object, env: Env) =>
  run("finicky-install.ts", [command, "--request", "-", "--json"], env, JSON.stringify(request));

async function entries(path: string): Promise<string[]> {
  return (await readdir(path, { recursive: true })).sort();
}

describe("MONASH_TOOLS_HOME", () => {
  // Wrong behaviour caught: a default that still derives from HOME, or a label that misreports it.
  test("roots the link state, install state and target defaults outside HOME", async () => {
    const home = await restrictiveDirectory("tools-home-sentinel-");
    const root = await restrictiveDirectory("tools-home-root-");
    const env = { HOME: home, MONASH_TOOLS_HOME: root };

    const captured = data(
      await linkCli(["capture", "--url", "-", "--expect", "work-profile"], env, link),
    );
    const handle = String(captured.handle);
    expect(captured.defaultsSource).toBe("override");
    expect(await entries(join(root, ...linkState))).toEqual([`${handle}.json`]);
    for (const args of [["diagnose", handle], ["list"]]) {
      expect(data(await linkCli(args, env)).defaultsSource).toBe("override");
    }
    const proposal = data(await rulesCli(["propose", "--url-handle", handle], env));
    expect(proposal.defaultsSource).toBe("override");
    expect(data(await linkCli(["discard", handle], env)).defaultsSource).toBe("override");
    expect(await entries(join(root, ...linkState))).toEqual([]);

    // A synthetic target under the override root: preview must observe its hash, not HOME's.
    const target = "// synthetic tools-home target\n";
    await writeFile(join(root, ".finicky.js"), target, { mode: 0o600 });
    const targetHash = createHash("sha256").update(target).digest("hex");
    const candidateDir = join(root, "candidates");
    const built = data(await installCli("build", { candidateDir }, env));
    const preview = data(
      await installCli("preview", { candidateDir, candidateId: built.candidateHash }, env),
    );
    expect([built.defaultsSource, preview.defaultsSource]).toEqual(["override", "override"]);
    expect(JSON.stringify(preview).includes(targetHash)).toBe(true);
    expect((await entries(join(root, ...installState))).length > 0).toBe(true);
    expect(await entries(home)).toEqual([]);
  });

  // Wrong behaviour caught: the override beating an explicit --state-dir or request targetPath.
  test("explicit link state and install target still win over the override", async () => {
    const home = await restrictiveDirectory("tools-home-sentinel-");
    const root = await restrictiveDirectory("tools-home-root-");
    const explicit = await restrictiveDirectory("tools-home-explicit-");
    const env = { HOME: home, MONASH_TOOLS_HOME: root };
    const stateDir = join(explicit, "links");

    const captured = data(
      await linkCli(
        ["capture", "--url", "-", "--expect", "work-profile", "--state-dir", stateDir],
        env,
        link,
      ),
    );
    expect(captured.defaultsSource).toBe("override");
    expect(await entries(stateDir)).toEqual([`${String(captured.handle)}.json`]);
    expect(await entries(root)).toEqual([]);

    // Three different synthetic targets: only the explicit one may be observed.
    const target = (label: string) => `// synthetic ${label} target\n`;
    const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");
    const targetPath = join(explicit, ".finicky.js");
    await writeFile(targetPath, target("explicit"), { mode: 0o600 });
    await writeFile(join(root, ".finicky.js"), target("override"), { mode: 0o600 });
    await writeFile(join(home, ".finicky.js"), target("home"), { mode: 0o600 });
    const candidateDir = join(explicit, "candidates");
    const built = data(await installCli("build", { candidateDir }, env));
    const preview = JSON.stringify(
      data(
        await installCli(
          "preview",
          { candidateDir, targetPath, candidateId: built.candidateHash },
          env,
        ),
      ),
    );
    expect(
      ["explicit", "override", "home"].map((label) => preview.includes(digestOf(target(label)))),
    ).toEqual([true, false, false]);
    expect(await entries(home)).toEqual([".finicky.js"]);
  });

  // Wrong behaviour caught: an unsafe value accepted, or a refusal that falls back to HOME.
  test("an unsafe value refuses before any read or write, with no HOME fallback", async () => {
    const home = await restrictiveDirectory("tools-home-sentinel-");
    const parent = await restrictiveDirectory("tools-home-unsafe-");
    const safe = join(parent, "safe");
    await mkdir(safe, { mode: 0o700 });
    const shared = join(parent, "shared");
    await mkdir(shared, { mode: 0o700 });
    await chmod(shared, 0o750);
    const linked = join(parent, "linked");
    await symlink(safe, linked);
    const file = join(parent, "file");
    await writeFile(file, "", { mode: 0o600 });
    // Independent oracle: each unsafe form the override must refuse.
    const unsafe = ["relative/dir", "", join(parent, "missing"), shared, linked, file];

    for (const value of unsafe) {
      const env = { HOME: home, MONASH_TOOLS_HOME: value };
      const runs = [
        await linkCli(["capture", "--url", "-", "--expect", "work-profile"], env, link),
        await rulesCli(["propose", "--url-handle", "00000000-0000-4000-8000-000000000000"], env),
        await installCli("recover", {}, env),
      ];
      for (const refused of runs) {
        expect(refused.exitCode).toBe(2);
        const body = result(refused.stdout || refused.stderr);
        expect(body.causeCode ?? body.code).toBe("unsafe-tools-home");
      }
    }
    expect(await entries(home)).toEqual([]);
    expect(await entries(safe)).toEqual([]);
    expect(await entries(shared)).toEqual([]);
    expect((await lstat(linked)).isSymbolicLink()).toBe(true);
  });

  // Wrong behaviour caught: an unset variable that changes the existing HOME defaults.
  test("unset, the defaults stay under HOME", async () => {
    const home = await restrictiveDirectory("tools-home-default-");
    const env = { HOME: home };
    const captured = data(
      await linkCli(["capture", "--url", "-", "--expect", "work-profile"], env, link),
    );
    expect(captured.defaultsSource).toBe("home");
    expect(await entries(join(home, ...linkState))).toEqual([`${String(captured.handle)}.json`]);
    const recovered = data(await installCli("recover", {}, env));
    expect(recovered.defaultsSource).toBe("home");
  });
});
