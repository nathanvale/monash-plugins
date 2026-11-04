# Frontend unit admission

This section admits every extension frontend, Storybook authoring, form and
data unit. Those skills enter with a valid admitted unit or return here.
Resume an existing admitted unit without repeating admission.

1. Read the [owner map](../../extension-delivery/references/owners.md) and the
   accepted packet, current goal, coverage and applicable repository instructions.
   Refresh live code and execution state before relying on a prior handoff.
   Before first implementation, require the packet's retained passing
   [preparation readiness](../../extension-packet/SKILL.md#preparation-readiness)
   result. Return incomplete preparation to that owner. For an existing
   admitted unit, preserve its scope; reopen preparation only when new
   evidence contradicts that readiness.
2. Resolve the accepted packet revision, base authority, immutable MRDS archive
   identity and host peer contract. Prove installed bytes against the admitted
   archive; matching version labels alone do not establish dependency custody.
3. Route dispatch by the commands installed `herdr-projects help` lists:
   - **1.x board** (lists `add`, `delegate` and `details` as commands; check
     this first): add one task per admitted unit with `herdr-projects add
     "<unit>" --repo <code repo> --desc "<packet revision, unit, owned paths,
     stop boundary>"`. Add `--delegate` only with dispatch authority and a
     recorded repo-entry decision for that repo in the
     [owner map](../../extension-delivery/references/owners.md) (`merge.pr`,
     `merge.by`); without one, add without `--delegate` and return the
     publication decision. Run a signed-in or hosted browser unit with
     `--worker.agent codex` on the machine whose Chrome holds the session;
     a local headless proof unit takes any capable worker
     ([browser proof routing](../../extension-delivery/references/browser.md)).
     Otherwise return the bounded browser request. The
     answer (`added` from `add`, `started` from `delegate`) plus
     `herdr-projects details <id>` is the acknowledgement. The board owns the
     worktree, review and merge; keep no second queue or claim. Inside a board
     task, add tasks only when its description or a human explicitly says to.
   - **0.2.x projects** (`new`, `thread`): resolve the caller's managed-project
     owner through installed `herdr` and its control route. Create or reuse the
     extension's Herdr project through that owner's current procedure. Pass the
     exact packet revision, roadmap, code owner and first ready unit to its
     Stage Manager; verify actual acknowledgement before dispatch. Preserve
     existing workers and queue. Keep signed-in browser work with Codex.
   - **Otherwise**, or when the chosen route is unavailable: return the ready
     packet and the missing capability.

   A packet without an adopted task store needs no invented Task identity.
4. For each admitted unit record outcome, owned paths, verified base, source
   rows, open decisions and stop boundary. Give authorised parallel workers
   compatible scopes and one owner for shared modules and integration.
