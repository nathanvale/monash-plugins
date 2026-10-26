# Experience SDK Storybook runtime

Complete this procedure for Experience SDK targets before returning a usable
URL or changing a session. Standalone targets use their owning runtime procedure.

1. Discover the doctor's current contract:
   `pnpm -C packages/portal-ui exec storybook-doctor commands --json`.
   Read `help <command>` for flags and repairs. Source owner:
   `packages/portal-ui/tools/storybook-doctor/`. Use this package-local front door.
2. Treat an inherited `STORYBOOK_URL` as unverified: doctor defaults to it and
   skips discovery while it is set. Pass the observed URL as `--url` to every
   URL-taking command. To discover, remove the variable for that invocation
   only, for example `env -u STORYBOOK_URL pnpm -C packages/portal-ui exec ...`;
   leave the shell and other agents' environments unchanged.
   Inspect `sessions --repo <target-package> --json`, then run
   `doctor --repo <target-package> --url <observed-url> --json` for a known target.
   With no URL, let doctor discover candidates; apply step 3 before selection.
   Read `status`, findings and `data.next_safe_action`; exit code or manager
   reachability alone does not prove a usable target.
3. Use Doctor's live session ledger entry and process evidence to apply the
   [common ownership rule](../SKILL.md#run), Run step 3.
   `data.start.used_tmux: true` alone is insufficient. `used_tmux: false` means
   this call created no managed session; it may still reuse a same-task session
   with matching ownership evidence. Without that proof, an
   `existing_storybook_session_reused` start remains attached or unowned.
   Record URL, port and start identity in private runtime state.
4. Start through doctor only when needed; read `help start` and pass the
   selected port as `--port`; doctor-owned starts require tmux. On an
   occupied port Doctor reuses a healthy reachable Storybook without ownership
   or returns `blocked`, leaving the process alone; for an owned session
   choose another port. Take URLs from reachable `data.session` or successful `data.start`, then
   apply step 3 before claiming the session.
5. For collisions, stale sessions or manager/theme changes, follow the named
   diagnostic repair through the actual owner under the
   [common session and candidate rules](../SKILL.md#run), Run step 3. Re-run
   doctor with the exact repaired URL and confirm target, new start identity
   where restarted, manager and required manifests.
6. For rendered proof after readiness, keep the Doctor session as process
   owner, pass its exact URL, and close it with `close --session <name>` (or
   `--port`) from the custody that started it, following
   [local headless proof](../../extension-delivery/references/local-proof.md).
