import { readFile } from "node:fs/promises";
import { fixtureInventory } from "../tests/browser-routing/fixtures.ts";
import { parseRuleText, RuleDocumentError } from "./rule-document.ts";
import { validateFixtureInventory } from "./rule-management.ts";

try {
  const text = await readFile(new URL("./rules.v1.json", import.meta.url), "utf8");
  const document = parseRuleText(text);
  validateFixtureInventory(document.rules, fixtureInventory);
} catch (error) {
  const code = error instanceof RuleDocumentError ? error.code : "rule-source-unavailable";
  console.error(`Finicky build refused: ${code}`);
  process.exitCode = 1;
}
