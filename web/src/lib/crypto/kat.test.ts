// @vitest-environment node
// Known answers computed with Node's own crypto (pbkdf2Sync, hkdfSync, aes-256-gcm, createHmac), an independent
// implementation, then frozen here. If one of these breaks, every stored file would stop opening: do not "fix" the
// expected value, fix the code (or write a new protocol version).

import { afterEach, describe, expect, test } from 'vitest'
import { b64u } from './b64u'
import { deriveDeviceLink, openDeviceLink, startLogin, wrapForDevice } from './account'
import { fingerprintFromHashes } from './fingerprint'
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
} from './format'
import { __setIvSourceForTests } from './random'

const PASSWORD = 'correct horse battery staple 42!'
const KDF = { salt: 'AAECAwQFBgcICQoLDA0ODw', iter: 600_000 }
const WRAP_MASTER = 'AAECAwQFBgcICQoL9RzzmzPLYZ_9M5cfpTUkX2KPlRqYRJfNkgtkl53F9lXMSAZ0U-_X2ooof32PisTw'
const FILE_ID = 'AAAAAAAAAAAAAAAAAAAAAA'
const FOLDER_ID = 'BBBBBBBBBBBBBBBBBBBBBB'
const enc = new TextEncoder()

const fixedIv = () => new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])

afterEach(() => __setIvSourceForTests(null))

describe('known answers', () => {
  test('password -> auth proof and master key unwrap match Node crypto', async () => {
    const login = await startLogin('marie', PASSWORD, KDF)
    expect(login.auth).toBe('2MfmWdtw407BoYLkLRDVGtMyGKT3DldyY42JRTGyPpk')

    // The whole chain password -> kek -> master -> metaKey is right if it reproduces the independent ciphertexts.
    const keys = await login.unlock(WRAP_MASTER)
    __setIvSourceForTests(fixedIv)
    const fileKeyRaw = new Uint8Array(32).fill(0x11)
    expect(await encryptFileKey(keys.metaKey, fileKeyRaw, FILE_ID)).toBe(
      'AAECAwQFBgcICQoLv3cKKiJ_p7--7x0swVSReQGua_G49oyirz_RAI7HuA4_EspB2Jq3aWr96cBjC_O0',
    )
    expect(await encryptMeta(keys.metaKey, { name: 'a.txt', type: 'text/plain', size: 11 }, FILE_ID)).toBe(
      'AAECAwQFBgcICQoL1UR1Wl4LlJSNnyJJqDGiRDLLA5DMxaeRyku4ZbCmxX6khKwJZ1y4vyq7-anAObQ3caKv8JTL1l0FRvUcxkSG8DXcVRsorw7m04cgxH4nmWM',
    )
    expect(await encryptFolderName(keys.metaKey, 'Été 2026', FOLDER_ID)).toBe(
      'AAECAwQFBgcICQoLbe9v-JpOhJ6dyCwd8GWgSDCfWsCJx72Tng7gMb_2iT_tyq4FZQ_x5W-547jRZLQ3caKv8JTL1l0FRvUcxkSG8FH5MwHk7mAu3Y-yE23eV6A',
    )
    // ...and they decrypt back.
    expect((await decryptMeta(keys.metaKey, await encryptMeta(keys.metaKey, { name: 'é', type: '', size: 0 }, FILE_ID), FILE_ID)).name).toBe('é')
    expect(await decryptFolderName(keys.metaKey, 'AAECAwQFBgcICQoLbe9v-JpOhJ6dyCwd8GWgSDCfWsCJx72Tng7gMb_2iT_tyq4FZQ_x5W-547jRZLQ3caKv8JTL1l0FRvUcxkSG8FH5MwHk7mAu3Y-yE23eV6A', FOLDER_ID)).toBe('Été 2026')
    const key = await decryptFileKey(keys.metaKey, 'AAECAwQFBgcICQoLv3cKKiJ_p7--7x0swVSReQGua_G49oyirz_RAI7HuA4_EspB2Jq3aWr96cBjC_O0', FILE_ID)
    expect(key.extractable).toBe(false)
  })

  test('chunk and thumbnail with a fixed file key', async () => {
    const fileKey = await importFileKey(new Uint8Array(32).fill(0x11))
    __setIvSourceForTests(fixedIv)
    const chunk = await encryptChunk(fileKey, enc.encode('hello vault'), FILE_ID, 0, 1)
    expect(b64u.encode(chunk)).toBe('AAECAwQFBgcICQoLe4bafxSDQ5Vh1KcQUIDyfC4gOGEF1YC79HsF')
    expect(chunk.length).toBe(11 + 28)
    expect(new TextDecoder().decode(await decryptChunk(fileKey, chunk, FILE_ID, 0, 1))).toBe('hello vault')

    const thumb = await encryptThumb(fileKey, enc.encode('thumb'), FILE_ID)
    expect(b64u.encode(thumb)).toBe('AAECAwQFBgcICQoLZ4vDfhnPN7F9gFoWSFYo4C-VzFLZ')
    expect(new TextDecoder().decode(await decryptThumb(fileKey, thumb, FILE_ID))).toBe('thumb')
  })

  test('fingerprint of "hello vault" with the derived fpKey', async () => {
    const keys = await (await startLogin('marie', PASSWORD, KDF)).unlock(WRAP_MASTER)
    const h0 = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('hello vault')))
    expect(await fingerprintFromHashes(keys.fpKey, 11, [h0])).toBe(
      '_725pybkTD8XKCa0kJ5STXYrm_ajfv8IKkjRUlKjcjQ6LFL_pzDVXmyIex-CPGx2d6qzaul-eEBtS0gPPsDJhA',
    )
  })

  test('a wrong password cannot open the master key', async () => {
    const login = await startLogin('marie', PASSWORD + 'x', KDF)
    await expect(login.unlock(WRAP_MASTER)).rejects.toMatchObject({ code: 'cannot_unlock' })
  })

  test('the username is bound into the master key wrap (and case-folded)', async () => {
    const other = await startLogin('paul', PASSWORD, KDF)
    await expect(other.unlock(WRAP_MASTER)).rejects.toMatchObject({ code: 'cannot_unlock' })
    const upper = await startLogin('  Marie ', PASSWORD, KDF)
    await expect(upper.unlock(WRAP_MASTER)).resolves.toBeDefined()
  })

  // PROTOCOL 3.1: the QR code's secret -> dl_id, dl_auth, dl_kek; wrap_dl made by Node from the master key that
  // WRAP_MASTER holds (it is 32 bytes of 0x07).
  const LS = 'AwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dw'
  const WRAP_DL = 'AAECAwQFBgcICQoLIAcKNuht35YQajIo7PXcqvPuxfqycJLkF-KtlVk3nrd2CIlxVo0AsYb8w3XcnI4-'

  test('device link: id, proof and wrap from the secret match Node crypto', async () => {
    const link = await deriveDeviceLink(b64u.decode(LS))
    expect(link.id).toBe('b6cfLejOcGGOTzcy9S2blg')
    expect(link.auth).toBe('RGze--IQNkdBKVk0l2ZTBvinoKZfQrM6atDqTfJ-3dM')
    expect(link.kek.extractable).toBe(false)
    __setIvSourceForTests(fixedIv)
    expect(await wrapForDevice(link.kek, new Uint8Array(32).fill(7), 'marie')).toBe(WRAP_DL)
  })

  test('device link: the new device opens the same master key as the password does', async () => {
    const opened = await openDeviceLink(b64u.decode(LS))
    const keys = await opened.unlock(WRAP_DL, 'marie')
    expect(keys.metaKey.extractable).toBe(false)
    expect(keys.fpKey.extractable).toBe(false)
    // The same file key sealed by the password's metaKey in the first test above, so the same master key.
    __setIvSourceForTests(fixedIv)
    expect(await encryptFileKey(keys.metaKey, new Uint8Array(32).fill(0x11), FILE_ID)).toBe(
      'AAECAwQFBgcICQoLv3cKKiJ_p7--7x0swVSReQGua_G49oyirz_RAI7HuA4_EspB2Jq3aWr96cBjC_O0',
    )
  })
})
