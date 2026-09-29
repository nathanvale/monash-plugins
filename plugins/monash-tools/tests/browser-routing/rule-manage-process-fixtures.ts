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

// Captured-link journey evidence, hand-authored for rule-change-journey-process.test.ts. The
// journey captures its links through the real link CLI; none of these URLs is derived from a
// proposal. SHARED-PATH-91 starts at /tenant-journey, from the captured work link at depth 1.
export const journeyPositiveFixture = {
  expectedRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/tenant-journey/board-journey/5",
} as const;

export const journeyNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-91",
  positiveRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/tenant-journeys/home",
} as const;

// Stands in for Nathan copying the CLI's printed boundary example instead of choosing one.
export const journeyCopiedNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-91",
  positiveRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/tenant-journey-personal-neighbour",
} as const;

// Narrowed to /tenant-journey/lane-journey: the personal link becomes the negative evidence.
export const journeyNarrowPositiveFixture = {
  expectedRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/tenant-journey/lane-journey/7",
} as const;

export const journeyNarrowNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-91",
  positiveRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/tenant-journey/personal-journey/9",
} as const;

// Moved to /moved-journey.
export const journeyMovedPositiveFixture = {
  expectedRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/moved-journey/items/8",
} as const;

export const journeyMovedNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-91",
  positiveRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/moved-journeys/home",
} as const;

// A second reviewed rule, SHARED-PATH-92 at /other-journey, whose own negative happens to equal
// SHARED-PATH-91's boundary suggestion. It is SHARED-PATH-92's evidence, so it is not judged.
export const otherRulePositiveFixture = {
  expectedRuleId: "SHARED-PATH-92",
  url: "https://journey-proof.example.invalid/other-journey/items/3",
} as const;

export const otherRuleNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-92",
  positiveRuleId: "SHARED-PATH-92",
  url: "https://journey-proof.example.invalid/tenant-journey-personal-neighbour",
} as const;

// Stands in for Nathan copying the CLI's suggestion for SHARED-PATH-91 moved to /moved-journey.
export const journeyMovedCopiedNegativeFixture = {
  expectedRuleId: "FALLBACK-01",
  fixtureId: "NEG-SHARED-91",
  positiveRuleId: "SHARED-PATH-91",
  url: "https://journey-proof.example.invalid/moved-journey-personal-neighbour",
} as const;
