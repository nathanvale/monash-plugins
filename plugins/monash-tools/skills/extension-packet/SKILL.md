---
name: extension-packet
description: Prepare or resume an extension delivery packet from canonical Figma, optional meeting material and retained images; qualify source coverage and produce a bounded slice roadmap.
---

# Extension packet

**Input contract:** Extension identity, Figma source and intended outcome; optional meeting evidence and an existing packet to resume.

**Output contract:** Exact packet revision, source coverage, complete slice roadmap, readiness verdict and first ready unit or held rows.

Turn source material into a reviewable implementation contract. Keep the packet
in the configured vault and executable implementation in its code repository.

## Resolve the inputs

1. Read the [owner map](../extension-delivery/references/owners.md).
   Resolve the configured vault, its entry rules and workflow governance, then
   search for the existing extension packet before proposing another owner.
2. Record the extension identity, canonical Figma file, intended handover,
   optional meeting recording/transcript and supplied images. Read the complete
   relevant meeting when supplied; distinguish spoken decisions from unresolved
   questions. An absent meeting holds only requirements that actually need it.
3. Resolve installed `connectors:figma` for source reads. Preserve supplied
   images through their existing private source owner with original provenance,
   stable names and hashes. Retain raw provider replies in private runtime state.

## Admit the sources

4. Inventory journey surfaces, states, cohorts, responsive variants, copy,
   destinations, assets and accessibility annotations. Bind each coverage row
   to exact frame/instance identities and retained source evidence or a named gap.
5. Read bounded sections when whole-file responses truncate. Compare metadata,
   context and native images; resolve contradictory identities before admission.
   A screenshot's selected-node URL may identify an ancestor rather than its
   visible content. Source dimensions alone do not establish browser viewport.
6. Use independent source review when required by the accepted scope. Give each
   authorised reviewer named rows and evidence to check; retain supported,
   contradicted, partial and unknown findings. Reuse retained evidence first.
   Request delegation only when the user or applicable instructions authorise it.

## Build the packet

7. Resolve the existing code, public MRDS contract and immutable release identity.
   Separate public export availability from fit for the admitted design/state.
   Route shared readiness gaps through `monash-tools:mrds-feedback`.
8. Compose the canonical goal, source index, coverage, build contract, roadmap,
   simple implementation checklist and preparation evidence through installed
   `my-second-brain-playground:playground-slice`. Reuse the existing packet's
   owner structure; each fact has one owner and other notes link to it.
9. Order slices by actual dependencies. Name per-unit path ownership, controlled
   data/actions, removable fixtures, shared composition and verification gates.
   Cover every discovered surface and state, including connected journeys,
   clean consumer handback and recipient acceptance. Derive slice counts from
   this extension; EN01's inventory is historical reference.
10. Retain unadmitted rows and open decisions with their responsible owner.
    Keep preparation, implementation and acceptance distinct.

## Preparation readiness

Pass preparation only when the complete required coverage is accounted for,
every roadmap slice has its scope, source disposition, acceptance criteria,
dependencies and ownership, and required preparation checks/reviews pass.
Record the result against the exact packet revision and name the first
implementation unit whose prerequisites are satisfied.

A later dependency hold may be fully specified in the roadmap; missing slice
definitions, source uncertainty that prevents specifying a required slice,
or unmet prerequisites for the first unit leave preparation incomplete.
Return the exact held row and owner before dispatch. This checkpoint proves
the plan is ready, not that implementation or final acceptance is complete.

## Save and hand back

11. Perform vault writes only through installed
    `my-second-brain-playground:vault-steward`: begin the exact paths, edit its
    returned candidate, run the owner's checks, preview and apply as authorised.
    If that route is unavailable, return the proposed changes and limitation.
12. Return packet revision, exact source/release identities, coverage and slice
    inventory, checks, unresolved prerequisites and next admitted unit. Stop at
    the preparation boundary unless implementation is already authorised; pass
    the accepted packet and passing preparation result to
    `monash-tools:extension-frontend` when it is. An incomplete packet returns
    its preparation gaps without starting implementation.
