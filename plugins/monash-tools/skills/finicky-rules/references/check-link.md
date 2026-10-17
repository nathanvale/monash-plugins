## Check a link

Go here when a link opens in the wrong profile. `link` reports this checkout's
source rule result and whether the installed bundle's bytes match this
checkout's build; Finicky reload and what Chrome did stay unverified. Run it
from `PKG` after **Start** step 1.

1. **Capture.** Ask Nathan to copy the link, then run
   `pbpaste | bun --silent run link -- capture --url - --expect work-profile --json`,
   with `--expect personal-profile` when it wrongly opened in work. Done: a
   `handle` and a `finding`, or the refusal `causeCode` and `repairAction`
   reported.
2. **Route.** Follow the `finding`; its `nextAction` names the exact command.
   - `source-missing-work-route`: go to **[Change a route](change-route.md)** with the handle.
   - `source-routes-to-work`: go to **[Change a route](change-route.md)** to update the rule
     named by `source.matchedRuleId`. Hold this handle for its step 7 only.
   - `install-differs-from-source` or `install-absent`: go to **[Install](installation.md)**;
     rules stay unchanged.
   - `source-and-install-agree`: ask Nathan to confirm Finicky is running and
     to click the link himself.
   - Any other finding: report its cause and stop for repair.

   Done: the next branch named.
3. **Discard.** Every journey that holds a handle ends here: after
   `source-and-install-agree`, a stop for repair, **[Change a route](change-route.md)** step 8,
   or **[Install](installation.md)** step 4. Run
   `bun --silent run link -- discard HANDLE --json` for each handle it
   captured. Done: `discarded` or `absent` reported.
