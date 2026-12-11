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
/** The Server page of the same route. */
const openServer = async (user: ReturnType<typeof userEvent.setup>) => {
  renderApp(<AdminPage />)
  await user.click(await screen.findByRole('radio', { name: 'Server' }))
  await screen.findByRole('heading', { name: 'Cache' })
}
/** Opens a member's "..." menu and picks an entry, as on a computer. */
const fromMenu = async (user: ReturnType<typeof userEvent.setup>, member: string, entry: string) => {
  await user.click(await screen.findByRole('button', { name: `More for ${member}` }))
  await user.click(await screen.findByRole('menuitem', { name: entry }))
}
const dialog = () => screen.findByRole('dialog')
/** userEvent installs its own clipboard, so spy on it after setup. */
function setup() {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText')
  return { user, copy }
}

describe('Admin page: the overview', () => {
  it('has the six cells, the switch and the privacy note behind an (i)', async () => {
    const user = userEvent.setup()
    await open()
    expect(screen.getByRole('heading', { name: 'Admin', level: 1 })).toBeTruthy()
    expect(within(screen.getByRole('radiogroup', { name: 'Admin pages' })).getByRole('radio', { name: 'Overview' }).getAttribute('aria-checked')).toBe('true')
    for (const name of ['Vault space', 'Members', 'What is stored', 'Cost', 'Invites']) expect(screen.getByRole('heading', { name })).toBeTruthy()
    expect(screen.queryByText(/Nobody, you included, can open members' files/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'What you can see here' }))
    expect(await screen.findByText(/Nobody, you included, can open members' files/)).toBeTruthy()
  })

  it('shows the Vault ring with one figure, the limit and the three amounts', async () => {
    await open()
    const ring = screen.getByRole('img', { name: 'Vault space: 2.92 TB of 5 TB. Vault limit 4.5 TB.' })
    expect(ring).toBeTruthy()
    expect(screen.getByText('58%')).toBeTruthy()
    expect(screen.getByText('Limit 4.5 TB')).toBeTruthy()
    const space = screen.getByRole('heading', { name: 'Vault space' }).closest('section')!
    for (const t of ['2.83 TB', 'Files', '90 GB', 'Snapshots', '2.08 TB', 'Free']) expect(within(space).getByText(t)).toBeTruthy()
    expect(screen.getByText('5 members · 1 paused')).toBeTruthy()
  })

  it('draws every member: name, own bar, amount, and a menu for everyone but the admin', async () => {
    await open()
    const list = screen.getByRole('list', { name: 'Members' })
    for (const name of ['louis', 'marie', 'paul', 'jo']) expect(within(list).getByText(name)).toBeTruthy()
    expect(within(list).getByRole('img', { name: 'No limit' })).toBeTruthy()
    expect(within(list).getByLabelText(/^marie: 312 GB of 500 GB, 18,950 files, last seen now, €1\.20 a month$/)).toBeTruthy()
    expect(within(list).getByLabelText(/^paul: 188 GB of 200 GB, 9,812 files, last seen yesterday/)).toBeTruthy()
    expect(within(list).getByLabelText(/^louis: 2\.31 TB, no limit, 61,204 files/)).toBeTruthy()
    expect(within(list).getAllByRole('img', { name: 'Almost full' })).toHaveLength(1)
    expect(within(list).getAllByRole('img', { name: 'Paused: can open, not add' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'More for louis' })).toBeNull()
    expect(screen.getByRole('button', { name: 'More for marie' })).toBeTruthy()
  })

  it('opens the member menu with Raise space and Pause (or Resume)', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'More for paul' }))
    expect(await screen.findByRole('menuitem', { name: 'Raise space' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Pause account' })).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'More for jo' }))
    expect(await screen.findByRole('menuitem', { name: 'Resume account' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Pause account' })).toBeNull()
  })

  it('draws what is stored as one bar with a row for each kind', async () => {
    await open()
    expect(screen.getByRole('img', { name: /^What is stored: Videos 62 %, Photos 38 %$/ })).toBeTruthy()
    const section = screen.getByRole('heading', { name: 'What is stored' }).closest('section')!
    expect(within(section).getByText('Videos')).toBeTruthy()
    expect(within(section).getByLabelText(/^Videos: 1\.62 TB, 62 % of 2\.6 TB, 3,410 files$/)).toBeTruthy()
    expect(within(section).getByText('62 %')).toBeTruthy()
  })

  it('shows the monthly cost and what each member makes of it', async () => {
    await open()
    const section = screen.getByRole('heading', { name: 'Cost' }).closest('section')!
    expect(within(section).getByText('€10.90')).toBeTruthy()
    expect(within(section).getByText('a month')).toBeTruthy()
    expect(within(section).getByText('€8.90')).toBeTruthy()
    expect(within(section).getByLabelText('marie: €1.20 a month, 312 GB stored')).toBeTruthy()
    const names = within(section).getAllByRole('group').map((g) => g.getAttribute('aria-label')!.split(':')[0])
    expect(names).toEqual(['louis', 'marie', 'paul', 'jo'])
  })

  it('says there is no extra cost when the files sit on the server disk', async () => {
    data.overview = overview({ box: { kind: 'Server disk', total: 100 * GB, used: 12 * GB, price_month: 0, currency: 'EUR' } })
    await open()
    const section = screen.getByRole('heading', { name: 'Cost' }).closest('section')!
    expect(within(section).getByText('no extra cost')).toBeTruthy()
    expect(within(section).queryByRole('list')).toBeNull()
  })

  it('lists the invites with their state; the first waiting one is selected', async () => {
    const user = userEvent.setup()
    await open()
    const section = screen.getByRole('heading', { name: 'Invites' }).closest('section')!
    const rows = within(section).getAllByRole('button', { pressed: undefined }).filter((b) => b.hasAttribute('aria-pressed'))
    expect(rows).toHaveLength(3)
    expect(rows[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(within(rows[0]!).getByText('For Hugo')).toBeTruthy()
    expect(within(rows[0]!).getByText(/^Waiting · expires /)).toBeTruthy()
    expect(within(rows[1]!).getByText(/^Used /)).toBeTruthy()
    expect(within(rows[2]!).getByText(/^Expired /)).toBeTruthy()
    expect((within(section).getByRole('button', { name: 'Copy link' }) as HTMLButtonElement).disabled).toBe(false)
    // a used invite has nothing to copy or cancel
    await user.click(rows[1]!)
    expect(rows[1]!.getAttribute('aria-pressed')).toBe('true')
    expect((within(section).getByRole('button', { name: 'Copy link' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(section).getByRole('button', { name: 'Cancel invite' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says "No invites waiting" when there are none', async () => {
    data.invites = []
    await open()
    expect(screen.getByText('No invites waiting')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull()
  })

  it('says "Only you so far" when nobody else has joined', async () => {
    data.users = [users()[0]!]
    data.overview = overview({ members: 1, paused: 0 })
    await open()
    expect(screen.getByText('Only you so far')).toBeTruthy()
    expect(screen.getByText('1 member')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Invite someone' }).length).toBe(2)
  })

  it('warns in red when Vault is full, and says what to do', async () => {
    const user = userEvent.setup()
    data.overview = overview({ stored: 4.5 * TB, box: { kind: 'BX21', total: 5 * TB, used: 4.62 * TB, price_month: 10.9, currency: 'EUR' } })
    await open()
    expect(screen.getByText(/Vault reached its 4\.5 TB limit\. Nobody can add files\./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'What to do' }))
    const d = await dialog()
    expect(within(d).getByRole('heading', { name: 'Vault is full' })).toBeTruthy()
    expect(within(d).getByText(/Free space, or move to a bigger box, then raise the Vault limit in the server's settings file/)).toBeTruthy()
    expect(within(d).getByText('4.5 of 4.5 TB')).toBeTruthy()
    expect(within(d).getByText('4.62 of 5 TB')).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('offers a retry when the page cannot load', async () => {
    data.overview = 'fail'
    renderApp(<AdminPage />)
    expect(await screen.findByText(/Couldn't load the admin page/, undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('Admin page: the Server switch', () => {
  it('shows the storage box, the cache, this server and the top file types', async () => {
    const user = userEvent.setup()
    await openServer(user)
    expect(screen.getByRole('heading', { name: 'Storage Box' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'This server' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Top file types' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Members' })).toBeNull()
    const box = screen.getByRole('heading', { name: 'Storage Box' }).closest('section')!
    expect(within(box).getByText('BX21')).toBeTruthy()
    expect(within(box).getByText('5 TB')).toBeTruthy()
    expect(within(box).getByText('2.92 TB')).toBeTruthy()
    expect(within(box).getByRole('img', { name: 'Box used: 2.92 TB, 58 % of 5 TB' })).toBeTruthy()
    expect(within(box).getByText('Daily snapshots, kept 7 days')).toBeTruthy()
    const server = screen.getByRole('heading', { name: 'This server' }).closest('section')!
    for (const t of ['Thumbnails', '1.1 GB', 'Database', '180 MB', 'Last database copy', 'Free space', '268 GB']) expect(within(server).getByText(t)).toBeTruthy()
    expect(within(server).getByText(/^03:00, 9 Dec$/)).toBeTruthy()
  })

  it('shows the cache as one percentage with the amount in a tooltip', async () => {
    const user = userEvent.setup()
    await openServer(user)
    const section = screen.getByRole('heading', { name: 'Cache' }).closest('section')!
    expect(within(section).getByRole('img', { name: 'Cache: 64.2 GB used of 100 GB' })).toBeTruthy()
    expect(within(section).getByText('64%')).toBeTruthy()
    expect(within(section).queryByText(/64\.2 GB of 100 GB/)).toBeNull()
    await user.hover(within(section).getByRole('img', { name: 'Cache: 64.2 GB used of 100 GB' }))
    expect(await screen.findByText('64.2 GB of 100 GB')).toBeTruthy()
    expect(within(section).getByText('87 %')).toBeTruthy()
    expect(within(section).getByText('found in the cache')).toBeTruthy()
    expect(within(section).getByText('16,050 pieces held')).toBeTruthy()
    expect(within(section).getByText('Files over 1 GB are not cached')).toBeTruthy()
  })

  it('ranks the top file types, the biggest in the warm gold', async () => {
    const user = userEvent.setup()
    await openServer(user)
    const section = screen.getByRole('heading', { name: 'Top file types' }).closest('section')!
    expect(within(section).getByText('.mov')).toBeTruthy()
    expect(within(section).getByLabelText('.mov: 1.12 TB in 3,410 files')).toBeTruthy()
    expect(within(section).getByText('.heic')).toBeTruthy()
  })

  it('calls a server disk "Storage" with no snapshots', async () => {
    const user = userEvent.setup()
    data.overview = overview({ box: { kind: 'Server disk', total: 100 * GB, used: 12 * GB, price_month: 0, currency: 'EUR' } })
    await openServer(user)
    const box = screen.getByRole('heading', { name: 'Storage' }).closest('section')!
    expect(within(box).getByText('Server disk')).toBeTruthy()
    expect(within(box).queryByText(/Daily snapshots/)).toBeNull()
  })
})

describe('Admin page: inviting', () => {
  it('creates an invite and shows the whole link to copy', async () => {
    const { user, copy } = setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: 'Invite someone' })[0]!)
    const d = await dialog()
    await user.type(within(d).getByLabelText(/Who is it for/), 'For Hugo')
    expect(within(d).getByText('At least 100 MB. Space only goes up.')).toBeTruthy()
    expect(within(d).getByText('Valid for 7 days, works once')).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Create invite' }))
    await waitFor(() => expect(posts('/api/admin/invites')).toHaveLength(1))
    expect(posts('/api/admin/invites')[0]!.body).toEqual({ quota: 100 * GB, note: 'For Hugo' })
    const link = `${window.location.origin}/#join=NEWCODE-1234`
    const box = (await screen.findByLabelText('Invite link')) as HTMLTextAreaElement
    expect(box.value).toBe(link)
    expect(screen.getByRole('heading', { name: 'Invite for Hugo is ready' })).toBeTruthy()
    expect(within(screen.getByRole('dialog')).getByText(/^Waiting · expires /)).toBeTruthy()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Copy link' }))
    expect(copy).toHaveBeenCalledWith(link)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('refuses less than 100 MB: the error shows at once and the button waits', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: 'Invite someone' })[0]!)
    const d = await dialog()
    await user.click(within(d).getByRole('radio', { name: 'MB' }))
    const amount = within(d).getByLabelText('Their space')
    await user.clear(amount)
    await user.type(amount, '20')
    expect(await within(d).findByText('At least 100 MB.')).toBeTruthy()
    expect((within(d).getByRole('button', { name: 'Create invite' }) as HTMLButtonElement).disabled).toBe(true)
    expect(posts('/api/admin/invites')).toHaveLength(0)
  })

  it('refuses more space than the Vault has left', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getAllByRole('button', { name: 'Invite someone' })[0]!)
    const d = await dialog()
    await user.click(within(d).getByRole('radio', { name: 'TB' }))
    const amount = within(d).getByLabelText('Their space')
    await user.clear(amount)
    await user.type(amount, '2')
    expect(await within(d).findByText(/Only 1\.67 TB is left in the Vault\. Choose less, or raise the Vault limit in the server's settings file\./)).toBeTruthy()
    expect((within(d).getByRole('button', { name: 'Create invite' }) as HTMLButtonElement).disabled).toBe(true)
    await user.clear(amount)
    await user.type(amount, '1.5')
    expect((within(d).getByRole('button', { name: 'Create invite' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('copies the selected invite\'s link from the card', async () => {
    const { user, copy } = setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(copy).toHaveBeenCalledWith(`${window.location.origin}/#join=k3P9-wQ7d-Lm2x-8hTe`)
  })

  it('asks before cancelling an invite, then cancels it', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'Cancel invite' }))
    const d = await dialog()
    expect(within(d).getByRole('heading', { name: "Cancel Hugo's invite?" })).toBeTruthy()
    expect(within(d).getByText('The link stops working. Nobody can join with it.')).toBeTruthy()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await user.click(within(d).getByRole('button', { name: 'Cancel invite' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/api/admin/invites/k3P9-wQ7d-Lm2x-8hTe'))).toBe(true))
  })

  it('keeps the invite when told to', async () => {
    const user = userEvent.setup()
    await open()
    await user.click(screen.getByRole('button', { name: 'Cancel invite' }))
    await user.click(within(await dialog()).getByRole('button', { name: 'Keep invite' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })
})

describe('Admin page: raising space', () => {
  const openRaise = async (user: ReturnType<typeof userEvent.setup>, name = 'paul') => {
    await open()
    await fromMenu(user, name, 'Raise space')
    return dialog()
  }

  it('raises Paul from 200 GB to 300 GB, showing now and after', async () => {
    const user = userEvent.setup()
    const d = await openRaise(user)
    expect(within(d).getByRole('heading', { name: "Raise paul's space" })).toBeTruthy()
    expect(within(d).getByText('188 of 200 GB')).toBeTruthy()
    expect(within(d).getByText('188 of 300 GB')).toBeTruthy()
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
    await fromMenu(user, 'marie', 'Pause account')
    const d = await dialog()
    expect(within(d).getByRole('heading', { name: "Pause marie's account?" })).toBeTruthy()
    expect(within(d).getByText(/can still open, download, rename, move and delete files, but cannot add new ones/)).toBeTruthy()
    expect(within(d).getByText('You can resume any time.')).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Pause account' }))
    await waitFor(() => expect(posts('/api/admin/users/2/disabled')).toHaveLength(1))
    expect(posts('/api/admin/users/2/disabled')[0]!.body).toEqual({ disabled: true })
  })

  it('resumes a paused account', async () => {
    const user = userEvent.setup()
    await open()
    await fromMenu(user, 'jo', 'Resume account')
    const d = await dialog()
    expect(within(d).getByRole('heading', { name: "Resume jo's account?" })).toBeTruthy()
    expect(within(d).getByText('jo can add files again.')).toBeTruthy()
    expect(within(d).getByText("jo's space")).toBeTruthy()
    expect(within(d).getByText('12 of 100 GB')).toBeTruthy()
    await user.click(within(d).getByRole('button', { name: 'Resume account' }))
    await waitFor(() => expect(posts('/api/admin/users/4/disabled')).toHaveLength(1))
    expect(posts('/api/admin/users/4/disabled')[0]!.body).toEqual({ disabled: false })
  })
})

describe('Admin page: the cache', () => {
  it('changes the size with the slider', async () => {
    const user = userEvent.setup()
    await openServer(user)
    await user.click(screen.getByRole('button', { name: 'Change size' }))
    const d = await dialog()
    expect(within(d).getByText('Now 100 GB')).toBeTruthy()
    expect(within(d).getByText('64.2 GB used now.')).toBeTruthy()
    expect(within(d).getByText('214 GB')).toBeTruthy()
    const slider = within(d).getByRole('slider', { name: 'Cache size' }) as HTMLInputElement
    expect(slider.min).toBe('1')
    expect(slider.max).toBe('214')
    expect(slider.value).toBe('100')
    slider.focus()
    for (let i = 0; i < 5; i++) await user.keyboard('{PageUp}')
    await user.click(within(d).getByRole('button', { name: 'Set to 150 GB' }))
    await waitFor(() => expect(posts('/api/admin/cache')).toHaveLength(1))
    expect(posts('/api/admin/cache')[0]!.body).toEqual({ limit: 150 * GB })
  })

  it('stops at what the free disk allows and at 1 GB, and warns when going below what is used', async () => {
    const user = userEvent.setup()
    await openServer(user)
    await user.click(screen.getByRole('button', { name: 'Change size' }))
    const d = await dialog()
    within(d).getByRole('slider', { name: 'Cache size' }).focus()
    await user.keyboard('{End}')
    expect(within(d).getByRole('button', { name: 'Set to 214 GB' })).toBeTruthy()
    await user.keyboard('{Home}')
    expect(within(d).getByRole('button', { name: 'Set to 1 GB' })).toBeTruthy()
    expect(within(d).getByText('The oldest pieces are removed first.')).toBeTruthy()
    expect(posts('/api/admin/cache')).toHaveLength(0)
  })

  it('asks before clearing the cache', async () => {
    const user = userEvent.setup()
    await openServer(user)
    await user.click(screen.getByRole('button', { name: 'Clear cache' }))
    const d = await dialog()
    expect(within(d).getByText(/Nothing is lost\. Pieces are fetched from the Storage Box again when needed/)).toBeTruthy()
    expect(within(d).getByText(/64\.2 GB \(16,050 pieces\) leave this server's disk\./)).toBeTruthy()
    expect(posts('/api/admin/cache/clear')).toHaveLength(0)
    await user.click(within(d).getByRole('button', { name: 'Clear cache' }))
    await waitFor(() => expect(posts('/api/admin/cache/clear')).toHaveLength(1))
  })
})
