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

// --- Add Work Link ------------------------------------------------------------------------------
// The add view shows the reviewed host, path and examples by design, so these use their own
// `.invalid` host. The query, fragment and CLI free-text canaries above must still never render.

export const NEIGHBOUR_HANDLE = "1c6e8d2f-3e4b-4c7d-9e0f-1a2b3c4d5e6f";
export const CANDIDATE = "cd".repeat(32);
export const ADD_WORK_LINK = "https://add-canary.invalid/team-add/board-add/5?token=query-canary#frag-canary";
export const ADD_PERSONAL_LINK = "https://add-canary.invalid/team-add/personal-add";
export const ADD_INCLUDED = "https://add-canary.invalid/team-add/board-add/5";
export const ADD_BOUNDARY = "https://add-canary.invalid/team-add/board-add-personal-neighbour";

export function rulesOk(data: Data): string {
  return JSON.stringify({ schemaVersion: 1, status: "ok", data });
}

export function rulesError(code: string): string {
  return JSON.stringify({
    schemaVersion: 1,
    status: "error",
    code,
    path: "$.cli-free-text-canary",
    repairQuestion: "cli-free-text-canary https://work-canary.invalid/",
  });
}

export function suggestionData(overrides: Data = {}): Data {
  return {
    kind: "url-prefix",
    queryIgnored: true,
    destinationRole: "work-profile",
    pathDepth: 3,
    maxPathDepth: 3,
    revision: REVISION,
    suggestedId: "SHARED-PATH-12",
    destinationProfile: "Monash",
    scope: { host: "add-canary.invalid", pathPrefix: "/team-add/board-add/5" },
    examples: { boundary: "https://add-canary.invalid/team-add/board-add/5-personal-neighbour" },
    ...overrides,
  };
}

export function candidateData(overrides: Data = {}, examples: Data = {}): Data {
  return {
    kind: "url-prefix",
    queryIgnored: true,
    id: "SHARED-PATH-12",
    destinationRole: "work-profile",
    pathDepth: 2,
    maxPathDepth: 3,
    change: "new",
    revision: REVISION,
    fixtureRevision: "ef".repeat(32),
    candidateRevision: CANDIDATE,
    fixtureBinding: { positive: { list: "positives", expectedRuleId: "SHARED-PATH-12" } },
    checkout: {
      kind: "linked-worktree",
      folder: "rules-task",
      branch: "task/add-work-link",
      uncommittedFiles: 1,
      sourceFilesUncommitted: false,
    },
    destinationProfile: "Monash",
    scope: { host: "add-canary.invalid", pathPrefix: "/team-add/board-add" },
    examples: { included: ADD_INCLUDED, excluded: ADD_PERSONAL_LINK, boundary: ADD_BOUNDARY, ...examples },
    ...overrides,
  };
}
