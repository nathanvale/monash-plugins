import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expectedProfileDisplayNames,
  positiveRoutingFixtures,
  rejectedRoutingFixtures,
} from "./fixtures.ts";

const SCRIPT = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../browser-routing/route-check.ts",
);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { force: true, recursive: true });
  }
});

async function run(args: readonly string[], stdin = "", closeStdin = true) {
  const cwd = await mkdtemp(resolve(tmpdir(), "route-check-test-"));
  temporaryDirectories.push(cwd);
  const child = Bun.spawn([process.execPath, "run", SCRIPT, ...args], {
    cwd,
    stderr: "pipe",
    stdin: "pipe",
    stdout: "pipe",
  });
  child.stdin.write(stdin);
  if (closeStdin) {
    child.stdin.end();
  }
  const stdoutObservation = new Response(child.stdout).text();
  const stderrObservation = new Response(child.stderr).text();
  const exitCode = await child.exited;
  const stdout = await stdoutObservation;
  const stderr = await stderrObservation;
  const files = await readdir(cwd);
  return { exitCode, files, stderr, stdout };
}

describe("route-check public process", () => {
  test("prints help with no arguments", async () => {
    const result = await run([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage:");
    expect(result.stderr).toBe("");
  });

  test("emits one redacted JSON success envelope", async () => {
    const fixture = positiveRoutingFixtures[0];
    const secretOpener = "example.secret-opener";
    const request = JSON.stringify({
      opener: { bundleId: secretOpener },
      url: `${fixture.url}?token=do-not-print#private-fragment`,
    });
    const result = await run(["--request", "-", "--json"], request);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      data: {
        destinationRole: "work-profile",
        outcome: "route",
      },
      schemaVersion: 1,
      status: "ok",
    });
    expect(result.stdout.includes(fixture.url)).toBe(false);
    expect(result.stdout).not.toContain("do-not-print");
    expect(result.stdout).not.toContain("private-fragment");
    expect(result.stdout).not.toContain(secretOpener);
    expect(result.stdout.includes(expectedProfileDisplayNames.work)).toBe(false);
    expect(result.stdout.includes(expectedProfileDisplayNames.personal)).toBe(false);
    expect(result.stderr.includes(expectedProfileDisplayNames.work)).toBe(false);
    expect(result.stderr.includes(expectedProfileDisplayNames.personal)).toBe(false);
    expect(result.files).toEqual([]);
  });

  for (const fixture of rejectedRoutingFixtures) {
    test(`keeps ${fixture.expectedReason} on stdout and its hint on stderr`, async () => {
      const result = await run(["--request", "-", "--json"], JSON.stringify({ url: fixture.url }));

      expect(result.exitCode).toBe(3);
      expect(JSON.parse(result.stdout)).toMatchObject({
        data: { outcome: "reject", reason: fixture.expectedReason },
        schemaVersion: 1,
        status: "ok",
      });
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { action: "CHANGE_INPUT", safeToRetrySameInput: false },
        schemaVersion: 1,
        status: "error",
      });
      expect(result.stdout.includes(fixture.url)).toBe(false);
      expect(result.stderr.includes(fixture.url)).toBe(false);
      expect(result.files).toEqual([]);
    });
  }

  test("reports invalid request JSON only on stderr", async () => {
    const result = await run(["--request", "-", "--json"], "{not-json");
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: "E_USAGE" },
      schemaVersion: 1,
      status: "error",
    });
  });

  test("rejects stdin overflow without waiting for EOF", async () => {
    const result = await Promise.race([
      run(["--request", "-", "--json"], "x".repeat(65_537), false),
      Bun.sleep(2_000).then(() => {
        throw new Error("route-check waited for stdin EOF after observing the overflow byte");
      }),
    ]);

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: "E_USAGE" },
      message: "request exceeds maximum size",
      status: "error",
    });
    expect(result.files).toEqual([]);
  });

  test("rejects oversized and over-specified requests before matching", async () => {
    const oversized = await run(
      ["--request", "-", "--json"],
      JSON.stringify({ url: `https://example.invalid/${"x".repeat(65_536)}` }),
    );
    const overSpecified = await run(
      ["--request", "-", "--json"],
      JSON.stringify({ extra: true, url: "https://example.invalid/" }),
    );

    for (const result of [oversized, overSpecified]) {
      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: { code: "E_USAGE" },
        status: "error",
      });
      expect(result.files).toEqual([]);
    }
  });
});
