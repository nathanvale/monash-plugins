---
title: "Ellucian Okta Supplement"
type: runbook-supplement
status: active
owner: monash-plugins
updated: 2026-03-30
domain: sso.ellucian.com
auth_flow: ellucian-okta
---

# Ellucian Okta Supplement

Use this supplement for Ellucian-managed SSO flows that redirect to `sso.ellucian.com`.

## Applies To

- `login.ellucian.com`
- `training.ellucian.com`
- `integrate.elluciancloud.com.au`
- `resources.elluciancloud.com`
- `experiencesetup-test.elluciancloud.com.au`

Do not use this supplement for `experience-test.elluciancloud.com.au`; that path uses Monash QA Okta instead.

## Profile Expectation

Bind these services to the dedicated `Ellucian` Chrome profile (or the exact local equivalent returned by `agent-browser profiles`). Do not mix this profile with Monash or personal services.

## Auth Shape

1. Username and password on the same page
2. Security-method selection
3. Google Authenticator TOTP

Prefer Google Authenticator over the email fallback. After TOTP verify, wait through the redirect transition before snapshotting the destination page.

## Detection

- Redirect target contains `sso.ellucian.com`
- Login page shows username and password fields together
- MFA selection page offers both Email and Google Authenticator

## Wrong-Account Reset

Clearing cookies for `sso.ellucian.com` is sufficient to force a fresh login.

## Safe Failure Conditions

- Redirect lands on `monashuniqa.oktapreview.com` or another tenant that conflicts with the declared override
- MFA selection does not offer an automatable method
- Logged-in identity does not match the runtime config identity after one cookie-clear retry
- The configured service profile opens under the wrong Ellucian principal before write-capable work starts
