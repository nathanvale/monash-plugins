import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fixtureInventory } from "../tests/browser-routing/fixtures.ts";
import { LinkError, linkStateDir, readLink } from "./link-handle.ts";
import { parseRuleText, type RuleDocument, RuleDocumentError } from "./rule-document.ts";
import { applyRuleEdit, type Edit, proposeRule, sourceRevision } from "./rule-management.ts";

const defaultSourcePath = fileURLToPath(new URL("./rules.v1.json", import.meta.url));
const inventory = fixtureInventory;

const help = `Usage:
  bun run rules -- list [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- inspect RULE_ID [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url - [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url-handle HANDLE [--json] [--link-state-dir ABSOLUTE_DIR]
  bun run rules -- add|update --request - --if-revision SHA256 --reviewed-scope [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- remove RULE_ID --if-revision SHA256 [--json] [--rules-file ABSOLUTE_PATH]

The private rule file is browser-routing/rules.v1.json. Read a revision with list.
Supply a URL or one rule JSON through stdin, or a HANDLE from bun run link -- capture.
--reviewed-scope asserts that Nathan reviewed the exact scope; the independent fixture
inventory must also admit every route.
Human-mode propose and inspect print exact private scope: agents always add --json, and
Nathan runs the human form in his own terminal. --url-handle also deletes expired links.
Rule edits do not build, install, or dispatch Finicky.
`;

type ParsedCommand =
  | Readonly<{ kind: "help" }>
  | Readonly<{ kind: "list"; json: boolean; sourcePath: string }>
  | Readonly<{ kind: "propose"; json: boolean; sourcePath: string; link?: LinkSource }>
  | Readonly<{ kind: "inspect"; json: boolean; sourcePath: string; id: string }>
  | Readonly<{
      kind: "add" | "update";
      json: boolean;
      sourcePath: string;
      expectedRevision: string;
    }>
  | Readonly<{
      kind: "remove";
      json: boolean;
      sourcePath: string;
      expectedRevision: string;
      id: string;
    }>;

type LinkSource = Readonly<{ handle: string; stateDir: string }>;

type EditCommand = Extract<ParsedCommand, { kind: "add" | "update" | "remove" }>;

const optionTypes = {
  json: { type: "boolean" },
  "rules-file": { type: "string" },
  url: { type: "string" },
  "url-handle": { type: "string" },
  "link-state-dir": { type: "string" },
  request: { type: "string" },
  "if-revision": { type: "string" },
  "reviewed-scope": { type: "boolean" },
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
const editOptions: readonly OptionName[] = [
  ...readOptions,
  "request",
  "if-revision",
  "reviewed-scope",
];
const removeOptions: readonly OptionName[] = [...readOptions, "if-revision"];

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

function proposeCommand(invocation: Invocation): ParsedCommand | undefined {
  const { json, sourcePath, values } = invocation;
  if (values.url === "-" && accepts(invocation, 1, [...readOptions, "url"])) {
    return { kind: "propose", json, sourcePath };
  }
  const handle = values["url-handle"];
  if (handle && accepts(invocation, 1, [...readOptions, "url-handle", "link-state-dir"])) {
    const stateDir = linkStateDir(values["link-state-dir"]);
    return { kind: "propose", json, sourcePath, link: { handle, stateDir } };
  }
  return undefined;
}

function editCommand(invocation: Invocation): ParsedCommand {
  const { json, positionals, sourcePath, values } = invocation;
  const [command, id] = positionals;
  if (command !== "add" && command !== "update" && command !== "remove") {
    throw new RuleDocumentError("invalid-usage");
  }
  const expectedRevision = values["if-revision"];
  if (typeof expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(expectedRevision)) {
    throw new RuleDocumentError("revision-required");
  }
  if (command === "remove") {
    if (id && accepts(invocation, 2, removeOptions)) {
      return { kind: "remove", json, sourcePath, expectedRevision, id };
    }
    throw new RuleDocumentError("invalid-usage");
  }
  if (values["reviewed-scope"] !== true) throw new RuleDocumentError("scope-review-required");
  if (values.request === "-" && accepts(invocation, 1, editOptions)) {
    return { kind: command, json, sourcePath, expectedRevision };
  }
  throw new RuleDocumentError("invalid-usage");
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

async function editSource(
  sourcePath: string,
  edit: Edit,
  expectedRevision: string,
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

function showProposal(urlText: string, json: boolean, queryDropped = false): void {
  const proposal = proposeRule(urlText);
  const queryIgnored = proposal.queryIgnored || queryDropped;
  const queryNote = queryIgnored ? "\nQuery parameters are outside the match." : "";
  output(
    json,
    {
      kind: proposal.kind,
      scope: "exact-host-and-path",
      boundary: "adjacent-path",
      approval: "required",
      queryIgnored,
    },
    `Suggested ${proposal.kind}: ${proposal.match.host}${proposal.match.pathPrefix}\nBoundary example: ${proposal.boundaryExample}${queryNote}\nReview exact scope and author an independent negative neighbour before adding.`,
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

async function requestedEdit(command: EditCommand): Promise<Edit> {
  if (command.kind === "remove") return { action: "remove", id: command.id };
  let rule: unknown;
  try {
    rule = JSON.parse(await stdin());
  } catch {
    throw new RuleDocumentError("invalid-json");
  }
  return { action: command.kind, reviewedScope: true, rule };
}

async function runCommand(command: ParsedCommand, json: boolean): Promise<void> {
  if (command.kind === "help") {
    console.log(help);
    return;
  }
  if (command.kind === "propose") {
    if (!command.link) return showProposal(await stdin(), json);
    const { record } = await readLink(command.link.stateDir, command.link.handle);
    return showProposal(record.url, json, record.queryOrFragmentDropped);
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
  const edit = await requestedEdit(command);
  const revision = await editSource(command.sourcePath, edit, command.expectedRevision);
  output(json, { revision }, `Rule file updated. Revision: ${revision}`);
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
