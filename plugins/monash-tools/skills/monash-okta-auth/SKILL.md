---
name: monash-okta-auth
description: Legacy Monash Okta reference skill. Primary path is the generic browser-automation runtime reading ~/.config/side-quest/browser-automation/config.yaml; keep this file as migration source material and direct debug fallback only.
argument-hint: "[url]"
allowed-tools: Bash(agent-browser *), Bash(op *)
---

# Monash Okta SSO Authentication

Thin domain skill. Delegates to browser-automation Flow C (password_totp). Load `~/.claude/skills/browser-automation/SKILL.md` for the OBSERVE → REASON → ACT → VERIFY loop, Chrome connection protocol, and credential patterns.

## Status

Legacy reference/debug artifact. The primary supported path is `~/.config/side-quest/browser-automation/config.yaml` plus the generic browser-automation runtime with `profile: Monash`.

## When to Use

When any Monash URL redirects to `monashuni.okta.com`. Covers:

- `myservices.monash.edu` (myServices portal)
- `monash.zoom.us` (Zoom with Monash SSO)
- Any Monash SSO-protected URL

## Catalog Binding

Primary services now bind through canonical keys such as `monash-jira`, `monash-confluence`, `monash-myservices`, and `monash-staff` with `profile: Monash`.

## Detection

| State | Indicators |
|-------|-----------|
| Not authenticated | URL contains `monashuni.okta.com`, title contains "Monash University - Sign In" |
| Authenticated | URL contains `session_hint=AUTHENTICATED`, dashboard shows "My Apps" heading and user name |

### Clearing an existing session

`cookies clear` alone is insufficient — Okta maintains server-side sessions. To force a fresh login, navigate to the signout URL first:

```bash
agent-browser --cdp 9223 open "https://monashuni.okta.com/login/signout"
```

This lands on the email page. Then proceed with the login steps below.

## Monash-Specific Patterns

### Login flow: four-step (email → password → MFA method selection → TOTP)

Verified 2026-03-17. Unlike Ellucian Okta (single-page), Monash Okta splits login across multiple steps.

**Step 1 — Email page:**

Page heading: "Sign In" (h2). Field label: "Email address". Button: "Next".

```bash
# Read from config identity.email: nathan.vale@monash.edu
```

After snapshot: fill email field → click Next button. Wait for password page.

**Step 2 — Password page:**

Page heading: "Verify with your password" (h2). Field label: "Password". Button: "Verify" (NOT "Sign In").

```bash
PASSWORD=$(op read "op://API Credentials/Monash/password")
```

After snapshot: fill password field → click **Verify** button.

**Step 3 — MFA method selection (always prompted):**

Page heading: "Verify it's you with a security method" (h2). Three options listed:
- Google Authenticator (TOTP) — use this one
- Enter a code (Okta Verify)
- Get a push notification (Okta Verify)

Each option has a "Select" link. Click "Select" next to **Google Authenticator**.

**Step 4 — TOTP entry:**

Page heading: "Verify with Google Authenticator" (h2). Field label: "Enter code". Button: "Verify".

```bash
TOTP=$(op item get "Monash" --vault "API Credentials" --otp)
```

Fetch TOTP and fill the field immediately (30s window) → click **Verify** button.

## Credential Summary

| Value | Source |
|-------|--------|
| Email | `identity.email` from `~/.config/side-quest/browser-automation/config.yaml` (`nathan.vale@monash.edu`) |
| Password | `op read "op://API Credentials/Monash/password"` |
| TOTP | `op item get "Monash" --vault "API Credentials" --otp` |

Use the `Monash` Chrome profile (or the exact local equivalent returned by `agent-browser profiles`) when debugging this flow directly.

## Troubleshooting

- **Cookie clear not working** — Okta uses server-side sessions. `cookies clear` alone won't force re-login. Navigate to `/login/signout` instead.
- **Still on email page after Next** — Password step loads dynamically. Snapshot again before filling password.
- **TOTP rejected** — 30-second window expired. Re-run `--otp` for a fresh code.
- **"Unsupported token @eN"** — Took action without a fresh snapshot. Always snapshot first.
- **Wrong account logged in** — Navigate to signout URL first, then re-authenticate: `agent-browser --cdp 9223 open "https://monashuni.okta.com/login/signout"`
