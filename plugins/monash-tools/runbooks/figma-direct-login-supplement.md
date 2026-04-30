---
title: "Figma Direct Login Supplement"
type: runbook-supplement
status: active
owner: monash-plugins
updated: 2026-04-08
domain: figma.com
auth_flow: figma-direct-login
---

# Figma Direct Login Supplement

Use this supplement for the `personal-figma` service and any other approved Figma work-universe path that relies on Nathan's personal account.

## Applies To

- `www.figma.com/design/STFSxHAZ8S1Ai7g84bhXRQ`
- `www.figma.com/design/7zgyCE0dULYbWMEZftaW8X`
- other approved SMST Figma file URLs

## Profile Expectation

Bind this service to a dedicated personal Figma Chrome profile such as `Figma` (or the exact local equivalent returned by `agent-browser profiles`). Do not reuse the Monash, MonashQA, or Ellucian profiles.

## Auth Shape

1. Direct Figma login
2. Personal-account identity confirmation

This path is not Monash SSO. The expected principal is `hi@nathanvale.com`.

## Detection

- URL is on `figma.com`
- The logged-in account avatar or account menu resolves to the personal Figma identity
- Figma MCP remains the preferred interface for read/design-context tasks; browser is for settings, community browsing, or flows MCP cannot satisfy

## Rollout Notes

- Confirm the backing 1Password item before treating browser login as fully configured in the service catalog
- If the personal Figma profile is missing locally, stop and correct the profile binding instead of improvising with another signed-in profile

## Safe Failure Conditions

- Browser opens under a Monash, QA, or other unexpected identity
- The required personal Figma profile does not exist locally
- Login demands an unsupported human-only challenge before the browser path is needed
