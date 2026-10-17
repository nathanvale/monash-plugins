## Install

Installation is separate from rule editing and follows exact source review.

1. `build`, then `preview` against the current target. Done: the candidate and
   installed identities reported, with no bytes changed.
2. Show Nathan the preview identities and ask for explicit approval to replace
   the live target. Done: approval naming this preview.
3. `apply`, then `verify`. Done: byte identity reported.
4. Report source, built, installed, Finicky-reloaded, and visibly routed as
   separate states; byte verification proves only the first three. Visible
   routing needs Nathan's own click in Chrome. Then go to **[Check a link](check-link.md)**
   step 3.

After an unknown outcome, run `recover` and report its result before any
retry. When `recover` reports an observed target hash, or `null` for an absent
target, show Nathan that value; run `resolve` only with the value he
acknowledges, because acknowledging it accepts the target as it now stands.
`rollback` restores a named prior installation and needs the same explicit
approval as `apply`.
