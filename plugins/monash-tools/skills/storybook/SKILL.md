---
name: storybook
description: Inspect, start, repair or test a Storybook runtime and page consistency. Use Storybook doctor for SDK diagnostics and task-owned sessions, and Codex native browsing for live proof.
---

# Storybook runtime

**Input contract:** Repository/package, candidate/diff, action (inspect, start, repair or test), requested focused checks and any known URL, port, session or task owner.

**Output contract:** Runtime handback with target/candidate, verified URL/port, task ownership disposition, relevant start identity, health limits, focused check results and next action.

Serve runtime requests from `extension-storybook` authoring, verification,
parity or a direct caller. Read target config, scripts and public component
docs first; discover missing runtime facts.

For Docs authoring, page consistency reviews or publication checks, apply
[page consistency](references/page-consistency.md). It covers every Overview
and the affected story families, including library pages.

## Run

1. For an Experience SDK target, read and complete
   [SDK runtime selection and repair](references/sdk-runtime.md) before
   returning a usable URL or changing a session. It supplies Doctor discovery,
   explicit URL/port arguments, ownership evidence and healthy readback under
   the common rules below.
2. Standalone: use its actual scripts, taxonomy, diagnostics and session owner.
   Verify emitted URL/candidate; missing SDK tools or MCP does not block this branch.
3. Use explicit available ports and separate task sessions for parallel source
   work; never assume a default port. Claim task ownership only when live
   ownership evidence and process, target path, start identity and this task's
   provenance all match. Close or restart only a task-owned session; leave
   attached and unowned servers, including other agents' and human sessions,
   running. Prove the rendered candidate separately from process tracking.
   After a restart, or when hot reload is absent or unproved, have the browser
   owner reload the tab through the documented native API and confirm the
   rendered candidate.
4. Give the equipped Codex owner candidate, URL/story, state, viewport, action
   and expected observation under the [browser contract](../extension-delivery/references/browser.md).
   Honour `@Chrome` even locally and preserve its signed-in session; otherwise
   suitable local work may use native in-app browsing. One browser operator
   sequences actions while source agents work independently on owned ports.
5. Discover optional native Storybook MCP tools and schemas before calling them;
   SDK `mcp-call` offers serial transport. Inspect the actual story index/docs.
   A missing `/mcp` may still leave usable `data.session` fields. A missing
   addon or config can return early with `session: null`; then take independent
   native observations of the exact target, retain the MCP failure and report
   doctor's actual status. Install MCP only when MCP itself is in scope.
6. Run the focused interaction, accessibility and applicable registry checks the
   caller requests. In SDK, inspect `run-storybook-tests --help` and
   `check-agent-registry --help` through the Portal UI front door and use the
   discovered package runner. Preserve failed optional MCP results.
7. Retain sessions for continued review or close task-owned sessions when done.
    Record friction via doctor's `issue` when its destination is in scope;
    otherwise return the finding.

## Hand back

Return the output contract fields and blockers for the caller to consume before
using that instance. Keep sensitive process and browser identifiers and
credentials in private runtime state. Runtime health proves no visual parity,
hosted integration or final acceptance.
