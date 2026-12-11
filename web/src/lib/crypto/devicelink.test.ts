// @vitest-environment node
// PROTOCOL 3.1: signing in on another device with a QR code. Known answers are in kat.test.ts; here the round trip
// and everything that must refuse.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { __testing, createAccount, createDeviceLink, DEVICE_SECRET_LEN, deriveDeviceLink, openDeviceLink, startLogin } from './account'
import { b64u } from './b64u'
import { decryptMeta, encryptMeta } from './format'

beforeAll(() => __testing.setIterations(1000))
afterAll(() => __testing.setIterations(null))

const PASSWORD = 'otter lantern pickle orbit fjord'
const FILE_ID = 'AAAAAAAAAAAAAAAAAAAAAA'

async function account() {
  return createAccount('marie', PASSWORD)
}

describe('signing in on another device', () => {
  test('the code opens the same files on the new device', async () => {
    const acc = await account()
    const link = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    const secret = b64u.decode(link.secret)
    expect(secret).toHaveLength(DEVICE_SECRET_LEN)
    expect(b64u.decode(link.id)).toHaveLength(16)
    expect(b64u.decode(link.auth)).toHaveLength(32)
    expect(b64u.decode(link.wrap)).toHaveLength(12 + 32 + 16) // as long as wrap_master: the server checks it

    const opened = await openDeviceLink(secret)
    expect(opened.id).toBe(link.id)
    expect(opened.auth).toBe(link.auth)
    const keys = await opened.unlock(link.wrap, 'marie')
    expect(keys.metaKey.extractable).toBe(false)
    expect(keys.fpKey.extractable).toBe(false)
    const sealed = await encryptMeta(acc.keys.metaKey, { name: 'Itinerary.pdf', type: 'application/pdf', size: 1 }, FILE_ID)
    expect((await decryptMeta(keys.metaKey, sealed, FILE_ID)).name).toBe('Itinerary.pdf')
    // ...and the other way round
    const back = await encryptMeta(keys.metaKey, { name: 'from the phone', type: '', size: 0 }, FILE_ID)
    expect((await decryptMeta(acc.keys.metaKey, back, FILE_ID)).name).toBe('from the phone')
  })

  test('nothing sent to the server holds the secret or the master key', async () => {
    const acc = await account()
    const link = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    const sent = JSON.stringify({ id: link.id, auth: link.auth, wrap: link.wrap })
    expect(sent).not.toContain(link.secret)
    // id and auth are one-way: different labels of HKDF, none equal to the secret or to each other
    const raw = b64u.decode(link.secret)
    expect(link.id).not.toBe(link.auth)
    expect(b64u.encode(raw.subarray(0, 16))).not.toBe(link.id)
    expect(link.auth).not.toBe(link.secret)
  })

  test('each code is new: two codes share nothing', async () => {
    const acc = await account()
    const a = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    const b = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    expect(a.secret).not.toBe(b.secret)
    expect(a.id).not.toBe(b.id)
    expect(a.auth).not.toBe(b.auth)
    expect(a.wrap).not.toBe(b.wrap)
    // one code's secret does not open the other's wrap
    await expect((await openDeviceLink(b64u.decode(a.secret))).unlock(b.wrap, 'marie')).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('a wrong password makes no code, and asks nothing of the server', async () => {
    const acc = await account()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(createDeviceLink('marie', 'not the password at all', acc.kdf, acc.wrapMaster)).rejects.toMatchObject({ code: 'cannot_unlock' })
    await expect(createDeviceLink('paul', PASSWORD, acc.kdf, acc.wrapMaster)).rejects.toMatchObject({ code: 'cannot_unlock' })
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  test('the wrap is bound to the username (case-folded), and any changed bit is refused', async () => {
    const acc = await account()
    const link = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    const opened = await openDeviceLink(b64u.decode(link.secret))
    await expect(opened.unlock(link.wrap, 'paul')).rejects.toMatchObject({ code: 'cannot_unlock' })
    await expect(opened.unlock(link.wrap, '')).rejects.toMatchObject({ code: 'cannot_unlock' })
    await expect(opened.unlock(link.wrap, ' Marie ')).resolves.toBeDefined()
    const bytes = b64u.decode(link.wrap)
    for (const i of [0, 11, 12, 30, bytes.length - 1]) {
      const bad = bytes.slice()
      bad[i] = bad[i]! ^ 1
      await expect(opened.unlock(b64u.encode(bad), 'marie'), `bit flipped in byte ${i}`).rejects.toMatchObject({ code: 'cannot_unlock' })
    }
    // a different secret (one bit off) derives a different id, proof and key
    const other = b64u.decode(link.secret)
    other[0] = other[0]! ^ 1
    const wrongCode = await openDeviceLink(other)
    expect(wrongCode.id).not.toBe(link.id)
    expect(wrongCode.auth).not.toBe(link.auth)
    await expect(wrongCode.unlock(link.wrap, 'marie')).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('the device wrap and the password wrap cannot stand in for each other', async () => {
    const acc = await account()
    const link = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    // the server swapping wrap_master in for wrap_dl (or the other way) opens nothing
    await expect((await openDeviceLink(b64u.decode(link.secret))).unlock(acc.wrapMaster, 'marie')).rejects.toMatchObject({ code: 'cannot_unlock' })
    await expect((await startLogin('marie', PASSWORD, acc.kdf)).unlock(link.wrap)).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('malformed input is reported, not thrown as a crash', async () => {
    const acc = await account()
    const link = await createDeviceLink('marie', PASSWORD, acc.kdf, acc.wrapMaster)
    const opened = await openDeviceLink(b64u.decode(link.secret))
    await expect(opened.unlock('', 'marie')).rejects.toMatchObject({ code: 'corrupt' })
    await expect(opened.unlock('!!', 'marie')).rejects.toMatchObject({ code: 'corrupt' })
    await expect(opened.unlock(link.wrap + 'AA', 'marie')).rejects.toMatchObject({ code: 'corrupt' })
    await expect(deriveDeviceLink(new Uint8Array(31))).rejects.toMatchObject({ code: 'corrupt' })
    await expect(openDeviceLink(new Uint8Array(33))).rejects.toMatchObject({ code: 'corrupt' })
  })

  test('the secret bytes given to the new device are left as they were (the caller wipes them)', async () => {
    const secret = new Uint8Array(32).fill(9)
    await openDeviceLink(secret)
    expect([...secret].every((b) => b === 9)).toBe(true)
  })
})
