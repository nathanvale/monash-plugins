---
name: extension-data
description: Connect admitted extension data contracts to Ethos, Data Connect or existing SDK services. Use for request schemas, TanStack Query bindings and production form submission integration.
---

# Extension data

**Input contract:** Admitted unit, accepted endpoint/data-action contract, identity scope and existing SDK/provider boundary.

**Output contract:** Validated transport and query binding, candidate checks and separate fixture/live integration verdicts.

Connect an authorized backend contract to the extension's caller bindings.
Frontend presentation and removable fixtures continue through
[extension-frontend](../extension-frontend/SKILL.md) independently of backend readiness.

## Resolve the integration

1. Read the [owner map](../extension-delivery/references/owners.md), selected
   packet revision, data/action rows, current source and diff. Identify the
   authorized integration unit, owned paths and required proof environment.
   Enter with a valid unit from
   [frontend admission](../extension-frontend/SKILL.md#admit-the-unit), which
   owns readiness and Stage Manager acknowledgement; return anything else
   there without dispatch. For an admitted unit, backend gaps hold only the
   dependent integration.
2. Locate the actual SDK checkout or standalone extension owner. Read root and
   nearest `AGENTS.md`/`CONTEXT.md`, current dependencies, request/schema modules,
   provider composition and package checks. In the SDK, read
   `docs/agents/domain.md` and inspect the relevant public types and helpers under
   `packages/ellucian/src/`; verify exports before using a helper from an example.
3. Resolve endpoint/query identity, method, API version, parameters, payload,
   response/error shapes, identity scope and mutation effects from the existing
   backend owner. Record unresolved mappings. Hold dependent integration when a
   required contract is absent; return the gap to
   [extension-packet](../extension-packet/SKILL.md) without inventing an endpoint
   or treating fixture outcomes as backend acceptance.
4. Preserve the extension's selected SDK peer contract and existing providers.
   For an MRDS delivery, resolve
   `docs/handovers/ellucian-path-theme/README.md#version-matrix` in the SDK and
   the admitted release's peers. Keep host-provided runtime dependencies external
   through the extension's existing build owner.

## Implement the boundary

5. Keep transport in the extension's request layer. Take
   `AuthenticatedEthosRequest` as the first parameter of Ethos request functions;
   obtain it from the caller's actual SDK data binding. Let the SDK supply auth.
   Attach the static `.KEY` used by the existing TanStack Query convention.
6. Use the contracted version in
   `Accept: application/vnd.hedtech.integration.v${version}+json` for versioned
   resources. Resolve Data Connect `cardId` and any preview `cardPrefix` from the
   current SDK/configuration contract. Apply workflow or other endpoint exceptions
   only when its owner establishes them; preserve that endpoint's payload shape.
7. Export `zod/v4/mini` response schemas with inferred types. Check HTTP outcomes,
   decode the contracted body and `safeParse` every returned data shape before
   exposing it to callers. Throw on invalid responses and map contracted errors
   without leaking sensitive payloads. Handle an empty response only when the
   endpoint explicitly defines it; a mock body is not a substitute.
8. Reuse the extension's QueryClient/provider. Use TanStack Query for reads and
   mutations, including every response-changing parameter and identity scope in
   keys. Apply enabling, invalidation, retries and mutation outcomes according to
   the current contract, especially where repeating a write has an effect.
9. Expose validated data, loading/error/pending state and actions through caller
   bindings. Compose [extension-forms](../extension-forms/SKILL.md) for form
   validation and submission lifecycle; keep requests out of copyable views.
   Preserve removable fixture services behind the same admitted interface.
10. For an existing custom API JWT or GraphQL integration, inspect the installed
    SDK helper, extension manifest and backend contract first. Use supported
    SDK token/query facilities and validate their results at the same boundary.
    Keep credentials in their configured owner and out of source or evidence.

## Prove and return

11. Run focused checks for contract mapping, validated success/error responses,
    malformed data, parameter-aware caching and mutation outcomes. Use bounded
    fixture transport for local proof; exercise a live mutation only within its
    authorized environment and effect. For browser proof, read the shared
    [browser route](../extension-delivery/references/browser.md); it owns the
    single native Codex Playwright operator and existing signed-in host surface.
12. Return packet/candidate identity, endpoint-to-view mapping, changed owners,
    provider/peer evidence, checks and outstanding backend obligations to
    [extension-verify-deliver](../extension-verify-deliver/SKILL.md). Preserve
    fixture, transport, hosted integration and backend acceptance as separate
    verdicts. Route packet updates through its authorized vault owner and leave
    unknown outcomes open for the actual backend or acceptance owner.
