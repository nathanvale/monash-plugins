import { describe, expect, test } from "bun:test";
import {
  asRuleId,
  createRouteDecider,
  type RouteRule,
  validateRuleSet,
} from "../../browser-routing/matcher.ts";
import { APPROVED_RULES } from "../../browser-routing/rules.ts";

const fallback = {
  destinationRole: "personal-profile",
  id: asRuleId("FALLBACK-01"),
  kind: "fallback",
} as const;

const shared = {
  destinationRole: "work-profile",
  host: "tenant.shared.example.invalid",
  id: asRuleId("SHARED-PATH-99"),
  kind: "url-prefix",
  negativeFixtureId: asRuleId("NEG-SHARED-99"),
  pathPrefix: "/work",
} as const;

describe("rule-set validation", () => {
  test("accepts the approved private rules", () => {
    expect(validateRuleSet(APPROVED_RULES)).toEqual({ ok: true });
  });

  test("rejects a duplicate ID", () => {
    expect(validateRuleSet([shared, { ...shared }, fallback])).toEqual({
      code: "duplicate-id",
      ok: false,
    });
  });

  test("rejects a missing or misplaced fallback", () => {
    expect(validateRuleSet([shared])).toEqual({ code: "invalid-fallback", ok: false });
    expect(validateRuleSet([fallback, shared])).toEqual({ code: "invalid-fallback", ok: false });
  });

  test("rejects an unpaired shared-service rule", () => {
    const { negativeFixtureId: _, ...unpaired } = shared;
    expect(validateRuleSet([unpaired, fallback] as readonly RouteRule[])).toEqual({
      code: "invalid-negative-pair",
      ok: false,
    });
  });

  test("rejects overlapping path rules", () => {
    const overlap = {
      ...shared,
      id: asRuleId("SHARED-PATH-98"),
      negativeFixtureId: asRuleId("NEG-SHARED-98"),
      pathPrefix: "/work/nested",
    };
    expect(validateRuleSet([shared, overlap, fallback])).toEqual({
      code: "overlapping-match",
      ok: false,
    });
  });

  test("an invalid configuration fails closed before input evaluation", () => {
    const decide = createRouteDecider([shared]);
    expect(decide({ url: "https://tenant.shared.example.invalid/work" })).toEqual({
      kind: "reject",
      reason: "invalid-rule-set",
      retry: "repair-config",
    });
  });
});
