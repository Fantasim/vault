/** "2026:07:14 18:42:00" (the camera's local time) to milliseconds; undefined when it is not a plausible date. */
export function parseExifDate(s: string | undefined): number | undefined {
  const m = s ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim()) : null
  if (!m) return undefined
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number) as [number, number, number, number, number, number]
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31) return undefined
  const t = new Date(y, mo - 1, d, h, mi, se).getTime()
  return Number.isFinite(t) && t < Date.now() + 86_400_000 ? t : undefined
}
