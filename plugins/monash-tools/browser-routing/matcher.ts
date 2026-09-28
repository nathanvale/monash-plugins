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

function expectedNegativeId(rule: ExactHostRule | UrlPrefixRule): RuleId {
  return asRuleId(rule.id.replace("SHARED-PATH-", "NEG-SHARED-"));
}

function matchSignature(rule: Exclude<RouteRule, FallbackRule>): string {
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

function pathContains(outer: string, inner: string): boolean {
  return inner === outer || inner.startsWith(`${outer}/`);
}

function hostWithinSuffix(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function rulesOverlap(
  left: Exclude<RouteRule, FallbackRule>,
  right: Exclude<RouteRule, FallbackRule>,
): boolean {
  if (left.kind === "opener" || right.kind === "opener") {
    return left.kind === "opener" && right.kind === "opener" && left.bundleId === right.bundleId;
  }

  if (left.kind === "host-suffix" && right.kind === "host-suffix") {
    return (
      hostWithinSuffix(left.hostSuffix, right.hostSuffix) ||
      hostWithinSuffix(right.hostSuffix, left.hostSuffix)
    );
  }

  if (left.kind === "host-suffix") {
    return right.kind === "exact-host" || right.kind === "url-prefix"
      ? hostWithinSuffix(right.host, left.hostSuffix)
      : false;
  }

  if (right.kind === "host-suffix") {
    return left.kind === "exact-host" || left.kind === "url-prefix"
      ? hostWithinSuffix(left.host, right.hostSuffix)
      : false;
  }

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

export function precedenceRank(rule: Exclude<RouteRule, FallbackRule>): number {
  if (rule.kind === "opener") {
    return 0;
  }
  return isSharedRule(rule) ? 2 : 1;
}

export function validateRuleSet(rules: readonly RouteRule[]): RuleSetValidation {
  const ids = new Set<string>();
  const signatures = new Set<string>();
  const positives: Exclude<RouteRule, FallbackRule>[] = [];
  let fallbackCount = 0;
  let lastPrecedence = -1;

  for (const [index, rule] of rules.entries()) {
    if (!/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(rule.id)) {
      return { code: "invalid-id", ok: false };
    }
    if (ids.has(rule.id)) {
      return { code: "duplicate-id", ok: false };
    }
    ids.add(rule.id);

    if (rule.kind === "fallback") {
      fallbackCount += 1;
      if (rule.id !== "FALLBACK-01" || index !== rules.length - 1) {
        return { code: "invalid-fallback", ok: false };
      }
      continue;
    }

    if (rule.kind === "exact-host" && !isNormalizedHost(rule.host)) {
      return { code: "invalid-host", ok: false };
    }
    if (rule.kind === "host-suffix" && !isNormalizedHost(rule.hostSuffix)) {
      return { code: "invalid-host", ok: false };
    }
    if (rule.kind === "url-prefix") {
      if (!isNormalizedHost(rule.host)) {
        return { code: "invalid-host", ok: false };
      }
      if (
        !rule.pathPrefix.startsWith("/") ||
        rule.pathPrefix === "/" ||
        rule.pathPrefix.endsWith("/") ||
        rule.pathPrefix.includes("?") ||
        rule.pathPrefix.includes("#")
      ) {
        return { code: "invalid-path-prefix", ok: false };
      }
    }
    if (rule.kind === "opener" && rule.bundleId.trim() !== rule.bundleId) {
      return { code: "invalid-id", ok: false };
    }

    if (isSharedRule(rule)) {
      if (rule.negativeFixtureId !== expectedNegativeId(rule)) {
        return { code: "invalid-negative-pair", ok: false };
      }
    } else if (rule.negativeFixtureId !== undefined) {
      return { code: "invalid-negative-pair", ok: false };
    }

    const precedence = precedenceRank(rule);
    if (precedence < lastPrecedence) {
      return { code: "invalid-precedence", ok: false };
    }
    lastPrecedence = precedence;

    const signature = matchSignature(rule);
    if (signatures.has(signature)) {
      return { code: "duplicate-match", ok: false };
    }
    signatures.add(signature);

    for (const prior of positives) {
      if (rulesOverlap(prior, rule)) {
        return { code: "overlapping-match", ok: false };
      }
    }
    positives.push(rule);
  }

  return fallbackCount === 1 ? { ok: true } : { code: "invalid-fallback", ok: false };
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

function matchesRule(
  rule: Exclude<RouteRule, FallbackRule>,
  url: URL,
  opener: OpenerContext | null,
): boolean {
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

    let url: URL;
    try {
      url = new URL(input.url);
    } catch {
      return reject("malformed-url");
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return reject("unsupported-scheme");
    }
    if (url.username !== "" || url.password !== "") {
      return reject("embedded-credentials");
    }

    const opener = input.opener ?? null;
    if (opener?.bundleId && recursionBundleIds.has(opener.bundleId)) {
      return reject("recursion");
    }

    for (const rule of rules) {
      if (rule.kind === "fallback") {
        break;
      }
      if (matchesRule(rule, url, opener)) {
        return {
          destinationRole: rule.destinationRole,
          evidence: rule.kind === "opener" ? "opener" : "url",
          kind: "route",
          matchedRuleId: rule.id,
        };
      }
    }

    return {
      destinationRole: fallback.destinationRole,
      evidence: "fallback",
      kind: "route",
      matchedRuleId: fallback.id,
    };
  };
}
