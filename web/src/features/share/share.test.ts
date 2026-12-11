// @vitest-environment node
// Sharing by link, the member's side (PROTOCOL 4.6, 6.6): making a link with the real crypto, and keeping a shared
// folder up to date (rows added, removed, re-sealed after a rename or a move, in batches of 500, resumable).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { setFetch } from '@/lib/api'
import { __testing } from '@/lib/crypto/account'
import { __shareTesting, openShareFileKey, openShareLink, openShareMeta, openShareTitle } from '@/lib/crypto/share'
import { b64u } from '@/lib/crypto'
import { encryptFileKey, encryptMeta } from '@/lib/crypto/format'

vi.mock('@/components/ui/feedback', () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { toast }
})

import { __resetLibraryForTests, syncNow, useLibraryStore } from '@/features/library/store'
import { moveItems, renameFile, renameFolder, trashItems } from '@/features/library/ops'
import { seedFile, seedFolder, startedRig, type Rig } from '@/features/library/test-helpers'
import type { LibFile, LibFolder } from '@/features/library/types'
import { fakeShares, type FakeShares } from './fake-shares'
import { SHARE_BATCH, createShare, entriesFor, expiryFor, forgetSynced, linkOf, planSync, rememberSynced, syncShare, syncedRev } from './model'
import { syncAll } from './sync'

beforeAll(() => {
  __testing.setIterations(1000)
  __shareTesting.setIterations(1000)
})
afterAll(() => {
  __testing.setIterations(null)
  __shareTesting.setIterations(null)
})

let rig: Rig
let shares: FakeShares
const lib = () => useLibraryStore.getState()
const fileNamed = (n: string) => [...lib().files.values()].find((f) => f.name === n)!

// localStorage for the node environment (the sync record lives there)
const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
})
vi.stubGlobal('window', { location: { origin: 'https://files.test' } })

beforeEach(async () => {
  store.clear()
  rig = await startedRig()
  shares = fakeShares()
  setFetch((path, init) => shares.handle(path, init) ?? rig.server.handle(path, init))
})
afterEach(() => __resetLibraryForTests())

/** What a visitor would read from a share: the names (with their paths) its rows open to with the link. */
async function visitorSees(link: string): Promise<string[]> {
  const id = new URL(link).pathname.slice(3)
  const sk = b64u.decode(new URL(link).hash.slice(1))
  const s = shares.shares.get(id)!
  const keys = await openShareLink(sk)
  expect(keys.auth).toBe(s.auth)
  const out: string[] = []
  for (const r of s.rows.values()) {
    const m = await openShareMeta(keys.shareKey, r.meta, id, r.file)
    await openShareFileKey(keys.shareKey, r.key_wrap, id, r.file)
    out.push([...(m.path ?? []), m.name].join('/'))
  }
  return out.sort()
}

/** Many small readable files (real sealed details and keys, no chunks: nothing reads them here). */
async function seedMany(folderId: string, n: number, prefix: string) {
  const raw = new Uint8Array(32).fill(5)
  await Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const id = `${prefix}${String(i).padStart(21, '0')}`.slice(0, 22)
      rig.server.seedFile({
        id,
        folder: folderId,
        size: 29,
        chunks: 1,
        meta: await encryptMeta(rig.keys.metaKey, { name: `${prefix}-${i}.txt`, type: 'text/plain', size: 1 }, id),
        key_wrap: await encryptFileKey(rig.keys.metaKey, raw, id),
        ext: 'txt',
        kind: 'text',
        fp: `${prefix}fp${i}`,
        rev: ++rig.server.rev,
      })
    }),
  )
}

async function trip() {
  const top = await seedFolder(rig, 'Trip')
  const day = await seedFolder(rig, 'Day 1', top)
  await seedFile(rig, { name: 'plan.txt', folder: top })
  await seedFile(rig, { name: 'beach.jpg', folder: day })
  await seedFile(rig, { name: 'elsewhere.txt' })
  await syncNow()
  return { top, day }
}

describe('making a link', () => {
  test('a folder: every file below it, with its path; only the proof, sealed rows and owner_wrap go to the server', async () => {
    const { top } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    expect(made.link).toMatch(/^https:\/\/files\.test\/s\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/)
    expect(await visitorSees(made.link)).toEqual(['Day 1/beach.jpg', 'plan.txt'])
    const posted = shares.calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>
    const secret = new URL(made.link).hash.slice(1)
    expect(JSON.stringify(posted)).not.toContain(secret)
    expect(JSON.stringify(posted)).not.toMatch(/Trip|plan\.txt|beach/)
    expect(Object.keys(posted).sort()).toEqual(['auth', 'expires_at', 'id', 'items', 'kind', 'owner_wrap', 'root', 'title'])
    const s = shares.shares.get(made.share.id)!
    expect(await openShareTitle((await openShareLink(b64u.decode(secret))).shareKey, s.title, s.id)).toBe('Trip')
    // Any of the member's devices shows the same link again from owner_wrap.
    expect(await linkOf(s)).toBe(made.link)
    // It works 7 days.
    expect(Math.abs(s.expires_at! - expiryFor('7')!)).toBeLessThan(5000)
  })

  test('a file, with a password: the salt goes along, the password does not', async () => {
    await trip()
    const f = fileNamed('plan.txt')
    const made = await createShare({ kind: 'file', id: f.id }, { duration: 'never', password: 'second lock' })
    const posted = shares.calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>
    expect(posted.salt).toBeTypeOf('string')
    expect(posted.expires_at).toBeUndefined()
    expect(JSON.stringify(posted)).not.toContain('second lock')
    const s = shares.shares.get(made.share.id)!
    expect(b64u.decode(s.owner_wrap)).toHaveLength(12 + 64 + 16)
    const keys = await openShareLink(b64u.decode(new URL(made.link).hash.slice(1)), { password: 'second lock', salt: s.salt! })
    expect(keys.auth).toBe(s.auth)
    expect([...s.rows.keys()]).toEqual([f.id])
  })

  test('a big folder goes 500 rows at a time and reports how far it got', async () => {
    const top = await seedFolder(rig, 'Many')
    await seedMany(top, 1203, 'f')
    await syncNow()
    const progress: [number, number][] = []
    expect(entriesFor({ kind: 'folder', id: top })).toHaveLength(1203)
    const made = await createShare({ kind: 'folder', id: top }, { duration: '1' }, (d, t) => progress.push([d, t]))
    expect(shares.shares.get(made.share.id)!.rows.size).toBe(1203)
    const puts = shares.calls.filter((c) => c.method === 'PUT')
    expect(shares.calls.filter((c) => c.method === 'POST')).toHaveLength(1)
    expect(puts).toHaveLength(2)
    expect(progress.at(0)).toEqual([0, 1203])
    expect(progress.at(-1)).toEqual([1203, 1203])
    expect(progress.map((p) => p[0])).toEqual([0, 500, 1000, 1203])
    // Every row sent is at most 500 per call.
    for (const c of [...puts, shares.calls.find((x) => x.method === 'POST')!]) {
      const b = c.body as { items?: unknown[]; add?: unknown[] }
      expect((b.items ?? b.add ?? []).length).toBeLessThanOrEqual(SHARE_BATCH)
    }
  })
})

describe('keeping a shared folder up to date', () => {
  test('a file added under the folder gets its row; a file moved out or deleted loses it; a rename is sealed again', async () => {
    const { top, day } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '30' })
    const id = made.share.id
    expect(await syncAll()).toBe(0) // nothing changed since the link was made

    await seedFile(rig, { name: 'new.txt', folder: day })
    await syncNow()
    expect(await syncAll()).toBe(1)
    expect(await visitorSees(made.link)).toEqual(['Day 1/beach.jpg', 'Day 1/new.txt', 'plan.txt'])

    await renameFile(fileNamed('plan.txt').id, 'programme.txt')
    await syncNow()
    await syncAll()
    expect(await visitorSees(made.link)).toEqual(['Day 1/beach.jpg', 'Day 1/new.txt', 'programme.txt'])

    // A folder between the shared folder and its files renamed: their paths are sealed again.
    await renameFolder(day, 'First day')
    await syncNow()
    await syncAll()
    expect(await visitorSees(made.link)).toEqual(['First day/beach.jpg', 'First day/new.txt', 'programme.txt'])

    await moveItems({ files: [fileNamed('new.txt').id], folders: [], to: '' })
    await trashItems({ files: [fileNamed('beach.jpg').id], folders: [] })
    await syncNow()
    await syncAll()
    expect(await visitorSees(made.link)).toEqual(['programme.txt'])

    // A file moved in from elsewhere joins.
    await moveItems({ files: [fileNamed('elsewhere.txt').id], folders: [], to: top })
    await syncNow()
    await syncAll()
    expect(await visitorSees(made.link)).toEqual(['elsewhere.txt', 'programme.txt'])
    expect(shares.shares.get(id)!.rows.size).toBe(2)
  })

  test('renaming the shared folder itself refreshes the title', async () => {
    const { top } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    await renameFolder(top, 'Holiday')
    await syncNow()
    await syncAll()
    const s = shares.shares.get(made.share.id)!
    const keys = await openShareLink(b64u.decode(new URL(made.link).hash.slice(1)))
    expect(await openShareTitle(keys.shareKey, s.title, s.id)).toBe('Holiday')
  })

  test('the shared folder in the bin: nothing is touched (restoring brings the share back as it was)', async () => {
    const { top } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    await trashItems({ files: [], folders: [top] })
    await syncNow()
    const before = shares.calls.length
    await syncAll()
    expect(shares.calls.slice(before).filter((c) => c.method === 'PUT')).toHaveLength(0)
    expect(shares.shares.get(made.share.id)!.rows.size).toBe(2)
  })

  test('a device that never synced this share sends every row once, then nothing', async () => {
    const { top } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    forgetSynced() // another device: no record of this share
    expect(syncedRev(made.share.id)).toBe(-1)
    await syncAll()
    const put = shares.calls.filter((c) => c.method === 'PUT').at(-1)!.body as { add: unknown[]; title?: string }
    expect(put.add).toHaveLength(2)
    expect(put.title).toBeTypeOf('string')
    const n = shares.calls.length
    await syncAll()
    expect(shares.calls.slice(n).filter((c) => c.method === 'PUT')).toHaveLength(0)
  })

  test('many files to add go 500 at a time', async () => {
    const top = await seedFolder(rig, 'Big')
    await syncNow()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    await seedMany(top, 1100, 'g')
    await syncNow()
    const n = shares.calls.length
    await syncShare(shares.shares.get(made.share.id)!, lib().rev)
    const puts = shares.calls.slice(n).filter((c) => c.method === 'PUT')
    expect(puts).toHaveLength(3)
    for (const p of puts) expect((p.body as { add: unknown[] }).add.length).toBeLessThanOrEqual(500)
    expect(shares.shares.get(made.share.id)!.rows.size).toBe(1100)
  })

  test('a failure leaves the record as it was, so the next run sends what is left (and only that)', async () => {
    const { top, day } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    const rev0 = syncedRev(made.share.id)
    await seedFile(rig, { name: 'one.txt', folder: day })
    await syncNow()
    shares.failNext = 1
    await expect(syncAll()).rejects.toBeTruthy()
    expect(syncedRev(made.share.id)).toBe(rev0)
    expect(shares.shares.get(made.share.id)!.rows.size).toBe(2)
    await syncAll()
    expect(shares.shares.get(made.share.id)!.rows.size).toBe(3)
    expect(syncedRev(made.share.id)).toBe(lib().rev)
  })

  test('a stopped or run-out share is left alone', async () => {
    const { top, day } = await trip()
    const made = await createShare({ kind: 'folder', id: top }, { duration: '7' })
    shares.shares.get(made.share.id)!.stopped_at = Date.now()
    await seedFile(rig, { name: 'two.txt', folder: day })
    await syncNow()
    const n = shares.calls.length
    expect(await syncAll()).toBe(0)
    expect(shares.calls.slice(n).filter((c) => c.method === 'PUT' || c.path.startsWith('/api/shares/'))).toHaveLength(0)
    rememberSynced('gone', 1)
    await syncAll()
    expect(store.get('vault.shareSync')).not.toContain('gone') // records of shares that are no longer listed go
  })
})

describe('planSync (pure)', () => {
  const folder = (id: string, parent: string, name: string, rev: number): LibFolder => ({ id, parent, name, rev })
  const file = (id: string, folderId: string, rev: number): LibFile => ({
    id,
    folder: folderId,
    name: `${id}.txt`,
    ext: 'txt',
    kind: 'text',
    type: 'text/plain',
    size: 1,
    sizeCt: 29,
    chunks: 1,
    created: 0,
    thumb: false,
    keyWrap: '',
    rev,
  })
  const st = (folders: LibFolder[], files: LibFile[]) => ({ folders: new Map(folders.map((f) => [f.id, f])), files: new Map(files.map((f) => [f.id, f])) })

  test('adds what is missing or changed, removes what left, refreshes the title when the root changed', () => {
    const s = st([folder('root', '', 'R', 5), folder('sub', 'root', 'S', 3), folder('out', '', 'O', 1)], [file('a', 'root', 2), file('b', 'sub', 9), file('c', 'out', 1)])
    const plan = planSync({ kind: 'folder', root: 'root' }, ['a', 'c', 'gone'], 4, s)!
    expect(plan.add.map((e) => e.file.id).sort()).toEqual(['b']) // b: missing (and changed); a: unchanged since rev 4
    expect(plan.remove.sort()).toEqual(['c', 'gone'])
    expect(plan.title).toBe(true) // root rev 5 > 4
    const same = planSync({ kind: 'folder', root: 'root' }, ['a', 'b'], 9, s)!
    expect(same).toEqual({ add: [], remove: [], title: false })
  })

  test('a folder above a file changed: the file is sent again with its new path', () => {
    const s = st([folder('root', '', 'R', 1), folder('sub', 'root', 'S', 8)], [file('a', 'sub', 2)])
    const plan = planSync({ kind: 'folder', root: 'root' }, ['a'], 5, s)!
    expect(plan.add.map((e) => [e.file.id, e.path])).toEqual([['a', ['S']]])
  })

  test('root gone or in the bin: no plan at all', () => {
    expect(planSync({ kind: 'folder', root: 'nope' }, ['a'], 1, st([], []))).toBeNull()
    const binned = { ...folder('root', '', 'R', 1), deletedAt: 1 }
    expect(planSync({ kind: 'folder', root: 'root' }, ['a'], 1, st([binned], [file('a', 'root', 1)]))).toBeNull()
  })

  test('a file share: the one file, sent again after a rename', () => {
    const s = st([], [file('a', '', 7)])
    expect(planSync({ kind: 'file', root: 'a' }, ['a'], 7, s)).toEqual({ add: [], remove: [], title: false })
    const p = planSync({ kind: 'file', root: 'a' }, ['a'], 6, s)!
    expect(p.add.map((e) => e.file.id)).toEqual(['a'])
    expect(p.title).toBe(true)
  })
})

