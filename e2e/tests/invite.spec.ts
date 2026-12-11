import { createInvite, expect, expectShell, joinWithInvite, member, setUpAdmin, withServer } from '../support/app'

const test = withServer()
const admin = member('louis')
const marie = member('marie')
let link = ''

test('the admin creates an invite on the admin page and gets the full link', async ({ page, server }) => {
  await setUpAdmin(page, server, admin)
  await page.goto('/admin')
  await page.getByRole('button', { name: 'Invite someone' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Who is it for? (only you see this)').fill('Marie')
  await dialog.getByRole('button', { name: 'Create invite' }).click()
  const box = dialog.locator('textarea, input[readonly]').first()
  await expect(box).toHaveValue(/#join=/)
  link = await box.inputValue()
  expect(link).toMatch(/^https?:\/\/.+#join=[A-Za-z0-9_-]+$/)
  await expect(dialog.getByRole('button', { name: /Copy/ })).toBeVisible()
})

test('a second person joins with the link, gets the space it promised, and is not an admin', async ({ browser, server }) => {
  expect(link).not.toBe('')
  const code = link.split('#join=')[1]!
  const { context, page } = await joinWithInvite(browser, server, code, marie)
  await expectShell(page)
  const me = await (await page.request.get('/api/me')).json()
  expect(me.user.admin).toBe(false)
  expect(me.quota).toBe(100e9)
  await page.goto('/settings')
  await expect(page.getByText(/100 GB/).filter({ visible: true }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  // the admin routes do not exist for her
  expect((await page.request.get('/api/admin/users')).status()).toBe(404)
  await context.close()
})

test('an invite works once', async ({ browser, server }) => {
  const code = link.split('#join=')[1]!
  const context = await browser.newContext({ baseURL: server.url })
  const page = await context.newPage()
  await page.goto(`/#join=${code}`)
  await expect(page.getByText(/expired|already used|no longer|not valid/i).first()).toBeVisible()
  await context.close()
})

test('a made-up code is refused in plain words', async ({ browser, server }) => {
  const context = await browser.newContext({ baseURL: server.url })
  const page = await context.newPage()
  await page.goto('/#join=totally-made-up')
  await expect(page.getByText(/expired|already used|no longer|not valid/i).first()).toBeVisible()
  await context.close()
})

test('the admin sees the new member, and can cancel a waiting invite', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Your name').fill(admin.name)
  await page.getByLabel('Password', { exact: true }).fill(admin.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expectShell(page)
  await page.goto('/admin')
  await expect(page.getByText('marie').first()).toBeVisible()
  const code = await createInvite(page, 'for Hugo', 100)
  await page.reload()
  await expect(page.getByText('for Hugo').first()).toBeVisible()
  const res = await page.request.delete(`/api/admin/invites/${code}`, { headers: { 'X-Vault': '1' } })
  expect(res.status()).toBe(204)
})
