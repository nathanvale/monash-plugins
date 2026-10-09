---
name: storybook
description: Inspect, start, repair or test a Storybook runtime. Use Storybook doctor for SDK diagnostics and task-owned sessions, and Codex native browsing for live proof.
---


**Input contract:** Repository/package, candidate/diff, action (inspect, start, repair or test), requested focused checks and any known URL, port, session or task owner.

**Output contract:** Runtime handback with target/candidate, verified URL/port, task ownership disposition, relevant start identity, health limits, focused check results and next action.
# Storybook runtime

Serve runtime requests from `extension-storybook` authoring, verification,
parity or a direct caller. Read target config, scripts and public component
docs first; discover missing runtime facts.

## Run

1. SDK only (steps 1 through 5): discover the doctor's current contract:
   `pnpm -C packages/portal-ui exec storybook-doctor commands --json`.
   Read `help <command>` for flags and repairs. Source owner:
   `packages/portal-ui/tools/storybook-doctor/`. Use this package-local front door.
2. Treat an inherited `STORYBOOK_URL` as unverified: doctor defaults to it and
   skips discovery while it is set. Pass the observed URL as `--url` to every
   URL-taking command. To discover, remove the variable for that invocation
   only, for example `env -u STORYBOOK_URL pnpm -C packages/portal-ui exec ...`;
   leave the shell and other agents' environments unchanged.
   Inspect `sessions --repo <target-package> --json`, then run
   `doctor --repo <target-package> --url <observed-url> --json` for a known target.
   With no URL, let doctor discover candidates; apply step 3 before selection.
   Read `status`, findings and `data.next_safe_action`; exit code or manager
   reachability alone does not prove a usable target.
3. A session is task-owned only when its live ledger entry and process, target
   path, start identity and this task's provenance all match.
   `data.start.used_tmux: true` alone is insufficient. `used_tmux: false` means
   this call created no managed session; it may still reuse a same-task session
   that meets this rule. Every other server, including an
   `existing_storybook_session_reused` start, is attached or unowned. Prove the
   rendered candidate separately from process tracking before reuse. Record URL,
   port and start identity in private runtime state.
4. Start through doctor only when needed; read `help start` and use an explicit
   available `--port` for parallel sessions; doctor-owned starts require tmux.
   Take URLs from reachable `data.session` or successful `data.start`, then apply
   step 3 before claiming the session; never assume a default port. Parallel
   source agents own separate ports and task sessions.
5. For collisions, stale sessions or manager/theme changes, follow the named
   diagnostic repair through the actual owner. Close or restart only a task-owned
   session; leave attached and unowned servers, including other agents' and
   human sessions, running. Re-run doctor with the exact repaired URL and confirm
   target, new start identity where restarted, manager and required manifests.
   After a restart, or when hot reload is absent or unproved, have the browser
   owner reload the tab through the documented native API and confirm the
   rendered candidate; server health alone does not refresh an open tab.
6. Standalone: use its actual scripts, taxonomy, diagnostics and session owner.
   Verify emitted URL/candidate; missing SDK tools or MCP does not block this branch.
7. Give the equipped Codex owner candidate, URL/story, state, viewport, action
   and expected observation under the [browser contract](../extension-delivery/references/browser.md).
   Honour `@Chrome` even locally and preserve its signed-in session; otherwise
   suitable local work may use native in-app browsing. One browser operator
   sequences actions while source agents work independently on owned ports.
8. Discover optional native Storybook MCP tools and schemas before calling them;
   SDK `mcp-call` offers serial transport. Inspect the actual story index/docs.
   A missing `/mcp` may still leave usable `data.session` fields. A missing
   addon or config can return early with `session: null`; then take independent
   native observations of the exact target, retain the MCP failure and report
   doctor's actual status. Install MCP only when MCP itself is in scope.
9. Run the focused interaction, accessibility and applicable registry checks the
   caller requests. In SDK, inspect `run-storybook-tests --help` and
   `check-agent-registry --help` through the Portal UI front door and use the
   discovered package runner. Preserve failed optional MCP results.
10. Retain sessions for continued review or close task-owned sessions when done.
    Record friction via doctor's `issue` when its destination is in scope;
    otherwise return the finding.

## Hand back

Return the output contract fields and blockers for the caller to consume before
using that instance. Keep sensitive process and browser identifiers and
credentials in private runtime state. Runtime health proves no visual parity,
hosted integration or final acceptance.
