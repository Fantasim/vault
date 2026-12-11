// The page of a shared link, with the real crypto and a fake server: every state the visitor can meet (opening, a
// password, the files, "This link no longer works", too many tries, no connection), and what the page never does
// with the link's secret.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '@/app/test-utils'
import type { ShareInfo, ShareOpened, SharedItem } from '@/lib/api'
import { __testing, keysFromMaster } from '@/lib/crypto/account'
import { sizeCt } from '@/lib/crypto/constants'
import { encryptFileKey } from '@/lib/crypto/format'
import { randomBytes } from '@/lib/crypto/random'
import { __shareTesting, createShareKeys, sealShareMeta, sealShareTitle, wrapFileKeyForShare, type ShareMeta } from '@/lib/crypto/share'
import { newId } from '@/lib/files/ids'
import { setShareSource } from '@/features/library/source'
import { __resetLibraryForTests } from '@/features/library/store'
import { setVisitorViewer } from '@/features/viewer/mode'
import ShareVisitApp from './ShareVisitApp'
import { buildLibrary, shareIdFromPath, useVisit } from './visit'

beforeAll(() => {
  __testing.setIterations(1000)
  __shareTesting.setIterations(1000)
})
afterAll(() => {
  __testing.setIterations(null)
  __shareTesting.setIterations(null)
})

type Call = { url: string; init: RequestInit }
let calls: Call[] = []

interface Built {
  id: string
  secret: string
  info: ShareInfo
  opened: ShareOpened
  auth: string
}

async function build(opts: { password?: string; kind?: 'file' | 'folder' } = {}): Promise<Built> {
  const { metaKey } = await keysFromMaster(randomBytes(32))
  const id = newId()
  const made = await createShareKeys(metaKey, id, opts.password)
  const kind = opts.kind ?? 'folder'
  const files: { name: string; path: string[] }[] =
    kind === 'folder'
      ? [
          { name: 'plan.txt', path: [] },
          { name: 'beach.txt', path: ['Day 1'] },
        ]
      : [{ name: 'letter.txt', path: [] }]
  const items: SharedItem[] = []
  for (const f of files) {
    const fileId = newId()
    const keyWrap = await encryptFileKey(metaKey, randomBytes(32), fileId)
    const meta: ShareMeta = { name: f.name, type: 'text/plain', size: 5, ...(kind === 'folder' ? { path: f.path } : {}) }
    items.push({
      file: fileId,
      size: sizeCt(5),
      chunks: 1,
      ext: 'txt',
      kind: 'text',
      thumb: false,
      key_wrap: await wrapFileKeyForShare(metaKey, keyWrap, fileId, made.keys.shareKey, id),
      meta: await sealShareMeta(made.keys.shareKey, meta, id, fileId),
    })
  }
  return {
    id,
    secret: made.secret,
    auth: made.keys.auth,
    info: { kind, has_password: !!made.salt, ...(made.salt ? { salt: made.salt } : {}) },
    opened: { grant: 'G'.repeat(54), grant_expires_at: Date.now() + 3600_000, kind, title: await sealShareTitle(made.keys.shareKey, kind === 'folder' ? 'Trip' : 'letter.txt', id), items },
  }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

function serve(b: Built, open: (auth: string) => Response = (auth) => (auth === b.auth ? json(b.opened) : json({ error: 'bad_share_proof', tries_left: 4 }, 401))) {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    if (url === `/api/s/${b.id}` && !init.method) return json(b.info)
    if (url === `/api/s/${b.id}/open` && init.method === 'POST') return open((JSON.parse(String(init.body)) as { auth: string }).auth)
    return json({ error: 'bad_share' }, 404)
  })
}

function at(path: string) {
  window.history.replaceState(null, '', path)
}

beforeEach(() => {
  calls = []
  useVisit.setState({ phase: { s: 'opening' }, title: '', kind: undefined })
})
afterEach(() => {
  vi.unstubAllGlobals()
  setShareSource(null)
  setVisitorViewer(false)
  __resetLibraryForTests()
  at('/')
})

describe('the page of a shared link', () => {
  it('opens a folder: the title, how many files, folders to enter; the secret stays in the address and goes nowhere', async () => {
    const user = userEvent.setup()
    const b = await build()
    serve(b)
    at(`/s/${b.id}#${b.secret}`)
    renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip' })).toBeTruthy()
    expect(screen.getByText(/^2 files · /)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open plan.txt' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save plan.txt' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save all' })).toBeTruthy()
    expect(screen.getByText('Shared from Vault. Only people with this link can open it.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open folder Day 1' }))
    expect(screen.getByRole('button', { name: 'Open beach.txt' })).toBeTruthy()
    expect(within(screen.getByRole('navigation', { name: 'Where you are' })).getByText('Day 1')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Back to Trip' }))
    expect(screen.getByRole('button', { name: 'Open plan.txt' })).toBeTruthy()
    // The link's secret: still in the address (it is meant to be kept), in no request, not in the title.
    expect(window.location.hash).toBe(`#${b.secret}`)
    expect(document.title).not.toContain(b.secret)
    for (const c of calls) {
      expect(JSON.stringify([c.url, c.init.body ?? '', c.init.headers ?? {}])).not.toContain(b.secret)
      expect(c.init.credentials).toBe('omit') // never a cookie, even when signed in to Vault in this browser
    }
    expect(calls.map((c) => `${c.init.method ?? 'GET'} ${c.url}`)).toEqual([`GET /api/s/${b.id}`, `POST /api/s/${b.id}/open`])
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ auth: b.auth })
  })

  it('with a password: a wrong one says so and how many tries are left; the right one opens', async () => {
    const user = userEvent.setup()
    const b = await build({ password: 'second lock' })
    serve(b)
    at(`/s/${b.id}#${b.secret}`)
    renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { name: 'This link has a password' })).toBeTruthy()
    await user.type(screen.getByLabelText('Password'), 'not it at all')
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('That password does not open this link. 4 tries left before a pause.')).toBeTruthy()
    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'second lock')
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip' })).toBeTruthy()
    for (const c of calls) expect(JSON.stringify([c.url, c.init.body ?? ''])).not.toContain('second lock')
  })

  it('"This link no longer works": stopped, run out or unknown (404), a damaged link, or rows that do not open', async () => {
    const b = await build()
    // the server says no
    serve(b)
    at(`/s/${'A'.repeat(22)}#${b.secret}`)
    const one = renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy()
    expect(screen.getByText('Ask the person who sent it for a new one.')).toBeTruthy()
    one.unmount()
    // the link was cut short: nothing is even asked
    calls = []
    useVisit.setState({ phase: { s: 'opening' } })
    at(`/s/${b.id}#${b.secret.slice(0, 30)}`)
    const two = renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy()
    expect(calls).toHaveLength(0)
    two.unmount()
    // the right link, but the title was not sealed with it (changed on the server)
    const other = await build()
    useVisit.setState({ phase: { s: 'opening' } })
    serve(b, () => json({ ...b.opened, title: other.opened.title }))
    at(`/s/${b.id}#${b.secret}`)
    renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy()
  })

  it('a row that does not open with this link, or whose sizes do not match its details, is left out', async () => {
    const b = await build()
    const other = await build()
    const bad = { ...other.opened.items[0]!, file: b.opened.items[1]!.file } // sealed for another share
    const wrongSize = { ...b.opened.items[0]!, size: 99 }
    serve(b, () => json({ ...b.opened, items: [wrongSize, bad, b.opened.items[1]!] }))
    at(`/s/${b.id}#${b.secret}`)
    renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open plan.txt' })).toBeNull()
    expect(screen.getByText(/^1 file · /)).toBeTruthy()
  })

  it('too many tries: says when to try again', async () => {
    const b = await build({ password: 'second lock' })
    serve(b, () => json({ error: 'slow_down', retry_after: 120 }, 429, { 'Retry-After': '120' }))
    at(`/s/${b.id}#${b.secret}`)
    const user = userEvent.setup()
    renderApp(<ShareVisitApp />)
    await user.type(await screen.findByLabelText('Password'), 'second lock')
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByRole('heading', { name: 'Too many tries' })).toBeTruthy()
    expect(screen.getByText(/^Opening is paused\. Try again at .+\.$/)).toBeTruthy()
  })

  it('no connection: says so, and Try again opens it once the network is back', async () => {
    const user = userEvent.setup()
    const b = await build()
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline')
    })
    at(`/s/${b.id}#${b.secret}`)
    renderApp(<ShareVisitApp />)
    expect(await screen.findByRole('heading', { name: 'No connection' })).toBeTruthy()
    serve(b)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Trip' })).toBeTruthy())
  })
})

describe('the shared rows as a library', () => {
  it('the shared folder is the top level; each path becomes folders, made once', () => {
    const it = (file: string, path?: string[]) => ({
      item: { file, size: 33, chunks: 1, ext: 'txt', kind: 'text' as const, thumb: false, key_wrap: '', meta: '' },
      meta: { name: `${file}.txt`, type: 'text/plain', size: 5, path },
    })
    const lib = buildLibrary('folder', [it('a', []), it('b', ['X']), it('c', ['X', 'Y']), it('d', ['X'])])
    expect([...lib.folders.values()].map((f) => f.name).sort()).toEqual(['X', 'Y'])
    const x = [...lib.folders.values()].find((f) => f.name === 'X')!
    const y = [...lib.folders.values()].find((f) => f.name === 'Y')!
    expect(y.parent).toBe(x.id)
    expect(lib.files.get('a')!.folder).toBe('')
    expect(lib.files.get('b')!.folder).toBe(x.id)
    expect(lib.files.get('d')!.folder).toBe(x.id)
    expect(lib.files.get('c')!.folder).toBe(y.id)
    // a file share: one file, at the top, whatever its details say
    expect(buildLibrary('file', [it('z', ['Q'])]).files.get('z')!.folder).toBe('')
  })

  it('reads the share id only from a canonical /s/<22 characters> address', () => {
    const id = newId()
    expect(shareIdFromPath(`/s/${id}`)).toBe(id)
    expect(shareIdFromPath(`/s/${id}/`)).toBe(id)
    for (const p of ['/s/', '/s/short', `/s/${id}x`, `/x/${id}`, `/s/${id.slice(0, 21)}B`]) expect(shareIdFromPath(p), p).toBeNull()
  })
})
