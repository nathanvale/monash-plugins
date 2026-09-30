import { readFile } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { handAuthoredInventory } from "../tests/browser-routing/fixtures.ts";
import { combinedInventory, parseFixtureAdditions } from "./fixture-additions.ts";
import { LinkError, linkStateDir, readLink } from "./link-handle.ts";
import {
  type LinkedCandidate,
  type LinkedRequest,
  linkedCandidate,
  writeLinkedCandidate,
} from "./linked-add.ts";
import type { RouteRule } from "./matcher.ts";
import { assertNoPendingWrite, recoverPair, replaceFile, withSourceLock } from "./paired-write.ts";
import { PROFILE_DESTINATIONS } from "./routing-settings.ts";
import { parseRuleText, type RuleDocument, RuleDocumentError } from "./rule-document.ts";
import {
  applyRuleEdit,
  checkRuleEdit,
  draftRuleEdit,
  type Edit,
  type FixtureBinding,
  type FixtureInventory,
  type LinkChange,
  type LinkProposal,
  linkChange,
  proposeRule,
  type RuleChange,
  sourceRevision,
  suggestedRuleId,
} from "./rule-management.ts";
import { type DefaultsSource, toolsHome } from "./tools-home.ts";

const defaultSourcePath = fileURLToPath(new URL("./rules.v1.json", import.meta.url));
const defaultFixturesPath = fileURLToPath(
  new URL("../tests/browser-routing/fixtures.added.v1.json", import.meta.url),
);

const help = `Usage:
  bun run rules -- list [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- inspect RULE_ID [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url - [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url-handle HANDLE [--id RULE_ID] [--path-depth N] [--reveal-scope] [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --url-handle HANDLE --id RULE_ID [--path-depth N] --if-revision SHA256 --check [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --url-handle HANDLE --id RULE_ID [--path-depth N] --if-revision SHA256 --if-result SHA256 --reviewed-scope [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --request - --if-revision SHA256 --check [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --request - --if-revision SHA256 [--if-result SHA256] --reviewed-scope [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- remove RULE_ID --if-revision SHA256 [--check|--if-result SHA256] [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url-handle HANDLE --negative-handle HANDLE --id RULE_ID [--path-depth N] [--reveal-scope] [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH --fixtures-file ABSOLUTE_PATH]
  bun run rules -- add --url-handle HANDLE --negative-handle HANDLE --id RULE_ID [--path-depth N] --if-revision SHA256 --check [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH --fixtures-file ABSOLUTE_PATH]
  bun run rules -- add --url-handle HANDLE --negative-handle HANDLE --id RULE_ID [--path-depth N] --if-revision SHA256 --if-result SHA256 --reviewed-scope [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH --fixtures-file ABSOLUTE_PATH]
  bun run rules -- recover [--json] [--rules-file ABSOLUTE_PATH --fixtures-file ABSOLUTE_PATH]

The private rule file is browser-routing/rules.v1.json. Read a revision with list.
A HANDLE from bun run link -- capture generates one work-profile url-prefix rule in memory, so
every HANDLE command needs a work-profile capture; --path-depth keeps the first N path segments (default all). propose without --id suggests an
unused ID; with --id it returns the change, fixtureBinding, and candidateRevision, the sha256 of
the would-be rule file. Scopes a link cannot express take one rule JSON through stdin.
--check validates the whole edit against the independent fixture inventory and writes nothing.
--reviewed-scope asserts that Nathan reviewed the exact scope. --if-result must equal the
candidateRevision he approved: required with --url-handle, and optional with --request - and
remove. An update that leaves the rule unchanged writes nothing. The CLI's boundary example never
counts as the independent negative neighbour of a rule generated from a HANDLE, or of a
url-prefix scope that --request - adds or changes.
Human-mode propose and inspect print exact private scope: agents always add --json, and
Nathan runs the human form in his own terminal. --url-handle also deletes expired links.
Rule edits do not build, install, or dispatch Finicky.

Captured-link add: --negative-handle names a personal-profile capture of a neighbour Nathan chose
on the rule's host, outside its scope. The CLI then writes the rule and two fixtures (the work
link and that neighbour) to tests/browser-routing/fixtures.added.v1.json; hand-authored fixtures
stay untouched. candidateRevision then covers both files. Both must sit in one linked git
worktree on a named branch other than main or master; propose reports the worktree folder,
branch and uncommitted file count. The CLI never commits. --reveal-scope adds the exact scope,
destination profile and example links to JSON for Nathan's own Raycast view; agents never pass
it. An interrupted paired write leaves a journal, and every command that reads fixtures refuses
until recover restores or confirms a known state. --fixtures-file requires --rules-file, and a
--negative-handle command with --rules-file requires --fixtures-file.
`;

// defaultsSource labels the root of the default link state, whether or not a flag overrides it.
type LinkSource = Readonly<{
  handle: string;
  stateDir: string;
  defaultsSource: DefaultsSource;
  id?: string;
  pathDepth?: number;
  neighbour?: string;
  revealScope?: boolean;
}>;

type LinkEditSource = LinkSource & Readonly<{ id: string }>;

// expectedResult is the candidateRevision Nathan approved; --check takes none.
type EditBase = Readonly<{
  json: boolean;
  sourcePath: string;
  fixturesPath: string;
  expectedRevision: string;
  check: boolean;
  expectedResult?: string;
}>;

type ParsedCommand =
  | Readonly<{ kind: "help" }>
  | Readonly<{ kind: "list"; json: boolean; sourcePath: string }>
  | Readonly<{
      kind: "propose";
      json: boolean;
      sourcePath: string;
      fixturesPath: string;
      link?: LinkSource;
    }>
  | Readonly<{ kind: "recover"; json: boolean; sourcePath: string; fixturesPath: string }>
  | Readonly<{ kind: "inspect"; json: boolean; sourcePath: string; id: string }>
  | (EditBase & Readonly<{ kind: "add" | "update"; link?: LinkEditSource }>)
  | (EditBase & Readonly<{ kind: "remove"; id: string }>);

type ProposeCommand = Extract<ParsedCommand, { kind: "propose" }>;

type EditCommand = Extract<ParsedCommand, { kind: "add" | "update" | "remove" }>;

const optionTypes = {
  json: { type: "boolean" },
  "rules-file": { type: "string" },
  url: { type: "string" },
  "url-handle": { type: "string" },
  "link-state-dir": { type: "string" },
  id: { type: "string" },
  "path-depth": { type: "string" },
  request: { type: "string" },
  "if-revision": { type: "string" },
  "if-result": { type: "string" },
  "reviewed-scope": { type: "boolean" },
  check: { type: "boolean" },
  "negative-handle": { type: "string" },
  "fixtures-file": { type: "string" },
  "reveal-scope": { type: "boolean" },
} as const;

type OptionName = keyof typeof optionTypes;

type Invocation = Readonly<{
  values: ReturnType<typeof parseOptions>["values"];
  positionals: readonly string[];
  names: readonly string[];
  json: boolean;
  sourcePath: string;
  fixturesPath: string;
}>;

const readOptions: readonly OptionName[] = ["json", "rules-file"];
const pairedOptions: readonly OptionName[] = [...readOptions, "fixtures-file"];
const linkOptions: readonly OptionName[] = [
  ...pairedOptions,
  "url-handle",
  "negative-handle",
  "link-state-dir",
  "id",
  "path-depth",
];
const proposeLinkOptions: readonly OptionName[] = [...linkOptions, "reveal-scope"];
const requestEditOptions: readonly OptionName[] = [
  ...pairedOptions,
  "request",
  "if-revision",
  "if-result",
  "reviewed-scope",
  "check",
];
const linkEditOptions: readonly OptionName[] = [
  ...linkOptions,
  "if-revision",
  "if-result",
  "reviewed-scope",
  "check",
];
const removeOptions: readonly OptionName[] = [
  ...pairedOptions,
  "if-revision",
  "if-result",
  "check",
];

function parseOptions(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    tokens: true,
    options: optionTypes,
  });
}

function tokenize(args: readonly string[]) {
  let parsed: ReturnType<typeof parseOptions>;
  try {
    parsed = parseOptions(args);
  } catch {
    throw new RuleDocumentError("invalid-usage");
  }
  const names = parsed.tokens.filter((token) => token.kind === "option").map((token) => token.name);
  if (new Set(names).size !== names.length) throw new RuleDocumentError("invalid-usage");
  return { values: parsed.values, positionals: parsed.positionals, names };
}

function rulesFile(path: string | undefined): string {
  const sourcePath = path ?? defaultSourcePath;
  if (!isAbsolute(sourcePath) || basename(sourcePath) !== "rules.v1.json") {
    throw new RuleDocumentError("invalid-rules-file");
  }
  return sourcePath;
}

// The fixture additions belong to the checkout's own rule file. A moved rule file therefore needs
// its own fixture file before a captured-link add, and a moved fixture file needs its rule file.
function fixturesFile(values: Invocation["values"]): string {
  const path = values["fixtures-file"];
  const pairedAdd = values["negative-handle"] !== undefined;
  if (path === undefined) {
    if (pairedAdd && values["rules-file"] !== undefined) {
      throw new RuleDocumentError("paired-files-required");
    }
    return defaultFixturesPath;
  }
  if (values["rules-file"] === undefined) throw new RuleDocumentError("paired-files-required");
  if (!isAbsolute(path) || basename(path) !== "fixtures.added.v1.json") {
    throw new RuleDocumentError("invalid-fixtures-file");
  }
  return path;
}

function accepts(
  invocation: Invocation,
  positionalCount: number,
  options: readonly OptionName[],
): boolean {
  return (
    invocation.positionals.length === positionalCount &&
    invocation.names.every((name) => (options as readonly string[]).includes(name))
  );
}

function sha256Option(value: string | boolean | undefined, missing: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) {
    throw new RuleDocumentError(missing);
  }
  return value;
}

function readCommand(invocation: Invocation): ParsedCommand | undefined {
  const { json, positionals, sourcePath, fixturesPath } = invocation;
  const [command, id] = positionals;
  if (command === "recover" && accepts(invocation, 1, pairedOptions)) {
    return { kind: "recover", json, sourcePath, fixturesPath };
  }
  if (command === "list" && accepts(invocation, 1, readOptions)) {
    return { kind: "list", json, sourcePath };
  }
  if (command === "inspect" && id && accepts(invocation, 2, readOptions)) {
    return { kind: "inspect", json, sourcePath, id };
  }
  if (command === "propose") return proposeCommand(invocation);
  return undefined;
}

function linkSource(values: Invocation["values"]): LinkSource | undefined {
  const handle = values["url-handle"];
  if (!handle) return undefined;
  const depth = values["path-depth"];
  if (depth !== undefined && !/^\d{1,4}$/.test(depth)) throw new RuleDocumentError("invalid-usage");
  const { defaultsSource } = toolsHome((code) => new LinkError(code));
  return {
    handle,
    stateDir: linkStateDir(values["link-state-dir"]),
    defaultsSource,
    ...(values.id === undefined ? {} : { id: values.id }),
    ...(depth === undefined ? {} : { pathDepth: Number(depth) }),
    ...(values["negative-handle"] === undefined ? {} : { neighbour: values["negative-handle"] }),
    ...(values["reveal-scope"] === true ? { revealScope: true } : {}),
  };
}

function proposeCommand(invocation: Invocation): ParsedCommand | undefined {
  const { json, sourcePath, fixturesPath, values } = invocation;
  if (values.url === "-" && accepts(invocation, 1, [...readOptions, "url"])) {
    return { kind: "propose", json, sourcePath, fixturesPath };
  }
  const link = linkSource(values);
  if (link && accepts(invocation, 1, proposeLinkOptions)) {
    if (link.neighbour !== undefined && link.id === undefined) {
      throw new RuleDocumentError("id-required");
    }
    return { kind: "propose", json, sourcePath, fixturesPath, link };
  }
  return undefined;
}

function linkEditCommand(
  invocation: Invocation,
  kind: "add" | "update",
  base: EditBase,
): ParsedCommand {
  const link = linkSource(invocation.values);
  if (!link || !accepts(invocation, 1, linkEditOptions))
    throw new RuleDocumentError("invalid-usage");
  const { id } = link;
  if (id === undefined) throw new RuleDocumentError("id-required");
  // A neighbour proves a new route's boundary; an update would retarget existing evidence.
  if (link.neighbour !== undefined && kind !== "add") throw new RuleDocumentError("invalid-usage");
  if (!base.check && base.expectedResult === undefined) {
    throw new RuleDocumentError("result-required");
  }
  return { kind, ...base, link: { ...link, id } };
}

function expectedResultOption(value: string | undefined): Pick<EditBase, "expectedResult"> {
  return value === undefined ? {} : { expectedResult: sha256Option(value, "result-required") };
}

function editCommand(invocation: Invocation): ParsedCommand {
  const { json, positionals, sourcePath, fixturesPath, values } = invocation;
  const [command, id] = positionals;
  if (command !== "add" && command !== "update" && command !== "remove") {
    throw new RuleDocumentError("invalid-usage");
  }
  const expectedRevision = sha256Option(values["if-revision"], "revision-required");
  const check = values.check === true;
  // --check writes nothing, so it takes no scope attestation or approved result.
  if (check && (values["reviewed-scope"] === true || values["if-result"] !== undefined)) {
    throw new RuleDocumentError("invalid-usage");
  }
  const base: EditBase = {
    json,
    sourcePath,
    fixturesPath,
    expectedRevision,
    check,
    ...expectedResultOption(values["if-result"]),
  };
  if (command === "remove") {
    if (id && accepts(invocation, 2, removeOptions)) return { kind: "remove", ...base, id };
    throw new RuleDocumentError("invalid-usage");
  }
  if (!check && values["reviewed-scope"] !== true) {
    throw new RuleDocumentError("scope-review-required");
  }
  if (values.request === "-" && accepts(invocation, 1, requestEditOptions)) {
    return { kind: command, ...base };
  }
  return linkEditCommand(invocation, command, base);
}

export function parseRuleManageArgs(args: readonly string[]): ParsedCommand {
  if (args.length === 0 || (args.length === 1 && ["--help", "-h"].includes(args[0] ?? ""))) {
    return { kind: "help" };
  }
  const { values, positionals, names } = tokenize(args);
  const invocation: Invocation = {
    values,
    positionals,
    names,
    json: values.json === true,
    sourcePath: rulesFile(values["rules-file"]),
    fixturesPath: fixturesFile(values),
  };
  return readCommand(invocation) ?? editCommand(invocation);
}

function output(json: boolean, data: unknown, human: string): void {
  console.log(json ? JSON.stringify({ schemaVersion: 1, status: "ok", data }) : human);
}

const repairQuestions = new Map([
  ["need-tenant-or-path-evidence", "Which tenant or path segment identifies this work surface?"],
  ["port-scope-unsupported", "Can this route be identified without a port-specific condition?"],
  [
    "scope-review-required",
    "Has Nathan reviewed the exact scope and an independent negative neighbour?",
  ],
  [
    "source-locked",
    "Inspect the lock owner PID and orphaned temp files; remove them only after that process stops.",
  ],
  ["stale-source-revision", "Refresh the rule list and review the current source before retrying."],
  [
    "path-depth-out-of-range",
    "How many leading path segments identify this work surface? propose reports maxPathDepth.",
  ],
  [
    "expectation-mismatch",
    "Can Nathan copy a work example of this scope, captured with --expect work-profile?",
  ],
  [
    "candidate-changed",
    "Re-run --check and ask Nathan to review the new candidateRevision before writing.",
  ],
  ["result-required", "Which candidateRevision did Nathan approve for this edit?"],
  ["id-required", "Which rule ID should this edit use? propose without --id suggests one."],
  [
    "duplicate-id",
    "Which unused rule ID should this route take? propose without --id suggests one.",
  ],
  [
    "unsafe-tools-home",
    "Can MONASH_TOOLS_HOME name an absolute directory you own with mode 700, or be unset?",
  ],
  [
    "unsupported-link-update",
    "Can Nathan author this rule's reviewed JSON for --request -? A link cannot express its kind.",
  ],
  [
    "negative-fixture-not-independent",
    "Which negative neighbour did Nathan choose himself, rather than the CLI's boundary example?",
  ],
  [
    "negative-expectation-mismatch",
    "Can Nathan copy a personal example, captured with --expect personal-profile?",
  ],
  [
    "negative-not-neighbour",
    "Which page on the rule's own host should stay personal? Capture that as the neighbour.",
  ],
  [
    "negative-same-as-work-link",
    "Which other page on this host should stay personal? The neighbour must differ from the link.",
  ],
  [
    "paired-files-required",
    "Pass --rules-file and --fixtures-file together, both from the same checkout.",
  ],
  [
    "fixture-write-interrupted",
    "Run bun --silent run rules -- recover --json with the same file options, then start again.",
  ],
  [
    "fixture-write-unrecognized",
    "Compare both files with git diff in Nathan's own terminal; restore them before removing the journal.",
  ],
  [
    "invalid-fixture-additions",
    "Restore tests/browser-routing/fixtures.added.v1.json from git before any rule edit.",
  ],
  ["checkout-not-git", "Point the package folder at a linked git worktree of monash-plugins."],
  [
    "checkout-not-worktree",
    "Create a linked worktree on a task branch and point the package folder at it.",
  ],
  ["checkout-detached", "Switch this worktree to a named task branch before adding a rule."],
  [
    "checkout-default-branch",
    "Switch this worktree to a task branch; rule edits never land on main or master directly.",
  ],
  ["checkout-busy", "Finish or abort the merge, rebase or cherry-pick in this worktree first."],
  ["checkout-split", "Keep the rule file and fixture file in the same worktree."],
]);
const linkRepairQuestion = "Can Nathan copy the link again so a fresh handle can be captured?";
const linkFailureCodes = new Set([
  "invalid-handle",
  "link-missing",
  "link-expired",
  "link-corrupt",
  "unsafe-state-dir",
  "unsafe-link-record",
]);
const fixtureRepairQuestion = "Which independently authored fixture should change for this scope?";
const unexpectedFailureCodes = new Set(["filesystem-error", "internal-error"]);

function isFilesystemError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^E[A-Z]+$/.test(error.code)
  );
}

function failureCode(error: unknown): string {
  if (error instanceof RuleDocumentError || error instanceof LinkError) return error.code;
  return isFilesystemError(error) ? "filesystem-error" : "internal-error";
}

function repairQuestion(code: string): string | undefined {
  const fixtureFailure = code.endsWith("fixture-inventory") || code.endsWith("fixture-regression");
  if (linkFailureCodes.has(code)) return linkRepairQuestion;
  return repairQuestions.get(code) ?? (fixtureFailure ? fixtureRepairQuestion : undefined);
}

function humanFailure(code: string, path?: string, question?: string): string {
  const location = path ? ` at ${path}` : "";
  const repair = question ? `\n${question}` : "";
  return `rule management failed: ${code}${location}${repair}`;
}

function fail(error: unknown, json: boolean): never {
  const code = failureCode(error);
  const path = error instanceof RuleDocumentError ? error.path : undefined;
  const question = repairQuestion(code);
  console.error(
    json
      ? JSON.stringify({ schemaVersion: 1, status: "error", code, path, repairQuestion: question })
      : humanFailure(code, path, question),
  );
  process.exit(unexpectedFailureCodes.has(code) ? 5 : 2);
}

async function stdin(): Promise<string> {
  const text = await Bun.stdin.text();
  if (new TextEncoder().encode(text).byteLength > 65_536)
    throw new RuleDocumentError("request-too-large");
  return text;
}

// expectedResult, when given, must equal the would-be file's hash before anything is written. An
// unchanged file is left untouched.
async function editSource(
  sourcePath: string,
  edit: Edit,
  inventory: FixtureInventory,
  expectedRevision: string,
  expectedResult?: string,
): Promise<string> {
  return withSourceLock(sourcePath, expectedRevision, async () => {
    const currentText = await readFile(sourcePath, "utf8");
    const result = applyRuleEdit(currentText, expectedRevision, edit, inventory);
    if (expectedResult !== undefined && result.revision !== expectedResult) {
      throw new RuleDocumentError("candidate-changed");
    }
    if (result.revision === expectedRevision) return result.revision;
    if (sourceRevision(await readFile(sourcePath, "utf8")) !== expectedRevision) {
      throw new RuleDocumentError("stale-source-revision");
    }
    await replaceFile(sourcePath, result.text);
    return result.revision;
  });
}

// Hand-authored fixtures plus the link additions, refused while a paired write is unsettled.
async function loadInventory(fixturesPath: string): Promise<FixtureInventory> {
  await assertNoPendingWrite(fixturesPath);
  const additions = parseFixtureAdditions(await readFile(fixturesPath, "utf8"));
  return combinedInventory(handAuthoredInventory, additions);
}

// A proposal from a HANDLE carries the label of its link state's default root.
type HandleProposal = LinkProposal & Readonly<{ defaultsSource?: DefaultsSource }>;

// Redacted labels shared by every proposal; the exact scope appears only in human mode.
function proposalLabels(proposal: HandleProposal) {
  const { defaultsSource } = proposal;
  return {
    kind: proposal.kind,
    scope: "exact-host-and-path",
    boundary: "adjacent-path",
    approval: "required",
    queryIgnored: proposal.queryIgnored,
    ...(defaultsSource === undefined ? {} : { defaultsSource }),
  };
}

function scopeLines(proposal: LinkProposal, label: string): string[] {
  const { host, pathPrefix } = proposal.match;
  const depth = `path depth ${proposal.pathDepth} of ${proposal.maxPathDepth}`;
  return [
    `${label} ${proposal.kind}: ${host}${pathPrefix} (${depth})`,
    `Boundary example: ${proposal.boundaryExample}`,
    ...(proposal.queryIgnored ? ["Query parameters are outside the match."] : []),
  ];
}

const reviewNote = "Review exact scope and author an independent negative neighbour before adding.";

function showProposal(proposal: LinkProposal, json: boolean): void {
  const queryNote = proposal.queryIgnored ? "\nQuery parameters are outside the match." : "";
  output(
    json,
    proposalLabels(proposal),
    `Suggested ${proposal.kind}: ${proposal.match.host}${proposal.match.pathPrefix}\nBoundary example: ${proposal.boundaryExample}${queryNote}\n${reviewNote}`,
  );
}

function showLinkProposal(
  proposal: HandleProposal,
  revision: string,
  suggestedId: string,
  link: LinkSource,
  json: boolean,
): void {
  const { pathDepth, maxPathDepth } = proposal;
  output(
    json,
    {
      ...proposalLabels(proposal),
      destinationRole: "work-profile",
      pathDepth,
      maxPathDepth,
      revision,
      suggestedId,
      ...(link.revealScope === true
        ? {
            destinationProfile: PROFILE_DESTINATIONS["work-profile"].profile,
            ...revealed(proposal, {}),
          }
        : {}),
    },
    [
      ...scopeLines(proposal, "Suggested"),
      `Suggested ID: ${suggestedId} (add --id to see the candidate)`,
      `Revision: ${revision}`,
      reviewNote,
    ].join("\n"),
  );
}

function currentScope(rule: RouteRule | undefined): string {
  if (rule === undefined) return "none (new rule)";
  if (rule.kind === "url-prefix") return `${rule.kind}: ${rule.host}${rule.pathPrefix}`;
  return rule.kind === "exact-host" ? `${rule.kind}: ${rule.host}` : rule.kind;
}

function bindingLines(binding: FixtureBinding): string[] {
  return [binding.positive, binding.negative].map(({ list, ...fields }) => {
    const pairs = Object.entries(fields).map(([key, value]) => `${key} ${value}`);
    return `  ${list}: ${pairs.join(", ")}`;
  });
}

type Candidate = Readonly<{
  plan: LinkChange;
  proposal: HandleProposal;
  current: RouteRule | undefined;
  revision: string;
  candidateRevision: string;
}>;

function showCandidate(candidate: Candidate, json: boolean): void {
  const { plan, proposal, revision, candidateRevision } = candidate;
  const { rule } = plan.edit;
  const profile = PROFILE_DESTINATIONS[rule.destinationRole].profile;
  output(
    json,
    {
      ...proposalLabels(proposal),
      id: rule.id,
      destinationRole: rule.destinationRole,
      pathDepth: proposal.pathDepth,
      maxPathDepth: proposal.maxPathDepth,
      change: plan.change,
      revision,
      candidateRevision,
      fixtureBinding: plan.fixtureBinding,
    },
    [
      `Rule ${rule.id} (${plan.edit.action}, change ${plan.change})`,
      `Current scope: ${currentScope(candidate.current)}`,
      ...scopeLines(proposal, "Proposed"),
      `Destination: ${rule.destinationRole} (profile ${profile})`,
      `Generated rule JSON:\n${JSON.stringify(rule, null, 2)}`,
      "Fixture binding (Nathan writes both; the boundary example cannot be the negative):",
      ...bindingLines(plan.fixtureBinding),
      `Revision: ${revision}`,
      `Candidate revision: ${candidateRevision}`,
    ].join("\n"),
  );
}

function showList(document: RuleDocument, currentText: string, json: boolean): void {
  const revision = sourceRevision(currentText);
  const rows = document.rules.map((rule) => ({
    id: rule.id,
    kind: rule.kind,
    destinationRole: rule.destinationRole,
  }));
  output(
    json,
    { revision, rules: rows },
    `Revision: ${revision}\n${rows.map((row) => `${row.id}  ${row.kind}  ${row.destinationRole}`).join("\n")}`,
  );
}

function showRule(document: RuleDocument, id: string, json: boolean): void {
  const rule = document.rules.find((item) => item.id === id);
  if (!rule) throw new RuleDocumentError("rule-not-found");
  output(
    json,
    {
      id: rule.id,
      kind: rule.kind,
      destinationRole: rule.destinationRole,
      negativeFixtureId: "negativeFixtureId" in rule ? rule.negativeFixtureId : undefined,
    },
    JSON.stringify(rule, null, 2),
  );
}

// The captured link read once through its handle. A generated rule is a work route, so every
// proposal needs a work-profile capture.
async function linkProposal(link: LinkSource): Promise<HandleProposal> {
  return (await capturedWork(link)).proposal;
}

async function capturedWork(link: LinkSource) {
  const { record } = await readLink(link.stateDir, link.handle);
  if (record.expected !== "work-profile") {
    throw new RuleDocumentError("expectation-mismatch");
  }
  const proposal = proposeRule(record.url, link.pathDepth);
  const queryIgnored = proposal.queryIgnored || record.queryOrFragmentDropped;
  const handleProposal: HandleProposal = {
    ...proposal,
    queryIgnored,
    defaultsSource: link.defaultsSource,
  };
  return { proposal: handleProposal, url: record.url };
}

type NeighbourLink = LinkEditSource & Readonly<{ neighbour: string }>;

// Both captured links, read once through their handles. The neighbour must be a personal capture.
async function linkedRequest(link: NeighbourLink) {
  const work = await capturedWork(link);
  const { record } = await readLink(link.stateDir, link.neighbour);
  if (record.expected !== "personal-profile") {
    throw new RuleDocumentError("negative-expectation-mismatch");
  }
  const request: LinkedRequest = {
    id: link.id,
    proposal: work.proposal,
    evidence: { workUrl: work.url, neighbourUrl: record.url },
    handAuthored: handAuthoredInventory,
  };
  return { request, proposal: work.proposal };
}

// Exact scope and examples, only behind --reveal-scope, for Nathan's own Raycast view.
function revealed(proposal: LinkProposal, examples: Readonly<Record<string, string>>) {
  return {
    scope: { host: proposal.match.host, pathPrefix: proposal.match.pathPrefix },
    examples: { ...examples, boundary: proposal.boundaryExample },
  };
}

function showLinkedCandidate(
  candidate: LinkedCandidate,
  proposal: HandleProposal,
  request: LinkedRequest,
  reveal: boolean,
  json: boolean,
): void {
  const { plan, checkout } = candidate;
  const { rule } = plan.edit;
  const profile = PROFILE_DESTINATIONS[rule.destinationRole].profile;
  const { workUrl, neighbourUrl } = request.evidence;
  output(
    json,
    {
      ...proposalLabels(proposal),
      id: rule.id,
      destinationRole: rule.destinationRole,
      pathDepth: proposal.pathDepth,
      maxPathDepth: proposal.maxPathDepth,
      change: plan.change,
      revision: candidate.revision,
      fixtureRevision: candidate.fixtureRevision,
      candidateRevision: candidate.candidateRevision,
      fixtureBinding: plan.fixtureBinding,
      checkout,
      ...(reveal
        ? {
            destinationProfile: profile,
            ...revealed(proposal, { included: workUrl, excluded: neighbourUrl }),
          }
        : {}),
    },
    [
      `Rule ${rule.id} (add, change ${plan.change}); fixtures generated from both captures`,
      ...scopeLines(proposal, "Proposed"),
      `Destination: ${rule.destinationRole} (profile ${profile})`,
      `Included example: ${workUrl}`,
      `Excluded example (your neighbour): ${neighbourUrl}`,
      `Worktree: ${checkout.folder} on branch ${checkout.branch}; ${checkout.uncommittedFiles} uncommitted files`,
      `Revision: ${candidate.revision}`,
      `Candidate revision (rules and fixtures): ${candidate.candidateRevision}`,
    ].join("\n"),
  );
}

async function runPropose(command: ProposeCommand, json: boolean): Promise<void> {
  const { link } = command;
  if (!link) return showProposal(proposeRule(await stdin()), json);
  if (link.neighbour !== undefined && link.id !== undefined) {
    const neighbourLink = { ...link, id: link.id, neighbour: link.neighbour };
    await assertNoPendingWrite(command.fixturesPath);
    const { request, proposal } = await linkedRequest(neighbourLink);
    const paths = { rulesPath: command.sourcePath, fixturesPath: command.fixturesPath };
    const candidate = await linkedCandidate(paths, request);
    return showLinkedCandidate(candidate, proposal, request, link.revealScope === true, json);
  }
  const proposal = await linkProposal(link);
  const currentText = await readFile(command.sourcePath, "utf8");
  const document = parseRuleText(currentText);
  const revision = sourceRevision(currentText);
  if (link.id === undefined) {
    return showLinkProposal(proposal, revision, suggestedRuleId(document), link, json);
  }
  const plan = linkChange(document, link.id, proposal);
  const draft = draftRuleEdit(currentText, revision, plan.edit);
  const current = document.rules.find((rule) => rule.id === link.id);
  showCandidate({ plan, proposal, current, revision, candidateRevision: draft.revision }, json);
}

type RequestedChange = Readonly<{
  change: RuleChange;
  summary?: { id: string; change: string; defaultsSource: DefaultsSource };
}>;

async function requestedChange(
  command: EditCommand,
  document: RuleDocument,
): Promise<RequestedChange> {
  if (command.kind === "remove") return { change: { action: "remove", id: command.id } };
  if (command.link) {
    const proposal = await linkProposal(command.link);
    const plan = linkChange(document, command.link.id, proposal, command.kind);
    const { id, defaultsSource } = command.link;
    return { change: plan.edit, summary: { id, change: plan.change, defaultsSource } };
  }
  let rule: unknown;
  try {
    rule = JSON.parse(await stdin());
  } catch {
    throw new RuleDocumentError("invalid-json");
  }
  return { change: { action: command.kind, rule } };
}

function reviewed(change: RuleChange): Edit {
  return change.action === "remove" ? change : { ...change, reviewedScope: true };
}

async function runLinkedEdit(command: EditCommand, link: NeighbourLink, json: boolean) {
  await assertNoPendingWrite(command.fixturesPath);
  const { request } = await linkedRequest(link);
  const paths = { rulesPath: command.sourcePath, fixturesPath: command.fixturesPath };
  const summary = { id: link.id, defaultsSource: link.defaultsSource };
  if (command.check) {
    const candidate = await linkedCandidate(paths, request);
    if (candidate.revision !== command.expectedRevision) {
      throw new RuleDocumentError("stale-source-revision");
    }
    const { candidateRevision, plan } = candidate;
    output(
      json,
      { ...summary, change: plan.change, revision: candidate.revision, candidateRevision },
      `Check passed; nothing was written.\nCandidate revision (rules and fixtures): ${candidateRevision}`,
    );
    return;
  }
  const expected = command.expectedResult;
  if (expected === undefined) throw new RuleDocumentError("result-required");
  const written = await writeLinkedCandidate(paths, request, command.expectedRevision, expected);
  const revision = sourceRevision(written.texts.rulesAfter);
  output(
    json,
    {
      ...summary,
      change: written.plan.change,
      revision,
      fixtureRevision: sourceRevision(written.texts.fixturesAfter),
      candidateRevision: written.candidateRevision,
    },
    `Rule file and fixture additions updated; nothing was committed.\nRevision: ${revision}`,
  );
}

async function runEdit(
  command: EditCommand,
  currentText: string,
  document: RuleDocument,
  json: boolean,
): Promise<void> {
  if (sourceRevision(currentText) !== command.expectedRevision) {
    throw new RuleDocumentError("stale-source-revision");
  }
  if (command.kind !== "remove" && command.link?.neighbour !== undefined) {
    const { neighbour } = command.link;
    return runLinkedEdit(command, { ...command.link, neighbour }, json);
  }
  const inventory = await loadInventory(command.fixturesPath);
  const { change, summary } = await requestedChange(command, document);
  if (command.check) {
    const { revision: candidateRevision } = checkRuleEdit(
      currentText,
      command.expectedRevision,
      change,
      inventory,
    );
    output(
      json,
      { ...summary, revision: command.expectedRevision, candidateRevision },
      `Check passed; nothing was written.\nRevision: ${command.expectedRevision}\nCandidate revision: ${candidateRevision}`,
    );
    return;
  }
  const revision = await editSource(
    command.sourcePath,
    reviewed(change),
    inventory,
    command.expectedRevision,
    command.expectedResult,
  );
  const state = revision === command.expectedRevision ? "unchanged" : "updated";
  output(json, { ...summary, revision }, `Rule file ${state}. Revision: ${revision}`);
}

async function runCommand(command: ParsedCommand, json: boolean): Promise<void> {
  if (command.kind === "help") {
    console.log(help);
    return;
  }
  if (command.kind === "propose") return runPropose(command, json);
  if (command.kind === "recover") {
    const state = await recoverPair(command.sourcePath, command.fixturesPath);
    output(json, { state }, `Paired rule write: ${state}`);
    return;
  }
  const currentText = await readFile(command.sourcePath, "utf8");
  const document = parseRuleText(currentText);
  if (command.kind === "list") {
    showList(document, currentText, json);
    return;
  }
  if (command.kind === "inspect") {
    showRule(document, command.id, json);
    return;
  }
  await runEdit(command, currentText, document, json);
}

async function main(args: string[]): Promise<void> {
  const json = args.includes("--json");
  try {
    await runCommand(parseRuleManageArgs(args), json);
  } catch (error) {
    fail(error, json);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
