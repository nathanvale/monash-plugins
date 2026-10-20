---
name: finicky-rules
description: "Diagnose Finicky profile routing, change work rules, or build, install and recover the Finicky bundle."
---

# Finicky Rules

Read the package CLIs' `--help` for commands, flags, request shapes, exit codes
and repair questions. Follow the privacy boundary and selected journey below.

## Privacy

Private values are hosts, paths, URLs, bundle IDs, rule JSON, and fixture
literals. For links Nathan has not shared with the agent, they live only in
the private rule file, the test-owned fixture inventory, mode-600 request
files, and Nathan's own Raycast or terminal.

- Agent-run CLIs use `bun --silent run ... --json` and read only the redacted
  envelope. Raycast's Add Work Link uses `--reveal-scope` only for Nathan's
  local review view; keep that envelope out of agent transcripts.
- For clipboard-only terminal edits, Nathan writes fixture and request text
  in his own editor. For a captured-link add in Raycast, the CLI writes
  `tests/browser-routing/fixtures.added.v1.json` from two captured links. The
  agent works with unshared private values only through redacted `--json` envelopes, `git diff --stat`, and rule IDs.
- Human-mode `propose` and `inspect` and the full `git diff` print private
  values. Nathan views them in a separate plain terminal window. Agent tools
  and Claude Code `!` both write output into the transcript.
- A link enters through `link capture` and its handle generates an add or
  update in memory. Add Work Link captures the work link from the clipboard
  and a separately chosen personal example from its form. Any other rule
  request enters through a mode-600 file outside the repository.
  Commit messages, PR text, and vault notes carry rule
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
- When Nathan supplies links in chat and asks to route them, use all supplied
  links directly through [Pasted links and batches](references/batch-links.md).
  Never ask him to copy those links again. Keep their values out of summaries
  and unrelated artifacts. Clipboard capture remains available for unshared links.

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

## Pasted links and batches

For links already supplied in chat, read
[pasted links and batches](references/batch-links.md). This route takes
precedence over clipboard-only steps below.

## Check a link

When a link opens in the wrong profile or a captured-handle journey finishes, read [check a link](references/check-link.md).

## Change a route

Before adding, updating or removing a route, read [change a route](references/change-route.md).

## Install

Before build/preview/apply, recovery, live install or rollback, read [install](references/installation.md).

## Boundaries

- A direct instruction to add supplied links approves their expressed scope.
  A work route beyond that scope needs Nathan's exact-scope approval.
  One example URL never widens a shared host.
- Chrome profiles, the default profile, and personal profile management belong
  elsewhere.
- Merge, live install, and live rollback each need Nathan's explicit approval.
