// The page of a shared link (/s/<id>#<secret>, PROTOCOL 4.6): someone with no account opens what a member shared.
//
// The secret is read from the address's fragment (which never reaches the server) and stays there: the link is meant
// to be kept. It never goes into another address, a header, a log, an error or the page title. The page asks the
// server whether a password is needed, derives the link's key and proof (with the password, when there is one),
// opens the share with the proof, and gets a grant and the sealed rows. The rows become an in-memory library (the
// shared folder is its top level, the folders come from each file's path), so the member's viewers, readers and zip
// writer work unchanged, reading through the share (features/library/source.ts) with the grant.

import { create } from 'zustand'
import { KINDS, extOf, kindForExt, type Kind } from '@/components/ui/kinds'
import { ApiError, type ShareKind, type SharedItem, type ShareOpened } from '@/lib/api'
import {
  b64u,
  chunkCount,
  openShareFileKey,
  openShareLink,
  openShareMeta,
  openShareTitle,
  parseShareFragment,
  sizeCt,
  type ShareKeys,
  type ShareMeta,
} from '@/lib/crypto'
import { setShareSource } from '@/features/library/source'
import { useLibraryStore } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'
import { setVisitorViewer } from '@/features/viewer/mode'
import { useViewer } from '@/features/viewer/store'
import { setShareGrant } from '@/sw/client'
import { visitApi } from './api'

export type Phase =
  | { s: 'opening' }
  | { s: 'password'; error?: string; triesLeft?: number }
  | { s: 'checking' }
  | { s: 'ready' }
  | { s: 'ended' }
  | { s: 'locked'; retryAfter: number }
  | { s: 'offline' }

export interface VisitState {
  phase: Phase
  kind?: ShareKind
  /** The shared file's or folder's name */
  title: string
  expiresAt?: number
}

export const useVisit = create<VisitState>(() => ({ phase: { s: 'opening' }, title: '' }))

const set = (p: Partial<VisitState>) => useVisit.setState(p)

/** The share's id from the page's address (`/s/<22 characters>`), or null when it cannot be one. */
export function shareIdFromPath(pathname: string): string | null {
  const m = /^\/s\/([A-Za-z0-9_-]{22})\/?$/.exec(pathname)
  if (!m) return null
  try {
    const b = b64u.decode(m[1]!)
    return b.length === 16 && b64u.encode(b) === m[1] ? m[1]! : null
  } catch {
    return null
  }
}

export { isShareVisitPath } from './path'

/** Renew the grant this long before it runs out. */
const RENEW_BEFORE_MS = 5 * 60_000
const RECHECK_DEBOUNCE_MS = 800

interface Decoded {
  item: SharedItem
  meta: ShareMeta
}

/** One open link: its keys, its grant, the rows it opened. */
class Visit {
  keys: ShareKeys | null = null
  salt?: string
  grant = ''
  grantExp = 0
  rows = new Map<string, SharedItem>()
  fileKeys = new Map<string, Promise<CryptoKey>>()
  renewTimer: ReturnType<typeof setTimeout> | null = null
  recheckTimer: ReturnType<typeof setTimeout> | null = null
  renewing: Promise<boolean> | null = null
  ended = false

  constructor(
    readonly id: string,
    private sk: Uint8Array | null,
  ) {}

  /** The link was refused for good (stopped, run out, unknown, damaged): nothing more is asked or shown. */
  end(): void {
    if (this.ended) return
    this.ended = true
    this.stopTimers()
    this.wipe()
    this.keys = null
    this.fileKeys.clear()
    useViewer.getState().close()
    set({ phase: { s: 'ended' } })
  }

  wipe(): void {
    this.sk?.fill(0)
    this.sk = null
  }

  stopTimers(): void {
    if (this.renewTimer) clearTimeout(this.renewTimer)
    if (this.recheckTimer) clearTimeout(this.recheckTimer)
    this.renewTimer = this.recheckTimer = null
  }

  async start(): Promise<void> {
    set({ phase: { s: 'opening' } })
    let info
    try {
      info = await visitApi.info(this.id)
    } catch (e) {
      return this.failed(e)
    }
    if (info.has_password) {
      this.salt = info.salt
      set({ phase: { s: 'password' } })
      return
    }
    if (!this.sk) return this.end()
    try {
      this.keys = await openShareLink(this.sk)
    } catch {
      return this.end()
    }
    await this.open('first')
  }

  async password(pw: string): Promise<void> {
    if (!this.sk || !this.salt) return this.end()
    set({ phase: { s: 'checking' } })
    try {
      this.keys = await openShareLink(this.sk, { password: pw, salt: this.salt })
    } catch {
      return this.end() // a salt the server should never have sent
    }
    await this.open('password')
  }

  /**
   * Opens the share with the proof: a grant and the rows. `password`: a refusal means the password was wrong.
   * `renew`: the page is showing the files; only a share that no longer works changes that (anything else is tried
   * again in a little while).
   */
  async open(mode: 'first' | 'password' | 'renew'): Promise<boolean> {
    if (!this.keys || this.ended) return false
    let opened: ShareOpened
    try {
      opened = await visitApi.open(this.id, this.keys.auth)
    } catch (e) {
      if (mode === 'renew' && !(e instanceof ApiError && (e.status === 404 || e.status === 401))) {
        if (this.renewTimer) clearTimeout(this.renewTimer)
        this.renewTimer = setTimeout(() => void this.renew(), 30_000)
        return false
      }
      if (e instanceof ApiError && e.status === 401) {
        if (mode !== 'password') {
          this.end() // the link itself does not open it: damaged or changed
          return false
        }
        const left = e.body?.tries_left
        set({ phase: { s: 'password', error: 'That password does not open this link.', triesLeft: typeof left === 'number' ? left : undefined } })
        return false
      }
      this.failed(e)
      return false
    }
    try {
      await this.apply(opened)
    } catch {
      this.end() // the rows do not open with this link: they were changed
      return false
    }
    this.wipe() // the keys are proven: the secret's bytes are no longer needed
    set({ phase: { s: 'ready' } })
    return true
  }

  failed(e: unknown): void {
    if (e instanceof ApiError) {
      if (e.status === 404) return this.end()
      if (e.status === 429) return set({ phase: { s: 'locked', retryAfter: e.retryAfter ?? 60 } })
      if (e.status === 0) return set({ phase: { s: 'offline' } })
    }
    set({ phase: { s: 'offline' } })
  }

  async apply(o: ShareOpened): Promise<void> {
    const keys = this.keys!
    const title = await openShareTitle(keys.shareKey, o.title, this.id)
    const decoded: Decoded[] = []
    for (let i = 0; i < o.items.length; i += 250) {
      const part = await Promise.all(
        o.items.slice(i, i + 250).map(async (item): Promise<Decoded | null> => {
          try {
            const meta = await openShareMeta(keys.shareKey, item.meta, this.id, item.file)
            // The sizes the server lists must be the ones sealed in the details (the reader checks every piece too).
            if (meta.size < 0 || chunkCount(meta.size) !== item.chunks || sizeCt(meta.size) !== item.size) return null
            return { item, meta }
          } catch {
            return null // a row that does not open with this link is left out
          }
        }),
      )
      for (const d of part) if (d) decoded.push(d)
      if (i + 250 < o.items.length) await new Promise((r) => setTimeout(r, 0))
    }
    this.rows = new Map(decoded.map((d) => [d.item.file, d.item]))
    for (const k of [...this.fileKeys.keys()]) if (!this.rows.has(k)) this.fileKeys.delete(k)
    const { folders, files } = buildLibrary(o.kind, decoded)
    useLibraryStore.setState({ status: 'ready', folders, files, rev: 0, userId: null })
    this.setGrant(o.grant, o.grant_expires_at)
    set({ kind: o.kind, title, expiresAt: o.expires_at })
  }

  setGrant(grant: string, exp: number): void {
    this.grant = grant
    this.grantExp = exp
    void setShareGrant(this.id, grant).catch(() => undefined)
    if (this.renewTimer) clearTimeout(this.renewTimer)
    const wait = Math.max(30_000, exp - Date.now() - RENEW_BEFORE_MS)
    this.renewTimer = setTimeout(() => void this.renew(), wait)
  }

  /** A new grant (and the rows as they are now). One at a time. */
  renew(): Promise<boolean> {
    if (this.ended || !this.keys) return Promise.resolve(false)
    this.renewing ??= this.open('renew').finally(() => {
      this.renewing = null
    })
    return this.renewing
  }

  /** A read failed in a viewer: ask the server again (the link may have stopped, or the file left the share). */
  recheck(): void {
    if (this.ended || this.recheckTimer) return
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = null
      void this.renew()
    }, RECHECK_DEBOUNCE_MS)
  }

  /** The tab comes back after a while (a phone asleep): renew a grant that is about to run out. */
  wake(): void {
    if (useVisit.getState().phase.s === 'ready' && this.grantExp - Date.now() < RENEW_BEFORE_MS) void this.renew()
  }

  fileKey(fileId: string): Promise<CryptoKey> {
    let p = this.fileKeys.get(fileId)
    if (!p) {
      const row = this.rows.get(fileId)
      if (!row || !this.keys) return Promise.reject(new ApiError(404, 'not_found', 'This file is no longer shared.'))
      p = openShareFileKey(this.keys.shareKey, row.key_wrap, this.id, fileId)
      p.catch(() => this.fileKeys.delete(fileId))
      this.fileKeys.set(fileId, p)
    }
    return p
  }

  /** A read with the grant: a grant that ran out is renewed once; a share that no longer works ends the page. */
  async withGrant<T>(fn: (grant: string) => Promise<T>): Promise<T> {
    try {
      return await fn(this.grant)
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && (await this.renew())) return fn(this.grant)
      if (e instanceof ApiError && e.code === 'bad_share') this.end()
      else if (e instanceof ApiError && e.status === 404) this.recheck()
      throw e
    }
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * The shared rows as a library: the shared folder is the top level ("" ), and every folder named in a path becomes a
 * folder of its own (ids made up here: the server never gave any).
 */
export function buildLibrary(kind: ShareKind, rows: Decoded[]): { folders: Map<string, LibFolder>; files: Map<string, LibFile> } {
  const folders = new Map<string, LibFolder>()
  const byPath = new Map<string, string>()
  const folderOf = (path: string[]): string => {
    let parent = ''
    for (let i = 0; i < path.length; i++) {
      const key = path.slice(0, i + 1).join('\u0000')
      let id = byPath.get(key)
      if (!id) {
        id = `~${byPath.size + 1}`
        byPath.set(key, id)
        folders.set(id, { id, parent, name: path[i]!.trim() || 'Folder', rev: 0 })
      }
      parent = id
    }
    return parent
  }
  const files = new Map<string, LibFile>()
  const sorted = [...rows].sort((a, b) => collator.compare(a.meta.name, b.meta.name))
  for (const { item, meta } of sorted) {
    const name = meta.name || 'Untitled'
    const ext = item.ext || extOf(name)
    const k: Kind = (KINDS as readonly string[]).includes(item.kind) ? item.kind : kindForExt(ext)
    files.set(item.file, {
      id: item.file,
      folder: kind === 'folder' ? folderOf(meta.path ?? []) : '',
      name,
      ext,
      kind: k,
      type: meta.type || 'application/octet-stream',
      size: meta.size,
      sizeCt: item.size,
      chunks: item.chunks,
      created: meta.mtime ?? meta.taken ?? 0,
      taken: meta.taken,
      mtime: meta.mtime,
      w: meta.w,
      h: meta.h,
      dur: meta.dur,
      smaller: meta.smaller,
      thumb: item.thumb,
      keyWrap: '',
    })
  }
  return { folders, files }
}

let visit: Visit | null = null

/** The open link (tests and the page's buttons). */
export function currentVisit(): Visit | null {
  return visit
}

/**
 * Starts the page: reads the link from the address (the fragment stays in it), sets the read-only viewers and the
 * library's source to this share, and opens it. Returns a function that stops listening.
 */
export function startVisit(loc: Pick<Location, 'pathname' | 'hash'> = window.location): () => void {
  const id = shareIdFromPath(loc.pathname)
  const sk = parseShareFragment(loc.hash)
  setVisitorViewer(true)
  visit = new Visit(id ?? '', sk)
  const v = visit
  if (!id || !sk) {
    v.end()
    return () => undefined
  }
  setShareSource({
    id,
    grant: () => v.grant,
    fileKey: (fileId) => v.fileKey(fileId),
    chunk: (fileId, i, o) => v.withGrant((g) => visitApi.chunk(id, fileId, i, g, o)),
    thumb: (fileId, signal) => v.withGrant((g) => visitApi.thumb(id, fileId, g, signal)),
  })
  const onProblem = () => v.recheck()
  const onVisible = () => {
    if (document.visibilityState === 'visible') v.wake()
  }
  window.addEventListener('vault:viewer-problem', onProblem)
  document.addEventListener('visibilitychange', onVisible)
  void v.start()
  return () => {
    v.stopTimers()
    window.removeEventListener('vault:viewer-problem', onProblem)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

/** The person typed the link's password. */
export function submitSharePassword(password: string): Promise<void> {
  return visit ? visit.password(password) : Promise.resolve()
}

/** Try again after "No connection" or "Too many tries". */
export function retryVisit(): void {
  if (!visit || visit.ended) return
  if (visit.keys) {
    set({ phase: { s: 'opening' } })
    void visit.open(visit.salt ? 'password' : 'first')
  } else void visit.start()
}
