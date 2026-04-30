# Banner Iframe Driving — Operational Quirks

"If you see X, do Y" operational form of the four Banner cross-origin iframe quirks. Full design rationale: `~/code/experience-sdk/docs/solutions/design-patterns/chrome-mcp-banner-iframe-automation-2026-04-30.md`.

---

## Quirk 1 — UIDs regenerate on every snapshot

**What happens:** Chrome MCP assigns synthetic uids each time `take_snapshot` is called. After ANY interaction (fill, click, navigation, wait), uids may be invalidated.

**If you see:** "Unsupported token @eN" or a click/fill that silently misses.

**Do:** Always re-snapshot before each interaction. The pattern is:

```
snapshot → get uid → act (click/fill/type) → snapshot → get uid → act
```

Never reuse a uid across two separate interactions without a snapshot in between.

---

## Quirk 2 — `fill` unreliable in the Banner iframe; use `type_text` instead

**What happens:** `fill(uid, value)` on Banner's cross-origin iframe fields sometimes silently fails — the field stays empty even though the tool reports success. Observed on GLRSLCT Selection ID field (L1).

**If you see:** Field still empty in the post-fill snapshot.

**Do:**

```
1. snapshot (get uid)
2. click(uid)         — focuses the field
3. snapshot           — refreshes uids after focus
4. type_text(value)   — types via keyboard simulation; reliable in Banner
```

**Watch for:** If a previous value exists in the field, `type_text` appends. Clear first:
- If the field has a clear button: click it
- Otherwise: click the field, then `press_key("Meta+a")` to select all, then `type_text(value)`

---

## Quirk 3 — Banner session carry-over requires Banner Search card navigation

**What happens:** The runbook says navigating GLRSLCT → GLAEXTR carries Application/Selection ID/Creator forward. This only works when navigating via the Banner Search card (which puts the state into `ban_args`). Direct URL navigation with `ban_args={}` always gives an empty Key Block (L2).

**If you see:** GLAEXTR Key Block empty after navigating from GLRSLCT via direct URL.

**Do:** Re-fill Application and Selection ID manually. Don't try to get carry-over from bare URLs — it won't happen.

**Also:** `*ERROR* Population Selection does not exist` on the GLAEXTR carry-over fields means the carry-over content doesn't match an existing selection. Always re-fill from scratch when using direct URLs.

---

## Quirk 4 — Banner keyboard shortcuts

Use these shortcuts — don't click the toolbar labels (they're often partially off-screen or flaky to target by uid):

| Action | Shortcut |
|--------|---------|
| Save | `F10` |
| Start Over (clear Key Block) | `F5` |
| Insert Record (add row) | `F6` |
| Delete Record | `Shift+F6` |
| Copy | `F4` |
| Filter | `F7` |
| Next Section (Key → Edit Block) | `Alt+PageDown` |
| Previous Section | `Alt+PageUp` |
| Back / Cancel | `Ctrl+Q` |

**Go button vs Alt+PageDown:** Both advance from Key Block to Edit Block. Alt+PageDown is more reliable since it doesn't need a uid.

---

## Auth Note

The Banner admin iframe uses the **same Okta session** as the parent matest frame. If you're authenticated as Nathan.Vale@idmqat.monash.edu in matest, the Banner forms render as that identity — no separate Banner authentication required.

If the Okta session expires mid-session, Banner forms show `*ERROR* Session expired` and the iframe reloads to a login page. Re-authenticate in the parent matest frame, then resume the Banner form.

---

## General URL Pattern

```
https://experience-test.elluciancloud.com.au/matest/page/all-accounts/Ellucian/Banner%20in%20Experience/BannerSearchCard/BannerAdmin?form=<FORM_CODE>&ban_args={}&ban_mode=xe
```

The Banner admin UI renders inside a cross-origin iframe at:
```
https://banneradmin-test.monash.elluciancloud.com.au:8104/BannerAdmin/?form=<FORM_CODE>
```

`evaluate_script` cannot reach the iframe (cross-origin). Use `take_snapshot`, `fill`, `type_text`, `click`, `wait_for` — they operate at CDP level and work fine.
