# Native browser proof

Give one equipped Codex owner the browser work for a delivery. Other workers
return a bounded request: candidate, route/story, fixture, state, viewport,
required interaction, expected observation and evidence destination. Keep their
source work independent of the shared tab. Browser ownership grants no extra
publication or messaging authority.

## Select the surface

- Honour an explicit `@Chrome` request. Reuse Nathan's existing signed-in Chrome
  tab for persistent Monash, MATest and Experience work; its authentication and
  browser state remain in that browser across proof steps.
- Use `@Browser`, the Codex in-app browser, for suitable isolated local or
  public work such as Storybook. It does not inherit Chrome authentication.
- Prefer the supplied tab mention, observed tab ID or existing matching URL.
  Inventory available surfaces only when the target is unknown. Keep work in
  the selected task tab and workflow-opened child tabs; preserve unrelated tabs.

## Enter through current capability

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

## Observe and retain

- Take fresh observations after navigation or actions that replace page state.
  Build locators from observed roles, names, labels and DOM; verify the intended
  target before interacting. Measure actual rendered state and visible outcomes.
- After a server restart, or when hot reload is absent or unproved, reload the
  tab through the live tool's documented API and confirm the rendered
  candidate. Server health alone does not refresh an open tab.
- Record candidate and source identities, route/story, fixture, viewport, zoom,
  capture scale and verdict. Keep raw evidence private; redact sensitive page
  data before retaining screenshots or sharing proof. Exclude credentials,
  authentication-bearing URLs and browser session identifiers from handbacks.
- When sign-in, passkeys, device trust, CAPTCHA or recovery appears, let Nathan
  complete it in the same visible tab, then refresh the observation.

If native Chrome is unavailable for signed-in work, return the exact missing
capability and ask the foreground owner to connect Chrome. Discover a supported
replacement only through current tool documentation; otherwise retain the
proof gap. Keep authentication with its browser owner: no cookie injection,
profile copying, CDP attachment, WarmChrome transport or server-side secret
environment workaround. A local test result cannot substitute for hosted proof.
