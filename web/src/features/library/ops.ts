import { ApiError, api, messageFor } from '@/lib/api'
import { encryptFolderName, encryptMeta, fileKeyForServer, startLogin, type FileMeta } from '@/lib/crypto'
import { newFolderId } from '@/lib/files'
import { nameProblem } from '@/lib/names'
import { toast } from '@/components/ui/feedback'
import { decodeMany } from './decode'
import { descendantFolders, isInside, uniqueName, unlockedRoot } from './derive'
import { libraryContext, mutateLibrary, syncNow, useLibraryStore } from './store'
import { adjustAccount, afterChange, refreshAccount } from './live'
import type { LibFile, LibFolder } from './types'

/** A name that is already taken in the target folder. The caller asks "Keep both / Cancel" and tries again with keepBoth. */
export class NameClashError extends Error {
  readonly clashes: { id: string; name: string; kind: 'file' | 'folder' }[]
  constructor(clashes: { id: string; name: string; kind: 'file' | 'folder' }[]) {
    super(clashes.length === 1 ? `There is already a ${clashes[0]!.name} here.` : `There are already ${clashes.length} items with these names here.`)
    this.name = 'NameClashError'
    this.clashes = clashes
  }
}

/** Locked files are about to go in an unlocked folder, which asks for the password. The caller asks and tries again with `auth`. */
export class PasswordNeededError extends Error {
  constructor(readonly count: number) {
    super('Type your password to unlock these files.')
    this.name = 'PasswordNeededError'
  }
}

function metaKey(): CryptoKey {
  const c = libraryContext()
  if (!c) throw new ApiError(0, 'error', 'Vault is not ready yet. Try again in a moment.')
  return c.metaKey
}

function lib() {
  return useLibraryStore.getState()
}

/** Names taken inside a folder by live items, lower-cased. */
export function takenNames(folderId: string, ignore: ReadonlySet<string> = new Set()): Set<string> {
  const s = lib()
  const out = new Set<string>()
  for (const f of s.files.values()) if (f.folder === folderId && !f.deletedAt && !ignore.has(f.id)) out.add(f.name.toLowerCase())
  for (const f of s.folders.values()) if (f.parent === folderId && !f.deletedAt && !ignore.has(f.id)) out.add(f.name.toLowerCase())
  return out
}

export function nameTaken(folderId: string, name: string, ignoreId?: string): boolean {
  return takenNames(folderId, ignoreId ? new Set([ignoreId]) : undefined).has(name.trim().toLowerCase())
}

/** `delta`: what this change does to the figures shown (space used, of which in the bin), applied at once. */
/** Stored bytes of these files. */
function stored(ids: string[]): number {
  return ids.reduce((n, id) => n + (lib().files.get(id)?.sizeCt ?? 0), 0)
}

async function run<T>(apply: () => () => void, call: () => Promise<T>, delta?: { used?: number; bin?: number }): Promise<T> {
  const undo = apply()
  if (delta) adjustAccount(delta)
  try {
    const r = await call()
    void syncNow()
    afterChange()
    return r
  } catch (e) {
    undo()
    if (delta) adjustAccount({ used: -(delta.used ?? 0), bin: -(delta.bin ?? 0) })
    void syncNow()
    refreshAccount()
    if (!(e instanceof NameClashError) && !(e instanceof ApiError && e.code === 'cycle')) toast.error(messageFor(e))
    throw e
  }
}

function metaOf(f: LibFile, name: string): FileMeta {
  const m: FileMeta = { name, type: f.type, size: f.size }
  if (f.mtime !== undefined) m.mtime = f.mtime
  if (f.taken !== undefined) m.taken = f.taken
  if (f.w !== undefined) m.w = f.w
  if (f.h !== undefined) m.h = f.h
  if (f.dur !== undefined) m.dur = f.dur
  if (f.smaller) m.smaller = true
  if (f.title !== undefined) m.title = f.title
  if (f.artist !== undefined) m.artist = f.artist
  if (f.album !== undefined) m.album = f.album
  return m
}

/** `unlocked`: the server will be able to open what is put in it (PROTOCOL 4.8). */
export async function createFolder(parent: string, name: string, unlocked = false): Promise<LibFolder> {
  const clean = name.trim()
  if (!clean) throw new ApiError(400, 'error', 'Give the folder a name.')
  const problem = nameProblem(clean)
  if (problem) throw new ApiError(400, 'error', problem)
  if (nameTaken(parent, clean)) throw new NameClashError([{ id: '', name: clean, kind: 'folder' }])
  const id = newFolderId()
  const enc = await encryptFolderName(metaKey(), clean, id, unlocked)
  const folder: LibFolder = { id, parent, name: clean, rev: 0, open: unlocked || undefined }
  return run(
    () => mutateLibrary((d) => d.folders.set(id, folder)),
    async () => {
      await api.createFolder({ id, parent, name: enc, open: unlocked || undefined })
      return folder
    },
  )
}

export async function renameFolder(id: string, name: string, opts: { keepBoth?: boolean } = {}): Promise<void> {
  const f = lib().folders.get(id)
  if (!f) return
  let clean = name.trim()
  if (!clean || clean === f.name) return
  const problem = nameProblem(clean)
  if (problem) throw new ApiError(400, 'error', problem)
  if (nameTaken(f.parent, clean, id)) {
    if (!opts.keepBoth) throw new NameClashError([{ id, name: clean, kind: 'folder' }])
    clean = uniqueName(clean, takenNames(f.parent, new Set([id])))
  }
  const enc = await encryptFolderName(metaKey(), clean, id, f.open)
  await run(
    () => mutateLibrary((d) => d.folders.set(id, { ...f, name: clean })),
    () => api.renameFolder(id, enc),
  )
}

export async function renameFile(id: string, name: string, opts: { keepBoth?: boolean } = {}): Promise<void> {
  const f = lib().files.get(id)
  if (!f) return
  let clean = name.trim()
  if (!clean || clean === f.name) return
  const problem = nameProblem(clean)
  if (problem) throw new ApiError(400, 'error', problem)
  if (nameTaken(f.folder, clean, id)) {
    if (!opts.keepBoth) throw new NameClashError([{ id, name: clean, kind: 'file' }])
    clean = uniqueName(clean, takenNames(f.folder, new Set([id])))
  }
  const enc = await encryptMeta(metaKey(), metaOf(f, clean), id)
  await run(
    () => mutateLibrary((d) => d.files.set(id, { ...f, name: clean })),
    () => api.renameFile(id, enc),
  )
}

/**
 * Keeps what a song's tags say in its own (locked) details, so no device has to read the song again just to list it.
 * Silent: it runs behind the member's back, and refuses to touch a file that changed since this device last saw it.
 */
export async function saveTrackTags(id: string, tags: { title?: string; artist?: string; album?: string; duration?: number }): Promise<void> {
  const f = lib().files.get(id)
  if (!f || f.deletedAt || f.title || (f.title === '' && !tags.title) || !f.rev) return
  const add = { title: tags.title ?? '', artist: tags.artist, album: tags.album, dur: f.dur ?? tags.duration }
  try {
    await api.renameFile(id, await encryptMeta(metaKey(), metaOf({ ...f, ...add }, f.name), id), f.rev)
    mutateLibrary((d) => {
      const now = d.files.get(id)
      if (now) d.files.set(id, { ...now, ...add })
    })
  } catch {
    // offline, or changed elsewhere meanwhile: another visit does it
  }
}

export interface MoveArgs {
  files: string[]
  folders: string[]
  to: string
}

/**
 * Moving is a change to the list only: nothing is sent again (docs/PLAN: instant). Out of an unlocked folder the files are
 * locked again; into one, `auth` (passwordProof) is needed when some were locked.
 */
export async function moveItems(args: MoveArgs, opts: { keepBoth?: boolean; auth?: string } = {}): Promise<void> {
  const s = lib()
  for (const id of args.folders) {
    if (isInside(s.folders, args.to, id)) throw new ApiError(409, 'cycle', "A folder can't go inside itself.")
  }
  const files = args.files.filter((id) => {
    const f = s.files.get(id)
    return f && f.folder !== args.to
  })
  const folders = args.folders.filter((id) => {
    const f = s.folders.get(id)
    return f && f.parent !== args.to
  })
  if (!files.length && !folders.length) return

  // Names already in the target, plus the ones arriving (two arriving items can clash with each other).
  const taken = takenNames(args.to)
  const clashes: { id: string; name: string; kind: 'file' | 'folder' }[] = []
  const renames: { id: string; kind: 'file' | 'folder'; name: string }[] = []
  const take = (id: string, kind: 'file' | 'folder', name: string) => {
    if (taken.has(name.toLowerCase())) {
      clashes.push({ id, name, kind })
      renames.push({ id, kind, name: uniqueName(name, taken) })
      taken.add(uniqueName(name, taken).toLowerCase())
    } else taken.add(name.toLowerCase())
  }
  for (const id of folders) take(id, 'folder', s.folders.get(id)!.name)
  for (const id of files) take(id, 'file', s.files.get(id)!.name)
  if (clashes.length && !opts.keepBoth) throw new NameClashError(clashes)
  const moving = [...expand({ files, folders }).files]
  const locked = unlockedRoot(s.folders, args.to) ? moving.filter((id) => !s.files.get(id)?.open) : []
  if (locked.length && !opts.auth) throw new PasswordNeededError(locked.length)
  const unlock = locked.length ? { auth: opts.auth, keys: await keysForServer(locked) } : {}
  for (const r of renames) {
    if (r.kind === 'file') await renameFile(r.id, r.name, { keepBoth: true })
    else await renameFolder(r.id, r.name, { keepBoth: true })
  }

  await run(
    () =>
      mutateLibrary((d) => {
        for (const id of files) d.files.set(id, { ...d.files.get(id)!, folder: args.to })
        for (const id of folders) d.folders.set(id, { ...d.folders.get(id)!, parent: args.to })
        settleOpen(d, moving)
      }),
    () => api.move({ files, folders, to: args.to, ...unlock }),
  )
}

// ---------- unlocked folders (PROTOCOL 4.8) ----------

/** The proof the server asks for before it unlocks anything. A wrong password (`cannot_unlock`) is found out here, not sent. */
export async function passwordProof(password: string): Promise<string> {
  const me = await api.me() // the newest settings: the password may have changed on another device
  const login = await startLogin(me.user.username, password, me.kdf)
  await login.unlock(me.wrap_master)
  return login.auth
}

async function keysForServer(ids: Iterable<string>): Promise<Record<string, string>> {
  const files = [...ids].map((id) => lib().files.get(id)).filter((f) => f !== undefined)
  const key = metaKey()
  return Object.fromEntries(await decodeMany(files, async (f) => [f.id, await fileKeyForServer(key, f.keyWrap, f.id)] as const))
}

/** A file is unlocked exactly when its folder is: sets that again for these files. */
function settleOpen(d: { files: Map<string, LibFile>; folders: Map<string, LibFolder> }, ids: Iterable<string>): void {
  const known = new Map<string, true | undefined>()
  for (const id of ids) {
    const f = d.files.get(id)
    if (!f) continue
    if (!known.has(f.folder)) known.set(f.folder, unlockedRoot(d.folders, f.folder) ? true : undefined)
    const open = known.get(f.folder)
    if (f.open !== open) d.files.set(id, { ...f, open })
  }
}

/** Gives the server the keys of everything in the folder (the bin included). Nothing is fetched or sent again. */
export async function unlockFolder(id: string, password: string): Promise<void> {
  const auth = await passwordProof(password)
  for (let attempt = 0; ; attempt++) {
    await syncNow() // files added on another device need their key given too
    const f = lib().folders.get(id)
    if (!f || f.deletedAt) throw new ApiError(404, 'not_found', '')
    const files = expand({ files: [], folders: [id] }).files
    try {
      await api.unlockFolder(id, { auth, name: await encryptFolderName(metaKey(), f.name, id, true), keys: await keysForServer(files) })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'keys_needed' && attempt < 2) continue // one arrived in between
      throw e
    }
    mutateLibrary((d) => {
      d.folders.set(id, { ...d.folders.get(id)!, open: true })
      settleOpen(d, files)
    })
    void syncNow()
    afterChange()
    return
  }
}

/** The server erases the keys: only the member can open what is in it again. */
export async function lockFolder(id: string): Promise<void> {
  const f = lib().folders.get(id)
  if (!f) return
  const all = expand({ files: [], folders: [id] })
  const name = await encryptFolderName(metaKey(), f.name, id)
  await run(
    () =>
      mutateLibrary((d) => {
        for (const x of all.folders) if (d.folders.get(x)?.open) d.folders.set(x, { ...d.folders.get(x)!, open: undefined })
        settleOpen(d, all.files)
      }),
    () => api.lockFolder(id, name),
  )
}

/** The key of a file being added, when it goes in an unlocked folder. The server's word is not enough to be given one. */
export async function keyForUnlocked(folderId: string, keyWrap: string, fileId: string): Promise<string | undefined> {
  if (!unlockedRoot(lib().folders, folderId)) await syncNow()
  return unlockedRoot(lib().folders, folderId) ? fileKeyForServer(metaKey(), keyWrap, fileId) : undefined
}

interface Ids {
  files: string[]
  folders: string[]
}

/** The items plus everything inside the folders (by id). */
function expand(ids: Ids): { files: Set<string>; folders: Set<string> } {
  const s = lib()
  const folders = new Set<string>()
  for (const id of ids.folders) for (const d of descendantFolders(s.folders, id)) folders.add(d)
  const files = new Set(ids.files)
  for (const f of s.files.values()) if (folders.has(f.folder)) files.add(f.id)
  return { files, folders }
}

export async function trashItems(ids: Ids): Promise<void> {
  if (!ids.files.length && !ids.folders.length) return
  const all = expand(ids)
  const now = Date.now()
  await run(
    () =>
      mutateLibrary((d) => {
        for (const id of all.files) {
          const f = d.files.get(id)
          if (f && !f.deletedAt) d.files.set(id, { ...f, deletedAt: now })
        }
        for (const id of all.folders) {
          const f = d.folders.get(id)
          if (f && !f.deletedAt) d.folders.set(id, { ...f, deletedAt: now })
        }
      }),
    () => api.trash(ids),
    // trashing frees nothing: the bin still counts until it is gone; only the bin figure grows
    { bin: stored([...all.files].filter((id) => !lib().files.get(id)?.deletedAt)) },
  )
}

export async function restoreItems(ids: Ids): Promise<void> {
  if (!ids.files.length && !ids.folders.length) return
  const all = expand(ids)
  await run(
    () =>
      mutateLibrary((d) => {
        for (const id of all.folders) {
          const f = d.folders.get(id)
          if (!f) continue
          // A folder whose parent is still in the bin comes back at the top level.
          const parent = f.parent && d.folders.get(f.parent)?.deletedAt && !all.folders.has(f.parent) ? '' : f.parent
          d.folders.set(id, { ...f, parent, deletedAt: undefined })
        }
        for (const id of all.files) {
          const f = d.files.get(id)
          if (!f) continue
          const folder = f.folder && d.folders.get(f.folder)?.deletedAt && !all.folders.has(f.folder) ? '' : f.folder
          d.files.set(id, { ...f, folder, deletedAt: undefined })
        }
        settleOpen(d, all.files)
      }),
    () => api.restore(ids),
    { bin: -stored([...all.files].filter((id) => lib().files.get(id)?.deletedAt)) },
  )
}

/** Gone for good, now. */
export async function purgeItems(ids: Ids): Promise<void> {
  if (!ids.files.length && !ids.folders.length) return
  const all = expand(ids)
  await run(
    () =>
      mutateLibrary((d) => {
        for (const id of all.files) d.files.delete(id)
        for (const id of all.folders) d.folders.delete(id)
      }),
    () => api.purge(ids),
    // gone for good: the bytes are freed
    { used: -stored([...all.files].filter((id) => lib().files.get(id)?.deletedAt)), bin: -stored([...all.files].filter((id) => lib().files.get(id)?.deletedAt)) },
  )
}

export async function purgeAll(): Promise<void> {
  await run(
    () =>
      mutateLibrary((d) => {
        for (const [id, f] of d.files) if (f.deletedAt) d.files.delete(id)
        for (const [id, f] of d.folders) if (f.deletedAt) d.folders.delete(id)
      }),
    () => api.purge({ all: true }),
    (() => {
      const freed = stored([...lib().files.values()].filter((f) => f.deletedAt).map((f) => f.id))
      return { used: -freed, bin: -freed }
    })(),
  )
}
