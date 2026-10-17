## Change a route

Each step ends at its **Done** line; the next step starts only after it. Every
edit revalidates the whole fixture inventory, so fixtures change before the
rule does. A work-profile handle carries an add or update through steps 1 to
6. `REVISION` is the current `revision` from step 1 or `list`, and
`CANDIDATE` the approved `candidateRevision`. An update uses `update` in place
of `add`, and every command after step 1 repeats its `--path-depth N` when one
was given.

**Other edits.** A removal, or a scope a link cannot express (`exact-host`,
`host-suffix`, or `opener`), keeps steps 3, 5, 7, and 8 and replaces the
handle commands:

- Identify: run `bun --silent run rules -- inspect RULE_ID --json`; Nathan
  runs the same command without `--json` in his own terminal.
- Request: for an add or update, Nathan saves the one-rule JSON to a mode-600
  file outside the repository (`browser-routing/rules.v1.schema.json` gives
  the shape). Done: `stat -f %Lp` on its path prints `600`, never its
  contents.
- Check, then edit: run `add` or `update` with `--request -`,
  `--if-revision`, and `--check`, reading that file on stdin, or
  `bun --silent run rules -- remove RULE_ID --if-revision REVISION --check --json`.
  After step 5, repeat it with `--if-result CANDIDATE --reviewed-scope` in
  place of `--check` for an add or update, or `--if-result CANDIDATE` in place
  of `--check` for a removal. Done: the returned `revision` equals the approved
  `candidateRevision`, or the refusal code and repair question reported. After
  `candidate-changed`, Nathan's file changed since the check: return to the
  check and step 5.

1. **Propose.** Every `propose` takes a `work-profile` handle, because the
   generated rule is a work route; a `personal-profile` handle refuses
   `expectation-mismatch`.
   - Add: with the handle from **[Check a link](check-link.md)**, run
     `bun --silent run rules -- propose --url-handle HANDLE --json` for a
     `suggestedId`.
   - Update: `RULE_ID` is the existing rule, and `HANDLE` a work example of
     the new scope. After `source-routes-to-work`, first ask Nathan to copy a
     work example of the narrower scope, and run **[Check a link](check-link.md)** step 1 with
     `--expect work-profile`; use only its handle here, whatever its
     `finding`.

   Then run
   `bun --silent run rules -- propose --url-handle HANDLE --id RULE_ID --json`.
   A `change` of `same` leaves the rule file unchanged: `candidateRevision`
   equals `revision`, the fixtures stay, and step 6 writes nothing. Done: an
   ok envelope with `change`, `fixtureBinding`, `revision`, and
   `candidateRevision`, or each returned `repairQuestion` asked to Nathan and
   answered.
2. **Exact-scope review.** Give Nathan the same command without `--json` to
   run from `PKG` in his own terminal:
   `bun run rules -- propose --url-handle HANDLE --id RULE_ID`. It prints the
   current and proposed scope, the generated rule JSON, the destination, the
   boundary example, and `candidateRevision`. When Nathan chooses fewer
   leading path segments, repeat steps 1 and 2 with `--path-depth N`. Done:
   Nathan says he has seen the exact current and proposed scope.
3. **Fixtures.** Tell Nathan the lists and ID fields `fixtureBinding` names.
   He edits `fixtureInventory` in `tests/browser-routing/fixtures.ts` in his
   own editor: one entry in `positives` with its `expectedRuleId`, and one
   negative neighbour with its `positiveRuleId` and personal-fallback
   `expectedRuleId`, in `negatives` with a `fixtureId` equal to the rule's
   `negativeFixtureId`, or in `workNegatives`. For an add, he writes both; for
   an update, he retargets both to the new scope; for a removal, he retires
   every fixture that names the rule ID and, for an approved rule, its entry
   in `tests/browser-routing/approved-baseline.ts`. A narrowing's personal link makes a
   good neighbour, and a second work page makes a good positive. A neighbour
   counts as independent when Nathan chose it. For a rule generated from a
   handle, or a `url-prefix` scope a request adds or changes, the CLI refuses
   a neighbour equal to its own boundary example; it does not re-judge the
   neighbour of an unchanged scope.
   `validateFixtureInventory` in `browser-routing/rule-management.ts` owns
   the pairing. Done: Nathan
   confirms one positive and one neighbour for each added or updated rule ID,
   and `git diff --stat` lists `tests/browser-routing/fixtures.ts`.
4. **Check.** Run
   `bun --silent run rules -- add --url-handle HANDLE --id RULE_ID --if-revision REVISION --check --json`.
   Done: ok with the step 1 `candidateRevision`, or the refusal code, its
   fixture list `path`, and its repair question reported. A fixture refusal
   returns to step 3.
5. **Approval.** Nathan reviews the full fixture diff in his own terminal,
   then approves this exact edit. Done: an explicit approval naming the rule
   ID, a handle edit's `change`, and the first 12 characters of
   `candidateRevision`. Approval of an earlier or different edit does not
   carry.
6. **Edit.** Run
   `bun --silent run rules -- add --url-handle HANDLE --id RULE_ID --if-revision REVISION --if-result CANDIDATE --reviewed-scope --json`.
   Done: the returned `revision` equals the approved `candidateRevision`, or
   the refusal code and repair question reported. After `link-expired`,
   Nathan copies the same link again: repeat step 1 with the new handle, and
   when `candidateRevision` is unchanged, the approval holds and this step
   runs with the new handle; otherwise restart at step 2. After
   `stale-source-revision` or `candidate-changed`, re-list and restart at
   step 1.
7. **Test.** Run `bun run check` and `bun run build:finicky` from `PKG`.
   Before judging a removal, ask Nathan: "Which profile should this link
   open in once RULE_ID is removed?"
   Run `bun --silent run link -- diagnose HANDLE --json` for every held
   handle: after an update, both the original link and the new-scope example.
   After an add or update, each diagnosis passes when its `source.destinationRole`
   equals that handle's own `expected`, and a `work-profile` handle's
   `source.matchedRuleId` is the edited rule ID. For a removal, compare
   `source.destinationRole` with Nathan's explicitly approved post-removal role.
   This proves source routing only;
   installed bytes, Finicky reload, and visible Chrome routing belong to
   **[Install](installation.md)**. A diagnosis then usually reports
   `install-differs-from-source`: the recheck still passes on its `source`
   fields, and its `nextAction` points to **[Install](installation.md)**, which keeps its own
   approval. Done: every check green and every held handle passing. Otherwise
   report the failing output or unanswered question; this step stays incomplete.
8. **Draft PR.** Stage named paths only, commit, push the task branch, and open
   a draft PR with `ghh`. Done: the draft PR link reported to Nathan for
   private diff review. Inside a herdr-projects 1.x board task, stop after the
   local commit instead: the board's finish line pushes the task branch and
   opens the draft PR. Done there: the commit and handback returned. A draft is
   not merged or installed. Then go to **[Check a link](check-link.md)** step 3.
