# Finicky Link Check (private Raycast prototype)

Status: prototype candidate. Never publish it, never run `ray develop` or `ray publish`, and never
import it into Raycast without Nathan's separate decision. The vault packet
`projects/context-aware-browser-routing` owns the goal. The planned trial and live UI canary are
separate steps.

## What it does

One view command, **Check Copied Link**:

1. Reads the clipboard once and accepts only one http(s) link with no user name or password.
   Anything else shows a value-free empty state, and no process starts.
2. Runs `bun --silent run link -- capture --url - --expect work-profile --json` in the configured
   `monash-tools` folder. The link goes on stdin only. There is no shell, stderr is discarded, and
   nothing is logged or stored.
3. Shows a redacted diagnosis in which every value is allowlisted by value: the source, installed,
   reload and visible states, the finding, and a next action that this extension owns. The CLI's
   free text is never rendered.
4. Actions: **Copy Handle** (concealed from clipboard history), **Diagnose Again** (`⌘R`, uses
   the handle) and **Discard Link** (`⌃X`, `link discard HANDLE`).

Exact scope review, rule approval, fixtures, PRs and installation stay in Nathan's own terminal
with the Finicky rules skill. The extension opens no browser and uses no deeplinks, LocalStorage,
cache or AI tools. `tests/surface-guard.test.ts` pins that surface.

## Preferences

- **Bun Executable**: absolute path to `bun`. Raycast's Node process does not see mise shims.
- **monash-tools Package Folder**: the `plugins/monash-tools` checkout that has the `link`
  script.

## Checks

```sh
bun install --frozen-lockfile
bun run check   # typecheck, ray lint, bun tests, ray build -e dist -o dist
```

Keep `-o dist` on every build. Without it, `ray build` writes into
`~/.config/raycast/extensions`, which the live app reads.

## Seam with the link CLI

The extension depends only on the `link` script's three subcommands, the Contract Core 2.0
envelope, and these `data` fields:

- `handle`, `expected`, `expiresAt` and `queryOrFragmentDropped`
- `source.{state,revision,outcome,destinationRole,matchedRuleId,evidence,reason}`
- `installed.{targetState,bytesMatchCheckoutBuild}`
- `finickyReload`, `visibleRoute` and `finding`
- on refusal, `causeCode` and `exitCode`

An unknown finding or cause renders as `unrecognized` with a generic next action.
