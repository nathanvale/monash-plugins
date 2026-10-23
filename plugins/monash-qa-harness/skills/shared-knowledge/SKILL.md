---
name: shared-knowledge
description: "Background reference for Banner iframe driving, SL02 spike findings, persona mappings and terminology. Read the branch relevant to a harness workflow."
allowed-tools: Read
disable-model-invocation: true
user-invocable: false
---

# Harness operational reference

Read the relevant reference from a harness workflow. This background skill is
not directly invocable; preserve its existing invocation policy.

| Situation | Read |
| --- | --- |
| Driving GLRSLCT or GLAEXTR iframe fields, snapshots or shortcuts | [Banner iframe driving](references/banner-iframe-driving.md) |
| SL02 submission, async polling, Okta identity switch, onboarding or card discovery | [Known issues](references/known-issues.md), findings L1 through L14 |
| Resolving a persona, Banner ID, region or credential item | [Persona registry](references/personas.md); executable mapping is `scripts/personas.ts` |
| Interpreting a Banner field, form, term, tenant or job state | [Glossary](references/glossary.md) |

## Source of Truth Links

- Canonical runbook: `~/code/experience-sdk/docs/runbooks/sl02-test-data-seeding.md`.
- Spike narrative and screenshots: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`.
- QA persona owner: `~/code/monash-smst/memory/context/qa-test-accounts.md`.
- Banner iframe solutions: `~/code/experience-sdk/docs/solutions/design-patterns/chrome-mcp-banner-iframe-automation-2026-04-30.md`.

Consult the named finding when the runbook and observed behaviour differ;
retain unresolved discrepancies with their source instead of inferring a
new procedure from a reference label.
