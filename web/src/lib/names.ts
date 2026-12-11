// Names of files and folders are the member's own text, locked before they leave the device. They still end up in
// places that read them as paths or headers (a folder download's .zip, a download's file name), so what is accepted
// and what is written out is cleaned here, in one place.

/** Slash, backslash, and every control character (C0, DEL and C1). */
const BAD = /[\\/\u0000-\u001f\u007f-\u009f]/
const BAD_ALL = /[\\/\u0000-\u001f\u007f-\u009f]/g

export const NAME_PROBLEM = "A name can't contain / or \\ or hidden control characters."

/** Why this (already trimmed) name cannot be used, or null when it is fine. Used by the rename and new-folder dialogs. */
export function nameProblem(name: string): string | null {
  if (BAD.test(name) || name === '.' || name === '..') return NAME_PROBLEM
  return null
}

/** The same string with every lone surrogate replaced by U+FFFD (encodeURIComponent throws on those). */
export function wellFormed(s: string): string {
  const w = (s as string & { toWellFormed?: () => string }).toWellFormed
  if (typeof w === 'function') return w.call(s)
  return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�')
}

/**
 * A name that came from the device (a picked file, a dropped folder) made safe to keep: separators and control
 * characters become "_", lone surrogates are repaired, "." and ".." cannot stand alone.
 */
export function cleanName(name: string): string {
  const s = wellFormed(name).replace(BAD_ALL, '_').trim()
  return !s || s === '.' || s === '..' ? '_' : s
}

/** One path segment of a .zip: same cleaning, so no entry can climb out of the folder it is unpacked into. */
export const zipSegment = cleanName
