---
name: extension-forms
description: Implement admitted extension form behaviour, validation and caller bindings. Use for production forms or wizards after their rules are accepted; compose with extension-data for API integration.
---


**Input contract:** Admitted unit, accepted form rules/actions, selected public UI contract and caller services.

**Output contract:** Controlled form binding and action map, candidate checks and held rules for verification.
# Extension forms

Bind accepted form behaviour to the extension's presentation. Figma screens and
removable frontend fixtures can proceed through
[extension-frontend](../extension-frontend/SKILL.md) before this phase is needed.

## Resolve the contract

1. Read the [owner map](../extension-delivery/references/owners.md), selected
   packet revision, admitted form/state rows, owned paths and current diff.
   Require implementation authority for this unit and identify its stop boundary.
   Enter with a valid unit from
   [frontend admission](../extension-frontend/SKILL.md#admit-the-unit), which
   owns readiness and Stage Manager acknowledgement; return anything else
   there without dispatch. For an admitted unit, backend gaps hold only the
   dependent integration.
2. Locate the actual Experience SDK checkout or standalone extension owner.
   Read its root and nearest `AGENTS.md` and `CONTEXT.md`, applicable API contracts,
   dependencies, existing hooks/providers and package checks. In the SDK, follow
   `docs/agents/domain.md` for domain routing. Keep repository paths relative to
   that discovered root; an installed skill cache is not implementation source.
3. Resolve accepted defaults, validation timing, conditional fields, step gates,
   save/edit/back/resume behaviour, submission outcomes and accessibility criteria.
   Bind each required behaviour to its packet evidence. Return missing business
   rules to [extension-packet](../extension-packet/SKILL.md); hold only dependent
   behaviour and keep illustrative fixtures explicitly provisional.
4. Resolve the selected UI dependency and public contract. For released MRDS,
   read SDK `packages/react-design-system/README.md`, the admitted archive's
   exports/types and `docs/handovers/ellucian-path-theme/README.md#version-matrix`.
   Existing Portal UI consumers follow their actual local contract. A legacy
   example does not authorize replacing the selected component library or peers.

## Bind the behaviour

5. Use `@tanstack/react-form` and `zod/v4/mini` under the selected extension's
   conventions. Export input schemas with inferred types. Implement only admitted
   defaults and constraints; keep API response validation with
   [extension-data](../extension-data/SKILL.md).
6. Reuse the local form hook/context/provider boundary. Return semantic state
   from hooks and infer provider types from their hook return where applicable.
   Keep validation and form state in this binding; pass values, errors, pending
   state and callbacks to copyable presentation. Reuse existing providers at
   their owned scope rather than creating another competing form instance.
7. Compose public MRDS components for MRDS consumers. Preserve the selected
   field's native value/event semantics, refs, labels, descriptions, keyboard
   behaviour and caller overrides when adapting TanStack fields. Route a shared
   component failure through [mrds-feedback](../mrds-feedback/SKILL.md).
8. Let the caller supply services, identity, routing and outcome callbacks.
   Await the submitted action and distinguish validation failure, pending,
   accepted success and service failure using the admitted contract. Preserve
   entered values and apply reset, navigation or cache changes only as specified.
   Compose `extension-data` when transport integration is authorized.
9. Keep fixture services, sample values and scenario controls separately removable.
   Route review states and copyable integration examples through
   [extension-storybook](../extension-storybook/SKILL.md). A simulated successful
   submission proves the callback path only.

## Prove and return

10. Run the owner's focused checks for admitted validation, conditional/step
    transitions, value retention, pending/error/success behaviour and callbacks.
    Check accessible names, error association, focus and keyboard operation.
    For live browser proof, read the shared
    [browser route](../extension-delivery/references/browser.md) and use its one
    native Codex Playwright owner and selected local or signed-in host surface.
11. Prove the real presentation can consume supplied values and callbacks without
    fixture controllers or backend imports. Return packet/source/dependency
    identities, changed paths, input-to-action mapping, checks and held rules to
    [extension-verify-deliver](../extension-verify-deliver/SKILL.md).
12. Keep form, fixture, live backend and recipient acceptance verdicts distinct.
    Hand the result to the existing coordinator; update packet evidence only
    through its authorized vault owner. Finish this unit when its admitted
    behaviour and required checks pass, with every remaining gap named.
