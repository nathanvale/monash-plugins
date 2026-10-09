---
name: extension-delivery
description: Prepare or continue a Monash extension frontend handover from Figma through its project packet, implementation, Storybook, verification and delivery.
---

# Extension delivery

Resolve the extension's current owner and requested phase before acting. Use
the existing packet and actors when continuing; EN01's family count, model
choices and release approvals are historical examples, not defaults.

## Route the work

Read [owners](references/owners.md) for installed dependencies and source
boundaries. Select the applicable skill rather than loading every phase.

| Request | Skill | Result |
| --- | --- | --- |
| Figma or meeting to project and roadmap | [extension-packet](../extension-packet/SKILL.md) | Admitted sources, coverage and independently finishable slices |
| Build the accepted frontend slices | [extension-frontend](../extension-frontend/SKILL.md) | Real presentation, removable fixtures and production binding boundary |
| Create the extension's Storybook home | [extension-storybook](../extension-storybook/SKILL.md) | Working screens, journeys and copyable developer guidance |
| Check, package, deploy or hand over | [extension-verify-deliver](../extension-verify-deliver/SKILL.md) | Scoped proof and exact-candidate delivery receipts |
| Discover a shared MRDS gap | [mrds-feedback](../mrds-feedback/SKILL.md) | Versioned reproduction routed to the existing shared owner |
| Mine a completed run for improvements | [extension-retro](../extension-retro/SKILL.md) | Evidence-ranked retrospective using Matt Pocock's installed retro |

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
