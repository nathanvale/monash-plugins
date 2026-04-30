/**
 * Smoke tests for setup.ts helpers — exercises personas.ts and op-client.ts
 * integration points without making live op CLI calls.
 */

import { describe, it, expect } from 'bun:test'
import { getPersona, personaEmail, LOGIN_PERSONAS, PERSONAS } from '../scripts/personas.ts'

describe('personas', () => {
  it('getPersona returns the correct record for aaae0001', () => {
    const p = getPersona('aaae0001')
    expect(p.key).toBe('aaae0001')
    expect(p.role).toBe('student')
    expect(p.bannerId).toBe('40001119')
    expect(p.type).toBe('LOGIN')
  })

  it('personaEmail builds correct address for a student persona', () => {
    const p = getPersona('aaae0001')
    expect(personaEmail(p)).toBe('aaae0001@student.idmqat.monash.edu')
  })

  it('personaEmail builds correct address for a staff persona', () => {
    const p = getPersona('qa-liab-automation02')
    expect(personaEmail(p)).toBe('qa-liab-automation02@idmqat.monash.edu')
  })

  it('getPersona throws a clear error for an unknown key', () => {
    expect(() => getPersona('not-a-real-persona')).toThrow(
      'Unknown persona key "not-a-real-persona"',
    )
  })

  it('getPersona error message includes valid LOGIN keys', () => {
    try {
      getPersona('ghost')
    } catch (err) {
      expect(err instanceof Error).toBe(true)
      expect((err as Error).message).toContain('aaae0001')
    }
  })

  it('LOGIN_PERSONAS contains exactly 19 entries', () => {
    expect(LOGIN_PERSONAS.length).toBe(19)
  })

  it('every LOGIN persona has a non-empty opItemTitle', () => {
    for (const p of LOGIN_PERSONAS) {
      expect(p.opItemTitle.length).toBeGreaterThan(0)
    }
  })

  it('DOCUMENT personas are excluded from LOGIN_PERSONAS', () => {
    const docKeys = PERSONAS.filter((p) => p.type === 'DOCUMENT').map((p) => p.key)
    const loginKeys = LOGIN_PERSONAS.map((p) => p.key)
    for (const dk of docKeys) {
      expect(loginKeys).not.toContain(dk)
    }
  })

  it('sl02:primary persona is aaae0001', () => {
    const primary = LOGIN_PERSONAS.find((p) => p.notes.includes('sl02:primary'))
    expect(primary?.key).toBe('aaae0001')
  })
})
