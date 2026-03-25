---
name: go
description: Navigate to any Monash, Ellucian, Atlassian, Figma, or Lucid portal and perform actions. Routes intent to the right tool -- MCP when available, browser agent when not. Use when the user says "go to", "check my tickets", "open Jira", "look at the design", "experience setup", or any portal navigation request.
argument-hint: "[destination or intent] e.g. jira, my tickets, experience setup, figma design system, parking"
allowed-tools: Agent, Read, Glob, Grep, Bash, Skill(monash-okta-auth *), Skill(ellucian-okta-auth *), mcp__claude_ai_Atlassian__*, mcp__claude_ai_Figma__*
---

# /go — Portal Navigator

Route any portal or platform request to the right tool and destination. Prefers MCP tools when they can answer the question; falls back to browser agents when they can't.

## How It Works

1. Match the user's intent to a route from the routing table
2. Read the context file for that destination (`memory/context/*.md`)
3. Dispatch via the best channel: MCP tool, browser agent, or direct URL

## Routing Table

Read `memory/context/monash-portals.md` for the full directory with URLs, context files, auth methods, and MCP availability. The table below maps **intent patterns** to destinations.

### Monash Portals (browser via `monash-browser-agent`)

| Intent | Destination | Context file | Key URL |
|--------|-------------|-------------|---------|
| parking, car park, spaces | Staff Portal > Parking | `monash-staff.md` | `staff.monash/parking` |
| staff portal, find system, links | Staff Portal > Links | `monash-staff.md` | `staff.monash/links` |
| news, staff news, campus | Staff Portal > News | `monash-staff.md` | `staff.monash/news-and-dates` |
| mspace, internal comms, groups | M-Space | `monash-mspace.md` | `mspace.monash.edu` |
| zoom, recordings, meeting video | Zoom | `monash-zoom.md` | `monash.zoom.us/recording` |
| ticket, request, myservices, IT help | myServices | `monash-myservices.md` | `servicedeskonline-myit.onbmc.com` |
| my requests, open tickets | myServices > My Requests | `monash-myservices.md` | hash route `#/activity` |

### Atlassian (MCP preferred, browser fallback)

| Intent | Destination | Context file | Channel |
|--------|-------------|-------------|---------|
| jira, issues, sprint, board | Jira | `atlassian-jira.md` | **MCP**: `searchJiraIssuesUsingJql`, `getJiraIssue` |
| confluence, wiki, docs, knowledge | Confluence | `atlassian-confluence.md` | **MCP**: `getConfluencePage`, `searchConfluenceUsingCql` |
| bitbucket, repo, pull request, PR | Bitbucket | `atlassian-bitbucket.md` | **Browser** (no MCP) |

### Ellucian Cloud (browser via `ellucian-browser-agent`)

| Intent | Destination | Context file | Key URL |
|--------|-------------|-------------|---------|
| experience setup, extension mgmt, tokens | Experience Setup | `ellucian-experience.md` | `experiencesetup-test.elluciancloud.com.au` |
| ethos, integration, api keys | Ethos Integration | `ellucian-ethos.md` | `integrate.elluciancloud.com.au` |
| training, academy, courses | Ellucian Academy | `ellucian-academy.md` | `training.ellucian.com` |
| ellucian docs, api docs, eedm, sdk docs | Ellucian Resources | `ellucian-docs.md` | `resources.elluciancloud.com` |

### Ellucian QA (browser via `monash-qa-browser-agent`)

| Intent | Destination | Context file | Key URL |
|--------|-------------|-------------|---------|
| experience test, test env, student portal test | Experience test | `ellucian-experience.md` | `experience-test.elluciancloud.com.au/matest/` |
| eip, workflow, approval | EIP Workflow Designer | `ellucian-experience.md` | (sub-URL of experience-test) |
| forms, ellucian forms | Ellucian Forms | `ellucian-experience.md` | (sub-URL of experience-test) |
| data connect, serverless, pipeline | Data Connect Designer | `ellucian-experience.md` | (sub-URL of experience-test) |
| qa login, idmqat, qa okta | QA Okta portal | `ellucian-experience.md` | `monashuniqa.oktapreview.com` |

### Design & Collaboration (MCP or browser)

| Intent | Destination | Context file | Channel |
|--------|-------------|-------------|---------|
| figma, design system, mockup, design | Figma | `figma-smst.md` | **MCP**: `get_design_context`, `get_screenshot` |
| lucid, lucidspark, lucidchart, whiteboard, diagram | Lucid | `lucid.md` | **Browser** (no MCP) |

## Dispatch Logic

### 1. Match Intent

Match the user's request against the intent patterns above. If ambiguous, ask which destination they mean.

If no argument was provided, infer from conversation context. If context is insufficient:

```
Where do you want to go? Some examples:
- "jira" / "my tickets" / "confluence"
- "experience setup" / "ethos" / "training"
- "figma" / "design system"
- "parking" / "myservices" / "my requests"
```

### 2. Load Context

Read the matched context file from `memory/context/`:

```
Read memory/context/{context-file}
```

This gives you: URLs, auth detection, selectors, automation recipes, MCP tool mappings, and gotchas.

### 3. Choose Channel

**MCP route** (Atlassian, Figma — when MCP can answer):
- Use the MCP tool directly from the context file's tool table
- Return the result inline — no browser needed
- Cloud ID for Atlassian: `monash-esol.atlassian.net`

**Browser route** (everything else, or when MCP can't do it):
- Dispatch the appropriate browser agent
- Pass the target URL, action, and relevant context

### 4. Dispatch Browser Agent

When browser is needed, dispatch the domain-appropriate agent:

**Monash portals** (`*.monash.edu`, `staff.monash`, `servicedeskonline-myit.onbmc.com`):
```
Agent(
  subagent_type: "monash-browser-agent",
  description: "{short action description}",
  prompt: "{constructed prompt with URL, action, context}"
)
```

**Ellucian Cloud portals** (`*.ellucian.com`, `experiencesetup-test.elluciancloud.com.au`):
```
Agent(
  subagent_type: "ellucian-browser-agent",
  description: "{short action description}",
  prompt: "{constructed prompt with URL, action, context}"
)
```

**Ellucian QA portals** (`experience-test.elluciancloud.com.au`, `monashuniqa.oktapreview.com`):
```
Agent(
  subagent_type: "monash-qa-browser-agent",
  description: "{short action description}",
  prompt: "{constructed prompt with URL, action, context}"
)
```

**Atlassian browser fallback** (`monash-esol.atlassian.net`, `bitbucket.org/esol-monash`):
```
Agent(
  subagent_type: "monash-browser-agent",
  description: "{short action description}",
  prompt: "{constructed prompt with URL, action, context}"
)
```

**Lucid** (`lucid.app`):
```
Agent(
  subagent_type: "monash-browser-agent",
  description: "{short action description}",
  prompt: "{constructed prompt with URL, action, context}"
)
```

**Figma browser fallback** (when MCP can't do it):
```
Agent(
  subagent_type: "browser-agent",
  description: "{short action description}",
  prompt: "{constructed prompt with URL, action, context}"
)
```

### 5. Browser Agent Prompt Template

When dispatching a browser agent, construct the prompt like this:

```
Navigate to {URL} and {action}.

## Authentication
{Auth method from context file. Reference the auth skill if SSO is needed.}

## What To Do
{Specific steps — use automation recipes from the context file when available.}

## What To Return
{What information to bring back — e.g. ticket status, page content, screenshot description.}
```

Include relevant selectors and gotchas from the context file so the agent doesn't have to rediscover them.

### 6. Report Back

After MCP or browser agent returns, summarize what was found in a concise response. Include:
- What was found or done
- Any links the user might want to open directly
- Any issues encountered (auth failure, access pending, etc.)

## Access Blockers

Before dispatching, check the matched context file for access blockers. Look for sections like "Access Chain", "Not Yet Audited", or notes about pending accounts/requests.

If a destination has a known blocker (e.g. "IDMQAT account pending", "workspace access pending"), tell the user instead of dispatching a browser agent that will fail. Context files are the source of truth for access status -- never hardcode blockers in this skill.

## Rules

- **MCP first** for Atlassian and Figma — only use browser when MCP can't answer
- **Always read the context file** before dispatching — it has auth details, selectors, and gotchas
- **Never hardcode URLs** in this skill — read them from context files
- **Check access blockers** before dispatching to known-blocked destinations
- **Always use `--headed`** for browser agents (never headless)
- **Report back concisely** — the user wants the answer, not a play-by-play of browser clicks

## Examples

```
/go parking                -> Staff Portal parking page
/go my requests            -> myServices open tickets
/go jira                   -> Search Jira via MCP
/go confluence SL13        -> Search Confluence for SL13 docs via MCP
/go experience setup       -> Browser to Experience Setup portal (Ellucian SSO)
/go experience             -> Browser to Experience test environment (QA Okta)
/go ethos                  -> Browser to Ethos Integration portal
/go training               -> Browser to Ellucian Academy
/go ellucian docs          -> Browser to Ellucian Resources (API docs)
/go data connect           -> Browser to Data Connect Designer (QA Okta)
/go eip                    -> Browser to EIP Workflow Designer (QA Okta)
/go forms                  -> Browser to Ellucian Forms (QA Okta)
/go qa okta                -> Browser to QA Okta portal
/go figma design system    -> Figma MCP get_design_context
/go bitbucket              -> Browser to esol-monash workspace
/go lucid                  -> Browser to Lucidspark/Lucidchart
```
