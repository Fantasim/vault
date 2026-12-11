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
import {
  createShareKeys,
  deriveShareKeys,
  openOwnerWrap,
  openShareFileKey,
  openShareLink,
  openShareMeta,
  openShareTitle,
  sealShareMeta,
  sealShareTitle,
  stretchSharePassword,
  wrapFileKeyForShare,
} from './share'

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

  // PROTOCOL 4.6: a shared link. Computed by Node (pbkdf2Sync, hkdfSync sha512, aes-256-gcm) from the secret SK, the
  // salt SALT, the password (its "ﬁ" ligature checks NFKC), the same master key (0x07 * 32) and file key (0x11 * 32).
  const SHARE_ID = 'CCCCCCCCCCCCCCCCCCCCCA'
  const SK = 'AwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dw'
  const SALT = '8O_u7ezr6uno5-bl5OPi4Q'
  const SHARE_PASSWORD = 'Grand-mère ﬁne 2026'
  const PW = 'p9QLrvblDhczBNny2sqMCy_L2xb_5ZIA6hjnhRs-Ub4'
  const SHARE_META = { name: 'Plage.jpg', type: 'image/jpeg', size: 11, path: ['Été 2026', 'Photos'] }
  const NO_PW = {
    auth: '-YCL8SIYZDOO6s8IVctTXGsa8tAjPajn3ucYHgVIX2I',
    keyWrapS: 'AAECAwQFBgcICQoLxmvOlJ1otrH9BFkmVnKr3WrG4vO0kdl5ivEBNSg7FkumNX-TxK2mc1EIqHfh6ZVM',
    metaS:
      'AAECAwQFBgcICQoLrFix5OEchZrORSRWIAaUpguw0c6H9LEY_sIqBlBHZj0AJyEYJByxq1_ob91qCIAW_X8kIO4r3TNZykAWGa3msL7600dy4Zqg_UmuH2LofJS22A4kfn2gGnybzTJtv1IPloPUePosmK6g2-eol2-jx_LebsZyTC_XNPM9UqwCfmZeUpS1wpyXU-cbVlaDPQ-C',
    titleS: 'AAECAwQFBgcICQoLFPOrRiVZlZDeI2gXZ0Oa7Fv308KFoOhIu8AwBBkKJ3pFKGtIYVuzp127JocvCpoH7HMmcK9_lTFDsUL1sPkFOc7RdNpJgpHi7B6nkBLMJm8',
    ownerWrap: 'AAECAwQFBgcICQoLrWwKIyxIm5qUvEVthxvlBGPF-2gmcQAXFZx50VgYfMNWb5hLSjsI9WGOSWbOU6Bg',
  }
  const WITH_PW = {
    auth: 'VKdB1vSAfsK8WDV7jZd5S564B3nCqRQu5XgjQPpFEHI',
    keyWrapS: 'AAECAwQFBgcICQoL8lHylTGWCoKCNaw7swhzxsxTICNNX7PWBzMVluU6J0zQ7xHGxZmCzL8utjm4gFvh',
    metaS:
      'AAECAwQFBgcICQoLmGKN5U3iOamxdNFLxXxMva0lEx5-Otu3cwA-pZ1GVzo_D1p3HWELs4mK2odIIWZ0d300UgjkuCatNx8qXosGokbaTP7EL8zuOYizvDDEgT-zf5uPn79u-TdBcYobKUN9sBLhv4MXeVNMdjZQGTtF9AYWP7DAKynTx6uQVcyOK98vijFbE-SM2re1qOsq9muP',
    titleS: 'AAECAwQFBgcICQoLIMmXR4mnKaOhEp0KgjlC9_1iERJ8boLnNgIkp9QLFn16ABAnWCYJv4vZk90NI3xlZnE2Akmw8CS3TB3J99_lKwxOsZ_yMK0WHKp6QMwftWE',
    ownerWrap:
      'AAECAwQFBgcICQoLrWwKIyxIm5qUvEVthxvlBGPF-2gmcQAXFZx50VgYfMNqPoWLs8rf0nydGmorjhgcfklUxksOZH3PfjK5_Vr3bmAYPTrToAdSvjpl8nkHSHI',
  }
  // The member's key_wrap of the file key 0x11 * 32 (sealed by the password's metaKey in the first test).
  const KEY_WRAP = 'AAECAwQFBgcICQoLv3cKKiJ_p7--7x0swVSReQGua_G49oyirz_RAI7HuA4_EspB2Jq3aWr96cBjC_O0'

  test('shared link: password stretching, proof and every sealed piece match Node crypto', async () => {
    const keys = await (await startLogin('marie', PASSWORD, KDF)).unlock(WRAP_MASTER)
    expect(b64u.encode(await stretchSharePassword(SHARE_PASSWORD, SALT))).toBe(PW)
    // NFKC: the same password typed with a plain "fi" gives the same key.
    expect(b64u.encode(await stretchSharePassword('Grand-mère fine 2026', SALT))).toBe(PW)

    const sk = b64u.decode(SK)
    for (const [ikm, want] of [
      [sk, NO_PW],
      [new Uint8Array([...sk, ...b64u.decode(PW)]), WITH_PW],
    ] as const) {
      const share = await deriveShareKeys(ikm)
      expect(share.auth).toBe(want.auth)
      expect(share.shareKey.extractable).toBe(false)
      __setIvSourceForTests(fixedIv)
      expect(await wrapFileKeyForShare(keys.metaKey, KEY_WRAP, FILE_ID, share.shareKey, SHARE_ID)).toBe(want.keyWrapS)
      expect(await sealShareMeta(share.shareKey, SHARE_META, SHARE_ID, FILE_ID)).toBe(want.metaS)
      expect(await sealShareTitle(share.shareKey, 'Été 2026', SHARE_ID)).toBe(want.titleS)
      __setIvSourceForTests(null)
      // ...and they open again.
      expect(await openShareMeta(share.shareKey, want.metaS, SHARE_ID, FILE_ID)).toEqual(SHARE_META)
      expect(await openShareTitle(share.shareKey, want.titleS, SHARE_ID)).toBe('Été 2026')
      const fileKey = await openShareFileKey(share.shareKey, want.keyWrapS, SHARE_ID, FILE_ID)
      expect(fileKey.extractable).toBe(false)
      // The file key the link opens locks a chunk exactly as the member's own key does.
      __setIvSourceForTests(fixedIv)
      expect(b64u.encode(await encryptChunk(fileKey, enc.encode('hello vault'), FILE_ID, 0, 1))).toBe('AAECAwQFBgcICQoLe4bafxSDQ5Vh1KcQUIDyfC4gOGEF1YC79HsF')
      // owner_wrap: what any of the member's devices opens to show the link again.
      const opened = await openOwnerWrap(keys.metaKey, want.ownerWrap, SHARE_ID)
      expect(opened.secret).toBe(SK)
      expect(opened.keys.auth).toBe(want.auth)
    }
    // The visitor reaches the same proof from the link and the password.
    expect((await openShareLink(sk)).auth).toBe(NO_PW.auth)
    expect((await openShareLink(sk, { password: SHARE_PASSWORD, salt: SALT })).auth).toBe(WITH_PW.auth)
    // owner_wrap as the member's browser makes it (random secret, so only its shape and its round trip here).
    const made = await createShareKeys(keys.metaKey, SHARE_ID)
    expect(b64u.decode(made.ownerWrap)).toHaveLength(12 + 32 + 16)
    expect((await openOwnerWrap(keys.metaKey, made.ownerWrap, SHARE_ID)).secret).toBe(made.secret)
  })
})

