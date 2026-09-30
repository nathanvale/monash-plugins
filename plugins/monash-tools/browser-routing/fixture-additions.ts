// Fixture evidence added from captured links. It lives in tests/browser-routing/
// fixtures.added.v1.json beside the hand-authored inventory, which it never edits. Only the rules
// CLI writes it, together with the rule it proves, and only from two captured links: the work link
// the rule was generated from, and a personal neighbour Nathan chose himself.
import { createHash } from "node:crypto";
import * as z from "zod";
import { RuleDocumentError } from "./rule-document.ts";
import type { FixtureInventory } from "./rule-management.ts";

const text = z.string();
const positive = z.strictObject({ expectedRuleId: text, url: text });
const negative = z.strictObject({
  expectedRuleId: text,
  fixtureId: text,
  positiveRuleId: text,
  url: text,
});
const workNegative = z.strictObject({ expectedRuleId: text, positiveRuleId: text, url: text });

const additionsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  positives: z.array(positive),
  negatives: z.array(negative),
  workNegatives: z.array(workNegative),
});

export type FixtureAdditions = z.infer<typeof additionsSchema>;

export function parseFixtureAdditions(source: string): FixtureAdditions {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new RuleDocumentError("invalid-fixture-additions", "$");
  }
  const parsed = additionsSchema.safeParse(value);
  if (!parsed.success) throw new RuleDocumentError("invalid-fixture-additions", "$");
  return parsed.data;
}

export function renderFixtureAdditions(additions: FixtureAdditions): string {
  return `${JSON.stringify(additions, null, 2)}\n`;
}

// Hand-authored entries first, so an index in a refusal path keeps its meaning for them.
export function combinedInventory(
  handAuthored: FixtureInventory,
  additions: FixtureAdditions,
): FixtureInventory {
  return {
    positives: [...handAuthored.positives, ...additions.positives],
    negatives: [...handAuthored.negatives, ...additions.negatives],
    workNegatives: [...handAuthored.workNegatives, ...additions.workNegatives],
  };
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// One revision for a rule file and fixture file written together: the would-be rule file, and the
// fixture file both before and after. Any byte change to the fixture file since approval changes
// it, so an approved candidate cannot silently cover different fixture evidence. The rule file's
// starting bytes are bound separately by --if-revision.
export function pairedRevision(
  rulesAfter: string,
  fixturesBefore: string,
  fixturesAfter: string,
): string {
  const parts = [digest(rulesAfter), digest(fixturesBefore), digest(fixturesAfter)];
  return digest(`rules\0${parts[0]}\0fixtures\0${parts[1]}\0${parts[2]}\n`);
}
