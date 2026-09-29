// Test-only synthetic evidence for successful rule CLI process proof. Hand-authored; do not derive
// these URLs from the candidate rule or from proposeRule. The process test loads this module only
// inside a restrictive temporary package copy, beside an exact copy of the approved fixture owner.
// It never approves a real route.
export const candidatePositiveFixture = {
  expectedRuleId: "SHARED-PATH-90",
  url: "https://process-proof.example.invalid/tenant-proof/items/1",
} as const;

export const candidateNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-90",
  positiveRuleId: "SHARED-PATH-90",
  url: "https://process-proof.example.invalid/tenant-proofing",
} as const;
