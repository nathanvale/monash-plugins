---
name: extension-data
description: "Bind accepted Ethos, Data Connect or existing SDK data contracts to validated request boundaries and TanStack Query caller state."
---

# Connect an admitted data contract

Bind an accepted Ethos, Data Connect or existing SDK integration to caller data
and actions. Presentation and removable fixtures continue independently through
[extension-frontend](../extension-frontend/SKILL.md).

## Resolve the boundary

1. Read [owners](../extension-delivery/references/owners.md), packet revision,
   data/action rows, source/diff, owned paths and required proof environment.
   Enter through [frontend admission](../extension-frontend/SKILL.md#admit-the-unit)
   or return there before dispatch. Backend gaps hold dependent integration only.
2. Locate SDK or standalone source and read root/nearest `AGENTS.md`,
   `CONTEXT.md`, dependencies, request/schema modules, provider composition and
   package checks. In SDK, read `docs/agents/domain.md` and relevant public
   `packages/ellucian/src/` types/helpers; verify exports from current source.
3. Resolve endpoint/query identity, method, version, parameters, payload,
   response/error shapes, identity scope and mutation effects with the backend
   owner. Return absent required contracts to [extension-packet](../extension-packet/SKILL.md).
   Invented endpoints and fixture results cannot admit backend integration.
4. Preserve selected SDK peers and providers. For MRDS, bind the admitted
   release peers to `docs/handovers/ellucian-path-theme/README.md#version-matrix`.
   Existing build ownership keeps host runtime dependencies external.

## Bind transport and state

5. Keep transport in the request layer. Ethos functions take
   `AuthenticatedEthosRequest` first, from actual caller SDK binding, with SDK
   auth and static `.KEY` for the existing TanStack Query convention.
6. Use the contracted `Accept: application/vnd.hedtech.integration.v${version}+json`
   for versioned resources. Resolve Data Connect `cardId` and preview
   `cardPrefix` from SDK/configuration. Endpoint owners establish workflow or
   other exceptions and payload shape.
7. Export `zod/v4/mini` response schemas and inferred types. Check HTTP outcomes,
   decode the body and `safeParse` every returned shape before exposing it.
   Throw on invalid data and map contracted errors without sensitive payloads.
   Empty bodies require an explicit endpoint contract.
8. Reuse QueryClient/provider with TanStack Query reads/mutations. Keys include
   every response-changing parameter and identity scope. Enabling, invalidation,
   retries and mutation outcomes follow the contract, including repeated-write
   effects. Supply validated data, loading/error/pending and actions to callers;
   keep requests out of copyable views and removable fixtures on the same interface.
9. Compose [extension-forms](../extension-forms/SKILL.md) for validation and
   submit lifecycle. For existing JWT or GraphQL integration, inspect installed SDK helper,
   manifest and backend contract first. Use supported token/query facilities
   and validate results at the same boundary; keep credentials with their owner.

## Prove and return

Check mapping, validated success/errors, malformed data, parameter-aware cache
and mutation outcomes. Use bounded fixture transport locally; live writes
require the authorised environment and effect. Read [browser proof routing](../extension-delivery/references/browser.md):
this unit observes fixture transport headlessly; existing signed-in host proof
keeps its one native operator.

Return packet/candidate identity, endpoint-to-view map, changed owners,
provider/peer evidence, checks and backend obligations to
[verification](../extension-verify-deliver/SKILL.md). Keep fixture, transport,
hosted integration and backend acceptance as separate verdicts. Update the
packet through its vault owner; unknown outcomes remain with their actual
backend or acceptance owner.
