// Real child processes: the extension's runner spawns bun against a temporary package whose
// `link` script is the fake CLI. This proves the stdin-only handoff across a process boundary.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliRunner } from "../src/cli-runner";
import { checkCopiedLink, discardLink, type Handle, handleCall } from "../src/link-check";
import { CANARIES, HANDLE } from "./fixtures";

const root = mkdtempSync(join(tmpdir(), "finicky-link-check-"));
const packageDir = join(root, "package");
const logPath = join(root, "received.json");
const fakeCli = join(import.meta.dir, "fake-link-cli.ts");
const bunPath = process.execPath;
const savedPath = process.env.PATH;

// A link whose text would run commands if any shell ever interpreted it.
const HOSTILE_LINK = "https://work-canary.invalid/private-path-canary/$(touch${IFS}shell-ran)`touch${IFS}tick-ran`;x";

mkdirSync(packageDir, { mode: 0o700 });
writeFileSync(
  join(packageDir, "package.json"),
  JSON.stringify({ name: "fake-monash-tools", private: true, scripts: { link: `bun ${JSON.stringify(fakeCli)}` } }),
);

beforeEach(() => {
  rmSync(logPath, { force: true });
  process.env.FAKE_LINK_LOG = logPath;
  process.env.FAKE_LINK_MODE = "diagnosis";
  // Raycast's child has no mise shims on PATH; the runner must put bun's directory first itself.
  process.env.PATH = "/usr/bin:/bin";
});

afterAll(() => {
  process.env.PATH = savedPath;
  rmSync(root, { recursive: true, force: true });
});

function received(): { args: string[]; stdin: string } {
  return JSON.parse(readFileSync(logPath, "utf8"));
}

function expectNoCanary(value: unknown) {
  const text = JSON.stringify(value);
  for (const canary of CANARIES) expect(text).not.toContain(canary);
}

describe("createCliRunner with a real process", () => {
  test("the link crosses on stdin, verbatim, and never in argv or through a shell", async () => {
    const run = createCliRunner({ bunPath, packageDir });
    const view = await checkCopiedLink({ readClipboard: async () => HOSTILE_LINK, run });

    const got = received();
    expect(got.args).toEqual(["capture", "--url", "-", "--expect", "work-profile", "--json"]);
    expect(got.stdin).toBe(HOSTILE_LINK);
    expect(got.args.join(" ")).not.toContain("canary");
    expect(readdirSync(packageDir).sort()).toEqual(["package.json"]);
    expect(existsSync(join(root, "shell-ran"))).toBe(false);
    expect(view.status).toBe("diagnosis");
    expect(view.handle).toBe(HANDLE as Handle);
    expectNoCanary(view);
  });

  test("discard passes the handle in argv and sends empty stdin", async () => {
    const run = createCliRunner({ bunPath, packageDir });
    const view = await discardLink(run, HANDLE as Handle);

    expect(received()).toEqual({ args: ["discard", HANDLE, "--json"], stdin: "" });
    expect(view.status).toBe("discarded");
  });

  test("stderr is discarded unread and a refusal exit code is kept", async () => {
    process.env.FAKE_LINK_MODE = "refuse";
    const run = createCliRunner({ bunPath, packageDir });
    const outcome = await run(handleCall("diagnose", HANDLE as Handle));

    expect(outcome.kind).toBe("exited");
    if (outcome.kind === "exited") expect(outcome.exitCode).toBe(3);
    expect(JSON.stringify(outcome)).not.toContain("stderr-canary");
  });

  test("only a call that opts in gets its stderr, for the rules CLI's refusal envelope", async () => {
    process.env.FAKE_LINK_MODE = "refuse";
    const run = createCliRunner({ bunPath, packageDir });
    const outcome = await run({ ...handleCall("diagnose", HANDLE as Handle), captureStderr: true });

    expect(outcome.kind).toBe("exited");
    if (outcome.kind === "exited") expect(outcome.stderr).toContain("stderr-canary");
  });

  test("a hung CLI is stopped at the timeout", async () => {
    process.env.FAKE_LINK_MODE = "hang";
    const run = createCliRunner({ bunPath, packageDir, timeoutMs: 1_000 });
    const view = await checkCopiedLink({ readClipboard: async () => HOSTILE_LINK, run });
    expect(view.rows).toEqual([{ label: "Error", value: "cli-timed-out" }]);
  });

  test("oversized output is refused", async () => {
    process.env.FAKE_LINK_MODE = "huge";
    const run = createCliRunner({ bunPath, packageDir });
    const view = await checkCopiedLink({ readClipboard: async () => HOSTILE_LINK, run });
    expect(view.rows).toEqual([{ label: "Error", value: "cli-unreadable" }]);
  });

  test("a missing bun executable is reported, not thrown", async () => {
    const run = createCliRunner({ bunPath: join(root, "no-such-bun"), packageDir });
    const view = await checkCopiedLink({ readClipboard: async () => HOSTILE_LINK, run });
    expect(view.rows).toEqual([{ label: "Error", value: "cli-unavailable" }]);
    expect(existsSync(logPath)).toBe(false);
  });

  test("relative preference paths start no process", async () => {
    const run = createCliRunner({ bunPath: "bun", packageDir: "plugins/monash-tools" });
    const view = await checkCopiedLink({ readClipboard: async () => HOSTILE_LINK, run });
    expect(view.rows).toEqual([{ label: "Error", value: "settings-invalid" }]);
    expect(existsSync(logPath)).toBe(false);
  });
});
