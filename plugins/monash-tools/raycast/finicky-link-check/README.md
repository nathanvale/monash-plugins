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
3. Shows a redacted diagnosis. Each rendered value is a known enum member, a value matching a
   narrow pattern (handle, rule ID, revision, a real expiry instant), or a sentence this
   extension owns. That covers the source, installed, reload and visible states, the finding, and
   on refusal the cause code, which must be one of the CLI's known codes. Anything else shows as
   `unrecognized`. The CLI's free text is never rendered. **Target location** says whether the
   CLI checked the normal home target or an alternate one set by `MONASH_TOOLS_HOME`. Any location
   other than the normal home also qualifies the heading and the **Installed target** value and
   opens the next action with a caution, so an alternate or unknown target never passes for the one Finicky
   reads. The location is shown as a label only, never as a path.
4. Actions: **Copy Handle** (concealed from clipboard history), **Diagnose Again** (`⌘R`, uses
   the handle) and **Discard Link** (`⌃X`, `link discard HANDLE`).

Exact scope review, rule approval, fixtures, PRs and installation stay in Nathan's own terminal
with the Finicky rules skill. The extension opens no browser and uses no deeplinks, LocalStorage,
cache or AI tools. `tests/surface-guard.test.ts` pins that surface.

## Preferences

- **Bun Executable**: absolute path to `bun`. Raycast's Node process does not see mise shims.
- **monash-tools Package Folder**: the `plugins/monash-tools` checkout that has the `link`
  script.

Point the package folder at an unmodified `plugins/monash-tools` checkout; that is the only
supported setup. The Target location label comes from the CLI's `defaultsSource`, which reports
only whether `MONASH_TOOLS_HOME` moved the default target. A custom package whose `link` script
bakes in `--target` (as the contract test's wrappers do) still reports `home`, so the view would
say `normal home` for a target that is not the normal one.

## Checks

```sh
bun install --frozen-lockfile                  # here, and once in plugins/monash-tools
bun run check   # typecheck, ESLint and Prettier, bun tests, ray build -e dist -o dist
```

Keep `-o dist` on every build. Without it, `ray build` writes into
`~/.config/raycast/extensions`, which the live app reads. Running the build with `HOME` set to a
scratch folder also proves that.

`bun run lint:manifest` runs `ray lint`, which adds manifest validation but sends the manifest
`author` to raycast.com. It is kept out of `check` so routine checks stay offline. Nathan chose
`author: "nathan_vale"` (his Raycast username) and `license: "MIT"`, the only value Raycast's
manifest schema accepts; the extension stays private and unpublished.

`tests/cli-contract.test.ts` runs against the merged link CLI in this checkout. It needs
`plugins/monash-tools/node_modules`, and it uses synthetic `.invalid` links, a hand-written rule
source, and temporary state, target and `HOME` folders.

## Seam with the link CLI

The extension depends only on the `link` script's three subcommands, the Contract Core 2.0
envelope, and these `data` fields:

- `handle`, `expected`, `expiresAt` and `queryOrFragmentDropped`
- `source.{state,revision,outcome,destinationRole,matchedRuleId,evidence,reason}`
- `installed.{targetState,bytesMatchCheckoutBuild}`
- `finickyReload`, `visibleRoute`, `finding` and `defaultsSource` (`home` or `override`)
- on refusal, `causeCode` and `exitCode`
- on discard, `handle` and `state`

A success envelope counts only with exit code 0 and, for Diagnose Again and Discard Link, the
handle that was asked about; a discard must also name `discarded` or `absent`. An unknown finding
or cause renders as `unrecognized` with a generic next action. A refusal after which the CLI holds
no record (for example `link-missing` or `unsafe-link-record`) drops the handle, so no handle
action is offered.

`tests/cli-contract.test.ts` pins the seam: every extension call must fit a usage line from
`link --help`, the extension must know every cause code in the CLI's repair table, every finding,
and every matcher reject reason, and the production runner must render capture, diagnose, discard
and a dead handle from the real CLI without any link text. It also runs the real CLI with a
private `MONASH_TOOLS_HOME`, which must render as the alternate target, and with an unsafe one,
which must be refused before anything is stored.
