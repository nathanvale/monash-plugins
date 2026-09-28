// Pure core of Check Copied Link. It has no Raycast import, so tests drive it directly.
//
// Redaction rule: the view model is built by allowlisting values, not keys. Every rendered value
// is either a known enum member, a value matching a narrow pattern (handle, rule ID, revision),
// or a sentence owned by this file. CLI free text (nextAction, repairAction) is never rendered.

const EXPECTED_ROLE = "work-profile";
const MAX_LINK_BYTES = 65_536;

export type Handle = string & { readonly __handle: true };

const handlePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ruleIdPattern = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
const revisionPattern = /^[a-f0-9]{64}$/;
const codePattern = /^[a-z][a-z0-9-]{0,63}$/;
const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

// --- Clipboard ---------------------------------------------------------------------------------

export type ClipboardRefusal =
  | "empty-link"
  | "not-a-single-link"
  | "malformed-link"
  | "unsupported-scheme"
  | "embedded-credentials"
  | "link-too-large";

export type ClipboardCheck = Readonly<{ kind: "link"; text: string } | { kind: "refused"; code: ClipboardRefusal }>;

// Gate before any process sees the clipboard: only one http(s) link without credentials leaves
// this function. A copied password or note is refused here and never reaches the CLI.
export function checkClipboardText(text: string | undefined): ClipboardCheck {
  const trimmed = (text ?? "").trim();
  if (trimmed === "") return { kind: "refused", code: "empty-link" };
  if (new TextEncoder().encode(trimmed).byteLength > MAX_LINK_BYTES) {
    return { kind: "refused", code: "link-too-large" };
  }
  if (/\s/.test(trimmed)) return { kind: "refused", code: "not-a-single-link" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { kind: "refused", code: "malformed-link" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { kind: "refused", code: "unsupported-scheme" };
  }
  if (url.username !== "" || url.password !== "") return { kind: "refused", code: "embedded-credentials" };
  return { kind: "link", text: trimmed };
}

// --- Command table -----------------------------------------------------------------------------

export type LinkCommand = "capture" | "diagnose" | "discard";

export type CliCall = Readonly<{ command: LinkCommand; args: readonly string[]; stdin: string | null }>;

const scriptPrefix = ["--silent", "run", "link", "--"] as const;

// The only three process shapes this extension can start. The link travels on stdin only.
export function captureCall(link: string): CliCall {
  return {
    command: "capture",
    args: [...scriptPrefix, "capture", "--url", "-", "--expect", EXPECTED_ROLE, "--json"],
    stdin: link,
  };
}

export function handleCall(command: "diagnose" | "discard", handle: Handle): CliCall {
  return { command, args: [...scriptPrefix, command, handle, "--json"], stdin: null };
}

// --- Runner seam -------------------------------------------------------------------------------

export type RunOutcome = Readonly<
  | { kind: "exited"; exitCode: number; stdout: string }
  | { kind: "timed-out" }
  | { kind: "spawn-failed" }
  | { kind: "output-too-large" }
  | { kind: "settings-invalid" }
>;

export type LinkCliRunner = (call: CliCall) => Promise<RunOutcome>;

// --- Envelope parsing --------------------------------------------------------------------------

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function member<T extends string>(value: unknown, allowed: readonly T[]): T | "unrecognized" {
  return allowed.find((item) => item === value) ?? "unrecognized";
}

function matching(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

const roles = ["work-profile", "personal-profile"] as const;
const findings = [
  "source-missing-work-route",
  "source-routes-to-work",
  "install-absent",
  "install-differs-from-source",
  "source-and-install-agree",
  "install-identity-unknown",
  "source-rules-invalid",
  "source-rejects-link",
] as const;
type Finding = (typeof findings)[number] | "unrecognized";

type Diagnosis = Readonly<{
  handle: Handle;
  expected: string;
  expiresAt: string | null;
  queryOrFragmentDropped: boolean | null;
  sourceState: string;
  revision: string | null;
  outcome: string;
  destinationRole: string;
  matchedRuleId: string | null;
  evidence: string;
  rejectReason: string;
  targetState: string;
  bytesMatch: boolean | null;
  finickyReload: string;
  visibleRoute: string;
  finding: Finding;
}>;

export type CliResult = Readonly<
  | { kind: "diagnosis"; diagnosis: Diagnosis }
  | { kind: "discarded"; state: "discarded" | "absent" | "unrecognized" }
  | { kind: "refused"; causeCode: string | null; exitCode: number }
  | { kind: "unreadable" }
>;

function asHandle(value: unknown): Handle | null {
  return matching(value, handlePattern) as Handle | null;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function diagnosisFrom(data: Json): Diagnosis | null {
  const handle = asHandle(data.handle);
  const source = record(data.source);
  const installed = record(data.installed);
  if (handle === null || source === null || installed === null) return null;
  return {
    handle,
    expected: member(data.expected, roles),
    expiresAt: matching(data.expiresAt, isoPattern),
    queryOrFragmentDropped: flag(data.queryOrFragmentDropped),
    sourceState: member(source.state, ["evaluated", "invalid"]),
    revision: matching(source.revision, revisionPattern),
    outcome: member(source.outcome, ["route", "reject"]),
    destinationRole: member(source.destinationRole, roles),
    matchedRuleId: matching(source.matchedRuleId, ruleIdPattern),
    evidence: member(source.evidence, ["url", "opener", "fallback"]),
    rejectReason: member(source.reason, [
      "malformed-url",
      "unsupported-scheme",
      "embedded-credentials",
      "invalid-rule-set",
      "recursion",
    ]),
    targetState: member(installed.targetState, ["present", "absent", "unreadable"]),
    bytesMatch: flag(installed.bytesMatchCheckoutBuild),
    finickyReload: member(data.finickyReload, ["unverified", "verified"]),
    visibleRoute: member(data.visibleRoute, ["unverified", "verified"]),
    finding: member(data.finding, findings),
  };
}

function successResult(command: LinkCommand, data: Json | null): CliResult {
  if (data === null) return { kind: "unreadable" };
  if (command === "discard") {
    return asHandle(data.handle) === null
      ? { kind: "unreadable" }
      : { kind: "discarded", state: member(data.state, ["discarded", "absent"]) };
  }
  const diagnosis = diagnosisFrom(data);
  return diagnosis === null ? { kind: "unreadable" } : { kind: "diagnosis", diagnosis };
}

export function parseEnvelope(command: LinkCommand, stdout: string): CliResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { kind: "unreadable" };
  }
  const result = record(record(parsed)?.result);
  if (result === null) return { kind: "unreadable" };
  if (result.outcome === "success") return successResult(command, record(result.data));
  if (result.outcome === "refused" || result.outcome === "failed") {
    const exitCode = typeof result.exitCode === "number" ? result.exitCode : -1;
    return { kind: "refused", causeCode: matching(result.causeCode, codePattern), exitCode };
  }
  return { kind: "unreadable" };
}

// --- View model --------------------------------------------------------------------------------

export type Row = Readonly<{ label: string; value: string }>;

export type ViewModel = Readonly<{
  status: "loading" | "empty" | "refused" | "error" | "diagnosis" | "discarded";
  title: string;
  message: string;
  nextAction: string;
  rows: readonly Row[];
  handle: Handle | null;
}>;

export const loadingView: ViewModel = {
  status: "loading",
  title: "Checking copied link",
  message: "The link is being handed to the Finicky link CLI.",
  nextAction: "Wait for the diagnosis.",
  rows: [],
  handle: null,
};

const terminal = "Continue in your own terminal with the Finicky rules skill.";

const findingText: Readonly<Record<Finding, Readonly<{ title: string; nextAction: string }>>> = {
  "source-missing-work-route": {
    title: "No work route in source",
    nextAction: `No source rule sends this link to work. ${terminal} Propose the route there with the handle; exact scope and approval stay in the terminal.`,
  },
  "source-routes-to-work": {
    title: "Source routes this link to work",
    nextAction: `A source rule sends this link to work. ${terminal} Inspect the matched rule before any update or removal.`,
  },
  "install-absent": {
    title: "No bundle installed",
    nextAction: `Source routes this link as expected, but nothing is installed. ${terminal} Install stays a reviewed step there.`,
  },
  "install-differs-from-source": {
    title: "Installed bundle differs from source",
    nextAction: `Source routes this link as expected, but the installed bundle is not this checkout's build. ${terminal} Preview and approve the install there.`,
  },
  "source-and-install-agree": {
    title: "Source and install agree",
    nextAction:
      "Source and installed bytes agree. Finicky reload and the visible Chrome route are unverified; confirm Finicky is running, then click the link yourself.",
  },
  "install-identity-unknown": {
    title: "Installed bundle cannot be compared",
    nextAction: `The checkout build or installed target could not be compared. ${terminal} Inspect the install state there.`,
  },
  "source-rules-invalid": {
    title: "Rule source is invalid",
    nextAction: `The rule source failed validation. ${terminal} Repair the rules before any other step.`,
  },
  "source-rejects-link": {
    title: "Source rules reject this link",
    nextAction:
      "The rules refuse this link without opening a browser. Copy the intended link and run the command again.",
  },
  unrecognized: {
    title: "Unrecognized finding",
    nextAction: `This extension does not know the CLI's finding. ${terminal}`,
  },
};

// Numeric parts only, so the text does not depend on the runtime's ICU month names.
const melbourneParts = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Melbourne",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function melbourneTime(iso: string): string {
  const part = (type: string) => melbourneParts.formatToParts(new Date(iso)).find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")} Melbourne`;
}

function yesNo(value: boolean | null): string {
  if (value === null) return "not applicable";
  return value ? "yes" : "no";
}

function sourceOutcome(d: Diagnosis): string {
  if (d.outcome === "route") return `route to ${d.destinationRole} (${d.evidence})`;
  if (d.outcome === "reject") return `reject (${d.rejectReason})`;
  return "unrecognized";
}

function diagnosisRows(d: Diagnosis): Row[] {
  return [
    { label: "Handle", value: d.handle.slice(0, 8) },
    { label: "Expected route", value: d.expected },
    { label: "Source rules", value: d.sourceState },
    { label: "Source revision", value: d.revision === null ? "unrecognized" : d.revision.slice(0, 12) },
    { label: "Source outcome", value: sourceOutcome(d) },
    { label: "Matched rule", value: d.matchedRuleId ?? "none" },
    { label: "Installed target", value: d.targetState },
    { label: "Matches checkout build", value: yesNo(d.bytesMatch) },
    { label: "Finicky reload", value: d.finickyReload },
    { label: "Visible route", value: d.visibleRoute },
    { label: "Query or fragment dropped", value: yesNo(d.queryOrFragmentDropped) },
    { label: "Finding", value: d.finding },
    {
      label: "Record expires",
      value: d.expiresAt === null ? "unrecognized" : melbourneTime(d.expiresAt),
    },
  ];
}

function diagnosisView(d: Diagnosis): ViewModel {
  const text = findingText[d.finding];
  return {
    status: "diagnosis",
    title: text.title,
    message: "Diagnosis from the Finicky link CLI. The link itself is never shown.",
    nextAction: text.nextAction,
    rows: diagnosisRows(d),
    handle: d.handle,
  };
}

const clipboardText: Readonly<Record<ClipboardRefusal, string>> = {
  "empty-link": "The clipboard holds no text.",
  "not-a-single-link": "The clipboard holds more than one item or includes spaces.",
  "malformed-link": "The clipboard text is not a link.",
  "unsupported-scheme": "Only http and https links can be routed by Finicky.",
  "embedded-credentials": "The link carries a user name or password, so it was not handed on.",
  "link-too-large": "The clipboard text is too large to be one link.",
};

function emptyView(code: ClipboardRefusal): ViewModel {
  return {
    status: "empty",
    title: "No single link copied",
    message: `${clipboardText[code]} Nothing was stored or sent.`,
    nextAction: "Copy exactly one http(s) link, then run Check Copied Link again.",
    rows: [{ label: "Reason", value: code }],
    handle: null,
  };
}

const refusalNext: Readonly<Record<string, string>> = {
  "too-many-links": `Too many captured links are live. ${terminal} Discard finished handles or wait for expiry.`,
  "unsafe-state-dir": `The link state folder is not owner-only. ${terminal} Repair its permissions there.`,
  "unsafe-link-record": `A link record is not owner-only. ${terminal} Repair its permissions there.`,
  "source-changed": "The rule source changed during diagnosis. Run the check again.",
  "source-missing": `The rule source is missing. ${terminal}`,
};

function refusalView(causeCode: string | null, exitCode: number, handle: Handle | null): ViewModel {
  const recopy = "Copy the link again, then run Check Copied Link again.";
  const next =
    (causeCode === null ? undefined : refusalNext[causeCode]) ??
    (exitCode === 2 || exitCode === 3 ? recopy : `${terminal} Inspect the refusal there.`);
  return {
    status: "refused",
    title: "The link CLI refused",
    message: "The Finicky link CLI refused this step.",
    nextAction: next,
    rows: [
      { label: "Cause", value: causeCode ?? "unrecognized" },
      { label: "Exit code", value: String(exitCode) },
    ],
    handle,
  };
}

type ErrorCode = "clipboard-unreadable" | "cli-unreadable" | "cli-timed-out" | "cli-unavailable" | "settings-invalid";

const errorText: Readonly<Record<ErrorCode, Readonly<{ message: string; nextAction: string }>>> = {
  "clipboard-unreadable": {
    message: "Raycast could not read the clipboard.",
    nextAction: "Copy the link again, then run Check Copied Link again.",
  },
  "cli-unreadable": {
    message: "The link CLI answered with output this extension does not understand.",
    nextAction: `${terminal} Run the link check there.`,
  },
  "cli-timed-out": {
    message: "The link CLI did not finish in time and was stopped.",
    nextAction: "Run the check again; if it repeats, run the link check in your own terminal.",
  },
  "cli-unavailable": {
    message: "The link CLI could not be started.",
    nextAction: "Check the Bun Executable and monash-tools Package Folder preferences.",
  },
  "settings-invalid": {
    message: "The extension preferences are not absolute paths.",
    nextAction: "Set absolute paths for the Bun Executable and monash-tools Package Folder preferences.",
  },
};

function errorView(code: ErrorCode, handle: Handle | null): ViewModel {
  return {
    status: "error",
    title: "Check could not finish",
    message: errorText[code].message,
    nextAction: errorText[code].nextAction,
    rows: [{ label: "Error", value: code }],
    handle,
  };
}

function discardedView(state: string): ViewModel {
  return {
    status: "discarded",
    title: state === "absent" ? "Link was already gone" : "Link discarded",
    message: "The captured link record is deleted.",
    nextAction: "Copy the link again if you still need it.",
    rows: [{ label: "Record", value: state }],
    handle: null,
  };
}

function outcomeError(outcome: RunOutcome): ErrorCode {
  if (outcome.kind === "timed-out") return "cli-timed-out";
  if (outcome.kind === "settings-invalid") return "settings-invalid";
  if (outcome.kind === "spawn-failed") return "cli-unavailable";
  return "cli-unreadable";
}

async function runToView(run: LinkCliRunner, call: CliCall, handle: Handle | null): Promise<ViewModel> {
  let outcome: RunOutcome;
  try {
    outcome = await run(call);
  } catch {
    return errorView("cli-unavailable", handle);
  }
  if (outcome.kind !== "exited") return errorView(outcomeError(outcome), handle);
  const result = parseEnvelope(call.command, outcome.stdout);
  // A success envelope counts only with a zero exit; anything else is unexplained output.
  const succeeded = result.kind === "diagnosis" || result.kind === "discarded";
  if (succeeded && outcome.exitCode !== 0) return errorView("cli-unreadable", handle);
  if (result.kind === "diagnosis") return diagnosisView(result.diagnosis);
  if (result.kind === "discarded") return discardedView(result.state);
  if (result.kind === "refused") return refusalView(result.causeCode, outcome.exitCode, handle);
  return errorView("cli-unreadable", handle);
}

// --- Journey -----------------------------------------------------------------------------------

export type CheckDeps = Readonly<{ readClipboard: () => Promise<string | undefined>; run: LinkCliRunner }>;

// Reads the clipboard exactly once. Never rejects, so Raycast never sees an unhandled error.
export async function checkCopiedLink(deps: CheckDeps): Promise<ViewModel> {
  let text: string | undefined;
  try {
    text = await deps.readClipboard();
  } catch {
    return errorView("clipboard-unreadable", null);
  }
  const check = checkClipboardText(text);
  if (check.kind === "refused") return emptyView(check.code);
  return runToView(deps.run, captureCall(check.text), null);
}

export function rediagnoseLink(run: LinkCliRunner, handle: Handle): Promise<ViewModel> {
  return runToView(run, handleCall("diagnose", handle), handle);
}

export function discardLink(run: LinkCliRunner, handle: Handle): Promise<ViewModel> {
  return runToView(run, handleCall("discard", handle), handle);
}
