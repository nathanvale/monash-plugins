---
name: extension-design-parity
description: "Compare admitted extension Figma screens or journeys with the current rendered candidate and attribute measured differences to their actual owner."
---

# Compare the admitted screen or journey

Measure an implementation against its admitted Figma reference and return
per-row evidence to the frontend or verification coordinator.

## Bind the comparison

1. Resolve packet revision, source coverage, accepted decisions, live candidate
   and local repository rules. A standalone request needs the existing packet
   and one reference pair; return missing admission to
   [extension-packet](../extension-packet/SKILL.md).
2. Bind exact Figma frame/state/revision to implementation route/story, candidate
   and installed MRDS archive. Name fixture, interactions, responsive tiers
   and acceptance criteria. Retain unknown states rather than substituting samples.
3. Figma owns composition, content, spacing and placement; canonical Portal UI
   stories own shared appearance/behaviour. Return source conflicts to their
   owner. Read exact Figma/native assets via [owners](../extension-delivery/references/owners.md)
   and route rendered observation through
   [browser proof routing](../extension-delivery/references/browser.md): the
   comparing actor observes a local candidate headlessly; hosted candidates
   return a bounded request to the native signed-in owner.

## Measure and attribute

4. Match content, state and responsive conditions. Record source dimensions,
   actual viewport, zoom and capture scale separately. Resolve Storybook URL
   through its runtime owner and confirm loaded fonts/assets before capture.
   Before judging parity, apply [spacing measurements](../mrds-component-parity/references/state-geometry.md#spacing-measurements)
   for agreed tolerances, typography, nested gaps and cumulative vertical drift.
5. Inspect screenshots and DOM-backed geometry/styles for layout, wrapping,
   typography, assets, copy and destinations. Exercise required outcomes and
   connected return/edit/resume paths. Keep keyboard/accessibility observations
   distinct.
6. Before assigning a delta, verify current source and rendered DOM provenance:
   extension composition, actual shared component/runtime, or conflicting source.
   Historical worker claims and component labels do not establish the current
   owning layer. Send shared comparisons to [MRDS component parity](../mrds-component-parity/SKILL.md)
   with a canonical story pair and shared repairs through [MRDS feedback](../mrds-feedback/SKILL.md).
7. Return extension corrections to the active frontend unit. Where repair is
   already authorised, change its narrowest owner and repeat the same comparison.
   Browser style experiments are diagnostic; prove the changed source candidate.
8. Retain measured residuals and accepted differences with decision references.
   For a human near-match report, compare original pixels and structural bounds
   under identical conditions even after matching computed styles.

## Hand back

Return packet/reference/candidate/dependency identities and route/story, each
state's conditions and evidence, passing/failed/partial/unobserved criteria,
measurement rows with signed deltas and agreed tolerances, measured residuals
and each finding's owner/repair/next proof. Keep missing measurements or undecided
tolerances incomplete. Store readable conclusions through the packet write route
and raw receipts privately. Preserve
prior findings/proof across successor candidates.

End with comparison evidence. Required review, commit, packaging and acceptance
stay with the coordinator; on a herdr-projects 1.x board, its finish line owns
review and commit and its human approver owns acceptance. Human visual approval
covers the named scope/cycle; whole-extension completion stays with
[verification](../extension-verify-deliver/SKILL.md).
