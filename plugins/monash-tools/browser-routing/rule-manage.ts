import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fixtureInventory } from "../tests/browser-routing/fixtures.ts";
import { LinkError, linkStateDir, readLink } from "./link-handle.ts";
import type { RouteRule } from "./matcher.ts";
import { PROFILE_DESTINATIONS } from "./routing-settings.ts";
import { parseRuleText, type RuleDocument, RuleDocumentError } from "./rule-document.ts";
import {
  applyRuleEdit,
  checkRuleEdit,
  draftRuleEdit,
  type Edit,
  type FixtureBinding,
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
const inventory = fixtureInventory;

const help = `Usage:
  bun run rules -- list [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- inspect RULE_ID [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url - [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url-handle HANDLE [--id RULE_ID] [--path-depth N] [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --url-handle HANDLE --id RULE_ID [--path-depth N] --if-revision SHA256 --check [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --url-handle HANDLE --id RULE_ID [--path-depth N] --if-revision SHA256 --if-result SHA256 --reviewed-scope [--json] [--link-state-dir ABSOLUTE_DIR] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --request - --if-revision SHA256 --check [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --request - --if-revision SHA256 [--if-result SHA256] --reviewed-scope [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- remove RULE_ID --if-revision SHA256 [--check|--if-result SHA256] [--json] [--rules-file ABSOLUTE_PATH]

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
`;

// defaultsSource labels the root of the default link state, whether or not a flag overrides it.
type LinkSource = Readonly<{
  handle: string;
  stateDir: string;
  defaultsSource: DefaultsSource;
  id?: string;
  pathDepth?: number;
}>;

type LinkEditSource = LinkSource & Readonly<{ id: string }>;

// expectedResult is the candidateRevision Nathan approved; --check takes none.
type EditBase = Readonly<{
  json: boolean;
  sourcePath: string;
  expectedRevision: string;
  check: boolean;
  expectedResult?: string;
}>;

type ParsedCommand =
  | Readonly<{ kind: "help" }>
  | Readonly<{ kind: "list"; json: boolean; sourcePath: string }>
  | Readonly<{ kind: "propose"; json: boolean; sourcePath: string; link?: LinkSource }>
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
} as const;

type OptionName = keyof typeof optionTypes;

type Invocation = Readonly<{
  values: ReturnType<typeof parseOptions>["values"];
  positionals: readonly string[];
  names: readonly string[];
  json: boolean;
  sourcePath: string;
}>;

const readOptions: readonly OptionName[] = ["json", "rules-file"];
const linkOptions: readonly OptionName[] = [
  ...readOptions,
  "url-handle",
  "link-state-dir",
  "id",
  "path-depth",
];
const requestEditOptions: readonly OptionName[] = [
  ...readOptions,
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
const removeOptions: readonly OptionName[] = [...readOptions, "if-revision", "if-result", "check"];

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
  const { json, positionals, sourcePath } = invocation;
  const [command, id] = positionals;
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
  };
}

function proposeCommand(invocation: Invocation): ParsedCommand | undefined {
  const { json, sourcePath, values } = invocation;
  if (values.url === "-" && accepts(invocation, 1, [...readOptions, "url"])) {
    return { kind: "propose", json, sourcePath };
  }
  const link = linkSource(values);
  if (link && accepts(invocation, 1, linkOptions)) {
    return { kind: "propose", json, sourcePath, link };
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
  if (!base.check && base.expectedResult === undefined) {
    throw new RuleDocumentError("result-required");
  }
  return { kind, ...base, link: { ...link, id } };
}

function expectedResultOption(value: string | undefined): Pick<EditBase, "expectedResult"> {
  return value === undefined ? {} : { expectedResult: sha256Option(value, "result-required") };
}

function editCommand(invocation: Invocation): ParsedCommand {
  const { json, positionals, sourcePath, values } = invocation;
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
  expectedRevision: string,
  expectedResult?: string,
): Promise<string> {
  const lockPath = `${sourcePath}.lock`;
  let lock: Awaited<ReturnType<typeof open>>;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST") {
      throw new RuleDocumentError("source-locked");
    }
    throw error;
  }
  let temporaryPath: string | undefined;
  try {
    await lock.writeFile(`${JSON.stringify({ pid: process.pid, revision: expectedRevision })}\n`);
    await lock.sync();
    const currentText = await readFile(sourcePath, "utf8");
    const result = applyRuleEdit(currentText, expectedRevision, edit, inventory);
    if (expectedResult !== undefined && result.revision !== expectedResult) {
      throw new RuleDocumentError("candidate-changed");
    }
    if (result.revision === expectedRevision) return result.revision;
    temporaryPath = `${sourcePath}.${process.pid}.${randomUUID()}.tmp`;
    const temporary = await open(temporaryPath, "wx", 0o600);
    try {
      await temporary.writeFile(result.text);
      await temporary.sync();
    } finally {
      await temporary.close();
    }
    if (sourceRevision(await readFile(sourcePath, "utf8")) !== expectedRevision) {
      throw new RuleDocumentError("stale-source-revision");
    }
    await rename(temporaryPath, sourcePath);
    temporaryPath = undefined;
    return result.revision;
  } finally {
    if (temporaryPath) await unlink(temporaryPath).catch(() => {});
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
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
  const { record } = await readLink(link.stateDir, link.handle);
  if (record.expected !== "work-profile") {
    throw new RuleDocumentError("expectation-mismatch");
  }
  const proposal = proposeRule(record.url, link.pathDepth);
  const queryIgnored = proposal.queryIgnored || record.queryOrFragmentDropped;
  return { ...proposal, queryIgnored, defaultsSource: link.defaultsSource };
}

async function runPropose(command: ProposeCommand, json: boolean): Promise<void> {
  const { link } = command;
  if (!link) return showProposal(proposeRule(await stdin()), json);
  const proposal = await linkProposal(link);
  const currentText = await readFile(command.sourcePath, "utf8");
  const document = parseRuleText(currentText);
  const revision = sourceRevision(currentText);
  if (link.id === undefined) {
    return showLinkProposal(proposal, revision, suggestedRuleId(document), json);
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

async function runEdit(
  command: EditCommand,
  currentText: string,
  document: RuleDocument,
  json: boolean,
): Promise<void> {
  if (sourceRevision(currentText) !== command.expectedRevision) {
    throw new RuleDocumentError("stale-source-revision");
  }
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
