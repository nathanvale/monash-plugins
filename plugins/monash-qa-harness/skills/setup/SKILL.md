---
name: setup
description: "Pre-flight check for the monash-qa-harness. Resolves all 19 IDMQAT LOGIN personas against 1Password, verifies credentials and TOTP codes, and reports per-persona status. Must pass before running seed-population, round-trip, verify, or cleanup."
argument-hint: "[--quick|--full]"
allowed-tools: Bash, Read
disable-model-invocation: true
---

# monash-qa-harness:setup

# tier: 1 — read-only pre-flight, no Banner writes

Pre-flight persona resolution check. Runs `bun run scripts/setup.ts` to resolve all 19 LOGIN personas and confirm 1Password credentials are accessible. No browser interaction required.

See `/monash-qa-harness:shared-knowledge` for L1–L14 spike findings, the persona registry, and Banner glossary.

## When to Run

- Before any QA session that uses this harness
- After rotating IDMQAT credentials
- When troubleshooting `op` CLI access issues

## Steps

1. Run the resolution check:
   ```bash
   bun run "${CLAUDE_PLUGIN_ROOT}/scripts/setup.ts"
   ```

2. Parse the output:
   - `✅` — persona resolved with valid TOTP
   - `⚠️` — known gap (STUDENT017_MFA_SECRET missing for `etsi0003` / `A00010016`) — acceptable
   - `❌` — hard failure — halt and fix before continuing

3. If any `❌` appear:
   - `1Password CLI is not signed in` → run `op signin`, then retry
   - `item not found` → run `autofill-idmqat-from-bundles.py` to repopulate the vault
   - Other errors → check the full message; likely a vault permission issue

4. Report back to the user with the counts: `N ok, N warn, N fail`.

## Arguments

| Argument | Effect |
|----------|--------|
| `--quick` | (default) Run resolution; stop at first hard failure |
| `--full` | Run all personas even if some fail; useful for bulk auditing |

## Trigger keywords

setup, pre-flight, persona, op signin, 1Password, IDMQAT, credentials, TOTP, qa-harness ready
