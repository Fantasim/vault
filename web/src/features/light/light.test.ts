// @vitest-environment node
// Light copies end to end against the fake server, with real locking; only the conversion itself is a stand-in (WebCodecs
// exists in browsers only: e2e/tests/light-copies.spec.ts does the real one).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { __resetLibraryForTests, syncNow, useLibraryStore } from '@/features/library/store'
import { seedFile, startedRig, type Rig } from '@/features/library/test-helpers'
import { getFileKey } from '@/features/library/keys'
import { __resetUploadsForTests, addFiles, isBusy } from '@/features/upload/engine'
import { CS } from '@/lib/crypto/constants'
import { decryptChunk, decryptLightChunk } from '@/lib/crypto'
import { handleStreamRequest } from '@/sw/stream'
import { TokenRegistry } from '@/sw/tokens'
import type { LibFile } from '@/features/library/types'
import { __setLightForTests, makeLightFor, stopLight, useLight } from './engine'
import { estimateLight, needsLight, worthLight } from './rules'

vi.mock('@/components/ui/feedback', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/features/library/stream', () => ({ openStream: async (f: LibFile) => ({ url: `/stream/${f.id}`, forget: () => undefined }) }))

const MB = 1024 * 1024
const noWait = { uploads: 1, retry: [1, 1, 1] }
let rig: Rig
const lib = () => useLibraryStore.getState()
const song = (n = 3 * MB, name = 'Song.flac') => seedFile(rig, { name, content: new Uint8Array(n).fill(7) })
const small = (n: number, fill = 9) => vi.fn(async (..._a: unknown[]) => ({ blob: new Blob([new Uint8Array(n).fill(fill)]), done: async () => undefined }))
const ended = () => vi.waitFor(() => expect(useLight.getState().run).toBeNull(), { timeout: 5000 })

beforeEach(async () => {
  rig = await startedRig()
})
afterEach(() => {
  stopLight()
  __setLightForTests(null)
  __resetUploadsForTests()
  __resetLibraryForTests()
  useLight.setState({ run: null, stopped: null, skip: new Set() })
})

describe('which files get one', () => {
  const f = (kind: LibFile['kind'], size: number, dur?: number) => ({ kind, size, dur })
  test('songs and videos that are clearly bigger than their light copy, nothing else', () => {
    expect(worthLight(f('music', 10 * MB, 240))).toBe(true) // 350 kbit/s
    expect(worthLight(f('music', 3.6 * MB, 240))).toBe(false) // 126 kbit/s: already small
    expect(worthLight(f('video', 300 * MB, 240))).toBe(true)
    expect(worthLight(f('video', 20 * MB, 240))).toBe(false) // 0.7 Mbit/s
    expect(worthLight(f('photo', 300 * MB))).toBe(false)
    expect(worthLight(f('music', 10 * MB))).toBe(true) // length unknown
    expect(worthLight(f('music', 1 * MB, 10))).toBe(false) // a short sound
    expect(estimateLight(f('music', 10 * MB, 240))).toBe(2_880_000)
  })
  test('not one that has a light copy, is in the bin, or could not be converted here', () => {
    const base = { kind: 'music', size: 10 * MB, dur: 240 } as LibFile
    const files = [{ ...base, id: 'a' }, { ...base, id: 'b', light: { id: 'x', size: 1 } }, { ...base, id: 'c', deletedAt: 1 }, { ...base, id: 'd' }]
    expect(needsLight(files, new Set(['d'])).map((x) => x.id)).toEqual(['a'])
  })
  test('those of unlocked folders are left to a server that makes them', () => {
    const base = { kind: 'music', size: 10 * MB, dur: 240 } as LibFile
    const files = [{ ...base, id: 'a' }, { ...base, id: 'b', open: true }] as LibFile[]
    expect(needsLight(files, new Set(), true).map((x) => x.id)).toEqual(['a'])
    expect(needsLight(files).map((x) => x.id)).toEqual(['a', 'b'])
  })
})

describe('making light copies of what is already there', () => {
  test('made, locked under its own name, and readable through the file reader', async () => {
    const { id } = await song(12 * MB)
    await syncNow()
    __setLightForTests(small(CS + 100), noWait)
    makeLightFor(needsLight(lib().files.values()))
    expect(useLight.getState().run).toMatchObject({ total: 1 })
    await ended()
    const file = lib().files.get(id)!
    expect(file.light).toMatchObject({ size: CS + 100 })
    expect(needsLight(lib().files.values())).toEqual([])

    // what the server holds opens only as this light copy, never as a piece of the file
    const l = rig.server.lights.get(id)!
    const key = await getFileKey(file)
    expect((await decryptLightChunk(key, l.have.get(1)!, id, l.id, 1, 2)).length).toBe(100)
    await expect(decryptChunk(key, l.have.get(1)!, id, 1, 2)).rejects.toThrow()
    await expect(decryptLightChunk(key, l.have.get(1)!, id, l.id, 0, 2)).rejects.toThrow()
    await expect(decryptLightChunk(key, l.have.get(1)!, id, 'A'.repeat(22), 1, 2)).rejects.toThrow()

    const registry = new TokenRegistry()
    registry.register('token-light-1', { fileId: id, fileKey: key, light: l.id, size: file.light!.size, chunks: 2, type: 'audio/mp4', name: file.name })
    const urls: string[] = []
    const r = await handleStreamRequest(new Request(`https://files.test/stream/token-light-1/x`, { headers: { Range: `bytes=${CS}-` } }), {
      registry,
      fetch: (u, init) => (urls.push(u), rig.server.handle(u, init)),
    })
    expect(r.status).toBe(206)
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(new Uint8Array(100).fill(9))
    expect(urls).toEqual([`/api/files/${id}/light/${l.id}/chunks/1`])
  })

  test('a song this device cannot convert is counted, skipped next time, and does not stop the others', async () => {
    const bad = await song(3 * MB, 'Bad.flac')
    const good = await song(3 * MB, 'Good.flac')
    await syncNow()
    const ok = small(1000)
    __setLightForTests(async (src) => {
      if (String(src).includes(bad.id)) throw Object.assign(new Error('no'), { name: 'CannotMakeLight' })
      return ok()
    }, noWait)
    makeLightFor(needsLight(lib().files.values()))
    await ended()
    expect(lib().files.get(good.id)!.light).toBeTruthy()
    expect(lib().files.get(bad.id)!.light).toBeUndefined()
    expect(needsLight(lib().files.values(), useLight.getState().skip)).toEqual([])
  })

  test('a dropped connection is tried again; a full Vault stops the run and says why', async () => {
    await song()
    await syncNow()
    __setLightForTests(async () => {
      rig.server.dropNext(2)
      return small(1000)()
    }, noWait)
    makeLightFor(needsLight(lib().files.values()))
    await ended()
    expect([...rig.server.lights.values()].map((l) => l.ready)).toEqual([true])

    await song(3 * MB, 'Two.flac')
    await song(3 * MB, 'Three.flac')
    await syncNow()
    rig.server.serviceFull = true
    const make = small(1000)
    __setLightForTests(make, noWait)
    makeLightFor(needsLight(lib().files.values()))
    await ended()
    expect(useLight.getState().stopped).toBe('full')
    expect(make).toHaveBeenCalledTimes(1)
  })

  test('stopping leaves what is done and starts nothing more', async () => {
    for (const n of ['1', '2', '3']) await song(3 * MB, `${n}.flac`)
    await syncNow()
    const make = vi.fn(async () => {
      stopLight()
      return small(1000)()
    })
    __setLightForTests(make, noWait)
    makeLightFor(needsLight(lib().files.values()))
    await vi.waitFor(() => expect(make).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    expect(make).toHaveBeenCalledTimes(1)
    expect(useLight.getState().run).toBeNull()
    expect(rig.server.lights.size).toBe(0)
  })
})

test('a song moved on the disk right after it was added is read from Vault instead', async () => {
  const make = vi.fn(async (src: unknown) => {
    if (src instanceof Blob) throw new DOMException('changed', 'NotReadableError')
    return small(1000)()
  })
  __setLightForTests(make as never, noWait)
  await addFiles([{ file: new File([new Uint8Array(3 * MB).map((_, i) => i * 7)], 'Moved.mp3', { type: 'audio/mpeg' }), path: [] }], { folderId: '' })
  await vi.waitFor(() => expect([...lib().files.values()][0]?.light).toBeTruthy(), { timeout: 8000 })
  expect(make).toHaveBeenCalledTimes(2)
})

test('a song just added gets its light copy from the file at hand, without reading it back', async () => {
  const make = small(1000)
  __setLightForTests(make, noWait)
  const content = new Uint8Array(3 * MB).map((_, i) => i * 31)
  await addFiles([{ file: new File([content], 'New.mp3', { type: 'audio/mpeg' }), path: [] }], { folderId: '' })
  await vi.waitFor(() => expect(isBusy()).toBe(false), { timeout: 8000 })
  await vi.waitFor(() => expect([...lib().files.values()][0]?.light).toBeTruthy(), { timeout: 5000 })
  expect(make).toHaveBeenCalledTimes(1)
  expect(make.mock.calls[0]![0]).toBeInstanceOf(Blob)
  expect(rig.server.calls.some((c) => c.method === 'GET' && c.path.includes('/chunks/'))).toBe(false)
})
