import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/app/query'
import { meFixture, mockFetch, renderApp, type Call } from '@/app/test-utils'
import { __resetLibraryForTests, useLibraryStore } from '@/features/library/store'
import type { LibFile } from '@/features/library/types'
import { setFetch, type ActivityEvent, type ActivitySummary, type Device } from '@/lib/api'
import { dayOf } from './model'
import { useActivityDay } from './store'

// the router's Link and navigate: plain stand-ins (these screens are tested without the app shell)
const nav = vi.hoisted(() => ({ to: [] as string[] }))
vi.mock('@tanstack/react-router', async (orig) => {
  const { createElement } = await import('react')
  return {
    ...(await orig<typeof import('@tanstack/react-router')>()),
    Link: ({ to, children, ...rest }: { to: string; children?: React.ReactNode }) => createElement('a', { href: to, ...rest }, children),
    useNavigate: () => (o: { to: string }) => nav.to.push(o.to),
  }
})

import { ActivityPage } from './ActivityPage'
import { ActivityPanel } from './ActivityPanel'

const NOW = Date.now()
const TODAY = dayOf(NOW)

const device = (over: Partial<Device>): Device => ({
  id: 1,
  label: 'Chrome on Linux',
  ip: '82.64.12.34',
  first_seen: NOW - 40 * 86_400_000,
  last_seen: NOW,
  this_device: true,
  known: true,
  signed_in: true,
  ...over,
})
const stranger = device({ id: 7, label: 'Firefox on Windows', ip: '91.207.57.12', this_device: false, known: false, first_seen: NOW - 3_600_000 })

const event = (over: Partial<ActivityEvent>): ActivityEvent => ({
  id: 1,
  at: NOW - 60_000,
  last_at: NOW - 60_000,
  kind: 'opened',
  n: 1,
  files: [],
  device_id: 1,
  device: 'Chrome on Linux',
  ip: '82.64.12.34',
  this_device: true,
  known: true,
  ...over,
})

const file: LibFile = {
  id: 'f1',
  folder: '',
  name: 'Passport.pdf',
  ext: 'pdf',
  kind: 'pdf',
  type: 'application/pdf',
  size: 1000,
  sizeCt: 1028,
  chunks: 1,
  created: NOW,
  thumb: false,
  keyWrap: 'k',
}

function server(summary: ActivitySummary, events: ActivityEvent[] = []): Call[] {
  return mockFetch((c) => {
    if (c.url.startsWith('/api/activity/summary')) return { body: summary }
    if (c.url.startsWith('/api/activity?')) return { body: events }
    if (c.url === '/api/me') return { body: meFixture() }
    if (c.method === 'POST') return { status: 204 }
    return undefined
  })
}

beforeEach(() => {
  queryClient.clear()
  nav.to.length = 0
  useActivityDay.getState().set(null)
  useLibraryStore.setState({ status: 'ready', folders: new Map(), files: new Map([['f1', file]]), rev: 1, userId: '1' })
})
afterEach(() => {
  cleanup()
  setFetch(null)
  __resetLibraryForTests()
})

describe('Activity on the home screen', () => {
  it('says all is yours, draws 20 weeks and leads to everything', async () => {
    const calls = server({ days: [{ day: TODAY, n: 5, other: 0, alert: 0 }], devices: [device({})], failed: null })
    renderApp(<ActivityPanel />)
    expect(await screen.findByText('Only your devices')).toBeTruthy()
    const grid = screen.getByRole('group', { name: 'What was done each day, the last 20 weeks' })
    const today = within(grid).getByRole('button', { name: 'Today: 5 things done' })
    expect(today.getAttribute('data-level')).not.toBe('0')
    expect(today.hasAttribute('data-alert')).toBe(false)
    // the browser's offset and a whole year are asked for
    expect(calls[0]!.url).toMatch(/^\/api\/activity\/summary\?tz=-?\d+&days=371$/)
    expect(screen.getByRole('link', { name: 'See everything' }).getAttribute('href')).toBe('/activity')
    // pressing a day opens the page on that day
    await userEvent.click(today)
    expect(useActivityDay.getState().day).toBe(TODAY)
    expect(nav.to).toEqual(['/activity'])
  })

  it('warns in gold about a device that was never confirmed', async () => {
    server({ days: [{ day: TODAY, n: 4, other: 3, alert: 3 }], devices: [device({}), stranger], failed: null })
    renderApp(<ActivityPanel />)
    expect(await screen.findByText('A new device signed in')).toBeTruthy()
    expect(screen.getByText('Today · Firefox on Windows')).toBeTruthy()
    const day = screen.getByRole('button', { name: 'Today: 4 things done, 3 to check: a new device or a wrong password' })
    expect(day.hasAttribute('data-alert')).toBe(true)
  })
})

describe('The Activity page', () => {
  it('lists what was done under its day, with the names this device knows, and marks what was not this device', async () => {
    server({ days: [{ day: TODAY, n: 3, other: 2, alert: 2 }], devices: [device({}), stranger], failed: null }, [
      event({ id: 3, kind: 'downloaded', files: ['f1'], device_id: 7, device: 'Firefox on Windows', ip: '91.207.57.12', this_device: false, known: false }),
      event({ id: 2, kind: 'signin', device_id: 7, device: 'Firefox on Windows', ip: '91.207.57.12', this_device: false, known: false }),
      event({ id: 1, kind: 'added', n: 42, files: ['f1'] }),
    ])
    renderApp(<ActivityPage />)
    const list = await screen.findByRole('list', { name: 'What was done' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.textContent).toContain('1 file downloaded')
    expect(rows[0]!.textContent).toContain('Passport.pdf · Firefox on Windows · 91.207.57.12')
    expect(rows[2]!.textContent).toContain('42 files added')
    expect(rows[2]!.textContent).toContain('Passport.pdf and 41 more · This device')
    expect(within(list).getAllByRole('img', { name: 'From another device' })).toHaveLength(2)
    expect(within(list).getByText('Today')).toBeTruthy()
    // the icon of a line says what the action is
    expect(within(rows[0]!).getByLabelText('1 file downloaded. Saved on the device, unlocked.')).toBeTruthy()
  })

  it('"It was me" confirms the new device and the wrong passwords; a device can be signed out', async () => {
    const calls = server({
      days: [],
      devices: [device({}), stranger, device({ id: 9, label: 'Safari on iPhone', this_device: false })],
      failed: { n: 2, last_at: NOW, device: 'Chrome on Windows', ip: '203.0.113.9' },
    })
    renderApp(<ActivityPage />)
    expect(await screen.findByRole('heading', { name: 'A new device signed in' })).toBeTruthy()
    const devices = screen.getByRole('region', { name: 'Your devices' })
    expect(within(devices).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Chrome on LinuxThis device'),
      expect.stringContaining('Firefox on WindowsNew'),
      expect.stringContaining('Safari on iPhoneLast seen'),
    ])
    await userEvent.click(within(devices).getByRole('button', { name: 'Sign out Safari on iPhone' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/devices/9/signout')).toBe(true))
    await userEvent.click(screen.getAllByRole('button', { name: 'It was me' })[0]!)
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/activity/ack')).toBe(true))
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/devices/7/known')).toBe(true)
    expect(screen.getByRole('button', { name: 'Change password' })).toBeTruthy()
  })

  it('a day picked on the calendar keeps only that day, and "All days" brings the rest back', async () => {
    const calls = server({ days: [{ day: TODAY - 1, n: 2, other: 0, alert: 0 }], devices: [device({})], failed: null }, [event({})])
    renderApp(<ActivityPage />)
    expect(await screen.findByRole('heading', { name: 'Everything, newest first' })).toBeTruthy()
    await userEvent.click(await screen.findByRole('button', { name: 'Yesterday: 2 things done' }))
    expect(await screen.findByRole('heading', { name: 'Yesterday' })).toBeTruthy()
    await waitFor(() => expect(calls.some((c) => /\/api\/activity\?from=\d+&to=\d+&limit=50/.test(c.url))).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: 'All days' }))
    expect(screen.getByRole('heading', { name: 'Everything, newest first' })).toBeTruthy()
  })
})
