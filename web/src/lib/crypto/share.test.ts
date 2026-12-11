// @vitest-environment node
// PROTOCOL 4.6: sharing by link. Known answers are in kat.test.ts; here the round trips, everything that must refuse,
// and the key discipline (what is extractable, what is wiped).
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { __testing, createAccount } from './account'
import { b64u } from './b64u'
import { decryptChunk, decryptFileKey, encryptChunk, encryptFileKey, encryptMeta, importFileKey } from './format'
import {
  __shareTesting,
  SHARE_SECRET_LEN,
  createShareKeys,
  openOwnerWrap,
  openShareFileKey,
  openShareLink,
  openShareMeta,
  openShareTitle,
  parseShareFragment,
  sealShareMeta,
  sealShareTitle,
  wrapFileKeyForShare,
} from './share'

beforeAll(() => {
  __testing.setIterations(1000)
  __shareTesting.setIterations(1000)
})
afterAll(() => {
  __testing.setIterations(null)
  __shareTesting.setIterations(null)
})
afterEach(() => vi.restoreAllMocks())

const S1 = 'SSSSSSSSSSSSSSSSSSSSSA'
const S2 = 'TTTTTTTTTTTTTTTTTTTTTA'
const F1 = 'AAAAAAAAAAAAAAAAAAAAAA'
const F2 = 'BBBBBBBBBBBBBBBBBBBBBA'
const enc = new TextEncoder()

async function member() {
  const acc = await createAccount('marie', 'otter lantern pickle orbit fjord')
  const fileKeyRaw = crypto.getRandomValues(new Uint8Array(32))
  const keyWrap = await encryptFileKey(acc.keys.metaKey, fileKeyRaw, F1)
  const keyWrap2 = await encryptFileKey(acc.keys.metaKey, crypto.getRandomValues(new Uint8Array(32)), F2)
  return { metaKey: acc.keys.metaKey, fileKeyRaw, keyWrap, keyWrap2 }
}

function flip(v: string, i: number): string {
  const b = b64u.decode(v)
  b[i] = b[i]! ^ 1
  return b64u.encode(b)
}

const corrupt = { code: 'corrupt' }

describe('a shared link, end to end', () => {
  test('the member makes the link; the visitor opens the file with it and reads its chunks', async () => {
    const m = await member()
    const link = await createShareKeys(m.metaKey, S1)
    expect(b64u.decode(link.secret)).toHaveLength(SHARE_SECRET_LEN)
    expect(link.salt).toBeUndefined()
    expect(link.keys.shareKey.extractable).toBe(false)
    const keyWrapS = await wrapFileKeyForShare(m.metaKey, m.keyWrap, F1, link.keys.shareKey, S1)
    const metaS = await sealShareMeta(link.keys.shareKey, { name: 'Plage.jpg', type: 'image/jpeg', size: 5, path: ['Été'] }, S1, F1)
    const titleS = await sealShareTitle(link.keys.shareKey, 'Été', S1)

    // The visitor: only the text after the # of the link.
    const sk = parseShareFragment('#' + link.secret)!
    const visitor = await openShareLink(sk)
    expect(visitor.auth).toBe(link.keys.auth)
    expect(await openShareTitle(visitor.shareKey, titleS, S1)).toBe('Été')
    expect(await openShareMeta(visitor.shareKey, metaS, S1, F1)).toEqual({ name: 'Plage.jpg', type: 'image/jpeg', size: 5, path: ['Été'] })
    const fileKey = await openShareFileKey(visitor.shareKey, keyWrapS, S1, F1)
    expect(fileKey.extractable).toBe(false)
    const chunk = await encryptChunk(await importFileKey(m.fileKeyRaw), enc.encode('hello'), F1, 0, 1)
    expect(new TextDecoder().decode(await decryptChunk(fileKey, chunk, F1, 0, 1))).toBe('hello')
  })

  test('with a password: the right one opens, a wrong one gives another proof and opens nothing', async () => {
    const m = await member()
    const link = await createShareKeys(m.metaKey, S1, 'a second lock')
    expect(b64u.decode(link.salt!)).toHaveLength(16)
    expect(b64u.decode(link.ownerWrap)).toHaveLength(12 + 64 + 16)
    const keyWrapS = await wrapFileKeyForShare(m.metaKey, m.keyWrap, F1, link.keys.shareKey, S1)
    const sk = b64u.decode(link.secret)
    const right = await openShareLink(sk, { password: 'a second lock', salt: link.salt! })
    expect(right.auth).toBe(link.keys.auth)
    await expect(openShareFileKey(right.shareKey, keyWrapS, S1, F1)).resolves.toBeDefined()
    for (const wrong of ['a second lock ', 'A second lock', '']) {
      const w = await openShareLink(sk, { password: wrong, salt: link.salt! })
      expect(w.auth).not.toBe(link.keys.auth)
      await expect(openShareFileKey(w.shareKey, keyWrapS, S1, F1)).rejects.toMatchObject(corrupt)
    }
    // Without the password at all, and with the link alone: nothing.
    const none = await openShareLink(sk)
    expect(none.auth).not.toBe(link.keys.auth)
    await expect(openShareFileKey(none.shareKey, keyWrapS, S1, F1)).rejects.toMatchObject(corrupt)
    // A salt that is not 16 bytes, or not one canonical spelling, is refused before stretching anything.
    await expect(openShareLink(sk, { password: 'a second lock', salt: 'AAAA' })).rejects.toMatchObject({ code: 'bad_kdf' })
    await expect(openShareLink(sk, { password: 'a second lock', salt: '!!' })).rejects.toMatchObject({ code: 'bad_kdf' })
  })

  test('any of the member\'s devices shows the same link again and seals rows the visitor opens', async () => {
    const m = await member()
    const link = await createShareKeys(m.metaKey, S1, 'second lock')
    const again = await openOwnerWrap(m.metaKey, link.ownerWrap, S1)
    expect(again.secret).toBe(link.secret)
    expect(again.keys.auth).toBe(link.keys.auth)
    const later = await wrapFileKeyForShare(m.metaKey, m.keyWrap2, F2, again.keys.shareKey, S1)
    const visitor = await openShareLink(b64u.decode(link.secret), { password: 'second lock', salt: link.salt! })
    await expect(openShareFileKey(visitor.shareKey, later, S1, F2)).resolves.toBeDefined()
    // owner_wrap is bound to its share id, and only the member's metaKey opens it.
    await expect(openOwnerWrap(m.metaKey, link.ownerWrap, S2)).rejects.toMatchObject(corrupt)
    const other = await member()
    await expect(openOwnerWrap(other.metaKey, link.ownerWrap, S1)).rejects.toMatchObject(corrupt)
  })

  test('nothing the server receives holds the secret, the password or a key', async () => {
    const m = await member()
    const link = await createShareKeys(m.metaKey, S1, 'second lock')
    const sent = JSON.stringify({ id: S1, auth: link.keys.auth, salt: link.salt, owner_wrap: link.ownerWrap })
    expect(sent).not.toContain(link.secret)
    expect(sent).not.toContain('second lock')
    expect(link.keys.auth).not.toBe(link.secret)
    expect(b64u.encode(b64u.decode(link.ownerWrap).subarray(12, 44))).not.toBe(link.secret)
    // Two links of the same file share nothing.
    const two = await createShareKeys(m.metaKey, S2)
    expect(two.secret).not.toBe(link.secret)
    expect(two.keys.auth).not.toBe(link.keys.auth)
  })
})

describe('every sealed piece is bound to its share and its file', () => {
  async function setup() {
    const m = await member()
    const a = await createShareKeys(m.metaKey, S1)
    const b = await createShareKeys(m.metaKey, S2)
    const wrapA1 = await wrapFileKeyForShare(m.metaKey, m.keyWrap, F1, a.keys.shareKey, S1)
    const wrapA2 = await wrapFileKeyForShare(m.metaKey, m.keyWrap2, F2, a.keys.shareKey, S1)
    const wrapB1 = await wrapFileKeyForShare(m.metaKey, m.keyWrap, F1, b.keys.shareKey, S2)
    const metaA1 = await sealShareMeta(a.keys.shareKey, { name: 'one', type: '', size: 1 }, S1, F1)
    const titleA = await sealShareTitle(a.keys.shareKey, 'Holiday', S1)
    return { m, a, b, wrapA1, wrapA2, wrapB1, metaA1, titleA }
  }

  test('swapped between files, between shares, or opened under the wrong id: refused', async () => {
    const { a, b, wrapA1, wrapA2, wrapB1, metaA1, titleA } = await setup()
    const k = a.keys.shareKey
    // the right ones
    await expect(openShareFileKey(k, wrapA1, S1, F1)).resolves.toBeDefined()
    await expect(openShareFileKey(k, wrapA2, S1, F2)).resolves.toBeDefined()
    // between files of one share
    await expect(openShareFileKey(k, wrapA2, S1, F1)).rejects.toMatchObject(corrupt)
    await expect(openShareFileKey(k, wrapA1, S1, F2)).rejects.toMatchObject(corrupt)
    await expect(openShareMeta(k, metaA1, S1, F2)).rejects.toMatchObject(corrupt)
    // between shares (the same file wrapped for share B, opened as share A, with either key)
    await expect(openShareFileKey(k, wrapB1, S1, F1)).rejects.toMatchObject(corrupt)
    await expect(openShareFileKey(b.keys.shareKey, wrapA1, S2, F1)).rejects.toMatchObject(corrupt)
    await expect(openShareFileKey(b.keys.shareKey, wrapA1, S1, F1)).rejects.toMatchObject(corrupt)
    await expect(openShareMeta(k, metaA1, S2, F1)).rejects.toMatchObject(corrupt)
    await expect(openShareTitle(k, titleA, S2)).rejects.toMatchObject(corrupt)
    await expect(openShareTitle(b.keys.shareKey, titleA, S1)).rejects.toMatchObject(corrupt)
    // pieces of one kind used as another (a title as a file's details, a details as a key)
    await expect(openShareMeta(k, titleA, S1, F1)).rejects.toMatchObject(corrupt)
    await expect(openShareFileKey(k, metaA1, S1, F1)).rejects.toMatchObject(corrupt)
  })

  test('any flipped bit is refused', async () => {
    const { a, wrapA1, metaA1, titleA } = await setup()
    const k = a.keys.shareKey
    for (const [v, open] of [
      [wrapA1, (x: string) => openShareFileKey(k, x, S1, F1)],
      [metaA1, (x: string) => openShareMeta(k, x, S1, F1)],
      [titleA, (x: string) => openShareTitle(k, x, S1)],
    ] as const) {
      const len = b64u.decode(v).length
      for (const i of [0, 11, 12, 20, len - 17, len - 1]) {
        await expect(open(flip(v, i)), `byte ${i}`).rejects.toMatchObject(corrupt)
      }
    }
  })

  test('a flipped bit in owner_wrap, a damaged or truncated piece, and garbage: refused, never a crash', async () => {
    const { m, a, wrapA1 } = await setup()
    const len = b64u.decode(a.ownerWrap).length
    for (const i of [0, 12, 40, len - 1]) {
      await expect(openOwnerWrap(m.metaKey, flip(a.ownerWrap, i), S1)).rejects.toMatchObject(corrupt)
    }
    const k = a.keys.shareKey
    for (const bad of ['', '!!', 'AAAA', wrapA1.slice(0, 40), wrapA1 + 'AA']) {
      await expect(openShareFileKey(k, bad, S1, F1)).rejects.toMatchObject(corrupt)
      await expect(openShareMeta(k, bad, S1, F1)).rejects.toMatchObject(corrupt)
      await expect(openShareTitle(k, bad, S1)).rejects.toMatchObject(corrupt)
    }
    // A key_wrap_s that opens but holds something other than a 32-byte key.
    const { seal, aad } = await import('./format')
    const short = b64u.encode(await seal(k, new Uint8Array(16), aad('share-fkey', S1, F1)))
    await expect(openShareFileKey(k, short, S1, F1)).rejects.toMatchObject(corrupt)
    // Details that open but are not a file's (no name, a path that is not a list of words).
    const notMeta = await sealShareMeta(k, { type: 'x' } as never, S1, F1)
    await expect(openShareMeta(k, notMeta, S1, F1)).rejects.toMatchObject(corrupt)
    const badPath = await sealShareMeta(k, { name: 'a', type: '', size: 1, path: [1] } as never, S1, F1)
    await expect(openShareMeta(k, badPath, S1, F1)).rejects.toMatchObject(corrupt)
    // The member's own key_wrap is not a key_wrap_s (and the other way round).
    const own = await member()
    await expect(openShareFileKey(k, own.keyWrap, S1, F1)).rejects.toMatchObject(corrupt)
    await expect(decryptFileKey(m.metaKey, wrapA1, F1)).rejects.toMatchObject(corrupt)
    // A key_wrap of another member cannot be wrapped for a share.
    await expect(wrapFileKeyForShare(m.metaKey, own.keyWrap, F1, k, S1)).rejects.toMatchObject(corrupt)
  })
})

describe('key discipline', () => {
  test('the member\'s file key stays non-extractable; its raw bytes exist only inside the wrapping and are wiped', async () => {
    const m = await member()
    const link = await createShareKeys(m.metaKey, S1)
    expect((await decryptFileKey(m.metaKey, m.keyWrap, F1)).extractable).toBe(false)
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    const plains: Uint8Array[] = []
    vi.spyOn(crypto.subtle, 'decrypt').mockImplementation(async (...args: Parameters<SubtleCrypto['decrypt']>) => {
      const out = await decrypt(...args)
      plains.push(new Uint8Array(out))
      return out
    })
    const wrapped = await wrapFileKeyForShare(m.metaKey, m.keyWrap, F1, link.keys.shareKey, S1)
    expect(plains).toHaveLength(1)
    expect(plains[0]!.every((b) => b === 0)).toBe(true) // the raw file key was wiped
    await openShareFileKey(link.keys.shareKey, wrapped, S1, F1)
    expect(plains).toHaveLength(2)
    expect(plains[1]!.every((b) => b === 0)).toBe(true)
    await openOwnerWrap(m.metaKey, link.ownerWrap, S1)
    expect(plains).toHaveLength(3)
    expect(plains[2]!.every((b) => b === 0)).toBe(true) // ikm wiped
  })

  test('the secret and the stretched password are wiped once the keys exist', async () => {
    const m = await member()
    const made: Uint8Array[] = []
    const real = crypto.getRandomValues.bind(crypto)
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
      const out = real(a as never) as T
      if (a instanceof Uint8Array && a.length === SHARE_SECRET_LEN) made.push(a)
      return out
    })
    const derive = crypto.subtle.deriveBits.bind(crypto.subtle)
    const stretched: Uint8Array[] = []
    vi.spyOn(crypto.subtle, 'deriveBits').mockImplementation(async (...args: Parameters<SubtleCrypto['deriveBits']>) => {
      const out = await derive(...args)
      if ((args[0] as { name: string }).name === 'PBKDF2') stretched.push(new Uint8Array(out))
      return out
    })
    const link = await createShareKeys(m.metaKey, S1, 'second lock')
    expect(made).toHaveLength(1)
    expect(made[0]!.every((b) => b === 0)).toBe(true)
    expect(link.secret).toHaveLength(43)
    expect(stretched).toHaveLength(1)
    expect(stretched[0]!.every((b) => b === 0)).toBe(true)
    // The visitor's copy of the secret is left as it was (the page owns it); what was made from it is wiped.
    const sk = b64u.decode(link.secret)
    await openShareLink(sk, { password: 'second lock', salt: link.salt! })
    expect(b64u.encode(sk)).toBe(link.secret)
    expect(stretched).toHaveLength(2)
    expect(stretched[1]!.every((b) => b === 0)).toBe(true)
  })
})

describe('the link\'s fragment', () => {
  test('exactly 32 bytes in the one canonical spelling, nothing else', async () => {
    const m = await member()
    const { secret } = await createShareKeys(m.metaKey, S1)
    expect(b64u.encode(parseShareFragment('#' + secret)!)).toBe(secret)
    for (const bad of ['', '#', secret, '#' + secret + 'A', '#' + secret.slice(1), '#device=' + secret, '#join=ABC', '#' + secret.slice(0, 42) + '*']) {
      expect(parseShareFragment(bad), bad).toBeNull()
    }
    // The last character carries 4 spare bits: another letter that decodes to the same bytes is not the link.
    const last = secret[42]!
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const idx = alphabet.indexOf(last)
    const alt = alphabet[(idx & ~3) | ((idx + 1) & 3)]!
    expect(parseShareFragment('#' + secret.slice(0, 42) + alt)).toBeNull()
  })

  test('details of a file made smaller, with a date taken, come back as they were', async () => {
    const m = await member()
    const { keys } = await createShareKeys(m.metaKey, S1)
    const meta = { name: 'IMG_0001.HEIC', type: 'image/heic', size: 4_000_000, taken: 1_700_000_000_000, w: 4032, h: 3024, smaller: true }
    expect(await openShareMeta(keys.shareKey, await sealShareMeta(keys.shareKey, meta, S1, F1), S1, F1)).toEqual(meta)
    // The member's own meta (sealed under metaKey) is not a meta_s.
    const own = await encryptMeta(m.metaKey, meta, F1)
    await expect(openShareMeta(keys.shareKey, own, S1, F1)).rejects.toMatchObject(corrupt)
  })
})
