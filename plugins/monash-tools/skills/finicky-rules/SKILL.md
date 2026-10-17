---
name: finicky-rules
description: "Diagnose Finicky profile routing, change work rules, or build, install and recover the Finicky bundle."
---

# Finicky Rules

Read the package CLIs' `--help` for commands, flags, request shapes, exit codes
and repair questions. Follow the privacy boundary and selected journey below.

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
  **[Check a link](references/check-link.md)** step 3: the original misdirected link and, for an update,
  the new-scope example.
- When a handle expires or is refused, Nathan copies the link again and
  **[Check a link](references/check-link.md)** step 1 returns a new handle with the same `expected` role.
  The new handle replaces the old one in every later step, including an
  update's new-scope proposal.
- Ask Nathan to copy an example URL to the clipboard. A URL pasted into chat is
  already exposed: use the clipboard route anyway and never repeat it.

## Start

1. Work in an isolated task worktree and branch of this repository. Inside a
   herdr-projects 1.x board task, that is the board's own worktree and branch;
   create no second one. Set `PKG` to its `plugins/monash-tools` directory and
   run commands there.
2. Read `bun run rules -- --help`, `bun run link -- --help`, and, for
   installation, `bun run install:finicky -- --help`.
3. Run `rules -- list --json`. Done: you hold the current revision and the
   opaque rule IDs.

## Add Work Link in Raycast

For the Raycast captured-link add journey, read [add work link in raycast](references/raycast-add.md).

## Check a link

When a link opens in the wrong profile or a captured-handle journey finishes, read [check a link](references/check-link.md).

## Change a route

Before adding, updating or removing a route, read [change a route](references/change-route.md).

## Install

Before build/preview/apply, recovery, live install or rollback, read [install](references/installation.md).

## Boundaries

- A new or broadened positive work route needs Nathan's exact-scope approval.
  One example URL never widens a shared host.
- Chrome profiles, the default profile, and personal profile management belong
  elsewhere.
- Merge, live install, and live rollback each need Nathan's explicit approval.
