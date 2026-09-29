import { readFile } from "node:fs/promises";
import {
  createRouteDecider,
  type RejectReason,
  type RetryGuidance,
  type RouteDecider,
  type RouteDecision,
  type RouteInput,
} from "./matcher.ts";
import { RECURSION_BUNDLE_IDS } from "./routing-settings.ts";
import { parseRuleText } from "./rule-document.ts";

const SCHEMA_VERSION = 1 as const;
const MAX_REQUEST_BYTES = 65_536;

class RequestTooLargeError extends Error {}

const HELP = `Usage:
  bun run route-check -- --request - [--json]
  bun run route-check -- --help

Reads exactly one JSON request from stdin. It never launches a browser.

Request:
  {"url":"https://example.invalid/smoke","opener":{"bundleId":"example.app"}}

Exit codes:
  0  work route or personal fallback
  2  invalid command usage or request shape
  3  fail-closed input rejection
  4  missing, invalid, or unapproved private rules
  5  unexpected read-only runtime failure
`;

type ParsedArguments =
  | Readonly<{ kind: "help" }>
  | Readonly<{ json: boolean; kind: "run" }>
  | Readonly<{ json: boolean; kind: "usage-error" }>;

type ErrorHint = Readonly<{
  action: "CHANGE_INPUT" | "REPAIR_CONFIG" | "DO_NOT_RETRY" | "RETRY_ONCE" | "ESCALATE";
  code: string;
  errorFamily: "configuration" | "input" | "internal" | "recursion" | "usage";
  exitCodeHint: 2 | 3 | 4 | 5;
  hintVersion: 1;
  idempotencyRisk: "none";
  recoverability: "input-change" | "repair" | "retry" | "terminal";
  retryable: boolean;
  safeToRetrySameInput: boolean;
  severity: "error";
}>;

function parseArguments(args: readonly string[]): ParsedArguments {
  if (args.length === 0 || (args.length === 1 && (args[0] === "--help" || args[0] === "-h"))) {
    return { kind: "help" };
  }

  const json = args.includes("--json");
  const remaining = args.filter((argument) => argument !== "--json");
  const uniqueJson = args.filter((argument) => argument === "--json").length <= 1;
  if (
    uniqueJson &&
    remaining.length === 2 &&
    remaining[0] === "--request" &&
    remaining[1] === "-"
  ) {
    return { json, kind: "run" };
  }

  return { json, kind: "usage-error" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function parseRequest(text: string): RouteInput | null {
  if (text.length === 0 || new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) {
    return null;
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(value) || !hasOnlyKeys(value, ["url", "opener"]) || typeof value.url !== "string") {
    return null;
  }

  if (value.opener === undefined || value.opener === null) {
    return { url: value.url };
  }
  if (
    !isRecord(value.opener) ||
    !hasOnlyKeys(value.opener, ["bundleId"]) ||
    (value.opener.bundleId !== null &&
      value.opener.bundleId !== undefined &&
      typeof value.opener.bundleId !== "string")
  ) {
    return null;
  }

  const bundleId = value.opener.bundleId as string | null | undefined;
  return bundleId === undefined
    ? { opener: {}, url: value.url }
    : { opener: { bundleId }, url: value.url };
}

async function readStdinText(): Promise<string> {
  const reader = Bun.stdin.stream().getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;

  try {
    while (byteLength <= MAX_REQUEST_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      const remaining = MAX_REQUEST_BYTES + 1 - byteLength;
      const chunk = value.subarray(0, remaining);
      chunks.push(chunk);
      byteLength += chunk.byteLength;
    }

    if (byteLength > MAX_REQUEST_BYTES) {
      await reader.cancel().catch(() => {});
      throw new RequestTooLargeError();
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function hintForUsage(): ErrorHint {
  return {
    action: "CHANGE_INPUT",
    code: "E_USAGE",
    errorFamily: "usage",
    exitCodeHint: 2,
    hintVersion: 1,
    idempotencyRisk: "none",
    recoverability: "input-change",
    retryable: false,
    safeToRetrySameInput: false,
    severity: "error",
  };
}

function hintForReject(reason: RejectReason, retry: RetryGuidance): ErrorHint {
  const action =
    retry === "change-input"
      ? "CHANGE_INPUT"
      : retry === "repair-config"
        ? "REPAIR_CONFIG"
        : "DO_NOT_RETRY";
  return {
    action,
    code: `E_${reason.replaceAll("-", "_").toUpperCase()}`,
    errorFamily:
      reason === "invalid-rule-set"
        ? "configuration"
        : reason === "recursion"
          ? "recursion"
          : "input",
    exitCodeHint: reason === "invalid-rule-set" ? 4 : 3,
    hintVersion: 1,
    idempotencyRisk: "none",
    recoverability:
      retry === "change-input" ? "input-change" : retry === "repair-config" ? "repair" : "terminal",
    retryable: false,
    safeToRetrySameInput: false,
    severity: "error",
  };
}

function hintForUnexpected(): ErrorHint {
  return {
    action: "RETRY_ONCE",
    code: "E_INTERNAL",
    errorFamily: "internal",
    exitCodeHint: 5,
    hintVersion: 1,
    idempotencyRisk: "none",
    recoverability: "retry",
    retryable: true,
    safeToRetrySameInput: true,
    severity: "error",
  };
}

function writeError(json: boolean, message: string, hint: ErrorHint): void {
  if (json) {
    console.error(
      JSON.stringify({
        error: hint,
        message,
        schemaVersion: SCHEMA_VERSION,
        status: "error",
      }),
    );
    return;
  }
  console.error(`route-check: ${message}; action=${hint.action}`);
}

function renderDecision(runId: string, decision: RouteDecision, json: boolean): void {
  if (json) {
    console.log(
      JSON.stringify({
        data:
          decision.kind === "route"
            ? {
                destinationRole: decision.destinationRole,
                evidence: decision.evidence,
                matchedRuleId: decision.matchedRuleId,
                outcome: decision.kind,
                retry: "never",
                runId,
              }
            : {
                outcome: decision.kind,
                reason: decision.reason,
                retry: decision.retry,
                runId,
              },
        schemaVersion: SCHEMA_VERSION,
        status: "ok",
      }),
    );
    return;
  }

  if (decision.kind === "route") {
    console.log(
      `route ${decision.destinationRole} rule=${decision.matchedRuleId} evidence=${decision.evidence} run=${runId}`,
    );
    return;
  }
  console.log(`reject reason=${decision.reason} retry=${decision.retry} run=${runId}`);
}

export async function main(
  args: readonly string[],
  stdinText: () => Promise<string>,
  routeDecider?: RouteDecider,
  ruleSourceText: () => Promise<string> = () =>
    readFile(new URL("./rules.v1.json", import.meta.url), "utf8"),
): Promise<number> {
  const parsed = parseArguments(args);
  if (parsed.kind === "help") {
    console.log(HELP.trimEnd());
    return 0;
  }
  if (parsed.kind === "usage-error") {
    writeError(parsed.json, "invalid command usage; run with --help", hintForUsage());
    return 2;
  }

  try {
    const request = parseRequest(await stdinText());
    if (!request) {
      writeError(parsed.json, "invalid request shape", hintForUsage());
      return 2;
    }

    let decider = routeDecider;
    if (!decider) {
      try {
        decider = createRouteDecider(parseRuleText(await ruleSourceText()).rules, {
          recursionBundleIds: RECURSION_BUNDLE_IDS,
        });
      } catch {
        decider = createRouteDecider([]);
      }
    }
    const decision = decider(request);
    const runId = crypto.randomUUID();
    renderDecision(runId, decision, parsed.json);
    if (decision.kind === "route") {
      return 0;
    }

    writeError(
      parsed.json,
      "request rejected without dispatch",
      hintForReject(decision.reason, decision.retry),
    );
    return decision.reason === "invalid-rule-set" ? 4 : 3;
  } catch (error) {
    if (error instanceof RequestTooLargeError) {
      writeError(parsed.json, "request exceeds maximum size", hintForUsage());
      return 2;
    }
    writeError(parsed.json, "unexpected read-only runtime failure", hintForUnexpected());
    return 5;
  }
}

if (import.meta.main) {
  process.exitCode = await main(Bun.argv.slice(2), readStdinText);
}
