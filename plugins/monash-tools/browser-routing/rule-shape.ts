import type { RouteRule } from "./matcher.ts";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keysMatch(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  return (
    required.every((key) => typeof value[key] === "string") &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key)) &&
    optional.every((key) => value[key] === undefined || typeof value[key] === "string")
  );
}

function ruleShape(value: unknown): boolean {
  if (!record(value)) return false;
  if (value.kind === "fallback") {
    return (
      value.destinationRole === "personal-profile" &&
      keysMatch(value, ["destinationRole", "id", "kind"])
    );
  }
  if (value.destinationRole !== "work-profile") return false;
  const base = ["destinationRole", "id", "kind"];
  const optional = ["negativeFixtureId"];
  switch (value.kind) {
    case "exact-host":
      return keysMatch(value, [...base, "host"], optional);
    case "host-suffix":
      return keysMatch(value, [...base, "hostSuffix"], optional);
    case "url-prefix":
      return keysMatch(value, [...base, "host", "pathPrefix"], optional);
    case "opener":
      return keysMatch(value, [...base, "bundleId"], optional);
    default:
      return false;
  }
}

// A small execution guard. Zod remains the structural authority at build and CLI time.
export function bundleRulesOrEmpty(source: unknown): readonly RouteRule[] {
  if (!record(source) || source.schemaVersion !== 1 || !Array.isArray(source.rules)) return [];
  if (!Object.keys(source).every((key) => ["$schema", "schemaVersion", "rules"].includes(key))) {
    return [];
  }
  if (source.$schema !== undefined && typeof source.$schema !== "string") return [];
  if (source.rules.length === 0 || !source.rules.every(ruleShape)) return [];
  return source.rules as RouteRule[];
}
