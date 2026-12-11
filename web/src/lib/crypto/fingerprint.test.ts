// @vitest-environment node
import { createHash, createHmac } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { b64u } from './b64u'
import { CS } from './constants'
import { fingerprint, uint64be } from './fingerprint'
import { createSlots, hashConcurrency } from './slots'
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

// A Blob that counts how many of its pieces are being read at once, and how many reads were ever started.
function watched(
  data: Uint8Array,
  opts: { delay?: number; onRead?: (index: number) => void; stats?: { active: number; peak: number; reads: number } } = {},
) {
  const stats = opts.stats ?? { active: 0, peak: 0, reads: 0 }
  const inner = new Blob([data as BlobPart])
  const blob = {
    size: inner.size,
    slice(start: number, end: number) {
      const index = Math.floor(start / CS)
      const part = inner.slice(start, end)
      return {
        arrayBuffer: async () => {
          stats.reads++
          stats.active++
          stats.peak = Math.max(stats.peak, stats.active)
          opts.onRead?.(index)
          try {
            // pieces take different times, so they finish out of order
            await new Promise((r) => setTimeout(r, opts.delay ?? (index % 3) * 4))
            return await part.arrayBuffer()
          } finally {
            stats.active--
          }
        },
      }
    },
  } as unknown as Blob
  return { blob, stats }
}

describe('fingerprint with several pieces at once', () => {
  test('equals the sequential reference for 0, 1 byte, one piece, one piece + 1 and many pieces', async () => {
    const master = randomBytes(32)
    const { fpKey } = await keysFromMaster(master)
    for (const size of [0, 1, CS, CS + 1, 9 * CS + 5]) {
      const data = pattern(size, size + 7)
      expect(await fingerprint(fpKey, new Blob([data as BlobPart]))).toBe(await reference(master, data))
      const { blob } = watched(data) // out-of-order completion must not change the order of the hashes
      expect(await fingerprint(fpKey, blob, { slots: createSlots(4) })).toBe(await reference(master, data))
    }
  })

  test('never holds more than N pieces: its own budget, a given one, or one shared by two fingerprints', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const data = pattern(10 * CS)
    const own = watched(data)
    await fingerprint(fpKey, own.blob)
    expect(own.stats.peak).toBeLessThanOrEqual(hashConcurrency())
    expect(own.stats.reads).toBe(10)

    const two = watched(data)
    await fingerprint(fpKey, two.blob, { slots: createSlots(2) })
    expect(two.stats.peak).toBe(2) // and it does use them

    const shared = createSlots(3)
    const together = { active: 0, peak: 0, reads: 0 }
    const a = watched(data, { stats: together })
    const b = watched(data, { stats: together })
    await Promise.all([fingerprint(fpKey, a.blob, { slots: shared }), fingerprint(fpKey, b.blob, { slots: shared })])
    expect(together.reads).toBe(20)
    expect(together.peak).toBe(3)
  })

  test('picks N from the cores, 2 to 4, and 3 when unknown', () => {
    expect(hashConcurrency(NaN)).toBe(3)
    expect(hashConcurrency(0)).toBe(3)
    expect(hashConcurrency(1)).toBe(2)
    expect(hashConcurrency(2)).toBe(2)
    expect(hashConcurrency(3)).toBe(3)
    expect(hashConcurrency(4)).toBe(4)
    expect(hashConcurrency(32)).toBe(4)
  })

  test('progress is in bytes, never goes back, never passes the size and ends at the size', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const size = 7 * CS + 123
    const { blob } = watched(pattern(size))
    const seen: number[] = []
    await fingerprint(fpKey, blob, {
      onProgress: (done, total) => {
        expect(total).toBe(size)
        seen.push(done)
      },
    })
    expect(seen).toHaveLength(8)
    expect(seen).toEqual([...seen].sort((x, y) => x - y))
    expect(Math.max(...seen)).toBe(size)
    expect(seen.at(-1)).toBe(size)
    expect(new Set(seen).size).toBe(seen.length)
  })

  test('abort in the middle rejects at once and no new piece is read afterwards', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const ctl = new AbortController()
    const { blob, stats } = watched(pattern(30 * CS), { delay: 15, onRead: (i) => i === 4 && ctl.abort() })
    const started = Date.now()
    await expect(fingerprint(fpKey, blob, { signal: ctl.signal, slots: createSlots(3) })).rejects.toThrow()
    expect(Date.now() - started).toBeLessThan(1000)
    await new Promise((r) => setTimeout(r, 120)) // the pieces already being read finish
    const after = stats.reads
    await new Promise((r) => setTimeout(r, 120))
    expect(stats.reads).toBe(after)
    expect(after).toBeLessThan(30)
    expect(after).toBeLessThanOrEqual(5 + 3)
  })

  test('already aborted: nothing is read', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const ctl = new AbortController()
    ctl.abort()
    const { blob, stats } = watched(pattern(3 * CS))
    await expect(fingerprint(fpKey, blob, { signal: ctl.signal })).rejects.toThrow()
    expect(stats.reads).toBe(0)
  })

  test('a failing read rejects with its error and stops reading', async () => {
    const { fpKey } = await keysFromMaster(randomBytes(32))
    const bad = {
      size: 20 * CS,
      slice: () => ({ arrayBuffer: async () => Promise.reject(new Error('disk gone')) }),
    } as unknown as Blob
    await expect(fingerprint(fpKey, bad)).rejects.toThrow('disk gone')
  })

  test('slots wake waiters in order and a waiter that aborts gives up its place', async () => {
    const slots = createSlots(1)
    const first = await slots.take()
    const ctl = new AbortController()
    const order: string[] = []
    const waiting = slots.take(ctl.signal).then(() => order.push('aborted-one'))
    const second = slots.take().then((release) => (order.push('second'), release))
    ctl.abort()
    await expect(waiting).rejects.toThrow()
    first()
    const release = await second
    expect(order).toEqual(['second'])
    release()
    release() // a second call does nothing
    await (await slots.take())()
  })
})
