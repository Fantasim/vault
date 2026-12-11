// Zoom of the before/after photo. A number is CSS pixels per picture pixel, so the picture is shown at
// `picture width × zoom` CSS pixels wide; 'fit' means "as large as the frame allows".
export type Zoom = 'fit' | number

/** CSS pixels per picture pixel that show real pixels on this screen (a 2× screen draws 2 device pixels per CSS pixel). */
export function realScale(dpr: number = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1): number {
  return 1 / Math.max(1, dpr)
}

const FACTORS = [0.125, 0.25, 0.5, 1, 2, 4]

/** The zoom steps around real pixels (12 %, 25 %, 50 %, 100 %, 200 %, 400 % of real size). */
export function zoomSteps(real: number = realScale()): number[] {
  return FACTORS.map((f) => f * real)
}

export const MIN_FACTOR = FACTORS[0] as number
export const MAX_FACTOR = FACTORS[FACTORS.length - 1] as number

/** The next step up or down from `current` (a plain scale). Stays inside the limits. */
export function stepZoom(current: number, dir: 1 | -1, real: number = realScale()): number {
  const steps = zoomSteps(real)
  const eps = 1e-6
  if (dir === 1) return steps.find((s) => s > current + eps) ?? (steps[steps.length - 1] as number)
  return [...steps].reverse().find((s) => s < current - eps) ?? (steps[0] as number)
}

/** Keeps a free zoom (pinch, wheel) inside the limits. */
export function clampZoom(scale: number, real: number = realScale()): number {
  return Math.min(MAX_FACTOR * real, Math.max(MIN_FACTOR * real, scale))
}

/** "100 %" for real pixels, "50 %" for half of that. */
export function zoomLabel(scale: number, real: number = realScale()): string {
  return `${Math.round((scale / real) * 100)} %`
}
