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
   absent or unproved hot reload, reload the page in the proving browser and
   verify the rendered candidate.
4. Route rendered inspection through [browser proof routing](../extension-delivery/references/browser.md).
   Local manager, Docs, sidebar, copy and interaction inspection of an
   unauthenticated candidate runs with the repository-pinned headless
   Playwright from this task's worktree, process and port under
   [local headless proof](../extension-delivery/references/local-proof.md):
   actual index IDs, explicit URLs, own browser context. Health or
   `/index.json` alone proves no rendered page. Honour `@Chrome` and signed-in
   or hosted targets through their native owner, who sequences that browser
   while source workers use owned ports independently.
5. Discover optional native Storybook MCP tools/schemas before calls; SDK
   `mcp-call` provides serial transport. Inspect actual index/docs. Missing
   `/mcp` may leave usable `data.session`; missing addon/config may return
   `session: null`. Then observe the exact target through step 4 and retain
   the MCP or manifest finding beside the actual Doctor status as its own row.
   Install MCP only when in scope.
6. Run requested focused interaction/accessibility/registry checks. In SDK,
   discover `run-storybook-tests --help` and `check-agent-registry --help`
   through the Portal UI front door and actual package runner.
7. Close task-owned sessions and proof browsers when done; retain a session
   only while a review explicitly keeps it, naming who closes it. Inside a
   herdr-projects board task, close them before the turn ends: a running
   session keeps the task's space and worktree from being cleaned up.
   File Doctor `issue` friction only when its destination is in scope;
   otherwise return the finding.

## Hand back

Return target/candidate, observed URL/port, ownership disposition, relevant start
identity, health limits, check results, blockers and next action. Keep sensitive
process/browser IDs and credentials in private runtime state. Runtime health
proves no visual parity, hosted integration or final acceptance.
