---
title: "Monash Okta Supplement"
type: runbook-supplement
status: active
owner: monash-plugins
updated: 2026-03-30
domain: monashuni.okta.com
auth_flow: monash-okta
---

# Monash Okta Supplement

Use this supplement for Monash primary SSO flows that redirect to `monashuni.okta.com`.

## Applies To

- `servicedeskonline-myit.onbmc.com`
- `monash.zoom.us`
- `monash-esol.atlassian.net`
- `staff.monash`
- `mspace.monash.edu`
- `identity.monash.edu`
- `eservices.monash.edu.au`
- `monash.csod.com`
- other Monash services that land on the primary Monash Okta tenant

## Profile Expectation

Bind these services to the dedicated `Monash` Chrome profile (or the exact local equivalent returned by `agent-browser profiles`). Do not use `Default` or any mixed-purpose profile.

## Auth Shape

1. Email page
2. Password page
3. Security-method selection
4. Google Authenticator TOTP

Prefer Google Authenticator when the method selector appears. A remembered-device state may skip the method selector or the TOTP prompt. That is expected; verify the final target and identity instead of forcing the skipped step.

## Detection

- Redirect target contains `monashuni.okta.com`
- Sign-in heading appears before the target service
- Final success state is the requested service, not the Okta tenant dashboard

## Wrong-Account Reset

`cookies clear` is not sufficient for Monash primary Okta. Use the signout URL first:

`https://monashuni.okta.com/login/signout`

After signout, restart the login flow from the intended target URL.

## Safe Failure Conditions

- Redirect lands on a different tenant than the declared auth override
- Logged-in identity does not match the runtime config identity after one reset-and-retry attempt
- MFA prompts require a hardware key or another unsupported human-only method
- The configured service profile does not open under the expected Monash principal before write-capable work starts
