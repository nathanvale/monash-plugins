import { randomUUID } from "node:crypto";
import {
  applyInstall,
  buildCandidate,
  InstallError,
  installPaths,
  previewInstall,
  recoverInstall,
  rollbackInstall,
  statePath,
  validId,
  verifyInstall,
} from "./finicky-installation.ts";

const commands = ["apply", "build", "preview", "recover", "resolve", "rollback", "verify"] as const;
type Command = (typeof commands)[number];
const help = `Usage:
  bun run build:finicky
  bun run install:finicky -- build [--request -] [--json]
  bun run install:finicky -- preview|apply|verify|rollback|recover|resolve --request - [--json]

Requests are one JSON object on stdin. Build accepts sourcePath and candidateDir.
Preview requires candidateId and accepts sourcePath, candidateDir, targetPath, stateDir.
Apply requires previewId. Verify and rollback require transactionId.
Resolve requires expectedTargetHash (SHA-256 or null). Every command except build accepts stateDir.
Default target is ~/.finicky.js. Default stateDir is ~/.local/state/monash-tools/finicky-install.
Pass the same stateDir to preview, apply, verify, rollback, recover and resolve.
Only apply and rollback replace target bytes.
Resolve clears a dead transaction lock after the observed target hash is acknowledged.
A lock temporary left before its lock was linked means no transaction began; recover
reports its preview target's observed hash, and resolve clears it after the same acknowledgement.
File-byte verification does not prove Finicky reload or visible browser routing.
Use bun --silent run for pure machine JSON through the package script.
`;

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InstallError("invalid-request");
  }
  return value as Record<string, unknown>;
}

async function request(required: boolean): Promise<Record<string, unknown>> {
  if (!required) return {};
  const raw = await Bun.stdin.text();
  if (new TextEncoder().encode(raw).byteLength > 16_384)
    throw new InstallError("request-too-large");
  try {
    return object(JSON.parse(raw));
  } catch {
    throw new InstallError("invalid-request");
  }
}

function requiredString(value: unknown): string {
  if (typeof value !== "string") throw new InstallError("invalid-request");
  return value;
}

function parseArgs(args: readonly string[]): {
  command: Command | "help";
  json: boolean;
  hasRequest: boolean;
} {
  const json = args.includes("--json");
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    if (args.length > (json ? 2 : 1)) throw new InstallError("invalid-usage");
    return { command: "help", json, hasRequest: false };
  }
  const [command, ...options] = args;
  if (!commands.includes(command as Command)) throw new InstallError("invalid-usage");
  const allowed = new Set(["--json", "--request", "-"]);
  if (options.some((option) => !allowed.has(option))) throw new InstallError("invalid-usage");
  if (options.filter((option) => option === "--json").length > 1) {
    throw new InstallError("invalid-usage");
  }
  const withoutJson = options.filter((option) => option !== "--json");
  const hasRequest =
    withoutJson.length === 2 && withoutJson[0] === "--request" && withoutJson[1] === "-";
  if ((!hasRequest && withoutJson.length > 0) || (command !== "build" && !hasRequest)) {
    throw new InstallError("invalid-usage");
  }
  return { command: command as Command, json, hasRequest };
}

function effectClass(command: Command | "help"): "inspect" | "repository-local" | "external" {
  if (["verify", "recover", "help"].includes(command)) return "inspect";
  if (command === "build") return "repository-local";
  return "external";
}

function emit(command: Command | "help", json: boolean, data: Record<string, unknown>): void {
  if (!json) {
    if (command === "help") console.log(help);
    else console.log(`${command}: ${JSON.stringify(data)}`);
    return;
  }
  const effect = ["build", "preview", "apply", "rollback", "resolve"].includes(command);
  const result = {
    runId: randomUUID(),
    commandIdentity: `finicky-install.${command}`,
    outcome: "success",
    effectClass: effectClass(command),
    transactionState: effect ? "completed" : "unchanged",
    causeCode: effect ? "SUCCESS_COMPLETED" : "SUCCESS_UNCHANGED",
    failureClass: null,
    exitCode: 0,
    data,
    retryable: false,
    repairAction: null,
    effects: {
      completed: effect ? [command] : [],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    },
    nextAction: nextFor(command, data),
  };
  console.log(
    JSON.stringify({
      envelopeVersion: 2,
      contractVersion: "2.0.0",
      message: `${command} completed`,
      availablePaths: commands.map((item) => `finicky-install.${item}`),
      result,
    }),
  );
}

function nextFor(command: Command | "help", data: Record<string, unknown>): string {
  switch (command) {
    case "build":
      return "Preview this candidate against the observed installed target.";
    case "preview":
      return "Review both hashes and the source revision before apply.";
    case "apply":
      return "Verify installed bytes, then observe Finicky reload and visible routing separately.";
    case "verify":
      return data.byteIdentity === true
        ? "Observe Finicky reload and visible routing separately."
        : "Inspect the current target before any further write.";
    case "rollback":
      return "Observe Finicky reload and visible routing separately.";
    case "recover":
      if (data.state === "lock-not-acquired")
        return "Resolve to clear the unlinked lock temporary; no transaction began.";
      return data.lockPresent === true
        ? "Inspect the observed hash and owned artifacts, then resolve the dead lock explicitly."
        : "No interrupted transaction was found.";
    case "resolve":
      if (data.transactionId === null)
        return Number(data.remainingUnlinkedLockTemporaryCount) > 0
          ? "Run recover again to acknowledge the remaining unlinked lock temporaries."
          : "No transaction began; retry the reviewed apply or rollback.";
      return data.state === "unknown"
        ? "Review the unknown target before creating a new preview."
        : "Verify the recovered transaction before another write.";
    case "help":
      return "Choose a command and provide its request through stdin.";
  }
}

function isUsage(code: string): boolean {
  return [
    "invalid-usage",
    "invalid-request",
    "request-too-large",
    "invalid-path",
    "invalid-id",
    "invalid-hash",
    "expected-hash-required",
  ].includes(code);
}

function failureResult(code: string, command: string): Record<string, unknown> {
  const recovery = code === "recovery-required";
  const usage = isUsage(code);
  const repairAction = repairFor(code);
  const exitCode = code === "internal-error" ? 1 : usage ? 2 : 3;
  return {
    runId: randomUUID(),
    commandIdentity: `finicky-install.${command}`,
    outcome: recovery ? "failed" : "refused",
    effectClass: "inspect",
    transactionState: recovery ? "unknown" : "unchanged",
    causeCode: code,
    failureClass: code === "internal-error" ? "internal" : usage ? "usage" : "domain",
    exitCode,
    data: null,
    retryable: false,
    repairAction,
    effects: {
      completed: [],
      remaining: [],
      uncertain: recovery ? ["target-replacement"] : [],
      inventoryComplete: !recovery,
    },
    ...(recovery
      ? { handoff: "Inspect transaction and target before another write." }
      : { nextAction: repairAction }),
  };
}

function fail(error: unknown, command: string, json: boolean): never {
  const code = error instanceof InstallError ? error.code : "internal-error";
  const repairAction = repairFor(code);
  const result = failureResult(code, command);
  if (json) {
    console.log(
      JSON.stringify({
        envelopeVersion: 2,
        contractVersion: "2.0.0",
        message: `${command} refused: ${code}`,
        availablePaths: commands.map((item) => `finicky-install.${item}`),
        result,
      }),
    );
  } else {
    console.error(`finicky-install: ${code}. ${repairAction}`);
  }
  process.exit(result.exitCode as number);
}

const repairMessages: Readonly<Record<string, string>> = {
  "recovery-required":
    "Run recover with the same stateDir; resolve a dead lock only after checking the observed hash.",
  "transaction-locked":
    "Run recover with the same stateDir; resolve a dead lock only after checking the observed hash.",
  "transaction-active": "Wait for the active transaction to finish, then inspect again.",
  "candidate-corrupt":
    "Inspect the candidate store and build a fresh candidate before previewing again.",
  "candidate-missing":
    "Inspect the candidate store and build a fresh candidate before previewing again.",
  "candidate-conflict":
    "Inspect the candidate store and build a fresh candidate before previewing again.",
  "invalid-manifest":
    "Inspect the candidate store and build a fresh candidate before previewing again.",
  "backup-mismatch":
    "Stop rollback; inspect the named backup and transaction before choosing a recovery action.",
  "backup-collision":
    "Run recover if a dead lock remains; then create a fresh preview. Leave the colliding backup untouched until its ownership is verified.",
  "unsafe-temporary-artifact":
    "Inspect the owned temporary artifact and correct its type or permissions before resolving the dead lock.",
  "rollback-unavailable":
    "This transaction has no verified prior installation; inspect its state before any new install.",
  "preview-consumed": "Create and review a fresh preview.",
  "source-missing": "Restore and validate the approved rules source before building.",
  "invalid-rule-source": "Restore and validate the approved rules source before building.",
  "unsafe-state-mode": "Restrict the candidate or state directory to owner access before retrying.",
  "no-interruption": "Run recover first and resolve only when it reports a dead lock.",
  "invalid-usage": "Read --help and provide one valid JSON request through stdin.",
  "invalid-request": "Read --help and provide one valid JSON request through stdin.",
  "internal-error":
    "Inspect the target and transaction state; run recover before attempting another write.",
};

function repairFor(code: string): string {
  if (code.startsWith("stale-"))
    return "Inspect the current source and target, then build and preview the intended candidate again.";
  return (
    repairMessages[code] ?? "Inspect the named artifact and correct the cause before retrying."
  );
}

async function main(args: readonly string[]): Promise<void> {
  const json = args.includes("--json");
  let commandName = commands.includes(args[0] as Command) ? (args[0] ?? "unknown") : "unknown";
  try {
    const parsed = parseArgs(args);
    commandName = parsed.command;
    if (parsed.command === "help") {
      emit("help", parsed.json, { help });
      return;
    }
    const input = await request(parsed.hasRequest);
    let data: Record<string, unknown>;
    switch (parsed.command) {
      case "build":
        data = await buildCandidate(installPaths(input));
        break;
      case "preview":
        data = await previewInstall(installPaths(input), requiredString(input.candidateId));
        break;
      case "apply":
        data = await applyInstall(statePath(input), validId(input.previewId));
        break;
      case "verify":
        data = await verifyInstall(statePath(input), validId(input.transactionId));
        break;
      case "rollback":
        data = await rollbackInstall(statePath(input), validId(input.transactionId));
        break;
      case "recover":
        data = await recoverInstall(statePath(input));
        break;
      case "resolve":
        if (!("expectedTargetHash" in input)) throw new InstallError("expected-hash-required");
        data = await recoverInstall(statePath(input), input.expectedTargetHash as string | null);
        break;
    }
    emit(parsed.command, parsed.json, data);
  } catch (error) {
    fail(error, commandName, json);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
