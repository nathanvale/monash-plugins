// Pure core of Add Work Link. It has no Raycast import, so tests drive it directly.
//
// The journey: read the copied work link once, capture it, ask for a personal neighbour and a path
// scope, show the exact reviewed change, then write it only after Nathan confirms. Every step goes
// through the link and rules CLIs; this file never writes a rule or fixture itself.
//
// Unlike Check Copied Link, this view shows the proposed host, path prefix and example links,
// because reviewing exact scope is the point. Each such value must pass a narrow pattern first,
// and an example with a query or fragment is refused. Anything else the CLIs send, including
// their free text, is never rendered.
import {
  captureCall,
  checkClipboardText,
  type ClipboardRefusal,
  type Handle,
  handleCall,
  parseEnvelope,
  type ProcessCall,
  type ProcessRunner,
  type Row,
  type RunOutcome,
} from "./link-check";

// --- Calls -------------------------------------------------------------------------------------

const rulesPrefix = ["--silent", "run", "rules", "--"] as const;

// The rules CLI writes its refusal envelope to stderr, so these calls read it.
function rulesCall(args: readonly string[]): ProcessCall {
  return { args: [...rulesPrefix, ...args, "--json"], stdin: null, captureStderr: true };
}

export type AddRequest = Readonly<{ work: Handle; neighbour: Handle; id: string; pathDepth: number }>;

function linkedArgs(request: AddRequest): string[] {
  return [
    "--url-handle",
    request.work,
    "--negative-handle",
    request.neighbour,
    "--id",
    request.id,
    "--path-depth",
    String(request.pathDepth),
  ];
}

export function suggestCall(work: Handle): ProcessCall {
  return rulesCall(["propose", "--url-handle", work, "--reveal-scope"]);
}

export function proposeCall(request: AddRequest): ProcessCall {
  return rulesCall(["propose", ...linkedArgs(request), "--reveal-scope"]);
}

export function writeCall(request: AddRequest, revision: string, candidateRevision: string): ProcessCall {
  return rulesCall([
    "add",
    ...linkedArgs(request),
    "--if-revision",
    revision,
    "--if-result",
    candidateRevision,
    "--reviewed-scope",
  ]);
}

export const recoverCall: ProcessCall = rulesCall(["recover"]);

// --- Value gates -------------------------------------------------------------------------------

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function matching(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

const hostPattern = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
// Path characters only: no query, fragment, whitespace or Markdown code fence.
const pathPattern = /^\/[A-Za-z0-9\-._~%!$&'()*+,;=:@/]{0,2047}$/;
const ruleIdPattern = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
const revisionPattern = /^[a-f0-9]{64}$/;
const profilePattern = /^[\w .@-]{1,64}$/;
const branchPattern = /^[A-Za-z0-9._/-]{1,120}$/;
const folderPattern = /^[A-Za-z0-9._-]{1,120}$/;

// An example is shown only as origin and path, with nothing a query or fragment could carry.
function example(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const safe = url.protocol === "https:" || url.protocol === "http:";
  const plain = url.username === "" && url.password === "" && url.search === "" && url.hash === "";
  const path = matching(url.pathname, pathPattern);
  return safe && plain && path !== null && value === `${url.origin}${url.pathname}` ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function depth(value: unknown): number | null {
  const n = count(value);
  return n !== null && n >= 1 && n <= 64 ? n : null;
}

// --- Rules envelopes ---------------------------------------------------------------------------

// Every refusal code the rules CLI can give this journey, with a plain next step. A code outside
// this table renders as `unrecognized`. `form` sends Nathan back to choose a different neighbour or
// scope; `recover` offers the recovery action; `again` offers a fresh review.
type Repair = Readonly<{ next: string; then?: "form" | "recover" | "again" }>;

const terminal = "Continue in your own terminal with the Finicky rules skill.";
const drift = `The extension and the rules CLI disagree on the command shape. ${terminal}`;
const recopy = "The captured link is gone. Copy the work link again, then run Add Work Link again.";
const unsafeCheckout =
  "The monash-tools Package Folder preference must name a linked git worktree on a task branch, because rule edits land there uncommitted.";

const rulesRepairs = {
  "invalid-usage": { next: drift },
  "invalid-handle": { next: recopy },
  "invalid-rules-file": { next: drift },
  "invalid-fixtures-file": { next: drift },
  "paired-files-required": { next: drift },
  "id-required": { next: drift },
  "result-required": { next: drift },
  "scope-review-required": { next: drift },
  "request-too-large": { next: drift },
  "invalid-state-dir": { next: drift },
  "link-missing": { next: recopy },
  "link-expired": { next: recopy },
  "link-corrupt": { next: recopy },
  "unsafe-link-record": { next: recopy },
  "unsafe-state-dir": {
    next: `The link state folder is not owner-only. ${terminal} Restrict it to mode 700, then try again.`,
  },
  "unsafe-tools-home": {
    next: "MONASH_TOOLS_HOME is set but is not a private folder. Point it at a folder you own with mode 700, or unset it where Raycast starts.",
  },
  "expectation-mismatch": { next: drift },
  "negative-expectation-mismatch": { next: drift },
  "negative-not-neighbour": {
    next: "Your personal example is on a different site. Use a page on the same site that should stay personal.",
    then: "form",
  },
  "negative-same-as-work-link": {
    next: "Your personal example is the work page itself. Use a different page on the same site that should stay personal.",
    then: "form",
  },
  "negative-fixture-not-independent": {
    next: "Your personal example is the rules CLI's own suggested boundary. Use a real page you know should stay personal.",
    then: "form",
  },
  "negative-fixture-regression": {
    next: "Your personal example falls inside this scope, so it would open in work. Keep more path segments or choose another example.",
    then: "form",
  },
  "path-depth-out-of-range": { next: "Choose one of the listed scopes.", then: "form" },
  "positive-fixture-regression": {
    next: `Another rule already decides this link first, so the new rule would not take effect. ${terminal}`,
  },
  "positive-fixture-inventory": { next: `The existing fixture evidence does not match the rules. ${terminal}` },
  "negative-fixture-inventory": { next: `The existing fixture evidence does not match the rules. ${terminal}` },
  "overlapping-match": {
    next: "This scope overlaps an existing work rule. Keep more path segments, or change the existing rule in your terminal.",
    then: "form",
  },
  "duplicate-match": { next: "An existing rule already has exactly this scope. Nothing needs adding." },
  "duplicate-id": { next: "Another rule took this ID since the review. Run Add Work Link again for a new ID." },
  "need-tenant-or-path-evidence": {
    next: `The link has no path, so it cannot be scoped to one work area. ${terminal}`,
  },
  "port-scope-unsupported": { next: `Links with a port cannot be scoped here. ${terminal}` },
  "invalid-url": { next: recopy },
  "stale-source-revision": { next: "The rule file changed since your review. Review the change again.", then: "again" },
  "candidate-changed": {
    next: "The rule or fixture files changed since your review. Review the change again.",
    then: "again",
  },
  "source-locked": { next: "Another rule edit is running. Wait a moment, then review again.", then: "again" },
  "fixture-write-interrupted": {
    next: "An earlier add was interrupted part way. Recover it first; recovery restores or confirms both files.",
    then: "recover",
  },
  "fixture-write-unrecognized": {
    next: `After an interrupted add, the rule files are in a state recovery does not recognise. Nothing more was changed. ${terminal} Compare both files with git there.`,
  },
  "invalid-fixture-additions": { next: `The fixture additions file is not valid. ${terminal} Restore it from git.` },
  "invalid-json": { next: `The rule file is not valid JSON. ${terminal}` },
  "invalid-rule-structure": { next: `The rule file failed validation. ${terminal}` },
  "unsupported-schema-version": { next: `The rule file has an unknown schema version. ${terminal}` },
  "revision-required": { next: drift },
  "invalid-host": { next: `This link's host cannot form a rule. ${terminal}` },
  "invalid-path-prefix": { next: `This link's path cannot form a rule. ${terminal}` },
  "invalid-id": { next: drift },
  "invalid-fallback": { next: `The rule file failed validation. ${terminal}` },
  "invalid-negative-pair": { next: `The rule file failed validation. ${terminal}` },
  "invalid-precedence": { next: `The rule file failed validation. ${terminal}` },
  "rule-not-found": { next: drift },
  "unsupported-link-update": { next: drift },
  "checkout-not-git": { next: `The package folder is not in a git checkout. ${unsafeCheckout}` },
  "checkout-not-worktree": { next: `The package folder is the main checkout. ${unsafeCheckout}` },
  "checkout-detached": { next: `The package folder's worktree is not on a branch. ${unsafeCheckout}` },
  "checkout-default-branch": { next: `The package folder's worktree is on main or master. ${unsafeCheckout}` },
  "checkout-busy": {
    next: "A merge, rebase or cherry-pick is in progress in the package folder's worktree. Finish or abort it first.",
  },
  "checkout-split": { next: `The rule file and fixture file are in different checkouts. ${unsafeCheckout}` },
  "filesystem-error": {
    next: "A file operation failed. If this happened while adding, recover first; recovery reports whether anything changed.",
    then: "recover",
  },
  "internal-error": { next: `The rules CLI failed internally. ${terminal}` },
} as const satisfies Readonly<Record<string, Repair>>;

export type RulesCode = keyof typeof rulesRepairs;
export const rulesCodes = Object.keys(rulesRepairs) as readonly RulesCode[];

function repairOf(code: RulesCode | "unrecognized"): Repair | null {
  return code === "unrecognized" ? null : rulesRepairs[code];
}

type RulesResult =
  | Readonly<{ kind: "ok"; data: Json }>
  | Readonly<{ kind: "refused"; code: RulesCode | "unrecognized"; exitCode: number }>
  | Readonly<{ kind: "error"; code: ErrorCode }>;

type ErrorCode = "cli-unreadable" | "cli-timed-out" | "cli-unavailable" | "settings-invalid";

function outcomeError(outcome: Exclude<RunOutcome, { kind: "exited" }>): ErrorCode {
  if (outcome.kind === "timed-out") return "cli-timed-out";
  if (outcome.kind === "settings-invalid") return "settings-invalid";
  if (outcome.kind === "spawn-failed") return "cli-unavailable";
  return "cli-unreadable";
}

function parsed(text: string | undefined): Json | null {
  try {
    return record(JSON.parse(text ?? ""));
  } catch {
    return null;
  }
}

function rulesResult(outcome: RunOutcome): RulesResult {
  if (outcome.kind !== "exited") return { kind: "error", code: outcomeError(outcome) };
  if (outcome.exitCode === 0) {
    const envelope = parsed(outcome.stdout);
    const data = record(envelope?.data);
    return envelope?.status === "ok" && data !== null
      ? { kind: "ok", data }
      : { kind: "error", code: "cli-unreadable" };
  }
  const failure = parsed(outcome.stderr);
  if (failure?.status !== "error") return { kind: "error", code: "cli-unreadable" };
  const code = rulesCodes.find((item) => item === failure.code) ?? "unrecognized";
  return { kind: "refused", code, exitCode: outcome.exitCode };
}

async function runRules(run: ProcessRunner, call: ProcessCall): Promise<RulesResult> {
  try {
    return rulesResult(await run(call));
  } catch {
    return { kind: "error", code: "cli-unavailable" };
  }
}

// --- Parsed CLI data ---------------------------------------------------------------------------

export type Draft = Readonly<{
  work: Handle;
  id: string;
  host: string;
  fullPath: string;
  maxPathDepth: number;
  profile: string;
}>;

export type Checkout = Readonly<{
  folder: string;
  branch: string;
  uncommittedFiles: number;
  sourceFilesUncommitted: boolean;
}>;

export type Review = Readonly<{
  request: AddRequest;
  maxPathDepth: number;
  host: string;
  pathPrefix: string;
  profile: string;
  included: string;
  excluded: string;
  boundary: string;
  revision: string;
  candidateRevision: string;
  checkout: Checkout;
}>;

function draftFrom(work: Handle, data: Json): Draft | null {
  const scope = record(data.scope);
  const id = matching(data.suggestedId, ruleIdPattern);
  const host = matching(scope?.host, hostPattern);
  const fullPath = matching(scope?.pathPrefix, pathPattern);
  const maxPathDepth = depth(data.maxPathDepth);
  const profile = matching(data.destinationProfile, profilePattern);
  if (id === null || host === null || fullPath === null || maxPathDepth === null || profile === null) return null;
  if (data.destinationRole !== "work-profile") return null;
  return { work, id, host, fullPath, maxPathDepth, profile };
}

function checkoutFrom(value: unknown): Checkout | null {
  const data = record(value);
  const folder = matching(data?.folder, folderPattern);
  const branch = matching(data?.branch, branchPattern);
  const uncommittedFiles = count(data?.uncommittedFiles);
  const dirty = data?.sourceFilesUncommitted;
  if (data?.kind !== "linked-worktree" || folder === null || branch === null || uncommittedFiles === null) return null;
  if (typeof dirty !== "boolean") return null;
  return { folder, branch, uncommittedFiles, sourceFilesUncommitted: dirty };
}

function reviewFrom(request: AddRequest, data: Json): Review | null {
  const scope = record(data.scope);
  const examples = record(data.examples);
  const fields = {
    host: matching(scope?.host, hostPattern),
    pathPrefix: matching(scope?.pathPrefix, pathPattern),
    profile: matching(data.destinationProfile, profilePattern),
    included: example(examples?.included),
    excluded: example(examples?.excluded),
    boundary: example(examples?.boundary),
    revision: matching(data.revision, revisionPattern),
    candidateRevision: matching(data.candidateRevision, revisionPattern),
    maxPathDepth: depth(data.maxPathDepth),
    checkout: checkoutFrom(data.checkout),
  };
  const known = Object.values(fields).every((value) => value !== null);
  const same = data.id === request.id && data.pathDepth === request.pathDepth && data.change === "new";
  if (!known || !same || data.destinationRole !== "work-profile") return null;
  return { request, ...(fields as { [K in keyof typeof fields]: NonNullable<(typeof fields)[K]> }) };
}

// --- View model --------------------------------------------------------------------------------

export type Notice = Readonly<{
  title: string;
  message: string;
  nextAction: string;
  rows: readonly Row[];
}>;

export type AddView = Readonly<
  | { step: "loading" }
  | { step: "form"; draft: Draft; problem: string | null }
  | { step: "review"; review: Review }
  | {
      step: "notice";
      notice: Notice;
      // Captured handles still held, for Discard Links.
      handles: readonly Handle[];
      offer: "recover" | "again" | null;
    }
>;

export const loadingView: AddView = { step: "loading" };

const errorText: Readonly<Record<ErrorCode | "clipboard-unreadable" | "extension-failed", string>> = {
  "clipboard-unreadable": "Raycast could not read the clipboard.",
  "cli-unreadable": "A Finicky CLI answered with output this extension does not understand.",
  "cli-timed-out": "A Finicky CLI did not finish in time and was stopped.",
  "cli-unavailable": "A Finicky CLI could not be started. Check the Bun Executable and Package Folder preferences.",
  "settings-invalid": "Set absolute paths for the Bun Executable and monash-tools Package Folder preferences.",
  "extension-failed": "This extension failed while preparing the view.",
};

function notice(
  title: string,
  message: string,
  nextAction: string,
  rows: readonly Row[],
  handles: readonly Handle[],
  offer: "recover" | "again" | null = null,
): AddView {
  return { step: "notice", notice: { title, message, nextAction, rows }, handles, offer };
}

function errorNotice(code: keyof typeof errorText, handles: readonly Handle[]): AddView {
  return notice(
    "Add could not finish",
    errorText[code],
    "Nothing was written. Try again.",
    [{ label: "Error", value: code }],
    handles,
  );
}

// Once confirmation starts, losing the CLI response cannot establish whether either file changed.
function uncertainWriteNotice(
  code: RulesCode | "unrecognized" | ErrorCode | "extension-failed",
  handles: readonly Handle[],
): AddView {
  return notice(
    "Source write outcome uncertain",
    "The source write may have completed, stopped part way, or left a recovery journal. This action did not install or reload Finicky.",
    "Choose Recover Interrupted Add, then inspect the rule and fixture files in the configured task worktree before retrying.",
    [{ label: "Error", value: code }],
    handles,
    "recover",
  );
}

function refusedNotice(result: Extract<RulesResult, { kind: "refused" }>, handles: readonly Handle[]): AddView {
  const repair = repairOf(result.code);
  const written = result.exitCode === 2 ? "Nothing was written." : "The write may not have finished.";
  const offer = repair?.then === "recover" || repair?.then === "again" ? repair.then : null;
  const rows = [
    { label: "Cause", value: result.code },
    { label: "Exit code", value: String(result.exitCode) },
  ];
  return notice(
    "The rules CLI refused",
    written,
    repair?.next ?? `${terminal} Inspect the refusal there.`,
    rows,
    handles,
    offer,
  );
}

function failed(result: Exclude<RulesResult, { kind: "ok" }>, handles: readonly Handle[]) {
  return result.kind === "refused" ? refusedNotice(result, handles) : errorNotice(result.code, handles);
}

// Path scopes for the form, narrowest first. The review shows the CLI's own scope for the choice.
export function scopeChoices(draft: Draft): readonly Readonly<{ depth: number; label: string }>[] {
  const segments = draft.fullPath.slice(1).split("/");
  return Array.from({ length: draft.maxPathDepth }, (_, index) => {
    const depthValue = draft.maxPathDepth - index;
    const label = `${draft.host}/${segments.slice(0, depthValue).join("/")}`;
    return { depth: depthValue, label: depthValue === draft.maxPathDepth ? `${label} (narrowest)` : `${label}/…` };
  });
}

export function reviewRows(review: Review): readonly Row[] {
  const { request, checkout } = review;
  return [
    { label: "Rule", value: `${request.id} (new)` },
    { label: "Opens in", value: `Chrome work profile (${review.profile})` },
    { label: "Host", value: review.host },
    { label: "Path prefix", value: review.pathPrefix },
    { label: "Path depth", value: `${request.pathDepth} of ${review.maxPathDepth}` },
    { label: "Included example", value: review.included },
    { label: "Excluded (your example)", value: review.excluded },
    { label: "Excluded (boundary)", value: review.boundary },
    { label: "Worktree folder", value: checkout.folder },
    { label: "Branch", value: checkout.branch },
    { label: "Uncommitted files now", value: String(checkout.uncommittedFiles) },
    { label: "Rule files already edited", value: checkout.sourceFilesUncommitted ? "yes" : "no" },
    { label: "Candidate revision", value: review.candidateRevision.slice(0, 12) },
  ];
}

// The exact write, in words, for the review text and the confirmation.
export function writeSummary(review: Review): string {
  const { checkout } = review;
  const stacked = checkout.sourceFilesUncommitted
    ? " The rule files already have uncommitted edits there; this add builds on them."
    : "";
  const others = `${checkout.uncommittedFiles} uncommitted ${checkout.uncommittedFiles === 1 ? "file stays as it is" : "files stay as they are"}.`;
  return (
    `Adds rule ${review.request.id} to browser-routing/rules.v1.json and its two examples to ` +
    `tests/browser-routing/fixtures.added.v1.json in worktree ${checkout.folder} on branch ${checkout.branch}. ` +
    `Nothing is committed, built, installed or reloaded, and no browser opens. ${others}${stacked}`
  );
}

// --- Journey -----------------------------------------------------------------------------------

export type StartDeps = Readonly<{ readClipboard: () => Promise<string | undefined>; run: ProcessRunner }>;

const clipboardText: Readonly<Record<ClipboardRefusal, string>> = {
  "empty-link": "The clipboard holds no text.",
  "not-a-single-link": "The clipboard holds more than one item or includes spaces.",
  "malformed-link": "The clipboard text is not a link.",
  "unsupported-scheme": "Only http and https links can be routed by Finicky.",
  "embedded-credentials": "The link carries a user name or password, so it was not handed on.",
  "link-too-large": "The clipboard text is too large to be one link.",
};

const personalText: Readonly<Record<ClipboardRefusal, string>> = {
  "empty-link": "Paste a link.",
  "not-a-single-link": "Enter exactly one link, with no spaces.",
  "malformed-link": "This is not a link.",
  "unsupported-scheme": "Use an http or https link.",
  "embedded-credentials": "Remove the user name or password part of the link.",
  "link-too-large": "This is too long to be one link.",
};

async function settled(step: () => Promise<AddView>, handles: readonly Handle[]): Promise<AddView> {
  try {
    return await step();
  } catch {
    return errorNotice("extension-failed", handles);
  }
}

type Captured =
  | Readonly<{
      kind: "captured";
      handle: Handle;
      finding: string;
      destinationRole: string;
      matchedRuleId: string | null;
    }>
  | Readonly<{ kind: "view"; view: AddView }>;

async function captured(
  run: ProcessRunner,
  link: string,
  role: "work-profile" | "personal-profile",
  held: readonly Handle[],
): Promise<Captured> {
  const call = captureCall(link, role);
  let outcome: RunOutcome;
  try {
    outcome = await run(call);
  } catch {
    return { kind: "view", view: errorNotice("cli-unavailable", held) };
  }
  if (outcome.kind !== "exited") return { kind: "view", view: errorNotice(outcomeError(outcome), held) };
  const result = parseEnvelope("capture", outcome.stdout);
  if (result.kind === "diagnosis" && outcome.exitCode === 0) {
    const { handle, finding, destinationRole, matchedRuleId } = result.diagnosis;
    return { kind: "captured", handle, finding, destinationRole, matchedRuleId };
  }
  if (result.kind === "refused") {
    const rows = [
      { label: "Cause", value: result.causeCode },
      { label: "Exit code", value: String(result.exitCode) },
    ];
    const view = notice(
      "The link CLI refused",
      "Nothing was stored.",
      "Copy the link again, then run Add Work Link again.",
      rows,
      held,
    );
    return { kind: "view", view };
  }
  return { kind: "view", view: errorNotice("cli-unreadable", held) };
}

const alreadyWork = (rule: string | null) =>
  notice(
    "Already a work link",
    "The source rules already send this link to the work profile, so there is nothing to add.",
    "Run Check Copied Link to see whether the installed Finicky bundle matches the source.",
    [{ label: "Matched rule", value: rule ?? "unrecognized" }],
    [],
  );

async function startJourney(deps: StartDeps): Promise<AddView> {
  let text: string | undefined;
  try {
    text = await deps.readClipboard();
  } catch {
    return errorNotice("clipboard-unreadable", []);
  }
  const check = checkClipboardText(text);
  if (check.kind === "refused") {
    return notice(
      "No single link copied",
      `${clipboardText[check.code]} Nothing was stored or sent.`,
      "Copy exactly one http(s) work link, then run Add Work Link again.",
      [{ label: "Reason", value: check.code }],
      [],
    );
  }
  const work = await captured(deps.run, check.text, "work-profile", []);
  if (work.kind === "view") return work.view;
  const held = [work.handle];
  if (work.finding === "source-routes-to-work" || work.destinationRole === "work-profile") {
    // Nothing to add: the handle is not needed again.
    await deps.run(handleCall("discard", work.handle)).catch(() => undefined);
    return alreadyWork(work.matchedRuleId);
  }
  if (work.finding !== "source-missing-work-route") {
    return notice(
      "This link cannot be added here",
      "The source rules could not evaluate this link as a missing work route.",
      "Run Check Copied Link for the full diagnosis.",
      [{ label: "Finding", value: work.finding }],
      held,
    );
  }
  const suggestion = await runRules(deps.run, suggestCall(work.handle));
  if (suggestion.kind !== "ok") return failed(suggestion, held);
  const draft = draftFrom(work.handle, suggestion.data);
  return draft === null ? errorNotice("cli-unreadable", held) : { step: "form", draft, problem: null };
}

// The fallback for a step that throws before its journey starts.
export function failedAdd(handles: readonly Handle[]): AddView {
  return errorNotice("extension-failed", handles);
}

// Reads the clipboard exactly once.
export function startAdd(deps: StartDeps): Promise<AddView> {
  return settled(() => startJourney(deps), []);
}

export type FormInput = Readonly<{ personal: string; pathDepth: number }>;

const formProblem = (draft: Draft, problem: string): AddView => ({ step: "form", draft, problem });

async function reviewJourney(run: ProcessRunner, draft: Draft, input: FormInput): Promise<AddView> {
  const check = checkClipboardText(input.personal);
  if (check.kind === "refused") return formProblem(draft, `Personal example: ${personalText[check.code]}`);
  if (!Number.isInteger(input.pathDepth) || input.pathDepth < 1 || input.pathDepth > draft.maxPathDepth) {
    return formProblem(draft, "Choose one of the listed scopes.");
  }
  const personal = await captured(run, check.text, "personal-profile", [draft.work]);
  if (personal.kind === "view") return personal.view;
  const discardNeighbour = () => run(handleCall("discard", personal.handle)).catch(() => undefined);
  if (personal.destinationRole !== "personal-profile") {
    await discardNeighbour();
    return formProblem(
      draft,
      "Your personal example already opens in work, so it cannot mark the boundary. Choose another page.",
    );
  }
  const request: AddRequest = {
    work: draft.work,
    neighbour: personal.handle,
    id: draft.id,
    pathDepth: input.pathDepth,
  };
  const proposal = await runRules(run, proposeCall(request));
  if (proposal.kind === "ok") {
    const review = reviewFrom(request, proposal.data);
    return review === null ? errorNotice("cli-unreadable", [draft.work, personal.handle]) : { step: "review", review };
  }
  const repair = proposal.kind === "refused" ? repairOf(proposal.code) : null;
  if (repair?.then === "form") {
    await discardNeighbour();
    return formProblem(draft, repair.next);
  }
  return failed(proposal, [draft.work, personal.handle]);
}

// Captures the personal neighbour and asks the rules CLI for the validated candidate.
export function reviewAdd(run: ProcessRunner, draft: Draft, input: FormInput): Promise<AddView> {
  return settled(() => reviewJourney(run, draft, input), [draft.work]);
}

async function discardAll(run: ProcessRunner, handles: readonly Handle[]): Promise<void> {
  for (const handle of handles) await run(handleCall("discard", handle)).catch(() => undefined);
}

// After the write, the same work handle is diagnosed again: source routing is proved, nothing else.
async function sourceNowRoutes(run: ProcessRunner, review: Review): Promise<string> {
  try {
    const outcome = await run(handleCall("diagnose", review.request.work));
    if (outcome.kind !== "exited" || outcome.exitCode !== 0) return "not confirmed";
    const result = parseEnvelope("diagnose", outcome.stdout);
    if (result.kind !== "diagnosis") return "not confirmed";
    const { matchedRuleId, destinationRole } = result.diagnosis;
    return matchedRuleId === review.request.id && destinationRole === "work-profile" ? "yes" : "no";
  } catch {
    return "not confirmed";
  }
}

async function confirmJourney(run: ProcessRunner, review: Review): Promise<AddView> {
  const { request } = review;
  const handles = [request.work, request.neighbour];
  const written = await runRules(run, writeCall(request, review.revision, review.candidateRevision));
  if (written.kind === "refused" && written.exitCode === 2) return refusedNotice(written, handles);
  if (written.kind !== "ok") return uncertainWriteNotice(written.code, handles);
  if (written.data.candidateRevision !== review.candidateRevision) {
    return uncertainWriteNotice("cli-unreadable", handles);
  }
  const routes = await sourceNowRoutes(run, review);
  await discardAll(run, handles);
  const verified = routes === "yes";
  return notice(
    verified ? "Work rule added to source" : "Rule written; source check did not confirm it",
    writeSummary(review),
    verified
      ? `Review and commit on ${review.checkout.branch}, run the checks, then install the Finicky bundle through the Finicky rules skill. Until then Finicky still routes as before.`
      : `The files were written, but the recheck did not show the new rule routing this link. ${terminal}`,
    [
      { label: "Rule", value: request.id },
      { label: "Worktree folder", value: review.checkout.folder },
      { label: "Branch", value: review.checkout.branch },
      { label: "Source routes this link to work", value: routes },
      { label: "Committed", value: "no" },
      { label: "Installed in Finicky", value: "not changed" },
    ],
    [],
  );
}

// Writes exactly the reviewed candidate. Call only after Nathan confirms it.
export function confirmAdd(run: ProcessRunner, review: Review): Promise<AddView> {
  const { work, neighbour } = review.request;
  return confirmJourney(run, review).catch(() => uncertainWriteNotice("extension-failed", [work, neighbour]));
}

const recoveryText = {
  clean: "No pending journal was found. The earlier source write may still have completed.",
  "not-applied": "The interrupted add had not changed either file. Its journal was cleared.",
  "rolled-back": "Only the fixture file had changed, so it was restored. The rule file was never changed.",
  completed: "Both files had been written in full. The journal was cleared; the rule is in source.",
} as const;

async function recoverJourney(run: ProcessRunner, handles: readonly Handle[]): Promise<AddView> {
  const result = await runRules(run, recoverCall);
  if (result.kind !== "ok") return uncertainWriteNotice(result.code, handles);
  const state = Object.keys(recoveryText).find((key) => key === result.data.state) as
    keyof typeof recoveryText | undefined;
  if (state === undefined) return uncertainWriteNotice("cli-unreadable", handles);
  return notice(
    "Recovery finished",
    recoveryText[state],
    "Inspect the rule and fixture files in the configured task worktree before retrying.",
    [{ label: "Recovery", value: state }],
    handles,
  );
}

export function recoverAdd(run: ProcessRunner, handles: readonly Handle[]): Promise<AddView> {
  return recoverJourney(run, handles).catch(() => uncertainWriteNotice("extension-failed", handles));
}

export function discardLinks(run: ProcessRunner, handles: readonly Handle[]): Promise<AddView> {
  return settled(async () => {
    await discardAll(run, handles);
    return notice(
      "Links discarded",
      "The captured link records were deleted.",
      "Copy a link again if you still need it.",
      [],
      [],
    );
  }, handles);
}

// Back to the form to choose again: every held handle except the work link is released.
export function backToForm(run: ProcessRunner, draft: Draft, handles: readonly Handle[]): Promise<AddView> {
  const released = handles.filter((handle) => handle !== draft.work);
  return settled(async () => {
    await discardAll(run, released);
    return { step: "form", draft, problem: null };
  }, handles);
}
