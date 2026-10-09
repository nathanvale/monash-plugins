# Monash Tools

Private Monash workflows packaged for Claude and Codex. Author source here;
installed plugin caches are runtime copies.

Claude installation: `/plugin install monash-tools --marketplace nathanvale/monash-plugins`.

## Extension handovers

Start with [extension-delivery](skills/extension-delivery/SKILL.md). It routes
Figma and optional meeting evidence into the existing vault packet, frontend,
Storybook, verification and delivery owners. Invoke a phase directly when its
input already exists.

| Skill | Purpose |
| --- | --- |
| [extension-packet](skills/extension-packet/SKILL.md) | Sources, coverage and roadmap slices |
| [extension-frontend](skills/extension-frontend/SKILL.md) | Accepted presentation slices and removable fixtures |
| [extension-storybook](skills/extension-storybook/SKILL.md) | Working examples and copyable developer guidance |
| [extension-verify-deliver](skills/extension-verify-deliver/SKILL.md) | Scoped proof, exact archives and verified publication |
| [mrds-feedback](skills/mrds-feedback/SKILL.md) | Shared package findings to the existing repair owner |
| [extension-retro](skills/extension-retro/SKILL.md) | User-requested session mining through Matt Pocock's retro |

The [owner map](skills/extension-delivery/references/owners.md) names installed
dependencies and source boundaries. Figma, Storybook, parity, Vault Steward,
Herdr and Matt's retro retain their own owners. These workflow skills do not
package those tools or replace their contracts.

## Existing workflows

[Bitbucket](skills/bitbucket/SKILL.md), Finicky routing, Confluence, Slack and labelled legacy Okta
references remain in `skills/`. The sibling `monash-qa-harness` plugin owns
its Banner population and extension QA workflows. `monash-foundry` is a
separately versioned plugin.

Bitbucket source and tests live here. Rebuild its committed runtime with
`bun run --cwd plugins/monash-tools build:bitbucket`. The loaded skill runs
its bundle without checkout dependencies. The personal plugin retires its
Bitbucket tree when this Monash replacement is merged and activated.

## Candidate checks

Run `claude plugin validate plugins/monash-tools --strict --json` from the
marketplace root. Keep the Claude and Codex manifest identities and versions
aligned. Review the actual diff and dependency pointers. Source validation
does not prove installation, fresh-chat discovery or an extension delivery.

Publish or refresh only through the caller's authorised native plugin route.
Preserve unrelated plugin state and prove fresh-session discovery separately.
