// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { b64u } from './b64u'
import { CS, OVERHEAD, chunkCount, ctChunkLen, plainChunkLen, sizeCt } from './constants'
import {
  decryptChunk,
  decryptFileKey,
  decryptFolderName,
  decryptMeta,
  decryptThumb,
  encryptChunk,
  encryptFileKey,
  encryptFolderName,
  encryptMeta,
  encryptThumb,
  importFileKey,
  newFileKeyBytes,
  pad64,
} from './format'
import { keysFromMaster } from './account'
import { randomBytes } from './random'

const ID_A = 'AAAAAAAAAAAAAAAAAAAAAA'
const ID_B = 'BBBBBBBBBBBBBBBBBBBBBB'

async function setup() {
  const keys = await keysFromMaster(randomBytes(32))
  const fileKey = await importFileKey(newFileKeyBytes())
  return { ...keys, fileKey }
}

describe('sizes', () => {
  test('chunk counts and locked sizes at the boundaries', () => {
    expect(chunkCount(0)).toBe(1)
    expect(chunkCount(1)).toBe(1)
    expect(chunkCount(CS)).toBe(1)
    expect(chunkCount(CS + 1)).toBe(2)
    expect(chunkCount(2 * CS)).toBe(2)
    expect(sizeCt(0)).toBe(28)
    expect(sizeCt(CS)).toBe(CS + 28)
    expect(sizeCt(CS + 1)).toBe(CS + 1 + 56)
    expect(plainChunkLen(0, CS + 1)).toBe(CS)
    expect(plainChunkLen(1, CS + 1)).toBe(1)
    expect(plainChunkLen(0, 0)).toBe(0)
    expect(ctChunkLen(1, CS + 1)).toBe(1 + OVERHEAD)
    expect(() => plainChunkLen(1, CS)).toThrow(RangeError)
    expect(() => plainChunkLen(-1, CS)).toThrow(RangeError)
  })

  test('a 20 GB file has 5120 chunks', () => {
    expect(chunkCount(20 * 1024 ** 3)).toBe(5120)
  })
})

describe('pad64', () => {
  test('multiples of 64, at least 64, padding is spaces', () => {
    for (const n of [0, 1, 63, 64, 65, 127, 128, 500]) {
      const out = pad64(new Uint8Array(n).fill(0x41))
      expect(out.length % 64).toBe(0)
      expect(out.length).toBeGreaterThanOrEqual(64)
      expect(out.length).toBeGreaterThanOrEqual(n)
      expect([...out.subarray(n)].every((b) => b === 0x20)).toBe(true)
    }
  })
})

describe('meta, names, keys', () => {
  test('meta round trip with every field and unicode', async () => {
    const { metaKey } = await setup()
    const meta = {
      name: 'Été à la plage – 日本語 🌊.jpg',
      type: 'image/jpeg',
      size: 4_400_000,
      mtime: 1_752_500_000_000,
      taken: 1_752_480_000_000,
      w: 4032,
      h: 3024,
      dur: 0,
      smaller: true,
    }
    const sealed = await encryptMeta(metaKey, meta, ID_A)
    expect(await decryptMeta(metaKey, sealed, ID_A)).toEqual(meta)
    expect(b64u.decode(sealed).length % 64).toBe(28) // iv + tag + padded text
  })

  test('meta of two different names has the same length when they pad to the same block', async () => {
    const { metaKey } = await setup()
    const a = b64u.decode(await encryptMeta(metaKey, { name: 'a.txt', type: 't', size: 1 }, ID_A))
    const b = b64u.decode(await encryptMeta(metaKey, { name: 'abcdefghijkl.txt', type: 't', size: 1 }, ID_A))
    expect(a.length).toBe(b.length)
  })

  test('meta cannot be moved to another file or used as a folder name', async () => {
    const { metaKey } = await setup()
    const sealed = await encryptMeta(metaKey, { name: 'x', type: '', size: 0 }, ID_A)
    await expect(decryptMeta(metaKey, sealed, ID_B)).rejects.toMatchObject({ code: 'corrupt' })
    await expect(decryptFolderName(metaKey, sealed, ID_A)).rejects.toMatchObject({ code: 'corrupt' })
  })

  test('folder names round trip, trailing padding removed', async () => {
    const { metaKey } = await setup()
    for (const name of ['Summer 2026', 'é', 'x'.repeat(200), '日本']) {
      expect(await decryptFolderName(metaKey, await encryptFolderName(metaKey, name, ID_A), ID_A)).toBe(name)
    }
  })

  test('file key wrap round trip, bound to the file id, result non-extractable', async () => {
    const { metaKey } = await setup()
    const raw = newFileKeyBytes()
    const wrap = await encryptFileKey(metaKey, raw, ID_A)
    const key = await decryptFileKey(metaKey, wrap, ID_A)
    expect(key.extractable).toBe(false)
    // the unwrapped key opens what the original key locked
    const original = await importFileKey(raw)
    const sealed = await encryptChunk(original, new TextEncoder().encode('same key'), ID_A, 0, 1)
    expect(new TextDecoder().decode(await decryptChunk(key, sealed, ID_A, 0, 1))).toBe('same key')
    await expect(decryptFileKey(metaKey, wrap, ID_B)).rejects.toMatchObject({ code: 'corrupt' })
  })
})

describe('chunks', () => {
  test('round trip for sizes around the boundaries', async () => {
    const { fileKey } = await setup()
    for (const size of [0, 1, 1000, CS - 1, CS]) {
      const plain = randomBytes(Math.min(size, 65536)).slice(0, size)
      const body = size > plain.length ? new Uint8Array(size).fill(7) : plain
      const sealed = await encryptChunk(fileKey, body, ID_A, 0, 1)
      expect(sealed.length).toBe(size + OVERHEAD)
      const back = await decryptChunk(fileKey, sealed, ID_A, 0, 1)
      expect(back.length).toBe(size)
      expect(Buffer.compare(Buffer.from(back), Buffer.from(body))).toBe(0)
    }
  })

  test('more than 4 MiB in one chunk is refused', async () => {
    const { fileKey } = await setup()
    await expect(encryptChunk(fileKey, new Uint8Array(CS + 1), ID_A, 0, 1)).rejects.toThrow(RangeError)
  })

  test('every chunk gets its own random IV', async () => {
    const { fileKey } = await setup()
    const a = await encryptChunk(fileKey, new Uint8Array(10), ID_A, 0, 2)
    const b = await encryptChunk(fileKey, new Uint8Array(10), ID_A, 0, 2)
    expect(Buffer.compare(Buffer.from(a.subarray(0, 12)), Buffer.from(b.subarray(0, 12)))).not.toBe(0)
  })

  test('tampering is detected: flipped bit anywhere', async () => {
    const { fileKey } = await setup()
    const sealed = await encryptChunk(fileKey, new TextEncoder().encode('secret data here'), ID_A, 0, 1)
    for (const pos of [0, 5, 12, 20, sealed.length - 1]) {
      const bad = sealed.slice()
      bad[pos] = bad[pos]! ^ 0x01
      await expect(decryptChunk(fileKey, bad, ID_A, 0, 1)).rejects.toMatchObject({ code: 'corrupt' })
    }
  })

  test('a truncated chunk or one shorter than the overhead is detected', async () => {
    const { fileKey } = await setup()
    const sealed = await encryptChunk(fileKey, new TextEncoder().encode('secret data here'), ID_A, 0, 1)
    await expect(decryptChunk(fileKey, sealed.subarray(0, sealed.length - 1), ID_A, 0, 1)).rejects.toMatchObject({ code: 'corrupt' })
    await expect(decryptChunk(fileKey, new Uint8Array(10), ID_A, 0, 1)).rejects.toMatchObject({ code: 'corrupt' })
  })

  test('chunks cannot be swapped between files, reordered, or have their count changed', async () => {
    const { fileKey } = await setup()
    const c0 = await encryptChunk(fileKey, new TextEncoder().encode('first'), ID_A, 0, 3)
    const c1 = await encryptChunk(fileKey, new TextEncoder().encode('second'), ID_A, 1, 3)
    await expect(decryptChunk(fileKey, c0, ID_B, 0, 3)).rejects.toMatchObject({ code: 'corrupt' }) // other file
    await expect(decryptChunk(fileKey, c0, ID_A, 1, 3)).rejects.toMatchObject({ code: 'corrupt' }) // reordered
    await expect(decryptChunk(fileKey, c1, ID_A, 0, 3)).rejects.toMatchObject({ code: 'corrupt' })
    // "the last chunk was dropped": a reader that now believes the file has 2 chunks cannot open chunk 1 of 3
    await expect(decryptChunk(fileKey, c1, ID_A, 1, 2)).rejects.toMatchObject({ code: 'corrupt' })
    // the right place still works
    expect(new TextDecoder().decode(await decryptChunk(fileKey, c1, ID_A, 1, 3))).toBe('second')
  })

  test('a chunk under another file key does not open', async () => {
    const a = await setup()
    const b = await setup()
    const sealed = await encryptChunk(a.fileKey, new Uint8Array(5), ID_A, 0, 1)
    await expect(decryptChunk(b.fileKey, sealed, ID_A, 0, 1)).rejects.toMatchObject({ code: 'corrupt' })
  })
})

describe('thumbnails', () => {
  test('round trip, bound to the file, not interchangeable with a chunk', async () => {
    const { fileKey } = await setup()
    const image = randomBytes(5000)
    const sealed = await encryptThumb(fileKey, image, ID_A)
    expect(Buffer.compare(Buffer.from(await decryptThumb(fileKey, sealed, ID_A)), Buffer.from(image))).toBe(0)
    await expect(decryptThumb(fileKey, sealed, ID_B)).rejects.toMatchObject({ code: 'corrupt' })
    await expect(decryptChunk(fileKey, sealed, ID_A, 0, 1)).rejects.toMatchObject({ code: 'corrupt' })
  })
})
