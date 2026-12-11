import { create } from 'zustand'
import { ApiError, api, type FileRow, type Folder, type IndexResponse } from '@/lib/api'
import { hookSignOut, onSignOut } from './cleanup'
import { useCounts } from '@/lib/state/counts'
import { refreshAccount, startLive } from './live'
import { loadCache, saveDelta } from './cache-db'
import { decodeFile, decodeFolder, decodeMany } from './decode'
import { buildIndex, type LibIndex } from './derive'
import type { LibFile, LibFolder, LibStatus } from './types'

export interface LibState {
  status: LibStatus
  folders: ReadonlyMap<string, LibFolder>
  files: ReadonlyMap<string, LibFile>
  /** Last rev of the server's index that this copy contains */
  rev: number
  userId: string | null
  error?: string
}

const initial = (): LibState => ({ status: 'loading', folders: new Map(), files: new Map(), rev: 0, userId: null })

export const useLibraryStore = create<LibState>(() => initial())

// ---- the derived index, built once per snapshot however many components ask ----
let memo: { folders: ReadonlyMap<string, LibFolder>; files: ReadonlyMap<string, LibFile>; idx: LibIndex } | null = null
export function getIndex(s: Pick<LibState, 'folders' | 'files'> = useLibraryStore.getState()): LibIndex {
  if (memo && memo.folders === s.folders && memo.files === s.files) return memo.idx
  const idx = buildIndex(s.folders, s.files)
  memo = { folders: s.folders, files: s.files, idx }
  return idx
}

useLibraryStore.subscribe((s, prev) => {
  if (s.folders !== prev.folders || s.files !== prev.files || s.status !== prev.status) {
    const idx = getIndex(s)
    let videos = 0
    for (const f of idx.photos) if (f.kind === 'video') videos++
    let music = 0
    for (const m of idx.music) music += m.tracks.length
    useCounts.getState().set({
      known: s.status !== 'loading' && s.status !== 'error',
      bin: idx.binFolders.length + idx.binFiles.length,
      photos: idx.photos.length - videos,
      videos,
      music,
    })
  }
})

// ---- session of the library: whose keys, when to sync ----
interface Ctx {
  userId: string
  metaKey: CryptoKey
  stop: () => void
}
let ctx: Ctx | null = null
let syncing: Promise<void> | null = null
let again = false

export function libraryContext(): { userId: string; metaKey: CryptoKey } | null {
  return ctx ? { userId: ctx.userId, metaKey: ctx.metaKey } : null
}

/** Starts (or switches to) a member: shows the copy kept on this device first, then syncs. Safe to call again. */
export async function startLibrary(userId: string, metaKey: CryptoKey): Promise<void> {
  if (ctx && ctx.userId === userId) {
    ctx.metaKey = metaKey
    return
  }
  stopLibrary()
  hookSignOut()
  useLibraryStore.setState({ ...initial(), userId })

  const listeners: [EventTarget, string, () => void][] = []
  const onWake = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      void syncNow()
      refreshAccount()
    }
  }
  let timer: ReturnType<typeof setInterval> | undefined
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    for (const [t, ev] of [
      [window, 'focus'],
      [window, 'online'],
      [document, 'visibilitychange'],
    ] as [EventTarget, string][]) {
      t.addEventListener(ev, onWake)
      listeners.push([t, ev, onWake])
    }
    timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncNow()
        refreshAccount()
      }
    }, 60_000)
  }
  const stopLive = startLive(() => void syncNow())
  const me: Ctx = {
    userId,
    metaKey,
    stop: () => {
      for (const [t, ev, fn] of listeners) t.removeEventListener(ev, fn)
      if (timer) clearInterval(timer)
      stopLive()
    },
  }
  ctx = me

  const cached = await loadCache(userId)
  if (ctx !== me) return
  if (cached) {
    const [folders, files] = await Promise.all([
      decodeMany(cached.folders, (r) => decodeFolder(metaKey, r)),
      decodeMany(cached.files, (r) => decodeFile(metaKey, r)),
    ])
    if (ctx !== me) return
    useLibraryStore.setState({
      status: 'offline-cache',
      folders: new Map(folders.map((f) => [f.id, f])),
      files: new Map(files.map((f) => [f.id, f])),
      rev: cached.rev,
    })
  }
  await syncNow()
}

export function stopLibrary(): void {
  ctx?.stop()
  ctx = null
  memo = null
  useLibraryStore.setState(initial())
  useCounts.getState().setBin(0)
}

/** Fetches what changed since the last sync. Calls that overlap are folded into one follow-up run. */
export function syncNow(): Promise<void> {
  if (!ctx) return Promise.resolve()
  if (syncing) {
    again = true
    return syncing
  }
  syncing = (async () => {
    try {
      do {
        again = false
        await syncOnce()
      } while (again && ctx)
    } finally {
      syncing = null
    }
  })()
  return syncing
}

async function syncOnce(): Promise<void> {
  const me = ctx
  if (!me) return
  const state = useLibraryStore.getState()
  let since = state.rev
  let resp: IndexResponse
  try {
    resp = await api.index(since)
    if (resp.rev < since) {
      since = 0 // the server was restored from an older copy: start over
      resp = await api.index(0)
    }
  } catch (e) {
    if (ctx !== me) return
    const hasData = state.status === 'offline-cache' || state.status === 'ready'
    useLibraryStore.setState({
      status: hasData ? 'offline-cache' : 'error',
      error: e instanceof ApiError ? e.code : 'network',
    })
    return
  }
  if (ctx !== me) return
  const full = since === 0
  if (resp.rev !== state.rev) refreshAccount() // something changed (here, another device, or the 12-hour bin job): the figures follow
  await applyIndex(me, resp, full)
}

async function applyIndex(me: Ctx, resp: IndexResponse, full: boolean): Promise<void> {
  const [folders, files] = await Promise.all([
    decodeMany(resp.folders, (r: Folder) => decodeFolder(me.metaKey, r)),
    decodeMany(resp.files, (r: FileRow) => decodeFile(me.metaKey, r)),
  ])
  if (ctx !== me) return
  const cur = useLibraryStore.getState()
  const nextFolders = new Map(full ? [] : cur.folders)
  const nextFiles = new Map(full ? [] : cur.files)
  for (const f of folders) nextFolders.set(f.id, f)
  for (const f of files) nextFiles.set(f.id, f)
  for (const id of resp.removed.folders) nextFolders.delete(id)
  for (const id of resp.removed.files) nextFiles.delete(id)
  useLibraryStore.setState({ status: 'ready', folders: nextFolders, files: nextFiles, rev: resp.rev, error: undefined })
  void saveDelta(me.userId, resp, full)
}

// ---- optimistic changes by the operations (ops.ts, upload) ----
export interface Snapshot {
  folders: ReadonlyMap<string, LibFolder>
  files: ReadonlyMap<string, LibFile>
}

/** Applies a change to copies of the maps right away and returns a function that puts everything back. */
export function mutateLibrary(fn: (draft: { folders: Map<string, LibFolder>; files: Map<string, LibFile> }) => void): () => void {
  const prev = useLibraryStore.getState()
  const draft = { folders: new Map(prev.folders), files: new Map(prev.files) }
  fn(draft)
  useLibraryStore.setState({ folders: draft.folders, files: draft.files })
  return () => {
    // Only roll back what is still ours: if a sync replaced the maps meanwhile, the server's answer wins.
    const now = useLibraryStore.getState()
    if (now.folders === draft.folders && now.files === draft.files) {
      useLibraryStore.setState({ folders: prev.folders, files: prev.files })
    }
  }
}

/** Adds a freshly finished upload to the list without waiting for the next sync. */
export function addFileLocally(f: LibFile): void {
  mutateLibrary((d) => d.files.set(f.id, f))
}

export function addFolderLocally(f: LibFolder): void {
  mutateLibrary((d) => d.folders.set(f.id, f))
}

onSignOut(() => stopLibrary())

/** Tests: forget everything. */
export function __resetLibraryForTests(): void {
  stopLibrary()
  syncing = null
  again = false
}
