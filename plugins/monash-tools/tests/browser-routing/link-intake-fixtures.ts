// Test-only synthetic evidence for link intake process and skill contract tests. Hand-authored;
// never derived from CLI output, and never an approved route.
export const workLink = "https://app.work.example.invalid/board/9?view=work-secret";
export const workParts = ["work.example.invalid", "board", "work-secret"] as const;

// A hand-written rule source whose single work route is synthetic. It passes the matcher but
// not the approved fixture inventory, so the checkout build refuses it.
export const syntheticRules = `${JSON.stringify({
  schemaVersion: 1,
  rules: [
    {
      id: "WORK-SUFFIX-01",
      kind: "host-suffix",
      hostSuffix: "work.example.invalid",
      destinationRole: "work-profile",
    },
    { id: "FALLBACK-01", kind: "fallback", destinationRole: "personal-profile" },
  ],
})}\n`;
