# Local headless proof

Prove an unauthenticated local candidate with the repository-pinned Playwright
from the proving actor's own worktree, process, port and browser context. Each
step ends on an observation bound to the candidate; a green process, HTTP
response or index closes only its own row. Keep probe scripts and evidence
outside the repository, with the private runtime evidence owner.

## Task contract

The lifecycle writes legitimate ignored runtime outputs into the proving
worktree: installed dependencies, a Doctor-built `dist`, Storybook and
optimizer caches and the Doctor session ledger. Run it as an ordinary
verification task that admits those outputs; a research or report-only task
whose contract forbids new files cannot host it. Keep authored source inside
the task's own edit boundary. Report task completion and cleanup separately
from the review verdict: a finished, cleaned-up task keeps a recorded review
FAIL as FAIL.

## Start and read readiness

1. Record the candidate (`git rev-parse HEAD` in the proving worktree) and the
   lockfile hash. Prove from an admitted worktree and complete the SDK's
   qualified fresh-worktree bootstrap there first; the pinned Playwright and
   workspace packages resolve only from an installed worktree, and a
   temporary clone may trigger the host's tool-trust prompt, resolved through
   the repository bootstrap owner. Resolve the pinned Playwright and browser
   from that worktree:
   `pnpm -C packages/portal-ui exec playwright --version` and
   `pnpm -C packages/portal-ui exec playwright install --dry-run chromium`
   report the version and install location without downloading. A missing
   pinned browser is a prerequisite gap for its repository owner, not a verdict
   and not an authorisation to install something else.
2. For Experience SDK Storybook, complete
   [SDK runtime selection](../../storybook/references/sdk-runtime.md) with an
   explicit free `--port`. On an occupied port Doctor reuses a healthy
   reachable Storybook (`existing_storybook_session_reused`,
   `used_tmux: false`) and otherwise returns `blocked` with
   `storybook_port_occupied`, leaving that process running. A reused service
   grants no ownership without the exact worktree, task, start identity and
   ledger evidence; for an owned proof choose another port. Workspace
   prerequisites follow that selection's start rule: record a prerequisite
   refusal, an informational `workspace_dependency_built`, or any manual
   workspace preparation that preceded the start, as its own row.
3. Readiness has two parts: Doctor's `doctor --url <started url>` status and
   findings, and the real `/index.json` containing the exact story or Docs ID.
   Disclose optional findings such as `storybook_manifests_unavailable`,
   `mcp_tools_unparseable` or `session: null` as their own rows with Doctor's
   `data.next_safe_action`; they describe MCP and manifest readiness, which
   rendered proof neither needs nor repairs. A `start` that reports
   `mcp_tools_ready` can still be followed by a `doctor` run blocked on
   `storybook_manifests_unavailable`: stop as a readiness failure, keep that
   finding visible, and run the teardown in step 8.

## Observe

4. Load the pinned `playwright` from the actual Portal UI package, as the
   proof script does: `createRequire(join(<portal-ui>, 'package.json'))`
   bound to that package, so a script outside the repository executes the
   repository-pinned bytes. A bare `import 'playwright'` from outside the
   repository does not resolve from Portal UI. Doctor's documented route
   `pnpm --dir packages/portal-ui exec node <script-or-stdin>` serves
   package-local scripts or stdin. Launch headless Chromium; give each
   observation its own fresh context with explicit viewport,
   `deviceScaleFactor`, locale and timezone; block service workers and
   non-loopback requests when the proof is local-only. A fresh context starts
   with empty storage, which keeps author and reviewer observations independent.
5. Open the explicit URL built from the actual index ID:
   `<url>/iframe.html?id=<id>&viewMode=story` for a story, the manager URL for
   sidebar and Docs. Wait for the target's role-based locator or the page's own
   heading, then `document.fonts.ready`. Read `innerWidth`, `innerHeight`,
   `devicePixelRatio` and `visualViewport.scale` from the page and keep them
   beside every measurement.
6. Observe from the DOM: visibility, `getBoundingClientRect()` geometry,
   `getComputedStyle()` values, an ARIA snapshot of the root and an empty
   page-error list. Focus after `focus()` proves focusability only; keyboard
   order needs real Tab and arrow key presses with the observed sequence. Real
   interaction states count as behaviour; forced pseudo-states prove visuals only.
7. Screenshot as PNG with `scale: 'device'` and keep the original bytes.
   Validate the 8-byte PNG signature and decode width and height from bytes 16
   to 23. For a viewport capture (`fullPage: false`, no clip) they equal
   viewport × emulated DPR (1280×900 at DPR 2 decodes to 2560×1800); for a
   full-page or clipped capture compare them with the recorded capture CSS
   rectangle × scale. `deviceScaleFactor` is emulated DPR, distinct from the
   display's native density and from browser zoom; `visualViewport.scale` 1
   means no pinch zoom. Browser zoom 200% is a different requirement; follow
   [proof boundaries](../../extension-verify-deliver/references/proof.md) when
   both are required. Inspect the decoded image, not only its existence.

## Tear down and retain

8. Wrap start-to-verdict in `try/finally`. In `finally`: close every context
   and browser and confirm `browser.isConnected()` is false; close the exact
   owned session with `storybook-doctor close --session <name>` (or `--port`);
   confirm that tmux session is absent, the port stops answering and its
   `sessions` ledger row is gone. Pre-existing tmux sessions and foreign
   processes stay as found. `finally` covers thrown errors; after an
   interrupted or killed run, read `sessions` and close any orphan owned row
   before claiming cleanup. Retain a session only while a review is explicitly
   in progress, and name who closes it.
9. Traces, HAR files and screenshots carry page content. Keep them with the
   private runtime evidence owner; put candidate, lockfile hash, story ID, URL,
   conditions, decoded dimensions and verdict in the handback.
10. Split the proof between author and reviewer. The author runs the full
    verification, steps 1 to 9, and hands back its receipts. One independent
    reviewer audits those receipts, then repeats a targeted critical lifecycle
    in its own fresh admitted worktree, session, port, browser and context
    against the same candidate: qualify bootstrap, Doctor start, readiness, the
    critical story and Docs renders with original screenshots, and teardown.
    The reviewer compares observations rather than trusting the author's
    server or screenshots, and reruns a full suite only for a gap the receipts
    leave open.

## Qualification limits

This route has proved the following, with receipts held privately and the
route run from plugin source:

- On one SDK candidate: Doctor-owned startup on an explicit port, refusal of a
  foreign non-Storybook port with that process preserved, separate author and
  reviewer browsers on a real indexed story, DOM visibility, focusability and
  geometry, isolated storage, PNG signature and decoded viewport × DPR
  dimensions, ARIA snapshots and traces, browser teardown, exact session, port
  and ledger cleanup with other sessions preserved, and the same cleanup after
  a deliberate failure thrown once one browser was open. A manifest-readiness
  failure after a ready start was observed separately and stopped with
  cleanup.
- On a later candidate, from fresh bootstrapped worktrees whose MRDS `dist`
  was absent before start: Doctor's build-gated start
  (`workspace_dependency_built`), foreign-port refusal, the components
  manifest read before any browser, visible story and Docs renders with
  optimized dependency requests returning 200, real Tab focus, original
  device-scale PNGs, traces, and teardown after both a normal finish and a
  deliberate ordinary thrown error.
- Concurrent isolation on that candidate: two actors in separate worktrees,
  ports, Doctor sessions, browser processes and profiles kept live servers
  overlapping, and left no owned or sentinel port, tmux or process residue
  after cleanup. An independent observer saw the separate browser processes
  and profiles at the start barrier, then sampled server and tmux overlap;
  it did not sample browsers continuously or witness simultaneous browser
  interactions. An earlier concurrent attempt failed a focus probe; that
  failure stays recorded.
- The lean review split of step 10 on that candidate: one independent
  reviewer audited both actors' receipts and repeated the targeted lifecycle;
  its final attempt passed in its own fresh worktree, port and browser, and
  its original images were inspected. An earlier reviewer attempt failed on a
  probe capture fault; that failure stays recorded.
- A successful native Projects lifecycle on that candidate: a later ordinary
  native task, with runtime outputs allowed, used a Pi worker for the actual
  browser lifecycle. Its targeted native Pi review audited that task's
  receipts and carried the same-source independent browser proof above; it
  did not repeat browser actions itself. The normal native check and review
  passed, then Projects removed the task worktree, as independently read back.
  An earlier native task's review FAIL and an earlier worker run's recorder
  defect stay recorded.

Still open, and reported as gaps rather than assumed: signal or interruption
cleanup, all-pages consistency, axe coverage, true browser zoom, hosted or
signed-in behaviour, manual or recipient acceptance, and any installed or
released plugin copy.
