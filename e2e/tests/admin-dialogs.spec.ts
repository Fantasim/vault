import type { BrowserContext, Page } from '@playwright/test'
import { expect, joinWithInvite, member, setUpAdmin, signIn, expectShell, withServer } from '../support/app'
import { addFiles, api, createInviteViaApi, login, openFile, setSmallerPref } from '../support/media'
import * as fx from '../fixtures/make'

// The admin page and every dialog of it, against the real server; plus what a member sees when the admin acts.
const test = withServer()
const admin = member('louis')
const marie = member('marie')

let inviteLink = ''

const dlg = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })

async function openAdmin(page: Page) {
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Admin', level: 1 }).first()).toBeVisible()
}

/** A member's actions sit behind their "More for <name>" button (a menu on a computer). */
async function memberAction(page: Page, who: string, action: string) {
  await page.getByRole('button', { name: `More for ${who}`, exact: true }).click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

async function loginAs(page: Page, who: { name: string; password: string }) {
  await page.goto('/')
  await signIn(page, who)
  await expectShell(page)
}

/** Marie in her own browser context (signed in with her password). */
async function marieContext(browser: import('@playwright/test').Browser, baseURL: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await setSmallerPref(page, 'keep')
  await loginAs(page, marie)
  return { context, page }
}

test('the first account is the admin and sees the Admin page with its tiles and cards', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await openAdmin(page)
  // the Vault's space is the ring (a card with a heading on a computer, a strip on a phone); the rest are cards with headings
  await expect(page.getByRole('img', { name: /^Vault space:/ })).toBeVisible()
  for (const t of ['Members', 'What is stored', 'Cost', 'Invites']) await expect(page.getByRole('heading', { name: t, level: 2 })).toBeVisible()
  // the cache has its own page of the switch
  await page.getByRole('radio', { name: 'Server' }).click()
  await expect(page.getByRole('heading', { name: /^Cache/ })).toBeVisible()
  await page.getByRole('radio', { name: 'Overview' }).click()
  await expect(page.getByText('€10.90').first()).toBeVisible() // the box price, from the server's settings
})

test('the invite dialog refuses less than 100 MB, then shows the full link, which copies and works', async ({ page, browser, server, browserName, isMobile }) => {
  test.skip(isMobile, 'desktop dialogs')
  await login(page, admin)
  await openAdmin(page)
  await page.getByRole('button', { name: 'Invite someone' }).first().click()
  const d = dlg(page, 'Invite someone')
  await d.getByLabel('Who is it for? (only you see this)').fill('Marie')
  const amount = d.getByLabel('Their space', { exact: true })
  await amount.fill('50')
  await d.getByRole('radio', { name: 'MB' }).click()
  // less than 100 MB is refused in the box itself: it says so and Create invite stays off
  await expect(d.getByText(/At least 100 MB/).first()).toBeVisible()
  await expect(d.getByRole('button', { name: 'Create invite' })).toBeDisabled()
  await amount.fill('2')
  await d.getByRole('radio', { name: 'GB' }).click()
  await d.getByRole('button', { name: 'Create invite' }).click()

  const ready = dlg(page, /Invite for Marie is ready/)
  await expect(ready).toBeVisible()
  const link = await ready.getByLabel('Invite link').inputValue()
  expect(link).toMatch(new RegExp(`^${server.url.replace(/\./g, '\\.')}/#join=\\S+$`)) // the whole link, never cut
  await expect(ready.getByText(/Waiting · expires/)).toBeVisible()
  inviteLink = link

  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await ready.getByRole('button', { name: 'Copy' }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)
  }
  await ready.getByRole('button', { name: 'Done' }).click()
  const listed = page.getByRole('listitem').filter({ hasText: 'Marie' }).filter({ hasText: 'Waiting' }) // listed under Invites, waiting
  await expect(listed).toBeVisible()
  // the newest invite is the selected one; the actions under the list work on the selected invite
  await expect(listed.getByRole('button', { pressed: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Cancel invite' })).toBeEnabled()

  // a new person opens the link and joins with the promised space
  const code = link.split('#join=')[1]!
  const { context } = await joinWithInvite(browser, server, code, marie)
  await context.close()
})

test('the invite is used up: the same link is refused, and a waiting invite can be cancelled', async ({ page, browser, server, isMobile }) => {
  test.skip(isMobile, 'desktop dialogs')
  await login(page, admin)
  // single use
  const other = await browser.newContext({ baseURL: server.url })
  const op = await other.newPage()
  await op.goto(inviteLink.replace(server.url, ''))
  await expect(op.getByText(/invite|expired|already used/i).first()).toBeVisible()
  await other.close()
  // cancel a waiting one
  const made = await api<{ code: string }>(page, 'POST', '/api/admin/invites', { quota: 100e6, note: 'For Anne' })
  expect(made.status).toBe(201)
  await openAdmin(page)
  const row = page.getByRole('listitem').filter({ hasText: 'For Anne' })
  await expect(row).toBeVisible()
  await row.getByRole('button').click() // select it: Copy link and Cancel invite under the list then work on this one
  await page.getByRole('button', { name: 'Cancel invite' }).click()
  const confirm = page.getByRole('dialog')
  if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /Cancel invite|Yes|Confirm/ }).last().click()
  await expect(page.getByRole('listitem').filter({ hasText: 'For Anne' })).toHaveCount(0)
  const join = await page.request.post('/api/join', { headers: { 'X-Vault': '1' }, data: { code: made.body.code } })
  expect(join.status()).toBe(400)
})

test('members add files, and the admin sees kinds, extensions and costs that add up to the box price', async ({ page, browser, server, isMobile }) => {
  test.skip(isMobile, 'desktop table')
  test.setTimeout(120_000)
  const m = await marieContext(browser, server.url)
  await addFiles(m.page, [fx.text('notes.txt'), fx.csv(50, 'budget.csv'), fx.zip(undefined, 'archive.zip'), fx.randomFile(300_000, 'blob.bin')])
  await openFile(m.page, 'notes.txt') // fills the cache a little
  await m.page.keyboard.press('Escape')
  await m.context.close()

  await login(page, admin)
  await addFiles(page, [fx.png(64, 48, [1, 2, 3], 'louis.png')])
  await openAdmin(page)
  const users = await api<{ id: number; username: string; used: number; files: number; cost_month: number; kinds: { kind: string; files: number }[]; exts: { ext: string }[]; admin: boolean }[]>(page, 'GET', '/api/admin/users')
  expect(users.status).toBe(200)
  const byName = Object.fromEntries(users.body.map((u) => [u.username, u]))
  expect(byName['marie']!.files).toBe(4)
  expect(byName['marie']!.exts.map((e) => e.ext).sort()).toEqual(['bin', 'csv', 'txt', 'zip'])
  const total = users.body.reduce((a, u) => a + u.cost_month, 0)
  expect(total).toBeCloseTo(10.9, 1) // each member pays their share of the one box price
  // the page shows them
  // (the extensions are in the data above; the page itself shows kinds, as the board does)
  const members = page.getByRole('list', { name: 'Members' })
  await expect(members.getByText('marie')).toBeVisible()
  await expect(members.getByText('louis')).toBeVisible()
  await expect(page.getByRole('list', { name: 'What is stored' })).toBeVisible()
})

test('raise space only goes up: lower values are refused, a higher one is saved', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop table')
  await login(page, admin)
  await openAdmin(page)
  await memberAction(page, 'marie', 'Raise space')
  const d = dlg(page, "Raise marie's space")
  await expect(d).toContainText(/Now.*of 2 GB/) // "Now 302 KB of 2 GB", then "After"
  const amount = d.getByLabel('New space', { exact: true })
  await amount.fill('1')
  await d.getByRole('radio', { name: 'GB' }).click()
  await expect(d.getByText(/only go up/i).first()).toBeVisible()
  await expect(d.getByRole('button', { name: /^Raise/ })).toBeDisabled()
  await amount.fill('5')
  await d.getByRole('button', { name: 'Raise to 5 GB' }).click()
  await expect(d).toHaveCount(0)
  const users = await api<{ id: number; username: string; quota: number }[]>(page, 'GET', '/api/admin/users')
  expect(users.body.find((u) => u.username === 'marie')!.quota).toBe(5e9)
  // the server refuses a lower one too, whatever the page does
  const lower = await api<{ error: string }>(page, 'POST', `/api/admin/users/${users.body.find((u) => u.username === 'marie')!.id}/quota`, { quota: 1e9 })
  expect(lower.status).toBe(400)
  expect(lower.body.error).toBe('quota_lower')
})

test('pausing a member: they can still open and rename but cannot add; resuming brings Add back', async ({ page, browser, server, isMobile }) => {
  test.skip(isMobile, 'desktop table')
  test.setTimeout(120_000)
  await login(page, admin)
  await openAdmin(page)
  await memberAction(page, 'marie', 'Pause account')
  const d = dlg(page, "Pause marie's account?")
  await expect(d).toContainText('open, download, rename, move and delete')
  await d.getByRole('button', { name: 'Pause account' }).click()
  await expect(page.getByText('Paused').first()).toBeVisible()

  const m = await marieContext(browser, server.url)
  await expect(m.page.getByText(/paused your account/i).first()).toBeVisible()
  await expect(m.page.getByRole('button', { name: 'Add files' }).first()).toBeDisabled()
  // the server refuses an add even if the page is bypassed
  const st = await api<{ error: string }>(m.page, 'POST', '/api/uploads', { id: 'a'.repeat(22), folder: '', size: 10, chunks: 1, fp: 'x', key_wrap: 'x', meta: 'x', ext: 'txt', kind: 'text' })
  expect(st.status).toBe(403)
  expect(st.body.error).toBe('account_disabled')
  // opening still works
  await openFile(m.page, 'notes.txt')
  await expect(m.page.getByText('plain notes')).toBeVisible()
  await m.page.keyboard.press('Escape')

  await memberAction(page, 'marie', 'Resume account')
  await dlg(page, "Resume marie's account?").getByRole('button', { name: 'Resume account' }).click()
  await m.page.reload()
  await expectShell(m.page)
  await expect(m.page.getByRole('button', { name: 'Add files' }).first()).toBeEnabled()
  await addFiles(m.page, [{ name: 'after-resume.txt', mimeType: 'text/plain', buffer: Buffer.from('written after the account was resumed\n') }])
  await m.context.close()
})

test('the admin cannot pause themself, and a member gets the not-found path for Admin', async ({ page, browser, server, isMobile }) => {
  test.skip(isMobile, 'desktop table')
  await login(page, admin)
  await openAdmin(page)
  await expect(page.getByRole('button', { name: 'More for louis', exact: true })).toHaveCount(0) // the admin row has no actions
  const users = await api<{ id: number; username: string }[]>(page, 'GET', '/api/admin/users')
  const self = users.body.find((u) => u.username === 'louis')!
  const res = await api<{ error: string }>(page, 'POST', `/api/admin/users/${self.id}/disabled`, { disabled: true })
  expect(res.status).toBeGreaterThanOrEqual(400)

  const m = await marieContext(browser, server.url)
  await m.page.goto('/admin')
  await expect(m.page.getByRole('heading', { name: 'Admin', level: 1 })).toHaveCount(0)
  await expect(m.page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  for (const path of ['/api/admin/users', '/api/admin/overview', '/api/admin/cache', '/api/admin/invites']) {
    const r = await api(m.page, 'GET', path)
    expect(r.status, path).toBe(404)
  }
  await m.context.close()
})

test('the cache card: too small and too big are refused, a good size is kept, clearing asks first and empties it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop dialogs')
  await login(page, admin)
  await openAdmin(page)
  const stats = async () => (await api<{ limit: number; pieces: number; max_limit: number }>(page, 'GET', '/api/admin/cache')).body
  const before = await stats()
  expect(before.pieces).toBeGreaterThan(0) // marie opened a file earlier

  await page.getByRole('radio', { name: 'Server' }).click() // the cache is on the Server page of the switch
  await page.getByRole('button', { name: 'Change size' }).click()
  const d = dlg(page, 'Cache size')
  // the size is a slider from 1 GB to the most this disk allows: too small and too big cannot be picked at all
  const thumb = d.getByRole('slider', { name: 'Cache size' })
  await thumb.focus()
  await page.keyboard.press('Home')
  await expect(d.getByRole('button', { name: 'Set to 1 GB' })).toBeEnabled()
  await page.keyboard.press('End')
  await expect(thumb).toHaveAttribute('aria-valuenow', String(Math.floor(before.max_limit / 1e9)))
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await d.getByRole('button', { name: 'Set to 2 GB' }).click()
  await expect(d).toHaveCount(0)
  expect((await stats()).limit).toBe(2e9)
  // and the server refuses both whatever the page does
  const small = await api<{ error: string }>(page, 'POST', '/api/admin/cache', { limit: 0.5e9 })
  expect([small.status, small.body.error]).toEqual([400, 'cache_too_small'])
  const big = await api<{ error: string }>(page, 'POST', '/api/admin/cache', { limit: before.max_limit + 50e9 })
  expect([big.status, big.body.error]).toEqual([400, 'cache_too_big'])
  expect((await stats()).limit).toBe(2e9)

  await page.getByRole('button', { name: 'Clear cache' }).click()
  const c = dlg(page, 'Clear the cache?')
  await expect(c).toContainText(/Nothing is lost/)
  await c.getByRole('button', { name: 'Cancel' }).click()
  expect((await stats()).pieces).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Clear cache' }).click()
  await dlg(page, 'Clear the cache?').getByRole('button', { name: 'Clear cache' }).click()
  await expect.poll(async () => (await stats()).pieces).toBe(0)
})

test('on a phone the members are cards and every action is reachable', async ({ page, browser, server, isMobile }) => {
  test.skip(!isMobile, 'phone layout')
  await login(page, admin)
  // the desktop tests make Marie; on the phone project this test makes her itself
  if ((await api<{ username: string }[]>(page, 'GET', '/api/admin/users')).body.every((u) => u.username !== 'marie')) {
    const code = await createInviteViaApi(page, 'Marie')
    const { context } = await joinWithInvite(browser, server, code, marie)
    await context.close()
  }
  await page.goto('/admin')
  const members = page.getByRole('list', { name: 'Members' })
  await expect(members.getByText('marie')).toBeVisible()
  // a tap on a member opens their sheet, with both actions
  await members.getByRole('button', { name: /marie/ }).click()
  const sheet = page.getByRole('dialog', { name: 'marie' })
  await expect(sheet.getByRole('button', { name: 'Raise space' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^(Pause|Resume) account$/ })).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Invite someone' }).first().click()
  const d = page.getByRole('dialog', { name: 'Invite someone' })
  await expect(d).toBeVisible()
  const box = (await d.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1) // fits the screen
})
