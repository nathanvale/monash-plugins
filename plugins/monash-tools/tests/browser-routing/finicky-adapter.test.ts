import { describe, expect, test } from "bun:test";
import {
  createFinickyConfig,
  type FinickyConcreteBrowserTarget,
  type FinickyConfig,
} from "../../browser-routing/finicky-adapter.ts";
import { createRouteDeciderFromSource } from "../../browser-routing/index.ts";
import { asRuleId, type RouteDecider } from "../../browser-routing/matcher.ts";
import {
  expectedProfileDisplayNames,
  negativeSharedFixtures,
  positiveRoutingFixtures,
} from "./fixtures.ts";

type Dispatch = Readonly<{
  browser: FinickyConcreteBrowserTarget;
  url: string;
}>;

function simulateFinicky(config: FinickyConfig, input: string): readonly Dispatch[] {
  const url = new URL(input);
  for (const handler of config.handlers) {
    if (!handler.match(url, { opener: null })) {
      continue;
    }
    if (handler.browser === null) {
      return [];
    }
    const browser =
      typeof handler.browser === "function"
        ? handler.browser(url, { opener: null })
        : handler.browser;
    return [{ browser, url: url.href }];
  }
  return [{ browser: config.defaultBrowser, url: url.href }];
}

describe("Finicky adapter composition", () => {
  const config = createFinickyConfig();

  test("keeps persistent request logging disabled", () => {
    expect(config.options.logRequests).toBe(false);
  });

  test("dispatches every approved positive exactly once to the work profile", () => {
    for (const fixture of positiveRoutingFixtures) {
      const result = simulateFinicky(config, fixture.url);
      expect(result).toHaveLength(1);
      expect(result[0]?.browser.profile).toBe(expectedProfileDisplayNames.work);
      expect(result[0]?.url).toBe(new URL(fixture.url).href);
    }
  });

  test("preserves query and fragment bytes through one work dispatch", () => {
    const fixture = positiveRoutingFixtures[0];
    const input = `${fixture.url}?opaque-query=value#opaque-fragment`;
    const result = simulateFinicky(config, input);

    expect(result).toHaveLength(1);
    expect(result[0]?.browser.profile).toBe(expectedProfileDisplayNames.work);
    expect(result[0]?.url).toBe(new URL(input).href);
  });

  test("evaluates one production adapter decision for one delivered URL", () => {
    let decisionCount = 0;
    const decide: RouteDecider = (input) => {
      decisionCount += 1;
      return {
        destinationRole: input.url.includes("work") ? "work-profile" : "personal-profile",
        evidence: "url",
        kind: "route",
        matchedRuleId: asRuleId("WORK-SUFFIX-99"),
      };
    };
    const result = simulateFinicky(createFinickyConfig(decide), "https://work.example.invalid/");

    expect(result).toHaveLength(1);
    expect(decisionCount).toBe(1);
  });

  test("dispatches every negative neighbour exactly once to the personal profile", () => {
    for (const fixture of negativeSharedFixtures) {
      const result = simulateFinicky(config, fixture.url);
      expect(result).toHaveLength(1);
      expect(result[0]?.browser.profile).toBe(expectedProfileDisplayNames.personal);
      expect(result[0]?.url).toBe(new URL(fixture.url).href);
    }
  });

  test("uses a null handler target for a recursive delivery", () => {
    const url = new URL("https://example.invalid/");
    const first = config.handlers[0];
    expect(
      first?.match(url, {
        opener: {
          bundleId: "se.johnste.finicky",
          name: "Finicky",
          path: "/Applications/Finicky.app",
        },
      }),
    ).toBe(true);
    expect(first?.browser).toBeNull();
  });

  test("a malformed hand-edited document reaches the null reject handler", () => {
    const rule = {
      destinationRole: "work-profile",
      host: "work.example.invalid",
      id: "SHARED-PATH-99",
      kind: "exact-host",
      negativeFixtureId: "NEG-SHARED-99",
    };
    const fallback = {
      destinationRole: "personal-profile",
      id: "FALLBACK-01",
      kind: "fallback",
    };
    const valid = createFinickyConfig(
      createRouteDeciderFromSource({ schemaVersion: 1, rules: [rule, fallback] }),
    );
    expect(simulateFinicky(valid, "https://work.example.invalid/")).toHaveLength(1);

    const malformed = createFinickyConfig(
      createRouteDeciderFromSource({
        schemaVersion: 1,
        rules: [{ ...rule, unexpected: "bad-edit" }, fallback],
      }),
    );
    expect(simulateFinicky(malformed, "https://work.example.invalid/")).toEqual([]);
    expect(malformed.handlers[0]?.browser).toBeNull();

    const duplicate = createFinickyConfig(
      createRouteDeciderFromSource({ schemaVersion: 1, rules: [rule, { ...rule }, fallback] }),
    );
    expect(simulateFinicky(duplicate, "https://work.example.invalid/")).toEqual([]);
  });
});
