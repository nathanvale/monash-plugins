---
name: finicky-rules
description: "Finicky browser-routing rules: list, propose, add, update, or remove a work-profile route; test, draft-PR, or install the Finicky bundle."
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
- Human-mode `propose` and `inspect`, the full `git diff`, and the rule and
  fixture files print private values. Nathan views them in a separate plain
  terminal window. Agent tools and Claude Code `!` both write output into the
  transcript, so they stay on `--json`, `git diff --stat`, and rule IDs.
- Feed URLs and rule requests through stdin from the clipboard (`pbpaste |`)
  or a mode-600 file outside the repository. Command text, chat, commit
  messages, PR text, and vault notes carry rule IDs and kinds only.
- Ask Nathan to copy an example URL to the clipboard. A URL pasted into chat is
  already exposed: use the clipboard route anyway and never repeat it.

## Start

1. Work in an isolated task worktree and branch of this repository. Set `PKG`
   to its `plugins/monash-tools` directory and run commands there.
2. Read `bun run rules -- --help`, `bun run route-check -- --help`, and, for
   installation, `bun run install:finicky -- --help`.
3. Run `rules -- list --json`. Done: you hold the current revision and the
   opaque rule IDs.

## Change a route

Each step ends at its **Done** line; the next step starts only after it.

1. **Propose.** Run `propose --url - --json` from the clipboard. Done: an ok
   envelope, or the returned `repairQuestion` asked to Nathan and answered.
2. **Exact-scope review.** Ask Nathan to run human `propose` (and
   `inspect RULE_ID` for an update or removal) in his own terminal. Done:
   Nathan says he has seen the exact scope.
3. **Independent fixtures.** Nathan writes or explicitly accepts, in the
   test-owned fixture inventory, a positive fixture and, for every
   shared-service route, a negative neighbour that expects the personal
   fallback. The CLI's boundary example is a suggestion; it becomes evidence
   only through Nathan's explicit acceptance. Done: the fixture diff exists and
   Nathan authored or accepted it.
4. **Request.** For add or update, Nathan saves the one-rule JSON request to a
   mode-600 file outside the repository; the generated
   `browser-routing/rules.v1.schema.json` gives the shape. Removal takes a
   rule ID instead. Done: the file exists with mode 600.
5. **Scope approval.** Nathan reviews the fixture diff and request in his own
   terminal, then approves this exact scope. Done: an explicit approval naming
   this edit. Approval of an earlier or different scope does not carry.
6. **Edit.** Run `add`, `update`, or `remove` with `--if-revision` and, for add
   or update, `--reviewed-scope` and the request file on stdin. Done: a new
   revision, or the refusal code and repair question reported. After
   `stale-source-revision`, re-list and restart at step 2 when the source
   changed.
7. **Test.** Run `bun run check` and `bun run build:finicky` from `PKG`;
   preview a representative link from the clipboard with
   `pbpaste | jq -Rc '{url: .}' | bun --silent run route-check -- --request - --json`.
   Done: every check green, or the failing output reported.
8. **Draft PR.** Stage named paths only, commit, push the task branch, and open
   a draft PR with `ghh`. Done: the draft PR link reported to Nathan for
   private diff review. A draft is not merged or installed.

## Install

Installation is separate from rule editing and follows exact source review.

1. `build`, then `preview` against the current target. Done: the candidate and
   installed identities reported, with no bytes changed.
2. Show Nathan the preview identities and ask for explicit approval to replace
   the live target. Done: approval naming this preview.
3. `apply`, then `verify`. Done: byte identity reported.
4. Report source, built, installed, Finicky-reloaded, and visibly routed as
   separate states; byte verification proves only the first three. Visible
   routing needs Nathan's own click in Chrome.

After an unknown outcome, run `recover` and inspect the target before any
retry. `rollback` restores a named prior installation and needs the same
explicit approval as `apply`.

## Boundaries

- A new or broadened positive work route needs Nathan's exact-scope approval.
  One example URL never widens a shared host.
- Chrome profiles, the default profile, and personal profile management belong
  elsewhere.
- Merge, live install, and live rollback each need Nathan's explicit approval.
