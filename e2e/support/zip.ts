// A small ZIP reader for the tests: stored and deflated entries, with ZIP64 (Vault writes every download as ZIP64).
import { inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  data: Buffer
}

const big = (v: bigint) => Number(v)

export function readZip(buf: Buffer): ZipEntry[] {
  // the last end-of-central-directory record
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip: no end of central directory')
  let count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || off === 0xffffffff) {
    // ZIP64: the locator sits right before the record, and points at the ZIP64 record
    const loc = eocd - 20
    if (buf.readUInt32LE(loc) !== 0x07064b50) throw new Error('zip64 locator missing')
    const rec = big(buf.readBigUInt64LE(loc + 8))
    if (buf.readUInt32LE(rec) !== 0x06064b50) throw new Error('zip64 end record missing')
    count = big(buf.readBigUInt64LE(rec + 32))
    off = big(buf.readBigUInt64LE(rec + 48))
  }
  const out: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bad central directory entry')
    const method = buf.readUInt16LE(off + 10)
    let csize = buf.readUInt32LE(off + 20)
    const usize = buf.readUInt32LE(off + 24)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    let local = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    // ZIP64 extra field (id 1): the values that did not fit, in the order uncompressed, compressed, offset
    const extra = buf.subarray(off + 46 + nameLen, off + 46 + nameLen + extraLen)
    for (let p = 0; p + 4 <= extra.length; ) {
      const id = extra.readUInt16LE(p)
      const len = extra.readUInt16LE(p + 2)
      if (id === 1) {
        let q = p + 4
        if (usize === 0xffffffff) q += 8
        if (csize === 0xffffffff) {
          csize = big(extra.readBigUInt64LE(q))
          q += 8
        }
        if (local === 0xffffffff) local = big(extra.readBigUInt64LE(q))
      }
      p += 4 + len
    }
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header')
    const lName = buf.readUInt16LE(local + 26)
    const lExtra = buf.readUInt16LE(local + 28)
    const start = local + 30 + lName + lExtra
    const raw = buf.subarray(start, start + csize)
    if (method !== 0 && method !== 8) throw new Error(`zip method ${method} not supported by the test reader`)
    out.push({ name, data: method === 0 ? Buffer.from(raw) : inflateRawSync(raw) })
    off += 46 + nameLen + extraLen + commentLen
  }
  return out
}
