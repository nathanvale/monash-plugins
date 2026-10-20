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
  { expectedRuleId: "SHARED-PATH-06", url: "https://monash.csod.com/samldefault.aspx" },
  { expectedRuleId: "SHARED-PATH-07", url: "https://eservices.monash.edu.au/irj/portal/" },
  { expectedRuleId: "SHARED-PATH-08", url: "https://monash-esol.atlassian.net/browse/SMSTX-354" },
  { expectedRuleId: "SHARED-PATH-09", url: "https://bitbucket.org/esol-monash" },
  { expectedRuleId: "SHARED-PATH-10", url: "https://app.box.com/" },
  {
    expectedRuleId: "SHARED-PATH-11",
    url: "https://smst-design-system-storybook-37vyk2eneq-ts.a.run.app/",
  },
  { expectedRuleId: "SHARED-PATH-12", url: "https://app.slack.com/client/T09V2RF5Z" },
] as const;

// Former tenant path routes remain work after consolidation into its host route.
export const consolidatedTenantFixtures = [
  { expectedRuleId: "SHARED-PATH-08", url: "https://monash-esol.atlassian.net/" },
  { expectedRuleId: "SHARED-PATH-08", url: "https://monash-esol.atlassian.net/jira" },
  { expectedRuleId: "SHARED-PATH-08", url: "https://monash-esol.atlassian.net/wiki" },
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
    url: "https://another-tenant.atlassian.net/browse/SMSTX-354",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-09",
    positiveRuleId: "SHARED-PATH-09",
    url: "https://bitbucket.org/esol-monash-personal/repo",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-10",
    positiveRuleId: "SHARED-PATH-10",
    url: "https://app.box.com.example.invalid/",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-11",
    positiveRuleId: "SHARED-PATH-11",
    url: "https://other-storybook.a.run.app/",
  },
  {
    expectedRuleId: "FALLBACK-01",
    fixtureId: "NEG-SHARED-12",
    positiveRuleId: "SHARED-PATH-12",
    url: "https://app.slack.com/client/TOTHERWORKSPACE/",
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
