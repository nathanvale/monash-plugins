/**
 * Network response capture helpers.
 *
 * Evidence directory layout:
 *   evidence/<TICKET>/<NN>-<label>.json
 */

import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { type NetworkRequest, listNetworkRequests } from '../chrome/mcp-client.ts'

const EVIDENCE_ROOT = process.env.CLAUDE_PLUGIN_ROOT
  ? `${process.env.CLAUDE_PLUGIN_ROOT}/evidence`
  : new URL('../../evidence', import.meta.url).pathname

export interface NetworkCapture {
  /** The matched request + response */
  request: NetworkRequest
  /** Absolute path of the written .json evidence file (if ticketKey was provided) */
  ticketEvidencePath?: string | undefined
}

/**
 * Find and optionally persist the most recent network request matching a URL pattern.
 *
 * The harness calls this after a POST/GET of interest to capture the exact request
 * and response for Jira evidence.
 *
 * @param reqUrlPattern - RegExp matched against the full request URL
 * @param ticketKey - Optional: if provided, writes the capture to evidence/<ticketKey>/
 * @param label - Short descriptor for the filename (used only when ticketKey is set)
 * @returns The matched request, plus the evidence path if written
 */
export async function captureNetworkResponse(
  reqUrlPattern: RegExp,
  ticketKey?: string,
  label?: string,
): Promise<NetworkCapture> {
  const all = await listNetworkRequests()

  // Most recent matching request first
  const matches = all.filter((r) => reqUrlPattern.test(r.url)).reverse()

  if (matches.length === 0) {
    throw new Error(
      `No network request matching ${reqUrlPattern} found in the current page's request log. ` +
        `Captured URLs: ${all.map((r) => r.url).join(', ') || '(none)'}`,
    )
  }

  const match = matches[0]!

  let ticketEvidencePath: string | undefined

  if (ticketKey !== undefined) {
    const dir = join(EVIDENCE_ROOT, ticketKey)
    await mkdir(dir, { recursive: true })

    const seq = await nextSeq(dir)
    const filename = `${seq}-${label ?? 'network'}.json`
    ticketEvidencePath = join(dir, filename)

    await Bun.write(ticketEvidencePath, JSON.stringify(match, null, 2))
  }

  return { request: match, ticketEvidencePath }
}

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
    // ignore
  }
  return String(max + 1).padStart(2, '0')
}
