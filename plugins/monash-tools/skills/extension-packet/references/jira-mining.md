# Mine and reconcile Jira requirements

Use for a new extension intake or changed Jira evidence. The extension-delivery
or extension-packet driver owns the reconciliation. The installed
`connectors:atlassian` skill owns tenant selection, supported operations and
retrieval; use its current schema and command contract.

## Establish the source set

1. Find every relevant baseline, later-version/change-request and theming root.
   Verify each root against the extension identity and canonical Figma file.
   Keep their scopes separate; a version suffix or newer timestamp does not
   establish precedence, approval or delivery.
2. Enumerate each root's children. Retain query, observation time, returned keys,
   counts and continuation evidence. Follow supported pagination or bounded
   query partitions until the set is exhausted. If the connector cannot expose
   the remainder, name the unread set and retrieval owner; a search limit is not
   the child count.
3. Fetch each issue after discovery. Read description, the explicit acceptance
   criteria field, status, update time, comments, links and relevant attachments
   or test references. Resolve the AC field from verified tenant metadata or a
   retained field map and confirm its content in the live reply. Distinguish
   empty fields from omitted, inaccessible and truncated fields.
4. Follow linked requirements, dependencies, defects and test evidence that can
   alter an AC's meaning or proof. Record each included link and why; list
   out-of-boundary links and unavailable attachments. Verify comment and link
   coverage, or retain an explicit completeness limit. Status is source history,
   not evidence that a requirement is approved or works.
5. Read the linked functional specification at its observed version and the
   complete relevant meeting transcript. Separate spoken decisions, questions
   and attribution uncertainty from generated summaries. Reuse unchanged
   retained evidence only after checking identity and revision equivalence.

## Reconcile each criterion

Assign stable local criterion IDs while preserving source ticket, original
numbering and nested clauses. Include criteria in descriptions or comments as
well as the AC field. Keep source wording in private evidence; the packet owns
readable conclusions and links.

For each criterion, record:

- Source ticket, field/section, original AC number and observed revision/time.
- Baseline, later CR and theming applicability, including approval evidence.
- Functional-spec section and attributed meeting decision or an explicit gap.
- Exact Figma file, node, role, state and responsive variant, plus the retained
  metadata, design context and native image that establish that identity.
- Supported, contradicted, partial or unknown disposition, with the reason,
  affected behaviour, decision owner and next resolving action.
- Admitted Storybook story/journey and proof mapping, or its named gap.

Treat a discovered node or a Figma link as identity evidence only. Bind behaviour
and copy to the actual design context and image. Read bounded sections after
truncation. A missing design read leaves that comparison unknown; continue the
independently supported Jira and meeting work.

Resolve conflicting sources through the named requirement/design owner. A spoken
UI-uplift statement does not approve an unresolved functional CR. Preserve
withdrawn, superseded and deferred requirements with their evidence instead of
silently deleting them or promoting them into current scope.

## Check and hand back

Reconcile discovered keys against successful full reads and per-criterion rows.
Report root/child/read counts, AC coverage, comment/link/attachment limits,
failed or truncated reads, source revisions and retained evidence digests.
Check that every admitted row has its required source and design proof; mark
missing proof explicitly. Recheck changed inputs before reusing a verdict.

Store raw replies in the caller's private evidence owner and synthesis in the
existing vault packet through Vault Steward. Return the reconciliation, open
decisions and supported next unit to extension-delivery. Source-complete mining
is separate from design admission, implementation, testing and acceptance.
