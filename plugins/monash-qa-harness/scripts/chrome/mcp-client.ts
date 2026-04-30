/**
 * Thin facade over the Chrome MCP tool surface.
 *
 * All chrome-driving calls in the harness go through this file so a future swap
 * (Playwright, agent-browser, etc.) is one file to change.
 *
 * These functions are *stubs* in U2 — they document the expected interface
 * and surface the right names for U3 form drivers to call. The real MCP tool
 * calls will be wired in when the harness is invoked by a Claude agent session
 * (Claude Code / skill invocation) that has mcp__chrome-devtools__* tools in scope.
 *
 * IMPORTANT (from U1 spike — L1, L11):
 *   - `fill` is unreliable on Banner's cross-origin iframe. Use `typeText` after
 *     an explicit `click` + `snapshot` instead.
 *   - Never use matest Sign Out alone to switch identity — it doesn't clear the
 *     Okta tenant session. Use `newPage` with `isolatedContext` per persona.
 */

export interface SnapshotResult {
  /** Accessibility-tree snapshot text from the current page */
  content: string
}

export interface NetworkRequest {
  requestId: string
  url: string
  method: string
  status: number
  requestBody?: string
  responseBody?: string
}

export interface PageRef {
  /** Opaque page identifier returned by newPage */
  pageId: string
}

// ── Page lifecycle ────────────────────────────────────────────────────────────

/**
 * Open a new isolated browser context for a persona.
 *
 * Uses Chrome MCP `new_page` with `isolatedContext` so there are no shared Okta
 * cookies with other concurrent persona sessions. One isolated context per persona.
 *
 * @param url - Initial URL to navigate to
 * @param isolatedContextName - Stable name for the session (e.g. "aaae0001-session")
 */
export async function newIsolatedPage(url: string, isolatedContextName: string): Promise<PageRef> {
  // In a live agent session this calls mcp__chrome-devtools__new_page
  // with { url, isolatedContext: isolatedContextName }
  throw new Error(`newIsolatedPage stub — call via Claude agent session with Chrome MCP tools in scope. args: ${url}, ${isolatedContextName}`)
}

/**
 * Navigate the active page to a URL.
 */
export async function navigate(url: string): Promise<void> {
  // mcp__chrome-devtools__navigate_page
  throw new Error(`navigate stub — call via Claude agent session. url: ${url}`)
}

// ── DOM interaction ───────────────────────────────────────────────────────────

/**
 * Take an accessibility-tree snapshot of the current page.
 *
 * UIDs in Banner's cross-origin iframe regenerate on every snapshot — always
 * re-snapshot before each fill/click in Banner forms (L1 from U1 spike).
 */
export async function snapshot(): Promise<SnapshotResult> {
  // mcp__chrome-devtools__take_snapshot
  throw new Error('snapshot stub — call via Claude agent session')
}

/**
 * Fill a form field by UID.
 *
 * PREFER `typeText` for Banner iframe fields — `fill` silently drops values on
 * cross-origin inputs (L1 from U1 spike). Use `fill` only for same-origin inputs.
 */
export async function fill(uid: string, value: string): Promise<void> {
  // mcp__chrome-devtools__fill
  throw new Error(`fill stub — uid: ${uid}, value: ${value}`)
}

/**
 * Type text into the focused/clicked element.
 *
 * Reliable fallback for Banner cross-origin iframe fields. Sequence:
 *   1. click(uid) to focus the field
 *   2. snapshot() to refresh UIDs
 *   3. typeText(value) to enter the value
 */
export async function typeText(value: string): Promise<void> {
  // mcp__chrome-devtools__type_text
  throw new Error(`typeText stub — value: ${value}`)
}

/**
 * Click an element by UID.
 */
export async function click(uid: string): Promise<void> {
  // mcp__chrome-devtools__click
  throw new Error(`click stub — uid: ${uid}`)
}

/**
 * Press a keyboard key.
 *
 * Common Banner shortcuts: F10 = save, F5 = clear/start-over,
 * F6 = insert row, Shift+F6 = delete row, Ctrl+Q = back-out.
 */
export async function pressKey(key: string): Promise<void> {
  // mcp__chrome-devtools__press_key
  throw new Error(`pressKey stub — key: ${key}`)
}

/**
 * Wait for a condition to be true on the page.
 *
 * @param selector - CSS selector or text to wait for
 * @param timeoutMs - Max wait in milliseconds (default 30_000)
 */
export async function waitFor(selector: string, timeoutMs = 30_000): Promise<void> {
  // mcp__chrome-devtools__wait_for
  throw new Error(`waitFor stub — selector: ${selector}, timeout: ${timeoutMs}`)
}

// ── Network capture ───────────────────────────────────────────────────────────

/**
 * List all network requests captured for the current page.
 */
export async function listNetworkRequests(): Promise<NetworkRequest[]> {
  // mcp__chrome-devtools__list_network_requests
  throw new Error('listNetworkRequests stub — call via Claude agent session')
}

/**
 * Get the full details of a specific network request by ID.
 */
export async function getNetworkRequest(requestId: string): Promise<NetworkRequest> {
  // mcp__chrome-devtools__get_network_request
  throw new Error(`getNetworkRequest stub — requestId: ${requestId}`)
}

// ── Screenshots ───────────────────────────────────────────────────────────────

/**
 * Take a screenshot of the current page and return the raw PNG bytes.
 */
export async function takeScreenshot(): Promise<Uint8Array> {
  // mcp__chrome-devtools__take_screenshot
  throw new Error('takeScreenshot stub — call via Claude agent session')
}
