export type RangeRequest =
  | { kind: 'none' }
  | { kind: 'range'; start: number; end: number }
  | { kind: 'unsatisfiable' }

/**
 * Reads an HTTP `Range` header for a body of `size` bytes. A missing, malformed or multi-range header means "send
 * everything" (allowed by RFC 9110); a range that starts past the end is unsatisfiable (416).
 */
export function parseRange(header: string | null, size: number): RangeRequest {
  if (!header) return { kind: 'none' }
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)
  if (!m) return { kind: 'none' }
  const [, a = '', b = ''] = m
  if (a === '' && b === '') return { kind: 'none' }
  if (a === '') {
    const n = Number(b)
    if (!Number.isSafeInteger(n) || n === 0 || size === 0) return { kind: 'unsatisfiable' }
    return { kind: 'range', start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  if (!Number.isSafeInteger(start)) return { kind: 'unsatisfiable' }
  if (b !== '') {
    const end = Number(b)
    if (!Number.isSafeInteger(end) || end < start) return { kind: 'none' }
    if (start >= size) return { kind: 'unsatisfiable' }
    return { kind: 'range', start, end: Math.min(end, size - 1) }
  }
  if (start >= size) return { kind: 'unsatisfiable' }
  return { kind: 'range', start, end: size - 1 }
}
