---
name: extension-storybook
description: Author an extension Storybook with source-linked states, connected examples, live copy panels and optional review matrices. Use for EN01-style developer handover.
---

# Extension Storybook

**Input contract:** Admitted unit and coverage, actual source/dependency identities, target package and requested authoring or matrix scope.

**Output contract:** Source-linked stories and copy guide, consumed runtime handback, coverage verdict and next proof rows.

Make the accepted frontend reviewable and copyable through its real public
contracts. Enter from [extension-delivery](../extension-delivery/SKILL.md) or
[extension-frontend](../extension-frontend/SKILL.md); return evidence to the
same packet. Route runtime-only requests directly to
[storybook](../storybook/SKILL.md).

## Inputs and resume

1. Resolve the extension, requested authoring or matrix branch,
   accepted packet revision, source/frame coverage, repository and owned paths.
   Read local instructions, current source and diff. Reuse supplied inputs;
   ask only for a missing target or scope that changes the result.
   Enter extension authoring with a valid unit from
   [frontend admission](../extension-frontend/SKILL.md#admit-the-unit), or
   return there. A scoped matrix for existing component stories keeps that
   component's existing owner without inventing another extension packet.
2. For authoring, retain every required state, responsive tier and journey from
   the packet. Record the committed source pin, exact released MRDS archive
   identity and host peer contract. Resolve props from current public source
   and docs before composing examples.
3. Discover the existing Storybook config, taxonomy, generators, fixture
   registry, package scripts and source resolver. For EN01 or replication of
   its pattern, read [EN01 owners](references/en01-pattern.md). Counts and
   versions come from those owners, never from an earlier run.
4. On resume, refresh the candidate, generated inventory and runtime handback
   before reusing evidence. Continue the first unproved coverage row; stale screenshots
   and a running server do not prove the current source is loaded.

## Use the runtime

5. Invoke [storybook](../storybook/SKILL.md) with the repository/package,
   candidate, requested action, focused checks and known session. It owns
   runtime diagnosis, repair, browser routing and focused story checks.
6. Consume its verified target, observed URL/port, task owner and health/check
   verdict before using that instance. Retain blockers and refresh the handback
   after runtime or candidate changes. Inspect public docs and the actual story
   index before composing examples.

## Author the review surface

7. For every extension, show these four sections in the expanded sidebar,
   from top to bottom, with these exact visible labels:
   - **Overview:** purpose, source identity, qualification and navigation.
   - **Catalog:** every required isolated state with its exact source frame.
   - **Developer Guide:** install, presentation copy boundary and caller bindings.
   - **Product Examples:** connected journeys driven by reviewer actions.
   Keep Overview at the extension root and use `catalog/`, `developer-guide/`
   and `product-examples/` for the corresponding authored sections. Apply the
   same order to taxonomy, sidebar sorting and landing-page navigation.
   Overview is first, Catalog second, Developer Guide third, and Product
   Examples fourth. Keep spaces in Developer Guide and Product Examples;
   internal identifiers and file basenames do not determine visible labels.
   When Jira owns the open questions, add a short **Open questions in Jira**
   section to Overview linking the extension's handoff ticket and its epic.
   Keep each question, decision owner and closure criteria in that ticket's
   subtasks; do not duplicate their backlog or question bodies on Overview.
   Omit open-question totals from Overview, navigation, family Docs and review
   strips. Link applicable Jira subtasks beside example-specific limits;
   Jira owns the current backlog and its counts.
   Keep source identity, qualification limits and navigation on Overview, and
   retain example-specific provisional limits in the relevant family Docs.
   Use `Extensions/<code> <module name>` as the sidebar root, for example
   `Extensions/EN02 Area of Study` or `Extensions/EN01 First-Time Enrolment`.
   Read the admitted module name from its product owner. Keep the four section
   names above and use descriptive family names beneath them.
   Author a Docs landing page for every story-bearing folder or family group,
   including Catalog families, Product Examples and Developer Guide. Place Docs
   first in that group's sidebar order. Overview alone does not satisfy this
   requirement. Explain purpose, source and provisional limits, states or
   journeys, public composition and copy boundaries; link the group's real
   stories and applicable Controls. Attach family Docs to their CSF module so
   Docs and isolated stories share one group.
   Match descriptive PascalCase file basenames: `<Family>.stories.jsx` (or the
   repository's TypeScript equivalent) with `<Family>.mdx`. Keep `Overview.mdx`
   for the extension home and name additional guides by their purpose. Resolve
   existing generators before renaming; update imports, links, IDs and sort
   configuration together, and preserve established permalinks where practical.
8. Import real presentation modules and public components. Keep service
   outcomes, synthetic fixtures and navigation bindings replaceable. Cover the
   full admitted state matrix, including applicable loading, empty, error,
   validation, disabled and success states. Keep isolated story permalinks.
9. Start journeys at their first step. Make walkthroughs a separate opt-in
   action. Keep story framing separate from product layout: centre compact
   content and retain full-screen dimensions without clipping docs or canvas.
10. Select responsive fixtures through the page contract's tier mechanism.
    Record source width, browser viewport and selected tier separately; a
    narrower browser alone may retain desktop data and content.
11. Generate copy panels from the actual example module and current Controls.
    Print recipient-facing public imports and named caller callbacks; omit
    synthetic review controls. Keep code collapsed with a usable copy action.
    Change Controls and inspect the actual clipboard result before claiming
    that the example is copyable.
12. Add a matrix only when side-by-side comparison improves review. Follow
    [matrix and Docs composition](references/matrix.md); a matrix supplements
    the isolated states and does not authorise component runtime changes.

## Pin and check

13. Use the existing bootstrap/resolver to pin committed presentation and exact
    released MRDS bytes. Scope special resolution to this extension. A workspace
    rebuild is a different dependency; missing or mismatched pinned files must
    fail the build. Keep the recipient's presentation import graph free of
    fixtures, preview controllers and workspace-only dependencies.
14. Edit generator inputs and regenerate owned output. Compare the complete
    required coverage with the generated inventory and check source links and
    hashes. Build through package scripts, then request focused story
    interaction, accessibility and registry checks from `storybook` and
    consume its results.
15. Open affected story and Docs routes. Prove Controls, copy panels, first-step
    journeys and relevant keyboard/pointer outcomes. Route measured visual
    comparison to [extension-design-parity](../extension-design-parity/SKILL.md).
    Route clean copied-consumer, archive, hosted and final acceptance proof to
    [extension-verify-deliver](../extension-verify-deliver/SKILL.md).
    Enumerate the actual Storybook index and compare every required family with
    an indexed Docs route. Open each new or renamed Docs route and verify its
    heading, story links and first-in-group sidebar placement. Expand the
    extension in the rendered sidebar and verify all four visible labels and
    their top-to-bottom order against step 7. A source sort function or static
    index alone does not prove the displayed order.
    Verify each affected Docs page renders its own heading without a module
    error, error overlay or stale content from the previous page. A missing
    Docs entry, broken permalink, wrong order, joined label or render error
    leaves the uplift incomplete; a successful build alone does not close
    these rows.

## Output

Return candidate and dependency identities, changed source/generator owners,
observed Storybook URL and session owner, story/Docs links, coverage verdicts,
checks and unresolved rows with their next owner. Preserve runtime ownership
for a continuation; ask `storybook` to close task-owned sessions when they are
no longer needed. Distinguish rendered, tested and qualified. Final delivery and external
publication remain with the foreground delivery owner.
