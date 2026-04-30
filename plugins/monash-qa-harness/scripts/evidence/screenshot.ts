/**
 * Per-ticket screenshot capture helpers.
 *
 * Evidence directory layout:
 *   evidence/<TICKET>/<NN>-<label>.png
 *
 * Where NN is a zero-padded sequence number so files sort chronologically
 * in the Jira upload UI.
 */

import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'

/**
 * Root evidence directory.
 *
 * Under a sub-skill invocation, CLAUDE_PLUGIN_ROOT is set by Claude Code and
 * resolves to the plugin directory. Falls back to a relative path for direct
 * `bun run` usage during local development (scripts/evidence/ is two levels
 * deep from the plugin root, so ../../evidence resolves correctly).
 */
const EVIDENCE_ROOT = process.env.CLAUDE_PLUGIN_ROOT
  ? `${process.env.CLAUDE_PLUGIN_ROOT}/evidence`
  : new URL('../../evidence', import.meta.url).pathname

/**
 * Write a PNG screenshot to the per-ticket evidence directory.
 *
 * @param ticketKey - Jira ticket key, e.g. "SMSTSF-2823"
 * @param label - Short descriptor, e.g. "staff-submit" or "student-view"
 * @param png - Raw PNG bytes from `takeScreenshot()`
 * @param seq - Optional sequence number prefix (zero-padded to 2 digits). Omit to auto-increment.
 * @returns Absolute path of the written file
 */
export async function captureToTicket(
  ticketKey: string,
  label: string,
  png: Uint8Array,
  seq?: number,
): Promise<string> {
  const dir = join(EVIDENCE_ROOT, ticketKey)
  await mkdir(dir, { recursive: true })

  const prefix = seq !== undefined ? String(seq).padStart(2, '0') : await nextSeq(dir)
  const filename = `${prefix}-${label}.png`
  const fullPath = join(dir, filename)

  await Bun.write(fullPath, png)
  return fullPath
}

/**
 * Return the next available sequence number for files in a directory.
 * Scans existing NN-*.{png,json,md} files and returns max+1 (zero-padded).
 */
async function nextSeq(dir: string): Promise<string> {
  let max = -1
  try {
    const glob = new Bun.Glob('*.{png,json,md}')
    for await (const file of glob.scan(dir)) {
      const match = file.match(/^(\d+)-/)
      if (match?.[1] !== undefined) {
        const n = parseInt(match[1], 10)
        if (n > max) max = n
      }
    }
  } catch {
    // Directory may not exist yet — that's fine, mkdir happens above
  }
  return String(max + 1).padStart(2, '0')
}

/**
 * Ensure the evidence root directory exists. Called once at harness startup.
 */
export async function initEvidenceDir(): Promise<void> {
  await mkdir(EVIDENCE_ROOT, { recursive: true })
}
