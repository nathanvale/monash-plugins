import { open, readFile, rename, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  negativeSharedFixtures,
  positiveRoutingFixtures,
  suffixBoundaryFixture,
} from "../tests/browser-routing/fixtures.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { applyRuleEdit, type Edit, proposeRule, sourceRevision } from "./rule-management.ts";

const sourcePath = fileURLToPath(new URL("./rules.v1.json", import.meta.url));
const inventory = {
  positives: positiveRoutingFixtures,
  negatives: negativeSharedFixtures,
  workNegatives: [suffixBoundaryFixture],
};

const help = `Usage:
  bun run rules -- list [--json]
  bun run rules -- inspect RULE_ID [--json]
  bun run rules -- propose --url - [--json]
  bun run rules -- add|update --request - --if-revision SHA256 --reviewed-scope [--json]
  bun run rules -- remove RULE_ID --if-revision SHA256 [--json]

The private rule file is browser-routing/rules.v1.json. Read a revision with list.
Supply a URL or one rule JSON through stdin. --reviewed-scope asserts that Nathan
reviewed the exact scope; the independent fixture inventory must also admit every route.
Rule edits do not build, install, or dispatch Finicky.
`;

function output(json: boolean, data: unknown, human: string): void {
  console.log(json ? JSON.stringify({ schemaVersion: 1, status: "ok", data }) : human);
}

function fail(error: unknown, json: boolean): never {
  const code = error instanceof RuleDocumentError ? error.code : "io-failure";
  const repairQuestion =
    code === "need-tenant-or-path-evidence"
      ? "Which tenant or path segment identifies this work surface?"
      : code === "port-scope-unsupported"
        ? "Can this route be identified without a port-specific condition?"
        : code === "scope-review-required"
          ? "Has Nathan reviewed the exact scope and an independent negative neighbour?"
          : code.endsWith("fixture-inventory") || code.endsWith("fixture-regression")
            ? "Which independently authored fixture should change for this scope?"
            : undefined;
  console.error(
    json
      ? JSON.stringify({ schemaVersion: 1, status: "error", code, repairQuestion })
      : `rule management failed: ${code}${repairQuestion ? `\n${repairQuestion}` : ""}`,
  );
  process.exit(code === "io-failure" ? 5 : 2);
}

async function stdin(): Promise<string> {
  const text = await Bun.stdin.text();
  if (new TextEncoder().encode(text).byteLength > 65_536)
    throw new RuleDocumentError("request-too-large");
  return text;
}

async function editSource(edit: Edit, expectedRevision: string): Promise<string> {
  const lockPath = `${sourcePath}.lock`;
  let lock: Awaited<ReturnType<typeof open>>;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch {
    throw new RuleDocumentError("source-locked");
  }
  let temporaryPath: string | undefined;
  try {
    const currentText = await readFile(sourcePath, "utf8");
    const result = applyRuleEdit(currentText, expectedRevision, edit, inventory);
    temporaryPath = `${sourcePath}.${process.pid}.tmp`;
    const temporary = await open(temporaryPath, "wx", 0o600);
    try {
      await temporary.writeFile(result.text);
      await temporary.sync();
    } finally {
      await temporary.close();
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
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    console.log(help);
    return;
  }
  const json = args.includes("--json");
  const command = args[0];
  const revisionIndex = args.indexOf("--if-revision");
  const expectedRevision = revisionIndex >= 0 ? args[revisionIndex + 1] : undefined;
  try {
    if (command === "propose") {
      if (!args.includes("--url") || !args.includes("-"))
        throw new RuleDocumentError("invalid-usage");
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
    const currentText = await readFile(sourcePath, "utf8");
    const document = parseRuleText(currentText);
    if (command === "list") {
      if (args.some((arg) => arg !== "list" && arg !== "--json"))
        throw new RuleDocumentError("invalid-usage");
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
    if (command === "inspect") {
      const id = args[1];
      if (!id || args.some((arg, index) => index > 1 && arg !== "--json"))
        throw new RuleDocumentError("invalid-usage");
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
      return;
    }
    if (command === "add" || command === "update" || command === "remove") {
      if (!expectedRevision || !/^[a-f0-9]{64}$/.test(expectedRevision))
        throw new RuleDocumentError("revision-required");
      let edit: Edit;
      if (command === "remove") {
        if (!args[1]) throw new RuleDocumentError("invalid-usage");
        edit = { action: "remove", id: args[1] };
      } else {
        if (
          !args.includes("--request") ||
          !args.includes("-") ||
          !args.includes("--reviewed-scope")
        ) {
          throw new RuleDocumentError("scope-review-required");
        }
        let rule: unknown;
        try {
          rule = JSON.parse(await stdin());
        } catch {
          throw new RuleDocumentError("invalid-json");
        }
        edit = { action: command, reviewedScope: true, rule };
      }
      const revision = await editSource(edit, expectedRevision);
      output(json, { revision }, `Rule file updated. Revision: ${revision}`);
      return;
    }
    throw new RuleDocumentError("invalid-usage");
  } catch (error) {
    fail(error, json);
  }
}

if (import.meta.main) await main(process.argv.slice(2));
