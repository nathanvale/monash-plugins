// Synthetic envelopes shaped like the merged link CLI's Contract Core 2.0 output. They are the
// single owner of test data for this extension; the controller tests and the fake CLI import them.
// Every private-looking value is a canary under the reserved `.invalid` TLD.

export const HANDLE = "0b5f7c1e-2d3a-4b6c-8d9e-0f1a2b3c4d5e";
export const REVISION = "ab".repeat(32);
export const SYNTHETIC_LINK = "https://work-canary.invalid/private-path-canary/doc?token=query-canary#frag-canary";

// Strings that must never reach a view model, whichever field carries them.
export const CANARIES = [
  "work-canary.invalid",
  "private-path-canary",
  "query-canary",
  "frag-canary",
  "cli-free-text-canary",
  "stderr-canary",
] as const;

type Data = Record<string, unknown>;

export function diagnosisData(overrides: Data = {}, source: Data = {}, installed: Data = {}): Data {
  return {
    handle: HANDLE,
    expected: "work-profile",
    expiresAt: "2026-09-29T07:30:00.000Z",
    queryOrFragmentDropped: true,
    source: {
      state: "evaluated",
      revision: REVISION,
      cause: null,
      opener: "not-evaluated",
      outcome: "route",
      destinationRole: "personal-profile",
      matchedRuleId: "TEST-FALLBACK-01",
      evidence: "fallback",
      ...source,
    },
    installed: {
      checkoutBuildHash: "cd".repeat(32),
      checkoutBuildRefusal: null,
      targetState: "present",
      targetHash: "ef".repeat(32),
      bytesMatchCheckoutBuild: false,
      ...installed,
    },
    finickyReload: "unverified",
    visibleRoute: "unverified",
    finding: "source-missing-work-route",
    defaultsSource: "home",
    nextAction: "run rules propose cli-free-text-canary https://work-canary.invalid/private-path-canary",
    ...overrides,
  };
}

function envelope(command: string, result: Data): string {
  return JSON.stringify({
    envelopeVersion: 2,
    contractVersion: "2.0.0",
    message: `${command} completed`,
    availablePaths: ["link-intake.capture", "link-intake.diagnose", "link-intake.discard"],
    result: { runId: "11111111-2222-4333-8444-555555555555", commandIdentity: `link-intake.${command}`, ...result },
  });
}

export function successEnvelope(command: string, data: Data): string {
  return envelope(command, {
    outcome: "success",
    effectClass: command === "diagnose" ? "inspect" : "external",
    transactionState: command === "diagnose" ? "unchanged" : "completed",
    causeCode: command === "diagnose" ? "SUCCESS_UNCHANGED" : "SUCCESS_COMPLETED",
    failureClass: null,
    exitCode: 0,
    data,
    retryable: false,
    repairAction: null,
    effects: { completed: [], remaining: [], uncertain: [], inventoryComplete: true },
    nextAction: "cli-free-text-canary",
  });
}

export function refusalEnvelope(
  command: string,
  causeCode: unknown,
  exitCode: number,
  outcome: "refused" | "failed" = "refused",
): string {
  return envelope(command, {
    outcome,
    effectClass: "inspect",
    transactionState: "unchanged",
    causeCode,
    failureClass: exitCode === 1 ? "internal" : exitCode === 2 ? "usage" : "domain",
    exitCode,
    data: null,
    retryable: false,
    repairAction: "cli-free-text-canary https://work-canary.invalid/",
    effects: { completed: [], remaining: [], uncertain: [], inventoryComplete: true },
    nextAction: "cli-free-text-canary",
  });
}
