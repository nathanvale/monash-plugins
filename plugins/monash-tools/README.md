# Monash Tools

Private Monash workflows packaged for Claude and Codex. Author source here;
installed plugin caches are runtime copies.

Claude installation: `/plugin install monash-tools --marketplace nathanvale/monash-plugins`.

## Extension handovers

Start with [extension-delivery](skills/extension-delivery/SKILL.md). It routes
new or changed Jira, Figma and meeting evidence into the existing vault packet, frontend,
Storybook, verification and delivery owners. Invoke a phase directly when its
input already exists.

| Skill | Purpose |
| --- | --- |
| [extension-packet](skills/extension-packet/SKILL.md) | Sources, coverage and roadmap slices |
| [extension-frontend](skills/extension-frontend/SKILL.md) | Accepted presentation slices and removable fixtures |
| [extension-storybook](skills/extension-storybook/SKILL.md) | Working examples and copyable developer guidance |
| [storybook](skills/storybook/SKILL.md) | Doctor diagnostics, repairs and owned parallel sessions |
| [extension-verify-deliver](skills/extension-verify-deliver/SKILL.md) | Scoped proof, exact archives and verified publication |
| [extension-design-parity](skills/extension-design-parity/SKILL.md) | Admitted Figma versus rendered screen comparison |
| [extension-forms](skills/extension-forms/SKILL.md) | Accepted validation and form action bindings |
| [extension-data](skills/extension-data/SKILL.md) | Validated live data and query integration |
| [mrds-component-parity](skills/mrds-component-parity/SKILL.md) | Shared component compatibility and appearance proof |
| [mrds-feedback](skills/mrds-feedback/SKILL.md) | Shared package findings to the existing repair owner |
| [extension-retro](skills/extension-retro/SKILL.md) | User-requested session mining through Matt Pocock's retro |

The [owner map](skills/extension-delivery/references/owners.md) names installed
dependencies and source boundaries. `extension-*` names extension outcomes;
`mrds-*` names shared package outcomes. `storybook` owns Storybook runtime
diagnostics and its handback; authoring and matrices compose within
`extension-storybook`. Form and data skills run only for admitted
integration work. Figma, Vault Steward, Herdr, Matt's retro and SDK executable
tools retain their own contracts.

[Native browser work](skills/extension-delivery/references/browser.md) keeps
Playwright observations with the equipped Codex owner. Reuse signed-in Monash
Chrome for persistent work; select the appropriate native surface for local
proof. Installation and fresh-session discovery are separate from these source
changes.

```mermaid
flowchart LR
  A[extension-delivery] --> B[extension-packet]
  B -->|Preparation ready| C[extension-frontend]
  C --> D[extension-storybook]
  C -->|Form behaviour| E[extension-forms]
  C -->|Live contracts| F[extension-data]
  C --> G[extension-design-parity]
  D --> K[storybook]
  K -->|Verified runtime handback| D
  D --> G
  G --> H[extension-verify-deliver]
  C -->|Candidate and open rows| H
  D --> H
  E --> H
  F --> H
  K -->|Runtime handback| H
  C -->|Component comparison| I[mrds-component-parity]
  C -->|Shared component gap| J[mrds-feedback]
  I --> J
  J -->|Exact released repair| C
```

Invoke `extension-retro` for requested session mining or an authorised completion
loop. Improve through real work; no separate replay campaign is required. Delivery and
acceptance retain their candidate-specific approval and evidence boundaries.

## Rebuilt integration skills

| Earlier procedure | Monash procedure owner |
| --- | --- |
| `design-parity-session` | `extension-design-parity` |
| `storybook-use` | `storybook` |
| `storybook-matrix` | `extension-storybook` |
| `path-component-parity` | `mrds-component-parity` |
| `experience-sdk-forms` | `extension-forms` |
| `ethos-data-fetch` | `extension-data` |

These are rewritten workflows, not forwarding skills. Older installed copies
are not retired or activated by a source rewrite. Keep that cutover separate
from source qualification and preserve unrelated plugin state. Legacy QA and
MATest transport recipes supply migration history only; current browser steps
use the native browser contract.

## Existing workflows

[Bitbucket](skills/bitbucket/SKILL.md), Finicky routing, Confluence, Slack and labelled legacy Okta
references remain in `skills/`. The sibling `monash-qa-harness` plugin owns
its Banner population and extension QA workflows. `monash-foundry` is a
separately versioned plugin.

Bitbucket source and tests live here. Rebuild its committed runtime with
`bun run --cwd plugins/monash-tools build:bitbucket`. The loaded skill runs
its bundle without checkout dependencies. The personal plugin retires its
Bitbucket tree when this Monash replacement is merged and activated.

## Project-only skills

These load only where monash-tools is enabled (experience-sdk), not in every
session. Each third-party skill is copied unchanged, with its source and licence
in `PROVENANCE.md`.

| Skill | Source |
| --- | --- |
| [turborepo](skills/turborepo/SKILL.md) | vercel/turborepo (MIT) |
| [figma-use](skills/figma-use/SKILL.md) | figma/mcp-server-guide (no licence published) |
| [check-design-parity-figma](skills/check-design-parity-figma/SKILL.md) | southleft/skills-for-figma (MIT) |
| [storybook-matrix](skills/storybook-matrix/SKILL.md) | Nathan's dotfiles personal plugin |
| [path-component-parity](skills/path-component-parity/SKILL.md) | experience-sdk's own copy (scripts run inside experience-sdk) |
| [matest-session](skills/matest-session/SKILL.md) | Nathan's dotfiles history |

## Candidate checks

Run `claude plugin validate plugins/monash-tools --strict --json` from the
marketplace root. Keep the Claude and Codex manifest identities and versions
aligned. Review the actual diff and dependency pointers. Source validation
does not prove installation, fresh-chat discovery or an extension delivery.

Publish or refresh only through the caller's authorised native plugin route.
Preserve unrelated plugin state and prove fresh-session discovery separately.
