// A file is data, never a page: anything that a browser could run or render as a document is served as plain text
// or raw bytes (PROTOCOL 7). Everything not on the list is `application/octet-stream`.

import { wellFormed } from '../lib/names'

const PLAIN = /^(application\/json|application\/pdf|application\/zip|text\/csv)$/
const MEDIA = /^(image\/(jpeg|png|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|video\/(mp4|webm|ogg|quicktime|x-matroska|3gpp)|audio\/(mpeg|mp4|aac|flac|x-flac|wav|x-wav|wave|ogg|opus|webm|x-m4a|aiff|x-aiff))$/

export function safeContentType(type: string, destination: RequestDestination | '' = ''): string {
  const t = type.split(';')[0]!.trim().toLowerCase()
  if (MEDIA.test(t) || PLAIN.test(t)) return t
  // An SVG is a picture only inside <img>: the page cannot run its scripts there. Opened on its own it is just bytes.
  if (t === 'image/svg+xml' && destination === 'image') return t
  // Text of any kind (html, xml, javascript, css, markdown...) is shown as plain text.
  if (t.startsWith('text/') || t === 'application/xml' || t === 'application/javascript') return 'text/plain; charset=utf-8'
  return 'application/octet-stream'
}

/** A file name safe for a header: no path parts, no quotes, no control characters. */
export function safeFileName(name: string): string {
  const cleaned = [...wellFormed(name)]
    .filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
    .join('')
    .replace(/[\\/"]/g, '_')
    .trim()
  return cleaned.slice(0, 180) || 'file'
}

export function contentDisposition(kind: 'attachment' | 'inline', name: string): string {
  const safe = safeFileName(name)
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_')
  const star = encodeURIComponent(safe).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${star}`
}
