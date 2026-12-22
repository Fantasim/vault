// An in-memory stand-in for the Vault server, implementing docs/PROTOCOL.md 6.1 to 6.4 closely enough to test the
// library, the upload engine and downloads end to end with REAL locking (the fake only ever sees ciphertext, like the
// real server). Tests: `const s = createFakeServer(); s.install()`.
import { setFetch } from '@/lib/api'
import type { DownloadEntry, FileRow, Folder, Kind } from '@/lib/api'
import { MAX_FILE, ctChunkLen } from '@/lib/crypto/constants'

type StoredFile = FileRow & { fp: string; src_fp?: string }
interface Upload {
  id: string
  folder: string
  size: number
  chunks: number
  fp: string
  src_fp?: string
  key_wrap: string
  meta: string
  ext: string
  kind: Kind
  created_at: number
  have: Map<number, Uint8Array>
}

export interface FakeServerOptions {
  quota?: number | null
  disabled?: boolean
  serviceFull?: boolean
  now?: () => number
  /** The account whose password is asked for again (unlocked folders); from createAccount */
  account?: { kdf: { salt: string; iter: number }; wrap_master: string; auth: string }
}

export interface FakeServer {
  install(): void
  /** The request handler itself, for tests that wrap it (to make one call fail) */
  handle(path: string, init?: RequestInit): Promise<Response>
  calls: { method: string; path: string; headers: Record<string, string> }[]
  folders: Map<string, Folder>
  files: Map<string, StoredFile>
  uploads: Map<string, Upload>
  chunks: Map<string, Uint8Array>
  thumbs: Map<string, Uint8Array>
  /** Light copies: by file id (6.8) */
  lights: Map<string, { id: string; size: number; chunks: number; ready: boolean; have: Map<number, Uint8Array> }>
  /** The keys of files in unlocked folders (6.9) */
  openKeys: Map<string, string>
  downloads: Map<string, DownloadEntry[]>
  rev: number
  quota: number | null
  disabled: boolean
  serviceFull: boolean
  /** Fail the next n requests with a network error (as if the connection dropped) */
  dropNext(n: number): void
  /** While true every request fails with a network error */
  offline: boolean
  /** Goes offline by itself after this many upload pieces were stored (null = never) */
  offlineAfterChunks: number | null
  used(): number
  /** Server-side purge of everything older than the bin time, for tests of the 12 hour rule */
  seedFile(row: Partial<StoredFile> & { id: string }): StoredFile
}

const json = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const err = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status)

export function createFakeServer(opts: FakeServerOptions = {}): FakeServer {
  const now = opts.now ?? (() => Date.now())
  const tombs: { kind: 'folder' | 'file'; id: string; rev: number }[] = []
  const s: FakeServer = {
    handle: async () => new Response(null, { status: 404 }),
    calls: [],
    folders: new Map(),
    files: new Map(),
    uploads: new Map(),
    chunks: new Map(),
    thumbs: new Map(),
    lights: new Map(),
    openKeys: new Map(),
    downloads: new Map(),
    rev: 1,
    quota: opts.quota === undefined ? 500 * 1e9 : opts.quota,
    disabled: opts.disabled ?? false,
    serviceFull: opts.serviceFull ?? false,
    offline: false,
    offlineAfterChunks: null,
    install() {
      setFetch(handle)
    },
    dropNext(n) {
      drop = n
    },
    used() {
      let n = 0
      for (const f of s.files.values()) n += f.size
      for (const u of s.uploads.values()) n += u.size + 28 * u.chunks
      return n
    },
    seedFile(row) {
      const f: StoredFile = {
        folder: '',
        size: 0,
        chunks: 1,
        meta: '',
        key_wrap: '',
        ext: '',
        kind: 'other',
        thumb: false,
        created_at: now(),
        rev: ++s.rev,
        fp: row.id,
        ...row,
      }
      s.files.set(f.id, f)
      return f
    },
  }
  s.handle = (path, init) => handle(path, init)
  let drop = 0
  const bump = () => ++s.rev

  // 4.8: the server has a file's key exactly when the file is in an unlocked folder
  const unlocked = (folder: string): boolean => {
    for (let f = s.folders.get(folder); f; f = s.folders.get(f.parent)) if (f.open) return true
    return false
  }
  const needsKeys = (files: Iterable<StoredFile>, keys: Record<string, string>) => [...files].filter((f) => !s.openKeys.has(f.id) && !keys[f.id]).map((f) => f.id)
  const settleOpen = (keys: Record<string, string> = {}) => {
    for (const f of s.files.values()) {
      const open = unlocked(f.folder)
      if (open && !s.openKeys.has(f.id)) s.openKeys.set(f.id, keys[f.id]!)
      if (!open) s.openKeys.delete(f.id)
      if (!!f.open !== open) s.files.set(f.id, { ...f, open: open || undefined, rev: bump() })
    }
  }

  const live = (f: { deleted_at?: number }) => !f.deleted_at
  const descendants = (id: string): string[] => {
    const out = [id]
    for (let i = 0; i < out.length; i++) for (const f of s.folders.values()) if (f.parent === out[i]) out.push(f.id)
    return out
  }

  async function handle(path: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? 'GET'
    const headers = (init?.headers ?? {}) as Record<string, string>
    s.calls.push({ method, path, headers })
    if (s.offline || drop > 0) {
      if (drop > 0) drop--
      throw new TypeError('Failed to fetch')
    }
    const u = new URL(path, 'http://vault.test')
    const p = u.pathname
    const body = init?.body
    const j = async (): Promise<Record<string, any>> => (typeof body === 'string' ? JSON.parse(body) : {})
    let m: RegExpMatchArray | null

    if (p === '/api/state') return json({ user: { id: 'u1', username: 'marie', admin: false }, version: 'test', first: false })
    if (p === '/api/me')
      return json({
        user: { id: 'u1', username: 'marie', admin: false, created_at: 0 },
        wrap_master: opts.account?.wrap_master ?? 'x',
        kdf: opts.account?.kdf ?? { salt: 'x', iter: 600000 },
        disabled: s.disabled,
        quota: s.quota,
        used: s.used(),
        bin: 0,
        session_id: 's1',
      })
    if (p === '/api/usage') return json({ used: s.used(), quota: s.quota, bin: 0, files: s.files.size, folders: s.folders.size })

    if (p === '/api/index') {
      const since = Number(u.searchParams.get('since') ?? 0)
      return json({
        rev: s.rev,
        folders: [...s.folders.values()].filter((f) => f.rev > since),
        files: [...s.files.values()].filter((f) => f.rev > since).map(({ fp: _fp, src_fp: _src, ...row }) => row),
        removed: {
          folders: tombs.filter((t) => t.kind === 'folder' && t.rev > since).map((t) => t.id),
          files: tombs.filter((t) => t.kind === 'file' && t.rev > since).map((t) => t.id),
        },
      })
    }

    if (p === '/api/folders' && method === 'POST') {
      const b = await j()
      if (s.folders.has(b.id)) return err(409, 'exists')
      if (b.parent && !s.folders.has(b.parent)) return err(404, 'not_found')
      const f: Folder = { id: b.id, parent: b.parent, name: b.name, rev: bump(), open: b.open }
      s.folders.set(f.id, f)
      return json(f, 201)
    }
    if ((m = p.match(/^\/api\/folders\/([^/]+)\/(unlock|lock)$/)) && method === 'POST') {
      const f = s.folders.get(m[1]!)
      if (!f) return err(404, 'not_found')
      const b = await j()
      if (m[2] === 'lock') {
        for (const id of descendants(f.id)) s.folders.set(id, { ...s.folders.get(id)!, open: undefined, rev: bump() })
        s.folders.set(f.id, { ...s.folders.get(f.id)!, name: b.name })
        settleOpen()
        return json(null, 204)
      }
      if (b.auth !== opts.account?.auth) return err(401, 'bad_login')
      const inside = new Set(descendants(f.id))
      const missing = needsKeys([...s.files.values()].filter((x) => inside.has(x.folder)), b.keys)
      if (missing.length) return err(409, 'keys_needed', { missing })
      s.folders.set(f.id, { ...f, name: b.name, open: true, rev: bump() })
      settleOpen(b.keys)
      return json(null, 204)
    }
    if ((m = p.match(/^\/api\/folders\/([^/]+)$/)) && method === 'PATCH') {
      const f = s.folders.get(m[1]!)
      if (!f) return err(404, 'not_found')
      const b = await j()
      s.folders.set(f.id, { ...f, name: b.name, rev: bump() })
      return json(null, 204)
    }
    if ((m = p.match(/^\/api\/files\/([^/]+)$/)) && method === 'PATCH') {
      const f = s.files.get(m[1]!)
      if (!f) return err(404, 'not_found')
      const b = await j()
      if (b.rev && b.rev !== f.rev) return err(409, 'changed')
      s.files.set(f.id, { ...f, meta: b.meta, rev: bump() })
      return json(null, 204)
    }
    if (p === '/api/move') {
      const b = await j()
      for (const id of b.folders as string[]) if (descendants(id).includes(b.to)) return err(409, 'cycle')
      if (unlocked(b.to)) {
        const inside = new Set((b.folders as string[]).flatMap(descendants))
        const missing = needsKeys([...s.files.values()].filter((x) => inside.has(x.folder) || b.files.includes(x.id)), b.keys ?? {})
        if (missing.length) return err(409, 'keys_needed', { missing })
        if (b.keys && b.auth !== opts.account?.auth) return err(401, 'bad_login')
      }
      for (const id of b.folders as string[]) s.folders.set(id, { ...s.folders.get(id)!, parent: b.to, rev: bump() })
      for (const id of b.files as string[]) s.files.set(id, { ...s.files.get(id)!, folder: b.to, rev: bump() })
      settleOpen(b.keys)
      return json(null, 204)
    }
    if (p === '/api/trash') {
      const b = await j()
      const at = now()
      const fids = new Set<string>()
      for (const id of b.folders as string[]) for (const d of descendants(id)) fids.add(d)
      for (const id of fids) {
        const f = s.folders.get(id)
        if (f && live(f)) s.folders.set(id, { ...f, deleted_at: at, rev: bump() })
      }
      const files = new Set<string>(b.files)
      for (const f of s.files.values()) if (fids.has(f.folder)) files.add(f.id)
      for (const id of files) {
        const f = s.files.get(id)
        if (f && live(f)) s.files.set(id, { ...f, deleted_at: at, rev: bump() })
      }
      return json(null, 204)
    }
    if (p === '/api/bin/restore') {
      const b = await j()
      const fids = new Set<string>()
      for (const id of b.folders as string[]) for (const d of descendants(id)) fids.add(d)
      for (const id of fids) {
        const f = s.folders.get(id)
        if (!f) continue
        const parent = f.parent && s.folders.get(f.parent)?.deleted_at && !fids.has(f.parent) ? '' : f.parent
        s.folders.set(id, { ...f, parent, deleted_at: undefined, rev: bump() })
      }
      const files = new Set<string>(b.files)
      for (const f of s.files.values()) if (fids.has(f.folder)) files.add(f.id)
      for (const id of files) {
        const f = s.files.get(id)
        if (!f) continue
        const folder = f.folder && s.folders.get(f.folder)?.deleted_at && !fids.has(f.folder) ? '' : f.folder
        s.files.set(id, { ...f, folder, deleted_at: undefined, rev: bump() })
      }
      return json(null, 204)
    }
    if (p === '/api/bin/purge') {
      const b = await j()
      const fids = new Set<string>()
      const files = new Set<string>()
      if (b.all) {
        for (const f of s.folders.values()) if (f.deleted_at) fids.add(f.id)
        for (const f of s.files.values()) if (f.deleted_at) files.add(f.id)
      } else {
        for (const id of b.folders as string[]) for (const d of descendants(id)) fids.add(d)
        for (const id of b.files as string[]) files.add(id)
        for (const f of s.files.values()) if (fids.has(f.folder)) files.add(f.id)
      }
      for (const id of fids) {
        s.folders.delete(id)
        tombs.push({ kind: 'folder', id, rev: bump() })
      }
      for (const id of files) {
        s.files.delete(id)
        tombs.push({ kind: 'file', id, rev: bump() })
      }
      return json(null, 204)
    }
    if (p === '/api/check') {
      const b = await j()
      const dups: Record<string, { file: string; deleted: boolean; smaller: boolean }> = {}
      for (const fp of b.fps as string[]) {
        for (const f of s.files.values()) {
          if (f.fp === fp || f.src_fp === fp) {
            dups[fp] = { file: f.id, deleted: !!f.deleted_at, smaller: !!f.src_fp }
            break
          }
        }
      }
      return json({ dups })
    }

    if ((m = p.match(/^\/api\/files\/([^/]+)\/chunks\/(\d+)$/))) {
      const id = m[1]!
      const i = Number(m[2])
      const bytes = s.chunks.get(`${id}/${i}`)
      if (!bytes || !s.files.has(id)) return err(404, 'not_found')
      if (headers['X-Vault-Intent'] === 'download') {
        const list = s.downloads.get(id) ?? []
        const how = headers['X-Vault-Via'] === 'folder' ? 'folder' : 'single'
        let e = list[0]
        if (!e || e.complete || e.how !== how) {
          e = { at: now(), device: 'Test browser', ip: '127.0.0.1', how, sent: 0, size: s.files.get(id)!.size, complete: false, this_device: true }
          list.unshift(e)
          if (list.length > 10) list.length = 10
        }
        e.sent += bytes.length
        e.complete = e.sent >= e.size
        s.downloads.set(id, list)
      }
      return new Response(bytes.slice().buffer as ArrayBuffer, { status: 200 })
    }
    if ((m = p.match(/^\/api\/files\/([^/]+)\/light$/)) && method === 'POST') {
      const f = s.files.get(m[1]!)
      const b = await j()
      if (s.disabled) return err(403, 'account_disabled')
      if (!f || f.deleted_at) return err(404, 'not_found')
      if (b.size > (f.size - 28 * f.chunks) * 0.75 || (f.kind !== 'music' && f.kind !== 'video')) return err(400, 'no_light')
      const old = s.lights.get(f.id)
      if (old) return err(409, old.ready ? 'exists' : 'busy')
      if (s.serviceFull) return err(507, 'service_full')
      s.lights.set(f.id, { id: b.id, size: b.size, chunks: b.chunks, ready: false, have: new Map() })
      return json({ id: b.id }, 201)
    }
    if ((m = p.match(/^\/api\/files\/([^/]+)\/light\/([^/]+)\/(finish|chunks\/(\d+))$/))) {
      const f = s.files.get(m[1]!)
      const l = s.lights.get(m[1]!)
      if (!f || !l || l.id !== m[2]) return err(404, 'not_found')
      const i = Number(m[4])
      if (method === 'GET') return l.ready && l.have.has(i) ? new Response(l.have.get(i)!.slice().buffer as ArrayBuffer) : err(404, 'not_found')
      if (method === 'PUT') {
        const bytes = new Uint8Array(await new Response(body as BodyInit).arrayBuffer())
        if (l.ready) return err(404, 'not_found')
        if (i >= l.chunks || bytes.length !== ctChunkLen(i, l.size)) return err(400, 'bad_chunk')
        l.have.set(i, bytes)
        return json(null, 204)
      }
      if (l.have.size !== l.chunks) return err(409, 'incomplete')
      l.ready = true
      const row = { ...f, light: { id: l.id, size: l.size }, rev: bump() }
      s.files.set(f.id, row)
      const { fp: _fp, src_fp: _src, ...pub } = row
      return json(pub)
    }
    if ((m = p.match(/^\/api\/files\/([^/]+)\/thumb$/))) {
      const id = m[1]!
      if (method === 'PUT') {
        if (!s.files.has(id)) return err(404, 'not_found')
        s.thumbs.set(id, new Uint8Array(await new Response(body as BodyInit).arrayBuffer()))
        s.files.set(id, { ...s.files.get(id)!, thumb: true, rev: bump() })
        return json(null, 204)
      }
      const t = s.thumbs.get(id)
      return t ? new Response(t.slice().buffer as ArrayBuffer) : err(404, 'not_found')
    }
    if ((m = p.match(/^\/api\/files\/([^/]+)\/downloads$/))) return json(s.downloads.get(m[1]!) ?? [])

    // ---- uploads ----
    if (p === '/api/uploads' && method === 'POST') {
      const b = await j()
      if (s.disabled) return err(403, 'account_disabled')
      if (b.size > MAX_FILE) return err(413, 'too_big')
      if (b.folder && !s.folders.has(b.folder)) return err(404, 'not_found')
      for (const f of s.files.values()) {
        if (f.fp === b.fp || f.src_fp === b.fp || (b.src_fp && (f.fp === b.src_fp || f.src_fp === b.src_fp)))
          return err(409, 'duplicate', { file: f.id, deleted: !!f.deleted_at, smaller: !!f.src_fp })
      }
      for (const up of s.uploads.values()) {
        if (up.fp === b.fp) return json({ id: up.id, have: [...up.have.keys()].sort((x, y) => x - y), key_wrap: up.key_wrap, resume: true })
      }
      if (s.serviceFull) return err(507, 'service_full')
      const need = b.size + 28 * b.chunks
      if (s.quota !== null && s.used() + need > s.quota) return err(507, 'quota_full')
      const up: Upload = {
        id: b.id,
        folder: b.folder,
        size: b.size,
        chunks: b.chunks,
        fp: b.fp,
        src_fp: b.src_fp,
        key_wrap: b.key_wrap,
        meta: b.meta,
        ext: b.ext,
        kind: b.kind,
        created_at: now(),
        have: new Map(),
      }
      s.uploads.set(up.id, up)
      return json({ id: up.id, have: [] }, 201)
    }
    if (p === '/api/uploads' && method === 'GET')
      return json([...s.uploads.values()].map((u) => ({ id: u.id, folder: u.folder, size: u.size, chunks: u.chunks, have: [...u.have.keys()], fp: u.fp, key_wrap: u.key_wrap, meta: u.meta, created_at: u.created_at })))
    if ((m = p.match(/^\/api\/uploads\/([^/]+)\/chunks\/(\d+)$/)) && method === 'PUT') {
      const up = s.uploads.get(m[1]!)
      if (!up) return err(404, 'not_found')
      const i = Number(m[2])
      const bytes = new Uint8Array(await new Response(body as BodyInit).arrayBuffer())
      if (s.offline) throw new TypeError('Failed to fetch') // the connection dropped while the piece was on its way
      if (i >= up.chunks || bytes.length !== ctChunkLen(i, up.size)) return err(400, 'bad_chunk')
      up.have.set(i, bytes)
      if (s.offlineAfterChunks !== null && --s.offlineAfterChunks <= 0) {
        s.offlineAfterChunks = null
        s.offline = true
      }
      return json(null, 204)
    }
    if ((m = p.match(/^\/api\/uploads\/([^/]+)\/finish$/)) && method === 'POST') {
      const up = s.uploads.get(m[1]!)
      if (!up) return err(404, 'not_found')
      const missing: number[] = []
      for (let i = 0; i < up.chunks; i++) if (!up.have.has(i)) missing.push(i)
      if (missing.length) return err(409, 'incomplete', { missing })
      const { open_key } = await j()
      if (unlocked(up.folder) && !open_key) return err(409, 'keys_needed', { missing: [up.id] })
      for (const [i, b] of up.have) s.chunks.set(`${up.id}/${i}`, b)
      const row: StoredFile = {
        id: up.id,
        folder: up.folder,
        size: up.size + 28 * up.chunks,
        chunks: up.chunks,
        meta: up.meta,
        key_wrap: up.key_wrap,
        ext: up.ext,
        kind: up.kind,
        thumb: false,
        created_at: now(),
        rev: bump(),
        fp: up.fp,
        src_fp: up.src_fp,
      }
      s.files.set(row.id, row)
      s.uploads.delete(up.id)
      settleOpen({ [row.id]: open_key })
      const { fp: _fp, src_fp: _src, ...pub } = s.files.get(row.id)!
      return json(pub)
    }
    if ((m = p.match(/^\/api\/uploads\/([^/]+)$/)) && method === 'DELETE') {
      s.uploads.delete(m[1]!)
      return json(null, 204)
    }
    return err(404, 'not_found')
  }
  return s
}
