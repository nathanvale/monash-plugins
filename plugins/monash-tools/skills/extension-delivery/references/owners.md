# Workflow owners

Resolve these names through the current skill catalog, plugin metadata or
owning repository. Read the selected skill before using its tools. This map
routes work; each owner retains its procedure and executable contracts.

| Branch | Existing owner | Use |
| --- | --- | --- |
| Vault packet and roadmap | `my-second-brain-playground:playground-slice` | Existing family templates, project scope and recovery |
| Vault writes | `my-second-brain-playground:vault-steward` | Exact-path candidate, checks, preview and apply |
| Figma read or design context | `connectors:figma` or the owning `figma` skill | Discover current connector tools; inspect exact frames and native assets |
| Figma Plugin API | `figma-use` | Read before `use_figma`; tool-specific contract |
| Optional Zoom or meeting transcript | `personal:summarize`, `summarize`, or `connectors:notion` | Use the supplied recording/transcript owner and its actual access route |
| Page visual comparison | [extension-design-parity](../../extension-design-parity/SKILL.md) | Canonical reference, measured delta, current proof |
| Shared MRDS component | [mrds-component-parity](../../mrds-component-parity/SKILL.md), [mrds-feedback](../../mrds-feedback/SKILL.md) and the existing design-system feedback project | Public package compatibility, component proof and shared repair |
| Storybook authoring | [extension-storybook](../../extension-storybook/SKILL.md) | Current taxonomy, optional matrix and copyable examples |
| Storybook runtime | [storybook](../../storybook/SKILL.md) | Doctor diagnostics, owned parallel sessions, actual URL and affected checks |
| Form behaviour | [extension-forms](../../extension-forms/SKILL.md) | Accepted validation, caller actions and public presentation composition |
| Live data integration | [extension-data](../../extension-data/SKILL.md) | Admitted request contracts, query state and live integration proof |
| Scope breakdown | Matt Pocock `to-tickets` | Present outcome slices and blocking edges for scope approval; use the configured tracker and existing task owners |
| Herdr coordination | `herdr` and the caller's Herdr routing owner; on herdr-projects 1.x the machine's board is the scheduler | Revalidate existing actor identity, send only within authority, verify acknowledgement; on 1.x, check [board repo entries](#board-repo-entries) before dispatch |
| Monash provider/model launch | `monash:monash-foundry` | Launcher capability only; retains its separately versioned source owner |
| Browser proof | [Browser proof routing](browser.md) | Repository-pinned headless Playwright for local unauthenticated candidates; existing signed-in Monash Chrome through Codex for persistence and hosted proof |
| Coding environment retrospective | Matt Pocock `retro` | Global `npx skills` installation; preserve upstream ownership |
| Skill prose and review | `writing-for-agents` | Lean steps, checkable completion and conditional references |

If a dependency is missing, name the missing branch and resolve its supported
installation through its owner. Continue independent work. A helper's name or
an old recipe is not proof that its runtime is available.

## Board repo entries

On herdr-projects 1.x the board commits, pushes, opens a draft pull request and
merges by each repo's settings, so publication is decided per repo before any
dispatch there:

- The repo's publication owner decides `merge.pr`, `merge.by`,
  `merge.method` and `workspace.from` for the repo, and `research.only` for
  the repo only when every task there is packet, vault or report-only work.
- Record those repo-wide decisions as the repo's board entry on the machine
  that holds the repo: `herdr-projects set <setting> <value> --repo <name>`.
- Otherwise `research.only` is a task decision: before `add`, the
  publication owner decides it for each packet, vault or report-only task,
  and dispatch passes `--research` (or `--no-research`) for that task.
- `herdr-projects show --repo <name>` proves the record: each decided value
  comes from that repo's entry (a repo-wide `research.only` may instead come
  from the repo's committed `.herdr-projects.json`), not the built-in default.
- Without that record, delegate nothing there: the built-in `merge.pr true`
  pushes to `origin`.
- Dispatch never passes `--merge.*`, `--workspace.from`, `--research.only`
  or `--research`/`--no-research` on `add` or `delegate` unless the publication
  owner decided that value for that task. A task setting outranks the repo
  entry in the board's
  [lookup order](https://github.com/eliasstravik/herdr-projects/blob/5cf84391d856a943043fa3feacc7a75763ebc22a/docs/settings.md#L27-L28)
  (herdr-projects 1.2.1).

## Executable source

- In Experience SDK, read root and nearest `AGENTS.md`/`CONTEXT.md` before
  implementation. Read current scripts and CLI help for build and test commands.
- Invoke Portal UI runtime tools through
  `pnpm -C packages/portal-ui exec <tool> <command> --json`, with the observed
  Storybook URL when needed. The SDK owns these tools, not this plugin.
- Reuse the SDK's handback packager and deterministic archive generator.
  Resolve the applicable profile from current code. Extend that owner when a
  new extension needs a profile; preserve existing public entry points.
- Resolve the canonical vault from the caller's vault pointer. Store readable
  plans and evidence links there; keep raw logs and receipts with the private
  runtime evidence owner. Plugin skills carry procedure, not live project state.
- Find the existing DSFU packet at the configured vault's
  `projects/design-system-feedback-uplift/README.md`; follow its current
  coordination and source routes before contacting a shared repair owner.
- Edit these workflow skills in the Monash Plugins source repository. Installed
  cache directories are runtime copies. Matt's retro and generic personal skills
  remain dependencies. Extension parity, Storybook, forms and data procedures
  have their rebuilt source owner in this plugin; SDK executable tools remain
  in the SDK.

## Legacy references

The old `extension-qa-session` and Okta recipes are migration evidence. Their
cookie injection, profile copies, fixed ports or obsolete browser transports
do not establish today's supported route. Inspect current capability and use
the existing signed-in browser owner. Repository Playwright test suites and
[local headless proof](local-proof.md) supply isolated local automated proof.
Interactive and signed-in browser work follows [browser proof routing](browser.md);
local automated checks do not establish native Monash host proof.
