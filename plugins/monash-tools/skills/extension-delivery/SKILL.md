---
name: extension-delivery
description: Start or continue a Monash extension delivery. Collect missing inputs, complete its Figma-based packet and roadmap, then route implementation, Storybook, verification and delivery.
---


**Input contract:** Extension identity and Figma link, or an existing packet and requested outcome. Meeting evidence and deadline are optional.

**Output contract:** Selected phase handback with candidate, evidence verdict, gaps and next owner.
# Extension delivery

Resolve the extension's current owner and requested phase before acting. Use
the existing packet and actors when continuing; EN01's family count, model
choices and release approvals are historical examples, not defaults.

## Start with the inputs

For a bare invocation, ask in one short message: "Which extension are we
starting (name or ID), and what is its Figma link? Meeting notes, a recording
or transcript, and a handover deadline are optional."

Reuse answers explicitly supplied for this request. Ask only for missing
required inputs; optional meeting material can be supplied later. For a
continuation, resolve the named existing packet and its retained sources
instead of repeating intake. Confirm the target when unrelated session or
repository context leaves it ambiguous.

For a new delivery, invoke `extension-packet` first and retain its
[preparation readiness](../extension-packet/SKILL.md#preparation-readiness)
result before implementation. Honour a preparation-only request by ending
at that handback. With implementation authorised, use
[frontend admission](../extension-frontend/SKILL.md#admit-the-unit) for the
Herdr project handoff before dispatch.

## Route the work

Read [owners](references/owners.md) for installed dependencies and source
boundaries. Select the applicable skill rather than loading every phase.

| Request | Skill | Result |
| --- | --- | --- |
| Figma or meeting to project and roadmap | [extension-packet](../extension-packet/SKILL.md) | Admitted sources, coverage and independently finishable slices |
| Build the accepted frontend slices | [extension-frontend](../extension-frontend/SKILL.md) | Real presentation, removable fixtures and production binding boundary |
| Inspect, start or repair a Storybook runtime | [storybook](../storybook/SKILL.md) | Target-specific URL, session ownership and health verdict |
| Create the extension's Storybook home | [extension-storybook](../extension-storybook/SKILL.md) | Working screens, journeys and copyable developer guidance |
| Check, package, deploy or hand over | [extension-verify-deliver](../extension-verify-deliver/SKILL.md) | Scoped proof and exact-candidate delivery receipts |
| Discover a shared MRDS gap | [mrds-feedback](../mrds-feedback/SKILL.md) | Versioned reproduction routed to the existing shared owner |
| Compare an implemented screen with admitted Figma | [extension-design-parity](../extension-design-parity/SKILL.md) | Measured visual differences and affected proof rows |
| Implement accepted form behaviour | [extension-forms](../extension-forms/SKILL.md) | Controlled form state, validation and caller action bindings |
| Connect admitted live data contracts | [extension-data](../extension-data/SKILL.md) | Validated requests, query state and explicit live integration proof |
| Qualify a shared component against supported Path | [mrds-component-parity](../mrds-component-parity/SKILL.md) | Exact component compatibility and visual evidence |
| Explicit user request to mine a completed run | [extension-retro](../extension-retro/SKILL.md) | Evidence-ranked retrospective using Matt Pocock's installed retro |

Use `extension-*` for extension outcomes and `mrds-*` for shared package
outcomes. Forms and live data are conditional branches of implementation;
frontend fixtures can proceed within their admitted scope. Runtime health and
parallel session ownership belong to `monash-tools:storybook`. The four
Storybook entry points and optional variant matrix are one
`extension-storybook` outcome.

For browser steps, read [native browser work](references/browser.md). Pass a
bounded proof request to the equipped Codex owner when the current actor lacks
that capability; record returned observations against the exact candidate.

## Continue across phases

1. Read the requested outcome, accepted decisions, current source and latest
   evidence. Identify the next unfinished requirement, its owner and available
   safe action. A deployed preview does not establish full acceptance.
2. Carry forward the packet revision, admitted frame/state identifiers,
   coverage rows, owned paths, dependency identity and open decisions. Reuse
   evidence only after checking its candidate and scope still match.
3. Have the selected phase produce its stated result. Keep unadmitted source,
   unimplemented states and unproved checks visible in the same packet.
4. Route shared package findings through `mrds-feedback` while independent
   admitted extension work continues. Integrate a repair only from its exact
   qualified package handoff.
5. Report the phase result, evidence and next owner. Distinguish implemented,
   tested, committed, deployed, delivered and accepted.

## Authority

Use the caller's repository, vault and coordination rules. Planning and
retrospectives remain read-only unless changes are requested. Delegate only
with existing authority and compatible path ownership; keep browser work with
the equipped Codex owner. Carry scoped release and deployment approval forward;
keep external publication in the foreground.

Finish when the requested phase meets its criteria. Retain the full extension
goal when later phases or acceptance remain open.
