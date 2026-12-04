---
name: extension-delivery
description: "Start or resume a Monash extension delivery and route its next required phase from Figma packet through implementation, proof and handover."
---

# Coordinate an extension delivery

## Next safe actions

With no arguments, recover the extension and phase from the current request and
existing packet. Ask for the extension identity only when it remains ambiguous.
Default to source preparation until implementation is authorised.

Start with the named extension and Figma source, or continue the existing
packet at the requested phase. EN01 counts, models and release approvals are
historical examples.

## Reconcile new or existing work

Resolve these inputs from the request and existing sources:

| Input | Resolve |
| --- | --- |
| Extension | Name/ID or existing packet; confirm ambiguity before effects |
| Requested outcome | Build, change, verify or deliver, and the intended boundary |
| Source evidence | Jira/ACs, complete meeting notes, exact Figma and relevant Slack channels |
| Handover target | Deadline and audience/destinations when supplied or already agreed |

For a new extension, establish canonical design/source identity before its
source-dependent work. For an existing extension, find its packet, accepted
decisions, code, task owners and delivered proof yourself; do not ask Nathan
to supply them again. Reconcile incoming evidence against that baseline and
reuse unchanged evidence after identity checks. Ask only for missing inputs
that affect the requested outcome. Record other gaps as open questions and
continue independently supported work.

On intake and resume, route the driver through [extension-packet](../extension-packet/SKILL.md) and its
[source reconciliation workflow](../extension-packet/references/jira-mining.md).
Account for Jira, meeting notes, exact Figma and Slack before proposing or
revising scope. Reuse unchanged evidence after identity checks; refresh changed
sources and record unavailable sources as gaps.

Read and follow [extension-packet](../extension-packet/SKILL.md) for a new packet
or a scoped revision. Keep unanswered
requirements as open questions with source, affected behaviour and an owner.
Continue supported Storybook and handover work with explicit exclusions; an
answer can enter a later iteration. Hold only a dependent behaviour whose
contract cannot yet be defined, rather than inventing policy.

Use installed `to-tickets` to present new scope and its outcome-based DAG once:
numbered slices, acceptance, actual blocking edges, path ownership, open
questions and handover boundary. Reconcile existing tasks before proposing new
ones. Obtain approval before publishing or dispatching new scope. Preserve that
approval and keep ready work moving through existing owners within its actual
authority and expiry. Routine repairs, checks, dependency reconciliation and
review corrections do not require another scope decision. Return only material
product changes, added scope, changed publication commitments or missing
authority for a new decision.

For authorised implementation, complete
[frontend admission](../extension-frontend/SKILL.md#admit-the-unit), including its
version-gated dispatch route. End at preparation when that is the request.

## Set the delivery boundary

Unless the request sets another boundary, propose a qualified frontend handover:
independently reviewed source, source-bound Storybook, deterministic ZIP,
manifest, receipt and migration guide, and clean documented npm
install/build/render/copy proof. Keep backend, live host and named-recipient
acceptance separate unless included. Finish Slack handover through
[delivery communications](references/communications.md#prepare-and-send),
including exact-message approval and persisted send proof.

Keep one critical-path forecast with the existing coordinator. If the agreed
scope becomes infeasible by the deadline, present the smallest qualified
handover and explicit exclusions early. Nathan decides a scope reduction;
preserve unfinished work and open questions for the next iteration.

## Route the work

Read [owners](references/owners.md) for the selected branch's dependencies and
source boundary. Select the skill that owns the requested result:

| Result needed | Owner |
| --- | --- |
| Sources, packet and roadmap | [extension-packet](../extension-packet/SKILL.md) |
| Controlled presentation and removable fixtures | [extension-frontend](../extension-frontend/SKILL.md) |
| Storybook runtime URL, session and health | [storybook](../storybook/SKILL.md) |
| Source-linked stories, journeys and copy guide | [extension-storybook](../extension-storybook/SKILL.md) |
| Qualification, archives or authorised publication | [extension-verify-deliver](../extension-verify-deliver/SKILL.md) |
| Shared MRDS repair and returned release adoption | [mrds-feedback](../mrds-feedback/SKILL.md) |
| Screen or journey comparison against admitted Figma | [extension-design-parity](../extension-design-parity/SKILL.md) |
| Accepted form state and action bindings | [extension-forms](../extension-forms/SKILL.md) |
| Contracted live transport and query state | [extension-data](../extension-data/SKILL.md) |
| Shared component public-contract and visual proof | [mrds-component-parity](../mrds-component-parity/SKILL.md) |
| Requested session or completion retrospective | [extension-retro](../extension-retro/SKILL.md) |

Forms and live data hold only their dependent integration; admitted presentation
and fixtures can continue. Read [native browser work](references/browser.md)
when live proof is needed. An unequipped actor returns a bounded proof request
to the equipped Codex owner.

## Continue and finish the phase

Refresh requested outcome, accepted decisions, current source and evidence.
Check the delivered candidate before carrying an earlier scope exclusion or
finding forward as unfinished.
Carry the exact packet revision, frame/state identifiers, coverage, owned paths,
dependency identity and open decisions. Reuse evidence only when candidate and
scope still match. Keep unadmitted, unimplemented and unproved rows visible.

Route shared findings to `mrds-feedback`; integrate only exact qualified release
bytes while independent admitted work continues. For recipient lookup, review
DMs or squad updates, read [communications](references/communications.md) and
resolve BA, UX/UI contributors and delivery squad from evidence.

Use the caller's repository, vault and coordination rules. Planning and retros
stay read-only unless changes were requested. Delegate only with authority and
compatible scopes; browser work stays with the equipped Codex owner. Carry
existing scoped deployment/release authority and keep publication in foreground.

Use authorised completion retros on real work to improve the existing owners;
a separate replay campaign or benchmark is not a delivery prerequisite.

Finish when the requested phase produces its result. Return candidate, evidence
verdict, remaining rows and next owner; distinguish implemented, tested,
committed, deployed, delivered and accepted. Keep the full goal open while
later phases or acceptance remain.
