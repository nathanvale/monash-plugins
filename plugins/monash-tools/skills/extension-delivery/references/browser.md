# Browser proof routing

Route each rendered observation by what it must prove. Browser ownership
grants no extra publication or messaging authority. A local result proves the
named local candidate under named conditions; hosted proof, authentication and
human acceptance keep their own observations.

## Choose the route

| Observation | Route |
| --- | --- |
| Unauthenticated local candidate: Storybook story or Docs, local route, fixture state | [Local headless proof](#local-headless-proof) by the author or an independent reviewer |
| Signed-in MATest or Experience, Monash SSO, device trust, hosted readback, an explicit `@Chrome` request | [Native signed-in browser](#native-signed-in-browser) with one equipped Codex owner |
| Shared MRDS component measurement | The SDK's `skills/path-component-parity/references/workflow.md`: agent-browser plus CDP computed-style and responsive capture, with its inline-browser human visual checkpoint |
| Screen reader speech, native OS dialogs, passkeys or device trust, recipient acceptance | A human observes and records it as its own row |

## Local headless proof

Any capable author or reviewer can run it from its own worktree, process, port
and browser context; no native Codex surface is a prerequisite. Use the
repository-pinned Playwright and its installed pinned browser, never a global
install. Storybook targets take their URL, session custody and readiness from
[storybook](../../storybook/SKILL.md). Read
[local headless proof](local-proof.md) for startup, teardown, capture
conditions, artefact privacy and independent repeat. Inspect the resulting
PNGs as images; the inspecting model needs no Codex computer-use surface.

## Native signed-in browser

Give one equipped Codex owner the signed-in browser work for a delivery.
Other workers return a bounded request: candidate, route/story, fixture, state,
viewport, required interaction, expected observation and evidence destination.
Keep their source work independent of the shared tab.

### Select the surface

- Honour an explicit `@Chrome` request. Reuse Nathan's existing signed-in Chrome
  tab for persistent Monash, MATest and Experience work; its authentication and
  browser state remain in that browser across proof steps.
- Use `@Browser`, the Codex in-app browser, for suitable isolated local or
  public work. It does not inherit Chrome authentication.
- Prefer the supplied tab mention, observed tab ID or existing matching URL.
  Inventory available surfaces only when the target is unknown. Keep work in
  the selected task tab and workflow-opened child tabs; preserve unrelated tabs.

### Enter through current capability

Discover the exposed native browser tool and read its current instructions.
In the current Codex CUA surface, `mcp__cua_repl.js` initialises through exactly
one documented entry call on first use or after reset. Select the matching
entry from the tool documentation; examples include:

- Supplied tab mention: `cua.getTab({ mention: tabMentionUrl })`.
- Existing Chrome URL: `cua.getTab({ url }, { browser: "chrome" })`.
- Unknown surfaces: `cua.getState()`.
- New local in-app tab: `cua.createBrowserTab("iab", url, { visible: true })`.

Read the returned API documentation and initial state before another operation.
Use only methods documented by the live tool, including its supported Playwright
locators, DOM reads and UI actions. Do not assume a generic Playwright `page`
object or transplant methods from another harness. After a compacted browser
session, reload its documentation through the exposed recovery entry.

If native Chrome is unavailable for signed-in work, return the exact missing
capability and ask the foreground owner to connect Chrome. Discover a supported
replacement only through current tool documentation; otherwise retain the
proof gap. Keep authentication with its browser owner: no cookie injection,
profile copying, CDP attachment, WarmChrome transport or server-side secret
environment workaround.

## Observe and retain

Both routes:

- Take fresh observations after navigation or actions that replace page state.
  Build locators from observed roles, names, labels and DOM; verify the intended
  target before interacting. Measure actual rendered state and visible outcomes.
- After a server restart, or when hot reload is absent or unproved, reload the
  page in the proving browser and confirm the rendered candidate. Server health
  alone does not refresh an open page.
- Record candidate and source identities, route/story, fixture, viewport,
  device pixel ratio, browser zoom, capture scale and verdict. Keep raw
  evidence private; redact sensitive page data before retaining screenshots or
  sharing proof. Exclude credentials, authentication-bearing URLs and browser
  session identifiers from handbacks.
- When sign-in, passkeys, device trust, CAPTCHA or recovery appears, let Nathan
  complete it in the same visible tab, then refresh the observation.
