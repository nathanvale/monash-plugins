# Bitbucket credentials through 1Password

Use the existing `with-one-password-token` wrapper for the declared Bitbucket
API credential. Reach the `one-password` skill for its custody and approved
setup route. The service-account token belongs to `op`; the Bitbucket CLI
receives only the API token and nonsecret email.

## Bind the request

Obtain the account, vault ID, item ID, username field ID, credential field ID
and expected shapes from the user or project owner. Confirm that the wrapper's
scoped service account serves that account. These are request bindings, not
global defaults. Missing or ambiguous mapping blocks execution; do not list
accounts, vaults or items to discover it.

Read the wrapper contract and run its local custody check on the execution host:

```bash
TOKEN_WRAPPER="$HOME/code/dotfiles/bin/with-one-password-token"
"$TOKEN_WRAPPER" --help
"$TOKEN_WRAPPER" check
```

On failure, return its redacted repair code to the setup owner. Token-source
creation, bootstrap or transfer requires explicit user-approved setup. Workers
do not read, source, create or copy the wrapper's `.env`, or export its token.
Interactive fallback requires approval through `one-password`.

## Read one item and inject one field

Bind `BB_OP_VAULT_ID`, `BB_OP_ITEM_ID`, `BB_OP_USERNAME_FIELD_ID` and
`BB_OP_CREDENTIAL_FIELD_ID` to the declared mapping for this invocation. Bind
`BB_WORKSPACE` and `BB_REPOSITORY` to the intended target. Use exact IDs so the
item read and secret reference identify the same item. The example expects an
`API_CREDENTIAL` item, a nonsecret email-shaped `STRING` username and a nonempty,
single-line `CONCEALED` API credential that is not a service-account token.

The fixed-item JSON stays captured in the process. Emit validation metadata
only, never the raw response or field values. Let the wrapper resolve the API
field again for injection. Set the nonsecret email **after** injection because
the wrapper scrubs the caller's environment. An assumed `with-env` route or
`op run` does not provide this custody contract.

This example makes one read-only `repo` call. Discover the requested command
through the skill's CLI help and retain its write-approval and unknown-outcome
rules for later operations.

```bash
BB_CLI_PATH="$SKILL_DIR/dist/cli.js" bun - <<'JS'
import { spawnSync } from "node:child_process";

function stop(message) { console.error(message); process.exit(1); }
function binding(name) {
  const value = process.env[name];
  if (!value || /[<>\r\n]/.test(value)) stop(`Bind ${name} from the request owner.`);
  return value;
}
const vault = binding("BB_OP_VAULT_ID"), item = binding("BB_OP_ITEM_ID");
const userField = binding("BB_OP_USERNAME_FIELD_ID");
const apiField = binding("BB_OP_CREDENTIAL_FIELD_ID");
if ([vault, item, userField, apiField].some(value => /[/?#]/.test(value))) {
  stop("Use the declared exact vault, item and field IDs.");
}
const cli = binding("BB_CLI_PATH"), workspace = binding("BB_WORKSPACE");
const repo = binding("BB_REPOSITORY");
const wrapper = `${process.env.HOME}/code/dotfiles/bin/with-one-password-token`;
function readUsername() {
  const read = spawnSync(wrapper,
    ["op", "item", "get", item, "--vault", vault, "--format", "json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (read.error || read.status !== 0) stop("Scoped item read failed; return to the credential owner.");
  let record;
  try { record = JSON.parse(read.stdout); }
  catch { stop("Scoped item response was not valid JSON."); }
  const fields = Array.isArray(record.fields) ? record.fields : [];
  const users = fields.filter(field => field.id === userField && field.type === "STRING");
  const tokens = fields.filter(field => field.id === apiField && field.type === "CONCEALED");
  if (record.id !== item || record.vault?.id !== vault || record.category !== "API_CREDENTIAL" ||
      users.length !== 1 || tokens.length !== 1 ||
      typeof users[0].value !== "string" || !/^[^@\s]+@[^@\s]+$/.test(users[0].value) ||
      typeof tokens[0].value !== "string" || !tokens[0].value ||
      /\s/.test(tokens[0].value) || tokens[0].value.startsWith("ops_")) {
    stop("Item category or declared field shapes did not match; stop for the owner.");
  }
  console.error(JSON.stringify({ mapping_verified: true, email_shape: true, api_credential_shape: true }));
  return users[0].value;
}
const email = readUsername();
const result = spawnSync(wrapper,
  ["inject", "BITBUCKET_API_TOKEN", `op://${vault}/${item}/${apiField}`, "--",
   "/usr/bin/env", `BITBUCKET_EMAIL=${email}`, "bun", "--no-install", cli,
   "repo", "--workspace", workspace, "--repo", repo],
  { stdio: "inherit" });
if (result.error) stop("Credential injection could not launch the CLI.");
process.exit(result.status ?? 1);
JS
```

Report the CLI result and resolved repository identity. Auth or permission
failure remains blocked; a successful local custody check alone does not prove
Bitbucket access. Preserve the CLI repair hint and inspect the same target
after an uncertain write before retrying.
