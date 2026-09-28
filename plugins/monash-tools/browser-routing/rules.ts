// Employer-private routing values. Keep this file in the private plugin.
import { asRuleId, type RouteRule } from "./matcher.ts";

export const PROFILE_DESTINATIONS = {
  "personal-profile": {
    name: "Google Chrome",
    profile: "nathanvale.com",
  },
  "work-profile": {
    name: "Google Chrome",
    profile: "Monash",
  },
} as const;

export const RECURSION_BUNDLE_IDS = ["se.johnste.finicky"] as const;

export const APPROVED_RULES = [
  {
    destinationRole: "work-profile",
    hostSuffix: "staff.monash",
    id: asRuleId("WORK-SUFFIX-01"),
    kind: "host-suffix",
  },
  {
    destinationRole: "work-profile",
    host: "monashuni.okta.com",
    id: asRuleId("SHARED-PATH-01"),
    kind: "exact-host",
    negativeFixtureId: asRuleId("NEG-SHARED-01"),
  },
  {
    destinationRole: "work-profile",
    host: "monash.zoom.us",
    id: asRuleId("SHARED-PATH-02"),
    kind: "url-prefix",
    negativeFixtureId: asRuleId("NEG-SHARED-02"),
    pathPrefix: "/meeting",
  },
  {
    destinationRole: "work-profile",
    host: "servicedeskonline-myit.onbmc.com",
    id: asRuleId("SHARED-PATH-03"),
    kind: "exact-host",
    negativeFixtureId: asRuleId("NEG-SHARED-03"),
  },
  {
    destinationRole: "work-profile",
    host: "monash-esol.atlassian.net",
    id: asRuleId("SHARED-PATH-04"),
    kind: "url-prefix",
    negativeFixtureId: asRuleId("NEG-SHARED-04"),
    pathPrefix: "/jira",
  },
  {
    destinationRole: "work-profile",
    host: "monash-esol.atlassian.net",
    id: asRuleId("SHARED-PATH-05"),
    kind: "url-prefix",
    negativeFixtureId: asRuleId("NEG-SHARED-05"),
    pathPrefix: "/wiki",
  },
  {
    destinationRole: "work-profile",
    host: "monash.csod.com",
    id: asRuleId("SHARED-PATH-06"),
    kind: "url-prefix",
    negativeFixtureId: asRuleId("NEG-SHARED-06"),
    pathPrefix: "/samldefault.aspx",
  },
  {
    destinationRole: "work-profile",
    host: "eservices.monash.edu.au",
    id: asRuleId("SHARED-PATH-07"),
    kind: "url-prefix",
    negativeFixtureId: asRuleId("NEG-SHARED-07"),
    pathPrefix: "/irj/portal",
  },
  {
    destinationRole: "work-profile",
    host: "monash-esol.atlassian.net",
    id: asRuleId("SHARED-PATH-08"),
    kind: "url-prefix",
    negativeFixtureId: asRuleId("NEG-SHARED-08"),
    pathPrefix: "/browse",
  },
  {
    destinationRole: "personal-profile",
    id: asRuleId("FALLBACK-01"),
    kind: "fallback",
  },
] as const satisfies readonly RouteRule[];
