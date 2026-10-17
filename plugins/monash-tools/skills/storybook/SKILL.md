---
name: storybook
description: "Inspect, start, repair or test a Storybook runtime, or check page and Docs consistency, with verified candidate, explicit port and task-owned session custody."
---

# Inspect or operate a Storybook runtime

Resolve repository/package, candidate/diff, requested inspect/start/repair/test
scope, focused checks and known URL/port/session. Read target config, scripts
and public docs; discover missing facts. For Docs authoring, consistency or
publication, apply [page consistency](references/page-consistency.md).

## Run

1. For Experience SDK, complete [SDK runtime selection](references/sdk-runtime.md)
   before returning a usable URL or changing a session. It owns Doctor
   discovery, URL/port arguments and healthy ownership readback.
2. For standalone targets, use actual scripts, taxonomy, diagnostics and owner.
   Verify emitted URL and candidate. Missing SDK tools/MCP do not block them.
3. Use explicit available ports and separate task sessions for parallel source
   work. Claim ownership only when live ownership evidence, live process,
   target path, start identity and task provenance all match. Restart/close
   only task-owned sessions; attached/unowned sessions, including other humans'
   or agents', stay running.
   Prove rendered candidate separately from process tracking. After restart,
   absent or unproved hot reload, have the browser owner reload through the
   native API and verify the rendered candidate.
4. Give the equipped Codex owner candidate, URL/story, state, viewport, action
   and expected observation through [native browser work](../extension-delivery/references/browser.md).
   Honour `@Chrome` locally and preserve its signed-in session; otherwise
   suitable local work can use native in-app browsing. One browser operator
   sequences actions while source workers use owned ports independently.
5. Discover optional native Storybook MCP tools/schemas before calls; SDK
   `mcp-call` provides serial transport. Inspect actual index/docs. Missing
   `/mcp` may leave usable `data.session`; missing addon/config may return
   `session: null`. Then observe the exact target natively and retain the
   MCP failure and actual Doctor status. Install MCP only when in scope.
6. Run requested focused interaction/accessibility/registry checks. In SDK,
   discover `run-storybook-tests --help` and `check-agent-registry --help`
   through the Portal UI front door and actual package runner.
7. Retain sessions for review or close only task-owned sessions when done.
   Inside a herdr-projects board task, close task-owned sessions before the turn
   ends unless a review is explicitly in progress: a running session keeps the
   task's space and worktree from being cleaned up.
   File Doctor `issue` friction only when its destination is in scope;
   otherwise return the finding.

## Hand back

Return target/candidate, observed URL/port, ownership disposition, relevant start
identity, health limits, check results, blockers and next action. Keep sensitive
process/browser IDs and credentials in private runtime state. Runtime health
proves no visual parity, hosted integration or final acceptance.
