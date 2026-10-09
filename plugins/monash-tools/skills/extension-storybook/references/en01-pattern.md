# EN01 example, inspect before reuse

EN01's implementation lives in Experience SDK under
`packages/portal-ui/src/extensions/en01/`. Read `Overview.mdx`,
`developer-guide/Tutorial.mdx`, `developer-guide/Infrastructure.mdx`,
`catalog/`, `product-examples/` and `bootstrap/runtime.mjs` for the current
contract. Within `packages/portal-ui/`, `.storybook/main.ts` and
`.storybook/preview.ts` own discovery, scoped resolution and defaults.

`bootstrap/SourceSnapshot.json` pins a committed EN01 shell and per-file hashes.
Startup/build extracts it and the immutable MRDS archive, verifies hashes and
resolves normal public MRDS imports only for EN01 and its pinned source.
The snapshot also pins the Router v5 contract; inspect its current metadata. Stories import real pages,
contracts and journey controllers. The main library stories keep their own
runtime. Inspect the pin rather than freezing a historical commit in this skill.

EN01 copies `presentation/`, `contracts/`, `assets/` from
`extensions/MON-EXT-EN-01-First-Time-Enrolment/src/en01-shell/`.
Copy the complete import graph within that boundary, including contracts and
assets used by the selected pages. Fixtures, preview, scenarios and review
bindings are removable. Keep one
`EDSApplication` at the caller binding and use its existing Router v5 context.

The tutorial currently distinguishes caller-selected `viewport`, optional
window-following `layout`, and CSS-reflow pages. Desktop, tablet and mobile source
frames are 1440, 768 and 390 pixels. Narrowing a desktop fixture alone can retain
desktop content. Read each contract before selecting a responsive fixture.

Developer-guide panels use raw example modules plus `copyableSource.js` and
current Controls. Recipient imports point to the copied shell; callbacks print
as caller adapters. Synthetic outcome controls stay out of copied code.
Connected journeys and walkthroughs are separate; walkthroughs require opt-in.


## Generator and copy owners

Resolve these paths within the selected Experience SDK checkout:

- `packages/portal-ui/src/extensions/en01/catalog/tools/generate-screen-stories.mjs`
  generates literal story exports and `screenStories.js` from the shell's
  `preview/familyData.js` and local `catalogGroups.js` taxonomy.
- `extensions/MON-EXT-EN-01-First-Time-Enrolment/src/en01-shell/preview/tools/generate-family-data.mjs`
  owns the family data input. Regenerate through each current owner's procedure;
  edit its inputs rather than generated story files.
- `catalog/catalogRegistry.js` under the EN01 Storybook root owns rendered
  catalog inventory; `Overview.mdx` derives counts from it. Compare that
  inventory with the accepted packet and the pinned source after regeneration.
- `developer-guide/copyableSource.js` under that root owns code-panel transforms.
  Inspect example `?raw` imports and current Controls together; a handwritten
  snippet is not evidence that live copy follows the example.

These are provenance and integration owners, not a second EN01 implementation.
Keep source pins, versions and counts in their existing files. New extensions
reuse the pattern with their own admitted coverage and source owners.
