# Bitbucket credentials through 1Password

The CLI owns the 1Password route. With no caller credential variables, `bb`
selects the workspace mapping saved by `bb configure` and runs itself again
behind `~/code/dotfiles/bin/with-one-password-token`. The service-account token
stays with `op`; the `bb` child receives only the API credential and the
nonsecret email. Reach the `one-password` skill for wrapper custody and
approved setup.

## Save the mapping once per host

Obtain the 1Password account UUID, vault ID, item ID, username field ID and
credential field ID from the credential owner. These IDs are the whole binding;
missing or ambiguous IDs block setup. `bb` reads only the mapped item and never
lists accounts, vaults or items.

```bash
bb configure --workspace <workspace> --op-account <account-uuid> \
  --op-vault <vault-id> --op-item <item-id> \
  --op-username-field <field-id> --op-credential-field <field-id>
```

- Review the preview, then rerun with `--execute`.
- `--op-account` is the `account_uuid` that `op whoami` reports for the scoped
  service account.
- Add `--bitbucket-email <email>` to also assert the item's username.
- `bb help configure` names the saved file location and accepted shapes.

Then run `bb status` in that workspace. A clean custody check alone does not
prove Bitbucket access.

## Route checks and repairs

Each invocation runs the wrapper `check`, `op whoami`, one fixed `op item get`
and one `inject`. The first failure stops the route before `bb` starts:

| Code | Repair owner |
| --- | --- |
| `auth_missing` | No mapping saved: run `bb configure`. |
| `credential_mapping_missing` / `_ambiguous` | Configure that workspace, or name the workspace in the `api` path. |
| `credential_config_unsafe` / `_invalid` | Restore owner-only permissions or reconfigure. |
| `credential_wrapper_missing` / `credential_custody_blocked` | Dotfiles owner, through the wrapper's redacted `check` repair. |
| `credential_account_unverified` / `_mismatch` | Credential owner confirms the service account and account UUID. |
| `credential_item_unreadable` / `credential_item_shape_invalid` / `credential_username_mismatch` | Credential owner fixes vault access or the item. |
| `credential_injection_failed` | Credential owner checks the credential field; follow `retry_safety` for a write. |

The item must be an `API_CREDENTIAL` with an email `STRING` username field and a
single-line `CONCEALED` API credential that is not a service-account token.

Caller credential variables take precedence over a saved mapping, and
`auth_ambiguous` still rejects several modes. Workers never read, source or copy
the wrapper's `.env`, or export its token. Auth or permission failure stays
blocked; after an uncertain write, inspect the same target before retrying.

## Test the credential route

From `plugins/monash-tools/skills/bitbucket`, run `bun run test` for the
self-contained suite. Run `bun run test:integration` for composition with the
genuine executable at `~/code/dotfiles/bin/with-one-password-token`; this target
fails its dependency preflight when the wrapper is missing. Integration uses
isolated homes, fixture credentials and a fake `op`, without live secrets or
Bitbucket requests.
