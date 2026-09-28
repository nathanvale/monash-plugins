// Employer-private routing values live in the versioned JSON file.

import { parseRuleDocument } from "./rule-document.ts";
import source from "./rules.v1.json";

export const PROFILE_DESTINATIONS = {
  "personal-profile": { name: "Google Chrome", profile: "nathanvale.com" },
  "work-profile": { name: "Google Chrome", profile: "Monash" },
} as const;

export const RECURSION_BUNDLE_IDS = ["se.johnste.finicky"] as const;

export const APPROVED_RULES = parseRuleDocument(source).rules;
