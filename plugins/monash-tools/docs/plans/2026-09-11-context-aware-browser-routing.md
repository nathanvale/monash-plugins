# Context-aware browser routing

Status: accepted for implementation and qualification

Nathan accepted this private implementation and qualification plan on
2026-09-11. The approval covers the negative fixtures, implementation,
automated proof, draft pull request, non-default trial, attended browser
qualification, default-handler switch, durability checks, and rollback proof.
It explicitly excludes merging a pull request.

The requirement owner is
`dotfiles/docs/specs/2026-09-11-context-aware-browser-routing.md` on the
`codex/raycast-profile-research` branch. The associated research note owns the
product comparison and acceptance matrix. This plan points to those owners
instead of copying their requirements.

## Owner and source state

The employer-private `monash-tools` plugin is the correct owner because the
finished rules necessarily contain employer hosts, paths, tenant evidence,
opener identities, fixtures, and profile mappings. The public dotfiles
repository and the configured vault are rejected as owners for those values.

The current source state is incomplete:

- The target worktree contains no current host-routing module, rules, tests, or
  command.
- The browser-lane registry owns browser identity and automation admission. It
  does not own default-browser host routing.
- Current runbooks, skills, and legacy-agent prose are migration references,
  not a complete routing authority.
- A deleted historical browser configuration is evidence of prior intent, not
  an accepted rule set.
- The last broad host inventory and the newer per-host candidate are orphaned
  or partial. Neither can be promoted silently.
- The personal specification and research files are currently untracked in
  their isolated dotfiles worktree. They remain requirement evidence, but
  their Git state must not be mistaken for accepted private rules.

This plan is replaceable until operator approval. Git will own review,
retention, deletion, and recovery after it is committed. The foreground agent
is the only writer. Nathan is the decision authority.

## Proposed rule inventory

The IDs below are stable review buckets. Concrete private values must receive
numbered child IDs in source order, such as `WORK-EXACT-01`, before approval.
No child ID is accepted merely because a legacy source contains it.

| ID family | Candidate evidence | Proposed decision |
| --- | --- | --- |
| `WORK-EXACT-*` | Genuinely work-owned exact hosts | Carry forward only when the current owner and intended destination are confirmed. |
| `WORK-SUFFIX-*` | Genuinely work-owned host suffixes | Carry forward only with a label-boundary match and an explicit ownership confirmation. |
| `SHARED-PATH-*` | Shared host plus path, tenant, account, or equivalent positive evidence | Carry forward only with a paired negative neighbour fixture. |
| `OPENER-*` | Approved source application bundle override | Decide individually. Do not infer approval from display names or old automation prose. |
| `NEG-SHARED-*` | Personal neighbour for each shared-service rule | Required whenever the paired positive rule is carried forward. |
| `NEG-OPENER-*` | Wrong and absent opener cases | Required whenever the paired opener rule is carried forward. |
| `FALLBACK-01` | Any valid HTTP(S) input that matches no positive rule | Carry forward as the deterministic personal fallback. |
| `REJECT-*` | Malformed URL, unsupported scheme, embedded credentials, invalid rule set, or recursion | Carry forward as no-dispatch rejects. |

### Recommended carry-forward set

Recommend approval of this one set after the child IDs and private values are
shown together in a private review:

1. Every confirmed `WORK-EXACT-*` child.
2. Every confirmed `WORK-SUFFIX-*` child whose matcher uses a DNS label
   boundary.
3. A `SHARED-PATH-*` child only when its positive evidence and paired
   `NEG-SHARED-*` child are both approved.
4. No `OPENER-*` child by default. Add one only when the opener is a stronger
   identity signal than the URL and its `NEG-OPENER-*` cases are approved.
5. `FALLBACK-01` and every `REJECT-*` class.

This recommendation deliberately excludes a broad shared-service hostname,
substring host matching, an unbounded path prefix, display-name opener
matching, and any legacy value with unresolved ownership.

### Precedence and collision behaviour

The approved order is:

1. Approved opener overrides.
2. Positive exact-host and label-boundary suffix rules.
3. Positive shared-service rules with path, tenant, account, or equivalent
   evidence.
4. Personal fallback.

The first positive match wins. Configuration validation rejects duplicate IDs,
contradictory destinations, an overlapping rule whose order is ambiguous, an
unpaired shared-service rule, or any positive rule after the fallback. A
validation failure is not a personal-route decision.

### Legacy anomalies

| ID | Finding | Recommended treatment |
| --- | --- | --- |
| `LEGACY-ANOMALY-01` | No current source is both authoritative and host-routing-complete. | Stop at operator approval. |
| `LEGACY-ANOMALY-02` | A broad historical host table survives only as orphaned evidence. | Retain as evidence; do not execute it. |
| `LEGACY-ANOMALY-03` | The newer per-host candidate is only partially migrated. | Reconcile each child ID before approval. |
| `LEGACY-ANOMALY-04` | Legacy browser prose disclaims current authority. | Do not use it as a rule owner. |
| `LEGACY-ANOMALY-05` | Browser lanes own identity and admission, not host-routing policy. | Keep the domains and adapters separate. |

## Module design

Use one deep routing module whose interface is:

```ts
decideRoute({ url, opener? }): RouteDecision
```

The module owns URL parsing, normalization, validation, ordered rule
evaluation, deterministic fallback, and redacted decision metadata. Callers do
not learn the private rule representation.

The interface guarantees:

- Only absolute HTTP and HTTPS URLs are candidates.
- Malformed URLs, unsupported schemes, embedded credentials, recursion, and
  invalid configuration return a reject decision.
- A missing or unknown opener never blocks a valid URL.
- Only a positive approved rule can produce the work destination.
- Every other valid URL produces the personal fallback.
- A reject never silently becomes personal routing.
- A result contains no URL, host, path, query, fragment, opener value, profile
  name, profile directory, account value, or credential.

The caller retains the original input solely for an adapter to forward after a
route decision. The matcher does not return or persist it.

### Non-executable TypeScript candidate

```ts
// Review candidate only. Private match values, executable rules, imports,
// exports, adapters, and side effects are intentionally absent.

type RuleId = string & { readonly __opaqueRuleId: unique symbol };

type DestinationRole = "work-profile" | "personal-profile";

type OpenerContext = Readonly<{
  bundleId?: string | null;
}>;

type RouteInput = Readonly<{
  url: string;
  opener?: OpenerContext | null;
}>;

type RejectReason =
  | "malformed-url"
  | "unsupported-scheme"
  | "embedded-credentials"
  | "invalid-rule-set"
  | "recursion";

type RouteDecision =
  | Readonly<{
      kind: "route";
      destinationRole: DestinationRole;
      matchedRuleId: RuleId;
      evidence: "opener" | "url" | "fallback";
    }>
  | Readonly<{
      kind: "reject";
      reason: RejectReason;
      retry: "change-input" | "repair-config" | "never";
    }>;

declare function decideRoute(input: RouteInput): RouteDecision;
```

The Finicky adapter may map destination roles to approved Chrome display names
and forward the original URL. It must not claim exactly-once dispatch, Chrome
readiness, visible profile identity, correct opener attribution, redirect
behaviour, or successful navigation. Those claims belong to the attended
acceptance seam. Raycast remains an explicit manual surface and does not claim
passive HTTP(S) interception.

### Recommended later file ownership

- `browser-routing/matcher.ts`: the generic deep module, with no employer
  literals.
- `browser-routing/rules.ts`: approved private ordered rules and configuration
  validation.
- `browser-routing/finicky.config.ts`: thin Finicky composition adapter.
- `browser-routing/route-check.ts`: one read-only agent-native command.
- `tests/browser-routing/`: independent private fixtures, matcher tests,
  command tests, adapter-spy integration, and the later acceptance harness.
- `skills/browser-routing/SKILL.md`: a thin workflow only after the separate
  instruction-maintenance approval gate.

A native Swift handler remains a separate architecture decision, triggered
only by repeated Finicky qualification failure.

## Single-script command brief

Command: `route-check`.

Purpose: evaluate one URL and optional opener against the private matcher
without launching a browser, invoking a default handler, changing browser
state, writing a log, or using the network.

Target users: humans, scripts, and agents.

Proposed invocation:

```sh
bun run route-check -- --help
printf '%s\n' '{"url":"https://example.invalid/smoke"}' \
  | bun run route-check -- --request - --json
```

Contract:

- No arguments, `-h`, and `--help` print concise help and examples, then exit
  zero.
- `--request -` reads exactly one JSON request from stdin. Private URLs and
  opener values do not enter process arguments.
- The command never prompts and never accepts an environment override for the
  rule set.
- Human output is concise stdout. `--json` emits exactly one versioned JSON
  object on stdout. Diagnostics and repair hints use stderr.
- Output contains an ephemeral run ID, outcome class, destination role or
  reject reason, opaque matched-rule ID when applicable, evidence class, and
  retry guidance.
- Output never contains the request URL, opener value, profile name or
  directory, account value, private rule literal, or credential.
- The command creates no persistent logs, telemetry, history, receipt, or
  diagnostic file.
- Exit `0` means a valid input produced a work route or personal fallback.
- Exit `2` means invalid command usage and requires corrected arguments.
- Exit `3` means a fail-closed input rejection and must not dispatch.
- Exit `4` means private rules are missing, invalid, or unapproved.
- Exit `5` means an unexpected read-only runtime failure. One bounded
  same-input retry is safe; repeated failure is terminal for the caller.

`malformed-url`, `unsupported-scheme`, `embedded-credentials`, and `recursion`
map to exit `3`. `invalid-rule-set` maps to exit `4`.

The synthetic `example.invalid` invocation is the smoke command. The
implementation owns a runnable `route-check` package script; callers that need
machine-pure stdout and stderr invoke the executable directly or use Bun's
`--silent` option so the package runner does not add its command banner.

## Test Design Brief

### Behaviour

The public acceptance seam selected by the specification is:

```text
external HTTP(S) URL + optional opener
  -> real router
  -> exactly one visibly verified Chrome profile
```

The default-browser router is the production consumer. Matcher, command, and
adapter-spy evidence support this claim but do not replace it.

### Seam and proof layer

- Unit proof covers parsing, normalization, DNS label boundaries, path
  boundaries, opener handling, ordered rules, rejects, configuration
  validation, and personal fallback.
- Public-process proof covers `route-check` help, parsing, stdout and stderr,
  exit meanings, redaction, retry guidance, and absence of persistent output.
- Integration proof composes the approved private rules, real matcher, and a
  dispatch spy. It verifies original-URL preservation and one adapter call.
- The later attended machine run is the primary proof for Finicky interception,
  exactly-once dispatch, and visible Chrome identity.

### Independent result

A private, test-owned literal fixture table owns expected destination roles
and opaque rule IDs. It never calls the matcher or production rule builder to
derive an expected value.

Fixtures cover every approved positive rule and include deceptive neighbour
hosts, same-host non-matching paths, wrong and absent openers, unsupported
schemes, malformed and credential-bearing URLs, recursion, and duplicate
dispatch. Every shared-service rule has an independently authored paired
negative fixture.

Qualification receipts may contain only opaque rule or fixture IDs,
destination roles, counts, and outcome classes.

### How it goes RED

The same harness must fail when a disposable perturbation removes a DNS label
boundary, removes a path boundary, reverses rule precedence, turns a reject
into personal fallback, or makes the dispatch spy call twice. Restore the
perturbation and confirm GREEN in the same harness. Retries diagnose
nondeterminism and never manufacture confidence.

### Relevant profiles and gotchas

- Process and CLI: exercise the public executable; assert JSON purity,
  diagnostics, and exit status separately.
- Browser and UI: observe the visible profile identity. An adapter response or
  screenshot alone is not proof.
- State, concurrency, and recovery: use deterministic barriers plus bounded
  real bursts to detect duplicate or lost dispatch.
- Installation and host: keep packaged, installed, activated, trusted, and
  visibly qualified states distinct.
- Runtime and platform: record Bun, macOS, Finicky, and Chrome versions; prove
  selectors run a non-zero test count; run browser work serially per profile.

### Automated implementation proof

The private package now owns the matcher, approved rules, validation, Finicky
adapter, read-only command, independent fixtures, and tests. On 2026-09-11:

- `bun run typecheck` passed.
- `bun run lint` passed across 14 files.
- Agent Runner's focused matcher selector passed 24 tests in one file.
- Agent Runner's complete browser-routing selector passed 46 tests in five
  files.
- Disposable DNS-boundary, path-boundary, reject-to-fallback,
  reversed-precedence, and duplicate-dispatch mutations each made the complete
  suite fail. Restoring each mutation returned the complete suite to green.

The focused selector is:

```sh
/Users/nathanvale/.agents/skills/test-runner/src/test-runner.sh run -- \
  tests/browser-routing/matcher.test.ts
```

### Qualification status

The installed candidate has passed attended work and personal routing, default
activation, Finicky and Chrome app replacement, bounded concurrent dispatch,
count-stable rejection, supported rollback, and reactivation. Canonical readable
evidence is owned by the configured vault packet at
`projects/context-aware-browser-routing/proofs/qualification.md` in vault commit
`2a73735`. Login, reboot, and live no-navigation rejection evidence remain
pending.

### Still unproved

Qualification still needs to prove login and reboot survival and add a
navigation-level observable for live rejection. Finicky and Chrome app-bundle
replacement, count-stable failure handling, default rollback, and reactivation
have passed; no newer Finicky or Chrome cask was available for a
version-to-version upgrade.

## Remaining qualification gates

Nathan approved one private inventory that names:

1. Every concrete `WORK-EXACT-*` and `WORK-SUFFIX-*` child and its current
   owner.
2. Every concrete `SHARED-PATH-*` child with its positive evidence and paired
   `NEG-SHARED-*` fixture.
3. Every approved `OPENER-*` child with wrong-opener and absent-opener fixtures.
4. The precedence and collision behaviour above.
5. The mapping from destination roles to the two actual Chrome display names.
6. The carry-forward or retirement decision for each legacy anomaly.
7. Finicky as the first qualification candidate.

Recommended decision: approve the confirmed exact-host and label-boundary
suffix children, approve shared-service children only as positive and negative
pairs, approve no opener override by default, retain personal fallback and all
reject classes, and retire every unreconciled legacy value from executable
consideration.

Nathan subsequently approved implementation, installation, attended
qualification, the default-browser switch, durability checks, rollback, and a
draft pull request. Disputed values and browser-lane policy remain excluded.
Merging a pull request remains unauthorized.
