# EN01 example, inspect before reuse

EN01's implementation lives in Experience SDK under
`packages/portal-ui/src/extensions/en01/`. Read `Overview.mdx`,
`developer-guide/Tutorial.mdx`, `developer-guide/Infrastructure.mdx`,
`catalog/`, `product-examples/` and `bootstrap/runtime.mjs` for the current
contract. `.storybook/main.ts` and `preview.ts` own discovery and defaults.

`bootstrap/SourceSnapshot.json` pins a committed EN01 shell and per-file hashes.
Startup/build extracts it and the immutable MRDS archive, verifies hashes and
resolves normal public MRDS imports only for EN01. Stories import real pages,
contracts and journey controllers. The main library stories keep their own
runtime. Inspect the pin rather than freezing a historical commit in this skill.

EN01 copies `presentation/`, `contracts/`, `assets/` from
`extensions/MON-EXT-EN-01-First-Time-Enrolment/src/en01-shell/`.
Fixtures, preview, scenarios and review bindings are removable. Keep one
`EDSApplication` at the caller binding and use its existing Router v5 context.

The tutorial currently distinguishes caller-selected `viewport`, optional
window-following `layout`, and CSS-reflow pages. Desktop, tablet and mobile source
frames are 1440, 768 and 390 pixels. Narrowing a desktop fixture alone can retain
desktop content. Read each contract before selecting a responsive fixture.

Developer-guide panels use raw example modules plus `copyableSource.js` and
current Controls. Recipient imports point to the copied shell; callbacks print
as caller adapters. Synthetic outcome controls stay out of copied code.
Connected journeys and walkthroughs are separate; walkthroughs require opt-in.
