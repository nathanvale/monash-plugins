import { afterAll, describe, expect, test } from "bun:test";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

// Guard for the skill's Test step: after a reviewed add made the skill's way (capture, propose,
// Nathan's own fixtures, check, guarded write), the routing suite must still pass. It runs on a
// restrictive copy of this package, outside tests/browser-routing so the nested run cannot
// include itself. Every link and fixture is synthetic.

const packageRoot = join(import.meta.dir, "../..");
// Independent oracle: hand-authored synthetic link and neighbours, never taken from CLI output.
const host = "guard-proof.example.invalid";
const workLink = `https://${host}/team-guard/space-guard?view=board\n`;
const positiveUrl = `https://${host}/team-guard/space-guard/pages/7`;
const negativeUrl = `https://${host}/team-guard/space-personal/notes/3`;
const roots: string[] = [];

afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

type Run = Readonly<{ exitCode: number; stdout: string }>;

async function spawn(args: readonly string[], cwd: string, env: object, input = ""): Promise<Run> {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd,
    env: { PATH: process.env.PATH ?? "", TMPDIR: process.env.TMPDIR ?? "/tmp", ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(input);
  child.stdin.end();
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  const exitCode = await child.exited;
  return { exitCode, stdout: `${await stdout}\n${await stderr}` };
}

// One JSON line of rules or link output: its data, after a successful exit.
function data(run: Run): Record<string, unknown> {
  expect(run.exitCode).toBe(0);
  const line = run.stdout.split("\n").find((item) => item.startsWith("{")) ?? "{}";
  const parsed = JSON.parse(line) as Record<string, unknown>;
  const result = (parsed.result as Record<string, unknown> | undefined) ?? parsed;
  return result.data as Record<string, unknown>;
}

// Nathan's own fixture edit: one positive and one shared negative, appended to the approved lists.
function withFixtures(text: string, id: string, fixtureId: string): string {
  const append = (source: string, list: string, entry: string) => {
    const start = source.indexOf(`export const ${list} = [`);
    const end = source.indexOf("] as const;", start);
    expect(start >= 0 && end > start).toBe(true);
    return `${source.slice(0, end)}${entry}\n${source.slice(end)}`;
  };
  const positive = `  { expectedRuleId: "${id}", url: "${positiveUrl}" },`;
  const negative = `  { expectedRuleId: "FALLBACK-01", fixtureId: "${fixtureId}", positiveRuleId: "${id}", url: "${negativeUrl}" },`;
  return append(
    append(text, "positiveRoutingFixtures", positive),
    "negativeSharedFixtures",
    negative,
  );
}

describe("reviewed add", () => {
  // Wrong behaviour caught: a test that pins the live approved rules, their count or the next free
  // ID, so a correct reviewed add fails the skill's own check.
  test("a reviewed add with its own fixtures keeps the routing suite green", async () => {
    const root = await mkdtemp(join(tmpdir(), "finicky-reviewed-add-"));
    roots.push(root);
    await chmod(root, 0o700);
    const pkg = join(root, "monash-tools");
    await cp(packageRoot, pkg, {
      recursive: true,
      filter: (source) => !/(^|\/)(node_modules|dist)(\/|$)/.test(relative(packageRoot, source)),
    });
    await symlink(join(packageRoot, "node_modules"), join(pkg, "node_modules"));
    const home = join(root, "home");
    const tools = join(root, "tools");
    for (const folder of [home, tools]) await mkdir(folder, { mode: 0o700 });
    const env = { HOME: home, MONASH_TOOLS_HOME: tools, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
    const link = (args: readonly string[], input = "") =>
      spawn(["run", "browser-routing/link-intake.ts", ...args, "--json"], pkg, env, input);
    const rules = (args: readonly string[]) =>
      spawn(["run", "browser-routing/rule-manage.ts", ...args, "--json"], pkg, env);

    const handle = String(
      data(await link(["capture", "--url", "-", "--expect", "work-profile"], workLink)).handle,
    );
    const id = String(data(await rules(["propose", "--url-handle", handle])).suggestedId);
    const proposal = data(await rules(["propose", "--url-handle", handle, "--id", id]));
    const binding = proposal.fixtureBinding as { negative: { list: string; fixtureId: string } };
    expect(binding.negative.list).toBe("negatives");

    const fixtures = join(pkg, "tests", "browser-routing", "fixtures.ts");
    await writeFile(
      fixtures,
      withFixtures(await readFile(fixtures, "utf8"), id, binding.negative.fixtureId),
    );
    const revision = String(data(await rules(["list"])).revision);
    const edit = ["add", "--url-handle", handle, "--id", id, "--if-revision", revision];
    const checked = data(await rules([...edit, "--check"]));
    expect(checked.candidateRevision).toBe(proposal.candidateRevision);
    const guard = ["--if-result", String(proposal.candidateRevision), "--reviewed-scope"];
    expect(data(await rules([...edit, ...guard])).revision).toBe(proposal.candidateRevision);
    const source = data(await link(["diagnose", handle])).source as Record<string, unknown>;
    expect(source.matchedRuleId).toBe(id);

    const suite = await spawn(["test", "tests/browser-routing"], pkg, env);
    // Only failing row names and counts leave the nested run, never a rule value.
    const failing = suite.stdout.split("\n").filter((line) => line.startsWith("(fail)"));
    const counts = /(\d+) pass[\s\S]*?(\d+) fail/.exec(suite.stdout);
    expect(failing).toEqual([]);
    expect([suite.exitCode, Number(counts?.[2]), Number(counts?.[1]) > 150]).toEqual([0, 0, true]);
  }, 300_000);
});
