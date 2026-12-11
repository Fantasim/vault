// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { setOnline } from '@/features/library/connectivity'
import { __resetLibraryForTests } from '@/features/library/store'
import { startedRig, type Rig } from '@/features/library/test-helpers'
import { CS } from '@/lib/crypto/constants'
import type { AddEntry } from './pre-add'
import { __resetUploadsForTests, __setSleep, __setThumbTimeout, addFiles, isBusy } from './engine'
import { useUploads, type Ask } from './store'

vi.mock('@/components/ui/feedback', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))
// A thumbnail that never finishes (a hidden <video> that never fires its events).
vi.mock('@/features/thumbs', async (orig) => ({ ...(await orig<typeof import('@/features/thumbs')>()), makeThumbnail: () => new Promise(() => undefined) }))

let rig: Rig
function bytes(n: number, seed: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n)
  let x = Math.floor(seed * 1e9) | 1
  for (let i = 0; i < n; i++) {
    x = (x * 1664525 + 1013904223) >>> 0
    out[i] = x >>> 24
  }
  return out
}
const file = (name: string, content: Uint8Array<ArrayBuffer>, type = 'application/octet-stream') => new File([content], name, { type })
const entry = (f: File, extra: Partial<AddEntry> = {}): AddEntry => ({ file: f, path: [], ...extra })
const idle = () => vi.waitFor(() => expect(isBusy()).toBe(false), { timeout: 10_000 })
const items = () => useUploads.getState().items

beforeEach(async () => {
  queryClient.clear()
  rig = await startedRig()
  __setSleep(async () => undefined)
  __setThumbTimeout(150)
  setOnline(null)
})
afterEach(() => {
  __resetUploadsForTests()
  __setSleep(null)
  __setThumbTimeout(null)
  __resetLibraryForTests()
})

describe('a file never sits still', () => {
  test('a thumbnail that never finishes does not stop the upload: the file goes on with a plain tile', async () => {
    await addFiles([entry(file('Screencast.mp4', bytes(CS + 5, 0.4), 'video/mp4'))], { folderId: '' })
    await idle()
    expect(items()[0]).toMatchObject({ state: 'done', name: 'Screencast.mp4' })
    expect(rig.server.files.size).toBe(1)
    expect([...rig.server.files.values()][0]!.thumb).toBeFalsy()
  })

  test('files with the same name: one question for the whole batch, the rows wait (not "sending") until it is answered', async () => {
    const asks: Ask[] = []
    const stop = useUploads.subscribe((s) => {
      for (const a of s.asks) if (!asks.includes(a)) asks.push(a)
    })
    const sendingWhileAsking: string[] = []
    const watch = useUploads.subscribe((s) => {
      // the 2nd and 3rd 'ssh (7).json' are the ones the question is about; the 1st has no clash and may go on
      if (s.asks.length) for (const i of s.items.slice(1, 3)) if (i.state === 'sending') sendingWhileAsking.push(i.name)
    })
    await addFiles(
      [
        entry(file('ssh (7).json', bytes(7, 0.1))),
        entry(file('ssh (7).json', bytes(8, 0.2))),
        entry(file('ssh (7).json', bytes(9, 0.3))),
        entry(file('key (4).json', bytes(10, 0.4))),
        entry(file('Screencast.mp4', bytes(CS + 9, 0.5), 'video/mp4')),
      ],
      { folderId: '' },
    )
    await vi.waitFor(() => expect(asks.length).toBe(1), { timeout: 5000 })
    // while the question is open, the files that had no clash are done or on their way, the clashing ones wait
    const waiting = items().filter((i) => i.state === 'ready')
    expect(waiting.length).toBeGreaterThan(0)
    asks[0]!.kind === 'clash' && asks[0]!.resolve(true)
    useUploads.getState().popAsk(asks[0]!.id)
    await idle()
    stop()
    watch()
    expect(asks).toHaveLength(1) // asked once, not once per file
    expect(sendingWhileAsking).toEqual([]) // never "Locking and sending · 0 %" behind a question
    expect(items().filter((i) => i.state === 'done')).toHaveLength(5)
    const names = items().map((i) => i.name).sort()
    expect(names).toEqual(['Screencast.mp4', 'key (4).json', 'ssh (7) (2).json', 'ssh (7) (3).json', 'ssh (7).json'].sort())
  })

  test('a tiny file is not held up by a question about another file', async () => {
    const stop = useUploads.subscribe((s) => {
      const ask = s.asks[0]
      if (ask && ask.kind === 'clash') return // left open on purpose
    })
    await addFiles([entry(file('a.json', bytes(5, 0.6))), entry(file('a.json', bytes(6, 0.7))), entry(file('b.json', bytes(7, 0.8)))], { folderId: '' })
    await vi.waitFor(() => expect(useUploads.getState().asks.length).toBe(1), { timeout: 5000 })
    await vi.waitFor(() => expect(items().find((i) => i.name === 'b.json')!.state).toBe('done'), { timeout: 5000 })
    expect(items().find((i) => i.name === 'a.json' && i.state === 'done')).toBeDefined()
    stop()
    const ask = useUploads.getState().asks[0]!
    ask.kind === 'clash' && ask.resolve(false)
    useUploads.getState().popAsk(ask.id)
    await idle()
    expect(items().filter((i) => i.state === 'skipped')).toHaveLength(1)
  })
})
