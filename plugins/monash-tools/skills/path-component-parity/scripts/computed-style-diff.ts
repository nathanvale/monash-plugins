// Invoked by the skill-owned CLI and direct Bun test.

/** Computed CSS values captured for one interactive state. */
export type ComputedStyleValues = Record<string, string>

/** One reference or target measurement keyed by state. */
export type StateMeasurements = Record<string, ComputedStyleValues>

/** Match one warm-browser target to the exact requested Storybook surface. */
export function matchesRequestedStoryTarget(
  targetUrl: string,
  requestedUrl: string,
  storyId: string,
): boolean {
  try {
    const target = new URL(targetUrl)
    const requested = new URL(requestedUrl)
    return (
      target.origin === requested.origin &&
      target.pathname === requested.pathname &&
      target.searchParams.get('id') === storyId &&
      target.searchParams.get('viewMode') === requested.searchParams.get('viewMode')
    )
  } catch {
    return false
  }
}

/** One property comparison between the canonical and Path surfaces. */
export interface ComputedStyleDelta {
  /** Interactive state measured on both surfaces. */
  state: string
  /** CSS property compared. */
  property: string
  /** Canonical computed value before normalization. */
  reference: string
  /** Path computed value before normalization. */
  target: string
  /** Whether the normalized rendered values agree. */
  match: boolean
}

/**
 * Normalize computed CSS values that render identically but serialize differently.
 *
 * Transparent zero-width Tailwind shadow layers and zero-width border styles do not
 * alter pixels, so they are removed before comparison.
 *
 * @param property - CSS property being compared
 * @param value - Browser-computed value
 * @returns Stable value for pixel-oriented comparison
 *
 * @example
 * ```ts
 * normalizeComputedValue('border', '0px none rgb(0, 0, 0)')
 * // => 'none'
 * ```
 */
export function normalizeComputedValue(property: string, value: string): string {
  const normalizedWhitespace = value.trim().replace(/\s+/g, ' ')

  if (property === 'border' && /^0(?:px)?\s/.test(normalizedWhitespace)) {
    return 'none'
  }

  if (property === 'box-shadow') {
    const visibleLayers = splitCssList(normalizedWhitespace).filter(
      (layer) => !isTransparentZeroShadow(layer),
    )
    return visibleLayers.length === 0 ? 'none' : visibleLayers.join(', ')
  }

  return normalizedWhitespace
}

const HALF_PIXEL_GEOMETRY_PROPERTIES = new Set([
  'height',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'width',
])

function computedValuesMatch(property: string, reference: string, target: string) {
  const normalizedReference = normalizeComputedValue(property, reference)
  const normalizedTarget = normalizeComputedValue(property, target)
  if (normalizedReference === normalizedTarget) return true
  if (!HALF_PIXEL_GEOMETRY_PROPERTIES.has(property)) return false

  const referencePixels = /^(-?\d+(?:\.\d+)?)px$/.exec(normalizedReference)
  const targetPixels = /^(-?\d+(?:\.\d+)?)px$/.exec(normalizedTarget)
  if (!referencePixels || !targetPixels) return false
  return Math.abs(Number(referencePixels[1]) - Number(targetPixels[1])) <= 0.5
}

function isUnpaintedBorderStyle(
  property: string,
  reference: ComputedStyleValues,
  target: ComputedStyleValues,
): boolean {
  const match = /^border(?:-(top|right|bottom|left))?-style$/.exec(property)
  if (!match) return false
  const widthProperty = match[1] ? `border-${match[1]}-width` : 'border-width'
  return [reference[widthProperty], target[widthProperty]].every((value) =>
    /^0(?:px)?$/.test(value?.trim() ?? ''),
  )
}

/**
 * Compare reference and target measurements in stable state/property order.
 *
 * @param states - Interactive state order requested by the caller
 * @param properties - CSS property order requested by the caller
 * @param reference - Canonical measurements
 * @param target - Path measurements
 * @returns Flat delta rows suitable for Markdown or JSON output
 *
 * @example
 * ```ts
 * const rows = diffComputedStyles(
 *   ['default'],
 *   ['color'],
 *   { default: { color: 'rgb(0, 0, 0)' } },
 *   { default: { color: 'rgb(0, 0, 0)' } },
 * )
 * ```
 */
export function diffComputedStyles(
  states: readonly string[],
  properties: readonly string[],
  reference: StateMeasurements,
  target: StateMeasurements,
): ComputedStyleDelta[] {
  return states.flatMap((state) =>
    properties.map((property) => {
      const referenceValue = reference[state]?.[property] ?? ''
      const targetValue = target[state]?.[property] ?? ''
      return {
        state,
        property,
        reference: referenceValue,
        target: targetValue,
        match:
          isUnpaintedBorderStyle(property, reference[state] ?? {}, target[state] ?? {}) ||
          computedValuesMatch(property, referenceValue, targetValue),
      }
    }),
  )
}

function splitCssList(value: string): string[] {
  const layers: string[] = []
  let depth = 0
  let start = 0

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]
    if (character === '(') depth += 1
    if (character === ')') depth -= 1
    if (character === ',' && depth === 0) {
      layers.push(value.slice(start, index).trim())
      start = index + 1
    }
  }

  layers.push(value.slice(start).trim())
  return layers.filter(Boolean)
}

function isTransparentZeroShadow(layer: string): boolean {
  return (
    /rgba\(0, 0, 0, 0\)/.test(layer) && /0px 0px 0px 0px(?:\s+rgb\([^)]*\))?$/.test(layer)
  )
}
