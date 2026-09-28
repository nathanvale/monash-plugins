import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { type EffectClass, successEnvelope } from "./cli-envelope.ts";
import {
  type BundleIdentity,
  InstallError,
  installPaths,
  observeBundleIdentity,
} from "./finicky-installation.ts";
import {
  captureLink,
  discardLink,
  expectedRole,
  LINK_TTL_MS,
  LinkError,
  type LinkRecord,
  linkStateDir,
  minimizedLink,
  readLink,
  sweepLinks,
  validHandle,
} from "./link-handle.ts";
import { createRouteDecider, type RouteDecider, type RouteDecision } from "./matcher.ts";
import { RECURSION_BUNDLE_IDS } from "./routing-settings.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { sourceRevision } from "./rule-management.ts";

const commands = ["capture", "diagnose", "discard"] as const;
type Command = (typeof commands)[number];

const help = `Usage:
  pbpaste | bun run link -- capture --url - --expect work-profile|personal-profile [--json]
  bun run link -- diagnose HANDLE [--json]
  bun run link -- discard HANDLE [--json]
Test and review overrides: --state-dir ABSOLUTE_DIR, --rules-file ABSOLUTE_PATH/rules.v1.json,
--target ABSOLUTE_PATH/.finicky.js (capture and diagnose), --state-dir only (discard).

Capture reads one http(s) link from stdin, keeps only its origin and path in an owner-only
record, and returns an opaque HANDLE with a diagnosis. The link is never printed. A later
diagnose or rules propose uses the HANDLE, so a changed clipboard cannot change the link.
Pass HANDLE to: bun run rules -- propose --url-handle HANDLE [--json]

Records expire ${LINK_TTL_MS / 3_600_000} hours after capture. Every link command first deletes
expired records; discard deletes one now. Default state: ~/.local/state/monash-tools/link-intake.

Diagnose reports the source rule result, the checkout bundle built in memory, and the installed
target's bytes as separate states. It never builds a candidate, installs, reloads Finicky, or
opens a browser; Finicky reload and visible Chrome routing stay unverified.
`;

type Parsed = Readonly<{
  command: Command;
  json: boolean;
  handle: string | undefined;
  expect: string | undefined;
  stateDir: string | undefined;
  rulesFile: string | undefined;
  target: string | undefined;
}>;

const optionTypes = {
  json: { type: "boolean" },
  url: { type: "string" },
  expect: { type: "string" },
  "state-dir": { type: "string" },
  "rules-file": { type: "string" },
  target: { type: "string" },
} as const;

const allowedOptions: Readonly<Record<Command, readonly string[]>> = {
  capture: ["json", "url", "expect", "state-dir", "rules-file", "target"],
  diagnose: ["json", "state-dir", "rules-file", "target"],
  discard: ["json", "state-dir"],
};

function tokens(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: optionTypes,
    });
  } catch {
    throw new LinkError("invalid-usage");
  }
}

function isHelp(args: readonly string[]): boolean {
  return args.length === 0 || (args.length === 1 && ["--help", "-h"].includes(args[0] ?? ""));
}

function usableCommand(
  positionals: readonly string[],
  names: readonly string[],
  url: string | undefined,
): Command {
  const known = commands.find((item) => item === positionals[0]);
  if (!known) throw new LinkError("invalid-usage");
  const valid =
    positionals.length === (known === "capture" ? 1 : 2) &&
    new Set(names).size === names.length &&
    names.every((name) => allowedOptions[known].includes(name)) &&
    (known !== "capture" || url === "-");
  if (!valid) throw new LinkError("invalid-usage");
  return known;
}

function parseCommand(args: readonly string[]): Parsed {
  const { values, positionals, tokens: parsed } = tokens(args);
  const names = parsed.filter((token) => token.kind === "option").map((token) => token.name);
  return {
    command: usableCommand(positionals, names, values.url),
    json: values.json === true,
    handle: positionals[1],
    expect: values.expect,
    stateDir: values["state-dir"],
    rulesFile: values["rules-file"],
    target: values.target,
  };
}

type SourceResult = Readonly<{
  state: "evaluated" | "invalid";
  revision: string;
  cause: string | null;
  decide: RouteDecider;
}>;

async function sourceRules(sourcePath: string): Promise<SourceResult> {
  const text = await readFile(sourcePath, "utf8").catch(() => {
    throw new LinkError("source-missing");
  });
  const revision = sourceRevision(text);
  try {
    const rules = parseRuleText(text).rules;
    const decide = createRouteDecider(rules, { recursionBundleIds: RECURSION_BUNDLE_IDS });
    return { state: "evaluated", revision, cause: null, decide };
  } catch (error) {
    if (!(error instanceof RuleDocumentError)) throw error;
    return { state: "invalid", revision, cause: error.code, decide: createRouteDecider([]) };
  }
}

function decisionView(decision: RouteDecision) {
  return decision.kind === "route"
    ? {
        outcome: "route",
        destinationRole: decision.destinationRole,
        matchedRuleId: decision.matchedRuleId,
        evidence: decision.evidence,
      }
    : { outcome: "reject", reason: decision.reason };
}

type Finding = Readonly<{ code: string; nextAction: string }>;

function installFinding(identity: BundleIdentity): Finding {
  if (identity.checkoutBuildHash === null || identity.targetState === "unreadable") {
    return {
      code: "install-identity-unknown",
      nextAction:
        identity.checkoutBuildHash === null
          ? `The checkout cannot build (${identity.checkoutBuildRefusal}); repair the rule source before comparing the installed bundle.`
          : "The installed target is not a regular file; inspect it before any install step.",
    };
  }
  if (identity.targetState === "absent") {
    return {
      code: "install-absent",
      nextAction:
        "No bundle is installed at the target; follow the reviewed Install flow after exact source review.",
    };
  }
  if (identity.bytesMatchCheckoutBuild) {
    return {
      code: "source-and-install-agree",
      nextAction:
        "Source and installed bytes agree for this link; Finicky reload and visible Chrome routing are unverified, so ask Nathan to confirm Finicky is running and click the link himself.",
    };
  }
  return {
    code: "install-differs-from-source",
    nextAction:
      "The installed bundle is not this checkout's build; run install:finicky build and preview, then ask Nathan to approve apply.",
  };
}

function finding(
  source: SourceResult,
  decision: RouteDecision,
  record: LinkRecord,
  identity: BundleIdentity,
): Finding {
  if (source.state === "invalid") {
    return {
      code: "source-rules-invalid",
      nextAction: `The rule source is invalid (${source.cause}); run rules list and repair it before any other step.`,
    };
  }
  if (decision.kind === "reject") {
    return {
      code: "source-rejects-link",
      nextAction: `The source rules reject this link (${decision.reason}) without opening a browser; copy the intended link and capture again.`,
    };
  }
  if (decision.destinationRole === record.expected) return installFinding(identity);
  if (record.expected === "work-profile") {
    return {
      code: "source-missing-work-route",
      nextAction: `No source rule sends this link to work; run rules propose --url-handle ${record.handle}, then follow Change a route with Nathan's exact-scope review.`,
    };
  }
  return {
    code: "source-routes-to-work",
    nextAction: `Source rule ${decision.matchedRuleId} sends this link to work; inspect it with Nathan before any update or removal.`,
  };
}

async function diagnose(record: LinkRecord, parsed: Parsed): Promise<Record<string, unknown>> {
  const paths = installPaths({ sourcePath: parsed.rulesFile, targetPath: parsed.target });
  const source = await sourceRules(paths.sourcePath);
  const decision = source.decide({ url: record.url });
  const identity = await observeBundleIdentity(paths);
  if (identity.sourceRevision !== null && identity.sourceRevision !== source.revision) {
    throw new LinkError("source-changed");
  }
  const result = finding(source, decision, record, identity);
  return {
    handle: record.handle,
    expected: record.expected,
    expiresAt: record.expiresAt,
    queryOrFragmentDropped: record.queryOrFragmentDropped,
    source: {
      state: source.state,
      revision: source.revision,
      cause: source.cause,
      opener: "not-evaluated",
      ...decisionView(decision),
    },
    installed: {
      checkoutBuildHash: identity.checkoutBuildHash,
      checkoutBuildRefusal: identity.checkoutBuildRefusal,
      targetState: identity.targetState,
      targetHash: identity.targetHash,
      bytesMatchCheckoutBuild: identity.bytesMatchCheckoutBuild,
    },
    finickyReload: "unverified",
    visibleRoute: "unverified",
    finding: result.code,
    nextAction: result.nextAction,
  };
}

// The stored link must decide exactly as the copied one did; otherwise dropping the query or
// fragment would change the diagnosis, so nothing is kept.
async function checkMinimizedDecision(text: string, sourcePath: string): Promise<void> {
  const minimized = minimizedLink(text);
  const source = await sourceRules(sourcePath);
  const copiedDecision = source.decide({ url: text.trim() });
  const storedDecision = source.decide({ url: minimized.url });
  if (JSON.stringify(copiedDecision) !== JSON.stringify(storedDecision)) {
    throw new LinkError("query-dependent-decision");
  }
}

async function stdinText(): Promise<string> {
  const text = await Bun.stdin.text();
  if (new TextEncoder().encode(text).byteLength > 65_536) throw new LinkError("link-too-large");
  return text;
}

async function run(parsed: Parsed): Promise<Record<string, unknown>> {
  const stateDir = linkStateDir(parsed.stateDir);
  if (parsed.command === "capture") {
    const expected = expectedRole(parsed.expect);
    const paths = installPaths({ sourcePath: parsed.rulesFile, targetPath: parsed.target });
    const text = await stdinText();
    await checkMinimizedDecision(text, paths.sourcePath);
    const record = await captureLink(stateDir, text, expected);
    try {
      return await diagnose(record, parsed);
    } catch (error) {
      // A refused capture hands back no handle, so it keeps no record either.
      await discardLink(stateDir, record.handle);
      throw error;
    }
  }
  const handle = validHandle(parsed.handle);
  await sweepLinks(stateDir);
  if (parsed.command === "discard") {
    return { handle, state: (await discardLink(stateDir, handle)) ? "discarded" : "absent" };
  }
  return diagnose(await readLink(stateDir, handle), parsed);
}

const effectClasses: Readonly<Record<Command, EffectClass>> = {
  capture: "external",
  diagnose: "inspect",
  discard: "external",
};

function envelope(command: string, message: string, result: Record<string, unknown>): string {
  return JSON.stringify({
    envelopeVersion: 2,
    contractVersion: "2.0.0",
    message,
    availablePaths: commands.map((item) => `link-intake.${item}`),
    result: { runId: randomUUID(), commandIdentity: `link-intake.${command}`, ...result },
  });
}

function nextFor(command: Command, data: Record<string, unknown>): string {
  if (command === "discard") return "Capture the link again if it is still needed.";
  return String(data.nextAction);
}

function humanDiagnosis(data: Record<string, unknown>): string {
  const source = data.source as Record<string, unknown>;
  const installed = data.installed as Record<string, unknown>;
  const route =
    source.outcome === "route"
      ? `route ${source.destinationRole} rule=${source.matchedRuleId} evidence=${source.evidence}`
      : `reject reason=${source.reason}`;
  return [
    `handle ${data.handle} expected=${data.expected} expires=${data.expiresAt}`,
    `source ${source.state} revision=${source.revision}: ${route}`,
    `installed target=${installed.targetState} matches-checkout-build=${installed.bytesMatchCheckoutBuild}`,
    "finicky-reload=unverified visible-route=unverified",
    `finding ${data.finding}`,
    `next: ${data.nextAction}`,
  ].join("\n");
}

function emit(command: Command, json: boolean, data: Record<string, unknown>): void {
  if (json) {
    console.log(
      successEnvelope({
        cli: "link-intake",
        command,
        commands,
        effectClass: effectClasses[command],
        effect: command !== "diagnose",
        data,
        nextAction: nextFor(command, data),
      }),
    );
  } else {
    console.log(
      command === "discard" ? `discard: ${data.handle} ${data.state}` : humanDiagnosis(data),
    );
  }
}

const usageCodes = new Set([
  "invalid-usage",
  "invalid-handle",
  "invalid-expectation",
  "invalid-state-dir",
  "invalid-path",
  "empty-link",
  "not-a-single-link",
  "malformed-link",
  "unsupported-scheme",
  "embedded-credentials",
  "link-too-large",
]);

const recopy = "Nothing was stored. Copy exactly one http(s) link and capture again.";
const unsafeState =
  "Restrict the link state directory to the owner (700, records 600), then retry.";
const repairs: Readonly<Record<string, string>> = {
  "invalid-usage": "Read --help; pass the link on stdin, never as an argument.",
  "invalid-handle": "Use the handle that capture returned.",
  "invalid-expectation": "Pass --expect work-profile or --expect personal-profile.",
  "invalid-state-dir": "Pass an absolute --state-dir.",
  "invalid-path":
    "Pass an absolute --rules-file named rules.v1.json and --target named .finicky.js.",
  "empty-link": recopy,
  "not-a-single-link": recopy,
  "malformed-link": recopy,
  "link-too-large": recopy,
  "unsupported-scheme": "Nothing was stored. Finicky routes only http and https links.",
  "embedded-credentials":
    "Nothing was stored. Copy the link without its user:password part and capture again.",
  "link-missing": "Capture the link again; this handle was discarded or never existed.",
  "link-expired": "The expired record was deleted; copy the link again and capture it.",
  "link-corrupt": "The unreadable record was deleted; copy the link again and capture it.",
  "too-many-links": "Discard finished handles or wait for expiry, then capture again.",
  "unsafe-state-dir": unsafeState,
  "unsafe-link-record": unsafeState,
  "source-missing": "Restore the rule source, then retry.",
  "source-changed": "The rule source changed during diagnosis; run diagnose again.",
  "query-dependent-decision":
    "Nothing was stored. The matcher now reads query or fragment; report this before capturing.",
};

function failure(code: string): Record<string, unknown> {
  const usage = usageCodes.has(code);
  const internal = code === "internal-error";
  const exitCode = internal ? 1 : usage ? 2 : 3;
  const repairAction =
    repairs[code] ?? "Inspect the link state directory, then retry once; report a repeat failure.";
  return {
    outcome: "refused",
    effectClass: "inspect",
    transactionState: "unchanged",
    causeCode: code,
    failureClass: internal ? "internal" : usage ? "usage" : "domain",
    exitCode,
    data: null,
    retryable: code === "source-changed",
    repairAction,
    effects: { completed: [], remaining: [], uncertain: [], inventoryComplete: true },
    nextAction: repairAction,
  };
}

function failureCode(error: unknown): string {
  if (error instanceof LinkError || error instanceof InstallError) return error.code;
  return "internal-error";
}

async function main(args: readonly string[]): Promise<number> {
  const json = args.includes("--json");
  const named = commands.find((item) => item === args[0]) ?? "unknown";
  try {
    if (isHelp(args)) {
      console.log(help.trimEnd());
      return 0;
    }
    const parsed = parseCommand(args);
    emit(parsed.command, parsed.json, await run(parsed));
    return 0;
  } catch (error) {
    const code = failureCode(error);
    const result = failure(code);
    if (json) console.log(envelope(named, `${named} refused: ${code}`, result));
    else console.error(`link-intake: ${code}. ${result.repairAction}`);
    return result.exitCode as number;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
