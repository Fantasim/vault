// @vitest-environment node
import { describe, expect, test, vi } from 'vitest'
import { keysFromMaster } from './account'
import { encryptMeta, decryptMeta } from './format'
import { clearKeys, clearLocalData, loadKeys, onClearLocalData, saveKeys } from './keystore'
import { randomBytes } from './random'

describe('key storage', () => {
  test('saved keys come back usable and still non-extractable', async () => {
    const keys = await keysFromMaster(randomBytes(32))
    await saveKeys('user-1', keys)
    const back = await loadKeys('user-1')
    expect(back).not.toBeNull()
    expect(back!.metaKey.extractable).toBe(false)
    expect(back!.fpKey.extractable).toBe(false)
    const sealed = await encryptMeta(keys.metaKey, { name: 'a', type: '', size: 0 }, 'AAAAAAAAAAAAAAAAAAAAAA')
    expect((await decryptMeta(back!.metaKey, sealed, 'AAAAAAAAAAAAAAAAAAAAAA')).name).toBe('a')
  })

  test('an unknown user has no keys; each user keeps their own', async () => {
    expect(await loadKeys('nobody')).toBeNull()
    const a = await keysFromMaster(randomBytes(32))
    const b = await keysFromMaster(randomBytes(32))
    await saveKeys('a', a)
    await saveKeys('b', b)
    const sealed = await encryptMeta(a.metaKey, { name: 'x', type: '', size: 0 }, 'AAAAAAAAAAAAAAAAAAAAAA')
    await expect(decryptMeta((await loadKeys('b'))!.metaKey, sealed, 'AAAAAAAAAAAAAAAAAAAAAA')).rejects.toBeDefined()
  })

  test('clearKeys removes everything', async () => {
    await saveKeys('c', await keysFromMaster(randomBytes(32)))
    await clearKeys()
    expect(await loadKeys('c')).toBeNull()
    expect(await loadKeys('a')).toBeNull()
  })

  test('clearLocalData removes keys and runs the hooks other modules registered', async () => {
    await saveKeys('d', await keysFromMaster(randomBytes(32)))
    const hook = vi.fn()
    const failing = vi.fn().mockRejectedValue(new Error('index cache locked'))
    const off = onClearLocalData(hook)
    await clearLocalData()
    expect(hook).toHaveBeenCalledOnce()
    expect(await loadKeys('d')).toBeNull()
    off()
    await clearLocalData()
    expect(hook).toHaveBeenCalledOnce()

    // a failing hook is reported, but the keys are gone and the other hooks still ran
    const other = vi.fn()
    const off1 = onClearLocalData(failing)
    const off2 = onClearLocalData(other)
    await saveKeys('e', await keysFromMaster(randomBytes(32)))
    await expect(clearLocalData()).rejects.toThrow('index cache locked')
    expect(other).toHaveBeenCalled()
    expect(await loadKeys('e')).toBeNull()
    off1()
    off2()
  })
})
