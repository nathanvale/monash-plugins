---
title: "Monash QA Okta Supplement"
type: runbook-supplement
status: active
owner: monash-plugins
updated: 2026-03-30
domain: monashuniqa.oktapreview.com
auth_flow: monash-qa-okta
---

# Monash QA Okta Supplement

Use this supplement for Monash QA and IDMQAT flows that redirect to `monashuniqa.oktapreview.com`.

## Applies To

- `identity.idmqat.monash.edu`
- `experience-test.elluciancloud.com.au`
- other QA services backed by the IDMQAT tenant

## Profile Expectation

Bind these services to the dedicated `MonashQA` Chrome profile (or the exact local equivalent returned by `agent-browser profiles`). Do not reuse the primary Monash or Ellucian profile for QA flows.

## Auth Shape

1. Optional Ellucian-hosted account selector
2. Monash QA email page
3. Password page
4. Google Authenticator TOTP

The account selector appears before Okta on some Ellucian-hosted pages. When it appears, keep "Monash University Users" selected, optionally tick the remember checkbox, then continue to Okta.

## Detection

- Redirect target contains `monashuniqa.oktapreview.com`
- QA identity pages may use `identity.idmqat.monash.edu`
- Experience test pages may show the account selector before the Okta redirect

## Wrong-Account Reset

- Clear cookies for `monashuniqa.oktapreview.com`
- If the session still loops through an authenticated redirect, navigate to the direct login form at `/login/login.htm`

## Safe Failure Conditions

- Redirect lands on the primary Monash tenant instead of the QA tenant
- The account selector offers a different identity path than "Monash University Users"
- Logged-in identity does not match the IDMQAT runtime config identity after one retry
- The configured service profile opens under the wrong Monash tenant before write-capable work starts
