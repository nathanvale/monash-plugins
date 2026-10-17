## Add Work Link in Raycast

1. Set the extension's Package Folder preference to `plugins/monash-tools` in
   a linked task-branch worktree. The CLI refuses the main checkout, detached
   HEAD, an in-progress merge, and rule and fixture files in different
   worktrees. Done: the chosen folder is a linked worktree on a task branch.
2. Copy one work link and run **Add Work Link**. Choose a path scope and enter a
   different page on the same host that should stay personal. Choose the
   personal page yourself; the CLI's suggested boundary is not independent
   evidence. Done: Raycast shows the host, path prefix, work destination,
   included work page, excluded personal page, and boundary example.
3. Review the worktree folder, branch, uncommitted file count, rule ID, and
   candidate revision before confirming. Confirmation asks the CLI to add the
   source rule and both generated fixtures under one guarded candidate. The
   CLI leaves an interruption journal when the paired write cannot finish;
   use Raycast's **Recover Interrupted Add** action before another edit. Done:
   Raycast reports whether source routing now matches the work link. A source
   write does not commit, build, install, reload Finicky, or open a browser.
4. Have Nathan review the private source diff in his own terminal. Commit the
   approved source on its task branch, run the package checks, and use
   **[Install](installation.md)** only after its separate approval. Done: source, commit, and
   installed states are reported separately.

The generated fixture file supplements `fixtures.ts`; it does not replace or
change hand-authored entries. The rule and both fixtures are validated together,
and the candidate revision binds both files. The CLI keeps query and fragment
out of its captured examples.
