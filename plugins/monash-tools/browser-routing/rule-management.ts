import { createHash } from "node:crypto";
import {
  asRuleId,
  createRouteDecider,
  expectedNegativeId,
  type FallbackRule,
  pathContains,
  precedenceRank,
  type RouteDecider,
  type RouteRule,
  type UrlPrefixRule,
} from "./matcher.ts";
import {
  parseRuleDocument,
  parseRuleText,
  type RuleDocument,
  RuleDocumentError,
} from "./rule-document.ts";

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

// A rule change before scope review. boundaryExample is the neighbour the CLI suggested for a
// link-generated rule; a negative fixture equal to it is not independent evidence.
export type RuleChange = Readonly<
  | { action: "add" | "update"; rule: unknown; boundaryExample?: string }
  | { action: "remove"; id: string }
>;

export type Edit = Readonly<
  | { action: "add" | "update"; reviewedScope: boolean; rule: unknown; boundaryExample?: string }
  | { action: "remove"; id: string }
>;

export function sourceRevision(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const isShared = (id: string) => id.startsWith("SHARED-PATH-");

function positiveInventoryHolds(rules: readonly RouteRule[], inventory: FixtureInventory): boolean {
  const positiveIds = new Set(inventory.positives.map((item) => item.expectedRuleId));
  const executableIds = new Set<string>(
    rules.filter((item) => item.kind !== "fallback").map((item) => item.id),
  );
  return (
    positiveIds.size === inventory.positives.length &&
    positiveIds.size === executableIds.size &&
    [...positiveIds].every((id) => executableIds.has(id))
  );
}

// Each rule of the group pairs with exactly one fixture in its own negative list.
function negativeListHolds(
  rules: readonly PositiveRule[],
  fixtures: readonly { fixtureId?: string; positiveRuleId: string }[],
  shared: boolean,
): boolean {
  return (
    rules.length === fixtures.length &&
    rules.every(
      (rule) =>
        fixtures.filter(
          (fixture) =>
            fixture.positiveRuleId === rule.id &&
            (!shared || fixture.fixtureId === rule.negativeFixtureId),
        ).length === 1,
    )
  );
}

function checkRoutes(
  decide: RouteDecider,
  list: keyof FixtureInventory,
  fixtures: readonly { expectedRuleId: string; url: string }[],
  role: "work-profile" | "personal-profile",
): void {
  for (const [index, fixture] of fixtures.entries()) {
    const result = decide({ url: fixture.url });
    if (
      result.kind !== "route" ||
      result.matchedRuleId !== fixture.expectedRuleId ||
      result.destinationRole !== role
    ) {
      const code = list === "positives" ? "positive" : "negative";
      throw new RuleDocumentError(`${code}-fixture-regression`, `$.${list}[${index}]`);
    }
  }
}

// Refusal paths name the fixture list, and an index for a regression; never a fixture value.
export function validateFixtureInventory(
  rules: readonly RouteRule[],
  inventory: FixtureInventory,
): void {
  if (!positiveInventoryHolds(rules, inventory)) {
    throw new RuleDocumentError("positive-fixture-inventory", "$.positives");
  }
  const positives = rules.filter((item): item is PositiveRule => item.kind !== "fallback");
  const shared = positives.filter((rule) => isShared(rule.id));
  if (!negativeListHolds(shared, inventory.negatives, true)) {
    throw new RuleDocumentError("negative-fixture-inventory", "$.negatives");
  }
  const work = positives.filter((rule) => !isShared(rule.id));
  if (!negativeListHolds(work, inventory.workNegatives, false)) {
    throw new RuleDocumentError("negative-fixture-inventory", "$.workNegatives");
  }
  const decide = createRouteDecider(rules);
  checkRoutes(decide, "positives", inventory.positives, "work-profile");
  checkRoutes(decide, "negatives", inventory.negatives, "personal-profile");
  checkRoutes(decide, "workNegatives", inventory.workNegatives, "personal-profile");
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

// Returns the edited rule ID.
function editRules(editable: EditableRules, change: RuleChange): string {
  if (change.action === "remove") {
    removeRule(editable, change.id);
    return change.id;
  }
  const candidate = parseCandidate(change.rule);
  if (change.action === "add") {
    addRule(editable, candidate, change.rule);
  } else {
    updateRule(editable, candidate, change.rule);
  }
  return candidate.id;
}

function assertCurrent(currentText: string, expectedRevision: string): void {
  if (sourceRevision(currentText) !== expectedRevision) {
    throw new RuleDocumentError("stale-source-revision");
  }
}

type Draft = Readonly<{ editedId: string; revision: string; rules: RouteRule[]; text: string }>;

function editedDraft(currentText: string, expectedRevision: string, change: RuleChange): Draft {
  assertCurrent(currentText, expectedRevision);
  const current = parseRuleText(currentText);
  const raw = JSON.parse(currentText) as { $schema?: string; schemaVersion: 1; rules: unknown[] };
  const editable: EditableRules = { rawRules: [...raw.rules], rules: [...current.rules] };
  const editedId = editRules(editable, change);
  const parsed = parseRuleDocument({ schemaVersion: 1, rules: editable.rawRules });
  const text = `${JSON.stringify({ ...raw, rules: editable.rawRules }, null, 2)}\n`;
  return { editedId, revision: sourceRevision(text), rules: [...parsed.rules], text };
}

// Host and path only, as the matcher reads them: scheme, query and fragment cannot disguise a copy.
function routePoint(text: string): string | undefined {
  try {
    const url = new URL(text.trim());
    return `${url.hostname.replace(/\.$/, "")}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return undefined;
  }
}

function assertIndependent(inventory: FixtureInventory, id: string, boundaryExample: string): void {
  const boundary = routePoint(boundaryExample);
  for (const list of ["negatives", "workNegatives"] as const) {
    const index = inventory[list].findIndex(
      (fixture) => fixture.positiveRuleId === id && routePoint(fixture.url) === boundary,
    );
    if (index >= 0) {
      throw new RuleDocumentError("negative-fixture-not-independent", `$.${list}[${index}]`);
    }
  }
}

// The would-be file after structural and matcher validation, before fixture evidence exists.
export function draftRuleEdit(
  currentText: string,
  expectedRevision: string,
  change: RuleChange,
): Readonly<{ revision: string; text: string }> {
  const { revision, text } = editedDraft(currentText, expectedRevision, change);
  return { revision, text };
}

// Full validation without a write or scope review: the whole fixture inventory, and for a
// link-generated rule the independence of its own negative neighbour.
export function checkRuleEdit(
  currentText: string,
  expectedRevision: string,
  change: RuleChange,
  inventory: FixtureInventory,
): Readonly<{ revision: string; text: string }> {
  const draft = editedDraft(currentText, expectedRevision, change);
  validateFixtureInventory(draft.rules, inventory);
  if (change.action !== "remove" && change.boundaryExample !== undefined) {
    assertIndependent(inventory, draft.editedId, change.boundaryExample);
  }
  return { revision: draft.revision, text: draft.text };
}

export function applyRuleEdit(
  currentText: string,
  expectedRevision: string,
  edit: Edit,
  inventory: FixtureInventory,
): Readonly<{ revision: string; text: string }> {
  assertCurrent(currentText, expectedRevision);
  if (edit.action !== "remove" && !edit.reviewedScope) {
    throw new RuleDocumentError("scope-review-required");
  }
  return checkRuleEdit(currentText, expectedRevision, edit, inventory);
}

export type LinkProposal = Readonly<{
  boundaryExample: string;
  kind: "url-prefix";
  match: { host: string; pathPrefix: string };
  maxPathDepth: number;
  pathDepth: number;
  queryIgnored: boolean;
}>;

function trimmedPath(fullPath: string, pathDepth: number | undefined) {
  const segments = fullPath.slice(1).split("/");
  const depth = pathDepth ?? segments.length;
  const pathPrefix = `/${segments.slice(0, depth).join("/")}`;
  // Depth only narrows: it can never reach host-wide, and never end on an empty segment.
  if (
    !Number.isInteger(depth) ||
    depth < 1 ||
    depth > segments.length ||
    pathPrefix.endsWith("/")
  ) {
    throw new RuleDocumentError("path-depth-out-of-range");
  }
  return { depth, maxPathDepth: segments.length, pathPrefix };
}

// pathDepth keeps the first N path segments; the default keeps them all.
export function proposeRule(urlText: string, pathDepth?: number): LinkProposal {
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
  const fullPath = url.pathname.replace(/\/$/, "");
  if (!fullPath || fullPath === "/") {
    throw new RuleDocumentError("need-tenant-or-path-evidence");
  }
  const { depth, maxPathDepth, pathPrefix } = trimmedPath(fullPath, pathDepth);
  return {
    boundaryExample: `${url.origin}${pathPrefix}-personal-neighbour`,
    kind: "url-prefix",
    match: { host: url.hostname, pathPrefix },
    maxPathDepth,
    pathDepth: depth,
    queryIgnored: url.search.length > 0,
  };
}

export type ChangeClass = "new" | "same" | "narrows" | "broadens" | "moves";

// Classifies a link-generated url-prefix candidate against the rule it would replace.
export function classifyChange(
  current: RouteRule | undefined,
  candidate: Pick<UrlPrefixRule, "host" | "pathPrefix">,
): ChangeClass {
  if (current === undefined) return "new";
  if (current.kind === "exact-host") return current.host === candidate.host ? "narrows" : "moves";
  if (current.kind !== "url-prefix") throw new RuleDocumentError("unsupported-link-update");
  if (current.host !== candidate.host) return "moves";
  if (current.pathPrefix === candidate.pathPrefix) return "same";
  if (pathContains(current.pathPrefix, candidate.pathPrefix)) return "narrows";
  return pathContains(candidate.pathPrefix, current.pathPrefix) ? "broadens" : "moves";
}

type LinkRule = Readonly<{
  id: string;
  kind: "url-prefix";
  destinationRole: "work-profile";
  host: string;
  pathPrefix: string;
  negativeFixtureId?: string;
}>;

// Fixed key order; a shared-service ID carries the matcher's negative pairing.
function linkRule(id: string, proposal: LinkProposal): LinkRule {
  const rule: UrlPrefixRule = {
    id: asRuleId(id),
    kind: "url-prefix",
    destinationRole: "work-profile",
    host: proposal.match.host,
    pathPrefix: proposal.match.pathPrefix,
  };
  return isShared(id) ? { ...rule, negativeFixtureId: expectedNegativeId(rule) } : rule;
}

export type FixtureBinding = Readonly<{
  positive: Readonly<{ list: "positives"; expectedRuleId: string }>;
  negative: Readonly<
    | {
        list: "negatives";
        fixtureId: string;
        positiveRuleId: string;
        expectedRuleId: string;
      }
    | { list: "workNegatives"; positiveRuleId: string; expectedRuleId: string }
  >;
}>;

function fixtureBinding(rule: LinkRule, fallbackId: string): FixtureBinding {
  const id = rule.id;
  const positive = { list: "positives", expectedRuleId: id } as const;
  const fixtureId = rule.negativeFixtureId;
  return {
    positive,
    negative:
      fixtureId === undefined
        ? { list: "workNegatives", positiveRuleId: id, expectedRuleId: fallbackId }
        : { list: "negatives", fixtureId, positiveRuleId: id, expectedRuleId: fallbackId },
  };
}

export function suggestedRuleId(document: RuleDocument): string {
  const numbers = document.rules.map((rule) =>
    Number(/^SHARED-PATH-(\d+)$/.exec(rule.id)?.[1] ?? 0),
  );
  return `SHARED-PATH-${String(Math.max(0, ...numbers) + 1).padStart(2, "0")}`;
}

export type LinkChange = Readonly<{
  change: ChangeClass;
  edit: Extract<RuleChange, { action: "add" | "update" }> & { rule: LinkRule };
  fixtureBinding: FixtureBinding;
}>;

// One in-memory rule request from a captured link. Without an action, an unused ID adds and an
// existing ID updates in place, keeping its ID, class and position.
export function linkChange(
  document: RuleDocument,
  id: string,
  proposal: LinkProposal,
  requested?: "add" | "update",
): LinkChange {
  const current = document.rules.find((rule) => rule.id === id);
  const action = requested ?? (current ? "update" : "add");
  if (action === "add" && current) throw new RuleDocumentError("duplicate-id");
  if (action === "update" && !current) throw new RuleDocumentError("rule-not-found");
  const change = classifyChange(current, proposal.match);
  const rule = linkRule(id, proposal);
  const fallback = document.rules.find((item) => item.kind === "fallback");
  return {
    change,
    edit: { action, rule, boundaryExample: proposal.boundaryExample },
    fixtureBinding: fixtureBinding(rule, fallback?.id ?? "FALLBACK-01"),
  };
}
