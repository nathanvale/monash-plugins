import { describe, expect, test } from "bun:test";
import {
  type CliCall,
  checkCopiedLink,
  discardLink,
  type Handle,
  type LinkCliRunner,
  type RunOutcome,
  rediagnoseLink,
  type ViewModel,
} from "../src/link-check";
import { CANARIES, diagnosisData, HANDLE, refusalEnvelope, SYNTHETIC_LINK, successEnvelope } from "./fixtures";

const OTHER_HANDLE = "9c8d7e6f-5a4b-4c3d-9e2f-1a0b9c8d7e6f";

// Independent oracle: the three argv shapes t-0014's `link --help` documents, restated here on
// purpose so a change to the extension's command table has to change this test too.
const CAPTURE_ARGS = ["--silent", "run", "link", "--", "capture", "--url", "-", "--expect", "work-profile", "--json"];
const DIAGNOSE_ARGS = ["--silent", "run", "link", "--", "diagnose", HANDLE, "--json"];
const DISCARD_ARGS = ["--silent", "run", "link", "--", "discard", HANDLE, "--json"];

type Recorder = { calls: CliCall[]; run: LinkCliRunner };

function recorder(answer: (call: CliCall) => RunOutcome): Recorder {
  const calls: CliCall[] = [];
  return {
    calls,
    run: async (call) => {
      calls.push(call);
      return answer(call);
    },
  };
}

function exited(stdout: string, exitCode = 0): RunOutcome {
  return { kind: "exited", exitCode, stdout };
}

function clipboard(text: string | undefined) {
  const reads = { count: 0 };
  return { reads, readClipboard: async () => (reads.count++, text) };
}

function expectRedacted(view: ViewModel) {
  const rendered = JSON.stringify(view);
  for (const canary of CANARIES) expect(rendered).not.toContain(canary);
  expect(rendered).not.toMatch(/https?:\/\//);
}

function row(view: ViewModel, label: string): string | undefined {
  return view.rows.find((item) => item.label === label)?.value;
}

describe("Check Copied Link journey", () => {
  test("reads the clipboard once and hands the link to capture on stdin only", async () => {
    const board = clipboard(`  ${SYNTHETIC_LINK}\n`);
    const cli = recorder(() => exited(successEnvelope("capture", diagnosisData())));
    const view = await checkCopiedLink({ readClipboard: board.readClipboard, run: cli.run });

    expect(board.reads.count).toBe(1);
    expect(cli.calls).toHaveLength(1);
    expect(cli.calls[0]?.args).toEqual(CAPTURE_ARGS);
    expect(cli.calls[0]?.stdin).toBe(SYNTHETIC_LINK);
    expect(cli.calls[0]?.args.join(" ")).not.toContain("canary");
    expect(view.status).toBe("diagnosis");
    expect(view.handle).toBe(HANDLE as Handle);
  });

  test("renders a full diagnosis as test-owned labels and values", async () => {
    const cli = recorder(() => exited(successEnvelope("capture", diagnosisData())));
    const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });

    expect(view.title).toBe("No work route in source");
    expect(view.rows).toEqual([
      { label: "Handle", value: "0b5f7c1e" },
      { label: "Expected route", value: "work-profile" },
      { label: "Source rules", value: "evaluated" },
      { label: "Source revision", value: "abababababab" },
      { label: "Source outcome", value: "route to personal-profile (fallback)" },
      { label: "Matched rule", value: "TEST-FALLBACK-01" },
      { label: "Target location", value: "normal home" },
      { label: "Installed target", value: "present" },
      { label: "Matches checkout build", value: "no" },
      { label: "Finicky reload", value: "unverified" },
      { label: "Visible route", value: "unverified" },
      { label: "Query or fragment dropped", value: "yes" },
      { label: "Finding", value: "source-missing-work-route" },
      { label: "Record expires", value: "2026-09-29 17:30 Melbourne" },
    ]);
    expectRedacted(view);
  });

  test("never renders private values placed in any envelope field", async () => {
    const leaky = diagnosisData(
      {
        url: SYNTHETIC_LINK,
        host: "work-canary.invalid",
        hostSuffix: "work-canary.invalid",
        pathPrefix: "/private-path-canary",
        expected: "work-canary.invalid",
        finding: "private-path-canary",
        finickyReload: "https://work-canary.invalid/",
        expiresAt: "query-canary",
        defaultsSource: "/private-path-canary",
      },
      { matchedRuleId: SYNTHETIC_LINK, revision: "frag-canary", evidence: "work-canary.invalid", reason: "x" },
      { targetState: "/private-path-canary", bytesMatchCheckoutBuild: "private-path-canary" },
    );
    const cli = recorder(() => exited(successEnvelope("capture", leaky)));
    const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });

    expect(view.status).toBe("diagnosis");
    expectRedacted(view);
    expect(row(view, "Matched rule")).toBe("none");
    expect(row(view, "Finding")).toBe("unrecognized");
    expect(view.title).toBe("Unrecognized finding (target location unrecognized)");
    expect(row(view, "Target location")).toBe("unrecognized");
  });

  test("never renders a private value placed in a reject reason", async () => {
    const leaky = diagnosisData(
      { finding: "source-rejects-link" },
      { outcome: "reject", reason: SYNTHETIC_LINK, destinationRole: undefined, matchedRuleId: undefined },
    );
    const cli = recorder(() => exited(successEnvelope("capture", leaky)));
    const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });

    expect(view.status).toBe("diagnosis");
    expect(row(view, "Source outcome")).toBe("reject (unrecognized)");
    expectRedacted(view);
  });

  test("renders a known reject reason", async () => {
    const reject = diagnosisData({ finding: "source-rejects-link" }, { outcome: "reject", reason: "recursion" });
    const cli = recorder(() => exited(successEnvelope("capture", reject)));
    const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
    expect(row(view, "Source outcome")).toBe("reject (recursion)");
  });

  // Agreement is the finding most likely to give false confidence, so each case uses it.
  const agree = "Source and installed bytes agree.";
  async function agreeingView(defaultsSource: unknown): Promise<ViewModel> {
    const data = diagnosisData(
      { finding: "source-and-install-agree", defaultsSource },
      {},
      { bytesMatchCheckoutBuild: true },
    );
    const cli = recorder(() => exited(successEnvelope("capture", data)));
    return checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
  }

  test("labels the normal home target without a caution", async () => {
    const view = await agreeingView("home");
    expect(view.title).toBe("Source and install agree");
    expect(row(view, "Target location")).toBe("normal home");
    expect(row(view, "Installed target")).toBe("present");
    expect(view.nextAction.startsWith(agree)).toBe(true);
  });

  test("labels an alternate tools home target and cautions before the finding", async () => {
    const view = await agreeingView("override");
    expect(view.title).toBe("Source and install agree (alternate tools home)");
    expect(row(view, "Target location")).toBe("alternate tools home");
    expect(row(view, "Installed target")).toBe("present (alternate tools home)");
    expect(view.nextAction).toMatch(
      /^MONASH_TOOLS_HOME points the CLI at an alternate tools home, so the install rows describe that target, not the normal home target Finicky reads\. Source and installed bytes agree\./,
    );
    expectRedacted(view);
  });

  // An older CLI omits the field; anything else unknown must not pass as the normal home target.
  for (const source of [undefined, null, "Home", "overridden", 1, SYNTHETIC_LINK, "/private-path-canary"]) {
    test(`never presents an unknown target location (${String(source).slice(0, 20)}) as the normal home`, async () => {
      const view = await agreeingView(source);
      expect(view.title).toBe("Source and install agree (target location unrecognized)");
      expect(row(view, "Target location")).toBe("unrecognized");
      expect(row(view, "Installed target")).toBe("present (unrecognized)");
      expect(view.nextAction).toMatch(
        /^The CLI did not say which Finicky target it checked, .* Source and installed bytes agree\./,
      );
      expectRedacted(view);
    });
  }

  // A pattern-shaped expiry that is not a real instant must not reach the date formatter.
  for (const expiresAt of ["2026-13-45T99:99:99Z", "2026-02-30T10:00:00Z"]) {
    test(`shows an impossible expiry ${expiresAt} as unrecognized`, async () => {
      const cli = recorder(() => exited(successEnvelope("capture", diagnosisData({ expiresAt }))));
      const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
      expect(view.status).toBe("diagnosis");
      expect(row(view, "Record expires")).toBe("unrecognized");
    });
  }

  test("gives every documented finding its own title", async () => {
    // Independent oracle: the eight finding codes t-0014's report lists.
    const codes = [
      "source-missing-work-route",
      "source-routes-to-work",
      "install-absent",
      "install-differs-from-source",
      "source-and-install-agree",
      "install-identity-unknown",
      "source-rules-invalid",
      "source-rejects-link",
    ];
    const titles = new Set<string>();
    for (const code of codes) {
      const cli = recorder(() => exited(successEnvelope("capture", diagnosisData({ finding: code }))));
      const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
      expect(row(view, "Finding")).toBe(code);
      expect(view.title).not.toBe("Unrecognized finding");
      titles.add(view.title);
    }
    expect(titles.size).toBe(8);
  });

  // The heading is the most prominent claim, so no finding may read as a normal-home result
  // unless the CLI said it checked the normal home.
  const allFindings = [
    "source-missing-work-route",
    "source-routes-to-work",
    "install-absent",
    "install-differs-from-source",
    "source-and-install-agree",
    "install-identity-unknown",
    "source-rules-invalid",
    "source-rejects-link",
    "future-finding",
  ];
  for (const [source, qualifier] of [
    ["override", " (alternate tools home)"],
    [undefined, " (target location unrecognized)"],
    ["private-path-canary", " (target location unrecognized)"],
  ] as const) {
    test(`qualifies every finding heading for target location ${String(source)}`, async () => {
      for (const finding of allFindings) {
        const home = await checkCopiedLink({
          readClipboard: clipboard(SYNTHETIC_LINK).readClipboard,
          run: recorder(() => exited(successEnvelope("capture", diagnosisData({ finding })))).run,
        });
        const other = await checkCopiedLink({
          readClipboard: clipboard(SYNTHETIC_LINK).readClipboard,
          run: recorder(() => exited(successEnvelope("capture", diagnosisData({ finding, defaultsSource: source }))))
            .run,
        });
        expect(home.title).not.toContain("(");
        expect(other.title).toBe(`${home.title}${qualifier}`);
        expectRedacted(other);
      }
    });
  }
});

describe("clipboard gate", () => {
  const refused: ReadonlyArray<readonly [string | undefined, string]> = [
    [undefined, "empty-link"],
    ["   \n", "empty-link"],
    ["correct horse battery staple", "not-a-single-link"],
    [`${SYNTHETIC_LINK} ${SYNTHETIC_LINK}`, "not-a-single-link"],
    ["hunter2-password-canary", "malformed-link"],
    ["ftp://work-canary.invalid/private-path-canary", "unsupported-scheme"],
    ["https://user:secret@work-canary.invalid/", "embedded-credentials"],
    [`https://work-canary.invalid/${"a".repeat(70_000)}`, "link-too-large"],
  ];
  for (const [text, code] of refused) {
    test(`refuses ${code} without starting a process`, async () => {
      const board = clipboard(text);
      const cli = recorder(() => exited(""));
      const view = await checkCopiedLink({ readClipboard: board.readClipboard, run: cli.run });

      expect(cli.calls).toHaveLength(0);
      expect(board.reads.count).toBe(1);
      expect(view.status).toBe("empty");
      expect(row(view, "Reason")).toBe(code);
      expect(view.handle).toBeNull();
      expectRedacted(view);
      expect(JSON.stringify(view)).not.toContain("password-canary");
      expect(JSON.stringify(view)).not.toContain("secret");
    });
  }

  test("reports an unreadable clipboard without starting a process", async () => {
    const cli = recorder(() => exited(""));
    const view = await checkCopiedLink({
      readClipboard: () => Promise.reject(new Error(SYNTHETIC_LINK)),
      run: cli.run,
    });
    expect(cli.calls).toHaveLength(0);
    expect(view.status).toBe("error");
    expect(row(view, "Error")).toBe("clipboard-unreadable");
    expectRedacted(view);
  });
});

describe("handle steps", () => {
  test("diagnose again and discard use the handle and never the clipboard", async () => {
    const board = clipboard(SYNTHETIC_LINK);
    const cli = recorder((call) =>
      call.command === "discard"
        ? exited(successEnvelope("discard", { handle: HANDLE, state: "discarded" }))
        : exited(successEnvelope(call.command, diagnosisData())),
    );
    const first = await checkCopiedLink({ readClipboard: board.readClipboard, run: cli.run });
    const handle = first.handle as Handle;
    const again = await rediagnoseLink(cli.run, handle);
    const gone = await discardLink(cli.run, handle);

    expect(board.reads.count).toBe(1);
    expect(cli.calls.map((call) => call.args)).toEqual([CAPTURE_ARGS, DIAGNOSE_ARGS, DISCARD_ARGS]);
    expect(cli.calls.map((call) => call.stdin)).toEqual([SYNTHETIC_LINK, null, null]);
    expect(again.status).toBe("diagnosis");
    expect(gone.status).toBe("discarded");
    expect(gone.title).toBe("Link discarded");
    expect(gone.handle).toBeNull();
  });

  test("a discard of an already expired handle reports it as gone", async () => {
    const cli = recorder(() => exited(successEnvelope("discard", { handle: HANDLE, state: "absent" })));
    const view = await discardLink(cli.run, HANDLE as Handle);
    expect(view.title).toBe("Link was already gone");
    expect(row(view, "Record")).toBe("absent");
  });

  // A success envelope is believed only when it answers for the handle that was asked about and
  // names a known discard state; otherwise the view claims nothing and keeps the handle to retry.
  const untrusted: ReadonlyArray<readonly [string, "diagnose" | "discard", Record<string, unknown>]> = [
    ["a discard with an unknown state", "discard", { handle: HANDLE, state: "deleted-maybe" }],
    ["a discard whose state leaks the link", "discard", { handle: HANDLE, state: SYNTHETIC_LINK }],
    ["a discard for another handle", "discard", { handle: OTHER_HANDLE, state: "discarded" }],
    ["a diagnosis for another handle", "diagnose", diagnosisData({ handle: OTHER_HANDLE })],
  ];
  for (const [name, command, data] of untrusted) {
    test(`does not trust ${name}`, async () => {
      const cli = recorder(() => exited(successEnvelope(command, data)));
      const step = command === "discard" ? discardLink : rediagnoseLink;
      const view = await step(cli.run, HANDLE as Handle);
      expect(view.status).toBe("error");
      expect(row(view, "Error")).toBe("cli-unreadable");
      expect(view.handle).toBe(HANDLE as Handle);
      expectRedacted(view);
    });
  }
});

describe("error handling", () => {
  const outcomes: ReadonlyArray<readonly [string, RunOutcome, string]> = [
    ["a timeout", { kind: "timed-out" }, "cli-timed-out"],
    ["a missing bun", { kind: "spawn-failed" }, "cli-unavailable"],
    ["relative preferences", { kind: "settings-invalid" }, "settings-invalid"],
    ["oversized output", { kind: "output-too-large" }, "cli-unreadable"],
    ["non-JSON output", exited(`not json ${SYNTHETIC_LINK}`), "cli-unreadable"],
    [
      "a success envelope with a nonzero exit",
      exited(successEnvelope("capture", diagnosisData()), 1),
      "cli-unreadable",
    ],
    [
      "a success envelope without a valid handle",
      exited(successEnvelope("capture", diagnosisData({ handle: "x" }))),
      "cli-unreadable",
    ],
  ];
  for (const [name, outcome, code] of outcomes) {
    test(`maps ${name} to ${code}`, async () => {
      const cli = recorder(() => outcome);
      const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
      expect(view.status).toBe("error");
      expect(row(view, "Error")).toBe(code);
      expect(view.handle).toBeNull();
      expectRedacted(view);
    });
  }

  test("a throwing runner still yields a view", async () => {
    const view = await checkCopiedLink({
      readClipboard: clipboard(SYNTHETIC_LINK).readClipboard,
      run: () => Promise.reject(new Error(SYNTHETIC_LINK)),
    });
    expect(row(view, "Error")).toBe("cli-unavailable");
    expectRedacted(view);
  });

  test("a throw while building the view still yields a view", async () => {
    // An outcome whose fields throw on read stands in for any unforeseen fault after the run.
    const hostile = {
      get kind(): never {
        throw new Error(SYNTHETIC_LINK);
      },
    } as unknown as RunOutcome;
    const first = await checkCopiedLink({
      readClipboard: clipboard(SYNTHETIC_LINK).readClipboard,
      run: async () => hostile,
    });
    const again = await rediagnoseLink(async () => hostile, HANDLE as Handle);
    expect(row(first, "Error")).toBe("extension-failed");
    expect(row(again, "Error")).toBe("extension-failed");
    expect(again.handle).toBe(HANDLE as Handle);
    expectRedacted(first);
  });

  // Independent oracle: next actions restated from the merged link CLI's repair table, so each
  // says what the CLI already did (for example, deleted a record) rather than guessing.
  const refusals: ReadonlyArray<readonly [unknown, number, string, RegExp]> = [
    ["not-a-single-link", 2, "not-a-single-link", /^Nothing was stored\. Copy the link again/],
    ["invalid-usage", 2, "invalid-usage", /disagree on the command shape, so copying again will not help/],
    ["link-expired", 3, "link-expired", /expired and the CLI deleted its record\. Copy the link again/],
    ["unsafe-link-record", 3, "unsafe-link-record", /the CLI deleted it unread\. Copy the link again/],
    [
      "query-dependent-decision",
      3,
      "query-dependent-decision",
      /^Nothing was stored\. The rule matcher .* a recapture repeats this refusal\. .* Report it/,
    ],
    ["too-many-links", 3, "too-many-links", /List live handles and discard finished ones/],
    ["source-changed", 3, "source-changed", /^The rule source changed during diagnosis\. Run the check again\.$/],
    [
      "unsafe-tools-home",
      2,
      "unsafe-tools-home",
      /^MONASH_TOOLS_HOME is set but is not a private folder, so the CLI read and wrote nothing\. .*mode 700, or unset it/,
    ],
    // A well-formed code the extension does not know is not rendered: only known codes are.
    ["future-cause-code", 3, "unrecognized", /Inspect the refusal there\.$/],
    [SYNTHETIC_LINK, 3, "unrecognized", /Inspect the refusal there\.$/],
  ];
  for (const [cause, exitCode, shown, next] of refusals) {
    test(`shows refusal ${shown === "unrecognized" ? String(cause).slice(0, 20) : shown} with an extension-owned next action`, async () => {
      const cli = recorder(() => exited(refusalEnvelope("capture", cause, exitCode), exitCode));
      const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
      expect(view.status).toBe("refused");
      expect(row(view, "Cause")).toBe(shown);
      expect(row(view, "Exit code")).toBe(String(exitCode));
      expect(view.nextAction).toMatch(next);
      expectRedacted(view);
    });
  }

  test("shows a failed (internal) envelope as a refusal with a terminal next action", async () => {
    const cli = recorder(() => exited(refusalEnvelope("capture", "internal-error", 1, "failed"), 1));
    const view = await checkCopiedLink({ readClipboard: clipboard(SYNTHETIC_LINK).readClipboard, run: cli.run });
    expect(view.status).toBe("refused");
    expect(row(view, "Cause")).toBe("internal-error");
    expect(row(view, "Exit code")).toBe("1");
    expect(view.nextAction).toMatch(/failed internally/);
  });

  test("a refusal that ends the handle drops it, so no handle action is offered", async () => {
    const cli = recorder(() => exited(refusalEnvelope("diagnose", "link-missing", 3), 3));
    const view = await rediagnoseLink(cli.run, HANDLE as Handle);
    expect(view.status).toBe("refused");
    expect(view.handle).toBeNull();
  });

  for (const [cause, exitCode] of [
    ["source-changed", 3],
    ["unsafe-tools-home", 2],
  ] as const) {
    test(`a refused diagnose (${cause}) keeps the handle so the link can still be discarded`, async () => {
      const cli = recorder(() => exited(refusalEnvelope("diagnose", cause, exitCode), exitCode));
      const view = await rediagnoseLink(cli.run, HANDLE as Handle);
      expect(view.status).toBe("refused");
      expect(view.handle).toBe(HANDLE as Handle);
    });
  }
});
