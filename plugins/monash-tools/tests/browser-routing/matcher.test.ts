import { describe, expect, test } from "bun:test";
import { decideRoute } from "../../browser-routing/index.ts";
import { asRuleId, createRouteDecider, type RouteRule } from "../../browser-routing/matcher.ts";
import {
  consolidatedTenantFixtures,
  fallbackRuleFixture,
  negativeSharedFixtures,
  positiveRoutingFixtures,
  rejectedRoutingFixtures,
  suffixBoundaryFixture,
} from "./fixtures.ts";

describe("approved private routing fixtures", () => {
  for (const fixture of [...positiveRoutingFixtures, ...consolidatedTenantFixtures]) {
    test(`${fixture.expectedRuleId} selects the work role`, () => {
      expect(decideRoute({ url: fixture.url })).toEqual({
        destinationRole: "work-profile",
        evidence: "url",
        kind: "route",
        matchedRuleId: asRuleId(fixture.expectedRuleId),
      });
    });
  }

  for (const fixture of negativeSharedFixtures) {
    test(`${fixture.fixtureId} falls through to personal`, () => {
      expect(decideRoute({ url: fixture.url })).toEqual({
        destinationRole: "personal-profile",
        evidence: "fallback",
        kind: "route",
        matchedRuleId: asRuleId(fixture.expectedRuleId),
      });
    });
  }

  test(`${suffixBoundaryFixture.fixtureId} rejects substring suffix matching`, () => {
    expect(decideRoute({ url: suffixBoundaryFixture.url })).toEqual({
      destinationRole: "personal-profile",
      evidence: "fallback",
      kind: "route",
      matchedRuleId: asRuleId(suffixBoundaryFixture.expectedRuleId),
    });
  });
});

describe("input safety", () => {
  for (const fixture of rejectedRoutingFixtures) {
    test(`rejects ${fixture.expectedReason}`, () => {
      expect(decideRoute({ url: fixture.url })).toEqual({
        kind: "reject",
        reason: fixture.expectedReason,
        retry: "change-input",
      });
    });
  }

  test("rejects a username without a password as embedded credentials", () => {
    expect(decideRoute({ url: "https://user@example.invalid/" })).toEqual({
      kind: "reject",
      reason: "embedded-credentials",
      retry: "change-input",
    });
  });

  test("rejects recursive delivery from Finicky", () => {
    expect(
      decideRoute({
        opener: { bundleId: "se.johnste.finicky" },
        url: "https://example.invalid/",
      }),
    ).toEqual({ kind: "reject", reason: "recursion", retry: "never" });
  });

  test("an unknown opener does not block deterministic fallback", () => {
    expect(
      decideRoute({
        opener: { bundleId: "example.unknown-opener" },
        url: "https://example.invalid/",
      }),
    ).toEqual({
      destinationRole: "personal-profile",
      evidence: "fallback",
      kind: "route",
      matchedRuleId: asRuleId("FALLBACK-01"),
    });
  });
});

describe("generic matcher boundaries", () => {
  test.each([
    {
      rule: {
        destinationRole: "work-profile",
        host: "work.example.invalid",
        id: asRuleId("WORK-HOST-99"),
        kind: "exact-host",
      },
      url: "https://work.example.invalid./path",
    },
    {
      rule: {
        destinationRole: "work-profile",
        hostSuffix: "work.example.invalid",
        id: asRuleId("WORK-SUFFIX-99"),
        kind: "host-suffix",
      },
      url: "https://child.work.example.invalid./path",
    },
    {
      rule: {
        destinationRole: "work-profile",
        host: "shared.example.invalid",
        id: asRuleId("SHARED-PATH-99"),
        kind: "url-prefix",
        negativeFixtureId: asRuleId("NEG-SHARED-99"),
        pathPrefix: "/team/work",
      },
      url: "https://shared.example.invalid./team/work/item",
    },
  ] as const)("normalizes a terminal DNS dot for $rule.kind matching", ({ rule, url }) => {
    const decide = createRouteDecider([rule, fallbackRuleFixture]);

    expect(decide({ url })).toMatchObject({
      destinationRole: "work-profile",
      evidence: "url",
      matchedRuleId: rule.id,
    });
  });

  test("uses a DNS label boundary for suffixes", () => {
    const rules = [
      {
        destinationRole: "work-profile",
        hostSuffix: "work.example.invalid",
        id: asRuleId("WORK-SUFFIX-99"),
        kind: "host-suffix",
      },
      fallbackRuleFixture,
    ] as const satisfies readonly RouteRule[];
    const decide = createRouteDecider(rules);

    expect(decide({ url: "https://child.work.example.invalid/path" })).toMatchObject({
      destinationRole: "work-profile",
    });
    expect(decide({ url: "https://notwork.example.invalid/path" })).toMatchObject({
      destinationRole: "personal-profile",
    });
  });

  test("uses a path-segment boundary for URL prefixes", () => {
    const rules = [
      {
        destinationRole: "work-profile",
        host: "shared.example.invalid",
        id: asRuleId("SHARED-PATH-99"),
        kind: "url-prefix",
        negativeFixtureId: asRuleId("NEG-SHARED-99"),
        pathPrefix: "/team/work",
      },
      fallbackRuleFixture,
    ] as const satisfies readonly RouteRule[];
    const decide = createRouteDecider(rules);

    expect(decide({ url: "https://shared.example.invalid/team/work/item" })).toMatchObject({
      destinationRole: "work-profile",
    });
    expect(decide({ url: "https://shared.example.invalid/team/worker" })).toMatchObject({
      destinationRole: "personal-profile",
    });
  });

  test("gives an approved opener rule precedence over a matching URL rule", () => {
    const rules = [
      {
        bundleId: "example.approved-opener",
        destinationRole: "work-profile",
        id: asRuleId("OPENER-99"),
        kind: "opener",
      },
      {
        destinationRole: "work-profile",
        hostSuffix: "work.example.invalid",
        id: asRuleId("WORK-SUFFIX-99"),
        kind: "host-suffix",
      },
      fallbackRuleFixture,
    ] as const satisfies readonly RouteRule[];
    const decide = createRouteDecider(rules);

    expect(
      decide({
        opener: { bundleId: "example.approved-opener" },
        url: "https://work.example.invalid/",
      }),
    ).toMatchObject({ evidence: "opener", matchedRuleId: asRuleId("OPENER-99") });
  });
});
