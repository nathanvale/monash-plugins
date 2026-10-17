---
name: setup
description: "Resolve the registered IDMQAT LOGIN personas and check 1Password credentials and TOTP before a QA session. Read-only, no browser required."
allowed-tools: Bash, Read
disable-model-invocation: true
---

# Check QA persona access

Run this read-only pre-flight before a harness QA session, after IDMQAT
credential rotation, or when diagnosing `op` access. It resolves the registered LOGIN
personas and verifies accessible credentials and TOTP without opening a browser.

```bash
bun run "${CLAUDE_PLUGIN_ROOT}/scripts/setup.ts"
```

The executable checks every entry in `LOGIN_PERSONAS`.

## Read the result

- `✅`: resolved persona with valid TOTP.
- `⚠️`: known missing `STUDENT017_MFA_SECRET` for `etsi0003` / `A00010016`;
  acceptable warning.
- `❌`: hard failure. Halt dependent QA until repaired.

For `1Password CLI is not signed in`, run `op signin` and retry. For `item not
found`, use `autofill-idmqat-from-bundles.py` to repopulate the vault. For other
errors, follow the full error, including vault permissions.

Return `N ok, N warn, N fail`. The check passes when hard failures are zero;
retain the known warning explicitly. Use [personas](../shared-knowledge/references/personas.md)
only when resolving a persona or credential mapping.
