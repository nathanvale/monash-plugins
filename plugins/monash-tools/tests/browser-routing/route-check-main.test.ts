import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { asRuleId, type RouteDecider } from "../../browser-routing/matcher.ts";
import { main } from "../../browser-routing/route-check.ts";

afterEach(() => {
  mock.restore();
});

describe("route-check terminal mappings", () => {
  test("maps an invalid private rule set to exit 4", async () => {
    const stdout = spyOn(console, "log").mockImplementation(() => {});
    const stderr = spyOn(console, "error").mockImplementation(() => {});
    const invalidRules: RouteDecider = () => ({
      kind: "reject",
      reason: "invalid-rule-set",
      retry: "repair-config",
    });

    const exitCode = await main(
      ["--request", "-", "--json"],
      async () => JSON.stringify({ url: "https://example.invalid/" }),
      invalidRules,
    );

    expect(exitCode).toBe(4);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toMatchObject({
      data: { outcome: "reject", reason: "invalid-rule-set" },
      status: "ok",
    });
    expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toMatchObject({
      error: { action: "REPAIR_CONFIG", exitCodeHint: 4 },
      status: "error",
    });
  });

  test("a malformed hand-edited document returns configuration repair exit 4", async () => {
    const stdout = spyOn(console, "log").mockImplementation(() => {});
    const stderr = spyOn(console, "error").mockImplementation(() => {});
    const source = JSON.parse(
      readFileSync(new URL("../../browser-routing/rules.v1.json", import.meta.url), "utf8"),
    );
    source.rules[1].id = source.rules[0].id;

    const exitCode = await main(
      ["--request", "-", "--json"],
      async () => JSON.stringify({ url: "https://example.invalid/" }),
      undefined,
      async () => JSON.stringify(source),
    );

    expect(exitCode).toBe(4);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toMatchObject({
      data: { outcome: "reject", reason: "invalid-rule-set" },
    });
    expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toMatchObject({
      error: { action: "REPAIR_CONFIG", exitCodeHint: 4 },
    });
  });

  test("broken JSON also returns configuration repair exit 4", async () => {
    const stdout = spyOn(console, "log").mockImplementation(() => {});
    const stderr = spyOn(console, "error").mockImplementation(() => {});
    const exitCode = await main(
      ["--request", "-", "--json"],
      async () => JSON.stringify({ url: "https://example.invalid/" }),
      undefined,
      async () => "{bad-json",
    );
    expect(exitCode).toBe(4);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toMatchObject({
      data: { outcome: "reject", reason: "invalid-rule-set" },
    });
    expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toMatchObject({
      error: { action: "REPAIR_CONFIG" },
    });
  });

  test("maps an unexpected read failure to one safe retry and exit 5", async () => {
    const stdout = spyOn(console, "log").mockImplementation(() => {});
    const stderr = spyOn(console, "error").mockImplementation(() => {});

    const exitCode = await main(["--request", "-", "--json"], async () => {
      throw new Error("private source detail");
    });

    expect(exitCode).toBe(5);
    expect(stdout).not.toHaveBeenCalled();
    expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toMatchObject({
      error: {
        action: "RETRY_ONCE",
        exitCodeHint: 5,
        safeToRetrySameInput: true,
      },
      message: "unexpected read-only runtime failure",
      status: "error",
    });
    expect(String(stderr.mock.calls[0]?.[0])).not.toContain("private source detail");
  });

  test("retains request-size validation for injected readers", async () => {
    const stdout = spyOn(console, "log").mockImplementation(() => {});
    const stderr = spyOn(console, "error").mockImplementation(() => {});
    const routeDecider = mock(() => ({
      destinationRole: "work-profile" as const,
      evidence: "url" as const,
      kind: "route" as const,
      matchedRuleId: asRuleId("SHOULD-NOT-RUN"),
    }));

    const exitCode = await main(
      ["--request", "-", "--json"],
      async () => JSON.stringify({ url: `https://example.invalid/${"x".repeat(65_536)}` }),
      routeDecider,
    );

    expect(exitCode).toBe(2);
    expect(routeDecider).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(JSON.parse(String(stderr.mock.calls[0]?.[0]))).toMatchObject({
      error: { code: "E_USAGE" },
      message: "invalid request shape",
      status: "error",
    });
  });
});
