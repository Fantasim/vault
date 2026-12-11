// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { keysFromMaster } from '../crypto/account'
import { CS, MAX_FILE, OVERHEAD, chunkCount, sizeCt } from '../crypto/constants'
import { decryptChunk, decryptFileKey, encryptFileKey } from '../crypto/format'
import { randomBytes } from '../crypto/random'
import { ID_PATTERN, encryptedChunks, lockedBytes, newFileId, newFileKey, newFolderId, rangeToChunks } from './index'

function pattern(size: number): Uint8Array {
  const out = new Uint8Array(size)
  let x = 12345
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    out[i] = x >> 16
  }
  return out
}

describe('ids and keys', () => {
  test('ids are 22 url-safe characters and different each time', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newFileId()))
    expect(ids.size).toBe(200)
    for (const id of ids) expect(id).toMatch(ID_PATTERN)
    expect(newFolderId()).toMatch(ID_PATTERN)
  })

  test('a new file key is 32 raw bytes plus a non-extractable key that agrees', async () => {
    const { raw, key } = await newFileKey()
    expect(raw).toHaveLength(32)
    expect(key.extractable).toBe(false)
    const { metaKey } = await keysFromMaster(randomBytes(32))
    const id = newFileId()
    const wrap = await encryptFileKey(metaKey, raw, id)
    const again = await decryptFileKey(metaKey, wrap, id)
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, key, new Uint8Array([1, 2, 3]))
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, again, sealed)
    expect([...new Uint8Array(opened)]).toEqual([1, 2, 3])
  })
})

describe('rangeToChunks', () => {
  test('inside one chunk, across a boundary, whole file', () => {
    const size = 3 * CS - 10
    expect(rangeToChunks(5, 9, size)).toEqual([{ i: 0, from: 5, to: 10 }])
    expect(rangeToChunks(CS - 2, CS + 1, size)).toEqual([
      { i: 0, from: CS - 2, to: CS },
      { i: 1, from: 0, to: 2 },
    ])
    expect(rangeToChunks(0, size - 1, size)).toEqual([
      { i: 0, from: 0, to: CS },
      { i: 1, from: 0, to: CS },
      { i: 2, from: 0, to: CS - 10 },
    ])
  })

  test('one byte at each edge', () => {
    expect(rangeToChunks(0, 0, 1)).toEqual([{ i: 0, from: 0, to: 1 }])
    expect(rangeToChunks(CS - 1, CS - 1, 2 * CS)).toEqual([{ i: 0, from: CS - 1, to: CS }])
    expect(rangeToChunks(CS, CS, 2 * CS)).toEqual([{ i: 1, from: 0, to: 1 }])
  })

  test('rejects ranges outside the file', () => {
    expect(() => rangeToChunks(-1, 5, 10)).toThrow(RangeError)
    expect(() => rangeToChunks(5, 4, 10)).toThrow(RangeError)
    expect(() => rangeToChunks(0, 10, 10)).toThrow(RangeError)
    expect(() => rangeToChunks(0, 0, 0)).toThrow(RangeError)
    expect(() => rangeToChunks(1.5, 3, 10)).toThrow(RangeError)
    expect(() => rangeToChunks(0, 5, 10, 3)).toThrow(RangeError)
  })

  test('random ranges against a reference that walks every byte', () => {
    let seed = 42
    const rnd = (n: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed % n
    }
    for (let k = 0; k < 2000; k++) {
      const size = 1 + rnd(5 * CS)
      const start = rnd(size)
      const end = start + rnd(Math.min(size - start, 3 * CS))
      const spans = rangeToChunks(start, end, size)
      // reference: which chunk holds each boundary byte, and the covered length
      expect(spans[0]!.i).toBe(Math.floor(start / CS))
      expect(spans[spans.length - 1]!.i).toBe(Math.floor(end / CS))
      let covered = 0
      spans.forEach((s, idx) => {
        expect(s.from).toBeGreaterThanOrEqual(0)
        expect(s.to).toBeLessThanOrEqual(CS)
        expect(s.to).toBeGreaterThan(s.from)
        if (idx > 0) {
          expect(s.i).toBe(spans[idx - 1]!.i + 1)
          expect(s.from).toBe(0)
        }
        if (idx < spans.length - 1) expect(s.to).toBe(CS)
        covered += s.to - s.from
      })
      expect(covered).toBe(end - start + 1)
      expect(spans[0]!.i * CS + spans[0]!.from).toBe(start)
      const last = spans[spans.length - 1]!
      expect(last.i * CS + last.to - 1).toBe(end)
    }
  })
})

describe('encryptedChunks', () => {
  test('a 10 MiB file end to end: 3 chunks, right sizes, opens back to the same bytes', async () => {
    const size = 10 * 1024 * 1024
    const data = pattern(size)
    const { key } = await newFileKey()
    const id = newFileId()
    const n = chunkCount(size)
    expect(n).toBe(3)
    let total = 0
    const out: Uint8Array[] = []
    for await (const c of encryptedChunks(new Blob([data as BlobPart]), key, id)) {
      expect(c.n).toBe(3)
      total += c.length
      out[c.i] = await decryptChunk(key, lockedBytes(c), id, c.i, c.n)
    }
    expect(total).toBe(sizeCt(size))
    expect(out.map((o) => o.length)).toEqual([CS, CS, size - 2 * CS])
    expect(Buffer.compare(Buffer.concat(out), Buffer.from(data))).toBe(0)
  })

  test('empty file is one empty chunk; exactly 4 MiB is one; 4 MiB + 1 is two', async () => {
    const { key } = await newFileKey()
    const id = newFileId()
    for (const [size, chunks] of [
      [0, 1],
      [CS, 1],
      [CS + 1, 2],
    ] as const) {
      const got: number[] = []
      for await (const c of encryptedChunks(new Blob([new Uint8Array(size)]), key, id)) got.push(c.length)
      expect(got).toHaveLength(chunks)
      expect(got.reduce((a, b) => a + b, 0)).toBe(size + chunks * OVERHEAD)
    }
  })

  test('skips the chunks the server already has (resume)', async () => {
    const { key } = await newFileKey()
    const id = newFileId()
    const seen: number[] = []
    for await (const c of encryptedChunks(new Blob([new Uint8Array(3 * CS)]), key, id, { skip: new Set([0, 2]) })) seen.push(c.i)
    expect(seen).toEqual([1])
  })

  test('can be cancelled', async () => {
    const { key } = await newFileKey()
    const ctl = new AbortController()
    const it = encryptedChunks(new Blob([new Uint8Array(3 * CS)]), key, newFileId(), { signal: ctl.signal })
    await it.next()
    ctl.abort()
    await expect(it.next()).rejects.toThrow()
  })

  test('refuses a file over 20 GB without reading it', async () => {
    const { key } = await newFileKey()
    const huge = { size: MAX_FILE + 1, slice: () => { throw new Error('must not read') } } as unknown as Blob
    await expect((async () => { for await (const _ of encryptedChunks(huge, key, newFileId())) { /* */ } })()).rejects.toThrow(RangeError)
  })

  test('works through a File with a name too', async () => {
    const { key } = await newFileKey()
    const id = newFileId()
    const chunks: number[] = []
    for await (const c of encryptedChunks(new File([pattern(1000) as BlobPart], 'a.bin'), key, id)) chunks.push(c.length)
    expect(chunks).toEqual([1000 + OVERHEAD])
  })
})
