// Pure core of Check Copied Link. It has no Raycast import, so tests drive it directly.
//
// Redaction rule: the view model is built by allowlisting values, not keys. Every rendered value
// is either a known enum member (including the refusal cause code), a value matching a narrow
// pattern (handle, rule ID, revision, expiry), or a sentence owned by this file. CLI free text
// (nextAction, repairAction) is never rendered.

const EXPECTED_ROLE = "work-profile";
const MAX_LINK_BYTES = 65_536;

export type Handle = string & { readonly __handle: true };

const handlePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ruleIdPattern = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
const revisionPattern = /^[a-f0-9]{64}$/;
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

// What the runner needs. Only a call that asks for it gets its stderr read; the link CLI's never is.
export type ProcessCall = Readonly<{ args: readonly string[]; stdin: string | null; captureStderr?: true }>;

export type CliCall = ProcessCall & Readonly<{ command: LinkCommand }>;

const scriptPrefix = ["--silent", "run", "link", "--"] as const;

export type LinkRole = (typeof roles)[number];

// The only three link process shapes this extension can start. The link travels on stdin only.
// Add Work Link also captures the personal neighbour, with the personal-profile expectation.
export function captureCall(link: string, expected: LinkRole = EXPECTED_ROLE): CliCall {
  return {
    command: "capture",
    args: [...scriptPrefix, "capture", "--url", "-", "--expect", expected, "--json"],
    stdin: link,
  };
}

export function handleCall(command: "diagnose" | "discard", handle: Handle): CliCall {
  return { command, args: [...scriptPrefix, command, handle, "--json"], stdin: null };
}

// --- Runner seam -------------------------------------------------------------------------------

export type RunOutcome = Readonly<
  | { kind: "exited"; exitCode: number; stdout: string; stderr?: string }
  | { kind: "timed-out" }
  | { kind: "spawn-failed" }
  | { kind: "output-too-large" }
  | { kind: "settings-invalid" }
>;

export type ProcessRunner = (call: ProcessCall) => Promise<RunOutcome>;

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
// Where the CLI resolved its default Finicky target: the normal home, or MONASH_TOOLS_HOME.
const defaultsSources = ["home", "override"] as const;
type DefaultsSource = (typeof defaultsSources)[number] | "unrecognized";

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
  defaultsSource: DefaultsSource;
}>;

export type CliResult = Readonly<
  | { kind: "diagnosis"; diagnosis: Diagnosis }
  | { kind: "discarded"; handle: Handle; state: "discarded" | "absent" }
  | { kind: "refused"; causeCode: CauseCode | "unrecognized"; exitCode: number }
  | { kind: "unreadable" }
>;

function asHandle(value: unknown): Handle | null {
  return matching(value, handlePattern) as Handle | null;
}

// A pattern match alone would let an impossible date such as month 13 reach the formatter and throw.
function expiry(value: unknown): string | null {
  const iso = matching(value, isoPattern);
  if (iso === null) return null;
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === iso.slice(0, 19) ? iso : null;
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
    expiresAt: expiry(data.expiresAt),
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
    defaultsSource: member(data.defaultsSource, defaultsSources),
  };
}

function successResult(command: LinkCommand, data: Json | null): CliResult {
  if (data === null) return { kind: "unreadable" };
  if (command === "discard") {
    const handle = asHandle(data.handle);
    const state = member(data.state, ["discarded", "absent"]);
    // An unknown state is not evidence that anything was deleted.
    return handle === null || state === "unrecognized" ? { kind: "unreadable" } : { kind: "discarded", handle, state };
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
    return { kind: "refused", causeCode: member(result.causeCode, causeCodes), exitCode };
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

// Only the normal home target is the one Finicky reads, so any other location qualifies the
// heading and the installed-target value, and can never render as the bare normal-home state.
const targetLocation: Readonly<
  Record<DefaultsSource, Readonly<{ label: string; heading: string | null; caution: string | null }>>
> = {
  home: { label: "normal home", heading: null, caution: null },
  override: {
    label: "alternate tools home",
    heading: "alternate tools home",
    caution:
      "MONASH_TOOLS_HOME points the CLI at an alternate tools home, so the install rows describe that target, not the normal home target Finicky reads.",
  },
  unrecognized: {
    label: "unrecognized",
    heading: "target location unrecognized",
    caution:
      "The CLI did not say which Finicky target it checked, so the install rows may not describe the normal home target.",
  },
};

function installedTarget(d: Diagnosis): string {
  return d.defaultsSource === "home" ? d.targetState : `${d.targetState} (${targetLocation[d.defaultsSource].label})`;
}

function diagnosisRows(d: Diagnosis): Row[] {
  return [
    { label: "Handle", value: d.handle.slice(0, 8) },
    { label: "Expected route", value: d.expected },
    { label: "Source rules", value: d.sourceState },
    { label: "Source revision", value: d.revision === null ? "unrecognized" : d.revision.slice(0, 12) },
    { label: "Source outcome", value: sourceOutcome(d) },
    { label: "Matched rule", value: d.matchedRuleId ?? "none" },
    { label: "Target location", value: targetLocation[d.defaultsSource].label },
    { label: "Installed target", value: installedTarget(d) },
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
  const { heading, caution } = targetLocation[d.defaultsSource];
  return {
    status: "diagnosis",
    title: heading === null ? text.title : `${text.title} (${heading})`,
    message: "Diagnosis from the Finicky link CLI. The link itself is never shown.",
    nextAction: caution === null ? text.nextAction : `${caution} ${text.nextAction}`,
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

const recapture = "Copy the link again, then run Check Copied Link again.";
const drift = `The extension and the link CLI disagree on the command shape, so copying again will not help. ${terminal} Compare the extension with \`link --help\` there.`;
const recopy = `Nothing was stored. ${recapture}`;

// Every cause code the link CLI's refusal table names, with this extension's next action. A code
// outside this table renders as `unrecognized`. `handleDead` marks refusals after which the CLI no
// longer holds a record for the handle, so the view drops it and offers no handle action.
const refusals = {
  "invalid-usage": { next: drift, handleDead: false },
  "invalid-handle": { next: drift, handleDead: true },
  "invalid-expectation": { next: drift, handleDead: false },
  "invalid-state-dir": { next: drift, handleDead: false },
  "invalid-path": { next: drift, handleDead: false },
  "empty-link": { next: recopy, handleDead: false },
  "not-a-single-link": { next: recopy, handleDead: false },
  "malformed-link": { next: recopy, handleDead: false },
  "link-too-large": { next: recopy, handleDead: false },
  "unsupported-scheme": { next: "Nothing was stored. Finicky routes only http and https links.", handleDead: false },
  "embedded-credentials": {
    next: "Nothing was stored. Copy the link without its user name or password part, then run the check again.",
    handleDead: false,
  },
  "link-missing": { next: `This handle was discarded or never existed. ${recapture}`, handleDead: true },
  "link-expired": { next: `The handle expired and the CLI deleted its record. ${recapture}`, handleDead: true },
  "link-corrupt": { next: `The CLI deleted an unreadable record. ${recapture}`, handleDead: true },
  "unsafe-link-record": {
    next: `The record was not owner-only, so the CLI deleted it unread. ${recapture}`,
    handleDead: true,
  },
  "too-many-links": {
    next: `Too many captured links are live. ${terminal} List live handles and discard finished ones, then run the check again.`,
    handleDead: false,
  },
  "unsafe-state-dir": {
    next: `The link state folder is not owner-only. ${terminal} Restrict it to the owner (mode 700), then run the check again.`,
    handleDead: false,
  },
  // The CLI refuses before any read or write, so a handle still names its record.
  "unsafe-tools-home": {
    next: `MONASH_TOOLS_HOME is set but is not a private folder, so the CLI read and wrote nothing. Point it at an absolute folder you own with mode 700, or unset it where Raycast starts, then run the check again.`,
    handleDead: false,
  },
  "source-missing": {
    next: `The rule source is missing. ${terminal} Restore it, then run the check again.`,
    handleDead: false,
  },
  "source-changed": { next: "The rule source changed during diagnosis. Run the check again.", handleDead: false },
  "query-dependent-decision": {
    next: `Nothing was stored. The rule matcher now reads the link's query or fragment, so a recapture repeats this refusal. ${terminal} Report it there before checking again.`,
    handleDead: false,
  },
  "internal-error": {
    next: `The link CLI failed internally. ${terminal} Run the link check there and report a repeat failure.`,
    handleDead: false,
  },
} as const satisfies Readonly<Record<string, Readonly<{ next: string; handleDead: boolean }>>>;

export type CauseCode = keyof typeof refusals;
export const causeCodes = Object.keys(refusals) as readonly CauseCode[];

function refusalView(causeCode: CauseCode | "unrecognized", exitCode: number, handle: Handle | null): ViewModel {
  const known = causeCode === "unrecognized" ? null : refusals[causeCode];
  return {
    status: "refused",
    title: "The link CLI refused",
    message: "The Finicky link CLI refused this step.",
    nextAction: known?.next ?? `${terminal} Inspect the refusal there.`,
    rows: [
      { label: "Cause", value: causeCode },
      { label: "Exit code", value: String(exitCode) },
    ],
    handle: known?.handleDead ? null : handle,
  };
}

type ErrorCode =
  | "clipboard-unreadable"
  | "cli-unreadable"
  | "cli-timed-out"
  | "cli-unavailable"
  | "settings-invalid"
  | "extension-failed";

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
  "extension-failed": {
    message: "This extension failed while preparing the view.",
    nextAction: `${terminal} Run the link check there.`,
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

function discardedView(state: "discarded" | "absent"): ViewModel {
  return {
    status: "discarded",
    title: state === "absent" ? "Link was already gone" : "Link discarded",
    message:
      state === "absent"
        ? "The CLI held no record for this handle; it had expired or was already discarded."
        : "The CLI deleted the captured link record.",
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
  // A success envelope counts only with a zero exit and, for a handle step, the requested handle;
  // anything else is unexplained output.
  if (result.kind === "diagnosis" || result.kind === "discarded") {
    const answered = result.kind === "diagnosis" ? result.diagnosis.handle : result.handle;
    if (outcome.exitCode !== 0 || (handle !== null && answered !== handle)) return errorView("cli-unreadable", handle);
  }
  if (result.kind === "diagnosis") return diagnosisView(result.diagnosis);
  if (result.kind === "discarded") return discardedView(result.state);
  if (result.kind === "refused") return refusalView(result.causeCode, outcome.exitCode, handle);
  return errorView("cli-unreadable", handle);
}

// --- Journey -----------------------------------------------------------------------------------

export type CheckDeps = Readonly<{ readClipboard: () => Promise<string | undefined>; run: LinkCliRunner }>;

// The fallback for a step that throws anywhere. The component also uses it for a rejected promise.
export function failedView(handle: Handle | null): ViewModel {
  return errorView("extension-failed", handle);
}

// Every journey entry point settles to a view, so Raycast never sees an unhandled rejection.
async function settled(step: () => Promise<ViewModel>, handle: Handle | null): Promise<ViewModel> {
  try {
    return await step();
  } catch {
    return failedView(handle);
  }
}

// Reads the clipboard exactly once.
export function checkCopiedLink(deps: CheckDeps): Promise<ViewModel> {
  return settled(async () => {
    let text: string | undefined;
    try {
      text = await deps.readClipboard();
    } catch {
      return errorView("clipboard-unreadable", null);
    }
    const check = checkClipboardText(text);
    if (check.kind === "refused") return emptyView(check.code);
    return runToView(deps.run, captureCall(check.text), null);
  }, null);
}

export function rediagnoseLink(run: LinkCliRunner, handle: Handle): Promise<ViewModel> {
  return settled(() => runToView(run, handleCall("diagnose", handle), handle), handle);
}

export function discardLink(run: LinkCliRunner, handle: Handle): Promise<ViewModel> {
  return settled(() => runToView(run, handleCall("discard", handle), handle), handle);
}
