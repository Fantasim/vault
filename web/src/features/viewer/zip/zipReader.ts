import { BlobWriter, Reader, Uint8ArrayWriter, ZipReader, configure, type Entry } from '@zip.js/zip.js'
import { readRange } from '../ranges'

// The listing of a ZIP is read from its end (the central directory), so a 640 MB archive opens after a few small
// reads of the unlocked file, not after downloading it. Entries are read one by one when asked for.

configure({ useWebWorkers: false })

/** zip.js Reader over a file served by the service worker (ranged reads). */
export class RangeReader extends Reader<string> {
  constructor(
    private url: string,
    size: number,
    private signal?: AbortSignal,
  ) {
    super(url)
    this.size = size
  }
  async readUint8Array(index: number, length: number): Promise<Uint8Array> {
    if (index >= this.size || length <= 0) return new Uint8Array(0)
    return readRange(this.url, index, Math.min(this.size, index + length) - 1, this.signal)
  }
}

export interface ZipItem {
  /** Full path inside the archive, folders without the trailing slash */
  path: string
  name: string
  dir: boolean
  size: number
  date: Date | null
  encrypted: boolean
  entry: Entry | null
}

export interface OpenedZip {
  items: ZipItem[]
  totalSize: number
  close(): Promise<void>
  bytes(item: ZipItem): Promise<Uint8Array<ArrayBuffer>>
  blob(item: ZipItem): Promise<Blob>
}

function itemOf(e: Entry): ZipItem {
  const path = e.filename.replace(/\/+$/, '')
  return {
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    dir: e.directory,
    size: e.directory ? 0 : e.uncompressedSize,
    date: e.lastModDate ?? null,
    encrypted: e.encrypted,
    entry: e,
  }
}

/** Adds the folders that only exist implicitly ("a/b/c.txt" without an "a/" entry) so navigation always works. */
export function withImplicitFolders(items: ZipItem[]): ZipItem[] {
  const have = new Set(items.filter((i) => i.dir).map((i) => i.path))
  const extra: ZipItem[] = []
  for (const it of items) {
    const parts = it.path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const p = parts.slice(0, i).join('/')
      if (!have.has(p)) {
        have.add(p)
        extra.push({ path: p, name: parts[i - 1]!, dir: true, size: 0, date: null, encrypted: false, entry: null })
      }
    }
  }
  return [...items, ...extra]
}

/** Direct children of a folder ("" = top), folders first, then by name. */
export function childrenOf(items: ZipItem[], dir: string): ZipItem[] {
  const prefix = dir ? dir + '/' : ''
  return items
    .filter((i) => i.path.startsWith(prefix) && i.path.length > prefix.length && !i.path.slice(prefix.length).includes('/'))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

export async function openZip(url: string, size: number, signal?: AbortSignal): Promise<OpenedZip> {
  const reader = new ZipReader(new RangeReader(url, size, signal))
  const entries = await reader.getEntries()
  const items = withImplicitFolders(entries.filter((e) => !e.filename.startsWith('__MACOSX/')).map(itemOf))
  return {
    items,
    totalSize: items.reduce((a, i) => a + i.size, 0),
    close: () => reader.close(),
    bytes: async (item) => {
      if (!item.entry || item.entry.directory) throw new Error('not a file')
      return (await item.entry.getData!(new Uint8ArrayWriter())) as Uint8Array<ArrayBuffer>
    },
    blob: async (item) => {
      if (!item.entry || item.entry.directory) throw new Error('not a file')
      return item.entry.getData!(new BlobWriter())
    },
  }
}
