// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { setFetch } from '@/lib/api'
import { setOnline } from '@/features/library/connectivity'
import { readWhole } from '@/features/library/read'
import { __resetLibraryForTests, syncNow, useLibraryStore } from '@/features/library/store'
import { seedFile, seedFolder, startedRig, type Rig } from '@/features/library/test-helpers'
import { trashItems } from '@/features/library/ops'
import { CS } from '@/lib/crypto/constants'
import { fingerprint } from '@/lib/crypto'
import { entriesFromFiles } from './entries'
import type { AddEntry } from './pre-add'
import { __resetUploadsForTests, __setSleep, addFiles, cancelItem, isBusy, restoreDuplicate } from './engine'
import { useUploads, type Ask } from './store'

vi.mock('@/components/ui/feedback', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

let rig: Rig

function bytes(n: number, seed = Math.random()): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  let x = Math.floor(seed * 1e9) | 1
  for (let i = 0; i < n; i++) {
    x = (x * 1664525 + 1013904223) >>> 0
    out[i] = x >>> 24
  }
  return out
}
const file = (name: string, content: Uint8Array<ArrayBuffer> | number, type = 'application/octet-stream') =>
  new File([typeof content === 'number' ? bytes(content) : content], name, { type })
const entry = (f: File, extra: Partial<AddEntry> = {}): AddEntry => ({ file: f, path: [], ...extra })

function answer(a: { clash?: boolean; noSpace?: 'fit' | 'cancel'; folder?: boolean }): () => void {
  const seen = new Set<string>()
  return useUploads.subscribe((s) => {
    for (const ask of s.asks as Ask[]) {
      if (seen.has(ask.id)) continue
      seen.add(ask.id)
      if (ask.kind === 'clash') ask.resolve(a.clash ?? true)
      else if (ask.kind === 'no-space') ask.resolve(a.noSpace ?? 'cancel')
      else ask.resolve(a.folder ?? true)
      queueMicrotask(() => useUploads.getState().popAsk(ask.id))
    }
  })
}

const idle = () => vi.waitFor(() => expect(isBusy()).toBe(false), { timeout: 8000 })
const items = () => useUploads.getState().items
const lib = () => useLibraryStore.getState()

beforeEach(async () => {
  queryClient.clear()
  rig = await startedRig()
  __setSleep(async () => undefined)
  setOnline(null)
})
afterEach(() => {
  __resetUploadsForTests()
  __setSleep(null)
  __resetLibraryForTests()
})

describe('adding a file', () => {
  test('it is checked, locked, sent in pieces, and shows up with the right bytes', async () => {
    const content = bytes(2 * CS + 777, 0.3)
    await addFiles([entry(file('Trip.mp4', content, 'video/mp4'))], { folderId: '' })
    await idle()
    expect(items()[0]).toMatchObject({ state: 'done', name: 'Trip.mp4', sent: content.length })
    expect(rig.server.files.size).toBe(1)
    const stored = [...rig.server.files.values()][0]!
    expect(stored).toMatchObject({ chunks: 3, ext: 'mp4', kind: 'video' })
    // the server only holds ciphertext of the right shape
    expect(rig.server.chunks.get(`${stored.id}/0`)!.length).toBe(CS + 28)
    const f = lib().files.get(stored.id)!
    expect(f).toMatchObject({ name: 'Trip.mp4', size: content.length, type: 'video/mp4' })
    expect(new Uint8Array(await (await readWhole(f)).arrayBuffer())).toEqual(content)
  })

  test('an empty file is added too (one empty chunk)', async () => {
    await addFiles([entry(file('empty.txt', new Uint8Array(0)))], { folderId: '' })
    await idle()
    expect(items()[0]!.state).toBe('done')
    expect([...rig.server.files.values()][0]!.chunks).toBe(1)
  })

  test('the same content is refused, whatever its name, and the check is one call for the batch', async () => {
    const content = bytes(5000, 0.5)
    await addFiles([entry(file('one.bin', content))], { folderId: '' })
    await idle()
    const before = rig.server.calls.filter((c) => c.path === '/api/check').length
    const fresh = bytes(4000, 0.6)
    await addFiles([entry(file('copy.bin', content)), entry(file('new.bin', fresh)), entry(file('new2.bin', bytes(3000, 0.7)))], { folderId: '' })
    await idle()
    const by = Object.fromEntries(items().map((i) => [i.name, i]))
    expect(by['copy.bin']).toMatchObject({ state: 'duplicate', message: 'Already in My files' })
    expect(by['new.bin']!.state).toBe('done')
    expect(rig.server.files.size).toBe(3)
    expect(rig.server.calls.filter((c) => c.path === '/api/check').length - before).toBeLessThanOrEqual(2)
  })

  test('the original is refused after the smaller copy was added, and the other way round', async () => {
    const original = bytes(6000, 0.11)
    const smaller = bytes(2000, 0.12)
    await addFiles([entry(file('IMG_1.jpg', smaller), { source: file('IMG_1.jpg', original), smaller: true })], { folderId: '' })
    await idle()
    expect(rig.server.files.size).toBe(1)
    expect([...rig.server.files.values()][0]!.src_fp).toBeDefined()
    await addFiles([entry(file('IMG_1.jpg', original))], { folderId: '' })
    await idle()
    expect(items().at(-1)).toMatchObject({ state: 'duplicate', message: 'Already in My files (made smaller)' })
    // and a different smaller version of the same original is refused through src_fp too
    await addFiles([entry(file('IMG_1b.jpg', bytes(1500, 0.13)), { source: file('IMG_1.jpg', original), smaller: true })], { folderId: '' })
    await idle()
    expect(items().at(-1)!.state).toBe('duplicate')
    expect(rig.server.files.size).toBe(1)
  })

  test('something in Recently deleted is offered back instead of added again', async () => {
    const content = bytes(3000, 0.21)
    await addFiles([entry(file('doc.pdf', content))], { folderId: '' })
    await idle()
    const id = [...rig.server.files.keys()][0]!
    await trashItems({ files: [id], folders: [] })
    await syncNow()
    await addFiles([entry(file('doc-again.pdf', content))], { folderId: '' })
    await idle()
    const it = items().at(-1)!
    expect(it).toMatchObject({ state: 'in-bin', message: 'In Recently deleted · Restore it instead', dupFile: id })
    await restoreDuplicate(it.id)
    await syncNow()
    expect(lib().files.get(id)!.deletedAt).toBeUndefined()
  })
})

describe('making smaller in the panel', () => {
  test('the row shows "Making smaller", then sends the smaller copy under its new name', async () => {
    const original = bytes(9000, 0.41)
    const smaller = bytes(3000, 0.42)
    let finish!: () => void
    const gate = new Promise<void>((r) => (finish = r))
    const prepare = vi.fn(async (_s: AbortSignal, onProgress: (f: number) => void) => {
      onProgress(0.4)
      await gate
      return entry(file('clip.mp4', smaller), { source: file('clip.mov', original), smaller: true })
    })
    await addFiles([entry(file('clip.mov', original), { prepare, prepareKind: 'video' })], { folderId: '' })
    await vi.waitFor(() => expect(items()[0]).toMatchObject({ state: 'smaller', name: 'clip.mov' }))
    expect(isBusy()).toBe(true)
    finish()
    await idle()
    expect(items()[0]).toMatchObject({ state: 'done', name: 'clip.mp4', size: 3000, smaller: true })
    const stored = [...rig.server.files.values()][0]!
    expect(stored.src_fp).toBeDefined()
    expect(lib().files.get(stored.id)).toMatchObject({ name: 'clip.mp4', size: 3000 })
  })

  test('videos are made smaller one at a time; cancelling a row stops its work', async () => {
    const started: string[] = []
    const signals: AbortSignal[] = []
    const slow = (name: string) => async (signal: AbortSignal) => {
      started.push(name)
      signals.push(signal)
      await new Promise<void>((_r, rej) => signal.addEventListener('abort', () => rej(new Error('stopped'))))
      return entry(file(name, 10))
    }
    await addFiles(
      [entry(file('a.mov', bytes(500, 0.51)), { prepare: slow('a.mov'), prepareKind: 'video' }), entry(file('b.mov', bytes(500, 0.52)), { prepare: slow('b.mov'), prepareKind: 'video' })],
      { folderId: '' },
    )
    await vi.waitFor(() => expect(started).toEqual(['a.mov']))
    expect(items()[1]!.state).toBe('queued')
    cancelItem(items()[0]!.id)
    expect(signals[0]!.aborted).toBe(true)
    await vi.waitFor(() => expect(started).toEqual(['a.mov', 'b.mov']))
    cancelItem(items()[1]!.id)
    await idle()
    expect(items().map((i) => i.state)).toEqual(['skipped', 'skipped'])
    expect(rig.server.files.size).toBe(0)
  })

  test('when it cannot be made smaller, the original is sent', async () => {
    const original = bytes(4000, 0.61)
    await addFiles(
      [
        entry(file('IMG_2.heic', original), {
          prepare: async () => {
            throw new Error('decoder')
          },
          prepareKind: 'photo',
        }),
      ],
      { folderId: '' },
    )
    await idle()
    expect(items()[0]).toMatchObject({ state: 'done', name: 'IMG_2.heic', size: 4000, smaller: false })
  })
})

describe('the gates', () => {
  test('a paused account cannot add: nothing is sent, the panel says why', async () => {
    rig.server.disabled = true
    queryClient.clear()
    await addFiles([entry(file('a.txt', 100))], { folderId: '' })
    expect(useUploads.getState().notice).toEqual({ kind: 'paused-account' })
    expect(items()).toHaveLength(0)
    expect(rig.server.calls.some((c) => c.path === '/api/uploads')).toBe(false)
  })

  test('a file over 20 GB is refused before anything is read', async () => {
    const huge = file('Holiday raw.mov', 10)
    Object.defineProperty(huge, 'size', { value: 24.3e9 })
    await addFiles([entry(huge)], { folderId: '' })
    expect(items()[0]).toMatchObject({ state: 'too-big', canShrink: true })
    expect(items()[0]!.message).toBe('Holiday raw.mov is 24.3 GB: the limit is 20 GB.')
    expect(rig.server.calls.some((c) => c.path === '/api/check')).toBe(false)
  })

  test('not enough space is found before sending and the person chooses: cancel', async () => {
    rig.server.quota = 40_000
    queryClient.clear()
    const stop = answer({ noSpace: 'cancel' })
    await addFiles([entry(file('a.bin', 30_000)), entry(file('b.bin', 30_000))], { folderId: '' })
    await idle()
    stop()
    expect(items().every((i) => i.state === 'skipped')).toBe(true)
    expect(rig.server.files.size).toBe(0)
    expect(rig.server.calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  test('not enough space: "Add what fits" adds the first and leaves the rest', async () => {
    rig.server.quota = 40_000
    queryClient.clear()
    const stop = answer({ noSpace: 'fit' })
    await addFiles([entry(file('a.bin', 30_000)), entry(file('b.bin', 30_000))], { folderId: '' })
    await idle()
    stop()
    const by = Object.fromEntries(items().map((i) => [i.name, i.state]))
    expect(by).toEqual({ 'a.bin': 'done', 'b.bin': 'no-space' })
  })

  test('files already here do not count against the space', async () => {
    const c = bytes(30_000, 0.9)
    await addFiles([entry(file('a.bin', c))], { folderId: '' })
    await idle()
    rig.server.quota = 40_000
    queryClient.clear()
    const stop = answer({ noSpace: 'cancel' })
    await addFiles([entry(file('same.bin', c))], { folderId: '' })
    await idle()
    stop()
    expect(items().at(-1)!.state).toBe('duplicate') // no question asked, nothing refused for space
  })

  test('the server saying the space is full or the whole Vault is full', async () => {
    rig.server.serviceFull = true
    await addFiles([entry(file('a.txt', 100))], { folderId: '' })
    await idle()
    expect(items()[0]).toMatchObject({ state: 'error', message: 'Vault is full, so nobody can add files right now. Ask Louis to make room.' })
    expect(useUploads.getState().notice).toEqual({ kind: 'service-full' })
  })
})

describe('connections and resuming', () => {
  test('a dropped connection pauses by itself and carries on when it is back', async () => {
    const content = bytes(3 * CS, 0.4)
    rig.server.offlineAfterChunks = 1
    await addFiles([entry(file('big.bin', content))], { folderId: '' })
    await vi.waitFor(() => expect(items()[0]!.state).toBe('paused'), { timeout: 5000 })
    expect(items()[0]!.message).toBe('Paused: no connection')
    rig.server.offline = false
    setOnline(true)
    await idle()
    expect(items()[0]!.state).toBe('done')
    expect(rig.server.files.size).toBe(1)
    const f = lib().files.get([...rig.server.files.keys()][0]!)!
    expect(new Uint8Array(await (await readWhole(f)).arrayBuffer())).toEqual(content)
  })

  test('adding the same file again after the tab closed continues, sending only what is missing', async () => {
    const content = bytes(4 * CS, 0.45)
    rig.server.offlineAfterChunks = 2
    await addFiles([entry(file('video.mov', content))], { folderId: '' })
    await vi.waitFor(() => expect(items()[0]!.state).toBe('paused'), { timeout: 5000 })
    const had = new Set([...rig.server.uploads.values()][0]!.have.keys()) // a piece on its way may still land after this
    expect(had.size).toBeGreaterThanOrEqual(2)
    __resetUploadsForTests() // the tab closes
    rig.server.offline = false
    setOnline(null)
    const sent = () => rig.server.calls.filter((c) => c.method === 'PUT' && c.path.includes('/chunks/')).map((c) => Number(c.path.split('/').pop()))
    const before = sent().length
    await addFiles([entry(file('video.mov', content))], { folderId: '' })
    await idle()
    const it = items()[0]!
    expect(it.state).toBe('done')
    expect(it.continued).toBe(true)
    expect(sent().slice(before).filter((i) => had.has(i))).toEqual([])
    expect(rig.server.files.size).toBe(1)
    const stored = lib().files.get([...rig.server.files.keys()][0]!)!
    expect(new Uint8Array(await (await readWhole(stored)).arrayBuffer())).toEqual(content)
  })

  test('a failing piece is tried again a few times', async () => {
    const content = bytes(1000, 0.5)
    let fails = 2
    setFetch(async (url, init) => {
      if (url.includes('/chunks/') && init?.method === 'PUT' && fails > 0) {
        fails--
        return new Response(JSON.stringify({ error: 'storage_down' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
      }
      return rig.server.handle(url, init)
    })
    await addFiles([entry(file('retry.bin', content))], { folderId: '' })
    await idle()
    expect(items()[0]!.state).toBe('done')
    expect(fails).toBe(0)
  })
})

describe('queue behaviour', () => {
  test('small files go four at a time in their own lane, never more', async () => {
    let max = 0
    const stop = useUploads.subscribe((s) => {
      max = Math.max(max, s.items.filter((i) => i.state === 'sending' || i.state === 'paused').length)
    })
    await addFiles(Array.from({ length: 10 }, (_, i) => entry(file(`f${i}.bin`, bytes(CS + 100, 0.1 + i / 100)))), { folderId: '' })
    await idle()
    stop()
    expect(items().filter((i) => i.state === 'done')).toHaveLength(10)
    expect(max).toBeGreaterThan(0)
    expect(max).toBeLessThanOrEqual(4)
  })

  test('big files go three at a time, and a tiny file never waits behind them', async () => {
    let maxBig = 0
    let tinyDoneWhileBigBusy = false
    const stop = useUploads.subscribe((s) => {
      const big = s.items.filter((i) => i.size > 8 * 1024 * 1024)
      maxBig = Math.max(maxBig, big.filter((i) => i.state === 'sending' || i.state === 'paused').length)
      const tiny = s.items.find((i) => i.name === 'tiny.json')
      if (tiny?.state === 'done' && big.some((i) => i.state !== 'done')) tinyDoneWhileBigBusy = true
    })
    const bigs = Array.from({ length: 5 }, (_, i) => entry(file(`big${i}.bin`, bytes(9 * 1024 * 1024, 0.3 + i / 100))))
    await addFiles([...bigs, entry(file('tiny.json', bytes(9, 0.77)))], { folderId: '' })
    await idle()
    stop()
    expect(items().filter((i) => i.state === 'done')).toHaveLength(6)
    expect(maxBig).toBeLessThanOrEqual(3)
    expect(tinyDoneWhileBigBusy).toBe(true)
  })

  test('a dropped folder keeps its structure, creating the folders it needs', async () => {
    const stop = answer({ folder: true })
    const sub = (path: string[], name: string, n: number) => entry(file(name, bytes(n, n / 1000)), { path })
    await addFiles(
      [sub(['Italy 2025'], 'map.pdf', 100), sub(['Italy 2025', 'Rome'], 'colosseum.jpg', 200), sub(['Italy 2025', 'Rome'], 'forum.jpg', 300), sub(['Italy 2025', 'Venice'], 'canal.jpg', 400)],
      { folderId: '' },
    )
    await idle()
    stop()
    await syncNow()
    const folders = [...lib().folders.values()]
    const named = (n: string) => folders.find((f) => f.name === n)!
    expect(named('Italy 2025').parent).toBe('')
    expect(named('Rome').parent).toBe(named('Italy 2025').id)
    expect(named('Venice').parent).toBe(named('Italy 2025').id)
    expect(folders).toHaveLength(3)
    const where = (n: string) => [...lib().files.values()].find((f) => f.name === n)!.folder
    expect(where('colosseum.jpg')).toBe(named('Rome').id)
    expect(where('forum.jpg')).toBe(named('Rome').id)
    expect(where('canal.jpg')).toBe(named('Venice').id)
    expect(where('map.pdf')).toBe(named('Italy 2025').id)
  })

  test('adding a folder asks first and "no" adds nothing', async () => {
    const stop = answer({ folder: false })
    await addFiles([entry(file('a.txt', 50), { path: ['Docs'] })], { folderId: '' })
    stop()
    expect(items()).toHaveLength(0)
    expect(rig.server.folders.size).toBe(0)
  })

  test('a plain file dropped from the desktop is added straight away: no folder question', async () => {
    // react-dropzone gives such a file the path "./name": the "." is not a folder
    const f = Object.assign(file('boat.mov', 2000), { path: './boat.mov' })
    const entries = entriesFromFiles([f])
    expect(entries[0]!.path).toEqual([])
    let asked = false
    const stop = useUploads.subscribe((s) => {
      if (s.asks.length) asked = true
    })
    await addFiles(entries, { folderId: '' })
    await idle()
    stop()
    expect(asked).toBe(false)
    expect(items().at(-1)).toMatchObject({ name: 'boat.mov', state: 'done' })
    expect(rig.server.folders.size).toBe(0)
  })

  test('dropped paths keep real folders and ignore "." and ".." segments', () => {
    const mk = (path: string) => Object.assign(file('x.jpg', 10), { path })
    expect(entriesFromFiles([mk('/Summer 2026/Beach/x.jpg')])[0]!.path).toEqual(['Summer 2026', 'Beach'])
    expect(entriesFromFiles([mk('./Summer 2026/x.jpg')])[0]!.path).toEqual(['Summer 2026'])
    expect(entriesFromFiles([mk('../x.jpg')])[0]!.path).toEqual([])
  })

  test('dropping a real folder asks once, counting the folders inside it', async () => {
    let seen: Ask | undefined
    const stop = useUploads.subscribe((s) => {
      const a = s.asks[0] as Ask | undefined
      if (a && a.kind === 'folder' && !seen) {
        seen = a
        a.resolve(false)
        queueMicrotask(() => useUploads.getState().popAsk(a.id))
      }
    })
    await addFiles(
      [entry(file('a.jpg', 50), { path: ['Summer 2026', 'Beach'] }), entry(file('b.jpg', 60), { path: ['Summer 2026'] })],
      { folderId: '' },
    )
    stop()
    expect(seen).toMatchObject({ kind: 'folder', name: 'Summer 2026', tops: 1, folders: 1, files: 2 })
  })

  test('a name already in the folder: keep both saves "Budget (2).csv"; cancel leaves it out', async () => {
    const dir = await seedFolder(rig, 'Docs')
    await seedFile(rig, { name: 'Budget.csv', folder: dir })
    await syncNow()
    let stop = answer({ clash: true })
    await addFiles([entry(file('Budget.csv', bytes(500, 0.77)))], { folderId: dir })
    await idle()
    stop()
    expect(items().at(-1)).toMatchObject({ state: 'done', name: 'Budget (2).csv' })
    expect([...lib().files.values()].filter((f) => f.folder === dir).map((f) => f.name).sort()).toEqual(['Budget (2).csv', 'Budget.csv'])
    stop = answer({ clash: false })
    await addFiles([entry(file('Budget.csv', bytes(500, 0.78)))], { folderId: dir })
    await idle()
    stop()
    expect(items().at(-1)!.state).toBe('skipped')
  })

  test('the fingerprint in the engine is the protocol one', async () => {
    const content = bytes(CS + 5, 0.31)
    await addFiles([entry(file('x.bin', content))], { folderId: '' })
    await idle()
    const expected = await fingerprint(rig.keys.fpKey, new Blob([content]))
    expect([...rig.server.files.values()][0]!.fp).toBe(expected)
  })
})
