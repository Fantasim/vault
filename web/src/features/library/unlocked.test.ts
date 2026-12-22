import { beforeEach, describe, expect, it } from 'vitest'
import { createAccount, startLogin } from '@/lib/crypto'
import { b64u } from '@/lib/crypto/b64u'
import { decryptFolderName, importFileKey, decryptChunk } from '@/lib/crypto/format'
import { useSession } from '@/lib/state/session'
import { unlockedRoot } from './derive'
import { PasswordNeededError, createFolder, keyForUnlocked, lockFolder, moveItems, passwordProof, renameFolder, trashItems, unlockFolder } from './ops'
import { startLibrary, syncNow, useLibraryStore } from './store'
import { openStream, plainFailed } from './stream'
import { makeRig, seedFile, seedFolder, type Rig } from './test-helpers'

const PASSWORD = 'correct horse battery staple'
let rig: Rig
const files = () => useLibraryStore.getState().files
const folders = () => useLibraryStore.getState().folders
const bodies: { path: string; body: Record<string, unknown> }[] = []

beforeEach(async () => {
  const a = await createAccount('marie', PASSWORD)
  rig = await makeRig({ account: { kdf: a.kdf, wrap_master: a.wrapMaster, auth: a.auth } })
  rig.keys = await (await startLogin('marie', PASSWORD, a.kdf)).unlock(a.wrapMaster)
  useSession.getState().setKeys(rig.keys)
  bodies.length = 0
  const { setFetch } = await import('@/lib/api')
  setFetch((path, init) => {
    if (typeof init?.body === 'string') bodies.push({ path, body: JSON.parse(init.body) as Record<string, unknown> })
    return rig.server.handle(path, init)
  })
  await startLibrary('u1', rig.keys.metaKey)
  await syncNow()
}, 30_000)

/** The key the server was given really opens the file. */
async function opens(id: string): Promise<boolean> {
  const key = rig.server.openKeys.get(id)
  if (!key) return false
  const n = rig.server.files.get(id)!.chunks
  await decryptChunk(await importFileKey(b64u.decode(key)), rig.server.chunks.get(`${id}/0`)!, id, 0, n)
  return true
}

describe('unlocked folders', () => {
  it('unlocks a folder with everything in it, and locks it again', async () => {
    const top = await seedFolder(rig, 'Music')
    const sub = await seedFolder(rig, 'Jazz', top)
    const a = await seedFile(rig, { name: 'a.mp3', folder: sub })
    const gone = await seedFile(rig, { name: 'gone.mp3', folder: top })
    const other = await seedFile(rig, { name: 'letter.pdf' })
    await syncNow()
    await trashItems({ files: [gone.id], folders: [] })

    await expect(unlockFolder(top, 'not the password')).rejects.toMatchObject({ code: 'cannot_unlock' })
    expect(bodies.some((b) => b.path.endsWith('/unlock'))).toBe(false) // a wrong password never leaves

    await unlockFolder(top, PASSWORD)
    expect(await opens(a.id)).toBe(true)
    expect(await opens(gone.id)).toBe(true)
    expect(await opens(other.id)).toBe(false)
    expect(Object.keys(bodies.find((b) => b.path.endsWith('/unlock'))!.body.keys as object).sort()).toEqual([a.id, gone.id].sort())
    expect(files().get(a.id)!.open).toBe(true)
    expect(unlockedRoot(folders(), sub)?.id).toBe(top)

    await lockFolder(top)
    expect(rig.server.openKeys.size).toBe(0)
    await syncNow()
    expect(files().get(a.id)!.open).toBeFalsy()
    expect(folders().get(top)).toMatchObject({ name: 'Music' })
    expect(unlockedRoot(folders(), sub)).toBeUndefined()
  })

  it('believes that a folder is unlocked only when the member sealed it as one', async () => {
    const id = await seedFolder(rig, 'Papers')
    const row = rig.server.folders.get(id)!
    rig.server.folders.set(id, { ...row, open: true, rev: ++rig.server.rev }) // the server claims it
    await syncNow()
    expect(folders().get(id)).toMatchObject({ name: 'Papers' })
    expect(folders().get(id)!.open).toBeUndefined()
    const f = await seedFile(rig, { name: 'x.pdf' })
    await syncNow()
    expect(await keyForUnlocked(id, files().get(f.id)!.keyWrap, f.id)).toBeUndefined()
  })

  it('makes a folder unlocked from the start, and keeps it so through a rename', async () => {
    const f = await createFolder('', 'Films', true)
    await renameFolder(f.id, 'Movies')
    await syncNow()
    const row = rig.server.folders.get(f.id)!
    expect(await decryptFolderName(rig.keys.metaKey, row.name, f.id, true)).toBe('Movies')
    expect(folders().get(f.id)).toMatchObject({ name: 'Movies', open: true })
    const x = await seedFile(rig, { name: 'x.mp4' })
    await syncNow()
    expect(await keyForUnlocked(f.id, files().get(x.id)!.keyWrap, x.id)).toMatch(/^[\w-]{43}$/)
  })

  it('asks for the password to move locked files in, and nothing to move them out', async () => {
    const f = await createFolder('', 'Music', true)
    const a = await seedFile(rig, { name: 'a.mp3' })
    await syncNow()
    const go = { files: [a.id], folders: [], to: f.id }
    await expect(moveItems(go)).rejects.toBeInstanceOf(PasswordNeededError)
    expect(bodies.some((b) => b.path === '/api/move')).toBe(false)
    await moveItems(go, { auth: await passwordProof(PASSWORD) })
    expect(await opens(a.id)).toBe(true)
    expect(files().get(a.id)!.open).toBe(true)
    await moveItems({ files: [a.id], folders: [], to: '' })
    expect(rig.server.openKeys.size).toBe(0)
    expect(files().get(a.id)!.open).toBeFalsy()
  })

  it('plays songs and videos of an unlocked folder straight from the server', async () => {
    const f = await createFolder('', 'Music', true)
    const a = await seedFile(rig, { name: 'a.mp3' })
    await syncNow()
    await moveItems({ files: [a.id], folders: [], to: f.id }, { auth: await passwordProof(PASSWORD) })
    const file = files().get(a.id)!
    expect(await openStream(file)).toMatchObject({ plain: true, url: `/api/files/${a.id}/plain` })
    expect((await openStream({ ...file, light: { id: 'L', size: 5 } }, { light: true })).url).toBe(`/api/files/${a.id}/light/L/plain`)
    plainFailed(file) // the server refused: from now on through the service worker (none here)
    await expect(openStream(file)).rejects.toThrow(/file reader/)
  })
})
