// @vitest-environment node
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { __testing, changePassword, createAccount, foldUsername, startLogin } from './account'
import { b64u } from './b64u'
import { decryptMeta, encryptMeta } from './format'

// 600 000 rounds are covered by kat.test.ts; here a small count keeps the suite fast.
beforeAll(() => __testing.setIterations(1000))
afterAll(() => __testing.setIterations(null))

describe('accounts', () => {
  test('sign-up then sign-in on another device opens the same keys', async () => {
    const made = await createAccount('marie', 'otter lantern pickle orbit fjord')
    expect(made.kdf.iter).toBe(1000)
    expect(b64u.decode(made.kdf.salt)).toHaveLength(16)
    expect(b64u.decode(made.auth)).toHaveLength(32)

    const login = await startLogin('marie', 'otter lantern pickle orbit fjord', made.kdf)
    expect(login.auth).toBe(made.auth)
    const keys = await login.unlock(made.wrapMaster)

    const sealed = await encryptMeta(made.keys.metaKey, { name: 'Itinerary.pdf', type: 'application/pdf', size: 310_000 }, 'AAAAAAAAAAAAAAAAAAAAAA')
    const meta = await decryptMeta(keys.metaKey, sealed, 'AAAAAAAAAAAAAAAAAAAAAA')
    expect(meta.name).toBe('Itinerary.pdf')
    expect(keys.metaKey.extractable).toBe(false)
    expect(keys.fpKey.extractable).toBe(false)
  })

  test('two sign-ups with the same password get different salts, proofs and wraps', async () => {
    const a = await createAccount('a', 'same password same password')
    const b = await createAccount('b', 'same password same password')
    expect(a.kdf.salt).not.toBe(b.kdf.salt)
    expect(a.auth).not.toBe(b.auth)
    expect(a.wrapMaster).not.toBe(b.wrapMaster)
  })

  test('the password is normalised (NFKC): a composed and a decomposed form agree', async () => {
    const composed = 'café café café café'
    const decomposed = 'café café café café'
    const made = await createAccount('marie', composed)
    const login = await startLogin('marie', decomposed, made.kdf)
    expect(login.auth).toBe(made.auth)
    await expect(login.unlock(made.wrapMaster)).resolves.toBeDefined()
  })

  test('a different password gives a different proof and cannot unlock', async () => {
    const made = await createAccount('marie', 'the right password, long enough')
    const wrong = await startLogin('marie', 'the wrong password, long enough', made.kdf)
    expect(wrong.auth).not.toBe(made.auth)
    await expect(wrong.unlock(made.wrapMaster)).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('refuses weak or odd password settings from the server', async () => {
    const good = await createAccount('marie', 'the right password, long enough')
    await expect(startLogin('marie', 'x', { ...good.kdf, iter: 10 })).rejects.toMatchObject({ code: 'bad_kdf' })
    await expect(startLogin('marie', 'x', { ...good.kdf, iter: 1.5 })).rejects.toMatchObject({ code: 'bad_kdf' })
    await expect(startLogin('marie', 'x', { ...good.kdf, iter: 1e12 })).rejects.toMatchObject({ code: 'bad_kdf' })
    await expect(startLogin('marie', 'x', { salt: '!!', iter: 1000 })).rejects.toMatchObject({ code: 'bad_kdf' })
    await expect(startLogin('marie', 'x', { salt: 'AAAA', iter: 1000 })).rejects.toMatchObject({ code: 'bad_kdf' })
  })

  test('a corrupted wrap is reported, not thrown as a crash', async () => {
    const made = await createAccount('marie', 'the right password, long enough')
    const login = await startLogin('marie', 'the right password, long enough', made.kdf)
    await expect(login.unlock('')).rejects.toMatchObject({ code: 'corrupt' })
    await expect(login.unlock('AAAA')).rejects.toMatchObject({ code: 'corrupt' })
    const bytes = b64u.decode(made.wrapMaster)
    bytes[20] = bytes[20]! ^ 1
    await expect(login.unlock(b64u.encode(bytes))).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('changing the password keeps the same master key and every file stays readable', async () => {
    const made = await createAccount('marie', 'old password old password')
    const sealed = await encryptMeta(made.keys.metaKey, { name: 'keep.txt', type: 'text/plain', size: 1 }, 'AAAAAAAAAAAAAAAAAAAAAA')

    const changed = await changePassword('marie', 'old password old password', made.kdf, made.wrapMaster, 'new password new password')
    expect(changed.oldAuth).toBe(made.auth)
    expect(changed.auth).not.toBe(made.auth)
    expect(changed.kdf.salt).not.toBe(made.kdf.salt)

    const login = await startLogin('marie', 'new password new password', changed.kdf)
    expect(login.auth).toBe(changed.auth)
    const keys = await login.unlock(changed.wrapMaster)
    expect((await decryptMeta(keys.metaKey, sealed, 'AAAAAAAAAAAAAAAAAAAAAA')).name).toBe('keep.txt')

    // the old password no longer opens the new wrap
    const old = await startLogin('marie', 'old password old password', made.kdf)
    await expect(old.unlock(changed.wrapMaster)).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('changing the password checks the old one first', async () => {
    const made = await createAccount('marie', 'old password old password')
    await expect(
      changePassword('marie', 'not the old password', made.kdf, made.wrapMaster, 'new password new password'),
    ).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('usernames are case-folded', () => {
    expect(foldUsername('  Marie_B ')).toBe('marie_b')
  })
})
