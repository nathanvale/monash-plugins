---
name: finicky-rules
description: "Finicky browser-routing rules: list rules, diagnose a link that opens in the wrong profile, or add, update, or remove a work-profile route; build, install, recover, or roll back the Finicky bundle."
---

# Finicky Rules

The package CLIs own commands, flags, request shapes, exit codes, and repair
questions; read them from `--help`. This skill owns the order, the approval
gates, and privacy.

## Privacy

Private values are hosts, paths, URLs, bundle IDs, rule JSON, and fixture
literals. They live only in the private rule file, the test-owned fixture
inventory, mode-600 request files, and Nathan's own Raycast or terminal.

- Agent-run CLIs use `bun --silent run ... --json` and read only the redacted
  envelope. Raycast's Add Work Link uses `--reveal-scope` only for Nathan's
  local review view; keep that envelope out of agent transcripts.
- For terminal edits, Nathan writes hand-authored fixture and request text in
  his own editor. For a captured-link add in Raycast, the CLI writes
  `tests/browser-routing/fixtures.added.v1.json` from two captured links. The
  agent never reads or writes private rule, fixture, or request text; it works
  from redacted `--json` envelopes, `git diff --stat`, and rule IDs.
- Human-mode `propose` and `inspect` and the full `git diff` print private
  values. Nathan views them in a separate plain terminal window. Agent tools
  and Claude Code `!` both write output into the transcript.
- A link enters through `link capture` and its handle generates an add or
  update in memory. Add Work Link captures the work link from the clipboard
  and a separately chosen personal example from its form. Any other rule
  request enters through a mode-600 file outside the repository.
  Command text, chat, commit messages, PR text, and vault notes carry rule
  IDs, kinds, capture handles, and revision hashes only.
- A capture `handle` is an opaque ID that names the captured link; every later
  step uses the handle, so a changed clipboard cannot change the link. `link
  --help` owns its expiry and retention.
- Hold every handle a journey captures, with its `expected` role, until
  **Check a link** step 3: the original misdirected link and, for an update,
  the new-scope example.
- When a handle expires or is refused, Nathan copies the link again and
  **Check a link** step 1 returns a new handle with the same `expected` role.
  The new handle replaces the old one in every later step, including an
  update's new-scope proposal.
- Ask Nathan to copy an example URL to the clipboard. A URL pasted into chat is
  already exposed: use the clipboard route anyway and never repeat it.

## Start

1. Work in an isolated task worktree and branch of this repository. Set `PKG`
   to its `plugins/monash-tools` directory and run commands there.
2. Read `bun run rules -- --help`, `bun run link -- --help`, and, for
   installation, `bun run install:finicky -- --help`.
3. Run `rules -- list --json`. Done: you hold the current revision and the
   opaque rule IDs.

## Add Work Link in Raycast

1. Set the extension's Package Folder preference to `plugins/monash-tools` in
   a linked task-branch worktree. The CLI refuses the main checkout, detached
   HEAD, an in-progress merge, and rule and fixture files in different
   worktrees. Done: the chosen folder is a linked worktree on a task branch.
2. Copy one work link and run **Add Work Link**. Choose a path scope and enter a
   different page on the same host that should stay personal. Choose the
   personal page yourself; the CLI's suggested boundary is not independent
   evidence. Done: Raycast shows the host, path prefix, work destination,
   included work page, excluded personal page, and boundary example.
3. Review the worktree folder, branch, uncommitted file count, rule ID, and
   candidate revision before confirming. Confirmation asks the CLI to add the
   source rule and both generated fixtures under one guarded candidate. The
   CLI leaves an interruption journal when the paired write cannot finish;
   use Raycast's **Recover Interrupted Add** action before another edit. Done:
   Raycast reports whether source routing now matches the work link. A source
   write does not commit, build, install, reload Finicky, or open a browser.
4. Have Nathan review the private source diff in his own terminal. Commit the
   approved source on its task branch, run the package checks, and use
   **Install** only after its separate approval. Done: source, commit, and
   installed states are reported separately.

The generated fixture file supplements `fixtures.ts`; it does not replace or
change hand-authored entries. The rule and both fixtures are validated together,
and the candidate revision binds both files. The CLI keeps query and fragment
out of its captured examples.

## Check a link

Go here when a link opens in the wrong profile. `link` reports this checkout's
source rule result and whether the installed bundle's bytes match this
checkout's build; Finicky reload and what Chrome did stay unverified. Run it
from `PKG` after **Start** step 1.

1. **Capture.** Ask Nathan to copy the link, then run
   `pbpaste | bun --silent run link -- capture --url - --expect work-profile --json`,
   with `--expect personal-profile` when it wrongly opened in work. Done: a
   `handle` and a `finding`, or the refusal `causeCode` and `repairAction`
   reported.
2. **Route.** Follow the `finding`; its `nextAction` names the exact command.
   - `source-missing-work-route`: go to **Change a route** with the handle.
   - `source-routes-to-work`: go to **Change a route** to update the rule
     named by `source.matchedRuleId`. Hold this handle for its step 7 only.
   - `install-differs-from-source` or `install-absent`: go to **Install**;
     rules stay unchanged.
   - `source-and-install-agree`: ask Nathan to confirm Finicky is running and
     to click the link himself.
   - Any other finding: report its cause and stop for repair.

   Done: the next branch named.
3. **Discard.** Every journey that holds a handle ends here: after
   `source-and-install-agree`, a stop for repair, **Change a route** step 8,
   or **Install** step 4. Run
   `bun --silent run link -- discard HANDLE --json` for each handle it
   captured. Done: `discarded` or `absent` reported.

## Change a route

Each step ends at its **Done** line; the next step starts only after it. Every
edit revalidates the whole fixture inventory, so fixtures change before the
rule does. A work-profile handle carries an add or update through steps 1 to
6. `REVISION` is the current `revision` from step 1 or `list`, and
`CANDIDATE` the approved `candidateRevision`. An update uses `update` in place
of `add`, and every command after step 1 repeats its `--path-depth N` when one
was given.

**Other edits.** A removal, or a scope a link cannot express (`exact-host`,
`host-suffix`, or `opener`), keeps steps 3, 5, 7, and 8 and replaces the
handle commands:

- Identify: run `bun --silent run rules -- inspect RULE_ID --json`; Nathan
  runs the same command without `--json` in his own terminal.
- Request: for an add or update, Nathan saves the one-rule JSON to a mode-600
  file outside the repository (`browser-routing/rules.v1.schema.json` gives
  the shape). Done: `stat -f %Lp` on its path prints `600`, never its
  contents.
- Check, then edit: run `add` or `update` with `--request -`,
  `--if-revision`, and `--check`, reading that file on stdin, or
  `bun --silent run rules -- remove RULE_ID --if-revision REVISION --check --json`.
  After step 5, repeat it with `--if-result CANDIDATE --reviewed-scope` in
  place of `--check` for an add or update, or `--if-result CANDIDATE` in place
  of `--check` for a removal. Done: the returned `revision` equals the approved
  `candidateRevision`, or the refusal code and repair question reported. After
  `candidate-changed`, Nathan's file changed since the check: return to the
  check and step 5.

1. **Propose.** Every `propose` takes a `work-profile` handle, because the
   generated rule is a work route; a `personal-profile` handle refuses
   `expectation-mismatch`.
   - Add: with the handle from **Check a link**, run
     `bun --silent run rules -- propose --url-handle HANDLE --json` for a
     `suggestedId`.
   - Update: `RULE_ID` is the existing rule, and `HANDLE` a work example of
     the new scope. After `source-routes-to-work`, first ask Nathan to copy a
     work example of the narrower scope, and run **Check a link** step 1 with
     `--expect work-profile`; use only its handle here, whatever its
     `finding`.

   Then run
   `bun --silent run rules -- propose --url-handle HANDLE --id RULE_ID --json`.
   A `change` of `same` leaves the rule file unchanged: `candidateRevision`
   equals `revision`, the fixtures stay, and step 6 writes nothing. Done: an
   ok envelope with `change`, `fixtureBinding`, `revision`, and
   `candidateRevision`, or each returned `repairQuestion` asked to Nathan and
   answered.
2. **Exact-scope review.** Give Nathan the same command without `--json` to
   run from `PKG` in his own terminal:
   `bun run rules -- propose --url-handle HANDLE --id RULE_ID`. It prints the
   current and proposed scope, the generated rule JSON, the destination, the
   boundary example, and `candidateRevision`. When Nathan chooses fewer
   leading path segments, repeat steps 1 and 2 with `--path-depth N`. Done:
   Nathan says he has seen the exact current and proposed scope.
3. **Fixtures.** Tell Nathan the lists and ID fields `fixtureBinding` names.
   He edits `fixtureInventory` in `tests/browser-routing/fixtures.ts` in his
   own editor: one entry in `positives` with its `expectedRuleId`, and one
   negative neighbour with its `positiveRuleId` and personal-fallback
   `expectedRuleId`, in `negatives` with a `fixtureId` equal to the rule's
   `negativeFixtureId`, or in `workNegatives`. For an add, he writes both; for
   an update, he retargets both to the new scope; for a removal, he retires
   every fixture that names the rule ID and, for an approved rule, its entry
   in `tests/browser-routing/approved-baseline.ts`. A narrowing's personal link makes a
   good neighbour, and a second work page makes a good positive. A neighbour
   counts as independent when Nathan chose it. For a rule generated from a
   handle, or a `url-prefix` scope a request adds or changes, the CLI refuses
   a neighbour equal to its own boundary example; it does not re-judge the
   neighbour of an unchanged scope.
   `validateFixtureInventory` in `browser-routing/rule-management.ts` owns
   the pairing. Done: Nathan
   confirms one positive and one neighbour for each added or updated rule ID,
   and `git diff --stat` lists `tests/browser-routing/fixtures.ts`.
4. **Check.** Run
   `bun --silent run rules -- add --url-handle HANDLE --id RULE_ID --if-revision REVISION --check --json`.
   Done: ok with the step 1 `candidateRevision`, or the refusal code, its
   fixture list `path`, and its repair question reported. A fixture refusal
   returns to step 3.
5. **Approval.** Nathan reviews the full fixture diff in his own terminal,
   then approves this exact edit. Done: an explicit approval naming the rule
   ID, a handle edit's `change`, and the first 12 characters of
   `candidateRevision`. Approval of an earlier or different edit does not
   carry.
6. **Edit.** Run
   `bun --silent run rules -- add --url-handle HANDLE --id RULE_ID --if-revision REVISION --if-result CANDIDATE --reviewed-scope --json`.
   Done: the returned `revision` equals the approved `candidateRevision`, or
   the refusal code and repair question reported. After `link-expired`,
   Nathan copies the same link again: repeat step 1 with the new handle, and
   when `candidateRevision` is unchanged, the approval holds and this step
   runs with the new handle; otherwise restart at step 2. After
   `stale-source-revision` or `candidate-changed`, re-list and restart at
   step 1.
7. **Test.** Run `bun run check` and `bun run build:finicky` from `PKG`. Then
   run `bun --silent run link -- diagnose HANDLE --json` for every held
   handle: after an update, both the original link and the new-scope example.
   Each diagnosis passes when its `source.destinationRole` equals that
   handle's own `expected`, and, after an add or update, a `work-profile`
   handle's `source.matchedRuleId` is the edited rule ID. A removal's original
   link passes on `personal-profile`. When a removal holds no handle, or its
   handle expects `work-profile`, ask Nathan: "Which profile should this link
   open in once RULE_ID is removed?" This proves source routing only;
   installed bytes, Finicky reload, and visible Chrome routing belong to
   **Install**. A diagnosis then usually reports
   `install-differs-from-source`: the recheck still passes on its `source`
   fields, and its `nextAction` points to **Install**, which keeps its own
   approval. Done: every check green and every held handle passing, or
   the failing output or unanswered question reported.
8. **Draft PR.** Stage named paths only, commit, push the task branch, and open
   a draft PR with `ghh`. Done: the draft PR link reported to Nathan for
   private diff review. A draft is not merged or installed. Then go to
   **Check a link** step 3.

## Install

Installation is separate from rule editing and follows exact source review.

1. `build`, then `preview` against the current target. Done: the candidate and
   installed identities reported, with no bytes changed.
2. Show Nathan the preview identities and ask for explicit approval to replace
   the live target. Done: approval naming this preview.
3. `apply`, then `verify`. Done: byte identity reported.
4. Report source, built, installed, Finicky-reloaded, and visibly routed as
   separate states; byte verification proves only the first three. Visible
   routing needs Nathan's own click in Chrome. Then go to **Check a link**
   step 3.

After an unknown outcome, run `recover` and report its result before any
retry. When `recover` reports an observed target hash, or `null` for an absent
target, show Nathan that value; run `resolve` only with the value he
acknowledges, because acknowledging it accepts the target as it now stands.
`rollback` restores a named prior installation and needs the same explicit
approval as `apply`.

## Boundaries

- A new or broadened positive work route needs Nathan's exact-scope approval.
  One example URL never widens a shared host.
- Chrome profiles, the default profile, and personal profile management belong
  elsewhere.
- Merge, live install, and live rollback each need Nathan's explicit approval.
