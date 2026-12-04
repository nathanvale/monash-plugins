# Optional matrix and Docs composition

Use a matrix when reviewers benefit from comparing variant, size, state,
intent, density or content shape together. Preserve isolated stories for
permalinks and focused tests. Matrix-only work owns stories and docs; route a
component defect to its implementation owner.

1. Read actual props, current stories, target taxonomy and docs template. Keep
   `Default` as the first single-instance Controls playground in Autodocs.
   Place a docs-facing matrix in the learning path after Controls, followed
   by useful guidance and focused stories. Use the existing docs template to
   avoid rendering the primary example twice.
2. For a standalone audit matrix, use the target's supported `!autodocs` tag
   and retain its direct story route. A docs-facing matrix belongs in the
   primary story module unless the actual Docs route proves otherwise.
   `!manifest` controls manifest inclusion, not Docs composition.
3. Use real instances and public props for selected, disabled, loading, error
   and other supported states. Label class-forced hover/focus/pressed specimens
   as visual simulations; prove real behavior through interaction separately.
4. Put the stable axis in rows and the comparison axis in columns. Keep labels
   short, size columns to natural content, and allow horizontal scrolling.
   Include long labels and overflow where relevant; preserve designed sizes.
5. Reuse `packages/portal-ui/src/story-helpers/matrix.tsx` for Portal UI docs
   grids and inspect a current consuming story before importing helpers.
   Keep novel helpers story-local until reuse warrants sharing. Storybook owns
   headings and descriptions; the canvas owns specimens and table sections.
6. Keep helpers out of public exports. In SDK Portal UI, require a passing
   registry audit after helper imports in manifest-facing stories, requested
   from [storybook](../../storybook/SKILL.md). For standalone stories, use the
   target's actual manifest/docs checks; absent SDK tooling does not hold that
   branch. Resolve a manifest/docs conflict at its owner rather than hiding the
   story.
7. Open both the actual Docs route and matrix canvas. Verify the default hero,
   intended matrix inclusion/order, Controls, scrolling and clipping. Run
   focused story checks and pass visual comparison to [extension-design-parity](../../extension-design-parity/SKILL.md).

For accessibility guidance, use normative WCAG, WAI-ARIA and HTML, then W3C
patterns and the owning component's public documentation. Treat axe findings
as evidence for their specific rules. Keep unresolved design changes visible
in the packet rather than silently altering the accepted source.
