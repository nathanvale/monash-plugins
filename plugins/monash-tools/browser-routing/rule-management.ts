import { createHash } from "node:crypto";
import {
  createRouteDecider,
  type FallbackRule,
  precedenceRank,
  type RouteRule,
} from "./matcher.ts";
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

type PositiveRule = Exclude<RouteRule, FallbackRule>;

// The parsed rules locate edits; the raw rules keep hand-authored JSON as written.
type EditableRules = { rawRules: unknown[]; rules: RouteRule[] };

function parseCandidate(rule: unknown): PositiveRule {
  const candidate = parseRuleDocument({
    schemaVersion: 1,
    rules: [rule, { destinationRole: "personal-profile", id: "FALLBACK-01", kind: "fallback" }],
  }).rules[0];
  if (!candidate || candidate.kind === "fallback")
    throw new RuleDocumentError("invalid-rule-structure");
  return candidate;
}

function removeRule(editable: EditableRules, id: string): void {
  const index = editable.rules.findIndex((item) => item.id === id);
  if (index < 0) throw new RuleDocumentError("rule-not-found");
  editable.rules.splice(index, 1);
  editable.rawRules.splice(index, 1);
}

function addRule(editable: EditableRules, candidate: PositiveRule, rawRule: unknown): void {
  if (editable.rules.some((item) => item.id === candidate.id)) {
    throw new RuleDocumentError("duplicate-id");
  }
  const later = editable.rules.findIndex(
    (rule) => rule.kind === "fallback" || precedenceRank(rule) > precedenceRank(candidate),
  );
  editable.rules.splice(later, 0, candidate);
  editable.rawRules.splice(later, 0, rawRule);
}

function updateRule(editable: EditableRules, candidate: PositiveRule, rawRule: unknown): void {
  const index = editable.rules.findIndex((item) => item.id === candidate.id);
  if (index < 0) throw new RuleDocumentError("rule-not-found");
  editable.rules[index] = candidate;
  editable.rawRules[index] = rawRule;
}

function editRules(editable: EditableRules, edit: Edit): void {
  if (edit.action === "remove") {
    removeRule(editable, edit.id);
    return;
  }
  if (!edit.reviewedScope) throw new RuleDocumentError("scope-review-required");
  const candidate = parseCandidate(edit.rule);
  if (edit.action === "add") {
    addRule(editable, candidate, edit.rule);
  } else {
    updateRule(editable, candidate, edit.rule);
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
  const editable: EditableRules = { rawRules: [...raw.rules], rules: [...current.rules] };
  editRules(editable, edit);
  const parsed = parseRuleDocument({ schemaVersion: 1, rules: editable.rawRules });
  validateFixtureInventory(parsed.rules, inventory);
  const text = `${JSON.stringify({ ...raw, rules: editable.rawRules }, null, 2)}\n`;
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
