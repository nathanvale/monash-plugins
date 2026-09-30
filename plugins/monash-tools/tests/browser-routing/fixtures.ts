// Test-owned private literals. Do not derive expected results from production rules.
import { readFileSync } from "node:fs";
import {
  combinedInventory,
  parseFixtureAdditions,
} from "../../browser-routing/fixture-additions.ts";
import type { FallbackRule, RuleId } from "../../browser-routing/matcher.ts";

export const fallbackRuleFixture = {
  destinationRole: "personal-profile",
  id: "FALLBACK-01" as RuleId,
  kind: "fallback",
} as const satisfies FallbackRule;

export const positiveRoutingFixtures = [
  { expectedRuleId: "WORK-SUFFIX-01", url: "https://staff.monash/" },
  { expectedRuleId: "SHARED-PATH-01", url: "https://monashuni.okta.com" },
  { expectedRuleId: "SHARED-PATH-02", url: "https://monash.zoom.us/meeting#/upcoming" },
  { expectedRuleId: "SHARED-PATH-03", url: "https://servicedeskonline-myit.onbmc.com/" },
  { expectedRuleId: "SHARED-PATH-04", url: "https://monash-esol.atlassian.net/jira" },
  { expectedRuleId: "SHARED-PATH-05", url: "https://monash-esol.atlassian.net/wiki" },
  { expectedRuleId: "SHARED-PATH-06", url: "https://monash.csod.com/samldefault.aspx" },
  { expectedRuleId: "SHARED-PATH-07", url: "https://eservices.monash.edu.au/irj/portal/" },
  { expectedRuleId: "SHARED-PATH-08", url: "https://monash-esol.atlassian.net/browse/SMSTX-354" },
] as const;

export const negativeSharedFixtures = [
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-01",
    positiveRuleId: "SHARED-PATH-01",
    url: "https://personal-neighbour.monashuni.okta.com/",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-02",
    positiveRuleId: "SHARED-PATH-02",
    url: "https://monash.zoom.us/meeting-personal-neighbour",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-03",
    positiveRuleId: "SHARED-PATH-03",
    url: "https://personal-neighbour.servicedeskonline-myit.onbmc.com/",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-04",
    positiveRuleId: "SHARED-PATH-04",
    url: "https://monash-esol.atlassian.net/jira-personal-neighbour",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-05",
    positiveRuleId: "SHARED-PATH-05",
    url: "https://monash-esol.atlassian.net/wiki-personal-neighbour",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-06",
    positiveRuleId: "SHARED-PATH-06",
    url: "https://monash.csod.com/samldefault.aspx-personal-neighbour",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-07",
    positiveRuleId: "SHARED-PATH-07",
    url: "https://eservices.monash.edu.au/irj/portal-personal-neighbour",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-08",
    positiveRuleId: "SHARED-PATH-08",
    url: "https://monash-esol.atlassian.net/browse-personal-neighbour",
  },
] as const;

export const suffixBoundaryFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-WORK-SUFFIX-01",
  positiveRuleId: "WORK-SUFFIX-01",
  url: "https://notstaff.monash/personal-neighbour",
} as const;

// Independent expected-result inventory, written by hand. Rule editing reads it with the link
// additions file at run time.
export const handAuthoredInventory = {
  positives: positiveRoutingFixtures,
  negatives: negativeSharedFixtures,
  workNegatives: [suffixBoundaryFixture],
} as const;

// Hand-authored entries plus fixtures.added.v1.json, which only the rules CLI writes, from a
// captured work link and a personal neighbour Nathan chose. Consumed by tests and the build.
export const fixtureInventory = combinedInventory(
  handAuthoredInventory,
  parseFixtureAdditions(readFileSync(new URL("./fixtures.added.v1.json", import.meta.url), "utf8")),
);

export const expectedProfileDisplayNames = {
  personal: "nathanvale.com",
  work: "Monash",
} as const;

export const rejectedRoutingFixtures = [
  { expectedReason: "malformed-url", url: "not a URL" },
  { expectedReason: "unsupported-scheme", url: "ftp://example.invalid/file" },
  { expectedReason: "embedded-credentials", url: "https://user:secret@example.invalid/" },
] as const;
