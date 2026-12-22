import PQueue from 'p-queue'
import { cleanName } from '@/lib/names'
import { queryClient } from '@/app/query'
import { ApiError, api, messageFor, messageForCode, qk, type DupInfo, type Me } from '@/lib/api'
import { MAX_FILE, chunkCount, encryptFileKey, encryptMeta, encryptThumb, fingerprint, sizeCt, type FileMeta } from '@/lib/crypto'
import { createSlots } from '@/lib/crypto/slots'
import { encryptedChunks, lockedBlob, newFileId, newFileKey, type LockedChunk } from '@/lib/files'
import { useSession } from '@/lib/state/session'
import { formatBytes } from '@/components/format'
import { extOf, kindForExt } from '@/components/ui/kinds'
import { makeThumbnail, readSongTags, type MadeThumb } from '@/features/thumbs'
import { waitOnline } from '@/features/library/connectivity'
import { lightAfterAdd } from '@/features/light/engine'
import { afterChange } from '@/features/library/live'
import { getFileKey } from '@/features/library/keys'
import { decodeFile } from '@/features/library/decode'
import { pathLabel, uniqueName } from '@/features/library/derive'
import { createFolder, keyForUnlocked, restoreItems, takenNames } from '@/features/library/ops'
import { addFileLocally, libraryContext, syncNow, useLibraryStore } from '@/features/library/store'
import { runPreAdd, type AddEntry } from './pre-add'
import { TERMINAL, useUploads, type UploadItem } from './store'

export const FILES_AT_ONCE = 3
/** Pieces in flight per big file, and across all big files together (one slow line must not be filled with a dozen at once) */
export const CHUNKS_IN_FLIGHT = 4
export const CHUNKS_IN_FLIGHT_TOTAL = 4 // a browser keeps 6 connections per site: two stay free for the small calls (check, start, finish)
/** Files up to this size use their own "fast lane": they never wait behind a big video */
export const SMALL_FILE = 8 * 1024 * 1024
const CHECKS_SMALL = 4
const CHECKS_BIG = 2
const SENDS_SMALL = 4
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16000]
/** Network calls give up after this long and are retried (a request that never answers must not freeze a row) */
const CALL_TIMEOUT_MS = 30_000
let thumbTimeoutMs = 8_000
/** Tests: shorten the wait for a thumbnail. */
export function __setThumbTimeout(ms: number | null): void {
  thumbTimeoutMs = ms ?? 8_000
}
const PIECE_TIMEOUT_MS = 240_000

type Lane = 'small' | 'big'

let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** Tests: skip the waiting between retries. */
export function __setSleep(fn: ((ms: number) => Promise<void>) | null): void {
  sleep = fn ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
}

// Created on first use (p-queue needs real event classes, which a test double of the page lacks). Small files and big
// files have separate lanes, so a few bytes of JSON are never stuck behind a 40 MB video.
const queues = new Map<string, PQueue>()
function q(name: string, concurrency: number): PQueue {
  let x = queues.get(name)
  if (!x) queues.set(name, (x = new PQueue({ concurrency })))
  return x
}
const checkQueue = {
  add: <T,>(fn: () => Promise<T>, lane: Lane = 'big') => q(`check-${lane}`, lane === 'small' ? CHECKS_SMALL : CHECKS_BIG).add(fn),
  clear: () => {
    for (const [k, v] of queues) if (k.startsWith('check-')) v.clear()
  },
}
const sendQueue = {
  add: <T,>(fn: () => Promise<T>, lane: Lane = 'big') => q(`send-${lane}`, lane === 'small' ? SENDS_SMALL : FILES_AT_ONCE).add(fn),
  clear: () => {
    for (const [k, v] of queues) if (k.startsWith('send-')) v.clear()
  },
}

/** A counting lock for the pieces of big files: FIFO, abortable. */
class Slots {
  private free: number
  private waiters: (() => void)[] = []
  constructor(n: number) {
    this.free = n
  }
  async take(signal: AbortSignal): Promise<() => void> {
    if (this.free > 0) this.free--
    else
      await new Promise<void>((resolve, reject) => {
        const w = () => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }
        const onAbort = () => {
          const i = this.waiters.indexOf(w)
          if (i >= 0) this.waiters.splice(i, 1)
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        }
        this.waiters.push(w)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.waiters.shift()
      if (next) next()
      else this.free++
    }
  }
}
const pieceSlots = new Slots(CHUNKS_IN_FLIGHT_TOTAL)

const laneOf = (entry: AddEntry): Lane => (Math.max(entry.file.size, entry.source?.size ?? 0) <= SMALL_FILE ? 'small' : 'big')

/** A call to the server that must answer within `ms`; a late answer is dropped and the call counts as a network problem. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new ApiError(0, 'timeout', `${what} is taking too long.`)), ms)
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    )
  })
}
async function callWithRetry<T>(fn: () => Promise<T>, what: string, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await within(fn(), CALL_TIMEOUT_MS, what)
    } catch (e) {
      if (signal?.aborted) throw e
      const retry = e instanceof ApiError && (e.code === 'timeout' || e.code === 'network' || e.status >= 500)
      if (!retry || attempt >= 2) throw e
      await sleep(RETRY_DELAYS[attempt]!)
    }
  }
}

interface Runtime {
  /** The name this file will get, decided before sending (a "keep both" number is added when the name was taken) */
  name?: string
  entry: AddEntry
  batch: Batch
  abort: AbortController
  fp?: string
  srcFp?: string
  /** Set while the item sits in the sending stage */
  uploadId?: string
}
const runtimes = new Map<string, Runtime>()

interface Batch {
  id: string
  target: string
  /** folder path cache: "parentId/name" -> folder id */
  folders: Map<string, Promise<string>>
  /** lower-cased names this batch has already placed, per folder */
  placed: Map<string, Set<string>>
  /** names taken in each destination (folder id or new path): what is there plus what earlier files of this batch will take */
  reserved: Map<string, Set<string>>
  /** the one answer to "that name is taken" for the whole batch */
  clash?: Promise<boolean>
}

/** Development builds log where each file is; a file that sits still can be found in the console. */
function trace(id: string, what: string): void {
  if (import.meta.env?.DEV) console.debug(`[upload] ${id}: ${what}`)
}

const ui = () => useUploads.getState()
const lib = () => useLibraryStore.getState()

// ---------------------------------------------------------------- helpers

async function getMe(): Promise<Me> {
  return queryClient.fetchQuery({ queryKey: qk.me, queryFn: api.me, staleTime: 5_000 })
}

function refreshAccount(): void {
  afterChange() // the figures, here and in the member's other tabs
}

function metaKey(): CryptoKey {
  const c = libraryContext()
  if (!c) throw new ApiError(0, 'error', 'Vault is not ready yet. Try again in a moment.')
  return c.metaKey
}

function fpKey(): CryptoKey {
  const k = useSession.getState().keys?.fpKey
  if (!k) throw new ApiError(0, 'error', 'Vault is not ready yet. Try again in a moment.')
  return k
}

let askSeq = 0
const askId = () => `ask-${++askSeq}`

// Throttled progress: a few updates a second per item are plenty for the eye.
const lastPatch = new Map<string, number>()
function patchProgress(id: string, p: Partial<UploadItem>): void {
  const t = Date.now()
  if (t - (lastPatch.get(id) ?? 0) < 120) return
  lastPatch.set(id, t)
  ui().patch(id, p)
}

// Speed over the last 8 seconds.
const samples: [number, number][] = []
let lastSpeedAt = 0
function recordBytes(n: number): void {
  const t = Date.now()
  samples.push([t, n])
  while (samples.length && t - samples[0]![0] > 8000) samples.shift()
  if (t - lastSpeedAt > 500) {
    lastSpeedAt = t
    const span = Math.max(1000, t - (samples[0]?.[0] ?? t))
    ui().setSpeed(samples.reduce((a, s) => a + s[1], 0) / (span / 1000))
  }
}

function waitUnpaused(signal: AbortSignal): Promise<void> {
  if (!ui().paused) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const off = useUploads.subscribe((s) => {
      if (!s.paused) done()
    })
    const onAbort = () => {
      off()
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const done = () => {
      off()
      signal.removeEventListener('abort', onAbort)
      resolve()
    }
    signal.addEventListener('abort', onAbort)
  })
}

async function probe(): Promise<boolean> {
  try {
    await api.state()
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- the check ("do I have it already?")

const checkWaiting: { fps: string[]; resolve: (m: Record<string, DupInfo>) => void; reject: (e: unknown) => void }[] = []
let checkTimer: ReturnType<typeof setTimeout> | null = null

/** Gathers the questions of the next moments into one /api/check call (500 fingerprints at most per call). */
function checkFps(fps: string[]): Promise<Record<string, DupInfo>> {
  return new Promise((resolve, reject) => {
    checkWaiting.push({ fps, resolve, reject })
    checkTimer ??= setTimeout(flushChecks, 40)
  })
}

async function flushChecks(): Promise<void> {
  checkTimer = null
  const waiting = checkWaiting.splice(0)
  const all = [...new Set(waiting.flatMap((w) => w.fps))]
  const merged: Record<string, DupInfo> = {}
  try {
    for (let i = 0; i < all.length; i += 500) {
      const r = await callWithRetry(() => api.check(all.slice(i, i + 500)), 'Checking')
      Object.assign(merged, r.dups)
    }
    for (const w of waiting) w.resolve(merged)
  } catch (e) {
    for (const w of waiting) w.reject(e)
  }
}

// ---------------------------------------------------------------- adding

export interface AddTarget {
  folderId: string
}

/** Folder entries and name for the "Add the folder …?" confirmation. */
function folderDropInfo(entries: AddEntry[]): { name: string; tops: number; folders: number; files: number; bytes: number; sample: string } | null {
  const withPath = entries.filter((e) => e.path.length > 0)
  if (!withPath.length) return null
  const tops = new Set(withPath.map((e) => e.path[0]!))
  const dirs = new Set<string>()
  for (const e of withPath) for (let i = 1; i <= e.path.length; i++) dirs.add(e.path.slice(0, i).join('/'))
  const name = tops.size === 1 ? [...tops][0]! : `${tops.size} folders`
  return {
    name,
    tops: tops.size,
    folders: dirs.size - tops.size, // folders inside the dropped one(s)
    files: withPath.length,
    bytes: withPath.reduce((n, e) => n + e.file.size, 0),
    sample: [...tops][0]!,
  }
}

/**
 * Adds files (picked, dropped or from the phone) to a folder. Folders keep their structure. Each file is checked
 * (already here?), locked on this device and sent in 4 MB pieces, resuming where it stopped if it was added before.
 */
export async function addFiles(input: AddEntry[], target: AddTarget): Promise<void> {
  if (!input.length) return
  const me = await getMe().catch(() => null)
  if (me?.disabled) {
    ui().setNotice({ kind: 'paused-account' })
    ui().setOpen(true)
    return
  }
  const into = pathLabel(lib().folders, target.folderId)
  const drop = folderDropInfo(input)
  if (drop) {
    const ok = await new Promise<boolean>((resolve) =>
      ui().pushAsk({ id: askId(), kind: 'folder', name: drop.name, tops: drop.tops, folders: drop.folders, files: drop.files, bytes: drop.bytes, into, sample: drop.sample, resolve }),
    )
    if (!ok) return
  }

  const entries = await runPreAdd(input)
  if (!entries || !entries.length) return

  const batch: Batch = { id: `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, target: target.folderId, folders: new Map(), placed: new Map(), reserved: new Map() }
  const items: UploadItem[] = entries.map((e, i) => {
    const kind = kindForExt(extOf(e.file.name))
    const item: UploadItem = {
      id: `${batch.id}-${i}`,
      batch: batch.id,
      name: e.file.name,
      size: e.file.size,
      kind,
      folderId: target.folderId,
      where: into,
      state: 'queued',
      sent: 0,
      checked: 0,
      continued: false,
      smaller: Boolean(e.smaller || e.source),
    }
    if (e.file.size > MAX_FILE && !e.prepare) {
      item.state = 'too-big'
      item.message = `${e.file.name} is ${formatBytes(e.file.size)}: the limit is 20 GB.`
      item.canShrink = kind === 'video'
    }
    return item
  })
  entries.forEach((e, i) => runtimes.set(items[i]!.id, { entry: e, batch, abort: new AbortController() }))
  ui().add(items)
  ui().setLastFolder(target.folderId)

  const eligible = items.filter((i) => ui().items.find((x) => x.id === i.id)?.state === 'queued')
  const remaining = me && me.quota !== null ? me.quota - me.used : null
  // the size as it is now: a file made smaller in its row is counted at its new size
  const sizeNow = (i: UploadItem) => ui().items.find((x) => x.id === i.id)?.size ?? i.size
  const needs = (list: UploadItem[]) => list.reduce((n, i) => n + sizeCt(sizeNow(i)), 0)

  const laneFor = (i: UploadItem): Lane => (runtimes.get(i.id) ? laneOf(runtimes.get(i.id)!.entry) : 'big')
  if (remaining !== null && needs(eligible) > remaining) {
    // It may still fit once the files already here are skipped, so check everything before deciding.
    await Promise.all(eligible.map((i) => stagePrepare(i.id).then((ok) => (ok ? checkQueue.add(() => stageCheck(i), laneFor(i)) : undefined))))
    const survivors = eligible.filter((i) => ui().items.find((x) => x.id === i.id)?.state === 'ready')
    if (needs(survivors) > remaining) {
      const answer = await new Promise<'fit' | 'cancel'>((resolve) =>
        ui().pushAsk({ id: askId(), kind: 'no-space', needed: needs(survivors), left: remaining, used: me!.used, quota: me!.quota!, resolve }),
      )
      if (answer === 'cancel') {
        ui().patchMany(survivors.map((i) => i.id), { state: 'skipped', message: 'Left out: not enough space.' })
        return
      }
      let left = remaining
      for (const i of survivors) {
        if (sizeCt(sizeNow(i)) <= left) left -= sizeCt(sizeNow(i))
        else ui().patch(i.id, { state: 'no-space', message: `Not enough space for ${i.name}.` })
      }
    }
    for (const i of survivors) void afterCheck(i.id, laneFor(i))
    return
  }
  // Enough room: each file goes on to sending as soon as its own check is done.
  for (const i of eligible) {
    void stagePrepare(i.id).then((ok) => (ok ? checkQueue.add(() => stageCheck(i), laneFor(i)).then(() => afterCheck(i.id, laneFor(i))) : undefined))
  }
}

// ---------------------------------------------------------------- stage 0: make smaller

// Making smaller is heavy: one video at a time (the encoder is the machine's), two photos at a time.
const videoPrep = createSlots(1)
const photoPrep = createSlots(2)

/**
 * A file the batch asked to make smaller is made smaller in its own row first ("Making smaller · 40 %"), while the app
 * stays usable; the row can be cancelled. If it cannot be made smaller, the original goes on. false: the row was left out.
 */
async function stagePrepare(id: string): Promise<boolean> {
  const rt = runtimes.get(id)
  if (!rt) return false
  const prepare = rt.entry.prepare
  if (!prepare) return true
  const { signal } = rt.abort
  let release: (() => void) | undefined
  try {
    release = await (rt.entry.prepareKind === 'video' ? videoPrep : photoPrep).take(signal)
    ui().patch(id, { state: 'smaller', message: 'Making smaller' })
    const next = await prepare(signal, (f) => patchProgress(id, { message: `Making smaller · ${Math.round(Math.min(1, Math.max(0, f)) * 100)} %` }))
    rt.entry = { ...next, prepare: undefined, prepareKind: undefined }
  } catch {
    if (signal.aborted) return false
    rt.entry = { ...rt.entry, prepare: undefined, prepareKind: undefined } // keep the original
  } finally {
    release?.()
    lastPatch.delete(id)
  }
  if (signal.aborted || !runtimes.has(id)) return false
  const file = rt.entry.file
  const smaller = Boolean(rt.entry.smaller || rt.entry.source)
  if (file.size > MAX_FILE) {
    ui().patch(id, {
      state: 'too-big',
      name: file.name,
      size: file.size,
      smaller,
      message: `${file.name} is ${formatBytes(file.size)}: the limit is 20 GB.`,
      canShrink: !smaller && kindForExt(extOf(file.name)) === 'video',
    })
    return false
  }
  ui().patch(id, { state: 'queued', name: file.name, size: file.size, smaller, message: undefined })
  return true
}

// ---------------------------------------------------------------- stage 1: check

function dupMessage(info: DupInfo): string {
  const f = lib().files.get(info.file)
  const where = f ? pathLabel(lib().folders, f.folder) : null
  if (info.deleted) return 'In Recently deleted · Restore it instead'
  const base = where ? `Already in ${where}` : 'Already in your files'
  return info.smaller ? `${base} (made smaller)` : base
}

/** Pieces being read and hashed at once, across every file being checked (each piece holds 4 MiB while it is hashed). */
const hashSlots = createSlots()

async function stageCheck(item: UploadItem): Promise<void> {
  const rt = runtimes.get(item.id)
  if (!rt) return
  try {
    ui().patch(item.id, { state: 'checking', checked: 0 })
    const signal = rt.abort.signal
    // The file and (when it was made smaller) its original are read together, drawing on the one shared budget of pieces.
    // If either fails the other one stops reading.
    const both = new AbortController()
    const onAbort = () => both.abort(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    let fp: string
    try {
      const mine = fingerprint(fpKey(), rt.entry.file, {
        signal: both.signal,
        slots: hashSlots,
        onProgress: (d, t) => patchProgress(item.id, { checked: t ? d / t : 1 }),
      })
      const original = rt.entry.source ? fingerprint(fpKey(), rt.entry.source, { signal: both.signal, slots: hashSlots }) : undefined
      ;[fp, rt.srcFp] = await Promise.all([mine, original]).catch((e) => {
        both.abort()
        throw e
      })
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
    rt.fp = fp
    const dups = await checkFps([fp, ...(rt.srcFp ? [rt.srcFp] : [])])
    const info = dups[fp] ?? (rt.srcFp ? dups[rt.srcFp] : undefined)
    if (info) {
      ui().patch(item.id, info.deleted ? { state: 'in-bin', message: dupMessage(info), dupFile: info.file } : { state: 'duplicate', message: dupMessage(info), dupFile: info.file })
      return
    }
    ui().patch(item.id, { state: 'ready', checked: 1 })
  } catch (e) {
    if (rt.abort.signal.aborted) return
    ui().patch(item.id, { state: 'error', message: messageFor(e) })
  }
}

// ---------------------------------------------------------------- stage 2: send

async function resolveFolder(batch: Batch, path: string[]): Promise<string> {
  let parent = batch.target
  for (const raw of path) {
    const name = cleanName(raw.trim())
    if (!raw.trim()) continue
    const key = `${parent}/${name.toLowerCase()}`
    let p = batch.folders.get(key)
    if (!p) {
      const existing = [...lib().folders.values()].find((f) => f.parent === parent && !f.deletedAt && f.name.toLowerCase() === name.toLowerCase())
      const parentId = parent
      p = existing ? Promise.resolve(existing.id) : createFolder(parentId, name).then((f) => f.id)
      batch.folders.set(key, p)
    }
    parent = await p
  }
  return parent
}

/** The folder a file will land in, when it already exists (a dropped folder may not exist yet: then nothing clashes). */
function existingFolder(batch: Batch, path: string[]): string | null {
  let parent = batch.target
  for (const raw of path) {
    if (!raw.trim()) continue
    const name = cleanName(raw.trim()).toLowerCase()
    const hit = [...lib().folders.values()].find((f) => f.parent === parent && !f.deletedAt && f.name.toLowerCase() === name)
    if (!hit) return null
    parent = hit.id
  }
  return parent
}

/**
 * Same name as a file already in the folder (or as another file of this batch): Vault never replaces. Only a file that
 * passed the "already here?" check gets here. The question is asked ONCE for the whole batch; the file waits ("Waiting")
 * without holding a sending slot, so nothing sits at "Locking and sending" behind a question. "Keep both" saves the
 * new file with a number; the other answer leaves it out.
 */
async function clashGate(id: string): Promise<void> {
  const rt = runtimes.get(id)
  if (!rt) return
  const folder = existingFolder(rt.batch, rt.entry.path)
  const key = folder ?? `new:${rt.entry.path.join('/')}`
  let names = rt.batch.reserved.get(key)
  if (!names) rt.batch.reserved.set(key, (names = new Set(folder !== null ? takenNames(folder) : [])))
  const name = cleanName(rt.entry.file.name)
  if (!names.has(name.toLowerCase())) {
    names.add(name.toLowerCase())
    return
  }
  const where = pathLabel(lib().folders, rt.batch.target)
  rt.batch.clash ??= new Promise<boolean>((resolve) => ui().pushAsk({ id: askId(), kind: 'clash', names: [name], folder: where, resolve }))
  const keep = await rt.batch.clash
  if (!runtimes.get(id)) return // cancelled while the question was open
  if (!keep) {
    ui().patch(id, { state: 'skipped', message: 'Left out: there was already a file with this name.' })
    runtimes.delete(id)
    return
  }
  const unique = uniqueName(name, names)
  names.add(unique.toLowerCase())
  rt.name = unique
  ui().patch(id, { name: unique })
}

/** After a file's check: ask about a taken name if needed, then hand it to the sending lane. */
async function afterCheck(id: string, lane: Lane): Promise<void> {
  if (ui().items.find((x) => x.id === id)?.state !== 'ready') return
  await clashGate(id)
  if (ui().items.find((x) => x.id === id)?.state === 'ready') void sendQueue.add(() => stageSend(id), lane)
}

function isRetryable(e: unknown): boolean {
  return e instanceof ApiError && (e.status >= 500 || e.code === 'bad_chunk' || e.code === 'storage_down' || e.code === 'timeout')
}

async function stageSend(id: string): Promise<void> {
  const rt = runtimes.get(id)
  const cur = ui().items.find((i) => i.id === id)
  if (!rt || !cur || cur.state !== 'ready') return
  const { signal } = rt.abort
  try {
    await waitUnpaused(signal)
    ui().patch(id, { state: 'sending' })
    const folderId = await resolveFolder(rt.batch, rt.entry.path)
    const where = pathLabel(lib().folders, folderId)

    // The name was settled before anything started (settleNameClashes). Vault never replaces a file: if the name got
    // taken in the meantime (another tab, another batch), the new file simply gets a number, without a question.
    let name = rt.name ?? cleanName(rt.entry.file.name)
    const taken = takenNames(folderId)
    const placed = rt.batch.placed.get(folderId) ?? new Set<string>()
    rt.batch.placed.set(folderId, placed)
    if (taken.has(name.toLowerCase()) || placed.has(name.toLowerCase())) name = uniqueName(name, new Set([...taken, ...placed]))
    placed.add(name.toLowerCase())
    ui().patch(id, { folderId, where, name })

    const file = rt.entry.file
    // A thumbnail is nice to have, never worth waiting for: after a few seconds the file goes on with a plain tile.
    let thumb: MadeThumb | null = null
    {
      const tAbort = new AbortController()
      const timer = setTimeout(() => tAbort.abort(), thumbTimeoutMs)
      try {
        thumb = await Promise.race([
          makeThumbnail(file, name, file.type, { signal: tAbort.signal }),
          new Promise<null>((resolve) => tAbort.signal.addEventListener('abort', () => resolve(null), { once: true })),
        ])
      } catch {
        thumb = null
      } finally {
        clearTimeout(timer)
      }
    }
    trace(id, 'thumbnail done')

    const ext = extOf(name)
    const kind = kindForExt(ext)
    const meta: FileMeta = { name, type: file.type || 'application/octet-stream', size: file.size }
    if (file.lastModified) meta.mtime = file.lastModified
    // The date the picture was taken: from the make-smaller step when it ran, else from the picture's own details.
    const taken_ = rt.entry.taken ?? thumb?.taken
    if (taken_ !== undefined) meta.taken = taken_
    const w = rt.entry.w ?? thumb?.w
    const h = rt.entry.h ?? thumb?.h
    // A song's title and artist go into its locked details, so listing the music never has to read the song itself.
    const song = kind === 'music' ? await within(readSongTags(file), thumbTimeoutMs, 'Reading the song').catch(() => undefined) : undefined
    if (song) {
      meta.title = song.title ?? ''
      if (song.artist) meta.artist = song.artist
      if (song.album) meta.album = song.album
    }
    const dur = rt.entry.dur ?? thumb?.dur ?? song?.duration
    if (w) meta.w = w
    if (h) meta.h = h
    if (dur) meta.dur = dur
    if (rt.entry.smaller || rt.entry.source) meta.smaller = true

    const newId = newFileId()
    const fresh = await newFileKey()
    const n = chunkCount(file.size)
    const startBody = {
      id: newId,
      folder: folderId,
      size: file.size,
      chunks: n,
      fp: rt.fp!,
      src_fp: rt.srcFp,
      key_wrap: await encryptFileKey(metaKey(), fresh.raw, newId),
      meta: await encryptMeta(metaKey(), meta, newId),
      ext,
      kind,
    }
    const start = await callWithRetry(() => api.startUpload(startBody), 'Starting', signal)
    // Resuming: the server hands back the id and the key the first attempt used.
    const fileId = start.id
    if (signal.aborted) {
      // Cancelled while the server was answering: give the reservation back at once.
      void api.cancelUpload(fileId).catch(() => undefined)
      return
    }
    trace(id, `started ${fileId} have=${start.have.length}/${n}`)
    const fileKey = start.resume && start.key_wrap ? await getFileKey({ id: fileId, keyWrap: start.key_wrap }) : fresh.key
    rt.uploadId = fileId
    const have = new Set(start.have)
    const sizeOfChunk = (i: number) => Math.min(4 * 1024 * 1024, file.size - i * 4 * 1024 * 1024)
    let sent = 0
    for (const i of have) sent += Math.max(0, sizeOfChunk(i))
    ui().patch(id, { sent, continued: Boolean(start.resume), message: start.resume ? `Continuing · ${Math.round((sent / Math.max(1, file.size)) * 100)} % already sent` : undefined })

    await sendChunks(id, rt, fileId, fileKey, have, (bytes) => {
      sent = Math.max(0, Math.min(file.size, sent + bytes))
      if (bytes > 0) recordBytes(bytes)
      patchProgress(id, { sent })
    })
    ui().patch(id, { sent: file.size })
    trace(id, 'all pieces sent')

    let row = await finishWithRetry(id, rt, { fileId, folderId, keyWrap: start.key_wrap || startBody.key_wrap }, fileKey, have, (b) => b > 0 && recordBytes(b))
    if (thumb) {
      try {
        const sealed = await encryptThumb(fileKey, new Uint8Array(await thumb.blob.arrayBuffer()), fileId)
        await within(api.putThumb(fileId, sealed as Uint8Array<ArrayBuffer>), 15_000, 'Saving the picture')
        row = { ...row, thumb: true }
      } catch {
        // no thumbnail; the viewers make one the first time the file is opened
      }
    }
    const libFile = await decodeFile(metaKey(), row)
    addFileLocally(libFile)
    ui().patch(id, { state: 'done', message: undefined, fileId })
    lightAfterAdd(libFile, file)
    runtimes.delete(id)
    refreshAccount()
    void syncNow()
  } catch (e) {
    if (signal.aborted) return
    failItem(id, e)
  } finally {
    lastPatch.delete(id)
  }
}

async function sendChunks(
  id: string,
  rt: Runtime,
  fileId: string,
  fileKey: CryptoKey,
  have: Set<number>,
  onBytes: (n: number) => void,
): Promise<void> {
  const { signal } = rt.abort
  const inflight = new Set<Promise<void>>()
  let failure: unknown
  const small = laneOf(rt.entry) === 'small'
  const sendOne = async (c: LockedChunk) => {
    const plainLen = c.length - 28
    // One body of `iv || ct`, built once: every retry sends this same Blob (the parts are not joined in page memory).
    const body = lockedBlob(c)
    let counted = 0 // plain bytes of this piece already reported
    const report = (to: number) => {
      const next = Math.max(0, Math.min(plainLen, to))
      if (next !== counted) onBytes(next - counted)
      counted = next
    }
    for (let attempt = 0; ; attempt++) {
      await waitUnpaused(signal)
      // Small files skip the shared cap (they are one or two pieces); big files share 4 pieces in flight.
      const release = small ? null : await pieceSlots.take(signal)
      try {
        await api.putChunk(fileId, c.i, body, signal, {
          timeoutMs: PIECE_TIMEOUT_MS,
          onProgress: (loaded, total) => report(Math.round((loaded / Math.max(1, total)) * plainLen)),
        })
        report(plainLen)
        have.add(c.i)
        return
      } catch (e) {
        report(0) // what was counted for a piece that did not arrive is taken back
        if (signal.aborted) throw e
        if (e instanceof ApiError && e.code === 'network') {
          // The connection dropped: wait here, keep everything already sent, and carry on by itself.
          ui().patch(id, { state: 'paused', message: 'Paused: no connection' })
          await waitOnline(signal, probe)
          ui().patch(id, { state: 'sending', message: undefined })
          attempt = Math.max(0, attempt - 1)
          continue
        }
        if (isRetryable(e) && attempt < RETRY_DELAYS.length) {
          await sleep(RETRY_DELAYS[attempt]!)
          continue
        }
        throw e
      } finally {
        release?.()
      }
    }
  }
  for await (const c of encryptedChunks(rt.entry.file, fileKey, fileId, { signal, skip: have })) {
    if (failure) break
    let p!: Promise<void>
    p = sendOne(c).then(
      () => void inflight.delete(p),
      (e) => {
        failure ??= e
        inflight.delete(p)
      },
    )
    inflight.add(p)
    if (inflight.size >= CHUNKS_IN_FLIGHT) await Promise.race(inflight)
  }
  await Promise.all(inflight)
  if (failure) throw failure
}

async function finishWithRetry(
  id: string,
  rt: Runtime,
  { fileId, folderId, keyWrap }: { fileId: string; folderId: string; keyWrap: string },
  fileKey: CryptoKey,
  have: Set<number>,
  onBytes: (n: number) => void,
) {
  const { signal } = rt.abort
  let openKey: string | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      return await within(api.finishUpload(fileId, openKey), 60_000, 'Finishing')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'keys_needed' && !openKey) {
        openKey = await keyForUnlocked(folderId, keyWrap, fileId) // an unlocked folder: the server needs the file's key
        if (openKey) continue
      }
      if (e instanceof ApiError && e.code === 'incomplete' && attempt < 3) {
        const missing = (e.body?.missing as number[] | undefined) ?? []
        if (!missing.length) throw e
        for (const i of missing) have.delete(i)
        await sendChunks(id, rt, fileId, fileKey, have, onBytes)
        continue
      }
      if (e instanceof ApiError && e.code === 'network' && attempt < RETRY_DELAYS.length) {
        await waitOnline(signal, probe)
        continue
      }
      if (e instanceof ApiError && e.code === 'timeout' && attempt < RETRY_DELAYS.length) continue
      if (isRetryable(e) && attempt < RETRY_DELAYS.length) {
        await sleep(RETRY_DELAYS[attempt]!)
        continue
      }
      throw e
    }
  }
}

function failItem(id: string, e: unknown): void {
  if (e instanceof ApiError) {
    const info = e.body as { file?: string; deleted?: boolean; smaller?: boolean } | undefined
    switch (e.code) {
      case 'duplicate': {
        const d: DupInfo = { file: info?.file ?? '', deleted: Boolean(info?.deleted), smaller: Boolean(info?.smaller) }
        ui().patch(id, { state: d.deleted ? 'in-bin' : 'duplicate', message: dupMessage(d), dupFile: d.file })
        return
      }
      case 'quota_full':
        ui().patch(id, { state: 'no-space', message: messageForCode('quota_full') })
        return
      case 'service_full':
        ui().setNotice({ kind: 'service-full' })
        ui().patch(id, { state: 'error', message: messageForCode('service_full') })
        return
      case 'account_disabled':
        ui().setNotice({ kind: 'paused-account' })
        ui().patch(id, { state: 'error', message: messageForCode('account_disabled') })
        return
      case 'too_big':
        ui().patch(id, { state: 'too-big', message: messageForCode('too_big') })
        return
      case 'not_found':
        ui().patch(id, { state: 'error', message: "The folder isn't there any more." })
        return
    }
  }
  ui().patch(id, { state: 'error', message: messageFor(e) })
}

// ---------------------------------------------------------------- controls

export function pauseAll(): void {
  ui().setPaused(true)
}
export function resumeAll(): void {
  ui().setPaused(false)
}

/** Leaves a file out (and drops its half-sent upload on the server). */
export function cancelItem(id: string): void {
  const rt = runtimes.get(id)
  if (!rt) return
  rt.abort.abort()
  if (rt.uploadId) void api.cancelUpload(rt.uploadId).then(refreshAccount, () => undefined)
  ui().patch(id, { state: 'skipped', message: 'Left out.' })
  runtimes.delete(id)
}

/** A row that failed: run it again from the check. */
export function retryItem(id: string): void {
  const rt = runtimes.get(id)
  const item = ui().items.find((i) => i.id === id)
  if (!item) return
  if (!rt) {
    ui().patch(id, { state: 'error', message: 'Add the file again to retry.' })
    return
  }
  rt.abort = new AbortController()
  ui().patch(id, { state: 'queued', message: undefined, sent: 0 })
  const lane = laneOf(rt.entry)
  void checkQueue.add(() => stageCheck(item), lane).then(() => afterCheck(id, lane))
}

/** "In Recently deleted · Restore it instead". */
export async function restoreDuplicate(id: string): Promise<void> {
  const item = ui().items.find((i) => i.id === id)
  if (!item?.dupFile) return
  await restoreItems({ files: [item.dupFile], folders: [] })
  ui().patch(id, { state: 'duplicate', message: 'Restored from Recently deleted.' })
}

/** Is anything still being checked, locked or sent? (The page warns before it closes.) */
export function isBusy(): boolean {
  return ui().items.some((i) => ['queued', 'checking', 'smaller', 'ready', 'sending', 'paused'].includes(i.state))
}

// ---------------------------------------------------------------- unfinished uploads on the server

/** Reservations that never received a single piece and are older than this are dropped without asking. */
const STALE_RESERVATION_MS = 10 * 60 * 1000

/**
 * Space reserved by an upload that never sent anything (the tab was closed, the person pressed cancel while the answer
 * was on its way) is nobody's data. At app start such leftovers are released silently; half-sent uploads stay, so adding
 * the same file again continues where it stopped.
 */
export async function discardStaleReservations(): Promise<void> {
  try {
    const known = new Set([...runtimes.values()].map((r) => r.uploadId).filter(Boolean))
    const list = await api.uploads()
    const stale = list.filter((u) => !known.has(u.id) && u.have.length === 0 && Date.now() - u.created_at > STALE_RESERVATION_MS)
    if (!stale.length) return
    await Promise.all(stale.map((u) => api.cancelUpload(u.id).catch(() => undefined)))
    refreshAccount()
  } catch {
    // offline: next time
  }
}

export async function refreshUnfinished(): Promise<number> {
  try {
    await discardStaleReservations()
    const list = await api.uploads()
    ui().setUnfinished(list.length)
    return list.length
  } catch {
    return ui().unfinished
  }
}

/** The panel's "Close": forgets the finished rows and gives back the space a failed or left-out file had reserved. */
export function dismissFinished(): void {
  for (const i of ui().items) {
    if (!TERMINAL.has(i.state) || i.state === 'done') continue
    const rt = runtimes.get(i.id)
    if (rt?.uploadId) void api.cancelUpload(rt.uploadId).then(refreshAccount, () => undefined)
    runtimes.delete(i.id)
  }
  ui().clearFinished()
}

/** Throws away the half-sent uploads (the files can be added again later). */
export async function clearUnfinished(): Promise<void> {
  const list = await api.uploads()
  await Promise.all(list.map((u) => api.cancelUpload(u.id).catch(() => undefined)))
  ui().setUnfinished(0)
}

/** Tests: forget the queue state. */
export function __resetUploadsForTests(): void {
  for (const rt of runtimes.values()) rt.abort.abort()
  runtimes.clear()
  lastPatch.clear()
  samples.length = 0
  checkQueue.clear()
  sendQueue.clear()
  useUploads.getState().reset()
}

// ---------------------------------------------------------------- "Make it smaller" for a too-big video

type ShrinkHandler = (file: File) => Promise<File | null>
let shrinkHandler: ShrinkHandler | null = null

/** The compress feature registers how to make a video smaller; the "Make it smaller" button appears only when one exists. */
export function registerShrinkHandler(fn: ShrinkHandler | null): void {
  shrinkHandler = fn
}
export function canShrink(): boolean {
  return shrinkHandler !== null
}

/** A file over 20 GB: make it smaller, then add the smaller one (keeping the original's fingerprint as src_fp). */
export async function shrinkItem(id: string): Promise<void> {
  const rt = runtimes.get(id)
  const item = ui().items.find((i) => i.id === id)
  if (!rt || !item || !shrinkHandler) return
  ui().patch(id, { state: 'smaller', message: 'Making smaller' })
  try {
    const smaller = await shrinkHandler(rt.entry.file)
    if (!smaller || smaller.size > MAX_FILE) {
      ui().patch(id, { state: 'too-big', message: `${item.name} is still over 20 GB after making it smaller.` })
      return
    }
    rt.entry = { ...rt.entry, file: smaller, source: rt.entry.source ?? rt.entry.file, smaller: true }
    ui().patch(id, { state: 'queued', size: smaller.size, message: undefined, smaller: true, canShrink: false })
    const lane = laneOf(rt.entry)
    await checkQueue.add(() => stageCheck({ ...item, size: smaller.size }), lane)
    await afterCheck(id, lane)
  } catch (e) {
    ui().patch(id, { state: 'error', message: messageFor(e) })
  }
}
