---
name: monash-qa-okta-auth
description: Legacy Monash QA Okta reference skill. Primary path is the generic browser-automation runtime reading ~/.config/side-quest/browser-automation/config.yaml; keep this file as migration source material and direct debug fallback only.
argument-hint: "[url]"
allowed-tools: Bash(agent-browser *), Bash(op *)
---

# Monash QA Okta SSO Authentication

Thin domain skill. Delegates to browser-automation Flow C (password_totp). Load `~/.claude/skills/browser-automation/SKILL.md` for the OBSERVE → REASON → ACT → VERIFY loop, Chrome connection protocol, and credential patterns.

## Status

Legacy reference/debug artifact. The primary supported path is `~/.config/side-quest/browser-automation/config.yaml` plus the generic browser-automation runtime with `profile: MonashQA`.

## When to Use

When any Monash QA URL redirects to `monashuniqa.oktapreview.com`. Covers:

- `experience-test.elluciancloud.com.au` (Experience test environment)
- `identity.idmqat.monash.edu` (QA identity portal)
- Any IDMQAT SSO-protected URL

## Catalog Binding

Primary services now bind through canonical keys such as `monash-qa-identity` and `monash-qa-experience` with `profile: MonashQA`.

## Detection

| State | Indicators |
|-------|-----------|
| Not authenticated (account selector) | URL contains `elluciancloud.com.au`, heading "Sign in with", dropdown "Monash University Users" |
| Not authenticated (Okta) | URL contains `monashuniqa.oktapreview.com`, title contains "Sign In" |
| Authenticated | URL matches target site, expected content visible |

## Monash QA-Specific Patterns

### Login flow: four-step (account selector → email → password → TOTP)

Verified 2026-03-18. The Experience test environment shows an Ellucian account type selector before redirecting to Okta. Once "Remember" is checked, Step 0 is skipped for that Chrome profile.

**Step 0 — Account type selector (Ellucian-hosted, not Okta):**
- Heading: "Sign in with"
- Subtext: "Select your account type to continue to the sign in page."
- Dropdown: `combobox` pre-set to "Monash University Users" — leave as-is
- Checkbox: "Remember my selection to skip this page in the future" — check it
- Button: "Continue to sign in"

Detection: URL does NOT contain `monashuniqa.oktapreview.com` yet. Page has "Sign in with" heading.

```bash
# Check the checkbox to skip this page in future
agent-browser --cdp 9225 click [checkbox-ref]
# Click continue
agent-browser --cdp 9225 click [continue-button-ref]
agent-browser --cdp 9225 wait 3000
agent-browser --cdp 9225 snapshot -c -d 3
```

After clicking "Continue to sign in", the browser redirects to Monash QA Okta (`monashuniqa.oktapreview.com`). Proceed to Step 1.

**Step 1 — Email page:**
- Heading: "Sign In" / "Sign in with your Monash email address"
- Field: `Email address`
- Button: `Next`

```bash
# Read from config identity.email: Nathan.Vale@idmqat.monash.edu
```

After snapshot: fill email field → click Next button. Wait for password page.

**Step 2 — Password page:**
- Heading: "Verify with your password"
- Field: `Password`
- Button: `Verify` (not "Sign In")

```bash
PASSWORD=$(op read "op://API Credentials/IDMQAT/password")
```

After snapshot: fill password field → click Verify button.

**Step 3 — TOTP (always prompted):**
- Heading: "Verify with Google Authenticator"
- Field: `Enter code`
- Button: `Verify`

```bash
TOTP=$(op item get "IDMQAT" --vault "API Credentials" --otp)
```

After snapshot: fill TOTP field → click Verify button.

## Credential Summary

| Value | Source |
|-------|--------|
| Email | `identity.email` from `~/.config/side-quest/browser-automation/config.yaml` (`Nathan.Vale@idmqat.monash.edu`) |
| Password | `op read "op://API Credentials/IDMQAT/password"` |
| TOTP | `op item get "IDMQAT" --vault "API Credentials" --otp` |

Use the `MonashQA` Chrome profile (or the exact local equivalent returned by `agent-browser profiles`) when debugging this flow directly.

## Troubleshooting

- **Still on email page after Next** — Password step loads dynamically. Snapshot again before filling password.
- **TOTP rejected** — 30-second window expired. Re-run `--otp` for a fresh code.
- **"Unsupported token @eN"** — Took action without a fresh snapshot. Always snapshot first.
- **Wrong account logged in** — Clear domain cookies: `agent-browser --cdp 9225 cookies clear --domain monashuniqa.oktapreview.com`, then re-authenticate.
- **Session persists after cookie clear** — Okta stores session in localStorage too. Navigate directly to `/login/login.htm` to bypass the `session_hint=AUTHENTICATED` redirect and force the sign-in form.
