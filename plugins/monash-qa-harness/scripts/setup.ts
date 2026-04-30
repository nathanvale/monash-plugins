/**
 * Pre-flight persona resolution check.
 *
 * Resolves all 19 LOGIN personas against 1Password, fetches {username, password, totp}
 * for each, and prints a structured summary. Exits 0 if all resolve (warns on
 * known STUDENT017 MFA gap); exits 1 if any persona hard-fails.
 *
 * Usage:
 *   bun run scripts/setup.ts
 *   /monash-qa-harness:setup  (invoked by the setup sub-skill)
 *
 * Prereqs: `op signin`, vault "API Credentials" accessible.
 */

import { LOGIN_PERSONAS } from './personas.ts'
import { getCreds } from './op-client.ts'

const TOTP_PATTERN = /^\d{6}$/

interface PersonaResult {
  key: string
  status: 'ok' | 'warn' | 'fail'
  username?: string
  totpLength?: number
  note?: string
  error?: string
}

async function main(): Promise<void> {
  console.log(`\nmonash-qa-harness — setup check`)
  console.log(`Resolving ${LOGIN_PERSONAS.length} LOGIN personas against 1Password vault "API Credentials"...\n`)

  const results: PersonaResult[] = []

  for (const persona of LOGIN_PERSONAS) {
    process.stdout.write(`  ${persona.key.padEnd(26)} `)

    const t0 = performance.now()
    try {
      const creds = await getCreds(persona)
      const elapsed = Math.round(performance.now() - t0)

      const totpOk = TOTP_PATTERN.test(creds.totp)
      const noTotp = creds.totp === ''

      // Known gap: etsi0003 + A00010016 share STUDENT017 key; MFA bundle missing STUDENT017_MFA_SECRET
      const knownTotpGap =
        (persona.key === 'etsi0003' || persona.key === 'A00010016') && !totpOk

      const status = noTotp || knownTotpGap ? 'warn' : totpOk ? 'ok' : 'fail'
      const note = knownTotpGap
        ? 'STUDENT017_MFA_SECRET missing from bundle — known gap (see qa-test-accounts.md)'
        : noTotp
          ? 'no OTP field on this item'
          : undefined

      results.push({ key: persona.key, status, username: creds.username, totpLength: creds.totp.length, note })

      const icon = status === 'ok' ? '✅' : status === 'warn' ? '⚠️ ' : '❌'
      const detail = `${creds.username} (TOTP: ${creds.totp.length} digits, ${elapsed}ms)`
      console.log(`${icon}  ${detail}${note ? `\n${''.padEnd(29)}↳ ${note}` : ''}`)
    } catch (err) {
      const elapsed = Math.round(performance.now() - t0)
      const message = err instanceof Error ? err.message : String(err)
      results.push({ key: persona.key, status: 'fail', error: message })
      console.log(`❌  ERROR (${elapsed}ms)\n${''.padEnd(29)}↳ ${message.split('\n')[0]}`)
    }
  }

  const ok = results.filter((r) => r.status === 'ok').length
  const warn = results.filter((r) => r.status === 'warn').length
  const fail = results.filter((r) => r.status === 'fail').length

  console.log(`\n${'─'.repeat(60)}`)
  console.log(`Results: ${ok} ok  ${warn} warn  ${fail} fail  (${LOGIN_PERSONAS.length} total)`)

  if (fail > 0) {
    console.log('\nFailed personas:')
    results
      .filter((r) => r.status === 'fail')
      .forEach((r) => console.log(`  ${r.key}: ${r.error ?? 'unknown error'}`))
    console.log('\nRun `op signin` if not signed in, or re-run autofill-idmqat-from-bundles.py.')
    process.exit(1)
  }

  if (warn > 0) {
    console.log('\n⚠️  Warnings above are known gaps documented in qa-test-accounts.md.')
  }

  console.log('\n✅ Setup check passed — harness ready.\n')
}

await main()
