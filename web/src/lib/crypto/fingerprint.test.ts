// @vitest-environment node
import { createHash, createHmac } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { b64u } from './b64u'
import { CS } from './constants'
import { fingerprint, uint64be } from './fingerprint'
import { keysFromMaster } from './account'
import { randomBytes } from './random'

function pattern(size: number, seed = 1): Uint8Array {
  const out = new Uint8Array(size)
  let x = seed
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x >> 16
  }
  return out
}

// reference: the same formula with Node's crypto, from the raw HMAC key
async function reference(master: Uint8Array<ArrayBuffer>, data: Uint8Array): Promise<string> {
  const ikm = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits'])
  const keyBits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-512', salt: new Uint8Array(0), info: new TextEncoder().encode('vault/v1/fp') },
      ikm,
      256,
    ),
  )
  const hashes: Buffer[] = []
  const n = Math.max(1, Math.ceil(data.length / CS))
  for (let i = 0; i < n; i++) hashes.push(createHash('sha256').update(data.subarray(i * CS, (i + 1) * CS)).digest())
  const mac = createHmac('sha512', keyBits)
    .update(Buffer.concat([Buffer.from('vault/v1/fp|'), uint64be(data.length), ...hashes]))
    .digest()
  return b64u.encode(mac)
}

describe('fingerprint', () => {
  test('matches an independent implementation at the chunk boundaries', async () => {
    const master = randomBytes(32)
    const { fpKey } = await keysFromMaster(master)
    for (const size of [0, 1, 1000, CS - 1, CS, CS + 1, 2 * CS + 17]) {
      const data = pattern(size, size + 1)
      expect(await fingerprint(fpKey, new Blob([data as BlobPart]))).toBe(await reference(master, data))
    }
  })

  test('same content gives the same fingerprint whatever the file is called; different content or key does not', async () => {
    const a = await keysFromMaster(randomBytes(32))
    const b = await keysFromMaster(randomBytes(32))
    const data = pattern(5000)
    const f1 = new File([data as BlobPart], 'IMG_1.jpg')
    const f2 = new File([data as BlobPart], 'holiday.jpg')
    expect(await fingerprint(a.fpKey, f1)).toBe(await fingerprint(a.fpKey, f2))
    expect(await fingerprint(b.fpKey, f1)).not.toBe(await fingerprint(a.fpKey, f1))
    const other = pattern(5000, 99)
    expect(await fingerprint(a.fpKey, new Blob([other as BlobPart]))).not.toBe(await fingerprint(a.fpKey, f1))
  })

  test('size is part of the fingerprint (a file and itself plus a zero byte differ)', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const a = new Uint8Array([1, 2, 3])
    const b = new Uint8Array([1, 2, 3, 0])
    expect(await fingerprint(fpKey, new Blob([a as BlobPart]))).not.toBe(await fingerprint(fpKey, new Blob([b as BlobPart])))
  })

  test('reports progress and can be cancelled', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const file = new Blob([pattern(2 * CS + 5) as BlobPart])
    const seen: number[] = []
    await fingerprint(fpKey, file, { onProgress: (done, total) => seen.push(done / total) })
    expect(seen).toHaveLength(3)
    expect(seen[2]).toBe(1)
    expect(seen).toEqual([...seen].sort((x, y) => x - y))

    const ctl = new AbortController()
    ctl.abort()
    await expect(fingerprint(fpKey, file, { signal: ctl.signal })).rejects.toThrow()
  })

  test('is a base64url of 64 bytes', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const fp = await fingerprint(fpKey, new Blob(['x']))
    expect(b64u.decode(fp)).toHaveLength(64)
    expect(fp).toMatch(/^[A-Za-z0-9_-]{86}$/)
  })
})
