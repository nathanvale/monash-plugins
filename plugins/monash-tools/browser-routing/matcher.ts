export const DESTINATION_ROLES = ["work-profile", "personal-profile"] as const;

export type DestinationRole = (typeof DESTINATION_ROLES)[number];

declare const ruleIdBrand: unique symbol;
export type RuleId = string & { readonly [ruleIdBrand]: true };

export type OpenerContext = Readonly<{
  bundleId?: string | null;
}>;

export type RouteInput = Readonly<{
  opener?: OpenerContext | null;
  url: string;
}>;

export type RejectReason =
  | "malformed-url"
  | "unsupported-scheme"
  | "embedded-credentials"
  | "invalid-rule-set"
  | "recursion";

export type RetryGuidance = "change-input" | "repair-config" | "never";

export type RouteDecision =
  | Readonly<{
      destinationRole: DestinationRole;
      evidence: "opener" | "url" | "fallback";
      kind: "route";
      matchedRuleId: RuleId;
    }>
  | Readonly<{
      kind: "reject";
      reason: RejectReason;
      retry: RetryGuidance;
    }>;

type BasePositiveRule = Readonly<{
  destinationRole: "work-profile";
  id: RuleId;
  negativeFixtureId?: RuleId;
}>;

export type ExactHostRule = BasePositiveRule &
  Readonly<{
    host: string;
    kind: "exact-host";
  }>;

export type HostSuffixRule = BasePositiveRule &
  Readonly<{
    hostSuffix: string;
    kind: "host-suffix";
  }>;

export type UrlPrefixRule = BasePositiveRule &
  Readonly<{
    host: string;
    kind: "url-prefix";
    pathPrefix: string;
  }>;

export type OpenerRule = BasePositiveRule &
  Readonly<{
    bundleId: string;
    kind: "opener";
  }>;

export type FallbackRule = Readonly<{
  destinationRole: "personal-profile";
  id: RuleId;
  kind: "fallback";
}>;

export type RouteRule = ExactHostRule | HostSuffixRule | UrlPrefixRule | OpenerRule | FallbackRule;

type PositiveRule = Exclude<RouteRule, FallbackRule>;

type HostScopedRule = ExactHostRule | UrlPrefixRule;

export type RuleSetValidation =
  | Readonly<{ ok: true }>
  | Readonly<{
      code:
        | "duplicate-id"
        | "duplicate-match"
        | "invalid-fallback"
        | "invalid-host"
        | "invalid-id"
        | "invalid-negative-pair"
        | "invalid-path-prefix"
        | "invalid-precedence"
        | "overlapping-match";
      ok: false;
    }>;

export type RouteDecider = (input: RouteInput) => RouteDecision;

export type RouteDeciderOptions = Readonly<{
  recursionBundleIds?: readonly string[];
}>;

export function asRuleId(value: string): RuleId {
  return value as RuleId;
}

function isNormalizedHost(value: string): boolean {
  if (
    value.length === 0 ||
    value !== value.toLowerCase() ||
    value.startsWith(".") ||
    value.endsWith(".")
  ) {
    return false;
  }

  try {
    const parsed = new URL(`https://${value}/`);
    return parsed.hostname === value && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

function normalizedRuntimeHost(hostname: string): string {
  return hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
}

function isSharedRule(rule: RouteRule): rule is ExactHostRule | UrlPrefixRule {
  return rule.id.startsWith("SHARED-PATH-");
}

export function expectedNegativeId(rule: ExactHostRule | UrlPrefixRule): RuleId {
  return asRuleId(rule.id.replace("SHARED-PATH-", "NEG-SHARED-"));
}

function matchSignature(rule: PositiveRule): string {
  switch (rule.kind) {
    case "exact-host":
      return `exact-host\u0000${rule.host}`;
    case "host-suffix":
      return `host-suffix\u0000${rule.hostSuffix}`;
    case "url-prefix":
      return `url-prefix\u0000${rule.host}\u0000${rule.pathPrefix}`;
    case "opener":
      return `opener\u0000${rule.bundleId}`;
  }
}

export function pathContains(outer: string, inner: string): boolean {
  return inner === outer || inner.startsWith(`${outer}/`);
}

function hostWithinSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function suffixOverlap(suffix: HostSuffixRule, other: HostScopedRule | HostSuffixRule): boolean {
  return other.kind === "host-suffix"
    ? hostWithinSuffix(suffix.hostSuffix, other.hostSuffix) ||
        hostWithinSuffix(other.hostSuffix, suffix.hostSuffix)
    : hostWithinSuffix(other.host, suffix.hostSuffix);
}

function hostScopedOverlap(left: HostScopedRule, right: HostScopedRule): boolean {
  if (left.host !== right.host) {
    return false;
  }
  if (left.kind === "exact-host" || right.kind === "exact-host") {
    return true;
  }
  return (
    pathContains(left.pathPrefix, right.pathPrefix) ||
    pathContains(right.pathPrefix, left.pathPrefix)
  );
}

function rulesOverlap(left: PositiveRule, right: PositiveRule): boolean {
  if (left.kind === "opener" || right.kind === "opener") {
    return left.kind === "opener" && right.kind === "opener" && left.bundleId === right.bundleId;
  }
  if (left.kind === "host-suffix") {
    return suffixOverlap(left, right);
  }
  if (right.kind === "host-suffix") {
    return suffixOverlap(right, left);
  }
  return hostScopedOverlap(left, right);
}

export function precedenceRank(rule: Exclude<RouteRule, FallbackRule>): number {
  if (rule.kind === "opener") {
    return 0;
  }
  return isSharedRule(rule) ? 2 : 1;
}

type RuleSetIssue = Extract<RuleSetValidation, { ok: false }>["code"];

// Mutable progress of one ordered pass over a rule set.
type RuleSetScan = {
  fallbackCount: number;
  ids: Set<string>;
  lastPrecedence: number;
  positives: PositiveRule[];
  signatures: Set<string>;
};

function isValidPathPrefix(pathPrefix: string): boolean {
  return (
    pathPrefix.startsWith("/") &&
    pathPrefix !== "/" &&
    !pathPrefix.endsWith("/") &&
    !pathPrefix.includes("?") &&
    !pathPrefix.includes("#")
  );
}

function identityIssue(rule: RouteRule, scan: RuleSetScan): RuleSetIssue | undefined {
  if (!/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(rule.id)) {
    return "invalid-id";
  }
  if (scan.ids.has(rule.id)) {
    return "duplicate-id";
  }
  scan.ids.add(rule.id);
  return undefined;
}

function fallbackIssue(rule: FallbackRule, isLast: boolean): RuleSetIssue | undefined {
  return rule.id === "FALLBACK-01" && isLast ? undefined : "invalid-fallback";
}

function matchScopeIssue(rule: PositiveRule): RuleSetIssue | undefined {
  switch (rule.kind) {
    case "exact-host":
      return isNormalizedHost(rule.host) ? undefined : "invalid-host";
    case "host-suffix":
      return isNormalizedHost(rule.hostSuffix) ? undefined : "invalid-host";
    case "url-prefix":
      if (!isNormalizedHost(rule.host)) {
        return "invalid-host";
      }
      return isValidPathPrefix(rule.pathPrefix) ? undefined : "invalid-path-prefix";
    case "opener":
      return rule.bundleId.trim() === rule.bundleId ? undefined : "invalid-id";
  }
}

function negativePairIssue(rule: PositiveRule): RuleSetIssue | undefined {
  const expected = isSharedRule(rule) ? expectedNegativeId(rule) : undefined;
  return rule.negativeFixtureId === expected ? undefined : "invalid-negative-pair";
}

function orderingIssue(rule: PositiveRule, scan: RuleSetScan): RuleSetIssue | undefined {
  const precedence = precedenceRank(rule);
  if (precedence < scan.lastPrecedence) {
    return "invalid-precedence";
  }
  scan.lastPrecedence = precedence;

  const signature = matchSignature(rule);
  if (scan.signatures.has(signature)) {
    return "duplicate-match";
  }
  scan.signatures.add(signature);

  if (scan.positives.some((prior) => rulesOverlap(prior, rule))) {
    return "overlapping-match";
  }
  scan.positives.push(rule);
  return undefined;
}

function ruleIssue(rule: RouteRule, isLast: boolean, scan: RuleSetScan): RuleSetIssue | undefined {
  const identity = identityIssue(rule, scan);
  if (identity !== undefined) {
    return identity;
  }
  if (rule.kind === "fallback") {
    scan.fallbackCount += 1;
    return fallbackIssue(rule, isLast);
  }
  return matchScopeIssue(rule) ?? negativePairIssue(rule) ?? orderingIssue(rule, scan);
}

export function validateRuleSet(rules: readonly RouteRule[]): RuleSetValidation {
  const scan: RuleSetScan = {
    fallbackCount: 0,
    ids: new Set(),
    lastPrecedence: -1,
    positives: [],
    signatures: new Set(),
  };

  for (const [index, rule] of rules.entries()) {
    const code = ruleIssue(rule, index === rules.length - 1, scan);
    if (code !== undefined) {
      return { code, ok: false };
    }
  }

  return scan.fallbackCount === 1 ? { ok: true } : { code: "invalid-fallback", ok: false };
}

function retryFor(reason: RejectReason): RetryGuidance {
  switch (reason) {
    case "invalid-rule-set":
      return "repair-config";
    case "recursion":
      return "never";
    case "embedded-credentials":
    case "malformed-url":
    case "unsupported-scheme":
      return "change-input";
  }
}

function reject(reason: RejectReason): RouteDecision {
  return { kind: "reject", reason, retry: retryFor(reason) };
}

function routeTo(rule: RouteRule, evidence: "opener" | "url" | "fallback"): RouteDecision {
  return {
    destinationRole: rule.destinationRole,
    evidence,
    kind: "route",
    matchedRuleId: rule.id,
  };
}

function parseRoutableUrl(text: string): URL | RejectReason {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "malformed-url";
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "unsupported-scheme";
  }
  if (url.username !== "" || url.password !== "") {
    return "embedded-credentials";
  }
  return url;
}

function matchesRule(rule: PositiveRule, url: URL, opener: OpenerContext | null): boolean {
  const hostname = normalizedRuntimeHost(url.hostname);

  switch (rule.kind) {
    case "exact-host":
      return hostname === rule.host;
    case "host-suffix":
      return hostWithinSuffix(hostname, rule.hostSuffix);
    case "url-prefix":
      return hostname === rule.host && pathContains(rule.pathPrefix, url.pathname);
    case "opener":
      return opener?.bundleId === rule.bundleId;
  }
}

function firstPositiveRoute(
  rules: readonly RouteRule[],
  url: URL,
  opener: OpenerContext | null,
): RouteDecision | undefined {
  for (const rule of rules) {
    if (rule.kind === "fallback") {
      break;
    }
    if (matchesRule(rule, url, opener)) {
      return routeTo(rule, rule.kind === "opener" ? "opener" : "url");
    }
  }
  return undefined;
}

export function createRouteDecider(
  rules: readonly RouteRule[],
  options: RouteDeciderOptions = {},
): RouteDecider {
  const validation = validateRuleSet(rules);
  const fallback = rules.find((rule): rule is FallbackRule => rule.kind === "fallback");
  const recursionBundleIds = new Set(options.recursionBundleIds ?? []);

  return (input): RouteDecision => {
    if (!validation.ok || fallback === undefined) {
      return reject("invalid-rule-set");
    }

    const url = parseRoutableUrl(input.url);
    if (typeof url === "string") {
      return reject(url);
    }

    const opener = input.opener ?? null;
    if (opener?.bundleId && recursionBundleIds.has(opener.bundleId)) {
      return reject("recursion");
    }

    return firstPositiveRoute(rules, url, opener) ?? routeTo(fallback, "fallback");
  };
}
