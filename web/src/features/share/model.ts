// Sharing a file or a folder with a link (PROTOCOL 4.6, 6.6): the member's side. Everything secret is made and kept
// here, in the browser: the link's secret goes into the link (after the #), the password is stretched and dropped, and
// the server only receives the proof, the salt, sealed rows and owner_wrap (the link's key sealed under metaKey, so
// any of the member's devices can show the link again and keep a shared folder up to date).

import { api, type Share, type ShareRowBody } from '@/lib/api'
import {
  createShareKeys,
  openOwnerWrap,
  sealShareMeta,
  sealShareTitle,
  wrapFileKeyForShare,
  type ShareKeys,
  type ShareMeta,
} from '@/lib/crypto'
import { newId } from '@/lib/files/ids'
import { getIndex, libraryContext, useLibraryStore, type LibState } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { ApiError } from '@/lib/api'

export type ShareTarget = {
  kind: 'file' | 'folder'
  id: string
  /** Opened from "Stop sharing": the dialog starts on the question that asks first */
  stop?: boolean
}

/** Rows per call (PROTOCOL 6.6). */
export const SHARE_BATCH = 500
/** The end dates offered: 1, 7 (the default) or 30 days, or none. */
export type ShareDuration = '1' | '7' | '30' | 'never'
export const DAY_MS = 24 * 60 * 60 * 1000
/** A link's own password: a second lock on top of the link, so it is not held to the account's "very strong". */
export const SHARE_PASSWORD_MIN = 8

export function expiryFor(d: ShareDuration, now = Date.now()): number | undefined {
  return d === 'never' ? undefined : now + Number(d) * DAY_MS
}

/** The address of a link: the share's id in the path, the secret after the # (it never reaches the server). */
export function linkFor(shareId: string, secret: string, origin = window.location.origin): string {
  return `${origin}/s/${shareId}#${secret}`
}

/** A share that still opens: not stopped and not run out. */
export function standing(s: Pick<Share, 'stopped_at' | 'expires_at'>, now = Date.now()): boolean {
  return !s.stopped_at && (s.expires_at === undefined || s.expires_at > now)
}

function metaKey(): CryptoKey {
  const c = libraryContext()
  if (!c) throw new ApiError(0, 'error', 'Vault is not ready yet. Try again in a moment.')
  return c.metaKey
}

/** One shared file and the folders between the shared folder and it (empty for a file at its top, none for a file share). */
export interface ShareEntry {
  file: LibFile
  path?: string[]
}

/** The name of the shared item in the member's own index, or undefined when it is gone or in the bin. */
export function targetName(t: ShareTarget, s: Pick<LibState, 'files' | 'folders'> = useLibraryStore.getState()): string | undefined {
  const it = t.kind === 'file' ? s.files.get(t.id) : s.folders.get(t.id)
  return it && !it.deletedAt ? it.name : undefined
}

/**
 * What a share of this item must hold now: the file, or every file under the folder at any depth that is not in the
 * bin, each with its path. Unreadable files (their details failed to open on this device) are left out.
 */
export function entriesFor(t: ShareTarget, s: Pick<LibState, 'files' | 'folders'> = useLibraryStore.getState()): ShareEntry[] {
  if (t.kind === 'file') {
    const f = s.files.get(t.id)
    return f && !f.deletedAt ? [{ file: f }] : []
  }
  const root = s.folders.get(t.id)
  if (!root || root.deletedAt) return []
  const idx = getIndex(s)
  const out: ShareEntry[] = []
  const walk = (id: string, path: string[], depth: number) => {
    const kids = idx.children.get(id)
    if (!kids || depth > 256) return
    for (const f of kids.files) out.push({ file: f, path })
    for (const d of kids.folders) walk(d.id, [...path, d.name], depth + 1)
  }
  walk(root.id, [], 0)
  return out
}

/** The details a visitor sees of a file: its own meta (4.2) and, in a shared folder, the path. */
export function shareMetaOf(e: ShareEntry): ShareMeta {
  const f = e.file
  const m: ShareMeta = { name: f.name, type: f.type, size: f.size }
  if (f.mtime !== undefined) m.mtime = f.mtime
  if (f.taken !== undefined) m.taken = f.taken
  if (f.w !== undefined) m.w = f.w
  if (f.h !== undefined) m.h = f.h
  if (f.dur !== undefined) m.dur = f.dur
  if (f.smaller) m.smaller = true
  if (e.path) m.path = e.path
  return m
}

/** Seals the rows of some files for a share. A file whose key cannot be opened on this device is skipped. */
export async function sealRows(mk: CryptoKey, keys: ShareKeys, shareId: string, entries: ShareEntry[]): Promise<ShareRowBody[]> {
  const rows = await Promise.all(
    entries.map(async (e): Promise<ShareRowBody | null> => {
      try {
        const [key_wrap, meta] = await Promise.all([
          wrapFileKeyForShare(mk, e.file.keyWrap, e.file.id, keys.shareKey, shareId),
          sealShareMeta(keys.shareKey, shareMetaOf(e), shareId, e.file.id),
        ])
        return { file: e.file.id, key_wrap, meta }
      } catch {
        return null
      }
    }),
  )
  return rows.filter((r): r is ShareRowBody => r !== null)
}

export interface Created {
  share: Share
  link: string
}

/**
 * Makes a link for a file or a folder: the keys, the first 500 rows with the share, the rest 500 at a time.
 * `onProgress(done, total)` reports the files sealed and sent so far.
 */
export async function createShare(
  t: ShareTarget,
  opts: { duration: ShareDuration; password?: string },
  onProgress?: (done: number, total: number) => void,
): Promise<Created> {
  const mk = metaKey()
  const rev0 = useLibraryStore.getState().rev
  const name = targetName(t)
  if (name === undefined) throw new ApiError(404, 'not_found', "That isn't here any more.")
  const entries = entriesFor(t)
  const id = newId()
  const made = await createShareKeys(mk, id, opts.password || undefined)
  const title = await sealShareTitle(made.keys.shareKey, name, id)
  const total = entries.length
  onProgress?.(0, total)
  const first = await sealRows(mk, made.keys, id, entries.slice(0, SHARE_BATCH))
  const share = await api.createShare({
    id,
    kind: t.kind,
    root: t.id,
    auth: made.keys.auth,
    ...(made.salt ? { salt: made.salt } : {}),
    title,
    owner_wrap: made.ownerWrap,
    ...(opts.duration === 'never' ? {} : { expires_at: expiryFor(opts.duration) }),
    items: first,
  })
  let done = Math.min(SHARE_BATCH, total)
  onProgress?.(done, total)
  for (let i = SHARE_BATCH; i < total; i += SHARE_BATCH) {
    const rows = await sealRows(mk, made.keys, id, entries.slice(i, i + SHARE_BATCH))
    await api.updateShare(id, { add: rows, remove: [] })
    done = Math.min(i + SHARE_BATCH, total)
    onProgress?.(done, total)
  }
  rememberSynced(id, rev0)
  return { share: { ...share, files: total }, link: linkFor(id, made.secret) }
}

/** The address of one of the member's links, opened again from owner_wrap (the password is not in it). */
export async function linkOf(s: Pick<Share, 'id' | 'owner_wrap'>): Promise<string> {
  const { secret } = await openOwnerWrap(metaKey(), s.owner_wrap, s.id)
  return linkFor(s.id, secret)
}

// ---- keeping a shared folder up to date (PROTOCOL 4.6) ----

const SYNC_KEY = 'vault.shareSync'

function readSynced(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(SYNC_KEY) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** The index rev at which this device last brought a share fully up to date (rows of files changed after it are sent again). */
export function syncedRev(shareId: string): number {
  const v = readSynced()[shareId]
  return typeof v === 'number' ? v : -1
}

export function rememberSynced(shareId: string, rev: number): void {
  try {
    const all = readSynced()
    all[shareId] = rev
    localStorage.setItem(SYNC_KEY, JSON.stringify(all))
  } catch {
    // storage full or unavailable: the next run sends the changed rows again, which is harmless
  }
}

export function forgetSynced(keep?: ReadonlySet<string>): void {
  try {
    if (!keep) return localStorage.removeItem(SYNC_KEY)
    const all = readSynced()
    for (const k of Object.keys(all)) if (!keep.has(k)) delete all[k]
    localStorage.setItem(SYNC_KEY, JSON.stringify(all))
  } catch {
    // nothing to tidy
  }
}

export interface Plan {
  add: ShareEntry[]
  remove: string[]
  title: boolean
}

/**
 * What a share needs so that it matches the index: rows for files that should be in it and are not, or whose row is
 * older than their last change (renamed, moved, a folder above them renamed or moved); rows to drop for files that no
 * longer belong; and a fresh title when the shared item was renamed. Null when the shared item is gone or in the bin:
 * then nothing is touched (restoring it brings the share back as it was).
 */
export function planSync(
  s: Pick<Share, 'kind' | 'root'>,
  serverItems: readonly string[],
  since: number,
  st: Pick<LibState, 'files' | 'folders'> = useLibraryStore.getState(),
): Plan | null {
  const t: ShareTarget = { kind: s.kind, id: s.root }
  const root = s.kind === 'file' ? st.files.get(s.root) : st.folders.get(s.root)
  if (!root || root.deletedAt) return null
  const want = entriesFor(t, st)
  const have = new Set(serverItems)
  const wantIds = new Set(want.map((e) => e.file.id))
  // A folder between the shared folder and a file that changed after `since` (renamed or moved) changes that file's path.
  const changedFolder = (file: LibFile): boolean => {
    let id = file.folder
    for (let i = 0; i < 512 && id && id !== s.root; i++) {
      const f = st.folders.get(id)
      if (!f) return true
      if (f.rev > since) return true
      id = f.parent
    }
    return false
  }
  const add = want.filter((e) => !have.has(e.file.id) || (e.file.rev ?? Infinity) > since || (s.kind === 'folder' && changedFolder(e.file)))
  const remove = serverItems.filter((id) => !wantIds.has(id))
  const rootRev = 'rev' in root && typeof root.rev === 'number' ? root.rev : Infinity
  return { add, remove, title: rootRev > since || since < 0 }
}

/** Brings one share up to date. Returns true when anything was sent. Resumable: a later run recomputes what is left. */
export async function syncShare(s: Share, rev: number): Promise<boolean> {
  const mk = metaKey()
  const since = syncedRev(s.id)
  const detail = await api.share(s.id)
  if (!standing(detail)) return false
  const plan = planSync(detail, detail.items, since)
  if (!plan) return false
  if (!plan.add.length && !plan.remove.length && !plan.title) {
    rememberSynced(s.id, rev)
    return false
  }
  const { keys } = await openOwnerWrap(mk, detail.owner_wrap, detail.id)
  let title: string | undefined
  if (plan.title) {
    const name = targetName({ kind: detail.kind, id: detail.root })
    if (name !== undefined) title = await sealShareTitle(keys.shareKey, name, detail.id)
  }
  const batches = Math.max(1, Math.ceil(plan.add.length / SHARE_BATCH), Math.ceil(plan.remove.length / SHARE_BATCH))
  for (let b = 0; b < batches; b++) {
    const add = await sealRows(mk, keys, detail.id, plan.add.slice(b * SHARE_BATCH, (b + 1) * SHARE_BATCH))
    const remove = plan.remove.slice(b * SHARE_BATCH, (b + 1) * SHARE_BATCH)
    await api.updateShare(detail.id, { add, remove, ...(b === 0 && title ? { title } : {}) })
  }
  rememberSynced(s.id, rev)
  return true
}
