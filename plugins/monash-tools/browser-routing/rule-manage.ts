import { randomUUID } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fixtureInventory } from "../tests/browser-routing/fixtures.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { applyRuleEdit, type Edit, proposeRule, sourceRevision } from "./rule-management.ts";

const defaultSourcePath = fileURLToPath(new URL("./rules.v1.json", import.meta.url));
const inventory = fixtureInventory;

const help = `Usage:
  bun run rules -- list [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- inspect RULE_ID [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- propose --url - [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- add|update --request - --if-revision SHA256 --reviewed-scope [--json] [--rules-file ABSOLUTE_PATH]
  bun run rules -- remove RULE_ID --if-revision SHA256 [--json] [--rules-file ABSOLUTE_PATH]

The private rule file is browser-routing/rules.v1.json. Read a revision with list.
Supply a URL or one rule JSON through stdin. --reviewed-scope asserts that Nathan
reviewed the exact scope; the independent fixture inventory must also admit every route.
Rule edits do not build, install, or dispatch Finicky.
`;

type ParsedCommand =
  | Readonly<{ kind: "help" }>
  | Readonly<{ kind: "list" | "propose"; json: boolean; sourcePath: string }>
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

export function parseRuleManageArgs(args: readonly string[]): ParsedCommand {
  if (args.length === 0 || (args.length === 1 && ["--help", "-h"].includes(args[0] ?? ""))) {
    return { kind: "help" };
  }
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: {
        json: { type: "boolean" },
        "rules-file": { type: "string" },
        url: { type: "string" },
        request: { type: "string" },
        "if-revision": { type: "string" },
        "reviewed-scope": { type: "boolean" },
      },
    });
  } catch {
    throw new RuleDocumentError("invalid-usage");
  }
  const names =
    parsed.tokens?.filter((token) => token.kind === "option").map((token) => token.name) ?? [];
  if (new Set(names).size !== names.length) throw new RuleDocumentError("invalid-usage");
  const sourcePath = parsed.values["rules-file"] ?? defaultSourcePath;
  if (
    typeof sourcePath !== "string" ||
    !isAbsolute(sourcePath) ||
    basename(sourcePath) !== "rules.v1.json"
  ) {
    throw new RuleDocumentError("invalid-rules-file");
  }
  const json = parsed.values.json === true;
  const [command, id] = parsed.positionals;
  const allowed = (options: readonly string[]) => names.every((name) => options.includes(name));
  if (command === "list" && parsed.positionals.length === 1 && allowed(["json", "rules-file"])) {
    return { kind: "list", json, sourcePath };
  }
  if (
    command === "inspect" &&
    parsed.positionals.length === 2 &&
    id &&
    allowed(["json", "rules-file"])
  ) {
    return { kind: "inspect", json, sourcePath, id };
  }
  if (
    command === "propose" &&
    parsed.positionals.length === 1 &&
    parsed.values.url === "-" &&
    allowed(["json", "rules-file", "url"])
  ) {
    return { kind: "propose", json, sourcePath };
  }
  if (command !== "add" && command !== "update" && command !== "remove") {
    throw new RuleDocumentError("invalid-usage");
  }
  const expectedRevision = parsed.values["if-revision"];
  if (typeof expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(expectedRevision)) {
    throw new RuleDocumentError("revision-required");
  }
  if ((command === "add" || command === "update") && parsed.values["reviewed-scope"] !== true) {
    throw new RuleDocumentError("scope-review-required");
  }
  if (
    (command === "add" || command === "update") &&
    parsed.positionals.length === 1 &&
    parsed.values.request === "-" &&
    parsed.values["reviewed-scope"] === true &&
    allowed(["json", "rules-file", "request", "if-revision", "reviewed-scope"])
  ) {
    return { kind: command, json, sourcePath, expectedRevision };
  }
  if (
    command === "remove" &&
    parsed.positionals.length === 2 &&
    id &&
    allowed(["json", "rules-file", "if-revision"])
  ) {
    return { kind: "remove", json, sourcePath, expectedRevision, id };
  }
  throw new RuleDocumentError("invalid-usage");
}

function output(json: boolean, data: unknown, human: string): void {
  console.log(json ? JSON.stringify({ schemaVersion: 1, status: "ok", data }) : human);
}

function fail(error: unknown, json: boolean): never {
  const filesystemError =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^E[A-Z]+$/.test(error.code);
  const code =
    error instanceof RuleDocumentError
      ? error.code
      : filesystemError
        ? "filesystem-error"
        : "internal-error";
  const path = error instanceof RuleDocumentError ? error.path : undefined;
  const repairQuestion =
    code === "need-tenant-or-path-evidence"
      ? "Which tenant or path segment identifies this work surface?"
      : code === "port-scope-unsupported"
        ? "Can this route be identified without a port-specific condition?"
        : code === "scope-review-required"
          ? "Has Nathan reviewed the exact scope and an independent negative neighbour?"
          : code === "source-locked"
            ? "Inspect the lock owner PID and orphaned temp files; remove them only after that process stops."
            : code === "stale-source-revision"
              ? "Refresh the rule list and review the current source before retrying."
              : code.endsWith("fixture-inventory") || code.endsWith("fixture-regression")
                ? "Which independently authored fixture should change for this scope?"
                : undefined;
  console.error(
    json
      ? JSON.stringify({ schemaVersion: 1, status: "error", code, path, repairQuestion })
      : `rule management failed: ${code}${path ? ` at ${path}` : ""}${repairQuestion ? `\n${repairQuestion}` : ""}`,
  );
  process.exit(code === "filesystem-error" || code === "internal-error" ? 5 : 2);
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

async function main(args: string[]): Promise<void> {
  const json = args.includes("--json");
  try {
    const command = parseRuleManageArgs(args);
    if (command.kind === "help") {
      console.log(help);
      return;
    }
    if (command.kind === "propose") {
      const proposal = proposeRule(await stdin());
      output(
        json,
        {
          kind: proposal.kind,
          scope: "exact-host-and-path",
          boundary: "adjacent-path",
          approval: "required",
          queryIgnored: proposal.queryIgnored,
        },
        `Suggested ${proposal.kind}: ${proposal.match.host}${proposal.match.pathPrefix}\nBoundary example: ${proposal.boundaryExample}${proposal.queryIgnored ? "\nQuery parameters are outside the match." : ""}\nReview exact scope and author an independent negative neighbour before adding.`,
      );
      return;
    }
    const currentText = await readFile(command.sourcePath, "utf8");
    const document = parseRuleText(currentText);
    if (command.kind === "list") {
      const rows = document.rules.map((rule) => ({
        id: rule.id,
        kind: rule.kind,
        destinationRole: rule.destinationRole,
      }));
      output(
        json,
        { revision: sourceRevision(currentText), rules: rows },
        `Revision: ${sourceRevision(currentText)}\n${rows.map((row) => `${row.id}  ${row.kind}  ${row.destinationRole}`).join("\n")}`,
      );
      return;
    }
    if (command.kind === "inspect") {
      const rule = document.rules.find((item) => item.id === command.id);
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
      return;
    }
    if (command.kind === "add" || command.kind === "update" || command.kind === "remove") {
      let edit: Edit;
      if (command.kind === "remove") {
        edit = { action: "remove", id: command.id };
      } else {
        let rule: unknown;
        try {
          rule = JSON.parse(await stdin());
        } catch {
          throw new RuleDocumentError("invalid-json");
        }
        edit = { action: command.kind, reviewedScope: true, rule };
      }
      const revision = await editSource(command.sourcePath, edit, command.expectedRevision);
      output(json, { revision }, `Rule file updated. Revision: ${revision}`);
      return;
    }
    throw new RuleDocumentError("invalid-usage");
  } catch (error) {
    fail(error, json);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
