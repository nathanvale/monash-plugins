# Review surface composition

## Sidebar and family Docs

For every extension, show these four sections in the expanded sidebar,
from top to bottom, with these exact visible labels:
- **Overview:** purpose, source identity, qualification and navigation.
- **Catalog:** every required isolated state with its exact source frame.
- **Developer Guide:** install, presentation copy boundary and caller bindings.
- **Product Examples:** connected journeys driven by reviewer actions.
Keep Overview at the extension root and use `catalog/`, `developer-guide/`
and `product-examples/` for the corresponding authored sections. Apply the
same order to taxonomy, sidebar sorting and landing-page navigation.
Keep spaces in Developer Guide and Product Examples;
internal identifiers and file basenames do not determine visible labels.
Apply the shared [page consistency contract](../../storybook/references/page-consistency.md)
to every Overview and affected family. Resolve its current Jira delivery
owner and checkpoint before authoring the required Jira section.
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

## Real presentation

Import real presentation modules and public components. Keep service
   outcomes, synthetic fixtures and navigation bindings replaceable. Cover the
   full admitted state matrix, including applicable loading, empty, error,
   validation, disabled and success states. Keep isolated story permalinks.

## Connected journeys

Start journeys at their first step. Make walkthroughs a separate opt-in
   action. Keep story framing separate from product layout: centre compact
   content and retain full-screen dimensions without clipping docs or canvas.

## Responsive fixtures

Select responsive fixtures through the page contract's tier mechanism.
Record source width, browser viewport and selected tier separately; a
narrower browser alone may retain desktop data and content.

## Copy panels

Generate copy panels from the actual example module and current Controls.
Print recipient-facing public imports and named caller callbacks; omit
synthetic review controls. Keep code collapsed with a usable copy action.
Change Controls and inspect the actual clipboard result before claiming
that the example is copyable.

## Review matrices

Add a matrix only when side-by-side comparison improves review. Follow
[matrix and Docs composition](matrix.md); a matrix supplements
the isolated states and does not authorise component runtime changes.
