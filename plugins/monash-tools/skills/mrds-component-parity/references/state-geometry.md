# Overlay and geometry evidence

1. Cover the required default, interactive, disabled, loading and responsive
   states. For owned menus, popovers, dialogs or other portals, open each real
   surface, bind it to its trigger, await its settled state and prove placement,
   content, focus, semantics and closing. A trigger-only pass leaves overlay
   parity unproved.
2. Compare screenshots, rendered bounds and computed styles using the spacing
   measurements below. Retain whole-matrix and affected-state evidence;
   cropping away overflow does not qualify a responsive matrix. Investigate
   human near-match reports with original pixels and relative geometry even
   when computed properties match.
3. Return shared failures through MRDS feedback with the smallest reproduction,
    expected public contract and affected consumer states. Keep harness fixes
    separate: a comparison adapter cannot conceal a dropped runtime prop.
    Preserve the existing campaign's review/reopen procedure after sign-off.

## Spacing measurements

Bind the approved reference revision, candidate, fixture, widths and states.
Map relevant reference nodes to rendered elements. Derive expected values from
the reference independently of the candidate; preserve source conflicts for an
owner decision rather than choosing a convenient counterpart.

Reuse tolerances accepted for this scope. Otherwise record proposed limits and
obtain agreement before a pass verdict; measurements may proceed while agreement
is pending. Name the metric, unit and covered states, including separate limits
for local gaps and accumulated drift. Apply each limit to the absolute difference
consistently. Record accepted deviations with decision references. A changed
limit after failure requires a new accepted decision.

For each required state and width:

- Match content, variant and loaded fonts. Record viewport, zoom, capture scale
  and coordinate units; normalize browser geometry to CSS pixels and reference
  geometry to the same scale before comparing.
- Collect rendered bounds with `getBoundingClientRect()` and resolved values
  with `getComputedStyle()`, or equivalent browser measurements. Identify which
  box or text bounds each row represents.
- Compare four-sided padding, token bindings and numeric values. Measure actual
  sibling intervals at every relevant nested stack and the enclosing composition.
  For a vertical stack, compare `next.top - previous.bottom` in matching
  coordinates. Inspect resolved gap, margins and wrapper padding to explain
  rendered bounds.
- Compare each relevant text role's font family, weight, size, line height,
  letter and paragraph spacing, wrapping, line count and text-box height.
  Inspect painted text too. Report baseline or optical alignment as unmeasured
  when the available evidence cannot establish it.
- Measure cumulative vertical drift from one mapped anchor. Compare each
  successive element's top offset from the anchor, the final bottom offset and
  total stack height. Record the anchor's placement separately so relative
  alignment cannot conceal a shifted composition.

Return one row per metric and state with reference node/rendered selector,
expected value, observed value, signed delta (`observed - expected`), agreed
tolerance and unit, pass/fail/unmeasured verdict, and evidence pointer. Include
the drift anchor in position rows. For categorical properties such as font or
token identity, record the exact-match result and mark delta/tolerance
not applicable. Give explicit not-applicable reasons for absent properties.
A matching token, computed gap or aggregate score cannot close missing rows.
Keep screenshot pixel/color thresholds separate from geometry
tolerances. Repeat the same measurements after an authorised repair.
