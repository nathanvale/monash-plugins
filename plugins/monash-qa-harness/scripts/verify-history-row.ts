/**
 * Poll the SL02 job history row until it reaches a terminal status.
 *
 * The DC pipeline is async: a successful POST to insertJob returns HTTP 200
 * immediately, but the actual PDF generation takes 5–10 minutes (L9 from U1
 * spike). This module polls the history endpoint until the row flips from
 * "Pending" to "Completed" or "Failed", then returns the terminal row.
 *
 * Called by the round-trip sub-skill after the submit step.
 */

export type JobStatus = 'Pending' | 'Completed' | 'Failed' | string

export interface HistoryRow {
  id: string
  xszjbrunStatus: JobStatus
  xszjbrunSelId?: string
  xszjbrunTerm?: string
  xszjbrunApplCd?: string
  xszjbrunErrorMsg?: string
  [key: string]: unknown
}

export interface PollOptions {
  /** Job UUID returned by the insertJob POST. */
  jobId: string
  /** Ethos API base URL for the SL02 history endpoint. */
  historyEndpoint: string
  /** Bearer token for Ethos API auth. */
  bearerToken: string
  /** Poll interval in milliseconds. Default: 15_000 (15s). */
  intervalMs?: number
  /** Maximum total wait in milliseconds. Default: 600_000 (10 min). */
  budgetMs?: number
}

export interface PollResult {
  row: HistoryRow
  /** Total wall-clock milliseconds elapsed until terminal status was reached. */
  elapsedMs: number
  /** Number of poll attempts made. */
  attempts: number
}

/**
 * Poll the SL02 history endpoint until the job reaches a terminal status.
 *
 * @throws Error if the budget expires before a terminal status is observed,
 *   or if the HTTP fetch fails repeatedly.
 */
export async function pollUntilTerminal(opts: PollOptions): Promise<PollResult> {
  const {
    jobId,
    historyEndpoint,
    bearerToken,
    intervalMs = 15_000,
    budgetMs = 600_000,
  } = opts

  const url = `${historyEndpoint}/${jobId}`
  const headers = {
    Authorization: `Bearer ${bearerToken}`,
    Accept: 'application/json',
  }

  const start = Date.now()
  let attempts = 0

  while (true) {
    const elapsed = Date.now() - start

    if (elapsed >= budgetMs) {
      throw new Error(
        `Polled ${Math.round(budgetMs / 1000)}s without a terminal status for job ${jobId}. ` +
          `Last status: Pending. Budget exhausted — check the matest DC pipeline manually.`,
      )
    }

    attempts++

    let row: HistoryRow
    try {
      const res = await fetch(url, { headers })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText} fetching job ${jobId}`)
      }
      row = (await res.json()) as HistoryRow
    } catch (err) {
      // Transient network error — log and retry within budget
      const msg = err instanceof Error ? err.message : String(err)
      console.warn(`  [poll] attempt ${attempts}: fetch error — ${msg}. Retrying in ${intervalMs / 1000}s...`)
      await sleep(intervalMs)
      continue
    }

    const status = row.xszjbrunStatus ?? 'Unknown'
    console.log(`  [poll] attempt ${attempts} (${Math.round(elapsed / 1000)}s elapsed): status = ${status}`)

    if (isTerminal(status)) {
      return { row, elapsedMs: Date.now() - start, attempts }
    }

    await sleep(intervalMs)
  }
}

function isTerminal(status: JobStatus): boolean {
  return status === 'Completed' || status === 'Failed'
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
