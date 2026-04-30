/**
 * Typed wrapper around the 1Password CLI (`op`) for IDMQAT credentials.
 *
 * All personas live in the "API Credentials" vault with tag monash-idmqat-test.
 * The op CLI must be signed in before calling any function here:
 *   op signin
 *
 * Uses Bun.$ for subprocess calls — no external dependencies.
 */

import { type Persona } from './personas.ts'

export const OP_VAULT = 'API Credentials'

export interface PersonaCreds {
  username: string
  password: string
  /** 6-digit live TOTP code. Empty string if the persona has no OTP field (DOCUMENT bundles). */
  totp: string
}

/**
 * Fetch live credentials for a persona from 1Password.
 *
 * Returns `{username, password, totp}`. Throws with a human-readable message if
 * `op` is not signed in or the item cannot be found.
 */
export async function getCreds(persona: Persona): Promise<PersonaCreds> {
  if (persona.type === 'DOCUMENT') {
    throw new Error(
      `getCreds called on a DOCUMENT bundle "${persona.key}" — documents hold JSON blobs, not individual credentials. Use fetchBundle() instead.`,
    )
  }

  const title = persona.opItemTitle

  const [username, password, totp] = await Promise.all([
    opField(title, 'username'),
    opField(title, 'password'),
    opTotp(title),
  ])

  return { username, password, totp }
}

/**
 * Fetch a single field value from a 1Password item.
 *
 * Surfaces a clear error when op is not signed in or the item/field is missing.
 */
async function opField(itemTitle: string, field: string): Promise<string> {
  try {
    const raw = await Bun.$`op item get ${itemTitle} --vault ${OP_VAULT} --fields label=${field} --format json`.json()
    const result = raw as { value: string }
    return result.value ?? ''
  } catch (err) {
    throw wrapOpError(err, itemTitle, field)
  }
}

/**
 * Fetch the live TOTP code for an item.
 *
 * Returns empty string if the item has no OTP field (some admin personas may not have MFA configured).
 */
async function opTotp(itemTitle: string): Promise<string> {
  try {
    const result = await Bun.$`op item get ${itemTitle} --vault ${OP_VAULT} --otp`.text()
    return result.trim()
  } catch (err) {
    // TOTP field is optional — treat missing OTP as empty rather than fatal
    const msg = String(err)
    if (msg.includes('no TOTP') || msg.includes('item not found') === false) {
      return ''
    }
    throw wrapOpError(err, itemTitle, 'otp')
  }
}

/** Normalises a raw op CLI error into something actionable for the caller. */
function wrapOpError(err: unknown, itemTitle: string, field: string): Error {
  const raw = String(err)

  if (raw.includes('not currently signed in') || raw.includes('no account') || raw.includes('SIGPIPE')) {
    return new Error(
      `1Password CLI is not signed in. Run \`op signin\` then retry.\n(op error fetching "${field}" from "${itemTitle}": ${raw})`,
    )
  }

  if (raw.includes('not found') || raw.includes("doesn't exist")) {
    return new Error(
      `1Password item "${itemTitle}" not found in vault "${OP_VAULT}". Check the item title in personas.ts.\n(raw: ${raw})`,
    )
  }

  return new Error(`op CLI error fetching "${field}" from "${itemTitle}": ${raw}`)
}
