# Release and update plugins

Run `python3 scripts/plugin_checks.py release --base <destination-commit>` before
publishing a change. CI checks both marketplace catalogs and native manifests.
A change anywhere inside a published plugin requires a higher stable version.
Bump every native manifest for that plugin together. Adding another native
manifest still requires a version above every native version in the base commit. Catalog entries that carry
a version must match; catalogs that derive it from the manifest stay unversioned.

## Update and verify on each machine

Use the plugin's existing native marketplace. The commands below use Monash as
an example; use the selected plugin and marketplace names for other plugins.

```sh
claude plugin marketplace update monash-plugins
claude plugin update monash-tools@monash-plugins --scope user --json
codex plugin marketplace upgrade monash-plugins --json
codex plugin add monash-tools@monash-plugins --json
```

Before updating, record the selected installed path and marketplace source from
the native plugin inventory. Preserve unrelated plugins and persistent data.
Verify the marketplace's Git commit matches the intended release. An intentional
ref pin remains a pin; do not replace it with `main` to obtain a newer version.

Use `update` for native refresh followed by mandatory verification. It fails if
the native manager reports success but leaves stale files. Pass `--marketplace`
with the configured marketplace name. Use `verify` alone for a read-only audit.

Claude `update` supports user-scoped installations. Before any update command,
it requires exactly one `claude plugin list --json` record with the selected
`name@marketplace` identity and `scope: user`. Its `installPath` must match
`--installed`. Project-scoped and folder-backed `readFromFolder` installations
require their native update route. After the update, the command queries the
same user identity again, requires the expected version, and verifies the current
`installPath`. Missing or ambiguous records fail verification.

Codex `update` checks the identity, marketplace and version returned by
`codex plugin add --json`, then verifies its `installedPath`. Both managers can
select a new versioned cache directory while retaining the old one. The supplied
`--installed` path identifies the previous install; verification follows the
new native path. Invalid native JSON or metadata fails verification.

Each native command has a 300-second timeout. Set `--timeout-seconds` to a
positive finite number to change it. A timeout stops the sequence and returns a
JSON failure. Its update outcome is unknown. Inspect the selected plugin and
marketplace through the native CLI before retrying; do not assume the timed-out
command had no effect.

Run the command for the selected installation, using a clean checkout of the
intended release as the expected source:

```sh
python3 scripts/plugin_checks.py update --marketplace monash-plugins \
  --source /path/to/expected-release/plugins/monash-tools \
  --harness claude --installed /path/from/claude/plugin/inventory
python3 scripts/plugin_checks.py update --marketplace monash-plugins \
  --source /path/to/expected-release/plugins/monash-tools \
  --harness codex --installed /path/from/codex/plugin/inventory
```

The same verifier accepts other plugin sources with native manifests in other
Git repositories. It checks the installed name, version, every tracked source
file and each executable permission bit. It ignores generated or untracked installation files;
it does not attest absence of extra files or trust a directory's version label.
Exit 1 means the installation is not verified. JSON output identifies the source
commit, version, harness and number of checked files without reading credentials.

Use this same command on the laptop and Mini, against the same expected commit.
Do not compare a Mini install to a stale Mini marketplace and call that current.
If native update reports success but verification fails, inspect the marketplace
commit and configured source before retrying. For an unpinned stale marketplace,
refresh or re-register that exact source using native commands. Reinstall only
the selected plugin if needed, keeping persistent data. Rerun verification.

After file verification, run the plugin's existing smoke check. For Bitbucket,
use the installed entry point's `status` with explicit workspace and repository.
Reload or start a fresh host session before claiming activation. File verification
always reports activation as unverified; it does not restart running agents.

## Local checks

```sh
python3 -m unittest discover -s tests -v
bun run --cwd plugins/monash-tools check
bun run --cwd plugins/monash-tools/skills/bitbucket test:integration
```

Hosted CI runs the portable Monash Tools typecheck, lint and test scripts and
rebuilds the committed Bitbucket bundle to detect drift. Installed Finicky
compatibility and genuine-wrapper integration require their real dependencies
on the host and remain separate from hosted CI. No credential access is required
for the release or installation verifier.
