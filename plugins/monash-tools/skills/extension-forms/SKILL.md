---
name: extension-forms
description: "Implement admitted production form or wizard state, validation and caller actions; compose live API transport through extension-data."
---

# Bind accepted form behaviour

Implement an admitted form or wizard using its selected public UI contract and
caller services. Independent Figma presentation and fixtures remain with
[extension-frontend](../extension-frontend/SKILL.md).

## Resolve the contract

1. Read [owners](../extension-delivery/references/owners.md), the packet's
   form/state rows, owned paths and current diff. Require unit implementation
   authority and a stop boundary. Enter through
   [frontend admission](../extension-frontend/SKILL.md#admit-the-unit); it owns
   readiness and dispatch acknowledgement. Return missing admission there
   before dispatch; backend gaps hold only dependent integration.
2. Locate the actual SDK or standalone extension. Read root/nearest
   `AGENTS.md`, `CONTEXT.md`, API contracts, dependencies, hooks/providers and
   package checks. Resolve paths from that repository, never an installed
   skill cache. In SDK, use `docs/agents/domain.md` for domain routing.
3. Bind defaults, validation timing, conditional fields, step gates,
   save/edit/back/resume, submission outcomes and accessibility to accepted
   packet evidence. Return missing rules to [extension-packet](../extension-packet/SKILL.md)
   and hold dependent behaviour; illustrative fixtures remain provisional.
4. Confirm the selected UI dependency. Released MRDS uses SDK
   `packages/react-design-system/README.md`, the admitted archive exports/types
   and `docs/handovers/ellucian-path-theme/README.md#version-matrix`. Existing
   Portal UI consumers keep their actual contract; legacy examples do not
   authorise replacing selected libraries or peers.

## Bind, then prove

5. Use `@tanstack/react-form` and `zod/v4/mini` with exported input schemas and
   inferred types. Implement admitted constraints only. Zod Mini loads no
   locale, so an issue without its own message reads "Invalid input"; before
   showing issue messages to users, configure a locale
   (`z.config(z.locales.en())`) or give each admitted check its message.
   Reuse the local form hook/context/provider, semantic hook return and
   inferred provider type where applicable; keep one form instance at the
   owned scope.
6. Keep values, errors, pending state and callbacks in caller bindings for
   copyable presentation. Preserve public field value/event semantics, refs,
   labels, descriptions, keyboard behaviour and overrides. Route shared MRDS
   failures through [mrds-feedback](../mrds-feedback/SKILL.md).
7. Accept caller services, identity, routing and outcome callbacks. Await the
   action and distinguish validation failure, pending, accepted success and
   service failure. Preserve values and apply only specified reset, navigation
   or cache changes. For authorised transport and response validation, compose
   [extension-data](../extension-data/SKILL.md).
8. Keep fixture services, sample values and scenario controls removable. Use
   [extension-storybook](../extension-storybook/SKILL.md) for review states and
   integration examples. Simulated submission proves the callback path only.
9. Run focused checks for validation, conditional/step transitions, retention,
   pending/error/success and callbacks; inspect names, error association, focus
   and keyboard use. For rendered proof, read [browser proof routing](../extension-delivery/references/browser.md):
   this unit proves fixture-backed states headlessly; signed-in host proof
   keeps its one native owner.
10. Prove real presentation accepts supplied values/callbacks without fixture
    controllers or backend imports.

Return packet/source/dependency identities, changed paths, input-to-action map,
checks and held rules to [verification](../extension-verify-deliver/SKILL.md).
Keep form, fixture, backend and recipient acceptance verdicts distinct. Update
packet evidence only through its authorised vault owner. Finish when admitted
behaviour and required checks pass with remaining gaps named.
