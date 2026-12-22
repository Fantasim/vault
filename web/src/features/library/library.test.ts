// @vitest-environment node
import { BlobReader, BlobWriter, ZipReader, type FileEntry } from '@zip.js/zip.js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ApiError, api } from '@/lib/api'
import { CS } from '@/lib/crypto/constants'
import { encryptMeta, encryptThumb } from '@/lib/crypto'
import { toast } from '@/components/ui/feedback'
import { useCounts } from '@/lib/state/counts'

vi.mock('@/components/ui/feedback', () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { toast }
})

import { loadThumbUrl, getFileKey } from './access'
import { __resetLibraryForTests, getIndex, syncNow, useLibraryStore } from './store'
import { downloadMany, planZip, type ZipSink } from './downloads'
import { NameClashError, createFolder, moveItems, purgeAll, purgeItems, renameFile, restoreItems, saveTrackTags, trashItems } from './ops'
import { readWhole } from './read'
import { seedFile, seedFolder, startedRig, type Rig } from './test-helpers'
import { binFolderFiles } from './hooks'
import { folderPath, pathLabel, uniqueName } from './derive'

let rig: Rig
const lib = () => useLibraryStore.getState()
const byName = (n: string) => [...lib().files.values()].find((f) => f.name === n)
const folderByName = (n: string) => [...lib().folders.values()].find((f) => f.name === n)

beforeEach(async () => {
  rig = await startedRig()
})
afterEach(() => __resetLibraryForTests())

describe('syncing the index', () => {
  test('names and details are opened with the meta key', async () => {
    const fam = await seedFolder(rig, 'Family')
    const sum = await seedFolder(rig, 'Summer 2026', fam)
    await seedFile(rig, { name: 'IMG_4821.jpg', folder: sum, taken: 1000 })
    await syncNow()
    expect(lib().status).toBe('ready')
    expect(folderByName('Summer 2026')?.parent).toBe(fam)
    const f = byName('IMG_4821.jpg')!
    expect(f).toMatchObject({ ext: 'jpg', kind: 'photo', folder: sum, taken: 1000, size: 'content of IMG_4821.jpg'.length })
    expect(pathLabel(lib().folders, sum)).toBe('Family › Summer 2026')
    expect(folderPath(lib().folders, '')).toEqual([])
  })

  test('only what changed comes the second time, and purged items disappear', async () => {
    const a = await seedFile(rig, { name: 'a.txt' })
    await seedFile(rig, { name: 'b.txt' })
    await syncNow()
    const callsBefore = rig.server.calls.filter((c) => c.path.startsWith('/api/index')).length
    expect(lib().files.size).toBe(2)
    await api.purge({ files: [a.id], folders: [] }) // another device purges it: the server leaves a tombstone
    await seedFile(rig, { name: 'c.txt' })
    await syncNow()
    const calls = rig.server.calls.filter((c) => c.path.startsWith('/api/index'))
    expect(calls.length).toBe(callsBefore + 1)
    expect(calls.at(-1)!.path).toMatch(/since=\d+/)
    expect(calls.at(-1)!.path).not.toContain('since=0')
    expect(byName('c.txt')).toBeDefined()
    expect(lib().files.has(a.id)).toBe(false)
  })

  test('items in the bin carry deleted_at and show as bin roots only when their folder is not deleted too', async () => {
    const old = await seedFolder(rig, 'Old scans')
    await seedFile(rig, { name: 'scan1.pdf', folder: old })
    await seedFile(rig, { name: 'scan2.pdf', folder: old })
    await seedFile(rig, { name: 'gone.txt', deleted: true })
    await syncNow()
    await trashItems({ files: [], folders: [old] })
    const idx = getIndex()
    expect(idx.binFolders.map((f) => f.name)).toEqual(['Old scans'])
    expect(idx.binFiles.map((f) => f.name)).toEqual(['gone.txt'])
    expect(binFolderFiles(old)).toBe(2)
    expect(useCounts.getState().bin).toBe(2)
  })

  test('a file deleted before its folder stays a bin item of its own (it would otherwise vanish but keep its space)', async () => {
    const temp = await seedFolder(rig, 'Temp')
    await seedFile(rig, { name: 'early.txt', folder: temp, deleted: true })
    await seedFile(rig, { name: 'late.txt', folder: temp })
    await syncNow()
    await new Promise((r) => setTimeout(r, 5))
    await trashItems({ files: [], folders: [temp] })
    const idx = getIndex()
    expect(idx.binFolders.map((f) => f.name)).toEqual(['Temp'])
    expect(idx.binFiles.map((f) => f.name)).toEqual(['early.txt'])
    expect(binFolderFiles(temp)).toBe(1)
  })

  test('works from the copy kept on the device when the server cannot be reached', async () => {
    await seedFile(rig, { name: 'keep.txt' })
    await syncNow()
    __resetLibraryForTests()
    rig.server.offline = true
    const { startLibrary } = await import('./store')
    await startLibrary('u1', rig.keys.metaKey)
    expect(byName('keep.txt')).toBeDefined()
    expect(lib().status).toBe('offline-cache')
  })

  test('a different member never sees the previous member\'s copy', async () => {
    await seedFile(rig, { name: 'mine.txt' })
    await syncNow()
    __resetLibraryForTests()
    rig.server.files.clear()
    rig.server.offline = true
    const { startLibrary } = await import('./store')
    await startLibrary('u2', rig.keys.metaKey)
    expect(lib().files.size).toBe(0)
    expect(lib().status).toBe('error')
  })
})

describe('operations', () => {
  test('a new folder shows at once and is on the server', async () => {
    const p = createFolder('', 'Photos 2027')
    await vi.waitFor(() => expect(folderByName('Photos 2027')).toBeDefined()) // shown before the server answers
    await p
    expect(rig.server.folders.size).toBe(1)
  })

  test('a failed change is rolled back and the person is told', async () => {
    const { toast } = await import('@/components/ui/feedback')
    await seedFile(rig, { name: 'x.txt' })
    await syncNow()
    const id = byName('x.txt')!.id
    rig.server.dropNext(1)
    await expect(renameFile(id, 'y.txt')).rejects.toBeInstanceOf(ApiError)
    expect(byName('x.txt')).toBeDefined()
    expect(byName('y.txt')).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith("Couldn't reach Vault. Try again.")
  })

  test('renaming keeps the file readable (the details are locked again)', async () => {
    const { id } = await seedFile(rig, { name: 'old.txt' })
    await syncNow()
    await renameFile(id, 'new name.txt')
    await syncNow()
    expect(lib().files.get(id)!.name).toBe('new name.txt')
    expect(lib().files.get(id)!.size).toBe('content of old.txt'.length)
  })

  test("a song's tags are kept in its locked details, and a rename keeps them", async () => {
    const { id } = await seedFile(rig, { name: '01.mp3' })
    await syncNow()
    await saveTrackTags(id, { title: 'Gymnopédie', artist: 'Satie', duration: 185 })
    await syncNow()
    expect(lib().files.get(id)).toMatchObject({ name: '01.mp3', title: 'Gymnopédie', artist: 'Satie', dur: 185 })
    await renameFile(id, '02.mp3')
    await syncNow()
    expect(lib().files.get(id)).toMatchObject({ name: '02.mp3', title: 'Gymnopédie', artist: 'Satie' })
  })

  test("saving a song's tags never undoes a rename made on another device, and says nothing", async () => {
    vi.mocked(toast.error).mockClear()
    const { id } = await seedFile(rig, { name: 'before.mp3' })
    await syncNow()
    const row = rig.server.files.get(id)!
    const renamed = await encryptMeta(rig.keys.metaKey, { name: 'after.mp3', type: 'audio/mpeg', size: 1 }, id)
    await api.renameFile(id, renamed) // the other device; this one has not heard of it yet
    expect(rig.server.files.get(id)!.rev).not.toBe(row.rev)
    await saveTrackTags(id, { title: 'Song' })
    await syncNow()
    expect(lib().files.get(id)!.name).toBe('after.mp3')
    expect(lib().files.get(id)!.title).toBeUndefined()
    expect(toast.error).not.toHaveBeenCalled()
  })

  test('a folder cannot move into itself or below', async () => {
    const a = await seedFolder(rig, 'A')
    const b = await seedFolder(rig, 'B', a)
    await syncNow()
    await expect(moveItems({ files: [], folders: [a], to: b })).rejects.toMatchObject({ code: 'cycle' })
    await expect(moveItems({ files: [], folders: [a], to: a })).rejects.toMatchObject({ code: 'cycle' })
    expect(folderByName('A')!.parent).toBe('')
  })

  test('moving is instant and a same-name file asks first; keep both renames', async () => {
    const dest = await seedFolder(rig, 'Dest')
    const one = await seedFile(rig, { name: 'Budget.csv' })
    await seedFile(rig, { name: 'Budget.csv', folder: dest })
    await syncNow()
    await expect(moveItems({ files: [one.id], folders: [], to: dest })).rejects.toBeInstanceOf(NameClashError)
    expect(lib().files.get(one.id)!.folder).toBe('')
    await moveItems({ files: [one.id], folders: [], to: dest }, { keepBoth: true })
    await syncNow()
    expect(lib().files.get(one.id)!).toMatchObject({ folder: dest, name: 'Budget (2).csv' })
  })

  test('delete, restore and gone-for-good', async () => {
    const dir = await seedFolder(rig, 'Dir')
    const f = await seedFile(rig, { name: 'in-dir.txt', folder: dir })
    const g = await seedFile(rig, { name: 'solo.txt' })
    await syncNow()
    await trashItems({ files: [g.id], folders: [dir] })
    expect(lib().files.get(f.id)!.deletedAt).toBeDefined()
    expect(getIndex().children.get('')?.files ?? []).toHaveLength(0)
    await restoreItems({ files: [], folders: [dir] })
    await syncNow()
    expect(lib().files.get(f.id)!.deletedAt).toBeUndefined()
    expect(lib().files.get(g.id)!.deletedAt).toBeDefined()
    await purgeItems({ files: [g.id], folders: [] })
    await syncNow()
    expect(lib().files.has(g.id)).toBe(false)
    await trashItems({ files: [f.id], folders: [] })
    await purgeAll()
    await syncNow()
    expect(lib().files.has(f.id)).toBe(false)
  })

  test('uniqueName adds (2), (3)... before the extension', () => {
    const taken = new Set(['budget.csv', 'budget (2).csv'])
    expect(uniqueName('Budget.csv', taken)).toBe('Budget (3).csv')
    expect(uniqueName('new.csv', taken)).toBe('new.csv')
    expect(uniqueName('Makefile', new Set(['makefile']))).toBe('Makefile (2)')
  })
})

describe('reading files', () => {
  test('a file is read back chunk by chunk and matches', async () => {
    const content = new Uint8Array(CS + 1234).map((_, i) => (i * 7) & 255)
    const { id } = await seedFile(rig, { name: 'big.bin', content })
    await syncNow()
    const file = lib().files.get(id)!
    expect(file.chunks).toBe(2)
    const blob = await readWhole(file)
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(content)
  })

  test('reading refuses a file over the limit asked for', async () => {
    const { id } = await seedFile(rig, { name: 'big.txt', content: new Uint8Array(1000) })
    await syncNow()
    await expect(readWhole(lib().files.get(id)!, { max: 10 })).rejects.toThrow(RangeError)
  })

  test('thumbnails are fetched locked, opened, and cached', async () => {
    const { id } = await seedFile(rig, { name: 'p.jpg' })
    await syncNow()
    const file = lib().files.get(id)!
    expect(await loadThumbUrl(file)).toBeUndefined() // none yet
    const key = await getFileKey(file)
    rig.server.thumbs.set(id, await encryptThumb(key, new Uint8Array([0xff, 0xd8, 1, 2, 3]), id))
    rig.server.files.set(id, { ...rig.server.files.get(id)!, thumb: true, rev: ++rig.server.rev })
    await syncNow()
    const withThumb = lib().files.get(id)!
    const url = await loadThumbUrl(withThumb)
    expect(url).toMatch(/^blob:/)
    const before = rig.server.calls.filter((c) => c.path.endsWith('/thumb')).length
    expect(await loadThumbUrl(withThumb)).toBe(url)
    expect(rig.server.calls.filter((c) => c.path.endsWith('/thumb')).length).toBe(before)
  })
})

describe('downloading several files as one zip', () => {
  function memorySink(): { sink: ZipSink; blob: () => Blob } {
    const parts: Uint8Array[] = []
    return {
      sink: {
        stream: new WritableStream<Uint8Array>({ write: (c) => void parts.push(c.slice()) }),
        finish: async () => undefined,
      },
      blob: () => new Blob(parts as BlobPart[], { type: 'application/zip' }),
    }
  }

  test('the plan keeps the member\'s folder names and never repeats a path', async () => {
    const fam = await seedFolder(rig, 'Summer 2026')
    const sub = await seedFolder(rig, 'Beach day', fam)
    await seedFile(rig, { name: 'a.txt', folder: fam })
    await seedFile(rig, { name: 'b.txt', folder: sub })
    const top = await seedFile(rig, { name: 'a.txt' })
    await syncNow()
    const plan = planZip([lib().files.get(top.id)!], [folderByName('Summer 2026')!])
    expect(plan.map((e) => e.path).sort()).toEqual(['Summer 2026/Beach day/b.txt', 'Summer 2026/a.txt', 'a.txt'].sort())
    const two = planZip([lib().files.get(top.id)!, lib().files.get(top.id)!], [])
    expect(two.map((e) => e.path)).toEqual(['a.txt', 'a (2).txt'.replace('a (2)', 'a (2)')])
  })

  test('names with a slash or a control character are refused when creating and renaming', async () => {
    const f = await seedFile(rig, { name: 'a.txt' })
    await syncNow()
    await expect(createFolder('', 'x/y')).rejects.toThrow(/can't contain/)
    await expect(createFolder('', 'tab\there')).rejects.toThrow(/can't contain/)
    await expect(renameFile(f.id, '..')).rejects.toThrow(/can't contain/)
    await expect(renameFile(f.id, 'a\\b.txt')).rejects.toThrow(/can't contain/)
    expect(byName('a.txt')).toBeDefined()
  })

  test('a name that tries to climb out of the zip cannot (zip-slip), and same names stay apart', async () => {
    const evil = await seedFolder(rig, '../../outside')
    await seedFile(rig, { name: '../../etc/cron.d/evil', folder: evil })
    await seedFile(rig, { name: '..\\..\\win.ini', folder: evil })
    await seedFile(rig, { name: '..', folder: evil })
    await seedFile(rig, { name: 'twin.txt', folder: evil })
    await seedFile(rig, { name: 'twin.txt', folder: evil })
    await syncNow()
    const plan = planZip([], [folderByName('../../outside')!])
    expect(plan).toHaveLength(5)
    for (const { path } of plan) {
      expect(path.startsWith('/')).toBe(false)
      expect(path).not.toContain('\\')
      expect(path.split('/')).not.toContain('..')
      expect(path.split('/')).not.toContain('.')
      expect(path.split('/').every((seg) => seg.length > 0)).toBe(true)
    }
    expect(plan.map((e) => e.path)).toContain('.._.._outside/twin.txt')
    expect(plan.map((e) => e.path)).toContain('.._.._outside/twin (2).txt')
  })

  test('the zip holds every file with the right bytes, read as a folder download', async () => {
    const dir = await seedFolder(rig, 'Docs')
    const big = new Uint8Array(CS + 10).map((_, i) => i & 255)
    const a = await seedFile(rig, { name: 'notes.txt', folder: dir, content: new TextEncoder().encode('hello zip') })
    const b = await seedFile(rig, { name: 'big.bin', folder: dir, content: big })
    await syncNow()
    const { sink, blob } = memorySink()
    await downloadMany([], [folderByName('Docs')!], 'Docs.zip', { sink })
    const zr = new ZipReader(new BlobReader(blob()))
    const entries = await zr.getEntries()
    expect(entries.map((e) => e.filename).sort()).toEqual(['Docs/big.bin', 'Docs/notes.txt'])
    const text = entries.find((e) => e.filename === 'Docs/notes.txt') as FileEntry
    expect(await (await text.getData(new BlobWriter())).text()).toBe('hello zip')
    const bin = entries.find((e) => e.filename === 'Docs/big.bin') as FileEntry
    expect(new Uint8Array(await (await bin.getData(new BlobWriter())).arrayBuffer())).toEqual(big)
    await zr.close()
    // every file's history records a folder download; none of it was cached by the server
    for (const id of [a.id, b.id]) {
      const h = rig.server.downloads.get(id)!
      expect(h).toHaveLength(1)
      expect(h[0]).toMatchObject({ how: 'folder', complete: true })
    }
    const reads = rig.server.calls.filter((c) => c.path.includes('/chunks/'))
    expect(reads.every((c) => c.headers['X-Vault-Intent'] === 'download' && c.headers['X-Vault-Via'] === 'folder')).toBe(true)
  })
})
