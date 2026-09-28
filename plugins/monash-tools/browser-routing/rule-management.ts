import { createHash } from "node:crypto";
import { createRouteDecider, type FallbackRule, type RouteRule } from "./matcher.ts";
import { parseRuleDocument, parseRuleText, RuleDocumentError } from "./rule-document.ts";

export type FixtureInventory = Readonly<{
  positives: readonly { expectedRuleId: string; url: string }[];
  negatives: readonly {
    expectedRuleId: string;
    fixtureId: string;
    positiveRuleId: string;
    url: string;
  }[];
  workNegatives: readonly {
    expectedRuleId: string;
    positiveRuleId: string;
    url: string;
  }[];
}>;

export type Edit = Readonly<
  | { action: "add" | "update"; reviewedScope: boolean; rule: unknown }
  | { action: "remove"; id: string }
>;

export function sourceRevision(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function ruleRank(rule: Exclude<RouteRule, FallbackRule>): number {
  if (rule.kind === "opener") return 0;
  return rule.id.startsWith("SHARED-PATH-") ? 2 : 1;
}

export function validateFixtureInventory(
  rules: readonly RouteRule[],
  inventory: FixtureInventory,
): void {
  const positiveIds = new Set(inventory.positives.map((item) => item.expectedRuleId));
  const executableIds = new Set<string>(
    rules.filter((item) => item.kind !== "fallback").map((item) => item.id),
  );
  if (
    positiveIds.size !== inventory.positives.length ||
    positiveIds.size !== executableIds.size ||
    [...positiveIds].some((id) => !executableIds.has(id))
  ) {
    throw new RuleDocumentError("positive-fixture-inventory");
  }

  const sharedPairs = rules.filter(
    (item): item is Exclude<RouteRule, FallbackRule> =>
      item.kind !== "fallback" && item.id.startsWith("SHARED-PATH-"),
  );
  if (
    sharedPairs.length !== inventory.negatives.length ||
    sharedPairs.some(
      (rule) =>
        inventory.negatives.filter(
          (fixture) =>
            fixture.positiveRuleId === rule.id && fixture.fixtureId === rule.negativeFixtureId,
        ).length !== 1,
    )
  ) {
    throw new RuleDocumentError("negative-fixture-inventory");
  }

  const workIds = rules.filter(
    (item) => item.kind !== "fallback" && !item.id.startsWith("SHARED-PATH-"),
  );
  if (
    workIds.length !== inventory.workNegatives.length ||
    workIds.some(
      (rule) =>
        inventory.workNegatives.filter((fixture) => fixture.positiveRuleId === rule.id).length !==
        1,
    )
  ) {
    throw new RuleDocumentError("negative-fixture-inventory");
  }

  const decide = createRouteDecider(rules);
  for (const fixture of inventory.positives) {
    const result = decide({ url: fixture.url });
    if (
      result.kind !== "route" ||
      result.matchedRuleId !== fixture.expectedRuleId ||
      result.destinationRole !== "work-profile"
    ) {
      throw new RuleDocumentError("positive-fixture-regression");
    }
  }
  for (const fixture of [...inventory.negatives, ...inventory.workNegatives]) {
    const result = decide({ url: fixture.url });
    if (
      result.kind !== "route" ||
      result.matchedRuleId !== fixture.expectedRuleId ||
      result.destinationRole !== "personal-profile"
    ) {
      throw new RuleDocumentError("negative-fixture-regression");
    }
  }
}

export function applyRuleEdit(
  currentText: string,
  expectedRevision: string,
  edit: Edit,
  inventory: FixtureInventory,
): Readonly<{ revision: string; text: string }> {
  if (sourceRevision(currentText) !== expectedRevision) {
    throw new RuleDocumentError("stale-source-revision");
  }
  const current = parseRuleText(currentText);
  const raw = JSON.parse(currentText) as { $schema?: string; schemaVersion: 1; rules: unknown[] };
  const rules = [...current.rules];
  const rawRules = [...raw.rules];
  if (edit.action === "remove") {
    const index = rules.findIndex((item) => item.id === edit.id);
    if (index < 0) throw new RuleDocumentError("rule-not-found");
    rules.splice(index, 1);
    rawRules.splice(index, 1);
  } else {
    if (!edit.reviewedScope) throw new RuleDocumentError("scope-review-required");
    const candidate = parseRuleDocument({
      schemaVersion: 1,
      rules: [
        edit.rule,
        { destinationRole: "personal-profile", id: "FALLBACK-01", kind: "fallback" },
      ],
    }).rules[0];
    if (!candidate || candidate.kind === "fallback")
      throw new RuleDocumentError("invalid-rule-structure");
    const index = rules.findIndex((item) => item.id === candidate.id);
    if (edit.action === "add") {
      if (index >= 0) throw new RuleDocumentError("duplicate-id");
      const later = rules.findIndex(
        (rule) => rule.kind === "fallback" || ruleRank(rule) > ruleRank(candidate),
      );
      rules.splice(later, 0, candidate);
      rawRules.splice(later, 0, edit.rule);
    } else {
      if (index < 0) throw new RuleDocumentError("rule-not-found");
      rules[index] = candidate;
      rawRules[index] = edit.rule;
    }
  }
  const parsed = parseRuleDocument({ schemaVersion: 1, rules: rawRules });
  validateFixtureInventory(parsed.rules, inventory);
  const text = `${JSON.stringify({ ...raw, rules: rawRules }, null, 2)}\n`;
  return { revision: sourceRevision(text), text };
}

export function proposeRule(urlText: string): Readonly<{
  boundaryExample: string;
  kind: "url-prefix";
  match: { host: string; pathPrefix: string };
  queryIgnored: boolean;
}> {
  let url: URL;
  try {
    url = new URL(urlText.trim());
  } catch {
    throw new RuleDocumentError("invalid-url");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw new RuleDocumentError("invalid-url");
  }
  if (url.port) throw new RuleDocumentError("port-scope-unsupported");
  const pathPrefix = url.pathname.replace(/\/$/, "");
  if (!pathPrefix || pathPrefix === "/") {
    throw new RuleDocumentError("need-tenant-or-path-evidence");
  }
  return {
    boundaryExample: `${url.origin}${pathPrefix}-personal-neighbour`,
    kind: "url-prefix",
    match: { host: url.hostname, pathPrefix },
    queryIgnored: url.search.length > 0,
  };
}
