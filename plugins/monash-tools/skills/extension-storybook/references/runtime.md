# Runtime discovery

Read the selected repository's package scripts, Storybook config, component
source/docs and existing runtime ownership first. Choose the matching branch;
SDK tools are not prerequisites for a standalone extension.

## Experience SDK with Portal UI tools

The SDK owns these runtime implementations. Discover their current commands:

```sh
pnpm -C packages/portal-ui exec storybook-doctor commands --json
pnpm -C packages/portal-ui exec storybook-doctor help doctor
pnpm -C packages/portal-ui exec run-storybook-tests --help
pnpm -C packages/portal-ui exec check-agent-registry --help
```

- Run `pnpm -C packages/portal-ui exec storybook-doctor doctor --repo <target-package> --json`.
  Pass `--url <observed-url>` for an existing server. Evaluate `status`,
  findings and `data.next_safe_action`, not exit code alone.
- Reuse a healthy target session. If startup is needed, inspect `help start`,
  then use `storybook-doctor start` through the same package-local invocation.
  Doctor-owned startup requires tmux. Follow its recovery action when blocked.
- Take the URL from `data.session.url` only with
  `data.session.manager_reachable`, or `data.start.url` only with `data.started`.
  If no usable URL is returned, follow the finding rather than constructing one.
- Read the live story index and generated manifests for story IDs and docs
  routes. For Portal UI sidebar/title changes, read
  `packages/portal-ui/STORYBOOK_TAXONOMY.md`.
- After manifest-facing story changes, audit the same observed URL with
  `pnpm -C packages/portal-ui exec check-agent-registry --storybook-url=<observed-url> --json`.
- If an optional MCP test runner is unavailable or fails, preserve its result
  and use the package runner:
  `pnpm -C packages/portal-ui exec run-storybook-tests --story-file <package-relative-story-file> --json`.
  These two tools have default commands, so no extra subcommand is needed.

## Standalone extension or another Storybook owner

- Use that repository's existing config, package-manager scripts and documented
  runtime to reuse or start its Storybook. Inspect their help/source before
  calling them. Take the URL from current startup output or the known live
  session and verify it belongs to the target candidate.
- Use the target's taxonomy and docs template. If no taxonomy is documented,
  preserve the existing story-title structure and name that gap when proposing
  a reorganisation. Portal UI taxonomy does not govern an unrelated repository.
- Discover its supported story index, docs routes, test runner and accessibility
  configuration. Run the relevant package checks. Missing SDK doctor, registry
  tooling or MCP does not hold valid standalone work; report only the required
  proof the target's actual capabilities cannot supply.

## Inspect and test in either branch

- Keep the observed URL and port explicit in later checks. After manager/theme
  edits, restart through the task-owned session's runtime owner. Reachability
  alone cannot prove manager bundle freshness.
- Browser observations follow the [browser contract](../../extension-delivery/references/browser.md),
  including an explicit `@Chrome` request for a local surface. Return actual
  story and Docs links from the index or browser.
- When the target exposes Storybook MCP, discover its current tools and schemas
  through the available native connector or its observed endpoint's `tools/list`.
  Use the discovered documentation, story instructions, preview or test
  capability appropriate to the task. Keep names and argument shapes in live
  discovery. For SDK doctor transport, read `help mcp-call` and call serially
  through its package-local entry. Otherwise use the available connector or
  documented endpoint transport. Persistent MCP configuration is outside
  ordinary Storybook work; MCP Porter is optional.
- Run affected story interaction and accessibility checks through the target's
  discovered runner. Run build and focused lint/test scripts after authoring.
  Derive API behavior from source and public docs; screenshots and simulated
  hover specimens do not prove keyboard, focus or callbacks.

## Recover and hand back

Inspect the existing runtime's diagnostics before starting another server.
For SDK doctor sessions, inspect `sessions` and `help close`; close only the
exact task-owned recorded session. Other runtimes retain their own shutdown
contract. Leave attached sessions with their original owner. Record SDK tool
friction with the discovered `issue` command when its local destination is in
scope; otherwise return expected/actual outcomes and the repair owner.

Report each check as passed, failed, partial or unavailable, with the candidate
and URL it inspected. If a required browser observation cannot be obtained,
continue independent source work and retain that proof gap. A local render or
automated accessibility pass does not establish hosted behavior, screen-reader
speech or recipient acceptance.
