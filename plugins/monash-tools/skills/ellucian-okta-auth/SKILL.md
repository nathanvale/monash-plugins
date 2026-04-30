---
name: ellucian-okta-auth
description: Legacy Ellucian Okta reference skill. Primary path is the generic browser-automation runtime reading ~/.config/side-quest/browser-automation/config.yaml; keep this file as migration source material and direct debug fallback only.
argument-hint: "[url]"
allowed-tools: Bash(agent-browser *), Bash(op *)
---

# Ellucian Okta SSO Authentication

Thin domain skill. Delegates to browser-automation Flow C (password_totp). Load `~/.claude/skills/browser-automation/SKILL.md` for the OBSERVE → REASON → ACT → VERIFY loop, Chrome connection protocol, and credential patterns.

## Status

Legacy reference/debug artifact. The primary supported path is `~/.config/side-quest/browser-automation/config.yaml` plus the generic browser-automation runtime with `profile: Ellucian`.

## When to Use

When any Ellucian URL redirects to `sso.ellucian.com`. Covers:

- `sso.ellucian.com` (Ellucian SSO portal)
- `login.ellucian.com` (Customer Center)
- `training.ellucian.com` (Ellucian Academy)
- `resources.elluciancloud.com` (Documentation)
- `experiencesetup-test.elluciancloud.com.au` (Experience Setup)

## Catalog Binding

Primary services now bind through canonical keys such as `ellucian-customer-center`, `ellucian-experience-setup`, `ellucian-ethos`, and `ellucian-docs` with `profile: Ellucian`.

## Detection

| State | Indicators |
|-------|-----------|
| Not authenticated | URL contains `sso.ellucian.com`, title contains "Sign In" |
| Authenticated | URL matches target site, expected content visible |

## Ellucian-Specific Patterns

### Login page: single-page (username + password together)

Verified 2026-03-17. Unlike Monash Okta (multi-step), Ellucian shows username and password fields on the **same page**. Fill both before clicking Sign In.

```bash
# Username is NOT in 1Password -- read from service config
USERNAME="nathan.vale@ellucian.me"
PASSWORD=$(op read "op://API Credentials/Ellucian/password")
```

After snapshot: fill username field → fill password field → click "Sign in" button.

### MFA choice page: prefer Google Authenticator

After password submission, an MFA selector **always** appears (not conditional). Page heading: "Verify it's you with a security method". Two options are shown:

- **Email** — masked as `n***e@monash.edu` — avoid (requires inbox access)
- **Google Authenticator** — fully automated, prefer this

Each option has a **"Select" link** (not a button). Click the Google Authenticator "Select" link.

### TOTP entry

After selecting Google Authenticator, the page heading is "Verify with Google Authenticator". Field label is "Enter code", button is "Verify".

```bash
TOTP=$(op item get "Ellucian" --vault "API Credentials" --otp)
```

Fill "Enter code" field → click "Verify" button.

**Wait after Verify:** The page briefly goes empty during redirect. Always `wait 2000` before snapshotting to avoid an empty page state. The final destination is `https://elluciansupport.service-now.com/customer_center`.

## Credential Summary

| Value | Source |
|-------|--------|
| Username | Hardcoded: `nathan.vale@ellucian.me` (not in 1Password) |
| Password | `op read "op://API Credentials/Ellucian/password"` |
| TOTP | `op item get "Ellucian" --vault "API Credentials" --otp` |

Use the `Ellucian` Chrome profile (or the exact local equivalent returned by `agent-browser profiles`) when debugging this flow directly.

## Clearing an Existing Session

Cookie clear works for Ellucian (unlike Monash which needs signout):

```bash
agent-browser --cdp 9224 cookies clear --domain sso.ellucian.com
```

Then navigate to the target URL — the login form will appear.

## Troubleshooting

- **Password field gets reference string** — Missing `--reveal` equivalent. Use `op read` (not `op item get ... --fields`) for passwords.
- **TOTP rejected** — 30-second window expired. Re-run `--otp` for a fresh code.
- **Google Authenticator not listed** — Fall back to Okta Verify code entry (same TOTP flow).
- **"Unsupported token @eN"** — Took action without a fresh snapshot. Always snapshot first.
- **Blank page after TOTP Verify** — Normal redirect transition. Always `wait 2000` before snapshotting.
