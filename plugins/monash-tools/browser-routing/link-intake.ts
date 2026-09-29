import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { refusalEnvelope, successEnvelope } from "./cli-envelope.ts";
import {
  type BundleIdentity,
  InstallError,
  installPaths,
  observeBundleIdentity,
} from "./finicky-installation.ts";
import {
  discardLink,
  expectedRole,
  LINK_TTL_MS,
  LinkError,
  type LinkRecord,
  linkStateDir,
  listLinks,
  minimizedLink,
  newLinkRecord,
  readLink,
  storeLink,
  validHandle,
} from "./link-handle.ts";
import { createRouteDecider, type RouteDecider, type RouteDecision } from "./matcher.ts";
import { RECURSION_BUNDLE_IDS } from "./routing-settings.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { sourceRevision } from "./rule-management.ts";
import { toolsHome } from "./tools-home.ts";

const commands = ["capture", "diagnose", "list", "discard"] as const;
type Command = (typeof commands)[number];
const ttlMinutes = LINK_TTL_MS / 60_000;

const help = `Usage (agents add --json; no link command prints the link itself):
  pbpaste | bun run link -- capture --url - --expect work-profile|personal-profile [--json]
  bun run link -- diagnose HANDLE [--json]
  bun run link -- list [--json]
  bun run link -- discard HANDLE [--json]
  bun run link -- --help
Test and review overrides: --state-dir ABSOLUTE_DIR (all commands), and for capture and
diagnose --rules-file ABSOLUTE_PATH/rules.v1.json and --target ABSOLUTE_PATH/.finicky.js.
MONASH_TOOLS_HOME=ABSOLUTE_DIR (yours, mode 700) replaces ~ in the default link state, install
state and Finicky target; flags still win. JSON data reports defaultsSource: home or override.

Capture reads one http(s) link from stdin, keeps only its origin and path in an owner-only
record, and returns an opaque HANDLE with a diagnosis. Later steps use the HANDLE, so a changed
clipboard cannot change the link. List shows live handles and their expiry, never links.

Use a HANDLE with rules propose:
  Agents:                     bun --silent run rules -- propose --url-handle HANDLE --json
  Nathan's own terminal only: bun run rules -- propose --url-handle HANDLE
The second form prints the exact private scope; never run it from an agent transcript.

Retention: a HANDLE is unusable ${ttlMinutes} minutes after capture. No timer deletes the record.
Its plaintext file is removed by discard, or by the next link command or rules propose
--url-handle that runs after that time; deletion at the expiry instant is not guaranteed.
Default state: ~/.local/state/monash-tools/link-intake (created only by capture).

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

// Effects this run has completed, appended as they happen so a refusal reports them too.
type EffectLog = string[];

const optionTypes = {
  json: { type: "boolean" },
  url: { type: "string" },
  expect: { type: "string" },
  "state-dir": { type: "string" },
  "rules-file": { type: "string" },
  target: { type: "string" },
} as const;

const shape: Readonly<Record<Command, Readonly<{ arity: number; options: readonly string[] }>>> = {
  capture: { arity: 1, options: ["json", "url", "expect", "state-dir", "rules-file", "target"] },
  diagnose: { arity: 2, options: ["json", "state-dir", "rules-file", "target"] },
  list: { arity: 1, options: ["json", "state-dir"] },
  discard: { arity: 2, options: ["json", "state-dir"] },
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
    positionals.length === shape[known].arity &&
    new Set(names).size === names.length &&
    names.every((name) => shape[known].options.includes(name)) &&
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

// Every command an agent is told to run carries --json. A human-mode command appears only as
// something Nathan runs in his own terminal, because it prints exact private scope.
const repairSource =
  "Agent: run `bun --silent run rules -- list --json` and repair the rule source before any other step.";

function installFinding(identity: BundleIdentity): Finding {
  if (identity.checkoutBuildHash === null || identity.targetState === "unreadable") {
    return {
      code: "install-identity-unknown",
      nextAction:
        identity.checkoutBuildHash === null
          ? `The checkout cannot build (${identity.checkoutBuildRefusal}). ${repairSource}`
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
        "Source and installed bytes agree for this link. Finicky reload and visible Chrome routing are unverified: ask Nathan to confirm Finicky is running and click the link himself.",
    };
  }
  return {
    code: "install-differs-from-source",
    nextAction:
      "The installed bundle is not this checkout's build. Agent: run `bun --silent run install:finicky -- build --json`, then preview with `--request - --json`, and ask Nathan to approve apply.",
  };
}

function wrongRoute(record: LinkRecord, decision: RouteDecision & { kind: "route" }): Finding {
  if (record.expected === "work-profile") {
    const handle = record.handle;
    return {
      code: "source-missing-work-route",
      nextAction: `No source rule sends this link to work. Agent: run \`bun --silent run rules -- propose --url-handle ${handle} --json\`. For exact-scope review, Nathan runs \`bun run rules -- propose --url-handle ${handle}\` in his own terminal; then follow Change a route.`,
    };
  }
  const rule = decision.matchedRuleId;
  return {
    code: "source-routes-to-work",
    nextAction: `Source rule ${rule} sends this link to work. Agent: run \`bun --silent run rules -- inspect ${rule} --json\`. Nathan reviews its exact scope with \`bun run rules -- inspect ${rule}\` in his own terminal before any update or removal.`,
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
      nextAction: `The rule source is invalid (${source.cause}). ${repairSource}`,
    };
  }
  if (decision.kind === "reject") {
    return {
      code: "source-rejects-link",
      nextAction: `The source rules reject this link (${decision.reason}) without opening a browser; copy the intended link and capture again.`,
    };
  }
  if (decision.destinationRole === record.expected) return installFinding(identity);
  return wrongRoute(record, decision);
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

function logCleanup(effects: EffectLog, cleaned: number): void {
  if (cleaned > 0) effects.push("link-records-deleted");
}

// Diagnoses before storing, so a refused capture never writes a record.
async function capture(parsed: Parsed, stateDir: string, effects: EffectLog) {
  const expected = expectedRole(parsed.expect);
  const paths = installPaths({ sourcePath: parsed.rulesFile, targetPath: parsed.target });
  const text = await stdinText();
  await checkMinimizedDecision(text, paths.sourcePath);
  const record = newLinkRecord(text, expected);
  const data = await diagnose(record, parsed);
  logCleanup(effects, await storeLink(stateDir, record));
  effects.push("link-record-written");
  return data;
}

async function run(parsed: Parsed, effects: EffectLog): Promise<Record<string, unknown>> {
  const stateDir = linkStateDir(parsed.stateDir);
  switch (parsed.command) {
    case "capture":
      return capture(parsed, stateDir, effects);
    case "list": {
      const listed = await listLinks(stateDir);
      logCleanup(effects, listed.cleaned);
      return { links: listed.links };
    }
    case "discard": {
      const result = await discardLink(stateDir, validHandle(parsed.handle));
      if (result.discarded) effects.push("link-record-discarded");
      logCleanup(effects, result.cleaned);
      return { handle: parsed.handle, state: result.discarded ? "discarded" : "absent" };
    }
    case "diagnose": {
      const read = await readLink(stateDir, validHandle(parsed.handle));
      logCleanup(effects, read.cleaned);
      return diagnose(read.record, parsed);
    }
  }
}

function nextFor(command: Command, data: Record<string, unknown>): string {
  if (command === "discard") return "Capture the link again if it is still needed.";
  if (command === "list") {
    return "Discard finished handles with `bun --silent run link -- discard HANDLE --json`.";
  }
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
    `installed target=${installed.targetState} matches-checkout-build=${installed.bytesMatchCheckoutBuild ?? "not-applicable"}`,
    "finicky-reload=unverified visible-route=unverified",
    `finding ${data.finding}`,
    `next: ${data.nextAction}`,
  ].join("\n");
}

function humanText(command: Command, data: Record<string, unknown>): string {
  if (command === "discard") return `discard: ${data.handle} ${data.state}`;
  if (command === "list") {
    const links = data.links as readonly Record<string, unknown>[];
    if (links.length === 0) return "no live handles";
    return links
      .map((item) => `${item.handle} ${item.expected} expires=${item.expiresAt}`)
      .join("\n");
  }
  return humanDiagnosis(data);
}

// Any completed effect makes the run external; a run that changed nothing is an inspection.
function effectClass(effects: EffectLog) {
  return effects.length > 0 ? "external" : "inspect";
}

function emit(parsed: Parsed, data: Record<string, unknown>, effects: EffectLog): void {
  if (!parsed.json) {
    console.log(humanText(parsed.command, data));
    return;
  }
  console.log(
    successEnvelope({
      cli: "link-intake",
      command: parsed.command,
      commands,
      effectClass: effectClass(effects),
      effects: { completed: effects, uncertain: [] },
      data,
      nextAction: nextFor(parsed.command, data),
    }),
  );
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
  "unsafe-tools-home",
]);

const recopy = "Nothing was stored. Copy exactly one http(s) link and capture again.";
const recapture = "copy the link again and capture a fresh handle.";
const repairs: Readonly<Record<string, string>> = {
  "invalid-usage": "Read --help; pass the link on stdin, never as an argument.",
  "invalid-handle": "Use the handle that capture returned.",
  "invalid-expectation": "Pass --expect work-profile or --expect personal-profile.",
  "invalid-state-dir": "Pass an absolute --state-dir.",
  "unsafe-tools-home":
    "Set MONASH_TOOLS_HOME to an absolute directory you own with mode 700, or unset it; nothing was read or written.",
  "invalid-path":
    "Pass an absolute --rules-file named rules.v1.json and --target named .finicky.js.",
  "empty-link": recopy,
  "not-a-single-link": recopy,
  "malformed-link": recopy,
  "link-too-large": recopy,
  "unsupported-scheme": "Nothing was stored. Finicky routes only http and https links.",
  "embedded-credentials":
    "Nothing was stored. Copy the link without its user:password part and capture again.",
  "link-missing": `This handle was discarded or never existed; ${recapture}`,
  "link-expired": `The handle expired and its record was deleted; ${recapture}`,
  "link-corrupt": `The unreadable record was deleted; ${recapture}`,
  "unsafe-link-record": `The record was a symlink or not owner-only, so it was deleted unread; ${recapture}`,
  "too-many-links":
    "Run `bun --silent run link -- list --json` to see live handles (links are not shown), discard finished ones with `bun --silent run link -- discard HANDLE --json`, then capture again.",
  "unsafe-state-dir":
    "Restrict the link state directory to the owner (mode 700, owned by you), then retry.",
  "source-missing": "Restore the rule source, then retry.",
  "source-changed": "The rule source changed during diagnosis; run diagnose again.",
  "query-dependent-decision":
    "Nothing was stored. The matcher now reads query or fragment; report this before capturing.",
};

function failureCode(error: unknown): string {
  if (error instanceof LinkError || error instanceof InstallError) return error.code;
  return "internal-error";
}

function refuse(command: string, json: boolean, error: unknown, effects: EffectLog): number {
  const code = failureCode(error);
  if (error instanceof LinkError) logCleanup(effects, error.cleaned);
  const usage = usageCodes.has(code);
  const internal = code === "internal-error";
  const exitCode = internal ? 1 : usage ? 2 : 3;
  const repairAction =
    repairs[code] ?? "Inspect the link state directory, then retry once; report a repeat failure.";
  if (!json) {
    console.error(`link-intake: ${code}. ${repairAction}`);
    return exitCode;
  }
  console.log(
    refusalEnvelope({
      cli: "link-intake",
      command,
      commands,
      effectClass: effectClass(effects),
      effects: { completed: effects, uncertain: [] },
      causeCode: code,
      failureClass: internal ? "internal" : usage ? "usage" : "domain",
      exitCode,
      retryable: code === "source-changed",
      repairAction,
    }),
  );
  return exitCode;
}

async function main(args: readonly string[]): Promise<number> {
  const effects: EffectLog = [];
  const named = commands.find((item) => item === args[0]) ?? "unknown";
  try {
    if (isHelp(args)) {
      console.log(help.trimEnd());
      return 0;
    }
    const parsed = parseCommand(args);
    // Resolved before any read or write, so an unsafe override refuses first.
    const { defaultsSource } = toolsHome((code) => new LinkError(code));
    emit(parsed, { ...(await run(parsed, effects)), defaultsSource }, effects);
    return 0;
  } catch (error) {
    return refuse(named, args.includes("--json"), error, effects);
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
