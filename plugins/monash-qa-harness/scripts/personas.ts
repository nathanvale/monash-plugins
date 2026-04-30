/**
 * Typed persona table for the IDMQAT QA fleet.
 *
 * Source of truth: ~/code/monash-smst/memory/context/qa-test-accounts.md
 * — encode changes there first, then update this table.
 *
 * 19 LOGIN personas + 2 DOCUMENT bundle items.
 * DOCUMENT items are not loginable; they hold consolidated password/MFA bundles
 * for bulk autofill via scripts/autofill-idmqat-from-bundles.py.
 */

export type PersonaRole = 'student' | 'staff' | 'admin'
export type PersonaRegion = 'au' | 'my' | 'id' | 'multi'
export type PersonaType = 'LOGIN' | 'DOCUMENT'

export interface Persona {
  /** Short identifier used as the persona key (e.g. "aaae0001") */
  key: string
  /** Full 1Password item title in the "API Credentials" vault */
  opItemTitle: string
  /** Banner person ID (UDC format for staff/admin, numeric ID for students) */
  bannerId: string
  role: PersonaRole
  region: PersonaRegion
  type: PersonaType
  /** Email domain suffix: students = @student.idmqat.monash.edu, staff/admin = @idmqat.monash.edu */
  emailDomain: string
  /** Human-readable notes for quick identification */
  notes: string
}

/** All 19 login-capable personas plus 2 document bundles. */
export const PERSONAS: readonly Persona[] = [
  // ── Students — AU primary picks ──────────────────────────────────────────
  {
    key: 'aaae0001',
    opItemTitle: 'Monash IDMQAT — aaae0001 (AU domestic UG, primary E2E)',
    bannerId: '40001119',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'ADUG — "Kylee LIABAUTO Addison Lang LIABAUTO" in Banner. Primary E2E student. sl02:primary tag.',
  },
  {
    key: 'etsi0003',
    opItemTitle: 'Monash IDMQAT — etsi0003 (AU multi-term 2026 S1+S2)',
    bannerId: '40001134',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes:
      'ADUG — multi-term 2026 S1+S2. STUDENT017 key collision with A00010016; MFA bundle missing STUDENT017_MFA_SECRET — workaround: scan per-folder QR from MVault. sl02:multi-term tag.',
  },
  {
    key: 'sabd0032',
    opItemTitle: 'Monash IDMQAT — sabd0032 (AIUG withdrawn + OSHC cover)',
    bannerId: '40001125',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'AIUG — withdrawn + OSHC cover. state:withdrawn + state:oshc.',
  },
  {
    key: 'nabb0001',
    opItemTitle: 'Monash IDMQAT — nabb0001 (ADUG inactive + legacy credit card)',
    bannerId: '40001126',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'ADUG — inactive + legacy credit card (ACC). state:inactive + state:credit-card.',
  },
  {
    key: 'A00010016',
    opItemTitle: 'Monash IDMQAT — A00010016 Maude Monahan (ADUG with hold entry)',
    bannerId: 'A00010016',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes:
      'ADUG — hold entry rendering. STUDENT017 key collision with etsi0003; no per-folder MVault entry. state:hold. JS var name "Cindy Martin" is stale — real name is Maude Monahan.',
  },
  {
    key: 'jyar0001',
    opItemTitle: 'Monash IDMQAT — jyar0001 (AU international UG, no credit card)',
    bannerId: '40001121',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'AIUG — AU international, no credit card. type:aiug.',
  },
  {
    key: 'Jack.Thatcher1',
    opItemTitle: 'Monash IDMQAT — Jack.Thatcher1 (AIUG with credit refund ACCR)',
    bannerId: '40001128',
    role: 'student',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'AIUG — credit refund (ACCR). state:credit-card.',
  },
  // ── Students — region coverage ───────────────────────────────────────────
  {
    key: 'aafz0003',
    opItemTitle: 'Monash IDMQAT — aafz0003 (Malaysia domestic UG)',
    bannerId: '40001122',
    role: 'student',
    region: 'my',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'MDUG — Malaysia domestic.',
  },
  {
    key: 'rlak0005',
    opItemTitle: 'Monash IDMQAT — rlak0005 (Malaysia international UG + OSHC)',
    bannerId: '40001127',
    role: 'student',
    region: 'my',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'MIUG — Malaysia international + OSHC. state:oshc.',
  },
  {
    key: 'mabb0004',
    opItemTitle: 'Monash IDMQAT — mabb0004 (Indonesia domestic UG)',
    bannerId: '40001123',
    role: 'student',
    region: 'id',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'IDUG — Indonesia domestic.',
  },
  {
    key: 'tabb0002',
    opItemTitle: 'Monash IDMQAT — tabb0002 (Indonesia international UG)',
    bannerId: '40001124',
    role: 'student',
    region: 'id',
    type: 'LOGIN',
    emailDomain: '@student.idmqat.monash.edu',
    notes: 'IIUG — Indonesia international.',
  },
  // ── Staff ─────────────────────────────────────────────────────────────────
  {
    key: 'qa-liab-automation02',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation02 (AU full-stack approver)',
    bannerId: 'A00014162',
    role: 'staff',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes:
      'AU full-stack approver: admin-charges + OSHC + course-fee + ERM. cap:approver-charges + cap:approver-oshc + cap:approver-fee + cap:erm. sl02:staff-approver tag.',
  },
  {
    key: 'qa-liab-automation03',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation03 (AU submitter + refund + OSHC approver)',
    bannerId: 'A00014163',
    role: 'staff',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'AU submitter + refund + OSHC approver. cap:submitter-charges + cap:refund + cap:approver-oshc.',
  },
  {
    key: 'qa-liab-automation04',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation04 (Indonesia submitter + refund)',
    bannerId: 'A00014164',
    role: 'staff',
    region: 'id',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'Indonesia submitter + refund.',
  },
  {
    key: 'qa-liab-automation05',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation05 (Malaysia submitter + refund)',
    bannerId: 'A00014165',
    role: 'staff',
    region: 'my',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'Malaysia submitter + refund.',
  },
  {
    key: 'qa-liab-automation06',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation06 (Malaysia approver-only)',
    bannerId: 'A00014166',
    role: 'staff',
    region: 'my',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'Malaysia approver-only.',
  },
  {
    key: 'qa-liab-automation07',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation07 (Indonesia approver-only)',
    bannerId: 'A00014167',
    role: 'staff',
    region: 'id',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'Indonesia approver-only.',
  },
  // ── Admin ─────────────────────────────────────────────────────────────────
  {
    key: 'qa-liab-automation01',
    opItemTitle: 'Monash IDMQAT — qa-liab-automation01 (Academic Admin)',
    bannerId: 'A00014168',
    role: 'admin',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'Academic Admin (Banner General + Student + TSADETL).',
  },
  {
    key: 'John.Ni',
    opItemTitle: 'Monash IDMQAT — John.Ni (SUPER_ADMIN)',
    bannerId: 'A00014169',
    role: 'admin',
    region: 'au',
    type: 'LOGIN',
    emailDomain: '@idmqat.monash.edu',
    notes: 'SUPER_ADMIN — only when explicitly needed. state:super-admin.',
  },
  // ── Document bundles (not loginable) ─────────────────────────────────────
  {
    key: 'bundle-passwords',
    opItemTitle: 'Monash IDMQAT — All passwords (bundle)',
    bannerId: '',
    role: 'admin',
    region: 'multi',
    type: 'DOCUMENT',
    emailDomain: '',
    notes: 'JSON document: passwordKey → password. Used by autofill-idmqat-from-bundles.py.',
  },
  {
    key: 'bundle-mfa',
    opItemTitle: 'Monash IDMQAT — All MFA secrets (bundle)',
    bannerId: '',
    role: 'admin',
    region: 'multi',
    type: 'DOCUMENT',
    emailDomain: '',
    notes: 'JSON document: mfaKey → base32 TOTP secret. Missing STUDENT017_MFA_SECRET (affects etsi0003, A00010016).',
  },
] as const

/** The 19 personas that have 1Password LOGIN items and can be authenticated. */
export const LOGIN_PERSONAS = PERSONAS.filter((p): p is Persona & { type: 'LOGIN' } => p.type === 'LOGIN')

/** Look up a persona by key. Throws a clear error if not found. */
export function getPersona(key: string): Persona {
  const found = PERSONAS.find((p) => p.key === key)
  if (!found) {
    const validKeys = LOGIN_PERSONAS.map((p) => p.key).join(', ')
    throw new Error(`Unknown persona key "${key}". Valid LOGIN keys: ${validKeys}`)
  }
  return found
}

/** Full email address for a persona (username + domain). */
export function personaEmail(persona: Persona): string {
  return `${persona.key}${persona.emailDomain}`
}
