# monash-qa-harness

Claude Code plugin for Monash Experience extension QA — seeds Banner population selections, drives the SL02 fee-statement round-trip, verifies student-side card visibility, and captures evidence.

## Prerequisites

- `op` CLI signed in: `op signin`
- `op` vault "API Credentials" accessible with all 19 IDMQAT persona items populated
- Chrome MCP tools available in your Claude Code session (`mcp__chrome-devtools__*`)
- matest environment accessible (coordinate with team before running — see Safety notes)

## Quick Start

```
/monash-qa-harness:setup
```

Resolves all 19 LOGIN personas against 1Password. Must pass before any other sub-skill.

## Sub-skill Index

| Sub-skill | Description |
|-----------|-------------|
| `/monash-qa-harness:setup` | Verify all 19 personas resolve via `op`. Pre-flight check. |
| `/monash-qa-harness:seed-population` | Create a Banner population selection (GLRSLCT) and add members (GLAEXTR). |
| `/monash-qa-harness:round-trip` | Full SL02 staff-submit → poll → student-verify chain. |
| `/monash-qa-harness:verify` | Student-side only — verify statement visible on student card. |
| `/monash-qa-harness:cleanup` | Mark population selections for deletion via GLRSLCT. |

`shared-knowledge` is a background reference skill (not user-invocable) that auto-loads L1–L14 spike findings, Banner glossary, persona table, and iframe-driving recipes.

## Safety Notes

- **All operational sub-skills are gated with `disable-model-invocation: true`** — Claude will not invoke them automatically. You must call them explicitly.
- Sub-skills write live to **matest**. Do NOT run during sprint windows where Lakshmi or Aishwarya have active QA work. Coordinate via Slack first.
- Evidence artifacts land in `evidence/<TICKET>/` (gitignored). Clean up with `rm -rf evidence/SMSTSF-*` after the Jira ticket closes.

## References

- Runbook: `~/code/experience-sdk/docs/runbooks/sl02-test-data-seeding.md`
- Spike log: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`
- L1–L14 findings: `skills/shared-knowledge/references/known-issues.md`
- Banner iframe patterns: `skills/shared-knowledge/references/banner-iframe-driving.md`
