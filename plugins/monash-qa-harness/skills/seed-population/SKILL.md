---
name: seed-population
description: "Create a Banner population selection (GLRSLCT) and add student members (GLAEXTR) on matest. Outputs a Selection ID consumed by round-trip. Drives Banner admin forms via Chrome MCP. Writes live to matest."
argument-hint: "[application-code] [selection-id] [persona1,persona2,...]"
allowed-tools: Bash, Read, mcp__chrome-devtools__take_snapshot, mcp__chrome-devtools__fill, mcp__chrome-devtools__type_text, mcp__chrome-devtools__click, mcp__chrome-devtools__press_key, mcp__chrome-devtools__wait_for, mcp__chrome-devtools__take_screenshot, mcp__chrome-devtools__navigate_page
disable-model-invocation: true
---

# monash-qa-harness:seed-population

# tier: 2 — writes to matest Banner (GLRSLCT + GLAEXTR)

Create a Banner population selection and populate it with student members. This is the seeding half of the QA round-trip — the Selection ID it produces is the input to `round-trip`.

See `/monash-qa-harness:shared-knowledge` for L1–L14 spike findings, Banner iframe quirks, and the persona registry. Pay particular attention to L4 (Banner session carry-over caveat for direct URLs) and L1 (uid regen on every snapshot).

## Arguments

| Argument | Required | Example | Notes |
|----------|----------|---------|-------|
| `application-code` | Yes | `STUDENT_AR` | Banner GLRSLCT application code |
| `selection-id` | Yes | `NV_SPIKE_DELETEME_2` | Population selection name. Use `NV_SPIKE_DELETEME_N` for spike runs. |
| `persona1,persona2,...` | Yes | `aaae0001` | Comma-separated persona keys. Each maps to a Banner ID via `scripts/personas.ts`. |

If no arguments are provided, ask the user for all three before proceeding.

## Workflow

See `workflows/glrslct-glaextr.md` for the detailed Banner recipe.

**Overview:**

1. Resolve Banner IDs for each persona via `scripts/personas.ts` (or ask user for explicit Banner IDs)
2. Navigate to GLRSLCT and create the population selection header
3. Navigate to GLAEXTR and add each Banner ID as a member row
4. Capture screenshot evidence after each save
5. Return the confirmed Selection ID

## Output

Report the Selection ID and member count on completion:
```
Seeded: NV_SPIKE_DELETEME_2 (STUDENT_AR) — 1 member(s): 40001119 (aaae0001)
```

## Trigger keywords

seed population, GLRSLCT, GLAEXTR, Banner population selection, create population, add Banner members, population seeding
