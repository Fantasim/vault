import { ZipWriter } from '@zip.js/zip.js'
import { zipSegment } from '@/lib/names'
import { create } from 'zustand'
import { toast } from '@/components/ui/feedback'
import { messageFor } from '@/lib/api'
import { refreshDownloads } from './live'
import { holdLeavePrompt } from '@/features/upload/leave'
import { uniqueName } from './derive'
import { lockedStream } from './stream'
import { plainStream } from './read'
import { getIndex, useLibraryStore } from './store'
import type { LibFile, LibFolder } from './types'

// ---------- one file ----------

/** Downloads one file through the service worker (any size, straight to disk). The server records it in the file's history. */
export async function downloadFile(file: LibFile): Promise<void> {
  try {
    const stream = await lockedStream(file)
    // A navigation, not <a download>: Chromium sends downloads started by an anchor straight to the network and
    // skips the service worker (the address would answer 404). The worker's answer is an attachment, so the page stays.
    holdLeavePrompt()
    window.location.assign(stream.downloadUrl('single'))
    refreshDownloads()
    // The worker forgets a registration after 10 idle minutes; keep it for slow, long downloads.
    setTimeout(() => stream.forget(), 6 * 60 * 60 * 1000)
  } catch (e) {
    toast.error(messageFor(e))
  }
}

// ---------- several files or folders, as one .zip ----------

export interface DownloadJob {
  id: string
  name: string
  done: number
  total: number
  state: 'running' | 'done' | 'error' | 'cancelled'
  message?: string
}

interface JobsState {
  jobs: DownloadJob[]
  patch: (id: string, p: Partial<DownloadJob>) => void
  add: (j: DownloadJob) => void
  remove: (id: string) => void
}

export const useDownloadJobs = create<JobsState>((set) => ({
  jobs: [],
  add: (j) => set((s) => ({ jobs: [...s.jobs, j] })),
  patch: (id, p) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) })),
  remove: (id) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) })),
}))

const aborts = new Map<string, AbortController>()
export function cancelDownload(id: string): void {
  aborts.get(id)?.abort()
}

/** Where the zip goes. */
export interface ZipSink {
  stream: WritableStream<Uint8Array>
  /** Called after the zip is closed (hands a Blob to the browser when there was no file to write to) */
  finish(): Promise<void>
}

/** Largest zip built in memory when the browser cannot write to a file as it goes. */
export const BLOB_FALLBACK_MAX = 1.5 * 1024 ** 3

type SavePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
  createWritable(): Promise<WritableStream<Uint8Array>>
}>

/** Must run inside the click that asked for the download (the save dialog needs it). */
export async function pickSink(name: string, total: number): Promise<ZipSink> {
  const picker = (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  if (picker) {
    const handle = await picker({ suggestedName: name, types: [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }] })
    return { stream: await handle.createWritable(), finish: async () => undefined }
  }
  if (total > BLOB_FALLBACK_MAX) {
    throw new Error(
      "This browser can't save a download this big as one file. Use Chrome or Edge, or download the files one at a time.",
    )
  }
  const parts: Uint8Array<ArrayBuffer>[] = []
  return {
    stream: new WritableStream<Uint8Array>({
      write(chunk) {
        parts.push(chunk.slice() as Uint8Array<ArrayBuffer>)
      },
    }),
    finish: async () => {
      const url = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }))
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
  }
}

export interface ZipEntry {
  path: string
  file: LibFile
}

/** Files at the top plus everything inside the chosen folders, with the member's own folder names as paths. */
export function planZip(files: LibFile[], folders: LibFolder[]): ZipEntry[] {
  const idx = getIndex(useLibraryStore.getState())
  const out: ZipEntry[] = []
  // Names already used in each zip folder: a second file of the same name becomes "name (2).ext".
  const taken = new Map<string, Set<string>>()
  const add = (dir: string, f: LibFile) => {
    const used = taken.get(dir.toLowerCase()) ?? new Set<string>()
    taken.set(dir.toLowerCase(), used)
    const seg = uniqueName(zipSegment(f.name), used)
    used.add(seg.toLowerCase())
    out.push({ path: dir ? `${dir}/${seg}` : seg, file: f })
  }
  const walk = (folder: LibFolder, dir: string) => {
    const here = dir ? `${dir}/${zipSegment(folder.name)}` : zipSegment(folder.name)
    const kids = idx.children.get(folder.id)
    if (!kids) return
    for (const f of kids.files) add(here, f)
    for (const k of kids.folders) walk(k, here)
  }
  for (const f of files) add('', f)
  for (const fo of folders) walk(fo, '')
  return out
}

const STORED_KINDS = new Set(['photo', 'video', 'music', 'pdf', 'archive'])

export interface DownloadManyOptions {
  /** Tests (and a future service-worker route) supply their own sink */
  sink?: ZipSink
}

/**
 * Several files, or a folder, as one .zip written as it goes: each file is unlocked on this device chunk by chunk and
 * every read is marked as a folder download for each file's history. Nothing is kept on the server.
 */
export async function downloadMany(
  files: LibFile[],
  folders: LibFolder[] = [],
  zipName?: string,
  opts: DownloadManyOptions = {},
): Promise<void> {
  const entries = planZip(files, folders)
  if (!entries.length) {
    toast('There are no files in there to download.')
    return
  }
  const total = entries.reduce((n, e) => n + e.file.size, 0)
  const name = zipName ?? (folders.length === 1 && !files.length ? `${folders[0]!.name}.zip` : 'Vault files.zip')
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  let sink: ZipSink
  try {
    sink = opts.sink ?? (await pickSink(name, total))
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return // the person closed the save dialog
    toast.error(e instanceof Error ? e.message : messageFor(e))
    return
  }
  const jobs = useDownloadJobs.getState()
  jobs.add({ id, name, done: 0, total, state: 'running' })
  const ctl = new AbortController()
  aborts.set(id, ctl)
  let done = 0
  const zw = new ZipWriter(sink.stream, { zip64: true, useWebWorkers: false, level: 5 })
  try {
    for (const e of entries) {
      ctl.signal.throwIfAborted()
      const body = plainStream(e.file, {
        download: true,
        via: 'folder',
        signal: ctl.signal,
        onBytes: (n) => {
          done += n
          useDownloadJobs.getState().patch(id, { done })
        },
      })
      await zw.add(e.path, body, {
        level: STORED_KINDS.has(e.file.kind) ? 0 : 5,
        lastModDate: new Date(e.file.mtime ?? e.file.created),
        zip64: e.file.size > 3.9 * 1024 ** 3,
        signal: ctl.signal,
      })
    }
    await zw.close()
    await sink.finish()
    useDownloadJobs.getState().patch(id, { state: 'done', done: total })
    refreshDownloads()
  } catch (e) {
    const cancelled = ctl.signal.aborted
    try {
      await sink.stream.abort(e)
    } catch {
      // the writer still holds the stream; the browser drops it
    }
    useDownloadJobs.getState().patch(id, {
      state: cancelled ? 'cancelled' : 'error',
      message: cancelled ? 'Cancelled.' : messageFor(e),
    })
    if (!cancelled) toast.error(messageFor(e))
  } finally {
    aborts.delete(id)
  }
}
