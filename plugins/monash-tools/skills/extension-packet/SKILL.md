---
name: extension-packet
description: "Prepare or resume a Figma-based extension packet, qualify full source coverage and define a dependency-ordered implementation roadmap."
disable-model-invocation: true
---

# Prepare the extension packet

## Next safe actions

With no arguments, recover the named extension, packet and supplied sources from
the current request. Ask only for an unresolved extension identity. Default to
preparation and return source gaps without dispatching implementation.

Turn the extension identity, canonical Figma and intended handover into an
implementation contract with complete coverage and independently finishable
slices. Account for Jira, meeting notes, Figma and Slack; record unavailable
sources as gaps. Preserve supplied images as supporting evidence. Readable
packet material belongs in the configured vault; implementation belongs in code.

## Resolve and admit sources

1. Read [owners](../extension-delivery/references/owners.md), configured vault
   entry and workflow governance. Find the existing extension packet before
   proposing another owner.
2. For an existing extension, reconcile the retained packet, accepted decisions,
   current code and delivered proof with the new evidence. Preserve history and
   revise only affected coverage and slices; do not restart completed intake.
   Complete [source reconciliation](references/jira-mining.md), including
   Jira retrieval, Slack channel/thread coverage and per-criterion comparison.
   Record identity, Figma file, intended outcome and supplied material. Read the
   complete relevant meeting if supplied; separate spoken decisions from open
   questions. Missing meetings hold only requirements that need them.
3. Reuse retained evidence before new source reads. Use installed
   `connectors:figma` for new reads. Preserve supplied images with original
   provenance, stable names and hashes in their private source owner. Raw
   provider replies stay in private runtime state.
4. Inventory journeys, states, cohorts, responsive variants, copy, destinations,
   assets and accessibility annotations. Bind every coverage row to exact
   frame/instance identities and retained source evidence or a named gap.
   When responses truncate, read bounded sections. Admit rows only when metadata,
   context and native images establish a consistent exact frame/instance identity;
   retain unresolved contradictions as named gaps. A selected-node URL may
   identify an ancestor; source dimensions alone do not establish a browser viewport.
5. Use independent source review when required by the accepted scope. Give
   authorised reviewers named rows and retained evidence; retain supported,
   contradicted, partial and unknown findings. Delegate only with authority.

## Build the implementation contract

6. Resolve existing code, public MRDS contract and immutable release identity.
   Public export availability does not prove fit for a design/state. Route
   shared readiness gaps through `monash-tools:mrds-feedback`.
7. Through installed `my-second-brain-playground:playground-slice`, compose the
   canonical goal, source index, coverage, build contract, roadmap, simple
   implementation checklist and preparation evidence. Reuse the existing
   packet structure: each fact has one owner and other notes link to it.
8. Order slices by actual dependencies. Name outcome, path ownership, controlled
   data/actions, removable fixtures, shared composition and verification gates.
   Account for every discovered surface/state, connected journeys, clean-consumer
   handback and recipient acceptance. Derive count from this extension;
   EN01's inventory is historical. Retain unadmitted rows, decisions and owners.

## Preparation readiness

Pass only when complete required coverage is accounted for, every roadmap slice
has scope, source disposition, acceptance criteria, dependencies and ownership,
and required preparation checks/reviews pass. Bind the verdict to the exact
packet revision and name the first unit whose prerequisites pass.

Judge readiness for the proposed iteration and its explicit exclusions. Keep
unanswered requirements as source-linked open questions with owners for later
iterations. They do not hold supported Storybook or handover slices.

A later dependency hold may be specified in the roadmap. Missing slice
definitions, source uncertainty preventing a required slice definition, or
unmet first-unit prerequisites leave preparation incomplete. Return the held
row and owner before dispatch. This proves plan readiness only.

## Save and hand back

Use installed `my-second-brain-playground:vault-steward` for exact paths:
`begin`, edit only its returned candidate, owner checks, preview and authorised
apply. If unavailable, return proposed changes and the limitation.

Return revision, source/release identities, coverage/slice inventory, checks,
prerequisites and next admitted unit. Return new scope and the DAG through
[extension-delivery](../extension-delivery/SKILL.md#reconcile-new-or-existing-work)
for the one scope approval; reuse an existing approval when its scope and
authority still match. End at preparation unless implementation
is already authorised. A passing preparation result can enter
[extension-frontend](../extension-frontend/SKILL.md); incomplete preparation returns its gaps
without dispatch. Keep preparation, implementation and acceptance distinct.
