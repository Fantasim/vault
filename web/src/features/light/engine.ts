// Makes and sends light copies, one at a time, quietly: right after a song or video was added (from the file at hand), and
// for what is already in Vault when the member asks for it in Settings (each original is read once).
import { create } from 'zustand'
import { queryClient } from '@/app/query'
import { ApiError, api, qk, type Me } from '@/lib/api'
import { encryptedChunks, chunkCount, lockedBlob, newId } from '@/lib/files'
import { onSignOut } from '@/features/library/cleanup'
import { decodeFile } from '@/features/library/decode'
import { getFileKey } from '@/features/library/keys'
import { libraryContext, mutateLibrary, syncNow, useLibraryStore } from '@/features/library/store'
import { openStream } from '@/features/library/stream'
import type { LibFile } from '@/features/library/types'
import { TERMINAL, useUploads } from '@/features/upload/store'
import type { MakeOptions, MadeLight } from './convert'
import { worthLight } from './rules'

interface LightState {
  /** The member asked for the ones already in Vault: how far that is (null = not running) */
  run: { done: number; total: number; failed: number } | null
  /** Why the last run stopped by itself */
  stopped: 'full' | 'paused-account' | 'offline' | null
  /** Files this device could not convert */
  skip: ReadonlySet<string>
}

const SKIP_KEY = 'vault.lightSkip'
const SKIP_MAX = 5000

function readSkip(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SKIP_KEY) ?? '[]')
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

export const useLight = create<LightState>(() => ({ run: null, stopped: null, skip: readSkip() }))

function remember(id: string): void {
  const skip = new Set(useLight.getState().skip).add(id)
  useLight.setState({ skip })
  try {
    localStorage.setItem(SKIP_KEY, JSON.stringify([...skip].slice(-SKIP_MAX)))
  } catch {
    // tried again next visit
  }
}

type Job = { id: string; source?: Blob; asked: boolean }
let jobs: Job[] = []
let working = false
let abort = new AbortController()

type Maker = (source: Blob | string, o: MakeOptions) => Promise<MadeLight>
const realMaker: Maker = async (s, o) => (await import('./convert')).makeLight(s, o)
let maker: Maker = realMaker
let waits = { uploads: 1500, retry: [2000, 8000, 30_000] }
/** Tests: a maker without WebCodecs, and no waiting. */
export function __setLightForTests(m: Maker | null, w?: typeof waits): void {
  maker = m ?? realMaker
  waits = w ?? { uploads: 1500, retry: [2000, 8000, 30_000] }
}

/** Can this browser make them at all? (Safari before 26 cannot read sound back.) */
export function canMakeLight(): boolean {
  return maker !== realMaker || typeof AudioDecoder !== 'undefined'
}

/** Called when a song or video was just added on this device. */
export function lightAfterAdd(file: LibFile, source: Blob): void {
  if (!canMakeLight() || !worthLight(file) || file.light) return
  if (file.open && queryClient.getQueryData<Me>(qk.me)?.makes_light) return // an unlocked folder: the server does it
  // A phone converts a song in seconds; a video would drain it, so a computer does those (Settings).
  if (file.kind === 'video' && globalThis.matchMedia?.('(max-width: 767px), (pointer: coarse)').matches) return
  jobs.push({ id: file.id, source, asked: false })
  void work()
}

/** The member asked for light copies of what is already in Vault. */
export function makeLightFor(files: LibFile[]): void {
  if (useLight.getState().run || files.length === 0) return
  useLight.setState({ run: { done: 0, total: files.length, failed: 0 }, stopped: null })
  const waiting = new Set(jobs.map((j) => j.id))
  for (const f of files) {
    if (waiting.has(f.id)) step(false)
    else jobs.push({ id: f.id, asked: true })
  }
  void work()
}

/** Stops the run the member asked for (what is done stays done). */
export function stopLight(): void {
  halt(null)
}

function halt(why: LightState['stopped']): void {
  jobs = jobs.filter((j) => !j.asked)
  abort.abort()
  abort = new AbortController()
  useLight.setState({ run: null, stopped: why })
}

onSignOut(() => {
  jobs = []
  halt(null)
  useLight.setState({ skip: new Set() })
  try {
    localStorage.removeItem(SKIP_KEY)
  } catch {
    // nothing kept
  }
})

function step(failed: boolean): void {
  const { run } = useLight.getState()
  if (!run) return
  const next = { ...run, done: run.done + 1, failed: run.failed + (failed ? 1 : 0) }
  useLight.setState({ run: next.done >= next.total ? null : next })
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason)), { once: true })
  })

/** Adding files comes first: wait until nothing is on its way. */
async function uploadsIdle(signal: AbortSignal): Promise<void> {
  while (useUploads.getState().items.some((i) => !TERMINAL.has(i.state))) await sleep(waits.uploads, signal)
}

async function work(): Promise<void> {
  if (working) return
  working = true
  try {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { signal } = abort
      let failed = false
      try {
        await uploadsIdle(signal)
        failed = !(await one(job, signal))
      } catch (e) {
        if (signal.aborted) continue // stopped or signed out: not a failure of this file
        const code = e instanceof ApiError ? e.code : ''
        if (code === 'service_full' || code === 'account_disabled' || code === 'network') {
          halt(code === 'service_full' ? 'full' : code === 'account_disabled' ? 'paused-account' : 'offline')
          continue
        }
        failed = true
      }
      if (job.asked) step(failed)
    }
  } finally {
    working = false
  }
}

/** One file. False when this device cannot convert it. */
async function one(job: Job, signal: AbortSignal): Promise<boolean> {
  const file = useLibraryStore.getState().files.get(job.id)
  if (!file || file.deletedAt || file.light || (file.kind !== 'music' && file.kind !== 'video')) return true
  const stream = job.source ? null : await openStream(file)
  let made: MadeLight
  try {
    made = await maker(job.source ?? stream!.url, { kind: file.kind, size: file.size, signal })
  } catch (e) {
    signal.throwIfAborted()
    console.warn('[light] not made:', (e as Error)?.name, (e as Error)?.message)
    // By name: the class lives in the lazily loaded converter. Anything else (a cut connection) may work next time.
    if ((e as Error)?.name === 'CannotMakeLight') {
      remember(file.id)
      return false
    }
    // The file at hand was moved or changed meanwhile: read the one in Vault.
    return job.source ? one({ ...job, source: undefined }, signal) : false
  } finally {
    stream?.forget()
  }
  try {
    signal.throwIfAborted()
    await send(file, made.blob, signal)
    return true
  } finally {
    await made.done()
  }
}

async function retrying<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await call()
    } catch (e) {
      signal.throwIfAborted()
      const again = e instanceof ApiError && (e.code === 'network' || e.code === 'timeout' || e.code === 'slow_down' || e.code === 'storage_down' || e.status >= 500) && e.code !== 'service_full'
      if (!again || n >= waits.retry.length) throw e
      await sleep(waits.retry[n]!, signal)
    }
  }
}

async function send(file: LibFile, blob: Blob, signal: AbortSignal): Promise<void> {
  const key = await getFileKey(file)
  const light = newId()
  try {
    await retrying(() => api.startLight(file.id, { id: light, size: blob.size, chunks: chunkCount(blob.size) }), signal)
  } catch (e) {
    // Another device was faster (or is at it now): nothing to do here.
    if (e instanceof ApiError && (e.code === 'exists' || e.code === 'busy')) return void syncNow()
    throw e
  }
  for await (const c of encryptedChunks(blob, key, file.id, { signal, light })) {
    const body = lockedBlob(c)
    await retrying(() => api.putLightChunk(file.id, light, c.i, body, { signal, timeoutMs: 180_000 }), signal)
  }
  const row = await retrying(() => api.finishLight(file.id, light), signal)
  const ctx = libraryContext()
  if (!ctx) return
  const next = await decodeFile(ctx.metaKey, row)
  mutateLibrary((d) => {
    if (d.files.has(file.id)) d.files.set(file.id, next)
  })
  void syncNow()
}
