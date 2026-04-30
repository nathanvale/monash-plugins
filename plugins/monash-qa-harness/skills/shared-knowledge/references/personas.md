# Persona Registry

Human-readable view of the IDMQAT QA fleet. Source of truth: `~/code/monash-smst/memory/context/qa-test-accounts.md`. Typed mirror: `scripts/personas.ts`.

For credential lookup: `op item get "<opItemTitle>" --vault "API Credentials"`.

---

## Students — AU

| Key | Banner ID | Role Tag | Notes |
|-----|-----------|----------|-------|
| `aaae0001` | `40001119` | `sl02:primary` | AU domestic UG. "Kylee LIABAUTO Addison Lang LIABAUTO" in Banner. **Primary E2E student — use this first.** |
| `etsi0003` | `40001134` | `sl02:multi-term` | AU domestic UG. Multi-term 2026 S1+S2. STUDENT017 MFA key collision (L: STUDENT017_MFA_SECRET missing — TOTP unavailable; workaround: scan per-folder QR from MVault). |
| `sabd0032` | `40001125` | `state:withdrawn`, `state:oshc` | AU international UG. Withdrawn + OSHC cover. |
| `nabb0001` | `40001126` | `state:inactive`, `state:credit-card` | AU domestic UG. Inactive + legacy credit card (ACC). |
| `A00010016` | `A00010016` | `state:hold` | AU domestic UG with hold entry. JS var name "Cindy Martin" stale — real name: Maude Monahan. STUDENT017 key collision with etsi0003 (no per-folder MVault entry). |
| `jyar0001` | `40001121` | `type:aiug` | AU international UG. No credit card. |
| `Jack.Thatcher1` | `40001128` | `state:credit-card` | AU international UG. Credit refund (ACCR). |

## Students — Region Coverage

| Key | Banner ID | Region | Notes |
|-----|-----------|--------|-------|
| `aafz0003` | `40001122` | Malaysia | Domestic UG (MDUG). |
| `rlak0005` | `40001127` | Malaysia | International UG + OSHC (MIUG). |
| `mabb0004` | `40001123` | Indonesia | Domestic UG (IDUG). |
| `tabb0002` | `40001124` | Indonesia | International UG (IIUG). |

## Staff — AU

| Key | Banner ID | Capabilities | Notes |
|-----|-----------|-------------|-------|
| `qa-liab-automation02` | `A00014162` | `sl02:staff-approver`, `cap:approver-charges`, `cap:approver-oshc`, `cap:approver-fee`, `cap:erm` | AU full-stack approver. |
| `qa-liab-automation03` | `A00014163` | `cap:submitter-charges`, `cap:refund`, `cap:approver-oshc` | AU submitter + refund + OSHC approver. |

## Staff — Region Coverage

| Key | Banner ID | Region | Capabilities |
|-----|-----------|--------|-------------|
| `qa-liab-automation04` | `A00014164` | Indonesia | Submitter + refund. |
| `qa-liab-automation05` | `A00014165` | Malaysia | Submitter + refund. |
| `qa-liab-automation06` | `A00014166` | Malaysia | Approver-only. |
| `qa-liab-automation07` | `A00014167` | Indonesia | Approver-only. |

## Admin

| Key | Banner ID | Role | Notes |
|-----|-----------|------|-------|
| `qa-liab-automation01` | `A00014168` | Academic Admin | Banner General + Student + TSADETL. |
| `John.Ni` | `A00014169` | SUPER_ADMIN | Only when explicitly needed. |

---

## Email Domains

| Role | Domain |
|------|--------|
| Students | `@student.idmqat.monash.edu` |
| Staff / Admin | `@idmqat.monash.edu` |

Full email = `<key><domain>`. e.g. `aaae0001@student.idmqat.monash.edu`.

---

## 1Password Vault

All items live in vault: **API Credentials**, tag: `monash-idmqat-test`.

Item title pattern: `Monash IDMQAT — <key> (<description>)`.

### Known Gaps

- `etsi0003` and `A00010016`: STUDENT017 MFA key collision. `STUDENT017_MFA_SECRET` missing from the bulk MFA bundle. Per-persona TOTP unavailable via standard `op` fetch. Workaround: scan the per-folder QR from MVault manually. These two personas will show `⚠️ warn` (not `❌ fail`) in setup output.
- Document bundles (`bundle-passwords`, `bundle-mfa`): not loginable; hold JSON blobs for bulk autofill.
