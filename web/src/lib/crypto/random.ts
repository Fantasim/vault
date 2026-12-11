import { IV_LEN } from './constants'

/** A Uint8Array backed by a plain ArrayBuffer: what WebCrypto's types accept. */
export type Bytes = Uint8Array<ArrayBuffer>

export function randomBytes(n: number): Bytes {
  const out = new Uint8Array(n)
  crypto.getRandomValues(out)
  return out
}

type IvSource = () => Bytes
let ivSource: IvSource | null = null

/**
 * Tests only: make IVs predictable so locked output can be frozen as a known answer. In a production build
 * `import.meta.env.MODE` is a constant that is not "test", so the body below is removed and nothing can set a source.
 */
export function __setIvSourceForTests(src: IvSource | null): void {
  if (import.meta.env.MODE !== 'test') return
  ivSource = src
}

export function newIv(): Bytes {
  if (import.meta.env.MODE === 'test' && ivSource) {
    const iv = ivSource()
    if (iv.length !== IV_LEN) throw new Error('test IV has the wrong length')
    return iv
  }
  return randomBytes(IV_LEN)
}

export function concat(...parts: Uint8Array[]): Bytes {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/**
 * Copy into a plain ArrayBuffer-backed array (what WebCrypto's types want). `ArrayBuffer.isView` rather than
 * `instanceof`: an ArrayBuffer from another realm (a test DOM, a frame) would otherwise be read as an empty array.
 */
export function toBytes(x: Uint8Array | ArrayBuffer): Bytes {
  const src = ArrayBuffer.isView(x) ? x : new Uint8Array(x)
  const out = new Uint8Array(src.length)
  out.set(src)
  return out
}

/**
 * The same bytes typed for WebCrypto, without a copy when they already sit in a plain ArrayBuffer (WebCrypto copies its
 * input itself). For the 4 MiB chunk paths, where `toBytes` would copy every chunk once more for nothing.
 */
export function asBytes(x: Uint8Array): Bytes {
  return x.buffer instanceof ArrayBuffer ? (x as Bytes) : toBytes(x)
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!
  return d === 0
}
