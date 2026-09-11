# Context-aware browser routing rule approval

Status: approved for full delivery, merge excluded

Approved by Nathan on 2026-09-11 in the originating Codex conversation.

This is the redacted decision surface for the concrete child IDs discovered
in the current source audit. It does not contain a host, URL, path, tenant,
account, opener, profile name, or profile directory. The source ordinal and
fingerprint columns let a private implementation unit recover the exact value
without making this document a second rule owner.

The original approval selected which source values could be carried into a
future private rule set. Nathan expanded that authority on 2026-09-11 to cover
negative-fixture definition, implementation, automated proof, a draft pull
request, Finicky installation and non-default trial, attended qualification,
the default-handler switch, durability checks, and rollback proof. Browser
lane policy remains out of scope, and no pull request may be merged.

## Audited source snapshots

| Source | State | Snapshot |
| --- | --- | --- |
| `FLAT` | Last complete flat inventory, orphaned backup, 29 rows | SHA-256 `8d7c549b65af98ef24f4102f5ff4fa338b82fbc8c24bf98aba5fea3ae41c5175` |
| `PRIVATE` | Deleted employer-private configuration, seven rows, historical evidence only | SHA-256 `901437f434d1537426176317f73073110510bae4fbd37648eb12a235efd15115` |
| `CAPS` | Current partial per-host candidate schema, three candidate files | Manifest SHA-256 `1eede7f70fd511cee86a08d91b140b20f3e3e380bcf0d6957205b08ca11aad3e` |
| `PROSE` | Disclaimed private runbooks and prior redacted reconciliation | Reconciliation SHA-256 `13620ef6413f084ea8f22c5b31a5f037bdae3c8f0659d27f6757cc9f116e4d74` |

No inspected file is both current and complete. These hashes freeze the
evidence used for this proposal; they do not make a legacy source
authoritative.

## Approved carry-forward list

The approval applies to exactly this set:

| Child ID | Opaque source evidence | Recommended decision | Constraint |
| --- | --- | --- | --- |
| `WORK-SUFFIX-01` | `PROSE RULE-A1`; corroborated by the primary work group in `FLAT` | Carry forward | DNS label-boundary matching only. It absorbs same-destination exact hosts under that suffix. |
| `SHARED-PATH-01` | `FLAT:07` key `6c1262c21136`; exact duplicate `PRIVATE:01` key `65819e198c32` | Carry forward candidate | Tenant evidence is part of the match. `NEG-SHARED-01` must be concretely authored and approved before this rule is executable. |
| `SHARED-PATH-02` | `FLAT:10` key `9cc4cd9d7483`; same host as broader `PRIVATE:02` key `d21bb537725d` | Carry forward the narrower value | Preserve the path boundary. Retire the broader historical form. `NEG-SHARED-02` is required. |
| `SHARED-PATH-03` | `FLAT:11` key `2cc6284a63bc` | Carry forward candidate | Tenant or account evidence must remain explicit. `NEG-SHARED-03` is required. |
| `SHARED-PATH-04` | `FLAT:12` key `e980458eb9d3`; corroborated by `CAPS` | Carry forward candidate | Preserve the path boundary. `NEG-SHARED-04` is required. |
| `SHARED-PATH-05` | `FLAT:13` key `3571135f66be`; exact duplicate `PRIVATE:05` key `9c1c934e3308`; corroborated by `CAPS` | Carry forward candidate | Preserve the distinct sibling path. `NEG-SHARED-05` is required. |
| `SHARED-PATH-06` | `FLAT:15` key `f00f58be0942` | Carry forward candidate | Preserve the path, tenant, or account boundary. `NEG-SHARED-06` is required. |
| `SHARED-PATH-07` | `FLAT:17` key `41c3c5be43f2` | Carry forward candidate | Preserve the path boundary. `NEG-SHARED-07` is required. |
| `FALLBACK-01` | Proposal rule plus `FLAT:01` through `FLAT:06` and `FLAT:27` through `FLAT:29` as non-work evidence | Carry forward | Every valid HTTP(S) input without an approved positive match routes to the personal destination. |
| `REJECT-MALFORMED-01` | Approved plan class | Carry forward | Reject without dispatch. |
| `REJECT-SCHEME-01` | Approved plan class | Carry forward | Reject without dispatch. |
| `REJECT-CREDENTIALS-01` | Approved plan class | Carry forward | Reject without dispatch. |
| `REJECT-CONFIG-01` | Approved plan class | Carry forward | Reject without dispatch and use the configuration-repair exit. |
| `REJECT-RECURSION-01` | Approved plan class | Carry forward | Reject without dispatch. |

`FLAT:08`, `FLAT:09`, and `FLAT:16`, plus the institutional exact host found
only in `PRIVATE:03`, are not separate executable children in this proposal.
They are same-destination evidence absorbed by `WORK-SUFFIX-01`. If
`WORK-SUFFIX-01` is rejected, those values must return as individually
reviewed `WORK-EXACT-*` children before implementation.

No `OPENER-*` child is recommended. No inspected current source provides an
approved bundle identifier or evidence that an opener is a stronger identity
signal than the URL.

## Approved negative neighbours

Nathan's expanded delivery approval covers these concrete test-owned fixtures.
The source table SHA-256 is
`0884bc1b5fb855d332df4c04f3d0e3ea8324807474d5c01578b276517162fdc4`.

| Fixture ID | Positive child | Fixture fingerprint | Boundary proved |
| --- | --- | --- | --- |
| `NEG-SHARED-01` | `SHARED-PATH-01` | `c80ea9a163af` | Deceptive sibling host falls through to personal. |
| `NEG-SHARED-02` | `SHARED-PATH-02` | `264cf7f06439` | Same-host adjacent path falls through to personal. |
| `NEG-SHARED-03` | `SHARED-PATH-03` | `ee964ce5c655` | Deceptive sibling host falls through to personal. |
| `NEG-SHARED-04` | `SHARED-PATH-04` | `9a280df7c126` | Same-host adjacent path falls through to personal. |
| `NEG-SHARED-05` | `SHARED-PATH-05` | `52761d005ecd` | Same-host sibling-path boundary falls through to personal. |
| `NEG-SHARED-06` | `SHARED-PATH-06` | `a0971c9176c9` | Same-host adjacent path falls through to personal. |
| `NEG-SHARED-07` | `SHARED-PATH-07` | `60cfc59377fa` | Same-host adjacent path falls through to personal. |

These fixtures are independent expected-result evidence. They do not appear in
the executable rule set. The focused matcher command discovered and passed all
24 tests that cover the approved positives, these neighbours, generic DNS and
path boundaries, rejects, recursion, and opener fallback.

## Retire from executable consideration

| Child ID | Opaque source evidence | Reason |
| --- | --- | --- |
| `LEGACY-ANOMALY-06` | Broad `PRIVATE:02`, replaced by narrower `FLAT:10` | Broad shared-host matching is unsafe. |
| `LEGACY-ANOMALY-07` | Broad `PRIVATE:04`, replaced by narrower `FLAT:12` and `FLAT:13` | The two path-specific children preserve the observed separation. |
| `LEGACY-ANOMALY-08` | `FLAT:14` key `0d6743988a06`; exact duplicate `PRIVATE:06` key `2516f56bd4de` | Shared consumer root has no tenant, path, account, or opener evidence. |
| `LEGACY-ANOMALY-09` | `PRIVATE:07` key `a1f88ed96997` | Shared marketing or administration root has no positive identity evidence and disappeared from the complete flat inventory. |
| `LEGACY-ANOMALY-10` | `PROSE RULE-A26` and `RULE-A27` | Redirect-time SSO catch-alls cannot safely decide a pre-dispatch browser route. |
| `OPENER-01` | `PROSE RULE-A23` | The custom-protocol route was non-functional; use ordinary web routing instead. |

The wrong-tenant safe-failure evidence in `PROSE RULE-A28` remains a later
attended qualification scenario. It is not a router rule.

## Hold outside the initial rule set

| Hold ID | Opaque source evidence | Material unresolved choice |
| --- | --- | --- |
| `HOLD-QA-01` through `HOLD-QA-03` | `FLAT:18` through `FLAT:20`, keys `0560f9c04833`, `2d27a153cbd5`, `c4ccd44839da` | These values previously used a separate QA identity. Mapping them into the single current work destination could select the wrong account. |
| `HOLD-VENDOR-01` through `HOLD-VENDOR-06` | `FLAT:21` through `FLAT:26`, keys `2c815995b2d3`, `f1946ac5bc0a`, `6c104efc56bc`, `f0623865130b`, `3dbb86d61e95`, `45def5ff5f60` | These values previously used a vendor-specific identity. Mapping them into the primary work destination is not a source-preserving carry-forward. |
| `HOLD-ALT-SUFFIX-01` | `PROSE RULE-A5` | The different suffix could be intentional or stale. The primary owned-suffix rule does not justify it. |
| `HOLD-NONHOST-01` | `PROSE RULE-A7` | The legacy token does not have confirmed host semantics. |
| `HOLD-WORK-EXCEPTION-01` | `PROSE RULE-B13` | A normally personal host was reclassified for one handover. Its continuing owner and destination are unconfirmed. |
| `HOLD-ISOLATED-SURFACE-01` and `HOLD-ISOLATED-SURFACE-02` | `PROSE RULE-B6` | These were automation-surface partitions, not evidence for the new two-destination default-browser router. |

The additional legacy identities represented by `FLAT:01` through `FLAT:06`
are not positive work-route candidates. Under the proposed two-destination
router they remain covered by `FALLBACK-01`; this does not migrate or delete
their old automation profiles.

## Approval effect

An approval accepts the recommended carry-forward, retirement, and hold
sets above, plus the already proposed precedence:

1. Approved opener overrides, currently none.
2. Approved exact-host and label-boundary suffix rules.
3. Approved shared-service rules with explicit tenant, account, path, or
   equivalent evidence.
4. Deterministic personal fallback.

First positive match wins. Invalid or ambiguous configuration rejects without
dispatch. The seven concrete `NEG-SHARED-*` neighbours above are now authored,
approved, and proven at the matcher seam. Their paired `SHARED-PATH-*` rows are
therefore admitted to the executable private rule set.

## Approval record

Nathan approved this conservative child-ID inventory as the only allowed
input to the later negative-fixture and implementation units. Every held
value remains excluded unless separately approved.

Nathan then approved the complete delivery sequence from negative fixtures
through implementation, automated proof, draft pull request, non-default
trial, attended qualification, default-handler switch, durability checks,
and rollback proof. Merging a pull request remains explicitly unauthorized.
