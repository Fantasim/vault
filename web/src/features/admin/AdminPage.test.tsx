import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { meFixture, mockFetch, renderApp, type Call } from '@/app/test-utils'
import type { AdminCache, AdminInvite, AdminOverview, AdminUser } from '@/lib/api'
import AdminPage from './AdminPage'

const GB = 1e9
const TB = 1000 * GB
const DAY = 86_400_000
const now = Date.now()

const overview = (over: Partial<AdminOverview> = {}): AdminOverview => ({
  members: 5,
  paused: 1,
  stored: 2.83 * TB,
  service_cap: 4.5 * TB,
  box: { kind: 'BX21', total: 5 * TB, used: 2.92 * TB, price_month: 10.9, currency: 'EUR' },
  files: 91_626,
  snapshots_note: 'Snapshots: every day, kept 7 days (free, use box space)',
  vps: { thumbs: 1.1 * GB, db: 180 * 1e6, free_disk: 268 * GB },
  last_backup: new Date(2026, 11, 9, 3, 0).getTime(),
  ...over,
})
const member = (over: Partial<AdminUser>): AdminUser => ({
  id: 0,
  username: 'x',
  admin: false,
  created_at: now - 100 * DAY,
  last_seen: now - 1000,
  quota: 100 * GB,
  used: 0,
  bin: 0,
  files: 0,
  disabled: false,
  cost_month: 0,
  kinds: [],
  exts: [],
  ...over,
})
const users = (): AdminUser[] => [
  member({
    id: 1, username: 'louis', admin: true, quota: null, used: 2.31 * TB, files: 61_204, cost_month: 8.9,
    kinds: [{ kind: 'video', files: 3410, bytes: 1.62 * TB }, { kind: 'photo', files: 31900, bytes: 0.69 * TB }],
    exts: [{ ext: 'mov', files: 3410, bytes: 1.12 * TB }, { ext: 'heic', files: 42300, bytes: 0.61 * TB }],
  }),
  member({ id: 2, username: 'marie', quota: 500 * GB, used: 312 * GB, files: 18_950, cost_month: 1.2, kinds: [{ kind: 'photo', files: 18000, bytes: 0.29 * TB }] }),
  member({ id: 3, username: 'paul', quota: 200 * GB, used: 188 * GB, files: 9812, cost_month: 0.72, last_seen: now - DAY }),
  member({ id: 4, username: 'jo', quota: 100 * GB, used: 12 * GB, files: 1020, cost_month: 0.05, disabled: true, last_seen: now - 14 * DAY }),
]
const invites = (): AdminInvite[] => [
  { code: 'k3P9-wQ7d-Lm2x-8hTe', quota: 100 * GB, note: 'For Hugo', created_at: now - DAY, expires_at: now + 6 * DAY, used_by: null, used_at: null },
  { code: 'USED', quota: 100 * GB, note: 'Léa', created_at: now - 10 * DAY, expires_at: now - 3 * DAY, used_by: 'u9', used_at: now - 9 * DAY },
  { code: 'OLD', quota: 50 * GB, note: 'For Anne', created_at: now - 20 * DAY, expires_at: now - 13 * DAY, used_by: null, used_at: null },
]
const cache = (): AdminCache => ({
  limit: 100 * GB, used: 64.2 * GB, pieces: 16_050, hits: 87, misses: 13, max_file: GB, free_disk: 268 * GB, max_limit: 214 * GB,
})

let calls: Call[]
let data: { overview: AdminOverview | 'fail'; users: AdminUser[]; invites: AdminInvite[]; cache: AdminCache }

function serve() {
  calls = mockFetch((c) => {
    const path = new URL(c.url, 'http://x').pathname
    if (c.method === 'GET') {
      if (path === '/api/me') return { body: meFixture({ admin: true, username: 'louis', quota: null, used: 2.31 * TB }) }
      if (path === '/api/admin/overview') return data.overview === 'fail' ? { status: 500, body: { error: 'server' } } : { body: data.overview }
      if (path === '/api/admin/users') return { body: data.users }
      if (path === '/api/admin/invites') return { body: data.invites }
      if (path === '/api/admin/cache') return { body: data.cache }
    }
    if (c.method === 'POST' && path === '/api/admin/invites') return { status: 201, body: { code: 'NEWCODE-1234', expires_at: now + 7 * DAY } }
    if (c.method !== 'GET') return { status: 204 }
    return undefined
  })
}

beforeEach(() => {
  queryClient.clear()
  data = { overview: overview(), users: users(), invites: invites(), cache: cache() }
  serve()
})
afterEach(cleanup)

const posts = (path: string) => calls.filter((c) => c.method !== 'GET' && c.url.endsWith(path))
const open = async () => {
  renderApp(<AdminPage />)
  await screen.findByRole('heading', { name: 'Members' })
}
const dialog = () => screen.findByRole('dialog')
/** userEvent installs its own clipboard, so spy on it after setup. */
function setup() {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText')
  return { user, copy }
}

describe('Admin page: the overview', () => {
  it('shows the tiles and the storage gauge; the long explanations sit behind (i) buttons', async () => {
    const user = userEvent.setup()
    await open()
    expect(screen.getByRole('heading', { name: 'Admin', level: 1 })).toBeTruthy()
    expect(screen.getByText(/Sizes, counts and file types only/)).toBeTruthy()
    // the paragraph is not in the main view; it opens from the (i)
    expect(screen.queryByText(/Nobody, you included, can open members' files/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'What you can see here' }))
    expect(await screen.findByText(/Nobody, you included, can open members' files/)).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.getAllByText('2.83 TB').length).toBeGreaterThan(0)
    expect(screen.getByText(/of 4\.5 TB \(63 %\)/)).toBeTruthy()
    expect(screen.getByText('€10.90')).toBeTruthy()
    expect(screen.getByText(/Storage Box BX21, excl\. VAT/)).toBeTruthy()
    expect(screen.getByText('58 %')).toBeTruthy()
    expect(screen.getByText(/1 paused/)).toBeTruthy()
    expect(screen.queryByText(/Snapshots: every day, kept 7 days/)).toBeNull()
    expect(screen.getByRole('img', { name: /Storage Box BX21 of 5 TB: files 2\.83 TB, snapshots 90 GB, free 2\.08 TB\. Vault limit 4\.5 TB\./ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'About storage' }))
    expect(await screen.findByText(/Snapshots: every day, kept 7 days/)).toBeTruthy()
    expect(screen.getByText(/thumbnails 1\.1 GB · database 180 MB/)).toBeTruthy()
  })

  it('charts storage by member with each member\'s own space', async () => {
    await open()
    const section = screen.getByRole('heading', { name: 'Storage by member' }).closest('section')!
    expect(within(section).getByText('marie')).toBeTruthy()
    expect(within(section).getByRole('img', { name: /marie: 312 GB of 500 GB \(62 %\)/ })).toBeTruthy()
    expect(within(section).getByRole('img', { name: /paul: 188 GB of 200 GB \(94 %\)/ })).toBeTruthy()
    expect(within(section).getByText(/No limit · \d+ % of all files/)).toBeTruthy()
    expect(within(section).getByText('62 % of 500 GB')).toBeTruthy()
  })

  it('charts the cost per member', async () => {
    await open()
    const section = screen.getByRole('heading', { name: 'Cost per member' }).closest('section')!
    expect(within(section).getByText('€8.90')).toBeTruthy()
    expect(within(section).getByRole('img', { name: /marie: €1\.20 a month/ })).toBeTruthy()
  })

  it('draws the members: space, status chips, cost, and no buttons on the admin row', async () => {
    await open()
    expect(screen.getAllByText('louis (you)').length).toBeGreaterThan(0)
    expect(screen.getAllByText('No limit').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/312 GB of 500 GB/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/188 GB of 200 GB/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Almost full').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Paused').length).toBeGreaterThan(0)
    expect(screen.getAllByText('€1.20').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Raise space for louis/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Pause louis/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: "Resume jo's account" }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: "Pause marie's account" }).length).toBeGreaterThan(0)
  })

  it('lists the invites with their state', async () => {
    await open()
    const section = screen.getByRole('heading', { name: 'Invites' }).closest('section')!
    expect(within(section).getByText('For Hugo')).toBeTruthy()
    expect(within(section).getByText('Waiting')).toBeTruthy()
    expect(within(section).getByText('Used')).toBeTruthy()
    expect(within(section).getByText('Expired')).toBeTruthy()
    expect(within(section).getAllByRole('button', { name: /Copy link/ })).toHaveLength(1) // only the waiting one
  })

  it('shows what uses the space and the top extensions', async () => {
    await open()
    const section = screen.getByRole('heading', { name: 'By kind of file' }).closest('section')!
    expect(within(section).getByText('Videos')).toBeTruthy()
    expect(within(section).getByRole('img', { name: /Videos: 1\.62 TB, 62 % of 2\.6 TB/ })).toBeTruthy()
    const exts = screen.getByRole('heading', { name: 'Top file types' }).closest('section')!
    expect(within(exts).getByText('.mov')).toBeTruthy()
    expect(within(exts).getByRole('img', { name: /\.mov: 1\.12 TB in 3,410 files/ })).toBeTruthy()
  })

  it('says "Only you so far" when nobody else has joined', async () => {
    data.users = [users()[0]!]
    await open()
    expect(screen.getByText('Only you so far')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Invite someone' }).length).toBe(2)
  })

  it('warns in red when Vault is full', async () => {
    data.overview = overview({ stored: 4.5 * TB })
    await open()
    expect(screen.getByText(/Vault reached its 4\.5 TB limit\. Nobody can add files\./)).toBeTruthy()
    expect(screen.getByText(/Full: 100 % of 4\.5 TB/)).toBeTruthy()
  })

  it('offers a retry when the page cannot load', async () => {
    data.overview = 'fail'
    renderApp(<AdminPage />)
    expect(await screen.findByText(/Couldn't load the admin page/, undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('Admin page: inviting', () => {
  it('creates an invite and shows the whole link to copy', async () => {
    const { user, copy } = setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: 'Invite someone' })[0]!)
    const d = await dialog()
    await user.type(within(d).getByLabelText(/Who is it for/), 'For Hugo')
    expect(within(d).getByText(/At least 100 MB\. You can raise it later, never lower it\./)).toBeTruthy()
    expect(within(d).getByText('Valid for 7 days, works once')).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Create invite' }))
    await waitFor(() => expect(posts('/api/admin/invites')).toHaveLength(1))
    expect(posts('/api/admin/invites')[0]!.body).toEqual({ quota: 100 * GB, note: 'For Hugo' })
    const link = `${window.location.origin}/#join=NEWCODE-1234`
    const box = (await screen.findByLabelText('Invite link')) as HTMLTextAreaElement
    expect(box.value).toBe(link)
    expect(screen.getByText(/Send it privately: anyone with this link can join once/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Invite for For Hugo is ready' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(copy).toHaveBeenCalledWith(link)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('refuses less than 100 MB', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: 'Invite someone' })[0]!)
    const d = await dialog()
    await user.click(within(d).getByRole('radio', { name: 'MB' }))
    const amount = within(d).getByLabelText('Their space')
    await user.clear(amount)
    await user.type(amount, '50')
    await user.click(within(d).getByRole('button', { name: 'Create invite' }))
    expect(await within(d).findByText('At least 100 MB.')).toBeTruthy()
    expect(posts('/api/admin/invites')).toHaveLength(0)
  })

  it('copies a waiting invite\'s link from the list', async () => {
    const { user, copy } = setup()
    await open()
    await user.click(screen.getByRole('button', { name: /Copy link/ }))
    expect(copy).toHaveBeenCalledWith(`${window.location.origin}/#join=k3P9-wQ7d-Lm2x-8hTe`)
  })

  it('cancels a waiting invite', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: /Cancel invite/ }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api/admin/invites/k3P9-wQ7d-Lm2x-8hTe'))).toBe(true))
  })
})

describe('Admin page: raising space', () => {
  const openRaise = async (user: ReturnType<typeof userEvent.setup>, name = 'paul') => {
    await open()
    await user.click(screen.getAllByRole('button', { name: `Raise space for ${name}` })[0]!)
    return dialog()
  }

  it('raises Paul from 200 GB to 300 GB', async () => {
    const user = userEvent.setup()
    const d = await openRaise(user)
    expect(within(d).getByRole('heading', { name: "Raise paul's space" })).toBeTruthy()
    expect(within(d).getByText(/200 GB/)).toBeTruthy()
    expect(within(d).getByText(/188 GB used/)).toBeTruthy()
    const amount = within(d).getByLabelText('New space') as HTMLInputElement
    expect(amount.value).toBe('300') // a sensible start: 100 GB more
    await user.click(within(d).getByRole('button', { name: 'Raise to 300 GB' }))
    await waitFor(() => expect(posts('/api/admin/users/3/quota')).toHaveLength(1))
    expect(posts('/api/admin/users/3/quota')[0]!.body).toEqual({ quota: 300 * GB })
  })

  it('does not let the space go down or stay the same', async () => {
    const user = userEvent.setup()
    const d = await openRaise(user)
    const amount = within(d).getByLabelText('New space')
    await user.clear(amount)
    await user.type(amount, '150')
    expect(await within(d).findByText('paul already has 200 GB. Space can only go up.')).toBeTruthy()
    expect((within(d).getByRole('button', { name: 'Raise' }) as HTMLButtonElement).disabled).toBe(true)
    await user.clear(amount)
    await user.type(amount, '200')
    expect(await within(d).findByText(/Space can only go up/)).toBeTruthy()
    expect(posts('/api/admin/users/3/quota')).toHaveLength(0)
  })

  it('shows the server\'s answer when it refuses', async () => {
    const user = userEvent.setup()
    calls = mockFetch((c) => {
      const path = new URL(c.url, 'http://x').pathname
      if (c.method === 'POST' && path.endsWith('/quota')) return { status: 400, body: { error: 'quota_lower' } }
      if (path === '/api/me') return { body: meFixture({ admin: true, username: 'louis' }) }
      if (path === '/api/admin/overview') return { body: overview() }
      if (path === '/api/admin/users') return { body: users() }
      if (path === '/api/admin/invites') return { body: invites() }
      if (path === '/api/admin/cache') return { body: cache() }
      return undefined
    })
    const d = await openRaise(user)
    await user.click(within(d).getByRole('button', { name: 'Raise to 300 GB' }))
    expect(await within(d).findByText('Space can only go up.')).toBeTruthy()
  })
})

describe('Admin page: pausing and resuming', () => {
  it('pauses an account after saying what it means', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: "Pause marie's account" })[0]!)
    const d = await dialog()
    expect(within(d).getByRole('heading', { name: "Pause marie's account?" })).toBeTruthy()
    expect(within(d).getByText(/will still be able to open, download, rename, move and delete files, but not add new ones/)).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Pause account' }))
    await waitFor(() => expect(posts('/api/admin/users/2/disabled')).toHaveLength(1))
    expect(posts('/api/admin/users/2/disabled')[0]!.body).toEqual({ disabled: true })
  })

  it('resumes a paused account', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: "Resume jo's account" })[0]!)
    const d = await dialog()
    expect(within(d).getByRole('heading', { name: "Resume jo's account?" })).toBeTruthy()
    expect(within(d).getByText(/can add files again, up to 100 GB \(12 GB used\)/)).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Resume account' }))
    await waitFor(() => expect(posts('/api/admin/users/4/disabled')).toHaveLength(1))
    expect(posts('/api/admin/users/4/disabled')[0]!.body).toEqual({ disabled: false })
  })
})

describe('Admin page: the cache', () => {
  it('shows size, use, hit rate and the not-cached rule', async () => {
    const user = userEvent.setup()
    await open()
    const section = screen.getByRole('heading', { name: 'Cache' }).closest('section')!
    expect(within(section).getByText(/of 100 GB/)).toBeTruthy()
    expect(within(section).getByText('64.2 GB')).toBeTruthy()
    expect(within(section).getByText('87 %')).toBeTruthy()
    expect(within(section).getByText('16,050')).toBeTruthy()
    expect(within(section).getByText('268 GB')).toBeTruthy()
    // the long explanation is behind the (i), not in the card
    expect(within(section).queryByText(/Downloads are never kept/)).toBeNull()
    await user.click(within(section).getByRole('button', { name: 'About the cache' }))
    expect(await screen.findByText(/Downloads are never kept/)).toBeTruthy()
    expect(screen.getByText(/Files over 1 GB are streamed, not cached/)).toBeTruthy()
  })

  it('changes the size', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'Change size' }))
    const d = await dialog()
    expect(within(d).getByText(/At most 214 GB \(80 % of the free disk\)\. Going down removes the oldest pieces first\./)).toBeTruthy()
    const amount = within(d).getByLabelText('New size')
    await user.clear(amount)
    await user.type(amount, '150')
    await user.click(within(d).getByRole('button', { name: 'Set to 150 GB' }))
    await waitFor(() => expect(posts('/api/admin/cache')).toHaveLength(1))
    expect(posts('/api/admin/cache')[0]!.body).toEqual({ limit: 150 * GB })
  })

  it('refuses more than the free disk allows, and less than 1 GB', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'Change size' }))
    const d = await dialog()
    const amount = within(d).getByLabelText('New size')
    await user.clear(amount)
    await user.type(amount, '300')
    expect(await within(d).findByText(/At most 214 GB\. The cache must leave room on this server's disk \(268 GB free\)\./)).toBeTruthy()
    expect((within(d).getByRole('button', { name: 'Set size' }) as HTMLButtonElement).disabled).toBe(true)
    await user.clear(amount)
    await user.type(amount, '0.5')
    expect(await within(d).findByText('At least 1 GB.')).toBeTruthy()
    expect(posts('/api/admin/cache')).toHaveLength(0)
  })

  it('asks before clearing the cache', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'Clear cache' }))
    const d = await dialog()
    expect(within(d).getByText(/Nothing is lost\. Pieces are fetched from the Storage Box again when needed/)).toBeTruthy()
    expect(within(d).getByText(/64\.2 GB \(16,050 pieces\) will be removed/)).toBeTruthy()
    expect(posts('/api/admin/cache/clear')).toHaveLength(0)
    await user.click(within(d).getByRole('button', { name: 'Clear cache' }))
    await waitFor(() => expect(posts('/api/admin/cache/clear')).toHaveLength(1))
  })
})
