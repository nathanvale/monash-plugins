import { describe, expect, test } from "bun:test";
import {
  asRuleId,
  createRouteDecider,
  type RouteRule,
  validateRuleSet,
} from "../../browser-routing/matcher.ts";
import { APPROVED_RULES } from "../../browser-routing/rules.ts";
import { fallbackRuleFixture, negativeSharedFixtures } from "./fixtures.ts";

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

  test("pairs every shared rule with its independent negative fixture", () => {
    const productionPairs = new Set(
      APPROVED_RULES.filter((rule) => "negativeFixtureId" in rule).map(
        (rule) => `${rule.id}\u0000${rule.negativeFixtureId}`,
      ),
    );
    const fixturePairs = new Set(
      negativeSharedFixtures.map(
        (fixture) => `${fixture.positiveRuleId}\u0000${fixture.fixtureId}`,
      ),
    );

    expect(productionPairs).toEqual(fixturePairs);
  });

  test("rejects a duplicate ID", () => {
    expect(validateRuleSet([shared, { ...shared }, fallbackRuleFixture])).toEqual({
      code: "duplicate-id",
      ok: false,
    });
  });

  test("rejects a missing or misplaced fallback", () => {
    expect(validateRuleSet([shared])).toEqual({ code: "invalid-fallback", ok: false });
    expect(validateRuleSet([fallbackRuleFixture, shared])).toEqual({
      code: "invalid-fallback",
      ok: false,
    });
  });

  test.each([
    {
      rule: {
        destinationRole: "work-profile",
        host: "work.example.invalid.",
        id: asRuleId("WORK-HOST-99"),
        kind: "exact-host",
      },
    },
    {
      rule: {
        destinationRole: "work-profile",
        hostSuffix: "work.example.invalid.",
        id: asRuleId("WORK-SUFFIX-99"),
        kind: "host-suffix",
      },
    },
    {
      rule: { ...shared, host: "tenant.shared.example.invalid." },
    },
  ] as const)("rejects a terminal DNS dot in $rule.kind configuration", ({ rule }) => {
    expect(validateRuleSet([rule, fallbackRuleFixture])).toEqual({
      code: "invalid-host",
      ok: false,
    });
  });

  test("rejects an unpaired shared-service rule", () => {
    const { negativeFixtureId: _, ...unpaired } = shared;
    expect(validateRuleSet([unpaired, fallbackRuleFixture] as readonly RouteRule[])).toEqual({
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
    expect(validateRuleSet([shared, overlap, fallbackRuleFixture])).toEqual({
      code: "overlapping-match",
      ok: false,
    });
  });

  test("rejects a URL rule placed before an opener override", () => {
    const opener = {
      bundleId: "example.opener",
      destinationRole: "work-profile",
      id: asRuleId("OPENER-99"),
      kind: "opener",
    } as const;

    expect(validateRuleSet([shared, opener, fallbackRuleFixture])).toEqual({
      code: "invalid-precedence",
      ok: false,
    });
    expect(validateRuleSet([opener, shared, fallbackRuleFixture])).toEqual({ ok: true });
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
