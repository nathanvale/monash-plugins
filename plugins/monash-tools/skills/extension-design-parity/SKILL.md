---
name: extension-design-parity
description: Compare an extension screen or journey with its admitted Figma reference, measure visual and interaction differences, and return scoped parity evidence to extension delivery.
---


**Input contract:** Admitted source/state rows, exact candidate and dependency, rendered target and required comparison conditions.

**Output contract:** Measured per-row verdicts, evidence pointers and owned correction or source-conflict handoffs.
# Extension design parity

Prove one admitted screen, state or connected journey against its reference.
Compose this stage from [frontend](../extension-frontend/SKILL.md) or
[verification](../extension-verify-deliver/SKILL.md); retain their acceptance
and delivery boundaries.

## Bind the comparison

1. Read the selected packet revision, source coverage rows, accepted decisions
   and latest candidate. Resolve the extension repository and its local rules.
   For a standalone request, identify the existing packet and one reference
   pair; return missing admission to [packet preparation](../extension-packet/SKILL.md).
2. Bind the Figma frame/state and source revision, implementation route or
   Storybook story, candidate revision and installed MRDS archive identity.
   Name required fixture data, interactions, responsive tiers and acceptance
   criteria. Preserve unknown states as gaps rather than substituting a sample.
3. Resolve reference ownership before measuring. Figma owns page composition,
   content, spacing and placement; canonical Portal UI stories own component
   appearance and behaviour. Record conflicting source requirements for their
   owner. A product frame does not redefine a shared component contract.
4. Use the Figma owner in the [owner map](../extension-delivery/references/owners.md)
   to read the exact source and native assets. Use the
   [browser contract](../extension-delivery/references/browser.md) for live proof.
   An unequipped worker returns a bounded browser request to the Codex owner.

## Observe the difference

5. Compare equivalent content, state and responsive conditions. Record source
   dimensions, actual viewport, browser zoom and capture scale separately.
   Resolve the live Storybook URL through its owner; a remembered port is not
   candidate identity. Confirm fonts and assets have rendered before capture.
6. Inspect screenshots and DOM-backed geometry/styles for layout, wrapping,
   typography, assets, copy and destinations. Exercise the packet's interactions
   and visible outcomes, including connected return/edit/resume paths where
   required. Preserve keyboard and accessibility proof as distinct observations.
7. Classify each delta as extension composition, shared component, source
   conflict or unproved behaviour. Send component comparisons to
   [MRDS component parity](../mrds-component-parity/SKILL.md) with the canonical
   story pair; send shared repair findings through [MRDS feedback](../mrds-feedback/SKILL.md).
8. Return owned extension corrections to the active frontend unit. If its
   existing scope authorises repair, change the narrowest owner and repeat
   the same comparison. Browser-only style experiments are diagnostic evidence;
   prove the actual source candidate after repair.
9. Preserve measured residuals and accepted differences with their decision
   references. When a human reports a visible mismatch despite passing style
   checks, compare original pixels and structural bounds at identical conditions.
   A computed-style match cannot close an unresolved geometry finding.

## Hand back

Return one result tied to the original coverage rows:

- Candidate, packet and reference identities, route/story and dependency bytes.
- Conditions and evidence pointers for each observed state or journey.
- Passing, failed, partial and unobserved criteria, with measured residuals.
- Finding owner, repair disposition and next required proof for each open row.

Store readable conclusions through the packet's existing write route and raw
receipts through its private evidence owner. Preserve prior proof and finding
identity when a successor changes the candidate.

This stage ends with comparison evidence. Return to the calling coordinator
for required review, commit, packaging and acceptance. Human visual approval
applies only to the named scope and review cycle; whole-extension delivery
continues through [verification and delivery](../extension-verify-deliver/SKILL.md).
