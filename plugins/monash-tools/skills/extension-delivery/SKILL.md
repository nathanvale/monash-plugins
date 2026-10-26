---
name: extension-delivery
description: "Start or resume a Monash extension delivery and route its next required phase from Figma packet through implementation, proof and handover."
---

# Coordinate an extension delivery

Start with the named extension and Figma source, or continue the existing
packet at the requested phase. EN01 counts, models and release approvals are
historical examples.

For a bare invocation, ask: "Which extension are we starting (name or ID), and
what is its Figma link? Meeting notes, a recording or transcript, and a handover
deadline are optional." Reuse supplied answers; ask only for missing required
inputs. For a continuation, resolve its retained packet and sources. Confirm
the target if unrelated session context leaves it ambiguous.

For a new delivery, invoke `extension-packet` and retain its
[preparation readiness](../extension-packet/SKILL.md#preparation-readiness).
End there when preparation alone was requested. Before authorised implementation,
complete [frontend admission](../extension-frontend/SKILL.md#admit-the-unit),
including its version-gated dispatch route.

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
| Explicitly requested session retrospective | [extension-retro](../extension-retro/SKILL.md) |

Forms and live data hold only their dependent integration; admitted presentation
and fixtures can continue. Read [browser proof routing](references/browser.md)
when rendered proof is needed: local unauthenticated proof runs headlessly from
the proving actor's own worktree; signed-in and hosted proof returns a bounded
request to the equipped native owner.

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
compatible scopes; signed-in browser work stays with the equipped Codex owner. Carry
existing scoped deployment/release authority and keep publication in foreground.

Finish when the requested phase produces its result. Return candidate, evidence
verdict, remaining rows and next owner; distinguish implemented, tested,
committed, deployed, delivered and accepted. Keep the full goal open while
later phases or acceptance remain.
