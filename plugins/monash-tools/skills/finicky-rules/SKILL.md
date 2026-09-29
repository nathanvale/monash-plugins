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
inventory, mode-600 request files, and Nathan's own terminal.

- Run every CLI with `bun --silent run ... --json` and read only the redacted
  envelope.
- Nathan writes fixture and request text in his own editor. The agent never
  reads or writes the text of the rule file, `tests/browser-routing/fixtures.ts`,
  or a request file; it works from `--json` envelopes, `git diff --stat`, and
  rule IDs, and changes the rule file only through the CLI.
- Human-mode `propose` and `inspect` and the full `git diff` print private
  values. Nathan views them in a separate plain terminal window. Agent tools
  and Claude Code `!` both write output into the transcript.
- A link enters once, from the clipboard, through `link capture` (**Check a
  link** step 1); a rule request enters through a mode-600 file outside the
  repository. Command text, chat, commit messages, PR text, and vault notes
  carry rule IDs, kinds, and capture handles only.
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
   - `source-routes-to-work`: go to **Change a route** for the named rule ID.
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
rule does.

1. **Identify.** For an add, run
   `bun --silent run rules -- propose --url-handle HANDLE --json` with the
   handle from **Check a link**; capture the example link there first when
   there is none. For an update or removal, run
   `bun --silent run rules -- inspect RULE_ID --json`; an update that changes
   scope also captures its new example link and proposes with that new handle.
   Done: ok envelopes, or each returned `repairQuestion` asked to Nathan and
   answered.
2. **Exact-scope review.** Give Nathan the same commands without `--json` to
   run from `PKG` in his own terminal, for example
   `bun run rules -- propose --url-handle HANDLE`. Done: Nathan says he has
   seen the exact current and proposed scope.
3. **Fixtures.** Nathan edits `fixtureInventory` in
   `tests/browser-routing/fixtures.ts` in his own editor. Every URL-matched
   work route pairs with exactly one fixture in `positives`, whose
   `expectedRuleId` is the rule ID, and one negative neighbour, whose
   `positiveRuleId` is the rule ID and whose `expectedRuleId` is the personal
   fallback rule ID:
   - Shared-service (`SHARED-PATH-` ID): the neighbour sits in `negatives`.
     Its `fixtureId` equals the rule's `negativeFixtureId`, which must be the
     rule ID with `NEG-SHARED-` in place of `SHARED-PATH-`.
   - Any other route: the neighbour sits in `workNegatives`.

   An opener route cannot satisfy these URL-only fixtures, so the CLI refuses
   it; report that to Nathan and stop at this step. For an add, write
   both fixtures; for an update, retarget both to the new scope; for a
   removal, retire every fixture that names the rule ID.
   `validateFixtureInventory` in `browser-routing/rule-management.ts` owns the
   pairing. The CLI's boundary example is only a suggestion; a neighbour
   counts as independent when Nathan wrote it. Done: Nathan confirms one
   positive and one neighbour for each added or updated rule ID, and
   `git diff --stat` lists `tests/browser-routing/fixtures.ts`.
4. **Request.** For an add or update, Nathan saves the one-rule JSON request
   to a mode-600 file outside the repository; the generated
   `browser-routing/rules.v1.schema.json` gives the shape, and a shared-service
   request carries the step 3 `negativeFixtureId`. A removal takes the rule ID
   instead. Done: `stat -f %Lp` on the request path prints `600`
   (metadata only, never the contents), or the rule ID is known.
5. **Approval.** Nathan reviews the full fixture diff and the request in his
   own terminal, then approves this exact edit: the scope for an add or
   update, the rule ID for a removal. Done: an explicit approval naming this
   edit. Approval of an earlier or different edit does not carry.
6. **Edit.** Run `add` or `update` with `--request -`, `--if-revision`, and
   `--reviewed-scope`, reading the request file on stdin; or run `remove` with
   the rule ID and `--if-revision`. Done: a new revision, or the refusal code
   and repair question reported. A fixture refusal returns to step 3. After
   `stale-source-revision`, re-list and restart at step 2 when the source
   changed.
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
   **Install**. Done: every check green and every held handle passing, or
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
