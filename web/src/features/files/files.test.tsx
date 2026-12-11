import { screen, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { mockFetch, meFixture, renderApp } from '@/app/test-utils'
import { setFetch } from '@/lib/api'
import { useUi } from '@/lib/state'
import { BinPage, goneIn } from '@/features/bin/BinPage'
import { __resetLibraryForTests, useLibraryStore } from '@/features/library/store'
import type { LibFile, LibFolder } from '@/features/library/types'
import { FilesDialogs } from './FilesDialogs'
import { FilesPage } from './FilesPage'
import { useDialogs } from './dialogs-store'

vi.mock('@/components/ui/feedback', async (orig) => {
  const actual = await orig<typeof import('@/components/ui/feedback')>()
  return { ...actual, toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }
})

vi.mock('@/features/library/access', async (orig) => {
  const actual = await orig<typeof import('@/features/library/access')>()
  return { ...actual, loadThumbUrl: vi.fn(() => Promise.resolve('blob:thumb')) }
})

const folder = (id: string, name: string, parent = '', over: Partial<LibFolder> = {}): LibFolder => ({ id, name, parent, rev: 1, ...over })
const file = (id: string, name: string, folderId = '', over: Partial<LibFile> = {}): LibFile => {
  const ext = name.includes('.') ? name.split('.').pop()! : ''
  return {
    id,
    folder: folderId,
    name,
    ext,
    kind: ext === 'jpg' ? 'photo' : ext === 'mp4' ? 'video' : ext === 'pdf' ? 'pdf' : 'other',
    type: 'application/octet-stream',
    size: 2048,
    sizeCt: 2076,
    chunks: 1,
    created: Date.UTC(2026, 6, 14),
    thumb: false,
    keyWrap: 'k',
    ...over,
  }
}

function seed(folders: LibFolder[], files: LibFile[]) {
  useLibraryStore.setState({
    status: 'ready',
    folders: new Map(folders.map((f) => [f.id, f])),
    files: new Map(files.map((f) => [f.id, f])),
    rev: 1,
    userId: 'u1',
  })
}

function renderPage(path = '/', ui?: React.ReactNode) {
  mockFetch((c) => (c.url === '/api/me' ? { body: meFixture() } : undefined))
  const root = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <FilesDialogs />
      </>
    ),
  })
  const index = createRoute({ getParentRoute: () => root, path: '/', component: () => <FilesPage folderId="" /> })
  const sub = createRoute({
    getParentRoute: () => root,
    path: '/f/$folderId',
    component: function Sub() {
      const { folderId } = sub.useParams()
      return <FilesPage folderId={folderId} />
    },
  })
  const bin = createRoute({ getParentRoute: () => root, path: '/bin', component: () => ui ?? <BinPage /> })
  const router = createRouter({ routeTree: root.addChildren([index, sub, bin]), history: createMemoryHistory({ initialEntries: [path] }) })
  renderApp(<RouterProvider router={router} />)
  return router
}

beforeEach(() => {
  window.scrollTo = () => {}
  queryClient.clear()
  localStorage.clear()
  useUi.setState({ selected: new Set() })
  useDialogs.setState({ main: null, clash: null })
})
afterEach(() => {
  setFetch(null)
  __resetLibraryForTests()
})

describe('a folder', () => {
  it('shows its folders and files with the counts and the path', async () => {
    seed(
      [folder('fam', 'Family'), folder('sum', 'Summer 2026', 'fam'), folder('beach', 'Beach day', 'sum')],
      [file('a', 'IMG_4821.jpg', 'sum'), file('b', 'Itinerary.pdf', 'sum', { size: 310 * 1000 })],
    )
    renderPage('/f/sum')
    expect((await screen.findByRole('link', { name: 'Open folder Beach day' })).isConnected).toBe(true)
    expect(screen.getByRole('button', { name: 'Open IMG_4821.jpg' }).isConnected).toBe(true)
    expect(screen.getByTestId('counts').textContent).toBe('1 folder · 2 files · 312 KB')
    expect(screen.getByRole('heading', { level: 1, name: 'Summer 2026' }).isConnected).toBe(true)
    expect(screen.getByRole('link', { name: 'Back to Family' }).getAttribute('href')).toBe('/f/fam')
  })

  it('a folder tile carries its name and count and its tick; a picture tile carries no name on screen', async () => {
    seed([folder('sum', 'Summer 2026'), folder('beach', 'Beach day', 'sum')], [file('a', 'IMG_4821.jpg', 'sum', { thumb: true }), file('b', 'Itinerary.pdf', 'sum'), file('c', 'Budget.csv', 'sum')])
    renderPage('/f/sum')
    const tileOf = async (name: string) => (await screen.findByRole('button', { name })).closest('[data-item]') as HTMLElement
    const pic = await tileOf('Open IMG_4821.jpg')
    expect(pic.textContent).toBe('')
    expect(pic.querySelector('img')?.getAttribute('src')).toBe('blob:thumb')
    const doc = await tileOf('Open Itinerary.pdf')
    expect(within(doc).getByText('Itinerary').isConnected).toBe(true) // the ending is not drawn
    const dir = screen.getByRole('link', { name: 'Open folder Beach day' }).closest('[data-item]') as HTMLElement
    expect(dir.textContent).toContain('Beach day')
    expect(dir.textContent).toContain('0')
    expect(within(doc).getByRole('checkbox', { name: 'Select Itinerary.pdf' }).isConnected).toBe(true)
  })

  it('a document with a preview is still its icon and its name; only pictures and videos are drawn as pictures', async () => {
    seed([], [file('p', 'Itinerary.pdf', '', { thumb: true }), file('v', 'clip.mp4', '', { thumb: true, dur: 252 })])
    renderPage('/')
    const doc = (await screen.findByRole('button', { name: 'Open Itinerary.pdf' })).closest('[data-item]') as HTMLElement
    expect(doc.querySelector('img')).toBeNull()
    expect(within(doc).getByText('Itinerary').isConnected).toBe(true)
    const video = screen.getByRole('button', { name: 'Open clip.mp4' }).closest('[data-item]') as HTMLElement
    expect(video.textContent).toBe('4:12') // a picture carries no name, only the length
  })

  it('list mode shows the size and the date, and every row keeps its menu', async () => {
    const user = userEvent.setup()
    seed([], [file('a', 'one.pdf'), file('b', 'two.pdf', '', { size: 310 * 1000 })])
    renderPage('/')
    await user.click(await screen.findByRole('radio', { name: 'List' }))
    const list = await screen.findByRole('list', { name: 'Folders and files' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(list.textContent).toContain('310 KB')
    expect(list.textContent).toContain('14 Jul')
    await user.click(within(list).getByRole('button', { name: 'More for one.pdf' }))
    for (const name of ['Details', 'Download', 'Move to…', 'Rename', 'Delete']) expect((await screen.findByRole('menuitem', { name })).isConnected).toBe(true)
  })

  it('has the right words when there is nothing yet', async () => {
    seed([], [])
    const r = renderPage('/')
    expect((await screen.findByText('Add your first files')).isConnected).toBe(true)
    expect(screen.getByRole('button', { name: 'About adding files' }).isConnected).toBe(true)
    expect(screen.getAllByRole('button', { name: 'Add files' }).length).toBeGreaterThan(0)
    seed([folder('w', 'Work')], [])
    await act(async () => {
      await r.navigate({ to: '/f/$folderId', params: { folderId: 'w' } })
    })
    expect((await screen.findByText('Nothing here yet')).isConnected).toBe(true)
  })

  it('says so when the folder is gone', async () => {
    seed([], [])
    renderPage('/f/nope')
    expect((await screen.findByText("This folder isn't here any more")).isConnected).toBe(true)
  })

  it('does not offer Add files to a paused account but still allows a new folder', async () => {
    seed([], [file('a', 'x.pdf')])
    mockFetch((c) => (c.url === '/api/me' ? { body: meFixture({ disabled: true }) } : undefined))
    const root = createRootRoute({ component: () => <FilesPage folderId="" /> })
    renderApp(<RouterProvider router={createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ['/'] }) })} />)
    await screen.findByRole('textbox', { name: 'Search your files' })
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Add files' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true))
    expect((screen.getByRole('button', { name: 'New folder' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('selecting, deleting, moving', () => {
  beforeEach(() => {
    seed(
      [folder('a', 'A'), folder('b', 'B', 'a'), folder('c', 'C')],
      [file('f1', 'one.pdf'), file('f2', 'two.pdf'), file('f3', 'three.pdf')],
    )
  })

  it('a checkbox selects, the bar offers Move, Download and Delete, and Escape clears', async () => {
    const user = userEvent.setup()
    renderPage('/')
    await user.click(await screen.findByRole('checkbox', { name: 'Select one.pdf' }))
    const bar = screen.getByRole('toolbar', { name: 'Selected items' })
    expect(bar.textContent).toContain('1 selected')
    for (const name of ['Move to…', 'Download', 'Delete', 'Select all', 'Clear selection']) expect(within(bar).getByRole('button', { name }).isConnected).toBe(true)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('toolbar', { name: 'Selected items' })).toBeNull()
  })

  it('shift extends the selection over a range', async () => {
    const user = userEvent.setup()
    renderPage('/')
    await user.click(await screen.findByRole('checkbox', { name: 'Select one.pdf' }))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('checkbox', { name: 'Select two.pdf' })) // the list is by name: one, three, two
    await user.keyboard('{/Shift}')
    expect(screen.getByRole('toolbar', { name: 'Selected items' }).textContent).toContain('3 selected')
  })

  it('delete asks first, with the 12 hour words', async () => {
    const user = userEvent.setup()
    renderPage('/')
    await user.click(await screen.findByRole('checkbox', { name: 'Select one.pdf' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select two.pdf' }))
    await user.click(within(screen.getByRole('toolbar', { name: 'Selected items' })).getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Delete 2 files?' }).isConnected).toBe(true)
    expect(dialog.textContent).toContain('They stay in Recently deleted for 12 hours, then they are gone for good.')
    expect(within(dialog).getByText('one.pdf').isConnected).toBe(true)
  })

  it('the move dialog refuses a folder inside itself and says so', async () => {
    const user = userEvent.setup()
    renderPage('/')
    await user.click(await screen.findByRole('checkbox', { name: 'Select folder A' }).catch(() => screen.findByRole('checkbox', { name: 'Select A' })))
    await user.click(within(screen.getByRole('toolbar', { name: 'Selected items' })).getByRole('button', { name: 'Move to…' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Choose a folder').isConnected).toBe(true)
    // open A and pick its child B: that is inside the folder being moved
    await user.click(within(dialog).getByRole('button', { name: 'Open A' }))
    await user.click(within(dialog).getByRole('button', { name: /^B/ }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain("A folder can't go inside itself.")
    expect((within(dialog).getByRole('button', { name: 'Move here' }) as HTMLButtonElement).disabled).toBe(true)
    // a folder outside it is fine
    await user.click(within(dialog).getByRole('button', { name: 'C' }))
    await waitFor(() => expect((within(dialog).getByRole('button', { name: 'Move here' }) as HTMLButtonElement).disabled).toBe(false))
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })
})

describe('searching', () => {
  beforeEach(() => {
    seed(
      [folder('fam', 'Family'), folder('sum', 'Summer 2026', 'fam'), folder('bd', 'Beach day', 'sum')],
      [
        file('p1', 'beach-sunset.jpg', 'bd'),
        file('p2', 'Beach party.mp4', 'sum'),
        file('d1', 'beach list.pdf', 'fam'),
        file('x1', 'unrelated.jpg', 'fam'),
      ],
    )
  })

  it('finds names on this device, shows where they are, and can narrow by kind', async () => {
    const user = userEvent.setup()
    renderPage('/')
    await user.type(await screen.findByRole('textbox', { name: 'Search your files' }), 'beach')
    const results = await screen.findByRole('region', { name: 'Search results' })
    const rows = within(results).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Family › Summer 2026'), expect.stringContaining('Beach day')]),
    )
    expect(within(results).queryByText(/unrelated/)).toBeNull()
    expect(within(results).getByRole('radio', { name: 'All 4' }).isConnected).toBe(true) // 3 files + the folder
    expect(results.textContent).toContain('1 folder, 3 files')
    await user.click(within(results).getByRole('radio', { name: 'Photos 1' }))
    expect(within(results).getAllByRole('listitem')).toHaveLength(1)
    expect(within(results).getByRole('button', { name: 'Open beach-sunset.jpg' }).isConnected).toBe(true)
    await user.click(within(results).getByRole('button', { name: 'About searching' }))
    expect(document.body.textContent).toContain("Vault's server can't read your file names")
  })

  it('says nothing was found, in plain words', async () => {
    const user = userEvent.setup()
    renderPage('/')
    await user.type(await screen.findByRole('textbox', { name: 'Search your files' }), 'beahc')
    expect((await screen.findByText('Nothing found')).isConnected).toBe(true)
    expect(screen.getByText(/Nothing called “beahc”/).isConnected).toBe(true)
  })
})

describe('Recently deleted', () => {
  const now = Date.now()
  beforeEach(() => {
    seed(
      [folder('old', 'Old scans', '', { deletedAt: now - 8 * 3600_000 }), folder('fam', 'Family')],
      [file('s1', 'scan1.pdf', 'old', { deletedAt: now - 8 * 3600_000 }), file('n', 'Draft notes.md', 'fam', { deletedAt: now - (12 * 3600_000 - 18 * 60_000), ext: 'md' })],
    )
  })

  it('counts down, turns amber in the last hour, and asks before deleting for good', async () => {
    const user = userEvent.setup()
    renderPage('/bin')
    expect((await screen.findByText(/Old scans/)).isConnected).toBe(true)
    expect(screen.getByText(/1 file · My files · /).isConnected).toBe(true)
    expect(screen.getByText(/Gone in 4 h/).className).not.toContain('text-warn')
    expect(screen.getByText(/Gone in 18 min/).className).toContain('text-warn')
    await user.click(screen.getByRole('button', { name: 'Delete Draft notes.md now' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Delete for good?')
    expect(dialog.textContent).toContain("This can't be undone.")
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is plain when nothing is there', async () => {
    seed([], [])
    renderPage('/bin')
    expect((await screen.findByText('Nothing here')).isConnected).toBe(true)
    expect(screen.queryByRole('button', { name: 'Empty now' })).toBeNull()
  })

  it('goneIn rounds like the mockup', () => {
    expect(goneIn(0, 3 * 3600_000).text).toBe('Gone in 9 h')
    expect(goneIn(0, 11 * 3600_000 + 41 * 60_000)).toEqual({ text: 'Gone in 19 min', soon: true })
    expect(goneIn(0, 13 * 3600_000).text).toBe('Going now')
  })
})
