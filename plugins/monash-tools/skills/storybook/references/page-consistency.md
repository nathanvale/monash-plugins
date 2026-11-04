# Storybook page consistency

Apply this contract when authoring Docs, reviewing page consistency or
qualifying a Storybook publication. Cover library and extension pages.

## Inventory and ownership

1. Enumerate the actual candidate's built story index or runtime manifest.
   Account for every Overview route, including nested component guides, and
   every affected story family. Record the candidate and each route's source
   owner. An extension-only sample does not close a shared Storybook review.
2. Resolve each page's existing Jira delivery owner and applicable checkpoint
   from fresh issue records. Verify the issue type, parent hierarchy and
   decision location. Use the original delivery issue after consolidation;
   preserve retired issue history without retaining it as the current owner.
   An issue's assignee or reporter alone does not prove the person's BA, UX or
   product-owner role.
3. Keep the Jira mapping in the existing repository metadata or generator
   owner. Reuse it for Overview, family limits and handback links. If the
   current mapping is absent, return the exact page and governing owner for
   resolution before claiming consistency. Do not create a replacement epic
   or infer current acceptance from an older closed issue.

## Page content

- Give every Overview exactly one visible **Open questions in Jira** heading.
  Link its current delivery issue and applicable checkpoint with their Jira
  keys as labels. State where reviewers record decisions, using the actual
  hierarchy. Use Sub-tasks only when the verified issues are Sub-tasks.
- Keep question bodies, decision owners, closure criteria and current totals
  in Jira. Overview, navigation, family Docs and review strips link to those
  records. Link an example-specific decision beside its provisional limit.
- Keep the Jira section when no questions remain. Describe that state only
  after checking the current records; a missing section or an old Done status
  does not prove that current candidate decisions are resolved.
- Keep headings named and non-empty. Remove orphan Markdown markers and
  duplicate section headings. Use one page title and a coherent heading order.
- Keep source pins, released dependency versions and qualification statements
  consistent with the candidate throughout its Docs and copy guide. Separate
  historical baseline acceptance from the current frontend's open proof.
- Preserve the library's existing taxonomy. For extension sections, apply
  the labels and order owned by
  [extension-storybook](../../extension-storybook/SKILL.md#author-the-review-surface).
- Link real indexed Docs and stories. Keep family Docs first in each relevant
  group and preserve established permalinks when renaming source files.

## Verification and completion

1. Use the repository's existing build, metadata and Docs checks. Add any
   repeatable consistency checks to their existing owner rather than creating
   a second tracker or command route. Instructions alone are not an automated
   regression gate.
2. Open each affected Docs route through
   [browser proof routing](../../extension-delivery/references/browser.md); a
   local unauthenticated candidate opens headlessly from this worktree with
   explicit URLs built from the actual index. Wait for that page's exact
   heading before inspecting its content so a previous page cannot supply the
   proof.
3. Verify the visible title, non-empty headings, link labels and destinations,
   family navigation and rendered sidebar order. On each Overview, verify
   exactly one Open questions in Jira section.
   Record missing sections, stale retired links, module errors and overlays
   against the exact candidate. A successful build or static index does not
   prove rendered consistency.
4. For a shared consistency audit, reconcile every inventoried Overview and
   affected family with its result and Jira evidence. Keep unresolved mappings
   and missing proof open with a named next owner. Return the exact checked
   scope; do not expand a sampled result into an all-pages verdict.
5. After deployment, verify the affected hosted routes against the published
   candidate. Report source qualification, publication and hosted readback
   separately. Page consistency does not close design, manual accessibility,
   backend, business or recipient acceptance.
