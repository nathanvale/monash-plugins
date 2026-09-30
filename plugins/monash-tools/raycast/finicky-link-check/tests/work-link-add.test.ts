// Add Work Link core against a scripted runner. Each test names the behaviour it proves; the real
// CLIs are covered by add-contract.test.ts.
import { describe, expect, test } from "bun:test";
import type { Handle, ProcessCall, RunOutcome } from "../src/link-check";
import {
  type AddView,
  confirmAdd,
  type Draft,
  recoverAdd,
  type Review,
  reviewAdd,
  scopeChoices,
  startAdd,
  writeSummary,
} from "../src/work-link-add";
import {
  ADD_BOUNDARY,
  ADD_INCLUDED,
  ADD_PERSONAL_LINK,
  ADD_WORK_LINK,
  CANARIES,
  CANDIDATE,
  candidateData,
  diagnosisData,
  HANDLE,
  NEIGHBOUR_HANDLE,
  REVISION,
  refusalEnvelope,
  rulesError,
  rulesOk,
  successEnvelope,
  suggestionData,
} from "./fixtures";

type Answer = RunOutcome | ((call: ProcessCall) => RunOutcome);
type Script = Partial<Record<string, Answer>>;

const exited = (stdout: string, exitCode = 0, stderr = ""): RunOutcome => ({
  kind: "exited",
  exitCode,
  stdout,
  stderr,
});
const refusedRules = (code: string, exitCode = 2) => exited("", exitCode, rulesError(code));

// Keyed by `link:<command>:<expect>` or `rules:<command>[+neighbour]`.
function key(call: ProcessCall): string {
  const [, , script, , command] = call.args;
  if (script === "link") {
    const expected = call.args[call.args.indexOf("--expect") + 1];
    return command === "capture" ? `link:capture:${expected}` : `link:${command}`;
  }
  return `rules:${command}${call.args.includes("--negative-handle") ? "+neighbour" : ""}`;
}

const defaults: Script = {
  "link:capture:work-profile": exited(successEnvelope("capture", diagnosisData())),
  "link:capture:personal-profile": exited(
    successEnvelope("capture", diagnosisData({ handle: NEIGHBOUR_HANDLE, expected: "personal-profile" })),
  ),
  "rules:propose": exited(rulesOk(suggestionData())),
  "rules:propose+neighbour": exited(rulesOk(candidateData())),
  "rules:add+neighbour": exited(
    rulesOk({ id: "SHARED-PATH-12", revision: "12".repeat(32), candidateRevision: CANDIDATE }),
  ),
  "link:diagnose": exited(
    successEnvelope(
      "diagnose",
      diagnosisData({}, { destinationRole: "work-profile", matchedRuleId: "SHARED-PATH-12", evidence: "url" }),
    ),
  ),
  "link:discard": exited(successEnvelope("discard", { handle: HANDLE, state: "discarded" })),
  "rules:recover": exited(rulesOk({ state: "rolled-back" })),
};

function scripted(overrides: Script = {}) {
  const calls: ProcessCall[] = [];
  const script = { ...defaults, ...overrides };
  const run = async (call: ProcessCall): Promise<RunOutcome> => {
    calls.push(call);
    const answer = script[key(call)];
    if (answer === undefined) throw new Error(`unscripted ${key(call)}`);
    return typeof answer === "function" ? answer(call) : answer;
  };
  return { run, calls, keys: () => calls.map(key) };
}

function expectRedacted(view: AddView) {
  const rendered = JSON.stringify(view);
  for (const canary of CANARIES) expect(rendered).not.toContain(canary);
  expect(rendered).not.toContain("?");
  expect(rendered).not.toContain("#");
}

function row(view: AddView, label: string) {
  const rows = view.step === "notice" ? view.notice.rows : [];
  return rows.find((item) => item.label === label)?.value;
}

async function toForm(overrides: Script = {}) {
  const runner = scripted(overrides);
  let reads = 0;
  const view = await startAdd({
    readClipboard: async () => {
      reads += 1;
      return ADD_WORK_LINK;
    },
    run: runner.run,
  });
  return { runner, view, reads };
}

function formDraft(view: AddView): Draft {
  if (view.step !== "form") throw new Error(`expected form, got ${view.step}`);
  return view.draft;
}

async function toReview(overrides: Script = {}) {
  const { runner, view } = await toForm(overrides);
  const draft = formDraft(view);
  const next = await reviewAdd(runner.run, draft, { personal: ADD_PERSONAL_LINK, pathDepth: 2 });
  return { runner, draft, next };
}

function reviewOf(view: AddView): Review {
  if (view.step !== "review") throw new Error(`expected review, got ${view.step}`);
  return view.review;
}

describe("happy path", () => {
  test("reads the clipboard once, links travel on stdin, and the write carries the reviewed revisions", async () => {
    const { runner, next, draft } = await toReview();
    expect(draft).toEqual({
      work: HANDLE as Handle,
      id: "SHARED-PATH-12",
      host: "add-canary.invalid",
      fullPath: "/team-add/board-add/5",
      maxPathDepth: 3,
      profile: "Monash",
    });
    const review = reviewOf(next);
    expect([review.host, review.pathPrefix, review.included, review.excluded, review.boundary]).toEqual([
      "add-canary.invalid",
      "/team-add/board-add",
      ADD_INCLUDED,
      ADD_PERSONAL_LINK,
      ADD_BOUNDARY,
    ]);
    expectRedacted(next);

    const done = await confirmAdd(runner.run, review);
    expect(done.step).toBe("notice");
    expect(row(done, "Source routes this link to work")).toBe("yes");
    expect([row(done, "Committed"), row(done, "Installed in Finicky")]).toEqual(["no", "not changed"]);
    expect(done.step === "notice" && done.handles).toEqual([]);
    expectRedacted(done);

    expect(runner.keys()).toEqual([
      "link:capture:work-profile",
      "rules:propose",
      "link:capture:personal-profile",
      "rules:propose+neighbour",
      "rules:add+neighbour",
      "link:diagnose",
      "link:discard",
      "link:discard",
    ]);
    const [work, , personal, propose, write] = runner.calls;
    expect([work?.stdin, personal?.stdin]).toEqual([ADD_WORK_LINK, ADD_PERSONAL_LINK]);
    for (const call of runner.calls) expect(call.args.join(" ")).not.toContain("add-canary");
    expect(propose?.args.slice(4)).toEqual([
      "propose",
      "--url-handle",
      HANDLE,
      "--negative-handle",
      NEIGHBOUR_HANDLE,
      "--id",
      "SHARED-PATH-12",
      "--path-depth",
      "2",
      "--reveal-scope",
      "--json",
    ]);
    expect(write?.args.slice(write.args.indexOf("--if-revision"))).toEqual([
      "--if-revision",
      REVISION,
      "--if-result",
      CANDIDATE,
      "--reviewed-scope",
      "--json",
    ]);
  });

  test("offers path scopes narrowest first, through one segment", async () => {
    const { view } = await toForm();
    expect(scopeChoices(formDraft(view))).toEqual([
      { depth: 3, label: "add-canary.invalid/team-add/board-add/5 (narrowest)" },
      { depth: 2, label: "add-canary.invalid/team-add/board-add/…" },
      { depth: 1, label: "add-canary.invalid/team-add/…" },
    ]);
  });

  test("states the worktree, branch and uncommitted-file consequences before the write", async () => {
    const review = reviewOf((await toReview()).next);
    expect(writeSummary(review)).toBe(
      "Adds rule SHARED-PATH-12 to browser-routing/rules.v1.json and its two examples to " +
        "tests/browser-routing/fixtures.added.v1.json in worktree rules-task on branch task/add-work-link. " +
        "Nothing is committed, built, installed or reloaded, and no browser opens. 1 uncommitted file stays as it is.",
    );
    const stacked = { ...review, checkout: { ...review.checkout, uncommittedFiles: 2, sourceFilesUncommitted: true } };
    expect(writeSummary(stacked)).toEndWith(
      "2 uncommitted files stay as they are. The rule files already have uncommitted edits there; this add builds on them.",
    );
  });
});

describe("stops before any rule call", () => {
  test("a copied non-link starts no process", async () => {
    const runner = scripted();
    const view = await startAdd({ readClipboard: async () => "two words", run: runner.run });
    expect(view.step).toBe("notice");
    expect(row(view, "Reason")).toBe("not-a-single-link");
    expect(runner.calls).toEqual([]);
  });

  test("a link the source already sends to work has nothing to add, and its handle is discarded", async () => {
    const work = diagnosisData(
      { finding: "source-routes-to-work" },
      { destinationRole: "work-profile", matchedRuleId: "SHARED-PATH-03", evidence: "url" },
    );
    const { view, runner } = await toForm({ "link:capture:work-profile": exited(successEnvelope("capture", work)) });
    expect(view.step === "notice" && view.notice.title).toBe("Already a work link");
    expect(row(view, "Matched rule")).toBe("SHARED-PATH-03");
    expect(runner.keys()).toEqual(["link:capture:work-profile", "link:discard"]);
  });
});

describe("back to the form with a plain reason", () => {
  test("a neighbour inside the scope returns to the form and releases only the neighbour", async () => {
    const { next, runner } = await toReview({ "rules:propose+neighbour": refusedRules("negative-fixture-regression") });
    expect(next.step).toBe("form");
    expect(next.step === "form" && next.problem).toStartWith("Your personal example falls inside this scope");
    const discards = runner.calls.filter((call) => key(call) === "link:discard").map((call) => call.args[5]);
    expect(discards).toEqual([NEIGHBOUR_HANDLE]);
    expectRedacted(next);
  });

  test("a personal example that already opens in work cannot mark the boundary", async () => {
    const personal = diagnosisData(
      { handle: NEIGHBOUR_HANDLE, expected: "personal-profile" },
      { destinationRole: "work-profile" },
    );
    const { next, runner } = await toReview({
      "link:capture:personal-profile": exited(successEnvelope("capture", personal)),
    });
    expect(next.step === "form" && next.problem).toStartWith("Your personal example already opens in work");
    expect(runner.keys()).not.toContain("rules:propose+neighbour");
  });

  test("text that is not one link is refused before any process", async () => {
    const { view, runner } = await toForm();
    const before = runner.calls.length;
    const next = await reviewAdd(runner.run, formDraft(view), { personal: "not-a-link", pathDepth: 2 });
    expect(next.step === "form" && next.problem).toBe("Personal example: This is not a link.");
    expect(runner.calls.length).toBe(before);
  });
});

describe("fails closed", () => {
  test("a revealed example carrying a query is not shown", async () => {
    const leaky = candidateData({}, { included: `${ADD_INCLUDED}?token=query-canary` });
    const { next } = await toReview({ "rules:propose+neighbour": exited(rulesOk(leaky)) });
    expect(next.step).toBe("notice");
    expect(row(next, "Error")).toBe("cli-unreadable");
    expectRedacted(next);
  });

  test("an unknown refusal code and the CLI's free text are never rendered", async () => {
    const { next } = await toReview({ "rules:propose+neighbour": refusedRules("brand-new-code") });
    expect(row(next, "Cause")).toBe("unrecognized");
    expectRedacted(next);
  });

  test("a candidate changed since review is not written and offers a fresh review", async () => {
    const { runner, next } = await toReview({ "rules:add+neighbour": refusedRules("candidate-changed") });
    const view = await confirmAdd(runner.run, reviewOf(next));
    expect(view.step === "notice" && [view.notice.message, view.offer]).toEqual(["Nothing was written.", "again"]);
    expect(view.step === "notice" && view.handles).toEqual([HANDLE, NEIGHBOUR_HANDLE] as Handle[]);
  });

  test("a failed write offers recovery, and recovery reports what it found", async () => {
    const { runner, next } = await toReview({ "rules:add+neighbour": refusedRules("filesystem-error", 5) });
    const view = await confirmAdd(runner.run, reviewOf(next));
    expect(view.step === "notice" && [view.notice.title, view.offer]).toEqual([
      "Source write outcome uncertain",
      "recover",
    ]);
    expect(view.step === "notice" && view.notice.nextAction).toContain("inspect the rule and fixture files");
    const recovered = await recoverAdd(runner.run, []);
    expect(row(recovered, "Recovery")).toBe("rolled-back");
  });

  test.each([
    ["timed-out", { kind: "timed-out" } as RunOutcome, "cli-timed-out"],
    ["unreadable", exited("not-json"), "cli-unreadable"],
    ["unavailable", { kind: "spawn-failed" } as RunOutcome, "cli-unavailable"],
    ["mismatched", exited(rulesOk({ candidateRevision: "ef".repeat(32) })), "cli-unreadable"],
  ])("a %s write result keeps both handles and requires recovery or inspection", async (_name, result, code) => {
    const { runner, next } = await toReview({ "rules:add+neighbour": result });
    const view = await confirmAdd(runner.run, reviewOf(next));
    expect(view.step).toBe("notice");
    if (view.step !== "notice") return;
    expect([view.notice.title, view.offer, row(view, "Error")]).toEqual([
      "Source write outcome uncertain",
      "recover",
      code,
    ]);
    expect(view.notice.message).toContain("may have completed");
    expect(view.notice.message).not.toContain("Nothing was written");
    expect(view.notice.nextAction).toContain("inspect the rule and fixture files");
    expect(view.handles).toEqual([HANDLE, NEIGHBOUR_HANDLE] as Handle[]);
    expect(runner.keys()).not.toContain("link:discard");
  });

  test("a clean recovery receipt still requires source inspection before retry", async () => {
    const { run } = scripted({ "rules:recover": exited(rulesOk({ state: "clean" })) });
    const view = await recoverAdd(run, [HANDLE, NEIGHBOUR_HANDLE] as Handle[]);
    expect(view.step === "notice" && view.notice.message).not.toContain("Nothing changed");
    expect(view.step === "notice" && view.notice.nextAction).toContain("Inspect the rule and fixture files");
    expect(view.step === "notice" && view.handles).toEqual([HANDLE, NEIGHBOUR_HANDLE] as Handle[]);
  });

  test("an earlier interrupted add blocks review until recovered", async () => {
    const { next } = await toReview({ "rules:propose+neighbour": refusedRules("fixture-write-interrupted") });
    expect(next.step === "notice" && next.offer).toBe("recover");
  });

  test("an unsafe package folder names the worktree requirement", async () => {
    const { next } = await toReview({ "rules:propose+neighbour": refusedRules("checkout-default-branch") });
    expect(next.step === "notice" && next.notice.nextAction).toContain("linked git worktree on a task branch");
  });

  test("a link CLI refusal at capture stores nothing and shows its known cause", async () => {
    const { view } = await toForm({
      "link:capture:work-profile": exited(refusalEnvelope("capture", "too-many-links", 3), 3),
    });
    expect([row(view, "Cause"), row(view, "Exit code")]).toEqual(["too-many-links", "3"]);
    expectRedacted(view);
  });
});
