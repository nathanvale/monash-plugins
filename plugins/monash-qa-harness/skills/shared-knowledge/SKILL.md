---
name: shared-knowledge
description: "Background reference for the monash-qa-harness. Contains L1-L14 spike findings that correct the original runbook, the Banner form glossary, the human-readable persona registry, and the four Banner iframe driving quirks. Auto-loaded by Claude when operating Banner admin forms, Okta SSO, isolated context identity switching, matest GLRSLCT, GLAEXTR, or SL02 fee statement flows."
allowed-tools: Read
disable-model-invocation: true
user-invocable: false
---

# monash-qa-harness:shared-knowledge

Background reference for all monash-qa-harness operations. Not a workflow — do not invoke directly. Contains corrections to the runbook and domain knowledge that every harness sub-skill needs in context.

## Contents

| Reference | Description |
|-----------|-------------|
| `references/known-issues.md` | L1–L14 spike findings — corrections to the original runbook |
| `references/glossary.md` | Banner-side jargon (STUDENT_AR, xszjbrun, lockInd, term codes, etc.) |
| `references/personas.md` | Human-readable persona registry (mirror of `scripts/personas.ts`) |
| `references/banner-iframe-driving.md` | The four Banner iframe quirks in operational "if X, do Y" form |

## Source of Truth Links

- Canonical runbook: `~/code/experience-sdk/docs/runbooks/sl02-test-data-seeding.md`
- Spike narrative + screenshots: `~/code/experience-sdk/scripts/sl02-qa-harness/spike-log/2026-04-30-round-trip.md`
- QA persona source of truth: `~/code/monash-smst/memory/context/qa-test-accounts.md`
- Banner iframe solutions doc: `~/code/experience-sdk/docs/solutions/design-patterns/chrome-mcp-banner-iframe-automation-2026-04-30.md`

## Trigger keywords

Banner iframe, Banner admin forms, GLRSLCT, GLAEXTR, Okta SSO, monashuniqa.oktapreview.com, isolated context, isolatedContext, matest, SL02, fee statement, insertJob, xszjbrun, fill vs type_text, onboarding wizard, Pending poll latency, STUDENT_AR, UID01193405, population selection, NV_SPIKE_DELETEME
