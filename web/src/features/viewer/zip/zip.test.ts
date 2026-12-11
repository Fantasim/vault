import { BlobReader, BlobWriter, TextReader, ZipWriter, configure } from '@zip.js/zip.js'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { childrenOf, openZip, withImplicitFolders } from './zipReader'
import { entryPreviewable } from './ZipViewer'

configure({ useWebWorkers: false })

async function buildZip(): Promise<Uint8Array> {
  const w = new ZipWriter(new BlobWriter('application/zip'))
  await w.add('DCIM/', undefined, { directory: true })
  await w.add('DCIM/2026-07/IMG_0001.txt', new TextReader('first picture'))
  await w.add('DCIM/2026-07/IMG_0002.txt', new TextReader('second picture'))
  await w.add('readme.md', new TextReader('# Hello\n\nthis is the archive'))
  await w.add('deep/er/still/note.txt', new TextReader('implicit folders'))
  await w.add('__MACOSX/._readme.md', new TextReader('junk'))
  await w.add('secret.txt', new TextReader('top secret'), { password: 'pw' })
  const blob = await w.close()
  return new Uint8Array(await blob.arrayBuffer())
}

let zip: Uint8Array
const reads: [number, number][] = []

/** A file reader that answers ranged requests like the service worker does, and remembers what was asked. */
function fakeStream() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string>)?.Range ?? ''
      const m = /bytes=(\d+)-(\d+)/.exec(range)!
      const start = Number(m[1])
      const end = Math.min(zip.length - 1, Number(m[2]))
      reads.push([start, end])
      return new Response(zip.slice(start, end + 1), { status: 206 })
    }),
  )
}

describe('ZIP listing by ranged reads', () => {
  beforeAll(async () => {
    zip = await buildZip()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    reads.length = 0
  })

  it('lists the contents without reading the whole archive', async () => {
    // A 6 MB archive (stored, not compressed): its list lives at the end, so only the end should be read.
    const w = new ZipWriter(new BlobWriter('application/zip'))
    const filler = new Uint8Array(6 * 1024 * 1024)
    for (let i = 0; i < filler.length; i += 65536) crypto.getRandomValues(filler.subarray(i, i + 65536))
    await w.add('big.bin', new BlobReader(new Blob([filler])), { level: 0 })
    await w.add('readme.md', new TextReader('hello'))
    const big = new Uint8Array(await (await w.close()).arrayBuffer())
    const keep = zip
    zip = big
    fakeStream()
    const z = await openZip('/stream/t/big.zip', zip.length)
    expect(z.items.map((i) => i.path).sort()).toEqual(['big.bin', 'readme.md'])
    const readBytes = reads.reduce((a, [s, e]) => a + (e - s + 1), 0)
    expect(readBytes).toBeLessThan(zip.length / 10)
    await z.close()
    zip = keep
  })

  it('lists a normal archive and leaves out macOS junk', async () => {
    fakeStream()
    const z = await openZip('/stream/t/a.zip', zip.length)
    const paths = z.items.map((i) => i.path).sort()
    expect(paths).toContain('readme.md')
    expect(paths).toContain('DCIM/2026-07/IMG_0001.txt')
    expect(paths.some((p) => p.startsWith('__MACOSX'))).toBe(false)
    await z.close()
  })

  it('adds folders that only exist implicitly, and lists a folder level at a time', async () => {
    fakeStream()
    const z = await openZip('/stream/t/a.zip', zip.length)
    const top = childrenOf(z.items, '').map((i) => i.name)
    expect(top).toEqual(expect.arrayContaining(['DCIM', 'deep', 'readme.md', 'secret.txt']))
    expect(top.indexOf('DCIM')).toBeLessThan(top.indexOf('readme.md')) // folders first
    expect(childrenOf(z.items, 'deep').map((i) => i.name)).toEqual(['er'])
    expect(childrenOf(z.items, 'DCIM/2026-07').map((i) => i.name)).toEqual(['IMG_0001.txt', 'IMG_0002.txt'])
    await z.close()
  })

  it('reads one entry on request', async () => {
    fakeStream()
    const z = await openZip('/stream/t/a.zip', zip.length)
    const item = z.items.find((i) => i.path === 'readme.md')!
    expect(new TextDecoder().decode(await z.bytes(item))).toBe('# Hello\n\nthis is the archive')
    await z.close()
  })

  it('marks entries that have their own password', async () => {
    fakeStream()
    const z = await openZip('/stream/t/a.zip', zip.length)
    expect(z.items.find((i) => i.path === 'secret.txt')!.encrypted).toBe(true)
    expect(z.items.find((i) => i.path === 'readme.md')!.encrypted).toBe(false)
    await z.close()
  })

  it('reports an unreadable archive instead of hanging', async () => {
    zip = new Uint8Array(200)
    fakeStream()
    await expect(openZip('/stream/t/b.zip', zip.length)).rejects.toBeTruthy()
    zip = await buildZip()
  })
})

describe('what opens from inside an archive', () => {
  const base = { dir: false, encrypted: false, size: 1000 }
  it('shows pictures and text-like files up to 50 MB', () => {
    for (const name of ['a.png', 'a.txt', 'a.md', 'a.json', 'a.csv', 'a.go']) expect(entryPreviewable({ ...base, name })).toBe(true)
  })
  it('does not open big, protected or other kinds', () => {
    expect(entryPreviewable({ ...base, name: 'a.txt', size: 51 * 1024 * 1024 })).toBe(false)
    expect(entryPreviewable({ ...base, name: 'a.txt', encrypted: true })).toBe(false)
    expect(entryPreviewable({ ...base, name: 'a.mp4' })).toBe(false)
    expect(entryPreviewable({ ...base, name: 'a.pdf' })).toBe(false)
    expect(entryPreviewable({ ...base, name: 'folder', dir: true })).toBe(false)
  })
  it('withImplicitFolders is idempotent', () => {
    const items = withImplicitFolders([{ path: 'a/b/c.txt', name: 'c.txt', dir: false, size: 1, date: null, encrypted: false, entry: null }])
    expect(items.filter((i) => i.dir).map((i) => i.path).sort()).toEqual(['a', 'a/b'])
    expect(withImplicitFolders(items)).toHaveLength(items.length)
  })
})
